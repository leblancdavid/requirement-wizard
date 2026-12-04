import assert from "node:assert/strict";
import { test, mock } from "node:test";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, basename } from "node:path";
import { randomUUID } from "node:crypto";
import { ProjectStore } from "../storage/store.js";
import { BrowserSpecificationExploration } from "./browser-specification-exploration.js";
import type { ExplorationAdapter } from "../runtime/specification-exploration.js";
import { startApp } from "../web/server.js";
import { runSpecificationExploration } from "./specification-exploration.js";

export async function explorationBrowserFixture(directory: string) {
  const store = new ProjectStore(join(directory, "projects.sqlite"));
  let project = store.create("Browser specification fixture", "Recover shared orders without losing earlier purchases", { providerID: "openai", modelID: "fixture" });
  const job = store.beginJob(project.id, project.revision).job;
  store.claimJob(job.id, Date.now() + 60000);
  store.finishJob(job.id, { summary: "Fixture", goals: [], actors: [], assumptions: [], questions: [], retireQuestions: [],
    requirements: ["Restore orders after reconnecting", "Retain earlier order gains"].map(statement => ({
      epicID: "project", statement, rationale: "Original idea", acceptance: ["Preserve purchases"], sourceIDs: [project.sources[0]!.id],
    })) });
  project = store.get(project.id);
  return { store, project };
}
export function explorationBrowserAdapter(counter: { calls: number }, mode: "empty" | "conflict" | "malformed" | "wait" = "empty"): ExplorationAdapter {
  return { async explore(input) {
    counter.calls++;
    if (mode === "wait") await new Promise<void>((_, reject) => {
      if (input.signal.aborted) reject(new Error("Cancelled"));
      else input.signal.addEventListener("abort", () => reject(new Error("Cancelled")), { once: true });
    });
    const originals = input.workspace.documents.filter(d => d.recordID);
    for (const d of originals) {
      await fetch(input.endpoint.url, { method: "POST", headers: { Authorization: `Bearer ${input.endpoint.token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: d.recordID, method: "tools/call", params: { name: "read", arguments: { recordID: d.recordID } } }) });
    }
    const ids = originals.map(d => d.recordID!);
    const requirements = originals.filter(d => d.path.startsWith("requirements/")).map(d => d.recordID!);
    const conflicts = mode === "conflict" ? [{ kind: "unresolved-human-intent", description: "Two recovery rules leave a concrete precedence choice.",
      decisionNeeded: "Choose the exact restoration boundary to avoid restoring an order twice.",
      affectedRequirementIDs: requirements, recordedDecisionIDs: [], evidenceIDs: ids }] : [];
    return { text: mode === "malformed" ? "not JSON" : JSON.stringify({
      summary: "Bounded review fixture", questions: [], conflicts, limitations: ["Not completeness proof."],
      scenarioReviews: input.pass!.assigned.map(pair => ({ ...pair, outcome: conflicts.length ? "finding" : "no-finding",
        explanation: "Compared exact order recovery behavior against original records.", evidenceIDs: ids,
        questionIndexes: [], conflictIndexes: conflicts.map((_, i) => i), knownFindingKeys: [] })),
    }), usage: [], assistantSteps: 1 };
  } };
}
async function fixture(fn: (directory: string) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), "reqwizit-browser-spec-"));
  try { await fn(directory); } finally { await rm(directory, { recursive: true, force: true }); }
}
test("browser receipts refuse duplicate dispatch across restart and preserve exact old paid artifacts", async () => fixture(async directory => {
  const { store, project } = await explorationBrowserFixture(directory), counter = { calls: 0 };
  const root = join(directory, "experiments");
  const service = new BrowserSpecificationExploration(store, root, explorationBrowserAdapter(counter));
  const requestID = randomUUID();
  try {
    const started = await service.start(project.id, { requestID, revision: project.revision, consent: true });
    // Joining a duplicate never creates another prompt, including accepted receipts.
    await service.start(project.id, { requestID, revision: project.revision, consent: true });
    // Wait for completion via a deterministic adapter gate instead of close/abort.
    while (service.active(project.id)) await new Promise<void>(resolve => setImmediate(resolve));
    const status = await service.status(project.id, started.requestID);
    assert.equal(status.report!.status, "completed"); assert.equal(counter.calls, 1);
    const fullReads = mock.method(store, "get");
    try {
      for (let i = 0; i < 20; i++) await service.status(project.id, requestID);
      assert.equal(fullReads.mock.calls.length, 0, "Status reads use indexed revision metadata, not the growing project payload");
    } finally { fullReads.mock.restore(); }
    const bytes = await readFile(join(root, status.reportID!, "report.json"));
    const reopened = new BrowserSpecificationExploration(store, root, explorationBrowserAdapter(counter));
    await reopened.start(project.id, { requestID, revision: project.revision, consent: true });
    assert.equal(counter.calls, 1); assert.deepEqual(await readFile(join(root, status.reportID!, "report.json")), bytes);
    assert.equal(store.get(project.id).revision, project.revision);
    const other = store.create("Other", "Other project", project.model);
    await assert.rejects(reopened.status(other.id, requestID), /another project/);
    await assert.rejects(reopened.report(other.id, status.reportID!), /Invalid literal/);
    await assert.rejects(reopened.report(project.id, "../projects.sqlite"));
    await assert.rejects(reopened.start(project.id, { requestID: randomUUID(), revision: project.revision, consent: false }));
    await assert.rejects(reopened.start(project.id, { requestID: randomUUID(), revision: project.revision - 1, consent: true }), /changed/);
  } finally { await service.close(); store.close(); }
}));

for (const mode of ["malformed", "wait"] as const) test(`browser review preserves ${mode} work and never retries`, async () => fixture(async directory => {
  const { store, project } = await explorationBrowserFixture(directory), counter = { calls: 0 }, root = join(directory, "experiments");
  const service = new BrowserSpecificationExploration(store, root, explorationBrowserAdapter(counter, mode)), requestID = randomUUID();
  try {
    await service.start(project.id, { requestID, revision: project.revision, consent: true });
    while (counter.calls === 0) await new Promise<void>(resolve => setImmediate(resolve));
    if (mode === "wait") {
      await assert.rejects(service.start(project.id, { requestID: randomUUID(), revision: project.revision, consent: true }), /already active/);
      service.stop(project.id);
    }
    while (service.active(project.id)) await new Promise<void>(resolve => setImmediate(resolve));
    const status = await service.status(project.id, requestID);
    assert.equal(status.report!.status, mode === "wait" ? "cancelled" : "failed");
    if (mode === "malformed") assert.equal(await readFile(join(root, status.reportID!, "response.txt"), "utf8"), "not JSON");
    await service.start(project.id, { requestID, revision: project.revision, consent: true }); assert.equal(counter.calls, 1);
    assert.equal(store.get(project.id).revision, project.revision);
  } finally { await service.close(); store.close(); }
}));

test("browser repair previews are read-only, provenance-bound and digest-approved atomically", async () => fixture(async directory => {
  const { store, project } = await explorationBrowserFixture(directory), counter = { calls: 0 }, root = join(directory, "experiments");
  const service = new BrowserSpecificationExploration(store, root, explorationBrowserAdapter(counter, "conflict")), requestID = randomUUID();
  try {
    await service.start(project.id, { requestID, revision: project.revision, consent: true });
    while (service.active(project.id)) await new Promise<void>(resolve => setImmediate(resolve));
    const status = await service.status(project.id, requestID); assert.equal(status.report!.status, "completed");
    const prepared = await service.prepare(project.id, status.reportID!, 0);
    const packet = prepared.packet as { reviewNote: string; changes: { requirementID: string; statement: string }[];
      finding: { description: string }; scope: { reviews: { requirementID: string; disposition: string; note: string }[] } };
    packet.reviewNote = "I choose an exact once-only recovery boundary.";
    packet.changes[0]!.statement = "Restore each saved order exactly once after reconnecting.";
    for (const review of packet.scope.reviews) {
      review.disposition = packet.changes.some(c => c.requirementID === review.requirementID) ? "changed" : "unchanged";
      review.note = "Reviewed exact wording and original evidence.";
    }
    const preview = await service.preview(project.id, prepared.packetID, packet);
    assert.equal(store.get(project.id).revision, project.revision);
    await assert.rejects(service.preview(project.id, prepared.packetID, { ...packet, finding: { ...packet.finding, description: "Forged finding" } }), /provenance/);
    await assert.rejects(service.preview(project.id, prepared.packetID, { ...packet, revision: project.revision + 1 }), /provenance/);
    await assert.rejects(service.preview(project.id, prepared.packetID, { ...packet, fingerprint: "0".repeat(64) }), /provenance/);
    await assert.rejects(service.apply(project.id, prepared.packetID, packet, "0".repeat(64)), /differs/);
    const updated = await service.apply(project.id, prepared.packetID, packet, preview.digest);
    assert.equal(updated.revision, project.revision + 1);
    assert.equal(updated.requirements[0]!.statement, packet.changes[0]!.statement);
    for (const source of project.sources) assert.deepEqual(updated.sources.find(s => s.id === source.id), source);
    await assert.rejects(service.apply(project.id, prepared.packetID, packet, preview.digest), /stale/);
    assert.equal(counter.calls, 1);
  } finally { await service.close(); store.close(); }
}));

test("interrupted/future receipts fail safely without redispatch or rewriting history", async () => fixture(async directory => {
  const { store, project } = await explorationBrowserFixture(directory), counter = { calls: 0 }, root = join(directory, "experiments");
  const service = new BrowserSpecificationExploration(store, root, explorationBrowserAdapter(counter)), requestID = randomUUID();
  await mkdir(join(root, "browser-requests"), { recursive: true });
  const path = join(root, "browser-requests", `${requestID}.json`);
  try {
    await writeFile(path, JSON.stringify({ format: 1, projectID: project.id, requestID, revision: project.revision, status: "accepted" }));
    const prior = await readFile(path);
    const recovered = await service.start(project.id, { requestID, revision: project.revision, consent: true });
    assert.ok("interrupted" in recovered && recovered.interrupted);
    assert.deepEqual(await readFile(path), prior); assert.equal(counter.calls, 0);
    await writeFile(path, JSON.stringify({ format: 2 }));
    const future = await readFile(path);
    await assert.rejects(service.start(project.id, { requestID, revision: project.revision, consent: true }));
    assert.deepEqual(await readFile(path), future); assert.equal(counter.calls, 0);
  } finally { await service.close(); store.close(); }
}));

test("older standalone checkpoints continue in the browser without copying exports or rewriting paid work", async () => fixture(async directory => {
  const { store, project } = await explorationBrowserFixture(directory), counter = { calls: 0 }, root = join(directory, "experiments");
  const adapter = explorationBrowserAdapter(counter);
  const previous = await runSpecificationExploration({ project, currentRevision: () => project.revision,
    outputRoot: root, allowInference: true, signal: new AbortController().signal, scenarioPass: true, onProgress() {} }, adapter);
  const bytes = await readFile(join(previous.directory, "report.json"));
  const service = new BrowserSpecificationExploration(store, root, adapter), requestID = randomUUID();
  try {
    await service.start(project.id, { requestID, revision: project.revision, consent: true, previousReport: basename(previous.directory) });
    while (service.active(project.id)) await new Promise<void>(resolve => setImmediate(resolve));
    const status = await service.status(project.id, requestID);
    assert.equal(status.report!.status, "completed");
    const raw = JSON.parse(await readFile(join(root, status.reportID!, "report.json"), "utf8"));
    assert.equal(raw.export.reused, true); assert.equal(raw.export.writtenBytes, 0);
    assert.equal(raw.pass.reviewed.length, 4); assert.equal(counter.calls, 2);
    assert.deepEqual(await readFile(join(previous.directory, "report.json")), bytes);
    assert.equal(store.get(project.id).revision, project.revision);
  } finally { await service.close(); store.close(); }
}));

test("a project edit during browser inference retains a dated reply without advancing its checkpoint", async () => fixture(async directory => {
  const { store, project } = await explorationBrowserFixture(directory), counter = { calls: 0 }, root = join(directory, "experiments");
  const delegate = explorationBrowserAdapter(counter);
  const service = new BrowserSpecificationExploration(store, root, { async explore(input) {
    const result = await delegate.explore(input);
    store.note(project.id, project.revision, "A newer user decision");
    return result;
  } }), requestID = randomUUID();
  try {
    await service.start(project.id, { requestID, revision: project.revision, consent: true });
    while (service.active(project.id)) await new Promise<void>(resolve => setImmediate(resolve));
    const status = await service.status(project.id, requestID);
    assert.equal(status.report!.status, "stale"); assert.equal(status.report!.current, false);
    const raw = JSON.parse(await readFile(join(root, status.reportID!, "report.json"), "utf8"));
    assert.equal(raw.pass.reviewed.length, 0); assert.equal(raw.pass.assigned.length, 2);
    assert.ok((await readFile(join(root, status.reportID!, "response.txt"), "utf8")).includes("Bounded review fixture"));
    assert.equal(counter.calls, 1); assert.equal(store.get(project.id).revision, project.revision + 1);
  } finally { await service.close(); store.close(); }
}));

test("browser exploration API retains token/origin boundaries and explicit model consent", async () => fixture(async directory => {
  const { store, project } = await explorationBrowserFixture(directory), counter = { calls: 0 };
  const app = await startApp({ store, port: 0, adapter: { async analyze() { assert.fail("Ordinary discovery must not run"); } },
    explorationRoot: join(directory, "experiments"), explorationAdapter: explorationBrowserAdapter(counter) });
  const path = `${app.origin}/api/projects/${project.id}/specification-exploration`;
  const requestID = randomUUID(), payload = { operation: "start", input: { requestID, revision: project.revision, consent: true } };
  try {
    const invalidHeaders: Record<string, string>[] = [{}, { "X-Reqwizit-Token": app.token }, { "X-Reqwizit-Token": app.token, Origin: "https://hostile.example" }];
    for (const headers of invalidHeaders) {
      const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(payload) });
      assert.equal(response.status, 403);
    }
    const headers = { "X-Reqwizit-Token": app.token, Origin: app.origin, "Content-Type": "application/json" };
    assert.equal((await fetch(path, { method: "POST", headers, body: JSON.stringify({ ...payload, input: { ...payload.input, consent: false } }) })).status, 400);
    const response = await fetch(path, { method: "POST", headers, body: JSON.stringify(payload) });
    assert.equal(response.status, 202);
    const duplicate = await fetch(path, { method: "POST", headers, body: JSON.stringify(payload) }); assert.equal(duplicate.status, 202);
    assert.equal((await fetch(`${path}?reportID=..%2Fprojects.sqlite`, { headers })).status, 400);
  } finally { await app.close(); store.close(); }
  assert.ok(counter.calls <= 1);
}));

test("shutdown during request admission cannot dispatch a model after close", async () => fixture(async directory => {
  const { store, project } = await explorationBrowserFixture(directory), counter = { calls: 0 };
  const service = new BrowserSpecificationExploration(store, join(directory, "experiments"), explorationBrowserAdapter(counter));
  try {
    const starting = service.start(project.id, { requestID: randomUUID(), revision: project.revision, consent: true });
    await service.close();
    await assert.rejects(starting, /closing/); assert.equal(counter.calls, 0);
    assert.equal(service.active(project.id), false);
  } finally { await service.close(); store.close(); }
}));

test("legacy reports remain readable but cannot manufacture a new-format checkpoint", async () => fixture(async directory => {
  const { store, project } = await explorationBrowserFixture(directory), counter = { calls: 0 }, root = join(directory, "experiments");
  const service = new BrowserSpecificationExploration(store, root, explorationBrowserAdapter(counter));
  const reportID = "spec-exploration-legacy", path = join(root, reportID, "report.json");
  await mkdir(join(root, reportID), { recursive: true });
  await writeFile(path, JSON.stringify({ format: 2, kind: "reqwizit-specification-exploration", projectID: project.id,
    revision: project.revision, status: "completed", fingerprint: "a".repeat(64), proposals: { summary: "Legacy", questions: [], conflicts: [], limitations: [] } }));
  const prior = await readFile(path);
  try {
    const report = await service.report(project.id, reportID);
    assert.equal(report.format, 2); assert.equal(report.checkpointAvailable, false);
    const requestID = randomUUID();
    await service.start(project.id, { requestID, revision: project.revision, consent: true, previousReport: reportID });
    while (service.active(project.id)) await new Promise<void>(resolve => setImmediate(resolve));
    const status = await service.status(project.id, requestID);
    assert.equal(status.status, "failed"); assert.equal(counter.calls, 0);
    assert.deepEqual(await readFile(path), prior);
    await writeFile(path, JSON.stringify({ format: 4, kind: "reqwizit-specification-exploration", projectID: project.id,
      revision: project.revision, status: "completed" }));
    const future = await readFile(path);
    await assert.rejects(service.report(project.id, reportID)); assert.deepEqual(await readFile(path), future);
  } finally { await service.close(); store.close(); }
}));
