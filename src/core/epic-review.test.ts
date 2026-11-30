import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { resolve, join } from "node:path";
import Database from "better-sqlite3";
import { ProjectStore } from "../storage/store.js";
import { DiscoveryService } from "../service/discovery.js";
import { DiscoveryQueue } from "../service/queue.js";
import { epicReviewContext, epicReviewBatches, epicBatchKey, planEpicReview, stagedEpicReview, validateEpicReviewFinal, epicReviewInputChanges } from "./epic-review.js";
import { emptyEpicDraft, mergeEpicDraft, applyGuardrailVerdict, validateEpicStages, epicStageContext, epicStagePublicationContext } from "./epic-stages.js";
import { ContextBudgetError, type ContextPack } from "./context.js";
import { reservedStageCharacters, epicDraftLimit } from "./epic-stage-context.js";
import { validateRetrieval, retrievalWorkSchema, epicStagesSchema, type EpicStages } from "./gap-retrieval.js";
import { epicReviewDiagnostic, epicReviewReportSchema } from "./epic-review-types.js";
import { gapBacklog } from "./gap-backlog.js";
import { discoveryPrompt } from "../runtime/discovery.js";
import type { Analysis, Project } from "./model.js";
import { startApp } from "../web/server.js";
import { setTimeout as delay } from "node:timers/promises";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { GapExplorationStatus } from "../ui/gap-status.js";
import { projectLogs } from "../ui/log-records.js";
import { decisionAvailability } from "./decision-availability.js";
import { createHash } from "node:crypto";
import { gapEvidence } from "./gap-backlog.js";
import { retrievalContextKey, retrievalEvidenceBasis, expandedEvidence } from "./gap-retrieval.js";
import type { EpicReview } from "./epic-review-types.js";
import { prepareEpicReview } from "../service/epic-planning.js";
import { stagedRunDurationMs } from "./epic-run.js";
import { continuationState, decodePortable } from "../storage/portable.js";
import { renderWorkspace } from "../storage/workspace.js";
import { emptyExecution } from "./execution.js";
import type { EpicPlanningCheckpoint, EpicContextCheckpoint } from "./epic-planning-checkpoint.js";
import { explorationProgress, type ExplorationRecord } from "./exploration.js";
import { ExplorationProgressPanel } from "../ui/exploration-progress.js";

const empty = (): Analysis => ({ summary: "Task-sized pass", goals: [], actors: [], assumptions: [], questions: [], requirements: [], retireQuestions: [], organization: [], assessments: [] });
function seed(store: ProjectStore, count = 8) {
  let p = store.create("Epic reviews", "Preserve exact human intent\r\n", { providerID: "openai", modelID: "fixture" });
  p = store.organize(p.id, p.revision, [
    { type: "upsert", epicID: "orders", title: "Orders", purpose: "Submit and recover orders", dependencies: [] },
    { type: "upsert", epicID: "billing", title: "Billing", purpose: "Settle accepted orders", dependencies: ["orders"] },
  ]);
  const requirements = Array.from({ length: count }, (_, i) => ({ epicID: "orders", statement: `Order workflow step ${i}`,
    rationale: "Original human idea", sourceIDs: [p.sources[0]!.id], acceptance: [`Step ${i} has an observable result`] })).concat([
    { epicID: "billing", statement: "Settle an accepted order", rationale: "Original human idea", sourceIDs: [p.sources[0]!.id], acceptance: ["Settlement is retained"] },
  ]);
  for (let offset = 0; offset < requirements.length; offset += 10) {
    const j = store.beginJob(p.id, p.revision).job; store.claimJob(j.id, Date.now() + 60000);
    store.finishJob(j.id, { ...empty(), requirements: requirements.slice(offset, offset + 10) });
    p = store.get(p.id);
  }
  return p;
}

const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

test("exact stage reservation measures evidence once and preserves full-envelope sizing for every saved policy", t => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 1), template = planEpicReview(p, [], "orders").task!.context!;
    const policies: EpicReview["contextPolicy"][] = [undefined, "headroom-v1", "staged-guardrails-v1", "staged-headroom-v2",
      "staged-current-spec-v3", "staged-records-v4", "staged-dense-records-v5", "current-spec-v1"];
    const bodies: unknown[] = [{}, { omitted: undefined }, { stagedGuardrailReview: { old: "Must be overwritten" } },
      { stagedGuardrailReview: undefined, text: "Exact café cafe\u0301 😀 \ud800 \\\"\r\n" },
      { text: "x".repeat(100000), stagedGuardrailReview: "Old stage must not consume capacity" },
      ["array", { exact: null }], null];
    const candidates = emptyEpicDraft(), draftCharacters = JSON.stringify(candidates).length;
    for (const contextPolicy of policies) for (const data of bodies) {
      const base: ContextPack = { ...template, data, manifest: { ...template.manifest, characters: 0,
        epicReview: { ...template.manifest.epicReview!, contextPolicy } } };
      const sizes = (["discover", "validate", "complete"] as const).map(phase => {
        const empty = epicStageContext({ ...base, data: {} }, { phase, nextBatch: 16, batches: 16, candidates });
        const section = (empty.data as { stagedGuardrailReview: unknown }).stagedGuardrailReview;
        return JSON.stringify({ ...(data as object), stagedGuardrailReview: section }).length;
      });
      const expected = Math.max(...sizes) + epicDraftLimit(base) - draftCharacters;
      assert.equal(reservedStageCharacters(base), expected);
      assert.equal(reservedStageCharacters(base), expected, "Warm fixed-envelope metadata cannot change evidence sizing");
    }
    let evidenceSerializations = 0;
    const stringify = JSON.stringify;
    t.mock.method(JSON, "stringify", (value: unknown, ...args: unknown[]) => {
      if (value && typeof value === "object" && Object.hasOwn(value, "reservationSentinel")) evidenceSerializations++;
      return Reflect.apply(stringify, JSON, [value, ...args]) as string;
    });
    const base: ContextPack = { ...template, data: { reservationSentinel: "a".repeat(80000) } };
    const first = reservedStageCharacters(base);
    assert.equal(evidenceSerializations, 1, "Do not serialize the entire evidence once per phase");
    (base.data as { reservationSentinel: string }).reservationSentinel += "One later exact edit";
    assert.equal(reservedStageCharacters(base), first + "One later exact edit".length);
    assert.equal(evidenceSerializations, 2, "Only app-owned envelope sizes, never evidence, can be retained");
  } finally { store.close(); }
});

test("exploration progress counts stable targets, excludes failed/incomplete work and keeps completeness separate", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 2), task = planEpicReview(p, [], "orders").task!;
    const record: ExplorationRecord = { jobID: "original", revision: p.revision, status: "completed", at: null,
      review: task.review, empty: true, completed: true, questionTexts: [], detailedIDs: task.context!.manifest.includedIDs };
    const view = (project = p, records = [record]) => explorationProgress(project, records, () => p);
    assert.equal(view().total, 3); assert.equal(view().explored, 2); assert.equal(view().percent, 67);
    assert.deepEqual(view().skippedPackageIDs, [task.review.packageID]);
    assert.equal(view(p, []).counts["not-explored"], 3);
    assert.equal(view(p, [{ ...record, completed: false, status: "failed" }]).counts.blocked, 2);
    const unfinished = { ...record, jobID: "unfinished", completed: false, status: "failed" as const,
      review: { ...record.review, packageID: "unfinished-package", recordIDs: [record.review.recordIDs[0]!] } };
    const later = view(p, [record, unfinished]);
    assert.equal(later.counts.blocked, 1); assert.deepEqual(later.skippedPackageIDs, [], "An older larger completion must not hide newer unfinished work");
    assert.equal(view(p, [{ ...record, detailedIDs: [] }]).counts["needs-look"], 2, "Unseen targets earn no exploration credit");
    const unrelated = structuredClone(p); unrelated.revision++; unrelated.requirements.find(r => r.epicID === "billing")!.statement += " unrelated edit";
    unrelated.epics.find(e => e.id === "billing")!.title += " renamed";
    // Only if it was actually omitted: detailed foreign evidence remains a freshness dependency.
    const local = { ...record, detailedIDs: task.review.recordIDs };
    assert.equal(view(unrelated, [local]).explored, 2);
    const changed = structuredClone(p); changed.revision++; changed.requirements[0]!.statement += " changed behavior";
    assert.equal(view(changed).counts["needs-look"], 2);
    const global = structuredClone(p); global.revision++; global.sources[0]!.text += " new global constraint";
    assert.equal(view(global).counts["needs-look"], 2);
    const dependency = structuredClone(p); dependency.revision++; dependency.epics.find(e => e.id === "orders")!.dependencies = ["billing"];
    assert.equal(view(dependency).counts["needs-look"], 2);
    const ready = structuredClone(p); ready.revision++;
    ready.questions.push({ id: "ready-question", epicID: "orders", text: "Choose recovery", whyItMatters: "Decide recovery", status: "pending", evidenceIDs: task.review.recordIDs,
      options: [{ label: "Retry", consequence: "Try again" }, { label: "Stop", consequence: "Keep the failure visible" }] });
    assert.equal(view(ready, [{ ...record, questionTexts: ["Choose recovery"], empty: false }]).counts["questions-ready"], 2);
    const added = structuredClone(p); added.revision++; added.requirements.push({ ...added.requirements[0]!, id: "new-target" });
    assert.equal(view(added).total, 4); assert.equal(view(added).counts["not-explored"], 2);
    const missing = explorationProgress(p, [record], () => { throw new Error("Unavailable historical evidence"); }, () => { throw new Error("Missing original"); });
    assert.equal(missing.explored, 0);
    const html = renderToStaticMarkup(createElement(ExplorationProgressPanel, { project: p, progress: view(), disabled: false, revisit: () => {} }));
    assert.doesNotMatch(html, /Definition coverage:/); assert.match(html, /Discovery explored: 67%/);
    assert.match(html, /not completeness/); assert.match(html, /Explore again/);
  } finally { store.close(); }
});

test("existing saved exploration projects reopen unchanged, suppress unchanged scope without a call, and revisit only on explicit consent", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "exploration-view-")), file = join(directory, "state.sqlite");
  let store = new ProjectStore(file);
  try {
    let p = seed(store, 2); p = store.organize(p.id, p.revision, [{ type: "upsert", epicID: "billing", title: "Billing", purpose: "Settle accepted orders", dependencies: [] }]); let calls = 0;
    const service = new DiscoveryService(store, { async analyze() { calls++; return empty(); } });
    const done = await service.analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders" });
    assert.equal(done.status, "completed", done.diagnostic); assert.equal(calls, 1);
    const original = store.getJob(done.id), originalProject = store.get(p.id);
    const progress = store.exploration(p.id); assert.equal(progress.counts["explored-empty"], 2);
    const external = new Database(file);
    try {
      const payload = (external.prepare("SELECT payload FROM revisions WHERE project_id = ? AND revision = ?").get(p.id, done.expectedRevision) as { payload: string }).payload;
      const altered = JSON.parse(payload); altered.sources[0].text += " changed original evidence";
      external.prepare("UPDATE revisions SET payload = ? WHERE project_id = ? AND revision = ?").run(JSON.stringify(altered), p.id, done.expectedRevision);
      assert.equal(store.exploration(p.id).counts["needs-look"], 2, "External replacement cannot inherit an in-memory historical proof");
      external.prepare("UPDATE revisions SET payload = ? WHERE project_id = ? AND revision = ?").run(payload, p.id, done.expectedRevision);
      assert.deepEqual(store.exploration(p.id), progress);
    } finally { external.close(); }
    const clonePath = join(directory, "clone"); mkdirSync(clonePath);
    store.connectWorkspace(p.id, originalProject.revision, clonePath);
    const consumer = new ProjectStore(":memory:");
    try {
      const imported = consumer.openWorkspace(clonePath, p.model);
      assert.equal(consumer.exploration(imported.id).counts["explored-empty"], 2, "Portable original snapshots retain exploration without inference");
    } finally { consumer.close(); }
    for (let open = 0; open < 2; open++) {
      store.close(); store = new ProjectStore(file);
      assert.deepEqual(store.exploration(p.id), progress); assert.deepEqual(store.getJob(done.id), original);
      assert.deepEqual(store.get(p.id), originalProject);
    }
    const after = new DiscoveryService(store, { async analyze() { calls++; return empty(); } });
    const skipped = await after.analyze(p.id, originalProject.revision, { gapMode: "epic", focusEpicID: "orders" });
    assert.equal(skipped.status, "completed"); assert.equal(calls, 1, "Automatic discovery skips unchanged explored scope");
    const revisited = await after.analyze(p.id, store.get(p.id).revision, { gapMode: "epic", revisitJobID: done.id });
    assert.equal(revisited.status, "completed", revisited.diagnostic); assert.equal(calls, 2);
    assert.deepEqual(store.getJob(done.id), original, "Original paid work and allowances are not reset or rewritten");
    const changed = store.note(p.id, store.get(p.id).revision, "New orders recovery rule", "orders");
    assert.ok(store.exploration(p.id).counts["needs-look"] > 0);
    await assert.rejects(after.analyze(p.id, changed.revision, { gapMode: "epic", revisitJobID: revisited.id }), /unchanged explored scope/);
    assert.equal(calls, 2);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("exploration API requires current revision, exact scope and explicit AI consent", async () => {
  const store = new ProjectStore(":memory:"); let app: Awaited<ReturnType<typeof startApp>> | undefined;
  try {
    const p = seed(store, 2); let calls = 0;
    const adapter = { async analyze() { calls++; return empty(); } };
    const done = await new DiscoveryService(store, adapter).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders" });
    app = await startApp({ store, port: 0, adapter });
    const url = `${app.origin}/api/projects/${p.id}`;
    const headers = { "X-Reqwizit-Token": app.token, Origin: app.origin, "Content-Type": "application/json" };
    const snapshot = await (await fetch(url, { headers })).json() as { exploration: { percent: number } };
    assert.equal(snapshot.exploration.percent, 67); assert.equal(calls, 1, "Progress reads never start work");
    const body = { revision: store.get(p.id).revision, jobID: done.id, confirmAIUsage: true };
    const post = (value: unknown, token = app!.token) => fetch(`${url}/revisit-exploration`, { method: "POST", headers: { ...headers, "X-Reqwizit-Token": token }, body: JSON.stringify(value) });
    assert.equal((await post(body, "wrong")).status, 403);
    assert.equal((await post({ ...body, confirmAIUsage: false })).status, 400);
    assert.equal((await post({ ...body, revision: body.revision + 1 })).status, 409);
    assert.equal(calls, 1);
    assert.equal((await post(body)).status, 202);
    for (let n = 0; n < 100; n++) {
      if (!(await (await fetch(url, { headers })).json() as { active: boolean }).active) break;
      await delay(10);
    }
    assert.equal(calls, 2);
  } finally { await app?.close(); store.close(); }
});

test("workflow input diagnostics distinguish local evidence, policy and layout changes without treating revision changes as evidence", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store), task = planEpicReview(p, [], "orders").task!;
    const prior = { ...store.beginJob(p.id, p.revision).job, context: task.context!.manifest };
    assert.deepEqual(epicReviewInputChanges(p, { ...p, revision: p.revision + 1 }, prior, task), []);
    const modified = structuredClone(p);
    modified.requirements.find(r => task.review.recordIDs.includes(r.id))!.statement += " changed";
    modified.sources[0]!.text += " explicit new human constraint";
    modified.goals.push("New global guidance");
    assert.deepEqual(epicReviewInputChanges(p, modified, prior, task), ["human-evidence", "target-records", "project-guidance"]);
    const other = structuredClone(p);
    other.requirements.find(r => r.epicID === "billing")!.statement += " unrelated target";
    // Scope describes actual detailed inputs, not every project record.
    const scoped = structuredClone(task); scoped.context!.manifest.includedIDs = [...task.review.recordIDs, p.sources[0]!.id];
    assert.deepEqual(epicReviewInputChanges(p, other, { ...prior, context: scoped.context!.manifest }, scoped), []);
    const captured = structuredClone(p), captureTask = structuredClone(scoped);
    captured.sources.push({ ...p.sources[0]!, id: "new-workspace-capture", kind: "workspace", text: "Captured file bytes" });
    captureTask.context!.manifest.includedIDs.push("new-workspace-capture");
    assert.deepEqual(epicReviewInputChanges(p, captured, { ...prior, context: scoped.context!.manifest }, captureTask), ["other-evidence"],
      "Captured files must not be reported as human decisions");
    const next = structuredClone(task);
    next.review = { ...next.review, inputKey: "f".repeat(64), contextPolicy: "staged-dense-records-v5", guardrailBatches: [[p.sources[0]!.id]] };
    assert.deepEqual(epicReviewInputChanges(p, p, prior, next), ["exact-input", "context-policy", "batch-layout"]);
    assert.deepEqual(task.context!.manifest, prior.context, "Diagnostics never alter saved context");
  } finally { store.close(); }
});

test("question collection prefers features with fewer unanswered decisions without widening explicit focus", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 12);
    assert.equal(planEpicReview(p, [], undefined, [], undefined, { firstPending: true }).task?.review.epicID, "orders");
    for (const status of ["pending", "deferred", "delegated"] as const) {
      const current = structuredClone(p);
      current.questions.push({ id: "waiting-order-choice", epicID: "orders", text: "Which order policy applies?",
        whyItMatters: "Settle the foundational order decision first", options: [], status,
        evidenceIDs: [current.requirements[0]!.id] });
      const before = structuredClone(current);
      const next = planEpicReview(current, [], undefined, [], undefined, { firstPending: true });
      assert.equal(next.task?.review.epicID, "billing", status);
      const focused = planEpicReview(current, [], "orders", [], undefined, { firstPending: true });
      assert.equal(focused.task?.review.epicID, "orders", "Independent scoped packages remain eligible");
      assert.ok(!focused.task?.review.recordIDs.includes(current.requirements[0]!.id), "The linked waiting package is not explored");
      assert.deepEqual(current, before, "Scheduling never rewrites questions or paid work");
    }
    const retired = structuredClone(p);
    retired.questions.push({ id: "retired-choice", epicID: "orders", text: "Old choice", whyItMatters: "Historical", options: [], status: "retired" });
    assert.equal(planEpicReview(retired, [], undefined, [], undefined, { firstPending: true }).task?.review.epicID, "orders");
  } finally { store.close(); }
});

test("batch validation asks for independent subsets and preserves exact foundational and unrelated questions", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store), task = planEpicReview(p, [], "orders", [], undefined, { firstPending: true }).task!;
    const draft = { ...empty(), questions: [
      { localID: "new:guests", epicID: "orders", text: "Are guests allowed?", whyItMatters: "Choose the access boundary", options: [], evidenceIDs: [p.requirements[0]!.id] },
      { localID: "new:recovery", epicID: "orders", text: "How do guest accounts recover access?", whyItMatters: "Depends on allowing guests", options: [], evidenceIDs: [p.requirements[0]!.id] },
      { localID: "new:receipts", epicID: "orders", text: "Should receipts be printable?", whyItMatters: "Independent output decision", options: [], evidenceIDs: [p.requirements[1]!.id] },
    ] };
    const before = structuredClone(draft);
    const base = task.context!;
    const generation = discoveryPrompt(p, base, false);
    assert.match(generation, /QUESTION BATCH INDEPENDENCE/);
    assert.match(generation, /detailed existing pending, deferred or delegated/);
    assert.match(generation, /Return fewer questions, including zero or one/);
    const staged = epicStageContext(base, { phase: "validate", nextBatch: 0, batches: 1, candidates: draft });
    const check = discoveryPrompt(p, staged, false);
    assert.match(check, /BATCH SELECTION CHECK/);
    assert.match(check, /keep the foundational question and drop the dependent follow-up/);
    const selected = applyGuardrailVerdict(draft, { guardrailVerdict: { keepQuestions: [0, 2], keepRequirements: [] } });
    assert.deepEqual(selected.questions, [draft.questions[0], draft.questions[2]]);
    assert.deepEqual(draft, before, "Selection cannot rewrite original proposals or their evidence");
    assert.deepEqual(applyGuardrailVerdict(draft, { guardrailVerdict: { keepQuestions: [], keepRequirements: [] } }).questions, []);
  } finally { store.close(); }
});

test("record-staged fallback preserves exact mandatory human records, bounds every batch and rejects partial requirement authority", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = sharedHeavy(store);
    const target = p.requirements[0]!;
    p.sources.push({ id: "exact-confirmation", kind: "confirmation", epicID: "orders", requirementID: target.id, text: "Keep exactly this rule\r\nNo wider approval" },
      { id: "exact-answer", kind: "answer", epicID: "project", questionID: "answered-human-question", text: "Retain the original answer\r\nincluding this constraint" });
    target.status = "accepted"; target.sourceIDs.push("exact-confirmation", "exact-answer");
    p.questions.push({ id: "answered-human-question", epicID: "project", text: "Which original scope applies?", whyItMatters: "Retain question meaning",
      status: "answered", sourceID: "exact-answer", options: [] });
    const before = structuredClone(p);
    const review: EpicReview = { format: 1, kind: "workflow", epicID: "orders", epicIDs: ["orders"],
      recordIDs: [p.requirements[0]!.id], packageID: "exact-records", inputKey: "a".repeat(64), contextPolicy: "staged-records-v4", guardrailBatches: [[]] };
    const staged = stagedEpicReview(p, review), union = new Set(staged.contexts.flatMap((c) => c.manifest.includedIDs));
    assert.ok(staged.contexts.length > 1 && staged.contexts.length <= 16);
    for (const source of p.sources) {
      assert.ok(union.has(source.id), `Required source ${source.id} must not disappear`);
      assert.ok(staged.contexts.some((c) => JSON.stringify(c.data).includes(JSON.stringify(source.text))), "Exact human text survives encoding, not a summary");
    }
    for (const context of staged.contexts) {
      assert.equal(context.manifest.characters, JSON.stringify(context.data).length);
      const original = expandedEvidence(context.data);
      for (const [field, characters] of Object.entries(context.manifest.sectionCharacters!))
        assert.equal(characters, JSON.stringify(original[field]).length, `Exact raw section size: ${field}`);
      assert.ok(context.manifest.includedIDs.includes(p.requirements[0]!.id));
      assert.ok(context.manifest.includedIDs.includes(p.sources[0]!.id));
      assert.ok(context.manifest.omittedIDs.every((id) => union.has(id)), "Omissions here are assigned to other exact batches");
      assert.ok(context.manifest.characters < 88000);
    }
    assert.deepEqual(epicReviewBatches(p, staged.review), staged.contexts);
    assert.throws(() => mergeEpicDraft(p, staged.contexts[0]!, emptyEpicDraft(), { ...empty(), requirements: [{ statement: "Invent a rule",
      rationale: "Partial record", acceptance: ["Not authorized"], sourceIDs: [p.sources[0]!.id], epicID: "orders" }] }, 0), /questions only/);
    assert.throws(() => epicReviewContext(p, staged.review, [p.sources[0]!.id]), /does not authorize extra loads/);
    const missing = structuredClone(p); missing.requirements[0]!.sourceIDs.push("missing-human-record");
    assert.throws(() => stagedEpicReview(missing, review), /missing|no longer exists/i);
    assert.deepEqual(p, before);
  } finally { store.close(); }
});
function sharedHeavy(store: ProjectStore) {
  let p = seed(store, 1);
  for (let i = 0; i < 30; i++) p = store.note(p.id, p.revision,
    `Exact global decision ${i}\r\n` + Array.from({ length: 64 }, (_, n) => digest(`global-${i}-${n}`)).join(""), "project");
  return p;
}

test("fresh candidate collection stages related targets together before splitting their shared human evidence", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = sharedHeavy(store), target = p.requirements.find(r => r.epicID === "orders")!;
    target.sourceIDs = p.sources.map(s => s.id);
    p.requirements = Array.from({ length: 6 }, (_, index) => ({ ...structuredClone(target), id: `target-${index}`, statement: `Independent workflow ${index}` }));
    const original = structuredClone(p);
    let legacyPreparations = 0, groupedPreparations = 0;
    const legacy = planEpicReview(p, [], "orders", [], undefined, { firstPending: true, onPrepare: () => { legacyPreparations++; } }).task!;
    const grouped = planEpicReview(p, [], "orders", [], undefined, { targetFirst: true, firstPending: true, onPrepare: () => { groupedPreparations++; } }).task!;
    assert.equal(legacy.review.recordIDs.length, 1, "Reproduce the narrow leaf-first search");
    assert.equal(grouped.review.recordIDs.length, 6);
    assert.equal(grouped.review.contextPolicy, "staged-dense-records-v5");
    assert.equal(grouped.review.recordGrouping, "decision-support-units-v5");
    assert.ok(groupedPreparations < legacyPreparations, "Avoid speculative legacy closure/split work on fresh candidate groups");
    const contexts = epicReviewBatches(p, grouped.review), union = new Set(contexts.flatMap(c => c.manifest.includedIDs));
    for (const record of [...p.sources, ...p.requirements]) assert.ok(union.has(record.id), "Every original mandatory record remains checked");
    for (const context of contexts) {
      assert.equal(context.manifest.characters, JSON.stringify(context.data).length);
      assert.ok(reservedStageCharacters(context) <= 96000);
      assert.ok(grouped.review.recordIDs.every(id => context.manifest.includedIDs.includes(id)));
      assert.ok(context.manifest.characters <= 96000);
    }
    assert.deepEqual(p, original);
    console.log(JSON.stringify({ fixtureOnly: true, legacyTargets: 1, groupedTargets: 6, legacyPreparations, groupedPreparations, evidenceBatches: contexts.length }));
  } finally { store.close(); }
});

test("footer collection can publish ten independent dense questions from two groups without repeating shared checks per target", async () => {
  const store = new ProjectStore(":memory:"); let queue: DiscoveryQueue | undefined;
  try {
    let p = sharedHeavy(store);
    const sourceIDs = p.sources.map(source => source.id);
    for (let offset = 0; offset < 11; offset += 10) {
      const job = store.beginJob(p.id, p.revision).job; store.claimJob(job.id, Date.now() + 60000);
      store.finishJob(job.id, { ...empty(), requirements: Array.from({ length: Math.min(10, 11 - offset) }, (_, index) => ({
        epicID: "orders", statement: `Independent order behavior ${offset + index}`, rationale: "Keep all original shared human decisions",
        acceptance: [`Behavior ${offset + index} has an observable outcome`], sourceIDs,
      })) });
      p = store.get(p.id);
    }
    const original = structuredClone(p), seen: string[] = [];
    queue = new DiscoveryQueue(new DiscoveryService(store, { async analyze(_p, { context }) {
      const review = context.manifest.epicReview!;
      assert.equal(review.recordIDs.length, 6); assert.equal(review.contextPolicy, "staged-dense-records-v5");
      const stage = (context.data as { stagedGuardrailReview: { phase: string; batch: number; draft: Analysis } }).stagedGuardrailReview;
      const key = `${review.packageID}:${stage.phase}:${stage.batch}`; assert.ok(!seen.includes(key)); seen.push(key);
      return stage.phase === "discover" ? { ...empty(), questions: review.recordIDs.slice(0, 5).map(id => ({ epicID: "orders",
        text: `Choose the recovery behavior for ${id}?`, whyItMatters: "An independent observable product choice", evidenceIDs: [id],
        options: [{ label: "Retain", consequence: "Keep recoverable state" }, { label: "Discard", consequence: "Start fresh" }],
      })) } : { guardrailVerdict: { keepQuestions: stage.draft.questions.map((_, index) => index), keepRequirements: [] } };
    } }));
    queue.resume(p.id, { gapMode: "epic", focusEpicID: "orders", questionTarget: 10, collectQuestionBatch: true, research: false });
    for (let i = 0; i < 1000 && queue.isActive(p.id); i++) await delay(20);
    assert.equal(queue.isActive(p.id), false);
    const jobs = store.jobs(p.id).filter(job => job.context?.epicReview);
    assert.equal(store.get(p.id).questions.length, 10, queue.progress(p.id).join("\n"));
    assert.equal(jobs.length, 2);
    for (const job of jobs) {
      const work = job.retrievalWork!.epicStages!;
      assert.equal(work.discoveryPolicy, "candidate-frontiers-v2"); assert.equal(work.phase, "complete");
      assert.equal(work.receipts.filter(r => r.phase === "discover").length, Math.min(3, work.batches));
      assert.equal(work.receipts.filter(r => r.phase === "validate").length, work.verification!.groups.length);
    }
    assert.deepEqual(store.get(p.id).sources, original.sources);
    assert.deepEqual(store.get(p.id).requirements, original.requirements);
    assert.match(queue.progress(p.id).join("\n"), /Question target reached: 10 pending/);
    console.log(JSON.stringify({ fixtureOnly: true, questions: 10, candidateGroups: jobs.length, adapterRequests: seen.length,
      authority: "Every surviving proposal checked against all mandatory evidence; not live yield or latency" }));
  } finally { await queue?.close(); store.close(); }
});

test("grouped discovery upgrade resumes a paid singleton after repeated reopen without regrouping or replaying its receipt", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "grouped-discovery-upgrade-")), path = join(directory, "state.sqlite");
  let store = new ProjectStore(path);
  try {
    let p = sharedHeavy(store);
    const sourceIDs = p.sources.map(source => source.id);
    const seedJob = store.beginJob(p.id, p.revision).job; store.claimJob(seedJob.id, Date.now() + 60000);
    store.finishJob(seedJob.id, { ...empty(), requirements: Array.from({ length: 5 }, (_, index) => ({ epicID: "orders",
      statement: `Historical grouped behavior ${index}`, rationale: "Retain all original decisions", acceptance: ["Observable behavior"], sourceIDs })) });
    p = store.get(p.id); const calls: string[] = [];
    const adapter = { async analyze(_project: Project, { context }: import("../service/discovery.js").DiscoveryOptions) {
      const stage = (context.data as { stagedGuardrailReview: { phase: string; batch: number } }).stagedGuardrailReview;
      const key = `${context.manifest.epicReview!.packageID}:${stage.phase}:${stage.batch}`;
      assert.ok(!calls.includes(key), "A paid accepted request must never repeat"); calls.push(key);
      return stage.phase === "discover" ? empty() : { guardrailVerdict: { keepQuestions: [], keepRequirements: [] } };
    } };
    const paused = await new DiscoveryService(store, adapter, { stagedLimits: { requests: 1, durationMs: 900000 } })
      .analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(paused.status, "interrupted"); assert.equal(paused.context!.epicReview!.recordIDs.length, 1);
    assert.equal(paused.retrievalWork!.epicStages!.receipts.length, 1); assert.equal(calls.length, 1);
    const original = structuredClone(store.getJob(paused.id)), review = structuredClone(paused.context!.epicReview);
    for (let reopen = 0; reopen < 2; reopen++) {
      store.close(); store = new ProjectStore(path);
      assert.deepEqual(store.getJob(paused.id), original); assert.equal(calls.length, 1, "Opening an upgraded store cannot repeat model work");
    }
    const resumed = await new DiscoveryService(store, adapter).analyze(p.id, p.revision,
      { gapMode: "epic", focusEpicID: "orders", candidateFirst: true, research: false });
    assert.equal(resumed.status, "completed", resumed.diagnostic);
    assert.deepEqual(resumed.context!.epicReview, review, "The compatible paid child wins before a new grouped strategy");
    assert.equal(resumed.retrievalWork!.epicStages!.discoveryPolicy, undefined, "Do not silently change an all-read paid protocol");
    assert.deepEqual(resumed.retrievalWork!.epicStages!.receipts[0], original.retrievalWork!.epicStages!.receipts[0]);
    assert.deepEqual(store.getJob(paused.id), original); assert.deepEqual(store.get(p.id).sources, p.sources);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

function addStageLimitGuardrails(store: ProjectStore, p: Project, count = 80) {
  for (let i = 0; i < count; i++) p = store.note(p.id, p.revision,
    Array.from({ length: 150 }, (_, n) => digest(`stage-ceiling-${i}-${n}`)).join(""), "project");
  return p;
}

test("saved staged root and child policies exceeding sixteen batches do not abort planning; original stages survive reopen", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "saved-stage-ceiling-")), path = join(directory, "projects.sqlite");
  let store = new ProjectStore(path);
  try {
    let p = sharedHeavy(store);
    const paused = await new DiscoveryService(store, { async analyze(_p, { context }) {
      assert.equal(context.manifest.epicReview!.contextPolicy, "staged-guardrails-v1");
      return (context.data as { stagedGuardrailReview: { phase: string } }).stagedGuardrailReview.phase === "discover"
        ? { ...empty(), questions: [{ text: "Keep a recoverable receipt?", whyItMatters: "Recovery", evidenceIDs: [p.requirements[0]!.id],
          options: [{ label: "Keep", consequence: "Retain" }, { label: "Discard", consequence: "Remove" }] }] }
        : { guardrailVerdict: { keepQuestions: [0], keepRequirements: [] } };
    } }, { stagedLimits: { requests: 6, durationMs: 900000 } }).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.match(paused.diagnostic!, /Paused—progress saved/);
    assert.equal(paused.retrievalWork!.epicStages!.receipts.length, 6);
    const saved = structuredClone(store.getJob(paused.id));
    p = addStageLimitGuardrails(store, store.get(p.id));
    assert.throws(() => stagedEpicReview(p, saved.context!.epicReview!), /more than sixteen/);
    assert.ok(stagedEpicReview(p, { ...saved.context!.epicReview!, contextPolicy: "staged-headroom-v2" }).contexts.length <= 16);
    store.close(); store = new ProjectStore(path);
    let preparations = 0;
    const options = { onPrepare: () => { preparations++; } };
    const history = store.epicReviewHistory(p.id);
    const plan = planEpicReview(p, history, "orders", [], undefined, options);
    assert.equal(plan.task!.state, "pending"); assert.equal(plan.task!.review.contextPolicy, "staged-headroom-v2");
    assert.notEqual(plan.task!.review.inputKey, saved.context!.epicReview!.inputKey);
    assert.equal(plan.task!.prior, undefined, "Changed evidence cannot relabel/replay old stages as a new plan");
    const worker = await prepareEpicReview(p, history, "orders", [], { signal: new AbortController().signal,
      readRevision: (revision) => store.get(p.id, revision), onProgress() {} });
    assert.deepEqual(worker.task!.review, plan.task!.review);
    const once = preparations; preparations = 0;
    const repeated = planEpicReview(p, [saved, { ...saved, id: "second-historical-job" }, { ...saved, id: "third-historical-job" }], "orders", [], undefined, options);
    assert.equal(preparations, once, "Repeated saved policies must reuse the deterministic batch-limit failure");
    assert.deepEqual(repeated.task!.review, plan.task!.review);
    // A newly grouped sibling makes the saved single-record job a child probe.
    const childProject = structuredClone(p), target = childProject.requirements.find((r) => r.epicID === "orders")!;
    childProject.requirements.push({ ...target, id: "new-orders-sibling", statement: "Keep a separate recovery scenario" });
    const children = planEpicReview(childProject, history, "orders");
    assert.ok(children.tasks.some((t) => t.state === "pending"));
    assert.deepEqual(store.getJob(saved.id), saved); assert.deepEqual(store.get(p.id), p);
    store.close(); store = new ProjectStore(path);
    assert.deepEqual(store.getJob(saved.id), saved);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("current stage-limit blockers remain explicit and do not prevent independent package planning or hide unexpected errors", () => {
  const store = new ProjectStore(":memory:");
  try {
    let p = seed(store, 1);
    const base = planEpicReview(p, [], "orders").task!.review;
    p = addStageLimitGuardrails(store, p, 160);
    const before = structuredClone(p);
    // Use real current target identities; a historic probe only needs its saved
    // policy to be reconstructed before it can be proved incompatible.
    const target = p.requirements.find((r) => r.epicID === "orders")!;
    const savedReview = { ...base, recordIDs: [target.id], contextPolicy: "staged-headroom-v2" as const, guardrailBatches: [[]] };
    const history = [{ id: "historical-ceiling", projectID: p.id, expectedRevision: p.revision - 1, model: p.model, status: "failed" as const,
      leaseUntil: null, context: { revision: p.revision - 1, focusEpicID: "orders", budget: 96000, characters: 0, includedIDs: [], omittedIDs: [], epicReview: savedReview } }];
    const phases: number[] = [];
    const blocked = planEpicReview(p, history, "orders", [], undefined, { onPackage: (count) => phases.push(count) });
    assert.equal(blocked.task, undefined); assert.ok(blocked.report.blocked >= 1);
    assert.equal(blocked.tasks[0]!.blocker!.kind, "stage-limit");
    assert.match(blocked.report.blockers[0]!.reason, /more than sixteen/); assert.ok(phases.includes(1));
    // An unrelated feature does not inherit another feature's large guardrails.
    const independent = structuredClone(p);
    independent.epics.push({ id: "independent", title: "Independent", purpose: "Separate decisions", dependencies: [], archived: false });
    independent.epics.push({ id: "guardrails", title: "Guardrails", purpose: "Order-only decisions", dependencies: [], archived: false });
    independent.epics.find((e) => e.id === "orders")!.dependencies.push("guardrails");
    independent.sources = independent.sources.map((s) => s.kind === "note" ? { ...s, epicID: "guardrails" } : s);
    independent.requirements.push({ ...target, id: "independent-target", epicID: "independent", statement: "Keep independent behavior" });
    const contexts = new Map<string, EpicContextCheckpoint>(), resolved = new Map<string, EpicPlanningCheckpoint>();
    const continued = planEpicReview(independent, history, undefined, [], undefined, { firstPending: true, contexts, resolved });
    assert.ok(continued.report.blocked > 0); assert.equal(continued.task!.review.epicID, "independent");
    assert.equal(continued.report.planningPartial, true);
    let reused = 0;
    const warm = planEpicReview(independent, history, undefined, [], undefined, { firstPending: true, contexts, resolved,
      onResolved(_key, _value, hit) { if (hit) reused++; },
      onPrepare() { assert.fail("Unchanged blocked prefix and pending exact context should reuse local work"); } });
    assert.deepEqual(warm.report, continued.report); assert.deepEqual(warm.task, continued.task); assert.ok(reused > 0);
    assert.throws(() => planEpicReview(p, history, "orders", [], undefined, { onPrepare() { throw new Error("Unexpected preparation failure"); } }), /Unexpected preparation failure/);
    assert.deepEqual(p, before);
  } finally { store.close(); }
});

test("guardrail verdicts only remove exact drafts; duplicate/out-of-range indexes and oversized pools reject", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 1), task = planEpicReview(p, [], "orders").task!;
    const draft = mergeEpicDraft(p, task.context!, emptyEpicDraft(), { ...empty(), questions: [{ text: "Which receipt is visible?",
      whyItMatters: "Recovery", evidenceIDs: [task.review.recordIDs[0]!], options: [{ label: "Old", consequence: "Keep" }, { label: "New", consequence: "Replace" }] }] }, 0);
    assert.throws(() => applyGuardrailVerdict(draft, { guardrailVerdict: { keepQuestions: [0, 0], keepRequirements: [] } }), /duplicate/);
    assert.throws(() => applyGuardrailVerdict(draft, { guardrailVerdict: { keepQuestions: [1], keepRequirements: [] } }), /unavailable/);
    assert.deepEqual(applyGuardrailVerdict(draft, { guardrailVerdict: { keepQuestions: [0], keepRequirements: [] } }), draft);
    assert.equal(applyGuardrailVerdict(draft, { guardrailVerdict: { keepQuestions: [], keepRequirements: [] } }).questions.length, 0);
    assert.throws(() => mergeEpicDraft(p, task.context!, draft, { ...empty(), requirements: [{ statement: "x".repeat(12000), rationale: "Bounded output",
      sourceIDs: [p.sources[0]!.id], acceptance: ["Do not truncate the draft"] }] }, 1), /12,000-character/);
    assert.equal(draft.questions.length, 1); assert.equal(draft.requirements.length, 0);
  } finally { store.close(); }
});

test("oversized shared decisions become exact bounded stages, with no missing roots or source mutation", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = sharedHeavy(store), original = p.requirements.find((r) => r.epicID === "orders")!;
    p.requirements.push({ ...original, id: "related-recovery", statement: "Show recoverable attempts" }, { ...original, id: "related-receipt", statement: "Keep original receipts" });
    const before = structuredClone(p), plan = planEpicReview(p, [], "orders");
    const task = plan.tasks.find((t) => t.review.kind === "workflow")!;
    assert.equal(task.state, "pending"); assert.equal(task.review.contextPolicy, "staged-guardrails-v1");
    assert.equal(task.review.recordIDs.length, 3, "Shared guardrails must not fragment a related target group");
    assert.ok(task.review.guardrailBatches!.length > 1);
    const batches = epicReviewBatches(p, task.review);
    const included = new Set(batches.flatMap((c) => c.manifest.includedIDs));
    for (const s of p.sources.filter((s) => s.epicID === "project")) assert.ok(included.has(s.id), `Every mandatory decision is scheduled: ${s.id}`);
    for (const c of batches) { assert.ok(c.manifest.characters <= 54000); assert.ok(task.review.recordIDs.every((id) => c.manifest.includedIDs.includes(id))); }
    assert.deepEqual(p, before);
  } finally { store.close(); }
});

test("an empty sixteen-batch discovery stops without sixteen vacuous verification requests and measures only actual calls", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = addStageLimitGuardrails(store, seed(store, 1)), seen = new Set<string>();
    const result = await new DiscoveryService(store, { async analyze(_p, { context }) {
      const stage = (context.data as { stagedGuardrailReview: { phase: string; batch: number } }).stagedGuardrailReview;
      const key = `${stage.phase}-${stage.batch}`;
      assert.ok(!seen.has(key)); seen.add(key);
      assert.deepEqual(store.get(p.id), p, "Drafts stay unpublished throughout the run");
      return stage.phase === "discover" ? empty() : { guardrailVerdict: { keepQuestions: [], keepRequirements: [] } };
    } }).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(result.status, "completed", result.diagnostic);
    assert.equal(seen.size, 16); assert.equal(result.retrievalWork!.epicStages!.receipts.length, 16);
    assert.equal(result.discoveryMetrics!.requests.length, 16);
    assert.deepEqual(result.discoveryMetrics!.epicProposals, { questions: 0, requirements: 0, phase: "complete", checksNotRequested: 16, emptyCompletion: true,
      draftedQuestions: 0, draftedRequirements: 0, removedQuestions: 0, removedRequirements: 0 });
    assert.equal(store.discoveryDiagnostics(p.id, [result.id]).runs[0]!.measurements!.requests.length, 16);
    assert.equal(result.retrievalWork!.stagedRun!.requestLimit, 32);
    assert.equal(result.retrievalWork!.stagedRun!.paused, undefined);
    const work = result.retrievalWork!.epicStages!, review = result.context!.epicReview!, batches = epicReviewBatches(p, review);
    assert.match(epicStagePublicationContext(batches, work).manifest.selectionReason!, /checks were not requested or credited/);
    assert.throws(() => epicStagePublicationContext([...batches, batches[0]!], work), /Partial staged review/);
    assert.throws(() => epicStagesSchema.parse({ ...work, completionPolicy: undefined }));
    assert.throws(() => epicStagesSchema.parse({ ...work, receipts: work.receipts.slice(1) }));
    assert.throws(() => epicStagesSchema.parse({ ...work, emptyCompletion: undefined }));
    const tampered = structuredClone(work);
    if ("questions" in tampered.receipts.at(-1)!.response) tampered.receipts.at(-1)!.response = { ...empty(), questions: [{ text: "A surviving proposal?", whyItMatters: "Exact replay",
      evidenceIDs: [p.requirements[0]!.id], options: [{ label: "Keep", consequence: "Retain" }, { label: "Discard", consequence: "Remove" }] }] };
    assert.throws(() => validateEpicStages(p, review, tampered, batches), /differs/);
    const files = renderWorkspace(store.get(p.id), emptyExecution(), continuationState(store.get(p.id), store.jobs(p.id), [], r => store.get(p.id, r)));
    assert.equal(JSON.parse(files["state.json"]!).formatVersion, 41);
    assert.deepEqual(decodePortable(files, p.model).continuation.jobs.find(j => j.id === result.id)!.retrievalWork!.epicStages, work);
    assert.throws(() => decodePortable({ ...files, "state.json": JSON.stringify({ ...JSON.parse(files["state.json"]!), formatVersion: 40 }) }, p.model), /format 41/);
  } finally { store.close(); }
});

test("a late discovery proposal prevents empty exit and survives only after every verification batch", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = sharedHeavy(store); let reads = 0, checks = 0;
    const result = await new DiscoveryService(store, { async analyze(_p, { context }) {
      const stage = (context.data as { stagedGuardrailReview: { phase: string; batch: number; batches: number } }).stagedGuardrailReview;
      if (stage.phase === "validate") { checks++; return { guardrailVerdict: { keepQuestions: [0], keepRequirements: [] } }; }
      reads++;
      return { ...empty(), questions: stage.batch === stage.batches ? [{ text: "Keep a receipt when retrying?", whyItMatters: "Recovery", evidenceIDs: [p.requirements[0]!.id],
        options: [{ label: "Keep", consequence: "Retain" }, { label: "Discard", consequence: "Remove" }] }] : [] };
    } }).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(result.status, "completed", result.diagnostic); const work = result.retrievalWork!.epicStages!;
    assert.equal(reads, work.batches); assert.equal(checks, work.batches);
    assert.equal(work.emptyCompletion, undefined); assert.equal(result.result!.questions.length, 1);
    assert.equal(result.discoveryMetrics!.epicProposals!.checksNotRequested, 0);
  } finally { store.close(); }
});

for (const outcome of ["stale", "cancelled"] as const) test(`an empty final discovery reply cannot publish after ${outcome}`, async () => {
  const store = new ProjectStore(":memory:"), controller = new AbortController();
  try {
    const p = sharedHeavy(store);
    const result = await new DiscoveryService(store, { async analyze(_p, { context }) {
      const stage = (context.data as { stagedGuardrailReview: { phase: string; batch: number; batches: number } }).stagedGuardrailReview;
      assert.equal(stage.phase, "discover");
      if (stage.batch === stage.batches) {
        if (outcome === "stale") store.note(p.id, p.revision, "Unrelated billing choice", "billing");
        else controller.abort();
      }
      return empty();
    } }).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false, signal: controller.signal });
    assert.equal(result.status, outcome, result.diagnostic); assert.equal(result.result, undefined);
    assert.deepEqual(store.get(p.id).questions, p.questions);
    if (outcome === "cancelled") {
      assert.equal(result.retrievalWork!.epicStages!.emptyCompletion, undefined); assert.equal(result.retrievalWork!.attempts, 1);
    } else {
      const current = store.get(p.id);
      const resumed = await new DiscoveryService(store, { async analyze() { assert.fail("Retained empty completion must not repeat inference"); } })
        .analyze(p.id, current.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
      assert.equal(resumed.status, "completed", resumed.diagnostic);
      assert.equal(resumed.retrievalWork!.epicStages!.emptyCompletion, "no-surviving-proposals");
    }
  } finally { store.close(); }
});

test("66 to 67 preserves paid legacy empty drafts and attempts through repeated reopen; future completion policies roll back", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "empty-discovery-upgrade-")), path = join(directory, "state.sqlite");
  let store = new ProjectStore(path);
  try {
    const p = sharedHeavy(store), task = planEpicReview(p, [], "orders").task!, batches = epicReviewBatches(p, task.review);
    const stages: EpicStages = { format: 1, planKey: epicBatchKey(batches), batches: batches.length, phase: "validate", nextBatch: 0,
      candidates: emptyEpicDraft(), receipts: batches.map((c, batch) => ({ phase: "discover", batch, attempts: 1,
        evidenceKey: retrievalEvidenceBasis(c).key, response: empty() })) };
    const job = store.beginJob(p.id, p.revision).job; store.claimJob(job.id, Date.now() + 60000);
    store.checkpointRetrieval(job.id, { format: 1, research: false, stages: [], attempts: 2, epicStages: stages }, batches[0]!.manifest);
    store.failJob(job.id, "interrupted", "Legacy empty draft awaiting checks");
    const original = store.getJob(job.id); store.close();
    let db = new Database(path); const payload = (db.prepare("SELECT payload FROM jobs WHERE id=?").get(job.id) as { payload: string }).payload;
    db.pragma("user_version = 66"); db.prepare("DELETE FROM migration_history WHERE version>66").run();
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify({ ...original, retrievalWork: { ...original.retrievalWork,
      epicStages: { ...stages, completionPolicy: "future-policy" } } }), job.id); db.close();
    assert.throws(() => new ProjectStore(path));
    db = new Database(path); assert.equal(db.pragma("user_version", { simple: true }), 66);
    assert.equal(db.prepare("SELECT 1 FROM migration_history WHERE version=67").get(), undefined);
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(payload, job.id); db.close();
    for (let reopen = 0; reopen < 2; reopen++) {
      store = new ProjectStore(path); assert.deepEqual(store.getJob(job.id), original); store.close();
    }
    store = new ProjectStore(path); let calls = 0;
    const result = await new DiscoveryService(store, { async analyze(_p, { context }) {
      assert.equal((context.data as { stagedGuardrailReview: { phase: string } }).stagedGuardrailReview.phase, "validate"); calls++;
      return { guardrailVerdict: { keepQuestions: [], keepRequirements: [] } };
    } }).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(result.status, "completed", result.diagnostic); assert.equal(calls, batches.length);
    assert.equal(result.retrievalWork!.epicStages!.completionPolicy, undefined);
    assert.equal(result.retrievalWork!.epicStages!.receipts[batches.length]!.attempts, 3);
    assert.deepEqual(result.retrievalWork!.epicStages!.receipts.slice(0, batches.length), stages.receipts);
    assert.deepEqual(store.getJob(job.id), original);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("staged time budget pauses without failure, retains an in-flight attempt and resumes only unfinished stages", async (t) => {
  const store = new ProjectStore(":memory:");
  try {
    const p = sharedHeavy(store); let calls = 0;
    t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
    const paused = await new DiscoveryService(store, { async analyze() {
      if (++calls === 3) t.mock.timers.tick(stagedRunDurationMs);
      return empty();
    } }).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    t.mock.timers.reset();
    assert.equal(paused.status, "interrupted", paused.diagnostic);
    assert.equal(paused.retrievalWork!.stagedRun!.paused, "time-limit");
    assert.equal(paused.retrievalWork!.epicStages!.receipts.length, 2);
    assert.equal(paused.retrievalWork!.attempts, 1); assert.equal(paused.leaseUntil, null);
    assert.match(paused.diagnostic!, /Paused—progress saved/); assert.deepEqual(store.get(p.id), p);
    const portable = decodePortable(renderWorkspace(p, emptyExecution(), continuationState(p, [paused], [], (revision) => store.get(p.id, revision))), p.model);
    assert.deepEqual(portable.continuation.jobs[0]!.retrievalWork, paused.retrievalWork);
    const future = structuredClone(paused.retrievalWork!) as unknown as { stagedRun: { format: number } };
    future.stagedRun.format = 2;
    assert.equal(retrievalWorkSchema.safeParse(future).success, false, "Unsupported future run metadata must not be silently stripped");
    const finished = await new DiscoveryService(store, { async analyze(_p, { context }) {
      const stage = (context.data as { stagedGuardrailReview: { phase: string; batch: number } }).stagedGuardrailReview;
      assert.ok(stage.phase !== "discover" || stage.batch >= 3, "Completed discovery stages must not replay");
      return stage.phase === "discover" ? empty() : { guardrailVerdict: { keepQuestions: [], keepRequirements: [] } };
    } }).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(finished.status, "completed", finished.diagnostic);
    assert.equal(finished.retrievalWork!.epicStages!.receipts[2]!.attempts, 2);
    assert.deepEqual(store.getJob(paused.id), paused);
  } finally { t.mock.timers.reset(); store.close(); }
});

test("staged drafts remain unpublished across an explicit action-budget pause, resume without replay, and are checked against later decisions", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "epic-stages-")), path = join(directory, "projects.sqlite");
  let store = new ProjectStore(path);
  try {
    const p = sharedHeavy(store), target = p.requirements.find((r) => r.epicID === "orders")!;
    const calls: string[] = [];
    const adapter = { async analyze(_p: Project, { context }: import("../service/discovery.js").DiscoveryOptions) {
      const stage = (context.data as { stagedGuardrailReview: { phase: string; batch: number; draft: Analysis } }).stagedGuardrailReview;
      assert.ok(stage); assert.ok(context.manifest.characters <= 72000);
      const label = `${stage.phase}-${stage.batch}`; assert.ok(!calls.includes(label), "Completed model calls must not repeat"); calls.push(label);
      if (stage.phase === "validate") return { guardrailVerdict: { keepQuestions: stage.batch === 2 ? [] : stage.draft.questions.map((_, i) => i), keepRequirements: [] } };
      return { ...empty(), questions: stage.batch === 1 ? [{ text: "Should a failed submission retain its receipt?", whyItMatters: "Recovery",
        evidenceIDs: [target.id], options: [{ label: "Keep", consequence: "Retain it" }, { label: "Discard", consequence: "Remove it" }] }] : [] };
    } };
    let job = await new DiscoveryService(store, adapter, { stagedLimits: { requests: 5, durationMs: 900000 } }).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders" });
    assert.equal(job.status, "interrupted", job.diagnostic); assert.match(job.diagnostic!, /Paused—progress saved/);
    assert.equal(job.retrievalWork!.epicStages!.receipts.length, 5);
    assert.equal(job.discoveryMetrics!.requests.length, 5, "Only this invocation's actual requests are measured");
    assert.ok(job.discoveryMetrics!.requests.every((request) => request.durationMs !== null));
    assert.deepEqual(store.get(p.id), p); assert.equal(job.result, undefined);
    const saved = structuredClone(job);
    store.close(); store = new ProjectStore(path);
    assert.deepEqual(store.getJob(saved.id), saved);
    const future = structuredClone(saved);
    (future.retrievalWork!.epicStages as unknown as { format: number }).format = 99;
    store.close(); const raw = new Database(path);
    raw.prepare("UPDATE jobs SET payload = ? WHERE id = ?").run(JSON.stringify(future), saved.id); raw.close();
    assert.throws(() => new ProjectStore(path));
    const retained = new Database(path);
    assert.equal((retained.prepare("SELECT payload FROM jobs WHERE id = ?").get(saved.id) as { payload: string }).payload, JSON.stringify(future));
    retained.prepare("UPDATE jobs SET payload = ? WHERE id = ?").run(JSON.stringify(saved), saved.id); retained.close();
    store = new ProjectStore(path);
    const plan = planEpicReview(p, store.epicReviewHistory(p.id), "orders");
    assert.equal(plan.task!.prior!.id, saved.id);
    job = await new DiscoveryService(store, adapter).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders" });
    assert.equal(job.status, "completed", job.diagnostic);
    assert.equal(job.retrievalWork!.epicStages!.phase, "complete");
    assert.equal(job.result!.questions.length, 0, "Later batch veto must remove the draft before publication");
    assert.equal(calls.length, job.retrievalWork!.epicStages!.batches + 2);
    assert.equal(job.retrievalWork!.epicStages!.emptyCompletion, "no-surviving-proposals");
    assert.equal(job.discoveryMetrics!.requests.length, calls.length - 5, "Resumed requests do not include earlier receipts");
    const diagnosticRuns = store.discoveryDiagnostics(p.id, [saved.id, job.id]).runs;
    assert.equal(diagnosticRuns[0]!.package, diagnosticRuns[1]!.package, "Report-local package handles correlate resumed jobs");
    assert.deepEqual(store.getJob(saved.id), saved, "Upgrade/retry must not overwrite prior response history");
    const current = store.get(p.id);
    assert.equal(current.questions.length, p.questions.length);
    assert.equal(planEpicReview(current, store.epicReviewHistory(p.id), "orders").tasks.find((t) => t.review.packageID === job.context!.epicReview!.packageID)!.state, "reviewed");
    const html = renderToStaticMarkup(createElement(GapExplorationStatus, { job, project: current }));
    assert.match(html, /No suggestions remain/); assert.doesNotMatch(html, /All parts have been checked/); assert.match(html, /View logs/);
    const corrupted = structuredClone(job.retrievalWork!.epicStages!); corrupted.receipts[0]!.evidenceKey = "0".repeat(64);
    assert.throws(() => validateEpicStages(p, job.context!.epicReview!, corrupted), /receipt evidence/);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

for (const failure of ["cancelled", "stale"] as const) test(`staged ${failure} response cannot publish; only valid stale drafts are retained`, async () => {
  const store = new ProjectStore(":memory:"); const controller = new AbortController();
  try {
    const p = sharedHeavy(store);
    const service = new DiscoveryService(store, { async analyze() {
      if (failure === "cancelled") controller.abort();
      else store.note(p.id, p.revision, "A new exact global constraint", "project");
      return empty();
    } });
    const job = await service.analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", signal: controller.signal });
    assert.equal(job.status, failure, job.diagnostic);
    assert.equal(job.retrievalWork!.attempts, failure === "stale" ? 0 : 1);
    assert.equal(job.retrievalWork!.epicStages!.receipts.length, failure === "stale" ? 1 : 0);
    assert.equal(job.result, undefined);
    assert.deepEqual(store.get(p.id).requirements, p.requirements);
    if (failure === "cancelled") assert.deepEqual(store.get(p.id), p);
    else assert.notEqual(planEpicReview(store.get(p.id), store.epicReviewHistory(p.id), "orders").task!.review.inputKey, job.context!.epicReview!.inputKey);
  } finally { store.close(); }
});

for (const stopAt of ["draft", "final"] as const) test(`staged epic ${stopAt} reply survives an unrelated edit and restart without repeated calls`, async () => {
  const directory = mkdtempSync(join(resolve(".reqwizit-state/tests"), "epic-late-reply-")), path = join(directory, "state.sqlite");
  let store = new ProjectStore(path);
  try {
    const p = sharedHeavy(store), seen = new Set<string>(); let edited = false;
    const adapter = { async analyze(_p: Project, { context }: import("../service/discovery.js").DiscoveryOptions) {
      const stage = (context.data as { stagedGuardrailReview: { phase: string; batch: number; batches: number } }).stagedGuardrailReview;
      const key = `${stage.phase}-${stage.batch}`; assert.ok(!seen.has(key), "Accepted original requests cannot repeat"); seen.add(key);
      if (!edited && (stopAt === "draft" || stage.phase === "validate" && stage.batch === stage.batches)) {
        edited = true; store.note(p.id, p.revision, "Independent billing choice", "billing");
      }
      return stage.phase === "discover" ? { ...empty(), questions: [{ text: "Keep a recoverable receipt?", whyItMatters: "Recovery", evidenceIDs: [p.requirements[0]!.id],
        options: [{ label: "Keep", consequence: "Retain" }, { label: "Discard", consequence: "Remove" }] }] }
        : { guardrailVerdict: { keepQuestions: stage.batch === stage.batches ? [] : [0], keepRequirements: [] } };
    } };
    const job = await new DiscoveryService(store, adapter).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders" });
    assert.equal(job.status, "stale", job.diagnostic); assert.equal(edited, true); assert.equal(job.result, undefined);
    const work = job.retrievalWork!.epicStages!;
    assert.equal(work.receipts.length, stopAt === "draft" ? 1 : work.batches * 2);
    validateEpicStages(p, job.context!.epicReview!, work);
    assert.deepEqual(store.get(p.id).requirements, p.requirements);
    store.close(); store = new ProjectStore(path); assert.deepEqual(store.getJob(job.id), job);
    const before = seen.size, current = store.get(p.id);
    const done = await new DiscoveryService(store, adapter).analyze(p.id, current.revision, { gapMode: "epic", focusEpicID: "orders" });
    assert.equal(done.status, "completed", done.diagnostic);
    if (stopAt === "final") assert.equal(seen.size, before, "Saved final verification needs no extra request");
    assert.deepEqual(done.retrievalWork!.epicStages!.receipts.slice(0, work.receipts.length), work.receipts);
    assert.deepEqual(store.getJob(job.id), job);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("malformed staged responses retain spent attempts and never publish partial drafts", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = sharedHeavy(store); let calls = 0;
    const service = new DiscoveryService(store, { async analyze() { calls++; return { guardrailVerdict: { keepQuestions: [99], keepRequirements: [] } }; } });
    for (let attempt = 1; attempt <= 3; attempt++) {
      const job = await service.analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders" });
      assert.equal(job.status, "failed"); assert.equal(job.retrievalWork!.attempts, attempt);
      assert.equal(job.retrievalWork!.epicStages!.receipts.length, 0);
      assert.deepEqual(store.get(p.id), p);
    }
    const task = planEpicReview(p, store.epicReviewHistory(p.id), "orders").tasks.find((t) => t.review.kind === "workflow")!;
    assert.equal(task.state, "blocked"); assert.equal(calls, 3);
  } finally { store.close(); }
});

test("staged publication resumes a saved final without calls and storage rejects unchecked drafts", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = sharedHeavy(store), target = p.requirements.find((r) => r.epicID === "orders")!;
    let calls = 0;
    const service = new DiscoveryService(store, { async analyze(_p, { context }) {
      calls++;
      const stage = (context.data as { stagedGuardrailReview: { phase: string; batch: number; draft: Analysis } }).stagedGuardrailReview;
      if (stage.phase === "validate") return { guardrailVerdict: { keepQuestions: stage.draft.questions.map((_, i) => i), keepRequirements: [] } };
      return { ...empty(), questions: stage.batch === 1 ? [{ text: "Which recovery receipt should be visible?", whyItMatters: "Observable recovery",
        evidenceIDs: [target.id], options: [{ label: "Original", consequence: "Retain original" }, { label: "New", consequence: "New receipt" }] }] : [] };
    } }, { stagedLimits: { requests: 6, durationMs: 900000 } });
    const partial = await service.analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders" });
    assert.match(partial.diagnostic!, /Paused/);
    const forged = store.beginJob(p.id, p.revision).job; store.claimJob(forged.id, Date.now() + 60000);
    store.checkpointRetrieval(forged.id, partial.retrievalWork!, partial.context!);
    assert.throws(() => store.finishJob(forged.id, partial.retrievalWork!.epicStages!.candidates), /Partial staged/);
    store.failJob(forged.id, "cancelled", "Test-only unchecked publication attempt");
    const finish = store.finishJob.bind(store);
    store.finishJob = () => { throw new Error("Simulated publication failure after saved staged final"); };
    const failed = await service.analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders" });
    assert.equal(failed.status, "failed"); assert.equal(failed.retrievalWork!.epicStages!.phase, "complete");
    assert.ok(failed.retrievalWork!.final); assert.deepEqual(store.get(p.id), p);
    const spent = calls;
    store.finishJob = finish;
    const recovered = await service.analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders" });
    assert.equal(recovered.status, "completed", recovered.diagnostic); assert.equal(calls, spent);
    assert.equal(recovered.result!.questions.length, 1);
    assert.equal(store.get(p.id).questions.length, p.questions.length + 1);
    assert.deepEqual(store.get(p.id).sources, p.sources);
    assert.deepEqual(store.getJob(failed.id), failed);
  } finally { store.close(); }
});

test("staged partition retains distributed requirements, confirmations, answered questions and human answers", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = sharedHeavy(store);
    for (let i = 0; i < 20; i++) {
      p.questions.push({ id: `q-global-${i}`, epicID: "project", text: `Which global decision ${i} applies?`, whyItMatters: "Exact context",
        status: "answered", sourceID: `a-global-${i}`, evidenceIDs: [p.sources[0]!.id],
        options: [{ label: "Retain", consequence: "Retain the evidence" }, { label: "Remove", consequence: "Remove the evidence" }] });
      p.sources.push({ id: `a-global-${i}`, epicID: "project", kind: "answer", questionID: `q-global-${i}`, text: `Retain ${i}\r\nDo not infer permission to delete.` });
      p.requirements.push({ id: `r-global-${i}`, epicID: "project", status: "accepted", statement: `Exact global behavior ${i}: ${digest(i)}`,
        rationale: "Original decision", sourceIDs: [`a-global-${i}`, `c-global-${i}`], acceptance: [`Recovery ${i} retains the exact receipt`] });
      p.sources.push({ id: `c-global-${i}`, epicID: "project", kind: "confirmation", requirementID: `r-global-${i}`, text: `Human approval ${i}: retain this exact wording and evidence.` });
    }
    const before = structuredClone(p), task = planEpicReview(p, [], "orders").tasks.find((t) => t.review.kind === "workflow")!;
    assert.equal(task.state, "pending");
    const contexts = epicReviewBatches(p, task.review), ids = new Set(contexts.flatMap((c) => c.manifest.includedIDs));
    for (let i = 0; i < 20; i++) for (const prefix of ["q", "a", "r", "c"]) assert.ok(ids.has(`${prefix}-global-${i}`));
    for (const c of contexts) {
      const prompt = discoveryPrompt(p, c, false);
      assert.match(prompt, /STAGED|one exact decision batch|one exact guardrail batch/i);
      assert.ok(c.manifest.characters <= 54000);
    }
    assert.deepEqual(p, before);
  } finally { store.close(); }
});
/** Reproduce saved policy identities independently, without rewriting evidence. */
function legacyContext(p: Project, recordIDs: string[], epicID = "orders", epicIDs = [epicID], kind: EpicReview["kind"] = "workflow", contextPolicy?: EpicReview["contextPolicy"]) {
  recordIDs = recordIDs.slice().sort();
  const records = [...p.requirements, ...p.questions, ...p.sources].filter((r) => recordIDs.includes(r.id));
  const evidence = gapEvidence(p);
  const semantic = digest({ version: "epic-workflow-v1", kind, epicIDs,
    evidence: records.map((r) => [r.id, evidence(kind === "workflow" ? { ...r, epicID } : r).inputKey]).sort(),
    epics: p.epics.filter((e) => epicIDs.includes(e.id)).map((e) => ({ id: e.id, purpose: e.purpose, dependencies: e.dependencies })),
    research: p.research.filter((r) => epicIDs.includes(r.epicID)) });
  const review: EpicReview = { format: 1, epicID, epicIDs, kind, recordIDs, inputKey: semantic, packageID: digest({ kind, epicIDs, recordIDs }),
    ...(contextPolicy ? { contextPolicy } : {}) };
  const context = epicReviewContext(p, review);
  review.inputKey = digest({ semantic, exact: retrievalEvidenceBasis(context).key });
  return context;
}

function saveLegacyFinal(store: ProjectStore, p: Project, context: ReturnType<typeof legacyContext>, completed = true) {
  const job = store.beginJob(p.id, p.revision).job; store.claimJob(job.id, Date.now() + 60000);
  store.checkpointRetrieval(job.id, { format: 1, research: false, stages: [], attempts: 1,
    final: { contextKey: retrievalContextKey(context), evidenceBasis: retrievalEvidenceBasis(context), revision: p.revision, output: empty() } }, context.manifest);
  if (completed) return store.finishJob(job.id, empty());
  store.failJob(job.id, "failed", "Interrupted after legacy final checkpoint");
  return store.getJob(job.id);
}

function behaviorHeavy(p: Project, characters = 12000) {
  for (const [index, r] of p.requirements.filter((r) => r.epicID === "orders").entries()) {
    r.statement = Array.from({ length: Math.ceil(characters / 64) }, (_, n) => createHash("sha256").update(`behavior-${index}-${n}`).digest("hex")).join("").slice(0, characters);
  }
  return p;
}

test("current-spec upgrade retains headroom completed checks, exhausted attempts and unpublished finals across repeated reopen", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  for (const outcome of ["completed", "exhausted", "final"] as const) {
    const directory = mkdtempSync(join(root, "current-spec-upgrade-")), path = join(directory, "projects.sqlite");
    let store = new ProjectStore(path);
    try {
      const p = seed(store, 1), ids = p.requirements.filter((r) => r.epicID === "orders").map((r) => r.id);
      const context = legacyContext(p, ids, "orders", ["orders"], "workflow", "headroom-v1");
      let saved;
      if (outcome === "exhausted") {
        const job = store.beginJob(p.id, p.revision).job; store.claimJob(job.id, Date.now() + 60000);
        store.checkpointRetrieval(job.id, { format: 1, research: false, stages: [], attempts: 3 }, context.manifest);
        store.failJob(job.id, "failed", "Three headroom-policy attempts spent"); saved = store.getJob(job.id);
      } else saved = saveLegacyFinal(store, p, context, outcome === "completed");
      for (let reopen = 0; reopen < 2; reopen++) {
        store.close(); store = new ProjectStore(path);
        const current = store.get(p.id), plan = planEpicReview(current, store.epicReviewHistory(p.id), "orders");
        const retained = plan.tasks.find((t) => t.review.packageID === context.manifest.epicReview!.packageID)!;
        assert.equal(retained.review.contextPolicy, "headroom-v1");
        assert.equal(retained.review.inputKey, context.manifest.epicReview!.inputKey);
        assert.equal(retained.state, outcome === "completed" ? "reviewed" : outcome === "exhausted" ? "blocked" : "pending");
        assert.deepEqual(store.getJob(saved.id), saved);
      }
      if (outcome === "final") {
        const recovered = await new DiscoveryService(store, { async analyze() { assert.fail("Saved headroom final must not replay"); } })
          .analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders" });
        assert.equal(recovered.status, "completed", recovered.diagnostic);
        assert.equal(recovered.context!.epicReview!.contextPolicy, "headroom-v1");
      }
    } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
  }
});

test("fresh workflow packages target 72k after early optimization and reserve actual evidence headroom", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = behaviorHeavy(seed(store, 6)), before = structuredClone(p);
    const ids = p.requirements.filter((r) => r.epicID === "orders").map((r) => r.id);
    const legacy = legacyContext(p, ids);
    assert.ok(legacy.manifest.characters > 72000 && legacy.manifest.characters < 96000);
    const plan = planEpicReview(p, [], "orders"), workflows = plan.tasks.filter((t) => t.review.kind === "workflow");
    assert.equal(workflows.length, 2);
    assert.deepEqual(new Set(workflows.flatMap((t) => t.review.recordIDs)), new Set(ids));
    for (const t of workflows) {
      assert.equal(t.review.contextPolicy, "current-spec-v1");
      const b = t.context!.manifest.epicContextBudget!;
      assert.equal(b.characters, JSON.stringify(t.context!.data).length);
      assert.ok(b.characters <= 72000); assert.ok(b.headroom >= 24000);
      assert.equal(b.evidenceReserve, 24000); assert.equal(b.aboveTarget, false);
    }
    assert.equal(plan.report.contextBudget!.aboveTarget, 0);
    const mock = { id: "budget", projectID: p.id, expectedRevision: p.revision, status: "running" as const,
      model: p.model, leaseUntil: null, context: workflows[0]!.context!.manifest, epicReviewReport: plan.report };
    const html = renderToStaticMarkup(createElement(GapExplorationStatus, { job: mock, project: p }));
    assert.match(html, /View logs/); assert.doesNotMatch(html, /headroom/);
    assert.equal(JSON.parse(projectLogs([mock], [])[0]!.detail).context.epicContextBudget.evidenceReserve, 24000);
    const emptyScope = renderToStaticMarkup(createElement(GapExplorationStatus, { job: { ...mock, context: undefined,
      epicReviewReport: { ...plan.report, total: 0, reviewed: 0, pending: 0, waiting: 0, blocked: 0, blockers: [],
        contextBudget: { target: 72000, hardLimit: 96000, largestPackage: 0, aboveTarget: 0 } } }, project: p }));
    assert.match(emptyScope, /No groups in this review scope/); assert.doesNotMatch(emptyScope, /No context packages fit/);
    const reduced = renderToStaticMarkup(createElement(GapExplorationStatus, { job: { ...mock, context: { ...mock.context, characters: 95000,
      epicContextBudget: { format: 1, target: 72000, hardLimit: 96000, characters: 95000, headroom: 1000, evidenceReserve: 1000, aboveTarget: true } } }, project: p }));
    assert.match(reduced, /View logs/); assert.doesNotMatch(reduced, /headroom/);
    const reducedLog = JSON.parse(projectLogs([{ ...mock, context: { ...mock.context, characters: 95000, epicContextBudget: { format: 1, target: 72000, hardLimit: 96000, characters: 95000, headroom: 1000, evidenceReserve: 1000, aboveTarget: true } } }], [])[0]!.detail);
    assert.equal(reducedLog.context.epicContextBudget.headroom, 1000); assert.equal(reducedLog.context.epicContextBudget.aboveTarget, true);
    assert.deepEqual(p, before);
  } finally { store.close(); }
});

test("optimization chooses the smaller measured representation instead of adding snapshot encoding overhead", () => {
  const store = new ProjectStore(":memory:");
  try {
    let p = seed(store, 1); const target = p.requirements.find((r) => r.epicID === "orders")!;
    p = store.review(p.id, p.revision, target.id, "accepted", "");
    const task = planEpicReview(p, [], "orders").tasks.find((t) => t.review.kind === "workflow")!;
    assert.equal(task.review.contextPolicy, "current-spec-v1");
    assert.ok(!JSON.stringify(task.context!.data).includes("reviewSnapshotEncoding"));
    const approval = p.sources.find((s) => s.kind === "confirmation")!;
    assert.ok(JSON.stringify(task.context!.data).includes(JSON.stringify(approval.text)));
    assert.ok(task.context!.manifest.epicContextBudget!.headroom >= 24000);
  } finally { store.close(); }
});

test("growing answers and explicit file loads use the buffer without dropping human evidence or raising the hard cap", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = behaviorHeavy(seed(store, 6));
    p.sources.push({ id: "new-human-note", kind: "note", epicID: "orders", text: "Human recovery exception: " + "x".repeat(4000) });
    p.sources.push({ id: "new-answer", kind: "answer", epicID: "orders", questionID: "new-question", text: "Keep rejected attempts until the owner explicitly removes them.\r\n" });
    p.questions.push({ id: "new-question", epicID: "orders", status: "answered", sourceID: "new-answer", text: "How long should rejected attempts remain?", whyItMatters: "Retention boundary",
      evidenceIDs: [p.sources[0]!.id], options: [{ label: "Keep", consequence: "Retain attempts" }, { label: "Remove", consequence: "Discard attempts" }] });
    p.sources.push({ id: "deferred-file", kind: "workspace", epicID: "orders", text: Array.from({ length: 600 }, (_, i) => digest(`file-${i}`)).join("") });
    p.requirements.filter((r) => r.epicID === "orders").forEach((r) => r.sourceIDs.push("deferred-file", "new-answer"));
    const before = structuredClone(p), plan = planEpicReview(p, [], "orders");
    const task = plan.tasks.find((t) => t.review.kind === "workflow")!;
    assert.ok(task.context!.manifest.characters <= 72000);
    assert.ok(task.context!.manifest.includedIDs.includes("new-human-note"));
    assert.ok(task.context!.manifest.includedIDs.includes("new-answer")); assert.ok(task.context!.manifest.includedIDs.includes("new-question"));
    assert.ok(!task.context!.manifest.includedIDs.includes("deferred-file"));
    const loaded = epicReviewContext(p, task.review, ["deferred-file"], true);
    assert.ok(loaded.manifest.characters <= 96000);
    assert.ok(loaded.manifest.includedIDs.includes("new-human-note")); assert.ok(loaded.manifest.includedIDs.includes("deferred-file"));
    assert.equal(loaded.manifest.epicContextBudget!.headroom, 96000 - loaded.manifest.characters);
    assert.deepEqual(p, before);
    p.sources.find((s) => s.id === "deferred-file")!.text += Array.from({ length: 1600 }, (_, i) => digest(`extra-${i}`)).join("");
    assert.throws(() => epicReviewContext(p, task.review, ["deferred-file"], true), ContextBudgetError);
  } finally { store.close(); }
});

test("compatible legacy completed packages remain intact instead of being split for the new target", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 6), ids = p.requirements.filter((r) => r.epicID === "orders").map((r) => r.id);
    const context = legacyContext(p, ids), completed = saveLegacyFinal(store, p, context);
    const snapshot = store.get(p.id), plan = planEpicReview(snapshot, store.epicReviewHistory(p.id), "orders");
    const task = plan.tasks.find((t) => t.review.packageID === context.manifest.epicReview!.packageID)!;
    assert.equal(task.state, "reviewed"); assert.equal(task.review.contextPolicy, undefined);
    assert.equal(task.review.inputKey, context.manifest.epicReview!.inputKey);
    assert.deepEqual(store.getJob(completed.id), completed);
    const changed = store.note(p.id, snapshot.revision, "New human constraint: retain failed submission receipts.", "orders");
    const reopened = planEpicReview(changed, store.epicReviewHistory(p.id), "orders");
    const current = reopened.tasks.filter((t) => t.review.kind === "workflow" && t.review.recordIDs.some((id) => ids.includes(id)));
    assert.ok(current.length > 0);
    assert.ok(current.every((t) => t.state === "pending" && t.review.contextPolicy === "current-spec-v1"));
    assert.ok(current.every((t) => t.review.inputKey !== context.manifest.epicReview!.inputKey));
    assert.deepEqual(store.getJob(completed.id), completed);
  } finally { store.close(); }
});

test("legacy unpublished finals recover without model replay after the policy changes", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 1), target = p.requirements.find((r) => r.epicID === "orders")!;
    const context = legacyContext(p, [target.id]), failed = saveLegacyFinal(store, p, context, false);
    const recovered = await new DiscoveryService(store, { async analyze() { assert.fail("Recover the exact legacy final, not a newly optimized model call"); } })
      .analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders" });
    assert.equal(recovered.status, "completed", recovered.diagnostic);
    assert.equal(recovered.context!.epicReview!.contextPolicy, undefined);
    assert.equal(recovered.retrievalWork!.attempts, 1);
    assert.deepEqual(store.getJob(failed.id), failed);
  } finally { store.close(); }
});

test("compatible legacy split children are not recombined by early file optimization", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 2), targets = p.requirements.filter((r) => r.epicID === "orders");
    // A saved legacy child is valid even though today's early deferral could
    // prepare the parent as one package. Its successful call must survive.
    const old = legacyContext(p, [targets[0]!.id]);
    const job = saveLegacyFinal(store, p, old), snapshot = store.get(p.id);
    const plan = planEpicReview(snapshot, store.epicReviewHistory(p.id), "orders");
    assert.equal(plan.tasks.find((t) => t.review.packageID === old.manifest.epicReview!.packageID)!.state, "reviewed");
    assert.ok(plan.tasks.filter((t) => t.review.kind === "workflow" && t.state === "pending").every((t) => !t.review.recordIDs.includes(targets[0]!.id)));
    assert.deepEqual(store.getJob(job.id), job);
  } finally { store.close(); }
});

test("legacy boundary children with overlapping counterpart records retain both completed checks", () => {
  const store = new ProjectStore(":memory:");
  try {
    let p = seed(store, 4);
    const billing = p.requirements.find((r) => r.epicID === "billing")!;
    const orders = p.requirements.filter((r) => r.epicID === "orders").sort((a, b) => a.id.localeCompare(b.id));
    const saved = [];
    for (const order of orders.slice(0, 2)) {
      saved.push(saveLegacyFinal(store, p, legacyContext(p, [billing.id, order.id], "billing", ["billing", "orders"], "boundary")));
      p = store.get(p.id);
    }
    const plan = planEpicReview(p, store.epicReviewHistory(p.id), "orders");
    for (const j of saved) assert.equal(plan.tasks.find((t) => t.review.packageID === j.context!.epicReview!.packageID)!.state, "reviewed");
    for (const task of plan.tasks.filter((t) => t.review.kind === "boundary")) {
      assert.equal(new Set(task.review.recordIDs.map((id) => p.requirements.find((r) => r.id === id)!.epicID)).size, 2);
    }
    assert.equal(new Set(plan.tasks.map((t) => t.review.packageID)).size, plan.tasks.length);
    assert.deepEqual(new Set(plan.tasks.filter((t) => t.review.kind === "boundary").flatMap((t) => t.review.recordIDs)), new Set([billing.id, ...orders.map((r) => r.id)]));
  } finally { store.close(); }
});

test("legacy above-target completion and spent attempts survive policy upgrade, retry and repeated reopen", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "headroom-upgrade-")), path = join(directory, "projects.sqlite");
  let store = new ProjectStore(path);
  try {
    const p = behaviorHeavy(seed(store, 6));
    p.epics.find((e) => e.id === "billing")!.dependencies = [];
    // Curate the older binary's exact saved snapshot; no model calls create it.
    store.close(); const db = new Database(path);
    db.transaction(() => {
      db.prepare("UPDATE projects SET payload = ? WHERE id = ?").run(JSON.stringify(p), p.id);
      db.prepare("UPDATE revisions SET payload = ? WHERE project_id = ? AND revision = ?").run(JSON.stringify(p), p.id, p.revision);
    })(); db.close(); store = new ProjectStore(path);
    const old = legacyContext(p, p.requirements.filter((r) => r.epicID === "orders").map((r) => r.id));
    assert.ok(old.manifest.characters > 72000 && old.manifest.characters <= 96000);
    const completed = saveLegacyFinal(store, p, old);
    const snapshot = store.get(p.id), billing = snapshot.requirements.find((r) => r.epicID === "billing")!;
    const exhaustedContext = legacyContext(snapshot, [billing.id], "billing");
    const exhaustedJob = store.beginJob(p.id, snapshot.revision).job; store.claimJob(exhaustedJob.id, Date.now() + 60000);
    store.checkpointRetrieval(exhaustedJob.id, { format: 1, research: false, stages: [], attempts: 3 }, exhaustedContext.manifest);
    store.failJob(exhaustedJob.id, "failed", "Three legacy attempts already spent");
    const exhausted = store.getJob(exhaustedJob.id);
    for (let reopen = 0; reopen < 2; reopen++) {
      store.close(); store = new ProjectStore(path);
      assert.deepEqual(store.get(p.id), snapshot);
      const plan = planEpicReview(snapshot, store.epicReviewHistory(p.id), undefined, [], (revision) => store.get(p.id, revision));
      assert.equal(plan.task, undefined);
      assert.equal(plan.tasks.find((t) => t.review.packageID === old.manifest.epicReview!.packageID)!.state, "reviewed");
      assert.equal(plan.tasks.find((t) => t.review.packageID === exhaustedContext.manifest.epicReview!.packageID)!.state, "blocked");
      const idle = await new DiscoveryService(store, { async analyze() { assert.fail("An optimization upgrade must not repeat completed or exhausted model calls"); } })
        .analyze(p.id, snapshot.revision, { gapMode: "epic" });
      assert.equal(idle.status, "completed"); assert.equal(idle.epicReviewReport!.modelCalls, 0);
      assert.equal(idle.epicReviewReport!.contextBudget!.aboveTarget, 1);
      assert.deepEqual(store.getJob(completed.id), completed); assert.deepEqual(store.getJob(exhausted.id), exhausted);
    }
    for (const field of ["contextPolicy", "epicContextBudget"] as const) {
      const future = structuredClone(completed);
      if (field === "contextPolicy") (future.context!.epicReview as unknown as { contextPolicy: string }).contextPolicy = "headroom-v99";
      else (future.context as unknown as { epicContextBudget: unknown }).epicContextBudget = { format: 99 };
      store.close(); const raw = new Database(path);
      raw.prepare("UPDATE jobs SET payload = ? WHERE id = ?").run(JSON.stringify(future), completed.id); raw.close();
      store = new ProjectStore(path); assert.throws(() => store.getJob(completed.id)); store.close();
      const check = new Database(path);
      assert.equal((check.prepare("SELECT payload FROM jobs WHERE id = ?").get(completed.id) as { payload: string }).payload, JSON.stringify(future));
      check.prepare("UPDATE jobs SET payload = ? WHERE id = ?").run(JSON.stringify(completed), completed.id); check.close();
      store = new ProjectStore(path);
    }
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("epic packages combine lenses, bound related records, and schedule dependency boundaries after workflows", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store), before = structuredClone(p), plan = planEpicReview(p, []);
    assert.equal(plan.tasks.filter((t) => t.review.kind === "workflow" && t.review.epicID === "orders").length, 2);
    assert.ok(plan.tasks.every((t) => t.review.recordIDs.length <= 6));
    assert.equal(plan.tasks.at(-1)!.review.kind, "boundary");
    assert.ok(plan.tasks.filter((t) => t.review.kind === "boundary").every((t) => t.review.epicIDs.includes("billing") && t.review.epicIDs.includes("orders")));
    const focused = planEpicReview(p, [], "orders");
    assert.ok(focused.tasks.filter((t) => t.review.kind === "workflow").every((t) => t.review.epicID === "orders"));
    assert.ok(focused.tasks.some((t) => t.review.kind === "boundary"));
    assert.equal(focused.task!.context!.manifest.gapExploration, undefined);
    const wire = JSON.stringify(focused.task!.context!.data);
    assert.match(wire, /failures\/recovery/); assert.match(wire, /acceptance boundaries together/);
    assert.deepEqual(p, before);
  } finally { store.close(); }
});

test("new unanswered questions do not regroup or block independent workflow and boundary packages", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 18);
    for (const [index, r] of p.requirements.entries()) r.id = `r-${String(index).padStart(2, "0")}`;
    const before = planEpicReview(p, [], "orders");
    const first = before.task!.review;
    for (const [index, id] of ["r-06-a", "r-12-a", "r-17-a"].entries()) p.questions.push({ id, epicID: "orders", text: `Clarify first workflow decision ${index}?`, whyItMatters: "Resolve a specific uncertainty", status: "pending", evidenceIDs: [...first.recordIDs, p.sources[0]!.id],
      options: [{ label: "Keep", consequence: "Preserve behavior" }, { label: "Change", consequence: "Revise behavior" }] });
    const after = planEpicReview(p, [], "orders");
    for (const original of before.tasks.filter((t) => !t.review.recordIDs.some((id) => first.recordIDs.includes(id)))) {
      const current = after.tasks.find((t) => t.review.packageID === original.review.packageID);
      assert.ok(current, `Independent ${original.review.kind} package was displaced by unanswered questions`);
      assert.equal(current.review.inputKey, original.review.inputKey, "Independent saved check identities remain reusable");
      assert.equal(current.state, "pending");
    }
    assert.equal(after.tasks.find((t) => t.review.packageID === first.packageID)!.state, "waiting");
    assert.ok(after.task!.review.recordIDs.every((id) => !first.recordIDs.includes(id)));
    assert.equal(decisionAvailability(p, after.task!.review.recordIDs, []).state, "waiting", "Discovery must not weaken the separate conservative approval gate");
    for (const question of p.questions) question.epicID = "project";
    assert.equal(planEpicReview(p, [], "orders").task, undefined, "Explicit project-wide questions must not be treated as other-workflow uncertainty");
    for (const question of p.questions) question.epicID = "orders";
    for (const question of p.questions) question.evidenceIDs = [p.sources[0]!.id];
    assert.equal(planEpicReview(p, [], "orders").task, undefined, "Source-only questions without an explicit workflow target remain conservative blockers");
  } finally { store.close(); }
});

test("targeted epic review continues past three grounded questions in the same epic", async () => {
  const store = new ProjectStore(":memory:");
  let queue: DiscoveryQueue | undefined;
  try {
    const p = seed(store, 24); let calls = 0;
    const reviewed = new Set<string>();
    queue = new DiscoveryQueue(new DiscoveryService(store, { async analyze(_project, { context }) {
      const review = context.manifest.epicReview!;
      assert.equal(review.epicID, "orders");
      assert.ok(review.recordIDs.every((id) => !reviewed.has(id)), "Do not replay a workflow waiting on its questions");
      review.recordIDs.forEach((id) => reviewed.add(id));
      calls++;
      return { ...empty(), questions: Array.from({ length: 3 }, (_, index) => ({ text: `Workflow ${calls} decision ${index}?`, epicID: "orders", whyItMatters: "Resolve the package's own uncertainty", evidenceIDs: [...review.recordIDs, p.sources[0]!.id],
        options: [{ label: "Keep", consequence: "Preserve behavior" }, { label: "Change", consequence: "Revise behavior" }] })) };
    } }));
    queue.resume(p.id, { gapMode: "epic", focusEpicID: "orders", questionTarget: 10, research: false });
    for (let i = 0; i < 1000 && queue.isActive(p.id); i++) await new Promise<void>((resolve) => setTimeout(resolve, 20));
    assert.equal(queue.isActive(p.id), false);
    assert.equal(store.get(p.id).questions.length, 12, queue.progress(p.id).join("\n"));
    assert.equal(reviewed.size, 24);
    assert.equal(calls, 4);
    assert.match(queue.progress(p.id).join("\n"), /Question target reached: 12 pending \(target 10\)/);
  } finally { await queue?.close(); store.close(); }
});

test("targeted review saves an evidence blocker and continues independent packages", async () => {
  const store = new ProjectStore(":memory:"); let queue: DiscoveryQueue | undefined;
  try {
    const p = seed(store, 18); let calls = 0;
    const first = planEpicReview(p, [], "orders").task!.review;
    queue = new DiscoveryQueue(new DiscoveryService(store, { async analyze(_p, { context }) {
      calls++;
      if (calls === 1) return { reviewBlocked: { reason: "Need exact external settlement evidence." } };
      assert.notEqual(context.manifest.epicReview!.packageID, first.packageID);
      return { ...empty(), questions: [{ text: "Which recovery policy should this workflow use?", epicID: "orders", whyItMatters: "Resolve intended recovery", evidenceIDs: context.manifest.epicReview!.recordIDs,
        options: [{ label: "Retry", consequence: "Attempt recovery" }, { label: "Stop", consequence: "Request intervention" }] }] };
    } }));
    queue.resume(p.id, { gapMode: "epic", focusEpicID: "orders", questionTarget: 1 });
    for (let i = 0; i < 1000 && queue.isActive(p.id); i++) await new Promise<void>((resolve) => setTimeout(resolve, 20));
    assert.equal(queue.isActive(p.id), false);
    assert.equal(calls, 2, queue.progress(p.id).join("\n"));
    assert.equal(store.get(p.id).questions.length, 1);
    const blocked = store.epicReviewHistory(p.id)[0]!;
    assert.equal(blocked.status, "completed"); assert.equal(blocked.result, undefined);
    assert.equal(blocked.retrievalWork!.attempts, 1); assert.equal(blocked.retrievalWork!.final, undefined);
    assert.equal(blocked.epicReviewReport!.reviewed, 0);
    const plan = planEpicReview(store.get(p.id), store.jobs(p.id), "orders");
    assert.equal(plan.tasks.find((t) => t.review.packageID === first.packageID)!.state, "blocked");
    assert.equal(plan.report.blockers[0]!.reason, "Need exact external settlement evidence.");
    assert.match(queue.progress(p.id).join("\n"), /Continuing independent eligible packages/);
  } finally { await queue?.close(); store.close(); }
});

for (const mode of ["blocked", "failure", "malformed", "cancelled"] as const) test(`targeted review stops safely with ${mode} outcomes`, async () => {
  const store = new ProjectStore(":memory:"); let queue: DiscoveryQueue | undefined;
  try {
    const p = seed(store, 18); let calls = 0;
    const packageCount = planEpicReview(p, [], "orders").tasks.length;
    queue = new DiscoveryQueue(new DiscoveryService(store, { async analyze() {
      calls++;
      if (mode === "failure") throw new Error("Connection unavailable");
      if (mode === "malformed") return { reviewBlocked: { reason: 42 } };
      if (mode === "cancelled") queue!.stop(p.id);
      return { reviewBlocked: { reason: "Missing exact factual evidence." } };
    } }));
    queue.resume(p.id, { gapMode: "epic", focusEpicID: "orders", questionTarget: 1 });
    for (let i = 0; i < 1000 && queue.isActive(p.id); i++) await new Promise<void>((resolve) => setTimeout(resolve, 20));
    assert.equal(queue.isActive(p.id), false);
    assert.deepEqual(store.get(p.id), p);
    assert.equal(calls, mode === "blocked" ? packageCount : 1, queue.progress(p.id).join("\n"));
    if (mode === "blocked") {
      assert.match(queue.progress(p.id).join("\n"), /Gap exploration blocked: all/);
      assert.equal(planEpicReview(p, store.jobs(p.id), "orders").report.blocked, packageCount);
    } else assert.equal(store.epicReviewHistory(p.id).at(-1)!.status, mode === "cancelled" ? "cancelled" : "failed");
  } finally { await queue?.close(); store.close(); }
});

test("evidence-blocked continuation does not exceed the ten-package run ceiling", async () => {
  const store = new ProjectStore(":memory:"); let queue: DiscoveryQueue | undefined;
  try {
    const p = seed(store, 70); let calls = 0;
    queue = new DiscoveryQueue(new DiscoveryService(store, { async analyze() { calls++; return { reviewBlocked: { reason: "Missing exact external contract." } }; } }));
    queue.resume(p.id, { gapMode: "epic", focusEpicID: "orders", questionTarget: 1 });
    for (let i = 0; i < 1000 && queue.isActive(p.id); i++) await new Promise<void>((resolve) => setTimeout(resolve, 20));
    assert.equal(queue.isActive(p.id), false); assert.equal(calls, 10);
    assert.match(queue.progress(p.id).join("\n"), /stopped after 10 packages/);
    assert.ok(planEpicReview(p, store.jobs(p.id), "orders").task, "Independent pending work must not be called reviewed or blocked by the run ceiling");
    assert.deepEqual(store.get(p.id), p);
  } finally { await queue?.close(); store.close(); }
});

test("large-catalog structural comparison reduces fragmented checks without omitting target records", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 1), template = p.requirements[0]!;
    p.epics.find((e) => e.id === "billing")!.dependencies = [];
    p.requirements = Array.from({ length: 600 }, (_, i) => ({ ...template, id: `order-${String(i).padStart(4, "0")}`,
      statement: `Order workflow behavior ${i}`, acceptance: [`Order behavior ${i} has an observable result`] }));
    const legacy = gapBacklog(p, [], "orders"), plan = planEpicReview(p, [], "orders");
    assert.equal(legacy.length, 1800); assert.equal(plan.tasks.length, 100);
    assert.deepEqual(new Set(plan.tasks.flatMap((t) => t.review.recordIDs)), new Set(p.requirements.map((r) => r.id)));
    for (const task of plan.tasks) {
      assert.ok(task.context!.manifest.includedIDs.includes(p.sources[0]!.id));
      assert.ok(task.review.recordIDs.every((id) => task.context!.manifest.includedIDs.includes(id)));
      assert.ok(task.context!.manifest.characters <= 96000);
    }
    console.log(JSON.stringify({ comparison: "structural-only-no-semantic-or-live-cost-claim", requirements: 600,
      legacyRecordLensTasks: legacy.length, candidateWorkflowPackages: plan.tasks.length, omittedTargets: 0 }));
  } finally { store.close(); }
});

test("local preparation includes exact linked files, human evidence and linked answered questions without search calls", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 1), target = p.requirements[0]!;
    p.sources.push({ id: "order-file", epicID: "orders", kind: "workspace", text: "Exact saved order observation\r\n" });
    target.sourceIDs.push("order-file");
    p.questions.push({ id: "answered", epicID: "orders", text: "Retain rejected attempts?", whyItMatters: "Recovery", options: [{ label: "Yes", consequence: "Retained" }, { label: "No", consequence: "Not retained" }], status: "answered", sourceID: "answer", evidenceIDs: [target.id], category: "failures" });
    p.sources.push({ id: "answer", epicID: "orders", kind: "answer", questionID: "answered", text: "Yes, retain every attempt.\r\n" });
    const context = planEpicReview(p, [], "orders").task!.context!;
    for (const id of [target.id, "order-file", "answered", "answer", p.sources[0]!.id]) assert.ok(context.manifest.includedIDs.includes(id), id);
    const wire = JSON.stringify(context.data);
    assert.ok(wire.includes(JSON.stringify(p.sources.at(-1)!.text)));
    assert.ok(wire.includes(JSON.stringify(p.sources.find((s) => s.id === "order-file")!.text)));
    const prompt = discoveryPrompt(p, context);
    assert.match(prompt, /EPIC WORKFLOW REVIEW/); assert.match(prompt, /reviewBlocked/);
    const schema = JSON.parse(prompt.split("Schema: ")[1]!.split("\nWorking context")[0]!);
    assert.ok(!JSON.stringify(schema).includes('"searchEvidence"'));
  } finally { store.close(); }
});

test("scene path mentions do not load unlinked scripts, but explicit source links load their exact evidence", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 1), target = p.requirements[0]!;
    target.statement = "Attach scripts/Main.cs to scenes/Main.tscn";
    target.rationale = "Script behavior and transitions are unknown.";
    p.sources.push({ id: "scene", epicID: "orders", kind: "workspace", text: '[ext_resource type="Script" path="res://scripts/Main.cs" id="1"]\n[node name="Main"]\nscript = ExtResource("1")' },
      { id: "script", epicID: "orders", kind: "workspace", text: "// Exact saved script\r\npublic override void _Ready() { ShowTitle(); }\r\n" });
    target.sourceIDs.push("scene");
    const before = planEpicReview(p, [], "orders").task!.context!;
    assert.ok(before.manifest.includedIDs.includes("scene"));
    assert.ok(!before.manifest.includedIDs.includes("script"));
    target.sourceIDs.push("script");
    const after = planEpicReview(p, [], "orders").task!.context!;
    assert.ok(after.manifest.includedIDs.includes("script"));
    assert.ok(JSON.stringify(after.data).includes(JSON.stringify(p.sources.at(-1)!.text)));
  } finally { store.close(); }
});

test("explicitly unknown startup intent supports a grounded question without claiming unseen code behavior", async () => {
  const store = new ProjectStore(":memory:");
  try {
    let p = seed(store, 1);
    p = store.note(p.id, p.revision, "Only the script attachment is defined. Intended startup behavior and transitions are unknown.", "orders");
    const job = await new DiscoveryService(store, { async analyze(_p, { context }) {
      const prompt = discoveryPrompt(p, context);
      assert.match(prompt, /PRODUCT UNCERTAINTY IS A GAP/);
      assert.match(prompt, /Missing script contents prevent claims about current implementation/);
      assert.match(prompt, /without asserting what existing code does/);
      return { ...empty(), questions: [{ epicID: "orders", text: "What should players encounter when launching the game, and what should happen if startup fails?", whyItMatters: "Startup intent is explicitly unknown, not verified implementation.", evidenceIDs: context.manifest.epicReview!.recordIDs,
        options: [{ label: "Title screen", consequence: "Show a title screen before play; recovery still needs a decision" }, { label: "Start play", consequence: "Enter play directly; recovery still needs a decision" }] }] };
    } }).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders" });
    assert.equal(job.status, "completed", job.diagnostic);
    assert.equal(job.epicReviewReport!.reviewed, 1);
    assert.equal(store.get(p.id).questions.length, 1);
    assert.equal(store.get(p.id).questions[0]!.status, "pending");
    assert.deepEqual(store.get(p.id).requirements, p.requirements);
  } finally { store.close(); }
});

test("one model review saves a package check; compatible checks reuse without calls or a revision; legacy checks stay separate", async () => {
  const store = new ProjectStore(":memory:");
  try {
    let p = seed(store, 2); let calls = 0;
    const service = new DiscoveryService(store, { async analyze() { calls++; return empty(); } });
    const legacy = await service.analyze(p.id, p.revision, { focusEpicID: "orders" });
    assert.equal(legacy.status, "completed", legacy.diagnostic);
    p = store.get(p.id);
    assert.equal(planEpicReview(p, store.jobs(p.id), "orders").report.reviewed, 0);
    // Remove the dependency for a single-package focused scope.
    p = store.organize(p.id, p.revision, [{ type: "upsert", epicID: "billing", title: "Billing", purpose: "Independent", dependencies: [] }]);
    const job = await service.analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders" });
    assert.equal(job.status, "completed", job.diagnostic); assert.equal(job.retrievalWork!.attempts, 1);
    assert.equal(job.epicReviewReport!.reviewed, 1); assert.equal(job.gapReport, undefined);
    const after = store.get(p.id), history = store.history(p.id).length;
    const idle = await service.analyze(p.id, after.revision, { gapMode: "epic", focusEpicID: "orders" });
    assert.equal(calls, 2); assert.equal(idle.status, "completed"); assert.equal(idle.epicReviewReport!.modelCalls, 0);
    assert.equal(store.history(p.id).length, history); assert.deepEqual(store.get(p.id), after);
    assert.match(renderToStaticMarkup(createElement(GapExplorationStatus, { job, project: after })), /1 group reviewed/);
  } finally { store.close(); }
});

test("single batched load leaves room for final review and is checkpointed", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 7), target = planEpicReview(p, [], "orders").task!, hidden = p.requirements.find((r) => r.epicID === "orders" && !target.review.recordIDs.includes(r.id))!;
    let calls = 0;
    const job = await new DiscoveryService(store, { async analyze(_p, { context }) {
      calls++;
      if (calls === 1) return { retrieveEvidence: { format: 1, recordIDs: [hidden.id], reason: "Compare adjacent recovery behavior" } };
      assert.ok(context.manifest.includedIDs.includes(hidden.id));
      assert.equal((context.data as { epicWorkflowReview: { finalResponseRequired: boolean } }).epicWorkflowReview.finalResponseRequired, true);
      assert.ok(!discoveryPrompt(p, context).split("Schema: ")[1]!.split("\nWorking context")[0]!.includes('"retrieveEvidence"'));
      return empty();
    } }).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders" });
    assert.equal(job.status, "completed", job.diagnostic); assert.equal(calls, 2);
    assert.equal(job.retrievalWork!.stages.length, 1); assert.ok(job.retrievalWork!.final);
    assert.deepEqual(job.discoveryMetrics!.requests.map((request) => request.response), ["load", "analysis"]);
    assert.ok(job.discoveryMetrics!.requests[1]!.context.includedRecords > job.discoveryMetrics!.requests[0]!.context.includedRecords);
  } finally { store.close(); }
});

for (const response of ["load", "final"] as const) test(`ordinary epic ${response} survives an unrelated edit without replay`, async () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 7), target = planEpicReview(p, [], "orders").task!, hidden = p.requirements.find((r) => r.epicID === "orders" && !target.review.recordIDs.includes(r.id))!;
    let calls = 0;
    const first = await new DiscoveryService(store, { async analyze() {
      calls++; store.note(p.id, p.revision, "Independent billing choice", "billing");
      return response === "load" ? { retrieveEvidence: { format: 1, recordIDs: [hidden.id], reason: "Compare exact recovery behavior" } } : empty();
    } }).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders" });
    assert.equal(first.status, "stale", first.diagnostic); assert.equal(calls, 1); assert.equal(first.result, undefined);
    assert.equal(first.retrievalWork!.stages.length, response === "load" ? 1 : 0);
    assert.equal(!!first.retrievalWork!.final, response === "final");
    const current = store.get(p.id);
    const done = await new DiscoveryService(store, { async analyze(_p, { context }) {
      calls++; assert.equal(response, "load"); assert.ok(context.manifest.includedIDs.includes(hidden.id)); return empty();
    } }).analyze(p.id, current.revision, { gapMode: "epic", focusEpicID: "orders" });
    assert.equal(done.status, "completed", done.diagnostic); assert.equal(calls, response === "load" ? 2 : 1);
    assert.deepEqual(store.getJob(first.id), first);
  } finally { store.close(); }
});

test("epic review constrains proposal areas and rejects out-of-scope output before checkpointing", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 1), context = planEpicReview(p, [], "orders").task!.context!;
    const prompt = discoveryPrompt(p, context);
    assert.match(prompt, /Writable proposal epicIDs for this round/);
    const schema = JSON.parse(prompt.split("Schema: ")[1]!.split("\nWorking context")[0]!);
    const analysis = schema.anyOf.find((s: { properties?: { questions?: unknown } }) => s.properties?.questions);
    for (const field of ["questions", "requirements"]) {
      assert.deepEqual(analysis.properties[field].items.properties.epicID.enum, context.manifest.epicIDs);
    }
    let calls = 0;
    const service = new DiscoveryService(store, { async analyze() {
      calls++;
      return { ...empty(), questions: [{ epicID: calls === 1 ? "billing" : "orders", localID: "new:q-recovery",
        text: "Retain failed attempts?", whyItMatters: "Recovery", evidenceIDs: [p.requirements[0]!.id],
        options: [{ label: "Yes", consequence: "Retained" }, { label: "No", consequence: "Not retained" }] }] };
    } });
    const failed = await service.analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders" });
    assert.equal(failed.status, "failed"); assert.match(failed.diagnostic!, /outside this round's context: "billing"/);
    assert.equal(failed.retrievalWork!.final, undefined); assert.deepEqual(store.get(p.id), p);
    const retried = await service.analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders" });
    assert.equal(retried.status, "completed", retried.diagnostic);
    assert.equal(retried.retrievalWork!.attempts, 2); assert.equal(calls, 2);
    assert.equal(store.get(p.id).questions.at(-1)!.epicID, "orders");
  } finally { store.close(); }
});

for (const kind of ["search", "second-load", "explicit", "unseen", "malformed", "cleanup"] as const) test(`epic review rejects ${kind} without publishing or calling it reviewed`, async () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 7), first = planEpicReview(p, [], "orders").task!, hidden = p.requirements.find((r) => r.epicID === "orders" && !first.review.recordIDs.includes(r.id))!;
    let calls = 0;
    const job = await new DiscoveryService(store, { async analyze() {
      calls++;
      if (kind === "search") return { searchEvidence: { format: 1, query: "missing", limit: 8 } };
      if (kind === "explicit") return { reviewBlocked: { reason: "Missing the external settlement contract." } };
      if (kind === "second-load") return { retrieveEvidence: { format: 1, recordIDs: [hidden.id], reason: "Needed comparison" } };
      if (kind === "malformed") return { reviewBlocked: { reason: 42 } };
      if (kind === "cleanup") return { ...empty(), refinements: [{ requirementID: first.review.recordIDs[0], statement: "Rewrite it", rationale: "Cleanup", reason: "Tuning", acceptance: ["Success"] }] };
      return { ...empty(), questions: [{ text: "Missing rule?", whyItMatters: "Recovery", evidenceIDs: [hidden.id], options: [{ label: "Yes", consequence: "Retain" }, { label: "No", consequence: "Omit" }] }] };
    } }).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders" });
    assert.equal(job.status, kind === "explicit" ? "completed" : "failed", job.diagnostic); assert.deepEqual(store.get(p.id), p);
    assert.equal(job.epicReviewReport!.reviewed, 0); assert.equal(calls, kind === "second-load" ? 2 : 1);
    if (["search", "second-load", "explicit"].includes(kind)) {
      assert.equal(job.epicReviewReport!.blocked, 1);
      const next = planEpicReview(p, store.jobs(p.id), "orders");
      assert.notEqual(next.task?.review.packageID, job.context!.epicReview!.packageID);
    }
  } finally { store.close(); }
});

test("failed attempts retain their three-attempt ceiling across retries and unchanged packages are skipped", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 1); let calls = 0;
    const service = new DiscoveryService(store, { async analyze() { calls++; throw new Error("Connection unavailable"); } });
    for (let i = 1; i <= 3; i++) {
      const job = await service.analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders" });
      assert.equal(job.status, "failed"); assert.equal(job.retrievalWork!.attempts, i);
    }
    const plan = planEpicReview(p, store.jobs(p.id), "orders");
    assert.equal(plan.tasks.find((t) => t.review.kind === "workflow")!.state, "blocked"); assert.equal(calls, 3);
  } finally { store.close(); }
});

for (const response of ["final", "blocked"] as const) for (const mode of ["cancelled", "stale", "lease"] as const) test(`epic review ${mode} ${response} results never publish checks`, async () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 2), stop = new AbortController();
    const job = await new DiscoveryService(store, { async analyze() {
      if (mode === "cancelled") stop.abort();
      if (mode === "stale") store.note(p.id, p.revision, "New exact constraint", "orders");
      if (mode === "lease") store.recoverExpiredJobs(Date.now() + 1000000);
      return response === "blocked" ? { reviewBlocked: { reason: "Missing startup evidence." } } : empty();
    } }).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", signal: stop.signal });
    assert.equal(job.status, mode === "lease" ? "interrupted" : mode);
    assert.equal(job.retrievalWork!.attempts, 1); assert.equal(job.epicReviewReport!.reviewed, 0);
    assert.deepEqual(store.get(p.id).requirements, p.requirements);
    assert.equal(!!job.retrievalWork!.final, mode === "stale" && response === "final");
  } finally { store.close(); }
});

test("cancelled exact-load recovery retains attempts and does not replay the load request", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 7), first = planEpicReview(p, [], "orders").task!, hidden = p.requirements.find((r) => r.epicID === "orders" && !first.review.recordIDs.includes(r.id))!;
    const checkpoint = store.checkpointRetrieval.bind(store), stop = new AbortController();
    store.checkpointRetrieval = (...args) => { checkpoint(...args); if (args[1].stages.length) stop.abort(); };
    let calls = 0;
    const firstJob = await new DiscoveryService(store, { async analyze() { calls++; return { retrieveEvidence: { format: 1, recordIDs: [hidden.id], reason: "Exact adjacent evidence" } }; } })
      .analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", signal: stop.signal });
    assert.equal(firstJob.status, "cancelled"); assert.equal(firstJob.retrievalWork!.stages.length, 1);
    store.checkpointRetrieval = checkpoint;
    const second = await new DiscoveryService(store, { async analyze(_p, { context }) { calls++; assert.ok(context.manifest.includedIDs.includes(hidden.id)); return empty(); } })
      .analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders" });
    assert.equal(second.status, "completed", second.diagnostic); assert.equal(calls, 2); assert.equal(second.retrievalWork!.attempts, 2);
  } finally { store.close(); }
});

test("changes to additionally loaded evidence reopen only its review instead of reusing stale final facts", async () => {
  const store = new ProjectStore(":memory:");
  try {
    let p = seed(store, 1);
    p = store.organize(p.id, p.revision, [{ type: "upsert", epicID: "archive", title: "Archive", purpose: "Independent records", dependencies: [] }]);
    const j = store.beginJob(p.id, p.revision).job; store.claimJob(j.id, Date.now() + 60000);
    store.finishJob(j.id, { ...empty(), requirements: [{ epicID: "archive", statement: "Retain an order receipt", rationale: "Original intent", sourceIDs: [p.sources[0]!.id], acceptance: ["Receipt retained"] }] });
    p = store.get(p.id); const hidden = p.requirements.at(-1)!; let calls = 0;
    const job = await new DiscoveryService(store, { async analyze() { calls++; return calls === 1 ? { retrieveEvidence: { format: 1, recordIDs: [hidden.id], reason: "Compare receipt behavior" } } : empty(); } })
      .analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders" });
    assert.equal(job.status, "completed", job.diagnostic);
    assert.equal(planEpicReview(store.get(p.id), store.jobs(p.id), "orders").tasks.find((t) => t.review.kind === "workflow")!.state, "reviewed");
    p = store.get(p.id); p = store.review(p.id, p.revision, hidden.id, "accepted", "Receipts must retain the cancellation reason.");
    const reopened = planEpicReview(p, store.jobs(p.id), "orders");
    const workflow = reopened.tasks.find((t) => t.review.kind === "workflow")!;
    assert.equal(workflow.state, "pending"); assert.equal(workflow.prior, undefined);
    assert.equal(workflow.review.inputKey, job.context!.epicReview!.inputKey, "Outside loaded evidence does not change the original package key, but exact reuse is independently checked");
  } finally { store.close(); }
});

test("file-heavy packages compact before splitting, retain an explicit irreducible blocker and preserve human text", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 2);
    for (let i = 0; i < 2; i++) {
      const text = Array.from({ length: 17000 }, (_, n) => `${i}-${n.toString(36)}`).join(" ");
      p.sources.push({ id: `file-${i}`, epicID: "orders", kind: "workspace", text });
      p.requirements[i]!.sourceIDs.push(`file-${i}`);
    }
    const before = structuredClone(p), plan = planEpicReview(p, [], "orders");
    assert.equal(plan.tasks.filter((t) => t.review.kind === "workflow").length, 1, "Defer file motivation before fragmenting related behavior");
    p.sources.push({ id: "huge-human", epicID: "orders", kind: "note", text: Array.from({ length: 2200 }, (_, i) => digest(`human-${i}`)).join("") });
    const blocked = planEpicReview(p, [], "orders");
    assert.ok(blocked.report.blocked > 0); assert.ok(blocked.tasks.filter((t) => t.state === "blocked").every((t) => !t.context));
    assert.match(blocked.report.blockers[0]!.reason, /Largest sections.*Largest exact records/);
    assert.match(blocked.report.blockers[0]!.reason, /source\/note huge-human/);
    assert.deepEqual(p.sources.slice(0, -1), before.sources);
  } finally { store.close(); }
});

test("irreducible file-heavy reviews use compact navigation while keeping exact decisions and explicit loads bounded", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 2), target = p.requirements[0]!;
    const text = Array.from({ length: 40000 }, (_, i) => `line-${i.toString(36)} captured-file-${(i * 17).toString(36)}`).join("\n");
    p.sources.push({ id: "oversized-file", epicID: "orders", kind: "workspace", text },
      { id: "small-file", epicID: "orders", kind: "workspace", text: "Exact captured retry behavior.\r\n" },
      { id: "human-rule", epicID: "orders", kind: "note", text: "Never discard a rejected order.\r\n" });
    target.sourceIDs.push("oversized-file", "small-file");
    const before = structuredClone(p), plan = planEpicReview(p, [], "orders");
    const task = plan.tasks.find((t) => t.review.kind === "workflow" && t.review.recordIDs.includes(target.id))!;
    assert.equal(task.state, "pending"); assert.ok(task.review.recordIDs.length <= 6);
    const context = task.context!;
    assert.ok(context.manifest.characters <= 96000);
    for (const id of [target.id, "human-rule", p.sources[0]!.id]) assert.ok(context.manifest.includedIDs.includes(id));
    assert.ok(!context.manifest.includedIDs.includes("oversized-file"));
    assert.ok(context.manifest.omittedIDs.includes("oversized-file"));
    const wire = JSON.stringify(context.data);
    assert.match(wire, /deferredGapEvidence/); assert.match(wire, /acceptanceCount/);
    assert.ok(wire.includes(JSON.stringify(p.sources.at(-1)!.text)));
    assert.ok(wire.includes(target.statement)); assert.ok(wire.includes(target.acceptance[0]!));
    const request = { retrieveEvidence: { format: 1, recordIDs: ["oversized-file"], reason: "Verify captured behavior" } };
    assert.deepEqual(validateRetrieval(context, request), request);
    const loaded = epicReviewContext(p, task.review, ["small-file"], true);
    assert.ok(loaded.manifest.includedIDs.includes("small-file"));
    assert.ok(!loaded.manifest.includedIDs.includes("oversized-file"));
    assert.ok(JSON.stringify(loaded.data).includes(JSON.stringify(p.sources.find((s) => s.id === "small-file")!.text)));
    assert.throws(() => epicReviewContext(p, task.review, ["oversized-file"], true), ContextBudgetError);
    assert.throws(() => validateEpicReviewFinal(p, context, { ...empty(), requirements: [{ statement: "Claim from unseen file", rationale: "Not permitted", sourceIDs: ["oversized-file"], acceptance: [] }] }), /unseen/);
    validateEpicReviewFinal(p, context, { ...empty(), questions: [{ text: "Should rejected orders be available for retry?", whyItMatters: "Clarify desired behavior, not current code", evidenceIDs: [target.id], options: [{ label: "Yes", consequence: "Allow retry" }, { label: "No", consequence: "Do not allow retry" }] }] });
    assert.deepEqual(p, before);
  } finally { store.close(); }
});

test("all size-blocked packages stop without inference and show an actionable failure rather than no gaps", async () => {
  const store = new ProjectStore(":memory:"); let queue: DiscoveryQueue | undefined;
  try {
    let p = seed(store, 2);
    p = store.note(p.id, p.revision, "Retain the exact rule", "project");
    const linked = store.beginJob(p.id, p.revision).job; store.claimJob(linked.id, Date.now() + 60000);
    const exact = (key: string) => Array.from({ length: 188 }, (_, n) => digest(`${key}-${n}`)).join("").slice(0, 12000);
    store.finishJob(linked.id, { ...empty(), requirements: [{ statement: exact("statement"), rationale: exact("rationale"),
      epicID: "project", sourceIDs: p.sources.filter((s) => s.kind === "note").map((s) => s.id), acceptance: Array.from({ length: 8 }, (_, i) => exact(`acceptance-${i}`)) }] });
    p = store.get(p.id); const rule = p.requirements.find((r) => r.epicID === "project")!;
    p = store.review(p.id, p.revision, rule.id, "accepted", "");
    queue = new DiscoveryQueue(new DiscoveryService(store, { async analyze() { assert.fail("Locally blocked evidence must not call the model"); } }));
    queue.resume(p.id, { gapMode: "epic", questionTarget: 5 });
    for (let i = 0; i < 1000 && queue.isActive(p.id); i++) await new Promise<void>((resolve) => setTimeout(resolve, 20));
    assert.equal(queue.isActive(p.id), false);
    assert.match(queue.progress(p.id).join("\n"), /Gap exploration blocked: all \d+ packages/);
    const job = store.jobs(p.id).at(-1)!;
    assert.equal(job.epicReviewReport!.blocked, job.epicReviewReport!.total);
    assert.equal(job.epicReviewReport!.modelCalls, 0);
    assert.match(renderToStaticMarkup(createElement(GapExplorationStatus, { job, project: p })), /could not check any groups/);
    assert.deepEqual(store.get(p.id), p);
  } finally { await queue?.close(); store.close(); }
});

test("oversized app-generated blocker diagnostics fit the saved report schema without truncating evidence", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 24);
    p.sources.push({ id: `long-human-record-${"identifier-".repeat(160)}`, epicID: "orders", kind: "note", text: Array.from({ length: 2200 }, (_, i) => digest(`exact-human-${i}`)).join("") });
    const before = structuredClone(p), plan = planEpicReview(p, [], "orders");
    assert.equal(plan.report.blockers.length, 20);
    assert.ok(plan.tasks.some((t) => (t.reason?.length ?? 0) > 1200), "Exercise the previous app-generated report overflow");
    assert.ok(plan.report.blockers.every((b) => b.reason.length <= 1200));
    assert.ok(plan.report.blockers.some((b) => b.reason.endsWith("[diagnostic shortened]")));
    assert.deepEqual(epicReviewReportSchema.parse(plan.report), plan.report);
    const job = store.beginJob(p.id, p.revision).job; store.claimJob(job.id, Date.now() + 60000);
    const saved = store.attachEpicReviewReport(job.id, plan.report, true);
    assert.equal(saved.status, "completed"); assert.equal(saved.epicReviewReport!.modelCalls, 0);
    assert.deepEqual(p, before);
    assert.equal(epicReviewDiagnostic("x".repeat(1200)), "x".repeat(1200));
    assert.equal(epicReviewDiagnostic("x".repeat(1201)).length, 1200);
  } finally { store.close(); }
});

test("older local size-blocker reports recover file-heavy work across reopen without resetting completed reviews", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "epic-size-upgrade-")), path = join(directory, "projects.sqlite");
  let store = new ProjectStore(path);
  try {
    const p = seed(store, 1), target = p.requirements[0]!;
    p.sources.push({ id: "huge-captured-file", epicID: "orders", kind: "workspace",
      text: Array.from({ length: 22000 }, (_, i) => `captured-${i.toString(36)}-${(i * 37).toString(36)}`).join("\n") });
    target.sourceIDs.push("huge-captured-file");
    // Curate the older saved snapshot without running today's fallback to create it.
    store.close();
    const db = new Database(path);
    db.transaction(() => {
      db.prepare("UPDATE projects SET payload = ? WHERE id = ?").run(JSON.stringify(p), p.id);
      db.prepare("UPDATE revisions SET payload = ? WHERE project_id = ? AND revision = ?").run(JSON.stringify(p), p.id, p.revision);
    })(); db.close(); store = new ProjectStore(path);
    const plan = planEpicReview(p, [], "orders");
    const oldJob = store.beginJob(p.id, p.revision).job; store.claimJob(oldJob.id, Date.now() + 60000);
    const oldReport = { ...plan.report, pending: 0, reviewed: 0, waiting: 0, blocked: plan.report.total,
      blockers: plan.tasks.map((t) => ({ packageID: t.review.packageID, epicID: t.review.epicID,
        reason: "Exact linked evidence and mandatory human guardrails exceed 96,000 characters even after splitting to the minimum package." })) };
    const original = store.attachEpicReviewReport(oldJob.id, oldReport, true);
    let calls = 0;
    store.close(); store = new ProjectStore(path);
    assert.deepEqual(store.getJob(oldJob.id), original);
    assert.deepEqual(store.get(p.id), p);
    const recovered = await new DiscoveryService(store, { async analyze(_project, { context }) {
      calls++;
      assert.ok(!context.manifest.includedIDs.includes("huge-captured-file"));
      return empty();
    } }).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders" });
    assert.equal(recovered.status, "completed", recovered.diagnostic);
    assert.equal(calls, 1); assert.equal(recovered.retrievalWork!.attempts, 1);
    const snapshot = store.get(p.id), jobs = store.jobs(p.id);
    for (let reopen = 0; reopen < 2; reopen++) {
      store.close(); store = new ProjectStore(path);
      assert.deepEqual(store.get(p.id), snapshot); assert.deepEqual(store.jobs(p.id), jobs);
      const current = planEpicReview(snapshot, store.epicReviewHistory(p.id), "orders", [], (revision) => store.get(p.id, revision));
      assert.equal(current.tasks.find((t) => t.review.packageID === recovered.context!.epicReview!.packageID)!.state, "reviewed");
      assert.deepEqual(store.getJob(oldJob.id), original);
    }
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("workflow keys reuse after unrelated edits but reopen changed evidence and wait for linked decisions", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 2), initial = planEpicReview(p, [], "orders").task!.review;
    const unrelated = structuredClone(p); unrelated.requirements.find((r) => r.epicID === "billing")!.statement = "Changed independent downstream behavior";
    assert.equal(planEpicReview(unrelated, [], "orders").tasks.find((t) => t.review.kind === "workflow")!.review.inputKey, initial.inputKey);
    const changed = structuredClone(p); changed.requirements.find((r) => r.epicID === "orders")!.acceptance.push("New recovery rule");
    assert.notEqual(planEpicReview(changed, [], "orders").tasks.find((t) => t.review.kind === "workflow")!.review.inputKey, initial.inputKey);
    const target = p.requirements[0]!;
    p.questions.push({ id: "pending", epicID: "orders", text: "Recovery?", whyItMatters: "Resolve ambiguity", status: "pending", evidenceIDs: [target.id], options: [{ label: "Retry", consequence: "Keep" }, { label: "Cancel", consequence: "Stop" }], category: "failures" });
    assert.equal(planEpicReview(p, [], "orders").tasks.find((t) => t.review.kind === "workflow")!.state, "waiting");
  } finally { store.close(); }
});

test("saved workflow checks retain their identities through question isolation and repeated reopening", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "epic-question-upgrade-")), path = join(directory, "projects.sqlite");
  let store = new ProjectStore(path);
  try {
    let p = seed(store, 18);
    const first = await new DiscoveryService(store, { async analyze() { return empty(); } }).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders" });
    assert.equal(first.status, "completed");
    p = store.get(p.id);
    const second = await new DiscoveryService(store, { async analyze(_p, { context }) { return { ...empty(), questions: [{ epicID: "orders", text: "Which recovery policy should this workflow use?", whyItMatters: "Resolve a specific choice", evidenceIDs: context.manifest.epicReview!.recordIDs,
      options: [{ label: "Retry", consequence: "Attempt recovery" }, { label: "Stop", consequence: "Request intervention" }] }] }; } }).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders" });
    assert.equal(second.status, "completed", second.diagnostic);
    const snapshot = store.get(p.id), originalJobs = store.jobs(p.id);
    for (let reopen = 0; reopen < 2; reopen++) {
      store.close(); store = new ProjectStore(path);
      assert.deepEqual(store.get(p.id), snapshot);
      assert.deepEqual(store.jobs(p.id), originalJobs);
      const plan = planEpicReview(snapshot, store.jobs(p.id), "orders", [], (revision) => store.get(p.id, revision));
      assert.equal(plan.tasks.find((t) => t.review.packageID === first.context!.epicReview!.packageID)!.state, "reviewed", "Completed pre-question checks must not repeat");
      assert.equal(plan.tasks.find((t) => t.review.packageID === second.context!.epicReview!.packageID)!.state, "waiting");
      assert.ok(plan.task!.review.recordIDs.every((id) => !first.context!.epicReview!.recordIDs.includes(id) && !second.context!.epicReview!.recordIDs.includes(id)));
    }
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("older failed blockers, new completed blockers and reviewed checks survive repeated reopen without replay", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "epic-blocker-upgrade-")), path = join(directory, "projects.sqlite");
  let store = new ProjectStore(path);
  try {
    let p = seed(store, 13);
    p = store.organize(p.id, p.revision, [{ type: "upsert", epicID: "billing", title: "Billing", purpose: "Independent", dependencies: [] }]);
    const first = await new DiscoveryService(store, { async analyze() { return { reviewBlocked: { reason: "Need the external startup contract." } }; } })
      .analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders" });
    assert.equal(first.status, "completed");
    const hiddenID = first.context!.epicReview!.recordIDs[0]!; let calls = 0;
    const second = await new DiscoveryService(store, { async analyze() {
      calls++;
      return calls === 1 ? { retrieveEvidence: { format: 1, recordIDs: [hiddenID], reason: "Compare exact startup motivation" } }
        : { reviewBlocked: { reason: "Loaded motivation does not establish the external failure contract." } };
    } }).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders" });
    assert.equal(second.status, "completed", second.diagnostic);
    assert.equal(second.result, undefined); assert.equal(second.retrievalWork!.attempts, 2);
    assert.equal(second.retrievalWork!.stages.length, 1); assert.equal(second.epicReviewReport!.reviewed, 0);
    const third = await new DiscoveryService(store, { async analyze() { return empty(); } })
      .analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders" });
    assert.equal(third.status, "completed", third.diagnostic); assert.ok(third.result);
    const snapshot = store.get(p.id);
    // Reproduce the previous binary's failed-job representation without rewriting its evidence.
    const legacy = { ...first, status: "failed", diagnostic: "Epic workflow review needs evidence: Need the external startup contract. No proposals applied. Saved stages retained; this unchanged package is blocked, not reviewed." };
    store.close();
    const db = new Database(path);
    db.prepare("UPDATE jobs SET payload = ? WHERE id = ?").run(JSON.stringify(legacy), first.id); db.close();
    store = new ProjectStore(path);
    const originalJobs = store.jobs(p.id);
    for (let reopen = 0; reopen < 2; reopen++) {
      store.close(); store = new ProjectStore(path);
      assert.deepEqual(store.get(p.id), snapshot); assert.deepEqual(store.jobs(p.id), originalJobs);
      const plan = planEpicReview(snapshot, store.epicReviewHistory(p.id), "orders", [], (revision) => store.get(p.id, revision));
      assert.equal(plan.report.blocked, 2); assert.equal(plan.report.reviewed, 1); assert.equal(plan.task, undefined);
      assert.ok(plan.report.blockers.some((b) => b.reason === "Need the external startup contract."));
      const idle = await new DiscoveryService(store, { async analyze() { assert.fail("Upgrade must not replay saved blocker/review calls"); } })
        .analyze(p.id, snapshot.revision, { gapMode: "epic", focusEpicID: "orders" });
      assert.equal(idle.status, "completed"); assert.equal(idle.epicReviewReport!.modelCalls, 0);
      assert.deepEqual(store.getJob(first.id), legacy); assert.deepEqual(store.getJob(second.id), second);
      assert.deepEqual(store.getJob(third.id), third);
      // Only the explicit no-call report may be appended, never a rewritten checkpoint.
      originalJobs.push(idle);
    }
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("saved load/final recovery survives reopen without replay; old jobs remain untouched; future envelopes reject reads", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "epic-upgrade-")), path = join(directory, "projects.sqlite");
  let store = new ProjectStore(path);
  try {
    const p = seed(store, 7), originalJobs = store.jobs(p.id), first = planEpicReview(p, [], "orders").task!, hidden = p.requirements.find((r) => r.epicID === "orders" && !first.review.recordIDs.includes(r.id))!;
    const finish = store.finishJob.bind(store); let interrupted = true, calls = 0;
    store.finishJob = (id, raw) => { if (interrupted) { interrupted = false; throw new Error("Publication interrupted after final checkpoint"); } return finish(id, raw); };
    const failed = await new DiscoveryService(store, { async analyze() { calls++; return calls === 1 ? { retrieveEvidence: { format: 1, recordIDs: [hidden.id], reason: "Compare exact record" } } : empty(); } }).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders" });
    assert.equal(failed.status, "failed"); assert.ok(failed.retrievalWork!.final);
    const unrelated = store.note(p.id, p.revision, "Independent downstream billing note", "billing");
    store.close(); store = new ProjectStore(path);
    assert.deepEqual(store.jobs(p.id).slice(0, originalJobs.length), originalJobs);
    assert.deepEqual(store.getJob(failed.id), failed);
    const recovered = await new DiscoveryService(store, { async analyze() { assert.fail("Completed calls must not replay"); } }).analyze(p.id, unrelated.revision, { gapMode: "epic", focusEpicID: "orders" });
    assert.equal(recovered.status, "completed", recovered.diagnostic); assert.equal(recovered.retrievalWork!.attempts, 2);
    store.close(); store = new ProjectStore(path);
    assert.equal(planEpicReview(store.get(p.id), store.jobs(p.id), "orders").report.reviewed, 1);
    const original = store.getJob(recovered.id); store.close();
    const db = new Database(path);
    const future = structuredClone(original); (future.context!.epicReview as { format: number }).format = 99;
    db.prepare("UPDATE jobs SET payload = ? WHERE id = ?").run(JSON.stringify(future), original.id); db.close();
    store = new ProjectStore(path);
    assert.throws(() => store.getJob(original.id));
    const unchanged = new Database(path, { readonly: true });
    assert.deepEqual(JSON.parse((unchanged.prepare("SELECT payload FROM jobs WHERE id = ?").get(original.id) as { payload: string }).payload), future);
    unchanged.close();
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("older unpublishable area checkpoints recover after reopen without erasing attempts or original output", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "epic-area-upgrade-")), path = join(directory, "projects.sqlite");
  let store = new ProjectStore(path);
  try {
    const p = seed(store, 1);
    store.finishJob = () => { throw new Error("Publication interrupted"); };
    const failed = await new DiscoveryService(store, { async analyze() { return empty(); } })
      .analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders" });
    const legacy = structuredClone(failed);
    legacy.retrievalWork!.final!.output.requirements.push({ epicID: "billing", statement: "Unrelated proposal",
      rationale: "Wrong area", acceptance: ["Observable result"], sourceIDs: [p.sources[0]!.id] });
    legacy.diagnostic = "Cannot add proposals to an area outside this round's context.";
    store.close();
    const db = new Database(path);
    db.prepare("UPDATE jobs SET payload = ? WHERE id = ?").run(JSON.stringify(legacy), legacy.id); db.close();
    store = new ProjectStore(path); store.close(); store = new ProjectStore(path);
    assert.deepEqual(store.getJob(legacy.id), legacy);
    let calls = 0;
    const recovered = await new DiscoveryService(store, { async analyze() { calls++; return empty(); } })
      .analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders" });
    assert.equal(recovered.status, "completed", recovered.diagnostic);
    assert.equal(calls, 1); assert.equal(recovered.retrievalWork!.attempts, 2);
    assert.deepEqual(store.getJob(legacy.id), legacy);
    assert.deepEqual(store.get(p.id).requirements, p.requirements);
    store.close(); store = new ProjectStore(path);
    assert.deepEqual(store.getJob(legacy.id), legacy);
    assert.equal(planEpicReview(store.get(p.id), store.jobs(p.id), "orders").report.reviewed, 1);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("epic API validates mode, revision, authentication and separate manual scope", async () => {
  const store = new ProjectStore(":memory:"), p = seed(store, 2); let calls = 0;
  const app = await startApp({ store, port: 0, adapter: { async analyze(_p, options) { calls++; assert.ok(options.context.manifest.epicReview); return empty(); } } });
  const headers = { "content-type": "application/json", "x-reqwizit-token": app.token, origin: app.origin };
  const run = (body: unknown, h = headers) => fetch(`${app.origin}/api/projects/${p.id}/analyze`, { method: "POST", headers: h, body: JSON.stringify(body) });
  try {
    const body = { revision: p.revision, gapMode: "epic", focusEpicID: "orders" };
    assert.equal((await run(body, { ...headers, "x-reqwizit-token": "bad" })).status, 403);
    assert.equal((await run(body, { ...headers, origin: "https://untrusted.invalid" })).status, 403);
    assert.equal((await run({ ...body, revision: p.revision + 1 })).status, 409);
    assert.equal((await run({ ...body, gapMode: "future" })).status, 400);
    assert.equal((await run({ ...body, savedEvidencePolicy: "prefix" })).status, 400);
    assert.equal((await run(body)).status, 202);
    for (let i = 0; i < 200 && store.jobs(p.id).at(-1)?.status !== "completed"; i++) await delay(10);
    const job = store.jobs(p.id).at(-1)!;
    assert.equal(job.status, "completed", job.diagnostic); assert.equal(job.epicReviewReport!.reviewed, 1); assert.equal(calls, 1);
    assert.equal(store.queuePaused(p.id), true);
  } finally { await app.close(); store.close(); }
});
