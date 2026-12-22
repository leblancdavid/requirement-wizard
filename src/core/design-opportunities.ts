import { z } from "zod";
import { requirementEvidenceIDs, type Project } from "./model.js";
import { explorationResponseV3Schema, type ExplorationWorkspace } from "./specification-exploration.js";
import { mergeFindingReferences, findingReference, passStateSchema, opportunityMemorySchema, type ExplorationPass } from "./exploration-pass.js";
import { wordingKey } from "./similarity.js";
export { opportunityMemorySchema } from "./exploration-pass.js";

const id = z.string().min(1).max(500);
const outcome = z.enum(["finding", "no-finding", "blocked"]);
export const opportunityReviewSchema = z.object({
  featureID: id, topic: z.string().trim().min(1).max(200), outcome,
  intendedExperience: z.string().trim().min(1).max(1500),
  decisionGap: z.string().trim().min(1).max(1500),
  whyItMatters: z.string().trim().min(1).max(1500),
  priorDecisionCheck: z.string().trim().min(1).max(2000),
  evidenceIDs: z.array(id).max(12).refine(ids => new Set(ids).size === ids.length),
  questionIndexes: z.array(z.number().int().min(0).max(4)).max(5),
  conflictIndexes: z.array(z.number().int().min(0).max(4)).max(5),
  knownFindingKeys: z.array(z.string().length(64)).max(10),
}).strict();
export const opportunityResponseSchema = explorationResponseV3Schema.extend({
  opportunityReviews: z.array(opportunityReviewSchema).min(1).max(3),
}).strict();
export type OpportunityReview = z.infer<typeof opportunityReviewSchema>;
export type OpportunityFocus = { featureIDs: string[] };

/** Preserve old paid category/target progress without enumerating new categories.
 * The legacy pass format remains its own identity; opportunity memory is separate. */
export function prepareOpportunityPass(project: Project, workspace: ExplorationWorkspace, previous?: unknown): ExplorationPass {
  const pass = previous === undefined ? passStateSchema.parse({
    format: 1, policy: "feature-scenarios-v1", projectID: project.id, revision: project.revision,
    fingerprint: workspace.fingerprint, reviewed: [], blocked: [], assigned: [], findings: [],
  }) : passStateSchema.parse(previous);
  if (pass.projectID !== project.id || pass.revision !== project.revision || pass.fingerprint !== workspace.fingerprint)
    throw new Error("Scenario checkpoint belongs to a different specification. Retain it as dated evidence and start a new pass.");
  if (pass.assigned.length) throw new Error("Design cannot replace an unfinished paid scenario assignment.");
  const active = new Set(project.epics.filter(e => !e.archived).map(e => e.id));
  const inventory = [...pass.reviewed, ...pass.blocked];
  if (new Set(inventory.map(r => JSON.stringify([r.featureID, r.scenario]))).size !== inventory.length
    || inventory.some(r => !active.has(r.featureID)) || pass.opportunities?.reviews.some(r => !active.has(r.featureID)))
    throw new Error("Invalid Design checkpoint inventory; nothing was discarded.");
  if (pass.findings.length > 190) throw new Error("Finding inventory is full. Review saved findings before more exploration; nothing was discarded.");
  return pass;
}

/** Read-time forward projection of the explicitly selected old report only.
 * Preserve its exact concrete explanations as navigation, never broad completion
 * or a newly performed opportunity assessment. Original paid files are untouched. */
export function importLegacyOpportunityTopics(pass: ExplorationPass, raw: unknown, report: string): ExplorationPass {
  if (pass.opportunities) return pass;
  const legacy = z.object({ scenarioReviews: z.array(z.object({
    featureID: id, explanation: z.string().min(1).max(1500), outcome,
  })).max(2).optional() }).parse(raw);
  return { ...pass, opportunities: opportunityMemorySchema.parse({ format: 1, policy: "opportunity-first-v1",
    reviews: (legacy.scenarioReviews ?? []).map(({ featureID, explanation, outcome }) => ({ featureID, topic: explanation, outcome, report })) }) };
}

/** Metadata-only priority: least visited first, then unrepresented features,
 * review needs and feature interactions, then thinly specified, stable ties.
 * No evidence-body scan, history lookup, inferred completeness or feature exclusion. */
export function planOpportunityFocus(project: Project, pass: ExplorationPass, focusFeatureID?: string): OpportunityFocus {
  if ((pass.opportunities?.reviews.length ?? 0) > 197)
    throw new Error("Design topic memory is full. Review saved work before more exploration; nothing was discarded.");
  const visits = new Map<string, number>(), requirements = new Map<string, number>();
  for (const item of [...pass.reviewed, ...pass.opportunities?.reviews ?? []])
    visits.set(item.featureID, (visits.get(item.featureID) ?? 0) + 1);
  const review = new Set<string>();
  for (const item of project.requirements) if (item.status !== "rejected") {
    requirements.set(item.epicID, (requirements.get(item.epicID) ?? 0) + 1);
    if (item.status === "needs-review") review.add(item.epicID);
  }
  const features = project.epics.filter(e => !e.archived && (!focusFeatureID || e.id === focusFeatureID));
  if (!features.length) throw new Error("Choose an active feature for Design exploration.");
  features.sort((a, b) => (visits.get(a.id) ?? 0) - (visits.get(b.id) ?? 0)
    || Number(requirements.has(a.id)) - Number(requirements.has(b.id))
    || Number(review.has(b.id)) - Number(review.has(a.id))
    || Number(!!b.dependencies.length) - Number(!!a.dependencies.length)
    || (requirements.get(a.id) ?? 0) - (requirements.get(b.id) ?? 0));
  return { featureIDs: features.slice(0, 8).map(e => e.id) };
}

/** Structural grounding/ownership, NOT semantic proof of novelty or usefulness.
 * A source-backed thin feature needs no pre-existing requirement to ask a question. */
export function validateOpportunityReviews(project: Project, pass: ExplorationPass, focus: OpportunityFocus,
  readIDs: ReadonlySet<string>, raw: unknown, report: string, featureReadPolicy?: "audited-owner-v1"): ExplorationPass {
  const result = opportunityResponseSchema.parse(raw);
  const features = new Set(focus.featureIDs), active = new Set(project.epics.filter(e => !e.archived).map(e => e.id));
  const current = new Set(requirementEvidenceIDs(project));
  const questionsByID = new Map(project.questions.map(q => [q.id, q]));
  const sources = new Set(project.sources.filter(s => current.has(s.id) && ["initial", "answer", "note", "confirmation"].includes(s.kind)
    && (!s.questionID || questionsByID.get(s.questionID)?.sourceID === s.id && readIDs.has(s.questionID))).map(s => s.id));
  const requirements = new Map(project.requirements.filter(r => r.status !== "rejected").map(r => [r.id, r.epicID]));
  const known = new Set(pass.findings.map(f => f.key));
  const prior = pass.opportunities?.reviews ?? [];
  const topicKey = (r: { featureID: string; topic: string }) => JSON.stringify([r.featureID, wordingKey(r.topic)]);
  const seen = new Set(prior.filter(r => r.outcome !== "blocked").map(topicKey));
  const questions = new Set<number>(), conflicts = new Set<number>();
  for (const review of result.opportunityReviews) {
    if (!features.has(review.featureID) || !active.has(review.featureID))
      throw new Error("Design opportunity is outside its selected active features.");
    const key = topicKey(review);
    if (seen.has(key)) throw new Error("Design repeated an already reviewed concrete topic; no new progress was credited.");
    seen.add(key);
    if (review.evidenceIDs.some(id => !readIDs.has(id))) throw new Error("Design opportunity cites an unread original.");
    // featureID identifies the owner; the audit, not a redundant entry in
    // evidenceIDs, establishes whether its complete original was delivered.
    // Unmarked paid reports retain their original citation-list contract.
    if (review.outcome !== "blocked" && !(featureReadPolicy === "audited-owner-v1"
      ? readIDs.has(review.featureID) : review.evidenceIDs.includes(review.featureID)))
      throw new Error("Design opportunity must completely read its owning feature.");
    if (review.outcome !== "blocked" && !review.evidenceIDs.some(id => sources.has(id) || requirements.get(id) === review.featureID))
      throw new Error("Design opportunity needs original human intent or an active owning requirement; otherwise mark blocked.");
    if (review.knownFindingKeys.some(key => !known.has(key))) throw new Error("Design references an unknown saved finding.");
    const hasFinding = review.questionIndexes.length + review.conflictIndexes.length + review.knownFindingKeys.length > 0;
    if ((review.outcome === "finding") !== hasFinding) throw new Error("Design opportunity outcome must match its findings.");
    for (const [indexes, proposals, used] of [
      [review.questionIndexes, result.questions, questions], [review.conflictIndexes, result.conflicts, conflicts],
    ] as const) for (const index of indexes) {
      const proposal = proposals[index];
      if (used.has(index) || !proposal || proposal.evidenceIDs.some(id => !review.evidenceIDs.includes(id)))
        throw new Error("Every Design proposal needs exactly one opportunity and its complete evidence.");
      used.add(index);
    }
  }
  if (questions.size !== result.questions.length || conflicts.size !== result.conflicts.length)
    throw new Error("Every Design proposal must belong to a reviewed opportunity.");
  const reviews = [...prior, ...result.opportunityReviews.map(({ featureID, topic, outcome }) => ({ featureID, topic, outcome, report }))];
  const opportunities = opportunityMemorySchema.parse({ format: 1, policy: "opportunity-first-v1", reviews });
  const findings = mergeFindingReferences(pass, [
    ...result.questions.map(q => findingReference("question", q.text, q.evidenceIDs, report)),
    ...result.conflicts.map(c => findingReference(c.kind, c.description, c.evidenceIDs, report)),
  ]).findings;
  return { ...pass, assigned: [], opportunities, findings };
}
