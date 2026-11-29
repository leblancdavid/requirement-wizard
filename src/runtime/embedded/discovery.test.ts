import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { mkdir, mkdtemp, readFile, writeFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { OpenCodeClient } from "@opencode/client";
import { HelperDiscoveryController, assertDiscoveryPreparationHistory } from "./discovery-controller.js";
import { authHandle, authRequestSchema } from "./auth-protocol.js";
import { helperRequestSchema } from "./protocol.js";
import { discoveryFrameAllowed, discoveryRequestSchema, type DiscoveryPreparation } from "./discovery-protocol.js";
import { discoveryDigest, discoveryRecord, FileDiscoveryJournal, type DiscoveryJournal, type DiscoveryRecord } from "./discovery-journal.js";
import { discoverySession } from "./discovery-protocol.js";
import { HelperDiscoveryController as Controller } from "./discovery-controller.js";
import { helperBundleSchema, resolveHelperBundle } from "./bundle.js";
import { EmbeddedDiscoveryAdapter } from "./discovery-adapter.js";
import { ProjectStore } from "../../storage/store.js";
import { discoveryGuards, discoverySystem } from "./session-guards.js";
import { admitComparisonGuard, stageComparisonGuard } from "./comparison-preflight.js";

const storeID = "00000000-0000-4000-8000-000000000001";
const input: DiscoveryPreparation = { op: "prepare", model: { providerID: "openai", modelID: "fixture" },
  connection: authHandle(storeID, "connection", "cred_fixture"), prompt: "Exact prompt" };
function fixture() {
  const calls: { op: string; input: any }[] = [];
  let count = 0, armed = false, history: any[] | undefined, connections: any[] = [{ type: "credential", method: "oauth", id: "cred_fixture" }];
  const record = (op: string, input: unknown) => { calls.push({ op, input }); };
  const host = {
    server: { async info() {} },
    provider: { async list() { return { data: [{ id: "openai" }] }; } },
    integration: { async get() { return { data: { id: "openai", connections } }; } },
    credential: { async activate(input: unknown) { record("activate", input); } },
    model: { async list() { return { data: [{ id: "fixture", providerID: "openai", enabled: true, variants: [{ id: "fast" }] }] }; } },
    session: {
      async create(input: unknown) { record("create", input); return { id: `session_${++count}` }; },
      async switchAgent(input: unknown) { record("agent", input); },
      async switchModel(input: unknown) { record("model", input); },
      async get() { return { permissions: [{ action: "*", resource: "*", effect: "deny" }] }; },
      async prompt(input: unknown) { assert.ok(armed); record("prompt", input); return { id: "queued" }; },
      async wait() { record("wait", {}); },
      async interrupt(input: unknown) { record("interrupt", input); },
    },
    message: { async list(request: { limit: number; sessionID: string }) {
      const prior = calls.filter(c => c.op === "prompt" && (c.input as { sessionID: string }).sessionID === request.sessionID).length;
      record("messages", request); return { data: !prior ? [] : history ?? [
      { type: "user", id: "queued", text: input.prompt },
      { type: "assistant", agent: "reqwizit-discovery", id: "reply", model: { providerID: "openai", id: "fixture" }, time: { completed: 3 },
        content: [{ type: "text", text: '{"summary":"fixture"}' }] },
      { type: "idle", outcome: "succeeded" },
    ], cursor: {} }; } },
  } as unknown as OpenCodeClient;
  const records = new Map<string, DiscoveryRecord>(), dispatched = new Set<string>();
  const journal: DiscoveryJournal = {
    async prepare(record) { records.set(record.session, record); },
    async read(session) { const record = records.get(session); if (!record) throw new Error("scope"); return record; },
    async claim(record) { if (dispatched.has(record.session)) throw new Error("scope"); dispatched.add(record.session); },
    async dispatched(record) { return dispatched.has(record.session); },
  };
  const raw = new HelperDiscoveryController(host, storeID, "owned", {
    arm() { assert.equal(armed, false); armed = true; }, disarm() { armed = false; }, assertAllowed() {},
  }, journal);
  const controller = { async generate(task: DiscoveryPreparation) {
    const prepared = await raw.prepare(task);
    return raw.generate({ ...task, op: "generate", session: prepared.session });
  }, health: () => raw.health() };
  return { controller, raw, host, journal, calls, setHistory(value: any[]) { history = value; }, setConnections(value: any[]) { connections = value; } };
}

test("discovery protocol is consented, bounded and disjoint from auth/metadata", () => {
  const message = { ...input, v: 4, id: 1 };
  assert.ok(discoveryRequestSchema.safeParse(message).success);
  assert.equal(authRequestSchema.safeParse(message).success, false);
  assert.equal(helperRequestSchema.safeParse(message).success, false);
  assert.equal(discoveryRequestSchema.safeParse({ ...message, v: 3 }).success, false);
  assert.equal(discoveryRequestSchema.safeParse({ ...message, op: "generate" }).success, false, "Dispatch always requires a prepared identity");
  for (const extra of [{ tools: [] }, { research: true }, { timeout: 0 }])
    assert.equal(discoveryRequestSchema.safeParse({ ...message, ...extra }).success, false);
  assert.equal(discoveryRequestSchema.safeParse({ ...message, model: { providerID: "other", modelID: "fixture" } }).success, false);
  assert.equal(discoveryRequestSchema.safeParse({ ...message, prompt: "x".repeat(500001) }).success, false);
  assert.equal(discoveryRequestSchema.safeParse({ v: 4, id: 1, op: "initialize", storeID, workspace: "owned",
    credentialStorageConsent: true, mode: "generate", inferenceConsent: false }).success, false);
  assert.equal(discoveryFrameAllowed({ text: "x".repeat(2 * 1024 * 1024) }), false);
});

test("SDK controller uses fresh denied sessions and exact explicit model/account without leaking metadata", async () => {
  const f = fixture(), first = await f.controller.generate(input), second = await f.controller.generate(input);
  assert.notEqual(first.session, second.session); assert.equal(first.text, '{"summary":"fixture"}');
  assert.equal(f.calls.filter(c => c.op === "prompt").length, 2);
  assert.deepEqual(f.calls.find(c => c.op === "model")?.input.model, { providerID: "openai", id: "fixture" });
  assert.deepEqual(f.calls.find(c => c.op === "create")?.input.permissions, [{ action: "*", resource: "*", effect: "deny" }]);
  assert.deepEqual(await f.controller.health(), { kind: "health", prompts: 2, sessions: 2 });
});

test("native terminal anchor cursors pass preparation and one-shot dispatch without inference during preparation", async () => {
  const f = fixture(), original = f.host.message.list;
  let preparationReads = 0;
  f.host.message.list = async request => {
    if (f.calls.some(c => c.op === "prompt")) return original(request);
    preparationReads++;
    assert.equal(request.limit, 3);
    if (request.cursor) {
      assert.equal(request.cursor, "terminal-anchor"); assert.equal(request.order, undefined);
      return { data: [], cursor: {} };
    }
    return { data: [
      { type: "agent-switched", agent: "reqwizit-discovery" },
      { type: "model-switched", model: { id: "fixture", providerID: "openai" } },
    ], cursor: { next: "terminal-anchor" } } as never;
  };
  const prepared = await f.raw.prepare(input);
  assert.equal(preparationReads, 2); assert.equal(f.calls.filter(c => c.op === "prompt").length, 0);
  assert.equal(await f.journal.dispatched(await f.journal.read(prepared.session)), false);
  const task = { ...input, op: "generate" as const, session: prepared.session };
  await f.raw.generate(task);
  assert.equal(preparationReads, 4); assert.equal(f.calls.filter(c => c.op === "prompt").length, 1);
  await assert.rejects(f.raw.generate(task), /scope/);
});

test("preparation follows bounded pages without admitting hidden prompts, mismatches or repeated anchors", async () => {
  const agent = { type: "agent-switched", agent: "reqwizit-discovery" };
  const model = { type: "model-switched", model: { id: "fixture", providerID: "openai" } };
  const cases = [
    { pages: [{ data: [agent], cursor: { next: "a" } }, { data: [model], cursor: { next: "b" } }, { data: [], cursor: {} }], ok: true },
    { pages: [{ data: [agent, model], cursor: { next: "a" } }, { data: [{ type: "user", text: input.prompt }], cursor: {} }], ok: false },
    { pages: [{ data: [agent], cursor: { next: "a" } }, { data: [agent], cursor: {} }], ok: false },
    { pages: [{ data: [{ ...model, model: { ...model.model, variant: "foreign" } }], cursor: {} }], ok: false },
    { pages: [{ data: [agent], cursor: { next: "a" } }, { data: [model], cursor: { next: "a" } }], ok: false },
    { pages: [{ data: [], cursor: { next: "a" } }], ok: false },
  ];
  for (const item of cases) {
    let reads = 0;
    const host = { message: { async list() { assert.ok(reads < item.pages.length); return item.pages[reads++]!; } } } as unknown as OpenCodeClient;
    const work = assertDiscoveryPreparationHistory(host, "session", input.model);
    if (item.ok) await work; else await assert.rejects(work, /scope/);
    assert.ok(reads <= 3);
  }
});

test("history changed after prepare is rejected before a dispatch claim or prompt, with a sanitized phase", async () => {
  const f = fixture(), prepared = await f.raw.prepare(input);
  f.host.message.list = async () => ({ data: [{ type: "user", text: "intervening" }], cursor: {} }) as never;
  await assert.rejects(f.raw.generate({ ...input, op: "generate", session: prepared.session }), /scope/);
  assert.equal(f.raw.phase, "dispatch-history");
  assert.equal(await f.journal.dispatched(await f.journal.read(prepared.session)), false);
  assert.equal(f.calls.filter(c => c.op === "prompt").length, 0);
});

test("discovery catalog preflight projects only bounded model identifiers/variants and never creates sessions or prompts", async () => {
  const f = fixture();
  f.host.model.list = async () => ({ data: [{
    providerID: "openai", id: "gpt-6.1-terra-fast", enabled: true, variants: [{ id: "medium" }],
    settings: { private: "synthetic-secret" }, headers: { Authorization: "synthetic-secret" },
  }] }) as never;
  assert.deepEqual(await f.raw.catalog(), { kind: "catalog", sourceModels: 1, openAIAvailable: true, models: [{
    providerID: "openai", modelID: "gpt-6.1-terra-fast", enabled: true, variants: ["medium"],
  }] });
  assert.equal(f.calls.length, 0);
  f.host.model.list = async () => ({ data: Array.from({ length: 101 }, (_, index) => ({
    providerID: "openai", id: String(index), enabled: true, variants: [],
  })) }) as never;
  await assert.rejects(f.raw.catalog(), /scope/);
});

test("SDK controller rejects unknown models and ambiguous accounts before prompting; never falls back", async () => {
  const f = fixture();
  await assert.rejects(f.controller.generate({ ...input, model: { ...input.model, modelID: "other" } }), /model-unavailable/);
  await assert.rejects(f.controller.generate(input), /not-ready/);
  assert.equal(f.calls.filter(c => c.op === "prompt").length, 0);
  const g = fixture(); g.setConnections([{ type: "env" }]);
  await assert.rejects(g.controller.generate(input), /auth-unavailable/);
  assert.equal(g.calls.length, 0);
});

test("SDK controller rejects malformed, extra-tool and foreign-model output and poisons failed work", async () => {
  for (const history of [
    [],
    [{ type: "user", id: "wrong", text: input.prompt }, { type: "idle", outcome: "succeeded" }],
    [{ type: "user", id: "queued", text: input.prompt }, { type: "tool" }, { type: "idle", outcome: "succeeded" }],
    [{ type: "user", id: "queued", text: input.prompt }, { type: "assistant", model: { providerID: "openai", id: "other" } }, { type: "idle", outcome: "succeeded" }],
  ]) {
    const f = fixture(); f.setHistory(history);
    await assert.rejects(f.controller.generate(input), /scope/);
    await assert.rejects(f.controller.generate(input), /not-ready/);
    assert.equal(f.calls.filter(c => c.op === "prompt").length, 1);
    assert.equal(f.calls.filter(c => c.op === "interrupt").length, 1);
  }
});

test("SDK controller rejects concurrent paid work and bounds helper inference to 64 attempts", async () => {
  const f = fixture();
  const first = f.controller.generate(input);
  await assert.rejects(f.controller.generate(input), /not-ready/); await first;
  for (let index = 1; index < 64; index++) await f.controller.generate(input);
  await assert.rejects(f.controller.generate(input), /not-ready/);
  assert.equal(f.calls.filter(c => c.op === "prompt").length, 64);
});

test("discovery network admits one explicitly armed POST, blocks retries/redirects/listeners and never uses real fetch", () => {
  const entry = pathToFileURL(resolve("src/runtime/embedded/discovery-network.ts")).href;
  const source = `
    import assert from 'node:assert/strict';
    import net from 'node:net';
    import { installDiscoveryNetworkPolicy } from ${JSON.stringify(entry)};
    let requests=0;
    globalThis.fetch=async (_input,init)=>{requests++;assert.equal(init.redirect,'error');return new Response('{}')};
    const policy=installDiscoveryNetworkPolicy();
    await fetch('https://api.openai.com/v1/models');
    policy.arm();
    await fetch('https://api.openai.com/v1/responses',{method:'POST'});
    await assert.rejects(fetch('https://api.openai.com/v1/responses',{method:'POST'}),/network-blocked/);
    await assert.rejects(fetch('https://evil.invalid/'),/network-blocked/);
    assert.throws(()=>net.createServer().listen(0),/network-blocked/);
    assert.equal(requests,2);assert.throws(()=>policy.assertAllowed(),/network-blocked/);
  `;
  const result = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", source], { encoding: "utf8", timeout: 15_000, windowsHide: true });
  assert.equal(result.status, 0, "Synthetic isolated network policy test failed; no real HTTP requests were made.");
});

const offline = { arm() { assert.fail("Recovery cannot arm inference"); }, disarm() {}, assertAllowed() {} };
async function temporary() {
  const base = process.platform === "win32" ? join(tmpdir(), "opencode") : tmpdir();
  await mkdir(base, { recursive: true });
  return mkdtemp(join(base, "reqwizit-discovery-recovery-"));
}

test("preparation persists identity without inference; reopening can neither send nor recover an undispatched session", async () => {
  const f = fixture(), prepared = await f.raw.prepare(input);
  assert.ok(await f.journal.read(prepared.session));
  assert.equal(f.calls.filter(c => ["prompt", "wait"].includes(c.op)).length, 0);
  const reopen = () => new Controller(f.host, storeID, "owned", offline, f.journal);
  await assert.rejects(reopen().generate({ ...input, op: "generate", session: prepared.session }), /scope/);
  await assert.rejects(reopen().recover({ ...input, op: "recover", session: prepared.session }), /scope/);
  assert.equal(f.calls.filter(c => ["prompt", "wait", "interrupt"].includes(c.op)).length, 0);
});

test("accepted-but-unacknowledged inference recovers exact completed evidence repeatedly after file-backed reopen without model work", async () => {
  const f = fixture(), root = await temporary(), journal = new FileDiscoveryJournal(root, storeID);
  const writer = new Controller(f.host, storeID, "owned", { arm() {}, disarm() {}, assertAllowed() {} }, journal);
  const prepared = await writer.prepare(input);
  let prompts = 0;
  f.host.session.prompt = async task => { prompts++; f.calls.push({ op: "prompt", input: task }); throw new Error("acceptance unknown"); };
  await assert.rejects(writer.generate({ ...input, op: "generate", session: prepared.session }), /acceptance unknown/);
  const prior = f.calls.length;
  for (let index = 0; index < 3; index++) {
    const reopened = new Controller(f.host, storeID, "owned", offline, new FileDiscoveryJournal(root, storeID));
    const result = await reopened.recover({ ...input, op: "recover", session: prepared.session });
    assert.equal(result.promptKey, discoveryDigest(input.prompt));
    assert.equal(result.messageKey, discoveryDigest(JSON.stringify(["reply", result.text])));
    assert.equal(result.session, prepared.session);
    const unableToSend = new Controller(f.host, storeID, "owned", offline, new FileDiscoveryJournal(root, storeID));
    await assert.rejects(unableToSend.generate({ ...input, op: "generate", session: prepared.session }), /scope/);
  }
  assert.equal(prompts, 1);
  assert.ok(f.calls.slice(prior).every(c => c.op === "messages"), "Recovery performs only bounded native message reads");
  assert.equal((await readdir(join(root, "discovery-recovery-v1"))).length, 2, "Recovery creates no growing copies or receipts");
});

test("recovery rejects changed prompt/model/account/store/variant and unfinished or intervening output without paid work", async () => {
  const f = fixture(), generated = await f.controller.generate(input);
  const recover = (overrides = {}) => new Controller(f.host, storeID, "owned", offline, f.journal)
    .recover({ ...input, op: "recover", session: generated.session, ...overrides });
  const before = f.calls.length;
  for (const overrides of [
    { prompt: input.prompt + "changed" },
    { model: { providerID: "openai" as const, modelID: "other" } },
    { model: { ...input.model, variant: "fast" } },
    { connection: authHandle(storeID, "connection", "different") },
    { session: discoverySession("00000000-0000-4000-8000-000000000002", "session_1") },
  ]) await assert.rejects(recover(overrides), /scope|auth-scope/);
  for (const history of [
    [],
    [{ type: "user", id: "queued", text: input.prompt }],
    [{ type: "user", id: "queued", text: input.prompt }, { type: "idle", outcome: "failed" }],
    [{ type: "user", id: "queued", text: input.prompt }, { type: "user", id: "extra", text: "more" }, { type: "idle", outcome: "succeeded" }],
    [{ type: "user", id: "queued", text: input.prompt }, { type: "tool" }, { type: "idle", outcome: "succeeded" }],
    [{ type: "user", id: "queued", text: input.prompt },
      { type: "assistant", agent: "other", model: { providerID: "openai", id: "fixture" }, time: { completed: 3 }, content: [{ type: "text", text: "{}" }] },
      { type: "idle", outcome: "succeeded" }],
  ]) { f.setHistory(history); await assert.rejects(recover(), /scope/); }
  assert.ok(f.calls.slice(before).every(c => c.op === "messages"));
});

test("durable journal rejects duplicate, partial, future and mismatched evidence without rewriting it", async () => {
  const root = await temporary(), session = discoverySession(storeID, "session_1");
  const record = discoveryRecord(storeID, "owned", session, input), journal = new FileDiscoveryJournal(root, storeID);
  await journal.prepare(record); await journal.claim(record);
  await assert.rejects(journal.claim(record), /EEXIST/);
  await assert.rejects(journal.prepare(record), /EEXIST/);
  const directory = join(root, "discovery-recovery-v1"), file = join(directory, `${discoveryDigest(session)}.prepared.json`);
  for (const broken of ['{"format":', JSON.stringify({ ...record, format: 99 }), JSON.stringify({ ...record, session: discoverySession(storeID, "other") })]) {
    await writeFile(file, broken);
    await assert.rejects(new FileDiscoveryJournal(root, storeID).read(session));
    assert.equal(await readFile(file, "utf8"), broken);
  }
});

test("journal growth is per attempt, not prompt size/history; reopening reads only the exact session", async () => {
  const root = await temporary(), journal = new FileDiscoveryJournal(root, storeID);
  for (let index = 0; index < 128; index++) {
    const session = discoverySession(storeID, `session_${index}`);
    await journal.prepare(discoveryRecord(storeID, "owned", session, { ...input, prompt: "x".repeat(500000) }));
  }
  const directory = join(root, "discovery-recovery-v1"), files = await readdir(directory);
  assert.equal(files.length, 128);
  let bytes = 0;
  for (const file of files) { const text = await readFile(join(directory, file), "utf8"); bytes += Buffer.byteLength(text); assert.ok(text.length < 1024); }
  // Unrelated damaged history must not make an exact read scan the archive.
  await writeFile(join(directory, "unrelated.prepared.json"), "damaged");
  const session = discoverySession(storeID, "session_127");
  assert.equal((await new FileDiscoveryJournal(root, storeID).read(session)).session, session);
  assert.ok(bytes < 128 * 1024);
});

test("manifest upgrade retains metadata/auth readers but refuses legacy discovery without recovery provenance", async () => {
  const root = await temporary();
  const common = { profile: "metadata-only-v1", platform: "win32", arch: "x64", sdkVersion: "2.1.4", nodeVersion: "26.4.0",
    entry: "worker.js", executable: "node_modules/node-win-x64/bin/node.exe" };
  const auth = { profile: "chatgpt-auth-v1", entry: "auth-worker.js", protocol: 2 };
  for (const manifest of [
    { ...common, format: 1 },
    { ...common, format: 2, auth },
    { ...common, format: 3, auth, discovery: { profile: "discovery-no-tools-v1", entry: "discovery-worker.js", protocol: 3 } },
  ]) {
    assert.ok(helperBundleSchema.safeParse(manifest).success);
    await writeFile(join(root, "helper-bundle.json"), JSON.stringify(manifest));
    await assert.rejects(resolveHelperBundle(root, "discovery-no-tools-v2"), /recoverable discovery|Windows/);
  }
});

test("owner saves session before dispatch; failed commit or cancellation never sends the prompt", async () => {
  for (const scenario of ["saved", "commit-failed", "async-commit-failed", "cancelled"] as const) {
    const store = new ProjectStore(":memory:"), controller = new AbortController();
    const project = store.create("SDK fixture", "Keep original records", { providerID: "openai", modelID: "fixture" });
    const job = store.beginJob(project.id, project.revision).job;
    store.claimJob(job.id, Date.now() + 60000);
    let prompts = 0, closes = 0;
    const session = discoverySession(storeID, "session_1");
    const helper = {
      async prepare(task: { prompt: string }) {
        if (scenario === "cancelled") controller.abort();
        return { session, promptKey: discoveryDigest(task.prompt), model: input.model, kind: "prepared" };
      },
      async generate() {
        assert.equal(store.getJob(job.id).sessionID, session); prompts++;
        return { session, model: input.model, text: "{}" };
      },
      async close() { closes++; },
    };
    const adapter = new EmbeddedDiscoveryAdapter({ bundleDirectory: "unused", dataDirectory: "unused", workspace: "unused",
      connection: input.connection, credentialStorageConsent: true, inferenceConsent: true }, (async () => helper) as never);
    const run = () => adapter.analyze(project, { signal: controller.signal, research: false,
      context: { data: {}, manifest: { revision: project.revision, focusEpicID: null, characters: 2, budget: 96000, includedIDs: [], omittedIDs: [] } },
      onSession(id) {
        if (scenario === "commit-failed") throw new Error("commit failed");
        if (scenario === "async-commit-failed") return Promise.reject(new Error("async commit failed"));
        store.attachSession(job.id, id);
      },
      onProgress() {}, onResearch() {}, onTelemetry() {} });
    try {
      if (scenario === "saved") { await run(); assert.equal(prompts, 1); }
      else { await assert.rejects(run()); assert.equal(prompts, 0); }
    } finally { await adapter.close(); store.close(); }
    assert.equal(closes, 1);
  }
});

test("recovery-only network policy blocks auth/catalog/inference and cannot be rearmed", () => {
  const entry = pathToFileURL(resolve("src/runtime/embedded/discovery-network.ts")).href;
  const source = `
    import assert from 'node:assert/strict';
    import { installDiscoveryNetworkPolicy } from ${JSON.stringify(entry)};
    globalThis.fetch=async()=>assert.fail('No underlying fetch in recovery');
    const policy=installDiscoveryNetworkPolicy();policy.readOnly();
    assert.throws(()=>policy.arm(),/network-blocked/);
    for (const url of ['https://api.openai.com/v1/models','https://api.openai.com/v1/responses','https://auth.openai.com/api/accounts/oauth/token'])
      await assert.rejects(fetch(url),/network-blocked/);
  `;
  const result = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", source], { encoding: "utf8", timeout: 15_000, windowsHide: true });
  assert.equal(result.status, 0);
});

test("failed durable dispatch barrier never prompts or authorizes recovery from unrelated native history", async () => {
  const f = fixture(), journal: DiscoveryJournal = { ...f.journal, async claim() { throw new Error("disk full"); } };
  const raw = new Controller(f.host, storeID, "owned", offline, journal);
  const prepared = await raw.prepare(input);
  await assert.rejects(raw.generate({ ...input, op: "generate", session: prepared.session }), /disk full/);
  assert.equal(f.calls.filter(c => ["prompt", "wait", "interrupt"].includes(c.op)).length, 0);
  const reopen = new Controller(f.host, storeID, "owned", offline, journal);
  await assert.rejects(reopen.recover({ ...input, op: "recover", session: prepared.session }), /scope/);
});

test("recovery paginates within bounded history and rejects repeated cursors", async () => {
  const f = fixture(), result = await f.controller.generate(input);
  let pages = 0;
  f.host.message.list = async () => {
    pages++;
    return { data: [], cursor: { next: "repeated" } };
  };
  await assert.rejects(new Controller(f.host, storeID, "owned", offline, f.journal)
    .recover({ ...input, op: "recover", session: result.session }), /scope/);
  assert.equal(pages, 2);
});

test("adapter recovery launches an inference-disabled owner and never prepares, generates or reports new usage", async () => {
  const store = new ProjectStore(":memory:");
  const project = store.create("SDK recovery fixture", "Retain work", { providerID: "openai", modelID: "fixture" });
  let starts = 0, reads = 0, closes = 0;
  const session = discoverySession(storeID, "saved");
  const adapter = new EmbeddedDiscoveryAdapter({ bundleDirectory: "unused", dataDirectory: "unused", workspace: "unused",
    connection: input.connection, credentialStorageConsent: true, inferenceConsent: true }, (async (options: { mode: string; inferenceConsent: boolean }) => {
      starts++; assert.equal(options.mode, "recover"); assert.equal(options.inferenceConsent, false);
      return {
        async prepare() { assert.fail("No preparation during recovery"); },
        async generate() { assert.fail("No generation during recovery"); },
        async recover(task: { session: string; prompt: string }) {
          reads++; assert.equal(task.session, session);
          return { text: '{"summary":"saved"}', promptKey: discoveryDigest(task.prompt), messageKey: discoveryDigest("saved") };
        },
        async close() { closes++; },
      };
    }) as never);
  try {
    const response = await adapter.recoverAnswerGroup(project, { sessionID: session, signal: new AbortController().signal,
      context: { data: {}, manifest: { revision: project.revision, focusEpicID: null, characters: 2, budget: 96000, includedIDs: [], omittedIDs: [] } } });
    assert.deepEqual(response.response, { summary: "saved" });
    assert.equal(starts, 1); assert.equal(reads, 1); assert.equal(closes, 1);
  } finally { await adapter.close(); store.close(); }
});

test("shared guards normalize only the no-tools system envelope and admit at most one observed provider request per session", async () => {
  const hooks = new Map<string, (event: any) => void | Promise<void>>();
  const guard = discoveryGuards();
  await guard.plugin.setup({ session: { async hook(name, callback) { hooks.set(name, callback); } } });
  const context = { tools: { shell: {} }, system: [{ type: "text", text: "Machine-local environment" }] };
  await hooks.get("context")!(context);
  assert.deepEqual(context, { tools: {}, system: [{ type: "text", text: discoverySystem }] });
  const retry = { decision: { retry: true } }; await hooks.get("retry")!(retry); assert.equal(retry.decision.retry, false);
  const event = { sessionID: "session", kind: "primary",
    request: new Request("https://api.openai.com/v1/responses", { method: "POST", headers: { Authorization: "synthetic-secret" },
      body: JSON.stringify({ model: "gpt-6.1-terra", service_tier: "priority", reasoning: { effort: "medium" }, input: [{ content: "Synthetic" }] }) }) };
  await assert.rejects(async () => hooks.get("http.request")!(event), /scope/);
  guard.admit(event.sessionID);
  await hooks.get("http.request")!(event);
  const receipt = guard.receipts.get("session")!;
  assert.equal(receipt.serviceTier, "priority"); assert.equal(receipt.effort, "medium");
  assert.ok(!JSON.stringify(receipt).includes("synthetic-secret")); assert.ok(!JSON.stringify(receipt).includes("Synthetic"));
  await assert.rejects(async () => hooks.get("http.request")!(event), /scope/);
});

test("comparison WebSocket guards require the exact admitted session and reject repeat frames", async () => {
  const root = await temporary(), receiptPath = join(root, "receipt.json");
  const hooks = new Map<string, (event: any) => void | Promise<void>>();
  const guard = discoveryGuards(receiptPath);
  await guard.plugin.setup({ session: { async hook(name, callback) { hooks.set(name, callback); } } });
  const handshake = { sessionID: "session", kind: "primary", url: "wss://chatgpt.com/backend-api/codex/responses" };
  await assert.rejects(async () => hooks.get("experimental.ws.handshake")!(handshake));
  await writeFile(`${receiptPath}.admit`, "session");
  await assert.rejects(async () => hooks.get("experimental.ws.handshake")!({ ...handshake, url: "wss://example.com/backend-api/codex/responses" }), /scope/);
  await hooks.get("experimental.ws.handshake")!(handshake);
  const frame = { sessionID: "session", kind: "primary", frame: JSON.stringify({
    type: "response.create", model: "gpt-6.1-terra", service_tier: "priority", reasoning: { effort: "medium" }, input: [] }) };
  await hooks.get("experimental.ws.send")!(frame);
  assert.equal(JSON.parse(await readFile(receiptPath, "utf8")).serviceTier, "priority");
  await assert.rejects(async () => hooks.get("experimental.ws.send")!(frame), /scope/);
  await assert.rejects(async () => hooks.get("experimental.ws.handshake")!(handshake), /scope/);
});

test("native preparation switch records are compatible only before the exact user input", async () => {
  const f = fixture(), result = await f.controller.generate(input);
  f.setHistory([
    { type: "agent-switched", agent: "reqwizit-discovery" },
    { type: "model-switched", model: { providerID: "openai", id: "fixture" } },
    { type: "user", id: "queued", text: input.prompt },
    { type: "assistant", agent: "reqwizit-discovery", id: "reply", model: { providerID: "openai", id: "fixture" },
      time: { completed: 3 }, content: [{ type: "text", text: "{}" }] },
    { type: "idle", outcome: "succeeded" },
  ]);
  const recovered = await new Controller(f.host, storeID, "owned", offline, f.journal)
    .recover({ ...input, op: "recover", session: result.session });
  assert.equal(recovered.text, "{}");
});

test("comparison preflight awaits canonical activation before accepting inventory, without a prompt surface", async () => {
  const calls: string[] = []; let active = false;
  const native = {
    worktree: { async refresh(input: { projectID: string }) { assert.equal(input.projectID, "disposable-project"); calls.push("activate"); active = true; } },
    plugin: { async list() { calls.push("inventory"); return { data: active
      ? [{ id: "reqwizit-discovery-guards", state: { status: "active" } }] : [] }; } },
  } as unknown as Pick<OpenCodeClient, "worktree" | "plugin">;
  await admitComparisonGuard(native, "disposable-control", "disposable-project", new AbortController().signal);
  assert.deepEqual(calls, ["activate", "inventory"]);
  native.plugin.list = async () => ({ data: [] }) as never;
  await assert.rejects(admitComparisonGuard(native, "disposable-control", "disposable-project", new AbortController().signal), /must be active/);
});

test("comparison stages a proper local V2 package and never replaces an existing fixture", async () => {
  const root = await temporary();
  await stageComparisonGuard(root, root, join(root, "receipt.json"));
  const config = JSON.parse(await readFile(join(root, "opencode.json"), "utf8"));
  assert.deepEqual(config.plugins, ["./comparison-plugin"]);
  const metadata = JSON.parse(await readFile(join(root, "comparison-plugin", "package.json"), "utf8"));
  assert.equal(metadata.exports["."], "./index.js");
  await assert.rejects(stageComparisonGuard(root, root, join(root, "receipt.json")), /EEXIST/);
});
