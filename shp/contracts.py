"""Data contracts: what each source is *supposed* to look like, and a validator that says how
today's delivery breaks that promise. Violations are structured so a healer can reason about them."""
from __future__ import annotations

from dataclasses import asdict, dataclass, field
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pandas as pd
import yaml

CONTRACT_DIR = Path(__file__).resolve().parent.parent / "contracts"
SOURCES = ["fx_rates", "customers", "orders"]  # load order: references before facts


@dataclass
class Contract:
    source: str
    kind: str
    format: str
    primary_key: list[str]
    columns: dict[str, dict]
    volume: dict = field(default_factory=dict)
    distribution: dict = field(default_factory=dict)
    max_staleness_days: int = 0
    baseline: dict = field(default_factory=dict)  # {rows, medians} from infer.py, used when history < 3

    @classmethod
    def load(cls, source: str, directory: Path = CONTRACT_DIR) -> "Contract":
        spec = yaml.safe_load((directory / f"{source}.yaml").read_text(encoding="utf-8"))
        return cls(**spec)

    def as_dict(self) -> dict:
        return asdict(self)


@dataclass
class Violation:
    code: str
    column: str | None
    message: str
    severity: str = "error"          # "error" blocks the load, "warning" is only reported
    details: dict = field(default_factory=dict)

    def as_dict(self) -> dict:
        return asdict(self)


def _samples(values: pd.Series, k: int = 5) -> list:
    return [v if not isinstance(v, (np.generic,)) else v.item() for v in values.dropna().unique()[:k]]


def _cast(series: pd.Series, typ: str) -> tuple[pd.Series, pd.Series]:
    """Cast a column to its contract type. Returns (typed, mask of values that failed to cast)."""
    present = series.notna()
    if typ == "string":
        typed = series.where(~present, series.astype(str))
        return typed, pd.Series(False, index=series.index)
    if typ in ("int", "float"):
        if pd.api.types.is_bool_dtype(series):
            return series, present
        typed = pd.to_numeric(series, errors="coerce")
        failed = present & typed.isna()
        if typ == "int":
            failed |= present & typed.notna() & (typed % 1 != 0)
            typed = typed.where(~failed).astype("Int64")
        return typed, failed
    if typ in ("date", "datetime"):
        if pd.api.types.is_datetime64_any_dtype(series):
            typed = series
        else:
            typed = pd.to_datetime(series.astype("string"), format="ISO8601", errors="coerce")
        failed = present & typed.isna()
        if typ == "date":
            typed = typed.dt.normalize()
        return typed, failed
    raise ValueError(f"unknown contract type {typ!r}")


def validate(
    df: pd.DataFrame,
    contract: Contract,
    day: date,
    history: list[dict] | None = None,
    references: dict[str, pd.DataFrame] | None = None,
) -> tuple[pd.DataFrame | None, list[Violation]]:
    """Check a delivery against its contract. Returns the typed frame (None if it can't be built)."""
    out: list[Violation] = []
    history = history or []
    expected = list(contract.columns)

    missing = [c for c in expected if c not in df.columns]
    for c in missing:
        out.append(Violation("MISSING_COLUMN", c, f"required column '{c}' is absent",
                             details={"available_columns": list(map(str, df.columns))}))
    for c in [c for c in df.columns if c not in expected]:
        out.append(Violation("UNEXPECTED_COLUMN", str(c), f"column '{c}' is not in the contract",
                             severity="warning", details={"samples": _samples(df[c])}))

    typed = pd.DataFrame(index=df.index)
    broken: set[str] = set(missing)
    for col, spec in contract.columns.items():
        if col in missing:
            continue
        values, failed = _cast(df[col], spec["type"])
        typed[col] = values
        if failed.any():
            broken.add(col)
            out.append(Violation(
                "TYPE_MISMATCH", col,
                f"{int(failed.sum())} of {len(df)} values in '{col}' are not valid {spec['type']}",
                details={"expected_type": spec["type"], "failed_fraction": round(float(failed.mean()), 4),
                         "bad_samples": _samples(df[col][failed])}))
            continue

        null_rate = float(values.isna().mean()) if len(values) else 0.0
        if null_rate > spec.get("max_null_rate", 0.0):
            out.append(Violation("NULL_RATE", col,
                                 f"'{col}' is {null_rate:.0%} null (max {spec.get('max_null_rate', 0.0):.0%})",
                                 details={"null_rate": round(null_rate, 4)}))
        if "allowed" in spec:
            bad = values.notna() & ~values.isin(spec["allowed"])
            if bad.any():
                broken.add(col)
                out.append(Violation("ALLOWED_VALUES", col, f"'{col}' has values outside {spec['allowed']}",
                                     details={"unexpected": values[bad].value_counts().head(10).to_dict(),
                                              "allowed": spec["allowed"]}))
        if "pattern" in spec:
            bad = values.notna() & ~values.astype("string").str.fullmatch(spec["pattern"]).fillna(False)
            if bad.any():
                out.append(Violation("PATTERN", col, f"'{col}' does not match {spec['pattern']}",
                                     details={"bad_samples": _samples(values[bad])}))
        if "min" in spec and (values < spec["min"]).any():
            out.append(Violation("RANGE", col, f"'{col}' has values below {spec['min']}",
                                 details={"min_seen": float(values.min())}))
        if "window_days" in spec:
            lo = pd.Timestamp(day + timedelta(days=spec["window_days"][0]))
            hi = pd.Timestamp(day + timedelta(days=spec["window_days"][1] + 1))
            outside = values.notna() & ((values < lo) | (values >= hi))
            if outside.any():
                broken.add(col)
                out.append(Violation("DATE_WINDOW", col,
                                     f"{int(outside.sum())} values of '{col}' fall outside {lo.date()}..{hi.date()}",
                                     details={"samples": [str(v) for v in _samples(values[outside])]}))
        ref = spec.get("references")
        if ref and references:
            ref_source, ref_col = ref.split(".")
            if ref_source in references:
                known = set(references[ref_source][ref_col].dropna().astype("int64"))
                orphan = values.notna() & ~values.isin(known)
                if orphan.any():
                    out.append(Violation("REFERENTIAL", col,
                                         f"{int(orphan.sum())} rows of '{col}' have no match in {ref}",
                                         details={"orphan_samples": _samples(values[orphan])}))

    pk = [c for c in contract.primary_key if c in typed.columns and c not in broken]
    if len(pk) == len(contract.primary_key) and len(df):
        dup_mask = typed.duplicated(subset=pk, keep=False)
        if dup_mask.any():
            exact = df[dup_mask].astype(str).duplicated(keep=False).all()
            out.append(Violation(
                "DUPLICATE_KEY", ",".join(pk),
                f"{int(typed.duplicated(subset=pk).sum())} duplicate {pk} values",
                details={"all_duplicates_are_exact_copies": bool(exact),
                         "samples": [str(v) for v in typed.loc[dup_mask, pk[0]].unique()[:5]]}))

    # Volume/distribution need a baseline: the trailing history (3+ days) or, for a one-shot
    # upload with no history, the contract's learned `baseline` from infer.py.
    if len(history) >= 3:
        avg = float(np.mean([h["rows"] for h in history[-7:]]))
        base_median = lambda col: np.median([h["medians"][col] for h in history[-7:] if col in h.get("medians", {})] or [np.nan])
    elif contract.baseline:
        avg = float(contract.baseline.get("rows", 0))
        base_median = lambda col: contract.baseline.get("medians", {}).get(col, np.nan)
    else:
        avg = None
    if avg is not None:
        ratio = len(df) / avg if avg else 1.0
        vol = contract.volume
        if vol and not (vol["min_ratio"] <= ratio <= vol["max_ratio"]):
            out.append(Violation("VOLUME", None,
                                 f"{len(df)} rows is {ratio:.2f}x the trailing average of {avg:.0f}",
                                 details={"rows": len(df), "trailing_avg": round(avg, 1), "ratio": round(ratio, 3)}))
        for col, rule in contract.distribution.items():
            if col in broken or col not in typed.columns:
                continue
            base = base_median(col)
            today = typed[col].median()
            if pd.notna(base) and pd.notna(today) and today > 0:
                ratio = float(today / base)
                if not (1 / rule["max_ratio"] <= ratio <= rule["max_ratio"]):
                    out.append(Violation(
                        "DISTRIBUTION_SHIFT", col,
                        f"median of '{col}' is {ratio:.2f}x its baseline",
                        details={"today_median": float(today), "baseline_median": float(base),
                                 "ratio": float(f"{ratio:.6g}")}))

    errors = [v for v in out if v.severity == "error"]
    if any(v.code in ("MISSING_COLUMN", "TYPE_MISMATCH") for v in errors):
        return None, out
    return typed[expected], out


def errors_only(violations: list[Violation]) -> list[Violation]:
    return [v for v in violations if v.severity == "error"]
