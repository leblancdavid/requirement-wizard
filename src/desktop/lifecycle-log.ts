import { appendFileSync, mkdirSync, renameSync, statSync } from "node:fs";
import { join } from "node:path";

const events = ["started", "shutdown-requested", "renderer-gone", "child-process-gone", "backend-failure", "startup-failure", "cleanup-failure", "uncaught-exception", "exiting", "memory"] as const;
export type LifecycleEvent = typeof events[number];
const reasons = ["window-close", "all-windows-closed", "app-quit", "menu-quit", "SIGINT", "SIGTERM", "renderer-gone", "backend-failure", "startup-failure"] as const;
export type ShutdownReason = typeof reasons[number];
const processReasons = ["clean-exit", "abnormal-exit", "killed", "crashed", "oom", "launch-failed", "integrity-failure", "memory-eviction"] as const;

/** Two bounded local files; never serialize arbitrary exception/process details.
 * Synchronous, best-effort writes also work from Node's final exit callback. */
export class DesktopLifecycleLog {
  static readonly maxBytes = 32 * 1024;
  private readonly startedAt = Date.now();
  constructor(private readonly directory: string) {}

  record(event: LifecycleEvent, details: { reason?: unknown; exitCode?: unknown; role?: unknown; processID?: unknown; workingSetKiB?: unknown; privateKiB?: unknown } = {}): boolean {
    try {
      if (!events.includes(event)) return false;
      const reason = typeof details.reason === "string" && [...reasons, ...processReasons].some((value) => value === details.reason) ? details.reason : undefined;
      const exitCode = typeof details.exitCode === "number" && Number.isSafeInteger(details.exitCode) ? details.exitCode : undefined;
      const memory: Record<string, number | string> = {};
      if (event === "memory") {
        if (details.role === "owner" || details.role === "renderer") memory.role = details.role;
        for (const key of ["processID", "workingSetKiB", "privateKiB"] as const) {
          const value = details[key];
          if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) memory[key] = value;
        }
      }
      const line = JSON.stringify({ format: 1, at: new Date().toISOString(), pid: process.pid, elapsedMs: Date.now() - this.startedAt, event, ...(reason ? { reason } : {}), ...(exitCode !== undefined ? { exitCode } : {}), ...memory }) + "\n";
      mkdirSync(this.directory, { recursive: true });
      const path = join(this.directory, "lifecycle.jsonl");
      let size = 0;
      try { size = statSync(path).size; }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
      if (size + Buffer.byteLength(line) > DesktopLifecycleLog.maxBytes) renameSync(path, join(this.directory, "lifecycle.previous.jsonl"));
      appendFileSync(path, line, { encoding: "utf8", mode: 0o600 });
      return true;
    } catch { return false; } // Diagnostics must never prevent cleanup or cause a crash.
  }
}
