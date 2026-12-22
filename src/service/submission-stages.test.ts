import assert from "node:assert/strict";
import test from "node:test";
import { zodToJsonSchema } from "zod-to-json-schema";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { ProjectStore } from "../storage/store.js";
import { projectSchema, reviewFingerprint, questionUpdateTargetsErrorMessage, type Analysis, type Project, type Job } from "../core/model.js";
import { questionTargetDispatchSchema } from "../core/question-targets.js";
import { continueUnseenRequirements, submissionRequestLimit } from "../core/submission-stages.js";
import { ContextBudgetError } from "../core/context.js";
import { planExactTaskContext } from "../core/working-set.js";
import { acceptSubmissionStage, planSubmissionStages, replaySubmissionStages, recoverSubmissionPermissions, recoverSubmissionCheckScope, recoverSubmissionLegacyStyle, submissionAllowance, submissionDraftSchema, submissionDraftRepair, submissionMaterials, submissionStageContext, submissionStep, submissionTotalSteps, submissionWorkSchema, submissionPublicationDraft } from "../core/submission-stages.js";
import { DiscoveryService } from "./discovery.js";
import { DiscoveryQueue } from "./queue.js";
import { runSubmissionStages } from "./submission-stages.js";
import { discoveryPrompt } from "../runtime/discovery.js";
import { continuationState, decodePortable } from "../storage/portable.js";
import { renderWorkspace } from "../storage/workspace.js";
import { startApp } from "../web/server.js";
import { submissionQuestionTask, submissionQuestionBlock, submissionClarificationQuestions } from "../core/readiness-questions.js";
import { DiscoveryMeasurement } from "./discovery-metrics.js";
import Database from "better-sqlite3";
import { prepareSubmissionPublicationSupport, submissionPublicationEvidence } from "../core/submission-stages.js";
import { packSubmissionVerification, submissionDispatchSchema, submissionLookupInventory, SubmissionLookupError } from "../core/submission-stages.js";
import { databaseSchemaVersion } from "../storage/migrations.js";
import { submissionCitationRepair } from "../core/submission-stages.js";
import { submissionReadSteps, submissionScopedRepair } from "../core/submission-stages.js";
import { replanUnansweredSubmission } from "../core/submission-stages.js";
import { submissionOriginalSupportGap } from "../core/submission-stages.js";
import { currentSavedResponseResolution, savedResponseDecisionLineage, savedResponseConflict, savedResponseDecision, savedResponseNeedsScopeDecision, type SavedResponseChoice } from "../core/submission-resolution.js";
import { applySpecificationUpdates } from "../core/specification.js";
import { compactRevisionBatch, enableRevisionStorage, verifyRevisionStorage } from "../storage/revision-storage.js";
import type { SubmissionPlanningDiagnostic } from "../core/submission-planning-diagnostics.js";
import { conflictGuideContext } from "../core/conflict-guide.js";
import { conflictGuideAttemptKey, nextAutomaticConflictGuide } from "../core/conflict-guide-preparation.js";
import { expandedEvidence } from "../core/gap-retrieval.js";
import { conflictGuideSchema, conflictGuideDecision, type ConflictGuide } from "../core/conflict-guide-schema.js";
import { questionHelpPrompt } from "../runtime/discovery.js";
import { OpenCodeDiscovery } from "../runtime/discovery.js";
import { compactSubmissionLookupInventory } from "../core/submission-stages.js";

function supplementalInventoryFixture(file = ":memory:") {
  const text = (i: number) => Array.from({ length: 15 }, (_, block) =>
    createHash("sha256").update(`supplemental-inventory:${i}:${block}`).digest("hex")).join("");
  const f = fixture(file, "answer", false, 560, true, text);
  const m = submissionMaterials(f.project, f.item, f.task), w = planSubmissionStages(m, { proposalFirst: true, answerFirst: true });
  const job = f.store.beginJob(f.project.id, f.project.revision).job;
  f.store.claimJob(job.id, Date.now() + 60000);
  let draft = replaySubmissionStages(m, w).draft;
  for (;;) {
    // Reproduce a legacy paid verification with the duplicated inventory.
    packSubmissionVerification(m, w, draft, false);
    const context = submissionStageContext(m, w, draft);
    if (context.manifest.submissionStage!.phase === "check" && submissionStep(w) >= submissionReadSteps(w) + 2) {
      const extra = m.records.filter(r => r.field === "sources" && !context.manifest.includedIDs.includes(r.record.id))
        .slice(0, 8).map(r => r.record.id);
      assert.equal(extra.length, 8);
      w.attempts++;
      acceptSubmissionStage(m, w, draft, { submissionEvidence: { recordIDs: extra } }, job);
      let overflow!: ContextBudgetError;
      assert.throws(() => submissionStageContext(m, w, draft), error => {
        assert.ok(error instanceof ContextBudgetError); overflow = error; return true;
      });
      f.store.checkpointSubmission(job.id, w, context.manifest);
      f.store.failJob(job.id, "failed", overflow.message);
      const failed = f.store.getJob(job.id);
      return { ...f, m, w, draft, job: failed, context, extra, overflow };
    }
    w.attempts++;
    draft = acceptSubmissionStage(m, w, draft, context.manifest.submissionStage!.phase === "read"
      ? f.output() : { submissionCheck: { valid: true, reason: "Original exact batch checked" } }, job).draft;
  }
}

test("supplemental inventory recovery keeps the exact joint packet and paid prefix while removing only schema-duplicated navigation", () => {
  const f = supplementalInventoryFixture();
  try {
    const before = structuredClone(f.w), prefix = JSON.stringify(f.w.receipts), draft = structuredClone(f.draft);
    assert.ok(compactSubmissionLookupInventory(f.m, f.w, f.draft));
    const context = submissionStageContext(f.m, f.w, f.draft, true);
    assert.ok(context.manifest.characters <= 96000);
    assert.deepEqual(context.manifest.includedIDs, f.overflow.manifest.includedIDs);
    assert.deepEqual(context.manifest.omittedIDs, f.overflow.manifest.omittedIDs);
    assert.deepEqual(context.manifest.taskRecordIDs, f.context.manifest.taskRecordIDs);
    const decoded = decodeWire(context.data);
    assert.deepEqual(decoded.draft, draft); assert.equal(decoded.submissionStage.availableEvidenceIDs, undefined);
    assert.equal(decoded.submissionStage.lookupInventory.policy, "schema-lookup-inventory-v1");
    const ids = new Set(context.manifest.includedIDs);
    for (const field of ["sources", "questions", "requirements", "research"] as const)
      assert.deepEqual(decoded[field], f.project[field].filter(record => ids.has(record.id)), "Every exact original remains in the same packet");
    assert.ok(f.extra.every(id => ids.has(id)));
    const schema = submissionDispatchSchema(context), wire = JSON.stringify(zodToJsonSchema(schema, { $refStrategy: "none" }));
    for (const id of context.manifest.omittedIDs) assert.ok(wire.includes(id), "All missing originals remain available in the actual model schema");
    assert.throws(() => schema.parse({ submissionEvidence: { recordIDs: [context.manifest.includedIDs[0]] } }));
    assert.deepEqual(replaySubmissionStages(f.m, f.w).draft, draft);
    assert.equal(JSON.stringify(f.w.receipts), prefix);
    assert.deepEqual(f.w.batches, before.batches); assert.equal(f.w.planKey, before.planKey);
    assert.equal(f.w.attempts, before.attempts); assert.equal(submissionStep(f.w), submissionStep(before));
    assert.ok(!compactSubmissionLookupInventory(f.m, f.w, f.draft));
    const prompt = discoveryPrompt(f.project, context);
    assert.match(prompt, /complete exact missing-ID inventory remains/);
    for (const id of context.manifest.omittedIDs) assert.ok(prompt.includes(id));
    console.log(JSON.stringify({ fixture: "supplemental-schema-inventory-v1", originals: f.m.evidenceIDs.length,
      beforeCharacters: f.overflow.manifest.characters, afterCharacters: context.manifest.characters,
      retainedReceipts: f.w.receipts.length, additionalModelCallsForRecovery: 0 }));
    for (const patch of [{ prefixKey: "0".repeat(64) }, { draftKey: "0".repeat(64) },
      { originalContextKey: "0".repeat(64) }, { originalCharacters: f.overflow.manifest.characters + 1 },
      { step: f.w.packetPolicy!.step + 1 }, { fromReceipt: f.w.receipts.length + 1 }, { format: 2 }]) {
      const changed = { ...structuredClone(f.w), packetPolicy: { ...f.w.packetPolicy!, ...patch } };
      assert.throws(() => replaySubmissionStages(f.m, changed as typeof f.w));
    }
    const unanswered = structuredClone(before); unanswered.attempts = 3;
    assert.ok(compactSubmissionLookupInventory(f.m, unanswered, draft));
    assert.equal(unanswered.packetPolicy!.priorAttempts, 3); assert.equal(unanswered.attempts, 3);
    replaySubmissionStages(f.m, unanswered);
    assert.throws(() => replaySubmissionStages(f.m, { ...unanswered, attempts: 2 }), /attempt accounting/);
  } finally { f.store.close(); }
});

test("116 to 117 supplemental recovery preserves paid bytes, survives cancellation/reopen/portable adoption, and resumes only unfinished checks", async () => {
  mkdirSync(resolve(".reqwizit-state/tests"), { recursive: true });
  const directory = mkdtempSync(resolve(".reqwizit-state/tests/submission-inventory-")), file = join(directory, "state.sqlite");
  const f = supplementalInventoryFixture(file), paid = structuredClone(f.job), originalWork = structuredClone(f.w);
  let store = f.store;
  try {
    const other = store.create("Other worker fixture", "Unrelated live work", f.project.model);
    const live = store.beginJob(other.id, other.revision).job; store.claimJob(live.id, Date.now() + 600000);
    const liveBefore = store.getJob(live.id);
    store.close();
    const db = new Database(file);
    const originalPayload = (db.prepare("SELECT payload FROM jobs WHERE id=?").get(paid.id) as { payload: string }).payload;
    db.pragma("user_version = 116"); db.prepare("DELETE FROM migration_history WHERE version>=117").run();
    db.exec("DROP INDEX IF EXISTS startup_jobs_submission_packet_policy");
    const future = JSON.parse(originalPayload);
    future.submissionWork.packetPolicy = { format: 2 };
    const futurePayload = JSON.stringify(future);
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(futurePayload, paid.id); db.close();
    assert.throws(() => new ProjectStore(file), /literal|packet|policy/i);
    const failed = new Database(file);
    assert.equal(failed.pragma("user_version", { simple: true }), 116);
    assert.equal((failed.prepare("SELECT payload FROM jobs WHERE id=?").get(paid.id) as { payload: string }).payload, futurePayload);
    assert.equal(failed.prepare("SELECT 1 FROM migration_history WHERE version=117").get(), undefined);
    failed.prepare("UPDATE jobs SET payload=? WHERE id=?").run(originalPayload, paid.id); failed.close();
    for (let startup = 0; startup < 2; startup++) {
      store = new ProjectStore(file);
      assert.deepEqual(store.getJob(paid.id), paid);
      assert.deepEqual(store.getJob(live.id), liveBefore, "Migration/reopen must not steal another worker's live lease");
      assert.equal(store.getJob(paid.id).submissionWork!.packetPolicy, undefined, "Startup never rewrites a paid packet");
      store.close();
      const check = new Database(file);
      assert.equal(check.pragma("user_version", { simple: true }), databaseSchemaVersion);
      assert.equal((check.prepare("SELECT payload FROM jobs WHERE id=?").get(paid.id) as { payload: string }).payload, originalPayload);
      check.close();
    }
    store = new ProjectStore(file);
    const controller = new AbortController();
    let cancelledCalls = 0;
    const cancelled = await new DiscoveryService(store, { async analyze(_p, { context }) {
      cancelledCalls++;
      assert.equal(context.manifest.submissionStage!.step, submissionStep(originalWork));
      assert.ok(context.manifest.characters <= 96000);
      assert.ok(f.extra.every(id => context.manifest.includedIDs.includes(id)));
      controller.abort();
      return { submissionCheck: { valid: true, reason: "Late cancelled verdict may not be accepted" } };
    } }).analyze(f.project.id, f.project.revision, { ...f.task, submissionIDs: [f.item.id], signal: controller.signal });
    assert.equal(cancelled.status, "cancelled", cancelled.diagnostic); assert.equal(cancelledCalls, 1);
    assert.ok(cancelled.submissionWork!.packetPolicy); assert.equal(cancelled.submissionWork!.attempts, originalWork.attempts + 1);
    assert.deepEqual(cancelled.submissionWork!.receipts, originalWork.receipts);
    assert.deepEqual(store.getJob(paid.id), paid);
    store.close(); store = new ProjectStore(file);
    let badCalls = 0;
    const bad = await new DiscoveryService(store, { async analyze(_p, { context }) {
      badCalls++; assert.equal(context.manifest.submissionStage!.phase, "check"); return { invalid: true };
    } }).analyze(f.project.id, f.project.revision, { ...f.task, submissionIDs: [f.item.id] });
    assert.equal(bad.status, "failed"); assert.equal(badCalls, 1);
    assert.equal(bad.submissionWork!.attempts, 3); assert.equal(submissionRequestLimit(bad.submissionWork!), 4);
    assert.deepEqual(bad.submissionWork!.receipts, originalWork.receipts);
    assert.deepEqual(bad.submissionWork!.packetPolicy, cancelled.submissionWork!.packetPolicy);
    const p = store.get(f.project.id), sourceJobs = store.jobs(p.id);
    const continuation = continuationState(p, sourceJobs, store.submissions(p.id), revision => store.get(p.id, revision));
    const wire = renderWorkspace(p, undefined, continuation);
    assert.equal(JSON.parse(wire["state.json"]!).formatVersion, 83);
    const decoded = decodePortable(wire, p.model);
    assert.deepEqual(decoded.continuation.jobs.find(j => j.id === bad.id)!.submissionWork, bad.submissionWork);
    const oldWire = { ...wire, "state.json": JSON.stringify({ ...JSON.parse(wire["state.json"]!), formatVersion: 82 }) };
    assert.throws(() => decodePortable(oldWire, p.model), /format 83/);
    const workspace = join(directory, "workspace"); mkdirSync(workspace);
    store.connectWorkspace(p.id, p.revision, workspace);
    const clone = new ProjectStore(join(directory, "adopted.sqlite"));
    try {
      const adopted = clone.openWorkspace(workspace, p.model);
      let resumed = 0;
      const completed = await new DiscoveryService(clone, { async analyze(current, { context }) {
        resumed++; assert.equal(context.manifest.submissionStage!.phase, "check", "Never repeat paid proposal reads");
        assert.ok(context.manifest.submissionStage!.step >= submissionStep(originalWork), "Never repeat accepted checks");
        assert.ok(context.manifest.characters <= 96000);
        if (resumed === 1) {
          assert.equal(clone.jobs(current.id).at(-1)!.submissionWork!.attempts, 4, "Cancelled/malformed attempts remain spent");
          assert.ok(f.extra.every(id => context.manifest.includedIDs.includes(id)), "Keep all joint supplemental originals together");
        }
        return { submissionCheck: { valid: true, reason: "Exact unchanged draft checked against every original in this packet" } };
      } }).analyze(adopted.id, adopted.revision, { ...f.task, submissionIDs: [f.item.id] });
      assert.equal(completed.status, "completed", completed.diagnostic);
      assert.equal(resumed, submissionTotalSteps(originalWork) - submissionStep(originalWork));
      assert.deepEqual(completed.submissionWork!.receipts.slice(0, originalWork.receipts.length), originalWork.receipts);
      assert.equal(completed.submissionWork!.receipts[0]!.jobID, paid.id, "Original receipt provenance survives without exporting the activity archive");
      assert.deepEqual(store.getJob(paid.id), paid);
      assert.deepEqual(clone.getJob(bad.id).submissionWork, bad.submissionWork);
      assert.deepEqual(store.get(p.id), p, "Portable continuation never edits its source store");
    } finally { clone.close(); }
    const changed = store.note(p.id, p.revision, "A new human constraint changes current evidence", "project");
    let staleCalls = 0;
    const stale = await new DiscoveryService(store, { async analyze() { staleCalls++; return empty(); } })
      .analyze(changed.id, changed.revision, { ...f.task, submissionIDs: [f.item.id] });
    assert.equal(stale.status, "failed"); assert.equal(staleCalls, 0);
    assert.deepEqual(store.getJob(paid.id), paid); assert.deepEqual(store.getJob(bad.id).submissionWork, bad.submissionWork);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

for (const scoped of [false, true]) test(`staged ${scoped ? "scoped" : "new"} answer-derived requirements receive automatic-recording guidance and publish without approval`, async () => {
  const f = fixture(":memory:", "answer", false, 19, !scoped);
  try {
    let reads = 0, checks = 0;
    const original = structuredClone(f.project);
    const output: Analysis = scoped ? { ...f.output(), specificationUpdates: { format: 1, changes: [{
      type: "activate", requirementID: f.project.requirements[0]!.id, sourceIDs: [f.item.appliedSourceID!],
      reason: "Records the selected offline behavior and its acceptance scenario.",
    }] } } : { ...empty(), requirements: [{
      localID: "new:offline", statement: "Save reports offline", rationale: "The user selected offline saving.",
      acceptance: ["A report is saved without a network connection."], epicID: "inbox", sourceIDs: [f.item.appliedSourceID!],
    }], specificationUpdates: { format: 1, changes: [{
      type: "activate", requirementID: "new:offline", sourceIDs: [f.item.appliedSourceID!],
      reason: "Records the selected offline behavior and its acceptance scenario.",
    }] } };
    const done = await new DiscoveryService(f.store, { async analyze(project, { context }) {
      assert.ok(context.manifest.submissionStage, "Exercise the staged path used by the reported jobs");
      const prompt = discoveryPrompt(project, context);
      if (context.manifest.submissionStage.phase === "check") {
        checks++;
        assert.doesNotMatch(prompt, /NEW ANSWER-DERIVED REQUIREMENTS:/, "Never instruct a check to rewrite a frozen paid draft");
        assert.doesNotMatch(prompt, /clicking an option saves only its label/);
        return { submissionCheck: { valid: true, reason: "Exact answer and all scenarios remain compatible." } };
      }
      reads++;
      assert.match(prompt, /clicking an option saves only its label/);
      assert.match(prompt, /CONTINUOUS SPECIFICATION:/);
      assert.match(prompt, /do not ask for another approval merely to transcribe it/);
      assert.match(prompt, /requirements\[\] alone creates an unapproved proposal, even after all conflict checks pass/);
      assert.match(prompt, /ALL acceptance scenarios/);
      assert.match(prompt, /They do NOT widen those inputs' target boundaries/);
      assert.ok(prompt.includes(JSON.stringify([f.item.appliedSourceID!])));
      // Deterministic adapter follows the authoring protocol; not a live fidelity claim.
      return output;
    } }).analyze(f.project.id, f.project.revision, { ...f.task, submissionIDs: [f.item.id], research: false });
    assert.equal(done.status, "completed", done.diagnostic);
    assert.equal(reads, 1, "No extra authoring/model call is added"); assert.ok(checks > 1);
    const current = f.store.get(f.project.id), target = scoped ? current.requirements[0]! : current.requirements.at(-1)!;
    assert.equal(target.status, "accepted"); assert.equal(target.authority?.kind, "answer-derived");
    assert.deepEqual(target.authority?.sourceIDs, [f.item.appliedSourceID]);
    if (!scoped) assert.deepEqual(current.requirements[0], original.requirements[0], "Unrelated legacy proposal is not auto-approved");
    assert.deepEqual(current.sources.filter(s => s.kind === "confirmation"), original.sources.filter(s => s.kind === "confirmation"));
    assert.deepEqual(f.store.get(f.project.id, original.revision), original);
    assert.deepEqual(f.store.execution(f.project.id).history, []);
  } finally { f.store.close(); }
});

for (const kind of ["scoped", "dense-scoped", "large-support", "unscoped", "review"] as const) test(`individual-answer benchmark: ${kind} same-input service comparison`, async () => {
  const noteText = (index: number) => Array.from({ length: kind === "large-support" && index === 71 ? 180 : kind === "dense-scoped" ? 8 : 80 },
    (_, block) => createHash("sha256").update(`answer-path-v1:${index}:${block}`).digest("hex")).join("");
  const f = fixture(":memory:", kind === "review" ? "review" : "answer", kind === "large-support", kind === "dense-scoped" ? 486 : 72, kind === "unscoped", noteText);
  const clone = new ProjectStore(":memory:");
  mkdirSync(resolve(".reqwizit-state/tests"), { recursive: true });
  const directory = mkdtempSync(resolve(".reqwizit-state/tests/answer-path-benchmark-"));
  try {
    const m = submissionMaterials(f.project, f.item, f.task);
    let baseline!: SubmissionPlanningDiagnostic, candidate!: SubmissionPlanningDiagnostic;
    const before = JSON.stringify({ project: f.project, item: f.item });
    const old = planSubmissionStages(m, { proposalFirst: true, checkFirst: false, onPlanning: value => { baseline = value; } });
    const fresh = planSubmissionStages(m, { proposalFirst: true, answerFirst: true, onPlanning: value => { candidate = value; } });
    const plainContext = submissionStageContext(m, fresh, replaySubmissionStages(m, fresh).draft);
    const attributedContext = submissionStageContext(m, fresh, replaySubmissionStages(m, fresh).draft, true);
    assert.deepEqual(attributedContext.data, plainContext.data, "Attribution must not alter any model-visible byte");
    assert.deepEqual(attributedContext.manifest, plainContext.manifest, "Attribution is not a persisted evidence identity");
    assert.equal(plainContext.submissionPacket, undefined, "Packing and replay do not pay for diagnostic attribution");
    assert.equal(JSON.stringify({ project: f.project, item: f.item }), before);
    assert.deepEqual(new Set(old.batches.flat()), new Set(fresh.batches.flat()), "Same complete original inventory");
    for (const w of [old, fresh]) {
      replaySubmissionStages(m, w);
      assert.equal(w.attempts, 0); assert.deepEqual(w.receipts, []);
    }
    if (kind !== "unscoped") {
      assert.equal(candidate.proposal, "selected");
      if (kind !== "review") {
        assert.equal(baseline.proposal, "selected");
        assert.deepEqual(fresh.proposalRead, old.proposalRead, "No evidence or authorization removed from the proposal");
      } else { assert.equal(old.proposalRead, undefined); assert.equal(fresh.proposalRead!.policy, "scoped-review-target-v1"); }
      assert.ok(candidate.contextProbes < baseline.contextProbes * 0.7, `${candidate.contextProbes} vs ${baseline.contextProbes}`);
    } else {
      assert.equal(candidate.proposal, "selected");
      assert.equal(fresh.proposalRead!.policy, "saved-answer-first-v1");
      assert.equal(f.item.answerScope, undefined, "Evidence ordering never invents scoped authority");
      assert.equal(old.proposalRead, undefined, "Historical unscoped reads keep their exact algorithm");
      assert.equal(submissionReadSteps(fresh), 1);
    }
    f.store.connectWorkspace(f.project.id, f.project.revision, directory);
    const adopted = clone.openWorkspace(directory, f.project.model); assert.equal(adopted.revision, f.project.revision);
    const seed = f.store.beginJob(f.project.id, f.project.revision).job; f.store.claimJob(seed.id, Date.now() + 60000);
    f.store.checkpointSubmission(seed.id, old, submissionStageContext(m, old, replaySubmissionStages(m, old).draft).manifest);
    f.store.failJob(seed.id, "interrupted", "Retain baseline layout without spending a model call");
    const results: { requests: number; reads: number; checks: number }[] = [];
    for (const target of [f.store, clone]) {
      const count = { requests: 0, reads: 0, checks: 0 }, checked = new Set<string>();
      const packetTotals = { pinnedRawCharacters: 0, otherRawCharacters: 0, draftRawCharacters: 0, envelopeRawCharacters: 0 };
      const finished = await new DiscoveryService(target, { async analyze(p, options) {
        count.requests++;
        const phase = options.context.manifest.submissionStage!.phase;
        count[phase === "read" ? "reads" : "checks"]++;
        const packet = options.context.submissionPacket!;
        assert.ok(packet); assert.equal(packet.pinnedRecords + packet.otherRecords, options.context.manifest.includedIDs.length);
        for (const key of Object.keys(packetTotals) as (keyof typeof packetTotals)[]) packetTotals[key] += packet[key];
        if (phase === "check") options.context.manifest.includedIDs.forEach(id => checked.add(id));
        return adapter(f).analyze(p, options);
      } }).analyze(f.project.id, f.project.revision, { ...f.task, submissionIDs: [f.item.id], research: false });
      assert.equal(finished.status, "completed", finished.diagnostic);
      assert.deepEqual(finished.result, f.output());
      for (const id of m.evidenceIDs) assert.ok(checked.has(id), "Every original still requires a frozen-draft check");
      assert.deepEqual(finished.discoveryMetrics!.submissionPlanning!.origin, target === clone ? "fresh" : "retained");
      assert.equal(finished.discoveryMetrics!.requests.length, count.requests);
      assert.ok(finished.discoveryMetrics!.requests.every(r => !!r.context.savedResponse));
      assert.ok(finished.discoveryMetrics!.requests.every(r => r.context.savedResponse!.proposalFirst === !!finished.submissionWork!.proposalRead));
      if (target === f.store) assert.deepEqual(finished.submissionWork!.batches, old.batches);
      results.push(count);
      console.log(JSON.stringify({ benchmark: "individual-packet-attribution-v1", fixture: kind, retained: target === f.store, packetTotals,
        limitation: "Pre-encoding JSON characters, not tokens or additive encoded-packet sections; no extra model requests." }));
    }
    assert.ok(results[1]!.requests <= results[0]!.requests, "Do not trade a cheaper local plan for more requests in the benchmark");
    if (kind === "review" || kind === "unscoped") assert.ok(results[1]!.requests <= results[0]!.requests * 0.7, "One-proposal schedules must demonstrate a meaningful actual request reduction");
    console.log(JSON.stringify({ benchmark: "individual-answer-paths-v1", fixture: kind, originals: m.evidenceIDs.length,
      baseline, candidate, actualAdapter: results, limitation: "Deterministic adapter and identical portable project; no live inference or production latency qualification." }));
  } finally { clone.close(); f.store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("target-first review rejects unrelated actions before verification and keeps its spent proposal", async () => {
  const f = fixture();
  try {
    let calls = 0;
    const done = await new DiscoveryService(f.store, { async analyze() {
      calls++; return { ...f.output(), requirements: [{ statement: "Unrelated new feature", rationale: "Not requested",
        acceptance: ["Invent another requirement"], sourceIDs: [f.item.appliedSourceID!], epicID: "inbox" }] };
    } }).analyze(f.project.id, f.project.revision, { ...f.task, submissionIDs: [f.item.id], research: false });
    assert.equal(done.status, "failed"); assert.match(done.diagnostic!, /Target-first reviews/); assert.equal(calls, 1);
    assert.equal(done.submissionWork!.attempts, 1); assert.deepEqual(done.submissionWork!.receipts, []);
    assert.equal(f.store.get(f.project.id).revision, f.project.revision);
  } finally { f.store.close(); }
});

for (const path of ["review", "broad-answer"] as const)
for (const outcome of ["cancelled", "stale", "malformed", "rejected"] as const) test(`one-proposal ${path} retains paid proposal and cannot publish after ${outcome} verification`, async () => {
  const f = path === "review" ? fixture() : fixture(":memory:", "answer", false, 19, true), controller = new AbortController(); let calls = 0;
  try {
    const done = await new DiscoveryService(f.store, { async analyze(_p, { context }) {
      calls++;
      if (context.manifest.submissionStage!.phase === "read") return f.output();
      if (outcome === "cancelled") controller.abort(new Error("Explicitly stop this check"));
      if (outcome === "stale") f.store.note(f.project.id, f.project.revision, "A later human edit invalidates this response", "project");
      if (outcome === "malformed") return f.output();
      return { submissionCheck: { valid: outcome !== "rejected", reason: "Retained exact frozen-draft verification fixture" } };
    } }).analyze(f.project.id, f.project.revision, { ...f.task, submissionIDs: [f.item.id], research: false, signal: controller.signal });
    assert.notEqual(done.status, "completed"); assert.equal(calls, 2);
    assert.equal(done.submissionWork!.proposalRead!.policy, path === "review" ? "scoped-review-target-v1" : "saved-answer-first-v1");
    assert.deepEqual(done.submissionWork!.receipts[0]!.response, f.output());
    assert.equal(done.submissionWork!.attempts, outcome === "stale" ? 0 : 1);
    if (outcome === "stale") {
      assert.equal(done.submissionWork!.receipts.length, 2, "A valid original-revision reply is retained as historical paid work, not current publication authority");
      assert.ok("submissionCheck" in done.submissionWork!.receipts[1]!.response);
    }
    assert.deepEqual(f.store.get(f.project.id).requirements, f.project.requirements, "No partially checked target edit can publish");
  } finally { f.store.close(); }
});

test("linked-question seeds avoid an exact lookup without removing a single mandatory check or expanding scoped targets", () => {
  const f = fixture(":memory:", "answer", false, 19, false, undefined, true, false, true);
  try {
    const m = submissionMaterials(f.project, f.item, f.task), original = JSON.stringify({ project: f.project, item: f.item });
    const before = planSubmissionStages(m, { proposalFirst: true, answerFirst: true });
    let planning!: SubmissionPlanningDiagnostic;
    const after = planSubmissionStages(m, { proposalFirst: true, answerFirst: true, linkedQuestionSupport: true,
      onPlanning: value => { planning = value; } });
    assert.equal(before.proposalRead!.seedPolicy, undefined);
    assert.equal(after.proposalRead!.seedPolicy, "linked-question-originals-v1");
    assert.equal(planning.proposalRecords, after.proposalRead!.recordIDs.length);
    assert.deepEqual(after.batches, before.batches);
    const comparison = f.project.requirements[1]!;
    assert.ok(!before.proposalRead!.recordIDs.includes(comparison.id));
    assert.ok(after.proposalRead!.recordIDs.includes(comparison.id));
    for (const sourceID of comparison.sourceIDs) assert.ok(after.proposalRead!.recordIDs.includes(sourceID));
    assert.deepEqual(f.item.answerScope!.requirementIDs, [f.project.requirements[0]!.id]);
    const simulate = (w: typeof before) => {
      let draft = replaySubmissionStages(m, w).draft, calls = 0, checks = 0;
      const checked = new Set<string>(), job = { id: randomUUID(), expectedRevision: f.project.revision, model: f.project.model } as never;
      while (submissionStep(w) < submissionTotalSteps(w)) {
        const context = submissionStageContext(m, w, draft), isCheck = context.manifest.submissionStage!.phase === "check";
        calls++; w.attempts++;
        if (isCheck) { checks++; context.manifest.includedIDs.forEach(id => checked.add(id)); }
        const response = isCheck ? { submissionCheck: { valid: true, reason: "Full frozen draft compared with every detailed original" } }
          : !context.manifest.includedIDs.includes(comparison.id)
          ? { submissionEvidence: { recordIDs: [comparison.id, ...comparison.sourceIDs.filter(id => !context.manifest.includedIDs.includes(id))] } }
          : f.output();
        ({ draft } = acceptSubmissionStage(m, w, draft, response, job));
      }
      assert.deepEqual(checked, new Set(m.evidenceIDs));
      assert.deepEqual(replaySubmissionStages(m, w).draft, draft);
      return { calls, checks, draft };
    };
    const baseline = simulate(before), candidate = simulate(after);
    assert.equal(candidate.calls, baseline.calls - 1);
    assert.equal(candidate.checks, baseline.checks);
    assert.deepEqual(candidate.draft, baseline.draft);
    assert.equal(JSON.stringify({ project: f.project, item: f.item }), original);
    const tampered = structuredClone(after); tampered.proposalRead!.recordIDs.pop();
    assert.throws(() => replaySubmissionStages(m, tampered), /plan changed|evidence changed/);
    console.log(JSON.stringify({ benchmark: "linked-question-originals-v1", baselineCalls: baseline.calls,
      candidateCalls: candidate.calls, checks: candidate.checks, evidenceRecords: m.evidenceIDs.length, fixtureOnly: true }));
  } finally { f.store.close(); }
});

for (const boundary of ["missing", "oversized", "record-limit"] as const)
test(`linked-question seed falls back whole when support is ${boundary}, keeping exact originals requestable`, () => {
  const f = fixture(":memory:", "answer", false, 19, false, undefined, true, false, true);
  try {
    if (boundary === "oversized") f.project.requirements[1]!.statement = randomBytes(16000).toString("hex");
    if (boundary === "record-limit") f.project.questions[0]!.evidenceIDs!.push(...f.project.sources.map(s => s.id),
      ...Array.from({ length: 65 }, (_, i) => {
        const source = { ...f.project.sources[0]!, id: `seed-original-${i}` };
        f.project.sources.push(source); return source.id;
      }));
    const m = submissionMaterials(f.project, f.item, f.task);
    if (boundary === "missing") {
      // Older bounded inventories can omit a comparison's support. Do not admit
      // a partial seed or manufacture its missing record/read authority.
      const support = f.project.requirements[1]!.sourceIDs.find(id => id !== f.project.sources[0]!.id)!;
      assert.ok(support);
      m.records = m.records.filter(r => r.record.id !== support);
      m.evidenceIDs = m.evidenceIDs.filter(id => id !== support);
    }
    const before = planSubmissionStages(m, { proposalFirst: true, answerFirst: true });
    const after = planSubmissionStages(m, { proposalFirst: true, answerFirst: true, linkedQuestionSupport: true });
    assert.equal(after.proposalRead!.seedPolicy, undefined);
    assert.deepEqual(after.proposalRead, before.proposalRead);
    assert.deepEqual(after.batches, before.batches);
    replaySubmissionStages(m, after);
    assert.ok(submissionStageContext(m, after, replaySubmissionStages(m, after).draft).manifest.omittedIDs.includes(f.project.requirements[1]!.id));
  } finally { f.store.close(); }
});

for (const outcome of ["valid", "cancelled", "malformed", "stale", "rejected"] as const)
test(`fresh service uses linked originals without extra navigation and preserves publication safety: ${outcome}`, async () => {
  const f = fixture(":memory:", "answer", false, 19, false, undefined, true, false, true);
  const controller = new AbortController(); let reads = 0, checks = 0;
  try {
    const done = await new DiscoveryService(f.store, { async analyze(_project, { context }) {
      if (context.manifest.submissionStage!.phase === "read") {
        reads++;
        assert.ok(context.manifest.includedIDs.includes(f.project.requirements[1]!.id));
        for (const id of f.project.requirements[1]!.sourceIDs) assert.ok(context.manifest.includedIDs.includes(id));
        return f.output();
      }
      checks++;
      if (outcome === "cancelled") controller.abort();
      if (outcome === "stale") f.store.note(f.project.id, f.project.revision, "Later human constraint", "project");
      if (outcome === "malformed") return f.output();
      return { submissionCheck: { valid: outcome !== "rejected", reason: "Check all detailed original evidence against the unchanged draft" } };
    } }).analyze(f.project.id, f.project.revision, { ...f.task, submissionIDs: [f.item.id], research: false, signal: controller.signal });
    assert.equal(reads, 1); assert.ok(checks > 0);
    assert.equal(done.submissionWork!.proposalRead!.seedPolicy, "linked-question-originals-v1");
    assert.deepEqual(done.submissionWork!.receipts[0]!.response, f.output());
    if (outcome === "valid") assert.equal(done.status, "completed", done.diagnostic);
    else {
      assert.notEqual(done.status, "completed");
      assert.equal(checks, 1);
      assert.deepEqual(f.store.get(f.project.id).requirements, f.project.requirements, "Never publish a partially checked update");
    }
    assert.deepEqual(f.store.submissions(f.project.id).find(s => s.id === f.item.id)!.answerScope, f.item.answerScope);
  } finally { f.store.close(); }
});

test("long interview chains seed whole answer pairs when the complete evidence tree exceeds the proposal allowance", () => {
  const f = fixture(":memory:", "answer", false, 16, true);
  const { store } = f;
  try {
    const prior = f.project.questions[0]!, notes = f.project.sources.filter(s => s.kind === "note");
    const setup = store.beginJob(f.project.id, f.project.revision).job;
    store.claimJob(setup.id, Date.now() + 60000);
    store.finishJob(setup.id, { ...empty(), questions: [{ text: "Which reports can people save offline?", whyItMatters: "Determine local storage",
      epicID: "inbox", evidenceIDs: [prior.id, prior.sourceID!, notes[0]!.id, notes[1]!.id],
      options: [{ label: "List the reports", consequence: "Choose some" }, { label: "All reports", consequence: "Save every report" }] }] });
    let p = store.get(f.project.id);
    const q = p.questions.at(-1)!;
    const queued = store.enqueue(p.id, { id: randomUUID(), auto: false, research: false, input: { type: "answer",
      questionID: q.id, questionText: q.text, sourceID: null, reviewedRevision: p.revision, answer: { kind: "answer", text: q.options[0]!.label } } });
    store.applyQueued(p.id, [queued.id]);
    p = store.get(p.id);
    const item = store.submissions(p.id).find(s => s.id === queued.id)!;
    const m = submissionMaterials(p, item, { ...f.task, recordIDs: [item.appliedSourceID!, q.id] });
    const baseline = planSubmissionStages(m, { proposalFirst: true, answerFirst: true });
    const w = planSubmissionStages(m, { proposalFirst: true, answerFirst: true, linkedQuestionSupport: true });
    assert.equal(w.proposalRead?.seedPolicy, "linked-answer-pairs-v1");
    assert.deepEqual(w.batches, baseline.batches);
    const draft = replaySubmissionStages(m, w).draft, context = submissionStageContext(m, w, draft);
    for (const id of [prior.id, prior.sourceID!]) assert.ok(context.manifest.includedIDs.includes(id));
    for (const note of notes) assert.ok(context.manifest.omittedIDs.includes(note.id));
    assert.match(discoveryPrompt(p, context), /"possibleLoop":true/);
    const job = store.beginJob(p.id, p.revision).job;
    store.claimJob(job.id, Date.now() + 60000);
    w.attempts++;
    acceptSubmissionStage(m, w, draft, { submissionEvidence: { recordIDs: [notes[0]!.id] } }, job);
    store.checkpointSubmission(job.id, w, submissionStageContext(m, w, draft).manifest);
    store.failJob(job.id, "interrupted", "Paused after paid lookup");
    const state = continuationState(p, store.jobs(p.id), store.submissions(p.id), revision => store.get(p.id, revision));
    const wire = renderWorkspace(p, undefined, state);
    assert.equal(JSON.parse(wire["state.json"]!).formatVersion, 88);
    assert.deepEqual(decodePortable(wire, p.model).continuation.jobs.find(j => j.id === job.id)!.submissionWork, w);
    assert.throws(() => decodePortable({ ...wire, "state.json": JSON.stringify({ ...JSON.parse(wire["state.json"]!), formatVersion: 87 }) }, p.model), /format 88/);
  } finally { store.close(); }
});

test("linked-question checkpoints survive reopen and portable recovery without repeating a paid proposal; future seed policy rolls back upgrade", async () => {
  const directory = mkdtempSync(resolve(".reqwizit-state/tests/seed-upgrade-")), file = join(directory, "state.sqlite");
  const f = fixture(file, "answer", false, 19, false, undefined, true, false, true);
  let store = f.store;
  try {
    const m = submissionMaterials(f.project, f.item, f.task);
    const w = planSubmissionStages(m, { proposalFirst: true, answerFirst: true, linkedQuestionSupport: true });
    const job = store.beginJob(f.project.id, f.project.revision).job; store.claimJob(job.id, Date.now() + 60000);
    w.attempts++;
    acceptSubmissionStage(m, w, replaySubmissionStages(m, w).draft, f.output(), job);
    store.checkpointSubmission(job.id, w, submissionStageContext(m, w, f.output()).manifest);
    store.failJob(job.id, "interrupted", "Paid proposal retained for explicit continuation");
    const paid = store.getJob(job.id);
    store.close();
    const db = new Database(file);
    const payload = (db.prepare("SELECT payload FROM jobs WHERE id=?").get(job.id) as { payload: string }).payload;
    const future = JSON.parse(payload); future.submissionWork.proposalRead.seedPolicy = "future-seed";
    const futurePayload = JSON.stringify(future);
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(futurePayload, job.id);
    db.exec("DELETE FROM migration_history WHERE version>=120; DROP INDEX startup_jobs_submission_seed_policy; PRAGMA user_version=119;");
    db.close();
    assert.throws(() => new ProjectStore(file), /literal|seed/i);
    const failed = new Database(file);
    assert.equal(failed.pragma("user_version", { simple: true }), 119);
    assert.equal(failed.prepare("SELECT 1 FROM migration_history WHERE version=120").get(), undefined);
    assert.equal((failed.prepare("SELECT payload FROM jobs WHERE id=?").get(job.id) as { payload: string }).payload, futurePayload);
    failed.prepare("UPDATE jobs SET payload=? WHERE id=?").run(payload, job.id); failed.close();
    for (let i = 0; i < 2; i++) {
      store = new ProjectStore(file); assert.deepEqual(store.getJob(job.id), paid); store.close();
    }
    store = new ProjectStore(file);
    const project = store.get(f.project.id);
    const continuation = continuationState(project, store.jobs(project.id), store.submissions(project.id), revision => store.get(project.id, revision));
    const wire = renderWorkspace(project, undefined, continuation);
    assert.equal(JSON.parse(wire["state.json"]!).formatVersion, 86);
    assert.deepEqual(decodePortable(wire, project.model).continuation.jobs.find(j => j.id === job.id)!.submissionWork, w);
    const old = { ...wire, "state.json": JSON.stringify({ ...JSON.parse(wire["state.json"]!), formatVersion: 85 }) };
    assert.throws(() => decodePortable(old, project.model), /format 86/);
    let checks = 0;
    const done = await new DiscoveryService(store, { async analyze(_project, { context }) {
      assert.equal(context.manifest.submissionStage!.phase, "check"); checks++;
      return { submissionCheck: { valid: true, reason: "Retained frozen draft checked against this entire original batch" } };
    } }).analyze(project.id, project.revision, { ...f.task, submissionIDs: [f.item.id], research: false });
    assert.equal(done.status, "completed", done.diagnostic); assert.ok(checks > 0);
    assert.deepEqual(done.submissionWork!.receipts[0], w.receipts[0]);
    assert.deepEqual(store.getJob(job.id), paid);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("saved-answer-first missing originals require exact lookup without crediting an omitted read or widening permissions", () => {
  const f = fixture(":memory:", "answer", false, 19, true);
  try {
    const m = submissionMaterials(f.project, f.item, f.task);
    const w = planSubmissionStages(m, { proposalFirst: true, answerFirst: true });
    let draft = replaySubmissionStages(m, w).draft;
    const before = submissionStageContext(m, w, draft), omitted = before.manifest.omittedIDs[0]!;
    assert.ok(omitted); assert.equal(w.proposalRead!.policy, "saved-answer-first-v1");
    assert.equal(f.item.answerScope, undefined);
    const bad = f.output();
    bad.pendingChanges!.changes[0]!.sourceIDs = [omitted];
    w.attempts++;
    assert.throws(() => acceptSubmissionStage(m, w, draft, bad, { id: randomUUID(), expectedRevision: f.project.revision, model: f.project.model } as never));
    assert.equal(w.receipts.length, 0); assert.equal(w.attempts, 1);
    w.attempts++;
    const job = { id: randomUUID(), expectedRevision: f.project.revision, model: f.project.model } as never;
    ({ draft } = acceptSubmissionStage(m, w, draft, { submissionEvidence: { recordIDs: [omitted] } }, job));
    assert.equal(submissionStep(w), 0);
    assert.equal(w.attempts, 2);
    const detailed = submissionStageContext(m, w, draft);
    assert.ok(detailed.manifest.includedIDs.includes(omitted));
    assert.deepEqual(new Set([...detailed.manifest.includedIDs, ...detailed.manifest.omittedIDs]), new Set(m.evidenceIDs));
    assert.equal(w.receipts.length, 1);
  } finally { f.store.close(); }
});

for (const broad of [false, true])
test(`individual ${broad ? "broad" : "scoped"} proposal diagnostics preserve fallback for omitted, excessive or oversized support`, () => {
  for (const kind of ["support-unavailable", "record-limit", "context-limit"] as const) {
    const f = fixture(":memory:", "answer", false, kind === "record-limit" ? 513 : 19, broad,
      kind === "record-limit" ? i => `Exact distinct human source ${i}` : undefined);
    try {
      let m = submissionMaterials(f.project, f.item, f.task);
      if (kind === "support-unavailable") {
        const support = f.project.sources.find(s => s.kind === "note")!;
        f.project.requirements[0]!.sourceIDs.push(support.id);
        m = submissionMaterials(f.project, f.item, f.task);
        // Simulates the exact older projection lacking a target-owned original;
        // the dispatch service separately adopts target-originals-v1 for this gap.
        m.evidenceIDs = m.evidenceIDs.filter(id => id !== support.id);
        m.records = m.records.filter(r => r.record.id !== support.id);
      } else {
        f.project.requirements[0]!.sourceIDs.push(...f.project.sources.filter(s => s.kind === "note").map(s => s.id));
        m = submissionMaterials(f.project, f.item, f.task);
      }
      const before = JSON.stringify({ project: f.project, item: f.item }); let diagnostic!: SubmissionPlanningDiagnostic;
      const work = planSubmissionStages(m, { proposalFirst: true, answerFirst: broad, onPlanning: value => { diagnostic = value; } });
      assert.equal(diagnostic.proposal, kind); assert.equal(work.proposalRead, undefined);
      assert.equal(diagnostic.proposalPolicy, null); assert.equal(work.attempts, 0); assert.deepEqual(work.receipts, []);
      assert.equal(JSON.stringify({ project: f.project, item: f.item }), before);
      if (kind === "context-limit") assert.ok(diagnostic.proposalCharacters! > 96000);
      if (kind === "record-limit") assert.ok(diagnostic.proposalRecords! > 512);
    } finally { f.store.close(); }
  }
});

test("100 to 101 preserves a paid broad all-read layout and never replaces it with a one-proposal schedule", async () => {
  mkdirSync(resolve(".reqwizit-state/tests"), { recursive: true });
  const directory = mkdtempSync(resolve(".reqwizit-state/tests/broad-paid-upgrade-")), file = join(directory, "state.sqlite");
  const f = fixture(file, "answer", false, 19, true); let store = f.store;
  try {
    const m = submissionMaterials(f.project, f.item, f.task), w = planSubmissionStages(m);
    assert.ok(w.batches.length > 1); assert.equal(w.proposalRead, undefined);
    const job = store.beginJob(f.project.id, f.project.revision).job; store.claimJob(job.id, Date.now() + 60000);
    w.attempts++;
    const { draft } = acceptSubmissionStage(m, w, replaySubmissionStages(m, w).draft, f.output(), job);
    store.checkpointSubmission(job.id, w, submissionStageContext(m, w, draft).manifest);
    store.pauseSubmission(job.id, "Retain the original paid broad schedule");
    const saved = store.getJob(job.id);
    store.close();
    const old = new Database(file);
    const payload = (old.prepare("SELECT payload FROM jobs WHERE id=?").get(job.id) as { payload: string }).payload;
    old.exec("DELETE FROM migration_history WHERE version>=101; PRAGMA user_version=100;"); old.close();
    for (let reopen = 0; reopen < 2; reopen++) {
      store = new ProjectStore(file);
      assert.deepEqual(store.getJob(job.id), saved);
      const check = new Database(file, { readonly: true });
      assert.equal(check.pragma("user_version", { simple: true }), databaseSchemaVersion);
      assert.equal((check.prepare("SELECT payload FROM jobs WHERE id=?").get(job.id) as { payload: string }).payload, payload);
      check.close();
      if (!reopen) store.close();
    }
    const finished = await new DiscoveryService(store, adapter(f)).analyze(f.project.id, f.project.revision,
      { ...f.task, submissionIDs: [f.item.id], research: false });
    assert.equal(finished.status, "completed", finished.diagnostic);
    assert.equal(finished.submissionWork!.proposalRead, undefined);
    assert.equal(finished.submissionWork!.planKey, w.planKey);
    assert.deepEqual(finished.submissionWork!.receipts[0], w.receipts[0]);
  } finally { try { store.close(); } catch { /* Already closed after failed startup. */ } rmSync(directory, { recursive: true, force: true }); }
});

for (const path of ["review", "broad-answer"] as const)
test(`one-proposal ${path} upgrade preserves paid layouts, rolls back future policies and resumes portable checks`, async () => {
  mkdirSync(resolve(".reqwizit-state/tests"), { recursive: true });
  const directory = mkdtempSync(resolve(".reqwizit-state/tests/review-proposal-upgrade-")), file = join(directory, "state.sqlite");
  const f = path === "review" ? fixture(file) : fixture(file, "answer", false, 19, true), clone = new ProjectStore(":memory:"); let store = f.store;
  const policy = path === "review" ? "scoped-review-target-v1" : "saved-answer-first-v1";
  const priorVersion = path === "review" ? 95 : 100, portableVersion = path === "review" ? 65 : 69;
  try {
    const job = store.beginJob(f.project.id, f.project.revision).job; store.claimJob(job.id, Date.now() + 60000);
    const measurement = new DiscoveryMeasurement(value => store.saveDiscoveryMetrics(job.id, value));
    const paused = await runSubmissionStages(store, adapter(f), f.project, job, f.item, f.task,
      { signal: new AbortController().signal, research: false, limits: { requests: 1, durationMs: 60000 }, measurement });
    measurement.finish();
    assert.equal(paused.status, "interrupted"); assert.equal(paused.submissionWork!.proposalRead!.policy, policy);
    const saved = store.getJob(job.id), rowsBefore = store.history(f.project.id).map(r => store.get(f.project.id, r.revision));
    store.close(); const db = new Database(file);
    const payload = (db.prepare("SELECT payload FROM jobs WHERE id=?").get(job.id) as { payload: string }).payload;
    const future = JSON.parse(payload); future.submissionWork.proposalRead.policy = "future-review-proposal";
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(future), job.id);
    db.exec(`DELETE FROM migration_history WHERE version>${priorVersion}; PRAGMA user_version=${priorVersion};`); db.close();
    assert.throws(() => new ProjectStore(file));
    const repair = new Database(file);
    assert.equal(repair.pragma("user_version", { simple: true }), priorVersion);
    assert.equal(repair.prepare("SELECT 1 FROM migration_history WHERE version=?").get(priorVersion + 1), undefined);
    assert.equal((repair.prepare("SELECT payload FROM jobs WHERE id=?").get(job.id) as { payload: string }).payload, JSON.stringify(future));
    repair.prepare("UPDATE jobs SET payload=? WHERE id=?").run(payload, job.id); repair.close();
    for (let i = 0; i < 2; i++) {
      store = new ProjectStore(file); assert.deepEqual(store.getJob(job.id), saved);
      assert.deepEqual(store.history(f.project.id).map(r => store.get(f.project.id, r.revision)), rowsBefore);
      if (i === 0) store.close();
    }
    const p = store.get(f.project.id), wire = renderWorkspace(p, undefined, continuationState(p, store.jobs(p.id), store.submissions(p.id), revision => store.get(p.id, revision)));
    const state = JSON.parse(wire["state.json"]!);
    assert.equal(state.formatVersion, portableVersion);
    assert.throws(() => decodePortable({ ...wire, "state.json": JSON.stringify({ ...state, formatVersion: portableVersion - 1 }) }, p.model),
      new RegExp(`format ${portableVersion}`));
    const folder = join(directory, "portable"); mkdirSync(folder); store.connectWorkspace(p.id, p.revision, folder);
    clone.openWorkspace(folder, p.model);
    for (const target of [store, clone]) {
      const finished = await new DiscoveryService(target, { async analyze(_p, { context }) {
        assert.equal(context.manifest.submissionStage!.phase, "check", "Never repeat the paid proposal after reopen/clone");
        return { submissionCheck: { valid: true, reason: "All mandatory originals checked against retained review proposal" } };
      } }).analyze(p.id, p.revision, { ...f.task, submissionIDs: [f.item.id], research: false });
      assert.equal(finished.status, "completed", finished.diagnostic);
      assert.deepEqual(finished.submissionWork!.receipts[0], saved.submissionWork!.receipts[0]);
    }
  } finally { clone.close(); try { store.close(); } catch { /* Failed startup closed the original. */ } rmSync(directory, { recursive: true, force: true }); }
});

test("shared historical storage preserves paid staged continuation and portable evidence without repeating reads", async () => {
  mkdirSync(resolve(".reqwizit-state/tests"), { recursive: true });
  const directory = mkdtempSync(resolve(".reqwizit-state/tests/shared-paid-history-")), file = join(directory, "state.sqlite"), f = fixture(file);
  let store = f.store;
  try {
    const job = store.beginJob(f.project.id, f.project.revision).job; store.claimJob(job.id, Date.now() + 60000);
    const paused = await runSubmissionStages(store, adapter(f), f.project, job, f.item, f.task,
      { signal: new AbortController().signal, research: false, limits: { requests: 1, durationMs: 60000 } });
    assert.equal(paused.status, "interrupted", paused.diagnostic); assert.equal(paused.submissionWork!.receipts.length, 1);
    const originals = store.history(f.project.id).map(r => store.get(f.project.id, r.revision));
    store.close();
    const compact = new Database(file);
    try { while (compactRevisionBatch(compact)) {} enableRevisionStorage(compact); assert.equal(verifyRevisionStorage(compact), originals.length); }
    finally { compact.close(); }
    store = new ProjectStore(file);
    for (const p of originals) assert.deepEqual(store.get(p.id, p.revision), p);
    assert.deepEqual(store.getJob(paused.id), paused);
    const materials = submissionMaterials(f.project, f.item, paused.submissionWork!.task, undefined, paused.submissionWork!.supportPolicy);
    const expected = submissionStageContext(materials, paused.submissionWork!, replaySubmissionStages(materials, paused.submissionWork!).draft).manifest;
    let first = true;
    const completed = await new DiscoveryService(store, { async analyze(p, options) {
      if (first) { first = false; assert.deepEqual(options.context.manifest.includedIDs, expected.includedIDs); assert.equal(options.context.manifest.submissionStage!.step, expected.submissionStage!.step); }
      return adapter(f).analyze(p, options);
    } }).analyze(f.project.id, f.project.revision, { ...f.task, submissionIDs: [f.item.id], research: false });
    assert.equal(completed.status, "completed", completed.diagnostic);
    assert.deepEqual(completed.submissionWork!.receipts[0], paused.submissionWork!.receipts[0]);
    const current = store.get(f.project.id), wire = renderWorkspace(current, undefined, continuationState(current, store.jobs(current.id), store.submissions(current.id), r => store.get(current.id, r)));
    assert.deepEqual(decodePortable(wire, current.model).continuation.jobs.find(j => j.id === completed.id)!.submissionWork, completed.submissionWork);
  } finally { try { store.close(); } catch { /* Already closed after a failed reopen. */ } rmSync(directory, { recursive: true, force: true }); }
});

async function inlineConflict(file = ":memory:", omitRequirementID = false, uncited = false) {
  const f = fixture(file, "answer");
  f.project = f.store.note(f.project.id, f.project.revision, "Earlier rule: reports require a network connection.", "inbox");
  const earlier = f.project.sources.at(-1)!;
  f.task.recordIDs.push(earlier.id);
  const blocked = await new DiscoveryService(f.store, { async analyze(_p, { context }) {
    return context.manifest.submissionStage!.phase === "check"
      ? { submissionCheck: { valid: false, reason: uncited
        ? "The draft keeps a player dead until they choose to return and requires a living partner and safe arrival. The accepted beacon rule says a player who dies returns to the latest beacon in the same unfinished mission. The saved answer chooses the beacon location but does not resolve whether those extra conditions override that rule."
        : `Requirement ${omitRequirementID ? "acceptance scenario" : f.project.requirements[0]!.id} and earlier answer ${earlier.id} conflict. Choose which rule applies.` } }
      : f.output();
  } }).analyze(f.project.id, f.project.revision, { ...f.task, submissionIDs: [f.item.id], research: false });
  assert.equal(blocked.status, "failed", blocked.diagnostic);
  f.item.jobID = blocked.id; f.item.status = "needs-attention"; f.store.saveSubmission(f.item);
  const view = f.store.submissionConflictView(f.project, blocked); assert.ok(view, JSON.stringify({ blocked, item: f.item }));
  return { ...f, blocked, view, earlier };
}

test("new decision proposals load a named competing source outside target support while historical paid proposals replay unchanged", async () => {
  const f = await inlineConflict();
  try {
    const saved = f.store.resolveSavedResponse(f.project.id, f.project.revision, randomUUID(), f.blocked.id, f.view.key,
      { kind: "custom", text: "Save offline; replace only the conflicting network requirement." });
    const p = f.store.get(f.project.id), item = f.store.submissions(p.id).find(s => s.id === f.item.id)!;
    const task = { ...f.task, recordIDs: [...new Set([...f.task.recordIDs.filter(id => id !== f.earlier.id),
      saved.resolution.sourceID, ...saved.resolution.requirementIDs])] };
    const m = submissionMaterials(p, item, task, undefined, "target-originals-v1");
    const old = planSubmissionStages(m, { proposalFirst: true, answerFirst: true, decisionSupport: false });
    const fresh = planSubmissionStages(m, { proposalFirst: true, answerFirst: true });
    assert.ok(old.proposalRead); assert.equal(old.proposalRead.decisionSupport, undefined);
    assert.ok(!old.proposalRead.recordIDs.includes(f.earlier.id), "Reproduce the original late-discovered comparison");
    assert.equal(fresh.proposalRead!.decisionSupport, "decision-lineage-v1");
    assert.ok(fresh.proposalRead!.recordIDs.includes(f.earlier.id), "The human-named original is detailed before freezing a draft");
    assert.deepEqual(fresh.task, old.task, "Read-only comparison support never widens write targets");
    assert.deepEqual(new Set(fresh.batches.flat()), new Set(old.batches.flat()), "All mandatory evidence remains scheduled");
    const j = f.store.beginJob(p.id, p.revision).job; f.store.claimJob(j.id, Date.now() + 60000);
    old.attempts = 1;
    const before = submissionStageContext(m, old, replaySubmissionStages(m, old).draft);
    acceptSubmissionStage(m, old, replaySubmissionStages(m, old).draft, f.output(), j);
    const paid = structuredClone(old);
    replaySubmissionStages(m, submissionWorkSchema.parse(old));
    assert.deepEqual(old, paid);
    assert.equal(old.receipts[0]!.contextKey, createHash("sha256").update(JSON.stringify(before.data)).digest("hex"));
    const changed = structuredClone(fresh); delete changed.proposalRead!.decisionSupport;
    assert.throws(() => replaySubmissionStages(m, changed), /stage plan changed/);
    assert.throws(() => submissionWorkSchema.parse({ ...fresh, proposalRead: { ...fresh.proposalRead, decisionSupport: "future" } }));
  } finally { f.store.close(); }
});

test("staged question schema requires an explicit same-feature target branch and keeps shared questions broad", () => {
  const f = fixture(":memory:", "answer", false, 0, false, undefined, true);
  try {
    const p = structuredClone(f.project), first = p.requirements[0]!, other = p.requirements[1]!;
    other.epicID = "project";
    const ids = [first.id, other.id];
    const schema = questionTargetDispatchSchema(p, submissionDraftSchema.shape.questions.element, ids, ["project", "inbox"]);
    const q = { text: "Which condition applies to return?", whyItMatters: "Reconcile the exact rules", evidenceIDs: ids,
      options: [{ label: "Wait", consequence: "Keep waiting" }, { label: "Alternative", consequence: "Use the alternative" }] };
    const mixed = { ...q, updateTargets: { format: 1, requirementIDs: ids } };
    assert.equal(schema.safeParse(mixed).success, false, "The reported omitted-feature/mixed-target shape is not advertised");
    assert.equal(schema.safeParse({ ...mixed, epicID: "project" }).success, false);
    assert.equal(schema.safeParse({ ...mixed, epicID: "inbox" }).success, false);
    assert.equal(schema.safeParse({ ...q, epicID: "project" }).success, true, "Evidence links do not require restrictive target metadata");
    assert.equal(schema.safeParse(q).success, true, "Legacy broad question output remains supported");
    const targeted = { ...q, epicID: "inbox", updateTargets: { format: 1, requirementIDs: [first.id] } };
    assert.equal(schema.safeParse(targeted).success, true);
    assert.equal(schema.safeParse({ ...targeted, evidenceIDs: [other.id] }).success, false);
    assert.equal(schema.safeParse({ ...targeted, updateTargets: { format: 1, requirementIDs: [other.id] } }).success, false);
    assert.equal(schema.safeParse({ ...targeted, updateTargets: { format: 1, requirementIDs: [first.id, first.id] } }).success, false);
    const restricted = questionTargetDispatchSchema(p, submissionDraftSchema.shape.questions.element, ids, ["project", "inbox"], new Set([other.id]));
    assert.equal(restricted.safeParse(targeted).success, false, "Input write boundaries are not widened by the schema");
    const before = JSON.stringify(zodToJsonSchema(schema, { $refStrategy: "none" }));
    assert.equal((before.match(/"whyItMatters":/g) ?? []).length, 1, "The question body is not repeated in each metadata branch");
    for (let i = 0; i < 1000; i++) {
      p.epics.push({ ...p.epics[1]!, id: `extra-area-${i}` });
      p.requirements.push({ ...first, id: `extra-rule-${i}`, epicID: `extra-area-${i}` });
    }
    const after = JSON.stringify(zodToJsonSchema(questionTargetDispatchSchema(p, submissionDraftSchema.shape.questions.element,
      ids, p.epics.map(e => e.id)), { $refStrategy: "none" }));
    assert.equal(after, before, "A growing omitted project inventory adds no prompt/schema bytes");
  } finally { f.store.close(); }
});

test("explicit retry corrects question target metadata while preserving five spent attempts and the original eight-request ceiling", async () => {
  const f = fixture(); let badCalls = 0, requests = 0;
  try {
    const bad = { ...f.output(), questions: [{ text: "Which return condition should apply?", whyItMatters: "Retain the decision",
      epicID: "project", evidenceIDs: [f.project.requirements[0]!.id],
      updateTargets: { format: 1 as const, requirementIDs: [f.project.requirements[0]!.id] },
      options: [{ label: "Wait", consequence: "Wait" }, { label: "Alternative", consequence: "Alternative" }] }] };
    const service = new DiscoveryService(f.store, { async analyze(_p, { context }) {
      requests++;
      if (requests <= 2) return { submissionEvidence: { recordIDs: [context.manifest.omittedIDs[0]!] } };
      badCalls++;
      if (badCalls > 1) {
        assert.equal(context.submissionQuestionTargetCorrection, true);
        assert.match(discoveryPrompt(_p, context), /QUESTION TARGET PROTOCOL CORRECTION/);
      }
      return bad;
    } });
    let failed!: import("../core/model.js").Job;
    for (let i = 0; i < 3; i++) {
      failed = await service.analyze(f.project.id, f.project.revision, { ...f.task, submissionIDs: [f.item.id], research: false });
      assert.equal(failed.status, "failed"); assert.equal(failed.diagnostic, questionUpdateTargetsErrorMessage);
      assert.equal(failed.submissionWork!.attempts, i + 3); assert.equal(failed.submissionWork!.receipts.length, 2);
      f.item.status = "needs-attention"; f.item.jobID = failed.id; f.store.saveSubmission(f.item);
      if (i === 1) f.store.extendSubmissionAllowance(f.project.id, f.project.revision, f.item.id, failed.id);
    }
    assert.equal(badCalls, 3, "One rejected output per explicit action; no hidden automatic retries");
    assert.equal(requests, 5, "Two paid exact lookups plus three rejected drafts remain charged");
    const retained = structuredClone(failed); let reads = 0, checks = 0;
    const done = await new DiscoveryService(f.store, { async analyze(p, { context }) {
      if (context.manifest.submissionStage!.phase === "check") {
        checks++; return { submissionCheck: { valid: true, reason: "All original evidence checked" } };
      }
      reads++;
      assert.equal(context.submissionQuestionTargetCorrection, true);
      assert.ok(!("submissionQuestionTargetCorrection" in (context.data as object)), "Advice is not persisted evidence");
      for (const r of failed.submissionWork!.receipts) if ("submissionEvidence" in r.response)
        for (const id of r.response.submissionEvidence.recordIDs) assert.ok(context.manifest.includedIDs.includes(id), "Never repeat an accepted evidence lookup");
      const prompt = discoveryPrompt(p, context);
      assert.match(prompt, /shared\/project or cross-feature question MUST OMIT updateTargets/);
      assert.match(prompt, /epicID MUST be explicitly supplied/);
      return { ...bad, questions: bad.questions.map(q => ({ ...q, epicID: "inbox" })) };
    } }).analyze(f.project.id, f.project.revision, { ...f.task, submissionIDs: [f.item.id], research: false });
    assert.equal(done.status, "completed", done.diagnostic); assert.equal(reads, 1); assert.ok(checks > 0);
    assert.equal(done.submissionWork!.receipts.find(r => "questions" in r.response)!.attempt, 6, "The accepted correction does not reset five paid requests");
    assert.deepEqual(done.submissionWork!.receipts.slice(0, 2), failed.submissionWork!.receipts);
    assert.equal(done.submissionWork!.allowanceExtensions!.length, 1);
    assert.equal(submissionRequestLimit(done.submissionWork!, 0), 8);
    assert.equal(done.submissionWork!.planKey, failed.submissionWork!.planKey);
    assert.deepEqual(f.store.getJob(failed.id), retained);
    const current = f.store.get(f.project.id);
    assert.deepEqual(current.sources, f.project.sources, "No human input or decisions were replaced");
    assert.deepEqual(current.questions.at(-1)!.updateTargets?.requirementIDs, [f.project.requirements[0]!.id]);
  } finally { f.store.close(); }
});

test("a single saved requirement target can be resolved when the blocker cites only the earlier answer UUID", async () => {
  const f = await inlineConflict(":memory:", true);
  try {
    assert.equal(f.view.reason.includes(f.project.requirements[0]!.id), false);
    assert.deepEqual(f.view.requirements.map(r => r.id), [f.project.requirements[0]!.id]);
    const original = structuredClone(f.blocked);
    const withoutCitation = structuredClone(f.blocked);
    const response = withoutCitation.submissionWork!.receipts.at(-1)!.response;
    assert.ok("submissionCheck" in response);
    response.submissionCheck.reason = "Review failed due to a technical error.";
    const neutral = savedResponseConflict(f.project, f.item, withoutCitation);
    assert.equal(neutral?.clarificationOnly, true, "Uncited technical prose must not manufacture conflict choices");
    assert.deepEqual(neutral.sources, []);
    const ambiguous = structuredClone(f.project), job = structuredClone(f.blocked);
    const extra = { ...structuredClone(ambiguous.requirements[0]!), id: randomUUID() };
    ambiguous.requirements.push(extra); job.submissionWork!.task.recordIDs.push(extra.id); job.context!.includedIDs.push(extra.id);
    job.submissionWork!.batches[0]!.push(extra.id);
    ambiguous.questions[0]!.evidenceIDs = [];
    assert.equal(savedResponseConflict(ambiguous, { ...f.item, answerScope: undefined }, job), undefined, "Multiple targets without exact citations or explicit scope cannot be guessed");
    const scoped = { ...f.item, answerScope: { format: 1 as const, questionID: f.project.questions[0]!.id,
      requirementIDs: [f.project.requirements[0]!.id] } };
    const uncitedJob = structuredClone(job);
    const last = uncitedJob.submissionWork!.receipts.at(-1)!.response;
    assert.ok("submissionCheck" in last); last.submissionCheck.reason = "The saved answer does not settle whether the extra conditions apply.";
    assert.equal(savedResponseConflict(ambiguous, scoped, uncitedJob)?.clarificationOnly, true,
      "An explicit single-target answer scope is not made ambiguous by supporting requirements");
    const saved = f.store.resolveSavedResponse(f.project.id, f.project.revision, randomUUID(), f.blocked.id, f.view.key,
      { kind: "source", recordID: f.earlier.id });
    assert.deepEqual(saved.resolution.requirementIDs, [f.project.requirements[0]!.id]);
    assert.deepEqual(f.store.getJob(f.blocked.id), original);
    assert.deepEqual(f.store.get(f.project.id).requirements, f.project.requirements);
  } finally { f.store.close(); }
});

test("legacy question-only task exposes a durable decision across original packets and explicitly selected rules", async () => {
  const f = fixture(":memory:", "answer", false, 19, false, undefined, true);
  try {
    // Simulate a saved answer predating captured answer scopes. Keep its exact
    // question link, but the old task pins only the question and human source.
    delete f.item.answerScope; f.store.saveSubmission(f.item);
    const target = f.project.requirements[0]!, other = f.project.requirements[1]!;
    const task = { ...f.task, recordIDs: [f.item.appliedSourceID!, f.project.questions[0]!.id] };
    const blocked = await new DiscoveryService(f.store, { async analyze(_p, { context }) {
      return context.manifest.submissionStage!.phase === "read" ? empty() : {
        submissionCheck: { valid: context.manifest.includedIDs.includes(target.id), reason: "The return location conflicts with an earlier rule. Decide which rule applies." },
      };
    } }).analyze(f.project.id, f.project.revision, { ...task, submissionIDs: [f.item.id], research: false });
    assert.equal(blocked.status, "failed", blocked.diagnostic);
    assert.ok(!blocked.context!.includedIDs.includes(target.id), "The last check is not the target's packet");
    f.item.status = "saved"; f.item.jobID = blocked.id; f.store.saveSubmission(f.item);
    const view = f.store.submissionConflictView(f.project, blocked)!; assert.ok(view);
    assert.equal(view.clarificationOnly, true); assert.deepEqual(view.requirements.map(r => r.id), [target.id]);
    assert.ok(view.relatedRequirements?.some(r => r.id === other.id));
    const unrelatedEdit = structuredClone(f.project); unrelatedEdit.revision++;
    unrelatedEdit.requirements[1]!.statement = "A later unrelated revision of the other rule";
    const stillAvailable = f.store.submissionConflictView(unrelatedEdit, blocked)!;
    assert.ok(stillAvailable, "An optional candidate changing cannot hide the original decision");
    assert.equal(stillAvailable.unavailableRelatedRequirements, 1);
    assert.ok(!stillAvailable.relatedRequirements?.some(r => r.id === other.id));
    const requestID = randomUUID(), choice = { kind: "custom" as const, text: "Both selected rules use offline return; no network is required." };
    const ids = [target.id, other.id];
    assert.throws(() => f.store.resolveSavedResponse(f.project.id, f.project.revision, requestID, blocked.id, view.key, choice, [other.id]), /original requirement target/);
    assert.throws(() => f.store.resolveSavedResponse(f.project.id, f.project.revision, requestID, blocked.id, view.key, choice, [target.id, randomUUID()]), /requirements shown/);
    assert.throws(() => f.store.resolveSavedResponse(f.project.id, f.project.revision, requestID, blocked.id, view.key, choice, [target.id, target.id]));
    const saved = f.store.resolveSavedResponse(f.project.id, f.project.revision, requestID, blocked.id, view.key, choice, ids);
    assert.deepEqual(saved.resolution.requirementIDs, ids); assert.deepEqual(saved.resolution.supersededRecordIDs, ids);
    assert.equal(f.store.resolveSavedResponse(f.project.id, f.project.revision, requestID, blocked.id, view.key, choice, ids).reused, true);
    assert.throws(() => f.store.resolveSavedResponse(f.project.id, f.project.revision, requestID, blocked.id, view.key, choice, [target.id]), /different requirements/);
    const current = f.store.get(f.project.id), seen = new Set<string>();
    const result = await new DiscoveryService(f.store, { async analyze(_p, { context }) {
      if (context.manifest.submissionStage!.phase === "read") return empty();
      context.manifest.includedIDs.forEach(id => seen.add(id));
      return { submissionCheck: { valid: true, reason: "Checked both selected rules against the explicit decision" } };
    } }).analyze(current.id, current.revision, { ...task, submissionIDs: [f.item.id], research: false });
    assert.equal(result.status, "completed", result.diagnostic);
    for (const id of [...blocked.submissionWork!.batches.flat(), saved.resolution.sourceID]) assert.ok(seen.has(id));
    assert.deepEqual(f.store.getJob(blocked.id), blocked, "Never alter paid original stages or failed verdicts");
    const item = f.store.submissions(current.id).find(s => s.id === f.item.id)!;
    assert.deepEqual(item.input, f.item.input);
    const p = f.store.get(current.id), wire = renderWorkspace(p, undefined, continuationState(p, f.store.jobs(p.id), f.store.submissions(p.id), rev => f.store.get(p.id, rev)));
    assert.deepEqual(decodePortable(wire, p.model).continuation.submissions.find(s => s.id === item.id)!.resolutions, item.resolutions);
  } finally { f.store.close(); }
});

async function narrowSavedDecision(cited: boolean, crossFeature = false, file = ":memory:") {
  const f = fixture(file, "answer", false, 0, false, undefined, true, crossFeature);
  delete f.item.answerScope; f.store.saveSubmission(f.item);
  const task = { ...f.task, recordIDs: [f.item.appliedSourceID!, f.project.questions[0]!.id] };
  const reject = async (reason: string) => {
    const p = f.store.get(f.project.id), item = f.store.submissions(p.id).find(s => s.id === f.item.id)!;
    const j = f.store.beginJob(p.id, p.revision).job; f.store.claimJob(j.id, Date.now() + 60000);
    await assert.rejects(runSubmissionStages(f.store, { async analyze(_p, { context }) {
      return context.manifest.submissionStage!.phase === "read" ? empty() : { submissionCheck: { valid: false, reason } };
    } }, p, j, item, task, { signal: new AbortController().signal, research: false }), /Saved-response follow-up blocked/);
    f.store.failJob(j.id, "failed", reason); item.status = "needs-attention"; item.jobID = j.id; f.store.saveSubmission(item);
    return f.store.getJob(j.id);
  };
  const first = await reject("The return rule needs a decision.");
  const view = f.store.submissionConflictView(f.project, first)!; assert.ok(view);
  const decision = f.store.resolveSavedResponse(f.project.id, f.project.revision, randomUUID(), first.id, view.key,
    { kind: "custom", text: "Return offline at the shared return point." });
  const blocked = await reject(cited
    ? `The saved decision changes the cancellation rule, but the accepted return requirement ${f.project.requirements[1]!.id} still requires the old location. Both apply to the same return.`
    : "The draft did not follow the original answer, but no additional human choice is needed.");
  assert.equal(blocked.submissionWork!.supportPolicy, "target-originals-v1");
  return { ...f, task, first, decision, blocked };
}

for (const outcome of ["valid", "rejected", "cancelled", "malformed", "stale"] as const)
test(`explicit saved-decision draft correction retains paid history and cannot renew: ${outcome}`, async () => {
  const f = await narrowSavedDecision(false);
  try {
    const p = f.store.get(f.project.id), original = structuredClone(f.store.getJob(f.blocked.id));
    assert.equal(f.store.submissionAllowanceForJob(original, p).recovery, "saved-decision-correction-v1");
    assert.throws(() => f.store.extendSubmissionAllowance(p.id, p.revision, f.item.id, original.id), /explicit consent/);
    assert.deepEqual(f.store.getJob(original.id), original);
    assert.throws(() => f.store.extendSubmissionAllowance(p.id, p.revision - 1, f.item.id, original.id, "saved-decision-correction-v1"));
    f.store.extendSubmissionAllowance(p.id, p.revision, f.item.id, original.id, "saved-decision-correction-v1");
    const granted = f.store.getJob(original.id), repair = granted.submissionWork!.draftRepair!;
    assert.equal(repair.policy, "saved-decision-correction-v1");
    assert.equal(repair.priorAttempts, original.submissionWork!.attempts);
    assert.deepEqual(granted.submissionWork!.receipts, original.submissionWork!.receipts);
    assert.deepEqual(f.store.get(p.id), p, "Consent is not a new product decision or project edit");
    assert.equal(f.store.submissionAllowanceForJob(granted, p).canExtend, false);
    assert.throws(() => f.store.extendSubmissionAllowance(p.id, p.revision, f.item.id, original.id, "saved-decision-correction-v1"));
    const controller = new AbortController(); let reads = 0, checks = 0;
    const result = await new DiscoveryService(f.store, { async analyze(_p, { context }) {
      assert.ok(context.manifest.characters <= 96000);
      if (context.manifest.submissionStage!.phase === "read") {
        reads++;
        const decoded = decodeWire(context.data);
        assert.equal(decoded.submissionStage.draftRepair.priorVerdict.submissionCheck.valid, false);
        assert.equal(decoded.submissionStage.decisionLineage.at(-1).sourceID, f.decision.resolution.sourceID);
        assert.ok(context.manifest.includedIDs.includes(f.decision.resolution.sourceID));
        assert.equal(f.store.get(p.id).revision, p.revision, "No partial output publishes");
        if (outcome === "cancelled") controller.abort();
        if (outcome === "stale") f.store.note(p.id, p.revision, "New current human evidence", "project");
        return outcome === "malformed" ? { invalid: true } : f.output();
      }
      checks++;
      return { submissionCheck: { valid: outcome !== "rejected", reason: outcome === "rejected"
        ? "A genuinely unresolved human exception remains." : "The complete corrected draft preserves the exact saved decisions." } };
    } }).analyze(p.id, p.revision, { ...f.task, submissionIDs: [f.item.id], research: false, signal: controller.signal });
    assert.equal(reads, 1);
    assert.equal(result.status, outcome === "valid" ? "completed" : outcome === "cancelled" ? "cancelled" : outcome === "stale" ? "stale" : "failed", result.diagnostic);
    if (outcome === "valid") assert.equal(checks, original.submissionWork!.batches.length, "Every original batch must verify changed wording again");
    if (outcome === "cancelled" || outcome === "malformed") {
      assert.equal(result.submissionWork!.attempts, 1);
      assert.deepEqual(result.submissionWork!.receipts, original.submissionWork!.receipts);
    }
    assert.deepEqual(result.submissionWork!.receipts.slice(0, original.submissionWork!.receipts.length), original.submissionWork!.receipts);
    assert.deepEqual(f.store.getJob(original.id), granted);
    if (outcome !== "stale") assert.equal(f.store.submissionAllowanceForJob(result, f.store.get(p.id)).canExtend, false);
    if (outcome === "rejected") {
      let calls = 0;
      const again = await new DiscoveryService(f.store, { async analyze() { calls++; return f.output(); } })
        .analyze(p.id, p.revision, { ...f.task, submissionIDs: [f.item.id], research: false });
      assert.equal(again.status, "failed"); assert.equal(calls, 0);
    }
    if (outcome === "malformed") {
      let calls = 0;
      const retry = new DiscoveryService(f.store, { async analyze() { calls++; return { invalid: true }; } });
      for (let attempt = 2; attempt <= 4; attempt++) {
        const failed = await retry.analyze(p.id, p.revision, { ...f.task, submissionIDs: [f.item.id], research: false });
        assert.equal(failed.status, "failed"); assert.equal(failed.submissionWork!.attempts, attempt);
        assert.deepEqual(failed.submissionWork!.draftRepair, repair);
      }
      const exhausted = await retry.analyze(p.id, p.revision, { ...f.task, submissionIDs: [f.item.id], research: false });
      assert.equal(exhausted.status, "failed"); assert.equal(calls, 3, "All four spent correction attempts remain spent across explicit retries");
      assert.equal(f.store.submissionAllowanceForJob(exhausted, p).canExtend, false);
    }
  } finally { f.store.close(); }
});

test("scoped amendments retain exact authenticated ancestry without reviving replaced outcomes or changing older paid proposal packets", async () => {
  const f = await narrowSavedDecision(false);
  try {
    let p = f.store.get(f.project.id);
    const view = f.store.submissionConflictView(p, f.blocked)!;
    const amended = f.store.resolveSavedResponse(p.id, p.revision, randomUUID(), f.blocked.id, view.key,
      { kind: "custom", text: "Remove the one-type limit. Keep all other saved conditions unchanged." });
    p = f.store.get(p.id);
    const item = f.store.submissions(p.id).find(s => s.id === f.item.id)!;
    const chain = savedResponseDecisionLineage(p, item);
    assert.deepEqual(chain.map(r => r.id), [f.decision.resolution.id, amended.resolution.id]);
    assert.deepEqual(chain[0], f.decision.resolution, "Never flatten, paraphrase or manufacture predecessor evidence");
    const task = { ...f.task, recordIDs: [...new Set([...f.task.recordIDs, f.decision.resolution.sourceID,
      amended.resolution.sourceID, ...amended.resolution.requirementIDs])] };
    const m = submissionMaterials(p, item, task, undefined, "target-originals-v1");
    const old = planSubmissionStages(m, { proposalFirst: true, answerFirst: true, decisionSupport: "named-conflict-originals-v1" });
    const fresh = planSubmissionStages(m, { proposalFirst: true, answerFirst: true });
    assert.equal(decodeWire(submissionStageContext(m, old, replaySubmissionStages(m, old).draft).data).submissionStage.decisionLineage, undefined,
      "Historical packets retain their exact bodies without retroactively acquiring a new ancestry interpretation");
    assert.ok(fresh.proposalRead!.recordIDs.includes(f.decision.resolution.sourceID));
    const body = decodeWire(submissionStageContext(m, fresh, replaySubmissionStages(m, fresh).draft).data);
    assert.deepEqual(body.submissionStage.decisionLineage.map((r: any) => r.sourceID), chain.map(r => r.sourceID));
    assert.match(body.submissionStage.decisionLineageInstruction, /never revive a prior outcome explicitly replaced/);
    assert.match(body.submissionStage.decisionLineageInstruction, /does not waive unrelated conditions/);
    const j = f.store.beginJob(p.id, p.revision).job; old.attempts = 1;
    acceptSubmissionStage(m, old, replaySubmissionStages(m, old).draft, empty(), j);
    const paid = structuredClone(old); replaySubmissionStages(m, submissionWorkSchema.parse(old)); assert.deepEqual(old, paid);
    const changed = structuredClone(p);
    changed.sources.find(s => s.id === f.decision.resolution.sourceID)!.text += "changed";
    assert.throws(() => savedResponseDecisionLineage(changed, item), /ancestry changed/);
    const missing = structuredClone(item); missing.resolutions = missing.resolutions!.slice(1);
    assert.throws(() => savedResponseDecisionLineage(p, missing), /exact predecessor/);
    let traversals = 0; const sources = [...p.sources, ...Array.from({ length: 1000 }, (_, i) => ({ id: randomUUID(), kind: "note" as const, epicID: "project", text: `Unrelated ${i}` }))];
    const scaled = { ...p };
    Object.defineProperty(scaled, "sources", { get() { traversals++; return sources; } });
    assert.deepEqual(savedResponseDecisionLineage(scaled, item), chain); assert.equal(traversals, 2);
  } finally { f.store.close(); }
});

test("118 to 119 correction upgrade preserves paid bytes, rolls back future grants, and resumes after reopen and portable adoption", async () => {
  mkdirSync(resolve(".reqwizit-state/tests"), { recursive: true });
  const directory = mkdtempSync(resolve(".reqwizit-state/tests/decision-correction-")), file = join(directory, "state.sqlite");
  const f = await narrowSavedDecision(false, false, file); let store = f.store;
  try {
    const p = store.get(f.project.id), original = store.getJob(f.blocked.id);
    store.close();
    const db = new Database(file), row = db.prepare("SELECT payload FROM jobs WHERE id=?").get(original.id) as { payload: string };
    db.exec("DELETE FROM migration_history WHERE version>=119; DROP INDEX IF EXISTS startup_jobs_submission_draft_repair; PRAGMA user_version=118;");
    const future = JSON.parse(row.payload);
    future.submissionWork.draftRepair = { format: 2 };
    const futurePayload = JSON.stringify(future);
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(futurePayload, original.id); db.close();
    assert.throws(() => new ProjectStore(file));
    const restore = new Database(file);
    assert.equal(restore.pragma("user_version", { simple: true }), 118);
    assert.equal(restore.prepare("SELECT 1 FROM migration_history WHERE version=119").get(), undefined);
    assert.equal((restore.prepare("SELECT payload FROM jobs WHERE id=?").get(original.id) as { payload: string }).payload, futurePayload);
    restore.prepare("UPDATE jobs SET payload=? WHERE id=?").run(row.payload, original.id); restore.close();
    store = new ProjectStore(file); assert.deepEqual(store.getJob(original.id), original);
    store.extendSubmissionAllowance(p.id, p.revision, f.item.id, original.id, "saved-decision-correction-v1");
    const granted = store.getJob(original.id);
    for (let i = 0; i < 2; i++) { store.close(); store = new ProjectStore(file); assert.deepEqual(store.getJob(original.id), granted); }
    const next = store.beginJob(p.id, p.revision).job; store.claimJob(next.id, Date.now() + 60000);
    const paused = await runSubmissionStages(store, { async analyze(_p, { context }) {
      assert.equal(context.manifest.submissionStage!.phase, "read"); return f.output();
    } }, p, next, store.submissions(p.id).find(s => s.id === f.item.id)!, f.task,
    { research: false, signal: new AbortController().signal, limits: { requests: 1, durationMs: 60000 } });
    assert.equal(paused.status, "interrupted", paused.diagnostic);
    assert.equal(paused.submissionWork!.receipts.length, original.submissionWork!.receipts.length + 1);
    const wire = renderWorkspace(p, undefined, continuationState(p, store.jobs(p.id), store.submissions(p.id), r => store.get(p.id, r)));
    const state = JSON.parse(wire["state.json"]!); assert.equal(state.formatVersion, 86, "Fresh earlier answer work retains its linked-original seed marker");
    assert.throws(() => decodePortable({ ...wire, "state.json": JSON.stringify({ ...state, formatVersion: 84 }) }, p.model), /format 86/);
    const workspace = join(directory, "workspace"); mkdirSync(workspace); store.connectWorkspace(p.id, p.revision, workspace);
    const clone = new ProjectStore(join(directory, "clone.sqlite"));
    try {
      const adopted = clone.openWorkspace(workspace, p.model); let reads = 0, checks = 0;
      const completed = await new DiscoveryService(clone, { async analyze(_p, { context }) {
        if (context.manifest.submissionStage!.phase === "read") reads++; else checks++;
        return { submissionCheck: { valid: true, reason: "Exact current and compatible earlier conditions preserved" } };
      } }).analyze(adopted.id, adopted.revision, { ...f.task, submissionIDs: [f.item.id], research: false });
      assert.equal(completed.status, "completed", completed.diagnostic); assert.equal(reads, 0);
      assert.equal(checks, original.submissionWork!.batches.length);
      assert.deepEqual(completed.submissionWork!.receipts.slice(0, paused.submissionWork!.receipts.length), paused.submissionWork!.receipts);
      assert.deepEqual(store.getJob(original.id), granted);
    } finally { clone.close(); }
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("a saved decision's exact competing rule is primary; unchanged retries cannot regenerate questions or broaden authority", async () => {
  const f = await narrowSavedDecision(true);
  let calls = 0, allow = false;
  const queue = new DiscoveryQueue(new DiscoveryService(f.store, { async analyze(_p, { context }) {
    calls++; assert.ok(allow, "A narrow rejected decision must not spend another request");
    return context.manifest.submissionStage!.phase === "check"
      ? { submissionCheck: { valid: true, reason: "Both named rules checked against the new explicit decision" } } : empty();
  } }));
  try {
    let p = f.store.get(f.project.id), item = f.store.submissions(p.id).find(s => s.id === f.item.id)!;
    let view = f.store.submissionConflictView(p, f.blocked)!; assert.ok(view);
    assert.deepEqual(view.requirements.map(r => r.id), p.requirements.map(r => r.id), "The competing original is not buried in optional choices");
    assert.ok(savedResponseNeedsScopeDecision(p, item, f.blocked, view));
    // Preserve an already-completed no-question pass from before this fix.
    const triage = await new DiscoveryService(f.store, { async analyze(_p, { context }) {
      return context.manifest.readinessStage?.phase === "check"
        ? { clarificationVerdict: { keepQuestions: [], summary: "No questions retained" } } : empty();
    } }).analyze(p.id, p.revision, { readinessQuestions: submissionQuestionTask(p, "inbox", f.blocked), research: false });
    assert.equal(triage.status, "completed", triage.diagnostic);
    p = f.store.get(p.id);
    assert.equal(submissionDraftRepair(submissionMaterials(p, item, f.blocked.submissionWork!.task, undefined, "target-originals-v1"),
      f.blocked.submissionWork!, f.store.submissionRecoveryJobs(p.id, item.id)), undefined, "An AI no-question result cannot expand human scope");
    const jobCount = f.store.jobs(p.id).length;
    for (let i = 0; i < 3; i++) { queue.resume(p.id, { processOnly: true, research: false, submissionIDs: [item.id] }); await queue.wait(p.id); }
    assert.equal(calls, 0); assert.equal(f.store.jobs(p.id).length, jobCount);
    assert.equal(f.store.submissions(p.id).find(s => s.id === item.id)!.jobID, f.blocked.id);
    assert.match(queue.progress(p.id).join("\n"), /Make a decision/);
    assert.deepEqual(f.store.getJob(f.blocked.id), f.blocked); assert.deepEqual(f.store.getJob(triage.id), triage);
    view = f.store.submissionConflictView(p, f.blocked)!;
    const next = f.store.resolveSavedResponse(p.id, p.revision, randomUUID(), f.blocked.id, view.key,
      { kind: "custom", text: f.decision.resolution.choice.kind === "custom" ? f.decision.resolution.choice.text : "Return offline." });
    assert.deepEqual(next.resolution.requirementIDs, view.requirements.map(r => r.id));
    assert.deepEqual(f.store.submissions(p.id).find(s => s.id === item.id)!.resolutions![0], f.decision.resolution, "Never silently widen the earlier decision");
    allow = true; queue.resume(p.id, { processOnly: true, research: false, submissionIDs: [item.id] }); await queue.wait(p.id);
    item = f.store.submissions(p.id).find(s => s.id === item.id)!;
    assert.equal(item.status, "completed", item.diagnostic); assert.ok(calls > 0);
    assert.deepEqual(f.store.getJob(f.blocked.id), f.blocked);
  } finally { await queue.close(); f.store.close(); }
});

test("later single-rule blockers retain a saved two-rule decision and fresh review loads both targets with complete support", async () => {
  const f = await narrowSavedDecision(true, true);
  try {
    let p = f.store.get(f.project.id);
    const view = f.store.submissionConflictView(p, f.blocked)!;
    const choice = { kind: "custom" as const, text: "Return offline at the shared return point." };
    const broad = f.store.resolveSavedResponse(p.id, p.revision, randomUUID(), f.blocked.id, view.key, choice);
    p = f.store.get(p.id);
    const targets = broad.resolution.requirementIDs;
    const failed = await new DiscoveryService(f.store, { async analyze(_p, { context }) {
      return context.manifest.submissionStage!.phase === "read" ? empty()
        : { submissionCheck: { valid: false, reason: `The draft leaves rule ${targets[0]} unchanged; it still conflicts.` } };
    } }).analyze(p.id, p.revision, { ...f.task, submissionIDs: [f.item.id], research: false });
    assert.equal(failed.status, "failed", failed.diagnostic);
    let item = f.store.submissions(p.id).find(s => s.id === f.item.id)!;
    item.jobID = failed.id; item.status = "needs-attention"; f.store.saveSubmission(item);
    const again = f.store.submissionConflictView(p, failed)!;
    assert.ok(again);
    assert.deepEqual(again.requirements.map(r => r.id), targets, "Single-UUID blocker cannot narrow an earlier exact two-rule decision");
    const historicalProject = structuredClone(p), historicalItem = structuredClone(item);
    const narrow = { ...broad.resolution, ...savedResponseDecision({ ...again, requirements: again.requirements.slice(0, 1) }, choice),
      id: randomUUID(), sourceID: randomUUID(),
      blockedJobID: failed.id, supersedesResolutionID: undefined };
    historicalItem.resolutions!.push(narrow);
    historicalProject.sources.push({ id: narrow.sourceID, kind: "note", text: narrow.text, epicID: "inbox",
      savedResponseResolution: { format: 1, policy: "saved-response-decision-v1", id: narrow.id, submissionID: item.id,
        blockedJobID: failed.id, requirementIDs: narrow.requirementIDs, supersededRecordIDs: narrow.supersededRecordIDs } });
    assert.equal(currentSavedResponseResolution(historicalProject, historicalItem)!.id, narrow.id);
    assert.deepEqual(savedResponseConflict(historicalProject, historicalItem, failed)!.requirements.map(r => r.id), targets,
      "Already-saved legacy narrowing does not hide the still-authenticated broader decision");
    let sourceTraversals = 0;
    const originalSources = historicalProject.sources;
    for (let i = 0; i < 1000; i++) originalSources.push({ id: randomUUID(), kind: "note", epicID: "project", text: `Unrelated source ${i}` });
    Object.defineProperty(historicalProject, "sources", { get() { sourceTraversals++; return originalSources; } });
    assert.equal(currentSavedResponseResolution(historicalProject, historicalItem)!.id, narrow.id);
    assert.equal(sourceTraversals, 1, "Decision authentication traverses growing current sources once, not once per resolution");
    assert.throws(() => f.store.resolveSavedResponse(p.id, p.revision, randomUUID(), failed.id, again.key, choice, [targets[0]!]),
      /Keep the original requirement target/);
    // Explicit resave, not an automatic paid retry or reinterpretation of old work.
    const saved = f.store.resolveSavedResponse(p.id, p.revision, randomUUID(), failed.id, again.key, choice, targets);
    p = f.store.get(p.id); const prior = structuredClone(failed); let reads = 0;
    const done = await new DiscoveryService(f.store, { async analyze(project, { context }) {
      if (context.manifest.submissionStage!.phase === "check")
        return { submissionCheck: { valid: true, reason: "Both original rules obey the exact human replacement decision" } };
      reads++;
      for (const id of targets) {
        assert.ok(context.manifest.includedIDs.includes(id), "Both exact targets are detailed before drafting");
        for (const source of project.requirements.find(r => r.id === id)!.sourceIDs)
          assert.ok(context.manifest.includedIDs.includes(source), "No target support lookup is left for the model to guess");
      }
      assert.match(discoveryPrompt(project, context), /Review ALL named rules/);
      return { ...empty(), specificationUpdates: { format: 1, changes: targets.map(requirementID => {
        const r = project.requirements.find(x => x.id === requirementID)!;
        return { type: "revise" as const, requirementID, statement: "Return offline at the shared return point.", rationale: r.rationale,
          acceptance: ["Return at the shared return point without a network."], sourceIDs: [saved.resolution.sourceID], reason: "Exact human replacement intent" };
      }) } };
    } }).analyze(p.id, p.revision, { ...f.task, submissionIDs: [f.item.id], research: false });
    assert.equal(done.status, "completed", done.diagnostic); assert.equal(reads, 1);
    assert.equal(done.submissionWork!.humanResolution!.taskPolicy, "decision-target-support-v1");
    assert.deepEqual(f.store.getJob(failed.id), prior, "Every paid failed receipt and attempt is retained");
    assert.deepEqual(f.store.submissions(p.id).find(s => s.id === item.id)!.resolutions!.slice(0, 2),
      [f.decision.resolution, broad.resolution]);
    const current = f.store.get(p.id);
    assert.ok(current.requirements.every(r => r.statement === "Return offline at the shared return point."));
    const wire = renderWorkspace(current, undefined, continuationState(current, f.store.jobs(p.id), f.store.submissions(p.id), rev => f.store.get(p.id, rev)));
    assert.equal(JSON.parse(wire[".reqwizit/state.json"] ?? wire["state.json"]!).formatVersion, 86, "Retained seeded answer work keeps its reader fence");
    assert.deepEqual(decodePortable(wire, p.model).continuation.jobs.find(j => j.id === done.id)!.submissionWork, done.submissionWork);
    assert.throws(() => decodePortable({ ...wire, "state.json": JSON.stringify({ ...JSON.parse(wire["state.json"]!), formatVersion: 84 }) }, p.model), /format 86/);
  } finally { f.store.close(); }
});

test("schema 103 upgrade preserves saved conflict decisions and paid blocked work across repeated startup", async () => {
  mkdirSync(resolve(".reqwizit-state/tests"), { recursive: true });
  const directory = mkdtempSync(resolve(".reqwizit-state/tests/decision-upgrade-"));
  const file = join(directory, "projects.sqlite");
  const f = await inlineConflict(file);
  let closed = false;
  try {
    const saved = f.store.resolveSavedResponse(f.project.id, f.project.revision, randomUUID(), f.blocked.id, f.view.key,
      { kind: "custom", text: "Keep the original offline rule." });
    const project = f.store.get(f.project.id), items = f.store.submissions(project.id), blocked = f.store.getJob(f.blocked.id);
    f.store.close(); closed = true;
    const db = new Database(file);
    db.exec("DELETE FROM migration_history WHERE version>=104; PRAGMA user_version=103;");
    const before = db.prepare("SELECT payload FROM jobs WHERE id=?").get(blocked.id);
    db.close();
    for (let i = 0; i < 2; i++) {
      const store = new ProjectStore(file);
      try {
        assert.deepEqual(store.get(project.id), project);
        assert.deepEqual(store.submissions(project.id), items);
        assert.deepEqual(store.getJob(blocked.id), blocked);
        assert.equal(currentSavedResponseResolution(project, items.find(s => s.id === f.item.id)!)!.id, saved.resolution.id);
      } finally { store.close(); }
    }
    const after = new Database(file, { readonly: true });
    try {
      assert.equal(after.pragma("user_version", { simple: true }), databaseSchemaVersion);
      assert.deepEqual(after.prepare("SELECT payload FROM jobs WHERE id=?").get(blocked.id), before);
      assert.equal((after.prepare("SELECT count(*) AS n FROM migration_history WHERE version=104").get() as { n: number }).n, 1);
    } finally { after.close(); }
    const unsupported = new Database(file);
    unsupported.exec("DELETE FROM migration_history WHERE version>=104; PRAGMA user_version=103;");
    unsupported.prepare("UPDATE jobs SET payload=json_set(payload,'$.submissionWork.humanResolution',json(?)) WHERE id=?").run(JSON.stringify({
      format: 1, resolutionID: saved.resolution.id, sourceID: saved.resolution.sourceID, sourceJobID: blocked.id, taskPolicy: "future-policy",
    }), blocked.id);
    const future = unsupported.prepare("SELECT payload FROM jobs WHERE id=?").get(blocked.id);
    unsupported.close();
    assert.throws(() => new ProjectStore(file), "Unsupported policy must roll back the reader-fence migration");
    const recovery = new Database(file);
    try {
      assert.equal(recovery.pragma("user_version", { simple: true }), 103);
      assert.deepEqual(recovery.prepare("SELECT payload FROM jobs WHERE id=?").get(blocked.id), future);
      recovery.prepare("UPDATE jobs SET payload=? WHERE id=?").run((before as { payload: string }).payload, blocked.id);
    } finally { recovery.close(); }
    const reopened = new ProjectStore(file);
    try { assert.deepEqual(reopened.getJob(blocked.id), blocked); } finally { reopened.close(); }
  } finally { if (!closed) f.store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("no-question queue recovery preserves a saved human-resolution support policy instead of reporting a false plan change", async () => {
  const f = await narrowSavedDecision(false); let triage = 0, repair = 0;
  // Already-paid legacy triage remains reusable. New direct decision cards no
  // longer launch this entire clarification workflow automatically.
  const p = f.store.get(f.project.id);
  const prior = await new DiscoveryService(f.store, { async analyze(_p, { context }) {
    return context.manifest.readinessStage?.phase === "check"
      ? { clarificationVerdict: { keepQuestions: [], summary: "No additional human choice established" } } : empty();
  } }).analyze(p.id, p.revision, { readinessQuestions: submissionQuestionTask(p, "inbox", f.blocked), research: false });
  assert.equal(prior.status, "completed", prior.diagnostic);
  const queue = new DiscoveryQueue(new DiscoveryService(f.store, { async analyze(_p, { context }) {
    if (context.manifest.readinessQuestions) {
      triage++;
      return context.manifest.readinessStage?.phase === "check"
        ? { clarificationVerdict: { keepQuestions: [], summary: "No additional human choice established" } } : empty();
    }
    if (context.manifest.submissionStage!.phase === "read") { repair++; return empty(); }
    return { submissionCheck: { valid: true, reason: "Original decision and all mandatory evidence checked" } };
  } }));
  try {
    queue.resume(f.project.id, { processOnly: true, research: false, submissionIDs: [f.item.id] }); await queue.wait(f.project.id);
    const item = f.store.submissions(f.project.id).find(s => s.id === f.item.id)!;
    assert.equal(item.status, "completed", queue.progress(f.project.id).join("\n"));
    assert.equal(triage, 0, "Never repeat the accepted clarification"); assert.equal(repair, 1);
    assert.doesNotMatch(queue.progress(f.project.id).join("\n"), /evidence or stage plan changed/);
    const completed = f.store.getJob(item.jobID!);
    assert.equal(completed.submissionWork!.supportPolicy, "target-originals-v1");
    assert.deepEqual(completed.submissionWork!.receipts.slice(0, f.blocked.submissionWork!.receipts.length), f.blocked.submissionWork!.receipts);
    assert.deepEqual(f.store.getJob(f.blocked.id), f.blocked);
  } finally { await queue.close(); f.store.close(); }
});

function guidedOptions(evidenceID: string): ConflictGuide {
  return { format: 1, question: "Should saving work while the network is unavailable?", options: [
    { label: "Keep offline saving", decision: "Keep saving available without a network. Remove only the conflicting connection condition.",
      tradeoff: "Work can continue offline; synchronization may wait.", example: "Example: a field worker saves a report with no signal.",
      changes: ["Remove the connection requirement for saving."], unchanged: ["Keep the saved report data choice."], evidenceIDs: [evidenceID] },
    { label: "Wait for a connection", decision: "Wait for a connection before saving a report.",
      tradeoff: "Saving needs connectivity.", example: "Example: a worker waits for signal before saving.",
      changes: ["Saving requires a connection."], unchanged: ["Keep the saved report data choice."], evidenceIDs: [evidenceID] },
  ], recommendation: { optionIndex: 0, reason: "This retains the original offline intent.", assumptions: ["Offline work is still important."] },
    limitations: "Advisory suggestions for this conflict only. Other project constraints still require verification." };
}

test("automatic option selection skips every saved attempt, stale/archived inputs and explicit draft corrections without choosing a decision", async () => {
  const f = await inlineConflict();
  try {
    const before = JSON.stringify({ project: f.project, item: f.item, view: f.view });
    const conflicts = new Map([[f.blocked.id, f.view]]);
    const next = nextAutomaticConflictGuide(f.project.revision, [f.item], conflicts, []);
    assert.ok(next);
    assert.equal(next.key, conflictGuideAttemptKey(f.project.revision, next.request));
    assert.equal(next.request.action, "decide");
    assert.equal(next.request.questionID, f.item.id);
    assert.equal(nextAutomaticConflictGuide(f.project.revision, [f.item], conflicts, [], new Set([next.key])), undefined);
    for (const status of ["pending", "running", "completed", "failed", "cancelled", "interrupted", "stale"] as const) {
      const attempt: Job = { ...f.blocked, id: randomUUID(), status, helpRequest: next.request };
      assert.equal(nextAutomaticConflictGuide(f.project.revision, [f.item], conflicts, [attempt]), undefined, status);
      assert.ok(nextAutomaticConflictGuide(f.project.revision + 1, [f.item], conflicts, [attempt]),
        "Different current input requires its own fresh guidance, not stale reuse");
    }
    assert.equal(nextAutomaticConflictGuide(f.project.revision, [{ ...f.item, archivedAt: new Date().toISOString() }], conflicts, []), undefined);
    assert.equal(nextAutomaticConflictGuide(f.project.revision, [{ ...f.item, status: "processing" }], conflicts, []), undefined);
    assert.equal(nextAutomaticConflictGuide(f.project.revision, [f.item], new Map(), []), undefined);
    assert.equal(nextAutomaticConflictGuide(f.project.revision, [f.item], conflicts, [{
      ...f.blocked, submissionAllowance: { step: 1, attempts: 1, limit: 4, canExtend: true, recovery: "saved-decision-correction-v1" },
    }]), undefined, "A draft error is not a reason to ask the human another question");
    const otherID = randomUUID(), otherJobID = randomUUID();
    const other = { ...f.item, id: otherID, jobID: otherJobID };
    const both = new Map([...conflicts, [otherJobID, { ...f.view, jobID: otherJobID, submissionID: otherID }]]);
    const firstAttempt = { ...f.blocked, helpRequest: next.request };
    assert.equal(nextAutomaticConflictGuide(f.project.revision, [f.item, other], both, [firstAttempt])!.request.questionID, otherID);
    assert.equal(JSON.stringify({ project: f.project, item: f.item, view: f.view }), before);
  } finally { f.store.close(); }
});

for (const outcome of ["completed", "failed", "cancelled", "stale"] as const)
test(`automatic decision guidance is atomically once-only after ${outcome}, including concurrent admission and reopen`, async () => {
  mkdirSync(resolve(".reqwizit-state/tests"), { recursive: true });
  const directory = mkdtempSync(resolve(".reqwizit-state/tests/automatic-guidance-")), file = join(directory, "state.sqlite");
  const f = await inlineConflict(file); let store = f.store, calls = 0;
  try {
    const project = structuredClone(f.project), item = structuredClone(f.item), original = structuredClone(f.blocked);
    const request = { questionID: item.id, action: "decide" as const,
      conflictGuide: { format: 1 as const, jobID: original.id, conflictKey: f.view.key } };
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const controller = new AbortController();
    const service = new DiscoveryService(store, { async analyze() { assert.fail("Guidance cannot run discovery"); },
      async clarify() {
        calls++; await gate;
        if (outcome === "failed") return { explanation: "Malformed guidance" };
        if (outcome === "cancelled") controller.abort();
        if (outcome === "stale") store.note(project.id, project.revision, "Changed human evidence", "inbox");
        return { explanation: "One remaining behavior needs a choice.", assumptions: [], followUp: null,
          conflictGuide: guidedOptions(f.view.requirements[0]!.id) };
      } });
    const first = service.clarify(project.id, project.revision, request,
      { helpPreparation: "automatic-once-v1", signal: controller.signal });
    const concurrent = await service.clarify(project.id, project.revision, request, { helpPreparation: "automatic-once-v1" });
    assert.equal(concurrent.status, "running"); assert.equal(calls, 1);
    const peer = new ProjectStore(file);
    try {
      const otherWorker = new DiscoveryService(peer, { async analyze() { assert.fail("No duplicate discovery"); },
        async clarify() { assert.fail("Another connection must reuse the live automatic reservation"); } });
      const reused = await otherWorker.clarify(project.id, project.revision, request, { helpPreparation: "automatic-once-v1" });
      assert.equal(reused.id, concurrent.id); assert.equal(reused.leaseUntil, concurrent.leaseUntil);
    } finally { peer.close(); }
    release(); const result = await first;
    assert.equal(result.id, concurrent.id); assert.equal(result.status, outcome, result.diagnostic);
    const wire = JSON.stringify(store.getJob(result.id));
    if (outcome !== "stale") {
      const recover = store.recoverExpiredJobs.bind(store);
      store.recoverExpiredJobs = () => { throw new Error("Duplicate preparation must not scan or recover the job archive"); };
      let reused: Job;
      try { reused = await service.clarify(project.id, project.revision, request, { helpPreparation: "automatic-once-v1" }); }
      finally { store.recoverExpiredJobs = recover; }
      assert.equal(reused.id, result.id); assert.equal(calls, 1);
      assert.deepEqual(store.get(project.id), project); assert.deepEqual(store.submissions(project.id).find(s => s.id === item.id), item);
    } else await assert.rejects(() => service.clarify(project.id, project.revision, request, { helpPreparation: "automatic-once-v1" }), /changed|stale/i);
    store.close(); store = new ProjectStore(file);
    const reopened = new DiscoveryService(store, { async analyze() { assert.fail("No discovery on reopen"); },
      async clarify() { assert.fail("No automatic retry on reopen"); } });
    if (outcome !== "stale") {
      const reused = await reopened.clarify(project.id, project.revision, request, { helpPreparation: "automatic-once-v1" });
      assert.equal(reused.id, result.id);
    }
    assert.equal(JSON.stringify(store.getJob(result.id)), wire);
    assert.deepEqual(store.getJob(original.id), original);
    assert.equal(calls, 1);
    if (outcome === "failed") {
      const explicit = new DiscoveryService(store, { async analyze() { assert.fail("No review retry"); },
        async clarify() {
          calls++; return { explanation: "Explicitly retried advice only.", assumptions: [], followUp: null,
            conflictGuide: guidedOptions(f.view.requirements[0]!.id) };
        } });
      const retry = await explicit.clarify(project.id, project.revision, request);
      assert.notEqual(retry.id, result.id); assert.equal(retry.status, "completed", retry.diagnostic);
      assert.equal(calls, 2); assert.equal(JSON.stringify(store.getJob(result.id)), wire);
      assert.equal((await explicit.clarify(project.id, project.revision, request, { helpPreparation: "automatic-once-v1" })).id, retry.id);
      assert.equal(calls, 2);
    }
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("automatic-guidance API requires an exact conflict and cannot turn duplicate or lost acknowledgements into another call", async () => {
  const f = await inlineConflict(); let calls = 0;
  const app = await startApp({ store: f.store, port: 0, adapter: { async analyze() { assert.fail("No discovery"); },
    async clarify() { calls++; return { explanation: "Only saving behavior is unresolved.", assumptions: [], followUp: null,
      conflictGuide: guidedOptions(f.view.requirements[0]!.id) }; } } });
  try {
    const project = f.project, request = { questionID: f.item.id, action: "decide",
      conflictGuide: { format: 1, jobID: f.blocked.id, conflictKey: f.view.key } };
    const headers = { "Content-Type": "application/json", "X-Reqwizit-Token": app.token, Origin: app.origin };
    const post = (body: unknown, selected = headers) => fetch(`${app.origin}/api/projects/${project.id}/question-help`,
      { method: "POST", headers: selected, body: JSON.stringify(body) });
    const input = { revision: project.revision, request, preparation: "automatic-once-v1" };
    assert.equal((await post(input, { ...headers, "X-Reqwizit-Token": "wrong" })).status, 403);
    assert.equal((await post(input, { ...headers, Origin: "https://example.invalid" })).status, 403);
    assert.equal((await post({ ...input, preparation: "future-policy" })).status, 400);
    assert.equal((await post({ ...input, request: { questionID: project.questions[0]!.id, action: "why" } })).status, 400);
    const [first, second] = await Promise.all([post(input), post(input)]);
    assert.ok([200, 202].includes(first.status)); assert.ok([200, 202].includes(second.status));
    const firstBody = await first.json(), secondBody = await second.json();
    assert.equal(firstBody.jobID, secondBody.jobID);
    while (f.store.getJob(firstBody.jobID).status === "running") await new Promise<void>(resolve => setImmediate(resolve));
    for (let i = 0; i < 10; i++) {
      const response = await post(input); assert.equal(response.status, 200);
      assert.equal((await response.json()).jobID, firstBody.jobID);
    }
    assert.equal(calls, 1); assert.deepEqual(f.store.get(project.id), project); assert.deepEqual(f.store.getJob(f.blocked.id), f.blocked);
  } finally { await app.close(); f.store.close(); }
});

test("guided decision help is one bounded advisory call, reuses exact saved guidance, and never reads the job archive or changes decisions", async () => {
  const f = await inlineConflict(); let calls = 0;
  try {
    const request = { questionID: f.item.id, action: "decide" as const,
      conflictGuide: { format: 1 as const, jobID: f.blocked.id, conflictKey: f.view.key } };
    const original = f.store.get(f.project.id), blocked = structuredClone(f.blocked), items = f.store.submissions(original.id);
    const jobs = f.store.jobs.bind(f.store);
    f.store.jobs = () => { throw new Error("Guidance must not deserialize unrelated job archives"); };
    const guide = guidedOptions(f.view.requirements[0]!.id);
    const done = await new DiscoveryService(f.store, { async analyze() { throw new Error("No discovery"); }, async clarify(p, req, options) {
      calls++; assert.deepEqual(req, request); assert.equal(options.research, false);
      assert.equal(options.context.manifest.version, "conflict-guide-v1");
      for (const r of f.view.requirements) {
        assert.ok(options.context.manifest.includedIDs.includes(r.id));
        for (const id of p.requirements.find(x => x.id === r.id)!.sourceIDs) assert.ok(options.context.manifest.includedIDs.includes(id));
      }
      assert.match(questionHelpPrompt(p, req, options.context), /not user preferences/);
      return { explanation: "Only the connection condition remains unresolved.", assumptions: [], followUp: null, conflictGuide: guide };
    } }).clarify(original.id, original.revision, request);
    f.store.jobs = jobs;
    assert.equal(done.status, "completed", done.diagnostic); assert.equal(calls, 1);
    assert.deepEqual(done.helpResponse!.conflictGuide, guide);
    assert.equal(f.store.completedConflictGuide(original.id, original.revision, request)!.id, done.id);
    assert.deepEqual(f.store.get(original.id), original);
    assert.deepEqual(f.store.submissions(original.id), items);
    assert.deepEqual(f.store.getJob(blocked.id), blocked);
    const db = (f.store as unknown as { db: Database.Database }).db;
    db.transaction(() => {
      for (let i = 0; i < 1000; i++) {
        const old = { ...done, id: randomUUID(), expectedRevision: 1 };
        db.prepare("INSERT INTO jobs VALUES (?,?,?)").run(old.id, original.id, JSON.stringify(old));
      }
    })();
    assert.deepEqual(f.store.workspaceJobs(original.id).helpJobs.map(j => j.id), [done.id],
      "Routine refresh does not return a growing archive of old guide payloads");
    assert.equal(f.store.completedConflictGuide(original.id, original.revision, request)!.id, done.id);
    const text = conflictGuideDecision(f.view.input.text, guide.options[0]!);
    assert.ok(text.includes(f.view.input.text)); assert.ok(text.includes(guide.options[0]!.decision));
    assert.throws(() => conflictGuideDecision("x".repeat(12000), guide.options[0]!), /too long/);
    const bad = structuredClone(guide); bad.recommendation!.optionIndex = 3;
    assert.equal(conflictGuideSchema.safeParse(bad).success, false);
    const oversized = structuredClone(original);
    oversized.sources[0]!.text += "x".repeat(100000);
    assert.throws(() => conflictGuideContext(oversized, f.item, f.view), /too large/);
    const growing = structuredClone(original);
    for (let i = 0; i < 1000; i++) growing.sources.push({ id: randomUUID(), kind: "note", epicID: "project", text: `Unrelated ${i}` });
    assert.deepEqual(conflictGuideContext(growing, f.item, f.view).data, conflictGuideContext(original, f.item, f.view).data,
      "Unrelated growing inventory adds no model evidence or guide prompt bytes");
  } finally { f.store.close(); }
});

test("conflict guidance loads exact blocker comparisons with original support without expanding decision targets", async () => {
  const f = await inlineConflict();
  try {
    const project = structuredClone(f.project), view = structuredClone(f.view);
    const comparisonID = randomUUID(), sourceID = randomUUID(), questionID = randomUUID(), proseOnlyID = randomUUID();
    const target = project.requirements.find(r => r.id === view.requirements[0]!.id)!;
    project.questions.push({ ...structuredClone(project.questions[0]!), id: questionID, text: "Original comparison question" });
    project.sources.push({ id: sourceID, kind: "answer", epicID: target.epicID, questionID, text: "Original comparison answer" });
    project.requirements.push({ ...structuredClone(target), id: comparisonID, sourceIDs: [sourceID], statement: "A competing rule" });
    // Navigation can mention an exact competing rule even when it is outside
    // the current decision's allowed targets or optional related candidates.
    view.reason += ` Competing rule ${comparisonID}; unavailable citation ${proseOnlyID}.`;
    view.relatedRequirements = [];
    const before = JSON.stringify({ project, view, item: f.item });
    const context = conflictGuideContext(project, f.item, view);
    for (const id of [comparisonID, sourceID, questionID]) assert.ok(context.manifest.includedIDs.includes(id));
    assert.ok(!context.manifest.includedIDs.includes(proseOnlyID));
    assert.deepEqual(context.manifest.taskRecordIDs, view.requirements.map(r => r.id));
    const data = context.data as { conflict: { requirementIDs: string[]; comparisonRequirementIDs: string[] }; requirements: { id: string }[] };
    assert.deepEqual(data.conflict.comparisonRequirementIDs, [comparisonID]);
    assert.deepEqual(data.conflict.requirementIDs, view.requirements.map(r => r.id));
    assert.ok(data.requirements.some(r => r.id === comparisonID));
    const request = { questionID: f.item.id, action: "decide" as const,
      conflictGuide: { format: 1 as const, jobID: f.blocked.id, conflictKey: view.key } };
    const prompt = questionHelpPrompt(project, request, context);
    assert.ok(prompt.includes(`The ONLY allowed evidenceIDs are ${JSON.stringify(context.manifest.includedIDs)}`));
    assert.match(prompt, /not permission to change additional rules/);
    const growing = structuredClone(project);
    for (let i = 0; i < 1000; i++) growing.requirements.push({ ...structuredClone(target), id: randomUUID(), statement: `Unrelated ${i}` });
    assert.deepEqual(conflictGuideContext(growing, f.item, view).data, context.data,
      "Unmentioned growing inventory does not enlarge the advisory request");
    const missing = structuredClone(project);
    missing.sources = missing.sources.filter(s => s.id !== sourceID);
    assert.throws(() => conflictGuideContext(missing, f.item, view), /missing source/);
    const oversized = structuredClone(project);
    oversized.sources.find(s => s.id === sourceID)!.text += "x".repeat(100000);
    assert.throws(() => conflictGuideContext(oversized, f.item, view), /too large/);
    assert.equal(JSON.stringify({ project, view, item: f.item }), before);
  } finally { f.store.close(); }
});

test("oversized guidance shares exact repeated evidence within 96k without dropping records or changing saved state", async () => {
  const f = await inlineConflict();
  try {
    const project = structuredClone(f.project), view = structuredClone(f.view);
    const target = project.requirements.find(r => r.id === view.requirements[0]!.id)!;
    const ids: string[] = [randomUUID(), randomUUID()];
    for (const id of ids) {
      project.sources.push({ id, kind: "note", epicID: target.epicID, text: "placeholder" });
      target.sourceIDs.push(id);
    }
    const base = conflictGuideContext(project, f.item, view, 1000000);
    const repeated = "Exact human wording. Preserve whitespace:\r\n  "
      + randomBytes(Math.ceil((101519 - base.manifest.characters) / 4)).toString("hex");
    for (const source of project.sources) if (ids.includes(source.id)) source.text = repeated;
    const before = JSON.stringify({ project, view, item: f.item });
    const raw = conflictGuideContext(project, f.item, view, 1000000);
    assert.ok(raw.manifest.characters > 96000);
    const packed = conflictGuideContext(project, f.item, view);
    assert.ok(packed.manifest.losslessCompaction);
    assert.ok(packed.manifest.characters <= 96000);
    assert.equal(packed.manifest.characters, JSON.stringify(packed.data).length);
    assert.deepEqual(expandedEvidence(packed.data), JSON.parse(JSON.stringify(raw.data)),
      "Every original body, provenance, link, order and human character survives decoding");
    assert.deepEqual(packed.manifest.includedIDs, raw.manifest.includedIDs);
    assert.deepEqual(packed.manifest.taskRecordIDs, raw.manifest.taskRecordIDs);
    assert.deepEqual(packed.manifest.omittedIDs, raw.manifest.omittedIDs);
    const growing = structuredClone(project);
    for (let i = 0; i < 1000; i++) growing.sources.push({ id: randomUUID(), kind: "note", epicID: "project", text: `Unrelated ${i}` });
    assert.deepEqual(conflictGuideContext(growing, f.item, view).data, packed.data);
    assert.throws(() => conflictGuideContext(project, f.item, view, 1000), /too large/,
      "A genuinely oversized complete packet still stops before inference");
    assert.equal(JSON.stringify({ project, view, item: f.item }), before);
  } finally { f.store.close(); }
});

test("guidance identifier and record tables preserve every exact record when text sharing alone is insufficient", async () => {
  const f = await inlineConflict();
  try {
    const project = structuredClone(f.project);
    const target = project.requirements.find(r => r.id === f.view.requirements[0]!.id)!;
    for (let i = 0; i < 56; i++) {
      const source = { id: randomUUID(), kind: "note" as const, epicID: target.epicID,
        questionID: project.questions[0]!.id, text: `Distinct original ${i}: ${randomBytes(40).toString("hex")}` };
      project.sources.push(source); target.sourceIDs.push(source.id);
    }
    const raw = conflictGuideContext(project, f.item, f.view, 1000000);
    let smallest = 0;
    assert.throws(() => conflictGuideContext(project, f.item, f.view, 1), error => {
      assert.ok(error instanceof ContextBudgetError);
      assert.ok(error.manifest.identifierCompaction);
      assert.ok(error.manifest.structureCompaction);
      smallest = error.manifest.characters;
      return true;
    });
    const packed = conflictGuideContext(project, f.item, f.view, smallest);
    assert.equal(packed.manifest.characters, smallest);
    assert.ok(packed.manifest.identifierCompaction);
    assert.ok(packed.manifest.structureCompaction);
    assert.deepEqual(expandedEvidence(packed.data), JSON.parse(JSON.stringify(raw.data)));
    assert.deepEqual(packed.manifest.includedIDs, raw.manifest.includedIDs);
  } finally { f.store.close(); }
});

for (const mode of ["unknown-evidence", "malformed", "cancelled", "stale"] as const)
test(`guided decision help preserves the blocked work after ${mode}`, async () => {
  const f = await inlineConflict();
  const controller = new AbortController(); let calls = 0;
  try {
    const original = f.store.get(f.project.id), items = f.store.submissions(original.id);
    const request = { questionID: f.item.id, action: "decide" as const,
      conflictGuide: { format: 1 as const, jobID: f.blocked.id, conflictKey: f.view.key } };
    await assert.rejects(new DiscoveryService(f.store, { async analyze() { throw Error("No discovery"); }, async clarify() { calls++; return {}; } })
      .clarify(original.id, original.revision, { ...request, conflictGuide: { ...request.conflictGuide, conflictKey: "0".repeat(64) } }), /changed/);
    assert.equal(calls, 0, "A forged/stale conflict cannot spend a request");
    const result = await new DiscoveryService(f.store, { async analyze() { throw Error("No discovery"); }, async clarify() {
      calls++; const guide = guidedOptions(f.view.requirements[0]!.id);
      if (mode === "unknown-evidence") guide.options[0]!.evidenceIDs = [randomUUID()];
      if (mode === "malformed") return { explanation: "No options", assumptions: [], followUp: null };
      if (mode === "cancelled") controller.abort();
      if (mode === "stale") f.store.note(original.id, original.revision, "Concurrent human input", "project");
      return { explanation: "Advice only", assumptions: [], followUp: null, conflictGuide: guide };
    } }).clarify(original.id, original.revision, request, { signal: controller.signal });
    assert.equal(calls, 1); assert.equal(result.status, mode === "stale" ? "stale" : mode === "cancelled" ? "cancelled" : "failed", result.diagnostic);
    assert.deepEqual(f.store.submissions(original.id), items);
    assert.deepEqual(f.store.getJob(f.blocked.id), f.blocked);
    assert.equal(f.store.completedConflictGuide(original.id, original.revision, request), undefined);
  } finally { f.store.close(); }
});

test("guidance reader upgrade 104 to 105 preserves paid work, reuses saved options on repeated reopen, and rolls back future formats", async () => {
  mkdirSync(resolve(".reqwizit-state/tests"), { recursive: true });
  const directory = mkdtempSync(resolve(".reqwizit-state/tests/guide-upgrade-")), file = join(directory, "projects.sqlite");
  const f = await inlineConflict(file); let closed = false;
  try {
    const request = { questionID: f.item.id, action: "decide" as const,
      conflictGuide: { format: 1 as const, jobID: f.blocked.id, conflictKey: f.view.key } };
    const done = await new DiscoveryService(f.store, { async analyze() { throw Error("No discovery"); }, async clarify() {
      return { explanation: "One remaining condition", assumptions: [], followUp: null, conflictGuide: guidedOptions(f.view.requirements[0]!.id) };
    } }).clarify(f.project.id, f.project.revision, request);
    assert.equal(done.status, "completed", done.diagnostic);
    f.store.close(); closed = true;
    const db = new Database(file);
    db.exec("DELETE FROM migration_history WHERE version>=105; PRAGMA user_version=104;");
    const before = db.prepare("SELECT payload FROM jobs ORDER BY rowid").all();
    db.close();
    for (let i = 0; i < 2; i++) {
      const store = new ProjectStore(file);
      try {
        assert.equal(store.completedConflictGuide(f.project.id, f.project.revision, request)!.id, done.id);
        assert.deepEqual(store.get(f.project.id), f.project);
        assert.deepEqual(store.getJob(f.blocked.id), f.blocked);
        assert.deepEqual(store.getJob(done.id).helpResponse, done.helpResponse);
        const wire = renderWorkspace(f.project, undefined, continuationState(f.project, store.jobs(f.project.id), store.submissions(f.project.id), rev => store.get(f.project.id, rev)));
        assert.ok(!decodePortable(wire, f.project.model).continuation.jobs.some(j => j.id === done.id), "Advisory help stays machine-local like earlier help history");
      } finally { store.close(); }
    }
    const future = new Database(file);
    assert.deepEqual(future.prepare("SELECT payload FROM jobs ORDER BY rowid").all(), before);
    const payload = future.prepare("SELECT payload FROM jobs WHERE id=?").get(done.id) as { payload: string };
    future.exec("DELETE FROM migration_history WHERE version>=105; PRAGMA user_version=104;");
    future.prepare("UPDATE jobs SET payload=json_set(payload,'$.helpResponse.conflictGuide.format',2) WHERE id=?").run(done.id);
    const bad = future.prepare("SELECT payload FROM jobs WHERE id=?").get(done.id);
    future.close();
    assert.throws(() => new ProjectStore(file));
    const repair = new Database(file);
    try {
      assert.equal(repair.pragma("user_version", { simple: true }), 104);
      assert.deepEqual(repair.prepare("SELECT payload FROM jobs WHERE id=?").get(done.id), bad);
      repair.prepare("UPDATE jobs SET payload=? WHERE id=?").run(payload.payload, done.id);
    } finally { repair.close(); }
    const reopened = new ProjectStore(file);
    try { assert.equal(reopened.completedConflictGuide(f.project.id, f.project.revision, request)!.id, done.id); } finally { reopened.close(); }
  } finally { if (!closed) f.store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("a rejected same-scope human decision routes directly to guided choices without automatic staged clarification or retries", async () => {
  const f = await narrowSavedDecision(false); let calls = 0;
  const queue = new DiscoveryQueue(new DiscoveryService(f.store, { async analyze() { calls++; throw new Error("No automatic calls"); } }));
  try {
    const count = f.store.jobs(f.project.id).length;
    for (let i = 0; i < 3; i++) { queue.resume(f.project.id, { processOnly: true, research: false, submissionIDs: [f.item.id] }); await queue.wait(f.project.id); }
    assert.equal(calls, 0); assert.equal(f.store.jobs(f.project.id).length, count);
    assert.match(queue.progress(f.project.id).join("\n"), /prepared automatically/);
    assert.deepEqual(f.store.getJob(f.blocked.id), f.blocked);
    assert.deepEqual(f.store.submissions(f.project.id).find(s => s.id === f.item.id)!.resolutions, [f.decision.resolution]);
  } finally { await queue.close(); f.store.close(); }
});

for (const kind of ["requirement", "source", "custom", "uncited"] as const) test(`inline saved-response decision preserves originals and verifies fresh intent: ${kind}`, async () => {
  const f = await inlineConflict(":memory:", false, kind === "uncited"); const store = f.store;
  try {
    assert.equal(f.view.relatedRequirements, undefined, "A captured exact scope is never widened by candidate navigation");
    // A dated blocker remains actionable after an unrelated edit, but its old
    // checks must not be credited as checking the new evidence or human intent.
    const p = store.note(f.project.id, f.project.revision, "New unrelated export rule", "project");
    const view = store.submissionConflictView(p, f.blocked)!; assert.ok(view); assert.notEqual(view.key, f.view.key);
    if (kind === "uncited") {
      assert.equal(view.clarificationOnly, true); assert.deepEqual(view.sources, []);
      assert.throws(() => store.resolveSavedResponse(p.id, p.revision, randomUUID(), f.blocked.id, view.key,
        { kind: "requirement", recordID: view.requirements[0]!.id }), /Explain your intended rule/);
    }
    const choice: SavedResponseChoice = kind === "custom" || kind === "uncited" ? { kind: "custom", text: "  Offline saves replace only the network restriction.\r\n" }
      : { kind, recordID: kind === "requirement" ? view.requirements[0]!.id : view.sources[0]!.id };
    const requestID = randomUUID();
    assert.throws(() => store.resolveSavedResponse(p.id, f.project.revision, requestID, f.blocked.id, view.key, choice));
    assert.throws(() => store.resolveSavedResponse(p.id, p.revision, requestID, f.blocked.id, f.view.key, choice));
    assert.throws(() => store.resolveSavedResponse(p.id, p.revision, requestID, f.blocked.id, view.key, { kind: "source", recordID: p.sources[0]!.id }));
    const other = store.create("Other project", "Other idea", p.model);
    assert.throws(() => store.resolveSavedResponse(other.id, other.revision, requestID, f.blocked.id, view.key, choice));
    const saved = store.resolveSavedResponse(p.id, p.revision, requestID, f.blocked.id, view.key, choice);
    if (kind === "uncited") assert.deepEqual(saved.resolution.supersededRecordIDs, [view.requirements[0]!.id], "Do not supersede an unidentified earlier source");
    assert.equal(saved.reused, false);
    assert.equal(store.resolveSavedResponse(p.id, p.revision, requestID, f.blocked.id, view.key, choice).reused, true);
    assert.throws(() => store.resolveSavedResponse(p.id, p.revision, requestID, f.blocked.id, view.key, { kind: "custom", text: "Different" }));
    const current = store.get(p.id), item = store.submissions(p.id).find(s => s.id === f.item.id)!;
    assert.equal(current.revision, p.revision + 1); assert.deepEqual(current.sources.slice(0, -1), p.sources);
    assert.deepEqual(current.requirements, p.requirements); assert.deepEqual(item.input, f.item.input);
    assert.deepEqual(store.getJob(f.blocked.id), f.blocked);
    assert.equal(currentSavedResponseResolution(current, item)?.id, requestID);
    assert.equal(currentSavedResponseResolution(p, item), undefined);
    const authorityProject = structuredClone(current), target = authorityProject.requirements[0]!;
    target.status = "accepted";
    const extra = { ...structuredClone(target), id: randomUUID(), statement: "Unrelated requirement" }; authorityProject.requirements.push(extra);
    const authorityJob = { ...f.blocked, context: { ...f.blocked.context!, includedIDs: [...authorityProject.sources.map(s => s.id), target.id, extra.id] } };
    const update = (id: string): Analysis => ({ ...empty(), specificationUpdates: { format: 1, changes: [{ type: "revise", requirementID: id,
      statement: "Chosen rule", rationale: "Explicit resolution", acceptance: ["Chosen outcome"], sourceIDs: [saved.resolution.sourceID], reason: "Human chose the rule" }] } });
    // Remove the narrower original scope to exercise the resolution's own gate.
    const broadItem = { ...item, answerScope: undefined };
    assert.throws(() => applySpecificationUpdates(authorityProject, structuredClone(authorityProject), update(extra.id), new Map(), authorityJob, [broadItem], randomUUID), /outside its named requirements/);
    const revised = structuredClone(authorityProject);
    applySpecificationUpdates(authorityProject, revised, update(target.id), new Map(), authorityJob, [item], randomUUID);
    assert.equal(revised.requirements[0]!.statement, "Chosen rule");
    let reads = 0, checks = 0; const seen = new Set<string>();
    const job = store.beginJob(p.id, current.revision).job; store.claimJob(job.id, Date.now() + 60000);
    const paused = await runSubmissionStages(store, { async analyze(_p, { context }) {
      reads++; assert.equal(context.manifest.submissionStage!.phase, "read");
      assert.ok(context.manifest.includedIDs.includes(saved.resolution.sourceID));
      for (const id of saved.resolution.supersededRecordIDs) assert.ok(context.manifest.includedIDs.includes(id),
        "The new decision's exact competing originals must be detailed before drafting, not discovered by later checks");
      const prompt = discoveryPrompt(current, context);
      assert.match(prompt, /separate new rule cannot substitute/); assert.match(prompt, /not discard that record's unrelated conditions/);
      return f.output();
    } }, current, job, item, f.task, { signal: new AbortController().signal, research: false, limits: { requests: 1, durationMs: 60000 } });
    assert.equal(paused.status, "interrupted", paused.diagnostic); assert.equal(reads, 1);
    const result = await new DiscoveryService(store, { async analyze(_p, { context }) {
      assert.equal(context.manifest.submissionStage!.phase, "check", "Continuation must not restart the fresh draft");
      checks++; context.manifest.includedIDs.forEach(id => seen.add(id)); return { submissionCheck: { valid: true, reason: "Checked against new human decision and all current evidence" } };
    } }).analyze(p.id, current.revision, { ...f.task, submissionIDs: [item.id], research: false });
    assert.equal(result.status, "completed", result.diagnostic); assert.ok(checks > 0);
    assert.ok(seen.has(saved.resolution.sourceID)); assert.ok(seen.has(p.sources.at(-1)!.id));
    assert.equal(result.submissionWork!.humanResolution!.resolutionID, requestID);
    assert.deepEqual(result.submissionWork!.receipts[0], paused.submissionWork!.receipts[0]);
    assert.deepEqual(store.getJob(f.blocked.id), f.blocked);
    const latest = store.get(p.id), wire = renderWorkspace(latest, undefined, continuationState(latest, store.jobs(p.id), store.submissions(p.id), rev => store.get(p.id, rev)));
    assert.equal(JSON.parse(wire["state.json"]!).formatVersion, 85);
    const decoded = decodePortable(wire, p.model);
    assert.deepEqual(decoded.continuation.submissions.find(s => s.id === item.id)!.resolutions, item.resolutions);
    assert.ok(decoded.continuation.jobs.some(j => j.id === f.blocked.id));
    assert.throws(() => decodePortable({ ...wire, "state.json": JSON.stringify({ ...JSON.parse(wire["state.json"]!), formatVersion: 84 }) }, p.model), /format 85/);
    const legacyJobs = structuredClone(store.jobs(p.id));
    for (const j of legacyJobs) if (j.submissionWork?.humanResolution) delete j.submissionWork.humanResolution.taskPolicy;
    const legacyWire = renderWorkspace(latest, undefined, continuationState(latest, legacyJobs, store.submissions(p.id), rev => store.get(p.id, rev)));
    assert.equal(JSON.parse(legacyWire["state.json"]!).formatVersion, 85, "Missing historical taskPolicy cannot erase the new proposal-support reader fence");
    assert.deepEqual(decodePortable(legacyWire, p.model).continuation.submissions.find(s => s.id === item.id)!.resolutions, item.resolutions);
    store.assertSubmissionResolution(latest, item, legacyJobs.find(j => j.id === result.id)!.submissionWork!);
  } finally { store.close(); }
});

test("inline decision upgrade 90→91 preserves history, rejects future markers transactionally and reopens repeatedly", async () => {
  mkdirSync(resolve(".reqwizit-state/tests"), { recursive: true });
  const directory = mkdtempSync(resolve(".reqwizit-state/tests/human-resolution-")), file = join(directory, "state.sqlite");
  const f = await inlineConflict(file); let store = f.store, open = true;
  try {
    const original = store.get(f.project.id), blocked = store.getJob(f.blocked.id);
    store.close(); open = false;
    const older = new Database(file); older.exec("DELETE FROM migration_history WHERE version>=91; PRAGMA user_version=90"); older.close();
    store = new ProjectStore(file); open = true; assert.deepEqual(store.get(original.id), original); assert.deepEqual(store.getJob(blocked.id), blocked);
    const view = store.submissionConflictView(original, blocked)!;
    const saved = store.resolveSavedResponse(original.id, original.revision, randomUUID(), blocked.id, view.key, { kind: "custom", text: "Explicit fixture rule" });
    const project = store.get(original.id), item = store.submissions(project.id).find(s => s.id === f.item.id)!;
    const root = join(directory, "portable-clone"); mkdirSync(root);
    store.connectWorkspace(project.id, project.revision, root); assert.equal(store.syncWorkspace(project.id)?.status, "saved");
    const clone = new ProjectStore(":memory:");
    try {
      const adopted = clone.openWorkspace(root, project.model), cloned = clone.submissions(adopted.id).find(s => s.id === item.id)!;
      assert.deepEqual(cloned.resolutions, item.resolutions); assert.deepEqual(adopted.sources, project.sources);
      assert.equal(currentSavedResponseResolution(adopted, cloned)!.id, saved.resolution.id);
      assert.deepEqual(clone.getJob(blocked.id).submissionWork, blocked.submissionWork);
      let reads = 0, checks = 0;
      const completed = await new DiscoveryService(clone, { async analyze(_p, { context }) {
        if (context.manifest.submissionStage!.phase === "read") { reads++; return f.output(); }
        checks++; return { submissionCheck: { valid: true, reason: "Fresh adopted decision verified" } };
      } }).analyze(adopted.id, adopted.revision, { ...f.task, submissionIDs: [item.id], research: false });
      assert.equal(completed.status, "completed", completed.diagnostic); assert.equal(reads, 1); assert.ok(checks > 0);
    } finally { clone.close(); }
    store.close(); open = false;
    const db = new Database(file), future = structuredClone(item); (future.resolutions![0] as { policy: string }).policy = "future-decision";
    db.prepare("UPDATE submissions SET payload=? WHERE id=?").run(JSON.stringify(future), item.id);
    db.exec("DELETE FROM migration_history WHERE version>=91; PRAGMA user_version=90"); db.close();
    assert.throws(() => new ProjectStore(file));
    const check = new Database(file); assert.equal(check.pragma("user_version", { simple: true }), 90);
    assert.equal((check.prepare("SELECT payload FROM submissions WHERE id=?").get(item.id) as { payload: string }).payload, JSON.stringify(future));
    check.prepare("UPDATE submissions SET payload=? WHERE id=?").run(JSON.stringify(item), item.id); check.close();
    for (const target of ["source", "work"] as const) {
      const corrupt = new Database(file), futureProject = structuredClone(project), futureJob = structuredClone(blocked);
      if (target === "source") {
        (futureProject.sources.at(-1)!.savedResponseResolution as { format: number }).format = 99;
        corrupt.prepare("UPDATE projects SET payload=? WHERE id=?").run(JSON.stringify(futureProject), project.id);
      } else {
        futureJob.submissionWork!.humanResolution = { format: 99 as 1, resolutionID: saved.resolution.id, sourceID: saved.resolution.sourceID, sourceJobID: blocked.id };
        corrupt.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(futureJob), blocked.id);
      }
      corrupt.close(); assert.throws(() => new ProjectStore(file));
      const retry = new Database(file); assert.equal(retry.pragma("user_version", { simple: true }), 90);
      retry.prepare("UPDATE projects SET payload=? WHERE id=?").run(JSON.stringify(project), project.id);
      retry.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(blocked), blocked.id); retry.close();
    }
    for (let i = 0; i < 2; i++) {
      store = new ProjectStore(file); open = true;
      assert.deepEqual(store.get(project.id), project); assert.deepEqual(store.getJob(blocked.id), blocked);
      assert.deepEqual(store.submissions(project.id).find(s => s.id === item.id), item);
      assert.equal(store.resolveSavedResponse(project.id, original.revision, saved.resolution.id, blocked.id, view.key, saved.resolution.choice).reused, true);
      store.close(); open = false;
    }
  } finally { if (open) store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("a second inline decision retains both histories and historical resolution replay", async () => {
  const f = await inlineConflict(); const store = f.store;
  try {
    const first = store.resolveSavedResponse(f.project.id, f.project.revision, randomUUID(), f.blocked.id, f.view.key, { kind: "custom", text: "First explicit rule" });
    const p = store.get(f.project.id);
    const rejected = await new DiscoveryService(store, { async analyze(_p, { context }) {
      return context.manifest.submissionStage!.phase === "read" ? f.output() : { submissionCheck: { valid: false,
        reason: `Still conflicting requirement ${f.view.requirements[0]!.id} and source ${f.earlier.id}. A narrower exception is needed.` } };
    } }).analyze(p.id, p.revision, { ...f.task, submissionIDs: [f.item.id], research: false });
    assert.equal(rejected.status, "failed", rejected.diagnostic);
    const item = store.submissions(p.id).find(s => s.id === f.item.id)!;
    item.jobID = rejected.id; item.status = "needs-attention"; store.saveSubmission(item);
    const view = store.submissionConflictView(p, rejected)!; assert.ok(view);
    const second = store.resolveSavedResponse(p.id, p.revision, randomUUID(), rejected.id, view.key, { kind: "custom", text: "Second explicit exception" });
    const latest = store.get(p.id), updated = store.submissions(p.id).find(s => s.id === item.id)!;
    assert.equal(updated.resolutions!.length, 2); assert.equal(second.resolution.supersedesResolutionID, first.resolution.id);
    assert.equal(latest.sources.at(-1)!.supersedes, first.resolution.sourceID);
    assert.deepEqual(latest.sources.slice(0, -1), p.sources);
    assert.equal(currentSavedResponseResolution(p, updated)!.id, first.resolution.id);
    assert.equal(currentSavedResponseResolution(latest, updated)!.id, second.resolution.id);
    store.assertSubmissionResolution(p, updated, rejected.submissionWork!);
    assert.throws(() => store.assertSubmissionResolution(latest, updated, rejected.submissionWork!), /does not match/);
    assert.deepEqual(store.getJob(f.blocked.id), f.blocked); assert.deepEqual(store.getJob(rejected.id), rejected);
  } finally { store.close(); }
});

test("inline conflict refuses changed cited evidence and defers to an already-published clarification", async () => {
  const f = await inlineConflict(); const store = f.store;
  try {
    const clarification = await new DiscoveryService(store, { async analyze(_p, { context }) {
      if (context.manifest.readinessStage?.phase === "read" && !context.manifest.includedIDs.includes(f.item.appliedSourceID!))
        return { clarificationRead: { summary: "Retain earlier question", keepQuestions: decodeWire(context.data).draft.questions.length ? [0] : [], questions: [] } };
      return context.manifest.readinessStage?.phase === "check" ? { clarificationVerdict: { keepQuestions: [0], summary: "Human choice needed" } }
        : conflictQuestion(f.item.appliedSourceID!);
    } }).analyze(f.project.id, f.project.revision, { readinessQuestions: submissionQuestionTask(f.project, "inbox", f.blocked) });
    assert.equal(clarification.status, "completed", clarification.diagnostic);
    const p = store.get(f.project.id); assert.ok(p.questions.some(q => q.status === "pending"));
    assert.equal(store.submissionConflictView(p, f.blocked), undefined);
    assert.throws(() => store.resolveSavedResponse(p.id, p.revision, randomUUID(), f.blocked.id, f.view.key, { kind: "custom", text: "Competing decision" }));
  } finally { store.close(); }
  const changed = await inlineConflict();
  try {
    const p = structuredClone(changed.project); p.requirements[0]!.statement = "Different cited rule";
    assert.equal(changed.store.submissionConflictView(p, changed.blocked), undefined);
  } finally { changed.store.close(); }
});

for (const outcome of ["valid", "rejected"] as const) test(`oversized scoped corrective read uses exact target support and retains every mandatory verification: ${outcome}`, async () => {
  mkdirSync(resolve(".reqwizit-state/tests"), { recursive: true });
  const directory = mkdtempSync(resolve(".reqwizit-state/tests/target-correction-")), file = join(directory, "state.sqlite"), f = fixture(file, "answer", false, 0);
  // Fine-grained originals let frozen verification fill a packet nearly to its
  // cap, reproducing correction-overhead overflow without huge history fixtures.
  for (let i = 0; i < 260; i++) f.project.sources.push({ id: randomUUID(), kind: "note", epicID: "project", text: `Exact guardrail ${i}: ${randomBytes(500).toString("hex")}` });
  f.project = projectSchema.parse(f.project);
  const seed = new Database(file); seed.prepare("UPDATE projects SET payload=? WHERE id=?").run(JSON.stringify(f.project), f.project.id);
  seed.prepare("UPDATE revisions SET payload=? WHERE project_id=? AND revision=?").run(JSON.stringify(f.project), f.project.id, f.project.revision); seed.close();
  let store = f.store, open = true, originalChecks = 0;
  try {
    const original = await new DiscoveryService(store, { async analyze(_p, { context }) {
      if (context.manifest.submissionStage!.phase === "read") return f.output();
      originalChecks++;
      return { submissionCheck: { valid: originalChecks === 1, reason: originalChecks === 1 ? "First original batch checked" : "A draft error may need correction against the original saved answer" } };
    } }).analyze(f.project.id, f.project.revision, { ...f.task, submissionIDs: [f.item.id], research: false });
    assert.equal(original.status, "failed", original.diagnostic); assert.ok(original.submissionWork!.proposalRead); assert.ok(original.submissionWork!.verification);
    const clarification = await new DiscoveryService(store, { async analyze(_p, { context }) {
      return context.manifest.readinessStage?.phase === "check" ? { clarificationVerdict: { keepQuestions: [], summary: `No new human decision established. ${randomBytes(900).toString("hex")}` } } : empty();
    } }).analyze(f.project.id, f.project.revision, { readinessQuestions: submissionQuestionTask(f.project, "inbox", original) });
    assert.equal(clarification.status, "completed", clarification.diagnostic);
    const p = store.get(f.project.id), w = original.submissionWork!, m = submissionMaterials(p, f.item, w.task, undefined, w.supportPolicy);
    const repair = submissionDraftRepair(m, w, store.jobs(p.id))!;
    assert.equal(repair.contextPolicy, "target-support-v1", JSON.stringify({ originalCharacters: original.context?.characters, conclusionCharacters: repair.conclusion.length }));
    const before = { ...w, receipts: w.receipts.slice(0, -1) }, draft = replaySubmissionStages(m, before).draft;
    const legacyIDs = submissionStageContext(m, before, draft).manifest.includedIDs;
    assert.throws(() => submissionStageContext(m, { ...w, attempts: 0, draftRepair: { ...repair, contextPolicy: undefined, evidenceIDs: legacyIDs } }, draft), ContextBudgetError);
    const next = { ...w, attempts: 0, draftRepair: repair }, context = submissionStageContext(m, next, replaySubmissionStages(m, next).draft);
    assert.ok(context.manifest.characters < 96000); assert.ok(context.manifest.includedIDs.length < legacyIDs.length);
    assert.ok(w.proposalRead!.recordIDs.every(id => context.manifest.includedIDs.includes(id)));
    assert.throws(() => replaySubmissionStages(m, { ...next, draftRepair: { ...repair, evidenceIDs: repair.evidenceIDs.slice(1) } }), /exact evidence/);
    const lookup = context.manifest.omittedIDs.find(id => p.sources.some(s => s.id === id))!; assert.ok(lookup);
    const job = store.beginJob(p.id, p.revision).job; store.claimJob(job.id, Date.now() + 60000);
    let correctionCalls = 0;
    const paused = await runSubmissionStages(store, { async analyze(_p, { context: c }) {
      correctionCalls++; assert.equal(c.manifest.submissionStage!.phase, "read");
      assert.ok(c.manifest.characters <= 96000);
      assert.equal(decodeWire(c.data).submissionStage.draftRepair.contextPolicy, "target-support-v1");
      if (!c.manifest.includedIDs.includes(lookup)) return { submissionEvidence: { recordIDs: [lookup] } };
      return f.output();
    } }, p, job, f.item, f.task, { signal: new AbortController().signal, research: false, limits: { requests: 2, durationMs: 60000 } });
    assert.equal(paused.status, "interrupted", paused.diagnostic); assert.equal(correctionCalls, 2);
    assert.deepEqual(paused.submissionWork!.receipts.slice(0, w.receipts.length), w.receipts);
    assert.equal(paused.submissionWork!.draftRepair!.priorAttempts, w.attempts);
    assert.equal(paused.submissionWork!.receipts.at(-1)!.attempt, 2);
    assert.deepEqual(store.get(p.id), p);
    const wire = renderWorkspace(p, undefined, continuationState(p, store.jobs(p.id), store.submissions(p.id), revision => store.get(p.id, revision)));
    assert.equal(JSON.parse(wire["state.json"]!).formatVersion, 61);
    assert.deepEqual(decodePortable(wire, p.model).continuation.jobs.find(j => j.id === paused.id)!.submissionWork, paused.submissionWork);
    assert.throws(() => decodePortable({ ...wire, "state.json": JSON.stringify({ ...JSON.parse(wire["state.json"]!), formatVersion: 60 }) }, p.model), /format 61/);
    store.close(); open = false;
    const future = structuredClone(paused); (future.submissionWork!.draftRepair as { contextPolicy: string }).contextPolicy = "future-corrective-context";
    const db = new Database(file); db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(future), paused.id);
    db.exec("DELETE FROM migration_history WHERE version>=90; PRAGMA user_version=89"); db.close();
    assert.throws(() => new ProjectStore(file));
    const check = new Database(file); assert.equal(check.pragma("user_version", { simple: true }), 89);
    assert.equal((check.prepare("SELECT payload FROM jobs WHERE id=?").get(paused.id) as { payload: string }).payload, JSON.stringify(future));
    check.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(paused), paused.id); check.close();
    for (let i = 0; i < 2; i++) {
      store = new ProjectStore(file); open = true;
      assert.deepEqual(store.getJob(original.id), original); assert.deepEqual(store.getJob(clarification.id), clarification); assert.deepEqual(store.getJob(paused.id), paused);
      if (i === 0) { store.close(); open = false; }
    }
    let checks = 0; const verified = new Set<string>();
    const result = await new DiscoveryService(store, { async analyze(_p, { context: c }) {
      assert.equal(c.manifest.submissionStage!.phase, "check", "Do not repeat original reads or the accepted corrective draft/lookups");
      assert.ok(c.manifest.characters <= 96000); checks++; c.manifest.includedIDs.forEach(id => verified.add(id));
      return { submissionCheck: { valid: outcome === "valid", reason: outcome === "valid" ? "Replacement draft checked against exact original evidence" : "Unresolved human conflict remains" } };
    } }).analyze(p.id, p.revision, { ...f.task, submissionIDs: [f.item.id], research: false });
    assert.equal(result.status, outcome === "valid" ? "completed" : "failed", result.diagnostic);
    if (outcome === "valid") { assert.equal(checks, w.batches.length); assert.ok(m.evidenceIDs.every(id => verified.has(id))); }
    else { assert.equal(checks, 1); assert.deepEqual(store.get(p.id), p); }
    assert.deepEqual(result.submissionWork!.receipts.slice(0, paused.submissionWork!.receipts.length), paused.submissionWork!.receipts);
    assert.deepEqual(store.getJob(original.id), original); assert.deepEqual(store.getJob(clarification.id), clarification);
  } finally { if (open) store.close(); rmSync(directory, { recursive: true, force: true }); }
});

function missingOriginalSupportFixture(file: string) {
  const f = fixture(file, "answer"), p = structuredClone(f.project), target = p.requirements[0]!, ownerID = randomUUID(), oldID = randomUUID(), currentID = randomUUID();
  const owner = { ...target, id: ownerID, statement: "Historical approval owner", status: "accepted" as const, sourceIDs: [p.sources[0]!.id, currentID], reviewNote: "" };
  const text = `Requirement ${ownerID}: ${owner.statement}\nAcceptance scenarios: ${JSON.stringify(owner.acceptance)}\nHuman decision: accepted\nAddendum: `;
  p.requirements.push(owner); target.sourceIDs.push(oldID); target.status = "accepted";
  p.sources.push({ id: oldID, kind: "confirmation", text, requirementID: ownerID, epicID: "inbox" },
    { id: currentID, kind: "confirmation", text, requirementID: ownerID, epicID: "inbox", supersedes: oldID });
  f.project = projectSchema.parse(p);
  // Curated old snapshot: a target cites another requirement's superseded approval.
  // Preserve that exact supported history; no fixture/app decision is rewritten.
  const db = new Database(file);
  db.prepare("UPDATE projects SET payload=? WHERE id=?").run(JSON.stringify(f.project), p.id);
  db.prepare("UPDATE revisions SET payload=? WHERE project_id=? AND revision=?").run(JSON.stringify(f.project), p.id, p.revision); db.close();
  return { ...f, oldID };
}

for (const mode of ["fresh", "legacy-four", "legacy-twelve", "rejected-check", "exhausted-recovery"] as const) test(`original supporting records omitted by projection are actually loaded: ${mode}`, async () => {
  mkdirSync(resolve(".reqwizit-state/tests"), { recursive: true });
  const directory = mkdtempSync(resolve(".reqwizit-state/tests/original-support-")), file = join(directory, "state.sqlite");
  const f = missingOriginalSupportFixture(file); let store = f.store;
  try {
    const legacy = submissionMaterials(f.project, f.item, f.task);
    assert.ok(submissionOriginalSupportGap(legacy).includes(f.oldID));
    let original: import("../core/model.js").Job | undefined;
    if (mode !== "fresh") {
      const w = planSubmissionStages(legacy), first = store.beginJob(f.project.id, f.project.revision).job; store.claimJob(first.id, Date.now() + 60000);
      w.attempts = mode === "legacy-four" ? 4 : 12;
      if (w.attempts === 12) {
        w.allowanceExtensions = [{ step: 0, additionalRequests: 4, atRevision: f.project.revision, jobID: first.id }];
        w.transportRecovery = { format: 1, policy: "headerless-sse-v1", step: 0, priorAttempts: 8, additionalRequests: 4, atRevision: f.project.revision, jobID: first.id, failedJobID: first.id };
      }
      store.checkpointSubmission(first.id, w, submissionStageContext(legacy, w, replaySubmissionStages(legacy, w).draft).manifest);
      store.failJob(first.id, "failed", "A changed specification target requires all original supporting sources loaded in this request; request submissionEvidence first.");
      f.item.jobID = first.id; f.item.status = "needs-attention"; store.saveSubmission(f.item);
      original = store.getJob(first.id);
      store.close(); const older = new Database(file); older.exec("DELETE FROM migration_history WHERE version>=89; DROP INDEX startup_jobs_original_support; PRAGMA user_version=88"); older.close();
      store = new ProjectStore(file); assert.deepEqual(store.getJob(first.id), original);
      assert.equal(store.submissionAllowanceForJob(original).recovery, "target-originals-v1");
      store.extendSubmissionAllowance(f.project.id, f.project.revision, f.item.id, first.id);
      const granted = store.getJob(first.id);
      assert.equal(granted.submissionWork!.attempts, original.submissionWork!.attempts);
      assert.deepEqual(granted.submissionWork!.batches, original.submissionWork!.batches);
      assert.ok(granted.submissionWork!.supportRecovery);
      assert.throws(() => store.extendSubmissionAllowance(f.project.id, f.project.revision, f.item.id, first.id), /cannot receive another allowance/);
      store.close(); store = new ProjectStore(file); assert.deepEqual(store.getJob(first.id), granted);
    }
    let reads = 0, checks = 0;
    const service = new DiscoveryService(store, { async analyze(_p, { context }) {
      if (context.manifest.submissionStage!.phase === "check") { checks++; return { submissionCheck: { valid: mode !== "rejected-check", reason: mode === "rejected-check" ? "Exact supporting history contradicts this proposed update" : "Checked exact original evidence" } }; }
      reads++; assert.ok(context.manifest.includedIDs.includes(f.oldID));
      const wire = decodeWire(context.data) as { sources: Project["sources"] };
      assert.deepEqual(wire.sources.find(s => s.id === f.oldID), f.project.sources.find(s => s.id === f.oldID));
      if (mode === "exhausted-recovery") throw new Error("Controlled recovery failure");
      return { ...empty(), specificationUpdates: { format: 1, changes: [{ type: "revise", requirementID: f.project.requirements[0]!.id,
        statement: "Save reports offline", rationale: "Explicit saved answer", acceptance: ["Report remains accessible offline"], sourceIDs: [f.item.appliedSourceID!], reason: "Apply only the scoped answer" }] } };
    } });
    let result = await service.analyze(f.project.id, f.project.revision, { ...f.task, submissionIDs: [f.item.id], research: false });
    if (mode === "exhausted-recovery") {
      for (let i = 0; i < 4; i++) result = await service.analyze(f.project.id, f.project.revision, { ...f.task, submissionIDs: [f.item.id], research: false });
      assert.equal(reads, 4); assert.equal(result.submissionWork!.attempts, 16);
      assert.match(result.diagnostic!, /original-support recovery exhausted/);
      assert.equal(store.submissionAllowanceForJob(result).canExtend, false);
      assert.deepEqual(store.get(f.project.id), f.project); return;
    }
    assert.equal(result.status, mode === "rejected-check" ? "failed" : "completed", result.diagnostic);
    assert.equal(reads, 1); assert.ok(checks > 0); assert.equal(result.submissionWork!.supportPolicy, "target-originals-v1");
    assert.equal(result.submissionWork!.receipts[0]!.attempt, original ? original.submissionWork!.attempts + 1 : 1);
    if (mode === "rejected-check") assert.deepEqual(store.get(f.project.id), f.project);
    else assert.equal(store.get(f.project.id).requirements[0]!.statement, "Save reports offline");
    assert.deepEqual(store.get(f.project.id).sources, f.project.sources);
    const current = store.get(f.project.id), wire = renderWorkspace(current, undefined, continuationState(current, store.jobs(current.id), store.submissions(current.id), revision => store.get(current.id, revision)));
    assert.equal(JSON.parse(wire["state.json"]!).formatVersion, 60);
    assert.deepEqual(decodePortable(wire, current.model).continuation.jobs.find(j => j.id === result.id)!.submissionWork, result.submissionWork);
    assert.throws(() => decodePortable({ ...wire, "state.json": JSON.stringify({ ...JSON.parse(wire["state.json"]!), formatVersion: 59 }) }, current.model), /format 60/);
    for (let i = 0; i < 2; i++) { store.close(); store = new ProjectStore(file); assert.deepEqual(store.getJob(result.id), result); }
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("88 to 89 support recovery upgrade rolls back future policies and preserves old grants on repeated reopen", () => {
  mkdirSync(resolve(".reqwizit-state/tests"), { recursive: true });
  const directory = mkdtempSync(resolve(".reqwizit-state/tests/support-upgrade-")), file = join(directory, "state.sqlite"), f = missingOriginalSupportFixture(file);
  let store = f.store, open = true;
  try {
    const m = submissionMaterials(f.project, f.item, f.task), w = planSubmissionStages(m), job = store.beginJob(f.project.id, f.project.revision).job;
    store.claimJob(job.id, Date.now() + 60000); w.attempts = 4;
    store.checkpointSubmission(job.id, w, submissionStageContext(m, w, replaySubmissionStages(m, w).draft).manifest);
    store.failJob(job.id, "failed", "Unfinished support-inventory failure");
    f.item.jobID = job.id; f.item.status = "needs-attention"; store.saveSubmission(f.item);
    store.extendSubmissionAllowance(f.project.id, f.project.revision, f.item.id, job.id);
    const saved = store.getJob(job.id); store.close(); open = false;
    for (const kind of ["supportPolicy", "supportRecovery"] as const) {
      const future = structuredClone(saved);
      if (kind === "supportPolicy") (future.submissionWork as { supportPolicy: string }).supportPolicy = "future-support-policy";
      else (future.submissionWork!.supportRecovery as { policy: string }).policy = "future-support-recovery";
      const payload = JSON.stringify(future), db = new Database(file);
      db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(payload, job.id);
      db.exec("DROP INDEX startup_jobs_original_support; DELETE FROM migration_history WHERE version>=89; PRAGMA user_version=88"); db.close();
      assert.throws(() => new ProjectStore(file));
      const check = new Database(file);
      assert.equal(check.pragma("user_version", { simple: true }), 88);
      assert.equal((check.prepare("SELECT payload FROM jobs WHERE id=?").get(job.id) as { payload: string }).payload, payload);
      check.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(saved), job.id); check.close();
      for (let i = 0; i < 2; i++) { store = new ProjectStore(file); open = true; assert.deepEqual(store.getJob(job.id), saved); store.close(); open = false; }
    }
  } finally { if (open) store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("missing original support cannot grant recovery when its exact body cannot fit", () => {
  mkdirSync(resolve(".reqwizit-state/tests"), { recursive: true });
  const directory = mkdtempSync(resolve(".reqwizit-state/tests/support-oversized-")), file = join(directory, "state.sqlite"), f = missingOriginalSupportFixture(file);
  try {
    const source = f.project.sources.find(s => s.id === f.oldID)!;
    source.text = source.text.replace("Historical approval owner", randomBytes(60000).toString("hex"));
    const db = new Database(file); db.prepare("UPDATE projects SET payload=? WHERE id=?").run(JSON.stringify(f.project), f.project.id);
    db.prepare("UPDATE revisions SET payload=? WHERE project_id=? AND revision=?").run(JSON.stringify(f.project), f.project.id, f.project.revision); db.close();
    const m = submissionMaterials(f.project, f.item, f.task); assert.ok(submissionOriginalSupportGap(m).includes(f.oldID));
    const w = planSubmissionStages(m), job = f.store.beginJob(f.project.id, f.project.revision).job; f.store.claimJob(job.id, Date.now() + 60000); w.attempts = 4;
    f.store.checkpointSubmission(job.id, w, submissionStageContext(m, w, replaySubmissionStages(m, w).draft).manifest);
    f.store.failJob(job.id, "failed", "Missing target support"); f.item.jobID = job.id; f.item.status = "needs-attention"; f.store.saveSubmission(f.item);
    const original = f.store.getJob(job.id);
    // The ordinary extension remains available, but no technical support recovery
    // can claim that the omitted body fits, lower evidence, or alter the layout.
    assert.notEqual(f.store.submissionAllowanceForJob(original).recovery, "target-originals-v1");
    assert.throws(() => planSubmissionStages(submissionMaterials(f.project, f.item, f.task, undefined, "target-originals-v1")), /cannot fit/);
    assert.deepEqual(f.store.getJob(job.id), original);
  } finally { f.store.close(); rmSync(directory, { recursive: true, force: true }); }
});

for (const outcome of ["success", "exhausted", "unrelated-error"] as const) test(`explicit headerless-stream recovery preserves eight spent attempts: ${outcome}`, async () => {
  mkdirSync(resolve(".reqwizit-state/tests"), { recursive: true });
  const directory = mkdtempSync(resolve(".reqwizit-state/tests/transport-recovery-")), file = join(directory, "state.sqlite");
  const f = fixture(file, "answer"); let store = f.store;
  try {
    f.project = store.setModel(f.project.id, f.project.revision, { ...f.project.model, connectionID: "synthetic-direct-registration" });
    const m = submissionMaterials(f.project, f.item, f.task), w = planSubmissionStages(m);
    const failed = store.beginJob(f.project.id, f.project.revision).job; store.claimJob(failed.id, Date.now() + 60000);
    w.attempts = 8; w.allowanceExtensions = [{ step: 0, additionalRequests: 4, atRevision: f.project.revision, jobID: failed.id }];
    store.checkpointSubmission(failed.id, w, submissionStageContext(m, w, replaySubmissionStages(m, w).draft).manifest);
    store.failJob(failed.id, "failed", outcome === "unrelated-error" ? "Unrelated malformed response" : "ChatGPT response request did not return an event stream; no result was accepted.");
    const source = store.getJob(failed.id);
    if (outcome === "success") f.project = store.note(f.project.id, f.project.revision, "Current evidence added after the failed transport calls", "project");
    store.close();
    const older = new Database(file); older.exec("DELETE FROM migration_history WHERE version>=88; PRAGMA user_version=87"); older.close();
    for (let i = 0; i < 2; i++) { store = new ProjectStore(file); assert.deepEqual(store.getJob(failed.id), source); store.close(); }
    store = new ProjectStore(file);
    const blocked = await new DiscoveryService(store, { async analyze() { assert.fail("Exhausted work must not dispatch"); } }).analyze(f.project.id, f.project.revision,
      { ...f.task, submissionIDs: [f.item.id], research: false });
    assert.match(blocked.diagnostic!, /eight-request allowance/);
    f.item.status = "needs-attention"; f.item.jobID = blocked.id; store.saveSubmission(f.item);
    assert.equal(store.submissionAllowanceForJob(blocked).canExtend, outcome !== "unrelated-error");
    if (outcome === "unrelated-error") {
      assert.throws(() => store.extendSubmissionAllowance(f.project.id, f.project.revision, f.item.id, blocked.id), /cannot receive another allowance/);
      assert.deepEqual(store.getJob(blocked.id), blocked); return;
    }
    assert.equal(store.submissionAllowanceForJob(blocked).recovery, "headerless-sse-v1");
    assert.equal(store.submissionAllowanceForJob({ ...blocked, model: { ...blocked.model, connectionID: "different-registration" } }).canExtend, false);
    assert.equal(store.submissionAllowanceForJob({ ...blocked, model: { ...blocked.model, modelID: "different-model" } }).canExtend, false);
    const foreignConsent = structuredClone(blocked); foreignConsent.submissionWork!.allowanceExtensions![0]!.jobID = randomUUID();
    assert.equal(store.submissionAllowanceForJob(foreignConsent).canExtend, false);
    const changedTask = structuredClone(blocked); changedTask.submissionWork!.task.recordIDs.push(randomUUID());
    assert.equal(store.submissionAllowanceForJob(changedTask).canExtend, false);
    assert.throws(() => store.extendSubmissionAllowance(f.project.id, f.project.revision + 1, f.item.id, blocked.id), /changed/);
    assert.throws(() => store.extendSubmissionAllowance(f.project.id, f.project.revision, f.item.id, failed.id), /cannot receive another allowance/);
    store.extendSubmissionAllowance(f.project.id, f.project.revision, f.item.id, blocked.id);
    const granted = store.getJob(blocked.id), recovery = granted.submissionWork!.transportRecovery!;
    assert.equal(granted.submissionWork!.attempts, 8); assert.equal(recovery.failedJobID, failed.id);
    assert.equal(submissionAllowance(granted.submissionWork!).limit, 12);
    assert.throws(() => store.extendSubmissionAllowance(f.project.id, f.project.revision, f.item.id, blocked.id), /cannot receive another allowance/);
    const wire = renderWorkspace(f.project, undefined, continuationState(f.project, store.jobs(f.project.id), store.submissions(f.project.id), revision => store.get(f.project.id, revision)));
    assert.equal(JSON.parse(wire["state.json"]!).formatVersion, 59);
    const portable = decodePortable(wire, f.project.model);
    assert.deepEqual(portable.continuation.jobs.find(j => j.id === granted.id)!.submissionWork, granted.submissionWork);
    assert.ok(portable.continuation.jobs.some(j => j.id === failed.id));
    assert.throws(() => decodePortable({ ...wire, "state.json": JSON.stringify({ ...JSON.parse(wire["state.json"]!), formatVersion: 58 }) }, f.project.model), /format 59/);
    for (let i = 0; i < 2; i++) { store.close(); store = new ProjectStore(file); assert.deepEqual(store.getJob(granted.id), granted); }
    let calls = 0;
    const adapterWithRecovery = { async analyze(p: Project, options: Parameters<import("./discovery.js").DiscoveryAdapter["analyze"]>[1]) {
      calls++;
      if (options.context.manifest.submissionStage!.step === 0) assert.equal(store.latestSubmissionWorkJob(p.id, f.item.id, "unused")!.submissionWork!.attempts, 8 + calls);
      if (outcome === "exhausted") throw new Error("Controlled recovery request failure");
      return adapter(f).analyze(p, options);
    } };
    const service = new DiscoveryService(store, adapterWithRecovery);
    let result = await service.analyze(f.project.id, f.project.revision, { ...f.task, submissionIDs: [f.item.id], research: false });
    if (outcome === "success") {
      assert.equal(result.status, "completed", result.diagnostic);
      assert.equal(result.submissionWork!.receipts[0]!.attempt, 9);
      assert.ok(result.submissionWork!.receipts.filter(r => r.step > 0).every(r => r.attempt <= 4));
    } else {
      for (let i = 0; i < 4; i++) result = await service.analyze(f.project.id, f.project.revision, { ...f.task, submissionIDs: [f.item.id], research: false });
      assert.equal(calls, 4); assert.equal(result.submissionWork!.attempts, 12);
      assert.match(result.diagnostic!, /twelve-request limit/);
      assert.equal(store.submissionAllowanceForJob(result).canExtend, false);
      assert.deepEqual(store.get(f.project.id), f.project);
    }
    assert.deepEqual(store.getJob(failed.id), source); assert.deepEqual(store.getJob(granted.id), granted);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("transport recovery upgrade rejects future grants transactionally and retries without changing old evidence", () => {
  mkdirSync(resolve(".reqwizit-state/tests"), { recursive: true });
  const directory = mkdtempSync(resolve(".reqwizit-state/tests/transport-upgrade-")), file = join(directory, "state.sqlite");
  const f = fixture(file); let store = f.store, open = true;
  try {
    const job = store.beginJob(f.project.id, f.project.revision).job; store.claimJob(job.id, Date.now() + 60000);
    const m = submissionMaterials(f.project, f.item, f.task), w = planSubmissionStages(m);
    w.attempts = 8; w.allowanceExtensions = [{ step: 0, additionalRequests: 4, atRevision: f.project.revision, jobID: job.id }];
    w.transportRecovery = { format: 1, policy: "headerless-sse-v1", step: 0, priorAttempts: 8, additionalRequests: 4, atRevision: f.project.revision, jobID: job.id, failedJobID: job.id };
    store.checkpointSubmission(job.id, w, submissionStageContext(m, w, replaySubmissionStages(m, w).draft).manifest);
    store.failJob(job.id, "failed", "Preserved grant"); const saved = store.getJob(job.id); store.close(); open = false;
    const future = structuredClone(saved); (future.submissionWork!.transportRecovery as { policy: string }).policy = "future-transport-recovery";
    const raw = JSON.stringify(future), db = new Database(file);
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(raw, job.id);
    db.exec("DROP INDEX startup_jobs_transport_recovery; DELETE FROM migration_history WHERE version>=88; PRAGMA user_version=87"); db.close();
    assert.throws(() => new ProjectStore(file));
    const check = new Database(file);
    assert.equal(check.pragma("user_version", { simple: true }), 87);
    assert.equal((check.prepare("SELECT payload FROM jobs WHERE id=?").get(job.id) as { payload: string }).payload, raw);
    check.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(saved), job.id); check.close();
    for (let i = 0; i < 2; i++) { store = new ProjectStore(file); open = true; assert.deepEqual(store.getJob(job.id), saved); store.close(); open = false; }
  } finally { if (open) store.close(); rmSync(directory, { recursive: true, force: true }); }
});

for (const spent of [1, 4, 8]) test(`changed evidence replans only unanswered work and retains ${spent} spent attempts across reopen`, async () => {
  mkdirSync(resolve(".reqwizit-state/tests"), { recursive: true });
  const directory = mkdtempSync(resolve(".reqwizit-state/tests/unanswered-replan-")), file = join(directory, "state.sqlite");
  const f = fixture(file, "answer"); let store = f.store;
  try {
    const originalMaterials = submissionMaterials(f.project, f.item, f.task), w = planSubmissionStages(originalMaterials);
    const first = store.beginJob(f.project.id, f.project.revision).job; store.claimJob(first.id, Date.now() + 60000);
    w.attempts = spent;
    if (spent === 8) w.allowanceExtensions = [{ step: 0, additionalRequests: 4, atRevision: f.project.revision, jobID: first.id }];
    store.checkpointSubmission(first.id, w, submissionStageContext(originalMaterials, w, empty()).manifest);
    store.failJob(first.id, "failed", "No response accepted; spent attempts retained");
    const original = store.getJob(first.id);
    let project = store.note(f.project.id, f.project.revision, "New mandatory human constraint", "project");
    const m = submissionMaterials(project, f.item, w.task);
    assert.notEqual(m.materialKey, w.materialKey);
    assert.throws(() => replaySubmissionStages(m, w), /evidence or stage plan changed/);
    assert.throws(() => replanUnansweredSubmission(m, originalMaterials, { ...w, planKey: "0".repeat(64) }), /evidence or stage plan changed/);
    const next = replanUnansweredSubmission(m, originalMaterials, w);
    assert.equal(next.attempts, spent); assert.deepEqual(next.allowanceExtensions, w.allowanceExtensions);
    assert.equal(next.materialKey, m.materialKey); assert.deepEqual(w, original.submissionWork);
    store.close(); store = new ProjectStore(file);
    let calls = 0;
    const service = new DiscoveryService(store, { async analyze() { calls++; throw new Error("Controlled request failure"); } });
    let result = await service.analyze(project.id, project.revision, { ...f.task, submissionIDs: [f.item.id], research: false });
    assert.equal(result.status, "failed", result.diagnostic);
    assert.match(result.diagnostic!, spent === 1 ? /Controlled request failure/ : spent === 4 ? /four-request allowance/ : /eight-request allowance/);
    assert.equal(calls, spent === 1 ? 1 : 0);
    assert.equal(result.submissionWork!.attempts, spent === 1 ? 2 : spent);
    assert.equal(result.submissionWork!.materialKey, m.materialKey);
    assert.deepEqual(store.getJob(first.id), original);
    assert.deepEqual(store.get(project.id), project);
    if (spent === 4) {
      f.item.status = "needs-attention"; f.item.jobID = result.id; store.saveSubmission(f.item);
      store.extendSubmissionAllowance(project.id, project.revision, f.item.id, result.id);
      assert.equal(calls, 0, "Explicit grant alone makes no request");
      result = store.getJob(result.id);
      assert.equal(result.submissionWork!.attempts, 4); assert.equal(submissionAllowance(result.submissionWork!).limit, 8);
    }
    const saved = structuredClone(result);
    const wire = renderWorkspace(project, undefined, continuationState(project, store.jobs(project.id), store.submissions(project.id), revision => store.get(project.id, revision)));
    assert.deepEqual(decodePortable(wire, project.model).continuation.jobs.find(j => j.id === result.id)!.submissionWork, result.submissionWork);
    for (let reopen = 0; reopen < 2; reopen++) {
      store.close(); store = new ProjectStore(file);
      assert.deepEqual(store.getJob(result.id), saved); assert.deepEqual(store.getJob(first.id), original);
    }
    project = store.note(project.id, project.revision, "Another mandatory constraint", "project");
    const retryJob = store.beginJob(project.id, project.revision).job; store.claimJob(retryJob.id, Date.now() + 60000);
    const retry = await runSubmissionStages(store, { async analyze() { assert.fail("No additional request"); } }, project, retryJob, f.item, f.task,
      { signal: new AbortController().signal, research: false, limits: { requests: 0, durationMs: 60000 } });
    // With a finite zero-request processing slice, the new layout is checkpointed
    // without spending another attempt, including after repeated evidence changes.
    assert.equal(retry.submissionWork!.attempts, saved.submissionWork!.attempts);
    assert.deepEqual(retry.submissionWork!.allowanceExtensions, saved.submissionWork!.allowanceExtensions);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("unanswered recovery rejects accepted evidence receipts and changed submission authority", () => {
  const f = fixture(":memory:", "answer");
  try {
    const original = submissionMaterials(f.project, f.item, f.task), w = planSubmissionStages(original);
    const first = f.store.beginJob(f.project.id, f.project.revision).job;
    const draft = replaySubmissionStages(original, w).draft;
    const context = submissionStageContext(original, w, draft);
    w.attempts = 1;
    acceptSubmissionStage(original, w, draft, { submissionEvidence: { recordIDs: [context.manifest.omittedIDs[0]!] } }, first);
    const changed = f.store.note(f.project.id, f.project.revision, "New mandatory constraint", "project"), m = submissionMaterials(changed, f.item, w.task);
    assert.throws(() => replanUnansweredSubmission(m, original, w), /after accepted work/);
    const unanswered = planSubmissionStages(original);
    const altered = { ...m, base: { ...m.base, submission: { ...m.base.submission, decisionBasis: undefined, appliedSourceID: "changed" } } };
    assert.throws(() => replanUnansweredSubmission(altered, original, unanswered), /authorization changed/);
  } finally { f.store.close(); }
});

test("new scoped answer proposes once then checks the complete evidence union instead of repeating full reads", async () => {
  const f = fixture(":memory:", "answer", false, 60), seen = new Set<string>();
  try {
    const m = submissionMaterials(f.project, f.item, f.task), legacy = planSubmissionStages(m);
    let reads = 0, checks = 0;
    const base = adapter(f, seen);
    const job = await new DiscoveryService(f.store, { async analyze(project, options) {
      if (options.context.manifest.submissionStage!.phase === "read") reads++; else checks++;
      return base.analyze(project, options);
    } }).analyze(f.project.id, f.project.revision, { ...f.task, submissionIDs: [f.item.id], research: false });
    assert.equal(job.status, "completed", job.diagnostic);
    assert.ok(job.submissionWork!.proposalRead); assert.equal(reads, 1);
    assert.equal(submissionReadSteps(job.submissionWork!), 1);
    assert.equal(checks, job.submissionWork!.verification?.batches.length ?? job.submissionWork!.batches.length);
    const diagnostic = f.store.discoveryDiagnostics(f.project.id, [job.id]).runs[0]!;
    assert.equal(diagnostic.savedWork.totalSteps, reads + checks);
    assert.equal(diagnostic.savedWork.phase, "complete");
    assert.ok(reads + checks < legacy.batches.length * 2);
    assert.deepEqual([...seen].sort(), [...m.evidenceIDs].sort());
    assert.deepEqual(f.store.get(f.project.id).sources, f.project.sources);
    assert.equal(f.store.get(f.project.id).requirements[0]!.statement, "Save reports offline");
    console.log(JSON.stringify({ fixtureOnly: true, legacyReads: legacy.batches.length, proposalReads: reads, mandatoryChecks: checks, totalRequests: reads + checks }));
  } finally { f.store.close(); }
});

for (const invalid of ["unrelated-target", "shared-question", "new-requirement", "review-change"] as const) test(`scoped ${invalid} draft stops before spending any verification request`, async () => {
  const f = fixture(":memory:", "answer");
  try {
    const output = f.output(), target = f.project.requirements[0]!.id, sourceID = f.item.appliedSourceID!;
    if (invalid === "unrelated-target") output.pendingChanges = { format: 1, changes: [{ type: "revise-requirement", requirementID: randomUUID(),
      statement: "Unrelated rewrite", rationale: "Not authorized", acceptance: ["Wrong target"], sourceIDs: [sourceID], reason: "Outside answer scope" }] };
    if (invalid === "shared-question") output.questions = [{ epicID: "project", text: "Set a global rule?", whyItMatters: "Unauthorized broader scope", evidenceIDs: [target],
      options: [{ label: "Yes", consequence: "Change shared behavior" }, { label: "No", consequence: "Keep existing behavior" }] }];
    if (invalid === "new-requirement") output.requirements = [{ statement: "A new capability", rationale: "Not scoped", acceptance: ["New behavior"], sourceIDs: [sourceID] }];
    if (invalid === "review-change") output.reviewChanges = [{ type: "reject", requirementID: target, sourceID, reason: "No review authority" }];
    const job = f.store.beginJob(f.project.id, f.project.revision).job; f.store.claimJob(job.id, Date.now() + 60000); let calls = 0;
    await assert.rejects(runSubmissionStages(f.store, { async analyze() { calls++; return output; } }, f.project, job, f.item, f.task,
      { research: false, signal: new AbortController().signal }), /Scoped answers can only/);
    assert.equal(calls, 1); assert.equal(f.store.getJob(job.id).submissionWork!.attempts, 1);
    assert.equal(f.store.getJob(job.id).submissionWork!.receipts.length, 0);
    assert.deepEqual(f.store.get(f.project.id), f.project);
  } finally { f.store.close(); }
});

test("scoped proposal checkpoints upgrade transactionally, survive reopen/portable roundtrip and resume only unpaid checks", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "scoped-proposal-upgrade-")), file = join(directory, "state.sqlite");
  const f = fixture(file, "answer"); let store = f.store;
  try {
    const job = store.beginJob(f.project.id, f.project.revision).job; store.claimJob(job.id, Date.now() + 60000);
    const paused = await runSubmissionStages(store, adapter(f), f.project, job, f.item, f.task,
      { research: false, signal: new AbortController().signal, limits: { requests: 1, durationMs: 60000 } });
    assert.equal(paused.status, "interrupted"); assert.ok(paused.submissionWork!.proposalRead);
    assert.equal(paused.submissionWork!.receipts.length, 1); assert.equal(submissionStep(paused.submissionWork!), 1);
    const diagnostic = store.discoveryDiagnostics(f.project.id, [paused.id]).runs[0]!;
    assert.equal(diagnostic.savedWork.totalSteps, submissionTotalSteps(paused.submissionWork!));
    assert.equal(diagnostic.savedWork.phase, "check");
    const original = structuredClone(paused), work = paused.submissionWork!;
    assert.throws(() => replaySubmissionStages(submissionMaterials(f.project, f.item, f.task), { ...work,
      proposalRead: { ...work.proposalRead!, recordIDs: work.proposalRead!.recordIDs.slice(1) } }), /plan changed|omitted/);
    const wire = renderWorkspace(f.project, undefined, continuationState(f.project, store.jobs(f.project.id), store.submissions(f.project.id), revision => store.get(f.project.id, revision)));
    assert.equal(JSON.parse(wire["state.json"]!).formatVersion, 55);
    assert.deepEqual(decodePortable(wire, f.project.model).continuation.jobs.find(j => j.id === paused.id)!.submissionWork, work);
    assert.throws(() => decodePortable({ ...wire, "state.json": JSON.stringify({ ...JSON.parse(wire["state.json"]!), formatVersion: 54 }) }, f.project.model), /format 55/);
    store.close(); const future = structuredClone(paused);
    (future.submissionWork!.proposalRead as { policy: string }).policy = "future-proposal-read";
    const db = new Database(file); db.exec("DELETE FROM migration_history WHERE version>=84; PRAGMA user_version=83");
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(future), paused.id); db.close();
    assert.throws(() => new ProjectStore(file));
    const repair = new Database(file); assert.equal(repair.pragma("user_version", { simple: true }), 83);
    assert.equal((repair.prepare("SELECT payload FROM jobs WHERE id=?").get(paused.id) as { payload: string }).payload, JSON.stringify(future));
    repair.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(original), paused.id); repair.close();
    for (let reopen = 0; reopen < 2; reopen++) { store = new ProjectStore(file); assert.deepEqual(store.getJob(paused.id), original); store.close(); }
    store = new ProjectStore(file); let calls = 0;
    const next = store.beginJob(f.project.id, f.project.revision).job; store.claimJob(next.id, Date.now() + 60000);
    const completed = await runSubmissionStages(store, { async analyze(_p, { context }) {
      calls++; assert.equal(context.manifest.submissionStage!.phase, "check");
      return { submissionCheck: { valid: true, reason: "Exact current evidence permits this scoped update" } };
    } }, f.project, next, f.item, f.task, { research: false, signal: new AbortController().signal });
    assert.equal(completed.status, "completed", completed.diagnostic);
    assert.equal(calls, submissionTotalSteps(completed.submissionWork!) - 1);
    assert.deepEqual(completed.submissionWork!.receipts[0], original.submissionWork!.receipts[0]);
    assert.deepEqual(store.getJob(paused.id), original);
  } finally { if ((store as unknown as { db: Database.Database }).db.open) store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("84 upgrade leaves a paid scoped all-read schedule unchanged and continues its remaining reads", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "scoped-legacy-reads-")), file = join(directory, "state.sqlite");
  const f = fixture(file, "answer"); let store = f.store;
  try {
    const m = submissionMaterials(f.project, f.item, f.task), work = planSubmissionStages(m), old = store.beginJob(f.project.id, f.project.revision).job;
    store.claimJob(old.id, Date.now() + 60000); work.attempts = 1;
    acceptSubmissionStage(m, work, replaySubmissionStages(m, { ...work, attempts: 0 }).draft, f.output(), old);
    const context = submissionStageContext(m, work, f.output()); store.checkpointSubmission(old.id, work, context.manifest);
    store.pauseSubmission(old.id, "Legacy paid read retained"); const original = store.getJob(old.id);
    store.close(); const db = new Database(file); db.exec("DELETE FROM migration_history WHERE version>=84; PRAGMA user_version=83"); db.close();
    for (let i = 0; i < 2; i++) { store = new ProjectStore(file); assert.deepEqual(store.getJob(old.id), original); store.close(); }
    store = new ProjectStore(file); let reads = 0;
    const next = store.beginJob(f.project.id, f.project.revision).job; store.claimJob(next.id, Date.now() + 60000);
    const completed = await runSubmissionStages(store, { async analyze(_p, { context }) {
      if (context.manifest.submissionStage!.phase === "read") { reads++; return { submissionKeep: true }; }
      return { submissionCheck: { valid: true, reason: "Original exact evidence verified" } };
    } }, f.project, next, f.item, f.task, { research: false, signal: new AbortController().signal });
    assert.equal(completed.status, "completed", completed.diagnostic); assert.equal(reads, work.batches.length - 1);
    assert.equal(completed.submissionWork!.proposalRead, undefined); assert.equal(completed.submissionWork!.planKey, original.submissionWork!.planKey);
    assert.deepEqual(completed.submissionWork!.receipts[0], original.submissionWork!.receipts[0]);
    assert.deepEqual(store.getJob(old.id), original);
  } finally { if ((store as unknown as { db: Database.Database }).db.open) store.close(); rmSync(directory, { recursive: true, force: true }); }
});

for (const outcome of ["reject", "malformed", "stale"] as const) test(`scoped proposal-first ${outcome} check cannot publish partial updates`, async () => {
  const f = fixture(":memory:", "answer"); let calls = 0;
  try {
    const job = await new DiscoveryService(f.store, { async analyze(_p, { context }) {
      calls++;
      if (context.manifest.submissionStage!.phase === "read") return f.output();
      if (outcome === "stale") { f.store.note(f.project.id, f.project.revision, "A newer human decision", "project"); return { submissionCheck: { valid: true, reason: "Outdated verdict" } }; }
      return outcome === "reject" ? { submissionCheck: { valid: false, reason: "A genuine earlier human rule conflicts" } } : { malformed: true };
    } }).analyze(f.project.id, f.project.revision, { ...f.task, submissionIDs: [f.item.id], research: false });
    assert.equal(job.status, outcome === "stale" ? "stale" : "failed", job.diagnostic); assert.equal(calls, 2);
    assert.deepEqual(f.store.get(f.project.id).requirements, f.project.requirements);
    assert.ok(job.submissionWork!.proposalRead); assert.equal(job.submissionWork!.receipts[0]!.step, 0);
  } finally { f.store.close(); }
});

test("cancelled scoped verification retains its proposal and charged check attempt without accepting late output", async () => {
  const f = fixture(":memory:", "answer"), controller = new AbortController();
  try {
    const job = f.store.beginJob(f.project.id, f.project.revision).job; f.store.claimJob(job.id, Date.now() + 60000);
    await assert.rejects(runSubmissionStages(f.store, { async analyze(_p, { context }) {
      if (context.manifest.submissionStage!.phase === "read") return f.output();
      controller.abort(new Error("Stop verification"));
      return { submissionCheck: { valid: true, reason: "Late verdict must not apply" } };
    } }, f.project, job, f.item, f.task, { research: false, signal: controller.signal }), /Stop verification/);
    f.store.failJob(job.id, "cancelled", "Stop verification");
    const stopped = f.store.getJob(job.id);
    assert.equal(stopped.status, "cancelled"); assert.equal(stopped.submissionWork!.receipts.length, 1);
    assert.equal(stopped.submissionWork!.attempts, 1); assert.deepEqual(f.store.get(f.project.id), f.project);
    const next = f.store.beginJob(f.project.id, f.project.revision).job; f.store.claimJob(next.id, Date.now() + 60000);
    let checks = 0;
    const completed = await runSubmissionStages(f.store, { async analyze(_p, { context }) {
      assert.equal(context.manifest.submissionStage!.phase, "check"); checks++;
      return { submissionCheck: { valid: true, reason: "Exact mandatory evidence permits the update" } };
    } }, f.project, next, f.item, f.task, { research: false, signal: new AbortController().signal });
    assert.equal(completed.status, "completed", completed.diagnostic);
    assert.equal(checks, submissionTotalSteps(completed.submissionWork!) - 1);
    assert.equal(completed.submissionWork!.receipts[1]!.attempt, 2);
    assert.deepEqual(completed.submissionWork!.receipts[0], stopped.submissionWork!.receipts[0]);
  } finally { f.store.close(); }
});

test("a fully checked legacy scope violation gets one explicit correction, retaining original reads and requiring every check again", async () => {
  const f = fixture(":memory:", "answer");
  try {
    const m = submissionMaterials(f.project, f.item, f.task), work = planSubmissionStages(m);
    const bad = { ...f.output(), questions: [{ epicID: "project", text: "Change a shared policy?", whyItMatters: "Outside this answer's scope",
      evidenceIDs: [f.project.requirements[0]!.id], options: [{ label: "Yes", consequence: "Broader change" }, { label: "No", consequence: "Keep shared policy" }] }] };
    const old = f.store.beginJob(f.project.id, f.project.revision).job; f.store.claimJob(old.id, Date.now() + 60000);
    let draft = replaySubmissionStages(m, work).draft;
    while (submissionStep(work) < submissionTotalSteps(work)) {
      const context = submissionStageContext(m, work, draft), response = context.manifest.submissionStage!.phase === "check"
        ? { submissionCheck: { valid: true, reason: "Legacy positive check" } } : submissionStep(work) === 0 ? bad : { submissionKeep: true as const };
      work.receipts.push({ step: submissionStep(work), attempt: 1, contextKey: createHash("sha256").update(JSON.stringify(context.data)).digest("hex"),
        atRevision: f.project.revision, jobID: old.id, model: old.model, response });
      draft = replaySubmissionStages(m, work).draft;
    }
    const manifest = submissionStageContext(m, { ...work, receipts: work.receipts.slice(0, -1) }, draft).manifest;
    manifest.includedIDs = m.evidenceIDs; f.store.checkpointSubmission(old.id, work, manifest);
    assert.throws(() => f.store.finishJob(old.id, bad), /Scoped answers can only/);
    f.store.failJob(old.id, "failed", "Original scoped write-boundary error"); const original = structuredClone(f.store.getJob(old.id));
    assert.equal(submissionScopedRepair(m, work, original)!.policy, "invalid-scoped-output-v1");
    let corrections = 0, checks = 0;
    const next = f.store.beginJob(f.project.id, f.project.revision).job; f.store.claimJob(next.id, Date.now() + 60000);
    const completed = await runSubmissionStages(f.store, { async analyze(_p, { context }) {
      if (context.manifest.submissionStage!.phase === "read") { corrections++; return f.output(); }
      checks++; return { submissionCheck: { valid: true, reason: "The corrected draft stays inside exact source scope" } };
    } }, f.project, next, f.item, f.task, { research: false, signal: new AbortController().signal });
    assert.equal(completed.status, "completed", completed.diagnostic);
    assert.equal(corrections, 1); assert.equal(checks, work.batches.length);
    assert.deepEqual(completed.submissionWork!.receipts.slice(0, work.receipts.length), work.receipts);
    assert.deepEqual(f.store.getJob(old.id), original);
    assert.equal(submissionScopedRepair(m, completed.submissionWork!, completed), undefined, "An existing correction cannot renew");
    const current = f.store.get(f.project.id), wire = renderWorkspace(current, undefined,
      continuationState(current, f.store.jobs(current.id), f.store.submissions(current.id), revision => f.store.get(current.id, revision)));
    assert.equal(JSON.parse(wire["state.json"]!).formatVersion, 55);
    assert.deepEqual(decodePortable(wire, current.model).continuation.jobs.find(j => j.id === completed.id)!.submissionWork, completed.submissionWork);
  } finally { f.store.close(); }
});

test("saved-response source-type errors stop at the producing read, before any paid verification", async () => {
  const f = fixture(":memory:", "answer", false, 19, true);
  try {
    const m = submissionMaterials(f.project, f.item, f.task), work = planSubmissionStages(m);
    const context = submissionStageContext(m, work, empty()), prompt = discoveryPrompt(f.project, context);
    const schema = JSON.parse(prompt.split("Stage response schema: ")[1]!.split("\nWorking evidence batch:")[0]!);
    const allowed = schema.anyOf[0].properties.requirements.items.properties.sourceIDs.items.enum as string[];
    assert.ok(allowed.includes(f.item.appliedSourceID!));
    assert.ok(!allowed.includes(f.project.questions[0]!.id)); assert.ok(!allowed.includes(f.project.requirements[0]!.id));
    const bad = { ...empty(), requirements: [{ epicID: "inbox", statement: "Retain a local report copy", rationale: "Offline behavior",
      acceptance: ["A report remains available offline"], sourceIDs: [f.project.questions[0]!.id] }] };
    const job = f.store.beginJob(f.project.id, f.project.revision).job; f.store.claimJob(job.id, Date.now() + 60000);
    let calls = 0;
    await assert.rejects(runSubmissionStages(f.store, { async analyze() { calls++; return bad; } }, f.project, job, f.item, f.task,
      { research: false, signal: new AbortController().signal }), /missing source/);
    assert.equal(calls, 1); const saved = f.store.getJob(job.id);
    assert.equal(saved.submissionWork!.attempts, 1); assert.equal(saved.submissionWork!.receipts.length, 0);
    assert.deepEqual(f.store.get(f.project.id), f.project);
  } finally { f.store.close(); }
});

test("legacy fully checked invalid citations recover once without replaying paid reads; correction survives upgrade/reopen and portable adoption", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "submission-citation-repair-")), file = join(directory, "state.sqlite");
  const f = fixture(file, "answer", false, 19, true); let store = f.store;
  try {
    const p = f.project, m = submissionMaterials(p, f.item, f.task), work = planSubmissionStages(m);
    const bad: Analysis = { ...empty(), requirements: [{ epicID: "inbox", statement: "Retain a local report copy", rationale: "Offline behavior",
      acceptance: ["A report remains available offline"], sourceIDs: [p.questions[0]!.id] }] };
    const old = store.beginJob(p.id, p.revision).job; store.claimJob(old.id, Date.now() + 60000);
    let draft = replaySubmissionStages(m, work).draft;
    while (submissionStep(work) < submissionTotalSteps(work)) {
      const context = submissionStageContext(m, work, draft), response = context.manifest.submissionStage!.phase === "check"
        ? { submissionCheck: { valid: true, reason: "Legacy positive verdict" } } : submissionStep(work) === 0 ? bad : { submissionKeep: true as const };
      // Exact older acceptance contract: the loaded question was wrongly accepted
      // as a requirement source. Keep all historical contexts and verdicts intact.
      work.receipts.push({ step: submissionStep(work), attempt: 1, contextKey: createHash("sha256").update(JSON.stringify(context.data)).digest("hex"),
        atRevision: p.revision, jobID: old.id, model: old.model, response });
      draft = replaySubmissionStages(m, work).draft;
    }
    const manifest = submissionStageContext(m, { ...work, receipts: work.receipts.slice(0, -1) }, draft).manifest;
    manifest.includedIDs = m.evidenceIDs;
    store.checkpointSubmission(old.id, work, manifest);
    assert.throws(() => store.finishJob(old.id, bad), /missing source/);
    store.failJob(old.id, "failed", "Requirement cites a question, not its source");
    const original = store.getJob(old.id), repair = submissionCitationRepair(m, work, original)!;
    assert.ok(repair); assert.equal(repair.policy, "invalid-requirement-evidence-v1");
    assert.equal(submissionCitationRepair(m, { ...work, attempts: 1 }, original), undefined);
    assert.equal(submissionCitationRepair(m, work, { ...original, status: "completed" }), undefined);
    assert.throws(() => store.assertSubmissionDraftRepair(p, f.item, { ...work,
      draftRepair: { ...repair, conclusion: "A forged error is not original evidence" } }), /unchanged original/);
    const next = store.beginJob(p.id, p.revision).job; store.claimJob(next.id, Date.now() + 60000);
    let corrections = 0;
    const paused = await runSubmissionStages(store, { async analyze(_p, { context }) {
      corrections++; assert.equal(context.manifest.submissionStage!.phase, "read");
      return { ...bad, requirements: bad.requirements.map(r => ({ ...r, sourceIDs: [f.item.appliedSourceID!] })) };
    } }, p, next, f.item, f.task, { research: false, signal: new AbortController().signal, limits: { requests: 1, durationMs: 60000 } });
    assert.equal(paused.status, "interrupted"); assert.equal(corrections, 1);
    assert.deepEqual(paused.submissionWork!.receipts.slice(0, work.receipts.length), work.receipts);
    const wire = renderWorkspace(p, undefined, continuationState(p, store.jobs(p.id), store.submissions(p.id), rev => store.get(p.id, rev)));
    assert.equal(JSON.parse(wire["state.json"]!).formatVersion, 54);
    assert.deepEqual(decodePortable(wire, p.model).continuation.jobs.find(j => j.id === paused.id)!.submissionWork, paused.submissionWork);
    assert.throws(() => decodePortable({ ...wire, "state.json": JSON.stringify({ ...JSON.parse(wire["state.json"]!), formatVersion: 53 }) }, p.model), /format 54/);
    const folder = join(directory, "portable"); mkdirSync(folder); store.connectWorkspace(p.id, p.revision, folder);
    const clone = new ProjectStore(":memory:");
    try {
      const imported = clone.openWorkspace(folder, p.model);
      assert.deepEqual(clone.getJob(paused.id).submissionWork, paused.submissionWork);
      const importedItem = clone.submissions(imported.id).find(s => s.id === f.item.id)!;
      clone.assertSubmissionDraftRepair(imported, importedItem, clone.getJob(paused.id).submissionWork!);
      let malformedCalls = 0;
      for (let attempt = 0; attempt < 5; attempt++) {
        const failed = clone.beginJob(imported.id, imported.revision).job; clone.claimJob(failed.id, Date.now() + 60000);
        await assert.rejects(runSubmissionStages(clone, { async analyze() { malformedCalls++; return { submissionKeep: true }; } },
          imported, failed, importedItem, f.task, { research: false, signal: new AbortController().signal }),
          attempt < 4 ? /verification cannot rewrite/ : /finite request allowance/);
        clone.failJob(failed.id, "failed", "Retain the charged corrective check");
      }
      assert.equal(malformedCalls, 4, "Repeated Continue cannot renew the correction/check allowance");
      assert.deepEqual(clone.get(imported.id), imported, "Failed correction checks publish no changes");
    } finally { clone.close(); }
    store.close();
    const db = new Database(file), future = structuredClone(paused);
    (future.submissionWork!.draftRepair as { policy: string }).policy = "future-citation-recovery";
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(future), paused.id);
    db.exec("DELETE FROM migration_history WHERE version >= 83; PRAGMA user_version=82"); db.close();
    assert.throws(() => new ProjectStore(file));
    const recover = new Database(file);
    assert.equal(recover.pragma("user_version", { simple: true }), 82);
    assert.equal((recover.prepare("SELECT payload FROM jobs WHERE id=?").get(paused.id) as { payload: string }).payload, JSON.stringify(future));
    recover.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(paused), paused.id); recover.close();
    for (let i = 0; i < 2; i++) { store = new ProjectStore(file); assert.deepEqual(store.getJob(old.id), original); store.close(); }
    store = new ProjectStore(file); let checks = 0;
    const queue = new DiscoveryQueue(new DiscoveryService(store, { async analyze(_p, { context }) {
      checks++; assert.equal(context.manifest.submissionStage!.phase, "check");
      return { submissionCheck: { valid: true, reason: "Corrected frozen draft matches exact evidence" } };
    } }));
    try { queue.resume(p.id, { processOnly: true, research: false, submissionIDs: [f.item.id] }); await queue.wait(p.id); }
    finally { await queue.close(); }
    const done = store.jobs(p.id).at(-1)!;
    assert.equal(done.status, "completed", done.diagnostic); assert.equal(checks, work.batches.length);
    assert.equal(store.get(p.id).requirements.at(-1)!.sourceIDs.includes(f.item.appliedSourceID!), true);
    assert.deepEqual(store.getJob(old.id), original);
    console.log(JSON.stringify({ fixtureOnly: true, retainedOriginalSteps: work.receipts.length, repeatedOriginalReads: 0, corrections, freshChecks: checks }));
  } finally { if ((store as unknown as { db: Database.Database }).db.open) store.close(); rmSync(directory, { recursive: true, force: true }); }
});

for (const outcome of ["valid", "rejected", "cancelled", "malformed", "exhausted", "publication-failure"] as const) test(`completed saved review checks omitted linked support without repeating paid work: ${outcome}`, async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "submission-support-")), file = join(directory, "state.sqlite");
  const f = fixture(file, "answer"); let store = f.store;
  try {
    let p = f.project; const target = p.requirements[0]!, missing = randomUUID();
    p.model.connectionID = "fixture-account";
    target.status = "accepted"; target.epicID = "project";
    p.sources.push({ id: missing, kind: "workspace", text: "Original file: save reports without changing their retention rules.", epicID: "project" },
      { id: randomUUID(), kind: "confirmation", requirementID: target.id, text: "Retain report saving", epicID: "project" });
    target.sourceIDs.push(missing, p.sources.at(-1)!.id);
    p.questions[0]!.evidenceIDs = [p.sources[0]!.id];
    f.task.recordIDs = [f.item.appliedSourceID!, p.questions[0]!.id];
    // Curated older saved data, not a live project or copied customer evidence.
    const db = new Database(file);
    db.prepare("UPDATE projects SET payload = ? WHERE id = ?").run(JSON.stringify(p), p.id);
    db.prepare("UPDATE revisions SET payload = ? WHERE project_id = ? AND revision = ?").run(JSON.stringify(p), p.id, p.revision); db.close();
    p = store.get(p.id);
    const m = submissionMaterials(p, f.item, f.task), w = planSubmissionStages(m);
    assert.equal(m.evidenceIDs.includes(target.id), true); assert.equal(m.evidenceIDs.includes(missing), false);
    const old = store.beginJob(p.id, p.revision).job; store.claimJob(old.id, Date.now() + 60000);
    const proposal: Analysis = { ...empty(), refinements: [{ requirementID: target.id, statement: "The user can save reports", rationale: "Preserve saving",
      acceptance: ["A report remains saved"], reason: "Clarify existing behavior" }] };
    let draft = replaySubmissionStages(m, w).draft;
    while (submissionStep(w) < submissionTotalSteps(w)) {
      const context = submissionStageContext(m, w, draft);
      const first = submissionStep(w) === 0;
      if (first && !context.manifest.includedIDs.includes(target.id)) {
        w.attempts++; ({ draft } = acceptSubmissionStage(m, w, draft, { submissionEvidence: { recordIDs: [target.id] } }, old)); continue;
      }
      w.attempts++; ({ draft } = acceptSubmissionStage(m, w, draft, context.manifest.submissionStage!.phase === "check"
        ? { submissionCheck: { valid: true, reason: "Original batch compatible" } } : first ? proposal : { submissionKeep: true }, old));
    }
    const manifest = submissionStageContext(m, { ...w, receipts: w.receipts.slice(0, -1) }, draft).manifest;
    manifest.includedIDs = m.evidenceIDs;
    store.checkpointSubmission(old.id, w, manifest);
    assert.throws(() => store.finishJob(old.id, draft), /supporting evidence check/);
    store.failJob(old.id, "failed", "Legacy publication omitted a linked source");
    const original = store.getJob(old.id), originalWork = structuredClone(w);
    store.close(); const legacy = new Database(file); legacy.pragma("user_version = 67"); legacy.prepare("DELETE FROM migration_history WHERE version > 67").run(); legacy.close();
    for (let reopen = 0; reopen < 2; reopen++) { store = new ProjectStore(file); assert.deepEqual(store.getJob(old.id), original); store.close(); }
    store = new ProjectStore(file);
    const next = store.beginJob(p.id, p.revision).job; store.claimJob(next.id, Date.now() + 60000);
    const cancel = new AbortController();
    if (outcome === "publication-failure") {
      const finish = store.finishJob.bind(store);
      store.finishJob = (id, result, evidence) => { if (id === next.id) throw new Error("Fixture publication write failed"); return finish(id, result, evidence); };
    }
    let calls = 0;
    const run = runSubmissionStages(store, { async analyze(_project, options) {
      calls++; assert.ok(options.context.manifest.includedIDs.includes(missing));
      assert.deepEqual((options.context.data as { draft: Analysis }).draft, draft);
      if (outcome === "cancelled") { cancel.abort(new Error("Cancelled support review")); return { submissionCheck: { valid: true, reason: "Late reply must not publish" } }; }
      if (outcome === "malformed" || outcome === "exhausted") return { submissionKeep: true };
      return { submissionCheck: { valid: outcome !== "rejected", reason: "Checked exact original supporting evidence" } };
    } }, p, next, f.item, f.task, { signal: cancel.signal, research: false });
    if (outcome === "valid") {
      const done = await run; assert.equal(done.status, "completed");
      assert.equal(store.get(p.id).refinements.length, 1);
      assert.ok(done.context!.includedIDs.includes(missing));
    } else {
      await assert.rejects(run, outcome === "rejected" ? /rejected the saved draft/ : outcome === "cancelled" ? /Cancelled support review/ : outcome === "publication-failure" ? /publication write failed/ : /cannot rewrite/);
      store.failJob(next.id, "failed", "Retained support failure");
      assert.deepEqual(store.get(p.id), p);
    }
    const saved = store.getJob(next.id);
    assert.deepEqual(saved.submissionWork!.receipts, originalWork.receipts);
    assert.equal(saved.submissionWork!.materialKey, originalWork.materialKey); assert.equal(saved.submissionWork!.planKey, originalWork.planKey);
    assert.equal(saved.submissionWork!.publicationSupport!.attempts, 1); assert.equal(calls, 1);
    assert.deepEqual(store.getJob(old.id), original);
    const changed = structuredClone(p); changed.sources.find(s => s.id === missing)!.text += " Changed source body.";
    const changedMaterials = submissionMaterials(changed, f.item, f.task);
    assert.throws(() => prepareSubmissionPublicationSupport(changedMaterials, structuredClone(saved.submissionWork!), draft), /evidence changed/);
    const oversized = structuredClone(p); oversized.sources.find(s => s.id === missing)!.text = "x".repeat(96000);
    assert.throws(() => prepareSubmissionPublicationSupport(submissionMaterials(oversized, f.item, f.task), structuredClone(saved.submissionWork!), draft), ContextBudgetError);
    if (outcome !== "valid") {
      const wire = renderWorkspace(p, undefined, continuationState(p, store.jobs(p.id), store.submissions(p.id), revision => store.get(p.id, revision)));
      assert.equal(JSON.parse(wire["state.json"]!).formatVersion, 42);
      const decoded = decodePortable(wire, p.model);
      assert.deepEqual(decoded.continuation.jobs.find(j => j.id === next.id)!.submissionWork, saved.submissionWork);
      const downgraded = { ...wire, "state.json": JSON.stringify({ ...JSON.parse(wire["state.json"]!), formatVersion: 41 }) };
      assert.throws(() => decodePortable(downgraded, p.model), /format 42/);
      if (outcome === "cancelled") {
        store.close();
        const future = new Database(file), row = (future.prepare("SELECT payload FROM jobs WHERE id = ?").get(next.id) as { payload: string }).payload;
        const corrupt = JSON.parse(row); corrupt.submissionWork.publicationSupport.format = 999;
        future.prepare("UPDATE jobs SET payload = ? WHERE id = ?").run(JSON.stringify(corrupt), next.id);
        future.pragma("user_version = 67"); future.prepare("DELETE FROM migration_history WHERE version > 67").run(); future.close();
        assert.throws(() => new ProjectStore(file));
        const repair = new Database(file);
        assert.equal(repair.pragma("user_version", { simple: true }), 67, "Future support payload rolls back the whole capability upgrade");
        assert.equal(repair.prepare("SELECT 1 FROM migration_history WHERE version = 68").get(), undefined);
        assert.equal((repair.prepare("SELECT payload FROM jobs WHERE id = ?").get(next.id) as { payload: string }).payload, JSON.stringify(corrupt));
        repair.prepare("UPDATE jobs SET payload = ? WHERE id = ?").run(row, next.id); repair.close();
        store = new ProjectStore(file);
      }
      store.close(); store = new ProjectStore(file); assert.deepEqual(store.getJob(next.id), saved);
      if (outcome === "exhausted") {
        for (let attempt = 2; attempt <= 5; attempt++) {
          const retry = store.beginJob(p.id, p.revision).job; store.claimJob(retry.id, Date.now() + 60000);
          let repeated = 0;
          await assert.rejects(runSubmissionStages(store, { async analyze() { repeated++; return { submissionKeep: true }; } }, p, retry, f.item, f.task,
            { signal: new AbortController().signal, research: false }), attempt === 5 ? /exhausted its four-request allowance/ : /cannot rewrite/);
          assert.equal(repeated, attempt === 5 ? 0 : 1);
          assert.equal(store.getJob(retry.id).submissionWork!.publicationSupport!.attempts, Math.min(attempt, 4));
          assert.deepEqual(store.getJob(retry.id).submissionWork!.receipts, originalWork.receipts);
          store.failJob(retry.id, "failed", "Retained exhausted support work");
        }
        return;
      }
      const retry = store.beginJob(p.id, p.revision).job; store.claimJob(retry.id, Date.now() + 60000);
      let retryCalls = 0;
      const resumed = runSubmissionStages(store, { async analyze() { retryCalls++; return { submissionCheck: { valid: true, reason: "Exact support checked on explicit retry" } }; } },
        p, retry, f.item, f.task, { signal: new AbortController().signal, research: false });
      if (outcome === "rejected") { await assert.rejects(resumed, /rejected the saved draft/); assert.equal(retryCalls, 0); }
      else { assert.equal((await resumed).status, "completed"); assert.equal(retryCalls, outcome === "publication-failure" ? 0 : 1);
        assert.equal(store.getJob(retry.id).submissionWork!.publicationSupport!.attempts, outcome === "publication-failure" ? 1 : 2); }
    }
    const invalid = structuredClone(saved.submissionWork!);
    invalid.publicationSupport!.contextKey = "0".repeat(64);
    assert.throws(() => prepareSubmissionPublicationSupport(m, invalid, draft), /evidence changed/);
    delete invalid.publicationSupport;
    assert.throws(() => submissionPublicationEvidence(m, invalid, draft), /supporting evidence check/);
  } finally { try { store.close(); } catch (error) { if (!(error instanceof Error) || !error.message.includes("connection is not open")) throw error; } rmSync(directory, { recursive: true, force: true }); }
});

const empty = (): Analysis => ({ summary: "Follow up on saved review", goals: [], actors: [], assumptions: [], requirements: [], questions: [], retireQuestions: [] });

test("scoped dispatch advertises only linked write targets and proposal-first evidence semantics", () => {
  const f = fixture(":memory:", "answer");
  try {
    const m = submissionMaterials(f.project, f.item, f.task), w = planSubmissionStages(m, { proposalFirst: true });
    const context = submissionStageContext(m, w, replaySubmissionStages(m, w).draft);
    const prompt = discoveryPrompt(f.project, context);
    assert.match(prompt, /SCOPED PROPOSAL-FIRST/); assert.match(prompt, /SCOPED ANSWER WRITE BOUNDARY/);
    const schema = JSON.parse(prompt.split("Stage response schema: ")[1]!.split("\nWorking evidence batch:")[0]!);
    const enums: unknown[][] = [];
    const visit = (value: unknown): void => {
      if (!value || typeof value !== "object") return;
      for (const [key, child] of Object.entries(value)) {
        if (key === "requirementID" && child && typeof child === "object" && "enum" in child) enums.push((child as { enum: unknown[] }).enum);
        visit(child);
      }
    };
    visit(schema); assert.ok(enums.length >= 3);
    for (const values of enums) assert.deepEqual(values, f.item.answerScope!.requirementIDs);
  } finally { f.store.close(); }
});

test("saved-response dispatch exposes only distinct missing original IDs and phase-specific outputs", () => {
  const f = fixture();
  try {
    const m = submissionMaterials(f.project, f.item, f.task), w = planSubmissionStages(m);
    const context = submissionStageContext(m, w, empty()), before = JSON.stringify(context);
    const inventory = submissionLookupInventory(context), schema = submissionDispatchSchema(context);
    const missing = inventory.requestableIDs[0]!, loaded = inventory.loadedIDs[0]!;
    assert.ok(missing && loaded);
    assert.equal(schema.safeParse({ submissionEvidence: { recordIDs: [missing] } }).success, true);
    for (const ids of [[loaded], [missing, missing], ["new:guess"], ["0"], ["unknown"]])
      assert.equal(schema.safeParse({ submissionEvidence: { recordIDs: ids } }).success, false);
    assert.equal(schema.safeParse({ submissionKeep: true }).success, true);
    assert.equal(schema.safeParse({ submissionCheck: { valid: true, reason: "Wrong phase" } }).success, false);
    const check = { ...context, manifest: { ...context.manifest, submissionStage: { ...context.manifest.submissionStage!, phase: "check" as const } } };
    const checkSchema = submissionDispatchSchema(check);
    assert.equal(checkSchema.safeParse({ submissionCheck: { valid: true, reason: "Checked exact evidence" } }).success, true);
    assert.equal(checkSchema.safeParse({ submissionKeep: true }).success, false);
    assert.equal(checkSchema.safeParse(f.output()).success, false);
    const noMissing = { ...check, manifest: { ...check.manifest, omittedIDs: [] } };
    assert.equal(submissionDispatchSchema(noMissing).safeParse({ submissionEvidence: { recordIDs: [missing] } }).success, false);
    const repair = { ...context, data: { submissionStage: { draftRepair: {} } } };
    assert.equal(submissionDispatchSchema(repair).safeParse({ submissionKeep: true }).success, false);
    assert.equal(submissionDispatchSchema(repair).safeParse(f.output()).success, true);
    const readPrompt = discoveryPrompt(f.project, context), checkPrompt = discoveryPrompt(f.project, check);
    assert.match(readPrompt, /overall task inventory, NOT a missing-record list/);
    assert.match(readPrompt, /NEVER request them again/);
    const wireSchema = (prompt: string) => JSON.parse(prompt.split("Stage response schema: ")[1]!.split("\nWorking evidence batch:")[0]!);
    assert.ok(JSON.stringify(wireSchema(checkPrompt)).length < JSON.stringify(wireSchema(readPrompt)).length / 2,
      "Verification should not repeat the unused large draft schema");
    assert.equal(JSON.stringify(context), before, "Dispatch guidance cannot change old context bytes/receipt identity");
    assert.throws(() => submissionLookupInventory({ ...context, manifest: { ...context.manifest, omittedIDs: [loaded] } }), /inventory is inconsistent/);
  } finally { f.store.close(); }
});

test("saved-response lookup errors classify each cause without loading evidence or completing a step", () => {
  const f = fixture();
  try {
    const m = submissionMaterials(f.project, f.item, f.task), w = planSubmissionStages(m);
    const context = submissionStageContext(m, w, empty()), missing = context.manifest.omittedIDs[0]!, loaded = context.manifest.includedIDs[0]!;
    const job = f.store.beginJob(f.project.id, f.project.revision).job;
    for (const [ids, issues] of [
      [["invented"], { unknown: 1, duplicate: 0, alreadyLoaded: 0 }],
      [[missing, missing], { unknown: 0, duplicate: 1, alreadyLoaded: 0 }],
      [[loaded], { unknown: 0, duplicate: 0, alreadyLoaded: 1 }],
    ] as const) {
      const before = JSON.stringify(w); w.attempts = 1;
      assert.throws(() => acceptSubmissionStage(m, w, empty(), { submissionEvidence: { recordIDs: ids } }, job), (error: unknown) => {
        assert.ok(error instanceof SubmissionLookupError); assert.deepEqual(error.issues, issues);
        assert.ok(!error.message.includes(ids[0]!)); return true;
      });
      assert.equal(w.receipts.length, 0); assert.equal(submissionStep(w), 0);
      assert.equal(JSON.stringify(submissionStageContext(m, w, empty())), JSON.stringify(context));
      w.attempts = JSON.parse(before).attempts;
    }
  } finally { f.store.close(); }
});

test("one lookup correction consumes the existing allowance, preserves its accepted reply and resumes without repeating it", async () => {
  const f = fixture();
  try {
    const job = f.store.beginJob(f.project.id, f.project.revision).job; f.store.claimJob(job.id, Date.now() + 60000);
    let calls = 0;
    const paused = await runSubmissionStages(f.store, { async analyze(_p, { context }) {
      calls++;
      if (calls === 1) return { submissionEvidence: { recordIDs: [context.manifest.includedIDs[0]!] } };
      assert.deepEqual(context.submissionLookupCorrection, { unknown: 0, duplicate: 0, alreadyLoaded: 1 });
      assert.match(discoveryPrompt(f.project, context), /PROTOCOL CORRECTION:/);
      return f.output();
    } }, f.project, job, f.item, f.task, { signal: new AbortController().signal, research: false, limits: { requests: 2, durationMs: 60000 } });
    assert.equal(calls, 2); assert.equal(paused.status, "interrupted");
    assert.equal(paused.submissionWork!.receipts.length, 1);
    assert.equal(paused.submissionWork!.receipts[0]!.attempt, 2);
    const originalReceipt = structuredClone(paused.submissionWork!.receipts[0]);
    const next = f.store.beginJob(f.project.id, f.project.revision).job; f.store.claimJob(next.id, Date.now() + 60000);
    const finished = await runSubmissionStages(f.store, { async analyze(p, options) {
      assert.ok(options.context.manifest.submissionStage!.step > 0, "The accepted first read must not repeat");
      assert.equal(options.context.submissionLookupCorrection, undefined);
      return adapter(f).analyze(p, options);
    } }, f.project, next, f.item, f.task, { signal: new AbortController().signal, research: false });
    assert.equal(finished.status, "completed", finished.diagnostic);
    assert.deepEqual(finished.submissionWork!.receipts[0], originalReceipt);
  } finally { f.store.close(); }
});

test("repeated invalid lookups stop and explicit reopen cannot reset spent requests", async () => {
  mkdirSync(resolve(".reqwizit-state/tests"), { recursive: true });
  const directory = mkdtempSync(resolve(".reqwizit-state/tests/lookup-upgrade-")), file = join(directory, "state.sqlite");
  const f = fixture(file); let store = f.store;
  try {
    for (const [expected, expectedCalls] of [[2, 2], [4, 2], [4, 0]]) {
      const job = store.beginJob(f.project.id, f.project.revision).job; store.claimJob(job.id, Date.now() + 60000);
      let calls = 0;
      await assert.rejects(runSubmissionStages(store, { async analyze() {
        calls++; return { submissionEvidence: { recordIDs: ["invented"] } };
      } }, f.project, job, f.item, f.task, { signal: new AbortController().signal, research: false }), /lookup rejected|exhausted its four-request allowance/);
      assert.equal(calls, expectedCalls);
      const saved = store.getJob(job.id);
      assert.equal(saved.submissionWork!.attempts, expected); assert.equal(saved.submissionWork!.receipts.length, 0);
      store.failJob(job.id, "failed", "Retained invalid lookup");
      const before = store.getJob(job.id); store.close(); store = new ProjectStore(file);
      assert.deepEqual(store.getJob(job.id), before, "Reopen preserves the original paid attempt accounting");
      assert.deepEqual(store.get(f.project.id), f.project);
    }
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

for (const boundary of ["cancel", "stale", "window", "malformed"] as const) test(`lookup correction respects ${boundary} boundaries`, async () => {
  const f = fixture(), controller = new AbortController();
  try {
    const job = f.store.beginJob(f.project.id, f.project.revision).job; f.store.claimJob(job.id, Date.now() + 60000);
    let calls = 0;
    const run = runSubmissionStages(f.store, { async analyze(_p, { context }) {
      calls++;
      if (boundary === "stale") f.store.note(f.project.id, f.project.revision, "New human decision");
      return { submissionEvidence: { recordIDs: boundary === "malformed" ? [] : [context.manifest.includedIDs[0]!] } };
    } }, f.project, job, f.item, f.task, { signal: controller.signal, research: false,
      limits: { requests: boundary === "window" ? 1 : 32, durationMs: 60000 },
      onProgress: message => { if (boundary === "cancel" && message.includes("Correcting this lookup")) controller.abort(new Error("Stop correction")); } });
    if (boundary === "window") assert.equal((await run).status, "interrupted");
    else await assert.rejects(run, boundary === "cancel" ? /Stop correction/ : boundary === "stale" ? /changed|revision/i : /Array must contain/);
    assert.equal(calls, 1); assert.equal(f.store.getJob(job.id).submissionWork!.attempts, 1);
    assert.equal(f.store.getJob(job.id).submissionWork!.receipts.length, 0);
  } finally { f.store.close(); }
});

test("saved-response authoring schema constrains declaration aliases and prompt explains shared uniqueness", () => {
  const f = fixture();
  try {
    const output = f.output();
    output.questions = [{ text: "When should offline copies expire?", whyItMatters: "Retention", options: [{ label: "Never", consequence: "Keep copies" }, { label: "After a month", consequence: "Remove older copies" }], epicID: "inbox" }];
    output.requirements = [{ statement: "Save reports offline", rationale: "Explicit input", acceptance: ["Save without a network"], sourceIDs: [f.item.appliedSourceID!], epicID: "inbox" }];
    assert.equal(submissionDraftSchema.safeParse(output).success, true, "Aliases may be omitted");
    for (const alias of ["", "new:", "new: \t\r\n", "question-1", f.project.requirements[0]!.id]) {
      for (const field of ["questions", "requirements"] as const) {
        const bad = structuredClone(output); bad[field][0]!.localID = alias;
        assert.equal(submissionDraftSchema.safeParse(bad).success, false, `${field}: ${JSON.stringify(alias)}`);
      }
    }
    output.questions[0]!.localID = "new:q-retention"; output.requirements[0]!.localID = "new:req-offline";
    assert.equal(submissionDraftSchema.safeParse(output).success, true);
    const m = submissionMaterials(f.project, f.item, f.task), w = planSubmissionStages(m);
    const context = submissionStageContext(m, w, replaySubmissionStages(m, w).draft);
    const prompt = discoveryPrompt(f.project, context, false);
    assert.match(prompt, /Omit localID on new questions\/requirements unless/);
    assert.match(prompt, /unique across BOTH questions and requirements/);
    assert.match(prompt, /"pattern":"\^new:/);
    const job = f.store.beginJob(f.project.id, f.project.revision).job;
    for (const alias of ["", "new:", "new: \t", "question-1", "new:duplicate"]) {
      const bad = structuredClone(output); bad.questions[0]!.localID = alias; bad.requirements[0]!.localID = alias;
      w.attempts = 1;
      assert.throws(() => acceptSubmissionStage(m, w, replaySubmissionStages(m, w).draft, bad, job), /unique nonempty new: aliases/);
      assert.equal(w.receipts.length, 0); assert.equal(w.attempts, 1);
      assert.deepEqual(f.store.get(f.project.id), f.project);
    }
  } finally { f.store.close(); }
});

test("alias-rejected saved response reopens unchanged and continues with its spent attempt", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "submission-alias-retry-")), file = join(directory, "state.sqlite");
  const f = fixture(file); let store = f.store;
  try {
    const original = store.beginJob(f.project.id, f.project.revision).job; store.claimJob(original.id, Date.now() + 60000);
    await assert.rejects(runSubmissionStages(store, { async analyze() {
      return { ...f.output(), questions: [{ localID: "question-1", text: "When should copies expire?", whyItMatters: "Retention", options: [{ label: "Never", consequence: "Keep copies" }, { label: "After a month", consequence: "Remove older copies" }], epicID: "inbox" }] };
    } }, f.project, original, f.item, f.task, { signal: new AbortController().signal, research: false }), /unique nonempty new: aliases/);
    store.failJob(original.id, "failed", "Invalid saved-response alias");
    const saved = store.getJob(original.id);
    assert.equal(saved.submissionWork!.attempts, 1); assert.equal(saved.submissionWork!.receipts.length, 0);
    for (let reopen = 0; reopen < 2; reopen++) {
      store.close(); store = new ProjectStore(file);
      assert.deepEqual(store.getJob(original.id), saved);
      assert.deepEqual(store.get(f.project.id), f.project);
    }
    const next = store.beginJob(f.project.id, f.project.revision).job; store.claimJob(next.id, Date.now() + 60000);
    let calls = 0;
    const completed = await runSubmissionStages(store, { async analyze(p, options) {
      if (!calls++) assert.equal(store.getJob(next.id).submissionWork!.attempts, 2);
      return adapter(f).analyze(p, options);
    } }, f.project, next, f.item, f.task, { signal: new AbortController().signal, research: false });
    assert.equal(completed.status, "completed");
    assert.equal(calls, submissionTotalSteps(completed.submissionWork!));
    assert.equal(submissionReadSteps(completed.submissionWork!), 1);
    assert.deepEqual(completed.submissionWork!.batches, saved.submissionWork!.batches);
    assert.equal(completed.submissionWork!.planKey, saved.submissionWork!.planKey);
    assert.equal(completed.submissionWork!.receipts[0]!.attempt, 2);
    assert.deepEqual(store.getJob(original.id), saved);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

// Exact pre-upgrade planner: retained here to exercise real old schedules, not
// schedules newly generated by the implementation under test.
function legacySubmissionPlan(m: ReturnType<typeof submissionMaterials>) {
  const w = planSubmissionStages(m);
  w.batches = []; let batch: string[] = [], bytes = 0;
  for (const { record } of m.records.filter(r => !m.pins.has(r.record.id))) {
    const size = JSON.stringify(record).length;
    if (batch.length && bytes + size > 36000) { w.batches.push(batch); batch = []; bytes = 0; }
    batch.push(record.id); bytes += size;
  }
  if (batch.length) w.batches.push(batch);
  if (!w.batches.length) w.batches.push([...m.pins].filter(id => m.evidenceIDs.includes(id)));
  w.planKey = createHash("sha256").update(JSON.stringify([w.policy, w.materialKey, w.batches])).digest("hex");
  return w;
}

for (const repeated of [false, true]) test(`new saved-input packing measures encoded packets and preserves every read/check: ${repeated ? "repeated text" : "uncompressible text"}`, async () => {
  const f = fixture();
  try {
    if (repeated) for (const source of f.project.sources.filter(s => s.kind === "note"))
      source.text = `Exact repeated rule: ${"Preserve this entire original human rule and its exception. ".repeat(180)}`;
    const m = submissionMaterials(f.project, f.item, f.task), old = legacySubmissionPlan(m), w = planSubmissionStages(m);
    assert.ok(w.batches.length < old.batches.length, `${old.batches.length} old batches -> ${w.batches.length} measured batches`);
    assert.deepEqual(new Set(w.batches.flat()), new Set(m.records.filter(r => !m.pins.has(r.record.id)).map(r => r.record.id)));
    assert.equal(w.batches.flat().length, new Set(w.batches.flat()).size);
    const job = f.store.beginJob(f.project.id, f.project.revision).job;
    let draft = replaySubmissionStages(m, w).draft;
    const read = new Set<string>(), checked = new Set<string>();
    while (submissionStep(w) < submissionTotalSteps(w)) {
      const context = submissionStageContext(m, w, draft), check = context.manifest.submissionStage!.phase === "check";
      assert.ok(context.manifest.characters <= 96000);
      const decoded = decodeWire(context.data);
      for (const field of ["sources", "questions", "requirements", "research"] as const)
        assert.deepEqual(decoded[field], m.project[field].filter(r => context.manifest.includedIDs.includes(r.id)));
      for (const id of context.manifest.includedIDs) (check ? checked : read).add(id);
      // The entire reserve still fits, not only the tiny fixture's actual draft.
      const largeDraft = { ...empty(), summary: randomBytes(9000).toString("hex").slice(0, 18000 - JSON.stringify(empty()).length + empty().summary.length) };
      assert.equal(JSON.stringify(largeDraft).length, 18000);
      const reserved = submissionStageContext(m, w, largeDraft);
      assert.ok(reserved.manifest.characters <= 96000);
      w.attempts++;
      draft = acceptSubmissionStage(m, w, draft, check ? { submissionCheck: { valid: true, reason: "Every original checked" } }
        : submissionStep(w) === 0 ? f.output() : { submissionKeep: true }, job).draft;
    }
    assert.deepEqual(read, new Set(m.evidenceIDs)); assert.deepEqual(checked, new Set(m.evidenceIDs));
    assert.equal(w.receipts.length, w.batches.length * 2);
  } finally { f.store.close(); }
});

test("measured packing still rejects an indivisible oversized original before creating paid work", () => {
  const f = fixture();
  try {
    const source = f.project.sources.find(s => s.kind === "note")!;
    source.text = randomBytes(60000).toString("hex");
    const before = structuredClone(f.project), history = f.store.jobs(f.project.id);
    const m = submissionMaterials(f.project, f.item, f.task);
    assert.throws(() => planSubmissionStages(m), /batch plus target and draft reserve cannot fit/);
    assert.deepEqual(f.project, before); assert.deepEqual(f.store.jobs(f.project.id), history);
  } finally { f.store.close(); }
});

test("pre-upgrade 36k schedules reopen twice and resume with exact paid receipts and spent attempts", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "submission-old-packing-")), file = join(directory, "state.sqlite");
  const f = fixture(file); let closed = false;
  try {
    const m = submissionMaterials(f.project, f.item, f.task), w = legacySubmissionPlan(m);
    assert.ok(w.batches.length > planSubmissionStages(m).batches.length);
    const job = f.store.beginJob(f.project.id, f.project.revision).job; f.store.claimJob(job.id, Date.now() + 60000);
    w.attempts = 1; const draft = acceptSubmissionStage(m, w, replaySubmissionStages(m, w).draft, f.output(), job).draft;
    w.attempts = 2; // Two unsuccessful attempts in the next stage remain charged.
    const context = submissionStageContext(m, w, draft);
    f.store.checkpointSubmission(job.id, w, context.manifest); f.store.failJob(job.id, "interrupted", "Old schedule saved");
    const original = f.store.getJob(job.id);
    f.store.close(); closed = true;
    for (let reopen = 0; reopen < 2; reopen++) {
      const store = new ProjectStore(file);
      try {
        assert.deepEqual(store.getJob(job.id), original);
        assert.deepEqual(submissionStageContext(m, store.getJob(job.id).submissionWork!, draft), context);
        if (!reopen) continue;
        const next = store.beginJob(f.project.id, f.project.revision).job; store.claimJob(next.id, Date.now() + 60000);
        let calls = 0;
        const result = await runSubmissionStages(store, { async analyze(p, options) {
          if (!calls++) assert.equal(store.getJob(next.id).submissionWork!.attempts, 3);
          return adapter(f).analyze(p, options);
        } }, store.get(f.project.id), next, f.item, f.task, { research: false, signal: new AbortController().signal });
         assert.equal(result.status, "completed"); assert.equal(calls, submissionTotalSteps(result.submissionWork!) - 1);
         assert.ok(result.submissionWork!.verification!.batches.length < w.batches.length);
        assert.deepEqual(result.submissionWork!.batches, w.batches);
        assert.equal(result.submissionWork!.planKey, w.planKey);
        assert.deepEqual(result.submissionWork!.receipts.slice(0, 1), w.receipts);
        assert.deepEqual(store.getJob(job.id), original);
        const p = store.get(f.project.id), state = continuationState(p, store.jobs(p.id), store.submissions(p.id), r => store.get(p.id, r));
        assert.deepEqual(decodePortable(renderWorkspace(p, undefined, state), p.model).continuation.jobs.find(j => j.id === result.id)!.submissionWork, result.submissionWork);
      } finally { store.close(); }
    }
  } finally { if (!closed) f.store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("large verification moves duplicate inventory to the dispatch schema and preserves paid v1 checks across upgrade", () => {
  const directory = mkdtempSync(resolve(".reqwizit-state/tests/verification-upgrade-")), file = join(directory, "state.sqlite");
  const f = supplementalInventoryFixture(file);
  let store = f.store;
  try {
    const { m, draft } = f, original = structuredClone(f.w);
    assert.equal(original.verification!.policy, "frozen-draft-exact-packing-v1");
    assert.equal(packSubmissionVerification(m, f.w, draft), false);
    assert.deepEqual(f.w, original);
    const w = structuredClone(original);
    w.receipts.length = w.verification!.fromReceipt;
    delete w.verification;
    w.attempts = 0;
    assert.deepEqual(replaySubmissionStages(m, w).draft, draft);
    assert.ok(packSubmissionVerification(m, w, draft));
    const plan = submissionWorkSchema.parse(w).verification!;
    assert.equal(plan.policy, "frozen-draft-schema-inventory-v2");
    assert.ok(plan.batches.length < original.verification!.batches.length);
    assert.deepEqual(new Set(plan.batches.flat()), new Set(original.verification!.batches.flat()));
    const context = submissionStageContext(m, w, draft);
    assert.ok(context.manifest.characters <= 96000 - 8192 + 128);
    assert.equal(decodeWire(context.data).submissionStage.availableEvidenceIDs, undefined);
    const prompt = discoveryPrompt(f.project, context);
    for (const id of m.evidenceIDs) assert.ok(prompt.includes(id));
    const changed = structuredClone(w);
    changed.verification!.policy = "frozen-draft-exact-packing-v1";
    assert.throws(() => replaySubmissionStages(m, changed), /verification plan/);
    store.close();
    const db = new Database(file);
    const paid = (db.prepare("SELECT payload FROM jobs WHERE id=?").get(f.job.id) as { payload: string }).payload;
    db.exec("DELETE FROM migration_history WHERE version>=121; DROP INDEX startup_jobs_submission_verification; PRAGMA user_version=120;");
    const future = JSON.parse(paid);
    future.submissionWork.verification.policy = "future";
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(future), f.job.id);
    db.close();
    assert.throws(() => new ProjectStore(file), /policy|enum/i);
    const restore = new Database(file);
    assert.equal(restore.pragma("user_version", { simple: true }), 120);
    restore.prepare("UPDATE jobs SET payload=? WHERE id=?").run(paid, f.job.id);
    restore.close();
    for (let i = 0; i < 2; i++) {
      store = new ProjectStore(file);
      assert.deepEqual(store.getJob(f.job.id).submissionWork, original);
      store.close();
    }
    store = new ProjectStore(file);
    const job = store.beginJob(f.project.id, f.project.revision).job;
    store.claimJob(job.id, Date.now() + 60000);
    w.attempts++;
    acceptSubmissionStage(m, w, draft, { submissionCheck: { valid: true, reason: "Fixture evidence checked" } }, job);
    store.checkpointSubmission(job.id, w, submissionStageContext(m, w, draft).manifest);
    store.failJob(job.id, "interrupted", "Fixture pause after first check");
    const state = continuationState(f.project, store.jobs(f.project.id), store.submissions(f.project.id), revision => store.get(f.project.id, revision));
    const wire = renderWorkspace(f.project, undefined, state);
    assert.equal(JSON.parse(wire["state.json"]!).formatVersion, 87);
    const retained = decodePortable(wire, f.project.model).continuation.jobs.find(j => j.id === job.id)!.submissionWork!;
    assert.deepEqual(retained, w);
    assert.deepEqual(replaySubmissionStages(m, retained).draft, draft);
    assert.throws(() => decodePortable({ ...wire, "state.json": JSON.stringify({ ...JSON.parse(wire["state.json"]!), formatVersion: 86 }) }, f.project.model), /format 87/);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("incremental verification keeps exact paid contexts only for edits confined to unseen requirements", () => {
  const f = fixture(":memory:", "answer", false, 12);
  try {
    const p = structuredClone(f.project);
    for (let i = 0; i < 36; i++) p.requirements.push({ ...p.requirements[0]!, id: `rule-${i}`,
      epicID: "project", statement: randomBytes(4000).toString("hex"), status: "accepted" });
    const original = submissionMaterials(p, f.item, f.task);
    const w = planSubmissionStages(original, { proposalFirst: true, answerFirst: true });
    const job = f.store.beginJob(p.id, p.revision).job;
    let { draft } = replaySubmissionStages(original, w);
    w.attempts++;
    draft = acceptSubmissionStage(original, w, draft, f.output(), job).draft;
    assert.ok(packSubmissionVerification(original, w, draft));
    w.attempts++;
    acceptSubmissionStage(original, w, draft, { submissionCheck: { valid: true, reason: "Exact originals checked" } }, job);
    const candidate = structuredClone(p);
    candidate.revision++;
    const id = w.verification!.batches.slice(1).flat().find(id => id.startsWith("rule-"))!;
    const edited = candidate.requirements.find(r => r.id === id)!;
    edited.rationale = "Changed explanation.";
    const current = submissionMaterials(candidate, f.item, f.task);
    const next = continueUnseenRequirements(original, current, w)!;
    assert.deepEqual(next.receipts, w.receipts);
    assert.notEqual(next.planKey, w.planKey);
    assert.deepEqual(replaySubmissionStages(current, next).draft, draft);
    assert.ok(next.verification!.batches.slice(1).flat().includes(id));
    edited.status = "needs-review";
    assert.equal(continueUnseenRequirements(original, submissionMaterials(candidate, f.item, f.task), w), undefined);
    edited.status = "accepted";
    candidate.requirements[0]!.statement += " Changed pin.";
    assert.equal(continueUnseenRequirements(original, submissionMaterials(candidate, f.item, f.task), w), undefined);
  } finally { f.store.close(); }
});

for (const failure of [0, 2, 3, "cancel"] as const) test(`independent checks commit in order and retain paid replies across interruption (failure ${failure})`, async () => {
  const f = fixture(":memory:", "answer", false, 36);
  const { store, project: p } = f;
  try {
    const steps: number[] = [];
    let active = 0, peak = 0;
    const controller = new AbortController();
    const run = (fail: number | "cancel") => new DiscoveryService(store, { parallelVerification: true,
      async analyze(project, options) {
        const step = options.context.manifest.submissionStage!.step;
        steps.push(step);
        peak = Math.max(peak, ++active);
        try {
          if (step === 2) await new Promise(resolve => setImmediate(resolve));
          if (step === 2 && fail === "cancel") controller.abort();
          if (step === fail) throw new Error("fixture interruption");
          return await adapter(f).analyze(project, options);
        } finally { active--; }
      },
    }).analyze(p.id, p.revision, { ...f.task, submissionIDs: [f.item.id], research: false, signal: fail === "cancel" ? controller.signal : undefined });
    let result = await run(failure || -1);
    assert.equal(peak, 2, result.diagnostic);
    if (failure) {
      assert.equal(result.status, failure === "cancel" ? "cancelled" : "failed");
      assert.deepEqual(steps, [0, 1, 2, 3]);
      const work = result.submissionWork!;
      assert.equal(work.attempts, 1);
      if (failure !== 3) {
        assert.ok(work.verification!.ahead?.response);
        const wire = renderWorkspace(p, undefined, continuationState(p, store.jobs(p.id), store.submissions(p.id), r => store.get(p.id, r)));
        assert.equal(JSON.parse(wire["state.json"]!).formatVersion, 90);
        assert.deepEqual(decodePortable(wire, p.model).continuation.jobs.find(j => j.id === result.id)!.submissionWork, work);
        assert.throws(() => decodePortable({ ...wire, "state.json": JSON.stringify({ ...JSON.parse(wire["state.json"]!), formatVersion: 89 }) }, p.model), /format 90/);
        const corrupt = structuredClone(work);
        corrupt.verification!.ahead!.contextKey = "0".repeat(64);
        assert.throws(() => replaySubmissionStages(submissionMaterials(p, f.item, work.task, undefined, work.supportPolicy), corrupt), /parallel verification/);
      }
      result = await run(-1);
      assert.equal(result.submissionWork!.receipts[failure === "cancel" ? 2 : failure]!.attempt, 2);
    }
    assert.equal(result.status, "completed", result.diagnostic);
    const work = result.submissionWork!;
    assert.equal(work.verification!.ahead, undefined);
    assert.deepEqual(work.receipts.map(r => r.step), Array.from({ length: submissionTotalSteps(work) }, (_, i) => i));
    assert.equal(steps.length, work.receipts.length + Number(!!failure));
    assert.equal(steps.filter(s => s === 3).length, failure === 3 ? 2 : 1);
  } finally { store.close(); }
});

test("capacity-checked frozen verification reduces requests only after every complete prompt fits and survives recovery", async () => {
  const directory = mkdtempSync(resolve(".reqwizit-state/tests/model-capacity-")), file = join(directory, "state.sqlite");
  const f = fixture(file, "answer", false, 24);
  let store = f.store, open = true;
  try {
    const p = f.project;
    const job = store.beginJob(p.id, p.revision).job;
    store.claimJob(job.id, Date.now() + 60000);
    const planned: string[] = [];
    const dispatches: string[] = [];
    let capacity = 340000;
    const runtime = new OpenCodeDiscovery("fixture", async () => ({
      directory: "fixture", close: async () => {}, client: {
        provider: { list: async () => ({ verificationBytes: capacity, data: {
          connected: ["openai"], all: [{ id: "openai", models: { fixture: { name: "Fixture" } } }] } }) },
        session: { create: async () => { dispatches.push("session"); return { data: { id: "fixture" } }; },
          prompt: async () => { dispatches.push("prompt"); return { data: { info: { providerID: "openai", modelID: "fixture" },
            parts: [{ type: "text", text: "{}" }] } }; } },
        event: { subscribe: async () => ({ stream: (async function* () {})() }) },
      },
    }) as never);
    const paused = await runSubmissionStages(store, { async analyze(project, options) {
      if (options.context.manifest.submissionStage!.phase === "read") {
        await runtime.analyze(project, { ...options, onSession() {}, onVerificationCapacity: fits =>
          options.onVerificationCapacity!(candidate => {
            assert.equal(candidate.manifest.budget, 160000);
            assert.ok(candidate.manifest.characters <= 160000);
            planned.push(discoveryPrompt(project, candidate));
            return fits(candidate);
          }) });
        return adapter(f).analyze(project, options);
      }
      assert.equal(discoveryPrompt(project, options.context), planned[0]);
      assert.ok(options.context.manifest.characters > 96000);
      capacity = 0;
      await assert.rejects(runtime.analyze(project, options), /cannot safely fit/);
      assert.deepEqual(dispatches, ["session", "prompt"]);
      capacity = 340000;
      await runtime.analyze(project, { ...options, onSession() {} });
      assert.deepEqual(dispatches, ["session", "prompt", "session", "prompt"]);
      return { submissionCheck: { valid: true, reason: "First complete check" } };
    } }, p, job, f.item, f.task, { signal: AbortSignal.timeout(30000), research: false, limits: { requests: 2, durationMs: 30000 } });
    assert.equal(paused.status, "interrupted");
    const work = paused.submissionWork!, v = work.verification!;
    const m = submissionMaterials(p, f.item, work.task, undefined, work.supportPolicy);
    assert.equal(v.largeCheck?.characters, 160000);
    assert.equal(planned.length, v.batches.length);
    const base = structuredClone(work);
    base.receipts.length = v.fromReceipt;
    delete base.verification;
    const { draft } = replaySubmissionStages(m, base);
    const denied = structuredClone(base);
    let count = 0;
    packSubmissionVerification(m, denied, draft, true, () => ++count !== planned.length);
    assert.equal(count, planned.length);
    packSubmissionVerification(m, base, draft);
    assert.deepEqual(denied, base);
    assert.ok(submissionTotalSteps(work) < submissionTotalSteps(denied));
    assert.deepEqual(v.batches.flat().sort(), work.batches.flat().filter(id => !m.pins.has(id)).sort());
    const changed = structuredClone(work);
    changed.verification!.largeCheck!.modelID = "another";
    assert.throws(() => replaySubmissionStages(m, changed), /verification plan/);
    const wire = renderWorkspace(p, undefined, continuationState(p, store.jobs(p.id), store.submissions(p.id), rev => store.get(p.id, rev)));
    assert.equal(JSON.parse(wire["state.json"]!).formatVersion, 89);
    assert.deepEqual(decodePortable(wire, p.model).continuation.jobs.find(j => j.id === job.id)!.submissionWork, work);
    assert.throws(() => decodePortable({ ...wire, "state.json": JSON.stringify({ ...JSON.parse(wire["state.json"]!), formatVersion: 88 }) }, p.model), /format 89/);
    store.close(); open = false;
    const db = new Database(file);
    db.exec("DELETE FROM migration_history WHERE version>=124; PRAGMA user_version=123;");
    const saved = (db.prepare("SELECT payload FROM jobs WHERE id=?").get(job.id) as { payload: string }).payload;
    const future = JSON.parse(saved);
    future.submissionWork.verification.largeCheck.characters = 200000;
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(future), job.id);
    db.close();
    assert.throws(() => new ProjectStore(file), /literal|160000/);
    const restore = new Database(file);
    assert.equal(restore.pragma("user_version", { simple: true }), 123);
    restore.prepare("UPDATE jobs SET payload=? WHERE id=?").run(saved, job.id);
    restore.close();
    const upgraded = new ProjectStore(file);
    upgraded.close();
    const prior = new Database(file);
    prior.exec("DELETE FROM migration_history WHERE version>=125; PRAGMA user_version=124;");
    const badReservation = JSON.parse(saved);
    badReservation.submissionWork.verification.ahead = { format: 2 };
    prior.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(badReservation), job.id);
    prior.close();
    assert.throws(() => new ProjectStore(file), /literal|format/);
    const rolledBack = new Database(file);
    assert.equal(rolledBack.pragma("user_version", { simple: true }), 124);
    rolledBack.prepare("UPDATE jobs SET payload=? WHERE id=?").run(saved, job.id);
    rolledBack.close();
    for (let i = 0; i < 2; i++) {
      store = new ProjectStore(file); open = true;
      const retained = store.getJob(job.id).submissionWork!;
      assert.deepEqual(retained, work);
      assert.deepEqual(replaySubmissionStages(m, retained).draft, draft);
      assert.equal(submissionStageContext(m, retained, draft).manifest.budget, 160000);
      store.close(); open = false;
    }
  } finally { if (open) store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("frozen verification repacking saves checks while retaining every exact record, original reads and failure gates", async () => {
  const f = fixture(":memory:", "answer", false, 16);
  try {
    const m = submissionMaterials(f.project, f.item, f.task), w = planSubmissionStages(m);
    const job = f.store.beginJob(f.project.id, f.project.revision).job; f.store.claimJob(job.id, Date.now() + 60000);
    let draft = replaySubmissionStages(m, w).draft;
    while (submissionStep(w) < w.batches.length) {
      const context = submissionStageContext(m, w, draft);
      w.attempts++; ({ draft } = acceptSubmissionStage(m, w, draft, await adapter(f).analyze(f.project, { context } as Parameters<ReturnType<typeof adapter>["analyze"]>[1]), job));
    }
    const paid = structuredClone(w), frozen = structuredClone(draft);
    assert.equal(packSubmissionVerification(m, { ...structuredClone(w), attempts: 1 }, draft), false, "A spent check attempt cannot be renewed");
    assert.equal(packSubmissionVerification(m, w, draft), true);
    assert.ok(w.verification!.batches.length < paid.batches.length);
    assert.deepEqual(w.receipts, paid.receipts); assert.deepEqual(w.batches, paid.batches); assert.equal(w.planKey, paid.planKey);
    assert.deepEqual(replaySubmissionStages(m, w).draft, frozen);
    for (const mode of ["omitted", "duplicate", "prefix", "draft", "plan"] as const) {
      const corrupt = structuredClone(w);
      if (mode === "omitted") corrupt.verification!.batches[0]!.pop();
      if (mode === "duplicate") corrupt.verification!.batches[0]!.push(corrupt.verification!.batches[0]![0]!);
      if (mode === "prefix") corrupt.verification!.prefixKey = "f".repeat(64);
      if (mode === "draft") corrupt.verification!.draftKey = "f".repeat(64);
      if (mode === "plan") corrupt.verification!.planKey = "f".repeat(64);
      assert.throws(() => replaySubmissionStages(m, corrupt), /verification/);
    }
    const rejected = structuredClone(w); rejected.attempts = 1;
    acceptSubmissionStage(m, rejected, frozen, { submissionCheck: { valid: false, reason: "Exact conflicting human evidence" } }, job);
    assert.match(replaySubmissionStages(m, rejected).blocked!, /conflicting/);
    assert.equal(packSubmissionVerification(m, rejected, frozen), false);
    const checked = new Set<string>();
    while (submissionStep(w) < submissionTotalSteps(w)) {
      const context = submissionStageContext(m, w, draft);
      assert.ok(context.manifest.characters <= 96000);
      for (const id of context.manifest.includedIDs) checked.add(id);
      w.attempts++; ({ draft } = acceptSubmissionStage(m, w, draft, { submissionCheck: { valid: true, reason: "All exact records in this verification batch are compatible" } }, job));
    }
    assert.deepEqual(checked, new Set(m.evidenceIDs)); assert.deepEqual(draft, frozen);
    assert.deepEqual(replaySubmissionStages(m, w).draft, frozen);
    console.log(JSON.stringify({ fixtureOnly: true, paidReads: paid.batches.length, originalChecks: paid.batches.length, packedChecks: w.verification!.batches.length }));
  } finally { f.store.close(); }
});

for (const outcome of ["cancelled", "stale", "malformed"] as const) test(`packed verification retains paid reads and charged attempts after ${outcome}`, async () => {
  const f = fixture(":memory:", "answer", false, 16);
  try {
    const m = submissionMaterials(f.project, f.item, f.task), w = planSubmissionStages(m);
    const first = f.store.beginJob(f.project.id, f.project.revision).job; f.store.claimJob(first.id, Date.now() + 60000);
    let draft = replaySubmissionStages(m, w).draft;
    while (submissionStep(w) < w.batches.length) {
      w.attempts++; ({ draft } = acceptSubmissionStage(m, w, draft, submissionStep(w) === 0 ? f.output() : { submissionKeep: true }, first));
    }
    assert.equal(packSubmissionVerification(m, w, draft), true);
    f.store.checkpointSubmission(first.id, w, submissionStageContext(m, w, draft).manifest);
    f.store.failJob(first.id, "interrupted", "Packed checks not yet started");
    const original = f.store.getJob(first.id), cancel = new AbortController();
    const next = f.store.beginJob(f.project.id, f.project.revision).job; f.store.claimJob(next.id, Date.now() + 60000);
    await assert.rejects(runSubmissionStages(f.store, { async analyze() {
      if (outcome === "cancelled") cancel.abort(new Error("Stop packed verification"));
      if (outcome === "stale") f.store.note(f.project.id, f.project.revision, "New human constraint", "project");
      return outcome === "malformed" ? { submissionKeep: true } : { submissionCheck: { valid: true, reason: "Late result" } };
    } }, f.project, next, f.item, f.task, { signal: cancel.signal, research: false }));
    const retained = f.store.getJob(next.id).submissionWork!;
    assert.equal(retained.attempts, outcome === "stale" ? 0 : 1);
    assert.deepEqual(retained.receipts.slice(0, w.receipts.length), w.receipts);
    assert.equal(retained.receipts.length, w.receipts.length + Number(outcome === "stale"));
    if (outcome === "stale") assert.equal(f.store.getJob(next.id).status, "stale", "Valid paid reply is retained against the original snapshot, never published into changed input");
    assert.deepEqual(retained.verification, w.verification); assert.deepEqual(f.store.getJob(first.id), original);
    assert.deepEqual(f.store.get(f.project.id).requirements, f.project.requirements);
    if (outcome !== "stale") {
      assert.deepEqual(replaySubmissionStages(m, retained).draft, draft);
      const exhausted = { ...structuredClone(retained), attempts: 4 };
      assert.equal(submissionAllowance(exhausted).canExtend, true);
      assert.equal(packSubmissionVerification(m, exhausted, draft), false);
      exhausted.allowanceExtensions = [{ step: submissionStep(exhausted), atRevision: f.project.revision, jobID: next.id, additionalRequests: 4 }];
      assert.deepEqual(replaySubmissionStages(m, exhausted).draft, draft);
      assert.equal(submissionAllowance(exhausted).limit, 8);
    } else assert.throws(() => replaySubmissionStages(submissionMaterials(f.store.get(f.project.id), f.item, f.task), retained), /evidence or stage plan changed/);
  } finally { f.store.close(); }
});

test("72 to 73 preserves paid reads; verification packing survives rollback, reopen and portable-46 adoption without rereading", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "verification-upgrade-")), file = join(directory, "state.sqlite");
  const f = fixture(file); let store = f.store;
  try {
    const m = submissionMaterials(f.project, f.item, f.task), w = legacySubmissionPlan(m);
    const job = store.beginJob(f.project.id, f.project.revision).job; store.claimJob(job.id, Date.now() + 60000);
    let draft = replaySubmissionStages(m, w).draft;
    while (submissionStep(w) < w.batches.length) {
      w.attempts++; ({ draft } = acceptSubmissionStage(m, w, draft, submissionStep(w) === 0 ? f.output() : { submissionKeep: true }, job));
    }
    const oldReads = structuredClone(w.receipts);
    assert.equal(packSubmissionVerification(m, w, draft), true);
    store.checkpointSubmission(job.id, w, submissionStageContext(m, w, draft).manifest); store.failJob(job.id, "interrupted", "Saved before unstarted packed verification");
    const original = store.getJob(job.id); store.close();
    const db = new Database(file);
    const payload = (db.prepare("SELECT payload FROM jobs WHERE id=?").get(job.id) as { payload: string }).payload;
    const future = JSON.parse(payload); future.submissionWork.verification.format = 999;
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(future), job.id);
    db.exec("DELETE FROM migration_history WHERE version>=73; PRAGMA user_version=72"); db.close();
    assert.throws(() => new ProjectStore(file));
    const repair = new Database(file);
    assert.equal(repair.pragma("user_version", { simple: true }), 72);
    assert.equal((repair.prepare("SELECT payload FROM jobs WHERE id=?").get(job.id) as { payload: string }).payload, JSON.stringify(future));
    repair.prepare("UPDATE jobs SET payload=? WHERE id=?").run(payload, job.id); repair.close();
    for (let reopen = 0; reopen < 2; reopen++) { const reopened = new ProjectStore(file); assert.deepEqual(reopened.getJob(job.id), original); reopened.close(); }
    store = new ProjectStore(file);
    const current = new Database(file); assert.equal(current.pragma("user_version", { simple: true }), databaseSchemaVersion); current.close();
    const wire = renderWorkspace(f.project, undefined, continuationState(f.project, store.jobs(f.project.id), store.submissions(f.project.id), revision => store.get(f.project.id, revision)));
    assert.equal(JSON.parse(wire["state.json"]!).formatVersion, 46);
    assert.deepEqual(decodePortable(wire, f.project.model).continuation.jobs.find(j => j.id === job.id)!.submissionWork, w);
    assert.throws(() => decodePortable({ ...wire, "state.json": JSON.stringify({ ...JSON.parse(wire["state.json"]!), formatVersion: 45 }) }, f.project.model), /format 46/);
    const folder = join(directory, "original"), copied = join(directory, "clone"); mkdirSync(folder);
    store.connectWorkspace(f.project.id, f.project.revision, folder); cpSync(folder, copied, { recursive: true });
    const clone = new ProjectStore(":memory:"); let calls = 0;
    try {
      clone.openWorkspace(copied, f.project.model);
      const next = clone.beginJob(f.project.id, f.project.revision).job; clone.claimJob(next.id, Date.now() + 60000);
      const result = await runSubmissionStages(clone, { async analyze(p, options) {
        calls++; assert.equal(options.context.manifest.submissionStage!.phase, "check", "No original read may repeat");
        return adapter(f).analyze(p, options);
      } }, clone.get(f.project.id), next, clone.submissions(f.project.id).find(s => s.id === f.item.id)!, f.task, { research: false, signal: new AbortController().signal });
      assert.equal(result.status, "completed"); assert.equal(calls, w.verification!.batches.length);
      const diagnostic = clone.discoveryDiagnostics(f.project.id, [next.id]).runs[0]!;
      assert.equal(diagnostic.savedWork.totalSteps, submissionTotalSteps(result.submissionWork!));
      assert.equal(diagnostic.savedWork.remainingSteps, 0); assert.equal(diagnostic.savedWork.phase, "complete");
      assert.deepEqual(result.submissionWork!.receipts.slice(0, oldReads.length), oldReads);
      assert.deepEqual(clone.getJob(job.id).submissionWork, w);
    } finally { clone.close(); }
    assert.deepEqual(store.getJob(job.id), original);
  } finally { if ((store as unknown as { db: { open: boolean } }).db.open) store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("saved-input diagnostics measure local stages, retain exact output and export no private phase details", async () => {
  const f = fixture();
  try {
    const job = f.store.beginJob(f.project.id, f.project.revision).job; f.store.claimJob(job.id, Date.now() + 60000);
    const measurement = new DiscoveryMeasurement(value => f.store.saveDiscoveryMetrics(job.id, value));
    const result = await runSubmissionStages(f.store, adapter(f), f.project, job, f.item, f.task,
      { signal: new AbortController().signal, research: false, measurement });
    measurement.finish();
    assert.equal(result.status, "completed"); assert.deepEqual(result.result, f.output());
    const report = f.store.discoveryDiagnostics(f.project.id, [job.id]), timings = report.runs[0]!.measurements!.submissionLocalMs!;
    for (const phase of ["history", "preparation", "replay", "context", "checkpoint", "validation", "publication"] as const)
      assert.ok(timings[phase]! >= 0, phase);
    assert.equal(measurement.value.requests.length, submissionTotalSteps(result.submissionWork!));
    assert.ok(!JSON.stringify(report).includes("Exact project rule"));
    const state = continuationState(f.store.get(f.project.id), f.store.jobs(f.project.id), [], rev => f.store.get(f.project.id, rev));
    assert.ok(state.jobs.every(j => !j.discoveryMetrics), "Local performance measurements are not portable evidence");
  } finally { f.store.close(); }
});

test("fresh staged input avoids decoding the job archive and latest-ledger selection preserves order and exclusion", async () => {
  const f = fixture();
  const jobs = f.store.jobs;
  try {
    const first = f.store.beginJob(f.project.id, f.project.revision).job; f.store.claimJob(first.id, Date.now() + 60000);
    f.store.jobs = () => { throw new Error("Unrelated archive must not be decoded for fresh staged input"); };
    const paused = await runSubmissionStages(f.store, adapter(f), f.project, first, f.item, f.task,
      { signal: new AbortController().signal, research: false, limits: { requests: 1, durationMs: 60000 } });
    assert.equal(paused.status, "interrupted");
    assert.equal(f.store.latestSubmissionWorkJob(f.project.id, f.item.id, "unused")!.id, first.id);
    assert.equal(f.store.latestSubmissionWorkJob(f.project.id, f.item.id, first.id), undefined);
    assert.equal(f.store.latestSubmissionWorkJob(f.project.id, randomUUID(), "unused"), undefined);
    const other = f.store.create("Other project", "Unrelated evidence", f.project.model);
    assert.equal(f.store.latestSubmissionWorkJob(other.id, f.item.id, "unused"), undefined);
    const second = f.store.beginJob(f.project.id, f.project.revision).job; f.store.claimJob(second.id, Date.now() + 60000);
    const m = submissionMaterials(f.project, f.item, f.task), w = structuredClone(paused.submissionWork!);
    const { draft } = replaySubmissionStages(m, w);
    f.store.checkpointSubmission(second.id, w, submissionStageContext(m, w, draft).manifest);
    assert.equal(f.store.latestSubmissionWorkJob(f.project.id, f.item.id, "unused")!.id, second.id);
    assert.equal(f.store.latestSubmissionWorkJob(f.project.id, f.item.id, second.id)!.id, first.id);
    assert.deepEqual(f.store.latestSubmissionWorkJob(f.project.id, f.item.id, "unused")!.submissionWork, paused.submissionWork);
    assert.deepEqual(f.store.submissionRecoveryJobs(f.project.id, f.item.id).map(j => j.id), [first.id, second.id]);
    f.store.failJob(second.id, "interrupted", "Synthetic interrupted checkpoint");
    const third = f.store.beginJob(f.project.id, f.project.revision).job; f.store.claimJob(third.id, Date.now() + 60000);
    const resumed = await runSubmissionStages(f.store, adapter(f), f.project, third, f.item, f.task,
      { signal: new AbortController().signal, research: false, limits: { requests: 1, durationMs: 60000 } });
    assert.equal(resumed.status, "interrupted");
    assert.deepEqual(resumed.submissionWork!.receipts.slice(0, paused.submissionWork!.receipts.length), paused.submissionWork!.receipts);
    assert.equal(resumed.submissionWork!.receipts.length, paused.submissionWork!.receipts.length + 1);
  } finally { f.store.jobs = jobs; f.store.close(); }
});

for (const valid of [true, false]) test(`legacy frozen rationale reopens under compatible writing guidance without rewrite or new allowance: ${valid ? "valid" : "still factually invalid"}`, async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "submission-legacy-style-")), file = join(directory, "state.sqlite");
  const f = fixture(file, "reconciliation"); let closed = false;
  try {
    const m = submissionMaterials(f.project, f.item, f.task), w = planSubmissionStages(m);
    const job = f.store.beginJob(f.project.id, f.project.revision).job; f.store.claimJob(job.id, Date.now() + 60000);
    let draft = replaySubmissionStages(m, w).draft;
    const accept = (raw: unknown) => { w.attempts++; draft = acceptSubmissionStage(m, w, draft, raw, job).draft; };
    const missing = f.project.requirements[0]!.sourceIDs.filter((id) => !submissionStageContext(m, w, draft).manifest.includedIDs.includes(id));
    if (missing.length) accept({ submissionEvidence: { recordIDs: missing } });
    const output = f.output();
    const change = output.specificationUpdates!.changes[0]!; assert.equal(change.type, "revise");
    if (change.type === "revise") change.rationale += " The staged eligible target list includes this requirement.";
    accept(output);
    while (submissionStep(w) < w.batches.length) accept({ submissionKeep: true });
    const producer = w.receipts.find((r) => "questions" in r.response)!;
    assert.equal(producer.draftPolicy, "product-rationale-v1");
    w.attempts = 1; // A preceding failed call stays spent; the v1 rejection is attempt two.
    accept({ submissionCheck: { valid: false, reason: "The chosen rule matches, but the new writing instructions prohibit old workflow commentary" } });
    w.receipts.at(-1)!.checkPolicy = "staged-check-scope-v1";
    assert.ok(recoverSubmissionLegacyStyle(m, structuredClone(w)).blocked, "Newly authored drafts cannot claim legacy compatibility");
    delete producer.draftPolicy; // Exact older wire draft, predating authoring markers.
    const beforeCheck = { ...w, receipts: w.receipts.slice(0, -1) };
    const context = submissionStageContext(m, beforeCheck, draft);
    assert.equal(context.manifest.submissionDraftPolicy, "legacy");
    assert.match(discoveryPrompt(f.project, context), /Do NOT reject it merely because its retained rationale contains workflow commentary/);
    const recovered = structuredClone(w), replay = recoverSubmissionLegacyStyle(m, recovered);
    assert.equal(replay.blocked, undefined); assert.equal(recovered.attempts, 2);
    assert.deepEqual(replay.draft, draft); assert.deepEqual(recovered.receipts, w.receipts);
    assert.throws(() => submissionWorkSchema.parse({ ...recovered, legacyStyleRecovery: { format: 2, receiptIndex: w.receipts.length - 1 } }));
    const exhausted = { ...structuredClone(w), attempts: 4 }; recoverSubmissionLegacyStyle(m, exhausted);
    assert.equal(exhausted.attempts, 4, "Compatibility cannot reset an exhausted finite allowance");
    f.store.checkpointSubmission(job.id, w, context.manifest);
    f.store.failJob(job.id, "failed", "Legacy rationale style rejection under check-scope v1");
    const original = f.store.getJob(job.id);
    f.store.close(); closed = true;
    for (let reopen = 0; reopen < 2; reopen++) {
      const store = new ProjectStore(file);
      try {
        assert.deepEqual(store.getJob(job.id), original);
        if (!reopen) continue;
        let calls = 0;
        const adapter = { async analyze(_p: Project, { context: current }: Parameters<import("./discovery.js").DiscoveryAdapter["analyze"]>[1]) {
          calls++; assert.equal(current.manifest.submissionStage!.phase, "check");
          assert.equal(current.manifest.submissionDraftPolicy, "legacy");
          assert.match(discoveryPrompt(_p, current), /Wrong product behavior, factual contradictions, unsupported claims and unauthorized edits must still reject/);
          if (calls === 1) assert.equal(store.jobs(f.project.id).at(-1)!.submissionWork!.attempts, 3);
          return { submissionCheck: { valid, reason: valid ? "Product intent and exact facts match; legacy phrasing is not a new permission" : "A product claim is factually unsupported, not merely old style" } };
        } };
        const next = store.beginJob(f.project.id, f.project.revision).job; store.claimJob(next.id, Date.now() + 60000);
        if (valid) {
          const final = await runSubmissionStages(store, adapter, store.get(f.project.id), next, f.item, f.task, { research: false, signal: new AbortController().signal });
          assert.equal(final.status, "completed", final.diagnostic); assert.equal(calls, w.batches.length);
          assert.deepEqual(final.submissionWork!.receipts.slice(0, w.receipts.length), w.receipts);
          assert.equal(final.submissionWork!.receipts.at(-1)!.checkPolicy, "staged-check-scope-v2");
          assert.deepEqual(final.result, draft, "No rationale or product-rule rewrite is permitted during compatibility replay");
          const p = store.get(f.project.id), state = continuationState(p, store.jobs(p.id), store.submissions(p.id), (r) => store.get(p.id, r));
          assert.deepEqual(decodePortable(renderWorkspace(p, undefined, state), p.model).continuation.jobs.find((j) => j.id === final.id)!.submissionWork!.legacyStyleRecovery, final.submissionWork!.legacyStyleRecovery);
        } else {
          await assert.rejects(runSubmissionStages(store, adapter, store.get(f.project.id), next, f.item, f.task, { research: false, signal: new AbortController().signal }), /factually unsupported/);
          store.failJob(next.id, "failed", "Saved-response follow-up blocked");
          const again = store.beginJob(f.project.id, f.project.revision).job; store.claimJob(again.id, Date.now() + 60000);
          await assert.rejects(runSubmissionStages(store, adapter, store.get(f.project.id), again, f.item, f.task, { research: false, signal: new AbortController().signal }), /factually unsupported/);
          assert.equal(calls, 1, "A new-policy rejection must not automatically repeat");
          assert.deepEqual(store.get(f.project.id).requirements, f.project.requirements);
        }
        assert.deepEqual(store.getJob(job.id), original);
      } finally { store.close(); }
    }
  } finally { if (!closed) f.store.close(); rmSync(directory, { recursive: true, force: true }); }
});

for (const valid of [true, false]) test(`legacy batch-local eligibility rejection gets one unchanged recheck after reopen, then ${valid ? "finishes" : "remains blocked"}`, async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "submission-check-scope-")), file = join(directory, "state.sqlite");
  const f = fixture(file, "reconciliation"); let closed = false;
  try {
    const target = f.project.requirements[0]!;
    const task = { ...f.task, recordIDs: f.task.recordIDs.filter((id) => id !== target.id) };
    const m = submissionMaterials(f.project, f.item, task), w = planSubmissionStages(m);
    const job = f.store.beginJob(f.project.id, f.project.revision).job; f.store.claimJob(job.id, Date.now() + 60000);
    let draft = replaySubmissionStages(m, w).draft;
    const accept = (raw: unknown) => { w.attempts++; const next = acceptSubmissionStage(m, w, draft, raw, job); draft = next.draft; return next; };
    const missing = [target.id, ...target.sourceIDs].filter((id) => !submissionStageContext(m, w, draft).manifest.includedIDs.includes(id));
    if (missing.length) accept({ submissionEvidence: { recordIDs: missing } });
    accept(f.output());
    while (submissionStep(w) < w.batches.length) accept({ submissionKeep: true });
    const rejectedContext = submissionStageContext(m, w, draft);
    assert.ok(!rejectedContext.manifest.includedIDs.includes(target.id));
    const prompt = discoveryPrompt(f.project, rejectedContext);
    assert.ok(JSON.parse(prompt.match(/Existing eligible exact IDs: (\[[^\]]*\])/u)![1]!).includes(target.id));
    assert.match(prompt, /Omission from this batch cannot revoke eligibility/);
    accept({ submissionCheck: { valid: false, reason: "Legacy checker mistook omitted target for an ineligible target" } });
    assert.equal(recoverSubmissionCheckScope(m, structuredClone(w)).blocked, "Legacy checker mistook omitted target for an ineligible target", "New-policy rejections cannot gain another recheck");
    delete w.receipts.at(-1)!.checkPolicy; // Older saved wire receipt, not a new-policy rejection.
    f.store.checkpointSubmission(job.id, w, rejectedContext.manifest);
    f.store.failJob(job.id, "failed", "Legacy batch-local eligibility rejection");
    const original = f.store.getJob(job.id);
    const recovered = structuredClone(w), replay = recoverSubmissionCheckScope(m, recovered);
    assert.equal(replay.blocked, undefined); assert.equal(recovered.attempts, 1);
    assert.deepEqual(replay.draft, draft); assert.deepEqual(recovered.receipts, w.receipts);
    assert.throws(() => submissionWorkSchema.parse({ ...recovered, checkScopeRecovery: { format: 2, receiptIndex: w.receipts.length - 1 } }));
    f.store.close(); closed = true;
    for (let reopen = 0; reopen < 2; reopen++) {
      const store = new ProjectStore(file);
      try {
        assert.deepEqual(store.getJob(job.id), original);
        if (!reopen) continue;
        let calls = 0;
        const adapter = { async analyze(_p: Project, { context }: Parameters<import("./discovery.js").DiscoveryAdapter["analyze"]>[1]) {
          calls++; assert.equal(context.manifest.submissionStage!.phase, "check", "No saved reads or corrective drafts repeat");
          if (calls === 1) assert.equal(store.jobs(f.project.id).at(-1)!.submissionWork!.attempts, 2);
          return { submissionCheck: { valid, reason: valid ? "Exact constraints are consistent" : "The rationale still contains an unsupported factual claim" } };
        } };
        const next = store.beginJob(f.project.id, f.project.revision).job; store.claimJob(next.id, Date.now() + 60000);
        if (valid) {
          const final = await runSubmissionStages(store, adapter, store.get(f.project.id), next, f.item, task, { research: false, signal: new AbortController().signal });
          assert.equal(final.status, "completed", final.diagnostic);
          assert.equal(calls, w.batches.length);
          assert.deepEqual(final.submissionWork!.receipts.slice(0, w.receipts.length), w.receipts);
          assert.deepEqual(final.result, draft);
          const p = store.get(f.project.id), state = continuationState(p, store.jobs(p.id), store.submissions(p.id), (r) => store.get(p.id, r));
          assert.deepEqual(decodePortable(renderWorkspace(p, undefined, state), p.model).continuation.jobs.find((j) => j.id === final.id)!.submissionWork!.checkScopeRecovery, final.submissionWork!.checkScopeRecovery);
        } else {
          await assert.rejects(runSubmissionStages(store, adapter, store.get(f.project.id), next, f.item, task, { research: false, signal: new AbortController().signal }), /unsupported factual claim/);
          store.failJob(next.id, "failed", "Saved-response follow-up blocked");
          const again = store.beginJob(f.project.id, f.project.revision).job; store.claimJob(again.id, Date.now() + 60000);
          await assert.rejects(runSubmissionStages(store, adapter, store.get(f.project.id), again, f.item, task, { research: false, signal: new AbortController().signal }), /unsupported factual claim/);
          assert.equal(calls, 1, "No automatic second recheck or approval");
          assert.deepEqual(store.get(f.project.id).requirements, f.project.requirements);
        }
        assert.deepEqual(store.getJob(job.id), original);
      } finally { store.close(); }
    }
  } finally { if (!closed) f.store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("reconciliation evidence pins never become prompt or schema authorization for the original submission", () => {
  const f = fixture(":memory:", "reconciliation");
  try {
    const project = structuredClone(f.project), answerID = randomUUID(), questionID = randomUUID();
    project.questions.push({ ...structuredClone(project.questions[0]!), id: questionID, sourceID: answerID, status: "answered" });
    project.sources.push({ id: answerID, kind: "answer", text: "A separate explicit replacement for the clarification", questionID, epicID: "inbox" });
    const task = { ...f.task, recordIDs: [...f.task.recordIDs, questionID, answerID] };
    const m = submissionMaterials(project, f.item, task), w = planSubmissionStages(m);
    const context = submissionStageContext(m, w, replaySubmissionStages(m, w).draft);
    assert.ok(context.manifest.taskRecordIDs!.includes(answerID));
    assert.ok(context.manifest.includedIDs.includes(answerID));
    assert.deepEqual(context.manifest.submissionAuthorizationSourceIDs, [f.item.appliedSourceID]);
    const prompt = discoveryPrompt(project, context);
    assert.ok(prompt.includes(`concrete input source IDs ${JSON.stringify([f.item.appliedSourceID])}`));
    assert.match(prompt, /taskRecordIDs are evidence pins, NOT an authorization list/);
    const schema = JSON.parse(prompt.split("Stage response schema: ")[1]!.split("\nWorking evidence batch:")[0]!);
    const options = schema.anyOf[0].properties.specificationUpdates.properties.changes.items.anyOf;
    for (const option of options) assert.deepEqual(option.properties.sourceIDs.items.enum ?? [option.properties.sourceIDs.items.const], [f.item.appliedSourceID]);
    const bad = f.output(); bad.specificationUpdates!.changes[0]!.sourceIDs = [answerID];
    const job = f.store.beginJob(f.project.id, f.project.revision).job;
    let draft = replaySubmissionStages(m, w).draft;
    const missing = project.requirements[0]!.sourceIDs.filter((id) => !context.manifest.includedIDs.includes(id));
    if (missing.length) {
      w.attempts = 1;
      draft = acceptSubmissionStage(m, w, draft, { submissionEvidence: { recordIDs: missing } }, job).draft;
    }
    const savedReceipts = structuredClone(w.receipts); w.attempts++;
    // Even an adapter ignoring the advertised schema cannot publish the pinned answer.
    assert.throws(() => acceptSubmissionStage(m, w, draft, bad, job), /must cite current concrete/);
    assert.deepEqual(w.receipts, savedReceipts);
  } finally { f.store.close(); }
});

test("mixed authorization is rejected before new drafts spend any verification requests", async () => {
  const f = fixture(":memory:", "reconciliation"); let checks = 0;
  try {
    const job = f.store.beginJob(f.project.id, f.project.revision).job; f.store.claimJob(job.id, Date.now() + 60000);
    const historical = f.project.sources.find((s) => s.kind === "confirmation")!.id;
    const bad = f.output(); bad.specificationUpdates!.changes[0]!.sourceIDs.push(historical);
    await assert.rejects(runSubmissionStages(f.store, { async analyze(_p, { context }) {
      if (context.manifest.submissionStage!.phase === "check") checks++;
      const loaded = context.manifest.includedIDs;
      const missing = f.project.requirements[0]!.sourceIDs.filter((id) => !loaded.includes(id));
      return missing.length ? { submissionEvidence: { recordIDs: missing } } : bad;
    } }, f.project, job, f.item, f.task, { research: false, signal: new AbortController().signal }), /must cite current concrete/);
    assert.equal(checks, 0);
    assert.deepEqual(f.store.get(f.project.id).requirements, f.project.requirements);
  } finally { f.store.close(); }
});

test("legacy authority-less manifests reopen without resetting spent attempts or repeating saved evidence requests", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "submission-authority-")), file = join(directory, "state.sqlite");
  const f = fixture(file, "reconciliation"); let closed = false;
  try {
    const m = submissionMaterials(f.project, f.item, f.task), w = planSubmissionStages(m);
    const job = f.store.beginJob(f.project.id, f.project.revision).job; f.store.claimJob(job.id, Date.now() + 60000);
    let draft = replaySubmissionStages(m, w).draft;
    const context = submissionStageContext(m, w, draft);
    const extra = m.evidenceIDs.find((id) => !context.manifest.includedIDs.includes(id))!;
    w.attempts = 1;
    draft = acceptSubmissionStage(m, w, draft, { submissionEvidence: { recordIDs: [extra] } }, job).draft;
    w.attempts = 3;
    const legacy = submissionStageContext(m, w, draft); delete legacy.manifest.submissionAuthorizationSourceIDs;
    f.store.checkpointSubmission(job.id, w, legacy.manifest);
    f.store.failJob(job.id, "failed", "Older prompt authority mismatch");
    const original = f.store.getJob(job.id);
    f.store.close(); closed = true;
    for (let reopen = 0; reopen < 2; reopen++) {
      const store = new ProjectStore(file);
      try {
        assert.deepEqual(store.getJob(job.id), original);
        assert.equal(store.getJob(job.id).submissionWork!.attempts, 3);
        if (!reopen) continue;
        const resumed = store.beginJob(f.project.id, f.project.revision).job; store.claimJob(resumed.id, Date.now() + 60000);
        let calls = 0;
        const paused = await runSubmissionStages(store, { async analyze(_p, { context: current }) {
          calls++;
          assert.deepEqual(current.manifest.submissionAuthorizationSourceIDs, [f.item.appliedSourceID]);
          assert.ok(current.manifest.includedIDs.includes(extra));
          assert.equal(store.getJob(resumed.id).submissionWork!.attempts, 4, "Dispatch retains the three previously spent requests");
          return empty();
        } }, store.get(f.project.id), resumed, store.submissions(f.project.id).find((s) => s.id === f.item.id)!, f.task,
        { research: false, signal: new AbortController().signal, limits: { requests: 1, durationMs: 60000 } });
        assert.equal(paused.status, "interrupted"); assert.equal(calls, 1);
        assert.deepEqual(paused.submissionWork!.receipts.slice(0, w.receipts.length), w.receipts);
        assert.deepEqual(store.getJob(job.id), original);
      } finally { store.close(); }
    }
  } finally { if (!closed) f.store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("checked legacy mixed citations recover on reopen without model calls, new authority or altered receipts", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "submission-citations-")), file = join(directory, "state.sqlite");
  const f = fixture(file, "reconciliation"); let closed = false;
  try {
    const m = submissionMaterials(f.project, f.item, f.task), w = planSubmissionStages(m);
    const job = f.store.beginJob(f.project.id, f.project.revision).job; f.store.claimJob(job.id, Date.now() + 60000);
    const historical = f.project.sources.find((s) => s.kind === "confirmation")!.id;
    const mixed = f.output(); mixed.specificationUpdates!.changes[0]!.sourceIDs.push(historical);
    let draft = replaySubmissionStages(m, w).draft;
    // Older app receipts: retain exact original wire responses and context hashes.
    const append = (response: typeof w.receipts[number]["response"]) => {
      const context = submissionStageContext(m, w, draft);
      w.receipts.push({ step: submissionStep(w), contextKey: createHash("sha256").update(JSON.stringify(context.data)).digest("hex"),
        attempt: w.attempts + 1, atRevision: f.project.revision, jobID: job.id, model: job.model, response, permissionPolicy: "staged-target-evidence-v1" });
      w.attempts = "submissionEvidence" in response ? w.attempts + 1 : 0;
      draft = replaySubmissionStages(m, w).draft;
    };
    const missing = f.project.requirements[0]!.sourceIDs.filter((id) => !submissionStageContext(m, w, draft).manifest.includedIDs.includes(id));
    if (missing.length) append({ submissionEvidence: { recordIDs: missing } });
    append(mixed);
    while (submissionStep(w) < w.batches.length) append({ submissionKeep: true });
    while (submissionStep(w) < submissionTotalSteps(w)) append({ submissionCheck: { valid: true, reason: "Exact batch checked" } });
    const projected = submissionPublicationDraft(m, w, draft);
    assert.deepEqual(projected.specificationUpdates!.changes[0]!.sourceIDs, [f.item.appliedSourceID]);
    const invalid = (ids: string[]) => { const value = structuredClone(draft); value.specificationUpdates!.changes[0]!.sourceIDs = ids; return value; };
    for (const ids of [[historical], [f.item.appliedSourceID!, historical, historical], [f.item.appliedSourceID!, randomUUID()],
      [f.item.appliedSourceID!, f.project.sources[0]!.id]])
      assert.throws(() => submissionPublicationDraft(m, w, invalid(ids)), /must cite current concrete/);
    assert.throws(() => submissionPublicationDraft(m, { ...w, receipts: w.receipts.slice(0, -1) }, draft), /fully checked/);
    const context = submissionStageContext(m, { ...w, receipts: w.receipts.slice(0, -1) }, draft);
    context.manifest.includedIDs = m.evidenceIDs;
    f.store.checkpointSubmission(job.id, w, context.manifest);
    f.store.failJob(job.id, "failed", "Legacy publication rejected mixed authorization citations");
    const original = f.store.getJob(job.id);
    f.store.close(); closed = true;
    for (let reopen = 0; reopen < 2; reopen++) {
      const store = new ProjectStore(file);
      try {
        assert.deepEqual(store.getJob(job.id), original);
        if (!reopen) continue;
        const resumed = store.beginJob(f.project.id, f.project.revision).job; store.claimJob(resumed.id, Date.now() + 60000);
        const final = await runSubmissionStages(store, { async analyze() { assert.fail("Completed AI work must not repeat"); } },
          store.get(f.project.id), resumed, store.submissions(f.project.id).find((s) => s.id === f.item.id)!, f.task,
          { research: false, signal: new AbortController().signal });
        assert.equal(final.status, "completed", final.diagnostic);
        assert.deepEqual(final.submissionWork!.receipts, w.receipts);
        assert.deepEqual(final.result, projected);
        const target = store.get(f.project.id).requirements[0]!;
        assert.equal(target.statement, mixed.specificationUpdates!.changes[0]!.type === "revise" ? mixed.specificationUpdates!.changes[0]!.statement : "");
        assert.ok(target.sourceIDs.includes(historical));
        assert.deepEqual(target.authority!.sourceIDs, [f.item.appliedSourceID]);
        assert.deepEqual(store.getJob(job.id), original);
      } finally { store.close(); }
    }
  } finally { if (!closed) f.store.close(); rmSync(directory, { recursive: true, force: true }); }
});
function decodeWire(input: unknown) {
  const wire = input as { sharedText?: { values: Record<string, string> }; identifierTable?: { values: string[] } };
  const decode = (value: unknown, field = ""): any => {
    if (typeof value === "number" && wire.identifierTable && (field === "id" || field.endsWith("ID") || field.endsWith("IDs") || field === "dependencies")) return wire.identifierTable.values[value];
    if (Array.isArray(value)) return value.map((v) => decode(v, field));
    if (value && typeof value === "object") {
      const object = value as Record<string, any>;
      if (Object.keys(object).length === 1 && object.sharedTextID) return wire.sharedText!.values[object.sharedTextID];
      if (Object.keys(object).length === 1 && object.textParts) return object.textParts.map((v: unknown) => decode(v)).join("");
      if (Object.keys(object).length === 1 && object.recordTable) {
        const { columns, rows, absent = [] } = object.recordTable;
        return rows.map((row: unknown[], r: number) => Object.fromEntries(columns.flatMap((key: string, c: number) => absent.some(([a, b]: number[]) => a === r && b === c) ? [] : [[key, decode(row[c], key)]])));
      }
      return Object.fromEntries(Object.entries(object).map(([key, v]) => [key, decode(v, key)]));
    }
    return value;
  };
  return decode(input);
}
function fixture(file = ":memory:", mode: "review" | "answer" | "reconciliation" = "review", splitSupport = false, notes = 19, broad = false,
  noteText?: (index: number) => string, relatedRule = false, crossFeature = false, linkedQuestion = false) {
  const store = new ProjectStore(file);
  let p = store.create("Large saved review", "Save reports", { providerID: "openai", modelID: "fixture" });
  if (splitSupport) for (let i = 0; i < notes; i++) p = store.note(p.id, p.revision, `Exact project rule ${i}: ${noteText?.(i) ?? randomBytes(5000).toString("hex")}`, "project");
  const setup = store.beginJob(p.id, p.revision).job; store.claimJob(setup.id, Date.now() + 60000);
  store.finishJob(setup.id, { ...empty(), requirements: [{ statement: "Save reports", rationale: "Human request", acceptance: ["A report is saved"], sourceIDs: [p.sources[0]!.id, ...(splitSupport ? [p.sources.at(-1)!.id] : [])], epicID: "inbox" },
    ...relatedRule ? [{ statement: "Earlier return rule requires a network.", rationale: "Original rule",
      acceptance: ["Return requires a network"], sourceIDs: [p.sources[0]!.id], epicID: crossFeature ? "project" : "inbox" }] : []] });
  p = store.get(p.id);
  if (relatedRule) p = store.review(p.id, p.revision, p.requirements[1]!.id, "accepted", "Confirmed fixture network rule");
  if (mode === "reconciliation" || crossFeature) {
    p = store.review(p.id, p.revision, p.requirements[0]!.id, "accepted", "Confirmed report policy");
  }
  if (mode !== "review") {
    const questions = store.beginJob(p.id, p.revision).job; store.claimJob(questions.id, Date.now() + 60000);
    store.finishJob(questions.id, { ...empty(), questions: [{ text: "Should this report save offline?", whyItMatters: "Clarify the target behavior", epicID: "inbox",
      evidenceIDs: [mode === "reconciliation" || broad ? p.sources[0]!.id : p.requirements[0]!.id,
        ...linkedQuestion ? [p.requirements[1]!.id] : []],
      ...linkedQuestion ? { updateTargets: { format: 1 as const, requirementIDs: [p.requirements[0]!.id] } } : {},
      options: [{ label: "Offline", consequence: "Retain the report without connectivity" }, { label: "Online", consequence: "Require connectivity" }] }] });
    p = store.get(p.id);
  }
  if (!splitSupport) for (let i = 0; i < notes; i++) p = store.note(p.id, p.revision, `Exact project rule ${i}: ${noteText?.(i) ?? randomBytes(5000).toString("hex")}`, "project");
  const r = p.requirements[0]!;
  const item = store.enqueue(p.id, { id: randomUUID(), auto: false, research: false, input: mode === "review" ? { type: "review", requirementID: r.id,
    requirementText: r.statement, fingerprint: reviewFingerprint(r), action: "changes-requested", note: "  Save reports offline.\r\n", reviewedRevision: p.revision }
    : { type: "answer", questionID: p.questions[0]!.id, questionText: p.questions[0]!.text, sourceID: null, reviewedRevision: p.revision, answer: { kind: "answer", text: "Offline" } } });
  store.applyQueued(p.id, [item.id]); p = store.get(p.id);
  const saved = store.submissions(p.id).find((s) => s.id === item.id)!;
  const task = { requiredEpicIDs: ["inbox"], recordIDs: [saved.appliedSourceID!, r.id, ...(mode !== "review" ? [p.questions[0]!.id] : [])], isolatedTask: true as const, submissionFollowup: true as const, expandMandatory: true as const };
  const output = (): Analysis => ({ ...empty(), ...(mode === "review" ? { reviewResponses: [{ sourceID: saved.appliedSourceID!, text: "Offline wording updated from your saved request." }] } : {}),
    ...(mode === "reconciliation" ? { specificationUpdates: { format: 1 as const, changes: [{ type: "revise" as const, requirementID: r.id, statement: "Save reports offline", rationale: "Explicit human request", acceptance: ["A report is saved without a network connection"], sourceIDs: [saved.appliedSourceID!], reason: "Apply the saved reconciliation answer" }] } } : { pendingChanges: { format: 1, changes: [{ type: "revise-requirement", requirementID: r.id, statement: "Save reports offline", rationale: "Explicit human request",
      acceptance: ["A report is saved without a network connection"], sourceIDs: [saved.appliedSourceID!], reason: "Apply the saved change request" }] } }) });
  return { store, project: p, item: saved, task, output };
}
function adapter(f: ReturnType<typeof fixture>, seen?: Set<string>) {
  return { async analyze(p: Project, { context }: Parameters<import("./discovery.js").DiscoveryAdapter["analyze"]>[1]) {
    assert.deepEqual(p.sources, f.project.sources, "Input must not be reapplied between stages");
    assert.deepEqual(p.requirements, f.project.requirements, "No partial edits publish");
    assert.ok(context.manifest.characters <= 96000);
    assert.equal(context.manifest.characters, JSON.stringify(context.data).length);
    const decoded = decodeWire(context.data), ids = new Set(context.manifest.includedIDs);
    for (const field of ["sources", "questions", "requirements", "research"] as const)
      assert.deepEqual(decoded[field], p[field].filter((r) => ids.has(r.id)), "Independent expansion preserves every exact detailed record");
    for (const id of context.manifest.includedIDs) seen?.add(id);
    if (context.manifest.submissionStage!.phase === "check") return { submissionCheck: { valid: true, reason: "Frozen draft respects exact human evidence in this batch" } };
    if (context.manifest.submissionStage!.step === 0 && !ids.has(f.project.requirements[0]!.id))
      return { submissionEvidence: { recordIDs: [f.project.requirements[0]!.id] } };
    const missingSupport = f.project.requirements[0]!.sourceIDs.filter(id => !ids.has(id));
    if (context.manifest.submissionStage!.step === 0 && missingSupport.length)
      return { submissionEvidence: { recordIDs: missingSupport } };
    return context.manifest.submissionStage!.step === 0 ? f.output() : { submissionKeep: true };
  } };
}

async function retainedConflict(f: ReturnType<typeof fixture>) {
  const job = await new DiscoveryService(f.store, { async analyze(_p, { context }) {
    return context.manifest.submissionStage!.phase === "check"
      ? { submissionCheck: { valid: false, reason: "Earlier human answers require a network connection. The latest answer replaces an example, not explicitly that minimum. Ask which rule governs; do not silently settle this separate choice." } }
      : context.manifest.submissionStage!.step === 0 ? f.output() : { submissionKeep: true };
  } }).analyze(f.project.id, f.project.revision, { submissionIDs: [f.item.id], isolatedTask: true, research: false,
    requiredEpicIDs: ["inbox"], recordIDs: f.task.recordIDs });
  assert.equal(job.status, "failed", job.diagnostic); assert.ok(submissionQuestionBlock(job));
  f.item.status = "needs-attention"; f.item.jobID = job.id; f.item.diagnostic = job.diagnostic; f.store.saveSubmission(f.item);
  return job;
}

const conflictQuestion = (sourceID: string): Analysis => ({ ...empty(), questions: [{ epicID: "inbox",
  text: "Does offline saving replace the earlier network-connection minimum, or does that minimum still apply?",
  whyItMatters: "The new example and the earlier rule do not establish which rule governs.", evidenceIDs: [sourceID],
  options: [{ label: "Keep the minimum", consequence: "The network rule remains; only the example changes" },
    { label: "Replace the minimum", consequence: "The latest offline rule replaces the network requirement" }] }] });

for (const workflowEnabled of [false, true]) test(`a retained saved-response conflict automatically becomes an exact Design question with workflow ${workflowEnabled ? "enabled but blocked" : "disabled"}`, async () => {
  const f = fixture(); const blocked = await retainedConflict(f); let calls = 0, allowReplan = false;
  if (workflowEnabled) f.store.saveWorkflow(f.project.id, { ...f.store.workflow(f.project.id), enabled: true, paused: true, phase: "blocked", message: "Coordinator is stopped at a retained blocker." });
  const workflow = f.store.workflow(f.project.id);
  const original = f.store.getJob(blocked.id);
  const queue = new DiscoveryQueue(new DiscoveryService(f.store, { async analyze(p, { context }) {
    calls++;
    if (context.manifest.readinessQuestions) {
      assert.equal(context.manifest.readinessQuestions.format, 3);
      assert.match(discoveryPrompt(p, context), /rejected draft/i);
      if (context.manifest.readinessStage?.phase === "read" && !context.manifest.includedIDs.includes(f.item.appliedSourceID!))
        return { clarificationRead: { summary: "Retain earlier questions while reading this exact batch", keepQuestions: decodeWire(context.data).draft.questions.length ? [0] : [], questions: [] } };
      return context.manifest.readinessStage?.phase === "check" ? { clarificationVerdict: { keepQuestions: [0], summary: "Competing human rules need precedence" } }
        : conflictQuestion(f.item.appliedSourceID!);
    }
    assert.ok(allowReplan, "Do not repeat the rejected saved-response model requests before a new human choice");
    const q = p.questions.find((q) => q.text === conflictQuestion(f.item.appliedSourceID!).questions[0]!.text)!;
    assert.ok(context.manifest.includedIDs.includes(q.id)); assert.ok(context.manifest.includedIDs.includes(q.sourceID!));
    return context.manifest.submissionStage!.phase === "check" ? { submissionCheck: { valid: true, reason: "The explicit new human answer resolves precedence" } }
      : context.manifest.submissionStage!.step === 0 ? f.output() : { submissionKeep: true };
  } }));
  try {
    queue.resume(f.project.id, { processOnly: true, research: false }); await queue.wait(f.project.id);
    let p = f.store.get(f.project.id);
    assert.equal(p.questions.length, 1, queue.progress(p.id).join("\n")); assert.deepEqual(p.requirements, f.project.requirements); assert.deepEqual(p.sources, f.project.sources);
    assert.equal(submissionClarificationQuestions(p, f.store.jobs(p.id), f.item.id).length, 1);
    assert.deepEqual(f.store.getJob(blocked.id), original);
    assert.equal(f.store.submissions(p.id)[0]!.status, "needs-attention");
    const generationCalls = calls;
    queue.resume(p.id, { processOnly: true, research: false }); await queue.wait(p.id);
    assert.equal(calls, generationCalls, "An unanswered Design clarification cannot repeat either workflow");
    p = f.store.answer(p.id, p.revision, p.questions[0]!.id, { kind: "answer", text: "Replace the earlier network minimum; the offline rule now governs." });
    allowReplan = true;
    queue.resume(p.id, { processOnly: true, research: false }); await queue.wait(p.id);
    const final = f.store.jobs(p.id).at(-1)!;
    assert.equal(final.status, "completed", final.diagnostic); assert.ok(final.submissionWork?.reconciliation);
    assert.equal(f.store.submissions(p.id)[0]!.status, "completed");
    assert.equal(f.store.get(p.id).requirements[0]!.statement, "Save reports offline");
    assert.deepEqual(f.store.getJob(blocked.id), original, "A new-evidence plan never rewrites the rejected ledger or its spent attempts");
    const current = f.store.get(p.id), state = continuationState(current, f.store.jobs(p.id), f.store.submissions(p.id), (r) => f.store.get(p.id, r));
    const portable = decodePortable(renderWorkspace(current, undefined, state), current.model);
    assert.deepEqual(portable.continuation.jobs.find((j) => j.id === final.id)!.submissionWork!.reconciliation, final.submissionWork!.reconciliation);
    assert.ok(portable.continuation.jobs.some((j) => j.id === final.submissionWork!.reconciliation!.sourceJobID));
    assert.ok(portable.continuation.jobs.some((j) => j.id === final.submissionWork!.reconciliation!.clarificationJobID));
    assert.throws(() => submissionWorkSchema.parse({ ...final.submissionWork, reconciliation: { ...final.submissionWork!.reconciliation, format: 99 } }));
    assert.deepEqual(f.store.workflow(p.id), workflow, "Manual processing must not resume the coordinator or change its grant/settings");
  } finally { await queue.close(); f.store.close(); }
});

test("no-question clarification continues into one corrected draft and all frozen checks without repeating original reads or publishing partial changes", async () => {
  const f = fixture(), original = await retainedConflict(f); let calls = 0, repairs = 0, checks = 0;
  let queuedInput: ReturnType<ProjectStore["enqueue"]> | undefined;
  const queue = new DiscoveryQueue(new DiscoveryService(f.store, { async analyze(_p, { context }) {
    calls++;
    assert.deepEqual(f.store.get(f.project.id).requirements, f.project.requirements, "Never publish a partially corrected draft");
    if (context.manifest.readinessQuestions) {
      queuedInput ??= f.store.enqueue(f.project.id, { id: randomUUID(), auto: false, research: false,
        input: { type: "note", epicID: "inbox", text: "A newly saved instruction that has not authorized follow-up" } });
      return context.manifest.readinessStage?.phase === "check"
        ? { clarificationVerdict: { keepQuestions: [], summary: "No additional human choice established" } } : empty();
    }
    if (context.manifest.submissionStage!.phase === "read") {
      repairs++; const repair = decodeWire(context.data).submissionStage.draftRepair;
      assert.ok(repair); assert.match(repair.instruction, /NOT human decisions or approval/);
      assert.match(discoveryPrompt(_p, context), /ONE-TIME CORRECTIVE DRAFT REVIEW/);
      const result = f.output(); result.pendingChanges!.changes[0]!.reason = "Corrected using the original explicit offline request, not AI clarification as authority";
      return result;
    }
    checks++;
    const rejected = original.submissionWork!.receipts.at(-1)!.response;
    assert.ok("submissionCheck" in rejected);
    assert.equal(context.manifest.submissionPriorRejection, rejected.submissionCheck.reason);
    assert.ok(discoveryPrompt(_p, context).includes(JSON.stringify(rejected.submissionCheck.reason)), "The earlier rejection stays supplied as a dated AI hypothesis, not human authority");
    return { submissionCheck: { valid: true, reason: "Corrected draft matches the original human input and this exact batch" } };
  } }));
  try {
    queue.resume(f.project.id, { processOnly: true, research: false, submissionIDs: [f.item.id] }); await queue.wait(f.project.id);
    const completed = calls;
    const final = f.store.jobs(f.project.id).at(-1)!;
    assert.equal(final.status, "completed", final.diagnostic ?? queue.progress(f.project.id).join("\n"));
    assert.equal(repairs, 1); assert.equal(checks, original.submissionWork!.batches.length);
    assert.equal(f.store.get(f.project.id).questions.length, 0); assert.equal(f.store.submissions(f.project.id)[0]!.status, "completed");
    assert.deepEqual(final.submissionWork!.receipts.slice(0, original.submissionWork!.receipts.length), original.submissionWork!.receipts);
    assert.deepEqual(f.store.getJob(original.id), original);
    assert.equal(f.store.get(f.project.id).requirements[0]!.statement, "Save reports offline");
    const diagnostic = f.store.discoveryDiagnostics(f.project.id, [final.id]).runs[0]!;
    assert.equal(diagnostic.savedWork.totalSteps, submissionTotalSteps(final.submissionWork!));
    assert.equal(diagnostic.savedWork.completedBatches, diagnostic.savedWork.totalSteps);
    assert.deepEqual(f.store.submissions(f.project.id).find((s) => s.id === queuedInput!.id), queuedInput, "Correction must not process newly arrived save-only input");
    queue.resume(f.project.id, { processOnly: true, research: false, submissionIDs: [f.item.id] }); await queue.wait(f.project.id);
    assert.equal(calls, completed);
  } finally { await queue.close(); f.store.close(); }
});

test("a corrective semantic rejection stops once without another question sweep, implicit allowance or changed decision", async () => {
  const f = fixture(); await retainedConflict(f); let calls = 0, repairs = 0;
  const queue = new DiscoveryQueue(new DiscoveryService(f.store, { async analyze(_p, { context }) {
    calls++;
    if (context.manifest.readinessQuestions) return context.manifest.readinessStage?.phase === "check"
      ? { clarificationVerdict: { keepQuestions: [], summary: "No new question retained" } } : empty();
    repairs++; assert.ok(decodeWire(context.data).submissionStage.draftRepair);
    return { submissionBlocked: { reason: "Exact human precedence is still unresolved. The no-question result is not authority to choose." } };
  } }));
  try {
    queue.resume(f.project.id, { processOnly: true, research: false }); await queue.wait(f.project.id);
    const before = calls, failed = f.store.jobs(f.project.id).at(-1)!;
    assert.equal(repairs, 1); assert.equal(failed.status, "failed"); assert.ok(failed.submissionWork!.draftRepair);
    queue.resume(f.project.id, { processOnly: true, research: false }); await queue.wait(f.project.id);
    assert.equal(calls, before); assert.deepEqual(f.store.get(f.project.id).requirements, f.project.requirements);
  } finally { await queue.close(); f.store.close(); }
});

test("older completed no-question clarification enables a resumable corrective pass without replaying its reads or rewriting original evidence", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "submission-draft-repair-")), file = join(directory, "state.sqlite");
  const f = fixture(file), original = await retainedConflict(f); let closed = false, calls = 0;
  try {
    const clarification = await new DiscoveryService(f.store, { async analyze(_p, { context }) {
      return context.manifest.readinessStage?.phase === "check" ? { clarificationVerdict: { keepQuestions: [], summary: "No new question remained in the earlier completed review" } } : empty();
    } }).analyze(f.project.id, f.project.revision, { readinessQuestions: submissionQuestionTask(f.project, "inbox", original) });
    assert.equal(clarification.status, "completed", clarification.diagnostic);
    const p = f.store.get(f.project.id), m = submissionMaterials(p, f.item, original.submissionWork!.task);
    const repair = submissionDraftRepair(m, original.submissionWork!, f.store.jobs(p.id))!;
    assert.ok(repair); const work = { ...structuredClone(original.submissionWork!), draftRepair: repair, attempts: 0 };
    assert.equal(replaySubmissionStages(m, work).blocked, undefined);
    assert.throws(() => replaySubmissionStages(m, { ...work, draftRepair: { ...repair, evidenceIDs: repair.evidenceIDs.slice(1) } }), /exact evidence/);
    assert.throws(() => replaySubmissionStages(m, { ...work, draftRepair: { ...repair, priorAttempts: repair.priorAttempts + 1 } }), /spent attempts/);
    assert.throws(() => submissionWorkSchema.parse({ ...work, draftRepair: { ...repair, format: 99 } }));
    assert.throws(() => f.store.assertSubmissionDraftRepair(p, f.item, { ...work, draftRepair: { ...repair, clarificationJobID: randomUUID() } }), /completed no-question/);
    const job = f.store.beginJob(p.id, p.revision).job; f.store.claimJob(job.id, Date.now() + 60000);
    const paused = await runSubmissionStages(f.store, { async analyze(_p, { context }) {
      calls++; assert.ok(decodeWire(context.data).submissionStage.draftRepair); return f.output();
    } }, p, job, f.item, f.task, { research: false, signal: new AbortController().signal, limits: { requests: 1, durationMs: 60000 } });
    assert.equal(paused.status, "interrupted", paused.diagnostic); assert.equal(calls, 1);
    assert.deepEqual(paused.submissionWork!.receipts.slice(0, repair.fromReceipt), original.submissionWork!.receipts);
    const sourcePayload = f.store.getJob(original.id), readyPayload = f.store.getJob(clarification.id);
    f.store.close(); closed = true;
    for (let reopen = 0; reopen < 2; reopen++) {
      const store = new ProjectStore(file);
      try {
        assert.deepEqual(store.getJob(original.id), sourcePayload); assert.deepEqual(store.getJob(clarification.id), readyPayload);
        assert.deepEqual(store.getJob(paused.id), paused);
        const project = store.get(p.id), continuation = continuationState(project, store.jobs(p.id), store.submissions(p.id), (r) => store.get(p.id, r));
        const decoded = decodePortable(renderWorkspace(project, undefined, continuation), project.model);
        assert.deepEqual(decoded.continuation.jobs.find((j) => j.id === paused.id)!.submissionWork, paused.submissionWork);
        assert.ok(decoded.continuation.jobs.some((j) => j.id === repair.clarificationJobID));
        if (reopen === 1) {
          const finished = await new DiscoveryService(store, { async analyze(_p, { context }) {
            calls++; assert.equal(context.manifest.submissionStage?.phase, "check", "Saved corrective draft and original reads must not repeat");
            return { submissionCheck: { valid: true, reason: "Corrected draft independently checked against this batch" } };
          } }).analyze(p.id, project.revision, { submissionIDs: [f.item.id], isolatedTask: true, research: false,
            requiredEpicIDs: ["inbox"], recordIDs: f.task.recordIDs });
          assert.equal(finished.status, "completed", finished.diagnostic); assert.equal(calls, 1 + original.submissionWork!.batches.length);
          assert.deepEqual(finished.submissionWork!.receipts.slice(0, paused.submissionWork!.receipts.length), paused.submissionWork!.receipts);
          assert.deepEqual(store.getJob(original.id), sourcePayload); assert.deepEqual(store.getJob(clarification.id), readyPayload);
        }
      } finally { store.close(); }
    }
  } finally { if (!closed) f.store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("failed corrective output spends a separate finite phase allowance and cannot reset on unchanged resume", async () => {
  const f = fixture(); await retainedConflict(f); let repairCalls = 0;
  const queue = new DiscoveryQueue(new DiscoveryService(f.store, { async analyze(_p, { context }) {
    if (context.manifest.readinessQuestions) return context.manifest.readinessStage?.phase === "check"
      ? { clarificationVerdict: { keepQuestions: [], summary: "No new question retained" } } : empty();
    repairCalls++; return { invalid: true };
  } }));
  try {
    for (let at = 0; at < 6; at++) { queue.resume(f.project.id, { processOnly: true, research: false }); await queue.wait(f.project.id); }
    assert.equal(repairCalls, 4);
    const last = f.store.jobs(f.project.id).reverse().find((j) => j.submissionWork?.draftRepair)!;
    assert.equal(last.submissionWork!.attempts, 4); assert.equal(last.submissionWork!.draftRepair!.priorAttempts, 1);
    assert.equal(submissionAllowance(last.submissionWork!).canExtend, false);
    assert.deepEqual(f.store.get(f.project.id).requirements, f.project.requirements);
  } finally { await queue.close(); f.store.close(); }
});

test("older failed ledgers reopen without inference; portable conflict questions retain source provenance and failed preparation never auto-retries", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true }); const directory = mkdtempSync(join(root, "submission-question-upgrade-")), file = join(directory, "state.sqlite");
  const f = fixture(file), blocked = await retainedConflict(f), original = f.store.getJob(blocked.id); f.store.close();
  let calls = 0;
  const store = new ProjectStore(file), queue = new DiscoveryQueue(new DiscoveryService(store, { async analyze(_p, { context }) {
    calls++; assert.ok(context.manifest.readinessQuestions); return { invalid: true };
  } }));
  try {
    assert.equal(calls, 0); assert.deepEqual(store.getJob(blocked.id), original);
    queue.resume(f.project.id, { processOnly: true, research: false }); await queue.wait(f.project.id);
    assert.equal(calls, 1, queue.progress(f.project.id).join("\n"));
    const failed = store.jobs(f.project.id).at(-1)!; assert.equal(failed.status, "failed"); assert.equal(failed.context!.readinessQuestions!.format, 3);
    queue.resume(f.project.id, { processOnly: true, research: false }); await queue.wait(f.project.id); assert.equal(calls, 1);
    const p = store.get(f.project.id), state = continuationState(p, store.jobs(p.id), store.submissions(p.id), (r) => store.get(p.id, r));
    const decoded = decodePortable(renderWorkspace(p, undefined, state), p.model);
    assert.deepEqual(decoded.continuation.jobs.find((j) => j.id === failed.id)!.readinessWork, failed.readinessWork);
    assert.deepEqual(decoded.continuation.jobs.find((j) => j.id === blocked.id)!.submissionWork, original.submissionWork);
    const future = { ...failed.context!.readinessQuestions!, format: 99 };
    assert.throws(() => submissionQuestionTask(p, "inbox", { ...blocked, submissionWork: undefined }));
    const files = renderWorkspace(p, undefined, state), changed = JSON.parse(files["continuation.json"]!);
    changed.jobs.find((j: { id: string }) => j.id === failed.id).context.readinessQuestions = future;
    assert.throws(() => decodePortable({ ...files, "continuation.json": JSON.stringify(changed) }, p.model));
  } finally { await queue.close(); store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("stopped saved-response clarification resumes its own stages despite the retained original input, without retrying that response", async () => {
  const f = fixture(); const source = await retainedConflict(f); let stop = true, calls = 0;
  const queue = new DiscoveryQueue(new DiscoveryService(f.store, { async analyze(_p, { context }) {
    calls++; assert.equal(context.manifest.readinessQuestions?.format, 3, "Continuation must not run ordinary response processing");
    if (stop) { stop = false; queue.stop(f.project.id); return empty(); }
    return context.manifest.readinessStage?.phase === "check" ? { clarificationVerdict: { keepQuestions: [], summary: "No new question is established" } } : empty();
  } }));
  try {
    queue.resume(f.project.id, { processOnly: true, research: false }); await queue.wait(f.project.id);
    const paused = f.store.jobs(f.project.id).at(-1)!;
    assert.equal(paused.status, "cancelled"); assert.equal(paused.readinessWork!.attempts, 1); assert.equal(calls, 1);
    const p = f.store.get(f.project.id);
    queue.clarifyDefinition(p.id, p.revision, "inbox", paused.id); await queue.wait(p.id);
    const completed = f.store.jobs(p.id).at(-1)!;
    assert.equal(completed.status, "completed", completed.diagnostic);
    assert.deepEqual(f.store.getJob(paused.id), paused); assert.deepEqual(f.store.getJob(source.id).submissionWork, source.submissionWork);
    assert.equal(f.store.submissions(p.id)[0]!.status, "needs-attention");
  } finally { await queue.close(); f.store.close(); }
});

test("changed or superseded input rejects retained-conflict question preparation before inference", async () => {
  const f = fixture(); const source = await retainedConflict(f), task = submissionQuestionTask(f.project, "inbox", source); let calls = 0;
  try {
    const changed = f.store.note(f.project.id, f.project.revision, "The human changed a relevant rule after the blocked review", "project");
    const job = await new DiscoveryService(f.store, { async analyze() { calls++; return empty(); } }).analyze(changed.id, changed.revision, { readinessQuestions: task });
    assert.equal(job.status, "failed"); assert.equal(calls, 0); assert.deepEqual(f.store.getJob(source.id).submissionWork, source.submissionWork);
    assert.equal(f.store.get(changed.id).questions.length, 0);
  } finally { f.store.close(); }
});
test("oversized saved review passes queue preflight into exact batches and applies only after every check", async () => {
  const f = fixture(), seen = new Set<string>(); let queue: DiscoveryQueue | undefined;
  try {
    let overflow: ContextBudgetError | undefined;
    try { planExactTaskContext(f.project, f.task); } catch (error) { if (!(error instanceof ContextBudgetError)) throw error; overflow = error; }
    assert.ok(overflow);
    const { revision, characters, budget, epicIDs, sectionCharacters } = overflow.manifest;
    f.item.status = "needs-attention"; f.item.contextBlock = { revision, characters, budget, epicIDs, sectionCharacters };
    f.item.diagnostic = "AI follow-up blocked by context preflight before a batch was started.";
    f.store.saveSubmission(f.item); f.store.pauseQueue(f.project.id, true);
    const materials = submissionMaterials(f.project, f.item, f.task), work = planSubmissionStages(materials, { proposalFirst: true });
    assert.ok(work.batches.length > 1);
    queue = new DiscoveryQueue(new DiscoveryService(f.store, adapter(f, seen)));
    queue.resume(f.project.id); await queue.wait(f.project.id);
    const saved = f.store.submissions(f.project.id).find((s) => s.id === f.item.id)!;
    assert.equal(saved.status, "completed", saved.diagnostic);
    assert.equal(saved.contextBlock, undefined, "An older pre-job size blocker is cleared only after bounded fallback preflight succeeds");
    assert.deepEqual(saved.input, f.item.input);
    assert.deepEqual([...seen].sort(), [...materials.evidenceIDs].sort());
    const job = f.store.getJob(saved.jobID!);
    assert.equal(job.status, "completed", job.diagnostic);
    assert.equal(submissionStep(job.submissionWork!), submissionTotalSteps(job.submissionWork!));
    assert.equal(submissionReadSteps(job.submissionWork!), 1);
    assert.equal(f.store.get(f.project.id).requirements[0]!.statement, "Save reports offline");
    assert.deepEqual(f.store.get(f.project.id).sources, f.project.sources);
  } finally { await queue?.close(); f.store.close(); }
});

test("oversized scoped clarification answers retain their original scope and apply only their target", async () => {
  const f = fixture(":memory:", "answer");
  try {
    assert.ok(f.item.answerScope);
    const job = await new DiscoveryService(f.store, adapter(f)).analyze(f.project.id, f.project.revision, { ...f.task, submissionIDs: [f.item.id] });
    assert.equal(job.status, "completed", job.diagnostic);
    assert.deepEqual(f.store.submissions(f.project.id).find((s) => s.id === f.item.id)!.answerScope, f.item.answerScope);
    assert.equal(f.store.get(f.project.id).requirements[0]!.statement, "Save reports offline");
    assert.deepEqual(f.store.get(f.project.id).sources, f.project.sources);
  } finally { f.store.close(); }
});

test("older unscoped reconciliation answers resume after reopen without inventing scope or reapplying human input", async () => {
  mkdirSync(resolve(".reqwizit-state"), { recursive: true });
  const directory = mkdtempSync(resolve(".reqwizit-state/unscoped-upgrade-")), file = join(directory, "projects.sqlite");
  const f = fixture(file, "reconciliation"); let store = f.store; let queue: DiscoveryQueue | undefined;
  try {
    assert.equal(f.item.answerScope, undefined);
    assert.throws(() => planExactTaskContext(f.project, f.task), ContextBudgetError);
    f.item.status = "needs-attention"; f.item.diagnostic = "Older preflight stopped before dispatch";
    store.saveSubmission(f.item); store.close(); store = new ProjectStore(file);
    const original = store.submissions(f.project.id).find((s) => s.id === f.item.id)!;
    assert.deepEqual(original, f.item);
    queue = new DiscoveryQueue(new DiscoveryService(store, adapter(f)));
    queue.resume(f.project.id, { processOnly: true, submissionIDs: [f.item.id], research: false }); await queue.wait(f.project.id);
    const saved = store.submissions(f.project.id).find((s) => s.id === f.item.id)!;
    assert.equal(saved.status, "completed", saved.diagnostic); assert.equal(saved.answerScope, undefined);
    assert.deepEqual(saved.input, original.input); assert.equal(saved.appliedSourceID, original.appliedSourceID);
    assert.deepEqual(store.get(f.project.id).sources, f.project.sources);
    assert.equal(store.get(f.project.id).requirements[0]!.statement, "Save reports offline");
    await queue.close(); queue = undefined; store.close(); store = new ProjectStore(file);
    assert.deepEqual(store.submissions(f.project.id).find((s) => s.id === f.item.id), saved);
  } finally { await queue?.close(); store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("broad answer stages accept declared activation aliases but reject invented references", async () => {
  for (const declared of [true, false]) {
    const f = fixture(":memory:", "reconciliation");
    try {
      const job = await new DiscoveryService(f.store, { async analyze(_p, { context }) {
        if (context.manifest.submissionStage!.phase === "check") return { submissionCheck: { valid: true, reason: "Exact answer authorizes this behavior" } };
        if (context.manifest.submissionStage!.step) return { submissionKeep: true };
        return { ...empty(), requirements: [{ localID: "new:offline", statement: "Retain offline report copies", rationale: "Concrete saved answer", acceptance: ["Report remains accessible offline"], epicID: "inbox", sourceIDs: [f.item.appliedSourceID!] }],
          specificationUpdates: { format: 1, changes: [{ type: "activate", requirementID: declared ? "new:offline" : "new:missing", sourceIDs: [f.item.appliedSourceID!], reason: "Explicit saved answer" }] } };
      } }).analyze(f.project.id, f.project.revision, { ...f.task, submissionIDs: [f.item.id] });
      assert.equal(job.status, declared ? "completed" : "failed", job.diagnostic);
      if (declared) assert.equal(f.store.get(f.project.id).requirements.find((r) => r.statement === "Retain offline report copies")?.status, "accepted");
      else assert.deepEqual(f.store.get(f.project.id), f.project);
    } finally { f.store.close(); }
  }
});

test("real discovery prompts keep staged revision eligibility while requiring exact missing target support", () => {
  const f = fixture(":memory:", "reconciliation", true);
  try {
    const m = submissionMaterials(f.project, f.item, f.task), w = planSubmissionStages(m);
    const context = submissionStageContext(m, w, empty()), target = f.project.requirements[0]!;
    assert.ok(context.manifest.includedIDs.includes(target.id));
    const missing = target.sourceIDs.filter((id) => !context.manifest.includedIDs.includes(id)); assert.ok(missing.length);
    const eligible = (prompt: string) => JSON.parse(prompt.match(/Existing eligible exact IDs: (\[[^\]]*\])/u)![1]!);
    const { submissionStage: _stage, ...manifest } = context.manifest;
    assert.deepEqual(eligible(discoveryPrompt(f.project, { ...context, manifest })), [], "Ordinary single-request permissions remain unchanged");
    const prompt = discoveryPrompt(f.project, context);
    assert.match(prompt, /goals, actors and assumptions MUST be \[\]/);
    assert.match(prompt, /CONTINUOUS SPECIFICATION:/, "Staged authoring shares automatic recording, not ordinary/global discovery permissions");
    assert.match(prompt, /They do NOT widen those inputs' target boundaries/);
    assert.equal(submissionDraftSchema.safeParse({ ...empty(), goals: ["Unauthorized global goal"] }).success, false);
    assert.equal(submissionDraftSchema.safeParse({ ...empty(), scopeAssessment: { confidence: "high", explanation: "Global assessment" } }).success, false);
    assert.deepEqual(eligible(prompt), [target.id]);
    assert.match(prompt, /staged-target-evidence-v1/); assert.match(prompt, /load every missing original sourceID/);
    for (const id of missing) assert.ok(prompt.includes(id));
    const job = f.store.beginJob(f.project.id, f.project.revision).job;
    assert.throws(() => { w.attempts = 1; acceptSubmissionStage(m, w, empty(), f.output(), job); }, /supporting sources loaded/);
    const response = { submissionEvidence: { recordIDs: missing } };
    acceptSubmissionStage(m, w, empty(), response, job);
    const loaded = submissionStageContext(m, w, empty()); assert.ok(missing.every((id) => loaded.manifest.includedIDs.includes(id)));
    w.attempts = 2; assert.doesNotThrow(() => acceptSubmissionStage(m, w, empty(), f.output(), job));
  } finally { f.store.close(); }
});

test("extra staged allowance requires explicit exact-job consent, preserves spent attempts across reopen and cannot start other work", async () => {
  mkdirSync(resolve(".reqwizit-state"), { recursive: true });
  const directory = mkdtempSync(resolve(".reqwizit-state/submission-allowance-")), file = join(directory, "projects.sqlite");
  const f = fixture(file); let store = f.store; let app: Awaited<ReturnType<typeof startApp>> | undefined;
  try {
    const m = submissionMaterials(f.project, f.item, f.task), w = planSubmissionStages(m);
    const first = store.beginJob(f.project.id, f.project.revision).job; store.claimJob(first.id, Date.now() + 60000);
    const draft = replaySubmissionStages(m, w).draft, context = submissionStageContext(m, w, draft);
    const loadedID = context.manifest.omittedIDs.at(-1)!;
    w.attempts = 1; acceptSubmissionStage(m, w, draft, { submissionEvidence: { recordIDs: [loadedID] } }, first);
    w.attempts = 4; store.checkpointSubmission(first.id, w, submissionStageContext(m, w, draft).manifest);
    store.failJob(first.id, "failed", "Saved-response step exhausted its four-request allowance.");
    f.item.jobID = first.id; f.item.status = "needs-attention"; store.saveSubmission(f.item);
    const original = structuredClone(w); store.close(); store = new ProjectStore(file);
    assert.deepEqual(store.getJob(first.id).submissionWork, original); assert.equal(submissionAllowance(original).canExtend, true);
    const unrelated = store.enqueue(f.project.id, { id: randomUUID(), auto: false, research: false, input: { type: "note", epicID: "inbox", text: "Leave unrelated saved input waiting" } });
    let calls = 0;
    app = await startApp({ store, port: 0, adapter: { async analyze(p, options) {
      calls++; assert.equal(options.research, false); assert.deepEqual(options.context.manifest.submissionIDs, [f.item.id]);
      if (options.context.manifest.submissionStage!.step === 0) {
        assert.ok(options.context.manifest.includedIDs.includes(loadedID), "Previously loaded evidence is not requested again");
        assert.equal(store.getJob(store.submissions(p.id).find((s) => s.id === f.item.id)!.jobID!).submissionWork!.attempts, 5);
      }
      return adapter(f).analyze(p, options);
    } } });
    const url = `${app.origin}/api/projects/${f.project.id}/process-responses`;
    const input = { revision: f.project.revision, submissionIDs: [f.item.id], research: false, resumeJobID: first.id, additionalRequests: 4, confirmAdditionalRequests: true };
    const post = (body: unknown, headers: Record<string, string> = {}) => fetch(url, { method: "POST", headers: { "X-Reqwizit-Token": app!.token, "Content-Type": "application/json", Origin: app!.origin, ...headers }, body: JSON.stringify(body) });
    assert.equal((await post(input, { "X-Reqwizit-Token": "wrong" })).status, 403);
    assert.equal((await post(input, { Origin: "https://foreign.example" })).status, 403);
    assert.equal((await post({ ...input, revision: input.revision + 1 })).status, 409);
    for (const body of [{ ...input, confirmAdditionalRequests: false }, { ...input, resumeJobID: undefined }, { ...input, additionalRequests: 8 },
      { ...input, research: true }, { ...input, submissionIDs: [f.item.id, unrelated.id] }]) assert.equal((await post(body)).status, 400);
    assert.equal(calls, 0); assert.deepEqual(store.getJob(first.id).submissionWork, original, "Rejected consent cannot modify allowance");
    assert.equal((await post(input)).status, 202);
    for (let i = 0; i < 200; i++) {
      const response = await fetch(`${app.origin}/api/projects/${f.project.id}`, { headers: { "X-Reqwizit-Token": app.token } });
      if (!(await response.json() as { active: boolean }).active) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const saved = store.submissions(f.project.id).find((s) => s.id === f.item.id)!, result = store.getJob(saved.jobID!);
    assert.equal(saved.status, "completed", saved.diagnostic); assert.equal(calls, w.batches.length * 2);
    assert.deepEqual(result.submissionWork!.receipts[0], original.receipts[0]);
    assert.equal(result.submissionWork!.receipts[1]!.attempt, 5);
    assert.ok(result.submissionWork!.receipts.filter((r) => r.step > 0).every((r) => r.attempt <= 4));
    const portable = decodePortable(renderWorkspace(store.get(f.project.id), undefined,
      continuationState(store.get(f.project.id), store.jobs(f.project.id), store.submissions(f.project.id), (revision) => store.get(f.project.id, revision))), f.project.model);
    assert.deepEqual(portable.continuation.jobs.find((j) => j.id === result.id)!.submissionWork, result.submissionWork);
    assert.deepEqual(store.submissions(f.project.id).find((s) => s.id === unrelated.id), unrelated);
    assert.equal((await post({ ...input, revision: store.get(f.project.id).revision })).status, 409, "A grant cannot be consumed twice");
    await app.close(); app = undefined;
    store.close(); store = new ProjectStore(file);
    assert.deepEqual(store.getJob(result.id).submissionWork, result.submissionWork);
    const duplicate = structuredClone(result.submissionWork!); duplicate.allowanceExtensions!.push({ ...duplicate.allowanceExtensions![0]! });
    assert.throws(() => replaySubmissionStages(submissionMaterials(f.project, f.item, duplicate.task), duplicate), /additional request grant/);
    assert.throws(() => submissionWorkSchema.parse({ ...result.submissionWork, allowanceExtensions: [{ ...result.submissionWork!.allowanceExtensions![0], additionalRequests: 99 }] }), /Invalid literal/);
  } finally { await app?.close(); store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("legacy empty-permission blocker recovers after reopen without replaying completed reads or resetting attempts", async () => {
  mkdirSync(resolve(".reqwizit-state"), { recursive: true });
  const directory = mkdtempSync(resolve(".reqwizit-state/permission-upgrade-")), file = join(directory, "projects.sqlite");
  const f = fixture(file, "reconciliation", true); let store = f.store;
  try {
    const m = submissionMaterials(f.project, f.item, f.task), w = planSubmissionStages(m);
    const first = store.beginJob(f.project.id, f.project.revision).job; store.claimJob(first.id, Date.now() + 60000);
    w.attempts = 1; const firstDraft = acceptSubmissionStage(m, w, replaySubmissionStages(m, w).draft, empty(), first).draft;
    const blockedContext = submissionStageContext(m, w, firstDraft);
    w.attempts = 2; acceptSubmissionStage(m, w, firstDraft, { submissionBlocked: { reason: "No existing targets were listed as eligible for revision; no new product choice is needed" } }, first);
    for (const receipt of w.receipts) delete receipt.permissionPolicy;
    const original = structuredClone(w);
    store.checkpointSubmission(first.id, w, blockedContext.manifest); store.failJob(first.id, "failed", "Legacy permissions blocker");
    store.close(); store = new ProjectStore(file);
    const reopened = store.getJob(first.id); assert.deepEqual(reopened.submissionWork, original);
    let calls = 0;
    const result = await new DiscoveryService(store, { async analyze(_p, { context }) {
      calls++; assert.ok(context.manifest.submissionStage!.step >= 1, "Completed first read must not repeat");
      if (context.manifest.submissionStage!.phase === "check") return { submissionCheck: { valid: true, reason: "Frozen update preserves all exact evidence" } };
      if (context.manifest.submissionStage!.step !== 1) return { submissionKeep: true };
      const missing = f.project.requirements[0]!.sourceIDs.filter((id) => !context.manifest.includedIDs.includes(id));
      if (missing.length) return { submissionEvidence: { recordIDs: missing } };
      return f.output();
    } }).analyze(f.project.id, f.project.revision, { ...f.task, submissionIDs: [f.item.id] });
    assert.equal(result.status, "completed", result.diagnostic);
    assert.equal(calls, original.batches.length * 2, "Only unfinished reads/checks plus the new support load ran");
    assert.deepEqual(result.submissionWork!.receipts.slice(0, 2), original.receipts);
    assert.equal(result.submissionWork!.receipts[2]!.attempt, 3); assert.equal(result.submissionWork!.receipts[3]!.attempt, 4);
    assert.equal(result.submissionWork!.permissionRecovery?.receiptIndex, 1);
    const receiptFiles = renderWorkspace(store.get(f.project.id), undefined,
      continuationState(store.get(f.project.id), store.jobs(f.project.id), store.submissions(f.project.id), (revision) => store.get(f.project.id, revision)));
    const portable = decodePortable(receiptFiles, f.project.model);
    assert.deepEqual(portable.continuation.jobs.find((j) => j.id === result.id)!.submissionWork, result.submissionWork);
    assert.throws(() => submissionWorkSchema.parse({ ...result.submissionWork,
      permissionRecovery: { ...result.submissionWork!.permissionRecovery, format: 99 } }), /Invalid literal/);
    assert.deepEqual(store.getJob(first.id).submissionWork, original, "Never overwrite the old blocker ledger");
    assert.equal(store.get(f.project.id).requirements[0]!.statement, "Save reports offline");
    store.close(); store = new ProjectStore(file); assert.deepEqual(store.getJob(result.id).submissionWork, result.submissionWork);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("permission recovery cannot clear semantic verdicts, corrected-prompt blockers, or exhausted allowances", () => {
  const f = fixture(":memory:", "reconciliation", true);
  try {
    const m = submissionMaterials(f.project, f.item, f.task), initial = planSubmissionStages(m), job = f.store.beginJob(f.project.id, f.project.revision).job;
    const modern = structuredClone(initial), draft = replaySubmissionStages(m, initial).draft; modern.attempts = 1;
    acceptSubmissionStage(m, modern, draft, { submissionBlocked: { reason: "The original human rules genuinely conflict" } }, job);
    assert.ok(recoverSubmissionPermissions(m, modern, job).blocked); assert.equal(modern.permissionRecovery, undefined);
    const exhausted = structuredClone(modern); delete exhausted.receipts[0]!.permissionPolicy; exhausted.attempts = 4;
    recoverSubmissionPermissions(m, exhausted, job); assert.equal(exhausted.attempts, 4, "A repair never refunds spent requests");
    const check = structuredClone(initial);
    while (submissionStep(check) < check.batches.length) { check.attempts = 1; acceptSubmissionStage(m, check, draft, { submissionKeep: true }, job); }
    check.attempts = 1; acceptSubmissionStage(m, check, draft, { submissionCheck: { valid: false, reason: "Frozen draft conflicts with human evidence" } }, job);
    for (const r of check.receipts) delete r.permissionPolicy;
    assert.ok(recoverSubmissionPermissions(m, check, job).blocked); assert.equal(check.permissionRecovery, undefined);
  } finally { f.store.close(); }
});

test("file-backed saved review resumes explicitly, retains receipt hashes/attempts and round-trips portable checkpoints", async () => {
  mkdirSync(resolve(".reqwizit-state"), { recursive: true });
  const directory = mkdtempSync(resolve(".reqwizit-state/submission-stage-upgrade-")), file = join(directory, "projects.sqlite");
  const f = fixture(file); let store = f.store;
  try {
    const first = store.beginJob(f.project.id, f.project.revision).job; store.claimJob(first.id, Date.now() + 60000);
    const paused = await runSubmissionStages(store, adapter(f), f.project, first, f.item, f.task,
      { signal: new AbortController().signal, research: false, limits: { requests: 1, durationMs: 60000 } });
    assert.equal(paused.status, "interrupted"); assert.equal(paused.submissionWork!.receipts.length, 1);
    const diagnostic = store.discoveryDiagnostics(f.project.id, [first.id]).runs[0]!;
    assert.equal(diagnostic.policy, "exact-submission-batches-v1");
    assert.equal(diagnostic.savedWork.completedBatches, 1);
    assert.equal(diagnostic.savedWork.totalSteps, submissionTotalSteps(paused.submissionWork!));
    assert.equal(diagnostic.savedWork.continuationAction, "process-saved-responses");
    assert.deepEqual(store.get(f.project.id), f.project);
    store.close(); store = new ProjectStore(file);
    assert.deepEqual(store.getJob(first.id).submissionWork, paused.submissionWork);
    const continuation = continuationState(f.project, store.jobs(f.project.id), store.submissions(f.project.id), (r) => store.get(f.project.id, r));
    const files = renderWorkspace(f.project, undefined, continuation), decoded = decodePortable(files, f.project.model);
    assert.deepEqual(decoded.continuation.jobs.find((j) => j.id === first.id)!.submissionWork, paused.submissionWork);
    const future = JSON.parse(files["continuation.json"]!); future.jobs.find((j: { id: string }) => j.id === first.id).submissionWork.format = 2;
    assert.throws(() => decodePortable({ ...files, "continuation.json": JSON.stringify(future) }, f.project.model), /Invalid literal/);
    const root = join(directory, "project"); mkdirSync(root);
    store.connectWorkspace(f.project.id, f.project.revision, root); assert.equal(store.syncWorkspace(f.project.id)?.status, "saved");
    const clone = new ProjectStore(":memory:");
    try {
      const opened = clone.openWorkspace(root, f.project.model), resumed = await new DiscoveryService(clone, { async analyze(p, options) {
        assert.ok(options.context.manifest.submissionStage!.step > 0, "Portable adoption cannot repeat the completed read");
        return adapter(f).analyze(p, options);
      } }).analyze(opened.id, opened.revision, { ...f.task, submissionIDs: [f.item.id] });
      assert.equal(resumed.status, "completed", resumed.diagnostic);
      assert.deepEqual(resumed.submissionWork!.receipts[0], paused.submissionWork!.receipts[0]);
    } finally { clone.close(); }
    let repeated = false;
    const underlying = adapter(f);
    const job = await new DiscoveryService(store, { async analyze(p, options) {
      if (options.context.manifest.submissionStage!.step === 0) repeated = true;
      return underlying.analyze(p, options);
    } }).analyze(f.project.id, f.project.revision, { ...f.task, focusEpicID: "inbox", submissionIDs: [f.item.id] });
    assert.equal(job.status, "completed", job.diagnostic); assert.equal(repeated, false);
    assert.deepEqual(job.submissionWork!.receipts[0], paused.submissionWork!.receipts[0]);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("completed ledger retries publication without inference; altered input is retained as incompatible instead of replayed", async () => {
  for (const changed of [false, true]) {
    const f = fixture(); let calls = 0;
    try {
      const m = submissionMaterials(f.project, f.item, f.task), w = planSubmissionStages(m);
      const job = f.store.beginJob(f.project.id, f.project.revision).job; f.store.claimJob(job.id, Date.now() + 60000);
      let draft = replaySubmissionStages(m, w).draft;
      while (submissionStep(w) < w.batches.length * 2) {
        const context = submissionStageContext(m, w, draft); w.attempts = 1;
        draft = acceptSubmissionStage(m, w, draft, context.manifest.submissionStage!.phase === "check"
          ? { submissionCheck: { valid: true, reason: "Exact evidence checked" } } : f.output(), job).draft;
        f.store.checkpointSubmission(job.id, w, context.manifest);
      }
      f.store.failJob(job.id, "failed", "Synthetic publication interruption");
      let p = f.project;
      if (changed) p = f.store.note(p.id, p.revision, "An additional genuine project constraint", "project");
      const resumed = await new DiscoveryService(f.store, { async analyze() { calls++; throw new Error("No call authorized"); } }).analyze(p.id, p.revision, { ...f.task, submissionIDs: [f.item.id] });
      assert.equal(calls, 0);
      assert.equal(resumed.status, changed ? "failed" : "completed", resumed.diagnostic);
      if (changed) assert.match(resumed.diagnostic!, /evidence or stage plan changed/);
      assert.deepEqual(f.store.getJob(job.id).submissionWork, w);
    } finally { f.store.close(); }
  }
});

test("stage replay rejects changed plans, unread references, draft rewrites during verification and partial publication", () => {
  const f = fixture();
  try {
    const m = submissionMaterials(f.project, f.item, f.task), w = planSubmissionStages(m);
    const job = f.store.beginJob(f.project.id, f.project.revision).job; f.store.claimJob(job.id, Date.now() + 60000);
    let draft = replaySubmissionStages(m, w).draft;
    const context = submissionStageContext(m, w, draft), unread = m.evidenceIDs.find((id) => !context.manifest.includedIDs.includes(id))!;
    assert.match(discoveryPrompt(f.project, context), /STAGED SAVED-RESPONSE FOLLOW-UP/);
    w.attempts = 1;
    const bad = f.output(); bad.pendingChanges!.changes[0]!.sourceIDs = [unread];
    assert.throws(() => acceptSubmissionStage(m, w, draft, bad, job), /loaded in this request/);
    assert.throws(() => acceptSubmissionStage(m, w, draft, { ...empty(), goals: ["Invented global interpretation"] }, job), /global changes/);
    draft = acceptSubmissionStage(m, w, draft, f.output(), job).draft;
    f.store.checkpointSubmission(job.id, w, context.manifest);
    assert.throws(() => f.store.finishJob(job.id, draft), /Incomplete or changed/);
    const corrupt = structuredClone(w); corrupt.receipts[0]!.contextKey = "0".repeat(64);
    assert.throws(() => replaySubmissionStages(m, corrupt), /transition/);
    const missing = structuredClone(w); missing.batches.pop();
    assert.throws(() => replaySubmissionStages(m, missing), /plan changed/);
    while (submissionStep(w) < w.batches.length) { w.attempts = 1; draft = acceptSubmissionStage(m, w, draft, { submissionKeep: true }, job).draft; }
    w.attempts = 1;
    assert.throws(() => acceptSubmissionStage(m, w, draft, f.output(), job), /cannot rewrite/);
    const blocked = acceptSubmissionStage(m, w, draft, { submissionCheck: { valid: false, reason: "Last batch conflicts with the draft" } }, job);
    assert.match(blocked.blocked!, /conflicts/);
    assert.match(replaySubmissionStages(m, w).blocked!, /conflicts/);
    assert.deepEqual(f.store.get(f.project.id), f.project);
    assert.throws(() => submissionWorkSchema.parse({ ...w, format: 2 }), /Invalid literal/);
  } finally { f.store.close(); }
});

test("spent malformed attempts cannot reset on Continue and cancellation never accepts late output", async () => {
  for (const mode of ["malformed", "cancel", "stale", "research"] as const) {
    const f = fixture(); let calls = 0;
    const controller = new AbortController();
    try {
      const service = new DiscoveryService(f.store, { async analyze() {
        calls++;
        if (mode === "cancel") controller.abort();
        if (mode === "stale") f.store.note(f.project.id, f.project.revision, "New human constraint", "project");
        return mode === "malformed" ? { invalid: true } : f.output();
      } });
      const run = () => service.analyze(f.project.id, f.project.revision, { ...f.task, submissionIDs: [f.item.id], signal: controller.signal, research: mode === "research" });
      const job = await run();
      assert.equal(job.status, mode === "cancel" ? "cancelled" : mode === "stale" ? "stale" : "failed", job.diagnostic);
      assert.equal(f.store.get(f.project.id).requirements[0]!.statement, "Save reports");
      if (mode === "research") { assert.equal(calls, 0); assert.match(job.diagnostic!, /research disabled/); }
      if (mode === "malformed") {
        for (let i = 0; i < 5; i++) await run();
        assert.equal(calls, 4); assert.equal(f.store.jobs(f.project.id).at(-1)!.submissionWork!.attempts, 4);
      }
    } finally { f.store.close(); }
  }
});

test("exact cross-batch loading preserves wire receipts; oversized supplemental evidence never dispatches a second request", async () => {
  for (const oversized of [false, true]) {
    const f = fixture(); let calls = 0;
    try {
      if (oversized) f.task.recordIDs.push(...f.project.sources.filter(s => s.kind === "note").slice(0, 2).map(s => s.id));
      const m = submissionMaterials(f.project, f.item, f.task), w = planSubmissionStages(m, { proposalFirst: true }), initial = submissionStageContext(m, w, replaySubmissionStages(m, w).draft);
      const extra = m.evidenceIDs.filter((id) => !initial.manifest.includedIDs.includes(id)).slice(0, oversized ? 8 : 1);
      const service = new DiscoveryService(f.store, { async analyze(_p, { context }) {
        calls++;
        if (calls === 1) return { submissionEvidence: { recordIDs: extra } };
        if (calls === 2) {
          assert.ok(extra.every((id) => context.manifest.includedIDs.includes(id)));
          const output = f.output();
          output.questions = [{ epicID: "inbox", text: "Which explicit constraint governs the saved offline behavior?", whyItMatters: "Reconcile the exact linked evidence",
            evidenceIDs: [f.project.requirements[0]!.id, ...extra], options: [{ label: "Keep the rule", consequence: "Preserve existing behavior" }, { label: "Add an exception", consequence: "Explicitly change behavior for this case" }] }];
          return output;
        }
        return context.manifest.submissionStage!.phase === "check" ? { submissionCheck: { valid: true, reason: "Exact batch verified" } } : { submissionKeep: true };
      } });
      const job = await service.analyze(f.project.id, f.project.revision, { ...f.task, submissionIDs: [f.item.id] });
      assert.equal(job.status, oversized ? "failed" : "completed", job.diagnostic);
      assert.equal(job.submissionWork!.receipts[0]!.attempt, 1);
      assert.deepEqual(job.submissionWork!.receipts[0]!.response, { submissionEvidence: { recordIDs: extra } });
      assert.equal(f.store.discoveryDiagnostics(f.project.id, [job.id]).runs[0]!.savedWork.completedBatches,
        oversized ? 0 : submissionTotalSteps(job.submissionWork!), "Retrieval receipts are not completed read/check steps");
      if (oversized) {
        assert.equal(calls, 1); assert.match(job.diagnostic!, /supplemental.*earlier requests.*remain saved/);
        assert.deepEqual(f.store.get(f.project.id), f.project);
        const next = await service.analyze(f.project.id, f.project.revision, { ...f.task, submissionIDs: [f.item.id] });
        assert.equal(next.status, "failed"); assert.equal(calls, 1);
        assert.deepEqual(f.store.getJob(job.id).submissionWork, job.submissionWork);
      } else assert.equal(job.submissionWork!.receipts[1]!.attempt, 2);
    } finally { f.store.close(); }
  }
});

test("a non-cooperating saved-response adapter times out durably and late output cannot publish", async () => {
  const f = fixture(); let calls = 0;
  try {
    const job = f.store.beginJob(f.project.id, f.project.revision).job; f.store.claimJob(job.id, Date.now() + 60000);
    const paused = await runSubmissionStages(f.store, { async analyze() { calls++; await new Promise((done) => setTimeout(done, 200)); return f.output(); } },
      f.project, job, f.item, f.task, { signal: new AbortController().signal, research: false, limits: { requests: 32, durationMs: 80 } });
    assert.equal(paused.status, "interrupted"); assert.match(paused.diagnostic!, /timed out/);
    assert.equal(calls, 1); assert.equal(paused.submissionWork!.attempts, 1); assert.equal(paused.submissionWork!.receipts.length, 0);
    await new Promise((done) => setTimeout(done, 220));
    assert.deepEqual(f.store.get(f.project.id), f.project); assert.deepEqual(f.store.getJob(job.id), paused);
  } finally { f.store.close(); }
});
