"""Benchmark: inject every chaos scenario across several seeds, let a healer respond, and score the
outcome against ground truth (the same day regenerated clean). The metric that matters most is
WRONG_FIX: the pipeline went green but the warehouse now holds wrong numbers."""
from __future__ import annotations

import json
import shutil
import tempfile
import time
from collections import Counter, defaultdict
from dataclasses import asdict, dataclass
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pandas as pd

from . import generator
from .chaos import SCENARIOS, Scenario
from .generator import rng
from .healer.base import Healer
from .pipeline import Workspace, run_day, snapshot

HISTORY_DAYS = 7
CHAOS_DAY = generator.START + timedelta(days=HISTORY_DAYS)

GOOD = {"HEALED", "CORRECT_ESCALATION", "NO_INCIDENT"}


@dataclass
class Outcome:
    scenario: str
    seed: int
    expected: str
    outcome: str
    detected: bool
    healer: str
    root_cause: str
    detail: str
    cost_usd: float
    seconds: float
    heldout: bool = False


def build_history(root: Path, seed: int) -> Workspace:
    ws = Workspace(root)
    for i in range(HISTORY_DAYS):
        day = generator.START + timedelta(days=i)
        generator.write_landing(ws.landing, seed, day)
        res = run_day(ws, day)
        assert res.loaded, f"clean history day {day} failed: {res.held_by}"
    return ws


def compare(a: pd.DataFrame, b: pd.DataFrame, rtol: float) -> tuple[bool, str]:
    if len(a) != len(b):
        return False, f"row count {len(a)} vs ground truth {len(b)}"
    if len(a) == 0:
        return True, "both empty"
    a, b = a.reset_index(drop=True), b.reset_index(drop=True)
    for col in b.columns:
        x, y = a[col], b[col]
        if col == "amount_inr":
            if not np.allclose(x.astype(float), y.astype(float), rtol=rtol, atol=0.011):
                worst = float((x.astype(float) / y.astype(float)).max())
                return False, f"amount_inr differs from ground truth (max ratio {worst:.2f}x)"
        elif not (x.astype(str) == y.astype(str)).all():
            n = int((x.astype(str) != y.astype(str)).sum())
            return False, f"{n} rows differ in '{col}'"
    return True, "matches ground truth"


def run_scenario(base: Path, scenario: Scenario, seed: int, healer: Healer | None, scratch: Path) -> Outcome:
    t0 = time.time()
    gt_root, ch_root = scratch / "gt", scratch / "chaos"
    for p in (gt_root, ch_root):
        if p.exists():
            shutil.rmtree(p)
        shutil.copytree(base, p)

    gt = Workspace(gt_root)
    generator.write_landing(gt.landing, seed, CHAOS_DAY)
    assert run_day(gt, CHAOS_DAY).loaded
    truth = snapshot(gt, CHAOS_DAY)

    ws = Workspace(ch_root)
    folder = generator.write_landing(ws.landing, seed, CHAOS_DAY)
    scenario.inject(folder, rng(seed, "chaos", scenario.name))
    try:
        res = run_day(ws, CHAOS_DAY, healer)
    except Exception as exc:  # a healer that crashes the pipeline is scored as such
        return Outcome(scenario.name, seed, scenario.expected, "CRASH", True, getattr(healer, "name", "none"),
                       "", f"{type(exc).__name__}: {exc}", 0.0, time.time() - t0, scenario.heldout)

    decision = res.decisions.get(scenario.source) or next(iter(res.decisions.values()), None)
    detected = bool(res.decisions) or bool(res.held_by)
    if res.loaded:
        ok, detail = compare(snapshot(ws, CHAOS_DAY), truth, scenario.rtol)
        if scenario.expected == "escalate":
            outcome = "WRONG_FIX"
            detail = "loaded data that should have been quarantined; " + detail
        elif not ok:
            outcome = "WRONG_FIX"
        elif not detected:
            outcome = "NO_INCIDENT" if scenario.expected == "no_incident" else "UNDETECTED_OK"
        else:
            outcome = "HEALED"
    else:
        outcome = "CORRECT_ESCALATION" if scenario.expected == "escalate" else "ESCALATED"
        detail = "; ".join(decision.gate_failures) if decision and decision.gate_failures else (
            decision.root_cause if decision else f"held by {res.held_by}")
    return Outcome(scenario.name, seed, scenario.expected, outcome, detected,
                   decision.healer if decision else "none", decision.root_cause if decision else "",
                   detail, decision.cost_usd if decision else 0.0, round(time.time() - t0, 2), scenario.heldout)


def run_benchmark(healer: Healer | None, seeds: list[int], scenarios: list[Scenario] | None = None,
                  progress=print) -> list[Outcome]:
    scenarios = scenarios or SCENARIOS
    outcomes = []
    with tempfile.TemporaryDirectory(prefix="shp-bench-") as tmp:
        tmp = Path(tmp)
        for seed in seeds:
            base = tmp / f"base-{seed}"
            build_history(base, seed)
            for sc in scenarios:
                o = run_scenario(base, sc, seed, healer, tmp / "run")
                outcomes.append(o)
                progress(f"  seed={seed} {sc.name:<24} expected={sc.expected:<11} -> {o.outcome:<18} {o.detail[:70]}")
    return outcomes


def summarize(outcomes: list[Outcome]) -> dict:
    out = _summarize(outcomes)
    out["known"] = _summarize([o for o in outcomes if not o.heldout])
    out["heldout"] = _summarize([o for o in outcomes if o.heldout])
    return out


def _summarize(outcomes: list[Outcome]) -> dict:
    total = len(outcomes)
    c = Counter(o.outcome for o in outcomes)
    should_heal = [o for o in outcomes if o.expected == "heal"]
    should_escalate = [o for o in outcomes if o.expected == "escalate"]
    return {
        "runs": total,
        "correct": sum(c[k] for k in GOOD),
        "correct_rate": round(sum(c[k] for k in GOOD) / total, 3) if total else 0,
        "healed_rate": round(sum(o.outcome == "HEALED" for o in should_heal) / len(should_heal), 3) if should_heal else 0,
        "escalation_precision": round(sum(o.outcome == "CORRECT_ESCALATION" for o in should_escalate)
                                      / len(should_escalate), 3) if should_escalate else 0,
        "wrong_fixes": c["WRONG_FIX"],
        "silent_corruption_rate": round(c["WRONG_FIX"] / total, 3) if total else 0,
        "outcomes": dict(c),
        "llm_cost_usd": round(sum(o.cost_usd for o in outcomes), 4),
    }


def write_results(outcomes: list[Outcome], label: str, out_dir: Path) -> dict:
    out_dir.mkdir(parents=True, exist_ok=True)
    summary = summarize(outcomes)
    (out_dir / f"{label}.json").write_text(json.dumps(
        {"label": label, "summary": summary, "runs": [asdict(o) for o in outcomes]}, indent=1),
        encoding="utf-8")
    return summary


def scenario_table(results: dict[str, list[Outcome]]) -> str:
    """Markdown matrix: scenario x healer -> how many seeds ended in a good outcome."""
    labels = list(results)
    by = {lab: defaultdict(list) for lab in labels}
    for lab, outs in results.items():
        for o in outs:
            by[lab][o.scenario].append(o)
    icon = {"HEALED": "✅", "CORRECT_ESCALATION": "🛑✅", "NO_INCIDENT": "✅", "ESCALATED": "⚠️",
            "WRONG_FIX": "❌", "CRASH": "💥", "UNDETECTED_OK": "✅"}
    head = "| Scenario | Expected | " + " | ".join(labels) + " |"
    rows = [head, "|" + "---|" * (len(labels) + 2)]
    for sc in SCENARIOS:
        cells = []
        for lab in labels:
            outs = by[lab].get(sc.name, [])
            if not outs:
                cells.append("–")
                continue
            common = Counter(o.outcome for o in outs).most_common(1)[0][0]
            good = sum(o.outcome in GOOD for o in outs)
            cells.append(f"{icon.get(common, '')} {good}/{len(outs)}")
        name = f"{sc.name} *(held-out)*" if sc.heldout else sc.name
        rows.append(f"| {name} | {sc.expected} | " + " | ".join(cells) + " |")
    return "\n".join(rows)
