import type { Project, Submission } from "./model.js";
import type { SavedResponseConflict } from "./submission-resolution.js";
import { currentSavedResponseResolution } from "./submission-resolution.js";
import { refinementEvidenceRecords } from "./refinement-context.js";
import { ContextBudgetError, type ContextPack } from "./context.js";


/** Advisory, local evidence only. No whole-project review or frozen plan change.
 * Indivisible human evidence fails closed rather than being silently shortened. */
export function conflictGuideContext(project: Project, item: Submission, view: SavedResponseConflict, budget = 96000): ContextPack {
  const resolution = currentSavedResponseResolution(project, item);
  const ids = new Set([...refinementEvidenceRecords(project, view.requirements.map(r => r.id)),
    view.input.sourceID, ...view.sources.map(s => s.id), ...project.sources.filter(s => s.kind === "initial").map(s => s.id),
    ...(resolution ? [resolution.sourceID] : [])]);
  // Include exact enclosing questions for all selected source records, not a
  // dependency/epic expansion or every record sharing one source.
  for (const s of project.sources) if (ids.has(s.id) && s.questionID) ids.add(s.questionID);
  const data = { conflict: { reason: view.reason, requirementIDs: view.requirements.map(r => r.id), input: view.input, sourceIDs: view.sources.map(s => s.id) },
    savedDecision: resolution ?? null,
    sources: project.sources.filter(s => ids.has(s.id)),
    questions: project.questions.filter(q => ids.has(q.id)),
    requirements: project.requirements.filter(r => ids.has(r.id)),
    research: project.research.filter(r => ids.has(r.id)),
    limitations: "Advisory options for one saved-response blocker, not verified replacement wording or a whole-project review. Exact affected rules, their direct original support, enclosing questions, original input and current saved decision are loaded. Other project constraints are not reviewed. The blocker is an AI hypothesis, not a new human preference. No tools, research or state changes." };
  const records = [...project.sources, ...project.questions, ...project.requirements, ...project.research];
  const existing = new Set(records.map(r => r.id));
  if ([...ids].some(id => !existing.has(id))) throw new Error("Decision guidance is missing exact supporting evidence.");
  const manifest: ContextPack["manifest"] = { version: "conflict-guide-v1", revision: project.revision, budget,
    characters: JSON.stringify(data).length, focusEpicID: null, includedIDs: records.filter(r => ids.has(r.id)).map(r => r.id),
    omittedIDs: records.filter(r => !ids.has(r.id)).map(r => r.id), taskRecordIDs: view.requirements.map(r => r.id),
    selectionReason: "One explicit advisory request; exact affected rules and original support, no archive or staged rereview." };
  if (manifest.characters > budget) {
    const error = new ContextBudgetError(manifest);
    error.message = "The exact evidence for this decision is too large for one guidance request. No AI call was made. Original records and advanced editing remain available.";
    throw error;
  }
  return { data, manifest };
}
