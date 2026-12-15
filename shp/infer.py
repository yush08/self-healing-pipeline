"""Infer a data contract from one known-good CSV, so an unfamiliar file can be validated and
healed through the very same pipeline the CLI uses.

Deliberately forgiving: it allows natural variation (null-rate headroom, generous volume and
median bands) so that a *different* clean delivery of the same data validates with zero errors,
and it marks a column categorical only when its distinct values are few both absolutely and
relative to the row count. The learned `baseline` (row count + per-column medians) lets
validate() run its volume and distribution checks on a one-shot upload that has no history."""
from __future__ import annotations

import pandas as pd

# A column gets an `allowed` list only when it is low-cardinality both absolutely and relative
# to the rows; otherwise ordinary variety would be mistaken for a contract violation.
MAX_CATEGORIES = 20
CATEGORICAL_RATIO = 0.1


def _column_type(s: pd.Series) -> str:
    present = s.dropna().astype(str)
    if present.empty:
        return "string"
    num = pd.to_numeric(present, errors="coerce")
    if num.notna().all():
        return "int" if (num % 1 == 0).all() else "float"
    dt = pd.to_datetime(present, format="ISO8601", errors="coerce")
    if dt.notna().all():
        return "datetime"
    return "string"


def _guess_pk(df: pd.DataFrame) -> list[str]:
    """First column that is complete and unique across every row."""
    n = len(df)
    for name in map(str, df.columns):
        s = df[name]
        if n > 0 and s.notna().all() and s.astype(str).nunique() == n:
            return [name]
    return []


def infer_contract(df: pd.DataFrame, source: str = "upload", kind: str = "master") -> dict:
    n = len(df)
    columns: dict[str, dict] = {}
    distribution: dict[str, dict] = {}
    medians: dict[str, float] = {}
    for name in map(str, df.columns):
        s = df[name]
        typ = _column_type(s)
        null_rate = float(s.isna().mean()) if n else 0.0
        spec: dict = {"type": typ, "max_null_rate": round(min(1.0, null_rate * 1.5 + 0.05), 3)}
        if typ in ("int", "float"):
            num = pd.to_numeric(s.dropna().astype(str), errors="coerce")
            if len(num) and (num >= 0).all():
                spec["min"] = 0
            med = float(num.median()) if len(num) else 0.0
            if med > 0:
                medians[name] = med
                distribution[name] = {"max_ratio": 4.0}
        elif typ == "string":
            distinct = s.dropna().astype(str).unique()
            if 0 < len(distinct) <= MAX_CATEGORIES and len(distinct) <= CATEGORICAL_RATIO * n:
                spec["allowed"] = sorted(map(str, distinct))
        columns[name] = spec

    return {
        "source": source,
        "kind": kind,                 # master = no stale-delivery check; the UI can switch to transactional
        "format": "csv",
        "primary_key": _guess_pk(df),
        "columns": columns,
        "volume": {"min_ratio": 0.4, "max_ratio": 2.5},
        "distribution": distribution,
        "max_staleness_days": 0,
        "baseline": {"rows": n, "medians": medians},
    }
