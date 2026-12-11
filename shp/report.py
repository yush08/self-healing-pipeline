"""Incident reports: the artifact a human on-call reads (and the body of the auto-opened PR)."""
from __future__ import annotations

from typing import TYPE_CHECKING

import yaml

if TYPE_CHECKING:
    from .healer.base import Decision
    from .pipeline import Incident, Workspace


def render_incident(incident: "Incident", decision: "Decision") -> str:
    healed = decision.action == "heal"
    status = "AUTO-HEALED" if healed else "ESCALATED TO HUMAN"
    lines = [
        f"# Incident: `{incident.source}` delivery for {incident.day}: {status}",
        "",
        f"- **Healer:** {decision.healer}  ",
        f"- **Confidence:** {decision.confidence:.2f}  ",
    ]
    if decision.cost_usd:
        lines.append(f"- **LLM cost:** ${decision.cost_usd:.4f}  ")
    lines += ["", "## What broke", ""]
    for v in incident.result.violations:
        if v.severity == "error":
            lines.append(f"- `{v.code}` {('on `' + v.column + '`') if v.column else ''}: {v.message}")
    lines += ["", "## Root cause", "", decision.root_cause or "_not determined_", ""]
    if healed:
        lines += ["## Patch applied", "", "```yaml",
                  yaml.safe_dump({"ops": [o.as_dict() for o in decision.ops]}, sort_keys=False).strip(),
                  "```", "", "Verified before applying: contract passes with zero errors, row count preserved, "
                  "volume and distribution inside their baselines.", ""]
    else:
        lines += ["## Why this was not auto-fixed", ""]
        for r in decision.gate_failures or [decision.root_cause or "healer chose to escalate"]:
            lines.append(f"- {r}")
        lines += ["", "Today's data is **quarantined**: nothing for this day was loaded.", ""]
    if decision.steps:
        lines += ["## Investigation trace", ""] + [f"{i}. {s}" for i, s in enumerate(decision.steps, 1)] + [""]
    return "\n".join(lines)


def write_incident(ws: "Workspace", incident: "Incident", decision: "Decision") -> None:
    path = ws.incidents / f"{incident.day}_{incident.source}.md"
    path.write_text(render_incident(incident, decision), encoding="utf-8")
