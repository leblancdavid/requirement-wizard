import { createHash } from "node:crypto";
import { z } from "zod";
import type { Project } from "./model.js";
import { explorationLimits, explorationPageCount, explorationReadResult, explorationResponseV3Schema, type ExplorationWorkspace } from "./specification-exploration.js";
import { passStateSchema, scenarioKinds, scenarioReviewSchema, validateScenarioReviews, type ExplorationPass } from "./exploration-pass.js";

export const explorationTargetSchema = z.object({
  format: z.literal(1), projectID: z.string().min(1).max(500), featureID: z.string().min(1).max(500),
  scenario: z.enum(scenarioKinds),
  instruction: z.string().trim().min(1).max(2000),
  requiredOriginalIDs: z.array(z.string().min(1).max(500)).min(1).max(10)
    .refine(ids => new Set(ids).size === ids.length),
}).strict();
export type ExplorationTarget = z.infer<typeof explorationTargetSchema> & { key: string };
export const targetedExplorationResponseSchema = explorationResponseV3Schema.extend({
  targetReview: scenarioReviewSchema.extend({ targetKey: z.string().length(64) }).strict(),
}).strict();

/** Explicit navigation request only, never new product authority. Minimum evidence
 * must fit existing aggregate limits; no paid attempt or historical scan is added. */
export function prepareExplorationTarget(project: Project, workspace: ExplorationWorkspace, raw: unknown): ExplorationTarget {
  const target = explorationTargetSchema.parse(raw);
  if (target.projectID !== project.id || !project.epics.some(e => e.id === target.featureID && !e.archived))
    throw new Error("Scenario target must name this project and an active feature.");
  const documents = new Map(workspace.documents.filter(d => d.recordID !== undefined).map(d => [d.recordID!, d]));
  const required = new Set([target.featureID, ...target.requiredOriginalIDs]);
  let characters = 0, calls = 0;
  for (const id of required) {
    const document = documents.get(id);
    if (!document) throw new Error("Scenario target names an unknown original.");
    const pages = new Set<number>();
    for (let page = 0; page < explorationPageCount(document); page++) {
      pages.add(page); calls++;
      characters += JSON.stringify(explorationReadResult(document, workspace.format, page, pages)).length;
      if (characters > explorationLimits.outputCharacters - 100000 || calls > explorationLimits.toolCalls - 10)
        throw new Error("Required target originals leave insufficient tool-output allowance; no inference made.");
    }
  }
  if (!project.requirements.some(r => required.has(r.id) && r.epicID === target.featureID && r.status !== "rejected"))
    throw new Error("Scenario target must require an active requirement from its feature.");
  return { ...target, key: createHash("sha256").update(JSON.stringify([workspace.fingerprint,
    { ...target, requiredOriginalIDs: [...target.requiredOriginalIDs].sort() }])).digest("hex") };
}

export function admitExplorationTarget(pass: ExplorationPass, target: ExplorationTarget) {
  const existing = pass.targetReviews?.find(review => review.key === target.key);
  if (existing) throw new Error(`Target already has a saved ${existing.outcome} review in ${existing.report}. Inspect that paid result; no model call made.`);
  if ((pass.targetReviews?.length ?? 0) >= 100) throw new Error("Target review inventory is full; no saved attempts discarded.");
}

/** Even a correct key/citation set is only structural focus validation. It cannot
 * prove the explanation actually evaluates the requested behavior. */
export function validateTargetedExploration(project: Project, pass: ExplorationPass, target: ExplorationTarget,
  readIDs: ReadonlySet<string>, raw: unknown, report: string) {
  const result = targetedExplorationResponseSchema.parse(raw), review = result.targetReview;
  if (review.targetKey !== target.key || review.featureID !== target.featureID || review.scenario !== target.scenario)
    throw new Error("Target review does not match the exact requested scenario.");
  if (review.outcome !== "blocked" && [target.featureID, ...target.requiredOriginalIDs]
    .some(id => !readIDs.has(id) || !review.evidenceIDs.includes(id)))
    throw new Error("Target review must cite every completely read required original; otherwise mark blocked.");
  const { targetKey: _key, ...scenarioReview } = review;
  // Reuse ordinary finding/read validation without giving the broad category
  // another completion credit or changing its existing reviewed/blocked pairs.
  const checked = validateScenarioReviews(project, { ...pass, reviewed: [], blocked: [],
    assigned: [{ featureID: target.featureID, scenario: target.scenario }] }, readIDs, {
    summary: result.summary, questions: result.questions, conflicts: result.conflicts,
    limitations: result.limitations, scenarioReviews: [scenarioReview],
  }, report);
  return passStateSchema.parse({ ...pass, assigned: [], findings: checked.findings,
    targetReviews: [...pass.targetReviews ?? [], { key: target.key, report, outcome: review.outcome }] });
}
