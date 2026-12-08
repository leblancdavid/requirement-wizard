import type { coverage } from "./coverage.js";
import { includedDefinitionAreas } from "./coverage.js";
import { definitionDecisions } from "./definition-decisions.js";
import type { Job, Project, Submission } from "./model.js";
import { pendingRefinementRequirementIDs } from "./resolution.js";
import { resolvedReviewAttempts } from ".//review-attempts.js";

export type DefinitionCoverage = ReturnType<typeof coverage>;
export type CoverageCellState = "unassessed" | "unknown" | "partial" | "defined" | "not-applicable" | "needs-review" | "outdated" | "blocked";
export const coverageCellLabels: Record<CoverageCellState, string> = {
  unassessed: "Not assessed", unknown: "Unknown", partial: "Partially defined", defined: "Defined",
  "not-applicable": "Not applicable", "needs-review": "Needs review", outdated: "Needs recheck", blocked: "Blocked",
};

/** Workflow facts are independent of assessment scores. No answer or AI proposal
 * earns definition credit without the existing evidence/freshness checks. */
export function definitionProgress(project: Project, definition: DefinitionCoverage, submissions: Submission[] = [], jobs: Job[] = []) {
  const areas = includedDefinitionAreas(project, definition);
  const active = new Map(project.epics.filter(e => !e.archived).map(e => [e.id, e.title]));
  const questions = project.questions.filter(q => active.has(q.epicID) && q.status !== "retired");
  const requirements = project.requirements.filter(r => active.has(r.epicID));
  const refinements = pendingRefinementRequirementIDs(project);
  const settled = requirements.filter(r => ["accepted", "rejected"].includes(r.status) && !refinements.has(r.id)).length;
  const candidates = submissions.filter(s => s.projectID === project.id && !s.archivedAt && ["queued", "saved", "processing", "needs-attention"].includes(s.status));
  const resolved = candidates.length ? resolvedReviewAttempts(project, submissions) : null;
  const unfinished = candidates.filter(s => !resolved?.has(s.id));
  const included = new Set(areas.map(a => a.epicID));
  const blocked = new Map(definitionDecisions(project, jobs).filter(f => !f.stale && included.has(f.epicID)).map(f => [f.epicID, f.explanation]));
  const current = areas.filter(a => a.assessed && !a.stale).length;
  const outdated = areas.filter(a => a.assessed && a.stale).length;
  const unassessed = areas.filter(a => !a.assessed).length;
  const gaps = areas.filter(a => a.assessed && !a.stale).reduce((n, a) => n + a.criticalGaps, 0);
  const unanswered = questions.filter(q => q.status !== "answered").length;
  const unknown = areas.some(a => a.assessed && !a.stale && a.checks.some(c => !["defined", "not-applicable"].includes(c.status)));
  const state = !requirements.length && !questions.length && !project.assessments.length ? "Getting started"
    : unfinished.length ? "Process saved responses"
    : blocked.size ? "Assessment blocked"
    : unassessed || outdated ? "Needs assessment"
    : unanswered || requirements.length !== settled || definition.pendingReviews ? "Decisions remaining"
    : gaps || unknown ? "Definition needs detail"
    : "Known scope defined";
  return {
    state, questions: { answered: questions.length - unanswered, unanswered, total: questions.length },
    requirements: { settled, remaining: requirements.length - settled, total: requirements.length },
    responses: { unfinished: unfinished.length, needsAttention: unfinished.filter(s => s.status === "needs-attention").length },
    assessments: { current, outdated, unassessed, total: areas.length, criticalGaps: gaps },
    areas: areas.map(area => ({
      ...area, title: active.get(area.epicID) ?? area.epicID,
      blocked: blocked.get(area.epicID),
      cells: area.checks.map(check => ({
        ...check,
        state: (blocked.has(area.epicID) ? "blocked" : !area.assessed ? "unassessed" : area.stale ? "outdated" : check.status) as CoverageCellState,
      })),
    })),
  };
}

/** Comparison over two exact snapshots only. Counts are net record changes, not
 * effort, guaranteed gap closure, or an exhaustive activity timeline. */
export function definitionProgressChanges(before: Project, after: Project) {
  if (before.id !== after.id || before.revision > after.revision) throw new Error("Progress comparison snapshots do not match.");
  const active = new Set(after.epics.filter(e => !e.archived).map(e => e.id));
  const oldQuestions = new Map(before.questions.map(q => [q.id, q]));
  const oldRequirements = new Map(before.requirements.map(r => [r.id, r]));
  const oldRefinements = pendingRefinementRequirementIDs(before), refinements = pendingRefinementRequirementIDs(after);
  const settled = (r: Project["requirements"][number], pending: Set<string>) => ["accepted", "rejected"].includes(r.status) && !pending.has(r.id);
  let answersRecorded = 0, questionsAdded = 0, requirementsAdded = 0, requirementsUpdated = 0, decisionsRecorded = 0;
  for (const question of after.questions) {
    if (!active.has(question.epicID) || question.status === "retired") continue;
    const old = oldQuestions.get(question.id);
    if (!old) questionsAdded++;
    if (question.status === "answered" && (!old || old.status !== "answered" || old.sourceID !== question.sourceID)) answersRecorded++;
  }
  for (const requirement of after.requirements) {
    if (!active.has(requirement.epicID)) continue;
    const old = oldRequirements.get(requirement.id);
    if (!old) requirementsAdded++;
    else if (old.statement !== requirement.statement || old.rationale !== requirement.rationale || old.epicID !== requirement.epicID
      || old.acceptance.length !== requirement.acceptance.length || old.acceptance.some((s, i) => s !== requirement.acceptance[i])
      || old.sourceIDs.length !== requirement.sourceIDs.length || old.sourceIDs.some((s, i) => s !== requirement.sourceIDs[i])) requirementsUpdated++;
    if (settled(requirement, refinements) && (!old || !settled(old, oldRefinements) || old.status !== requirement.status)) decisionsRecorded++;
  }
  return { answersRecorded, questionsAdded, requirementsAdded, requirementsUpdated, decisionsRecorded };
}

export type ProgressComparison = {
  projectID: string; revision: number; baselineRevision: number | null;
  status: "available" | "no-assessment" | "unavailable";
  changes: ReturnType<typeof definitionProgressChanges> | null;
};
