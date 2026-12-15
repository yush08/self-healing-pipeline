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

function NavLink({ to, label, active }: { to: string; label: string; active: boolean }) {
  return (
    <a href={to} className={`whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
      active ? "bg-panel2 text-white" : "text-muted hover:text-ink"}`}>
      {label}
    </a>
  );
}

const PAGES = [
  { to: "#/", label: "Overview", match: (r: string) => r === "/" || r === "", title: "Self-Healing Data Pipeline" },
  { to: "#/simulator", label: "Simulator", match: (r: string) => r.startsWith("/simulator"), title: "Live simulator — Self-Healing Data Pipeline" },
  { to: "#/upload", label: "Your CSV", match: (r: string) => r.startsWith("/upload"), title: "Bring your own CSV — Self-Healing Data Pipeline" },
  { to: "#/benchmark", label: "Benchmark", match: (r: string) => r.startsWith("/benchmark"), title: "Benchmark — Self-Healing Data Pipeline" },
  { to: "#/how", label: "How it works", match: (r: string) => r.startsWith("/how"), title: "How it works — Self-Healing Data Pipeline" },
];

export function App() {
  const hash = useHashRoute();
  useEffect(() => { startEngine(); }, []); // begin loading Python on first page view

  const route = hash.replace(/^#/, "");
  const current = PAGES.find((p) => p.match(route)) ?? PAGES[0];
  useEffect(() => { document.title = current.title; }, [current.title]);

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-10 border-b border-border bg-bg/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
          <a href="#/" className="flex items-center gap-2 font-semibold text-ink">
            <span className="h-2.5 w-2.5 rounded-sm bg-accent" />
            <span className="hidden sm:inline">Self-Healing Data Pipeline</span>
            <span className="sm:hidden">SHP</span>
          </a>
          <nav className="order-last -mx-1 w-full overflow-x-auto px-1 sm:order-none sm:mx-0 sm:w-auto sm:flex-1 sm:overflow-visible sm:px-0">
            <div className="flex items-center gap-1">
              {PAGES.map((p) => (
                <NavLink key={p.to} to={p.to} label={p.label} active={p === current} />
              ))}
            </div>
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <EngineStatus />
            <a href={REPO} target="_blank" rel="noreferrer" className="btn hidden sm:inline-flex">GitHub</a>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6">
        {route.startsWith("/simulator") ? <Simulator />
          : route.startsWith("/upload") ? <BringYourOwnCsv />
          : route.startsWith("/benchmark") ? <Benchmark />
          : route.startsWith("/how") ? <HowItWorks />
          : <Overview />}
      </main>

      <footer className="mx-auto max-w-6xl px-4 py-8 text-xs text-muted">
        The real Python pipeline runs entirely in your browser (Pyodide / WebAssembly). No backend —
        uploaded data never leaves your computer. · <a className="text-accent" href={REPO} target="_blank" rel="noreferrer">source on GitHub</a>
      </footer>
    </div>
  );
}
