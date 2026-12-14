"""The web simulation runner (web/python/runner.py) must stay faithful to the real pipeline:
its scored outcome has to match shp.bench, and it must return the shape the UI expects."""
from __future__ import annotations

import sys
import tempfile
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "web" / "python"))

import runner  # noqa: E402
from shp import bench  # noqa: E402
from shp.chaos import BY_NAME  # noqa: E402
from shp.healer.rules import RuleHealer  # noqa: E402

# one of each outcome class, including a held-out and a crash-prone source
MIX = ["unit_change_minor", "null_flood", "fx_inverted", "extra_column",
       "synonym_rename", "camel_case_columns", "combo_rename_and_dates"]


@pytest.mark.parametrize("scenario", MIX)
def test_runner_outcome_matches_bench(scenario: str) -> None:
    r = runner.run_simulation(scenario, 1, "rules")
    with tempfile.TemporaryDirectory() as tmp:
        o = bench.run_scenario(runner.get_base(1), BY_NAME[scenario], 1, RuleHealer(), Path(tmp))
    assert r["outcome"] == o.outcome


def test_runner_shape() -> None:
    r = runner.run_simulation("unit_change_minor", 1, "rules")
    assert len(r["chart"]["history"]) == 7
    assert r["chart"]["chaos"]["naive"]["revenue"] > r["chart"]["chaos"]["truth"]["revenue"]  # 100x silent corruption
    assert r["decision"]["ops"] and r["patch_yaml"]
    assert r["samples"]["flagged_columns"] == ["amount"]
    assert len(r["samples"]["normal"]) == runner.SAMPLE_ROWS
    assert r["incident_md"].startswith("# Incident")
