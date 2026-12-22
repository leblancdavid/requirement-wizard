import React, { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { Concept, Job, QuestionHelpRequest } from "../core/model.js";
import { ActivityFeedback, useActivity } from "./activity.js";
import { ActionScope } from "./action-button.js";
import { DiagnosticNotice } from "./diagnostic-notice.js";
import { issueSummary, statusLabel } from "./user-messages.js";
import type { interviewIndex } from "../core/interview.js";

function ConceptTip({ concept }: { concept: Concept }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => { if (!wrapper.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);
  return <span className="concept" ref={wrapper} onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)} onKeyDown={(event) => { if (event.key === "Escape") { setOpen(false); event.stopPropagation(); } }}>
    <button type="button" className="concept-trigger" aria-label={`Explain ${concept.phrase}`} aria-describedby={open ? id : undefined} aria-expanded={open}
      onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onClick={() => setOpen(true)}>{concept.phrase}</button>
    {open && <span className="concept-tip" role="tooltip" id={id}><span><b>What it means</b>{concept.meaning}</span><span><b>What it changes</b>{concept.impact}</span></span>}
  </span>;
}

export function wordHelpContext(phrase: string, text: string) {
  return `What do you mean by “${phrase}” in this context?\n\nText: ${text}\n\n`;
}

function tooltipSummary(explanation: string) {
  const opening = explanation.trim().split(/\n\s*\n/)[0]!.replace(/\s+/g, " ");
  if (opening.length <= 420) return opening;
  const excerpt = opening.slice(0, 419);
  return `${excerpt.slice(0, excerpt.lastIndexOf(" ") > 300 ? excerpt.lastIndexOf(" ") : excerpt.length)}…`;
}

export function AnnotatedText({ text, concepts = [], onExplain, onCancel, busy = false, jobs = [], revision }: { text: string; concepts?: Concept[]; onExplain?: (phrase: string, context: string) => Promise<void>; onCancel?: (jobID: string) => Promise<void>; busy?: boolean; jobs?: Job[]; revision?: number }) {
  const [selected, setSelected] = useState<number | null>(null);
  const [requesting, setRequesting] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const tooltipID = useId();
  const wrapper = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (selected === null) return;
    const dismiss = (event: PointerEvent) => { if (!wrapper.current?.contains(event.target as Node)) setSelected(null); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setSelected(null); };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", dismiss); document.removeEventListener("keydown", escape); };
  }, [selected]);
  function words(value: string, offset: number): ReactNode {
    if (!onExplain) return value;
    let position = offset;
    return value.split(/([\p{L}\p{N}]+(?:[’'\-][\p{L}\p{N}]+)*)/u).map((part, index) => {
      const start = position; position += part.length;
      if (index % 2 === 0) return part;
      const job = jobs.filter((job) => job.helpRequest?.action === "define"
        ? job.helpRequest.word?.phrase === part && job.helpRequest.word.text === text
        : job.helpRequest?.action === "follow-up" && job.helpRequest.message?.startsWith(wordHelpContext(part, text))).at(-1);
      const loading = requesting === start || !!job && ["pending", "running"].includes(job.status);
      const response = job?.status === "completed" ? job.helpResponse : undefined;
      return <span className="explain-word" key={start}>
        <button type="button" className="word-trigger" aria-label={`Explain word ${part}`} aria-expanded={selected === start} aria-describedby={selected === start && (loading || response) ? tooltipID : undefined} onClick={() => { setSelected(selected === start ? null : start); setError(""); }}>{part}</button>
        {selected === start && <span className="word-help" aria-live="polite">
          <button type="button" className="word-help-close" aria-label="Close word explanation" title="Close" onClick={(event) => { event.currentTarget.closest(".explain-word")?.querySelector<HTMLButtonElement>(".word-trigger")?.focus(); setSelected(null); setError(""); }}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg></button>
          {loading ? <span id={tooltipID} role="tooltip" className="help-loading"><span className="help-spinner" aria-hidden="true" /> Explaining “{part}”…</span>
            : response ? <><span id={tooltipID} role="tooltip" className="word-help-summary"><b>“{part}” in this context</b><span>{tooltipSummary(response.explanation)}</span>{response.assumptions.length > 0 && <small>Assumptions to check — see the full explanation below.</small>}{job && job.expectedRevision !== revision && <small>Based on an earlier version of your project</small>}</span><small>Full explanation saved in the help panel below.</small></>
            : <>{job && <span role="status">{statusLabel(job.status)}. You can ask again; details are in the help panel below.</span>}<button type="button" className="word-help-action" disabled={busy} aria-label={`What do you mean by “${part}”?`} title={busy ? "Another question-help request is running. Wait for it to finish, or stop the clarification." : "What do you mean by this?"} onClick={() => { setRequesting(start); setError(""); void onExplain(part, text).catch((error: unknown) => setError(error instanceof Error ? error.message : "Could not request help. Try again.")).finally(() => setRequesting(null)); }}><span className="word-help-icon" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M9 8a3 3 0 0 1 6 0c0 2-3 2-3 5" /><path d="M12 17h.01" /></svg></span><span>What do you mean by this?</span></button></>}
          {error && <span role="alert">{issueSummary(error, "The explanation couldn’t be requested. You can keep drafting your answer.")}</span>}
          {loading && job && ["pending", "running"].includes(job.status) && onCancel && <button type="button" className="word-help-cancel" disabled={cancelling} onClick={() => { setCancelling(true); setError(""); void onCancel(job.id).catch((error: unknown) => setError(error instanceof Error ? error.message : "Could not cancel explanation. Try again.")).finally(() => setCancelling(false)); }}>{cancelling ? "Cancelling…" : "Canceled"}</button>}
        </span>}
      </span>;
    });
  }
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const concept of [...concepts].sort((a, b) => text.indexOf(a.phrase) - text.indexOf(b.phrase))) {
    const start = text.indexOf(concept.phrase);
    // Defensive fallback for older/external data: never corrupt the original text.
    if (start < cursor || start < 0) continue;
    parts.push(words(text.slice(cursor, start), cursor), <ConceptTip key={`${start}:${concept.phrase}`} concept={concept} />);
    cursor = start + concept.phrase.length;
  }
  parts.push(words(text.slice(cursor), cursor));
  return <ActionScope reason="A question-help request is running. Wait for it to finish, or stop the clarification."><span ref={wrapper} onKeyDown={(event) => { if (event.key === "Escape") { setSelected(null); event.stopPropagation(); } }}>{parts}</span></ActionScope>;
}

const actions = [
  ["rephrase", "Rephrase simply"], ["why", "Explain why it matters"],
  ["example", "Show an example"], ["decide", "Help me decide"],
] as const;
const actionLabel = (action: QuestionHelpRequest["action"]) => action === "draft-example" ? "AI example" : action === "define" ? "Word explanation" : actions.find(([key]) => key === action)?.[1] ?? "Your follow-up";

export type HelpControls = {
  interview?: ReturnType<typeof interviewIndex>;
  jobs: Job[]; revision: number; busy: boolean;
  preparingConflictID?: string;
  automaticError?: { submissionID: string; message: string };
  request: (request: QuestionHelpRequest, preparation?: "automatic-once-v1") => Promise<void>;
  cancel: (jobID: string) => Promise<void>;
};

export function QuestionHelp({ questionID, help, reveal = 0, requesting = false, draftExample, useExample }: {
  questionID: string; help: HelpControls; reveal?: number; requesting?: boolean; draftExample?: boolean; useExample?: (text: string) => void;
}) {
  const panel = useRef<HTMLDetailsElement>(null);
  useEffect(() => { if (reveal && panel.current) panel.current.open = true; }, [reveal]);
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const jobs = help.jobs.filter((j) => j.helpRequest?.questionID === questionID);
  const savedExample = jobs.find(j => j.helpRequest?.action === "draft-example" && j.status === "completed"
    && j.expectedRevision === help.revision && j.helpResponse);
  const active = jobs.find((j) => ["pending", "running"].includes(j.status));
  const disabled = sending || requesting || help.busy;
  useActivity(sending || requesting, "Requesting question help…");
  async function request(action: QuestionHelpRequest["action"]) {
    if (panel.current) panel.current.open = true;
    const submitted = message;
    setSending(true); setError("");
    try {
      await help.request({ questionID, action, ...(action === "follow-up" ? { message: submitted } : {}) });
      if (action === "follow-up") setMessage((current) => current === submitted ? "" : current);
    } catch (error) { setError(error instanceof Error ? error.message : "Could not request help. Try again."); }
    finally { setSending(false); }
  }
  return <ActionScope reason="A question-help request is already running. Wait for it to finish, or stop the clarification.">
    {draftExample && <div className="help-actions">
      {savedExample ? <button type="button" className="secondary" onClick={() => {
        if (panel.current) panel.current.open = true;
        document.getElementById(`example-${savedExample.id}`)?.scrollIntoView({ block: "nearest" });
      }}>Show saved example</button> : <>
        <button type="button" className="secondary" disabled={disabled || !!active} onClick={() => void request("draft-example")}>Draft an example</button>
        <small>Uses AI for the saved question and selected links only. Unsaved edits stay private.</small>
      </>}
    </div>}
    <details className="question-help" ref={panel}>
    <summary>Help me with this question</summary>
    <p>Get a simpler explanation or work through the tradeoffs. Your answer stays yours.</p>
    <div className="help-actions">{actions.map(([action, label]) => <button type="button" className="secondary" key={action} disabled={disabled} onClick={() => void request(action)}>{label}</button>)}</div>
    <small>Asking for help uses some of your AI plan’s usage. Explanations of underlined terms open instantly without an AI request.</small>
    {(sending || requesting) && !active && <p role="status" className="help-loading"><span className="help-spinner" aria-hidden="true" /> Asking for clarification…</p>}
    <div className="help-history" aria-live="polite">
      {jobs.map((job) => <section className="help-exchange" id={`example-${job.id}`} key={job.id} aria-label={actionLabel(job.helpRequest!.action)}>
        <strong>{actionLabel(job.helpRequest!.action)}</strong><small>{job.expectedRevision !== help.revision ? "Based on an earlier version of your project" : "Based on your project when you asked"}</small>
        {job.helpRequest?.action === "draft-example" && <small>Illustration only. Wider project constraints haven’t been checked.</small>}
        {job.helpRequest?.message && <blockquote className="source-excerpt">{job.helpRequest.message}</blockquote>}
        {job.helpRequest?.word && <blockquote className="source-excerpt">{wordHelpContext(job.helpRequest.word.phrase, job.helpRequest.word.text).trim()}</blockquote>}
        {job.helpResponse ? <><p className="source-excerpt">{job.helpResponse.explanation}</p>{job.helpResponse.assumptions.length > 0 && <><b>Assumptions to check</b><ul>{job.helpResponse.assumptions.map((item, index) => <li key={index}>{item}</li>)}</ul></>}{job.helpResponse.followUp && <p><b>Something to consider:</b> {job.helpResponse.followUp}</p>}<small>AI guidance · No answer selected or requirement confirmed.</small></>
          : ["pending", "running"].includes(job.status) ? <ActivityFeedback label="Preparing clarification…" /> : <><p role="status">{statusLabel(job.status)}. You can ask for help again; your draft answer is unchanged.</p>{job.diagnostic && <DiagnosticNotice detail={job.diagnostic} summary="The explanation couldn’t finish." />}</>}
        {draftExample && job.helpRequest?.action === "draft-example" && job.status === "completed" && job.helpResponse && job.expectedRevision === help.revision &&
          (useExample ? <button type="button" className="secondary" onClick={() => useExample(job.helpResponse!.explanation)}>Use as editable draft</button>
            : <small>To use this example, start with an empty My answer field. Your draft is unchanged.</small>)}
      </section>)}
    </div>
    {active && <button type="button" className="quiet" onClick={() => void help.cancel(active.id).catch((error: Error) => setError(error.message))}>Stop clarification</button>}
    {help.busy && !active && <p role="status">Another question-help request is running. You can keep drafting your answer.</p>}
    {error && <DiagnosticNotice detail={error} summary="The app couldn’t finish this help request." next="Your draft answer is unchanged. You can ask for help again." alert />}
    <form onSubmit={(event) => { event.preventDefault(); if (!disabled && message.trim()) void request("follow-up"); }}>
      <label>Ask a follow-up<textarea rows={2} maxLength={4000} value={message} onChange={(event) => setMessage(event.target.value)} placeholder="What is unclear, or what would help you decide?" required /></label>
      <button className="secondary" title={!disabled && !message.trim() ? "Write your follow-up question first." : undefined} disabled={disabled || !message.trim()}>Ask for clarification</button>
    </form>
  </details></ActionScope>;
}
