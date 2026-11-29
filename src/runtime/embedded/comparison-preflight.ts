import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { OpenCodeClient } from "@opencode/client";

/** Native plugin.list reads inventory only. Canonical refresh explicitly waits
 * for activation, with no inference. Call only for the disposable test project. */
export async function admitComparisonGuard(native: Pick<OpenCodeClient, "worktree" | "plugin">,
  directory: string, projectID: string, signal: AbortSignal) {
  await native.worktree.refresh({ projectID }, { signal });
  signal.throwIfAborted();
  const plugins = await native.plugin.list({ location: { directory } }, { signal });
  assert.ok(plugins.data.some(p => p.id === "reqwizit-discovery-guards" && p.state.status === "active"),
    "Comparison guards must be active before inference.");
}

/** A documented local V2 plugin package, not an unsupported bare .mjs target. */
export async function stageComparisonGuard(root: string, bundleDirectory: string, receiptPath: string) {
  const directory = join(root, "comparison-plugin");
  await mkdir(directory);
  await writeFile(join(directory, "package.json"), JSON.stringify({ name: "reqwizit-comparison-guard", version: "0.0.0",
    type: "module", exports: { ".": "./index.js" } }), { flag: "wx" });
  const moduleURL = pathToFileURL(join(bundleDirectory, "session-guards.js")).href;
  await writeFile(join(directory, "index.js"),
    `import {discoveryGuards} from ${JSON.stringify(moduleURL)};\nexport default discoveryGuards(${JSON.stringify(receiptPath)}).plugin;\n`, { flag: "wx" });
  await writeFile(join(root, "opencode.json"), JSON.stringify({ $schema: "https://opencode.ai/config.json", plugins: ["./comparison-plugin"],
    agents: { "reqwizit-discovery": { mode: "primary", description: "Bounded comparison only",
      permissions: [{ action: "*", resource: "*", effect: "deny" }] } } }), { flag: "wx" });
}
