import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { ProjectStore } from "../storage/store.js";
import { prepareEpicReview, PlanningTimeoutError, epicPlanningInputKey, epicPlanningContextInputKey } from "./epic-planning.js";
import { planEpicReview, type EpicPlanningOptions } from "../core/epic-review.js";
import { DiscoveryService } from "./discovery.js";
import { startApp } from "../web/server.js";
import { analysisSchema, reviewFingerprint, type Job, type Project, type Submission } from "../core/model.js";
import type { PlanningProgress } from "../core/discovery-diagnostics.js";
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { resolve, join } from "node:path";
import Database from "better-sqlite3";
import { createHash, randomUUID } from "node:crypto";
import { digestJSONArray } from "../core/json-digest.js";

test("streamed scheduling digest preserves exact JSON array bytes, holes, nulls and Unicode", () => {
  for (const value of [[], [undefined, null, , "é😀\ud800", [undefined, { omitted: undefined, exact: "\n" }]],
    ["resolved-prefix-v5", { nested: [1, false, null] }, Array.from({ length: 1000 }, (_, i) => ({ id: i, text: "Exact evidence" }))]]) {
    assert.equal(digestJSONArray(value), createHash("sha256").update(JSON.stringify(value)).digest("hex"));
  }
});

for (const policy of ["staged-guardrails-v1", "staged-headroom-v2", "staged-current-spec-v3", "staged-records-v4", "staged-dense-records-v5"] as const)
  test(`exact staged compatibility rejects impossible old inputs without snapshots and preserves charged work: ${policy}`, () => {
    const store = new ProjectStore(":memory:");
    try {
      const p = seed(store, 1, policy === "staged-records-v4" || policy === "staged-dense-records-v5" ? 12 : 3),
        { job } = stagedHistoryFixture(store, p, policy);
      const changed = structuredClone(p); changed.revision += 500; changed.sources[0]!.text += " Changed original human constraint";
      const history = Array.from({ length: 300 }, (_, index) => ({ ...structuredClone(job), id: `old-${index}`,
        expectedRevision: p.revision + index }));
      // Include an unrecognized hash: impossibility follows from today's two
      // equality requirements, not from assuming a historical encoding/provenance.
      history[0]!.context!.epicReview!.inputKey = "0".repeat(64);
      const before = structuredClone(history);
      const run = (enabled: boolean) => {
        let savedPreparations = 0, activity = "catalog", reads = 0;
        const plan = planEpicReview(changed, history, "orders", [], () => { reads++; return p; }, {
          targetFirst: true, firstPending: true, ...(enabled ? {} : { exactInputPrefilter: false as const }),
          readContentRevision: () => undefined,
          onActivity: value => { activity = value; },
          onPrepare: () => { if (activity === "saved-policy") savedPreparations++; },
        });
        return { plan, reads, savedPreparations };
      };
      const baseline = run(false), candidate = run(true);
      assert.deepEqual(candidate.plan, baseline.plan);
      assert.ok(baseline.savedPreparations > 0);
      assert.equal(candidate.savedPreparations, 0);
      assert.equal(candidate.reads, 0);
      const compatible = planEpicReview(p, [job], "orders", [], () => assert.fail("Equal exact inputs need no speculative snapshot"), { targetFirst: true }).task!;
      assert.equal(compatible.prior?.id, job.id);
      assert.equal(compatible.prior!.retrievalWork!.attempts, 2);
      assert.deepEqual(history, before);
      assert.deepEqual(job.retrievalWork!.epicStages!.receipts, []);
    } finally { store.close(); }
  });

test("exact compatibility preserves completed equivalence and skips only provably missing mandatory originals", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 1, 12);
    const paid = await new DiscoveryService(store, { async analyze() { return empty(); } })
      .analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(paid.status, "completed", paid.diagnostic);
    assert.ok(paid.result && paid.retrievalWork?.final);
    assert.equal(paid.retrievalWork.epicStages!.discoveryPolicy, undefined);
    const original = structuredClone(paid);
    const compare = (project: Project) => {
      const before = planEpicReview(project, [paid], "orders", [], () => p, { firstPending: true,
        targetFirst: true, exactInputPrefilter: false, readContentRevision: () => undefined });
      let reads = 0, saved = 0, activity = "catalog";
      const after = planEpicReview(project, [paid], "orders", [], () => { reads++; return p; }, { firstPending: true,
        targetFirst: true, readContentRevision: () => undefined,
        onActivity: value => { activity = value; }, onPrepare: () => { if (activity === "saved-policy") saved++; } });
      assert.deepEqual(after, before);
      return { after, reads, saved };
    };
    const unchanged = compare({ ...p, revision: p.revision + 1 });
    assert.ok(unchanged.after.tasks.some(task => task.state === "reviewed"));
    // A changed semantic input cannot by itself reject lossless equivalence.
    // Rationale is excluded by gapEvidence but remains exact record evidence.
    const changedBody = structuredClone(p); changedBody.revision++; changedBody.requirements[0]!.rationale += " New explanation";
    compare(changedBody);
    const added = structuredClone(p); added.revision++;
    added.sources.push({ id: "new-project-note", kind: "note", epicID: "project", text: "A new exact global human rule" });
    const missing = compare(added);
    assert.equal(missing.reads, 0); assert.equal(missing.saved, 0);
    assert.deepEqual(paid, original); assert.deepEqual(store.getJob(paid.id), original);
    // A missing/unknown schedule key cannot support the arithmetic proof.
    const unknown = structuredClone(paid); delete unknown.retrievalWork!.epicStages;
    assert.deepEqual(planEpicReview(added, [unknown], "orders", [], () => p, { targetFirst: true }),
      planEpicReview(added, [unknown], "orders", [], () => p, { targetFirst: true, exactInputPrefilter: false }));
  } finally { store.close(); }
});

test("resolved blocked groups survive unrelated appended work and reopen without repacking; relevant history and evidence invalidate", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "resolved-groups-")), file = join(directory, "state.sqlite");
  let store = new ProjectStore(file);
  try {
    const p = seed(store, 13, 14), key = epicPlanningContextInputKey(p);
    const block = () => new DiscoveryService(store, { async analyze() {
      return { reviewBlocked: { reason: "An indispensable comparison is missing in this synthetic packet." } };
    } }).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", candidateFirst: true, research: false });
    const first = await block(); assert.equal(first.status, "completed", first.diagnostic);
    const contexts = new Map<string, EpicContextCheckpoint>(); let firstPreparations = 0;
    const one = planEpicReview(p, store.jobs(p.id), "orders", [], r => store.get(p.id, r),
      { targetFirst: true, firstPending: true, contexts, onPrepare: () => { firstPreparations++; },
        onContext: (id, value, reused) => { if (!reused) store.saveEpicPlanningContext(p.id, p.revision, key, id, value); } });
    assert.ok(one.task); assert.ok([...contexts.values()].some(v => v.outcome === "resolved-group"));
    store.close(); store = new ProjectStore(file);
    const second = await block(); assert.equal(second.status, "completed", second.diagnostic);
    assert.notEqual(second.context!.epicReview!.packageID, first.context!.epicReview!.packageID);
    const history = store.jobs(p.id);
    const run = (jobs: Job[], project = p, memo = store.epicPlanningContexts(p.id, key)) => {
      let preparations = 0, reusedGroups = 0; const reusedPackages: string[] = [];
      const result = planEpicReview(project, jobs, "orders", [], r => store.get(p.id, r),
        { targetFirst: true, firstPending: true, contexts: memo, onPrepare: () => { preparations++; },
          onContext: (_id, value, reused) => { if (reused && value.outcome === "resolved-group") {
            reusedGroups++; reusedPackages.push(...value.value.tasks.map(task => task.review.packageID));
          } } });
      return { result, preparations, reusedGroups, reusedPackages };
    };
    const baseline = run(history, p, new Map()), warm = run(history);
    assert.deepEqual(warm.result.task, baseline.result.task);
    assert.deepEqual(warm.result.report, baseline.result.report);
    assert.deepEqual(warm.result.planningDecisions, baseline.result.planningDecisions);
    assert.ok(warm.reusedGroups >= 1); assert.ok(warm.preparations < baseline.preparations);
    const changed = structuredClone(history);
    changed.find(j => j.id === first.id)!.retrievalWork!.attempts++;
    const invalidated = run(changed);
    assert.ok(!invalidated.reusedPackages.includes(first.context!.epicReview!.packageID), "A changed relevant paid ledger cannot borrow eligibility; exact packing may still be reused");
    const revised = structuredClone(p); revised.sources[0]!.text += " New human evidence";
    const material = run(history, revised);
    assert.equal(material.reusedGroups, 0, "Changed original evidence invalidates every resolved group");
    assert.deepEqual(store.getJob(first.id), first);
    assert.deepEqual(store.getJob(second.id), second);
    console.log(JSON.stringify({ fixtureOnly: true, blockedGroups: 2, firstPreparations,
      coldPreparations: baseline.preparations, warmPreparations: warm.preparations, reusedGroups: warm.reusedGroups }));
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

import { contextPreparationIndex, planContext } from "../core/working-set.js";
import { rememberEpicContext, type EpicPlanningCheckpoint, type EpicContextCheckpoint } from "../core/epic-planning-checkpoint.js";
import { epicReviewContext, stagedEpicReview, epicBatchKey, epicReviewBatches } from "../core/epic-review.js";
import { epicReviewSchema, type EpicReview } from "../core/epic-review-types.js";
import { ContextBudgetError } from "../core/context.js";
import { databaseSchemaVersion } from "../storage/migrations.js";
import { emptyEpicDraft, epicStageContext, validateEpicStages, epicStagePublicationContext } from "../core/epic-stages.js";
import { reservedStageCharacters, stagedDraftLimit } from "../core/epic-stage-context.js";
import { continuationState, decodePortable } from "../storage/portable.js";
import { renderWorkspace } from "../storage/workspace.js";
import { emptyExecution } from "../core/execution.js";
import { gapEvidence } from "../core/gap-backlog.js";
import { completedRecordStagesEquivalent, recordStageEvidenceKey } from "../core/epic-stage-reuse.js";
import { expandedEvidence } from "../core/gap-retrieval.js";
import { epicPlanningProjectKey } from "../core/epic-planning-input.js";
import { discoveryPrompt } from "../runtime/discovery.js";
import { canResumePausedEpic } from "../core/epic-continuation.js";
import { prepareEpicChangeImpact, validateEpicImpactHypothesis } from "../core/epic-change-impact.js";
import { planEpicCollectionBaseline } from "../core/epic-collection-baseline.js";
import { planEpicVerification, epicVerificationContexts } from "../core/epic-verification.js";
import { EpicPacketOverflows } from "../core/epic-packet-overflows.js";

test("historical-planning benchmark: identical failed packets avoid repeated legacy encoding without changing tasks", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = packingLoadFixture(store, 36), prototype = store.jobs(p.id)[0]!;
    const recordIDs = p.requirements.map(r => r.id).sort(), epicIDs = ["orders"];
    const history = ([
      ["staged-records-v4", undefined], ["staged-dense-records-v5", undefined],
      ["staged-dense-records-v5", "question-answer-units-v1"], ["staged-dense-records-v5", "pending-question-units-v2"],
    ] as const).map(([contextPolicy, recordGrouping], index): Job => ({ ...prototype, id: `legacy-layout-${index}`,
      expectedRevision: p.revision, status: "cancelled", result: undefined, retrievalWork: undefined,
      context: { revision: p.revision, focusEpicID: "orders", characters: 1, budget: 96000, includedIDs: [], omittedIDs: [],
        epicReview: epicReviewSchema.parse({ format: 1, epicID: "orders", epicIDs, kind: "workflow", recordIDs,
          packageID: "0".repeat(64), inputKey: "0".repeat(64), contextPolicy, guardrailBatches: [[]],
          ...(recordGrouping ? { recordGrouping } : {}) }) } }));
    const before = structuredClone({ p, history });
    const run = (cache: EpicPacketOverflows | false) => {
      const stats = packingStats(); let reused = 0;
      const result = planEpicReview(p, history, "orders", [], undefined, { firstPending: true, recordPacketOverflows: cache,
        onStageProbe: countProbe(stats), onStageReuse: () => { reused++; } });
      return { result, stats, reused };
    };
    const baseline = run(false), cache = new EpicPacketOverflows(), candidate = run(cache);
    assert.deepEqual(candidate.result, baseline.result);
    assert.ok(candidate.reused > 0);
    assert.ok(candidate.stats.probes < baseline.stats.probes);
    assert.ok(candidate.stats.detailedCharacters < baseline.stats.detailedCharacters);
    assert.deepEqual({ p, history }, before);
    const warm = run(cache); assert.deepEqual(warm.result, baseline.result);
    assert.ok(warm.stats.probes <= candidate.stats.probes);
    p.sources[0]!.text += " Changed exact original";
    const invalidated = run(cache), cold = run(false);
    assert.deepEqual(invalidated.result, cold.result);
    assert.ok(invalidated.stats.probes > 0, "Changed bodies cannot borrow prior oversized measurements");
    console.log(JSON.stringify({ benchmark: "historical-record-packets-v1", baseline: baseline.stats,
      candidate: candidate.stats, reused: candidate.reused, warm: warm.stats,
      limitation: "Local deterministic encoding work only; mandatory model requests and paid schedules are unchanged." }));
  } finally { store.close(); }
});

test("oversized packet measurements are bounded, LRU, numeric only and cannot accept a layout", () => {
  const cache = new EpicPacketOverflows(2), key = (n: number) => n.toString(16).padStart(64, "0");
  cache.set(key(1), 96001, { sources: 100 }); cache.set(key(2), 96002, { sources: 200 });
  assert.equal(cache.get(key(1))!.characters, 96001);
  cache.get(key(1))!.sections.sources = 0;
  assert.equal(cache.get(key(1))!.sections.sources, 100, "Callers cannot mutate cached measurements");
  cache.set(key(3), 96003, { sources: 300 });
  assert.equal(cache.get(key(2)), undefined); assert.equal(cache.size, 2);
  assert.throws(() => cache.set(key(4), 96000, {}), /Only exact oversized/);
  assert.throws(() => cache.set("PRIVATE input", 96001, {}), /Only exact oversized/);
  assert.throws(() => cache.set(key(4), 96001, { sources: Infinity }), /bounded numeric/);
  assert.throws(() => new EpicPacketOverflows(513), /bound/);
});

test("cross-policy oversized reuse reconstructs the exact current error and invalidates changed guidance", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 1, 0, true), cache = new EpicPacketOverflows();
    const base = { format: 1 as const, epicID: "orders", epicIDs: ["orders"], kind: "workflow" as const,
      recordIDs: p.requirements.map(r => r.id), packageID: "0".repeat(64), inputKey: "1".repeat(64) };
    const overflow = (policy: EpicReview["contextPolicy"], reuse: boolean) => {
      let probes = 0, reused = 0, result!: ContextBudgetError;
      assert.throws(() => stagedEpicReview(p, { ...base, contextPolicy: policy }, undefined, undefined,
        { recordPacketOverflows: reuse ? cache : false, onStageProbe: () => { probes++; }, onStageReuse: () => { reused++; } }), error => {
        assert.ok(error instanceof ContextBudgetError); result = error; return true;
      });
      return { error: { message: result.message, manifest: result.manifest }, probes, reused };
    };
    const coldV4 = overflow("staged-records-v4", true); assert.equal(coldV4.reused, 0);
    const plainV5 = overflow("staged-dense-records-v5", false), reusedV5 = overflow("staged-dense-records-v5", true);
    assert.deepEqual(reusedV5.error, plainV5.error); assert.equal(reusedV5.reused, 1); assert.equal(reusedV5.probes, 0);
    assert.notDeepEqual(coldV4.error.manifest.epicReview, reusedV5.error.manifest.epicReview, "Cached measurements cannot copy the old policy identity");
    p.name += " Changed exact guidance";
    const changed = overflow("staged-dense-records-v5", true);
    assert.equal(changed.reused, 0); assert.ok(changed.probes > 0);
    assert.deepEqual(changed.error, overflow("staged-dense-records-v5", false).error);
  } finally { store.close(); }
});

const empty = () => analysisSchema.parse({ summary: "Planning fixture", goals: [], actors: [], assumptions: [], questions: [], requirements: [], retireQuestions: [] });

function packingLoadFixture(store: ProjectStore, notes: number) {
  const p = seed(store, 4);
  for (let index = 0; index < notes; index++) p.sources.push({ id: `load-${String(index).padStart(3, "0")}`,
    kind: "note", epicID: "project", text: exact(`bounded-packing:${index}`) });
  for (const requirement of p.requirements) requirement.sourceIDs = p.sources.map(source => source.id);
  return p;
}
const packingStats = () => ({ probes: 0, detailedRecords: 0, detailedCharacters: 0, oversizedProbes: 0 });
const countProbe = (stats: ReturnType<typeof packingStats>) => (value: { records: number; characters: number; oversized: boolean }) => {
  stats.probes++; stats.detailedRecords += value.records; stats.detailedCharacters += value.characters;
  if (value.oversized) stats.oversizedProbes++;
};

test("planning namespace probes decode a validated bounded cache once per action, not once per fallback key", () => {
  const store = new ProjectStore(":memory:");
  const parse = JSON.parse;
  try {
    const p = seed(store, 1), db = (store as unknown as { db: Database.Database }).db;
    const key = (n: number) => n.toString(16).padStart(64, "0");
    const namespaces = [key(100), key(101)], marker = "namespace-parse-count-fixture";
    for (let n = 0; n < 64; n++) {
      const value: EpicContextCheckpoint = { format: 1, outcome: "context", context: {
        data: { marker, original: `Exact cached wire ${n}: ${"x".repeat(8192)}` },
        manifest: { revision: p.revision, focusEpicID: null, characters: 1, budget: 96000, includedIDs: [], omittedIDs: [] },
      } };
      const payload = JSON.stringify(value);
      db.prepare("INSERT INTO epic_planning_contexts VALUES (?, ?, ?, 1, ?, ?)").run(p.id, namespaces[n % 2], key(n), Buffer.byteLength(payload), payload);
    }
    let decoded = 0;
    JSON.parse = (text, reviver) => { if (text.includes(marker)) decoded++; return parse(text, reviver); };
    const probes = [key(200), key(201), key(202), key(203), key(204), key(205), ...namespaces];
    const baseline = probes.map(input => store.epicPlanningContexts(p.id, input)), repeatedDecodes = decoded;
    decoded = 0;
    const reader = store.epicPlanningContextReader(p.id);
    const candidate = probes.map(reader);
    assert.deepEqual(candidate, baseline);
    assert.equal(repeatedDecodes, 512); assert.equal(decoded, 64);
    const first = reader(namespaces[0]!); first.values().next().value!.outcome = "policy-miss";
    assert.equal(reader(namespaces[0]!).values().next().value!.outcome, "context", "Returned private copies cannot corrupt the action snapshot");
    db.prepare("UPDATE epic_planning_contexts SET format=2 WHERE project_id=?").run(p.id);
    assert.throws(() => store.epicPlanningContextReader(p.id), /Unsupported intermediate/, "New actions revalidate external/future changes");
    console.log(JSON.stringify({ benchmark: "planning-cache-namespace-reads-v1", rows: 64, probes: 8,
      baselineDecodes: repeatedDecodes, actionSnapshotDecodes: decoded,
      limitation: "Deterministic cache decoding work only; no production wall-time or model-request savings claimed." }));
  } finally { JSON.parse = parse; store.close(); }
});

test("planning receipt freshness checks use indexed revisions without reconstructing a growing project", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 1, 100);
    assert.ok(JSON.stringify(p).length > 960000);
    const get = store.get.bind(store), key = (n: number) => n.toString(16).padStart(64, "0");
    let fullReads = 0;
    store.get = (...args) => { fullReads++; return get(...args); };
    const receipt: EpicPlanningCheckpoint = { format: 1, planningPolicy: "staged-dense-records-v5", tasks: [],
      decisions: { newPackage: 0, noCompatibleSavedPackage: 0, compatibleSavedPackage: 0 } };
    for (let n = 0; n < 200; n++) store.saveEpicPlanningReceipt(p.id, p.revision, key(999), key(n), receipt);
    assert.equal(fullReads, 0);
    assert.equal(store.epicPlanningReceipts(p.id, key(999)).size, 200);
    const current = store.note(p.id, p.revision, "A human edit must invalidate the old revision", "project");
    fullReads = 0;
    assert.throws(() => store.saveEpicPlanningReceipt(p.id, p.revision, key(999), key(201), receipt), /revision|changed/i);
    assert.equal(fullReads, 0); assert.equal(store.projectRevision(p.id), current.revision);
    assert.equal(store.epicPlanningReceipts(p.id, key(999)).size, 200, "Stale checkpoint writes cannot change cache or paid work");
  } finally { store.close(); }
});

test("action-local planning snapshots keep the existing aggregate context bound across historical namespaces", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 1), db = (store as unknown as { db: Database.Database }).db;
    const key = (n: number) => n.toString(16).padStart(64, "0");
    for (let n = 0; n < 140; n++) {
      const value = { format: 1, outcome: "context", context: { data: { exact: `${n}:${"x".repeat(80000)}` },
        manifest: { revision: p.revision, focusEpicID: null, characters: 80000, budget: 96000, includedIDs: [], omittedIDs: [] } } };
      const payload = JSON.stringify(value);
      db.prepare("INSERT INTO epic_planning_contexts VALUES (?, ?, ?, 1, ?, ?)").run(p.id, key(900 + n % 2), key(n), Buffer.byteLength(payload), payload);
    }
    const reader = store.epicPlanningContextReader(p.id), all = [...reader(key(900)).values(), ...reader(key(901)).values()];
    assert.ok(all.length <= 128);
    assert.ok(all.reduce((sum, value) => sum + Buffer.byteLength(JSON.stringify(value)), 0) <= 8 * 1024 * 1024);
    assert.equal((db.prepare("SELECT count(*) AS n FROM epic_planning_contexts WHERE project_id=?").get(p.id) as { n: number }).n, 140,
      "Local eviction never deletes durable cache rows, evidence or paid work");
  } finally { store.close(); }
});

test("service planning progress and post-plan freshness do not reload full current projects", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 1), get = store.get.bind(store), createReader = store.epicPlanningContextReader.bind(store);
    let planning = false, progress = 0, fullPlanningReads = 0, readers = 0, namespaceProbes = 0, requests = 0;
    // Exploration and report attachment genuinely use current evidence. Exclude
    // those synchronous reads, not revision-only progress/checkpoint guards.
    const exploration = store.exploration.bind(store), attach = store.attachEpicReviewReport.bind(store);
    store.exploration = id => {
      const before = planning; planning = false;
      try { return exploration(id); } finally { planning = before; }
    };
    store.attachEpicReviewReport = (...args) => {
      const before = planning; planning = false;
      try { return attach(...args); } finally { planning = before; }
    };
    store.get = (id, revision) => { if (planning && revision === undefined) fullPlanningReads++; return get(id, revision); };
    store.epicPlanningContextReader = id => {
      readers++; const load = createReader(id);
      return key => { namespaceProbes++; return load(key); };
    };
    const job = await new DiscoveryService(store, { async analyze() { planning = false; requests++; return empty(); } })
      .analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false,
        onProgress(message) { if (message.startsWith("Preparing workflow evidence")) { planning = true; progress++; } } });
    planning = false;
    assert.equal(job.status, "completed", job.diagnostic);
    assert.ok(progress > 1); assert.equal(fullPlanningReads, 0);
    assert.equal(readers, 1); assert.ok(namespaceProbes > 1);
    assert.ok(requests > 0, "Synthetic adapter still executes the normally selected task; no work was skipped");
  } finally { store.close(); }
});

test("a human edit during planning still stops before any model dispatch with metadata-only revision guards", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 1); let changed = false, calls = 0;
    const result = await new DiscoveryService(store, { async analyze() { calls++; return empty(); } }).analyze(p.id, p.revision,
      { gapMode: "epic", focusEpicID: "orders", research: false, onProgress(message) {
        if (!changed && message.startsWith("Preparing workflow evidence")) {
          changed = true; store.note(p.id, p.revision, "A new human choice must win over local preparation", "project");
        }
      } });
    assert.ok(changed); assert.equal(result.status, "stale", result.diagnostic); assert.equal(calls, 0);
    assert.equal(store.projectRevision(p.id), p.revision + 1);
    assert.deepEqual(store.get(p.id).requirements, p.requirements);
  } finally { store.close(); }
});

test("discovery packing benchmark: four batch-limit blockers process less evidence without calls or changed blocker results", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = packingLoadFixture(store, 144), before = structuredClone(p), baseline = packingStats(), bounded = packingStats();
    let oldPreparations = 0, newPreparations = 0;
    const old = planEpicReview(p, [], "orders", [], undefined, { firstPending: true, freshRecordGrouping: "pending-question-units-v2",
      contexts: new Map(), onPrepare: () => { assert.ok(++oldPreparations < 5000); }, onStageProbe: countProbe(baseline) });
    const next = planEpicReview(p, [], "orders", [], undefined, { firstPending: true,
      contexts: new Map(), onPrepare: () => { assert.ok(++newPreparations < 5000); }, onStageProbe: countProbe(bounded) });
    assert.equal(old.task, undefined); assert.equal(next.task, undefined);
    assert.equal(next.report.blocked, 4);
    assert.deepEqual(next.report, old.report); assert.deepEqual(next.tasks, old.tasks);
    assert.ok(next.tasks.every(task => task.blocker?.kind === "stage-limit"));
    assert.ok(bounded.detailedCharacters < baseline.detailedCharacters * 0.7, `${bounded.detailedCharacters} vs ${baseline.detailedCharacters}`);
    assert.deepEqual(p, before); assert.equal(store.jobs(p.id).length, 1, "Only the fixture seed exists; local packing starts no job or model call");
    console.log(JSON.stringify({ benchmark: "discovery-blocked-packing-v1", packages: next.report.blocked,
      baseline: { ...baseline, preparations: oldPreparations }, bounded: { ...bounded, preparations: newPreparations },
      limitation: "Synthetic local work counts; reproduces the batch-limit mechanism, not the exact production project or wall-clock latency." }));
  } finally { store.close(); }
});

test("bounded blocked planning reuses an exact resolved worker prefix, invalidates changed evidence and remains cancellable without calls", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = packingLoadFixture(store, 144), before = structuredClone(p);
    const receipts = new Map<string, Map<string, EpicPlanningCheckpoint>>(), contexts = new Map<string, Map<string, EpicContextCheckpoint>>();
    const run = async (project: Project, controller = new AbortController(), stop = false) => {
      let latest: PlanningProgress | undefined;
      const result = await prepareEpicReview(project, [], "orders", [], { signal: controller.signal,
        readRevision() { assert.fail("Fresh blocked planning has no model history to load"); },
        loadReceipts: key => receipts.get(key) ?? new Map(), loadContexts: key => contexts.get(key) ?? new Map(),
        saveReceipt: (input, key, value) => { const map = receipts.get(input) ?? new Map(); map.set(key, value); receipts.set(input, map); },
        saveContext: (input, key, value) => { const map = contexts.get(input) ?? new Map(); rememberEpicContext(map, key, value); contexts.set(input, map); },
        onProgress(value) { latest = value; if (stop && value.contextPreparations) controller.abort(); } });
      return { result, latest: latest! };
    };
    const cold = await run(p), warm = await run(p);
    assert.equal(cold.result.report.blocked, 4); assert.deepEqual(warm.result.report, cold.result.report);
    assert.ok(cold.latest.recordStagePacking!.detailedCharacters > 0);
    assert.equal(warm.latest.contextPreparations, 0); assert.equal(warm.latest.recordStagePacking!.probes, 0);
    const changed = structuredClone(p); changed.sources[0]!.text += " A changed original human constraint";
    assert.notEqual(epicPlanningInputKey(changed, [], "orders", []), epicPlanningInputKey(p, [], "orders", []));
    assert.notEqual(epicPlanningContextInputKey(changed), epicPlanningContextInputKey(p));
    await assert.rejects(run(changed, new AbortController(), true), (error: unknown) => error instanceof Error && error.name === "AbortError");
    const next = await run(p); assert.deepEqual(next.result.report, cold.result.report);
    assert.equal(next.latest.contextPreparations, 0, "A cancelled changed-input worker cannot corrupt exact earlier receipts");
    assert.deepEqual(p, before); assert.equal(store.jobs(p.id).length, 1);
  } finally { store.close(); }
});

for (const targetFirst of [false, true]) test(`discovery packing benchmark: fitting exact evidence remains complete and old schedules replay (target first: ${targetFirst})`, () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = packingLoadFixture(store, 44), before = structuredClone(p), baseline = packingStats(), bounded = packingStats();
    const base: EpicReview = { format: 1, packageID: "packing-fixture", inputKey: "a".repeat(64), epicID: "orders", epicIDs: ["orders"],
      kind: "workflow", recordIDs: [p.requirements[0]!.id], contextPolicy: "staged-dense-records-v5", guardrailBatches: [[]] };
    const old = stagedEpicReview(p, { ...base, recordGrouping: targetFirst ? "target-decision-units-v3" : "pending-question-units-v2" }, undefined, undefined,
      { onStageProbe: countProbe(baseline) });
    const next = stagedEpicReview(p, { ...base, recordGrouping: targetFirst ? "target-decision-units-v4" : "pending-question-units-v3" }, undefined, undefined,
      { onStageProbe: countProbe(bounded) });
    const union = (contexts: typeof old.contexts) => [...new Set(contexts.flatMap(c => c.manifest.includedIDs))].sort();
    assert.deepEqual(union(next.contexts), union(old.contexts));
    assert.ok(next.contexts.length <= old.contexts.length, "No model-page regression in the same-input benchmark");
    for (const context of next.contexts) {
      assert.ok(reservedStageCharacters(context) <= 96000);
      const included = new Set(context.manifest.includedIDs), decoded = expandedEvidence(context.data);
      for (const field of ["sources", "questions", "requirements", "research"] as const)
        assert.deepEqual(decoded[field], p[field].filter(record => included.has(record.id)), "Every original body stays exact, not a summary");
    }
    assert.deepEqual(epicReviewBatches(p, old.review), old.contexts, "Historical binary-prefix bytes and batches are unchanged");
    assert.deepEqual(epicReviewBatches(p, next.review), next.contexts, "New marked layout reconstructs canonically");
    assert.ok(bounded.detailedCharacters < baseline.detailedCharacters);
    assert.deepEqual(p, before);
    console.log(JSON.stringify({ benchmark: "discovery-fitting-packing-v1", targetFirst, pages: [old.contexts.length, next.contexts.length], baseline, bounded,
      limitation: "Deterministic local preparation only; no model latency or quality qualification." }));
  } finally { store.close(); }
});

test("bounded-prefix singleton failure keeps the full-search fallback and exact indivisible-evidence blocker", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 1);
    // Curated older saved body, not a new browser note exceeding its input bound.
    p.sources.push({ id: "indivisible-original", kind: "note", epicID: "project",
      text: Array.from({ length: 1900 }, (_, index) => createHash("sha256").update(`indivisible-${index}`).digest("hex")).join("") });
    const base: EpicReview = { format: 1, packageID: "indivisible-fixture", inputKey: "a".repeat(64), epicID: "orders", epicIDs: ["orders"],
      kind: "workflow", recordIDs: [p.requirements[0]!.id], contextPolicy: "staged-dense-records-v5", guardrailBatches: [[]] };
    let original!: ContextBudgetError;
    try { stagedEpicReview(p, { ...base, recordGrouping: "pending-question-units-v2" }); }
    catch (error) { assert.ok(error instanceof ContextBudgetError); original = error; }
    assert.ok(original);
    const stats = packingStats();
    assert.throws(() => stagedEpicReview(p, { ...base, recordGrouping: "pending-question-units-v3" }, undefined, undefined,
      { onStageProbe: countProbe(stats) }), (error: unknown) => error instanceof ContextBudgetError
        && error.message === original.message && error.manifest.characters === original.manifest.characters
        && JSON.stringify(error.manifest.includedIDs) === JSON.stringify(original.manifest.includedIDs));
    assert.ok(stats.oversizedProbes >= 3, "A failed singleton does not become an unproved fit/monotonicity shortcut");
  } finally { store.close(); }
});

for (const targetFirst of [false, true]) test(`96 to 97 keeps old paid packing and resumes marked bounded packing after reopen and portable clone (target first: ${targetFirst})`, async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "bounded-prefix-upgrade-")), file = join(directory, "state.sqlite");
  let store = new ProjectStore(file); const clone = new ProjectStore(":memory:");
  try {
    const oldProject = seed(store, 1, 14), oldTask = retainBinaryLayout(store, oldProject, targetFirst);
    const project = seed(store, 1, 14);
    const options = { gapMode: "epic" as const, focusEpicID: "orders", candidateFirst: targetFirst, research: false };
    const pause = (p: Project) => new DiscoveryService(store, { async analyze() {
      return { ...empty(), questions: [{ epicID: "orders", text: "Which explicit recovery behavior should be used?", whyItMatters: "Preserve a deliberate human choice",
        evidenceIDs: [p.requirements[0]!.id], options: [{ label: "Keep", consequence: "Keep this order" }, { label: "Cancel", consequence: "Cancel this order" }] }] };
    } }, { stagedLimits: { requests: 1, durationMs: 300000 } }).analyze(p.id, p.revision, options);
    const old = await pause(oldProject), current = await pause(project);
    assert.equal(old.status, "interrupted", old.diagnostic); assert.equal(current.status, "interrupted", current.diagnostic);
    assert.equal(old.context!.epicReview!.recordGrouping, targetFirst ? "target-decision-units-v3" : "pending-question-units-v2");
    assert.equal(current.context!.epicReview!.recordGrouping, targetFirst ? "decision-support-units-v5" : "pending-question-units-v3");
    assert.deepEqual(epicReviewBatches(oldProject, old.context!.epicReview!), oldTask.batches);
    assert.ok(current.discoveryMetrics!.planningProgress!.recordStagePacking!.detailedCharacters > 0);
    const saved = [store.getJob(old.id), store.getJob(current.id)], originals = [oldProject, project]; store.close();
    let db = new Database(file);
    const row = (db.prepare("SELECT payload FROM jobs WHERE id=?").get(current.id) as { payload: string }).payload;
    const future = JSON.parse(row); future.context.epicReview.recordGrouping = "future-prefix-packing";
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(future), current.id);
    db.exec("DELETE FROM migration_history WHERE version>=97; PRAGMA user_version=96;"); db.close();
    assert.throws(() => new ProjectStore(file));
    db = new Database(file); assert.equal(db.pragma("user_version", { simple: true }), 96);
    assert.equal(db.prepare("SELECT 1 FROM migration_history WHERE version=97").get(), undefined);
    assert.equal((db.prepare("SELECT payload FROM jobs WHERE id=?").get(current.id) as { payload: string }).payload, JSON.stringify(future));
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(row, current.id); db.close();
    for (let i = 0; i < 2; i++) {
      store = new ProjectStore(file); assert.deepEqual([store.getJob(old.id), store.getJob(current.id)], saved);
      assert.deepEqual(originals.map(p => store.get(p.id)), originals); if (i === 0) store.close();
    }
    const wire = renderWorkspace(project, undefined, continuationState(project, store.jobs(project.id), [], revision => store.get(project.id, revision)));
    const state = JSON.parse(wire["state.json"]!); assert.equal(state.formatVersion, targetFirst ? 70 : 67, "Fresh work retains its grouping and exact check contracts");
    assert.throws(() => decodePortable({ ...wire, "state.json": JSON.stringify({ ...state, formatVersion: 65 }) }, project.model), targetFirst ? /format 70/ : /format 67/);
    const older = renderWorkspace(oldProject, undefined, continuationState(oldProject, store.jobs(oldProject.id), [], revision => store.get(oldProject.id, revision)));
    assert.ok(JSON.parse(older["state.json"]!).formatVersion < 66, "Old marked paid work does not acquire a new reader requirement");
    const folder = join(directory, "portable"); mkdirSync(folder); store.connectWorkspace(project.id, project.revision, folder);
    clone.openWorkspace(folder, project.model);
    for (const target of [store, clone]) {
      let calls = 0;
      const done = await new DiscoveryService(target, { async analyze(_p, { context }) {
        calls++;
        const phase = (context.data as { stagedGuardrailReview: { phase: string } }).stagedGuardrailReview.phase;
        return phase === "validate" ? { guardrailVerdict: { keepQuestions: [0], keepRequirements: [] } } : empty();
      } }).analyze(project.id, project.revision, options);
      assert.equal(done.status, "completed", done.diagnostic); assert.ok(calls > 0);
      assert.deepEqual(done.retrievalWork!.epicStages!.receipts.slice(0, current.retrievalWork!.epicStages!.receipts.length), current.retrievalWork!.epicStages!.receipts);
      assert.equal(done.retrievalWork!.epicStages!.planKey, current.retrievalWork!.epicStages!.planKey);
      const progress = done.discoveryMetrics!.planningProgress!;
      if (progress.continuation?.mode === "direct") assert.equal(progress.recordStagePacking, undefined, "Uninstrumented direct reconstruction stays unknown");
      else {
        assert.ok(progress.recordStagePacking!.probes >= 0);
        if (progress.recordStagePacking!.probes) assert.ok(progress.recordStagePacking!.detailedCharacters > 0,
          "A cold clone may revalidate the exact saved layout locally; reconstruction is not another paid read");
      }
    }
  } finally { clone.close(); try { store.close(); } catch { /* Startup failure closes itself. */ } rmSync(directory, { recursive: true, force: true }); }
});

for (const outcome of ["replace", "exhaust"] as const) test(`Project-wide target metadata preserves charged correction authority and original bodies: ${outcome}`, async () => {
  const store = new ProjectStore(":memory:");
  try {
    let p = store.create("Project-wide metadata fixture", "Choose shared recovery behavior", { providerID: "openai", modelID: "fixture" });
    for (let i = 0; i < 14; i++) p = store.note(p.id, p.revision, exact(`project-target-${i}`), "project");
    const job = store.beginJob(p.id, p.revision).job; store.claimJob(job.id, Date.now() + 60000);
    store.finishJob(job.id, { ...empty(), requirements: [{ epicID: "project", statement: "Keep shared recovery decisions explicit", rationale: "Original idea",
      sourceIDs: p.sources.map(source => source.id), acceptance: ["Recovery behavior follows the chosen project rule"] }] });
    p = store.get(p.id);
    const target = p.requirements[0]!.id;
    const question = { epicID: "project", text: "Which shared recovery outcome should apply?", whyItMatters: "Clarify the shared rule", evidenceIDs: [target],
      options: [{ label: "Keep", consequence: "Retain the failed operation" }, { label: "Cancel", consequence: "Cancel the failed operation" }] };
    let reads = 0, checks = 0;
    const result = await new DiscoveryService(store, { async analyze(_project, { context }) {
      const stage = (context.data as { stagedGuardrailReview: { phase: string } }).stagedGuardrailReview;
      assert.ok(stage);
      if (stage.phase === "validate") { checks++; return { guardrailVerdict: { keepQuestions: [0], keepRequirements: [] } }; }
      reads++;
      assert.ok(context.manifest.includedIDs.includes(target));
      assert.match(discoveryPrompt(p, context, false), /Project-wide questions .*MUST OMIT updateTargets/);
      if (reads === 1 || outcome === "exhaust") return { ...empty(), questions: [{ ...question, updateTargets: { format: 1, requirementIDs: [target] } }] };
      assert.ok((context.data as { citationCorrection?: unknown }).citationCorrection);
      return { ...empty(), questions: [question] };
    } }).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "project", candidateFirst: true, research: false });
    const work = result.retrievalWork!.epicStages!;
    const current = store.get(p.id);
    const portable = decodePortable(renderWorkspace(current, emptyExecution(), continuationState(current, store.jobs(p.id), [], revision => store.get(p.id, revision))), current.model);
    assert.deepEqual(portable.continuation.jobs.find(job => job.id === result.id)?.retrievalWork?.epicStages?.citationCorrections,
      work.citationCorrections, "Portable adoption retains rejected target metadata as dated history, never as a published question");
    if (outcome === "exhaust") {
      assert.equal(reads, 3); assert.equal(checks, 0); assert.equal(result.retrievalWork!.attempts, 3);
      assert.equal(work.citationCorrections!.length, 3); assert.equal(work.receipts.length, 0);
      assert.deepEqual(store.get(p.id), p);
      await new DiscoveryService(store, { async analyze() { assert.fail("Repeated continuation cannot renew exhausted target corrections"); } })
        .analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "project", candidateFirst: true, research: false });
      return;
    }
    assert.equal(result.status, "completed", result.diagnostic);
    assert.equal(reads, 2); assert.ok(checks > 0);
    assert.equal(work.receipts[0]!.attempts, 2);
    assert.equal(work.citationCorrections!.length, 1);
    assert.deepEqual(work.citationCorrections![0]!.response.questions[0]!.updateTargets, { format: 1, requirementIDs: [target] });
    assert.equal(store.get(p.id).questions[0]!.updateTargets, undefined);
    assert.deepEqual(store.get(p.id).requirements, p.requirements);
  } finally { store.close(); }
});

test("explicit discovery retry retains a transport-failed screen's attempt and does not replay other completed frontiers", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const { p } = verificationFixture(store), options = { gapMode: "epic" as const, focusEpicID: "orders", candidateFirst: true, research: false };
    let calls = 0;
    const service = new DiscoveryService(store, { async analyze() {
      if (++calls === 1) throw new Error("Transport: fetch failed");
      return empty();
    } });
    const failed = await service.analyze(p.id, p.revision, options);
    assert.equal(failed.status, "failed"); assert.equal(failed.retrievalWork!.attempts, 1);
    const original = structuredClone(failed);
    const done = await service.analyze(p.id, p.revision, options);
    assert.equal(calls, 2); assert.equal(done.status, "completed", done.diagnostic);
    assert.equal(done.retrievalWork!.epicStages!.receipts[0]!.attempts, 2);
    assert.equal(done.retrievalWork!.epicStages!.emptyCompletion, "no-surviving-proposals");
    assert.deepEqual(store.getJob(failed.id), original);
    assert.equal(store.logHistory(p.id, { jobID: done.id }).entries[0]!.status, "completed");
    assert.equal(store.logHistory(p.id, { jobID: done.id }).entries[0]!.explorationOutcome, "empty-screen");
    assert.equal(store.logHistory(p.id, { problems: "true" }).entries.some(e => e.id === done.id), false);
    assert.equal(store.logHistory(p.id, { problems: "true" }).entries.some(e => e.id === failed.id), true);
    assert.equal(store.discoveryDiagnostics(p.id, [done.id]).runs[0]!.status, "completed");
  } finally { store.close(); }
});

test("target-first candidate screens front-load exact saved decisions without changing old layouts or the mandatory evidence union", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 1, 14);
    const requirement = p.requirements[0]!;
    p.questions.push({ id: "zz-question", epicID: "orders", status: "answered", sourceID: "zz-answer", text: "Which recovery policy?",
      whyItMatters: "Keep the explicit choice", evidenceIDs: [requirement.id],
      options: [{ label: "Retry", consequence: "Try again" }, { label: "Stop", consequence: "Keep saved state" }] });
    p.sources.push({ id: "zz-answer", epicID: "orders", kind: "answer", questionID: "zz-question", text: "Never retry automatically" });
    requirement.sourceIDs.push("zz-answer");
    const old = planEpicReview(p, [], "orders", [], undefined, { freshRecordGrouping: "pending-question-units-v2" }).task!;
    assert.equal(old.review.recordGrouping, "pending-question-units-v2");
    const ranked = planEpicReview(p, [], "orders", [], undefined, { targetFirst: true }).task!;
    assert.equal(ranked.review.recordGrouping, "decision-support-units-v5");
    assert.ok(!old.batches![0]!.manifest.includedIDs.includes("zz-answer"));
    assert.ok(ranked.batches![0]!.manifest.includedIDs.includes("zz-answer"));
    assert.ok(ranked.batches![0]!.manifest.includedIDs.includes("zz-question"));
    const inventory = (batches: NonNullable<typeof old.batches>) => [...new Set(batches.flatMap(b => b.manifest.includedIDs))].sort();
    assert.deepEqual(inventory(ranked.batches!), inventory(old.batches!));
    assert.deepEqual(stagedEpicReview(p, old.review).contexts, old.batches, "The old layout remains byte-for-byte reconstructible");
    console.log(JSON.stringify({ fixtureOnly: true, oldFirstScreenHasTargetAnswer: false, newFirstScreenHasTargetAnswer: true,
      mandatoryRecords: inventory(old.batches!).length }));
  } finally { store.close(); }
});

test("81 to 82 preserves paid older layouts and attempts across rollback and repeated startup", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "target-reader-upgrade-")), file = join(directory, "state.sqlite");
  let store = new ProjectStore(file);
  try {
    const p = seed(store, 1, 14);
    const legacy = stagedHistoryFixture(store, p, "staged-dense-records-v5", p.requirements, "pending-question-units-v2");
    const retained = store.beginJob(p.id, p.revision).job; store.claimJob(retained.id, Date.now() + 60000);
    store.checkpointRetrieval(retained.id, legacy.job.retrievalWork!, legacy.staged.contexts[0]!.manifest);
    store.failJob(retained.id, "interrupted", "Retain the historical binary-prefix schedule and its charged attempts");
    const paused = await new DiscoveryService(store, { async analyze() { return empty(); } },
      { stagedLimits: { requests: 1, durationMs: 300000 } }).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders" });
    assert.equal(paused.context!.epicReview!.recordGrouping, "pending-question-units-v2");
    const original = JSON.stringify(paused), future = structuredClone(paused);
    (future.context!.epicReview as { recordGrouping: string }).recordGrouping = "future-target-units";
    store.close();
    const db = new Database(file);
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(future), paused.id);
    db.exec("DELETE FROM migration_history WHERE version>=82; PRAGMA user_version=81"); db.close();
    assert.throws(() => new ProjectStore(file));
    const repair = new Database(file);
    assert.equal(repair.pragma("user_version", { simple: true }), 81);
    assert.equal((repair.prepare("SELECT payload FROM jobs WHERE id=?").get(paused.id) as { payload: string }).payload, JSON.stringify(future));
    repair.prepare("UPDATE jobs SET payload=? WHERE id=?").run(original, paused.id); repair.close();
    for (let i = 0; i < 2; i++) {
      store = new ProjectStore(file); assert.deepEqual(store.getJob(paused.id), paused); store.close();
    }
    store = new ProjectStore(file);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("target-first packing schedules a saved question/answer unit once, reducing preparation and repeated evidence", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 1, 14), requirement = p.requirements[0]!;
    for (let i = 0; i < 100; i++) {
      const id = String(i).padStart(3, "0");
      p.questions.push({ id: `a-question-${id}`, epicID: "orders", status: "answered", sourceID: `z-answer-${id}`,
        text: `Saved recovery choice ${i}`, whyItMatters: "Preserve the original decision", evidenceIDs: [requirement.id],
        options: [{ label: "Retain", consequence: "Keep" }, { label: "Discard", consequence: "Remove" }] });
      p.sources.push({ id: `z-answer-${id}`, epicID: "orders", kind: "answer", questionID: `a-question-${id}`, text: exact(`answer-${i}`).slice(0, 2000) });
      requirement.sourceIDs.push(`z-answer-${id}`);
    }
    const base = planEpicReview(p, [], "orders").task!.review;
    let oldPreparations = 0, newPreparations = 0;
    const old = stagedEpicReview(p, { ...base, recordGrouping: "pending-question-units-v2" }, () => oldPreparations++);
    const next = stagedEpicReview(p, { ...base, recordGrouping: "target-decision-units-v3" }, () => newPreparations++);
    const union = (batches: typeof old.contexts) => [...new Set(batches.flatMap(b => b.manifest.includedIDs))].sort();
    assert.deepEqual(union(next.contexts), union(old.contexts));
    assert.ok(next.contexts.length < old.contexts.length);
    assert.ok(newPreparations < oldPreparations);
    console.log(JSON.stringify({ fixtureOnly: true, oldBatches: old.contexts.length, newBatches: next.contexts.length, oldPreparations, newPreparations }));
  } finally { store.close(); }
});

test("exact record-staged layouts reuse bounded local computation without mutating outputs or ignoring changed evidence", () => {
  const store = new ProjectStore(":memory:");
  try {
    const { p, task } = verificationFixture(store), cache: NonNullable<EpicPlanningOptions["cache"]> = new Map();
    let cold = 0, warm = 0, changed = 0;
    const first = stagedEpicReview(p, task.review, () => cold++, undefined, { cache });
    const original = structuredClone(first);
    first.contexts[0]!.manifest.includedIDs.push("Caller mutation");
    const second = stagedEpicReview(p, task.review, () => warm++, undefined, { cache });
    assert.deepEqual(second, original); assert.equal(JSON.stringify(second), JSON.stringify(original));
    assert.ok(cold > 0); assert.equal(warm, 0);
    const edited = structuredClone(p); edited.sources[0]!.text += " Preserve a new human constraint.";
    const next = stagedEpicReview(edited, task.review, () => changed++, undefined, { cache });
    assert.ok(changed > 0, "Same-revision replacement cannot reuse changed evidence");
    assert.notDeepEqual(next.contexts, original.contexts);
    assert.deepEqual(next, stagedEpicReview(edited, task.review));
    console.log(JSON.stringify({ fixtureOnly: true, coldLayoutPreparations: cold, warmLayoutPreparations: warm }));
  } finally { store.close(); }
});

test("modern planning cache hits do not serialize legacy-only job metadata or probe old namespaces", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 1), original = store.jobs(p.id)[0]!;
    const job = { ...original, discoveryMetrics: new Proxy({} as NonNullable<Job["discoveryMetrics"]>, {
      ownKeys() { assert.fail("Warm planning must not hash the raw legacy metrics graph"); },
    }) };
    let receiptLoads = 0, contextLoads = 0;
    const plan = await prepareEpicReview(p, [job], "orders", [], {
      signal: new AbortController().signal, readRevision: revision => store.get(p.id, revision), onProgress() {},
      loadReceipts(key) {
        receiptLoads++; assert.equal(key, epicPlanningInputKey(p, [original], "orders", []));
        return new Map([["0".repeat(64), { format: 1, tasks: [], decisions: { newPackage: 0, noCompatibleSavedPackage: 0, compatibleSavedPackage: 0 } }]]);
      },
      loadContexts(key) {
        contextLoads++; assert.equal(key, epicPlanningContextInputKey(p));
        return new Map([["0".repeat(64), { format: 1, outcome: "policy-miss" }]]);
      },
    });
    assert.equal(receiptLoads, 1); assert.equal(contextLoads, 1);
    assert.deepEqual(plan.task!.review, planEpicReview(p, [original], "orders").task!.review);
  } finally { store.close(); }
});

test("relevance-first verification moves matching evidence earlier without changing a fitting group or dropping mandatory checks", async () => {
  const store = new ProjectStore(":memory:");
  try {
    let p = seed(store, 1, 14, false, true);
    const draft = { ...empty(), questions: [{ epicID: "orders", text: "Which recovery policy should apply?", whyItMatters: "Choose recovery behavior",
      evidenceIDs: [p.sources[0]!.id], options: [{ label: "Retry", consequence: "Try again" }, { label: "Stop", consequence: "Keep saved state" }] }] };
    let batches = planEpicReview(p, [], "orders").task!.batches;
    for (let count = 15; count < 32 && (!batches || !planEpicVerification(p, batches, draft, "independent-frontier-v1")); count++) {
      p = seed(store, 1, count, false, true); draft.questions[0]!.evidenceIDs = [p.sources[0]!.id];
      batches = planEpicReview(p, [], "orders").task!.batches;
    }
    assert.ok(batches);
    const legacy = planEpicVerification(p, batches, draft, "independent-frontier-v1", "frozen-epic-verification-v1")!;
    const firstIDs = new Set(legacy.groups[0]), targetID = legacy.groups.at(-1)!.filter(id => !firstIDs.has(id) && p.sources.some(s => s.id === id && s.kind === "note")).at(-1)!;
    assert.ok(targetID);
    draft.questions[0]!.text = `Which ${p.sources.find(s => s.id === targetID)!.text.split(" ")[0]} recovery policy should apply?`;
    const oldPlan = planEpicVerification(p, batches, draft, "independent-frontier-v1", "frozen-epic-verification-v1")!;
    const next = planEpicVerification(p, batches, draft, "independent-frontier-v1")!;
    assert.ok(next); assert.equal(next.policy, "relevance-first-epic-verification-v2");
    assert.ok(next.groups[0]!.includes(targetID)); assert.ok(!oldPlan.groups[0]!.includes(targetID));
    assert.deepEqual(next.groups.map(g => JSON.stringify(g)).sort(), oldPlan.groups.map(g => JSON.stringify(g)).sort());
    const work = { format: 1 as const, planKey: epicBatchKey(batches), batches: batches.length, phase: "validate" as const,
      nextBatch: 0, candidates: draft, receipts: [], verification: next, proposalPolicy: "independent-frontier-v1" as const };
    const checks = epicVerificationContexts(p, batches, work);
    assert.deepEqual([...new Set(checks.flatMap(c => c.manifest.includedIDs))].sort(), [...new Set(batches.flatMap(c => c.manifest.includedIDs))].sort());
    const tampered = structuredClone(work); tampered.verification.groups.reverse();
    assert.throws(() => epicVerificationContexts(p, batches, tampered), /frozen draft|mandatory evidence/);
    const rejectionPosition = (plan: typeof next) => plan.groups.findIndex(ids => ids.includes(targetID)) + 1;
    assert.ok(rejectionPosition(next) < rejectionPosition(oldPlan));
    let reads = 0, checkCalls = 0;
    const done = await new DiscoveryService(store, { async analyze(_project, { context }) {
      const phase = (context.data as { stagedGuardrailReview: { phase: string } }).stagedGuardrailReview.phase;
      if (phase === "discover") return reads++ ? empty() : draft;
      checkCalls++;
      return { guardrailVerdict: { keepQuestions: context.manifest.includedIDs.includes(targetID) ? [] : [0], keepRequirements: [] } };
    } }).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(done.status, "completed", done.diagnostic); assert.equal(reads, batches.length); assert.equal(checkCalls, 1);
    assert.equal(done.retrievalWork!.epicStages!.emptyCompletion, "no-surviving-proposals");
    assert.equal(store.get(p.id).questions.length, 0); assert.deepEqual(store.get(p.id).sources, p.sources);
    console.log(JSON.stringify({ fixtureOnly: true, oldChecksBeforeRejection: rejectionPosition(oldPlan), newChecksBeforeRejection: rejectionPosition(next), fullSurvivorChecks: next.groups.length }));
  } finally { store.close(); }
});

test("77 to 78 preserves a paid v1 verification layout across rollback, repeated reopen, portable adoption and explicit continuation", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "verification-v1-upgrade-")), file = join(directory, "state.sqlite");
  let store = new ProjectStore(file);
  try {
    const { p, draft } = verificationFixture(store); const task = retainBinaryLayout(store, p); let reads = 0;
    const paused = await new DiscoveryService(store, { async analyze() { return reads++ ? empty() : draft; } },
      { stagedLimits: { requests: task.batches!.length, durationMs: 300000 } }).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    const old = structuredClone(paused), stages = old.retrievalWork!.epicStages!;
    stages.verification = planEpicVerification(p, task.batches!, stages.candidates, stages.proposalPolicy, "frozen-epic-verification-v1")!;
    const checks = epicVerificationContexts(p, task.batches!, stages);
    old.retrievalWork!.attempts = 1; old.status = "cancelled"; old.diagnostic = "Curated old paid v1 check cancellation";
    old.context = epicStageContext(checks[0]!, stages).manifest;
    store.close();
    const db = new Database(file), original = JSON.stringify(old), invalid = structuredClone(old);
    (invalid.retrievalWork!.epicStages!.verification as { policy: string }).policy = "future-verification-policy";
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(invalid), old.id);
    db.exec("DELETE FROM migration_history WHERE version>=78; PRAGMA user_version=77"); db.close();
    assert.throws(() => new ProjectStore(file));
    const repair = new Database(file); assert.equal(repair.pragma("user_version", { simple: true }), 77);
    assert.equal((repair.prepare("SELECT payload FROM jobs WHERE id=?").get(old.id) as { payload: string }).payload, JSON.stringify(invalid));
    repair.prepare("UPDATE jobs SET payload=? WHERE id=?").run(original, old.id); repair.close();
    for (let reopen = 0; reopen < 2; reopen++) {
      store = new ProjectStore(file); assert.deepEqual(store.getJob(old.id), old); store.close();
    }
    store = new ProjectStore(file);
    const wire = renderWorkspace(p, undefined, continuationState(p, store.jobs(p.id), [], revision => store.get(p.id, revision)));
    assert.equal(JSON.parse(wire["state.json"]!).formatVersion, 49, "Old frozen layouts do not require the new reader format");
    assert.deepEqual(decodePortable(wire, p.model).continuation.jobs.find(j => j.id === old.id)!.retrievalWork, old.retrievalWork);
    const folder = join(directory, "original"), cloneFolder = join(directory, "clone"); mkdirSync(folder);
    store.connectWorkspace(p.id, p.revision, folder); cpSync(folder, cloneFolder, { recursive: true });
    const clone = new ProjectStore(":memory:");
    try { clone.openWorkspace(cloneFolder, p.model); assert.deepEqual(clone.getJob(old.id).retrievalWork, old.retrievalWork); }
    finally { clone.close(); }
    let calls = 0;
    const done = await new DiscoveryService(store, { async analyze(_project, { context }) {
      assert.deepEqual(context.manifest.includedIDs, checks[calls++]!.manifest.includedIDs);
      return { guardrailVerdict: { keepQuestions: [0], keepRequirements: [] } };
    } }).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(done.status, "completed", done.diagnostic); assert.equal(calls, checks.length);
    assert.deepEqual(done.retrievalWork!.epicStages!.verification, stages.verification);
    assert.equal(done.retrievalWork!.epicStages!.receipts[task.batches!.length]!.attempts, 2);
    assert.deepEqual(store.getJob(old.id), old);
  } finally { if ((store as unknown as { db: Database.Database }).db.open) store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("independent-frontier guidance fits the original full-draft envelope and never changes a legacy request", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 1, 10), contexts = planEpicReview(p, [], "orders").task!.batches!;
    const draft = emptyEpicDraft(); draft.summary += "x".repeat(8000 - JSON.stringify(draft).length);
    for (const context of contexts) {
      const legacy = epicStageContext(context, { phase: "discover", nextBatch: 15, batches: 16, candidates: draft });
      const frontier = epicStageContext(context, { phase: "discover", nextBatch: 15, batches: 16, candidates: draft, proposalPolicy: "independent-frontier-v1" });
      assert.match((frontier.data as { stagedGuardrailReview: { instruction: string } }).stagedGuardrailReview.instruction, /several genuinely independent/);
      assert.doesNotMatch((legacy.data as { stagedGuardrailReview: { instruction: string } }).stagedGuardrailReview.instruction, /several genuinely independent/);
      assert.ok(frontier.manifest.characters <= reservedStageCharacters(context));
      assert.deepEqual(frontier.manifest.includedIDs, legacy.manifest.includedIDs);
    }
  } finally { store.close(); }
});

test("frozen discovery verification packs exact evidence and preserves all paid reads through cancellation, clone and final checks", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "epic-verification-")), file = join(directory, "state.sqlite");
  let store = new ProjectStore(file);
  try {
    let p = seed(store, 1, 14), selected: ReturnType<typeof planEpicReview>["task"];
    const draft = { ...empty(), questions: [{ epicID: "orders", text: "How should a failed order be recovered?", whyItMatters: "Choose recovery behavior",
      evidenceIDs: [p.sources[0]!.id], options: [{ label: "Retry", consequence: "Try again" }, { label: "Stop", consequence: "Keep saved state" }] }] };
    for (let i = 14; i < 32; i++) {
      const task = planEpicReview(p, [], "orders").task;
      if (task?.batches && planEpicVerification(p, task.batches, draft, "independent-frontier-v1")) { selected = task; break; }
      p = store.note(p.id, p.revision, exact(`packing-${i}`), "project");
    }
    assert.ok(selected?.batches, "Curated exact evidence must demonstrate a smaller actual-draft plan");
    selected = retainBinaryLayout(store, p);
    assert.ok(selected.batches);
    const reads = selected.batches.length; let readCalls = 0;
    const paused = await new DiscoveryService(store, { async analyze() { return readCalls++ ? empty() : draft; } },
      { stagedLimits: { requests: reads, durationMs: 300000 } }).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(paused.status, "interrupted", paused.diagnostic);
    const work = paused.retrievalWork!.epicStages!; assert.ok(work.verification);
    assert.equal(work.receipts.length, reads); assert.ok(work.verification.groups.length < reads);
    const checks = epicVerificationContexts(p, selected.batches, work);
    assert.deepEqual([...new Set(checks.flatMap(c => c.manifest.includedIDs))].sort(), [...new Set(selected.batches.flatMap(c => c.manifest.includedIDs))].sort());
    const tampered = structuredClone(work); tampered.verification!.groups[0]!.pop();
    assert.throws(() => validateEpicStages(p, selected!.review, tampered, selected!.batches), /frozen draft|mandatory evidence/);
    const wire = renderWorkspace(p, undefined, continuationState(p, store.jobs(p.id), [], revision => store.get(p.id, revision)));
    assert.equal(JSON.parse(wire["state.json"]!).formatVersion, 50);
    assert.throws(() => decodePortable({ ...wire, "state.json": JSON.stringify({ ...JSON.parse(wire["state.json"]!), formatVersion: 49 }) }, p.model), /format 50/);
    const imported = decodePortable(wire, p.model); assert.deepEqual(imported.continuation.jobs.find(j => j.id === paused.id)!.retrievalWork, paused.retrievalWork);
    store.close();
    const db = new Database(file), row = (db.prepare("SELECT payload FROM jobs WHERE id=?").get(paused.id) as { payload: string }).payload;
    const future = JSON.parse(row); future.retrievalWork.epicStages.verification.policy = "future-policy";
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(future), paused.id);
    db.exec("DELETE FROM migration_history WHERE version>=77; PRAGMA user_version=76"); db.close();
    assert.throws(() => new ProjectStore(file));
    const repair = new Database(file); assert.equal(repair.pragma("user_version", { simple: true }), 76);
    assert.equal((repair.prepare("SELECT payload FROM jobs WHERE id=?").get(paused.id) as { payload: string }).payload, JSON.stringify(future));
    repair.prepare("UPDATE jobs SET payload=? WHERE id=?").run(row, paused.id); repair.close();
    for (const policy of [null, "x".repeat(1024)]) {
      const invalid = JSON.parse(row); invalid.retrievalWork.epicStages.proposalPolicy = policy;
      const connection = new Database(file);
      connection.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(invalid), paused.id);
      connection.exec("DELETE FROM migration_history WHERE version>=77; PRAGMA user_version=76"); connection.close();
      assert.throws(() => new ProjectStore(file));
      const restored = new Database(file); assert.equal(restored.pragma("user_version", { simple: true }), 76);
      assert.equal((restored.prepare("SELECT payload FROM jobs WHERE id=?").get(paused.id) as { payload: string }).payload, JSON.stringify(invalid));
      restored.prepare("UPDATE jobs SET payload=? WHERE id=?").run(row, paused.id); restored.close();
    }
    for (let i = 0; i < 2; i++) { store = new ProjectStore(file); assert.deepEqual(store.getJob(paused.id), paused); store.close(); }
    store = new ProjectStore(file);
    const originalFolder = join(directory, "original"), cloneFolder = join(directory, "clone"); mkdirSync(originalFolder);
    store.connectWorkspace(p.id, p.revision, originalFolder); cpSync(originalFolder, cloneFolder, { recursive: true });
    const clone = new ProjectStore(":memory:");
    try {
      clone.openWorkspace(cloneFolder, p.model);
      assert.deepEqual(clone.getJob(paused.id).retrievalWork, paused.retrievalWork);
    } finally { clone.close(); }
    const stop = new AbortController(); let cancelledCalls = 0;
    const cancelled = await new DiscoveryService(store, { async analyze() { cancelledCalls++; stop.abort(); return { guardrailVerdict: { keepQuestions: [0], keepRequirements: [] } }; } })
      .analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false, signal: stop.signal });
    assert.equal(cancelled.status, "cancelled"); assert.equal(cancelledCalls, 1); assert.equal(cancelled.retrievalWork!.attempts, 1);
    assert.deepEqual(cancelled.retrievalWork!.epicStages!.verification, work.verification);
    let checkCalls = 0;
    const done = await new DiscoveryService(store, { async analyze(_project, { context }) {
      checkCalls++; assert.equal((context.data as { stagedGuardrailReview: { phase: string } }).stagedGuardrailReview.phase, "validate");
      return { guardrailVerdict: { keepQuestions: [0], keepRequirements: [] } };
    } }).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(done.status, "completed", done.diagnostic); assert.equal(readCalls, reads); assert.equal(checkCalls, checks.length);
    assert.deepEqual(store.getJob(paused.id), paused); assert.deepEqual(store.getJob(cancelled.id), cancelled);
    assert.equal(store.get(p.id).questions.length, 1);
    assert.equal(done.retrievalWork!.epicStages!.receipts[reads]!.attempts, 2, "Cancelled check remains charged");
    console.log(JSON.stringify({ fixtureOnly: true, discoveryReads: reads, originalChecks: reads, packedChecks: checks.length }));
  } finally { if ((store as unknown as { db: Database.Database }).db.open) store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("an already-started original discovery check keeps its paid layout and remaining attempts", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const { p, task, draft } = verificationFixture(store); let calls = 0;
    const paused = await new DiscoveryService(store, { async analyze() { return calls++ ? empty() : draft; } },
      { stagedLimits: { requests: task.batches!.length, durationMs: 300000 } }).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.ok(paused.retrievalWork!.epicStages!.verification);
    // Curated prior-version checkpoint: all real read receipts are unchanged;
    // one attempt is already charged to the original, un-repacked first check.
    const legacy = structuredClone(paused); delete legacy.retrievalWork!.epicStages!.verification;
    legacy.retrievalWork!.attempts = 1; legacy.status = "failed"; legacy.diagnostic = "Original check interrupted";
    legacy.context = epicStageContext(task.batches![0]!, legacy.retrievalWork!.epicStages!).manifest;
    (store as unknown as { db: Database.Database }).db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(legacy), legacy.id);
    let checks = 0;
    const done = await new DiscoveryService(store, { async analyze() { checks++; return { guardrailVerdict: { keepQuestions: [0], keepRequirements: [] } }; } })
      .analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false, candidateFirst: true });
    assert.equal(done.status, "completed", done.diagnostic); assert.equal(done.retrievalWork!.epicStages!.verification, undefined);
    assert.equal(done.retrievalWork!.epicStages!.discoveryPolicy, undefined, "New opt-in cannot relabel a paid all-read checkpoint");
    assert.equal(checks, task.batches!.length); assert.equal(done.retrievalWork!.epicStages!.receipts[task.batches!.length]!.attempts, 2);
    assert.deepEqual(store.getJob(legacy.id), legacy);
  } finally { store.close(); }
});

for (const outcome of ["malformed", "stale", "empty"] as const) test(`packed discovery checks retain paid work after ${outcome} without unsafe publication`, async () => {
  const store = new ProjectStore(":memory:");
  try {
    const { p, task, draft } = verificationFixture(store); let reads = 0;
    const paused = await new DiscoveryService(store, { async analyze() { return reads++ ? empty() : draft; } },
      { stagedLimits: { requests: task.batches!.length, durationMs: 300000 } }).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    let calls = 0;
    let result = await new DiscoveryService(store, { async analyze() {
      calls++;
      if (outcome === "malformed") return { guardrailVerdict: { keepQuestions: [4], keepRequirements: [] } };
      if (outcome === "stale") store.note(p.id, store.projectRevision(p.id), "Human decision wins over stale verification", "project");
      return { guardrailVerdict: { keepQuestions: outcome === "empty" ? [] : [0], keepRequirements: [] } };
    } }).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(result.status, outcome === "malformed" ? "failed" : outcome === "stale" ? "stale" : "completed", result.diagnostic);
    assert.equal(store.get(p.id).questions.length, 0); assert.deepEqual(store.getJob(paused.id), paused);
    assert.deepEqual(result.retrievalWork!.epicStages!.verification, paused.retrievalWork!.epicStages!.verification);
    assert.equal(reads, task.batches!.length);
    if (outcome === "malformed") {
      assert.equal(result.retrievalWork!.attempts, 1); assert.equal(calls, 1, "A malformed verdict stops rather than retrying automatically");
      for (let attempt = 2; attempt <= 3; attempt++) {
        result = await new DiscoveryService(store, { async analyze() { calls++; return { guardrailVerdict: { keepQuestions: [4], keepRequirements: [] } }; } })
          .analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
        assert.equal(result.status, "failed", result.diagnostic); assert.equal(result.retrievalWork!.attempts, attempt);
        assert.deepEqual(result.retrievalWork!.epicStages!.verification, paused.retrievalWork!.epicStages!.verification);
      }
      assert.equal(result.retrievalWork!.attempts, 3); assert.equal(calls, 3);
      let repeats = 0;
      await new DiscoveryService(store, { async analyze() { repeats++; throw new Error("Exhausted checks must not dispatch"); } })
        .analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
      assert.equal(repeats, 0); assert.deepEqual(store.getJob(result.id), result);
    } else assert.equal(calls, 1);
    if (outcome === "empty") assert.equal(result.retrievalWork!.epicStages!.emptyCompletion, "no-surviving-proposals");
  } finally { store.close(); }
});

for (const outcome of ["keep", "empty", "reject", "malformed", "stale"] as const) test(`candidate-first ${outcome} uses one screen, retains evidence checks and cannot establish scope completeness`, async () => {
  const store = new ProjectStore(":memory:");
  try {
    const { p, task, draft } = verificationFixture(store), checked = new Set<string>();
    let reads = 0, checks = 0;
    const options = { gapMode: "epic" as const, focusEpicID: "orders", research: false, candidateFirst: true };
    const result = await new DiscoveryService(store, { async analyze(_project, { context }) {
      const stage = (context.data as { stagedGuardrailReview: { phase: string } }).stagedGuardrailReview;
      if (stage.phase === "discover") { reads++; return outcome === "empty" ? empty() : draft; }
      checks++; context.manifest.includedIDs.forEach(id => checked.add(id));
      if (outcome === "stale") store.note(p.id, store.projectRevision(p.id), "Human input wins", "project");
      return { guardrailVerdict: { keepQuestions: outcome === "reject" ? [] : outcome === "malformed" ? [9] : [0], keepRequirements: [] } };
    } }).analyze(p.id, p.revision, options);
    assert.equal(reads, 1);
    assert.equal(result.status, outcome === "malformed" ? "failed" : outcome === "stale" ? "stale" : "completed", result.diagnostic);
    const work = result.retrievalWork!.epicStages!;
    assert.equal(work.discoveryPolicy, "candidate-first-v1");
    assert.equal(work.receipts.filter(r => r.phase === "discover").length, 1);
    const diagnostic = store.discoveryDiagnostics(p.id, [result.id]).runs[0]!.savedWork;
    assert.equal(diagnostic.candidateOnly, true);
    assert.equal(diagnostic.totalSteps, 1 + (work.verification?.groups.length ?? work.batches));
    assert.equal(store.get(p.id).questions.length, outcome === "keep" ? 1 : 0);
    if (outcome === "keep") {
      for (const id of new Set(task.batches!.flatMap(b => b.manifest.includedIDs))) assert.ok(checked.has(id), `Mandatory evidence ${id} was checked`);
      assert.equal(checks, work.verification!.groups.length);
      assert.equal(work.verification!.policy, "candidate-first-verification-v3");
      assert.ok(result.context!.selectionReason?.includes("not establish"));
      const single = planEpicVerification(p, [task.batches![0]!], draft, work.proposalPolicy, "candidate-first-verification-v3");
      assert.ok(single); assert.deepEqual(single.groups, [task.batches![0]!.manifest.includedIDs], "One fitting original group remains valid without packing savings");
    } else if (outcome === "empty" || outcome === "reject") {
      assert.equal(checks, outcome === "empty" ? 0 : 1);
      assert.equal(result.result, undefined); assert.equal(result.retrievalWork!.final, undefined);
      assert.equal(store.get(p.id).revision, p.revision);
      assert.throws(() => epicStagePublicationContext(task.batches!, work), /without survivors/);
      let repeated = 0;
      await new DiscoveryService(store, { async analyze() { repeated++; return empty(); } }).analyze(p.id, p.revision, options);
      assert.equal(repeated, 0, "Unchanged empty candidate screen must not spend again");
    } else if (outcome === "malformed") {
      assert.equal(checks, 1); assert.equal(result.retrievalWork!.attempts, 1);
      for (let attempt = 2; attempt <= 3; attempt++) {
        const failed = await new DiscoveryService(store, { async analyze() {
          return { guardrailVerdict: { keepQuestions: [9], keepRequirements: [] } };
        } }).analyze(p.id, p.revision, options);
        assert.equal(failed.status, "failed"); assert.equal(failed.retrievalWork!.attempts, attempt);
        assert.deepEqual(failed.retrievalWork!.epicStages!.verification, work.verification);
        assert.equal(failed.retrievalWork!.epicStages!.receipts.length, 1);
      }
      let repeated = 0;
      await new DiscoveryService(store, { async analyze() { repeated++; return empty(); } }).analyze(p.id, p.revision, options);
      assert.equal(repeated, 0, "Candidate mode cannot renew exhausted checks");
    }
  } finally { store.close(); }
});

test("candidate-first survives reader-boundary rollback, reopen, portable clone and paid cancellation without another screen", async () => {
  const parent = resolve(".reqwizit-state/tests"); mkdirSync(parent, { recursive: true });
  const directory = mkdtempSync(join(parent, "candidate-upgrade-")), file = join(directory, "state.sqlite");
  let store = new ProjectStore(file);
  try {
    const { p, draft } = verificationFixture(store);
    const options = { gapMode: "epic" as const, focusEpicID: "orders", candidateFirst: true, research: false };
    retainBinaryLayout(store, p, true);
    let screens = 0;
    const paused = await new DiscoveryService(store, { async analyze() { screens++; return draft; } },
      { stagedLimits: { requests: 1, durationMs: 300000 } }).analyze(p.id, p.revision, options);
    assert.equal(screens, 1); assert.equal(paused.status, "interrupted", paused.diagnostic);
    const original = JSON.stringify(paused), future = structuredClone(paused);
    (future.retrievalWork!.epicStages as { discoveryPolicy?: string }).discoveryPolicy = "candidate-first-future";
    store.close();
    const db = new Database(file);
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(future), paused.id);
    db.exec("DELETE FROM migration_history WHERE version>=79; PRAGMA user_version=78"); db.close();
    assert.throws(() => new ProjectStore(file));
    const repair = new Database(file); assert.equal(repair.pragma("user_version", { simple: true }), 78);
    assert.equal((repair.prepare("SELECT payload FROM jobs WHERE id=?").get(paused.id) as { payload: string }).payload, JSON.stringify(future));
    repair.prepare("UPDATE jobs SET payload=? WHERE id=?").run(original, paused.id); repair.close();
    for (let reopen = 0; reopen < 2; reopen++) { store = new ProjectStore(file); assert.deepEqual(store.getJob(paused.id), paused); store.close(); }
    store = new ProjectStore(file);
    const wire = renderWorkspace(p, undefined, continuationState(p, store.jobs(p.id), [], revision => store.get(p.id, revision)));
    assert.equal(JSON.parse(wire["state.json"]!).formatVersion, 53);
    assert.deepEqual(decodePortable(wire, p.model).continuation.jobs.find(j => j.id === paused.id)!.retrievalWork, paused.retrievalWork);
    const downgraded = { ...wire, "state.json": JSON.stringify({ ...JSON.parse(wire["state.json"]!), formatVersion: 50 }) };
    assert.throws(() => decodePortable(downgraded, p.model), /format 53/);
    const folder = join(directory, "original"), cloneFolder = join(directory, "clone"); mkdirSync(folder);
    store.connectWorkspace(p.id, p.revision, folder); cpSync(folder, cloneFolder, { recursive: true });
    const clone = new ProjectStore(":memory:");
    try { clone.openWorkspace(cloneFolder, p.model); assert.deepEqual(clone.getJob(paused.id).retrievalWork, paused.retrievalWork); }
    finally { clone.close(); }
    const controller = new AbortController();
    const cancelled = await new DiscoveryService(store, { async analyze() { controller.abort(); return { guardrailVerdict: { keepQuestions: [0], keepRequirements: [] } }; } })
      .analyze(p.id, p.revision, { ...options, signal: controller.signal });
    assert.equal(cancelled.status, "cancelled"); assert.equal(cancelled.retrievalWork!.attempts, 1);
    let checks = 0;
    const done = await new DiscoveryService(store, { async analyze(_project, { context }) {
      assert.equal((context.data as { stagedGuardrailReview: { phase: string } }).stagedGuardrailReview.phase, "validate");
      checks++; return { guardrailVerdict: { keepQuestions: [0], keepRequirements: [] } };
    } }).analyze(p.id, p.revision, options);
    assert.equal(done.status, "completed", done.diagnostic);
    assert.equal(checks, done.retrievalWork!.epicStages!.verification!.groups.length);
    assert.equal(done.retrievalWork!.epicStages!.receipts[1]!.attempts, 2);
    assert.deepEqual(store.getJob(paused.id), paused); assert.deepEqual(store.getJob(cancelled.id), cancelled);
  } finally { if ((store as unknown as { db: Database.Database }).db.open) store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("candidate-first rejects non-epic and answer-processing use before inference", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store);
    const service = new DiscoveryService(store, { async analyze() { assert.fail("Invalid candidate scope cannot dispatch"); } });
    for (const options of [{}, { gapMode: "epic" as const, research: true }, { gapMode: "epic" as const, submissionIDs: ["saved-answer"] }])
      await assert.rejects(service.analyze(p.id, p.revision, { ...options, candidateFirst: true }), /separate no-research epic/);
  } finally { store.close(); }
});

/** Explicit historical fixture: keep legacy portable gates meaningful after the
 * fresh default changes, rather than downgrading a newly marked paid schedule. */
function retainBinaryLayout(store: ProjectStore, p: Project, targetFirst = false) {
  const task = planEpicReview(p, [], "orders", [], undefined, { targetFirst,
    freshRecordGrouping: targetFirst ? "target-decision-units-v3" : "pending-question-units-v2" }).task!;
  assert.ok(task.batches); assert.equal(task.review.contextPolicy, "staged-dense-records-v5");
  const stages = { format: 1 as const, contextPolicy: "staged-dense-records-v5" as const, planKey: epicBatchKey(task.batches),
    batches: task.batches.length, phase: "discover" as const, nextBatch: 0, candidates: emptyEpicDraft(), receipts: [],
    completionPolicy: "empty-proposals-v1" as const,
    proposalPolicy: "independent-frontier-v1" as const, ...(targetFirst ? { discoveryPolicy: "candidate-first-v1" as const } : {}) };
  validateEpicStages(p, task.review, stages, task.batches);
  const job = store.beginJob(p.id, p.revision).job; store.claimJob(job.id, Date.now() + 60000);
  store.checkpointRetrieval(job.id, { format: 1, research: false, stages: [], attempts: 0, epicStages: stages }, task.context!.manifest);
  store.failJob(job.id, "interrupted", "Historical binary-prefix fixture; no inference made");
  return { ...task, batches: task.batches! };
}
function verificationFixture(store: ProjectStore) {
  let p = seed(store, 1, 14);
  const draft = { ...empty(), questions: [{ epicID: "orders", text: "How should a failed order be recovered?", whyItMatters: "Choose recovery behavior",
    evidenceIDs: [p.sources[0]!.id], options: [{ label: "Retry", consequence: "Try again" }, { label: "Stop", consequence: "Keep saved state" }] }] };
  for (let i = 14; i < 32; i++) {
    const task = planEpicReview(p, [], "orders").task;
    if (task?.batches && planEpicVerification(p, task.batches, draft, "independent-frontier-v1")) return { p, task, draft };
    p = store.note(p.id, p.revision, exact(`packing-${i}`), "project");
  }
  throw new Error("Curated verification fixture must demonstrate smaller actual-draft packing");
}

test("incremental collection retains an authenticated unchanged prefix and independently checks proposals against every current batch", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = collectionFixture(store);
    const source = await new DiscoveryService(store, { async analyze() { return empty(); } })
      .analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(source.status, "completed", source.diagnostic);
    const current = store.note(p.id, store.projectRevision(p.id), "A new exception needs a deliberate product choice", "project");
    const task = planEpicReview(current, [], "orders").task!;
    const prepared = planEpicCollectionBaseline(current, task.review, task.batches!, { project: p, job: source }, source.retrievalWork!.epicStages!.proposalPolicy);
    assert.ok(prepared); assert.ok(prepared.baseline.reads > 0); assert.ok(prepared.baseline.reads < task.batches!.length);
    const seen: string[] = [], checked = new Set<string>(), note = current.sources.at(-1)!;
    const done = await new DiscoveryService(store, { async analyze(_project, { context }) {
      const stage = (context.data as { stagedGuardrailReview: { phase: string; batch: number } }).stagedGuardrailReview;
      seen.push(`${stage.phase}:${stage.batch}`);
      if (stage.phase === "validate") { context.manifest.includedIDs.forEach(id => checked.add(id)); return { guardrailVerdict: { keepQuestions: [0], keepRequirements: [] } }; }
      assert.ok(context.manifest.includedIDs.includes(note.id));
      return { ...empty(), questions: [{ epicID: "orders", text: "Which outcome should the new exception require?", whyItMatters: "The new exact note leaves the outcome open",
        evidenceIDs: [note.id], options: [{ label: "Keep the order", consequence: "Preserve its state" }, { label: "Cancel the order", consequence: "End this order" }] }] };
    } }).analyze(p.id, current.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(done.status, "completed", done.diagnostic);
    assert.deepEqual(done.retrievalWork!.epicStages!.collectionBaseline, prepared.baseline);
    assert.equal(seen.filter(s => s.startsWith("discover")).length, task.batches!.length - prepared.baseline.reads);
    const checks = done.retrievalWork!.epicStages!.verification?.groups.length ?? task.batches!.length;
    assert.equal(seen.filter(s => s.startsWith("validate")).length, checks);
    assert.deepEqual([...checked].sort(), [...new Set(task.batches!.flatMap(context => context.manifest.includedIDs))].sort());
    assert.deepEqual(store.getJob(source.id), source);
    assert.equal(store.get(p.id).questions.length, 1);
    const diagnostic = store.discoveryDiagnostics(p.id, [done.id]).runs[0]!;
    assert.equal(diagnostic.savedWork.reusedCollectionBatches, prepared.baseline.reads);
    assert.equal(diagnostic.savedWork.completedBatches, task.batches!.length + checks);
    assert.throws(() => validateEpicStages(current, task.review, done.retrievalWork!.epicStages!, task.batches!), /original paid job/);
    console.log(JSON.stringify({ fixtureOnly: true, currentBatches: task.batches!.length, reusedReads: prepared.baseline.reads, newRequests: seen.length }));
  } finally { store.close(); }
});

function collectionFixture(store: ProjectStore) {
  const p = seed(store, 1, 10);
  // Curated fixture IDs before the first discovery call: future UUID notes sort
  // after these originals, so the test never relies on random packing order.
  const ids = new Map(p.sources.filter(s => s.kind === "note").map((s, i) => [s.id, `000-note-${i}`]));
  p.sources = p.sources.map(s => ({ ...s, id: ids.get(s.id) ?? s.id }));
  p.requirements = p.requirements.map(r => ({ ...r, sourceIDs: r.sourceIDs.map(id => ids.get(id) ?? id) }));
  const db = (store as unknown as { db: Database.Database }).db;
  db.transaction(() => {
    db.prepare("UPDATE projects SET payload=? WHERE id=?").run(JSON.stringify(p), p.id);
    db.prepare("UPDATE revisions SET payload=? WHERE project_id=? AND revision=?").run(JSON.stringify(p), p.id, p.revision);
  })();
  return store.get(p.id);
}

test("incremental collection rejects changed baselines and preserves exhausted malformed attempts", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const original = collectionFixture(store);
    const source = await new DiscoveryService(store, { async analyze() { return empty(); } })
      .analyze(original.id, original.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    const current = store.note(original.id, store.projectRevision(original.id), "A fresh recovery decision remains open", "project");
    const task = planEpicReview(current, [], "orders").task!;
    const plan = (project: Project, job = source) => planEpicCollectionBaseline(project, task.review, task.batches!, { project: original, job }, source.retrievalWork!.epicStages!.proposalPolicy);
    assert.ok(plan(current));
    const changed = structuredClone(current); changed.model.modelID = "different-model";
    assert.equal(plan(changed), undefined);
    for (const edit of [
      (job: Job) => { job.status = "failed"; },
      (job: Job) => { job.retrievalWork!.epicStages!.receipts[0]!.evidenceKey = "0".repeat(64); },
      (job: Job) => { job.retrievalWork!.epicStages!.receipts.shift(); },
    ]) {
      const altered = structuredClone(source); edit(altered); assert.equal(plan(current, altered), undefined);
    }
    let calls = 0;
    const failed = await new DiscoveryService(store, { async analyze() {
      calls++; return { ...empty(), questions: [{ epicID: "orders", text: "Invalid evidence?", whyItMatters: "Malformed citation", evidenceIDs: ["invented"],
        options: [{ label: "Yes", consequence: "Yes" }, { label: "No", consequence: "No" }] }] };
    } }).analyze(original.id, current.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(failed.status, "failed", failed.diagnostic); assert.equal(calls, 3);
    assert.equal(failed.retrievalWork!.attempts, 3); assert.ok(failed.retrievalWork!.epicStages!.collectionBaseline);
    assert.equal(failed.retrievalWork!.epicStages!.receipts.length, 0); assert.equal(store.get(original.id).questions.length, 0);
    let retryCalls = 0;
    const retried = await new DiscoveryService(store, { async analyze() { retryCalls++; throw new Error("Exhausted attempts must not dispatch"); } })
      .analyze(original.id, current.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(retryCalls, 0); assert.ok(retried.epicReviewReport!.blocked > 0);
    assert.equal(store.get(original.id).questions.length, 0);
    assert.deepEqual(store.getJob(source.id), source); assert.deepEqual(store.getJob(failed.id), failed);
  } finally { store.close(); }
});

test("incremental collection retains stale paid attempts without publishing over newer human input", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const original = collectionFixture(store);
    const source = await new DiscoveryService(store, { async analyze() { return empty(); } })
      .analyze(original.id, original.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    const current = store.note(original.id, store.projectRevision(original.id), "A changed recovery rule", "project");
    let calls = 0;
    const stale = await new DiscoveryService(store, { async analyze() {
      calls++; store.note(original.id, store.projectRevision(original.id), "Human input arrived during the request", "project");
      return empty();
    } }).analyze(original.id, current.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(calls, 1); assert.equal(stale.status, "stale", stale.diagnostic);
    assert.equal(stale.retrievalWork!.attempts + stale.retrievalWork!.epicStages!.receipts.reduce((sum, receipt) => sum + receipt.attempts, 0), 1);
    assert.ok(stale.retrievalWork!.epicStages!.collectionBaseline);
    assert.equal(store.get(original.id).sources.at(-1)!.text, "Human input arrived during the request");
    assert.equal(store.get(original.id).questions.length, 0); assert.deepEqual(store.getJob(source.id), source);
  } finally { store.close(); }
});

test("incremental empty completion counts reused reads but does not credit unrequested checks", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const original = collectionFixture(store);
    const source = await new DiscoveryService(store, { async analyze() { return empty(); } })
      .analyze(original.id, original.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    const current = store.note(original.id, store.projectRevision(original.id), "A new explicit note", "project");
    let reads = 0;
    const done = await new DiscoveryService(store, { async analyze(_project, { context }) {
      assert.equal((context.data as { stagedGuardrailReview: { phase: string } }).stagedGuardrailReview.phase, "discover"); reads++; return empty();
    } }).analyze(original.id, current.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(done.status, "completed", done.diagnostic);
    const work = done.retrievalWork!.epicStages!;
    assert.equal(work.emptyCompletion, "no-surviving-proposals"); assert.equal(reads + work.collectionBaseline!.reads, work.batches);
    assert.equal(done.epicReviewReport!.stagedProgress!.completed, work.batches);
    assert.equal(store.get(original.id).questions.length, 0); assert.deepEqual(store.getJob(source.id), source);
  } finally { store.close(); }
});

test("75 to 77 incremental collection survives future-format rollback, reopen and portable cancellation without rereading paid prefixes", async () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "collection-upgrade-")), file = join(directory, "state.sqlite");
  let store = new ProjectStore(file);
  try {
    const p = collectionFixture(store);
    const source = await new DiscoveryService(store, { async analyze() { return empty(); } })
      .analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    const current = store.note(p.id, store.projectRevision(p.id), "New recovery behavior requires a deliberate choice", "project"), note = current.sources.at(-1)!;
    const paused = await new DiscoveryService(store, { async analyze() {
      return { ...empty(), questions: [{ epicID: "orders", text: "Should this recovery keep the order or cancel it?", whyItMatters: "Choose the newly required recovery outcome",
        evidenceIDs: [note.id], options: [{ label: "Keep", consequence: "Keep this order" }, { label: "Cancel", consequence: "Cancel this order" }] }] };
    } }, { stagedLimits: { requests: 1, durationMs: 300000 } }).analyze(p.id, current.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(paused.status, "interrupted", paused.diagnostic); assert.ok(paused.retrievalWork!.epicStages!.collectionBaseline);
    assert.equal(paused.retrievalWork!.epicStages!.phase, "validate"); assert.equal(store.get(p.id).questions.length, 0);
    store.close();
    const db = new Database(file), row = (db.prepare("SELECT payload FROM jobs WHERE id=?").get(paused.id) as { payload: string }).payload;
    const future = JSON.parse(row); future.retrievalWork.epicStages.collectionBaseline.format = 999;
    db.prepare("UPDATE jobs SET payload=? WHERE id=?").run(JSON.stringify(future), paused.id);
    db.exec("DELETE FROM migration_history WHERE version>=76; PRAGMA user_version=75"); db.close();
    assert.throws(() => new ProjectStore(file));
    const repair = new Database(file); assert.equal(repair.pragma("user_version", { simple: true }), 75);
    assert.equal((repair.prepare("SELECT payload FROM jobs WHERE id=?").get(paused.id) as { payload: string }).payload, JSON.stringify(future));
    repair.prepare("UPDATE jobs SET payload=? WHERE id=?").run(row, paused.id); repair.close();
    for (let reopen = 0; reopen < 2; reopen++) { store = new ProjectStore(file); assert.deepEqual(store.getJob(paused.id), paused); assert.deepEqual(store.getJob(source.id), source); store.close(); }
    store = new ProjectStore(file);
    const wire = renderWorkspace(current, undefined, continuationState(current, store.jobs(p.id), [], revision => store.get(p.id, revision)));
    assert.equal(JSON.parse(wire["state.json"]!).formatVersion, 67, "Fresh exact check contract is retained alongside bounded grouping and collection ancestry");
    assert.ok(decodePortable(wire, p.model).continuation.jobs.some(j => j.id === source.id));
    assert.throws(() => decodePortable({ ...wire, "state.json": JSON.stringify({ ...JSON.parse(wire["state.json"]!), formatVersion: 65 }) }, p.model), /format 67/);
    const missing = JSON.parse(wire["continuation.json"]!); missing.jobs = missing.jobs.filter((j: Job) => j.id !== source.id);
    assert.throws(() => decodePortable({ ...wire, "continuation.json": JSON.stringify(missing) }, p.model), /original paid job/);
    const altered = JSON.parse(wire["continuation.json"]!);
    altered.jobs.find((j: Job) => j.id === paused.id).retrievalWork.epicStages.collectionBaseline.prefixKey = "0".repeat(64);
    assert.throws(() => decodePortable({ ...wire, "continuation.json": JSON.stringify(altered) }, p.model), /provenance changed/);
    const originalFolder = join(directory, "original"), cloneFolder = join(directory, "clone"); mkdirSync(originalFolder);
    store.connectWorkspace(p.id, current.revision, originalFolder); cpSync(originalFolder, cloneFolder, { recursive: true });
    const clone = new ProjectStore(":memory:");
    try {
      clone.openWorkspace(cloneFolder, p.model); const stop = new AbortController(); let cancelledCalls = 0;
      const cancelled = await new DiscoveryService(clone, { async analyze(_project, { context }) {
        cancelledCalls++; assert.equal((context.data as { stagedGuardrailReview: { phase: string } }).stagedGuardrailReview.phase, "validate");
        stop.abort(); return { guardrailVerdict: { keepQuestions: [0], keepRequirements: [] } };
      } }).analyze(p.id, current.revision, { gapMode: "epic", focusEpicID: "orders", research: false, signal: stop.signal });
      assert.equal(cancelled.status, "cancelled", cancelled.diagnostic); assert.equal(cancelledCalls, 1);
      assert.equal(cancelled.retrievalWork!.attempts, 1); assert.deepEqual(cancelled.retrievalWork!.epicStages!.receipts, paused.retrievalWork!.epicStages!.receipts);
      let checks = 0;
      const done = await new DiscoveryService(clone, { async analyze(_project, { context }) {
        assert.equal((context.data as { stagedGuardrailReview: { phase: string } }).stagedGuardrailReview.phase, "validate");
        if (!checks++) assert.equal(clone.jobs(p.id).at(-1)!.retrievalWork!.attempts, 2, "Cancellation remains charged on the same unfinished check");
        return { guardrailVerdict: { keepQuestions: [0], keepRequirements: [] } };
      } }).analyze(p.id, current.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
      assert.equal(done.status, "completed", done.diagnostic); assert.equal(checks, done.retrievalWork!.epicStages!.verification?.groups.length ?? done.retrievalWork!.epicStages!.batches);
      assert.equal(clone.get(p.id).questions.length, 1); assert.deepEqual(clone.getJob(source.id).retrievalWork, source.retrievalWork);
      assert.deepEqual(clone.getJob(paused.id).retrievalWork, paused.retrievalWork);
    } finally { clone.close(); }
    assert.deepEqual(store.getJob(paused.id), paused); assert.deepEqual(store.getJob(source.id), source);
  } finally { if ((store as unknown as { db: Database.Database }).db.open) store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("incremental impact preflight authenticates old paid reviews and exact deltas without supplying skip authority", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 1, 10);
    const job = await new DiscoveryService(store, { async analyze() { return empty(); } })
      .analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(job.status, "completed", job.diagnostic);
    assert.equal(job.context!.epicReview!.contextPolicy, "staged-dense-records-v5");
    const previous = store.get(p.id, job.expectedRevision), current = store.note(p.id, store.projectRevision(p.id), "A new exact rule requiring explicit impact review", "project");
    const review = planEpicReview(current, [], "orders").task!.review;
    const original = structuredClone({ previous, current, job });
    const preflight = prepareEpicChangeImpact(previous, current, job, review);
    assert.equal(preflight.eligible, true, !preflight.eligible ? preflight.reason : undefined);
    if (!preflight.eligible) return;
    assert.ok(preflight.request.delta.some(r => r.after.text === "A new exact rule requiring explicit impact review"));
    assert.ok(preflight.request.unchanged.length); assert.ok(JSON.stringify(preflight.request).length <= 96000);
    assert.deepEqual(preflight.request.baseline.output, job.result);
    const response = { format: 1, policy: "epic-change-impact-preflight-v1", materialKey: preflight.request.materialKey,
      disposition: "uncertain", comparedDeltaIDs: preflight.request.delta.map(r => r.id), affectedRecordIDs: [],
      requiredOriginalIDs: [preflight.request.unchanged[0]!.id], evidenceIDs: [preflight.request.delta[0]!.id], reason: "Need exact originals to compare interactions" };
    assert.equal(validateEpicImpactHypothesis(preflight, current, response).kind, "untrusted-impact-hypothesis");
    const hypothetical = validateEpicImpactHypothesis(preflight, current, { ...response, disposition: "unaffected", requiredOriginalIDs: [] });
    assert.equal("authorized" in hypothetical, false); assert.equal("skip" in hypothetical, false);
    assert.throws(() => validateEpicImpactHypothesis(preflight, { ...current, revision: current.revision + 1 }, response), /stale revision/);
    assert.throws(() => validateEpicImpactHypothesis(preflight, { ...current, goals: ["Changed material at the same revision"] }, response), /stale revision/);
    for (const bad of [{ ...response, comparedDeltaIDs: [] }, { ...response, evidenceIDs: [preflight.request.unchanged[0]!.id] },
      { ...response, materialKey: "0".repeat(64) }, { ...response, disposition: "unaffected" }, { ...response, affectedRecordIDs: ["invented"] },
      { ...response, requiredOriginalIDs: [preflight.request.delta[0]!.id] }, { ...response, approve: true }])
      assert.throws(() => validateEpicImpactHypothesis(preflight, current, bad));
    assert.equal(prepareEpicChangeImpact(previous, { ...current, goals: ["Changed scope"] }, job, review).eligible, false);
    assert.equal(prepareEpicChangeImpact(previous, current, { ...job, result: { ...job.result!, summary: "Counterfeit paid output" } }, review).eligible, false);
    assert.equal(prepareEpicChangeImpact(previous, current, { ...job, status: "interrupted" }, review).eligible, false);
    assert.deepEqual(prepareEpicChangeImpact(previous, current, job, { ...review, recordIDs: [...review.recordIDs, "foreign-target"] }),
      { eligible: false, reason: "changed-scope" });
    const removed = { ...current, sources: current.sources.filter(s => s.id !== previous.sources[0]!.id) };
    assert.equal(prepareEpicChangeImpact(previous, removed, job, review).eligible, false, "Removed originals cannot be presumed unaffected");
    const oversized = structuredClone(current);
    for (const source of oversized.sources.filter(s => s.kind === "note").slice(0, 6)) source.text = source.text.slice(0, -1) + "!";
    assert.deepEqual(prepareEpicChangeImpact(previous, oversized, job, review), { eligible: false, reason: "context-limit" });
    const missingReceipt = structuredClone(job); missingReceipt.retrievalWork!.epicStages!.receipts.pop();
    assert.equal(prepareEpicChangeImpact(previous, current, missingReceipt, review).eligible, false);
    assert.deepEqual({ previous, current, job }, original); assert.deepEqual(store.getJob(job.id), job);
  } finally { store.close(); }
});

test("an exact scheduler checkpoint resumes its owned package without catalog/history/cache scans or repeated model stages", async () => {
  const store = new ProjectStore(":memory:"); let calls = 0;
  try {
    const p = seed(store, 1, 10);
    const adapter = { async analyze() { calls++; return empty(); } };
    const paused = await new DiscoveryService(store, adapter, { stagedLimits: { requests: 1, durationMs: 300000 } })
      .analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(paused.status, "interrupted", paused.diagnostic);
    assert.equal(canResumePausedEpic(p, paused, []), true);
    const progress: PlanningProgress[] = [];
    const unreadHistory = new Proxy([paused], { get(target, key, receiver) {
      if (key === "map" || key === Symbol.iterator) assert.fail("Direct continuation must not hash/project the history archive");
      return Reflect.get(target, key, receiver);
    } });
    const planned = await prepareEpicReview(p, unreadHistory, undefined, [], { resumeJob: paused, signal: new AbortController().signal,
      readRevision() { assert.fail("An exact continuation cannot need historical revisions"); },
      loadReceipts() { assert.fail("Continuation cannot scan global scheduling receipts"); },
      loadContexts() { assert.fail("Continuation cannot load global context archives"); },
      onProgress(value) { progress.push(value); } });
    assert.equal(planned.report.planningPartial, true); assert.equal(planned.report.total, 1);
    assert.deepEqual(planned.task!.review, paused.context!.epicReview);
    assert.equal(planned.task!.prior!.id, paused.id);
    assert.equal(progress.at(-1)!.examinedPackages, 1);
    assert.deepEqual(progress.at(-1)!.continuation, { mode: "direct", reason: "eligible" });
    const archive = store.epicReviewPlanningHistory.bind(store);
    store.epicReviewPlanningHistory = () => { assert.fail("Owned continuation must not decode the job archive"); };
    const resumed = await new DiscoveryService(store, adapter, { workflow: { owner: "fixture", resumeEpicJobID: () => paused.id,
      beforeJob: () => ({ requests: 32, durationMs: 900000 }), beforeRequest() {} } })
      .analyze(p.id, p.revision, { gapMode: "epic", research: false });
    store.epicReviewPlanningHistory = archive;
    assert.ok(resumed.result, resumed.diagnostic);
    assert.equal(calls, resumed.retrievalWork!.epicStages!.batches);
    assert.deepEqual(store.getJob(paused.id), paused);
    assert.equal(canResumePausedEpic({ ...p, revision: p.revision + 1 }, paused, []), false);
    assert.equal(canResumePausedEpic({ ...p, model: { ...p.model, modelID: "changed" } }, paused, []), false);
    assert.equal(canResumePausedEpic(p, { ...paused, status: "failed" }, []), false);
    assert.equal(canResumePausedEpic(p, { ...paused, projectID: "foreign" }, []), false);
    assert.equal(canResumePausedEpic(p, paused, [], "other-scope"), false);
    assert.equal(canResumePausedEpic(p, { ...paused, retrievalWork: { ...paused.retrievalWork!, attempts: 3 } }, []), false);
    assert.equal(canResumePausedEpic(p, paused, [{ id: "00000000-0000-4000-a000-000000000001", projectID: p.id,
      input: { type: "note", text: "New unsent human constraint", epicID: "project" }, auto: false, research: false,
      status: "saved", applied: false, submittedAt: new Date().toISOString() }]), false);
  } finally { store.close(); }
});

test("compact policy identities reject only provably incompatible appended history without reconstructing large saved layouts", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 1, 30), task = planEpicReview(p, [], "orders").task!;
    const prototype = store.jobs(p.id)[0]!;
    const history: Job[] = ["staged-dense-records-v5", "staged-records-v4", "staged-current-spec-v3"].map((policy, i) => ({ ...prototype,
      id: `historical-${i}`, status: "cancelled", result: undefined, retrievalWork: undefined,
      context: { ...task.context!.manifest, epicReview: { ...task.review, contextPolicy: policy as EpicReview["contextPolicy"],
        recordGrouping: undefined, inputKey: "0".repeat(64) } } }));
    const contexts = new Map<string, EpicContextCheckpoint>(); let cold = 0, warm = 0;
    const first = planEpicReview(p, history, "orders", [], undefined, { contexts, onPrepare() { cold++; } });
    const identities = new Map([...contexts].filter(([, v]) => v.outcome === "policy-identity"));
    assert.ok(identities.size > 0);
    const appended = [...history, ...history.map(j => ({ ...j, id: `${j.id}-later`, diagnostic: "Later compatible metadata envelope" }))];
    const next = planEpicReview(p, appended, "orders", [], undefined, { contexts: new Map(identities), onPrepare() { warm++; } });
    assert.deepEqual(next.task!.review, first.task!.review); assert.deepEqual(next.task!.batches, first.task!.batches);
    assert.ok(warm < cold, `${warm} warm versus ${cold} cold`);
    const key = epicPlanningContextInputKey(p);
    for (const [id, value] of identities) store.saveEpicPlanningContext(p.id, p.revision, key, id, value);
    assert.equal([...store.epicPlanningContexts(p.id, key).values()].filter(v => v.outcome === "policy-identity").length, identities.size);
    const changed = structuredClone(p); changed.sources[0]!.text += " Changed human evidence";
    let reused = 0;
    planEpicReview(changed, appended, "orders", [], undefined, { contexts: new Map(identities),
      onContext(_key, value, cached) { if (cached && value.outcome === "policy-identity") reused++; } });
    assert.equal(reused, 0);
    console.log(JSON.stringify({ fixtureOnly: true, coldPolicyPreparations: cold, appendedHistoryPreparations: warm, compactIdentities: identities.size }));
  } finally { store.close(); }
});

test("new mandatory originals reject completed record-policy history before packing, retaining unprovable unfinished and equal-inventory validation", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 1, 30);
    const job = await new DiscoveryService(store, { async analyze() { return empty(); } }).analyze(p.id, p.revision,
      { gapMode: "epic", focusEpicID: "orders", candidateFirst: true, research: false });
    assert.equal(job.status, "completed", job.diagnostic);
    assert.equal(job.context!.epicReview!.contextPolicy, "staged-dense-records-v5");
    const original = structuredClone(job), changed = store.note(p.id, p.revision, "New exact mandatory human constraint", "project");
    const added = changed.sources.at(-1)!.id; assert.ok(!job.context!.includedIDs.includes(added));
    const prepare = (history: Job[], contentAvailable = true) => {
      let saved = 0, activity = "catalog";
      const plan = planEpicReview(changed, history, "orders", [], rev => store.get(p.id, rev), {
        exactInputPrefilter: false,
        readContentRevision: rev => contentAvailable ? store.get(p.id, rev) : undefined,
        targetFirst: true, onActivity(value) { activity = value; }, onPrepare() { if (activity === "saved-policy") saved++; } });
      return { plan, saved };
    };
    const skipped = prepare([job]);
    const unfinishedHistory: Job[] = [{ ...job, status: "interrupted", result: undefined }];
    const unfinished = prepare(unfinishedHistory, false), provenUnfinished = prepare(unfinishedHistory);
    assert.deepEqual(skipped.plan.task!.review, unfinished.plan.task!.review);
    assert.deepEqual(skipped.plan.task!.batches, unfinished.plan.task!.batches);
    assert.deepEqual(provenUnfinished.plan, unfinished.plan);
    assert.equal(provenUnfinished.saved, 0, "Known changed semantic inputs also reject incompatible unfinished work before packing");
    assert.ok(skipped.saved < unfinished.saved, `${skipped.saved} inventory preparations versus ${unfinished.saved} full-policy preparations`);
    assert.ok(skipped.plan.task!.batches!.some(c => c.manifest.includedIDs.includes(added)));
    let equalChecks = 0;
    planEpicReview(p, [job], "orders", [], rev => store.get(p.id, rev), { targetFirst: true,
      onActivity(value) { if (value === "saved-policy") equalChecks++; } });
    assert.ok(equalChecks > 0, "Equal inventories do not grant freshness or bypass the normal policy validator");
    const partialManifest = structuredClone(job), omitted = partialManifest.context!.includedIDs.pop()!;
    partialManifest.context!.omittedIDs.push(omitted);
    const fullHistory = planEpicReview(p, [job], "orders", [], rev => store.get(p.id, rev), { targetFirst: true });
    const partialHistory = planEpicReview(p, [partialManifest], "orders", [], rev => store.get(p.id, rev), { targetFirst: true });
    assert.deepEqual(partialHistory.report, fullHistory.report, "A legacy completed last-page manifest must take normal validation, not masquerade as a complete inventory");
    assert.deepEqual(store.getJob(job.id), original);
    console.log(JSON.stringify({ fixtureOnly: true, completedInventoryPreparations: skipped.saved, unfinishedPolicyPreparations: unfinished.saved }));
  } finally { store.close(); }
});

test("changed record contents reject historical packing with stable IDs; speculative snapshots are bounded and missing history falls back", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 1, 30), job = await new DiscoveryService(store, { async analyze() { return empty(); } }).analyze(p.id, p.revision,
      { gapMode: "epic", focusEpicID: "orders", candidateFirst: true, research: false });
    assert.equal(job.status, "completed", job.diagnostic); const original = structuredClone(job);
    const changed = structuredClone(p); changed.revision++; changed.sources[0]!.text += " A changed exact original constraint";
    let optimized = 0, baseline = 0, activity = "catalog";
    const next = planEpicReview(changed, [job], "orders", [], rev => store.get(p.id, rev), { targetFirst: true,
      onActivity(value) { activity = value; }, onPrepare() { if (activity === "saved-policy") optimized++; } });
    const full = planEpicReview(changed, [job], "orders", [], rev => store.get(p.id, rev), { targetFirst: true,
      exactInputPrefilter: false, readContentRevision: () => undefined, onActivity(value) { activity = value; }, onPrepare() { if (activity === "saved-policy") baseline++; } });
    assert.deepEqual(next.task!.review, full.task!.review); assert.deepEqual(next.task!.batches, full.task!.batches);
    assert.ok(optimized < baseline, `${optimized} content-prefilter preparations versus ${baseline} full-policy preparations`);
    let snapshotReads = 0;
    const unavailable = await prepareEpicReview(changed, [job], "orders", [], { targetFirst: true,
      signal: new AbortController().signal, onProgress() {}, readRevision() { snapshotReads++; throw new Error("Historical snapshot unavailable"); } });
    assert.deepEqual(unavailable.task!.review, full.task!.review); assert.equal(snapshotReads, 0);
    const history = Array.from({ length: 12 }, (_, i) => ({ ...job, id: `content-${i}`, expectedRevision: p.revision + i + 10 }));
    let boundedReads = 0;
    planEpicReview(changed, history, "orders", [], revision => { boundedReads++; return { ...p, revision }; }, { targetFirst: true, exactInputPrefilter: false });
    assert.equal(boundedReads, 4, "Only four speculative immutable revisions may be examined before normal validation resumes");
    assert.deepEqual(store.getJob(job.id), original);
    console.log(JSON.stringify({ fixtureOnly: true, stableIDContentPreparations: optimized, fullPolicyPreparations: baseline, speculativeRevisionLimit: boundedReads }));
  } finally { store.close(); }
});

function stagedHistoryFixture(store: ProjectStore, p: Project,
  policy: "staged-guardrails-v1" | "staged-headroom-v2" | "staged-current-spec-v3" | "staged-records-v4" | "staged-dense-records-v5", targets = p.requirements,
  recordGrouping?: EpicReview["recordGrouping"]) {
  const epicIDs = ["orders"], recordIDs = targets.map(r => r.id).sort();
  const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
  const evidence = gapEvidence(p);
  const semantic = hash({ version: "epic-workflow-v1", kind: "workflow", epicIDs,
    evidence: targets.map(r => [r.id, evidence({ ...r, epicID: "orders" }).inputKey]).sort(),
    epics: p.epics.filter(e => epicIDs.includes(e.id)).map(e => ({ id: e.id, purpose: e.purpose, dependencies: e.dependencies })), research: [] });
  const staged = stagedEpicReview(p, { format: 1, epicID: "orders", epicIDs, kind: "workflow", recordIDs,
    packageID: hash({ kind: "workflow", epicIDs, recordIDs }), inputKey: semantic, contextPolicy: policy,
    ...(recordGrouping ? { recordGrouping } : {}) });
  const planKey = epicBatchKey(staged.contexts);
  staged.review.inputKey = hash({ semantic, exact: planKey, ...(recordGrouping ? { recordGrouping } : {}),
    ...(policy !== "staged-guardrails-v1" ? { contextPolicy: policy } : {}) });
  for (const context of staged.contexts) context.manifest.epicReview = staged.review;
  const prototype = store.jobs(p.id)[0]!;
  const job: Job = { ...prototype, id: `paid-${policy}`, expectedRevision: p.revision, status: "interrupted", result: undefined,
    context: staged.contexts[0]!.manifest, retrievalWork: { format: 1, research: false, stages: [], attempts: 2,
      epicStages: { format: 1, contextPolicy: policy,
        planKey, batches: staged.contexts.length, phase: "discover", nextBatch: 0, candidates: emptyEpicDraft(), receipts: [] } } };
  return { job, staged };
}

for (const policy of ["staged-guardrails-v1", "staged-headroom-v2", "staged-current-spec-v3", "staged-records-v4", "staged-dense-records-v5"] as const)
  test(`negative semantic proofs retain unchanged charged schedules and fall back for unrecognized identities: ${policy}`, () => {
    const store = new ProjectStore(":memory:");
    try {
      const p = seed(store, 1, 3), { job, staged } = stagedHistoryFixture(store, p, policy), original = structuredClone(job);
      const unchanged = planEpicReview(p, [job], "orders", [], () => p, { targetFirst: true }).task!;
      assert.deepEqual(unchanged.review, staged.review); assert.deepEqual(unchanged.batches, staged.contexts);
      assert.equal(unchanged.prior!.retrievalWork!.attempts, 2);
      const changed = structuredClone(p); changed.revision++; changed.sources[0]!.text += " Changed exact human constraint";
      const run = (history: Job[], available = true) => {
        let saved = 0, activity = "catalog", reads = 0;
        const plan = planEpicReview(changed, history, "orders", [], () => p, { targetFirst: true, exactInputPrefilter: false,
          readContentRevision() { reads++; return available ? p : undefined; },
          onActivity(value) { activity = value; }, onPrepare() { if (activity === "saved-policy") saved++; } });
        return { plan, saved, reads };
      };
      const optimized = run([job]), full = run([job], false);
      assert.deepEqual(optimized.plan, full.plan);
      assert.equal(optimized.saved, 0); assert.ok(full.saved > 0); assert.equal(optimized.reads, 1);
      for (const altered of [
        { ...job, context: { ...job.context!, epicReview: { ...job.context!.epicReview!, inputKey: "0".repeat(64) } } },
        { ...job, retrievalWork: { ...job.retrievalWork!, epicStages: { ...job.retrievalWork!.epicStages!, planKey: "0".repeat(64) } } },
      ]) assert.ok(run([altered]).saved > 0, "Unverifiable historical identity must retain full reconstruction");
      assert.deepEqual(job, original);
    } finally { store.close(); }
  });

for (const targets of [1, 2]) test(`large stale staged history skips exact layout reconstruction, including child groups: ${targets} targets`, async () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, targets, 30);
    const history = (["staged-records-v4", "staged-dense-records-v5"] as const).map(policy => stagedHistoryFixture(store, p, policy,
      p.requirements.slice(0, 1), policy === "staged-dense-records-v5" ? "target-decision-units-v3" : undefined).job);
    const original = structuredClone(history), changed = structuredClone(p); changed.revision++; changed.sources[0]!.text += " Changed original constraint";
    const run = (available: boolean) => {
      let saved = 0, activity = "catalog";
      const plan = planEpicReview(changed, history, "orders", [], () => p, { targetFirst: true, exactInputPrefilter: false,
        readContentRevision: () => available ? p : undefined,
        onActivity(value) { activity = value; }, onPrepare() { if (activity === "saved-policy") saved++; } });
      return { plan, saved };
    };
    const optimized = run(true), full = run(false);
    assert.deepEqual(optimized.plan, full.plan); assert.equal(optimized.saved, 0); assert.ok(full.saved > 10);
    const contexts = new Map<string, EpicContextCheckpoint>();
    const cold = planEpicReview(changed, history, "orders", [], () => p, { targetFirst: true, contexts });
    assert.ok([...contexts.values()].some(value => value.outcome === "policy-miss"));
    const warm = planEpicReview(changed, history, "orders", [], () => assert.fail("Exact policy misses must precede speculative history"),
      { targetFirst: true, contexts });
    assert.deepEqual(warm, cold);
    const progress: PlanningProgress[] = []; let reads = 0;
    const worker = await prepareEpicReview(changed, history, "orders", [], { targetFirst: true,
      signal: new AbortController().signal, onProgress: value => progress.push(value), readRevision: () => { reads++; return p; } });
    assert.deepEqual(worker.task, optimized.plan.task); assert.equal(reads, 0);
    assert.equal(progress.at(-1)!.revisionsLoaded, 0); assert.deepEqual(history, original);
    console.log(JSON.stringify({ fixtureOnly: true, targets, stalePolicyPreparations: full.saved, negativeProofPreparations: optimized.saved }));
  } finally { store.close(); }
});

test("semantic prefilters bound speculative reads and retained proofs, and equal semantics or unavailable originals take full validation", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 1, 3), { job } = stagedHistoryFixture(store, p, "staged-headroom-v2");
    const changed = structuredClone(p); changed.revision += 100; changed.sources[0]!.text += " New human constraint";
    let reads = 0;
    const revisions = new Set<number>();
    const dated = Array.from({ length: 12 }, (_, i) => ({ ...job, id: `dated-${i}`, expectedRevision: p.revision + i }));
    planEpicReview(changed, dated, "orders", [], revision => { reads++; return { ...p, revision }; },
      { targetFirst: true, exactInputPrefilter: false, contentPrefilterRevisions: revisions });
    assert.equal(reads, 4); assert.equal(revisions.size, 4);
    const semanticRejections = new Map<string, boolean>();
    const distinct = Array.from({ length: 300 }, (_, i) => ({ ...job, id: `unknown-${i}`,
      context: { ...job.context!, epicReview: { ...job.context!.epicReview!, inputKey: i.toString(16).padStart(64, "0") } } }));
    planEpicReview(changed, distinct, "orders", [], () => p, { targetFirst: true, exactInputPrefilter: false, semanticRejections });
    assert.equal(semanticRejections.size, 256); assert.ok([...semanticRejections.values()].every(value => value === false));
    const prepare = (source: Project, before: Project | undefined) => {
      let activity = "catalog", saved = 0;
      const plan = planEpicReview(source, [job], "orders", [], () => p, { targetFirst: true, exactInputPrefilter: false,
        readContentRevision: () => before, onActivity(value) { activity = value; }, onPrepare() { if (activity === "saved-policy") saved++; } });
      return { plan, saved };
    };
    assert.ok(prepare({ ...p, revision: p.revision + 1 }, p).saved > 0, "A revision alone cannot reject equal semantic inputs");
    const missingTarget = structuredClone(p); missingTarget.requirements = [];
    assert.ok(prepare(changed, missingTarget).saved > 0);
    assert.ok(prepare(changed, undefined).saved > 0);
    assert.throws(() => prepare(changed, { ...p, id: "different-project" }), /snapshot identity mismatch/);
    assert.throws(() => prepare(changed, { ...p, revision: p.revision + 1 }), /snapshot identity mismatch/);
  } finally { store.close(); }
});

test("appended history reuses exact negative CPU proofs without borrowing model authority or hiding changed receipts", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 1, 8), { job } = stagedHistoryFixture(store, p, "staged-dense-records-v5");
    const changed = structuredClone(p); changed.revision += 10; changed.sources[0]!.text += " Changed explicit constraint";
    const contexts = new Map<string, EpicContextCheckpoint>();
    const original = structuredClone(job);
    planEpicReview(changed, [job], "orders", [], () => p, { targetFirst: true, exactInputPrefilter: false, contexts });
    // Appending a new task invalidates the group/history scheduling proof, not
    // the old job's exact negative proof. Forget larger wire computations too.
    for (const [key, value] of contexts) if (value.outcome !== "policy-miss") contexts.delete(key);
    const appended = { ...structuredClone(job), id: "appended-paid-history" };
    const reads: number[] = []; let reused = 0;
    const warm = planEpicReview(changed, [job, appended], "orders", [], revision => { reads.push(revision); return p; },
      { targetFirst: true, exactInputPrefilter: false, contexts, onContext(_key, value, hit) { if (hit && value.outcome === "policy-miss") reused++; } });
    const cold = planEpicReview(changed, [job, appended], "orders", [], () => p, { targetFirst: true, exactInputPrefilter: false });
    assert.deepEqual(warm, cold); assert.ok(reused > 0); assert.ok(reads.length <= 1);
    // The cached proof cannot reject unchanged material under the original input.
    const equal = planEpicReview(p, [job], "orders", [], () => p, { targetFirst: true, contexts });
    assert.equal(equal.task?.prior?.id, job.id);
    const unknown = structuredClone(job); unknown.context!.epicReview!.inputKey = "0".repeat(64);
    let examined = 0;
    planEpicReview(changed, [unknown], "orders", [], () => { examined++; return p; }, { targetFirst: true, exactInputPrefilter: false, contexts });
    assert.ok(examined > 0, "Changed paid receipt cannot inherit its old exact negative proof");
    assert.deepEqual(job, original);
  } finally { store.close(); }
});

test("bounded semantic-proof eviction cannot cycle worker history retries through evicted snapshots", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 1, 3), { job } = stagedHistoryFixture(store, p, "staged-headroom-v2");
    const changed = structuredClone(p); changed.revision += 100; changed.sources[0]!.text += " New constraint";
    const history: Job[] = Array.from({ length: 270 }, (_, i) => ({ ...job, id: `evict-${i}`,
      context: { ...job.context!, epicReview: { ...job.context!.epicReview!, inputKey: i.toString(16).padStart(64, "0") } } }));
    for (let i = 1; i < 4; i++) history.push({ ...job, id: `later-source-${i}`, expectedRevision: p.revision + i });
    const reads = new Map<number, number>();
    const actual = await prepareEpicReview(changed, history, "orders", [], { targetFirst: true, timeoutMs: 10000,
      signal: new AbortController().signal, onProgress() {}, readRevision(revision) {
        reads.set(revision, (reads.get(revision) ?? 0) + 1);
        assert.equal(reads.get(revision), 1, "Speculative snapshot eviction must fall back instead of requesting the same source again");
        return { ...p, revision };
      } });
    const fallback = planEpicReview(changed, history, "orders", [], () => p, { firstPending: true, targetFirst: true,
      readContentRevision: () => undefined });
    assert.deepEqual(actual.task, fallback.task); assert.equal(reads.size, 0, "Impossible exact matches need no speculative snapshots");
  } finally { store.close(); }
});

for (const targets of [1, 2]) test(`repeated incompatible paid-policy history probes each representation once while preserving the identical next task: ${targets} targets`, () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, targets, 30), task = planEpicReview(p, [], "orders").task!;
    if (targets > 1) assert.ok(task.review.recordIDs.length < p.requirements.length, "Exercise historical child-policy groups");
    const prototype = store.jobs(p.id)[0]!;
    const policies = ["staged-dense-records-v5", "staged-records-v4", "staged-current-spec-v3", "staged-headroom-v2", "staged-guardrails-v1", "current-spec-v1"] as const;
    const unique: Job[] = policies.map((policy, index) => ({ ...prototype, id: `policy-${index}`, status: "cancelled", result: undefined,
      context: { ...task.context!.manifest, epicReview: { ...task.review, contextPolicy: policy, recordGrouping: undefined, inputKey: "0".repeat(64) } }, retrievalWork: undefined }));
    const evictingCache = () => {
      const cache: NonNullable<NonNullable<Parameters<typeof planEpicReview>[5]>["cache"]> = new Map();
      cache.set = (key, value) => { cache.clear(); Map.prototype.set.call(cache, key, value); return cache; };
      return cache;
    };
    let baseline = 0, repeated = 0;
    const once = planEpicReview(p, unique, "orders", [], undefined, { cache: evictingCache(), onPrepare() { baseline++; } });
    const many = planEpicReview(p, Array.from({ length: 12 }, (_, cycle) => unique.map(j => ({ ...j, id: `${j.id}-${cycle}` }))).flat(),
      "orders", [], undefined, { cache: evictingCache(), onPrepare() { repeated++; } });
    assert.deepEqual(many.task!.review, once.task!.review); assert.deepEqual(many.task!.batches, once.task!.batches);
    assert.deepEqual(many.report, once.report); assert.equal(repeated, baseline);
    console.log(JSON.stringify({ fixtureOnly: true, originalRepresentations: unique.length, repeatedJobs: unique.length * 12, preparations: repeated }));
  } finally { store.close(); }
});

test("73 to 74 retains paid work and exact policy misses across eviction/reopen, but not changed history or evidence", () => {
  const parent = resolve(".reqwizit-state/tests"); mkdirSync(parent, { recursive: true });
  const directory = mkdtempSync(join(parent, "policy-miss-")), file = join(directory, "state.sqlite");
  let store = new ProjectStore(file);
  try {
    const p = seed(store, 1, 30), task = planEpicReview(p, [], "orders").task!, paid = store.jobs(p.id);
    const policies = ["staged-dense-records-v5", "staged-records-v4", "staged-current-spec-v3", "staged-headroom-v2", "staged-guardrails-v1", "current-spec-v1"] as const;
    const history: Job[] = policies.map((policy, index) => ({ ...paid[0]!, id: `old-${index}`, status: "cancelled", result: undefined,
      context: { ...task.context!.manifest, epicReview: { ...task.review, contextPolicy: policy, recordGrouping: undefined, inputKey: "0".repeat(64) } }, retrievalWork: undefined }));
    const inputKey = epicPlanningContextInputKey(p); let cold = 0, warm = 0;
    const first = planEpicReview(p, history, "orders", [], undefined, { contexts: new Map(), onPrepare() { cold++; },
      onContext(key, value) { store.saveEpicPlanningContext(p.id, p.revision, inputKey, key, value); } });
    const misses = [...store.epicPlanningContexts(p.id, inputKey).values()].filter(v => v.outcome === "policy-miss");
    assert.equal(misses.length, policies.length);
    store.close();
    let db = new Database(file);
    db.exec("DELETE FROM epic_planning_contexts WHERE json_extract(payload, '$.outcome') != 'policy-miss'; DELETE FROM migration_history WHERE version>=74; PRAGMA user_version=73;");
    db.exec("CREATE TRIGGER fail_policy_migration BEFORE INSERT ON migration_history WHEN NEW.version=74 BEGIN SELECT RAISE(ABORT, 'interrupted policy migration'); END;"); db.close();
    assert.throws(() => new ProjectStore(file), /interrupted policy migration/);
    db = new Database(file); assert.equal(db.pragma("user_version", { simple: true }), 73);
    db.exec("DROP TRIGGER fail_policy_migration"); db.close();
    for (let reopen = 0; reopen < 2; reopen++) { store = new ProjectStore(file); assert.deepEqual(store.jobs(p.id), paid); store.close(); }
    store = new ProjectStore(file);
    const contexts = store.epicPlanningContexts(p.id, inputKey);
    const resumed = planEpicReview(p, history, "orders", [], undefined, { contexts, onPrepare() { warm++; } });
    assert.deepEqual(resumed.task!.review, first.task!.review); assert.deepEqual(resumed.task!.batches, first.task!.batches);
    assert.deepEqual(resumed.report, first.report); assert.ok(warm < cold, `${warm} warm versus ${cold} cold preparations`);
    const changedMisses: string[] = [];
    planEpicReview(p, history.map(j => ({ ...j, diagnostic: "Changed saved job envelope" })), "orders", [], undefined,
      { contexts: new Map(contexts), onContext(key, value, reused) { if (reused && value.outcome === "policy-miss") changedMisses.push(key); } });
    assert.deepEqual(changedMisses, [], "Different history cannot borrow a negative probe, even if independent exact context caches avoid new preparations");
    const changed = store.note(p.id, p.revision, "New exact human constraint", "project"); let reused = 0;
    planEpicReview(changed, history, "orders", [], undefined, { contexts: new Map(contexts), onContext(_key, value, cached) { if (cached && value.outcome === "policy-miss") reused++; } });
    assert.equal(reused, 0); assert.deepEqual(store.jobs(p.id), paid);
    console.log(JSON.stringify({ fixtureOnly: true, coldPreparations: cold, warmPreparations: warm, retainedPolicyMisses: misses.length }));
  } finally { if ((store as unknown as { db: Database.Database }).db.open) store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("older same-revision budget checkpoints retain direct continuation eligibility after reopen and portable adoption", async () => {
  const parent = resolve(".reqwizit-state/tests"); mkdirSync(parent, { recursive: true });
  const directory = mkdtempSync(join(parent, "direct-continuation-")), database = join(directory, "state.sqlite");
  let store = new ProjectStore(database);
  try {
    const p = seed(store, 1, 10);
    const paused = await new DiscoveryService(store, { async analyze() { return empty(); } }, { stagedLimits: { requests: 1, durationMs: 300000 } })
      .analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(paused.status, "interrupted");
    store.close(); store = new ProjectStore(database);
    assert.equal(canResumePausedEpic(store.get(p.id), store.getJob(paused.id), []), true);
    assert.deepEqual(store.getJob(paused.id), paused);
    const folder = join(directory, "source"), copied = join(directory, "clone"); mkdirSync(folder);
    store.connectWorkspace(p.id, p.revision, folder); cpSync(folder, copied, { recursive: true });
    const clone = new ProjectStore(":memory:"); let calls = 0;
    try {
      clone.openWorkspace(copied, p.model);
      assert.equal(canResumePausedEpic(clone.get(p.id), clone.getJob(paused.id), []), true);
      clone.epicReviewPlanningHistory = () => { assert.fail("Portable continuation cannot require the global archive"); };
      const result = await new DiscoveryService(clone, { async analyze() { calls++; return empty(); } }, { workflow: {
        owner: "fixture", resumeEpicJobID: () => paused.id, beforeJob: () => ({ requests: 32, durationMs: 900000 }), beforeRequest() {} } })
        .analyze(p.id, p.revision, { gapMode: "epic", research: false });
      assert.ok(result.result, result.diagnostic);
      assert.equal(calls, paused.retrievalWork!.epicStages!.batches - 1);
      assert.deepEqual(clone.getJob(paused.id).retrievalWork, paused.retrievalWork);
    } finally { clone.close(); }
    assert.deepEqual(store.getJob(paused.id), paused);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("resolved historical human-input failures no longer force archive planning on an owned resume", async () => {
  const store = new ProjectStore(":memory:"); let calls = 0;
  try {
    let p = seed(store, 1, 10);
    const target = p.requirements[0]!;
    const old: Submission = { id: randomUUID(), projectID: p.id, submittedAt: "2026-11-12T12:00:00.000Z", auto: false, research: false,
      status: "needs-attention", applied: false, conflict: true, diagnostic: "Historical failure is retained",
      input: { type: "review", requirementID: target.id, requirementText: target.statement, fingerprint: reviewFingerprint(target), action: "accepted", note: "" } };
    const completedID = randomUUID();
    p = store.review(p.id, p.revision, target.id, "accepted", "");
    const approval = p.sources.find(s => s.kind === "confirmation" && s.requirementID === target.id)!;
    const completed: Submission = { ...structuredClone(old), id: completedID, submittedAt: "2026-11-12T12:01:00.000Z", status: "completed",
      applied: true, conflict: false, appliedSourceID: approval.id, appliedRevision: p.revision };
    // Curated historical rows: inserting after approval avoids current pending-input
    // guards while retaining the real pre-approval fingerprint and source evidence.
    const db = (store as unknown as { db: Database.Database }).db;
    for (const item of [old, completed]) db.prepare("INSERT INTO submissions VALUES (?, ?, ?)").run(item.id, p.id, JSON.stringify(item));
    assert.deepEqual(store.submissions(p.id), [old, completed]);
    const adapter = { async analyze() { calls++; return empty(); } };
    const paused = await new DiscoveryService(store, adapter, { stagedLimits: { requests: 1, durationMs: 300000 } })
      .analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(paused.status, "interrupted", paused.diagnostic);
    store.epicReviewPlanningHistory = () => { assert.fail("Resolved historical input must not force a global archive scan"); };
    const done = await new DiscoveryService(store, adapter, { workflow: { owner: "fixture", resumeEpicJobID: () => paused.id,
      beforeJob: () => ({ requests: 32, durationMs: 900000 }), beforeRequest() {} } })
      .analyze(p.id, p.revision, { gapMode: "epic", research: false });
    assert.ok(done.result, done.diagnostic);
    assert.deepEqual(done.discoveryMetrics!.planningProgress!.continuation, { mode: "direct", reason: "eligible" });
    assert.equal(calls, done.retrievalWork!.epicStages!.batches);
    assert.deepEqual(store.submissions(p.id), [old, completed]); assert.deepEqual(store.getJob(paused.id), paused);
  } finally { store.close(); }
});

test("planning projections and publication ownership transfer preserve paid evidence and exact artifact bytes", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 1, 2);
    const done = await new DiscoveryService(store, { async analyze() { return empty(); } })
      .analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(done.status, "completed", done.diagnostic);
    const project = store.get(p.id), full = store.epicReviewHistory(p.id), projected = store.epicReviewPlanningHistory(p.id);
    assert.ok(full[0]!.discoveryMetrics);
    assert.equal(projected[0]!.discoveryMetrics, undefined);
    assert.deepEqual(projected[0]!.retrievalWork, full[0]!.retrievalWork);
    assert.equal(epicPlanningInputKey(project, full, "orders", []), epicPlanningInputKey(project, projected, "orders", []));
    assert.deepEqual(planEpicReview(project, full, "orders"), planEpicReview(project, projected, "orders"));
    const jobs = store.jobs(p.id), before = structuredClone(jobs), snapshot = (revision: number) => store.get(p.id, revision);
    const standard = continuationState(project, jobs, [], snapshot);
    const transferred = continuationState(project, structuredClone(jobs), [], snapshot, snapshot, snapshot, undefined, { transferJobs: true });
    assert.deepEqual(renderWorkspace(project, emptyExecution(), transferred), renderWorkspace(project, emptyExecution(), standard));
    assert.deepEqual(jobs, before, "The default serializer still protects caller-owned evidence");
    assert.deepEqual(store.getJob(done.id), done, "Planning/publication cannot rewrite the durable original job");
  } finally { store.close(); }
});

test("completed exact-record checks survive lossless ordering and rebatching, but never changed evidence or unverified history", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 1, 10), task = planEpicReview(p, [], "orders").task!;
    assert.equal(task.review.contextPolicy, "staged-dense-records-v5");
    let calls = 0;
    const finished = await new DiscoveryService(store, { async analyze(_project, { context }) {
      calls++;
      if ((context.data as { stagedGuardrailReview: { phase: string } }).stagedGuardrailReview.phase === "validate")
        return { guardrailVerdict: { keepQuestions: calls === task.batches!.length * 2 ? [] : [0], keepRequirements: [] } };
      return calls === 1 ? { ...empty(), questions: [{ text: "How should order expiry behave?", whyItMatters: "Determine the expiration policy",
        evidenceIDs: [p.requirements[0]!.id], options: [{ label: "Cancel", consequence: "Remove the expired order" }, { label: "Retain", consequence: "Keep it pending" }] }] } : empty();
    } })
      .analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(finished.status, "completed", finished.diagnostic);
    const original = structuredClone(finished);
    const changed = structuredClone(store.get(p.id)); changed.sources.reverse();
    const current = planEpicReview(changed, [], "orders").task!;
    assert.notEqual(current.review.inputKey, finished.context!.epicReview!.inputKey, "Lossless record order previously caused a new model schedule");
    assert.equal(completedRecordStagesEquivalent(p, changed, finished, current.review, current.batches!), true);
    let equivalent = 0;
    const plan = planEpicReview(changed, [finished], "orders", [], revision => store.get(p.id, revision), { onEquivalence: reused => { if (reused) equivalent++; } });
    assert.equal(plan.task, undefined); assert.equal(plan.report.reviewed, 1); assert.equal(equivalent, 1);
    assert.equal(calls, task.batches!.length * 2, "Equivalence requires no new model requests");
    assert.equal(finished.discoveryMetrics!.epicProposals!.draftedQuestions, 1);
    assert.equal(finished.discoveryMetrics!.epicProposals!.removedQuestions, 1);
    const diagnostics = store.discoveryDiagnostics(p.id, [finished.id]);
    assert.equal(diagnostics.runs[0]!.measurements!.epicProposals!.draftedQuestions, 1);
    assert.equal(diagnostics.runs[0]!.measurements!.epicProposals!.removedQuestions, 1);
    assert.deepEqual(store.getJob(finished.id), original);

    const rebatch = current.batches!.flatMap(context => {
      const data = expandedEvidence(context.data), sources = data.sources as { id: string }[];
      return [sources.slice(0, Math.ceil(sources.length / 2)), sources.slice(Math.ceil(sources.length / 2))].map(part => {
        const split = structuredClone(context); split.data = { ...data, sources: part };
        split.manifest.includedIDs = ["sources", "questions", "requirements", "research"].flatMap(field => ((split.data as Record<string, unknown>)[field] as { id: string }[]).map(record => record.id));
        return split;
      });
    }).reverse();
    assert.equal(recordStageEvidenceKey(rebatch), recordStageEvidenceKey(current.batches!));
    assert.equal(completedRecordStagesEquivalent(p, changed, finished, current.review, rebatch), true);

    for (const mutate of [
      (value: Project) => { value.sources[0]!.text += " Genuine human constraint"; },
      (value: Project) => { value.sources.push({ ...value.sources[0]!, id: "new-human-evidence", kind: "note", text: "Additional governing constraint" }); },
      (value: Project) => { value.requirements[0]!.acceptance.push("Additional acceptance scenario"); },
      (value: Project) => { value.goals.push("New governing goal"); },
      (value: Project) => { value.epics.find(e => e.id === "orders")!.purpose += " Changed dependency meaning"; },
    ]) {
      const next = structuredClone(changed); mutate(next);
      const candidate = planEpicReview(next, [], "orders").task!;
      assert.equal(completedRecordStagesEquivalent(p, next, finished, candidate.review, candidate.batches!), false);
      assert.ok(planEpicReview(next, [finished], "orders", [], revision => store.get(p.id, revision)).task, "Changed evidence still requires model work");
    }
    const rescan = structuredClone(changed); rescan.scans.push({ id: "different-scan", capturedAt: "later", files: [], omitted: [], traversalLimited: false, changes: [], affectedRequirementIDs: [] });
    assert.equal(completedRecordStagesEquivalent(p, rescan, finished, current.review, current.batches!), false);
    for (const mutate of [
      (job: Job) => { job.status = "interrupted"; },
      (job: Job) => { job.retrievalWork!.epicStages!.phase = "discover"; },
      (job: Job) => { delete job.result; },
      (job: Job) => { job.retrievalWork!.epicStages!.receipts[0]!.evidenceKey = "f".repeat(64); },
      (job: Job) => { job.retrievalWork!.final!.contextKey = "f".repeat(64); },
      (job: Job) => { job.retrievalWork!.final!.revision = p.revision + 100; },
      (job: Job) => { job.retrievalWork!.research = true; },
      (job: Job) => { job.result!.summary += " Unchecked change"; },
      (job: Job) => { job.context!.includedIDs.pop(); },
    ]) {
      const corrupt = structuredClone(finished); mutate(corrupt);
      assert.equal(completedRecordStagesEquivalent(p, changed, corrupt, current.review, current.batches!), false);
    }
    const missing = structuredClone(current.batches!); missing.pop();
    assert.equal(completedRecordStagesEquivalent(p, changed, finished, current.review, missing), false);
    assert.equal(completedRecordStagesEquivalent(p, changed, finished, { ...current.review, contextPolicy: "staged-records-v4" }, current.batches!), false);
    const unknownGuidance = structuredClone(current.batches!);
    (unknownGuidance[0]!.data as Record<string, unknown>).futureReviewInstruction = "Do not ignore unrecognized guidance";
    assert.equal(completedRecordStagesEquivalent(p, changed, finished, current.review, unknownGuidance), false);
    assert.deepEqual(store.getJob(finished.id), original);
  } finally { store.close(); }
});

test("older completed receipts reuse after equivalent saved-order changes, repeated reopen and portable round-trip without inference", async () => {
  const parent = resolve(".reqwizit-state/tests"); mkdirSync(parent, { recursive: true });
  const directory = mkdtempSync(join(parent, "record-equivalence-reopen-")), path = join(directory, "state.sqlite");
  let store = new ProjectStore(path);
  try {
    const p = seed(store, 1, 10);
    const original = await new DiscoveryService(store, { async analyze() { return empty(); } })
      .analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(original.status, "completed", original.diagnostic);
    const current = structuredClone(store.get(p.id)); current.sources.reverse(); store.close();
    const db = new Database(path);
    try {
      // Emulate equivalent saved ordering from another compatible serializer.
      // Only the later representation changes; original paid evidence stays exact.
      db.prepare("UPDATE projects SET payload=? WHERE id=?").run(JSON.stringify(current), p.id);
      db.prepare("UPDATE revisions SET payload=? WHERE project_id=? AND revision=?").run(JSON.stringify(current), p.id, current.revision);
    } finally { db.close(); }
    for (let reopen = 0; reopen < 2; reopen++) {
      store = new ProjectStore(path);
      const jobsBefore = store.epicReviewHistory(p.id), before = store.get(p.id);
      let calls = 0;
      const result = await new DiscoveryService(store, { async analyze() { calls++; assert.fail("Equivalent completed work must not repeat"); } })
        .analyze(p.id, before.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
      assert.equal(result.status, "completed", result.diagnostic); assert.equal(calls, 0);
      assert.equal(result.epicReviewReport!.reviewed, 1);
      assert.deepEqual(result.discoveryMetrics!.requests, []);
      assert.equal(result.discoveryMetrics!.planningProgress!.equivalentCompletedPackages, reopen === 0 ? 1 : 0,
        "Later reopen reuses the exact-input local scheduling proof without another historical replay");
      assert.deepEqual(store.get(p.id), before);
      for (const job of jobsBefore) assert.deepEqual(store.getJob(job.id), job);
      assert.deepEqual(store.getJob(original.id), original);
      const projection = continuationState(before, store.jobs(p.id), [], revision => store.get(p.id, revision));
      const portable = decodePortable(renderWorkspace(before, emptyExecution(), projection), p.model);
      const snapshots = new Map([...portable.snapshots()].map(snapshot => [snapshot.revision, snapshot]));
      const plan = planEpicReview(portable.project, portable.continuation.jobs, "orders", [], revision => snapshots.get(revision)!);
      assert.equal(plan.task, undefined); assert.equal(plan.report.reviewed, 1);
      store.close();
    }
    store = new ProjectStore(path);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("v2 exact-input scheduling receipts adopt into v3 without repeating context preparation or paid work", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 1);
    const job = await new DiscoveryService(store, { async analyze() { return empty(); } })
      .analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(job.status, "completed", job.diagnostic);
    const current = store.get(p.id), history = store.epicReviewHistory(p.id), receipts = new Map<string, EpicPlanningCheckpoint>();
    planEpicReview(current, history, "orders", [], revision => store.get(p.id, revision), { onResolved: (key, value) => receipts.set(key, value) });
    const v2 = createHash("sha256").update(JSON.stringify(["resolved-prefix-v2", epicPlanningProjectKey(current), history, "orders", []])).digest("hex");
    const v3 = epicPlanningInputKey(current, history, "orders", []);
    for (const [key, value] of receipts) store.saveEpicPlanningReceipt(p.id, current.revision, v2, key, value);
    assert.ok(receipts.size > 0); assert.equal(store.epicPlanningReceipts(p.id, v3).size, 0);
    const progress: PlanningProgress[] = [];
    const plan = await prepareEpicReview(current, history, "orders", [], { signal: new AbortController().signal,
      readRevision: revision => store.get(p.id, revision), onProgress: value => progress.push(value),
      loadReceipts: key => store.epicPlanningReceipts(p.id, key),
      saveReceipt: (input, key, value) => store.saveEpicPlanningReceipt(p.id, current.revision, input, key, value) });
    assert.equal(plan.task, undefined); assert.equal(plan.report.reviewed, 1);
    assert.equal(progress.at(-1)!.contextPreparations, 0);
    assert.ok(progress.at(-1)!.reusedGroups! > 0);
    assert.deepEqual(store.epicPlanningReceipts(p.id, v3), receipts);
    assert.equal(store.epicPlanningReceipts(p.id, v2).size, 0, "The existing single-generation CPU cache keeps adopted exact receipts under v3, not a duplicate generation");
    assert.deepEqual(store.getJob(job.id), job); assert.deepEqual(store.get(p.id), current);
  } finally { store.close(); }
});

test("lazy equivalence history retries do not repeat proofs when the bounded source-project window evicts older revisions", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 1, 10);
    const original = await new DiscoveryService(store, { async analyze() { return empty(); } })
      .analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(original.status, "completed", original.diagnostic);
    const current = structuredClone(store.get(p.id)); current.sources.reverse();
    const historical = new Map<number, Project>([[p.revision, p]]);
    const older = Array.from({ length: 4 }, (_, index) => {
      const revision = p.revision - index - 1, snapshot = structuredClone(p);
      snapshot.revision = revision; snapshot.sources[0]!.text += ` Older different evidence ${index}`;
      historical.set(revision, snapshot);
      return { ...structuredClone(original), id: `older-equivalence-${index}`, expectedRevision: revision };
    });
    const loads = new Map<number, number>(), progress: PlanningProgress[] = [];
    const plan = await prepareEpicReview(current, [original, ...older], "orders", [], { signal: new AbortController().signal,
      readRevision: revision => { loads.set(revision, (loads.get(revision) ?? 0) + 1); return historical.get(revision)!; },
      onProgress: value => progress.push(value) });
    assert.equal(plan.task, undefined); assert.equal(plan.report.reviewed, 1);
    assert.equal(loads.size, 5); assert.ok([...loads.values()].every(count => count === 1));
    assert.equal(progress.at(-1)!.completedEquivalenceChecks, 5);
    assert.equal(progress.at(-1)!.equivalentCompletedPackages, 1);
    assert.equal(progress.at(-1)!.revisionsLoaded, 5);
    assert.deepEqual(store.getJob(original.id), original);
  } finally { store.close(); }
});
test("workflow CPU identity tolerates bookkeeping revisions but invalidates exact material, scope, history and wire-width changes", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store), key = epicPlanningInputKey(p, [], "orders", []);
    const metadata = { ...p, revision: p.revision + 1, roundChanges: ["New progress notice"],
      implementation: [{ requirementID: p.requirements[0]!.id, status: "in-progress" as const,
        notes: "Local progress only", evidence: "", requirementFingerprint: "fixture", updatedAt: "later" }],
      scopeAssessment: { confidence: "low" as const, explanation: "Advisory only" } };
    assert.equal(epicPlanningInputKey(metadata, [], "orders", []), key);
    const changes: ((value: Project) => void)[] = [
      (v) => { v.sources[0]!.text += " New constraint"; },
      (v) => { v.requirements[0]!.acceptance.push("New acceptance condition"); },
      (v) => { v.epics.find((e) => e.id === "orders")!.dependencies.push("project"); },
      (v) => { v.model.modelID = "other"; },
      (v) => { v.summary += " Different generated interpretation"; },
      (v) => { v.analysisRevision = null; },
    ];
    for (const change of changes) { const next = structuredClone(p); change(next); assert.notEqual(epicPlanningInputKey(next, [], "orders", []), key); }
    assert.notEqual(epicPlanningInputKey(p, [], undefined, []), key);
    assert.notEqual(epicPlanningInputKey({ ...p, revision: 10 ** String(p.revision).length }, [], "orders", []), key);
    const job: Job = { id: "spent", projectID: p.id, expectedRevision: p.revision, status: "failed", model: p.model, leaseUntil: null };
    assert.notEqual(epicPlanningInputKey(p, [job], "orders", []), key);
  } finally { store.close(); }
});

test("reused contexts rebind only the current revision and preserve exact cold wire bytes and package identities", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store), contexts = new Map<string, EpicContextCheckpoint>();
    const original = planEpicReview(p, [], "orders", [], undefined, { firstPending: true, contexts });
    const next = { ...p, revision: p.revision + 1, roundChanges: ["Bookkeeping only"] };
    const cold = planEpicReview(next, [], "orders", [], undefined, { firstPending: true });
    const warm = planEpicReview(next, [], "orders", [], undefined, { firstPending: true, contexts,
      onPrepare() { assert.fail("Compatible current context must not be rebuilt"); } });
    assert.deepEqual(warm, cold);
    assert.equal(warm.task!.review.inputKey, original.task!.review.inputKey);
    assert.equal(warm.task!.context!.manifest.revision, next.revision);
    assert.equal((warm.task!.context!.data as { revision: number }).revision, next.revision);
    assert.equal(original.task!.context!.manifest.revision, p.revision);
    // Historical snapshots with equally wide revision numbers must not collide.
    const changed = structuredClone(next); changed.sources[0]!.text += " Changed original evidence";
    let rebuilt = 0;
    const changedWarm = planEpicReview(changed, [], "orders", [], undefined, { firstPending: true, contexts, onPrepare: () => rebuilt++ });
    assert.ok(rebuilt > 0);
    assert.deepEqual(changedWarm, planEpicReview(changed, [], "orders", [], undefined, { firstPending: true }));
  } finally { store.close(); }
});

test("failed candidate probes resume inside an unfinished group after SQLite reopen and a bookkeeping revision", async () => {
  const parent = resolve(".reqwizit-state/tests"); mkdirSync(parent, { recursive: true });
  const directory = mkdtempSync(join(parent, "planning-probes-")), path = join(directory, "state.sqlite");
  let store = new ProjectStore(path);
  try {
    const p = seed(store, 6, 10, true); let coldPreparations = 0;
    const expected = planEpicReview(p, [], "orders", [], undefined, { firstPending: true, onPrepare: () => coldPreparations++ });
    const controller = new AbortController();
    await assert.rejects(prepareEpicReview(p, [], "orders", [], { signal: controller.signal, readRevision: () => p, onProgress() {},
      saveContext: (input, key, value) => {
        store.saveEpicPlanningContext(p.id, p.revision, input, key, value);
        if (value.outcome === "planning-failure") controller.abort();
      },
    }), (error: unknown) => error instanceof Error && error.name === "AbortError");
    const input = epicPlanningInputKey(p, [], "orders", []);
    assert.equal(store.epicPlanningReceipts(p.id, input).size, 0, "The interrupted root must not become a skip receipt");
    assert.ok([...store.epicPlanningContexts(p.id, epicPlanningContextInputKey(p)).values()].some((v) => v.outcome === "planning-failure"));
    const next = store.setModel(p.id, p.revision, p.model);
    assert.equal(epicPlanningInputKey(next, [], "orders", []), input);
    store.close(); store = new ProjectStore(path);
    const progress: PlanningProgress[] = [];
    const resumed = await prepareEpicReview(next, [], "orders", [], { signal: new AbortController().signal, readRevision: () => next,
      onProgress: (value) => progress.push(value), loadContexts: (key) => store.epicPlanningContexts(p.id, key),
      saveContext: (generation, key, value) => store.saveEpicPlanningContext(p.id, next.revision, generation, key, value) });
    assert.deepEqual(resumed.report, expected.report); assert.deepEqual(resumed.planningDecisions, expected.planningDecisions);
    assert.equal(resumed.task, undefined); assert.equal(resumed.report.blocked, 6);
    assert.ok(progress.at(-1)!.reusedContexts! > 0); assert.ok(progress.at(-1)!.contextPreparations < coldPreparations);
    // No root receipts supplied: the failed policies alone prevent redoing the
    // completed partition, while preserving the specific six blockers.
    const contexts = store.epicPlanningContexts(p.id, epicPlanningContextInputKey(next));
    const warm = planEpicReview(next, [], "orders", [], undefined, { firstPending: true, contexts,
      onPrepare() { assert.fail("Completed failed policies must not restage"); } });
    assert.deepEqual(warm.report, expected.report);
    const changed = structuredClone(next); changed.sources[0]!.text += " New mandatory evidence";
    let fresh = 0;
    planEpicReview(changed, [], "orders", [], undefined, { firstPending: true, contexts, onPrepare: () => fresh++ });
    assert.ok(fresh > 0, "Changed material must invalidate failed policy proofs too");
    assert.deepEqual(store.get(p.id), next);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("small partition failures survive successful-context eviction in SQLite and the worker memo", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store), input = epicPlanningInputKey(p, [], "orders", []), contexts = new Map<string, EpicContextCheckpoint>();
    const failure: EpicContextCheckpoint = { format: 1, outcome: "planning-failure", kind: "stage-limit", message: "More than sixteen exact decision batches" };
    for (let n = 0; n < 150; n++) {
      const key = n.toString(16).padStart(64, "0");
      rememberEpicContext(contexts, key, failure); store.saveEpicPlanningContext(p.id, p.revision, input, key, failure);
    }
    const value: EpicContextCheckpoint = { format: 1, outcome: "context", context: planEpicReview(p, [], "orders").task!.context! };
    for (let n = 150; n < 280; n++) {
      const key = n.toString(16).padStart(64, "0");
      rememberEpicContext(contexts, key, value); store.saveEpicPlanningContext(p.id, p.revision, input, key, value);
    }
    assert.equal(contexts.size, 278); assert.equal(contexts.has("0".repeat(64)), true);
    assert.equal(store.epicPlanningContexts(p.id, input).size, 278);
    assert.equal(store.epicPlanningContexts(p.id, input).get("0".repeat(64))!.outcome, "planning-failure");
    const large: EpicContextCheckpoint = { ...value, context: { ...value.context, data: { fixture: "x".repeat(4 * 1024 * 1024) } } };
    for (let n = 280; n < 284; n++) {
      const key = n.toString(16).padStart(64, "0");
      rememberEpicContext(contexts, key, large); store.saveEpicPlanningContext(p.id, p.revision, input, key, large);
    }
    assert.equal(contexts.size, 151, "The reduced byte bound retains one large context plus all 150 small failed probes");
    assert.equal(store.epicPlanningContexts(p.id, input).size, 151);
    const oversized: EpicContextCheckpoint = { ...value, context: { ...value.context, data: { fixture: "x".repeat(16 * 1024 * 1024) } } };
    rememberEpicContext(contexts, "f".repeat(64), oversized);
    store.saveEpicPlanningContext(p.id, p.revision, input, "f".repeat(64), oversized);
    assert.equal(contexts.size, 151); assert.equal(store.epicPlanningContexts(p.id, input).size, 151);
  } finally { store.close(); }
});

test("schema-7 probe-pool index upgrade is transactional and legacy CPU receipts adopt without repeating completed model work", async () => {
  const parent = resolve(".reqwizit-state/tests"); mkdirSync(parent, { recursive: true });
  const directory = mkdtempSync(join(parent, "planning-v7-")), path = join(directory, "state.sqlite");
  let store = new ProjectStore(path);
  try {
    const p = seed(store, 12), full = planEpicReview(p, [], "orders");
    const jobs: Job[] = full.tasks.map((task, n) => ({ id: `done-${n}`, projectID: p.id, expectedRevision: p.revision,
      status: "completed", model: p.model, leaseUntil: null, result: empty(), context: task.context!.manifest }));
    const receipts = new Map<string, EpicPlanningCheckpoint>();
    const expected = planEpicReview(p, jobs, "orders", [], undefined, { firstPending: true, resolved: receipts });
    const legacy = createHash("sha256").update(JSON.stringify(["resolved-prefix-v1", p, jobs, "orders", []])).digest("hex");
    for (const [key, value] of receipts) store.saveEpicPlanningReceipt(p.id, p.revision, legacy, key, value);
    const legacyContextKey = createHash("sha256").update(JSON.stringify(["epic-context-computation-v1", p.id, p.revision,
      full.task!.review, [], false, undefined])).digest("hex");
    store.saveEpicPlanningContext(p.id, p.revision, legacy, legacyContextKey, { format: 1, outcome: "context", context: full.task!.context! });
    store.close();
    let db = new Database(path);
    const before = db.prepare("SELECT * FROM epic_planning_receipts").all(), contextsBefore = db.prepare("SELECT * FROM epic_planning_contexts").all();
    db.exec("DROP TABLE definition_combination_reviews;");
    db.exec(`DROP TABLE definition_joint_reviews; DROP TABLE definition_publications; DROP TABLE definition_request_witnesses; DROP TABLE project_migration_backups; DROP TABLE workflow_runs; DROP TABLE processing_policy; DROP INDEX epic_planning_context_pool; DELETE FROM migration_history WHERE version >= 8; PRAGMA user_version = 7;
      CREATE TRIGGER fail_probe_upgrade BEFORE INSERT ON migration_history WHEN new.version = 8
      BEGIN SELECT RAISE(ABORT, 'Interrupted probe index upgrade'); END;`);
    db.close();
    assert.throws(() => new ProjectStore(path), /Interrupted probe index upgrade/);
    db = new Database(path);
    assert.equal(db.pragma("user_version", { simple: true }), 7);
    assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name = 'epic_planning_context_pool'").get(), undefined);
    assert.deepEqual(db.prepare("SELECT * FROM epic_planning_receipts").all(), before);
    assert.deepEqual(db.prepare("SELECT * FROM epic_planning_contexts").all(), contextsBefore);
    db.exec("DROP TRIGGER fail_probe_upgrade"); db.close();
    store = new ProjectStore(path);
    db = new Database(path);
    const indexedEnvelope = db.prepare(`EXPLAIN SELECT format, json_extract(payload, '$.format'),
      json_extract(payload, '$.outcome'), json_extract(payload, '$.kind')
      FROM epic_planning_contexts INDEXED BY epic_planning_context_pool WHERE project_id = ?`).all(p.id) as { opcode: string; p4: string | null }[];
    assert.equal(indexedEnvelope.some((instruction) => instruction.opcode === "Function" && instruction.p4?.includes("json_extract")), false,
      "Envelope checks must use indexed values instead of parsing every saved wire payload");
    db.close();
    // An interrupted lazy adoption rolls back its delete/insert, retaining the
    // original generation. Neither this nor startup can dispatch a model call.
    db = new Database(path);
    db.exec(`CREATE TRIGGER fail_probe_adoption BEFORE INSERT ON epic_planning_receipts
      WHEN new.input_key != '${legacy}' BEGIN SELECT RAISE(ABORT, 'Interrupted CPU receipt adoption'); END;`); db.close();
    const options = { signal: new AbortController().signal, readRevision: () => p, onProgress() {},
      loadReceipts: (key: string) => store.epicPlanningReceipts(p.id, key),
      saveReceipt: (input: string, key: string, value: EpicPlanningCheckpoint) => store.saveEpicPlanningReceipt(p.id, p.revision, input, key, value),
      loadContexts: (key: string) => store.epicPlanningContexts(p.id, key),
      saveContext: (input: string, key: string, value: EpicContextCheckpoint) => store.saveEpicPlanningContext(p.id, p.revision, input, key, value),
    };
    await assert.rejects(prepareEpicReview(p, jobs, "orders", [], options), /Interrupted CPU receipt adoption/);
    assert.equal(store.epicPlanningReceipts(p.id, legacy).size, receipts.size);
    db = new Database(path); db.exec("DROP TRIGGER fail_probe_adoption"); db.close();
    const progress: PlanningProgress[] = [];
    const adopted = await prepareEpicReview(p, jobs, "orders", [], { ...options, onProgress: (value) => progress.push(value) });
    assert.deepEqual(adopted.report, expected.report); assert.equal(adopted.task, undefined);
    assert.equal(progress.at(-1)!.contextPreparations, 0); assert.ok(progress.at(-1)!.reusedGroups! > 0);
    // Now a real store revision with no changed material can reuse the same roots.
    const next = store.setModel(p.id, p.revision, p.model);
    store.close(); store = new ProjectStore(path);
    const resumedProgress: PlanningProgress[] = [];
    const resumed = await prepareEpicReview(next, jobs, "orders", [], { ...options,
      onProgress: (value) => resumedProgress.push(value),
      saveReceipt: (input, key, value) => store.saveEpicPlanningReceipt(p.id, next.revision, input, key, value),
      saveContext: (input, key, value) => store.saveEpicPlanningContext(p.id, next.revision, input, key, value) });
    assert.deepEqual(resumed.report, expected.report); assert.equal(resumedProgress.at(-1)!.contextPreparations, 0);
    assert.ok(resumedProgress.at(-1)!.reusedGroups! > 0);
    assert.deepEqual(jobs.map((j) => j.result), full.tasks.map(() => empty()));
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("future planning-probe variants reject reads and replacement writes without losing the previous generation", () => {
  const parent = resolve(".reqwizit-state/tests"); mkdirSync(parent, { recursive: true });
  const directory = mkdtempSync(join(parent, "planning-future-probe-")), path = join(directory, "state.sqlite");
  const store = new ProjectStore(path);
  try {
    const p = seed(store), input = epicPlanningInputKey(p, [], "orders", []), key = "d".repeat(64);
    const value: EpicContextCheckpoint = { format: 1, outcome: "planning-failure", kind: "stage-limit", message: "Exact partition limit" };
    store.saveEpicPlanningContext(p.id, p.revision, input, key, value);
    const db = new Database(path);
    try {
      for (const future of [{ ...value, outcome: "future-probe" }, { ...value, kind: "future-policy" }, { ...value, format: 2 }]) {
        const payload = JSON.stringify(future);
        db.prepare("UPDATE epic_planning_contexts SET payload = ? WHERE context_key = ?").run(payload, key);
        assert.throws(() => store.epicPlanningContexts(p.id, input), /Unsupported intermediate/);
        assert.throws(() => store.saveEpicPlanningContext(p.id, p.revision, "f".repeat(64), "e".repeat(64), value), /Unsupported intermediate/);
        assert.deepEqual(db.prepare("SELECT input_key, payload FROM epic_planning_contexts").all(), [{ input_key: input, payload }]);
      }
    } finally { db.close(); }
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("timeout guidance distinguishes examined size blockers from an unexamined whole project", () => {
  const error = new PlanningTimeoutError({ format: 1, phase: "context", examinedPackages: 34, contextPreparations: 4293,
    checkpoints: 9592, revisionsLoaded: 0, examinedStates: { reviewed: 0, waiting: 0, pending: 0, blocked: 34 },
    blockerSummary: { contextLimit: 0, stagedTarget: 2, stagedSeed: 17, stageLimit: 15, savedBlocker: 0, attemptLimit: 0,
      unknown: 0, largestCharacters: 104715, smallestBudget: 96000 } });
  assert.match(error.message, /34 blocked packages: 2 oversized targets, 17 indivisible decisions, 15 batch-limit/);
  assert.match(error.message, /not a whole-project result/); assert.match(error.message, /No model request/);
});

function seed(store: ProjectStore, count = 24, linkedNotes = 0, oversized = false, noteLabels = false) {
  let p = store.create("Bounded local planning", "Retain exact original decisions", { providerID: "openai", modelID: "fixture" });
  p = store.organize(p.id, p.revision, [{ type: "upsert", epicID: "orders", title: "Orders", purpose: "Recover failed orders", dependencies: [] }]);
  for (let note = 0; note < linkedNotes; note++) p = store.note(p.id, p.revision,
    (noteLabels ? `Evidenceword${note} ` : "") + Array.from({ length: 150 }, (_, n) => createHash("sha256").update(`Exact exception ${note}-${n}`).digest("hex")).join(""), "project");
  for (let at = 0; at < count; at += 8) {
    const j = store.beginJob(p.id, p.revision).job; store.claimJob(j.id, Date.now() + 60000);
    store.finishJob(j.id, { ...empty(), requirements: Array.from({ length: Math.min(8, count - at) }, (_, n) => ({ epicID: "orders",
      statement: oversized ? exact(`statement-${at + n}`) : `Order behavior ${at + n}`, rationale: oversized ? exact(`rationale-${at + n}`) : "Original idea",
      acceptance: oversized ? Array.from({ length: 8 }, (_, i) => exact(`acceptance-${at + n}-${i}`)) : [`Behavior ${at + n} is observable`],
      sourceIDs: p.sources.filter((s) => s.kind === "initial" || s.kind === "note").map((s) => s.id) })) });
    p = store.get(p.id);
  }
  return p;
}
const exact = (key: string) => Array.from({ length: 188 }, (_, n) => createHash("sha256").update(`${key}-${n}`).digest("hex")).join("").slice(0, 12000);

test("incremental worker selects the identical first package, preserves exact identity and explicitly reports only its examined prefix", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store), before = structuredClone(p), full = planEpicReview(p, [], "orders");
    const progress: PlanningProgress[] = [];
    const selected = await prepareEpicReview(p, [], "orders", [], { signal: new AbortController().signal,
      readRevision() { assert.fail("No historical revisions needed for new work"); }, onProgress: (value) => progress.push(value) });
    assert.deepEqual(selected.task!.review, full.task!.review);
    assert.deepEqual(selected.task!.context!.data, full.task!.context!.data);
    assert.equal(selected.report.total, 1); assert.equal(selected.report.planningPartial, true);
    assert.ok(full.report.total > selected.report.total);
    assert.ok(progress.some((value) => value.phase === "context")); assert.equal(progress.at(-1)!.phase, "ready");
    assert.equal(progress.at(-1)!.examinedPackages, 1);
    assert.deepEqual(p, before);
  } finally { store.close(); }
});

test("Stop during exact context preparation terminates the owned worker and leaves the parent event loop responsive", async () => {
  const store = new ProjectStore(":memory:"); const controller = new AbortController(); let ticked = false;
  try {
    const p = seed(store, 120), before = structuredClone(p);
    const tick = setTimeout(() => { ticked = true; }, 0);
    await assert.rejects(prepareEpicReview(p, [], "orders", [], { signal: controller.signal,
      readRevision() { assert.fail("No original evidence needs reconstruction"); },
      onProgress(value) { if (value.phase === "context") controller.abort(); },
    }), (error: unknown) => error instanceof Error && error.name === "AbortError");
    clearTimeout(tick); assert.equal(ticked, true); assert.deepEqual(p, before);
    // Fresh preparation after cancellation must not inherit a dead worker or spent requests.
    const next = await prepareEpicReview(p, [], "orders", [], { signal: new AbortController().signal,
      readRevision: () => p, onProgress() {} });
    assert.ok(next.task);
  } finally { store.close(); }
});

test("a parent-owned planning deadline rejects and cleans up without waiting for worker computation", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store);
    await assert.rejects(prepareEpicReview(p, [], "orders", [], { signal: new AbortController().signal,
      timeoutMs: 1, readRevision: () => p, onProgress() {} }), PlanningTimeoutError);
    assert.equal(store.get(p.id).revision, p.revision);
  } finally { store.close(); }
});

test("preparation progress is saved before model inference; cancellation retains it without a model request", async () => {
  const store = new ProjectStore(":memory:"); const controller = new AbortController();
  try {
    const p = seed(store); let calls = 0;
    const job = await new DiscoveryService(store, { async analyze() { calls++; return empty(); } }).analyze(p.id, p.revision, {
      gapMode: "epic", focusEpicID: "orders", signal: controller.signal,
      onProgress(message) { if (message.includes("1 context preparations")) controller.abort(); },
    });
    assert.equal(calls, 0); assert.equal(job.status, "cancelled");
    assert.ok(job.discoveryMetrics!.planningProgress!.contextPreparations >= 1);
    assert.deepEqual(job.discoveryMetrics!.requests, []);
    const report = store.discoveryDiagnostics(p.id, [job.id]);
    assert.ok(report.runs[0]!.measurements!.planningProgress); assert.ok(!JSON.stringify(report).includes(p.id));
  } finally { store.close(); }
});

test("human changes during preparation win over the stale worker without a model request", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store); let changed = false;
    const job = await new DiscoveryService(store, { async analyze() { assert.fail("A stale plan cannot start inference"); } }).analyze(p.id, p.revision, {
      gapMode: "epic", focusEpicID: "orders",
      onProgress(message) {
        if (!changed && message.includes("1 context preparations")) {
          changed = true; store.note(p.id, p.revision, "Keep this newer human constraint", "orders");
        }
      },
    });
    assert.equal(changed, true); assert.equal(job.status, "stale");
    assert.deepEqual(job.discoveryMetrics!.requests, []);
    assert.ok(store.get(p.id).sources.some((source) => source.text === "Keep this newer human constraint"));
  } finally { store.close(); }
});

test("browser startup responds with an active preparing task; cancellation does not wait for the planner or start a model", async () => {
  const store = new ProjectStore(":memory:"), p = seed(store, 120); let calls = 0;
  const app = await startApp({ store, port: 0, adapter: { async analyze() { calls++; return empty(); } } });
  const headers = { "Content-Type": "application/json", "X-Reqwizit-Token": app.token, Origin: app.origin };
  try {
    const started = await fetch(`${app.origin}/api/projects/${p.id}/analyze`, { method: "POST", headers,
      body: JSON.stringify({ revision: p.revision, gapMode: "epic", focusEpicID: "orders", questionTarget: 5, research: false }) });
    assert.equal(started.status, 202);
    const snapshot = await (await fetch(`${app.origin}/api/projects/${p.id}`, { headers })).json();
    assert.equal(snapshot.active, true); assert.match(snapshot.progress.join("\n"), /Preparing workflow evidence/);
    const stopped = await fetch(`${app.origin}/api/projects/${p.id}/cancel`, { method: "POST", headers, body: "{}" });
    assert.equal(stopped.status, 200);
    for (let i = 0; i < 200 && store.discoveryActive(p.id); i++) await delay(10);
    assert.equal(store.discoveryActive(p.id), false); assert.equal(calls, 0);
    assert.equal(store.jobs(p.id).at(-1)!.status, "cancelled");
  } finally { await app.close(); store.close(); }
});

test("interrupted local planning resumes resolved groups after SQLite reopen, with identical next package and report but less context work", async () => {
  const parent = resolve(".reqwizit-state/tests"); mkdirSync(parent, { recursive: true });
  const directory = mkdtempSync(join(parent, "planning-retry-")), path = join(directory, "state.sqlite");
  let store = new ProjectStore(path);
  try {
    const p = seed(store, 30), full = planEpicReview(p, [], "orders");
    // Four completed model checks followed by one genuinely pending package.
    const jobs: Job[] = full.tasks.slice(0, 4).map((task, index) => ({ id: `completed-${index}`, projectID: p.id,
      expectedRevision: p.revision, status: "completed", model: p.model, leaseUntil: null, result: empty(),
      context: { ...task.context!.manifest, focusEpicID: "orders" } }));
    const expected = planEpicReview(p, jobs, "orders", [], undefined, { firstPending: true });
    const original = structuredClone(p), controller = new AbortController(); let saved = 0;
    await assert.rejects(prepareEpicReview(p, jobs, "orders", [], { signal: controller.signal, readRevision: () => p, onProgress() {},
      loadReceipts: (key) => store.epicPlanningReceipts(p.id, key),
      saveReceipt: (key, group, value) => {
        store.saveEpicPlanningReceipt(p.id, p.revision, key, group, value);
        if (++saved === 2) controller.abort();
      },
    }), (error: unknown) => error instanceof Error && error.name === "AbortError");
    assert.equal(saved, 2);
    store.close(); store = new ProjectStore(path);
    // A second interruption, including an immediate deadline, cannot erase
    // already checkpointed groups or convert them into completed model checks.
    await assert.rejects(prepareEpicReview(p, jobs, "orders", [], { signal: new AbortController().signal, timeoutMs: 1,
      readRevision: () => p, onProgress() {}, loadReceipts: (key) => store.epicPlanningReceipts(p.id, key) }), PlanningTimeoutError);
    const progress: PlanningProgress[] = [];
    const resumed = await prepareEpicReview(p, jobs, "orders", [], { signal: new AbortController().signal, readRevision: () => p,
      onProgress: (value) => progress.push(value), loadReceipts: (key) => store.epicPlanningReceipts(p.id, key),
      saveReceipt: (key, group, value) => store.saveEpicPlanningReceipt(p.id, p.revision, key, group, value) });
    assert.deepEqual(resumed.report, expected.report);
    assert.deepEqual(resumed.planningDecisions, expected.planningDecisions);
    assert.deepEqual(resumed.task, expected.task);
    assert.equal(progress.at(-1)!.reusedGroups, 2);
    let coldPreparations = 0;
    planEpicReview(p, jobs, "orders", [], undefined, { firstPending: true, onPrepare: () => coldPreparations++ });
    assert.ok(progress.at(-1)!.contextPreparations < coldPreparations);
    // Only derived scheduling receipts changed; model checks and human state did not.
    assert.deepEqual(store.get(p.id), original); assert.equal(store.jobs(p.id).length, 4);
    const key = epicPlanningInputKey(p, jobs, "orders", []);
    assert.equal(store.epicPlanningReceipts(p.id, key).size, 4);
    store.close(); store = new ProjectStore(path);
    assert.equal(store.epicPlanningReceipts(p.id, key).size, 4);
    // A byte-level source edit at the SAME revision, changed history, selection or
    // model must invalidate CPU reuse; no semantic-equivalence guessing.
    const changed = structuredClone(p); changed.sources[0]!.text += " New constraint";
    for (const different of [epicPlanningInputKey(changed, jobs, "orders", []), epicPlanningInputKey(p, jobs.slice(1), "orders", []),
      epicPlanningInputKey(p, jobs, undefined, []), epicPlanningInputKey({ ...p, model: { ...p.model, modelID: "other" } }, jobs, "orders", [])]) {
      assert.notEqual(different, key); assert.equal(store.epicPlanningReceipts(p.id, different).size, 0);
    }
    assert.deepEqual(jobs.map((job) => job.status), Array(4).fill("completed"));
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("a fully resolved exact-input prefix needs zero new context preparations and keeps no-call report semantics", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 24), seedPlan = planEpicReview(p, [], "orders");
    const jobs: Job[] = seedPlan.tasks.map((task, index) => ({ id: `done-${index}`, projectID: p.id, expectedRevision: p.revision,
      status: "completed", model: p.model, leaseUntil: null, result: empty(), context: { ...task.context!.manifest, focusEpicID: "orders" } }));
    const resolved = new Map<string, EpicPlanningCheckpoint>();
    const cold = planEpicReview(p, jobs, "orders", [], undefined, { firstPending: true, resolved });
    let reused = 0;
    const warm = planEpicReview(p, jobs, "orders", [], undefined, { firstPending: true, resolved,
      onPrepare() { assert.fail("Resolved scheduling must not rebuild exact contexts"); }, onResolved(_key, _value, hit) { if (hit) reused++; } });
    assert.equal(warm.task, undefined); assert.deepEqual(warm.report, cold.report);
    assert.equal(warm.report.planningPartial, undefined); assert.equal(warm.report.reviewed, seedPlan.tasks.length);
    assert.deepEqual(warm.planningDecisions, cold.planningDecisions); assert.equal(reused, resolved.size);
    assert.ok([...resolved.values()].every((entry) => entry.tasks.every((task) => task.state !== ("pending" as string))));
  } finally { store.close(); }
});

test("shared immutable context derivations preserve exact wire output and are not corrupted by protected submission planning", () => {
  const store = new ProjectStore(":memory:");
  try {
    let p = seed(store, 8);
    p = store.review(p.id, p.revision, p.requirements[0]!.id, "accepted", "Keep the exact exception");
    const preparation = contextPreparationIndex(p), before = structuredClone(preparation.decisions);
    for (const gapExploration of [true, false, true]) for (const compactReviewSnapshots of [false, true]) {
      const task = { isolatedTask: true, gapExploration, expandMandatory: true, compactReviewSnapshots,
        focusEpicID: "orders", recordIDs: [p.requirements[0]!.id] };
      assert.deepEqual(planContext(p, task, undefined, preparation), planContext(p, task));
      assert.deepEqual(preparation.decisions, before);
    }
    assert.throws(() => planContext(structuredClone(p), {}, undefined, preparation), /different project snapshot/);
  } finally { store.close(); }
});

test("v3 planning-cache migration is additive, rolls back on failure, retries and preserves future receipts without overwriting", () => {
  const parent = resolve(".reqwizit-state/tests"); mkdirSync(parent, { recursive: true });
  const directory = mkdtempSync(join(parent, "planning-upgrade-")), path = join(directory, "state.sqlite");
  try {
    const store = new ProjectStore(path), p = seed(store); store.close();
    let db = new Database(path);
    db.exec("DROP TABLE definition_combination_reviews;");
    db.exec("DROP TABLE definition_joint_reviews; DROP TABLE definition_publications; DROP TABLE definition_request_witnesses; DROP TABLE project_migration_backups; DROP TABLE workflow_runs; DROP TABLE processing_policy; DROP TABLE epic_planning_receipts; DROP TABLE epic_planning_contexts; DELETE FROM migration_history WHERE version >= 4; PRAGMA user_version = 3;");
    const originals = db.prepare("SELECT * FROM revisions").all(), jobs = db.prepare("SELECT * FROM jobs").all();
    // Existing execution validation deliberately fails AFTER the table migration.
    db.prepare("INSERT INTO execution_state VALUES (?, 0, ?)").run(p.id, JSON.stringify({ schemaVersion: 999, version: 0, assessments: {}, delivered: {}, history: [] }));
    db.close(); assert.throws(() => new ProjectStore(path), /Unsupported (?:future )?execution/);
    db = new Database(path);
    assert.equal(db.pragma("user_version", { simple: true }), 3);
    assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name = 'epic_planning_receipts'").get(), undefined);
    db.prepare("DELETE FROM execution_state WHERE project_id = ?").run(p.id); db.close();
    for (let reopen = 0; reopen < 2; reopen++) {
      const upgraded = new ProjectStore(path); assert.deepEqual(upgraded.get(p.id), p); upgraded.close();
    }
    db = new Database(path);
    assert.equal(db.pragma("user_version", { simple: true }), databaseSchemaVersion);
    assert.deepEqual(db.prepare("SELECT * FROM revisions").all(), originals);
    assert.deepEqual(db.prepare("SELECT * FROM jobs").all(), jobs);
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM migration_history WHERE version = 4").get() as { n: number }).n, 1);
    const key = "a".repeat(64), group = "b".repeat(64);
    db.prepare("INSERT INTO epic_planning_receipts VALUES (?, ?, ?, 2, ?)").run(p.id, key, group, '{"format":2}'); db.close();
    const reopened = new ProjectStore(path);
    try {
      assert.throws(() => reopened.epicPlanningReceipts(p.id, key), /Unsupported local planning/);
      assert.throws(() => reopened.saveEpicPlanningReceipt(p.id, p.revision, "c".repeat(64), group, { format: 1, tasks: [],
        decisions: { newPackage: 0, noCompatibleSavedPackage: 0, compatibleSavedPackage: 0 } }), /Unsupported local planning/);
      assert.deepEqual(reopened.get(p.id), p);
    } finally { reopened.close(); }
    db = new Database(path); assert.deepEqual(db.prepare("SELECT format, payload FROM epic_planning_receipts").all(), [{ format: 2, payload: '{"format":2}' }]); db.close();
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test("intermediate contexts and resolved siblings survive interruption inside a root group without changing its blocked report", async () => {
  const parent = resolve(".reqwizit-state/tests"); mkdirSync(parent, { recursive: true });
  const directory = mkdtempSync(join(parent, "planning-subtree-")), path = join(directory, "state.sqlite");
  let store = new ProjectStore(path);
  try {
    const p = seed(store, 6, 10, true), before = structuredClone(p);
    let coldPreparations = 0;
    const cold = planEpicReview(p, [], "orders", [], undefined, { firstPending: true, onPrepare: () => coldPreparations++ });
    assert.equal(cold.report.blocked, 6); assert.equal(cold.task, undefined);
    const controller = new AbortController(); let saved = 0;
    await assert.rejects(prepareEpicReview(p, [], "orders", [], { signal: controller.signal, readRevision: () => p, onProgress() {},
      saveContext: (input, key, value) => store.saveEpicPlanningContext(p.id, p.revision, input, key, value),
      saveReceipt: (input, key, value) => { store.saveEpicPlanningReceipt(p.id, p.revision, input, key, value); saved++; controller.abort(); },
    }), (error: unknown) => error instanceof Error && error.name === "AbortError");
    assert.equal(saved, 1);
    const input = epicPlanningInputKey(p, [], "orders", []);
    const receipts = store.epicPlanningReceipts(p.id, input);
    assert.equal(receipts.size, 1); assert.equal([...receipts.values()][0]!.tasks.length, 1, "Only a completed leaf, not its unfinished root, was saved");
    assert.ok(store.epicPlanningContexts(p.id, epicPlanningContextInputKey(p)).size > 0);
    store.close(); store = new ProjectStore(path);
    const progress: PlanningProgress[] = [];
    const resumed = await prepareEpicReview(p, [], "orders", [], { signal: new AbortController().signal, readRevision: () => p,
      loadReceipts: (key) => store.epicPlanningReceipts(p.id, key), loadContexts: (key) => store.epicPlanningContexts(p.id, key),
      saveReceipt: (input, key, value) => store.saveEpicPlanningReceipt(p.id, p.revision, input, key, value),
      saveContext: (input, key, value) => store.saveEpicPlanningContext(p.id, p.revision, input, key, value),
      onProgress: (value) => progress.push(value) });
    assert.deepEqual(resumed.report, cold.report); assert.deepEqual(resumed.planningDecisions, cold.planningDecisions);
    assert.equal(resumed.task, undefined);
    const last = progress.at(-1)!;
    assert.ok(last.reusedGroups! >= 1); assert.ok(last.reusedContexts! > 0);
    assert.ok(last.contextPreparations < coldPreparations);
    assert.deepEqual(last.examinedStates, { reviewed: 0, waiting: 0, blocked: 6, pending: 0 });
    assert.ok(last.activityMs!.staging > 0); assert.ok(last.activityMs!.splitting > 0);
    assert.ok(Object.values(last.activityMs!).every((value) => Number.isFinite(value) && value >= 0));
    assert.deepEqual(store.get(p.id), before); assert.equal(store.jobs(p.id).length, 1);
    assert.equal(store.epicPlanningContexts(p.id, epicPlanningContextInputKey({ ...p, summary: "changed" })).size, 0);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("context memo preserves wire bytes, restores the live review identity alias, and replays exact overflow evidence", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store), review = structuredClone(planEpicReview(p, [], "orders").task!.review);
    const contexts = new Map<string, EpicContextCheckpoint>();
    const cold = epicReviewContext(p, review, [], false, undefined, undefined, undefined, undefined, { contexts });
    const wire = JSON.stringify(cold.data), key = [...contexts.keys()][0]!;
    (cold.data as Record<string, unknown>).fixtureMutation = "Must not leak into the checkpoint";
    const warm = epicReviewContext(p, review, [], false, undefined, undefined, () => assert.fail("Cached context must not rebuild"), undefined, { contexts });
    assert.equal(JSON.stringify(warm.data), wire); assert.equal(warm.manifest.epicReview, review);
    assert.equal(contexts.get(key)!.outcome, "context");
    const tooBig = seed(store, 1, 10, true), failed = new Map<string, EpicContextCheckpoint>();
    const blockedReview: EpicReview = { ...planEpicReview(tooBig, [], "orders").tasks[0]!.review, contextPolicy: "current-spec-v1" };
    delete blockedReview.recordGrouping; delete blockedReview.guardrailBatches;
    let first: ContextBudgetError | undefined;
    try { epicReviewContext(tooBig, blockedReview, [], false, undefined, undefined, undefined, undefined, { contexts: failed }); }
    catch (error) { assert.ok(error instanceof ContextBudgetError); first = error; }
    assert.ok(first);
    assert.throws(() => epicReviewContext(tooBig, blockedReview, [], false, undefined, undefined,
      () => assert.fail("Cached overflow must not rebuild"), undefined, { contexts: failed }),
    (error: unknown) => error instanceof ContextBudgetError && error.message === first!.message
      && JSON.stringify(error.manifest) === JSON.stringify(first!.manifest));
  } finally { store.close(); }
});

test("schema-4 upgrade preserves existing root receipts; bounded intermediate cache rejects future formats and stale writes", () => {
  const parent = resolve(".reqwizit-state/tests"); mkdirSync(parent, { recursive: true });
  const directory = mkdtempSync(join(parent, "planning-context-upgrade-")), path = join(directory, "state.sqlite");
  try {
    const store = new ProjectStore(path), p = seed(store), input = epicPlanningInputKey(p, [], "orders", []);
    const group = "a".repeat(64), receipt: EpicPlanningCheckpoint = { format: 1, tasks: [], decisions: { newPackage: 0, noCompatibleSavedPackage: 0, compatibleSavedPackage: 0 } };
    store.saveEpicPlanningReceipt(p.id, p.revision, input, group, receipt); store.close();
    let db = new Database(path);
    db.exec("DROP TABLE definition_combination_reviews;");
    db.exec("DROP TABLE definition_joint_reviews; DROP TABLE definition_publications; DROP TABLE definition_request_witnesses; DROP TABLE project_migration_backups; DROP TABLE workflow_runs; DROP TABLE processing_policy; DROP TABLE epic_planning_contexts; DROP TABLE maintenance_state; DROP TABLE workflow_state; DROP TABLE workflow_readiness_receipts; DELETE FROM migration_history WHERE version >= 5; PRAGMA user_version = 4;");
    const originals = db.prepare("SELECT * FROM epic_planning_receipts").all();
    db.prepare("INSERT INTO execution_state VALUES (?, 0, ?)").run(p.id, JSON.stringify({ schemaVersion: 999, version: 0, assessments: {}, delivered: {}, history: [] }));
    db.close(); assert.throws(() => new ProjectStore(path), /Unsupported (?:future )?execution/);
    db = new Database(path);
    assert.equal(db.pragma("user_version", { simple: true }), 4);
    assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name = 'epic_planning_contexts'").get(), undefined);
    assert.deepEqual(db.prepare("SELECT * FROM epic_planning_receipts").all(), originals);
    db.prepare("DELETE FROM execution_state WHERE project_id = ?").run(p.id); db.close();
    const upgraded = new ProjectStore(path);
    try {
      assert.deepEqual(upgraded.epicPlanningReceipts(p.id, input).get(group), receipt);
      const context = planEpicReview(p, [], "orders").task!.context!;
      const value: EpicContextCheckpoint = { format: 1, outcome: "context", context };
      for (let at = 0; at < 130; at++) upgraded.saveEpicPlanningContext(p.id, p.revision, input, at.toString(16).padStart(64, "0"), value);
      const kept = upgraded.epicPlanningContexts(p.id, input);
      assert.equal(kept.size, 128); assert.equal(kept.has("0".repeat(64)), false);
      assert.equal(JSON.stringify(kept.values().next().value!.outcome === "context" &&
        (kept.values().next().value as Extract<EpicContextCheckpoint, { outcome: "context" }>).context.data), JSON.stringify(context.data));
      upgraded.saveEpicPlanningContext(p.id, p.revision, input, group, { format: 1, outcome: "context",
        context: { ...context, data: { fixture: "x".repeat(16 * 1024 * 1024) } } });
      assert.equal(upgraded.epicPlanningContexts(p.id, input).has(group), false, "Oversized cache entries are not persisted");
      const newer = upgraded.note(p.id, p.revision, "This newer input wins", "orders");
      assert.throws(() => upgraded.saveEpicPlanningContext(p.id, p.revision, "b".repeat(64), group, value), /changed|stale/i);
      assert.equal(upgraded.epicPlanningContexts(p.id, input).size, 128); assert.equal(upgraded.get(p.id).revision, newer.revision);
    } finally { upgraded.close(); }
    db = new Database(path);
    db.prepare("UPDATE epic_planning_contexts SET format = 2, payload = ? WHERE context_key = ?").run('{"format":2}', "2".padStart(64, "0")); db.close();
    const future = new ProjectStore(path);
    try {
      assert.throws(() => future.epicPlanningContexts(p.id, input), /Unsupported intermediate/);
      assert.throws(() => future.saveEpicPlanningContext(p.id, future.get(p.id).revision, "b".repeat(64), group,
        { format: 1, outcome: "budget", message: "fixture", manifest: planEpicReview(p, [], "orders").task!.context!.manifest }), /Unsupported intermediate/);
      assert.deepEqual(future.epicPlanningReceipts(p.id, input).get(group), receipt);
    } finally { future.close(); }
    db = new Database(path);
    assert.equal(db.pragma("user_version", { simple: true }), databaseSchemaVersion);
    assert.deepEqual(db.prepare("SELECT * FROM epic_planning_receipts").all(), originals); db.close();
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test("preparation reports waiting packages and numeric phase costs without exposing evidence in diagnostics", async () => {
  const store = new ProjectStore(":memory:");
  try {
    let p = seed(store, 12);
    const question = store.beginJob(p.id, p.revision).job; store.claimJob(question.id, Date.now() + 60000);
    store.finishJob(question.id, { ...empty(), questions: [{ epicID: "project", text: "Private unresolved shared decision?", whyItMatters: "Private explanation",
      evidenceIDs: [p.sources[0]!.id],
      options: [{ label: "First", consequence: "Private first consequence" }, { label: "Second", consequence: "Private second consequence" }] }] });
    p = store.get(p.id);
    const messages: string[] = [];
    const job = await new DiscoveryService(store, { async analyze() { assert.fail("Waiting packages must not start inference"); } }).analyze(p.id, p.revision,
      { gapMode: "epic", focusEpicID: "orders", onProgress: (message) => messages.push(message) });
    assert.equal(job.status, "completed", job.diagnostic);
    assert.ok(messages.some((message) => message.includes("2 waiting")));
    const progress = job.discoveryMetrics!.planningProgress!;
    assert.deepEqual(progress.examinedStates, { reviewed: 0, waiting: 2, blocked: 0, pending: 0 });
    assert.ok(progress.activityMs!.savedPolicy > 0); assert.ok(progress.activityMs!.newPackage > 0);
    assert.deepEqual(job.discoveryMetrics!.requests, []);
    const exported = JSON.stringify(store.discoveryDiagnostics(p.id, [job.id]));
    for (const forbidden of [p.id, p.name, ...p.requirements.map((r) => r.id), p.questions[0]!.id,
      p.questions[0]!.text, "Private explanation", "Private first consequence"]) assert.equal(exported.includes(forbidden), false);
    assert.ok(exported.includes("examinedStates")); assert.ok(exported.includes("activityMs"));
  } finally { store.close(); }
});

// Frozen pre-optimization stage order/partition reference. It intentionally has
// no index or closure-render cache and computes the full catalog before target.
function referenceStages(project: ReturnType<typeof seed>, base: EpicReview, prepare?: () => void) {
  const plain = { ...base, contextPolicy: "headroom-v1" as const }; delete plain.guardrailBatches;
  let manifest;
  try { manifest = epicReviewContext(project, plain, [], false, undefined, undefined, prepare).manifest; }
  catch (error) { if (!(error instanceof ContextBudgetError)) throw error; manifest = error.manifest; }
  const files = new Set(project.sources.filter((s) => s.kind === "workspace").map((s) => s.id));
  const roots = manifest.includedIDs.filter((id) => !files.has(id) && !base.recordIDs.includes(id)).sort();
  const review: EpicReview = { ...base, contextPolicy: "staged-guardrails-v1", guardrailBatches: [] };
  const contexts: ReturnType<typeof epicReviewContext>[] = [];
  const target = epicReviewContext(project, review, [], true, [], undefined, prepare);
  if (target.manifest.characters > 54000) throw new ContextBudgetError({ ...target.manifest, budget: 54000 });
  const split = (ids: string[]) => {
    let context, overflow;
    try { context = epicReviewContext(project, review, [], true, ids, undefined, prepare); }
    catch (error) { if (!(error instanceof ContextBudgetError)) throw error; overflow = error; }
    if ((!context || context.manifest.characters > 54000) && ids.length > 1) {
      const middle = Math.ceil(ids.length / 2); split(ids.slice(0, middle)); split(ids.slice(middle)); return;
    }
    if (!context || context.manifest.characters > 54000) throw overflow ?? new ContextBudgetError({ ...context!.manifest, budget: 54000 });
    if (contexts.length >= 16) throw new Error("Staged review needs more than sixteen exact decision batches; narrow the project/dependency scope. No evidence was dropped.");
    review.guardrailBatches!.push(ids); contexts.push(context);
  };
  split(roots); return { review: epicReviewSchema.parse(review), contexts };
}

test("target-only staging preflight skips full catalog work with the same irreducible blocker", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 1, 10);
    const base: EpicReview = { format: 1, packageID: "fixture", inputKey: "a".repeat(64), kind: "workflow", epicID: "orders", epicIDs: ["orders"], recordIDs: [p.requirements[0]!.id] };
    let oldCount = 0, newCount = 0, oldError: ContextBudgetError | undefined;
    try { referenceStages(p, base, () => oldCount++); } catch (error) { assert.ok(error instanceof ContextBudgetError); oldError = error; }
    assert.ok(oldError);
    assert.throws(() => stagedEpicReview(p, base, () => newCount++, contextPreparationIndex(p)),
      (error: unknown) => error instanceof ContextBudgetError && error.message === oldError!.message
        && JSON.stringify(error.manifest) === JSON.stringify(oldError!.manifest));
    assert.ok(newCount < oldCount, `${newCount} optimized preparations versus ${oldCount} reference preparations`);
  } finally { store.close(); }
});

test("equivalent staged seed closures render once while preserving exact seed failure and successful batch identities", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 1);
    const base: EpicReview = { format: 1, packageID: "fixture", inputKey: "a".repeat(64), kind: "workflow", epicID: "orders", epicIDs: ["orders"], recordIDs: [p.requirements[0]!.id] };
    for (let at = 0; at < 8; at++) {
      p.sources.push({ id: `decision-${at}`, kind: "note", epicID: "project", requirementID: `guard-${(at + 1) % 8}`,
        text: Array.from({ length: 150 }, (_, n) => createHash("sha256").update(`Guardrail ${at}-${n}`).digest("hex")).join("") });
      p.requirements.push({ id: `guard-${at}`, epicID: "project", statement: `Guardrail ${at}`, rationale: "Generated", status: "accepted",
        sourceIDs: [`decision-${at}`], acceptance: ["Preserve the exact decision"] });
    }
    let misses = 0, hits = 0;
    const preparation = contextPreparationIndex(p, undefined, (reused) => { if (reused) hits++; else misses++; });
    let expected: ContextBudgetError | undefined;
    try { referenceStages(p, base); } catch (error) { assert.ok(error instanceof ContextBudgetError); expected = error; }
    assert.ok(expected);
    assert.throws(() => stagedEpicReview(p, base, undefined, preparation), (error: unknown) => error instanceof ContextBudgetError
      && error.message === expected!.message && JSON.stringify(error.manifest) === JSON.stringify(expected!.manifest));
    assert.equal(misses, 2, "Only the target and one full linked closure need rendering");
    assert.ok(hits >= 3, `Repeated bisection reused ${hits} exact closures`);
    let progress: PlanningProgress | undefined;
    const eligible = await prepareEpicReview(p, [], "orders", [], { signal: new AbortController().signal, readRevision: () => p,
      onProgress: (value) => { progress = value; } });
    assert.equal(progress!.blockerSummary!.stagedSeed, 0);
    assert.equal(eligible.task!.review.contextPolicy, "staged-headroom-v2");
    assert.ok(progress!.reusedClosures! >= 3);
    // Remove the cross-links: staging now fits in multiple distinct exact batches.
    for (const source of p.sources) delete source.requirementID;
    for (const requirement of p.requirements.slice(1)) requirement.sourceIDs = [p.sources[0]!.id];
    const old = referenceStages(p, base), optimized = stagedEpicReview(p, base, undefined, contextPreparationIndex(p));
    assert.ok(old.contexts.length > 1);
    assert.deepEqual(optimized.review, old.review);
    assert.deepEqual(optimized.contexts, old.contexts);
    assert.equal(epicBatchKey(optimized.contexts), epicBatchKey(old.contexts));
  } finally { store.close(); }
});

test("blocker summaries remain available after interruption, distinguish size causes, and keep legacy causes unknown", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 6, 10, true), controller = new AbortController();
    const progress: PlanningProgress[] = [], receipts = new Map<string, EpicPlanningCheckpoint>();
    await assert.rejects(prepareEpicReview(p, [], "orders", [], { signal: controller.signal, readRevision: () => p,
      onProgress: (value) => progress.push(value),
      saveReceipt: (_input, key, value) => { receipts.set(key, value); controller.abort(); },
    }), (error: unknown) => error instanceof Error && error.name === "AbortError");
    const blocked = progress.at(-1)!.blockerSummary!;
    assert.equal(blocked.stagedTarget, 1); assert.equal(blocked.unknown, 0);
    assert.ok(blocked.largestCharacters! > blocked.smallestBudget!);
    // Additive metadata must not invalidate older completed CPU receipts.
    for (const value of receipts.values()) for (const task of value.tasks) delete task.blocker;
    const summaries: NonNullable<PlanningProgress["blockerSummary"]>[] = [];
    planEpicReview(p, [], "orders", [], undefined, { firstPending: true, resolved: receipts,
      onPackage: (_count, _states, summary) => summaries.push(summary) });
    assert.equal(summaries.at(-1)!.unknown, 1); assert.equal(summaries.at(-1)!.stagedTarget, 5);
    const raw = JSON.stringify(progress);
    for (const privateValue of [p.id, p.name, p.sources[0]!.id, p.requirements[0]!.statement]) assert.equal(raw.includes(privateValue), false);
    assert.ok(raw.includes("blockerSummary"));
    const stop = new AbortController();
    const job = await new DiscoveryService(store, { async analyze() { assert.fail("Blocked preparation cannot request a model"); } }).analyze(p.id, p.revision,
      { gapMode: "epic", focusEpicID: "orders", signal: stop.signal,
        onProgress: (message) => { if (message.includes("Examined blockers: 1 target-size")) stop.abort(); } });
    assert.equal(job.status, "cancelled"); assert.deepEqual(job.discoveryMetrics!.requests, []);
    const diagnostic = store.discoveryDiagnostics(p.id, [job.id]);
    assert.equal(diagnostic.runs[0]!.measurements!.planningProgress!.blockerSummary!.stagedTarget, 1);
    assert.equal(JSON.stringify(diagnostic).includes(p.requirements[0]!.statement), false);
  } finally { store.close(); }
});

test("v2 measures the complete maximum-draft stage envelope, permits explicit reduced headroom, and rejects one character above 96k", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 1, 8), plan = planEpicReview(p, [], "orders"), task = plan.task!;
    assert.equal(task.review.contextPolicy, "staged-headroom-v2");
    const base = structuredClone(task.batches![0]!);
    assert.ok(base.manifest.characters > 54000);
    assert.ok(reservedStageCharacters(base) <= 96000);
    const work = { format: 1 as const, planKey: epicBatchKey(task.batches!), batches: task.batches!.length,
      phase: "discover" as const, nextBatch: 0, candidates: emptyEpicDraft(), receipts: [] };
    assert.throws(() => validateEpicStages(p, task.review, work, task.batches!), /saved protocol/);
    assert.throws(() => validateEpicStages(p, task.review, { ...work, contextPolicy: "staged-guardrails-v1" }, task.batches!), /saved protocol/);
    assert.deepEqual(validateEpicStages(p, task.review, { ...work, contextPolicy: "staged-headroom-v2" }, task.batches!), emptyEpicDraft());
    const draft = emptyEpicDraft();
    draft.summary += "x".repeat(stagedDraftLimit - JSON.stringify(draft).length);
    assert.equal(JSON.stringify(draft).length, 12000);
    const data = base.data as Record<string, unknown>; data.padding = "";
    data.padding = "x".repeat(96000 - reservedStageCharacters(base));
    base.manifest.characters = JSON.stringify(base.data).length;
    assert.equal(reservedStageCharacters(base), 96000);
    for (const phase of ["discover", "validate", "complete"] as const) {
      const context = epicStageContext(base, { phase, nextBatch: 16, batches: 16, candidates: draft });
      assert.ok(context.manifest.characters <= 96000);
      assert.equal(context.manifest.characters, JSON.stringify(context.data).length);
      assert.equal(context.manifest.budget, 96000);
      assert.equal(context.manifest.epicContextBudget!.aboveTarget, true);
      assert.equal(context.manifest.epicContextBudget!.headroom, 96000 - context.manifest.characters);
    }
    assert.equal(epicStageContext(base, { phase: "validate", nextBatch: 16, batches: 16, candidates: draft }).manifest.characters, 96000);
    data.padding += "x";
    assert.throws(() => epicStageContext(base, { phase: "validate", nextBatch: 16, batches: 16, candidates: draft }),
      (error: unknown) => error instanceof ContextBudgetError && error.manifest.characters === 96001 && error.manifest.budget === 96000);
    const legacy = structuredClone(task.batches![0]!); legacy.manifest.epicReview!.contextPolicy = "staged-guardrails-v1";
    assert.throws(() => epicStageContext(legacy, { phase: "validate", nextBatch: 0, batches: 1, candidates: draft }),
      (error: unknown) => error instanceof ContextBudgetError && error.manifest.budget === 72000);
  } finally { store.close(); }
});

for (const linkedNotes of [8, 10]) test(`${linkedNotes === 8 ? "v2" : "v5"} resumes stages after SQLite reopen without replaying completed calls or resetting a spent validation attempt`, async () => {
  const parent = resolve(".reqwizit-state/tests"); mkdirSync(parent, { recursive: true });
  const directory = mkdtempSync(join(parent, "staged-v2-reopen-")), path = join(directory, "state.sqlite");
  let store = new ProjectStore(path);
  try {
    const p = seed(store, 1, linkedNotes), before = structuredClone(p); let calls = 0;
    if (linkedNotes === 10) retainBinaryLayout(store, p);
    const policy = linkedNotes === 8 ? "staged-headroom-v2" : "staged-dense-records-v5";
    const task = planEpicReview(p, [], "orders").task!, batches = task.batches!.length;
    const paused = await new DiscoveryService(store, { async analyze(_project, { context }) {
      calls++;
      assert.equal(context.manifest.epicReview!.contextPolicy, policy);
      assert.ok(context.manifest.characters <= 96000);
      if (linkedNotes === 8) {
        assert.ok(context.manifest.characters > 72000);
        assert.equal(context.manifest.epicContextBudget!.aboveTarget, true);
        for (const source of p.sources) assert.ok(context.manifest.includedIDs.includes(source.id), "Every exact human source remains loaded");
      }
      if (calls === batches + 1) throw new Error("Fixture validation interrupted");
      return { ...empty(), questions: calls === 1 ? [{ text: "Retain a recoverable receipt?", whyItMatters: "Recovery", evidenceIDs: [context.manifest.includedIDs[0]!],
        options: [{ label: "Keep", consequence: "Retain" }, { label: "Discard", consequence: "Remove" }] }] : [] };
    } }).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(paused.status, "failed"); assert.equal(calls, batches + 1);
    assert.equal(paused.retrievalWork!.epicStages!.receipts.length, batches);
    assert.equal(paused.retrievalWork!.epicStages!.phase, "validate"); assert.equal(paused.retrievalWork!.attempts, 1);
    const projection = continuationState(p, [paused], [], (revision) => store.get(p.id, revision));
    const files = renderWorkspace(p, emptyExecution(), projection);
    const portable = decodePortable(files, p.model);
    if (linkedNotes === 10) {
      assert.equal(JSON.parse(files["state.json"]!).formatVersion, 49);
      assert.throws(() => decodePortable({ ...files, "state.json": JSON.stringify({ ...JSON.parse(files["state.json"]!), formatVersion: 17 }) }, p.model), /format 49/);
    }
    assert.deepEqual(portable.continuation.jobs[0]!.retrievalWork!.epicStages, paused.retrievalWork!.epicStages);
    assert.deepEqual(portable.continuation.jobs[0]!.context!.epicReview, paused.context!.epicReview);
    store.close(); store = new ProjectStore(path);
    assert.deepEqual(store.getJob(paused.id), paused);
    let resumedCalls = 0;
    const finished = await new DiscoveryService(store, { async analyze(_project, { context }) {
      resumedCalls++;
      assert.equal((context.data as { stagedGuardrailReview: { phase: string } }).stagedGuardrailReview.phase, "validate");
      assert.ok(context.manifest.characters <= 96000);
      return { guardrailVerdict: { keepQuestions: resumedCalls === batches ? [] : [0], keepRequirements: [] } };
    } }).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(finished.status, "completed", finished.diagnostic); assert.equal(resumedCalls, batches);
    assert.equal(finished.discoveryMetrics!.epicProposals!.draftedQuestions, 1, "Saved original drafting is included after resume");
    assert.equal(finished.discoveryMetrics!.epicProposals!.removedQuestions, 1, "The final removal is measured without replaying paid calls");
    if (linkedNotes === 10) assert.equal(finished.discoveryMetrics!.planningProgress!.contextPreparations, 0,
      "Changed job receipts must not invalidate exact-snapshot packing across SQLite reopen");
    assert.equal(finished.retrievalWork!.epicStages!.receipts[batches]!.attempts, 2);
    assert.deepEqual(finished.retrievalWork!.epicStages!.receipts.slice(0, batches), paused.retrievalWork!.epicStages!.receipts);
    assert.deepEqual(store.getJob(paused.id), paused);
    assert.deepEqual(store.get(p.id).sources, before.sources); assert.deepEqual(store.get(p.id).requirements, before.requirements);
    assert.equal(store.discoveryDiagnostics(p.id, [finished.id]).runs[0]!.policy, policy);
    store.close(); store = new ProjectStore(path);
    const current = store.get(p.id);
    const reused = await new DiscoveryService(store, { async analyze() { assert.fail("Completed v2 review must not replay"); } })
      .analyze(p.id, current.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(reused.status, "completed", reused.diagnostic); assert.deepEqual(reused.discoveryMetrics!.requests, []);
    assert.deepEqual(store.getJob(paused.id), paused);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("exact staged bundles reuse packing only and dense batches preserve the legacy evidence union", () => {
  const root = resolve(".reqwizit-state/tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "staged-bundle-reopen-")), path = join(directory, "state.sqlite");
  let store = new ProjectStore(path);
  try {
    const p = seed(store, 1, 30), contexts = new Map<string, EpicContextCheckpoint>();
    let cold = 0, warm = 0;
    const first = planEpicReview(p, [], "orders", [], undefined, { contexts, onPrepare: () => cold++ }).task!;
    const again = planEpicReview(p, [], "orders", [], undefined, { contexts, onPrepare: () => warm++ }).task!;
    assert.equal(first.review.contextPolicy, "staged-dense-records-v5");
    assert.ok(cold > warm); assert.deepEqual(again, first);
    assert.ok([...contexts.values()].some(v => v.outcome === "staged"));
    const legacyReview: EpicReview = { ...first.review, contextPolicy: "staged-records-v4" }; delete legacyReview.recordGrouping;
    const legacy = stagedEpicReview(p, legacyReview);
    assert.deepEqual(new Set(first.batches!.flatMap(c => c.manifest.includedIDs)), new Set(legacy.contexts.flatMap(c => c.manifest.includedIDs)));
    assert.ok(first.batches!.length < legacy.contexts.length);
    for (const c of first.batches!) assert.ok(reservedStageCharacters(c) <= 96000);
    const stable = structuredClone(first);
    (again.batches![0]!.data as Record<string, unknown>).name = "Mutated caller";
    assert.deepEqual(planEpicReview(p, [], "orders", [], undefined, { contexts }).task!, stable);
    const changed = structuredClone(p); changed.sources[0]!.text += " A genuinely new human constraint.";
    assert.deepEqual(planEpicReview(changed, [], "orders", [], undefined, { contexts }).task!, planEpicReview(changed, [], "orders").task!);
    const revision = { ...p, revision: p.revision + 1 };
    assert.deepEqual(planEpicReview(revision, [], "orders", [], undefined, { contexts }).task!, planEpicReview(revision, [], "orders").task!);
    const inputKey = epicPlanningInputKey(p, [], "orders", []);
    for (const [key, value] of contexts) store.saveEpicPlanningContext(p.id, p.revision, inputKey, key, value);
    for (let i = 0; i < 2; i++) {
      store.close(); store = new ProjectStore(path);
      let preparations = 0;
      const reopened = planEpicReview(p, [], "orders", [], undefined, { contexts: store.epicPlanningContexts(p.id, inputKey), onPrepare: () => preparations++ });
      assert.deepEqual(reopened.task!, stable); assert.equal(preparations, 0);
      assert.deepEqual(store.get(p.id), p);
    }
    console.log(JSON.stringify({ fixtureOnly: true, denseBatches: first.batches!.length, legacyBatches: legacy.contexts.length, coldPreparations: cold, warmPreparations: warm }));
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("saved v4 schedules and charged attempts take precedence over new dense packing", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 1, 30), r = p.requirements[0]!, epicIDs = ["orders"], recordIDs = [r.id];
    const digest = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
    const semantic = digest({ version: "epic-workflow-v1", kind: "workflow", epicIDs,
      evidence: [[r.id, gapEvidence(p)({ ...r, epicID: "orders" }).inputKey]],
      epics: p.epics.filter(e => epicIDs.includes(e.id)).map(e => ({ id: e.id, purpose: e.purpose, dependencies: e.dependencies })), research: [] });
    const legacy = stagedEpicReview(p, { format: 1, epicID: "orders", epicIDs, kind: "workflow", recordIDs,
      packageID: digest({ kind: "workflow", epicIDs, recordIDs }), inputKey: semantic, contextPolicy: "staged-records-v4" });
    const planKey = epicBatchKey(legacy.contexts);
    legacy.review.inputKey = digest({ semantic, exact: planKey, contextPolicy: "staged-records-v4" });
    for (const c of legacy.contexts) c.manifest.epicReview = legacy.review;
    const job = store.beginJob(p.id, p.revision).job; store.claimJob(job.id, Date.now() + 60000);
    store.checkpointRetrieval(job.id, { format: 1, research: false, stages: [], attempts: 2,
      epicStages: { format: 1, planKey, batches: legacy.contexts.length, phase: "discover", nextBatch: 0, candidates: emptyEpicDraft(), receipts: [], contextPolicy: "staged-records-v4" } }, legacy.contexts[0]!.manifest);
    store.failJob(job.id, "failed", "Fixture interrupted legacy work");
    const original = store.getJob(job.id), planned = planEpicReview(p, store.epicReviewHistory(p.id), "orders").task!;
    assert.deepEqual(planned.review, legacy.review); assert.equal(planned.prior!.retrievalWork!.attempts, 2);
    let calls = 0;
    const resumed = await new DiscoveryService(store, { async analyze(_p, { context }) {
      calls++; assert.equal(context.manifest.epicReview!.contextPolicy, "staged-records-v4"); return empty();
    } }, { stagedLimits: { requests: 1, durationMs: 60000 } }).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(resumed.status, "interrupted", resumed.diagnostic); assert.equal(calls, 1);
    assert.equal(resumed.retrievalWork!.epicStages!.receipts[0]!.attempts, 3);
    assert.equal(resumed.retrievalWork!.epicStages!.planKey, planKey);
    assert.deepEqual(store.getJob(job.id), original);
  } finally { store.close(); }
});

test("record-staged questions publish only after every exact check; unsafe comparison blocks without publishing", async () => {
  for (const unsafe of [false, true]) {
    const store = new ProjectStore(":memory:");
    try {
      const p = seed(store, 1, 10), before = structuredClone(p);
      const task = planEpicReview(p, [], "orders").task!, count = task.batches!.length;
      assert.equal(task.review.contextPolicy, "staged-dense-records-v5");
      let discoveries = 0, checks = 0;
      const job = await new DiscoveryService(store, { async analyze(_snapshot, { context }) {
        assert.equal(store.get(p.id).questions.length, 0, "Drafts must remain unpublished during all model requests");
        const phase = (context.data as { stagedGuardrailReview: { phase: string } }).stagedGuardrailReview.phase;
        if (phase === "discover") {
          discoveries++;
          return discoveries === 1 ? { ...empty(), questions: [{ text: "What should happen when an order expires?", whyItMatters: "Expiry outcome is undecided",
            epicID: "orders", evidenceIDs: [p.requirements[0]!.id], options: [{ label: "Cancel the order", consequence: "Remove pending work" }, { label: "Keep it pending", consequence: "Wait for a later decision" }] }] } : empty();
        }
        checks++;
        if (unsafe) return { reviewBlocked: { reason: "This comparison requires an unavailable simultaneous record scope" } };
        return { guardrailVerdict: { keepQuestions: [0], keepRequirements: [] } };
      } }).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
      assert.equal(job.status, "completed", job.diagnostic);
      assert.equal(discoveries, count);
      assert.equal(checks, unsafe ? 1 : count);
      assert.equal(store.get(p.id).questions.length, unsafe ? 0 : 1);
      assert.deepEqual(store.get(p.id).sources, before.sources);
      assert.deepEqual(store.get(p.id).requirements, before.requirements);
      if (!unsafe) assert.equal(job.retrievalWork!.epicStages!.receipts.length, count * 2);
    } finally { store.close(); }
  }
});

test("old CPU size blockers are reconsidered without resetting data, and recoverable linked chains use record batches", async () => {
  const store = new ProjectStore(":memory:");
  try {
    for (const linkedNotes of [8, 10]) {
      const p = seed(store, 1, linkedNotes), before = structuredClone(p), records = [p.requirements[0]!.id];
      const group = createHash("sha256").update(JSON.stringify(["orders", ["orders"], "workflow", records])).digest("hex");
      const input = epicPlanningInputKey(p, [], "orders", []);
      const legacy: EpicPlanningCheckpoint = { format: 1, tasks: [{ review: { format: 1, kind: "workflow", epicID: "orders", epicIDs: ["orders"],
        recordIDs: records, packageID: "old-local-size-proof", inputKey: "a".repeat(64) }, state: "blocked", reason: "Saved old size proof" }],
        decisions: { newPackage: 1, compatibleSavedPackage: 0, noCompatibleSavedPackage: 0 } };
      store.saveEpicPlanningReceipt(p.id, p.revision, input, group, legacy);
      const options = { signal: new AbortController().signal, readRevision: () => p, onProgress() {},
        loadReceipts: (key: string) => store.epicPlanningReceipts(p.id, key),
        saveReceipt: (key: string, root: string, value: EpicPlanningCheckpoint) => store.saveEpicPlanningReceipt(p.id, p.revision, key, root, value) };
      const first = await prepareEpicReview(p, [], "orders", [], options);
      if (linkedNotes === 8) {
        assert.equal(first.task!.review.contextPolicy, "staged-headroom-v2");
        assert.deepEqual(store.epicPlanningReceipts(p.id, input).get(group), legacy, "A pending package cannot become a resolved receipt");
      } else {
        assert.equal(first.report.blocked, 0);
        assert.equal(first.task!.review.contextPolicy, "staged-dense-records-v5");
        assert.deepEqual(store.epicPlanningReceipts(p.id, input).get(group), legacy, "Pending record batches cannot become a resolved receipt");
      }
      assert.deepEqual(store.get(p.id), before); assert.equal(store.jobs(p.id).length, 1);
    }
  } finally { store.close(); }
});

test("reconsidering an old unknown CPU blocker cannot grant attempts to an exhausted compatible model stage", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = seed(store, 1, 8); let calls = 0, last: Job | undefined;
    const service = new DiscoveryService(store, { async analyze() { calls++; throw new Error("Fixture exhausted stage"); } });
    for (let attempt = 0; attempt < 3; attempt++) last = await service.analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(calls, 3); assert.equal(last!.retrievalWork!.attempts, 3);
    const saved = structuredClone(last!);
    const group = createHash("sha256").update(JSON.stringify(["orders", ["orders"], "workflow", [p.requirements[0]!.id]])).digest("hex");
    const input = epicPlanningInputKey(p, store.epicReviewHistory(p.id), "orders", []);
    store.saveEpicPlanningReceipt(p.id, p.revision, input, group, { format: 1, tasks: [{ review: last!.context!.epicReview!, state: "blocked", reason: "Old unknown cause" }],
      decisions: { newPackage: 0, noCompatibleSavedPackage: 0, compatibleSavedPackage: 1 } });
    const blocked = await service.analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false });
    assert.equal(calls, 3); assert.deepEqual(blocked.discoveryMetrics!.requests, []);
    assert.equal(blocked.epicReviewReport!.blocked, 1); assert.deepEqual(store.getJob(saved.id), saved);
  } finally { store.close(); }
});

for (const outcome of ["cancelled", "stale", "malformed", "oversized"] as const) test(`v2 ${outcome} responses retain attempts without publishing unchecked evidence`, async () => {
  const store = new ProjectStore(":memory:"), controller = new AbortController();
  try {
    const p = seed(store, 1, 8), before = structuredClone(p);
    const job = await new DiscoveryService(store, { async analyze(_project, { context }) {
      assert.equal(context.manifest.epicReview!.contextPolicy, "staged-headroom-v2");
      assert.ok(context.manifest.characters > 72000 && context.manifest.characters <= 96000);
      if (outcome === "cancelled") controller.abort();
      if (outcome === "stale") store.note(p.id, p.revision, "Newer human decision wins", "orders");
      if (outcome === "malformed") return { summary: 42 };
      if (outcome === "oversized") return { ...empty(), summary: "x".repeat(13000) };
      return empty();
    } }).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "orders", research: false, signal: controller.signal });
    assert.equal(job.status, outcome === "cancelled" || outcome === "stale" ? outcome : "failed", job.diagnostic);
    assert.equal(job.retrievalWork!.attempts, outcome === "stale" ? 0 : 1);
    assert.equal(job.retrievalWork!.epicStages!.receipts.length, outcome === "stale" ? 1 : 0);
    assert.equal(job.retrievalWork!.epicStages!.contextPolicy, "staged-headroom-v2");
    assert.deepEqual(store.get(p.id).requirements, before.requirements);
    if (outcome !== "stale") assert.deepEqual(store.get(p.id).sources, before.sources);
    else assert.ok(store.get(p.id).sources.some((source) => source.text === "Newer human decision wins"));
  } finally { store.close(); }
});

test("CPU receipt eligibility upgrades are transactional, reopen safely, and refuse future policy markers before cache replacement", () => {
  const parent = resolve(".reqwizit-state/tests"); mkdirSync(parent, { recursive: true });
  const directory = mkdtempSync(join(parent, "planning-policy-upgrade-")), path = join(directory, "state.sqlite");
  let store = new ProjectStore(path);
  let db: Database.Database | undefined;
  try {
    const p = seed(store, 1), input = "a".repeat(64), group = "b".repeat(64);
    const old: EpicPlanningCheckpoint = { format: 1, tasks: [], decisions: { newPackage: 0, noCompatibleSavedPackage: 0, compatibleSavedPackage: 0 } };
    const upgraded: EpicPlanningCheckpoint = { ...old, planningPolicy: "staged-headroom-v2" };
    store.saveEpicPlanningReceipt(p.id, p.revision, input, group, old);
    db = new Database(path);
    db.exec("CREATE TRIGGER interrupted_receipt_upgrade BEFORE UPDATE ON epic_planning_receipts BEGIN SELECT RAISE(ABORT, 'Fixture interruption'); END;");
    assert.throws(() => store.saveEpicPlanningReceipt(p.id, p.revision, input, group, upgraded), /Fixture interruption/);
    assert.deepEqual(store.epicPlanningReceipts(p.id, input).get(group), old);
    db.exec("DROP TRIGGER interrupted_receipt_upgrade;");
    store.saveEpicPlanningReceipt(p.id, p.revision, input, group, upgraded);
    store.close(); store = new ProjectStore(path);
    assert.deepEqual(store.epicPlanningReceipts(p.id, input).get(group), upgraded);
    assert.deepEqual(store.get(p.id), p);
    const future = JSON.stringify({ ...old, planningPolicy: "staged-headroom-v3" });
    db.prepare("UPDATE epic_planning_receipts SET payload = ? WHERE project_id = ?").run(future, p.id);
    assert.throws(() => store.epicPlanningReceipts(p.id, "c".repeat(64)), /Unsupported local planning receipt policy/);
    assert.throws(() => store.saveEpicPlanningReceipt(p.id, p.revision, "c".repeat(64), group, upgraded), /Unsupported local planning receipt policy/);
    assert.equal((db.prepare("SELECT payload FROM epic_planning_receipts WHERE project_id = ?").get(p.id) as { payload: string }).payload, future);
    assert.deepEqual(store.get(p.id), p);
  } finally { db?.close(); store.close(); rmSync(directory, { recursive: true, force: true }); }
});
