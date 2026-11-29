import { AsyncLocalStorage } from "node:async_hooks";
import { performance } from "node:perf_hooks";
import type { RuntimeTimings } from "../core/runtime-timings.js";

// One numeric dictionary per adapter attempt, isolated even for overlapping jobs.
// No observer, timer, model call, retained response or per-phase persistence.
const active = new AsyncLocalStorage<{ value: RuntimeTimings; closed: boolean }>();
export async function captureRuntimeTimings<T>(run: () => Promise<T>, save: (value: RuntimeTimings) => void): Promise<T> {
  const scope = { value: {} as RuntimeTimings, closed: false };
  try { return await active.run(scope, run); }
  finally { scope.closed = true; if (Object.keys(scope.value).length) save({ ...scope.value }); }
}
export async function timeRuntimePhase<T>(phase: keyof RuntimeTimings, run: () => Promise<T>, now = () => performance.now()): Promise<T> {
  const scope = active.getStore();
  if (!scope || scope.closed) return run();
  const start = now();
  try { return await run(); }
  finally { if (!scope.closed) scope.value[phase] = (scope.value[phase] ?? 0) + Math.max(0, now() - start); }
}
