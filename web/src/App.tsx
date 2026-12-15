import { useEffect, useState } from "react";
import { startEngine } from "./engine/engine";
import { EngineStatus } from "./components/EngineStatus";
import { Overview } from "./pages/Overview";
import { Simulator } from "./pages/Simulator";
import { BringYourOwnCsv } from "./pages/BringYourOwnCsv";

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
    <a href={to} className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
      active ? "bg-panel2 text-white" : "text-muted hover:text-ink"}`}>
      {label}
    </a>
  );
}

export function App() {
  const hash = useHashRoute();
  useEffect(() => { startEngine(); }, []); // begin loading Python on first page view

  const route = hash.replace(/^#/, "");
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-10 border-b border-border bg-bg/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
          <a href="#/" className="flex items-center gap-2 font-semibold text-ink">
            <span className="h-2.5 w-2.5 rounded-sm bg-accent" />
            <span className="hidden sm:inline">Self-Healing Data Pipeline</span>
            <span className="sm:hidden">SHP</span>
          </a>
          <nav className="flex items-center gap-1">
            <NavLink to="#/" label="Overview" active={route === "/" || route === ""} />
            <NavLink to="#/simulator" label="Simulator" active={route.startsWith("/simulator")} />
            <NavLink to="#/upload" label="Your CSV" active={route.startsWith("/upload")} />
          </nav>
          <div className="flex items-center gap-2">
            <EngineStatus />
            <a href={REPO} target="_blank" rel="noreferrer" className="btn hidden sm:inline-flex">GitHub</a>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6">
        {route.startsWith("/simulator") ? <Simulator />
          : route.startsWith("/upload") ? <BringYourOwnCsv />
          : <Overview />}
      </main>

      <footer className="mx-auto max-w-6xl px-4 py-8 text-xs text-muted">
        The real Python pipeline runs entirely in your browser (Pyodide / WebAssembly). No backend —
        uploaded data never leaves your computer. · <a className="text-accent" href={REPO} target="_blank" rel="noreferrer">source on GitHub</a>
      </footer>
    </div>
  );
}
