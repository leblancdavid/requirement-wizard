import assert from "node:assert/strict";
import test from "node:test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import Database from "better-sqlite3";
import type { Analysis, Job, Project, Submission } from "../core/model.js";
import { ContextBudgetError } from "../core/context.js";
import { contextDiagnostics } from "../core/discovery-diagnostics.js";
import { ProjectStore } from "../storage/store.js";
import { DiscoveryService, type DiscoveryAdapter } from "./discovery.js";
import { runAnswerGroup } from "./answer-group.js";
import { answerGroupMaterials, planAnswerGroup, planAnswerGroupEvidencePages, answerGroupContext, boundAnswerGroupEvidence, canPageAnswerGroup, acceptAnswerGroup, replayAnswerGroup, answerGroupProgress, answerGroupPageCounts, assertAnswerGroupPageCapacity, AnswerGroupCapacityError, answerGroupLimits, answerGroupWorkSchema, answerGroupDraftSchema, answerGroupStageResponseSchema, answerGroupLookupInventory, answerGroupRecoveryPreview, answerGroupPageRecoveryPreview, answerGroupRequestLimit, authorizeAnswerGroupRecovery, authorizeAnswerGroupPageRecovery, type AnswerGroupDraft, type AnswerGroupProgressInput } from "../core/answer-group.js";
import { planSubmissionStages, submissionMaterials } from "../core/submission-stages.js";
import { continuationState, decodePortable } from "../storage/portable.js";
import { renderWorkspace } from "../storage/workspace.js";
import { discoveryPrompt, scanPrompt } from "../runtime/discovery.js";
import { OpenCodeDiscovery } from "../runtime/discovery.js";
import { ConnectedDiscovery } from "../providers/discovery.js";
import { ProjectWorkflow } from "./workflow.js";
import { authorizeAnswerGroupVerification, answerGroupVerificationPreview, adoptAnswerGroupInputCapacity, adoptAnswerGroupRepairPolicy, adoptAnswerGroupUnionPageCapacity, answerGroupPageStepLimit } from "../core/answer-group.js";
import { startApp } from "../web/server.js";
import { workflowInputKey } from "../core/workflow.js";
import { estimateAnswerIntegrationCost, withAnswerIntegrationCosts } from "../core/answer-integration-cost.js";
import { planFreshAnswerGroup, forecastAnswerGroupVerification } from "../core/answer-group.js";
import { forecastSubmissionVerification, submissionReadSteps } from "../core/submission-stages.js";
import { answerIntegrationCostSchema } from "../core/answer-integration-diagnostics.js";
import { answerGroupClarificationPreview, adoptAnswerGroupPlay, answerGroupClarifications, legacyAnswerGroupBatchOverflow } from "../core/answer-group.js";
import { selectAnswerCohort } from "../core/answer-cohorts.js";
import { AnswerGroupFitError } from "../core/answer-group.js";
import { PackingSizes, packingSizeLimits, type PackingSizeStats } from "../core/packing-sizes.js";

const empty = (): Analysis => ({ summary: "Shared answer integration", goals: [], actors: [], assumptions: [], questions: [], requirements: [], retireQuestions: [] });

test("packing measurements bound retained keys, distinguish ordered selections and never cache failures", () => {
  const sizes = new PackingSizes(); let renders = 0;
  const size = (key: string) => sizes.measure(key, () => ++renders);
  assert.equal(size("ordered-a-b"), 1); assert.equal(size("ordered-a-b"), 1);
  assert.equal(size("ordered-b-a"), 2); assert.equal(renders, 2);
  for (let i = 0; i <= packingSizeLimits.entries; i++) size(`other-${i}`);
  const before = renders; size("ordered-a-b"); assert.equal(renders, before + 1, "Evicted entries are measured again");
  assert.equal(sizes.stats.peakEntries, packingSizeLimits.entries); assert.ok(sizes.stats.evictions > 0);
  const large = "x".repeat(packingSizeLimits.keyCharacters + 1);
  const largeBefore = renders; size(large); size(large); assert.equal(renders, largeBefore + 2);
  for (let i = 0; i < 8; i++) size(`${i}${"x".repeat(100000)}`);
  assert.ok(sizes.stats.peakKeyCharacters <= packingSizeLimits.keyCharacters);
  let attempts = 0;
  for (let i = 0; i < 2; i++) assert.throws(() => sizes.measure("failed", () => { attempts++; throw new Error("Incomplete packet"); }), /Incomplete packet/);
  assert.equal(attempts, 2);
  for (const bad of [-1, NaN, Infinity, 0.5]) assert.throws(() => sizes.measure("invalid", () => bad), /safe integer/);
  assert.equal(sizes.measure("zero", () => 0), 0);
  assert.equal(sizes.measure("zero", () => { assert.fail("Zero is a valid cached size"); }), 0);
  assert.equal(sizes.stats.probes, sizes.stats.measuredPackets + sizes.stats.reusedMeasurements);
  const hot = new PackingSizes(); hot.measure("hot", () => 0);
  for (let i = 0; i <= packingSizeLimits.entries; i++) {
    hot.measure(`cold-${i}`, () => i + 1);
    assert.equal(hot.measure("hot", () => { assert.fail("Recently used measurements must survive LRU eviction"); }), 0);
  }
});

test("bounded cohort search tries smaller later pairs, classifies failures and never mixes scoped/broad permissions", () => {
  const store = new ProjectStore(":memory:");
  try {
    const { p, items } = fixture(store, 5), calls: string[][] = [];
    const manifest = answerGroupContext(answerGroupMaterials(p, items), planAnswerGroup(answerGroupMaterials(p, items), true)).manifest;
    const selected = selectAnswerCohort(p, items, group => {
      calls.push(group.map(s => s.id));
      if (group.length > 2) throw new AnswerGroupCapacityError("evidence batches", 33, 32);
      if (group.includes(items[0]!)) throw new AnswerGroupFitError(manifest, "pinned-input");
      return undefined;
    });
    assert.deepEqual(selected.items, items.slice(1, 3)); assert.equal(selected.search.attemptedGroups, 3);
    assert.equal(selected.search.batchLimit, 1); assert.equal(selected.search.pinnedInput, 1);
    assert.equal(selected.search.selectedAnswers, 2); assert.equal(store.jobs(p.id).filter(j => j.answerGroupWork).length, 0);
    let failures = 0;
    const breakdown = { kind: "evidence-unit" as const, budget: 96000, packetCharacters: 80000, draftReserve: 24000,
      pinnedRecords: 4, pinnedRawCharacters: 1000, unitRecords: 1, unitRawCharacters: 12000, supportRecords: 2, supportRawCharacters: 80000 };
    const exhausted = selectAnswerCohort(p, items, () => { failures++; throw new AnswerGroupFitError(manifest, "evidence-unit", breakdown); });
    assert.equal(exhausted.items.length, 0); assert.equal(exhausted.search.evidenceUnit, failures); assert.ok(failures <= 16);
    assert.equal(exhausted.search.fitFailures!.length, failures); assert.deepEqual(exhausted.search.fitFailures![0], breakdown);
    const mixed = items.map((s, i) => i % 2 ? { ...s, answerScope: { format: 1 as const, questionID: (s.input as { questionID: string }).questionID, requirementIDs: ["fixture-only"] } } : s);
    selectAnswerCohort(p, mixed, group => { assert.equal(new Set(group.map(s => !!s.answerScope)).size, 1); return undefined; });
    assert.throws(() => selectAnswerCohort(p, [{ ...items[0]!, jobID: "paid" }, items[1]!]), /Started/);
    assert.throws(() => selectAnswerCohort(p, items, () => { throw new Error("Unexpected planner defect"); }), /Unexpected planner defect/);
    const capped = selectAnswerCohort(p, Array.from({ length: 30 }, (_, i) => ({ ...mixed[i % mixed.length]!, id: `trial-${i}` })), () => { throw new ContextBudgetError(manifest); });
    assert.equal(capped.search.attemptedGroups, 16); assert.equal(capped.search.searchLimitReached, true);
  } finally { store.close(); }
});

test("cohort routing continues after a higher-cost forecast without repricing paid work", () => {
  const store = new ProjectStore(":memory:");
  try {
    const { p, items } = fixture(store, 3);
    const selected = selectAnswerCohort(p, items, group => ({ policy: "complete-evidence-estimate-v1", sharedReadRequests: group.length,
      sharedVerificationProxyRequests: 1, individualRequests: 2, selected: group.length > 2 ? "individual" : "shared", uncertainty: "draft-lookups-and-repairs-unknown" }));
    assert.equal(selected.search.higherEstimatedCost, 1); assert.equal(selected.items.length, 2); assert.equal(selected.costs.get(items[0]!.id)!.selected, "shared");
  } finally { store.close(); }
});

test("headroom forecasts measure complete check-phase support without fabricating paid reads, layouts or approvals", () => {
  const store = new ProjectStore(":memory:");
  try {
    const f = supportPackingFixture(store), m = answerGroupMaterials(f.p, f.items), w = planFreshAnswerGroup(m);
    const original = structuredClone({ p: f.p, items: f.items, w }), forecast = forecastAnswerGroupVerification(m, w);
    assert.ok(forecast.withoutDraft! > 0); assert.ok(forecast.withReserve! >= forecast.withoutDraft!);
    const priced = scopedFixture(store, true), pricedMaterial = answerGroupMaterials(priced.p, priced.items), pricedWork = planFreshAnswerGroup(pricedMaterial);
    const cost = estimateAnswerIntegrationCost(priced.p, priced.items, pricedMaterial, pricedWork)!;
    assert.equal(cost.policy, "draft-headroom-estimate-v2");
    if (cost.policy !== "draft-headroom-estimate-v2") assert.fail("Expected explicit headroom metadata");
    assert.equal(cost.headroom.sharedWithoutDraft, forecastAnswerGroupVerification(pricedMaterial, pricedWork).withoutDraft);
    assert.equal(cost.headroom.sharedCharacters, 24000); assert.equal(cost.headroom.individualCharacters, 18000);
    assert.deepEqual({ p: f.p, items: f.items, w }, original); assert.equal(w.receipts.length, 0); assert.equal(w.evidencePages, undefined);
    assert.deepEqual(replayAnswerGroup(m, w), { draft: undefined, blocked: undefined });
    const item = f.items[0]!, task = { requiredEpicIDs: ["project"], recordIDs: [item.appliedSourceID!, (item.input as { questionID: string }).questionID], isolatedTask: true, submissionFollowup: true, expandMandatory: true };
    const single = submissionMaterials(f.p, item, task), work = planSubmissionStages(single, { proposalFirst: true }), before = structuredClone(work);
    const checks = forecastSubmissionVerification(single, work);
    assert.ok(checks.withReserve! >= checks.withoutDraft!); assert.ok(submissionReadSteps(work) > 0);
    assert.deepEqual(work, before); assert.equal(work.verification, undefined);
    for (const reserve of [-1, 48001, NaN]) assert.throws(() => forecastAnswerGroupVerification(m, w, reserve), /reserve/);
    assert.throws(() => forecastAnswerGroupVerification(m, { ...w, attempts: 1 }), /unstarted/);
    const incomplete = { ...w, batches: w.batches.slice(1) };
    assert.throws(() => estimateAnswerIntegrationCost(f.p, f.items, m, incomplete), /inputs changed|mandatory/);
    assert.equal(store.jobs(f.p.id).filter(j => j.answerGroupWork || j.submissionWork).length, 0);
    console.log(JSON.stringify({ fixtureOnly: true, headroomForecast: cost, sharedChecks: forecast, individualChecks: checks }));
  } finally { store.close(); }
});

test("individual forecasts reuse exact numeric results across cohorts only inside one bounded synchronous action", () => {
  const store = new ProjectStore(":memory:");
  try {
    const { p, items } = fixture(store, 3);
    let retained: ((group: Submission[]) => unknown) | undefined;
    withAnswerIntegrationCosts(p, (estimate, stats) => {
      const probe = (group: Submission[]) => { const m = answerGroupMaterials(p, group); return estimate(group, m, planFreshAnswerGroup(m)); };
      probe(items.slice(0, 2)); probe(items); probe(items.slice(1));
      assert.equal(stats.individualPreparations, 3); assert.equal(stats.individualHits, 4);
      retained = probe;
      // Even same-ID body edits cannot reuse a prior forecast domain.
      p.sources[0]!.text += "Changed exact original context";
      probe(items.slice(0, 2)); assert.equal(stats.individualPreparations, 5);
      assert.equal(stats.individualHits, 4);
      const input = items[0]!.input; if (input.type !== "answer") assert.fail("Expected an answer fixture");
      input.questionText += "Changed saved question snapshot";
      probe(items.slice(0, 2)); assert.equal(stats.individualPreparations, 6); assert.equal(stats.individualHits, 5);
    });
    assert.throws(() => retained!(items.slice(0, 2)), /scope has closed/);
    withAnswerIntegrationCosts(p, (estimate, stats) => {
      const m = answerGroupMaterials(p, items.slice(0, 2)); estimate(items.slice(0, 2), m, planFreshAnswerGroup(m));
      assert.equal(stats.individualPreparations, 2); assert.equal(stats.individualHits, 0);
    });
  } finally { store.close(); }
});

test("cost diagnostic policies retain old missing headroom, reject private/future fields and cannot turn estimates into allowances", () => {
  const legacy = { policy: "complete-evidence-estimate-v1", sharedReadRequests: 1, sharedVerificationProxyRequests: 2,
    individualRequests: 2, selected: "shared", uncertainty: "draft-lookups-and-repairs-unknown" };
  assert.deepEqual(answerIntegrationCostSchema.parse(legacy), legacy);
  const current = { ...legacy, policy: "draft-headroom-estimate-v2", headroom: { sharedCharacters: 24000, individualCharacters: 18000,
    sharedWithoutDraft: 1, individualWithoutDraft: 2, basis: "reserved-draft" } };
  assert.deepEqual(answerIntegrationCostSchema.parse(current), current);
  for (const bad of [{ ...current, headroom: undefined }, { ...current, policy: "future-cost-policy" },
    { ...current, requestsGranted: 100 }, { ...current, headroom: { ...current.headroom, "PRIVATE body": "PRIVATE text" } },
    { ...current, headroom: { ...current.headroom, sharedWithoutDraft: -1 } }])
    assert.equal(answerIntegrationCostSchema.safeParse(bad).success, false);
});

test("Play routing forecasts its existing 48k shared output allowance without granting new capacity or repricing started groups", async () => {
  const store = new ProjectStore(":memory:"); let workflow: ProjectWorkflow | undefined;
  try {
    const { p, items } = fixture(store, 2), m = answerGroupMaterials(p, items), w = planFreshAnswerGroup(m), before = structuredClone(w);
    const cost = estimateAnswerIntegrationCost(p, items, m, w, { sharedDraftCharacters: 48000 })!;
    assert.equal(cost.policy, "draft-headroom-estimate-v2");
    if (cost.policy !== "draft-headroom-estimate-v2") assert.fail("Expected current forecast");
    assert.equal(cost.headroom.sharedCharacters, 48000); assert.equal(cost.headroom.individualCharacters, 18000);
    assert.deepEqual(w, before); assert.equal(w.responseCapacity, undefined); assert.equal(w.inputCapacity, undefined);
    assert.throws(() => estimateAnswerIntegrationCost(p, items, m, w, { sharedDraftCharacters: 32000 } as never), /reserve/);
    const selected = selectAnswerCohort(p, items, undefined, { sharedDraftCharacters: 48000 });
    assert.equal(selected.items.length, 2); assert.deepEqual(selected.costs.get(items[0]!.id), cost);
    workflow = new ProjectWorkflow(store, { async analyze(_p, { context }) {
      if (!context.manifest.answerGroupStage) return empty();
      return context.manifest.answerGroupStage.phase === "check" ? { answerGroupCheck: { valid: true, reason: "Complete original evidence agrees" } }
        : { answerGroupDraft: output(items) };
    } });
    workflow.configure(p.id, p.revision, store.workflow(p.id).settingsVersion, "play"); await workflow.wait(p.id);
    const done = store.jobs(p.id).find(j => j.answerGroupWork)!;
    assert.equal(done.status, "completed", done.diagnostic);
    assert.deepEqual(done.discoveryMetrics!.answerIntegration!.cost, cost);
    assert.equal(done.answerGroupWork!.responseCapacity!.characters, 48000, "Only existing explicit Play dispatch, not forecasting, adopts the existing allowance");
  } finally { await workflow?.close(); store.close(); }
});

function scopedFixture(store: ProjectStore, large = false, crossFeature = false, bulkyPins = false) {
  let p = store.create("Scoped shared answers", bulkyPins ? randomBytes(4200).toString("hex") : "Keep original target permissions", { providerID: "openai", modelID: "fixture" });
  if (crossFeature) p = store.organize(p.id, p.revision, [{ type: "upsert", epicID: "reports", title: "Reports", purpose: "Report behavior", dependencies: [] }]);
  const seed = store.beginJob(p.id, p.revision).job; store.claimJob(seed.id, Date.now() + 60000);
  store.finishJob(seed.id, { ...empty(), requirements: [0, 1].map(i => ({ epicID: crossFeature && i ? "reports" : "inbox",
    statement: `Retain behavior ${i}`, rationale: "Original requirement", acceptance: [`Behavior ${i} is retained`], sourceIDs: [p.sources[0]!.id] })) });
  p = store.get(p.id);
  for (const r of p.requirements) p = store.review(p.id, p.revision, r.id, "accepted", "Keep this original target");
  const questions = store.beginJob(p.id, p.revision).job; store.claimJob(questions.id, Date.now() + 60000);
  store.finishJob(questions.id, { ...empty(), questions: p.requirements.map(r => ({ epicID: r.epicID, text: bulkyPins ? randomBytes(4200).toString("hex") : `Which recovery for ${r.statement}?`,
    whyItMatters: "Settle this existing target", evidenceIDs: [r.id, p.sources[0]!.id], updateTargets: { format: 1 as const, requirementIDs: [r.id] },
    options: [{ label: "Retry", consequence: "Retry the operation" }, { label: "Stop", consequence: "Keep saved state" }] })) });
  p = store.get(p.id);
  if (large) for (let i = 0; i < 70; i++) p = store.note(p.id, p.revision, `Exact shared constraint ${i}: ${randomBytes(1000).toString("hex")}`, "project");
  const saved = p.questions.map(q => store.enqueue(p.id, { id: randomUUID(), auto: false, research: false,
    input: { type: "answer", questionID: q.id, questionText: q.text, sourceID: null, answer: { kind: "answer", text: bulkyPins ? randomBytes(4200).toString("hex") : "Retry this operation without losing saved state" } } }));
  store.applyQueued(p.id, saved.map(s => s.id)); p = store.get(p.id);
  const items = saved.map(s => store.submissions(p.id).find(item => item.id === s.id)!);
  assert.ok(items.every(item => !!item.answerScope));
  const draft: AnswerGroupDraft = { analysis: { summary: "Scoped shared changes", questions: [], requirements: [], retireQuestions: [], goals: [], actors: [], assumptions: [], specificationUpdates: { format: 1, changes: items.map(item => {
    const r = p.requirements.find(r => r.id === item.answerScope!.requirementIDs[0])!;
    return { type: "revise", requirementID: r.id, statement: r.statement, rationale: r.rationale,
      acceptance: [...r.acceptance, "Retry without losing saved state"], sourceIDs: [item.appliedSourceID!], reason: "Exact target decision" };
  }) } }, answers: items.map(item => ({ submissionID: item.id, outcome: "integrated", explanation: "Preserved its individual target permission" })) };
  return { p, items, draft };
}

function supportPackingFixture(store: ProjectStore, count = 12, scale = 1) {
  let p = store.create("Complete linked originals", "Retain every exact answer, question and requirement", { providerID: "openai", modelID: "fixture" });
  for (let offset = 0; offset < count; offset += 4) {
    const job = store.beginJob(p.id, p.revision).job; store.claimJob(job.id, Date.now() + 60000);
    store.finishJob(job.id, { ...empty(), questions: Array.from({ length: Math.min(4, count - offset) }, (_, i) => ({ epicID: "project",
      text: `Original question ${offset + i}: ${randomBytes(Math.round(2500 * scale)).toString("hex")}`, whyItMatters: "Preserve exact linked human support",
      evidenceIDs: [p.sources[0]!.id], options: [{ label: "Keep", consequence: "Keep this rule" }, { label: "Change", consequence: "Review this rule" }] })) });
    p = store.get(p.id);
    for (const q of p.questions.filter(q => q.status === "pending"))
      p = store.answer(p.id, p.revision, q.id, { kind: "answer", text: `Exact answer: ${randomBytes(Math.round(4500 * scale)).toString("hex")}` });
  }
  const originals = [...p.questions];
  for (let offset = 0; offset < count; offset += 6) {
    const job = store.beginJob(p.id, p.revision).job; store.claimJob(job.id, Date.now() + 60000);
    store.finishJob(job.id, { ...empty(), requirements: originals.slice(offset, offset + 6).map((q, i) => ({ epicID: "project",
      statement: `Original requirement ${offset + i}: ${randomBytes(Math.round(3000 * scale)).toString("hex")}`, rationale: "Exact original human choice",
      acceptance: [`Preserve original behavior ${offset + i}`], sourceIDs: [q.sourceID!] })) });
    p = store.get(p.id);
  }
  for (const r of p.requirements) p = store.review(p.id, p.revision, r.id, "accepted", "Keep the complete original rule");
  p = store.note(p.id, p.revision, `Independent original: ${randomBytes(1500).toString("hex")}`, "project");
  const job = store.beginJob(p.id, p.revision).job; store.claimJob(job.id, Date.now() + 60000);
  store.finishJob(job.id, { ...empty(), questions: [0, 1].map(i => ({ epicID: "project", text: `Keep new report behavior ${i}?`,
    whyItMatters: "Record a separate new choice", evidenceIDs: [p.sources[0]!.id],
    options: [{ label: "Keep", consequence: "Keep the report" }, { label: "Change", consequence: "Review the report" }] })) });
  p = store.get(p.id);
  const saved = p.questions.filter(q => q.status === "pending").map(q => store.enqueue(p.id, { id: randomUUID(), auto: false, research: false,
    input: { type: "answer", questionID: q.id, questionText: q.text, sourceID: null, answer: { kind: "answer", text: "Keep this new report exactly" } } }));
  store.applyQueued(p.id, saved.map(s => s.id)); p = store.get(p.id);
  const items = saved.map(s => store.submissions(p.id).find(item => item.id === s.id)!);
  return { p, items, draft: answerGroupDraftSchema.parse(output(items)) };
}

for (const dense of [false, true]) test(`support-unit verification reduces actual checks while explicitly checking every original with its complete recursive support (dense: ${dense})`, () => {
  const store = new ProjectStore(":memory:");
  try {
    const f = supportPackingFixture(store, dense ? 124 : 12, dense ? 0.1 : 1), m = answerGroupMaterials(f.p, f.items), counts: { reads: number; checks: number }[] = [];
    if (dense) assert.ok(m.evidenceIDs.length >= 500);
    for (const enabled of [false, true]) {
      const w = planAnswerGroup(m, true, true, true, true, enabled), job = store.beginJob(f.p.id, f.p.revision).job;
      const seen = new Set<string>(), units = new Set<string>(); let reads = 0, checks = 0;
      while (answerGroupProgress(w).phase !== "complete") {
        const phase = answerGroupProgress(w).phase, context = boundAnswerGroupEvidence(m, w, reads ? f.draft : undefined);
        assert.ok(context.manifest.characters <= context.manifest.budget);
        if (phase === "check") {
          checks++; const decoded = unpackShared(context.data);
          assert.deepEqual(decoded.draft, JSON.parse(JSON.stringify(f.draft)));
          const scope = (decoded.answerGroup as { evidencePage?: { verificationScope?: { unitRecordIDs: string[] } } }).evidencePage?.verificationScope;
          scope?.unitRecordIDs.forEach(id => units.add(id));
          context.manifest.includedIDs.forEach(id => seen.add(id));
          for (const r of f.p.requirements.filter(r => context.manifest.includedIDs.includes(r.id))) {
            for (const id of r.sourceIDs) {
              assert.ok(context.manifest.includedIDs.includes(id));
              const source = f.p.sources.find(s => s.id === id)!;
              if (source.questionID) assert.ok(context.manifest.includedIDs.includes(source.questionID));
            }
          }
          for (const record of m.records.filter(r => context.manifest.includedIDs.includes(r.record.id)))
            assert.deepEqual((decoded[record.field] as { id: string }[]).find(r => r.id === record.record.id), JSON.parse(JSON.stringify(record.record)));
        }
        w.attempts++;
        acceptAnswerGroup(m, w, reads ? f.draft : undefined, phase === "check"
          ? { answerGroupCheck: { valid: true, reason: "Every named original unit and complete support agree with the frozen draft" } }
          : reads++ ? { answerGroupKeep: true } : { answerGroupDraft: f.draft }, job);
      }
      for (const id of m.evidenceIDs) assert.ok(seen.has(id), id);
      if (enabled) for (const id of m.evidenceIDs.filter(id => !m.pins.has(id))) assert.ok(units.has(id), `Original must be explicitly named, not merely incidental support: ${id}`);
      assert.deepEqual(replayAnswerGroup(m, w).draft, f.draft);
      const stripped = structuredClone(w); delete stripped.verificationPacking;
      if (enabled) assert.throws(() => replayAnswerGroup(m, stripped), /inputs changed/);
      assert.deepEqual(store.get(f.p.id), f.p, "Core checks cannot publish partial changes");
      counts.push({ reads, checks });
      store.failJob(job.id, "interrupted", "Synthetic core-only comparison; no changes published");
    }
    assert.equal(counts[0]!.reads, counts[1]!.reads, "Reading evidence is not skipped");
    assert.ok(counts[1]!.checks < counts[0]!.checks, JSON.stringify(counts));
    console.log(JSON.stringify({ fixtureOnly: true, completeOriginals: m.evidenceIDs.length, legacy: counts[0], supportUnits: counts[1] }));
  } finally { store.close(); }
});

function supportPackingPrefix(store: ProjectStore, f: ReturnType<typeof supportPackingFixture>, enabled: boolean) {
  const m = answerGroupMaterials(f.p, f.items), w = planAnswerGroup(m, true, true, true, true, enabled);
  const job = store.beginJob(f.p.id, f.p.revision).job; store.claimJob(job.id, Date.now() + 60000);
  let draft: AnswerGroupDraft | undefined;
  while (answerGroupProgress(w).phase === "read") {
    boundAnswerGroupEvidence(m, w, draft); w.attempts++;
    draft = acceptAnswerGroup(m, w, draft, draft ? { answerGroupKeep: true } : { answerGroupDraft: f.draft }, job).draft;
  }
  boundAnswerGroupEvidence(m, w, draft); w.attempts++;
  acceptAnswerGroup(m, w, draft, { answerGroupCheck: { valid: true, reason: "This complete original/support page agrees" } }, job);
  assert.equal(answerGroupProgress(w).phase, "check");
  const context = boundAnswerGroupEvidence(m, w, draft);
  store.checkpointAnswerGroup(job.id, w, context.manifest); store.failJob(job.id, "interrupted", "Preserve paid support-unit verification");
  for (const item of f.items) { item.status = "needs-attention"; item.jobID = job.id; store.saveSubmission(item); }
  return { m, w, job: store.getJob(job.id), context };
}

/** Model older saved schedules explicitly; production now marks only genuinely
 * new groups, so historical-format tests must not create a new-policy group. */
function retainLegacyGroupPlan(store: ProjectStore, p: Project, items: Submission[]) {
  const m = answerGroupMaterials(p, items), w = planAnswerGroup(m, true), job = store.beginJob(p.id, p.revision).job;
  store.claimJob(job.id, Date.now() + 60000);
  const context = boundAnswerGroupEvidence(m, w);
  store.checkpointAnswerGroup(job.id, w, context.manifest);
  store.failJob(job.id, "interrupted", "Legacy schedule retained before its first paid call");
}

test("fresh support-unit groups use fewer actual adapter requests than a retained legacy schedule on the same portable project", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "support-unit-requests-")), store = new ProjectStore(":memory:"), clone = new ProjectStore(":memory:");
  try {
    const f = supportPackingFixture(store); store.connectWorkspace(f.p.id, f.p.revision, directory);
    const adopted = clone.openWorkspace(directory, f.p.model); retainLegacyGroupPlan(store, f.p, f.items);
    const counts: { reads: number; checks: number }[] = [];
    for (const target of [store, clone]) {
      const count = { reads: 0, checks: 0 };
      const done = await new DiscoveryService(target, { async analyze(_p, { context }) {
        if (context.manifest.answerGroupStage!.phase === "read") { count.reads++; return count.reads === 1 ? { answerGroupDraft: f.draft } : { answerGroupKeep: true }; }
        assert.equal(context.manifest.answerGroupStage!.phase, "check"); count.checks++;
        return { answerGroupCheck: { valid: true, reason: "Each original and complete support agrees with the same frozen draft" } };
      } }).analyze(f.p.id, adopted.revision, { answerGroup: true, submissionIDs: f.items.map(s => s.id), research: false });
      assert.equal(done.status, "completed", done.diagnostic); assert.deepEqual(done.result, f.draft.analysis);
      assert.equal(target.getJob(done.id).discoveryMetrics!.requests.length, count.reads + count.checks);
      assert.equal(done.answerGroupWork!.verificationPacking, target === clone ? "support-units-v1" : undefined);
      counts.push(count);
    }
    assert.equal(counts[0]!.reads, counts[1]!.reads); assert.ok(counts[1]!.checks < counts[0]!.checks);
    console.log(JSON.stringify({ fixtureOnly: true, actualAdapterRequests: counts.map(c => c.reads + c.checks), legacy: counts[0], supportUnits: counts[1] }));
  } finally { clone.close(); store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("support-unit repair restarts every check, keeps paid reads and retains indispensable joint counterparts", () => {
  const store = new ProjectStore(":memory:");
  try {
    const f = supportPackingFixture(store), { m, w, job } = supportPackingPrefix(store, f, true);
    const paid = structuredClone(w.receipts), context = boundAnswerGroupEvidence(m, w, f.draft);
    const counterpart = f.p.requirements.find(r => context.manifest.includedIDs.includes(r.id))!.id;
    const missing = f.p.requirements.find(r => !context.manifest.includedIDs.includes(r.id))!.id;
    w.attempts++; acceptAnswerGroup(m, w, f.draft, { answerGroupEvidence: { recordIDs: [missing], withRecordIDs: [counterpart] } }, job);
    const joint = boundAnswerGroupEvidence(m, w, f.draft);
    for (const id of [missing, counterpart]) {
      assert.ok(joint.manifest.includedIDs.includes(id));
      for (const sourceID of f.p.requirements.find(r => r.id === id)!.sourceIDs) assert.ok(joint.manifest.includedIDs.includes(sourceID));
    }
    w.attempts++; acceptAnswerGroup(m, w, f.draft, { answerGroupCheck: { valid: false, reason: "A new acceptance scenario needs a faithful correction" } }, job);
    const fixed = structuredClone(f.draft); fixed.analysis.requirements[0]!.acceptance.push("Keep all original evidence unchanged");
    w.attempts++; acceptAnswerGroup(m, w, f.draft, { answerGroupRepair: fixed }, job);
    assert.equal(answerGroupProgress(w).phase, "check");
    const units = new Set<string>(); let checks = 0;
    while (answerGroupProgress(w).phase !== "complete") {
      const page = boundAnswerGroupEvidence(m, w, fixed), decoded = unpackShared(page.data);
      const scope = (decoded.answerGroup as { evidencePage: { verificationScope: { unitRecordIDs: string[] } } }).evidencePage.verificationScope;
      scope.unitRecordIDs.forEach(id => units.add(id));
      assert.deepEqual(decoded.draft, JSON.parse(JSON.stringify(fixed)));
      w.attempts++; checks++;
      acceptAnswerGroup(m, w, fixed, { answerGroupCheck: { valid: true, reason: "Every detailed original agrees with the corrected full draft" } }, job);
    }
    for (const id of m.evidenceIDs.filter(id => !m.pins.has(id))) assert.ok(units.has(id), id);
    assert.ok(checks >= 2, "The prior valid page cannot certify this repaired draft");
    assert.deepEqual(w.receipts.slice(0, paid.length), paid); assert.deepEqual(replayAnswerGroup(m, w).draft, fixed);
    const changed = structuredClone(f.p); changed.sources.find(s => s.id === f.p.requirements[0]!.sourceIDs[0])!.text += "Changed original";
    assert.throws(() => replayAnswerGroup(answerGroupMaterials(changed, f.items), w), /inputs changed|support.*changed/i);
  } finally { store.close(); }
});

test("support-unit checks bring an explicitly requested independent original forward without splitting its support", () => {
  const store = new ProjectStore(":memory:");
  try {
    const f = supportPackingFixture(store), { m, w, job } = supportPackingPrefix(store, f, true);
    const page = boundAnswerGroupEvidence(m, w, f.draft), missing = f.p.sources.find(s => s.kind === "note" && !page.manifest.includedIDs.includes(s.id))!;
    assert.ok(missing);
    w.attempts++; acceptAnswerGroup(m, w, f.draft, { answerGroupEvidence: { recordIDs: [missing.id] } }, job);
    const next = boundAnswerGroupEvidence(m, w, f.draft);
    assert.ok(next.manifest.includedIDs.includes(missing.id));
    const decoded = unpackShared(next.data);
    assert.deepEqual((decoded.sources as { id: string }[]).find(s => s.id === missing.id), JSON.parse(JSON.stringify(missing)));
    assert.deepEqual(replayAnswerGroup(m, w).draft, f.draft);
  } finally { store.close(); }
});

test("93 to 94 preserves old paid layouts and new support policies across rollback, reopen, portable clone and cancelled continuation", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "support-verification-upgrade-")), path = join(directory, "state.sqlite"); let store = new ProjectStore(path);
  try {
    const old = supportPackingFixture(store), legacy = supportPackingPrefix(store, old, false), savedLegacy = structuredClone(legacy.job);
    assert.equal(savedLegacy.answerGroupWork!.verificationPacking, undefined);
    store.close(); let db = new Database(path);
    db.exec("DELETE FROM migration_history WHERE version>=94; PRAGMA user_version=93; CREATE TRIGGER interrupt_support_upgrade BEFORE INSERT ON migration_history WHEN NEW.version=94 BEGIN SELECT RAISE(ABORT, 'interrupted support upgrade'); END;"); db.close();
    assert.throws(() => new ProjectStore(path), /interrupted support upgrade/);
    db = new Database(path); assert.equal(db.pragma("user_version", { simple: true }), 93);
    assert.deepEqual(JSON.parse((db.prepare("SELECT payload FROM jobs WHERE id=?").get(savedLegacy.id) as { payload: string }).payload), savedLegacy);
    db.exec("DROP TRIGGER interrupt_support_upgrade"); db.close();
    for (let i = 0; i < 2; i++) { store = new ProjectStore(path); assert.deepEqual(store.getJob(savedLegacy.id), savedLegacy); if (!i) store.close(); }
    const f = supportPackingFixture(store), fresh = supportPackingPrefix(store, f, true), saved = structuredClone(fresh.job);
    store.close();
    for (let i = 0; i < 2; i++) {
      store = new ProjectStore(path); assert.deepEqual(store.getJob(saved.id), saved); assert.deepEqual(store.getJob(savedLegacy.id), savedLegacy);
      assert.deepEqual(replayAnswerGroup(fresh.m, store.getJob(saved.id).answerGroupWork!).draft, f.draft); if (!i) store.close();
    }
    const files = renderWorkspace(f.p, undefined, continuationState(f.p, store.jobs(f.p.id), store.submissions(f.p.id), rev => store.get(f.p.id, rev)));
    assert.equal(JSON.parse(files["state.json"]!).formatVersion, 64);
    assert.doesNotThrow(() => decodePortable(files, f.p.model));
    assert.throws(() => decodePortable({ ...files, "state.json": JSON.stringify({ ...JSON.parse(files["state.json"]!), formatVersion: 63 }) }, f.p.model), /format 64/);
    const folder = join(directory, "clone");
    for (const [name, text] of Object.entries(files)) { const target = join(folder, ".reqwizit", name); mkdirSync(resolve(target, ".."), { recursive: true }); writeFileSync(target, text); }
    const clone = new ProjectStore(":memory:");
    try {
      const p = clone.openWorkspace(folder, f.p.model); assert.deepEqual(clone.getJob(saved.id).answerGroupWork, saved.answerGroupWork);
      const controller = new AbortController(); let cancelledCalls = 0;
      const cancelled = await new DiscoveryService(clone, { async analyze(_p, { context }) {
        assert.equal(context.manifest.answerGroupStage!.phase, "check"); cancelledCalls++;
        controller.abort(new DOMException("Cancelled", "AbortError")); return {};
      } }).analyze(p.id, p.revision, { answerGroup: true, submissionIDs: f.items.map(s => s.id), signal: controller.signal });
      assert.equal(cancelled.status, "cancelled"); assert.equal(cancelledCalls, 1);
      assert.deepEqual(cancelled.answerGroupWork!.receipts, saved.answerGroupWork!.receipts);
      assert.equal(cancelled.answerGroupWork!.attempts, saved.answerGroupWork!.attempts + 1);
      let calls = 0;
      const completed = await new DiscoveryService(clone, { async analyze(_p, { context }) {
        assert.equal(context.manifest.answerGroupStage!.phase, "check"); calls++;
        return { answerGroupCheck: { valid: true, reason: "Exact original support agrees with the frozen full draft" } };
      } }).analyze(p.id, p.revision, { answerGroup: true, submissionIDs: f.items.map(s => s.id) });
      assert.equal(completed.status, "completed", completed.diagnostic); assert.ok(calls > 0);
      assert.deepEqual(completed.answerGroupWork!.receipts.slice(0, saved.answerGroupWork!.receipts.length), saved.answerGroupWork!.receipts);
      assert.equal(completed.answerGroupWork!.verificationPacking, "support-units-v1");
    } finally { clone.close(); }
    store.close(); db = new Database(path);
    const future = structuredClone(saved); (future.answerGroupWork as unknown as { verificationPacking: string }).verificationPacking = "future-support-policy";
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(future), saved.id);
    db.exec("DELETE FROM migration_history WHERE version>=94; PRAGMA user_version=93"); db.close();
    assert.throws(() => new ProjectStore(path), /Invalid literal/);
    db = new Database(path); assert.equal(db.pragma("user_version", { simple: true }), 93);
    assert.deepEqual(JSON.parse((db.prepare("SELECT payload FROM jobs WHERE id=?").get(saved.id) as { payload: string }).payload), future);
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(saved), saved.id); db.close();
    store = new ProjectStore(path); assert.deepEqual(store.getJob(saved.id), saved);
  } finally { try { store.close(); } catch { /* Rejected startup closes itself. */ } rmSync(directory, { recursive: true, force: true }); }
});

test("scoped proposal cursor retains the complete check union, authenticates targets and restarts every check after repair", () => {
  const store = new ProjectStore(":memory:");
  try {
    const { p, items, draft } = scopedFixture(store, true), material = answerGroupMaterials(p, items), work = planAnswerGroup(material, true);
    const old = planAnswerGroup(material, true, true, true, false);
    assert.ok(work.proposalRead); assert.equal(old.proposalRead, undefined);
    assert.deepEqual([...work.batches.flat()].sort(), [...old.batches.flat()].sort(), "Catalogue regrouping retains every mandatory original");
    assert.notEqual(work.planKey, old.planKey);
    const job = store.beginJob(p.id, p.revision).job;
    boundAnswerGroupEvidence(material, work); work.attempts++;
    acceptAnswerGroup(material, work, undefined, { answerGroupDraft: draft }, job);
    assert.equal(answerGroupProgress(work).completed, 1); assert.equal(answerGroupProgress(work).phase, "check");
    const check = boundAnswerGroupEvidence(material, work, draft); work.attempts++;
    acceptAnswerGroup(material, work, draft, { answerGroupCheck: { valid: false, reason: "One acceptance scenario needs a faithful correction" } }, job);
    assert.equal(answerGroupProgress(work).phase, "repair");
    const repaired = structuredClone(draft); repaired.analysis.specificationUpdates!.changes.forEach(c => { if (c.type === "revise") c.acceptance.push("The retry retains all saved state"); });
    work.attempts++;
    const repairContext = answerGroupContext(material, work, draft);
    assert.ok(repaired.analysis.specificationUpdates!.changes.every(c => repairContext.manifest.includedIDs.includes(c.requirementID)));
    acceptAnswerGroup(material, work, draft, { answerGroupRepair: repaired }, job);
    assert.equal(answerGroupProgress(work).completed, 1); assert.equal(answerGroupProgress(work).phase, "check");
    const seen = new Set<string>();
    while (answerGroupProgress(work).phase !== "complete") {
      const context = boundAnswerGroupEvidence(material, work, repaired); context.manifest.includedIDs.forEach(id => seen.add(id)); work.attempts++;
      acceptAnswerGroup(material, work, repaired, { answerGroupCheck: { valid: true, reason: "This exact unit agrees with the corrected complete draft" } }, job);
    }
    for (const id of material.evidenceIDs) assert.ok(seen.has(id), id);
    const tampered = structuredClone(work); tampered.proposalRead!.recordIDs.pop();
    assert.throws(() => replayAnswerGroup(material, tampered), /targets\/support changed/);
    assert.throws(() => replayAnswerGroup(material, { ...work, proposalRead: undefined }), /inputs changed|step|evidence|receipt|attempt/i);
    assert.ok(check.manifest.characters <= check.manifest.budget);
  } finally { store.close(); }
});

test("headroom-aware automatic routing uses two actual individual calls instead of five manual shared calls for the same target drafts", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "headroom-routing-")), store = new ProjectStore(":memory:"), clone = new ProjectStore(":memory:");
  let workflow: ProjectWorkflow | undefined;
  try {
    const f = scopedFixture(store, false, false, true); let p = f.p;
    for (let i = 0; i < 8; i++) p = store.note(p.id, p.revision, `Exact background ${i}: ${randomBytes(5900).toString("hex")}`, "inbox");
    const m = answerGroupMaterials(p, f.items), legacy = estimateAnswerIntegrationCost(p, f.items, m, planAnswerGroup(m, true));
    assert.equal(legacy, undefined, "The old read-phase proxy cannot price this fitting proposal-first group");
    const current = estimateAnswerIntegrationCost(p, f.items, m, planFreshAnswerGroup(m))!;
    assert.equal(current.policy, "draft-headroom-estimate-v2"); assert.equal(current.selected, "individual");
    if (current.policy !== "draft-headroom-estimate-v2") assert.fail("Expected current forecast policy");
    assert.equal(current.headroom.basis, "draftless-fallback", "Unknown reserve fit must remain explicit, not a fabricated guarantee");
    store.connectWorkspace(p.id, p.revision, directory); clone.openWorkspace(directory, p.model);
    let sharedCalls = 0, individualCalls = 0;
    const shared = await new DiscoveryService(store, { async analyze(_p, { context }) {
      sharedCalls++; return context.manifest.answerGroupStage!.phase === "read" ? { answerGroupDraft: f.draft }
        : { answerGroupCheck: { valid: true, reason: "All complete original units agree with the same target drafts" } };
    } }).analyze(p.id, p.revision, { answerGroup: true, submissionIDs: f.items.map(item => item.id), research: false });
    assert.equal(shared.status, "completed", shared.diagnostic);
    workflow = new ProjectWorkflow(clone, { async analyze(_p, { context }) {
      const submissionID = context.manifest.submissionIDs?.[0];
      if (!submissionID) return empty();
      individualCalls++; assert.equal(context.manifest.answerGroupStage, undefined);
      const item = f.items.find(s => s.id === submissionID)!;
      return { ...empty(), specificationUpdates: { format: 1, changes: f.draft.analysis.specificationUpdates!.changes.filter(c => item.answerScope!.requirementIDs.includes(c.requirementID)) } };
    } });
    workflow.configure(p.id, clone.projectRevision(p.id), clone.workflow(p.id).settingsVersion, "continue-continuous"); await workflow.wait(p.id);
    const jobs = clone.jobs(p.id).filter(j => j.context?.submissionIDs?.length);
    assert.equal(jobs.length, 2); assert.ok(jobs.every(j => j.status === "completed"));
    assert.equal(individualCalls, 2); assert.equal(sharedCalls, 5);
    const changes = jobs.flatMap(j => j.result?.specificationUpdates?.changes ?? []).sort((a, b) => a.requirementID.localeCompare(b.requirementID));
    assert.deepEqual(changes, [...f.draft.analysis.specificationUpdates!.changes].sort((a, b) => a.requirementID.localeCompare(b.requirementID)));
    const diagnostic = jobs[0]!.discoveryMetrics!.answerIntegration!;
    assert.equal(diagnostic.reason, "estimated-cost"); assert.deepEqual(diagnostic.cost, current);
    assert.deepEqual(clone.submissions(p.id).map(s => s.input), f.items.map(s => s.input));
    console.log(JSON.stringify({ fixtureOnly: true, manualSharedCalls: sharedCalls, automaticIndividualCalls: individualCalls, forecast: current }));
  } finally { await workflow?.close(); clone.close(); store.close(); rmSync(directory, { recursive: true, force: true }); }
});

for (const oversizedDraft of [false, true]) test(`direct scoped admission bypasses unused background reads, retaining actual frozen-draft verification bounds (oversized draft: ${oversizedDraft})`, async () => {
  const store = new ProjectStore(":memory:");
  try {
    const f = scopedFixture(store, false, false, true); let p = f.p; const evidence: string[] = [];
    for (let i = 0; i < 8; i++) {
      p = store.note(p.id, p.revision, `Exact background original ${i}: ${randomBytes(5900).toString("hex")}`, "inbox");
      evidence.push(p.sources.at(-1)!.id);
    }
    const m = answerGroupMaterials(p, f.items);
    assert.throws(() => planAnswerGroup(m, true, true, true, false), error => {
      assert.ok(error instanceof AnswerGroupFitError); assert.equal(error.kind, "evidence-unit");
      const d = error.breakdown!;
      assert.equal(d.kind, "evidence-unit"); assert.equal(d.unitRecords, 1);
      assert.ok(d.packetCharacters + d.draftReserve > d.budget);
      assert.ok(d.pinnedRecords > 0); assert.ok(d.unitRawCharacters > 0);
      assert.ok(!JSON.stringify(d).includes(p.id)); return true;
    });
    const w = planAnswerGroup(m, true); assert.ok(w.proposalRead); assert.equal(w.batches.length, 1);
    const selected = selectAnswerCohort(p, f.items);
    assert.equal(selected.items.length, 0, "Automatic routing can choose two fitting individual calls instead of five shared calls; manual group admission still works below");
    assert.equal(selected.search.higherEstimatedCost, 1);
    assert.equal(selected.costs.get(f.items[0]!.id)!.individualRequests, 2);
    assert.equal(selected.search.evidenceUnit, 0);
    assert.ok(evidence.every(id => !w.proposalRead!.recordIDs.includes(id)), "Unrelated background is not silently pulled into proposal admission");
    const checked = new Set<string>(); let reads = 0, checks = 0;
    const draft = structuredClone(f.draft);
    if (oversizedDraft) for (const change of draft.analysis.specificationUpdates!.changes) if (change.type === "revise") change.rationale = randomBytes(4500).toString("hex");
    const done = await new DiscoveryService(store, { async analyze(_project, { context }) {
      assert.ok(context.manifest.characters <= 96000); assert.deepEqual(store.get(p.id).requirements, p.requirements);
      if (context.manifest.answerGroupStage!.phase === "read") { reads++; return { answerGroupDraft: draft }; }
      checks++; context.manifest.includedIDs.forEach(id => checked.add(id));
      return { answerGroupCheck: { valid: true, reason: "This complete original and all its support agree with both scoped target changes" } };
    } }).analyze(p.id, p.revision, { answerGroup: true, submissionIDs: f.items.map(s => s.id), research: false });
    assert.equal(reads, 1);
    if (oversizedDraft) {
      assert.equal(done.status, "failed", done.diagnostic); assert.match(done.diagnostic!, /cannot fit|input budget/);
      assert.equal(checks, 0, "An oversized actual check must stop before dispatch, not drop a background unit");
      assert.deepEqual(store.get(p.id).requirements, p.requirements);
      const original = structuredClone(done);
      const retry = await new DiscoveryService(store, { async analyze() { assert.fail("No repeated proposal or oversized verification call"); } })
        .analyze(p.id, p.revision, { answerGroup: true, submissionIDs: f.items.map(s => s.id), research: false });
      assert.equal(retry.status, "failed"); assert.deepEqual(retry.answerGroupWork!.receipts, original.answerGroupWork!.receipts);
      assert.deepEqual(store.getJob(done.id), original); return;
    }
    assert.equal(done.status, "completed", done.diagnostic); assert.ok(checks > 0);
    const packing = store.getJob(done.id).discoveryMetrics!.answerGroupPacking!;
    assert.ok(packing.probes > 0); assert.equal(packing.probes, packing.measuredPackets + packing.reusedMeasurements);
    assert.deepEqual(store.discoveryDiagnostics(p.id, [done.id]).runs[0]!.measurements!.answerGroupPacking, packing);
    for (const id of [...m.evidenceIDs, ...evidence]) assert.ok(checked.has(id), id);
    console.log(JSON.stringify({ fixtureOnly: true, rejectedUnusedAllReadSchedule: true, proposalRequests: reads, verificationRequests: checks }));
  } finally { store.close(); }
});

for (const crossFeature of [false, true]) test(`scoped shared answers retain per-source target permissions, not union authority (cross-feature: ${crossFeature})`, () => {
  const store = new ProjectStore(":memory:");
  try {
    const { p, items, draft } = scopedFixture(store, false, crossFeature), m = answerGroupMaterials(p, items), w = planAnswerGroup(m, true);
    const job = store.beginJob(p.id, p.revision).job;
    assert.equal(w.scopePolicy, "per-answer-targets-v1");
    assert.match(discoveryPrompt(p, answerGroupContext(m, w)), /SCOPED ANSWER AUTHORITY/);
    assert.doesNotThrow(() => acceptAnswerGroup(m, { ...structuredClone(w), attempts: 1 }, undefined, { answerGroupDraft: draft }, job));
    for (const kind of ["swap", "combine", "new", "question-union", "pending-swap", "refinement-outside"] as const) {
      const bad = structuredClone(draft), c = bad.analysis.specificationUpdates!.changes[0]!;
      if (kind === "swap") c.sourceIDs = [items[1]!.appliedSourceID!];
      if (kind === "combine") c.sourceIDs.push(items[1]!.appliedSourceID!);
      if (kind === "new") bad.analysis.requirements.push({ epicID: "inbox", statement: "Unrelated new behavior", rationale: "Not authorized", acceptance: ["Does something new"], sourceIDs: [items[0]!.appliedSourceID!] });
      if (kind === "question-union") bad.analysis.questions.push({ epicID: "inbox", text: "Combine these targets?", whyItMatters: "Not one answer's scope",
        evidenceIDs: p.requirements.map(r => r.id), options: [{ label: "Yes", consequence: "Combine" }, { label: "No", consequence: "Separate" }] });
      if (kind === "pending-swap") bad.analysis.pendingChanges = { format: 1, changes: [{ type: "withdraw-requirement", requirementID: p.requirements[0]!.id, sourceIDs: [items[1]!.appliedSourceID!], reason: "Wrong answer" }] };
      if (kind === "refinement-outside") bad.analysis.refinements = [{ requirementID: p.sources[0]!.id, statement: "Outside target", rationale: "Not authorized", acceptance: ["Different"], reason: "Wrong target" }];
      assert.throws(() => acceptAnswerGroup(m, { ...w, attempts: 1 }, undefined, { answerGroupDraft: bad }, job), /Scoped|scope|target|feature/);
    }
    assert.throws(() => replayAnswerGroup(m, { ...w, scopePolicy: undefined }), /target permissions/);
    const changed = structuredClone(items); changed[0]!.answerScope!.requirementIDs = [p.requirements[1]!.id];
    assert.throws(() => answerGroupMaterials(p, changed), /scope provenance/);
    assert.throws(() => answerGroupMaterials(p, [items[0]!, { ...items[1]!, answerScope: undefined }]), /scope provenance|cohorts/);
  } finally { store.close(); }
});

for (const crossFeature of [false, true]) test(`workflow shares fresh scoped answers only when cheaper, checks every mandatory original and publishes atomically (cross-feature: ${crossFeature})`, async () => {
  const store = new ProjectStore(":memory:"); let workflow: ProjectWorkflow | undefined;
  try {
    const { p, items, draft } = scopedFixture(store, true, crossFeature), m = answerGroupMaterials(p, items), plan = planAnswerGroup(m, true);
    const cost = estimateAnswerIntegrationCost(p, items, m, plan)!; assert.equal(cost.selected, "shared");
    const reads = new Set<string>(), checks = new Set<string>(); let requests = 0;
    workflow = new ProjectWorkflow(store, { async analyze(_p, { context }) {
      if (!context.manifest.answerGroupStage) throw new Error("Fixture stops after saved-input processing");
      requests++;
      assert.deepEqual(store.get(p.id).requirements, p.requirements, "No partial publication");
      if (context.manifest.answerGroupStage.phase === "check") {
        context.manifest.includedIDs.forEach(id => checks.add(id));
        return { answerGroupCheck: { valid: true, reason: "Every supplied original agrees with both separately authorized target changes" } };
      }
      const first = !reads.size; context.manifest.includedIDs.forEach(id => reads.add(id));
      return first ? { answerGroupDraft: draft } : { answerGroupKeep: true };
    } });
    workflow.configure(p.id, p.revision, store.workflow(p.id).settingsVersion, "continue-continuous"); await workflow.wait(p.id);
    const job = store.jobs(p.id).find(j => j.answerGroupWork)!;
    assert.equal(job?.status, "completed", job?.diagnostic); assert.equal(job.discoveryMetrics!.answerIntegration!.reason, "shared");
    assert.ok(job.answerGroupWork!.proposalRead, "New oversized scoped groups propose from exact target support only");
    assert.ok(reads.size < m.evidenceIDs.length, "Background is not redundantly read before full verification");
    for (const id of job.answerGroupWork!.proposalRead!.recordIDs) assert.ok(reads.has(id), id);
    for (const id of m.evidenceIDs) assert.ok(checks.has(id), id);
    const diagnostics = store.discoveryDiagnostics(p.id, [job.id]).runs[0]!;
    assert.equal(diagnostics.savedWork!.remainingSteps, 0); assert.equal(diagnostics.savedWork!.totalSteps, 2);
    assert.ok(requests < cost.individualRequests, `${requests} shared versus ${cost.individualRequests} scoped individual`);
    assert.ok(items.every(item => store.submissions(p.id).find(s => s.id === item.id)!.status === "completed"));
    console.log(JSON.stringify({ fixtureOnly: true, scopedAnswers: items.length, sharedRequests: requests, individualRequests: cost.individualRequests }));
  } finally { await workflow?.close(); store.close(); }
});

test("measured scoped shared processing uses fewer actual requests than sequential individual processing of the same portable fixture", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "scoped-actual-baseline-")); const store = new ProjectStore(":memory:"), clone = new ProjectStore(":memory:");
  try {
    const { p, items, draft } = scopedFixture(store, true); store.connectWorkspace(p.id, p.revision, directory); clone.openWorkspace(directory, p.model);
    let individualRequests = 0, sharedRequests = 0;
    for (const item of items) {
      const target = p.requirements.find(r => item.answerScope!.requirementIDs.includes(r.id))!;
      const result = await new DiscoveryService(clone, { async analyze(_p, { context }) {
        individualRequests++; assert.ok(context.manifest.submissionStage);
        if (context.manifest.submissionStage.phase === "check") return { submissionCheck: { valid: true, reason: "Exact original agrees with this one target change" } };
        return { ...empty(), specificationUpdates: { format: 1, changes: draft.analysis.specificationUpdates!.changes.filter(c => c.requirementID === target.id) } };
      } }).analyze(p.id, clone.projectRevision(p.id), { isolatedTask: true, requiredEpicIDs: [target.epicID],
        recordIDs: [item.appliedSourceID!, item.answerScope!.questionID, ...item.answerScope!.requirementIDs], submissionIDs: [item.id], research: false });
      assert.equal(result.status, "completed", result.diagnostic);
      assert.deepEqual(result.result!.specificationUpdates!.changes, draft.analysis.specificationUpdates!.changes.filter(c => c.requirementID === target.id),
        "Each individual schedule fully verifies the same exact target draft; normal pending-input publication holds remain in force");
    }
    const result = await new DiscoveryService(store, { async analyze(_p, { context }) {
      sharedRequests++;
      return context.manifest.answerGroupStage!.phase === "read" ? { answerGroupDraft: draft }
        : { answerGroupCheck: { valid: true, reason: "Every supplied original agrees with the entire independently authorized draft" } };
    } }).analyze(p.id, p.revision, { answerGroup: true, submissionIDs: items.map(s => s.id), research: false });
    assert.equal(result.status, "completed", result.diagnostic);
    assert.ok(sharedRequests < individualRequests, `${sharedRequests} shared vs ${individualRequests} actual individual requests`);
    assert.deepEqual(result.result!.specificationUpdates!.changes, draft.analysis.specificationUpdates!.changes);
    assert.equal(clone.get(p.id).refinements.filter(r => r.status === "pending").length, 2,
      "Individual processing retains shared-dependency publication holds rather than silently treating the other waiting answer as processed");
    console.log(JSON.stringify({ fixtureOnly: true, scopedAnswers: 2, actualSharedRequests: sharedRequests, actualIndividualRequests: individualRequests }));
  } finally { clone.close(); store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("85 to 86 preserves scoped paid reads, rejects future permissions transactionally and resumes portable 57 without replay", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "scoped-group-upgrade-")), file = join(directory, "state.sqlite");
  let store = new ProjectStore(file);
  try {
    const { p, items, draft } = scopedFixture(store); retainLegacyGroupPlan(store, p, items);
    const job = store.beginJob(p.id, p.revision).job;
    store.claimJob(job.id, Date.now() + 60000);
    const paused = await runAnswerGroup(store, { async analyze() { return { answerGroupDraft: draft }; } }, p, job, items,
      { signal: new AbortController().signal, limits: { requests: 1, durationMs: 60000 } });
    assert.equal(paused.status, "interrupted"); const original = structuredClone(paused);
    const wire = renderWorkspace(p, undefined, continuationState(p, store.jobs(p.id), store.submissions(p.id), r => store.get(p.id, r)));
    assert.equal(JSON.parse(wire["state.json"]!).formatVersion, 57);
    assert.deepEqual(decodePortable(wire, p.model).continuation.jobs.find(j => j.id === job.id)!.answerGroupWork, original.answerGroupWork);
    assert.throws(() => decodePortable({ ...wire, "state.json": JSON.stringify({ ...JSON.parse(wire["state.json"]!), formatVersion: 56 }) }, p.model), /format 57/);
    const folder = join(directory, "portable"); mkdirSync(folder); store.connectWorkspace(p.id, p.revision, folder);
    const clone = new ProjectStore(":memory:");
    try {
      const adopted = clone.openWorkspace(folder, p.model); let requests = 0;
      const completed = await new DiscoveryService(clone, { async analyze(_p, { context }) {
        requests++; assert.equal(context.manifest.answerGroupStage!.phase, "check");
        return { answerGroupCheck: { valid: true, reason: "Both exact scoped decisions agree with every original" } };
      } }).analyze(adopted.id, adopted.revision, { answerGroup: true, submissionIDs: items.map(s => s.id), research: false });
      assert.equal(completed.status, "completed", completed.diagnostic); assert.equal(requests, 1);
      assert.deepEqual(completed.answerGroupWork!.receipts[0], original.answerGroupWork!.receipts[0]);
    } finally { clone.close(); }
    store.close(); let db = new Database(file);
    db.exec("DELETE FROM migration_history WHERE version>=86; PRAGMA user_version=85; CREATE TRIGGER fail_scope_upgrade BEFORE INSERT ON migration_history WHEN NEW.version=86 BEGIN SELECT RAISE(ABORT, 'interrupted scope migration'); END;"); db.close();
    assert.throws(() => new ProjectStore(file), /interrupted scope migration/);
    db = new Database(file); assert.equal(db.pragma("user_version", { simple: true }), 85); db.exec("DROP TRIGGER fail_scope_upgrade");
    const future = JSON.parse(JSON.stringify(original)); future.answerGroupWork.scopePolicy = "future-scope-policy";
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(future), job.id); db.close();
    assert.throws(() => new ProjectStore(file));
    db = new Database(file); assert.equal(db.pragma("user_version", { simple: true }), 85);
    assert.equal((db.prepare("SELECT payload FROM jobs WHERE id=?").get(job.id) as { payload: string }).payload, JSON.stringify(future));
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(original), job.id); db.close();
    for (let reopen = 0; reopen < 2; reopen++) { store = new ProjectStore(file); assert.deepEqual(store.getJob(job.id), original); store.close(); }
  } finally { try { store.close(); } catch { /* Failed startup closes its connection. */ } rmSync(directory, { recursive: true, force: true }); }
});

test("paid individual scoped work cannot be regrouped or gain fresh attempts", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const { p, items } = scopedFixture(store, true), item = items[0]!;
    const paid = await new DiscoveryService(store, { async analyze() { return empty(); } }, { stagedLimits: { requests: 1, durationMs: 300000 } })
      .analyze(p.id, p.revision, { submissionIDs: [item.id], requiredEpicIDs: ["inbox"], recordIDs: [item.appliedSourceID!, item.answerScope!.questionID, ...item.answerScope!.requirementIDs],
        isolatedTask: true, research: false });
    assert.equal(paid.status, "interrupted", paid.diagnostic); assert.equal(paid.submissionWork!.receipts.length, 1);
    const original = structuredClone(paid);
    const rejected = await new DiscoveryService(store, { async analyze() { assert.fail("Paid individual reads cannot acquire a new shared allowance"); } })
      .analyze(p.id, p.revision, { submissionIDs: items.map(s => s.id), answerGroup: true, research: false });
    assert.equal(rejected.status, "failed"); assert.match(rejected.diagnostic!, /Already-started/);
    assert.deepEqual(store.getJob(paid.id), original); assert.deepEqual(store.get(p.id), p);
  } finally { store.close(); }
});

test("86 to 87 preserves paid all-read scoped schedules instead of adopting target-first proposals", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "old-scoped-reads-")), file = join(directory, "state.sqlite"); let store = new ProjectStore(file);
  try {
    const { p, items } = scopedFixture(store, true), m = answerGroupMaterials(p, items), work = planAnswerGroup(m, true, true, true, false);
    const job = store.beginJob(p.id, p.revision).job; store.claimJob(job.id, Date.now() + 60000);
    const context = boundAnswerGroupEvidence(m, work); work.attempts++;
    const draft = answerGroupDraftSchema.parse({ analysis: empty(), answers: items.map(s => ({ submissionID: s.id, outcome: "no-change", explanation: "Already represented" })) });
    acceptAnswerGroup(m, work, undefined, { answerGroupDraft: draft }, job);
    store.checkpointAnswerGroup(job.id, work, context.manifest); store.failJob(job.id, "interrupted", "Retain this original paid read");
    const paid = structuredClone(store.getJob(job.id)); assert.equal(paid.answerGroupWork!.proposalRead, undefined);
    store.close(); const db = new Database(file); db.exec("DELETE FROM migration_history WHERE version>=87; PRAGMA user_version=86"); db.close();
    for (let reopen = 0; reopen < 2; reopen++) { store = new ProjectStore(file); assert.deepEqual(store.getJob(job.id), paid); store.close(); }
    store = new ProjectStore(file); let reads = 0;
    const done = await new DiscoveryService(store, { async analyze(_p, { context }) {
      if (context.manifest.answerGroupStage!.phase === "read") { reads++; return { answerGroupKeep: true }; }
      return { answerGroupCheck: { valid: true, reason: "Every mandatory original agrees with the unchanged draft" } };
    } }).analyze(p.id, p.revision, { answerGroup: true, submissionIDs: items.map(s => s.id), research: false });
    assert.equal(done.status, "completed", done.diagnostic); assert.ok(reads > 0, "The original unpaid reads remain mandatory");
    assert.equal(done.answerGroupWork!.proposalRead, undefined); assert.deepEqual(done.answerGroupWork!.receipts[0], paid.answerGroupWork!.receipts[0]);
  } finally { try { store.close(); } catch { /* Closed fixture */ } rmSync(directory, { recursive: true, force: true }); }
});

test("87 upgrade retains target-first paid progress and usage across reopen/portable 58, rolls back future policies and resumes only checks", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "proposal-group-upgrade-")), file = join(directory, "state.sqlite"); let store = new ProjectStore(file);
  try {
    const { p, items, draft } = scopedFixture(store, true); retainLegacyGroupPlan(store, p, items);
    const job = store.beginJob(p.id, p.revision).job; store.claimJob(job.id, Date.now() + 60000);
    const paused = await runAnswerGroup(store, { async analyze() { return { answerGroupDraft: draft }; } }, p, job, items,
      { signal: new AbortController().signal, limits: { requests: 1, durationMs: 60000 } });
    assert.equal(paused.status, "interrupted"); assert.ok(paused.answerGroupWork!.proposalRead);
    const original = structuredClone(paused), wire = renderWorkspace(p, undefined, continuationState(p, store.jobs(p.id), store.submissions(p.id), r => store.get(p.id, r)));
    assert.equal(JSON.parse(wire["state.json"]!).formatVersion, 58);
    assert.throws(() => decodePortable({ ...wire, "state.json": JSON.stringify({ ...JSON.parse(wire["state.json"]!), formatVersion: 57 }) }, p.model), /format 58/);
    const folder = join(directory, "portable"); mkdirSync(folder); store.connectWorkspace(p.id, p.revision, folder);
    const clone = new ProjectStore(":memory:");
    try {
      const adopted = clone.openWorkspace(folder, p.model), checked = new Set<string>();
      const completed = await new DiscoveryService(clone, { async analyze(_p, { context }) {
        assert.equal(context.manifest.answerGroupStage!.phase, "check"); context.manifest.includedIDs.forEach(id => checked.add(id));
        return { answerGroupCheck: { valid: true, reason: "Every complete original agrees with the full frozen target draft" } };
      } }).analyze(adopted.id, adopted.revision, { answerGroup: true, submissionIDs: items.map(s => s.id), research: false });
      assert.equal(completed.status, "completed", completed.diagnostic);
      assert.deepEqual(completed.answerGroupWork!.receipts[0], original.answerGroupWork!.receipts[0]);
      for (const id of answerGroupMaterials(p, items).evidenceIDs) assert.ok(checked.has(id));
    } finally { clone.close(); }
    store.close(); let db = new Database(file);
    db.exec("DELETE FROM migration_history WHERE version>=87; PRAGMA user_version=86; CREATE TRIGGER fail_proposal_upgrade BEFORE INSERT ON migration_history WHEN NEW.version=87 BEGIN SELECT RAISE(ABORT, 'interrupted proposal migration'); END;"); db.close();
    assert.throws(() => new ProjectStore(file), /interrupted proposal migration/);
    db = new Database(file); assert.equal(db.pragma("user_version", { simple: true }), 86); db.exec("DROP TRIGGER fail_proposal_upgrade");
    const future = JSON.parse(JSON.stringify(original)); future.answerGroupWork.proposalRead.policy = "future-group-proposal";
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(future), job.id); db.close(); assert.throws(() => new ProjectStore(file));
    db = new Database(file); assert.equal(db.pragma("user_version", { simple: true }), 86);
    assert.equal((db.prepare("SELECT payload FROM jobs WHERE id=?").get(job.id) as { payload: string }).payload, JSON.stringify(future));
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(original), job.id); db.close();
    for (let reopen = 0; reopen < 2; reopen++) { store = new ProjectStore(file); assert.deepEqual(store.getJob(job.id), original); store.close(); }
  } finally { try { store.close(); } catch { /* Failed startup closes its connection */ } rmSync(directory, { recursive: true, force: true }); }
});

test("cohort diagnostics remain numeric/private and future policies roll back startup without altering completed work", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "cohort-diagnostics-")), file = join(directory, "state.sqlite");
  let store = new ProjectStore(file), workflow: ProjectWorkflow | undefined;
  try {
    const { p, items } = scopedFixture(store);
    workflow = new ProjectWorkflow(store, { async analyze(_p, { context }) {
      if (!context.manifest.answerGroupStage) throw new Error("Fixture stops after input completion");
      return context.manifest.answerGroupStage.phase === "read"
        ? { answerGroupDraft: { analysis: empty(), answers: items.map(s => ({ submissionID: s.id, outcome: "no-change", explanation: "Already represented" })) } }
        : { answerGroupCheck: { valid: true, reason: "Original decisions remain unchanged" } };
    } });
    workflow.configure(p.id, p.revision, store.workflow(p.id).settingsVersion, "continue-continuous"); await workflow.wait(p.id);
    const original = structuredClone(store.jobs(p.id).find(j => j.answerGroupWork)!);
    assert.equal(original.status, "completed", original.diagnostic);
    const diagnostic = original.discoveryMetrics!.answerIntegration!.cohortSearch!;
    assert.equal(diagnostic.attemptedGroups, 1); assert.equal(diagnostic.selectedAnswers, 2); assert.ok(Number.isFinite(diagnostic.elapsedMs));
    const exported = JSON.stringify(store.discoveryDiagnostics(p.id, [original.id]));
    for (const secret of [p.id, p.name, ...p.questions.map(q => q.text), ...items.map(s => s.appliedSourceID!)]) assert.ok(!exported.includes(secret));
    assert.ok(exported.includes("bounded-cohorts-v1"));
    await workflow.close(); workflow = undefined; store.close();
    const db = new Database(file), future = structuredClone(original);
    (future.discoveryMetrics!.answerIntegration!.cohortSearch as { policy: string }).policy = "future-cohort-search";
    db.exec("DELETE FROM migration_history WHERE version>=87; PRAGMA user_version=86");
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(future), original.id); db.close();
    assert.throws(() => new ProjectStore(file)); const repair = new Database(file);
    assert.equal(repair.pragma("user_version", { simple: true }), 86);
    assert.equal((repair.prepare("SELECT payload FROM jobs WHERE id=?").get(original.id) as { payload: string }).payload, JSON.stringify(future));
    repair.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(original), original.id); repair.close();
    for (let reopen = 0; reopen < 2; reopen++) { store = new ProjectStore(file); assert.deepEqual(store.getJob(original.id), original); store.close(); }
  } finally { await workflow?.close(); try { store.close(); } catch { /* Closed fixture */ } rmSync(directory, { recursive: true, force: true }); }
});

for (const outcome of ["malformed", "cancelled", "stale", "repair-swap"] as const) test(`scoped shared ${outcome} keeps paid evidence and cannot publish partial or widened changes`, async () => {
  const store = new ProjectStore(":memory:"), controller = new AbortController();
  try {
    const { p, items, draft } = scopedFixture(store); let requests = 0;
    const completed = await new DiscoveryService(store, { async analyze(_p, { context }) {
      requests++;
      if (context.manifest.answerGroupStage!.phase === "read") return { answerGroupDraft: draft };
      if (context.manifest.answerGroupStage!.phase === "repair") {
        const bad = structuredClone(draft); bad.analysis.specificationUpdates!.changes[0]!.sourceIDs = [items[1]!.appliedSourceID!];
        return { answerGroupRepair: bad };
      }
      if (outcome === "malformed") return { bad: true };
      if (outcome === "cancelled") controller.abort(new Error("Stop scoped verification"));
      if (outcome === "stale") store.note(p.id, p.revision, "New decision while verifying", "project");
      return { answerGroupCheck: { valid: outcome !== "repair-swap", reason: "An exact original comparison needs correction" } };
    } }).analyze(p.id, p.revision, { answerGroup: true, submissionIDs: items.map(s => s.id), research: false, signal: controller.signal });
    assert.equal(completed.status, outcome === "cancelled" ? "cancelled" : outcome === "stale" ? "stale" : "failed", completed.diagnostic);
    assert.deepEqual(store.get(p.id).requirements, p.requirements);
    assert.ok(completed.answerGroupWork!.receipts.length >= 1); assert.equal(requests, outcome === "repair-swap" ? 3 : 2);
  } finally { store.close(); }
});

test("legacy batch-overflow recognition rejects unrelated, malformed or mixed diagnostics", () => {
  const issue = { code: "too_big", maximum: 32, type: "array", inclusive: true, exact: false,
    message: "Array must contain at most 32 element(s)", path: ["batches"] };
  assert.equal(legacyAnswerGroupBatchOverflow(JSON.stringify([issue])), true);
  for (const diagnostic of [undefined, "batches exceeds 32", "{", JSON.stringify(issue), JSON.stringify([]), JSON.stringify([issue, issue]),
    ...[{ maximum: 64 }, { path: ["receipts"] }, { type: "string" }, { code: "custom" }, { exact: true }, { message: "Human decisions conflict" }]
      .map(change => JSON.stringify([{ ...issue, ...change }]))]) assert.equal(legacyAnswerGroupBatchOverflow(diagnostic), false);
});

for (const recovery of ["finish", "exhaust"] as const) test(`owned pre-prompt catalog failure resumes its saved verification only on explicit Continue: ${recovery}`, async () => {
  const store = new ProjectStore(":memory:"); let workflow: ProjectWorkflow | undefined;
  try {
    const { p, items } = fixture(store, 2); let reads = 0, checks = 0;
    workflow = new ProjectWorkflow(store, { async analyze(project, { context }) {
      const stage = context.manifest.answerGroupStage;
      if (!stage) return { ...empty(), questions: [{ epicID: "project", text: "Which independent product outcome should apply next?", whyItMatters: "Fixture waits for a separate decision",
        evidenceIDs: [project.sources[0]!.id], options: [{ label: "Keep", consequence: "Preserve the outcome" }, { label: "Change", consequence: "Revise the outcome" }] }] };
      if (stage.phase === "read") { reads++; return { answerGroupDraft: { analysis: empty(), answers: items.map(item => ({
        submissionID: item.id, outcome: "no-change", explanation: "These exact original decisions need no additional specification wording" })) } }; }
      checks++;
      if (checks === 1 || recovery === "exhaust") throw new Error("OpenCode connection failed during model catalog. No model prompt was sent by this request. The attempt remains recorded. Continue discovery explicitly to retry the unfinished step within its remaining allowance; completed work is retained.");
      return { answerGroupCheck: { valid: true, reason: "Every original answer is retained unchanged" } };
    } });
    const proceed = async () => {
      workflow!.configure(p.id, store.projectRevision(p.id), store.workflow(p.id).settingsVersion, "continue-continuous");
      await workflow!.wait(p.id);
    };
    await proceed();
    const failed = structuredClone(store.jobs(p.id).find(job => job.answerGroupWork)!);
    assert.equal(failed.status, "failed"); assert.equal(failed.answerGroupWork!.receipts.length, 1); assert.equal(failed.answerGroupWork!.attempts, 1);
    assert.equal(reads, 1); assert.equal(checks, 1);
    workflow.view(p.id); assert.equal(checks, 1, "Reading failure status cannot retry");
    if (recovery === "finish") {
      await proceed();
      const completed = store.jobs(p.id).filter(job => job.answerGroupWork).at(-1)!;
      assert.equal(completed.status, "completed", completed.diagnostic); assert.equal(checks, 2); assert.equal(reads, 1);
      assert.equal(completed.answerGroupWork!.receipts[1]!.attempt, 2, "Pre-prompt failure stays charged to its exact verification step");
      assert.deepEqual(store.getJob(failed.id), failed);
      assert.ok(items.every(item => store.submissions(p.id).find(saved => saved.id === item.id)?.status === "completed"),
        JSON.stringify(store.submissions(p.id).map(item => ({ id: item.id, status: item.status, diagnostic: item.diagnostic }))));
    } else {
      for (let retry = 0; retry < 4; retry++) await proceed();
      assert.equal(reads, 1); assert.equal(checks, 4, "Explicit Continue cannot renew exhausted catalog-stage attempts");
      const last = store.jobs(p.id).filter(job => job.answerGroupWork).at(-1)!;
      assert.equal(last.answerGroupWork!.attempts, 4); assert.equal(last.answerGroupWork!.receipts.length, 1);
    }
  } finally { await workflow?.close(); store.close(); }
});

test("legacy batch-overflow recovery cannot turn paid history with a missing submission binding into fresh individual work", async () => {
  const store = new ProjectStore(":memory:"); let workflow: ProjectWorkflow | undefined;
  try {
    const { p, items } = fixture(store, 2);
    const paid = await new DiscoveryService(store, { async analyze() { throw new Error("Fixture transport failure retains its spent attempt"); } })
      .analyze(p.id, p.revision, { answerGroup: true, submissionIDs: items.map(item => item.id), research: false });
    assert.equal(paid.answerGroupWork!.attempts, 1);
    const original = structuredClone(paid);
    for (const item of items) {
      assert.equal(store.submissionHasJob(p.id, item.id), true);
      store.saveSubmission({ ...item, status: "needs-attention", jobID: undefined,
        diagnostic: JSON.stringify([{ code: "too_big", maximum: 32, type: "array", inclusive: true, exact: false,
          message: "Array must contain at most 32 element(s)", path: ["batches"] }]) });
    }
    workflow = new ProjectWorkflow(store, { async analyze() { assert.fail("Historical paid group cannot become a new individual allowance"); } });
    workflow.configure(p.id, p.revision, store.workflow(p.id).settingsVersion, "continue-continuous"); await workflow.wait(p.id);
    assert.deepEqual(store.getJob(paid.id), original);
    assert.ok(store.submissions(p.id).every(item => item.status === "needs-attention"));
    assert.equal(store.jobs(p.id).filter(job => job.context?.submissionIDs?.length).length, 1);
  } finally { await workflow?.close(); store.close(); }
});

test("fresh oversized shared cohorts can select cheaper one-proposal individuals without changing saved answers", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "batch-overflow-")), file = join(directory, "state.sqlite");
  let store = new ProjectStore(file), workflow: ProjectWorkflow | undefined;
  try {
    const { p, items } = fixture(store, 5, true, () => randomBytes(4800).toString("hex"), false, false,
      () => randomBytes(5900).toString("hex"), 80);
    const material = answerGroupMaterials(p, items);
    assert.throws(() => planAnswerGroup(material, true), error => error instanceof AnswerGroupCapacityError && error.kind === "evidence batches");
    for (const item of items) assert.ok(planSubmissionStages(submissionMaterials(p, item, {
      requiredEpicIDs: ["project"], recordIDs: [item.appliedSourceID!, (item.input as { questionID: string }).questionID],
      isolatedTask: true, submissionFollowup: true, expandMandatory: true,
    })).batches.length <= 32, "Every individual fallback still checks its complete mandatory evidence");
    // Older queue versions turned a local grouping-plan exception into a generic
    // retained-input blocker before starting any job. Recover only on the user's
    // existing explicit Continue path; do not rewrite inputs or mint paid work.
    for (const item of items) store.saveSubmission({ ...item, status: "needs-attention",
      diagnostic: JSON.stringify([{ code: "too_big", maximum: 32, type: "array", inclusive: true, exact: false,
        message: "Array must contain at most 32 element(s)", path: ["batches"] }]) });
    const retained = store.submissions(p.id);
    for (let reopen = 0; reopen < 2; reopen++) {
      store.close(); store = new ProjectStore(file);
      assert.deepEqual(store.submissions(p.id), retained, "Repeated startup preserves older blocked input without retrying it");
      assert.deepEqual(store.get(p.id), p);
    }
    let calls = 0;
    workflow = new ProjectWorkflow(store, { async analyze(_project, { context }) {
      calls++; assert.ok(context.manifest.submissionStage);
      assert.equal(context.manifest.submissionIDs?.length, 1);
      throw new Error("Fixture transport stop after proving cheaper individual dispatch");
    } });
    workflow.view(p.id);
    assert.equal(calls, 0); assert.ok(store.submissions(p.id).every(item => item.status === "needs-attention"), "Inspection/startup does not recover or start work");
    workflow.configure(p.id, p.revision, store.workflow(p.id).settingsVersion, "continue-continuous"); await workflow.wait(p.id);
    assert.equal(calls, 1);
    const jobs = store.jobs(p.id).filter(job => job.context?.submissionIDs?.length);
    assert.equal(jobs.length, 1); assert.equal(jobs[0]!.submissionWork!.proposalRead!.policy, "saved-answer-first-v1");
    assert.ok(jobs[0]!.submissionWork!.batches.length <= 32);
    assert.equal(jobs[0]!.discoveryMetrics!.answerIntegration!.cost!.selected, "individual");
    assert.ok(jobs[0]!.discoveryMetrics!.answerIntegration!.cohortSearch!.batchLimit > 0);
    assert.ok(jobs[0]!.discoveryMetrics!.answerIntegration!.cohortSearch!.higherEstimatedCost > 0);
    assert.deepEqual(store.submissions(p.id).map(item => item.input), items.map(item => item.input));
    assert.deepEqual(store.get(p.id).requirements, p.requirements);
  } finally { await workflow?.close(); store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("cross-feature answers share reads/checks but cannot exchange source authority", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const f = fixture(store, 2), p = store.organize(f.p.id, f.p.revision, [{ type: "move", recordID: f.p.questions[0]!.id, epicID: "inbox" }]);
    const m = answerGroupMaterials(p, f.items), w = planAnswerGroup(m, true), draft = output(f.items);
    draft.analysis.requirements[0]!.epicID = "inbox";
    const job = store.beginJob(p.id, p.revision).job; store.claimJob(job.id, Date.now() + 60000);
    const prompt = discoveryPrompt(p, answerGroupContext(m, w)); assert.match(prompt, /SEPARATE FEATURE AUTHORITY/);
    for (const kind of ["source-swap", "activation-swap", "unlisted-feature"] as const) {
      const bad = structuredClone(draft);
      if (kind === "source-swap") bad.analysis.requirements[0]!.sourceIDs = [f.items[1]!.appliedSourceID!];
      if (kind === "activation-swap") bad.analysis.specificationUpdates.changes[0]!.sourceIDs = [f.items[1]!.appliedSourceID!];
      if (kind === "unlisted-feature") bad.analysis.requirements[0]!.epicID = "foreign";
      assert.throws(() => acceptAnswerGroup(m, { ...w, attempts: 1 }, undefined, { answerGroupDraft: bad }, job), /feature|authority/);
    }
    assert.throws(() => replayAnswerGroup(m, { ...w, featurePolicy: undefined }), /feature permissions/);
    let reads = 0, checks = 0;
    const completed = await runAnswerGroup(store, { async analyze(_p, { context }) {
      if (context.manifest.answerGroupStage!.phase === "read") { reads++; return { answerGroupDraft: draft }; }
      checks++; assert.deepEqual(store.get(p.id).requirements, p.requirements);
      return { answerGroupCheck: { valid: true, reason: "Every source retains its own feature's exact decision" } };
    } }, p, job, f.items, { signal: new AbortController().signal });
    assert.equal(completed.status, "completed", completed.diagnostic); assert.equal(reads, 1); assert.equal(checks, 1);
    assert.deepEqual(store.get(p.id).requirements.map(r => r.epicID), ["inbox", "project"]);
    assert.deepEqual(store.get(p.id).sources, p.sources);
    const wire = renderWorkspace(store.get(p.id), undefined, continuationState(store.get(p.id), store.jobs(p.id), store.submissions(p.id), r => store.get(p.id, r)));
    assert.equal(JSON.parse(wire["state.json"]!).formatVersion, 64);
    assert.deepEqual(decodePortable(wire, p.model).continuation.jobs.find(j => j.id === job.id)!.answerGroupWork, completed.answerGroupWork);
    assert.throws(() => decodePortable({ ...wire, "state.json": JSON.stringify({ ...JSON.parse(wire["state.json"]!), formatVersion: 63 }) }, p.model), /format 64/);
  } finally { store.close(); }
});

test("cross-feature shared processing reduces repeated requests while checking the complete mandatory union", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const f = fixture(store, 2, true, undefined, false, false, undefined, 70);
    const p = store.organize(f.p.id, f.p.revision, [{ type: "move", recordID: f.p.questions[0]!.id, epicID: "inbox" }]);
    const m = answerGroupMaterials(p, f.items), draft = output(f.items); draft.analysis.requirements[0]!.epicID = "inbox";
    const individual = f.items.reduce((sum, item, i) => sum + planSubmissionStages(submissionMaterials(p, item, {
      requiredEpicIDs: [p.questions[i]!.epicID], recordIDs: [item.appliedSourceID!, p.questions[i]!.id],
      isolatedTask: true, submissionFollowup: true, expandMandatory: true })).batches.length * 2, 0);
    const seen = new Set<string>(), read = new Set<string>(), checked = new Set<string>(); let reads = 0, checks = 0;
    const completed = await new DiscoveryService(store, { async analyze(_p, { context }) {
      context.manifest.includedIDs.forEach(id => seen.add(id));
      if (context.manifest.answerGroupStage!.phase === "check") {
        checks++; context.manifest.includedIDs.forEach(id => checked.add(id));
        return { answerGroupCheck: { valid: true, reason: "Full draft checked against every supplied exact original" } };
      }
      context.manifest.includedIDs.forEach(id => read.add(id));
      return reads++ ? { answerGroupKeep: true } : { answerGroupDraft: draft };
    } }).analyze(p.id, p.revision, { answerGroup: true, submissionIDs: f.items.map(s => s.id), research: false });
    assert.equal(completed.status, "completed", completed.diagnostic);
    for (const id of m.evidenceIDs) { assert.ok(seen.has(id)); assert.ok(read.has(id)); assert.ok(checked.has(id)); }
    assert.ok(reads + checks < individual, `${reads + checks} shared requests versus ${individual} individual requests`);
    console.log(JSON.stringify({ fixtureOnly: true, crossFeatureAnswers: 2, individualRequests: individual, sharedReads: reads, sharedChecks: checks }));
  } finally { store.close(); }
});

for (const outcome of ["rejected", "malformed", "stale", "cancelled"] as const) test(`cross-feature ${outcome} checks cannot publish partial changes`, async () => {
  const store = new ProjectStore(":memory:"), controller = new AbortController();
  try {
    const f = fixture(store, 2), p = store.organize(f.p.id, f.p.revision, [{ type: "move", recordID: f.p.questions[0]!.id, epicID: "inbox" }]);
    const draft = output(f.items); draft.analysis.requirements[0]!.epicID = "inbox"; let calls = 0;
    const job = await new DiscoveryService(store, { async analyze(_p, { context }) {
      calls++; if (context.manifest.answerGroupStage!.phase === "read") return { answerGroupDraft: draft };
      if (context.manifest.answerGroupStage!.phase === "repair") return { answerGroupBlocked: { reason: "Genuine conflicting human choices need a separate explicit decision" } };
      if (outcome === "malformed") return { malformed: true };
      if (outcome === "stale") store.note(p.id, p.revision, "A newer human decision", "project");
      if (outcome === "cancelled") controller.abort(new Error("Stop cross-feature verification"));
      return { answerGroupCheck: { valid: outcome !== "rejected", reason: "Check the exact original decisions" } };
    } }).analyze(p.id, p.revision, { answerGroup: true, submissionIDs: f.items.map(s => s.id), research: false, signal: controller.signal });
    assert.equal(job.status, outcome === "stale" ? "stale" : outcome === "cancelled" ? "cancelled" : "failed", job.diagnostic);
    assert.equal(calls, outcome === "rejected" ? 3 : 2); assert.deepEqual(store.get(p.id).requirements, p.requirements);
    assert.ok(job.answerGroupWork!.featurePolicy); assert.ok("answerGroupDraft" in job.answerGroupWork!.receipts[0]!.response);
  } finally { store.close(); }
});

test("cross-feature paid progress survives 84 to 85 upgrade, future-policy rollback, reopen and portable clone without repeating reads", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "cross-feature-upgrade-")), file = join(directory, "state.sqlite");
  let store = new ProjectStore(file);
  try {
    const f = fixture(store, 2), p = store.organize(f.p.id, f.p.revision, [{ type: "move", recordID: f.p.questions[0]!.id, epicID: "inbox" }]);
    const draft = output(f.items); draft.analysis.requirements[0]!.epicID = "inbox";
    const job = store.beginJob(p.id, p.revision).job; store.claimJob(job.id, Date.now() + 60000);
    const paused = await runAnswerGroup(store, { async analyze() { return { answerGroupDraft: draft }; } }, p, job, f.items,
      { signal: new AbortController().signal, limits: { requests: 1, durationMs: 60000 } });
    assert.equal(paused.status, "interrupted"); const original = structuredClone(paused);
    const folder = join(directory, "portable"); mkdirSync(folder); store.connectWorkspace(p.id, p.revision, folder);
    const clone = new ProjectStore(":memory:");
    try {
      const adopted = clone.openWorkspace(folder, p.model); let calls = 0;
      const completed = await new DiscoveryService(clone, { async analyze(_p, { context }) {
        calls++; assert.equal(context.manifest.answerGroupStage!.phase, "check");
        return { answerGroupCheck: { valid: true, reason: "Unchanged full evidence permits both independent updates" } };
      } }).analyze(adopted.id, adopted.revision, { answerGroup: true, submissionIDs: f.items.map(s => s.id), research: false });
      assert.equal(completed.status, "completed", completed.diagnostic); assert.equal(calls, 1);
      assert.deepEqual(completed.answerGroupWork!.receipts[0], original.answerGroupWork!.receipts[0]);
    } finally { clone.close(); }
    store.close(); const db = new Database(file), future = structuredClone(original);
    (future.answerGroupWork!.featurePolicy as { format: number }).format = 2;
    db.exec("DELETE FROM migration_history WHERE version>=85; PRAGMA user_version=84");
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(future), job.id); db.close();
    assert.throws(() => new ProjectStore(file));
    const repair = new Database(file); assert.equal(repair.pragma("user_version", { simple: true }), 84);
    assert.equal((repair.prepare("SELECT payload FROM jobs WHERE id=?").get(job.id) as { payload: string }).payload, JSON.stringify(future));
    repair.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(original), job.id); repair.close();
    for (let i = 0; i < 2; i++) { store = new ProjectStore(file); assert.deepEqual(store.getJob(job.id), original); store.close(); }
  } finally { if ((store as unknown as { db: Database.Database }).db.open) store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("fresh-answer routing compares complete-evidence forecasts without granting progress or repricing paid work", () => {
  const store = new ProjectStore(":memory:");
  try {
    const { p, items } = fixture(store, 2, true, () => randomBytes(4900).toString("hex"), false, false,
      i => `Original ${i}: ${randomBytes(4200).toString("hex")}`, 6);
    const m = answerGroupMaterials(p, items), work = planAnswerGroup(m, true), original = structuredClone({ p, items, work });
    const cost = estimateAnswerIntegrationCost(p, items, m, work)!;
    assert.ok(cost); assert.equal(cost.selected, "individual");
    assert.equal(cost.individualRequests, 2); assert.ok(cost.sharedReadRequests + cost.sharedVerificationProxyRequests > cost.individualRequests);
    assert.equal(cost.uncertainty, "draft-lookups-and-repairs-unknown");
    assert.deepEqual({ p, items, work }, original); assert.deepEqual(replayAnswerGroup(m, work), { draft: undefined, blocked: undefined });
    assert.throws(() => estimateAnswerIntegrationCost(p, items, m, { ...work, attempts: 1 }), /before shared work starts/);
    assert.throws(() => estimateAnswerIntegrationCost(p, items.map(item => ({ ...item, jobID: "already-started" })), m, work), /before shared work starts/);
    assert.throws(() => estimateAnswerIntegrationCost({ ...p, goals: ["Changed context"] }, items, m, work), /does not match/);
    console.log(JSON.stringify({ fixtureOnly: true, ...cost }));
  } finally { store.close(); }
});

test("workflow selects cheaper new individual work, exports honest cost metadata and preserves it across 74 to 75 reopen", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "answer-cost-")), file = join(directory, "state.sqlite");
  let store = new ProjectStore(file), workflow: ProjectWorkflow | undefined;
  try {
    const { p, items } = fixture(store, 2, true, () => randomBytes(4900).toString("hex"), false, false,
      i => `Original ${i}: ${randomBytes(4200).toString("hex")}`, 6);
    let calls = 0;
    workflow = new ProjectWorkflow(store, { async analyze(project, { context }) {
      calls++;
      if (context.manifest.submissionIDs?.length) {
        assert.equal(context.manifest.submissionIDs.length, 1); assert.equal(context.manifest.answerGroupStage, undefined);
        return empty();
      }
      return { ...empty(), questions: [{ epicID: "project", text: "A next explicit product decision?", whyItMatters: "Fixture ends at a decision",
        evidenceIDs: [project.sources[0]!.id], options: [{ label: "Keep", consequence: "Retain" }, { label: "Change", consequence: "Revise" }] }] };
    } });
    workflow.configure(p.id, p.revision, store.workflow(p.id).settingsVersion, "continue-continuous"); await workflow.wait(p.id);
    const jobs = store.jobs(p.id).filter(j => j.context?.submissionIDs?.length);
    assert.equal(jobs.length, 2); assert.ok(store.submissions(p.id).every(s => s.status === "completed"));
    const diagnostic = store.discoveryDiagnostics(p.id, [jobs[0]!.id]).runs[0]!.measurements!.answerIntegration!;
    assert.equal(diagnostic.reason, "estimated-cost"); assert.equal(diagnostic.groupedAnswers, 0);
    assert.equal(diagnostic.cost!.selected, "individual"); assert.equal(diagnostic.cost!.individualRequests, 2);
    assert.equal(jobs[1]!.discoveryMetrics!.answerIntegration!.reason, "single-answer");
    assert.deepEqual(store.submissions(p.id).map(s => s.input), items.map(s => s.input));
    const portable = continuationState(store.get(p.id), store.jobs(p.id), store.submissions(p.id), revision => store.get(p.id, revision));
    assert.ok(!JSON.stringify(portable).includes("complete-evidence-estimate-v1"), "Cost is diagnostic metadata, not portable evidence");
    assert.ok(!JSON.stringify(portable).includes("draft-headroom-estimate-v2"), "Current routing forecasts also stay out of portable evidence");
    await workflow.close(); workflow = undefined;
    const before = store.getJob(jobs[0]!.id); store.close();
    const db = new Database(file);
    db.exec("DELETE FROM migration_history WHERE version>=75; PRAGMA user_version=74; CREATE TRIGGER fail_cost_migration BEFORE INSERT ON migration_history WHEN NEW.version=75 BEGIN SELECT RAISE(ABORT, 'interrupted cost migration'); END;"); db.close();
    assert.throws(() => new ProjectStore(file), /interrupted cost migration/);
    const recovery = new Database(file); assert.equal(recovery.pragma("user_version", { simple: true }), 74);
    recovery.exec("DROP TRIGGER fail_cost_migration"); recovery.close();
    const used = calls;
    for (let reopen = 0; reopen < 2; reopen++) { store = new ProjectStore(file); assert.deepEqual(store.getJob(before.id), before); store.close(); }
    assert.equal(calls, used, "Startup cannot reprice, regroup or repeat paid work");
    store = new ProjectStore(file);
    const futureDB = new Database(file);
    const payload = (futureDB.prepare("SELECT payload FROM jobs WHERE id=?").get(before.id) as { payload: string }).payload;
    const future = JSON.parse(payload); future.discoveryMetrics.answerIntegration.cost.policy = "future-cost-policy";
    futureDB.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(future), before.id);
    assert.throws(() => store.getJob(before.id));
    assert.equal((futureDB.prepare("SELECT payload FROM jobs WHERE id=?").get(before.id) as { payload: string }).payload, JSON.stringify(future));
    futureDB.prepare("UPDATE jobs SET payload=? WHERE id=?").run(payload, before.id); futureDB.close();
    assert.deepEqual(store.getJob(before.id), before);
  } finally { await workflow?.close(); if ((store as unknown as { db: Database.Database }).db.open) store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("fresh measured shared packing preserves exact evidence and never changes paid layouts", () => {
  const store = new ProjectStore(":memory:");
  try {
    const { p, items } = fixture(store, 2, true, undefined, false, false, i => `Original ${i}: ${randomBytes(4200).toString("hex")}`, 32);
    const m = answerGroupMaterials(p, items), legacy = planAnswerGroup(m, true, true, false), dense = planAnswerGroup(m, true);
    assert.ok(dense.batches.length < legacy.batches.length);
    assert.deepEqual(new Set(dense.batches.flat()), new Set(legacy.batches.flat()));
    for (const batch of dense.batches) assert.ok(answerGroupContext(m, { ...dense, batches: [batch] }).manifest.characters + answerGroupLimits.draft <= answerGroupLimits.characters);
    assert.deepEqual(replayAnswerGroup(m, legacy), { draft: undefined, blocked: undefined });
    assert.equal(legacy.planKey, planAnswerGroup(m, true, true, false).planKey);
    console.log(JSON.stringify({ fixtureOnly: true, formerSharedReads: legacy.batches.length, measuredSharedReads: dense.batches.length }));
  } finally { store.close(); }
});

function unpackShared(input: unknown): Record<string, unknown> {
  const data = input as { identifierTable?: { values: string[] }; sharedText?: { values: Record<string, string> } };
  const decode = (value: unknown, field = ""): unknown => {
    if (typeof value === "number" && data.identifierTable && field !== "sharedTextID"
      && (field === "id" || field.endsWith("ID") || field.endsWith("IDs") || field === "dependencies")) return data.identifierTable.values[value];
    if (Array.isArray(value)) return value.map(item => decode(item, field));
    if (!value || typeof value !== "object") return value;
    const object = value as Record<string, unknown>;
    if (Object.keys(object).length === 1 && typeof object.sharedTextID === "string") return data.sharedText!.values[object.sharedTextID];
    if (Object.keys(object).length === 1 && Array.isArray(object.textParts)) return object.textParts.map(item => decode(item)).join("");
    if (Object.keys(object).length === 1 && object.recordTable) {
      const table = object.recordTable as { columns: string[]; rows: unknown[][]; absent?: number[][] };
      const absent = new Set(table.absent?.map(([r, c]) => `${r}:${c}`));
      return table.rows.map((row, r) => Object.fromEntries(table.columns.flatMap((key, c) => absent.has(`${r}:${c}`) ? [] : [[key, decode(row[c], key)]])));
    }
    return Object.fromEntries(Object.entries(object).map(([key, v]) => [key, decode(v, key)]));
  };
  return decode(input) as Record<string, unknown>;
}

test("new five-answer preflight uses lossless packing before rejecting a full-reserve unit; exact originals survive publication", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const phrase = "Keep this exact original rule, punctuation and Unicode 🧾.\r\n";
    const literal = phrase.repeat(Math.floor(11800 / phrase.length)) + "End.";
    const { p, items } = fixture(store, 5, true, i => `Answer ${i}:\n${literal.slice(0, 10700)}End.`, false, false, () => literal, 1), material = answerGroupMaterials(p, items);
    assert.throws(() => planAnswerGroup(material, true, false), ContextBudgetError);
    const work = planAnswerGroup(material, true), context = boundAnswerGroupEvidence(material, work);
    assert.equal(work.packingPolicy, "lossless-v1");
    assert.ok(context.manifest.characters + answerGroupLimits.draft <= answerGroupLimits.characters, "The full 24k growth reserve is not removed to make the group fit");
    const decoded = unpackShared(context.data);
    for (const id of context.manifest.includedIDs) {
      const original = material.records.find(r => r.record.id === id)!;
      assert.deepEqual((decoded[original.field] as { id: string }[]).find(r => r.id === id), original.record);
    }
    assert.throws(() => replayAnswerGroup(material, { ...work, packingPolicy: undefined }), /inputs changed/);
    let calls = 0;
    const result = await new DiscoveryService(store, { async analyze(_p, { context }) {
      calls++; assert.ok(context.manifest.characters <= context.manifest.budget);
      if (context.manifest.answerGroupStage!.phase === "check") return { answerGroupCheck: { valid: true, reason: "All detailed originals agree with the complete unchanged fixture draft" } };
      return { answerGroupDraft: { analysis: empty(), answers: items.map(s => ({ submissionID: s.id, outcome: "no-change", explanation: "No fixture changes required" })) } };
    } }).analyze(p.id, p.revision, { answerGroup: true, submissionIDs: items.map(s => s.id), research: false });
    assert.equal(result.status, "completed", result.diagnostic); assert.equal(calls, 2);
    assert.ok(store.get(p.id).sources.some(s => s.text === literal));
    assert.deepEqual(result.answerGroupWork!.submissionIDs, items.map(s => s.id));
  } finally { store.close(); }
});

test("60 to 61 retains old/new paid packing exactly, rolls back future packing and requires portable 35 only for the new marker", () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "packing-upgrade-")), path = join(directory, "state.sqlite");
  let store = new ProjectStore(path);
  try {
    const { p, items } = fixture(store, 2), material = answerGroupMaterials(p, items), saved: Job[] = [];
    for (const compact of [false, true]) {
      const work = planAnswerGroup(material, true, compact), job = store.beginJob(p.id, p.revision).job;
      store.claimJob(job.id, Date.now() + 60000); boundAnswerGroupEvidence(material, work); work.attempts++;
      const draft = acceptAnswerGroup(material, work, undefined, { answerGroupDraft: output(items) }, job).draft;
      store.checkpointAnswerGroup(job.id, work, answerGroupContext(material, work, draft).manifest);
      store.failJob(job.id, "interrupted", "Saved paid read"); saved.push(store.getJob(job.id));
    }
    store.close();
    let db = new Database(path); db.pragma("user_version=60"); db.exec("DELETE FROM migration_history WHERE version>=61");
    const future = structuredClone(saved[1]!) as unknown as { id: string; answerGroupWork: { packingPolicy: string } };
    future.answerGroupWork.packingPolicy = "lossless-v2";
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(future), future.id); db.close();
    assert.throws(() => new ProjectStore(path));
    db = new Database(path); assert.equal(db.pragma("user_version", { simple: true }), 60);
    assert.deepEqual(JSON.parse((db.prepare("SELECT payload FROM jobs WHERE id=?").get(future.id) as { payload: string }).payload), future);
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(saved[1]), future.id); db.close();
    for (let reopen = 0; reopen < 2; reopen++) { store = new ProjectStore(path); for (const job of saved) assert.deepEqual(store.getJob(job.id), job); if (!reopen) store.close(); }
    const files = renderWorkspace(p, undefined, continuationState(p, saved, items, revision => store.get(p.id, revision)));
    assert.equal(JSON.parse(files["state.json"]!).formatVersion, 35);
    assert.deepEqual(decodePortable(files, p.model).continuation.jobs.find(j => j.id === saved[1]!.id)!.answerGroupWork, saved[1]!.answerGroupWork);
    const older = { ...files, "state.json": JSON.stringify({ ...JSON.parse(files["state.json"]!), formatVersion: 34 }) };
    assert.throws(() => decodePortable(older, p.model), /format 35/);
    const legacyFiles = renderWorkspace(p, undefined, continuationState(p, [saved[0]!], items, revision => store.get(p.id, revision)));
    assert.equal(JSON.parse(legacyFiles["state.json"]!).formatVersion, 32); assert.doesNotThrow(() => decodePortable(legacyFiles, p.model));
  } finally { try { store.close(); } catch { /* Startup failure already closed the fixture connection. */ } rmSync(directory, { recursive: true, force: true }); }
});

for (const automated of [false, true]) test(`initial shared conflict accepts explicit human evidence, preserves paid work across upgrade/clone and verifies before publication (Play origin: ${automated})`, async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "human-clarification-")), path = join(directory, "state.sqlite");
  let store = new ProjectStore(path);
  try {
    const { p, items } = fixture(store, 2, false, i => i ? "Keep an unfinished collection pending after final disconnect." : "Cancel unfinished collections when the mission ends.");
    const material = answerGroupMaterials(p, items);
    let owner: string | undefined;
    if (automated) {
      const state = store.workflow(p.id); state.enabled = true; state.paused = false; state.playPolicy = { format: 1, stopped: false };
      state.grant = { id: randomUUID(), used: 1, remainingMs: 300000, continuous: { format: 1 }, submissionIDs: items.map(s => s.id) };
      store.saveWorkflow(p.id, state); owner = store.claimWorkflow(p.id).owner!;
    }
    const job = store.beginJob(p.id, p.revision, undefined, false, owner).job; store.claimJob(job.id, Date.now() + 60000);
    const w = automated ? adoptAnswerGroupPlay(material, planAnswerGroup(material, true, false), job) : planAnswerGroup(material, true, false);
    const context = boundAnswerGroupEvidence(material, w); w.attempts++;
    if (w.automation) { w.automation.requests++; w.automation.failures++; }
    acceptAnswerGroup(material, w, undefined, { answerGroupBlocked: { reason: `Saved answers ${items.map(s => s.appliedSourceID).join(" and ")} require different outcomes. Neither establishes priority.` } }, job);
    store.checkpointAnswerGroup(job.id, w, context.manifest); store.failJob(job.id, "failed", "Shared answers need review");
    if (owner) store.releaseWorkflow(p.id, owner);
    for (const item of items) { item.status = "needs-attention"; item.jobID = job.id; store.saveSubmission(item); }
    const original = store.getJob(job.id); store.close();
    const db = new Database(path); db.pragma("user_version=58"); db.exec("DELETE FROM migration_history WHERE version>=59"); db.close();
    for (let i = 0; i < 2; i++) {
      store = new ProjectStore(path); assert.deepEqual(store.getJob(job.id), original);
      if (!i) store.close();
    }
    assert.ok(answerGroupClarificationPreview(p, original));
    assert.throws(() => store.clarifySharedAnswers(p.id, p.revision - 1, job.id, "Use cancellation."));
    assert.throws(() => store.clarifySharedAnswers(p.id, p.revision, job.id, "  "));
    assert.deepEqual(store.getJob(job.id), original);
    const clarified = store.clarifySharedAnswers(p.id, p.revision, job.id, "Disconnection is not an exception. Cancel unconfirmed collections whenever the mission ends; keep confirmed rewards.");
    const saved = clarified.answerGroupWork!, source = saved.humanClarification!.source;
    store.close();
    const futureDB = new Database(path), savedPayload = JSON.stringify(clarified);
    const future = { ...clarified, answerGroupWork: { ...saved, humanClarification: { ...saved.humanClarification!, format: 2 } } };
    futureDB.pragma("user_version=58"); futureDB.exec("DELETE FROM migration_history WHERE version>=59");
    futureDB.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(future), job.id); futureDB.close();
    assert.throws(() => new ProjectStore(path));
    const recoveryDB = new Database(path);
    assert.equal(recoveryDB.pragma("user_version", { simple: true }), 58);
    assert.deepEqual(JSON.parse((recoveryDB.prepare("SELECT payload FROM jobs WHERE id=?").get(job.id) as { payload: string }).payload), future);
    recoveryDB.prepare("UPDATE jobs SET payload=? WHERE id=?").run(savedPayload, job.id); recoveryDB.close();
    store = new ProjectStore(path); assert.deepEqual(store.getJob(job.id), clarified);
    assert.deepEqual(saved.receipts, w.receipts); assert.equal(saved.attempts, w.attempts);
    assert.deepEqual(store.get(p.id), p, "Saving alone neither publishes nor approves anything");
    assert.equal(answerGroupProgress(saved).completed, 0);
    assert.equal(replayAnswerGroup(material, saved).blocked, undefined);
    const changed = structuredClone(saved); changed.humanClarification!.prefixKey = "0".repeat(64);
    assert.throws(() => replayAnswerGroup(material, changed), /exact initial conflict/);
    const files = renderWorkspace(p, undefined, continuationState(p, store.jobs(p.id), store.submissions(p.id), revision => store.get(p.id, revision)));
    assert.equal(JSON.parse(files["state.json"]!).formatVersion, 33);
    assert.deepEqual(decodePortable(files, p.model).continuation.jobs.find(j => j.id === job.id)!.answerGroupWork, saved);
    const older = { ...files, "state.json": JSON.stringify({ ...JSON.parse(files["state.json"]!), formatVersion: 32 }) };
    assert.throws(() => decodePortable(older, p.model), /format 33/);
    const folder = join(directory, "clone");
    for (const [name, value] of Object.entries(files)) { const target = join(folder, ".reqwizit", name); mkdirSync(resolve(target, ".."), { recursive: true }); writeFileSync(target, value); }
    const clone = new ProjectStore(":memory:");
    try {
      const adopted = clone.openWorkspace(folder, p.model), phases: string[] = [];
      const result = await new DiscoveryService(clone, { async analyze(_project, { context }) {
        const phase = context.manifest.answerGroupStage!.phase; phases.push(phase);
        assert.ok(context.manifest.includedIDs.includes(source.id));
        assert.ok(JSON.stringify(context.data).includes(source.text));
        if (phase === "check") return { answerGroupCheck: { valid: true, reason: "Draft preserves the explicit exception decision and both original answers" } };
        const draft = output(items);
        for (const requirement of draft.analysis.requirements) requirement.sourceIDs.push(source.id);
        for (const change of draft.analysis.specificationUpdates.changes) change.sourceIDs.push(source.id);
        return { answerGroupDraft: draft };
      } }).analyze(adopted.id, adopted.revision, { answerGroup: true, submissionIDs: items.map(s => s.id) });
      assert.equal(result.status, "completed", result.diagnostic); assert.deepEqual(phases, ["read", "check"]);
      assert.deepEqual(result.answerGroupWork!.receipts.slice(0, w.receipts.length), w.receipts);
      assert.deepEqual(clone.get(adopted.id).sources.find(s => s.id === source.id), source);
      assert.ok(clone.get(adopted.id).requirements.every(r => r.sourceIDs.includes(source.id)));
    } finally { clone.close(); }
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("human clarification API is authenticated, exact-job/revision bound and saves no inference; paged cancellation retains the note and spent attempt", async () => {
  const store = new ProjectStore(":memory:"); let calls = 0;
  const { p, items } = fixture(store, 2, true, undefined, false, false, undefined, 40);
  const m = answerGroupMaterials(p, items), w = planAnswerGroup(m, true, false), job = store.beginJob(p.id, p.revision).job;
  store.claimJob(job.id, Date.now() + 60000); const context = boundAnswerGroupEvidence(m, w); w.attempts++;
  acceptAnswerGroup(m, w, undefined, { answerGroupBlocked: { reason: `Conflicting answers ${items.map(s => s.appliedSourceID).join(" and ")}: decide which mission-end outcome applies.` } }, job);
  store.checkpointAnswerGroup(job.id, w, context.manifest); store.failJob(job.id, "failed", "Shared conflict");
  for (const item of items) { item.jobID = job.id; item.status = "needs-attention"; store.saveSubmission(item); }
  const original = store.getJob(job.id);
  const app = await startApp({ store, port: 0, adapter: { async analyze() { calls++; assert.fail("Saving cannot infer"); } } });
  const headers = { "X-Reqwizit-Token": app.token, "Content-Type": "application/json", Origin: app.origin };
  const url = `${app.origin}/api/projects/${p.id}/clarify-shared-answers`, input = { revision: p.revision, jobID: job.id, text: "Cancel unconfirmed collections in both situations." };
  const post = (value: unknown, auth = headers) => fetch(url, { method: "POST", headers: auth, body: JSON.stringify(value) });
  try {
    assert.equal((await post(input, { ...headers, "X-Reqwizit-Token": "wrong" })).status, 403);
    assert.equal((await post(input, { ...headers, Origin: "https://foreign.invalid" })).status, 403);
    assert.equal((await fetch(url, { headers })).status, 405);
    assert.equal((await post({ ...input, revision: p.revision - 1 })).status, 409);
    assert.equal((await post({ ...input, text: " " })).status, 400);
    assert.equal((await post({ ...input, text: "x".repeat(12001) })).status, 400);
    assert.equal((await post({ ...input, confirmAIUsage: true })).status, 400);
    assert.deepEqual(store.getJob(job.id), original);
    assert.equal((await post(input)).status, 200); assert.equal(calls, 0);
    assert.equal((await post(input)).status, 409);
    const saved = store.getJob(job.id).answerGroupWork!;
    assert.deepEqual(saved.receipts, w.receipts); assert.equal(saved.attempts, 1);
    const controller = new AbortController();
    const canceled = await new DiscoveryService(store, { async analyze(_p, { context }) {
      calls++; assert.ok(context.manifest.includedIDs.includes(saved.humanClarification!.source.id));
      controller.abort(); return { answerGroupDraft: output(items) };
    } }).analyze(p.id, p.revision, { answerGroup: true, submissionIDs: items.map(s => s.id), signal: controller.signal });
    assert.equal(canceled.status, "cancelled", canceled.diagnostic);
    assert.deepEqual(canceled.answerGroupWork!.humanClarification, saved.humanClarification);
    assert.deepEqual(canceled.answerGroupWork!.receipts, saved.receipts);
    assert.equal(canceled.answerGroupWork!.attempts, 2); assert.deepEqual(store.get(p.id), p);
    assert.equal(calls, 1);
  } finally { await app.close(); store.close(); }
});

test("59 to 60 preserves a rejected clarification and permits an explicit follow-up without rewriting paid replies or repeating them on a clone", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "followup-decision-")), path = join(directory, "state.sqlite");
  let store = new ProjectStore(path);
  try {
    const { p, items } = fixture(store, 2), m = answerGroupMaterials(p, items), w = planAnswerGroup(m, true, false);
    const first = store.beginJob(p.id, p.revision).job; store.claimJob(first.id, Date.now() + 60000);
    const context = boundAnswerGroupEvidence(m, w); w.attempts++;
    acceptAnswerGroup(m, w, undefined, { answerGroupBlocked: { reason: `Conflicting original answers ${items.map(s => s.appliedSourceID).join(" and ")}. Neither establishes priority.` } }, first);
    store.checkpointAnswerGroup(first.id, w, context.manifest); store.failJob(first.id, "failed", "Human conflict");
    for (const item of items) { item.jobID = first.id; item.status = "needs-attention"; store.saveSubmission(item); }
    const firstSaved = store.clarifySharedAnswers(p.id, p.revision, first.id, "Cancel uncertain rewards at mission end.");
    const rejected = await new DiscoveryService(store, { async analyze(_p, { context }) {
      assert.ok(context.manifest.submissionAuthorizationSourceIDs!.includes(firstSaved.answerGroupWork!.humanClarification!.source.id));
      return { answerGroupBlocked: { reason: "Your clarification repeats cancellation but does not explicitly replace the other answer. Decide whether disconnection is an exception." } };
    } }).analyze(p.id, p.revision, { answerGroup: true, submissionIDs: items.map(s => s.id) });
    assert.equal(rejected.status, "failed", rejected.diagnostic);
    for (const item of items) { item.jobID = rejected.id; item.status = "needs-attention"; store.saveSubmission(item); }
    store.close();
    const db = new Database(path); db.pragma("user_version=59"); db.exec("DELETE FROM migration_history WHERE version>=60"); db.close();
    for (let i = 0; i < 2; i++) { store = new ProjectStore(path); assert.deepEqual(store.getJob(rejected.id), rejected); if (!i) store.close(); }
    const preview = answerGroupClarificationPreview(p, rejected)!;
    assert.equal(preview.previousText, "Cancel uncertain rewards at mission end.");
    assert.deepEqual(preview.conflictIDs, items.map(s => s.appliedSourceID));
    const clarified = store.clarifySharedAnswers(p.id, p.revision, rejected.id, "Disconnection is not an exception: cancel uncertain rewards in that case. This replaces the pending-confirmation outcome in the other saved answer for that same case.");
    const saved = clarified.answerGroupWork!, notes = answerGroupClarifications(saved);
    assert.equal(notes.length, 2); assert.equal(notes[1]!.source.supersedes, notes[0]!.source.id);
    assert.deepEqual(saved.humanClarification, firstSaved.answerGroupWork!.humanClarification);
    assert.deepEqual(saved.receipts, rejected.answerGroupWork!.receipts); assert.equal(saved.attempts, 2);
    assert.equal(answerGroupProgress(saved).completed, 0); assert.deepEqual(store.get(p.id), p);
    assert.equal(answerGroupClarificationPreview(p, clarified), undefined, "No repeated clarification without another paid blocked reply");
    for (const tamper of ["prefix", "supersedes", "boundary"] as const) {
      const changed = structuredClone(saved), next = changed.humanClarificationFollowups![0]!;
      if (tamper === "prefix") next.prefixKey = "0".repeat(64);
      if (tamper === "supersedes") next.source.supersedes = randomUUID();
      if (tamper === "boundary") next.fromReceipt = notes[0]!.fromReceipt;
      assert.throws(() => replayAnswerGroup(m, changed), /exact initial conflict/);
    }
    const files = renderWorkspace(p, undefined, continuationState(p, store.jobs(p.id), store.submissions(p.id), revision => store.get(p.id, revision)));
    assert.equal(JSON.parse(files["state.json"]!).formatVersion, 34);
    assert.deepEqual(decodePortable(files, p.model).continuation.jobs.find(j => j.id === clarified.id)!.answerGroupWork, saved);
    const downgrade = { ...files, "state.json": JSON.stringify({ ...JSON.parse(files["state.json"]!), formatVersion: 33 }) };
    assert.throws(() => decodePortable(downgrade, p.model), /format 34/);
    store.close();
    const futureDB = new Database(path), future = { ...clarified, answerGroupWork: { ...saved, humanClarificationFollowups: [{ ...notes[1]!, format: 2 }] } };
    futureDB.pragma("user_version=59"); futureDB.exec("DELETE FROM migration_history WHERE version>=60");
    futureDB.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(future), clarified.id); futureDB.close();
    assert.throws(() => new ProjectStore(path));
    const restore = new Database(path); assert.equal(restore.pragma("user_version", { simple: true }), 59);
    assert.deepEqual(JSON.parse((restore.prepare("SELECT payload FROM jobs WHERE id=?").get(clarified.id) as { payload: string }).payload), future);
    restore.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(clarified), clarified.id); restore.close(); store = new ProjectStore(path);
    const folder = join(directory, "clone");
    for (const [name, value] of Object.entries(files)) { const target = join(folder, ".reqwizit", name); mkdirSync(resolve(target, ".."), { recursive: true }); writeFileSync(target, value); }
    const clone = new ProjectStore(":memory:");
    try {
      const adopted = clone.openWorkspace(folder, p.model), phases: string[] = [];
      const result = await new DiscoveryService(clone, { async analyze(_p, { context }) {
        const phase = context.manifest.answerGroupStage!.phase; phases.push(phase);
        assert.ok(notes.every(c => context.manifest.includedIDs.includes(c.source.id)));
        assert.ok(context.manifest.submissionAuthorizationSourceIDs!.includes(notes[1]!.source.id));
        assert.ok(!context.manifest.submissionAuthorizationSourceIDs!.includes(notes[0]!.source.id));
        if (phase === "check") return { answerGroupCheck: { valid: true, reason: "The replacement human decision establishes explicit precedence; all original evidence agrees" } };
        const draft = output(items);
        for (const r of draft.analysis.requirements) r.sourceIDs.push(notes[1]!.source.id);
        for (const c of draft.analysis.specificationUpdates.changes) c.sourceIDs = [notes[1]!.source.id];
        return { answerGroupDraft: draft };
      } }).analyze(adopted.id, adopted.revision, { answerGroup: true, submissionIDs: items.map(s => s.id) });
      assert.equal(result.status, "completed", result.diagnostic); assert.deepEqual(phases, ["read", "check"]);
      assert.equal(result.answerGroupWork!.receipts[2]!.attempt, 3);
      assert.deepEqual(result.answerGroupWork!.receipts.slice(0, 2), rejected.answerGroupWork!.receipts);
      for (const note of notes) assert.deepEqual(clone.get(adopted.id).sources.find(s => s.id === note.source.id), note.source);
    } finally { clone.close(); }
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

for (const continuationFails of [false, true]) test(`save-and-continue requires explicit consent/version and acknowledges durable partial success (continuation failure: ${continuationFails})`, async t => {
  const store = new ProjectStore(":memory:"); let calls = 0;
  const { p, items } = fixture(store, 2), material = answerGroupMaterials(p, items), w = planAnswerGroup(material, true);
  const job = store.beginJob(p.id, p.revision).job; store.claimJob(job.id, Date.now() + 60000);
  const context = boundAnswerGroupEvidence(material, w); w.attempts++;
  acceptAnswerGroup(material, w, undefined, { answerGroupBlocked: { reason: `Conflicting answers ${items.map(s => s.appliedSourceID).join(" and ")} require a human choice.` } }, job);
  store.checkpointAnswerGroup(job.id, w, context.manifest); store.failJob(job.id, "failed", "Shared conflict");
  for (const item of items) { item.jobID = job.id; item.status = "needs-attention"; store.saveSubmission(item); }
  const original = store.getJob(job.id);
  const app = await startApp({ store, port: 0, adapter: { async analyze() { calls++; return { answerGroupBlocked: { reason: "The decision needs another clarification; do not invent a preference." } }; } } });
  const headers = { "X-Reqwizit-Token": app.token, "Content-Type": "application/json", Origin: app.origin };
  const url = `${app.origin}/api/projects/${p.id}/clarify-shared-answers`;
  const input = { revision: p.revision, jobID: job.id, text: "Use the cancellation outcome for overlapping cases.", continueReview: true, confirmAIUsage: true, workflowVersion: store.workflow(p.id).settingsVersion };
  const post = (body: unknown) => fetch(url, { method: "POST", headers, body: JSON.stringify(body) });
  try {
    assert.equal((await post({ ...input, confirmAIUsage: undefined })).status, 400);
    assert.equal((await post({ ...input, workflowVersion: undefined })).status, 400);
    assert.equal((await post({ ...input, continueReview: undefined })).status, 400);
    assert.equal((await post({ ...input, workflowVersion: input.workflowVersion + 1 })).status, 409);
    assert.deepEqual(store.getJob(job.id), original); assert.equal(calls, 0);
    if (continuationFails) t.mock.method(ProjectWorkflow.prototype, "configure", () => { throw new Error("Injected continuation failure after durable save"); });
    const response = await post(input); assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { saved: true, continued: !continuationFails });
    assert.equal(store.getJob(job.id).answerGroupWork!.humanClarification!.source.text, input.text);
    assert.deepEqual(store.getJob(job.id).answerGroupWork!.receipts, original.answerGroupWork!.receipts);
    assert.deepEqual(store.get(p.id), p, "No partial requirement publication");
    if (continuationFails) {
      assert.equal(calls, 0); assert.ok(store.submissions(p.id).every(s => s.status === "saved"));
      const snapshot = await (await fetch(`${app.origin}/api/projects/${p.id}`, { headers })).json();
      assert.equal(snapshot.jobs.find((j: Job) => j.id === job.id).answerGroupClarification.savedText, input.text);
    }
    assert.equal((await post(input)).status, 409, "A repeated combined request cannot resave the decision or silently rearm work");
  } finally { t.mock.restoreAll(); await app.close(); store.close(); }
});

test("union verification covers every original once per frozen-draft phase, preserves legacy plans and rejects relabelling", () => {
  const store = new ProjectStore(":memory:");
  try {
    const { p, items } = fixture(store, 2, true, undefined, false, false, undefined, 100);
    const m = answerGroupMaterials(p, items), legacy = planAnswerGroup(m), union = planAnswerGroup(m, true);
    assert.deepEqual(union.batches, legacy.batches); assert.notEqual(union.planKey, legacy.planKey);
    assert.throws(() => replayAnswerGroup(m, { ...legacy, verificationPolicy: "union-v1" }), /inputs changed/);
    const job = store.beginJob(p.id, p.revision).job;
    const counts: number[] = [];
    for (const work of [legacy, union]) {
      let draft: AnswerGroupDraft | undefined, calls = 0;
      const checked = new Set<string>();
      while (answerGroupProgress(work).phase !== "complete") {
        const context = boundAnswerGroupEvidence(m, work, draft), progress = answerGroupProgress(work);
        assert.ok(context.manifest.characters <= context.manifest.budget);
        work.attempts++;
        const response = progress.phase === "read" ? draft ? { answerGroupKeep: true as const } : { answerGroupDraft: output(items) }
          : { answerGroupCheck: { valid: true, reason: "Exact detailed units agree with the frozen draft and original answers" } };
        if (progress.phase === "check") { calls++; context.manifest.includedIDs.forEach(id => checked.add(id)); }
        draft = acceptAnswerGroup(m, work, draft, response, job).draft;
      }
      assert.ok(m.evidenceIDs.every(id => checked.has(id))); counts.push(calls);
      assert.deepEqual(replayAnswerGroup(m, work).draft, draft);
      assert.equal(answerGroupProgress(work).total, work.batches.length + (work.verificationPolicy ? 1 : work.batches.length));
      const missing = structuredClone(work); missing.receipts.pop();
      assert.notEqual(answerGroupProgress(missing).phase, "complete");
      const tampered = structuredClone(work); tampered.evidencePages!.at(-1)!.pages[0]!.pop();
      assert.throws(() => replayAnswerGroup(m, tampered), /pages|context/);
    }
    assert.ok(counts[1]! < counts[0]!, `Union ${counts[1]} vs legacy ${counts[0]} check requests`);
  } finally { store.close(); }
});

test("union verification restarts all pages after correction and retains paid reads", () => {
  const store = new ProjectStore(":memory:");
  try {
    const { p, items } = fixture(store, 2, true, undefined, false, false, undefined, 60);
    const m = answerGroupMaterials(p, items), w = planAnswerGroup(m, true), job = store.beginJob(p.id, p.revision).job;
    let draft: AnswerGroupDraft | undefined;
    while (answerGroupProgress(w).phase === "read") {
      boundAnswerGroupEvidence(m, w, draft); w.attempts++;
      draft = acceptAnswerGroup(m, w, draft, draft ? { answerGroupKeep: true } : { answerGroupDraft: output(items) }, job).draft;
    }
    const reads = structuredClone(w.receipts);
    assert.throws(() => answerGroupContext(m, w, draft), ContextBudgetError, "An unpaged oversized union cannot be accepted as partial verification");
    boundAnswerGroupEvidence(m, w, draft); w.attempts++;
    acceptAnswerGroup(m, w, draft, { answerGroupCheck: { valid: true, reason: "First page agrees" } }, job);
    assert.equal(answerGroupProgress(w).phase, "check", "Other union pages remain mandatory");
    boundAnswerGroupEvidence(m, w, draft); w.attempts++;
    acceptAnswerGroup(m, w, draft, { answerGroupCheck: { valid: false, reason: "Correct the carried wording against these exact originals" } }, job);
    assert.equal(answerGroupProgress(w).phase, "repair");
    w.attempts++;
    const corrected = structuredClone(draft!); corrected.analysis.summary = "Corrected full draft";
    draft = acceptAnswerGroup(m, w, draft, { answerGroupRepair: corrected }, job).draft;
    const context = boundAnswerGroupEvidence(m, w, draft);
    assert.equal(answerGroupProgress(w).completed, w.batches.length);
    assert.equal(context.manifest.answerGroupStage!.phase, "check");
    assert.equal(answerGroupProgress(w).evidencePage!.completed, 0);
    assert.deepEqual(w.receipts.slice(0, reads.length), reads);
    assert.deepEqual(replayAnswerGroup(m, w).draft, draft);
  } finally { store.close(); }
});

test("57 to 58 preserves paid union and legacy work, rolls back unsupported protocols, and exports union progress only as portable 32", () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "union-upgrade-")), path = join(directory, "state.sqlite");
  let store = new ProjectStore(path);
  try {
    const { p, items } = fixture(store, 2), m = answerGroupMaterials(p, items);
    const saved: { id: string; payload: string }[] = [];
    for (const union of [false, true]) {
      const work = planAnswerGroup(m, union, false), job = store.beginJob(p.id, p.revision).job;
      store.claimJob(job.id, Date.now() + 60000); work.attempts = 1;
      const draft = acceptAnswerGroup(m, work, undefined, { answerGroupDraft: output(items) }, job).draft;
      store.checkpointAnswerGroup(job.id, work, answerGroupContext(m, work, draft).manifest);
      store.failJob(job.id, "interrupted", "Saved paid read");
      saved.push({ id: job.id, payload: JSON.stringify(store.getJob(job.id)) });
    }
    store.close();
    let db = new Database(path); db.pragma("user_version=57"); db.exec("DELETE FROM migration_history WHERE version>=58; DROP TABLE portable_snapshot_cache");
    const bad = JSON.parse(saved[1]!.payload); bad.answerGroupWork.verificationPolicy = "union-v2";
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(bad), bad.id); db.close();
    assert.throws(() => new ProjectStore(path));
    db = new Database(path); assert.equal(db.pragma("user_version", { simple: true }), 57);
    assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name='portable_snapshot_cache'").get(), undefined);
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(saved[1]!.payload, saved[1]!.id); db.close();
    for (let startup = 0; startup < 2; startup++) {
      store = new ProjectStore(path);
      for (const job of saved) assert.equal(JSON.stringify(store.getJob(job.id)), job.payload);
      if (!startup) store.close();
    }
    const jobs = store.jobs(p.id), continuation = continuationState(p, jobs, store.submissions(p.id), revision => store.get(p.id, revision));
    const files = renderWorkspace(p, undefined, continuation);
    assert.equal(JSON.parse(files["state.json"]!).formatVersion, 32);
    const decoded = decodePortable(files, p.model);
    assert.deepEqual(decoded.continuation.jobs.find(j => j.id === saved[1]!.id)!.answerGroupWork, jobs.find(j => j.id === saved[1]!.id)!.answerGroupWork);
    const downgraded = { ...files, "state.json": JSON.stringify({ ...JSON.parse(files["state.json"]!), formatVersion: 31 }) };
    assert.throws(() => decodePortable(downgraded, p.model), /format 32/);
    const report = store.discoveryDiagnostics(p.id, [saved[1]!.id]).runs[0]!;
    assert.equal(report.savedWork.totalSteps, jobs.find(j => j.id === saved[1]!.id)!.answerGroupWork!.batches.length + 1);
  } finally { try { store.close(); } catch { /* Failed startup closed the prior fixture connection. */ } rmSync(directory, { recursive: true, force: true }); }
});

test("union checks keep indispensable joint counterparts atomic and cannot approve the remaining unseen units", () => {
  const store = new ProjectStore(":memory:");
  try {
    const { p, items } = fixture(store, 2, true, undefined, false, false, undefined, 80);
    const m = answerGroupMaterials(p, items), w = planAnswerGroup(m, true), job = store.beginJob(p.id, p.revision).job;
    let draft: AnswerGroupDraft | undefined;
    while (answerGroupProgress(w).phase === "read") {
      boundAnswerGroupEvidence(m, w, draft); w.attempts++;
      draft = acceptAnswerGroup(m, w, draft, draft ? { answerGroupKeep: true } : { answerGroupDraft: output(items) }, job).draft;
    }
    const first = boundAnswerGroupEvidence(m, w, draft);
    const counterpart = first.manifest.includedIDs.find(id => !m.pins.has(id))!, requested = first.manifest.omittedIDs[0]!;
    w.attempts++;
    acceptAnswerGroup(m, w, draft, { answerGroupEvidence: { recordIDs: [requested], withRecordIDs: [counterpart] } }, job);
    const retained = structuredClone(w.receipts), next = boundAnswerGroupEvidence(m, w, draft);
    assert.ok(next.manifest.includedIDs.includes(requested)); assert.ok(next.manifest.includedIDs.includes(counterpart));
    w.attempts++;
    acceptAnswerGroup(m, w, draft, { answerGroupCheck: { valid: true, reason: "This exact joint comparison agrees" } }, job);
    assert.equal(answerGroupProgress(w).phase, "check"); assert.deepEqual(w.receipts.slice(0, retained.length), retained);
    assert.deepEqual(replayAnswerGroup(m, w).draft, draft);
    const stale = structuredClone(p); stale.sources.find(s => s.id === requested)!.text += "Changed human evidence";
    assert.throws(() => replayAnswerGroup(answerGroupMaterials(stale, items), w), /inputs changed/);
  } finally { store.close(); }
});
function fixture(store: ProjectStore, answers = 5, large = false, answerText?: (index: number) => string, waitingRule = false, supersededSupport = false, noteText?: (index: number) => string, noteCount = 150) {
  let p = store.create("Shared answers", "Keep each original human rule", { providerID: "openai", modelID: "fixture" });
  if (waitingRule) {
    const rule = store.beginJob(p.id, p.revision).job; store.claimJob(rule.id, Date.now() + 60000);
    store.finishJob(rule.id, { ...empty(), requirements: [{ epicID: "project", statement: "Approved people remain waiting",
      rationale: "Original rule", acceptance: ["Remain waiting unless approval is withdrawn or disconnection cancels it"], sourceIDs: [p.sources[0]!.id] }] });
    p = store.get(p.id); p = store.review(p.id, p.revision, p.requirements[0]!.id, "accepted", supersededSupport ? "" : "Original accepted rule");
    if (supersededSupport) p = store.review(p.id, p.revision, p.requirements[0]!.id, "accepted", "");
  }
  const seed = store.beginJob(p.id, p.revision).job; store.claimJob(seed.id, Date.now() + 60000);
  store.finishJob(seed.id, { ...empty(), questions: Array.from({ length: answers }, (_, index) => ({ epicID: "project", text: `Keep report behavior ${index}?`,
    whyItMatters: "Decide the behavior", evidenceIDs: [p.sources[0]!.id],
    options: [{ label: "Keep", consequence: "Retain this rule" }, { label: "Change", consequence: "Revise this rule" }] })) });
  p = store.get(p.id);
  if (large) for (let i = 0; i < noteCount; i++) p = store.note(p.id, p.revision, noteText?.(i) ?? `Exact original rule ${i}: ${randomBytes(1000).toString("hex")}`, "project");
  const items = p.questions.map((q, index) => store.enqueue(p.id, { id: randomUUID(), auto: false, research: false,
    input: { type: "answer", questionID: q.id, questionText: q.text, sourceID: null,
      answer: { kind: "answer", text: answerText?.(index) ?? `Keep report behavior ${index} exactly 🧾\r\nPreserve the original rule.` } } }));
  store.applyQueued(p.id, items.map(s => s.id)); p = store.get(p.id);
  return { p, items: items.map(s => store.submissions(p.id).find(t => t.id === s.id)!) };
}
function output(items: Submission[]) {
  return { analysis: { ...empty(), requirements: items.map((s, index) => ({ localID: `new:answer-${index}`, epicID: "project", statement: `Keep report behavior ${index}`,
    rationale: "Explicit original answer", acceptance: [`Behavior ${index} remains available`], sourceIDs: [s.appliedSourceID!] })),
    specificationUpdates: { format: 1 as const, changes: items.map((s, index) => ({ type: "activate" as const, requirementID: `new:answer-${index}`,
      sourceIDs: [s.appliedSourceID!], reason: "Records this exact human choice" })) } },
    answers: items.map(s => ({ submissionID: s.id, outcome: "integrated" as const, explanation: "Recorded this original answer without changing another choice" })) };
}

function wideVerificationFixture(store: ProjectStore, summaryBytes = 1000) {
  const { p, items } = fixture(store, 5, true, () => randomBytes(4800).toString("hex"), false, false, () => randomBytes(5900).toString("hex"), 72);
  const m = answerGroupMaterials(p, items), state = store.workflow(p.id);
  state.enabled = true; state.paused = false; state.playPolicy = { format: 1, stopped: false };
  state.grant = { id: randomUUID(), used: 0, remainingMs: 300000, submissionIDs: items.map(s => s.id), continuous: { format: 1 } };
  store.saveWorkflow(p.id, state); const owner = store.claimWorkflow(p.id).owner!;
  const job = store.beginJob(p.id, p.revision, undefined, false, owner).job; store.claimJob(job.id, Date.now() + 60000);
  // A retained broad union schedule can grow into many pages without changing
  // its original batch identity. Build that historical schedule explicitly.
  const ids = m.records.filter(r => !m.pins.has(r.record.id)).map(r => r.record.id);
  const batches = Array.from({ length: Math.ceil(ids.length / 24) }, (_, i) => ids.slice(i * 24, (i + 1) * 24));
  const planned = answerGroupWorkSchema.parse({ format: 1, policy: "exact-answer-group-v1", materialKey: m.materialKey,
    submissionIDs: items.map(s => s.id), epicID: m.epicID, batches, verificationPolicy: "union-v1", packingPolicy: "lossless-v1",
    planKey: createHash("sha256").update(JSON.stringify(["exact-answer-group-v1", m.materialKey, items.map(s => s.id), batches, "union-v1", "lossless-v1"])).digest("hex"),
    attempts: 0, receipts: [] });
  const w = adoptAnswerGroupPlay(m, planned, job);
  adoptAnswerGroupInputCapacity(m, w); adoptAnswerGroupRepairPolicy(w);
  const proposed = output(items); proposed.analysis.summary = randomBytes(summaryBytes).toString("hex");
  for (const r of proposed.analysis.requirements) r.rationale = randomBytes(250).toString("hex");
  let draft: AnswerGroupDraft | undefined;
  let readContext;
  while (answerGroupProgress(w).phase === "read") {
    readContext = boundAnswerGroupEvidence(m, w, draft); w.attempts++; w.automation!.requests++;
    draft = acceptAnswerGroup(m, w, draft, draft ? { answerGroupKeep: true } : { answerGroupDraft: proposed }, job).draft;
  }
  return { p, items, m, job, w, draft: draft!, owner, readContext: readContext! };
}

test("wide fallback packing reuses exact measurements, not layouts or verdicts, and retains historical packets", () => {
  const store = new ProjectStore(":memory:");
  try {
    const f = wideVerificationFixture(store, 5500); adoptAnswerGroupUnionPageCapacity(f.w);
    const original = structuredClone(f.w), standalone: PackingSizeStats[] = [];
    const report = (stats: PackingSizeStats) => standalone.push(stats);
    for (const format of [7, 12] as const)
      assert.throws(() => planAnswerGroupEvidencePages(f.m, f.w, f.draft, format, report),
        error => error instanceof AnswerGroupCapacityError && error.kind === "pages in one layout");
    const expected = planAnswerGroupEvidencePages(f.m, f.w, f.draft, 13, report)!;
    assert.ok(expected.pages.length > 64);
    let measured: PackingSizeStats | undefined;
    const first = boundAnswerGroupEvidence(f.m, f.w, f.draft, undefined, stats => { measured = stats; });
    assert.deepEqual(f.w.evidencePages!.at(-1), expected, "Shared sizing must select the exact independently reconstructed legacy layout");
    const expectedWork = { ...original, evidencePages: [...original.evidencePages ?? [], expected] };
    assert.deepEqual(first, answerGroupContext(f.m, expectedWork, f.draft), "Dispatch data, manifest and advice stay exact");
    assert.deepEqual(f.w.receipts, original.receipts); assert.equal(f.w.attempts, original.attempts);
    assert.deepEqual(f.w.automation, original.automation);
    const separateMeasurements = standalone.reduce((sum, stats) => sum + stats.measuredPackets, 0);
    assert.ok(measured!.reusedMeasurements > 0);
    assert.ok(measured!.measuredPackets * 2 < separateMeasurements,
      `Expected over 50% fewer measured packets: ${JSON.stringify({ measured, separateMeasurements })}`);
    assert.ok(measured!.peakEntries <= packingSizeLimits.entries);
    assert.ok(measured!.peakKeyCharacters <= packingSizeLimits.keyCharacters);
    console.log(JSON.stringify({ fixtureOnly: true, packing: measured, separateMeasurements, pages: expected.pages.length }));
    // A subsequent action has a fresh memo, even with identical inputs. Mutating a
    // draft/evidence or accepting a reply can never hit a previous action's sizes.
    let repeated: PackingSizeStats | undefined;
    const another = structuredClone(original);
    assert.deepEqual(boundAnswerGroupEvidence(f.m, another, f.draft, undefined, stats => { repeated = stats; }), first);
    assert.deepEqual(repeated, measured);
    const changed = structuredClone(f.draft); changed.analysis.summary += "Changed exact draft 🧾\r\n";
    const changedPlan = planAnswerGroupEvidencePages(f.m, original, changed, 13)!;
    const changedWork = structuredClone(original), changedContext = boundAnswerGroupEvidence(f.m, changedWork, changed);
    assert.deepEqual(changedWork.evidencePages!.at(-1), changedPlan);
    assert.notDeepEqual(changedContext.data, first.data);
    const missing = { ...f.m, records: f.m.records.filter(r => r.field !== "sources" || !f.m.pins.has(r.record.id)) };
    assert.throws(() => boundAnswerGroupEvidence(missing, structuredClone(original), f.draft), /authenticated evidence catalogue/);
  } finally { store.close(); }
});

test("v12 fits more than 32 complete verification pages within the unchanged cumulative budget, preserves every exact original/draft and cannot publish early", () => {
  const store = new ProjectStore(":memory:");
  try {
    const f = wideVerificationFixture(store), original = structuredClone(f.w);
    assert.throws(() => planAnswerGroupEvidencePages(f.m, f.w, f.draft, 11), e => e instanceof AnswerGroupCapacityError && e.kind === "pages in one layout");
    let count = 0; const served = new Set<string>();
    while (answerGroupProgress(f.w).phase !== "complete") {
      const context = boundAnswerGroupEvidence(f.m, f.w, f.draft);
      assert.equal(context.answerGroupPagingAdvice!.format, 12);
      assert.equal(contextDiagnostics(context).sharedAnswer!.pageFormat, 12);
      assertAnswerGroupPageCapacity(f.w); assert.ok(context.manifest.characters <= context.manifest.budget);
      const decoded = unpackShared(context.data); assert.deepEqual(decoded.draft, JSON.parse(JSON.stringify(f.draft)));
      assert.ok([...f.m.pins].every(id => context.manifest.includedIDs.includes(id)));
      for (const id of context.manifest.includedIDs) {
        const r = f.m.records.find(r => r.record.id === id)!;
        assert.deepEqual((decoded[r.field] as { id: string }[]).find(v => v.id === id), JSON.parse(JSON.stringify(r.record))); served.add(id);
      }
      count++; f.w.attempts++; f.w.automation!.requests++;
      acceptAnswerGroup(f.m, f.w, f.draft, { answerGroupCheck: { valid: true, reason: "Every detailed original agrees with the frozen draft" } }, f.job);
      assert.equal(answerGroupProgress(f.w).phase, count < f.w.evidencePages!.at(-1)!.pages.length ? "check" : "complete");
    }
    assert.ok(count > 32 && count <= 64); assert.equal(f.w.evidencePages!.length, original.evidencePages!.length + 1);
    assert.deepEqual(f.w.receipts.slice(0, original.receipts.length), original.receipts);
    assert.ok(f.w.batches.flat().every(id => served.has(id))); assert.deepEqual(replayAnswerGroup(f.m, f.w).draft, f.draft);
    const old = structuredClone(f.w); old.evidencePages!.at(-1)!.format = 11; assert.throws(() => answerGroupWorkSchema.parse(old), /32-page bound/);
    const exhausted = { batches: f.w.batches, verificationPolicy: f.w.verificationPolicy,
      receipts: [...Array.from({ length: 64 }, () => ({ step: f.w.batches.length, response: { answerGroupCheck: { valid: true } } })),
        { step: f.w.batches.length, response: { answerGroupRepair: {} } }] };
    assert.throws(() => assertAnswerGroupPageCapacity(exhausted, 1), e => e instanceof AnswerGroupCapacityError && e.kind === "pages for this original step");
  } finally { store.close(); }
});

test("62 to 63 preserves paid layouts, new v12 checkpoints and usage across repeated reopen/clone; future formats roll back and downgrade/tampering reject", () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "wide-layout-upgrade-")), path = join(directory, "state.sqlite"); let store = new ProjectStore(path);
  try {
    const f = wideVerificationFixture(store), context = boundAnswerGroupEvidence(f.m, f.w, f.draft);
    f.w.attempts++; f.w.automation!.requests++;
    acceptAnswerGroup(f.m, f.w, f.draft, { answerGroupCheck: { valid: true, reason: "First complete page agrees" } }, f.job);
    const next = boundAnswerGroupEvidence(f.m, f.w, f.draft);
    store.checkpointAnswerGroup(f.job.id, f.w, next.manifest); store.failJob(f.job.id, "interrupted", "Retain wide verification after one paid page");
    store.releaseWorkflow(f.p.id, f.owner);
    for (const s of f.items) { s.jobID = f.job.id; s.status = "needs-attention"; store.saveSubmission(s); }
    const saved = store.getJob(f.job.id); store.close();
    let db = new Database(path); db.pragma("user_version=62"); db.exec("DELETE FROM migration_history WHERE version>=63");
    const future = structuredClone(saved); (future.answerGroupWork!.evidencePages!.at(-1)! as { format: number }).format = 14;
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(future), saved.id); db.close();
    assert.throws(() => new ProjectStore(path)); db = new Database(path); assert.equal(db.pragma("user_version", { simple: true }), 62);
    assert.deepEqual(JSON.parse((db.prepare("SELECT payload FROM jobs WHERE id=?").get(saved.id) as { payload: string }).payload), future);
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(saved), saved.id); db.close();
    for (let i = 0; i < 2; i++) { store = new ProjectStore(path); assert.deepEqual(store.getJob(saved.id), saved); if (!i) store.close(); }
    const files = renderWorkspace(f.p, undefined, continuationState(f.p, store.jobs(f.p.id), store.submissions(f.p.id), rev => store.get(f.p.id, rev)));
    assert.equal(JSON.parse(files["state.json"]!).formatVersion, 37); assert.doesNotThrow(() => decodePortable(files, f.p.model));
    assert.throws(() => decodePortable({ ...files, "state.json": JSON.stringify({ ...JSON.parse(files["state.json"]!), formatVersion: 36 }) }, f.p.model), /format 37/);
    const folder = join(directory, "clone");
    for (const [name, text] of Object.entries(files)) { const target = join(folder, ".reqwizit", name); mkdirSync(resolve(target, ".."), { recursive: true }); writeFileSync(target, text); }
    const clone = new ProjectStore(":memory:");
    try {
      const p = clone.openWorkspace(folder, f.p.model), retained = clone.getJob(saved.id), m = answerGroupMaterials(p, clone.submissions(p.id));
      assert.deepEqual(retained.answerGroupWork, saved.answerGroupWork);
      assert.deepEqual(replayAnswerGroup(m, retained.answerGroupWork!).draft, f.draft);
      assert.deepEqual(answerGroupContext(m, retained.answerGroupWork!, f.draft).data, next.data);
    } finally { clone.close(); }
    const tampered = structuredClone(f.w); tampered.evidencePages!.at(-1)!.pages[0]!.pop(); assert.throws(() => replayAnswerGroup(f.m, tampered));
    assert.equal(context.answerGroupPagingAdvice!.number, 1);
  } finally { try { store.close(); } catch { /* Startup rejection closes itself. */ } rmSync(directory, { recursive: true, force: true }); }
});

test("v13 admits over 64 union pages only under the adopted group budget, keeps exact evidence/draft and requires every page", () => {
  const store = new ProjectStore(":memory:");
  try {
    const f = wideVerificationFixture(store, 5500), original = structuredClone(f.w);
    assert.throws(() => planAnswerGroupEvidencePages(f.m, f.w, f.draft, 13), /adopted union verification cursor/);
    assert.throws(() => boundAnswerGroupEvidence(f.m, f.w, f.draft), e => e instanceof AnswerGroupCapacityError && e.kind === "pages in one layout");
    adoptAnswerGroupUnionPageCapacity(f.w);
    assert.throws(() => planAnswerGroupEvidencePages(f.m, f.w, f.draft, 12), e => e instanceof AnswerGroupCapacityError && e.kind === "pages in one layout");
    const first = boundAnswerGroupEvidence(f.m, f.w, f.draft), plan = f.w.evidencePages!.at(-1)!;
    assert.equal(plan.format, 13); assert.ok(plan.pages.length > 64 && plan.pages.length < 128);
    assert.equal(contextDiagnostics(first).sharedAnswer!.pageFormat, 13);
    assert.deepEqual(f.w.receipts, original.receipts); assert.deepEqual(f.w.automation, original.automation); assert.equal(f.w.attempts, original.attempts);
    const old = structuredClone(f.w); old.evidencePages!.at(-1)!.format = 12;
    assert.throws(() => answerGroupWorkSchema.parse(old), /64-page bound/);
    const unadopted = structuredClone(f.w); delete unadopted.unionPageCapacity;
    assert.throws(() => replayAnswerGroup(f.m, unadopted), /adopted union verification cursor/);
    const served = new Set<string>(); let checks = 0;
    while (answerGroupProgress(f.w).phase !== "complete") {
      const context = boundAnswerGroupEvidence(f.m, f.w, f.draft), decoded = unpackShared(context.data);
      assert.equal(context.answerGroupPagingAdvice!.format, 13);
      assert.deepEqual(decoded.draft, JSON.parse(JSON.stringify(f.draft)));
      assert.ok(context.manifest.characters <= context.manifest.budget);
      for (const id of context.manifest.includedIDs) {
        const r = f.m.records.find(r => r.record.id === id)!;
        assert.deepEqual((decoded[r.field] as { id: string }[]).find(v => v.id === id), JSON.parse(JSON.stringify(r.record))); served.add(id);
      }
      checks++; f.w.attempts++; f.w.automation!.requests++;
      acceptAnswerGroup(f.m, f.w, f.draft, { answerGroupCheck: { valid: true, reason: "This complete page agrees with the entire current draft" } }, f.job);
      assert.equal(answerGroupProgress(f.w).phase, checks < plan.pages.length ? "check" : "complete");
    }
    assert.equal(checks, plan.pages.length); assert.ok(f.w.batches.flat().every(id => served.has(id)));
    assert.deepEqual(f.w.receipts.slice(0, original.receipts.length), original.receipts);
    assert.equal(f.w.automation!.requests, original.automation!.requests + checks);
    assert.deepEqual(replayAnswerGroup(f.m, f.w).draft, f.draft);
  } finally { store.close(); }
});

test("v13 service continuation retains the 32-request window, charges cancellation and resumes paid pages without replay", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const f = wideVerificationFixture(store, 5500); adoptAnswerGroupUnionPageCapacity(f.w);
    const original = structuredClone(f.w);
    store.checkpointAnswerGroup(f.job.id, f.w, f.readContext.manifest); store.failJob(f.job.id, "failed", "Retained union layout stop");
    store.releaseWorkflow(f.p.id, f.owner);
    for (const s of f.items) { s.status = "needs-attention"; s.jobID = f.job.id; store.saveSubmission(s); }
    const pages: number[] = [];
    const service = new DiscoveryService(store, { async analyze(_p, { context }) {
      assert.equal(context.manifest.answerGroupStage!.phase, "check"); assert.equal(context.answerGroupPagingAdvice!.format, 13);
      pages.push(context.answerGroupPagingAdvice!.number);
      return { answerGroupCheck: { valid: true, reason: "Entire current draft agrees with this complete original page" } };
    } });
    const options = { answerGroup: true, submissionIDs: f.items.map(s => s.id) };
    let done = await service.analyze(f.p.id, f.p.revision, options);
    assert.equal(done.status, "interrupted", done.diagnostic); assert.equal(pages.length, 32);
    const paid = structuredClone(done.answerGroupWork!), controller = new AbortController();
    const cancelled = await new DiscoveryService(store, { async analyze() { controller.abort(new DOMException("Stopped", "AbortError")); return {}; } })
      .analyze(f.p.id, f.p.revision, { ...options, signal: controller.signal });
    assert.equal(cancelled.status, "cancelled"); assert.deepEqual(cancelled.answerGroupWork!.receipts, paid.receipts);
    assert.equal(cancelled.answerGroupWork!.automation!.requests, paid.automation!.requests + 1);
    assert.equal(cancelled.answerGroupWork!.attempts, paid.attempts + 1);
    while (done.status !== "completed") {
      done = await service.analyze(f.p.id, f.p.revision, options);
      assert.ok(["interrupted", "completed"].includes(done.status), done.diagnostic);
    }
    assert.deepEqual(pages, Array.from({ length: pages.length }, (_, i) => i + 1));
    assert.ok(pages.length > 64);
    assert.deepEqual(done.answerGroupWork!.receipts.slice(0, original.receipts.length), original.receipts);
    assert.equal(done.answerGroupWork!.automation!.requests, original.automation!.requests + pages.length + 1);
  } finally { store.close(); }
});

test("65 to 66 retains old union work exactly; v13 survives reopen/clone and rejects future formats, downgrade and prefix/page tampering", () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "group-layout-upgrade-")), path = join(directory, "state.sqlite"); let store = new ProjectStore(path);
  try {
    const f = wideVerificationFixture(store, 5500); adoptAnswerGroupUnionPageCapacity(f.w);
    store.checkpointAnswerGroup(f.job.id, f.w, f.readContext.manifest);
    store.failJob(f.job.id, "failed", "Retained layout capacity stop"); store.releaseWorkflow(f.p.id, f.owner);
    for (const s of f.items) { s.status = "needs-attention"; s.jobID = f.job.id; store.saveSubmission(s); }
    const original = store.getJob(f.job.id); store.close();
    let db = new Database(path); db.pragma("user_version=65"); db.exec("DELETE FROM migration_history WHERE version>=66"); db.close();
    for (let i = 0; i < 2; i++) { store = new ProjectStore(path); assert.deepEqual(store.getJob(f.job.id), original); if (!i) store.close(); }
    const nextJob = store.beginJob(f.p.id, f.p.revision).job; store.claimJob(nextJob.id, Date.now() + 60000);
    const w = store.getJob(f.job.id).answerGroupWork!; boundAnswerGroupEvidence(f.m, w, f.draft);
    w.attempts++; w.automation!.requests++;
    acceptAnswerGroup(f.m, w, f.draft, { answerGroupCheck: { valid: true, reason: "First retained union page agrees" } }, nextJob);
    const next = boundAnswerGroupEvidence(f.m, w, f.draft);
    store.checkpointAnswerGroup(nextJob.id, w, next.manifest); store.failJob(nextJob.id, "interrupted", "Retain paid first page");
    for (const s of f.items) { s.jobID = nextJob.id; store.saveSubmission(s); }
    const saved = store.getJob(nextJob.id);
    store.close(); store = new ProjectStore(path); assert.deepEqual(store.getJob(saved.id), saved);
    const files = renderWorkspace(f.p, undefined, continuationState(f.p, store.jobs(f.p.id), store.submissions(f.p.id), rev => store.get(f.p.id, rev)));
    assert.equal(JSON.parse(files["state.json"]!).formatVersion, 40);
    assert.throws(() => decodePortable({ ...files, "state.json": JSON.stringify({ ...JSON.parse(files["state.json"]!), formatVersion: 39 }) }, f.p.model), /format 40/);
    const folder = join(directory, "clone");
    for (const [name, text] of Object.entries(files)) { const target = join(folder, ".reqwizit", name); mkdirSync(resolve(target, ".."), { recursive: true }); writeFileSync(target, text); }
    const clone = new ProjectStore(":memory:");
    try {
      const p = clone.openWorkspace(folder, f.p.model), kept = clone.getJob(saved.id).answerGroupWork!, m = answerGroupMaterials(p, clone.submissions(p.id));
      assert.deepEqual(kept, w); assert.deepEqual(replayAnswerGroup(m, kept).draft, f.draft);
      assert.deepEqual(answerGroupContext(m, kept, f.draft).data, next.data);
      assert.equal(answerGroupProgress(kept).evidencePage!.completed, 1);
    } finally { clone.close(); }
    for (const mutate of [(work: typeof w) => { work.evidencePages!.at(-1)!.prefixKey = "0".repeat(64); },
      (work: typeof w) => { work.evidencePages!.at(-1)!.pages[0]!.pop(); }]) {
      const changed = structuredClone(w); mutate(changed); assert.throws(() => replayAnswerGroup(f.m, changed));
    }
    store.close(); db = new Database(path); const future = structuredClone(saved); (future.answerGroupWork!.evidencePages!.at(-1)! as { format: number }).format = 14;
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(future), saved.id); db.pragma("user_version=65"); db.exec("DELETE FROM migration_history WHERE version>=66"); db.close();
    assert.throws(() => new ProjectStore(path)); db = new Database(path); assert.equal(db.pragma("user_version", { simple: true }), 65);
    assert.deepEqual(JSON.parse((db.prepare("SELECT payload FROM jobs WHERE id=?").get(saved.id) as { payload: string }).payload), future);
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(saved), saved.id); db.close(); store = new ProjectStore(path);
    assert.deepEqual(store.getJob(saved.id), saved);
  } finally { try { store.close(); } catch { /* Rejected startup closes itself. */ } rmSync(directory, { recursive: true, force: true }); }
});

function repairedWideUnion(store: ProjectStore) {
  const f = wideVerificationFixture(store);
  for (let i = 0; i < 29; i++) {
    boundAnswerGroupEvidence(f.m, f.w, f.draft); f.w.attempts++; f.w.automation!.requests++;
    acceptAnswerGroup(f.m, f.w, f.draft, { answerGroupCheck: { valid: true, reason: "This exact original page agrees with the then-frozen draft" } }, f.job);
  }
  boundAnswerGroupEvidence(f.m, f.w, f.draft); f.w.attempts++; f.w.automation!.requests++;
  acceptAnswerGroup(f.m, f.w, f.draft, { answerGroupCheck: { valid: false, reason: "The shared draft needs a correction against these complete original answers" } }, f.job);
  const context = boundAnswerGroupEvidence(f.m, f.w, f.draft), draft = structuredClone(f.draft);
  draft.analysis.summary += ". Retain the complete corrected draft and all original human evidence.";
  f.w.attempts++; f.w.automation!.requests++; acceptAnswerGroup(f.m, f.w, f.draft, { answerGroupRepair: draft }, f.job);
  assert.throws(() => boundAnswerGroupEvidence(f.m, f.w, draft), e => e instanceof AnswerGroupCapacityError && e.kind === "pages for this original step");
  store.checkpointAnswerGroup(f.job.id, f.w, context.manifest); store.failJob(f.job.id, "failed", "Retained union reached its cumulative old per-step page cap");
  store.releaseWorkflow(f.p.id, f.owner);
  for (const s of f.items) { s.status = "needs-attention"; s.jobID = f.job.id; store.saveSubmission(s); }
  return { ...f, draft, saved: store.getJob(f.job.id) };
}

test("explicit Play adopts the shared group budget for a repaired union without refunds or valid-check reuse, then verifies all pages without rereading", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const f = repairedWideUnion(store), original = structuredClone(f.w), state = store.workflow(f.p.id);
    assert.deepEqual(store.prepareAnswerGroupPlay(f.p.id, f.p.revision, state.settingsVersion), [f.job.id]);
    const prepared = store.getJob(f.job.id).answerGroupWork!;
    assert.equal(prepared.unionPageCapacity!.fromReceipt, original.receipts.length); assert.equal(answerGroupPageStepLimit(prepared), 256);
    assert.equal(answerGroupPageCounts(prepared).currentStepReplies, 29); assert.equal(answerGroupProgress(prepared).evidencePage, undefined);
    assert.deepEqual(prepared.receipts, original.receipts); assert.deepEqual(prepared.automation, original.automation); assert.equal(prepared.attempts, original.attempts);
    const marker = structuredClone(prepared.unionPageCapacity); assert.equal(adoptAnswerGroupUnionPageCapacity(prepared), false); assert.deepEqual(prepared.unionPageCapacity, marker);
    let checks = 0;
    const service = new DiscoveryService(store, { async analyze(_p, { context }) {
      assert.equal(context.manifest.answerGroupStage!.phase, "check", "Never replay paid reads or repairs"); checks++;
      assert.deepEqual(unpackShared(context.data).draft, JSON.parse(JSON.stringify(f.draft)));
      return { answerGroupCheck: { valid: true, reason: "This complete original page agrees with the full current draft" } };
    } });
    let done = await service.analyze(f.p.id, f.p.revision, { answerGroup: true, submissionIDs: f.items.map(s => s.id) });
    assert.equal(done.status, "interrupted", "The ordinary 32-request work window is not widened");
    assert.equal(checks, 32);
    const pendingReport = store.discoveryDiagnostics(f.p.id, [done.id]), pending = pendingReport.runs[0]!.savedWork.pageAccounting!;
    assert.equal(pending.budgetScope, "shared-group"); assert.equal(pending.limits.pagesPerStep, 256);
    assert.ok(!JSON.stringify(pendingReport).includes(marker!.prefixKey), "Diagnostics must not export the paid-prefix identity");
    done = await service.analyze(f.p.id, f.p.revision, { answerGroup: true, submissionIDs: f.items.map(s => s.id) });
    assert.equal(done.status, "completed", done.diagnostic); assert.ok(checks > 32);
    assert.deepEqual(done.answerGroupWork!.receipts.slice(0, original.receipts.length), original.receipts);
    assert.equal(done.answerGroupWork!.automation!.requests, original.automation!.requests + checks);
    assert.equal(done.answerGroupWork!.receipts[original.receipts.length]!.attempt, original.attempts + 1);
    const diagnostic = store.discoveryDiagnostics(f.p.id, [done.id]).runs[0]!.savedWork.pageAccounting!;
    assert.equal(diagnostic.budgetScope, "original-step", "A completed union no longer has an unfinished verification cursor");
    assert.equal(diagnostic.completedReplies, answerGroupPageCounts(done.answerGroupWork!).completedReplies);
  } finally { store.close(); }
});

test("union group-budget policy keeps the 64-page read cap, the shared 256-page ceiling and exact adoption prefix", () => {
  const read = { batches: { length: 24 }, verificationPolicy: "union-v1" as const, unionPageCapacity: { fromReceipt: 0 },
    receipts: Array.from({ length: 64 }, () => ({ step: 0, response: { answerGroupKeep: true } })),
    evidencePages: [{ fromReceipt: 0, step: 0, phase: "read", pages: { length: 65 } }] };
  assert.equal(answerGroupPageStepLimit(read), 64);
  assert.throws(() => assertAnswerGroupPageCapacity(read, 1), e => e instanceof AnswerGroupCapacityError && e.kind === "pages for this original step");
  const union = { batches: { length: 1 }, verificationPolicy: "union-v1" as const, unionPageCapacity: { fromReceipt: 0 }, receipts: [
    ...Array.from({ length: 230 }, () => ({ step: 0, response: { answerGroupKeep: true } })),
    ...Array.from({ length: 20 }, () => ({ step: 1, response: { answerGroupCheck: { valid: true } } })),
    { step: 1, response: { answerGroupRepair: {} } }] };
  assert.equal(answerGroupPageStepLimit(union), 256);
  assert.throws(() => assertAnswerGroupPageCapacity(union, 7), e => e instanceof AnswerGroupCapacityError && e.kind === "completed pages");
  delete (union as { unionPageCapacity?: unknown }).unionPageCapacity;
  assert.equal(answerGroupPageStepLimit(union), 64);
});

test("cancelled union-budget continuation retains the policy, charged request and full repaired draft; Play cannot renew adoption", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const f = repairedWideUnion(store), before = structuredClone(f.w), controller = new AbortController();
    store.prepareAnswerGroupPlay(f.p.id, f.p.revision, store.workflow(f.p.id).settingsVersion);
    const policy = structuredClone(store.getJob(f.job.id).answerGroupWork!.unionPageCapacity); let calls = 0;
    const stopped = await new DiscoveryService(store, { async analyze() { calls++; controller.abort(new DOMException("Stopped", "AbortError")); return {}; } })
      .analyze(f.p.id, f.p.revision, { answerGroup: true, submissionIDs: f.items.map(s => s.id), signal: controller.signal });
    assert.equal(stopped.status, "cancelled"); assert.equal(calls, 1);
    assert.deepEqual(stopped.answerGroupWork!.unionPageCapacity, policy); assert.deepEqual(stopped.answerGroupWork!.receipts, before.receipts);
    assert.equal(stopped.answerGroupWork!.attempts, before.attempts + 1); assert.equal(stopped.answerGroupWork!.automation!.requests, before.automation!.requests + 1);
    assert.deepEqual(replayAnswerGroup(f.m, stopped.answerGroupWork!).draft, f.draft);
    const retained = structuredClone(stopped.answerGroupWork!); assert.equal(adoptAnswerGroupUnionPageCapacity(retained), false);
    assert.deepEqual(retained, stopped.answerGroupWork);
  } finally { store.close(); }
});

test("63 to 64 startup never adopts or rewrites paid union work; explicit adoption survives reopen/clone while future formats roll back and tampering/downgrade reject", () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "union-budget-upgrade-")), path = join(directory, "state.sqlite"); let store = new ProjectStore(path);
  try {
    const f = repairedWideUnion(store), original = store.getJob(f.job.id); store.close();
    let db = new Database(path); db.pragma("user_version=63"); db.exec("DELETE FROM migration_history WHERE version>=64"); db.close();
    for (let i = 0; i < 2; i++) { store = new ProjectStore(path); assert.deepEqual(store.getJob(f.job.id), original); if (!i) store.close(); }
    store.prepareAnswerGroupPlay(f.p.id, f.p.revision, store.workflow(f.p.id).settingsVersion);
    const adopted = store.getJob(f.job.id), work = adopted.answerGroupWork!, prefix = structuredClone(work.unionPageCapacity);
    store.prepareAnswerGroupPlay(f.p.id, f.p.revision, store.workflow(f.p.id).settingsVersion); assert.deepEqual(store.getJob(f.job.id).answerGroupWork!.unionPageCapacity, prefix);
    const files = renderWorkspace(f.p, undefined, continuationState(f.p, store.jobs(f.p.id), store.submissions(f.p.id), rev => store.get(f.p.id, rev)));
    assert.equal(JSON.parse(files["state.json"]!).formatVersion, 38);
    assert.throws(() => decodePortable({ ...files, "state.json": JSON.stringify({ ...JSON.parse(files["state.json"]!), formatVersion: 37 }) }, f.p.model), /format 38/);
    const folder = join(directory, "clone");
    for (const [name, text] of Object.entries(files)) { const target = join(folder, ".reqwizit", name); mkdirSync(resolve(target, ".."), { recursive: true }); writeFileSync(target, text); }
    const clone = new ProjectStore(":memory:");
    try {
      const p = clone.openWorkspace(folder, f.p.model), kept = clone.getJob(f.job.id).answerGroupWork!, m = answerGroupMaterials(p, clone.submissions(p.id));
      assert.deepEqual(kept, work); assert.deepEqual(replayAnswerGroup(m, kept).draft, f.draft);
      const context = boundAnswerGroupEvidence(m, kept, f.draft); assert.equal(context.answerGroupPagingAdvice!.number, 1);
    } finally { clone.close(); }
    for (const mutate of [(w: typeof work) => { w.unionPageCapacity!.prefixKey = "0".repeat(64); },
      (w: typeof work) => { w.unionPageCapacity!.fromReceipt++; }, (w: typeof work) => { delete w.verificationPolicy; }]) {
      const changed = structuredClone(work); mutate(changed); assert.throws(() => replayAnswerGroup(f.m, changed));
    }
    store.close(); db = new Database(path); const future = structuredClone(adopted); (future.answerGroupWork!.unionPageCapacity as { format: number }).format = 2;
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(future), f.job.id); db.pragma("user_version=63"); db.exec("DELETE FROM migration_history WHERE version>=64"); db.close();
    assert.throws(() => new ProjectStore(path)); db = new Database(path); assert.equal(db.pragma("user_version", { simple: true }), 63);
    assert.deepEqual(JSON.parse((db.prepare("SELECT payload FROM jobs WHERE id=?").get(f.job.id) as { payload: string }).payload), future);
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(adopted), f.job.id); db.close(); store = new ProjectStore(path);
    assert.deepEqual(store.getJob(f.job.id), adopted);
  } finally { try { store.close(); } catch { /* Rejected startup closes itself. */ } rmSync(directory, { recursive: true, force: true }); }
});
function legacySourceBlock(store: ProjectStore) {
  const { p, items } = fixture(store, 2, false, i => i === 0 ? "Let the waiting person cancel." : "Keep the usable route.", true, true);
  const target = p.requirements[0]!, historical = p.sources.find(s => s.kind === "confirmation" && p.sources.some(t => t.supersedes === s.id))!;
  const m = answerGroupMaterials(p, items), work = planAnswerGroup(m); delete work.sourceSupport;
  assert.ok(!m.evidenceIDs.includes(historical.id), "Reproduce the old background projection omission");
  const job = store.beginJob(p.id, p.revision).job; store.claimJob(job.id, Date.now() + 60000);
  let draft: AnswerGroupDraft | undefined;
  for (let i = 0; i < work.batches.length; i++) {
    work.attempts = 1; draft = acceptAnswerGroup(m, work, draft, i ? { answerGroupKeep: true } : { answerGroupDraft: output(items) }, job).draft;
  }
  work.attempts = 1;
  acceptAnswerGroup(m, work, draft, { answerGroupCheck: { valid: false, reason: `The cancellation decision requires updating ${target.id}.` } }, job);
  const context = answerGroupContext(m, work, draft); work.attempts = 4;
  acceptAnswerGroup(m, work, draft, { answerGroupBlocked: { reason: `Original source ${historical.id} for ${target.id} is unavailable; please supply it before repair.` } }, job);
  store.checkpointAnswerGroup(job.id, work, context.manifest); store.failJob(job.id, "failed", "Shared answers need original supporting evidence before repair.");
  for (const item of items) { item.status = "needs-attention"; item.jobID = job.id; store.saveSubmission(item); }
  return { p, items, m, target, historical, job: store.getJob(job.id), work };
}
function legacyPageLoop(store: ProjectStore, attempts = 4, mixedJobs = false, noteCount = 150) {
  const { p, items } = fixture(store, 5, true, undefined, false, false, i => randomBytes(i >= noteCount - 8 ? 5000 : 1000).toString("hex"), noteCount);
  const m = answerGroupMaterials(p, items), requested = p.sources.filter(s => s.kind === "note").slice(-8).map(s => s.id);
  let w = planAnswerGroup(m), job = store.beginJob(p.id, p.revision).job; store.claimJob(job.id, Date.now() + 60000);
  const contexts: string[][] = [];
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const context = answerGroupContext(m, w); contexts.push(context.manifest.includedIDs);
    w.attempts = attempt;
    acceptAnswerGroup(m, w, undefined, { answerGroupEvidence: { recordIDs: requested.filter(id => !context.manifest.includedIDs.includes(id)) } }, job);
    const plan = planAnswerGroupEvidencePages(m, w, undefined, 1);
    assert.ok(plan); w.evidencePages = [...w.evidencePages ?? [], plan];
    if (attempt === 1 && mixedJobs) {
      store.checkpointAnswerGroup(job.id, w, answerGroupContext(m, w).manifest); store.failJob(job.id, "failed", "Original size block");
      w = structuredClone(store.getJob(job.id).answerGroupWork!);
      job = store.beginJob(p.id, p.revision).job; store.claimJob(job.id, Date.now() + 60000);
    }
  }
  if (attempts >= 3) assert.deepEqual(contexts.at(-1), contexts.at(-2), "Reproduce the identical-body v1 lookup loop");
  store.checkpointAnswerGroup(job.id, w, answerGroupContext(m, w).manifest);
  store.failJob(job.id, "failed", "Shared answer step used its four-request limit.");
  for (const item of items) { item.status = "needs-attention"; item.jobID = job.id; store.saveSubmission(item); }
  const workflow = store.workflow(p.id); workflow.enabled = true; workflow.paused = true; workflow.phase = "needs-decision";
  workflow.inputBatchPolicy = { format: 1 }; workflow.reviewPolicy = { format: 1 };
  workflow.current = { kind: "input", key: "0".repeat(64), jobIDs: [job.id], completed: true }; store.saveWorkflow(p.id, workflow);
  return { p, items, m, w, job: store.getJob(job.id), requested };
}

test("39 to 40 prepares missing verification originals without calls, refunds or verdicts; retained blocker and exact packets survive portable reopen", () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "verification-upgrade-")), path = join(directory, "state.sqlite");
  let store = new ProjectStore(path);
  try {
    const { p, items } = fixture(store, 2, true, undefined, true), m = answerGroupMaterials(p, items), w = planAnswerGroup(m);
    const target = p.requirements[0]!, job = store.beginJob(p.id, p.revision).job; store.claimJob(job.id, Date.now() + 60000);
    const proposed = answerGroupDraftSchema.parse(output(items));
    proposed.analysis.specificationUpdates!.changes.push({ type: "revise", requirementID: target.id,
      sourceIDs: [items[0]!.appliedSourceID!], statement: target.statement, rationale: "Retain the original waiting rule",
      acceptance: target.acceptance, reason: "Preserve the existing exact choice" });
    let draft: AnswerGroupDraft | undefined;
    while (answerGroupProgress(w).phase === "read") {
      const hasTarget = answerGroupContext(m, w, draft).manifest.includedIDs.includes(target.id);
      if (hasTarget) {
        const detailed = answerGroupContext(m, w, draft).manifest.includedIDs, missing = target.sourceIDs.filter(id => !detailed.includes(id));
        if (missing.length) { w.attempts++; acceptAnswerGroup(m, w, draft, { answerGroupEvidence: { recordIDs: missing } }, job); }
      }
      w.attempts++; draft = acceptAnswerGroup(m, w, draft, hasTarget ? { answerGroupDraft: proposed }
        : draft ? { answerGroupKeep: true } : { answerGroupDraft: output(items) }, job).draft;
    }
    while (answerGroupContext(m, w, draft).manifest.includedIDs.includes(target.id)) {
      w.attempts = 1; acceptAnswerGroup(m, w, draft, { answerGroupCheck: { valid: true, reason: "This original page agrees" } }, job);
    }
    const context = answerGroupContext(m, w, draft); w.attempts = 1;
    acceptAnswerGroup(m, w, draft, { answerGroupBlocked: { reason: "The original affected rule is unavailable; provide it before checking" } }, job);
    store.checkpointAnswerGroup(job.id, w, context.manifest); store.failJob(job.id, "failed", "Original evidence unavailable");
    for (const s of items) { s.status = "needs-attention"; s.jobID = job.id; store.saveSubmission(s); }
    const oldJob = store.getJob(job.id), oldDraft = replayAnswerGroup(m, oldJob.answerGroupWork!).draft;
    store.close(); let db = new Database(path); db.exec("DELETE FROM migration_history WHERE version >= 40; PRAGMA user_version=39"); db.close();
    for (let i = 0; i < 2; i++) { store = new ProjectStore(path); assert.deepEqual(store.getJob(job.id), oldJob); store.close(); }
    store = new ProjectStore(path);
    assert.ok(answerGroupVerificationPreview(p, oldJob));
    const state = store.workflow(p.id);
    assert.throws(() => store.recoverAnswerGroupSources(p.id, p.revision - 1, state.settingsVersion, job.id, "verification"));
    assert.throws(() => store.recoverAnswerGroupSources(p.id, p.revision, state.settingsVersion + 1, job.id, "verification"), /settings changed/);
    const saveSubmission = store.saveSubmission.bind(store), submissionsBefore = store.submissions(p.id);
    store.saveSubmission = () => { throw new Error("Simulated interrupted preparation write"); };
    assert.throws(() => store.recoverAnswerGroupSources(p.id, p.revision, state.settingsVersion, job.id, "verification"), /Simulated interrupted/);
    store.saveSubmission = saveSubmission;
    assert.deepEqual(store.getJob(job.id), oldJob); assert.deepEqual(store.submissions(p.id), submissionsBefore);
    assert.deepEqual(store.workflow(p.id), state);
    store.recoverAnswerGroupSources(p.id, p.revision, state.settingsVersion, job.id, "verification");
    const preparedJob = store.getJob(job.id), prepared = preparedJob.answerGroupWork!;
    assert.deepEqual(prepared.receipts, oldJob.answerGroupWork!.receipts); assert.equal(prepared.attempts, 1);
    assert.equal(answerGroupRequestLimit(prepared), answerGroupRequestLimit(w));
    assert.deepEqual(replayAnswerGroup(m, prepared).draft, oldDraft); assert.equal(replayAnswerGroup(m, prepared).blocked, undefined);
    assert.equal(answerGroupVerificationPreview(p, preparedJob), undefined);
    assert.throws(() => authorizeAnswerGroupVerification(m, prepared, preparedJob), /no eligible/);
    const files = renderWorkspace(p, undefined, continuationState(p, store.jobs(p.id), store.submissions(p.id), rev => store.get(p.id, rev)));
    assert.equal(JSON.parse(files["state.json"]!).formatVersion, 16);
    assert.deepEqual(decodePortable(files, p.model).continuation.jobs.find(j => j.id === job.id)!.answerGroupWork, prepared);
    assert.throws(() => decodePortable({ ...files, "state.json": JSON.stringify({ ...JSON.parse(files["state.json"]!), formatVersion: 15 }) }, p.model), /format 16/);
    const originalIDs = prepared.verificationRecovery!.records.map(r => r.id);
    assert.ok(originalIDs.includes(target.id)); for (const id of target.sourceIDs) assert.ok(originalIDs.includes(id));
    const scopedReevaluation = structuredClone(prepared), reevaluationContext = boundAnswerGroupEvidence(m, scopedReevaluation, oldDraft);
    assert.equal(scopedReevaluation.evidencePages!.at(-1)!.format, 7);
    assert.ok(originalIDs.every(id => reevaluationContext.manifest.includedIDs.includes(id)), "The old blocker must first be re-evaluated with its complete authenticated original cohort, even under scoped verification");
    assert.doesNotThrow(() => replayAnswerGroup(m, scopedReevaluation));
    const allChecks = structuredClone(prepared);
    while (answerGroupProgress(allChecks).phase === "check") {
      const page = boundAnswerGroupEvidence(m, allChecks, oldDraft, 6);
      assert.ok(originalIDs.every(id => page.manifest.includedIDs.includes(id)), "Every check packet must carry every affected original");
      allChecks.attempts++;
      acceptAnswerGroup(m, allChecks, oldDraft, { answerGroupCheck: { valid: true, reason: "Exact local page agrees" } }, job);
    }
    assert.equal(answerGroupProgress(allChecks).phase, "complete"); assert.doesNotThrow(() => replayAnswerGroup(m, allChecks));
    const recheck = structuredClone(prepared);
    const packet = answerGroupContext(m, recheck, oldDraft);
    assert.ok(originalIDs.every(id => packet.manifest.includedIDs.includes(id))); assert.ok(packet.manifest.characters <= 96000);
    assert.match(discoveryPrompt(p, packet), /PAGE-LOCAL/);
    const missing = answerGroupLookupInventory(packet).requestableIDs[0]!;
    assert.ok(missing);
    for (const withRecordIDs of [[missing], [target.id, target.id]]) {
      const invalid = structuredClone(prepared); invalid.attempts++;
      assert.throws(() => acceptAnswerGroup(m, invalid, oldDraft, { answerGroupEvidence: { recordIDs: [missing], withRecordIDs } }, job), /counterparts require/);
      assert.deepEqual(invalid.receipts, prepared.receipts);
    }
    recheck.attempts++;
    acceptAnswerGroup(m, recheck, oldDraft, { answerGroupEvidence: { recordIDs: [missing], withRecordIDs: [target.id] } }, job);
    const joint = boundAnswerGroupEvidence(m, recheck, oldDraft, 6);
    assert.ok(joint.manifest.includedIDs.includes(missing)); assert.ok(joint.manifest.includedIDs.includes(target.id));
    assert.ok(originalIDs.every(id => joint.manifest.includedIDs.includes(id)));
    assert.doesNotThrow(() => replayAnswerGroup(m, recheck));
    recheck.attempts++;
    acceptAnswerGroup(m, recheck, oldDraft, { answerGroupCheck: { valid: false, reason: "Actual scenario conflict still rejects the draft" } }, job);
    assert.equal(answerGroupProgress(recheck).phase, "repair"); assert.deepEqual(store.get(p.id), p);
    const tampered = structuredClone(prepared); tampered.verificationRecovery!.records[0]!.key = "0".repeat(64);
    assert.throws(() => replayAnswerGroup(m, tampered), /exact genuinely missing/);
    store.close(); store = new ProjectStore(path); assert.deepEqual(store.getJob(job.id), preparedJob);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("40 to 41 retains a paid v4 joint lookup and earlier recovery; v5 releases temporary pins only after its atomic joint page passes", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "joint-first-upgrade-")), path = join(directory, "state.sqlite");
  let store = new ProjectStore(path);
  try {
    const f = legacyPageLoop(store), w = authorizeAnswerGroupPageRecovery(f.m, f.w, f.job, randomUUID());
    w.evidencePages!.at(-1)!.format = 3;
    const grantParent = { ...f.job, answerGroupWork: structuredClone(w) };
    const grantDB = new Database(path); grantDB.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(grantParent), grantParent.id); grantDB.close();
    const first = answerGroupContext(f.m, w), originalID = first.manifest.includedIDs.find(id => f.p.sources.some(s => s.id === id && s.kind === "note"))!;
    const proposed = output(f.items); proposed.analysis.requirements[0]!.sourceIDs.push(originalID);
    let draft: AnswerGroupDraft | undefined;
    const boundLegacy = () => {
      const plan = planAnswerGroupEvidencePages(f.m, w, draft, 3);
      if (plan) w.evidencePages = [...w.evidencePages ?? [], plan];
      return answerGroupContext(f.m, w, draft);
    };
    while (answerGroupProgress(w).phase === "read") {
      boundLegacy(); w.attempts++;
      draft = acceptAnswerGroup(f.m, w, draft, draft ? { answerGroupKeep: true } : { answerGroupDraft: proposed }, f.job).draft;
    }
    let context = boundLegacy();
    while (context.manifest.includedIDs.includes(originalID)) {
      w.attempts++; acceptAnswerGroup(f.m, w, draft, { answerGroupCheck: { valid: true, reason: "Original supplied page agrees" } }, f.job);
      context = boundLegacy();
    }
    w.attempts++; acceptAnswerGroup(f.m, w, draft, { answerGroupBlocked: { reason: "The referenced original rule is missing" } }, f.job);
    const blocked = store.beginJob(f.p.id, f.p.revision).job; store.claimJob(blocked.id, Date.now() + 60000);
    store.checkpointAnswerGroup(blocked.id, w, context.manifest); store.failJob(blocked.id, "failed", "Original rule unavailable before verification");
    const job = store.getJob(blocked.id);
    const prepared = authorizeAnswerGroupVerification(f.m, w, job);
    prepared.evidencePages!.at(-1)!.format = 4; // Freeze the shipped pre-joint-lookup protocol.
    assert.deepEqual(prepared.pageRecovery, w.pageRecovery); assert.deepEqual(prepared.receipts, w.receipts);
    assert.equal(prepared.attempts, w.attempts); assert.doesNotThrow(() => replayAnswerGroup(f.m, prepared));
    assert.ok(answerGroupContext(f.m, prepared, draft).manifest.includedIDs.includes(originalID));
    const missing = f.requested.filter(id => !answerGroupContext(f.m, prepared, draft).manifest.includedIDs.includes(id));
    assert.ok(missing.length);
    const tooLarge = structuredClone(prepared); tooLarge.attempts++;
    const loadedNotes = answerGroupContext(f.m, prepared, draft).manifest.includedIDs.filter(id => id !== originalID
      && f.p.sources.some(s => s.id === id && s.kind === "note"));
    acceptAnswerGroup(f.m, tooLarge, draft, { answerGroupEvidence: { recordIDs: missing, withRecordIDs: [originalID, ...loadedNotes].slice(0, 8) } }, f.job);
    assert.throws(() => boundAnswerGroupEvidence(f.m, tooLarge, draft), error => {
      assert.ok(error instanceof ContextBudgetError); assert.match(error.message, /complete input \+ \d+ draft reserve \+ 128 page-metadata reserve/);
      assert.ok(!error.message.includes("mandatory human constraints still exceed")); return true;
    }, "An indispensable unfit joint set must not be separated or approved");
    const parent = { ...job, answerGroupWork: structuredClone(prepared), context: answerGroupContext(f.m, prepared, draft).manifest };
    let db = new Database(path); db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(parent), parent.id); db.close();
    const continued = store.beginJob(f.p.id, f.p.revision).job; store.claimJob(continued.id, Date.now() + 60000);
    const selected = missing;
    prepared.attempts++;
    acceptAnswerGroup(f.m, prepared, draft, { answerGroupEvidence: { recordIDs: selected, withRecordIDs: [originalID] } }, continued);
    let overflow: ContextBudgetError | undefined;
    assert.throws(() => planAnswerGroupEvidencePages(f.m, prepared, draft, 4), error => {
      assert.ok(error instanceof ContextBudgetError); overflow = error; return true;
    }, "V4 wrongly pins the fitting joint set beside an unfit unrelated background unit");
    store.checkpointAnswerGroup(continued.id, prepared, overflow!.manifest); store.failJob(continued.id, "failed", overflow!.message);
    const savedJob = store.getJob(continued.id);
    for (const s of f.items) { s.status = "needs-attention"; s.jobID = continued.id; store.saveSubmission(s); }
    store.close(); db = new Database(path); db.exec("DELETE FROM migration_history WHERE version >= 41; PRAGMA user_version=40"); db.close();
    for (let i = 0; i < 2; i++) { store = new ProjectStore(path); assert.deepEqual(store.getJob(savedJob.id), savedJob); store.close(); }
    store = new ProjectStore(path);
    assert.doesNotThrow(() => replayAnswerGroup(f.m, store.getJob(savedJob.id).answerGroupWork!));
    const paid = structuredClone(prepared.receipts), attempts = prepared.attempts;
    const v5 = planAnswerGroupEvidencePages(f.m, prepared, draft, 5); assert.ok(v5);
    prepared.evidencePages = [...prepared.evidencePages ?? [], v5];
    const paged = answerGroupContext(f.m, prepared, draft);
    assert.equal(prepared.evidencePages!.at(-1)!.format, 5);
    assert.deepEqual(prepared.receipts, paid); assert.equal(prepared.attempts, attempts);
    const files = renderWorkspace(f.p, undefined, continuationState(f.p, store.jobs(f.p.id).map(j => j.id === continued.id ? { ...j, answerGroupWork: prepared } : j), store.submissions(f.p.id), rev => store.get(f.p.id, rev)));
    assert.equal(JSON.parse(files["state.json"]!).formatVersion, 15);
    assert.deepEqual(decodePortable(files, f.p.model).continuation.jobs.find(j => j.id === continued.id)!.answerGroupWork, prepared);
    const scheduled = paged.answerGroupPagingAdvice!.scheduledIDs[0]!; assert.ok(scheduled, "Reproduce an actual scheduled cross-page original");
    assert.ok(answerGroupLookupInventory(paged).requestableIDs.includes(scheduled));
    const joint = paged;
    for (const id of [...selected, originalID]) assert.ok(joint.manifest.includedIDs.includes(id));
    assert.ok(joint.manifest.characters <= 96000); assert.doesNotThrow(() => replayAnswerGroup(f.m, prepared));
    const rejected = structuredClone(prepared); rejected.attempts++;
    acceptAnswerGroup(f.m, rejected, draft, { answerGroupCheck: { valid: false, reason: "The complete joint evidence conflicts with the frozen scenario" } }, f.job);
    assert.equal(answerGroupProgress(rejected).phase, "repair");
    assert.doesNotThrow(() => replayAnswerGroup(f.m, rejected));
    const beforeStep = answerGroupProgress(prepared).completed;
    prepared.attempts++;
    acceptAnswerGroup(f.m, prepared, draft, { answerGroupCheck: { valid: true, reason: "The complete indispensable joint comparison agrees" } }, f.job);
    assert.equal(answerGroupProgress(prepared).completed, beforeStep, "Joint approval cannot skip the remaining background pages");
    const background = boundAnswerGroupEvidence(f.m, prepared, draft, 5);
    assert.ok(background.manifest.characters <= 96000);
    assert.ok(selected.some(id => !background.manifest.includedIDs.includes(id)), "Temporary comparison pins release only after their joint page passed");
    assert.ok(background.manifest.includedIDs.includes(originalID), "Frozen-draft originals remain mandatory on every page");
    assert.doesNotThrow(() => replayAnswerGroup(f.m, prepared));
    assert.ok(canPageAnswerGroup(f.p, f.items, savedJob));
    let calls = 0;
    const service = new DiscoveryService(store, { async analyze(_p, { context }) {
      calls++; assert.equal(context.manifest.answerGroupStage!.phase, "check");
      for (const id of [...selected, originalID]) assert.ok(context.manifest.includedIDs.includes(id));
      assert.ok(context.manifest.characters <= 96000);
      return { answerGroupCheck: { valid: true, reason: "This complete joint comparison agrees" } };
    } }, { stagedLimits: { requests: 1, durationMs: 60000 } });
    const resumed = await service.analyze(f.p.id, f.p.revision, { answerGroup: true, submissionIDs: f.items.map(s => s.id) });
    assert.equal(resumed.status, "interrupted", resumed.diagnostic); assert.equal(calls, 1);
    assert.deepEqual(resumed.answerGroupWork!.receipts.slice(0, paid.length), paid);
    assert.equal(resumed.answerGroupWork!.receipts[paid.length]!.attempt, attempts + 1);
    assert.equal(answerGroupProgress(resumed.answerGroupWork!).completed, beforeStep);
    assert.deepEqual(store.get(f.p.id), f.p);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("41 to 42 retains paid v5 packets across reopen and rollback; compact v6 changes only lossless decoding explanations", () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "compact-wire-upgrade-")), path = join(directory, "state.sqlite");
  let store = new ProjectStore(path);
  try {
    const { p, items } = fixture(store, 2, true, undefined, false, false,
      i => randomBytes(i >= 32 ? 5000 : 1000).toString("hex"), 40);
    const m = answerGroupMaterials(p, items), w = planAnswerGroup(m), job = store.beginJob(p.id, p.revision).job;
    store.claimJob(job.id, Date.now() + 60000); let draft: AnswerGroupDraft | undefined;
    while (answerGroupProgress(w).phase === "read") {
      w.attempts++; draft = acceptAnswerGroup(m, w, draft, draft ? { answerGroupKeep: true } : { answerGroupDraft: output(items) }, job).draft;
    }
    w.attempts++;
    acceptAnswerGroup(m, w, draft, { answerGroupEvidence: { recordIDs: p.sources.filter(s => s.kind === "note").slice(-8).map(s => s.id) } }, job);
    const legacy = planAnswerGroupEvidencePages(m, w, draft, 5); assert.ok(legacy); w.evidencePages = [legacy];
    const oldContext = answerGroupContext(m, w, draft);
    store.checkpointAnswerGroup(job.id, w, oldContext.manifest); store.failJob(job.id, "failed", "Retained original packet");
    const original = store.getJob(job.id); store.close();
    let db = new Database(path); db.exec("DELETE FROM migration_history WHERE version >= 42; PRAGMA user_version=41");
    const future = structuredClone(original); (future.answerGroupWork!.evidencePages![0] as { format: number }).format = 14;
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(future), job.id); db.close();
    assert.throws(() => new ProjectStore(path));
    db = new Database(path); assert.equal(db.pragma("user_version", { simple: true }), 41);
    assert.deepEqual(JSON.parse((db.prepare("SELECT payload FROM jobs WHERE id=?").get(job.id) as { payload: string }).payload), future);
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(original), job.id); db.close();
    for (let i = 0; i < 2; i++) { store = new ProjectStore(path); assert.deepEqual(store.getJob(job.id), original); store.close(); }
    store = new ProjectStore(path);
    assert.doesNotThrow(() => replayAnswerGroup(m, store.getJob(job.id).answerGroupWork!));
    const compact = structuredClone(w); compact.evidencePages![0]!.format = 6;
    const current = answerGroupContext(m, compact, draft);
    const payload = (data: unknown) => {
      const result = structuredClone(data) as Record<string, { explanation?: string }>;
      for (const field of ["sharedText", "identifierTable", "recordTables"]) if (result[field]) delete result[field]!.explanation;
      const expand = (value: unknown): unknown => {
        if (Array.isArray(value)) return value.map(expand);
        if (!value || typeof value !== "object") return value;
        const object = value as Record<string, unknown>;
        if (Object.keys(object).length === 1 && object.recordTable) {
          const table = object.recordTable as { columns: string[]; rows: unknown[][]; absent?: number[][] };
          return table.rows.map((row, r) => Object.fromEntries(table.columns.flatMap((key, c) =>
            table.absent?.some(([ar, ac]) => ar === r && ac === c) ? [] : [[key, expand(row[c])]])));
        }
        return Object.fromEntries(Object.entries(object).map(([key, item]) => [key, expand(item)]));
      };
      const expanded = expand(result) as Record<string, unknown>; delete expanded.recordTables;
      return expanded;
    };
    assert.deepEqual(payload(current.data), payload(oldContext.data), "Every evidence cell, exact string, ID, order and missing/null marker is unchanged");
    assert.deepEqual(current.manifest.includedIDs, oldContext.manifest.includedIDs);
    assert.ok(current.manifest.characters < oldContext.manifest.characters);
    assert.equal(compact.attempts, w.attempts); assert.deepEqual(compact.receipts, w.receipts);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("42 to 43 scopes exact original units without dropping draft targets, splitting support or bypassing joint conflicts", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "scoped-units-upgrade-")), path = join(directory, "state.sqlite");
  let store = new ProjectStore(path);
  try {
    let p = store.create("Exact original units", "Keep every original human choice", { providerID: "openai", modelID: "fixture" });
    const seed = store.beginJob(p.id, p.revision).job; store.claimJob(seed.id, Date.now() + 60000);
    store.finishJob(seed.id, { ...empty(), questions: Array.from({ length: 4 }, (_, i) => ({ epicID: "project",
      text: `Original question ${i}: ${randomBytes(5850).toString("hex")}`, whyItMatters: "Retain its exact original decision",
      options: [{ label: "Keep", consequence: "Retain" }, { label: "Change", consequence: "Review" }] })) });
    p = store.get(p.id);
    const old = p.questions.map(q => store.enqueue(p.id, { id: randomUUID(), auto: false, research: false,
      input: { type: "answer", questionID: q.id, questionText: q.text, sourceID: null,
        answer: { kind: "answer", text: randomBytes(5850).toString("hex") } } }));
    store.applyQueued(p.id, old.map(s => s.id)); p = store.get(p.id);
    const sources = old.map(s => store.submissions(p.id).find(t => t.id === s.id)!.appliedSourceID!);
    for (const s of store.submissions(p.id)) { s.status = "completed"; store.saveSubmission(s); }
    const rules = store.beginJob(p.id, p.revision).job; store.claimJob(rules.id, Date.now() + 60000);
    store.finishJob(rules.id, { ...empty(), requirements: sources.map((id, i) => ({ epicID: "project", statement: `Retain original rule ${i}`,
      rationale: "Exact original decision", acceptance: [`Original scenario ${i} remains supported`], sourceIDs: [id] })) });
    p = store.get(p.id);
    for (const target of p.requirements) p = store.review(p.id, p.revision, target.id, "accepted", "");
    p = store.review(p.id, p.revision, p.requirements[0]!.id, "accepted", "");
    const targets = p.requirements.slice(0, 3), background = p.requirements[3]!;
    const questions = store.beginJob(p.id, p.revision).job; store.claimJob(questions.id, Date.now() + 60000);
    store.finishJob(questions.id, { ...empty(), questions: ["Keep the three existing rules?", "Keep the route available?"].map(text => ({ epicID: "project", text,
      whyItMatters: "Concrete choice", options: [{ label: "Keep", consequence: "Retain" }, { label: "Change", consequence: "Review" }] })) });
    p = store.get(p.id);
    const queued = p.questions.filter(q => q.status === "pending").map(q => store.enqueue(p.id, { id: randomUUID(), auto: false, research: false,
      input: { type: "answer", questionID: q.id, questionText: q.text, sourceID: null, answer: { kind: "answer", text: "Keep the existing rules and route exactly." } } }));
    store.applyQueued(p.id, queued.map(s => s.id)); p = store.get(p.id);
    const items = queued.map(s => store.submissions(p.id).find(t => t.id === s.id)!), m = answerGroupMaterials(p, items), w = planAnswerGroup(m);
    const readProbe = structuredClone(w), scopedRead = boundAnswerGroupEvidence(m, readProbe, undefined, 8);
    assert.equal(scopedRead.answerGroupPagingAdvice!.format, 8);
    for (const rule of p.requirements.filter(r => scopedRead.manifest.includedIDs.includes(r.id))) for (const id of rule.sourceIDs) {
      assert.ok(scopedRead.manifest.includedIDs.includes(id));
      const source = p.sources.find(s => s.id === id)!;
      if (source.questionID) assert.ok(scopedRead.manifest.includedIDs.includes(source.questionID));
    }
    const job = store.beginJob(p.id, p.revision).job; store.claimJob(job.id, Date.now() + 60000);
    let draft: AnswerGroupDraft | undefined;
    const changed = new Set<string>();
    while (answerGroupProgress(w).phase === "read") {
      let context = boundAnswerGroupEvidence(m, w, draft, 6);
      const next = structuredClone(draft ?? answerGroupDraftSchema.parse(output(items)));
      for (const target of targets) if (!changed.has(target.id) && context.manifest.includedIDs.includes(target.id)) {
        const missing = target.sourceIDs.filter(id => !context.manifest.includedIDs.includes(id));
        if (missing.length) { w.attempts++; acceptAnswerGroup(m, w, draft, { answerGroupEvidence: { recordIDs: missing } }, job); context = answerGroupContext(m, w, draft); }
        assert.ok(target.sourceIDs.every(id => context.manifest.includedIDs.includes(id)));
        next.analysis.specificationUpdates!.changes.push({ type: "revise", requirementID: target.id,
          statement: target.statement, rationale: target.rationale, acceptance: target.acceptance,
          sourceIDs: [items[0]!.appliedSourceID!], reason: "Preserve this explicit existing rule" }); changed.add(target.id);
      }
      w.attempts++; draft = acceptAnswerGroup(m, w, draft, { answerGroupDraft: next }, job).draft;
    }
    assert.equal(changed.size, 3);
    let overflow: ContextBudgetError | undefined;
    for (let i = 0; i < 50 && !overflow; i++) {
      try { boundAnswerGroupEvidence(m, w, draft, 6); }
      catch (error) { assert.ok(error instanceof ContextBudgetError); overflow = error; break; }
      w.attempts++; acceptAnswerGroup(m, w, draft, { answerGroupCheck: { valid: true, reason: "Original local evidence agrees" } }, job);
      assert.notEqual(answerGroupProgress(w).phase, "complete", "Fixture must reproduce an actually unfit v6 unit");
    }
    assert.ok(overflow); assert.equal(w.attempts, 0);
    store.checkpointAnswerGroup(job.id, w, overflow.manifest); store.failJob(job.id, "failed", overflow.message);
    for (const s of items) { s.status = "needs-attention"; s.jobID = job.id; store.saveSubmission(s); }
    const original = store.getJob(job.id), paid = structuredClone(original.answerGroupWork!.receipts), frozen = replayAnswerGroup(m, original.answerGroupWork!).draft;
    const step = answerGroupProgress(w).completed;
    store.close(); let db = new Database(path); db.exec("DELETE FROM migration_history WHERE version >= 43; PRAGMA user_version=42"); db.close();
    for (let i = 0; i < 2; i++) { store = new ProjectStore(path); assert.deepEqual(store.getJob(job.id), original); store.close(); }
    store = new ProjectStore(path); assert.ok(canPageAnswerGroup(p, items, original));
    const scoped = structuredClone(original.answerGroupWork!), first = boundAnswerGroupEvidence(m, scoped, frozen);
    assert.equal(scoped.evidencePages!.at(-1)!.format, 7); assert.ok(answerGroupProgress(scoped).evidencePage!.total >= 2);
    assert.equal(scoped.attempts, 0); assert.deepEqual(scoped.receipts, paid);
    assert.match(discoveryPrompt(p, first), /PAGE-LOCAL ORIGINAL-UNIT/);
    const loadedHistories = sources.filter(id => first.manifest.includedIDs.includes(id));
    const missingHistories = [...sources.filter(id => !first.manifest.includedIDs.includes(id)),
      ...(!first.manifest.includedIDs.includes(background.id) ? [background.id] : [])];
    assert.ok(loadedHistories.length > 0 && missingHistories.length > 0);
    const indispensable = structuredClone(scoped); indispensable.attempts++;
    acceptAnswerGroup(m, indispensable, frozen, { answerGroupEvidence: { recordIDs: missingHistories, withRecordIDs: loadedHistories } }, job);
    assert.throws(() => boundAnswerGroupEvidence(m, indispensable, frozen), ContextBudgetError,
      "A declared indispensable four-history comparison must still block, not be silently split into locally passing units");
    assert.equal(indispensable.attempts, 1); assert.equal(indispensable.receipts.length, paid.length + 1);
    const observed = new Set<string>(); let pages = 0;
    const closure = (ids: string[]) => {
      const all = new Map([...p.sources, ...p.questions, ...p.requirements, ...p.research].map(r => [r.id, r]));
      const result = new Set(ids);
      for (const id of result) { const r = all.get(id)!;
        if ("sourceIDs" in r) for (const sourceID of r.sourceIDs) result.add(sourceID);
        if ("questionID" in r && r.questionID) result.add(r.questionID);
        if ("sourceID" in r && r.sourceID) result.add(r.sourceID);
      }
      return result;
    };
    while (answerGroupProgress(scoped).completed === step) {
      const context = boundAnswerGroupEvidence(m, scoped, frozen); pages++;
      assert.ok(context.manifest.characters <= 96000);
      const carried = (context.data as { draft: { analysis: { specificationUpdates: { changes: { statement?: string }[] } }; answers: unknown[] } }).draft;
      assert.equal(carried.answers.length, items.length);
      assert.deepEqual(carried.analysis.specificationUpdates.changes.filter(c => c.statement).map(c => c.statement), targets.map(t => t.statement), "Every unit sees all frozen draft actions, not only a convenient subset");
      for (const id of context.manifest.includedIDs) observed.add(id);
      for (const target of p.requirements.filter(t => context.manifest.includedIDs.includes(t.id)))
        for (const id of closure([target.id])) assert.ok(context.manifest.includedIDs.includes(id), "A detailed rule never loses its original source/question/answer closure");
      for (const id of m.pins) assert.ok(context.manifest.includedIDs.includes(id));
      scoped.attempts++; acceptAnswerGroup(m, scoped, frozen, { answerGroupCheck: { valid: true, reason: "Only this exact unit and its support agree with the full draft" } }, job);
    }
    assert.ok(pages >= 2);
    for (const id of [...w.batches[step % w.batches.length]!, ...closure(targets.map(t => t.id))]) assert.ok(observed.has(id), "Every original batch record and every draft target/support is actually checked, not only inventoried");
    assert.deepEqual(replayAnswerGroup(m, scoped).draft, frozen);
    const rejected = structuredClone(original.answerGroupWork!); const rejectionContext = boundAnswerGroupEvidence(m, rejected, frozen);
    assert.ok(rejectionContext.manifest.characters <= 96000); rejected.attempts++;
    acceptAnswerGroup(m, rejected, frozen, { answerGroupCheck: { valid: false, reason: "The full frozen draft conflicts with this supplied original unit" } }, job);
    assert.equal(answerGroupProgress(rejected).phase, "repair");
    assert.deepEqual(store.get(p.id), p);
    const files = renderWorkspace(p, undefined, continuationState(p, store.jobs(p.id).map(j => j.id === job.id ? { ...j, answerGroupWork: scoped } : j), store.submissions(p.id), rev => store.get(p.id, rev)));
    assert.equal(JSON.parse(files["state.json"]!).formatVersion, 17);
    assert.deepEqual(decodePortable(files, p.model).continuation.jobs.find(j => j.id === job.id)!.answerGroupWork, scoped);
    assert.throws(() => decodePortable({ ...files, "state.json": JSON.stringify({ ...JSON.parse(files["state.json"]!), formatVersion: 16 }) }, p.model), /format 17/);
    let calls = 0;
    const service = new DiscoveryService(store, { async analyze(_p, { context }) {
      calls++; assert.equal(context.answerGroupPagingAdvice!.format, 7); assert.ok(context.manifest.characters <= 96000);
      return { answerGroupCheck: { valid: true, reason: "Exact supplied unit agrees; other units still require checking" } };
    } }, { stagedLimits: { requests: 1, durationMs: 60000 } });
    const resumed = await service.analyze(p.id, p.revision, { answerGroup: true, submissionIDs: items.map(s => s.id) });
    assert.equal(resumed.status, "interrupted", resumed.diagnostic); assert.equal(calls, 1);
    assert.deepEqual(resumed.answerGroupWork!.receipts.slice(0, paid.length), paid);
    assert.equal(resumed.answerGroupWork!.receipts[paid.length]!.attempt, 1);
    assert.equal(answerGroupProgress(resumed.answerGroupWork!).completed, step, "One local verdict cannot finish an original step with remaining units");
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("page capacity counts paid completions plus remaining packets, not superseded unexecuted layouts, and retains hard limits", () => {
  assert.deepEqual({ step: answerGroupLimits.pagesPerStep, completed: answerGroupLimits.completedPages,
    layouts: answerGroupLimits.pagePlans, replies: answerGroupLimits.receipts }, { step: 64, completed: 256, layouts: 128, replies: 1024 });
  const metadata: AnswerGroupProgressInput = { batches: { length: 17 }, receipts: [
    { step: 0, response: { answerGroupDraft: true } }, { step: 0, response: { answerGroupKeep: true } },
  ], evidencePages: Array.from({ length: 16 }, (_, i) => ({ fromReceipt: 0, step: 0, phase: "read", pages: { length: 3 } })) };
  assert.equal(answerGroupPageCounts(metadata).historicalPlannedExtras, 32);
  assert.equal(answerGroupPageCounts(metadata).completedReplies, 2);
  assert.doesNotThrow(() => assertAnswerGroupPageCapacity(metadata, 3));
  const stepBound: AnswerGroupProgressInput = { batches: { length: 17 }, receipts: Array.from({ length: 64 }, () => ({ step: 0, response: { answerGroupKeep: true } })),
    evidencePages: [0, 16, 32, 48].map(fromReceipt => ({ fromReceipt, step: 0, phase: "read", pages: { length: 32 } })) };
  // Receipt counting cannot refund successful work when another layout replaces it.
  assert.throws(() => assertAnswerGroupPageCapacity(stepBound), AnswerGroupCapacityError);
  const totalBound: AnswerGroupProgressInput = { batches: { length: 32 }, receipts: Array.from({ length: 256 }, (_, step) => ({ step: step % 64, response: { answerGroupKeep: true } })) };
  assert.throws(() => assertAnswerGroupPageCapacity(totalBound), /completed pages limit/);
  const receiptBound: AnswerGroupProgressInput = { batches: { length: 1 }, receipts: Array.from({ length: 1024 }, () => ({ step: 0, response: { answerGroupEvidence: true } })) };
  assert.throws(() => assertAnswerGroupPageCapacity(receiptBound), /saved replies limit/);
  const byteBound: AnswerGroupProgressInput = { batches: { length: 1 }, receipts: [{ step: 0, response: { answerGroupDraft: "x".repeat(answerGroupLimits.storedBytes) } }] };
  assert.throws(() => assertAnswerGroupPageCapacity(byteBound), /saved work bytes limit/);
});

test("38 to 39 resumes a size-labelled legacy page-capacity stop without replaying paid pages or exporting false original progress", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "shared-capacity-upgrade-")), path = join(directory, "state.sqlite");
  let store = new ProjectStore(path);
  try {
    const f = legacyPageLoop(store, 4, false, 220), granted = authorizeAnswerGroupPageRecovery(f.m, f.w, f.job, randomUUID());
    // Freeze the shipped v2 representation of this equivalent requested-first layout.
    granted.evidencePages!.at(-1)!.format = 2;
    const parent = { ...f.job, answerGroupWork: granted };
    let db = new Database(path); db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(parent), parent.id); db.close();
    const job = store.beginJob(f.p.id, f.p.revision).job; store.claimJob(job.id, Date.now() + 60000);
    const work = structuredClone(store.getJob(parent.id).answerGroupWork!);
    const wanted = f.requested, attempted = new Set(["read:0"]); let draft: AnswerGroupDraft | undefined, overflow: ContextBudgetError | undefined;
    for (let i = 0; i < 180 && !overflow; i++) {
      const progress = answerGroupProgress(work); assert.notEqual(progress.phase, "complete", "Fixture must reach the legacy global capacity first");
      const context = answerGroupContext(f.m, work, draft), key = `${progress.phase}:${progress.completed}`;
      const missing = wanted.filter(id => answerGroupLookupInventory(context).requestableIDs.includes(id));
      work.attempts++;
      const response = !attempted.has(key) && missing.length ? { answerGroupEvidence: { recordIDs: missing } }
        : progress.phase === "check" ? { answerGroupCheck: { valid: true, reason: "Exact fixture evidence agrees" } }
          : draft ? { answerGroupKeep: true as const } : { answerGroupDraft: output(f.items) };
      if ("answerGroupEvidence" in response) attempted.add(key);
      draft = acceptAnswerGroup(f.m, work, draft, response, job).draft;
      try {
        if (answerGroupProgress(work).phase !== "complete") {
          const plan = planAnswerGroupEvidencePages(f.m, work, draft, 2);
          if (plan) work.evidencePages = [...work.evidencePages ?? [], plan];
        }
      } catch (error) { assert.ok(error instanceof ContextBudgetError); overflow = error; }
    }
    assert.ok(overflow); const paid = structuredClone(work.receipts), before = answerGroupProgress(work);
    assert.ok(answerGroupPageCounts(work).historicalPlannedExtras >= 30);
    assert.ok(answerGroupPageCounts(work).completedReplies > before.completed, "Paid pages and original steps must differ");
    assert.ok(planAnswerGroupEvidencePages(f.m, work, draft, 3));
    store.checkpointAnswerGroup(job.id, work, overflow.manifest); store.failJob(job.id, "failed", overflow.message);
    for (const item of f.items) { item.status = "needs-attention"; item.jobID = job.id; store.saveSubmission(item); }
    const state = store.workflow(f.p.id); state.current = { kind: "input", key: "0".repeat(64), jobIDs: [job.id], completed: true }; store.saveWorkflow(f.p.id, state);
    const original = store.getJob(job.id), report = store.discoveryDiagnostics(f.p.id, [job.id]).runs[0]!.savedWork;
    assert.equal(canPageAnswerGroup(f.p, f.items, original), true, "Explicit Continue can admit this retained capacity stop without another grant");
    assert.equal(report.completedBatches, before.completed); assert.equal(report.phase, before.phase);
    assert.equal(report.pageAccounting!.completedReplies, answerGroupPageCounts(work).completedReplies);
    assert.equal(report.remainingSteps, before.total - before.completed);
    const exported = JSON.stringify(store.discoveryDiagnostics(f.p.id, [job.id]));
    for (const secret of [job.id, f.p.id, work.planKey, f.items[0]!.id, f.p.sources[0]!.text]) assert.ok(!exported.includes(secret));
    store.close(); db = new Database(path); db.exec("DELETE FROM migration_history WHERE version >= 39; PRAGMA user_version=38"); db.close();
    for (let i = 0; i < 2; i++) { store = new ProjectStore(path); assert.deepEqual(store.getJob(job.id), original); store.close(); }
    store = new ProjectStore(path); let calls = 0;
    const service = new DiscoveryService(store, { async analyze(_p, { context }) {
      calls++; assert.ok(context.manifest.characters <= 96000);
      assert.ok(context.manifest.answerGroupStage!.step >= before.completed, "Completed original steps never repeat");
      return context.manifest.answerGroupStage!.phase === "check" ? { answerGroupCheck: { valid: true, reason: "Full frozen draft checked against exact page" } } : { answerGroupKeep: true };
    } }, { stagedLimits: { requests: 1, durationMs: 60000 } });
    const resumed = await service.analyze(f.p.id, f.p.revision, { answerGroup: true, submissionIDs: f.items.map(s => s.id) });
    assert.equal(resumed.status, "interrupted", resumed.diagnostic); assert.equal(calls, 1);
    assert.deepEqual(resumed.answerGroupWork!.receipts.slice(0, paid.length), original.answerGroupWork!.receipts);
    assert.equal(resumed.answerGroupWork!.receipts[paid.length]!.attempt, work.attempts + 1);
    assert.equal(resumed.answerGroupWork!.evidencePages!.at(-1)!.format, 7);
    for (const item of f.items) { item.status = "needs-attention"; item.jobID = resumed.id; store.saveSubmission(item); }
    const files = renderWorkspace(f.p, undefined, continuationState(f.p, store.jobs(f.p.id), store.submissions(f.p.id), rev => store.get(f.p.id, rev)));
    assert.equal(JSON.parse(files["state.json"]!).formatVersion, 17);
    assert.deepEqual(decodePortable(files, f.p.model).continuation.jobs.find(j => j.id === resumed.id)!.answerGroupWork, resumed.answerGroupWork);
    assert.throws(() => decodePortable({ ...files, "state.json": JSON.stringify({ ...JSON.parse(files["state.json"]!), formatVersion: 16 }) }, f.p.model), /format 17/);
    assert.deepEqual(store.get(f.p.id), f.p); assert.ok(calls < paid.length);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("44 to 45 retains a reserve-only read stop and fits its atomic joint unit without refunding or splitting genuine overflow", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "tight-read-upgrade-")), path = join(directory, "state.sqlite");
  let store = new ProjectStore(path);
  try {
    const f = legacyPageLoop(store, 1, false, 40);
    const first = boundAnswerGroupEvidence(f.m, f.w, undefined, 8);
    f.w.attempts++;
    const draft = acceptAnswerGroup(f.m, f.w, undefined, { answerGroupDraft: output(f.items) }, f.job).draft!;
    const next = boundAnswerGroupEvidence(f.m, f.w, draft, 8);
    const jointIDs = [...f.requested.slice(0, 7)];
    const missing = jointIDs.filter(id => !next.manifest.includedIDs.includes(id));
    const counterparts = jointIDs.filter(id => next.manifest.includedIDs.includes(id));
    assert.ok(missing.length && counterparts.length);
    f.w.attempts++;
    acceptAnswerGroup(f.m, f.w, draft, { answerGroupEvidence: { recordIDs: missing, withRecordIDs: counterparts } }, f.job);
    let overflow: ContextBudgetError | undefined;
    try { boundAnswerGroupEvidence(f.m, f.w, draft, 8); }
    catch (error) { assert.ok(error instanceof ContextBudgetError); overflow = error; }
    assert.ok(overflow, "An actual v8 reserve-only failure must be reproduced");
    const job = store.beginJob(f.p.id, f.p.revision).job; store.claimJob(job.id, Date.now() + 60000);
    store.checkpointAnswerGroup(job.id, f.w, overflow.manifest); store.failJob(job.id, "failed", overflow.message);
    const original = store.getJob(job.id), paid = structuredClone(f.w.receipts), progress = answerGroupProgress(f.w);
    store.close(); let db = new Database(path); db.exec("DELETE FROM migration_history WHERE version >= 45; PRAGMA user_version=44");
    const future = structuredClone(original); (future.answerGroupWork!.evidencePages![0] as { format: number }).format = 14;
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(future), job.id); db.close();
    assert.throws(() => new ProjectStore(path)); db = new Database(path); assert.equal(db.pragma("user_version", { simple: true }), 44);
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(original), job.id); db.close();
    for (let i = 0; i < 2; i++) { store = new ProjectStore(path); assert.deepEqual(store.getJob(job.id), original); store.close(); }
    store = new ProjectStore(path);
    assert.ok(canPageAnswerGroup(f.p, f.items, original));
    const tight = structuredClone(original.answerGroupWork!), context = boundAnswerGroupEvidence(f.m, tight, draft);
    assert.equal(tight.evidencePages!.at(-1)!.format, 9);
    assert.ok(context.manifest.characters + 128 <= 96000);
    assert.ok(context.manifest.characters + 24000 - JSON.stringify(draft).length + 128 > 96000,
      "The new dispatch fits because only speculative future growth is released");
    assert.ok(jointIDs.every(id => context.manifest.includedIDs.includes(id)));
    assert.ok(jointIDs.every(id => tight.evidencePages!.at(-1)!.pages[0]!.includes(id)), "The whole explicit joint set stays on one page");
    for (const id of f.m.pins) assert.ok(context.manifest.includedIDs.includes(id));
    assert.deepEqual(tight.receipts, paid); assert.equal(tight.attempts, original.answerGroupWork!.attempts);
    assert.deepEqual(replayAnswerGroup(f.m, tight).draft, draft);
    assert.match(discoveryPrompt(f.p, context), /current-input capacity/);
    const unfit = structuredClone(tight);
    const more = f.p.sources.filter(s => s.kind === "note" && !context.manifest.includedIDs.includes(s.id))
      .sort((a, b) => b.text.length - a.text.length).slice(0, 8).map(s => s.id);
    assert.equal(more.length, 8); unfit.attempts++;
    acceptAnswerGroup(f.m, unfit, draft, { answerGroupEvidence: { recordIDs: more, withRecordIDs: [jointIDs[0]!] } }, job);
    assert.throws(() => boundAnswerGroupEvidence(f.m, unfit, draft), (error: unknown) => error instanceof ContextBudgetError && error.manifest.characters > 96000,
      "Genuinely oversized atomic evidence still blocks without splitting or dropping anything");
    assert.deepEqual(unfit.receipts.slice(0, paid.length), paid); assert.equal(unfit.receipts.length, paid.length + 1);
    const files = renderWorkspace(f.p, undefined, continuationState(f.p, store.jobs(f.p.id).map(j => j.id === job.id ? { ...j, answerGroupWork: tight, context: context.manifest } : j), store.submissions(f.p.id), rev => store.get(f.p.id, rev)));
    assert.equal(JSON.parse(files["state.json"]!).formatVersion, 19);
    assert.deepEqual(decodePortable(files, f.p.model).continuation.jobs.find(j => j.id === job.id)!.answerGroupWork, tight);
    assert.throws(() => decodePortable({ ...files, "state.json": JSON.stringify({ ...JSON.parse(files["state.json"]!), formatVersion: 18 }) }, f.p.model), /format 19/);
    let calls = 0;
    const resumed = await new DiscoveryService(store, { async analyze(_p, { context: dispatched }) {
      calls++; assert.ok(dispatched.manifest.characters <= 96000);
      assert.ok(jointIDs.every(id => dispatched.manifest.includedIDs.includes(id)));
      return { answerGroupKeep: true };
    } }, { stagedLimits: { requests: 1, durationMs: 60000 } }).analyze(f.p.id, f.p.revision, { answerGroup: true, submissionIDs: f.items.map(s => s.id) });
    assert.equal(resumed.status, "interrupted", resumed.diagnostic); assert.equal(calls, 1);
    assert.deepEqual(resumed.answerGroupWork!.receipts.slice(0, paid.length), paid);
    assert.equal(resumed.answerGroupWork!.receipts[paid.length]!.attempt, original.answerGroupWork!.attempts + 1);
    assert.equal(answerGroupProgress(resumed.answerGroupWork!).completed, progress.completed);
    assert.deepEqual(store.get(f.p.id), f.p); assert.ok(first.manifest.characters <= 96000);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("Continue adopts an intact separately started packing-only group but does not retry a later semantic blocker", async () => {
  const store = new ProjectStore(":memory:"); let workflow: ProjectWorkflow | undefined;
  try {
    const f = legacyPageLoop(store, 2, false, 40);
    // Historical packing-stop envelope; exact new-layout replay still has to fit.
    const job = store.beginJob(f.p.id, f.p.revision).job; store.claimJob(job.id, Date.now() + 60000);
    store.checkpointAnswerGroup(job.id, f.w, { ...f.job.context!, characters: 96001 });
    store.failJob(job.id, "failed", "Historical exact evidence packing stop");
    for (const item of f.items) { item.status = "needs-attention"; item.jobID = job.id; store.saveSubmission(item); }
    const original = store.getJob(job.id), paid = structuredClone(original.answerGroupWork!.receipts);
    assert.ok(canPageAnswerGroup(f.p, store.submissions(f.p.id), original));
    const state = store.workflow(f.p.id);
    state.current = { kind: "input", key: createHash("sha256").update(JSON.stringify(["input", workflowInputKey(f.p), f.items.map(s => s.id).sort().join(",")])).digest("hex"),
      jobIDs: [f.job.id], completed: true };
    state.phase = "needs-decision"; state.paused = false; store.saveWorkflow(f.p.id, state);
    assert.ok(!state.current.jobIDs.includes(job.id));
    let calls = 0;
    workflow = new ProjectWorkflow(store, { async analyze(_p, { context }) {
      calls++; assert.ok(context.manifest.characters <= 96000);
      return calls === 1 ? { answerGroupDraft: output(f.items) }
        : { answerGroupBlocked: { reason: "A genuine unresolved human choice needs review" } };
    } });
    assert.equal(workflow.view(f.p.id).packingContinuation, true);
    const saveSubmission = store.saveSubmission.bind(store); let restoreWrites = 0;
    store.saveSubmission = item => { if (++restoreWrites === 2) throw new Error("Fixture interrupted input restoration"); saveSubmission(item); };
    assert.throws(() => workflow!.configure(f.p.id, f.p.revision, state.settingsVersion, "continue-continuous"), /interrupted input restoration/);
    store.saveSubmission = saveSubmission;
    assert.equal(calls, 0); assert.equal(store.submissions(f.p.id).filter(s => s.status === "saved").length, 1);
    assert.equal(store.workflow(f.p.id).settingsVersion, state.settingsVersion);
    assert.equal(workflow.view(f.p.id).packingContinuation, true, "A partially persisted restore must remain recoverable on explicit retry");
    workflow.configure(f.p.id, f.p.revision, state.settingsVersion, "continue-continuous"); await workflow.wait(f.p.id);
    assert.equal(calls, 2);
    const resumed = store.jobs(f.p.id).filter(j => !!j.answerGroupWork).at(-1)!;
    assert.notEqual(resumed.id, job.id); assert.equal(resumed.status, "failed");
    assert.deepEqual(resumed.answerGroupWork!.receipts.slice(0, paid.length), paid);
    assert.equal(resumed.answerGroupWork!.receipts[paid.length]!.attempt, original.answerGroupWork!.attempts + 1);
    assert.deepEqual(store.getJob(job.id), original); assert.deepEqual(store.get(f.p.id), f.p);
    assert.equal(store.workflow(f.p.id).phase, "needs-decision");
    assert.equal(workflow.view(f.p.id).packingContinuation, undefined);
    workflow.configure(f.p.id, f.p.revision, store.workflow(f.p.id).settingsVersion, "continue-continuous"); await workflow.wait(f.p.id);
    assert.equal(calls, 2, "Explicit Continue cannot revive a genuine semantic blocker");
  } finally { await workflow?.close(); store.close(); }
});

for (const boundary of ["generic-failure", "exhausted", "conflict", "archived", "partial-cohort", "changed-input", "review-only"] as const)
test(`Continue does not adopt a separately started packing group across ${boundary}`, async () => {
  const store = new ProjectStore(":memory:"); let workflow: ProjectWorkflow | undefined;
  try {
    const f = legacyPageLoop(store, boundary === "exhausted" ? 4 : 2, false, 40);
    const job = store.beginJob(f.p.id, f.p.revision).job; store.claimJob(job.id, Date.now() + 60000);
    store.checkpointAnswerGroup(job.id, f.w, { ...f.job.context!, characters: boundary === "generic-failure" ? 100 : 96001 });
    store.failJob(job.id, "failed", "Historical fixture stop");
    for (const [index, item] of f.items.entries()) {
      item.status = "needs-attention"; item.jobID = boundary === "partial-cohort" && index === 0 ? f.job.id : job.id;
      if (boundary === "archived" && index === 0) item.archivedAt = new Date().toISOString();
      if (boundary === "conflict" && index === 0) item.conflict = true;
      store.saveSubmission(item);
    }
    if (boundary === "changed-input") store.note(f.p.id, f.p.revision, "Newer human input remains authoritative", "project");
    const revision = store.get(f.p.id).revision;
    const before = store.submissions(f.p.id), original = store.getJob(job.id);
    const state = store.workflow(f.p.id); state.current = { kind: "input", key: "0".repeat(64), jobIDs: [], completed: true }; store.saveWorkflow(f.p.id, state);
    workflow = new ProjectWorkflow(store, { async analyze() { assert.fail("An ineligible group must not infer"); } });
    if (boundary !== "review-only") assert.equal(workflow.view(f.p.id).packingContinuation, undefined);
    workflow.configure(f.p.id, revision, state.settingsVersion, boundary === "review-only" ? "review-changes" : "continue-continuous");
    // Configuration must never partially revive an ineligible cohort. Stop before
    // unrelated review/discovery could start under the explicitly chosen action.
    assert.deepEqual(store.submissions(f.p.id), before);
    workflow.configure(f.p.id, revision, store.workflow(f.p.id).settingsVersion, "pause"); await workflow.wait(f.p.id);
    assert.deepEqual(store.getJob(job.id), original); assert.deepEqual(store.submissions(f.p.id), before);
  } finally { await workflow?.close(); store.close(); }
});

test("v8 read relayout retains paid coverage and requires explicit counterparts for rereads", () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "stable-read-upgrade-")), path = join(directory, "state.sqlite");
  let store = new ProjectStore(path);
  try {
    const f = legacyPageLoop(store, 2), paid = structuredClone(f.w.receipts);
    const original = store.getJob(f.job.id); store.close();
    let db = new Database(path); db.exec("DELETE FROM migration_history WHERE version >= 44; PRAGMA user_version=43");
    const future = structuredClone(original); (future.answerGroupWork!.evidencePages![0] as { format: number }).format = 14;
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(future), f.job.id); db.close();
    assert.throws(() => new ProjectStore(path)); db = new Database(path);
    assert.equal(db.pragma("user_version", { simple: true }), 43);
    assert.deepEqual(JSON.parse((db.prepare("SELECT payload FROM jobs WHERE id=?").get(f.job.id) as { payload: string }).payload), future);
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(original), f.job.id); db.close();
    for (let i = 0; i < 2; i++) { store = new ProjectStore(path); assert.deepEqual(store.getJob(f.job.id), original); store.close(); }
    store = new ProjectStore(path);
    const first = boundAnswerGroupEvidence(f.m, f.w, undefined, 8);
    assert.equal(first.answerGroupPagingAdvice!.format, 8);
    assert.match(discoveryPrompt(f.p, first), /ORIGINAL-UNIT continuation/);
    const firstUnits = [...f.w.evidencePages!.at(-1)!.pages[0]!];
    f.w.attempts++;
    const draft = acceptAnswerGroup(f.m, f.w, undefined, { answerGroupDraft: output(f.items) }, f.job).draft!;
    assert.equal(answerGroupProgress(f.w).completed, 0);
    const next = boundAnswerGroupEvidence(f.m, f.w, draft, 8);
    const rereadIDs = f.requested.filter(id => firstUnits.includes(id) && !next.manifest.includedIDs.includes(id)).slice(0, 6);
    const absentRead = rereadIDs[0]!; assert.ok(absentRead);
    const invalid = structuredClone(f.w); invalid.attempts++;
    assert.throws(() => acceptAnswerGroup(f.m, invalid, draft, { answerGroupEvidence: { recordIDs: [absentRead] } }, f.job), /Previously completed read units/);
    assert.deepEqual(invalid.receipts, f.w.receipts);
    const counterpart = next.manifest.includedIDs.find(id => !f.m.pins.has(id))!; assert.ok(counterpart);
    f.w.attempts++;
    acceptAnswerGroup(f.m, f.w, draft, { answerGroupEvidence: { recordIDs: rereadIDs, withRecordIDs: [counterpart] } }, f.job);
    const plan = planAnswerGroupEvidencePages(f.m, f.w, draft, 8);
    assert.ok(plan, "The retained paid comparison must actually trigger a relayout"); f.w.evidencePages!.push(plan);
    const joint = answerGroupContext(f.m, f.w, draft);
    assert.ok(joint.manifest.includedIDs.includes(absentRead) && joint.manifest.includedIDs.includes(counterpart));
    for (const id of firstUnits.filter(id => !rereadIDs.includes(id) && id !== counterpart))
      assert.ok(!plan.pages.flat().includes(id), "Unchanged completed units must not be scheduled again on relayout");
    assert.deepEqual(f.w.receipts.slice(0, paid.length), paid);
    assert.deepEqual(replayAnswerGroup(f.m, f.w).draft, draft);
    const files = renderWorkspace(f.p, undefined, continuationState(f.p,
      store.jobs(f.p.id).map(j => j.id === f.job.id ? { ...j, answerGroupWork: f.w, context: joint.manifest } : j), store.submissions(f.p.id), rev => store.get(f.p.id, rev)));
    assert.equal(JSON.parse(files["state.json"]!).formatVersion, 18);
    assert.deepEqual(decodePortable(files, f.p.model).continuation.jobs.find(j => j.id === f.job.id)!.answerGroupWork, f.w);
    assert.throws(() => decodePortable({ ...files, "state.json": JSON.stringify({ ...JSON.parse(files["state.json"]!), formatVersion: 17 }) }, f.p.model), /format 18/);
    const tampered = structuredClone(f.w); tampered.evidencePages!.at(-1)!.pages[0]!.push(randomUUID());
    assert.throws(() => replayAnswerGroup(f.m, tampered));
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("v2 page packing actually brings requested bodies forward and excludes already scheduled pages from lookup prompts/validation", () => {
  const store = new ProjectStore(":memory:");
  try {
    const f = legacyPageLoop(store, 2), original = structuredClone(f.w), before = answerGroupContext(f.m, f.w);
    const next = boundAnswerGroupEvidence(f.m, f.w, undefined, 7);
    const measured = contextDiagnostics(next).sharedAnswer!;
    assert.equal(measured.originalStep, answerGroupProgress(f.w).completed); assert.equal(measured.phase, "read");
    assert.equal(measured.pageFormat, 7); assert.equal(measured.page, 1); assert.ok(measured.pages! >= 1);
    assert.ok(f.requested.some(id => next.manifest.includedIDs.includes(id) && !before.manifest.includedIDs.includes(id)));
    assert.equal(f.w.attempts, 2); assert.deepEqual(f.w.receipts, original.receipts);
    assert.equal(f.w.evidencePages!.at(-1)!.format, 7);
    assert.deepEqual(replayAnswerGroup(f.m, f.w), { draft: undefined, blocked: undefined });
    const inventory = answerGroupLookupInventory(next); assert.ok(inventory.scheduledIDs.length);
    const id = inventory.scheduledIDs[0]!;
    assert.ok(next.manifest.omittedIDs.includes(id)); assert.ok(!inventory.requestableIDs.includes(id));
    assert.equal(answerGroupStageResponseSchema("read", inventory.requestableIDs).safeParse({ answerGroupEvidence: { recordIDs: [id] } }).success, false);
    assert.match(discoveryPrompt(f.p, next, false), /APP-OWNED PAGE SCHEDULE/);
    f.w.attempts++;
    assert.throws(() => acceptAnswerGroup(f.m, f.w, undefined, { answerGroupEvidence: { recordIDs: [id] } }, f.job), /already scheduled/);
    assert.deepEqual(f.w.receipts, original.receipts);
  } finally { store.close(); }
});

test("exhausted v1 page-loop recovery is explicit, preserves four charged lookups, starts no inference and resumes at attempt five", async () => {
  const store = new ProjectStore(":memory:"); let workflow: ProjectWorkflow | undefined;
  try {
    const f = legacyPageLoop(store), original = structuredClone(f.job); let calls = 0;
    assert.ok(answerGroupPageRecoveryPreview(f.p, f.job));
    workflow = new ProjectWorkflow(store, { async analyze() { calls++; assert.fail("Authorization starts no inference"); } });
    assert.ok(workflow.view(f.p.id).pageRecovery);
    const version = store.workflow(f.p.id).settingsVersion;
    workflow.configure(f.p.id, f.p.revision, version, "recover-shared-pages"); await workflow.wait(f.p.id);
    assert.equal(calls, 0); assert.equal(store.workflow(f.p.id).paused, true);
    const granted = store.getJob(f.job.id);
    assert.deepEqual(granted.answerGroupWork!.receipts, original.answerGroupWork!.receipts);
    assert.deepEqual(granted.answerGroupWork!.batches, original.answerGroupWork!.batches);
    assert.equal(granted.answerGroupWork!.attempts, 4); assert.equal(answerGroupRequestLimit(granted.answerGroupWork!), 8);
    assert.deepEqual(granted.answerGroupWork!.evidencePages!.slice(0, original.answerGroupWork!.evidencePages!.length), original.answerGroupWork!.evidencePages);
    assert.equal(answerGroupPageRecoveryPreview(f.p, granted), undefined);
    assert.throws(() => store.recoverAnswerGroupSources(f.p.id, f.p.revision, store.workflow(f.p.id).settingsVersion, f.job.id, "pages"));
    const result = await new DiscoveryService(store, { async analyze(_p, { context }) {
      calls++; assert.ok(context.manifest.characters <= 96000);
      const phase = context.manifest.answerGroupStage!.phase;
      return phase === "check" ? { answerGroupCheck: { valid: true, reason: "Frozen draft respects every detailed body" } }
        : { answerGroupDraft: output(f.items) };
    } }).analyze(f.p.id, f.p.revision, { answerGroup: true, submissionIDs: f.items.map(s => s.id) });
    assert.equal(result.status, "completed", result.diagnostic);
    assert.equal(result.answerGroupWork!.receipts[4]!.attempt, 5);
    assert.deepEqual(result.answerGroupWork!.receipts.slice(0, 4), original.answerGroupWork!.receipts);
    assert.equal(store.get(f.p.id).requirements.length, 5);
  } finally { await workflow?.close(); store.close(); }
});

test("37 to 38 preserves mixed-job v1 page hashes, rejects future data transactionally, and resumes the explicit grant on a portable clone", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "shared-loop-upgrade-")), path = join(directory, "state.sqlite");
  let store = new ProjectStore(path);
  try {
    const f = legacyPageLoop(store, 4, true), original = store.getJob(f.job.id);
    assert.deepEqual(replayAnswerGroup(f.m, original.answerGroupWork!), { draft: undefined, blocked: undefined });
    const reordered = answerGroupWorkSchema.parse(original.answerGroupWork);
    assert.deepEqual(replayAnswerGroup(f.m, reordered), { draft: undefined, blocked: undefined });
    const tampered = structuredClone(reordered); tampered.receipts[0]!.jobID = randomUUID();
    assert.throws(() => replayAnswerGroup(f.m, tampered), /evidence pages/);
    store.close(); let db = new Database(path);
    const future = structuredClone(original); (future.answerGroupWork!.evidencePages![0] as { format: number }).format = 14;
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(future), f.job.id);
    db.exec("DELETE FROM migration_history WHERE version >= 38; PRAGMA user_version=37"); db.close();
    assert.throws(() => new ProjectStore(path)); db = new Database(path); assert.equal(db.pragma("user_version", { simple: true }), 37);
    assert.deepEqual(JSON.parse((db.prepare("SELECT payload FROM jobs WHERE id=?").get(f.job.id) as { payload: string }).payload), future);
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(original), f.job.id); db.close();
    for (let i = 0; i < 2; i++) { store = new ProjectStore(path); assert.deepEqual(store.getJob(f.job.id), original); store.close(); }
    store = new ProjectStore(path);
    store.recoverAnswerGroupSources(f.p.id, f.p.revision, store.workflow(f.p.id).settingsVersion, f.job.id, "pages");
    const granted = store.getJob(f.job.id);
    const paused = await new DiscoveryService(store, { async analyze(_p, { context }) {
      assert.ok(context.manifest.characters <= 96000); return { answerGroupDraft: output(f.items) };
    } }, { stagedLimits: { requests: 1, durationMs: 60000 } }).analyze(f.p.id, f.p.revision, { answerGroup: true, submissionIDs: f.items.map(s => s.id) });
    assert.equal(paused.status, "interrupted", paused.diagnostic); assert.equal(paused.answerGroupWork!.receipts[4]!.attempt, 5);
    for (const item of f.items) { item.status = "needs-attention"; item.jobID = paused.id; store.saveSubmission(item); }
    store.close(); store = new ProjectStore(path); assert.deepEqual(store.getJob(f.job.id), granted);
    const files = renderWorkspace(f.p, undefined, continuationState(f.p, store.jobs(f.p.id), store.submissions(f.p.id), rev => store.get(f.p.id, rev)));
    assert.equal(JSON.parse(files["state.json"]!).formatVersion, 19);
    const decoded = decodePortable(files, f.p.model);
    assert.deepEqual(decoded.continuation.jobs.find(j => j.id === paused.id)!.answerGroupWork, paused.answerGroupWork);
    const missingParent = JSON.parse(files["continuation.json"]!); missingParent.jobs = missingParent.jobs.filter((j: { id: string }) => j.id !== f.job.id);
    assert.throws(() => decodePortable({ ...files, "continuation.json": JSON.stringify(missingParent) }, f.p.model), /four-request parent/);
    const folder = join(directory, "clone");
    for (const [name, value] of Object.entries(files)) { const file = join(folder, ".reqwizit", name); mkdirSync(resolve(file, ".."), { recursive: true }); writeFileSync(file, value); }
    const clone = new ProjectStore(":memory:");
    try {
      const adopted = clone.openWorkspace(folder, f.p.model);
      const completed = await new DiscoveryService(clone, { async analyze(_p, { context }) {
        assert.ok(context.manifest.characters <= 96000);
        return context.manifest.answerGroupStage!.phase === "check" ? { answerGroupCheck: { valid: true, reason: "Frozen draft respects this exact evidence" } } : { answerGroupKeep: true };
      } }).analyze(adopted.id, adopted.revision, { answerGroup: true, submissionIDs: f.items.map(s => s.id) });
      assert.equal(completed.status, "completed", completed.diagnostic);
      assert.deepEqual(completed.answerGroupWork!.receipts.slice(0, 5), paused.answerGroupWork!.receipts);
      assert.equal(answerGroupPageRecoveryPreview(clone.get(adopted.id), completed), undefined);
      assert.equal(clone.get(adopted.id).requirements.length, 5);
    } finally { clone.close(); }
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("page-loop recovery API is authenticated/CAS-bound and cannot stack or refund an exhausted additional allowance", async () => {
  const store = new ProjectStore(":memory:"), f = legacyPageLoop(store); let calls = 0;
  const app = await startApp({ store, port: 0, adapter: { async analyze() { calls++; assert.fail("Grant must not infer"); } } });
  const headers = { "Content-Type": "application/json", "X-Reqwizit-Token": app.token, Origin: app.origin };
  const body = { revision: f.p.revision, version: store.workflow(f.p.id).settingsVersion, action: "recover-shared-pages" };
  const post = (value: unknown, selectedHeaders = headers) => fetch(`${app.origin}/api/projects/${f.p.id}/workflow`, { method: "POST", headers: selectedHeaders, body: JSON.stringify(value) });
  try {
    assert.equal(answerGroupPageRecoveryPreview(f.p, { ...f.job, answerGroupWork: { ...f.w, evidencePages: undefined } }), undefined);
    const changed = structuredClone(f.p); changed.sources[0]!.text += " Changed human constraint.";
    assert.throws(() => authorizeAnswerGroupPageRecovery(answerGroupMaterials(changed, f.items), f.w, f.job, randomUUID()), /inputs changed/);
    assert.equal((await post(body, { ...headers, "X-Reqwizit-Token": "wrong" })).status, 403);
    assert.equal((await post(body, { ...headers, Origin: "https://example.invalid" })).status, 403);
    assert.equal((await post({ ...body, revision: body.revision + 1 })).status, 409);
    assert.equal((await post({ ...body, version: body.version + 1 })).status, 409);
    assert.equal((await post(body)).status, 200); assert.equal(calls, 0);
    assert.equal(store.workflow(f.p.id).paused, true); assert.equal(store.getJob(f.job.id).answerGroupWork!.attempts, 4);
    assert.equal(store.discoveryDiagnostics(f.p.id, [f.job.id]).runs[0]!.savedWork.additionalRecoveryRequestsGranted, 4);
    assert.equal((await post(body)).status, 409);
    assert.equal((await post({ ...body, version: store.workflow(f.p.id).settingsVersion })).status, 409);
    const service = new DiscoveryService(store, { async analyze() { calls++; return { malformed: true }; } });
    for (let attempt = 5; attempt <= 9; attempt++) {
      const result = await service.analyze(f.p.id, f.p.revision, { answerGroup: true, submissionIDs: f.items.map(s => s.id) });
      assert.equal(result.status, "failed"); assert.equal(result.answerGroupWork!.attempts, Math.min(attempt, 8));
      assert.deepEqual(result.answerGroupWork!.receipts, f.job.answerGroupWork!.receipts);
      assert.equal(answerGroupPageRecoveryPreview(f.p, result), undefined);
      if (attempt === 9) assert.match(result.diagnostic!, /page-loop recovery used its four additional requests/);
    }
    assert.equal(calls, 4); assert.deepEqual(store.get(f.p.id), f.p);
  } finally { await app.close(); store.close(); }
});

for (const phase of ["read", "check"] as const) test(`oversized shared ${phase} lookup resumes through authenticated exact pages without replaying the lookup`, () => {
  const store = new ProjectStore(":memory:");
  try {
    const { p, items } = fixture(store, 5, true);
    const large = p.sources.filter(s => s.kind === "note").slice(-8);
    for (const source of large) source.text = randomBytes(5000).toString("hex");
    const m = answerGroupMaterials(p, items), work = planAnswerGroup(m), job = store.beginJob(p.id, p.revision).job;
    let draft: AnswerGroupDraft | undefined;
    if (phase === "check") for (let i = 0; i < work.batches.length; i++) {
      work.attempts++;
      draft = acceptAnswerGroup(m, work, draft, draft ? { answerGroupKeep: true } : { answerGroupDraft: output(items) }, job).draft;
    }
    const originalStep = answerGroupProgress(work).completed;
    assert.ok(large.every(s => answerGroupContext(m, work, draft).manifest.omittedIDs.includes(s.id)));
    work.attempts++;
    acceptAnswerGroup(m, work, draft, { answerGroupEvidence: { recordIDs: large.map(s => s.id) } }, job);
    const originalReceipts = structuredClone(work.receipts), originalBatches = structuredClone(work.batches);
    let overflow: ContextBudgetError | undefined;
    assert.throws(() => answerGroupContext(m, work, draft), error => { assert.ok(error instanceof ContextBudgetError); overflow = error; return true; });
    const failed = { ...job, status: "failed" as const, answerGroupWork: structuredClone(work), context: overflow!.manifest };
    assert.equal(canPageAnswerGroup(p, items, failed), true, "Continue can recover this exact overflow without inference");
    assert.equal(canPageAnswerGroup(p, items, { ...failed, context: { ...failed.context, characters: 1 } }), false, "Generic failures do not gain automatic retries");
    assert.equal(canPageAnswerGroup(p, items, { ...failed, answerGroupWork: { ...work, attempts: 4 } }), false, "Exhausted attempts cannot gain a new page allowance");
    const changed = structuredClone(p); changed.sources[0]!.text += " changed human constraint";
    assert.equal(canPageAnswerGroup(changed, items, failed), false);
    assert.deepEqual(replayAnswerGroup(m, work).draft, draft, "The older overflowing checkpoint still replays its paid lookup");
    const bounded = boundAnswerGroupEvidence(m, work, draft);
    assert.ok(bounded.manifest.characters <= 96000); assert.equal(work.attempts, 1);
    assert.deepEqual(work.receipts, originalReceipts); assert.deepEqual(work.batches, originalBatches);
    assert.equal(answerGroupProgress(work).completed, originalStep);
    assert.ok(work.evidencePages!.length === 1 && work.evidencePages![0]!.pages.length >= 2);
    const seen = new Set<string>(), pages = work.evidencePages![0]!.pages.length;
    for (let i = 0; i < pages; i++) {
      const context = boundAnswerGroupEvidence(m, work, draft);
      assert.ok(context.manifest.characters <= 96000);
      context.manifest.includedIDs.forEach(id => seen.add(id));
      assert.equal(answerGroupProgress(work).completed, originalStep, "No early step completion from a partial page");
      work.attempts++;
      draft = acceptAnswerGroup(m, work, draft, phase === "check" ? { answerGroupCheck: { valid: true, reason: "Exact page checked" } }
        : draft ? { answerGroupKeep: true } : { answerGroupDraft: output(items) }, job).draft;
      assert.deepEqual(replayAnswerGroup(m, JSON.parse(JSON.stringify(work))).draft, draft, "Reload retains each exact page receipt");
    }
    assert.equal(answerGroupProgress(work).completed, originalStep + 1);
    assert.ok(large.every(s => seen.has(s.id)), "Every requested whole source was actually detailed");
    assert.deepEqual(work.receipts.slice(0, originalReceipts.length), originalReceipts);
    const tampered = structuredClone(work); tampered.evidencePages![0]!.pages[0]!.pop();
    assert.throws(() => replayAnswerGroup(m, tampered), /evidence pages/);
    const future = structuredClone(work); (future.evidencePages![0] as { format: number }).format = 14;
    assert.equal(answerGroupWorkSchema.safeParse(future).success, false);
  } finally { store.close(); }
});

test("36 to 37 retains an overflowing paid lookup; explicit paged continuation survives reopen, rollback and portable adoption", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "shared-pages-")), path = join(directory, "state.sqlite");
  let store = new ProjectStore(path);
  try {
    const { p, items } = fixture(store, 5, true, undefined, false, false, i => randomBytes(i >= 142 ? 5000 : 1000).toString("hex"));
    const m = answerGroupMaterials(p, items), work = planAnswerGroup(m), job = store.beginJob(p.id, p.revision).job;
    // Freeze the shipped pre-37 36k schedule, not today's fuller new-task layout.
    const newBatchCount = work.batches.length, oldBatches: string[][] = []; let batch: string[] = [], characters = 0;
    for (const { record } of m.records.filter(r => !m.pins.has(r.record.id))) {
      const size = JSON.stringify(record).length;
      if (batch.length && characters + size > 36000) { oldBatches.push(batch); batch = []; characters = 0; }
      batch.push(record.id); characters += size;
    }
    if (batch.length) oldBatches.push(batch);
    work.batches = oldBatches;
    work.planKey = createHash("sha256").update(JSON.stringify([work.policy, work.materialKey, work.submissionIDs, work.batches])).digest("hex");
    assert.ok(work.batches.length > newBatchCount);
    store.claimJob(job.id, Date.now() + 60000);
    const before = answerGroupContext(m, work), requested = p.sources.filter(s => s.kind === "note").slice(-8).map(s => s.id);
    work.attempts = 1; acceptAnswerGroup(m, work, undefined, { answerGroupEvidence: { recordIDs: requested } }, job);
    assert.throws(() => answerGroupContext(m, work), /bounded input budget/);
    store.checkpointAnswerGroup(job.id, work, before.manifest); store.failJob(job.id, "failed", "Original saved context overflow");
    for (const item of items) { item.status = "needs-attention"; item.jobID = job.id; store.saveSubmission(item); }
    const original = store.getJob(job.id); store.close();
    let db = new Database(path); db.exec("DELETE FROM migration_history WHERE version >= 37; PRAGMA user_version=36"); db.close();
    for (let i = 0; i < 2; i++) {
      store = new ProjectStore(path); assert.deepEqual(store.getJob(job.id), original); store.close();
    }
    store = new ProjectStore(path); let calls = 0;
    const paused = await new DiscoveryService(store, { async analyze(_p, { context }) {
      calls++; assert.ok(context.manifest.characters <= 96000); assert.match(JSON.stringify(context.data), /evidencePage/);
      return { answerGroupDraft: output(items) };
    } }, { stagedLimits: { requests: 1, durationMs: 60000 } }).analyze(p.id, p.revision, { answerGroup: true, submissionIDs: items.map(s => s.id) });
    assert.equal(paused.status, "interrupted", paused.diagnostic); assert.equal(calls, 1);
    assert.deepEqual(paused.answerGroupWork!.receipts[0], original.answerGroupWork!.receipts[0]);
    assert.equal(paused.answerGroupWork!.receipts[1]!.attempt, 2, "The original paid lookup remains charged");
    assert.equal(answerGroupProgress(paused.answerGroupWork!).completed, 0, "One completed page is not the original complete step");
    for (const item of items) { item.status = "needs-attention"; item.jobID = paused.id; store.saveSubmission(item); }
    const files = renderWorkspace(p, undefined, continuationState(p, store.jobs(p.id), store.submissions(p.id), rev => store.get(p.id, rev)));
    assert.equal(JSON.parse(files["state.json"]!).formatVersion, 19);
    assert.deepEqual(decodePortable(files, p.model).continuation.jobs.find(j => j.id === paused.id)!.answerGroupWork, paused.answerGroupWork);
    assert.throws(() => decodePortable({ ...files, "state.json": JSON.stringify({ ...JSON.parse(files["state.json"]!), formatVersion: 18 }) }, p.model), /format 19/);
    store.close(); db = new Database(path);
    const future = structuredClone(paused); (future.answerGroupWork!.evidencePages![0] as { format: number }).format = 14;
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(future), paused.id);
    db.exec("DELETE FROM migration_history WHERE version >= 37; PRAGMA user_version=36"); db.close();
    assert.throws(() => new ProjectStore(path)); db = new Database(path);
    assert.equal(db.pragma("user_version", { simple: true }), 36);
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(paused), paused.id); db.close();
    store = new ProjectStore(path); assert.deepEqual(store.getJob(paused.id), paused);
    const folder = join(directory, "clone");
    for (const [name, value] of Object.entries(files)) {
      const file = join(folder, ".reqwizit", name); mkdirSync(resolve(file, ".."), { recursive: true }); writeFileSync(file, value);
    }
    const clone = new ProjectStore(":memory:");
    try {
      const adopted = clone.openWorkspace(folder, p.model), seen = new Set<string>();
      const result = await new DiscoveryService(clone, { async analyze(_p, { context }) {
        assert.ok(context.manifest.characters <= 96000); context.manifest.includedIDs.forEach(id => seen.add(id));
        return context.manifest.answerGroupStage!.phase === "check" ? { answerGroupCheck: { valid: true, reason: "Complete frozen draft respects this exact evidence" } } : { answerGroupKeep: true };
      } }).analyze(adopted.id, adopted.revision, { answerGroup: true, submissionIDs: items.map(s => s.id) });
      assert.equal(result.status, "completed", result.diagnostic);
      assert.deepEqual(result.answerGroupWork!.receipts.slice(0, 2), paused.answerGroupWork!.receipts);
      assert.ok(requested.every(id => seen.has(id)), "All requested bodies appear in remaining reads/checks");
      assert.equal(clone.get(p.id).requirements.length, 5);
    } finally { clone.close(); }
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("paged shared retries retain unfinished attempts, cannot renew an exhausted page, and publish nothing on malformed output", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const { p, items } = fixture(store, 5, true, undefined, false, false, i => randomBytes(i >= 142 ? 5000 : 1000).toString("hex"));
    const m = answerGroupMaterials(p, items), work = planAnswerGroup(m), job = store.beginJob(p.id, p.revision).job;
    store.claimJob(job.id, Date.now() + 60000); const originalContext = answerGroupContext(m, work);
    work.attempts = 1;
    acceptAnswerGroup(m, work, undefined, { answerGroupEvidence: { recordIDs: p.sources.filter(s => s.kind === "note").slice(-8).map(s => s.id) } }, job);
    store.checkpointAnswerGroup(job.id, work, originalContext.manifest); store.failJob(job.id, "failed", "Saved overflow");
    let calls = 0;
    const service = new DiscoveryService(store, { async analyze(_p, { context }) {
      calls++; assert.ok(context.manifest.characters <= 96000); return { malformed: true };
    } });
    for (let retry = 0; retry < 4; retry++) {
      const result = await service.analyze(p.id, p.revision, { answerGroup: true, submissionIDs: items.map(s => s.id) });
      assert.equal(result.status, "failed"); assert.equal(result.answerGroupWork!.attempts, Math.min(retry + 2, 4));
      assert.equal(result.answerGroupWork!.evidencePages!.length, 1);
      assert.deepEqual(result.answerGroupWork!.receipts, work.receipts);
      assert.equal(answerGroupProgress(result.answerGroupWork!).completed, 0);
    }
    assert.equal(calls, 3, "The original lookup used the first of the same four unfinished-page attempts");
    assert.deepEqual(store.get(p.id), p);
  } finally { store.close(); }
});

test("new shared plans supply superseded original confirmations exactly, without making them authorization", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const { p, items } = fixture(store, 2, false, undefined, true, true), m = answerGroupMaterials(p, items), w = planAnswerGroup(m);
    const old = p.sources.find(s => s.kind === "confirmation" && p.sources.some(t => t.supersedes === s.id))!;
    assert.ok(w.sourceSupport); assert.equal(w.sourceSupport.fromReceipt, 0); assert.equal(w.sourceSupport.recovery, undefined);
    const context = answerGroupContext(m, w); assert.ok(context.manifest.includedIDs.includes(old.id));
    assert.ok(!context.manifest.submissionAuthorizationSourceIDs!.includes(old.id));
    assert.match(JSON.stringify(context.data), /not new human decisions/);
    const result = await new DiscoveryService(store, { async analyze(_p, { context }) {
      assert.ok(context.manifest.includedIDs.includes(old.id));
      return context.manifest.answerGroupStage!.phase === "check" ? { answerGroupCheck: { valid: true, reason: "Exact original sources read" } }
        : { answerGroupDraft: { analysis: empty(), answers: items.map(s => ({ submissionID: s.id, outcome: "no-change", explanation: "Keep this original answer saved" })) } };
    } }).analyze(p.id, p.revision, { answerGroup: true, submissionIDs: items.map(s => s.id) });
    assert.equal(result.status, "completed", result.diagnostic);
  } finally { store.close(); }
});

test("explicit source recovery preserves four spent requests and the blocker, starts no calls, then repairs at attempt five", async () => {
  const store = new ProjectStore(":memory:"); let workflow: ProjectWorkflow | undefined;
  try {
    const f = legacySourceBlock(store), original = structuredClone(f.job); let calls = 0;
    workflow = new ProjectWorkflow(store, { async analyze() { calls++; throw new Error("Authorization must not dispatch"); } });
    assert.ok(workflow.view(f.p.id).sourceRecovery);
    const version = store.workflow(f.p.id).settingsVersion;
    workflow.configure(f.p.id, f.p.revision, version, "recover-shared-sources"); await workflow.wait(f.p.id);
    assert.equal(calls, 0); assert.equal(store.workflow(f.p.id).paused, true);
    const granted = store.getJob(f.job.id); assert.equal(granted.answerGroupWork!.attempts, 4);
    assert.deepEqual(granted.answerGroupWork!.receipts, original.answerGroupWork!.receipts);
    assert.equal(granted.status, original.status); assert.equal(granted.diagnostic, original.diagnostic);
    assert.equal(answerGroupRequestLimit(granted.answerGroupWork!), 8);
    const equivalentRevision = structuredClone(f.p); equivalentRevision.revision++;
    assert.equal(replayAnswerGroup(answerGroupMaterials(equivalentRevision, f.items), granted.answerGroupWork!).blocked, undefined,
      "A compatible revision-number change alone must not discard the paid recovery grant");
    const futureGrant = structuredClone(granted.answerGroupWork!); futureGrant.sourceSupport!.recovery!.atRevision = f.p.revision + 1;
    assert.throws(() => replayAnswerGroup(f.m, futureGrant), /preserved history or grant/);
    assert.equal(workflow.view(f.p.id).sourceRecovery, undefined);
    assert.throws(() => workflow!.configure(f.p.id, f.p.revision, version, "recover-shared-sources"), /settings changed/);
    assert.throws(() => store.recoverAnswerGroupSources(f.p.id, f.p.revision, store.workflow(f.p.id).settingsVersion, f.job.id), /group changed/);
    const corrected = answerGroupDraftSchema.parse(output(f.items));
    corrected.analysis.specificationUpdates!.changes.push({ type: "revise", requirementID: f.target.id, sourceIDs: [f.items[0]!.appliedSourceID!],
      statement: f.target.statement, rationale: "Include the concrete cancellation answer", acceptance: ["The waiting person may cancel; withdrawal and disconnection also end waiting"], reason: "Exact current answer" });
    const phases: string[] = [];
    const result = await new DiscoveryService(store, { async analyze(_p, { context }) {
      phases.push(context.manifest.answerGroupStage!.phase);
      if (context.manifest.answerGroupStage!.phase === "repair") assert.ok(context.manifest.includedIDs.includes(f.historical.id));
      assert.ok(!context.manifest.submissionAuthorizationSourceIDs!.includes(f.historical.id));
      return context.manifest.answerGroupStage!.phase === "repair" ? { answerGroupRepair: corrected }
        : { answerGroupCheck: { valid: true, reason: "All original supporting evidence and exact current answers agree" } };
    } }).analyze(f.p.id, f.p.revision, { answerGroup: true, submissionIDs: f.items.map(s => s.id) });
    assert.equal(result.status, "completed", result.diagnostic); assert.deepEqual(phases, ["repair", "check"]);
    assert.equal(result.answerGroupWork!.receipts[f.work.receipts.length]!.attempt, 5);
    assert.deepEqual(result.answerGroupWork!.receipts.slice(0, f.work.receipts.length), original.answerGroupWork!.receipts);
    assert.match(store.get(f.p.id).requirements.find(r => r.id === f.target.id)!.acceptance[0]!, /may cancel/);
    assert.deepEqual(store.getJob(f.job.id), granted, "Executing recovery does not rewrite its original blocked parent");
  } finally { await workflow?.close(); store.close(); }
});

test("source recovery is one four-request allowance, not a retry reset or a bypass for genuine human blockers", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const f = legacySourceBlock(store); store.recoverAnswerGroupSources(f.p.id, f.p.revision, store.workflow(f.p.id).settingsVersion, f.job.id);
    let calls = 0; const service = new DiscoveryService(store, { async analyze() { calls++; return { malformed: true }; } });
    for (let attempt = 5; attempt <= 9; attempt++) {
      const result = await service.analyze(f.p.id, f.p.revision, { answerGroup: true, submissionIDs: f.items.map(s => s.id) });
      assert.equal(result.status, "failed"); assert.equal(result.answerGroupWork!.attempts, Math.min(attempt, 8));
    }
    assert.equal(calls, 4); assert.equal(store.get(f.p.id).requirements.length, 1);
    const changed = structuredClone(f.p); changed.sources.find(s => s.id === f.historical.id)!.text += "Changed history";
    assert.throws(() => replayAnswerGroup(answerGroupMaterials(changed, f.items), store.getJob(f.job.id).answerGroupWork!));
    const ordinary = new ProjectStore(":memory:");
    try {
      const { p, items } = fixture(ordinary, 2);
      const result = await new DiscoveryService(ordinary, { async analyze() { return { answerGroupBlocked: { reason: "Two actual human decisions conflict" } }; } })
        .analyze(p.id, p.revision, { answerGroup: true, submissionIDs: items.map(s => s.id) });
      assert.equal(answerGroupRecoveryPreview(p, result), undefined);
    } finally { ordinary.close(); }
  } finally { store.close(); }
});

test("explicit coordinator retry can spend the remaining source-recovery allowance without reviving its old blocker", async () => {
  const store = new ProjectStore(":memory:"); let workflow: ProjectWorkflow | undefined;
  try {
    const f = legacySourceBlock(store); let fail = true; const phases: string[] = [];
    workflow = new ProjectWorkflow(store, { async analyze(_p, { context }) {
      const phase = context.manifest.answerGroupStage?.phase;
      if (!phase) return context.manifest.refinementPair ? { ...empty(), resolutionCheck: { format: 1, outcome: "distinct", explanation: "Distinct fixture behaviors" } } : empty();
      phases.push(phase);
      if (fail) throw new Error("Synthetic interrupted repair preparation");
      return phase === "repair" ? { answerGroupRepair: output(f.items) } : { answerGroupCheck: { valid: true, reason: "Exact original support checked" } };
    } });
    workflow.configure(f.p.id, f.p.revision, store.workflow(f.p.id).settingsVersion, "recover-shared-sources");
    workflow.configure(f.p.id, f.p.revision, store.workflow(f.p.id).settingsVersion, "continue-continuous"); await workflow.wait(f.p.id);
    const stopped = store.jobs(f.p.id).filter(j => j.answerGroupWork).at(-1)!;
    assert.equal(stopped.status, "failed"); assert.equal(stopped.answerGroupWork!.attempts, 5); assert.deepEqual(phases, ["repair"]);
    fail = false;
    workflow.configure(f.p.id, f.p.revision, store.workflow(f.p.id).settingsVersion, "continue-continuous"); await workflow.wait(f.p.id);
    assert.deepEqual(phases, ["repair", "repair", "check"]);
    assert.ok(store.submissions(f.p.id).every(s => s.status === "completed"));
    const completed = store.jobs(f.p.id).find(j => j.answerGroupWork && j.status === "completed")!;
    assert.equal(completed.answerGroupWork!.receipts[f.work.receipts.length]!.attempt, 6);
    assert.deepEqual(completed.answerGroupWork!.receipts.slice(0, f.work.receipts.length), f.work.receipts);
  } finally { await workflow?.close(); store.close(); }
});

test("35 to 36 preserves the old blocker across reopen; explicit recovery survives portable adoption without another allowance", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "source-recovery-upgrade-")), path = join(directory, "state.sqlite");
  let store = new ProjectStore(path);
  try {
    const f = legacySourceBlock(store), original = structuredClone(f.job); store.close();
    const old = new Database(path), bytes = old.prepare("SELECT payload FROM jobs WHERE id = ?").get(f.job.id);
    old.exec("DELETE FROM migration_history WHERE version >= 36; PRAGMA user_version = 35"); old.close();
    for (let i = 0; i < 2; i++) {
      store = new ProjectStore(path); assert.deepEqual(store.getJob(f.job.id), original);
      const raw = new Database(path, { readonly: true }); assert.deepEqual(raw.prepare("SELECT payload FROM jobs WHERE id = ?").get(f.job.id), bytes); raw.close(); store.close();
    }
    store = new ProjectStore(path);
    assert.throws(() => store.recoverAnswerGroupSources(f.p.id, f.p.revision - 1, store.workflow(f.p.id).settingsVersion, f.job.id), /Project changed/);
    assert.deepEqual(store.getJob(f.job.id), original);
    store.recoverAnswerGroupSources(f.p.id, f.p.revision, store.workflow(f.p.id).settingsVersion, f.job.id);
    const granted = store.getJob(f.job.id); store.close();
    const corrupt = new Database(path); corrupt.exec("DELETE FROM migration_history WHERE version >= 36; PRAGMA user_version = 35");
    const future = { ...granted, answerGroupWork: { ...granted.answerGroupWork, sourceSupport: { ...granted.answerGroupWork!.sourceSupport, format: 2 } } };
    corrupt.prepare("UPDATE jobs SET payload = ? WHERE id = ?").run(JSON.stringify(future), f.job.id); corrupt.close();
    assert.throws(() => new ProjectStore(path));
    const restore = new Database(path); assert.equal(restore.pragma("user_version", { simple: true }), 35);
    assert.deepEqual(JSON.parse((restore.prepare("SELECT payload FROM jobs WHERE id = ?").get(f.job.id) as { payload: string }).payload), future);
    restore.prepare("UPDATE jobs SET payload = ? WHERE id = ?").run(JSON.stringify(granted), f.job.id); restore.close();
    store = new ProjectStore(path); assert.deepEqual(store.getJob(f.job.id), granted);
    const paused = await new DiscoveryService(store, { async analyze(_p, { context }) {
      assert.equal(context.manifest.answerGroupStage!.phase, "repair");
      return { answerGroupRepair: output(f.items) };
    } }, { stagedLimits: { requests: 1, durationMs: 60000 } }).analyze(f.p.id, f.p.revision, { answerGroup: true, submissionIDs: f.items.map(s => s.id) });
    assert.equal(paused.status, "interrupted", paused.diagnostic);
    assert.equal(paused.answerGroupWork!.receipts[f.work.receipts.length]!.attempt, 5);
    for (const item of f.items) { item.jobID = paused.id; item.status = "needs-attention"; store.saveSubmission(item); }
    const files = renderWorkspace(f.p, undefined, continuationState(f.p, store.jobs(f.p.id), store.submissions(f.p.id), revision => store.get(f.p.id, revision)));
    assert.equal(JSON.parse(files["state.json"]!).formatVersion, 17);
    const decoded = decodePortable(files, f.p.model); assert.ok(decoded.continuation.jobs.some(j => j.id === f.job.id));
    const downgrade = { ...files, "state.json": JSON.stringify({ ...JSON.parse(files["state.json"]!), formatVersion: 9 }) };
    assert.throws(() => decodePortable(downgrade, f.p.model), /format 10/);
    const missingParent = { ...files, "continuation.json": JSON.stringify({ ...JSON.parse(files["continuation.json"]!), jobs: decoded.continuation.jobs.filter(j => j.id !== f.job.id) }) };
    assert.throws(() => decodePortable(missingParent, f.p.model), /preserved grant/);
    const folder = join(directory, "clone");
    for (const [name, value] of Object.entries(files)) { const path = join(folder, ".reqwizit", name); mkdirSync(resolve(path, ".."), { recursive: true }); writeFileSync(path, value); }
    const clone = new ProjectStore(":memory:");
    try {
      const adopted = clone.openWorkspace(folder, f.p.model); let calls = 0;
      assert.equal(clone.getJob(paused.id).answerGroupWork!.sourceSupport!.recovery!.grantID, granted.answerGroupWork!.sourceSupport!.recovery!.grantID);
      const result = await new DiscoveryService(clone, { async analyze(_p, { context }) {
        calls++; assert.equal(context.manifest.answerGroupStage!.phase, "check");
        assert.ok([...context.manifest.includedIDs, ...context.manifest.omittedIDs].includes(f.historical.id));
        return { answerGroupCheck: { valid: true, reason: "Repaired draft checked with exact original support" } };
      } }).analyze(adopted.id, adopted.revision, { answerGroup: true, submissionIDs: f.items.map(s => s.id) });
      assert.equal(result.status, "completed", result.diagnostic); assert.equal(calls, f.work.batches.length);
      assert.deepEqual(result.answerGroupWork!.receipts.slice(0, paused.answerGroupWork!.receipts.length), paused.answerGroupWork!.receipts);
    } finally { clone.close(); }
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("recovery preserves bounded paid batches instead of pulling every background answer's question into each request", () => {
  const store = new ProjectStore(":memory:");
  try {
    const f = legacySourceBlock(store), project = structuredClone(f.p), background: { sourceID: string; questionID: string }[] = [];
    for (let i = 0; i < 10; i++) {
      const questionID = randomUUID(), sourceID = randomUUID(); background.push({ sourceID, questionID });
      project.questions.push({ id: questionID, epicID: "project", text: randomBytes(5000).toString("hex"), whyItMatters: "Saved background question",
        options: [{ label: "Yes", consequence: "Keep" }, { label: "No", consequence: "Change" }], status: "answered", sourceID });
      project.sources.push({ id: sourceID, kind: "answer", epicID: "project", questionID, text: randomBytes(700).toString("hex") });
    }
    const material = answerGroupMaterials(project, f.items), work = planAnswerGroup(material); delete work.sourceSupport;
    assert.ok(work.batches.length > 1); let draft: AnswerGroupDraft | undefined;
    for (let i = 0; i < work.batches.length; i++) {
      work.attempts = 1; draft = acceptAnswerGroup(material, work, draft, i ? { answerGroupKeep: true } : { answerGroupDraft: output(f.items) }, f.job).draft;
    }
    work.attempts = 1; acceptAnswerGroup(material, work, draft, { answerGroupCheck: { valid: false, reason: `Repair ${f.target.id}.` } }, f.job);
    const context = answerGroupContext(material, work, draft); work.attempts = 4;
    acceptAnswerGroup(material, work, draft, { answerGroupBlocked: { reason: `Missing original source ${f.historical.id} for ${f.target.id}.` } }, f.job);
    const parent = { ...f.job, answerGroupWork: work, context: context.manifest };
    const granted = authorizeAnswerGroupRecovery(material, work, parent, randomUUID()), repair = answerGroupContext(material, granted, draft);
    assert.ok(repair.manifest.characters < 96000); assert.ok(repair.manifest.includedIDs.includes(f.historical.id));
    assert.ok(background.some(({ sourceID, questionID }) => repair.manifest.includedIDs.includes(sourceID) && repair.manifest.omittedIDs.includes(questionID)));
    granted.attempts = 5; draft = acceptAnswerGroup(material, granted, draft, { answerGroupRepair: output(f.items) }, parent).draft;
    for (let i = 0; i < work.batches.length; i++) {
      const check = answerGroupContext(material, granted, draft); assert.ok(check.manifest.characters < 96000);
      assert.ok([...check.manifest.includedIDs, ...check.manifest.omittedIDs].includes(f.historical.id));
      granted.attempts = 1; acceptAnswerGroup(material, granted, draft, { answerGroupCheck: { valid: true, reason: "Fixture-only exact batch check" } }, parent);
    }
    assert.equal(answerGroupProgress(granted).phase, "complete");
  } finally { store.close(); }
});

test("source-recovery API is authenticated, revision/CAS checked, one-time and metadata-only", async () => {
  const store = new ProjectStore(":memory:"), f = legacySourceBlock(store); let calls = 0;
  const app = await startApp({ store, port: 0, adapter: { async analyze() { calls++; return empty(); } } });
  const headers = { "Content-Type": "application/json", "X-Reqwizit-Token": app.token, Origin: app.origin };
  const body = { revision: f.p.revision, version: store.workflow(f.p.id).settingsVersion, action: "recover-shared-sources" };
  const post = (value: unknown, selectedHeaders = headers) => fetch(`${app.origin}/api/projects/${f.p.id}/workflow`, { method: "POST", headers: selectedHeaders, body: JSON.stringify(value) });
  try {
    assert.equal((await post(body, { ...headers, "X-Reqwizit-Token": "wrong" })).status, 403);
    assert.equal((await post(body, { ...headers, Origin: "https://example.invalid" })).status, 403);
    assert.equal((await post({ ...body, revision: body.revision - 1 })).status, 409);
    assert.equal((await post({ ...body, version: body.version + 1 })).status, 409);
    const response = await post(body); assert.equal(response.status, 200);
    assert.equal(calls, 0); assert.equal(store.getJob(f.job.id).answerGroupWork!.attempts, 4);
    assert.equal((await post(body)).status, 409);
    const diagnostic = store.discoveryDiagnostics(f.p.id, [f.job.id]).runs[0]!;
    assert.equal(diagnostic.savedWork.additionalRecoveryRequestsGranted, 4);
    assert.ok(diagnostic.savedWork.originalSupportRecords! > 0);
  } finally { await app.close(); store.close(); }
});
function adapter(items: Submission[], seen: string[] = []): DiscoveryAdapter {
  return { async analyze(p, { context, research }) {
    assert.equal(research, false); const stage = context.manifest.answerGroupStage!;
    assert.ok(stage); assert.equal(context.manifest.characters, JSON.stringify(context.data).length); assert.ok(context.manifest.characters <= 96000);
    for (const s of items) assert.ok(context.manifest.includedIDs.includes(s.appliedSourceID!));
    for (const s of items) assert.ok(context.manifest.includedIDs.includes(s.input.type === "answer" ? s.input.questionID : ""));
    assert.equal(p.requirements.length, 0, "No partial requirements publish between reads/checks");
    seen.push(`${stage.phase}:${stage.step}`);
    return stage.phase === "check" ? { answerGroupCheck: { valid: true, reason: "All exact choices respect this batch's original constraints" } }
      : stage.step === 0 ? { answerGroupDraft: output(items) } : { answerGroupKeep: true };
  } };
}
test("new shared plans pack six bounded batches instead of nine, retaining a full evidence and verification pass", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const { p, items } = fixture(store, 5, true), seen: string[] = [];
    const m = answerGroupMaterials(p, items), planned = planAnswerGroup(m);
    const individual = items.reduce((n, s) => n + planSubmissionStages(submissionMaterials(p, s, {
      requiredEpicIDs: ["project"], recordIDs: [s.appliedSourceID!, s.input.type === "answer" ? s.input.questionID : ""], isolatedTask: true, submissionFollowup: true, expandMandatory: true,
    })).batches.length * 2, 0);
    assert.equal(planned.batches.length, 6); assert.equal(individual, 50, "Measured individual packing needs five read/check batches per answer, not the old nine");
    for (const batch of planned.batches) assert.ok(answerGroupContext(m, { ...planned, batches: [batch] }).manifest.characters + 24000 <= 96000);
    const sourceIDs = p.sources.map(s => s.id), originalInputs = items.map(s => s.input);
    const result = await new DiscoveryService(store, adapter(items, seen)).analyze(p.id, p.revision, { answerGroup: true, submissionIDs: items.map(s => s.id), research: false });
    assert.equal(result.status, "completed", result.diagnostic); assert.equal(seen.length, 10); assert.equal(result.discoveryMetrics!.requests.length, 10);
    assert.equal(store.get(p.id).requirements.length, 5); assert.ok(store.get(p.id).requirements.every(r => r.status === "accepted" && r.authority?.kind === "answer-derived"));
    assert.deepEqual(store.get(p.id).sources.map(s => s.id), sourceIDs); assert.deepEqual(store.submissions(p.id).map(s => s.input), originalInputs);
    assert.equal(store.execution(p.id).run, undefined);
    const report = store.discoveryDiagnostics(p.id, [result.id]).runs[0]!;
    assert.equal(report.policy, "exact-answer-group-v1"); assert.equal(report.savedWork.totalSteps, 7); assert.equal(report.savedWork.completedBatches, 7);
    assert.equal(report.savedWork.remainingSteps, 0); assert.ok(result.discoveryMetrics!.submissionLocalMs!.publication! >= 0);
    for (const phase of ["sharedReplay", "completionInputs", "reviewHistory", "reconciliation"] as const)
      assert.ok(result.discoveryMetrics!.publicationMs![phase]! >= 0, `Publication ${phase} is actually measured`);
    assert.deepEqual(store.discoveryDiagnostics(p.id, [result.id]).runs[0]!.measurements!.publicationMs, result.discoveryMetrics!.publicationMs);
  } finally { store.close(); }
});

test("a late rejected shared draft is repaired once, retains all paid reads and rechecks every batch before publication", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const { p, items } = fixture(store, 2, true), n = planAnswerGroup(answerGroupMaterials(p, items)).batches.length;
    const seen: string[] = []; let repaired = false, checks = 0;
    const result = await new DiscoveryService(store, { async analyze(_p, { context }) {
      const stage = context.manifest.answerGroupStage!; seen.push(`${stage.phase}:${stage.step}`);
      assert.equal(store.get(p.id).requirements.length, 0, "Rejected and partly checked drafts never publish");
      if (stage.phase === "repair") {
        assert.match(JSON.stringify(context.data), /cancellation restriction remains unchanged/);
        assert.match(discoveryPrompt(p, context, false), /Feedback is not a human decision/);
        repaired = true;
        return { answerGroupRepair: { ...output(items), analysis: { ...output(items).analysis, summary: "Corrected draft" } } };
      }
      if (stage.phase === "check") return { answerGroupCheck: { valid: repaired || ++checks !== 3, reason: "cancellation restriction remains unchanged" } };
      return stage.step ? { answerGroupKeep: true } : { answerGroupDraft: output(items) };
    } }).analyze(p.id, p.revision, { answerGroup: true, submissionIDs: items.map(s => s.id), research: false });
    assert.equal(result.status, "completed", result.diagnostic);
    assert.equal(seen.filter(s => s.startsWith("read:")).length, n);
    const restart = seen.indexOf(`repair:${n}`) + 1;
    assert.ok(restart > 0); assert.ok(seen.slice(restart).length > 1);
    assert.ok(seen.slice(restart).every(stage => stage === `check:${n}`));
    assert.equal(answerGroupProgress(result.answerGroupWork!).repairs, 1);
    assert.equal(result.answerGroupWork!.receipts.filter(r => "answerGroupCheck" in r.response && !r.response.answerGroupCheck.valid).length, 1);
    assert.equal(store.get(p.id).requirements.length, 2);
    assert.equal(store.discoveryDiagnostics(p.id, [result.id]).runs[0]!.savedWork.completedBatches, n + 1);
  } finally { store.close(); }
});

test("repair can reconcile an unchanged existing acceptance scenario using the original answer, without dropping the other answer", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const { p, items } = fixture(store, 2, false, index => index === 0 ? "The waiting person can cancel their own waiting request." : "Keep the usable route available.", true);
    const target = p.requirements[0]!;
    const repaired = answerGroupDraftSchema.parse(output(items));
    repaired.analysis.specificationUpdates!.changes.push({ type: "revise", requirementID: target.id, sourceIDs: [items[0]!.appliedSourceID!],
      statement: target.statement, rationale: "Preserve the original rule with the explicit cancellation choice",
      acceptance: ["Remain waiting unless approval is withdrawn, the waiting person cancels, or disconnection cancels it"], reason: "Incorporate the saved human cancellation answer" });
    let fixed = false;
    const result = await new DiscoveryService(store, { async analyze(_p, { context }) {
      const phase = context.manifest.answerGroupStage!.phase;
      if (phase === "repair") {
        assert.ok(context.manifest.includedIDs.includes(target.id)); assert.ok(context.manifest.includedIDs.includes(p.sources[0]!.id));
        fixed = true; return { answerGroupRepair: repaired };
      }
      return phase === "check" ? { answerGroupCheck: { valid: fixed, reason: "The cancellation draft must also update the existing waiting restriction" } }
        : { answerGroupDraft: output(items) };
    } }).analyze(p.id, p.revision, { answerGroup: true, submissionIDs: items.map(s => s.id) });
    assert.equal(result.status, "completed", result.diagnostic);
    const updated = store.get(p.id).requirements.find(r => r.id === target.id)!;
    assert.match(updated.acceptance[0]!, /waiting person cancels/); assert.equal(updated.status, "accepted");
    assert.ok(store.get(p.id).requirements.some(r => r.sourceIDs.includes(items[1]!.appliedSourceID!)));
    assert.deepEqual(store.submissions(p.id).map(s => s.input), items.map(s => s.input));
  } finally { store.close(); }
});

test("malformed repair attempts keep the rejected receipt and exhaust the same four-attempt step, without regrouping", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const { p, items } = fixture(store, 2); let calls = 0;
    const service = new DiscoveryService(store, { async analyze(_p, { context }) {
      calls++; const phase = context.manifest.answerGroupStage!.phase;
      return phase === "read" ? { answerGroupDraft: output(items) } : phase === "check"
        ? { answerGroupCheck: { valid: false, reason: "Repair the incomplete draft" } } : { answerGroupRepair: { ...output(items), answers: [] } };
    } });
    let last: Awaited<ReturnType<DiscoveryService["analyze"]>> | undefined;
    for (let i = 0; i < 4; i++) {
      last = await service.analyze(p.id, p.revision, { answerGroup: true, submissionIDs: items.map(s => s.id) });
      assert.equal(last.status, "failed"); assert.equal(last.answerGroupWork!.attempts, Math.min(i + 2, 4));
      assert.equal(last.answerGroupWork!.receipts.length, 2); assert.equal(answerGroupProgress(last.answerGroupWork!).repairs, 0);
    }
    assert.equal(calls, 5); assert.equal(store.get(p.id).requirements.length, 0);
    assert.match(last!.diagnostic!, /four-request limit/);
    await assert.rejects(service.analyze(p.id, p.revision, { submissionIDs: [items[0]!.id], isolatedTask: true }), /must continue together/);
  } finally { store.close(); }
});

test("repair keeps exact-source authorization, feature scope and frozen-check gates; failed repairs cannot erase the rejection", () => {
  const store = new ProjectStore(":memory:");
  try {
    const { p, items } = fixture(store, 2), material = answerGroupMaterials(p, items), work = planAnswerGroup(material);
    assert.equal(answerGroupStageResponseSchema("check", []).safeParse({ answerGroupRepair: output(items) }).success, false);
    assert.equal(answerGroupStageResponseSchema("repair", []).safeParse({ answerGroupRepair: output(items) }).success, true);
    assert.equal(answerGroupStageResponseSchema("repair", []).safeParse({ answerGroupKeep: true }).success, false);
    const job = store.beginJob(p.id, p.revision).job; work.attempts = 1;
    const read = acceptAnswerGroup(material, work, undefined, { answerGroupDraft: output(items) }, job); work.attempts = 1;
    acceptAnswerGroup(material, work, read.draft, { answerGroupCheck: { valid: false, reason: "Exact draft conflict" } }, job);
    const original = structuredClone(work); work.attempts = 2;
    for (const raw of [
      { answerGroupKeep: true }, { answerGroupCheck: { valid: true, reason: "Skip correction" } }, { answerGroupDraft: output(items) },
      { answerGroupRepair: { ...output(items), analysis: { ...output(items).analysis, requirements: [{ ...output(items).analysis.requirements[0]!, epicID: "inbox" }] } } },
      { answerGroupRepair: { ...output(items), analysis: { ...output(items).analysis, requirements: [{ ...output(items).analysis.requirements[0]!, sourceIDs: ["guessed-source"] }] } } },
    ]) {
      assert.throws(() => acceptAnswerGroup(material, work, read.draft, raw, job));
      assert.deepEqual(work.receipts, original.receipts); assert.equal(answerGroupProgress(work).phase, "repair");
    }
    const next = acceptAnswerGroup(material, work, read.draft, { answerGroupRepair: output(items) }, job);
    assert.equal(answerGroupProgress(work).phase, "check"); assert.deepEqual(replayAnswerGroup(material, work).draft, next.draft);
    const forged = structuredClone(work); forged.receipts[2]!.response = { answerGroupCheck: { valid: true, reason: "Pretend repair was a passed check" } };
    assert.throws(() => replayAnswerGroup(material, forged));
    assert.equal(store.get(p.id).requirements.length, 0);
  } finally { store.close(); }
});

test("paid exact same-batch supplemental evidence survives repair while its old verdict is invalidated", () => {
  const store = new ProjectStore(":memory:");
  try {
    const { p, items } = fixture(store, 2, true), material = answerGroupMaterials(p, items), work = planAnswerGroup(material);
    const job = store.beginJob(p.id, p.revision).job; let draft;
    for (let i = 0; i < work.batches.length; i++) {
      work.attempts = 1;
      draft = acceptAnswerGroup(material, work, draft, i ? { answerGroupKeep: true } : { answerGroupDraft: output(items) }, job).draft;
    }
    const missing = answerGroupContext(material, work, draft).manifest.omittedIDs[0]!;
    assert.ok(missing); work.attempts = 1;
    acceptAnswerGroup(material, work, draft, { answerGroupEvidence: { recordIDs: [missing] } }, job); work.attempts = 2;
    acceptAnswerGroup(material, work, draft, { answerGroupCheck: { valid: false, reason: "Incomplete draft against loaded evidence" } }, job);
    assert.ok(answerGroupContext(material, work, draft).manifest.includedIDs.includes(missing)); work.attempts = 3;
    draft = acceptAnswerGroup(material, work, draft, { answerGroupRepair: output(items) }, job).draft;
    assert.ok(answerGroupContext(material, work, draft).manifest.includedIDs.includes(missing));
    assert.equal(answerGroupProgress(work).completed, work.batches.length);
    assert.deepEqual(replayAnswerGroup(material, work).draft, draft);
  } finally { store.close(); }
});

test("two unsuccessful repairs stop with original answers and all rejected versions retained; Continue cannot renew the repair limit", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const { p, items } = fixture(store, 2); let calls = 0;
    const service = new DiscoveryService(store, { async analyze(_p, { context }) {
      calls++; const phase = context.manifest.answerGroupStage!.phase;
      return phase === "check" ? { answerGroupCheck: { valid: false, reason: "The draft still contradicts the answer" } }
        : phase === "repair" ? { answerGroupRepair: output(items) } : { answerGroupDraft: output(items) };
    } });
    const first = await service.analyze(p.id, p.revision, { answerGroup: true, submissionIDs: items.map(s => s.id), research: false });
    assert.equal(first.status, "failed"); assert.match(first.diagnostic!, /two-repair limit/); assert.equal(calls, 6);
    assert.equal(answerGroupProgress(first.answerGroupWork!).repairs, 2); assert.equal(store.get(p.id).requirements.length, 0);
    const again = await service.analyze(p.id, p.revision, { answerGroup: true, submissionIDs: items.map(s => s.id), research: false });
    assert.equal(again.status, "failed"); assert.equal(calls, 6); assert.deepEqual(again.answerGroupWork, first.answerGroupWork);
    assert.equal(store.discoveryDiagnostics(p.id, [again.id]).runs[0]!.savedWork.phase, "repair");
  } finally { store.close(); }
});

test("explicit coordinator continuation recovers a saved rejected draft even with the historical completed-input marker", async () => {
  const store = new ProjectStore(":memory:"); let workflow: ProjectWorkflow | undefined;
  try {
    const { p, items } = fixture(store, 2), phases: string[] = []; let permitRepair = false;
    workflow = new ProjectWorkflow(store, { async analyze(_p, { context }) {
      const phase = context.manifest.answerGroupStage?.phase;
      if (!phase) return context.manifest.refinementPair ? { ...empty(), resolutionCheck: { format: 1, outcome: "distinct", explanation: "Fixture answers describe distinct original behaviors" } } : empty();
      phases.push(phase);
      if (phase === "repair" && !permitRepair) throw new Error("Simulated repair interruption");
      return phase === "read" ? { answerGroupDraft: output(items) } : phase === "repair" ? { answerGroupRepair: output(items) }
        : { answerGroupCheck: { valid: permitRepair, reason: "The original restriction needs a draft correction" } };
    } });
    workflow.configure(p.id, p.revision, store.workflow(p.id).settingsVersion, "continue-continuous"); await workflow.wait(p.id);
    const failed = store.jobs(p.id).find(j => j.answerGroupWork)!;
    assert.equal(failed.status, "failed"); assert.deepEqual(phases, ["read", "check", "repair"]);
    const legacy = store.workflow(p.id); assert.equal(legacy.current!.kind, "input");
    legacy.current!.completed = true; store.saveWorkflow(p.id, legacy);
    permitRepair = true;
    workflow.configure(p.id, store.projectRevision(p.id), store.workflow(p.id).settingsVersion, "continue-continuous"); await workflow.wait(p.id);
    assert.deepEqual(phases, ["read", "check", "repair", "repair", "check"]);
    assert.ok(store.submissions(p.id).every(s => s.status === "completed"), JSON.stringify(store.submissions(p.id).map(s => ({ status: s.status, diagnostic: s.diagnostic }))));
    assert.equal(store.get(p.id).requirements.length, 2); assert.deepEqual(store.getJob(failed.id), failed);
  } finally { await workflow?.close(); store.close(); }
});

test("34 to 35 reopens a historically rejected group unchanged, then explicit repair survives cancellation and a portable clone", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "shared-repair-upgrade-")), path = join(directory, "state.sqlite");
  let store = new ProjectStore(path);
  try {
    const { p, items } = fixture(store, 2), m = answerGroupMaterials(p, items), w = planAnswerGroup(m);
    const job = store.beginJob(p.id, p.revision).job; store.claimJob(job.id, Date.now() + 60000);
    const readContext = answerGroupContext(m, w); w.attempts = 1;
    let state = acceptAnswerGroup(m, w, undefined, { answerGroupDraft: output(items) }, job);
    store.checkpointAnswerGroup(job.id, w, readContext.manifest);
    const checkContext = answerGroupContext(m, w, state.draft); w.attempts = 1;
    state = acceptAnswerGroup(m, w, state.draft, { answerGroupCheck: { valid: false, reason: "Original cancellation scenario was not updated" } }, job);
    store.checkpointAnswerGroup(job.id, w, checkContext.manifest);
    store.failJob(job.id, "failed", "Shared answers need review: Original cancellation scenario was not updated");
    for (const item of items) { item.jobID = job.id; item.status = "needs-attention"; store.saveSubmission(item); }
    const original = store.getJob(job.id); store.close();
    const db = new Database(path), bytes = db.prepare("SELECT payload FROM jobs WHERE id = ?").get(job.id);
    db.exec("DELETE FROM migration_history WHERE version >= 35; PRAGMA user_version = 34"); db.close();
    for (let i = 0; i < 2; i++) {
      store = new ProjectStore(path); assert.deepEqual(store.getJob(job.id), original);
      const check = new Database(path, { readonly: true }); assert.deepEqual(check.prepare("SELECT payload FROM jobs WHERE id = ?").get(job.id), bytes); check.close();
      store.close();
    }
    const futureDB = new Database(path); futureDB.exec("DELETE FROM migration_history WHERE version >= 35; PRAGMA user_version = 34");
    const future = { ...original, answerGroupWork: { ...original.answerGroupWork, format: 2 } };
    futureDB.prepare("UPDATE jobs SET payload = ? WHERE id = ?").run(JSON.stringify(future), job.id); futureDB.close();
    assert.throws(() => new ProjectStore(path));
    const restore = new Database(path); assert.equal(restore.pragma("user_version", { simple: true }), 34);
    assert.deepEqual(JSON.parse((restore.prepare("SELECT payload FROM jobs WHERE id = ?").get(job.id) as { payload: string }).payload), future);
    restore.prepare("UPDATE jobs SET payload = ? WHERE id = ?").run(JSON.stringify(original), job.id); restore.close();
    store = new ProjectStore(path); let calls = 0; const controller = new AbortController();
    const stopped = await new DiscoveryService(store, { async analyze(_p, { context }) {
      calls++; assert.equal(context.manifest.answerGroupStage!.phase, "repair");
      controller.abort(); return { answerGroupRepair: output(items) };
    } }).analyze(p.id, p.revision, { answerGroup: true, submissionIDs: items.map(s => s.id), signal: controller.signal });
    assert.equal(stopped.status, "cancelled"); assert.equal(calls, 1); assert.equal(stopped.answerGroupWork!.attempts, 2);
    assert.deepEqual(stopped.answerGroupWork!.receipts, original.answerGroupWork!.receipts);
    for (const item of items) { item.jobID = stopped.id; store.saveSubmission(item); }
    const recheckController = new AbortController();
    const checking = await new DiscoveryService(store, { async analyze(_p, { context }) {
      if (context.manifest.answerGroupStage!.phase === "repair") return { answerGroupRepair: output(items) };
      recheckController.abort(); return { answerGroupCheck: { valid: true, reason: "Late canceled check must not publish" } };
    } }).analyze(p.id, p.revision, { answerGroup: true, submissionIDs: items.map(s => s.id), signal: recheckController.signal });
    assert.equal(checking.status, "cancelled"); assert.equal(answerGroupProgress(checking.answerGroupWork!).repairs, 1);
    for (const item of items) { item.jobID = checking.id; store.saveSubmission(item); }
    const files = renderWorkspace(p, undefined, continuationState(p, store.jobs(p.id), store.submissions(p.id), revision => store.get(p.id, revision)));
    const decoded = decodePortable(files, p.model);
    assert.deepEqual(decoded.continuation.jobs.find(j => j.id === checking.id)!.answerGroupWork, checking.answerGroupWork);
    const folder = join(directory, "clone");
    for (const [name, value] of Object.entries(files)) { const path = join(folder, ".reqwizit", name); mkdirSync(resolve(path, ".."), { recursive: true }); writeFileSync(path, value); }
    const clone = new ProjectStore(":memory:");
    try {
      const adopted = clone.openWorkspace(folder, p.model); let checks = 0;
      const result = await new DiscoveryService(clone, { async analyze(_p, { context }) {
        assert.equal(context.manifest.answerGroupStage!.phase, "check"); checks++;
        return { answerGroupCheck: { valid: true, reason: "Repaired draft checked against original evidence" } };
      } }).analyze(adopted.id, adopted.revision, { answerGroup: true, submissionIDs: items.map(s => s.id) });
      assert.equal(result.status, "completed", result.diagnostic); assert.equal(checks, 1);
      assert.deepEqual(result.answerGroupWork!.receipts.slice(0, 3), checking.answerGroupWork!.receipts);
    } finally { clone.close(); }
    const phases: string[] = [];
    const completed = await new DiscoveryService(store, { async analyze(_p, { context }) {
      const phase = context.manifest.answerGroupStage!.phase; phases.push(phase);
      return phase === "repair" ? { answerGroupRepair: output(items) } : { answerGroupCheck: { valid: true, reason: "Corrected against exact original evidence" } };
    } }).analyze(p.id, p.revision, { answerGroup: true, submissionIDs: items.map(s => s.id) });
    assert.equal(completed.status, "completed", completed.diagnostic); assert.deepEqual(phases, ["check"]);
    assert.deepEqual(completed.answerGroupWork!.receipts.slice(0, 2), original.answerGroupWork!.receipts);
    assert.deepEqual(store.getJob(job.id), original);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

for (const count of [2, 3]) test(`queue explains grouping selection for ${count} answers across two features and finds a later eligible pair`, async () => {
  const store = new ProjectStore(":memory:"); let workflow: ProjectWorkflow | undefined;
  try {
    const { p: initial, items } = fixture(store, count);
    const p = store.organize(initial.id, initial.revision, [{ type: "move", recordID: initial.questions[0]!.id, epicID: "inbox" }]);
    workflow = new ProjectWorkflow(store, { async analyze(project, { context }) {
      if (context.manifest.answerGroupStage) {
        return context.manifest.answerGroupStage.phase === "check" ? { answerGroupCheck: { valid: true, reason: "Exact human sources retained" } }
          : { answerGroupDraft: { analysis: empty(), answers: context.manifest.submissionIDs!.map(submissionID => ({ submissionID, outcome: "no-change", explanation: "Original source retained" })) } };
      }
      if (context.manifest.submissionIDs?.length) return empty();
      return { ...empty(), questions: [{ epicID: "project", text: "A new decision for the next collection?", whyItMatters: "Fixture ends at a decision",
        evidenceIDs: [project.sources[0]!.id], options: [{ label: "Yes", consequence: "Keep" }, { label: "No", consequence: "Change" }] }] };
    } });
    workflow.configure(p.id, store.projectRevision(p.id), store.workflow(p.id).settingsVersion, "continue-continuous"); await workflow.wait(p.id);
    const jobs = store.jobs(p.id).filter(j => j.context?.submissionIDs?.length);
    assert.equal(jobs.length, count === 3 ? 2 : 1); assert.ok(store.submissions(p.id).every(s => s.status === "completed"));
    const first = jobs[0]!, selection = store.discoveryDiagnostics(p.id, [first.id]).runs[0]!.measurements!.answerIntegration!;
    assert.equal(selection.reason, "shared");
    assert.equal(selection.selectedResponses, count); assert.equal(selection.groupedAnswers, 2);
    if (count === 3) assert.deepEqual(first.context!.submissionIDs, items.slice(1).map(s => s.id));
    if (count === 3) assert.equal(jobs[1]!.discoveryMetrics!.answerIntegration!.reason, "single-answer");
    else assert.deepEqual(first.answerGroupWork!.featurePolicy, { format: 1, epicIDs: ["inbox", "project"] });
    const portable = continuationState(store.get(p.id), store.jobs(p.id), store.submissions(p.id), revision => store.get(p.id, revision));
    assert.ok(!JSON.stringify(portable).includes("answerIntegration"));
  } finally { await workflow?.close(); store.close(); }
});

test("shared preflight rejects scope/feature/permission mismatches and preserves paid individual work", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const { p, items } = fixture(store, 2);
    for (const changed of [
      { ...items[1]!, research: true }, { ...items[1]!, conflict: true }, { ...items[1]!, archivedAt: "2026-11-06" },
      { ...items[1]!, input: { ...items[1]!.input, type: "note", text: "Not an answer", epicID: "project" } },
      { ...items[1]!, answerScope: { format: 1, questionID: p.questions[1]!.id, requirementIDs: ["foreign"] } },
    ]) assert.throws(() => answerGroupMaterials(p, [items[0]!, changed as Submission]));
    const foreign = structuredClone(p); foreign.questions[1]!.epicID = "inbox";
    assert.deepEqual(answerGroupMaterials(foreign, items).epicIDs, ["inbox", "project"]);
    assert.throws(() => answerGroupMaterials(p, [items[0]!, items[0]!]));
    const individual = await new DiscoveryService(store, { async analyze() { return empty(); } }).analyze(p.id, p.revision,
      { isolatedTask: true, submissionIDs: [items[0]!.id], recordIDs: [items[0]!.appliedSourceID!, p.questions[0]!.id], research: false });
    assert.equal(individual.status, "completed"); const current = store.get(p.id); let calls = 0;
    const grouped = await new DiscoveryService(store, { async analyze() { calls++; return {}; } }).analyze(p.id, current.revision,
      { answerGroup: true, submissionIDs: items.map(s => s.id), research: false });
    assert.equal(grouped.status, "failed"); assert.equal(calls, 0); assert.match(grouped.diagnostic!, /cannot be regrouped/);
    assert.deepEqual(store.getJob(individual.id), individual);
  } finally { store.close(); }
});

test("shared drafts reject missing/extra answer receipts, invented references, foreign authority and check rewrites atomically", () => {
  const store = new ProjectStore(":memory:");
  try {
    const { p, items } = fixture(store, 2), m = answerGroupMaterials(p, items), original = planAnswerGroup(m);
    const job = store.beginJob(p.id, p.revision).job;
    for (const value of [
      { ...output(items), answers: output(items).answers.slice(1) },
      { ...output(items), answers: [...output(items).answers, output(items).answers[0]] },
      { ...output(items), answers: output(items).answers.map(a => ({ ...a, submissionID: randomUUID() })) },
      { ...output(items), analysis: { ...output(items).analysis, goals: ["Unauthorized goal"] } },
      { ...output(items), analysis: { ...output(items).analysis, requirements: [{ ...output(items).analysis.requirements[0]!, sourceIDs: ["foreign"] }] } },
      { ...output(items), analysis: { ...output(items).analysis, specificationUpdates: { format: 1, changes: [{ type: "activate", requirementID: "new:answer-0", sourceIDs: [p.sources[0]!.id], reason: "Wrong authorization" }] } } },
    ]) {
      const work = structuredClone(original); work.attempts = 1;
      assert.throws(() => acceptAnswerGroup(m, work, undefined, { answerGroupDraft: value }, job)); assert.deepEqual(work.receipts, []);
    }
    const w = structuredClone(original); w.attempts = 1; const next = acceptAnswerGroup(m, w, undefined, { answerGroupDraft: output(items) }, job);
    assert.equal(answerGroupProgress(w).phase, "check"); w.attempts = 1;
    assert.throws(() => acceptAnswerGroup(m, w, next.draft, { answerGroupDraft: output(items) }, job), /cannot rewrite/);
    const bad = structuredClone(w); bad.receipts[0]!.contextKey = "0".repeat(64); assert.throws(() => replayAnswerGroup(m, bad), /receipt/);
    const omitted = structuredClone(w); omitted.batches[0]!.pop(); assert.throws(() => replayAnswerGroup(m, omitted), /inputs changed/);
    assert.throws(() => answerGroupWorkSchema.parse({ ...w, format: 2 })); assert.deepEqual(store.get(p.id), p);
  } finally { store.close(); }
});

for (const outcome of ["malformed", "conflict", "cancelled", "stale", "wrong-model", "research"] as const) test(`shared ${outcome} response retains spent work without partial publication or automatic retry`, async () => {
  const store = new ProjectStore(":memory:"), controller = new AbortController();
  try {
    const { p, items } = fixture(store, 2); let calls = 0;
    const service = new DiscoveryService(store, { async analyze(_p, options) {
      calls++;
      if (outcome === "cancelled") { controller.abort(); return { answerGroupDraft: output(items) }; }
      if (outcome === "stale") store.note(p.id, store.projectRevision(p.id), "A new decision arrived", "project");
      if (outcome === "wrong-model") { try { options.onTelemetry({ actualModel: { providerID: "openai", modelID: "foreign" }, usage: null, runtimeReportedCost: null }); } catch {} }
      if (outcome === "research") { try { options.onResearch([{} as never]); } catch {} }
      if (outcome === "malformed") return { notAResponse: true };
      if (options.context.manifest.answerGroupStage!.phase === "check") return { answerGroupCheck: { valid: false, reason: "A genuine conflicting human choice remains unresolved" } };
      if (options.context.manifest.answerGroupStage!.phase === "repair") return { answerGroupBlocked: { reason: "Which original human rule should apply? The saved decisions are genuinely conflicting." } };
      return { answerGroupDraft: output(items) };
    } });
    const first = await service.analyze(p.id, p.revision, { answerGroup: true, submissionIDs: items.map(s => s.id), research: false, signal: controller.signal });
    assert.equal(first.status, outcome === "cancelled" ? "cancelled" : outcome === "stale" ? "stale" : "failed");
    assert.equal(store.get(p.id).requirements.length, 0); assert.ok(first.answerGroupWork);
    if (outcome === "stale") { assert.equal(first.answerGroupWork.receipts.length, 1); assert.equal(first.answerGroupWork.attempts, 0); }
    else if (outcome !== "conflict") { assert.equal(first.answerGroupWork.receipts.length, 0); assert.equal(first.answerGroupWork.attempts, 1); }
    if (outcome === "conflict") {
      const used = calls; const again = await service.analyze(p.id, p.revision, { answerGroup: true, submissionIDs: items.map(s => s.id), research: false });
      assert.equal(again.status, "failed"); assert.equal(calls, used, "A saved semantic rejection must not retry unchanged");
    }
  } finally { store.close(); }
});

test("four malformed shared attempts survive continuation and cannot become fresh individual allowances", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const { p, items } = fixture(store, 2); let calls = 0;
    const service = new DiscoveryService(store, { async analyze() { calls++; return { invalid: true }; } });
    let last;
    for (let attempt = 1; attempt <= 5; attempt++) {
      last = await service.analyze(p.id, p.revision, { answerGroup: true, submissionIDs: items.map(s => s.id), research: false });
      assert.equal(last.status, "failed"); assert.equal(last.answerGroupWork!.attempts, Math.min(attempt, 4));
    }
    assert.equal(calls, 4); assert.equal(store.get(p.id).requirements.length, 0);
    await assert.rejects(service.analyze(p.id, p.revision, { isolatedTask: true, submissionIDs: [items[0]!.id], research: false }), /must continue together/);
    assert.equal(calls, 4);
  } finally { store.close(); }
});

test("shared saved stages survive repeated reopen, future-format rollback and actual portable decoding without replay", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true }); const directory = mkdtempSync(join(root, "shared-answers-")), path = join(directory, "state.sqlite");
  let store = new ProjectStore(path);
  try {
    const { p, items } = fixture(store, 2, true);
    retainLegacyGroupPlan(store, p, items);
    const job = store.beginJob(p.id, p.revision).job; store.claimJob(job.id, Date.now() + 60000);
    const paused = await runAnswerGroup(store, adapter(items), p, job, items, { signal: new AbortController().signal, limits: { requests: 1, durationMs: 60000 } });
    assert.equal(paused.status, "interrupted"); assert.equal(paused.answerGroupWork!.receipts.length, 1);
    for (const item of items) { item.status = "needs-attention"; item.jobID = job.id; store.saveSubmission(item); }
    const original = store.getJob(job.id); store.close();
    const db = new Database(path); db.exec("DELETE FROM migration_history WHERE version >= 32; PRAGMA user_version = 31");
    const future = { ...original, answerGroupWork: { ...original.answerGroupWork, format: 2 } };
    db.prepare("UPDATE jobs SET payload = ? WHERE id = ?").run(JSON.stringify(future), job.id); db.close();
    assert.throws(() => new ProjectStore(path));
    const repair = new Database(path); assert.equal(repair.pragma("user_version", { simple: true }), 31);
    assert.deepEqual(JSON.parse((repair.prepare("SELECT payload FROM jobs WHERE id = ?").get(job.id) as { payload: string }).payload), future);
    repair.prepare("UPDATE jobs SET payload = ? WHERE id = ?").run(JSON.stringify(original), job.id); repair.close();
    for (let reopen = 0; reopen < 2; reopen++) { store = new ProjectStore(path); assert.deepEqual(store.getJob(job.id), original); store.close(); }
    store = new ProjectStore(path);
    const files = renderWorkspace(p, undefined, continuationState(p, store.jobs(p.id), store.submissions(p.id), revision => store.get(p.id, revision)));
    assert.equal(JSON.parse(files["state.json"]!).formatVersion, 35);
    const imported = decodePortable(files, p.model);
    assert.deepEqual(imported.continuation.jobs.find(j => j.id === job.id)!.answerGroupWork, original.answerGroupWork);
    const older = { ...files, "state.json": JSON.stringify({ ...JSON.parse(files["state.json"]!), formatVersion: 8 }) };
    assert.throws(() => decodePortable(older, p.model), /format 35/);
    const folder = join(directory, "clone");
    for (const [name, value] of Object.entries(files)) { const path = join(folder, ".reqwizit", name); mkdirSync(resolve(path, ".."), { recursive: true }); writeFileSync(path, value); }
    const clone = new ProjectStore(":memory:");
    try {
      const adopted = clone.openWorkspace(folder, { ...p.model, connectionID: "explicit-clone-account" });
      const calls: string[] = [];
      assert.deepEqual(clone.getJob(job.id).answerGroupWork, original.answerGroupWork);
      const completed = await new DiscoveryService(clone, adapter(items, calls)).analyze(adopted.id, adopted.revision,
        { answerGroup: true, submissionIDs: items.map(s => s.id), research: false });
      assert.equal(completed.status, "completed", completed.diagnostic);
      assert.equal(calls.length, paused.answerGroupWork!.batches.length - 1 + completed.answerGroupWork!.receipts.filter(r => "answerGroupCheck" in r.response).length, "A real clone retains paid shared reads under an explicitly selected connection");
      assert.deepEqual(completed.answerGroupWork!.receipts[0], original.answerGroupWork!.receipts[0]);
    } finally { clone.close(); }
    const seen: string[] = [], next = await new DiscoveryService(store, adapter(items, seen)).analyze(p.id, p.revision,
      { answerGroup: true, submissionIDs: items.map(s => s.id), research: false });
    assert.equal(next.status, "completed", next.diagnostic); assert.equal(seen.length, paused.answerGroupWork!.batches.length - 1 + next.answerGroupWork!.receipts.filter(r => "answerGroupCheck" in r.response).length);
    assert.deepEqual(next.answerGroupWork!.receipts[0], original.answerGroupWork!.receipts[0]);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("shared supplemental evidence loads are retained exactly, cannot repeat already loaded IDs, and must fit jointly", () => {
  const store = new ProjectStore(":memory:");
  try {
    const { p, items } = fixture(store, 2, true), m = answerGroupMaterials(p, items), w = planAnswerGroup(m);
    const job = store.beginJob(p.id, p.revision).job;
    const context = answerGroupContext(m, w), id = context.manifest.omittedIDs[0]!; assert.ok(id);
    w.attempts = 1; acceptAnswerGroup(m, w, undefined, { answerGroupEvidence: { recordIDs: [id] } }, job);
    assert.equal(answerGroupProgress(w).completed, 0); assert.ok(answerGroupContext(m, w).manifest.includedIDs.includes(id));
    w.attempts = 2;
    assert.throws(() => acceptAnswerGroup(m, w, undefined, { answerGroupEvidence: { recordIDs: [id] } }, job), /already loaded/);
    assert.equal(replayAnswerGroup(m, w).draft, undefined); assert.equal(w.receipts.length, 1);
    const changed = structuredClone(p); changed.sources.find(s => s.id === id)!.text += "A different human decision";
    assert.throws(() => replayAnswerGroup(answerGroupMaterials(changed, items), w), /inputs changed/);
    // A whole record fits its own planned batch, but cannot be silently split or
    // truncated to satisfy an indispensable joint comparison with the first batch.
    const larger = structuredClone(p), largeID = randomUUID();
    larger.sources.push({ id: largeID, kind: "note", epicID: "project", text: randomBytes(30000).toString("hex") });
    const joint = answerGroupMaterials(larger, items), planned = planAnswerGroup(joint);
    planned.attempts = 1;
    acceptAnswerGroup(joint, planned, undefined, { answerGroupEvidence: { recordIDs: [largeID] } }, job);
    assert.throws(() => answerGroupContext(joint, planned), /bounded input budget/);
  } finally { store.close(); }
});

test("each shared request advertises only missing original lookup IDs, refreshing after a paid load without changing context keys", () => {
  const store = new ProjectStore(":memory:");
  try {
    const { p, items } = fixture(store, 2, true), m = answerGroupMaterials(p, items), w = planAnswerGroup(m);
    const job = store.beginJob(p.id, p.revision).job, original = answerGroupContext(m, w), frozen = structuredClone(original);
    for (const phase of ["read", "check", "repair"] as const) {
      const inventory = answerGroupLookupInventory(original), schema = answerGroupStageResponseSchema(phase, inventory.requestableIDs);
      assert.equal(schema.safeParse({ answerGroupEvidence: { recordIDs: [inventory.loadedIDs[0]!] } }).success, false);
      assert.equal(schema.safeParse({ answerGroupEvidence: { recordIDs: [inventory.requestableIDs[0]!] } }).success, true);
      assert.equal(schema.safeParse({ answerGroupEvidence: { recordIDs: ["0"] } }).success, false, "Identifier-table indexes are not original IDs");
      assert.equal(schema.safeParse({ answerGroupEvidence: { recordIDs: [randomUUID()] } }).success, false);
      assert.equal(answerGroupStageResponseSchema(phase, []).safeParse({ answerGroupEvidence: { recordIDs: [inventory.requestableIDs[0]!] } }).success, false);
    }
    const missing = original.manifest.omittedIDs[0]!; w.attempts = 1;
    acceptAnswerGroup(m, w, undefined, { answerGroupEvidence: { recordIDs: [missing] } }, job);
    const loaded = answerGroupContext(m, w), inventory = answerGroupLookupInventory(loaded);
    assert.ok(inventory.loadedIDs.includes(missing)); assert.ok(!inventory.requestableIDs.includes(missing));
    assert.equal(answerGroupStageResponseSchema("read", inventory.requestableIDs).safeParse({ answerGroupEvidence: { recordIDs: [missing] } }).success, false);
    const prompt = discoveryPrompt(p, loaded, false);
    assert.match(prompt, /availableEvidenceIDs is the overall original task inventory, NOT a list of missing records/);
    assert.match(prompt, /never integer identifierTable indexes/);
    const schemaText = prompt.split("\nSchema: ")[1]!.split("\nWorking evidence batch: ")[0]!;
    assert.ok(!schemaText.includes(missing), "The loaded ID must not remain in the lookup enum, even if the data uses compressed identifiers");
    assert.ok(schemaText.includes(inventory.requestableIDs[0]!));
    assert.deepEqual(original, frozen, "Prompt inventory is request-only; old data and hashes are unchanged");
    assert.deepEqual(replayAnswerGroup(m, w), { draft: undefined, blocked: undefined });
    assert.throws(() => answerGroupLookupInventory({ ...loaded, manifest: { ...loaded.manifest, omittedIDs: [missing] } }), /inconsistent/);
  } finally { store.close(); }
});

test("a saved repair with three spent attempts uses the retained exact load on its final request, then rechecks without rereading", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const { p, items } = fixture(store, 2, true), m = answerGroupMaterials(p, items), w = planAnswerGroup(m);
    const job = store.beginJob(p.id, p.revision).job; store.claimJob(job.id, Date.now() + 60000); let draft: AnswerGroupDraft | undefined;
    for (let i = 0; i < w.batches.length; i++) {
      w.attempts = 1; draft = acceptAnswerGroup(m, w, draft, i ? { answerGroupKeep: true } : { answerGroupDraft: output(items) }, job).draft;
    }
    w.attempts = 1;
    acceptAnswerGroup(m, w, draft, { answerGroupCheck: { valid: false, reason: "Update the original acceptance scenario" } }, job);
    const id = answerGroupContext(m, w, draft).manifest.omittedIDs[0]!; w.attempts = 2;
    acceptAnswerGroup(m, w, draft, { answerGroupEvidence: { recordIDs: [id] } }, job);
    w.attempts = 3;
    assert.throws(() => acceptAnswerGroup(m, w, draft, { answerGroupEvidence: { recordIDs: [id] } }, job), /already loaded/);
    store.checkpointAnswerGroup(job.id, w, answerGroupContext(m, w, draft).manifest);
    store.failJob(job.id, "failed", "Shared answer lookup contains unavailable, duplicate or already loaded evidence.");
    for (const item of items) { item.jobID = job.id; item.status = "needs-attention"; store.saveSubmission(item); }
    const previous = store.getJob(job.id), original = structuredClone(w), phases: string[] = [];
    const result = await new DiscoveryService(store, { async analyze(_p, { context }) {
      const stage = context.manifest.answerGroupStage!; phases.push(stage.phase);
      if (stage.phase === "repair") {
        const requestable = answerGroupLookupInventory(context).requestableIDs;
        assert.ok(context.manifest.includedIDs.includes(id)); assert.ok(!requestable.includes(id));
        assert.equal(answerGroupStageResponseSchema("repair", requestable).safeParse({ answerGroupEvidence: { recordIDs: [id] } }).success, false);
        return { answerGroupRepair: output(items) };
      }
      return { answerGroupCheck: { valid: true, reason: "The corrected draft matches this original evidence batch" } };
    } }).analyze(p.id, p.revision, { answerGroup: true, submissionIDs: items.map(s => s.id) });
    assert.equal(result.status, "completed", result.diagnostic);
    assert.deepEqual(phases, ["repair", ...Array.from({ length: w.batches.length }, () => "check")]);
    assert.equal(result.answerGroupWork!.receipts[original.receipts.length]!.attempt, 4, "Recovery never refunds any of the three spent requests");
    assert.deepEqual(result.answerGroupWork!.receipts.slice(0, original.receipts.length), original.receipts);
    assert.deepEqual(store.getJob(job.id), previous);
  } finally { store.close(); }
});

test("lookup rejection diagnoses unavailable, duplicate and already loaded IDs separately, without accepting a partial request", () => {
  const store = new ProjectStore(":memory:");
  try {
    const { p, items } = fixture(store, 2, true), m = answerGroupMaterials(p, items), w = planAnswerGroup(m), context = answerGroupContext(m, w);
    const job = store.beginJob(p.id, p.revision).job; w.attempts = 1;
    const missing = context.manifest.omittedIDs[0]!, loaded = context.manifest.includedIDs[0]!;
    for (const [ids, reason] of [[[missing, randomUUID()], /unavailable evidence/], [[missing, missing], /duplicate evidence/], [[missing, loaded], /already loaded evidence/]] as const) {
      assert.throws(() => acceptAnswerGroup(m, w, undefined, { answerGroupEvidence: { recordIDs: ids } }, job), reason);
      assert.deepEqual(w.receipts, []); assert.equal(w.attempts, 1);
    }
  } finally { store.close(); }
});

test("shared timeout retains its attempt and late adapter output cannot publish", async () => {
  const store = new ProjectStore(":memory:");
  let release: ((value: unknown) => void) | undefined;
  try {
    const { p, items } = fixture(store, 2);
    const result = await new DiscoveryService(store, { async analyze() { return new Promise(resolve => { release = resolve; }); } },
      { stagedLimits: { requests: 2, durationMs: 30 } }).analyze(p.id, p.revision, { answerGroup: true, submissionIDs: items.map(s => s.id), research: false });
    assert.equal(result.status, "interrupted"); assert.equal(result.answerGroupWork!.attempts, 1); assert.deepEqual(result.answerGroupWork!.receipts, []);
    release!({ answerGroupDraft: output(items) }); await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(store.get(p.id).requirements.length, 0); assert.equal(store.getJob(result.id).status, "interrupted");
  } finally { store.close(); }
});

test("an original fully verified shared draft can retry failed atomic publication without model calls", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const { p, items } = fixture(store, 2), actual = store.finishJob.bind(store); let fail = true;
    store.finishJob = (id, result) => { if (fail) throw new Error("Synthetic publication failure"); return actual(id, result); };
    const first = await new DiscoveryService(store, adapter(items)).analyze(p.id, p.revision, { answerGroup: true, submissionIDs: items.map(s => s.id), research: false });
    assert.equal(first.status, "failed"); assert.equal(answerGroupProgress(first.answerGroupWork!).phase, "complete"); assert.equal(store.get(p.id).requirements.length, 0);
    fail = false;
    const second = await new DiscoveryService(store, { async analyze() { assert.fail("Accepted shared replies must not be repeated for publication recovery"); } }).analyze(p.id, p.revision,
      { answerGroup: true, submissionIDs: items.map(s => s.id), research: false });
    assert.equal(second.status, "completed", second.diagnostic); assert.equal(second.discoveryMetrics!.requests.length, 0);
    assert.deepEqual(second.answerGroupWork, first.answerGroupWork); assert.equal(store.get(p.id).requirements.length, 2);
  } finally { store.close(); }
});

test("shared prompts and both provider bridges reject profile widening without starting a runtime", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const { p, items } = fixture(store, 2), m = answerGroupMaterials(p, items), w = planAnswerGroup(m), context = answerGroupContext(m, w);
    const prompt = discoveryPrompt(p, context); assert.match(prompt, /SHARED SAVED-ANSWER INTEGRATION/); assert.match(prompt, /EVERY original answer/);
    assert.throws(() => discoveryPrompt(p, context, true), /forbids research/); assert.throws(() => scanPrompt(p, context), /scan profile/);
    const options = { context, signal: new AbortController().signal, research: true, onProgress() {}, onResearch() {}, onSession() {}, onTelemetry() {} };
    const legacy = new OpenCodeDiscovery("unused", async () => { throw new Error("Must not start a runtime"); });
    await assert.rejects(legacy.analyze(p, options), /forbids/);
    const direct = new ConnectedDiscovery({} as never, legacy);
    assert.throws(() => direct.analyze({ ...p, model: { ...p.model, connectionID: "explicit" } }, options), /Shared answers/);
  } finally { store.close(); }
});
