import { createHash } from "node:crypto";
import { SnapshotReferences } from "./portable-snapshots.js";
import { decodeContinuationParts } from "./continuation-parts.js";
import { validateEpicStages } from "../core/epic-stages.js";
import { z } from "zod";
import { organizationCheckSchema, organizationCheckMarkerSchema, validateOrganizationJob } from "../core/organization-check.js";
import { analysisSchema, stagedDefinitionAnalysisSchema, scanAnalysisSchema, projectSchema, projectFields, modelSelection, researchEvidenceSchema, reviewFingerprint, type Project, type Job, type Submission, type ModelSelection } from "../core/model.js";
import { definitionChangeWorkSchema, definitionChangeMarkerSchema } from "../core/definition-change-schema.js";
import { definitionChangeGroupWorkSchema, definitionChangeGroupMarkerSchema } from "../core/definition-change-group.js";
import { changeGuardKey } from "../core/definition-change-guard.js";
import { emptyExecution, executionConfigSchema, assessmentOutputSchema, type ExecutionState } from "../core/execution.js";
import { executionSchemaVersion, canonicalJSON } from "../core/assessment-identity.js";
import { implementationPlanningSchema, implementationPlanningWorkSchema, planningTargetInputSchema, planningMaterialsWitnessSchema, planningTargetSourcesSchema } from "../core/implementation-planning.js";
import { retrievalWorkSchema } from "../core/gap-retrieval.js";
import { definitionWorkSchema } from "../core/definition-stages.js";
import { definitionTaskSchema } from "../core/definition-assessment.js";
import { readinessQuestionTaskSchema } from "../core/readiness-questions.js";
import { readinessWorkSchema } from "../core/readiness-stages.js";
import { submissionWorkSchema } from "../core/submission-stages.js";
import { savedResponseResolutionSchema } from "../core/submission-resolution.js";
import { answerGroupWorkSchema, answerGroupStageSchema, answerGroupClarifications } from "../core/answer-group.js";
import { refinementStageSchema, refinementWorkSchema } from "../core/refinement-stages.js";
import { definitionInputKey, definitionInputKeyIndex, definitionAssessmentEvidenceIDs } from "../core/definition-identity.js";
import { definitionBaselineKey } from "../core/definition-baseline.js";
import { definitionInterruptionSchema } from "../core/definition-interruption.js";
import { recoveryRevisionSchema, recoveryRevisionCurrent, definitionRevisionSchema, definitionRevisionCurrent } from "../core/implementation-revisions.js";
import { upgradeExecutionPayload } from "./migrations.js";
import { refinementCheckCurrentMatcher } from "../core/refinement-identity.js";
import type { DecisionEvidenceProject } from "../core/decision-availability.js";
import { isPortableRecords, portableRecords, type PortableSnapshotRecords } from "./portable-records.js";
import type { SnapshotCacheProfile } from "./portable-snapshots.js";

const json = (value: unknown) => JSON.stringify(value, null, 2) + "\n";
export const portableDigest = (value: unknown) => createHash("sha256").update(canonicalJSON(value)).digest("hex");
const withoutAccount = (model: ModelSelection): ModelSelection => ({ providerID: model.providerID, modelID: model.modelID });
const portableProject = (project: Project) => ({ ...project, model: withoutAccount(project.model) });
type Delta = Record<string, { value: string } | { prefix: number; suffix: number; items: string[] }>;
export type Continuation = { formatVersion: 1; jobs: Job[]; submissions: Submission[]; snapshots: Record<string, Delta>; objects: Record<string, unknown> };
export type ContinuationProfile = { selectionMs: number; snapshotReadMs: number; deltaMs: number;
  serializedRecords: number; digestComputations: number; digestHits: number; snapshotCache?: SnapshotCacheProfile;
  selectionKeys?: { computations: number; hits: number; entries: number; keyCharacters: number } };
function needsOriginalRevision(job: Job) {
  if (job.status !== "completed" || job.retrievalWork) return true;
  if (job.context?.refinementPair || job.context?.gapExploration?.check) return false;
  if (job.context?.refinementTarget?.contextKey?.startsWith("refinement-task-v2:")) return false;
  return true;
}

function portableJob(job: Job, linked: boolean, definitionKey: (epicID: string) => string, transfer = false): Job {
  // Omitted diagnostics can dwarf the portable receipt. Never deep-copy prompt
  // metrics/session/telemetry only to immediately discard them.
  const { sessionID: _session, telemetry: _telemetry, diagnostic: _diagnostic, discoveryMetrics: _metrics, ...retained } = job;
  const copy: Job = transfer ? retained : structuredClone(retained);
  copy.model = withoutAccount(copy.model);
  delete copy.sessionID; delete copy.telemetry; delete copy.diagnostic; delete copy.discoveryMetrics;
  copy.leaseUntil = null;
  if (["pending", "running"].includes(copy.status)) copy.status = "interrupted";
  if (copy.scan) copy.scan = { ...copy.scan, workspaceKey: "portable" };
  if (copy.scanWork) copy.scanWork = { ...copy.scanWork, bindingID: "portable" };
  if (copy.retrievalWork) copy.retrievalWork = { ...copy.retrievalWork,
    stages: copy.retrievalWork.stages.map(({ sessionID: _sessionID, ...stage }) => stage) };
  if (copy.status === "completed" && copy.context?.definitionAssessment && linked
    && copy.context.definitionAssessment.inputKey !== definitionKey(copy.context.definitionAssessment.epicID)) {
    copy.portableReceipt = 1;
    delete copy.definitionWork; delete copy.definitionBlock; delete copy.definitionInterruption;
    const c = copy.context;
    copy.context = { revision: c.revision, focusEpicID: c.focusEpicID, characters: c.characters, budget: c.budget,
      includedIDs: [], omittedIDs: [], definitionAssessment: c.definitionAssessment,
      selectionReason: "Portable original definition publication receipt; historical request bodies omitted." };
  }
  if (copy.status === "completed" && copy.context?.refinementOnly && !copy.refinementWork) {
    const c = copy.context;
    copy.portableReceipt = 1;
    copy.context = { revision: c.revision, focusEpicID: c.focusEpicID, characters: c.characters, budget: c.budget,
      includedIDs: [], omittedIDs: [], refinementOnly: true, refinementTarget: c.refinementTarget, refinementPair: c.refinementPair,
      selectionReason: "Portable completed-check receipt; runtime navigation history omitted." };
  }
  return copy;
}

/** Retain reusable outcomes and unfinished work, not the activity stream. Snapshots
 * are exact deltas against the current project, not every intermediate revision. */
export function continuationState(project: Project, jobs: Job[], submissions: Submission[], snapshot: (revision: number) => Project,
  portableSnapshot: (revision: number, references?: () => SnapshotReferences) => Project | PortableSnapshotRecords = snapshot,
  refinementSnapshot: (revision: number) => DecisionEvidenceProject = snapshot, profile?: ContinuationProfile,
   options: { transferJobs?: boolean; releaseHistory?: () => void; consumeJobs?: (jobs: Job[]) => boolean;
     consumeObjects?: (objects: Record<string, unknown>, shape: ReturnType<typeof portableStateShape>) => void } = {}): Continuation {
  const started = performance.now();
  const waiting = submissions.filter((s) => !["completed", "superseded"].includes(s.status) || s.overlapFollowup?.state === "pending" || !!s.resolutions?.length);
  const waitingIDs = new Set(waiting.map((s) => s.id));
  const linked = new Set(waiting.flatMap((s) => [s.jobID, s.overlapFollowup?.discoveryJobID, ...s.overlapFollowup?.pairs.map((p) => p.jobID) ?? []]).filter(Boolean));
  for (const item of waiting) for (const resolution of item.resolutions ?? []) linked.add(resolution.blockedJobID);
  const selected = new Map<string, Job>();
  const requirements = new Map(project.requirements.map((r) => [r.id, r]));
  const refinementCurrent = refinementCheckCurrentMatcher(project);
  const definitionKeys = definitionInputKeyIndex(project), currentDefinitionKey = definitionKeys.key;
  if (profile) profile.selectionKeys = definitionKeys.profile;
  const currentGuardKey = (areas: Parameters<typeof changeGuardKey>[1]) => changeGuardKey(project, areas, currentDefinitionKey);
  for (const job of jobs) {
    const work = job.definitionChangeWork, assessment = work && project.assessments.find(a => a.epicID === work.epicID);
    if (work?.groupOrigin && assessment && work.assessmentKey === definitionBaselineKey(assessment)
      && (!work.guard || work.guard.key === currentGuardKey(work.guard.areas))
      && job.context?.definitionChangeReview?.currentInputKey === currentDefinitionKey(assessment.epicID, definitionAssessmentEvidenceIDs(assessment))) linked.add(work.groupOrigin.jobID);
    const task = job.context?.readinessQuestions;
    if (task?.format === 2 && task.blockedJobID && task.inputKey === currentDefinitionKey(task.epicID)) linked.add(task.blockedJobID);
    if (task?.format === 3 && waitingIDs.has(task.submissionID)) { linked.add(task.blockedJobID); linked.add(job.id); }
    if (job.submissionWork?.reconciliation) {
      linked.add(job.submissionWork.reconciliation.sourceJobID); linked.add(job.submissionWork.reconciliation.clarificationJobID);
    }
    if (job.submissionWork?.transportRecovery) {
      linked.add(job.submissionWork.transportRecovery.jobID); linked.add(job.submissionWork.transportRecovery.failedJobID);
    }
    if (job.submissionWork?.supportRecovery) linked.add(job.submissionWork.supportRecovery.sourceJobID);
    if (job.submissionWork?.humanResolution) linked.add(job.submissionWork.humanResolution.sourceJobID);
    if (job.submissionWork?.draftRepair) {
      linked.add(job.submissionWork.draftRepair.sourceJobID);
      if (job.submissionWork.draftRepair.clarificationJobID) linked.add(job.submissionWork.draftRepair.clarificationJobID);
    }
    if (job.answerGroupWork?.sourceSupport?.recovery) linked.add(job.answerGroupWork.sourceSupport.recovery.sourceJobID);
    if (job.answerGroupWork?.pageRecovery) linked.add(job.answerGroupWork.pageRecovery.sourceJobID);
    if (job.answerGroupWork?.verificationRecovery) linked.add(job.answerGroupWork.verificationRecovery.sourceJobID);
    if (job.answerGroupWork?.ruleRepairPermission) linked.add(job.answerGroupWork.ruleRepairPermission.sourceJobID);
    if (job.answerGroupWork?.automation) linked.add(job.answerGroupWork.automation.sourceJobID);
    if (job.answerGroupWork?.responseRecovery) linked.add(job.answerGroupWork.responseRecovery.sourceJobID);
    for (const c of job.answerGroupWork ? answerGroupClarifications(job.answerGroupWork) : []) linked.add(c.sourceJobID);
  }
  // Only original publishers needed by current assessments and current baseline
  // work, not every obsolete definition job in the activity archive.
  const baselineRoots: string[] = [];
  const baselineJobs = new Map(jobs.map((job) => [job.id, job]));
  for (const assessment of project.assessments) {
    if (assessment.combinedReview || assessment.mixedReview || assessment.checks.length !== 9) continue;
    const publisher = [...jobs].reverse().find((job) => job.status === "completed" && job.expectedRevision === assessment.atRevision - 1
      && job.context?.definitionAssessment?.epicID === assessment.epicID);
    if (publisher) baselineRoots.push(publisher.id);
  }
  for (const job of jobs) if (job.definitionWork?.baseline && job.definitionWork.inputKey === currentDefinitionKey(job.definitionWork.epicID))
    baselineRoots.push(job.definitionWork.baseline.sourceJobID);
  // An answer can be exported before the next review starts. Preserve the same
  // bounded source candidates as local preparation, not only already-bound roots.
  const partialCounts = new Map<string, number>();
  for (const job of [...jobs].reverse()) {
    const work = job.definitionWork;
    if (!work?.receipts.length || !["failed", "cancelled", "interrupted", "stale"].includes(job.status)
      || job.expectedRevision >= project.revision
      || job.expectedRevision < (project.assessments.find((a) => a.epicID === work.epicID)?.atRevision ?? 0)) continue;
    const count = partialCounts.get(work.epicID) ?? 0;
    if (count >= 4) continue;
    partialCounts.set(work.epicID, count + 1); baselineRoots.push(job.id);
  }
  const visited = new Set<string>();
  for (let index = 0; index < baselineRoots.length; index++) {
    const id = baselineRoots[index]!; if (visited.has(id)) continue;
    visited.add(id); linked.add(id);
    // Unpublished checkpoint sources remain replayable, so keep their necessary
    // origin chain. Completed origins can use the compact publication receipt.
    const source = baselineJobs.get(id);
    if (source?.status !== "completed" && source?.definitionWork?.baseline) baselineRoots.push(source.definitionWork.baseline.sourceJobID);
  }
  const definitionIdentity = (job: Job) => job.definitionWork && JSON.stringify([job.definitionWork.policy, job.definitionWork.epicID, job.definitionWork.inputKey, job.definitionWork.planKey]);
  const completedDefinitions = new Set(jobs.filter((j) => j.status === "completed" && j.result && j.definitionWork).map(definitionIdentity));
  for (const job of jobs) {
    if (job.helpRequest || job.kind === "definition-joint-review" || job.context?.definitionJointReview || job.kind === "definition-scope-review" || job.context?.definitionScopeReview
      || job.kind === "definition-mixed-review" || job.context?.definitionMixedReview) continue;
    const context = job.context;
    if (job.definitionChangeGroupWork && !linked.has(job.id)) {
      const work = job.definitionChangeGroupWork;
      const compatible = (area: typeof work.areas[number]) => {
        const a = project.assessments.find(a => a.epicID === area.epicID);
        return !!a && area.assessmentKey === definitionBaselineKey(a) && area.currentInputKey === currentDefinitionKey(area.epicID, definitionAssessmentEvidenceIDs(a));
      };
      // A sibling can finish a deeper assessment before the deferred area starts.
      // Its replaced assessment must not orphan the still-eligible handoff parent.
      const handoff = job.status === "completed" && work.areas.some(a => compatible(a)
        && work.response?.areas.some(r => r.epicID === a.epicID && "defer" in r.response));
      if (work.guard.key !== currentGuardKey(work.guard.areas) || !handoff && !work.areas.every(compatible)) continue;
    }
    if (job.definitionChangeWork) {
      const assessment = project.assessments.find((a) => a.epicID === job.definitionChangeWork!.epicID);
      if (!assessment || job.definitionChangeWork.assessmentKey !== definitionBaselineKey(assessment)
        || context?.definitionChangeReview?.currentInputKey !== currentDefinitionKey(assessment.epicID, definitionAssessmentEvidenceIDs(assessment))
        || job.definitionChangeWork.guard && job.definitionChangeWork.guard.key !== currentGuardKey(job.definitionChangeWork.guard.areas)) continue;
    }
    if (job.definitionWork && !linked.has(job.id)) {
      const work = job.definitionWork;
      const currentKey = currentDefinitionKey(work.epicID);
      // Keep the current semantic receipt ledger, not obsolete/repeated attempts.
      if (work.inputKey !== currentKey || job.status !== "completed" && completedDefinitions.has(definitionIdentity(job))) continue;
    }
    const target = context?.refinementTarget, current = target && requirements.get(target.requirementID);
    // The existing reuse predicate rejects these before looking at history. Their
    // resulting accepted/dismissed proposals already live in the current project;
    // obsolete checks are not necessary continuation state.
    if (job.status === "completed" && target && (!current || target.fingerprint !== reviewFingerprint(current)) && !linked.has(job.id)) continue;
    // Apply the engine's existing exact currentness rule, not a new semantic
    // independence heuristic. Unknown keys/missing origins stay conservative.
    // Linked outcomes and all unfinished paid work retain their original proofs.
    if (job.status === "completed" && target && current && !linked.has(job.id)
      && /^(?:refinement-task-v2:)?[a-f0-9]{64}$/.test(target.contextKey ?? "")) {
      try { if (!refinementCurrent(current, job, () => refinementSnapshot(job.expectedRevision))) continue; }
      catch { /* An unavailable/unreadable legacy origin does not prove staleness. */ }
    }
    const useful = job.organizationCheck || job.gapReport || job.epicReviewReport || context?.refinementOnly || context?.gapExploration || context?.epicReview
      || context?.readinessQuestions && context.readinessQuestions.inputKey === currentDefinitionKey(context.readinessQuestions.epicID)
         || job.definitionChangeGroupWork || job.definitionChangeWork || job.retrievalWork || job.definitionWork || job.submissionWork || job.answerGroupWork && job.status !== "completed" || job.scanWork && job.status !== "completed" || linked.has(job.id)
      || ["pending", "running"].includes(job.status);
    if (!useful) continue;
    const key = linked.has(job.id) ? job.id : JSON.stringify([job.kind, context?.refinementPair ?? context?.refinementTarget ?? context?.gapExploration?.check
          ?? context?.epicReview ?? context?.readinessQuestions ?? job.organizationCheck?.inputKey ?? job.definitionChangeGroupWork?.groupKey ?? job.definitionChangeWork?.taskKey ?? job.answerGroupWork?.submissionIDs ?? job.submissionWork?.submissionID ?? definitionIdentity(job) ?? job.gapReport ?? job.epicReviewReport ?? job.id, job.status === "completed"]);
    selected.set(key, job);
  }
  // Some receipts explicitly refer to an earlier job (continuations and follow-up).
  const all = new Map(jobs.map((job) => [job.id, job]));
  // Deduplicate candidates before cloning/sanitizing their large paid ledgers.
  const kept = new Map([...selected.values()].map((job) => [job.id, portableJob(job, linked.has(job.id), currentDefinitionKey, options.transferJobs)]));
  for (const job of kept.values()) {
    for (const id of [job.retrievalWork?.originJobID, job.retrievalWork?.continuation?.sourceJobID, job.retrievalWork?.reuse?.sourceJobID,
      job.retrievalWork?.epicStages?.collectionBaseline?.sourceJobID,
      ...job.retrievalWork?.epicStages?.receipts.flatMap(r => r.reusedFrom ? [r.reusedFrom.sourceJobID] : []) ?? []]) {
      const source = id && all.get(id);
      if (source && !kept.has(source.id)) {
        // Preserve required ancestors even when they are not current standalone
        // tasks. Walk the graph here; never recursively build/discard full exports
        // (and their snapshots) just to obtain one sanitized job.
        kept.set(source.id, portableJob(source, true, currentDefinitionKey, options.transferJobs));
      }
    }
  }
  const order = new Map(jobs.map((job, index) => [job.id, index]));
  if (options.transferJobs) {
    // Publication owns these inputs. Selection/ancestry is now complete: do not
    // retain the discarded paid archive while historical snapshot deltas grow.
    // Non-transferring callers retain the original, immutable input behavior.
    jobs.length = 0;
    selected.clear(); all.clear(); baselineJobs.clear();
    options.releaseHistory?.();
  }
  const revisions = new Set<number>();
  for (const job of kept.values()) {
    if (needsOriginalRevision(job)) revisions.add(job.expectedRevision);
    for (const area of job.definitionChangeGroupWork?.areas ?? []) revisions.add(area.originalRevision);
    if (job.definitionWork?.baseline) revisions.add(job.definitionWork.baseline.sourceRevision);
    for (const stage of job.retrievalWork?.stages ?? []) revisions.add(stage.revision);
    if (job.retrievalWork?.final?.revision) revisions.add(job.retrievalWork.final.revision);
    if (job.retrievalWork?.reuse) revisions.add(job.retrievalWork.reuse.sourceRevision);
  }
  // Preserve one exact publication snapshot per current ordinary assessment so
  // a later answer on a clone can reuse its collection. This is not full history.
  // Some older portable imports lack it: keep that absence honest and fall back.
  const requiredRevisions = new Set(revisions), optionalBaselineRevisions = new Set<number>();
  // Keep semantic change-review chain roots even after a new answer makes the
  // publishing job's input key obsolete. These are bounded provenance snapshots,
  // not an export of the activity archive or machine-local sessions.
  const changeRoots = [...project.definitionChangeReviews ?? []];
  for (const job of kept.values()) if (job.definitionChangeGroupWork) {
    const source = snapshot(job.expectedRevision);
    for (const area of job.definitionChangeGroupWork.areas) if (area.baseline) {
      const receipt = source.definitionChangeReviews?.find(r => r.epicID === area.epicID);
      if (!receipt) throw new Error("Shared review baseline receipt is missing; nothing was discarded.");
      changeRoots.push(receipt);
    }
  }
  for (const job of kept.values()) if (job.definitionChangeWork?.baseline) {
    const source = snapshot(job.definitionChangeWork.baseline.revision);
    const receipt = source.definitionChangeReviews?.find(r => r.epicID === job.definitionChangeWork!.epicID);
    if (!receipt) throw new Error("Portable change baseline receipt is missing; saved work was not discarded.");
    changeRoots.push(receipt);
  }
  const seenChangeSnapshots = new Set<string>();
  for (const root of changeRoots) {
    let receipt = root;
    for (let depth = 0; ; depth++) {
      if (depth >= 128) throw new Error("Portable change baseline chain exceeds its supported bound; no evidence was truncated.");
      const publication = receipt.reviewedRevision + 1;
      revisions.add(publication);
      if (receipt.baseline) requiredRevisions.add(publication); else optionalBaselineRevisions.add(publication);
      const identity = `${receipt.epicID}:${publication}`;
      if (!receipt.baseline || seenChangeSnapshots.has(identity)) break;
      seenChangeSnapshots.add(identity);
      revisions.add(receipt.reviewedRevision); requiredRevisions.add(receipt.reviewedRevision);
      revisions.add(receipt.baseline.revision); requiredRevisions.add(receipt.baseline.revision);
      const previous = snapshot(receipt.baseline.revision).definitionChangeReviews?.find(r => r.epicID === receipt.epicID);
      if (!previous || definitionBaselineKey(previous) !== receipt.baseline.receiptKey)
        throw new Error("Portable change baseline identity differs; saved evidence was not replaced.");
      receipt = previous;
    }
  }
  for (const assessment of project.assessments) {
    if (assessment.combinedReview || assessment.mixedReview || assessment.checks.length !== 9 || assessment.atRevision === project.revision) continue;
    optionalBaselineRevisions.add(assessment.atRevision); revisions.add(assessment.atRevision);
  }
  for (const submission of waiting) if (submission.appliedRevision) {
    for (const revision of [submission.appliedRevision, submission.appliedRevision - 1]) { revisions.add(revision); requiredRevisions.add(revision); }
  }
  if (profile) profile.selectionMs = performance.now() - started;
  let retainedJobs = [...kept.values()].sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  let jobsConsumed = false;
  // Required origins/revisions are now fixed. A publication-owned sink can stage
  // the exact paid ledgers before historical normalization allocates its graph.
  if (options.transferJobs && options.consumeJobs?.(retainedJobs)) {
    retainedJobs.length = 0; kept.clear(); jobsConsumed = true;
  }
  const base = portableProject(project) as Record<string, unknown>;
  // The current snapshot is identical for every historical comparison. Serialize
  // each field/array item once, rather than hundreds of times on large projects.
  // Arrays already have per-record encodings below. Do not also retain a full
  // joined JSON copy of every large array just for the rare scalar/type-change
  // branch; compute that comparison lazily when an old field is not an array.
  const baseJSON = new Map(Object.entries(base).filter(([, value]) => !Array.isArray(value)).map(([key, value]) => [key, JSON.stringify(value)]));
  const baseItems = new Map(Object.entries(base).filter((entry): entry is [string, unknown[]] => Array.isArray(entry[1]))
    .map(([key, value]) => [key, value.map((item) => JSON.stringify(item))]));
  let references: SnapshotReferences | undefined;
  // Readers that do not use identity reuse incur no index/hash construction.
  const currentReferences = () => references ??= new SnapshotReferences({ format: "portable-records-v1",
    fields: Object.keys(base).map(key => [key, baseItems.get(key) ?? baseJSON.get(key) ?? null]) });
  const snapshots: Record<string, Delta> = {};
  const objects: Record<string, unknown> = {};
  const consumedObjects = new Set<string>(), compatibilityObjects: Record<string, unknown> = {};
  // Invocation-local exact-string memo: identical historical records need one
  // hash, not hundreds. Bound retained key bytes; never omit an uncached value.
  const digests = new Map<string, string>(); let digestBytes = 0;
  const intern = (encoded: string) => {
    let key = digests.get(encoded);
    if (key) { if (profile) profile.digestHits++; }
    else {
      key = createHash("sha256").update(encoded).digest("hex");
      if (profile) profile.digestComputations++;
      if (encoded.length <= 65536 && digestBytes + encoded.length * 2 <= 8 * 1024 * 1024) {
        digests.set(encoded, key); digestBytes += encoded.length * 2;
      }
    }
    // Most historical objects already exist in another delta. Parse each distinct
    // retained object once, not every repeated record in every full snapshot.
    if (!Object.hasOwn(objects, key) && !consumedObjects.has(key)) objects[key] = JSON.parse(encoded) as unknown;
    return key;
  };
  for (const revision of [...revisions].sort((a, b) => a - b)) {
    if (revision === project.revision) continue;
    // Only one full historical project is live at a time. Retaining every
    // assessment publication here multiplies a large project's entire evidence
    // set by its number of areas, even when the resulting deltas are tiny.
    let original: Project | PortableSnapshotRecords;
    const readStarted = performance.now();
    try { original = portableSnapshot(revision, currentReferences); }
    catch (error) {
      if (optionalBaselineRevisions.has(revision) && !requiredRevisions.has(revision)
        && error instanceof Error && error.message === "Project or revision not found.") continue;
      throw error;
    } finally { if (profile) profile.snapshotReadMs += performance.now() - readStarted; }
    const deltaStarted = performance.now();
    const records = isPortableRecords(original) ? original : portableRecords(original);
    const cached = records === original;
    const previous = new Map(records.fields);
    const model = previous.get("model");
    if (typeof model !== "string") throw new Error("Portable historical model is missing; saved evidence was not replaced.");
    const delta: Delta = { model: { value: intern(model) } };
    for (const key of new Set([...Object.keys(base), ...previous.keys()])) {
      const before = previous.get(key), after = base[key];
      if (Array.isArray(before) && Array.isArray(after)) {
        const encoded = before;
        if (profile && !cached) profile.serializedRecords += encoded.length;
        const items = baseItems.get(key)!;
        if (encoded.length === items.length && encoded.every((item, index) => item === items[index])) continue;
        let prefix = 0, suffix = 0;
        while (prefix < Math.min(before.length, after.length) && encoded[prefix] === items[prefix]) prefix++;
        while (suffix < Math.min(before.length, after.length) - prefix && encoded[before.length - suffix - 1] === items[after.length - suffix - 1]) suffix++;
        delta[key] = { prefix, suffix, items: encoded.slice(prefix, encoded.length - suffix).map(intern) };
      } else {
        const encoded = Array.isArray(before) ? `[${before.join(",")}]` : before ?? undefined;
        if (encoded === (Array.isArray(after) ? JSON.stringify(after) : baseJSON.get(key))) continue;
        delta[key] = { value: intern(encoded ?? "null") };
      }
    }
    snapshots[String(revision)] = delta;
    if (profile) profile.deltaMs += performance.now() - deltaStarted;
    if (jobsConsumed && options.consumeObjects) {
      for (const key of Object.keys(objects)) {
        consumedObjects.add(key);
        compatibilityObjects[key] = portableCompatibilityValue(objects[key]);
      }
      const window: Record<string, unknown> = {};
      for (const entry of Object.values(delta)) for (const key of "value" in entry ? [entry.value] : entry.items)
        window[key] = compatibilityObjects[key];
      options.consumeObjects(objects, portableStateShape(project, emptyExecution(), {
        formatVersion: 1, jobs: [], submissions: [], snapshots: { [revision]: delta }, objects: window,
      }));
    }
  }
  return { formatVersion: 1, jobs: retainedJobs, submissions: waiting.map((s) => ({ ...s, auto: false,
    ...(s.status === "processing" ? { status: "saved" as const } : {}) })), snapshots, objects };
}

/** Format-selection metadata only, NEVER evidence or serialized continuation.
 * Preserve exactly the predicates used below, not historical bodies. */
export function portableCompatibilityValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(portableCompatibilityValue);
  if (!value || typeof value !== "object") return null;
  const result: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (["combinedReview", "mixedReview", "organizationBasis", "updateTargets", "guard", "groupKey"].includes(key)) result[key] = true;
    else if (["baseline", "split", "splitRequirementIDs"].includes(key)) result[key] = !!child;
    else if (key === "format" && typeof child === "number") result[key] = child;
    else if (key === "policy") result[key] = child === "exact-decomposition-batches-v1" ? child : null;
    else {
      const nested = portableCompatibilityValue(child);
      if (nested && (Array.isArray(nested) ? nested.some(Boolean) : Object.keys(nested).length)) result[key] = nested;
    }
  }
  return Object.keys(result).length ? result : null;
}

/** Keep semantic assessment identity intact. Session/process logs are not needed
 * for reuse; only the latest code-impact manifest per scope is needed for freshness. */
export function portableExecution(state: ExecutionState): ExecutionState {
  if (state.schemaVersion !== executionSchemaVersion) throw new Error("Unsupported execution format; portable publication was not performed.");
  const output = emptyExecution();
  if (state.recoveryRevision !== undefined) output.recoveryRevision = recoveryRevisionSchema.parse(state.recoveryRevision);
  if (state.definitionRevision !== undefined) output.definitionRevision = definitionRevisionSchema.parse(state.definitionRevision);
  output.config = state.config;
  output.assessments = state.assessments;
  output.workspaceAssessments = state.workspaceAssessments;
  output.mainAssessments = state.mainAssessments;
  output.delivered = state.delivered;
  output.assessmentRequests = state.assessmentRequests;
  output.deliveryHistory = state.deliveryHistory;
  const codingRun = (run: NonNullable<ExecutionState["run"]>): NonNullable<ExecutionState["run"]> => ({
    id: run.id, revision: run.revision, bindingID: "portable", repositoryRoot: "portable", config: run.config,
    scope: run.scope, requirementIDs: run.requirementIDs, createdAt: run.createdAt,
    status: run.status === "running" ? "interrupted" : run.status, progress: [],
    units: run.units.map((unit) => ({ id: unit.id, epicID: unit.epicID, branch: unit.branch, base: unit.base, directory: "portable",
      pr: unit.pr, mergeCommit: unit.mergeCommit, delivery: unit.delivery,
      items: unit.items.map((item) => ({ requirementID: item.requirementID, fingerprint: item.fingerprint,
        status: ["running", "verifying"].includes(item.status) ? "interrupted" : item.status, commit: item.commit, tree: item.tree, checks: item.checks })) })),
  });
  if (state.run) output.run = codingRun(state.run);
  output.history = state.history.filter((run) => run.units.some((unit) => unit.pr || unit.items.some((item) => item.commit))).map(codingRun);
  output.assessmentRuns = ["assess", "verify-main"].flatMap((operation) => {
    const run = [...state.assessmentRuns ?? []].reverse().find((r) => r.operation === operation && r.capture && r.head);
    if (!run) return [];
    const { directory: _directory, sessionID: _session, sessions: _sessions, progress: _progress, contexts: _contexts,
      contextBlock: _blocked, diagnostic: _diagnostic, ...retained } = run;
    return [{ ...retained, bindingID: "portable", status: run.status === "running" ? "interrupted" as const : run.status,
      stage: "Imported checkpoint; explicitly check to continue", progress: [] }];
  });
  if (state.planning) {
    const { sessionID: _session, sessions: _sessions, diagnostic: _diagnostic, ...plan } = state.planning;
    output.planning = { ...plan, model: { providerID: plan.model.providerID, modelID: plan.model.modelID }, bindingID: "portable", status: plan.status === "generating" ? "interrupted" : plan.status };
    if (plan.pendingSources) output.planning.pendingSources = Object.fromEntries(Object.entries(plan.pendingSources).map(([id, source]) => [id, { ...source, bindingID: "portable" }]));
  }
  return output;
}

const markedAssessments = (value: unknown, field: "combinedReview" | "mixedReview"): boolean => Array.isArray(value) ? value.some((item) => markedAssessments(item, field))
  : !!value && typeof value === "object" && Object.hasOwn(value, field);
const markedOrganization = (value: unknown): boolean => Array.isArray(value) ? value.some(markedOrganization)
  : !!value && typeof value === "object" && Object.hasOwn(value, "organizationBasis");
function requiresChangeReviewState(project: Project, continuation?: Continuation) {
  return project.definitionChangeReviews !== undefined || continuation?.jobs.some((job) => !!job.definitionChangeWork || !!job.definitionChangeGroupWork)
    || Object.values(continuation?.snapshots ?? {}).some((delta) => Object.hasOwn(delta, "definitionChangeReviews"));
}
function requiresEvidenceChangeState(project: Project, continuation?: Continuation, minimum = 2) {
  if (project.definitionChangeReviews?.some((review) => review.format >= minimum) || continuation?.jobs.some((job) => (job.definitionChangeWork?.format ?? 0) >= minimum)) return true;
  return Object.values(continuation?.snapshots ?? {}).some((delta) => {
    const entry = delta.definitionChangeReviews;
    if (!entry) return false;
    const keys = "value" in entry ? [entry.value] : entry.items;
    return keys.some((key) => {
      const value = continuation!.objects[key];
      return Array.isArray(value) ? value.some((item) => item?.format >= minimum) : !!value && typeof value === "object" && "format" in value && typeof value.format === "number" && value.format >= minimum;
    });
  });
}
function requiresIncrementalChangeState(project: Project, continuation?: Continuation) {
  if (project.definitionChangeReviews?.some(r => !!r.baseline) || continuation?.jobs.some(j => !!j.definitionChangeWork?.baseline)) return true;
  return Object.values(continuation?.snapshots ?? {}).some(delta => {
    const entry = delta.definitionChangeReviews;
    return entry && ("value" in entry ? [entry.value] : entry.items).some(key => {
      const value = continuation!.objects[key];
      return Array.isArray(value) ? value.some(r => !!r?.baseline) : !!value && typeof value === "object" && "baseline" in value;
    });
  });
}
function requiresSharedChangeState(project: Project, continuation?: Continuation) {
  const marked = (r: unknown) => !!r && typeof r === "object" && ("guard" in r || "groupKey" in r);
  if (project.definitionChangeReviews?.some(marked) || continuation?.jobs.some(j => j.definitionChangeGroupWork || j.definitionChangeWork?.guard || j.definitionChangeWork?.groupOrigin)) return true;
  return Object.values(continuation?.objects ?? {}).some(v => Array.isArray(v) ? v.some(marked) : marked(v));
}
function requiresProvenanceState(project: Project, continuation?: Pick<Continuation, "snapshots" | "objects">, execution?: ExecutionState, field: "combinedReview" | "mixedReview" = "combinedReview") {
  if (field === "combinedReview" && execution?.definitionRevision) return true;
  if (markedAssessments(project.assessments, field)) return true;
  for (const delta of Object.values(continuation?.snapshots ?? {})) {
    const change = delta.assessments; if (!change) continue;
    const keys = "value" in change ? [change.value] : change.items;
    if (keys.some((key) => markedAssessments(continuation!.objects[key], field))) return true;
  }
  return false;
}
function requiresSeparateAnswerAuthority(project: Project, continuation?: Continuation): boolean {
  // Walk without a second object/value table or retained identity cache. Export
  // graphs are acyclic; repeated shared nodes do not imply semantic authority.
  const targets = (value: unknown): boolean => {
    if (!value || typeof value !== "object") return false;
    if (Object.hasOwn(value, "updateTargets")) return true;
    for (const key in value) if (Object.hasOwn(value, key) && targets((value as Record<string, unknown>)[key])) return true;
    return false;
  };
  return project.questions.some(q => !!q.updateTargets) || !!continuation &&
    (continuation.jobs.some(j => !!j.answerGroupWork?.featurePolicy) || targets(continuation));
}
function requiresRequirementSplits(project: Project, continuation?: Continuation): boolean {
  const marked = (value: unknown): boolean => {
    if (!value || typeof value !== "object") return false;
    const record = value as Record<string, unknown>;
    if (record.split || record.splitRequirementIDs || record.policy === "exact-decomposition-batches-v1") return true;
    for (const key in record) if (Object.hasOwn(record, key) && marked(record[key])) return true;
    return false;
  };
  return project.refinements.some(p => !!p.split) || !!continuation && marked(continuation);
}
export function portableStateShape(project: Project, execution: ExecutionState, continuation?: Continuation) {
  // New change-review exports, including retained v1 work, preserve the exact
  // array base used by historical deltas. Older format-4 files remain readable.
  const answerState = !!continuation?.jobs.some(j => j.answerGroupWork);
  const tightReadState = !!continuation?.jobs.some(j => j.answerGroupWork?.evidencePages?.some(p => p.format === 9));
  const rulePermissionState = !!continuation?.jobs.some(j => j.answerGroupWork?.ruleRepairPermission);
  const playState = !!continuation?.jobs.some(j => j.answerGroupWork?.automation);
  const boundedRepairState = !!continuation?.jobs.some(j => j.answerGroupWork?.repairContexts);
  const responseCapacityState = !!continuation?.jobs.some(j => j.answerGroupWork?.responseCapacity || j.answerGroupWork?.responseRecovery || j.answerGroupWork?.receipts.some(r => r.recovery));
  const progressRepairState = !!continuation?.jobs.some(j => j.answerGroupWork?.repairPolicy);
  const sharedFormat = continuation?.jobs.some(j => j.submissionWork?.verification?.ahead || j.submissionWork?.verification?.originalMaterialKey) ? 90
    : continuation?.jobs.some(j => j.submissionWork?.verification?.largeCheck) ? 89
    : continuation?.jobs.some(j => j.submissionWork?.proposalRead?.seedPolicy === "linked-answer-pairs-v1") ? 88
    : continuation?.jobs.some(j => j.submissionWork?.verification?.policy === "frozen-draft-schema-inventory-v2") ? 87
    : continuation?.jobs.some(j => j.submissionWork?.proposalRead?.seedPolicy) ? 86
    : continuation?.jobs.some(j => j.submissionWork?.proposalRead?.decisionSupport === "decision-lineage-v1"
      || j.submissionWork?.draftRepair?.policy === "saved-decision-correction-v1") ? 85
    : continuation?.jobs.some(j => j.readinessWork?.lookupPolicy || j.submissionWork?.proposalRead?.decisionSupport) ? 84
    : continuation?.jobs.some(j => j.submissionWork?.packetPolicy) ? 83
    : continuation?.jobs.some(j => j.retrievalWork?.epicStages?.candidateAccess?.some(e => e.loadPolicy === "unavailable-scoped-v6" || e.searchPolicy)) ? 82
    : continuation?.jobs.some(j => j.retrievalWork?.epicStages?.proposalWindowPolicy
    || j.retrievalWork?.epicStages?.checkPolicy === "explained-epic-check-v2"
    || j.retrievalWork?.epicStages?.receipts.some(r => "guardrailVerdict" in r.response && r.response.guardrailVerdict.rejections !== undefined)) ? 81
    : continuation?.jobs.some(j => j.retrievalWork?.epicStages?.candidateAccess?.some(e => e.loadPolicy === "idempotent-scoped-v5")) ? 80
    : continuation?.jobs.some(j => j.retrievalWork?.epicStages?.candidateAccess?.some(e => e.loadPolicy === "scoped-admission-v4")) ? 79
    : continuation?.jobs.some(j => j.retrievalWork?.epicStages?.linkedEvidence?.some(s => s.kind === "failed-load-priority-v6")) ? 78
    : continuation?.jobs.some(j => j.retrievalWork?.epicStages?.linkedEvidence?.some(s => s.kind === "failed-load-window-v5")) ? 77
    : continuation?.jobs.some(j => j.retrievalWork?.epicStages?.candidateAccess?.some(e => e.loadPolicy === "bounded-admission-v3")) ? 76
    : continuation?.jobs.some(j => j.retrievalWork?.epicStages?.candidateAccess?.some(e => e.windowPolicy)
    || j.retrievalWork?.epicStages?.linkedEvidence?.some(s => s.kind === "connected-window-v4")) ? 75
    : continuation?.jobs.some(j => j.retrievalWork?.epicStages?.candidateAccess?.some(e => e.loadPolicy)) ? 74
    : continuation?.jobs.some(j => j.retrievalWork?.epicStages?.discoveryPolicy === "candidate-pool-v3"
    || j.retrievalWork?.epicStages?.candidateAccess
    || j.retrievalWork?.epicStages?.linkedEvidence?.some(s => s.kind === "candidate-comparisons-v3")) ? 73
    : continuation?.jobs.some(j => (j.epicReviewReport?.stagedProgress?.readBatches ?? 1) > 1) ? 72
    : continuation?.jobs.some(j => j.submissionWork?.humanResolution?.taskPolicy) ? 71
    : continuation?.jobs.some(j => j.context?.epicReview?.recordGrouping === "decision-support-units-v5"
    || j.retrievalWork?.epicStages?.linkedEvidence?.some(s => s.kind === "requirement-decisions-v2")) ? 70
    : continuation?.jobs.some(j => j.submissionWork?.proposalRead?.policy === "saved-answer-first-v1") ? 69
    : continuation?.jobs.some(j => j.retrievalWork?.epicStages?.discoveryPolicy === "candidate-frontiers-v2") ? 68
    : continuation?.jobs.some(j => j.retrievalWork?.epicStages?.checkPolicy || j.retrievalWork?.epicStages?.receipts.some(r => r.reusedFrom)) ? 67
    : continuation?.jobs.some(j => ["pending-question-units-v3", "target-decision-units-v4"].includes(j.context?.epicReview?.recordGrouping ?? "")) ? 66
    : continuation?.jobs.some(j => j.submissionWork?.proposalRead?.policy === "scoped-review-target-v1") ? 65
    : continuation?.jobs.some(j => j.answerGroupWork?.verificationPacking) ? 64
    : requiresRequirementSplits(project, continuation) ? 63
    : project.sources.some(s => !!s.savedResponseResolution) || continuation?.submissions.some(s => !!s.resolutions?.length) || continuation?.jobs.some(j => !!j.submissionWork?.humanResolution) ? 62
    : continuation?.jobs.some(j => !!j.submissionWork?.draftRepair?.contextPolicy) ? 61
    : continuation?.jobs.some(j => !!j.submissionWork?.supportPolicy || !!j.submissionWork?.supportRecovery) ? 60
    : continuation?.jobs.some(j => !!j.submissionWork?.transportRecovery) ? 59
    : continuation?.jobs.some(j => !!j.answerGroupWork?.proposalRead || !!j.discoveryMetrics?.answerIntegration?.cohortSearch) ? 58
    : continuation?.jobs.some(j => !!j.answerGroupWork?.scopePolicy) ? 57
    : requiresSeparateAnswerAuthority(project, continuation) ? 56
    : continuation?.jobs.some(j => j.submissionWork?.proposalRead || j.submissionWork?.draftRepair?.policy === "invalid-scoped-output-v1") ? 55
    : continuation?.jobs.some(j => j.submissionWork?.draftRepair?.policy) ? 54
    : continuation?.jobs.some(j => j.context?.epicReview?.recordGrouping === "target-decision-units-v3") ? 53
    : project.organizationReviews.some(r => r.organizationBasis) || Object.values(continuation?.objects ?? {}).some(markedOrganization) || continuation?.jobs.some(j => j.organizationCheck) ? 52
    : continuation?.jobs.some(j => j.retrievalWork?.epicStages?.discoveryPolicy || j.retrievalWork?.epicStages?.verification?.policy === "candidate-first-verification-v3") ? 51
    : continuation?.jobs.some(j => j.retrievalWork?.epicStages?.verification?.policy === "relevance-first-epic-verification-v2") ? 50
    : continuation?.jobs.some(j => j.retrievalWork?.epicStages?.verification || j.retrievalWork?.epicStages?.proposalPolicy) ? 49
    : continuation?.jobs.some(j => j.retrievalWork?.epicStages?.collectionBaseline) ? 47
    : continuation?.jobs.some(j => j.submissionWork?.verification) ? 46
    : continuation?.jobs.some(j => j.retrievalWork?.epicStages?.citationCorrections) ? 45
    : continuation?.jobs.some(j => j.context?.epicReview?.recordGrouping === "pending-question-units-v2"
    || j.retrievalWork?.epicStages?.linkedEvidence?.some(s => s.kind === "pending-questions-v1")) ? 44
    : continuation?.jobs.some(j => j.context?.epicReview?.recordGrouping || j.retrievalWork?.epicStages?.linkedEvidence) ? 43
    : continuation?.jobs.some(j => j.submissionWork?.publicationSupport) ? 42
    : continuation?.jobs.some(j => j.retrievalWork?.epicStages?.completionPolicy || j.epicReviewReport?.stagedProgress?.emptyCompletion) ? 41
    : continuation?.jobs.some(j => j.answerGroupWork?.evidencePages?.some(p => p.format === 13)) ? 40 : continuation?.jobs.some(j => j.answerGroupWork?.repairClarifications) ? 39 : continuation?.jobs.some(j => j.answerGroupWork?.unionPageCapacity) ? 38 : continuation?.jobs.some(j => j.answerGroupWork?.evidencePages?.some(p => p.format === 12)) ? 37 : continuation?.jobs.some(j => j.answerGroupWork?.repairContexts?.some(p => p.format === 2)) ? 36 : continuation?.jobs.some(j => j.answerGroupWork?.packingPolicy) ? 35 : continuation?.jobs.some(j => j.answerGroupWork?.humanClarificationFollowups) ? 34 : continuation?.jobs.some(j => j.answerGroupWork?.humanClarification) ? 33 : continuation?.jobs.some(j=>j.answerGroupWork?.verificationPolicy) ? 32 : continuation?.jobs.some(j=>j.answerGroupWork?.blockerReviews) ? 31 : continuation?.jobs.some(j=>j.answerGroupWork?.blockerReview||j.answerGroupWork?.receipts.some(r=>"answerGroupBlockerReview"in r.response)) ? 30 : continuation?.jobs.some(j=>j.answerGroupWork?.inputCapacity||j.answerGroupWork?.evidencePages?.some(p=>p.format===11)) ? 29 : continuation?.jobs.some(j=>j.answerGroupWork?.lookupInspections || j.answerGroupWork?.receipts.some(r=>"answerGroupInspection"in r.response||"answerGroupComparisons"in r.response)) ? 28 : continuation?.jobs.some(j=>j.answerGroupWork?.lookupReviews?.some(p=>p.format===2)) ? 27 : continuation?.jobs.some(j=>j.answerGroupWork?.evidencePages?.some(p=>p.format===10)) ? 26 : continuation?.jobs.some(j=>j.answerGroupWork?.lookupReviews) ? 25 : progressRepairState ? 24 : responseCapacityState ? 23 : boundedRepairState ? 22 : playState ? 21 : undefined;
  const efficientState = !!continuation?.jobs.some(j => j.answerGroupWork?.evidencePages?.some(p => p.format === 8)
    || j.context?.epicReview?.contextPolicy === "staged-dense-records-v5" || j.retrievalWork?.epicStages?.contextPolicy === "staged-dense-records-v5");
  const evidenceState = requiresChangeReviewState(project, continuation) || answerState || efficientState || !!sharedFormat && sharedFormat >= 41;
  const recordOrder = evidenceState ? Object.fromEntries(portableRecordFields.map((field) => [field, project[field].map((record) => record.id)])) : undefined;
  return { formatVersion: sharedFormat ?? (rulePermissionState ? 20 : tightReadState ? 19 : efficientState ? 18 : continuation?.jobs.some(j => j.answerGroupWork?.evidencePages?.some(p => p.format === 7)) ? 17 : continuation?.jobs.some(j => j.answerGroupWork?.evidencePages?.some(p => p.format === 6)) ? 16 : continuation?.jobs.some(j => j.answerGroupWork?.evidencePages?.some(p => p.format === 5)) ? 15 : continuation?.jobs.some(j => j.answerGroupWork?.verificationRecovery || j.answerGroupWork?.evidencePages?.some(p => p.format === 4)) ? 14 : continuation?.jobs.some(j => j.answerGroupWork?.evidencePages?.some(p => p.format === 3)) ? 13 : continuation?.jobs.some(j => j.answerGroupWork?.pageRecovery || j.answerGroupWork?.evidencePages?.some(p => p.format === 2)) ? 12 : continuation?.jobs.some(j => j.answerGroupWork?.evidencePages) ? 11 : continuation?.jobs.some(j => j.answerGroupWork?.sourceSupport) ? 10 : answerState ? 9 : requiresSharedChangeState(project, continuation) ? 8 : requiresIncrementalChangeState(project, continuation) ? 7 : requiresEvidenceChangeState(project, continuation, 3) ? 6 : evidenceState ? 5 : requiresProvenanceState(project, continuation, execution, "mixedReview") ? 3 : requiresProvenanceState(project, continuation, execution) ? 2 : 1), ...(recordOrder ? { recordOrder } : {}) };
}
export function portableFiles(project: Project, execution: ExecutionState, continuation?: Continuation, stagedContinuation = false,
  consumedShape?: ReturnType<typeof portableStateShape>, multipart = false, omitExecution = false) {
  const { model: _model, sources: _sources, questions: _questions, requirements: _requirements, research: _research, scans: _scans, epics: _epics,
    ...state } = project;
  const shape = portableStateShape(project, execution, continuation);
  const combined = consumedShape && consumedShape.formatVersion > shape.formatVersion ? consumedShape : shape;
  const recordOrder = combined.recordOrder ?? (multipart
    ? Object.fromEntries(portableRecordFields.map(field => [field, project[field].map(record => record.id)])) : undefined);
  return { "state.json": json({ formatVersion: Math.max(combined.formatVersion, multipart ? 48 : 1), project: state,
    ...(recordOrder ? { recordOrder } : {}) }), ...(!omitExecution ? { "execution.json": json({ formatVersion: 1, execution: portableExecution(execution) }) } : {}),
    ...(!stagedContinuation ? { "continuation.json": json(continuation ?? { formatVersion: 1, jobs: [], submissions: [], snapshots: {}, objects: {} }) } : {}) };
}

const check = z.object({ command: z.string(), exitCode: z.number().int(), output: z.string(), at: z.string() }).strict();
const assessment = assessmentOutputSchema.extend({ fingerprint: z.string(), head: z.string(), capturedAt: z.string(), scope: z.enum(["workspace", "main"]),
  files: z.array(z.object({ path: z.string(), hash: z.string(), startLine: z.number().int(), endLine: z.number().int() }).strict()),
  omissions: z.number().int().nonnegative(), verified: z.boolean(), captureFingerprint: z.string().optional(), specificationRevision: z.number().int().optional(),
  model: z.object({ providerID: z.string(), modelID: z.string() }).strict().optional(), contextPolicy: z.string().optional(), contextFingerprint: z.string().optional(),
  skill: z.object({ name: z.string(), version: z.string() }).strict().optional(), compatibility: z.string().optional(), legacyContextFingerprint: z.string().optional(),
  requestToken: z.string().optional(), semanticOrigin: z.object({ scope: z.enum(["workspace", "main"]), head: z.string(), capturedAt: z.string() }).strict().optional(),
  footprint: z.object({ version: z.literal(1), policy: z.string(), fingerprint: z.string(), files: z.array(z.object({ path: z.string(), hash: z.string(), ranges: z.string() }).strict()),
    omissionsFingerprint: z.string(), broad: z.boolean() }).strict().optional(),
}).strict();
const delivery = z.object({ fingerprint: z.string(), contextFingerprint: z.string().optional(), legacyContextFingerprint: z.string().optional(), main: z.string(), at: z.string(), repository: z.string(), checks: z.array(check) }).strict();
const codingRunSchema = z.object({ id: z.string(), revision: z.number().int().positive(), bindingID: z.literal("portable"), repositoryRoot: z.literal("portable"), config: executionConfigSchema,
  scope: z.object({ requirementID: z.string().optional(), epicID: z.string().optional() }).strict(), requirementIDs: z.array(z.string()), createdAt: z.string(),
  status: z.enum(["paused", "awaiting-merge", "completed", "failed", "interrupted"]), progress: z.array(z.never()),
  units: z.array(z.object({ id: z.string(), epicID: z.string(), branch: z.string(), base: z.string(), directory: z.literal("portable"),
    pr: z.string().optional(), mergeCommit: z.string().optional(), delivery: z.enum(["none", "local", "pushed", "awaiting-merge", "delivered", "closed"]),
    items: z.array(z.object({ requirementID: z.string(), fingerprint: z.string(), status: z.enum(["queued", "verified", "blocked", "failed", "interrupted"]),
      commit: z.string().optional(), tree: z.string().optional(), checks: z.array(check) }).strict()),
  }).strict()),
}).strict();
const executionSchema = z.object({ schemaVersion: z.union([z.literal(1), z.literal(executionSchemaVersion)]), version: z.literal(0), config: executionConfigSchema.optional(),
  recoveryRevision: recoveryRevisionSchema.optional(),
  definitionRevision: definitionRevisionSchema.optional(),
  assessments: z.record(assessment), workspaceAssessments: z.record(assessment).optional(), mainAssessments: z.record(assessment).optional(),
  delivered: z.record(delivery), deliveryHistory: z.array(delivery.extend({ requirementID: z.string() })).optional(), history: z.array(codingRunSchema), run: codingRunSchema.optional(),
  assessmentRequests: z.record(z.object({ token: z.string(), reason: z.string(), at: z.string() }).strict()).optional(),
  assessmentRuns: z.array(z.object({ id: z.string(), operation: z.enum(["assess", "verify-main"]), revision: z.number().int(), bindingID: z.literal("portable"),
    status: z.enum(["completed", "failed", "interrupted", "blocked"]), stage: z.string(), requirementIDs: z.array(z.string()), completedIDs: z.array(z.string()), reused: z.number(),
    force: z.boolean().optional(), freshIDs: z.array(z.string()).optional(), preview: z.boolean().optional(), currentRequirementID: z.string().optional(), head: z.string().optional(),
    startedAt: z.string(), finishedAt: z.string().optional(), checks: z.array(check), progress: z.array(z.never()),
    impacts: z.record(z.object({ fingerprint: z.string().optional(), policy: z.string().optional(), reusable: z.boolean(), reason: z.string() }).strict()).optional(),
    capture: z.object({ fingerprint: z.string(), capturedAt: z.string(), files: z.number(), excerpts: z.number(), omissions: z.number(), traversalLimited: z.boolean(), omitted: z.array(z.object({ path: z.string(), reason: z.string() }).strict()) }).strict().optional(),
  }).strict()).optional(),
  planning: z.object({ format: z.union([z.literal(1), z.literal(2)]), id: z.string(), revision: z.number().int(), bindingID: z.literal("portable"), createdAt: z.string(),
    status: z.enum(["proposed", "approved", "dismissed", "failed", "interrupted"]), configFingerprint: z.string(), model: z.object({ providerID: z.string(), modelID: z.string() }).strict(),
    output: implementationPlanningSchema.optional(), stageWork: z.record(implementationPlanningWorkSchema).optional(), targetInputs: z.record(planningTargetInputSchema).optional(),
    targetMaterials: z.record(planningMaterialsWitnessSchema).optional(), pendingSources: planningTargetSourcesSchema.optional(),
    finishedAt: z.string().optional(), approvedAt: z.string().optional(), acceptedEdges: z.array(z.string()).optional(), resolution: z.string().optional(),
  }).strict().optional(),
}).strict();
const portableJobSchema = z.object({ id: z.string().min(1), projectID: z.string().min(1), expectedRevision: z.number().int().positive(),
  createdAt: z.string().optional(), startedAt: z.string().optional(), finishedAt: z.string().optional(),
  status: z.enum(["completed", "failed", "cancelled", "interrupted", "stale"]), model: modelSelection.omit({ connectionID: true }).strict(), leaseUntil: z.null(),
  kind: z.enum(["scan", "definition-change-review", "definition-change-group", "organization-check"]).optional(), result: z.union([analysisSchema, stagedDefinitionAnalysisSchema]).optional(), researchEvidence: z.array(researchEvidenceSchema).optional(),
  organizationCheck: organizationCheckSchema.optional(),
  portableReceipt: z.literal(1).optional(),
  context: z.object({ revision: z.number().int().positive(), focusEpicID: z.string().nullable(), characters: z.number().nonnegative(), budget: z.number().nonnegative(),
    includedIDs: z.array(z.string()), omittedIDs: z.array(z.string()), definitionAssessment: definitionTaskSchema.optional(),
    definitionChangeReview: definitionChangeMarkerSchema.optional(),
    definitionChangeGroupReview: definitionChangeGroupMarkerSchema.optional(),
    organizationCheck: organizationCheckMarkerSchema.optional(),
    readinessQuestions: readinessQuestionTaskSchema.optional(),
    refinementPair: z.object({ requirementIDs: z.tuple([z.string(), z.string()]), contextKey: z.string(), includeUnapproved: z.boolean().optional(), triggerSourceIDs: z.array(z.string()).optional() }).strict().optional(),
    refinementStage: refinementStageSchema.optional(),
    submissionStage: z.object({ policy: z.literal("exact-submission-batches-v1"), planKey: z.string().regex(/^[a-f0-9]{64}$/), step: z.number().int().min(0).max(63), phase: z.enum(["read", "check"]) }).strict().optional(),
    answerGroupStage: answerGroupStageSchema.optional(),
    readinessStage: z.object({ policy: z.literal("exact-readiness-batches-v1"), planKey: z.string().regex(/^[a-f0-9]{64}$/), step: z.number().int().nonnegative(), phase: z.enum(["read", "check"]) }).strict().optional() }).passthrough().optional(),
  retrievalWork: retrievalWorkSchema.optional(), gapReport: z.unknown().optional(), epicReviewReport: z.unknown().optional(),
  definitionWork: definitionWorkSchema.optional(), definitionBlock: z.object({ format: z.literal(1), reason: z.string().min(1).max(1200), kind: z.enum(["evidence-lookup", "product-decision", "technical"]).optional() }).strict().optional(),
  definitionChangeWork: definitionChangeWorkSchema.optional(),
  definitionChangeGroupWork: definitionChangeGroupWorkSchema.optional(),
  definitionInterruption: definitionInterruptionSchema.optional(),
  readinessWork: readinessWorkSchema.optional(),
  submissionWork: submissionWorkSchema.optional(),
  answerGroupWork: answerGroupWorkSchema.optional(),
  refinementWork: refinementWorkSchema.optional(),
  refinementRequests: z.number().int().nonnegative().optional(),
  scan: z.object({ workspaceKey: z.literal("portable"), snapshot: projectFields.shape.scans.removeDefault().element, sources: projectFields.shape.sources }).strict().optional(),
  scanWork: z.object({ version: z.literal(1), bindingID: z.literal("portable"), resumedFrom: z.string().optional(), batches: z.array(z.object({
    excerpts: z.array(z.object({ sourceID: z.string(), start: z.number().int().nonnegative(), end: z.number().int().positive() }).strict()),
    depth: z.number().int().min(0).max(4), attempts: z.number().int().min(0), timedOut: z.boolean().optional(), output: scanAnalysisSchema.optional(),
  }).strict()) }).strict().optional(),
  scanProgress: z.object({ completed: z.number().int().nonnegative(), total: z.number().int().nonnegative(), capturedAt: z.string(), resumable: z.boolean() }).strict().optional(),
}).strict().superRefine((job, context) => {
  if (job.organizationCheck || job.kind === "organization-check" || job.context?.organizationCheck) {
    try { validateOrganizationJob(job as unknown as Job); }
    catch { context.addIssue({ code: z.ZodIssueCode.custom, message: "Organization checks require their exclusive supported task." }); }
  }
}).refine(job => (!job.answerGroupWork && !job.context?.answerGroupStage) || !!job.answerGroupWork && !!job.context?.answerGroupStage
  && !job.kind && !job.submissionWork && !job.readinessWork && !job.definitionWork && !job.retrievalWork && !job.refinementWork && !job.scanWork
  && !job.context.submissionStage && !job.context.refinementOnly && !job.context.readinessQuestions && !job.context.definitionAssessment
  && !job.context.readinessStage && !job.context.refinementStage && !job.context.refinementTarget && !job.context.refinementPair
  && !job.context.definitionJointReview && !job.context.definitionScopeReview && !job.context.definitionMixedReview
  && !job.context.epicReview && !job.context.gapExploration
  && job.context.revision === job.expectedRevision && job.context.focusEpicID === job.answerGroupWork.epicID
  && job.context.answerGroupStage.planKey === job.answerGroupWork.planKey
  && JSON.stringify(job.context.submissionIDs) === JSON.stringify(job.answerGroupWork.submissionIDs), "Shared answers must retain their exclusive original group and plan.")
  .refine(job => (!job.definitionChangeGroupWork && job.kind !== "definition-change-group" && !job.context?.definitionChangeGroupReview)
  || job.kind === "definition-change-group" && !!job.definitionChangeGroupWork && !!job.context?.definitionChangeGroupReview
    && !job.definitionChangeWork && !job.definitionWork && !job.retrievalWork && !job.submissionWork && !job.scanWork && !job.result
    && job.context.revision === job.expectedRevision && job.context.focusEpicID === null
    && job.context.definitionChangeGroupReview.groupKey === job.definitionChangeGroupWork.groupKey
    && JSON.stringify(job.context.definitionChangeGroupReview.epicIDs) === JSON.stringify(job.definitionChangeGroupWork.areas.map(a => a.epicID)),
  "Portable shared review must retain its exclusive exact group binding.").refine((job) => (!job.definitionChangeWork && job.kind !== "definition-change-review" && !job.context?.definitionChangeReview) || job.kind === "definition-change-review"
  && !!job.definitionChangeWork && !job.result && job.definitionChangeWork.taskKey === (job.context?.definitionChangeReview as { taskKey?: string } | undefined)?.taskKey,
"Change reviews require their exclusive exact task.").refine((job) => !job.refinementWork || job.context?.refinementOnly === true
  && job.context?.refinementStage?.planKey === job.refinementWork.planKey
  && job.context?.refinementStage?.policy === job.refinementWork.policy
  && (job.refinementWork.pair
    ? JSON.stringify(job.context?.refinementPair?.requirementIDs) === JSON.stringify(job.refinementWork.pair.requirementIDs)
      && !!job.context?.refinementPair?.includeUnapproved === job.refinementWork.pair.includeUnapproved
      && JSON.stringify(job.context?.refinementPair?.triggerSourceIDs ?? []) === JSON.stringify(job.refinementWork.pair.triggerSourceIDs)
      && !(job.context?.refinementTarget)
    : (job.context?.refinementTarget as { requirementID?: string } | undefined)?.requirementID === job.refinementWork.requirementID && !job.context?.refinementPair),
"Refinement continuation must retain its exact target and plan.").refine((job) => !job.submissionWork || job.context?.submissionStage?.planKey === job.submissionWork.planKey
  && JSON.stringify(job.context.submissionIDs) === JSON.stringify([job.submissionWork.submissionID]),
"Saved-response continuation must retain its exact task and plan.").refine((job) => !job.readinessWork || JSON.stringify(job.context?.readinessQuestions) === JSON.stringify(job.readinessWork.task)
  && job.context?.readinessStage?.planKey === job.readinessWork.planKey,
"Clarification continuation must retain its exact task and plan.").refine((job) => !job.definitionWork || job.context?.definitionAssessment?.staged?.planKey === job.definitionWork.planKey
  && job.context.definitionAssessment.epicID === job.definitionWork.epicID && job.context.definitionAssessment.inputKey === job.definitionWork.inputKey
  && job.context.definitionAssessment.staged.baselineKey === (job.definitionWork.baseline ? definitionBaselineKey(job.definitionWork.baseline) : undefined),
"Definition continuation must retain its original exact staged task identity.").refine((job) => !job.result || !!job.definitionWork
  || job.portableReceipt === 1 && job.status === "completed" && !!job.context?.definitionAssessment || analysisSchema.safeParse(job.result).success,
"Only staged definition results or original publication receipts can contain accumulated assessment citations.");

export type PortableProject = { project: Project; execution: ExecutionState; continuation: Continuation; snapshots: () => Generator<Project> };
const portableRecordFields = ["epics", "sources", "questions", "requirements", "research", "scans"] as const;
export function decodePortable(files: Record<string, string>, selection: ModelSelection): PortableProject {
  const read = (name: string) => { if (!files[name]) throw new Error(`Portable project is missing ${name}. Legacy exports must first be upgraded by the originating app.`); return JSON.parse(files[name]); };
  const state = z.object({ formatVersion: z.number().int().min(1).max(90), project: z.record(z.unknown()), recordOrder: z.record(z.array(z.string())).optional() }).strict().parse(read("state.json"));
  if ((state.formatVersion >= 5) !== !!state.recordOrder) throw new Error("Portable state formats 5–90 require exact record ordering; older formats cannot carry that new metadata.");
  const projectIndex = z.object({ formatVersion: z.literal(2), projectID: z.string(), features: z.array(z.object({ id: z.string(), data: z.string() }).passthrough()) }).passthrough().parse(read("project.json"));
  if (state.project.id !== projectIndex.projectID) throw new Error("Portable project metadata identity mismatch.");
  for (const key of ["name", "summary", "goals", "actors", "assumptions", "origin"]) if (JSON.stringify(state.project[key]) !== JSON.stringify(projectIndex[key])) throw new Error(`Portable project metadata mismatch: ${key}. Resolve the shared checkpoint before opening.`);
  const evidence = z.object({ sources: z.array(z.object({ id: z.string(), path: z.string() }).passthrough()), research: z.array(z.object({ id: z.string(), path: z.string() }).passthrough()), scans: z.array(z.object({ id: z.string(), path: z.string() }).passthrough()) }).strict().parse(read("evidence/index.json"));
  const featureData = projectIndex.features.map((feature) => {
    const data = z.object({ formatVersion: z.literal(2), projectID: z.literal(projectIndex.projectID), feature: z.object({ id: z.literal(feature.id) }).passthrough(), requirements: z.array(z.unknown()), questions: z.array(z.unknown()) }).passthrough().parse(read(feature.data));
    return data;
  });
  const records = (items: { id: string; path: string }[]) => items.map((item) => {
    const value = z.object({ id: z.literal(item.id) }).passthrough().parse(read(item.path)); return value;
  });
  const assembled = { ...state.project, id: projectIndex.projectID, model: modelSelection.parse(selection), epics: featureData.map((f) => f.feature),
    requirements: featureData.flatMap((f) => f.requirements), questions: featureData.flatMap((f) => f.questions),
    sources: records(evidence.sources), research: records(evidence.research), scans: records(evidence.scans) };
  if (state.recordOrder) {
    if (Object.keys(state.recordOrder).some((key) => !portableRecordFields.includes(key as typeof portableRecordFields[number]))) throw new Error("Unsupported portable record ordering field.");
    for (const field of portableRecordFields) {
      const order = state.recordOrder[field], values = assembled[field] as { id: string }[], byID = new Map(values.map((record) => [record.id, record]));
      if (!order || order.length !== values.length || byID.size !== values.length || new Set(order).size !== order.length || order.some((id) => !byID.has(id)))
        throw new Error("Portable record ordering must cover every exact record once. No saved work was overwritten.");
      (assembled as Record<string, unknown>)[field] = order.map((id) => byID.get(id)!);
    }
  }
  const project = projectSchema.parse(assembled);
  for (const feature of featureData) for (const record of [...feature.requirements, ...feature.questions]) if ((record as { epicID?: string }).epicID !== feature.feature.id) throw new Error("Portable record is stored under a different feature.");
  validatePortableReferences(project);
  const execution = upgradeExecutionPayload(z.object({ formatVersion: z.literal(1), execution: executionSchema }).strict().parse(read("execution.json")).execution);
  if (execution.recoveryRevision && (execution.recoveryRevision.throughRevision > project.revision
    || execution.recoveryRevision.throughRevision === project.revision && !recoveryRevisionCurrent(project, execution.recoveryRevision)))
    throw new Error("Portable recovery revision certificate does not match its project. Saved work was not overwritten.");
  if (execution.definitionRevision && (execution.definitionRevision.throughRevision > project.revision
    || execution.definitionRevision.throughRevision === project.revision && !definitionRevisionCurrent(project, execution.definitionRevision)))
    throw new Error("Portable definition revision certificate does not match its project. Saved work was not overwritten.");
  const rawContinuation = read("continuation.json");
  if (rawContinuation?.formatVersion === 2 && state.formatVersion < 48) throw new Error("Segmented continuation requires portable state format 48. Saved work was not overwritten.");
  const continuation = z.object({ formatVersion: z.literal(1), jobs: z.array(portableJobSchema).max(10000),
    submissions: z.array(z.object({ id: z.string(), projectID: z.literal(project.id), auto: z.literal(false), status: z.enum(["queued", "saved", "completed", "needs-attention", "superseded"]),
      resolutions: z.array(savedResponseResolutionSchema).max(64).optional() }).passthrough()),
    snapshots: z.record(z.record(z.union([z.object({ value: z.string().regex(/^[a-f0-9]{64}$/) }).strict(), z.object({ prefix: z.number().int().nonnegative(), suffix: z.number().int().nonnegative(), items: z.array(z.string().regex(/^[a-f0-9]{64}$/)) }).strict()]))),
    objects: z.record(z.unknown()),
  }).strict().parse(decodeContinuationParts(files, rawContinuation)) as Continuation;
  if (state.formatVersion < 63 && requiresRequirementSplits(project, continuation))
    throw new Error("Requirement decomposition requires portable state format 63. Saved work was not overwritten.");
  if (state.formatVersion < 90 && continuation.jobs.some(j => j.submissionWork?.verification?.ahead || j.submissionWork?.verification?.originalMaterialKey))
    throw new Error("Incremental or parallel verification requires portable state format 90. Saved work was not overwritten.");
  if (state.formatVersion < 89 && continuation.jobs.some(j => j.submissionWork?.verification?.largeCheck))
    throw new Error("Model-bound verification requires portable state format 89. Saved work was not overwritten.");
  if (state.formatVersion < 88 && continuation.jobs.some(j => j.submissionWork?.proposalRead?.seedPolicy === "linked-answer-pairs-v1"))
    throw new Error("Linked answer pairs require portable state format 88. Saved work was not overwritten.");
  if (state.formatVersion < 87 && continuation.jobs.some(j => j.submissionWork?.verification?.policy === "frozen-draft-schema-inventory-v2"))
    throw new Error("Compact saved-answer verification requires portable state format 87. Saved work was not overwritten.");
  if (state.formatVersion < 86 && continuation.jobs.some(j => j.submissionWork?.proposalRead?.seedPolicy))
    throw new Error("Linked question originals require portable state format 86. Saved work was not overwritten.");
  if (state.formatVersion < 85 && continuation.jobs.some(j => j.submissionWork?.proposalRead?.decisionSupport === "decision-lineage-v1"
    || j.submissionWork?.draftRepair?.policy === "saved-decision-correction-v1"))
    throw new Error("Saved-decision lineage and correction require portable state format 85. Saved work was not overwritten.");
  if (state.formatVersion < 84 && continuation.jobs.some(j => j.readinessWork?.lookupPolicy))
    throw new Error("Schema-backed clarification inventories require portable state format 84. Saved work was not overwritten.");
  if (state.formatVersion < 84 && continuation.jobs.some(j => j.submissionWork?.proposalRead?.decisionSupport))
    throw new Error("Named conflict-original proposal support requires portable state format 84. Saved work was not overwritten.");
  if (state.formatVersion < 83 && continuation.jobs.some(j => j.submissionWork?.packetPolicy))
    throw new Error("Schema-backed saved-response inventories require portable state format 83. Saved work was not overwritten.");
  if (state.formatVersion < 82 && continuation.jobs.some(j => j.retrievalWork?.epicStages?.candidateAccess?.some(e => e.loadPolicy === "unavailable-scoped-v6" || e.searchPolicy)))
    throw new Error("Ranked searches and explicit unavailable comparisons require portable state format 82. Saved work was not overwritten.");
  if (state.formatVersion < 81 && continuation.jobs.some(j => j.retrievalWork?.epicStages?.proposalWindowPolicy
    || j.retrievalWork?.epicStages?.checkPolicy === "explained-epic-check-v2"
    || j.retrievalWork?.epicStages?.receipts.some(r => "guardrailVerdict" in r.response && r.response.guardrailVerdict.rejections !== undefined)))
    throw new Error("Seeded discovery and explained verdicts require portable state format 81. Saved work was not overwritten.");
  if (state.formatVersion < 80 && continuation.jobs.some(j => j.retrievalWork?.epicStages?.candidateAccess?.some(e => e.loadPolicy === "idempotent-scoped-v5")))
    throw new Error("Idempotent candidate loads require portable state format 80. Saved work was not overwritten.");
  if (state.formatVersion < 79 && continuation.jobs.some(j => j.retrievalWork?.epicStages?.candidateAccess?.some(e => e.loadPolicy === "scoped-admission-v4")))
    throw new Error("Scoped candidate load admission requires portable state format 79. Saved work was not overwritten.");
  if (state.formatVersion < 78 && continuation.jobs.some(j => j.retrievalWork?.epicStages?.linkedEvidence?.some(s => s.kind === "failed-load-priority-v6")))
    throw new Error("Prioritized failed-load recovery requires portable state format 78. Saved work was not overwritten.");
  if (state.formatVersion < 77 && continuation.jobs.some(j => j.retrievalWork?.epicStages?.linkedEvidence?.some(s => s.kind === "failed-load-window-v5")))
    throw new Error("Failed-load inventory recovery requires portable state format 77. Saved work was not overwritten.");
  if (state.formatVersion < 76 && continuation.jobs.some(j => j.retrievalWork?.epicStages?.candidateAccess?.some(e => e.loadPolicy === "bounded-admission-v3")))
    throw new Error("Bounded candidate load admission requires portable state format 76. Saved work was not overwritten.");
  if (state.formatVersion < 75 && continuation.jobs.some(j => j.retrievalWork?.epicStages?.candidateAccess?.some(e => e.windowPolicy)
    || j.retrievalWork?.epicStages?.linkedEvidence?.some(s => s.kind === "connected-window-v4")))
    throw new Error("Connected comparison windows require portable state format 75. Saved work was not overwritten.");
  if (state.formatVersion < 74 && continuation.jobs.some(j => j.retrievalWork?.epicStages?.candidateAccess?.some(e => e.loadPolicy)))
    throw new Error("Budget-bounded candidate loads require portable state format 74. Saved work was not overwritten.");
  if (state.formatVersion < 73 && continuation.jobs.some(j => j.retrievalWork?.epicStages?.discoveryPolicy === "candidate-pool-v3"
    || j.retrievalWork?.epicStages?.candidateAccess
    || j.retrievalWork?.epicStages?.linkedEvidence?.some(s => s.kind === "candidate-comparisons-v3")))
    throw new Error("Candidate pool comparison access requires portable state format 73. Saved work was not overwritten.");
  if (state.formatVersion < 72 && continuation.jobs.some(j => (j.epicReviewReport?.stagedProgress?.readBatches ?? 1) > 1))
    throw new Error("Multi-frontier discovery progress requires portable state format 72. Saved work was not overwritten.");
  if (state.formatVersion < 71 && continuation.jobs.some(j => j.submissionWork?.humanResolution?.taskPolicy))
    throw new Error("Saved decision target support requires portable state format 71. Saved work was not overwritten.");
  if (state.formatVersion < 70 && continuation.jobs.some(j => j.context?.epicReview?.recordGrouping === "decision-support-units-v5"
    || j.retrievalWork?.epicStages?.linkedEvidence?.some(s => s.kind === "requirement-decisions-v2")))
    throw new Error("Discovery linked decisions require portable state format 70. Saved work was not overwritten.");
  if (state.formatVersion < 69 && continuation.jobs.some(j => j.submissionWork?.proposalRead?.policy === "saved-answer-first-v1"))
    throw new Error("Saved-answer-first proposals require portable state format 69. Saved work was not overwritten.");
  if (state.formatVersion < 68 && continuation.jobs.some(j => j.retrievalWork?.epicStages?.discoveryPolicy === "candidate-frontiers-v2"))
    throw new Error("Multi-frontier candidate schedules require portable state format 68. Saved work was not overwritten.");
  if (state.formatVersion < 67 && continuation.jobs.some(j => j.retrievalWork?.epicStages?.checkPolicy || j.retrievalWork?.epicStages?.receipts.some(r => r.reusedFrom)))
    throw new Error("Exact epic check contracts and reuse require portable state format 67. Saved work was not overwritten.");
  if (state.formatVersion < 66 && continuation.jobs.some(j => ["pending-question-units-v3", "target-decision-units-v4"].includes(j.context?.epicReview?.recordGrouping ?? "")))
    throw new Error("Bounded-prefix discovery packing requires portable state format 66. Saved work was not overwritten.");
  if (state.formatVersion < 65 && continuation.jobs.some(j => j.submissionWork?.proposalRead?.policy === "scoped-review-target-v1"))
    throw new Error("Target-first requirement reviews require portable state format 65. Saved work was not overwritten.");
  if (state.formatVersion < 64 && continuation.jobs.some(j => j.answerGroupWork?.verificationPacking))
    throw new Error("Support-unit shared verification requires portable state format 64. Saved work was not overwritten.");
  if (state.formatVersion < 56 && requiresSeparateAnswerAuthority(project, continuation))
    throw new Error("Separate question targets and cross-feature answer permissions require portable state format 56. Saved work was not overwritten.");
  if (state.formatVersion < 57 && continuation?.jobs.some(j => !!j.answerGroupWork?.scopePolicy))
    throw new Error("Per-answer scoped shared permissions require portable state format 57. Saved work was not overwritten.");
  if (state.formatVersion < 62 && (project.sources.some(s => !!s.savedResponseResolution) || continuation?.submissions.some(s => !!s.resolutions?.length) || continuation?.jobs.some(j => !!j.submissionWork?.humanResolution)))
    throw new Error("Saved-response human decisions require portable state format 62. Saved work was not overwritten.");
  if (state.formatVersion < 61 && continuation?.jobs.some(j => !!j.submissionWork?.draftRepair?.contextPolicy))
    throw new Error("Target-support corrective review requires portable state format 61. Saved work was not overwritten.");
  if (state.formatVersion < 60 && continuation?.jobs.some(j => !!j.submissionWork?.supportPolicy || !!j.submissionWork?.supportRecovery))
    throw new Error("Original target support requires portable state format 60. Saved work was not overwritten.");
  if (state.formatVersion < 59 && continuation?.jobs.some(j => !!j.submissionWork?.transportRecovery))
    throw new Error("Saved-response transport recovery requires portable state format 59. Saved work was not overwritten.");
  if (state.formatVersion < 58 && continuation?.jobs.some(j => !!j.answerGroupWork?.proposalRead || !!j.discoveryMetrics?.answerIntegration?.cohortSearch))
    throw new Error("Scoped shared proposal schedules and cohort diagnostics require portable state format 58. Saved work was not overwritten.");
  if (state.formatVersion < 55 && continuation.jobs.some(j => j.submissionWork?.proposalRead || j.submissionWork?.draftRepair?.policy === "invalid-scoped-output-v1"))
    throw new Error("Scoped proposal-first schedules require portable state format 55. Saved work was not overwritten.");
  if (state.formatVersion < 54 && continuation.jobs.some(j => j.submissionWork?.draftRepair?.policy))
    throw new Error("Saved-response citation correction requires portable state format 54. Saved work was not overwritten.");
  if (state.formatVersion < 53 && continuation.jobs.some(j => j.context?.epicReview?.recordGrouping === "target-decision-units-v3"))
    throw new Error("Target-first discovery evidence requires portable state format 53. Saved work was not overwritten.");
  if (state.formatVersion < 52 && (project.organizationReviews.some(r => r.organizationBasis) || Object.values(continuation.objects).some(markedOrganization)
    || continuation.jobs.some(j => j.organizationCheck || j.kind === "organization-check" || j.context?.organizationCheck)))
    throw new Error("Feature organization checks require portable state format 52. Saved work was not overwritten.");
  if (state.formatVersion < 51 && continuation.jobs.some(j => j.retrievalWork?.epicStages?.discoveryPolicy || j.retrievalWork?.epicStages?.verification?.policy === "candidate-first-verification-v3"))
    throw new Error("Candidate-first discovery requires portable state format 51. Saved work was not overwritten.");
  if (state.formatVersion < 50 && continuation.jobs.some(j => j.retrievalWork?.epicStages?.verification?.policy === "relevance-first-epic-verification-v2"))
    throw new Error("Relevance-first verification requires portable state format 50. Saved work was not overwritten.");
  if (state.formatVersion < 49 && continuation.jobs.some(j => j.retrievalWork?.epicStages?.verification || j.retrievalWork?.epicStages?.proposalPolicy))
    throw new Error("Independent-frontier discovery and frozen verification require portable state format 49. Saved work was not overwritten.");
  if (state.formatVersion < 47 && continuation.jobs.some(j => j.retrievalWork?.epicStages?.collectionBaseline))
    throw new Error("Incremental collection provenance requires portable state format 47. Saved work was not overwritten.");
  if (state.formatVersion < 46 && continuation.jobs.some(j => j.submissionWork?.verification))
    throw new Error("Frozen-draft verification packing requires portable state format 46. Saved work was not overwritten.");
  if (state.formatVersion < 45 && continuation.jobs.some(j => j.retrievalWork?.epicStages?.citationCorrections))
    throw new Error("Saved citation corrections require portable state format 45. Saved work was not overwritten.");
  if (state.formatVersion < 44 && continuation.jobs.some(j => j.context?.epicReview?.recordGrouping === "pending-question-units-v2"
    || j.retrievalWork?.epicStages?.linkedEvidence?.some(s => s.kind === "pending-questions-v1")))
    throw new Error("Pending-question discovery evidence requires portable state format 44. Saved work was not overwritten.");
  if (state.formatVersion < 43 && continuation.jobs.some(j => j.context?.epicReview?.recordGrouping || j.retrievalWork?.epicStages?.linkedEvidence))
    throw new Error("Linked question/answer discovery evidence requires portable state format 43. Saved work was not overwritten.");
  if (state.formatVersion < 42 && continuation.jobs.some(j => j.submissionWork?.publicationSupport))
    throw new Error("Saved-response supporting evidence review requires portable state format 42. Saved work was not overwritten.");
  if (state.formatVersion < 41 && continuation.jobs.some(j => j.retrievalWork?.epicStages?.completionPolicy || j.epicReviewReport?.stagedProgress?.emptyCompletion))
    throw new Error("Empty-proposal completion requires portable state format 41. Saved work was not overwritten.");
  if (state.formatVersion < 40 && continuation.jobs.some(j => j.answerGroupWork?.evidencePages?.some(p => p.format === 13)))
    throw new Error("Group-budget union layouts require portable state format 40. Saved work was not overwritten.");
  if (state.formatVersion < 39 && continuation.jobs.some(j => j.answerGroupWork?.repairClarifications))
    throw new Error("Carried-draft human conflict decisions require portable state format 39. Saved work was not overwritten.");
  if (state.formatVersion < 38 && continuation.jobs.some(j => j.answerGroupWork?.unionPageCapacity))
    throw new Error("Union verification group page capacity requires portable state format 38. Saved work was not overwritten.");
  if (state.formatVersion < 37 && continuation.jobs.some(j => j.answerGroupWork?.evidencePages?.some(p => p.format === 12)))
    throw new Error("Remaining-budget joint page layouts require portable state format 37. Saved work was not overwritten.");
  if (state.formatVersion < 36 && continuation.jobs.some(j => j.answerGroupWork?.repairContexts?.some(p => p.format === 2)))
    throw new Error("Guarded complete repair capacity requires portable state format 36. Saved work was not overwritten.");
  if (state.formatVersion < 35 && continuation.jobs.some(j => j.answerGroupWork?.packingPolicy))
    throw new Error("Initial lossless shared packing requires portable state format 35. Saved work was not overwritten.");
  if (state.formatVersion < 34 && continuation.jobs.some(j => j.answerGroupWork?.humanClarificationFollowups))
    throw new Error("Follow-up human decisions require portable state format 34. Saved work was not overwritten.");
  if (state.formatVersion < 33 && continuation.jobs.some(j => j.answerGroupWork?.humanClarification))
    throw new Error("Human shared-answer clarification requires portable state format 33. Saved work was not overwritten.");
  if (state.formatVersion < 32 && continuation.jobs.some(j => j.answerGroupWork?.verificationPolicy))
    throw new Error("Union answer verification requires portable state format 32. Saved work was not overwritten.");
  if (state.formatVersion < 9 && continuation.jobs.some(j => j.answerGroupWork)) throw new Error("Shared answer work requires portable state format 9. Saved work was not overwritten.");
  if (state.formatVersion < 10 && continuation.jobs.some(j => j.answerGroupWork?.sourceSupport)) throw new Error("Original supporting evidence requires portable state format 10. Saved work was not overwritten.");
  if (state.formatVersion < 11 && continuation.jobs.some(j => j.answerGroupWork?.evidencePages)) throw new Error("Shared evidence pages require portable state format 11. Saved work was not overwritten.");
  if (state.formatVersion < 12 && continuation.jobs.some(j => j.answerGroupWork?.pageRecovery || j.answerGroupWork?.evidencePages?.some(p => p.format === 2)))
    throw new Error("Requested-first evidence pages require portable state format 12. Saved work was not overwritten.");
  if (state.formatVersion < 13 && continuation.jobs.some(j => j.answerGroupWork?.evidencePages?.some(p => p.format === 3)))
    throw new Error("Paid-and-pending evidence pages require portable state format 13. Saved work was not overwritten.");
  if (state.formatVersion < 14 && continuation.jobs.some(j => j.answerGroupWork?.verificationRecovery || j.answerGroupWork?.evidencePages?.some(p => p.format === 4)))
    throw new Error("Evidence-complete verification requires portable state format 14. Saved work was not overwritten.");
  if (state.formatVersion < 15 && continuation.jobs.some(j => j.answerGroupWork?.evidencePages?.some(p => p.format === 5)))
    throw new Error("Atomic joint-first evidence pages require portable state format 15. Saved work was not overwritten.");
  if (state.formatVersion < 16 && continuation.jobs.some(j => j.answerGroupWork?.evidencePages?.some(p => p.format === 6)))
    throw new Error("Compact lossless shared pages require portable state format 16. Saved work was not overwritten.");
  if (state.formatVersion < 17 && continuation.jobs.some(j => j.answerGroupWork?.evidencePages?.some(p => p.format === 7)))
    throw new Error("Scoped original-unit verification requires portable state format 17. Saved work was not overwritten.");
  if (state.formatVersion < 18 && continuation.jobs.some(j => j.answerGroupWork?.evidencePages?.some(p => p.format === 8)
    || j.context?.epicReview?.contextPolicy === "staged-dense-records-v5" || j.retrievalWork?.epicStages?.contextPolicy === "staged-dense-records-v5"))
    throw new Error("Scoped reading and dense staged schedules require portable state format 18. Saved work was not overwritten.");
  if (state.formatVersion < 19 && continuation.jobs.some(j => j.answerGroupWork?.evidencePages?.some(p => p.format === 9)))
    throw new Error("Measured current-draft read units require portable state format 19. Saved work was not overwritten.");
  if (state.formatVersion < 20 && continuation.jobs.some(j => j.answerGroupWork?.ruleRepairPermission))
    throw new Error("Exact rule-repair permission requires portable state format 20. Saved work was not overwritten.");
  if (state.formatVersion < 21 && continuation.jobs.some(j => j.answerGroupWork?.automation))
    throw new Error("Play processing requires portable state format 21. Saved work was not overwritten.");
  if (state.formatVersion < 22 && continuation.jobs.some(j => j.answerGroupWork?.repairContexts))
    throw new Error("Bounded rejected-comparison repair contexts require portable state format 22. Saved work was not overwritten.");
  if (state.formatVersion < 23 && continuation.jobs.some(j => j.answerGroupWork?.responseCapacity || j.answerGroupWork?.responseRecovery || j.answerGroupWork?.receipts.some(r => r.recovery)))
    throw new Error("Shared response capacity/recovery requires portable state format 23. Saved work was not overwritten.");
  if (state.formatVersion < 24 && continuation.jobs.some(j => j.answerGroupWork?.repairPolicy))
    throw new Error("Progress-based repair requires portable state format 24. Saved work was not overwritten.");
  if (state.formatVersion < 25 && continuation.jobs.some(j => j.answerGroupWork?.lookupReviews || j.answerGroupWork?.receipts.some(r=>"answerGroupLoadPlan" in r.response)))
    throw new Error("Lookup scope clarification requires portable state format 25. Saved work was not overwritten.");
  if (state.formatVersion < 26 && continuation.jobs.some(j=>j.answerGroupWork?.evidencePages?.some(p=>p.format===10)))
    throw new Error("Exact joint phrase-pooling layouts require portable state format 26. Saved work was not overwritten.");
  if (state.formatVersion < 27 && continuation.jobs.some(j=>j.answerGroupWork?.lookupReviews?.some(p=>p.format===2)))
    throw new Error("Counterpart-preserving lookup clarification requires portable state format 27. Saved work was not overwritten.");
  if(state.formatVersion<28&&continuation.jobs.some(j=>j.answerGroupWork?.lookupInspections||j.answerGroupWork?.receipts.some(r=>"answerGroupInspection"in r.response||"answerGroupComparisons"in r.response)))
    throw new Error("Evidence-first lookup inspection requires portable state format 28. Saved work was not overwritten.");
  if(state.formatVersion<29&&continuation.jobs.some(j=>j.answerGroupWork?.inputCapacity||j.answerGroupWork?.evidencePages?.some(p=>p.format===11)))
    throw new Error("Guarded joint input capacity requires portable state format 29. Saved work was not overwritten.");
  if(state.formatVersion<30&&continuation.jobs.some(j=>j.answerGroupWork?.blockerReview||j.answerGroupWork?.receipts.some(r=>"answerGroupBlockerReview"in r.response)))
    throw new Error("Omitted human-resolution review requires portable state format 30. Saved work was not overwritten.");
  if(state.formatVersion<31&&continuation.jobs.some(j=>j.answerGroupWork?.blockerReviews))
    throw new Error("Distinct human-resolution reviews require portable state format 31. Saved work was not overwritten.");
  for (const job of continuation.jobs) for (const c of job.answerGroupWork ? answerGroupClarifications(job.answerGroupWork) : []) {
    const parent = continuation.jobs.find(j => j.id === c.sourceJobID);
    if (!parent?.answerGroupWork || parent.projectID !== job.projectID || parent.expectedRevision !== job.expectedRevision
      || JSON.stringify(answerGroupClarifications(parent.answerGroupWork).find(p => p.source.id === c.source.id)) !== JSON.stringify(c)
      || JSON.stringify(parent.answerGroupWork.receipts.slice(0, c.fromReceipt)) !== JSON.stringify(job.answerGroupWork!.receipts.slice(0, c.fromReceipt)))
      throw new Error("Human clarification requires its retained human-saved parent and exact paid prefix.");
  }
  for (const job of continuation.jobs) if (job.answerGroupWork?.responseRecovery) {
    const r = job.answerGroupWork.responseRecovery, parent = continuation.jobs.find(j => j.id === r.sourceJobID), w = parent?.answerGroupWork;
    if (!parent || parent.status !== "failed" || !w || parent.projectID !== job.projectID || parent.expectedRevision !== job.expectedRevision
      || w.planKey !== job.answerGroupWork.planKey || w.receipts.length !== r.fromReceipt || w.attempts !== r.attempt || w.automation?.requests !== r.requests
      || JSON.stringify(w.receipts) !== JSON.stringify(job.answerGroupWork.receipts.slice(0, r.fromReceipt)))
      throw new Error("Completed response recovery requires its original paid parent checkpoint.");
  }
  for (const job of continuation.jobs) if (job.answerGroupWork?.automation) {
    const a = job.answerGroupWork.automation, parent = continuation.jobs.find(j => j.id === a.sourceJobID);
    if (a.sourceJobID === job.id && a.fromReceipt === 0 && a.priorAttempts === 0) continue;
    const identity = (value: typeof a) => ({ ...value, requests: 0, failures: 0 });
    const selfOrigin = a.fromReceipt === 0 && a.priorAttempts === 0 && parent?.answerGroupWork?.automation?.sourceJobID === parent?.id;
    if (!parent?.answerGroupWork?.automation || parent.projectID !== job.projectID
      || !selfOrigin && parent.answerGroupWork.receipts.length !== a.fromReceipt
      || JSON.stringify(identity(parent.answerGroupWork.automation)) !== JSON.stringify(identity(a))
      || JSON.stringify(parent.answerGroupWork.receipts) !== JSON.stringify(job.answerGroupWork.receipts.slice(0, selfOrigin ? parent.answerGroupWork.receipts.length : a.fromReceipt)))
      throw new Error("Play continuation requires its retained original parent and paid prefix.");
  }
  for (const job of continuation.jobs) if (job.answerGroupWork?.ruleRepairPermission) {
    const grant = job.answerGroupWork.ruleRepairPermission, parent = continuation.jobs.find(j => j.id === grant.sourceJobID);
    if (!parent?.answerGroupWork || parent.projectID !== job.projectID || parent.status !== "failed" || parent.expectedRevision !== grant.atRevision
      || parent.answerGroupWork.attempts !== grant.priorAttempts || parent.answerGroupWork.receipts.length !== grant.fromReceipt
      || parent.answerGroupWork.planKey !== job.answerGroupWork.planKey
      || JSON.stringify(parent.answerGroupWork.ruleRepairPermission) !== JSON.stringify(grant)
      || JSON.stringify(parent.answerGroupWork.receipts) !== JSON.stringify(job.answerGroupWork.receipts.slice(0, grant.fromReceipt)))
      throw new Error("Rule-repair permission requires its exact retained blocked parent and unchanged attempts.");
  }
  for (const job of continuation.jobs) if (job.answerGroupWork?.verificationRecovery) {
    const recovery = job.answerGroupWork.verificationRecovery, parent = continuation.jobs.find(j => j.id === recovery.sourceJobID);
    if (!parent?.answerGroupWork || parent.expectedRevision !== recovery.atRevision || parent.status !== "failed"
      || parent.answerGroupWork.attempts !== recovery.priorAttempts || parent.answerGroupWork.planKey !== job.answerGroupWork.planKey
      || JSON.stringify(parent.answerGroupWork.verificationRecovery) !== JSON.stringify(recovery)
      || JSON.stringify(parent.answerGroupWork.evidencePages) !== JSON.stringify(job.answerGroupWork.evidencePages?.slice(0, parent.answerGroupWork.evidencePages?.length))
      || JSON.stringify(parent.answerGroupWork.receipts) !== JSON.stringify(job.answerGroupWork.receipts.slice(0, recovery.fromReceipt)))
      throw new Error("Verification preparation must retain its exact blocked parent, paid replies and spent attempts.");
  }
  for (const job of continuation.jobs) if (job.answerGroupWork?.pageRecovery) {
    const recovery = job.answerGroupWork.pageRecovery, parent = continuation.jobs.find(j => j.id === recovery.sourceJobID);
    if (!parent?.answerGroupWork || parent.expectedRevision !== recovery.atRevision || parent.status !== "failed"
      || parent.answerGroupWork.attempts !== 4 || parent.answerGroupWork.planKey !== job.answerGroupWork.planKey
      || JSON.stringify(parent.answerGroupWork.pageRecovery) !== JSON.stringify(recovery)
      || JSON.stringify(parent.answerGroupWork.evidencePages) !== JSON.stringify(job.answerGroupWork.evidencePages?.slice(0, parent.answerGroupWork.evidencePages?.length))
      || JSON.stringify(parent.answerGroupWork.receipts) !== JSON.stringify(job.answerGroupWork.receipts.slice(0, recovery.fromReceipt)))
      throw new Error("Page recovery must retain its exact four-request parent, page plans and receipt prefix.");
  }
  for (const job of continuation.jobs) {
    const support = job.answerGroupWork?.sourceSupport, recovery = support?.recovery;
    if (!support || !recovery) continue;
    const parent = continuation.jobs.find(j => j.id === recovery.sourceJobID);
    if (!parent?.answerGroupWork || parent.expectedRevision !== recovery.atRevision || parent.status !== "failed"
      || parent.answerGroupWork.attempts !== 4 || parent.answerGroupWork.planKey !== job.answerGroupWork!.planKey
      || JSON.stringify(parent.answerGroupWork.sourceSupport) !== JSON.stringify(support)
      || JSON.stringify(parent.answerGroupWork.receipts) !== JSON.stringify(job.answerGroupWork!.receipts.slice(0, support.fromReceipt)))
      throw new Error("Original-source recovery is missing its exact preserved grant and blocked parent. No allowance was reset.");
  }
  if (state.formatVersion < 8 && requiresSharedChangeState(project, continuation)) throw new Error("Shared change review requires portable state format 8. Saved work was not overwritten.");
  if (state.formatVersion < 7 && requiresIncrementalChangeState(project, continuation)) throw new Error("Incremental change baselines require portable state format 7. Saved work was not overwritten.");
  if (state.formatVersion < 6 && requiresEvidenceChangeState(project, continuation, 3)) throw new Error("Batched change reviews require portable state format 6. Saved work was not overwritten.");
  if (state.formatVersion < 5 && requiresEvidenceChangeState(project, continuation)) throw new Error("Evidence-loading change reviews require portable state format 5. Saved work was not overwritten.");
  if (state.formatVersion < 4 && requiresChangeReviewState(project, continuation)) throw new Error("Change-review evidence requires portable state format 4. Saved work was not overwritten.");
  if (state.formatVersion < 3 && requiresProvenanceState(project, continuation, execution, "mixedReview"))
    throw new Error("Mixed finding provenance requires portable state format 3. Saved work was not adopted or overwritten.");
  if (state.formatVersion === 1 && requiresProvenanceState(project, continuation, execution))
    throw new Error("Combined finding provenance requires portable state format 2. Saved work was not adopted or overwritten.");
  for (const [key, value] of Object.entries(continuation.objects)) if (key !== createHash("sha256").update(JSON.stringify(value)).digest("hex")) throw new Error("Portable revision-evidence object hash mismatch.");
  const object = (key: string) => { if (!Object.hasOwn(continuation.objects, key)) throw new Error("Portable revision evidence is missing a shared object."); return continuation.objects[key]; };
  for (const revision of Object.keys(continuation.snapshots)) if (!/^[1-9]\d*$/.test(revision) || !Number.isSafeInteger(Number(revision)) || Number(revision) >= project.revision)
    throw new Error("Portable historical evidence must precede the current revision.");
  const readSnapshot = (revision: string, delta: Delta): Project => {
    const value: Record<string, unknown> = { ...project };
    for (const [key, change] of Object.entries(delta)) {
      if (["__proto__", "constructor", "prototype", "id"].includes(key)) throw new Error("Invalid portable snapshot field.");
      if ("value" in change) { const original = object(change.value); if (original === null && !(key in projectFields.shape && projectFields.shape[key as keyof typeof projectFields.shape].isNullable())) delete value[key]; else value[key] = original; }
      else {
        const base = value[key];
        if (!Array.isArray(base) || change.prefix + change.suffix > base.length) throw new Error("Invalid portable snapshot delta.");
        value[key] = [...base.slice(0, change.prefix), ...change.items.map(object), ...base.slice(base.length - change.suffix)];
      }
    }
    const decoded = projectSchema.parse(value);
    if (String(decoded.revision) !== revision || decoded.id !== project.id) throw new Error("Portable snapshot identity mismatch.");
    // These are immutable historical evidence, not a replacement current graph.
    // Older app versions could retain duplicate/dangling historical references;
    // preserve their exact payload for original-wire-hash verification rather
    // than "repairing" provenance or discarding compatible completed work.
    return decoded;
  };
  function* snapshots(): Generator<Project> { for (const [revision, delta] of Object.entries(continuation.snapshots)) yield readSnapshot(revision, delta); }
  const atRevision = (revision: number) => {
    if (revision === project.revision) return project;
    const delta = continuation.snapshots[String(revision)];
    if (!delta) throw new Error("Incremental collection is missing an original revision.");
    return readSnapshot(String(revision), delta);
  };
  const revisions = new Set([project.revision, ...Object.keys(continuation.snapshots).map(Number)]);
  for (const job of continuation.jobs) {
    if (job.context?.definitionJointReview) throw new Error("Joint validation is local evidence and cannot be adopted as portable authority.");
    if (job.context?.definitionScopeReview) throw new Error("Scoped validation is local evidence and cannot be adopted as portable authority.");
    if (job.context?.definitionMixedReview) throw new Error("Mixed validation is local evidence and cannot be adopted as portable authority.");
    if (job.projectID !== project.id) throw new Error("Portable job belongs to another project.");
    if (job.expectedRevision > project.revision) throw new Error("Portable job references a future project revision.");
    if (needsOriginalRevision(job) && !revisions.has(job.expectedRevision)) throw new Error("Portable checkpoint is missing its original revision.");
    if (job.retrievalWork?.epicStages?.collectionBaseline || job.retrievalWork?.epicStages?.verification || job.retrievalWork?.epicStages?.discoveryPolicy || job.retrievalWork?.epicStages?.checkPolicy) {
      if (!job.context?.epicReview) throw new Error("Incremental collection is missing its exact scope.");
      // Validate historical paid work using its recorded model, not the account
      // selection used to open the clone. This grants no new-model currentness.
      const input = { ...atRevision(job.expectedRevision), model: job.model };
      validateEpicStages(input, job.context.epicReview, job.retrievalWork.epicStages, undefined, undefined, sourceID => {
        const source = continuation.jobs.find(j => j.id === sourceID);
        if (!source || source.projectID !== project.id) throw new Error("Incremental collection is missing its original paid job.");
        return { project: atRevision(source.expectedRevision), job: source };
      });
    }
    for (const area of job.definitionChangeGroupWork?.areas ?? []) {
      if (!revisions.has(area.originalRevision) || area.baseline && !revisions.has(area.baseline.revision))
        throw new Error("Portable shared checkpoint is missing an original assessment/baseline revision.");
    }
    if (job.definitionChangeWork?.groupOrigin) {
      const origin = job.definitionChangeWork.groupOrigin, parent = continuation.jobs.find(j => j.id === origin.jobID), work = parent?.definitionChangeGroupWork;
      const area = work?.response?.areas.find(a => a.epicID === job.definitionChangeWork!.epicID);
      if (parent?.status !== "completed" || !work || work.groupKey !== origin.groupKey || work.contextKey !== origin.contextKey
        || work.attempts !== origin.attempts || !area || !("defer" in area.response) || area.response.taskKey !== origin.areaTaskKey)
        throw new Error("Portable individual change review is missing its authenticated shared handoff parent.");
    }
    for (const revision of [...job.retrievalWork?.stages.map((s) => s.revision) ?? [], job.retrievalWork?.final?.revision, job.retrievalWork?.reuse?.sourceRevision].filter((r): r is number => r !== undefined))
      if (!revisions.has(revision)) throw new Error("Portable retrieval checkpoint is missing its original revision.");
    job.model = { ...job.model, ...(selection.connectionID && job.model.providerID === selection.providerID ? { connectionID: selection.connectionID } : {}) };
  }
  for (const items of [continuation.jobs, continuation.submissions]) if (new Set(items.map((item) => item.id)).size !== items.length) throw new Error("Duplicate portable continuation IDs.");
  return { project, execution, continuation, snapshots };
}

function validatePortableReferences(project: Project) {
  const all = [...project.sources, ...project.requirements, ...project.questions, ...project.epics, ...project.research, ...project.scans, ...project.refinements];
  if (new Set(all.map((r) => r.id)).size !== all.length) throw new Error("Duplicate portable record IDs.");
  const sources = new Set(project.sources.map((s) => s.id)), records = new Set(all.map((r) => r.id)), epics = new Set(project.epics.map((e) => e.id));
  for (const r of project.requirements) if (!epics.has(r.epicID) || r.sourceIDs.some((id) => !sources.has(id))
    || r.authority?.sourceIDs.some((id) => !sources.has(id) || !r.sourceIDs.includes(id)) || (r.authority?.atRevision ?? 0) > project.revision) throw new Error("Portable requirement has missing evidence or feature.");
  for (const q of project.questions) if (!epics.has(q.epicID) || q.sourceID && !sources.has(q.sourceID) || q.evidenceIDs?.some((id) => !records.has(id))) throw new Error("Portable question has missing evidence or feature.");
  for (const s of project.sources) if (s.supersedes && !sources.has(s.supersedes)) throw new Error("Portable evidence has a broken supersession link.");
  for (const e of project.epics) if (e.dependencies.some((id) => !epics.has(id))) throw new Error("Portable feature has a missing dependency.");
  const visited = new Set<string>(), visiting = new Set<string>();
  function visit(id: string) {
    if (visiting.has(id)) throw new Error("Portable feature dependencies contain a cycle.");
    if (visited.has(id)) return;
    visiting.add(id);
    for (const dependency of project.epics.find((epic) => epic.id === id)!.dependencies) visit(dependency);
    visiting.delete(id); visited.add(id);
  }
  for (const id of epics) visit(id);
}
