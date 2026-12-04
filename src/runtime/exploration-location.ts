import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { OwnedRuntime } from "./server.js";
import { explorationPermissionsCurrent } from "./exploration-tools.js";
import { explorationLimits } from "../core/specification-exploration.js";

/** A new disposable canonical project, outside the user's source worktree.
 * git init is host-owned setup, never a model shell permission or a commit. */
export async function stageExplorationLocation(signal: AbortSignal) {
  signal.throwIfAborted();
  const root = join(tmpdir(), "opencode"); await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, "reqwizit-spec-exploration-"));
  const close = () => rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  try {
    await promisify(execFile)("git", ["init", "--quiet", directory], { windowsHide: true, timeout: 10000, signal });
    return { directory, close };
  } catch (error) { await close(); throw error; }
}

export async function admitExplorationRuntime(runtime: OwnedRuntime, signal: AbortSignal) {
  const native = runtime.client.native, directory = runtime.directory;
  const location = await native.location.get({ location: { directory } }, { signal });
  const key = (path: string) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
  if (key(location.project.canonical) !== key(directory)) throw new Error("Exploration requires its own disposable canonical project. No prompt sent.");
  // Inventory/config inspection alone does not activate V2's live catalogs.
  // Canonical refresh is explicit, metadata-only, and confined to this new project.
  await native.worktree.refresh({ projectID: location.project.id }, { signal });
  await native.mcp.connect({ server: "reqwizit_spec", location: { directory } }, { signal });
  const servers = await native.mcp.list({ location: { directory } }, { signal });
  if (servers.data.find(server => server.name === "reqwizit_spec")?.status.status !== "connected")
    throw new Error("The isolated specification tools are not connected. No prompt sent.");
  const agent = await native.agent.get({ agentID: "reqwizit-exploration", location: { directory } }, { signal });
  if (agent.data.steps !== explorationLimits.modelSteps || !agent.data.system?.includes("Explore the frozen specification"))
    throw new Error("Exploration agent instructions or model-step limit do not match. No prompt sent.");
  const agents = await runtime.client.app.agents();
  if (!explorationPermissionsCurrent(agents.data.find(agent => agent.name === "reqwizit-exploration")?.permission ?? []))
    throw new Error("The exploration agent permission profile does not match. No prompt sent.");
}
