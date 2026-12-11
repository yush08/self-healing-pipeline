"""The same investigating agent, driven by a FREE model through any OpenAI-compatible endpoint.

  ollama  - runs an open model on your own machine: no account, no key, no cost (default)
  groq    - free tier, needs GROQ_API_KEY (console.groq.com)
  gemini  - free tier, needs GEMINI_API_KEY (aistudio.google.com)

Model names change over time; override any preset with SHP_MODEL, and the endpoint with SHP_BASE_URL.
Smaller free models make more mistakes - which is exactly why every fix still has to pass the
verification gate. A weak model can waste a turn; it cannot corrupt the warehouse."""
from __future__ import annotations

import json
import os

from ..adapter import Op, PatchError
from .agent import SYSTEM, TOOLS, AgentHealer
from .base import Decision

PRESETS = {
    "ollama": {"base_url": "http://localhost:11434/v1", "key_env": None, "model": "qwen2.5:7b"},
    "groq": {"base_url": "https://api.groq.com/openai/v1", "key_env": "GROQ_API_KEY",
             "model": "llama-3.3-70b-versatile"},
    "gemini": {"base_url": "https://generativelanguage.googleapis.com/v1beta/openai/",
               "key_env": "GEMINI_API_KEY", "model": "gemini-2.5-flash"},
}

OPENAI_TOOLS = [{"type": "function", "function": {"name": t["name"], "description": t["description"],
                                                  "parameters": t["input_schema"]}} for t in TOOLS]


class FreeLLMHealer(AgentHealer):
    name = "agent"

    def __init__(self, provider: str = "ollama", client=None, model: str | None = None, max_turns: int = 14):
        preset = PRESETS[provider]
        self.provider = provider
        self.model = model or os.environ.get("SHP_MODEL") or preset["model"]
        self.max_turns = max_turns
        if client is None:
            from openai import OpenAI
            key = os.environ.get(preset["key_env"], "") if preset["key_env"] else "ollama"
            if not key:
                raise SystemExit(f"{provider} needs {preset['key_env']} (free at the provider's site), "
                                 "or use --llm ollama for a fully local, key-free model.")
            client = OpenAI(base_url=os.environ.get("SHP_BASE_URL", preset["base_url"]), api_key=key)
        self.client = client

    def heal(self, incident) -> Decision:
        messages = [{"role": "system", "content": SYSTEM},
                    {"role": "user", "content": "Today's delivery failed. Incident brief:\n"
                     + json.dumps(self._brief(incident), indent=1, default=str)}]
        steps: list[str] = []
        label = f"agent({self.provider}:{self.model})"
        for _ in range(self.max_turns):
            msg = self.client.chat.completions.create(
                model=self.model, messages=messages, tools=OPENAI_TOOLS, temperature=0,
            ).choices[0].message
            calls = msg.tool_calls or []
            messages.append({"role": "assistant", "content": msg.content or "",
                             **({"tool_calls": [c.model_dump() if hasattr(c, "model_dump") else c
                                                for c in calls]} if calls else {})})
            if not calls:
                messages.append({"role": "user", "content": "Use the tools to investigate, then call submit_decision."})
                continue
            for call in calls:
                name = call.function.name
                try:
                    args = json.loads(call.function.arguments or "{}")
                except json.JSONDecodeError as exc:
                    messages.append({"role": "tool", "tool_call_id": call.id,
                                     "content": f"Error: arguments were not valid JSON ({exc}). Try again."})
                    continue
                steps.append(f"{name}({json.dumps(args, default=str)[:200]})")
                if name == "submit_decision":
                    try:
                        ops = [Op.parse(o) for o in args.get("ops", [])]
                        action = args["action"]
                        assert action in ("heal", "escalate")
                    except (ValueError, KeyError, AssertionError) as exc:
                        messages.append({"role": "tool", "tool_call_id": call.id,
                                         "content": f"Error: invalid decision ({exc}). Fix it and call submit_decision again."})
                        continue
                    return Decision(action, ops if action == "heal" else [], args.get("root_cause", ""),
                                    float(args.get("confidence", 0.0) or 0.0), label, steps)
                try:
                    content = self._run_tool(incident, name, args)
                except (ValueError, KeyError, TypeError, PatchError) as exc:
                    content = f"Error: {exc}"
                messages.append({"role": "tool", "tool_call_id": call.id, "content": content[:12000]})
        steps.append("agent did not reach a decision")
        return Decision("escalate", [], "agent did not reach a decision", 0.0, label, steps)
