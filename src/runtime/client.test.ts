import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { OpenCode, ClientError } from "@opencode/client";
import { runtimeClient, nativePermissions } from "./client.js";
import { DiscoveryRuntimes, discoveryTransportFailure } from "./discovery-runtime.js";
import { RuntimeTransportError, runtimeOperation, transportCode } from "./http.js";
import { captureRuntimeTimings, timeRuntimePhase } from "./timings.js";
import type { RuntimeTimings } from "../core/runtime-timings.js";

test("runtime phase clocks retain failed work, isolate overlapping attempts and do not retain late abandoned work", async () => {
  let now = 0;
  const values: RuntimeTimings[] = [], failure = new Error("PRIVATE failure");
  await assert.rejects(captureRuntimeTimings(async () => {
    await timeRuntimePhase("catalog", async () => { now += 3; }, () => now);
    await timeRuntimePhase("catalog", async () => { now += 4; throw failure; }, () => now);
  }, value => values.push(value)), error => error === failure);
  assert.deepEqual(values[0], { catalog: 7 });
  await Promise.all(["replyRead", "completionWait"].map(async (phase) => {
    await captureRuntimeTimings(async () => { await timeRuntimePhase(phase as keyof RuntimeTimings, async () => {}, () => 1); }, value => values.push(value));
  }));
  assert.deepEqual(values.slice(1), [{ replyRead: 0 }, { completionWait: 0 }]);
  let finish!: () => void, abandoned!: Promise<void>;
  await captureRuntimeTimings(async () => {
    abandoned = timeRuntimePhase("completionWait", () => new Promise<void>(resolve => { finish = resolve; }));
  }, () => assert.fail("An unfinished phase cannot be reported as completed"));
  finish(); await abandoned;
  await captureRuntimeTimings(async () => {}, () => assert.fail("An uninstrumented adapter must stay unknown"));
});

test("V2 request timings split operation overhead from completion wait without altering calls", async () => {
  const f = await fixture(); let value: RuntimeTimings | undefined;
  try {
    await captureRuntimeTimings(() => f.prompt(), next => { value = next; });
    assert.deepEqual(Object.keys(value!).sort(), ["agentSelection", "modelSelection", "permissionsRead", "permissionsUpdate", "promptSubmit", "completionWait", "replyRead"].sort());
    assert.ok(Object.values(value!).every(ms => Number.isFinite(ms) && ms >= 0));
    assert.equal(f.calls.filter(c => /\/prompt$/.test(c.path)).length, 1);
    assert.equal(f.calls.filter(c => /\/wait$/.test(c.path)).length, 1);
    assert.ok(!JSON.stringify(value).includes("PRIVATE"));
  } finally { await f.close(); }
});

for (const failure of ["process-exit", "metadata-transport"] as const) test(`idle owned server ${failure} is replaced before any session or prompt`, async () => {
  let starts = 0, closes = 0, unhealthy = false, probes = 0;
  const start = (async () => {
    const number = ++starts;
    return { directory: "fixture", isAlive: () => !(number === 1 && unhealthy && failure === "process-exit"),
      client: { native: { server: { async info() { probes++; if (number === 1 && unhealthy) throw new ClientError("Transport", { detail: "fetch failed" }); return {}; } } },
        session: { create() { assert.fail("Pool preflight cannot create sessions"); }, prompt() { assert.fail("Pool preflight cannot prompt"); } } },
      async close() { closes++; } };
  }) as unknown as ConstructorParameters<typeof DiscoveryRuntimes>[0];
  const pool = new DiscoveryRuntimes(start, 10000), signal = new AbortController().signal;
  try {
    const first = await pool.acquire("openai/fixture", "owned", signal); await first.release(true);
    unhealthy = true;
    const recovered = await pool.acquire("openai/fixture", "owned", signal);
    assert.notEqual(recovered.runtime, first.runtime); assert.equal(starts, 2); assert.equal(closes, 1);
    assert.equal(probes, failure === "process-exit" ? 0 : 1);
    await recovered.release(true);
  } finally { await pool.close(); }
  assert.equal(closes, 2);
});

test("cancellation during idle health admission does not restart the server or lose shutdown ownership", async () => {
  let starts = 0, closes = 0;
  const cancel = new AbortController();
  const start = (async () => { starts++; return { directory: "fixture", client: { native: { server: { info() {
    queueMicrotask(() => cancel.abort(new Error("Stop health admission"))); return new Promise(() => {});
  } } } }, async close() { closes++; } }; }) as unknown as ConstructorParameters<typeof DiscoveryRuntimes>[0];
  const pool = new DiscoveryRuntimes(start, 10000);
  const first = await pool.acquire("openai/fixture", "owned", cancel.signal); await first.release(true);
  await assert.rejects(pool.acquire("openai/fixture", "owned", cancel.signal), /Stop health admission/);
  await pool.close(); assert.equal(starts, 1); assert.equal(closes, 1);
});

test("transport diagnostics distinguish pre-prompt failure from unknown prompt acceptance without leaking raw URLs/headers", () => {
  const error = new ClientError("Transport", { detail: "fetch failed https://private.example/?access_token=secret Authorization: Bearer secret" });
  const before = discoveryTransportFailure(error, "model catalog", false)!;
  const after = discoveryTransportFailure(error, "model request", true)!;
  assert.match(before.message, /No model prompt was sent/); assert.match(after.message, /may have been accepted/);
  assert.match(after.message, /no automatic model retry/);
  for (const value of [before, after]) assert.doesNotMatch(value.message, /secret|private\.example|Bearer/);
  assert.equal(discoveryTransportFailure(new Error("Unrelated failure"), "model request", true), undefined);
});

test("connection diagnostics retain only allowlisted nested codes and owned process metadata", async () => {
  const cause = new Error("https://private.example/?access_token=secret", { cause: Object.assign(new Error("Authorization: secret"), { code: "ECONNRESET" }) });
  const error = new ClientError("Transport", { cause });
  await assert.rejects(runtimeOperation("completion wait", async () => { throw error; }), failure => {
    assert.ok(failure instanceof RuntimeTransportError);
    const diagnostic = discoveryTransportFailure(failure, "model request", true, { state: "exited", exitCode: 7 })!;
    assert.match(diagnostic.message, /operation: completion wait; transport: ECONNRESET; owned server: exited \(exit code 7\)/);
    assert.doesNotMatch(diagnostic.message, /secret|private\.example|Authorization/);
    assert.equal(failure.cause, error);
    return true;
  });
  const cycle: { cause?: unknown; code: string } = { code: "SECRET_CODE" }; cycle.cause = cycle;
  assert.equal(transportCode(cycle), undefined);
  assert.equal(transportCode(new DOMException("private reason", "TimeoutError")), "TimeoutError");
  for (const failure of [new Error("ordinary failure"), new ClientError("UnexpectedStatus", { detail: "401" })]) {
    await assert.rejects(runtimeOperation("prompt submission", async () => { throw failure; }), value => value === failure);
  }
});

test("owned discovery leases reuse startup only, isolate profiles/models/concurrent requests and retire failed work", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let starts = 0, closes = 0;
  const start = (async () => { starts++; return { directory: "fixture", client: { native: { server: { async info() { return {}; } } } }, async close() { closes++; } }; }) as unknown as ConstructorParameters<typeof DiscoveryRuntimes>[0];
  const pool = new DiscoveryRuntimes(start, 10000), signal = new AbortController().signal;
  try {
    for (let i = 0; i < 11; i++) { const lease = await pool.acquire("openai/fixture", "owned", signal); await lease.release(true); }
    assert.equal(starts, 1, "Eleven sequential requests need only one owned startup; sessions remain caller-owned");
    const first = await pool.acquire("openai/fixture", "owned", signal);
    const concurrent = await pool.acquire("openai/fixture", "owned", signal);
    assert.notEqual(first.runtime, concurrent.runtime, "Active processes are exclusive");
    await first.release(true); await concurrent.release(false);
    const research = await pool.acquire("openai/fixture", "owned", signal, true);
    assert.notEqual(research.runtime, first.runtime); await research.release(true);
    const other = await pool.acquire("openai/other", "owned", signal); await other.release(false);
    const cancelled = new AbortController(), lease = await pool.acquire("openai/fixture", "owned", cancelled.signal);
    cancelled.abort(); await lease.release(true);
    assert.equal(closes, 3, "Failure, other model and cancellation retire their own processes");
    t.mock.timers.tick(10001);
    await pool.close(); await pool.close();
    assert.equal(closes, starts);
    await assert.rejects(pool.acquire("openai/fixture", "owned", signal), /closing/);
    console.log(JSON.stringify({ fixtureOnly: true, sequentialRequests: 11, ownedStartups: 1, previousStartups: 11 }));
  } finally { await pool.close(); }
});

test("interactive actions keep two exclusive workers warm for five minutes and retire both on idle", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let starts = 0, closes = 0;
  const start = (async () => { starts++; return { client: { native: { server: { async info() {} } } }, async close() { closes++; } }; }) as unknown as ConstructorParameters<typeof DiscoveryRuntimes>[0];
  const pool = new DiscoveryRuntimes(start, 300000, true), signal = new AbortController().signal;
  for (let i = 0; i < 10; i++) {
    const end = pool.beginAction(signal);
    const a = await pool.acquire("openai/fixture", "owned", signal);
    const b = await pool.acquire("openai/fixture", "owned", signal);
    assert.notEqual(a.runtime, b.runtime);
    await a.release(true); await b.release(true); await end();
    t.mock.timers.tick(299999);
    assert.equal(closes, 0);
  }
  assert.equal(starts, 2);
  t.mock.timers.tick(1); assert.equal(closes, 2);
  await pool.close();
});

test("explicit runtime actions survive planning gaps, retain at most two idle profiles and close on last release", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let starts = 0, closes = 0;
  const start = (async () => { starts++; return { client: { native: { server: { async info() {} } } }, async close() { closes++; } }; }) as unknown as ConstructorParameters<typeof DiscoveryRuntimes>[0];
  const pool = new DiscoveryRuntimes(start, 10000), signal = new AbortController().signal;
  const end = pool.beginAction(signal), other = new AbortController(), endOther = pool.beginAction(other.signal);
  try {
    for (let index = 0; index < 20; index++) {
      const lease = await pool.acquire("openai/fixture", "owned", signal);
      await lease.release(true); t.mock.timers.tick(60000);
    }
    assert.equal(starts, 1); assert.equal(closes, 0);
    for (const research of [true, false]) {
      const lease = await pool.acquire("openai/other", "owned", signal, research); await lease.release(true);
    }
    assert.equal(starts, 3); assert.equal(closes, 1, "Only two idle processes are retained");
    await end(); await end(); assert.equal(closes, 1, "Another action still owns the warm lifetime");
    other.abort(); await endOther(); assert.equal(closes, starts);
    const lease = await pool.acquire("openai/fixture", "owned", signal); await lease.release(true);
    t.mock.timers.tick(10001); await pool.close(); assert.equal(closes, starts);
    assert.throws(() => pool.beginAction(signal), /closing/);
    assert.throws(() => pool.beginAction(AbortSignal.abort()));
  } finally { await end(); await endOther(); await pool.close(); }
});

test("action-held runtime health failures and cancelled work retire without replay", async () => {
  let starts = 0, closes = 0;
  const start = (async () => { starts++; return { client: { native: { server: { async info() { throw new Error("dead"); } } } }, async close() { closes++; } }; }) as unknown as ConstructorParameters<typeof DiscoveryRuntimes>[0];
  const pool = new DiscoveryRuntimes(start, 10000), controller = new AbortController(), end = pool.beginAction(controller.signal);
  const first = await pool.acquire("fixture", "owned", controller.signal); await first.release(true);
  const next = await pool.acquire("fixture", "owned", controller.signal);
  assert.equal(starts, 2); assert.equal(closes, 1);
  controller.abort(); await next.release(true); await end(); await pool.close();
  assert.equal(closes, 2);
});

test("owned discovery shutdown waits for startup and startup failures do not trigger fallback/retry", async () => {
  let finish!: (value: any) => void, closes = 0, starts = 0;
  const start = (() => { starts++; return new Promise(resolve => { finish = resolve; }); }) as unknown as ConstructorParameters<typeof DiscoveryRuntimes>[0];
  const pool = new DiscoveryRuntimes(start, 10000), signal = new AbortController().signal;
  const acquiring = pool.acquire("openai/fixture", "owned", signal);
  const rejected = assert.rejects(acquiring, /closing/), closing = pool.close();
  finish({ directory: "fixture", client: {}, async close() { closes++; } });
  await rejected; await closing; assert.equal(closes, 1); assert.equal(starts, 1);
  const failing = new DiscoveryRuntimes((async () => { throw new Error("startup failed"); }) as typeof start, 10000);
  await assert.rejects(failing.acquire("openai/fixture", "owned", signal), /startup failed/);
  await failing.close();
});

const assistant = (id = "answer") => ({ id, type: "assistant", agent: "requirements-spike", model: { providerID: "openai", id: "fixture" },
  time: { created: 2, completed: 3 }, content: [{ type: "text", text: '{"summary":"Done"}' }], tokens: { input: 10, output: 2, reasoning: 0, cache: { read: 0, write: 0 } } });
const user = { id: "queued", type: "user", text: "Exact prompt", time: { created: 1 } };
const idle = { id: "idle", type: "idle", outcome: "succeeded", time: { created: 4 } };
async function fixture(history: unknown[] = [user, assistant(), idle], holdWait = false, failAt?: string, failures = Infinity, failCursor?: string) {
  const calls: { method: string; path: string; body: any; query: string }[] = [];
  let modelLoaded = false;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://localhost"), path = url.pathname;
    let text = ""; for await (const chunk of req) text += chunk;
    const body = text ? JSON.parse(text) : undefined; calls.push({ method: req.method!, path, body, query: url.search });
    if (`${req.method} ${path}` === failAt && failures > 0 && (failCursor === undefined || url.searchParams.get("cursor") === failCursor)) { failures--; req.socket.destroy(); return; }
    res.setHeader("content-type", "application/json");
    const send = (value: unknown) => res.end(JSON.stringify(value));
    if (path === "/api/model") { modelLoaded = true; return send({ location: { directory: "fixture" }, data: [{ providerID: "openai", id: "fixture", modelID: "fixture", name: "Fixture", enabled: true, limit: { context: 628000, input: 500000, output: 128000 }, headers: { secret: "never-project" } }] }); }
    if (path === "/api/provider") return send({ location: {}, data: modelLoaded ? [{ id: "openai", name: "OpenAI", activation: "auto", settings: { apiKey: "never-project" } }] : [] });
    if (path === "/api/integration") return send({ location: {}, data: [{ id: "openai", connections: [{ type: "credential", method: "oauth", id: "private-account", label: "Private" }], methods: [] }] });
    if (path === "/api/session" && req.method === "POST") return send({ data: { id: "session", permissions: body.permissions } });
    if (path === "/api/session/session" && req.method === "GET") return send({ data: { id: "session", permissions: [{ action: "*", resource: "*", effect: "deny" }] } });
    if (path === "/api/session/session/prompt") return send({ data: { id: "queued", sessionID: "session", type: "user", time: { created: 1 }, payload: { text: body.text }, delivery: "queue" } });
    if (path === "/api/session/session/message") {
      assert.ok(!url.searchParams.has("cursor") || !url.searchParams.has("order"), "V2 cursor carries its own ordering");
      const second = url.searchParams.has("cursor");
      return send({ data: second ? history.slice(1) : history.slice(0, 1), cursor: second ? {} : { next: "next-page" } });
    }
    if (holdWait && /\/wait$/.test(path)) return;
    if (/\/interrupt$/.test(path)) return send({ interrupted: true });
    if (req.method === "PATCH" || /\/(?:wait|agent|model)$/.test(path)) { res.statusCode = 204; return res.end(); }
    res.statusCode = 404; send({ _tag: "NotFoundError", message: "Fixture route missing" });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const client = runtimeClient(OpenCode.make({ baseUrl: `http://127.0.0.1:${address.port}` }), "fixture");
  const prompt = (signal = AbortSignal.timeout(5000)) => client.session.prompt({ sessionID: "session", model: { providerID: "openai", modelID: "fixture" }, agent: "requirements-spike",
    tools: { shell: false, webfetch: true }, parts: [{ type: "text", text: "Exact prompt" }] }, { signal });
  return { calls, client, prompt, close: async () => { server.closeAllConnections(); await new Promise<void>((done) => server.close(() => done())); } };
}

test("V2 catalog initializes models before providers and projects no account/settings secrets", async () => {
  const f = await fixture();
  try {
    const catalog = (await f.client.provider.list()).data;
    assert.deepEqual(catalog, { connected: ["openai"], all: [{ id: "openai", name: "OpenAI", models: { fixture: { name: "Fixture" } } }] });
    assert.ok(!JSON.stringify(catalog).includes("never-project")); assert.ok(!JSON.stringify(catalog).includes("private-account"));
    const measured = await f.client.provider.list({ capacityFor: { providerID: "openai", modelID: "fixture" } });
    assert.deepEqual(measured, { data: catalog, verificationBytes: 341632 });
  } finally { await f.close(); }
});

test("V2 queued prompt waits, paginates exact messages and accepts only its own successful terminal response", async () => {
  const f = await fixture();
  try {
    const response = await f.prompt(); assert.equal(response.data.parts[0]!.type, "text");
    assert.equal(response.data.info.modelID, "fixture");
    const wait = f.calls.findIndex((c) => /\/wait$/.test(c.path)), message = f.calls.findIndex((c) => /\/message$/.test(c.path));
    assert.ok(wait >= 0 && message > wait);
    assert.deepEqual(f.calls.find((c) => /\/model$/.test(c.path))!.body, { model: { providerID: "openai", id: "fixture" } });
    assert.deepEqual(f.calls.find((c) => c.method === "PATCH")!.body.permissions.at(-1), { action: "shell", resource: "*", effect: "deny" });
    const saved = (await f.client.session.messages({ sessionID: "session" })).data;
    assert.equal(saved.at(-1)!.info.role, "assistant", "V2 idle markers must not prevent completed coding-response recovery");
  } finally { await f.close(); }
});

test("V2 transport diagnostics identify the failing operation without replaying prompts; saved reads get at most one reset retry", async () => {
  for (const [endpoint, operation, prompts] of [
    ["POST /api/session/session/agent", "agent selection", 0],
    ["POST /api/session/session/model", "model selection", 0],
    ["GET /api/session/session", "session permissions read", 0],
    ["PATCH /api/session/session", "session permissions update", 0],
    ["POST /api/session/session/prompt", "prompt submission", 1],
    ["POST /api/experimental/session/session/wait", "completion wait", 1],
    ["GET /api/session/session/message", "saved reply read", 1],
  ] as const) {
    const f = await fixture(undefined, false, endpoint);
    try {
      await assert.rejects(f.prompt(), error => error instanceof RuntimeTransportError && error.operation === operation);
      assert.equal(f.calls.filter(c => `${c.method} ${c.path}` === endpoint).length, operation === "saved reply read" ? 2 : 1, `Bounded dispatches for ${operation}`);
      assert.equal(f.calls.filter(c => /\/prompt$/.test(c.path)).length, prompts);
    } finally { await f.close(); }
  }
});

for (const cursor of [undefined, "next-page"]) test(`post-wait saved reply recovers one socket reset on ${cursor ? "later" : "first"} page without repeating model work`, async () => {
  const f = await fixture(undefined, false, "GET /api/session/session/message", 1, cursor);
  try {
    const response = await f.prompt();
    assert.equal(response.data.parts[0]!.type, "text");
    const reads = f.calls.filter(c => /\/message$/.test(c.path));
    assert.equal(reads.length, 3, "Two successful pages plus exactly one extra GET");
    const failed = cursor ? 1 : 0;
    assert.equal(reads[failed]!.query, reads[failed + 1]!.query, "Retry the exact cursor, not earlier successful pages");
    for (const endpoint of ["prompt", "wait", "agent", "model"]) assert.equal(f.calls.filter(c => c.path.endsWith(`/${endpoint}`)).length, 1);
  } finally { await f.close(); }
});

test("saved-reply retries reject unrelated/malformed output and do not change explicit recovery reads", async () => {
  const wrong = assistant(); wrong.model.id = "another-model";
  for (const history of [[user, wrong, idle], [user, assistant()], [{ ...user, text: "Another prompt" }, assistant(), idle]]) {
    const f = await fixture(history, false, "GET /api/session/session/message", 1);
    try {
      await assert.rejects(f.prompt(), /different provider|finish|queued prompt/);
      assert.equal(f.calls.filter(c => c.path.endsWith("/prompt")).length, 1);
    } finally { await f.close(); }
  }
  const f = await fixture(undefined, false, "GET /api/session/session/message", 1);
  try {
    await assert.rejects(f.client.session.recoverAnswerGroup({ sessionID: "session", prompt: "Exact prompt", model: { providerID: "openai", modelID: "fixture" } }));
    assert.equal(f.calls.length, 1, "Explicit saved-session recovery remains a single read with no new model work");
  } finally { await f.close(); }
});

test("post-wait read reset retries are cancellation-safe, narrowly classified and bounded across large pagination", async () => {
  const reset = (code: string) => new ClientError("Transport", { cause: Object.assign(new Error("private diagnostic"), { code }) });
  for (const scenario of ["reset", "socket", "persistent", "two-pages", "many-pages", "unknown", "timeout", "status", "malformed", "cancel", "late-cancel"] as const) {
    const controller = new AbortController(), stop = new Error("Stop saved read");
    let reads = 0, prompts = 0, waits = 0;
    const native = {
      session: { async switchAgent() {}, async switchModel() {}, async prompt() { prompts++; return { id: user.id }; }, async wait() { waits++; } },
      message: { async list(input: { cursor?: string }) {
        reads++;
        if (scenario === "cancel" && reads === 1) controller.abort(stop);
        if (scenario === "late-cancel" && reads === 2) controller.abort(stop);
        if (scenario === "status") throw new ClientError("UnexpectedStatus", { detail: "503" });
        if (scenario === "malformed") throw new ClientError("MalformedResponse");
        if (scenario === "unknown") throw reset("UNKNOWN");
        if (scenario === "timeout") throw reset("ETIMEDOUT");
        if (scenario === "persistent" || scenario === "cancel" || reads === 1 || (scenario === "two-pages" && reads === 3)
          || (scenario === "many-pages" && reads === 202)) throw reset(scenario === "socket" ? "UND_ERR_SOCKET" : "ECONNRESET");
        if (scenario === "two-pages" || scenario === "many-pages") {
          const page = input.cursor ? Number(input.cursor) : 0;
          return { data: page === 0 ? [user] : [], cursor: { next: String(page + 1) } };
        }
        return { data: [user, assistant(), idle], cursor: {} };
      } },
    } as unknown as Parameters<typeof runtimeClient>[0];
    const client = runtimeClient(native, "fixture");
    const request = client.session.prompt({ sessionID: "session", model: { providerID: "openai", modelID: "fixture" }, agent: "requirements-spike", parts: [{ type: "text", text: "Exact prompt" }] }, { signal: controller.signal });
    if (scenario === "reset" || scenario === "socket") { await request; assert.equal(reads, 2); }
    else {
      await assert.rejects(request, error => scenario === "cancel" || scenario === "late-cancel" ? error === stop : error instanceof Error);
      assert.equal(reads, scenario === "many-pages" ? 202 : scenario === "two-pages" ? 3 : scenario === "persistent" || scenario === "late-cancel" ? 2 : 1);
    }
    assert.equal(prompts, 1); assert.equal(waits, 1);
  }
});

test("V2 failures, missing queued input, wrong identity and intervening human input never reuse older output", async () => {
  const wrong = assistant(); wrong.model.id = "another-model";
  for (const history of [[assistant(), idle], [user, assistant()], [user, assistant(), { ...idle, outcome: "failed", error: { type: "UnknownError", message: "Token refresh failed: 401" } }],
    [user, wrong, idle], [{ ...user, text: "Changed after queueing" }, assistant(), idle],
    [{ ...user, files: [{ uri: "file:///unreviewed" }] }, assistant(), idle], [user, assistant(), { ...user, id: "other-user" }, idle]]) {
    const f = await fixture(history);
    try { await assert.rejects(f.prompt(), /queued prompt|finish|Token refresh|different provider|Another prompt|attachments/); }
    finally { await f.close(); }
  }
});

test("legacy permission names convert to native V2 deny-by-default rules without external access grants", () => {
  assert.deepEqual(nativePermissions([{ permission: "*", pattern: "*", action: "deny" }, { permission: "bash", pattern: "*", action: "allow" },
    { permission: "patch", pattern: "*", action: "allow" }, { permission: "external_directory", pattern: "*", action: "deny" }]),
  [{ action: "*", resource: "*", effect: "deny" }, { action: "shell", resource: "*", effect: "allow" }, { action: "edit", resource: "*", effect: "allow" }, { action: "external_directory", resource: "*", effect: "deny" }]);
});

test("V2 carries earlier tool steps into publication checks instead of hiding them behind final JSON", async () => {
  const tool = (name: string) => ({ ...assistant("tool-step"), content: [{ type: "tool", id: "call", name,
    state: { status: "completed", input: { url: "https://example.invalid" }, content: [{ type: "text", text: "Exact fetched evidence" }] }, time: { created: 2, completed: 3 } }] });
  for (const name of ["shell", "webfetch"]) {
    const f = await fixture([user, tool(name), assistant(), idle]);
    try {
      if (name === "shell") await assert.rejects(f.prompt(), /outside this request's permission profile/);
      else { const response = await f.prompt(); assert.equal(response.data.parts[0]!.type, "tool"); assert.equal(response.data.parts.at(-1)!.type, "text"); }
    } finally { await f.close(); }
  }
});

test("V2 wait remains cancellable and interrupt targets only the owned session", async () => {
  const f = await fixture(undefined, true), controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("Fixture cancellation")), 100);
  try {
    await assert.rejects(f.prompt(controller.signal), /Fixture cancellation|abort/i);
    await f.client.session.abort({ sessionID: "session" });
    assert.equal(f.calls.filter((c) => /\/interrupt$/.test(c.path)).length, 1);
    assert.equal(f.calls.filter((c) => /\/message$/.test(c.path)).length, 0, "A cancelled request cannot load/accept a late response");
  } finally { clearTimeout(timer); await f.close(); }
});
