import { useEngine } from "../engine/engine";

// Small, unobtrusive status pill shown in the header on every page.
export function EngineStatus() {
  const s = useEngine();
  const ready = s.stage === "ready";
  const failed = s.stage === "error";
  const dot = ready ? "bg-ok" : failed ? "bg-bad" : "bg-warn animate-pulse";
  return (
    <div
      className="flex items-center gap-2 rounded-md border border-border bg-panel2 px-2.5 py-1 text-xs text-muted"
      title={s.error || s.text}
      aria-live="polite"
    >
      <span className={`h-2 w-2 rounded-full ${dot}`} />
      <span className="hidden sm:inline">Python engine:</span>
      <span className="text-ink">{ready ? "ready" : failed ? "unavailable" : `${s.pct}%`}</span>
      {!ready && !failed && (
        <span className="hidden text-muted md:inline">· {s.text}</span>
      )}
    </div>
  );
}
