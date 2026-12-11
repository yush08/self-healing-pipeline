"""The verification gate. No fix reaches the warehouse unless it passes every check here,
whoever proposed it (rule engine or LLM). This is what makes letting an agent touch a production
pipeline acceptable: the agent can only *propose*; the gate decides."""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from datetime import date
from typing import TYPE_CHECKING

from ..adapter import Op
from ..contracts import errors_only

if TYPE_CHECKING:
    from ..pipeline import Incident, SourceResult


@dataclass
class GateResult:
    passed: bool
    reasons: list[str] = field(default_factory=list)
    result: "SourceResult | None" = None


def policy_violations(incident: "Incident", ops: list[Op]) -> list[str]:
    reasons = []
    contract = incident.contract
    for op in ops:
        if op.op == "fill_null":
            reasons.append(f"policy: '{op.describe()}' invents data; nulls must be fixed upstream")
        if op.op == "scale":
            try:
                exp = math.log10(abs(float(op.arg)))
            except (ValueError, ZeroDivisionError):
                reasons.append(f"policy: scale factor {op.arg!r} is not a number")
                continue
            if abs(exp - round(exp)) > 1e-9 or float(op.arg) <= 0:
                reasons.append(f"policy: scale factor {op.arg} is not a positive power of 10 (unit changes only)")
        if op.op == "fallback_last_good":
            if contract.kind != "reference":
                reasons.append(f"policy: '{contract.source}' is {contract.kind} data; an old snapshot "
                               "would duplicate or lose records")
            else:
                snap = incident.ws.last_good(contract.source)
                if snap is not None:
                    age = (incident.day - date.fromisoformat(snap[1])).days
                    if age > contract.max_staleness_days:
                        reasons.append(f"policy: last good snapshot is {age} days old "
                                       f"(max {contract.max_staleness_days})")
        if op.op == "map_value":
            col_spec = contract.columns.get(op.column, {})
            old, _, new = op.arg.partition("=>")
            if "allowed" in col_spec and old.lower() != new.lower():
                reasons.append(f"policy: mapping {old!r} to {new!r} changes business meaning; "
                               "only case-only mappings of categorical values are automatic")
    return reasons


def verify(incident: "Incident", ops: list[Op]) -> GateResult:
    reasons = policy_violations(incident, ops)
    if reasons:
        return GateResult(False, reasons)
    result = incident.dry_run(ops)
    errs = errors_only(result.violations)
    if errs:
        return GateResult(False, [f"still failing: {v.code} {v.column or ''} - {v.message}" for v in errs], result)
    if result.typed is None:
        return GateResult(False, ["patched frame could not be built"], result)
    # rows may only disappear through exact de-duplication
    if result.fresh and result.raw is not None:
        dedupe = any(o.op == "dedupe_exact" for o in ops)
        expected = len(result.raw.astype(str).drop_duplicates()) if dedupe else len(result.raw)
        if len(result.typed) != expected:
            return GateResult(False, [f"patch changed row count {len(result.raw)} -> {len(result.typed)}"], result)
    return GateResult(True, [], result)
