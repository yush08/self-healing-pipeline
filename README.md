# Self-Healing Data Pipeline

**A data pipeline that repairs its own breakages, and knows when *not* to.**

Upstream data breaks constantly: a vendor renames a field, switches date formats, starts sending
amounts in paise, re-sends yesterday's file. Most teams either get paged at 3 a.m. or "fix" it
by coercing errors away, which keeps the job green while the dashboard goes quietly wrong.

This project injects **28 kinds of realistic breakage** into a live ELT pipeline (an e-commerce
star schema in DuckDB) and measures how three strategies respond. Every outcome is scored
against ground truth, so it never takes the pipeline's own word for it.

| Strategy | Correct outcome | Fixable breaks healed | Unfixable breaks escalated | **Silent corruptions** |
|---|---|---|---|---|
| No healing (contracts only) | 30 / 84 | 0% | 100% | **0** |
| Naive "make it green" (coerce + drop bad rows) | 12 / 84 | 11% | 11% | **60**  |
| **Rule engine + verification gate** | **75 / 84** | **83%** | **100%** | **0** |

*84 runs = 28 scenarios × 3 random seeds. "Silent corruption" means the pipeline loaded data that
differs from the ground truth for that day, or loaded data it should have quarantined.*

**The headline:** the naive auto-fix most teams ship loaded wrong data in **71% of incidents**.
The self-healing pipeline auto-repaired 4 out of 5 fixable breakages and **never loaded a wrong number**.

An optional LLM agent tier (rules + a free local model) targets the breakages the rules escalate;
see [The agent tier, for free](#the-agent-tier-for-free) to benchmark it yourself.

---

## Live demo

**▶ [Try it in your browser](https://self-healing-pipeline-bice.vercel.app)** — the real Python pipeline
compiled to WebAssembly (Pyodide). There is no backend, and any CSV you upload never leaves your
computer.

[![The live simulator healing a column-rename breakage](docs/simulator.png)](https://self-healing-pipeline-bice.vercel.app)

Five pages: an **Overview**, a **live simulator** (run any of the 28 breakages against any healer,
in-browser), **bring your own CSV** (infer a contract from a known-good file, then validate / heal /
gate your own delivery), a **benchmark** matrix read straight from `results/*.json`, and a
plain-language **how it works**.

### Run the site locally

```bash
cd web
npm ci
npm run dev            # http://localhost:5173
```

`npm run build` type-checks and bundles to `web/dist`; `npm run test:e2e` runs the Playwright suite
(headless Chromium) against the built site.

### Deploy it (Vercel)

`vercel.json` at the repo root means there is nothing to configure:

1. Import the repo at [vercel.com/new](https://vercel.com/new).
2. Leave every setting at its default and click **Deploy**.

The build runs `cd web && npm ci && npm run build` and publishes `web/dist`. The bundler reads the
real `shp/` package and `contracts/` from the repo root, so the site always runs the same code as
the CLI and the test suite. Routing is hash-based, so deep links and refreshes never 404.

---

## How it works

```mermaid
flowchart LR
    V[Vendors<br/>orders API · CRM CSV · FX feed] -->|daily files| L[Landing zone]
    C[Chaos injector<br/>28 breakage types] -.->|sabotage| L
    L --> E[Extract] --> A[Adapter<br/>learned patches] --> K{Data contract<br/>schema · types · nulls · enums<br/>volume · distribution · freshness}
    K -->|pass| W[(DuckDB star schema<br/>fact_orders + 3 dims)]
    K -->|fail| H["Healer<br/>tier 1: rule playbooks<br/>tier 2: LLM agent<br/>(free local model)"]
    H -->|proposed patch| G{Verification gate<br/>policy · dry run · row count}
    G -->|pass| P[Save patch + incident report] --> A
    G -->|fail| Q[Quarantine the day<br/>+ escalate to human]
```

**1. Data contracts** (`contracts/*.yaml`) declare what each source must look like: types, allowed
values, null limits, date windows, foreign keys, and statistical baselines learned from history
(daily volume, median values). Contracts catch the breakages that *don't* crash anything, like a
silent switch to paise (amounts ×100) or yesterday's file re-sent as today's.

**2. Patches, not code.** A healer can't write arbitrary Python into a production pipeline. It
emits a small declarative patch (`rename`, `parse_datetime`, `clean_numeric`, `scale`,
`dedupe_exact`, `skip_rows`, …). Patches are YAML, reviewable in a pull request, replayed on every
future run, and safe to dry-run in a sandbox:

```yaml
# patches/orders.yaml  (learned automatically)
note: "'amount' missing; 'total_amount' matches (name 100/100, values 100%)"
ops:
- {op: rename, column: total_amount, arg: amount}
```

**3. Two-tier healing.**
- **Tier 1: rule playbooks** (`shp/healer/rules.py`). Instant, free and explainable. They fix
  known drift patterns and escalate anything they can't prove.
- **Tier 2: LLM agent** (`shp/healer/free_llm.py`, `shp/healer/agent.py`). For breakages no
  playbook covers. It runs **free** on a local open model through Ollama (or the Groq / Gemini
  free tiers), with Claude as an optional upgrade. It
  investigates with read-only tools (`inspect_raw`, `inspect_file_text`, `profile_column`),
  iterates with `dry_run_patch`, then submits a patch or an escalation with a root-cause note.

**4. The verification gate** (`shp/healer/gate.py`) is the key safety idea: *healers only
propose, the gate decides*. No fix is applied unless it passes every check:
- **Policy:** never invent data (`fill_null` is banned), only scale by powers of 10, old
  snapshots only for reference data, no remapping of business categories.
- **Dry run:** the patched data must pass the full contract with zero errors.
- **Row preservation:** no rows may disappear except exact duplicates.

Because of this, an LLM (even a small free one) can be given real power over a production pipeline. In the test suite,
an agent that tries to map a new status `PARTIALLY_REFUNDED → REFUNDED` is stopped by the gate.

**5. Atomic days.** If any source is still broken after healing, the whole day is quarantined.
Nothing half-loads.

## The benchmark (and keeping it honest)

`shp/chaos.py` defines each breakage *and the correct response to it*:

- **Should heal (format drift):** renamed/camelCase/nested columns, DD/MM and epoch timestamps,
  `"₹1,234.50"` strings, paise instead of rupees, re-sent duplicates, `;` delimiters, lowercase
  enums, `CUST-000123` ids, missing FX feed (fall back to yesterday's rates).
- **Should escalate (bad content):** 60% null cities, 70% of orders missing, the same order_id
  with different amounts, an unknown status, negative amounts, an orders outage.

**Held-out set.** If the same person writes the rules and the tests, scoring 100% proves very
little. So 7 scenarios were written **after the rule engine was frozen**, to measure
generalisation:

| Rule engine | Known scenarios (63 runs) | Held-out scenarios (21 runs) |
|---|---|---|
| Correct | 100% | 57% |
| Fixable breaks healed | 100% | 25% |
| Wrong fixes | 0 | 0 |

The held-out set did its job: it caught a real bug. Inverted FX rates (USD per INR instead of
INR per USD) moved the median by 0.000144×. The contract stored that ratio rounded to 4 decimals,
which is exactly 0.0001, so the rules read it as a clean "×10⁻⁴ unit change" and scaled the rates
by 10,000. The gate's distribution band happened to pass the result. Both are fixed: exact ratios
are kept, and a unit-change fix must now bring data back within ±15% of baseline. That cut wrong
fixes from 3 to 0.

The rules escalate 3 held-out breakages that *are* fixable: a synonym rename (`amount → gmv`),
EU decimals (`1.234,50`), and a comment line above a CSV header. Those are the agent's job. The
test suite proves a correct patch exists for each one (`test_heldout_fixes_are_expressible`), so
the agent's score is not capped by the patch language.

Full per-scenario results: [`results/scenario_matrix.md`](results/scenario_matrix.md) ·
raw runs: [`results/*.json`](results/)

## Run it

```bash
pip install -r requirements.txt
python -m shp scenarios                                   # list the 28 breakages
python -m shp demo --scenario unit_change_minor           # watch one incident end to end
python -m shp bench --healer none naive rules             # offline benchmark (~3 min, no API key)
pytest -q                                                 # 49 tests
```

### The agent tier, for free

Everything above runs offline at no cost. The LLM agent defaults to a **local open model via
[Ollama](https://ollama.com)**: no account, no API key, no cost.

```bash
ollama pull qwen2.5:7b                                    # one-time download (~4.7 GB)
python -m shp demo --scenario european_decimals --healer hybrid
python -m shp bench --healer hybrid --seeds 3 --heldout-only
```

There's no GPU or no room for the model? Use a free hosted tier instead:

```bash
export GROQ_API_KEY=...     && python -m shp bench --healer hybrid --llm groq     # console.groq.com
export GEMINI_API_KEY=...   && python -m shp bench --healer hybrid --llm gemini   # aistudio.google.com
```

`SHP_MODEL` overrides the model name for any provider. `--llm claude` uses the Claude API (paid).
A small free model makes more mistakes than a frontier one, but it can't corrupt the
warehouse: every fix it proposes still has to pass the verification gate.

Every incident writes a report like [`docs/example_incident.md`](docs/example_incident.md):
what broke, the root cause, the patch, and the investigation trace.

## Project layout

```
contracts/        data contracts (YAML)
shp/generator.py  deterministic vendor simulator (orders API, CRM CSV, FX feed)
shp/chaos.py      28 breakage scenarios, each with its expected correct response
shp/contracts.py  contract validator -> structured violations
shp/adapter.py    the patch language
shp/pipeline.py   extract -> adapt -> validate -> heal -> atomic load to DuckDB
shp/healer/       rules.py · free_llm.py · agent.py (Claude) · gate.py · naive.py
shp/bench.py      scoring against ground truth
tests/            49 tests incl. scripted fake LLM clients (no network needed)
```

## Tech

Python · pandas · DuckDB (star schema) · data contracts · anomaly detection on volume and
distribution · LLM tool-use agents (Ollama / Groq / Gemini / Claude) · pytest · GitHub Actions
