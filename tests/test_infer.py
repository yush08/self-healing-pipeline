"""Bring-your-own-CSV: infer a contract from one clean file, then validate/heal another file
through the real pipeline. Covers the three CP3 correctness requirements."""
from __future__ import annotations

import sys
from datetime import date
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "web" / "python"))

import runner  # noqa: E402
from shp import generator  # noqa: E402
from shp.infer import infer_contract  # noqa: E402

DAY = date(2026, 11, 1)


def _csv(rows: list[dict]) -> str:
    return pd.DataFrame(rows).to_csv(index=False)


def test_infer_types_and_categoricals() -> None:
    spec = infer_contract(pd.DataFrame(generator.orders(1, DAY)).astype(str))
    cols = spec["columns"]
    assert cols["order_id"]["type"] == "string" and spec["primary_key"] == ["order_id"]
    assert cols["amount"]["type"] == "float" and cols["amount"]["min"] == 0
    assert cols["customer_id"]["type"] == "int"
    assert cols["order_ts"]["type"] == "datetime"
    assert sorted(cols["currency"]["allowed"]) == ["EUR", "INR", "USD"]   # low-cardinality -> categorical
    assert "allowed" not in cols["order_id"]                             # high-cardinality -> free text
    assert spec["kind"] == "master"                                      # fix #2: no stale-delivery check by default


def test_different_clean_file_validates_cleanly() -> None:
    """Fix #3: infer from one clean file; a DIFFERENT clean file of the same data has zero errors."""
    contract_yaml = runner.infer_yaml(_csv(generator.orders(1, DAY)))
    out = runner.run_upload(_csv(generator.orders(2, DAY)), contract_yaml, "rules")
    assert out["outcome"] == "CLEAN", out["violations"]
    assert out["violations"] == []


def test_unit_change_is_caught_and_healed() -> None:
    """Fix #1: a x100 unit change in an uploaded CSV is detected and auto-healed via the gate."""
    contract_yaml = runner.infer_yaml(_csv(generator.orders(1, DAY)))
    broken = [{**r, "amount": round(r["amount"] * 100, 2)} for r in generator.orders(1, DAY)]
    out = runner.run_upload(_csv(broken), contract_yaml, "rules")
    assert out["outcome"] == "HEALED", out
    assert any(v["code"] == "DISTRIBUTION_SHIFT" and v["column"] == "amount" for v in out["violations"])
    assert out["gate"]["passed"] and any(o["op"] == "scale" for o in out["decision"]["ops"])
    assert out["cleaned_csv"]
