import { createHash } from "node:crypto";
import type { Analysis, Project, Job } from "./model.js";
import type { ContextPack } from "./context.js";
import type { EpicReview } from "./epic-review-types.js";
import { expandedEvidence, retrievalEvidenceBasis, type EpicStages } from "./gap-retrieval.js";
import { epicStageContext, reservedStageCharacters } from "./epic-stage-context.js";
import { shareRepeatedText, shareRepeatedIdentifiers, shareRecordStructure } from "./working-set.js";
import { ContextBudgetError } from "./context.js";
import { epicDiscoveryBatch } from "./epic-candidate-frontiers.js";
import { epicVerificationContexts } from "./epic-verification.js";
import { candidatePoolStageBase, candidateComparisonContext } from "./epic-candidate-access.js";
import { wordingSimilarity } from "./similarity.js";

const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
type Support = NonNullable<EpicStages["linkedEvidence"]>[number];

/** Follow only explicit question/answer relationships, not a transitive requirement
 * closure. Historical answers keep their question and its declared current answer. */
export function questionAnswerUnitIDs(project: Project, included: Iterable<string>): string[] {
  return questionAnswerUnitIndex(project)(included);
}

/** One immutable planning invocation can expand many packing probes. */
export function questionAnswerUnitIndex(project: Project) {
  const sources = new Map(project.sources.map(source => [source.id, source]));
  const questions = new Map(project.questions.map(question => [question.id, question]));
  return (included: Iterable<string>): string[] => {
    const ids = new Set(included);
    const pending = [...ids];
    for (let index = 0; index < pending.length; index++) {
      const id = pending[index]!, source = sources.get(id), question = questions.get(id);
      const linked = source?.questionID && ["answer", "delegation", "deferral"].includes(source.kind) ? source.questionID : question?.sourceID;
      if (!linked || ids.has(linked)) continue;
      if (!sources.has(linked) && !questions.has(linked)) throw new Error("Linked question/answer evidence is missing. Saved progress was not discarded.");
      ids.add(linked); pending.push(linked);
    }
    return [...ids];
  };
}

/** Fresh v5 packing: direct requirement-linked question/answer decisions travel
 * with their requirement, including the question's current answer. Do not follow
 * question motivation back through the entire requirement graph. Other originals
 * remain mandatory in the full read/check union, never presumed reviewed here. */
export function requirementDecisionUnitIndex(project: Project) {
  const pairs = questionAnswerUnitIndex(project);
  const questions = new Set(project.questions.map(q => q.id));
  const sources = new Map(project.sources.map(s => [s.id, s]));
  const requirements = new Map(project.requirements.map(r => [r.id, r]));
  return (included: Iterable<string>): string[] => {
    const ids = new Set(included);
    for (const id of [...ids]) for (const sourceID of requirements.get(id)?.sourceIDs ?? []) {
      const source = sources.get(sourceID);
      if (questions.has(sourceID) || source?.questionID) ids.add(sourceID);
    }
    return pairs(ids);
  };
}

/** Existing proposals are duplicate-check material, not confirmed preferences. */
export function pendingQuestionIDs(project: Project, review: EpicReview, union: Iterable<string>): string[] {
  const included = new Set(union);
  return project.questions.filter(q => q.status === "pending"
    && (review.epicIDs.includes(q.epicID) || q.epicID === "project" || included.has(q.id))).map(q => q.id);
}

function supportingContext(project: Project, base: ContextPack, pending = false, decisions = false): { context: ContextPack; addedIDs: string[] } {
  const original = new Set(base.manifest.includedIDs);
  const union = new Set([...original, ...base.manifest.omittedIDs]);
  const pendingIDs = pending ? pendingQuestionIDs(project, base.manifest.epicReview!, union) : [];
  const seeds = pending ? [...original, ...pendingIDs] : original;
  const addedIDs = (decisions ? requirementDecisionUnitIndex(project)(seeds) : questionAnswerUnitIDs(project, seeds)).filter(id => !original.has(id)).sort();
  const allowed = new Set([...union, ...(pending ? questionAnswerUnitIDs(project, pendingIDs) : [])]);
  if (addedIDs.some(id => !allowed.has(id))) throw new Error("Linked recovery cannot expand beyond original evidence and exact scoped pending question units.");
  const data = expandedEvidence(base.data), additions = new Set(addedIDs);
  for (const field of ["sources", "questions", "requirements", "research"] as const) {
    if (!Array.isArray(data[field])) throw new Error("Linked evidence recovery requires exact record arrays.");
    data[field] = [...data[field], ...project[field].filter(record => additions.has(record.id))];
  }
  let wire: unknown = data;
  for (const encode of [shareRepeatedText, shareRepeatedIdentifiers, shareRecordStructure]) {
    const next = encode(wire).data; if (JSON.stringify(next).length < JSON.stringify(wire).length) wire = next;
  }
  const context = { ...base, data: wire, manifest: { ...base.manifest,
    includedIDs: [...base.manifest.includedIDs, ...addedIDs], omittedIDs: base.manifest.omittedIDs.filter(id => !additions.has(id)),
    characters: JSON.stringify(wire).length, sectionCharacters: Object.fromEntries(Object.entries(wire as object).map(([key, value]) => [key, JSON.stringify(value).length])) } };
  if (reservedStageCharacters(context) > 96000) throw new ContextBudgetError({ ...context.manifest, characters: reservedStageCharacters(context), budget: 96000 });
  return { context, addedIDs };
}

/** Prose supplies an existing-record navigation hint only, never proof that the
 * blocker is resolved. A new paid verdict must check the unchanged draft. */
export function planLinkedEvidenceRecovery(project: Project, review: EpicReview, work: EpicStages, attempts: number,
  reason: string | undefined, contexts: ContextPack[]): Support | undefined {
  const connected = planConnectedComparisonRecovery(project, work, attempts, contexts);
  if (connected) return connected;
  // Existing paid candidate schedules keep their exact layout, prefix and
  // attempts. Supplement only this reached step from its ORIGINAL union; a new
  // paid response is still required. No new allowance or automatic retry.
  if (work.discoveryPolicy) {
    if (work.phase === "complete" || attempts < 1 || attempts >= 3 || !reason
      || !/\b(original|linked|supporting|source|question|answer|decision|requirement)s?\b/i.test(reason)
      || !/\b(not displayed|not shown|missing|unavailable|needed|provide)\b/i.test(reason)
       || work.linkedEvidence?.some(s => s.fromReceipt === work.receipts.length)
       || work.candidateAccess?.some(s => s.fromReceipt === work.receipts.length)
        || work.citationCorrections?.some(c => c.fromReceipt === work.receipts.length)) return;
    try {
      const base = work.phase === "discover" ? contexts[epicDiscoveryBatch(work, work.nextBatch)]!
        : epicVerificationContexts(project, contexts, work)[work.nextBatch]!;
      if (work.phase === "discover") {
        const union = new Set([...base.manifest.includedIDs, ...base.manifest.omittedIDs]);
        const boundary = (value: string | undefined) => !value || !/[A-Za-z0-9:_-]/.test(value);
        const requestedIDs = [...union].filter(id => {
          const at = reason.indexOf(id);
          return at >= 0 && boundary(reason[at - 1]) && boundary(reason[at + id.length]);
        }).sort();
        const unknown = (reason.match(/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}/g) ?? []).some(id => !union.has(id));
        if (!unknown && requestedIDs.length && requestedIDs.length <= 8
          && requestedIDs.some(id => !base.manifest.includedIDs.includes(id))) {
          const context = legacyCandidateComparison(project, base, work.candidates, requestedIDs);
          const addedIDs = context.manifest.includedIDs.filter(id => !base.manifest.includedIDs.includes(id)).sort();
          if (addedIDs.length && addedIDs.length <= 32) {
            epicStageContext(context, work);
            return { format: 1, kind: "candidate-comparisons-v3", requestedIDs, fromReceipt: work.receipts.length, addedIDs,
              prefixKey: hash(work.receipts), draftKey: hash(work.candidates),
              beforeEvidenceKey: retrievalEvidenceBasis(base).key, afterEvidenceKey: retrievalEvidenceBasis(context).key };
          }
        }
      }
      const { context, addedIDs } = supportingContext(project, base, false, true);
      if (!addedIDs.length || addedIDs.length > 32) return;
      epicStageContext(context, work);
      return { format: 1, kind: "requirement-decisions-v2", fromReceipt: work.receipts.length, addedIDs,
        prefixKey: hash(work.receipts), draftKey: hash(work.candidates),
        beforeEvidenceKey: retrievalEvidenceBasis(base).key, afterEvidenceKey: retrievalEvidenceBasis(context).key };
    } catch (error) { if (error instanceof ContextBudgetError) return; throw error; }
  }
  if (!["staged-records-v4", "staged-dense-records-v5"].includes(review.contextPolicy ?? "") || work.phase === "complete" || work.verification || work.discoveryPolicy
    || attempts < 1 || attempts >= 3 || !reason || work.linkedEvidence?.some(support => support.fromReceipt === work.receipts.length || support.kind === "pending-questions-v1")
    || work.citationCorrections?.some(correction => correction.fromReceipt === work.receipts.length)) return;
  // Narrow navigation hint, never a semantic verdict. Supply every pending record
  // in scope, including ones the old union omitted; never choose a prose subset.
  const pending = /\bpending questions\b/i.test(reason) && /\b(not displayed|not shown|unavailable|provide|missing)\b/i.test(reason)
    && /\b(wording|options|full|text)\b/i.test(reason);
  if (work.phase !== "validate" && !pending) return;
  try {
    const base = contexts[work.nextBatch]!, { context, addedIDs } = supportingContext(project, base, pending);
    // Pending records can be outside the old union. Keep them visible through
    // every remaining request, especially validation of later-created drafts.
    if (pending) for (const next of contexts) supportingContext(project, next, true);
    if (!addedIDs.length || addedIDs.length > 32 || !pending && !addedIDs.some(id => {
      const at = reason.indexOf(id), boundary = (value: string | undefined) => !value || !/[A-Za-z0-9:_-]/.test(value);
      return at >= 0 && boundary(reason[at - 1]) && boundary(reason[at + id.length]);
    })) return;
    epicStageContext(context, work); // Same selected-model capacity and request profile at dispatch.
    return { format: 1, ...(pending ? { kind: "pending-questions-v1" as const } : {}), fromReceipt: work.receipts.length, addedIDs, prefixKey: hash(work.receipts), draftKey: hash(work.candidates),
      beforeEvidenceKey: retrievalEvidenceBasis(base).key, afterEvidenceKey: retrievalEvidenceBasis(context).key };
  } catch (error) {
    if (error instanceof ContextBudgetError) return;
    throw error;
  }
}

/** Explicit continuation only: enrich an unfinished old paid load, never replace
 * its authenticated ledger, completed prefix, draft or remaining allowance. */
export function planConnectedComparisonRecovery(project: Project, work: EpicStages, attempts: number, contexts: ContextPack[]): Support | undefined {
  const index = work.receipts.length;
  const load = work.candidateAccess?.find(entry => entry.fromReceipt === index && "retrieveEvidence" in entry.request);
  if (work.discoveryPolicy !== "candidate-pool-v3" || work.phase !== "discover" || attempts < 1 || attempts >= 3
    || !load || load.windowPolicy || work.linkedEvidence?.some(s => s.fromReceipt === index)
    || work.citationCorrections?.some(c => c.fromReceipt === index) || !("retrieveEvidence" in load.request)) return;
  try {
    const base = contexts[epicDiscoveryBatch(work, work.nextBatch)]!;
    const before = candidatePoolStageBase(project, work, base, index, work.candidates);
    const requestedIDs = load.request.retrieveEvidence.recordIDs;
    const after = candidateComparisonContext(project, base, work.candidates, requestedIDs, undefined, "exact-budget-v2", "connected-window-v1");
    const addedIDs = after.manifest.includedIDs.filter(id => !before.manifest.includedIDs.includes(id)).sort();
    if (!addedIDs.length || addedIDs.length > 128) return;
    const support: Support = { format: 1, kind: "connected-window-v4", fromReceipt: index, requestedIDs: [...requestedIDs], addedIDs,
      prefixKey: hash(work.receipts), draftKey: hash(work.candidates),
      beforeEvidenceKey: retrievalEvidenceBasis(before).key, afterEvidenceKey: retrievalEvidenceBasis(after).key };
    if (JSON.stringify([...(work.linkedEvidence?.filter(s => s.kind === "connected-window-v4") ?? []), support]).length > 32768) return;
    return support;
  } catch (error) { if (error instanceof ContextBudgetError) return; throw error; }
}

const failedContextKey = (manifest: ContextPack["manifest"]) => hash({
  includedIDs: [...manifest.includedIDs].sort(), omittedIDs: [...manifest.omittedIDs].sort(), characters: manifest.characters,
});
class FailedLoadInventoryError extends Error {}
function prioritizedFailedComparisons(project: Project, base: ContextPack, ids: string[]): string[] {
  const targets = project.requirements.filter(r => base.manifest.epicReview!.recordIDs.includes(r.id)).slice(0, 8);
  const sources = new Set(targets.flatMap(r => r.sourceIDs));
  const selected = new Set(ids);
  const ranked = project.requirements.filter(r => selected.has(r.id)).map(r => ({
    id: r.id, links: r.sourceIDs.filter(id => sources.has(id)).length,
    score: Math.max(0, ...targets.map(target => wordingSimilarity(target.statement.slice(0, 2048), r.statement.slice(0, 2048)))),
  }));
  return ranked.sort((a, b) => b.links - a.links || b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map(r => r.id);
}

/** Reproduce the saved oversized inventory, not an unavailable model request.
 * This is local evidence selection only; never invent request order or reason. */
function failedLoadComparison(project: Project, work: EpicStages, base: ContextPack, draft: Analysis,
  comparisonIDs: string[], sourceJobID: string, expectedKey: string, priority = false): ContextPack {
  const ordered = priority ? prioritizedFailedComparisons(project, base, comparisonIDs) : [...comparisonIDs].sort();
  if (new Set(comparisonIDs).size !== comparisonIDs.length
    || JSON.stringify(comparisonIDs) !== JSON.stringify(ordered))
    throw new FailedLoadInventoryError("Failed-load comparison identities must retain their canonical inventory order.");
  let failure: ContextBudgetError | undefined;
  try { candidateComparisonContext(project, base, draft, comparisonIDs, undefined, "exact-budget-v2", "connected-window-v1"); }
  catch (error) { if (!(error instanceof ContextBudgetError)) throw error; failure = error; }
  if (!failure || failedContextKey(failure.manifest) !== expectedKey)
    throw new FailedLoadInventoryError("Failed-load recovery does not reproduce its original oversized evidence inventory.");
  const context = candidateComparisonContext(project, base, draft, comparisonIDs, undefined,
    "bounded-admission-v3", "connected-window-v1", undefined,
    { policy: priority ? "failed-context-priority-v2" : "failed-context-inventory-v1", sourceJobID, failedContextKey: expectedKey });
  const before = candidatePoolStageBase(project, work, base, work.receipts.length, draft);
  context.epicCandidatePool = { ...before.epicCandidatePool!, attempts: 2, navigation: false, loadUsed: true };
  return context;
}

/** Explicit continuation of a two-attempt packing failure. The failed manifest
 * can authorize a local inventory selection, never a fabricated paid load. */
export function planFailedLoadRecovery(project: Project, work: EpicStages, attempts: number,
  contexts: ContextPack[], prior: Job): Support | undefined {
  const index = work.receipts.length, manifest = prior.context;
  const entries = work.candidateAccess?.filter(entry => entry.fromReceipt === index) ?? [];
  if (prior.status !== "failed" || !prior.diagnostic?.startsWith("Project context exceeds the bounded input budget")
    || prior.projectID !== project.id || !manifest?.epicReview || manifest.characters <= 96000
    || manifest.epicReview.inputKey !== contexts[0]?.manifest.epicReview?.inputKey
    || work.discoveryPolicy !== "candidate-pool-v3" || work.phase !== "discover" || attempts !== 2
    || entries.length !== 1 || !("searchEvidence" in entries[0]!.request) || entries[0]!.attempt !== 1
    || work.linkedEvidence?.some(s => s.fromReceipt === index) || work.citationCorrections?.some(c => c.fromReceipt === index)) return;
  try {
    const base = contexts[epicDiscoveryBatch(work, work.nextBatch)]!;
    const before = candidatePoolStageBase(project, work, base, index, work.candidates);
    const detailed = new Set(before.manifest.includedIDs), failedIDs = new Set(manifest.includedIDs);
    const candidates = project.requirements.filter(r => failedIDs.has(r.id) && !detailed.has(r.id)).map(r => r.id);
    if (!candidates.length || candidates.length > 8) return;
    const comparisonIDs = prioritizedFailedComparisons(project, base, candidates);
    const key = failedContextKey(manifest);
    const after = failedLoadComparison(project, work, base, work.candidates, comparisonIDs, prior.id, key, true);
    const addedIDs = after.manifest.includedIDs.filter(id => !detailed.has(id)).sort();
    if (!addedIDs.length || addedIDs.length > 128) return;
    const support: Support = { format: 1, kind: "failed-load-priority-v6", fromReceipt: index,
      comparisonIDs, sourceJobID: prior.id, failedContextKey: key, addedIDs,
      prefixKey: hash(work.receipts), draftKey: hash(work.candidates),
      beforeEvidenceKey: retrievalEvidenceBasis(before).key, afterEvidenceKey: retrievalEvidenceBasis(after).key };
    if (JSON.stringify([...(work.linkedEvidence ?? []), support]).length > 32768) return;
    return support;
  } catch (error) { if (error instanceof ContextBudgetError || error instanceof FailedLoadInventoryError) return; throw error; }
}

/** Recompute supplementation for replay and dispatch; no original batch or receipt
 * is rewritten. The prefix/draft authenticate activation; pending inventories stay
 * visible thereafter, while older linked-pair support remains one-step-only. */
export function linkedEvidenceStageBase(project: Project, work: EpicStages, base: ContextPack, index: number, draft: Analysis): ContextPack {
  const support = work.linkedEvidence?.find(value => value.fromReceipt === index)
    ?? work.linkedEvidence?.find(value => value.kind === "pending-questions-v1" && value.fromReceipt < index);
  if (!support) return candidatePoolStageBase(project, work, base, index, draft);
  if (support.kind === "failed-load-window-v5" || support.kind === "failed-load-priority-v6") {
    const entries = work.candidateAccess?.filter(entry => entry.fromReceipt === index) ?? [];
    if (entries.length !== 1 || entries[0]!.attempt !== 1 || !("searchEvidence" in entries[0]!.request))
      throw new Error("Failed-load recovery must retain its original paid search and unavailable load attempt.");
    const before = candidatePoolStageBase(project, work, base, index, draft);
    // Replay at the original boundary even after later proposal receipts exist.
    const reached = { ...work, receipts: work.receipts.slice(0, index) };
    const context = failedLoadComparison(project, reached, base, draft, support.comparisonIDs!, support.sourceJobID!, support.failedContextKey!,
      support.kind === "failed-load-priority-v6");
    const addedIDs = context.manifest.includedIDs.filter(id => !before.manifest.includedIDs.includes(id)).sort();
    if (support.prefixKey !== hash(work.receipts.slice(0, index)) || support.draftKey !== hash(draft)
      || JSON.stringify(support.addedIDs) !== JSON.stringify(addedIDs)
      || support.beforeEvidenceKey !== retrievalEvidenceBasis(before).key || support.afterEvidenceKey !== retrievalEvidenceBasis(context).key)
      throw new Error("Failed-load recovery differs from its paid prefix, draft or local comparison inventory.");
    return context;
  }
  if (support.kind === "connected-window-v4") {
    const load = work.candidateAccess?.find(entry => entry.fromReceipt === index && "retrieveEvidence" in entry.request);
    if (!load || load.windowPolicy || !("retrieveEvidence" in load.request)
      || JSON.stringify(support.requestedIDs) !== JSON.stringify(load.request.retrieveEvidence.recordIDs))
      throw new Error("Connected comparison recovery must retain its original exact-load request.");
    const before = candidatePoolStageBase(project, work, base, index, draft);
    const context = candidateComparisonContext(project, base, draft, support.requestedIDs!, undefined, "exact-budget-v2", "connected-window-v1");
    const addedIDs = context.manifest.includedIDs.filter(id => !before.manifest.includedIDs.includes(id)).sort();
    if (support.prefixKey !== hash(work.receipts.slice(0, index)) || support.draftKey !== hash(draft)
      || JSON.stringify(support.addedIDs) !== JSON.stringify(addedIDs)
      || support.beforeEvidenceKey !== retrievalEvidenceBasis(before).key || support.afterEvidenceKey !== retrievalEvidenceBasis(context).key)
      throw new Error("Connected comparison recovery differs from its paid prefix, draft or exact originals.");
    context.epicCandidatePool = { ...before.epicCandidatePool!, navigation: false };
    return context;
  }
  const context = support.kind === "candidate-comparisons-v3"
    ? legacyCandidateComparison(project, base, draft, support.requestedIDs!)
    : supportingContext(project, base, support.kind === "pending-questions-v1", support.kind === "requirement-decisions-v2").context;
  const addedIDs = context.manifest.includedIDs.filter(id => !base.manifest.includedIDs.includes(id)).sort();
  // Replay authenticates the frozen activation boundary before any later receipt.
  // Later batches have their own deterministic supplemented evidence hashes.
  if (support.prefixKey !== hash(work.receipts.slice(0, support.fromReceipt)) || support.fromReceipt === index && (support.draftKey !== hash(draft)
    || JSON.stringify(support.addedIDs) !== JSON.stringify(addedIDs)
    || support.beforeEvidenceKey !== retrievalEvidenceBasis(base).key || support.afterEvidenceKey !== retrievalEvidenceBasis(context).key))
    throw new Error("Linked evidence recovery differs from its frozen draft, original receipts or supporting records.");
  return candidatePoolStageBase(project, work, context, index, draft);
}

/** Explicit continuation of an old paid blocker only. Its original policy,
 * completed receipts and attempts stay unchanged; the new window is versioned
 * by the support kind and cannot authorize further navigation or a skipped check. */
function legacyCandidateComparison(project: Project, base: ContextPack, draft: Analysis, requestedIDs: string[]): ContextPack {
  if (new Set(requestedIDs).size !== requestedIDs.length) throw new Error("Duplicate candidate comparison originals.");
  const context = candidateComparisonContext(project, base, draft, requestedIDs);
  context.data = { ...(context.data as object), candidateComparisonWindow: { format: 1, policy: "exact-blocked-comparisons-v1",
    instruction: "Exact missing originals supplied on explicit continuation. Other proposal background is unread and remains mandatory during verification. Preserve the paid draft and original attempt ceiling." } };
  context.epicCandidatePool = { attempts: 0, navigation: false };
  context.manifest.characters = JSON.stringify(context.data).length;
  context.manifest.sectionCharacters = { ...context.manifest.sectionCharacters,
    candidateComparisonWindow: JSON.stringify((context.data as { candidateComparisonWindow: unknown }).candidateComparisonWindow).length };
  const characters = reservedStageCharacters(context);
  if (characters > 96000) throw new ContextBudgetError({ ...context.manifest, characters });
  return context;
}

/** Old canonical layouts may omit these proposals entirely. Their ordinary plan
 * key alone cannot prove a supplemented pending inventory is still current. */
export function pendingEvidenceCompatible(project: Project, work: EpicStages | undefined, contexts: ContextPack[] | undefined): boolean {
  const supports = work?.linkedEvidence?.filter(s => s.kind === "pending-questions-v1") ?? [];
  if (!supports.length) return true;
  if (!contexts || !work) return false;
  try {
    return supports.every(s => {
      const base = contexts[(s.fromReceipt + (work.collectionBaseline?.reads ?? 0)) % work.batches]!, { context, addedIDs } = supportingContext(project, base, true);
      return s.prefixKey === hash(work.receipts.slice(0, s.fromReceipt)) && JSON.stringify(s.addedIDs) === JSON.stringify(addedIDs)
        && s.beforeEvidenceKey === retrievalEvidenceBasis(base).key && s.afterEvidenceKey === retrievalEvidenceBasis(context).key;
    });
  } catch { return false; } // Missing/changed/oversized evidence is not current.
}
