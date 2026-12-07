import React, { useEffect, useMemo, useState } from "react";
import type { Project } from "../core/model.js";
import "./specification-exploration.css";

type Request = <T>(path: string, body?: unknown, signal?: AbortSignal) => Promise<T>;
type Report = {
  format: number; status: string; revision: number; current: boolean; checkpointAvailable?: boolean; diagnostic?: string; elapsedMs?: number;
  proposals?: { summary: string; questions: { text: string; evidenceIDs: string[] }[];
    conflicts: { description: string; kind: string; decisionNeeded: string }[]; limitations: string[] };
  targetReview?: { explanation: string; outcome: string };
  tools?: { calls: number; outputCharacters: number };
};
type Status = { requestID: string; reportID?: string; active: boolean; interrupted?: boolean; progress?: string; diagnostic?: string; report?: Report };
type Packet = { packetID: string; packet: unknown; originals: unknown; relatedOriginals: unknown; limitations: unknown };
type Preview = { digest: string; repair: unknown; originals: unknown };
type RepairDraft = {
  reviewNote: string;
  changes: { requirementID: string; statement: string; rationale: string; acceptance: string[] }[];
  scope: { reviews: { requirementID: string; disposition: string; note: string }[] };
};

/** Local storage contains navigation IDs only. Durable evidence stays server-side;
 * mounting, polling, loading and previews never request inference. */
export function SpecificationExploration({ project, request, changed, inspectReport }: { project: Project; request: Request; changed: () => Promise<void>; inspectReport?: string }) {
  const key = `reqwizit-specification-review:${project.id}`;
  const [open, setOpen] = useState(false);
  const [requestID, setRequestID] = useState(() => localStorage.getItem(key) ?? "");
  const [readVersion, setReadVersion] = useState(0);
  const [status, setStatus] = useState<Status>();
  const [reportID, setReportID] = useState("");
  const [previous, setPrevious] = useState("");
  const [target, setTarget] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [packet, setPacket] = useState<Packet>();
  const [edited, setEdited] = useState("");
  const [preview, setPreview] = useState<Preview>();
  const [approve, setApprove] = useState(false);
  const path = `projects/${project.id}/specification-exploration`;
  useEffect(() => {
    if (!inspectReport) return;
    const controller = new AbortController();
    setOpen(true); setRequestID(""); setReportID(inspectReport); setPacket(undefined); setPreview(undefined);
    void request<Report>(`${path}?reportID=${encodeURIComponent(inspectReport)}`, undefined, controller.signal)
      .then(report => { if (!controller.signal.aborted) setStatus({ requestID: "", reportID: inspectReport, active: false, report }); })
      .catch(e => { if (!controller.signal.aborted) setError((e as Error).message); });
    return () => controller.abort();
  }, [inspectReport, path]);
  async function action(fn: () => Promise<void>) {
    setBusy(true); setError("");
    try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : "Review request failed. No automatic retry."); }
    finally { setBusy(false); }
  }
  function command<T>(operation: string, input: unknown) { return request<T>(path, { operation, input }); }
  useEffect(() => {
    if (!open || !requestID) return;
    const controller = new AbortController(); let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const result = await request<Status>(`${path}?requestID=${encodeURIComponent(requestID)}`, undefined, controller.signal);
        if (!controller.signal.aborted) {
          setStatus(result); if (result.reportID) setReportID(result.reportID);
          if (result.active) timer = setTimeout(() => void poll(), 2000);
        }
      } catch (e) { if (!controller.signal.aborted) setError((e as Error).message); }
    }
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [open, requestID, path, readVersion]);
  const report = status?.report;
  const draft = useMemo(() => {
    try {
      const candidate = JSON.parse(edited) as RepairDraft;
      if (typeof candidate?.reviewNote === "string" && Array.isArray(candidate.changes)
        && candidate.changes.every(c => typeof c?.requirementID === "string" && typeof c.statement === "string"
          && typeof c.rationale === "string" && Array.isArray(c.acceptance) && c.acceptance.every(a => typeof a === "string"))
        && Array.isArray(candidate.scope?.reviews)
        && candidate.scope.reviews.every(r => typeof r?.requirementID === "string" && typeof r.disposition === "string" && typeof r.note === "string"))
        return candidate;
    } catch { /* Advanced JSON edits may temporarily be incomplete. */ }
    return undefined;
  }, [edited]);
  const originalText = useMemo(() => packet ? JSON.stringify({
    originals: packet.originals, relatedOriginals: packet.relatedOriginals, limitations: packet.limitations,
  }, null, 2) : "", [packet]);
  const previewText = useMemo(() => preview ? JSON.stringify(preview, null, 2) : "", [preview]);
  function editDraft(change: (value: RepairDraft) => void) {
    if (!draft) return;
    const next = structuredClone(draft); change(next);
    setEdited(JSON.stringify(next, null, 2)); setPreview(undefined); setApprove(false);
  }
  return <details open={open} onToggle={e => setOpen(e.currentTarget.open)} className="panel specification-exploration">
    <summary>Experimental specification exploration</summary>
    {open && <section aria-label="Specification exploration">
      <p>Opt-in review of a frozen specification using your saved OpenCode model. Normal discovery is unchanged.
        Findings are unverified; no result proves completeness or implemented behavior. Questions are not automatically published.</p>
      <p>Up to 60 tools, 750,000 returned characters and five minutes. One request can use multiple model steps.
        Reports may contain private project information and remain on this machine.</p>
      {project.model.connectionID && <p role="status">This review requires an OpenCode selection. Your direct provider will not be switched.</p>}
      <label>Continue from report ID (optional)<input value={previous} onChange={e => setPrevious(e.target.value)} placeholder="spec-exploration-…" /></label>
      <details><summary>Target a concrete scenario (optional)</summary>
        <p>Supply a format-1 target JSON object with projectID, featureID, scenario, instruction and requiredOriginalIDs.
          Leave empty for two broad feature/scenario pairs. Target instructions are navigation, not product decisions.</p>
        <label>Scenario target JSON<textarea rows={7} value={target} onChange={e => setTarget(e.target.value)} maxLength={12000} /></label>
      </details>
      <label><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} />
        I authorize sending this specification to the saved model and consuming model allowance for one review.</label>
      <button disabled={busy || status?.active || !consent || !!project.model.connectionID} onClick={() => void action(async () => {
        const preparedTarget = target.trim() ? JSON.parse(target) as unknown : undefined;
        const id = crypto.randomUUID();
        // Keep the ID BEFORE dispatch: an ambiguous network failure must be
        // inspected via its receipt, never silently submitted a second time.
        localStorage.setItem(key, id); setConsent(false);
        setPacket(undefined); setPreview(undefined); setReportID("");
        try {
          const started = await command<Status>("start", { requestID: id, revision: project.revision, consent: true,
            ...(previous.trim() ? { previousReport: previous.trim() } : {}), ...(preparedTarget ? { target: preparedTarget } : {}) });
          setStatus(started);
        } finally { setRequestID(id); }
      })}>Start specification review</button>
      {status?.active && <div role="status"><p>{status.progress ?? "Review in progress…"}</p>
        <button disabled={busy} onClick={() => void action(async () => {
          await command("stop", {}); setStatus(await request<Status>(`${path}?requestID=${encodeURIComponent(requestID)}`));
        })}>Stop specification review</button></div>}
      {status?.interrupted && <p role="alert">The backend stopped before completion was recorded. Paid work may exist.
        Inspect this saved report; no model request has been retried.</p>}
      {status?.diagnostic && <p role="alert">{status.diagnostic}</p>}
      {error && <p role="alert">{error}</p>}
      {requestID && <button disabled={busy} onClick={() => { setError(""); setReadVersion(v => v + 1); }}>
        Refresh saved review status
      </button>}
      <label>Saved report ID<input value={reportID} onChange={e => setReportID(e.target.value)} /></label>
      <button disabled={busy || status?.active || !reportID} onClick={() => void action(async () => {
        const saved = await request<Report>(`${path}?reportID=${encodeURIComponent(reportID.trim())}`);
        localStorage.removeItem(key); setRequestID(""); setStatus({ requestID: "", reportID: reportID.trim(), active: false, report: saved });
        setPacket(undefined); setPreview(undefined);
      })}>Load saved specification report</button>
      {report && <article aria-label="Specification review result">
        <h3>{report.status} · revision {report.revision}</h3>
        {!report.current && <p role="alert">Dated result: the project has changed. It cannot authorize current continuation or repairs.</p>}
        {report.diagnostic && <p>{report.diagnostic}</p>}
        <p>{report.proposals?.summary}</p>
        {report.targetReview && <p>{report.targetReview.explanation}</p>}
        {report.tools && <p>{report.tools.calls} tool calls · {report.tools.outputCharacters} returned characters</p>}
        {report.proposals?.questions.map((q, i) => <div key={i}><p><strong>Unverified question:</strong> {q.text}</p>
          <details><summary>Question details and evidence</summary><pre style={{ whiteSpace: "pre-wrap" }}>{JSON.stringify(q, null, 2)}</pre></details></div>)}
        {report.proposals?.conflicts.map((c, i) => <div key={i}><h4>{c.kind}</h4><p>{c.description}</p><p>{c.decisionNeeded}</p>
          <button disabled={busy || !report.current || report.status !== "completed" || report.format !== 3} onClick={() => void action(async () => {
            const prepared = await command<Packet>("prepare", { reportID, finding: i });
            setPacket(prepared); setEdited(JSON.stringify(prepared.packet, null, 2)); setPreview(undefined); setApprove(false);
          })}>Review repair {i + 1}</button></div>)}
        <ul>{report.proposals?.limitations.map((l, i) => <li key={i}>{l}</li>)}</ul>
        {report.checkpointAvailable && report.current && <button onClick={() => setPrevious(reportID)}>Use this report for next review</button>}
      </article>}
      {packet && <section aria-label="Human repair review">
        <h3>Review exact originals and proposed wording</h3>
        <p>Drafts are not approved decisions. Review every related rule, set each scope disposition to changed or unchanged with a reason,
          edit exact wording and fill reviewNote. Pending scope entries prevent approval.</p>
        <details><summary>Original evidence and related rules</summary><pre style={{ whiteSpace: "pre-wrap" }}>
          {originalText}
        </pre></details>
        {draft?.changes && draft.scope?.reviews && <>
          <label>Your repair review note<textarea value={draft.reviewNote} maxLength={12000}
            onChange={e => editDraft(d => { d.reviewNote = e.target.value; })} /></label>
          {draft.changes.map((change, i) => <fieldset key={change.requirementID}>
            <legend>Proposed rule {i + 1} · {change.requirementID}</legend>
            <label>Statement<textarea value={change.statement} maxLength={12000}
              onChange={e => editDraft(d => { d.changes[i]!.statement = e.target.value; })} /></label>
            <label>Rationale<textarea value={change.rationale} maxLength={12000}
              onChange={e => editDraft(d => { d.changes[i]!.rationale = e.target.value; })} /></label>
            {change.acceptance.map((scenario, j) => <label key={j}>Acceptance scenario {j + 1}<textarea value={scenario} maxLength={12000}
              onChange={e => editDraft(d => { d.changes[i]!.acceptance[j] = e.target.value; })} /></label>)}
          </fieldset>)}
          <h4>Related-rule review checklist</h4>
          {draft.scope.reviews.map((review, i) => <fieldset key={review.requirementID}>
            <legend>{project.requirements.find(r => r.id === review.requirementID)?.statement ?? review.requirementID}</legend>
            <label>Scope disposition {i + 1}<select value={review.disposition}
              onChange={e => editDraft(d => {
                const disposition = e.target.value, id = review.requirementID;
                d.scope.reviews[i]!.disposition = disposition;
                if (disposition === "unchanged") d.changes = d.changes.filter(c => c.requirementID !== id);
                if (disposition === "changed" && !d.changes.some(c => c.requirementID === id)) {
                  const original = project.requirements.find(r => r.id === id);
                  if (original) d.changes.push({ requirementID: id, statement: original.statement, rationale: original.rationale, acceptance: [...original.acceptance] });
                }
              })}>
              <option value="pending">Not yet reviewed</option><option value="changed">Changed in this repair</option>
              <option value="unchanged">Reviewed; leave unchanged</option>
            </select></label>
            <label>Scope review reason {i + 1}<textarea value={review.note} maxLength={12000}
              onChange={e => editDraft(d => { d.scope.reviews[i]!.note = e.target.value; })} /></label>
          </fieldset>)}
        </>}
        <details><summary>Advanced coordinated repair JSON</summary>
        <p>Use this to add coordinated wording for another checklist rule. Do not alter the saved finding or provenance.</p>
        <label>Repair packet JSON<textarea rows={16} value={edited} onChange={e => {
          setEdited(e.target.value); setPreview(undefined); setApprove(false);
        }} /></label></details>
        <button disabled={busy} onClick={() => void action(async () => {
          setPreview(undefined); setApprove(false);
          setPreview(await command<Preview>("preview", { packetID: packet.packetID, packet: JSON.parse(edited) as unknown }));
        })}>Preview exact repair</button>
        {preview && <section aria-label="Exact repair preview">
          <pre style={{ whiteSpace: "pre-wrap" }}>{previewText}</pre>
          <label><input type="checkbox" checked={approve} onChange={e => setApprove(e.target.checked)} />
            I reviewed the originals, scope and exact wording above and approve these edits as my decision.</label>
          <button disabled={busy || !approve} onClick={() => void action(async () => {
            await command("apply", { packetID: packet.packetID, packet: preview.repair, digest: preview.digest });
            setPacket(undefined); setPreview(undefined); setApprove(false); await changed();
            if (reportID) setStatus({ requestID: "", reportID, active: false, report: await request<Report>(`${path}?reportID=${encodeURIComponent(reportID)}`) });
          })}>Apply approved repair</button>
        </section>}
      </section>}
    </section>}
  </details>;
}
