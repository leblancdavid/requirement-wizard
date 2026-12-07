import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import Database from "better-sqlite3";
import { ProjectStore } from "../storage/store.js";
import { DiscoveryService } from "./discovery.js";
import { analysisSchema, projectSchema, type Project } from "../core/model.js";
import { planEpicReview, stagedEpicReview, epicBatchKey } from "../core/epic-review.js";
import { gapEvidence } from "../core/gap-backlog.js";
import { emptyEpicDraft, mergeEpicDraft, validateEpicStages, epicStageContext, applyGuardrailVerdict } from "../core/epic-stages.js";
import { retrievalEvidenceBasis, expandedEvidence, type EpicStages } from "../core/gap-retrieval.js";
import { planLinkedEvidenceRecovery, planConnectedComparisonRecovery, planFailedLoadRecovery, linkedEvidenceStageBase } from "../core/epic-linked-evidence.js";
import { continuationState, decodePortable } from "../storage/portable.js";
import { renderWorkspace } from "../storage/workspace.js";
import { emptyExecution } from "../core/execution.js";
import { planEpicVerification, epicVerificationContexts } from "../core/epic-verification.js";
import { projectLogs, jobHistoryLog } from "../ui/log-records.js";
import { discoveryPrompt } from "../runtime/discovery.js";
import { reusablePlanningCheckpoint, type EpicPlanningCheckpoint } from "../core/epic-planning-checkpoint.js";
import { candidateComparisonContext, recordCandidateAccess, seedCandidatePoolContext, candidatePoolStageBase } from "../core/epic-candidate-access.js";
import { candidateLoadSchema } from "../core/epic-candidate-access-types.js";
import { ContextBudgetError } from "../core/context.js";
import { databaseSchemaVersion } from "../storage/schema-version.js";
import { canonicalJSON } from "../core/assessment-identity.js";
import { reservedStageCharacters } from "../core/epic-stage-context.js";
import { comparisonWindowLimits, type ComparisonWindowProfile } from "../core/epic-comparison-window.js";
import { exactEpicCheckKey } from "../core/epic-change-impact.js";
import { searchCandidateEvidence, searchSavedEvidence } from "../core/gap-navigation.js";

const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const empty = () => analysisSchema.parse({ summary: "Synthetic read", goals: [], actors: [], assumptions: [], questions: [], requirements: [], retireQuestions: [] });
const loadAdmission = (data: Record<string, unknown>) => data.candidateLoadAdmission as {
  requestedIDs: string[]; loadedIDs: string[]; unreadIDs: string[];
};

function fixture(hugeQuestion = false, pendingCount = 0, noteCount = 12, lateDecision = false, comparison = false, comparisonSupport = 0, connected = false) {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "linked-epic-")), path = join(directory, "state.sqlite");
  let store = new ProjectStore(path);
  let project = store.create("Linked review", "Keep exact human choices", { providerID: "openai", modelID: "fixture" });
  project = store.organize(project.id, project.revision, [{ type: "upsert", epicID: "orders", title: "Orders", purpose: "Safe upgrades", dependencies: [] }]);
  const notes = Array.from({ length: hugeQuestion ? 11 : noteCount }, (_, index) => ({ id: `m-note-${String(index).padStart(2, "0")}`, kind: "note" as const, epicID: "project",
    text: Array.from({ length: 150 }, (_, part) => hash(`Exact original ${index}-${part}`)).join("") }));
  const question = { id: lateDecision ? "zz-original-question" : "a-original-question", epicID: "orders", text: hugeQuestion ? "Q".repeat(12000) : "Should the app explain upgrade changes before applying them?",
    whyItMatters: hugeQuestion ? "W".repeat(12000) : "Understand effects before applying an upgrade", status: "answered" as const, sourceID: "z-original-answer",
    options: [{ label: hugeQuestion ? "L".repeat(12000) : "Explain first", consequence: hugeQuestion ? "C".repeat(12000) : "Review changes before applying" },
      { label: "Apply directly", consequence: "Apply without an explanation" }] };
  const answer = { id: "z-original-answer", kind: "answer" as const, epicID: "orders", questionID: question.id, text: "Explain the changes before applying" };
  const { sourceID: _answeredSource, ...questionFields } = question;
  const pending = Array.from({ length: pendingCount }, (_, index) => ({ ...questionFields, id: `p-pending-${index}`,
    status: "pending" as const, text: `Pending upgrade decision ${index}?` }));
  project = projectSchema.parse({ ...project, sources: [...project.sources, ...notes, answer], questions: [question, ...pending],
    requirements: [{ id: "target", epicID: "orders", statement: "Apply software upgrades", rationale: "Preserve original intent", acceptance: ["Upgrade behavior is observable"],
      status: "proposed", sourceIDs: [...project.sources, ...notes, answer].map(source => source.id) }] });
  if (comparison) project = projectSchema.parse({ ...project,
    sources: [...project.sources, { id: "zz-audit-answer", kind: "answer", epicID: "project",
      questionID: "zz-audit-question", text: "Keep an audit record of failed upgrades." }],
    questions: [...project.questions, { id: "zz-audit-question", epicID: "project", text: "Do failed upgrades need an audit record?",
      whyItMatters: "Keep a record of failures", status: "answered", sourceID: "zz-audit-answer",
      options: [{ label: "Keep a record", consequence: "Failures can be reviewed" }, { label: "No record", consequence: "Do not retain failures" }] }],
    requirements: [...project.requirements, { id: "zz-comparison", epicID: "project", statement: "Keep an audit record of failed upgrades.",
      rationale: "Original human rule", acceptance: ["A failed upgrade has an audit record"], status: "accepted", sourceIDs: ["zz-audit-answer"] }],
  });
  if (comparisonSupport) {
    const support = Array.from({ length: comparisonSupport }, (_, i) => ({
      id: `zz-comparison-note-${i}`, kind: "note" as const, epicID: "project", text: `Exact audit constraint ${i}` }));
    project.sources.push(...support);
    project.requirements[1]!.sourceIDs.push(...support.map(s => s.id));
  }
  if (connected) {
    const proof = project.sources.find(s => s.id === "m-note-00")!;
    proof.kind = "confirmation";
    proof.text = "Every upgrade begins with an established audit checkpoint and can return to it after failure.";
    project.sources.push({ id: "zz-established-answer", kind: "answer", epicID: "project", questionID: "zz-established-question", text: "The checkpoint exists from the start." });
    project.questions.push({ ...question, id: "zz-established-question", epicID: "project", sourceID: "zz-established-answer",
      text: "Does every upgrade start with an established audit checkpoint?" });
    project.requirements.push({ id: "zz-established-rule", epicID: "project", status: "accepted",
      statement: "Every upgrade begins with an established audit checkpoint, so failed upgrades have a return location from the start.",
      rationale: "The original human decision is still current", acceptance: ["An upgrade can return to its initial checkpoint"],
      sourceIDs: [proof.id, "zz-established-answer"] });
  }
  project = projectSchema.parse(project);
  store.close();
  const db = new Database(path);
  try { db.prepare("UPDATE projects SET payload=? WHERE id=?").run(JSON.stringify(project), project.id);
    db.prepare("UPDATE revisions SET payload=? WHERE project_id=? AND revision=?").run(JSON.stringify(project), project.id, project.revision); }
  finally { db.close(); }
  store = new ProjectStore(path);
  return { directory, path, project, question, answer, store, cleanup: () => { store.close(); rmSync(directory, { recursive: true, force: true }); } };
}

function legacyBlocked(f: ReturnType<typeof fixture>, attempts = 1) {
  const p = f.project, target = p.requirements[0]!, epicIDs = ["orders"], recordIDs = [target.id];
  const semantic = hash({ version: "epic-workflow-v1", kind: "workflow", epicIDs,
    evidence: [[target.id, gapEvidence(p)({ ...target, epicID: "orders" }).inputKey]],
    epics: p.epics.filter(epic => epicIDs.includes(epic.id)).map(epic => ({ id: epic.id, purpose: epic.purpose, dependencies: epic.dependencies })), research: [] });
  const legacy = stagedEpicReview(p, { format: 1, packageID: hash({ kind: "workflow", epicIDs, recordIDs }), inputKey: semantic,
    epicID: "orders", epicIDs, recordIDs, kind: "workflow", contextPolicy: "staged-dense-records-v5", guardrailBatches: [[]] });
  legacy.review.inputKey = hash({ semantic, exact: epicBatchKey(legacy.contexts), contextPolicy: "staged-dense-records-v5" });
  for (const context of legacy.contexts) context.manifest.epicReview = legacy.review;
  const blockedBatch = legacy.contexts.findIndex(context => context.manifest.includedIDs.includes(f.answer.id) && !context.manifest.includedIDs.includes(f.question.id));
  assert.ok(blockedBatch >= 0, "Curated old schedule separates the original question from its answer");
  const work: EpicStages = { format: 1, planKey: epicBatchKey(legacy.contexts), batches: legacy.contexts.length, contextPolicy: "staged-dense-records-v5",
    completionPolicy: "empty-proposals-v1", phase: "validate", nextBatch: blockedBatch, candidates: emptyEpicDraft(), receipts: [] };
  for (const [batch, context] of legacy.contexts.entries()) {
    const response = batch === 0 ? { ...empty(), questions: [{ text: "Should upgrade effects be shown before applying?", whyItMatters: "Avoid surprises", evidenceIDs: [target.id],
      options: [{ label: "Show", consequence: "Explain effects" }, { label: "Apply", consequence: "Proceed directly" }] }] } : empty();
    work.candidates = mergeEpicDraft(p, context, work.candidates, response, batch);
    work.receipts.push({ phase: "discover", batch, attempts: 1, evidenceKey: retrievalEvidenceBasis(context).key, response });
  }
  for (let batch = 0; batch < blockedBatch; batch++) work.receipts.push({ phase: "validate", batch, attempts: 1,
    evidenceKey: retrievalEvidenceBasis(legacy.contexts[batch]!).key, response: { guardrailVerdict: { keepQuestions: [0], keepRequirements: [] } } });
  validateEpicStages(p, legacy.review, work, legacy.contexts);
  const job = f.store.beginJob(p.id, p.revision).job; f.store.claimJob(job.id, Date.now() + 60000);
  f.store.checkpointRetrieval(job.id, { format: 1, research: false, attempts, stages: [], epicStages: work }, epicStageContext(legacy.contexts[blockedBatch]!, work).manifest);
  const report = { format: 1 as const, total: 1, reviewed: 0, pending: 0, waiting: 0, blocked: 1, modelCalls: attempts,
    explanation: "Original saved exact-record check", blockers: [{ packageID: legacy.review.packageID, epicID: "orders",
      reason: `Please provide question ${f.question.id} and its answer options. The saved answer may already resolve this draft.` }] };
  const blocked = f.store.finishEpicReviewBlocked(job.id, report);
  return { ...legacy, work, blocked, blockedBatch };
}

const poolOptions = { gapMode: "epic" as const, focusEpicID: "orders", questionTarget: 5,
  candidateFirst: true, candidateFrontiers: true, candidatePool: true, research: false };
const poolDraft = (count: number) => ({ ...empty(), questions: Array.from({ length: count }, (_, i) => ({
  epicID: "orders", text: `Which recovery outcome should apply to independent workflow ${i}?`,
  whyItMatters: "Choose the observable outcome", evidenceIDs: ["target", "zz-comparison"],
  options: [{ label: "Wait", consequence: "Keep the current state" }, { label: "Retry", consequence: "Try again" }],
})) });

test("seeded proposal windows preload complete structural counterparts with bounded work and leave old frontiers exact", () => {
  const f = fixture(false, 0, 30, true, true, 0, true);
  try {
    const task = planEpicReview(f.project, [], "orders", [], undefined, { targetFirst: true }).task!;
    const base = task.batches![0]!, original = structuredClone(base), draft = emptyEpicDraft();
    assert.ok(!base.manifest.includedIDs.includes("zz-established-rule"));
    const profile = {} as ComparisonWindowProfile;
    const seeded = seedCandidatePoolContext(f.project, base, draft, profile);
    for (const id of ["target", f.question.id, f.answer.id, "zz-established-rule", "m-note-00", "zz-established-answer", "zz-established-question"])
      assert.ok(seeded.manifest.includedIDs.includes(id), `Preload the complete counterpart without a model search: ${id}`);
    assert.ok(profile.probes <= comparisonWindowLimits.probes);
    assert.ok(profile.rankedRecords <= comparisonWindowLimits.rankedRecords);
    assert.ok(profile.rankedCharacters <= comparisonWindowLimits.rankedCharacters);
    assert.ok(reservedStageCharacters(seeded) <= 96000);
    assert.deepEqual(new Set([...seeded.manifest.includedIDs, ...seeded.manifest.omittedIDs]),
      new Set([...base.manifest.includedIDs, ...base.manifest.omittedIDs]));
    const data = expandedEvidence(seeded.data);
    for (const field of ["sources", "questions", "requirements", "research"] as const)
      assert.deepEqual(data[field], f.project[field].filter(r => seeded.manifest.includedIDs.includes(r.id)));
    const work: EpicStages = { format: 1, planKey: epicBatchKey(task.batches!), batches: task.batches!.length,
      contextPolicy: "staged-dense-records-v5", discoveryPolicy: "candidate-pool-v3", phase: "discover", nextBatch: 0,
      candidates: draft, receipts: [] };
    assert.deepEqual(candidatePoolStageBase(f.project, work, base, 0, draft), base, "Old unmarked screens do not change");
    work.proposalWindowPolicy = "connected-seed-v1";
    assert.deepEqual(candidatePoolStageBase(f.project, work, base, 0, draft), seeded);
    const missingSupport = structuredClone(base);
    missingSupport.manifest.omittedIDs = missingSupport.manifest.omittedIDs.filter(id => id !== "zz-established-answer");
    const restricted = seedCandidatePoolContext(f.project, missingSupport, draft);
    assert.ok(!restricted.manifest.includedIDs.includes("zz-established-rule"),
      "An optional counterpart without its complete frozen human support stays unread as a whole unit");
    const windows = [0, Math.floor((task.batches!.length - 1) / 2), task.batches!.length - 1]
      .map(i => seedCandidatePoolContext(f.project, task.batches![i]!, draft));
    assert.ok(new Set(windows.map(c => JSON.stringify(c.manifest.includedIDs))).size > 1,
      "Retain distinct original-frontier anchors rather than repeating the target window three times");
    const prepared = recordCandidateAccess(f.project, work, base, seeded, 1,
      { retrieveEvidence: { format: 1, recordIDs: ["zz-comparison"], reason: "Compare the exact audit rule" } });
    assert.deepEqual(prepared, candidatePoolStageBase(f.project, work, base, 0, draft),
      "The in-run prepared packet equals independent durable replay, including final-only advice");
    assert.equal(work.candidateAccess!.length, 1);
    assert.deepEqual(base, original);
    // Larger inventories cannot increase the render/label budgets.
    const large = structuredClone(f.project), inventory = structuredClone(base);
    for (let i = 0; i < 5100; i++) {
      const record = { ...large.requirements.at(-1)!, id: `scale-counterpart-${i}` };
      large.requirements.push(record); inventory.manifest.omittedIDs.push(record.id);
    }
    seedCandidatePoolContext(large, inventory, draft, profile);
    assert.ok(profile.probes <= 16);
    assert.ok(profile.rankedRecords <= 5000);
    assert.ok(profile.rankedCharacters <= 1_000_000);
    console.log(JSON.stringify({ fixtureOnly: true, seedProbes: profile.probes, seedRankedRecords: profile.rankedRecords,
      seedRankedCharacters: profile.rankedCharacters, inventoryRequirements: large.requirements.length }));
  } finally { f.cleanup(); }
});

test("explained checks require one valid local explanation per removal while old keep-only verdicts remain valid", () => {
  const f = fixture();
  try {
    const base = planEpicReview(f.project, [], "orders", [], undefined, { targetFirst: true }).task!.batches![0]!;
    const draft = { ...emptyEpicDraft(), questions: [{ text: "Should upgrades explain changes first?", whyItMatters: "Avoid surprises",
      evidenceIDs: ["target"], options: [{ label: "Explain", consequence: "Show changes" }, { label: "Apply", consequence: "Apply directly" }] }] };
    const work = { phase: "validate" as const, nextBatch: 0, batches: 1, candidates: draft, checkPolicy: "explained-epic-check-v2" as const };
    const context = epicStageContext(base, work);
    const legacy = epicStageContext(base, { ...work, checkPolicy: "exact-epic-check-v1" });
    assert.notEqual(exactEpicCheckKey(context), exactEpicCheckKey(legacy), "An old silent verdict cannot impersonate the explained contract");
    const verdict = { guardrailVerdict: { keepQuestions: [], keepRequirements: [], rejections: [{
      kind: "question" as const, index: 0, reason: "answered" as const,
      explanation: "The original answer already requires explaining changes first.", evidenceIDs: [f.answer.id],
    }] } };
    assert.equal(applyGuardrailVerdict(draft, verdict, context).questions.length, 0);
    assert.equal(applyGuardrailVerdict(draft, { guardrailVerdict: { keepQuestions: [], keepRequirements: [] } }, legacy).questions.length, 0);
    for (const bad of [
      { guardrailVerdict: { keepQuestions: [], keepRequirements: [] } },
      { guardrailVerdict: { ...verdict.guardrailVerdict, rejections: [] } },
      { guardrailVerdict: { ...verdict.guardrailVerdict, keepQuestions: [0] } },
      { guardrailVerdict: { ...verdict.guardrailVerdict, rejections: [...verdict.guardrailVerdict.rejections, ...verdict.guardrailVerdict.rejections] } },
      { guardrailVerdict: { ...verdict.guardrailVerdict, rejections: [{ ...verdict.guardrailVerdict.rejections[0]!, evidenceIDs: ["unread-original"] }] } },
      { guardrailVerdict: { ...verdict.guardrailVerdict, rejections: [{ ...verdict.guardrailVerdict.rejections[0]!, evidenceIDs: [] }] } },
    ]) assert.throws(() => applyGuardrailVerdict(draft, bad, context));
    const prompt = discoveryPrompt(f.project, context);
    assert.match(prompt, /EXPLAINED CHECK v2/);
    assert.match(prompt, /EVERY removed/);
    assert.doesNotMatch(discoveryPrompt(f.project, legacy), /EXPLAINED CHECK v2/);
  } finally { f.cleanup(); }
});

test("new empty-screen logs retain explained removals without publishing or leaking diagnostic prose", async () => {
  const f = fixture(false, 0, 30, true, true);
  try {
    let checks = 0;
    const done = await new DiscoveryService(f.store, { async analyze(_p, { context }) {
      const stage = expandedEvidence(context.data).stagedGuardrailReview as { phase: string; batch: number };
      if (stage.phase === "discover") return stage.batch === 1 ? { ...empty(), questions: [{
        text: "Should upgrade changes be explained before applying?", whyItMatters: "Avoid surprises", evidenceIDs: ["target"],
        options: [{ label: "Explain", consequence: "Show changes first" }, { label: "Apply", consequence: "Apply directly" }],
      }] } : empty();
      checks++;
      assert.equal(context.epicExactCheck, "explained-epic-check-v2");
      assert.ok(context.manifest.includedIDs.includes(f.answer.id));
      return { guardrailVerdict: { keepQuestions: [], keepRequirements: [], rejections: [{
        kind: "question", index: 0, reason: "answered", explanation: "PRIVATE MODEL EXPLANATION: the original answer already requires explaining first.",
        evidenceIDs: [f.answer.id],
      }] } };
    } }).analyze(f.project.id, f.project.revision, poolOptions);
    assert.equal(done.status, "completed", done.diagnostic);
    assert.equal(checks, 1, "No vacuous later verification after the last candidate is removed");
    assert.equal(f.store.get(f.project.id).questions.length, f.project.questions.length);
    assert.match(done.epicReviewReport!.blockers[0]!.reason, /original answer already requires/);
    const work = done.retrievalWork!.epicStages!, review = done.context!.epicReview!;
    validateEpicStages(f.project, review, work);
    const corrupt = structuredClone(work), last = corrupt.receipts.at(-1)!.response;
    assert.ok("guardrailVerdict" in last);
    last.guardrailVerdict.rejections![0]!.evidenceIDs = ["unread-original"];
    assert.throws(() => validateEpicStages(f.project, review, corrupt), /unavailable detailed evidence/);
    const diagnostics = f.store.discoveryDiagnostics(f.project.id, [done.id]);
    assert.equal(diagnostics.runs[0]!.measurements!.epicDecisionTrace!.events[0]!.rejectionReason, "reported-by-verifier");
    assert.ok(!JSON.stringify(diagnostics).includes("PRIVATE MODEL EXPLANATION"));
    assert.ok(!JSON.stringify(diagnostics).includes(f.answer.id));
  } finally { f.cleanup(); }
});

test("114 to 115 preserves old paid checks byte-for-byte and rolls back unknown proposal policies without backfill", () => {
  const f = fixture();
  let store = f.store;
  try {
    const old = legacyBlocked(f), saved = store.getJob(old.blocked.id);
    store.close();
    let db = new Database(f.path);
    const original = (db.prepare("SELECT payload FROM jobs WHERE id=?").get(saved.id) as { payload: string }).payload;
    const future = JSON.parse(original); future.retrievalWork.epicStages.proposalWindowPolicy = "future-seed-policy";
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(future), saved.id);
    db.exec("DELETE FROM migration_history WHERE version>=115; PRAGMA user_version=114"); db.close();
    assert.throws(() => new ProjectStore(f.path));
    db = new Database(f.path);
    assert.equal(db.pragma("user_version", { simple: true }), 114);
    assert.equal((db.prepare("SELECT payload FROM jobs WHERE id=?").get(saved.id) as { payload: string }).payload, JSON.stringify(future));
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(original, saved.id); db.close();
    for (let i = 0; i < 2; i++) {
      store = new ProjectStore(f.path);
      assert.deepEqual(store.getJob(saved.id), saved);
      assert.equal(store.getJob(saved.id).retrievalWork!.epicStages!.proposalWindowPolicy, undefined);
      store.close();
      db = new Database(f.path);
      assert.equal(db.pragma("user_version", { simple: true }), databaseSchemaVersion);
      assert.equal((db.prepare("SELECT payload FROM jobs WHERE id=?").get(saved.id) as { payload: string }).payload, original);
      db.close();
    }
  } finally { try { store.close(); } catch {} rmSync(f.directory, { recursive: true, force: true }); }
});

test("seeded comparison fixture avoids two navigation requests without removing a mandatory survivor check", async () => {
  const run = async (legacy: boolean) => {
    const f = fixture(false, 0, 30, true, true, 0, true);
    try {
      const task = planEpicReview(f.project, [], "orders", [], undefined, { targetFirst: true }).task!;
      if (legacy) {
        const stages: EpicStages = { format: 1, planKey: epicBatchKey(task.batches!), batches: task.batches!.length,
          contextPolicy: "staged-dense-records-v5", discoveryPolicy: "candidate-pool-v3", proposalPolicy: "independent-frontier-v1",
          checkPolicy: "exact-epic-check-v1", completionPolicy: "empty-proposals-v1",
          phase: "discover", nextBatch: 0, candidates: emptyEpicDraft(), receipts: [] };
        const saved = f.store.beginJob(f.project.id, f.project.revision).job;
        f.store.claimJob(saved.id, Date.now() + 60000);
        f.store.checkpointRetrieval(saved.id, { format: 1, research: false, stages: [], attempts: 0, epicStages: stages,
          stagedRun: { format: 1, requestLimit: 1, durationMs: 900000 } },
          epicStageContext(task.batches![0]!, stages).manifest);
        f.store.pauseEpicReview(saved.id, "request-limit");
      }
      let requests = 0, navigation = 0, checks = 0;
      const checked = new Set<string>();
      const done = await new DiscoveryService(f.store, { async analyze(_p, { context }) {
        requests++;
        const data = expandedEvidence(context.data), stage = data.stagedGuardrailReview as { phase: string; batch: number };
        if (stage.phase === "validate") {
          checks++; context.manifest.includedIDs.forEach(id => checked.add(id));
          return { guardrailVerdict: { keepQuestions: [0], keepRequirements: [], rejections: [] } };
        }
        if (stage.batch !== 1) return empty();
        if (!context.manifest.includedIDs.includes("zz-established-rule")) {
          navigation++;
          return data.savedEvidenceSearch
            ? { retrieveEvidence: { format: 1, recordIDs: ["zz-established-rule"], reason: "Compare the complete checkpoint rule" } }
            : { searchEvidence: { format: 1, query: "established audit checkpoint", limit: 8 } };
        }
        return { ...empty(), questions: [{ text: "Who should be notified if returning to the initial upgrade checkpoint fails?",
          whyItMatters: "Recovery failure needs an observable owner", evidenceIDs: ["target", "zz-established-rule"],
          options: [{ label: "Operator", consequence: "Notify the operator" }, { label: "Requester", consequence: "Notify the requester" }] }] };
      } }).analyze(f.project.id, f.project.revision, poolOptions);
      assert.equal(done.status, "completed", done.diagnostic);
      assert.equal(done.result!.questions.length, 1);
      assert.equal(checks, done.retrievalWork!.epicStages!.verification!.groups.length);
      assert.deepEqual(checked, new Set(task.batches!.flatMap(batch => batch.manifest.includedIDs)));
      validateEpicStages(f.project, done.context!.epicReview!, done.retrievalWork!.epicStages!);
      return { requests, navigation, checks };
    } finally { f.cleanup(); }
  };
  const old = await run(true), seeded = await run(false);
  assert.equal(old.navigation, 2); assert.equal(seeded.navigation, 0);
  assert.equal(old.checks, seeded.checks);
  assert.equal(old.requests - seeded.requests, 2);
  console.log(JSON.stringify({ fixtureOnly: true, legacy: old, seeded, liveYieldOrLatencyQualified: false }));
});

function poolProtocol(prompt: string) {
  const turn = JSON.parse(prompt.match(/^CURRENT TURN .*?: (.+)$/m)![1]!) as {
    attemptsSpent: number; attemptsRemaining: number; searchCompleted: boolean; exactLoadCompleted: boolean; allowedResponses: string[] };
  const schema = JSON.parse(prompt.split("\nSchema: ")[1]!.split("\nExact working packet: ")[0]!);
  const envelopes = schema.anyOf.flatMap((branch: { properties?: object }) => Object.keys(branch.properties ?? {}))
    .filter((key: string) => ["searchEvidence", "retrieveEvidence", "reviewBlocked"].includes(key));
  assert.deepEqual(envelopes.sort(), turn.allowedResponses.filter(name => name !== "analysis").sort(),
    "Prompt action inventory and JSON schema must describe exactly the same active turn");
  return turn;
}

function oldPaidComparison(f: ReturnType<typeof fixture>, loadPolicy?: "exact-budget-v2" | "bounded-admission-v3" | "scoped-admission-v4" | "idempotent-scoped-v5", blocked = true) {
  const task = planEpicReview(f.project, [], "orders", [], undefined, { targetFirst: true }).task!;
  const base = task.batches![0]!, draft = emptyEpicDraft();
  const oldContext = candidateComparisonContext(f.project, base, draft, ["zz-comparison"], undefined, loadPolicy);
  const digest = (value: unknown) => createHash("sha256").update(canonicalJSON(value)).digest("hex");
  const contextKey = (context: typeof base) => digest([context.data, context.manifest.includedIDs, context.manifest.omittedIDs]);
  const work: EpicStages = { format: 1, planKey: epicBatchKey(task.batches!), batches: task.batches!.length,
    contextPolicy: "staged-dense-records-v5", discoveryPolicy: "candidate-pool-v3", proposalPolicy: "independent-frontier-v1",
    checkPolicy: "exact-epic-check-v1", completionPolicy: "empty-proposals-v1", phase: "discover", nextBatch: 0, candidates: draft, receipts: [],
    candidateAccess: [{ fromReceipt: 0, attempt: 1, ...(loadPolicy ? { loadPolicy } : {}),
      prefixKey: digest([]), draftKey: digest(draft), beforeKey: contextKey(base), afterKey: contextKey(oldContext),
      request: { retrieveEvidence: { format: 1, recordIDs: ["zz-comparison"], reason: "Compare the audit decision" } } }] };
  validateEpicStages(f.project, task.review, work, task.batches);
  const { job } = f.store.beginJob(f.project.id, f.project.revision); f.store.claimJob(job.id, Date.now() + 60000);
  const context = epicStageContext(oldContext, work); context.manifest.questionTarget = 5;
  f.store.checkpointRetrieval(job.id, { format: 1, research: false, attempts: 2, stages: [], epicStages: work }, context.manifest);
  if (blocked) f.store.finishEpicReviewBlocked(job.id, { format: 1, total: 1, reviewed: 0, pending: 0, waiting: 0, blocked: 1, modelCalls: 2,
    explanation: "Old paid fixture needs a missing exact comparison", blockers: [{ packageID: task.review.packageID, epicID: "orders",
      reason: "The original checkpoint requirement and its human answer are missing. The comparison is needed before asking another question." }] });
  else f.store.failJob(job.id, "failed", "Candidate pooling permits at most one search followed by one exact load per proposal frontier.");
  const saved = f.store.getJob(job.id);
  return { task, base, work, oldContext, saved };
}

function failedPackingFixture() {
  const f = fixture(false, 0, 30, true, true);
  const project = structuredClone(f.project);
  for (const suffix of ["one", "two"]) {
    const proof = { id: `zz-proof-${suffix}`, kind: "note" as const, epicID: "project",
      text: Array.from({ length: 950 }, (_, i) => hash(`failed-proof-${suffix}-${i}`)).join("") };
    project.sources.push(proof);
    project.requirements.push({ ...project.requirements[1]!, id: `zz-load-${suffix}`,
      sourceIDs: [proof.id, ...(suffix === "two" ? [project.sources[0]!.id] : [])] });
  }
  f.project = projectSchema.parse(project);
  f.store.close();
  const db = new Database(f.path);
  db.prepare("UPDATE projects SET payload=? WHERE id=?").run(JSON.stringify(f.project), f.project.id);
  db.prepare("UPDATE revisions SET payload=? WHERE project_id=? AND revision=?").run(JSON.stringify(f.project), f.project.id, f.project.revision);
  db.close(); f.store = new ProjectStore(f.path);
  const task = planEpicReview(f.project, [], "orders", [], undefined, { targetFirst: true }).task!;
  const base = task.batches![0]!, draft = emptyEpicDraft();
  const work: EpicStages = { format: 1, planKey: epicBatchKey(task.batches!), batches: task.batches!.length,
    contextPolicy: "staged-dense-records-v5", discoveryPolicy: "candidate-pool-v3", proposalPolicy: "independent-frontier-v1",
    checkPolicy: "exact-epic-check-v1", completionPolicy: "empty-proposals-v1", phase: "discover", nextBatch: 0, candidates: draft, receipts: [] };
  // Curated historical ALL-term search, not today's fresh ranked policy.
  const request = { searchEvidence: { format: 1 as const, query: "audit", limit: 8 } };
  const searchResult = searchSavedEvidence(f.project, base, request);
  const after = candidateComparisonContext(f.project, base, draft, [], searchResult, undefined, "connected-window-v1");
  const digest = (value: unknown) => createHash("sha256").update(canonicalJSON(value)).digest("hex");
  const contextKey = (context: typeof base) => digest([context.data, context.manifest.includedIDs, context.manifest.omittedIDs]);
  work.candidateAccess = [{ fromReceipt: 0, attempt: 1, request, searchResult, windowPolicy: "connected-window-v1",
    prefixKey: digest([]), draftKey: digest(draft), beforeKey: contextKey(base), afterKey: contextKey(after) }];
  let failure: ContextBudgetError | undefined;
  try { candidateComparisonContext(f.project, base, draft, ["zz-load-one", "zz-load-two"], undefined, "exact-budget-v2", "connected-window-v1"); }
  catch (e) { if (!(e instanceof ContextBudgetError)) throw e; failure = e; }
  assert.ok(failure);
  const job = f.store.beginJob(f.project.id, f.project.revision).job; f.store.claimJob(job.id, Date.now() + 60000);
  f.store.checkpointRetrieval(job.id, { format: 1, research: false, attempts: 2, stages: [], epicStages: work }, failure.manifest);
  f.store.failJob(job.id, "failed", failure.message);
  return { ...f, task, base, work, failed: f.store.getJob(job.id),
    cleanup: () => { f.store.close(); rmSync(f.directory, { recursive: true, force: true }); } };
}

test("failed load inventory recovery preserves the missing wire response and authenticates only local evidence selection", () => {
  const f = failedPackingFixture();
  try {
    const saved = structuredClone(f.failed), support = planFailedLoadRecovery(f.project, f.work, 2, f.task.batches!, f.failed)!;
    assert.equal(support.kind, "failed-load-priority-v6");
    assert.equal(support.requestedIDs, undefined, "Never manufacture an unavailable model request");
    assert.equal(support.sourceJobID, f.failed.id);
    const work = structuredClone(f.work); work.linkedEvidence = [support];
    validateEpicStages(f.project, f.task.review, work, f.task.batches);
    const context = linkedEvidenceStageBase(f.project, work, f.base, 0, work.candidates);
    assert.ok(reservedStageCharacters(context) <= 96000);
    assert.equal(context.epicCandidatePool!.attempts, 2);
    assert.equal(context.epicCandidatePool!.navigation, false);
    const promptContext = epicStageContext(context, work); promptContext.manifest.questionTarget = 5;
    const prompt = discoveryPrompt(f.project, promptContext);
    assert.match(prompt, /CANDIDATE-LOCAL BLOCKERS/);
    assert.match(prompt, /return valid empty analysis additions and preserve the existing draft/);
    assert.doesNotMatch(prompt, /return reviewBlocked if another indispensable comparison is still absent/);
    const data = expandedEvidence(context.data);
    assert.equal((data.candidateLoadAdmission as { basis: { policy: string } }).basis.policy, "failed-context-priority-v2");
    assert.equal(loadAdmission(data).loadedIDs[0], "zz-load-two", "Shared target evidence takes priority over arbitrary ID order");
    assert.ok(loadAdmission(data).loadedIDs.length);
    assert.ok(loadAdmission(data).unreadIDs.length);
    for (const spent of [0, 1, 3]) assert.equal(planFailedLoadRecovery(f.project, f.work, spent, f.task.batches!, f.failed), undefined);
    const changed = structuredClone(f.failed); changed.context!.characters++;
    assert.equal(planFailedLoadRecovery(f.project, f.work, 2, f.task.batches!, changed), undefined);
    for (const corrupt of [
      (w: EpicStages) => { w.linkedEvidence![0]!.comparisonIDs!.reverse(); },
      (w: EpicStages) => { w.linkedEvidence![0]!.failedContextKey = "f".repeat(64); },
      (w: EpicStages) => { w.linkedEvidence![0]!.sourceJobID = "different-source"; },
      (w: EpicStages) => { w.linkedEvidence![0]!.addedIDs.pop(); },
      (w: EpicStages) => { w.linkedEvidence![0]!.draftKey = "f".repeat(64); },
    ]) {
      const bad = structuredClone(work); corrupt(bad);
      assert.throws(() => validateEpicStages(f.project, f.task.review, bad, f.task.batches));
    }
    assert.deepEqual(f.store.getJob(f.failed.id), saved);
  } finally { f.cleanup(); }
});

test("older paid ID-ordered failed-load windows retain their exact replay through 111 upgrade", () => {
  const f = failedPackingFixture();
  let store = f.store;
  try {
    const fresh = planFailedLoadRecovery(f.project, f.work, 2, f.task.batches!, f.failed)!;
    const before = linkedEvidenceStageBase(f.project, f.work, f.base, 0, f.work.candidates);
    const comparisonIDs = [...fresh.comparisonIDs!].sort();
    const oldContext = candidateComparisonContext(f.project, f.base, f.work.candidates, comparisonIDs, undefined,
      "bounded-admission-v3", "connected-window-v1", undefined,
      { policy: "failed-context-inventory-v1", sourceJobID: f.failed.id, failedContextKey: fresh.failedContextKey! });
    const oldSupport = { ...fresh, kind: "failed-load-window-v5" as const, comparisonIDs,
      addedIDs: oldContext.manifest.includedIDs.filter(id => !before.manifest.includedIDs.includes(id)).sort(),
      afterEvidenceKey: retrievalEvidenceBasis(oldContext).key };
    const work = structuredClone(f.work); work.linkedEvidence = [oldSupport];
    validateEpicStages(f.project, f.task.review, work, f.task.batches);
    assert.equal(loadAdmission(expandedEvidence(oldContext.data)).loadedIDs[0], "zz-load-one");
    const job = store.beginJob(f.project.id, f.project.revision).job; store.claimJob(job.id, Date.now() + 60000);
    store.checkpointRetrieval(job.id, { format: 1, research: false, attempts: 2, stages: [], epicStages: work }, oldContext.manifest);
    store.failJob(job.id, "cancelled", "Original paid local ID-order window retained");
    const original = store.getJob(job.id);
    store.close();
    const db = new Database(f.path); db.exec("DELETE FROM migration_history WHERE version>=112; PRAGMA user_version=111"); db.close();
    for (let n = 0; n < 2; n++) {
      store = new ProjectStore(f.path);
      assert.deepEqual(store.getJob(job.id), original);
      validateEpicStages(f.project, f.task.review, store.getJob(job.id).retrievalWork!.epicStages!, f.task.batches);
      const replay = linkedEvidenceStageBase(f.project, work, f.base, 0, work.candidates);
      assert.deepEqual(replay.data, oldContext.data);
      store.close();
    }
  } finally { try { store.close(); } catch {} rmSync(f.directory, { recursive: true, force: true }); }
});

test("explicit failed-load continuation reaches only the third attempt and retains every mandatory check", async () => {
  const f = failedPackingFixture();
  try {
    let final = 0, checks = 0;
    const checked = new Set<string>();
    const done = await new DiscoveryService(f.store, { async analyze(_p, { context }) {
      const data = expandedEvidence(context.data), stage = data.stagedGuardrailReview as { phase: string; batch: number };
      if (stage.phase === "validate") {
        checks++; context.manifest.includedIDs.forEach(id => checked.add(id));
        return { guardrailVerdict: { keepQuestions: [0], keepRequirements: [] } };
      }
      if (stage.batch !== 1) return empty();
      final++;
      assert.equal(context.epicCandidatePool!.attempts, 2);
      assert.deepEqual(poolProtocol(discoveryPrompt(f.project, context)).allowedResponses, ["analysis", "reviewBlocked"]);
      const admission = loadAdmission(data), response = poolDraft(1);
      response.questions[0]!.evidenceIDs = ["target", admission.loadedIDs[0]!];
      return response;
    } }).analyze(f.project.id, f.project.revision, poolOptions);
    assert.equal(done.status, "completed", done.diagnostic);
    assert.equal(final, 1);
    assert.equal(done.result!.questions.length, 1);
    const work = done.retrievalWork!.epicStages!;
    assert.equal(work.receipts[0]!.attempts, 3);
    assert.equal(work.candidateAccess!.length, 1, "The absent paid load response must remain absent");
    assert.equal(work.linkedEvidence![0]!.kind, "failed-load-priority-v6");
    assert.equal(checks, work.verification!.groups.length);
    assert.deepEqual(checked, new Set([...done.context!.includedIDs, ...done.context!.omittedIDs]));
    assert.deepEqual(validateEpicStages(f.project, done.context!.epicReview!, work), done.result);
    assert.deepEqual(f.store.getJob(f.failed.id), f.failed);
  } finally { f.cleanup(); }
});

test("failed-load recovery survives cancellation, 111 upgrade rollback and format-78 clone without repeating navigation", async () => {
  const f = failedPackingFixture(), clone = new ProjectStore(":memory:");
  let store = f.store;
  try {
    const controller = new AbortController();
    const pause = await new DiscoveryService(store, { async analyze() { throw new Error("No call after cancellation"); } })
      .analyze(f.project.id, f.project.revision, { ...poolOptions, signal: controller.signal,
        onProgress(message) { if (message.includes("Continuing the saved draft")) controller.abort(); } });
    assert.equal(pause.status, "cancelled", pause.diagnostic);
    assert.equal(pause.retrievalWork!.attempts, 2);
    assert.equal(pause.retrievalWork!.epicStages!.linkedEvidence![0]!.kind, "failed-load-priority-v6");
    store.close();
    let db = new Database(f.path);
    const original = (db.prepare("SELECT payload FROM jobs WHERE id=?").get(pause.id) as { payload: string }).payload;
    const future = JSON.parse(original);
    future.retrievalWork.epicStages.linkedEvidence[0].kind = "unsupported-failed-load-window";
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(future), pause.id);
    db.exec("DELETE FROM migration_history WHERE version>=112; PRAGMA user_version=111"); db.close();
    assert.throws(() => new ProjectStore(f.path));
    db = new Database(f.path);
    assert.equal(db.pragma("user_version", { simple: true }), 111);
    assert.equal((db.prepare("SELECT payload FROM jobs WHERE id=?").get(pause.id) as { payload: string }).payload, JSON.stringify(future));
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(original, pause.id); db.close();
    for (let n = 0; n < 2; n++) {
      store = new ProjectStore(f.path);
      assert.deepEqual(store.getJob(pause.id), pause);
      assert.deepEqual(store.getJob(f.failed.id), f.failed);
      store.close();
    }
    store = new ProjectStore(f.path);
    const wire = renderWorkspace(f.project, undefined, continuationState(f.project, store.jobs(f.project.id), [], r => store.get(f.project.id, r)));
    assert.equal(JSON.parse(wire["state.json"]!).formatVersion, 78);
    assert.deepEqual(decodePortable(wire, f.project.model).continuation.jobs.find(j => j.id === pause.id)!.retrievalWork, pause.retrievalWork);
    for (const formatVersion of [76, 77])
      assert.throws(() => decodePortable({ ...wire, "state.json": JSON.stringify({ ...JSON.parse(wire["state.json"]!), formatVersion }) }, f.project.model), /format 78/);
    const folder = join(f.directory, "failed-load-clone"); mkdirSync(folder);
    store.connectWorkspace(f.project.id, f.project.revision, folder); clone.openWorkspace(folder, f.project.model);
    let final = 0;
    const done = await new DiscoveryService(clone, { async analyze(_p, { context }) {
      const stage = expandedEvidence(context.data).stagedGuardrailReview as { phase: string; batch: number };
      if (stage.phase === "validate") return { guardrailVerdict: { keepQuestions: [0], keepRequirements: [] } };
      if (stage.batch !== 1) return empty();
      final++;
      assert.equal(context.epicCandidatePool!.attempts, 2);
      const admission = loadAdmission(expandedEvidence(context.data)), response = poolDraft(1);
      response.questions[0]!.evidenceIDs = ["target", admission.loadedIDs[0]!];
      return response;
    } }).analyze(f.project.id, f.project.revision, poolOptions);
    assert.equal(done.status, "completed", done.diagnostic);
    assert.equal(final, 1);
    assert.equal(done.retrievalWork!.epicStages!.receipts[0]!.attempts, 3);
    assert.equal(done.result!.questions.length, 1);
    assert.deepEqual(validateEpicStages(f.project, done.context!.epicReview!, done.retrievalWork!.epicStages!), done.result);
  } finally { try { store.close(); } catch {} clone.close(); rmSync(f.directory, { recursive: true, force: true }); }
});

test("connected windows retain an existing checkpoint and full support without discarding requested evidence", () => {
  const f = fixture(false, 0, 30, true, true, 0, true);
  try {
    const task = planEpicReview(f.project, [], "orders", [], undefined, { targetFirst: true }).task!, base = task.batches![0]!;
    assert.ok(base.manifest.includedIDs.includes("m-note-00"));
    const original = structuredClone(base), project = structuredClone(f.project), profile = {} as ComparisonWindowProfile;
    const legacy = candidateComparisonContext(project, base, emptyEpicDraft(), ["zz-comparison"], undefined, "exact-budget-v2");
    assert.ok(!legacy.manifest.includedIDs.includes("zz-established-rule"));
    const context = candidateComparisonContext(project, base, emptyEpicDraft(), ["zz-comparison"], undefined, "exact-budget-v2", "connected-window-v1", profile);
    for (const id of ["target", "zz-comparison", "zz-established-rule", "m-note-00", "zz-established-question", "zz-established-answer"])
      assert.ok(context.manifest.includedIDs.includes(id), `Retain the exact connected unit: ${id}`);
    assert.ok(reservedStageCharacters(context) <= 96000);
    assert.ok(profile.probes <= comparisonWindowLimits.probes);
    assert.deepEqual(new Set([...context.manifest.includedIDs, ...context.manifest.omittedIDs]),
      new Set([...base.manifest.includedIDs, ...base.manifest.omittedIDs]));
    const details = expandedEvidence(context.data);
    for (const field of ["sources", "questions", "requirements", "research"] as const)
      assert.deepEqual(details[field], project[field].filter(r => context.manifest.includedIDs.includes(r.id)));
    assert.deepEqual(base, original);
    assert.deepEqual(project, f.project);
    const restricted = structuredClone(base);
    restricted.manifest.omittedIDs = restricted.manifest.omittedIDs.filter(id => id !== "zz-established-answer");
    const outside = candidateComparisonContext(project, restricted, emptyEpicDraft(), ["zz-comparison"], undefined, "exact-budget-v2", "connected-window-v1");
    assert.ok(!outside.manifest.includedIDs.includes("zz-established-rule"), "Do not include partial support outside the frozen union");
    assert.ok(!outside.manifest.includedIDs.includes("zz-established-answer"));
    const oversized = structuredClone(project);
    const largeSource = { id: "oversized-checkpoint-proof", kind: "note" as const, epicID: "project",
      text: Array.from({ length: 2000 }, (_, i) => hash(`oversized exact original ${i}`)).join("") };
    oversized.sources.push(largeSource);
    oversized.requirements.find(r => r.id === "zz-established-rule")!.sourceIDs.push(largeSource.id);
    const oversizedBase = structuredClone(base); oversizedBase.manifest.omittedIDs.push(largeSource.id);
    const skipped = candidateComparisonContext(oversized, oversizedBase, emptyEpicDraft(), ["zz-comparison"], undefined, "exact-budget-v2", "connected-window-v1");
    assert.ok(!skipped.manifest.includedIDs.includes("zz-established-rule"), "An oversized optional unit is omitted whole, not partially supplied");
    assert.ok(!skipped.manifest.includedIDs.includes(largeSource.id));
    assert.ok(skipped.manifest.includedIDs.includes("zz-comparison"), "Requested evidence is never displaced by optional evidence");
    assert.throws(() => candidateComparisonContext(oversized, oversizedBase, emptyEpicDraft(), ["zz-established-rule"],
      undefined, "exact-budget-v2", "connected-window-v1"), /bounded input budget/, "Oversized indispensable support still blocks");
  } finally { f.cleanup(); }
});

test("bounded load admission retains whole fitting units and explicitly reports oversized requested comparisons", () => {
  const f = fixture(false, 0, 30, true, true);
  try {
    const base = planEpicReview(f.project, [], "orders", [], undefined, { targetFirst: true }).task!.batches![0]!;
    const project = structuredClone(f.project);
    for (const suffix of ["one", "two", "huge"]) {
      const source = { id: `proof-${suffix}`, epicID: "project", kind: "note" as const,
        text: Array.from({ length: suffix === "huge" ? 2000 : 850 }, (_, i) => hash(`${suffix}-${i}`)).join("") };
      project.sources.push(source);
      project.requirements.push({ ...project.requirements[1]!, id: `comparison-${suffix}`, sourceIDs: [source.id] });
      base.manifest.omittedIDs.push(source.id, `comparison-${suffix}`);
    }
    const requested = ["comparison-one", "comparison-huge", "comparison-two", "zz-comparison"];
    assert.throws(() => candidateComparisonContext(project, base, emptyEpicDraft(), requested, undefined, "exact-budget-v2"), /bounded input budget/);
    const original = structuredClone(base), snapshot = structuredClone(project);
    const context = candidateComparisonContext(project, base, emptyEpicDraft(), requested, undefined, "bounded-admission-v3", "connected-window-v1");
    assert.ok(reservedStageCharacters(context) <= 96000);
    const data = expandedEvidence(context.data);
    assert.deepEqual(loadAdmission(data).requestedIDs, requested);
    assert.deepEqual(loadAdmission(data).loadedIDs, ["comparison-one", "zz-comparison"]);
    assert.deepEqual(loadAdmission(data).unreadIDs, ["comparison-huge", "comparison-two"]);
    for (const id of ["comparison-one", "proof-one", "zz-comparison", "zz-audit-question", "zz-audit-answer"])
      assert.ok(context.manifest.includedIDs.includes(id), id);
    for (const id of ["comparison-two", "proof-two", "comparison-huge", "proof-huge"])
      assert.ok(context.manifest.omittedIDs.includes(id), id);
    const unsafe = poolDraft(1); unsafe.questions[0]!.evidenceIDs = ["target", "comparison-two"];
    assert.throws(() => mergeEpicDraft(project, context, emptyEpicDraft(), unsafe, 0), /evidence|unseen|detailed/i,
      "Requesting a comparison must not make its unread body citable");
    for (const field of ["sources", "questions", "requirements", "research"] as const)
      assert.deepEqual(data[field], project[field].filter(r => context.manifest.includedIDs.includes(r.id)));
    assert.deepEqual(new Set([...context.manifest.includedIDs, ...context.manifest.omittedIDs]),
      new Set([...base.manifest.includedIDs, ...base.manifest.omittedIDs]));
    assert.deepEqual(candidateComparisonContext(project, base, emptyEpicDraft(), requested, undefined, "bounded-admission-v3", "connected-window-v1"), context);
    const none = candidateComparisonContext(project, base, emptyEpicDraft(), ["comparison-huge"], undefined, "bounded-admission-v3");
    assert.deepEqual(loadAdmission(expandedEvidence(none.data)).loadedIDs, []);
    assert.deepEqual(loadAdmission(expandedEvidence(none.data)).unreadIDs, ["comparison-huge"]);
    const outside = structuredClone(base); outside.manifest.omittedIDs = outside.manifest.omittedIDs.filter(id => id !== "proof-one");
    assert.throws(() => candidateComparisonContext(project, outside, emptyEpicDraft(), ["comparison-one"], undefined, "bounded-admission-v3"), /missing original support/);
    assert.deepEqual(base, original); assert.deepEqual(project, snapshot);
  } finally { f.cleanup(); }
});

test("scoped admission keeps excluded workspace observations unread without inventing missing human support", () => {
  const f = fixture(false, 0, 30, true, true);
  try {
    const base = planEpicReview(f.project, [], "orders", [], undefined, { targetFirst: true }).task!.batches![0]!;
    const p = structuredClone(f.project), source = { id: "workspace:excluded", kind: "workspace" as const,
      epicID: "project", text: "An implementation observation, not a human preference." };
    p.sources.push(source); p.requirements.find(r => r.id === "zz-comparison")!.sourceIDs.push(source.id);
    const saved = structuredClone(base), project = structuredClone(p);
    assert.throws(() => candidateComparisonContext(p, base, emptyEpicDraft(), ["zz-comparison"], undefined, "bounded-admission-v3"), /missing original support/,
      "Old paid v3 replay remains strict, not silently reinterpreted");
    const context = candidateComparisonContext(p, base, emptyEpicDraft(), ["zz-comparison"], undefined, "scoped-admission-v4", "connected-window-v1");
    const data = expandedEvidence(context.data);
    assert.deepEqual(loadAdmission(data).loadedIDs, ["zz-comparison"]);
    assert.deepEqual(loadAdmission(data).unreadIDs, []);
    assert.deepEqual((data.candidateLoadAdmission as { outsideScopeWorkspaceReferences: unknown[] }).outsideScopeWorkspaceReferences,
      [{ recordID: "zz-comparison", count: 1 }]);
    assert.ok(!context.manifest.includedIDs.includes(source.id));
    assert.ok(!context.manifest.omittedIDs.includes(source.id), "Never expand the original evidence union");
    assert.ok(reservedStageCharacters(context) <= 96000);
    for (const field of ["sources", "questions", "requirements", "research"] as const)
      assert.deepEqual(data[field], p[field].filter(r => context.manifest.includedIDs.includes(r.id)));
    const invalidCitation = poolDraft(1); invalidCitation.questions[0]!.evidenceIDs = ["target", source.id];
    assert.throws(() => mergeEpicDraft(p, context, emptyEpicDraft(), invalidCitation, 0), /evidence|unseen|detailed/i);
    for (const kind of ["note", "answer", "confirmation"] as const) {
      const human = structuredClone(p); human.sources.at(-1)!.kind = kind;
      const rejected = candidateComparisonContext(human, base, emptyEpicDraft(), ["zz-comparison"], undefined, "scoped-admission-v4", "connected-window-v1");
      assert.deepEqual(loadAdmission(expandedEvidence(rejected.data)).unreadIDs, ["zz-comparison"]);
      assert.ok(!rejected.manifest.includedIDs.includes("zz-comparison"));
      assert.deepEqual((expandedEvidence(rejected.data).candidateLoadAdmission as { unreadReasons: unknown[] }).unreadReasons,
        [{ recordID: "zz-comparison", reason: "required-support-outside-frozen-union" }]);
    }
    const unknown = structuredClone(p); unknown.sources.pop();
    const unavailable = candidateComparisonContext(unknown, base, emptyEpicDraft(), ["zz-comparison"], undefined, "scoped-admission-v4");
    assert.deepEqual(loadAdmission(expandedEvidence(unavailable.data)).unreadIDs, ["zz-comparison"]);
    const inScope = structuredClone(base); inScope.manifest.omittedIDs.push(source.id);
    const full = candidateComparisonContext(p, inScope, emptyEpicDraft(), ["zz-comparison"], undefined, "scoped-admission-v4");
    assert.ok(full.manifest.includedIDs.includes(source.id), "In-scope workspace support must not be dropped");
    assert.deepEqual(new Set([...context.manifest.includedIDs, ...context.manifest.omittedIDs]),
      new Set([...base.manifest.includedIDs, ...base.manifest.omittedIDs]));
    assert.deepEqual(base, saved); assert.deepEqual(p, project);
  } finally { f.cleanup(); }
});

for (const policy of ["bounded-admission-v3", "scoped-admission-v4", "idempotent-scoped-v5"] as const)
test(`upgrade retains an older paid ${policy} job byte-for-byte`, () => {
  const f = fixture(false, 0, 30, true, true);
  let store = f.store;
  try {
    const old = oldPaidComparison(f, policy), saved = structuredClone(old.saved);
    store.close();
    const from = policy === "idempotent-scoped-v5" ? 115 : 113;
    const db = new Database(f.path); db.exec(`DELETE FROM migration_history WHERE version>=${from + 1}; PRAGMA user_version=${from}`); db.close();
    for (let n = 0; n < 2; n++) {
      store = new ProjectStore(f.path);
      assert.deepEqual(store.getJob(saved.id), saved);
      validateEpicStages(f.project, old.task.review, store.getJob(saved.id).retrievalWork!.epicStages!, old.task.batches);
      store.close();
    }
  } finally { try { store.close(); } catch {} rmSync(f.directory, { recursive: true, force: true }); }
});

test("continuing an old missing-support failure keeps two spent attempts and cannot repeat its unavailable load", async () => {
  const f = fixture(false, 0, 30, true, true);
  try {
    const task = planEpicReview(f.project, [], "orders", [], undefined, { targetFirst: true }).task!;
    const work: EpicStages = { format: 1, planKey: epicBatchKey(task.batches!), batches: task.batches!.length,
      contextPolicy: "staged-dense-records-v5", discoveryPolicy: "candidate-pool-v3", proposalPolicy: "independent-frontier-v1",
      checkPolicy: "exact-epic-check-v1", completionPolicy: "empty-proposals-v1", phase: "discover", nextBatch: 0, candidates: emptyEpicDraft(), receipts: [] };
    const job = f.store.beginJob(f.project.id, f.project.revision).job; f.store.claimJob(job.id, Date.now() + 60000);
    const context = epicStageContext(task.batches![0]!, work); context.manifest.questionTarget = 5;
    f.store.checkpointRetrieval(job.id, { format: 1, research: false, attempts: 2, stages: [], epicStages: work }, context.manifest);
    f.store.failJob(job.id, "failed", "Candidate load cannot invent missing original support.");
    const original = f.store.getJob(job.id);
    let calls = 0;
    const done = await new DiscoveryService(f.store, { async analyze(_p, { context }) {
      calls++;
      assert.equal(calls, 1);
      assert.equal(context.epicCandidatePool!.attempts, 2);
      assert.deepEqual(poolProtocol(discoveryPrompt(f.project, context)).allowedResponses, ["analysis", "reviewBlocked"]);
      return empty();
    } }, { stagedLimits: { requests: 1, durationMs: 900000 } }).analyze(f.project.id, f.project.revision, poolOptions);
    assert.equal(done.status, "interrupted", done.diagnostic);
    assert.equal(calls, 1);
    assert.equal(done.retrievalWork!.epicStages!.receipts[0]!.attempts, 3);
    assert.equal(done.retrievalWork!.epicStages!.candidateAccess, undefined, "Do not manufacture the unavailable old response");
    assert.deepEqual(f.store.getJob(job.id), original);
    assert.equal(f.store.get(f.project.id).questions.length, 2);
  } finally { f.cleanup(); }
});

for (const stop of ["cancelled", "stale"] as const)
test(`old connected-window continuation preserves paid work and publishes nothing when ${stop}`, async () => {
  const f = fixture(false, 0, 30, true, true, 0, true), controller = new AbortController();
  try {
    const old = oldPaidComparison(f, "exact-budget-v2"), saved = structuredClone(old.saved);
    let calls = 0;
    const done = await new DiscoveryService(f.store, { async analyze() {
      calls++;
      f.store.note(f.project.id, f.project.revision, "A newer explicit human decision", "project");
      return poolDraft(1);
    } }).analyze(f.project.id, f.project.revision, { ...poolOptions, signal: controller.signal,
      onProgress(message) { if (stop === "cancelled" && message.includes("Continuing the saved draft")) controller.abort(); } });
    assert.equal(done.status, stop, done.diagnostic);
    assert.equal(calls, stop === "cancelled" ? 0 : 1);
    assert.equal(done.retrievalWork!.attempts + done.retrievalWork!.epicStages!.receipts.reduce((n, r) => n + r.attempts, 0),
      stop === "cancelled" ? 2 : 3);
    assert.equal(done.retrievalWork!.epicStages!.linkedEvidence![0]!.kind, "connected-window-v4");
    assert.deepEqual(done.retrievalWork!.epicStages!.candidateAccess, old.work.candidateAccess);
    assert.deepEqual(f.store.getJob(old.saved.id), saved);
    assert.equal(f.store.get(f.project.id).questions.length, f.project.questions.length);
    if (stop === "stale") assert.equal(f.store.get(f.project.id).sources.at(-1)!.text, "A newer explicit human decision");
  } finally { f.cleanup(); }
});

test("connected window ranking and exact packing stay bounded on a large repeated inventory", () => {
  const f = fixture(false, 0, 30, true, true, 0, true);
  try {
    const base = planEpicReview(f.project, [], "orders", [], undefined, { targetFirst: true }).task!.batches![0]!;
    const project = structuredClone(f.project);
    const records = Array.from({ length: 6000 }, (_, i) => ({ ...project.requirements[1]!, id: `large-audit-${i}`,
      statement: `An audit record preserves failed upgrade behavior ${i}. ${"Bounded lexical navigation. ".repeat(30)}`, sourceIDs: [project.sources[0]!.id] }));
    project.requirements.push(...records); base.manifest.omittedIDs.push(...records.map(r => r.id));
    const profiles: ComparisonWindowProfile[] = [];
    const contexts = Array.from({ length: 2 }, () => {
      const profile = {} as ComparisonWindowProfile; profiles.push(profile);
      return candidateComparisonContext(project, base, emptyEpicDraft(), ["zz-comparison"], undefined, "exact-budget-v2", "connected-window-v1", profile);
    });
    assert.deepEqual(contexts[0], contexts[1]);
    assert.deepEqual(profiles[0], profiles[1]);
    for (const p of profiles) {
      assert.ok(p.probes <= comparisonWindowLimits.probes);
      assert.ok(p.candidates <= comparisonWindowLimits.candidates);
      assert.ok(p.rankedRecords <= comparisonWindowLimits.rankedRecords);
      assert.ok(p.rankedCharacters <= comparisonWindowLimits.rankedCharacters);
    }
    assert.ok(contexts[0]!.manifest.includedIDs.includes("zz-established-rule"));
    assert.ok(reservedStageCharacters(contexts[0]!) <= 96000);
  } finally { f.cleanup(); }
});

for (const loadPolicy of [undefined, "exact-budget-v2"] as const)
test(`explicit old ${loadPolicy ?? "unmarked"} load continuation adds connected support without replay or refund`, async () => {
  const f = fixture(false, 0, 30, true, true, 0, true), clone = new ProjectStore(":memory:");
  try {
    const old = oldPaidComparison(f, loadPolicy, !loadPolicy), saved = structuredClone(old.saved);
    const oldWire = renderWorkspace(f.project, undefined, continuationState(f.project, f.store.jobs(f.project.id), [], r => f.store.get(f.project.id, r)));
    assert.equal(JSON.parse(oldWire["state.json"]!).formatVersion, loadPolicy ? 74 : 73);
    assert.deepEqual(decodePortable(oldWire, f.project.model).continuation.jobs.find(j => j.id === old.saved.id)!.retrievalWork, old.saved.retrievalWork);
    f.store.close();
    let db = new Database(f.path);
    const originalPayload = (db.prepare("SELECT payload FROM jobs WHERE id=?").get(old.saved.id) as { payload: string }).payload;
    db.exec("DELETE FROM migration_history WHERE version>=109; PRAGMA user_version=108"); db.close();
    for (let reopen = 0; reopen < 2; reopen++) {
      f.store = new ProjectStore(f.path);
      assert.deepEqual(f.store.getJob(old.saved.id), saved);
      assert.equal(f.store.jobs(f.project.id).length, 1, "Startup does not activate recovery or begin a model job");
      f.store.close();
    }
    db = new Database(f.path);
    assert.equal((db.prepare("SELECT payload FROM jobs WHERE id=?").get(old.saved.id) as { payload: string }).payload, originalPayload);
    db.close(); f.store = new ProjectStore(f.path);
    const support = planConnectedComparisonRecovery(f.project, old.work, 2, old.task.batches!)!;
    assert.equal(support.kind, "connected-window-v4");
    const planned = planEpicReview(f.project, [old.saved], "orders", [], r => f.store.get(f.project.id, r), { targetFirst: true });
    assert.equal(planned.task?.prior?.id, old.saved.id, JSON.stringify(planned.report));
    assert.equal(planConnectedComparisonRecovery(f.project, old.work, 3, old.task.batches!), undefined);
    const recovered = structuredClone(old.work); recovered.linkedEvidence = [support];
    validateEpicStages(f.project, old.task.review, recovered, old.task.batches);
    for (const corrupt of [
      (w: EpicStages) => { w.linkedEvidence![0]!.requestedIDs = ["target"]; },
      (w: EpicStages) => { w.linkedEvidence![0]!.addedIDs.pop(); },
      (w: EpicStages) => { w.linkedEvidence![0]!.draftKey = "f".repeat(64); },
      (w: EpicStages) => { w.linkedEvidence![0]!.afterEvidenceKey = "f".repeat(64); },
    ]) { const changed = structuredClone(recovered); corrupt(changed); assert.throws(() => validateEpicStages(f.project, old.task.review, changed, old.task.batches)); }
    let calls = 0;
    const pause = await new DiscoveryService(f.store, { async analyze(p, { context }) {
      calls++;
      assert.deepEqual(poolProtocol(discoveryPrompt(p, context)).allowedResponses, ["analysis", "reviewBlocked"]);
      for (const id of ["zz-established-rule", "zz-established-question", "zz-established-answer", "m-note-00"])
        assert.ok(context.manifest.includedIDs.includes(id));
      return poolDraft(1);
    } }, { stagedLimits: { requests: 1, durationMs: 900000 } }).analyze(f.project.id, f.project.revision, poolOptions);
    assert.equal(pause.status, "interrupted", pause.diagnostic);
    assert.equal(calls, 1, "No repeated paid load or hidden correction call");
    assert.equal(pause.retrievalWork!.epicStages!.receipts[0]!.attempts, 3);
    assert.deepEqual(pause.retrievalWork!.epicStages!.candidateAccess, old.work.candidateAccess);
    assert.equal(pause.retrievalWork!.epicStages!.linkedEvidence![0]!.kind, "connected-window-v4");
    assert.deepEqual(f.store.getJob(old.saved.id), saved);
    const wire = renderWorkspace(f.project, undefined, continuationState(f.project, f.store.jobs(f.project.id), [], r => f.store.get(f.project.id, r)));
    assert.equal(JSON.parse(wire["state.json"]!).formatVersion, 75);
    assert.deepEqual(decodePortable(wire, f.project.model).continuation.jobs.find(j => j.id === old.saved.id)!.retrievalWork, old.saved.retrievalWork);
    assert.throws(() => decodePortable({ ...wire, "state.json": JSON.stringify({ ...JSON.parse(wire["state.json"]!), formatVersion: 74 }) }, f.project.model), /format 75/);
    const folder = join(f.directory, "connected-clone"); mkdirSync(folder);
    f.store.connectWorkspace(f.project.id, f.project.revision, folder); clone.openWorkspace(folder, f.project.model);
    let remainingProposals = 0;
    const done = await new DiscoveryService(clone, { async analyze(_p, { context }) {
      const stage = expandedEvidence(context.data).stagedGuardrailReview as { phase: string; batch: number };
      if (stage.phase === "validate") return { guardrailVerdict: { keepQuestions: [0], keepRequirements: [] } };
      remainingProposals++; assert.notEqual(stage.batch, 1); return empty();
    } }).analyze(f.project.id, f.project.revision, poolOptions);
    assert.equal(done.status, "completed", done.diagnostic);
    assert.equal(remainingProposals, 2, "Clone continuation does not repeat the saved corrected proposal");
    assert.deepEqual(validateEpicStages(f.project, done.context!.epicReview!, done.retrievalWork!.epicStages!), done.result);
    assert.deepEqual(f.store.getJob(old.saved.id), saved);
  } finally { clone.close(); f.store.close(); rmSync(f.directory, { recursive: true, force: true }); }
});

test("candidate prompting refuses exhausted or malformed attempt counts before dispatch", () => {
  const f = fixture(false, 0, 30, true, true);
  try {
    const task = planEpicReview(f.project, [], "orders", [], undefined, { targetFirst: true }).task!;
    const work: EpicStages = { format: 1, planKey: epicBatchKey(task.batches!), batches: task.batches!.length,
      contextPolicy: "staged-dense-records-v5", discoveryPolicy: "candidate-pool-v3",
      phase: "discover", nextBatch: 0, candidates: emptyEpicDraft(), receipts: [] };
    const context = epicStageContext(task.batches![0]!, work);
    context.manifest.questionTarget = 5;
    const inventory = (project: Project) => JSON.parse(discoveryPrompt(project, context).match(/^QUESTION STATUS INVENTORY .*?: (.+)$/m)![1]!);
    assert.deepEqual(inventory(f.project).global, { pending: 0, deferred: 0, delegated: 0, answered: 2, retired: 0 });
    const withUnanswered = structuredClone(f.project);
    for (const status of ["pending", "deferred", "delegated"] as const) withUnanswered.questions.push({
      ...f.question, id: `omitted-${status}`, epicID: "project", status, sourceID: undefined,
    });
    const actual = inventory(withUnanswered);
    assert.equal(actual.scoped.pending, 1); assert.equal(actual.scoped.deferred, 1); assert.equal(actual.scoped.delegated, 1);
    assert.equal(actual.detailed.pending + actual.detailed.deferred + actual.detailed.delegated, 0,
      "An inventory must not pretend omitted unanswered bodies are detailed");
    for (const attempts of [NaN, -1, 0.5, 3]) {
      context.epicCandidatePool!.attempts = attempts;
      assert.throws(() => discoveryPrompt(f.project, context), /no valid remaining attempt/);
    }
  } finally { f.cleanup(); }
});

test("comparison load counts new originals, not hundreds of already-pinned shared decisions", () => {
  const f = fixture(false, 0, 30, true, true);
  try {
    const base = planEpicReview(f.project, [], "orders", [], undefined, { targetFirst: true }).task!.batches![0]!;
    const project = structuredClone(f.project);
    for (let i = 0; i < 200; i++) {
      const question = { ...f.question, id: `shared-question-${i}`, sourceID: `shared-answer-${i}` };
      const answer = { ...f.answer, id: question.sourceID, questionID: question.id };
      project.questions.push(question); project.sources.push(answer);
      project.requirements[0]!.sourceIDs.push(answer.id);
      project.requirements[1]!.sourceIDs.push(answer.id);
      base.manifest.omittedIDs.push(question.id, answer.id);
    }
    // Exactly 32 genuinely new records: comparison, its answer/question, 29 notes.
    const requested = ["zz-comparison"];
    const notes = Array.from({ length: 30 }, (_, i) => ({ id: `comparison-note-${i}`, kind: "note" as const,
      epicID: "project", text: `Exact comparison note ${i}` }));
    project.sources.push(...notes);
    base.manifest.omittedIDs.push(...notes.map(n => n.id));
    project.requirements[1]!.sourceIDs.push(...notes.slice(0, 29).map(n => n.id));
    const before = structuredClone(base);
    const context = candidateComparisonContext(project, base, emptyEpicDraft(), requested);
    assert.equal(context.manifest.includedIDs.length, 436);
    assert.deepEqual(new Set([...context.manifest.includedIDs, ...context.manifest.omittedIDs]),
      new Set([...base.manifest.includedIDs, ...base.manifest.omittedIDs]));
    const data = expandedEvidence(context.data);
    for (const field of ["sources", "questions", "requirements", "research"] as const)
      assert.deepEqual(data[field], project[field].filter(r => context.manifest.includedIDs.includes(r.id)));
    assert.deepEqual(base, before, "Repacking must not mutate the original paid context");
    project.requirements[1]!.sourceIDs.push(notes[29]!.id);
    assert.throws(() => candidateComparisonContext(project, base, emptyEpicDraft(), requested), /32-original/);
    const budgetBounded = candidateComparisonContext(project, base, emptyEpicDraft(), requested, undefined, "exact-budget-v2");
    assert.equal(budgetBounded.manifest.includedIDs.length, 437);
    assert.ok(budgetBounded.manifest.characters <= 96000);
  } finally { f.cleanup(); }
});

for (const count of [1, 3]) test(`candidate pool loads exact comparisons then shares every check across ${count} questions`, async () => {
  const f = fixture(false, 0, 30, true, true);
  try {
    const task = planEpicReview(f.project, [], "orders", [], undefined, { targetFirst: true }).task!;
    assert.ok(!task.batches![0]!.manifest.includedIDs.includes("zz-comparison"));
    const union = new Set(task.batches!.flatMap(c => c.manifest.includedIDs)), checked = new Set<string>();
    let calls = 0, first = 0, screens = 0, checks = 0;
    const done = await new DiscoveryService(f.store, { async analyze(p, { context }) {
      calls++;
      const data = expandedEvidence(context.data), stage = data.stagedGuardrailReview as { phase: string; batch: number; draft: { questions: unknown[] } };
      if (stage.phase === "discover") {
        assert.ok(context.epicCandidatePool);
        const prompt = discoveryPrompt(p, context);
        assert.match(prompt, /CANDIDATE POOL v3/);
        assert.ok(!prompt.includes("Before exploring gaps, inspect eligible existing requirements"));
        assert.ok(!prompt.includes("Ask up to three high-impact new questions"));
        const turn = poolProtocol(prompt);
        const packet = JSON.parse(prompt.split("Exact working packet: ")[1]!);
        assert.equal(packet.epicWorkflowReview.finalResponseRequired, undefined);
        assert.equal(packet.epicWorkflowReview.instruction, undefined);
        assert.equal(packet.deferredGapEvidence.explanation, undefined);
        assert.equal(packet.stagedGuardrailReview.instruction, undefined);
        for (const field of ["sources", "questions", "requirements", "research"] as const)
          assert.deepEqual(expandedEvidence(packet)[field], data[field], "Protocol cleanup must preserve every exact evidence body");
        if (stage.batch !== 1) {
          assert.deepEqual(turn.allowedResponses, ["analysis", "reviewBlocked", "searchEvidence", "retrieveEvidence"],
            "Paid navigation in an earlier frontier cannot disable a new frontier");
          assert.equal(turn.searchCompleted, false);
          assert.equal(turn.exactLoadCompleted, false);
          screens++; return empty();
        }
        first++;
        if (first === 1) {
          assert.deepEqual(turn.allowedResponses, ["analysis", "reviewBlocked", "searchEvidence", "retrieveEvidence"]);
          return { searchEvidence: { format: 1, query: "audit", limit: 8 } };
        }
        if (first === 2) {
          assert.deepEqual(turn.allowedResponses, ["analysis", "reviewBlocked", "retrieveEvidence"]);
          assert.equal(turn.searchCompleted, true);
          assert.equal(turn.exactLoadCompleted, false);
          assert.ok((data.savedEvidenceSearch as { records: { id: string }[] }).records.some(r => r.id === "zz-comparison"));
          assert.ok(!context.manifest.includedIDs.includes("zz-comparison"), "Search labels must not become citation authority");
          return { retrieveEvidence: { format: 1, recordIDs: ["zz-comparison"], reason: "Compare the original audit rule" } };
        }
        screens++;
        assert.deepEqual(turn.allowedResponses, ["analysis", "reviewBlocked"]);
        assert.equal(turn.exactLoadCompleted, true);
        assert.equal(turn.attemptsRemaining, 1);
        assert.match(prompt, /FINAL ANALYSIS ONLY/);
        assert.ok(context.manifest.includedIDs.includes("zz-comparison"));
        assert.ok(context.manifest.includedIDs.includes("zz-audit-question"));
        assert.ok(context.manifest.includedIDs.includes("zz-audit-answer"));
        assert.ok(context.manifest.includedIDs.includes(f.question.id), "Pinned original decision remains exact");
        assert.equal(context.epicCandidatePool!.attempts, 2);
        return poolDraft(count);
      }
      assert.equal(stage.draft.questions.length, count);
      assert.equal(context.epicCandidatePool, undefined);
      checks++; context.manifest.includedIDs.forEach(id => checked.add(id));
      return { guardrailVerdict: { keepQuestions: Array.from({ length: count }, (_, i) => i), keepRequirements: [] } };
    } }).analyze(f.project.id, f.project.revision, poolOptions);
    assert.equal(done.status, "completed", done.diagnostic);
    const work = done.retrievalWork!.epicStages!;
    assert.equal(work.discoveryPolicy, "candidate-pool-v3");
    assert.equal(work.candidateAccess!.length, 2);
    assert.equal(work.receipts[0]!.attempts, 3, "Search, load and analysis share one three-attempt frontier");
    assert.equal(screens, 3);
    assert.equal(checks, work.verification!.groups.length);
    assert.equal(calls, 2 + screens + checks, "Verification is per evidence batch, never per question");
    assert.equal(f.store.get(f.project.id).questions.length, 2 + count);
    assert.deepEqual(checked, union);
    assert.deepEqual(validateEpicStages(f.project, done.context!.epicReview!, work), done.result);
    assert.equal(f.store.discoveryDiagnostics(f.project.id, [done.id]).runs[0]!.savedWork.candidateOnly, true);
    for (const corrupt of [
      (w: EpicStages) => { w.candidateAccess![0]!.searchResult!.records[0]!.label = "Invented navigation"; },
      (w: EpicStages) => { w.candidateAccess![1]!.draftKey = "f".repeat(64); },
      (w: EpicStages) => { w.candidateAccess![1]!.beforeKey = "f".repeat(64); },
      (w: EpicStages) => { w.candidateAccess![1]!.attempt = 1; },
    ]) {
      const changed = structuredClone(work); corrupt(changed);
      assert.throws(() => validateEpicStages(f.project, done.context!.epicReview!, changed));
    }
    console.log(JSON.stringify({ fixtureOnly: true, questions: count, proposalAttempts: 5,
      sharedVerificationCalls: checks, mandatoryOriginals: union.size }));
  } finally { f.cleanup(); }
});

test("33-original redundant admission survives 115 upgrade and portable continuation without repeating its load", async () => {
  const f = fixture(false, 0, 30, true, true, 30), clone = new ProjectStore(":memory:");
  let store = f.store;
  try {
    const pause = await new DiscoveryService(store, { async analyze() {
      return { retrieveEvidence: { format: 1, recordIDs: ["zz-comparison", "zz-comparison"], reason: "Compare the complete audit decision and supporting originals" } };
    } }, { stagedLimits: { requests: 1, durationMs: 900000 } }).analyze(f.project.id, f.project.revision, poolOptions);
    assert.equal(pause.status, "interrupted", pause.diagnostic);
    assert.equal(pause.retrievalWork!.attempts, 1);
    assert.equal(pause.retrievalWork!.epicStages!.candidateAccess![0]!.loadPolicy, "unavailable-scoped-v6");
    assert.deepEqual(pause.retrievalWork!.epicStages!.candidateAccess![0]!.request,
      { retrieveEvidence: { format: 1, recordIDs: ["zz-comparison", "zz-comparison"], reason: "Compare the complete audit decision and supporting originals" } });
    assert.equal(pause.retrievalWork!.epicStages!.receipts.length, 0);
    store.close();
    let db = new Database(f.path);
    const original = (db.prepare("SELECT payload FROM jobs WHERE id=?").get(pause.id) as { payload: string }).payload;
    const future = JSON.parse(original);
    future.retrievalWork.epicStages.candidateAccess[0].loadPolicy = "unsupported-future-admission";
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(future), pause.id);
    db.exec("DELETE FROM migration_history WHERE version>=116; PRAGMA user_version=115"); db.close();
    assert.throws(() => new ProjectStore(f.path));
    db = new Database(f.path);
    assert.equal(db.pragma("user_version", { simple: true }), 115);
    assert.equal((db.prepare("SELECT payload FROM jobs WHERE id=?").get(pause.id) as { payload: string }).payload, JSON.stringify(future));
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(original, pause.id); db.close();
    for (let n = 0; n < 2; n++) {
      store = new ProjectStore(f.path);
      assert.deepEqual(store.getJob(pause.id), pause);
      store.close();
    }
    store = new ProjectStore(f.path);
    const wire = renderWorkspace(f.project, undefined, continuationState(f.project, store.jobs(f.project.id), [], r => store.get(f.project.id, r)));
    assert.equal(JSON.parse(wire["state.json"]!).formatVersion, 82);
    assert.deepEqual(decodePortable(wire, f.project.model).continuation.jobs.find(j => j.id === pause.id)!.retrievalWork, pause.retrievalWork);
    for (const formatVersion of [74, 75, 76, 78, 79, 80, 81])
      assert.throws(() => decodePortable({ ...wire, "state.json": JSON.stringify({ ...JSON.parse(wire["state.json"]!), formatVersion }) }, f.project.model), /format 82/);
    const folder = join(f.directory, "budget-load-clone"); mkdirSync(folder);
    store.connectWorkspace(f.project.id, f.project.revision, folder); clone.openWorkspace(folder, f.project.model);
    let proposals = 0, checks = 0;
    const done = await new DiscoveryService(clone, { async analyze(_p, { context }) {
      const data = expandedEvidence(context.data), stage = data.stagedGuardrailReview as { phase: string; batch: number };
      if (stage.phase === "validate") { checks++; return { guardrailVerdict: { keepQuestions: [0], keepRequirements: [] } }; }
      if (stage.batch !== 1) return empty();
      proposals++;
      assert.equal(context.epicCandidatePool!.attempts, 1);
      const turn = poolProtocol(discoveryPrompt(f.project, context));
      assert.deepEqual(turn.allowedResponses, ["analysis", "reviewBlocked"],
        "A paid direct load must require final analysis even with two attempts left, including after clone/reopen");
      assert.equal(turn.exactLoadCompleted, true);
      assert.equal(turn.attemptsRemaining, 2);
      for (const id of ["zz-comparison", "zz-audit-question", "zz-audit-answer",
        ...Array.from({ length: 30 }, (_, i) => `zz-comparison-note-${i}`)])
        assert.ok(context.manifest.includedIDs.includes(id), `Full support must remain detailed: ${id}`);
      return poolDraft(1);
    } }).analyze(f.project.id, f.project.revision, poolOptions);
    assert.equal(done.status, "completed", done.diagnostic);
    assert.equal(proposals, 1, "Resume final analysis, never repeat the completed paid load");
    assert.equal(done.retrievalWork!.epicStages!.receipts[0]!.attempts, 2);
    assert.equal(checks, done.retrievalWork!.epicStages!.verification!.groups.length);
    assert.deepEqual(validateEpicStages(f.project, done.context!.epicReview!, done.retrievalWork!.epicStages!), done.result);
    const downgraded = structuredClone(done.retrievalWork!.epicStages!);
    delete downgraded.candidateAccess![0]!.loadPolicy;
    assert.throws(() => validateEpicStages(f.project, done.context!.epicReview!, downgraded), /distinct/,
      "Unmarked historical entries must not silently gain the new admission policy");
    assert.deepEqual(store.getJob(pause.id), pause);
  } finally { try { store.close(); } catch {} clone.close(); rmSync(f.directory, { recursive: true, force: true }); }
});

test("candidate pool search survives upgrade failure/reopen/portable continuation without replaying a paid request", async () => {
  const f = fixture(false, 0, 30, true, true), clone = new ProjectStore(":memory:");
  let store = f.store;
  try {
    const pause = await new DiscoveryService(store, { async analyze() {
      return { searchEvidence: { format: 1, query: "audit", limit: 8 } };
    } }, { stagedLimits: { requests: 1, durationMs: 900000 } }).analyze(f.project.id, f.project.revision, poolOptions);
    assert.equal(pause.status, "interrupted", pause.diagnostic);
    assert.equal(pause.retrievalWork!.attempts, 1);
    assert.equal(pause.retrievalWork!.epicStages!.receipts.length, 0);
    assert.equal(pause.retrievalWork!.epicStages!.candidateAccess!.length, 1);
    store.close();
    let db = new Database(f.path);
    const original = (db.prepare("SELECT payload FROM jobs WHERE id=?").get(pause.id) as { payload: string }).payload;
    const future = JSON.parse(original); future.retrievalWork.epicStages.candidateAccess[0].searchPolicy = "future-ranked-search-v3";
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(future), pause.id);
    db.exec("DELETE FROM migration_history WHERE version>=107; PRAGMA user_version=106"); db.close();
    assert.throws(() => new ProjectStore(f.path));
    db = new Database(f.path); assert.equal(db.pragma("user_version", { simple: true }), 106);
    assert.equal((db.prepare("SELECT payload FROM jobs WHERE id=?").get(pause.id) as { payload: string }).payload, JSON.stringify(future));
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(original, pause.id); db.close();
    for (let n = 0; n < 2; n++) {
      store = new ProjectStore(f.path); assert.deepEqual(store.getJob(pause.id), pause); store.close();
    }
    store = new ProjectStore(f.path);
    const wire = renderWorkspace(f.project, undefined, continuationState(f.project, store.jobs(f.project.id), [], r => store.get(f.project.id, r)));
    assert.equal(JSON.parse(wire["state.json"]!).formatVersion, 82);
    assert.deepEqual(decodePortable(wire, f.project.model).continuation.jobs.find(j => j.id === pause.id)!.retrievalWork, pause.retrievalWork);
    assert.throws(() => decodePortable({ ...wire, "state.json": JSON.stringify({ ...JSON.parse(wire["state.json"]!), formatVersion: 74 }) }, f.project.model), /format 82/);
    const folder = join(f.directory, "pool-clone"); mkdirSync(folder); store.connectWorkspace(f.project.id, f.project.revision, folder);
    clone.openWorkspace(folder, f.project.model);
    let first = 0, calls = 0;
    const done = await new DiscoveryService(clone, { async analyze(_p, { context }) {
      calls++;
      const data = expandedEvidence(context.data), stage = data.stagedGuardrailReview as { phase: string; batch: number };
      if (stage.phase === "validate") return { guardrailVerdict: { keepQuestions: [0, 1, 2], keepRequirements: [] } };
      if (stage.batch !== 1) return empty();
      first++;
      if (first === 1) {
        assert.ok(data.savedEvidenceSearch, "Do not repeat paid search after clone/reopen");
        return { retrieveEvidence: { format: 1, recordIDs: ["zz-comparison"], reason: "Load the comparison found before restart" } };
      }
      return poolDraft(3);
    } }).analyze(f.project.id, f.project.revision, poolOptions);
    assert.equal(done.status, "completed", done.diagnostic);
    assert.deepEqual(done.retrievalWork!.epicStages!.candidateAccess![0], pause.retrievalWork!.epicStages!.candidateAccess![0]);
    assert.equal(calls, 4 + done.retrievalWork!.epicStages!.verification!.groups.length);
    assert.deepEqual(store.getJob(pause.id), pause);
  } finally { try { store.close(); } catch {} clone.close(); rmSync(f.directory, { recursive: true, force: true }); }
});

test("an unavailable comparison remains unread and permits only final analysis without widening evidence or retry allowance", async () => {
  const f = fixture(false, 0, 30, true, true);
  try {
    let calls = 0;
    const done = await new DiscoveryService(f.store, { async analyze(_p, { context }) {
      calls++;
      const data = expandedEvidence(context.data), stage = data.stagedGuardrailReview as { phase: string; batch: number };
      if (calls === 1) return { retrieveEvidence: { format: 1, recordIDs: ["not-in-this-task"], reason: "Request a comparison" } };
      if (stage.batch === 1) {
        assert.deepEqual(loadAdmission(data).unreadIDs, ["not-in-this-task"]);
        assert.ok(!context.manifest.includedIDs.includes("not-in-this-task"));
        assert.ok(!context.manifest.omittedIDs.includes("not-in-this-task"), "Do not enlarge even the frozen navigation inventory");
        assert.deepEqual(poolProtocol(discoveryPrompt(f.project, context)).allowedResponses, ["analysis", "reviewBlocked"]);
        assert.match(JSON.stringify(data.candidateLoadAdmission), /requested-original-outside-frozen-union/);
      }
      return empty();
    } }).analyze(f.project.id, f.project.revision, poolOptions);
    assert.equal(done.status, "completed", done.diagnostic);
    assert.equal(calls, 4, "One charged load and three final screens, no automatic retry");
    assert.equal(done.retrievalWork!.epicStages!.candidateAccess!.length, 1);
    assert.equal(done.retrievalWork!.epicStages!.receipts[0]!.attempts, 2);
    validateEpicStages(f.project, done.context!.epicReview!, done.retrievalWork!.epicStages!);
    assert.equal(f.store.get(f.project.id).questions.length, 2);
  } finally { f.cleanup(); }
});

test("unavailable-scoped loads preserve mixed requests exactly and never read or rank out-of-scope bodies", () => {
  const f = fixture(false, 0, 30, true, true);
  try {
    const base = planEpicReview(f.project, [], "orders", [], undefined, { targetFirst: true }).task!.batches![0]!;
    const project = structuredClone(f.project);
    project.requirements.push({ ...project.requirements[1]!, id: "outside-union-original" });
    const requested = ["unknown-original", "outside-union-original", "zz-comparison", "unknown-original"];
    const before = structuredClone(base);
    const context = candidateComparisonContext(project, base, emptyEpicDraft(), requested, undefined,
      "unavailable-scoped-v6", "connected-window-v1");
    assert.deepEqual(loadAdmission(expandedEvidence(context.data)).requestedIDs, requested);
    assert.deepEqual(loadAdmission(expandedEvidence(context.data)).loadedIDs, ["zz-comparison"]);
    assert.deepEqual(loadAdmission(expandedEvidence(context.data)).unreadIDs, ["unknown-original", "outside-union-original"]);
    assert.deepEqual(new Set([...context.manifest.includedIDs, ...context.manifest.omittedIDs]),
      new Set([...base.manifest.includedIDs, ...base.manifest.omittedIDs]));
    for (const policy of ["idempotent-scoped-v5", "scoped-admission-v4", "bounded-admission-v3"] as const)
      assert.throws(() => candidateComparisonContext(project, base, emptyEpicDraft(), requested, undefined, policy), /outside its mandatory evidence union/,
        "Historical strict loads must not be silently reinterpreted");
    const changed = structuredClone(project);
    changed.requirements.at(-1)!.statement = "PRIVATE OUTSIDE WORDING: this must not affect local comparison ranking";
    assert.deepEqual(candidateComparisonContext(changed, base, emptyEpicDraft(), requested, undefined,
      "unavailable-scoped-v6", "connected-window-v1"), context);
    assert.deepEqual(base, before);
  } finally { f.cleanup(); }
});

test("ranked candidate search handles multi-topic queries in one bounded scan while old ALL-term results replay exactly", () => {
  const f = fixture(false, 0, 30, true, true);
  try {
    const base = planEpicReview(f.project, [], "orders", [], undefined, { targetFirst: true }).task!.batches![0]!;
    const project = structuredClone(f.project);
    project.requirements.push(
      { ...project.requirements[1]!, id: "ranking-two", statement: "control remapping" },
      { ...project.requirements[1]!, id: "ranking-three", statement: "control remapping reset" },
      { ...project.requirements[1]!, id: "ranking-tie", statement: "control remapping reset" });
    base.manifest.omittedIDs.push("ranking-two", "ranking-three", "ranking-tie");
    const request = { searchEvidence: { format: 1, query: "control remapping duplicate assignments conflicts reset", limit: 2 } };
    assert.deepEqual(searchSavedEvidence(project, base, request).records, []);
    const ranked = searchCandidateEvidence(project, base, request);
    assert.deepEqual(ranked.records.map(r => r.id), ["ranking-three", "ranking-tie"]);
    assert.equal(ranked.omittedMatches, 1);
    assert.equal(ranked.page, undefined, "One bounded candidate search never grants cursor paging");
    const work: EpicStages = { format: 1, planKey: "a".repeat(64), batches: 3,
      contextPolicy: "staged-dense-records-v5", discoveryPolicy: "candidate-pool-v3",
      candidates: emptyEpicDraft(), phase: "discover", nextBatch: 0, receipts: [] };
    const prepared = recordCandidateAccess(project, work, base, base, 1, request);
    assert.equal(work.candidateAccess![0]!.searchPolicy, "ranked-literal-v2");
    assert.deepEqual(candidatePoolStageBase(project, work, base, 0, work.candidates), prepared);
    const changed = structuredClone(work); delete changed.candidateAccess![0]!.searchPolicy;
    assert.throws(() => candidatePoolStageBase(project, changed, base, 0, changed.candidates), /original exact search\/load result/);
    const large = structuredClone(project), inventory = structuredClone(base);
    for (let i = 0; i < 5100; i++) {
      const record = { ...large.requirements[1]!, id: `rank-scale-${i}`, statement: `control remapping reset ${i}` };
      large.requirements.push(record); inventory.manifest.omittedIDs.push(record.id);
    }
    const bounded = searchCandidateEvidence(large, inventory, request);
    assert.equal(bounded.scannedRecords, 5000);
    assert.ok(bounded.unexaminedRecords > 0);
    assert.equal(bounded.records.length, 2);
    assert.ok(bounded.records.every(r => inventory.manifest.omittedIDs.includes(r.id)));
    const long = structuredClone(project), longInventory = structuredClone(base);
    for (let i = 0; i < 300; i++) {
      const record = { ...long.requirements[1]!, id: `rank-long-${i}`, statement: "control ".repeat(600) };
      long.requirements.push(record); longInventory.manifest.omittedIDs.push(record.id);
    }
    const characterBound = searchCandidateEvidence(long, longInventory, request);
    assert.ok(characterBound.scannedRecords < 300);
    assert.ok(characterBound.unexaminedRecords > 0, "Do not normalize/scan more than 1,000,000 prefix characters");
  } finally { f.cleanup(); }
});

test("mixed unavailable load survives format-82 clone and publishes a grounded question only after every original check", async () => {
  const f = fixture(false, 0, 30, true, true), clone = new ProjectStore(":memory:");
  try {
    const task = planEpicReview(f.project, [], "orders", [], undefined, { targetFirst: true }).task!;
    const mandatory = new Set(task.batches!.flatMap(c => c.manifest.includedIDs));
    const requested = ["unknown-original", "zz-comparison", "unknown-original"];
    const pause = await new DiscoveryService(f.store, { async analyze() {
      return { retrieveEvidence: { format: 1, recordIDs: requested, reason: "Compare exact audit evidence; another quoted ID may be unavailable" } };
    } }, { stagedLimits: { requests: 1, durationMs: 900000 } }).analyze(f.project.id, f.project.revision, poolOptions);
    assert.equal(pause.status, "interrupted", pause.diagnostic);
    assert.equal(pause.retrievalWork!.attempts, 1);
    assert.deepEqual(pause.retrievalWork!.epicStages!.candidateAccess![0]!.request,
      { retrieveEvidence: { format: 1, recordIDs: requested, reason: "Compare exact audit evidence; another quoted ID may be unavailable" } });
    const wire = renderWorkspace(f.project, undefined, continuationState(f.project, f.store.jobs(f.project.id), [], r => f.store.get(f.project.id, r)));
    assert.equal(JSON.parse(wire["state.json"]!).formatVersion, 82);
    assert.deepEqual(decodePortable(wire, f.project.model).continuation.jobs.find(j => j.id === pause.id)!.retrievalWork, pause.retrievalWork);
    assert.throws(() => decodePortable({ ...wire, "state.json": JSON.stringify({ ...JSON.parse(wire["state.json"]!), formatVersion: 81 }) }, f.project.model), /format 82/);
    const folder = join(f.directory, "unavailable-clone"); mkdirSync(folder);
    f.store.connectWorkspace(f.project.id, f.project.revision, folder);
    clone.openWorkspace(folder, f.project.model);
    let finalCalls = 0, checks = 0;
    const checked = new Set<string>();
    const done = await new DiscoveryService(clone, { async analyze(_p, { context }) {
      const data = expandedEvidence(context.data), stage = data.stagedGuardrailReview as { phase: string; batch: number };
      assert.ok(!context.manifest.includedIDs.includes("unknown-original"));
      if (stage.phase === "validate") {
        checks++; context.manifest.includedIDs.forEach(id => checked.add(id));
        return { guardrailVerdict: { keepQuestions: [0], keepRequirements: [], rejections: [] } };
      }
      if (stage.batch !== 1) return empty();
      finalCalls++;
      assert.equal(context.epicCandidatePool!.attempts, 1);
      assert.deepEqual(poolProtocol(discoveryPrompt(f.project, context)).allowedResponses, ["analysis", "reviewBlocked"]);
      assert.deepEqual(loadAdmission(data).loadedIDs, ["zz-comparison"]);
      assert.deepEqual(loadAdmission(data).unreadIDs, ["unknown-original"]);
      return poolDraft(1);
    } }).analyze(f.project.id, f.project.revision, poolOptions);
    assert.equal(done.status, "completed", done.diagnostic);
    assert.equal(finalCalls, 1, "Never repeat the paid unavailable load after clone");
    assert.equal(done.retrievalWork!.epicStages!.receipts[0]!.attempts, 2);
    assert.equal(checks, done.retrievalWork!.epicStages!.verification!.groups.length);
    assert.deepEqual(checked, mandatory);
    assert.equal(clone.get(f.project.id).questions.length, f.project.questions.length + 1);
    validateEpicStages(f.project, done.context!.epicReview!, done.retrievalWork!.epicStages!);
    assert.deepEqual(f.store.getJob(pause.id), pause);
  } finally { clone.close(); f.cleanup(); }
});

test("candidate schema offers exact bounded citation/load IDs and final citation failures retain their specific cause", async () => {
  const f = fixture(false, 0, 30, true, true);
  try {
    let calls = 0;
    const hybrid = "894122b7-0b14-48eb-95b2-09c70f13bbfc";
    const done = await new DiscoveryService(f.store, { async analyze(p, { context }) {
      calls++;
      const prompt = discoveryPrompt(p, context);
      const schema = JSON.parse(prompt.split("\nSchema: ")[1]!.split("\nExact working packet: ")[0]!);
      const response = schema.anyOf.find((branch: { properties?: { questions?: unknown } }) => branch.properties?.questions);
      assert.deepEqual(response.properties.questions.items.properties.evidenceIDs.items.enum, context.manifest.includedIDs);
      assert.ok(!JSON.stringify(response).includes(hybrid));
      assert.match(prompt, /Copy each COMPLETE original string ID/);
      if (calls === 1) {
        assert.match(prompt, /rank records matching ANY literal term/);
        const load = schema.anyOf.find((branch: { properties?: { retrieveEvidence?: unknown } }) => branch.properties?.retrieveEvidence);
        const ids = load.properties.retrieveEvidence.properties.recordIDs.items.enum as string[];
        assert.ok(ids.length > 0 && ids.length <= 256);
        assert.ok(ids.every(id => [...context.manifest.includedIDs, ...context.manifest.omittedIDs].includes(id)));
        return { searchEvidence: { format: 1, query: "audit", limit: 8 } };
      }
      if (calls === 2) return { retrieveEvidence: { format: 1, recordIDs: ["zz-comparison"], reason: "Compare exact audit support" } };
      return { ...empty(), questions: [{ text: "Which controller families must work?", whyItMatters: "Bound compatibility testing",
        evidenceIDs: ["target", hybrid], options: [{ label: "Xbox", consequence: "Test Xbox controllers" }, { label: "Both", consequence: "Test both families" }] }] };
    } }).analyze(f.project.id, f.project.revision, poolOptions);
    assert.equal(done.status, "failed");
    assert.equal(calls, 3);
    assert.match(done.diagnostic!, /Final proposal failed citation validation/);
    assert.match(done.diagnostic!, /not detailed in this request/);
    assert.ok(done.diagnostic!.includes(hybrid));
    assert.equal(done.retrievalWork!.attempts, 3);
    assert.equal(done.retrievalWork!.epicStages!.citationCorrections![0]!.response.questions[0]!.evidenceIDs![1], hybrid);
    assert.equal(done.retrievalWork!.epicStages!.receipts.length, 0);
    assert.equal(f.store.get(f.project.id).questions.length, 2);
  } finally { f.cleanup(); }
});

for (const [label, recordIDs] of [
  ["already-detailed", ["target"]],
  ["duplicate", ["zz-comparison", "zz-comparison"]],
  ["eight-repeated", Array<string>(8).fill("zz-comparison")],
] as const)
test(`redundant ${label} reads reach final analysis with one charged load and full verification`, async () => {
  const f = fixture(false, 0, 30, true, true);
  try {
    assert.equal(candidateLoadSchema.safeParse({ retrieveEvidence: { format: 1, recordIDs: Array<string>(9).fill("target"),
      reason: "Do not normalize before enforcing the raw request bound" } }).success, false);
    let proposalCalls = 0, checks = 0;
    const checked = new Set<string>();
    const done = await new DiscoveryService(f.store, { async analyze(_p, { context }) {
      const data = expandedEvidence(context.data), stage = data.stagedGuardrailReview as { phase: string; batch: number };
      if (stage.phase === "validate") {
        checks++; context.manifest.includedIDs.forEach(id => checked.add(id));
        return { guardrailVerdict: { keepQuestions: [0], keepRequirements: [] } };
      }
      if (stage.batch !== 1) return empty();
      proposalCalls++;
      if (proposalCalls === 1) return { retrieveEvidence: { format: 1, recordIDs: [...recordIDs], reason: "Read the same exact comparison and its support" } };
      assert.equal(proposalCalls, 2);
      const admission = data.candidateLoadAdmission as { redundantRequest: { duplicateIDs: string[]; alreadyDetailedRecordIDs: string[] } };
      assert.deepEqual(admission.redundantRequest.duplicateIDs, recordIDs.length > 1 ? ["zz-comparison"] : []);
      assert.deepEqual(admission.redundantRequest.alreadyDetailedRecordIDs, label === "already-detailed" ? ["target"] : []);
      assert.equal(new Set(loadAdmission(data).loadedIDs).size, loadAdmission(data).loadedIDs.length);
      assert.equal(context.epicCandidatePool!.attempts, 1);
      assert.deepEqual(poolProtocol(discoveryPrompt(f.project, context)).allowedResponses, ["analysis", "reviewBlocked"]);
      const response = poolDraft(1); response.questions[0]!.evidenceIDs = ["target"];
      return response;
    } }).analyze(f.project.id, f.project.revision, poolOptions);
    assert.equal(done.status, "completed", done.diagnostic);
    assert.equal(proposalCalls, 2);
    assert.equal(done.result!.questions.length, 1);
    const work = done.retrievalWork!.epicStages!;
    assert.equal(work.candidateAccess!.length, 1);
    assert.equal(work.receipts[0]!.attempts, 2);
    assert.deepEqual(work.candidateAccess![0]!.request, { retrieveEvidence: { format: 1, recordIDs: [...recordIDs],
      reason: "Read the same exact comparison and its support" } }, "Keep the exact paid request, including repetitions");
    assert.equal(checks, work.verification!.groups.length);
    assert.deepEqual(checked, new Set([...done.context!.includedIDs, ...done.context!.omittedIDs]));
    assert.deepEqual(validateEpicStages(f.project, done.context!.epicReview!, work), done.result);
    const old = structuredClone(work); old.candidateAccess![0]!.loadPolicy = "scoped-admission-v4";
    assert.throws(() => validateEpicStages(f.project, done.context!.epicReview!, old), /distinct/,
      "Old policy replay must not silently acquire idempotent semantics");
  } finally { f.cleanup(); }
});

test("reaffirming a detailed requirement can load its previously unread supporting question and answer", () => {
  const f = fixture(false, 0, 30, true, true);
  try {
    const base = planEpicReview(f.project, [], "orders", [], undefined, { targetFirst: true }).task!.batches![0]!;
    assert.ok(!base.manifest.includedIDs.includes("zz-audit-answer"));
    assert.ok(!base.manifest.includedIDs.includes("zz-audit-question"));
    const partial = structuredClone(base), data = expandedEvidence(partial.data);
    (data.requirements as Project["requirements"]).push(f.project.requirements.find(r => r.id === "zz-comparison")!);
    partial.data = data;
    partial.manifest.includedIDs.push("zz-comparison");
    partial.manifest.omittedIDs = partial.manifest.omittedIDs.filter(id => id !== "zz-comparison");
    partial.manifest.characters = JSON.stringify(data).length;
    const work: EpicStages = { format: 1, planKey: epicBatchKey([partial]), batches: 1, phase: "discover", nextBatch: 0,
      contextPolicy: "staged-dense-records-v5", discoveryPolicy: "candidate-pool-v3", candidates: emptyEpicDraft(), receipts: [] };
    recordCandidateAccess(f.project, work, partial, partial, 1, { retrieveEvidence: { format: 1,
      recordIDs: ["zz-comparison"], reason: "The body is detailed but its original supporting decision is not" } });
    const after = linkedEvidenceStageBase(f.project, work, partial, 0, work.candidates);
    for (const id of ["zz-comparison", "zz-audit-answer", "zz-audit-question"]) assert.ok(after.manifest.includedIDs.includes(id));
    assert.deepEqual((expandedEvidence(after.data).candidateLoadAdmission as { redundantRequest: { alreadyDetailedRecordIDs: string[] } })
      .redundantRequest.alreadyDetailedRecordIDs, ["zz-comparison"]);
    assert.deepEqual(loadAdmission(expandedEvidence(after.data)).loadedIDs, ["zz-comparison"]);
    assert.ok(reservedStageCharacters(after) <= 96000);
  } finally { f.cleanup(); }
});

test("oversized comparison load reaches one final analysis without a packing failure or new allowance", async () => {
  const f = fixture(true, 0, 30, true, true);
  try {
    let calls = 0;
    const requested = Array.from({ length: 8 }, (_, i) => `m-note-0${i}`);
    const done = await new DiscoveryService(f.store, { async analyze(_p, { context }) {
      calls++;
      if (calls === 1) return { retrieveEvidence: { format: 1, recordIDs: requested, reason: "Compare complete original units" } };
      assert.equal(calls, 2);
      const admission = loadAdmission(expandedEvidence(context.data));
      assert.deepEqual(admission.requestedIDs, requested);
      assert.ok(admission.unreadIDs.length > 0);
      assert.ok(reservedStageCharacters(context) <= 96000);
      assert.deepEqual(poolProtocol(discoveryPrompt(f.project, context)).allowedResponses, ["analysis", "reviewBlocked"]);
      return { reviewBlocked: { reason: `Specific comparison ${admission.unreadIDs[0]} remains indispensable and unread.` } };
    } }).analyze(f.project.id, f.project.revision, poolOptions);
    assert.equal(done.status, "completed", done.diagnostic);
    assert.equal(calls, 2);
    assert.equal(done.retrievalWork!.attempts, 2);
    assert.equal(done.retrievalWork!.epicStages!.candidateAccess!.length, 1);
    assert.equal(done.retrievalWork!.epicStages!.candidateAccess![0]!.loadPolicy, "unavailable-scoped-v6");
    assert.equal(done.retrievalWork!.epicStages!.receipts.length, 0);
    assert.equal(f.store.get(f.project.id).questions.length, 2);
  } finally { f.cleanup(); }
});

test("a question after partial load admission still requires every mandatory evidence check", async () => {
  const f = fixture(true, 0, 30, true, true);
  try {
    let navigation = 0, final = 0, checks = 0;
    const checked = new Set<string>();
    const done = await new DiscoveryService(f.store, { async analyze(_p, { context }) {
      const data = expandedEvidence(context.data), stage = data.stagedGuardrailReview as { phase: string; batch: number };
      if (stage.phase === "validate") {
        checks++; context.manifest.includedIDs.forEach(id => checked.add(id));
        return { guardrailVerdict: { keepQuestions: [0], keepRequirements: [] } };
      }
      if (stage.batch !== 1) return empty();
      if (!navigation++) return { retrieveEvidence: { format: 1,
        recordIDs: Array.from({ length: 8 }, (_, i) => `m-note-0${i}`), reason: "Compare original constraints" } };
      final++;
      const admission = loadAdmission(data);
      assert.ok(admission.loadedIDs.length && admission.unreadIDs.length);
      const draft = poolDraft(1); draft.questions[0]!.evidenceIDs = ["target", admission.loadedIDs[0]!];
      return draft;
    } }).analyze(f.project.id, f.project.revision, poolOptions);
    assert.equal(done.status, "completed", done.diagnostic);
    assert.equal(final, 1);
    const work = done.retrievalWork!.epicStages!;
    assert.equal(work.candidateAccess!.length, 1);
    assert.equal(work.receipts[0]!.attempts, 2);
    assert.equal(done.result!.questions.length, 1);
    assert.equal(checks, work.verification!.groups.length);
    const union = new Set([...done.context!.includedIDs, ...done.context!.omittedIDs]);
    assert.deepEqual(checked, union);
    assert.deepEqual(validateEpicStages(f.project, done.context!.epicReview!, work), done.result);
  } finally { f.cleanup(); }
});

test("an explicit old candidate-blocker continuation loads exact named comparisons without repeating or relabelling paid work", async () => {
  const f = fixture(false, 0, 30, true, true);
  try {
    const old = await new DiscoveryService(f.store, { async analyze() {
      return { reviewBlocked: { reason: "Requirement zz-comparison is not shown. The original question and answer are needed for this audit comparison." } };
    } }).analyze(f.project.id, f.project.revision, { ...poolOptions, candidatePool: false });
    const saved = structuredClone(old);
    assert.equal(old.retrievalWork!.epicStages!.discoveryPolicy, "candidate-frontiers-v2");
    assert.equal(old.retrievalWork!.attempts, 1);
    const oldCache: EpicPlanningCheckpoint = { format: 1, planningPolicy: "staged-dense-records-v5",
      tasks: [{ review: old.context!.epicReview!, state: "blocked", reason: old.epicReviewReport!.blockers[0]!.reason,
        blocker: { kind: "saved-blocker" } }],
      decisions: { newPackage: 0, noCompatibleSavedPackage: 0, compatibleSavedPackage: 1 } };
    assert.equal(reusablePlanningCheckpoint(oldCache), false, "Old CPU skip receipts must not hide newly supported comparison recovery");
    const key = hash(["orders", ["orders"], "workflow", ["target"]]);
    const planned = planEpicReview(f.project, [old], "orders", [], r => f.store.get(f.project.id, r),
      { targetFirst: true, firstPending: true, resolved: new Map([[key, oldCache]]) });
    assert.equal(planned.task!.recoverLinkedEvidence, true);
    assert.equal(planned.task!.prior!.id, old.id);
    assert.equal(reusablePlanningCheckpoint({ ...oldCache, comparisonRecovery: 1 }), false, "Older CPU receipts must not hide connected-window continuation");
    assert.equal(reusablePlanningCheckpoint({ ...oldCache, comparisonRecovery: 2 }), true, "Newly examined blockers can still cache local work");
    const contexts = planEpicReview(f.project, [], "orders", [], undefined, { targetFirst: true }).task!.batches!;
    assert.equal(planLinkedEvidenceRecovery(f.project, old.context!.epicReview!, old.retrievalWork!.epicStages!, 3,
      old.epicReviewReport!.blockers[0]!.reason, contexts), undefined, "No recovery of an exhausted stage");
    let proposals = 0, checks = 0;
    const done = await new DiscoveryService(f.store, { async analyze(p, { context }) {
      const data = expandedEvidence(context.data), stage = data.stagedGuardrailReview as { phase: string; batch: number };
      if (stage.phase === "validate") { checks++; return { guardrailVerdict: { keepQuestions: [0, 1, 2], keepRequirements: [] } }; }
      if (stage.batch > 1) return empty();
      proposals++;
      assert.equal(context.epicCandidatePool!.navigation, false);
      assert.equal(context.epicCandidatePool!.attempts, 1, "Original blocked attempt is still charged");
      assert.ok(context.manifest.includedIDs.includes("zz-comparison"));
      assert.ok(context.manifest.includedIDs.includes("zz-audit-question"));
      assert.match(discoveryPrompt(p, context), /No further search or loading is authorized/);
      return poolDraft(3);
    } }).analyze(f.project.id, f.project.revision, poolOptions);
    assert.equal(done.status, "completed", done.diagnostic);
    assert.equal(proposals, 1);
    const work = done.retrievalWork!.epicStages!;
    assert.equal(work.discoveryPolicy, "candidate-frontiers-v2", "Never relabel the old paid policy");
    assert.equal(work.planKey, old.retrievalWork!.epicStages!.planKey);
    assert.equal(work.receipts[0]!.attempts, 2, "Local comparison loading is not another model call");
    assert.equal(work.linkedEvidence![0]!.kind, "candidate-comparisons-v3");
    assert.equal(checks, work.verification!.groups.length);
    assert.deepEqual(validateEpicStages(f.project, done.context!.epicReview!, work), done.result);
    assert.deepEqual(f.store.getJob(old.id), saved);
    const wire = renderWorkspace(f.project, undefined, continuationState(f.project, f.store.jobs(f.project.id), [], r => f.store.get(f.project.id, r)));
    assert.equal(JSON.parse(wire["state.json"]!).formatVersion, 73);
    assert.deepEqual(decodePortable(wire, f.project.model).continuation.jobs.find(j => j.id === done.id)!.retrievalWork, done.retrievalWork);
  } finally { f.cleanup(); }
});

for (const navigation of ["search", "redundant-load"] as const)
for (const stop of ["cancelled", "stale"] as const) test(`candidate comparison ${stop} ${navigation} retains paid navigation without publishing drafts`, async () => {
  const f = fixture(false, 0, 30, true, true), controller = new AbortController();
  try {
    let calls = 0;
    const done = await new DiscoveryService(f.store, { async analyze() {
      calls++;
      if (stop === "stale") f.store.note(f.project.id, f.project.revision, "A newer human decision", "project");
      return navigation === "search" ? { searchEvidence: { format: 1, query: "audit", limit: 8 } }
        : { retrieveEvidence: { format: 1, recordIDs: ["target", "target"], reason: "Reaffirm the target and exact support" } };
    } }).analyze(f.project.id, f.project.revision, { ...poolOptions, signal: controller.signal,
      onProgress(message) { if (stop === "cancelled" && message.includes("Saved candidate comparison")) controller.abort(); } });
    assert.equal(done.status, stop, done.diagnostic);
    assert.equal(calls, 1);
    assert.equal(done.retrievalWork!.attempts, 1);
    assert.equal(done.retrievalWork!.epicStages!.candidateAccess!.length, 1);
    assert.equal(done.retrievalWork!.epicStages!.receipts.length, 0);
    assert.equal(f.store.get(f.project.id).questions.length, 2);
    if (stop === "stale") assert.equal(f.store.get(f.project.id).sources.at(-1)!.text, "A newer human decision");
  } finally { f.cleanup(); }
});

for (const history of ["repeat-load", "no-navigation"] as const)
test(`explicit continuation advertises only final analysis after ${history} used two paid attempts`, async () => {
  const f = fixture(false, 0, 30, true, true);
  try {
    let calls = 0;
    const failed = await new DiscoveryService(f.store, { async analyze(p, { context }) {
      calls++;
      const turn = poolProtocol(discoveryPrompt(p, context));
      if (history === "repeat-load" && calls === 1)
        return { retrieveEvidence: { format: 1, recordIDs: ["zz-comparison"], reason: "Read the original comparison" } };
      if (history === "repeat-load") assert.deepEqual(turn.allowedResponses, ["analysis", "reviewBlocked"]);
      return { retrieveEvidence: { format: history === "repeat-load" ? 1 : 2, recordIDs: history === "repeat-load"
        ? ["m-note-29"] : ["not-in-this-task"], reason: "Deliberately invalid fixture request" } };
    } }).analyze(f.project.id, f.project.revision, poolOptions);
    assert.equal(failed.status, "failed", failed.diagnostic);
    assert.equal(calls, history === "repeat-load" ? 2 : 1, "No hidden correction request is made");
    let prior = failed;
    if (history === "no-navigation") {
      prior = await new DiscoveryService(f.store, { async analyze(p, { context }) {
        calls++;
        const turn = poolProtocol(discoveryPrompt(p, context));
        assert.equal(turn.attemptsSpent, 1);
        assert.deepEqual(turn.allowedResponses, ["analysis", "reviewBlocked", "retrieveEvidence"]);
        return { retrieveEvidence: { format: 2, recordIDs: ["not-in-this-task"], reason: "Invalid protocol again without a saved load" } };
      } }).analyze(f.project.id, f.project.revision, poolOptions);
      assert.equal(prior.status, "failed", prior.diagnostic);
    }
    assert.equal(prior.retrievalWork!.attempts, 2);
    const saved = structuredClone(prior);
    // Reopen before the explicit continuation; transient flags are not persisted.
    f.store.close(); f.store = new ProjectStore(f.path);
    let resumed = 0;
    const done = await new DiscoveryService(f.store, { async analyze(p, { context }) {
      const stage = expandedEvidence(context.data).stagedGuardrailReview as { phase: string; batch: number };
      if (stage.phase === "validate") return { guardrailVerdict: { keepQuestions: [0], keepRequirements: [] } };
      const turn = poolProtocol(discoveryPrompt(p, context));
      if (stage.batch !== 1) return empty();
      resumed++;
      assert.equal(turn.attemptsSpent, 2);
      assert.equal(turn.attemptsRemaining, 1);
      assert.equal(turn.exactLoadCompleted, history === "repeat-load");
      assert.deepEqual(turn.allowedResponses, ["analysis", "reviewBlocked"],
        "The final attempt cannot load even when no earlier load was accepted");
      return { ...poolDraft(1), questions: poolDraft(1).questions.map(q => ({ ...q, evidenceIDs: history === "repeat-load" ? q.evidenceIDs : ["target"] })) };
    } }).analyze(f.project.id, f.project.revision, poolOptions);
    assert.equal(done.status, "completed", done.diagnostic);
    assert.equal(resumed, 1);
    assert.equal(done.retrievalWork!.epicStages!.receipts[0]!.attempts, 3, "Original spent attempts remain charged");
    assert.deepEqual(f.store.getJob(prior.id), saved);
    assert.deepEqual(validateEpicStages(f.project, done.context!.epicReview!, done.retrievalWork!.epicStages!), done.result);
  } finally { f.store.close(); rmSync(f.directory, { recursive: true, force: true }); }
});

test("candidate navigation cannot spend a third load/search or refund attempts on another explicit run", async () => {
  const f = fixture(false, 0, 30, true, true);
  try {
    let calls = 0;
    const done = await new DiscoveryService(f.store, { async analyze(p, { context }) {
      calls++;
      const turn = poolProtocol(discoveryPrompt(p, context));
      assert.deepEqual(turn.allowedResponses, calls === 1 ? ["analysis", "reviewBlocked", "searchEvidence", "retrieveEvidence"]
        : calls === 2 ? ["analysis", "reviewBlocked", "retrieveEvidence"] : ["analysis", "reviewBlocked"]);
      return calls === 1 ? { searchEvidence: { format: 1, query: "audit", limit: 8 } }
        : { retrieveEvidence: { format: 1, recordIDs: ["zz-comparison"], reason: "Read the original audit decision" } };
    } }).analyze(f.project.id, f.project.revision, poolOptions);
    assert.equal(done.status, "failed", done.diagnostic);
    assert.equal(calls, 3);
    assert.equal(done.retrievalWork!.attempts, 3);
    assert.equal(done.retrievalWork!.epicStages!.candidateAccess!.length, 2);
    assert.equal(f.store.get(f.project.id).questions.length, 2);
    let repeats = 0;
    await new DiscoveryService(f.store, { async analyze() { repeats++; return empty(); } })
      .analyze(f.project.id, f.project.revision, poolOptions);
    assert.equal(repeats, 0);
    assert.deepEqual(f.store.getJob(done.id), done);
  } finally { f.cleanup(); }
});

for (const invalid of ["cursor", "repeated-search", "after-rejected-citation"] as const)
test(`candidate navigation rejects ${invalid} without resetting the charged request`, async () => {
  const f = fixture(false, 0, 30, true, true);
  try {
    let calls = 0;
    const done = await new DiscoveryService(f.store, { async analyze(p, { context }) {
      calls++;
      const turn = poolProtocol(discoveryPrompt(p, context));
      if (calls === 2) assert.deepEqual(turn.allowedResponses,
        invalid === "after-rejected-citation" ? ["analysis", "reviewBlocked"] : ["analysis", "reviewBlocked", "retrieveEvidence"]);
      if (invalid === "after-rejected-citation" && calls === 1) return poolDraft(1);
      return { searchEvidence: { format: 1, query: "audit", limit: 8,
        ...(invalid === "cursor" ? { cursor: "not-an-authorized-page" } : {}) } };
    } }).analyze(f.project.id, f.project.revision, poolOptions);
    assert.equal(done.status, "failed");
    assert.equal(calls, invalid === "cursor" ? 1 : 2);
    assert.equal(done.retrievalWork!.attempts, calls);
    assert.equal(done.retrievalWork!.epicStages!.candidateAccess?.length ?? 0, invalid === "repeated-search" ? 1 : 0);
    if (invalid === "after-rejected-citation") assert.equal(done.retrievalWork!.epicStages!.citationCorrections!.length, 1);
    assert.equal(f.store.get(f.project.id).questions.length, 2);
  } finally { f.cleanup(); }
});

test("a live checkpoint cannot discard or replace paid candidate navigation", async () => {
  const f = fixture(false, 0, 30, true, true);
  let protectedCheckpoint = false;
  try {
    await new DiscoveryService(f.store, { async analyze() {
      return { searchEvidence: { format: 1, query: "audit", limit: 8 } };
    } }, { stagedLimits: { requests: 1, durationMs: 900000 } }).analyze(f.project.id, f.project.revision, {
      ...poolOptions, onProgress(message) {
        if (!message.includes("Saved candidate comparison")) return;
        const job = f.store.jobs(f.project.id).at(-1)!;
        for (const replace of [false, true]) {
          const changed = structuredClone(job.retrievalWork!);
          if (replace) changed.epicStages!.candidateAccess![0]!.searchResult!.records[0]!.label = "Changed search";
          else delete changed.epicStages!.candidateAccess;
          assert.throws(() => f.store.checkpointRetrieval(job.id, changed, job.context!), /cannot replace or discard paid navigation/);
          assert.deepEqual(f.store.getJob(job.id), job);
        }
        for (const field of ["proposalWindowPolicy", "checkPolicy"] as const) {
          const changed = structuredClone(job.retrievalWork!);
          delete changed.epicStages![field];
          assert.throws(() => f.store.checkpointRetrieval(job.id, changed, job.context!), /original proposal policy/);
          assert.deepEqual(f.store.getJob(job.id), job);
        }
        protectedCheckpoint = true;
      },
    });
    assert.equal(protectedCheckpoint, true);
  } finally { f.cleanup(); }
});

test("new dense schedules co-locate exact question/options/answer units without changing the mandatory evidence union", () => {
  const f = fixture();
  try {
    const legacy = legacyBlocked(f), fresh = planEpicReview(f.project, [], "orders").task!;
    assert.equal(fresh.review.recordGrouping, "pending-question-units-v3");
    assert.deepEqual(new Set(fresh.batches!.flatMap(context => context.manifest.includedIDs)), new Set(legacy.contexts.flatMap(context => context.manifest.includedIDs)));
    for (const context of fresh.batches!) {
      assert.ok(context.manifest.characters <= 96000);
      if (context.manifest.includedIDs.includes(f.answer.id) || context.manifest.includedIDs.includes(f.question.id)) {
        const data = expandedEvidence(context.data);
        assert.deepEqual((data.questions as Project["questions"]).find(q => q.id === f.question.id), f.question);
        assert.deepEqual((data.sources as Project["sources"]).find(source => source.id === f.answer.id), f.answer);
      }
    }
    const existing = planEpicReview(f.project, [legacy.blocked], "orders").task!;
    assert.equal(existing.review.recordGrouping, undefined); assert.deepEqual(existing.review, legacy.review);
    assert.equal(existing.recoverLinkedEvidence, true);
  } finally { f.cleanup(); }
});

test("fresh supported discovery pins linked decisions across requested frontiers, then checks every mandatory original", async () => {
  const f = fixture(false, 0, 30, true); let requests = 0, screens = 0;
  const checked = new Set<string>();
  try {
    const legacy = planEpicReview(f.project, [], "orders", [], undefined,
      { targetFirst: true, freshRecordGrouping: "target-decision-units-v4" }).task!;
    assert.ok(!legacy.batches![0]!.manifest.includedIDs.includes(f.question.id), "Old first packet lacks the indispensable decision");
    const fresh = planEpicReview(f.project, [], "orders", [], undefined, { targetFirst: true }).task!;
    assert.equal(fresh.review.recordGrouping, "decision-support-units-v5");
    const union = new Set(legacy.batches!.flatMap(c => c.manifest.includedIDs));
    assert.deepEqual(new Set(fresh.batches!.flatMap(c => c.manifest.includedIDs)), union);
    for (const context of fresh.batches!) {
      assert.ok(context.manifest.includedIDs.includes(f.question.id));
      assert.ok(context.manifest.includedIDs.includes(f.answer.id));
      assert.ok(context.manifest.characters <= 96000);
    }
    const done = await new DiscoveryService(f.store, { async analyze(_p, { context }) {
      requests++;
      const data = expandedEvidence(context.data);
      assert.deepEqual((data.questions as Project["questions"]).find(q => q.id === f.question.id), f.question);
      assert.deepEqual((data.sources as Project["sources"]).find(s => s.id === f.answer.id), f.answer);
      assert.equal(f.store.get(f.project.id).questions.length, 1, "Original only until all checks finish");
      const stage = data.stagedGuardrailReview as { phase: string; batches: number };
      if (stage.phase === "discover") {
        screens++; assert.equal(stage.batches, 3);
        return { ...empty(), questions: [{ epicID: "orders", text: "What happens if the upgrade explanation cannot be displayed?",
          whyItMatters: "Decide observable failure behavior", evidenceIDs: ["target", f.question.id, f.answer.id],
          options: [{ label: "Wait", consequence: "Do not apply" }, { label: "Continue", consequence: "Apply with a warning" }] }] };
      }
      context.manifest.includedIDs.forEach(id => checked.add(id));
      return { guardrailVerdict: { keepQuestions: [0], keepRequirements: [] } };
    } }).analyze(f.project.id, f.project.revision,
      { gapMode: "epic", focusEpicID: "orders", candidateFirst: true, candidateFrontiers: true, research: false });
    assert.equal(done.status, "completed", done.diagnostic);
    const work = done.retrievalWork!.epicStages!;
    assert.equal(screens, 3); assert.equal(work.discoveryPolicy, "candidate-frontiers-v2");
    assert.equal(done.epicReviewReport!.stagedProgress!.readBatches, 3);
    assert.equal(requests, 3 + work.verification!.groups.length);
    assert.deepEqual(checked, union);
    assert.deepEqual(validateEpicStages(f.project, done.context!.epicReview!, work), done.result);
    assert.equal(f.store.get(f.project.id).questions.length, 2);
    console.log(JSON.stringify({ fixtureOnly: true, supportedDiscoveryRequests: requests,
      proposalPasses: screens, previousProposalPasses: Math.min(3, legacy.batches!.length),
      mandatoryChecks: work.verification!.groups.length, mandatoryOriginals: union.size }));
  } finally { f.cleanup(); }
});

for (const survives of [false, true]) test(`supported multi-frontier discovery does not mistake early empty screens for no questions (later candidate: ${survives})`, async () => {
  const f = fixture(false, 0, 30, true);
  try {
    const union = new Set(planEpicReview(f.project, [], "orders", [], undefined, { targetFirst: true }).task!.batches!.flatMap(c => c.manifest.includedIDs));
    let screens = 0, checks = 0;
    const checked = new Set<string>();
    const done = await new DiscoveryService(f.store, { async analyze(_p, { context }) {
      const stage = expandedEvidence(context.data).stagedGuardrailReview as { phase: string; batch: number; batches: number };
      if (stage.phase === "discover") {
        screens++;
        assert.equal(stage.batches, 3);
        if (!survives || stage.batch < stage.batches) return empty();
        return { ...empty(), questions: [{ epicID: "orders", text: "What if an upgrade cannot complete after its explanation?",
          whyItMatters: "Choose a recovery outcome", evidenceIDs: ["target"],
          options: [{ label: "Wait", consequence: "Keep the current version" }, { label: "Retry", consequence: "Try the upgrade again" }] }] };
      }
      checks++; context.manifest.includedIDs.forEach(id => checked.add(id));
      return { guardrailVerdict: { keepQuestions: [0], keepRequirements: [] } };
    } }).analyze(f.project.id, f.project.revision,
      { gapMode: "epic", focusEpicID: "orders", candidateFirst: true, candidateFrontiers: true, research: false });
    assert.equal(done.status, "completed", done.diagnostic);
    assert.equal(screens, 3);
    const work = done.retrievalWork!.epicStages!;
    assert.equal(work.discoveryPolicy, "candidate-frontiers-v2");
    assert.equal(done.epicReviewReport!.stagedProgress!.readBatches, 3);
    assert.equal(work.receipts.filter(r => r.phase === "discover").length, 3);
    assert.equal(f.store.get(f.project.id).questions.length, survives ? 2 : 1);
    if (survives) {
      assert.equal(checks, work.verification!.groups.length);
      assert.deepEqual(checked, union);
      assert.deepEqual(validateEpicStages(f.project, done.context!.epicReview!, work), done.result);
    } else {
      assert.equal(checks, 0);
      assert.equal(work.emptyCompletion, "no-surviving-proposals");
      assert.equal(done.result, undefined);
      assert.equal(done.epicReviewReport!.reviewed, 0);
    }
  } finally { f.cleanup(); }
});

for (const failure of ["malformed", "cancelled", "stale"] as const) test(`supported discovery retains paid work after ${failure} and publishes no partial draft`, async () => {
  const f = fixture(false, 0, 12, true), stop = new AbortController(); let calls = 0;
  try {
    const done = await new DiscoveryService(f.store, { async analyze(_p, { context }) {
      calls++;
      const stage = expandedEvidence(context.data).stagedGuardrailReview as { phase: string };
      if (stage.phase === "discover") return calls === 1 ? { ...empty(), questions: [{ epicID: "orders", text: "What should happen on an upgrade failure?",
        whyItMatters: "Failure policy", evidenceIDs: ["target"],
        options: [{ label: "Wait", consequence: "Keep state" }, { label: "Retry", consequence: "Try again" }] }] } : empty();
      if (failure === "cancelled") stop.abort();
      if (failure === "stale") f.store.note(f.project.id, f.project.revision, "A newer human decision", "project");
      return failure === "malformed" ? { unexpected: true } : { guardrailVerdict: { keepQuestions: [0], keepRequirements: [] } };
    } }).analyze(f.project.id, f.project.revision,
      { gapMode: "epic", focusEpicID: "orders", candidateFirst: true, candidateFrontiers: true, research: false, signal: stop.signal });
    assert.equal(done.status, failure === "malformed" ? "failed" : failure, done.diagnostic);
    assert.equal(calls, done.retrievalWork!.epicStages!.receipts.filter(r => r.phase === "discover").length + 1);
    assert.equal(done.retrievalWork!.epicStages!.receipts[0]!.attempts, 1);
    assert.equal(f.store.get(f.project.id).questions.length, 1, "No new question before full verification");
    assert.ok(done.retrievalWork!.attempts + done.retrievalWork!.epicStages!.receipts.reduce((sum, r) => sum + r.attempts, 0) >= 2);
  } finally { f.cleanup(); }
});

test("105 to 106 rolls back and retries without rewriting paid v1 screens or starting multi-frontier work", async () => {
  const f = fixture(false, 0, 30, true);
  let store = f.store;
  try {
    const saved = await new DiscoveryService(store, { async analyze() { return empty(); } })
      .analyze(f.project.id, f.project.revision,
        { gapMode: "epic", focusEpicID: "orders", candidateFirst: true, candidateFrontiers: false, research: false });
    assert.equal(saved.retrievalWork!.epicStages!.discoveryPolicy, "candidate-first-v1");
    assert.equal(saved.retrievalWork!.epicStages!.receipts.length, 1);
    store.close();
    let db = new Database(f.path);
    const payloads = () => db.prepare("SELECT id,payload FROM jobs ORDER BY id").all();
    const before = payloads();
    db.exec(`DELETE FROM migration_history WHERE version>=106; PRAGMA user_version=105;
      CREATE TRIGGER fail_frontier_upgrade BEFORE INSERT ON migration_history WHEN NEW.version=106
      BEGIN SELECT RAISE(ABORT,'fixture interrupted frontier upgrade'); END;`);
    db.close();
    assert.throws(() => new ProjectStore(f.path), /fixture interrupted frontier upgrade/);
    db = new Database(f.path);
    assert.equal(db.pragma("user_version", { simple: true }), 105);
    assert.deepEqual(payloads(), before);
    db.exec("DROP TRIGGER fail_frontier_upgrade"); db.close();
    for (let n = 0; n < 2; n++) {
      store = new ProjectStore(f.path);
      assert.deepEqual(store.getJob(saved.id), saved);
      assert.deepEqual(store.get(f.project.id), f.project);
      store.close();
    }
    db = new Database(f.path); assert.deepEqual(payloads(), before);
    db.pragma(`user_version=${databaseSchemaVersion + 1}`); db.close();
    assert.throws(() => new ProjectStore(f.path), /Unsupported project database version/);
    db = new Database(f.path); assert.deepEqual(payloads(), before); db.close();
  } finally { try { store.close(); } catch {} rmSync(f.directory, { recursive: true, force: true }); }
});

test("101 to 102 preserves original paid layouts, rejects future grouping transactionally, and portable 70 resumes checks only", async () => {
  const f = fixture(false, 0, 12, true), clone = new ProjectStore(":memory:");
  let store = f.store;
  try {
    const pause = await new DiscoveryService(store, { async analyze() {
      return { ...empty(), questions: [{ epicID: "orders", text: "Which upgrade failure behavior should be used?", whyItMatters: "Choose recovery",
        evidenceIDs: ["target"], options: [{ label: "Wait", consequence: "Keep state" }, { label: "Retry", consequence: "Try again" }] }] };
    } }, { stagedLimits: { requests: 1, durationMs: 900000 } }).analyze(f.project.id, f.project.revision,
      { gapMode: "epic", focusEpicID: "orders", candidateFirst: true, candidateFrontiers: false, research: false });
    assert.equal(pause.status, "interrupted", pause.diagnostic);
    assert.equal(pause.retrievalWork!.epicStages!.phase, "validate");
    store.close();
    const db = new Database(f.path);
    const saved = (db.prepare("SELECT payload FROM jobs WHERE id=?").get(pause.id) as { payload: string }).payload;
    const future = JSON.parse(saved); future.context.epicReview.recordGrouping = "future-linked-support";
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(future), pause.id);
    db.exec("DELETE FROM migration_history WHERE version>=102; PRAGMA user_version=101;"); db.close();
    assert.throws(() => new ProjectStore(f.path));
    const repair = new Database(f.path);
    assert.equal(repair.pragma("user_version", { simple: true }), 101);
    assert.equal((repair.prepare("SELECT payload FROM jobs WHERE id=?").get(pause.id) as { payload: string }).payload, JSON.stringify(future));
    repair.prepare("UPDATE jobs SET payload=? WHERE id=?").run(saved, pause.id); repair.close();
    for (let attempt = 0; attempt < 2; attempt++) {
      store = new ProjectStore(f.path);
      assert.deepEqual(store.getJob(pause.id), pause); store.close();
    }
    store = new ProjectStore(f.path);
    const wire = renderWorkspace(f.project, undefined, continuationState(f.project, store.jobs(f.project.id), [], r => store.get(f.project.id, r)));
    assert.equal(JSON.parse(wire["state.json"]!).formatVersion, 70);
    assert.deepEqual(decodePortable(wire, f.project.model).continuation.jobs.find(j => j.id === pause.id)!.retrievalWork, pause.retrievalWork);
    assert.throws(() => decodePortable({ ...wire, "state.json": JSON.stringify({ ...JSON.parse(wire["state.json"]!), formatVersion: 69 }) }, f.project.model), /format 70/);
    const folder = join(f.directory, "clone"); mkdirSync(folder); store.connectWorkspace(f.project.id, f.project.revision, folder);
    clone.openWorkspace(folder, f.project.model); let calls = 0;
    const done = await new DiscoveryService(clone, { async analyze(_p, { context }) {
      calls++; assert.equal((expandedEvidence(context.data).stagedGuardrailReview as { phase: string }).phase, "validate");
      return { guardrailVerdict: { keepQuestions: [0], keepRequirements: [] } };
    } }).analyze(f.project.id, f.project.revision,
      { gapMode: "epic", focusEpicID: "orders", candidateFirst: true, candidateFrontiers: true, research: false });
    assert.equal(done.status, "completed", done.diagnostic);
    assert.equal(calls, done.retrievalWork!.epicStages!.verification!.groups.length);
    assert.deepEqual(done.retrievalWork!.epicStages!.receipts[0], pause.retrievalWork!.epicStages!.receipts[0]);
    assert.deepEqual(store.getJob(pause.id), pause);
  } finally { store.close(); clone.close(); rmSync(f.directory, { recursive: true, force: true }); }
});

test("an older blocked candidate resumes with bounded linked originals, preserving its paid layout and attempts through portable adoption", async () => {
  const f = fixture(false, 0, 30, true), clone = new ProjectStore(":memory:");
  try {
    const task = planEpicReview(f.project, [], "orders", [], undefined,
      { targetFirst: true, freshRecordGrouping: "target-decision-units-v4" }).task!;
    const work: EpicStages = { format: 1, contextPolicy: "staged-dense-records-v5", planKey: epicBatchKey(task.batches!),
      batches: task.batches!.length, phase: "discover", nextBatch: 0, candidates: emptyEpicDraft(), receipts: [],
      discoveryPolicy: "candidate-frontiers-v2", proposalPolicy: "independent-frontier-v1",
      checkPolicy: "exact-epic-check-v1", completionPolicy: "empty-proposals-v1" };
    const job = f.store.beginJob(f.project.id, f.project.revision).job; f.store.claimJob(job.id, Date.now() + 60000);
    f.store.checkpointRetrieval(job.id, { format: 1, research: false, stages: [], attempts: 1, epicStages: work }, epicStageContext(task.batches![0]!, work).manifest);
    const blocked = f.store.finishEpicReviewBlocked(job.id, { format: 1, total: 1, reviewed: 0, pending: 0, waiting: 0,
      blocked: 1, modelCalls: 1, explanation: "Historical candidate missing its original decision",
      blockers: [{ packageID: task.review.packageID, epicID: "orders", reason: "The linked original question and answer are not displayed." }] });
    assert.equal(planLinkedEvidenceRecovery(f.project, task.review, work, 3, "Missing originals", task.batches!), undefined, "No renewed attempt ceiling");
    assert.ok(planLinkedEvidenceRecovery(f.project, task.review, work, 1, "Missing originals", task.batches!), "Original linked decision must fit the reached old packet");
    let calls = 0;
    const pause = await new DiscoveryService(f.store, { async analyze(_p, { context }) {
      calls++;
      const data = expandedEvidence(context.data);
      assert.deepEqual((data.questions as Project["questions"]).find(q => q.id === f.question.id), f.question);
      assert.deepEqual((data.sources as Project["sources"]).find(s => s.id === f.answer.id), f.answer);
      return { ...empty(), questions: [{ epicID: "orders", text: "What should happen if showing the explanation fails?",
        whyItMatters: "Failure behavior", evidenceIDs: ["target", f.question.id],
        options: [{ label: "Wait", consequence: "Keep state" }, { label: "Retry", consequence: "Try again" }] }] };
    } }, { stagedLimits: { requests: 1, durationMs: 900000 } }).analyze(f.project.id, f.project.revision,
      { gapMode: "epic", focusEpicID: "orders", candidateFirst: true, candidateFrontiers: true, research: false });
    assert.equal(pause.status, "interrupted", JSON.stringify({ diagnostic: pause.diagnostic, report: pause.epicReviewReport })); assert.equal(calls, 1);
    const retained = pause.retrievalWork!.epicStages!;
    assert.deepEqual(pause.context!.epicReview, task.review);
    assert.equal(retained.planKey, work.planKey); assert.equal(retained.discoveryPolicy, work.discoveryPolicy);
    assert.equal(retained.receipts[0]!.attempts, 2);
    assert.equal(retained.linkedEvidence![0]!.kind, "requirement-decisions-v2");
    assert.deepEqual(validateEpicStages(f.project, task.review, retained), retained.candidates);
    assert.deepEqual(f.store.getJob(blocked.id), blocked);
    const wire = renderWorkspace(f.project, undefined, continuationState(f.project, f.store.jobs(f.project.id), [], r => f.store.get(f.project.id, r)));
    assert.equal(JSON.parse(wire["state.json"]!).formatVersion, 72, "Newly recorded multi-frontier progress needs its reader fence");
    assert.ok(decodePortable(wire, f.project.model).continuation.jobs.some(j => j.id === pause.id));
    const folder = join(f.directory, "recovered-clone"); mkdirSync(folder); f.store.connectWorkspace(f.project.id, f.project.revision, folder);
    clone.openWorkspace(folder, f.project.model);
    const done = await new DiscoveryService(clone, { async analyze(_p, { context }) {
      const stage = expandedEvidence(context.data).stagedGuardrailReview as { phase: string; batch: number };
      if (stage.phase === "discover") { assert.ok(stage.batch > 1); return empty(); }
      return { guardrailVerdict: { keepQuestions: [0], keepRequirements: [] } };
    } }).analyze(f.project.id, f.project.revision,
      { gapMode: "epic", focusEpicID: "orders", candidateFirst: true, candidateFrontiers: true, research: false });
    assert.equal(done.status, "completed", done.diagnostic);
    assert.deepEqual(done.retrievalWork!.epicStages!.receipts[0], retained.receipts[0]);
    assert.deepEqual(validateEpicStages(f.project, task.review, done.retrievalWork!.epicStages!), done.result);
    assert.deepEqual(f.store.getJob(blocked.id), blocked);
  } finally { clone.close(); f.cleanup(); }
});

test("an oversized original decision cannot expand an old candidate packet or obtain new attempts", () => {
  const f = fixture(true, 0, 12, true);
  try {
    const task = planEpicReview(f.project, [], "orders", [], undefined,
      { targetFirst: true, freshRecordGrouping: "target-decision-units-v4" }).task!;
    assert.ok(!task.batches![0]!.manifest.includedIDs.includes(f.question.id));
    const work: EpicStages = { format: 1, contextPolicy: "staged-dense-records-v5", planKey: epicBatchKey(task.batches!),
      batches: task.batches!.length, phase: "discover", nextBatch: 0, candidates: emptyEpicDraft(), receipts: [],
      discoveryPolicy: "candidate-frontiers-v2", completionPolicy: "empty-proposals-v1" };
    const original = structuredClone(work);
    assert.equal(planLinkedEvidenceRecovery(f.project, task.review, work, 1, "Original answer needed", task.batches!), undefined);
    assert.deepEqual(work, original, "A rejected fit cannot replace the schedule, evidence or spend");
  } finally { f.cleanup(); }
});

test("candidate check recovery authenticates a paid prefix and frozen verification without repeating discovery or clearing unrelated blockers", async () => {
  const f = fixture(false, 0, 30, true);
  try {
    const task = planEpicReview(f.project, [], "orders", [], undefined,
      { targetFirst: true, freshRecordGrouping: "target-decision-units-v4" }).task!;
    const work: EpicStages = { format: 1, contextPolicy: "staged-dense-records-v5", planKey: epicBatchKey(task.batches!),
      batches: task.batches!.length, phase: "validate", nextBatch: 0, candidates: emptyEpicDraft(), receipts: [],
      discoveryPolicy: "candidate-frontiers-v2", proposalPolicy: "independent-frontier-v1",
      checkPolicy: "exact-epic-check-v1", completionPolicy: "empty-proposals-v1" };
    const frontiers = [...new Set([0, Math.floor((work.batches - 1) / 2), work.batches - 1])];
    for (const [batch, index] of frontiers.entries()) {
      const response = batch ? empty() : { ...empty(), questions: [{ epicID: "orders", text: "What happens if the explanation cannot be shown?",
        whyItMatters: "Choose a failure behavior", evidenceIDs: ["target"],
        options: [{ label: "Wait", consequence: "Keep state" }, { label: "Retry", consequence: "Try again" }] }] };
      const context = task.batches![index]!;
      work.candidates = mergeEpicDraft(f.project, context, work.candidates, response, batch);
      work.receipts.push({ phase: "discover", batch, evidenceKey: retrievalEvidenceBasis(context).key, attempts: 1, response });
    }
    work.verification = planEpicVerification(f.project, task.batches!, work.candidates, work.proposalPolicy, "candidate-first-verification-v3")!;
    const checks = epicVerificationContexts(f.project, task.batches!, work);
    const blockedIndex = checks.findIndex(c => !c.manifest.includedIDs.includes(f.question.id));
    assert.ok(blockedIndex >= 0);
    for (let batch = 0; batch < blockedIndex; batch++) work.receipts.push({ phase: "validate", batch,
      evidenceKey: retrievalEvidenceBasis(checks[batch]!).key, attempts: 1,
      response: { guardrailVerdict: { keepQuestions: [0], keepRequirements: [] } } });
    work.nextBatch = blockedIndex;
    validateEpicStages(f.project, task.review, work);
    assert.equal(planLinkedEvidenceRecovery(f.project, task.review, work, 1, "A technical server failure stopped processing", task.batches!), undefined);
    assert.equal(planLinkedEvidenceRecovery(f.project, task.review, work, 1, "Human product preference requires a decision", task.batches!), undefined);
    const job = f.store.beginJob(f.project.id, f.project.revision).job; f.store.claimJob(job.id, Date.now() + 60000);
    f.store.checkpointRetrieval(job.id, { format: 1, research: false, stages: [], attempts: 1, epicStages: work },
      epicStageContext(checks[blockedIndex]!, work).manifest);
    const blocked = f.store.finishEpicReviewBlocked(job.id, { format: 1, total: 1, reviewed: 0, pending: 0, waiting: 0,
      blocked: 1, modelCalls: 1, explanation: "Historical candidate check",
      blockers: [{ packageID: task.review.packageID, epicID: "orders", reason: "Original question and answer are missing from this comparison." }] });
    let calls = 0;
    const done = await new DiscoveryService(f.store, { async analyze(_p, { context }) {
      calls++;
      assert.equal((expandedEvidence(context.data).stagedGuardrailReview as { phase: string }).phase, "validate");
      if (calls === 1) assert.ok(context.manifest.includedIDs.includes(f.question.id));
      return { guardrailVerdict: { keepQuestions: [0], keepRequirements: [] } };
    } }).analyze(f.project.id, f.project.revision,
      { gapMode: "epic", focusEpicID: "orders", candidateFirst: true, candidateFrontiers: true, research: false });
    assert.equal(done.status, "completed", done.diagnostic);
    assert.equal(calls, checks.length - blockedIndex);
    const retained = done.retrievalWork!.epicStages!;
    assert.deepEqual(retained.receipts.slice(0, work.receipts.length), work.receipts);
    assert.equal(retained.receipts[work.receipts.length]!.attempts, 2);
    assert.deepEqual(retained.verification, work.verification);
    assert.deepEqual(validateEpicStages(f.project, task.review, retained), done.result);
    assert.deepEqual(f.store.getJob(blocked.id), blocked);
  } finally { f.cleanup(); }
});

const badCitation = () => ({ ...empty(), questions: [{ text: "An unsupported synthetic question?", whyItMatters: "Exercise citation rejection",
  evidenceIDs: ["unseen-record"], options: [{ label: "A", consequence: "A result" }, { label: "B", consequence: "B result" }] }] });

test("citation correction after a paid prefix survives storage normalization and final publication", async () => {
  const f = fixture(); let calls = 0;
  try {
    const result = await new DiscoveryService(f.store, { async analyze() {
      return ++calls === 2 ? badCitation() : empty();
    } }).analyze(f.project.id, f.project.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.ok(result.result, result.diagnostic);
    const work = result.retrievalWork!.epicStages!;
    assert.equal(work.citationCorrections![0]!.fromReceipt, 1);
    assert.equal(work.receipts[1]!.attempts, 2);
    assert.deepEqual(validateEpicStages(f.project, result.context!.epicReview!, work), work.candidates);
    assert.equal(calls, work.batches + 1);
  } finally { f.cleanup(); }
});

test("legacy mixed-order citation hashes retain fully checked failed work across reopen and clone with zero repeated requests", async () => {
  const f = fixture(false, 0, 30);
  const finish = f.store.finishJob.bind(f.store);
  let calls = 0, closed = false;
  try {
    f.store.finishJob = () => { throw new Error("Synthetic publication failure after all paid checks"); };
    const failed = await new DiscoveryService(f.store, { async analyze(_p, { context }) {
      calls++;
      const stage = (context.data as { stagedGuardrailReview: { phase: string; batch: number } }).stagedGuardrailReview;
      if (stage.phase === "validate") return { guardrailVerdict: { keepQuestions: [0], keepRequirements: [] } };
      if (stage.batch === 3 && !(context.data as { citationCorrection?: unknown }).citationCorrection) return badCitation();
      return stage.batch === 1 ? { ...badCitation(), questions: badCitation().questions.map(q => ({ ...q, evidenceIDs: [f.project.requirements[0]!.id] })) } : empty();
    } }).analyze(f.project.id, f.project.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(failed.status, "failed"); assert.match(failed.diagnostic!, /Synthetic publication failure/);
    const work = failed.retrievalWork!.epicStages!, correction = work.citationCorrections![0]!;
    assert.equal(work.phase, "complete"); assert.equal(correction.fromReceipt, 2);
    assert.equal(calls, work.batches * 2 + 1); assert.equal(work.receipts[2]!.attempts, 2);
    const legacy = structuredClone(failed);
    for (let split = 0; split <= correction.fromReceipt; split++) {
      const prefix = work.receipts.slice(0, correction.fromReceipt).map((r, index) => index < split
        ? { phase: r.phase, batch: r.batch, evidenceKey: r.evidenceKey, attempts: r.attempts, response: r.response }
        : { phase: r.phase, batch: r.batch, attempts: r.attempts, evidenceKey: r.evidenceKey, response: r.response });
      legacy.retrievalWork!.epicStages!.citationCorrections![0]!.prefixKey = hash(prefix);
      assert.deepEqual(validateEpicStages(f.project, failed.context!.epicReview!, legacy.retrievalWork!.epicStages!), work.candidates);
    }
    // Preserve a real legacy stored-prefix/dispatch-suffix hash without rewriting it.
    const prefix = work.receipts.slice(0, correction.fromReceipt).map((r, index) => index === 0
      ? { phase: r.phase, batch: r.batch, evidenceKey: r.evidenceKey, attempts: r.attempts, response: r.response }
      : { phase: r.phase, batch: r.batch, attempts: r.attempts, evidenceKey: r.evidenceKey, response: r.response });
    legacy.retrievalWork!.epicStages!.citationCorrections![0]!.prefixKey = hash(prefix);
    legacy.diagnostic = "Citation correction differs from its original evidence, paid prefix or frozen draft.";
    // Match the historical failure boundary: stages are complete, but final was
    // never recorded because schema-normalized replay rejected the old hash.
    delete legacy.retrievalWork!.final;
    const altered = structuredClone(legacy.retrievalWork!.epicStages!);
    altered.receipts[0]!.attempts = 2;
    assert.throws(() => validateEpicStages(f.project, failed.context!.epicReview!, altered), /Citation correction differs/);
    const db = new Database(f.path);
    try { db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(legacy), legacy.id); } finally { db.close(); }
    f.store.finishJob = finish;
    f.store.close(); closed = true;
    const reopened = new ProjectStore(f.path);
    try {
      assert.deepEqual(reopened.getJob(legacy.id), legacy);
      const folder = join(f.directory, "legacy-citation"); mkdirSync(folder);
      reopened.connectWorkspace(f.project.id, f.project.revision, folder);
      const copied = join(f.directory, "legacy-citation-clone"); cpSync(folder, copied, { recursive: true });
      const clone = new ProjectStore(":memory:");
      try {
        clone.openWorkspace(copied, f.project.model);
        const recovered = await new DiscoveryService(clone, { async analyze() { assert.fail("Checked legacy work must recover without inference"); } })
          .analyze(f.project.id, f.project.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
        assert.ok(recovered.result, recovered.diagnostic);
        assert.equal(recovered.retrievalWork!.epicStages!.citationCorrections![0]!.prefixKey, hash(prefix));
        assert.equal(recovered.retrievalWork!.epicStages!.receipts[2]!.attempts, 2);
        assert.equal(clone.get(f.project.id).questions.filter(q => q.status === "pending").length, 1);
      } finally { clone.close(); }
      const recovered = await new DiscoveryService(reopened, { async analyze() { assert.fail("Reopen cannot repeat the paid stages"); } })
        .analyze(f.project.id, f.project.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
      assert.ok(recovered.result, recovered.diagnostic);
      assert.deepEqual(reopened.getJob(legacy.id), legacy);
    } finally { reopened.close(); }
  } finally {
    // The original handle was closed before checking repeated startup.
    if (!closed) f.store.close();
    rmSync(f.directory, { recursive: true, force: true });
  }
});

test("staged citation correction preserves the rejected reply and charges the same step before any publication", async () => {
  const f = fixture(); let calls = 0;
  try {
    const result = await new DiscoveryService(f.store, { async analyze(_p, { context }) {
      calls++;
      assert.deepEqual(f.store.get(f.project.id), f.project, "Rejected drafts cannot publish");
      if (calls === 1) return badCitation();
      if (calls === 2) {
        assert.ok((context.data as { citationCorrection?: unknown }).citationCorrection);
        assert.ok(context.manifest.characters <= 96000);
        assert.doesNotMatch(JSON.stringify((context.data as { citationCorrection?: unknown }).citationCorrection), /unsupported synthetic question/);
      }
      return empty();
    } }).analyze(f.project.id, f.project.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.ok(result.result, result.diagnostic); assert.equal(result.retrievalWork!.epicStages!.citationCorrections!.length, 1);
    const work = result.retrievalWork!.epicStages!;
    assert.deepEqual(work.citationCorrections![0]!.response, badCitation());
    assert.equal(work.receipts[0]!.attempts, 2); assert.equal(calls, work.batches + 1);
    const corrupt = structuredClone(work); corrupt.citationCorrections![0]!.response = empty();
    assert.throws(() => validateEpicStages(f.project, result.context!.epicReview!, corrupt), /rejected response/);
    assert.deepEqual(f.store.get(f.project.id).questions, f.project.questions);
  } finally { f.cleanup(); }
});

test("citation-correction cancellation retains portable 45 compatibility and portable 49 continuation without repeating rejection history", async () => {
  const f = fixture();
  try {
    const task = planEpicReview(f.project, [], "orders", [], undefined, { freshRecordGrouping: "pending-question-units-v2" }).task!;
    const stages: EpicStages = { format: 1, contextPolicy: "staged-dense-records-v5", planKey: epicBatchKey(task.batches!),
      batches: task.batches!.length, phase: "discover", nextBatch: 0, candidates: emptyEpicDraft(), receipts: [],
      completionPolicy: "empty-proposals-v1", proposalPolicy: "independent-frontier-v1" };
    validateEpicStages(f.project, task.review, stages, task.batches!);
    const seed = f.store.beginJob(f.project.id, f.project.revision).job; f.store.claimJob(seed.id, Date.now() + 60000);
    f.store.checkpointRetrieval(seed.id, { format: 1, research: false, stages: [], attempts: 0, epicStages: stages }, task.context!.manifest);
    f.store.failJob(seed.id, "interrupted", "Retain a historical binary-prefix layout for the old portable-reader gates");
    const controller = new AbortController();
    const stopped = await new DiscoveryService(f.store, { async analyze() { return badCitation(); } })
      .analyze(f.project.id, f.project.revision, { gapMode: "epic", focusEpicID: "orders", research: false, signal: controller.signal,
        onProgress: message => { if (message.includes("Citation validation rejected")) controller.abort(); } });
    assert.equal(stopped.status, "cancelled"); assert.equal(stopped.retrievalWork!.attempts, 1);
    assert.equal(stopped.retrievalWork!.epicStages!.receipts.length, 0);
    assert.equal(stopped.retrievalWork!.epicStages!.citationCorrections!.length, 1);
    const files = renderWorkspace(f.project, emptyExecution(), continuationState(f.project, f.store.jobs(f.project.id), [], revision => f.store.get(f.project.id, revision)));
    assert.equal(JSON.parse(files["state.json"]!).formatVersion, 49);
    assert.throws(() => decodePortable({ ...files, "state.json": JSON.stringify({ ...JSON.parse(files["state.json"]!), formatVersion: 48 }) }, f.project.model), /format 49/);
    // Curated older wire shape: the pre-frontier reader has no proposal policy.
    // Keep the exact rejected response, correction hashes and charged attempt.
    const historical = JSON.parse(files["continuation.json"]!);
    for (const job of historical.jobs) if (job.retrievalWork?.epicStages) delete job.retrievalWork.epicStages.proposalPolicy;
    const legacy = { ...files, "continuation.json": JSON.stringify(historical),
      "state.json": JSON.stringify({ ...JSON.parse(files["state.json"]!), formatVersion: 45 }) };
    assert.equal(decodePortable(legacy, f.project.model).continuation.jobs.find(j => j.id === stopped.id)!.retrievalWork!.attempts, 1);
    assert.throws(() => decodePortable({ ...legacy, "state.json": JSON.stringify({ ...JSON.parse(legacy["state.json"]!), formatVersion: 44 }) }, f.project.model), /format 45/);
    assert.deepEqual(decodePortable(files, f.project.model).continuation.jobs.find(j => j.id === stopped.id)!.retrievalWork, stopped.retrievalWork);
    const folder = join(f.directory, "citation-original"), copied = join(f.directory, "citation-clone"); mkdirSync(folder);
    f.store.connectWorkspace(f.project.id, f.project.revision, folder); cpSync(folder, copied, { recursive: true });
    const clone = new ProjectStore(":memory:"); let calls = 0;
    try {
      const opened = clone.openWorkspace(copied, f.project.model);
      const finished = await new DiscoveryService(clone, { async analyze(_p, { context }) {
        if (!calls++) assert.ok((context.data as { citationCorrection?: unknown }).citationCorrection);
        return empty();
      } }).analyze(opened.id, opened.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
      assert.ok(finished.result, finished.diagnostic);
      assert.equal(finished.retrievalWork!.epicStages!.receipts[0]!.attempts, 2);
      assert.equal(calls, finished.retrievalWork!.epicStages!.batches);
    } finally { clone.close(); }
    assert.deepEqual(f.store.getJob(stopped.id), stopped);
  } finally { f.cleanup(); }
});

test("citation correction exhausts three attempts without relaxing evidence checks or obtaining another allowance", async () => {
  const f = fixture(); let calls = 0;
  try {
    const result = await new DiscoveryService(f.store, { async analyze() { calls++; return badCitation(); } })
      .analyze(f.project.id, f.project.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(calls, 3); assert.equal(result.result, undefined); assert.equal(result.retrievalWork!.attempts, 3);
    assert.equal(result.retrievalWork!.epicStages!.citationCorrections!.length, 3);
    const again = await new DiscoveryService(f.store, { async analyze() { assert.fail("An exhausted correction cannot retry"); } })
      .analyze(f.project.id, f.project.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.deepEqual(again.discoveryMetrics!.requests, []); assert.deepEqual(f.store.get(f.project.id), f.project);
  } finally { f.cleanup(); }
});

for (const diagnostic of ["Gap proposals require evidence in the current detailed working context; unseen navigation links cannot be cited or changed. No proposals applied.",
  "Question update targets must cite existing active requirements in the question's own feature."]) test(`an older failed proposal receives only a warning on explicit retry, preserving spend and an unavailable reply: ${diagnostic}`, async () => {
  const f = fixture();
  try {
    const controller = new AbortController();
    const stopped = await new DiscoveryService(f.store, { async analyze() { return badCitation(); } })
      .analyze(f.project.id, f.project.revision, { gapMode: "epic", focusEpicID: "orders", research: false, signal: controller.signal,
        onProgress: message => { if (message.includes("Citation validation rejected")) controller.abort(); } });
    const old = structuredClone(stopped); delete old.retrievalWork!.epicStages!.citationCorrections;
    old.status = "failed"; old.diagnostic = diagnostic;
    const db = new Database(f.path);
    try { db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(old), old.id); } finally { db.close(); }
    let calls = 0;
    const finished = await new DiscoveryService(f.store, { async analyze(_p, { context }) {
      const hint = (context.data as { citationCorrection?: { legacyWarning?: boolean; attempt?: number } }).citationCorrection;
      if (!calls++) { assert.equal(hint?.legacyWarning, true); assert.equal(hint?.attempt, undefined); }
      else assert.equal(hint, undefined, "The warning applies only to the failed step, not later successful batches");
      return empty();
    } }).analyze(f.project.id, f.project.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.ok(finished.result, finished.diagnostic); assert.equal(finished.retrievalWork!.epicStages!.receipts[0]!.attempts, 2);
    assert.equal(finished.retrievalWork!.epicStages!.citationCorrections, undefined);
    assert.deepEqual(f.store.getJob(old.id), old);
  } finally { f.cleanup(); }
});

function pendingBlocked(f: ReturnType<typeof fixture>, attempts = 1) {
  const legacy = legacyBlocked(f), work = structuredClone(legacy.work);
  const pending = f.project.questions.filter(q => q.status === "pending");
  const batch = legacy.contexts.findIndex(context => pending.some(q => !context.manifest.includedIDs.includes(q.id)));
  assert.ok(batch >= 0);
  work.phase = "discover"; work.nextBatch = batch; work.receipts = work.receipts.slice(0, batch);
  work.candidates = emptyEpicDraft();
  for (const [index, receipt] of work.receipts.entries()) work.candidates = mergeEpicDraft(f.project, legacy.contexts[index]!, work.candidates,
    receipt.response as ReturnType<typeof empty>, index);
  const job = f.store.beginJob(f.project.id, f.project.revision).job; f.store.claimJob(job.id, Date.now() + 60000);
  f.store.checkpointRetrieval(job.id, { format: 1, research: false, attempts, stages: [], epicStages: work }, epicStageContext(legacy.contexts[batch]!, work).manifest);
  const blocked = f.store.finishEpicReviewBlocked(job.id, { ...legacy.blocked.epicReviewReport!, blockers: [{ packageID: legacy.review.packageID,
    epicID: "orders", reason: "The four pending questions are not displayed. Please provide their full wording and answer options so I can check for duplicates." }] });
  return { ...legacy, work, blocked };
}

test("new schedules repeat every mandatory pending question/options without changing legacy paid layouts", () => {
  const f = fixture(false, 4);
  try {
    const legacy = pendingBlocked(f), fresh = planEpicReview(f.project, [], "orders").task!;
    const pending = f.project.questions.filter(q => q.status === "pending");
    assert.equal(fresh.review.recordGrouping, "pending-question-units-v3");
    for (const context of fresh.batches!) {
      const questions = expandedEvidence(context.data).questions as Project["questions"];
      for (const q of pending) assert.deepEqual(questions.find(value => value.id === q.id), q);
      assert.ok(context.manifest.characters <= 96000);
    }
    assert.deepEqual(new Set(fresh.batches!.flatMap(c => c.manifest.includedIDs)),
      new Set([...legacy.contexts.flatMap(c => c.manifest.includedIDs), ...pending.map(q => q.id)]));
    const saved = planEpicReview(f.project, [legacy.blocked], "orders").task!;
    assert.deepEqual(saved.review, legacy.review); assert.equal(saved.recoverLinkedEvidence, true);
  } finally { f.cleanup(); }
});

test("a discovery-stage pending-question blocker resumes exact paid work and survives portable 44 clone adoption", async () => {
  const f = fixture(false, 4);
  try {
    const legacy = pendingBlocked(f), pending = f.project.questions.filter(q => q.status === "pending");
    const controller = new AbortController();
    const cancelled = await new DiscoveryService(f.store, { async analyze() { assert.fail("Preparation cancellation must not dispatch"); } })
      .analyze(f.project.id, f.project.revision, { gapMode: "epic", focusEpicID: "orders", research: false, signal: controller.signal,
        onProgress: message => { if (message.includes("Continuing the saved draft")) controller.abort(); } });
    assert.equal(cancelled.status, "cancelled"); assert.equal(cancelled.retrievalWork!.attempts, 1);
    assert.deepEqual(cancelled.retrievalWork!.epicStages!.receipts, legacy.work.receipts);
    assert.equal(cancelled.retrievalWork!.epicStages!.linkedEvidence![0]!.kind, "pending-questions-v1");
    const changed = structuredClone(f.project); changed.questions.find(q => q.id === pending[0]!.id)!.text += " Changed wording.";
    const changedPlan = planEpicReview(changed, [cancelled], "orders");
    assert.ok(changedPlan.task); assert.notEqual(changedPlan.task.prior?.id, cancelled.id,
      "An old base plan key cannot reuse changed pending evidence that the original union omitted");
    const projection = continuationState(f.project, f.store.jobs(f.project.id), [], revision => f.store.get(f.project.id, revision));
    const files = renderWorkspace(f.project, emptyExecution(), projection);
    assert.equal(JSON.parse(files["state.json"]!).formatVersion, 44);
    assert.throws(() => decodePortable({ ...files, "state.json": JSON.stringify({ ...JSON.parse(files["state.json"]!), formatVersion: 43 }) }, f.project.model), /format 44/);
    const folder = join(f.directory, "pending-original"), copied = join(f.directory, "pending-clone"); mkdirSync(folder);
    f.store.connectWorkspace(f.project.id, f.project.revision, folder); cpSync(folder, copied, { recursive: true });
    const clone = new ProjectStore(":memory:"); let calls = 0;
    try {
      const opened = clone.openWorkspace(copied, f.project.model);
      const completed = await new DiscoveryService(clone, { async analyze(_p, { context }) {
        calls++;
        for (const question of pending) assert.deepEqual((expandedEvidence(context.data).questions as Project["questions"]).find(q => q.id === question.id), question);
        const stage = (context.data as { stagedGuardrailReview: { phase: string; batch: number; batches: number } }).stagedGuardrailReview;
        return stage.phase === "discover" ? stage.batch === stage.batches ? { ...empty(), questions: [{ text: "A synthetic independent follow-up?",
          whyItMatters: "Exercise a later draft's exact pending-record citation", options: pending[0]!.options, epicID: "orders", evidenceIDs: [pending[0]!.id] }] } : empty()
          : { guardrailVerdict: { keepQuestions: [0], keepRequirements: [] } };
      } }).analyze(opened.id, opened.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
      assert.ok(completed.result, completed.diagnostic);
      assert.equal(completed.retrievalWork!.epicStages!.receipts[legacy.work.receipts.length]!.attempts, 2);
      assert.deepEqual(completed.retrievalWork!.epicStages!.receipts.slice(0, legacy.work.receipts.length), legacy.work.receipts);
      assert.deepEqual(clone.get(opened.id).questions.slice(0, f.project.questions.length), f.project.questions);
      assert.equal(clone.get(opened.id).questions.length, f.project.questions.length + 1);
    } finally { clone.close(); }
    assert.deepEqual(f.store.getJob(legacy.blocked.id), legacy.blocked);
  } finally { f.cleanup(); }
});

test("pending-question supplementation cannot renew exhausted attempts or reinterpret an unrelated blocker", () => {
  const f = fixture(false, 4);
  try {
    const legacy = pendingBlocked(f), reason = legacy.blocked.epicReviewReport!.blockers[0]!.reason;
    assert.ok(planLinkedEvidenceRecovery(f.project, legacy.review, legacy.work, 1, reason, legacy.contexts));
    assert.equal(planLinkedEvidenceRecovery(f.project, legacy.review, legacy.work, 3, reason, legacy.contexts), undefined);
    assert.equal(planLinkedEvidenceRecovery(f.project, legacy.review, legacy.work, 1, "A genuine governing decision is missing", legacy.contexts), undefined);
    const support = planLinkedEvidenceRecovery(f.project, legacy.review, legacy.work, 1, reason, legacy.contexts)!;
    assert.equal(planLinkedEvidenceRecovery(f.project, legacy.review, { ...legacy.work, linkedEvidence: [support] }, 2, reason, legacy.contexts), undefined);
    for (const field of ["draftKey", "prefixKey", "afterEvidenceKey"] as const) {
      const corrupt = { ...structuredClone(legacy.work), linkedEvidence: [{ ...support, [field]: "f".repeat(64) }] };
      assert.throws(() => validateEpicStages(f.project, legacy.review, corrupt, legacy.contexts));
    }
  } finally { f.cleanup(); }
});

test("pending-question recovery keeps the same ceiling after a new semantic blocker and rejects oversized complete inventories", async () => {
  const f = fixture(false, 4);
  try {
    const legacy = pendingBlocked(f);
    const blocked = await new DiscoveryService(f.store, { async analyze() {
      return { reviewBlocked: { reason: "The pending questions need a new human governing decision; their full options are now displayed." } };
    } }).analyze(f.project.id, f.project.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(blocked.result, undefined); assert.equal(blocked.retrievalWork!.attempts, 2);
    assert.deepEqual(blocked.retrievalWork!.epicStages!.receipts, legacy.work.receipts);
    const again = await new DiscoveryService(f.store, { async analyze() { assert.fail("Supplemented semantic blockers cannot retry automatically"); } })
      .analyze(f.project.id, f.project.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.deepEqual(again.discoveryMetrics!.requests, []); assert.deepEqual(f.store.get(f.project.id), f.project);
    const tooLarge = structuredClone(f.project);
    const unique = (seed: string) => Array.from({ length: 180 }, (_, index) => hash(`${seed}-${index}`)).join("");
    for (const q of tooLarge.questions.filter(q => q.status === "pending")) {
      q.text = unique(`${q.id}-text`); q.whyItMatters = unique(`${q.id}-why`);
      q.options = [{ label: unique(`${q.id}-label`), consequence: unique(`${q.id}-effect`) }, { label: "C", consequence: "D" }];
    }
    assert.equal(planLinkedEvidenceRecovery(tooLarge, legacy.review, legacy.work, 1, legacy.blocked.epicReviewReport!.blockers[0]!.reason, legacy.contexts), undefined);
    assert.throws(() => stagedEpicReview(tooLarge, { ...legacy.review, recordGrouping: "pending-question-units-v2" }),
      "Complete pending inventory cannot be silently dropped from a new dense schedule to make it fit");
  } finally { f.cleanup(); }
});

test("a legacy blocked check resumes with complete linked evidence, retains its paid prefix/attempt and publishes only after a new verdict", async () => {
  const f = fixture();
  try {
    const legacy = legacyBlocked(f); let calls = 0;
    assert.equal(projectLogs([legacy.blocked], [])[0]!.status, "blocked");
    assert.equal(f.store.discoveryDiagnostics(f.project.id, [legacy.blocked.id]).runs[0]!.status, "blocked");
    const log = f.store.logHistory(f.project.id, { problems: "true" }).entries.find(entry => entry.id === legacy.blocked.id)!;
    assert.equal(log.status, "blocked"); assert.match(jobHistoryLog(log).summary!, /drafts not published/);
    const finished = await new DiscoveryService(f.store, { async analyze(_project, { context }) {
      calls++;
      assert.equal(f.store.get(f.project.id).questions.length, 1, "No unchecked draft publishes");
      assert.equal((context.data as { stagedGuardrailReview: { phase: string } }).stagedGuardrailReview.phase, "validate");
      const data = expandedEvidence(context.data);
      assert.deepEqual((data.questions as Project["questions"]).find(q => q.id === f.question.id), f.question);
      assert.deepEqual((data.sources as Project["sources"]).find(source => source.id === f.answer.id), f.answer);
      return { guardrailVerdict: { keepQuestions: [], keepRequirements: [] } };
    } }).analyze(f.project.id, f.project.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(finished.status, "completed", finished.diagnostic); assert.ok(finished.result);
    assert.equal(calls, 1); assert.equal(finished.retrievalWork!.epicStages!.linkedEvidence!.length, 1);
    assert.deepEqual(finished.retrievalWork!.epicStages!.receipts.slice(0, legacy.work.receipts.length), legacy.work.receipts);
    assert.equal(finished.retrievalWork!.epicStages!.receipts[legacy.work.receipts.length]!.attempts, 2);
    assert.deepEqual(f.store.getJob(legacy.blocked.id), legacy.blocked);
    assert.deepEqual(f.store.get(f.project.id).sources, f.project.sources);
    assert.deepEqual(f.store.get(f.project.id).requirements, f.project.requirements);
    assert.equal(f.store.get(f.project.id).questions.length, 1);
  } finally { f.cleanup(); }
});

for (const failure of ["cancelled", "malformed", "rejected"] as const) test(`linked recovery retains frozen work and spend after ${failure}`, async () => {
  const f = fixture();
  try {
    const legacy = legacyBlocked(f), controller = new AbortController();
    const failed = await new DiscoveryService(f.store, { async analyze() {
      if (failure === "cancelled") { controller.abort(new Error("Fixture cancellation")); return { guardrailVerdict: { keepQuestions: [], keepRequirements: [] } }; }
      if (failure === "malformed") return { guardrailVerdict: { keepQuestions: [4], keepRequirements: [] } };
      return { reviewBlocked: { reason: "A genuine governing decision is still missing" } };
    } }).analyze(f.project.id, f.project.revision, { gapMode: "epic", focusEpicID: "orders", research: false, signal: controller.signal });
    assert.equal(failed.result, undefined); assert.equal(failed.retrievalWork!.attempts, 2);
    assert.deepEqual(failed.retrievalWork!.epicStages!.receipts, legacy.work.receipts);
    assert.deepEqual(f.store.getJob(legacy.blocked.id), legacy.blocked); assert.deepEqual(f.store.get(f.project.id), f.project);
    if (failure === "rejected") {
      const again = await new DiscoveryService(f.store, { async analyze() { assert.fail("A supplemented semantic blocker cannot automatically retry"); } })
        .analyze(f.project.id, f.project.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
      assert.deepEqual(again.discoveryMetrics!.requests, []);
    } else {
      const finished = await new DiscoveryService(f.store, { async analyze() { return { guardrailVerdict: { keepQuestions: [], keepRequirements: [] } }; } })
        .analyze(f.project.id, f.project.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
      assert.equal(finished.status, "completed", finished.diagnostic); assert.ok(finished.result);
      assert.equal(finished.retrievalWork!.epicStages!.receipts[legacy.work.receipts.length]!.attempts, 3);
    }
  } finally { f.cleanup(); }
});

test("oversized linked evidence, exhausted attempts and unreferenced blockers cannot obtain recovery calls", async () => {
  for (const mode of ["oversized", "exhausted", "unreferenced"] as const) {
    const f = fixture(mode === "oversized");
    try {
      const legacy = legacyBlocked(f, mode === "exhausted" ? 3 : 1);
      if (mode === "unreferenced") {
        const db = new Database(f.path);
        try { db.prepare("UPDATE jobs SET payload=json_set(payload, '$.epicReviewReport.blockers[0].reason', ?) WHERE id=?").run("A human governing rule is required", legacy.blocked.id); }
        finally { db.close(); }
      }
      const result = await new DiscoveryService(f.store, { async analyze() { assert.fail("No recovery allowance or truncation may be manufactured"); } })
        .analyze(f.project.id, f.project.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
      assert.deepEqual(result.discoveryMetrics!.requests, []); assert.deepEqual(f.store.get(f.project.id), f.project);
    } finally { f.cleanup(); }
  }
});

test("linked recovery replay rejects changed drafts, receipt prefixes, supporting IDs and evidence hashes", () => {
  const f = fixture();
  try {
    const legacy = legacyBlocked(f), reason = legacy.blocked.epicReviewReport!.blockers[0]!.reason;
    const support = planLinkedEvidenceRecovery(f.project, legacy.review, legacy.work, 1, reason, legacy.contexts)!;
    assert.ok(support);
    const work = { ...structuredClone(legacy.work), linkedEvidence: [support] };
    validateEpicStages(f.project, legacy.review, work, legacy.contexts);
    for (const change of [
      (value: EpicStages) => { value.linkedEvidence![0]!.prefixKey = "f".repeat(64); },
      (value: EpicStages) => { value.linkedEvidence![0]!.draftKey = "f".repeat(64); },
      (value: EpicStages) => { value.linkedEvidence![0]!.addedIDs = ["unknown"]; },
      (value: EpicStages) => { value.linkedEvidence![0]!.afterEvidenceKey = "f".repeat(64); },
    ]) { const corrupt = structuredClone(work); change(corrupt); assert.throws(() => validateEpicStages(f.project, legacy.review, corrupt, legacy.contexts)); }
  } finally { f.cleanup(); }
});

test("cancelling immediately after recovery preparation keeps the original paid ledger before any new request", async () => {
  const f = fixture();
  try {
    const legacy = legacyBlocked(f), controller = new AbortController();
    const cancelled = await new DiscoveryService(f.store, { async analyze() { assert.fail("Cancelled preparation must not dispatch"); } })
      .analyze(f.project.id, f.project.revision, { gapMode: "epic", focusEpicID: "orders", research: false, signal: controller.signal,
        onProgress: message => { if (message.includes("Continuing the saved draft")) controller.abort(new Error("Stop before dispatch")); } });
    assert.equal(cancelled.status, "cancelled"); assert.equal(cancelled.retrievalWork!.attempts, 1);
    assert.deepEqual(cancelled.retrievalWork!.epicStages!.receipts, legacy.work.receipts);
    assert.equal(cancelled.retrievalWork!.epicStages!.linkedEvidence!.length, 1);
    assert.deepEqual(cancelled.discoveryMetrics!.requests, []);
    const finished = await new DiscoveryService(f.store, { async analyze() { return { guardrailVerdict: { keepQuestions: [], keepRequirements: [] } }; } })
      .analyze(f.project.id, f.project.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.ok(finished.result, finished.diagnostic);
    assert.equal(finished.retrievalWork!.epicStages!.receipts[legacy.work.receipts.length]!.attempts, 2);
    assert.deepEqual(f.store.getJob(legacy.blocked.id), legacy.blocked);
  } finally { f.cleanup(); }
});

test("a stale linked verdict stays historical, and a failed publication reuses its checked final without another request", async () => {
  for (const mode of ["stale", "publication"] as const) {
    const f = fixture();
    try {
      const legacy = legacyBlocked(f); let calls = 0;
      if (mode === "publication") {
        const db = new Database(f.path);
        try { db.exec("CREATE TRIGGER fail_linked_publication BEFORE INSERT ON revisions BEGIN SELECT RAISE(ABORT, 'Interrupted linked publication'); END"); }
        finally { db.close(); }
      }
      const result = await new DiscoveryService(f.store, { async analyze() {
        calls++;
        if (mode === "stale") f.store.note(f.project.id, f.project.revision, "A genuinely newer human decision");
        return { guardrailVerdict: { keepQuestions: [], keepRequirements: [] } };
      } }).analyze(f.project.id, f.project.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
      assert.equal(calls, 1); assert.equal(result.result, undefined);
      assert.equal(result.status, mode === "stale" ? "stale" : "failed", result.diagnostic);
      assert.deepEqual(f.store.getJob(legacy.blocked.id), legacy.blocked);
      if (mode === "publication") {
        assert.ok(result.retrievalWork!.final);
        const db = new Database(f.path); try { db.exec("DROP TRIGGER fail_linked_publication"); } finally { db.close(); }
        const finished = await new DiscoveryService(f.store, { async analyze() { assert.fail("Checked publication must not repeat a model request"); } })
          .analyze(f.project.id, f.project.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
        assert.ok(finished.result, finished.diagnostic); assert.deepEqual(finished.discoveryMetrics!.requests, []);
      } else {
        assert.equal(result.retrievalWork!.attempts, 0, "Validated stale verdict retains spend in its historical receipt");
        assert.deepEqual(result.retrievalWork!.epicStages!.receipts.slice(0, legacy.work.receipts.length), legacy.work.receipts);
        assert.equal(result.retrievalWork!.epicStages!.receipts[legacy.work.receipts.length]!.attempts, 2);
        assert.equal(result.retrievalWork!.epicStages!.receipts.length, legacy.work.receipts.length + 1);
      }
    } finally { f.cleanup(); }
  }
});

test("69 to 70 retains blocked paid work across reopen; recovery survives portable 43 and rejects downgrade/future markers", async () => {
  const f = fixture();
  try {
    const legacy = legacyBlocked(f); f.store.close();
    let db = new Database(f.path); db.exec("DELETE FROM migration_history WHERE version>=70; PRAGMA user_version=69");
    const before = db.prepare("SELECT payload FROM jobs WHERE id=?").get(legacy.blocked.id);
    db.exec("CREATE TRIGGER fail_70 BEFORE INSERT ON migration_history WHEN NEW.version=70 BEGIN SELECT RAISE(ABORT, 'Interrupted linked evidence upgrade'); END"); db.close();
    assert.throws(() => new ProjectStore(f.path), /Interrupted linked evidence upgrade/);
    db = new Database(f.path); assert.equal(db.pragma("user_version", { simple: true }), 69); db.exec("DROP TRIGGER fail_70"); db.close();
    for (let reopen = 0; reopen < 2; reopen++) {
      f.store = new ProjectStore(f.path); assert.deepEqual(f.store.getJob(legacy.blocked.id), legacy.blocked); f.store.close();
    }
    f.store = new ProjectStore(f.path);
    const cancelled = await new DiscoveryService(f.store, { async analyze() { throw new Error("Fixture transport failure"); } })
      .analyze(f.project.id, f.project.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(cancelled.retrievalWork!.attempts, 2);
    const projection = continuationState(f.project, f.store.jobs(f.project.id), [], revision => f.store.get(f.project.id, revision));
    const files = renderWorkspace(f.project, emptyExecution(), projection);
    assert.equal(JSON.parse(files["state.json"]!).formatVersion, 43);
    assert.throws(() => decodePortable({ ...files, "state.json": JSON.stringify({ ...JSON.parse(files["state.json"]!), formatVersion: 42 }) }, f.project.model), /format 43/);
    const imported = decodePortable(files, f.project.model);
    const copied = imported.continuation.jobs.find(job => job.id === cancelled.id)!;
    assert.deepEqual(copied.retrievalWork!.epicStages, cancelled.retrievalWork!.epicStages);
    validateEpicStages(imported.project, copied.context!.epicReview!, copied.retrievalWork!.epicStages!);
    const originalFolder = join(f.directory, "original"), cloneFolder = join(f.directory, "clone"); mkdirSync(originalFolder);
    f.store.connectWorkspace(f.project.id, f.project.revision, originalFolder); cpSync(originalFolder, cloneFolder, { recursive: true });
    const clone = new ProjectStore(":memory:"); let cloneCalls = 0;
    try {
      const opened = clone.openWorkspace(cloneFolder, f.project.model);
      const finished = await new DiscoveryService(clone, { async analyze(_project, { context }) {
        cloneCalls++; assert.ok(context.manifest.includedIDs.includes(f.question.id));
        return { guardrailVerdict: { keepQuestions: [], keepRequirements: [] } };
      } }).analyze(opened.id, opened.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
      assert.ok(finished.result, finished.diagnostic); assert.equal(cloneCalls, 1);
      assert.equal(finished.retrievalWork!.epicStages!.receipts[legacy.work.receipts.length]!.attempts, 3);
    } finally { clone.close(); }
    db = new Database(f.path);
    assert.deepEqual(db.prepare("SELECT payload FROM jobs WHERE id=?").get(legacy.blocked.id), before);
    const saved = (db.prepare("SELECT payload FROM jobs WHERE id=?").get(cancelled.id) as { payload: string }).payload;
    db.prepare("UPDATE jobs SET payload=json_set(payload, '$.retrievalWork.epicStages.linkedEvidence[0].format', 99) WHERE id=?").run(cancelled.id);
    db.exec("DELETE FROM migration_history WHERE version>=70; PRAGMA user_version=69"); db.close(); f.store.close();
    assert.throws(() => new ProjectStore(f.path));
    db = new Database(f.path); assert.equal(db.pragma("user_version", { simple: true }), 69);
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(saved, cancelled.id); db.close();
    f.store = new ProjectStore(f.path);
  } finally { if (f.store) { try { f.store.close(); } catch { /* Fixture may already be closed after a startup failure. */ } } rmSync(f.directory, { recursive: true, force: true }); }
});
