import { createHash } from "node:crypto";
import { z } from "zod";
import type { Job, Project, Submission } from "./model.js";
import { canonicalJSON } from "./assessment-identity.js";

const key = z.string().regex(/^[a-f0-9]{64}$/);
export const savedResponseChoiceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("requirement"), recordID: z.string().min(1).max(500) }).strict(),
  z.object({ kind: z.literal("source"), recordID: z.string().min(1).max(500) }).strict(),
  z.object({ kind: z.literal("custom"), text: z.string().min(1).max(12000).refine(s => !!s.trim()) }).strict(),
]);
export type SavedResponseChoice = z.infer<typeof savedResponseChoiceSchema>;
export const savedResponseResolutionSchema = z.object({ format: z.literal(1), policy: z.literal("saved-response-decision-v1"),
  id: z.string().uuid(), blockedJobID: z.string().uuid(), blockedWorkKey: key, conflictKey: key,
  sourceID: z.string().uuid(), atRevision: z.number().int().positive(), choice: savedResponseChoiceSchema,
  requirementIDs: z.array(z.string().min(1)).min(1).max(8), supersededRecordIDs: z.array(z.string().min(1)).max(16),
  text: z.string().min(1).max(30000), supersedesResolutionID: z.string().uuid().optional(),
}).strict();
export type SavedResponseResolution = z.infer<typeof savedResponseResolutionSchema>;
export const resolutionKey = (value: unknown) => createHash("sha256").update(canonicalJSON(value)).digest("hex");
export type SavedResponseConflict = { jobID: string; submissionID: string; key: string; reason: string;
  clarificationOnly?: true;
  input: { sourceID: string; text: string; question: string };
  requirements: { id: string; text: string; acceptance: string[] }[];
  relatedRequirements?: { id: string; text: string; acceptance: string[] }[];
  unavailableRelatedRequirements?: number;
  sources: { id: string; text: string; question: string }[];
};

/** Diagnostic prose supplies navigation IDs only, never choices or authority.
 * Targets come from retained original evidence, authenticated by the store. A
 * later check packet need not repeat the target checked in an earlier packet. */
export function savedResponseConflict(project: Project, item: Submission, job: Job): SavedResponseConflict | undefined {
  const w = job.submissionWork, last = w?.receipts.at(-1);
  if (!w || !last || job.status !== "failed" || job.projectID !== project.id || item.projectID !== project.id
    || item.id !== w.submissionID || item.jobID !== job.id || !["needs-attention", "saved"].includes(item.status) || !item.appliedSourceID
    || item.conflict || item.archivedAt || !job.context?.submissionIDs?.includes(item.id)) return;
  if (project.sources.some(s => s.supersedes === item.appliedSourceID)) return;
  const reason = "submissionBlocked" in last.response ? last.response.submissionBlocked.reason
    : "submissionCheck" in last.response && !last.response.submissionCheck.valid ? last.response.submissionCheck.reason : undefined;
  if (!reason) return;
  const detailed = new Set(job.context.includedIDs), originals = new Set([
    ...w.batches.flat(), ...w.task.recordIDs, ...w.proposalRead?.recordIDs ?? [], ...job.context.includedIDs,
  ]);
  const requirementIndex = new Set(project.requirements.map(r => r.id));
  const allowed = new Set(w.task.recordIDs.filter(id => requirementIndex.has(id)));
  for (const id of item.answerScope?.requirementIDs ?? []) allowed.add(id);
  if (item.input.type === "review") allowed.add(item.input.requirementID);
  // Older answer tasks pinned only the question/source, before answer scopes
  // were captured. Its exact direct requirement links are navigation, not a
  // semantic inference from the blocker's prose.
  const question = item.input.type === "answer" ? project.questions.find(q => item.input.type === "answer" && q.id === item.input.questionID) : undefined;
  for (const id of question?.evidenceIDs ?? []) if (requirementIndex.has(id)) allowed.add(id);
  // A later blocker need not repeat every rule named in a still-current human
  // decision. Show those exact original targets again, never silently narrow
  // that decision to whichever UUID the model happened to cite this time.
  const decided = new Set<string>();
  for (const resolution of activeSavedResponseResolutions(project, item)) {
    for (const id of resolution.requirementIDs) { allowed.add(id); decided.add(id); }
  }
  // A blocker can name an exact competing requirement outside the question's
  // direct links. For an unscoped answer, show that original beside the target,
  // not hidden among optional candidates. Saving still requires human consent.
  if (item.input.type === "answer" && !item.answerScope) for (const r of project.requirements)
    if (r.id.length >= 8 && originals.has(r.id) && reason.includes(r.id)) allowed.add(r.id);
  const writeScope = item.answerScope?.requirementIDs ?? (item.input.type === "review" ? [item.input.requirementID] : undefined);
  const targets = project.requirements.filter(r => allowed.has(r.id) && originals.has(r.id) && r.status !== "rejected"
    && (!writeScope || writeScope.includes(r.id)));
  const scopedIDs = item.answerScope?.requirementIDs ?? (item.input.type === "review" ? [item.input.requirementID]
    : question?.evidenceIDs?.filter(id => requirementIndex.has(id)) ?? []);
  const fallbackTargets = scopedIDs.length ? targets.filter(r => scopedIDs.includes(r.id)) : targets;
  const exactScope = scopedIDs.length > 0 && scopedIDs.length <= 8 && fallbackTargets.length === scopedIDs.length;
  // A retained single-target review already identifies its requirement exactly.
  // Do not make human resolution depend on the model repeating that UUID in prose.
  // An exact saved multi-target link set is also reviewable as a whole; never
  // choose a subset or infer additional targets from semantic wording.
  const requirements = targets.filter(r => r.id.length >= 8 && (reason.includes(r.id)
    || decided.has(r.id) || exactScope && scopedIDs.includes(r.id) || !scopedIDs.length && fallbackTargets.length === 1)
    && r.status !== "rejected").map(r => ({ id: r.id, text: r.statement, acceptance: r.acceptance }));
  const superseded = new Set(project.sources.flatMap(s => s.supersedes ? [s.supersedes] : []));
  const sources = project.sources.filter(s => ["answer", "note"].includes(s.kind) && s.id !== item.appliedSourceID && !superseded.has(s.id)
    && detailed.has(s.id) && s.id.length >= 8 && reason.includes(s.id)).map(s => ({ id: s.id, text: s.text,
      question: project.questions.find(q => q.id === s.questionID)?.text ?? "Earlier saved input" }));
  // Without an exact earlier citation, offer a neutral, custom-only clarification
  // for one unambiguous target. Do not invent conflicting sources or precedence
  // choices from prose (which may describe a technical error rather than a rule).
  if (!requirements.length || requirements.length > 8 || sources.length > 8) return;
  const clarificationOnly = !sources.length;
  if (clarificationOnly && !exactScope && (requirements.length !== 1 || fallbackTargets.length !== 1)) return;
  const input = project.sources.find(s => s.id === item.appliedSourceID);
  if (!input) return;
  // An unscoped answer may need more than its question's target reconciled.
  // Offer exact mandatory originals for explicit selection, never select them
  // by similarity or grant authority beyond an existing scoped input.
  const relatedRequirements = item.input.type === "answer" && !item.answerScope ? project.requirements
    .filter(r => originals.has(r.id) && !requirements.some(target => target.id === r.id) && r.status !== "rejected"
      && project.epics.some(e => e.id === r.epicID && !e.archived))
    .map(r => ({ id: r.id, text: r.statement, acceptance: r.acceptance })) : [];
  const view = { jobID: job.id, submissionID: item.id, reason, ...(clarificationOnly ? { clarificationOnly: true as const } : {}),
    ...(relatedRequirements.length ? { relatedRequirements } : {}),
    input: { sourceID: input.id, text: input.text, question: item.input.type === "answer" ? item.input.questionText : "Your saved input" }, requirements, sources };
  return { ...view, key: resolutionKey([project.revision, resolutionKey(w), view]) };
}

export function savedResponseDecision(view: SavedResponseConflict, raw: unknown, requirementIDs?: string[]) {
  const choice = savedResponseChoiceSchema.parse(raw);
  const selectedRequirements = requirementIDs === undefined ? view.requirements : (() => {
    const ids = z.array(z.string().min(1)).min(1).max(8).refine(ids => new Set(ids).size === ids.length).parse(requirementIDs);
    if (view.requirements.some(r => !ids.includes(r.id))) throw new Error("Keep the original requirement target in this decision.");
    const available = [...view.requirements, ...view.relatedRequirements ?? []];
    return ids.map(id => {
      const r = available.find(r => r.id === id);
      if (!r) throw new Error("Choose only the original requirements shown for this decision.");
      return r;
    });
  })();
  if (selectedRequirements.length !== view.requirements.length && choice.kind !== "custom")
    throw new Error("Write an explicit decision when reconciling additional requirements.");
  if (view.clarificationOnly && choice.kind !== "custom") throw new Error("Explain your intended rule; no earlier conflicting answer was identified exactly.");
  const selected = choice.kind === "requirement" ? view.requirements.find(r => r.id === choice.recordID)
    : choice.kind === "source" ? view.sources.find(s => s.id === choice.recordID) : undefined;
  if (choice.kind !== "custom" && !selected) throw new Error("Choose an original rule shown for this conflict.");
  const rule = choice.kind === "custom" ? choice.text : selected!.text + (choice.kind === "requirement"
    ? `\nAcceptance scenarios:\n${view.requirements.find(r => r.id === choice.recordID)!.acceptance.map(a => `- ${a}`).join("\n")}` : "");
  const selectedID = choice.kind === "custom" ? undefined : choice.recordID;
  const supersededRecordIDs = [...selectedRequirements, ...view.sources].map(r => r.id).filter(id => id !== selectedID);
  const text = `Explicit human resolution of saved-response conflict.\nApplies only to requirement(s): ${selectedRequirements.map(r => r.id).join(", ")}.\n`
    + `Rule to follow for this conflict:\n${rule}\n`
    + `This decision replaces only the conflicting outcome in these records for this review: ${supersededRecordIDs.join(", ")}. `
    + "Original records remain historical evidence. Keep unrelated decisions and the rest of my saved answer unchanged. Do not infer broader precedence or approve implementation.";
  return { choice, text, supersededRecordIDs, requirementIDs: selectedRequirements.map(r => r.id) };
}

function activeSavedResponseResolutions(project: Project, item: Submission) {
  const resolutions = item.resolutions ?? [];
  const ids = new Set(resolutions.map(r => r.sourceID));
  const sources = new Map<string, Project["sources"][number]>(), superseded = new Set<string>();
  // One source traversal, with at most 64 decision sources retained, rather than
  // scanning a growing project once for each historical decision.
  for (const source of project.sources) {
    if (ids.has(source.id)) sources.set(source.id, source);
    if (source.supersedes && ids.has(source.supersedes)) superseded.add(source.supersedes);
  }
  return resolutions.filter(resolution => {
    if (resolution.atRevision > project.revision) return false;
    const source = sources.get(resolution.sourceID);
    return source?.kind === "note" && source.text === resolution.text
      && source.savedResponseResolution?.id === resolution.id && source.savedResponseResolution.submissionID === item.id
      && source.savedResponseResolution.blockedJobID === resolution.blockedJobID
      && canonicalJSON(source.savedResponseResolution.requirementIDs) === canonicalJSON(resolution.requirementIDs)
      && canonicalJSON(source.savedResponseResolution.supersededRecordIDs) === canonicalJSON(resolution.supersededRecordIDs)
      && !superseded.has(source.id);
  });
}

export function currentSavedResponseResolution(project: Project, item: Submission) {
  return activeSavedResponseResolutions(project, item).at(-1);
}

/** Exact scoped-decision ancestry, never a merged rule or inferred precedence.
 * Supersession selects the latest amendment; it does not erase unrelated clauses. */
export function savedResponseDecisionLineage(project: Project, item: Submission) {
  const current = currentSavedResponseResolution(project, item);
  if (!current) return [];
  const resolutions = new Map((item.resolutions ?? []).map(r => [r.id, r]));
  const ids = new Set([...resolutions.values()].map(r => r.sourceID));
  const sources = new Map(project.sources.filter(s => ids.has(s.id)).map(s => [s.id, s]));
  const seen = new Set<string>(), result: SavedResponseResolution[] = [];
  let next: SavedResponseResolution | undefined = current;
  while (next) {
    const source = sources.get(next.sourceID);
    if (seen.has(next.id) || result.length >= 64 || next.atRevision > project.revision || source?.kind !== "note"
      || source.text !== next.text || source.savedResponseResolution?.id !== next.id
      || source.savedResponseResolution.submissionID !== item.id || source.savedResponseResolution.blockedJobID !== next.blockedJobID
      || canonicalJSON(source.savedResponseResolution.requirementIDs) !== canonicalJSON(next.requirementIDs)
      || canonicalJSON(source.savedResponseResolution.supersededRecordIDs) !== canonicalJSON(next.supersededRecordIDs))
      throw new Error("Saved conflict-decision ancestry changed. Original decisions were retained.");
    seen.add(next.id); result.push(next);
    if (!next.supersedesResolutionID) break;
    const prior = resolutions.get(next.supersedesResolutionID);
    if (!prior || prior.atRevision >= next.atRevision || source.supersedes !== prior.sourceID)
      throw new Error("Saved conflict-decision ancestry is missing its exact predecessor.");
    next = prior;
  }
  return result.reverse();
}

/** A failed draft already used this saved decision, but the exact cited conflict
 * also involves a rule the human has not authorized it to reconcile. Retrying
 * or a no-question model verdict cannot manufacture that missing scope. */
export function savedResponseNeedsScopeDecision(project: Project, item: Submission, job: Job, conflict: SavedResponseConflict | undefined) {
  const resolution = currentSavedResponseResolution(project, item);
  return !!conflict && !!resolution && job.submissionWork?.humanResolution?.resolutionID === resolution.id
    && conflict.requirements.some(r => !resolution.requirementIDs.includes(r.id));
}

/** A rejected decision has a direct, authenticated human-resolution card.
 * Do not automatically spend a whole-project clarification pass to recreate it. */
export function savedResponseNeedsGuidance(project: Project, item: Submission, job: Job, conflict: SavedResponseConflict | undefined) {
  const resolution = currentSavedResponseResolution(project, item);
  return !!conflict && !!resolution && job.submissionWork?.humanResolution?.resolutionID === resolution.id;
}
