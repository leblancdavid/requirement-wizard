import { createHash } from "node:crypto";
import type { Analysis, Job, Project, Submission } from "./model.js";
import { validateQuestionUpdateTargets } from "./model.js";
import { ContextBudgetError, type ContextPack } from "./context.js";
import { planContext, contextPreparationIndex, shareRepeatedText, shareRepeatedIdentifiers, shareRecordStructure, type ContextPreparationIndex } from "./working-set.js";
import { gapEvidence } from "./gap-backlog.js";
import { decisionAvailability } from "./decision-availability.js";
import { retrievalEvidenceBasis, validateGapFinal } from "./gap-retrieval.js";
import { epicReviewDiagnostic, epicReviewSchema, isStagedPolicy, type EpicReview, type EpicReviewReport } from "./epic-review-types.js";
import { evidenceGraph, type EvidenceGraph } from "./evidence-graph.js";
import type { EpicPlanningCheckpoint, EpicContextCheckpoint, EpicPlanningBlocker } from "./epic-planning-checkpoint.js";
import type { PlanningActivity, PlanningBlockers } from "./discovery-diagnostics.js";
import { reusablePlanningCheckpoint, rememberEpicContext } from "./epic-planning-checkpoint.js";
import { reservedStageCharacters, epicDraftLimit } from "./epic-stage-context.js";
import { epicPlanningProjectKey } from "./epic-planning-input.js";
import { completedRecordStagesEquivalent, recordStagePolicy } from "./epic-stage-reuse.js";
import { questionAnswerUnitIndex, requirementDecisionUnitIndex, pendingQuestionIDs, planLinkedEvidenceRecovery, pendingEvidenceCompatible } from "./epic-linked-evidence.js";
import { digestJSONArray } from "./json-digest.js";
import { canonicalJSON } from "./assessment-identity.js";
import { EpicPacketOverflows } from "./epic-packet-overflows.js";

const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const epicContextTarget = 72000;
export const epicContextLimit = 96000;
export function epicReviewOutsideArea(context: ContextPack, output: Analysis): string | undefined {
  return [...output.questions, ...output.requirements, ...(output.researchFindings ?? [])]
    .map((r) => r.epicID ?? context.manifest.focusEpicID ?? "project")
    .find((id) => !context.manifest.epicIDs?.includes(id));
}
export function validateEpicReviewFinal(project: Project, context: ContextPack, output: Analysis) {
  validateGapFinal(project, context, output);
  if (output.refinements?.length || output.pendingChanges?.changes.length || output.reviewChanges?.length
    || output.organization?.length || output.assessments?.length || output.resolutionCheck) throw new Error("Epic workflow reviews propose gaps only; cleanup and wider changes are not authorized.");
  if (output.questions.some((q) => !q.evidenceIDs?.length)) throw new Error("Epic review questions require exact detailed evidence IDs.");
  for (const q of output.questions) validateQuestionUpdateTargets(project, q, context.manifest.focusEpicID ?? "project");
  const outside = epicReviewOutsideArea(context, output);
  if (outside) throw new Error(`Cannot add proposals to an area outside this round's context: ${JSON.stringify(outside)}. Allowed area IDs: ${JSON.stringify(context.manifest.epicIDs)}. No proposals applied; retry the review to request a corrected response.`);
}
type Record = Project["requirements"][number] | Project["questions"][number] | Project["sources"][number];
export type EpicReviewTask = { review: EpicReview; context?: ContextPack; contextCharacters?: number; batches?: ContextPack[]; reason?: string; blocker?: EpicPlanningBlocker; state: "pending" | "reviewed" | "waiting" | "blocked"; prior?: Job; recoverLinkedEvidence?: true };
/** Diagnostic differences only, not a replacement for exact freshness matching.
 * Compare the union of old/current detailed evidence; never export its contents. */
export function epicReviewInputChanges(previous: Project, project: Project, prior: Job, task: EpicReviewTask) {
  const changes: NonNullable<NonNullable<Job["discoveryMetrics"]>["epicSelection"]>["inputChanges"] = [];
  const old = prior.context?.epicReview, review = task.review;
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  if (old?.inputKey !== review.inputKey) changes.push("exact-input");
  if (old?.contextPolicy !== review.contextPolicy) changes.push("context-policy");
  if (!same(old?.guardrailBatches, review.guardrailBatches)) changes.push("batch-layout");
  const targets = new Set([...old?.recordIDs ?? [], ...review.recordIDs]);
  const evidence = new Set([...prior.context?.includedIDs ?? [], ...task.context?.manifest.includedIDs ?? [],
    ...old?.guardrailBatches?.flat() ?? [], ...review.guardrailBatches?.flat() ?? [], ...targets]);
  for (const field of ["sources", "questions", "requirements", "research"] as const) {
    const before = new Map(previous[field].map(r => [r.id, r]));
    const after = new Map(project[field].map(r => [r.id, r]));
    for (const id of evidence) {
      const a = before.get(id), b = after.get(id);
      if (same(a, b)) continue;
      const kind = targets.has(id) ? "target-records" : field === "sources" && [a, b].some(r => r && "kind" in r && r.kind !== "workspace")
        ? "human-evidence" : "other-evidence";
      if (!changes.includes(kind)) changes.push(kind);
    }
  }
  const areas = new Set([...old?.epicIDs ?? [], ...review.epicIDs]);
  const guidance = (p: Project) => [p.name, p.origin, p.goals, p.actors, p.assumptions, p.epics.filter(e => areas.has(e.id))];
  if (!same(guidance(previous), guidance(project))) changes.push("project-guidance");
  return changes;
}
type Candidate = { review: EpicReview; context?: ContextPack; batches?: ContextPack[]; batchKey?: string; error?: ContextBudgetError; batchLimit?: StagedBatchLimitError };
const candidateSizes = new WeakMap<Candidate, number>();
/** Disposable packing cache only. Historical retries must not retain every
 * rendered partition in addition to the separate bounded context memo. */
function rememberCandidate(cache: Map<string, Candidate>, key: string, candidate: Candidate) {
  const size = candidateSizes.get(candidate) ?? JSON.stringify(candidate).length * 4;
  candidateSizes.set(candidate, size);
  if (size > 8 * 1024 * 1024) return;
  cache.delete(key); cache.set(key, candidate);
  let bytes = 0;
  for (const value of cache.values()) {
    const known = candidateSizes.get(value) ?? JSON.stringify(value).length * 4;
    candidateSizes.set(value, known); bytes += known;
  }
  while (cache.size > 64 || bytes > 8 * 1024 * 1024) {
    const first = cache.keys().next().value!; bytes -= candidateSizes.get(cache.get(first)!)!; cache.delete(first);
  }
}
export type EpicPlanningOptions = {
  targetFirst?: boolean;
  /** Comparison harness only: disable the necessary-condition CPU prefilter.
   * Neither setting changes eligibility, paid schedules or model authority. */
  exactInputPrefilter?: false;
  /** Fresh schedules only. Saved roots/children always reconstruct their marker. */
  freshRecordGrouping?: "pending-question-units-v2" | "target-decision-units-v3" | "pending-question-units-v3" | "target-decision-units-v4" | "decision-support-units-v5";
  skippedPackageIDs?: string[];
  revisitReview?: EpicReview;
  firstPending?: boolean;
  /** Invocation-local only, including retries to load immutable historical revisions. */
  cache?: Map<string, Candidate>;
  /** Invocation-local proof results survive the worker's lazy history retries. */
  completedEquivalence?: Map<string, boolean>;
  /** Bounded negative semantic proofs only; never persisted or model authority. */
  semanticRejections?: Map<string, boolean>;
  /** Invocation-local budget survives lazy worker revision requests. Never saved
   * as evidence, and never permits more than four speculative snapshot reads. */
  contentPrefilterRevisions?: Set<number>;
  readContentRevision?: (revision: number) => Project | undefined;
  readEquivalenceRevision?: (revision: number) => Project;
  onPackage?: (examined: number, states: { reviewed: number; waiting: number; blocked: number; pending: number }, blockers: PlanningBlockers) => void;
  onPrepare?: () => void;
  onStageProbe?: (value: { records: number; characters: number; oversized: boolean }) => void;
  onStageReuse?: () => void;
  /** Exact failed packet sizes only; invocation-local, including lazy retries. */
  recordPacketOverflows?: EpicPacketOverflows | false;
  onActivity?: (activity: PlanningActivity) => void;
  contexts?: Map<string, EpicContextCheckpoint>;
  onContext?: (key: string, value: EpicContextCheckpoint, reused: boolean) => void;
  onClosure?: (reused: boolean) => void;
  onEquivalence?: (reused: boolean) => void;
  /** Exact-input-bound root-group receipts. Non-pending tasks only. */
  resolved?: Map<string, EpicPlanningCheckpoint>;
  onResolved?: (key: string, value: EpicPlanningCheckpoint, reused: boolean) => void;
};

/** Keep unanswered questions out of work grouping: they must not displace independent
 * requirements into new, waiting packages after each result publishes. */
function groups(project: Project, records: Record[], size: number): Record[][] {
  const initial = new Set(project.sources.filter((s) => s.kind === "initial").map((s) => s.id));
  const links = (r: Record) => ("statement" in r ? r.sourceIDs : "options" in r ? r.evidenceIDs ?? [] : []).filter((id) => !initial.has(id));
  const remaining = records.filter((r) => !("options" in r)).sort((a, b) => a.id.localeCompare(b.id));
  const batches: Record[][] = [];
  while (remaining.length) {
    const batch = [remaining.shift()!];
    while (batch.length < size && remaining.length) {
      const shared = new Set(batch.flatMap(links));
      const related = remaining.findIndex((r) => links(r).some((id) => shared.has(id)));
      batch.push(remaining.splice(Math.max(0, related), 1)[0]!);
    }
    batches.push(batch);
  }
  // Keep unresolved questions visible as waiting tasks, not new work to re-ask.
  // Linked questions are also loaded as supporting evidence for their real targets.
  return [...batches, ...records.filter((r) => "options" in r).sort((a, b) => a.id.localeCompare(b.id)).map((r) => [r])];
}

type ContextMemo = Pick<EpicPlanningOptions, "contexts" | "onContext" | "cache" | "onStageProbe" | "onStageReuse" | "recordPacketOverflows"> & { projectKeys?: WeakMap<Project, string> };
export function epicReviewContext(project: Project, review: EpicReview, extraIDs: string[] = [], final = false, guardrailIDs?: string[], index?: EvidenceGraph, onPrepare?: () => void, preparation?: ContextPreparationIndex, memo?: ContextMemo): ContextPack {
  if (review.contextPolicy === "staged-records-v4" || review.contextPolicy === "staged-dense-records-v5") {
    if (extraIDs.length) throw new Error("Record-staged question review does not authorize extra loads.");
    const planned = recordStagedReview(project, review, onPrepare, preparation, memo);
    const selected = guardrailIDs ?? review.guardrailBatches?.[0];
    const batch = planned.review.guardrailBatches!.findIndex((ids) => JSON.stringify(ids) === JSON.stringify(selected));
    if (batch < 0) throw new Error("Record-staged context requires its canonical exact batch.");
    return planned.contexts[batch]!;
  }
  if (!memo?.contexts) return computeEpicReviewContext(project, review, extraIDs, final, guardrailIDs, index, onPrepare, preparation);
  const projectKey = memo.projectKeys?.get(project) ?? epicPlanningProjectKey(project);
  memo.projectKeys?.set(project, projectKey);
  const key = hash(["epic-context-computation-v2", projectKey, review, extraIDs, final, guardrailIDs]);
  const legacyKey = hash(["epic-context-computation-v1", project.id, project.revision, review, extraIDs, final, guardrailIDs]);
  const cached = memo.contexts.get(key) ?? memo.contexts.get(legacyKey);
  if (cached) {
    if (cached.outcome !== "context" && cached.outcome !== "budget") throw new Error("Invalid context computation checkpoint.");
    rememberEpicContext(memo.contexts, key, cached);
    memo.onContext?.(key, cached, true);
    if (cached.outcome === "context") {
      const context = structuredClone(cached.context);
      context.manifest.revision = project.revision;
      (context.data as { revision: number }).revision = project.revision;
      context.manifest.epicReview = review; // Restore the live identity alias used by cold construction.
      return context;
    }
    const error = new ContextBudgetError({ ...structuredClone(cached.manifest), revision: project.revision }); error.message = cached.message; throw error;
  }
  const remember = (value: EpicContextCheckpoint) => {
    const copy = structuredClone(value);
    rememberEpicContext(memo.contexts!, key, copy);
    memo.onContext?.(key, copy, false);
  };
  let context: ContextPack;
  try { context = computeEpicReviewContext(project, review, extraIDs, final, guardrailIDs, index, onPrepare, preparation); }
  catch (error) {
    if (error instanceof ContextBudgetError) remember({ format: 1, outcome: "budget", manifest: error.manifest, message: error.message });
    throw error;
  }
  remember({ format: 1, outcome: "context", context });
  return context;
}

function computeEpicReviewContext(project: Project, review: EpicReview, extraIDs: string[], final: boolean, guardrailIDs?: string[], index?: EvidenceGraph, onPrepare?: () => void, preparation?: ContextPreparationIndex): ContextPack {
  if (isStagedPolicy(review.contextPolicy) && !guardrailIDs) guardrailIDs = review.guardrailBatches![0]!;
  const optimized = !!review.contextPolicy;
  const currentSpecification = review.contextPolicy === "current-spec-v1" || review.contextPolicy === "staged-current-spec-v3";
  const graph = currentSpecification ? index ?? evidenceGraph(project) : undefined;
  const task = { focusEpicID: review.epicID, requiredEpicIDs: review.epicIDs,
    recordIDs: [...new Set([...review.recordIDs, ...extraIDs])], isolatedTask: true, gapExploration: true,
    supportingRecordIDs: project.questions.filter((q) => q.status !== "retired" && q.evidenceIDs?.some((id) => review.recordIDs.includes(id))).map((q) => q.id),
    expandMandatory: true, ...(guardrailIDs ? { stagedGuardrailIDs: guardrailIDs } : {}) };
  const prepare = (deferredWorkspace = false, compactReviewSnapshots = false, compactWorkflowInstructions = false): ContextPack => {
    onPrepare?.();
    const context = planContext(project, { ...task, ...(deferredWorkspace ? { deferWorkspaceEvidence: true } : {}),
      ...(compactReviewSnapshots ? { compactReviewSnapshots: true } : {}),
      ...(compactWorkflowInstructions ? { compactWorkflowInstructions: true } : {}),
      ...(optimized ? { preferCompactEvidence: true } : {}),
      ...(currentSpecification ? { currentSpecification: true } : {}) }, graph, preparation);
    // No project-wide search. Deferred links grant navigation, not evidence authority.
    context.manifest.epicReview = review;
    context.data = { ...(context.data as object),
      retiredQuestionGuidance: project.questions.filter((q) => q.status === "retired" && context.manifest.epicIDs?.includes(q.epicID)).slice(-20).map((q) => ({ text: q.text, reason: q.retirementReason })),
      epicWorkflowReview: {
        kind: review.kind, recordIDs: review.recordIDs, epicIDs: review.epicIDs,
        instruction: compactWorkflowInstructions
          ? "Review this candidate workflow across actors, entry conditions, normal steps, state/data, permissions, failures/recovery and observable acceptance boundaries together; boundary packages also inspect declared dependencies/hand-offs. Preserve human decisions, avoid duplicate questions and separate proposals from approved behavior. Return consequential evidence-backed gaps or empty proposals. No generic cleanup, exhaustive-coverage or verified-implementation claims; omitted history is not reviewed."
          : "Review these detailed records together as a candidate workflow package. Walk through actors, entry conditions, normal steps, state/data changes, permissions, failures/recovery and observable acceptance boundaries in ONE pass. For boundary packages inspect the displayed epic dependency and hand-off contracts. These locally grouped records are not proof of a complete workflow or exhaustive cross-epic coverage. Respect exact human decisions, avoid duplicate questions and distinguish proposals from approved behavior. Other packages/history have not been reviewed. Do not perform generic wording cleanup. Return only consequential evidence-backed gaps, or empty proposals when none are found. Never claim completeness or verified implementation.",
        evidence: compactWorkflowInstructions
          ? "Cite detailed included evidence only, never navigation previews or unread files. Unknown intended behavior can support questions without code claims. If needed, request ONE retrieveEvidence batch of up to eight displayed unseen IDs, then final analysis or reviewBlocked with a specific reason. No search/paging, second load or human-constraint truncation. finalResponseRequired forbids further loads."
          : deferredWorkspace
          ? "Exact requirement wording, acceptance scenarios and mandatory human decisions are loaded. Static workspace file contents may be deferred; their IDs and compact requirement previews are navigation only, not reviewed evidence. Ask about unknown intended behavior using detailed requirements, without claiming unseen code behavior. If exact file facts are necessary, request ONE batch of up to eight displayed unseen IDs through retrieveEvidence. The next response must be final analysis or reviewBlocked with a specific missing-evidence reason. No search/paging or second load is available. Cite only detailed included records; never truncate human constraints or infer preferences from previews."
          : "The app prepared exact linked evidence before this request. Indexed labels are navigation only; do not cite them. No search/paging is available. If necessary, request ONE batch of up to eight displayed unseen IDs through retrieveEvidence. The next response must be final analysis or reviewBlocked with a specific missing-evidence reason; no second navigation is allowed. If the evidence is unavailable or insufficient, return ONLY {reviewBlocked:{reason:string}}, not unsupported proposals. Human constraints may not be truncated.",
        finalResponseRequired: final,
        ...(guardrailIDs ? { staged: "This is one exact decision batch. Proposals are drafts until separate checks against EVERY batch finish. Omitted decisions are not unknown preferences. No search or extra loads in staged review; return reviewBlocked for indispensable missing facts." } : {}),
      } };
    context.manifest.characters = JSON.stringify(context.data).length;
    context.manifest.sectionCharacters = Object.fromEntries(Object.entries(context.data as object).map(([key, value]) => [key, JSON.stringify(value).length]));
    if (context.manifest.characters > context.manifest.budget) context.manifest.budget = 96000;
    if (context.manifest.characters > 96000) throw new ContextBudgetError(context.manifest);
    if (optimized) {
      const characters = context.manifest.characters, headroom = epicContextLimit - characters;
      context.manifest.epicContextBudget = { format: 1, target: epicContextTarget, hardLimit: epicContextLimit,
        characters, headroom, evidenceReserve: Math.min(24000, headroom), aboveTarget: characters > epicContextTarget };
      context.manifest.selectionReason += characters > epicContextTarget
        ? " Mandatory exact evidence exceeds the 72,000-character target; reduced headroom is explicit, not a completeness claim."
        : " Complete workflow context meets the 72,000-character target, retaining at least 24,000 characters for evidence growth.";
    }
    return context;
  };
  if (optimized) {
    // Compress known generated metadata and canonical approvals before splitting.
    // Prefer full files when they fit the soft target; otherwise defer static
    // motivation, never human constraints or explicitly requested extra IDs.
    const snapshots = project.sources.some((s) => s.kind === "confirmation" || s.kind === "rejection");
    const smallest = (deferred: boolean) => {
      let best: ContextPack | undefined, overflow: ContextBudgetError | undefined;
      for (const snapshotReferences of snapshots ? [false, true] : [false]) {
        try {
          const candidate = prepare(deferred, snapshotReferences, true);
          if (!best || candidate.manifest.characters < best.manifest.characters) best = candidate;
        } catch (error) { if (!(error instanceof ContextBudgetError)) throw error; overflow = error; }
      }
      if (!best) throw overflow!;
      return best;
    };
    if (guardrailIDs) return smallest(true);
    let full: ContextPack | undefined, fullOverflow: ContextBudgetError | undefined;
    try { full = smallest(false); }
    catch (error) { if (!(error instanceof ContextBudgetError)) throw error; fullOverflow = error; }
    if (full && full.manifest.characters <= epicContextTarget) return full;
    const included = new Set(full?.manifest.includedIDs ?? fullOverflow!.manifest.includedIDs);
    if (!project.sources.some((s) => s.kind === "workspace" && included.has(s.id) && !task.recordIDs.includes(s.id))) {
      // A human-only package cannot benefit from file deferral. Avoid repeating
      // expensive compaction on identical mandatory evidence for every target.
      if (full) return full;
      throw fullOverflow!;
    }
    try {
      const deferred = smallest(true);
      return !full || deferred.manifest.characters < full.manifest.characters ? deferred : full;
    } catch (error) {
      if (!(error instanceof ContextBudgetError) || !full) throw error;
      return full;
    }
  }
  try { return prepare(); }
  catch (error) {
    if (!(error instanceof ContextBudgetError) || review.recordIDs.length > (review.kind === "boundary" ? 2 : 1)) throw error;
    // Split as before first, preserving existing package/check identities. At the
    // minimum package only, defer static file motivation, never human decisions.
    // Explicit extraIDs stay pinned, so an oversized exact load still blocks.
    try { return prepare(true); }
    catch (deferredError) {
      if (!(deferredError instanceof ContextBudgetError)) throw deferredError;
      try { return prepare(true, true); }
      catch (snapshotError) {
        if (!(snapshotError instanceof ContextBudgetError)) throw snapshotError;
        return prepare(true, true, true);
      }
    }
  }
}

/** Deterministic exact seed partition. Evidence links remain indivisible, never sliced or summarized. */
class StagedBudgetError extends ContextBudgetError {
  constructor(readonly stage: "target" | "seed", manifest: ContextPack["manifest"], message?: string) {
    super(manifest); if (message !== undefined) this.message = message;
  }
}
class StagedBatchLimitError extends Error {
  constructor() { super("Staged review needs more than sixteen exact decision batches; narrow the project/dependency scope. No evidence was dropped."); }
}
export function stagedEpicReview(project: Project, base: EpicReview, onPrepare?: () => void, preparation?: ContextPreparationIndex, memo?: ContextMemo): { review: EpicReview; contexts: ContextPack[] } {
  if (base.contextPolicy === "staged-records-v4" || base.contextPolicy === "staged-dense-records-v5") return recordStagedReview(project, base, onPrepare, preparation, memo);
  const policy = isStagedPolicy(base.contextPolicy) ? base.contextPolicy : "staged-guardrails-v1";
  const review: EpicReview = { ...base, contextPolicy: policy, guardrailBatches: [] };
  const headroom = policy !== "staged-guardrails-v1";
  const limit = headroom ? 96000 : 54000;
  const size = (context: ContextPack) => headroom ? reservedStageCharacters(context) : context.manifest.characters;
  const oversized = (context: ContextPack, characters: number) => {
    if (!headroom) return new ContextBudgetError({ ...context.manifest, budget: limit });
    const manifest = { ...context.manifest, characters, budget: limit,
      sectionCharacters: { ...context.manifest.sectionCharacters, stagedEnvelopeReserve: characters - context.manifest.characters },
      selectionReason: `${context.manifest.selectionReason} Includes the full ${epicDraftLimit(context).toLocaleString("en-US")}-character draft reserve and largest stage envelope.` };
    delete manifest.epicContextBudget;
    const error = new ContextBudgetError(manifest);
    error.message = `Staged headroom review cannot fit exact evidence plus the ${epicDraftLimit(context).toLocaleString("en-US")}-character draft reserve and stage instructions. ${error.message}`;
    return error;
  };
  // The exact target must fit even with no optional decision seeds. Prove this
  // before constructing the potentially much larger full-area seed catalog.
  try {
    const target = epicReviewContext(project, review, [], true, [], undefined, onPrepare, preparation, memo);
    const characters = size(target);
    if (characters > limit) throw oversized(target, characters);
  } catch (error) {
    if (!(error instanceof ContextBudgetError)) throw error;
    throw new StagedBudgetError("target", error.manifest, error.message);
  }
  const plain = { ...base, contextPolicy: policy === "staged-current-spec-v3" ? "current-spec-v1" as const : "headroom-v1" as const }; delete plain.guardrailBatches;
  let manifest: ContextPack["manifest"];
  try { manifest = epicReviewContext(project, plain, [], false, undefined, undefined, onPrepare, preparation, memo).manifest; }
  catch (error) { if (!(error instanceof ContextBudgetError)) throw error; manifest = error.manifest; }
  const workspaces = new Set(project.sources.filter((s) => s.kind === "workspace").map((s) => s.id));
  const roots = manifest.includedIDs.filter((id) => !workspaces.has(id) && !base.recordIDs.includes(id)).sort();
  const contexts: ContextPack[] = [];
  const split = (ids: string[]) => {
    let context: ContextPack | undefined, overflow: ContextBudgetError | undefined;
    try { context = epicReviewContext(project, review, [], true, ids, undefined, onPrepare, preparation, memo); }
    catch (error) { if (!(error instanceof ContextBudgetError)) throw error; overflow = error; }
    // V1 keeps its original base gate; v2 measures the full draft/envelope reserve.
    const characters = context ? size(context) : Infinity;
    if ((!context || characters > limit) && ids.length > 1) {
      const middle = Math.ceil(ids.length / 2); split(ids.slice(0, middle)); split(ids.slice(middle)); return;
    }
    if (!context || characters > limit) {
      const error = overflow ?? oversized(context!, characters);
      throw new StagedBudgetError("seed", error.manifest, error.message);
    }
    if (contexts.length >= 16) throw new StagedBatchLimitError();
    review.guardrailBatches!.push(ids); contexts.push(context);
  };
  split(roots);
  return { review: epicReviewSchema.parse(review), contexts };
}

/** Last-resort QUESTIONS ONLY protocol. Preserve the original mandatory evidence
 * union, but do not re-close each decision seed back into an indivisible chain.
 * Every exact record is read and every surviving proposal checked in all batches. */
function recordStagedReview(project: Project, base: EpicReview, onPrepare?: () => void, preparation?: ContextPreparationIndex, memo?: ContextMemo) {
  if (!memo?.cache) return computeRecordStagedReview(project, base, onPrepare, preparation, memo);
  const projectKey = memo.projectKeys?.get(project) ?? epicPlanningProjectKey(project);
  memo.projectKeys?.set(project, projectKey);
  // Invocation-local exact computation only. Keep the actual revision as well
  // as all material; returning a layout must never rebase model-visible bytes.
  const key = hash(["record-staged-layout-v1", projectKey, project.revision, base]);
  const cached = memo.cache.get(key);
  if (cached?.batches) return { review: structuredClone(cached.review), contexts: structuredClone(cached.batches) };
  const planned = computeRecordStagedReview(project, base, onPrepare, preparation, memo);
  rememberCandidate(memo.cache, key, structuredClone({ review: planned.review, batches: planned.contexts }));
  return planned;
}

function recordStagedEvidence(project: Project, base: EpicReview, onPrepare?: () => void, preparation?: ContextPreparationIndex, memo?: ContextMemo) {
  const unitIDs = base.recordGrouping === "decision-support-units-v5" ? requirementDecisionUnitIndex(project) : questionAnswerUnitIndex(project);
  const pinPending = ["pending-question-units-v2", "pending-question-units-v3", "target-decision-units-v3", "target-decision-units-v4", "decision-support-units-v5"].includes(base.recordGrouping ?? "");
  const plain = { ...base, contextPolicy: "current-spec-v1" as const }; delete plain.guardrailBatches;
  delete plain.recordGrouping;
  let original: ContextPack["manifest"];
  try { original = epicReviewContext(project, plain, [], false, undefined, undefined, onPrepare, preparation, memo).manifest; }
  catch (error) { if (!(error instanceof ContextBudgetError)) throw error; original = error.manifest; }
  const ids = new Set([...original.includedIDs, ...original.decisionProjection?.omittedReviewSourceIDs ?? [],
    ...original.decisionProjection?.projectedReceiptSourceIDs ?? []]);
  if (pinPending)
    for (const id of unitIDs(pendingQuestionIDs(project, base, ids))) ids.add(id);
  const requiredFiles = new Set([...original.includedIDs, ...base.recordIDs]);
  const graph = preparation?.graph ?? evidenceGraph(project);
  // Restore exact human provenance hidden only by canonical review projection.
  // Static-file deferral stays explicit and identical to the existing protocol.
  const closed = graph.close(ids, (edge) => {
    const record = graph.records.get(edge.to);
    return !(record && "kind" in record && record.kind === "workspace") || requiredFiles.has(edge.to);
  });
  if (closed.missingIDs.length) throw new Error("Record-staged review has missing mandatory evidence; no record was omitted.");
  const records = (["sources", "questions", "requirements", "research"] as const).flatMap((field) => project[field].filter((r) => ids.has(r.id)).map((record) => ({ field, record })));
  if (records.length !== ids.size) throw new Error("Record-staged review cannot reconstruct every mandatory record.");
  const pins = new Set([...base.recordIDs, ...project.sources.filter((s) => s.kind === "initial" && ids.has(s.id)).map((s) => s.id),
    ...(pinPending ? project.questions.filter(q => q.status === "pending" && ids.has(q.id)).map(q => q.id) : [])]);
  return { unitIDs, original, ids, records, pins, graph };
}

function computeRecordStagedReview(project: Project, base: EpicReview, onPrepare?: () => void, preparation?: ContextPreparationIndex, memo?: ContextMemo) {
  const { unitIDs, original, ids, records, pins, graph } = recordStagedEvidence(project, base, onPrepare, preparation, memo);
  const dense = base.contextPolicy === "staged-dense-records-v5";
  const review: EpicReview = { ...base, contextPolicy: dense ? "staged-dense-records-v5" : "staged-records-v4", guardrailBatches: [] };
  // V4 and dense V5 use byte-identical record data and the same 8k reserve for
  // identical detailed originals. Grouping/order decide WHICH packet is probed,
  // not its wire body. Never share with the earlier closure-based protocols.
  const overflows = memo?.recordPacketOverflows || undefined;
  const packetBasis = overflows ? hash(["record-packet-8k-v1", memo?.projectKeys?.get(project) ?? epicPlanningProjectKey(project),
    project.revision, base.epicID, base.epicIDs, base.kind, base.recordIDs, original.epicIDs]) : undefined;
  const render = (seeds: string[]): ContextPack => {
    const included = new Set([...pins, ...seeds]);
    if (base.recordGrouping) for (const id of unitIDs(included)) {
      if (!ids.has(id)) throw new Error("Question/answer grouping cannot omit an original linked record.");
      included.add(id);
    }
    const selected = records.filter(r => included.has(r.record.id));
    const packetKey = packetBasis && hash([packetBasis, selected.map(r => r.record.id)]);
    const failed = packetKey ? overflows?.get(packetKey) : undefined;
    const overflow = (characters: number, sectionCharacters: { [key: string]: number }) => new ContextBudgetError({
      revision: project.revision, focusEpicID: review.epicID, characters, budget: 96000,
      includedIDs: selected.map(r => r.record.id), omittedIDs: [...ids].filter(id => !included.has(id)),
      epicIDs: original.epicIDs, partial: true, isolatedTask: true, taskRecordIDs: review.recordIDs, epicReview: review,
      sectionCharacters: { ...sectionCharacters },
      selectionReason: "Questions-only record-staged fallback. Every original mandatory record and restored exact human provenance is assigned to an explicit read/check batch. No linked record is assumed reviewed or used as authority when absent. No constraints are truncated and no requirements or approvals may publish.",
    }, selected.map(r => ({ id: r.record.id, kind: "kind" in r.record ? `source/${r.record.kind}` : r.field, characters: JSON.stringify(r.record).length })));
    if (failed) { memo?.onStageReuse?.(); throw overflow(failed.characters, failed.sections); }
    onPrepare?.();
    const data = { id: project.id, name: project.name, revision: project.revision, focusEpicID: review.epicID, partial: true,
      taskRecordIDs: review.recordIDs, goals: project.goals, actors: project.actors, assumptions: project.assumptions,
      projectOrigin: project.origin ?? null,
      focusedEpics: project.epics.filter((e) => original.epicIDs?.includes(e.id)),
      pendingOrganization: project.organizationReviews.filter((r) => r.status === "pending"),
      deferredGapEvidence: { explanation: "Linked workspace records absent from this batch are unread navigation, not file facts or human preferences. Existing static-file deferral is unchanged. This questions-only protocol cannot load extra evidence: return reviewBlocked if a safe comparison requires an unavailable file. Never claim the files were checked." },
      ...Object.fromEntries((["sources", "questions", "requirements", "research"] as const).map((field) => [field, records.filter((r) => r.field === field && included.has(r.record.id)).map((r) => r.record)])),
      epicWorkflowReview: { kind: review.kind, recordIDs: review.recordIDs, epicIDs: review.epicIDs, finalResponseRequired: true,
        instruction: "QUESTIONS ONLY exact-record fallback. The full mandatory evidence union is distributed across saved batches; links are navigation, not evidence detailed here. Exact targets and initial human input are repeated. Other linked sources, answers, confirmations and dependency constraints are read and checked separately, not dropped or assumed reviewed. Return consequential gap questions only; requirements and unrelated arrays must be empty. Do not infer missing choices from an omitted linked record. A human answer without its question, or a confirmation without its target, is insufficient to invent intent. If an indispensable comparison cannot be made safely, return reviewBlocked. Proposals remain untrusted drafts until every original record batch has independently checked them. No edits, research, loads, approval, completeness or implementation claims." },
    };
    // Encoders are pure: reuse the measured size of the representation actually
    // adopted instead of serializing that same growing packet again per encoder.
    let wire: unknown = data, wireCharacters = JSON.stringify(data).length;
    for (const encode of [shareRepeatedText, shareRepeatedIdentifiers, shareRecordStructure]) {
      const next = encode(wire).data, nextCharacters = JSON.stringify(next).length;
      if (nextCharacters < wireCharacters) { wire = next; wireCharacters = nextCharacters; }
    }
    const context: ContextPack = { data: wire, manifest: { revision: project.revision, focusEpicID: review.epicID,
      characters: wireCharacters, budget: 96000, includedIDs: records.filter((r) => included.has(r.record.id)).map((r) => r.record.id),
      omittedIDs: [...ids].filter((id) => !included.has(id)), epicIDs: original.epicIDs, partial: true, isolatedTask: true,
      taskRecordIDs: review.recordIDs, epicReview: review,
      sectionCharacters: Object.fromEntries(Object.entries(data).map(([key, value]) => [key, JSON.stringify(value).length])),
      selectionReason: "Questions-only record-staged fallback. Every original mandatory record and restored exact human provenance is assigned to an explicit read/check batch. No linked record is assumed reviewed or used as authority when absent. No constraints are truncated and no requirements or approvals may publish." } };
    const size = reservedStageCharacters(context);
    memo?.onStageProbe?.({ records: context.manifest.includedIDs.length,
      characters: ["sources", "questions", "requirements", "research"].reduce((sum, field) => sum + context.manifest.sectionCharacters![field]!, 0),
      oversized: size > 96000 });
    if (size > 96000) {
      if (packetKey) overflows?.set(packetKey, size, context.manifest.sectionCharacters!);
      throw overflow(size, context.manifest.sectionCharacters!);
    }
    return context;
  };
  try { render([]); } catch (error) { if (!(error instanceof ContextBudgetError)) throw error; throw new StagedBudgetError("target", error.manifest, error.message); }
  const contexts: ContextPack[] = [];
  let ordered = records.filter((r) => !pins.has(r.record.id)).sort((a, b) => a.record.id.localeCompare(b.record.id));
  if (["target-decision-units-v3", "target-decision-units-v4", "decision-support-units-v5"].includes(base.recordGrouping ?? "")) {
    // Front-load exact target provenance and its saved decisions, not random IDs.
    // This is selection only: retain the full mandatory union and all checks.
    const related = new Set(base.recordIDs);
    for (const id of base.recordIDs) for (const dependent of graph.dependents(id)) related.add(dependent);
    for (const id of unitIDs(related)) related.add(id);
    const decisions = new Set(related);
    graph.close(related);
    const rank = (r: typeof ordered[number]) => decisions.has(r.record.id) ? 0 : related.has(r.record.id) ? 1
      : base.epicIDs.includes(r.record.epicID) && r.field === "sources" ? 2
      : base.epicIDs.includes(r.record.epicID) ? 3 : 4;
    ordered.sort((a, b) => rank(a) - rank(b) || a.record.id.localeCompare(b.record.id));
    // Search over indivisible decision units, not each member independently.
    // render() expands the exact unit; scheduling its other members again only
    // repeats paid evidence and expensive prefix-packing work.
    const assigned = new Set(unitIDs(pins));
    ordered = ordered.filter(({ record }) => {
      if (assigned.has(record.id)) return false;
      assigned.add(record.id);
      for (const id of unitIDs([record.id])) assigned.add(id);
      return true;
    });
  }
  if (dense) {
    // Actual encoded input plus the unchanged full draft/envelope reserve.
    // Binary search avoids rendering every growing prefix of a large project.
    let offset = 0;
    while (offset < ordered.length || !contexts.length) {
      let low = offset + 1, high = ordered.length, best: ContextPack | undefined, end = offset;
      if (["target-decision-units-v4", "pending-question-units-v3", "decision-support-units-v5"].includes(base.recordGrouping ?? "")) {
        // Fresh-only bounded growth: do not repeatedly encode half the entire
        // remaining project to discover a page-sized prefix. A failed singleton
        // still takes the historical full search: lossless encodings need not be
        // monotonic, so a larger packet can sometimes compress better.
        let width = 1;
        while (offset < ordered.length) {
          const next = Math.min(offset + width, ordered.length);
          try {
            const context = render(ordered.slice(offset, next).map(r => r.record.id));
            best = context; end = next; low = next + 1;
          } catch (error) {
            if (!(error instanceof ContextBudgetError)) throw error;
            if (best) high = next - 1;
            break;
          }
          if (next === ordered.length) break;
          width *= 2;
        }
      }
      while (low <= high) {
        const middle = Math.floor((low + high) / 2);
        try { const context = render(ordered.slice(offset, middle).map(r => r.record.id)); best = context; end = middle; low = middle + 1; }
        catch (error) { if (!(error instanceof ContextBudgetError)) throw error; high = middle - 1; }
      }
      if (!best) {
        try { best = render(ordered.slice(offset, offset + 1).map(r => r.record.id)); end = Math.min(offset + 1, ordered.length); }
        catch (error) { if (!(error instanceof ContextBudgetError)) throw error; throw new StagedBudgetError("seed", error.manifest, error.message); }
      }
      if (contexts.length >= 16) throw new StagedBatchLimitError();
      review.guardrailBatches!.push(ordered.slice(offset, end).map(r => r.record.id)); contexts.push(best); offset = end;
    }
    return { review: epicReviewSchema.parse(review), contexts };
  }
  const split = (seeds: string[]) => {
    let context: ContextPack;
    try { context = render(seeds); }
    catch (error) {
      if (!(error instanceof ContextBudgetError)) throw error;
      if (seeds.length < 2) throw new StagedBudgetError("seed", error.manifest, error.message);
      const middle = Math.ceil(seeds.length / 2); split(seeds.slice(0, middle)); split(seeds.slice(middle)); return;
    }
    if (contexts.length >= 16) throw new StagedBatchLimitError();
    review.guardrailBatches!.push(seeds); contexts.push(context);
  };
  // Cheap raw-size grouping avoids repeatedly rendering the full closure.
  let seeds: string[] = [], bytes = 0;
  for (const { record } of records.filter((r) => !pins.has(r.record.id)).sort((a, b) => a.record.id.localeCompare(b.record.id))) {
    const size = JSON.stringify(record).length;
    if (seeds.length && bytes + size > 50000) { split(seeds); seeds = []; bytes = 0; }
    seeds.push(record.id); bytes += size;
  }
  if (seeds.length || !contexts.length) split(seeds);
  return { review: epicReviewSchema.parse(review), contexts };
}

export function epicReviewBatches(project: Project, review: EpicReview, onPrepare?: () => void): ContextPack[] {
  if (review.contextPolicy === "staged-records-v4" || review.contextPolicy === "staged-dense-records-v5") return recordStagedReview(project, review, onPrepare).contexts;
  return isStagedPolicy(review.contextPolicy)
    ? review.guardrailBatches!.map((ids) => epicReviewContext(project, review, [], true, ids)) : [epicReviewContext(project, review)];
}
export const epicBatchKey = (contexts: ContextPack[]) => hash(contexts.map((c) => retrievalEvidenceBasis(c).key));

/** Explicit epic selection or deterministic epic-by-epic order; workflow packages precede boundary passes. */
export function planEpicReview(project: Project, jobs: Job[], focusEpicID?: string, submissions: Submission[] = [], readRevision?: (revision: number) => Project, options: EpicPlanningOptions = {}) {
  let activity: PlanningActivity = "catalog";
  options.onActivity?.(activity);
  const during = <T>(next: PlanningActivity, work: () => T): T => {
    const previous = activity; activity = next; options.onActivity?.(activity);
    try { return work(); } finally { activity = previous; options.onActivity?.(activity); }
  };
  const active = project.epics.filter((e) => !e.archived);
  if (focusEpicID && !active.some((e) => e.id === focusEpicID)) throw new Error("Focused epic does not exist.");
  // This index lives only for this synchronous plan, never across project mutations.
  const graph = evidenceGraph(project);
  const preparation = contextPreparationIndex(project, graph, options.onClosure);
  const contextMemo: ContextMemo = { contexts: options.contexts, onContext: options.onContext, cache: options.cache,
    onStageProbe: options.onStageProbe, onStageReuse: options.onStageReuse,
    recordPacketOverflows: options.recordPacketOverflows ?? new EpicPacketOverflows(), projectKeys: new WeakMap() };
  const currentProjectKey = options.contexts ? epicPlanningProjectKey(project) : undefined;
  let exactProjectKey: string | undefined;
  if (currentProjectKey) contextMemo.projectKeys!.set(project, currentProjectKey);
  const evidence = gapEvidence(project, graph);
  // Semantic inputs do not depend on the packing policy. Historical fallback
  // probes and child retries must not hash the same exact guardrails per policy.
  // Keep only bounded digests; immutable source snapshots are weakly held.
  const semanticInputs = new WeakMap<Project, { graph: EvidenceGraph; evidence: ReturnType<typeof gapEvidence>; keys: Map<string, string> }>();
  semanticInputs.set(project, { graph, evidence, keys: new Map() });
  const semanticSource = (source: Project) => {
    let memo = semanticInputs.get(source);
    if (!memo) {
      const graph = evidenceGraph(source);
      memo = { graph, evidence: gapEvidence(source, graph), keys: new Map() }; semanticInputs.set(source, memo);
    }
    return memo;
  };
  const semanticInput = (source: Project, epicID: string, epicIDs: string[], kind: EpicReview["kind"], records: Record[]) => {
    const memo = semanticSource(source);
    const key = hash([epicID, epicIDs, kind, records.map(r => r.id).sort()]);
    const saved = memo.keys.get(key); if (saved) return saved;
    const value = hash({ version: "epic-workflow-v1", kind, epicIDs,
      evidence: records.map(r => [r.id, memo.evidence(kind === "workflow" ? { ...r, epicID } : r).inputKey]).sort(),
      epics: source.epics.filter(e => epicIDs.includes(e.id)).map(e => ({ id: e.id, purpose: e.purpose, dependencies: e.dependencies })),
      research: source.research.filter(r => epicIDs.includes(r.epicID)) });
    memo.keys.set(key, value);
    while (memo.keys.size > 256) memo.keys.delete(memo.keys.keys().next().value!);
    return value;
  };
  const packedInput = (semantic: string, exact: string, policy: EpicReview) => hash({ semantic, exact,
    ...(policy.recordGrouping ? { recordGrouping: policy.recordGrouping } : {}),
    ...(["staged-headroom-v2", "staged-current-spec-v3", "staged-records-v4", "staged-dense-records-v5"].includes(policy.contextPolicy ?? "")
      ? { contextPolicy: policy.contextPolicy } : {}) });
  const requirementIDs = new Set(project.requirements.map((r) => r.id));
  const tasks: EpicReviewTask[] = [];
  const blockerSummary = (): PlanningBlockers => {
    const result: PlanningBlockers = { contextLimit: 0, stagedTarget: 0, stagedSeed: 0, stageLimit: 0,
      savedBlocker: 0, attemptLimit: 0, unknown: 0, largestCharacters: null, smallestBudget: null };
    const fields = { "context-limit": "contextLimit", "staged-target": "stagedTarget", "staged-seed": "stagedSeed",
      "stage-limit": "stageLimit", "saved-blocker": "savedBlocker", "attempt-limit": "attemptLimit" } as const;
    for (const task of tasks) if (task.state === "blocked") {
      if (!task.blocker) { result.unknown++; continue; }
      result[fields[task.blocker.kind]]++;
      if (task.blocker.characters !== undefined) result.largestCharacters = Math.max(result.largestCharacters ?? 0, task.blocker.characters);
      if (task.blocker.budget !== undefined) result.smallestBudget = Math.min(result.smallestBudget ?? Infinity, task.blocker.budget);
    }
    return result;
  };
  const reportProgress = () => options.onPackage?.(tasks.length, {
    reviewed: tasks.filter((t) => t.state === "reviewed").length, waiting: tasks.filter((t) => t.state === "waiting").length,
    blocked: tasks.filter((t) => t.state === "blocked").length, pending: tasks.filter((t) => t.state === "pending").length,
  }, blockerSummary());
  const planningDecisions = { newPackage: 0, noCompatibleSavedPackage: 0, compatibleSavedPackage: 0 };
  const scheduledPackageIDs = new Set<string>();
  const scheduledGroupKeys = new Set<string>();
  const recordsFor = (id: string): Record[] => [...project.requirements.filter((r) => r.status !== "rejected"),
    ...project.questions.filter((q) => q.status !== "retired" && q.status !== "answered"),
    ...project.sources.filter((s) => s.kind === "note")].filter((r) => r.epicID === id);
  let foundPending = false;
  const candidates = options.cache ?? new Map<string, Candidate>();
  const build = (epicID: string, epicIDs: string[], kind: EpicReview["kind"], records: Record[], contextPolicy?: EpicReview["contextPolicy"], recordGrouping?: EpicReview["recordGrouping"]): Candidate => {
    const recordIDs = records.map((r) => r.id).sort();
    const cacheKey = JSON.stringify([epicID, epicIDs, kind, recordIDs, contextPolicy, recordGrouping]);
    const cached = candidates.get(cacheKey); if (cached) return cached;
    let review = epicReviewSchema.parse({ format: 1, epicID, epicIDs, kind, recordIDs,
      ...(contextPolicy && (!isStagedPolicy(contextPolicy) || recordGrouping) ? { contextPolicy } : {}),
      ...(recordGrouping ? { recordGrouping, guardrailBatches: [[]] } : {}),
      packageID: hash({ kind, epicIDs, recordIDs }),
      inputKey: semanticInput(project, epicID, epicIDs, kind, records) });
    let context: ContextPack | undefined, batches: ContextPack[] | undefined, batchKey: string | undefined, error: ContextBudgetError | undefined, batchLimit: StagedBatchLimitError | undefined;
    // Failed candidate policies are small deterministic local results. Retaining
    // them avoids replaying an entire >16-batch partition before reaching the
    // unfinished sibling on explicit retry. Never cache a pending model package.
    const failureKey = hash(["epic-candidate-failure-v1", currentProjectKey, epicID, epicIDs, kind, recordIDs, contextPolicy, ...(recordGrouping ? [recordGrouping] : [])]);
    const savedFailure = options.contexts?.get(failureKey);
    if (savedFailure?.outcome === "planning-failure") {
      options.onContext?.(failureKey, savedFailure, true);
      if (savedFailure.kind === "stage-limit") batchLimit = new StagedBatchLimitError();
      else {
        const manifest = { ...structuredClone(savedFailure.manifest!), revision: project.revision };
        error = savedFailure.kind === "context" ? new ContextBudgetError(manifest)
          : new StagedBudgetError(savedFailure.kind, manifest);
        error.message = savedFailure.message;
      }
      const candidate = { review, error, batchLimit }; rememberCandidate(candidates, cacheKey, candidate); return candidate;
    }
    // This caches only deterministic packing, never pending model authority.
    // The full exact project key includes revision and every planning input.
    // Hash the full immutable input once, not once per historical policy/subtree.
    // This disposable cache namespace does not alter any paid context identity.
    const stagedKey = options.contexts && isStagedPolicy(contextPolicy)
      ? hash(["exact-staged-bundle-v2", exactProjectKey ??= digestJSONArray([project]), review, contextPolicy, 96000, 8000]) : "";
    const savedStaged = options.contexts?.get(stagedKey);
    if (isStagedPolicy(contextPolicy) && savedStaged?.outcome === "staged") {
      options.onContext?.(stagedKey, savedStaged, true);
      const copied = structuredClone(savedStaged);
      for (const batch of copied.contexts) batch.manifest.epicReview = copied.review;
      const candidate = { review: copied.review, context: copied.contexts[0]!, batches: copied.contexts, batchKey: epicBatchKey(copied.contexts) };
      rememberCandidate(candidates, cacheKey, candidate); return candidate;
    }
    try {
      const staged = isStagedPolicy(contextPolicy) ? during(activity === "saved-policy" ? "saved-policy" : "staging",
        () => stagedEpicReview(project, { ...review, contextPolicy }, options.onPrepare, preparation, contextMemo)) : undefined;
      if (staged) review = staged.review;
      batches = staged?.contexts;
      batchKey = batches ? epicBatchKey(batches) : undefined;
      context = batches?.[0] ?? epicReviewContext(project, review, [], false, undefined, graph, options.onPrepare, preparation, contextMemo);
      const withoutIdentity = { ...context, manifest: { ...context.manifest } };
      delete withoutIdentity.manifest.epicReview;
      review.inputKey = packedInput(review.inputKey, batchKey ?? retrievalEvidenceBasis(withoutIdentity).key, review);
      if (staged) for (const batch of batches!) batch.manifest.epicReview = review;
      if (staged && options.contexts) {
        const value: EpicContextCheckpoint = { format: 1, outcome: "staged", review: structuredClone(review), contexts: structuredClone(batches!) };
        rememberEpicContext(options.contexts, stagedKey, value);
        options.onContext?.(stagedKey, value, false);
      }
    }
    catch (cause) {
      if (cause instanceof StagedBatchLimitError) batchLimit = cause;
      else if (cause instanceof ContextBudgetError) error = cause;
      else throw cause;
    }
    if (options.contexts && (error || batchLimit)) {
      const value: EpicContextCheckpoint = { format: 1, outcome: "planning-failure",
        kind: batchLimit ? "stage-limit" : error instanceof StagedBudgetError ? error.stage : "context",
        message: (batchLimit ?? error)!.message, ...(error ? { manifest: structuredClone(error.manifest) } : {}) };
      rememberEpicContext(options.contexts, failureKey, value);
      options.onContext?.(failureKey, value, false);
    }
    // A saved policy may no longer partition the current evidence. This is a
    // failed compatibility candidate, not permission to abort the whole catalog
    // or discard old stages. Cache it so repeated historical jobs do not retry
    // the same deterministic >16-batch preparation within this invocation.
    const candidate = { review, context, batches, batchKey, error, batchLimit }; rememberCandidate(candidates, cacheKey, candidate); return candidate;
  };
  const equivalentCompleted = options.completedEquivalence ?? new Map<string, boolean>();
  // Negative inventory proof only: a completed record-staged job missing a current
  // mandatory original cannot pass exact identity or completed-equivalence.
  // Avoid packing every historical representation just to discover that mismatch.
  // Pending/failed jobs, unknown protocols and equal inventories retain full replay.
  const policyInventories = new Map<string, Set<string>>();
  const contentRevisions = options.contentPrefilterRevisions ?? new Set<number>();
  const currentRecords = new Map([...project.sources, ...project.questions, ...project.requirements, ...project.research].map(r => [r.id, r]));
  const currentRecordKeys = new Map<string, string>();
  const previousRecordIndexes = new WeakMap<Project, Map<string, unknown>>();
  const contentJobKey = (job: Job) => hash(["negative-record-job-v1", exactProjectKey ??= digestJSONArray([project]), historyProof(job)]);
  const rememberContentRejection = (job: Job, changed: boolean) => {
    if (changed) {
      const key = contentJobKey(job);
      if (!equivalentCompleted.has(key)) { equivalentCompleted.set(key, true); options.onEquivalence?.(false); }
      if (options.contexts && options.contexts.get(key)?.outcome !== "policy-miss") {
        const value: EpicContextCheckpoint = { format: 1, outcome: "policy-miss" };
        rememberEpicContext(options.contexts, key, value); options.onContext?.(key, value, false);
      }
    }
    return changed;
  };
  const inventoryRejects = (group: Job[], policy: EpicReview, records: Record[]) => {
    if (!recordStagePolicy(policy.contextPolicy) || !group.every(j => j.status === "completed"
      && j.retrievalWork?.epicStages?.phase === "complete")) return false;
    if (options.contexts && group.every(j => options.contexts!.get(contentJobKey(j))?.outcome === "policy-miss")) {
      for (const job of group) {
        const key = contentJobKey(job), value = options.contexts.get(key)!;
        equivalentCompleted.set(key, true); options.onContext?.(key, value, true);
      }
      return true;
    }
    const key = JSON.stringify([policy.epicID, policy.epicIDs, policy.kind, records.map(r => r.id).sort(), policy.recordGrouping]);
    let inventory = policyInventories.get(key);
    if (!inventory) {
      try {
        inventory = during("saved-policy", () => recordStagedEvidence(project, { ...policy, recordIDs: records.map(r => r.id).sort() }, options.onPrepare, preparation, contextMemo).ids);
      } catch (error) {
        if (error instanceof ContextBudgetError) return false;
        throw error;
      }
      policyInventories.set(key, inventory);
      while (policyInventories.size > 32) policyInventories.delete(policyInventories.keys().next().value!);
    }
    return group.every(j => {
      // A historical last-page manifest retains the rest as omitted navigation.
      // Count both lists for this negative identity test, never as read evidence.
      const available = new Set([...j.context!.includedIDs, ...j.context!.omittedIDs]);
      if ([...inventory].some(id => !available.has(id))) return true;
      if (!readRevision || j.expectedRevision === project.revision) return false;
      const proofKey = hash(["negative-record-content-v1", exactProjectKey ??= digestJSONArray([project]), j.expectedRevision,
        j.context!.epicReview, [...inventory].sort()]);
      if (equivalentCompleted.has(proofKey)) return rememberContentRejection(j, equivalentCompleted.get(proofKey)!);
      if (!contentRevisions.has(j.expectedRevision) && contentRevisions.size >= 4) return false;
      contentRevisions.add(j.expectedRevision);
      // Read outside any catch: the worker can request this immutable revision
      // and resume with the same bounded budget. Unknown history is not rejection.
      const previous = options.readContentRevision ? options.readContentRevision(j.expectedRevision) : (() => {
        try { return readRevision(j.expectedRevision); } catch { return undefined; }
      })();
      if (!previous) { equivalentCompleted.set(proofKey, false); return false; }
      if (previous.id !== project.id || previous.revision !== j.expectedRevision) throw new Error("Historical planning snapshot identity mismatch.");
      let before = previousRecordIndexes.get(previous);
      if (!before) {
        before = new Map([...previous.sources, ...previous.questions, ...previous.requirements, ...previous.research].map(r => [r.id, r]));
        previousRecordIndexes.set(previous, before);
      }
      const changed = [...inventory].some(id => {
        if (!before.has(id) || !currentRecords.has(id)) return true;
        let current = currentRecordKeys.get(id);
        if (!current) { current = hash(canonicalJSON(currentRecords.get(id))); currentRecordKeys.set(id, current); }
        return current !== hash(canonicalJSON(before.get(id)));
      });
      equivalentCompleted.set(proofKey, changed);
      return rememberContentRejection(j, changed);
    });
  };
  const policyIdentityKey = (epicID: string, epicIDs: string[], kind: EpicReview["kind"], records: Record[], policy: EpicReview) =>
    hash(["exact-policy-identity-v1", exactProjectKey ??= digestJSONArray([project]), epicID, epicIDs, kind,
      records.map(r => r.id).sort(), policy.contextPolicy, policy.recordGrouping]);
  const identityRejects = (key: string, group: Job[], policy: EpicReview) => {
    const cached = options.contexts?.get(key);
    if (cached?.outcome !== "policy-identity") return false;
    // Negative prefilter only. A same-key job still takes the full validation
    // path; completed lossless-rebatch candidates must retain equivalence checks.
    const rejects = group.every(j => j.context?.epicReview?.inputKey !== cached.inputKey
      && !(j.status === "completed" && j.result && j.retrievalWork?.final && j.retrievalWork.epicStages?.phase === "complete"
        && recordStagePolicy(policy.contextPolicy) && j.context?.epicReview?.contextPolicy === policy.contextPolicy));
    if (rejects) options.onContext?.(key, cached, true);
    return rejects;
  };
  const rememberIdentity = (key: string, candidate: Candidate) => {
    if (!options.contexts || !candidate.context) return;
    const value: EpicContextCheckpoint = { format: 1, outcome: "policy-identity", inputKey: candidate.review.inputKey };
    rememberEpicContext(options.contexts, key, value); options.onContext?.(key, value, false);
  };
  const rememberMiss = (key: string | undefined) => {
    if (!key || !options.contexts) return;
    const value: EpicContextCheckpoint = { format: 1, outcome: "policy-miss" };
    rememberEpicContext(options.contexts, key, value); options.onContext?.(key, value, false);
  };
  const completedInventories = new WeakMap<ContextPack[], Set<string>>();
  const pendingProofs = new Map<string, boolean>();
  let originalJobs: Map<string, Job> | undefined;
  let jobsByFirstTarget: Map<string, { job: Job; rank: number }[]> | undefined;
  const historyProofs = new WeakMap<Job, string>();
  const historyProof = (job: Job) => {
    let key = historyProofs.get(job);
    if (!key) { key = digestJSONArray([job]); historyProofs.set(job, key); }
    return key;
  };
  const semanticRejections = options.semanticRejections ?? new Map<string, boolean>();
  const requiredOriginals = new Map<string, Set<string>>();
  // These seeds are unconditionally mandatory in the isolated current-spec
  // context used to construct every record-staged inventory. Keep the subset
  // deliberately narrower than all selected-area guardrails.
  const sharedOriginals = project.sources.filter(source => source.kind === "initial"
    || source.kind === "note" && !preparation.superseded.has(source.id) && !preparation.decisions.omitted.has(source.id)
      && ((source.questionID ? preparation.questionAreas.get(source.questionID) : undefined)
        ?? (source.requirementID ? preparation.requirementAreas.get(source.requirementID) : undefined) ?? source.epicID) === "project")
    .map(source => source.id);
  const exactInputRejects = (job: Job, records: Record[]) => {
    if (options.exactInputPrefilter === false) return false;
    const review = job.context?.epicReview, work = job.retrievalWork?.epicStages;
    if (!review || !isStagedPolicy(review.contextPolicy) || !work?.planKey) return false;
    // matches() requires BOTH the candidate inputKey and saved planKey to match.
    // Therefore packedInput(currentSemantic, SAVED planKey, savedPolicy) must
    // equal the saved inputKey. If not, no reconstruction can satisfy both.
    // This proves impossibility, not freshness. It needs no old snapshot, known
    // historical hash formula, cache entry, model verdict or new read allowance.
    // Equal keys and absent plan keys still take full construction/validation.
    if (packedInput(semanticInput(project, review.epicID, review.epicIDs, review.kind, records),
      work.planKey, review) === review.inputKey) return false;
    // Complete ordinary record reviews also have a lossless-equivalence path.
    // Reject that path only when its saved full publication inventory lacks a
    // current mandatory target original. The existing equivalence admission
    // requires the inventories to match exactly. Static files are deliberately
    // excluded here: the packer may explicitly defer them. A subset can reject
    // equivalence, never establish it or replace the complete inventory check.
    if (job.status === "completed" && job.result && job.retrievalWork?.final
      && work.phase === "complete" && recordStagePolicy(review.contextPolicy) && !work.discoveryPolicy) {
      const key = JSON.stringify(records.map(record => record.id).sort());
      let required = requiredOriginals.get(key);
      if (!required) {
        required = new Set([...records.map(record => record.id), ...sharedOriginals]);
        graph.close(required, edge => {
          const record = graph.records.get(edge.to);
          return !(record && "kind" in record && record.kind === "workspace");
        });
        requiredOriginals.set(key, required);
        while (requiredOriginals.size > 32) requiredOriginals.delete(requiredOriginals.keys().next().value!);
      }
      const available = new Set(job.context!.includedIDs);
      return [...required].some(id => !available.has(id));
    }
    return true;
  };
  const semanticRejects = (job: Job, records: Record[]) => {
    const review = job.context?.epicReview, work = job.retrievalWork?.epicStages;
    if (!review || !isStagedPolicy(review.contextPolicy) || !work?.planKey || !readRevision
      || job.expectedRevision === project.revision
      // Completed record work may be equivalent despite a changed semantic
      // projection. Never preempt its existing lossless equivalence validator.
      || job.status === "completed" && job.result && job.retrievalWork?.final
        && work.phase === "complete" && recordStagePolicy(review.contextPolicy)) return false;
    // Exact negative CPU proofs survive appended jobs in the same project input.
    // This never establishes freshness or supplies a model verdict; any changed
    // project/schedule identity/target invalidates the key. Paid response bodies
    // are irrelevant to this negative identity proof; do not serialize growing
    // ledgers just to prove their saved input formula cannot match today.
    const persistentKey = options.contexts && hash(["negative-staged-semantic-cache-v1",
      exactProjectKey ??= digestJSONArray([project]), job.id, job.projectID, job.expectedRevision, review, work.planKey, records.map(r => r.id).sort()]);
    const persistent = persistentKey && options.contexts?.get(persistentKey);
    if (persistent && persistent.outcome === "policy-miss") {
      options.onContext?.(persistentKey!, persistent, true); return true;
    }
    const key = hash(["negative-staged-semantic-v1", exactProjectKey ??= digestJSONArray([project]), job.expectedRevision, review, work.planKey]);
    const cached = semanticRejections.get(key);
    if (cached !== undefined) { semanticRejections.delete(key); semanticRejections.set(key, cached); return cached; }
    if (!contentRevisions.has(job.expectedRevision) && contentRevisions.size >= 4) return false;
    contentRevisions.add(job.expectedRevision);
    // The same four-revision budget and two-snapshot worker cache serve both
    // prefilters. Missing/unrecognized history always takes the full path.
    const previous = options.readContentRevision ? options.readContentRevision(job.expectedRevision) : (() => {
      try { return readRevision(job.expectedRevision); } catch { return undefined; }
    })();
    if (previous && (previous.id !== project.id || previous.revision !== job.expectedRevision)) throw new Error("Historical planning snapshot identity mismatch.");
    let rejected = false;
    if (previous) {
      const ids = new Set(review.recordIDs);
      const index = semanticSource(previous).graph;
      const originals = [...ids].flatMap(id => {
        const record = index.records.get(id);
        return record && ("text" in record || "statement" in record) ? [record] : [];
      });
      if (originals.length === ids.size) {
        const before = semanticInput(previous, review.epicID, review.epicIDs, review.kind, originals);
        const current = semanticInput(project, review.epicID, review.epicIDs, review.kind, records);
        // First prove this saved job actually used the known identity formula.
        // Unknown old encodings, malformed receipts and equal semantic inputs
        // cannot justify rejection, let alone grant freshness or reset attempts.
        rejected = before !== current && packedInput(before, work.planKey, review) === review.inputKey;
      }
    }
    semanticRejections.set(key, rejected);
    if (rejected && persistentKey && options.contexts) {
      const value: EpicContextCheckpoint = { format: 1, outcome: "policy-miss" };
      rememberEpicContext(options.contexts, persistentKey, value); options.onContext?.(persistentKey, value, false);
    }
    while (semanticRejections.size > 256) semanticRejections.delete(semanticRejections.keys().next().value!);
    return rejected;
  };
  const pendingCompatible = (j: Job, candidate: Candidate) => {
    const work = j.retrievalWork?.epicStages, supports = work?.linkedEvidence?.filter(s => s.kind === "pending-questions-v1");
    if (!work || !supports?.length) return true;
    // These are ALL values read by pendingEvidenceCompatible for this immutable
    // project/bundle. Equivalent dated jobs need not render the same supporting
    // inventory repeatedly. Hash full prefixes; a changed receipt cannot borrow
    // a different job's successful proof. Retain only bounded boolean digests.
    const prefix = Math.max(...supports.map(s => s.fromReceipt));
    const proofKey = hash([candidate.review, candidate.batchKey, work.batches, supports, work.receipts.slice(0, prefix)]);
    const cached = pendingProofs.get(proofKey); if (cached !== undefined) return cached;
    const compatible = pendingEvidenceCompatible(project, work, candidate.batches);
    pendingProofs.set(proofKey, compatible);
    while (pendingProofs.size > 256) pendingProofs.delete(pendingProofs.keys().next().value!);
    return compatible;
  };
  const matches = (j: Job, candidate: Candidate) => {
    const { review, context } = candidate;
    if (!context || j.context?.epicReview?.packageID !== review.packageID) return false;
    if (contentRevisions.size && j.status === "completed" && recordStagePolicy(j.context.epicReview.contextPolicy)
      && equivalentCompleted.get(contentJobKey(j)) === true) return false;
    if (!pendingCompatible(j, candidate)) return false;
    if (j.context.epicReview.inputKey !== review.inputKey) {
      if (!readRevision || !candidate.batches || j.status !== "completed" || !j.result || !j.retrievalWork?.final
        || j.retrievalWork.epicStages?.phase !== "complete" || !recordStagePolicy(review.contextPolicy)
        || j.context.epicReview.contextPolicy !== review.contextPolicy) return false;
      let inventory = completedInventories.get(candidate.batches);
      if (!inventory) { inventory = new Set(candidate.batches.flatMap(batch => batch.manifest.includedIDs)); completedInventories.set(candidate.batches, inventory); }
      if (j.context.includedIDs.length !== inventory.size || j.context.includedIDs.some(id => !inventory!.has(id))) return false;
      const key = JSON.stringify([j.id, review.inputKey]);
      if (!equivalentCompleted.has(key)) {
        // Read outside the validation catch: the owned planning worker must be
        // able to request an immutable historical revision before retrying locally.
        const previous = (options.readEquivalenceRevision ?? readRevision)(j.expectedRevision);
        const reused = completedRecordStagesEquivalent(previous, project, j, review, candidate.batches, sourceID => {
          originalJobs ??= new Map(jobs.map(job => [job.id, job]));
          const source = originalJobs.get(sourceID);
          if (!source) throw new Error("Completed check reuse is missing its original paid job.");
          return { project: (options.readEquivalenceRevision ?? readRevision)(source.expectedRevision), job: source };
        });
        equivalentCompleted.set(key, reused); options.onEquivalence?.(reused);
      }
      return equivalentCompleted.get(key)!;
    }
    if ((["staged-headroom-v2", "staged-current-spec-v3", "staged-records-v4", "staged-dense-records-v5"].includes(review.contextPolicy ?? "") || ["staged-headroom-v2", "staged-current-spec-v3", "staged-records-v4", "staged-dense-records-v5"].includes(j.context.epicReview.contextPolicy ?? ""))
      && j.context.epicReview.contextPolicy !== review.contextPolicy) return false;
    if (isStagedPolicy(review.contextPolicy)) return j.retrievalWork?.epicStages?.planKey === candidate.batchKey;
    const stage = j.retrievalWork?.stages[0];
    const extra = stage && "retrieveEvidence" in stage.request ? stage.request.retrieveEvidence.recordIDs : [];
    try {
      const current = extra.length ? epicReviewContext(project, review, extra, true, undefined, graph, options.onPrepare, preparation, contextMemo) : context;
      if (j.retrievalWork?.final) return j.retrievalWork.final.evidenceBasis?.key === retrievalEvidenceBasis(current).key;
      if (!extra.length || j.expectedRevision === project.revision) return true;
      if (!readRevision) return true;
      const proofKey = JSON.stringify(["loaded-epic-evidence-v1", j.id, review.inputKey, retrievalEvidenceBasis(current).key]);
      if (equivalentCompleted.has(proofKey)) return equivalentCompleted.get(proofKey)!;
      let matching = false;
      try { matching = retrievalEvidenceBasis(epicReviewContext(readRevision(j.expectedRevision), review, extra, true, undefined, undefined, options.onPrepare, undefined, contextMemo)).key === retrievalEvidenceBasis(current).key; }
      catch (error) { if (!(error instanceof ContextBudgetError)) throw error; }
      equivalentCompleted.set(proofKey, matching); return matching;
    } catch (error) { if (error instanceof ContextBudgetError) return false; throw error; }
  };
  const add = (epicID: string, epicIDs: string[], kind: EpicReview["kind"], records: Record[]) => {
    // Subtree receipts use a separate key domain. A completed sibling can survive
    // a timeout in the next sibling without pretending the root group completed.
    const key = hash(["subtree-v1", epicID, epicIDs, kind, records.map((r) => r.id)]);
    if (!records.length || foundPending) return;
    const cached = options.resolved?.get(key);
    if (cached && reusablePlanningCheckpoint(cached) && cached.tasks.every((task) => !scheduledPackageIDs.has(task.review.packageID))) {
      replay(cached); reportProgress(); options.onResolved?.(key, cached, true); return;
    }
    const start = tasks.length, before = { ...planningDecisions };
    addUncached(epicID, epicIDs, kind, records);
    if (!foundPending) checkpoint(key, start, before);
  };
  const addUncached = (epicID: string, epicIDs: string[], kind: EpicReview["kind"], records: Record[]) => {
    if (!records.length || foundPending) return;
    const packageID = hash({ kind, epicIDs, recordIDs: records.map(r => r.id).sort() });
    if (options.skippedPackageIDs?.includes(packageID) && options.revisitReview?.packageID !== packageID) {
      const prior = [...jobs].reverse().find(j => j.context?.epicReview?.packageID === packageID && j.status === "completed");
      if (prior?.context?.epicReview) {
        if (scheduledPackageIDs.has(packageID)) return;
        planningDecisions.compatibleSavedPackage++;
        tasks.push({ review: prior.context.epicReview, contextCharacters: prior.context.characters,
          state: prior.retrievalWork?.epicStages?.discoveryPolicy ? "blocked" : "reviewed", reason: "Explored—no questions found. This unchanged scope is skipped; it is not a completeness claim. Explore again explicitly to authorize another pass." });
        scheduledPackageIDs.add(packageID); reportProgress(); return;
      }
    }
    reportProgress();
    const recordSet = new Set(records.map((r) => r.id));
    const history = jobs.slice().reverse().filter((j) => {
      const saved = j.context?.epicReview;
      return saved?.epicID === epicID && saved.kind === kind && JSON.stringify(saved.epicIDs) === JSON.stringify(epicIDs)
        && saved.recordIDs.every((id) => recordSet.has(id));
    }).sort((a, b) => Number(!!b.result) - Number(!!a.result));
    let candidate: Candidate | undefined;
    // Reconstruct each saved policy before changing representation or grouping.
    // Preserve compatible legacy splits, completed calls and spent allowances.
    // Many dated jobs share a handful of policies. Walking them one by one can
    // cycle through more large bundles than the bounded candidate cache retains,
    // re-rendering the same policy hundreds of times. Probe each representation
    // once, but choose the earliest matching job in the ORIGINAL priority order.
    // Keep only the current probe and winning bundle, not an unbounded graph pool.
    const sameSize = history.filter(j => j.context!.epicReview!.recordIDs.length === records.length);
    const policyGroups = new Map<string, { job: Job; index: number }[]>();
    for (const [index, job] of sameSize.entries()) {
      const saved = job.context!.epicReview!, key = JSON.stringify([saved.contextPolicy, saved.recordGrouping]);
      const group = policyGroups.get(key) ?? []; group.push({ job, index }); policyGroups.set(key, group);
    }
    let winner = sameSize.length;
    for (const original of policyGroups.values()) {
      if (original[0]!.index >= winner) continue;
      const first = original[0]!.job.context!.epicReview!;
      const identityKey = policyIdentityKey(epicID, epicIDs, kind, records, first);
      if (identityRejects(identityKey, original.map(({ job }) => job), first)) continue;
      const missKey = currentProjectKey && hash(["exact-policy-miss-v1", currentProjectKey, epicID, epicIDs, kind,
        records.map(r => r.id).sort(), first.contextPolicy, first.recordGrouping, original.map(({ job }) => historyProof(job))]);
      const miss = missKey && options.contexts?.get(missKey);
      if (miss && miss.outcome === "policy-miss") { options.onContext?.(missKey!, miss, true); continue; }
      // Existing exact-input CPU receipts are cheaper than speculative history.
      const group = original.filter(({ job }) => !exactInputRejects(job, records) && !semanticRejects(job, records));
      if (!group.length) { rememberMiss(missKey || undefined); continue; }
      if (group[0]!.index >= winner) continue;
      if (inventoryRejects(group.map(({ job }) => job), first, records)) continue;
      const saved = during("saved-policy", () => build(epicID, epicIDs, kind, records, first.contextPolicy, first.recordGrouping));
      rememberIdentity(identityKey, saved);
      let matched = false;
      for (const { job, index } of group) {
        if (index >= winner) break;
        if (during("saved-policy", () => matches(job, saved))) { candidate = saved; winner = index; matched = true; break; }
      }
      // Only exhaustive negative probes are durable. A winning earlier policy
      // may stop this group before all members; never cache that as a miss.
      if (!matched && original.every(({ index }) => index < winner) && missKey && options.contexts) {
        rememberMiss(missKey);
      }
    }
    const preserved = !!candidate;
    if (!candidate) {
      const children = new Map<string, Record[]>();
      const smaller = history.filter(j => j.context!.epicReview!.recordIDs.length < records.length);
      const groups = new Map<string, { subset: Record[]; jobs: Job[] }>();
      for (const job of smaller) {
        const review = job.context!.epicReview!, ids = new Set(review.recordIDs);
        const key = JSON.stringify([review.contextPolicy, review.recordGrouping, [...ids].sort()]);
        const group = groups.get(key) ?? { subset: records.filter(r => ids.has(r.id)), jobs: [] };
        group.jobs.push(job); groups.set(key, group);
      }
      const compatible = new Set<Job>();
      for (const { subset, jobs: original } of groups.values()) {
        const first = original[0]!.context!.epicReview!;
        const identityKey = policyIdentityKey(epicID, epicIDs, kind, subset, first);
        if (identityRejects(identityKey, original, first)) continue;
        const missKey = currentProjectKey && hash(["exact-policy-miss-v1", currentProjectKey, epicID, epicIDs, kind,
          subset.map(r => r.id).sort(), first.contextPolicy, first.recordGrouping, original.map(historyProof)]);
        const miss = missKey && options.contexts?.get(missKey);
        if (miss && miss.outcome === "policy-miss") { options.onContext?.(missKey!, miss, true); continue; }
        const group = original.filter(job => !exactInputRejects(job, subset) && !semanticRejects(job, subset));
        if (!group.length) { rememberMiss(missKey || undefined); continue; }
        if (inventoryRejects(group, first, subset)) continue;
        const saved = during("saved-policy", () => build(epicID, epicIDs, kind, subset, first.contextPolicy, first.recordGrouping));
        rememberIdentity(identityKey, saved);
        let matched = false;
        for (const job of group) if (during("saved-policy", () => matches(job, saved))) { compatible.add(job); matched = true; }
        if (!matched && missKey && options.contexts) {
          rememberMiss(missKey);
        }
      }
      // Group the expensive probes, not the output. Historical child insertion
      // order and overlap priority remain identical to the original traversal.
      for (const job of smaller) if (compatible.has(job)) {
        const review = job.context!.epicReview!, ids = new Set(review.recordIDs);
        children.set(review.packageID, records.filter(r => ids.has(r.id)));
      }
      if (children.size) {
        const covered = new Set([...children.values()].flat().map((r) => r.id));
        for (const subset of children.values()) add(epicID, epicIDs, kind, subset);
        const remaining = records.filter((r) => !covered.has(r.id));
        // Boundary splits deliberately overlap their fixed counterpart side.
        // Preserve all saved children before constructing any uncovered remainder.
        if (kind === "boundary" && remaining.length && new Set(remaining.map((r) => r.epicID)).size === 1) {
          remaining.push(...records.filter((r) => r.epicID !== remaining[0]!.epicID));
        }
        add(epicID, epicIDs, kind, remaining);
        return;
      }
      candidate = build(epicID, epicIDs, kind, records, "current-spec-v1");
    }
    let { review, context, error } = candidate;
    const recordIDs = review.recordIDs;
    let reason: string | undefined;
    let stageLimit = false;
    if (!preserved && (error || context!.manifest.characters > epicContextTarget)) {
      // Shared decisions should not fragment a workflow into one call chain per
      // record. First stage the intact group; split targets only if its own exact
      // evidence chain or decision partition still cannot fit.
      let staged: Candidate | undefined, stageFailure: string | undefined;
      // Keep the existing preferred-target split strategy. V2 opens only the
      // otherwise blocked indivisible leaf, not a larger replacement for work
      // that can still be divided into ordinary <=72k packages.
      const splittable = kind === "workflow" ? records.length > 1 : records.length > 2
        && epicIDs.every((id) => records.some((record) => record.epicID === id));
      // Fresh candidate collection can stage the complete evidence inventory
      // without pinning every target's transitive human chain in every request.
      // Try that intact group BEFORE recursive splits: leaf-first fallback turns
      // a multi-frontier search into one target plus the same guardrails per job.
      // Compatible paid roots/children have already been selected above; do not
      // change their representation or consent merely to obtain a wider search.
      const policies = options.targetFirst
        ? splittable ? ["staged-dense-records-v5", "staged-guardrails-v1"] as const
          : ["staged-dense-records-v5", "staged-guardrails-v1", "staged-headroom-v2", "staged-current-spec-v3"] as const
        : splittable ? ["staged-guardrails-v1"] as const
          : ["staged-guardrails-v1", "staged-headroom-v2", "staged-current-spec-v3", "staged-dense-records-v5"] as const;
      for (const policy of policies) {
        staged = build(epicID, epicIDs, kind, records, policy, policy === "staged-dense-records-v5"
          ? options.freshRecordGrouping ?? (options.targetFirst ? "decision-support-units-v5" : "pending-question-units-v3") : undefined);
        stageFailure = staged.batchLimit?.message; stageLimit = !!staged.batchLimit;
        if (staged.context) break;
        if (staged.batchLimit) staged = undefined;
      }
      if (staged?.context) {
        candidate = staged; ({ review, context, error } = candidate);
      } else {
        if (kind === "boundary" && records.length > 2) {
          const left = records.filter((r) => r.epicID === epicIDs[0]), right = records.filter((r) => r.epicID === epicIDs[1]);
          if (left.length && right.length) {
            const splitLeft = left.length >= right.length && left.length > 1;
            const split = splitLeft ? left : right, fixed = splitLeft ? right : left;
            const middle = Math.ceil(split.length / 2);
            for (const half of [split.slice(0, middle), split.slice(middle)]) during("splitting", () => add(epicID, epicIDs, kind, [...fixed, ...half]));
            return;
          }
        } else if (kind === "workflow" && records.length > 1) {
          const middle = Math.ceil(records.length / 2);
          during("splitting", () => add(epicID, epicIDs, kind, records.slice(0, middle)));
          during("splitting", () => add(epicID, epicIDs, kind, records.slice(middle))); return;
        }
        if (staged) {
          candidate = staged;
          ({ review, context, error } = candidate);
          if (error) reason = `An indivisible exact target/evidence chain cannot fit a staged decision batch. No evidence was truncated. ${error.message}`;
        } else reason = stageFailure;
      }
    }
    const matching = during("saved-policy", () => jobs.filter((j) => matches(j, candidate!)));
    const screened = matching.filter(j => j.status === "completed" && !!j.retrievalWork?.epicStages?.discoveryPolicy
      && j.retrievalWork.epicStages.phase === "complete").at(-1);
    const completed = matching.some((j) => j.status === "completed" && !!j.result && !j.retrievalWork?.epicStages?.discoveryPolicy);
    const prior = matching.filter((j) => (["failed", "cancelled", "interrupted", "stale"].includes(j.status)
      || j.status === "completed" && (!j.result || j.retrievalWork?.epicStages?.discoveryPolicy) && (j.retrievalWork?.epicStages || j.epicReviewReport?.blockers.some((b) => b.packageID === review.packageID)))
      && j.model.providerID === project.model.providerID && j.model.modelID === project.model.modelID
      && j.model.connectionID === project.model.connectionID).at(-1);
    const recoverLinkedEvidence = !!prior?.retrievalWork?.epicStages && !!candidate.batches
      && !!planLinkedEvidenceRecovery(project, review, prior.retrievalWork.epicStages, prior.retrievalWork.attempts,
        prior.epicReviewReport?.blockers.find(blocker => blocker.packageID === review.packageID)?.reason, candidate.batches);
    const blocked = !!screened || !recoverLinkedEvidence && !!prior && !prior.retrievalWork?.final && (prior.epicReviewReport?.blockers.some((b) => b.packageID === review.packageID)
      || (prior.retrievalWork?.attempts ?? 0) >= 3);
    if (screened) reason = "Candidate screening is finished for this exact frontier, not a complete scope review. Resolve ready choices or explore an independent frontier; unchanged candidate work is not repeated automatically.";
    const availability = decisionAvailability(project, records.filter((r) => "statement" in r).map((r) => r.id), submissions);
    // Approval is deliberately conservative about shared source citations. A gap
    // question citing the original idea AND another workflow's requirements must
    // not freeze independent exploration of every requirement citing that idea.
    // Keep source-only/global questions, direct links, answer provenance and saved
    // human submissions blocking. This does not change the approval policy.
    const otherWorkflowQuestions = !!availability.questionIDs?.length && availability.questionIDs.every((id) => {
      const question = project.questions.find((q) => q.id === id);
      return question?.epicID !== "project" && question?.evidenceIDs?.some((id) => requirementIDs.has(id))
        && !question.evidenceIDs.some((id) => project.requirements.some((r) => r.id === id && r.epicID === "project"))
        && !question.evidenceIDs.some((id) => recordIDs.includes(id))
        && !records.some((r) => "statement" in r && (!!question.sourceID && r.sourceIDs.includes(question.sourceID)
          || project.sources.some((s) => s.questionID === id && r.sourceIDs.includes(s.id))));
    });
    const waiting = records.some((r) => evidence(r).waiting)
      || availability.state !== "ready" && !otherWorkflowQuestions;
    if (scheduledPackageIDs.has(review.packageID)) return;
    scheduledPackageIDs.add(review.packageID);
    planningDecisions[preserved ? "compatibleSavedPackage" : history.length ? "noCompatibleSavedPackage" : "newPackage"]++;
    const state = completed ? "reviewed" : reason || blocked ? "blocked" : waiting ? "waiting" : "pending";
    const blocker: EpicPlanningBlocker | undefined = state !== "blocked" ? undefined
      : stageLimit ? { kind: "stage-limit" }
      : error ? { kind: error instanceof StagedBudgetError ? error.stage === "target" ? "staged-target" : "staged-seed" : "context-limit",
        characters: error.manifest.characters, budget: error.manifest.budget }
      : blocked ? { kind: (prior?.retrievalWork?.attempts ?? 0) >= 3 ? "attempt-limit" : "saved-blocker" }
      : undefined;
    tasks.push({ review, context, batches: candidate.batches, prior, reason: reason ?? (blocked ? prior?.epicReviewReport?.blockers.find((b) => b.packageID === review.packageID)?.reason
       ?? "Saved evidence blocker or three spent attempts; unchanged packages are not retried automatically." : undefined),
        ...(blocker ? { blocker } : {}), ...(recoverLinkedEvidence ? { recoverLinkedEvidence: true as const } : {}), state });
    if (options.firstPending && state === "pending") foundPending = true;
    reportProgress();
  };
  const replay = (cached: EpicPlanningCheckpoint) => {
    for (const task of cached.tasks) {
      if (scheduledPackageIDs.has(task.review.packageID)) continue;
      tasks.push(task); scheduledPackageIDs.add(task.review.packageID);
    }
    for (const field of Object.keys(planningDecisions) as (keyof typeof planningDecisions)[]) planningDecisions[field] += cached.decisions[field];
  };
  const checkpoint = (key: string, start: number, before: typeof planningDecisions) => {
    const value: EpicPlanningCheckpoint = { format: 1, planningPolicy: "staged-dense-records-v5", comparisonRecovery: 2, tasks: tasks.slice(start).map((task) => ({
      review: task.review, state: task.state as "reviewed" | "waiting" | "blocked",
      ...(task.reason !== undefined ? { reason: task.reason } : {}),
      ...(task.blocker ? { blocker: task.blocker } : {}),
      ...((task.context?.manifest.characters ?? task.contextCharacters) !== undefined ? { contextCharacters: task.context?.manifest.characters ?? task.contextCharacters } : {}),
    })), decisions: { newPackage: planningDecisions.newPackage - before.newPackage,
      noCompatibleSavedPackage: planningDecisions.noCompatibleSavedPackage - before.noCompatibleSavedPackage,
      compatibleSavedPackage: planningDecisions.compatibleSavedPackage - before.compatibleSavedPackage } };
    options.resolved?.set(key, value); options.onResolved?.(key, value, false);
    return value;
  };
  // Appending work for a different target group cannot change this group's
  // eligibility. Bind ALL project/submission material, relevant jobs in original
  // order, and recursively referenced paid sources. Cache only non-pending local
  // scheduling, never a request context, new model verdict or retry allowance.
  const resolvedGroupKey = (epicID: string, epicIDs: string[], kind: EpicReview["kind"], records: Record[]) => {
    if (!options.contexts || options.revisitReview) return;
    originalJobs ??= new Map(jobs.map(job => [job.id, job]));
    if (!jobsByFirstTarget) {
      jobsByFirstTarget = new Map();
      for (const [rank, job] of jobs.entries()) {
        const saved = job.context?.epicReview;
        if (!saved) continue;
        const key = JSON.stringify([saved.epicID, saved.epicIDs, saved.kind, saved.recordIDs[0]]);
        const bucket = jobsByFirstTarget.get(key) ?? [];
        bucket.push({ job, rank }); jobsByFirstTarget.set(key, bucket);
      }
    }
    const ids = new Set(records.map(r => r.id));
    const relevant = [...ids].flatMap(id => jobsByFirstTarget!.get(JSON.stringify([epicID, epicIDs, kind, id])) ?? [])
      .filter(({ job }) => job.context!.epicReview!.recordIDs.every(id => ids.has(id)))
      .sort((a, b) => a.rank - b.rank).map(({ job }) => job);
    const selected = new Set(relevant.map(job => job.id));
    for (let at = 0; at < relevant.length; at++) {
      const work = relevant[at]!.retrievalWork?.epicStages;
      for (const id of [work?.collectionBaseline?.sourceJobID, ...work?.receipts.map(r => r.reusedFrom?.sourceJobID) ?? []]) {
        if (!id || selected.has(id)) continue;
        selected.add(id);
        const source = originalJobs.get(id);
        if (source) relevant.push(source);
      }
    }
    const packages = new Set([hash({ kind, epicIDs, recordIDs: [...ids].sort() }),
      ...relevant.flatMap(job => job.context?.epicReview?.packageID ?? [])]);
    return hash(["resolved-group-v1", exactProjectKey ??= digestJSONArray([project]), epicID, epicIDs, kind,
      records.map(r => r.id), relevant.map(historyProof), submissions,
      options.targetFirst, options.freshRecordGrouping, options.skippedPackageIDs?.filter(id => packages.has(id))]);
  };
  const schedule = (epicID: string, epicIDs: string[], kind: EpicReview["kind"], records: Record[]) => {
    if (foundPending || !records.length) return;
    const key = hash([epicID, epicIDs, kind, records.map((r) => r.id)]);
    if (scheduledGroupKeys.has(key)) return;
    scheduledGroupKeys.add(key);
    const cached = options.resolved?.get(key);
    if (cached && reusablePlanningCheckpoint(cached)) {
      replay(cached); reportProgress();
      options.onResolved?.(key, cached, true);
      return;
    }
    const groupKey = resolvedGroupKey(epicID, epicIDs, kind, records);
    const group = groupKey && options.contexts?.get(groupKey);
    if (group && group.outcome === "resolved-group" && reusablePlanningCheckpoint(group.value)) {
      replay(group.value); reportProgress();
      options.onContext?.(groupKey!, group, true);
      options.resolved?.set(key, group.value); options.onResolved?.(key, group.value, true);
      return;
    }
    const start = tasks.length, before = { ...planningDecisions };
    during("new-package", () => addUncached(epicID, epicIDs, kind, records));
    // Only completed local scheduling may be reused. A partially split root, an
    // exception, or an eligible pending package must never become a skip receipt.
    if (foundPending) return;
    const value = checkpoint(key, start, before);
    if (groupKey && options.contexts && tasks.slice(start).every(task => task.state !== "pending")) {
      const entry: EpicContextCheckpoint = { format: 1, outcome: "resolved-group", value };
      rememberEpicContext(options.contexts, groupKey, entry); options.onContext?.(groupKey, entry, false);
    }
  };
  // Balance new work across features before filling further packages in an area
  // already waiting for decisions. This is scheduling, not a claim that features
  // are semantically independent; linked-decision waiting checks still apply.
  const waitingQuestions = new Map<string, number>();
  for (const question of project.questions) if (["pending", "deferred", "delegated"].includes(question.status)) {
    waitingQuestions.set(question.epicID, (waitingQuestions.get(question.epicID) ?? 0) + 1);
  }
  if (options.revisitReview) {
    const review = options.revisitReview;
    const records = [...project.requirements, ...project.questions, ...project.sources].filter(r => review.recordIDs.includes(r.id));
    if (records.length !== review.recordIDs.length) throw new Error("Exploration scope changed; choose its current scope before exploring again.");
    addUncached(review.epicID, review.epicIDs, review.kind, records);
  }
  const selected = active.filter((e) => !options.revisitReview && (!focusEpicID || e.id === focusEpicID))
    .sort((a, b) => (waitingQuestions.get(a.id) ?? 0) - (waitingQuestions.get(b.id) ?? 0));
  for (const epic of selected) {
    if (foundPending) break;
    const records = recordsFor(epic.id);
    const initial = project.sources.find((s) => s.kind === "initial");
    if (!records.length && initial && (!["project", "inbox"].includes(epic.id) || focusEpicID === epic.id)
      && !project.requirements.some((r) => r.epicID === epic.id)) records.push(initial);
    for (const batch of groups(project, records, 6)) { if (foundPending) break; schedule(epic.id, [epic.id], "workflow", batch); }
  }
  const edges = new Set<string>();
  for (const epic of active) for (const dependency of epic.dependencies) {
    if (options.revisitReview) continue;
    if (foundPending) break;
    if (!active.some((e) => e.id === dependency) || focusEpicID && epic.id !== focusEpicID && dependency !== focusEpicID) continue;
    const edge = `${epic.id}:${dependency}`; if (edges.has(edge)) continue; edges.add(edge);
    // Question-only counterparts would shift the stable boundary pairing and block
    // unrelated hand-offs. Their linked targets already carry their waiting state.
    const left = groups(project, recordsFor(epic.id).filter((r) => !("options" in r)), 3), right = groups(project, recordsFor(dependency).filter((r) => !("options" in r)), 3);
    // Cover each side's records with a bounded counterpart, not a Cartesian product/completeness claim.
    if (left.length && right.length) for (let i = 0; i < Math.max(left.length, right.length); i++) {
      schedule(epic.id, [epic.id, dependency], "boundary", [...left[i % left.length]!, ...right[i % right.length]!]);
    }
  }
  const report: EpicReviewReport = { format: 1, total: tasks.length,
    ...(foundPending ? { planningPartial: true as const } : {}),
    reviewed: tasks.filter((t) => t.state === "reviewed").length, pending: tasks.filter((t) => t.state === "pending").length,
    waiting: tasks.filter((t) => t.state === "waiting").length, blocked: tasks.filter((t) => t.state === "blocked").length,
    modelCalls: 0, blockers: tasks.filter((t) => t.state === "blocked").slice(0, 20).map((t) => ({ packageID: t.review.packageID, epicID: t.review.epicID, reason: epicReviewDiagnostic(t.reason!) })),
    contextBudget: { target: epicContextTarget, hardLimit: epicContextLimit,
      largestPackage: tasks.reduce((largest, t) => Math.max(largest, t.context?.manifest.characters ?? t.contextCharacters ?? 0), 0),
      aboveTarget: tasks.filter((t) => (t.context?.manifest.characters ?? t.contextCharacters ?? 0) > epicContextTarget).length },
    explanation: "Revision-linked candidate workflow packages, followed by declared dependency-boundary passes. Reviews are bounded evidence checks, not specification completeness or implementation verification. Unrelated omitted history and all possible cross-epic record pairs are not reviewed. Legacy record/lens checks remain separate." };
  return { task: tasks.find((t) => t.state === "pending"), report, tasks, planningDecisions };
}
