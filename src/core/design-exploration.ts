import { createHash } from "node:crypto";
import { z } from "zod";
import { validateAnalysisReferences, type Project } from "./model.js";
import { explorationWorkspace, explorationResponseV3Schema, validateExplorationResponse, type ExplorationWorkspace } from "./specification-exploration.js";
import { passStateSchema, scenarioReviewSchema, validateScenarioReviews } from "./exploration-pass.js";
import { opportunityReviewSchema, validateOpportunityReviews } from "./design-opportunities.js";

export const designExplorationSchema = z.object({
  format: z.union([z.literal(1), z.literal(2), z.literal(3)]), maxQuestions: z.number().int().min(1).max(5),
  focusEpicID: z.string().min(1).max(500).optional(),
}).strict();
export type DesignExploration = z.infer<typeof designExplorationSchema>;
export const designReportSchema = z.object({
  format: z.literal(3), kind: z.literal("reqwizit-specification-exploration"), status: z.literal("completed"),
  projectID: z.string(), revision: z.number().int().positive(), fingerprint: z.string().length(64),
  design: designExplorationSchema, proposals: explorationResponseV3Schema,
  scenarioReviews: z.array(scenarioReviewSchema).min(1).max(2).optional(), pass: passStateSchema,
  opportunityReviews: z.array(opportunityReviewSchema).min(1).max(3).optional(),
  opportunityFocus: z.object({ featureIDs: z.array(z.string()).min(1).max(8) }).strict().optional(),
  featureReadPolicy: z.literal("audited-owner-v1").optional(),
  tools: z.object({ readIDs: z.array(z.string()).max(20000) }),
}).superRefine((report, context) => {
  const valid = report.design.format >= 2
    ? report.opportunityReviews && report.opportunityFocus && report.pass.opportunities && !report.scenarioReviews
    : report.scenarioReviews && !report.opportunityReviews && !report.opportunityFocus;
  if (!valid || report.featureReadPolicy && report.design.format < 2)
    context.addIssue({ code: z.ZodIssueCode.custom, message: "Design report must retain its original versioned review protocol." });
});
export function designQuestionIDs(reportID: string, raw: unknown) {
  if (!/^spec-exploration-[a-zA-Z0-9_-]+$/.test(reportID)) throw new Error("Invalid Design report ID.");
  const report = designReportSchema.parse(raw);
  return report.proposals.questions.map((_, index) => {
    const h = createHash("sha256").update(JSON.stringify(["reqwizit-design-question-v1", report.projectID, reportID, report.fingerprint, index,
       report.proposals.questions[index], (report.design.format >= 2 ? report.opportunityReviews ?? [] : report.scenarioReviews ?? [])
         .filter(r => r.questionIndexes.includes(index)).map(r => r.featureID)])).digest("hex");
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
  });
}

/** Complete-read and routing checks, not a semantic novelty/completeness claim.
 * Only questions are projected. No repairs, sources, requirements or scores. */
export function designQuestions(project: Project, reportID: string, raw: unknown,
  workspace: ExplorationWorkspace = explorationWorkspace(project, "feature-status-catalog-v3")): Project["questions"] {
  const report = designReportSchema.parse(raw);
  if (report.projectID !== project.id || report.revision !== project.revision || report.fingerprint !== workspace.fingerprint
    || report.pass.projectID !== project.id || report.pass.revision !== project.revision || report.pass.fingerprint !== workspace.fingerprint)
    throw new Error("Design report is stale or belongs to another specification.");
  if (report.proposals.questions.length > report.design.maxQuestions) throw new Error("Design reply exceeds its requested question bound.");
  const readIDs = new Set(report.tools.readIDs);
  validateExplorationResponse(project, workspace, readIDs, JSON.stringify(report.proposals));
  if (report.design.format >= 2) {
    if (!report.opportunityReviews || !report.opportunityFocus || report.scenarioReviews)
      throw new Error("Opportunity-first Design needs its exact opportunity reviews and focus.");
    // Validate the original result without counting its own completed references as duplicates.
    validateOpportunityReviews(project, { ...report.pass, opportunities: report.pass.opportunities
      ? { ...report.pass.opportunities, reviews: report.pass.opportunities.reviews.filter(r => r.report !== reportID) } : undefined }, report.opportunityFocus, readIDs,
      { ...report.proposals, opportunityReviews: report.opportunityReviews }, reportID, report.featureReadPolicy);
  } else {
    if (!report.scenarioReviews || report.opportunityReviews || report.opportunityFocus)
      throw new Error("Legacy Design needs its original scenario reviews.");
    validateScenarioReviews(project, { ...report.pass, reviewed: [], blocked: [],
      assigned: report.scenarioReviews.map(({ featureID, scenario }) => ({ featureID, scenario })) }, readIDs,
    { ...report.proposals, scenarioReviews: report.scenarioReviews }, reportID);
  }
  const ids = designQuestionIDs(reportID, report);
  const questions = report.proposals.questions.map((question, index) => {
    const reviews = report.design.format >= 2 ? report.opportunityReviews! : report.scenarioReviews!;
    const features = new Set(reviews.filter(r => r.questionIndexes.includes(index)).map(r => r.featureID));
    if (features.size !== 1) throw new Error("Each Design question must belong to exactly one reviewed feature.");
    const epicID = [...features][0]!;
    if (!project.epics.some(e => e.id === epicID && !e.archived)
      || report.design.focusEpicID && epicID !== report.design.focusEpicID)
      throw new Error("Design question is outside its selected feature.");
    if (question.evidenceIDs.length > 8) throw new Error("Design questions support at most eight exact evidence IDs; no citations were truncated.");
    return { id: ids[index]!, text: question.text, whyItMatters: question.whyItMatters,
      options: question.options, evidenceIDs: question.evidenceIDs, epicID, status: "pending" as const };
  });
  validateAnalysisReferences(project, { summary: project.summary, goals: project.goals, actors: project.actors,
    assumptions: project.assumptions, questions, requirements: [], retireQuestions: [] }, true);
  return questions;
}
