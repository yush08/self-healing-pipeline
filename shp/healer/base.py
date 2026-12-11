from __future__ import annotations

from dataclasses import dataclass, field
from typing import TYPE_CHECKING

from ..adapter import Op

if TYPE_CHECKING:
    from ..pipeline import Incident, SourceResult


@dataclass
class Decision:
    action: str                       # "heal" | "escalate"
    ops: list[Op] = field(default_factory=list)
    root_cause: str = ""
    confidence: float = 0.0
    healer: str = ""
    steps: list[str] = field(default_factory=list)   # reasoning / tool trace, for the incident report
    gate_failures: list[str] = field(default_factory=list)
    cost_usd: float = 0.0
    forced_result: "SourceResult | None" = None      # only the naive baseline uses this


class Healer:
    name = "base"
    trusted = False          # trusted healers bypass the verification gate (only the naive baseline)

    def heal(self, incident: "Incident") -> Decision:
        raise NotImplementedError
