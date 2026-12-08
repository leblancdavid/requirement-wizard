import React, { useState } from "react";
import type { Submission } from "../core/model.js";
import type { SavedResponseConflict } from "../core/submission-resolution.js";
import { conflictGuideDecision } from "../core/conflict-guide-schema.js";
import type { HelpControls } from "./question-help.js";
import { DiagnosticNotice } from "./diagnostic-notice.js";

export function GuidedConflict({ item, conflict, help, disabled, selectedText, choose }: {
  item: Submission; conflict: SavedResponseConflict; help?: HelpControls; disabled: boolean;
  selectedText?: string; choose: (text: string) => void;
}) {
  const [sending, setSending] = useState(false), [error, setError] = useState("");
  const [compare, setCompare] = useState(false);
  const jobs = help?.jobs.filter(j => j.helpRequest?.conflictGuide?.jobID === conflict.jobID
    && j.helpRequest.conflictGuide.conflictKey === conflict.key && j.expectedRevision === help.revision) ?? [];
  const completed = jobs.filter(j => j.status === "completed" && j.helpResponse?.conflictGuide).at(-1);
  const active = help?.jobs.find(j => j.helpRequest?.conflictGuide && j.helpRequest.questionID === item.id
    && ["pending", "running"].includes(j.status));
  const latest = jobs.at(-1);
  const guide = completed?.helpResponse?.conflictGuide;
  const previous = item.resolutions?.at(-1);
  const settled = previous ? previous.choice.kind === "custom" ? previous.choice.text : previous.text : conflict.input.text;
  const selected = guide?.options.findIndex(option => {
    try { return conflictGuideDecision(settled, option) === selectedText; } catch { return false; }
  }) ?? -1;
  return <section aria-label="Guided decision">
    <h3>Already decided</h3>
    <p className="source-excerpt">{settled}</p>
    <p>This stays saved. You only need to clarify the remaining behavior—not rewrite requirements.</p>
    {guide ? <>
      <h3>What still needs deciding?</h3><p><strong>{guide.question}</strong></p>
      <p>{completed?.helpResponse?.explanation}</p>
      <p>AI suggestions, not approved rules. Nothing is selected automatically.</p>
      {guide.recommendation && <section aria-label="Suggested approach">
        <strong>Suggested: {guide.options[guide.recommendation.optionIndex]!.label}</strong>
        <p>{guide.recommendation.reason}</p>
        {!!guide.recommendation.assumptions.length && <><p>Assumptions to check:</p><ul>{guide.recommendation.assumptions.map((a, i) => <li key={i}>{a}</li>)}</ul></>}
      </section>}
      <fieldset disabled={disabled || !!active}><legend>Choose what should happen</legend>
        {guide.options.map((option, index) => <div className="shared-answer-choice" key={index}>
          <label><input type="radio" name={`guided-decision-${item.id}`} checked={selected === index} onChange={() => {
            try { choose(conflictGuideDecision(settled, option)); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "Use advanced editing for this decision."); }
          }} />{option.label}{guide.recommendation?.optionIndex === index ? " · Suggested" : ""}</label>
          <p>{option.tradeoff}</p>
          {compare && <p><strong>Example—not a project fact:</strong> {option.example}</p>}
        </div>)}
      </fieldset>
      <button type="button" className="secondary" onClick={() => setCompare(value => !value)}>{compare ? "Hide examples" : "Help me decide"}</button>
      {selected >= 0 && <section aria-label="Decision preview">
        <h3>Before you confirm</h3>
        <p>Proposed effect on {conflict.requirements.length} affected rule(s). The full review still has to verify it.</p>
        <h4>What will change</h4><ul>{guide.options[selected]!.changes.map((s, i) => <li key={i}>{s}</li>)}</ul>
        <h4>What stays unchanged</h4><p className="source-excerpt">{settled}</p>
        <ul>{guide.options[selected]!.unchanged.map((s, i) => <li key={i}>{s}</li>)}</ul>
        <h4>Your additional decision</h4><p className="source-excerpt">{guide.options[selected]!.decision}</p>
      </section>}
      <details><summary>Guidance limits &amp; assumptions</summary><p>{guide.limitations}</p>
        {completed?.helpResponse?.assumptions.map((a, i) => <p key={i}>{a}</p>)}</details>
    </> : <>
      <h3>What still needs deciding?</h3>
      <p>Decision choices are prepared automatically when this decision is ready, using one AI request. They do not change your project, select an answer, or start a full review.</p>
      {active || sending || help?.preparingConflictID === item.id ? <p role="status">Preparing decision choices… Your saved decision is unchanged.</p>
        : help && <button type="button" className="primary" disabled={disabled || help.busy} onClick={() => {
          setSending(true); setError("");
          void help.request({ questionID: item.id, action: "decide", conflictGuide: { format: 1, jobID: conflict.jobID, conflictKey: conflict.key } })
            .catch(() => setError("Could not confirm the guidance request. Refresh to check saved help before trying again."))
            .finally(() => setSending(false));
        }}>{latest ? "Retry decision choices · uses AI" : "Show decision choices · uses AI"}</button>}
      {latest && !active && latest.status !== "completed" && <DiagnosticNotice detail={latest.diagnostic}
        summary="Guidance did not finish. Your decision is unchanged; retry only explicitly, or use advanced editing." />}
    </>}
    {active && help && <button type="button" className="secondary" disabled={sending} onClick={() => {
      setSending(true); void help.cancel(active.id).catch(() => setError("Could not confirm Stop. Refresh to inspect the saved request.")).finally(() => setSending(false));
    }}>Stop preparing choices</button>}
    {error && <p role="alert">{error}</p>}
    {!guide && !active && help?.automaticError?.submissionID === item.id && <p role="alert">{help.automaticError.message}</p>}
  </section>;
}
