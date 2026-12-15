// Singleton Pyodide-worker client. The worker starts booting as soon as this module is first
// imported (i.e. on any page), so Python is usually ready by the time the visitor runs something.
import { useEffect, useState } from "react";
import type { EngineStatus, SimResult, UploadResult } from "../lib/types";

let worker: Worker | null = null;
let status: EngineStatus = { stage: "idle", pct: 0, text: "Python engine: not started" };
const listeners = new Set<(s: EngineStatus) => void>();
const pending = new Map<number, { resolve: (r: any) => void; reject: (e: Error) => void }>();
let nextId = 1;

function emit() {
  for (const l of listeners) l(status);
}

function ensureWorker() {
  if (worker) return worker;
  worker = new Worker(new URL("./pyodide.worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (e: MessageEvent) => {
    const m = e.data;
    if (m.type === "status") {
      status = { stage: m.stage, pct: m.pct, text: m.text };
      emit();
    } else if (m.type === "ready") {
      status = { stage: "ready", pct: 100, text: "Python engine ready" };
      (window as unknown as { __engineReady?: boolean }).__engineReady = true; // test hook
      emit();
    } else if (m.type === "result") {
      pending.get(m.id)?.resolve(m.data);
      pending.delete(m.id);
    } else if (m.type === "error") {
      if (m.id != null) {
        pending.get(m.id)?.reject(new Error(m.message));
        pending.delete(m.id);
      } else {
        status = { stage: "error", pct: 0, text: "Python engine failed to load", error: m.message };
        emit();
      }
    }
  };
  worker.postMessage({ type: "boot" });
  status = { stage: "runtime", pct: 4, text: "Starting Python engine…" };
  emit();
  return worker;
}

export function startEngine() {
  ensureWorker();
}

function call<T>(message: Record<string, unknown>): Promise<T> {
  const w = ensureWorker();
  const id = nextId++;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    w.postMessage({ ...message, id });
  });
}

export function runLive(scenario: string, seed: number, healer: string): Promise<SimResult> {
  return call<SimResult>({ type: "run", scenario, seed, healer });
}

export function inferContract(csv: string, kind: string): Promise<string> {
  return call<string>({ type: "infer", csv, kind });
}

export function checkUpload(csv: string, contract: string, healer: string): Promise<UploadResult> {
  return call<UploadResult>({ type: "check", csv, contract, healer });
}

// test hook (used by the e2e / large-file checks), alongside window.__engineReady
(window as unknown as { __engine?: unknown }).__engine = { runLive, inferContract, checkUpload };

export function useEngine(): EngineStatus {
  const [s, setS] = useState(status);
  useEffect(() => {
    listeners.add(setS);
    setS(status);
    return () => void listeners.delete(setS);
  }, []);
  return s;
}
