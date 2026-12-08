import React, { useState } from "react";
import type { WorkflowView } from "../service/workflow.js";
import type { MaintenanceView } from "../core/maintenance.js";
import { WorkflowControls, type WorkflowConfigure } from "./workflow-controls.js";
import { MaintenanceSettings, type MaintenanceAction } from "./maintenance-controls.js";
import type { ProcessingPolicy, ProcessingPolicyChange } from "../core/processing-policy.js";

/** Explicit project consent over existing workers. Rendering/selection never
 * changes preferences, arms work or grants an allowance. */
export function ProcessingPreferences({ policy, configurePolicy, workflow, maintenance, auto, setAuto, disabled, pending, configureWorkflow, configureMaintenance, openQueue }: {
  policy?: ProcessingPolicy; configurePolicy?: (change: ProcessingPolicyChange) => Promise<boolean>;
  workflow?: WorkflowView; maintenance?: MaintenanceView; auto: boolean; setAuto: (value: boolean) => void;
  disabled: boolean; pending: boolean; configureWorkflow: WorkflowConfigure;
  configureMaintenance: (action: MaintenanceAction) => void; openQueue: () => void;
}) {
  const [draft, setDraft] = useState<ProcessingPolicyChange | null>(null);
  const manual = policy?.mode === "manual";
  const guided = policy?.mode === "guided";
  return <section aria-label="Processing permissions"><h3>Processing permissions</h3>
    {policy && configurePolicy && workflow && maintenance && <fieldset className="processing-modes"><legend>Processing mode for this project on this computer</legend>
      {([ ["legacy", "Keep existing permissions"], ["manual", "Manual processing"], ["guided", "Guided processing"] ] as const).map(([mode, label]) => <label key={mode}><input type="radio" name="processing-mode" checked={(draft?.mode ?? policy.mode) === mode} disabled={disabled || pending} onChange={() => setDraft({ mode, version: policy.version, workflowVersion: workflow.version, maintenanceVersion: maintenance.version })} /> {label}</label>)}
      <p>Manual processing holds per-response automatic follow-up, definition updates and future workflow wake-ups for this project only. Saving the last outstanding browser answer still starts its finite answer batch; unresolved or deferred questions and stopped/failed work remain held. Existing preferences, permissions, completed checks and spent allowance are retained.</p>
      <p>Guided processing normally uses one specification workflow within the allowance you authorize with Continue specification. Saving the last outstanding browser answer also authorizes its finite answer-only batch, without renewing that allowance. Separate automatic definition maintenance and unrelated rounds remain held.</p>
      <p>Changing modes starts no AI requests. Stop active work first. Returning to existing permissions keeps queue, workflow and definition pauses in place; resume each task explicitly. Other projects and research, scans, planning, coding and delivery permissions are unchanged.</p>
      <button type="button" className="secondary" disabled={disabled || pending || !draft || draft.mode === policy.mode} onClick={() => { if (draft) void configurePolicy(draft).then((saved) => { if (saved) setDraft(null); }); }}>Save processing mode</button>
      {draft && (draft.version !== policy.version || draft.workflowVersion !== workflow.version || draft.maintenanceVersion !== maintenance.version) && <p role="status">Processing permissions changed elsewhere. Choose the intended mode again before saving.</p>}
    </fieldset>}
    {guided ? <>
      <p role="status">Guided processing is selected for this project. Continue specification explicitly to start or resume a bounded allowance. Saving this mode starts no AI requests.</p>
      <p>New responses are eligible for coordinated follow-up, even when this browser's separate saved-input preference is off. New continuous runs collect answers without AI work while waiting for decisions; choose Submit saved responses when ready. Older grants retain their original behavior until explicit continuation. After Stop, a limit or restarting, continue explicitly.</p>
      {workflow && <WorkflowControls showTechnical workflow={workflow} disabled={disabled} pending={pending} configure={configureWorkflow} settings guided />}
      <details><summary>Retained separate-task preferences (held by Guided processing)</summary>
        <p>Browser-wide automatic saved-input processing: {auto ? "on" : "off"}. This preference has not changed and still applies to other projects using existing permissions.</p>
        <p>Separate automatic definition updates: {maintenance?.enabled ? "enabled" : "off"}. Its original opt-in, queued tasks and attempts are retained but held. Automatic definition follow-up uses only the coordinated workflow allowance.</p>
        <p>Switching modes leaves work paused and does not renew allowance. Explicit scoped tasks remain separate; planning and coding are never started by this choice.</p>
      </details>
      <button type="button" className="secondary" onClick={openQueue}>Open Processing &amp; queue</button>
    </> : manual ? <>
      <p role="status">Manual processing is on for this project. Responses wait until you start a task or save the last outstanding browser answer, which starts its finite answer batch automatically. Plain approvals still use local safety checks and need no AI call.</p>
      <p>Use Process saved responses only or Continue specification explicitly. In this mode they include only responses already saved when you start; a coordinated run stops when it reaches a decision or pause and needs explicit continuation afterward. Its existing request/time limits still apply.</p>
      <details><summary>Retained permissions (held by manual mode)</summary>
        <p>Browser-wide automatic saved-input processing: {auto ? "on" : "off"}. This browser preference has not changed.</p>
        <p>Coordinated specification work: {workflow?.enabled ? "enabled" : "off"}. Automatic definition updates: {maintenance?.enabled ? "enabled" : "off"}. Original opt-ins and spent allowances are retained; automatic work is held.</p>
      </details>
      <button type="button" className="secondary" onClick={openQueue}>Open Processing &amp; queue</button>
    </> : <>
    <p>Choose coordinated specification work, or use separate settings for saved responses and changed-area reviews. These permissions are not interchangeable. Opening Settings grants no permission and does not pause work already authorized.</p>
    {workflow && <WorkflowControls showTechnical workflow={workflow} disabled={disabled} pending={pending} configure={configureWorkflow} settings />}
    {workflow?.enabled ? <>
      <p>Coordinated specification work is enabled. Newly saved input is eligible for follow-up only within an authorized workflow allowance. Pausing, reaching the limit or restarting does not grant more calls. Earlier saved-only input still needs explicit continuation.</p>
      <details><summary>Retained separate-task preferences (inactive)</summary>
        <p>Automatic saved-input processing: {auto ? "on" : "off"}. This preference is stored in this browser and applies across projects using this browser.</p>
        <p>Automatic definition updates for this project: {maintenance ? maintenance.enabled ? "on" : "off" : "not loaded"}. Definition maintenance is suspended while coordinated work is enabled.</p>
        <p>These preferences have not been changed. Choosing Use separate task settings makes them applicable again; it does not mean all automatic processing is turned off. Existing pause and restart requirements still apply.</p>
      </details>
    </> : <>
      <section aria-label="Saved-input processing permission"><h4>Saved responses</h4>
        <label><input type="checkbox" checked={auto} onChange={(event) => setAuto(event.target.checked)} /> Automatically process saved inputs</label>
        <p>When off, new answers, notes and reviews stay saved until you explicitly process them. When on, each newly saved response is eligible for its own focused follow-up using your AI allowance. This preference is stored in this browser and applies across projects using this browser.</p>
        <p>Changing this preference does not rewrite the permission already saved on earlier responses or grant a coordinated workflow allowance. It does not authorize unrelated gap discovery; research still follows its separate setting.</p>
      </section>
      {maintenance && <MaintenanceSettings maintenance={maintenance} disabled={disabled} pending={pending} configure={configureMaintenance} openQueue={openQueue} />}
    </>}
    </>}
    <p>Discover missing decisions, Improve requirements and Refresh definition coverage are explicit tasks with their own scopes and usage limits. Implementation planning, coding, delivery, research and folder scans retain separate controls and permissions.</p>
  </section>;
}

/** Routine use never requires choosing an engine or scheduling mode. Existing
 * permissions remain available in Logs and are not changed by this presentation. */
export function ProcessingSettings(props: React.ComponentProps<typeof ProcessingPreferences>) {
  return <section aria-label="Project assistance"><h3>Project assistance</h3>
    <p>Answer questions in Design. Review requirements and resolve conflicting choices in Specification. Continue when you are ready for the app to review your saved answers.</p>
    <p>Uses your selected AI plan. Coding, reading project files and web research require their own authorization. Your existing automatic-work permissions are unchanged.</p>
  </section>;
}
