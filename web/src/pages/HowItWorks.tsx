import precomputedData from "../data/precomputed.json";
import type { SimResult } from "../lib/types";
import { deriveGraph, PipelineCanvas, NodeList } from "../components/PipelineCanvas";

const REPO = "https://github.com/yush08/self-healing-pipeline/blob/main/";
const DEMO = (precomputedData as unknown as SimResult[]).find((r) => r.scenario === "currency_symbols")!;

function Part({ n, title, path, children }: { n: number; title: string; path: string; children: React.ReactNode }) {
  return (
    <section className="panel space-y-2 p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold text-ink">
          <span className="mr-2 text-muted">{n}.</span>{title}
        </h2>
        <a href={REPO + path} target="_blank" rel="noreferrer" className="text-xs text-accent hover:underline">
          {path} ↗
        </a>
      </div>
      <div className="max-w-[72ch] space-y-2 text-sm text-ink/90">{children}</div>
    </section>
  );
}

function Term({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="font-semibold text-ink">{term}</dt>
      <dd className="text-sm text-ink/80">{children}</dd>
    </div>
  );
}

export function HowItWorks() {
  const g = deriveGraph(DEMO);
  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <h1 className="text-2xl font-bold text-ink sm:text-3xl">How it works</h1>
        <p className="max-w-3xl text-ink/90">
          The whole thing is five small parts. Data flows left to right; a healer only ever proposes a change,
          and the safety gate is the one thing that can let a change reach the warehouse.
        </p>
        <div className="panel p-3">
          <div className="grid-canvas overflow-hidden rounded-lg border border-border">
            <div className="hidden h-[320px] lg:block"><PipelineCanvas g={g} /></div>
            <div className="p-3 lg:hidden"><NodeList g={g} /></div>
          </div>
          <p className="mt-2 px-1 text-xs text-muted">
            A real healed run: the <span className="text-ink">customer-amount</span> break is caught by the contract,
            patched by the healer, verified by the gate, and loaded. The five parts below annotate each stage.
          </p>
        </div>
      </section>

      <Part n={1} title="The generator — fake vendors that behave" path="shp/generator.py">
        <p>
          You can't benchmark a healer without knowing the right answer. So a deterministic simulator plays three
          vendors — an orders API, a CRM CSV, and an FX-rate feed — and emits a clean, correct file for any given
          day. Same seed, same bytes, every time. That “what it should have been” file is the ground truth every
          run is scored against.
        </p>
      </Part>

      <Part n={2} title="Contracts — what each source is allowed to look like" path="contracts/orders.yaml">
        <p>
          Each source declares its column types, allowed values, null limits, a primary key, and statistical
          baselines (typical daily row count and median). A contract is what turns a <em>silent</em> break into a
          loud one: switching amounts to paise (×100) or re-sending yesterday's file doesn't crash anything, but it
          fails the contract. The validator lives in{" "}
          <a className="text-accent hover:underline" href={REPO + "shp/contracts.py"} target="_blank" rel="noreferrer">shp/contracts.py</a>.
        </p>
      </Part>

      <Part n={3} title="Healers — propose a patch, never rewrite data" path="shp/healer/rules.py">
        <p>
          A healer reads the violations and emits a small, reviewable <em>patch</em> (rename this column, parse this
          date format, divide this field by 100). It never edits the warehouse directly. Three strategies are
          compared: contracts-only (detect and stop), a naive “make it green” coercer, and a rule engine. A fourth,
          the LLM agent, is covered below.
        </p>
      </Part>

      <Part n={4} title="The safety gate — the only thing that can say yes" path="shp/healer/gate.py">
        <p>
          Every proposed patch is dry-run against the full contract and a row-count check before anything loads. If
          the patched data still violates the contract, or the fix looks like silent corruption, the gate rejects it
          and the incident is escalated to a human instead. This is what makes it safe to let even a small, cheap
          model touch production: the model proposes, the gate disposes.
        </p>
      </Part>

      <Part n={5} title="The chaos benchmark — scored against ground truth" path="shp/chaos.py">
        <p>
          28 realistic breakages, each tagged with the response that would be correct (heal, stop, or ignore).
          The benchmark injects each one, runs the pipeline, and compares the loaded data to the generator's ground
          truth — counting not just “did the job pass” but “are the numbers right.” Scoring lives in{" "}
          <a className="text-accent hover:underline" href={REPO + "shp/bench.py"} target="_blank" rel="noreferrer">shp/bench.py</a>;
          the results are on the <a className="text-accent hover:underline" href="#/benchmark">Benchmark</a> page.
        </p>
      </Part>

      <section className="panel space-y-2 p-5 text-sm text-ink/90">
        <h2 className="text-lg font-semibold text-ink">The LLM agent tier</h2>
        <p className="max-w-[72ch]">
          There's a fourth healer: an LLM agent that tackles the breakages the rules give up on (a synonym rename,
          European decimals, a comment line above a CSV header). It defaults to a local open model via Ollama, with
          free hosted options (Groq, Gemini) and a paid Claude option. Because it needs a model runtime and network
          access, <strong>the agent runs from the command line, not in this in-browser demo</strong> — everything
          you can click here is the rules tier. Whatever the agent proposes still has to clear the same safety gate.
        </p>
      </section>

      <section className="panel space-y-4 p-5">
        <h2 className="text-lg font-semibold text-ink">Glossary</h2>
        <dl className="grid gap-4 sm:grid-cols-2">
          <Term term="Pipeline">The steps that pull data from a source, check it, fix it if needed, and load it into the warehouse — here, once a day per source.</Term>
          <Term term="Warehouse">The clean database that dashboards and reports read from. If wrong numbers land here, everyone downstream sees them.</Term>
          <Term term="Data contract">A declared spec for a source: its columns, types, allowed values, null limits and normal volume. Data that breaks the spec is an incident.</Term>
          <Term term="Patch">A small, reviewable description of a fix (rename a column, reparse a date, rescale a number) — not a rewrite of the data or the code.</Term>
          <Term term="Escalate">Stop, quarantine the delivery, and page a human — the right move when a break can't be fixed safely, rather than loading bad data.</Term>
          <Term term="Held-out test">Scenarios written after the rules were frozen, so the score measures real generalisation instead of a test the author already taught to.</Term>
        </dl>
      </section>
    </div>
  );
}
