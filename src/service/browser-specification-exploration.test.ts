import assert from "node:assert/strict";
import { test, mock } from "node:test";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, basename } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { ProjectStore } from "../storage/store.js";
import { BrowserSpecificationExploration } from "./browser-specification-exploration.js";
import type { ExplorationAdapter } from "../runtime/specification-exploration.js";
import { startApp } from "../web/server.js";
import { runSpecificationExploration } from "./specification-exploration.js";
import { designCollectionReceiptSchema } from "../core/design-collection.js";
import { explorationPrompt } from "../runtime/specification-exploration.js";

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
export function designBrowserAdapter(counter: { calls: number }, mode: "question" | "empty" | "invalid-citation" = "question"): ExplorationAdapter {
  return { async explore(input) {
    counter.calls++;
    assert.ok(input.design, "Normal Design must use the whole-specification adapter, not ordinary analyze");
    const feature = input.opportunityFocus?.featureIDs[0] ?? input.pass!.assigned[0]!.featureID;
    const originalRequirements = input.workspace.documents.filter(d => d.path.startsWith("requirements/"));
    for (const d of input.workspace.documents.filter(d => d.recordID)) {
      await fetch(input.endpoint.url, { method: "POST", headers: { Authorization: `Bearer ${input.endpoint.token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: d.recordID, method: "tools/call", params: { name: "read", arguments: { recordID: d.recordID } } }) });
    }
    const grounding = originalRequirements.find(d => d.navigation?.featureID === feature)
      ?? input.workspace.documents.find(d => d.navigation?.kind === "sources" && d.navigation.status === "initial")!;
    const evidenceIDs = mode === "invalid-citation" ? [feature] : [grounding.recordID!];
    const questions = mode === "empty" ? [] : [{ text: "What should happen to a reconnecting customer's unfinished order?",
      whyItMatters: "This determines the visible recovery behavior.", evidenceIDs,
      priorDecisionCheck: "The earlier rules preserve gains but do not select this concrete unfinished-order outcome.",
      options: [{ label: "Restore the order", consequence: "The customer continues the saved order." },
        { label: "Ask before restoring", consequence: "The customer chooses whether to resume." }] }];
    const allIDs = input.workspace.documents.flatMap(d => d.recordID ? [d.recordID] : []);
    return { text: JSON.stringify({ summary: "Whole-specification Design fixture", questions, conflicts: [], limitations: ["Not semantic verification."],
      ...(input.design.format >= 2 ? { opportunityReviews: [{
        featureID: feature, topic: `Unfinished order behavior ${counter.calls}`, outcome: questions.length ? "finding" : "no-finding",
        intendedExperience: "A customer resumes purchasing without losing saved gains.",
        decisionGap: "Whether to restore an unfinished order automatically.", whyItMatters: "Changes the customer's next action.",
        priorDecisionCheck: "Compared original order decisions, including the human source.", evidenceIDs: allIDs,
        questionIndexes: questions.length ? [0] : [], conflictIndexes: [], knownFindingKeys: [],
      }] } : {
      scenarioReviews: input.pass!.assigned.map((pair, index) => ({ ...pair, outcome: questions.length && index === 0 ? "finding" : "no-finding",
        explanation: "Compared original order recovery decisions.", evidenceIDs: allIDs,
        questionIndexes: questions.length && index === 0 ? [0] : [], conflictIndexes: [], knownFindingKeys: [] })),
      }),
    }), usage: [], assistantSteps: 1 };
  } };
}
async function fixture(fn: (directory: string) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), "reqwizit-browser-spec-"));
  try { await fn(directory); } finally { await rm(directory, { recursive: true, force: true }); }
}

test("Progress projects old Design receipts without reading reports, scanning history or repeating calls", async () => fixture(async directory => {
  const { store, project } = await explorationBrowserFixture(directory), root = join(directory, "experiments");
  const requestID = randomUUID();
  await mkdir(join(root, "design-heads"), { recursive: true });
  await mkdir(join(root, "browser-requests"), { recursive: true });
  await writeFile(join(root, "design-heads", `${project.id}.json`), JSON.stringify({ format: 1, projectID: project.id, requestID }));
  const path = join(root, "browser-requests", `${requestID}.json`);
  const oldReceipt = { format: 2, projectID: project.id, requestID, revision: project.revision, status: "finished",
    design: { format: 2, maxQuestions: 5 }, reportID: "spec-exploration-missing-original",
    publication: { revision: project.revision + 1, questionIDs: ["q1", "q2"], alreadyPublished: false } };
  const wire = JSON.stringify(oldReceipt);
  await writeFile(path, wire);
  let reads = 0;
  const service = new BrowserSpecificationExploration(store, root, { async explore() { assert.fail("Progress cannot invoke a model"); } },
    async path => { reads++; return JSON.parse(await readFile(path, "utf8")); });
  try {
    const before = JSON.stringify(store.get(project.id));
    for (let visit = 0; visit < 10; visit++) {
      const summary = await service.designProgress(project.id);
      assert.equal(summary!.publishedQuestions, 2); assert.equal(summary!.active, false);
      assert.equal(summary!.collection, undefined, "Missing historical target/round provenance is not invented");
      assert.equal(JSON.stringify(summary).includes("missing-original"), false, "Summary contains no report archive");
    }
    assert.equal(reads, 10, "One small receipt per idle read; no report bodies or directory scans");
    assert.equal(await readFile(path, "utf8"), wire);
    assert.equal(JSON.stringify(store.get(project.id)), before);
    await writeFile(path, JSON.stringify({ ...oldReceipt, status: "accepted", publication: undefined }));
    const interrupted = await new BrowserSpecificationExploration(store, root).designProgress(project.id);
    assert.equal(interrupted!.status, "interrupted");
    assert.equal(interrupted!.publishedQuestions, null);
    await writeFile(path, JSON.stringify({ ...oldReceipt, projectID: randomUUID() }));
    await assert.rejects(() => service.designProgress(project.id), /does not match/);
    const futureWire = JSON.stringify({ ...oldReceipt, format: 99 });
    await writeFile(path, futureWire);
    await assert.rejects(() => service.designProgress(project.id));
    assert.equal(await readFile(path, "utf8"), futureWire, "Unsupported future work is never overwritten");
  } finally { await service.close(); store.close(); }
}));

function collectingAdapter(counter: { calls: number }, emptyFirst = false): ExplorationAdapter {
  return { async explore(input) {
    const isEmpty = emptyFirst && counter.calls === 0;
    const result = await designBrowserAdapter(counter, isEmpty ? "empty" : "question").explore(input);
    const response = JSON.parse(result.text);
    for (const question of response.questions) question.text = `Which customer-visible behavior should apply to distinct order activity ${counter.calls}?`;
    return { ...result, text: JSON.stringify(response) };
  } };
}

test("new target collection passes consecutive empty reviews to reach ten questions with one publication and no-call recovery", async () => fixture(async directory => {
  const { store, project } = await explorationBrowserFixture(directory), counter = { calls: 0 }, root = join(directory, "experiments");
  const delegate = collectingAdapter(counter), workspaces: unknown[] = [];
  const service = new BrowserSpecificationExploration(store, root, { async explore(input) {
    workspaces.push(input.workspace);
    assert.equal(store.projectRevision(project.id), project.revision);
    // Reproduce the captured three-empty stop, both before and between yields.
    const reply = await (counter.calls < 4 || counter.calls >= 7 && counter.calls < 11
      ? designBrowserAdapter(counter, "empty").explore(input) : delegate.explore(input));
    const response = JSON.parse(reply.text);
    // Captured paid runs fully read their owner but omitted its redundant citation.
    for (const review of response.opportunityReviews) review.evidenceIDs = review.evidenceIDs.filter((id: string) => id !== review.featureID);
    return { ...reply, text: JSON.stringify(response) };
  } });
  try {
    const requestID = randomUUID();
    await service.startDesign(project.id, { requestID, revision: project.revision, consent: true,
      questionTarget: 10, collectionPolicy: "target-collection-v2" });
    while (service.active(project.id)) await new Promise<void>(resolve => setImmediate(resolve));
    const result = await service.status(project.id, requestID);
    assert.ok("collection" in result);
    assert.equal(result.collection.stopReason, "target-reached");
    assert.equal(result.collection.limits.maxEmptyRounds, undefined);
    assert.equal(counter.calls, 18);
    assert.equal(result.publication?.questionIDs.length, 10);
    assert.equal(store.projectRevision(project.id), project.revision + 1);
    assert.ok(workspaces.every(workspace => workspace === workspaces[0]));
    const before = store.get(project.id);
    const reopened = new BrowserSpecificationExploration(store, root, { async explore() { assert.fail("No inference on recovery"); } });
    const recovered = await reopened.publishSavedDesign(project.id, requestID);
    assert.ok("publication" in recovered && recovered.publication?.alreadyPublished);
    assert.deepEqual(store.get(project.id), before);
    assert.equal(counter.calls, 18);
  } finally { await service.close(); store.close(); }
}));

test("Quick publishes a partial result after one review and preserves its grant across restart", async () => fixture(async directory => {
  const { store, project } = await explorationBrowserFixture(directory), counter = { calls: 0 };
  const root = join(directory, "experiments");
  const service = new BrowserSpecificationExploration(store, root, collectingAdapter(counter));
  const reopened = new BrowserSpecificationExploration(store, root, { async explore() { assert.fail("No inference on recovery"); } });
  try {
    const requestID = randomUUID();
    await service.startDesign(project.id, { requestID, revision: project.revision, consent: true,
      questionTarget: 5, collectionPolicy: "single-review" });
    while (service.active(project.id)) await new Promise<void>(resolve => setImmediate(resolve));
    await service.close();
    const result = await reopened.status(project.id, requestID);
    assert.ok("collection" in result);
    assert.equal(result.collection.limits.maxRounds, 1);
    assert.equal(result.collection.rounds.length, 1);
    assert.equal(result.publication?.questionIDs.length, 1);
    const before = store.get(project.id);
    await reopened.publishSavedDesign(project.id, requestID);
    assert.deepEqual(store.get(project.id), before);
    assert.equal(counter.calls, 1);
  } finally { await service.close(); await reopened.close(); store.close(); }
}));

test("new target collection stays bounded at fifty entirely empty reviews without writing a revision", async () => fixture(async directory => {
  const { store, project } = await explorationBrowserFixture(directory), counter = { calls: 0 };
  const service = new BrowserSpecificationExploration(store, join(directory, "experiments"), designBrowserAdapter(counter, "empty"));
  try {
    const requestID = randomUUID();
    await service.startDesign(project.id, { requestID, revision: project.revision, consent: true,
      questionTarget: 10, collectionPolicy: "target-collection-v2" });
    while (service.active(project.id)) await new Promise<void>(resolve => setImmediate(resolve));
    const result = await service.status(project.id, requestID);
    assert.ok("collection" in result);
    assert.equal(result.collection.stopReason, "round-limit");
    assert.equal(counter.calls, 50);
    assert.equal(result.collection.rounds.length, 50);
    assert.equal(result.publication?.questionIDs.length, 0);
    assert.equal(store.projectRevision(project.id), project.revision);
  } finally { await service.close(); store.close(); }
}));

test("target collection continues past an empty review and partial yields, reuses preparation, and publishes once at the exact target", async () => fixture(async directory => {
  const { store, project } = await explorationBrowserFixture(directory), counter = { calls: 0 }, root = join(directory, "experiments");
  const delegate = collectingAdapter(counter, true), workspaces: unknown[] = [], priorCounts: number[] = [];
  const service = new BrowserSpecificationExploration(store, root, { async explore(input) {
    workspaces.push(input.workspace); priorCounts.push(input.priorQuestions?.length ?? 0);
    assert.equal(store.projectRevision(project.id), project.revision, "Never save growing project history per partial yield");
    if (input.priorQuestions?.length) assert.ok(explorationPrompt(input.workspace, input.pass, undefined,
      input.design, input.opportunityFocus, input.priorQuestions).includes(input.priorQuestions[0]!));
    return delegate.explore(input);
  } });
  try {
    const requestID = randomUUID();
    await service.startDesign(project.id, { requestID, revision: project.revision, consent: true, questionTarget: 3, collectionPolicy: "target-collection-v1" });
    while (service.active(project.id)) await new Promise<void>(resolve => setImmediate(resolve));
    const result = await service.status(project.id, requestID);
    assert.equal(result.format, 3); assert.ok("collection" in result);
    assert.equal(result.collection.stopReason, "target-reached"); assert.equal(result.publication?.questionIDs.length, 3);
    assert.equal(counter.calls, 4); assert.deepEqual(priorCounts, [0, 0, 1, 2]);
    assert.ok(workspaces.every(workspace => workspace === workspaces[0]), "Exactly one frozen projection shared by all batches");
    assert.equal(store.projectRevision(project.id), project.revision + 1); assert.equal(store.get(project.id).questions.length, 3);
    const reports = await Promise.all(result.collection.rounds.map(async round =>
      JSON.parse(await readFile(join(root, round.reportID, "report.json"), "utf8"))));
    assert.equal(reports[0].export.reused, false);
    assert.ok(reports.slice(1).every(report => report.export.writtenBytes === 0 && report.preparation.reusedVerifiedArtifact));
    assert.equal(new Set(reports.map(report => report.fingerprint)).size, 1);
    const before = store.get(project.id);
    const reopened = new BrowserSpecificationExploration(store, root, { async explore() { assert.fail("Recovery must never dispatch"); } });
    const path = join(root, "browser-requests", `${requestID}.json`), receipt = JSON.parse(await readFile(path, "utf8"));
    delete receipt.publication; receipt.status = "accepted"; await writeFile(path, JSON.stringify(receipt));
    const recovered = await reopened.publishSavedDesign(project.id, requestID);
    assert.ok("publication" in recovered && recovered.publication?.alreadyPublished);
    assert.deepEqual(store.get(project.id), before); assert.equal(counter.calls, 4);
    await reopened.startDesign(project.id, { requestID, revision: project.revision, consent: true, questionTarget: 3, collectionPolicy: "target-collection-v1" });
    assert.equal(counter.calls, 4);
  } finally { await service.close(); store.close(); }
}));

test("Stop during a later collection batch retains earlier valid questions without repeating or publishing the cancelled reply", async () => fixture(async directory => {
  const { store, project } = await explorationBrowserFixture(directory), counter = { calls: 0 };
  const delegate = collectingAdapter(counter);
  let entered!: () => void;
  const second = new Promise<void>(resolve => { entered = resolve; });
  const service = new BrowserSpecificationExploration(store, join(directory, "experiments"), { async explore(input) {
    if (counter.calls === 1) {
      counter.calls++; entered();
      await new Promise<void>((_, reject) => {
        if (input.signal.aborted) reject(new Error("Stopped"));
        else input.signal.addEventListener("abort", () => reject(new Error("Stopped")), { once: true });
      });
    }
    return delegate.explore(input);
  } });
  try {
    const requestID = randomUUID();
    await service.startDesign(project.id, { requestID, revision: project.revision, consent: true, questionTarget: 5, collectionPolicy: "target-collection-v2" });
    await second;
    assert.equal(store.projectRevision(project.id), project.revision);
    assert.match((await service.status(project.id, requestID)).progress!, /1 of 5/);
    service.stop(project.id);
    while (service.active(project.id)) await new Promise<void>(resolve => setImmediate(resolve));
    const status = await service.status(project.id, requestID);
    assert.ok("collection" in status);
    assert.equal(status.collection.stopReason, "cancelled");
    assert.equal(status.publication?.questionIDs.length, 1); assert.equal(store.get(project.id).questions.length, 1);
    assert.equal(counter.calls, 2);
  } finally { await service.close(); store.close(); }
}));

for (const collectionPolicy of ["target-collection-v1", "target-collection-v2"] as const)
for (const failure of ["malformed", "duplicate", "stale"] as const)
  test(`a later ${failure} batch stops ${collectionPolicy} without replay, preserving paid reports and only compatible completed cards`, async () => fixture(async directory => {
    const { store, project } = await explorationBrowserFixture(directory), counter = { calls: 0 }, root = join(directory, "experiments");
    const delegate = collectingAdapter(counter);
    const service = new BrowserSpecificationExploration(store, root, { async explore(input) {
      const result = await delegate.explore(input);
      if (counter.calls === 2) {
        if (failure === "stale") store.note(project.id, project.revision, "New actual human direction");
        if (failure === "malformed") return { ...result, text: "invalid paid JSON" };
        if (failure === "duplicate") {
          const response = JSON.parse(result.text); response.questions[0].text = input.priorQuestions![0];
          return { ...result, text: JSON.stringify(response) };
        }
      }
      return result;
    } });
    try {
      const requestID = randomUUID();
      await service.startDesign(project.id, { requestID, revision: project.revision, consent: true, questionTarget: 5, collectionPolicy });
      while (service.active(project.id)) await new Promise<void>(resolve => setImmediate(resolve));
      const status = await service.status(project.id, requestID);
      assert.ok("collection" in status);
      assert.equal(counter.calls, 2); assert.equal(status.collection.rounds.length, 2);
      assert.equal(status.collection.stopReason, failure === "stale" ? "stale" : "failed");
      assert.equal(store.get(project.id).questions.length, failure === "stale" ? 0 : 1);
      for (const round of status.collection.rounds) assert.ok((await readFile(join(root, round.reportID, "response.txt"), "utf8")).length > 0);
    } finally { await service.close(); store.close(); }
  }));

test("collection receipts reject future/altered grants without rewriting original paid work", () => {
  const base = { format: 3, projectID: "project", requestID: randomUUID(), revision: 1, status: "accepted",
    design: { format: 3, maxQuestions: 5 }, collection: { format: 1, questionTarget: 5, pendingAtStart: 0, startedAt: new Date().toISOString(),
      found: 0, rounds: [], limits: { maxRounds: 50, maxEmptyRounds: 3, durationMs: 900000 } } };
  assert.ok(designCollectionReceiptSchema.parse(base));
  for (const value of [{ ...base, format: 4 }, { ...base, design: { format: 4, maxQuestions: 5 } },
    { ...base, collection: { ...base.collection, format: 2 } },
    { ...base, collection: { ...base.collection, limits: { ...base.collection.limits, maxRounds: 500 } } }])
    assert.throws(() => designCollectionReceiptSchema.parse(value));
});

test("collection counts existing scoped pending cards, reduces its final batch, and atomically publishes more than five cards", async () => fixture(async directory => {
  const { store, project } = await explorationBrowserFixture(directory), counter = { calls: 0 }, root = join(directory, "experiments");
  const old = new BrowserSpecificationExploration(store, root, designBrowserAdapter(counter));
  await old.startDesign(project.id, { requestID: randomUUID(), revision: project.revision, consent: true, questionTarget: 1 });
  while (old.active(project.id)) await new Promise<void>(resolve => setImmediate(resolve));
  const base = store.get(project.id), limits: number[] = [], delegate = collectingAdapter(counter);
  const service = new BrowserSpecificationExploration(store, root, { async explore(input) {
    limits.push(input.design!.maxQuestions);
    const result = await delegate.explore(input), response = JSON.parse(result.text);
    response.questions = Array.from({ length: input.design!.maxQuestions }, (_, i) =>
      ({ ...response.questions[0], text: `Distinct activity ${counter.calls}, independent choice ${i}: which visible outcome is intended?` }));
    response.opportunityReviews[0].questionIndexes = response.questions.map((_: unknown, i: number) => i);
    return { ...result, text: JSON.stringify(response) };
  } });
  try {
    const requestID = randomUUID();
    await service.startDesign(project.id, { requestID, revision: base.revision, consent: true, questionTarget: 7, collectionPolicy: "target-collection-v1" });
    while (service.active(project.id)) await new Promise<void>(resolve => setImmediate(resolve));
    const status = await service.status(project.id, requestID);
    assert.ok("collection" in status);
    assert.equal(status.collection.stopReason, "target-reached"); assert.equal(status.collection.pendingAtStart, 1);
    assert.deepEqual(limits, [5, 1]); assert.equal(status.publication?.questionIDs.length, 6);
    assert.equal(store.get(project.id).questions.length, 7); assert.equal(store.projectRevision(project.id), base.revision + 1);
  } finally { await old.close(); await service.close(); store.close(); }
}));

test("older caller consent still authorizes only one review even when its desired target is not met", async () => fixture(async directory => {
  const { store, project } = await explorationBrowserFixture(directory), counter = { calls: 0 };
  const service = new BrowserSpecificationExploration(store, join(directory, "experiments"), designBrowserAdapter(counter, "empty"));
  try {
    const requestID = randomUUID();
    await service.startDesign(project.id, { requestID, revision: project.revision, consent: true, questionTarget: 10 });
    while (service.active(project.id)) await new Promise<void>(resolve => setImmediate(resolve));
    const status = await service.status(project.id, requestID);
    assert.equal(status.format, 2); assert.equal(counter.calls, 1); assert.ok(!("collection" in status));
    await assert.rejects(service.startDesign(project.id, { requestID: randomUUID(), revision: project.revision,
      consent: true, questionTarget: 10, collectionPolicy: "future-policy" }));
    assert.equal(counter.calls, 1);
  } finally { await service.close(); store.close(); }
}));

test("the collection deadline stops before dispatch without manufacturing an empty successful review", async () => fixture(async directory => {
  const { store, project } = await explorationBrowserFixture(directory), counter = { calls: 0 };
  const service = new BrowserSpecificationExploration(store, join(directory, "experiments"), designBrowserAdapter(counter));
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  const clock = mock.method(AbortSignal, "timeout", (ms: number) => ms === 900000
    ? AbortSignal.abort(new Error("Collection deadline reached")) : timeout(ms));
  try {
    const requestID = randomUUID();
    await service.startDesign(project.id, { requestID, revision: project.revision, consent: true, questionTarget: 5, collectionPolicy: "target-collection-v1" });
    while (service.active(project.id)) await new Promise<void>(resolve => setImmediate(resolve));
    const status = await service.status(project.id, requestID);
    assert.ok("collection" in status);
    assert.equal(status.collection.stopReason, "time-limit"); assert.equal(status.collection.rounds.length, 0);
    assert.equal(counter.calls, 0); assert.equal(store.projectRevision(project.id), project.revision);
  } finally { clock.mock.restore(); await service.close(); store.close(); }
}));

test("a sparse-yield collection stops at its 50-review ceiling, retaining every reserved paid result", async () => fixture(async directory => {
  const { store, project } = await explorationBrowserFixture(directory), counter = { calls: 0 };
  const service = new BrowserSpecificationExploration(store, join(directory, "experiments"), { async explore(input) {
    const mode = counter.calls % 2 === 1 ? "empty" : "question";
    const result = await designBrowserAdapter(counter, mode).explore(input), response = JSON.parse(result.text);
    for (const question of response.questions) question.text = `Independent sparse-yield activity ${counter.calls}: which customer outcome is intended?`;
    return { ...result, text: JSON.stringify(response) };
  } });
  try {
    const requestID = randomUUID();
    await service.startDesign(project.id, { requestID, revision: project.revision, consent: true, questionTarget: 50, collectionPolicy: "target-collection-v1" });
    while (service.active(project.id)) await new Promise<void>(resolve => setImmediate(resolve));
    const status = await service.status(project.id, requestID);
    assert.ok("collection" in status);
    assert.equal(status.collection.stopReason, "round-limit"); assert.equal(counter.calls, 50);
    assert.equal(status.collection.rounds.length, 50); assert.equal(status.publication?.questionIDs.length, 25);
    assert.equal(store.get(project.id).questions.length, 25); assert.equal(store.projectRevision(project.id), project.revision + 1);
  } finally { await service.close(); store.close(); }
}));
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

test("progress-insights API is authenticated, revision-bound and read-only even across repeated reads", async () => fixture(async directory => {
  const { store, project } = await explorationBrowserFixture(directory);
  const app = await startApp({ store, port: 0, explorationRoot: join(directory, "experiments"),
    explorationAdapter: { async explore() { assert.fail("Progress cannot explore"); } },
    adapter: { async analyze() { assert.fail("Progress cannot assess"); } } });
  const path = `${app.origin}/api/projects/${project.id}/progress-insights`;
  const headers = { "X-Reqwizit-Token": app.token, Origin: app.origin };
  try {
    const before = JSON.stringify(store.get(project.id)), history = store.history(project.id);
    assert.equal((await fetch(`${path}?revision=${project.revision}`)).status, 403);
    assert.equal((await fetch(`${path}?revision=${project.revision}`, { headers: { ...headers, Origin: "https://hostile.example" } })).status, 403);
    assert.equal((await fetch(`${path}?revision=${project.revision + 1}`, { headers })).status, 409);
    assert.equal((await fetch(`${path}?revision=0`, { headers })).status, 400);
    assert.equal((await fetch(`${path}?revision=${project.revision}&extra=true`, { headers })).status, 400);
    assert.equal((await fetch(path, { method: "POST", headers })).status, 405);
    for (let i = 0; i < 5; i++) {
      const response = await fetch(`${path}?revision=${project.revision}`, { headers });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { projectID: project.id, revision: project.revision, baselineRevision: null,
        status: "no-assessment", changes: null, design: null });
    }
    assert.equal(JSON.stringify(store.get(project.id)), before);
    assert.deepEqual(store.history(project.id), history);
  } finally { await app.close(); store.close(); }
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

test("normal Design publishes only answerable question cards and preserves requirements, human originals and old jobs", async () => fixture(async directory => {
  const { store, project } = await explorationBrowserFixture(directory), counter = { calls: 0 }, root = join(directory, "experiments");
  const originalJobs = store.jobs(project.id);
  const service = new BrowserSpecificationExploration(store, root, designBrowserAdapter(counter)), requestID = randomUUID();
  try {
    await service.startDesign(project.id, { requestID, revision: project.revision, consent: true, questionTarget: 1, collectionPolicy: "target-collection-v1" });
    while (service.active(project.id)) await new Promise<void>(resolve => setImmediate(resolve));
    const status = await service.status(project.id, requestID);
    assert.equal(status.report!.status, "completed");
    assert.equal(status.format, 3); assert.ok("publication" in status && status.publication);
    const updated = store.get(project.id);
    assert.equal(updated.revision, project.revision + 1); assert.equal(updated.questions.length, 1);
    assert.equal(updated.questions[0]!.status, "pending");
    assert.equal(updated.questions[0]!.epicID, (status.report!.opportunityReviews as { featureID: string }[])[0]!.featureID);
    assert.equal(updated.questions[0]!.options.length, 2);
    assert.deepEqual(updated.requirements, project.requirements); assert.deepEqual(updated.sources, project.sources);
    assert.deepEqual(store.jobs(project.id), originalJobs);
    const bytes = await readFile(join(root, status.reportID!, "report.json"));
    const reopened = new BrowserSpecificationExploration(store, root, designBrowserAdapter(counter));
    await reopened.startDesign(project.id, { requestID, revision: project.revision, consent: true, questionTarget: 1 });
    await reopened.publishSavedDesign(project.id, requestID);
    assert.equal(store.get(project.id).revision, updated.revision); assert.equal(counter.calls, 1);
    const answered = store.answer(project.id, updated.revision, updated.questions[0]!.id, { kind: "answer", text: "Restore the order" });
    assert.equal(answered.questions[0]!.status, "answered");
    assert.equal(answered.sources.at(-1)!.questionID, updated.questions[0]!.id);
    await reopened.publishSavedDesign(project.id, requestID);
    assert.deepEqual(store.get(project.id), answered, "Recovery must not overwrite later human answers or add another revision");
    assert.deepEqual(await readFile(join(root, status.reportID!, "report.json")), bytes);
  } finally { await service.close(); store.close(); }
}));

test("empty Design discovery stops after three new-area reviews and remembers progress across explicit clicks", async () => fixture(async directory => {
  const { store, project } = await explorationBrowserFixture(directory), counter = { calls: 0 }, root = join(directory, "experiments");
  const service = new BrowserSpecificationExploration(store, root, designBrowserAdapter(counter, "empty"));
  try {
    for (let i = 0; i < 5; i++) {
      const requestID = randomUUID();
      await service.startDesign(project.id, { requestID, revision: project.revision, consent: true, questionTarget: 5, collectionPolicy: "target-collection-v1" });
      while (service.active(project.id)) await new Promise<void>(resolve => setImmediate(resolve));
      const status = await service.status(project.id, requestID);
      assert.equal(counter.calls, (i + 1) * 3, "A finite three-empty-review safety stop, never an unlimited loop");
      assert.equal(status.report!.status, "completed", JSON.stringify(status));
      const raw = JSON.parse(await readFile(join(root, status.reportID!, "report.json"), "utf8"));
      assert.equal(raw.pass.reviewed.length, 0, "Concrete topics do not earn broad category credit");
      assert.equal(raw.pass.opportunities.reviews.length, (i + 1) * 3);
      assert.equal(raw.export.reused, true);
      assert.equal(raw.preparation.reusedVerifiedArtifact, true);
      assert.equal(store.get(project.id).revision, project.revision);
    }
  } finally { await service.close(); store.close(); }
}));

test("invalid Design question citations preserve the raw paid reply without question publication or scenario credit", async () => fixture(async directory => {
  const { store, project } = await explorationBrowserFixture(directory), counter = { calls: 0 }, root = join(directory, "experiments");
  const service = new BrowserSpecificationExploration(store, root, designBrowserAdapter(counter, "invalid-citation")), requestID = randomUUID();
  try {
    await service.startDesign(project.id, { requestID, revision: project.revision, consent: true, questionTarget: 5 });
    while (service.active(project.id)) await new Promise<void>(resolve => setImmediate(resolve));
    const status = await service.status(project.id, requestID);
    assert.equal(status.report!.status, "failed");
    const raw = JSON.parse(await readFile(join(root, status.reportID!, "report.json"), "utf8"));
    assert.equal(raw.pass.reviewed.length, 0);
    assert.equal(store.get(project.id).questions.length, 0); assert.equal(counter.calls, 1);
    assert.ok((await readFile(join(root, status.reportID!, "response.txt"), "utf8")).includes("unfinished order"));
  } finally { await service.close(); store.close(); }
}));

test("Design question publication acknowledges an already-committed report after an interrupted receipt, without replaying inference", async () => fixture(async directory => {
  const { store, project } = await explorationBrowserFixture(directory), counter = { calls: 0 }, root = join(directory, "experiments");
  const service = new BrowserSpecificationExploration(store, root, designBrowserAdapter(counter)), requestID = randomUUID();
  try {
    await service.startDesign(project.id, { requestID, revision: project.revision, consent: true, questionTarget: 1 });
    while (service.active(project.id)) await new Promise<void>(resolve => setImmediate(resolve));
    const path = join(root, "browser-requests", `${requestID}.json`), receipt = JSON.parse(await readFile(path, "utf8"));
    delete receipt.publication; receipt.status = "accepted"; await writeFile(path, JSON.stringify(receipt));
    const before = store.get(project.id);
    const reopened = new BrowserSpecificationExploration(store, root, designBrowserAdapter(counter));
    const interrupted = await reopened.latestDesign(project.id);
    assert.equal(interrupted!.interrupted, true); assert.equal(counter.calls, 1);
    const recovered = await reopened.publishSavedDesign(project.id, requestID);
    assert.ok("publication" in recovered && recovered.publication?.alreadyPublished);
    assert.deepEqual(store.get(project.id), before); assert.equal(counter.calls, 1);
  } finally { await service.close(); store.close(); }
}));

test("Design honors the selected feature and rejects unknown scope before inference", async () => fixture(async directory => {
  const f = await explorationBrowserFixture(directory), store = f.store, counter = { calls: 0 };
  const project = store.organize(f.project.id, f.project.revision, [
    { type: "upsert", epicID: "orders", title: "Orders", purpose: "Order recovery", dependencies: [] },
    ...f.project.requirements.map(r => ({ type: "move" as const, recordID: r.id, epicID: "orders" })),
  ]);
  const root = join(directory, "experiments"), service = new BrowserSpecificationExploration(store, root, designBrowserAdapter(counter));
  try {
    await assert.rejects(service.startDesign(project.id, { requestID: randomUUID(), revision: project.revision, consent: true, questionTarget: 5, focusEpicID: "missing" }), /active feature/);
    assert.equal(counter.calls, 0);
    const requestID = randomUUID();
    await service.startDesign(project.id, { requestID, revision: project.revision, consent: true, questionTarget: 1, focusEpicID: "orders" });
    while (service.active(project.id)) await new Promise<void>(resolve => setImmediate(resolve));
    const status = await service.status(project.id, requestID);
    assert.equal(status.report!.status, "completed");
    assert.equal(store.get(project.id).questions[0]!.epicID, "orders");
    await assert.rejects(service.startDesign(project.id, { requestID: randomUUID(), revision: store.projectRevision(project.id), consent: true, questionTarget: 1, focusEpicID: "orders" }), /already reached/);
    assert.equal(counter.calls, 1);
  } finally { await service.close(); store.close(); }
}));

test("new human input during Design discovery retains the reply but publishes no stale question", async () => fixture(async directory => {
  const { store, project } = await explorationBrowserFixture(directory), counter = { calls: 0 };
  const adapter = designBrowserAdapter(counter), service = new BrowserSpecificationExploration(store, join(directory, "experiments"), {
    async explore(input) { const result = await adapter.explore(input); store.note(project.id, project.revision, "A new product decision"); return result; },
  });
  try {
    const requestID = randomUUID();
    await service.startDesign(project.id, { requestID, revision: project.revision, consent: true, questionTarget: 5 });
    while (service.active(project.id)) await new Promise<void>(resolve => setImmediate(resolve));
    const status = await service.status(project.id, requestID);
    assert.equal(status.report!.status, "stale"); assert.equal(store.get(project.id).questions.length, 0);
    await assert.rejects(service.publishSavedDesign(project.id, requestID));
    assert.equal(counter.calls, 1); assert.equal(store.get(project.id).sources.at(-1)!.text, "A new product decision");
  } finally { await service.close(); store.close(); }
}));

test("Design can adopt an old completed review checkpoint explicitly without repeating its paid scenarios", async () => fixture(async directory => {
  const { store, project } = await explorationBrowserFixture(directory), counter = { calls: 0 }, root = join(directory, "experiments");
  const prior = await runSpecificationExploration({ project, currentRevision: () => project.revision, outputRoot: root,
    allowInference: true, signal: new AbortController().signal, scenarioPass: true, onProgress() {} }, explorationBrowserAdapter(counter));
  const bytes = await readFile(join(prior.directory, "report.json"));
  const service = new BrowserSpecificationExploration(store, root, designBrowserAdapter(counter, "empty"));
  try {
    const requestID = randomUUID();
    await service.startDesign(project.id, { requestID, revision: project.revision, consent: true, questionTarget: 5, previousReport: basename(prior.directory), collectionPolicy: "target-collection-v1" });
    while (service.active(project.id)) await new Promise<void>(resolve => setImmediate(resolve));
    const status = await service.status(project.id, requestID);
    assert.equal(status.report!.status, "completed"); assert.equal(counter.calls, 4);
    const next = JSON.parse(await readFile(join(root, status.reportID!, "report.json"), "utf8"));
    assert.equal(next.pass.reviewed.length, 2, "Legacy paid categories are preserved, not reset or expanded");
    assert.equal(next.pass.opportunities.reviews.length, 5, "Two exact old explanations plus three new concrete topics");
    assert.equal(next.export.writtenBytes, 0);
    assert.deepEqual(await readFile(join(prior.directory, "report.json")), bytes);
    await assert.rejects(service.startDesign(project.id, { requestID: randomUUID(), revision: project.revision, consent: true, questionTarget: 5, previousReport: basename(prior.directory) }), /discarding paid progress/);
    assert.equal(counter.calls, 4);
  } finally { await service.close(); store.close(); }
}));

test("Design request API requires the real local session and explicit consent before automatically creating cards", async () => fixture(async directory => {
  const { store, project } = await explorationBrowserFixture(directory), counter = { calls: 0 };
  const app = await startApp({ store, port: 0, explorationRoot: join(directory, "experiments"), explorationAdapter: designBrowserAdapter(counter),
    adapter: { async analyze() { assert.fail("Design must not dispatch the old analyzer"); } } });
  const path = `${app.origin}/api/projects/${project.id}/design-discovery`;
   const requestID = randomUUID(), input = { requestID, revision: project.revision, consent: true, questionTarget: 1, collectionPolicy: "target-collection-v1" };
  const headers = { Origin: app.origin, "Content-Type": "application/json", "X-Reqwizit-Token": app.token };
  try {
    assert.equal((await fetch(path, { method: "POST", headers: { ...headers, Origin: "https://hostile.example" }, body: JSON.stringify({ operation: "start", input }) })).status, 403);
    assert.equal((await fetch(path, { method: "POST", headers, body: JSON.stringify({ operation: "start", input: { ...input, consent: false } }) })).status, 400);
    assert.equal(counter.calls, 0);
    assert.equal((await fetch(path, { method: "POST", headers, body: JSON.stringify({ operation: "start", input }) })).status, 202);
    let status: { active: boolean; publication?: { questionIDs: string[] } };
    do { status = await (await fetch(`${path}?requestID=${requestID}`, { headers })).json() as typeof status; } while (status.active);
    assert.equal(status.publication?.questionIDs.length, 1, JSON.stringify(status)); assert.equal(counter.calls, 1);
    assert.equal((await fetch(path, { method: "POST", headers, body: JSON.stringify({ operation: "start", input }) })).status, 202);
    assert.equal(counter.calls, 1); assert.equal(store.get(project.id).questions.length, 1);
  } finally { await app.close(); store.close(); }
}));

test("a final receipt replacement during a status read is not misreported as interruption or stopped polling", async () => fixture(async directory => {
  const { store, project } = await explorationBrowserFixture(directory), requestID = randomUUID();
  let reads = 0;
  const service = new BrowserSpecificationExploration(store, join(directory, "experiments"), undefined, async () => ({
    format: 1, projectID: project.id, requestID, revision: project.revision,
    status: ++reads === 1 ? "accepted" : "finished",
  }));
  try {
    const status = await service.status(project.id, requestID);
    assert.equal(status.status, "finished"); assert.equal(status.interrupted, false);
    assert.equal(reads, 2, "Only one bounded local reread, not a retry/poll loop");
  } finally { await service.close(); store.close(); }
}));

test("active Design status reads do not reopen growing reports or contend with atomic receipt writes", async () => fixture(async directory => {
  const { store, project } = await explorationBrowserFixture(directory), requestID = randomUUID();
  let entered!: () => void, receiptReads = 0;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const service = new BrowserSpecificationExploration(store, join(directory, "experiments"), {
    async explore(input) {
      entered();
      await new Promise<void>((_, reject) => {
        if (input.signal.aborted) reject(new Error("Cancelled"));
        else input.signal.addEventListener("abort", () => reject(new Error("Cancelled")), { once: true });
      });
      throw new Error("Unreachable");
    },
  }, async path => { receiptReads++; return JSON.parse(await readFile(path, "utf8")) as unknown; });
  try {
    await service.startDesign(project.id, { requestID, revision: project.revision, consent: true, questionTarget: 5 });
    await started;
    const reportReads = mock.method(service, "report"), projectReads = mock.method(store, "get");
    try {
      for (let i = 0; i < 20; i++) assert.equal((await service.status(project.id, requestID)).active, true);
      assert.equal(receiptReads, 0); assert.equal(reportReads.mock.calls.length, 0); assert.equal(projectReads.mock.calls.length, 0);
    } finally { reportReads.mock.restore(); projectReads.mock.restore(); }
  } finally { await service.close(); store.close(); }
}));

test("normal Design accepts a selected thin feature with no interpreted requirement and publishes its source-grounded question", async () => fixture(async directory => {
  const f = await explorationBrowserFixture(directory), counter = { calls: 0 };
  const project = f.store.organize(f.project.id, f.project.revision, [
    { type: "upsert", epicID: "preparation", title: "Order preparation", purpose: "Prepare an intended order", dependencies: [] },
  ]);
  const service = new BrowserSpecificationExploration(f.store, join(directory, "experiments"), designBrowserAdapter(counter));
  try {
    assert.equal(project.requirements.filter(r => r.epicID === "preparation").length, 0);
    const requestID = randomUUID();
    await service.startDesign(project.id, { requestID, revision: project.revision, consent: true, questionTarget: 1, focusEpicID: "preparation" });
    while (service.active(project.id)) await new Promise<void>(resolve => setImmediate(resolve));
    const status = await service.status(project.id, requestID);
    assert.equal(status.report!.status, "completed", JSON.stringify(status));
    assert.equal(f.store.get(project.id).questions[0]!.epicID, "preparation");
    assert.deepEqual(f.store.get(project.id).questions[0]!.evidenceIDs, [project.sources[0]!.id]);
    assert.equal(counter.calls, 1);
  } finally { await service.close(); f.store.close(); }
}));

test("an exact repeated topic retains its paid response but cannot advance or reset the last successful checkpoint", async () => fixture(async directory => {
  const { store, project } = await explorationBrowserFixture(directory), counter = { calls: 0 }, root = join(directory, "experiments");
  const delegate = designBrowserAdapter(counter, "empty");
  const service = new BrowserSpecificationExploration(store, root, { async explore(input) {
    const result = await delegate.explore(input), reply = JSON.parse(result.text);
    reply.opportunityReviews[0].topic = "The same exact previously reviewed order transition";
    return { ...result, text: JSON.stringify(reply) };
  } });
  try {
    const firstID = randomUUID();
    await service.start(project.id, { requestID: firstID, revision: project.revision, consent: true }, { format: 2, maxQuestions: 5, focusEpicID: "project" });
    while (service.active(project.id)) await new Promise<void>(resolve => setImmediate(resolve));
    const first = await service.status(project.id, firstID);
    const firstBytes = await readFile(join(root, first.reportID!, "report.json"));
    const requestID = randomUUID();
    await service.startDesign(project.id, { requestID, revision: project.revision, consent: true, questionTarget: 5, focusEpicID: "project" });
    while (service.active(project.id)) await new Promise<void>(resolve => setImmediate(resolve));
    const failed = await service.status(project.id, requestID);
    assert.equal(failed.report!.status, "failed");
    assert.ok((await readFile(join(root, failed.reportID!, "response.txt"), "utf8")).includes("same exact previously reviewed"));
    const head = JSON.parse(await readFile(join(root, "design-heads", `${project.id}.json`), "utf8"));
    assert.equal(head.checkpointReport, first.reportID); assert.equal(counter.calls, 2);
    assert.deepEqual(await readFile(join(root, first.reportID!, "report.json")), firstBytes);
    await service.startDesign(project.id, { requestID, revision: project.revision, consent: true, questionTarget: 5 });
    assert.equal(counter.calls, 2, "Inspecting/repeating the request UUID must never retry the paid response");
    assert.equal(store.projectRevision(project.id), project.revision);
  } finally { await service.close(); store.close(); }
}));

for (const format of [1, 2] as const) test(`saved legacy Design-format-${format} cards recover across upgrade without new inference or ID changes`, async () => fixture(async directory => {
  const { store, project } = await explorationBrowserFixture(directory), counter = { calls: 0 }, root = join(directory, "experiments");
  const service = new BrowserSpecificationExploration(store, root, designBrowserAdapter(counter)), requestID = randomUUID();
  try {
    await service.start(project.id, { requestID, revision: project.revision, consent: true }, { format, maxQuestions: 5 });
    while (service.active(project.id)) await new Promise<void>(resolve => setImmediate(resolve));
    const status = await service.status(project.id, requestID);
    assert.equal(status.report!.status, "completed");
    const original = store.get(project.id), bytes = await readFile(join(root, status.reportID!, "report.json"));
    const old = JSON.parse(bytes.toString("utf8"));
    const hash = createHash("sha256").update(JSON.stringify(["reqwizit-design-question-v1", old.projectID, status.reportID,
      old.fingerprint, 0, old.proposals.questions[0],
      (old.scenarioReviews ?? old.opportunityReviews).filter((r: { questionIndexes: number[] }) => r.questionIndexes.includes(0)).map((r: { featureID: string }) => r.featureID)])).digest("hex");
    const legacyID = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
    assert.equal(original.questions[0]!.id, legacyID, "Preserve the original legacy publication algorithm exactly");
    const receiptPath = join(root, "browser-requests", `${requestID}.json`), receipt = JSON.parse(await readFile(receiptPath, "utf8"));
    receipt.status = "accepted"; delete receipt.publication; await writeFile(receiptPath, JSON.stringify(receipt));
    const reopened = new BrowserSpecificationExploration(store, root, { async explore() { assert.fail("Legacy recovery may not infer"); } });
    const recovered = await reopened.publishSavedDesign(project.id, requestID);
    assert.ok("publication" in recovered && recovered.publication?.alreadyPublished);
    assert.equal(counter.calls, 1); assert.deepEqual(store.get(project.id), original);
    assert.deepEqual(await readFile(join(root, status.reportID!, "report.json")), bytes);
  } finally { await service.close(); store.close(); }
}));
