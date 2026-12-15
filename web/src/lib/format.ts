export const inr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");

export const compactInr = (n: number) => {
  if (n >= 1e7) return "₹" + (n / 1e7).toFixed(2) + " Cr";
  if (n >= 1e5) return "₹" + (n / 1e5).toFixed(1) + " L";
  return inr(n);
};

type Tone = "ok" | "bad" | "warn";
export const OUTCOME: Record<string, { label: string; tone: Tone; note: string }> = {
  HEALED: { label: "Healed", tone: "ok", note: "auto-repaired and loaded correctly" },
  CLEAN: { label: "Clean", tone: "ok", note: "passed every contract check" },
  CORRECT_ESCALATION: { label: "Correct escalation", tone: "ok", note: "unsafe to fix — quarantined and paged a human" },
  NO_INCIDENT: { label: "No incident", tone: "ok", note: "the change was harmless; nothing to fix" },
  UNDETECTED_OK: { label: "No incident", tone: "ok", note: "passed every contract check" },
  ESCALATED: { label: "Escalated", tone: "warn", note: "a fixable break the rules couldn't prove — the agent's job" },
  WRONG_FIX: { label: "Wrong fix", tone: "bad", note: "went green but loaded wrong numbers — silent corruption" },
  CRASH: { label: "Crashed", tone: "bad", note: "the healer crashed the pipeline" },
};

export const toneClass: Record<Tone, string> = {
  ok: "text-ok border-ok/40 bg-ok/10",
  bad: "text-bad border-bad/40 bg-bad/10",
  warn: "text-warn border-warn/40 bg-warn/10",
};
