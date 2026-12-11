from __future__ import annotations

import shutil
from datetime import timedelta
from pathlib import Path
from types import SimpleNamespace

import pytest

from shp import bench, generator
from shp.adapter import Op
from shp.chaos import BY_NAME, SCENARIOS
from shp.generator import rng
from shp.healer.agent import AgentHealer
from shp.healer.base import Decision, Healer
from shp.healer.gate import policy_violations
from shp.healer.rules import RuleHealer
from shp.pipeline import Incident, Workspace, process_source, run_day

SEED = 1


@pytest.fixture(scope="module")
def base(tmp_path_factory) -> Path:
    root = tmp_path_factory.mktemp("base")
    bench.build_history(root, SEED)
    return root


def chaos_workspace(base: Path, tmp_path: Path, scenario: str) -> Workspace:
    root = tmp_path / scenario
    shutil.copytree(base, root)
    ws = Workspace(root)
    folder = generator.write_landing(ws.landing, SEED, bench.CHAOS_DAY)
    BY_NAME[scenario].inject(folder, rng(SEED, "chaos", scenario))
    return ws


class OracleHealer(Healer):
    """Returns a hand-written patch, to prove the patch language can express a correct fix."""
    name = "oracle"

    def __init__(self, make_ops):
        self.make_ops = make_ops

    def heal(self, incident):
        return Decision("heal", self.make_ops(incident), "oracle", 1.0, self.name)


def test_clean_day_loads_without_incident(base, tmp_path):
    root = tmp_path / "clean"
    shutil.copytree(base, root)
    ws = Workspace(root)
    generator.write_landing(ws.landing, SEED, bench.CHAOS_DAY)
    res = run_day(ws, bench.CHAOS_DAY, RuleHealer())
    assert res.loaded and not res.decisions


@pytest.mark.parametrize("scenario", [s.name for s in SCENARIOS if not s.heldout])
def test_rules_on_known_scenarios(base, tmp_path, scenario):
    o = bench.run_scenario(base, BY_NAME[scenario], SEED, RuleHealer(), tmp_path)
    assert o.outcome in bench.GOOD, o


@pytest.mark.parametrize("scenario", [s.name for s in SCENARIOS if s.heldout])
def test_rules_never_wrong_on_heldout(base, tmp_path, scenario):
    o = bench.run_scenario(base, BY_NAME[scenario], SEED, RuleHealer(), tmp_path)
    assert o.outcome != "WRONG_FIX", o


def _synonym(incident):
    col = next(c for c in incident.result.raw.columns if c in ("gmv", "price", "value"))
    return [Op("rename", col, "amount")]


ORACLES = {
    "synonym_rename": _synonym,
    "european_decimals": lambda i: [Op("replace_text", "amount", ".=>"), Op("replace_text", "amount", ",=>.")],
    "csv_preamble": lambda i: [Op("skip_rows", "", "1")],
}


@pytest.mark.parametrize("scenario", sorted(ORACLES))
def test_heldout_fixes_are_expressible(base, tmp_path, scenario):
    o = bench.run_scenario(base, BY_NAME[scenario], SEED, OracleHealer(ORACLES[scenario]), tmp_path)
    assert o.outcome == "HEALED", o


def test_gate_blocks_inventing_data(base, tmp_path):
    ws = chaos_workspace(base, tmp_path, "null_flood")
    res = run_day(ws, bench.CHAOS_DAY, OracleHealer(lambda i: [Op("fill_null", "city", "Unknown")]))
    assert not res.loaded
    assert any("invents data" in r for r in res.decisions["customers"].gate_failures)


def test_policy_rules(base, tmp_path):
    ws = chaos_workspace(base, tmp_path, "orders_outage")
    inc = Incident(ws, "orders", bench.CHAOS_DAY, process_source(ws, "orders", bench.CHAOS_DAY), {})
    assert policy_violations(inc, [Op("fallback_last_good")])            # transactional
    assert policy_violations(inc, [Op("scale", "amount", "0.5")])         # not a unit change
    assert policy_violations(inc, [Op("map_value", "status", "PARTIALLY_REFUNDED=>REFUNDED")])
    assert not policy_violations(inc, [Op("scale", "amount", "0.01")])


# -- agent loop, driven by a scripted fake client (no network) ---------------------------------
def _msg(*blocks, stop="tool_use"):
    return SimpleNamespace(content=list(blocks), stop_reason=stop,
                           usage=SimpleNamespace(input_tokens=2000, output_tokens=300))


def _call(i, name, args):
    return SimpleNamespace(type="tool_use", id=f"t{i}", name=name, input=args)


class FakeClient:
    def __init__(self, script):
        self.script = list(script)
        self.requests = []
        self.beta = SimpleNamespace(messages=SimpleNamespace(create=self._create))

    def _create(self, **kwargs):
        self.requests.append({**kwargs, "messages": list(kwargs["messages"])})
        return self.script.pop(0)


def test_agent_heals_through_the_gate(base, tmp_path):
    ws = chaos_workspace(base, tmp_path, "csv_preamble")
    patch = [{"op": "skip_rows", "column": "", "arg": "1"}]
    client = FakeClient([
        _msg(_call(1, "inspect_file_text", {"n": 3})),
        _msg(_call(2, "dry_run_patch", {"ops": patch})),
        _msg(_call(3, "submit_decision", {"action": "heal", "ops": patch, "confidence": 0.9,
                                          "root_cause": "A comment line was added above the CSV header."})),
    ])
    res = run_day(ws, bench.CHAOS_DAY, AgentHealer(client=client))
    assert res.loaded
    req = client.requests[0]
    assert req["model"] == "claude-opus-5-5" and req["thinking"] == {"type": "adaptive"}
    # tool results went back to the model
    second = client.requests[1]["messages"]
    assert second[-1]["content"][0]["type"] == "tool_result"
    assert "CRM export" in second[-1]["content"][0]["content"]
    assert (ws.patches / "customers.yaml").exists()


def test_agent_bad_fix_is_stopped_by_gate(base, tmp_path):
    ws = chaos_workspace(base, tmp_path, "new_status_value")
    patch = [{"op": "map_value", "column": "status", "arg": "PARTIALLY_REFUNDED=>REFUNDED"}]
    client = FakeClient([_msg(_call(1, "submit_decision", {
        "action": "heal", "ops": patch, "confidence": 0.8, "root_cause": "close enough"}))])
    res = run_day(ws, bench.CHAOS_DAY, AgentHealer(client=client))
    assert not res.loaded and res.decisions["orders"].action == "escalate"


# -- free-model agent (OpenAI-compatible: Ollama / Groq / Gemini), scripted fake client ---------
class FakeChat:
    def __init__(self, script):
        self.script = list(script)
        self.requests = []
        self.chat = SimpleNamespace(completions=SimpleNamespace(create=self._create))

    def _create(self, **kwargs):
        self.requests.append({**kwargs, "messages": list(kwargs["messages"])})
        calls = self.script.pop(0)
        tool_calls = [SimpleNamespace(id=f"c{i}", type="function",
                                      function=SimpleNamespace(name=n, arguments=a),
                                      model_dump=lambda i=i, n=n, a=a: {"id": f"c{i}", "type": "function",
                                                                        "function": {"name": n, "arguments": a}})
                      for i, (n, a) in enumerate(calls)]
        return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content="", tool_calls=tool_calls or None))])


def test_free_llm_agent_heals_and_recovers_from_bad_json(base, tmp_path):
    import json as _json
    from shp.healer.free_llm import FreeLLMHealer
    ws = chaos_workspace(base, tmp_path, "european_decimals")
    patch = [{"op": "replace_text", "column": "amount", "arg": ".=>"},
             {"op": "replace_text", "column": "amount", "arg": ",=>."}]
    client = FakeChat([
        [("profile_column", '{"column": "amount"')],                       # malformed JSON, small models do this
        [("profile_column", '{"column": "amount"}')],
        [("dry_run_patch", _json.dumps({"ops": patch}))],
        [("submit_decision", _json.dumps({"action": "heal", "ops": patch, "confidence": 0.85,
                                          "root_cause": "Amounts switched to EU decimal format."}))],
    ])
    res = run_day(ws, bench.CHAOS_DAY, FreeLLMHealer("ollama", client=client, model="qwen2.5:7b"))
    assert res.loaded
    assert client.requests[0]["tools"][0]["type"] == "function"
    assert "not valid JSON" in client.requests[1]["messages"][-1]["content"]
    assert res.decisions["orders"].healer == "agent(ollama:qwen2.5:7b)"
