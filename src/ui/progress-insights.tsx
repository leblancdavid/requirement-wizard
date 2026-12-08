import React, { useEffect, useState } from "react";
import type { DesignProgressSummary } from "../core/design-progress.js";
import type { ProgressComparison } from "../core/definition-progress.js";

export type ProgressInsightsView = ProgressComparison & { design: DesignProgressSummary | null };
export type ProgressInsightsRequest = <T>(path: string, body?: unknown, signal?: AbortSignal) => Promise<T>;

/** Mounted only on Progress. Closed tabs add no reads/timers. Each request is
 * cancellation- and revision-bound; no reports or historical snapshots enter the renderer. */
export function ProgressInsights({ projectID, revision, activeRequestID, request }: {
  projectID: string; revision: number; activeRequestID?: string; request: ProgressInsightsRequest;
}) {
  const [result, setResult] = useState<ProgressInsightsView>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function read() {
      try {
        const value = await request<ProgressInsightsView>(`projects/${projectID}/progress-insights?revision=${revision}`, undefined, controller.signal);
        if (controller.signal.aborted) return;
        if (value.projectID !== projectID || value.revision !== revision) throw new Error("Progress changed; reload the view.");
        setResult(value); setError("");
        if (value.design?.active) timer = setTimeout(() => void read(), 2000);
      } catch { if (!controller.signal.aborted) setError("Recent progress could not be loaded. Your saved work is unchanged."); }
    }
    setError("");
    void read();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [projectID, revision, activeRequestID, request, retry]);
  const current = result?.projectID === projectID && result.revision === revision ? result : undefined;
  const changes = current?.changes, design = current?.design;
  return <section className="progress-insights" aria-label="Recent progress">
    <h3>What changed</h3>
    {error ? <p role="status">{error} <button type="button" className="secondary" onClick={() => setRetry(v => v + 1)}>Check progress status</button></p>
      : !current ? <p role="status">Loading recent progress…</p>
      : current.status === "no-assessment" ? <p>No definition assessment yet. Your answers and requirement decisions are still tracked; refresh definition coverage when ready.</p>
      : current.status === "unavailable" ? <p>The earlier comparison snapshot is unavailable. Original findings are retained; no progress was reset.</p>
      : <><p>Since saved assessment version {current.baselineRevision} · current version {revision}. Areas can have older reviews; this is not a full-project review date.</p>
        {changes && <ul className="progress-change-counts">
          <li>{changes.answersRecorded} answers recorded or changed</li>
          <li>{changes.decisionsRecorded} requirement decisions recorded</li>
          <li>{changes.requirementsAdded} requirements added · {changes.requirementsUpdated} updated</li>
          <li>{changes.questionsAdded} questions added</li>
        </ul>}
        <p>Net changes to current active records, not a count of every edit. New scope can lower a percentage even while you make progress.</p></>}
    {!error && current && <section aria-label="Latest Design search">
      <h4>Latest Design search</h4>
      {!design ? <p>No saved whole-specification Design search is available. Earlier discovery reviews are shown separately below.</p>
        : <>
          <p>{design.active ? "Finding questions…" : design.status === "interrupted" ? "Search interrupted; saved work is retained."
            : design.status === "failed" || design.collection?.stopReason === "failed" ? "Search needs attention. See Logs; no request has been repeated."
            : design.collection?.stopReason === "cancelled" ? "Search stopped; completed results are retained."
            : design.collection?.stopReason === "stale" ? "Project changed during the search; earlier work is retained."
            : design.collection?.stopReason && ["round-limit", "time-limit", "exhausted", "no-progress"].includes(design.collection.stopReason) ? "Search reached its safety limit; completed results are retained."
            : design.publishedQuestions === null ? "Search ended without publishing questions. See Logs for saved work."
            : "Search finished."}</p>
          <p>{design.publishedQuestions === null ? "Questions from this search have not been published."
            : `${design.publishedQuestions} ${design.publishedQuestions === 1 ? "question" : "questions"} added by this search.`}
            {design.collection && ` ${design.collection.reviewsStarted} ${design.collection.reviewsStarted === 1 ? "review" : "reviews"} started; ${design.collection.draftedQuestions} supported question drafts found.`}</p>
          {design.collection && <p>Target when started: {design.collection.questionTarget} pending questions ({design.collection.pendingAtStart} already pending). This is a search target, not a completeness score.</p>}
          <p>Based on project version {design.revision}. Search activity does not refresh definition coverage, and no new questions does not prove completeness.</p>
        </>}
    </section>}
  </section>;
}
