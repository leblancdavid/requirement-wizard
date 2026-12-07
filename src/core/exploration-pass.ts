import { z } from "zod";
import { createHash } from "node:crypto";
import type { Project } from "./model.js";
import type { ExplorationWorkspace } from "./specification-exploration.js";
import { explorationResponseV3Schema } from "./specification-exploration.js";

export const scenarioKinds = ["normal", "cancellation", "failure", "recovery", "cross-feature"] as const;
const id = z.string().min(1).max(500);
export const opportunityReferenceSchema = z.object({
  featureID: id, topic: z.string().min(1).max(1500),
  outcome: z.enum(["finding", "no-finding", "blocked"]),
  report: z.string().regex(/^spec-exploration-[a-zA-Z0-9_-]+$/),
}).strict();
export const opportunityMemorySchema = z.object({
  format: z.literal(1), policy: z.literal("opportunity-first-v1"),
  reviews: z.array(opportunityReferenceSchema).max(200),
}).strict();
export const scenarioTaskSchema = z.object({ featureID: id, scenario: z.enum(scenarioKinds) }).strict();
export const scenarioReviewSchema = scenarioTaskSchema.extend({
  outcome: z.enum(["no-finding", "finding", "blocked"]),
  explanation: z.string().trim().min(1).max(1500),
  evidenceIDs: z.array(id).max(12).refine(ids => new Set(ids).size === ids.length),
  questionIndexes: z.array(z.number().int().min(0).max(4)).max(5).refine(ids => new Set(ids).size === ids.length),
  conflictIndexes: z.array(z.number().int().min(0).max(4)).max(5).refine(ids => new Set(ids).size === ids.length),
  knownFindingKeys: z.array(z.string().length(64)).max(10).refine(ids => new Set(ids).size === ids.length).optional(),
}).strict();
export const scenarioResponseSchema = explorationResponseV3Schema.extend({
  scenarioReviews: z.array(scenarioReviewSchema).min(1).max(2),
}).strict();
export const passStateSchema = z.object({
  format: z.literal(1), policy: z.literal("feature-scenarios-v1"),
  projectID: id, revision: z.number().int().positive(), fingerprint: z.string().length(64),
  reviewed: z.array(scenarioTaskSchema).max(20000),
  blocked: z.array(scenarioTaskSchema).max(20000),
  assigned: z.array(scenarioTaskSchema).max(2),
  findings: z.array(z.object({
    key: z.string().length(64), kind: z.enum(["question", "recorded-decision-mismatch", "unresolved-human-intent", "legacy-conflict"]),
    label: z.string().min(1).max(240), evidenceIDs: z.array(id).min(1).max(12),
    report: z.string().regex(/^spec-exploration-[a-zA-Z0-9_-]+$/),
  }).strict()).max(200),
  targetReviews: z.array(z.object({
    key: z.string().length(64), report: z.string().regex(/^spec-exploration-[a-zA-Z0-9_-]+$/),
    outcome: z.enum(["no-finding", "finding", "blocked"]),
  }).strict()).max(100).refine(items => new Set(items.map(item => item.key)).size === items.length).optional(),
  opportunities: opportunityMemorySchema.optional(),
}).strict();
export type ExplorationPass = z.infer<typeof passStateSchema>;
export type FindingReference = ExplorationPass["findings"][number];
export function findingReference(kind: FindingReference["kind"], label: string, evidenceIDs: string[], report: string): FindingReference {
  const key = createHash("sha256").update(JSON.stringify([kind, label.toLowerCase().replace(/\s+/g, " ").trim(),
    [...evidenceIDs].sort()])).digest("hex");
  return { key, kind, label: label.slice(0, 240), evidenceIDs, report };
}

/** Navigation only. Importing a paid finding never credits a reviewed scenario.
 * Exact duplicates keep their original provenance; the new report is still saved. */
export function mergeFindingReferences(pass: ExplorationPass, incoming: FindingReference[]) {
  const findings = [...pass.findings], known = new Set(findings.map(f => f.key));
  for (const finding of incoming) if (!known.has(finding.key)) {
    if (findings.length >= 200) throw new Error("Finding inventory is full; no references were discarded.");
    known.add(finding.key); findings.push(finding);
  }
  return passStateSchema.parse({ ...pass, findings });
}
const key = (task: z.infer<typeof scenarioTaskSchema>) => JSON.stringify([task.featureID, task.scenario]);

/** Only one explicitly supplied checkpoint is read, never the experiment archive.
 * Same content identity is required; no old evidence is silently called current. */
export function planExplorationPass(project: Project, workspace: ExplorationWorkspace, previous?: unknown, focusFeatureID?: string,
  eligibleFeatureIDs?: ReadonlySet<string>): ExplorationPass {
  const prior = previous === undefined ? undefined : passStateSchema.parse(previous);
  if (prior && (prior.projectID !== project.id || prior.revision !== project.revision || prior.fingerprint !== workspace.fingerprint))
    throw new Error("Scenario checkpoint belongs to a different specification. Retain it as dated evidence and start a new pass.");
  if (prior && prior.findings.length > 190) throw new Error("Scenario finding inventory is full. Review existing findings before starting more paid exploration; nothing was discarded.");
  const tasks = project.epics.filter(e => !e.archived).flatMap(e => scenarioKinds.map(scenario => ({ featureID: e.id, scenario })));
  if (tasks.length > 20000) throw new Error("Scenario inventory exceeds its bound; nothing was truncated.");
  const known = new Set(tasks.map(key)), reviewed = prior?.reviewed ?? [], blocked = prior?.blocked ?? [];
  const inventory = [...reviewed, ...blocked];
  if (new Set(inventory.map(key)).size !== inventory.length || inventory.some(task => !known.has(key(task))))
    throw new Error("Invalid scenario checkpoint inventory.");
  const done = new Set(reviewed.map(key));
  const waiting = new Set(blocked.map(key));
  if (focusFeatureID && !project.epics.some(e => e.id === focusFeatureID && !e.archived))
    throw new Error("Choose an active feature for Design exploration.");
  const focused = (task: z.infer<typeof scenarioTaskSchema>) => (!focusFeatureID || task.featureID === focusFeatureID)
    && (!eligibleFeatureIDs || eligibleFeatureIDs.has(task.featureID));
  return { format: 1, policy: "feature-scenarios-v1", projectID: project.id, revision: project.revision,
    fingerprint: workspace.fingerprint, reviewed, blocked, findings: prior?.findings ?? [],
    ...(prior?.targetReviews ? { targetReviews: prior.targetReviews } : {}),
    ...(prior?.opportunities ? { opportunities: prior.opportunities } : {}),
    assigned: [...tasks.filter(t => focused(t) && !done.has(key(t)) && !waiting.has(key(t))), ...blocked.filter(focused)].slice(0, 2) };
}

export function validateScenarioReviews(project: Project, pass: ExplorationPass, readIDs: ReadonlySet<string>, raw: unknown,
  report = "spec-exploration-test") {
  const result = scenarioResponseSchema.parse(raw);
  const assigned = new Set(pass.assigned.map(key)), seen = new Set<string>();
  const known = new Set(pass.findings.map(f => f.key));
  const questionIndexes = new Set<number>(), conflictIndexes = new Set<number>();
  for (const review of result.scenarioReviews) {
    if (!assigned.has(key(review)) || seen.has(key(review))) throw new Error("Scenario review is outside this pass or duplicated.");
    seen.add(key(review));
    if (review.evidenceIDs.some(id => !readIDs.has(id))) throw new Error("Scenario review cites an unread original.");
    if (review.knownFindingKeys?.some(key => !known.has(key))) throw new Error("Scenario references an unknown saved finding.");
    const hasFinding = review.questionIndexes.length + review.conflictIndexes.length + (review.knownFindingKeys?.length ?? 0) > 0;
    if ((review.outcome === "finding") !== hasFinding) throw new Error("Scenario outcome must match its linked findings.");
    for (const [indexes, findings, linked] of [
      [review.questionIndexes, result.questions, questionIndexes],
      [review.conflictIndexes, result.conflicts, conflictIndexes],
    ] as const) for (const index of indexes) {
      const finding = findings[index];
      if (!finding || finding.evidenceIDs.some(id => !review.evidenceIDs.includes(id)))
        throw new Error("Scenario finding must exist and include its complete cited evidence.");
      linked.add(index);
    }
    if (review.outcome !== "blocked" && (!review.evidenceIDs.includes(review.featureID)
      || !project.requirements.some(r => r.epicID === review.featureID && r.status !== "rejected" && review.evidenceIDs.includes(r.id))))
      throw new Error("Reviewed scenarios need a completely read feature and an active requirement; otherwise mark blocked.");
  }
  if (seen.size !== assigned.size || questionIndexes.size !== result.questions.length || conflictIndexes.size !== result.conflicts.length)
    throw new Error("Every assigned scenario and finding must be accounted for.");
  const reviewed = [...pass.reviewed, ...result.scenarioReviews.filter(r => r.outcome !== "blocked")
    .map(({ featureID, scenario }) => ({ featureID, scenario }))];
  const findings = mergeFindingReferences(pass, [
    ...result.questions.map(q => findingReference("question", q.text, q.evidenceIDs, report)),
    ...result.conflicts.map(c => findingReference(c.kind, c.description, c.evidenceIDs, report)),
  ]).findings;
  const blocked = [...pass.blocked.filter(task => !assigned.has(key(task))), ...result.scenarioReviews.filter(r => r.outcome === "blocked")
    .map(({ featureID, scenario }) => ({ featureID, scenario }))];
  return passStateSchema.parse({ ...pass, reviewed, blocked, findings, assigned: [] });
}
