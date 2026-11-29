import type { Project, Submission } from "./model.js";
import { createHash } from "node:crypto";
import { ContextBudgetError } from "./context.js";
import { planExactTaskContext } from "./working-set.js";
import { planSubmissionStages, submissionMaterials, submissionTotalSteps, submissionReadSteps, forecastSubmissionVerification, SubmissionCapacityError } from "./submission-stages.js";
import { answerGroupMaterials, planAnswerGroupEvidencePages, forecastAnswerGroupVerification, replayAnswerGroup, type AnswerGroupWork, type AnswerGroupMaterials, AnswerGroupCapacityError } from "./answer-group.js";
import type { AnswerIntegrationCost } from "./answer-integration-diagnostics.js";

/** Read-only routing forecasts, NOT paid progress or verification plans. Marked
 * fresh groups use check-phase projections with explicit draft headroom; unmarked
 * probes retain their historical v1 read-union proxy. Actual drafts, lookups and
 * corrections can change either forecast. */
export type AnswerCostOptions = { sharedDraftCharacters?: 24000 | 48000 };
function sharedReserve(options: AnswerCostOptions): 24000 | 48000 {
  const value = options.sharedDraftCharacters ?? 24000;
  if (value !== 24000 && value !== 48000) throw new Error("Unsupported shared cost forecast reserve.");
  return value;
}
export function estimateAnswerIntegrationCost(project: Project, items: Submission[], material: AnswerGroupMaterials, work: AnswerGroupWork, options: AnswerCostOptions = {}): AnswerIntegrationCost | undefined {
  return estimate(project, items, material, work, new Map(), sharedReserve(options));
}
type IndividualForecast = { withoutDraft: number; withReserve: number | null };
type CachedIndividual = { domain: string; inputKey: string; forecast: IndividualForecast };
type Estimator = (items: Submission[], material: AnswerGroupMaterials, work: AnswerGroupWork) => AnswerIntegrationCost | undefined;
/** One synchronous cohort-selection action only. Repeated cohorts can share
 * numeric individual forecasts, never a verdict or retained material graph.
 * Calls after this scope closes fail rather than returning stale forecasts. */
export function withAnswerIntegrationCosts<T>(project: Project, run: (estimate: Estimator, stats: Readonly<{ individualPreparations: number; individualHits: number }>) => T, options: AnswerCostOptions = {}): T {
  const cache = new Map<Submission, CachedIndividual>(); let active = true;
  const reserve = sharedReserve(options);
  const stats = { individualPreparations: 0, individualHits: 0 };
  try { return run((items, material, work) => {
    if (!active) throw new Error("Answer cost forecast scope has closed.");
    return estimate(project, items, material, work, cache, reserve, stats);
  }, stats); } finally { active = false; cache.clear(); }
}
function estimate(project: Project, items: Submission[], material: AnswerGroupMaterials, work: AnswerGroupWork,
  individuals: Map<Submission, CachedIndividual>, sharedDraftCharacters: 24000 | 48000, stats?: { individualPreparations: number; individualHits: number }): AnswerIntegrationCost | undefined {
  if (items.some(item => !!item.jobID) || work.receipts.length || work.attempts || work.automation || work.evidencePages?.length
    || work.submissionIDs.length !== items.length || work.submissionIDs.some((id, index) => id !== items[index]!.id))
    throw new Error("Request-cost routing is allowed only before shared work starts.");
  // Revalidate exact current input/authorization; never widen scope to obtain a
  // lower price or permit a caller to forecast against a different material set.
  if (material.materialKey !== answerGroupMaterials(project, items).materialKey || work.materialKey !== material.materialKey)
    throw new Error("Request-cost estimate does not match the current saved answers.");
  replayAnswerGroup(material, work); // Authenticate the complete fresh inventory/plan, not just its material key.
  try {
    const pages = (ids: string[]) => {
      // This transient layout is only a size probe. It has no fabricated model
      // receipts and is never persisted, replayed or used to discharge a check.
      const probe = { ...work, proposalRead: undefined, batches: [ids] };
      return planAnswerGroupEvidencePages(material, probe, undefined, 9)?.pages.length ?? 1;
    };
    const sharedReadRequests = work.proposalRead ? 1 : work.batches.reduce((sum, ids) => sum + pages(ids), 0);
    if (work.verificationPacking) {
      const shared = forecastAnswerGroupVerification(material, work, sharedDraftCharacters);
      if (shared.withoutDraft === null) return undefined;
      // Exact local evidence/guidance identity, excluding changing cohort member
      // metadata. Hash only current selected originals, not refinement/job history.
      const domain = createHash("sha256").update(JSON.stringify([project.revision, material.records, project.model,
        project.epics, project.name, project.origin, project.goals, project.actors, project.assumptions,
        project.summary.slice(0, 1000), project.summary.length > 1000, project.analysisRevision, work.sourceSupport?.records])).digest("hex");
      let individualWithoutDraft = 0, individualWithReserve = 0, completeReserve = shared.withReserve !== null;
      for (const item of items) {
        const cached = individuals.get(item);
        const inputKey = createHash("sha256").update(JSON.stringify([item.id, item.input, item.answerScope, item.appliedSourceID, item.decisionBasis])).digest("hex");
        let single = cached?.domain === domain && cached.inputKey === inputKey ? cached.forecast : undefined;
        if (single) { if (stats) stats.individualHits++; }
        else {
          if (stats) stats.individualPreparations++;
          if (item.input.type !== "answer") throw new Error("Only eligible answers may be cost-routed.");
          const questionID = item.input.questionID;
          const task = { requiredEpicIDs: [project.questions.find(q => q.id === questionID)!.epicID],
            recordIDs: [item.appliedSourceID!, questionID, ...item.answerScope?.requirementIDs ?? []], isolatedTask: true, submissionFollowup: true, expandMandatory: true };
          try { planExactTaskContext(project, task); single = { withoutDraft: 1, withReserve: 1 }; }
          catch (error) {
            if (!(error instanceof ContextBudgetError)) throw error;
            const m = submissionMaterials(project, item, task, error), w = planSubmissionStages(m, { proposalFirst: true, answerFirst: true });
            const check = forecastSubmissionVerification(m, w);
            if (check.withoutDraft === null) return undefined;
            const reads = submissionReadSteps(w);
            single = { withoutDraft: reads + check.withoutDraft, withReserve: check.withReserve === null ? null : reads + check.withReserve };
          }
          // Search examines at most sixteen five-answer cohorts. Keep an explicit
          // bound even if a future caller supplies an unusual trial sequence.
          if (individuals.size < 80 || individuals.has(item)) individuals.set(item, { domain, inputKey, forecast: single });
        }
        individualWithoutDraft += single.withoutDraft;
        if (single.withReserve === null) completeReserve = false;
        else individualWithReserve += single.withReserve;
      }
      // Compare like scenarios: never compare a reserved shared forecast with
      // draftless individuals. Unknown reserve fit does not block valid work.
      const sharedVerificationProxyRequests = completeReserve ? shared.withReserve! : shared.withoutDraft;
      const individualRequests = completeReserve ? individualWithReserve : individualWithoutDraft;
      const selected = sharedReadRequests + sharedVerificationProxyRequests > individualRequests + Math.max(1, Math.ceil(individualRequests * 0.1))
        ? "individual" as const : "shared" as const;
      return { policy: "draft-headroom-estimate-v2", sharedReadRequests, sharedVerificationProxyRequests, individualRequests, selected,
        uncertainty: "draft-lookups-and-repairs-unknown", headroom: { sharedCharacters: sharedDraftCharacters, individualCharacters: 18000,
          sharedWithoutDraft: shared.withoutDraft, individualWithoutDraft,
          basis: completeReserve ? "reserved-draft" : "draftless-fallback" } };
    }
    const sharedVerificationProxyRequests = work.verificationPolicy ? pages([...new Set(work.batches.flat())]) : sharedReadRequests;
    let individualRequests = 0;
    for (const item of items) {
       if (item.input.type !== "answer") throw new Error("Only eligible answers may be cost-routed.");
       const questionID = item.input.questionID;
        const task = { requiredEpicIDs: [project.questions.find(q => q.id === questionID)!.epicID], recordIDs: [item.appliedSourceID!, questionID, ...item.answerScope?.requirementIDs ?? []],
        isolatedTask: true, submissionFollowup: true, expandMandatory: true };
      try { planExactTaskContext(project, task); individualRequests++; }
      catch (error) {
        if (!(error instanceof ContextBudgetError)) throw error;
        individualRequests += submissionTotalSteps(planSubmissionStages(submissionMaterials(project, item, task, error), { proposalFirst: true, answerFirst: true }));
      }
    }
    // Preserve shared behavior on ties/near ties. Only clearly higher predicted
    // cost changes the route, and only before any shared request or allowance.
    const selected = sharedReadRequests + sharedVerificationProxyRequests > individualRequests + Math.max(1, Math.ceil(individualRequests * 0.1))
      ? "individual" as const : "shared" as const;
    return { policy: "complete-evidence-estimate-v1", sharedReadRequests, sharedVerificationProxyRequests,
      individualRequests, selected, uncertainty: "draft-lookups-and-repairs-unknown" };
  } catch (error) {
    // Unknown fit is not a price comparison or grounds to abandon a valid shared
    // plan. Normal exclusive preflight/dispatch remains responsible for size stops.
    if (error instanceof ContextBudgetError || error instanceof AnswerGroupCapacityError || error instanceof SubmissionCapacityError) return undefined;
    throw error;
  }
}
