import React, { useEffect, useRef, useState } from "react";
import type { Submission } from "../core/model.js";
import type { SavedResponseChoice, SavedResponseConflict, SavedResponseResolution } from "../core/submission-resolution.js";
import { PagedList } from "./pagination.js";
import { DiagnosticNotice } from "./diagnostic-notice.js";
import { GuidedConflict } from "./guided-conflict.js";
import type { HelpControls } from "./question-help.js";

export type SavedResponseDecisionOutcome = { saved: true; continued: boolean; reused: boolean; resolution: SavedResponseResolution };
export function SavedResponseConflictCard({ item, conflict, disabled, working, save, resume, help }: {
  item: Submission; conflict?: SavedResponseConflict; disabled: boolean; working: boolean;
  save: (input: { requestID: string; jobID: string; conflictKey: string; choice: SavedResponseChoice; requirementIDs: string[] }) => Promise<SavedResponseDecisionOutcome>;
  resume: () => void;
  help?: HelpControls;
}) {
  const [choice, setChoice] = useState(""), [text, setText] = useState("");
  const [saving, setSaving] = useState(false), [error, setError] = useState("");
  const [localSaved, setLocalSaved] = useState<SavedResponseResolution>();
  const [relatedIDs, setRelatedIDs] = useState<string[]>([]);
  const [relatedSearch, setRelatedSearch] = useState("");
  const [editRules, setEditRules] = useState(false);
  const [guided, setGuided] = useState(false);
  const [ruleDrafts, setRuleDrafts] = useState<Record<string, { text: string; acceptance: string }>>({});
  const requests = useRef(new Map<string, string>());
  useEffect(() => { setChoice(""); setRelatedIDs([]); setError(""); setEditRules(false); setRuleDrafts({}); setGuided(false); }, [conflict?.key]);
  const saved = !conflict ? item.resolutions?.at(-1) ?? localSaved : localSaved?.blockedJobID === conflict.jobID ? localSaved : undefined;
  const previous = item.resolutions?.at(-1);
  const previousText = previous?.choice.kind === "custom" ? previous.choice.text : undefined;
  const needsMoreRules = !!conflict && !!previous && conflict.requirements.some(r => !previous.requirementIDs.includes(r.id));
  if (!conflict && !saved) return null;
  const rules = [...conflict?.requirements ?? [], ...(conflict?.relatedRequirements ?? []).filter(r => relatedIDs.includes(r.id))];
  const drafts = rules.map(r => ({ id: r.id, ...(ruleDrafts[r.id] ?? { text: r.text, acceptance: r.acceptance.join("\n") }) }));
  const explicitText = editRules ? `${text.trim() ? `Decision:\n${text.trim()}\n\n` : ""}Requested resulting requirements (preserve unrelated decisions; verify these exact edits):\n`
    + drafts.map(r => `Requirement ${r.id}:\n${r.text.trim()}\nAcceptance scenarios:\n${r.acceptance.split("\n").filter(a => a.trim()).map(a => `- ${a.trim()}`).join("\n")}`).join("\n\n") : text;
  const validEdits = !editRules || drafts.every(r => r.text.trim() && r.acceptance.trim());
  const decision: SavedResponseChoice | undefined = choice === "custom" ? explicitText.trim() && explicitText.length <= 12000 && validEdits ? { kind: "custom", text: explicitText } : undefined
    : choice.startsWith("requirement:") ? { kind: "requirement", recordID: choice.slice(12) }
    : choice.startsWith("source:") ? { kind: "source", recordID: choice.slice(7) } : undefined;
  return <section className="save-notice shared-answer-clarification" id={`saved-conflict-${item.id}`} tabIndex={-1} aria-label="Resolve saved-response conflict">
    <h2>{saved ? "Your decision is saved" : "One decision to finish this review"}</h2>
    {saved ? <>
      <p role="status">{working ? "Reviewing your answer against your decision…" : item.status === "completed" ? "The saved decision’s follow-up is complete." : "Your decision is saved. Its follow-up has not finished."}</p>
      <p>Only the conflicting outcome for this review is superseded. Original answers, requirement wording and paid work remain in history; requirement changes still require verification.</p>
      {!working && item.status === "needs-attention" && <DiagnosticNotice detail={item.diagnostic} />}
      {!working && item.status !== "completed" && <button className="primary" disabled={disabled || saving} onClick={resume}>Continue review</button>}
      <details><summary>Saved decision</summary><p className="source-excerpt">{saved.text}</p></details>
    </> : conflict && <form onSubmit={event => {
      event.preventDefault(); if (!decision || disabled || saving) return;
      const requirementIDs = [...conflict.requirements.map(r => r.id), ...relatedIDs];
      const bodyKey = JSON.stringify([conflict.key, decision, requirementIDs]);
      let requestID = requests.current.get(bodyKey);
      if (!requestID) { requestID = crypto.randomUUID(); requests.current.set(bodyKey, requestID); }
      setSaving(true); setError("");
      void save({ requestID, jobID: conflict.jobID, conflictKey: conflict.key, choice: decision, requirementIDs }).then(result => {
        setLocalSaved(result.resolution);
        if (!result.continued) setError("Your decision was saved, but review did not start. Continue review without entering it again.");
      }).catch(() => setError("Could not confirm the save. Your draft is retained; refresh to check whether your decision was saved before trying again."))
        .finally(() => setSaving(false));
    }}>
      <GuidedConflict key={conflict.key} item={item} conflict={conflict} help={help} disabled={disabled || saving}
        selectedText={guided ? text : undefined} choose={value => { setText(value); setChoice("custom"); setGuided(true); setEditRules(false); setRelatedIDs([]); }} />
      <details onToggle={event => { if (event.currentTarget.open) setGuided(false); }}>
        <summary>Original records &amp; advanced editing</summary>
      <p>Your answer is saved. You do not need to submit it again or edit old records.</p>
       {previous && !needsMoreRules && previousText && <section aria-label="Previous saved decision">
         <p>Your earlier decision remains saved. All {conflict.requirements.length} listed rules stay in this decision; a later check cannot silently reduce its scope.</p>
         <p className="source-excerpt">{previousText}</p>
         <button type="button" className="secondary" disabled={disabled || saving} onClick={() => { setText(previousText); setChoice("custom"); }}>Use my saved decision for these rules</button>
       </section>}
       {needsMoreRules && <section aria-label="Saved decision needs additional scope"><h3>Your earlier decision is saved, but another rule still conflicts</h3>
        <p>It applied to {previous!.requirementIDs.length} requirement(s). This review also names another conflicting rule. Saving a new decision here will apply it to all {conflict.requirements.length} listed requirements; the earlier decision is not broadened automatically.</p>
        {previousText && <><p className="source-excerpt">{previousText}</p><button type="button" className="secondary" disabled={disabled || saving}
          onClick={() => { setText(previousText); setChoice("custom"); }}>Use my saved decision for these rules</button></>}
      </section>}
      {conflict.clarificationOnly
        ? <p>Read why review stopped, then explain the intended rule below. The reviewer did not identify an exact earlier answer, so no earlier input has been selected for you to override. If this is a technical failure rather than a rule conflict, changing your answer will not fix it.</p>
        : <p>The AI flagged a possible conflict. Compare the original records below and choose which rule applies here, or explain how they should work together. Nothing is selected for you.</p>}
      <section aria-label="Why review stopped"><h3>Why review stopped</h3><p className="source-excerpt">{conflict.reason}</p></section>
      <section aria-label="Current saved answer"><h3>Your current answer</h3><strong>{conflict.input.question}</strong><p className="source-excerpt">{conflict.input.text}</p></section>
      {conflict.clarificationOnly && <section aria-label="Requirement under review"><h3>Requirement under review</h3>
        {conflict.requirements.map(r => <div key={r.id}><p className="source-excerpt">{r.text}</p>
          <details><summary>Acceptance scenarios</summary><ul>{r.acceptance.map((a, i) => <li key={i}>{a}</li>)}</ul></details></div>)}
      </section>}
      <fieldset disabled={disabled || saving}><legend>{conflict.clarificationOnly ? "What should happen, and when?" : "Which rule should this review follow?"}</legend>
        {!conflict.clarificationOnly && conflict.requirements.map((r, index) => <div className="shared-answer-choice" key={r.id}>
          <label><input type="radio" name={`saved-decision-${item.id}`} disabled={!!relatedIDs.length || editRules} checked={choice === `requirement:${r.id}`} onChange={() => setChoice(`requirement:${r.id}`)} />Use {conflict.requirements.length === 1 ? "the existing requirement" : `requirement ${index + 1}`} where the rules conflict</label>
          <p className="source-excerpt">{r.text}</p><details><summary>Acceptance scenarios</summary><ul>{r.acceptance.map((a, i) => <li key={i}>{a}</li>)}</ul></details>
        </div>)}
        {conflict.sources.map((s, index) => <div className="shared-answer-choice" key={s.id}>
          <label><input type="radio" name={`saved-decision-${item.id}`} disabled={!!relatedIDs.length || editRules} checked={choice === `source:${s.id}`} onChange={() => setChoice(`source:${s.id}`)} />Use {conflict.sources.length === 1 ? "the earlier answer" : `earlier input ${index + 1}`} where the rules conflict</label>
          <p><strong>{s.question}</strong></p><p className="source-excerpt">{s.text}</p>
        </div>)}
        {!conflict.clarificationOnly && <label><input type="radio" name={`saved-decision-${item.id}`} checked={choice === "custom"} onChange={() => setChoice("custom")} />Use a different rule or explain an exception</label>}
        <p>State the outcome, whether it happens automatically or needs conditions, and any exceptions. Explain whether the extra conditions mentioned above should apply or should be removed.</p>
         <label>Your decision<textarea rows={4} value={text} maxLength={12000} onChange={event => { setText(event.target.value); setChoice("custom"); }} placeholder="Explain which outcome applies, and when…" /></label>
         <button type="button" className="secondary" onClick={() => { setEditRules(value => !value); setChoice("custom"); }}>
           {editRules ? "Use decision text only" : "Edit resulting rules"}
         </button>
         {editRules && <section aria-label="Resulting rule edits"><h3>Edit each affected rule</h3>
           <p>These start with the original wording, not an AI suggestion. Change only what your decision settles. Saving records your requested wording as a new decision; verification is still required before any requirement changes publish.</p>
           {drafts.map((r, index) => <div key={r.id}>
             <p>Requirement {index + 1} · {r.id}</p>
             <label>Resulting rule {index + 1}<textarea rows={4} value={r.text} maxLength={12000}
               onChange={event => setRuleDrafts(values => ({ ...values, [r.id]: { text: event.target.value, acceptance: r.acceptance } }))} /></label>
             <label>Acceptance scenarios for rule {index + 1}<textarea rows={4} value={r.acceptance} maxLength={12000}
               onChange={event => setRuleDrafts(values => ({ ...values, [r.id]: { text: r.text, acceptance: event.target.value } }))} /></label>
           </div>)}
           <p>One acceptance scenario per line. Keep the complete decision under 12,000 characters ({explicitText.length.toLocaleString()} used).</p>
         </section>}
        {!!conflict.unavailableRelatedRequirements && <p>{conflict.unavailableRelatedRequirements} other requirement(s) changed since this check and cannot be selected from its old evidence. Review their current wording separately in Specification.</p>}
        {!!conflict.relatedRequirements?.length && <details><summary>Also update another affected rule{relatedIDs.length ? ` · ${relatedIDs.length} selected` : ""}</summary>
          <section aria-label="Other requirements to reconcile"><h3>Does your decision also change another rule?</h3>
            <p>If the blocker names another rule that should change, select it here and explain how the rules should work together in Your decision. Nothing else is selected automatically (up to eight requirements total).</p>
            <label>Find an affected requirement<input value={relatedSearch} onChange={event => setRelatedSearch(event.target.value)} /></label>
            <PagedList items={conflict.relatedRequirements.filter(r => r.text.toLowerCase().includes(relatedSearch.toLowerCase()))} itemID={r => r.id} label="Other requirements">{r => <div className="shared-answer-choice">
              <label><input type="checkbox" checked={relatedIDs.includes(r.id)}
                disabled={!relatedIDs.includes(r.id) && conflict.requirements.length + relatedIDs.length >= 8}
                onChange={event => { setRelatedIDs(ids => event.target.checked ? [...ids, r.id] : ids.filter(id => id !== r.id)); setChoice("custom"); }} />
                Also reconcile: {r.text}</label>
              <details><summary>Acceptance scenarios</summary><ul>{r.acceptance.map((a, i) => <li key={i}>{a}</li>)}</ul></details>
            </div>}</PagedList>
          </section>
        </details>}
      </fieldset>
      <p>{conflict.clarificationOnly ? "Your clarification is a new decision scoped to the original requirement and any other requirements you explicitly selected. No unidentified earlier answer is marked superseded." : "Your choice replaces only the conflicting outcome in the original records and any additional requirements you explicitly selected for this review."} It saves a new human decision and uses your selected AI connection to review this response. Original records remain saved; no coding or unrelated discovery starts.</p>
      <button className="primary" disabled={disabled || saving || !decision}>{saving ? "Saving decision…" : "Save decision & continue review"}</button>
      </details>
      {guided && <><p>Confirming saves this clarification and uses your AI connection for the existing verification. No coding starts.</p>
        <button className="primary" disabled={disabled || saving || !decision || help?.busy}>{saving ? "Saving decision…" : "Confirm & continue"}</button></>}
    </form>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
