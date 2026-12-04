import { z } from "zod";
import type { Project } from "./model.js";

const ids = z.array(z.string().min(1).max(500)).max(100).refine(values => new Set(values).size === values.length);
export const repairScopeSchema = z.object({
  policy: z.literal("read-and-linked-requirements-v1"),
  reportReadRequirementIDs: ids,
  remainingRequirementIDs: ids.optional(),
  reviews: z.array(z.object({
    requirementID: z.string().min(1).max(500),
    disposition: z.enum(["pending", "unchanged", "changed"]),
    note: z.string().trim().max(2000),
  }).strict()).max(100),
}).strict();
export type RepairScope = z.infer<typeof repairScopeSchema>;

/** A bounded candidate checklist, not semantic completeness. Include every active
 * requirement read by the original run and direct requirements sharing its exact
 * human decision/question evidence. Never interpret prose as a scope verdict. */
export function repairScopeCandidates(project: Project, affectedIDs: string[], decisionIDs: string[], readIDs: string[]) {
  const activeFeatures = new Set(project.epics.filter(e => !e.archived).map(e => e.id));
  const decisions = new Set(decisionIDs);
  const questions = new Set(project.sources.filter(s => decisions.has(s.id) && s.questionID).map(s => s.questionID!));
  for (const question of project.questions) if (questions.has(question.id) && question.sourceID) decisions.add(question.sourceID);
  const seeds = new Set([...affectedIDs, ...readIDs]);
  const linked = new Set(project.questions.filter(q => questions.has(q.id)).flatMap(q => q.evidenceIDs ?? []));
  const candidates = project.requirements.filter(r => r.status !== "rejected" && activeFeatures.has(r.epicID)
    && (seeds.has(r.id) || linked.has(r.id) || r.sourceIDs.some(id => decisions.has(id)))).map(r => r.id);
  if (candidates.length > 100) throw new Error("Repair scope exceeds 100 current requirements; no candidates were truncated.");
  return candidates;
}

export function validateRepairScope(project: Project, affectedIDs: string[], decisionIDs: string[], scope: RepairScope,
  changes: Array<{ requirementID: string }>) {
  const candidates = repairScopeCandidates(project, affectedIDs, decisionIDs,
    [...new Set([...scope.reportReadRequirementIDs, ...scope.remainingRequirementIDs ?? []])]);
  const known = new Set(candidates), reviews = new Map(scope.reviews.map(r => [r.requirementID, r]));
  if (reviews.size !== scope.reviews.length || reviews.size !== known.size || scope.reviews.some(r => !known.has(r.requirementID)))
    throw new Error("Repair must account for every related scope candidate exactly once.");
  const changed = new Set(changes.map(c => c.requirementID));
  for (const [id, review] of reviews) {
    if (review.disposition === "pending" || !review.note) throw new Error("Repair has pending related wording; review each candidate before approval.");
    if ((review.disposition === "changed") !== changed.has(id)) throw new Error("Repair scope dispositions must match the exact coordinated edits.");
  }
  if (changes.some(c => !known.has(c.requirementID))) throw new Error("Repair extends beyond its reviewed scope.");
  return candidates;
}
