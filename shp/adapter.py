"""The patch language. A healer never writes free-form code: it emits a small list of declarative
operations that sit between extraction and validation. Patches are reviewable, diffable YAML,
replayable on every future run, and safe to dry-run in a sandbox."""
from __future__ import annotations

from dataclasses import asdict, dataclass

import pandas as pd

OPS = {
    "rename":            "Rename column `column` to `arg`.",
    "parse_datetime":    "Parse `column` with strftime format `arg`, or 'epoch_ms' / 'epoch_s'.",
    "clean_numeric":     "Strip every character in `arg` from `column`, then parse it as a number.",
    "regex_extract":     "Replace `column` with the first capture group of regex `arg`.",
    "scale":             "Multiply numeric `column` by the factor in `arg` (e.g. '0.01').",
    "case":              "Change the case of `column` to `arg` ('upper' or 'lower').",
    "map_value":         "In `column`, replace the value before '=>' in `arg` with the value after it.",
    "dedupe_exact":      "Drop rows that are exact copies of an earlier row (column and arg are '').",
    "set_delimiter":     "Re-read a CSV source with delimiter `arg` (column is '').",
    "fallback_last_good": "Use the last accepted snapshot of this source instead of today's (column and arg are '').",
    "replace_text":      "In text column `column`, replace substring before '=>' in `arg` with the part after it.",
    "skip_rows":         "Re-read the source skipping the first `arg` lines of the file (column is '').",
    "fill_null":         "Fill nulls in `column` with `arg`.",
}

READER_OPS = {"set_delimiter", "fallback_last_good", "skip_rows"}


@dataclass(frozen=True)
class Op:
    op: str
    column: str = ""
    arg: str = ""

    def as_dict(self) -> dict:
        return asdict(self)

    def describe(self) -> str:
        bits = [self.op]
        if self.column:
            bits.append(f"column={self.column!r}")
        if self.arg:
            bits.append(f"arg={self.arg!r}")
        return " ".join(bits)

    @classmethod
    def parse(cls, raw: dict) -> "Op":
        op = cls(str(raw.get("op", "")), str(raw.get("column", "") or ""), str(raw.get("arg", "") or ""))
        if op.op not in OPS:
            raise ValueError(f"unknown op {op.op!r}; valid ops: {sorted(OPS)}")
        return op


class PatchError(ValueError):
    pass


def apply_ops(df: pd.DataFrame, ops: list[Op]) -> pd.DataFrame:
    df = df.copy()
    for op in ops:
        if op.op in READER_OPS:
            continue
        col = op.column
        if op.op != "dedupe_exact" and col not in df.columns:
            raise PatchError(f"{op.describe()}: column {col!r} not found (columns: {list(df.columns)})")
        if op.op == "rename":
            if op.arg in df.columns:
                raise PatchError(f"{op.describe()}: target column {op.arg!r} already exists")
            df = df.rename(columns={col: op.arg})
        elif op.op == "parse_datetime":
            s = df[col]
            if op.arg in ("epoch_ms", "epoch_s"):
                df[col] = pd.to_datetime(pd.to_numeric(s, errors="coerce"),
                                         unit="ms" if op.arg == "epoch_ms" else "s", errors="coerce")
            else:
                df[col] = pd.to_datetime(s.astype("string"), format=op.arg, errors="coerce")
        elif op.op == "clean_numeric":
            s = df[col].astype("string")
            for ch in op.arg:
                s = s.str.replace(ch, "", regex=False)
            df[col] = pd.to_numeric(s.str.strip(), errors="coerce")
        elif op.op == "regex_extract":
            try:
                df[col] = df[col].astype("string").str.extract(op.arg, expand=False)
            except Exception as exc:  # bad regex from a model, say
                raise PatchError(f"{op.describe()}: {exc}") from exc
        elif op.op == "scale":
            try:
                factor = float(op.arg)
            except ValueError as exc:
                raise PatchError(f"{op.describe()}: factor must be a number") from exc
            df[col] = (pd.to_numeric(df[col], errors="coerce") * factor).round(6)
        elif op.op == "case":
            if op.arg not in ("upper", "lower"):
                raise PatchError(f"{op.describe()}: arg must be 'upper' or 'lower'")
            df[col] = getattr(df[col].astype("string").str, op.arg)()
        elif op.op == "map_value":
            if "=>" not in op.arg:
                raise PatchError(f"{op.describe()}: arg must look like 'OLD=>NEW'")
            old, new = op.arg.split("=>", 1)
            df[col] = df[col].where(df[col].astype("string") != old, new)
        elif op.op == "replace_text":
            if "=>" not in op.arg:
                raise PatchError(f"{op.describe()}: arg must look like 'OLD=>NEW'")
            old, new = op.arg.split("=>", 1)
            df[col] = df[col].astype("string").str.replace(old, new, regex=False)
        elif op.op == "dedupe_exact":
            df = df[~df.astype(str).duplicated()].reset_index(drop=True)
        elif op.op == "fill_null":
            df[col] = df[col].fillna(op.arg)
    return df


def reader_options(ops: list[Op]) -> dict:
    opts: dict = {}
    for op in ops:
        if op.op == "set_delimiter":
            opts["delimiter"] = {"\\t": "\t", "tab": "\t"}.get(op.arg, op.arg)
        elif op.op == "fallback_last_good":
            opts["fallback_last_good"] = True
        elif op.op == "skip_rows":
            try:
                opts["skip_rows"] = int(op.arg)
            except ValueError as exc:
                raise PatchError(f"{op.describe()}: arg must be an integer") from exc
    return opts
