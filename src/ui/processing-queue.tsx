import React, { useEffect, useState } from "react";
import type { MaintenanceView } from "../core/maintenance.js";
import { MaintenanceQueue, type MaintenanceAction } from "./maintenance-controls.js";
import { WorkflowControls, workflowLabels, type WorkflowConfigure } from "./workflow-controls.js";
import { ProjectStatus } from "./project-status.js";
import { answerIntegrationReasons } from "../core/answer-integration-diagnostics.js";
import type { WorkflowView } from "../service/workflow.js";
import type { WorkflowDecision } from "../core/workflow.js";
import { Modal } from "./modal.js";
import type { Job, Project, Submission } from "../core/model.js";
import { resolvedReviewAttempts } from "../core/review-attempts.js";
import { definitionActivityLabel, discoveryResumeJob, savedWorkflowLabel, type QueueActivity } from "./queue-activity.js";
import { ActivityBar, ActivityFeedback, Spinner } from "./activity.js";
import "./processing-queue.css";
import { ActionScope } from "./action-button.js";
import { LazyDetails } from "./lazy-details.js";
import type { RefinementProgress } from "../core/refinement.js";
import { refinementActivity, pausedRefinement } from "./refinement-progress.js";
import { GapContinuation } from "./gap-continuation.js";
import { attentionGroups } from "./attention.js";
import { PagedList } from "./pagination.js";
import { definitionSteps } from "../core/definition-continuation.js";
import { DiagnosticNotice } from "./diagnostic-notice.js";
import { statusLabel } from "./user-messages.js";
import { openLogs } from "./log-access.js";
import { processableSavedResponses, clarificationHasWaitingInput, currentReusedClarification, type ClarificationActionOutcome } from "./clarification-recovery.js";
import { DefinitionBaselineNotice } from "./definition-progress.js";

export function ProcessingQueue({ project, active, progress, refinementProgress, submissions, paused, lastJob, activities, stopActivity, scope, disabled, stopDisabled, resume, discover, stop, error, openIssue, jobs = [], processSavedResponses, extendSavedResponse, clarificationJob, reusedClarification, continueClarification, continueRefinement, continuationAvailable = false, continueExploration, maintenance, configureMaintenance, maintenanceSettings, openRequest, workflow, configureWorkflow, openWorkflowDecision, diagnostics = false, executionResume, executionSelected = false }: {
  project: Project;
  active: boolean; progress: string[]; submissions: Submission[]; paused: boolean; lastJob?: Job;
  refinementProgress?: RefinementProgress | null;
  activities: QueueActivity[]; stopActivity: (target: NonNullable<QueueActivity["stop"]>) => void;
  scope: string; disabled: boolean; stopDisabled: boolean; resume: () => void; stop: () => void; error: string;
  discover: () => void;
  openIssue?: (submissionID: string) => void; jobs?: Job[];
  clarificationJob?: Job; continueClarification?: () => void;
  reusedClarification?: ClarificationActionOutcome;
  processSavedResponses?: () => void;
  continueRefinement?: (jobID: string) => void;
  extendSavedResponse?: (submissionID: string, jobID: string) => void;
  continuationAvailable?: boolean; continueExploration?: () => void;
  maintenance?: MaintenanceView; configureMaintenance?: (action: MaintenanceAction) => void;
  maintenanceSettings?: () => void; openRequest?: number;
  workflow?: WorkflowView; configureWorkflow?: WorkflowConfigure; openWorkflowDecision?: (decision: WorkflowDecision) => void;
  diagnostics?: boolean;
  executionResume?: { label: string; onClick: () => void };
  executionSelected?: boolean;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => { if (openRequest) setOpen(true); }, [openRequest]);
  const processing = submissions.filter((item) => item.status === "processing");
  const waiting = submissions.filter((item) => item.status === "queued");
  const resolvedAttempts = resolvedReviewAttempts(project, submissions);
  const attention = submissions.filter((item) => item.status === "needs-attention" && !resolvedAttempts.has(item.id));
  const attentionCount = attentionGroups(project, submissions).length;
  const blocked = attention.filter((item) => item.contextBlock);
  const saved = submissions.filter((item) => item.status === "saved");
  const failed = lastJob && ["failed", "stale", "interrupted"].includes(lastJob.status);
  const jobDiagnostic = !active && failed ? lastJob.definitionBlock?.reason ?? lastJob.diagnostic : undefined;
  const savedPause = lastJob?.status === "interrupted" && !!(lastJob.readinessProgress || lastJob.submissionProgress || lastJob.refinementStageProgress) || !!lastJob?.retrievalWork?.stagedRun?.paused;
  const running = activities.filter((item) => item.active);
  const working = active || !!workflow?.active || running.length > 0;
  const executionWaiting = running.some((item) => item.title !== "Question help");
  const taskCount = Number(active) + running.length;
  const refinement = refinementProgress ? refinementActivity(refinementProgress) : undefined;
  const refinementJob = pausedRefinement(jobs);
  const completed = lastJob?.refinementStageProgress?.completed ?? (refinementProgress ? refinementProgress.completed : lastJob?.kind === "scan" ? lastJob.scanProgress?.completed : lastJob?.readinessProgress?.completed ?? lastJob?.submissionProgress?.completed ?? lastJob?.definitionWork?.receipts.length);
  const total = lastJob?.refinementStageProgress?.total ?? (refinementProgress ? refinementProgress.total : lastJob?.kind === "scan" ? lastJob.scanProgress?.total : lastJob?.readinessProgress?.total ?? lastJob?.submissionProgress?.total ?? (lastJob?.definitionWork ? definitionSteps(lastJob.definitionWork).length : undefined));
  const hasUnfinishedInput = submissions.some((s) => !s.archivedAt && !resolvedAttempts.has(s.id) && ["queued", "saved", "processing", "needs-attention"].includes(s.status));
  const reuse = !working && currentReusedClarification(project, lastJob, reusedClarification);
  const processable = processableSavedResponses(project, submissions);
   const clarificationTask = clarificationJob?.context?.readinessQuestions;
   const clarificationBlockedInput = clarificationHasWaitingInput(project, submissions, clarificationTask);
    const processingFirst = processable.some((s) => clarificationTask?.format !== 3 || s.id !== clarificationTask.submissionID) && !!processSavedResponses
      && !(workflow?.enabled && workflow.answerBatch);
  const exhausted = processable.map((item) => ({ item, job: jobs.find((job) => job.id === item.jobID) }))
    .find(({ job }) => job?.submissionAllowance?.canExtend);
  const originalSupportRecovery = exhausted?.job?.submissionAllowance?.recovery === "target-originals-v1";
  const decisionCorrection = exhausted?.job?.submissionAllowance?.recovery === "saved-decision-correction-v1";
  const resumeJob = discoveryResumeJob(lastJob);
  const actionablePause = (paused || !!resumeJob && ["failed", "cancelled", "interrupted", "stale"].includes(resumeJob.status)) && (hasUnfinishedInput || !!resumeJob && resumeJob.status !== "completed");
     const discoveryHeadline = active ? refinement?.headline ?? (processing.length ? "Reviewing saved responses…" : lastJob?.context?.refinementOnly ? "Refining requirements…" : lastJob?.context?.readinessQuestions ? "Preparing Design questions…" : lastJob?.kind === "definition-scope-review" ? "Reviewing selected dimensions" : lastJob?.kind === "definition-joint-review" ? "Checking findings together" : lastJob?.kind === "scan" ? "Reading project files" : lastJob?.context?.definitionAssessment ? "Checking definition" : "Discovering missing decisions…")
      : blocked.length ? "Some responses need attention" : actionablePause ? "Processing paused" : attention.length ? "Needs attention"
      : waiting.length ? "Ready to process" : saved.length ? "Saved · awaiting follow-up" : "Ready when you are";
    const headline = reuse && !hasUnfinishedInput ? "Clarification complete · saved result reused" : taskCount > 1 ? `${taskCount} tasks processing` : running[0]?.title ?? (workflow?.enabled ? `Project workflow · ${workflowLabels[workflow.phase]}` : discoveryHeadline);
    const liveStage = running[0]?.title ?? (active ? refinement?.label ?? (lastJob?.kind === "definition-scope-review" ? "Reviewing assigned dimensions against complete project evidence…" : lastJob?.kind === "definition-joint-review" ? "Checking all nine original findings together…" : definitionActivityLabel(project, lastJob) ?? (processing.length ? "Reviewing saved responses…" : "Reviewing your project information…")) : undefined);
       const clarificationResume = !!clarificationJob?.readinessProgress && !!continueClarification && !clarificationBlockedInput;
      const refinementResume = !!refinementJob && !!continueRefinement && !hasUnfinishedInput;
       const canResume = !active && !refinementResume && !clarificationResume && !processingFirst && (actionablePause || waiting.length > 0 || saved.length > 0)
     && (!continuationAvailable || waiting.length > 0 || saved.length > 0);
    const definitionResume = !hasUnfinishedInput && lastJob?.context?.definitionAssessment && ["interrupted", "cancelled", "failed", "stale"].includes(lastJob.status);
    const resumeLabel = hasUnfinishedInput ? "Process saved responses only" : definitionResume ? "Resume this assessment" : "Resume discovery only";
    const resumeScope = definitionResume && scope === "All project areas"
      ? `${project.epics.find((e) => e.id === lastJob!.context!.definitionAssessment!.epicID)?.title ?? "Saved area"} (saved definition assessment)` : scope;
      const canDiscover = !working && !hasUnfinishedInput && !canResume && !continuationAvailable && !clarificationResume && !refinementResume;

  function items(entries: Submission[]) {
    return entries.map((item) => <article className="queue-item" key={item.id}>
       <span className={`badge ${resolvedAttempts.has(item.id) ? "superseded" : item.status}`}>{resolvedAttempts.has(item.id) ? "Resolved · history only" : statusLabel(item.status)}</span>
      <strong>{item.input.type === "answer" ? item.input.questionText : item.input.type === "review" ? item.input.requirementText : "Idea, correction, or constraint"}</strong>
      <small>{new Date(item.submittedAt).toLocaleString()}</small>
      {openIssue && <button type="button" className="secondary" onClick={() => openIssue(item.id)}>View &amp; resolve</button>}
      {item.archivedAt && <p>Archived attempt · {new Date(item.archivedAt).toLocaleString()}. No decision or follow-up was applied.</p>}
       {resolvedAttempts.has(item.id) && <p>A later saved decision replaces this failed attempt. Its original note is kept in history, not applied. Nothing to resubmit.</p>}
      {item.diagnostic && <DiagnosticNotice detail={openIssue ? undefined : item.diagnostic} summary={resolvedAttempts.has(item.id) ? "This earlier problem has been resolved. Its details are kept in history." : "This saved response needs attention before its review can finish."} next={!resolvedAttempts.has(item.id) ? "Use View & resolve to check it; you don’t need to enter the response again." : undefined} />}
    </article>);
  }

  const workflowResumeLabel = workflow && savedWorkflowLabel(workflow);
  const headerCanResume = canResume && (processable.length > 0 || !hasUnfinishedInput && !!resumeJob
    && ["failed", "cancelled", "interrupted", "stale"].includes(resumeJob.status));
  const continueSaved = executionSelected ? executionResume : (exhausted && extendSavedResponse
    ? { label: "Review saved responses", onClick: () => extendSavedResponse(exhausted.item.id, exhausted.job!.id) }
    : clarificationResume ? { label: "Continue Design", onClick: continueClarification! }
    : refinementResume ? { label: "Continue refinement", onClick: () => continueRefinement!(refinementJob!.id) }
    : lastJob?.context?.refinementOnly && headerCanResume && !hasUnfinishedInput ? { label: "Continue refinement", onClick: resume }
    : workflowResumeLabel && configureWorkflow ? { label: workflowResumeLabel, onClick: () => configureWorkflow("play") }
    : processingFirst ? { label: "Process saved responses", onClick: processSavedResponses! }
    : headerCanResume ? { label: hasUnfinishedInput ? "Process saved responses" : definitionResume ? "Continue assessment" : lastJob?.kind === "scan" ? "Continue project scan" : "Continue Design", onClick: resume }
    : undefined);
  const pauseCurrent = () => {
    // Pause the owner of the actual work, not whichever tab is currently open.
    if (workflow?.active && configureWorkflow) configureWorkflow("pause");
    if (active && !workflow?.active) stop();
    for (const activity of running) if (activity.stop) stopActivity(activity.stop);
  };
  if (!diagnostics) return <ActionScope><ProjectStatus working={working}
    spinner={<Spinner />} progress={<ActivityBar label="Project work"
      completed={taskCount === 1 ? active ? completed : running[0]?.completed : undefined}
      total={taskCount === 1 ? active ? total : running[0]?.total : undefined} />}
    label={workflow?.active && workflow.paused ? "Stopping · Saving current progress…" : taskCount > 1 ? `${taskCount} tasks processing · ${liveStage ?? discoveryHeadline}` : running[0]?.title ?? (active ? discoveryHeadline : "Reviewing your specification…")}
    pending={stopDisabled || !!workflow?.active && workflow.paused} stop={pauseCurrent} /></ActionScope>;

  return <ActionScope>
    <div className="queue-header">
      {!working && continueSaved && <button className="primary queue-header-action" disabled={disabled} title={`${continueSaved.label}. Uses your AI plan.`} onClick={continueSaved.onClick}>{continueSaved.label}</button>}
      <button className="round-status queue-trigger" aria-label={`Processing & queue: ${headline} · ${waiting.length} waiting${attentionCount ? ` · ${attentionCount} need attention` : ""}`}
        aria-haspopup="dialog" aria-expanded={open} aria-controls="processing-queue" onClick={() => setOpen(true)}>
        {working ? <Spinner /> : <span className="connection-dot" aria-hidden="true" />}
        <span className="status-copy" role="status" aria-live="polite"><strong>{headline}</strong><small>{working ? `${liveStage || "Working…"} · ` : `${scope} · `}{waiting.length} waiting{attentionCount ? ` · ${attentionCount} need attention` : ""}</small></span>
        <span className="queue-chevron" aria-hidden="true">▾</span>
        {working && <ActivityBar label={lastJob?.refinementStageProgress ? "Exact refinement evidence steps" : refinement && !running.length ? refinement.label : "Background task progress"} completed={taskCount === 1 ? active ? completed : running[0]?.completed : undefined} total={taskCount === 1 ? active ? total : running[0]?.total : undefined} />}
      </button>
       {workflow && configureWorkflow && <>
         <button className="primary queue-header-action" disabled={disabled || working} title="Review saved answers and continue the specification. Uses your selected AI plan; product decisions still need your review." onClick={() => configureWorkflow("play")}>Play</button>
         <button className="secondary queue-header-action" disabled={stopDisabled || !workflow.active || workflow.paused} onClick={() => configureWorkflow("pause")}>Pause</button>
         <button className="secondary queue-header-action" disabled={stopDisabled || !active && !workflow.active && (!workflow.enabled || !!workflow.stopped)} onClick={() => active && !workflow.active ? stop() : configureWorkflow("stop")}>Stop</button>
       </>}
       {active && !configureWorkflow && <button className="secondary queue-header-action" disabled={stopDisabled} onClick={stop}>{lastJob?.kind === "definition-scope-review" ? "Stop scoped review" : lastJob?.kind === "definition-joint-review" ? "Stop joint check" : lastJob?.context?.definitionAssessment ? "Pause assessment" : "Stop discovery"}</button>}
       {!configureWorkflow && !working && clarificationResume && <button className="primary queue-header-action" disabled={disabled} onClick={continueClarification}>Continue clarification</button>}
       {!configureWorkflow && !working && refinementResume && !clarificationResume && <button className="primary queue-header-action" disabled={disabled} onClick={() => continueRefinement!(refinementJob!.id)}>Continue refinement</button>}
       {!configureWorkflow && !working && processingFirst && <button className="primary queue-header-action" disabled={disabled} onClick={exhausted && extendSavedResponse ? () => setOpen(true) : processSavedResponses}>{exhausted && extendSavedResponse ? "Review additional allowance" : "Process saved responses only"}</button>}
    </div>
    {open && <ActionScope><Modal id="processing-queue" className="queue-drawer" titleID="queue-title" title="Processing & queue" close={() => setOpen(false)} closeLabel="Close processing queue" headerClassName="queue-drawer-heading" bodyClassName="queue-panel"
      description={<p role="status">{taskCount} active {taskCount === 1 ? "task" : "tasks"} · Responses: {processing.length} processing · {waiting.length} waiting{attentionCount ? ` · ${attentionCount} need attention` : ""}{actionablePause && !active ? lastJob?.context?.definitionAssessment ? " · Definition processing paused" : " · Discovery paused" : ""}</p>}>
        {error && error !== jobDiagnostic && <DiagnosticNotice detail={error} alert />}
        {workflow && configureWorkflow && <WorkflowControls showTechnical workflow={workflow} disabled={disabled} pending={stopDisabled} configure={configureWorkflow}
          standaloneActive={active} stopStandalone={stop} openDecision={openWorkflowDecision && ((decision) => { setOpen(false); openWorkflowDecision(decision); })} />}
           <p>Work across your project appears here. Compatible new answers in the same feature can be integrated together; already-started or separately scoped responses keep their original paths.</p>
           {openIssue && jobs.filter(j => j.answerGroupClarification).map(job => {
             const item = attention.find(s => s.jobID === job.id);
             return item ? <section key={job.id} aria-label="Saved answers need clarification"><h3>Two saved answers need your clarification</h3><p>{job.answerGroupClarification!.reason}</p><p>Save which rule should apply, then press Play. Retrying unchanged answers cannot settle this choice.</p><button className="primary" disabled={disabled || working} onClick={() => { setOpen(false); openIssue(item.id); }}>Resolve conflicting answers</button></section> : null;
           })}
           {lastJob?.discoveryMetrics?.answerIntegration && <section aria-label="Response integration selection"><h3>How responses are being processed</h3>
             <p>{answerIntegrationReasons[lastJob.discoveryMetrics.answerIntegration.reason]}</p>
             <p>{lastJob.discoveryMetrics.answerIntegration.selectedResponses} responses available at selection · {lastJob.discoveryMetrics.answerIntegration.groupedAnswers} answers in this shared task. This explains scheduling, not approval or model quality.</p></section>}
           {lastJob?.discoveryMetrics?.epicSelection?.reason === "saved-task-incompatible" && <p>A saved check exists for this package, but its exact inputs or context no longer match this task. Its original result is retained; this is a new evidence check, not a retry of a failed request.</p>}
           {lastJob?.answerGroupProgress && <section aria-label="Shared answer integration"><h3>Integrating {lastJob.answerGroupProgress.answers} answers together</h3>
              <p>{lastJob.answerGroupProgress.completed} / {lastJob.answerGroupProgress.total} current evidence steps saved · {lastJob.answerGroupProgress.phase === "complete" ? "complete" : lastJob.answerGroupProgress.phase === "repair" ? "repairing the draft against verification feedback; saved reads are retained and every batch will be checked again" : lastJob.answerGroupProgress.phase === "read" ? "reading shared evidence" : "checking the combined draft"}. Each original answer stays saved; changes publish only after every check passes.</p>{lastJob.answerGroupProgress.evidencePage && <p>Evidence page {lastJob.answerGroupProgress.evidencePage.completed + 1} / {lastJob.answerGroupProgress.evidencePage.total} of this step. The saved lookup is retained; smaller pages keep the work within its input limit.</p>}</section>}
          {lastJob?.definitionWork?.baseline && <DefinitionBaselineNotice baseline={lastJob.definitionWork.baseline} />}
          {reuse && <section aria-label="Reused clarification result"><h3>Clarification complete · saved result reused</h3>
            <p>Area: {project.epics.find((area) => area.id === reuse.task.epicID)?.title ?? "Saved clarification area"}.</p>
            <p>No new AI request was made. {reuse.result?.questions.length ? "The saved Design questions are still available." : "No new product question was established."} This does not resolve the original definition finding or declare the project complete.</p>
            <p>{reuse.result?.summary}</p>
          </section>}
          {refinementJob?.refinementStageProgress && <section aria-label="Saved refinement progress"><h3>Refinement paused · progress saved</h3>
            <p>{(refinementJob.context?.refinementPair?.requirementIDs ?? [refinementJob.context?.refinementTarget?.requirementID]).map((id) => project.requirements.find((r) => r.id === id)?.statement).filter(Boolean).join(" · ")}</p>
            <p>{refinementJob.refinementStageProgress.completed} / {refinementJob.refinementStageProgress.total} exact read/check steps saved. No partial proposals were published.</p>
            <p>Continuing uses your AI allowance for {refinementJob.context?.refinementPair ? "this saved pair comparison" : "this requirement"} only. Completed steps and spent requests remain saved; no general discovery starts.</p>
            {continueRefinement && <button className="secondary" disabled={disabled || working || hasUnfinishedInput} onClick={() => { setOpen(false); continueRefinement(refinementJob.id); }}>Continue refinement</button>}
          </section>}
          {exhausted && extendSavedResponse && (decisionCorrection
            ? <section aria-label="Additional saved-response allowance"><h3>Correct the draft using your saved decisions</h3>
              <p>Your decisions remain saved. This allows one corrective draft pass (up to four AI requests), then checks the changed draft against every original evidence batch (up to four requests per check). Original reads, rejected replies and spent attempts stay saved. This correction cannot renew or invent a missing human choice; genuine conflicts may still block. No new research starts.</p>
              <button className="primary" disabled={disabled || working} onClick={() => { setOpen(false); extendSavedResponse(exhausted.item.id, exhausted.job!.id); }}>Correct draft using saved decisions · uses AI</button></section>
            : <section aria-label="Additional saved-response allowance"><h3>{originalSupportRecovery ? "Continue review with original supporting records" : exhausted.job?.submissionAllowance?.recovery ? "Recover review after the streaming defect" : "Continue the saved review"}</h3><p>{originalSupportRecovery ? `The app previously omitted original supporting records that its validator required. Review loads those exact records and includes one bounded correction of up to four additional requests (${exhausted.job!.submissionAllowance!.attempts + 4} total for this step). Earlier attempts remain saved; this correction cannot renew.` : exhausted.job?.submissionAllowance?.recovery ? "Earlier attempts were rejected by the app’s event-stream check. The transport fix does not refund them. Reviewing includes one recovery allowance of up to four additional AI requests for this unanswered step only (twelve total). All eight earlier attempts remain recorded; this recovery cannot renew." : "Your answer, loaded evidence and spent requests remain saved. Reviewing includes up to four additional AI requests for this unfinished step only (eight total)."} Completed steps will not repeat. Later steps retain their original four-request limits. No new research or gap discovery starts; this does not guarantee completion.</p><p>{exhausted.item.input.type === "answer" ? exhausted.item.input.questionText : exhausted.item.input.type === "review" ? exhausted.item.input.requirementText : "Saved project input"}</p><button className="primary" disabled={disabled || working} onClick={() => { setOpen(false); extendSavedResponse(exhausted.item.id, exhausted.job!.id); }}>Review saved response</button></section>)}
          {processingFirst && !exhausted && <section aria-label="Process retained responses"><h3>{processable.length} saved responses ready for follow-up</h3><p>Your answers are already retained. Process them before preparing more clarification questions. This action uses your AI allowance to review saved input only; it does not start gap discovery, prepare another batch of clarification questions, or perform new research.</p><button className="primary" disabled={disabled || working} onClick={() => { setOpen(false); processSavedResponses!(); }}>Process saved responses only</button></section>}
         {clarificationJob?.readinessProgress && <section aria-label="Saved clarification progress"><h3>Question preparation paused · progress saved</h3>
           <p>Area: {project.epics.find((area) => area.id === clarificationJob.context?.readinessQuestions?.epicID)?.title ?? "Saved clarification area"}.</p>
           <p>{clarificationJob.readinessProgress.completed} / {clarificationJob.readinessProgress.total} exact read/check steps saved. No partial questions were published.</p>
            <p>Continue clarification to resume this saved task, not general discovery. Completed requests will not repeat. Continuing unfinished steps uses your AI allowance and runs until finished, stopped, or blocked. Individual request timeouts and failed-attempt limits still apply.</p>
            {hasUnfinishedInput && <p>Process the retained responses first. This question-preparation ledger remains saved.</p>}
             {continueClarification && <button className="secondary" disabled={disabled || working || clarificationBlockedInput} onClick={() => { setOpen(false); continueClarification(); }}>Continue clarification</button>}
         </section>}
        {running.map((item) => <section key={item.id} aria-label={item.title}><h3>{item.title}</h3><span className="badge">{statusLabel(item.status)}</span><ActivityFeedback label={item.title} completed={item.completed} total={item.total} />{item.detail && <p>{item.detail}</p>}{item.stop && <button className="secondary" disabled={stopDisabled} onClick={() => stopActivity(item.stop!)}>Stop {item.title === "Question help" ? "question help" : "implementation"}</button>}</section>)}
          {active && <section aria-label="Current task"><h3>{refinement ? "Checking requirements for clearer wording and conflicting choices" : liveStage}</h3><ActivityFeedback label={liveStage ?? "Working…"} completed={completed} total={total} />{refinement && <><p>The selected requirements are reviewed continuously. Proposed changes still need your approval; unchanged wording needs no approval.</p>{lastJob?.status === "running" && lastJob.refinementStageProgress && <p>{lastJob.refinementStageProgress.phase === "read" ? "Reading evidence" : lastJob.refinementStageProgress.phase === "check" ? "Checking proposed wording" : "Saving result"} · {lastJob.refinementStageProgress.completed} / {lastJob.refinementStageProgress.total} evidence steps saved for this requirement.</p>}</>}{(!configureWorkflow || lastJob?.context?.definitionAssessment && !workflow?.active) && <button className="secondary" disabled={stopDisabled} onClick={stop}>{lastJob?.context?.definitionAssessment && !workflow?.active ? "Pause assessment" : "Stop"}</button>}{!processing.length && !refinement && <p>{lastJob?.context?.definitionAssessment ? "This checks how clearly the area is defined. It won’t add questions or change requirements." : "The app is reviewing saved project information. New responses wait for the next review."}</p>}</section>}
          {!workflow?.enabled && maintenance && configureMaintenance && maintenanceSettings && <MaintenanceQueue project={project} maintenance={maintenance} disabled={disabled} pending={stopDisabled} configure={configureMaintenance}
           settings={() => { setOpen(false); maintenanceSettings(); }} />}
          {(active || lastJob?.context?.definitionAssessment) && /^Definition (coverage|refresh)/.test(progress.at(-1) ?? "") && <section aria-label="Definition refresh progress"><h3>Definition refresh progress</h3>{progress.at(-1)!.split("\n").map((line, index) => <p key={index}>{line}</p>)}</section>}
          {jobDiagnostic && (reuse ? <details><summary>Earlier task needs attention · separate from clarification</summary><p>This diagnostic belongs to the earlier task, not the clarification result reused above. Its saved work and blockers are unchanged.</p><DiagnosticNotice detail={jobDiagnostic} alert={false} /></details>
            : <DiagnosticNotice detail={jobDiagnostic} summary={savedPause ? "Paused—progress saved." : "The last review couldn’t finish. Check what needs attention before continuing."} alert={!savedPause} />)}
          {!workflow?.enabled && paused && !active && <p role="status">{lastJob?.context?.definitionAssessment ? lastJob.status === "completed" ? "The latest definition assessment was saved. No automatic task is running." : "Definition processing is paused. Saved evidence and completed checks are retained; use More actions to resume only this assessment, or Continue specification to coordinate outstanding work." : actionablePause ? "Discovery is paused. Saved submissions are retained." : "No automatic task is running. Saved work is retained."}</p>}
        {executionWaiting && !paused && waiting.length > 0 && <p role="status">Responses are saved and waiting for assessment or implementation to finish. Automatic follow-up resumes afterward for responses submitted with automatic processing enabled.</p>}
         {blocked.length > 0 && <p role="status">{blocked.length} saved {blocked.length === 1 ? "response previously exceeded" : "responses previously exceeded"} the single-request context limit. Answers and approvals are still saved. Process saved responses only can now use exact evidence batches for concrete answers and reviews without re-entering them. Unsupported or indivisible input may still need attention; no evidence is silently trimmed.</p>}
         {!workflow?.enabled && <LazyDetails summary="More actions">{() => <>
           <p>Run just one task instead of letting Continue specification guide the next steps. Each task has its own AI request limit and uses your AI plan’s usage.</p>
           <p><strong>Processing scope:</strong> {resumeScope}.{resumeScope !== "All project areas" ? " Other areas remain pending." : ""} Change the feature filter in the workspace to choose a different scope.</p>
           {canResume && <button className="secondary" disabled={disabled} onClick={resume}>{resumeLabel}</button>}
           {canDiscover && <button className="secondary" disabled={disabled} onClick={discover} title="Up to 32 requests per staged package within the 15-minute action. Stop saves progress.">Discover missing decisions</button>}
           {!active && lastJob && continueExploration && <GapContinuation key={lastJob.id} job={lastJob} available={continuationAvailable} disabled={disabled} continueExploration={continueExploration} />}
         </>}</LazyDetails>}
        {!working && !hasUnfinishedInput && <p>No unfinished responses. Completed work is recorded in Activity.</p>}
        <button type="button" className="quiet" onClick={() => { setOpen(false); openLogs(); }}>View logs</button>
        {openIssue && attentionCount > 0 && <section aria-label="Responses needing attention"><h3>Saved responses needing attention · {attentionCount}</h3><p>Open the affected item to review its current state. Earlier failed attempts remain in history.</p><PagedList items={attentionGroups(project, submissions).filter((group) => !workflow?.enabled || !workflow.decisions.some((decision) => decision.kind === "input" && group.attempts.some((attempt) => attempt.id === decision.id)))} itemID={(group) => group.id} label="Blocked responses">{({ latest }) => <button type="button" className="secondary" onClick={() => { setOpen(false); openIssue(latest.id); }}>{latest.input.type === "review" ? latest.input.requirementText : latest.input.type === "answer" ? latest.input.questionText : "Review saved project information"}</button>}</PagedList></section>}
        {([[processing, "Currently processing"], [waiting, "Waiting next · submission order"], [openIssue ? [] : attention, "Needs attention"], [saved, "Saved · awaiting follow-up"]] as const).map(([entries, label]) => entries.length > 0 && <section key={label} aria-label={label}><h3>{label}</h3>{items(entries)}</section>)}
    </Modal></ActionScope>}
  </ActionScope>;
}
