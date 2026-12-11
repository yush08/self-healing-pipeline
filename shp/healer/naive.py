"""The baseline most teams actually ship: "make the job green". Coerce what doesn't parse to null,
drop the rows that end up null, keep the first copy of any duplicate key, ignore anomaly checks.
It exists to measure how often "green" really means "silently wrong"."""
from __future__ import annotations

import pandas as pd

from ..contracts import _cast
from ..pipeline import SourceResult
from .base import Decision, Healer


class NaiveHealer(Healer):
    name = "naive"
    trusted = True

    def heal(self, incident) -> Decision:
        res = incident.result
        contract = incident.contract
        if res.raw is None:
            if contract.kind == "reference":
                snap = incident.ws.last_good(contract.source)
                if snap is not None:
                    return Decision("heal", [], "used cached copy", 1.0, self.name,
                                    forced_result=SourceResult(contract.source, [], snap[0], [], fresh=False))
            return Decision("escalate", [], "nothing to coerce", 0.0, self.name)
        df = res.raw.copy()
        typed = pd.DataFrame(index=df.index)
        for col, spec in contract.columns.items():
            if col not in df.columns:
                typed[col] = pd.Series(pd.NA, index=df.index)
                continue
            if spec["type"] in ("int", "float"):
                typed[col] = pd.to_numeric(df[col], errors="coerce")
            elif spec["type"] in ("date", "datetime"):
                typed[col] = pd.to_datetime(df[col].astype("string"), errors="coerce", format="mixed")
                if spec["type"] == "date":
                    typed[col] = typed[col].dt.normalize()
            else:
                typed[col], _ = _cast(df[col], "string")
        required = [c for c, s in contract.columns.items() if s.get("max_null_rate", 0) == 0]
        typed = typed.dropna(subset=required)
        typed = typed.drop_duplicates(subset=contract.primary_key, keep="first")
        if "customer_id" in typed:
            typed["customer_id"] = typed["customer_id"].astype("Int64")
        steps = [f"coerced types, dropped {len(df) - len(typed)} unparseable/duplicate rows, ignored anomaly checks"]
        forced = SourceResult(contract.source, [], typed.reset_index(drop=True), [], raw=df, raw_rows=len(df))
        return Decision("heal", [], steps[0], 1.0, self.name, steps, forced_result=forced)
