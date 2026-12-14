import { OUTCOME, toneClass } from "../lib/format";

export function OutcomeBadge({ outcome, big = false }: { outcome: string; big?: boolean }) {
  const meta = OUTCOME[outcome] ?? { label: outcome, tone: "warn" as const, note: "" };
  return (
    <span
      className={`inline-flex items-center rounded-md border font-semibold ${toneClass[meta.tone]} ${
        big ? "px-3 py-1 text-sm" : "px-2 py-0.5 text-xs"
      }`}
      title={meta.note}
    >
      {meta.label}
    </span>
  );
}
