export type RevRows = { revenue: number; rows: number; loaded?: boolean };

export interface SimResult {
  scenario: string;
  source: string;
  expected: "heal" | "escalate" | "no_incident";
  heldout: boolean;
  description: string;
  seed: number;
  healer: string;
  outcome: string;
  detail: string;
  loaded: boolean;
  chart: {
    history: { day: string; revenue: number; rows: number }[];
    chaos: { day: string; delivered: number | null; truth: RevRows; chosen: RevRows; naive: RevRows };
  };
  samples: {
    normal: Record<string, string>[];
    arrived: Record<string, string>[];
    flagged_columns: string[];
  };
  violations: { code: string; column: string | null; message: string }[];
  decision: null | {
    action: string;
    healer: string;
    confidence: number;
    root_cause: string;
    steps: string[];
    ops: { op: string; column: string; arg: string }[];
    gate_failures: string[];
  };
  patch_yaml: string;
  incident_md: string;
}

export interface UploadResult {
  outcome: "CLEAN" | "HEALED" | "ESCALATED";
  source: string;
  rows: number;
  columns: string[];
  before: Record<string, string>[];
  after: Record<string, string>[];
  violations: { code: string; column: string | null; message: string }[];
  decision: SimResult["decision"];
  gate: null | { passed: boolean; reasons: string[] };
  patch_yaml: string;
  incident_md: string;
  cleaned_csv: string;
}

export type EngineStage = "idle" | "runtime" | "packages" | "history" | "ready" | "error";
export interface EngineStatus {
  stage: EngineStage;
  pct: number;
  text: string;
  error?: string;
}
