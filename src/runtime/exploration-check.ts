import assert from "node:assert/strict";
import { explorationWorkspace } from "../core/specification-exploration.js";
import { projectSchema } from "../core/model.js";
import { ExplorationTools, startExplorationTools } from "./exploration-tools.js";
import { startRuntime } from "./server.js";
import { safeMessage } from "./contract.js";
import { stageExplorationLocation, admitExplorationRuntime } from "./exploration-location.js";

// Explicit metadata-only smoke check. Never creates a session or sends a prompt.
async function main() {
  const signal = AbortSignal.timeout(120000);
  const location = await stageExplorationLocation(signal), directory = location.directory;
  const project = projectSchema.parse({ id: "synthetic", name: "Synthetic metadata check", revision: 1,
    model: { providerID: "openai", modelID: "unused-no-inference" }, sources: [], questions: [], requirements: [],
    summary: "", goals: [], actors: [], assumptions: [] });
  const tools = new ExplorationTools(explorationWorkspace(project), signal);
  const endpoint = await startExplorationTools(tools);
  let runtime: Awaited<ReturnType<typeof startRuntime>> | undefined;
  try {
    runtime = await startRuntime(undefined, directory, signal, false, false, false, false, endpoint);
    await admitExplorationRuntime(runtime, signal);
    assert.equal(tools.audit.calls, 0);
    console.log("PASS: canonical activation connects the frozen-spec MCP and matches the agent permission profile. Zero sessions, prompts and model inference. This does not prove adversarial permission enforcement or useful discovery yield.");
  } finally {
    await runtime?.close(); await endpoint.close();
    await location.close();
  }
}
main().catch(error => { console.error(`Specification exploration runtime preflight failed (no inference or fallback): ${safeMessage(error instanceof Error ? error.message : "Unknown failure")}`); process.exitCode = 1; });
