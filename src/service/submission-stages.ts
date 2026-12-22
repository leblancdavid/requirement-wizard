import { StaleRevisionError, questionUpdateTargetsErrorMessage, type Job, type Project, type Submission } from "../core/model.js";
import type { ContextTask } from "../core/working-set.js";
import { ContextBudgetError } from "../core/context.js";
import { acceptSubmissionStage, planSubmissionStages, recoverSubmissionPermissions, recoverSubmissionCheckScope, recoverSubmissionLegacyStyle, replaySubmissionStages, submissionDraftRepair, submissionMaterials, submissionStageContext, submissionStep, submissionTotalSteps, submissionRequestLimit, submissionReconciliation, submissionPublicationDraft } from "../core/submission-stages.js";
import type { ProjectStore } from "../storage/store.js";
import type { DiscoveryAdapter } from "./discovery.js";
import type { DiscoveryMeasurement } from "./discovery-metrics.js";
import { prepareSubmissionPublicationSupport, submissionPublicationEvidence, validateSubmissionPublicationSupport, submissionStageResponseSchema } from "../core/submission-stages.js";
import { consumeVerification, packSubmissionVerification, reserveVerification, retainVerification, SubmissionLookupError } from "../core/submission-stages.js";
import { submissionCitationRepair, submissionScopedRepair } from "../core/submission-stages.js";
import { replanUnansweredSubmission } from "../core/submission-stages.js";
import { submissionOriginalSupportGap } from "../core/submission-stages.js";
import { currentSavedResponseResolution, resolutionKey } from "../core/submission-resolution.js";
import { compactSubmissionLookupInventory } from "../core/submission-stages.js";
import type { SubmissionPlanningDiagnostic } from "../core/submission-planning-diagnostics.js";
import { continueUnseenRequirements } from "../core/submission-stages.js";

export async function runSubmissionStages(store: ProjectStore, adapter: DiscoveryAdapter, project: Project, job: Job, item: Submission, task: ContextTask,
  options: { signal: AbortSignal; continuous?: boolean; research: boolean; overflow?: ContextBudgetError; limits?: { requests: number; durationMs: number };
    onProgress?: (message: string) => void; measurement?: DiscoveryMeasurement }) {
  if (options.research) throw new Error("Large saved-response follow-up requires research disabled. No permission was silently changed and no request was made.");
  const local = <T>(phase: Parameters<DiscoveryMeasurement["submissionLocal"]>[0], run: () => T): T => options.measurement ? options.measurement.submissionLocal(phase, run) : run();
  const recordPlan = (value: SubmissionPlanningDiagnostic) => { if (options.measurement) options.measurement.value.submissionPlanning = value; };
  const freshPlan = (material: Parameters<typeof planSubmissionStages>[0]) => planSubmissionStages(material, {
    proposalFirst: true, answerFirst: true, linkedQuestionSupport: true, onPlanning: recordPlan });
  const previous = local("history", () => store.latestSubmissionWorkJob(project.id, item.id, job.id));
  // Browsing another feature does not redefine an unfinished saved submission.
  // Reconstruct its original scope, then revalidate all current mandatory evidence.
  let m = local("preparation", () => submissionMaterials(project, item, previous?.submissionWork?.task ?? task, previous ? undefined : options.overflow,
    previous?.submissionWork?.supportPolicy));
  if (!previous && submissionOriginalSupportGap(m).length)
    m = local("preparation", () => submissionMaterials(project, item, task, undefined, "target-originals-v1"));
  let w = local("preparation", () => previous?.submissionWork ? structuredClone(previous.submissionWork) : freshPlan(m));
  if (previous?.submissionWork && options.measurement) options.measurement.value.submissionPlanning = {
    policy: "retained-explicit-layout", origin: "retained", proposalPolicy: w.proposalRead?.policy ?? null,
    proposal: w.proposalRead ? "retained-selected" : "retained-all-read",
    proposalRecords: w.proposalRead?.recordIDs.length ?? null, proposalCharacters: null, budget: 96000, draftReserve: 18000,
    readSteps: w.proposalRead ? 1 : w.batches.length, checkSteps: w.verification?.batches.length ?? w.batches.length, contextProbes: 0 };
  const resolution = currentSavedResponseResolution(project, item);
  if (previous && resolution?.blockedJobID === previous.id && resolution.blockedWorkKey === resolutionKey(previous.submissionWork)) {
    const original = local("preparation", () => submissionMaterials(store.get(project.id, previous.expectedRevision), item, previous.submissionWork!.task, undefined, previous.submissionWork!.supportPolicy));
    local("replay", () => replaySubmissionStages(original, previous.submissionWork!));
    m = local("preparation", () => submissionMaterials(project, item, { ...previous.submissionWork!.task,
      recordIDs: [...new Set([...previous.submissionWork!.task.recordIDs, resolution.sourceID, ...resolution.requirementIDs])] }, undefined, "target-originals-v1"));
    w = { ...local("preparation", () => freshPlan(m)), humanResolution: { format: 1,
      resolutionID: resolution.id, sourceJobID: previous.id, sourceID: resolution.sourceID, taskPolicy: "decision-target-support-v1" } };
    options.onProgress?.("Your explicit conflict decision is saved. Checking a new draft against that decision; original answers, rejected drafts, completed calls and spent attempts remain in their original jobs. No partial change is approved.");
  }
  if (previous && !w.receipts.length && !w.supportPolicy && submissionOriginalSupportGap(m).length) {
    const original = local("preparation", () => submissionMaterials(store.get(project.id, previous.expectedRevision), item, w.task));
    m = local("preparation", () => submissionMaterials(project, item, w.task, undefined, "target-originals-v1"));
    w = local("preparation", () => replanUnansweredSubmission(m, original, w, recordPlan));
    options.onProgress?.("Loaded the target’s exact original supporting records, including historical reviews previously omitted from the lookup inventory. Earlier attempts remain charged; no historical record became current decision authority.");
  }
  if (previous && w.materialKey !== m.materialKey && !w.receipts.length) {
    const original = local("preparation", () => submissionMaterials(store.get(project.id, previous.expectedRevision), item, w.task, undefined, w.supportPolicy));
    w = local("preparation", () => replanUnansweredSubmission(m, original, w, recordPlan));
    options.onProgress?.("Mandatory evidence changed before any response was accepted. Updated the unpaid stage layout; every spent attempt and explicit allowance grant is retained. No completed call was repeated or additional requests granted.");
  }
  if (!previous && w.proposalRead) options.onProgress?.(w.proposalRead.policy === "saved-answer-first-v1"
    ? "Preparing one draft from your exact saved answer and target support. Missing originals remain requestable, and every mandatory record must check the frozen draft. No scope, approval or partial publication is inferred."
    : w.proposalRead.policy === "scoped-review-target-v1"
    ? "Preparing one targeted update from your saved change request, reviewed requirement and its complete original support. Every mandatory evidence batch will check the frozen proposal. No broader permission or approval is inferred."
    : "Preparing one scoped update from your saved answer, linked requirements and their original support. Every mandatory evidence batch will check the frozen proposal; omitted reads are not credited. Existing approvals and unrelated requirements remain protected.");
  if (previous?.submissionWork) {
    const history = local("history", () => store.submissionRecoveryJobs(project.id, item.id));
    const reconciliation = local("replay", () => submissionReconciliation(project, item.id, w, history));
    if (reconciliation) {
      m = local("preparation", () => submissionMaterials(project, item, { ...w.task, recordIDs: [...new Set([...w.task.recordIDs, reconciliation.questionID, reconciliation.answerSourceID])] }));
      w = local("preparation", () => ({ ...planSubmissionStages(m, { onPlanning: recordPlan }), reconciliation }));
      options.onProgress?.("Your explicit reconciliation answer changed the evidence. Reviewing a new draft against that answer; the rejected draft, earlier completed steps and spent attempts remain in the original job. No unchanged work or allowance was reset.");
    }
  }
  const priorRecovery = w.permissionRecovery;
  if (previous && w.verification && w.materialKey !== m.materialKey && previous.expectedRevision < project.revision) {
    const original = submissionMaterials(store.get(project.id, previous.expectedRevision), item, w.task, undefined, w.supportPolicy);
    const retained = local("replay", () => continueUnseenRequirements(original, m, w));
    if (retained) {
      w = retained;
      options.onProgress?.("Only unchecked requirement wording changed. Retained the identical draft and completed checks; all edited rules remain scheduled.");
    }
  }
  let { draft, blocked } = local("replay", () => recoverSubmissionPermissions(m, w, job));
  const priorCheckRecovery = w.checkScopeRecovery;
  if (blocked) ({ draft, blocked } = local("replay", () => recoverSubmissionCheckScope(m, w)));
  if (!priorCheckRecovery && w.checkScopeRecovery) options.onProgress?.("Rechecking one legacy batch-local eligibility rejection under corrected verification instructions. Frozen wording, rejected receipts and spent attempts stay unchanged; the new check may still reject unsupported content. No approval or extra allowance was granted.");
  const priorStyleRecovery = w.legacyStyleRecovery;
  if (blocked) ({ draft, blocked } = local("replay", () => recoverSubmissionLegacyStyle(m, w)));
  if (!priorStyleRecovery && w.legacyStyleRecovery) options.onProgress?.("Rechecking an older frozen draft without retroactively applying new prose-style guidance. Original wording, evidence and spent attempts are unchanged; factual conflicts and unauthorized changes still reject. No new draft pass or request allowance was granted.");
  if (blocked && !w.draftRepair) {
    const history = local("history", () => store.submissionRecoveryJobs(project.id, item.id));
    const repair = local("replay", () => submissionDraftRepair(m, w, history));
    if (repair) {
      w.draftRepair = repair; w.attempts = 0;
      ({ draft, blocked } = local("replay", () => replaySubmissionStages(m, w)));
      options.onProgress?.("Clarification found no new question. Correcting the rejected draft against exact saved input; earlier reads and rejected checks stay saved. The revised draft must pass every evidence check before any changes publish. No human decision or approval is inferred.");
    }
  }
  if (!priorRecovery && w.permissionRecovery) options.onProgress?.("Recovered an older staged revision-permission blocker. Original input, completed steps and spent attempts remain saved; continuing the unfinished read with exact supporting evidence.");
  if (previous && !w.draftRepair) {
    const repair = local("validation", () => submissionCitationRepair(m, w, previous) ?? submissionScopedRepair(m, w, previous));
    if (repair) {
      w.draftRepair = repair;
      ({ draft, blocked } = local("replay", () => replaySubmissionStages(m, w)));
      options.onProgress?.(repair.policy === "invalid-scoped-output-v1"
        ? "Correcting an AI draft that exceeded this saved answer's scope. Your answer and paid reads stay saved; no new human decision is needed for that protocol error. One bounded correction must pass every original evidence check, without widening the write boundary."
        : "Correcting invalid requirement citations in the retained checked draft. Original reads, checks and paid attempts remain saved. One bounded correction must pass every original evidence check; nothing publishes automatically.");
    }
  }
  if (w.draftRepair?.policy === "saved-decision-correction-v1" && w.receipts.length === w.draftRepair.fromReceipt)
    options.onProgress?.("Your explicit correction permission is saved. Reviewing the exact saved decision history without asking you to restate settled intent. Original paid replies and attempts remain recorded; the changed draft must pass every original evidence check. This single correction cannot renew and may still block for a genuine unresolved choice.");
  local("validation", () => store.assertSubmissionDraftRepair(project, item, w));
  local("validation", () => store.assertSubmissionResolution(project, item, w));
  const limits = options.limits ?? { requests: 32, durationMs: 900000 }, deadline = Date.now() + limits.durationMs;
  let calls = 0;
  let lookupCorrection: SubmissionLookupError["issues"] | undefined;
  let admits: ((context: ReturnType<typeof submissionStageContext>) => boolean) | undefined;
  let parallel = !!adapter.parallelVerification && project.model.providerID === "openai" && !project.model.connectionID;
  const annotate = (context: ReturnType<typeof submissionStageContext>) => {
    context.manifest.reviewSourceIDs = item.input.type === "review" ? [item.appliedSourceID!] : [];
    context.manifest.scopedAnswerSourceIDs = item.answerScope ? [item.appliedSourceID!] : [];
    context.manifest.reviewChangeSourceIDs = item.input.type === "review" && item.input.action !== "changes-requested" && item.input.note.trim() ? [item.appliedSourceID!] : [];
    return context;
  };
  const bookkeeping = <T>(phase: Parameters<DiscoveryMeasurement["bookkeeping"]>[0], run: () => T): T => options.measurement ? options.measurement.bookkeeping(phase, run) : run();
  const progress = (message: string) => bookkeeping("progress", () => options.onProgress?.(message));
  const current = () => bookkeeping("revisionChecks", () => { options.signal.throwIfAborted(); if (store.projectRevision(project.id) !== project.revision) throw new StaleRevisionError(); });
  for (;;) {
    current();
    if (!blocked && !w.draftRepair && w.verification?.ahead?.step === submissionStep(w)) {
      const pending = w.verification.ahead;
      blocked = consumeVerification(m, w, draft);
      if (!pending.response || "submissionEvidence" in pending.response) parallel = false;
      if (pending.response) progress("Applied the retained independent check in order. No additional request was needed.");
    }
    if (!blocked && local("preparation", () => packSubmissionVerification(m, w, draft, true, admits)))
      progress(`The draft is frozen. Repacked all exact mandatory verification evidence into ${w.verification!.batches.length} checks instead of ${w.batches.length}; paid reads and spent attempts are unchanged. Every surviving action still requires every check.`);
    const done = submissionStep(w) === submissionTotalSteps(w);
    const supportContext = done ? local("context", () => prepareSubmissionPublicationSupport(m, w, draft)) : undefined;
    if (supportContext) {
      const support = w.publicationSupport!;
      if (support.receipt) local("validation", () => validateSubmissionPublicationSupport(m, w, draft));
      else {
        local("checkpoint", () => store.checkpointSubmission(job.id, w, supportContext.manifest));
        if (!options.continuous && (calls >= limits.requests || Date.now() >= deadline))
          return store.pauseSubmission(job.id, "Your saved review needs one additional supporting-evidence check. Original completed work is retained; continue explicitly.");
        if (support.attempts >= 4) throw new Error("Supporting-evidence check exhausted its four-request allowance. Original paid work and spent attempts remain saved; unchanged retry cannot renew this allowance.");
        support.attempts++; calls++;
        local("checkpoint", () => store.checkpointSubmission(job.id, w, supportContext.manifest));
        progress("Checking missing supporting evidence before applying your saved review. Earlier completed reviews are retained, not repeated.");
        const signal = AbortSignal.any([options.signal, AbortSignal.timeout(options.continuous ? 300000 : Math.max(1, Math.min(300000, deadline - Date.now())))]);
        let abort: () => void = () => {};
        try {
          const interrupted = new Promise<never>((_resolve, reject) => { abort = () => reject(signal.reason); signal.addEventListener("abort", abort, { once: true }); });
          const request = () => adapter.analyze(project, { context: supportContext, signal, research: false,
            onSession: id => { if (!signal.aborted) store.attachSession(job.id, id); },
            onTelemetry: value => { if (!signal.aborted) store.attachTelemetry(job.id, value); },
            onResearch: evidence => { if (evidence.length) throw new Error("Supporting-evidence check forbids research."); }, onProgress: options.onProgress ?? (() => {}) });
          if (calls === 1) options.measurement?.planned(supportContext);
          const raw = await Promise.race([options.measurement ? options.measurement.request(request, supportContext, signal) : request(), interrupted]);
          signal.throwIfAborted(); current();
          const response = submissionStageResponseSchema.parse(raw);
          if (!("submissionCheck" in response)) throw new Error("Supporting-evidence review must check the unchanged saved draft; it cannot rewrite it.");
          support.receipt = { contextKey: support.contextKey, attempt: support.attempts, atRevision: project.revision, jobID: job.id,
            model: { providerID: job.model.providerID, modelID: job.model.modelID }, verdict: response.submissionCheck };
          local("checkpoint", () => store.checkpointSubmission(job.id, w, supportContext.manifest));
          local("validation", () => validateSubmissionPublicationSupport(m, w, draft));
        } finally { signal.removeEventListener("abort", abort); }
      }
    }
    const context = local("context", () => {
      try { return done ? submissionStageContext(m, { ...w, receipts: w.receipts.slice(0, -1) }, draft) : submissionStageContext(m, w, draft, !!options.measurement); }
      catch (error) {
        if (done || !(error instanceof ContextBudgetError) || !compactSubmissionLookupInventory(m, w, draft)) throw error;
        progress("Removed a duplicate navigation-ID list already supplied by the exact response schema. Every original, supplemental comparison and the complete draft remain together; earlier paid receipts, attempts and checks are unchanged.");
        return submissionStageContext(m, w, draft, !!options.measurement);
      }
    });
    if (lookupCorrection) context.submissionLookupCorrection = lookupCorrection;
    if (previous?.diagnostic === questionUpdateTargetsErrorMessage && context.manifest.submissionStage?.phase === "read")
      context.submissionQuestionTargetCorrection = true;
    annotate(context);
    if (done) {
      context.manifest.includedIDs = submissionPublicationEvidence(m, w, draft); context.manifest.omittedIDs = [];
      context.manifest.selectionReason = "Publication authorized by replay of all exact saved-response batches and any required additional supporting-evidence check; original input is not reapplied.";
    }
    local("checkpoint", () => store.checkpointSubmission(job.id, w, context.manifest));
    if (done) {
      const publication = local("validation", () => submissionPublicationDraft(m, w, draft));
      if (JSON.stringify(publication) !== JSON.stringify(draft)) options.onProgress?.("Separated redundant historical confirmation citations from current-answer authorization. Checked wording and original receipts are unchanged; historical evidence remains on the target. No model requests repeated.");
      return local("publication", () => store.finishJob(job.id, publication));
    }
    if (blocked) throw new Error(`Saved-response follow-up blocked: ${blocked} Original input and completed steps remain saved.`);
    if (w.receipts.length + Number(!!w.verification?.ahead?.response && !w.draftRepair) >= 512) throw new Error("Saved-response review reached its 512-receipt safety bound. Original replies and spent attempts remain saved; no further request was dispatched.");
    if (!options.continuous && (calls >= limits.requests || Date.now() >= deadline)) return store.pauseSubmission(job.id,
      `Saved-response follow-up paused: ${submissionStep(w)} / ${submissionTotalSteps(w)} steps saved. Continue processing explicitly; completed requests will not repeat.`);
    if (w.attempts >= submissionRequestLimit(w)) throw new Error(w.draftRepair
      ? "Corrective saved-response review exhausted its finite request allowance. Earlier work remains saved; unchanged retry cannot grant another corrective pass."
      : submissionRequestLimit(w) === 4
      ? "Saved-response step exhausted its four-request allowance. Earlier completed work and spent attempts remain saved. Use Allow 4 more requests in Processing & queue to explicitly extend only this unfinished step."
       : submissionRequestLimit(w) === 8 ? "Saved-response step exhausted its extended eight-request allowance. Earlier completed work and spent attempts remain saved; no further requests were granted."
       : w.supportRecovery ? "Saved-response original-support recovery exhausted its finite allowance. Original attempts and recovery consent remain saved; no further requests were granted."
       : "Saved-response transport recovery exhausted its twelve-request limit. Original attempts and recovery consent remain saved; no further requests were granted.");
    if (!calls) options.measurement?.planned(context);
    const last = w.receipts.at(-1);
    // Start serially. Widen only after a clean verdict on this exact plan.
    const second = parallel && w.verification && !w.verification.ahead && !w.draftRepair && !w.attempts
      && last?.jobID === job.id && "submissionCheck" in last.response && last.response.submissionCheck.valid
      && submissionStep(w) + 1 < submissionTotalSteps(w) && w.receipts.length <= 510
      && (options.continuous || calls + 2 <= limits.requests)
      ? annotate(reserveVerification(m, w, draft, job)) : undefined;
    w.attempts++; calls += second ? 2 : 1;
    local("checkpoint", () => store.checkpointSubmission(job.id, w, context.manifest));
    progress(`Following up on saved input · ${submissionStep(w)} / ${submissionTotalSteps(w)} exact read/check steps saved · ${context.manifest.characters.toLocaleString("en-US")} / ${context.manifest.budget.toLocaleString("en-US")} characters. No partial changes published.`);
    const timeout = AbortSignal.timeout(options.continuous ? 300000 : Math.max(1, Math.min(300000, deadline - Date.now())));
    const signal = AbortSignal.any([options.signal, timeout]);
    let abort: () => void = () => {};
    try {
      const interrupted = new Promise<never>((_resolve, reject) => { abort = () => reject(signal.reason); signal.addEventListener("abort", abort, { once: true }); });
      admits = undefined;
      const execute = async (packet: typeof context) => {
        const request = () => adapter.analyze(project, { context: packet, signal, research: false,
          ...(packet.manifest.submissionStage?.phase === "read" && w.batches.length > 1 ? {
            onVerificationCapacity: fits => { admits = candidate => fits(annotate(candidate)); },
          } : {}),
          onSession: (id) => { if (!signal.aborted) store.attachSession(job.id, id); },
          onTelemetry: (value) => { if (!signal.aborted) store.attachTelemetry(job.id, value); },
          onResearch: (evidence) => { if (evidence.length) throw new Error("Staged saved-input follow-up forbids research."); }, onProgress: options.onProgress ?? (() => {}) });
        const raw = await Promise.race([options.measurement ? options.measurement.request(request, packet, signal) : request(), interrupted]);
        signal.throwIfAborted();
        if (packet === second) {
          local("validation", () => retainVerification(m, w, draft, packet, raw));
        } else {
          const next = local("validation", () => acceptSubmissionStage(m, w, draft, raw, job)); draft = next.draft; blocked = next.blocked;
          if ("submissionEvidence" in next.response) parallel = false;
          lookupCorrection = undefined;
        }
        local("checkpoint", () => store.checkpointSubmission(job.id, w, context.manifest));
      };
      if (second) {
        progress("Checking two independent evidence batches against the same frozen draft.");
        const [first, other] = await Promise.allSettled([execute(context), execute(second)]);
        if (other.status === "rejected") {
          // Never let a later lookup error trigger correction of the preceding step.
          if (first.status === "fulfilled" && !blocked && submissionStep(w) === w.verification!.ahead!.step) {
            consumeVerification(m, w, draft);
            local("checkpoint", () => store.checkpointSubmission(job.id, w, context.manifest));
          }
          throw first.status === "rejected" ? first.reason : new Error(`Independent check stopped: ${other.reason instanceof Error ? other.reason.message : "no valid reply"}`, { cause: other.reason });
        }
        if (first.status === "rejected") throw first.reason;
      } else await execute(context);
    } catch (error) {
      if (timeout.aborted && !options.signal.aborted) return store.pauseSubmission(job.id, "Saved-response follow-up timed out. Continue explicitly; completed steps and the spent request are retained.");
      if (error instanceof SubmissionLookupError && !lookupCorrection && w.attempts < submissionRequestLimit(w)) {
        current(); lookupCorrection = error.issues;
        progress(`${error.message} Correcting this lookup once within the existing request allowance; no extra requests were granted.`);
        continue;
      }
      throw error;
    } finally { signal.removeEventListener("abort", abort); }
  }
}
