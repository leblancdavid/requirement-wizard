import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { ProjectStore } from "../storage/store.js";
import { DiscoveryService } from "./discovery.js";
import { analysisSchema, type Project, type Job } from "../core/model.js";
import { epicReviewBatches, planEpicReview, epicBatchKey } from "../core/epic-review.js";
import { epicVerificationContexts } from "../core/epic-verification.js";
import { prepareExactEpicChecks, exactEpicCheckKey } from "../core/epic-change-impact.js";
import { epicStageContext, emptyEpicDraft } from "../core/epic-stage-context.js";
import { validateEpicStages, mergeEpicDraft, applyGuardrailVerdict } from "../core/epic-stages.js";
import { discoveryPrompt } from "../runtime/discovery.js";
import { expandedEvidence, epicStagesSchema } from "../core/gap-retrieval.js";
import { continuationState, decodePortable } from "../storage/portable.js";
import { renderWorkspace } from "../storage/workspace.js";
import Database from "better-sqlite3";
import { prepareExactEpicCheckSource } from "./epic-check-preparation.js";
import { completedRecordStagesEquivalent } from "../core/epic-stage-reuse.js";
import { discoveryMetricsSchema } from "../core/discovery-diagnostics.js";
import { epicCandidateFrontiers } from "../core/epic-candidate-frontiers.js";

const empty = () => analysisSchema.parse({ summary: "Task-sized pass", goals: [], actors: [], assumptions: [], questions: [], requirements: [], retireQuestions: [] });
const model = { providerID: "openai", modelID: "fixture" };
// Curated same-ID change through the store's normal CAS/revision transaction.
// This is a synthetic fixture, not a new product API for rewriting human evidence.
function edit(store: ProjectStore, p: Project, change: (project: Project) => void) {
  return (store as unknown as { mutate(id: string, revision: number, reason: string, change: (p: Project) => void): Project })
    .mutate(p.id, p.revision, "Curated incremental-check fixture change", change);
}
async function fixture(store: ProjectStore) {
  let p = store.create("Exact verification benchmark", "Retain the original order rules", model);
  p = store.organize(p.id, p.revision, [{ type: "upsert", epicID: "orders", title: "Orders", purpose: "Recover failed orders", dependencies: [] }]);
  for (let n = 0; n < 36; n++) p = store.note(p.id, p.revision,
    Array.from({ length: 150 }, (_, i) => createHash("sha256").update(`incremental-check:${n}:${i}`).digest("hex")).join(""), "project");
  const seed = store.beginJob(p.id, p.revision).job; store.claimJob(seed.id, Date.now() + 60000);
  store.finishJob(seed.id, { ...empty(), requirements: [{ epicID: "orders", statement: "Recover a failed order", rationale: "Original evidence",
    acceptance: ["A failed order can be recovered"], sourceIDs: p.sources.map(s => s.id) }] });
  p = store.get(p.id);
  const draft = () => ({ ...empty(), questions: [{ epicID: "orders", text: "How should a failed order be recovered?", whyItMatters: "Choose recovery behavior",
    evidenceIDs: [p.requirements[0]!.id], options: [{ label: "Retry", consequence: "Try again" }, { label: "Stop", consequence: "Keep saved state" }] }] });
  let read = 0;
  const source = await new DiscoveryService(store, { async analyze(_p, { context }) {
    const stage = (expandedEvidence(context.data).stagedGuardrailReview as { phase: string; batch: number; batches: number });
    if (stage.phase === "discover") return read++ ? empty() : draft();
    assert.equal(context.epicExactCheck, "exact-epic-check-v1");
    return { guardrailVerdict: { keepQuestions: stage.batch === stage.batches ? [] : [0], keepRequirements: [] } };
  } }).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
  assert.equal(source.status, "completed", source.diagnostic);
  assert.equal(source.retrievalWork!.epicStages!.discoveryPolicy, undefined);
  const previous = store.get(p.id, source.expectedRevision), work = source.retrievalWork!.epicStages!;
  const contexts = epicReviewBatches(previous, source.context!.epicReview!);
  const checks = epicVerificationContexts(previous, contexts, work);
  assert.ok(checks.length >= 2);
  const earlier = new Set(checks.slice(0, -1).flatMap(c => c.manifest.includedIDs));
  const changedID = checks.at(-1)!.manifest.includedIDs.find(id => !earlier.has(id) && p.sources.some(s => s.id === id && s.kind === "note"))!;
  assert.ok(changedID);
  const current = edit(store, store.get(p.id), project => {
    const source = project.sources.find(s => s.id === changedID)!;
    source.text = source.text.slice(0, -1) + (source.text.endsWith("x") ? "y" : "x");
  });
  return { previous, current, source, draft, checks };
}

for (const surviving of [false, true]) test(`incremental-check benchmark: exact packets reuse authenticated checks and changed packets dispatch (surviving: ${surviving})`, async () => {
  const store = new ProjectStore(":memory:"), clone = new ProjectStore(":memory:");
  mkdirSync(resolve(".reqwizit-state/tests"), { recursive: true });
  const directory = mkdtempSync(resolve(".reqwizit-state/tests/exact-epic-checks-"));
  try {
    const f = await fixture(store), original = structuredClone(f.source);
    store.connectWorkspace(f.current.id, f.current.revision, directory);
    const adopted = clone.openWorkspace(directory, model); assert.equal(adopted.revision, f.current.revision);
    const results: Job[] = [], calls: number[] = [];
    for (const [target, disabled] of [[store, true], [clone, false]] as const) {
      let requests = 0;
      const result = await new DiscoveryService(target, { async analyze(_p, { context }) {
        requests++;
        const stage = expandedEvidence(context.data).stagedGuardrailReview as { phase: string; batch: number; batches: number };
        return stage.phase === "discover" ? f.draft()
          : { guardrailVerdict: { keepQuestions: stage.batch === stage.batches && !surviving ? [] : [0], keepRequirements: [] } };
      } }, disabled ? { epicCheckReuse: false } : {}).analyze(f.current.id, f.current.revision,
        { gapMode: "epic", focusEpicID: "orders", research: false, candidateFirst: true });
      assert.equal(result.status, "completed", result.diagnostic);
      assert.equal(target.get(f.current.id).questions.length, Number(surviving), "Publication still needs every current check");
      calls.push(requests); results.push(result);
    }
    assert.ok(calls[1]! < calls[0]!, `${calls}`);
    assert.deepEqual(results[1]!.result, results[0]!.result, "Same-input fallback and incremental result must agree");
    const reused = results[1]!.retrievalWork!.epicStages!.receipts.filter(r => r.reusedFrom);
    assert.ok(reused.length > 0); assert.ok(reused.every(r => r.phase === "validate" && r.attempts === 0));
    assert.equal(results[1]!.discoveryMetrics!.epicCheckReuse!.reusedChecks, reused.length);
    assert.equal(results[1]!.discoveryMetrics!.requests.length, calls[1]);
    const metrics = results[1]!.discoveryMetrics!;
    assert.equal(discoveryMetricsSchema.safeParse({ ...metrics, epicCheckReuse: { ...metrics.epicCheckReuse!, sourceJobID: f.source.id } }).success, false);
    const exported = clone.discoveryDiagnostics(f.current.id, [results[1]!.id]).runs[0]!.measurements!;
    assert.deepEqual(exported.epicCheckReuse, metrics.epicCheckReuse);
    assert.ok(!JSON.stringify(exported.epicCheckReuse).includes(f.source.id), "Diagnostics expose counts/timing, not provenance or evidence");
    assert.deepEqual(clone.getJob(f.source.id).retrievalWork, original.retrievalWork);
    assert.deepEqual(store.getJob(f.source.id), original);
    console.log(JSON.stringify({ benchmark: "exact-completed-epic-checks-v1", surviving, baselineRequests: calls[0], incrementalRequests: calls[1],
      reusedChecks: reused.length, limitation: "Same portable synthetic input and deterministic adapter; not production latency, semantic-impact independence or individual-answer coverage." }));
  } finally { clone.close(); store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("a completed full review containing reused checks remains equivalent only with authenticated source ancestry", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const f = await fixture(store);
    const done = await new DiscoveryService(store, { async analyze(_p, { context }) {
      const stage = expandedEvidence(context.data).stagedGuardrailReview as { phase: string; batch: number; batches: number };
      return stage.phase === "discover" ? f.draft()
        : { guardrailVerdict: { keepQuestions: stage.batch === stage.batches ? [] : [0], keepRequirements: [] } };
    } }).analyze(f.current.id, f.current.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(done.status, "completed", done.diagnostic);
    assert.ok(done.retrievalWork!.epicStages!.receipts.some(r => r.reusedFrom));
    const previous = store.get(f.current.id, done.expectedRevision), review = done.context!.epicReview!;
    const contexts = epicReviewBatches(previous, review);
    assert.equal(completedRecordStagesEquivalent(previous, previous, done, review, contexts), false);
    const readSource = (id: string) => { const job = store.getJob(id); return { project: store.get(job.projectID, job.expectedRevision), job }; };
    assert.equal(completedRecordStagesEquivalent(previous, previous, done, review, contexts, readSource), true);
    assert.equal(prepareExactEpicChecks(previous, { ...previous, revision: previous.revision + 1 }, done, review).eligible, false,
      "Equivalent completion cannot become a transitive baseline");
  } finally { store.close(); }
});

test("exact check baselines reject candidate screens, legacy contracts, partial or altered originals and never trust an unaffected claim", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const f = await fixture(store), review = planEpicReview(f.current, [], "orders").task!.review;
    const source = f.source, prepared = prepareExactEpicChecks(f.previous, f.current, source, review);
    assert.equal(prepared.eligible, true);
    for (const alter of [
      (j: Job) => { j.retrievalWork!.epicStages!.discoveryPolicy = "candidate-first-v1"; },
      (j: Job) => { delete j.retrievalWork!.epicStages!.checkPolicy; },
      (j: Job) => { j.status = "interrupted"; },
      (j: Job) => { j.retrievalWork!.epicStages!.receipts.pop(); },
      (j: Job) => { j.result!.summary = "Counterfeit published result"; },
      (j: Job) => { j.model.modelID = "other"; },
    ]) { const job = structuredClone(source); alter(job); assert.equal(prepareExactEpicChecks(f.previous, f.current, job, review).eligible, false); }
    if (!prepared.eligible) return;
    const contexts = epicReviewBatches(f.previous, source.context!.epicReview!), work = source.retrievalWork!.epicStages!;
    const sourceCheck = prepared.checks[0]!, r = work.receipts[sourceCheck.reusedFrom.sourceReceipt]!;
    // Incoming draft equality is mandatory, including question order/wording.
    let incoming = emptyEpicDraft();
    for (const receipt of work.receipts.slice(0, sourceCheck.reusedFrom.sourceReceipt)) incoming = receipt.phase === "discover"
      ? mergeEpicDraft(f.previous, contexts[receipt.batch]!, incoming, receipt.response as ReturnType<typeof empty>, receipt.batch)
      : applyGuardrailVerdict(incoming, receipt.response);
    const context = epicStageContext(f.checks[r.batch]!, { ...work, phase: "validate", nextBatch: r.batch, candidates: incoming });
    assert.equal(exactEpicCheckKey(context), sourceCheck.contextKey);
    const changed = structuredClone(context); (changed.data as { stagedGuardrailReview: { draft: { questions: { text: string }[] } } }).stagedGuardrailReview.draft.questions[0]!.text += " Changed";
    assert.notEqual(exactEpicCheckKey(changed), sourceCheck.contextKey);
    const prompt = discoveryPrompt(f.previous, context, false);
    assert.match(prompt, /EXACT EPIC CHECK v1/); assert.ok(!prompt.includes("Question budget for this revision"));
    assert.equal(discoveryPrompt({ ...f.previous, questions: [] }, context, false), prompt, "No hidden global budget can contaminate the check contract");
    assert.throws(() => discoveryPrompt(f.previous, context, true), /no-research/);
    const forged = { ...structuredClone(work), receipts: [{ ...r, attempts: 0 }] };
    assert.equal(epicStagesSchema.safeParse(forged).success, false, "Zero attempts cannot invent a paid check");
    assert.deepEqual(contexts, epicReviewBatches(f.previous, source.context!.epicReview!));
  } finally { store.close(); }
});

test("reused verification survives interrupted upgrade, reopen, portable adoption and cancellation without replaying the candidate or paid source", async () => {
  mkdirSync(resolve(".reqwizit-state/tests"), { recursive: true });
  const directory = mkdtempSync(resolve(".reqwizit-state/tests/check-reuse-recovery-")), file = join(directory, "projects.sqlite");
  let store = new ProjectStore(file); const clone = new ProjectStore(":memory:");
  try {
    const f = await fixture(store);
    const paused = await new DiscoveryService(store, { async analyze(_p, { context }) {
      assert.equal((expandedEvidence(context.data).stagedGuardrailReview as { phase: string }).phase, "discover");
      return f.draft();
    } }, { stagedLimits: { requests: 1, durationMs: 300000 } }).analyze(f.current.id, f.current.revision,
      { gapMode: "epic", focusEpicID: "orders", candidateFirst: true, research: false });
    assert.equal(paused.status, "interrupted", paused.diagnostic);
    const w = paused.retrievalWork!.epicStages!, reused = w.receipts.filter(r => r.reusedFrom);
    assert.ok(reused.length >= 1); assert.equal(w.phase, "validate"); assert.equal(paused.retrievalWork!.attempts, 0);
    const paidSource = store.getJob(f.source.id), rawPaused = store.getJob(paused.id);
    store.close();
    let db = new Database(file);
    db.exec("DELETE FROM migration_history WHERE version>=99; PRAGMA user_version=98; DROP INDEX jobs_epic_check_sources; CREATE TRIGGER interrupt_exact_checks BEFORE INSERT ON migration_history WHEN NEW.version=99 BEGIN SELECT RAISE(ABORT, 'interrupted exact check migration'); END;"); db.close();
    assert.throws(() => new ProjectStore(file), /interrupted exact check migration/);
    db = new Database(file); assert.equal(db.pragma("user_version", { simple: true }), 98);
    assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name='jobs_epic_check_sources'").get(), undefined);
    db.exec("DROP TRIGGER interrupt_exact_checks"); db.close();
    for (let reopen = 0; reopen < 2; reopen++) {
      store = new ProjectStore(file); assert.deepEqual(store.getJob(paused.id), rawPaused); assert.deepEqual(store.getJob(paidSource.id), paidSource); store.close();
    }
    db = new Database(file);
    const savedPayload = (db.prepare("SELECT payload FROM jobs WHERE id=?").get(paused.id) as { payload: string }).payload;
    const future = JSON.parse(savedPayload); future.retrievalWork.epicStages.receipts.find((r: { reusedFrom?: unknown }) => r.reusedFrom).reusedFrom.policy = "future-check-reuse";
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(future), paused.id);
    db.exec("DELETE FROM migration_history WHERE version>=99; PRAGMA user_version=98; DROP INDEX jobs_epic_check_sources;"); db.close();
    assert.throws(() => new ProjectStore(file));
    db = new Database(file); assert.equal(db.pragma("user_version", { simple: true }), 98);
    assert.equal((db.prepare("SELECT payload FROM jobs WHERE id=?").get(paused.id) as { payload: string }).payload, JSON.stringify(future));
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(savedPayload, paused.id); db.close();
    store = new ProjectStore(file);
    const readSource = (id: string) => { const job = store.getJob(id); return { project: store.get(f.current.id, job.expectedRevision), job }; };
    assert.throws(() => validateEpicStages(f.current, paused.context!.epicReview!, w), /original paid job/);
    for (const alter of [
      (r: typeof reused[number]) => { r.reusedFrom!.sourceRevision++; },
      (r: typeof reused[number]) => { r.reusedFrom!.sourceReceiptKey = "0".repeat(64); },
      (r: typeof reused[number]) => { r.reusedFrom!.contextKey = "0".repeat(64); },
      (r: typeof reused[number]) => { r.response = { guardrailVerdict: { keepQuestions: [], keepRequirements: [] } }; },
    ]) {
      const corrupt = structuredClone(w); alter(corrupt.receipts.find(r => r.reusedFrom)!);
      assert.throws(() => validateEpicStages(f.current, paused.context!.epicReview!, corrupt, undefined, undefined, readSource), /differs from its original/);
    }
    const wire = renderWorkspace(f.current, undefined, continuationState(f.current, store.jobs(f.current.id), [], revision => store.get(f.current.id, revision)));
    assert.equal(JSON.parse(wire["state.json"]!).formatVersion, 70);
    assert.ok(decodePortable(wire, model).continuation.jobs.some(j => j.id === paidSource.id));
    assert.throws(() => decodePortable({ ...wire, "state.json": JSON.stringify({ ...JSON.parse(wire["state.json"]!), formatVersion: 66 }) }, model), /format 70/);
    const missing = JSON.parse(wire["continuation.json"]!); missing.jobs = missing.jobs.filter((j: Job) => j.id !== paidSource.id);
    assert.throws(() => decodePortable({ ...wire, "continuation.json": JSON.stringify(missing) }, model), /original paid job/);
    const changed = JSON.parse(wire["continuation.json"]!);
    changed.jobs.find((j: Job) => j.id === paused.id).retrievalWork.epicStages.receipts.find((r: { reusedFrom?: unknown }) => r.reusedFrom).reusedFrom.sourceReceiptKey = "0".repeat(64);
    assert.throws(() => decodePortable({ ...wire, "continuation.json": JSON.stringify(changed) }, model), /differs from its original/);
    const folder = join(directory, "portable"); mkdirSync(folder); store.connectWorkspace(f.current.id, f.current.revision, folder);
    clone.openWorkspace(folder, model);
    const stop = new AbortController(); let stoppedCalls = 0;
    const cancelled = await new DiscoveryService(clone, { async analyze() {
      stoppedCalls++; stop.abort(); return { guardrailVerdict: { keepQuestions: [], keepRequirements: [] } };
    } }).analyze(f.current.id, f.current.revision, { gapMode: "epic", focusEpicID: "orders", candidateFirst: true, research: false, signal: stop.signal });
    assert.equal(cancelled.status, "cancelled"); assert.equal(stoppedCalls, 1);
    assert.equal(cancelled.retrievalWork!.attempts, 1);
    assert.deepEqual(cancelled.retrievalWork!.epicStages!.receipts, w.receipts);
    let resumedCalls = 0;
    const done = await new DiscoveryService(clone, { async analyze(_p, { context }) {
      resumedCalls++; assert.equal((expandedEvidence(context.data).stagedGuardrailReview as { phase: string }).phase, "validate");
      return { guardrailVerdict: { keepQuestions: [], keepRequirements: [] } };
    } }).analyze(f.current.id, f.current.revision, { gapMode: "epic", focusEpicID: "orders", candidateFirst: true, research: false });
    assert.equal(done.status, "completed", done.diagnostic); assert.equal(resumedCalls, 1);
    assert.equal(done.retrievalWork!.epicStages!.receipts.at(-1)!.attempts, 2, "Cancelled request remains charged");
    assert.deepEqual(done.retrievalWork!.epicStages!.receipts.slice(0, w.receipts.length), w.receipts);
    assert.equal(clone.get(f.current.id).questions.length, 0);
    assert.deepEqual(store.getJob(paused.id), rawPaused); assert.deepEqual(store.getJob(paidSource.id), paidSource);
  } finally { try { store.close(); } catch { /* Failed startup closes its own store. */ } clone.close(); rmSync(directory, { recursive: true, force: true }); }
});

for (const outcome of ["cancel-after-reuse", "stale-during-preparation"] as const) test(`exact reuse keeps historical evidence and cannot publish after ${outcome}`, async () => {
  const store = new ProjectStore(":memory:");
  try {
    const f = await fixture(store), controller = new AbortController(); let calls = 0;
    if (outcome === "stale-during-preparation") {
      const query = store.exactEpicCheckSources.bind(store);
      store.exactEpicCheckSources = (...args) => {
        const ids = query(...args);
        store.note(f.current.id, f.current.revision, "A later explicit human constraint wins", "project");
        return ids;
      };
    }
    const result = await new DiscoveryService(store, { async analyze() { calls++; return f.draft(); } })
      .analyze(f.current.id, f.current.revision, { gapMode: "epic", focusEpicID: "orders", candidateFirst: true, research: false,
        signal: controller.signal, onProgress: message => { if (outcome === "cancel-after-reuse" && message.includes("Reused one authenticated")) controller.abort(); } });
    assert.equal(result.status, outcome === "cancel-after-reuse" ? "cancelled" : "stale", result.diagnostic);
    assert.equal(calls, 1, "No check dispatched after the stop/edit");
    assert.ok(result.retrievalWork!.epicStages!.receipts.some(r => r.reusedFrom));
    assert.equal(store.get(f.current.id).questions.length, 0);
    assert.deepEqual(store.getJob(f.source.id), f.source);
    if (outcome === "stale-during-preparation") assert.ok(store.get(f.current.id).sources.some(s => s.text === "A later explicit human constraint wins"));
  } finally { store.close(); }
});

test("baseline shortlist remains an indexed four-ID metadata lookup with thousands of unrelated jobs", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const f = await fixture(store), db = (store as unknown as { db: Database.Database }).db;
    const add = db.prepare("INSERT INTO jobs VALUES (?, ?, ?)");
    db.transaction(() => {
      for (let i = 0; i < 2000; i++) {
        const id = `unrelated-${i}`;
        add.run(id, f.current.id, JSON.stringify({ ...f.source, id, retrievalWork: undefined,
          context: { ...f.source.context!, epicReview: { ...f.source.context!.epicReview!, packageID: `other-${i}` } } }));
      }
      for (let i = 0; i < 8; i++) { const id = `bounded-source-${i}`; add.run(id, f.current.id, JSON.stringify({ ...f.source, id })); }
    })();
    let query = "";
    const original = db.prepare;
    db.prepare = ((sql: string) => { if (sql.includes("jobs_epic_check_sources")) query = sql; return original.call(db, sql); }) as typeof db.prepare;
    const getJob = store.getJob;
    store.getJob = () => { throw new Error("Metadata shortlist cannot decode a paid job body"); };
    let ids: string[];
    try { ids = store.exactEpicCheckSources(f.current.id, f.source.context!.epicReview!.packageID, f.current.revision); }
    finally { db.prepare = original; store.getJob = getJob; }
    assert.deepEqual(ids, [7, 6, 5, 4].map(i => `bounded-source-${i}`));
    const plan = db.prepare(`EXPLAIN QUERY PLAN ${query}`).all(f.current.id, f.source.context!.epicReview!.packageID, f.current.revision) as { detail: string }[];
    assert.ok(plan.some(p => p.detail.includes("SEARCH jobs USING INDEX jobs_epic_check_sources")));
    assert.ok(!query.includes("SELECT payload"));
  } finally { store.close(); }
});

test("changed broad guidance falls back to every current check rather than assuming unaffected evidence", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const f = await fixture(store), current = edit(store, f.current, p => { p.goals.push("A new broad human constraint"); });
    let calls = 0;
    const done = await new DiscoveryService(store, { async analyze(_p, { context }) {
      calls++;
      const stage = expandedEvidence(context.data).stagedGuardrailReview as { phase: string; batch: number; batches: number };
      return stage.phase === "discover" ? f.draft() : { guardrailVerdict: { keepQuestions: stage.batch === stage.batches ? [] : [0], keepRequirements: [] } };
    } }).analyze(current.id, current.revision, { gapMode: "epic", focusEpicID: "orders", candidateFirst: true, research: false });
    assert.equal(done.status, "completed", done.diagnostic);
    const checks = done.retrievalWork!.epicStages!.receipts.filter(r => r.phase === "validate");
    assert.ok(checks.length >= 2); assert.ok(checks.every(r => !r.reusedFrom && r.attempts === 1));
    assert.equal(calls, checks.length + 1); assert.equal(done.discoveryMetrics!.epicCheckReuse!.reusedChecks, 0);
  } finally { store.close(); }
});

test("pre-upgrade paid schedules retain their original generic check prompt and remaining attempts", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const f = await fixture(store), task = planEpicReview(f.current, [], "orders").task!;
    const legacy = { format: 1 as const, contextPolicy: "staged-dense-records-v5" as const, planKey: epicBatchKey(task.batches!),
      batches: task.batches!.length, phase: "discover" as const, nextBatch: 0, candidates: emptyEpicDraft(), receipts: [],
      proposalPolicy: "independent-frontier-v1" as const, completionPolicy: "empty-proposals-v1" as const };
    const job = store.beginJob(f.current.id, f.current.revision).job; store.claimJob(job.id, Date.now() + 60000);
    store.checkpointRetrieval(job.id, { format: 1, research: false, stages: [], attempts: 2, epicStages: legacy }, task.context!.manifest);
    store.failJob(job.id, "interrupted", "Curated pre-upgrade schedule with two spent attempts");
    const original = store.getJob(job.id); let read = 0;
    store.exactEpicCheckSources = () => { throw new Error("Paid legacy work must not enter the new reuse path"); };
    const done = await new DiscoveryService(store, { async analyze(_p, { context }) {
      assert.equal(context.epicExactCheck, undefined);
      const stage = expandedEvidence(context.data).stagedGuardrailReview as { phase: string; batch: number; batches: number };
      if (stage.phase === "discover") return read++ ? empty() : f.draft();
      assert.ok(discoveryPrompt(f.current, context).startsWith("You are interviewing"));
      return { guardrailVerdict: { keepQuestions: stage.batch === stage.batches ? [] : [0], keepRequirements: [] } };
    } }).analyze(f.current.id, f.current.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(done.status, "completed", done.diagnostic);
    assert.equal(done.retrievalWork!.epicStages!.checkPolicy, undefined);
    assert.equal(done.retrievalWork!.epicStages!.receipts[0]!.attempts, 3);
    assert.deepEqual(store.getJob(job.id), original);
  } finally { store.close(); }
});

test("multi-frontier candidates inspect later packets after an empty first screen and still check every mandatory original", async () => {
  for (let batches = 1; batches <= 16; batches++) {
    const ids = epicCandidateFrontiers({ batches, discoveryPolicy: "candidate-frontiers-v2" });
    assert.equal(ids.length, Math.min(3, batches)); assert.equal(new Set(ids).size, ids.length);
    assert.equal(ids[0], 0); assert.equal(ids.at(-1), batches - 1);
    assert.ok(ids.every(id => id >= 0 && id < batches));
    assert.deepEqual(epicCandidateFrontiers({ batches, discoveryPolicy: "candidate-first-v1" }), [0]);
  }
  const store = new ProjectStore(":memory:");
  try {
    const f = await fixture(store), screens: string[][] = [], checked = new Set<string>();
    let published = false;
    const done = await new DiscoveryService(store, { async analyze(_p, { context }) {
      const stage = expandedEvidence(context.data).stagedGuardrailReview as { phase: string; batch: number; batches: number };
      assert.equal(store.get(f.current.id).questions.length, 0, "No proposal publishes during any screen or check");
      if (stage.phase === "discover") {
        screens.push(context.manifest.includedIDs);
        assert.equal(stage.batches, 3);
        return stage.batch === 2 ? f.draft() : empty();
      }
      for (const id of context.manifest.includedIDs) checked.add(id);
      return { guardrailVerdict: { keepQuestions: [0], keepRequirements: [] } };
    } }).analyze(f.current.id, f.current.revision,
      { gapMode: "epic", focusEpicID: "orders", candidateFirst: true, candidateFrontiers: true, research: false });
    assert.equal(done.status, "completed", done.diagnostic);
    const work = done.retrievalWork!.epicStages!, contexts = epicReviewBatches(f.current, done.context!.epicReview!);
    const nextScreen = { ...work, phase: "discover" as const, nextBatch: 0, candidates: emptyEpicDraft() };
    const v2 = epicStageContext(contexts[0]!, nextScreen);
    const v1 = epicStageContext(contexts[0]!, { ...nextScreen, discoveryPolicy: "candidate-first-v1" });
    assert.ok(v2.manifest.characters <= v1.manifest.characters, "The new instruction must fit existing candidate headroom");
    assert.equal(work.discoveryPolicy, "candidate-frontiers-v2"); assert.equal(store.get(f.current.id).questions.length, 1); published = true;
    assert.deepEqual(screens, epicCandidateFrontiers(work).map(i => contexts[i]!.manifest.includedIDs));
    assert.deepEqual([...checked].sort(), [...new Set(contexts.flatMap(c => c.manifest.includedIDs))].sort());
    assert.deepEqual(validateEpicStages(f.current, done.context!.epicReview!, work, contexts, undefined, id => {
      const job = store.getJob(id); return { project: store.get(job.projectID, job.expectedRevision), job };
    }), done.result);
    const report = store.discoveryDiagnostics(f.current.id, [done.id]).runs[0]!;
    assert.equal(report.savedWork.totalSteps, 3 + work.verification!.groups.length);
    assert.equal(report.savedWork.remainingSteps, 0);
    assert.ok(published);
  } finally { store.close(); }
});

for (const failure of ["malformed", "cancelled", "stale"] as const) test(`multi-frontier ${failure} stops at its paid frontier without partial publication`, async () => {
  const store = new ProjectStore(":memory:");
  try {
    const f = await fixture(store), stop = new AbortController(); let calls = 0;
    const result = await new DiscoveryService(store, { async analyze() {
      calls++;
      if (calls === 1) return empty();
      if (failure === "malformed") return { unexpected: true };
      if (failure === "cancelled") stop.abort();
      else store.note(f.current.id, f.current.revision, "A newer human decision during the second frontier", "project");
      return f.draft();
    } }).analyze(f.current.id, f.current.revision, { gapMode: "epic", focusEpicID: "orders",
      candidateFirst: true, candidateFrontiers: true, research: false, signal: stop.signal });
    assert.equal(result.status, failure === "malformed" ? "failed" : failure, result.diagnostic);
    assert.equal(calls, 2); assert.equal(store.get(f.current.id).questions.length, 0);
    assert.ok(result.retrievalWork!.epicStages!.receipts.length >= 1);
    assert.equal(result.retrievalWork!.epicStages!.receipts[0]!.attempts, 1);
    assert.deepEqual(store.getJob(f.source.id), f.source);
  } finally { store.close(); }
});

test("multi-frontier paid screens survive portable adoption without replay, retaining the newest grouping reader fence", async () => {
  mkdirSync(resolve(".reqwizit-state/tests"), { recursive: true });
  const directory = mkdtempSync(resolve(".reqwizit-state/tests/frontier-upgrade-")), file = join(directory, "state.sqlite");
  let store = new ProjectStore(file); const clone = new ProjectStore(":memory:");
  try {
    const f = await fixture(store);
    const pause = await new DiscoveryService(store, { async analyze() { return empty(); } },
      { stagedLimits: { requests: 1, durationMs: 900000 } }).analyze(f.current.id, f.current.revision,
      { gapMode: "epic", focusEpicID: "orders", candidateFirst: true, candidateFrontiers: true, research: false });
    assert.equal(pause.status, "interrupted", pause.diagnostic);
    assert.equal(pause.retrievalWork!.epicStages!.nextBatch, 1);
    store.close();
    const db = new Database(file);
    const saved = (db.prepare("SELECT payload FROM jobs WHERE id=?").get(pause.id) as { payload: string }).payload;
    const future = JSON.parse(saved); future.retrievalWork.epicStages.discoveryPolicy = "candidate-frontiers-future";
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(future), pause.id);
    db.exec("DELETE FROM migration_history WHERE version>=100; PRAGMA user_version=99;"); db.close();
    assert.throws(() => new ProjectStore(file));
    const repair = new Database(file); assert.equal(repair.pragma("user_version", { simple: true }), 99);
    assert.equal((repair.prepare("SELECT payload FROM jobs WHERE id=?").get(pause.id) as { payload: string }).payload, JSON.stringify(future));
    repair.prepare("UPDATE jobs SET payload=? WHERE id=?").run(saved, pause.id); repair.close();
    for (let attempt = 0; attempt < 2; attempt++) {
      store = new ProjectStore(file); assert.deepEqual(store.getJob(pause.id), pause); store.close();
    }
    store = new ProjectStore(file);
    const wire = renderWorkspace(f.current, undefined, continuationState(f.current, store.jobs(f.current.id), [], r => store.get(f.current.id, r)));
    assert.equal(JSON.parse(wire["state.json"]!).formatVersion, 72);
    const adopted = decodePortable(wire, model).continuation.jobs.find(j => j.id === pause.id)!;
    assert.deepEqual(adopted.retrievalWork, pause.retrievalWork);
    assert.throws(() => decodePortable({ ...wire, "state.json": JSON.stringify({ ...JSON.parse(wire["state.json"]!), formatVersion: 71 }) }, model), /format 72/);
    const folder = join(directory, "clone"); mkdirSync(folder); store.connectWorkspace(f.current.id, f.current.revision, folder);
    clone.openWorkspace(folder, model);
    let calls = 0;
    const done = await new DiscoveryService(clone, { async analyze(_p, { context }) {
      calls++;
      const stage = expandedEvidence(context.data).stagedGuardrailReview as { phase: string; batch: number };
      assert.equal(stage.phase, "discover"); assert.ok(stage.batch > 1, "Paid first frontier cannot replay");
      return empty();
    } }).analyze(f.current.id, f.current.revision,
      { gapMode: "epic", focusEpicID: "orders", candidateFirst: true, candidateFrontiers: true, research: false });
    assert.equal(done.status, "completed", done.diagnostic); assert.equal(calls, 2);
    assert.deepEqual(done.retrievalWork!.epicStages!.receipts[0], pause.retrievalWork!.epicStages!.receipts[0]);
    assert.equal(done.retrievalWork!.epicStages!.emptyCompletion, "no-surviving-proposals");
    assert.deepEqual(store.getJob(pause.id), pause);
  } finally { try { store.close(); } catch {} clone.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("started check attempts cannot be replaced by reused verdicts or lose their paid prefix", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const f = await fixture(store); let calls = 0;
    const failed = await new DiscoveryService(store, { async analyze(_p, { context }) {
      calls++;
      if ((expandedEvidence(context.data).stagedGuardrailReview as { phase: string }).phase === "discover") return f.draft();
      throw new Error("Fixture transport failure on a matching check");
    } }, { epicCheckReuse: false }).analyze(f.current.id, f.current.revision,
      { gapMode: "epic", focusEpicID: "orders", candidateFirst: true, research: false });
    assert.equal(failed.status, "failed"); assert.equal(calls, 2); assert.equal(failed.retrievalWork!.attempts, 1);
    let checked = 0;
    const done = await new DiscoveryService(store, { async analyze(_p, { context }) {
      const stage = expandedEvidence(context.data).stagedGuardrailReview as { phase: string; batch: number; batches: number };
      assert.equal(stage.phase, "validate"); checked++;
      return { guardrailVerdict: { keepQuestions: stage.batch === stage.batches ? [] : [0], keepRequirements: [] } };
    } }).analyze(f.current.id, f.current.revision, { gapMode: "epic", focusEpicID: "orders", candidateFirst: true, research: false });
    assert.equal(done.status, "completed", done.diagnostic); assert.ok(checked >= 2);
    const first = done.retrievalWork!.epicStages!.receipts.find(r => r.phase === "validate")!;
    assert.equal(first.attempts, 2); assert.equal(first.reusedFrom, undefined);
    assert.deepEqual(store.getJob(failed.id), failed);
  } finally { store.close(); }
});

test("authentication runs off-thread and Stop/deadline cannot leave an owned worker or spend a model attempt", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const f = await fixture(store), review = planEpicReview(f.current, [], "orders").task!.review;
    const stop = new AbortController();
    const preparing = prepareExactEpicCheckSource(f.previous, f.current, f.source, review, stop.signal);
    const failure = new Error("Stop baseline authentication"); stop.abort(failure);
    await assert.rejects(preparing, error => error === failure);
    const unavailable = await prepareExactEpicCheckSource(f.previous, f.current, f.source, review, new AbortController().signal, 1);
    assert.equal(unavailable.eligible, false);
    const fresh = await prepareExactEpicCheckSource(f.previous, f.current, f.source, review, new AbortController().signal);
    assert.equal(fresh.eligible, true); assert.deepEqual(store.getJob(f.source.id), f.source);
  } finally { store.close(); }
});
