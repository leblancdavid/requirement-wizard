import type { Job, QuestionHelpRequest, Submission } from "./model.js";
import type { SavedResponseConflict } from "./submission-resolution.js";

export function conflictGuideAttemptKey(revision: number, request: QuestionHelpRequest) {
  return JSON.stringify([revision, request.questionID, request.conflictGuide?.jobID, request.conflictGuide?.conflictKey]);
}

/** Advice only, one unresolved decision at a time. Every saved attempt consumes
 * automatic preparation for its exact revision/key, even after failure/Stop.
 * Pure metadata selection: no history reads, credentials, Node APIs or choices. */
export function nextAutomaticConflictGuide(revision: number, items: Submission[],
  conflicts: ReadonlyMap<string, SavedResponseConflict>, jobs: Job[], attempted: ReadonlySet<string> = new Set()):
  { key: string; request: QuestionHelpRequest } | undefined {
  const seen = new Set(jobs.filter(job => job.expectedRevision === revision && job.helpRequest?.conflictGuide)
    .map(job => conflictGuideAttemptKey(revision, job.helpRequest!)));
  const corrections = new Set(jobs.filter(job => job.submissionAllowance?.recovery === "saved-decision-correction-v1").map(job => job.id));
  for (const item of items) {
    if (item.archivedAt || item.status !== "needs-attention" || !item.jobID || corrections.has(item.jobID)) continue;
    const conflict = conflicts.get(item.jobID);
    if (!conflict || conflict.submissionID !== item.id) continue;
    const request: QuestionHelpRequest = { questionID: item.id, action: "decide",
      conflictGuide: { format: 1, jobID: conflict.jobID, conflictKey: conflict.key } };
    const key = conflictGuideAttemptKey(revision, request);
    if (!seen.has(key) && !attempted.has(key)) return { key, request };
  }
}
