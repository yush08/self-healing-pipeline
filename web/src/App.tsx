import { useEffect, useState } from "react";
import { startEngine } from "./engine/engine";
import { EngineStatus } from "./components/EngineStatus";
import { Overview } from "./pages/Overview";
import { Simulator } from "./pages/Simulator";
import { BringYourOwnCsv } from "./pages/BringYourOwnCsv";
import { Benchmark } from "./pages/Benchmark";
import { HowItWorks } from "./pages/HowItWorks";

const REPO = "https://github.com/yush08/self-healing-pipeline";

function useHashRoute() {
  const [hash, setHash] = useState(() => window.location.hash || "#/");
  useEffect(() => {
    const on = () => setHash(window.location.hash || "#/");
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return hash;
}

type IconProps = { className?: string };
const I = {
  overview: (p: IconProps) => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" {...p}><rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/></svg>),
  simulator: (p: IconProps) => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" {...p}><circle cx="5" cy="12" r="2.4"/><circle cx="19" cy="6" r="2.4"/><circle cx="19" cy="18" r="2.4"/><path d="M7.1 11 16.9 6.6M7.1 13l9.8 4.3"/></svg>),
  upload: (p: IconProps) => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" {...p}><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/><path d="M12 4v11M8 8l4-4 4 4"/></svg>),
  benchmark: (p: IconProps) => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" {...p}><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>),
  how: (p: IconProps) => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" {...p}><circle cx="12" cy="12" r="9"/><path d="M9.5 9.2a2.6 2.6 0 0 1 5 .8c0 1.7-2.5 2.2-2.5 3.5"/><circle cx="12" cy="17" r=".6" fill="currentColor"/></svg>),
};

const PAGES = [
  { to: "#/", label: "Overview", icon: I.overview, match: (r: string) => r === "/" || r === "", title: "Self-Healing Data Pipeline" },
  { to: "#/simulator", label: "Simulator", icon: I.simulator, match: (r: string) => r.startsWith("/simulator"), title: "Simulator — Self-Healing Data Pipeline" },
  { to: "#/upload", label: "Your CSV", icon: I.upload, match: (r: string) => r.startsWith("/upload"), title: "Your CSV — Self-Healing Data Pipeline" },
  { to: "#/benchmark", label: "Benchmark", icon: I.benchmark, match: (r: string) => r.startsWith("/benchmark"), title: "Benchmark — Self-Healing Data Pipeline" },
  { to: "#/how", label: "How it works", icon: I.how, match: (r: string) => r.startsWith("/how"), title: "How it works — Self-Healing Data Pipeline" },
];

function RailItem({ p, active }: { p: (typeof PAGES)[number]; active: boolean }) {
  const Icon = p.icon;
  return (
    <a href={p.to} title={p.label} aria-label={p.label} aria-current={active ? "page" : undefined}
      className={`group relative flex h-10 w-10 items-center justify-center rounded-lg transition-colors ${
        active ? "bg-panel2 text-ink" : "text-muted hover:bg-panel2/60 hover:text-ink"}`}>
      {active && <span className="absolute -left-[9px] h-5 w-[3px] rounded-full bg-accent" aria-hidden />}
      <Icon className="h-[22px] w-[22px]" />
    </a>
  );
}

function TabItem({ p, active }: { p: (typeof PAGES)[number]; active: boolean }) {
  const Icon = p.icon;
  return (
    <a href={p.to} aria-label={p.label} aria-current={active ? "page" : undefined}
      className={`flex flex-1 flex-col items-center gap-1 py-2 text-[10px] ${active ? "text-ink" : "text-muted"}`}>
      <Icon className="h-[22px] w-[22px]" />
      <span className="leading-none">{p.label}</span>
    </a>
  );
}

export function App() {
  const hash = useHashRoute();
  useEffect(() => { startEngine(); }, []);

  const route = hash.replace(/^#/, "");
  const current = PAGES.find((p) => p.match(route)) ?? PAGES[0];
  useEffect(() => { document.title = current.title; }, [current.title]);

  return (
    <div className="flex min-h-screen">
      {/* left icon rail (desktop) */}
      <aside className="sticky top-0 hidden h-screen w-14 shrink-0 flex-col items-center gap-1.5 border-r border-border bg-bg py-3 sm:flex">
        <a href="#/" title="Self-Healing Pipeline" className="mb-2 flex h-9 w-9 items-center justify-center rounded-lg bg-panel2 text-ink">
          <span className="h-2.5 w-2.5 rounded-sm bg-accent" />
        </a>
        {PAGES.map((p) => <RailItem key={p.to} p={p} active={p === current} />)}
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* top bar: breadcrumb + engine status */}
        <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-border bg-bg/85 px-4 py-2.5 backdrop-blur">
          <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm">
            <a href="#/" className="text-muted hover:text-ink">Self-healing pipeline</a>
            <span className="text-muted/50">/</span>
            <span className="font-medium text-ink">{current.label}</span>
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <EngineStatus />
            <a href={REPO} target="_blank" rel="noreferrer" className="btn hidden h-9 sm:inline-flex">GitHub</a>
          </div>
        </header>

        <main className="flex-1 px-4 pb-8 pt-5 sm:px-6">
          {route.startsWith("/simulator") ? <Simulator />
            : route.startsWith("/upload") ? <BringYourOwnCsv />
            : route.startsWith("/benchmark") ? <Benchmark />
            : route.startsWith("/how") ? <HowItWorks />
            : <Overview />}
        </main>

        {/* bottom tab bar (mobile): sticky in-flow so it pins to the viewport bottom and never floats over content */}
        <nav className="sticky bottom-0 z-20 mt-auto flex border-t border-border bg-bg/95 backdrop-blur sm:hidden" aria-label="Primary">
          {PAGES.map((p) => <TabItem key={p.to} p={p} active={p === current} />)}
        </nav>
      </div>
    </div>
  );
}
