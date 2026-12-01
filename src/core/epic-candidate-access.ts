import { createHash } from "node:crypto";
import type { Project, Analysis } from "./model.js";
import type { ContextPack } from "./context.js";
import type { EpicStages } from "./gap-retrieval.js";
import { expandedEvidence } from "./gap-retrieval.js";
import { canonicalJSON } from "./assessment-identity.js";
import { searchSavedEvidence, searchEvidenceSchema } from "./gap-navigation.js";
import { candidateAccessSchema, candidateLoadSchema } from "./epic-candidate-access-types.js";
import { requirementDecisionUnitIndex, pendingQuestionIDs } from "./epic-linked-evidence.js";
import { shareRepeatedText, shareRepeatedIdentifiers, shareRecordStructure } from "./working-set.js";
import { reservedStageCharacters } from "./epic-stage-context.js";
import { ContextBudgetError } from "./context.js";

const digest = (value: unknown) => createHash("sha256").update(canonicalJSON(value)).digest("hex");
const fields = ["sources", "questions", "requirements", "research"] as const;
type Access = NonNullable<EpicStages["candidateAccess"]>[number];
const contextKey = (context: ContextPack) => digest([context.data, context.manifest.includedIDs, context.manifest.omittedIDs]);

/** Repack only the proposal's comparison window. Unselected originals remain
 * explicitly unread and stay mandatory in the unchanged verification schedule.
 * Human/record bodies are never shortened; oversized indispensable units block. */
export function candidateComparisonContext(project: Project, original: ContextPack, draft: Analysis, requested: string[], searchResult?: Access["searchResult"]): ContextPack {
  const union = new Set([...original.manifest.includedIDs, ...original.manifest.omittedIDs]);
  if (requested.some(id => !union.has(id))) throw new Error("Candidate comparison requested an original outside its mandatory evidence union.");
  const units = requirementDecisionUnitIndex(project);
  const pinned = units([...original.manifest.epicReview!.recordIDs,
    ...project.sources.filter(s => s.kind === "initial" && union.has(s.id)).map(s => s.id),
    ...pendingQuestionIDs(project, original.manifest.epicReview!, union),
    ...draft.questions.flatMap(q => q.evidenceIDs ?? [])]);
  const requirements = new Map(project.requirements.map(r => [r.id, r]));
  const sources = new Map(project.sources.map(s => [s.id, s]));
  const selected = new Set(requested);
  for (const id of requested) {
    for (const sourceID of requirements.get(id)?.sourceIDs ?? []) if (union.has(sourceID)) selected.add(sourceID);
    const target = sources.get(id)?.requirementID;
    if (target && union.has(target)) selected.add(target);
  }
  const additions = units(selected);
  if (additions.length > 32) throw new Error("Candidate comparison exceeds the 32-original exact-load bound.");
  const included = new Set([...pinned, ...additions]);
  if ([...included].some(id => !union.has(id))) throw new Error("Candidate comparison cannot invent missing pinned original evidence.");
  const data = expandedEvidence(original.data);
  delete data.savedEvidenceSearch;
  for (const field of fields) data[field] = project[field].filter(record => included.has(record.id));
  if (searchResult) data.savedEvidenceSearch = searchResult;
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
}

function applyAccess(project: Project, original: ContextPack, current: ContextPack, draft: Analysis, entry: Pick<Access, "request">) {
  if ("searchEvidence" in entry.request) {
    if (entry.request.searchEvidence.cursor) throw new Error("Candidate pooling permits one bounded search, not cursor paging.");
    const searchResult = searchSavedEvidence(project, current, entry.request);
    return { context: candidateComparisonContext(project, original, draft, [], searchResult), searchResult };
  }
  const { recordIDs } = candidateLoadSchema.parse(entry.request).retrieveEvidence;
  if (new Set(recordIDs).size !== recordIDs.length || recordIDs.every(id => current.manifest.includedIDs.includes(id)))
    throw new Error("Candidate comparison must load distinct, not-already-detailed originals.");
  return { context: candidateComparisonContext(project, original, draft, recordIDs), searchResult: undefined };
}

/** Reconstruct paid navigation from the saved revision before dispatch or replay.
 * Search labels never become citations; only exact loads enter includedIDs. */
export function candidatePoolStageBase(project: Project, work: EpicStages, base: ContextPack, index: number, draft: Analysis): ContextPack {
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
    const replay = applyAccess(project, base, current, draft, entry);
    if (canonicalJSON(replay.searchResult ?? null) !== canonicalJSON(entry.searchResult ?? null) || entry.afterKey !== contextKey(replay.context))
      throw new Error("Candidate comparison differs from its original exact search/load result.");
    current = replay.context;
  }
  return current;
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
  const applied = applyAccess(project, original, current, work.candidates, { request });
  const entry = candidateAccessSchema.parse({ fromReceipt: work.receipts.length, attempt, request,
    prefixKey: digest(work.receipts), draftKey: digest(work.candidates), beforeKey: contextKey(current),
    afterKey: contextKey(applied.context), ...(applied.searchResult ? { searchResult: applied.searchResult } : {}) });
  (work.candidateAccess ??= []).push(entry);
}
