"""One simulation = 7 clean days + one chaos day, run through the REAL pipeline, returned as a
plain dict the web UI can render. Runs unchanged in CPython (precompute + CI tests) and in the
browser via Pyodide. No shp code is copied here; this only orchestrates and reshapes.

The scored `outcome` uses the same primitives as shp.bench, so it matches results/*.json."""
from __future__ import annotations

import io
import shutil
import tempfile
from datetime import timedelta
from pathlib import Path

import yaml

from shp import bench, generator
from shp.chaos import BY_NAME
from shp.contracts import SOURCES, Contract, errors_only
from shp.generator import rng
from shp.healer.gate import verify
from shp.healer.naive import NaiveHealer
from shp.healer.rules import RuleHealer
from shp.infer import infer_contract
from shp.pipeline import Incident, Workspace, process_source, run_day, snapshot
from shp.report import render_incident

CHAOS_DAY = bench.CHAOS_DAY
HISTORY_DAYS = bench.HISTORY_DAYS
SAMPLE_ROWS = 6

_CLEAN = {"orders": generator.orders, "customers": generator.customers, "fx_rates": generator.fx_rates}
_BASE_CACHE: dict[int, str] = {}


def _healer(name: str):
    return {"none": None, "rules": RuleHealer(), "naive": NaiveHealer()}[name]


def get_base(seed: int) -> Path:
    """Build (once per seed) and cache the 7-day history workspace; copies are cheap to spin up."""
    if seed not in _BASE_CACHE:
        root = Path(tempfile.mkdtemp(prefix=f"shp-base-{seed}-"))
        bench.build_history(root, seed)
        _BASE_CACHE[seed] = str(root)
    return Path(_BASE_CACHE[seed])


def _fresh(base: Path, dst: Path) -> Workspace:
    if dst.exists():
        shutil.rmtree(dst)
    shutil.copytree(base, dst)
    return Workspace(dst)


def _rev_rows(ws: Workspace, day) -> dict:
    snap = snapshot(ws, day)
    return {"revenue": round(float(snap.amount_inr.sum()), 2) if len(snap) else 0.0, "rows": int(len(snap))}


def _incident_result(ws: Workspace, source: str):
    """The failing SourceResult the healer is handed, reached exactly as run_day reaches it."""
    refs: dict = {}
    for s in SOURCES:
        res = process_source(ws, s, CHAOS_DAY, references=refs)
        if s == source:
            return res
        if res.ok:
            refs[s] = res.typed
    return res


def _records(df, n: int = SAMPLE_ROWS) -> list[dict]:
    if df is None:
        return []
    return [{str(k): ("" if v is None or (isinstance(v, float) and v != v) else str(v))
             for k, v in row.items()} for row in df.head(n).to_dict("records")]


def _score(expected: str, loaded: bool, detected: bool, chaos_snap, truth, rtol: float, escalate_detail: str):
    if loaded:
        ok, detail = bench.compare(chaos_snap, truth, rtol)
        if expected == "escalate":
            return "WRONG_FIX", "loaded data that should have been quarantined; " + detail
        if not ok:
            return "WRONG_FIX", detail
        if not detected:
            return ("NO_INCIDENT" if expected == "no_incident" else "UNDETECTED_OK"), detail
        return "HEALED", detail
    return ("CORRECT_ESCALATION" if expected == "escalate" else "ESCALATED"), escalate_detail


def run_simulation(scenario_name: str, seed: int = 1, healer_name: str = "rules") -> dict:
    sc = BY_NAME[scenario_name]
    base = get_base(seed)
    scratch = Path(tempfile.mkdtemp(prefix="shp-sim-"))
    try:
        # 1) history baseline (already loaded in the base warehouse) + clean chaos-day truth
        base_ws = Workspace(base)
        history = []
        for i in range(HISTORY_DAYS):
            day = generator.START + timedelta(days=i)
            history.append({"day": day.isoformat(), **_rev_rows(base_ws, day)})
        gt = _fresh(base, scratch / "gt")
        generator.write_landing(gt.landing, seed, CHAOS_DAY)
        run_day(gt, CHAOS_DAY)
        truth = snapshot(gt, CHAOS_DAY)
        truth_rr = _rev_rows(gt, CHAOS_DAY)

        # 2) naive baseline on the chaos day (for the comparison chart). Naive crashes the pipeline
        # on some breakages (that is its benchmark "CRASH"); treat a crash as "loaded nothing".
        nv = _fresh(base, scratch / "nv")
        generator.write_landing(nv.landing, seed, CHAOS_DAY)
        sc.inject(nv.landing / CHAOS_DAY.isoformat(), rng(seed, "chaos", sc.name))
        try:
            run_day(nv, CHAOS_DAY, NaiveHealer())
            naive_rr = _rev_rows(nv, CHAOS_DAY)
        except Exception:
            naive_rr = {"revenue": 0.0, "rows": 0}

        # 3) the chosen healer, with full detail
        ch = _fresh(base, scratch / "ch")
        generator.write_landing(ch.landing, seed, CHAOS_DAY)
        sc.inject(ch.landing / CHAOS_DAY.isoformat(), rng(seed, "chaos", sc.name))
        failing = _incident_result(ch, sc.source)          # pre-heal view the healer sees
        try:
            dr = run_day(ch, CHAOS_DAY, _healer(healer_name))
        except Exception as exc:
            dr = None
        if dr is None:
            decision, chosen_rr = None, {"revenue": 0.0, "rows": 0}
            outcome, detail, loaded = "CRASH", f"{healer_name} healer crashed the pipeline", False
        else:
            decision = dr.decisions.get(sc.source)
            chosen_rr = _rev_rows(ch, CHAOS_DAY)
            loaded = dr.loaded
            detected = bool(dr.decisions) or bool(dr.held_by)
            if decision:
                escalate_detail = "; ".join(decision.gate_failures) if decision.gate_failures else decision.root_cause
            else:
                escalate_detail = f"held by {dr.held_by}" if dr.held_by else ""
            outcome, detail = _score(sc.expected, dr.loaded, detected, snapshot(ch, CHAOS_DAY), truth,
                                     sc.rtol, escalate_detail)

        errs = errors_only(failing.violations) if failing else []
        flagged = sorted({v.column for v in errs if v.column})
        delivered = int(len(failing.raw)) if failing is not None and getattr(failing, "raw", None) is not None else None
        incident_path = ch.incidents / f"{CHAOS_DAY}_{sc.source}.md"

        return {
            "scenario": sc.name, "source": sc.source, "expected": sc.expected,
            "heldout": sc.heldout, "description": sc.description, "seed": seed, "healer": healer_name,
            "outcome": outcome, "detail": detail, "loaded": loaded,
            "chart": {
                "history": history,
                "chaos": {"day": CHAOS_DAY.isoformat(), "truth": truth_rr, "delivered": delivered,
                          "chosen": {**chosen_rr, "loaded": loaded},
                          "naive": {**naive_rr, "loaded": bool(naive_rr["rows"])}},
            },
            "samples": {
                "normal": _records(_clean_df(sc.source, seed)),
                "arrived": _records(failing.raw if failing else None),
                "flagged_columns": flagged,
            },
            "violations": [{"code": v.code, "column": v.column, "message": v.message} for v in errs],
            "decision": None if decision is None else {
                "action": decision.action, "healer": decision.healer, "confidence": decision.confidence,
                "root_cause": decision.root_cause, "steps": list(decision.steps),
                "ops": [o.as_dict() for o in decision.ops], "gate_failures": list(decision.gate_failures),
            },
            "patch_yaml": yaml.safe_dump({"ops": [o.as_dict() for o in decision.ops]}, sort_keys=False, allow_unicode=True).strip()
            if decision and decision.action == "heal" and decision.ops else "",
            "incident_md": incident_path.read_text(encoding="utf-8") if incident_path.exists() else "",
        }
    finally:
        shutil.rmtree(scratch, ignore_errors=True)


def _clean_df(source: str, seed: int):
    import pandas as pd
    return pd.DataFrame(_CLEAN[source](seed, CHAOS_DAY))


def precompute(seed: int = 1, healer_name: str = "rules") -> list[dict]:
    """All 28 scenarios for the static JSON the site shows instantly."""
    from shp.chaos import SCENARIOS
    return [run_simulation(s.name, seed, healer_name) for s in SCENARIOS]


# -- Bring your own CSV ----------------------------------------------------------------------
# A master source has no history: the contract's learned `baseline` drives the volume and
# distribution checks instead (see shp.infer / shp.contracts.validate).
UPLOAD_DAY = CHAOS_DAY


def _read_csv(text: str):
    import pandas as pd
    return pd.read_csv(io.StringIO(text), dtype=str, keep_default_na=False, na_values=[""], engine="python")


def infer_yaml(csv_text: str, kind: str = "master", source: str = "upload") -> str:
    """Learn a contract from a known-good CSV, as editable YAML."""
    return yaml.safe_dump(infer_contract(_read_csv(csv_text), source=source, kind=kind), sort_keys=False, allow_unicode=True).strip()


def run_upload(csv_text: str, contract_yaml: str, healer_name: str = "rules") -> dict:
    """Validate an uploaded CSV against a (possibly edited) contract, heal through the safety gate,
    and return everything the UI shows: violations, patch, gate verdict, before/after, downloads."""
    spec = yaml.safe_load(contract_yaml)
    source = spec["source"]
    contract = Contract(**spec)
    root = Path(tempfile.mkdtemp(prefix="shp-byo-"))
    try:
        ws = Workspace(root, contracts={source: contract})
        folder = ws.landing / UPLOAD_DAY.isoformat()
        folder.mkdir(parents=True, exist_ok=True)
        (folder / f"{source}.{contract.format}").write_text(csv_text, encoding="utf-8")

        res = process_source(ws, source, UPLOAD_DAY, references={})
        before = res.raw
        pre_errors = errors_only(res.violations)
        clean = res.ok
        decision = gate_passed = None
        gate_reasons: list[str] = []
        incident_md = ""

        if not clean and healer_name != "none":
            incident = Incident(ws, source, UPLOAD_DAY, res, {})
            decision = _healer(healer_name).heal(incident)
            if decision.action == "heal":
                gate = verify(incident, decision.ops)
                gate_passed, gate_reasons = gate.passed, list(gate.reasons)
                if gate.passed:
                    res = gate.result
                else:
                    decision.action, decision.gate_failures = "escalate", gate.reasons
            incident_md = render_incident(incident, decision)

        healed = (not clean) and res.ok
        after = res.typed
        outcome = "CLEAN" if clean else "HEALED" if healed else "ESCALATED"
        cols = list(contract.columns)
        return {
            "outcome": outcome,
            "source": source,
            "rows": 0 if before is None else int(len(before)),
            "violations": [{"code": v.code, "column": v.column, "message": v.message} for v in pre_errors],
            "columns": cols,
            "before": _records(before, SAMPLE_ROWS),
            "after": _records(after[cols] if after is not None else None, SAMPLE_ROWS),
            "decision": None if decision is None else {
                "action": decision.action, "healer": decision.healer, "confidence": decision.confidence,
                "root_cause": decision.root_cause, "steps": list(decision.steps),
                "ops": [o.as_dict() for o in decision.ops], "gate_failures": list(decision.gate_failures),
            },
            "gate": None if gate_passed is None else {"passed": gate_passed, "reasons": gate_reasons},
            "patch_yaml": yaml.safe_dump({"ops": [o.as_dict() for o in decision.ops]}, sort_keys=False, allow_unicode=True).strip()
            if decision and decision.action == "heal" and decision.ops else "",
            "incident_md": incident_md,
            "cleaned_csv": after.to_csv(index=False) if healed or clean else "",
        }
    finally:
        shutil.rmtree(root, ignore_errors=True)
