import React, { useEffect, useRef, useState } from "react";
import { openLogs, recordLog } from "./log-access.js";

type Request = <T>(path: string, body?: unknown, signal?: AbortSignal) => Promise<T>;
type Status = { requestID: string; reportID?: string; active: boolean; interrupted?: boolean; diagnostic?: string;
  publication?: { revision: number; questionIDs: string[] }; progress?: string;
   collection?: { limits?: { maxRounds: number }; found: number; pendingAtStart: number; questionTarget: number; startedAt: string; elapsedMs?: number;
    stopReason?: string; rounds: { reportID: string }[] };
  report?: { status: string; diagnostic?: string; createdAt?: string; elapsedMs?: number; revision?: number;
    proposals?: { summary: string; conflicts: { description: string }[]; limitations: string[] } } };

export function DesignDiscovery({ projectID, requestID, request, changed, inspect, sourceReport, setSourceReport, technical = false,
  hasQuestions = false, reviewRequirements, onEmpty }: {
  projectID: string; requestID: string; request: Request; changed: () => Promise<void>; inspect: (reportID: string) => void;
  sourceReport: string; setSourceReport: (reportID: string) => void; technical?: boolean; hasQuestions?: boolean; reviewRequirements?: () => void;
  onEmpty?: (empty: boolean) => void;
}) {
  const [status, setStatus] = useState<Status | null>();
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const [saving, setSaving] = useState(false);
  const logged = useRef("");
  const path = `projects/${projectID}/design-discovery`;
  useEffect(() => {
    const controller = new AbortController(); let timer: ReturnType<typeof setTimeout>;
    let id = requestID;
    async function read() {
      try {
        const next = await request<Status | null>(`${path}${id ? `?requestID=${encodeURIComponent(id)}` : ""}`, undefined, controller.signal);
        if (controller.signal.aborted) return;
        setStatus(next); setError("");
        if (next && !next.active && (next.report || next.diagnostic)) {
          const identity = JSON.stringify([next.requestID, next.report?.status, next.publication, next.diagnostic]);
          if (logged.current !== identity) {
            logged.current = identity;
            recordLog({ id: `design:${next.requestID}`, projectID, source: "Discovery", title: "Question search",
               status: next.interrupted ? "interrupted" : next.diagnostic ? "failed" : next.report?.status ?? "failed", at: next.collection?.startedAt ?? next.report?.createdAt,
               atLabel: next.collection?.startedAt || next.report?.createdAt ? "Started" : "Recorded", durationMs: next.collection?.elapsedMs ?? next.report?.elapsedMs, revision: next.report?.revision,
              summary: next.publication ? next.publication.questionIDs.length ? `${next.publication.questionIDs.length} ${next.publication.questionIDs.length === 1 ? "question" : "questions"} added`
                : "No new questions found in this review" : "Question search needs attention",
              detail: JSON.stringify(next, null, 2) });
          }
        }
        if (next?.active) { id = next.requestID; timer = setTimeout(() => void read(), 2000); }
        else if (next?.publication) { onEmpty?.(next.publication.questionIDs.length === 0); await changed(); }
      } catch (e) { if (!controller.signal.aborted) setError((e as Error).message); }
    }
    void read();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [path, requestID, version]);
   const recoverable = !!status && !status.active && !status.publication
     && (status.report?.status === "completed" || !!status.collection?.rounds.length);
  const recover = () => {
    if (!status) return;
    setSaving(true); setError("");
    void request<Status>(path, { operation: "publish-saved", input: { requestID: status.requestID } })
      .then(async result => { setStatus(result); await changed(); }).catch(e => setError((e as Error).message)).finally(() => setSaving(false));
  };
  if (!technical) {
    if (status?.active) return null; // The shared running-task card owns progress/Stop.
    const failed = error || status?.diagnostic || status?.report?.diagnostic;
     const stopped = status?.interrupted || status?.report?.status === "cancelled" || status?.collection?.stopReason === "cancelled";
     const shortfall = status?.collection && status.collection.limits?.maxRounds !== 1 && status.collection.pendingAtStart + status.collection.found < status.collection.questionTarget;
    const conflicts = status?.report?.proposals?.conflicts ?? [];
    const empty = status?.publication?.questionIDs.length === 0;
     if (!failed && !conflicts.length && (!empty || !hasQuestions) && !recoverable && !stopped && !shortfall) return null;
    return <section className="save-notice" aria-label="Question search">
      {stopped ? <p>Question search stopped.</p>
        : error ? <p>We couldn’t check the latest results.</p>
        : failed ? <p>We couldn’t finish looking for questions.</p>
         : empty && hasQuestions && <p>No additional questions found in this review.</p>}
       {shortfall && !failed && !stopped && <p>{status.collection!.pendingAtStart + status.collection!.found} of {status.collection!.questionTarget} questions ready.
         {" "}{status.collection!.stopReason === "no-progress" ? "Several new-area reviews found no further supported questions."
           : "This search reached its safety limit."} You can continue with Discover.</p>}
      {conflicts.length > 0 && <><p>Some requirements need clarification.</p>
        <ul>{conflicts.map((conflict, i) => <li key={i}>{conflict.description}</li>)}</ul>
        {reviewRequirements && <button onClick={reviewRequirements}>Review requirements</button>}</>}
      {recoverable && <button disabled={saving} onClick={recover}>Show saved questions</button>}
      {failed && <button onClick={() => { setError(""); setVersion(v => v + 1); }}>Check status</button>}
      {failed && <button onClick={() => openLogs()}>View logs</button>}
    </section>;
  }
  return <section className="save-notice" aria-label="Design discovery">
    <strong>Whole-specification Design questions</strong>
     <p>Quick uses one OpenCode review to find up to five new questions. Choose a numbered target to keep searching until that many questions are pending.
      Your later answers use the existing specification-update process. No new questions is not proof of completeness.</p>
     <p>Numbered targets allow up to 50 reviews or 15 minutes, even after empty reviews.
       Stop retains valid completed results. Failed calls are never retried automatically. No research or requirement edits.</p>
    <details><summary>Reuse an existing exploration checkpoint</summary>
      <p>Optional: continue a completed same-revision terminal or Specification-panel scenario report without repeating its reviewed pairs.
        Leave empty to use the last compatible Design checkpoint automatically.</p>
      <label>Design source report ID<input value={sourceReport} onChange={e => setSourceReport(e.target.value)} placeholder="spec-exploration-…" /></label>
    </details>
    {status?.active && <p role="status">{status.progress ?? "Finding Design questions…"} Stop is available in the running-task card.</p>}
    {status?.report && <p>Review result: {status.report.status}</p>}
    {status?.publication && <p role="status">{status.publication.questionIDs.length
      ? `This review added ${status.publication.questionIDs.length} answerable Design question(s) below.`
       : status.collection ? "No new questions found before this collection stopped; no request is running."
         : "No new questions found in this bounded review. No additional model request was started automatically."}</p>}
     {status?.collection && <p>Target: {status.collection.questionTarget}; drafted: {status.collection.found};
       reviews: {status.collection.rounds.length}; stop: {status.collection.stopReason ?? "running"}.</p>}
    {status?.interrupted && <p role="alert">The previous review was interrupted. Saved paid work is retained; no model request has been repeated.</p>}
    {(error || status?.diagnostic || status?.report?.diagnostic) && <p role="alert">{error || status?.diagnostic || status?.report?.diagnostic}</p>}
    {status?.report?.proposals?.conflicts.map((conflict, i) => <p key={i}><strong>Specification issue, not a new design question:</strong> {conflict.description}</p>)}
     {status?.reportID && <button onClick={() => inspect(status.reportID!)}>Inspect Design discovery report</button>}
     {!!status?.collection?.rounds.length && <details><summary>Saved reviews in this search</summary>
       <ul>{status.collection.rounds.map((round, index) => <li key={round.reportID}>
         <button onClick={() => inspect(round.reportID)}>Inspect review {index + 1}</button></li>)}</ul>
     </details>}
    {status?.report && <><button onClick={() => {
      const url = URL.createObjectURL(new Blob([JSON.stringify({ ...status.report, requestID: status.requestID,
         requestDiagnostic: status.diagnostic, designPublication: status.publication, collection: status.collection }, null, 2)], { type: "application/json" }));
       const link = document.createElement("a"); link.href = url; link.download = "reqwizit-design-discovery.json";
       document.body.appendChild(link); link.click(); link.remove();
       window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }}>Download Design discovery report</button><p>Includes question text and evidence IDs. Review it before sharing.</p></>}
    {!status?.active && <button onClick={() => { setError(""); setVersion(v => v + 1); }}>Refresh Design discovery status</button>}
    {recoverable && <button disabled={saving} onClick={recover}>Recover saved Design questions without another model call</button>}
  </section>;
}
