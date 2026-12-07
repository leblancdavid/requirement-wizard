import type { Project, Submission } from "./model.js";
import type { SavedResponseConflict } from "./submission-resolution.js";
import { currentSavedResponseResolution } from "./submission-resolution.js";
import { refinementEvidenceRecords } from "./refinement-context.js";
import { ContextBudgetError, type ContextPack } from "./context.js";
import { shareRepeatedText, shareRepeatedIdentifiers, shareRecordStructure } from "./working-set.js";


/** Advisory, local evidence only. No whole-project review or frozen plan change.
 * Indivisible human evidence fails closed rather than being silently shortened. */
export function conflictGuideContext(project: Project, item: Submission, view: SavedResponseConflict, budget = 96000): ContextPack {
  const resolution = currentSavedResponseResolution(project, item);
  // Exact IDs in the blocker are navigation hints, not authority to expand the
  // human decision's write scope. Load those competing rules before offering
  // advice; merely repeating their IDs in reason/source prose is not evidence.
  const targets = new Set(view.requirements.map(r => r.id));
  const comparisons = project.requirements.filter(r => !targets.has(r.id) && r.id.length >= 8 && view.reason.includes(r.id));
  const ids = new Set([...refinementEvidenceRecords(project, [...targets, ...comparisons.map(r => r.id)]),
    view.input.sourceID, ...view.sources.map(s => s.id), ...project.sources.filter(s => s.kind === "initial").map(s => s.id),
    ...(resolution ? [resolution.sourceID] : [])]);
  // Include exact enclosing questions for all selected source records, not a
  // dependency/epic expansion or every record sharing one source.
  for (const s of project.sources) if (ids.has(s.id) && s.questionID) ids.add(s.questionID);
  const data = { conflict: { reason: view.reason, requirementIDs: view.requirements.map(r => r.id), input: view.input, sourceIDs: view.sources.map(s => s.id),
      comparisonRequirementIDs: comparisons.map(r => r.id) },
    savedDecision: resolution ?? null,
    sources: project.sources.filter(s => ids.has(s.id)),
    questions: project.questions.filter(q => ids.has(q.id)),
    requirements: project.requirements.filter(r => ids.has(r.id)),
    research: project.research.filter(r => ids.has(r.id)),
    limitations: "Advisory options for one saved-response blocker, not verified replacement wording or a whole-project review. Exact affected rules and competing requirements named by exact ID in the blocker, their direct original support, enclosing questions, original input and current saved decision are loaded. Comparison requirements are read-only context, not additional authorized decision targets. Other project constraints are not reviewed. IDs mentioned inside quoted prose are not detailed evidence unless their records are loaded. The blocker is an AI hypothesis, not a new human preference. No tools, research or state changes." };
  const records = [...project.sources, ...project.questions, ...project.requirements, ...project.research];
  const existing = new Set(records.map(r => r.id));
  if ([...ids].some(id => !existing.has(id))) throw new Error("Decision guidance is missing exact supporting evidence.");
  const manifest: ContextPack["manifest"] = { version: "conflict-guide-v1", revision: project.revision, budget,
    characters: JSON.stringify(data).length, focusEpicID: null, includedIDs: records.filter(r => ids.has(r.id)).map(r => r.id),
    omittedIDs: records.filter(r => !ids.has(r.id)).map(r => r.id), taskRecordIDs: view.requirements.map(r => r.id),
    selectionReason: "One explicit advisory request; exact affected rules and original support, no archive or staged rereview." };
  // Preserve small packets verbatim. Larger packets use only existing lossless
  // wire encodings, measuring the complete dictionaries/legends as well as data.
  // No evidence selection, truncation, extra requests or changed write scope.
  let packed: unknown = data;
  if (manifest.characters > budget) {
    const shared = shareRepeatedText(packed);
    const characters = JSON.stringify(shared.data).length;
    if (characters < manifest.characters) {
      manifest.losslessCompaction = { originalCharacters: manifest.characters, sharedTexts: shared.sharedTexts, references: shared.references };
      packed = shared.data; manifest.characters = characters;
    }
  }
  if (manifest.characters > budget) {
    const shared = shareRepeatedIdentifiers(packed);
    const characters = JSON.stringify(shared.data).length;
    if (characters < manifest.characters) {
      manifest.identifierCompaction = { originalCharacters: manifest.characters, identifiers: shared.identifiers, references: shared.references };
      packed = shared.data; manifest.characters = characters;
    }
  }
  if (manifest.characters > budget) {
    const shared = shareRecordStructure(packed);
    const characters = JSON.stringify(shared.data).length;
    if (characters < manifest.characters) {
      manifest.structureCompaction = { originalCharacters: manifest.characters, tables: shared.tables, rows: shared.rows };
      packed = shared.data; manifest.characters = characters;
    }
  }
  if (manifest.characters > budget) {
    const error = new ContextBudgetError(manifest);
    error.message = "The exact evidence for this decision is too large for one guidance request after lossless packing. No AI call was made. Original records and advanced editing remain available.";
    throw error;
  }
  return { data: packed, manifest };
}
