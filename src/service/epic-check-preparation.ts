import { Worker } from "node:worker_threads";
import type { Project, Job } from "../core/model.js";
import type { EpicReview } from "../core/epic-review-types.js";
import type { prepareExactEpicChecks } from "../core/epic-change-impact.js";

/** Owned CPU worker: authentication may reconstruct large historical layouts.
 * Never block API/Stop timers, perform inference, or retain a background worker. */
export async function prepareExactEpicCheckSource(previous: Project, current: Project, job: Job, review: EpicReview,
  signal: AbortSignal, timeoutMs = 120000): Promise<ReturnType<typeof prepareExactEpicChecks>> {
  signal.throwIfAborted();
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120000) throw new Error("Invalid exact check preparation bound.");
  const data = { previous, current, job, review }, source = import.meta.url.endsWith(".ts");
  const worker = source ? new Worker(`require("tsx/esm/api").tsImport(${JSON.stringify(new URL("./epic-check-worker.ts", import.meta.url).href)}, require("node:url").pathToFileURL(__filename).href).catch(error => { throw error; });`,
    { eval: true, workerData: data }) : new Worker(new URL("./epic-check-worker.js", import.meta.url), { workerData: data });
  let timer: ReturnType<typeof setTimeout> | undefined, abort: (() => void) | undefined;
  try {
    return await new Promise((resolve, reject) => {
      const unavailable = () => resolve({ eligible: false, reason: "invalid-baseline" });
      worker.once("message", resolve); worker.once("error", unavailable); worker.once("exit", unavailable);
      abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) { abort(); return; }
      timer = setTimeout(unavailable, timeoutMs);
    });
  } finally {
    if (timer) clearTimeout(timer);
    if (abort) signal.removeEventListener("abort", abort);
    await worker.terminate();
  }
}
