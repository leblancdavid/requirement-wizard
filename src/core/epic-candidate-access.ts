import { createHash } from "node:crypto";
import type { Project, Analysis } from "./model.js";
import type { ContextPack } from "./context.js";
import type { EpicStages } from "./gap-retrieval.js";
import { expandedEvidence } from "./gap-retrieval.js";
import { canonicalJSON } from "./assessment-identity.js";
import { searchSavedEvidence, searchCandidateEvidence, searchEvidenceSchema } from "./gap-navigation.js";
import { candidateAccessSchema, candidateLoadSchema } from "./epic-candidate-access-types.js";
import { requirementDecisionUnitIndex, pendingQuestionIDs } from "./epic-linked-evidence.js";
import { shareRepeatedText, shareRepeatedIdentifiers, shareRecordStructure } from "./working-set.js";
import { reservedStageCharacters } from "./epic-stage-context.js";
import { ContextBudgetError } from "./context.js";
import { connectedComparisonWindow, type ComparisonWindowProfile } from "./epic-comparison-window.js";

const digest = (value: unknown) => createHash("sha256").update(canonicalJSON(value)).digest("hex");
const fields = ["sources", "questions", "requirements", "research"] as const;
type Access = NonNullable<EpicStages["candidateAccess"]>[number];
const contextKey = (context: ContextPack) => digest([context.data, context.manifest.includedIDs, context.manifest.omittedIDs]);

/** New proposal-only selection, with no paid request or completed-read credit.
 * Fall back to the original fitting frontier if the expanded pins cannot fit. */
export function seedCandidatePoolContext(project: Project, base: ContextPack, draft: Analysis, profile?: ComparisonWindowProfile): ContextPack {
  try {
    return candidateComparisonContext(project, base, draft, [], undefined, undefined, "connected-window-v1",
      profile, undefined, undefined, true);
  } catch (error) {
    if (!(error instanceof ContextBudgetError)) throw error;
    return base;
  }
}

/** Repack only the proposal's comparison window. Unselected originals remain
 * explicitly unread and stay mandatory in the unchanged verification schedule.
 * Human/record bodies are never shortened; oversized indispensable units block. */
export function candidateComparisonContext(project: Project, original: ContextPack, draft: Analysis, requested: string[], searchResult?: Access["searchResult"], loadPolicy?: Access["loadPolicy"],
  windowPolicy?: Access["windowPolicy"], profile?: ComparisonWindowProfile,
  admissionBasis?: { policy: "failed-context-inventory-v1" | "failed-context-priority-v2"; sourceJobID: string; failedContextKey: string },
  alreadyDetailedRecordIDs?: string[], seed = false): ContextPack {
  const union = new Set([...original.manifest.includedIDs, ...original.manifest.omittedIDs]);
  const unavailableAdmission = loadPolicy === "unavailable-scoped-v6";
  const idempotent = loadPolicy === "idempotent-scoped-v5" || unavailableAdmission;
  const scopedAdmission = loadPolicy === "scoped-admission-v4" || idempotent;
  const comparisonIDs = unavailableAdmission ? requested.filter(id => union.has(id)) : requested;
  if (!unavailableAdmission && requested.some(id => !union.has(id))) throw new Error("Candidate comparison requested an original outside its mandatory evidence union.");
  const units = requirementDecisionUnitIndex(project);
  const pinned = units([...original.manifest.epicReview!.recordIDs,
    ...project.sources.filter(s => s.kind === "initial" && union.has(s.id)).map(s => s.id),
    ...pendingQuestionIDs(project, original.manifest.epicReview!, union),
    ...draft.questions.flatMap(q => q.evidenceIDs ?? [])]);
  const requirements = new Map(project.requirements.map(r => [r.id, r]));
  const sources = new Map(project.sources.map(s => [s.id, s]));
  const selected = new Set(comparisonIDs);
  for (const id of comparisonIDs) {
    for (const sourceID of requirements.get(id)?.sourceIDs ?? []) if (union.has(sourceID)) selected.add(sourceID);
    const target = sources.get(id)?.requirementID;
    if (target && union.has(target)) selected.add(target);
  }
  const additions = units(selected);
  // Shared decisions already pinned in this window are not additional loads.
  // Count only genuinely new originals, without dropping any linked evidence.
  const pinnedIDs = new Set(pinned);
  if (!loadPolicy && additions.filter(id => !pinnedIDs.has(id)).length > 32)
    throw new Error("Candidate comparison exceeds the 32-original exact-load bound.");
  const required = new Set([...pinned, ...additions]);
  if ((scopedAdmission ? pinned : [...required]).some(id => !union.has(id))) throw new Error("Candidate comparison cannot invent missing pinned original evidence.");
  const metadata = expandedEvidence(original.data);
  delete metadata.savedEvidenceSearch;
  delete metadata.candidateLoadAdmission;
  const admittedLoad = loadPolicy === "bounded-admission-v3" || scopedAdmission;
  const requestedUnits = admittedLoad ? (idempotent ? [...new Set(requested)] : requested).map(id => {
    if (unavailableAdmission && !union.has(id))
      return { id, group: [id], unavailable: true, outsideScopeWorkspaceReferences: 0, outsideUnion: true };
    const selected = new Set([id]);
    let outsideScopeWorkspaceReferences = 0;
    for (const sourceID of requirements.get(id)?.sourceIDs ?? []) {
      if (scopedAdmission && !union.has(sourceID) && sources.get(sourceID)?.kind === "workspace")
        outsideScopeWorkspaceReferences++;
      else selected.add(sourceID);
    }
    const target = sources.get(id)?.requirementID;
    if (target && union.has(target)) selected.add(target);
    const group = units(selected);
    const unavailable = group.some(recordID => !union.has(recordID));
    if (unavailable && !scopedAdmission) throw new Error("Candidate load cannot invent missing original support.");
    return { id, group, unavailable, outsideScopeWorkspaceReferences, outsideUnion: !union.has(id) };
  }) : [];
  const render = (included: Set<string>): ContextPack => {
    const data = { ...metadata };
    for (const field of fields) data[field] = project[field].filter(record => included.has(record.id));
    if (searchResult) data.savedEvidenceSearch = searchResult;
    if (admittedLoad) data.candidateLoadAdmission = {
      format: 1, requestedIDs: requested,
      ...(admissionBasis ? { basis: admissionBasis } : {}),
      ...(idempotent ? { redundantRequest: {
        duplicateIDs: [...new Set(requested.filter((id, index) => requested.indexOf(id) !== index))],
        alreadyDetailedRecordIDs: alreadyDetailedRecordIDs ?? [...new Set(requested)].filter(id => original.manifest.includedIDs.includes(id)),
        limitation: "Repeated IDs are one logical comparison unit. Already-detailed IDs describe record bodies only, not whether their entire support was detailed. This load still spends its original navigation attempt and permits only final analysis next; no new allowance, review authority or completed check is created.",
      } } : {}),
      loadedIDs: requestedUnits.filter(unit => unit.group.every(id => included.has(id))).map(unit => unit.id),
      unreadIDs: requestedUnits.filter(unit => !unit.group.every(id => included.has(id))).map(unit => unit.id),
      ...(scopedAdmission ? {
        outsideScopeWorkspaceReferences: requestedUnits.filter(unit => unit.outsideScopeWorkspaceReferences)
          .map(unit => ({ recordID: unit.id, count: unit.outsideScopeWorkspaceReferences })),
        unreadReasons: requestedUnits.filter(unit => !unit.group.every(id => included.has(id))).map(unit => ({
          recordID: unit.id, reason: unavailableAdmission && unit.outsideUnion ? "requested-original-outside-frozen-union"
            : unit.unavailable ? "required-support-outside-frozen-union" : "context-budget",
        })),
        scopeLimitation: "Workspace observations outside the frozen evidence union remain unread and uncitable; their reference counts do not load their bodies or establish human preferences. The original requirement wording/references and all in-scope direct support are preserved. Missing human or unknown support prevents admission of that entire requested unit. No evidence union or verification scope is expanded.",
      } : {}),
      limitation: "Bounded exact load: complete requested units are admitted in request order when they fit. Unread requested units did not fit this comparison window; no missing body was truncated, summarized or reviewed. No further load or attempt is granted. Use loaded originals for independent proposals, or report the specific indispensable unread comparison. All omitted originals remain mandatory for verification of surviving proposals.",
    };
    let wire: unknown = data;
    for (const encode of [shareRepeatedText, shareRepeatedIdentifiers, shareRecordStructure]) {
      const next = encode(wire).data;
      if (JSON.stringify(next).length < JSON.stringify(wire).length) wire = next;
    }
    const next: ContextPack = { data: wire, manifest: { ...original.manifest, budget: 96000,
      includedIDs: fields.flatMap(field => project[field].filter(record => included.has(record.id)).map(record => record.id)),
      omittedIDs: [...union].filter(id => !included.has(id)),
      characters: JSON.stringify(wire).length,
      sectionCharacters: Object.fromEntries(Object.entries(wire as object).map(([key, value]) => [key, JSON.stringify(value).length])),
      selectionReason: `${original.manifest.selectionReason} Proposal comparison window only: exact pinned decisions, incoming draft citations and requested originals. Removed background is explicitly unread, not removed from mandatory verification.`,
    } };
    const characters = reservedStageCharacters(next);
    if (characters > 96000) throw new ContextBudgetError({ ...next.manifest, characters });
    return next;
  };
  if (admittedLoad) {
    // The response spends the same navigation attempt even when its requested
    // union cannot fit. Preserve the complete request and explicitly expose every
    // unread unit instead of failing before the remaining final analysis.
    let admitted = new Set(pinned);
    render(admitted); // Pinned overflow remains a genuine hard blocker.
    for (const unit of requestedUnits) {
      if (unit.unavailable) continue;
      const next = new Set([...admitted, ...unit.group]);
      try { render(next); admitted = next; }
      catch (error) { if (!(error instanceof ContextBudgetError)) throw error; }
    }
    if (!windowPolicy) return render(admitted);
    return connectedComparisonWindow(project, original, admitted, comparisonIDs, render, profile);
  }
  if (!windowPolicy) return render(required);
  const context = connectedComparisonWindow(project, original, required, requested, render, profile, seed);
  context.manifest.selectionReason += " Connected window v1: bounded structural/lexical retrieval retains complete optional comparison units when they fit. Ranking is not a semantic verdict; all omitted originals remain unread and mandatory in verification.";
  return context;
}

function applyAccess(project: Project, original: ContextPack, current: ContextPack, draft: Analysis, entry: Pick<Access, "request" | "loadPolicy" | "windowPolicy" | "searchPolicy">) {
  if ("searchEvidence" in entry.request) {
    if (entry.request.searchEvidence.cursor) throw new Error("Candidate pooling permits one bounded search, not cursor paging.");
    const searchResult = entry.searchPolicy === "ranked-literal-v2"
      ? searchCandidateEvidence(project, current, entry.request) : searchSavedEvidence(project, current, entry.request);
    return { context: candidateComparisonContext(project, original, draft, [], searchResult, undefined, entry.windowPolicy), searchResult };
  }
  const { recordIDs } = candidateLoadSchema.parse(entry.request).retrieveEvidence;
  if (!["idempotent-scoped-v5", "unavailable-scoped-v6"].includes(entry.loadPolicy ?? "")
    && (new Set(recordIDs).size !== recordIDs.length || recordIDs.every(id => current.manifest.includedIDs.includes(id))))
    throw new Error("Candidate comparison must load distinct, not-already-detailed originals.");
  return { context: candidateComparisonContext(project, original, draft, recordIDs, undefined, entry.loadPolicy, entry.windowPolicy,
    undefined, undefined, ["idempotent-scoped-v5", "unavailable-scoped-v6"].includes(entry.loadPolicy ?? "")
      ? [...new Set(recordIDs)].filter(id => current.manifest.includedIDs.includes(id)) : undefined), searchResult: undefined };
}

/** Reconstruct paid navigation from the saved revision before dispatch or replay.
 * Search labels never become citations; only exact loads enter includedIDs. */
export function candidatePoolStageBase(project: Project, work: EpicStages, base: ContextPack, index: number, draft: Analysis): ContextPack {
  const original = base;
  if (work.proposalWindowPolicy && index < (work.discoveryPolicy ? Math.min(3, work.batches) : 0)) {
    // A new local selection policy, not synthetic paid navigation. Old paid
    // schedules without the marker retain their original proposal packets.
    base = seedCandidatePoolContext(project, base, draft);
  }
  const entries = work.candidateAccess?.filter(entry => entry.fromReceipt === index) ?? [];
  if (!entries.length) return base;
  if (work.discoveryPolicy !== "candidate-pool-v3") throw new Error("Candidate comparison access requires its original policy.");
  let current = base;
  for (const [offset, entry] of entries.entries()) {
    if (entry.prefixKey !== digest(work.receipts.slice(0, index)) || entry.draftKey !== digest(draft)
      || entry.beforeKey !== contextKey(current)
      || offset && entry.attempt <= entries[offset - 1]!.attempt
      || offset && "searchEvidence" in entry.request
      || entries.slice(0, offset).some(prior => "retrieveEvidence" in prior.request))
      throw new Error("Candidate comparison differs from its paid prefix, draft or original request order.");
    const replay = applyAccess(project, original, current, draft, entry);
    if (canonicalJSON(replay.searchResult ?? null) !== canonicalJSON(entry.searchResult ?? null) || entry.afterKey !== contextKey(replay.context))
      throw new Error("Candidate comparison differs from its original exact search/load result.");
    current = replay.context;
  }
  // Dispatch advice only, outside data/manifests and all paid evidence keys.
  // Derive it from THIS frontier's authenticated ledger, not prior frontiers.
  return { ...current, epicCandidatePool: { ...current.epicCandidatePool, attempts: entries.at(-1)!.attempt,
    ...(entries.some(entry => "searchEvidence" in entry.request) ? { searchUsed: true as const } : {}),
    ...(entries.some(entry => "retrieveEvidence" in entry.request) ? { loadUsed: true as const } : {}) } };
}

/** Called only after the adapter attempt is durably charged. Navigation consumes
 * the SAME three attempts as final analysis, never a new allowance or hidden retry. */
export function recordCandidateAccess(project: Project, work: EpicStages, original: ContextPack, current: ContextPack, attempt: number, raw: unknown) {
  if (work.discoveryPolicy !== "candidate-pool-v3" || work.phase !== "discover" || attempt < 1 || attempt >= 3)
    throw new Error("Candidate comparison needs a remaining final-analysis attempt.");
  if (work.linkedEvidence?.some(s => s.fromReceipt === work.receipts.length)
    || work.citationCorrections?.some(c => c.fromReceipt === work.receipts.length))
    throw new Error("Candidate navigation cannot replace a supplemented or rejected original proposal request.");
  const request = raw && typeof raw === "object" && "searchEvidence" in raw
    ? searchEvidenceSchema.parse(raw) : candidateLoadSchema.parse(raw);
  const previous = work.candidateAccess?.filter(entry => entry.fromReceipt === work.receipts.length) ?? [];
  if (previous.some(entry => "retrieveEvidence" in entry.request) || "searchEvidence" in request && (attempt !== 1 || previous.length))
    throw new Error("Candidate pooling permits at most one search followed by one exact load per proposal frontier.");
  const loadPolicy = "retrieveEvidence" in request ? "unavailable-scoped-v6" as const : undefined;
  const searchPolicy = "searchEvidence" in request ? "ranked-literal-v2" as const : undefined;
  const windowPolicy = "connected-window-v1" as const;
  const applied = applyAccess(project, original, current, work.candidates, { request, loadPolicy, windowPolicy, searchPolicy });
  const entry = candidateAccessSchema.parse({ fromReceipt: work.receipts.length, attempt, request, windowPolicy, ...(loadPolicy ? { loadPolicy } : {}),
    ...(searchPolicy ? { searchPolicy } : {}),
    prefixKey: digest(work.receipts), draftKey: digest(work.candidates), beforeKey: contextKey(current),
    afterKey: contextKey(applied.context), ...(applied.searchResult ? { searchResult: applied.searchResult } : {}) });
  (work.candidateAccess ??= []).push(entry);
  // Dispatch may carry this already-validated exact result forward. Reopen and
  // final replay still authenticate the entire durable ledger independently.
  return { ...applied.context, epicCandidatePool: { ...applied.context.epicCandidatePool, attempts: attempt,
    ...(work.candidateAccess.some(e => e.fromReceipt === work.receipts.length && "searchEvidence" in e.request) ? { searchUsed: true as const } : {}),
    ...(work.candidateAccess.some(e => e.fromReceipt === work.receipts.length && "retrieveEvidence" in e.request) ? { loadUsed: true as const } : {}) } };
}
