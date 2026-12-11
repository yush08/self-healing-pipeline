"""Command line.

  python -m shp demo --scenario column_renamed      # one breakage, narrated end to end
  python -m shp bench --healer rules naive none     # offline benchmark, no API key needed
  python -m shp bench --healer hybrid --seeds 1      # rules + free local LLM agent (Ollama)
  python -m shp scenarios                           # list every chaos scenario
"""
from __future__ import annotations

import argparse
import shutil
import sys
import tempfile
from pathlib import Path

from . import bench
from .chaos import BY_NAME, SCENARIOS
from .generator import rng, write_landing
from .pipeline import Workspace, run_day, snapshot
from .report import render_incident


def make_healer(name: str, llm: str = "ollama"):
    from .healer.naive import NaiveHealer
    from .healer.rules import RuleHealer
    if name == "none":
        return None
    if name == "rules":
        return RuleHealer()
    if name == "naive":
        return NaiveHealer()
    from .healer.agent import AgentHealer, HybridHealer
    if llm == "claude":
        agent = AgentHealer()
    else:
        from .healer.free_llm import FreeLLMHealer
        agent = FreeLLMHealer(llm)
    if name == "agent":
        return agent
    if name == "hybrid":
        return HybridHealer(RuleHealer(), agent)
    raise SystemExit(f"unknown healer {name}")


def cmd_scenarios(_args) -> None:
    for s in SCENARIOS:
        tag = "held-out" if s.heldout else ""
        print(f"{s.name:<24} {s.source:<10} {s.expected:<12} {tag:<9} {s.description}")


def cmd_demo(args) -> None:
    scenario = BY_NAME[args.scenario]
    healer = make_healer(args.healer, args.llm)
    root = Path(args.workspace) if args.workspace else Path(tempfile.mkdtemp(prefix="shp-demo-"))
    if root.exists() and args.workspace:
        shutil.rmtree(root)
    print(f"Workspace: {root}\n\n1) Loading {bench.HISTORY_DAYS} clean days to learn baselines...")
    ws = bench.build_history(root, args.seed)
    print(f"2) Injecting chaos on {bench.CHAOS_DAY}: {scenario.name} - {scenario.description}")
    folder = write_landing(ws.landing, args.seed, bench.CHAOS_DAY)
    scenario.inject(folder, rng(args.seed, "chaos", scenario.name))
    print(f"3) Running the pipeline with healer={args.healer}\n")
    res = run_day(ws, bench.CHAOS_DAY, healer)
    if not res.decisions:
        print("No incident: every source passed its contract.")
    for source in res.decisions:
        path = ws.incidents / f"{bench.CHAOS_DAY}_{source}.md"
        print(path.read_text(encoding="utf-8"))
    print(f"Day loaded into warehouse: {res.loaded}" + (f" (quarantined by {res.held_by})" if not res.loaded else ""))
    if res.loaded:
        snap = snapshot(ws, bench.CHAOS_DAY)
        print(f"Revenue loaded for {bench.CHAOS_DAY}: ₹{snap.amount_inr.sum():,.0f} across {len(snap)} orders")
    print(f"\nLearned patches: {sorted(p.name for p in ws.patches.glob('*.yaml')) or 'none'}  ->  {ws.patches}")


def cmd_bench(args) -> None:
    seeds = list(range(1, args.seeds + 1))
    scenarios = [BY_NAME[n] for n in args.scenario] if args.scenario else None
    if args.heldout_only:
        scenarios = [s for s in (scenarios or SCENARIOS) if s.heldout]
    out = Path(args.out)
    results = {}
    for name in args.healer:
        print(f"\n=== healer: {name} ===")
        outcomes = bench.run_benchmark(make_healer(name, args.llm), seeds, scenarios)
        summary = bench.write_results(outcomes, name, out)
        results[name] = outcomes
        for part in ("known", "heldout"):
            sm = summary[part]
            if sm["runs"]:
                print(f"--> {part:<8} correct {sm['correct']}/{sm['runs']} ({sm['correct_rate']:.0%}), "
                      f"healed {sm['healed_rate']:.0%} of fixable, "
                      f"escalated {sm['escalation_precision']:.0%} of unfixable, "
                      f"WRONG FIXES {sm['wrong_fixes']}")
        print(f"--> LLM cost ${summary['llm_cost_usd']}")
    table = bench.scenario_table(results)
    (out / "scenario_matrix.md").write_text(table + "\n", encoding="utf-8")
    print("\n" + table)


def main(argv=None) -> None:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    p = argparse.ArgumentParser(prog="shp", description="Self-healing data pipeline")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("scenarios").set_defaults(fn=cmd_scenarios)
    d = sub.add_parser("demo")
    d.add_argument("--scenario", default="column_renamed", choices=sorted(BY_NAME))
    d.add_argument("--healer", default="rules", choices=["none", "rules", "naive", "agent", "hybrid"])
    d.add_argument("--seed", type=int, default=1)
    d.add_argument("--llm", default="ollama", choices=["ollama", "groq", "gemini", "claude"],
                   help="model behind the agent tier (ollama = free and local)")
    d.add_argument("--workspace", default=None)
    d.set_defaults(fn=cmd_demo)
    b = sub.add_parser("bench")
    b.add_argument("--healer", nargs="+", default=["none", "naive", "rules"],
                   choices=["none", "rules", "naive", "agent", "hybrid"])
    b.add_argument("--seeds", type=int, default=3)
    b.add_argument("--llm", default="ollama", choices=["ollama", "groq", "gemini", "claude"],
                   help="model behind the agent tier (ollama = free and local)")
    b.add_argument("--scenario", nargs="*", default=None)
    b.add_argument("--heldout-only", action="store_true")
    b.add_argument("--out", default="results")
    b.set_defaults(fn=cmd_bench)
    args = p.parse_args(argv)
    args.fn(args)


if __name__ == "__main__":
    main(sys.argv[1:])
