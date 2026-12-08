import Database from "better-sqlite3";
import { ProgressComparisons } from "./progress.js";
import { PublicationObjects } from "./publication-objects.js";
import { portableArtifactLimit, portableProjectLimit, stageJSON, discardStaged, type StagedArtifact } from "./staged-json.js";
import { stageContinuation, discardContinuation, transferPublicationContinuation, createContinuationStage, type StagedContinuation } from "./continuation-parts.js";
import { publicationFailureClassifier } from "./publication-failure.js";
import { cleanWorkspaceTemps } from "./workspace-temporary.js";
import { explorationProgress, explorationFingerprinter, type ExplorationRecord } from "../core/exploration.js";
import { fork, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { getHeapStatistics } from "node:v8";
import { createPortableSnapshotReader, snapshotCacheProfile } from "./portable-snapshots.js";
import { readRefinementEvidence } from "./refinement-evidence.js";
import { definitionChangeReceipt, definitionChangeBaseline, prepareDefinitionChangeReview, validateDefinitionChangeResponse, makeDefinitionChangeReceipt } from "../core/definition-change-review.js";
import { canonicalJSON } from "../core/assessment-identity.js";
import { changeGuardKey } from "../core/definition-change-guard.js";
import { prepareDefinitionChangeGroup, definitionChangeGroupWorkSchema, definitionChangeGroupMarkerSchema,
  validateDefinitionChangeGroupResponse, makeDefinitionChangeGroupReceipt, type DefinitionChangeGroupTask } from "../core/definition-change-group.js";
import { definitionChangeWorkSchema, definitionChangeMarkerSchema } from "../core/definition-change-schema.js";
import { prepareDefinitionChangeEvidence, definitionChangeEvidenceContext, makeDefinitionChangeEvidenceReceipt, DefinitionChangeContextOverflow } from "../core/definition-change-evidence.js";
import { definitionChangeBatchedContext, upgradeDefinitionChangeBatches, makeDefinitionChangeBatchedReceipt } from "../core/definition-change-batches.js";
import { withChangeCitationAuthority } from "../core/definition-change-wire.js";
import { definitionReviewHistory } from "./definition-review-history.js";
import { logHistory, epicBlockedReasonSQL } from "./log-history.js";
import { activityPage, activitySnapshot, latestSpecificationChange, saveActivity } from "./activity.js";
import { previewAssessmentHistory, selectedHistoricalAssessment } from "./assessment-history.js";
import type { AssessmentHistorySelection } from "../core/assessment-history.js";
import { readMaintenance, saveMaintenance } from "./maintenance.js";
import { readProcessingPolicy } from "./processing-policy.js";
import { inspectDefinitionImpact } from "./definition-impact.js";
import { definitionImpactLimits } from "../core/definition-impact.js";
import { processingPolicyChangeSchema, type ProcessingPolicyChange } from "../core/processing-policy.js";
import type { MaintenanceState } from "../core/maintenance.js";
import { readWorkflow, saveWorkflow, claimWorkflow, releaseWorkflow, workflowBusy, workflowReadinessHistory } from "./workflow.js";
import { latestWorkflowRun } from "./workflow-runs.js";
import type { WorkflowState } from "../core/workflow.js";
import { revisionActivity, jobActivity, submissionActivity, executionActivities, type ActivityQuery } from "../core/project-activity.js";
import { discoveryBlockReason, executionBlockReason, OperationConflictError } from "../core/operations.js";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { z } from "zod";
import { emptyExecution, type ExecutionState } from "../core/execution.js";
import { executionSchemaVersion } from "../core/assessment-identity.js";
import { extendRecoveryRevision, recoveryRevisionSchema, definitionRevisionSchema, definitionRevisionCurrent, extendDefinitionRevision } from "../core/implementation-revisions.js";
import { databaseSchemaVersion, migrateDatabase } from "./migrations.js";
import { reportStartup, type StartupProgress } from "../core/startup.js";
import { canonicalDirectory, directoryKey, checkWorkspace, managedDirectory, migrateWorkspaceDirectory, readPortableWorkspace, readArtifact, renderWorkspace, publishWorkspace, hash, requirementFingerprint, type Workspace, type PublicationProgress } from "./workspace.js";
import { continuationState, decodePortable, portableDigest, portableFiles, portableStateShape, portableExecution } from "./portable.js";
import { dirname, join } from "node:path";
import { workspaceScanKey } from "./scan.js";
import { applyRound } from "../core/round.js";
import { definitionInputKey, definitionInputDocument, definitionInputs, definitionAssessmentEvidenceIDs } from "../core/definition-identity.js";
import { definitionBaselineKey, definitionBaselineLimits, prepareDefinitionBaseline, prepareDefinitionCheckpointBaseline, definitionCheckpointScopeCompatible, type DefinitionBaseline } from "../core/definition-baseline.js";
import { iterateDefinitionStages } from "../core/definition-stages.js";
import { setImmediate as yieldDefinitionReplay } from "node:timers/promises";
import { assertImplementationPlanningFormats } from "../core/implementation-planning.js";
import { definitionTaskSchema, definitionContext, validateDefinitionAssessment, validateDefinitionResult } from "../core/definition-assessment.js";
import type { ContextPack } from "../core/context.js";
import { definitionPublicationContext, type DefinitionPublicationContext } from "../core/definition-publication.js";
import { beginDefinitionRequest, finishDefinitionRequest, saveDefinitionPublication, readDefinitionPublication } from "./definition-publication.js";
import { previewDefinitionFindingOrigins } from "./definition-finding-origin.js";
import { inspectDefinitionSources } from "./definition-source-inspection.js";
import { definitionFindingPreviewRequestSchema } from "../core/definition-finding-origin.js";
import { prepareDefinitionJointReview, readDefinitionJointRun, writeDefinitionJointRun, reusableDefinitionJointRun } from "./definition-joint-review.js";
import { definitionJointReviewMarkerSchema, validateDefinitionJointResponse } from "../core/definition-joint-review.js";
import type { DefinitionJointView } from "../core/definition-joint-view.js";
import { definitionJointUsageQuerySchema, definitionJointUsageReport, type DefinitionJointUsageSource } from "../core/definition-joint-usage.js";
import { combinationUsageSources } from "./definition-combination-usage.js";
import { DefinitionScopeReviewStore, readDefinitionScopeRun, inspectDefinitionScopeRun } from "./definition-scope-review.js";
import { DefinitionMixedReviewStore, readDefinitionMixedRun } from "./definition-mixed-review.js";
import { definitionMixedReviewMarkerSchema } from "../core/definition-mixed-review.js";
import { inspectDefinitionMixedCatalog, inspectDefinitionMixedStatus } from "./definition-mixed-view.js";
import { DefinitionMixedPublicationStore, readMixedSavedReview, readMixedPublication, mixedAssessment } from "./definition-mixed-publication.js";
import { definitionMixedApplySchema, definitionMixedApplyQuerySchema, definitionMixedPublicationReceiptSchema,
  type DefinitionMixedApplyPreview, type DefinitionMixedApplyResult } from "../core/definition-mixed-publication.js";
import { definitionReviewScopeMarkerSchema } from "../core/definition-review-scope.js";
import { previewDefinitionCombination } from "./definition-combination-preview.js";
import { definitionCombinationReviewSchema, definitionCombinationReviewBytes } from "../core/definition-combination-review.js";
import { definitionCombinationSaveSchema, type DefinitionCombinationReviewResult } from "../core/definition-combination-review-view.js";
import { readDefinitionCombinationReview, definitionCombinationHistory } from "./definition-combination-review.js";
import { prepareCombinationApply, combinedAssessment, readCombinationPublication, publicationProject } from "./definition-combination-apply.js";
import { definitionCombinationApplyQuerySchema, definitionCombinationApplySchema, definitionCombinationPublicationSchema,
  type DefinitionCombinationApplyPreview, type DefinitionCombinationApplyResult } from "../core/definition-combination-apply.js";
import { definitionPublicationKey as jointKey } from "../core/definition-publication.js";
import { completedDefinitionAssessment, definitionWorkSchema, definitionBlockedSchema, type DefinitionWork } from "../core/definition-stages.js";
import { definitionInterruptionSchema, definitionInterruptionMessage, type DefinitionInterruption } from "../core/definition-interruption.js";
import { applySpecificationUpdates } from "../core/specification.js";
import { applyExplorationRepair, explorationRepairSchema, type ExplorationRepair } from "../core/exploration-repair.js";
import { designQuestionIDs, designQuestions, designReportSchema } from "../core/design-exploration.js";
import { explorationWorkspace } from "../core/specification-exploration.js";
import { resolveRequirementPair, type RequirementResolution } from "../core/requirement-resolution.js";
import { specificationUpdatesSchema, stagedDefinitionAnalysisSchema } from "../core/model.js";
import { wordingKey } from "../core/similarity.js";
import { refinementIsStale, validateResolutionEvidence } from "../core/resolution.js";
import { planIncrementalResolution } from "../core/incremental-resolution.js";
import { answerScopeSchema, decisionBasisSchema, overlapFollowupSchema, pendingChangesSchema, requirementEvidenceIDs, reviewActionSchema, type AnswerScope } from "../core/model.js";
import { answerScopeMatches, captureAnswerScope, validateScopedAnswerResult } from "../core/input-scope.js";
import { gapCheckSchema, gapReportSchema, type GapReport } from "../core/gap-types.js";
import { epicContextBudgetSchema, epicReviewSchema, epicReviewReportSchema, isStagedPolicy, type EpicReviewReport } from "../core/epic-review-types.js";
import { retrievalAllowanceSchema, retrievalWorkSchema, retrievalEvidenceBasis, retrievalContextKey, type RetrievalWork } from "../core/gap-retrieval.js";
import { validateEpicStages, epicStagePublicationContext } from "../core/epic-stages.js";
import { assertRefinementEvidence } from "../core/refinement-context.js";
import { epicReviewBatches } from "../core/epic-review.js";
import type { GapHistory } from "../core/gap-backlog.js";
import { discoveryMetricsSchema, discoveryDiagnosticReport, discoveryDiagnosticExportLimit, type DiagnosticSource } from "../core/discovery-diagnostics.js";
import { epicPlanningCheckpointSchema, epicContextCheckpointSchema, epicPlanningCacheLimits, rememberEpicContext, type EpicPlanningCheckpoint, type EpicContextCheckpoint } from "../core/epic-planning-checkpoint.js";
import { removeRequirementAsDuplicate, reviewRefinement } from "../core/refinement.js";
import { decisionAvailability, decisionContextKey } from "../core/decision-availability.js";
import { readinessQuestionTaskSchema, submissionQuestionBlock, validateReadinessQuestions } from "../core/readiness-questions.js";
import { workflowJobReceiptSchema, type WorkflowJobReceipt } from "../core/workflow-receipts.js";
import { reconcileCompletedReview, type AppliedInputChange } from "../core/review-completion.js";
import { dismissibleReviewAttempt, resolvedReviewAttempts, reviewAttemptBatchLimit } from "../core/review-attempts.js";
import { readinessWorkSchema, validateReadinessStagePublication, type ReadinessWork } from "../core/readiness-stages.js";
import { submissionWorkSchema, submissionAllowance, submissionMaterials, replaySubmissionStages, recoverSubmissionPermissions, submissionReconciliation, submissionDraftRepair, submissionCitationRepair, submissionScopedRepair, validateSubmissionPublication, type SubmissionWork } from "../core/submission-stages.js";
import { submissionTransportRecoveryCandidate } from "../core/submission-stages.js";
import { submissionSupportRecoveryCandidate, planSubmissionStages } from "../core/submission-stages.js";
import { savedResponseConflict, savedResponseDecision, savedResponseResolutionSchema, resolutionKey, currentSavedResponseResolution, savedResponseNeedsScopeDecision, type SavedResponseChoice } from "../core/submission-resolution.js";
import { encodeRevision } from "./revision-storage.js";
import { answerGroupWorkSchema, answerGroupStageSchema, validateAnswerGroupPublication, answerGroupMaterials, authorizeAnswerGroupRecovery, authorizeAnswerGroupPageRecovery, authorizeAnswerGroupVerification, authorizeAnswerGroupRuleRepair, adoptAnswerGroupPlay, replayAnswerGroup, answerGroupPlayLimits, adoptAnswerGroupResponseCapacity, answerGroupCompletedRecoveryCandidate, prepareAnswerGroupResponseRecovery, type AnswerGroupRuleRepairConsent, type AnswerGroupWork } from "../core/answer-group.js";
import { adoptAnswerGroupRepairPolicy,prepareAnswerGroupLookupInspection,adoptAnswerGroupInputCapacity,prepareAnswerGroupBlockerReview,adoptAnswerGroupUnionPageCapacity } from "../core/answer-group.js";
import { clarifyAnswerGroup, answerGroupClarifications } from "../core/answer-group.js";
import { refinementStageSchema, refinementWorkSchema, validateRefinementPublication, sameRefinementTask, type RefinementWork } from "../core/refinement-stages.js";
import { submissionDecisionCorrection } from "../core/submission-stages.js";
import { prepareScanAnalysis } from "../core/scan.js";
import { organize, type Organization } from "../core/epics.js";
import { organizationCheckSchema, validateOrganizationJob, organizationMaterials, organizationStage, organizationOperations, recordOrganizationReply, organizationReviewCurrent, organizationSize, organizationSchedulingKey } from "../core/organization-check.js";
import { questionReviewFingerprint, reviewFingerprint, validateRequirementEvidence, answerSchema, parseDiscoveryAnalysis, scanAnalysisSchema, modelSelection, projectSchema, projectFields, researchEvidenceSchema, telemetrySchema, StaleRevisionError,
  submissionSchema, questionHelpRequestSchema, questionHelpResponseSchema, type ScanWork, type QuestionHelpRequest, type Submission, type Answer, type Analysis, type Job, type ModelSelection, type Project } from "../core/model.js";

/** Preserve legacy jobs, but never reuse an unsupported future resolution envelope. */
function readStoredJob(payload: string): Job {
  const job = JSON.parse(payload) as Job;
  if (job.helpRequest?.conflictGuide !== undefined) {
    questionHelpRequestSchema.parse(job.helpRequest);
    if (job.helpResponse !== undefined) questionHelpResponseSchema.parse(job.helpResponse);
    if (job.status === "completed" && !job.helpResponse?.conflictGuide)
      throw new Error("Completed decision guidance is missing its original options. Saved work was not overwritten.");
  }
  if (job.kind !== undefined && !["scan", "definition-joint-review", "definition-scope-review", "definition-mixed-review", "definition-change-review", "definition-change-group", "organization-check"].includes(job.kind)) throw new Error("Unsupported saved job kind. Saved work was not overwritten.");
  if (job.kind === "organization-check" || job.organizationCheck || job.context?.organizationCheck) {
    validateOrganizationJob(job);
  }
  if (job.definitionChangeGroupWork || job.kind === "definition-change-group" || job.context?.definitionChangeGroupReview) {
    const work = definitionChangeGroupWorkSchema.parse(job.definitionChangeGroupWork), marker = definitionChangeGroupMarkerSchema.parse(job.context?.definitionChangeGroupReview);
    if (job.kind !== "definition-change-group" || marker.groupKey !== work.groupKey || job.context?.revision !== job.expectedRevision
      || job.context.focusEpicID !== null || canonicalJSON(marker.epicIDs) !== canonicalJSON(work.areas.map(a => a.epicID))
      || job.definitionChangeWork || job.definitionWork || job.result || job.retrievalWork || job.submissionWork || job.scanWork || job.helpRequest || job.scan)
      throw new Error("Shared change review must retain its exclusive exact group. Saved work was not overwritten.");
  }
  if (job.kind === "definition-mixed-review" || job.context?.definitionMixedReview) {
    definitionMixedReviewMarkerSchema.parse(job.context?.definitionMixedReview);
    if (job.kind !== "definition-mixed-review") throw new Error("Mixed review marker cannot masquerade as ordinary discovery. Saved evidence was not overwritten.");
  }
  if (job.context?.definitionJointReview) definitionJointReviewMarkerSchema.parse(job.context.definitionJointReview);
  if (job.kind === "definition-scope-review" || job.context?.definitionScopeReview) {
    definitionReviewScopeMarkerSchema.parse(job.context?.definitionScopeReview);
    if (job.kind !== "definition-scope-review") throw new Error("Scoped review marker cannot masquerade as ordinary discovery. Saved work was not overwritten.");
  }
  if (job.portableReceipt !== undefined && job.portableReceipt !== 1) throw new Error("Unsupported portable checkpoint receipt. Upgrade the app; saved work was not overwritten.");
  if (job.definitionChangeWork || job.kind === "definition-change-review" || job.context?.definitionChangeReview) {
    const work = definitionChangeWorkSchema.parse(job.definitionChangeWork);
    const marker = definitionChangeMarkerSchema.parse(job.context?.definitionChangeReview);
    if (job.kind !== "definition-change-review" || work.taskKey !== marker.taskKey || work.epicID !== job.context?.focusEpicID || job.context.revision !== job.expectedRevision
      || work.contextKey.length !== 64 || marker.format !== work.format || job.result || job.definitionWork || job.retrievalWork)
       throw new Error("Change review must retain its exclusive exact task. Saved work was not overwritten.");
    if (work.format !== 1 && [...work.loads, ...(work.format === 3 ? [...work.batches, ...work.jointLoads] : [])].some((load) => load.model.providerID !== job.model.providerID || load.model.modelID !== job.model.modelID))
      throw new Error("Loaded change evidence must retain its original selected model. Saved work was not overwritten.");
  }
  if (job.discoveryMetrics !== undefined) discoveryMetricsSchema.parse(job.discoveryMetrics);
  if (job.answerGroupWork !== undefined || job.context?.answerGroupStage !== undefined) {
    const work = answerGroupWorkSchema.parse(job.answerGroupWork), stage = answerGroupStageSchema.parse(job.context?.answerGroupStage);
    if (stage.planKey !== work.planKey || job.context?.revision !== job.expectedRevision || job.context.focusEpicID !== work.epicID
      || JSON.stringify(job.context.submissionIDs) !== JSON.stringify(work.submissionIDs)
      || job.kind || job.submissionWork || job.readinessWork || job.definitionWork || job.retrievalWork || job.refinementWork
      || job.helpRequest || job.scan || job.scanWork || job.context.submissionStage || job.context.readinessQuestions || job.context.readinessStage || job.context.definitionAssessment
      || job.context.definitionJointReview || job.context.definitionScopeReview || job.context.definitionMixedReview
      || job.context.refinementOnly || job.context.refinementStage || job.context.refinementTarget || job.context.refinementPair || job.context.epicReview || job.context.gapExploration)
      throw new Error("Shared answer checkpoint requires its exclusive original group and plan. Saved work was not overwritten.");
  }
  if (job.refinementRequests !== undefined) z.number().int().nonnegative().parse(job.refinementRequests);
  const envelopes = [...(job.result?.resolutionCheck ? [job.result.resolutionCheck] : []),
    ...(job.result?.refinements ?? []).flatMap((p) => p.resolution ? [p.resolution] : [])];
  if (envelopes.some((value) => value.format !== 1)) throw new Error("Unsupported requirement-resolution format in saved job. Upgrade the app; saved evidence was not overwritten.");
  if (job.result?.pendingChanges !== undefined) pendingChangesSchema.parse(job.result.pendingChanges);
  if (job.result?.specificationUpdates !== undefined) specificationUpdatesSchema.parse(job.result.specificationUpdates);
  if (job.context?.gapExploration?.check !== undefined) gapCheckSchema.parse(job.context.gapExploration.check);
  if (job.gapReport !== undefined) gapReportSchema.parse(job.gapReport);
  if (job.context?.epicReview !== undefined) epicReviewSchema.parse(job.context.epicReview);
  if (job.context?.definitionAssessment !== undefined) definitionTaskSchema.parse(job.context.definitionAssessment);
  if (job.context?.readinessQuestions !== undefined) readinessQuestionTaskSchema.parse(job.context.readinessQuestions);
  if (job.readinessWork !== undefined) {
    const work = readinessWorkSchema.parse(job.readinessWork);
    if (JSON.stringify(job.context?.readinessQuestions) !== JSON.stringify(work.task) || job.context?.readinessStage?.planKey !== work.planKey)
      throw new Error("Clarification checkpoint does not match its task; saved work was not overwritten.");
  }
  if (job.submissionWork !== undefined) {
    const work = submissionWorkSchema.parse(job.submissionWork);
    if (job.context?.submissionStage?.planKey !== work.planKey || JSON.stringify(job.context.submissionIDs) !== JSON.stringify([work.submissionID]))
      throw new Error("Saved-response checkpoint does not match its task; original work was not overwritten.");
  }
  if (job.context?.refinementStage !== undefined) refinementStageSchema.parse(job.context.refinementStage);
  if (job.refinementWork !== undefined) {
    const work = refinementWorkSchema.parse(job.refinementWork);
    if (!job.context?.refinementOnly || !sameRefinementTask(job, work.requirementID, work.pair) || job.context.refinementStage?.policy !== work.policy || job.context.refinementStage?.planKey !== work.planKey)
      throw new Error("Refinement checkpoint does not match its task; saved work was not overwritten.");
  }
  if (job.definitionWork !== undefined) {
    const work = definitionWorkSchema.parse(job.definitionWork), task = job.context?.definitionAssessment;
    if (task?.epicID !== work.epicID || task.inputKey !== work.inputKey || task.staged?.planKey !== work.planKey) throw new Error("Definition checkpoint does not match its saved task policy; original evidence was not overwritten.");
    if (task.staged.baselineKey !== (work.baseline ? definitionBaselineKey(work.baseline) : undefined)) throw new Error("Definition baseline does not match its original task; saved work was not overwritten.");
  }
  if (job.definitionBlock !== undefined) z.object({ format: z.literal(1), reason: z.string().min(1).max(1200), kind: definitionBlockedSchema.shape.definitionBlocked.shape.kind }).strict().parse(job.definitionBlock);
  if (job.definitionInterruption !== undefined) definitionInterruptionSchema.parse(job.definitionInterruption);
  if (job.context?.epicContextBudget !== undefined) epicContextBudgetSchema.parse(job.context.epicContextBudget);
  if (job.epicReviewReport !== undefined) epicReviewReportSchema.parse(job.epicReviewReport);
  if (job.retrievalWork !== undefined) retrievalWorkSchema.parse(job.retrievalWork);
  if (job.retrievalWork?.epicStages && !isStagedPolicy(job.context?.epicReview?.contextPolicy)) throw new Error("Staged checkpoints require their saved staged context policy; original work was not overwritten.");
  if (job.retrievalWork?.epicStages && ((["staged-headroom-v2", "staged-current-spec-v3", "staged-records-v4", "staged-dense-records-v5"].includes(job.context?.epicReview?.contextPolicy ?? "")
    && job.retrievalWork.epicStages.contextPolicy !== job.context?.epicReview?.contextPolicy) || job.retrievalWork.epicStages.contextPolicy !== undefined
    && job.retrievalWork.epicStages.contextPolicy !== job.context?.epicReview?.contextPolicy))
    throw new Error("Staged checkpoint policy does not match its saved protocol. Original work was not overwritten.");
  if (job.context?.decisionProjection !== undefined) z.object({ format: z.literal(1), omittedReviewSourceIDs: z.array(z.string()), retainedReviewNoteSourceIDs: z.array(z.string()), projectedReceiptSourceIDs: z.array(z.string()).optional() }).strict().parse(job.context.decisionProjection);
  return job;
}

function readStoredSubmission(payload: string): Submission {
  const item = JSON.parse(payload) as Submission;
  if (item.input.type === "review") reviewActionSchema.parse(item.input.action);
  if (item.answerScope !== undefined) {
    answerScopeSchema.parse(item.answerScope);
    if (item.input.type !== "answer" || item.input.questionID !== item.answerScope.questionID) throw new Error("Saved answer scope does not match its input; no data was overwritten.");
  }
  if (item.overlapFollowup !== undefined) overlapFollowupSchema.parse(item.overlapFollowup);
  if (item.resolutions !== undefined) z.array(savedResponseResolutionSchema).max(64).parse(item.resolutions);
  if (item.decisionBasis !== undefined) decisionBasisSchema.parse(item.decisionBasis);
  if (item.appliedRevision !== undefined) z.number().int().min(2).parse(item.appliedRevision);
  return item;
}

/** Also used on a disposable project copy before accepting a batch checkpoint. */
function applyScanResults(project: Project, scan: NonNullable<Job["scan"]>, outputs: unknown[]) {
  for (const source of scan.sources) if (!project.sources.some((s) => s.id === source.id)) project.sources.push(source);
  for (const raw of outputs) {
    const result = prepareScanAnalysis(scanAnalysisSchema.parse(raw));
    const evidence = new Set(scan.sources.map((s) => s.id));
    if (result.requirements.some((r) => !r.sourceIDs.length || r.sourceIDs.some((s) => !evidence.has(s)))) throw new Error("Each scanned requirement needs captured file evidence.");
    const aliases = new Map<string, string>();
    result.organization = result.organization?.filter((op) => {
      if (op.type !== "upsert") return false;
      const existing = project.epics.find((e) => !e.archived && e.title.toLowerCase() === op.title.toLowerCase());
      if (existing) { aliases.set(op.epicID, existing.id); return false; }
      return true;
    });
    for (const r of result.requirements) if (r.epicID) r.epicID = aliases.get(r.epicID) ?? r.epicID;
    for (const op of result.organization ?? []) if (op.type === "upsert") op.dependencies = op.dependencies.map((id) => aliases.get(id) ?? id);
    result.requirements = result.requirements.filter((r) => !project.requirements.some((old) => wordingKey(old.statement) === wordingKey(r.statement)));
    applyRound(project, result, randomUUID);
  }
}

export class ProjectStore {
  private readonly db: Database.Database;
  private readonly deferredWorkspaceSync = new Map<string, number>();
  private publicationWorker?: ChildProcess;
  private publicationDirectories = new Set<string>();
  private readonly publicationTasks = new Map<string, { promise: Promise<void>; resolve: () => void; progress?: PublicationProgress }>();
  private closing = false;
  // Content-addressed derived drafts, not model-call results or new authority.
  // Keep four unowned assessments plus active workers' pinned origins (at most
  // sixteen per candidate); never retain the historical request bodies.
  private readonly definitionCheckpointDrafts = new Map<string, DefinitionBaseline["assessment"]>();
  private readonly definitionCheckpointOwners = new Map<string, Set<string>>();
  private readonly workflowCheckpointViews = new Map<string, { stamp: string; rows: Map<string, { jobID: string; inputRevision: number; inputKey: string; acceptedStages: number }> }>();

  get databaseFile(): string { return this.path; }

  constructor(private readonly path: string, private readonly startupProgress?: StartupProgress,
    private readonly options: { publication?: "background" | "manual"; publicationOwner?: string; publicationHeapMb?: number;
      publicationProgress?: (progress: PublicationProgress) => void } = {}) {
    reportStartup(startupProgress, "opening-data");
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new Database(path);
    try { this.initialize(); } catch (error) { this.db.close(); throw error; }
  }

  private initialize() {
    this.db.pragma("busy_timeout = 5000");
    this.db.pragma("foreign_keys = ON");
    this.db.pragma("journal_mode = WAL");
    const version = this.db.pragma("user_version", { simple: true });
    if (typeof version !== "number" || version < 0 || version > databaseSchemaVersion) throw new Error("Unsupported project database version.");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, revision INTEGER NOT NULL, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS revisions (
        project_id TEXT NOT NULL REFERENCES projects(id), revision INTEGER NOT NULL,
        reason TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY (project_id, revision)
      );
      CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), payload TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS submissions (
        id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), payload TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS queue_state (
        project_id TEXT PRIMARY KEY REFERENCES projects(id), paused INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS workspaces (
        project_id TEXT PRIMARY KEY REFERENCES projects(id), path_key TEXT UNIQUE NOT NULL,
        payload TEXT NOT NULL, dirty INTEGER NOT NULL DEFAULT 1,
        owner TEXT, lease_until INTEGER
      );
      CREATE TABLE IF NOT EXISTS execution_state (
        project_id TEXT PRIMARY KEY REFERENCES projects(id), version INTEGER NOT NULL, payload TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS execution_leases (
        resource TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), owner TEXT NOT NULL, lease_until INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS portable_import_backups (
        id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL,
        imported_at TEXT NOT NULL, project_payload TEXT NOT NULL, execution_payload TEXT NOT NULL, records_payload TEXT NOT NULL
      );
    `);
    migrateDatabase(this.db, this.startupProgress);
    for (const row of this.db.prepare("SELECT project_id, payload FROM workspaces").all() as { project_id: string; payload: string }[]) {
      const binding = JSON.parse(row.payload) as Workspace;
      if (!binding.bindingID) {
        binding.bindingID = randomUUID();
        this.db.prepare("UPDATE workspaces SET payload = ? WHERE project_id = ?").run(JSON.stringify(binding), row.project_id);
      }
      if (binding.formatVersion !== 3 || existsSync(join(binding.path, ".requirement-wizard"))) this.db.prepare("UPDATE workspaces SET dirty = 1 WHERE project_id = ?").run(row.project_id);
    }
    if (this.options.publication !== "manual") this.syncWorkspaces();
  }

  close() {
    if (this.options.publication !== "manual") this.syncWorkspaces();
    this.closing = true;
    if (this.publicationWorker?.connected) this.publicationWorker.send({ close: true });
    this.db.close();
  }

  /** Browser shutdown can await portable writes without blocking its event loop.
   * SQLite decisions are already durable even if a process exits before flushing. */
  async flushWorkspacePublication() {
    this.syncWorkspaces();
    while (this.publicationTasks.size) await Promise.all([...this.publicationTasks.values()].map(task => task.promise));
  }

  async stopWorkspacePublication() {
    await this.flushWorkspacePublication();
    this.closing = true;
    const worker = this.publicationWorker;
    if (!worker) return;
    const exited = new Promise<void>(resolve => worker.once("exit", () => resolve()));
    worker.ref(); worker.channel?.ref(); if (worker.connected) worker.send({ close: true }); await exited;
  }

  enableBackgroundWorkspacePublication() {
    if (this.db.open && this.path !== ":memory:") { this.closing = false; this.options.publication = "background"; }
  }

  workspacePublicationCanRetry(id: string) {
    return !!this.db.prepare("SELECT 1 FROM workspaces WHERE project_id = ? AND dirty = 1 AND (owner IS NULL OR lease_until <= ?)").get(id, Date.now())
      && !this.deferredWorkspaceSync.has(id) && !this.discoveryActive(id) && !this.executionActive(id);
  }

  private scheduleWorkspacePublication(id: string) {
    if (this.closing || this.publicationTasks.has(id)) return;
    if (!this.publicationWorker) {
      // A native V8 allocation failure in a worker thread can abort Electron's
      // entire process. Publication gets an owned, capped child process instead;
      // only small project-ID/status messages cross its IPC boundary.
      const source = import.meta.url.endsWith(".ts"), owner = randomUUID();
      const entry = fileURLToPath(new URL(`./workspace-publication-process.${source ? "ts" : "js"}`, import.meta.url));
      const heap = Math.max(16, Math.min(512, this.options.publicationHeapMb ?? 256));
      const failureCause = publicationFailureClassifier();
      const publicationDirectories = this.publicationDirectories = new Set<string>();
      const worker = this.publicationWorker = fork(entry, [this.path, owner], {
        execArgv: [`--max-old-space-size=${heap}`, ...(source ? ["--import", "tsx"] : [])],
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
        stdio: ["ignore", "ignore", "pipe", "ipc"], serialization: "json",
      });
      worker.stderr?.on("data", (chunk: Buffer) => failureCause.observe(chunk));
      worker.on("message", ({ projectID, retry, progress }: { projectID: string; retry?: boolean; progress?: PublicationProgress }) => {
        if (this.publicationWorker !== worker) return;
        const task = this.publicationTasks.get(projectID);
        if (progress) {
          if (task && progress.projectID === projectID && ["history", "continuation", "continuation-staging", "workspace-render", "files"].includes(progress.phase)
            && Number.isSafeInteger(progress.revision) && progress.revision > 0 && Number.isSafeInteger(progress.heapUsedBytes) && progress.heapUsedBytes >= 0) task.progress = progress;
          return;
        }
        this.publicationTasks.delete(projectID); task?.resolve();
        if (!this.closing && this.db.open && retry) this.syncWorkspace(projectID);
        if (!this.publicationTasks.size) { worker.unref(); worker.channel?.unref(); }
      });
      let failed = false;
      const failure = (exit = "launch-or-ipc-error") => {
        if (failed || this.publicationWorker !== worker) return; failed = true;
        if (this.db.open) for (const id of this.publicationTasks.keys()) {
          const lease = this.db.prepare("SELECT owner FROM workspaces WHERE project_id = ?").get(id) as { owner: string | null } | undefined;
          if (lease?.owner && lease.owner !== owner) continue;
          const binding = this.workspace(id);
          const progress = this.publicationTasks.get(id)?.progress;
          const last = progress ? `last reported phase ${progress.phase}, revision ${progress.revision}, heap ${progress.heapUsedBytes} bytes` : "no publication phase reported; child startup may not have finished";
          if (binding) { binding.status = "unavailable"; binding.diagnostic = `The isolated portable-save process stopped before finishing (${exit}; heap cap ${heap} MiB; ${failureCause.description()}; ${last}). Committed SQLite decisions and checkpoints are retained. Retry folder sync; no model call will be repeated by publication.`;
            this.db.prepare("UPDATE workspaces SET payload = ?, dirty = 1, owner = NULL, lease_until = NULL WHERE project_id = ? AND (owner IS NULL OR owner = ?)")
              .run(JSON.stringify(binding), id, owner); }
        }
        for (const task of this.publicationTasks.values()) task.resolve(); this.publicationTasks.clear();
        if (this.publicationWorker === worker) this.publicationWorker = undefined;
      };
      worker.on("error", () => {
        if (worker.pid && worker.exitCode === null && !worker.killed) worker.kill(); else failure();
      });
      worker.on("exit", (code, signal) => {
        // A fatal V8 abort cannot execute the child's finally blocks. Its private
        // filenames let us reclaim even fresh partial parts, never another worker's.
        for (const path of publicationDirectories) {
          try {
            cleanWorkspaceTemps(managedDirectory(path), { apply: true, exitedOwner: owner });
          } catch { /* Cleanup failure must not hide the saved-work diagnostic. */ }
        }
        if (this.publicationWorker !== worker) return;
        if (this.publicationTasks.size) failure(`exit code ${code ?? "unknown"}, signal ${signal ?? "none"}`);
        if (this.publicationWorker === worker) this.publicationWorker = undefined;
        for (const task of this.publicationTasks.values()) task.resolve(); this.publicationTasks.clear();
      });
    }
    let resolve!: () => void;
    const promise = new Promise<void>(done => { resolve = done; });
    this.publicationTasks.set(id, { promise, resolve });
    const binding = this.workspace(id);
    if (binding) this.publicationDirectories.add(binding.path);
    this.publicationWorker.ref(); this.publicationWorker.channel?.ref(); this.publicationWorker.send({ projectID: id });
  }

  projectRevision(id: string) {
    const row = this.db.prepare("SELECT revision FROM projects WHERE id = ?").get(id) as { revision: number } | undefined;
    if (!row) throw new Error("Project or revision not found.");
    return row.revision;
  }
  maintenance(id: string) { this.projectRevision(id); return readMaintenance(this.db, id); }
  saveMaintenance(id: string, state: MaintenanceState) { this.projectRevision(id); return saveMaintenance(this.db, id, state); }
  workflow(id: string) { this.projectRevision(id); return readWorkflow(this.db, id); }
  saveWorkflow(id: string, state: WorkflowState, requestJobID?: string) { this.projectRevision(id); return saveWorkflow(this.db, id, state, requestJobID); }
  latestWorkflowRun(id: string) { this.projectRevision(id); return latestWorkflowRun(this.db, id, this.workflow(id)); }
  releaseWorkflow(id: string, owner: string) { this.projectRevision(id); return releaseWorkflow(this.db, id, owner); }
  processingPolicy(id: string) { this.projectRevision(id); return readProcessingPolicy(this.db, id); }
  definitionImpact(id: string, revision: number, epicID: string) {
    return this.db.transaction(() => {
      // Do not use get's legacy-basis projection here: it may follow historical
      // snapshots before this explicit inspector can enforce its read bounds.
      const row = this.db.prepare(`SELECT revision, CASE WHEN length(CAST(payload AS BLOB)) <= ? THEN payload END AS payload
        FROM projects WHERE id = ?`).get(definitionImpactLimits.snapshotBytes, id) as { revision: number; payload: string | null } | undefined;
      if (!row) throw new Error("Project or revision not found.");
      if (row.revision !== revision) throw new StaleRevisionError();
      if (!row.payload) throw new Error("The current project exceeds local impact inspection limits. Saved work was not changed.");
      const project = projectSchema.parse(JSON.parse(row.payload));
      if (project.id !== id || project.revision !== revision) throw new Error("Project snapshot identity is inconsistent. Saved work was not changed.");
      return inspectDefinitionImpact(this.db, project, epicID);
    })();
  }
  configureProcessingPolicy(id: string, revision: number, raw: ProcessingPolicyChange) {
    const input = processingPolicyChangeSchema.parse(raw);
    return this.db.transaction(() => {
      if (this.projectRevision(id) !== revision) throw new StaleRevisionError();
      const current = this.processingPolicy(id), workflow = this.workflow(id), maintenance = this.maintenance(id);
      if (current.version !== input.version || workflow.settingsVersion !== input.workflowVersion || maintenance.settingsVersion !== input.maintenanceVersion)
        throw new OperationConflictError("Processing permissions changed. Refresh before choosing a mode.");
      if (current.mode === input.mode) return current;
      if (this.executionActive(id) || this.executionExpired(id) || this.workflowBusy(id)
        || this.db.prepare(`SELECT 1 FROM jobs WHERE project_id = ? AND json_extract(payload, '$.helpRequest') IS NULL
          AND json_extract(payload, '$.status') IN ('pending', 'running') LIMIT 1`).get(id))
        throw new OperationConflictError("Stop or finish active work before changing processing mode. Workers and leases were not changed.");
      // A mode switch never resumes retained automatic input permissions, even
      // after an explicit Manual task temporarily opened the queue.
      this.pauseQueue(id, true);
      workflow.paused = true; workflow.phase = "paused";
      workflow.message = input.mode === "manual" ? "Manual processing is on. Use an explicit task or Continue specification; no allowance was renewed."
        : input.mode === "guided" ? "Guided processing is selected. Continue specification explicitly to authorize a bounded allowance. No work was started or allowance renewed."
          : "Existing processing permissions are selected. Work remains paused; resume the intended task explicitly. No allowance was renewed.";
      workflow.settingsVersion++; this.saveWorkflow(id, workflow);
      maintenance.paused = true; maintenance.settingsVersion++; this.saveMaintenance(id, maintenance);
      const next = { ...current, version: current.version + 1, mode: input.mode };
      this.db.prepare("INSERT INTO processing_policy VALUES (?, ?) ON CONFLICT(project_id) DO UPDATE SET payload = excluded.payload").run(id, JSON.stringify(next));
      return next;
    }).immediate();
  }
  claimWorkflow(id: string) {
    return this.db.transaction(() => {
      this.assertNoExecution(id);
      if (this.discoveryActive(id)) throw new OperationConflictError("Wait for the active model operation before continuing the project workflow.");
      return claimWorkflow(this.db, id);
    }).immediate();
  }
  workflowBusy(id: string, owner?: string) { return workflowBusy(this.db, id, owner); }
  workflowReadinessHistory(id: string) { return workflowReadinessHistory(this.db, id); }

  execution(id: string): ExecutionState {
    if (!this.db.prepare("SELECT 1 FROM projects WHERE id = ?").get(id)) throw new Error("Project or revision not found.");
    const row = this.db.prepare("SELECT payload FROM execution_state WHERE project_id = ?").get(id) as { payload: string } | undefined;
    const state = row ? JSON.parse(row.payload) as ExecutionState : emptyExecution();
    assertImplementationPlanningFormats(state);
    if (state.recoveryRevision !== undefined) recoveryRevisionSchema.parse(state.recoveryRevision);
    if (state.definitionRevision !== undefined) definitionRevisionSchema.parse(state.definitionRevision);
    return state;
  }

  saveExecution(id: string, state: ExecutionState, owner?: string, expected?: { revision: number; bindingID?: string }) {
    assertImplementationPlanningFormats(state);
    if (state.recoveryRevision !== undefined) recoveryRevisionSchema.parse(state.recoveryRevision);
    if (state.definitionRevision !== undefined) definitionRevisionSchema.parse(state.definitionRevision);
    if (state.schemaVersion !== executionSchemaVersion) throw new Error("Unsupported execution data format. Refresh before saving.");
    this.db.transaction(() => {
      if (expected && this.get(id).revision !== expected.revision) throw new StaleRevisionError();
      if (expected?.bindingID && this.workspace(id)?.bindingID !== expected.bindingID) throw new Error("Workspace changed before the implementation update could be saved.");
      if (this.discoveryActive(id) || this.workflowBusy(id)) throw new OperationConflictError(discoveryBlockReason);
      const live = this.db.prepare("SELECT owner FROM execution_leases WHERE project_id = ? AND lease_until > ?").get(id, Date.now()) as { owner: string } | undefined;
      if (live && live.owner !== owner || owner && !live) throw new Error("Implementation worker lease changed or expired.");
      const saved = this.db.prepare("SELECT version FROM execution_state WHERE project_id = ?").get(id) as { version: number } | undefined;
      if ((saved?.version ?? 0) !== state.version) throw new Error("Implementation state changed. Refresh before continuing.");
      const next = { ...state, version: state.version + 1 };
      this.db.prepare("INSERT INTO execution_state VALUES (?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET version = excluded.version, payload = excluded.payload")
        .run(id, next.version, JSON.stringify(next));
      const recorded = this.db.prepare("SELECT 1 FROM project_activity WHERE project_id = ? AND event_id = ?");
      const snapshots = new Map<number, Project | undefined>();
      for (const entry of executionActivities(next, undefined, (revision) => {
        if (!snapshots.has(revision)) snapshots.set(revision, activitySnapshot(this.db, id, revision));
        return snapshots.get(revision);
      }, (eventID) => !!recorded.get(id, eventID))) saveActivity(this.db, id, entry);
      this.db.prepare("UPDATE workspaces SET dirty = 1 WHERE project_id = ?").run(id);
      state.version = next.version;
    }).immediate();
  }

  claimExecution(id: string, resource: string, owner: string) {
    this.db.transaction(() => {
      if (this.workflowBusy(id)) throw new OperationConflictError("Pause the active project workflow before implementation work.");
      if (this.discoveryActive(id)) throw new OperationConflictError(discoveryBlockReason);
      if (this.db.prepare("SELECT 1 FROM execution_leases WHERE (resource = ? OR project_id = ?) AND lease_until > ?").get(resource, id, Date.now())) throw new Error("This project or repository already has an active implementation worker.");
      this.db.prepare("DELETE FROM execution_leases WHERE resource = ? OR project_id = ?").run(resource, id);
      this.db.prepare("INSERT INTO execution_leases VALUES (?, ?, ?, ?)").run(resource, id, owner, Date.now() + 120_000);
    }).immediate();
  }

  renewExecution(id: string, owner: string) {
    if (!this.db.prepare("UPDATE execution_leases SET lease_until = ? WHERE project_id = ? AND owner = ? AND lease_until > ?").run(Date.now() + 120_000, id, owner, Date.now()).changes) throw new Error("Implementation worker lease expired.");
  }

  releaseExecution(id: string, owner: string) {
    this.db.prepare("DELETE FROM execution_leases WHERE project_id = ? AND owner = ?").run(id, owner);
    queueMicrotask(() => { if (this.db.open) this.syncWorkspace(id); });
  }
  executionActive(id: string) { return !!this.db.prepare("SELECT 1 FROM execution_leases WHERE project_id = ? AND lease_until > ?").get(id, Date.now()); }
  executionExpired(id: string) { return !!this.db.prepare("SELECT 1 FROM execution_leases WHERE project_id = ? AND lease_until <= ?").get(id, Date.now()); }
  acknowledgeExpiredExecution(id: string) { this.db.prepare("DELETE FROM execution_leases WHERE project_id = ? AND lease_until <= ?").run(id, Date.now()); }

  discoveryActive(id: string) {
    return !!this.db.prepare(`SELECT 1 FROM jobs WHERE project_id = ?
      AND json_extract(payload, '$.helpRequest') IS NULL
      AND json_extract(payload, '$.status') IN ('pending', 'running')
      AND json_extract(payload, '$.leaseUntil') > ? LIMIT 1`).get(id, Date.now());
  }
  assertNoExecution(id: string) { if (this.executionActive(id)) throw new OperationConflictError(executionBlockReason); }

  /** Upgrade a startup reservation to the canonical repository resource atomically. */
  bindExecution(id: string, resource: string, owner: string) {
    this.db.transaction(() => {
      const live = this.db.prepare("SELECT owner FROM execution_leases WHERE project_id = ? AND lease_until > ?").get(id, Date.now()) as { owner: string } | undefined;
      if (live?.owner !== owner) throw new Error("Implementation worker lease changed or expired.");
      if (this.db.prepare("SELECT 1 FROM execution_leases WHERE resource = ? AND owner != ? AND lease_until > ?").get(resource, owner, Date.now())) throw new OperationConflictError("This repository already has an active implementation worker.");
      this.db.prepare("DELETE FROM execution_leases WHERE resource = ? AND owner != ? AND lease_until <= ?").run(resource, owner, Date.now());
      this.db.prepare("UPDATE execution_leases SET resource = ? WHERE project_id = ? AND owner = ?").run(resource, id, owner);
    }).immediate();
  }

  workspace(id: string): Workspace | null {
    const row = this.db.prepare("SELECT payload, dirty FROM workspaces WHERE project_id = ?").get(id) as { payload: string; dirty: number } | undefined;
    if (!row) return null;
    const binding = JSON.parse(row.payload) as Workspace;
    if (row.dirty && binding.status === "saved") binding.status = "pending";
    return binding;
  }

  connectWorkspace(id: string, expectedRevision: number, path: string, create = false): Workspace {
    if (this.get(id).revision !== expectedRevision) throw new StaleRevisionError();
    const canonical = canonicalDirectory(path, create);
    const previous = this.workspace(id);
    const binding: Workspace = previous && directoryKey(previous.path) === directoryKey(canonical) ? previous
      : { path: canonical, status: "pending", savedRevision: null, diagnostic: null, hashes: {}, pendingHashes: {} };
    const directory = managedDirectory(canonical);
    const manifest = readArtifact(directory, "manifest.json");
    if (manifest !== null && !Object.keys(binding.hashes).length && !Object.keys(binding.pendingHashes).length) {
      let parsed: { formatVersion: number; revision: number; hashes: Record<string, string> };
      try { parsed = z.object({ formatVersion: z.union([z.literal(1), z.literal(2), z.literal(3)]), projectID: z.literal(id), revision: z.number().int().positive(), hashes: z.record(z.string().regex(/^[a-f0-9]{64}$/)) }).parse(JSON.parse(manifest)); }
      catch { throw new Error("Workspace conflict: existing manifest belongs to another project or has an unsupported format. Choose a different folder."); }
      const movedPublishedFolder = previous && previous.hashes["manifest.json"] === hash(manifest);
      if (!movedPublishedFolder && parsed.revision !== expectedRevision) throw new Error("Workspace conflict: this folder has a different saved revision. Use Open shared checkpoint instead of reconnecting.");
      if (parsed.formatVersion === 3 && !movedPublishedFolder) {
        const intended = renderWorkspace(this.get(id), this.execution(id), continuationState(this.get(id), this.jobs(id), this.submissions(id), (revision) => this.get(id, revision),
          undefined, (revision) => readRefinementEvidence(this.db, id, revision)));
        if (intended["manifest.json"] !== manifest) throw new Error("Workspace conflict: this folder has different portable state. Use Open shared checkpoint instead of reconnecting.");
      }
      binding.hashes = { ...parsed.hashes, "manifest.json": hash(manifest) };
      binding.savedRevision = parsed.revision;
      binding.formatVersion = parsed.formatVersion;
    }
    checkWorkspace(binding);
    this.db.transaction(() => {
      if (this.get(id).revision !== expectedRevision) throw new StaleRevisionError();
      this.assertWorkspaceIdle(id);
      const old = this.workspace(id);
      // Retain the durable journal when reconnecting the same location after interruption.
      const payload = old && directoryKey(old.path) === directoryKey(canonical) ? old : binding;
      payload.bindingID = randomUUID();
      const existing = this.db.prepare("SELECT project_id FROM workspaces WHERE path_key = ? AND project_id != ?").get(directoryKey(canonical), id);
      if (existing) throw new Error("Workspace conflict: this directory is already connected to another project.");
      this.db.prepare(`INSERT INTO workspaces(project_id, path_key, payload, dirty) VALUES (?, ?, ?, 1)
        ON CONFLICT(project_id) DO UPDATE SET path_key = excluded.path_key, payload = excluded.payload, dirty = 1`).run(id, directoryKey(canonical), JSON.stringify(payload));
    }).immediate();
    return this.syncWorkspace(id)!;
  }

  /** Explicit clone/pull adoption. Never infer, execute repository commands, start
   * workers, or overwrite divergent local work. The entire import is transactional. */
  openWorkspace(path: string, selection: ModelSelection): Project {
    const canonical = canonicalDirectory(path);
    const bundle = readPortableWorkspace(canonical);
    const imported = decodePortable(bundle.files, selection);
    if (imported.project.id !== bundle.manifest.projectID || imported.project.revision !== bundle.manifest.revision) throw new Error("Portable manifest/project identity mismatch.");
    const id = imported.project.id;
    function* snapshots() { yield* imported.snapshots(); yield imported.project; }
    const digest = portableDigest(bundle.manifest.hashes);
    this.db.transaction(() => {
      const existing = this.db.prepare("SELECT 1 FROM projects WHERE id = ?").get(id);
      const old = existing ? this.workspace(id) : null;
      if (existing) {
        this.assertWorkspaceIdle(id);
        if (!old || directoryKey(old.path) !== directoryKey(canonical)) throw new Error("Project already exists locally in another folder. Use a separate data directory for another checkout; no local work was overwritten.");
        const { "manifest.json": _manifest, ...published } = old.hashes;
        const publishedDigest = portableDigest(published);
        if (old.status === "pending" || digest !== publishedDigest && old.portableBase !== publishedDigest) throw new Error("Workspace conflict: local and shared project state diverged. Preserve both versions and reconcile them before opening; no data was overwritten.");
        if (digest === publishedDigest) {
          old.portableBase = digest;
          this.db.prepare("UPDATE workspaces SET payload = ? WHERE project_id = ?").run(JSON.stringify(old), id);
          return;
        }
      }
      const binding: Workspace = { path: canonical, bindingID: randomUUID(), status: "saved", savedRevision: imported.project.revision,
        diagnostic: null, hashes: { ...bundle.manifest.hashes, "manifest.json": hash(bundle.manifestContent) }, pendingHashes: {}, formatVersion: 3, portableBase: digest };
      // Validate every saved envelope before any durable change, including old
      // checkpoint formats which must reject rather than silently lose evidence.
      for (const job of imported.continuation.jobs) readStoredJob(JSON.stringify(job));
      for (const item of imported.continuation.submissions) {
        submissionSchema.parse({ id: item.id, input: item.input, auto: item.auto, research: item.research, ...(item.replaces ? { replaces: item.replaces } : {}) });
        readStoredSubmission(JSON.stringify(item));
      }
      const historical = this.db.prepare("SELECT payload FROM revision_documents WHERE project_id = ? AND revision = ?");
      for (const snapshot of snapshots()) {
        const previous = historical.get(id, snapshot.revision) as { payload: string } | undefined;
        if (previous) {
          const oldProject = JSON.parse(previous.payload) as Project;
          // Account routing is local and deliberately not part of shared identity.
          if (portableDigest({ ...oldProject, model: null, roundChanges: [], reviewUpdates: null }) !== portableDigest({ ...snapshot, model: null, roundChanges: [], reviewUpdates: null }))
            throw new Error("Workspace conflict: a local revision has different shared content. Preserve both branches; revision numbers alone cannot establish ancestry.");
        }
      }
      if (readArtifact(managedDirectory(canonical), "manifest.json") !== bundle.manifestContent) throw new Error("Portable project changed before import. Retry.");
      if (existing) {
        const jobIDs = new Set(imported.continuation.jobs.map((j) => j.id)), submissionIDs = new Set(imported.continuation.submissions.map((s) => s.id));
        this.db.prepare("INSERT INTO portable_import_backups(project_id,imported_at,project_payload,execution_payload,records_payload) VALUES (?, ?, ?, ?, ?)")
          .run(id, new Date().toISOString(), JSON.stringify(this.get(id)), JSON.stringify(this.execution(id)), JSON.stringify({ jobs: this.jobs(id).filter((j) => jobIDs.has(j.id)), submissions: this.submissions(id).filter((s) => submissionIDs.has(s.id)) }));
      }
      this.db.prepare("INSERT INTO projects VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,payload=excluded.payload")
        .run(id, imported.project.revision, JSON.stringify(imported.project));
      for (const snapshot of snapshots()) this.db.prepare("INSERT OR IGNORE INTO revisions VALUES (?, ?, ?, ?)")
        .run(id, snapshot.revision, "Retained portable continuation evidence", encodeRevision(this.db, JSON.stringify(snapshot)));
      imported.execution.version = existing ? this.execution(id).version + 1 : 1;
      if (imported.execution.planning) imported.execution.planning.bindingID = binding.bindingID!;
      for (const source of Object.values(imported.execution.planning?.pendingSources ?? {})) source.bindingID = binding.bindingID!;
      for (const run of imported.execution.assessmentRuns ?? []) run.bindingID = binding.bindingID!;
      this.db.prepare("INSERT INTO execution_state VALUES (?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET version=excluded.version,payload=excluded.payload")
        .run(id, imported.execution.version, JSON.stringify(imported.execution));
      for (const job of imported.continuation.jobs) {
        if (job.scan) job.scan.workspaceKey = workspaceScanKey(canonical);
        if (job.scanWork) job.scanWork.bindingID = binding.bindingID!;
        const previous = this.db.prepare("SELECT payload FROM jobs WHERE id = ?").get(job.id) as { payload: string } | undefined;
        if (previous && JSON.parse(previous.payload).projectID !== id) throw new Error("Portable job ID belongs to another local project.");
        this.db.prepare("INSERT INTO jobs VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload").run(job.id, id, JSON.stringify(job));
      }
      for (const item of imported.continuation.submissions) {
        const previous = this.db.prepare("SELECT payload FROM submissions WHERE id = ?").get(item.id) as { payload: string } | undefined;
        if (previous && JSON.parse(previous.payload).projectID !== id) throw new Error("Portable submission ID belongs to another local project.");
        this.db.prepare("INSERT INTO submissions VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload").run(item.id, id, JSON.stringify(item));
      }
      this.db.prepare("INSERT INTO workspaces(project_id,path_key,payload,dirty) VALUES (?, ?, ?, 0) ON CONFLICT(project_id) DO UPDATE SET path_key=excluded.path_key,payload=excluded.payload,dirty=0")
        .run(id, directoryKey(canonical), JSON.stringify(binding));
      this.pauseQueue(id, true);
      const workflow = readWorkflow(this.db, id);
      if (workflow.enabled) {
        workflow.paused = true; workflow.phase = "paused"; workflow.settingsVersion++;
        workflow.message = "Shared checkpoint adopted. Continue specification explicitly before running coordinated model calls.";
        delete workflow.owner; delete workflow.leaseUntil; saveWorkflow(this.db, id, workflow);
      }
    }).immediate();
    return this.get(id);
  }

  private assertWorkspaceIdle(id: string) {
    this.assertNoExecution(id);
    if (this.discoveryActive(id) || this.workflowBusy(id)) throw new OperationConflictError(discoveryBlockReason);
    const row = this.db.prepare("SELECT lease_until FROM workspaces WHERE project_id = ?").get(id) as { lease_until: number | null } | undefined;
    if ((row?.lease_until ?? 0) > Date.now()) throw new Error("Workspace is saving. Retry shortly.");
  }

  disconnectWorkspace(id: string, expectedRevision: number) {
    this.db.transaction(() => {
      if (this.get(id).revision !== expectedRevision) throw new StaleRevisionError();
      this.assertWorkspaceIdle(id);
      this.db.prepare("DELETE FROM workspaces WHERE project_id = ?").run(id);
    }).immediate();
  }

  syncWorkspace(id: string): Workspace | null {
    // Workers checkpoint immediately in SQLite. Do not repeatedly rebuild the
    // portable evidence set while a scan/discovery/implementation request owns it.
    if (this.deferredWorkspaceSync.has(id) || this.db.inTransaction || this.executionActive(id) || this.discoveryActive(id)) return this.workspace(id);
    if (this.options.publication === "background" && this.path !== ":memory:") {
      if (this.db.prepare("SELECT 1 FROM workspaces WHERE project_id = ? AND dirty = 1").get(id)) this.scheduleWorkspacePublication(id);
      return this.workspace(id);
    }
    const owner = this.options.publicationOwner ?? randomUUID();
    const acquired = this.db.prepare("UPDATE workspaces SET owner = ?, lease_until = ? WHERE project_id = ? AND (owner IS NULL OR lease_until <= ?)")
      .run(owner, Date.now() + 300_000, id, Date.now()).changes;
    if (!acquired) return this.workspace(id);
    const binding = this.workspace(id)!;
    const generation = (this.db.prepare("SELECT publication_version AS version FROM workspaces WHERE project_id = ?").get(id) as { version: number }).version;
    const publicationStarted = performance.now();
    let publicationMetrics: Workspace["publicationMetrics"];
    let stagedContinuation: StagedContinuation | undefined;
    let earlyStage: ReturnType<typeof createContinuationStage> | undefined;
    const stagedArtifacts: Record<string, StagedArtifact> = {};
    try {
      if ((binding.formatVersion ?? 1) > 3) throw new Error("Workspace conflict: unsupported future workspace format. Upgrade the app; files were not overwritten.");
      checkWorkspace(binding);
      const directory = migrateWorkspaceDirectory(binding.path);
      // Bounded recovery of old, unowned crash debris. Large historical backlogs
      // can be previewed and removed with the explicit cleanup command.
      try { cleanWorkspaceTemps(directory, { apply: true, maxEntries: 512 }); } catch { /* Best effort only. */ }
      const project = this.get(id);
      const storedRevision = this.db.prepare("SELECT revision FROM projects WHERE id = ?").get(id) as { revision: number };
      if (storedRevision.revision !== project.revision) throw new Error("Workspace snapshot changed before publication. Retry from the saved project revision.");
      if (binding.status === "saved" && binding.savedRevision === project.revision && binding.formatVersion === 3) return binding;
      const metrics: NonNullable<Workspace["publicationMetrics"]> = publicationMetrics = binding.publicationMetrics = { format: 1, revision: project.revision };
      const phase = (phase: PublicationProgress["phase"]) => this.options.publicationProgress?.({ projectID: id, revision: project.revision, phase, heapUsedBytes: getHeapStatistics().used_heap_size });
      phase("history");
      let started = performance.now();
      const shared = new PublicationObjects();
      const jobs = this.publicationJobs(id, shared), submissions = this.submissions(id);
      metrics.historyObjects = { ...shared.profile };
      metrics.historyMs = performance.now() - started; started = performance.now();
      metrics.continuationProfile = { selectionMs: 0, snapshotReadMs: 0, deltaMs: 0,
        serializedRecords: 0, digestComputations: 0, digestHits: 0, snapshotCache: snapshotCacheProfile() };
      const historicalRecords = createPortableSnapshotReader(this.db, id, (revision) => this.get(id, revision), this.db,
        metrics.continuationProfile.snapshotCache);
      let consumedShape: ReturnType<typeof portableStateShape> | undefined, stagedJobs = 0;
      phase("continuation");
      let continuation: ReturnType<typeof continuationState> | undefined = continuationState(project, jobs, submissions, (revision) => this.get(id, revision),
        historicalRecords,
        (revision) => readRefinementEvidence(this.db, id, revision), metrics.continuationProfile,
        { transferJobs: true, releaseHistory: () => shared.clear(), consumeJobs: retained => {
          const partial = { formatVersion: 1 as const, jobs: retained, submissions: [], snapshots: {}, objects: {} };
          if (!retained.length || !transferPublicationContinuation(partial)) return false;
          consumedShape = portableStateShape(project, emptyExecution(), partial);
          stagedJobs = retained.length;
          earlyStage = createContinuationStage(directory, undefined, owner);
          earlyStage.append("jobs", retained, true);
          return true;
        }, consumeObjects: (objects, shape) => {
          if (!earlyStage) throw new Error("Continuation object staging requires consumed job ownership.");
          if (!consumedShape || shape.formatVersion > consumedShape.formatVersion) consumedShape = shape;
          earlyStage.append("objects", objects, true);
        } });
      // These are private publication inputs, not store-owned records. The
      // continuation now owns everything selected for export. Release discarded
      // jobs and encoded lookup caches before staging/rendering grows its buffers.
      jobs.length = 0; submissions.length = 0; shared.clear(); historicalRecords.clear();
      metrics.continuationMs = performance.now() - started; started = performance.now();
      metrics.selectedJobs = stagedJobs + continuation.jobs.length; metrics.snapshots = Object.keys(continuation.snapshots).length;
      const execution = this.execution(id);
      // Format/feature detection needs the intact graph; rendering does not.
      const transfer = transferPublicationContinuation(continuation), multipart = !!earlyStage || transfer;
      stagedArtifacts["execution.json"] = stageJSON(directory, { formatVersion: 1, execution: portableExecution(execution) }, portableArtifactLimit, owner);
      const preparedPortableFiles = portableFiles(project, execution, continuation, true, consumedShape, multipart, true);
      phase("continuation-staging");
      if (earlyStage) {
        earlyStage.append("submissions", continuation.submissions, true);
        earlyStage.append("snapshots", continuation.snapshots, true);
        earlyStage.append("objects", continuation.objects, true);
        stagedContinuation = earlyStage.finish(); earlyStage = undefined;
      } else stagedContinuation = stageContinuation(directory, continuation, undefined, undefined, transfer, owner);
      const parts = Object.entries(stagedContinuation.parts ?? {});
      const continuationBytes = stagedContinuation.bytes + parts.reduce((sum, [, part]) => sum + part.bytes, 0);
      metrics.continuationBytes = continuationBytes;
      // The bytes and their hashes are now durable in private staged files. Only
      // small format/state metadata is needed to render the remaining artifacts.
      // Do not pin every historical receipt/snapshot while creating those strings.
      continuation = undefined;
      phase("workspace-render");
      const files = renderWorkspace(project, execution, undefined, stagedContinuation, preparedPortableFiles, multipart, stagedArtifacts);
      const names = [...Object.keys(files), ...Object.keys(stagedArtifacts), "continuation.json", ...parts.map(([name]) => name)];
      const hashes = { ...Object.fromEntries(Object.entries(files).map(([name, content]) => [name, hash(content)])), "continuation.json": stagedContinuation.hash,
         ...Object.fromEntries(parts.map(([name, part]) => [name, part.hash])),
         ...Object.fromEntries(Object.entries(stagedArtifacts).map(([name, part]) => [name, part.hash])) };
      const sizes = [...Object.values(files).map(content => Buffer.byteLength(content, "utf8")), ...Object.values(stagedArtifacts).map(part => part.bytes)];
      metrics.artifactBytes = sizes.reduce((sum, bytes) => sum + bytes, continuationBytes);
      if (sizes.some(bytes => bytes > portableArtifactLimit) || metrics.artifactBytes > portableProjectLimit
        || names.length > 20000 || Buffer.byteLength(files["manifest.json"]!, "utf8") > 4 * 1024 * 1024)
        throw new Error("Portable project exceeds supported import size bounds. SQLite work is retained; no managed files were replaced.");
      metrics.renderMs = performance.now() - started; started = performance.now();
      // Worker computation can overlap newer decisions or same-revision job
      // checkpoints. Never publish a mixed snapshot or clear their pending save.
      const current = this.db.prepare("SELECT publication_version AS version, owner, lease_until AS lease FROM workspaces WHERE project_id = ?").get(id) as { version: number; owner: string; lease: number } | undefined;
      if (!current || current.owner !== owner || current.lease <= Date.now()) throw new Error("Workspace publication lease changed or expired. Saved decisions remain in SQLite.");
      if (current.version !== generation || this.projectRevision(id) !== project.revision) return this.workspace(id);
      checkWorkspace(binding, names);
      phase("files");
      binding.pendingRemovals = [...new Set([...Object.keys(binding.hashes), ...Object.keys(binding.pendingHashes)])].filter((name) => !names.includes(name));
      // Retain every recognized intermediate write until the whole publication succeeds.
      for (const [name, digest] of Object.entries(hashes)) binding.pendingHashes[name] = [...new Set([...(binding.pendingHashes[name] ?? []), digest])];
      binding.status = "pending"; binding.diagnostic = null;
      // Commit the intended hashes before touching files: partial writes can be recovered.
       if (!this.db.prepare("UPDATE workspaces SET payload = ? WHERE project_id = ? AND owner = ? AND publication_version = ?")
         .run(JSON.stringify(binding), id, owner, generation).changes) return this.workspace(id);
      publishWorkspace(directory, files, binding.pendingRemovals, stagedContinuation, stagedArtifacts);
      metrics.filesMs = performance.now() - started;
      binding.hashes = hashes; binding.pendingHashes = {};
      binding.pendingRemovals = []; binding.formatVersion = 3;
      binding.portableBase ??= portableDigest(JSON.parse(files["manifest.json"]!).hashes);
      binding.savedRevision = project.revision; binding.status = "saved";
      metrics.elapsedMs = performance.now() - publicationStarted;
      this.db.prepare("UPDATE workspaces SET payload = ?, dirty = 0 WHERE project_id = ? AND owner = ? AND publication_version = ? AND (SELECT revision FROM projects WHERE id = ?) = ?")
        .run(JSON.stringify(binding), id, owner, generation, id, project.revision);
    } catch (error) {
      const current = this.db.prepare("SELECT publication_version AS version FROM workspaces WHERE project_id = ?").get(id) as { version: number } | undefined;
      if (current && current.version !== generation) return this.workspace(id);
      if (publicationMetrics) publicationMetrics.elapsedMs = performance.now() - publicationStarted;
      // An unfinished continuation profile is not a complete phase measurement.
      if (publicationMetrics?.continuationMs === undefined) delete publicationMetrics?.continuationProfile;
      const message = error instanceof Error ? error.message : "Workspace save failed.";
      binding.status = message.includes("Workspace conflict:") ? "conflict" : "unavailable";
      binding.diagnostic = message;
      this.db.prepare("UPDATE workspaces SET payload = ?, dirty = 1 WHERE project_id = ? AND owner = ?").run(JSON.stringify(binding), id, owner);
    } finally {
      // Temporary cleanup must never strand the publication lease or turn a
      // committed manifest into a failed save. Unreferenced temps are not authority.
      try { discardContinuation(stagedContinuation); } catch { /* A locked temp may remain after an OS/process failure. */ }
      try { earlyStage?.discard(); } catch { /* Preserve the original failure; owned debris is reclaimable. */ }
      for (const artifact of Object.values(stagedArtifacts)) try { discardStaged(artifact); } catch { /* Reclaim only owned staging files. */ }
      this.db.prepare("UPDATE workspaces SET owner = NULL, lease_until = NULL WHERE project_id = ? AND owner = ?").run(id, owner);
      if (binding.status === "saved" && this.workspace(id)?.status === "pending") {
        // Another process may have committed a newer revision during publication.
        if (this.options.publication !== "manual") queueMicrotask(() => { if (this.db.open) this.syncWorkspaces(); });
      }
    }
    return this.workspace(id);
  }

  /** SQLite checkpoints remain immediate; publish the accumulated portable view
   * once at the end of an owned continuous action, including pause/failure. */
  deferWorkspacePublication(id: string) {
    this.projectRevision(id);
    this.deferredWorkspaceSync.set(id, (this.deferredWorkspaceSync.get(id) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const remaining = (this.deferredWorkspaceSync.get(id) ?? 1) - 1;
      if (remaining) this.deferredWorkspaceSync.set(id, remaining);
      else { this.deferredWorkspaceSync.delete(id); if (this.db.open) this.syncWorkspace(id); }
    };
  }

  syncWorkspaces() {
    if (this.db.inTransaction) return;
    for (const row of this.db.prepare("SELECT project_id FROM workspaces WHERE dirty = 1 AND json_extract(payload, '$.status') NOT IN ('unavailable', 'conflict')").all() as Array<{ project_id: string }>) this.syncWorkspace(row.project_id);
  }

  workspaceTemporaryDirectories() {
    const directories: string[] = [];
    // Read only binding paths, not project/checkpoint graphs. Include clean and
    // failed workspaces: housekeeping must not depend on retrying publication.
    for (const row of this.db.prepare("SELECT json_extract(payload, '$.path') AS path FROM workspaces").all() as { path: string }[]) {
      try { directories.push(managedDirectory(row.path)); } catch { /* Offline/conflicting binding. */ }
    }
    return directories;
  }

  setImplementation(id: string, revision: number, requirementID: string, raw: unknown) {
    const input = z.object({ status: z.enum(["not-started", "in-progress", "blocked", "implemented", "verified"]), notes: z.string().max(12000), evidence: z.string().max(12000) }).strict().parse(raw);
    if (input.status === "verified" && !input.evidence.trim()) throw new Error("Record verification evidence before marking a requirement verified.");
    return this.mutate(id, revision, "Human updated implementation progress", (project) => {
      const requirement = project.requirements.find((r) => r.id === requirementID);
      if (!requirement) throw new Error("Requirement not found.");
      const item = { requirementID, ...input, requirementFingerprint: requirementFingerprint(requirement), updatedAt: new Date().toISOString() };
      const index = project.implementation.findIndex((r) => r.requirementID === requirementID);
      if (index < 0) project.implementation.push(item); else project.implementation[index] = item;
    });
  }

  submissions(id: string): Submission[] {
    return (this.db.prepare("SELECT payload FROM submissions WHERE project_id = ? ORDER BY rowid").all(id) as Array<{ payload: string }>)
      .map((row) => readStoredSubmission(row.payload));
  }

  /** The wake-up loop must not parse every project's specification on each tick. */
  automaticQueueProjects(): string[] {
    return (this.db.prepare(`SELECT DISTINCT s.project_id FROM submissions s
      LEFT JOIN queue_state q ON q.project_id = s.project_id
      LEFT JOIN processing_policy p ON p.project_id = s.project_id
      WHERE COALESCE(q.paused, 0) = 0 AND COALESCE(json_extract(p.payload, '$.mode'), 'legacy') = 'legacy' AND json_extract(s.payload, '$.auto') = 1
        AND json_extract(s.payload, '$.status') IN ('queued', 'saved')`).all() as { project_id: string }[])
      .map((row) => row.project_id);
  }

  queuePaused(id: string): boolean {
    return !!(this.db.prepare("SELECT paused FROM queue_state WHERE project_id = ?").get(id) as { paused: number } | undefined)?.paused;
  }

  pauseQueue(id: string, paused: boolean) {
    this.db.prepare("INSERT INTO queue_state VALUES (?, ?) ON CONFLICT(project_id) DO UPDATE SET paused = excluded.paused").run(id, Number(paused));
  }

  archiveReviewAttempt(id: string, expectedRevision: number, submissionID: string): Submission {
    return this.db.transaction(() => {
      if (this.get(id).revision !== expectedRevision) throw new StaleRevisionError();
      const item = this.submissions(id).find((s) => s.id === submissionID);
      if (!item || item.input.type !== "review" || item.applied || !item.conflict || item.overlapFollowup?.state === "pending") throw new Error("Only an unapplied conflicting review attempt can be archived. Applied decisions and unfinished follow-up must be resolved.");
      if (item.status === "superseded" && item.archivedAt) return item;
      if (item.status !== "needs-attention") throw new Error("This review attempt changed. Refresh before archiving it.");
      item.status = "superseded";
      item.archivedAt = new Date().toISOString();
      this.saveSubmission(item);
      return item;
    }).immediate();
  }

  dismissReviewAttempts(id: string, expectedRevision: number, requirementID: string, submissionIDs: string[]): Submission[] {
    return this.db.transaction(() => {
      if (this.get(id).revision !== expectedRevision) throw new StaleRevisionError();
      const ids = z.array(z.string().min(1).max(200)).min(1).max(reviewAttemptBatchLimit).parse(submissionIDs);
      if (new Set(ids).size !== ids.length) throw new Error("Duplicate attempt IDs.");
      const saved = new Map(this.submissions(id).map((s) => [s.id, s]));
      const items = ids.map((key) => {
        const item = saved.get(key);
        if (!item || item.input.type !== "review" || item.input.requirementID !== requirementID
          || item.applied || !item.conflict || item.overlapFollowup?.state === "pending"
          || !(dismissibleReviewAttempt(item) || item.status === "superseded" && item.archivedAt)) {
          throw new Error("These attempts changed. Refresh before dismissing them. Applied decisions and unfinished processing cannot be dismissed.");
        }
        return item;
      });
      const archivedAt = new Date().toISOString();
      for (const item of items) {
        if (item.status === "superseded") continue;
        item.status = "superseded"; item.archivedAt = archivedAt;
        this.saveSubmission(item);
      }
      return items;
    }).immediate();
  }

  restoreReviewAttempts(id: string, expectedRevision: number, requirementID: string, attempts: { submissionID: string; archivedAt: string }[]): Submission[] {
    return this.db.transaction(() => {
      if (this.get(id).revision !== expectedRevision) throw new StaleRevisionError();
      const input = z.array(z.object({ submissionID: z.string().min(1).max(200), archivedAt: z.string().datetime() }).strict()).min(1).max(reviewAttemptBatchLimit).parse(attempts);
      if (new Set(input.map((s) => s.submissionID)).size !== input.length) throw new Error("Duplicate attempt IDs.");
      const saved = new Map(this.submissions(id).map((s) => [s.id, s]));
      const items = input.map(({ submissionID, archivedAt }) => {
        const item = saved.get(submissionID);
        if (!item || item.input.type !== "review" || item.input.requirementID !== requirementID
          || item.applied || !item.conflict || item.overlapFollowup?.state === "pending"
          || !(item.status === "superseded" && item.archivedAt === archivedAt || dismissibleReviewAttempt(item) && !item.archivedAt)) {
          throw new Error("These attempts changed. Refresh before undoing the dismissal.");
        }
        return item;
      });
      for (const item of items) {
        if (!item.archivedAt) continue;
        item.status = "needs-attention"; delete item.archivedAt;
        this.saveSubmission(item);
      }
      return items;
    }).immediate();
  }

  saveSubmission(item: Submission) {
    if (item.resolutions !== undefined) {
      z.array(savedResponseResolutionSchema).max(64).parse(item.resolutions);
      if (Buffer.byteLength(JSON.stringify(item.resolutions)) > 2097152)
        throw new OperationConflictError("This saved response has reached its decision-history size limit. Original decisions were retained.");
    }
    if (item.answerScope !== undefined) {
      answerScopeSchema.parse(item.answerScope);
      if (item.input.type !== "answer" || item.input.questionID !== item.answerScope.questionID) throw new Error("Answer scope does not match its input.");
    }
    if (item.input.type === "review") reviewActionSchema.parse(item.input.action);
    if (item.appliedRevision !== undefined) z.number().int().min(2).parse(item.appliedRevision);
    if (item.decisionBasis !== undefined) decisionBasisSchema.parse(item.decisionBasis);
    if (item.overlapFollowup !== undefined) overlapFollowupSchema.parse(item.overlapFollowup);
    this.db.transaction(() => {
      this.db.prepare("UPDATE submissions SET payload = ? WHERE id = ? AND project_id = ?").run(JSON.stringify(item), item.id, item.projectID);
      this.db.prepare("UPDATE workspaces SET dirty = 1 WHERE project_id = ?").run(item.projectID);
      if (item.status === "needs-attention") {
        const project = this.get(item.projectID), entry = submissionActivity(item, project);
        if (entry) saveActivity(this.db, item.projectID, { ...entry, revision: entry.revision ?? project.revision, at: new Date().toISOString(), atLabel: "Recorded" });
      }
    })();
  }

  /** Follow-up workers cannot overwrite a newer worker's checkpoint after lease loss. */
  saveOverlapSubmission(item: Submission, expectedJobID: string | undefined): boolean {
    return this.db.transaction(() => {
      const current = this.submissions(item.projectID).find((s) => s.id === item.id);
      if (!current?.overlapFollowup || current.jobID !== expectedJobID
        || current.overlapFollowup.discoveryJobID !== item.overlapFollowup?.discoveryJobID
        || current.status === "completed" && item.status !== "completed") return false;
      this.saveSubmission(item);
      return true;
    }).immediate();
  }

  private answerMatches(id: string, project: Project, input: Extract<Submission["input"], { type: "answer" }>) {
    const current = project.questions.find((q) => q.id === input.questionID);
    if (!current || current.status === "retired" || current.text !== input.questionText || (current.sourceID ?? null) !== input.sourceID) return false;
    const fingerprint = questionReviewFingerprint(current);
    if (input.fingerprint !== undefined && input.fingerprint !== fingerprint) return false;
    if (input.reviewedRevision !== undefined) {
      const reviewed = this.get(id, input.reviewedRevision).questions.find((q) => q.id === input.questionID);
      if (!reviewed || questionReviewFingerprint(reviewed) !== fingerprint) return false;
    }
    return true;
  }

  enqueue(id: string, raw: unknown): Submission {
    return this.enqueueSubmission(id, raw).item;
  }

  /** Dispatchers need to distinguish a new durable save from an acknowledged
   * duplicate without another history read or changing the saved payload. */
  enqueueSubmission(id: string, raw: unknown): { item: Submission; created: boolean } {
    const input = submissionSchema.parse(raw);
    return this.db.transaction(() => {
      const existing = this.db.prepare("SELECT payload FROM submissions WHERE id = ?").get(input.id) as { payload: string } | undefined;
      if (existing) {
        const item = readStoredSubmission(existing.payload);
        if (item.projectID !== id || JSON.stringify(item.input) !== JSON.stringify(input.input) || item.auto !== input.auto || item.research !== input.research || item.replaces !== input.replaces) throw new Error("Submission ID already used for a different response.");
        return { item, created: false };
      }
      const project = this.get(id);
      if (input.input.type === "answer") {
        // Compare the exact question and previous answer, not an unrelated project revision.
        if (!this.answerMatches(id, project, input.input)) throw new StaleRevisionError();
      } else if (input.input.type === "review") {
        const response = input.input;
        const current = project.requirements.find((r) => r.id === response.requirementID);
        if (!current || reviewFingerprint(current) !== response.fingerprint || current.statement !== response.requirementText) throw new StaleRevisionError();
        if (response.action === "changes-requested" && current.status === "rejected") throw new Error("Request changes on an active requirement, not a rejected record.");
        if (this.submissions(id).some((s) => s.input.type === "review" && s.input.requirementID === current.id && ["queued", "saved", "processing"].includes(s.status))) throw new Error("This requirement already has a pending review.");
      } else {
        const note = input.input;
        if (!project.epics.some((e) => e.id === note.epicID && !e.archived)) throw new Error("Note epic does not exist.");
      }
      if (input.replaces) {
        const previous = this.submissions(id).find((item) => item.id === input.replaces);
        if (!previous || previous.applied || previous.status !== "queued" || previous.input.type !== "answer" || input.input.type !== "answer" || previous.input.questionID !== input.input.questionID) {
          throw new Error("That waiting answer has already changed or started processing. Refresh and edit the current answer.");
        }
        previous.status = "superseded"; previous.conflict = true;
        previous.diagnostic = "Replaced by a corrected waiting answer. Retained for history; this response will not be processed.";
        this.saveSubmission(previous);
      }
      const item: Submission = { ...input, projectID: id, status: "queued", applied: false, submittedAt: new Date().toISOString() };
      if (item.input.type === "answer") {
        const scope = captureAnswerScope(project, item.input.questionID);
        if (scope) item.answerScope = scope;
      }
      if (input.input.type === "review") {
        const response = input.input;
        const reviewed = response.reviewedRevision === undefined ? project : this.get(id, response.reviewedRevision);
        item.decisionBasis = { format: 1, contextKey: decisionContextKey(reviewed, [response.requirementID]) };
        const availability = decisionAvailability(project, [response.requirementID], this.submissions(id), [], { contextKey: item.decisionBasis.contextKey, action: response.action });
        if (availability.state !== "ready") {
          item.status = "needs-attention"; item.conflict = true;
          item.diagnostic = `${availability.reason} ${response.action === "changes-requested" ? "Your change request was retained without applying feedback or an approval/rejection." : "Your review and note were retained, but the decision was not applied."} Resubmit after reviewing the updated information.`;
        }
      }
      this.db.prepare("INSERT INTO submissions VALUES (?, ?, ?)").run(item.id, id, JSON.stringify(item));
      this.db.prepare("UPDATE workspaces SET dirty = 1 WHERE project_id = ?").run(id);
      if (item.status === "needs-attention") this.saveSubmission(item);
      return { item, created: true };
    }).immediate();
  }

  applyQueued(id: string, submissionIDs?: string[]): Submission[] {
    return this.db.transaction(() => {
      this.assertNoExecution(id);
      if (this.discoveryActive(id)) throw new OperationConflictError(discoveryBlockReason);
      const selected = (item: Submission) => !submissionIDs || submissionIDs.includes(item.id);
      for (const item of this.submissions(id).filter((s) => s.status === "queued" && selected(s))) {
        if (item.applied) { item.status = "saved"; this.saveSubmission(item); continue; }
        const project = this.get(id);
        const input = item.input;
        if (input.type === "answer") {
          if (!this.answerMatches(id, project, input) || item.answerScope && !answerScopeMatches(project, item.answerScope)) {
            item.status = "needs-attention"; item.diagnostic = "Question or previous answer changed. Review this response and resubmit against the current question.";
            this.saveSubmission(item); continue;
          }
          const updated = this.answer(id, project.revision, input.questionID, input.answer, item.answerScope);
          item.appliedSourceID = updated.questions.find((q) => q.id === input.questionID)!.sourceID!;
          item.appliedRevision = updated.revision;
        } else if (input.type === "review") {
          const current = project.requirements.find((r) => r.id === input.requirementID);
          if (!current || reviewFingerprint(current) !== input.fingerprint) {
            item.status = "needs-attention"; item.conflict = true; item.diagnostic = "Requirement changed. Review the current wording and resubmit; your original response and feedback are retained.";
            this.saveSubmission(item); continue;
          }
          const availability = decisionAvailability(project, [input.requirementID], this.submissions(id), [], { excludeSubmissionID: item.id, contextKey: item.decisionBasis?.contextKey, action: input.action });
          if (availability.state !== "ready") {
            item.status = "needs-attention"; item.conflict = true;
            item.diagnostic = `${availability.reason} ${input.action === "changes-requested" ? "Your change request was retained without applying feedback or an approval/rejection." : "Your review and note were retained, but the decision was not applied."} Resubmit after reviewing the updated information.`;
            this.saveSubmission(item); continue;
          }
          const updated = input.action === "changes-requested"
            ? this.applyChangeRequest(id, project.revision, input.requirementID, input.note, item.id)
            : this.applyReview(id, project.revision, input.requirementID, input.action, input.note, item.id);
          item.appliedSourceID = updated.sources.at(-1)!.id;
          item.appliedRevision = updated.revision;
        } else {
          if (!project.epics.some((e) => e.id === input.epicID && !e.archived)) {
            item.status = "needs-attention"; item.diagnostic = "The note's project area changed. Review and resubmit the note.";
            this.saveSubmission(item); continue;
          }
          const updated = this.note(id, project.revision, input.text, input.epicID);
          item.appliedSourceID = updated.sources.at(-1)!.id;
          item.appliedRevision = updated.revision;
        }
        item.applied = true; item.status = "saved"; this.saveSubmission(item);
      }
      return this.submissions(id).filter((s) => s.status === "saved" && selected(s));
    }).immediate();
  }

  create(name: string, idea: string, selection: ModelSelection, origin?: Project["origin"]): Project {
    if (!idea.trim() || idea.length > 12000) throw new Error("Idea must contain 1–12000 characters.");
    const project = projectSchema.parse({
      id: randomUUID(), name, revision: 1, model: modelSelection.parse(selection),
      sources: [{ id: randomUUID(), kind: origin && !origin.descriptionEdited ? "workspace" : "initial", text: idea }], questions: [], requirements: [],
      ...(origin ? { origin } : {}),
      summary: "", goals: [], actors: [], assumptions: [],
    });
    this.db.transaction(() => {
      this.db.prepare("INSERT INTO projects VALUES (?, ?, ?)").run(project.id, 1, JSON.stringify(project));
      this.record(project, origin ? "Existing project created; folder suggestions and original input provenance retained" : "Project created; original human idea preserved");
    }).immediate();
    return project;
  }

  get(id: string, revision?: number): Project {
    const row = (revision === undefined
      ? this.db.prepare("SELECT payload FROM projects WHERE id = ?").get(id)
      : this.db.prepare("SELECT payload FROM revision_documents WHERE project_id = ? AND revision = ?").get(id, revision)) as { payload: string } | undefined;
    if (!row) throw new Error("Project or revision not found.");
    const project = projectSchema.parse(JSON.parse(row.payload));
    // Lazy forward projection from the original saved assessment snapshot. Never
    // fingerprint today's decisions as though an old model had reviewed them.
    // History remains byte-for-byte unchanged; the next ordinary write persists
    // this additive basis. Missing historical snapshots stay conservatively stale.
    for (const assessment of project.assessments) if (!assessment.inputBasis) {
      const original = assessment.atRevision === project.revision ? project : (() => {
        const saved = this.db.prepare("SELECT payload FROM revision_documents WHERE project_id = ? AND revision = ?").get(id, assessment.atRevision) as { payload: string } | undefined;
        return saved ? projectSchema.parse(JSON.parse(saved.payload)) : undefined;
      })();
      const savedAssessment = original?.assessments.find((a) => a.epicID === assessment.epicID);
      if (original && savedAssessment && JSON.stringify({ ...savedAssessment, inputBasis: undefined }) === JSON.stringify({ ...assessment, inputBasis: undefined })) {
        assessment.inputBasis = { format: 1, key: definitionInputKey(original, assessment.epicID, definitionAssessmentEvidenceIDs(assessment)) };
      }
    }
    return project;
  }

  list(): Array<{ id: string; name: string; revision: number }> {
    // Listing projects is navigation metadata, not a request for every project's
    // requirements/refinements/history. Full validation stays on project reads.
    const entry = projectFields.pick({ id: true, name: true, revision: true });
    return this.db.prepare(`SELECT json_extract(payload, '$.id') AS id, json_extract(payload, '$.name') AS name,
      json_extract(payload, '$.revision') AS revision FROM projects ORDER BY rowid DESC`).all().map(row => entry.parse(row));
  }

  private record(project: Project, reason: string) {
    const previous = this.db.prepare("SELECT payload FROM revision_documents WHERE project_id = ? ORDER BY revision DESC LIMIT 1").get(project.id) as { payload: string } | undefined;
    this.db.prepare("INSERT INTO revisions VALUES (?, ?, ?, ?)").run(project.id, project.revision, reason, encodeRevision(this.db, JSON.stringify(project)));
    saveActivity(this.db, project.id, { ...revisionActivity(project, previous ? projectSchema.parse(JSON.parse(previous.payload)) : undefined, reason), at: new Date().toISOString(), atLabel: "Recorded" });
    this.db.prepare("UPDATE workspaces SET dirty = 1 WHERE project_id = ?").run(project.id);
    // Nested queue/job transactions must commit before filesystem publication.
    queueMicrotask(() => { if (this.db.open) this.syncWorkspaces(); });
  }

  history(id: string) {
    this.get(id);
    return this.db.prepare("SELECT revision, reason FROM revisions WHERE project_id = ? ORDER BY revision DESC").all(id) as Array<{ revision: number; reason: string }>;
  }

  activity(id: string, query: ActivityQuery = {}) {
    this.get(id);
    return this.db.transaction(() => activityPage(this.db, id, query))();
  }

  activityHead(id: string) {
    return { latest: (this.db.prepare("SELECT COALESCE(MAX(sequence), 0) AS latest FROM project_activity WHERE project_id = ?").get(id) as { latest: number }).latest };
  }

  latestSpecificationChange(id: string, revision = this.projectRevision(id)) {
    return latestSpecificationChange(this.db, id, revision);
  }

  private progressComparisons = new ProgressComparisons();
  progressComparison(id: string, revision: number) {
    if (this.projectRevision(id) !== revision) throw new StaleRevisionError();
    const cached = this.progressComparisons.cached(id, revision);
    if (cached) return cached;
    // Counts need no legacy assessment-freshness projection. Decode the current
    // snapshot once, without get() reopening older per-area evidence snapshots.
    const row = this.db.prepare("SELECT payload FROM projects WHERE id = ?").get(id) as { payload: string } | undefined;
    if (!row) throw new Error("Project not found.");
    const project = projectSchema.parse(JSON.parse(row.payload));
    if (project.id !== id) throw new Error("Progress project identity is inconsistent.");
    if (project.revision !== revision) throw new StaleRevisionError();
    return this.progressComparisons.read(this.db, project);
  }

  private assessmentRecoveryBlocker(id: string, current?: Project): string | null {
    if (this.executionActive(id) || this.executionExpired(id) || this.workflowBusy(id)
      || this.db.prepare(`SELECT 1 FROM jobs WHERE project_id = ? AND json_extract(payload, '$.helpRequest') IS NULL
        AND json_extract(payload, '$.status') IN ('pending', 'running') LIMIT 1`).get(id)) return "Wait for active work to finish or stop it before restoring assessment history. Saved workers and leases were not changed.";
    const workflow = this.workflow(id);
    if (workflow.enabled && !workflow.paused) return "Pause the specification workflow before restoring. Recovery does not grant or spend its remaining AI allowance.";
    const maintenance = this.maintenance(id);
    if (maintenance.enabled && !maintenance.paused) return "Pause automatic definition updates before restoring. Recovery never enables or resumes maintenance.";
    const project = current ?? this.get(id), submissions = this.submissions(id), resolved = resolvedReviewAttempts(project, submissions);
    if (submissions.some((s) => !s.archivedAt && !resolved.has(s.id) && ["queued", "saved", "processing", "needs-attention"].includes(s.status))) return "Process or resolve unfinished saved input before restoring assessment history. Do not resubmit the same answers.";
    this.execution(id); // Reject unsupported saved evidence/certificate formats before offering apply.
    return null;
  }

  previewAssessmentRecovery(id: string, epicID: string, beforeRevision?: number) {
    const project = this.get(id);
    return previewAssessmentHistory(this.db, project, epicID, beforeRevision, this.assessmentRecoveryBlocker(id));
  }

  restoreAssessmentHistory(id: string, revision: number, selection: AssessmentHistorySelection) {
    return this.mutate(id, revision, `Human restored saved definition assessment from revision ${selection.sourceRevision}`, (project) => {
      const blocker = this.assessmentRecoveryBlocker(id);
      if (blocker) throw new OperationConflictError(blocker);
      const before = structuredClone(project);
      const { assessment, candidate } = selectedHistoricalAssessment(this.db, project, selection);
      project.assessments.push(assessment);
      project.roundChanges = [`Restored original definition findings for ${selection.epicID} from saved revision ${selection.sourceRevision}. Original assessment revision: ${assessment.atRevision}. ${candidate.freshness === "current" ? "Original evidence matches current inputs; findings can still contain gaps." : "Dated findings remain outdated and need a current review."} No AI calls, approvals or coding were started.`];
      const execution = this.execution(id);
      if (definitionRevisionCurrent(before, execution.definitionRevision)) execution.definitionRevision = extendDefinitionRevision(before, { ...project, revision: project.revision + 1 }, execution);
      else execution.recoveryRevision = extendRecoveryRevision(before, { ...project, revision: project.revision + 1 }, execution.recoveryRevision);
      // Nested savepoint and outer revision publication commit/rollback together.
      // Original plan/run revisions, evidence and attempts are never rebased.
      this.saveExecution(id, execution, undefined, { revision });
    });
  }

  note(id: string, revision: number, text: string, epicID = "project") {
    const input = answerSchema.parse({ kind: "answer", text });
    return this.mutate(id, revision, "Human added project information", (project) => {
      if (!project.epics.some((item) => item.id === epicID && !item.archived)) throw new Error("Note epic does not exist.");
      project.sources.push({ id: randomUUID(), kind: "note", text: input.text, epicID });
    });
  }

  organize(id: string, revision: number, operations: Organization[]) {
    return this.mutate(id, revision, "Human organized project areas", (project) => organize(project, operations));
  }

  /** Metadata/evidence inspection only. Oversize or unverifiable candidates remain
   * advisory; they neither start a model call nor block specification readiness. */
  automaticOrganizationCandidate(id: string, resumeJobIDs: string[] = []) {
    const project = this.get(id);
    for (const epic of project.epics.filter(e => !e.archived && !["project", "inbox"].includes(e.id))) {
      if (!organizationSize(project, epic.id).candidate) continue;
      try {
        const material = organizationMaterials(project, epic.id), schedulingKey = organizationSchedulingKey(project, epic.id);
        let deferred = false;
        for (const row of this.db.prepare(`SELECT payload FROM jobs WHERE project_id = ? AND json_extract(payload, '$.kind') = 'organization-check'
          AND json_extract(payload, '$.context.focusEpicID') = ? ORDER BY rowid DESC`).iterate(id, epic.id) as Iterable<{ payload: string }>) {
          const job = readStoredJob(row.payload);
          let same = job.organizationCheck!.inputKey === material.inputKey;
          if (!same) {
            try { same = organizationSchedulingKey(this.get(id, job.expectedRevision), epic.id) === schedulingKey; }
            catch { deferred = true; break; } // Missing originals grant no automatic retry authority.
          }
          if (!same) continue;
          if (job.status !== "completed" && resumeJobIDs.includes(job.id) && job.organizationCheck!.inputKey === material.inputKey
            && job.model.providerID === project.model.providerID && job.model.modelID === project.model.modelID) {
            organizationStage(project, job.organizationCheck!); return { epicID: epic.id, inputKey: material.inputKey };
          }
          deferred = true; break; // Includes keep, blocked, rejected verification and dismissed proposals.
        }
        if (deferred) continue;
        // An accepted split is already a reviewed organization choice. Do not
        // immediately split its large children again without changed evidence.
        for (const review of project.organizationReviews.filter(r => r.status === "accepted")) {
          if (!review.operations.some(op => op.type === "split" && op.destinations.some(d => d.epicID === epic.id))) continue;
          if (!review.createdAtRevision) { deferred = true; break; }
          try {
            const original = this.get(id, review.createdAtRevision); organize(original, review.operations);
            if (organizationSchedulingKey(original, epic.id) === schedulingKey) { deferred = true; break; }
          } catch { deferred = true; break; }
        }
        if (!deferred) {
          organizationStage(project, { format: 1, epicID: epic.id, inputKey: material.inputKey, reads: [], checks: [], attempts: 0 });
          return { epicID: epic.id, inputKey: material.inputKey };
        }
      } catch { /* Exact evidence or a full request does not fit: manual check remains available. */ }
    }
    return undefined;
  }

  private assertOrganizationWorkflow(id: string, epicID: string, owner?: string) {
    if (this.workflowBusy(id, owner)) throw new OperationConflictError("Another workflow owns this organization check. No request or split was authorized.");
    if (!owner) return;
    const state = this.workflow(id);
    if (state.owner !== owner || (state.leaseUntil ?? 0) <= Date.now() || !state.enabled || state.paused || !state.grant
      || !state.organizationPolicy || state.current?.kind !== "organization" || state.current.target !== epicID)
      throw new OperationConflictError("The authorized feature-organization workflow changed. Saved replies were retained; no new work was authorized.");
  }

  beginOrganizationCheck(id: string, revision: number, epicID: string, workflowOwner?: string) {
    return this.db.transaction(() => {
      const project = this.get(id);
      if (project.revision !== revision) throw new StaleRevisionError();
      this.assertNoExecution(id);
      this.assertOrganizationWorkflow(id, epicID, workflowOwner);
      if (this.discoveryActive(id) || this.workflowBusy(id, workflowOwner)) throw new OperationConflictError("Wait for active processing before checking feature organization.");
      const material = organizationMaterials(project, epicID);
      let previous: Job | undefined;
      for (const row of this.db.prepare(`SELECT payload FROM jobs WHERE project_id = ? AND json_extract(payload, '$.kind') = 'organization-check'
        AND json_extract(payload, '$.context.focusEpicID') = ? AND json_extract(payload, '$.organizationCheck.inputKey') = ? ORDER BY rowid DESC`).iterate(id, epicID, material.inputKey) as Iterable<{ payload: string }>) {
        const candidate = readStoredJob(row.payload);
        // Account routing is machine-local, not semantic model/evidence identity.
        // Portable adoption must not reread paid evidence solely for a new account ID.
        if (candidate.model.providerID === project.model.providerID && candidate.model.modelID === project.model.modelID) { previous = candidate; break; }
      }
      if (previous?.status === "completed") return { project, job: previous, reused: true };
      const work = previous?.organizationCheck ? structuredClone(previous.organizationCheck) : {
        format: 1 as const, epicID, inputKey: material.inputKey, reads: [], checks: [], attempts: 0,
      };
      const stage = organizationStage(project, work);
      const { job } = this.beginJob(id, revision, undefined, false, workflowOwner);
      job.kind = "organization-check"; job.organizationCheck = work;
      job.context = stage?.context.manifest ?? { revision, focusEpicID: epicID, characters: 0, budget: 48000, includedIDs: [], omittedIDs: [],
        organizationCheck: { format: 1, inputKey: work.inputKey, phase: "check", index: work.checks.length } };
      this.saveJob(job); this.pauseQueue(id, true);
      return { project, job, reused: false };
    }).immediate();
  }

  reserveOrganizationRequest(id: string, workflow?: { owner: string; beforeRequest: (jobID: string) => void }) {
    return this.db.transaction(() => {
      const job = this.getJob(id);
      if (job.kind !== "organization-check" || job.status !== "running" || (job.leaseUntil ?? 0) <= Date.now()) throw new Error("Organization check worker is not live.");
      this.assertOrganizationWorkflow(job.projectID, job.organizationCheck!.epicID, workflow?.owner);
      const project = this.get(job.projectID);
      if (project.revision !== job.expectedRevision) throw new StaleRevisionError();
      const stage = organizationStage(project, job.organizationCheck!);
      if (!stage) return;
      workflow?.beforeRequest(job.id);
      job.organizationCheck!.attempts++; job.context = stage.context.manifest; this.saveJob(job);
      return { project, ...stage };
    }).immediate();
  }

  recordOrganizationResponse(id: string, response: unknown) {
    return this.db.transaction(() => {
      const job = this.getJob(id);
      if (job.kind !== "organization-check" || job.status !== "running" || (job.leaseUntil ?? 0) <= Date.now()) throw new Error("Organization check worker is not live.");
      // Preserve a valid reply against its original snapshot before testing currentness.
      job.organizationCheck = recordOrganizationReply(this.get(job.projectID, job.expectedRevision), job.organizationCheck!, response);
      this.saveJob(job);
      return job;
    }).immediate();
  }

  finishOrganizationCheck(id: string, workflowOwner?: string) {
    return this.db.transaction(() => {
      const job = this.getJob(id);
      if (job.kind !== "organization-check" || job.status !== "running" || (job.leaseUntil ?? 0) <= Date.now()) throw new Error("Organization check worker is not live.");
      const project = this.get(job.projectID), work = organizationCheckSchema.parse(job.organizationCheck);
      this.assertOrganizationWorkflow(job.projectID, work.epicID, workflowOwner);
      if (project.revision !== job.expectedRevision) throw new StaleRevisionError();
      if (organizationStage(project, work)) throw new Error("Organization check is unfinished.");
      const rejected = work.checks.find(c => !c.valid);
      if (work.decision?.outcome === "split" && !rejected) {
        const aliases = new Map(work.decision.groups.map(g => [g.key, randomUUID()]));
        const operations = organizationOperations(project, work).map(op => op.type === "upsert"
          ? { ...op, epicID: aliases.get(op.epicID)!, dependencies: op.dependencies.map(d => aliases.get(d) ?? d) }
          : op.type === "split" ? { ...op, destinations: op.destinations.map(d => ({ ...d, epicID: aliases.get(d.epicID)! })) } : op);
        const reviewID = randomUUID();
        this.mutate(project.id, project.revision, "Feature organization check proposed a split; review required", p => {
          p.organizationReviews.push({ id: reviewID, operations, reason: work.decision!.reason, status: "pending", createdAtRevision: p.revision + 1,
            organizationBasis: { format: 1, epicID: work.epicID, inputKey: work.inputKey } });
          p.roundChanges = ["Proposed smaller features. No requirements, answers or feature assignments changed; review before applying."];
        });
        work.reviewID = reviewID;
      }
      job.organizationCheck = work; job.status = "completed"; job.leaseUntil = null;
      job.diagnostic = rejected ? `No split proposed: ${rejected.reason}` : work.decision!.reason;
      this.saveJob(job); return job;
    }).immediate();
  }

  retireQuestions(id: string, revision: number, questionIDs: string[], reason: string) {
    if (!reason.trim() || reason.length > 2000 || !questionIDs.length || questionIDs.length > 100 || new Set(questionIDs).size !== questionIDs.length) throw new Error("Choose unique unanswered questions and supply a retirement reason.");
    return this.mutate(id, revision, "Human dismissed unrelated unanswered questions; history retained", (project) => {
      if (this.jobs(id).some((j) => !j.helpRequest && (j.status === "pending" || j.status === "running" && (j.leaseUntil ?? 0) > Date.now()))) throw new Error("Stop active work before dismissing questions.");
      const waiting = new Set(this.submissions(id).filter((s) => ["queued", "processing", "saved", "needs-attention"].includes(s.status)).flatMap((s) => s.input.type === "answer" ? [s.input.questionID] : []));
      for (const questionID of questionIDs) {
        const question = project.questions.find((q) => q.id === questionID);
        if (!question || question.status !== "pending" || question.sourceID || waiting.has(questionID)) throw new Error("Only unanswered questions without saved or queued responses can be dismissed.");
        question.status = "retired"; question.retirementReason = reason;
      }
      project.roundChanges = [`Dismissed ${questionIDs.length} unanswered questions: ${reason}. Question history, answers and decisions retained.`];
    });
  }

  reviewOrganization(id: string, revision: number, reviewID: string, accept: boolean) {
    return this.mutate(id, revision, "Human reviewed organization changes", (project) => {
      const review = project.organizationReviews.find((item) => item.id === reviewID && item.status === "pending");
      if (!review) throw new Error("Pending organization review not found.");
      if (accept && !organizationReviewCurrent(project, review)) throw new Error("This organization proposal is outdated. Reject it and run discovery again to create a current proposal.");
      if (accept) organize(project, review.operations);
      review.status = accept ? "accepted" : "rejected";
    });
  }

  restoreOrganization(id: string, revision: number, targetRevision: number) {
    const previous = this.get(id, targetRevision);
    if (targetRevision >= revision) throw new Error("Choose an earlier project revision.");
    return this.mutate(id, revision, "Human restored an earlier project map; decisions retained", (project) => {
      const old = new Map([...previous.questions, ...previous.requirements, ...previous.research, ...previous.sources.filter((item) => item.kind === "note")].map((item) => [item.id, item.epicID]));
      project.epics = [...previous.epics, ...project.epics.filter((item) => !previous.epics.some((old) => old.id === item.id)).map((item) => ({ ...item, archived: true }))];
      const available = new Set(project.epics.filter((item) => !item.archived).map((item) => item.id));
      for (const record of [...project.questions, ...project.requirements, ...project.research, ...project.sources.filter((item) => item.kind === "note")]) record.epicID = available.has(old.get(record.id) ?? "") ? old.get(record.id)! : "inbox";
      // Retain original findings. Exact evidence identity determines whether a
      // restored area can reuse them; intervening decisions still make them stale.
      for (const review of project.organizationReviews) if (review.status === "pending") review.status = "rejected";
      project.roundChanges = ["Restored an earlier epic map. All current requirements, answers, and research were retained; new records are in the inbox."];
      organize(project, []);
    });
  }

  private mutate(id: string, expectedRevision: number, reason: string, change: (project: Project) => void): Project {
    return this.db.transaction(() => {
      this.assertNoExecution(id);
      const project = this.get(id);
      if (project.revision !== expectedRevision) throw new StaleRevisionError();
      change(project);
      project.revision++;
      projectSchema.parse(project);
      const result = this.db.prepare("UPDATE projects SET revision = ?, payload = ? WHERE id = ? AND revision = ?")
        .run(project.revision, JSON.stringify(project), id, expectedRevision);
      if (result.changes !== 1) throw new StaleRevisionError();
      this.record(project, reason);
      return project;
    }).immediate();
  }

  setModel(id: string, revision: number, selection: ModelSelection) {
    return this.mutate(id, revision, "Model selection changed", (project) => { project.model = modelSelection.parse(selection); });
  }

  definitionChangeTask(id: string, epicID: string) {
    const project = this.get(id), assessment = project.assessments.find((a) => a.epicID === epicID);
    const receipt = definitionChangeReceipt(project, epicID);
    if (!assessment || receipt && (receipt.response.outcome === "unaffected" || receipt.format !== 1)) return;
    try {
      const grouped = this.latestDefinitionChangeGroup(id, epicID), groupArea = grouped?.definitionChangeGroupWork?.areas.find(a => a.epicID === epicID);
      const groupResponse = grouped?.definitionChangeGroupWork?.response?.areas.find(a => a.epicID === epicID)?.response;
      const relevant = groupArea?.assessmentKey === definitionBaselineKey(assessment)
        && groupArea.currentInputKey === definitionInputKey(project, epicID, definitionAssessmentEvidenceIDs(assessment));
      if (relevant && (!groupResponse || "defer" in groupResponse)
        && grouped!.definitionChangeGroupWork!.guard.key !== changeGuardKey(project, grouped!.definitionChangeGroupWork!.guard.areas)) return;
      const handoff = relevant && grouped?.status === "completed" && groupResponse && "defer" in groupResponse ? grouped : undefined;
      const original = this.get(id, assessment.atRevision), legacy = prepareDefinitionChangeReview(original, project, epicID);
      // Finish/retry original v1 work under its exact protocol. An app upgrade
      // must not invalidate a saved reply or reset its three spent attempts.
      if (legacy && !receipt && this.db.prepare(`SELECT 1 FROM jobs WHERE project_id = ? AND json_extract(payload, '$.definitionChangeWork.format') = 1
        AND json_extract(payload, '$.definitionChangeWork.taskKey') = ? LIMIT 1`).get(id, legacy.taskKey)) return legacy;
      const evidence = prepareDefinitionChangeEvidence(original, project, epicID);
      // Preserve ALL existing protocols, including exhausted attempts, saved
      // lookups and v2→v3 batches. Never switch a paid same-input task's basis.
      if (evidence && this.db.prepare(`SELECT 1 FROM jobs WHERE project_id = ?
        AND json_extract(payload, '$.definitionChangeWork.taskKey') = ? LIMIT 1`).get(id, evidence.taskKey)) return evidence;
      const candidate = project.definitionChangeReviews?.find(r => r.epicID === epicID);
      if (candidate?.response.outcome === "unaffected" && candidate.assessmentKey === definitionBaselineKey(assessment)
        && candidate.originalRevision === assessment.atRevision) {
        const baseline = this.verifiedDefinitionChangeBaseline(original, project, epicID);
        // Missing/tampered chain: retain dated evidence and use full review,
        // not an unbound replacement task that could reset saved attempts.
        if (!baseline) return;
        return prepareDefinitionChangeEvidence(original, project, epicID, baseline, handoff?.definitionChangeGroupWork!.guard);
      }
      return handoff ? prepareDefinitionChangeEvidence(original, project, epicID, undefined, handoff.definitionChangeGroupWork!.guard) : evidence;
    }
    catch { return; } // Missing/unsupported provenance takes the existing full review.
  }

  private latestDefinitionChangeGroup(id: string, epicID: string) {
    const row = this.db.prepare(`SELECT id FROM jobs WHERE project_id = ? AND json_type(payload, '$.definitionChangeGroupWork') IS NOT NULL
      AND EXISTS (SELECT 1 FROM json_each(payload, '$.definitionChangeGroupWork.areas') WHERE json_extract(value, '$.epicID') = ?)
      ORDER BY rowid DESC LIMIT 1`).get(id, epicID) as { id: string } | undefined;
    return row ? this.getJob(row.id) : undefined;
  }

  definitionChangeGroupTask(id: string, epicIDs: string[]) {
    const project = this.get(id), first = epicIDs[0]; if (!first) return;
    const prior = this.latestDefinitionChangeGroup(id, first);
    if (prior && prior.status !== "completed") {
      const work = prior.definitionChangeGroupWork!;
      const tasks = work.areas.map(a => this.definitionChangeTask(id, a.epicID));
      if (tasks.every((t, i) => t && "records" in t && t.taskKey === work.areas[i]!.taskKey)) {
        const task = prepareDefinitionChangeGroup(project, tasks as import("../core/definition-change-evidence.js").DefinitionChangeEvidenceTask[]);
        if (task?.groupKey === work.groupKey && task.contextKey === work.contextKey) return task;
      }
    }
    const selected: import("../core/definition-change-evidence.js").DefinitionChangeEvidenceTask[] = [];
    let result: DefinitionChangeGroupTask | undefined;
    for (const epicID of epicIDs) {
      const task = this.definitionChangeTask(id, epicID);
      if (!task || !("records" in task) || this.hasDefinitionChangeWork(id, task.taskKey)
        || this.latestDefinitionChangeGroup(id, epicID)?.definitionChangeGroupWork?.areas.some(a => a.taskKey === task.taskKey)) {
        if (!selected.length) return; continue;
      }
      if (!selected.length) { selected.push(task); continue; }
      const combined = prepareDefinitionChangeGroup(project, [...selected, task]);
      if (combined) { selected.push(task); result = combined; }
      if (selected.length === 4) break;
    }
    return result;
  }

  private boundDefinitionChangeGroupTask(job: Job) {
    const work = job.definitionChangeGroupWork!, project = this.get(job.projectID, job.expectedRevision);
    const tasks = work.areas.map(area => {
      const assessment = project.assessments.find(a => a.epicID === area.epicID)!;
      const original = this.get(project.id, assessment.atRevision);
      const baseline = area.baseline ? this.verifiedDefinitionChangeBaseline(original, project, area.epicID) : undefined;
      const task = prepareDefinitionChangeEvidence(original, project, area.epicID, baseline);
      if (!task || task.taskKey !== area.taskKey || task.contextKey !== area.contextKey) throw new Error("Shared review original area context differs.");
      return task;
    });
    const task = prepareDefinitionChangeGroup(project, tasks);
    if (!task || task.groupKey !== work.groupKey || task.contextKey !== work.contextKey || canonicalJSON(task.guard) !== canonicalJSON(work.guard))
      throw new Error("Shared review original group context differs. Saved evidence was retained.");
    return task;
  }

  beginDefinitionChangeGroup(jobID: string, epicIDs: string[], groupKey: string) {
    return this.db.transaction(() => {
      const job = this.getJob(jobID), task = this.definitionChangeGroupTask(job.projectID, epicIDs);
      if (!task || task.groupKey !== groupKey || this.projectRevision(job.projectID) !== job.expectedRevision) throw new StaleRevisionError();
      if (job.status !== "running" || (job.leaseUntil ?? 0) <= Date.now() || job.kind || job.context) throw new Error("Shared review requires an exclusive live worker.");
      const row = this.db.prepare(`SELECT id FROM jobs WHERE project_id = ? AND id != ?
        AND json_extract(payload, '$.definitionChangeGroupWork.groupKey') = ? ORDER BY rowid DESC LIMIT 1`).get(job.projectID, job.id, groupKey) as { id: string } | undefined;
      const prior = row ? this.getJob(row.id) : undefined;
      if (prior && (prior.model.providerID !== job.model.providerID || prior.model.modelID !== job.model.modelID
        || prior.model.connectionID !== undefined && prior.model.connectionID !== job.model.connectionID)) throw new Error("Saved shared review uses a different model/connection.");
      if (prior?.definitionChangeGroupWork && prior.definitionChangeGroupWork.contextKey !== task.contextKey) throw new Error("Saved shared review context differs.");
      if (prior?.definitionChangeGroupWork && !prior.definitionChangeGroupWork.response && prior.definitionChangeGroupWork.attempts >= 3) throw new Error("Shared review exhausted its three attempts. All spent work remains saved.");
      job.kind = "definition-change-group"; job.context = task.context.manifest;
      job.definitionChangeGroupWork = prior ? { ...structuredClone(prior.definitionChangeGroupWork!), sourceJobID: prior.id }
        : { format: 1, policy: "definition-change-group-v1", groupKey, contextKey: task.contextKey, guard: task.guard, areas: task.bindings, attempts: 0 };
      this.saveJob(job); return job;
    }).immediate();
  }

  definitionChangeGroupRequest(id: string) { return this.boundDefinitionChangeGroupTask(this.getJob(id)); }
  reserveDefinitionChangeGroup(id: string) {
    return this.db.transaction(() => {
      const job = this.getJob(id), work = job.definitionChangeGroupWork!;
      if (!work || work.response || work.attempts >= 3 || job.status !== "running" || (job.leaseUntil ?? 0) <= Date.now()) throw new Error("Shared review cannot reserve another request.");
      if (this.projectRevision(job.projectID) !== job.expectedRevision) throw new StaleRevisionError();
      this.boundDefinitionChangeGroupTask(job); work.attempts++; job.leaseUntil = Math.max(job.leaseUntil!, Date.now() + 330000); this.saveJob(job);
    }).immediate();
  }
  recordDefinitionChangeGroupResponse(id: string, raw: unknown) {
    return this.db.transaction(() => {
      const job = this.getJob(id), work = job.definitionChangeGroupWork!;
      if (!work || !work.attempts || work.response || job.status !== "running" || (job.leaseUntil ?? 0) <= Date.now()) throw new Error("Shared review worker is no longer live.");
      work.response = validateDefinitionChangeGroupResponse(this.boundDefinitionChangeGroupTask(job), raw);
      work.responseJobID = job.id; work.responseModel = { providerID: job.model.providerID, modelID: job.model.modelID };
      if (this.projectRevision(job.projectID) !== job.expectedRevision) { job.status = "stale"; job.leaseUntil = null; job.diagnostic = "Changed inputs: valid shared response retained, no current findings certified."; }
      this.saveJob(job); return job;
    }).immediate();
  }
  finishDefinitionChangeGroup(id: string) {
    return this.db.transaction(() => {
      const job = this.getJob(id), work = job.definitionChangeGroupWork!;
      if (!work?.response || job.status !== "running" || (job.leaseUntil ?? 0) <= Date.now()) throw new Error("Shared review requires a live worker and saved validated response.");
      const task = this.boundDefinitionChangeGroupTask(job);
      this.mutate(job.projectID, job.expectedRevision, `Shared definition impact review ${id}`, project => {
        for (const area of task.bindings) if (this.definitionChangeTask(project.id, area.epicID)?.taskKey !== area.taskKey) throw new StaleRevisionError();
        const receipts = task.bindings.flatMap(a => { const receipt = makeDefinitionChangeGroupReceipt(task, work, a.epicID, job.id, project.revision); return receipt ? [receipt] : []; });
        project.definitionChangeReviews = [...project.definitionChangeReviews?.filter(r => !receipts.some(n => n.epicID === r.epicID)) ?? [], ...receipts];
        if (new TextEncoder().encode(JSON.stringify(project.definitionChangeReviews)).length > 2097152) throw new Error("Shared review receipts exceed the durable bound. Saved response retained.");
        project.roundChanges = [`Shared change-impact check reviewed ${receipts.length} areas; ${task.bindings.length - receipts.length} need individual source review. Original findings and decisions retained.`];
      });
      job.status = "completed"; job.leaseUntil = null; this.saveJob(job); return job;
    }).immediate();
  }

  private verifiedDefinitionChangeBaseline(original: Project, project: Project, epicID: string) {
    const candidate = project.definitionChangeReviews?.find(r => r.epicID === epicID);
    if (!candidate) return;
    const baseline = this.get(project.id, candidate.reviewedRevision + 1);
    if (!definitionChangeBaseline(original, project, epicID, baseline)) return;
    let receipt = candidate;
    for (let depth = 0; receipt.baseline; depth++) {
      if (depth >= 128) return; // Fail closed, never trust a truncated chain.
      const previous = this.get(project.id, receipt.baseline.revision);
      const reviewed = this.get(project.id, receipt.reviewedRevision);
      const binding = definitionChangeBaseline(original, reviewed, epicID, previous);
      if (!binding || canonicalJSON(binding) !== canonicalJSON(receipt.baseline)) return;
      receipt = definitionChangeReceipt(previous, epicID)!;
    }
    return baseline;
  }

  private boundDefinitionChangeTask(job: Job) {
    const work = job.definitionChangeWork!;
    const snapshot = this.get(job.projectID, job.expectedRevision), assessment = snapshot.assessments.find((a) => a.epicID === work.epicID)!;
    const original = this.get(job.projectID, assessment.atRevision);
    const sharedGuard = work.groupOrigin ? this.definitionChangeOriginGuard(job) : undefined;
    const baseline = work.baseline ? this.verifiedDefinitionChangeBaseline(original, snapshot, work.epicID) : undefined;
    if (work.baseline && (!baseline || canonicalJSON(definitionChangeBaseline(original, snapshot, work.epicID, baseline)) !== canonicalJSON(work.baseline)))
      throw new Error("Change review verified baseline no longer matches. Saved evidence and attempts remain retained.");
    const task = work.format === 1 ? prepareDefinitionChangeReview(original, snapshot, work.epicID, baseline) : prepareDefinitionChangeEvidence(original, snapshot, work.epicID, baseline, sharedGuard);
    if (!task || task.taskKey !== work.taskKey || task.contextKey !== work.contextKey || task.fields.assessmentKey !== work.assessmentKey)
      throw new Error("Change review original context no longer matches.");
    if (canonicalJSON(task.fields.guard) !== canonicalJSON(work.guard)) throw new Error("Change review shared evidence guard differs.");
    return task;
  }

  private definitionChangeOriginGuard(job: Job) {
    const work = job.definitionChangeWork!, origin = work.groupOrigin!, source = this.getJob(origin.jobID), group = source.definitionChangeGroupWork;
    if (work.format === 1 || source.projectID !== job.projectID || source.status !== "completed" || !group?.response
      || group.groupKey !== origin.groupKey || group.contextKey !== origin.contextKey || group.attempts !== origin.attempts
      || source.model.providerID !== job.model.providerID || source.model.modelID !== job.model.modelID
      || source.model.connectionID !== undefined && source.model.connectionID !== job.model.connectionID) throw new Error("Shared review handoff provenance differs; attempts were retained.");
    const task = this.boundDefinitionChangeGroupTask(source), response = validateDefinitionChangeGroupResponse(task, group.response).areas.find(a => a.epicID === work.epicID)?.response;
    if (!response || !("defer" in response) || response.taskKey !== origin.areaTaskKey || canonicalJSON(group.guard) !== canonicalJSON(work.guard))
      throw new Error("Shared review handoff did not authorize this individual source check.");
    return group.guard;
  }

  definitionChangeRequest(id: string) {
    const job = this.getJob(id), work = job.definitionChangeWork!, task = this.boundDefinitionChangeTask(job);
    if (work.format === 1) {
      const context = withChangeCitationAuthority(task.context);
      if (!work.response && context.manifest.characters > context.manifest.budget) throw new Error("Legacy change-review evidence and exact citation advice exceed the bounded context. Saved work and spent attempts remain retained; no request was dispatched.");
      return { context, contextKey: task.contextKey };
    }
    if (!("records" in task)) throw new Error("Change evidence protocol differs from its source task.");
    if (work.format === 3) return definitionChangeBatchedContext(task, work);
    return definitionChangeEvidenceContext(task, work);
  }

  /** Explicit owned continuation only. Read-only status/request methods never
   * migrate saved work or spend attempts. The old job remains unchanged. */
  prepareDefinitionChangeRequest(id: string) {
    return this.db.transaction(() => {
      const job = this.getJob(id), work = job.definitionChangeWork;
      if (!work || job.status !== "running" || (job.leaseUntil ?? 0) <= Date.now()) throw new Error("Change continuation requires a live owned worker.");
      if (this.projectRevision(job.projectID) !== job.expectedRevision) throw new StaleRevisionError();
      if (work.format !== 2 || work.response) return;
      const task = this.boundDefinitionChangeTask(job);
      if (!("records" in task)) throw new Error("Change evidence source task differs.");
      try { definitionChangeEvidenceContext(task, work); }
      catch (error) {
        if (!(error instanceof DefinitionChangeContextOverflow)) throw error;
        job.definitionChangeWork = upgradeDefinitionChangeBatches(task, work);
        job.context = definitionChangeBatchedContext(task, job.definitionChangeWork).context.manifest;
        this.saveJob(job);
      }
    }).immediate();
  }

  definitionChangeProgress(projectID: string, id: string) {
    return this.db.prepare(`SELECT json_array_length(payload, '$.definitionChangeWork.loads') + COALESCE(json_array_length(payload, '$.definitionChangeWork.jointLoads'), 0) AS lookups,
      json_extract(payload, '$.definitionChangeWork.attempts') AS attempts,
      json_extract(payload, '$.definitionChangeWork.format') AS format,
      COALESCE(json_array_length(payload, '$.definitionChangeWork.batches'), 0) AS completedBatches
      FROM jobs WHERE project_id = ? AND id = ?
      AND json_extract(payload, '$.definitionChangeWork.format') IN (2,3)`).get(projectID, id) as { lookups: number; attempts: number; format: number; completedBatches: number } | undefined;
  }

  definitionChangeGroupProgress(projectID: string, id: string) {
    return this.db.prepare(`SELECT json_array_length(payload, '$.definitionChangeGroupWork.areas') AS areas,
      json_extract(payload, '$.definitionChangeGroupWork.attempts') AS attempts,
      CASE WHEN json_type(payload, '$.definitionChangeGroupWork.response') IS NOT NULL THEN 1 ELSE 0 END AS saved
      FROM jobs WHERE id = ? AND project_id = ? AND json_extract(payload, '$.kind') = 'definition-change-group'`).get(id, projectID) as { areas: number; attempts: number; saved: number } | undefined;
  }

  hasDefinitionChangeWork(projectID: string, taskKey: string) {
    return !!this.db.prepare(`SELECT 1 FROM jobs WHERE project_id = ?
      AND json_extract(payload, '$.definitionChangeWork.taskKey') = ? LIMIT 1`).get(projectID, taskKey);
  }

  hasDefinitionChangeGroupWork(projectID: string, epicID: string, taskKey: string) {
    const job = this.latestDefinitionChangeGroup(projectID, epicID);
    return !!job && job.status !== "completed" && !!job.definitionChangeGroupWork?.areas.some(a => a.taskKey === taskKey);
  }

  beginDefinitionChangeReview(jobID: string, epicID: string, taskKey: string) {
    return this.db.transaction(() => {
      const job = this.getJob(jobID), task = this.definitionChangeTask(job.projectID, epicID);
      if (!task || task.taskKey !== taskKey || job.expectedRevision !== this.projectRevision(job.projectID)) throw new StaleRevisionError();
      if (job.status !== "running" || (job.leaseUntil ?? 0) <= Date.now() || job.kind || job.context) throw new Error("Change review requires an exclusive live worker.");
      const row = this.db.prepare(`SELECT id FROM jobs WHERE project_id = ? AND id != ?
        AND json_extract(payload, '$.definitionChangeWork.taskKey') = ? ORDER BY rowid DESC LIMIT 1`).get(job.projectID, jobID, taskKey) as { id: string } | undefined;
      const priorJob = row ? this.getJob(row.id) : undefined, prior = priorJob?.definitionChangeWork;
      const shared = !prior ? this.latestDefinitionChangeGroup(job.projectID, epicID) : undefined;
      const deferred = shared?.definitionChangeGroupWork?.response?.areas.find(a => a.epicID === epicID)?.response;
      const inherited = shared?.status === "completed" && deferred && "defer" in deferred && task.fields.guard
        && canonicalJSON(task.fields.guard) === canonicalJSON(shared.definitionChangeGroupWork!.guard) ? shared : undefined;
      const groupOrigin = inherited ? { format: 1 as const, jobID: inherited.id, groupKey: inherited.definitionChangeGroupWork!.groupKey,
        contextKey: inherited.definitionChangeGroupWork!.contextKey, areaTaskKey: deferred!.taskKey, attempts: inherited.definitionChangeGroupWork!.attempts } : undefined;
      if (priorJob && (priorJob.model.providerID !== job.model.providerID || priorJob.model.modelID !== job.model.modelID
        || priorJob.model.connectionID !== undefined && priorJob.model.connectionID !== job.model.connectionID))
        throw new Error("Saved change review uses a different model/connection. Original evidence and attempts remain saved.");
      if (prior && prior.contextKey !== task.contextKey) throw new Error("Saved change review context differs; original work was retained.");
      if (prior && !prior.response && prior.attempts >= 3) throw new Error("This exact change review exhausted its three attempts. Saved work and findings remain retained.");
      if (groupOrigin && groupOrigin.attempts >= 3) throw new Error("Shared/individual change review exhausted its three attempts. No allowance was reset.");
      job.kind = "definition-change-review"; job.context = task.context.manifest;
      job.definitionChangeWork = prior ? { ...structuredClone(prior), sourceJobID: row!.id }
        : { ...(task.context.manifest.definitionChangeReview!.format === 1 ? { format: 1 as const, policy: "definition-change-review-v1" as const }
          : { format: 2 as const, policy: "definition-change-evidence-v2" as const, loads: [] }), epicID, assessmentKey: task.fields.assessmentKey, taskKey,
          contextKey: task.contextKey, attempts: groupOrigin?.attempts ?? 0, ...(groupOrigin ? { groupOrigin } : {}),
          ...(task.fields.guard ? { guard: task.fields.guard } : {}), ...(task.fields.baseline ? { baseline: task.fields.baseline } : {}) };
      if (groupOrigin) this.definitionChangeOriginGuard(job);
      if (job.definitionChangeWork.format === 2 && job.definitionChangeWork.response && "records" in task)
        job.context = definitionChangeEvidenceContext(task, job.definitionChangeWork).context.manifest;
      if (job.definitionChangeWork.format === 3 && "records" in task)
        job.context = definitionChangeBatchedContext(task, job.definitionChangeWork).context.manifest;
      this.saveJob(job); return { task, job };
    }).immediate();
  }

  reserveDefinitionChangeReview(id: string) {
    return this.db.transaction(() => {
      const job = this.getJob(id), work = job.definitionChangeWork;
      if (!work || work.response || work.attempts >= 3 || job.status !== "running" || (job.leaseUntil ?? 0) <= Date.now()) throw new Error("Change review cannot reserve another request.");
      if (this.projectRevision(job.projectID) !== job.expectedRevision) throw new StaleRevisionError();
      if (work.format !== 1) {
        const task = this.boundDefinitionChangeTask(job);
        if (!("records" in task)) throw new Error("Change evidence protocol differs from its source task.");
        job.context = (work.format === 3 ? definitionChangeBatchedContext(task, work) : definitionChangeEvidenceContext(task, work)).context.manifest;
      } else job.context = this.definitionChangeRequest(id).context.manifest;
      job.leaseUntil = Math.max(job.leaseUntil!, Date.now() + 330000);
      work.attempts++; this.saveJob(job);
    }).immediate();
  }

  recordDefinitionChangeResponse(id: string, raw: unknown) {
    return this.db.transaction(() => {
      const job = this.getJob(id), work = job.definitionChangeWork;
      if (!work || !work.attempts || work.response || job.status !== "running" || (job.leaseUntil ?? 0) <= Date.now()) throw new Error("Change review worker is no longer live.");
      const task = this.boundDefinitionChangeTask(job);
      const model = { providerID: job.model.providerID, modelID: job.model.modelID };
      if (work.format === 3 && "records" in task) {
        const request = definitionChangeBatchedContext(task, work);
        if (request.stage === "batch") {
          const response = request.validateBatch(raw);
          work.batches.push({ batchKey: request.batchKey, contextKey: request.contextKey, evidenceIDs: request.evidenceIDs,
            attempts: work.attempts, jobID: job.id, model, reviewedAt: new Date().toISOString(), response });
          work.attempts = 0;
        } else if (raw && typeof raw === "object" && "loadEvidenceIDs" in raw) {
          const lookup = request.validateLookup(raw);
          work.jointLoads.push({ contextKey: request.contextKey, requestedIDs: lookup.loadEvidenceIDs, attempts: work.attempts, jobID: job.id, model });
          work.attempts = 0;
        } else {
          const joint = request.validateJoint(raw);
          work.response = joint.response; work.reviewedBatchKeys = joint.reviewedBatchKeys;
          work.responseContextKey = request.contextKey; work.responseJobID = job.id; work.responseModel = model;
        }
      } else if (work.format === 2 && "records" in task) {
        const request = definitionChangeEvidenceContext(task, work);
        if (raw && typeof raw === "object" && "loadEvidenceIDs" in raw) {
          const lookup = request.validateLookup(raw);
          work.loads.push({ contextKey: request.contextKey, requestedIDs: lookup.loadEvidenceIDs, attempts: work.attempts, jobID: job.id, model });
          work.attempts = 0;
        } else {
          work.response = validateDefinitionChangeResponse({ taskKey: task.taskKey, context: { ...request.context, manifest: { ...request.context.manifest, includedIDs: request.citationIDs } } }, raw);
          work.responseContextKey = request.contextKey; work.responseJobID = job.id; work.responseModel = model;
        }
      } else {
        work.response = validateDefinitionChangeResponse(task, raw); work.responseJobID = job.id; work.responseModel = model;
      }
      this.saveJob(job);
      if (this.projectRevision(job.projectID) !== job.expectedRevision) {
        job.status = "stale"; job.leaseUntil = null; job.diagnostic = "Project changed. Valid change-review response retained under its original inputs; no current findings were certified."; this.saveJob(job);
      }
      return job;
    }).immediate();
  }

  finishDefinitionChangeReview(id: string) {
    return this.db.transaction(() => {
      const job = this.getJob(id), work = job.definitionChangeWork;
      if (!work?.response || job.status !== "running" || (job.leaseUntil ?? 0) <= Date.now()) throw new Error("Change review needs a live worker and a saved validated response.");
      const task = this.boundDefinitionChangeTask(job);
      const request = work.format === 3 && "records" in task ? definitionChangeBatchedContext(task, work)
        : work.format === 2 && "records" in task ? definitionChangeEvidenceContext(task, work) : { context: task.context, citationIDs: task.context.manifest.includedIDs };
      const response = work.format === 3 ? work.response : validateDefinitionChangeResponse({ taskKey: task.taskKey,
        context: { ...request.context, manifest: { ...request.context.manifest, includedIDs: "citationIDs" in request ? request.citationIDs : [] } } }, work.response);
      this.mutate(job.projectID, job.expectedRevision, `Definition change-impact review ${id}`, (project) => {
        const current = this.definitionChangeTask(project.id, work.epicID);
        if (!current || current.taskKey !== task.taskKey) throw new StaleRevisionError();
        const receipt = work.format === 3 && "records" in task ? makeDefinitionChangeBatchedReceipt(task, work, id, project.revision)
          : work.format === 2 && "records" in task ? makeDefinitionChangeEvidenceReceipt(task, work, id, project.revision)
          : makeDefinitionChangeReceipt(task as NonNullable<ReturnType<typeof prepareDefinitionChangeReview>>, response, id, project.revision, work.responseJobID!, work.responseModel!);
        project.definitionChangeReviews = [...project.definitionChangeReviews?.filter((r) => r.epicID !== work.epicID) ?? [], receipt];
        if (new TextEncoder().encode(JSON.stringify(project.definitionChangeReviews)).byteLength > 2097152) throw new Error("Dated change-review evidence exceeds its supported bound. Original findings and the saved response remain retained.");
        project.roundChanges = [response.outcome === "unaffected" ? "Change-impact check retained the original assessment and review date. No findings or product decisions changed."
          : "Change-impact check requires deeper evidence review. Original findings and decisions retained."];
      });
      job.status = "completed"; job.leaseUntil = null; this.saveJob(job); return job;
    }).immediate();
  }

  answer(id: string, revision: number, questionID: string, input: Answer, scope?: AnswerScope) {
    const answer = answerSchema.parse(input);
    return this.mutate(id, revision, "Human question response", (project) => {
      const question = project.questions.find((item) => item.id === questionID);
      if (!question || question.status === "retired") throw new Error("Question is missing or retired.");
      if (scope && !answerScopeMatches(project, scope)) throw new StaleRevisionError();
      const previous = question.sourceID;
      const sourceID = randomUUID();
      project.sources.push({ id: sourceID, kind: answer.kind, text: answer.text, questionID, epicID: question.epicID,
        ...(scope ? { answerScope: scope } : {}),
        ...(previous ? { supersedes: previous } : {}) });
      question.sourceID = sourceID;
      question.status = answer.kind === "answer" ? "answered" : answer.kind === "delegation" ? "delegated" : "deferred";
      if (previous) {
        for (const requirement of project.requirements) {
          const dependsOnQuestion = project.sources.some((source) => source.questionID === questionID && requirement.sourceIDs.includes(source.id));
          if (dependsOnQuestion && requirement.status !== "rejected") {
            requirement.status = "needs-review";
            requirement.reviewNote = "Supporting human response changed; review against the current answer.";
          }
        }
      }
    });
  }

  review(id: string, revision: number, requirementID: string, action: "accepted" | "rejected", note: string) {
    return this.applyReview(id, revision, requirementID, action, note);
  }

  private applyChangeRequest(id: string, revision: number, requirementID: string, note: string, submissionID: string) {
    if (!note.trim() || note.length > 12000) throw new Error("Describe the changes you want (1–12000 characters).");
    return this.mutate(id, revision, "Human requirement change request; no approval or rejection", (project) => {
      const availability = decisionAvailability(project, [requirementID], this.submissions(id), this.jobs(id), { excludeSubmissionID: submissionID, action: "changes-requested" });
      if (availability.state !== "ready") throw new OperationConflictError(availability.reason);
      const requirement = project.requirements.find((r) => r.id === requirementID && r.status !== "rejected");
      if (!requirement) throw new Error("Change request target is no longer active.");
      project.sources.push({ id: randomUUID(), kind: "note", changeRequest: true, requirementID, epicID: requirement.epicID,
        text: `Requirement ${requirementID}: ${requirement.statement}\nAcceptance scenarios: ${JSON.stringify(requirement.acceptance)}\nHuman request: changes requested; no approval or rejection\nRequested changes: ${note}` });
    });
  }

  private applyReview(id: string, revision: number, requirementID: string, action: "accepted" | "rejected", note: string, submissionID?: string) {
    if (note.length > 12000) throw new Error("Review note must be at most 12000 characters.");
    if (action !== "accepted" && action !== "rejected") throw new Error("Choose accepted or rejected.");
    return this.mutate(id, revision, "Human requirement review", (project) => {
      const availability = decisionAvailability(project, [requirementID], this.submissions(id), this.jobs(id), { excludeSubmissionID: submissionID, action });
      if (availability.state !== "ready") throw new OperationConflictError(availability.reason);
      const requirement = project.requirements.find((item) => item.id === requirementID);
      if (!requirement) throw new Error("Requirement not found.");
      const previous = project.sources.filter((source) => !source.changeRequest && (source.requirementID === requirementID ||
        (!source.requirementID && source.kind === "confirmation" && requirement.sourceIDs.includes(source.id)))).at(-1);
      const sourceID = randomUUID();
      project.sources.push({ id: sourceID, kind: action === "accepted" ? "confirmation" : "rejection", requirementID, epicID: requirement.epicID,
        ...(note.trim() ? { reviewAddendum: true } : {}),
        text: `Requirement ${requirementID}: ${requirement.statement}\nAcceptance scenarios: ${JSON.stringify(requirement.acceptance)}\nHuman decision: ${action}\nAddendum: ${note}`,
        ...(previous ? { supersedes: previous.id } : {}) });
      if (action === "accepted") {
        // Reconfirmation is new human evidence, not revival of a superseded answer.
        requirement.sourceIDs.push(sourceID);
      }
      requirement.status = action;
      delete requirement.authority;
      requirement.reviewNote = note;
    });
  }

  beginJob(id: string, revision: number, helpRequest?: QuestionHelpRequest, scan = false, workflowOwner?: string, automatic = false,
    helpPreparation?: "automatic-once-v1"): { project: Project; job: Job; reused?: true } {
    return this.db.transaction(() => {
      if (helpPreparation && !helpRequest?.conflictGuide) throw new Error("Automatic decision preparation requires an exact conflict-guidance request.");
      let preparedProject: Project | undefined;
      if (helpPreparation && helpRequest) {
        preparedProject = this.get(id);
        if (preparedProject.revision !== revision) throw new StaleRevisionError();
        helpRequest = questionHelpRequestSchema.parse(helpRequest);
        this.conflictGuideView(preparedProject, helpRequest);
        const previous = this.latestConflictGuide(id, revision, helpRequest);
        // Duplicate reads do not enter the legacy global expired-job sweep,
        // renew leases, or rewrite the original attempted guidance.
        if (previous) return { project: preparedProject, job: previous, reused: true as const };
      }
      if (automatic) {
        const mode = this.processingPolicy(id).mode;
        if (mode === "manual") throw new OperationConflictError("Manual processing is on. Start this task explicitly; no automatic model request was authorized.");
        if (mode === "guided") throw new OperationConflictError("Guided processing is selected. Continue specification for a bounded coordinated run; no standalone automatic model request was authorized.");
      }
      this.recoverExpiredJobs();
      const project = preparedProject ?? this.get(id);
      if (project.revision !== revision) throw new StaleRevisionError();
      if (!helpRequest) {
        if (this.workflowBusy(id, workflowOwner)) throw new OperationConflictError("The project workflow is coordinating this project. Pause it before starting another operation.");
        this.assertNoExecution(id);
        if (this.discoveryActive(id)) throw new OperationConflictError(discoveryBlockReason);
      }
      if (helpRequest) {
        helpRequest = questionHelpRequestSchema.parse(helpRequest);
        if (helpRequest.conflictGuide) {
          this.conflictGuideView(project, helpRequest);
          if (this.discoveryActive(id) || this.workflowBusy(id)) throw new OperationConflictError("Pause active work before requesting decision guidance.");
          this.assertNoExecution(id);
        } else if (!project.questions.some((q) => q.id === helpRequest!.questionID && q.status !== "retired")) throw new Error("Question is missing or retired.");
        if (this.db.prepare(`SELECT 1 FROM jobs WHERE project_id=? AND json_type(payload,'$.helpRequest')='object'
          AND (json_extract(payload,'$.status')='pending' OR (json_extract(payload,'$.status')='running'
          AND json_extract(payload,'$.leaseUntil')>?)) LIMIT 1`).get(id, Date.now())) throw new Error("This project already has an active question-help request.");
      }
      const job: Job = { id: randomUUID(), projectID: id, expectedRevision: revision, createdAt: new Date().toISOString(),
        status: "pending", model: project.model, leaseUntil: Date.now() + 360_000, ...(helpRequest ? { helpRequest } : {}), ...(scan ? { kind: "scan" as const } : {}) };
      this.db.prepare("INSERT INTO jobs VALUES (?, ?, ?)").run(job.id, id, JSON.stringify(job));
      this.db.prepare("UPDATE workspaces SET dirty = 1 WHERE project_id = ?").run(id);
      return { project, job };
    }).immediate();
  }

  getJob(id: string): Job {
    const row = this.db.prepare("SELECT payload FROM jobs WHERE id = ?").get(id) as { payload: string } | undefined;
    if (!row) throw new Error("Job not found.");
    return readStoredJob(row.payload);
  }

  submissionHasJob(projectID: string, submissionID: string, excludeJobID = ""): boolean {
    return !!this.db.prepare(`SELECT 1 FROM jobs WHERE project_id = ? AND id <> ? AND
      EXISTS (SELECT 1 FROM json_each(payload, '$.context.submissionIDs') WHERE value = ?) LIMIT 1`)
      .get(projectID, excludeJobID, submissionID);
  }
  latestAnswerGroupWorkJob(projectID: string, submissionID: string, excludeJobID = ""): Job | undefined {
    const row = this.db.prepare(`SELECT payload FROM jobs WHERE project_id = ? AND id <> ? AND
      EXISTS (SELECT 1 FROM json_each(payload, '$.answerGroupWork.submissionIDs') WHERE value = ?) ORDER BY rowid DESC LIMIT 1`)
      .get(projectID, excludeJobID, submissionID) as { payload: string } | undefined;
    return row ? readStoredJob(row.payload) : undefined;
  }

  /** Select one submission's latest staged ledger without deserializing unrelated
   * model replies/history. Row order and exclusion match the original reverse scan. */
  latestSubmissionWorkJob(projectID: string, submissionID: string, excludeJobID: string): Job | undefined {
    const row = this.db.prepare(`SELECT payload FROM jobs WHERE project_id = ? AND id <> ?
      AND json_extract(payload, '$.submissionWork.submissionID') = ? ORDER BY rowid DESC LIMIT 1`)
      .get(projectID, excludeJobID, submissionID) as { payload: string } | undefined;
    return row ? readStoredJob(row.payload) : undefined;
  }

  /** Complete matching staged/clarification history, in original durable order.
   * Recovery still verifies the actual source ledger and exact clarification task. */
  submissionRecoveryJobs(projectID: string, submissionID: string): Job[] {
    const rows = this.db.prepare(`SELECT payload FROM jobs WHERE project_id = ? AND
      (json_extract(payload, '$.submissionWork.submissionID') = ?
        OR json_extract(payload, '$.context.readinessQuestions.submissionID') = ?) ORDER BY rowid`)
      .iterate(projectID, submissionID, submissionID) as Iterable<{ payload: string }>;
    return Array.from(rows, row => readStoredJob(row.payload));
  }

  jobs(projectID: string, limit?: number): Job[] {
    // Do not retain every raw JSON string alongside every parsed/validated job.
    const rows = limit === undefined
      ? this.db.prepare("SELECT payload FROM jobs WHERE project_id = ? ORDER BY rowid").iterate(projectID)
      : this.db.prepare("SELECT payload FROM jobs WHERE project_id = ? ORDER BY rowid DESC LIMIT ?").iterate(projectID, Math.max(1, Math.min(200, limit)));
    const jobs: Job[] = [];
    for (const row of rows as IterableIterator<{ payload: string }>) jobs.push(readStoredJob(row.payload));
    return limit === undefined ? jobs : jobs.reverse();
  }

  /** Read only the latest exact task, not every growing job/evidence payload. */
  latestRefinementJob(projectID: string, requirementID: string, pair?: NonNullable<RefinementWork["pair"]>, excludeID = ""): Job | undefined {
    const row = pair ? this.db.prepare(`SELECT payload FROM jobs WHERE project_id = ? AND id != ?
      AND json_type(payload, '$.context.refinementPair') = 'object'
      AND json_extract(payload, '$.context.refinementPair.requirementIDs') = ?
      AND COALESCE(json_extract(payload, '$.context.refinementPair.includeUnapproved'), 0) = ?
      AND COALESCE(json_extract(payload, '$.context.refinementPair.triggerSourceIDs'), '[]') = ?
      AND json_type(payload, '$.context.refinementTarget') IS NULL ORDER BY rowid DESC LIMIT 1`)
      .get(projectID, excludeID, JSON.stringify(pair.requirementIDs), Number(pair.includeUnapproved), JSON.stringify(pair.triggerSourceIDs))
      : this.db.prepare(`SELECT payload FROM jobs WHERE project_id = ? AND id != ?
        AND json_type(payload, '$.context.refinementTarget') = 'object'
        AND json_extract(payload, '$.context.refinementTarget.requirementID') = ?
        AND json_type(payload, '$.context.refinementPair') IS NULL ORDER BY rowid DESC LIMIT 1`).get(projectID, excludeID, requirementID);
    return row ? readStoredJob((row as { payload: string }).payload) : undefined;
  }

  /** Publication-private ownership: omitted fields were never portable. Project
   * them in SQLite before decoding, then transfer these disposable objects to the
   * serializer rather than cloning the entire paid archive a second time. */
  private publicationJobs(projectID: string, shared = new PublicationObjects()): Job[] {
    const rows = this.db.prepare(`SELECT json_remove(payload, '$.diagnostic', '$.discoveryMetrics', '$.telemetry', '$.sessionID') AS payload
      FROM jobs WHERE project_id = ? ORDER BY rowid`).iterate(projectID) as Iterable<{ payload: string }>;
    return Array.from(rows, row => shared.share(readStoredJob(row.payload)));
  }

  /** Exact original records used by coordinator scheduling/proofs, never a
   * truncated archive or a projected record masquerading as a complete job.
   * Definition/retrieval/scan ledgers are loaded by their own dispatch paths. */
  specificationWorkflowJobs(projectID: string, scope: "all" | "resolution" | "readiness" = "all"): Job[] {
    const predicates = {
      all: `json_extract(payload, '$.context.refinementOnly') = 1 OR json_type(payload, '$.context.refinementTarget') = 'object'
        OR json_type(payload, '$.context.refinementPair') = 'object' OR json_type(payload, '$.context.readinessQuestions') = 'object'`,
      resolution: "json_type(payload, '$.context.refinementPair') = 'object'",
      readiness: "json_type(payload, '$.context.readinessQuestions') = 'object'",
    } as const;
    const rows = this.db.prepare(`SELECT payload FROM jobs WHERE project_id = ? AND (${predicates[scope]}) ORDER BY rowid`).iterate(projectID);
    return Array.from(rows as IterableIterator<{ payload: string }>, (row) => readStoredJob(row.payload));
  }

  hasScanJob(projectID: string): boolean {
    return !!this.db.prepare("SELECT 1 FROM jobs WHERE project_id = ? AND json_extract(payload, '$.kind') = 'scan' LIMIT 1").get(projectID);
  }

  workflowJobReceipts(projectID: string): WorkflowJobReceipt[] {
    // SQLite extracts only scheduling inputs. No full context, result bodies or
    // staged ledgers are ever copied into JS for this coordinator view.
    const rows = this.db.prepare(`SELECT id, json_extract(payload, '$.expectedRevision') AS revision,
      json_extract(payload, '$.status') AS status, json_extract(payload, '$.context.refinementTarget') AS target,
      json_extract(payload, '$.context.refinementPair') AS pair, json_extract(payload, '$.context.readinessQuestions') AS readiness,
      json_type(payload, '$.result') AS resultType, json_extract(payload, '$.result.summary') AS summary,
      json_extract(payload, '$.result.resolutionCheck') AS resolution FROM jobs WHERE project_id = ? AND (
      json_type(payload, '$.context.refinementTarget') = 'object' OR json_type(payload, '$.context.refinementPair') = 'object'
      OR json_type(payload, '$.context.readinessQuestions') = 'object') ORDER BY rowid`).iterate(projectID);
    const receipts: WorkflowJobReceipt[] = [];
    const decode = (value: string | null) => value === null ? undefined : JSON.parse(value);
    for (const raw of rows) {
      const row = raw as { id: string; revision: number; status: string; target: string | null; pair: string | null; readiness: string | null;
        resultType: string | null; summary: string | null; resolution: string | null };
      receipts.push(workflowJobReceiptSchema.parse({ id: row.id, expectedRevision: row.revision, status: row.status,
        context: { refinementTarget: decode(row.target), refinementPair: decode(row.pair), readinessQuestions: decode(row.readiness) },
        result: row.resultType === "object" ? { summary: row.summary, resolutionCheck: decode(row.resolution) } : undefined }));
    }
    return receipts;
  }

  definitionReviewHistory(projectID: string, query: unknown = {}) {
    return definitionReviewHistory(this.db, projectID, query);
  }

  /** Local diagnostic checkpoints do not modify revisions, activity or portable work. */
  saveDiscoveryMetrics(id: string, input: unknown) {
    const metrics = discoveryMetricsSchema.parse(input);
    this.db.transaction(() => {
      const job = this.getJob(id);
      if (job.discoveryMetrics?.state === "finished") throw new Error("Discovery measurements are already finalized.");
      this.db.prepare("UPDATE jobs SET payload = json_set(payload, '$.discoveryMetrics', json(?)) WHERE id = ?").run(JSON.stringify(metrics), id);
    }).immediate();
  }

  /** Bound the selection in SQL and decode metadata, never model output/history. */
  discoveryDiagnostics(projectID: string, input: unknown, exportedBy?: unknown) {
    const ids = z.array(z.string().uuid()).min(1).max(20).refine((items) => new Set(items).size === items.length).parse(input);
    // Admission happens before decoding any measured request arrays. Bound
    // aggregate input as well as the final output, not just each selected job.
    const admission = this.db.prepare(`SELECT count(*) AS runs,
      COALESCE(SUM(length(CAST(json_extract(payload, '$.discoveryMetrics') AS BLOB))), 0) AS bytes
      FROM jobs WHERE project_id = ? AND id IN (${ids.map(() => "?").join(",")})
      AND json_extract(payload, '$.kind') IS NULL AND json_extract(payload, '$.helpRequest') IS NULL
      AND COALESCE(json_extract(payload, '$.context.refinementOnly'), 0) = 0`).get(projectID, ...ids) as { runs: number; bytes: number };
    if (admission.runs !== ids.length) throw new Error("Choose discovery runs from this project only.");
    const tooLarge = () => new Error("Selected diagnostics exceed the 8 MiB export bound. Select fewer runs or choose Newest run only.");
    if (admission.bytes > discoveryDiagnosticExportLimit) throw tooLarge();
    const rows = this.db.prepare(`SELECT id, json_extract(payload, '$.expectedRevision') AS revision,
      CASE WHEN (${epicBlockedReasonSQL("jobs.payload")}) IS NOT NULL THEN 'blocked' ELSE json_extract(payload, '$.status') END AS status,
      json_extract(payload, '$.discoveryMetrics') AS metrics,
      COALESCE(json_extract(payload, '$.context.epicReview.packageID'), json_extract(payload, '$.definitionWork.planKey'), json_extract(payload, '$.readinessWork.planKey'), json_extract(payload, '$.submissionWork.planKey'), json_extract(payload, '$.answerGroupWork.planKey')) AS packageID,
      CASE WHEN json_type(payload, '$.readinessWork') IS NOT NULL THEN json_extract(payload, '$.readinessWork.policy')
        WHEN json_type(payload, '$.submissionWork') IS NOT NULL THEN json_extract(payload, '$.submissionWork.policy')
        WHEN json_type(payload, '$.answerGroupWork') IS NOT NULL THEN json_extract(payload, '$.answerGroupWork.policy')
        WHEN json_type(payload, '$.definitionWork') IS NOT NULL THEN 'definition-exact-batches-v1' ELSE json_extract(payload, '$.context.epicReview.contextPolicy') END AS policy,
      CASE WHEN json_extract(payload, '$.definitionInterruption.format') = 1 THEN json_extract(payload, '$.definitionInterruption.cause') END AS interruptionCause,
       COALESCE(json_extract(payload, '$.readinessWork.format'), json_extract(payload, '$.submissionWork.format'), json_extract(payload, '$.answerGroupWork.format')) AS savedStageFormat,
       json_extract(payload, '$.submissionWork.draftRepair.format') AS savedDraftRepairFormat,
       json_extract(payload, '$.submissionWork.verification.format') AS savedVerificationFormat,
       json_array_length(payload, '$.submissionWork.verification.batches') AS savedVerificationBatches,
       json_extract(payload, '$.submissionWork.proposalRead.format') AS savedProposalReadFormat,
       json_extract(payload, '$.retrievalWork.epicStages.collectionBaseline.reads') AS reusedCollectionBatches,
       json_array_length(payload, '$.retrievalWork.epicStages.verification.groups') AS epicVerificationBatches,
       json_extract(payload, '$.retrievalWork.epicStages.discoveryPolicy') IN ('candidate-first-v1', 'candidate-frontiers-v2', 'candidate-pool-v3') AS epicCandidateFirst,
       CASE WHEN json_extract(payload, '$.retrievalWork.epicStages.discoveryPolicy') IN ('candidate-frontiers-v2', 'candidate-pool-v3')
         THEN MIN(3, json_extract(payload, '$.retrievalWork.epicStages.batches'))
         WHEN json_extract(payload, '$.retrievalWork.epicStages.discoveryPolicy') = 'candidate-first-v1' THEN 1
         ELSE json_extract(payload, '$.retrievalWork.epicStages.batches') END AS epicReadBatches,
       json_extract(payload, '$.retrievalWork.epicStages.emptyCompletion') = 'no-surviving-proposals' AS epicEmptyCompletion,
       json_extract(payload, '$.context.answerGroupStage.phase') AS answerGroupPhase,
       COALESCE(json_extract(payload, '$.answerGroupWork.sourceSupport.recovery.additionalRequests'), json_extract(payload, '$.answerGroupWork.pageRecovery.additionalRequests')) AS groupRecoveryRequests,
        json_array_length(payload, '$.answerGroupWork.sourceSupport.records') AS groupSupportRecords,
        CASE WHEN json_type(payload, '$.answerGroupWork') IS NOT NULL THEN json_object(
          'verificationPolicy', json_extract(payload, '$.answerGroupWork.verificationPolicy'),
          'proposalRead', CASE WHEN json_type(payload, '$.answerGroupWork.proposalRead') IS NOT NULL THEN json('true') ELSE NULL END,
          'unionPageCapacity', CASE WHEN json_type(payload, '$.answerGroupWork.unionPageCapacity') IS NOT NULL THEN
            json_object('fromReceipt', json_extract(payload, '$.answerGroupWork.unionPageCapacity.fromReceipt')) ELSE NULL END,
          'batches', json_object('length', json_array_length(payload, '$.answerGroupWork.batches')),
          'receipts', json((SELECT json_group_array(json_object('step', json_extract(r.value, '$.step'), 'response', json(CASE
            WHEN json_type(r.value, '$.response.answerGroupDraft') IS NOT NULL THEN '{"answerGroupDraft":true}'
            WHEN json_type(r.value, '$.response.answerGroupRepair') IS NOT NULL THEN '{"answerGroupRepair":true}'
            WHEN json_extract(r.value, '$.response.answerGroupKeep') = 1 THEN '{"answerGroupKeep":true}'
            WHEN json_type(r.value, '$.response.answerGroupCheck') IS NOT NULL THEN CASE WHEN json_extract(r.value, '$.response.answerGroupCheck.valid') = 1 THEN '{"answerGroupCheck":{"valid":true}}' ELSE '{"answerGroupCheck":{"valid":false}}' END
             WHEN json_type(r.value, '$.response.answerGroupEvidence') IS NOT NULL THEN '{"answerGroupEvidence":true}'
             WHEN json_type(r.value, '$.response.answerGroupLoadPlan') IS NOT NULL THEN '{"answerGroupLoadPlan":true}'
             WHEN json_type(r.value, '$.response.answerGroupInspection') IS NOT NULL THEN '{"answerGroupInspection":true}'
             WHEN json_type(r.value, '$.response.answerGroupComparisons') IS NOT NULL THEN '{"answerGroupComparisons":true}'
             WHEN json_type(r.value, '$.response.answerGroupBlockerReview') IS NOT NULL THEN '{"answerGroupBlockerReview":true}'
            WHEN json_type(r.value, '$.response.answerGroupBlocked') IS NOT NULL THEN '{"answerGroupBlocked":true}' ELSE 'null' END)))
            FROM json_each(jobs.payload, '$.answerGroupWork.receipts') r)),
          'evidencePages', json((SELECT json_group_array(json_object('fromReceipt', json_extract(p.value, '$.fromReceipt'),
            'step', json_extract(p.value, '$.step'), 'phase', json_extract(p.value, '$.phase'), 'pages', json_object('length', json_array_length(p.value, '$.pages'))))
            FROM json_each(jobs.payload, '$.answerGroupWork.evidencePages') p))) END AS groupProgress,
       (SELECT json_extract(w.payload, '$.result.phase') FROM workflow_runs w WHERE w.project_id = jobs.project_id
         AND EXISTS (SELECT 1 FROM json_each(w.payload, '$.jobIDs') WHERE value = jobs.id) ORDER BY w.rowid DESC LIMIT 1) AS workflowPhase,
       (SELECT json_extract(w.payload, '$.result.stopReason') FROM workflow_runs w WHERE w.project_id = jobs.project_id
         AND EXISTS (SELECT 1 FROM json_each(w.payload, '$.jobIDs') WHERE value = jobs.id) ORDER BY w.rowid DESC LIMIT 1) AS workflowStop,
      json_extract(payload, '$.context.characters') AS characters, json_extract(payload, '$.context.budget') AS budget,
      json_array_length(payload, '$.context.includedIDs') AS included, json_array_length(payload, '$.context.omittedIDs') AS omitted,
      json_array_length(payload, '$.context.epicIDs') AS areas, json_extract(payload, '$.context.sectionCharacters') AS sections,
      json_array_length(payload, '$.retrievalWork.stages') AS stages, COALESCE(json_extract(payload, '$.readinessWork.attempts'), json_extract(payload, '$.submissionWork.attempts'), json_extract(payload, '$.answerGroupWork.attempts'), json_extract(payload, '$.retrievalWork.attempts'), json_extract(payload, '$.definitionWork.attempts')) AS savedAttempts,
      json_extract(payload, '$.retrievalWork.reuse.stages') AS reusedStages, json_extract(payload, '$.retrievalWork.reuse.final') AS reusedFinal,
      COALESCE(json_array_length(payload, '$.readinessWork.batches'), json_array_length(payload, '$.submissionWork.batches'), json_array_length(payload, '$.answerGroupWork.batches'), json_extract(payload, '$.retrievalWork.epicStages.batches'), json_array_length(payload, '$.definitionWork.batches')) AS stagedBatches,
      CASE WHEN json_type(payload, '$.readinessWork') IS NOT NULL THEN
        (SELECT COUNT(*) FROM json_each(json_extract(payload, '$.readinessWork.receipts')) r WHERE json_type(r.value, '$.response.questions') IS NOT NULL OR json_type(r.value, '$.response.clarificationRead') IS NOT NULL OR json_type(r.value, '$.response.clarificationVerdict') IS NOT NULL)
        WHEN json_type(payload, '$.submissionWork.draftRepair') IS NOT NULL THEN
        (CASE WHEN json_type(payload, '$.submissionWork.proposalRead') IS NOT NULL THEN 1 ELSE json_array_length(payload, '$.submissionWork.batches') END) + (SELECT COUNT(*) FROM json_each(json_extract(payload, '$.submissionWork.receipts')) r WHERE CAST(r.key AS INTEGER) >= json_extract(payload, '$.submissionWork.draftRepair.fromReceipt') AND (json_type(r.value, '$.response.questions') IS NOT NULL OR json_extract(r.value, '$.response.submissionKeep') = 1 OR json_extract(r.value, '$.response.submissionCheck.valid') = 1))
        WHEN json_type(payload, '$.submissionWork') IS NOT NULL THEN
        (SELECT COUNT(*) FROM json_each(json_extract(payload, '$.submissionWork.receipts')) r WHERE json_type(r.value, '$.response.questions') IS NOT NULL OR json_extract(r.value, '$.response.submissionKeep') = 1 OR json_extract(r.value, '$.response.submissionCheck.valid') = 1)
        WHEN json_type(payload, '$.answerGroupWork') IS NOT NULL THEN
        (SELECT COUNT(*) FROM json_each(json_extract(payload, '$.answerGroupWork.receipts')) r WHERE json_type(r.value, '$.response.answerGroupDraft') IS NOT NULL OR json_extract(r.value, '$.response.answerGroupKeep') = 1 OR (json_extract(r.value, '$.response.answerGroupCheck.valid') = 1 AND CAST(r.key AS INTEGER) > COALESCE((SELECT MAX(CAST(repair.key AS INTEGER)) FROM json_each(json_extract(payload, '$.answerGroupWork.receipts')) repair WHERE json_type(repair.value, '$.response.answerGroupRepair') IS NOT NULL), -1)))
        ELSE COALESCE(json_array_length(payload, '$.retrievalWork.epicStages.receipts') + COALESCE(json_extract(payload, '$.retrievalWork.epicStages.collectionBaseline.reads'), 0), json_array_length(payload, '$.definitionWork.receipts')) END AS stagedCompleted,
      COALESCE(json_extract(payload, '$.epicReviewReport.reviewed'), json_extract(payload, '$.gapReport.checked')) AS reviewed,
      COALESCE(json_extract(payload, '$.epicReviewReport.pending'), json_extract(payload, '$.gapReport.pending')) AS pending,
      COALESCE(json_extract(payload, '$.epicReviewReport.waiting'), json_extract(payload, '$.gapReport.waiting')) AS waiting,
      COALESCE(json_extract(payload, '$.epicReviewReport.blocked'), json_extract(payload, '$.gapReport.blocked')) AS blocked,
      json_extract(payload, '$.epicReviewReport.planningPartial') AS planningPartial
      FROM jobs WHERE project_id = ? AND id IN (${ids.map(() => "?").join(",")})
      AND json_extract(payload, '$.kind') IS NULL AND json_extract(payload, '$.helpRequest') IS NULL
      AND COALESCE(json_extract(payload, '$.context.refinementOnly'), 0) = 0 ORDER BY rowid DESC LIMIT 20`)
      .all(projectID, ...ids) as DiagnosticSource[];
    if (rows.length !== ids.length) throw new Error("Choose discovery runs from this project only.");
    const workspace = this.workspace(projectID);
    const report = discoveryDiagnosticReport(rows, workspace?.publicationMetrics && { ...workspace.publicationMetrics, status: workspace.status }, exportedBy);
    if (Buffer.byteLength(JSON.stringify(report)) > discoveryDiagnosticExportLimit) throw tooLarge();
    return report;
  }

  /** Bound ordinary job decoding. Legacy question help retains its old history;
   * new conflict guidance reads only this revision plus an owned active request. */
  workspaceJobs(projectID: string): { jobs: Job[]; helpJobs: Job[] } {
    const jobs = this.db.prepare(`SELECT payload FROM jobs WHERE project_id = ?
      AND json_extract(payload, '$.helpRequest') IS NULL ORDER BY rowid DESC LIMIT 20`).all(projectID) as { payload: string }[];
    const helpJobs = this.db.prepare(`SELECT payload FROM jobs INDEXED BY jobs_ordinary_help WHERE project_id = ?
      AND json_extract(payload, '$.helpRequest') IS NOT NULL
      AND json_type(payload,'$.helpRequest.conflictGuide') IS NULL ORDER BY rowid`).all(projectID) as { payload: string }[];
    const guides = this.db.prepare(`SELECT payload FROM jobs INDEXED BY jobs_conflict_guide_revision WHERE project_id=?
      AND json_type(payload,'$.helpRequest.conflictGuide') IS NOT NULL
      AND json_extract(payload,'$.expectedRevision')=(SELECT revision FROM projects WHERE id=?) ORDER BY rowid`).all(projectID, projectID) as { payload: string }[];
    const activeGuides = this.db.prepare(`SELECT payload FROM jobs INDEXED BY jobs_active_help WHERE project_id=?
      AND json_type(payload,'$.helpRequest')='object' AND json_extract(payload,'$.status') IN ('pending','running')
      AND json_type(payload,'$.helpRequest.conflictGuide') IS NOT NULL
      AND json_extract(payload,'$.expectedRevision')<>(SELECT revision FROM projects WHERE id=?) ORDER BY rowid`).all(projectID, projectID) as { payload: string }[];
    return { jobs: jobs.reverse().map((row) => readStoredJob(row.payload)),
      helpJobs: [...helpJobs, ...guides, ...activeGuides].map(row => readStoredJob(row.payload)) };
  }

  /** Read only backlog receipts, not the growing collection of model results/manifests. */
  gapHistory(projectID: string): GapHistory[] {
    const rows = this.db.prepare(`SELECT id, json_extract(payload, '$.expectedRevision') AS revision,
      json_extract(payload, '$.status') AS status, json_extract(payload, '$.kind') AS kind,
      json_extract(payload, '$.helpRequest') AS help, json_extract(payload, '$.context.refinementOnly') AS refinement,
      json_extract(payload, '$.context.decisionProjection.format') AS projectionFormat,
      json_extract(payload, '$.model') AS model,
      json_type(payload, '$.retrievalWork') AS retrievalType,
      json_extract(payload, '$.retrievalWork.format') AS retrievalFormat,
      json_extract(payload, '$.retrievalWork.attempts') AS retrievalAttempts,
      json_extract(payload, '$.retrievalWork.continuation') AS retrievalContinuation,
      json_type(payload, '$.retrievalWork.final') IS NOT NULL AS hasRetrievalFinal,
      json_extract(payload, '$.context.gapExploration') AS exploration, json_extract(payload, '$.gapReport') AS report,
      CASE WHEN json_type(payload, '$.context.gapExploration.check') IS NULL
        THEN json_extract(payload, '$.context.includedIDs') END AS legacyIncludedIDs
      FROM jobs WHERE project_id = ? AND (json_type(payload, '$.context.gapExploration') IS NOT NULL
        OR json_type(payload, '$.gapReport') IS NOT NULL) ORDER BY rowid`).all(projectID) as {
      id: string; revision: number; status: Job["status"]; kind: string | null; help: string | null;
      refinement: number | null; exploration: string | null; report: string | null; legacyIncludedIDs: string | null;
      projectionFormat: number | null;
      model: string | null; retrievalType: string | null; retrievalFormat: number | null;
      retrievalAttempts: number | null; retrievalContinuation: string | null; hasRetrievalFinal: number;
    }[];
    return rows.map((row) => {
      if (row.projectionFormat !== null && row.projectionFormat !== 1) throw new Error("Unsupported current-decision projection format. Saved evidence was not overwritten.");
      const exploration = row.exploration ? JSON.parse(row.exploration) as NonNullable<Job["context"]>["gapExploration"] : undefined;
      if (exploration?.check !== undefined) gapCheckSchema.parse(exploration.check);
      return { id: row.id, expectedRevision: row.revision, status: row.status, ...(row.kind ? { kind: row.kind } : {}),
        ...(row.model ? { model: modelSelection.parse(JSON.parse(row.model)) } : {}),
        ...(row.retrievalType ? { retrievalAllowance: retrievalAllowanceSchema.parse({ format: row.retrievalFormat,
          attempts: row.retrievalAttempts, continuation: row.retrievalContinuation ? JSON.parse(row.retrievalContinuation) : undefined,
          hasFinal: !!row.hasRetrievalFinal }) } : {}),
        ...(row.help ? { helpRequest: true } : {}), context: { gapExploration: exploration, refinementOnly: !!row.refinement,
          ...(row.legacyIncludedIDs ? { includedIDs: z.array(z.string()).parse(JSON.parse(row.legacyIncludedIDs)) } : {}) },
        ...(row.report ? { gapReport: gapReportSchema.parse(JSON.parse(row.report)) } : {}) };
    });
  }

  private saveJob(job: Job) {
    this.db.transaction(() => {
      // Never fabricate historical start times. Record terminal observation only
      // when a job actually transitions from pending/running in this process.
      if (!job.finishedAt && !["pending", "running"].includes(job.status)) {
        const previous = this.db.prepare("SELECT json_extract(payload, '$.status') AS status FROM jobs WHERE id = ?").get(job.id) as { status: string } | undefined;
        if (previous && ["pending", "running"].includes(previous.status)) job.finishedAt = new Date().toISOString();
      }
      this.db.prepare("UPDATE jobs SET payload = ? WHERE id = ?").run(JSON.stringify(job), job.id);
      this.db.prepare("UPDATE workspaces SET dirty = 1 WHERE project_id = ?").run(job.projectID);
      if (["failed", "cancelled", "interrupted", "stale"].includes(job.status)) {
        const entry = jobActivity(job, activitySnapshot(this.db, job.projectID, job.expectedRevision));
        if (entry) saveActivity(this.db, job.projectID, { ...entry, at: new Date().toISOString(), atLabel: "Recorded" });
      }
    })();
  }

  attachGapReport(id: string, report: GapReport) {
    this.db.transaction(() => {
      const job = this.getJob(id);
      if (job.status !== "running") throw new Error("Job is no longer running.");
      job.gapReport = gapReportSchema.parse(report);
      this.saveJob(job);
    }).immediate();
  }

  attachEpicReviewReport(id: string, report: EpicReviewReport, finish = false): Job {
    return this.db.transaction(() => {
      const job = this.getJob(id);
      if (job.status !== "running" || (job.leaseUntil ?? 0) <= Date.now()) throw new Error("Epic review worker is no longer live.");
      if (this.get(job.projectID).revision !== job.expectedRevision) throw new StaleRevisionError();
      job.epicReviewReport = epicReviewReportSchema.parse(report);
      if (finish) {
        if (report.modelCalls || job.context?.epicReview) throw new Error("Invalid no-call epic review outcome.");
        job.status = "completed"; job.leaseUntil = null;
      }
      this.saveJob(job); return job;
    }).immediate();
  }

  /** A valid missing-evidence response finishes work without certifying a review or revising the project. */
  finishEpicReviewBlocked(id: string, report: EpicReviewReport): Job {
    return this.db.transaction(() => {
      const job = this.getJob(id);
      if (job.status !== "running" || (job.leaseUntil ?? 0) <= Date.now()) throw new Error("Epic review worker is no longer live.");
      if (this.get(job.projectID).revision !== job.expectedRevision) throw new StaleRevisionError();
      const parsed = epicReviewReportSchema.parse(report);
      if (!job.context?.epicReview || job.result || job.retrievalWork?.final
        || !parsed.blockers.some((b) => b.packageID === job.context!.epicReview!.packageID)
        || !parsed.blocked || parsed.modelCalls !== job.retrievalWork?.attempts) throw new Error("Invalid evidence-blocked epic review outcome.");
      job.epicReviewReport = parsed;
      job.status = "completed"; job.leaseUntil = null;
      this.saveJob(job); return job;
    }).immediate();
  }

  /** Keep the epic planner independent of potentially large legacy navigation/output history. */
  epicReviewHistory(projectID: string): Job[] {
    const rows = this.db.prepare("SELECT payload FROM jobs WHERE project_id = ? AND json_type(payload, '$.context.epicReview') IS NOT NULL ORDER BY rowid")
      .iterate(projectID) as Iterable<{ payload: string }>;
    return Array.from(rows, row => readStoredJob(row.payload));
  }

  /** A scheduling projection, never a full job or portable evidence archive.
   * The selected prior is reloaded from its exact durable job before dispatch. */
  epicReviewPlanningHistory(projectID: string): Job[] {
    const rows = this.db.prepare(`SELECT json_remove(payload, '$.discoveryMetrics', '$.telemetry', '$.researchEvidence', '$.sessionID') AS payload
      FROM jobs WHERE project_id = ? AND json_type(payload, '$.context.epicReview') IS NOT NULL ORDER BY rowid`)
      .iterate(projectID) as Iterable<{ payload: string }>;
    return Array.from(rows, row => readStoredJob(row.payload));
  }

  /** Indexed metadata-only shortlist, loaded lazily at verification, never on
   * startup/polling. Authentication still replays each selected original source. */
  exactEpicCheckSources(projectID: string, packageID: string, beforeRevision: number): string[] {
    const rows = this.db.prepare(`SELECT id FROM jobs INDEXED BY jobs_epic_check_sources
      WHERE project_id = ? AND json_extract(payload, '$.context.epicReview.packageID') = ?
        AND json_extract(payload, '$.expectedRevision') < ?
        AND json_extract(payload, '$.status') = 'completed'
        AND json_extract(payload, '$.retrievalWork.epicStages.checkPolicy') = 'exact-epic-check-v1'
        AND json_extract(payload, '$.retrievalWork.epicStages.phase') = 'complete'
        AND json_type(payload, '$.retrievalWork.final') = 'object'
        AND json_type(payload, '$.retrievalWork.epicStages.discoveryPolicy') IS NULL
        AND json_type(payload, '$.retrievalWork.epicStages.collectionBaseline') IS NULL
        AND NOT EXISTS (SELECT 1 FROM json_each(payload, '$.retrievalWork.epicStages.receipts') r
          WHERE json_type(r.value, '$.reusedFrom') IS NOT NULL)
      ORDER BY json_extract(payload, '$.expectedRevision') DESC, rowid DESC LIMIT 4`)
      .all(projectID, packageID, beforeRevision) as { id: string }[];
    return rows.map(row => row.id);
  }

  private explorationViews = new Map<string, { stamp: string; value: ReturnType<typeof explorationProgress> }>();
  private explorationFingerprints = new Map<string, string>();
  private explorationDataVersion: unknown;

  explorationRevisit(projectID: string, jobID: string) {
    const view = this.exploration(projectID);
    if (!view.scopes.some(scope => scope.jobID === jobID && scope.status === "explored-empty")
      || view.scopes.some(scope => scope.jobID === jobID && scope.status !== "explored-empty"))
      throw new Error("Only an unchanged explored scope with no open questions can be explored again. Refresh the progress view first.");
    const job = this.getJob(jobID);
    if (job.projectID !== projectID || job.status !== "completed" || !job.context?.epicReview || !view.skippedPackageIDs.includes(job.context.epicReview.packageID))
      throw new Error("The original completed exploration is unavailable. No allowance was reset.");
    return job.context.epicReview;
  }

  exploration(projectID: string) {
    const dataVersion = this.db.pragma("data_version", { simple: true });
    if (this.explorationDataVersion !== dataVersion) { this.explorationFingerprints.clear(); this.explorationDataVersion = dataVersion; }
    const stamp = `${dataVersion}:${(this.db.prepare("SELECT total_changes() AS count").get() as { count: number }).count}`;
    const cached = this.explorationViews.get(projectID);
    if (cached?.stamp === stamp) return cached.value;
    const project = this.get(projectID);
    // Select only small scheduling metadata, not accumulated model replies,
    // telemetry or the full historical job archive on every browser poll.
    const rows = this.db.prepare(`SELECT id, json_extract(payload, '$.expectedRevision') AS revision,
      json_extract(payload, '$.status') AS status, json_extract(payload, '$.finishedAt') AS at,
      json_extract(payload, '$.context.epicReview') AS review,
      json_extract(payload, '$.retrievalWork.epicStages.emptyCompletion') AS empty,
      json_extract(payload, '$.retrievalWork.epicStages.phase') AS phase,
      json_extract(payload, '$.result.questions') AS questions,
      (SELECT json_group_array(json_object('phase', json_extract(value, '$.phase'), 'batch', json_extract(value, '$.batch')))
        FROM json_each(jobs.payload, '$.retrievalWork.epicStages.receipts')) AS receipts,
      json_extract(payload, '$.retrievalWork.epicStages.verification.groups') AS checks,
      json_extract(payload, '$.context.includedIDs') AS included
      FROM jobs WHERE project_id = ? AND json_type(payload, '$.context.epicReview') IS NOT NULL ORDER BY rowid`).all(projectID) as
      { id: string; revision: number; status: Job["status"]; at: string | null; review: string; empty: string | null; phase: string | null;
        questions: string | null; receipts: string | null; checks: string | null; included: string | null }[];
    const records: ExplorationRecord[] = rows.map(row => {
      const review = epicReviewSchema.parse(JSON.parse(row.review));
      const receipts = row.receipts ? JSON.parse(row.receipts) as { phase: string; batch: number }[] : [];
      const checks = row.checks ? JSON.parse(row.checks) as string[][] : review.guardrailBatches;
      const detailedIDs = review.guardrailBatches ? receipts.flatMap(receipt =>
        (receipt.phase === "discover" ? review.guardrailBatches : checks)?.[receipt.batch] ?? []) : JSON.parse(row.included ?? "[]") as string[];
      return { jobID: row.id, revision: row.revision, status: row.status, at: row.at, review,
        empty: row.empty === "no-surviving-proposals", completed: row.status === "completed" && (row.questions !== null || row.empty === "no-surviving-proposals" && row.phase === "complete"),
        questionTexts: row.questions ? (JSON.parse(row.questions) as { text: string }[]).map(q => q.text) : [], detailedIDs: [...new Set(detailedIDs)] };
    });
    const historical = new Map<number, ReturnType<typeof explorationFingerprinter>>();
    const value = explorationProgress(project, records, revision => this.get(projectID, revision), (revision, record) => {
      const key = `${projectID}:${record.jobID}:${revision}`;
      let digest = this.explorationFingerprints.get(key);
      if (!digest) {
        let fingerprint = historical.get(revision);
        if (!fingerprint) {
          fingerprint = explorationFingerprinter(this.get(projectID, revision));
          historical.set(revision, fingerprint);
          while (historical.size > 2) historical.delete(historical.keys().next().value!);
        }
        digest = fingerprint(record);
        this.explorationFingerprints.set(key, digest);
        while (this.explorationFingerprints.size > 2048) this.explorationFingerprints.delete(this.explorationFingerprints.keys().next().value!);
      }
      return digest;
    });
    this.explorationViews.set(projectID, { stamp, value });
    while (this.explorationViews.size > 8) this.explorationViews.delete(this.explorationViews.keys().next().value!);
    return value;
  }

  /** Derived scheduling only, not exported evidence. Input keys bind workflow
   * material, job/submission data and an explicit planner-algorithm version. */
  epicPlanningReceipts(projectID: string, inputKey: string): Map<string, EpicPlanningCheckpoint> {
    const rows = this.db.prepare("SELECT input_key, group_key, format, payload FROM epic_planning_receipts WHERE project_id = ?")
      .all(projectID) as { input_key: string; group_key: string; format: number; payload: string }[];
    if (rows.some((row) => row.format !== 1)) throw new Error("Unsupported local planning receipt format. Saved work was not overwritten.");
    for (const row of rows) {
      const value = JSON.parse(row.payload) as { format?: unknown; planningPolicy?: unknown };
      if (value.format !== 1 || value.planningPolicy !== undefined && (typeof value.planningPolicy !== "string" || !["staged-headroom-v2", "staged-current-spec-v3", "staged-records-v4", "staged-dense-records-v5"].includes(value.planningPolicy)))
        throw new Error("Unsupported local planning receipt policy. Saved work was not overwritten.");
    }
    return new Map(rows.filter((row) => row.input_key === inputKey).map((row) => [row.group_key, epicPlanningCheckpointSchema.parse(JSON.parse(row.payload))]));
  }

  saveEpicPlanningReceipt(projectID: string, expectedRevision: number, inputKey: string, groupKey: string, value: EpicPlanningCheckpoint) {
    z.string().regex(/^[a-f0-9]{64}$/).parse(inputKey); z.string().regex(/^[a-f0-9]{64}$/).parse(groupKey);
    const payload = JSON.stringify(epicPlanningCheckpointSchema.parse(value));
    this.db.transaction(() => {
      if (this.projectRevision(projectID) !== expectedRevision) throw new StaleRevisionError();
      if (this.db.prepare("SELECT 1 FROM epic_planning_receipts WHERE project_id = ? AND format != 1").get(projectID))
        throw new Error("Unsupported local planning receipt format. Saved work was not overwritten.");
      if (this.db.prepare(`SELECT 1 FROM epic_planning_receipts WHERE project_id = ? AND
        (COALESCE(json_extract(payload, '$.format'), 0) != 1 OR
        (json_type(payload, '$.planningPolicy') IS NOT NULL AND json_extract(payload, '$.planningPolicy') NOT IN ('staged-headroom-v2', 'staged-current-spec-v3', 'staged-records-v4', 'staged-dense-records-v5')))` ).get(projectID))
        throw new Error("Unsupported local planning receipt policy. Saved work was not overwritten.");
      // One input generation per project, capped at 4 MiB/2,000 roots/subtrees.
      // This is disposable derived state, never original decisions or checks.
      this.db.prepare("DELETE FROM epic_planning_receipts WHERE project_id = ? AND input_key != ?").run(projectID, inputKey);
      const size = this.db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(length(CAST(payload AS BLOB))), 0) AS bytes FROM epic_planning_receipts WHERE project_id = ?")
        .get(projectID) as { n: number; bytes: number };
      const previous = this.db.prepare("SELECT payload, length(CAST(payload AS BLOB)) AS bytes FROM epic_planning_receipts WHERE project_id = ? AND group_key = ?")
        .get(projectID, groupKey) as { payload: string; bytes: number } | undefined;
      if (previous) epicPlanningCheckpointSchema.parse(JSON.parse(previous.payload));
      if ((!previous && size.n >= 2000) || size.bytes - (previous?.bytes ?? 0) + Buffer.byteLength(payload) > 4 * 1024 * 1024) return;
      this.db.prepare("INSERT INTO epic_planning_receipts VALUES (?, ?, ?, 1, ?) ON CONFLICT(project_id, group_key) DO UPDATE SET payload = excluded.payload")
        .run(projectID, inputKey, groupKey, payload);
    }).immediate();
  }

  epicPlanningContexts(projectID: string, inputKey: string): Map<string, EpicContextCheckpoint> {
    this.assertPlanningContextFormats(projectID);
    // Validate all generations before a later write can replace an old one.
    const rows = this.db.prepare("SELECT input_key, context_key, payload FROM epic_planning_contexts WHERE project_id = ? ORDER BY rowid")
      .iterate(projectID) as Iterable<{ input_key: string; context_key: string; payload: string }>;
    const contexts = new Map<string, EpicContextCheckpoint>();
    for (const row of rows) {
      const value = epicContextCheckpointSchema.parse(JSON.parse(row.payload)) as EpicContextCheckpoint;
      if (row.input_key === inputKey) rememberEpicContext(contexts, row.context_key, value);
    }
    return contexts;
  }

  /** One explicit planning action may probe several historical namespaces. Read
   * and validate the cache once, retaining only the existing bounded CPU pools.
   * A returned loader must not be shared across actions or used as authority. */
  epicPlanningContextReader(projectID: string): (inputKey: string) => Map<string, EpicContextCheckpoint> {
    this.assertPlanningContextFormats(projectID);
    const pool = new Map<string, EpicContextCheckpoint>();
    for (const row of this.db.prepare(`SELECT input_key, context_key, payload FROM epic_planning_contexts
      WHERE project_id = ? ORDER BY rowid`).iterate(projectID) as Iterable<{ input_key: string; context_key: string; payload: string }>) {
      const value = epicContextCheckpointSchema.parse(JSON.parse(row.payload)) as EpicContextCheckpoint;
      rememberEpicContext(pool, JSON.stringify([row.input_key, row.context_key]), value);
    }
    return inputKey => {
      const result = new Map<string, EpicContextCheckpoint>();
      for (const [identity, value] of pool) {
        const [namespace, key] = JSON.parse(identity) as [string, string];
        if (namespace === inputKey) result.set(key, structuredClone(value));
      }
      return result;
    };
  }

  private assertPlanningContextFormats(projectID: string) {
    // Read the indexed envelope fields, never reparse every large wire payload
    // for each checkpoint. Reject future variants before deleting a generation.
    if (this.db.prepare(`SELECT 1 FROM epic_planning_contexts INDEXED BY epic_planning_context_pool WHERE project_id = ? AND
      (format != 1 OR COALESCE(json_extract(payload, '$.format'), 0) != 1 OR
       COALESCE(json_extract(payload, '$.outcome'), '') NOT IN ('context', 'staged', 'budget', 'planning-failure', 'policy-miss', 'policy-identity', 'resolved-group') OR
       (json_extract(payload, '$.outcome') = 'planning-failure' AND
        COALESCE(json_extract(payload, '$.kind'), '') NOT IN ('context', 'target', 'seed', 'stage-limit')))` ).get(projectID))
      throw new Error("Unsupported intermediate planning context format. Saved work was not overwritten.");
  }

  saveEpicPlanningContext(projectID: string, expectedRevision: number, inputKey: string, contextKey: string, value: EpicContextCheckpoint) {
    z.string().regex(/^[a-f0-9]{64}$/).parse(inputKey); z.string().regex(/^[a-f0-9]{64}$/).parse(contextKey);
    const payload = JSON.stringify(epicContextCheckpointSchema.parse(value));
    const bytes = Buffer.byteLength(payload), success = value.outcome === "context" || value.outcome === "staged";
    const limits = epicPlanningCacheLimits[success ? "context" : "failure"];
    this.db.transaction(() => {
      const current = this.db.prepare("SELECT revision FROM projects WHERE id = ?").get(projectID) as { revision: number } | undefined;
      if (current?.revision !== expectedRevision) throw new StaleRevisionError();
      this.assertPlanningContextFormats(projectID);
      if (bytes > limits.bytes) return; // The computation still proceeds without caching.
      this.db.prepare("DELETE FROM epic_planning_contexts WHERE project_id = ? AND input_key != ?").run(projectID, inputKey);
      // Separate FIFO pools: large wire contexts cannot evict the small failed
      // probes proving why an expensive partition must split or cannot finish.
      const rows = this.db.prepare(`SELECT context_key, bytes FROM epic_planning_contexts WHERE project_id = ?
        AND (json_extract(payload, '$.outcome') IN ('context', 'staged')) = ? ORDER BY rowid`)
        .all(projectID, Number(success)) as { context_key: string; bytes: number }[];
      if (rows.some((row) => row.context_key === contextKey)) return;
      let total = rows.reduce((sum, row) => sum + row.bytes, 0), count = rows.length;
      for (const row of rows) {
        if (count < limits.entries && total + bytes <= limits.bytes) break;
        this.db.prepare("DELETE FROM epic_planning_contexts WHERE project_id = ? AND context_key = ?").run(projectID, row.context_key);
        total -= row.bytes; count--;
      }
      this.db.prepare("INSERT INTO epic_planning_contexts VALUES (?, ?, ?, 1, ?, ?)").run(projectID, inputKey, contextKey, bytes, payload);
    }).immediate();
  }

  /** A checkpoint is evidence of a completed navigation call, never a gap check. */
  checkpointRetrieval(id: string, input: RetrievalWork, context: NonNullable<Job["context"]>, leaseUntil?: number) {
    const stale = this.db.transaction(() => {
      const job = this.getJob(id);
      if (job.status !== "running" || (job.leaseUntil ?? 0) <= Date.now()) throw new Error("Retrieval worker is no longer live.");
      if (context.revision !== job.expectedRevision) throw new StaleRevisionError();
      const work = retrievalWorkSchema.parse(input);
      const originalStages = job.retrievalWork?.epicStages;
      if (originalStages?.candidateAccess && canonicalJSON(originalStages.candidateAccess)
        !== canonicalJSON(work.epicStages?.candidateAccess?.slice(0, originalStages.candidateAccess.length)))
        throw new Error("Candidate comparison checkpoints cannot replace or discard paid navigation.");
      if (originalStages?.linkedEvidence && canonicalJSON(originalStages.linkedEvidence)
        !== canonicalJSON(work.epicStages?.linkedEvidence?.slice(0, originalStages.linkedEvidence.length)))
        throw new Error("Linked comparison checkpoints cannot replace or discard original supporting windows.");
      if (originalStages && (originalStages.proposalPolicy !== work.epicStages?.proposalPolicy || originalStages.discoveryPolicy !== work.epicStages?.discoveryPolicy
        || originalStages.proposalWindowPolicy !== work.epicStages?.proposalWindowPolicy
        || originalStages.checkPolicy !== work.epicStages?.checkPolicy
        || (originalStages.verification || originalStages.phase === "validate" && job.retrievalWork!.attempts > 0 || originalStages.receipts.some(receipt => receipt.phase === "validate"))
          && JSON.stringify(originalStages.verification ?? null) !== JSON.stringify(work.epicStages?.verification ?? null)))
        throw new Error("Discovery verification cannot replace paid checks, frozen drafts or the original proposal policy.");
      if (originalStages?.checkPolicy && work.epicStages && (canonicalJSON(originalStages.receipts)
        !== canonicalJSON(work.epicStages.receipts.slice(0, originalStages.receipts.length))
        || job.retrievalWork!.attempts > 0 && work.epicStages.receipts[originalStages.receipts.length]?.reusedFrom))
        throw new Error("Exact check reuse cannot replace saved receipts or an already charged attempt.");
      if (job.retrievalWork && (job.retrievalWork.research !== work.research
        || JSON.stringify(job.retrievalWork.epicStages?.collectionBaseline ?? null) !== JSON.stringify(work.epicStages?.collectionBaseline ?? null)
        || job.retrievalWork.epicStages?.planKey !== work.epicStages?.planKey
        || JSON.stringify(job.context?.gapExploration) !== JSON.stringify(context.gapExploration)
        || job.context?.epicReview?.packageID !== context.epicReview?.packageID
        || job.context?.epicReview?.inputKey !== context.epicReview?.inputKey))
        throw new Error("Retrieval checkpoint cannot replace its original task, policy or stage plan.");
      const changed = this.projectRevision(job.projectID) !== job.expectedRevision;
      job.retrievalWork = work;
      job.context = context;
      if (leaseUntil !== undefined) {
        const renewal = z.number().int().min(Date.now() + 1).max(Date.now() + 360000).parse(leaseUntil);
        if (!changed) job.leaseUntil = Math.max(job.leaseUntil!, renewal);
      }
      if (changed) {
        job.status = "stale"; job.leaseUntil = null;
        job.diagnostic = "Project changed during discovery. Validated navigation, draft/check receipts and final responses remain attached to their original evidence and spent attempts; no proposals were published. Changed evidence still requires review.";
      }
      this.saveJob(job); return changed;
    }).immediate();
    if (stale) throw new StaleRevisionError();
  }

  retrievalHistory(projectID: string, revision: number, exploration: NonNullable<Job["context"]>["gapExploration"], research: boolean, model: Job["model"], focusEpicID: string | null): Job[] {
    return (this.db.prepare(`SELECT payload FROM jobs WHERE project_id = ?
      AND json_type(payload, '$.retrievalWork') IS NOT NULL
      AND json_extract(payload, '$.expectedRevision') <= ?
      AND json_extract(payload, '$.context.gapExploration.targetRecordID') = ?
      AND json_extract(payload, '$.context.gapExploration.check.inputKey') = ?
      AND json_extract(payload, '$.context.gapExploration.check.lens') = ?
      AND json_extract(payload, '$.retrievalWork.research') = ?
      AND json_extract(payload, '$.model.providerID') = ?
      AND json_extract(payload, '$.model.modelID') = ?
      AND json_extract(payload, '$.model.connectionID') IS ?
      AND json_extract(payload, '$.context.focusEpicID') IS ?
      AND json_extract(payload, '$.status') IN ('failed', 'cancelled', 'interrupted', 'stale')
      ORDER BY rowid DESC LIMIT 1`)
      .all(projectID, revision, exploration?.targetRecordID ?? "", exploration?.check?.inputKey ?? "", exploration?.check?.lens ?? "", research ? 1 : 0,
        model.providerID, model.modelID, model.connectionID ?? null, focusEpicID) as { payload: string }[])
      .map((row) => readStoredJob(row.payload));
  }

  gapContinuationGranted(projectID: string, exploration: NonNullable<Job["context"]>["gapExploration"]): boolean {
    return !!this.db.prepare(`SELECT 1 FROM jobs WHERE project_id = ?
      AND json_type(payload, '$.retrievalWork.continuation') IS NOT NULL
      AND json_extract(payload, '$.context.gapExploration.targetRecordID') = ?
      AND json_extract(payload, '$.context.gapExploration.check.inputKey') = ?
      AND json_extract(payload, '$.context.gapExploration.check.lens') = ? LIMIT 1`)
      .get(projectID, exploration?.targetRecordID ?? "", exploration?.check?.inputKey ?? "", exploration?.check?.lens ?? "");
  }

  /** A saved no-call outcome is not a model check and never advances specification state. */
  finishGapIdle(id: string, report: GapReport): Job {
    return this.db.transaction(() => {
      const job = this.getJob(id);
      if (job.status !== "running" || job.context?.gapExploration?.check || report.modelCalls !== 0) throw new Error("Invalid no-call gap outcome.");
      job.gapReport = gapReportSchema.parse(report);
      job.status = (job.leaseUntil ?? 0) <= Date.now() ? "interrupted" : this.get(job.projectID).revision !== job.expectedRevision ? "stale" : "completed";
      job.leaseUntil = null;
      this.saveJob(job); return job;
    }).immediate();
  }

  claimJob(id: string, leaseUntil: number) {
    this.db.transaction(() => {
      const job = this.getJob(id);
      if (job.status !== "pending" || (job.leaseUntil ?? 0) <= Date.now() || leaseUntil <= Date.now()) throw new Error("Job cannot be claimed.");
      job.status = "running";
      job.startedAt = new Date().toISOString();
      job.leaseUntil = leaseUntil;
      this.saveJob(job);
    }).immediate();
  }

  attachSession(id: string, sessionID: string) {
    this.db.transaction(() => {
      const job = this.getJob(id);
      if (job.status !== "running") throw new Error("Job is no longer running.");
      job.sessionID = sessionID;
      this.saveJob(job);
    }).immediate();
  }

  attachTelemetry(id: string, input: unknown) {
    const telemetry = telemetrySchema.parse(input);
    this.db.transaction(() => {
      const job = this.getJob(id);
      if (job.status !== "running") throw new Error("Job is no longer running.");
      job.telemetry = telemetry;
      this.saveJob(job);
    }).immediate();
  }

  attachContext(id: string, context: NonNullable<Job["context"]>) {
    this.db.transaction(() => {
      const job = this.getJob(id);
      if (job.status !== "running") throw new Error("Job is no longer running.");
      job.context = context;
      this.saveJob(job);
    }).immediate();
  }

  beginDefinitionRequest(id: string, input: Project, context: ContextPack) {
    return this.db.transaction(() => beginDefinitionRequest(this.db, this.getJob(id), input, context)).immediate();
  }
  finishDefinitionRequest(id: string, requestID: string, response: unknown) {
    this.db.transaction(() => finishDefinitionRequest(this.db, this.getJob(id), requestID, response)).immediate();
  }
  definitionPublication(projectID: string, epicID: string, assessmentRevision: number) {
    return readDefinitionPublication(this.db, projectID, epicID, assessmentRevision);
  }
  previewDefinitionFindingOrigins(projectID: string, request: unknown) {
    return this.db.transaction(() => previewDefinitionFindingOrigins(this.db, projectID, request)).deferred();
  }
  inspectDefinitionSources(projectID: string, query: unknown) {
    return this.db.transaction(() => inspectDefinitionSources(this.db, projectID, query)).deferred();
  }
  prepareDefinitionJointReview(projectID: string, request: unknown) {
    return this.db.transaction(() => prepareDefinitionJointReview(this.db, projectID, request)).deferred();
  }
  beginDefinitionJointReview(projectID: string, request: unknown) {
    return this.db.transaction(() => {
      const prepared = prepareDefinitionJointReview(this.db, projectID, request); if (prepared.status !== "prepared") return prepared;
      const prior = reusableDefinitionJointRun(this.db, prepared.task); if (prior?.status === "unavailable") return prior;
      if (prior?.status === "recorded" && prior.run.completedAt && this.getJob(prior.run.jobID).status === "completed")
        return { status: "recorded" as const, job: this.getJob(prior.run.jobID), run: prior.run, reused: true };
      const { job } = this.beginJob(projectID, prepared.project.revision); job.kind = "definition-joint-review"; job.context = prepared.task.context.manifest; this.saveJob(job);
      const run = { format: 1 as const, policy: "definition-joint-run-v1" as const, projectID, jobID: job.id, request: definitionFindingPreviewRequestSchema.parse(request),
        candidateKey: prepared.task.candidateKey, contextKey: prepared.task.contextKey, reserved: false, createdAt: new Date().toISOString(),
        ...(prior?.status === "recorded" ? { sourceJobID: prior.root.jobID, response: prior.root.response!, respondedAt: prior.root.respondedAt! } : {}) };
      writeDefinitionJointRun(this.db, run);
      return { status: "started" as const, job, run, reused: !!run.sourceJobID };
    }).immediate();
  }
  reserveDefinitionJointReview(jobID: string) {
    return this.db.transaction(() => {
      const job = this.getJob(jobID), run = readDefinitionJointRun(this.db, jobID);
      if (!run || job.kind !== "definition-joint-review" || job.status !== "running" || (job.leaseUntil ?? 0) <= Date.now() || run.reserved || run.sourceJobID)
        throw new Error("Joint review request is not live or its one-request allowance is already reserved.");
      const prepared = prepareDefinitionJointReview(this.db, job.projectID, run.request);
      if (prepared.status !== "prepared" || prepared.task.candidateKey !== run.candidateKey || prepared.task.contextKey !== run.contextKey)
        throw new StaleRevisionError();
      run.reserved = true; writeDefinitionJointRun(this.db, run); return prepared;
    }).immediate();
  }
  recordDefinitionJointResponse(jobID: string, response: unknown) {
    this.db.transaction(() => {
      const job = this.getJob(jobID), run = readDefinitionJointRun(this.db, jobID);
      if (!run || job.kind !== "definition-joint-review" || job.status !== "running" || (job.leaseUntil ?? 0) <= Date.now() || !run.reserved || run.sourceJobID)
        throw new Error("Joint response requires its live app-owned request witness.");
      const prepared = prepareDefinitionJointReview(this.db, job.projectID, run.request);
      if (prepared.status !== "prepared" || prepared.task.candidateKey !== run.candidateKey || prepared.task.contextKey !== run.contextKey) throw new StaleRevisionError();
      const checked = validateDefinitionJointResponse(prepared.task, response);
      if (run.response && jointKey(run.response) !== jointKey(checked.response)) throw new Error("Joint review response is immutable.");
      run.response = checked.response; run.respondedAt ??= new Date().toISOString(); writeDefinitionJointRun(this.db, run);
    }).immediate();
  }
  finishDefinitionJointReview(jobID: string, deadline = Number.POSITIVE_INFINITY) {
    return this.db.transaction(() => {
      const job = this.getJob(jobID), run = readDefinitionJointRun(this.db, jobID);
      if (!run?.response || job.kind !== "definition-joint-review" || job.status !== "running" || (job.leaseUntil ?? 0) <= Date.now()) throw new Error("Joint review has no live returned response to complete.");
      const prepared = prepareDefinitionJointReview(this.db, job.projectID, run.request);
      if (prepared.status !== "prepared" || prepared.task.candidateKey !== run.candidateKey || prepared.task.contextKey !== run.contextKey) throw new StaleRevisionError();
      if (run.sourceJobID) {
        const root = readDefinitionJointRun(this.db, run.sourceJobID);
        if (!root?.reserved || root.sourceJobID || !root.response || root.candidateKey !== run.candidateKey || root.contextKey !== run.contextKey
          || root.respondedAt !== run.respondedAt || jointKey(root.response) !== jointKey(run.response)) throw new Error("Original joint response witness cannot be proved.");
      } else if (!run.reserved) throw new Error("Joint review has no app-owned dispatch witness.");
      run.result = validateDefinitionJointResponse(prepared.task, run.response).result;
      if (Date.now() >= deadline) throw new DOMException("Joint review time limit reached", "TimeoutError");
      if ((job.leaseUntil ?? 0) <= Date.now()) throw new Error("Joint review worker lease expired; returned evidence was retained.");
      run.completedAt = new Date().toISOString();
      writeDefinitionJointRun(this.db, run); job.status = "completed"; job.finishedAt = run.completedAt; job.leaseUntil = null; this.saveJob(job);
      return { status: "recorded" as const, job, run, reused: !!run.sourceJobID };
    }).immediate();
  }
  definitionJointReview(jobID: string) { return readDefinitionJointRun(this.db, jobID); }
  private scopedReviews() {
    return new DefinitionScopeReviewStore(this.db, { begin: (id, revision) => {
      this.recoverExpiredJobs();
      const blocker = this.assessmentRecoveryBlocker(id);
      if (blocker) throw new OperationConflictError(`Scoped review requires an idle, paused workspace with resolved input. ${blocker}`);
      return this.beginJob(id, revision);
    }, get: (id) => this.getJob(id), save: (job) => this.saveJob(job) });
  }
  beginDefinitionScopeReview(projectID: string, input: unknown) { return this.scopedReviews().begin(projectID, input); }
  reserveDefinitionScopeReview(jobID: string) { return this.scopedReviews().reserve(jobID); }
  recordDefinitionScopeResponse(jobID: string, response: unknown) { return this.scopedReviews().response(jobID, response); }
  finishDefinitionScopeReview(jobID: string, deadline = Number.POSITIVE_INFINITY) { return this.scopedReviews().finish(jobID, deadline); }
  definitionScopeReview(jobID: string) { return readDefinitionScopeRun(this.db, jobID); }
  inspectDefinitionScopeReview(projectID: string, query: unknown) { return this.db.transaction(() => inspectDefinitionScopeRun(this.db, projectID, query)).deferred(); }
  inspectDefinitionScopeProvenance(projectID: string, query: unknown) { return this.db.transaction(() => this.scopedReviews().provenance(projectID, query)).deferred(); }
  private mixedReviews() {
    return new DefinitionMixedReviewStore(this.db, { begin: (id, revision) => {
      this.recoverExpiredJobs(); const blocker = this.assessmentRecoveryBlocker(id);
      if (blocker) throw new OperationConflictError(`Mixed review requires an idle, paused workspace with resolved input. ${blocker}`);
      const started = this.beginJob(id, revision); this.pauseQueue(id, true); return started;
    }, get: (id) => this.getJob(id), save: (job) => this.saveJob(job) }, this.scopedReviews());
  }
  prepareDefinitionMixedReview(projectID: string, request: unknown) { return this.db.transaction(() => this.mixedReviews().prepare(projectID, request)).deferred(); }
  beginDefinitionMixedReview(projectID: string, input: unknown) { return this.mixedReviews().begin(projectID, input); }
  reserveDefinitionMixedReview(jobID: string) { return this.mixedReviews().reserve(jobID); }
  recordDefinitionMixedResponse(jobID: string, response: unknown) { return this.mixedReviews().response(jobID, response); }
  finishDefinitionMixedReview(jobID: string, deadline = Number.POSITIVE_INFINITY) { return this.mixedReviews().finish(jobID, deadline); }
  definitionMixedReview(jobID: string) { return readDefinitionMixedRun(this.db, jobID); }
  inspectDefinitionMixedReview(projectID: string, query: unknown) { return this.db.transaction(() => this.mixedReviews().inspect(projectID, query)).deferred(); }
  definitionMixedCatalog(projectID: string, query: unknown) { return this.db.transaction(() => inspectDefinitionMixedCatalog(this.db, this.scopedReviews(), projectID, query)).deferred(); }
  definitionMixedStatus(projectID: string, query: unknown) { return this.db.transaction(() => inspectDefinitionMixedStatus(this.db, projectID, query)).deferred(); }
  private mixedPublications() { return new DefinitionMixedPublicationStore(this.db, this.mixedReviews()); }
  previewMixedPublication(projectID: string, query: unknown) { return this.db.transaction(() => this.mixedPublications().preview(projectID, query)).deferred(); }
  saveMixedReview(projectID: string, input: unknown) {
    return this.db.transaction(() => {
      this.assertNoExecution(projectID);
      if (this.workflowBusy(projectID) || this.discoveryActive(projectID)) throw new OperationConflictError("Stop active work before saving a mixed review.");
      const result = this.mixedPublications().save(projectID, input);
      if (result.status === "recorded" && !result.reused) saveActivity(this.db, projectID, { id: `mixed-review:${result.review.id}`, type: "discovery", title: "Mixed finding review saved",
        summary: "Exact original findings and complete scoped concerns reviewed locally. No assessment, score, product approval or implementation changed.",
        reason: "Content acknowledgement only; applying findings requires separate consent.", highlight: true, features: [], changes: [], at: result.review.savedAt, atLabel: "Recorded" });
      return result;
    }).immediate();
  }
  mixedReviewHistory(projectID: string, input: unknown) { return this.db.transaction(() => this.mixedPublications().history(projectID, input)).deferred(); }
  readMixedReview(projectID: string, reviewID: string) { return this.db.transaction(() => readMixedSavedReview(this.db, projectID, reviewID)).deferred(); }
  previewMixedApply(projectID: string, input: unknown): DefinitionMixedApplyPreview {
    const query = definitionMixedApplyQuerySchema.parse(input);
    return this.db.transaction((): DefinitionMixedApplyPreview => {
      const previous = readMixedPublication(this.db, projectID, query.reviewID);
      if (previous.status === "recorded") {
        const r = previous.receipt;
        if (r.reviewKey !== query.reviewKey || r.inputRevision !== query.revision || r.inputSnapshotKey !== query.snapshotKey) return { status: "unavailable", reason: "review-changed" };
        const current = publicationProject(this.db, projectID);
        return { status: "applied", receipt: r, current: !!current && jointKey(current) === r.publishedSnapshotKey };
      }
      if (previous.reason !== "not-recorded") return previous;
      const prepared = this.mixedPublications().prepareApply(projectID, query); if (prepared.status !== "prepared") return prepared;
      const blocker = this.assessmentRecoveryBlocker(projectID, prepared.project);
      return blocker ? { status: "unavailable", reason: blocker } : { status: "eligible", plan: prepared.plan };
    }).deferred();
  }
  applyMixedReview(projectID: string, input: unknown): DefinitionMixedApplyResult {
    const { applyKey, confirmApply: _, ...query } = definitionMixedApplySchema.parse(input);
    return this.db.transaction((): DefinitionMixedApplyResult => {
      const previous = readMixedPublication(this.db, projectID, query.reviewID);
      if (previous.status === "recorded") {
        const r = previous.receipt, project = publicationProject(this.db, projectID);
        if (r.reviewKey !== query.reviewKey || r.applyKey !== applyKey || r.inputRevision !== query.revision || r.inputSnapshotKey !== query.snapshotKey) return { status: "unavailable", reason: "apply-plan-changed" };
        return project && jointKey(project) === r.publishedSnapshotKey ? { status: "applied", receipt: r, project, reused: true } : { status: "unavailable", reason: "publication-not-current" };
      }
      if (previous.reason !== "not-recorded") return previous;
      const prepared = this.mixedPublications().prepareApply(projectID, query); if (prepared.status !== "prepared") return prepared;
      const blocker = this.assessmentRecoveryBlocker(projectID, prepared.project); if (blocker) throw new OperationConflictError(blocker);
      if (prepared.plan.applyKey !== applyKey) return { status: "unavailable", reason: "apply-plan-changed" };
      const publicationID = randomUUID(), publishedAt = new Date().toISOString(), assessment = mixedAssessment(prepared.project, prepared.review, publicationID, publishedAt);
      const project = this.mutate(projectID, query.revision, "Reviewed mixed definition assessment applied", (project) => {
        const before = structuredClone(project);
        project.assessments = [...project.assessments.filter((a) => a.epicID !== prepared.review.epicID), assessment];
        project.roundChanges = ["Applied reviewed mixed original findings. Original dates, statuses, evidence, uncertainty and complete scoped concerns remain. Confidence is conservatively low; product choices and implementation are unchanged."];
        const execution = this.execution(projectID);
        execution.definitionRevision = extendDefinitionRevision(before, { ...project, revision: project.revision + 1 }, execution);
        this.saveExecution(projectID, execution, undefined, { revision: query.revision });
      });
      const fields = { format: 1 as const, policy: "definition-mixed-publication-v1" as const, authority: "publication-evidence-only" as const, canAuthorizeFurtherWork: false as const,
        publicationID, projectID, epicID: prepared.review.epicID, reviewID: prepared.review.id, reviewKey: prepared.review.reviewKey, previewKey: prepared.review.preview.previewKey,
        applyKey, inputRevision: query.revision, publishedRevision: project.revision, inputSnapshotKey: query.snapshotKey, publishedSnapshotKey: jointKey(project),
        assessmentKey: jointKey(assessment), metadataKey: assessment.mixedReview.publicationKey, publishedAt, authorization: "explicit-reviewed-mixed-findings-apply" as const, confidencePolicy: "conservative-low-v1" as const };
      const receipt = definitionMixedPublicationReceiptSchema.parse({ ...fields, receiptKey: jointKey(fields) });
      this.db.prepare("INSERT INTO definition_mixed_publications VALUES (?, ?, ?)").run(projectID, query.reviewID, JSON.stringify(receipt));
      saveActivity(this.db, projectID, { id: `mixed-publication:${query.reviewID}`, revision: project.revision, type: "discovery", title: "Reviewed mixed findings applied",
        summary: "Current definition assessment updated from exact original findings. Original scoped concerns and dates retained with low confidence; no product decisions or implementation evidence changed.",
        reason: "Separate explicit assessment-only apply. No AI requests, approvals, planning, coding or automatic skips authorized.", highlight: true,
        features: [{ id: prepared.review.epicID, title: project.epics.find((e) => e.id === prepared.review.epicID)!.title }], changes: [], at: publishedAt, atLabel: "Recorded" });
      return { status: "applied", project, receipt, reused: false };
    }).immediate();
  }
  previewDefinitionCombination(projectID: string, input: unknown) {
    return this.db.transaction(() => previewDefinitionCombination(this.db, projectID, input)).deferred();
  }
  saveDefinitionCombinationReview(projectID: string, input: unknown): DefinitionCombinationReviewResult {
    const query = definitionCombinationSaveSchema.parse(input);
    return this.db.transaction((): DefinitionCombinationReviewResult => {
      this.assertNoExecution(projectID);
      if (this.workflowBusy(projectID) || this.discoveryActive(projectID)) throw new OperationConflictError("Stop active work before saving a reviewed combination. No review was saved.");
      const { previewKey, confirmReviewed: _, ...selection } = query;
      const prepared = previewDefinitionCombination(this.db, projectID, selection);
      if (prepared.status !== "recorded") return prepared;
      if (prepared.preview.previewKey !== previewKey) return { status: "unavailable", reason: "preview-changed" };
      const existing = this.db.prepare("SELECT review_id FROM definition_combination_reviews WHERE project_id = ? AND preview_key = ?").get(projectID, previewKey) as { review_id: string } | undefined;
      if (existing) { const saved = readDefinitionCombinationReview(this.db, projectID, existing.review_id); return saved.status === "recorded" ? { ...saved, reused: true } : saved; }
      const fields = { format: 1 as const, policy: "definition-combination-review-v1" as const, authority: "review-evidence-only" as const, canPublish: false as const,
        id: randomUUID(), projectID, epicID: query.epicID, savedAt: new Date().toISOString(), acknowledgement: "reviewed-content-only" as const, preview: prepared.preview };
      const review = definitionCombinationReviewSchema.parse({ ...fields, reviewKey: jointKey(fields) }), payload = JSON.stringify(review);
      if (Buffer.byteLength(payload, "utf8") > definitionCombinationReviewBytes) return { status: "unavailable", reason: "read-limit" };
      this.db.prepare("INSERT INTO definition_combination_reviews VALUES (?, ?, ?, ?, ?)").run(projectID, review.id, query.epicID, previewKey, payload);
      const area = this.db.prepare("SELECT json_extract(e.value, '$.title') AS title FROM projects p, json_each(p.payload, '$.epics') e WHERE p.id = ? AND json_extract(e.value, '$.id') = ? LIMIT 1").get(projectID, query.epicID) as { title: string } | undefined;
      saveActivity(this.db, projectID, { id: `combination-review:${review.id}`, type: "discovery", title: "Combined finding review saved",
        summary: "Reviewed original finding contents saved locally. No assessment, score, requirement or approval changed.",
        reason: "Explicit content-review acknowledgement only; not publication, readiness or permission to skip reviews.", highlight: true,
        features: [{ id: query.epicID, title: area?.title ?? query.epicID }], changes: [], at: review.savedAt, atLabel: "Recorded" });
      return { status: "recorded", review, reused: false };
    }).immediate();
  }
  definitionCombinationHistory(projectID: string, input: unknown) { return definitionCombinationHistory(this.db, projectID, input); }
  readDefinitionCombinationReview(projectID: string, id: string) { return readDefinitionCombinationReview(this.db, projectID, id); }
  previewDefinitionCombinationApply(projectID: string, input: unknown): DefinitionCombinationApplyPreview {
    const query = definitionCombinationApplyQuerySchema.parse(input);
    return this.db.transaction((): DefinitionCombinationApplyPreview => {
      const previous = readCombinationPublication(this.db, projectID, query.reviewID);
      if (previous.status === "recorded") {
        if (previous.receipt.reviewKey !== query.reviewKey || previous.receipt.inputRevision !== query.revision || previous.receipt.inputSnapshotKey !== query.snapshotKey)
          return { status: "unavailable", reason: "review-changed" };
        const current = publicationProject(this.db, projectID);
        return { status: "applied", receipt: previous.receipt, current: !!current && jointKey(current) === previous.receipt.publishedSnapshotKey };
      }
      if (previous.reason !== "not-recorded") return previous;
      const prepared = prepareCombinationApply(this.db, projectID, query); if (prepared.status !== "prepared") return prepared;
      const blocker = this.assessmentRecoveryBlocker(projectID, prepared.project);
      return blocker ? { status: "unavailable", reason: blocker.replaceAll("restoring", "applying reviewed findings").replaceAll("Recovery", "Applying findings") }
        : { status: "eligible", plan: prepared.plan };
    }).deferred();
  }
  applyDefinitionCombination(projectID: string, input: unknown): DefinitionCombinationApplyResult {
    const { applyKey, confirmApply: _, ...query } = definitionCombinationApplySchema.parse(input);
    return this.db.transaction((): DefinitionCombinationApplyResult => {
      const previous = readCombinationPublication(this.db, projectID, query.reviewID);
      if (previous.status === "recorded") {
        const r = previous.receipt, current = publicationProject(this.db, projectID);
        if (r.reviewKey !== query.reviewKey || r.applyKey !== applyKey || r.inputRevision !== query.revision || r.inputSnapshotKey !== query.snapshotKey)
          return { status: "unavailable", reason: "apply-plan-changed" };
        return current && jointKey(current) === r.publishedSnapshotKey ? { status: "applied", receipt: r, project: current, reused: true }
          : { status: "unavailable", reason: "publication-not-current" };
      }
      if (previous.reason !== "not-recorded") return previous;
      const prepared = prepareCombinationApply(this.db, projectID, query); if (prepared.status !== "prepared") return prepared;
      const blocker = this.assessmentRecoveryBlocker(projectID, prepared.project); if (blocker) throw new OperationConflictError(blocker);
      if (prepared.plan.applyKey !== applyKey) return { status: "unavailable", reason: "apply-plan-changed" };
      const publicationID = randomUUID(), publishedAt = new Date().toISOString(), assessment = combinedAssessment(prepared.project, prepared.review, publicationID, publishedAt);
      const project = this.mutate(projectID, query.revision, "Reviewed combined definition assessment applied", (project) => {
        const before = structuredClone(project);
        project.assessments = [...project.assessments.filter((a) => a.epicID !== prepared.review.epicID), assessment];
        project.roundChanges = ["Applied reviewed original definition findings. Original statuses, dates, evidence and gaps are retained. Confidence is conservatively low. Product decisions, requirements, approvals and coding are unchanged."];
        const execution = this.execution(projectID);
        execution.definitionRevision = extendDefinitionRevision(before, { ...project, revision: project.revision + 1 }, execution);
        this.saveExecution(projectID, execution, undefined, { revision: query.revision });
      });
      const fields = { format: 1 as const, policy: "definition-combination-publication-v1" as const, authority: "publication-evidence-only" as const, canAuthorizeFurtherWork: false as const,
        publicationID, projectID, epicID: prepared.review.epicID, reviewID: prepared.review.id, reviewKey: prepared.review.reviewKey, previewKey: prepared.review.preview.previewKey,
        applyKey, inputRevision: query.revision, publishedRevision: project.revision, inputSnapshotKey: query.snapshotKey, publishedSnapshotKey: jointKey(project),
        assessmentKey: jointKey(assessment), metadataKey: assessment.combinedReview.publicationKey, publishedAt,
        authorization: "explicit-reviewed-findings-apply" as const, confidencePolicy: "conservative-low-v1" as const };
      const receipt = definitionCombinationPublicationSchema.parse({ ...fields, receiptKey: jointKey(fields) });
      saveActivity(this.db, projectID, { id: `combination-publication:${prepared.review.id}`, revision: project.revision, type: "discovery", title: "Reviewed definition findings applied",
        summary: "Current definition assessment updated from exact original findings. Product decisions and implementation evidence are unchanged.",
        reason: "Separate explicit current-assessment apply; no AI calls, product approvals, planning or coding authorized.", highlight: true,
        features: [{ id: prepared.review.epicID, title: project.epics.find((e) => e.id === prepared.review.epicID)!.title }], changes: [], at: publishedAt, atLabel: "Recorded", definitionPublication: receipt });
      return { status: "applied", project, receipt, reused: false };
    }).immediate();
  }
  definitionJointUsage(projectID: string, input: unknown = {}) {
    const query = definitionJointUsageQuerySchema.parse(input);
    return this.db.transaction(() => {
      const rows = this.db.prepare(`SELECT j.id, json_extract(j.payload, '$.status') AS status,
        CASE WHEN length(CAST(json_extract(j.payload, '$.discoveryMetrics') AS BLOB)) <= 32768 THEN json_extract(j.payload, '$.discoveryMetrics') END AS metrics,
        json_type(j.payload, '$.discoveryMetrics') IS NOT NULL AS metricsPresent,
        json_extract(r.payload, '$.sourceJobID') AS sourceJobID FROM jobs j
        LEFT JOIN definition_joint_reviews r ON r.job_id = j.id AND r.project_id = j.project_id
        WHERE j.project_id = ? AND json_extract(j.payload, '$.kind') = 'definition-joint-review'
        ${query.epicID ? "AND json_extract(j.payload, '$.context.focusEpicID') = ?" : ""} ORDER BY j.rowid DESC LIMIT 21`)
        .all(...[projectID, ...(query.epicID ? [query.epicID] : [])]) as DefinitionJointUsageSource[];
      const combinations = combinationUsageSources(this.db, projectID, query.epicID);
      return definitionJointUsageReport(rows.slice(0, 20), rows.length > 20, combinations.reviews, combinations.hasMore);
    }).deferred();
  }
  inspectDefinitionJointReview(projectID: string, epicID: string, jobID?: string): DefinitionJointView {
    return this.db.transaction((): DefinitionJointView => {
      const row = jobID ? this.db.prepare("SELECT job_id FROM definition_joint_reviews WHERE project_id = ? AND job_id = ? AND json_extract(payload, '$.request.epicID') = ?").get(projectID, jobID, epicID)
        : this.db.prepare("SELECT job_id FROM definition_joint_reviews WHERE project_id = ? AND json_extract(payload, '$.request.epicID') = ? ORDER BY rowid DESC LIMIT 1").get(projectID, epicID);
      if (!row) return { status: "unavailable", reason: "not-recorded" };
      const run = readDefinitionJointRun(this.db, (row as { job_id: string }).job_id);
      if (!run || run.projectID !== projectID || run.request.epicID !== epicID) return { status: "unavailable", reason: "saved-review-unproved" };
      const job = this.getJob(run.jobID);
      if (job.projectID !== projectID || job.kind !== "definition-joint-review" || job.context?.definitionJointReview?.candidateKey !== run.candidateKey
        || job.context.definitionJointReview.contextKey !== run.contextKey || job.context.definitionJointReview.snapshotKey !== run.request.snapshotKey)
        return { status: "unavailable", reason: "saved-review-unproved" };
      return { status: "recorded", format: 1, policy: "definition-joint-view-v1", authority: "review-evidence-only", canPublish: false,
        projectID, epicID, jobID: run.jobID, jobStatus: ["pending", "running"].includes(job.status) && (job.leaseUntil ?? 0) <= Date.now() ? "interrupted" : job.status,
        request: run.request, createdAt: run.createdAt, reserved: run.reserved,
        ...(run.sourceJobID ? { sourceJobID: run.sourceJobID } : {}), ...(run.respondedAt ? { respondedAt: run.respondedAt } : {}),
        ...(run.completedAt ? { completedAt: run.completedAt } : {}), ...(run.result ? { result: run.result } : {}), ...(run.response ? { response: run.response } : {}) };
    }).deferred();
  }

  attachResearch(id: string, evidence: unknown[]) {
    const parsed = evidence.map((item) => researchEvidenceSchema.parse(item));
    this.db.transaction(() => {
      const job = this.getJob(id);
      if (job.status !== "running") throw new Error("Job is no longer running.");
      job.researchEvidence = parsed;
      this.saveJob(job);
    }).immediate();
  }

  assertSubmissionClarification(project: Project, source: Job) {
    const work = source.submissionWork;
    const item = this.submissions(project.id).find((s) => s.id === work?.submissionID);
    const latest = [...this.jobs(project.id)].reverse().find((j) => j.submissionWork?.submissionID === work?.submissionID);
    if (source.projectID !== project.id || !work || !submissionQuestionBlock(source) || !item || item.archivedAt
      || !["saved", "needs-attention"].includes(item.status) || !latest || JSON.stringify(latest.submissionWork) !== JSON.stringify(work))
      throw new Error("Saved-response clarification no longer matches the latest retained blocker. Original work was preserved.");
    const materials = submissionMaterials(project, item, work.task, undefined, work.supportPolicy);
    if (!recoverSubmissionPermissions(materials, structuredClone(work), source).blocked)
      throw new Error("This saved-response blocker needs processing recovery, not a new product question.");
    return item;
  }

  assertSubmissionDraftRepair(project: Project, item: Submission, work: SubmissionWork) {
    const repair = work.draftRepair;
    if (!repair) return;
    const source = this.getJob(repair.sourceJobID), original = source.submissionWork;
    if (repair.policy === "saved-decision-correction-v1" && canonicalJSON(original?.draftRepair) !== canonicalJSON(repair))
      throw new Error("Saved-decision correction requires its explicitly authorized original grant.");
    const expected = source.projectID === project.id && original
      && (repair.policy === "saved-decision-correction-v1"
        ? submissionDecisionCorrection(submissionMaterials(project, item, original.task, undefined, original.supportPolicy),
          { ...original, draftRepair: undefined, attempts: original.draftRepair!.priorAttempts },
          { ...source, submissionWork: { ...original, draftRepair: undefined, attempts: original.draftRepair!.priorAttempts } })
        : repair.policy === "invalid-requirement-evidence-v1"
        ? submissionCitationRepair(submissionMaterials(project, item, original.task, undefined, original.supportPolicy), original, source)
        : repair.policy === "invalid-scoped-output-v1"
        ? submissionScopedRepair(submissionMaterials(project, item, original.task, undefined, original.supportPolicy), original, source)
        : submissionDraftRepair(submissionMaterials(project, item, original.task, undefined, original.supportPolicy), original, this.submissionRecoveryJobs(project.id, item.id)));
    if (canonicalJSON(expected) !== canonicalJSON(repair) || original?.materialKey !== work.materialKey || original.planKey !== work.planKey
      || JSON.stringify(original.task) !== JSON.stringify(work.task)
      || JSON.stringify(work.receipts.slice(0, repair.fromReceipt)) !== JSON.stringify(original.receipts))
      throw new Error("Corrective review requires its completed no-question clarification and unchanged original rejected ledger.");
  }

  checkpointReadiness(id: string, input: ReadinessWork, context: NonNullable<Job["context"]>) {
    const stale = this.db.transaction(() => {
      const job = this.getJob(id), work = readinessWorkSchema.parse(input);
      if (job.status !== "running" || (job.leaseUntil ?? 0) <= Date.now()) throw new Error("Clarification worker is no longer live.");
      if (context.revision !== job.expectedRevision) throw new StaleRevisionError();
      if (JSON.stringify(context.readinessQuestions) !== JSON.stringify(work.task) || context.readinessStage?.planKey !== work.planKey)
        throw new Error("Clarification checkpoint requires its exact task and plan.");
      if (job.readinessWork && (job.readinessWork.planKey !== work.planKey || job.readinessWork.materialKey !== work.materialKey))
        throw new Error("Clarification checkpoint cannot replace its original material or plan.");
      job.readinessWork = structuredClone(work);
      return this.saveRetainedStageCheckpoint(job, context, "Clarification");
    }).immediate();
    if (stale) throw new StaleRevisionError();
  }

  checkpointRefinement(id: string, input: RefinementWork, context: NonNullable<Job["context"]>, requestStarted = false) {
    const stale = this.db.transaction(() => {
      const job = this.getJob(id), work = refinementWorkSchema.parse(input);
      refinementStageSchema.parse(context.refinementStage);
      if (job.status !== "running" || (job.leaseUntil ?? 0) <= Date.now()) throw new Error("Refinement worker is no longer live.");
      if (context.revision !== job.expectedRevision) throw new StaleRevisionError();
      if (!context.refinementOnly || !sameRefinementTask({ ...job, context }, work.requirementID, work.pair) || context.refinementStage?.policy !== work.policy || context.submissionIDs?.length || context.readinessQuestions || context.definitionAssessment
        || context.gapExploration || context.epicReview || job.submissionWork || job.readinessWork || job.definitionWork || job.retrievalWork
        || context.refinementStage?.planKey !== work.planKey)
        throw new Error("Refinement checkpoint requires its exact target and plan.");
      if (job.refinementWork && (job.refinementWork.planKey !== work.planKey || job.refinementWork.materialKey !== work.materialKey
        || JSON.stringify(job.context?.refinementTarget) !== JSON.stringify(context.refinementTarget)
        || JSON.stringify(job.context?.refinementPair) !== JSON.stringify(context.refinementPair)))
        throw new Error("Refinement checkpoint cannot replace its original target, material or plan.");
      if (!job.refinementWork) job.refinementRequests = 0;
      if (requestStarted && job.refinementRequests !== undefined) job.refinementRequests++;
      job.refinementWork = structuredClone(work);
      return this.saveRetainedStageCheckpoint(job, context, "Refinement");
    }).immediate();
    if (stale) throw new StaleRevisionError();
  }

  recordRefinementRequest(id: string) {
    this.db.transaction(() => {
      const job = this.getJob(id);
      if (!job.context?.refinementOnly || job.status !== "running" || (job.leaseUntil ?? 0) <= Date.now()) throw new Error("Refinement worker is no longer live.");
      if (this.get(job.projectID).revision !== job.expectedRevision) throw new StaleRevisionError();
      job.refinementRequests = (job.refinementRequests ?? 0) + 1; this.saveJob(job);
    }).immediate();
  }

  pauseRefinement(id: string, reason: string): Job {
    return this.db.transaction(() => {
      const job = this.getJob(id);
      if (!job.refinementWork || job.status !== "running" || (job.leaseUntil ?? 0) <= Date.now()) throw new Error("Refinement worker is no longer live.");
      if (this.get(job.projectID).revision !== job.expectedRevision) throw new StaleRevisionError();
      job.status = "interrupted"; job.leaseUntil = null; job.diagnostic = reason; this.saveJob(job); return job;
    }).immediate();
  }

  checkpointSubmission(id: string, input: SubmissionWork, context: NonNullable<Job["context"]>) {
    const stale = this.db.transaction(() => {
      const job = this.getJob(id), work = submissionWorkSchema.parse(input);
      if (job.status !== "running" || (job.leaseUntil ?? 0) <= Date.now()) throw new Error("Saved-response worker is no longer live.");
      if (context.revision !== job.expectedRevision) throw new StaleRevisionError();
      if (context.submissionStage?.planKey !== work.planKey || JSON.stringify(context.submissionIDs) !== JSON.stringify([work.submissionID])) throw new Error("Saved-response checkpoint requires its original task and plan.");
      if (job.submissionWork && (job.submissionWork.planKey !== work.planKey || job.submissionWork.materialKey !== work.materialKey
        || job.submissionWork.submissionID !== work.submissionID || JSON.stringify(job.submissionWork.task) !== JSON.stringify(work.task)))
        throw new Error("Saved-response checkpoint cannot replace its original task, material or plan.");
      job.submissionWork = structuredClone(work);
      return this.saveRetainedStageCheckpoint(job, context, "Saved-response follow-up");
    }).immediate();
    if (stale) throw new StaleRevisionError();
  }

  checkpointAnswerGroup(id: string, input: AnswerGroupWork, context: NonNullable<Job["context"]>) {
    const stale = this.db.transaction(() => {
      const job = this.getJob(id), work = answerGroupWorkSchema.parse(input);
      if (job.status !== "running" || (job.leaseUntil ?? 0) <= Date.now()) throw new Error("Shared answer worker is no longer live.");
      if (context.revision !== job.expectedRevision) throw new StaleRevisionError();
      if (context.answerGroupStage?.planKey !== work.planKey || context.focusEpicID !== work.epicID
        || JSON.stringify(context.submissionIDs) !== JSON.stringify(work.submissionIDs)) throw new Error("Shared answers require their original group and plan.");
      if (job.answerGroupWork && (job.answerGroupWork.materialKey !== work.materialKey || job.answerGroupWork.planKey !== work.planKey))
        throw new Error("Shared answer checkpoint cannot replace its original material or plan.");
      this.assertAnswerGroupRulePermission(job, work);
      const previous = job.answerGroupWork ?? this.latestAnswerGroupWorkJob(job.projectID, work.submissionIDs[0]!, job.id)?.answerGroupWork;
      if (previous?.humanClarification && JSON.stringify(previous.humanClarification) !== JSON.stringify(work.humanClarification))
        throw new Error("Saved human clarification cannot be discarded or replaced by a worker.");
      if (previous?.humanClarificationFollowups && JSON.stringify(previous.humanClarificationFollowups) !== JSON.stringify(work.humanClarificationFollowups?.slice(0, previous.humanClarificationFollowups.length)))
        throw new Error("Saved follow-up decisions cannot be discarded or replaced by a worker.");
      if (previous?.repairClarifications && JSON.stringify(previous.repairClarifications) !== JSON.stringify(work.repairClarifications?.slice(0, previous.repairClarifications.length)))
        throw new Error("Saved repair-stage human decisions cannot be discarded or replaced by a worker.");
      if (previous?.lookupReviews && JSON.stringify(work.lookupReviews?.slice(0,previous.lookupReviews.length)) !== JSON.stringify(previous.lookupReviews))
        throw new Error("Saved lookup clarification boundaries cannot be discarded or replaced.");
      if(previous?.lookupInspections&&JSON.stringify(work.lookupInspections?.slice(0,previous.lookupInspections.length))!==JSON.stringify(previous.lookupInspections))
        throw new Error("Saved evidence inspection boundaries cannot be discarded or replaced.");
      if(previous?.inputCapacity&&JSON.stringify(previous.inputCapacity)!==JSON.stringify(work.inputCapacity))throw new Error("Joint input capacity cannot replace its retained adoption boundary.");
      if (previous?.unionPageCapacity && JSON.stringify(previous.unionPageCapacity) !== JSON.stringify(work.unionPageCapacity))
        throw new Error("Union page capacity cannot replace or discard its retained adoption boundary.");
      if(previous?.blockerReview&&JSON.stringify(previous.blockerReview)!==JSON.stringify(work.blockerReview))throw new Error("Blocker evidence review cannot replace its retained boundary.");
      if(previous?.blockerReviews&&JSON.stringify(previous.blockerReviews)!==JSON.stringify(work.blockerReviews?.slice(0,previous.blockerReviews.length)))throw new Error("Distinct blocker reviews cannot discard or replace their retained boundaries.");
      if (previous?.responseCapacity && JSON.stringify(previous.responseCapacity) !== JSON.stringify(work.responseCapacity)
        || previous?.responseRecovery && JSON.stringify(previous.responseRecovery) !== JSON.stringify(work.responseRecovery)
        || previous?.repairPolicy && JSON.stringify(previous.repairPolicy) !== JSON.stringify(work.repairPolicy))
        throw new Error("Shared response compatibility/recovery boundaries cannot be replaced.");
      if (previous?.automation) {
        if (!work.automation || work.automation.requests < previous.automation.requests
          || JSON.stringify(work.receipts.slice(0, previous.receipts.length)) !== JSON.stringify(previous.receipts)
          || work.automation.failures < previous.automation.failures && !work.receipts.slice(previous.receipts.length).some(r => !("answerGroupBlocked" in r.response)))
          throw new Error("Play cannot discard paid progress or renew its retained safety counters.");
      }
      job.answerGroupWork = structuredClone(work);
      // Validate exclusive binding even before the first response is accepted.
      readStoredJob(JSON.stringify({ ...job, context }));
      return this.saveRetainedStageCheckpoint(job, context, "Shared answer follow-up");
    }).immediate();
    if (stale) throw new StaleRevisionError();
  }
  pauseAnswerGroup(id: string, reason: string): Job {
    return this.db.transaction(() => {
      const job = this.getJob(id);
      if (!job.answerGroupWork || job.status !== "running" || (job.leaseUntil ?? 0) <= Date.now()) throw new Error("Shared answer worker is no longer live.");
      if (this.projectRevision(job.projectID) !== job.expectedRevision) throw new StaleRevisionError();
      job.status = "interrupted"; job.leaseUntil = null; job.diagnostic = reason; this.saveJob(job); return job;
    }).immediate();
  }

  private assertAnswerGroupRulePermission(job: Job, work: AnswerGroupWork) {
    for (const c of answerGroupClarifications(work)) {
      const parent = this.getJob(c.sourceJobID), saved = parent.answerGroupWork && answerGroupClarifications(parent.answerGroupWork).find(p => p.source.id === c.source.id);
      if (parent.projectID !== job.projectID || JSON.stringify(saved) !== JSON.stringify(c)
        || JSON.stringify(parent.answerGroupWork?.receipts.slice(0, c.fromReceipt)) !== JSON.stringify(work.receipts.slice(0, c.fromReceipt)))
        throw new Error("Human clarification requires its retained human-saved parent and exact paid prefix.");
    }
    if (work.responseRecovery) {
      const r = work.responseRecovery, source = this.getJob(r.sourceJobID), original = source.answerGroupWork;
      if (source.status !== "failed" || source.projectID !== job.projectID || source.expectedRevision !== job.expectedRevision || !original
        || original.planKey !== work.planKey || original.attempts !== r.attempt || original.automation?.requests !== r.requests
        || original.receipts.length !== r.fromReceipt
        || JSON.stringify(original.receipts) !== JSON.stringify(work.receipts.slice(0, r.fromReceipt))
        || !source.diagnostic?.startsWith("Shared answer response exceeds its bounded reserve") && original.responseRecovery?.sourceJobID !== source.id)
        throw new Error("Completed reply recovery requires its retained original failure and charged request.");
    }
    if (work.automation) {
      const a = work.automation;
      if (a.sourceJobID === job.id && a.fromReceipt === 0 && a.priorAttempts === 0) {
        const workflow = this.workflow(job.projectID);
        if (!workflow.playPolicy || !workflow.owner || (workflow.leaseUntil ?? 0) <= Date.now()) throw new Error("New Play work requires its owning specification workflow.");
      } else {
        const parent = this.getJob(a.sourceJobID), original = parent.answerGroupWork;
        const identity = (value: NonNullable<AnswerGroupWork["automation"]>) => ({ ...answerGroupWorkSchema.shape.automation.unwrap().parse(value), requests: 0, failures: 0 });
        const selfOrigin = a.fromReceipt === 0 && a.priorAttempts === 0 && original?.automation?.sourceJobID === parent.id;
        if (parent.projectID !== job.projectID || !original?.automation || !selfOrigin && original.receipts.length !== a.fromReceipt
          || JSON.stringify(identity(original.automation)) !== JSON.stringify(identity(a))
          || JSON.stringify(original.receipts) !== JSON.stringify(work.receipts.slice(0, selfOrigin ? original.receipts.length : a.fromReceipt)))
          throw new Error("Play requires its retained original checkpoint and paid prefix.");
      }
    }
    if (!work.ruleRepairPermission) return;
    const grant = work.ruleRepairPermission, parent = this.getJob(grant.sourceJobID);
    if (parent.projectID !== job.projectID || parent.status !== "failed" || parent.expectedRevision !== grant.atRevision
      || JSON.stringify(parent.answerGroupWork?.ruleRepairPermission) !== JSON.stringify(grant)
      || parent.answerGroupWork?.receipts.length !== grant.fromReceipt
      || JSON.stringify(work.receipts.slice(0, grant.fromReceipt)) !== JSON.stringify(parent.answerGroupWork.receipts))
      throw new Error("Rule-repair permission requires its retained human-authorized parent and exact paid prefix.");
  }

  /** Called only by explicit Play, never startup/polling. One atomic adoption per
   * intact saved cohort; a failed write cannot lose its original paid checkpoint. */
  prepareAnswerGroupPlay(projectID: string, revision: number, version: number) {
    return this.db.transaction(() => {
      this.assertNoExecution(projectID);
      if (this.discoveryActive(projectID) || this.workflowBusy(projectID)) throw new OperationConflictError("Wait for active work before Play.");
      const project = this.get(projectID), state = this.workflow(projectID);
      if (project.revision !== revision) throw new StaleRevisionError();
      if (state.settingsVersion !== version) throw new OperationConflictError("Processing changed. Refresh before Play.");
      const submissions = this.submissions(projectID), prepared: string[] = [];
      for (const id of new Set(submissions.filter(s => !s.archivedAt && !s.conflict && ["needs-attention", "saved"].includes(s.status) && s.jobID).map(s => s.jobID!))) {
        const job = this.getJob(id), w = job.answerGroupWork;
        if (!w || job.expectedRevision !== revision || !["failed", "interrupted", "cancelled"].includes(job.status)) continue;
        const items = w.submissionIDs.map(id => submissions.find(s => s.id === id));
        if (items.some(s => !s || s.archivedAt || s.conflict || !s.applied || s.jobID !== job.id
          || !["needs-attention", "saved"].includes(s.status) || this.latestAnswerGroupWorkJob(projectID, s.id)?.id !== job.id)) continue;
        const m = answerGroupMaterials(project, items as Submission[]);
        let next: AnswerGroupWork;
        try {
          next = adoptAnswerGroupPlay(m, w, job);
          adoptAnswerGroupResponseCapacity(next);
          prepareAnswerGroupResponseRecovery(next, job);
          if (!answerGroupCompletedRecoveryCandidate(job)) adoptAnswerGroupRepairPolicy(next);
          const retained=replayAnswerGroup(m,next);
          if (!retained.blocked && !answerGroupCompletedRecoveryCandidate(job)) adoptAnswerGroupUnionPageCapacity(next);
          if(!retained.blocked&&!answerGroupCompletedRecoveryCandidate(job))adoptAnswerGroupInputCapacity(m,next);
          if(retained.blocked)prepareAnswerGroupLookupInspection(m,next,retained.draft);
          if(replayAnswerGroup(m,next).blocked)prepareAnswerGroupBlockerReview(m,next,retained.draft);
          if (replayAnswerGroup(m, next).blocked || next.automation!.requests >= answerGroupPlayLimits.requests
            || next.automation!.failures >= answerGroupPlayLimits.failures && !answerGroupCompletedRecoveryCandidate(job)) continue;
        } catch { continue; } // Preserve genuine/unclassified blockers for review.
        job.answerGroupWork = next; this.saveJob(job);
        for (const item of items as Submission[]) { item.status = "saved"; this.saveSubmission(item); }
        prepared.push(job.id);
      }
      return prepared;
    }).immediate();
  }

  /** Save human evidence only. Inference still requires explicit Play. */
  clarifySharedAnswers(projectID: string, revision: number, jobID: string, text: string) {
    return this.db.transaction(() => {
      this.assertNoExecution(projectID);
      if (this.discoveryActive(projectID) || this.workflowBusy(projectID)) throw new OperationConflictError("Pause active work before clarifying saved answers.");
      const project = this.get(projectID), job = this.getJob(jobID);
      if (project.revision !== revision) throw new StaleRevisionError();
      if (job.projectID !== projectID || !job.answerGroupWork) throw new OperationConflictError("Saved shared-answer task not found.");
      const submissions = this.submissions(projectID), items = job.answerGroupWork.submissionIDs.map(id => submissions.find(s => s.id === id));
      if (items.some(s => !s || s.conflict || s.archivedAt || s.jobID !== jobID || s.status !== "needs-attention"
        || this.latestAnswerGroupWorkJob(projectID, s.id)?.id !== jobID)) throw new OperationConflictError("The saved answers changed. Refresh before clarifying them.");
      job.answerGroupWork = clarifyAnswerGroup(answerGroupMaterials(project, items as Submission[]), job, text, randomUUID());
      this.saveJob(job);
      for (const item of items as Submission[]) { item.status = "saved"; this.saveSubmission(item); }
      const state = this.workflow(projectID);
      if (state.current?.kind === "input") state.current.completed = false;
      state.paused = true;
      state.message = "Your clarification is saved. Press Play to review the original answers together with your decision. Nothing has been approved.";
      this.saveWorkflow(projectID, state);
      return job;
    }).immediate();
  }

  /** Explicit metadata-only preparation/grant. Verification grants no attempts.
   * Original attempts, blocked replies and job outcome remain intact. */
  recoverAnswerGroupSources(projectID: string, revision: number, version: number, jobID: string, kind: "sources" | "pages" | "verification" | "rule" = "sources", consent?: AnswerGroupRuleRepairConsent) {
    this.db.transaction(() => {
      this.assertNoExecution(projectID);
      if (this.discoveryActive(projectID) || this.workflowBusy(projectID)) throw new OperationConflictError("Pause active work before authorizing shared-answer recovery.");
      const project = this.get(projectID), state = this.workflow(projectID);
      if (project.revision !== revision) throw new StaleRevisionError();
      if (state.settingsVersion !== version) throw new OperationConflictError("Workflow settings changed. Refresh before authorizing recovery.");
      const job = this.getJob(jobID), w = job.answerGroupWork, submissions = this.submissions(projectID);
      if (job.projectID !== projectID || !w) throw new OperationConflictError("Recovery requires a group owned by this project.");
      const items = w.submissionIDs.map(id => submissions.find(s => s.id === id));
      if (items.some(s => !s || s.status !== "needs-attention" || s.conflict || s.archivedAt || s.jobID !== jobID
        || this.latestAnswerGroupWorkJob(projectID, s.id)?.id !== jobID)) throw new OperationConflictError("The saved group changed. No additional requests were granted.");
      const material = answerGroupMaterials(project, items as Submission[]);
      if ((kind === "rule") !== !!consent) throw new OperationConflictError("Rule repair requires an exact separate consent preview.");
      job.answerGroupWork = kind === "rule" ? authorizeAnswerGroupRuleRepair(material, w, job, consent!, randomUUID())
        : kind === "verification" ? authorizeAnswerGroupVerification(material, w, job)
        : kind === "pages" ? authorizeAnswerGroupPageRecovery(material, w, job, randomUUID()) : authorizeAnswerGroupRecovery(material, w, job, randomUUID());
      this.saveJob(job);
      for (const item of items as Submission[]) { item.status = "saved"; this.saveSubmission(item); }
      state.paused = true; state.phase = "paused"; state.stopReason = "human-pause";
      if (state.current?.kind === "input") state.current.completed = false;
      state.settingsVersion++;
      state.message = kind === "rule"
        ? "Permission to repair only the named affected rule is saved. Original decisions, blocker, paid replies and spent attempts remain unchanged. No AI work or extra attempts were granted. Continue explicitly; every original verification batch must pass after repair."
        : kind === "verification"
        ? "Evidence-complete verification is prepared. Original reading steps, the frozen draft, blocker and spent attempts are retained. No additional attempts were granted. Continue explicitly to re-evaluate the saved blocker with full original rules and supporting bodies."
        : kind === "pages"
        ? "Requested evidence now appears first instead of repeating the old page. One page-loop recovery allowance of up to four additional requests is saved; the original four requests remain recorded. Continue specification explicitly to use it. Every page and evidence check remains mandatory."
        : "Original supporting sources are available. One recovery allowance of up to four additional repair requests is saved; the original four requests and blocker remain recorded. Continue specification explicitly to use it. Every evidence batch must verify the corrected draft.";
      this.saveWorkflow(projectID, state);
    }).immediate();
  }

  /** Called inside the owning checkpoint transaction after live-worker and exact
   * task validation. Commit original computation before reporting staleness: a
   * throw inside the transaction would discard the completed accepted response. */
  private saveRetainedStageCheckpoint(job: Job, context: NonNullable<Job["context"]>, label: string) {
    const changed = this.projectRevision(job.projectID) !== job.expectedRevision;
    job.context = context;
    if (changed) {
      job.status = "stale"; job.leaseUntil = null;
      job.diagnostic = `${label}: project changed while work was running. Validated stages and spent attempts are retained under their original inputs; no questions, proposals or specification changes were published. Changed evidence still requires review.`;
    } else job.leaseUntil = Math.max(job.leaseUntil!, Date.now() + 360000);
    this.saveJob(job); return changed;
  }

  private submissionTransportFailure(job: Job): string | undefined {
    const w = job.submissionWork;
    if (!w || !submissionTransportRecoveryCandidate(w) || !job.model.connectionID || !["failed", "interrupted", "cancelled"].includes(job.status)) return;
    const row = this.db.prepare(`SELECT id FROM jobs WHERE project_id = ?
      AND json_extract(payload, '$.submissionWork.submissionID') = ?
      AND json_extract(payload, '$.submissionWork.task') = ?
      AND json_array_length(payload, '$.submissionWork.allowanceExtensions') = 1
      AND json_extract(payload, '$.submissionWork.allowanceExtensions[0].jobID') = ?
      AND json_extract(payload, '$.submissionWork.allowanceExtensions[0].atRevision') = ?
      AND json_extract(payload, '$.submissionWork.allowanceExtensions[0].step') = 0
      AND json_extract(payload, '$.submissionWork.attempts') = 8 AND json_array_length(payload, '$.submissionWork.receipts') = 0
      AND json_extract(payload, '$.model.connectionID') = ? AND json_extract(payload, '$.model.modelID') = ?
      AND json_extract(payload, '$.status') = 'failed'
      AND json_extract(payload, '$.diagnostic') = ? ORDER BY rowid DESC LIMIT 1`).get(job.projectID, w.submissionID, JSON.stringify(w.task), w.allowanceExtensions![0]!.jobID, w.allowanceExtensions![0]!.atRevision,
        job.model.connectionID, job.model.modelID, "ChatGPT response request did not return an event stream; no result was accepted.") as { id: string } | undefined;
    return row?.id;
  }
  submissionConflictView(project: Project, job: Job) {
    if (!job.submissionWork || job.status !== "failed") return;
    const item = this.submissions(project.id).find(s => s.id === job.submissionWork!.submissionID);
    if (!item) return;
    const view = savedResponseConflict(project, item, job);
    if (!view) return;
    // Keep an already-published clarification on its original answer path. Do
    // not offer two competing places to decide or discard a queued answer.
    if (this.submissionRecoveryJobs(project.id, item.id).some(j => {
      const task = j.context?.readinessQuestions;
      return j.status === "completed" && task?.format === 3 && task.blockedJobID === job.id
        && j.result?.questions.some(q => project.questions.some(current => current.status !== "retired" && current.text === q.text
          && canonicalJSON(current.evidenceIDs) === canonicalJSON(q.evidenceIDs)));
    })) return;
    try {
      const w = job.submissionWork, original = this.get(project.id, job.expectedRevision);
      // A dated blocker can be resolved after unrelated edits, never by treating
      // its old verification as current. The cited rules/input must be unchanged;
      // the new decision will trigger fresh verification of ALL current evidence.
      const currentRequirements = new Map(project.requirements.map(r => [r.id, r]));
      const originalRequirements = new Map(original.requirements.map(r => [r.id, r]));
      const unchanged = (id: string) => canonicalJSON(currentRequirements.get(id)) === canonicalJSON(originalRequirements.get(id));
      for (const r of view.requirements) if (!unchanged(r.id)) return;
      const related = view.relatedRequirements?.filter(r => unchanged(r.id));
      for (const s of [...view.sources, { id: view.input.sourceID }]) {
        const current = project.sources.find(x => x.id === s.id), before = original.sources.find(x => x.id === s.id);
        if (canonicalJSON(current) !== canonicalJSON(before)) return;
        if (current?.questionID && canonicalJSON(project.questions.find(q => q.id === current.questionID)) !== canonicalJSON(original.questions.find(q => q.id === current.questionID))) return;
      }
      if (!replaySubmissionStages(submissionMaterials(original, item, w.task, undefined, w.supportPolicy), w).blocked) return;
      const unavailable = (view.relatedRequirements?.length ?? 0) - (related?.length ?? 0);
      return unavailable ? { ...view, relatedRequirements: related, unavailableRelatedRequirements: unavailable,
        key: resolutionKey([view.key, related?.map(r => r.id), unavailable]) } : view;
    } catch { return; } // Stale/incomplete evidence cannot authorize a human-resolution write.
  }

  resolveSavedResponse(projectID: string, revision: number, requestID: string, jobID: string, conflictKey: string, choice: SavedResponseChoice, requirementIDs?: string[]) {
    return this.db.transaction(() => {
      const items = this.submissions(projectID), priorItem = items.find(s => s.resolutions?.some(r => r.id === requestID));
      const prior = priorItem?.resolutions?.find(r => r.id === requestID);
      if (prior) {
        if (prior.blockedJobID !== jobID || prior.conflictKey !== conflictKey || canonicalJSON(prior.choice) !== canonicalJSON(choice))
          throw new OperationConflictError("This decision request was already used for different input. Refresh before saving.");
        if (requirementIDs && canonicalJSON(prior.requirementIDs) !== canonicalJSON(requirementIDs))
          throw new OperationConflictError("This decision request was already used for different requirements. Refresh before saving.");
        return { saved: true as const, reused: true, submissionID: priorItem!.id, resolution: prior };
      }
      this.assertNoExecution(projectID);
      if (this.discoveryActive(projectID) || this.workflowBusy(projectID)) throw new OperationConflictError("Pause active work before resolving the saved response.");
      const project = this.get(projectID);
      if (project.revision !== revision) throw new StaleRevisionError();
      const job = this.getJob(jobID), view = this.submissionConflictView(project, job);
      const item = items.find(s => s.id === view?.submissionID);
      if (!view || !item || view.key !== conflictKey || this.latestSubmissionWorkJob(projectID, item.id, "unused")?.id !== jobID)
        throw new OperationConflictError("The saved conflict changed. Refresh its original evidence before deciding.");
      const decision = savedResponseDecision(view, choice, requirementIDs), priorResolution = currentSavedResponseResolution(project, item);
      const previous = priorResolution && canonicalJSON([...priorResolution.requirementIDs].sort()) === canonicalJSON([...decision.requirementIDs].sort()) ? priorResolution : undefined;
      const sourceID = randomUUID();
      const resolution = savedResponseResolutionSchema.parse({ format: 1, policy: "saved-response-decision-v1", id: requestID,
        blockedJobID: job.id, blockedWorkKey: resolutionKey(job.submissionWork), conflictKey, sourceID, atRevision: revision + 1,
        ...decision, ...(previous ? { supersedesResolutionID: previous.id } : {}) });
      if ((item.resolutions?.length ?? 0) >= 64) throw new OperationConflictError("This saved response has reached its decision-history limit. Original decisions were retained.");
      this.mutate(projectID, revision, "Human resolved a saved-response conflict", p => {
        p.sources.push({ id: sourceID, kind: "note", text: decision.text,
          epicID: p.requirements.find(r => r.id === decision.requirementIDs[0])!.epicID,
          savedResponseResolution: { format: 1, policy: "saved-response-decision-v1", id: resolution.id, submissionID: item.id,
            blockedJobID: job.id, requirementIDs: decision.requirementIDs, supersededRecordIDs: decision.supersededRecordIDs },
          ...(decision.requirementIDs.length === 1 ? { requirementID: decision.requirementIDs[0]! } : {}),
          ...(previous ? { supersedes: previous.sourceID } : {}) });
        p.roundChanges = ["Saved an explicit human rule for a blocked response. Conflicting outcomes are superseded only within this review; original records and paid work remain in history. Requirement changes still need verification."];
      });
      (item.resolutions ??= []).push(resolution); item.status = "saved";
      delete item.contextBlock;
      item.diagnostic = "Your conflict decision is saved. Continue review to check the original answer against it.";
      this.saveSubmission(item);
      return { saved: true as const, reused: false, submissionID: item.id, resolution };
    }).immediate();
  }

  assertSubmissionResolution(project: Project, item: Submission, work: SubmissionWork) {
    if (!work.humanResolution) return;
    const marker = work.humanResolution, resolution = currentSavedResponseResolution(project, item);
    const source = this.getJob(marker.sourceJobID), original = source.submissionWork;
    if (!resolution || resolution.id !== marker.resolutionID || resolution.sourceID !== marker.sourceID
      || resolution.blockedJobID !== source.id || source.projectID !== project.id || !original
      || resolution.blockedWorkKey !== resolutionKey(original)
      || canonicalJSON(work.task) !== canonicalJSON({ ...original.task, recordIDs: [...new Set([...original.task.recordIDs, marker.sourceID,
        ...(marker.taskPolicy ? resolution.requirementIDs : [])])] }))
      throw new Error("Saved-response resolution does not match its original blocked task and human decision.");
  }
  private submissionSupportRecovery(job: Job, project: Project) {
    const w = job.submissionWork;
    if (!w || w.supportPolicy || w.supportRecovery || w.receipts.length || w.attempts < 4 || w.attempts > 12
      || job.expectedRevision !== project.revision || !["failed", "interrupted", "cancelled"].includes(job.status)) return;
    const item = this.submissions(project.id).find(s => s.id === w.submissionID);
    if (!item || item.conflict || item.archivedAt) return;
    try {
      const m = submissionMaterials(project, item, w.task);
      if (!submissionSupportRecoveryCandidate(m, w) || replaySubmissionStages(m, w).blocked) return;
      planSubmissionStages(submissionMaterials(project, item, w.task, undefined, "target-originals-v1"), { proposalFirst: true });
      return { format: 1 as const, policy: "target-originals-v1" as const, sourceJobID: job.id,
        originalMaterialKey: w.materialKey, originalPlanKey: w.planKey, priorAttempts: w.attempts, additionalRequests: 4 as const, atRevision: project.revision };
    } catch { return; } // Unknown/missing/oversized evidence is not recovery authority.
  }
  submissionAllowanceForJob(job: Job, project?: Project): NonNullable<Job["submissionAllowance"]> {
    if (!job.submissionWork) throw new Error("Saved-response work is missing.");
    const w = job.submissionWork;
    const current = project ?? (job.status === "failed" && w.humanResolution && !w.draftRepair ? this.get(job.projectID) : undefined);
    if (current && job.status === "failed" && job.expectedRevision === current.revision && w.humanResolution && !w.draftRepair
      && w.attempts > 0 && w.attempts <= 8 && w.receipts.length + 1 + w.batches.length <= 512) {
      const item = this.submissions(current.id).find(s => s.id === w.submissionID);
      const decision = item && currentSavedResponseResolution(current, item);
      const conflict = item && savedResponseConflict(current, item, job);
      if (item && decision?.id === w.humanResolution.resolutionID && conflict
        && !savedResponseNeedsScopeDecision(current, item, job, conflict))
        return { ...submissionAllowance(w), canExtend: true, recovery: "saved-decision-correction-v1" };
    }
    if (!w.supportPolicy && !w.supportRecovery && !w.receipts.length && w.attempts >= 4 && w.attempts <= 12
      && this.submissionSupportRecovery(job, project ?? this.get(job.projectID)))
      return { ...submissionAllowance(w), canExtend: true, recovery: "target-originals-v1" };
    return submissionAllowance(job.submissionWork, !!this.submissionTransportFailure(job));
  }

  /** Explicit extra allowance, never a reset or an automatic retry. Metadata-only
   * transaction binds consent to the latest exhausted task and current evidence. */
  extendSubmissionAllowance(projectID: string, revision: number, submissionID: string, jobID: string, correctionPolicy?: "saved-decision-correction-v1") {
    this.db.transaction(() => {
      this.assertNoExecution(projectID);
      if (this.discoveryActive(projectID)) throw new OperationConflictError("Wait for the current task before extending its allowance.");
      if (correctionPolicy && this.workflowBusy(projectID)) throw new OperationConflictError("Pause active work before authorizing draft correction.");
      const project = this.get(projectID);
      if (project.revision !== revision) throw new StaleRevisionError();
      const submissions = this.submissions(projectID), item = submissions.find((s) => s.id === submissionID), job = this.getJob(jobID);
      const latest = [...this.jobs(projectID)].reverse().find((j) => j.submissionWork?.submissionID === submissionID);
      if (!item || item.conflict || item.archivedAt || resolvedReviewAttempts(project, submissions).has(item.id) || item.status !== "needs-attention" || item.jobID !== jobID
        || job.projectID !== projectID || job.id !== latest?.id || job.expectedRevision !== revision
        || !["failed", "interrupted", "cancelled"].includes(job.status) || !job.submissionWork || !this.submissionAllowanceForJob(job).canExtend)
        throw new OperationConflictError("This saved step cannot receive another allowance. Refresh its current state; no requests were granted.");
      const work = job.submissionWork, material = submissionMaterials(project, item, work.task, undefined, work.supportPolicy);
      if (this.submissionAllowanceForJob(job, project).recovery === "saved-decision-correction-v1") {
        if (correctionPolicy !== "saved-decision-correction-v1")
          throw new OperationConflictError("Correcting a rejected draft requires explicit consent to one correction and all original evidence checks. No requests were granted.");
        const repair = submissionDecisionCorrection(material, work, job);
        if (!repair) throw new OperationConflictError("The exact saved decisions cannot support this correction. No requests were granted; original work is unchanged.");
        work.draftRepair = repair;
        // A separate, explicitly granted corrective phase. The original charged
        // attempts remain in repair.priorAttempts and the immutable receipt prefix.
        work.attempts = 0;
        submissionWorkSchema.parse(work); this.saveJob(job);
        return;
      }
      if (correctionPolicy) throw new OperationConflictError("This saved draft is not eligible for the requested correction. No requests were granted.");
      if (replaySubmissionStages(material, work).blocked) throw new OperationConflictError("Resolve the saved evidence conflict before requesting more allowance.");
      const supportRecovery = this.submissionSupportRecovery(job, project), failedJobID = this.submissionTransportFailure(job);
      if (supportRecovery) work.supportRecovery = supportRecovery;
      else if (failedJobID) work.transportRecovery = { format: 1, policy: "headerless-sse-v1", step: 0, priorAttempts: 8, additionalRequests: 4, atRevision: revision, jobID, failedJobID };
      else (work.allowanceExtensions ??= []).push({ step: submissionAllowance(work).step, additionalRequests: 4, atRevision: revision, jobID });
      submissionWorkSchema.parse(work); this.saveJob(job);
    }).immediate();
  }

  pauseSubmission(id: string, reason: string): Job {
    return this.db.transaction(() => {
      const job = this.getJob(id);
      if (!job.submissionWork || job.status !== "running" || (job.leaseUntil ?? 0) <= Date.now()) throw new Error("Saved-response worker is no longer live.");
      if (this.get(job.projectID).revision !== job.expectedRevision) throw new StaleRevisionError();
      job.status = "interrupted"; job.leaseUntil = null; job.diagnostic = reason; this.saveJob(job); return job;
    }).immediate();
  }

  pauseReadiness(id: string, reason: string): Job {
    return this.db.transaction(() => {
      const job = this.getJob(id);
      if (job.status !== "running" || (job.leaseUntil ?? 0) <= Date.now()) throw new Error("Clarification worker is no longer live.");
      if (this.get(job.projectID).revision !== job.expectedRevision) throw new StaleRevisionError();
      job.status = "interrupted"; job.leaseUntil = null; job.diagnostic = reason; this.saveJob(job); return job;
    }).immediate();
  }

  attachScan(id: string, scan: NonNullable<Job["scan"]>) {
    const job = this.getJob(id);
    if (job.status !== "running") throw new Error("Scan is no longer running.");
    job.scan = scan; this.saveJob(job);
  }

  assertResumableScan(projectID: string, revision: number, previousID: string) {
    const previous = this.getJob(previousID);
    const latest = this.jobs(projectID).filter((job) => job.kind === "scan").at(-1);
    const project = this.get(projectID);
    const binding = this.workspace(projectID);
    if (previous.projectID !== projectID || latest?.id !== previousID || !["failed", "cancelled", "interrupted"].includes(previous.status) || !previous.scan || previous.scanWork?.version !== 1) throw new Error("This scan cannot be resumed. Start a new scan.");
    if (project.revision !== revision || previous.expectedRevision !== revision || JSON.stringify(project.model) !== JSON.stringify(previous.model)
      || !binding || binding.bindingID !== previous.scanWork.bindingID || workspaceScanKey(binding.path) !== previous.scan.workspaceKey) throw new Error("Project, model or folder connection changed. Start a new scan; saved batches were not applied.");
    return previous;
  }

  resumeScan(projectID: string, revision: number, previousID: string): { project: Project; job: Job } {
    return this.db.transaction(() => {
      const previous = this.assertResumableScan(projectID, revision, previousID);
      const next = this.beginJob(projectID, revision, undefined, true);
      next.job.scan = previous.scan;
      next.job.scanWork = { ...previous.scanWork!, resumedFrom: previousID };
      this.saveJob(next.job);
      return next;
    }).immediate();
  }

  /** Atomic checkpoint and optional live-worker renewal, guarded like publication. */
  checkpointScan(id: string, work: ScanWork, options: { leaseUntil?: number } = {}): boolean {
    return this.db.transaction(() => {
      const job = this.getJob(id);
      if (job.status !== "running" || !job.scan) throw new Error("Scan is no longer running.");
      const binding = this.workspace(job.projectID);
      if ((job.leaseUntil ?? 0) <= Date.now()) {
        job.status = "interrupted"; job.diagnostic = "Scan lease expired. Resume explicitly.";
      } else {
        const completed = work.batches.flatMap((batch) => batch.output ? [batch.output] : []);
        const saved = job.scanWork?.batches.flatMap((batch) => batch.output ? [batch.output] : []) ?? [];
        // Validate historical observations against the inputs that produced them,
        // never against a newer decision. Keep them even when publication is stale.
        if (JSON.stringify(completed) !== JSON.stringify(saved)) applyScanResults(this.get(job.projectID, job.expectedRevision), job.scan, completed);
        job.scanWork = work;
        if (this.projectRevision(job.projectID) !== job.expectedRevision || !binding || binding.bindingID !== work.bindingID || workspaceScanKey(binding.path) !== job.scan.workspaceKey) {
          job.status = "stale"; job.diagnostic = "Project or connected folder changed. Validated batches and spent attempts remain saved against the original inputs; no scan proposals were applied. Start a new scan; reconciling changed inputs is not yet supported.";
          job.leaseUntil = null; this.saveJob(job); return false;
        }
        if (options.leaseUntil !== undefined) {
          if (!Number.isSafeInteger(options.leaseUntil) || options.leaseUntil <= Date.now()) throw new Error("Scan lease renewal must have a future deadline.");
          job.leaseUntil = Math.max(job.leaseUntil!, options.leaseUntil);
        }
        this.saveJob(job); return true;
      }
      job.leaseUntil = null; this.saveJob(job); return false;
    }).immediate();
  }

  finishScan(id: string, outputs: unknown[]): Job {
    const results = outputs.map((output) => scanAnalysisSchema.parse(output));
    return this.db.transaction(() => {
      const job = this.getJob(id);
      if (!job.scan || job.status !== "running") throw new Error("Scan is no longer running.");
      const binding = this.workspace(job.projectID);
      if ((job.leaseUntil ?? 0) <= Date.now()) { job.status = "interrupted"; job.diagnostic = "Scan lease expired. Retry explicitly."; }
      else if (this.get(job.projectID).revision !== job.expectedRevision || !binding || workspaceScanKey(binding.path) !== job.scan.workspaceKey || (job.scanWork && binding.bindingID !== job.scanWork.bindingID)) {
        job.status = "stale"; job.diagnostic = "Project or connected folder changed. Scan was not applied.";
      } else {
        if (job.scanWork && (job.scanWork.batches.some((batch) => !batch.output) || JSON.stringify(outputs) !== JSON.stringify(job.scanWork.batches.map((batch) => batch.output)))) throw new Error("Scan has unfinished batches or mismatched checkpoint results.");
        this.mutate(job.projectID, job.expectedRevision, `Workspace scan ${job.scan.snapshot.id}`, (project) => {
          const scan = job.scan!;
          const history = this.jobs(job.projectID).filter((j) => j.status === "completed" && j.scan?.workspaceKey === scan.workspaceKey).flatMap((j) => j.scan!.snapshot.files);
          const oldSources = new Set(history.filter((old) => !scan.snapshot.files.some((current) => current.path === old.path && current.hash === old.hash)).map((file) => file.sourceID));
          scan.snapshot.affectedRequirementIDs = project.requirements.filter((r) => r.sourceIDs.some((s) => oldSources.has(s))).map((r) => r.id);
          applyScanResults(project, scan, results);
          project.scans.push(scan.snapshot);
          project.roundChanges.push(`Scanned ${scan.snapshot.files.length} files; ${scan.snapshot.omitted.length} excluded/omitted paths. Review inferred requirements before exploring gaps.`, `${scan.snapshot.affectedRequirementIDs.length} existing requirements have changed or unavailable file evidence; their decisions were retained.`);
        });
        job.status = "completed";
      }
      job.leaseUntil = null; this.saveJob(job); return job;
    }).immediate();
  }

  reviewRefinement(id: string, revision: number, proposalID: string, accept: boolean) {
    return this.mutate(id, revision, "Human reviewed requirement cleanup", (project) => {
      const proposal = project.refinements.find((p) => p.id === proposalID);
      const targets = [proposal?.requirementID, proposal?.resolution?.relatedRequirementID];
      const availability = decisionAvailability(project, targets.filter((id): id is string => !!id), this.submissions(id), this.jobs(id));
      if (availability.jobIDs.length || accept && availability.state !== "ready") throw new OperationConflictError(availability.reason);
      reviewRefinement(project, proposalID, accept, randomUUID);
    });
  }

  removeDuplicate(id: string, revision: number, removeID: string, keepID: string, note: string) {
    return this.mutate(id, revision, "Human removed duplicate requirement", (project) => {
      const ids = [removeID, keepID];
      if (removeID === keepID || ids.some((id) => !project.requirements.some((r) => r.id === id))) throw new Error("Choose two distinct active, non-rejected requirements.");
      const availability = decisionAvailability(project, ids, this.submissions(id), this.jobs(id));
      if (availability.state !== "ready") throw new OperationConflictError(availability.reason);
      removeRequirementAsDuplicate(project, removeID, keepID, note, randomUUID);
    });
  }

  resolveRequirementPair(id: string, revision: number, input: RequirementResolution) {
    return this.mutate(id, revision, "Human resolved two requirements", project => {
      const availability = decisionAvailability(project, [input.requirementID, input.otherRequirementID], this.submissions(id), this.jobs(id));
      if (availability.state !== "ready") throw new OperationConflictError(availability.reason);
      resolveRequirementPair(project, input, randomUUID);
    });
  }

  reviewExplorationRepair(id: string, revision: number, raw: ExplorationRepair) {
    const input = explorationRepairSchema.parse(raw);
    return this.mutate(id, revision, "Human approved an exploration specification repair", project => {
      if (this.discoveryActive(id)) throw new OperationConflictError(discoveryBlockReason);
      // Completed paid jobs/submissions are not decision blockers. Do not decode
      // their growing response archives merely to approve a small human repair.
      const pending = (this.db.prepare(`SELECT payload FROM submissions WHERE project_id = ?
        AND json_extract(payload, '$.status') IN ('queued', 'saved', 'processing', 'needs-attention') ORDER BY rowid`)
        .all(id) as Array<{ payload: string }>).map(row => readStoredSubmission(row.payload));
      const availability = decisionAvailability(project, [...new Set([...input.finding.affectedRequirementIDs,
        ...input.changes.map(c => c.requirementID)])], pending, []);
      if (availability.state !== "ready") throw new OperationConflictError(availability.reason);
      applyExplorationRepair(project, input, randomUUID);
    });
  }

  /** Report-owned deterministic IDs make an acknowledgement loss idempotent.
   * No model findings become requirements, evidence sources or assessment credit. */
  publishDesignQuestions(id: string, revision: number, reportID: string, raw: unknown) {
    return this.db.transaction(() => {
      const report = designReportSchema.parse(raw);
      if (report.projectID !== id || report.revision !== revision) throw new Error("Design publication identity differs from its original snapshot.");
      const project = this.get(id), ids = designQuestionIDs(reportID, report);
      const existing = new Set(project.questions.map(q => q.id));
      if (ids.length && ids.every(id => existing.has(id))) return { revision: project.revision, questionIDs: ids, alreadyPublished: true };
      if (ids.some(id => existing.has(id))) throw new Error("Design publication has incomplete existing identities; nothing was overwritten.");
      if (project.revision !== revision) throw new StaleRevisionError();
      const questions = designQuestions(project, reportID, report);
      if (!questions.length) return { revision: project.revision, questionIDs: [], alreadyPublished: false };
      const saved = this.mutate(id, revision, `AI Design questions from exploration report ${reportID}`, current => {
        if (this.discoveryActive(id)) throw new OperationConflictError(discoveryBlockReason);
        current.questions.push(...questions);
        current.roundChanges = [`Added ${questions.length} AI-proposed Design questions from ${reportID}; specification and original decisions unchanged.`];
      });
      return { revision: saved.revision, questionIDs: ids, alreadyPublished: false };
    })();
  }

  /** Independently revalidate all frozen reports, then publish once. Existing
   * per-report IDs preserve recovery even after answers or a lost acknowledgement. */
  publishDesignCollection(id: string, revision: number, entries: Array<{ reportID: string; report: unknown }>,
    target: number, focusEpicID?: string) {
    if (!Number.isInteger(target) || target < 1 || target > 50 || entries.length > 50) throw new Error("Invalid Design collection bounds.");
    return this.db.transaction(() => {
      const reports = entries.map(entry => ({ ...entry, report: designReportSchema.parse(entry.report) }));
      if (new Set(reports.map(r => r.reportID)).size !== reports.length || reports.some(r => r.report.projectID !== id
        || r.report.revision !== revision || r.report.design.format !== 3 || r.report.design.focusEpicID !== focusEpicID))
        throw new Error("Design collection contains incompatible original reports.");
      const ids = reports.flatMap(r => designQuestionIDs(r.reportID, r.report));
      if (ids.length > 50 || new Set(ids).size !== ids.length) throw new Error("Design collection exceeds its unique question bound.");
      const project = this.get(id), existing = new Set(project.questions.map(q => q.id));
      if (ids.length && ids.every(id => existing.has(id))) return { revision: project.revision, questionIDs: ids, alreadyPublished: true };
      if (ids.some(id => existing.has(id))) throw new Error("Design collection has incomplete existing identities; no cards were overwritten.");
      if (project.revision !== revision) throw new StaleRevisionError();
      if (!ids.length) return { revision: project.revision, questionIDs: [], alreadyPublished: false };
      const workspace = explorationWorkspace(project, "feature-status-catalog-v3");
      const questions = reports.flatMap(r => designQuestions(project, r.reportID, r.report, workspace));
      const wording = new Set(project.questions.map(q => wordingKey(q.text)));
      for (const question of questions) {
        const key = wordingKey(question.text);
        if (wording.has(key)) throw new Error("Design collection repeated an existing or drafted question.");
        wording.add(key);
      }
      const pending = project.questions.filter(q => q.status === "pending" && (!focusEpicID || q.epicID === focusEpicID)).length;
      if (pending + questions.length > target) throw new Error("Design collection exceeds its selected pending-question target.");
      if (!questions.length) return { revision: project.revision, questionIDs: [], alreadyPublished: false };
      const saved = this.mutate(id, revision, `AI Design question collection from ${reports.map(r => r.reportID).join(", ")}`, current => {
        if (this.discoveryActive(id)) throw new OperationConflictError(discoveryBlockReason);
        current.questions.push(...questions);
        current.roundChanges = [`Added ${questions.length} AI-proposed Design questions from ${reports.length} saved reviews; original decisions unchanged.`];
      });
      return { revision: saved.revision, questionIDs: ids, alreadyPublished: false };
    })();
  }

  /** Find the exact snapshots where this batch's immutable sources were first
   * applied. This also supports older saved submissions without inventing dates
   * or attributing another queued response's changes to this worker. */
  private completionInputs(job: Job, submissions: Submission[]): AppliedInputChange[] {
    return submissions.filter((s) => s.applied && s.appliedSourceID && job.context?.submissionIDs?.includes(s.id)).flatMap((s) => {
      const row = s.appliedRevision !== undefined ? { revision: s.appliedRevision } : this.db.prepare(`SELECT revision FROM revision_documents WHERE project_id = ? AND revision <= ?
        AND EXISTS (SELECT 1 FROM json_each(revision_documents.payload, '$.sources') WHERE json_extract(value, '$.id') = ?)
        ORDER BY revision LIMIT 1`).get(job.projectID, job.expectedRevision, s.appliedSourceID!) as { revision: number } | undefined;
      if (!row || row.revision <= 1) return [];
      if (row.revision > job.expectedRevision) throw new Error("Input application receipt is newer than this worker snapshot; no reconciliation was applied.");
      const before = this.get(job.projectID, row.revision - 1), after = this.get(job.projectID, row.revision);
      if (before.sources.some((source) => source.id === s.appliedSourceID) || !after.sources.some((source) => source.id === s.appliedSourceID)) throw new Error("Input application receipt does not match its immutable source history; no reconciliation was applied.");
      return [{ submissionID: s.id, before, after }];
    });
  }

  finishJob(id: string, raw: unknown, timings?: Partial<Record<"sharedReplay" | "completionInputs" | "reviewHistory" | "reconciliation", number>>): Job {
    const timed = <T>(phase: keyof NonNullable<typeof timings>, run: () => T): T => {
      const start = performance.now();
      try { return run(); } finally { if (timings) timings[phase] = (timings[phase] ?? 0) + performance.now() - start; }
    };
    return this.db.transaction(() => {
      const job = this.getJob(id);
      let { result, omittedConcepts } = job.definitionWork
        ? { result: stagedDefinitionAnalysisSchema.parse(raw), omittedConcepts: 0 }
        : parseDiscoveryAnalysis(raw);
      if (job.helpRequest || job.kind || job.context?.definitionJointReview) throw new Error("Specialized review, question help and scan jobs cannot apply ordinary discovery proposals.");
      if (job.status !== "running") throw new Error("Job is no longer running; result was not applied.");
      if ((job.leaseUntil ?? 0) <= Date.now()) {
        job.status = "interrupted";
        job.diagnostic = "Worker lease expired; result was not applied.";
      } else if (this.get(job.projectID).revision !== job.expectedRevision) {
        job.status = "stale";
        job.diagnostic = "Project changed while analysis was running; result was not applied.";
      } else {
        let definitionInput: Project | undefined;
        let definitionCoverageAvailable = true;
        const definitionContexts: DefinitionPublicationContext[] = [];
        const published = this.mutate(job.projectID, job.expectedRevision, `AI proposals from job ${id}`, (project) => {
          if (job.context?.definitionAssessment) {
            definitionInput = structuredClone(project);
            if (job.definitionWork?.baseline) this.assertDefinitionBaseline(project, job.definitionWork);
            const verified = job.definitionWork ? completedDefinitionAssessment(project, job.definitionWork, (context, receipt, phase) => {
              const fact = definitionPublicationContext(context, receipt.response, receipt.jobID, phase);
              if (fact) definitionContexts.push(fact); else definitionCoverageAvailable = false;
            }) : undefined;
            if (verified && JSON.stringify(verified) !== JSON.stringify(result)) throw new Error("Definition publication does not match its verified staged result.");
            const assessment = verified ? verified.assessments![0]! : validateDefinitionAssessment(project, job.context, result);
            if (!verified) {
              const fact = definitionPublicationContext(definitionContext(project, assessment.epicID), result, job.id, "single");
              if (fact) definitionContexts.push(fact); else definitionCoverageAvailable = false;
            }
            const checks = assessment.checks;
            const originalScope = definitionInputs(project, assessment.epicID).included;
            const additionalEvidenceIDs = job.definitionWork?.provenancePolicy ? [...new Set([
              ...job.definitionWork.provenancePolicy.restoredPairs.flatMap((p) => [p.questionID, p.answerID]),
              ...[...job.definitionWork.evidenceRequests ?? [], ...job.definitionWork.evidenceFollowups ?? []]
                .flatMap((r) => r.resolvedRecordIDs ?? r.response.definitionEvidence.recordIDs),
            ])].filter((id) => !originalScope.has(id)) : [];
            project.assessments = project.assessments.filter((a) => a.epicID !== assessment.epicID);
            project.assessments.push({ ...assessment, atRevision: project.revision + 1,
              answerVersions: Object.fromEntries(checks.flatMap((c) => c.evidenceIDs).flatMap((id) => {
                const q = project.questions.find((q) => q.id === id); return q ? [[id, q.sourceID ?? null]] : [];
              })), inputBasis: { format: 1, key: definitionInputKey(project, assessment.epicID, [...checks.flatMap((c) => c.evidenceIDs), ...additionalEvidenceIDs]),
                ...(additionalEvidenceIDs.length ? { additionalEvidenceIDs } : {}) },
              ...(job.definitionWork ? { stagedReview: { format: 1 as const, policy: "exact-batches-v1" as const, batches: job.definitionWork.batches.length } } : {}) });
            project.roundChanges = [`Definition assessment refreshed: ${project.epics.find((e) => e.id === assessment.epicID)?.title ?? assessment.epicID}. Specification unchanged.`];
            return;
          }
          const before = structuredClone(project);
          if (job.answerGroupWork || job.context?.answerGroupStage) {
            if (!job.answerGroupWork) throw new Error("Shared answer publication requires its original ledger.");
            const submissions = this.submissions(project.id);
            const items = job.answerGroupWork.submissionIDs.map(id => submissions.find(s => s.id === id));
            if (items.some(s => !s)) throw new Error("Shared answer source submission is missing.");
            this.assertAnswerGroupRulePermission(job, job.answerGroupWork);
            timed("sharedReplay", () => validateAnswerGroupPublication(project, items as Submission[], job, result));
            for (const c of answerGroupClarifications(job.answerGroupWork)) project.sources.push(structuredClone(c.source));
          }
          if (job.refinementWork || job.context?.refinementStage) {
            if (!job.refinementWork || !job.context?.refinementOnly || job.context.submissionIDs?.length
              || job.submissionWork || job.readinessWork || job.definitionWork || job.retrievalWork || job.context.readinessQuestions || job.context.definitionAssessment)
              throw new Error("Staged refinement publication requires its exclusive saved task.");
            validateRefinementPublication(project, job, result);
          }
          if (job.submissionWork || job.context?.submissionStage) {
            const item = this.submissions(project.id).find((s) => s.id === job.submissionWork?.submissionID);
            if (!job.submissionWork || !item || job.readinessWork || job.definitionWork || job.retrievalWork || job.context?.refinementOnly
              || job.context?.readinessQuestions || job.context?.definitionAssessment || job.context?.epicReview || job.context?.gapExploration)
              throw new Error("Staged saved-response publication requires its exclusive saved task.");
            validateSubmissionPublication(project, item, job, result);
            this.assertSubmissionDraftRepair(project, item, job.submissionWork);
            this.assertSubmissionResolution(project, item, job.submissionWork);
            if (job.submissionWork.reconciliation) {
              const provenance = job.submissionWork.reconciliation, source = this.getJob(provenance.sourceJobID);
              const expected = source.submissionWork && submissionReconciliation(project, item.id, source.submissionWork, this.submissionRecoveryJobs(project.id, item.id));
              if (JSON.stringify(expected) !== JSON.stringify(provenance)
                || !job.submissionWork.task.recordIDs.includes(provenance.questionID) || !job.submissionWork.task.recordIDs.includes(provenance.answerSourceID))
                throw new Error("Saved-response reconciliation requires its published question, explicit current answer and retained original ledger.");
            }
          }
          if (job.context?.readinessQuestions) {
            const source = job.context.readinessQuestions.format !== 1 && job.context.readinessQuestions.blockedJobID ? this.getJob(job.context.readinessQuestions.blockedJobID) : undefined;
            if (job.context.readinessQuestions.format === 3) this.assertSubmissionClarification(project, source!);
            if (job.readinessWork) validateReadinessStagePublication(project, job, result, source);
            else validateReadinessQuestions(project, job.context, result, source);
            // Validate/replay the original wire draft first. Questions-only tasks
            // cannot reference new declarations, so their temporary aliases have
            // no meaning at publication (applyRound assigns permanent IDs).
            // Never rewrite saved receipts: later context hashes include them.
            result = { ...result, questions: result.questions.map(({ localID: _alias, ...question }) => question) };
          }
          if (job.context?.gapExploration?.check || job.context?.epicReview) {
            // Older/deterministic adapters may omit the optional area field.
            // A bounded gap task defaults to its detailed target, never an unseen inbox.
            for (const record of [...result.questions, ...result.requirements]) record.epicID ??= job.context.focusEpicID ?? "project";
          }
          if (job.context?.epicReview) {
            if (isStagedPolicy(job.context.epicReview.contextPolicy)) {
              const staged = job.retrievalWork?.epicStages;
              if (!staged || staged.phase !== "complete" || !job.retrievalWork?.final) throw new Error("Partial staged decision review cannot publish proposals.");
              const batches = epicReviewBatches(project, job.context.epicReview);
              const verified = validateEpicStages(project, job.context.epicReview, staged, batches, undefined, sourceID => {
                const source = this.getJob(sourceID);
                if (source.projectID !== project.id) throw new Error("Incremental collection source belongs to another project.");
                return { project: this.get(project.id, source.expectedRevision), job: source };
              });
              const publication = epicStagePublicationContext(batches, staged);
              if (JSON.stringify(result) !== JSON.stringify(verified) || JSON.stringify(job.retrievalWork.final.output) !== JSON.stringify(verified)
                || JSON.stringify(job.context.includedIDs) !== JSON.stringify(publication.manifest.includedIDs)
                || job.retrievalWork.final.contextKey !== retrievalContextKey(publication)
                || job.retrievalWork.final.evidenceBasis?.key !== retrievalEvidenceBasis(publication).key) throw new Error("Staged publication does not match its checked drafts and exact batch scope.");
            } else if (job.retrievalWork?.epicStages) throw new Error("Staged checkpoints require their original staged context policy.");
            if (result.refinements?.length || result.pendingChanges?.changes.length || result.reviewChanges?.length
              || result.organization?.length || result.assessments?.length || result.resolutionCheck) throw new Error("Epic workflow reviews propose gaps only; cleanup, wider changes and whole-area assessments are not authorized.");
            if (result.questions.some((q) => !q.evidenceIDs?.length)) throw new Error("Epic review questions require exact detailed evidence IDs.");
          }
          const reviews = this.submissions(project.id).filter((s) => s.applied && s.input.type === "review" && job.context?.submissionIDs?.includes(s.id));
          const changeRequests = reviews.filter((s) => s.input.type === "review" && s.input.action === "changes-requested");
          const scopedAnswers = this.submissions(project.id).filter((s) => s.applied && s.answerScope && job.context?.submissionIDs?.includes(s.id));
          if (scopedAnswers.length) {
            if (job.context?.submissionIDs?.length !== scopedAnswers.length) throw new Error("Scoped answers require isolated follow-up; no proposals were applied.");
            for (const q of result.questions) q.epicID ??= project.questions.find((q) => q.id === scopedAnswers[0]!.answerScope!.questionID)?.epicID;
            validateScopedAnswerResult(project, scopedAnswers.map((s) => s.answerScope!), result);
          }
          if (changeRequests.length) {
            const targetIDs = new Set(changeRequests.flatMap((s) => s.input.type === "review" ? [s.input.requirementID] : []));
            if (reviews.length !== changeRequests.length || job.context?.submissionIDs?.length !== changeRequests.length
              || result.requirements.length || result.retireQuestions.length || result.organization?.length || result.assessments?.length || result.reviewChanges?.length
              || result.pendingChanges?.changes.some((c) => c.type !== "revise-requirement" || !targetIDs.has(c.requirementID))
              || result.refinements?.some((p) => !targetIDs.has(p.requirementID) || p.resolution)
              || result.questions.some((q) => !q.evidenceIDs?.some((id) => targetIDs.has(id)))) throw new Error("Change requests only authorize targeted revisions or replacement proposals and linked clarifications; no approval, rejection, unrelated changes or feature removal.");
          }
          const pair = job.context?.refinementPair?.requirementIDs;
          if (job.context?.refinementOnly && ((!pair && result.questions.length) || result.requirements.length || result.retireQuestions.length || result.organization?.length || result.assessments?.length || result.reviewChanges?.length || result.pendingChanges?.changes.length || result.researchFindings?.length)) throw new Error("Refinement-only passes may only propose requirement cleanup.");
          if (result.resolutionCheck && !pair) throw new Error("Resolution outcomes require an explicit pair task.");
          if (pair) {
            if (new Set(pair).size !== 2 || pair.some((id) => !project.requirements.some((r) => r.id === id
              && (job.context?.refinementPair?.includeUnapproved ? r.status !== "rejected" : r.status === "accepted")
              && project.epics.some((e) => e.id === r.epicID && !e.archived)))) throw new Error("Resolution pair is not eligible for this task's review scope.");
            const check = result.resolutionCheck;
            if (!check || result.questions.length > 1 || (result.refinements?.length ?? 0) > 1) throw new Error("Resolution tasks need a bounded explicit outcome.");
            if ((check.outcome === "proposal") !== !!result.refinements?.length || (check.outcome === "question") !== !!result.questions.length) throw new Error("Resolution outcome does not match its proposal or question.");
            if (result.questions.some((q) => pair.some((id) => !q.evidenceIDs?.includes(id)))) throw new Error("Resolution clarification must link both requirements.");
          }
          for (const proposal of result.refinements ?? []) {
            if (proposal.split && (job.refinementWork?.format !== 3 || job.context?.refinementStage?.policy !== "exact-decomposition-batches-v1"))
              throw new Error("Requirement splits require a fully verified exact decomposition task. No unverified split was published.");
            if (proposal.resolution && (!pair || !pair.includes(proposal.requirementID) || proposal.resolution.relatedRequirementID !== pair.find((id) => id !== proposal.requirementID))) throw new Error("Resolution cannot change requirements outside its exact pair task.");
            if (pair && !proposal.resolution) throw new Error("Pair tasks must propose an explicit resolution, not independent cleanup.");
            validateResolutionEvidence(project, proposal, job.context?.includedIDs);
            if (job.context?.refinementTarget && proposal.requirementID !== job.context.refinementTarget.requirementID) throw new Error("Refinement cannot change a requirement outside its individual task.");
            assertRefinementEvidence(project, [proposal.requirementID], job.context?.includedIDs ?? []);
            if (proposal.resolution) {
              assertRefinementEvidence(project, [proposal.requirementID, proposal.resolution.relatedRequirementID], job.context?.includedIDs ?? []);
            }
          }
          const authorized = (sourceID: string, changes = false) => reviews.some((s) => s.appliedSourceID === sourceID && s.input.type === "review" && (!changes || s.input.action !== "changes-requested" && !!s.input.note.trim()) &&
            !project.sources.some((source) => source.supersedes === sourceID));
          const submissions = this.submissions(project.id);
          const waiting = submissions.filter((s) => !s.conflict && ["queued", "saved", "processing", "needs-attention"].includes(s.status));
          const protects = (recordID: string) => waiting.some((s) => s.input.type === "answer" ? s.input.questionID === recordID : s.input.type === "review" && s.input.requirementID === recordID && !changeRequests.some((request) => request.id === s.id));
          const taskSources = new Set(submissions.filter((s) => s.applied && job.context?.submissionIDs?.includes(s.id)
            && (s.input.type === "note" || s.input.type === "answer" && s.input.answer.kind === "answer" || s.input.type === "review" && !!s.input.note.trim()))
            .map((s) => s.appliedSourceID).filter((id): id is string => !!id && !project.sources.some((s) => s.supersedes === id)));
          const eligible = new Set(requirementEvidenceIDs(project).filter((id) => project.sources.find((s) => s.id === id)?.kind !== "workspace"));
          for (const change of result.pendingChanges?.changes ?? []) {
            const recordID = change.type === "revise-question" ? change.questionID : change.requirementID;
            if (!job.context?.includedIDs.includes(recordID)) throw new Error(`Cannot update pending item ${recordID}: it was outside this round's detailed context. No proposals were applied; human responses were retained. Resume discovery with the affected feature selected.`);
            if (protects(recordID)) throw new Error(`Cannot update pending item ${recordID}: it has unfinished human input. No proposals were applied; human responses were retained. Process its saved response before requesting other changes to this item.`);
            const evidence = change.type === "revise-question" ? project.questions.find((q) => q.id === recordID)?.evidenceIDs : project.requirements.find((r) => r.id === recordID)?.sourceIDs;
            if (evidence?.some((id) => !job.context!.includedIDs.includes(id))) throw new Error("Pending-item updates require the target's complete supporting evidence.");
            if (change.sourceIDs.some((id) => !taskSources.has(id) || !eligible.has(id) || !job.context!.includedIDs.includes(id))) throw new Error("Pending-item updates must cite current concrete human input from this batch. Original supporting links are retained separately; plain approvals, delegation and deferral do not authorize wider changes.");
          }
          if (result.retireQuestions.some((q) => protects(q.questionID))) throw new Error("Cannot retire a question with unfinished human input. Its response and the active question were retained.");
          for (const response of result.reviewResponses ?? []) if (!authorized(response.sourceID)) throw new Error("Review response must reference a current review in this batch.");
          for (const review of reviews.filter((s) => authorized(s.appliedSourceID!))) {
            if (result.reviewResponses?.filter((r) => r.sourceID === review.appliedSourceID).length !== 1) throw new Error("Each review needs one AI response describing its follow-up.");
          }
          for (const change of result.reviewChanges ?? []) {
            if (!authorized(change.sourceID, true)) throw new Error("Wider changes need a current review addendum in this batch.");
            if (change.type === "archive-feature") {
              if (waiting.some((s) => !job.context?.submissionIDs?.includes(s.id) && (() => {
                const area = s.input.type === "note" ? s.input.epicID : s.input.type === "answer" ? project.questions.find((q) => q.id === (s.input.type === "answer" ? s.input.questionID : ""))?.epicID
                  : project.requirements.find((r) => r.id === (s.input.type === "review" ? s.input.requirementID : ""))?.epicID;
                return area === change.epicID || area === "project";
              })())) throw new Error("Feature has unfinished human input. Process those responses before retiring it.");
              if (job.context?.partial || !job.context?.epicIDs?.includes(change.epicID) ||
                [...project.requirements, ...project.questions.filter((q) => q.status !== "retired")].some((r) => r.epicID === change.epicID && !job.context!.includedIDs.includes(r.id))) throw new Error("Feature retirement needs its full detailed context.");
            } else if (!job.context?.includedIDs.includes(change.requirementID)) throw new Error("Cannot change a requirement outside detailed context.");
          }
          if (project.scans.length && result.questions.some((q) => !q.evidenceIDs?.length || q.evidenceIDs.some((evidenceID) => !job.context?.includedIDs.includes(evidenceID)))) throw new Error("Existing-project questions must cite evidence in the current detailed working context. No proposals applied.");
          if (job.context && result.questions.some((q) => q.evidenceIDs?.some((id) => !job.context!.includedIDs.includes(id)))) throw new Error("Question citations require evidence in the current detailed working context, not related-record hints or index labels. No proposals applied.");
          validateRequirementEvidence(project, result.requirements);
          for (const [index, item] of result.requirements.entries()) {
            const missing = job.context && item.sourceIDs.find((sourceID) => !job.context!.includedIDs.includes(sourceID));
            if (missing) throw new Error(`Requirement ${index + 1} cites evidence ${JSON.stringify(missing)} outside this round's context. No proposals were applied; saved submissions are retained.`);
          }
          if (job.context && result.assessments?.some((item) =>
            (!item.epicID.startsWith("new:") && job.context!.epicIDs && !job.context!.epicIDs.includes(item.epicID)) ||
            item.checks.some((check) => check.evidenceIDs.some((id) => !id.startsWith("new:") && !job.context!.includedIDs.includes(id))))) {
            throw new Error("Assessment cites evidence or areas outside the detailed working context. Run a focused round instead.");
          }
          if (job.context) {
            const detailed = new Set(job.context.includedIDs);
            const areas = new Set(job.context.epicIDs);
            const existingAreaOutside = (id: string | undefined) => id && !id.startsWith("new:") && job.context!.epicIDs && !areas.has(id);
            const outside = [...result.questions, ...result.requirements, ...(result.researchFindings ?? [])].find((r) => existingAreaOutside(r.epicID));
            if (outside) {
              throw new Error(`Cannot add proposals to an area outside this round's context: ${JSON.stringify(outside.epicID)}. Allowed area IDs: ${JSON.stringify([...areas])}. No proposals were applied; saved input was retained. Run a focused review of the affected area.`);
            }
            if (result.retireQuestions.some((q) => !detailed.has(q.questionID))) throw new Error("Cannot retire a question outside this round's detailed context.");
            for (const op of result.organization ?? []) {
              const epicIDs = op.type === "merge" ? [...op.epicIDs, op.targetEpicID]
                : op.type === "split" ? [op.epicID, ...op.destinations.map((d) => d.epicID)] : [op.epicID];
              if (epicIDs.some(existingAreaOutside)) throw new Error("Cannot organize areas outside this round's context.");
              const ids = op.type === "move" ? [op.recordID] : op.type === "split" ? op.destinations.flatMap((d) => d.recordIDs) : [];
              if (ids.some((id) => !id.startsWith("new:") && !detailed.has(id))) throw new Error("Cannot organize records outside this round's detailed context.");
              if (op.type === "split" || op.type === "merge") {
                const areas = new Set(op.type === "split" ? [op.epicID] : op.epicIDs);
                const records = [...project.questions, ...project.requirements, ...project.research, ...project.sources.filter((s) => s.kind === "note")];
                if (records.some((r) => areas.has(r.epicID) && !detailed.has(r.id))) throw new Error("Cannot split or merge an area with omitted records.");
              }
            }
          }
          if (job.context?.partial && ((result.organization?.length ?? 0) || (result.assessments?.length ?? 0))) {
            throw new Error("Partial task passes cannot reorganize areas or replace whole-area assessments.");
          }
          const interpretation = job.context?.partial || job.context?.refinementOnly || job.context?.readinessQuestions || changeRequests.length || scopedAnswers.length ? { summary: project.summary, analysisRevision: project.analysisRevision,
            goals: project.goals, actors: project.actors, assumptions: project.assumptions, scopeAssessment: project.scopeAssessment } : undefined;
          // Retire old comparisons only in the successful publication transaction.
          // Failed/cancelled/stale/blocked checks leave the original proposal intact.
          if (pair && result.resolutionCheck && result.resolutionCheck.outcome !== "blocked") {
            for (const proposal of project.refinements) if (proposal.status === "pending" && proposal.resolution
              && pair.includes(proposal.requirementID) && pair.includes(proposal.resolution.relatedRequirementID)
              && refinementIsStale(project, proposal)) proposal.status = "dismissed";
          }
          if (job.context?.refinementTarget) {
            for (const proposal of project.refinements) if (proposal.status === "pending" && !proposal.resolution
              && proposal.requirementID === job.context.refinementTarget.requirementID && refinementIsStale(project, proposal)) proposal.status = "dismissed";
          }
          const aliases = applyRound(project, result, randomUUID, job.researchEvidence, job.context?.refinementPair?.triggerSourceIDs, job.context?.questionTarget !== undefined);
          applySpecificationUpdates(before, project, result, aliases, job, submissions, randomUUID);
          if (result.resolutionCheck) project.roundChanges.push(`Requirement overlap check (${result.resolutionCheck.outcome}): ${result.resolutionCheck.explanation}`);
          if (omittedConcepts) project.roundChanges.push(`Omitted ${omittedConcepts} malformed concept annotations; question wording was preserved.`);
          if (job.context?.refinementOnly) project.roundChanges.push(`Requirement refinement (bounded working set): ${result.summary}`);
          if (interpretation) Object.assign(project, interpretation);
          const reviewJobs = timed("reviewHistory", () => this.specificationWorkflowJobs(project.id, "resolution"));
          const inputs = timed("completionInputs", () => this.completionInputs(job, submissions));
          timed("reconciliation", () => reconcileCompletedReview(before, project, { ...job, result }, inputs, submissions, reviewJobs));
          if (!job.context?.refinementOnly) {
            // The receipt commits with discovery. A crash cannot lose the pair
            // stage or require replaying a successful (possibly paid) round.
            for (const item of this.submissions(project.id).filter((s) => s.applied && job.context?.submissionIDs?.includes(s.id))) {
              const receipt = planIncrementalResolution(before, project, item, job.id, reviewJobs);
              if (receipt) {
                item.overlapFollowup = receipt;
                item.response = result.reviewResponses?.find((r) => r.sourceID === item.appliedSourceID)?.text;
                this.saveSubmission(item);
              }
            }
          }
        });
        if (definitionInput && definitionCoverageAvailable) saveDefinitionPublication(this.db, { ...job, result }, definitionInput, published, definitionContexts);
        job.status = "completed";
      }
      job.result = result;
      if (job.status === "completed" && job.context?.epicReview && job.epicReviewReport) job.epicReviewReport = {
        ...job.epicReviewReport, reviewed: job.epicReviewReport.reviewed + 1, pending: Math.max(0, job.epicReviewReport.pending - 1) };
      if (job.status === "completed" && job.context?.gapExploration?.check && job.gapReport) job.gapReport = { ...job.gapReport,
        state: "checked", checked: job.gapReport.checked + 1, pending: Math.max(0, job.gapReport.pending - 1) };
      job.leaseUntil = null;
      this.saveJob(job);
      return job;
    }).immediate();
  }

  *definitionHistoryCandidates(projectID: string, epicID: string, inputKey: string): Generator<Job> {
    const rows = this.db.prepare(`SELECT payload FROM jobs WHERE project_id = ? AND json_extract(payload, '$.definitionWork.epicID') = ?
      AND json_extract(payload, '$.definitionWork.inputKey') = ? ORDER BY rowid DESC LIMIT 20`).iterate(projectID, epicID, inputKey);
    for (const row of rows as IterableIterator<{ payload: string }>) yield readStoredJob(row.payload);
  }

  definitionHistory(projectID: string, epicID: string, inputKey: string): Job[] {
    return [...this.definitionHistoryCandidates(projectID, epicID, inputKey)];
  }

  /** Compact progress only: no request bodies or derived findings are decoded.
   * Scheduling must still validate the exact task on dispatch/publication. */
  workflowDefinitionCheckpoints(projectID: string) {
    // Local writes AND other SQLite connections invalidate this read-only cache.
    // Never rescan the job archive on unchanged browser polls, or cache solely by
    // project revision (checkpoint progress does not increment it).
    const stamp = `${this.db.pragma("data_version", { simple: true })}:${(this.db.prepare("SELECT total_changes() AS count").get() as { count: number }).count}`;
    const cached = this.workflowCheckpointViews.get(projectID);
    if (!this.db.inTransaction && cached?.stamp === stamp) return structuredClone(cached.rows);
    const rows = this.db.prepare(`SELECT id AS jobID, json_extract(payload, '$.definitionWork.epicID') AS epicID,
      json_extract(payload, '$.expectedRevision') AS inputRevision, json_extract(payload, '$.definitionWork.inputKey') AS inputKey,
      json_array_length(payload, '$.definitionWork.receipts') AS acceptedStages FROM jobs WHERE project_id = ? AND rowid IN
      (SELECT max(rowid) FROM jobs WHERE project_id = ? AND json_extract(payload, '$.definitionWork.epicID') IS NOT NULL
      GROUP BY json_extract(payload, '$.definitionWork.epicID')) AND json_extract(payload, '$.status') != 'completed'`)
      .all(projectID, projectID) as { jobID: string; epicID: string; inputRevision: number; inputKey: string; acceptedStages: number }[];
    const projected = new Map(rows.map(({ epicID, ...checkpoint }) => [epicID, checkpoint]));
    if (this.db.inTransaction) return projected;
    this.workflowCheckpointViews.delete(projectID); this.workflowCheckpointViews.set(projectID, { stamp, rows: projected });
    while (this.workflowCheckpointViews.size > 8) this.workflowCheckpointViews.delete(this.workflowCheckpointViews.keys().next().value!);
    return structuredClone(projected);
  }

  /** One bounded original publication snapshot, not a scan of the activity archive.
   * Missing older provenance keeps the existing full-review path available. */
  definitionBaseline(project: Project, epicID: string): DefinitionBaseline | undefined {
    const saved = project.assessments.find((a) => a.epicID === epicID);
    if (!saved || saved.atRevision >= project.revision) return;
    const original = this.definitionBaselineSource(project.id, saved.atRevision);
    const job = original && this.definitionBaselineJob(original, epicID);
    return original && job && prepareDefinitionBaseline(original, project, epicID, job.id);
  }

  /** Cooperatively validate a quiescent original checkpoint. This starts no model
   * request and never modifies the source job. The caller renews only its own live
   * worker between receipts; no transaction is held across a yield. */
  async definitionCheckpointBaseline(project: Project, epicID: string, options: {
    signal: AbortSignal; onBoundary: () => void; onProgress?: (message: string) => void; baseline?: DefinitionBaseline; ownerJobID?: string;
  }): Promise<DefinitionBaseline | undefined> {
    const active = new Set<string>();
    const ownerJobID = options.ownerJobID ?? randomUUID();
    const prepare = async (current: Project, area: string, required?: DefinitionBaseline): Promise<DefinitionBaseline | undefined> => {
      options.signal.throwIfAborted(); options.onBoundary();
      const publishedRevision = current.assessments.find((a) => a.epicID === area)?.atRevision ?? 0;
      const ids = required ? [required.sourceJobID] : (this.db.prepare(`SELECT id FROM jobs WHERE project_id = ?
        AND json_extract(payload, '$.definitionWork.epicID') = ? AND json_extract(payload, '$.expectedRevision') < ?
        AND json_extract(payload, '$.expectedRevision') >= ? AND json_array_length(payload, '$.definitionWork.receipts') > 0
        AND json_extract(payload, '$.status') IN ('failed', 'cancelled', 'interrupted', 'stale') ORDER BY rowid DESC LIMIT 4`)
        .all(current.id, area, current.revision, publishedRevision) as { id: string }[]).map((r) => r.id);
      for (const id of ids) {
        if (active.has(id) || active.size >= 16) throw new Error("Definition checkpoint ancestry is cyclic or exceeds sixteen origins. Saved work was not changed.");
        active.add(id);
        try {
          const source = this.definitionCheckpointSource(current.id, id);
          if (!source || source.job.definitionWork!.epicID !== area) { if (required) throw new Error("Original unfinished definition checkpoint is unavailable."); continue; }
          const { job, original, cacheKey } = source, work = job.definitionWork!;
          if (!definitionCheckpointScopeCompatible(original, current, area)) {
            if (required) throw new Error("Original checkpoint scope/evidence is incompatible with this follow-up. Saved work was retained.");
            continue;
          }
          if (work.baseline) {
            if (work.baseline.checkpoint) await prepare(original, area, work.baseline);
            this.assertDefinitionBaseline(original, work);
          }
          let assessment = this.definitionCheckpointDrafts.get(cacheKey);
          if (!assessment) {
            const replay = iterateDefinitionStages(original, work);
            for (;;) {
              options.signal.throwIfAborted(); await yieldDefinitionReplay(); options.signal.throwIfAborted(); options.onBoundary();
              const next = replay.next();
              if (next.done) { assessment = next.value?.assessments?.[0]; break; }
              options.onProgress?.(`Validating original saved review · ${next.value} / ${work.receipts.length} stages. Local evidence replay only; no model call is running.`);
            }
            if (!assessment) continue;
            this.definitionCheckpointDrafts.set(cacheKey, structuredClone(assessment));
          }
          const pinned = this.definitionCheckpointOwners.get(ownerJobID) ?? new Set<string>(); pinned.add(cacheKey);
          this.definitionCheckpointOwners.set(ownerJobID, pinned);
          this.trimDefinitionCheckpointDrafts();
          const baseline = prepareDefinitionCheckpointBaseline(original, current, work, job.id, assessment);
          if (required && (!baseline || definitionBaselineKey(baseline) !== definitionBaselineKey(required)))
            throw new Error("Saved partial baseline differs from its exact original checkpoint. No call or publication was authorized.");
          if (baseline) return baseline;
        } finally { active.delete(id); }
      }
      if (required) throw new Error("Original unfinished definition draft could not be verified. Saved work was retained.");
      return undefined;
    };
    try { return await prepare(project, epicID, options.baseline); }
    finally { if (!options.ownerJobID) this.releaseDefinitionCheckpointBaseline(ownerJobID); }
  }

  releaseDefinitionCheckpointBaseline(ownerJobID: string) {
    this.definitionCheckpointOwners.delete(ownerJobID); this.trimDefinitionCheckpointDrafts();
  }

  private trimDefinitionCheckpointDrafts() {
    const pinned = new Set([...this.definitionCheckpointOwners.values()].flatMap((keys) => [...keys]));
    const unowned = [...this.definitionCheckpointDrafts.keys()].filter((key) => !pinned.has(key));
    for (const key of unowned.slice(0, Math.max(0, unowned.length - 4))) this.definitionCheckpointDrafts.delete(key);
  }

  private definitionCheckpointSource(projectID: string, jobID: string) {
    // New local-only source-read bound. Existing context/request/attempt limits do
    // not change; a larger saved source remains retained but unavailable here.
    const row = this.db.prepare(`SELECT CASE WHEN length(CAST(payload AS BLOB)) <= ? THEN payload END AS payload FROM jobs
      WHERE project_id = ? AND id = ? AND json_extract(payload, '$.kind') IS NULL AND json_extract(payload, '$.helpRequest') IS NULL
      AND json_extract(payload, '$.status') IN ('failed', 'cancelled', 'interrupted', 'stale')`)
      .get(64 * 1024 * 1024, projectID, jobID) as { payload: string | null } | undefined;
    if (!row?.payload) return;
    const job = readStoredJob(row.payload), work = job.definitionWork;
    if (!work?.receipts.length || job.projectID !== projectID || job.id !== jobID) return;
    const original = this.definitionBaselineSource(projectID, job.expectedRevision); if (!original) return;
    return { job, original, cacheKey: definitionBaselineKey([definitionBaselineKey(original), definitionBaselineKey(work)]) };
  }

  private definitionBaselineJob(original: Project, epicID: string, jobID?: string) {
    // A published snapshot plus its matching completed assessment-only result is
    // the origin. Do not deserialize/replay hundreds of historical request bodies
    // merely to reuse a collection that was already validated at publication.
    const rows = this.db.prepare(`SELECT id, json_extract(payload, '$.context.definitionAssessment') AS task,
      CASE WHEN length(CAST(json_extract(payload, '$.result') AS BLOB)) <= ? THEN json_extract(payload, '$.result') END AS result,
      json_extract(payload, '$.definitionWork.format') AS work_format, json_extract(payload, '$.definitionWork.policy') AS work_policy,
      json_extract(payload, '$.definitionWork.blocked') AS blocked FROM jobs
      WHERE project_id = ? AND json_extract(payload, '$.status') = 'completed' AND json_extract(payload, '$.expectedRevision') = ?
      AND json_extract(payload, '$.kind') IS NULL AND json_extract(payload, '$.helpRequest') IS NULL
      AND json_extract(payload, '$.context.definitionAssessment.epicID') = ? ORDER BY rowid DESC LIMIT 2`)
      .all(definitionBaselineLimits.snapshotBytes, original.id, original.revision - 1, epicID) as {
        id: string; task: string; result: string | null; work_format: number | null; work_policy: string | null; blocked: string | null;
      }[];
    const source = original.assessments.find((a) => a.epicID === epicID);
    if (!source) return;
    for (const row of rows) {
      if (!row.result || jobID && row.id !== jobID || row.blocked) continue;
      if (row.work_format !== null && (row.work_format !== 1 || row.work_policy !== "exact-batches-v1"))
        throw new Error("Unsupported original definition work format. Saved history was not overwritten.");
      const task = definitionTaskSchema.parse(JSON.parse(row.task)), result = stagedDefinitionAnalysisSchema.parse(JSON.parse(row.result)), assessment = result.assessments?.[0];
      if (result.assessments?.length !== 1 || !assessment || !this.definitionBaselineInputMatches(original, epicID, task.inputKey)) continue;
      validateDefinitionResult(original, epicID, [...original.sources, ...original.questions, ...original.requirements, ...original.research].map((r) => r.id), result);
      if (definitionBaselineKey(assessment) === definitionBaselineKey({ epicID, confidence: source.confidence,
        explanation: source.explanation, checks: source.checks })) return { id: row.id };
    }
  }

  private definitionBaselineInputMatches(published: Project, epicID: string, inputKey: string) {
    if (inputKey === definitionInputKey(published, epicID)) return true;
    // Older serialization can bind the original property order. Prove that exact
    // historical key AND identical guarded values, rather than rehashing today's
    // decisions or recollecting solely because an equivalent representation changed.
    const row = this.db.prepare("SELECT CASE WHEN bytes <= ? THEN payload END AS payload FROM revision_documents WHERE project_id = ? AND revision = ?")
      .get(definitionBaselineLimits.snapshotBytes, published.id, published.revision - 1) as { payload: string | null } | undefined;
    if (!row?.payload) return false;
    const raw = JSON.parse(row.payload) as Project, parsed = projectSchema.safeParse(raw);
    return parsed.success && raw.id === published.id && raw.revision === published.revision - 1
      && definitionBaselineKey(raw) === definitionBaselineKey(parsed.data)
      && definitionInputKey(raw, epicID) === inputKey
      && definitionBaselineKey(definitionInputDocument(raw, epicID)) === definitionBaselineKey(definitionInputDocument(published, epicID));
  }

  private definitionBaselineSource(projectID: string, revision: number) {
    const row = this.db.prepare("SELECT CASE WHEN bytes <= ? THEN payload END AS payload FROM revision_documents WHERE project_id = ? AND revision = ?")
      .get(definitionBaselineLimits.snapshotBytes, projectID, revision) as { payload: string | null } | undefined;
    if (!row?.payload) return;
    const original = projectSchema.safeParse(JSON.parse(row.payload));
    if (!original.success || original.data.id !== projectID || original.data.revision !== revision) return;
    // Same read-only compatibility projection as get(): derive missing legacy
    // bases ONLY from their own original publication, never today's decisions.
    for (const assessment of original.data.assessments) if (!assessment.inputBasis && assessment.atRevision === revision)
      assessment.inputBasis = { format: 1, key: definitionInputKey(original.data, assessment.epicID, definitionAssessmentEvidenceIDs(assessment)) };
    return original.data;
  }

  private assertDefinitionBaseline(project: Project, work: DefinitionWork, ancestry = new Set<string>()) {
    const baseline = work.baseline!;
    if (ancestry.has(baseline.sourceJobID) || ancestry.size >= 16)
      throw new Error("Definition checkpoint ancestry is cyclic or exceeds sixteen origins. Saved work was not changed.");
    ancestry.add(baseline.sourceJobID);
    if (baseline.checkpoint) {
      const source = this.definitionCheckpointSource(project.id, baseline.sourceJobID);
      if (source?.job.definitionWork?.baseline) this.assertDefinitionBaseline(source.original, source.job.definitionWork, ancestry);
      const assessment = source && this.definitionCheckpointDrafts.get(source.cacheKey);
      const expected = source && assessment && prepareDefinitionCheckpointBaseline(source.original, project, source.job.definitionWork!, source.job.id, assessment);
      if (!expected || definitionBaselineKey(expected) !== definitionBaselineKey(baseline))
        throw new Error("Original partial definition checkpoint must be validated before continuing. Saved work was retained.");
      return;
    }
    const original = this.definitionBaselineSource(project.id, baseline.sourceRevision);
    const source = original?.assessments.find((a) => a.epicID === work.epicID);
    const job = original && this.definitionBaselineJob(original, work.epicID, baseline.sourceJobID);
    // Today's assessment may already have been refreshed by a compatible complete
    // job. Authenticate this baseline's own original, never rebase its findings.
    const expected = original && source && job && prepareDefinitionBaseline(original,
      { ...project, assessments: [...project.assessments.filter((a) => a.epicID !== work.epicID), source] }, work.epicID, job.id);
    if (!expected || definitionBaselineKey(expected) !== definitionBaselineKey(baseline))
      throw new Error("Saved definition baseline cannot be verified against its original assessed revision. Original work retained; no repeated call or publication.");
  }

  logHistory(projectID: string, query: unknown) { return logHistory(this.db, projectID, query); }

  /** Local replay owns no new model allowance. Renewal never revives expired,
   * cancelled or stale work and never replaces another worker's saved evidence. */
  renewDefinitionLease(id: string, leaseUntil: number) {
    this.db.transaction(() => {
      const job = this.getJob(id), now = Date.now();
      if (job.status !== "running" || (job.leaseUntil ?? 0) <= now) throw new Error("Definition worker is no longer live; saved work retained.");
      if (this.projectRevision(job.projectID) !== job.expectedRevision) throw new StaleRevisionError();
      if (!Number.isSafeInteger(leaseUntil) || leaseUntil <= now) throw new Error("Definition lease renewal must have a future deadline.");
      job.leaseUntil = Math.max(job.leaseUntil!, leaseUntil); this.saveJob(job);
    }).immediate();
  }

  checkpointDefinition(id: string, input: DefinitionWork, context: NonNullable<Job["context"]>, options: { leaseUntil?: number } = {}) {
    const stale = this.db.transaction(() => {
      const job = this.getJob(id), work = definitionWorkSchema.parse(input);
      if (job.status !== "running" || (job.leaseUntil ?? 0) <= Date.now()) throw new Error("Definition worker is no longer live; saved work retained.");
      if (context.revision !== job.expectedRevision) throw new StaleRevisionError();
      if (context.definitionAssessment?.staged?.planKey !== work.planKey
        || context.definitionAssessment.epicID !== work.epicID || context.definitionAssessment.inputKey !== work.inputKey
        || context.definitionAssessment.staged.baselineKey !== (work.baseline ? definitionBaselineKey(work.baseline) : undefined)
        || job.definitionWork && (job.definitionWork.planKey !== work.planKey || job.definitionWork.inputKey !== work.inputKey
          || definitionBaselineKey(job.definitionWork.baseline ?? null) !== definitionBaselineKey(work.baseline ?? null)))
        throw new Error("Definition checkpoint requires its saved exact plan.");
      if (work.baseline && !job.definitionWork) this.assertDefinitionBaseline(this.get(job.projectID, job.expectedRevision), work);
      const changed = this.projectRevision(job.projectID) !== job.expectedRevision;
      if (options.leaseUntil !== undefined) {
        if (!Number.isSafeInteger(options.leaseUntil) || options.leaseUntil <= Date.now()) throw new Error("Definition lease renewal must have a future deadline.");
        if (!changed) job.leaseUntil = Math.max(job.leaseUntil!, options.leaseUntil);
      }
      // Historical computation is not publication. Commit the validated response
      // under its original task before stopping; throwing inside rolls it back.
      job.definitionWork = work; job.context = context;
      if (changed) {
        job.status = "stale"; job.leaseUntil = null;
        job.diagnostic = "Project changed while assessment was running. Saved stages, validated responses and spent attempts remain attached to the original inputs; no assessment was published. Changed evidence still needs review.";
      }
      this.saveJob(job); return changed;
    }).immediate();
    if (stale) throw new StaleRevisionError();
  }

  blockDefinition(id: string, reason: string, kind?: NonNullable<Job["definitionBlock"]>["kind"]): Job {
    return this.db.transaction(() => {
      const job = this.getJob(id);
      if (job.status !== "running" || (job.leaseUntil ?? 0) <= Date.now()) throw new Error("Definition worker is no longer live.");
      if (this.get(job.projectID).revision !== job.expectedRevision) throw new StaleRevisionError();
      job.status = "failed"; job.definitionBlock = { format: 1, reason: reason.slice(0, 1200), ...(kind ? { kind } : {}) }; job.diagnostic = `Evidence blocked: ${job.definitionBlock.reason}`;
      job.leaseUntil = null; this.saveJob(job); return job;
    }).immediate();
  }

  interruptDefinition(id: string, input: DefinitionInterruption): Job {
    const interruption = definitionInterruptionSchema.parse(input);
    return this.db.transaction(() => {
      const job = this.getJob(id);
      if (job.status !== "running" || (job.leaseUntil ?? 0) <= Date.now()) throw new Error("Definition worker is no longer live.");
      if (this.get(job.projectID).revision !== job.expectedRevision) {
        job.status = "stale"; job.diagnostic = "Project changed while assessment was running; saved stages were not published.";
      } else {
        const paused = ["refresh-time-limit", "refresh-time-reserve", "area-time-limit", "request-time-limit", "external-time-limit", "request-limit"].includes(interruption.cause);
        job.status = paused ? "interrupted" : "cancelled";
        if (job.definitionWork && paused) job.definitionWork.paused = interruption.cause === "request-limit" ? "request-limit" : "time-limit";
        job.definitionInterruption = interruption;
        job.diagnostic = definitionInterruptionMessage(interruption);
      }
      job.leaseUntil = null; this.saveJob(job); return job;
    }).immediate();
  }

  pauseDefinition(id: string, reason: "request-limit" | "time-limit", limitMs = 900000): Job {
    return this.interruptDefinition(id, { format: 1, cause: reason === "request-limit" ? "request-limit" : "area-time-limit",
      ...(reason === "time-limit" ? { limitMs } : {}) });
  }

  /** Intentional action-budget stop, not failed analysis or a completed review. */
  pauseEpicReview(id: string, reason: "request-limit" | "time-limit"): Job {
    return this.db.transaction(() => {
      const job = this.getJob(id);
      if (job.status !== "running" || (job.leaseUntil ?? 0) <= Date.now()
        || !job.retrievalWork?.epicStages || !job.retrievalWork.stagedRun) throw new Error("Staged review worker is no longer live; saved progress was retained.");
      if (this.get(job.projectID).revision !== job.expectedRevision) {
        job.status = "stale"; job.diagnostic = "Project changed while analysis was running; saved stages were not published.";
      } else {
        job.status = "interrupted";
        job.retrievalWork.stagedRun.paused = reason;
        job.retrievalWork = retrievalWorkSchema.parse(job.retrievalWork);
        job.diagnostic = `Paused—progress saved: staged review reached this action's ${reason === "request-limit" ? `${job.retrievalWork.stagedRun!.requestLimit}-request` : "time"} budget. Drafts remain unpublished. Resume discovery to continue unfinished stages; completed calls will not repeat.`;
      }
      job.leaseUntil = null; this.saveJob(job); return job;
    }).immediate();
  }

  failJob(id: string, status: "failed" | "cancelled" | "stale" | "interrupted", diagnostic: string) {
    this.db.transaction(() => {
      const job = this.getJob(id);
      if (!["running", "pending"].includes(job.status)) return;
      job.status = status;
      job.diagnostic = diagnostic;
      job.leaseUntil = null;
      this.saveJob(job);
    }).immediate();
  }

  conflictGuideView(project: Project, request: QuestionHelpRequest) {
    const query = request.conflictGuide;
    if (!query) throw new Error("Decision guidance requires an exact saved conflict.");
    const view = this.submissionConflictView(project, this.getJob(query.jobID));
    const item = view && this.submissions(project.id).find(s => s.id === view.submissionID);
    if (!view || !item || view.key !== query.conflictKey || request.questionID !== item.id)
      throw new OperationConflictError("This decision changed. Refresh its current evidence before requesting guidance.");
    return { view, item };
  }

  completedConflictGuide(projectID: string, revision: number, request: QuestionHelpRequest) {
    if (!request.conflictGuide) return;
    const row = this.db.prepare(`SELECT id FROM jobs WHERE project_id=?
      AND json_type(payload,'$.helpRequest.conflictGuide') IS NOT NULL
      AND json_extract(payload,'$.helpRequest.conflictGuide.jobID')=?
      AND json_extract(payload,'$.helpRequest.conflictGuide.conflictKey')=?
      AND json_extract(payload,'$.expectedRevision')=? AND json_extract(payload,'$.status')='completed'
      ORDER BY rowid DESC LIMIT 1`).get(projectID, request.conflictGuide.jobID, request.conflictGuide.conflictKey, revision) as { id: string } | undefined;
    return row ? this.getJob(row.id) : undefined;
  }

  latestConflictGuide(projectID: string, revision: number, request: QuestionHelpRequest) {
    if (!request.conflictGuide) return;
    const row = this.db.prepare(`SELECT id FROM jobs INDEXED BY jobs_conflict_guide WHERE project_id=?
      AND json_type(payload,'$.helpRequest.conflictGuide') IS NOT NULL
      AND json_extract(payload,'$.helpRequest.conflictGuide.jobID')=?
      AND json_extract(payload,'$.helpRequest.conflictGuide.conflictKey')=?
      AND json_extract(payload,'$.expectedRevision')=?
      AND json_extract(payload,'$.helpRequest.questionID')=?
      ORDER BY rowid DESC LIMIT 1`).get(projectID, request.conflictGuide.jobID, request.conflictGuide.conflictKey, revision, request.questionID) as { id: string } | undefined;
    return row ? this.getJob(row.id) : undefined;
  }

  finishHelp(id: string, raw: unknown): Job {
    const response = questionHelpResponseSchema.parse(raw);
    return this.db.transaction(() => {
      const job = this.getJob(id);
      if (!job.helpRequest || job.status !== "running") throw new Error("Question-help job is no longer running.");
      if ((job.leaseUntil ?? 0) <= Date.now()) {
        job.status = "interrupted"; job.diagnostic = "Worker lease expired; help was not saved.";
      } else if (this.get(job.projectID).revision !== job.expectedRevision) {
        job.status = "stale"; job.diagnostic = "Project changed while help was being generated. Request help again for current context.";
      } else {
        if (job.helpRequest.conflictGuide) {
          this.conflictGuideView(this.get(job.projectID), job.helpRequest);
          if (!response.conflictGuide) throw new Error("Decision guidance must supply focused options and a preview.");
          const loaded = new Set(job.context?.includedIDs);
          if (response.conflictGuide.options.some(o => o.evidenceIDs.some(id => !loaded.has(id))))
            throw new Error("Decision guidance cites evidence outside its detailed context.");
        } else if (response.conflictGuide) throw new Error("Conflict guidance requires its own explicit request.");
        job.status = "completed"; job.helpResponse = response;
      }
      job.leaseUntil = null;
      this.saveJob(job);
      return job;
    }).immediate();
  }

  recoverExpiredJobs(now = Date.now()): number {
    return this.db.transaction(() => {
      let recovered = 0;
      for (const row of this.db.prepare("SELECT payload FROM jobs").all() as Array<{ payload: string }>) {
        const job = JSON.parse(row.payload) as Job;
        if (job.definitionInterruption !== undefined) definitionInterruptionSchema.parse(job.definitionInterruption);
        if (job.definitionWork !== undefined) definitionWorkSchema.parse(job.definitionWork);
        if (["pending", "running"].includes(job.status) && (job.leaseUntil ?? 0) <= now) {
          job.status = "interrupted";
          job.leaseUntil = null;
          job.diagnostic = "Worker lease expired. Retry explicitly; no automatic duplicate model call.";
          this.saveJob(job);
          recovered++;
        }
      }
      return recovered;
    }).immediate();
  }
}
