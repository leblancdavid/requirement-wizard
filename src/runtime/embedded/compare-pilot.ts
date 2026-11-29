import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { performance } from "node:perf_hooks";
import { z } from "zod";
import { execFileSync } from "node:child_process";
import { startRuntime } from "../server.js";
import { startEmbeddedDiscoveryHelper } from "./discovery-client.js";
import { completedAnswerGroupResponse } from "../client.js";
import type { RequestReceipt } from "./session-guards.js";
import { admitComparisonGuard, stageComparisonGuard } from "./comparison-preflight.js";
import { HelperOperationError } from "./transport.js";

const prompt = `Return only a JSON object with exactly these properties: "summary" (a string) and "questions" (an array of exactly three nonempty strings).
Synthetic software idea: a local task list for one person. The person can add, complete and reopen tasks.
Identify three distinct unresolved product choices. Do not assume choices were confirmed. No tools or research. Keep each question under 140 characters.`;
const output = z.object({ summary: z.string().min(1), questions: z.array(z.string().min(1).max(140)).length(3) }).strict();
async function main() {
  const args = process.argv.slice(2), options = new Map<string, string>();
  if (!args.length || args.includes("--help")) {
    console.log("Explicit two-call synthetic HTTP/SDK comparison. --bundle <dir> --data-dir <existing SDK auth store> --workspace <control> --connection <opaque SDK handle> --allow-two-model-calls (or --preflight-only for zero-inference admission). --end-to-end explicitly admits existing Codex/WebSocket versus token-sharing API/HTTP routes, not an embedding-only benchmark. Pins openai/gpt-6.1-terra-fast, medium effort; no inference retries. Retains results/handles in a temporary folder. Help makes no calls."); return;
  }
  const preflightOnly = args.includes("--preflight-only");
  const endToEnd = args.includes("--end-to-end");
  if (!preflightOnly && !args.includes("--allow-two-model-calls")) throw new Error("Two-call consent is required.");
  for (let index = 0; index < args.length; index++) {
    if (args[index] === "--allow-two-model-calls" || args[index] === "--preflight-only" || args[index] === "--end-to-end") continue;
    const key = args[index]!;
    if (!["--bundle", "--data-dir", "--workspace", "--connection"].includes(key) || options.has(key) || !args[index + 1]) throw new Error("Invalid comparison options.");
    options.set(key, args[++index]!);
  }
  for (const key of ["--bundle", "--data-dir", "--workspace", "--connection"]) if (!options.has(key)) throw new Error("Missing comparison option.");
  const base = process.platform === "win32" ? join(tmpdir(), "opencode") : tmpdir();
  const root = await mkdtemp(join(base, "reqwizit-live-comparison-"));
  execFileSync("git", ["init", "--quiet", root], { windowsHide: true, stdio: "ignore" });
  const model = { providerID: "openai" as const, modelID: "gpt-6.1-terra-fast", variant: "medium" };
  const selection = { bundleDirectory: resolve(options.get("--bundle")!), dataDirectory: resolve(options.get("--data-dir")!),
    workspace: resolve(options.get("--workspace")!), credentialStorageConsent: true as const, inferenceConsent: true,
    startupTimeoutMs: 60000, requestTimeoutMs: 120000 };
  const task = { model, connection: options.get("--connection")!, prompt };
  const result: Record<string, unknown> = { model, synthetic: true, artifacts: root, submittedCalls: 0,
    callCountMeaning: "Conservative dispatch attempts; not proof of provider acceptance or billing." };
  let calls = 0, helper: Awaited<ReturnType<typeof startEmbeddedDiscoveryHelper>> | undefined;
  let runtime: Awaited<ReturnType<typeof startRuntime>> | undefined;
  const save = () => writeFile(join(root, "comparison.json"), JSON.stringify({ ...result, submittedCalls: calls }, null, 2), { mode: 0o600 });
  const submit = () => { if (++calls > 2) throw new Error("Two-call limit reached."); };
  await save();
  console.log(JSON.stringify({ status: "started", artifacts: root, maxModelCalls: preflightOnly ? 0 : 2 }));
  try {
    let started = performance.now();
    result.phase = "http-preflight";
    const receiptPath = join(root, "http-request.json");
    await stageComparisonGuard(root, selection.bundleDirectory, receiptPath);
    runtime = await startRuntime(undefined, root, AbortSignal.timeout(90000));
    const httpStartupMs = performance.now() - started, native = runtime.client.native;
    const session = await native.session.create({ location: { directory: runtime.directory }, title: "Reqwizit bounded comparison",
      permissions: [{ action: "*", resource: "*", effect: "deny" }] });
    await native.session.switchAgent({ sessionID: session.id, agent: "reqwizit-discovery" });
    await native.session.switchModel({ sessionID: session.id, model: { providerID: model.providerID, id: model.modelID, variant: model.variant } });
    result.phase = "http-guard-admission";
    await admitComparisonGuard(native, runtime.directory, session.projectID, AbortSignal.timeout(30000));
    result.httpGuardActive = true;
    const providers = await native.provider.list({ location: { directory: runtime.directory } });
    const openai = providers.data.find(p => p.id === "openai");
    result.phase = "http-provider-admission";
    const baseURL = openai?.settings?.baseURL;
    result.httpProviderRoute = baseURL === "https://api.openai.com/v1" ? "openai-token-sharing"
      : typeof baseURL === "string" && baseURL.startsWith("https://chatgpt.com/backend-api/") ? "chatgpt-codex" : "other-or-default";
    result.httpProviderTransport = openai?.settings?.transport === "websocket" ? "websocket"
      : openai?.settings?.transport === "http" ? "http" : "default";
    if (endToEnd) {
      assert.equal(baseURL, "https://chatgpt.com/backend-api/codex");
      assert.equal(openai?.settings?.transport, "websocket");
      result.comparisonKind = "end-to-end: Codex/WebSocket versus token-sharing API/HTTP";
    } else assert.equal(baseURL, "https://api.openai.com/v1", "No alternate billing/provider transport.");
    const models = await native.model.list({ location: { directory: runtime.directory } });
    result.phase = "http-model-admission";
    assert.ok(models.data.some(m => m.providerID === model.providerID && m.id === model.modelID && m.enabled));
    started = performance.now();
    result.phase = "sdk-preparation";
    helper = await startEmbeddedDiscoveryHelper(selection);
    const sdkStartupMs = performance.now() - started;
    const prepared = await helper.prepare(task, AbortSignal.timeout(60000));
    await writeFile(join(root, "sdk-prepared.json"), JSON.stringify({ ...task, session: prepared.session }), { flag: "wx", mode: 0o600 });
    if (preflightOnly) {
      result.status = "preflight-passed"; await save();
      console.log(JSON.stringify({ ...result, submittedCalls: calls })); return;
    }
    started = performance.now(); submit(); await save();
    result.phase = "sdk-generation";
    const sdk = await helper.generate({ ...task, session: prepared.session }, AbortSignal.timeout(120000));
    const sdkRequestMs = performance.now() - started;
    output.parse(JSON.parse(sdk.text));
    assert.ok(sdk.request);
    assert.equal(sdk.request.serviceTier, "priority"); assert.equal(sdk.request.effort, "medium");
    result.sdk = { startupMs: sdkStartupMs, requestMs: sdkRequestMs, request: sdk.request, validated: true };
    await save(); await helper.close(); helper = undefined;
    helper = await startEmbeddedDiscoveryHelper({ ...selection, inferenceConsent: false, mode: "recover" });
    result.phase = "sdk-recovery";
    started = performance.now();
    const recovered = await helper.recover({ ...task, session: prepared.session }, AbortSignal.timeout(60000));
    assert.equal(recovered.text, sdk.text); assert.equal(recovered.messageKey, sdk.messageKey);
    result.recovery = { passed: true, readMs: performance.now() - started, modelCalls: 0 };
    await helper.close(); helper = undefined; await save();

    await writeFile(join(root, "http-session.json"), JSON.stringify({ session: session.id, prompt, model }), { flag: "wx", mode: 0o600 });
    await writeFile(`${receiptPath}.admit`, session.id, { flag: "wx", mode: 0o600 });
    started = performance.now(); submit(); await save();
    result.phase = "http-generation";
    await native.session.prompt({ sessionID: session.id, text: prompt }, { signal: AbortSignal.timeout(120000) });
    await native.session.wait({ sessionID: session.id }, { signal: AbortSignal.timeout(120000) });
    const httpRequestMs = performance.now() - started, messages = [];
    let cursor: string | undefined;
    do {
      const page = await native.message.list({ sessionID: session.id, ...(cursor ? { cursor } : { order: "asc" as const }), limit: 100 });
      messages.push(...page.data); cursor = page.cursor.next ?? undefined;
      if (messages.length > 1000) throw new Error("Bounded comparison history exceeded.");
    } while (cursor);
    const http = completedAnswerGroupResponse(messages, prompt, model);
    output.parse(JSON.parse(http.text));
    const receipt = JSON.parse(await readFile(receiptPath, "utf8")) as RequestReceipt;
    if (endToEnd) {
      assert.equal(receipt.model, sdk.request.model);
      assert.equal(receipt.serviceTier, "priority"); assert.equal(receipt.effort, "medium");
      result.identicalWireInput = receipt.inputKey === sdk.request.inputKey;
    } else assert.deepEqual(receipt, sdk.request, "Same provider model/settings and complete model-input hash required.");
    result.http = { startupMs: httpStartupMs, requestMs: httpRequestMs, request: receipt, validated: true };
    result.status = "passed"; result.limitations = "One synthetic pair, SDK first; not a production benchmark or pure transport measurement.";
    await save(); console.log(JSON.stringify({ ...result, submittedCalls: calls }));
  } catch (error) {
    if (error instanceof HelperOperationError) result.helperFailure = { code: error.code, phase: error.phase };
    result.status = "failed"; await save();
    console.error(JSON.stringify({ status: "failed", phase: result.phase, failureClass: error instanceof Error ? error.name : "unknown",
      ...(result.helperFailure ? { helperFailure: result.helperFailure } : {}), submittedCalls: calls, artifacts: root, noAutomaticRetry: true }));
    process.exitCode = 1;
  } finally { await helper?.close().catch(() => {}); await runtime?.close(); }
}
main().catch(() => { console.error("Comparison preflight failed; no automatic retry or fallback."); process.exitCode = 1; });
