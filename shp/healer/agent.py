"""Tier 2: an LLM data engineer (Claude) for breakages the playbooks don't cover.

It investigates with read-only tools, dry-runs candidate patches against the real contract,
and submits either a patch or an escalation. It can only *propose*: whatever it submits still
goes through the same verification gate as the rule engine."""
from __future__ import annotations

import json
import os

import pandas as pd

from ..adapter import OPS, Op, PatchError, apply_ops
from ..contracts import errors_only
from .base import Decision, Healer
from .gate import policy_violations

MODEL = os.environ.get("SHP_MODEL", "claude-opus-5-5")
PRICE_PER_MTOK = {"claude-opus-5-5": (4.0, 20.0), "claude-sonnet-5-5": (2.0, 10.0), "claude-haiku-5-5": (0.10, 0.50)}

SYSTEM = f"""You are the on-call data engineer for a production ELT pipeline. A daily delivery from an
upstream source failed its data contract. Find the root cause and decide between two actions:

1. HEAL - the data is correct but its *format* drifted (renamed fields, new date format, number
   formatting, unit change, re-sent duplicates, delimiter change, nested fields, missing reference feed).
   Express the fix as a patch: an ordered list of operations from this language only:
{json.dumps(OPS, indent=2)}
2. ESCALATE - the *content* is wrong or ambiguous (missing records, nulls, conflicting values, new
   business categories, impossible values, anything where you would have to guess). A wrong fix that
   silently corrupts the warehouse is far worse than a page to a human. Never invent, impute or
   reinterpret business values.

Rules:
- Investigate before acting. Look at raw records and column profiles; don't guess from names alone.
- The patch you submit is the COMPLETE list of ops for this source; keep any existing ops still needed.
- Always dry_run_patch your final patch and only submit "heal" if the dry run has zero errors.
- Prefer the smallest patch that explains every violation.
- Finish by calling submit_decision exactly once."""

_OP_SCHEMA = {
    "type": "object",
    "properties": {
        "op": {"type": "string", "enum": sorted(OPS)},
        "column": {"type": "string", "description": "Column the op applies to, '' if none."},
        "arg": {"type": "string", "description": "Op argument as a string, '' if none."},
    },
    "required": ["op", "column", "arg"],
    "additionalProperties": False,
}

TOOLS = [
    {"name": "inspect_raw", "strict": True,
     "description": "Return the first n records of today's delivery as received (after the existing patch, "
                    "before type casting), plus its column list and row count.",
     "input_schema": {"type": "object", "properties": {"n": {"type": "integer"}},
                      "required": ["n"], "additionalProperties": False}},
    {"name": "inspect_file_text", "strict": True,
     "description": "Return the first n lines of the raw delivered file as text (useful for CSV dialect issues).",
     "input_schema": {"type": "object", "properties": {"n": {"type": "integer"}},
                      "required": ["n"], "additionalProperties": False}},
    {"name": "profile_column", "strict": True,
     "description": "Profile one column of today's delivery next to the same column in the last accepted "
                    "delivery: dtype, null rate, distinct count, top values, numeric summary.",
     "input_schema": {"type": "object", "properties": {"column": {"type": "string"}},
                      "required": ["column"], "additionalProperties": False}},
    {"name": "dry_run_patch", "strict": True,
     "description": "Apply a candidate patch (the complete op list) in a sandbox and re-validate against the "
                    "contract. Returns remaining violations and any policy objections. Changes nothing.",
     "input_schema": {"type": "object", "properties": {"ops": {"type": "array", "items": _OP_SCHEMA}},
                      "required": ["ops"], "additionalProperties": False}},
    {"name": "submit_decision", "strict": True,
     "description": "Submit the final decision. Call exactly once, after investigating.",
     "input_schema": {"type": "object", "properties": {
         "action": {"type": "string", "enum": ["heal", "escalate"]},
         "ops": {"type": "array", "items": _OP_SCHEMA, "description": "Complete patch; [] when escalating."},
         "root_cause": {"type": "string", "description": "One or two sentences a human on-call can act on."},
         "confidence": {"type": "number", "description": "0 to 1."}},
         "required": ["action", "ops", "root_cause", "confidence"], "additionalProperties": False}},
]


def _jsonable(df: pd.DataFrame, n: int) -> list[dict]:
    return json.loads(df.head(n).to_json(orient="records", date_format="iso", default_handler=str))


class AgentHealer(Healer):
    name = "agent"

    def __init__(self, client=None, model: str = MODEL, max_turns: int = 14, effort: str = "high"):
        if client is None:
            import anthropic
            client = anthropic.Anthropic()
        self.client = client
        self.model = model
        self.max_turns = max_turns
        self.effort = effort

    # -- tools -------------------------------------------------------------------------------
    def _run_tool(self, incident, name: str, args: dict) -> str:
        res = incident.result
        current = apply_ops(res.raw, [o for o in res.ops]) if res.raw is not None else None
        if name == "inspect_raw":
            if current is None:
                return "No data was delivered for this source today."
            n = max(1, min(int(args["n"]), 25))
            return json.dumps({"rows": len(current), "columns": list(map(str, current.columns)),
                               "records": _jsonable(current, n)}, default=str)
        if name == "inspect_file_text":
            path = incident.ws.file_for(incident.source, incident.day)
            if not path.exists():
                return f"{path.name} does not exist for {incident.day}."
            lines = path.read_text(encoding="utf-8", errors="replace").splitlines()[: max(1, min(int(args["n"]), 40))]
            return "\n".join(lines)
        if name == "profile_column":
            col = args["column"]
            out = {}
            if current is not None and col in current.columns:
                out["today"] = _profile(current[col])
            snap = incident.ws.last_good(incident.source)
            if snap is not None and col in snap[0].columns:
                out["last_accepted"] = _profile(snap[0][col])
            return json.dumps(out or {"error": f"column {col!r} not found today or in the last accepted delivery"},
                              default=str)
        if name == "dry_run_patch":
            ops = [Op.parse(o) for o in args["ops"]]
            objections = policy_violations(incident, ops)
            result = incident.dry_run(ops)
            return json.dumps({
                "policy_objections": objections,
                "errors": [v.as_dict() for v in errors_only(result.violations)],
                "warnings": [v.as_dict() for v in result.violations if v.severity == "warning"],
                "rows_after_patch": None if result.typed is None else len(result.typed),
                "note": result.note,
            }, default=str)
        raise ValueError(f"unknown tool {name}")

    # -- loop ---------------------------------------------------------------------------------
    @staticmethod
    def _brief(incident) -> dict:
        res = incident.result
        return {
            "source": incident.source, "batch_date": incident.day.isoformat(),
            "contract": incident.contract.as_dict(),
            "existing_patch": [o.as_dict() for o in res.ops],
            "violations": [v.as_dict() for v in res.violations],
        }

    def heal(self, incident) -> Decision:
        brief = self._brief(incident)
        messages = [{"role": "user", "content":
                     "Today's delivery failed. Incident brief:\n" + json.dumps(brief, indent=1, default=str)}]
        steps: list[str] = []
        cost = 0.0
        price_in, price_out = PRICE_PER_MTOK.get(self.model, (4.0, 20.0))

        for _ in range(self.max_turns):
            response = self.client.beta.messages.create(
                model=self.model,
                max_tokens=16000,
                system=SYSTEM,
                tools=TOOLS,
                messages=messages,
                thinking={"type": "adaptive"},
                output_config={"effort": self.effort},
                betas=["server-side-fallback-2026-07-01"],
                fallbacks="default",
            )
            usage = getattr(response, "usage", None)
            if usage is not None:
                cost += (getattr(usage, "input_tokens", 0) * price_in
                         + getattr(usage, "output_tokens", 0) * price_out) / 1e6
            if response.stop_reason == "refusal":
                steps.append("model declined the request")
                break
            messages.append({"role": "assistant", "content": response.content})
            calls = [b for b in response.content if b.type == "tool_use"]
            if not calls:
                if response.stop_reason in ("end_turn", "max_tokens"):
                    messages.append({"role": "user", "content": "Finish by calling submit_decision."})
                    continue
                continue

            results = []
            for call in calls:
                args = call.input if isinstance(call.input, dict) else json.loads(call.input)
                steps.append(f"{call.name}({json.dumps(args, default=str)[:200]})")
                if call.name == "submit_decision":
                    try:
                        ops = [Op.parse(o) for o in args.get("ops", [])]
                    except ValueError as exc:
                        results.append({"type": "tool_result", "tool_use_id": call.id,
                                        "content": f"Invalid patch: {exc}", "is_error": True})
                        continue
                    return Decision(args["action"], ops if args["action"] == "heal" else [],
                                    args.get("root_cause", ""), float(args.get("confidence", 0.0)),
                                    self.name, steps, cost_usd=round(cost, 4))
                try:
                    content, is_error = self._run_tool(incident, call.name, args), False
                except (ValueError, KeyError, PatchError) as exc:
                    content, is_error = f"Error: {exc}", True
                results.append({"type": "tool_result", "tool_use_id": call.id,
                                "content": content[:12000], "is_error": is_error})
            messages.append({"role": "user", "content": results})

        steps.append("agent did not reach a decision")
        return Decision("escalate", [], "agent did not reach a decision", 0.0, self.name, steps,
                        cost_usd=round(cost, 4))


def _profile(s: pd.Series) -> dict:
    out = {"dtype": str(s.dtype), "null_rate": round(float(s.isna().mean()), 4),
           "distinct": int(s.nunique(dropna=True)),
           "top_values": {str(k): int(v) for k, v in s.astype("string").value_counts().head(8).items()}}
    num = pd.to_numeric(s, errors="coerce") if not pd.api.types.is_datetime64_any_dtype(s) else None
    if num is not None and num.notna().mean() > 0.9:
        out["numeric"] = {k: round(float(v), 4) for k, v in num.describe().items()}
    return out


class HybridHealer(Healer):
    """Rules first (free, instant). The agent only gets the incidents rules couldn't resolve."""
    name = "hybrid"

    def __init__(self, rules: Healer, agent: Healer):
        self.rules, self.agent = rules, agent

    def heal(self, incident) -> Decision:
        first = self.rules.heal(incident)
        if first.action == "heal":
            return first
        second = self.agent.heal(incident)
        second.steps = [f"rules: {s}" for s in first.steps] + second.steps
        second.healer = "hybrid(agent)"
        return second
