import { createHash } from "node:crypto";
import { z } from "zod";
import type { Project } from "./model.js";
import { explorationWorkspace, explorationResponseV3Schema, explorationRepairChangeSchema, validateExplorationResponse } from "./specification-exploration.js";
import { repairScopeSchema, validateRepairScope } from "./exploration-repair-scope.js";

const wording = z.string().trim().min(1).max(12000);
const legacyRepairSchema = z.object({
  format: z.literal(1), kind: z.literal("reqwizit-reviewed-repair"),
  projectID: z.string().min(1), revision: z.number().int().positive(), fingerprint: z.string().length(64),
  finding: explorationResponseV3Schema.shape.conflicts.element,
  // Filled by a human after comparing the exact originals in the review packet.
  reviewNote: wording,
  changes: z.array(explorationRepairChangeSchema).min(1).max(8),
}).strict();
export const explorationRepairSchema = z.discriminatedUnion("format", [
  legacyRepairSchema,
  legacyRepairSchema.extend({ format: z.literal(2), scope: repairScopeSchema }).strict(),
]);
export type ExplorationRepair = z.infer<typeof explorationRepairSchema>;
export const repairDigest = (raw: unknown) => createHash("sha256").update(JSON.stringify(explorationRepairSchema.parse(raw))).digest("hex");

export function validateExplorationRepair(project: Project, raw: unknown) {
  const repair = explorationRepairSchema.parse(raw), workspace = explorationWorkspace(project, "feature-status-catalog-v3");
  if (repair.projectID !== project.id || repair.revision !== project.revision || repair.fingerprint !== workspace.fingerprint)
    throw new Error("Repair is stale or belongs to a different project; review current originals again.");
  validateExplorationResponse(project, workspace, new Set(repair.finding.evidenceIDs), JSON.stringify({
    summary: "Human-reviewed repair.", questions: [], conflicts: [repair.finding], limitations: [],
  }));
  if (new Set(repair.changes.map(c => c.requirementID)).size !== repair.changes.length)
    throw new Error("Duplicate repair target.");
  if (repair.format === 2) validateRepairScope(project, repair.finding.affectedRequirementIDs,
    repair.finding.recordedDecisionIDs, repair.scope, repair.changes);
  let changed = false;
  for (const change of repair.changes) {
    if (repair.format === 1 && !repair.finding.affectedRequirementIDs.includes(change.requirementID)) throw new Error("Repair extends beyond the reviewed conflict.");
    const original = project.requirements.find(r => r.id === change.requirementID)!;
    if (change.statement !== original.statement || change.rationale !== original.rationale
      || JSON.stringify(change.acceptance) !== JSON.stringify(original.acceptance)) changed = true;
  }
  if (!changed) throw new Error("Repair has no wording changes. Edit the proposed wording before approving.");
  return repair;
}

/** Caller supplies an isolated transactional project. Validate everything before
 * changing anything; explicit human wording is not attributed to the old answer. */
export function applyExplorationRepair(project: Project, raw: unknown, newID: () => string) {
  const repair = validateExplorationRepair(project, raw);
  const digest = repairDigest(repair);
  const superseded = new Set(project.sources.flatMap(s => s.supersedes ? [s.supersedes] : []));
  const confirmations = new Map(project.sources.filter(s => s.kind === "confirmation" && s.requirementID && !superseded.has(s.id))
    .map(s => [s.requirementID!, s]));
  const requirements = new Map(project.requirements.map(r => [r.id, r]));
  let scopeSourceID: string | undefined;
  if (repair.format === 2) {
    scopeSourceID = newID();
    const first = requirements.get(repair.changes[0]!.requirementID)!;
    project.sources.push({ id: scopeSourceID, kind: "note", requirementID: first.id, epicID: first.epicID,
      text: `Human scope review for specification repair ${digest}.\nReview: ${repair.reviewNote}\nExact scope: ${JSON.stringify(repair.scope)}` });
  }
  for (const change of repair.changes) {
    const requirement = requirements.get(change.requirementID)!;
    const original = structuredClone(requirement), sourceID = newID();
    const previous = confirmations.get(requirement.id);
    project.sources.push({ id: sourceID, kind: "confirmation", requirementID: requirement.id, epicID: requirement.epicID,
      ...(previous ? { supersedes: previous.id } : {}),
      text: `Human approved specification repair ${digest}.\nReview: ${repair.reviewNote}\n${scopeSourceID ? `Scope source: ${scopeSourceID}\n` : ""}Finding: ${JSON.stringify(repair.finding)}\nOriginal: ${JSON.stringify(original)}\nApproved wording: ${JSON.stringify(change)}` });
    Object.assign(requirement, { statement: change.statement, rationale: change.rationale, acceptance: [...change.acceptance],
      status: "accepted", sourceIDs: [...new Set([...requirement.sourceIDs, ...repair.finding.recordedDecisionIDs, ...(scopeSourceID ? [scopeSourceID] : []), sourceID])],
      reviewNote: repair.reviewNote });
    delete requirement.authority;
  }
  project.roundChanges = ["Applied your reviewed specification repair atomically; original evidence and wording remain in history."];
}
