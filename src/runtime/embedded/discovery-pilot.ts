import { resolve } from "node:path";
import { EmbeddedDiscoveryAdapter } from "./discovery-adapter.js";
import { ProjectStore } from "../../storage/store.js";
import { DiscoveryService } from "../../service/discovery.js";

const help = `Explicit SDK discovery pilot (synthetic disposable project only).
Usage: npm run pilot:sdk-discovery -- --bundle <folder> --data-dir <existing SDK auth store>
  --workspace <that store's workspace> --connection <SDK connection handle> --model <exact OpenAI model ID>
  [--variant <catalog variant ID>] --accept-sdk-storage --allow-inference
Makes at most one model attempt, with a 120-second request bound; no research/tools, app-data reset,
credential copy, provider/model fallback or automatic inference retry. Existing SDK auth-store ACLs
and exclusive lease are required. Defaults and help do not start a helper or make model calls.`;

async function main() {
  const args = process.argv.slice(2);
  if (!args.length || args.includes("--help")) { console.log(help); return; }
  const values = new Map<string, string>(), flags = new Set<string>();
  for (let index = 0; index < args.length; index++) {
    const key = args[index]!;
    if (["--accept-sdk-storage", "--allow-inference"].includes(key)) {
      if (flags.has(key)) throw new Error("Duplicate pilot option."); flags.add(key);
    } else if (["--bundle", "--data-dir", "--workspace", "--connection", "--model", "--variant"].includes(key)) {
      if (values.has(key) || !args[index + 1] || args[index + 1]!.startsWith("--")) throw new Error("Missing or duplicate pilot option.");
      values.set(key, args[++index]!);
    } else throw new Error("Unknown pilot option. Use --help.");
  }
  for (const key of ["--bundle", "--data-dir", "--workspace", "--connection", "--model"])
    if (!values.has(key)) throw new Error("Explicit bundle, existing auth store/workspace, connection and model are required.");
  if (!flags.has("--accept-sdk-storage") || !flags.has("--allow-inference")) throw new Error("Both SDK credential-storage and live-inference consent flags are required.");
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 120000);
  const adapter = new EmbeddedDiscoveryAdapter({ bundleDirectory: resolve(values.get("--bundle")!), dataDirectory: resolve(values.get("--data-dir")!),
    workspace: resolve(values.get("--workspace")!), connection: values.get("--connection")!, variant: values.get("--variant"),
    credentialStorageConsent: true, inferenceConsent: true, startupTimeoutMs: 60000, requestTimeoutMs: 120000, signal: controller.signal });
  const store = new ProjectStore(":memory:");
  try {
    const project = store.create("Synthetic SDK discovery pilot", "Build a local task list. Let a person add, complete and reopen tasks.",
      { providerID: "openai", modelID: values.get("--model")! });
    const job = await new DiscoveryService(store, adapter).analyze(project.id, project.revision, { signal: controller.signal, research: false });
    console.log(JSON.stringify({ status: job.status, requests: job.discoveryMetrics?.requests.length ?? null,
      elapsedMs: job.discoveryMetrics?.elapsedMs ?? null, questions: job.result?.questions.length ?? 0,
      limitations: "Synthetic smoke test only; not a same-input HTTP comparison, live tool-permission qualification or production latency proof." }));
    if (job.status !== "completed") process.exitCode = 1;
  } finally { clearTimeout(timer); await adapter.close(); store.close(); }
}
main().catch(() => { console.error("SDK discovery pilot could not complete. No application project was changed; SDK-owned credential refresh may have occurred. No fallback or automatic inference retry. Use --help for required explicit options."); process.exitCode = 1; });
