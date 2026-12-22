import { z } from "zod";
import { createHash } from "node:crypto";
import { analysisSchema, validateRequirementEvidence, validateQuestionUpdateTargets, type Analysis, type Job, type Project, type Submission } from "./model.js";
import { ContextBudgetError, type ContextPack } from "./context.js";
import { planExactTaskContext, shareRepeatedText, shareRepeatedIdentifiers, shareRecordStructure, type ContextTask } from "./working-set.js";
import { specificationUpdateTargets } from "./specification-permissions.js";
import { submissionClarificationQuestions } from "./readiness-questions.js";
import { assertSpecificationAuthorization, specificationAuthorizationSources } from "./specification.js";
import { refinementEvidenceRecords } from "./refinement-context.js";
import { canonicalJSON } from "./assessment-identity.js";
import { interviewIndex } from "./interview.js";
import { validateScopedAnswerResult } from "./input-scope.js";
import { currentSavedResponseResolution, savedResponseDecisionLineage, savedResponseConflict, savedResponseNeedsScopeDecision } from "./submission-resolution.js";
import { PackingSizes } from "./packing-sizes.js";
import type { SubmissionPlanningDiagnostic } from "./submission-planning-diagnostics.js";

const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const key = z.string().regex(/^[a-f0-9]{64}$/);
const taskSchema = z.object({ focusEpicID: z.string().optional(), requiredEpicIDs: z.array(z.string()).optional(), recordIDs: z.array(z.string()).min(1),
  isolatedTask: z.literal(true), submissionFollowup: z.literal(true), expandMandatory: z.literal(true) }).strict();
export const submissionStageResponseSchema = z.union([analysisSchema,
  z.object({ submissionKeep: z.literal(true) }).strict(),
  z.object({ submissionCheck: z.object({ valid: z.boolean(), reason: z.string().trim().min(1).max(1200) }).strict() }).strict(),
  z.object({ submissionEvidence: z.object({ recordIDs: z.array(z.string().min(1)).min(1).max(8) }).strict() }).strict(),
    z.object({ submissionBlocked: z.object({ reason: z.string().trim().min(1).max(1200) }).strict() }).strict()]);

/** Dispatch-only constraints. Historical receipts and context keys remain exact. */
export function submissionLookupInventory(context: ContextPack) {
  const loaded = new Set(context.manifest.includedIDs), missing = context.manifest.omittedIDs;
  if (loaded.size !== context.manifest.includedIDs.length || new Set(missing).size !== missing.length || missing.some(id => loaded.has(id)))
    throw new Error("Saved-response lookup inventory is inconsistent. No lookup permission was inferred.");
  return { loadedIDs: [...loaded], requestableIDs: [...missing] };
}

export function submissionDispatchSchema(context: ContextPack, draft: z.ZodTypeAny = submissionDraftSchema) {
  const stage = context.manifest.submissionStage;
  if (!stage) throw new Error("Saved-response dispatch requires an exact stage.");
  const inventory = submissionLookupInventory(context);
  const blocked = submissionStageResponseSchema.options[4];
  const correction = !!(context.data as { submissionStage?: { draftRepair?: unknown } }).submissionStage?.draftRepair;
  const responses: [z.ZodTypeAny, z.ZodTypeAny, ...z.ZodTypeAny[]] = stage.phase === "check"
    ? [submissionStageResponseSchema.options[2], blocked]
    : correction ? [draft, blocked] : [draft, submissionStageResponseSchema.options[1], blocked];
  if (inventory.requestableIDs.length) responses.push(z.object({ submissionEvidence: z.object({
    recordIDs: z.array(z.enum(inventory.requestableIDs as [string, ...string[]])).min(1).max(8)
      .refine(ids => new Set(ids).size === ids.length, "Choose each missing original ID at most once.")
      .describe("Distinct missing original string IDs only; never already detailed IDs, identifier-table indexes or new: aliases."),
  }).strict() }).strict());
  return z.union(responses);
}

export class SubmissionLookupError extends Error {
  constructor(readonly issues: { unknown: number; duplicate: number; alreadyLoaded: number }) {
    const detail = Object.entries(issues).filter(([, count]) => count).map(([kind, count]) => `${kind}=${count}`).join(", ");
    super(`Saved-response evidence lookup rejected (${detail}). No evidence was loaded or stage completed; the spent attempt is retained.`);
    this.name = "SubmissionLookupError";
  }
}
/** Prompt-only constrained draft. The persisted legacy response parser stays
 * unchanged so upgrading never rewrites earlier wire receipts. */
const draftAlias = z.string().regex(/^new:[\s\S]*\S[\s\S]*$/, "Use a nonempty new: alias, or omit localID.").optional();
export const submissionDraftSchema = analysisSchema.extend({ goals: z.tuple([]), actors: z.tuple([]), assumptions: z.tuple([]),
  questions: z.array(analysisSchema.shape.questions.element.extend({ localID: draftAlias })).max(5),
  requirements: z.array(analysisSchema.shape.requirements.element.extend({ localID: draftAlias })).max(10),
  organization: z.tuple([]).optional(), assessments: z.tuple([]).optional(), researchFindings: z.tuple([]).optional(),
  scopeAssessment: z.undefined().optional(), resolutionCheck: z.undefined().optional(),
  refinements: z.array(analysisSchema.shape.refinements.unwrap().element.omit({ resolution: true })).max(10).optional(),
  reviewChanges: z.array(z.discriminatedUnion("type", [analysisSchema.shape.reviewChanges.unwrap().element.options[0],
    analysisSchema.shape.reviewChanges.unwrap().element.options[1]])).max(30).optional() });
export const submissionWorkSchema = z.object({ format: z.literal(1), policy: z.literal("exact-submission-batches-v1"), submissionID: z.string().uuid(),
  packetPolicy: z.object({ format: z.literal(1), policy: z.literal("schema-lookup-inventory-v1"),
    fromReceipt: z.number().int().min(1).max(512), prefixKey: key, draftKey: key,
    step: z.number().int().min(0).max(64), priorAttempts: z.number().int().min(1).max(16),
    originalContextKey: key, originalCharacters: z.number().int().min(96001) }).strict().optional(),
  humanResolution: z.object({ format: z.literal(1), resolutionID: z.string().uuid(), sourceJobID: z.string().uuid(), sourceID: z.string().uuid(),
    taskPolicy: z.literal("decision-target-support-v1").optional() }).strict().optional(),
  supportPolicy: z.literal("target-originals-v1").optional(),
  supportRecovery: z.object({ format: z.literal(1), policy: z.literal("target-originals-v1"), sourceJobID: z.string().uuid(),
    originalMaterialKey: key, originalPlanKey: key, priorAttempts: z.number().int().min(4).max(12), additionalRequests: z.literal(4),
    atRevision: z.number().int().positive() }).strict().optional(),
  proposalRead: z.object({ format: z.literal(1), policy: z.enum(["scoped-target-v1", "scoped-review-target-v1", "saved-answer-first-v1"]),
    decisionSupport: z.enum(["named-conflict-originals-v1", "decision-lineage-v1"]).optional(),
    seedPolicy: z.enum(["linked-question-originals-v1", "linked-answer-pairs-v1"]).optional(),
    recordIDs: z.array(z.string().min(1)).min(1).max(512).refine(ids => new Set(ids).size === ids.length) }).strict().optional(),
  verification: z.object({ format: z.literal(1), policy: z.enum(["frozen-draft-exact-packing-v1", "frozen-draft-schema-inventory-v2"]),
    originalMaterialKey: key.optional(),
    ahead: z.object({ format: z.literal(1), step: z.number().int().min(1).max(63), contextKey: key,
      attempt: z.literal(1), jobID: z.string().min(1), atRevision: z.number().int().positive(),
      model: z.object({ providerID: z.literal("openai"), modelID: z.string().min(1) }).strict(),
      response: z.union([submissionStageResponseSchema.options[2], submissionStageResponseSchema.options[3],
        submissionStageResponseSchema.options[4]]).optional() }).strict().optional(),
    largeCheck: z.object({ characters: z.literal(160000), providerID: z.literal("openai"), modelID: z.string().min(1) }).strict().optional(),
    fromReceipt: z.number().int().min(1).max(512), prefixKey: key, draftKey: key, planKey: key,
    batches: z.array(z.array(z.string().min(1)).min(1)).min(1).max(32) }).strict().optional(),
  publicationSupport: z.object({ format: z.literal(1), contextKey: key, attempts: z.number().int().min(0).max(4),
    receipt: z.object({ contextKey: key, attempt: z.number().int().min(1).max(4), atRevision: z.number().int().positive(),
      jobID: z.string().min(1), model: z.object({ providerID: z.string(), modelID: z.string() }).strict(),
      verdict: z.object({ valid: z.boolean(), reason: z.string().trim().min(1).max(1200) }).strict() }).strict().optional() }).strict().optional(),
  task: taskSchema, materialKey: key, planKey: key, batches: z.array(z.array(z.string()).min(1)).min(1).max(32),
    attempts: z.number().int().min(0).max(16), receipts: z.array(z.object({ step: z.number().int().min(0).max(64),
      contextKey: key, attempt: z.number().int().min(1).max(16), atRevision: z.number().int().positive(), jobID: z.string().min(1),
     model: z.object({ providerID: z.string(), modelID: z.string() }).strict(), response: submissionStageResponseSchema,
      permissionPolicy: z.literal("staged-target-evidence-v1").optional(),
      checkPolicy: z.enum(["staged-check-scope-v1", "staged-check-scope-v2"]).optional(),
      draftPolicy: z.literal("product-rationale-v1").optional() }).strict()).max(512),
  checkScopeRecovery: z.object({ format: z.literal(1), receiptIndex: z.number().int().min(0).max(511) }).strict().optional(),
  legacyStyleRecovery: z.object({ format: z.literal(1), receiptIndex: z.number().int().min(0).max(511) }).strict().optional(),
  permissionRecovery: z.object({ format: z.literal(1), policy: z.literal("staged-target-evidence-v1"), receiptIndex: z.number().int().nonnegative(),
    atRevision: z.number().int().positive(), jobID: z.string().min(1) }).strict().optional(),
  reconciliation: z.object({ format: z.literal(1), sourceJobID: z.string().uuid(), clarificationJobID: z.string().uuid(),
    questionID: z.string().min(1), answerSourceID: z.string().min(1) }).strict().optional(),
  draftRepair: z.object({ format: z.literal(1), sourceJobID: z.string().uuid(), clarificationJobID: z.string().uuid().optional(),
     contextPolicy: z.literal("target-support-v1").optional(),
      policy: z.enum(["invalid-requirement-evidence-v1", "invalid-scoped-output-v1", "saved-decision-correction-v1"]).optional(),
    fromReceipt: z.number().int().min(1).max(511), priorAttempts: z.number().int().min(0).max(8),
    evidenceIDs: z.array(z.string().min(1)).min(1), conclusion: z.string().max(12000) }).strict()
     .refine(r => r.policy === "saved-decision-correction-v1" ? !r.clarificationJobID && !r.contextPolicy && r.priorAttempts > 0
       : r.policy ? !r.contextPolicy && !r.clarificationJobID && r.priorAttempts === 0 : !!r.clarificationJobID && r.priorAttempts > 0,
      "Citation recovery and clarified rejection recovery require their distinct original evidence.").optional(),
  transportRecovery: z.object({ format: z.literal(1), policy: z.literal("headerless-sse-v1"), step: z.literal(0),
    priorAttempts: z.literal(8), additionalRequests: z.literal(4), atRevision: z.number().int().positive(),
    jobID: z.string().uuid(), failedJobID: z.string().uuid() }).strict().optional(),
  allowanceExtensions: z.array(z.object({ step: z.number().int().min(0).max(63), additionalRequests: z.literal(4),
    atRevision: z.number().int().positive(), jobID: z.string().min(1) }).strict()).max(64).optional() }).strict();
export type SubmissionWork = z.infer<typeof submissionWorkSchema>;
export const submissionReadSteps = (w: SubmissionWork) => w.proposalRead ? 1 : w.batches.length;
const submissionPlanKey = (w: SubmissionWork) => hash([w.policy, w.materialKey, w.batches, ...(w.proposalRead ? [w.proposalRead] : []),
  ...(w.verification?.originalMaterialKey ? [w.verification.originalMaterialKey] : [])]);

/** A new explicit answer can supersede an incompatible draft plan, never its
 * original human input or immutable evidence receipts. No answer, no new plan. */
export function submissionReconciliation(project: Project, submissionID: string, work: SubmissionWork, jobs: Job[]) {
  for (const { job, questions } of submissionClarificationQuestions(project, jobs, submissionID).reverse()) {
    const task = job.context!.readinessQuestions!;
    if (task.format !== 3) continue;
    const source = jobs.find((j) => j.id === task.blockedJobID);
    if (!source?.submissionWork || source.submissionWork.materialKey !== work.materialKey || source.submissionWork.planKey !== work.planKey
      || JSON.stringify(source.submissionWork.receipts) !== JSON.stringify(work.receipts)) continue;
    const question = questions.find((q) => q.status === "answered" && q.sourceID
      && project.sources.some((s) => s.id === q.sourceID && s.kind === "answer" && s.questionID === q.id)
      && !project.sources.some((s) => s.supersedes === q.sourceID));
    if (question) return { format: 1 as const, sourceJobID: source.id, clarificationJobID: job.id, questionID: question.id, answerSourceID: question.sourceID! };
  }
  return undefined;
}
const complete = (r: z.infer<typeof submissionStageResponseSchema>) => "questions" in r || "submissionKeep" in r || "submissionCheck" in r && r.submissionCheck.valid;
const repairActive = (w: SubmissionWork) => !!w.draftRepair && w.receipts.length >= w.draftRepair.fromReceipt;
const repairRead = (w: SubmissionWork) => repairActive(w) && !w.receipts.slice(w.draftRepair!.fromReceipt).some((r) => complete(r.response));
export const submissionStep = (w: SubmissionWork) => repairActive(w)
  ? submissionReadSteps(w) + w.receipts.slice(w.draftRepair!.fromReceipt).filter((r) => complete(r.response)).length
  : w.receipts.filter((r) => complete(r.response)).length;
export const submissionTotalSteps = (w: SubmissionWork) => w.draftRepair ? submissionReadSteps(w) + w.batches.length + 1 : submissionReadSteps(w) + (w.verification?.batches.length ?? w.batches.length);
export const submissionProgress = (w: SubmissionWork) => w.publicationSupport ? { completed: submissionStep(w) + Number(!!w.publicationSupport.receipt?.verdict.valid), total: submissionTotalSteps(w) + 1,
  phase: w.publicationSupport.receipt?.verdict.valid ? "complete" as const : "check" as const } : ({ completed: submissionStep(w), total: submissionTotalSteps(w),
   phase: submissionStep(w) >= submissionTotalSteps(w) ? "complete" as const : repairRead(w) || submissionStep(w) < submissionReadSteps(w) ? "read" as const : "check" as const });
export const submissionRequestLimit = (w: SubmissionWork, step = submissionStep(w)) => !repairActive(w) && w.supportRecovery && step === 0 ? w.supportRecovery.priorAttempts + 4
  : !repairActive(w) && w.transportRecovery?.step === step ? 12
  : !repairActive(w) && w.allowanceExtensions?.some((g) => g.step === step) ? 8 : 4;
export const submissionTransportRecoveryCandidate = (w: SubmissionWork) => w.attempts === 8 && submissionRequestLimit(w) === 8
  && !w.receipts.length && w.allowanceExtensions?.length === 1 && w.allowanceExtensions[0]?.step === 0
  && !w.transportRecovery && !w.supportRecovery && !w.draftRepair && !w.reconciliation && !w.verification && !w.publicationSupport;
export function submissionAllowance(w: SubmissionWork, knownTransportFailure = false) {
  if (w.publicationSupport) return { step: submissionTotalSteps(w), attempts: w.publicationSupport.attempts, limit: 4, canExtend: false };
  const step = submissionStep(w), limit = submissionRequestLimit(w), last = w.receipts.at(-1);
  const blocked = last && ("submissionCheck" in last.response && !last.response.submissionCheck.valid
    || "submissionBlocked" in last.response && w.permissionRecovery?.receiptIndex !== w.receipts.length - 1);
  const transportRecovery = knownTransportFailure && submissionTransportRecoveryCandidate(w);
  return { step, attempts: w.attempts, limit, canExtend: transportRecovery || !w.draftRepair && step < submissionTotalSteps(w) && w.attempts === 4 && limit === 4 && !blocked,
    ...(transportRecovery ? { recovery: "headerless-sse-v1" as const } : {}) };
}
const empty = (): Analysis => ({ summary: "Saved response follow-up in progress", goals: [], actors: [], assumptions: [], questions: [], requirements: [], retireQuestions: [] });
export const canStageSubmission = (s: Submission | undefined): s is Submission => !!s?.applied && !!s.appliedSourceID && !s.conflict
  && !["completed", "superseded"].includes(s.status)
  && (s.input.type === "review" || s.input.type === "answer" && s.input.answer.kind === "answer");

/** Only new overflow work uses this policy; never reconstruct older completed jobs differently. */
export function submissionMaterials(project: Project, item: Submission, input: ContextTask, overflow?: ContextBudgetError, supportPolicy?: "target-originals-v1") {
  if (!canStageSubmission(item) || item.projectID !== project.id || project.sources.some((s) => s.supersedes === item.appliedSourceID))
    throw new Error("Staged follow-up requires a current saved review or concrete answer.");
  const task = taskSchema.parse({ ...(input.focusEpicID !== undefined ? { focusEpicID: input.focusEpicID } : {}),
    ...(input.requiredEpicIDs !== undefined ? { requiredEpicIDs: input.requiredEpicIDs } : {}), recordIDs: input.recordIDs,
    isolatedTask: true, submissionFollowup: true, expandMandatory: true });
  if (input.refinementFollowup || input.gapExploration) throw new Error("Staged saved-input review cannot change another workflow's policy.");
  const target = item.input.type === "review" ? item.input.requirementID : item.input.type === "answer" ? item.input.questionID : "";
  if (!task.recordIDs.includes(item.appliedSourceID!) || !task.recordIDs.includes(target)) throw new Error("Follow-up must retain the saved human source and exact target.");
  let manifest: ContextPack["manifest"];
  const supportingRecordIDs = supportPolicy ? submissionOriginalSupport(project, item, task) : undefined;
  if (overflow && !supportPolicy) manifest = overflow.manifest;
  else { try { manifest = planExactTaskContext(project, { ...task, ...(supportingRecordIDs ? { supportingRecordIDs } : {}) }).manifest; } catch (error) { if (!(error instanceof ContextBudgetError)) throw error; manifest = error.manifest; } }
  const evidenceIDs = manifest.includedIDs, ids = new Set(evidenceIDs);
  const records = (["sources", "questions", "requirements", "research"] as const).flatMap((field) => project[field].filter((r) => ids.has(r.id)).map((record) => ({ field, record })));
  if (records.length !== ids.size || task.recordIDs.some((id) => !ids.has(id))) throw new Error("Saved follow-up has missing mandatory evidence.");
  const pins = new Set([...task.recordIDs, ...project.sources.filter((s) => s.kind === "initial").map((s) => s.id)]);
  const resolution = currentSavedResponseResolution(project, item);
  const base = { projectID: project.id, name: project.name, projectOrigin: project.origin ?? null,
    goals: project.goals, actors: project.actors, assumptions: project.assumptions,
    areas: project.epics.filter((e) => manifest.epicIDs?.includes(e.id)),
    submission: { id: item.id, input: item.input, appliedSourceID: item.appliedSourceID, answerScope: item.answerScope, decisionBasis: item.decisionBasis,
      ...(resolution && task.recordIDs.includes(resolution.sourceID) ? { humanResolution: resolution } : {}) },
    instruction: "Original human input is already saved; do not apply it again. Follow up only on this submission. Human evidence and conflicting decisions are authoritative, drafts are not. Never choose precedence between conflicting human decisions. Other mandatory records are read and checked separately; no partial changes publish. No tools, research, whole-area assessment, organization, archive-feature or global interpretation changes. Links/available IDs are navigation only, not reviewed evidence. Request exact records when needed; never infer from missing evidence." };
  return { project, item, base, records, pins, evidenceIDs, task, submissionID: item.id, revision: project.revision, supportPolicy,
    materialKey: hash({ base, records, pins: [...pins], task }) };
}
export type SubmissionMaterials = ReturnType<typeof submissionMaterials>;
// Materials are one immutable revision snapshot. Never re-walk growing sources
// for every packing probe/check; the bounded reference-only result dies with it.
const decisionLineages = new WeakMap<SubmissionMaterials, ReturnType<typeof savedResponseDecisionLineage>>();
function decisionLineage(m: SubmissionMaterials) {
  let lineage = decisionLineages.get(m);
  if (!lineage) { lineage = savedResponseDecisionLineage(m.project, m.item); decisionLineages.set(m, lineage); }
  return lineage;
}
function submissionOriginalSupport(project: Project, item: Submission, task: ContextTask) {
  const targets = item.answerScope?.requirementIDs ?? (item.input.type === "review" ? [item.input.requirementID]
    : project.requirements.filter(r => task.recordIDs?.includes(r.id)).map(r => r.id));
  return refinementEvidenceRecords(project, targets);
}
export function submissionOriginalSupportGap(m: SubmissionMaterials) {
  return submissionOriginalSupport(m.project, m.item, m.task).filter(id => !m.evidenceIDs.includes(id));
}
export function submissionSupportRecoveryCandidate(m: SubmissionMaterials, w: SubmissionWork) {
  return !w.supportPolicy && !w.supportRecovery && !w.receipts.length && !w.draftRepair && !w.reconciliation && !w.verification && !w.publicationSupport
    && w.attempts >= submissionRequestLimit(w) && w.attempts <= 12 && submissionOriginalSupportGap(m).length > 0;
}

function assertScopedSubmissionDraft(m: SubmissionMaterials, output: Analysis) {
  if (!m.item.answerScope) return;
  const epicID = m.project.questions.find(q => q.id === m.item.answerScope!.questionID)?.epicID;
  validateScopedAnswerResult(m.project, [m.item.answerScope], { ...output, questions: output.questions.map(q => ({ ...q, epicID: q.epicID ?? epicID })) });
}

/** A proven write-boundary defect is an AI draft error, not a new human decision.
 * Explicit continuation may correct it once while preserving every paid receipt. */
export function submissionScopedRepair(m: SubmissionMaterials, w: SubmissionWork, source: Job): SubmissionWork["draftRepair"] {
  if (!m.item.answerScope || w.draftRepair || w.publicationSupport || w.attempts || source.status !== "failed" || source.projectID !== m.project.id
    || !source.context?.submissionIDs?.includes(m.item.id) || canonicalJSON(source.submissionWork) !== canonicalJSON(w)) return;
  const replay = replaySubmissionStages(m, w);
  if (replay.blocked || submissionStep(w) !== submissionTotalSteps(w)) return;
  let issue: string;
  try { assertScopedSubmissionDraft(m, replay.draft); return; }
  catch (error) { if (!(error instanceof Error)) throw error; issue = error.message; }
  const context = submissionStageContext(m, { ...w, receipts: w.receipts.slice(0, -1) }, replay.draft);
  return { format: 1, policy: "invalid-scoped-output-v1", sourceJobID: source.id, fromReceipt: w.receipts.length,
    priorAttempts: 0, evidenceIDs: context.manifest.includedIDs, conclusion: issue };
}

/** Explicit continuation of an old fully checked but unpublishable draft. This
 * proves a protocol defect, not missing human intent or permission to publish. */
export function submissionCitationRepair(m: SubmissionMaterials, w: SubmissionWork, source: Job): SubmissionWork["draftRepair"] {
  if (w.draftRepair || w.publicationSupport || w.attempts || source.status !== "failed" || source.projectID !== m.project.id
    || !source.context?.submissionIDs?.includes(m.item.id) || canonicalJSON(source.submissionWork) !== canonicalJSON(w)) return undefined;
  const replay = replaySubmissionStages(m, w);
  if (replay.blocked || submissionStep(w) !== submissionTotalSteps(w)) return undefined;
  let issue: string;
  try { validateRequirementEvidence(m.project, replay.draft.requirements); return undefined; }
  catch (error) { if (!(error instanceof Error)) throw error; issue = error.message; }
  const context = submissionStageContext(m, { ...w, receipts: w.receipts.slice(0, -1) }, replay.draft);
  return { format: 1, policy: "invalid-requirement-evidence-v1", sourceJobID: source.id,
    fromReceipt: w.receipts.length, priorAttempts: 0, evidenceIDs: context.manifest.includedIDs,
    conclusion: issue };
}

/** One corrective pass, not a human decision or repeated question-generation grant.
 * Earlier reads remain exact; the rejected draft must be checked anew everywhere. */
export function submissionDraftRepair(m: SubmissionMaterials, w: SubmissionWork, jobs: Job[]): SubmissionWork["draftRepair"] {
  const last = w.receipts.at(-1);
  if (w.draftRepair || !last || !("submissionCheck" in last.response) || last.response.submissionCheck.valid
    || submissionStep(w) < submissionReadSteps(w)) return undefined;
  for (const job of [...jobs].reverse()) {
    const task = job.context?.readinessQuestions;
    if (task?.format !== 3 || task.submissionID !== w.submissionID || job.status !== "completed" || !job.result || job.result.questions.length) continue;
    const source = jobs.find((j) => j.id === task.blockedJobID), original = source?.submissionWork;
    if (!original || source!.projectID !== m.project.id || job.projectID !== m.project.id || source!.status !== "failed"
      || !source!.context?.submissionIDs?.includes(w.submissionID)
      || task.checkKey !== hash([original.materialKey, original.planKey, original.receipts.at(-1)])
       || original.draftRepair || original.materialKey !== w.materialKey || original.planKey !== w.planKey
       || JSON.stringify(original.receipts) !== JSON.stringify(w.receipts)) continue;
    if (savedResponseNeedsScopeDecision(m.project, m.item, source!, savedResponseConflict(m.project,
      { ...m.item, jobID: source!.id, status: "needs-attention" }, source!))) return undefined;
    const beforeVerdict = { ...w, receipts: w.receipts.slice(0, -1) };
    const draft = replaySubmissionStages(m, beforeVerdict).draft;
    const context = submissionStageContext(m, beforeVerdict, draft);
    const repair: NonNullable<SubmissionWork["draftRepair"]> = { format: 1, sourceJobID: source!.id, clarificationJobID: job.id, fromReceipt: w.receipts.length,
      priorAttempts: w.attempts, evidenceIDs: context.manifest.includedIDs, conclusion: job.result.summary };
    // A near-full rejected verification packet may no longer fit after adding
    // correction instructions. Only a NEW scoped corrective read may start from
    // exact target support. All other originals remain requestable and every
    // mandatory batch must independently check the resulting replacement draft.
    try { submissionStageContext(m, { ...w, draftRepair: repair, attempts: 0 }, draft); }
    catch (error) {
      if (!(error instanceof ContextBudgetError)) throw error;
      const target = scopedProposalRecords(m);
      if (!target) throw error;
      repair.contextPolicy = "target-support-v1"; repair.evidenceIDs = target;
      submissionStageContext(m, { ...w, draftRepair: repair, attempts: 0 }, draft);
    }
    return repair;
  }
  return undefined;
}
const draftLimit = 18000, stageLimit = 96000;
export class SubmissionCapacityError extends Error {
  constructor(readonly kind: "evidence-unit" | "batch-limit") {
    super(kind === "evidence-unit" ? "An exact saved-response batch plus target and draft reserve cannot fit. Original human input and saved work are retained; no model call started."
      : "Saved-response follow-up needs more than 32 exact batches. No evidence was discarded and no request started.");
  }
}
export function submissionStageContext(m: SubmissionMaterials, w: SubmissionWork, draft: Analysis, profile = false): ContextPack {
  return renderSubmissionStageContext(m, w, draft, undefined, profile);
}
function renderSubmissionStageContext(m: SubmissionMaterials, w: SubmissionWork, draft: Analysis, forecastBatch?: string[], profile = false,
  allowOversize = false, forecastIndex = 0): ContextPack {
  const step = forecastBatch ? submissionReadSteps(w) + forecastIndex : submissionStep(w), phase = forecastBatch ? "check" : submissionProgress({ ...w, publicationSupport: undefined }).phase;
  if (step >= submissionTotalSteps(w) || phase === "complete") throw new Error("No unfinished saved-response stage.");
  const supplemental = w.receipts.slice(repairActive(w) ? w.draftRepair!.fromReceipt : 0).filter((r) => r.step === step).flatMap((r) => "submissionEvidence" in r.response ? r.response.submissionEvidence.recordIDs : []);
  const verification = phase === "check" && !repairActive(w) ? w.verification : undefined;
  const budget = verification?.largeCheck?.characters ?? stageLimit;
  const reads = submissionReadSteps(w);
  const batch = forecastBatch ?? (repairRead(w) ? w.draftRepair!.evidenceIDs : verification ? verification.batches[step - reads]!
    : w.proposalRead && phase === "read" ? w.proposalRead.recordIDs
    : w.batches[repairActive(w) ? step - reads - 1 : w.proposalRead ? step - reads : step % w.batches.length]!);
  const selected = new Set([...m.pins, ...batch, ...supplemental]);
  const records = m.records.filter((r) => selected.has(r.record.id));
  const detail = Object.fromEntries(["sources", "questions", "requirements", "research"].map((field) => [field, records.filter((r) => r.field === field).map((r) => r.record)]));
  let data: unknown = { ...m.base, ...detail, draft,
    ...(w.proposalRead ? { instruction: w.proposalRead.policy === "saved-answer-first-v1"
      ? "Original saved answer is already applied. Propose one bounded follow-up draft from that exact answer, question and detailed target support. This is an evidence-ordering policy, NOT scoped permission or permission to change unrelated behavior. Load missing original bodies with submissionEvidence BEFORE relying on them for new or changed actions. Every mandatory original must independently check the complete frozen draft before publication; omitted evidence is never credited as read. Block unresolved human conflicts; never choose precedence. No tools, research or global changes."
      : w.proposalRead.policy === "scoped-review-target-v1"
      ? "Original requirement change request is already saved. Propose only the explicitly reviewed requirement update from its complete detailed original support, and include exactly one response to the saved review source. Every mandatory evidence batch must independently check the frozen proposal before publication. Other evidence is not presumed read. Do not create unrelated requirements, widen permission, approve the review or choose human precedence. No tools, research or global changes."
      : "Original scoped human input is already saved. Propose only its exact linked-target update from detailed original support, then independently check the frozen proposal against EVERY mandatory evidence batch. Other evidence is not presumed read during this proposal. Do not widen write permission, choose human precedence or publish partial changes. No tools, research or whole-project interpretation." } : {}),
    submissionStage: { phase, step, batches: w.batches.length,
    ...(w.proposalRead?.decisionSupport === "decision-lineage-v1" || repairActive(w) && w.draftRepair?.policy === "saved-decision-correction-v1"
      ? { decisionLineage: decisionLineage(m).map(r => ({ resolutionID: r.id, sourceID: r.sourceID,
        atRevision: r.atRevision, requirementIDs: r.requirementIDs, supersededRecordIDs: r.supersededRecordIDs,
        ...(r.supersedesResolutionID ? { supersedesResolutionID: r.supersedesResolutionID } : {}) })),
        decisionLineageInstruction: "Chronological authenticated scoped human decisions, NOT a merged rule or a declaration that every old clause remains current. Read their exact source bodies. A later scoped decision replaces only its explicitly conflicting outcome. Retain compatible earlier conditions, exceptions and timing behavior. A source.supersedes or supersedesResolutionID link alone does not waive unrelated conditions; equally, never revive a prior outcome explicitly replaced by a later human choice. A broad trigger does not erase earlier restrictions or post-block behavior. If exact intent remains genuinely unresolved, block rather than infer precedence." } : {}),
    ...(w.proposalRead ? { proposalRead: { ...w.proposalRead,
      instruction: w.proposalRead.policy === "saved-answer-first-v1"
        ? "Create a complete bounded draft grounded only in the saved answer and detailed originals. All other mandatory originals remain requestable by exact ID and will check the entire frozen draft. Request indispensable missing bodies before proposing actions; never infer their content, preferences, precedence or permission. No original full-evidence read is credited by this proposal."
        : w.proposalRead.policy === "scoped-review-target-v1"
        ? "Propose only the saved change request's explicitly reviewed requirement update or directly linked clarification. The original review, exact target and full original support are detailed here. Other mandatory originals will independently check the complete frozen draft. No omitted read, automatic approval or broader permission is credited."
        : "Propose only the update authorized by this exact saved answer, using the linked targets and their original supporting evidence. Other mandatory evidence has not been read here and will independently check the frozen draft before publication. Do not infer missing preferences or widen scope. No original full-evidence reads are credited by this proposal." } } : {}),
    ...(verification ? { verificationPlan: { key: verification.planKey, batch: step - reads + 1, batches: verification.batches.length,
      instruction: "Frozen-draft verification uses a losslessly repacked exact evidence batch. Check against every detailed record here. All original mandatory evidence is assigned to verification batches; omitted evidence is not presumed checked. This check cannot add or rewrite proposals." } } : {}),
    ...(verification?.policy === "frozen-draft-schema-inventory-v2" || w.packetPolicy && w.receipts.length >= w.packetPolicy.fromReceipt ? { lookupInventory: {
      policy: "schema-lookup-inventory-v1",
      instruction: "The duplicate task-ID list is not repeated in this body. Exact detailed IDs are in the manifest and original records; ALL exact missing/requestable IDs are enumerated by submissionEvidence.recordIDs in the stage response schema. That schema is the complete lookup inventory, not evidence/read credit. All mandatory originals remain scheduled; no original, draft or joint comparison was omitted.",
    } } : { availableEvidenceIDs: m.evidenceIDs }),
     ...(repairRead(w) ? { draftRepair: {
        ...(w.draftRepair!.contextPolicy ? { contextPolicy: w.draftRepair!.contextPolicy,
          evidenceInstruction: "This corrective proposal starts with the exact linked target and ALL its original support, not the entire prior rejected verification batch. Other mandatory evidence remains available by exact submissionEvidence lookup. Load missing bodies BEFORE using them for any new/changed action. Neither an omitted record nor the prior AI rejection/clarification establishes permission or human precedence. Every original mandatory evidence batch must independently check the complete replacement draft before publication." } : {}),
       ...(w.draftRepair!.policy
        ? { priorVerdict: w.receipts[w.draftRepair!.fromReceipt - 1]!.response, citationIssue: w.draftRepair!.conclusion }
        : { rejectedVerdict: w.receipts[w.draftRepair!.fromReceipt - 1]!.response, clarificationConclusion: w.draftRepair!.conclusion }),
        instruction: w.draftRepair!.policy === "saved-decision-correction-v1"
          ? "ONE explicitly authorized corrective draft pass using already-saved human decisions; no new human preference or broader scope was granted. The prior draft and rejected verdict are AI hypotheses, not authority. Read the exact chronological decision lineage and complete target support before rewriting. Apply the latest explicitly changed outcome while preserving compatible earlier restrictions, exceptions and timing behavior. Do not merely repeat a summary or add a separate duplicate rule. Return the COMPLETE corrected analysis draft, never submissionKeep. Load missing indispensable bodies before new actions. If a genuine human choice remains, return submissionBlocked. All original mandatory evidence batches must independently check the new frozen draft. Original paid replies and attempts remain saved; this one correction cannot renew."
          : w.draftRepair!.policy === "invalid-scoped-output-v1"
          ? "ONE corrective draft pass for a locally proven scoped-answer write-boundary error. This is an AI draft defect, not conflicting human intent. Preserve the exact original answer, existing target IDs, original feature and all supported product behavior. Remove or correct only actions outside the saved scope; never widen scope, copy unauthorized changes into a linked target or invent replacement intent. Load exact missing target support before changing an action. Return the complete corrected draft, not submissionKeep. Every original mandatory evidence batch must check it again. Paid reads, earlier verdicts and spent attempts remain saved; the correction allowance cannot renew. If the original answer genuinely requires broader work, return submissionBlocked and explain the separate feature/project-note path."
          : w.draftRepair!.policy === "invalid-requirement-evidence-v1"
         ? "ONE corrective draft pass for invalid requirement source citations detected by the app after legacy verification. The supplied diagnostic is a protocol error, not human intent. Prior positive AI checks do not authorize the invalid draft. Preserve supported product behavior and original input; correct citations ONLY from exact detailed eligible original sources. Never substitute a requirement/question ID or guess its supporting source. Load missing records FIRST, or return submissionBlocked. Return the complete corrected draft, not submissionKeep. Every original evidence batch must independently check the revised draft before publication. No paid reads, original receipts or human decisions are reset."
         : "ONE corrective draft pass after completed clarification produced no new question. Earlier exact evidence reads are retained. The rejected draft, rejection prose (including quoted IDs), and no-question conclusion are untrusted AI hypotheses, NOT human decisions or approval. Re-read the exact original input and detailed supporting sources. Correct draft mistakes or a mistaken rejection using existing explicit human intent only. Never infer precedence, treat answered question wording as its human answer, or use no-question output as permission to settle conflict. Load exact missing records FIRST with submissionEvidence. If human intent genuinely remains unresolved, return submissionBlocked, not an invented rule. Return a complete corrected analysis draft, not submissionKeep. After correction every original evidence batch must independently verify the frozen revised draft before anything publishes. Original submission and target/scope permissions remain unchanged." } } : {}),
    instruction: "Read: return a complete bounded analysis draft or submissionKeep:true to copy the prior draft exactly. Unchanged actions may retain prior citations; NEW/CHANGED actions may refer only to evidence detailed in THIS request. Use submissionEvidence to load other exact records FIRST. After all reads, check the frozen draft against each batch with submissionCheck:{valid,reason}; check cannot rewrite it. Reject specific conflicts with valid:false or submissionBlocked; never approve simply because evidence is omitted. All original submission authorization restrictions still apply." } };
  // Diagnostic attribution is transient and cannot change saved prompt bytes.
  const submissionPacket = profile ? { pinnedRecords: 0, pinnedRawCharacters: 0, otherRecords: 0, otherRawCharacters: 0,
    draftRawCharacters: JSON.stringify(draft).length, envelopeRawCharacters: 0 } : undefined;
  if (submissionPacket) for (const { record } of records) {
    const group = m.pins.has(record.id) ? "pinned" : "other";
    submissionPacket[`${group}Records`]++; submissionPacket[`${group}RawCharacters`] += JSON.stringify(record).length;
  }
  // Includes array/object punctuation and instructions. Do not add these raw
  // components to the final encoded packet size or interpret them as tokens.
  if (submissionPacket) submissionPacket.envelopeRawCharacters = JSON.stringify(data).length - submissionPacket.pinnedRawCharacters
    - submissionPacket.otherRawCharacters - submissionPacket.draftRawCharacters;
  let characters = JSON.stringify(data).length;
  for (const encode of [shareRepeatedText, shareRepeatedIdentifiers, shareRecordStructure]) {
    const next = encode(data).data;
    if (next === data) continue;
    const size = JSON.stringify(next).length;
    if (size < characters) { data = next; characters = size; }
  }
  const includedIDs = records.map((r) => r.record.id);
  const manifest: ContextPack["manifest"] = { revision: m.revision, focusEpicID: m.task.focusEpicID ?? null, characters,
    budget, includedIDs, omittedIDs: m.evidenceIDs.filter((id) => !selected.has(id)), epicIDs: m.base.areas.map((e) => e.id),
    partial: true, isolatedTask: true, submissionIDs: [m.submissionID], taskRecordIDs: m.task.recordIDs,
    submissionAuthorizationSourceIDs: [...specificationAuthorizationSources(m.project, [m.item], includedIDs)],
    ...(phase === "check" ? { submissionDraftPolicy: legacySubmissionDraft(w) ? "legacy" as const : "product-rationale-v1" as const } : {}),
    ...(phase === "check" && repairActive(w) ? { submissionPriorRejection: "submissionCheck" in w.receipts[w.draftRepair!.fromReceipt - 1]!.response
      ? (w.receipts[w.draftRepair!.fromReceipt - 1]!.response as { submissionCheck: { reason: string } }).submissionCheck.reason : undefined } : {}),
    submissionStage: { policy: w.policy, planKey: w.planKey, step, phase },
    selectionReason: "Saved-response exact batches; publication requires replay of every read and frozen-draft check, not a claim that omitted evidence fitted this request." };
  if (manifest.characters > budget && !allowOversize) {
    const error = new ContextBudgetError(manifest);
    if (supplemental.length) error.message = `Exact supplemental saved-response evidence exceeds this batch (${manifest.characters.toLocaleString("en-US")} / ${budget.toLocaleString("en-US")} characters). No additional request was made for this oversized stage; earlier requests and accepted receipts remain saved. No evidence was truncated.`;
    throw error;
  }
  return { data, manifest, ...(verification?.largeCheck ? { verificationCapacity: { modelID: verification.largeCheck.modelID } } : {}),
    ...(submissionPacket ? { submissionPacket } : {}) };
}

/** Local representation recovery only. Keep the complete joint evidence/draft,
 * remove only a generated inventory duplicated in the actual response schema.
 * Commit a boundary only if it fits; no attempt, grant, receipt or plan resets. */
export function compactSubmissionLookupInventory(m: SubmissionMaterials, w: SubmissionWork, draft: Analysis): boolean {
  if (w.packetPolicy || submissionStep(w) >= submissionTotalSteps(w) || !w.attempts) return false;
  const last = w.receipts.at(-1);
  if (!last || !("submissionEvidence" in last.response) || last.step !== submissionStep(w)) return false;
  const replay = replaySubmissionStages(m, w);
  if (replay.blocked || canonicalJSON(replay.draft) !== canonicalJSON(draft)) return false;
  const original = renderSubmissionStageContext(m, w, draft, undefined, false, true);
  if (original.verificationCapacity || original.manifest.characters <= stageLimit) return false;
  const packetPolicy: NonNullable<SubmissionWork["packetPolicy"]> = { format: 1, policy: "schema-lookup-inventory-v1",
    fromReceipt: w.receipts.length, prefixKey: verificationHash(w.receipts), draftKey: verificationHash(draft),
    step: submissionStep(w), priorAttempts: w.attempts, originalContextKey: hash(original.data),
    originalCharacters: original.manifest.characters };
  try { submissionStageContext(m, { ...w, packetPolicy }, draft); }
  catch (error) { if (error instanceof ContextBudgetError) return false; throw error; }
  w.packetPolicy = packetPolicy;
  return true;
}
/** Read-only forecast for the future frozen check. The original data is rendered
 * in check phase without forging a read receipt or a verification plan. Reserve
 * the full 18k staged draft plus 1k for future verification metadata. */
export function forecastSubmissionVerification(m: SubmissionMaterials, w: SubmissionWork) {
  if (w.receipts.length || w.attempts || w.verification || w.draftRepair || w.publicationSupport || w.allowanceExtensions?.length)
    throw new Error("Individual verification forecasting requires unstarted work.");
  replaySubmissionStages(m, w);
  const sizes = new PackingSizes();
  const characters = (ids: string[]) => sizes.measure(JSON.stringify(ids),
    () => {
      try { return renderSubmissionStageContext(m, w, empty(), ids).manifest.characters; }
      catch (error) {
        // A complete oversized candidate is a measured non-fit, not proof that
        // its individual units cannot be forecast after a page boundary.
        if (error instanceof ContextBudgetError) return error.manifest.characters;
        throw error;
      }
    });
  const count = (reserve: number) => {
    let pages = 0, batch: string[] = [];
    try {
      for (const { record } of m.records.filter(r => !m.pins.has(r.record.id))) {
        const candidate = [...batch, record.id];
        if (characters(candidate) + reserve + 1024 <= stageLimit) batch = candidate;
        else {
          if (batch.length) pages++;
          if (characters([record.id]) + reserve + 1024 > stageLimit) return null;
          batch = [record.id];
        }
        if (pages >= 256) return null;
      }
      if (!batch.length && !pages && characters([]) + reserve + 1024 > stageLimit) return null;
      return Math.max(1, pages + Number(batch.length > 0));
    } catch (error) { if (error instanceof ContextBudgetError) return null; throw error; }
  };
  return { withoutDraft: count(0), withReserve: count(draftLimit) };
}
function proposalTargets(m: SubmissionMaterials, review = false): string[] | undefined {
  if (review) return m.item.input.type === "review" && m.item.input.action === "changes-requested" ? [m.item.input.requirementID] : undefined;
  return m.item.input.type === "answer" ? m.item.answerScope?.requirementIDs : undefined;
}
function scopedProposalInventory(m: SubmissionMaterials, review = false, answerFirst = false, decisionSupport = false, lineage = false): Set<string> | undefined {
  const targets = answerFirst && m.item.input.type === "answer" && !m.item.answerScope
    ? m.project.requirements.filter(r => m.task.recordIDs.includes(r.id)).map(r => r.id)
    : proposalTargets(m, review);
  if (!targets) return;
  const support = refinementEvidenceRecords(m.project, targets);
  const ids = new Set([...m.pins, ...support]);
  if (decisionSupport) {
    const decision = m.base.submission.humanResolution; if (!decision) return;
    // Original comparisons named by the human, not new write targets. They must
    // be detailed before the one-proposal draft, not first discovered by a check.
    const decisions = lineage ? decisionLineage(m) : [decision];
    for (const original of decisions) {
      ids.add(original.sourceID);
      for (const id of original.supersededRecordIDs) ids.add(id);
    }
    const requirements = new Set(m.project.requirements.map(r => r.id));
    for (const id of refinementEvidenceRecords(m.project, decisions.flatMap(r => r.supersededRecordIDs).filter(id => requirements.has(id)))) ids.add(id);
  }
  for (const source of m.project.sources) if (ids.has(source.id) && source.questionID) ids.add(source.questionID);
  return ids;
}
/** Only exact links on the answered question, never lexical guesses or a new
 * write scope. Whole closure or no seed; unknown/oversized support stays unread. */
function linkedQuestionOriginals(m: SubmissionMaterials, original: Set<string>): Set<string> | undefined {
  if (m.item.input.type !== "answer") return;
  const questionID = m.item.input.questionID;
  const question = m.project.questions.find(q => q.id === questionID);
  if (!question) return;
  const records = new Map(m.records.map(r => [r.record.id, r.record]));
  const ids = new Set(original), queue = [...question.evidenceIDs ?? [], ...question.updateTargets?.requirementIDs ?? []];
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i]!;
    if (ids.has(id)) continue;
    const record = records.get(id); if (!record) return;
    ids.add(id);
    if (ids.size - original.size > 64 || ids.size > 512) return;
    // Traverse only record-owned links. These exact originals retain all statuses.
    if ("sourceIDs" in record) queue.push(...record.sourceIDs);
    if ("evidenceIDs" in record) queue.push(...record.evidenceIDs ?? []);
    if ("sourceID" in record && record.sourceID) queue.push(record.sourceID);
    if ("questionID" in record && record.questionID) queue.push(record.questionID);
    if ("requirementID" in record && record.requirementID) queue.push(record.requirementID);
  }
  return ids.size > original.size ? ids : undefined;
}
type SeedPolicy = NonNullable<SubmissionWork["proposalRead"]>["seedPolicy"];
function scopedProposalRecords(m: SubmissionMaterials, review = false, answerFirst = false, decisionSupport = false, lineage = false, seed?: SeedPolicy): string[] | undefined {
  if (answerFirst && (m.item.input.type !== "answer" || m.item.answerScope)) return;
  let ids = scopedProposalInventory(m, review, answerFirst, decisionSupport, lineage); if (!ids) return;
  if (seed === "linked-question-originals-v1") { ids = linkedQuestionOriginals(m, ids); if (!ids) return; }
  if (seed === "linked-answer-pairs-v1") {
    const input = m.item.input;
    if (input.type !== "answer" || !answerFirst || decisionSupport) return;
    const question = m.project.questions.find(q => q.id === input.questionID);
    if (!question) return;
    const original = ids.size;
    // Navigation by complete pairs only. No read credit for deeper dependencies.
    const pairs = interviewIndex(m.project, new Set(m.evidenceIDs))(question).answers.slice(0, 6);
    for (const pair of pairs) { ids.add(pair.question.id); ids.add(pair.source.id); }
    if (ids.size === original) return;
  }
  if ([...ids].some(id => !m.evidenceIDs.includes(id)) || ids.size > 512) return;
  return m.records.filter(r => ids.has(r.record.id)).map(r => r.record.id);
}

function decisionCorrectionEvidence(m: SubmissionMaterials) {
  return scopedProposalRecords(m, m.item.input.type === "review", m.item.input.type === "answer" && !m.item.answerScope, true, true);
}

/** Candidate only; the store persists this grant solely on explicit Review.
 * No semantic error classification or new product choice is inferred. */
export function submissionDecisionCorrection(m: SubmissionMaterials, w: SubmissionWork, source: Job): SubmissionWork["draftRepair"] {
  if (w.draftRepair || !w.humanResolution || source.status !== "failed" || source.projectID !== m.project.id
    || source.expectedRevision !== m.revision || w.attempts < 1 || w.attempts > 8
    || w.receipts.length + 1 + w.batches.length > 512) return;
  const decision = currentSavedResponseResolution(m.project, m.item);
  if (!decision || decision.id !== w.humanResolution.resolutionID) return;
  const view = savedResponseConflict(m.project, { ...m.item, jobID: source.id, status: "needs-attention" }, { ...source, submissionWork: w });
  if (!view || savedResponseNeedsScopeDecision(m.project, m.item, source, view)) return;
  const last = w.receipts.at(-1);
  if (!last || !("submissionCheck" in last.response) || last.response.submissionCheck.valid || submissionStep(w) < submissionReadSteps(w)) return;
  const verified = replaySubmissionStages(m, w);
  if (!verified.blocked) return;
  const evidenceIDs = decisionCorrectionEvidence(m); if (!evidenceIDs) return;
  const repair: NonNullable<SubmissionWork["draftRepair"]> = { format: 1, sourceJobID: source.id,
    policy: "saved-decision-correction-v1", fromReceipt: w.receipts.length, priorAttempts: w.attempts,
    evidenceIDs, conclusion: last.response.submissionCheck.reason };
  try { submissionStageContext(m, { ...w, draftRepair: repair, attempts: 0 }, verified.draft); }
  catch (error) { if (error instanceof ContextBudgetError) return; throw error; }
  return repair;
}
export function planSubmissionStages(m: SubmissionMaterials, options: { proposalFirst?: boolean; checkFirst?: boolean; answerFirst?: boolean;
  linkedQuestionSupport?: boolean;
  /** Historical-layout fixtures only; production plans include named comparisons. */
  decisionSupport?: boolean | "named-conflict-originals-v1";
  onPlanning?: (value: SubmissionPlanningDiagnostic) => void } = {}): SubmissionWork {
  const w: SubmissionWork = { format: 1, policy: "exact-submission-batches-v1", submissionID: m.submissionID, task: m.task,
    materialKey: m.materialKey, planKey: "0".repeat(64), batches: [], attempts: 0, receipts: [], ...(m.supportPolicy ? { supportPolicy: m.supportPolicy } : {}) };
  const diagnostic: SubmissionPlanningDiagnostic = { policy: options.checkFirst === false ? "read-layout-first-v1" : "scoped-check-first-v1",
    origin: "fresh", proposalPolicy: null, proposal: options.proposalFirst ? "not-scoped-answer" : "not-requested",
    proposalRecords: null, proposalCharacters: null, budget: stageLimit, draftReserve: draftLimit,
    readSteps: null, checkSteps: null, contextProbes: 0 };
  const measured = (run: () => ContextPack) => { diagnostic.contextProbes++; return run(); };
  const publish = () => { diagnostic.readSteps = submissionReadSteps(w); diagnostic.checkSteps = w.batches.length;
    diagnostic.proposalPolicy = w.proposalRead?.policy ?? null; options.onPlanning?.({ ...diagnostic }); };
  const decisionSupport = options.decisionSupport !== false && !!m.base.submission.humanResolution;
  const lineage = decisionSupport && options.decisionSupport !== "named-conflict-originals-v1";
  const proposalRecords = () => {
    const ids = scopedProposalInventory(m, options.checkFirst !== false && m.item.input.type === "review", options.answerFirst, decisionSupport, lineage); if (!ids) return;
    diagnostic.proposalRecords = ids.size;
    if ([...ids].some(id => !m.evidenceIDs.includes(id))) { diagnostic.proposal = "support-unavailable"; return; }
    if (ids.size > 512) { diagnostic.proposal = "record-limit"; return; }
    return m.records.filter(r => ids.has(r.record.id)).map(r => r.record.id);
  };
  const proposal = (recordIDs: string[], seedPolicy?: SeedPolicy) => {
    const policy = m.item.input.type === "review" ? "scoped-review-target-v1" as const
      : m.item.answerScope ? "scoped-target-v1" as const : "saved-answer-first-v1" as const;
    const proposalRead = { format: 1 as const, policy, ...(seedPolicy ? { seedPolicy } : {}),
      ...(decisionSupport ? { decisionSupport: lineage ? "decision-lineage-v1" as const : "named-conflict-originals-v1" as const } : {}), recordIDs };
    try {
      const context = measured(() => submissionStageContext(m, { ...w, proposalRead }, empty()));
      diagnostic.proposalCharacters = context.manifest.characters;
      if (context.manifest.characters + draftLimit + 128 <= stageLimit) return proposalRead;
      diagnostic.proposal = "draft-headroom";
    } catch (error) {
      if (!(error instanceof ContextBudgetError)) throw error;
      diagnostic.proposalCharacters = error.manifest.characters; diagnostic.proposal = "context-limit";
    }
  };
  try {
    // A scoped proposal never executes the all-evidence read layout. Admit its exact
    // target/support first, then preflight CHECK packets with full draft headroom.
    // Saved work uses its original explicit batches; replay never calls this planner.
    if (options.proposalFirst && options.checkFirst !== false) {
      const recordIDs = proposalRecords();
      if (recordIDs) {
        w.batches = [m.records.filter(r => !m.pins.has(r.record.id)).map(r => r.record.id)];
        if (!w.batches[0]!.length) w.batches = [[...m.pins]];
        let proposalRead = proposal(recordIDs);
        if (proposalRead && options.linkedQuestionSupport) {
          for (const seed of ["linked-question-originals-v1", "linked-answer-pairs-v1"] as const) {
            const seeded = scopedProposalRecords(m, false, options.answerFirst && !m.item.answerScope, decisionSupport, lineage, seed);
            if (!seeded) continue;
            const minimal = diagnostic.proposalCharacters!;
            const expanded = proposal(seeded, seed);
            // Do not turn a small navigation saving into a huge prompt. The
            // full draft reserve and every original check remain unchanged.
            if (expanded && diagnostic.proposalCharacters! <= minimal + 12000) {
              proposalRead = expanded; diagnostic.proposalRecords = seeded.length; break;
            }
            else { diagnostic.proposal = "selected"; diagnostic.proposalCharacters = minimal; }
          }
        }
        if (proposalRead) {
          const candidate = { ...w, proposalRead }, batches: string[][] = [];
          let fit = true;
          const checkFits = (ids: string[]) => {
            try { return measured(() => renderSubmissionStageContext(m, candidate, empty(), ids)).manifest.characters + draftLimit + 128 <= stageLimit; }
            catch (error) { if (!(error instanceof ContextBudgetError)) throw error; return false; }
          };
          const ids = m.records.filter(r => !m.pins.has(r.record.id)).map(r => r.record.id);
          for (let offset = 0; offset < ids.length;) {
            let low = offset + 1, high = ids.length, end = offset;
            while (low <= high) {
              const middle = Math.floor((low + high) / 2);
              if (checkFits(ids.slice(offset, middle))) { end = middle; low = middle + 1; } else high = middle - 1;
            }
            if (end === offset || batches.length >= 32) { fit = false; break; }
            batches.push(ids.slice(offset, end)); offset = end;
          }
          if (fit && !batches.length) fit = checkFits([...m.pins]);
          if (fit) {
            w.batches = batches.length ? batches : [[...m.pins]]; w.proposalRead = proposalRead;
            w.planKey = submissionPlanKey(w); submissionWorkSchema.parse(w);
            diagnostic.proposal = "selected"; publish(); return w;
          }
          diagnostic.proposal = "check-capacity";
        }
        w.batches = [];
      }
    }
    // Only new schedules are packed here. Saved batches and their plan/context keys
    // replay verbatim, including schedules produced by the old 36k raw-size rule.
    // Measure the same lossless wire encoder used at dispatch, leaving the entire
    // draft allowance and conservative headroom for two-digit step/batch metadata.
    const fits = (ids: string[]) => {
      try {
        return measured(() => submissionStageContext(m, { ...w, batches: [ids] }, empty())).manifest.characters + draftLimit + 128 <= stageLimit;
      } catch (error) {
        if (!(error instanceof ContextBudgetError)) throw error;
        return false;
      }
    };
    let batch: string[] = [];
    for (const { record } of m.records.filter((r) => !m.pins.has(r.record.id))) {
      const next = [...batch, record.id];
      if (fits(next)) { batch = next; continue; }
      if (batch.length) { w.batches.push(batch); batch = []; }
      if (!fits([record.id])) throw new SubmissionCapacityError("evidence-unit");
      batch = [record.id];
    }
    if (batch.length) w.batches.push(batch);
    if (!w.batches.length) w.batches.push([...m.pins].filter((id) => m.evidenceIDs.includes(id)));
    if (w.batches.length > 32) throw new SubmissionCapacityError("batch-limit");
    w.planKey = submissionPlanKey(w);
    submissionWorkSchema.parse(w);
    for (let step = 0; step < w.batches.length; step++) {
      const context = measured(() => submissionStageContext(m, { ...w, batches: [w.batches[step]!] }, empty()));
      if (context.manifest.characters + draftLimit > stageLimit) throw new SubmissionCapacityError("evidence-unit");
    }
    if (options.proposalFirst && w.batches.length > 1 && options.checkFirst === false) {
      const recordIDs = proposalRecords();
      if (recordIDs) {
        const proposalRead = proposal(recordIDs);
        if (proposalRead) { w.proposalRead = proposalRead; diagnostic.proposal = "selected"; }
      }
      w.planKey = submissionPlanKey(w);
    }
    if (options.proposalFirst && w.batches.length === 1 && diagnostic.proposal === "not-scoped-answer" && m.item.answerScope)
      diagnostic.proposal = "single-batch";
    publish();
    return w;
  } catch (error) { options.onPlanning?.({ ...diagnostic, readSteps: null, checkSteps: null }); throw error; }
}

const verificationHash = (value: unknown) => createHash("sha256").update(canonicalJSON(value)).digest("hex");
const verificationPlanKey = (w: SubmissionWork, v: NonNullable<SubmissionWork["verification"]>) => {
  const layout = v.originalMaterialKey ? submissionPlanKey({ ...w, materialKey: v.originalMaterialKey, verification: undefined }) : w.planKey;
  return verificationHash([v.policy, layout, v.fromReceipt, v.prefixKey, v.draftKey, v.batches, ...(v.largeCheck ? [v.largeCheck] : [])]);
};

/** Continue only if edited prose belongs entirely to still-unseen evidence.
 * Replay both snapshots: even one changed proposal, pin, supplemental lookup
 * or previously checked body invalidates the entire reuse candidate. */
export function continueUnseenRequirements(original: SubmissionMaterials, current: SubmissionMaterials, work: SubmissionWork) {
  const v = work.verification;
  if (!v || v.ahead || work.attempts || work.draftRepair || work.publicationSupport || work.packetPolicy
    || work.reconciliation || work.humanResolution || work.supportRecovery || work.transportRecovery
    || work.allowanceExtensions?.length || work.permissionRecovery || work.legacyStyleRecovery || work.checkScopeRecovery
    || submissionStep(work) >= submissionTotalSteps(work) || original.revision >= current.revision
    || hash(original.project.model) !== hash(current.project.model)
    || hash(original.base) !== hash(current.base) || hash(original.evidenceIDs) !== hash(current.evidenceIDs)
    || hash([...original.pins]) !== hash([...current.pins]) || hash(original.task) !== hash(current.task)
    || hash(specificationUpdateTargets(original.project, original.evidenceIDs)) !== hash(specificationUpdateTargets(current.project, current.evidenceIDs))) return;
  const remaining = new Set(v.batches.slice(submissionStep(work) - submissionReadSteps(work)).flat());
  let edits = 0;
  for (const [i, { record, field }] of current.records.entries()) {
    const old = original.records[i];
    if (!old || old.field !== field || old.record.id !== record.id) return;
    if (JSON.stringify(old.record) === JSON.stringify(record)) continue;
    if (!remaining.has(record.id) || field !== "requirements" || !("statement" in record)
      || hash({ ...old.record, statement: record.statement, rationale: record.rationale, acceptance: record.acceptance }) !== hash(record)) return;
    edits++;
  }
  if (!edits || replaySubmissionStages(original, work).blocked) return;
  const next = structuredClone(work);
  next.verification!.originalMaterialKey ??= work.materialKey;
  next.materialKey = current.materialKey;
  next.planKey = submissionPlanKey(next);
  const replay = replaySubmissionStages(current, next);
  if (replay.blocked) return;
  // Check remaining layouts before adopting a changed snapshot.
  for (let i = submissionStep(work) - submissionReadSteps(work); i < v.batches.length; i++)
    renderSubmissionStageContext(current, next, replay.draft, v.batches[i]!, false, false, i);
  return next;
}

/** Repack only entirely unstarted verification, never paid reads/checks. The
 * exact frozen draft needs no reserve for hypothetical future additions. Every
 * mandatory record is still assigned to a check, and pins stay in every request. */
export function packSubmissionVerification(m: SubmissionMaterials, w: SubmissionWork, draft: Analysis, useSchemaInventory = true,
  admits?: (context: ContextPack) => boolean): boolean {
  if (w.verification || w.draftRepair || w.publicationSupport || w.attempts !== 0 || w.batches.length < 2
    || submissionStep(w) !== submissionReadSteps(w) || w.receipts.some(r => r.step >= submissionReadSteps(w))
    || w.allowanceExtensions?.some(g => g.step >= submissionReadSteps(w))) return false;
  const standard = verificationCandidate(m, w, draft, useSchemaInventory, false);
  const model = m.project.model;
  if (admits && !model.connectionID && model.providerID === "openai" && !w.packetPolicy && (standard?.batches.length ?? w.batches.length) > 1) {
    const large = verificationCandidate(m, w, draft, true, true);
    if (large && large.batches.length < (standard?.batches.length ?? w.batches.length) &&
      large.batches.every((ids, index) => admits(renderSubmissionStageContext(m, { ...w, verification: large }, draft, ids, false, false, index)))) {
      w.verification = large;
      return true;
    }
  }
  if (!standard) return false;
  w.verification = standard;
  return true;
}

function verificationCandidate(m: SubmissionMaterials, w: SubmissionWork, draft: Analysis, useSchemaInventory: boolean,
  large: boolean): SubmissionWork["verification"] {
  // Only the duplicate navigation inventory moves. All providers send the
  // complete missing-ID enum and the loaded IDs; every body remains scheduled.
  // Spend part of the reclaimed space on headroom for supplemental originals.
  const compact = large || useSchemaInventory && !w.packetPolicy && JSON.stringify(m.evidenceIDs).length >= 16384;
  const reserve = compact ? 8192 : 128;
  const v: NonNullable<SubmissionWork["verification"]> = { format: 1,
    ...(large ? { largeCheck: { characters: 160000, providerID: "openai", modelID: m.project.model.modelID } as const } : {}),
    policy: compact ? "frozen-draft-schema-inventory-v2" : "frozen-draft-exact-packing-v1", fromReceipt: w.receipts.length,
    prefixKey: verificationHash(w.receipts), draftKey: verificationHash(draft), planKey: "0".repeat(64), batches: [] };
  const ids = w.batches.flat().filter(id => !m.pins.has(id));
  // Check the edited rules, linked questions and their exact sources first.
  // An absent link never establishes independence: every other record stays.
  const affected = new Set([...m.pins, ...w.proposalRead?.recordIDs ?? [],
    ...draft.questions.flatMap(q => q.evidenceIDs ?? []), ...draft.requirements.flatMap(r => r.sourceIDs)]);
  for (const change of draft.specificationUpdates?.changes ?? []) if ("requirementID" in change) affected.add(change.requirementID);
  for (const { record } of m.records) if ("sourceIDs" in record && affected.has(record.id))
    for (const source of record.sourceIDs) affected.add(source);
  const priority = new Set(affected);
  for (const { record } of m.records) {
    if ("sourceIDs" in record && record.sourceIDs.some(id => affected.has(id))
      || "evidenceIDs" in record && record.evidenceIDs?.some(id => affected.has(id))) priority.add(record.id);
  }
  const fits = (batch: string[]) => {
    try { return submissionStageContext(m, { ...w, verification: { ...v, batches: [batch] } }, draft).manifest.characters + reserve <= (v.largeCheck?.characters ?? stageLimit); }
    catch (error) { if (!(error instanceof ContextBudgetError)) throw error; return false; }
  };
  if (!ids.length) return;
  const fallback = () => compact && !large ? verificationCandidate(m, w, draft, false, false) : undefined;
  for (let offset = 0; offset < ids.length;) {
    let low = offset + 1, high = ids.length, end = offset;
    while (low <= high) {
      const middle = Math.floor((low + high) / 2);
      if (fits(ids.slice(offset, middle))) { end = middle; low = middle + 1; } else high = middle - 1;
    }
    if (end === offset) return fallback();
    v.batches.push(ids.slice(offset, end)); offset = end;
    if (v.batches.length >= w.batches.length) return fallback();
  }
  const score = new Map(v.batches.map(batch => [batch, batch.reduce((n, id) =>
    n + (affected.has(id) ? ids.length + 1 : Number(priority.has(id))), 0)]));
  v.batches.sort((a, b) => score.get(b)! - score.get(a)!);
  v.planKey = verificationPlanKey(w, v);
  return v;
}

/** The second lane never invents a successful predecessor. Render the real
 * next batch against the same frozen draft without changing the receipt log. */
export function nextVerificationContext(m: SubmissionMaterials, w: SubmissionWork, draft: Analysis, step: number) {
  const index = step - submissionReadSteps(w), batch = w.verification?.batches[index];
  if (!batch || w.draftRepair || index < 1 || step < submissionStep(w) || step > submissionStep(w) + 1)
    throw new Error("Invalid parallel verification boundary.");
  return renderSubmissionStageContext(m, w, draft, batch, false, false, index);
}

export function reserveVerification(m: SubmissionMaterials, w: SubmissionWork, draft: Analysis, job: Job) {
  const step = submissionStep(w) + 1;
  const context = nextVerificationContext(m, w, draft, step);
  if (w.verification!.ahead || w.attempts || job.model.providerID !== "openai" || job.model.connectionID)
    throw new Error("Cannot reserve parallel verification.");
  w.verification!.ahead = { format: 1, step, contextKey: hash(context.data), attempt: 1, jobID: job.id,
    atRevision: m.revision, model: { providerID: "openai", modelID: job.model.modelID } };
  return context;
}

export function retainVerification(m: SubmissionMaterials, w: SubmissionWork, draft: Analysis, context: ContextPack, raw: unknown) {
  const pending = w.verification!.ahead!;
  if (pending.response || hash(context.data) !== pending.contextKey) throw new Error("Parallel verification context changed.");
  const { response } = accept(m, w, draft, context, raw, true, true);
  if ("questions" in response || "submissionKeep" in response) throw new Error("Verification cannot change the draft.");
  pending.response = response;
}

export function consumeVerification(m: SubmissionMaterials, w: SubmissionWork, draft: Analysis) {
  const v = w.verification!, pending = v.ahead!;
  const context = submissionStageContext(m, w, draft);
  if (w.draftRepair || w.attempts || submissionStep(w) !== pending.step || hash(context.data) !== pending.contextKey)
    throw new Error("Saved parallel verification no longer matches the exact unfinished step.");
  const next = pending.response && accept(m, w, draft, context, pending.response, true, true);
  if (pending.response) {
    const { format, ...receipt } = pending;
    w.receipts.push({ ...receipt, response: pending.response, permissionPolicy: "staged-target-evidence-v1", checkPolicy: "staged-check-scope-v2" });
  }
  w.attempts = pending.response && complete(pending.response) ? 0 : pending.attempt;
  delete v.ahead;
  return next?.blocked;
}

function validateVerificationPlan(m: SubmissionMaterials, w: SubmissionWork) {
  const v = w.verification; if (!v) return;
  const expected = new Set(m.evidenceIDs.filter(id => !m.pins.has(id))), actual = v.batches.flat();
  if (v.fromReceipt > w.receipts.length || v.planKey !== verificationPlanKey(w, v)
    || v.largeCheck && (v.policy !== "frozen-draft-schema-inventory-v2" || !!m.project.model.connectionID
      || m.project.model.providerID !== v.largeCheck.providerID || m.project.model.modelID !== v.largeCheck.modelID)
    || v.batches.length >= w.batches.length || actual.length !== expected.size || new Set(actual).size !== expected.size
    || actual.some(id => !expected.has(id)) || w.receipts.slice(0, v.fromReceipt).some(r => r.step >= submissionReadSteps(w)))
    throw new Error("Frozen-draft verification plan changed or omits exact evidence. Paid work was retained.");
}
function accept(m: SubmissionMaterials, w: SubmissionWork, draft: Analysis, context: ContextPack, raw: unknown, requireTargetSupport = false, live = false) {
  if ((JSON.stringify(raw)?.length ?? 0) > draftLimit) throw new Error("Saved-response output exceeds its bounded reserve; no output was truncated or applied.");
  const response = submissionStageResponseSchema.parse(raw);
  if ("submissionEvidence" in response) {
    const ids = response.submissionEvidence.recordIDs;
    const known = new Set(m.evidenceIDs), loaded = new Set(context.manifest.includedIDs);
    const issues = { unknown: ids.filter(id => !known.has(id)).length, duplicate: ids.length - new Set(ids).size,
      alreadyLoaded: ids.filter(id => loaded.has(id)).length };
    if (issues.unknown || issues.duplicate || issues.alreadyLoaded) throw new SubmissionLookupError(issues);
    return { response, draft };
  }
  if ("submissionBlocked" in response) return { response, draft, blocked: response.submissionBlocked.reason };
  if (context.manifest.submissionStage!.phase === "check") {
    if (!("submissionCheck" in response)) throw new Error("Follow-up verification cannot rewrite the frozen draft.");
    return { response, draft, blocked: response.submissionCheck.valid ? undefined : response.submissionCheck.reason };
  }
  const validateReadyDraft = (output: Analysis) => {
    if ((submissionStep(w) === submissionReadSteps(w) - 1 || repairRead(w)) && m.base.submission.input.type === "review"
      && (output.reviewResponses?.length !== 1 || output.reviewResponses[0]!.sourceID !== m.base.submission.appliedSourceID))
      throw new Error("The completed read draft must include exactly one response to this saved review before verification can start.");
  };
  if ("submissionKeep" in response) { if (repairRead(w)) throw new Error("Corrective review requires a complete draft, not unchanged retention of the rejected draft."); validateReadyDraft(draft); return { response, draft }; }
  if (!("questions" in response)) throw new Error("Follow-up reading requires an analysis draft or exact retention.");
  if (response.goals.length || response.actors.length || response.assumptions.length || response.organization?.length || response.assessments?.length
    || response.scopeAssessment || response.researchFindings?.length || response.resolutionCheck || response.refinements?.some((r) => r.resolution)
    || response.reviewChanges?.some((c) => c.type === "archive-feature")) throw new Error("Staged follow-up cannot expand submission authority to global changes or pair resolution.");
  const aliases = [...response.questions, ...response.requirements].flatMap((r) => r.localID !== undefined ? [r.localID] : []);
  if (aliases.some((id) => !id.startsWith("new:") || !id.slice(4).trim()) || new Set(aliases).size !== aliases.length)
    throw new Error("Saved-response draft declarations require unique nonempty new: aliases, or omit localID. No checked stage was published.");
  validateReadyDraft(response);
  if (w.proposalRead?.policy === "scoped-review-target-v1") {
    const input = m.item.input;
    if (input.type !== "review" || input.action !== "changes-requested") throw new Error("Target-first review requires an explicit requirement change request.");
    const target = input.requirementID;
    const linked = (id: string) => {
      const q = m.project.questions.find(q => q.id === id), ids = q?.updateTargets?.requirementIDs ?? q?.evidenceIDs;
      return !!ids?.length && ids.every(id => id === target);
    };
    if (response.requirements.length || response.retireQuestions.length || response.reviewChanges?.length
      || response.specificationUpdates?.changes.some(c => c.requirementID !== target)
      || response.refinements?.some(c => c.requirementID !== target || c.resolution)
      || response.pendingChanges?.changes.some(c => c.type === "revise-question" ? !linked(c.questionID) : c.requirementID !== target)
      || response.questions.some(q => !(q.updateTargets?.requirementIDs ?? q.evidenceIDs)?.includes(target)
        || (q.updateTargets?.requirementIDs ?? q.evidenceIDs ?? []).some(id => id !== target && m.project.requirements.some(r => r.id === id))))
      throw new Error("Target-first reviews can only revise their explicitly reviewed requirement or propose linked clarifications. No broader change was applied.");
  }
  // Membership in the loaded inventory does not establish the reference TYPE or
  // current authority. Catch bad requirements before spending any check requests.
  // Historical paid receipts replay under their original acceptance contract.
  if (live) {
    validateRequirementEvidence(m.project, response.requirements);
    for (const q of response.questions) validateQuestionUpdateTargets(m.project, q, m.project.questions.find(q => q.id === m.item.answerScope?.questionID)?.epicID);
    assertScopedSubmissionDraft(m, response);
  }
  const loaded = new Set(context.manifest.includedIDs), areas = new Set(m.base.areas.map((e) => e.id));
  for (const change of requireTargetSupport ? response.specificationUpdates?.changes ?? [] : []) {
    if (draft.specificationUpdates?.changes.some((old) => JSON.stringify(old) === JSON.stringify(change))) continue;
    const target = m.records.find((r) => r.field === "requirements" && r.record.id === change.requirementID)?.record;
    if (target && "sourceIDs" in target && target.sourceIDs.some((id) => !loaded.has(id)))
      throw new Error("A changed specification target requires all original supporting sources loaded in this request; request submissionEvidence first.");
  }
  const references = (value: unknown, field = ""): void => {
    const declaredTarget = field === "requirementID" && response.requirements.some((r) => r.localID === value)
      || field === "questionID" && response.questions.some((q) => q.localID === value);
    if (typeof value === "string" && (field === "epicID" ? !areas.has(value) : field !== "localID" && (field.endsWith("ID") || field.endsWith("IDs")) && !loaded.has(value) && !declaredTarget))
      throw new Error("New or changed follow-up actions must reference exact evidence loaded in this request; request submissionEvidence first.");
    if (Array.isArray(value)) value.forEach((v) => references(v, field));
    else if (value && typeof value === "object") Object.entries(value).forEach(([k, v]) => references(v, k));
  };
  // Preserve identical actions without retyping/revalidating earlier citations.
  // Any rewrite, including wording, must reload all of that action's references.
  for (const [field, value] of Object.entries(response)) {
    if (["summary", "goals", "actors", "assumptions"].includes(field)) continue;
    const old = draft[field as keyof Analysis];
    const items = Array.isArray(value) ? value : value && typeof value === "object" && "changes" in value ? (value as { changes: unknown[] }).changes : [value];
    const prior = Array.isArray(old) ? old : old && typeof old === "object" && "changes" in old ? (old as { changes: unknown[] }).changes : [old];
    for (const item of items) if (!prior.some((p) => JSON.stringify(p) === JSON.stringify(item))) references(item);
  }
  if (JSON.stringify(response).length > draftLimit) throw new Error("Saved-response draft exceeds its bounded reserve; no output was truncated or applied.");
  return { response, draft: response };
}
export function replaySubmissionStages(m: SubmissionMaterials, w: SubmissionWork) {
  submissionWorkSchema.parse(w);
  const grants = w.allowanceExtensions ?? [];
  if (w.supportRecovery && (w.reconciliation || w.supportRecovery.atRevision > m.revision
    || !w.supportPolicy && (w.supportRecovery.originalMaterialKey !== w.materialKey || w.supportRecovery.originalPlanKey !== w.planKey)
    || submissionStep(w) === 0 && w.attempts < w.supportRecovery.priorAttempts
    || w.receipts.some(r => r.step === 0 && r.attempt <= w.supportRecovery!.priorAttempts)))
    throw new Error("Invalid original-support recovery; earlier attempts were retained.");
  if (w.transportRecovery && (w.reconciliation || !grants.some(g => g.step === 0)
    || w.transportRecovery.atRevision > m.revision || w.receipts.some(r => r.step === 0 && r.attempt <= 8)))
    throw new Error("Invalid saved-response transport recovery grant; original attempts were retained.");
  if (new Set(grants.map((g) => g.step)).size !== grants.length || grants.some((g) => g.step >= (w.draftRepair ? submissionReadSteps(w) + w.batches.length : submissionTotalSteps(w))))
    throw new Error("Invalid saved-response additional request grant.");
  if (w.supportPolicy !== m.supportPolicy || w.materialKey !== m.materialKey || w.submissionID !== m.submissionID || JSON.stringify(w.task) !== JSON.stringify(m.task)
    || w.planKey !== submissionPlanKey(w)) throw new Error("Saved response evidence or stage plan changed; completed calls were retained, not repeated.");
  if (w.proposalRead && JSON.stringify(w.proposalRead.recordIDs) !== JSON.stringify(scopedProposalRecords(m,
    w.proposalRead.policy === "scoped-review-target-v1", w.proposalRead.policy === "saved-answer-first-v1", !!w.proposalRead.decisionSupport,
    w.proposalRead.decisionSupport === "decision-lineage-v1", w.proposalRead.seedPolicy)))
    throw new Error("Scoped proposal evidence changed or omitted original target support; paid work was retained.");
  validateVerificationPlan(m, w);
  const all = new Set(m.evidenceIDs), remaining = new Set(m.evidenceIDs.filter(id => !m.pins.has(id)));
  for (const batch of w.batches) for (const id of batch) {
    if (!all.has(id) || (!m.pins.has(id) && !remaining.delete(id))) throw new Error("Saved-response batches must cover every mandatory record exactly once.");
  }
  if (remaining.size) throw new Error("Saved-response batches must cover every mandatory record exactly once.");
  const prefix = { ...w, receipts: [] as SubmissionWork["receipts"], attempts: 0 };
  let draft = empty(), blocked: string | undefined, priorAttempt = 0;
  const packetBoundary = () => {
    const policy = w.packetPolicy;
    if (!policy) return;
    const last = prefix.receipts.at(-1);
    if (blocked || !last || !("submissionEvidence" in last.response) || policy.step !== submissionStep(prefix)
      || policy.prefixKey !== verificationHash(prefix.receipts) || policy.draftKey !== verificationHash(draft)
      || policy.priorAttempts < priorAttempt || policy.priorAttempts > submissionRequestLimit(prefix, policy.step))
      throw new Error("Saved-response packet recovery differs from its exact paid lookup boundary.");
    const original = renderSubmissionStageContext(m, { ...prefix, packetPolicy: undefined }, draft, undefined, false, true);
    if (original.manifest.characters !== policy.originalCharacters || hash(original.data) !== policy.originalContextKey)
      throw new Error("Saved-response packet recovery changed its original evidence or joint comparison.");
    // Unanswered paid attempts at activation remain spent, even without receipts.
    priorAttempt = policy.priorAttempts;
  };
  const verifyBoundary = () => {
    const v = w.verification; if (!v) return;
    if (submissionStep(prefix) !== submissionReadSteps(w) || blocked || priorAttempt !== 0
      || v.prefixKey !== verificationHash(prefix.receipts) || v.draftKey !== verificationHash(draft))
      throw new Error("Frozen-draft verification does not match its completed read prefix and exact draft.");
  };
  const enterRepair = () => {
    const repair = w.draftRepair!, last = prefix.receipts.at(-1);
    const original = { ...prefix, draftRepair: undefined };
    if (repair.policy === "saved-decision-correction-v1") {
      if (!blocked || !last || !("submissionCheck" in last.response) || last.response.submissionCheck.valid
        || !w.humanResolution || repair.priorAttempts !== priorAttempt || repair.conclusion !== last.response.submissionCheck.reason)
        throw new Error("Saved-decision correction requires its exact rejected verdict and original spent attempts.");
    } else if (repair.policy) {
      if (blocked || !last || !("submissionCheck" in last.response) || !last.response.submissionCheck.valid
        || submissionStep(original) !== submissionTotalSteps(original) || priorAttempt !== 0 || repair.priorAttempts !== 0)
        throw new Error("Protocol correction requires the complete original checked draft and unchanged paid ledger.");
      let invalid = false;
      try {
        if (repair.policy === "invalid-scoped-output-v1") assertScopedSubmissionDraft(m, draft);
        else validateRequirementEvidence(m.project, draft.requirements);
      } catch { invalid = true; }
      if (!invalid) throw new Error("Protocol correction cannot reopen a valid checked draft.");
    } else if (!blocked || !last || !("submissionCheck" in last.response) || last.response.submissionCheck.valid
      || submissionStep(original) < submissionReadSteps(w) || repair.priorAttempts !== priorAttempt)
      throw new Error("Corrective review must retain a terminal rejected verification and its spent attempts.");
    const before = { ...original, receipts: original.receipts.slice(0, -1) };
    const expectedRepairEvidence = repair.policy === "saved-decision-correction-v1" ? decisionCorrectionEvidence(m)
      : repair.contextPolicy ? scopedProposalRecords(m) : submissionStageContext(m, before, draft).manifest.includedIDs;
    if (!expectedRepairEvidence || JSON.stringify(expectedRepairEvidence) !== JSON.stringify(repair.evidenceIDs))
      throw new Error("Corrective review must pin the exact evidence from the rejected verification.");
    blocked = undefined; priorAttempt = 0;
  };
  if (w.draftRepair && w.draftRepair.fromReceipt > w.receipts.length) throw new Error("Corrective review has no retained source boundary.");
  for (const [index, r] of w.receipts.entries()) {
    if (index === w.packetPolicy?.fromReceipt) packetBoundary();
    if (index === w.verification?.fromReceipt) verifyBoundary();
    if (index === w.draftRepair?.fromReceipt) enterRepair();
    if (blocked || r.step !== submissionStep(prefix) || r.attempt > submissionRequestLimit(prefix, r.step) || r.attempt <= priorAttempt) throw new Error("Invalid saved-response transition; no completed call repeated.");
    const context = submissionStageContext(m, prefix, draft);
    if (r.contextKey !== hash(context.data)) throw new Error("Invalid saved-response transition; no completed call repeated.");
    const next = accept(m, prefix, draft, context, r.response, !!r.permissionPolicy); draft = next.draft; blocked = next.blocked;
    if (w.permissionRecovery?.receiptIndex === index) {
      if (!blocked || r.permissionPolicy || !("submissionBlocked" in r.response) || !hasSubmissionPermissionGap(m, prefix, draft))
        throw new Error("Saved permission recovery does not match an affected legacy read blocker.");
      blocked = undefined;
    }
    if (w.checkScopeRecovery?.receiptIndex === index) {
      if (!blocked || !hasSubmissionCheckScopeGap(m, prefix, draft, r))
        throw new Error("Saved verification recovery does not match a legacy batch-local eligibility rejection.");
      blocked = undefined;
    }
    if (w.legacyStyleRecovery?.receiptIndex === index) {
      if (!blocked || !hasLegacyStyleCheckGap(prefix, r))
        throw new Error("Saved style compatibility recovery requires an old frozen draft rejected under check-scope v1.");
      blocked = undefined;
    }
    priorAttempt = complete(r.response) ? 0 : r.attempt; prefix.receipts.push(r);
  }
  if (w.receipts.length === w.verification?.fromReceipt) verifyBoundary();
  if (w.receipts.length === w.packetPolicy?.fromReceipt) packetBoundary();
  if (w.receipts.length === w.draftRepair?.fromReceipt) enterRepair();
  if (w.attempts < priorAttempt || w.attempts > submissionRequestLimit(w) || submissionStep(w) > submissionTotalSteps(w)) throw new Error("Invalid saved-response attempt accounting.");
  if (w.permissionRecovery && w.permissionRecovery.receiptIndex >= w.receipts.length) throw new Error("Saved permission recovery is missing its original receipt.");
  if (w.checkScopeRecovery && w.checkScopeRecovery.receiptIndex >= w.receipts.length) throw new Error("Saved verification recovery is missing its original receipt.");
  if (w.legacyStyleRecovery && w.legacyStyleRecovery.receiptIndex >= w.receipts.length) throw new Error("Saved style compatibility recovery is missing its original receipt.");
  if (w.packetPolicy && w.packetPolicy.fromReceipt > w.receipts.length) throw new Error("Saved packet recovery is missing its paid prefix.");
  const pending = w.verification?.ahead;
  if (pending && !w.draftRepair) {
    const context = nextVerificationContext(m, w, draft, pending.step);
    if (pending.atRevision > m.revision || pending.model.modelID !== m.project.model.modelID || m.project.model.providerID !== "openai"
      || m.project.model.connectionID || pending.contextKey !== hash(context.data) || pending.step === submissionStep(w) && w.attempts)
      throw new Error("Saved parallel verification differs from its original context or model.");
    if (pending.response) accept(m, w, draft, context, pending.response, true, true);
  }
  return { draft, blocked };
}

/** Changed evidence cannot reuse approvals. With no accepted response at all,
 * only the layout needs replacing; every spent attempt/grant still belongs to
 * the first unfinished step. Validate the original snapshot before carrying it. */
export function replanUnansweredSubmission(m: SubmissionMaterials, original: SubmissionMaterials, w: SubmissionWork,
  onPlanning?: (value: SubmissionPlanningDiagnostic) => void): SubmissionWork {
  replaySubmissionStages(original, w);
  if (w.receipts.length || w.verification || w.publicationSupport || w.draftRepair || w.reconciliation
    || w.permissionRecovery || w.checkScopeRecovery || w.legacyStyleRecovery
    || w.allowanceExtensions?.some(g => g.step !== 0)
    || m.submissionID !== original.submissionID || canonicalJSON(m.task) !== canonicalJSON(original.task)
    || canonicalJSON(m.base.submission) !== canonicalJSON(original.base.submission))
    throw new Error("Saved response evidence changed after accepted work or its authorization changed; original calls and spent attempts were retained.");
  if (m.materialKey === original.materialKey) return structuredClone(w);
  const next = planSubmissionStages(m, { proposalFirst: !!m.supportPolicy || !!w.proposalRead,
    answerFirst: w.proposalRead?.policy === "saved-answer-first-v1", onPlanning });
  next.attempts = w.attempts;
  if (w.allowanceExtensions) next.allowanceExtensions = structuredClone(w.allowanceExtensions);
  if (w.transportRecovery) next.transportRecovery = structuredClone(w.transportRecovery);
  if (w.supportRecovery) next.supportRecovery = structuredClone(w.supportRecovery);
  replaySubmissionStages(m, next);
  return next;
}

function legacySubmissionDraft(w: SubmissionWork) {
  const producer = [...w.receipts].reverse().find((r) => "questions" in r.response);
  return !!producer && !producer.draftPolicy;
}

function hasLegacyStyleCheckGap(prefix: SubmissionWork, receipt: SubmissionWork["receipts"][number]) {
  return receipt.checkPolicy === "staged-check-scope-v1" && "submissionCheck" in receipt.response && !receipt.response.submissionCheck.valid
    && submissionProgress(prefix).phase === "check" && legacySubmissionDraft(prefix);
}

/** New authoring guidance must not retroactively invalidate retained legacy prose.
 * Reverify once under compatible instructions; do not alter the frozen draft,
 * treat style as authority, approve a claim or renew its spent request allowance. */
export function recoverSubmissionLegacyStyle(m: SubmissionMaterials, w: SubmissionWork) {
  const replay = replaySubmissionStages(m, w), last = w.receipts.at(-1);
  if (!replay.blocked || w.legacyStyleRecovery || !last
    || !hasLegacyStyleCheckGap({ ...w, receipts: w.receipts.slice(0, -1) }, last)) return replay;
  w.legacyStyleRecovery = { format: 1, receiptIndex: w.receipts.length - 1 };
  return replaySubmissionStages(m, w);
}

function hasSubmissionCheckScopeGap(m: SubmissionMaterials, prefix: SubmissionWork, draft: Analysis, receipt: SubmissionWork["receipts"][number]) {
  if (receipt.checkPolicy || !("submissionCheck" in receipt.response) || receipt.response.submissionCheck.valid
    || submissionProgress(prefix).phase !== "check") return false;
  const included = submissionStageContext(m, prefix, draft).manifest.includedIDs;
  const input = m.item.input, scope = input.type === "review" ? new Set([input.requirementID])
    : m.item.answerScope ? new Set(m.item.answerScope.requirementIDs) : undefined;
  const global = specificationUpdateTargets(m.project, m.evidenceIDs, m.evidenceIDs, scope);
  const local = specificationUpdateTargets(m.project, included, m.evidenceIDs, scope);
  return !!draft.specificationUpdates?.changes.some((c) => global.includes(c.requirementID) && !local.includes(c.requirementID));
}

/** One explicit recheck of an unchanged frozen draft under corrected verification
 * instructions. Retain the rejected wire receipt and all spent attempts. */
export function recoverSubmissionCheckScope(m: SubmissionMaterials, w: SubmissionWork) {
  const replay = replaySubmissionStages(m, w), last = w.receipts.at(-1);
  if (!replay.blocked || w.checkScopeRecovery || !last) return replay;
  const prefix = { ...w, receipts: w.receipts.slice(0, -1) };
  if (!hasSubmissionCheckScopeGap(m, prefix, replay.draft, last)) return replay;
  w.checkScopeRecovery = { format: 1, receiptIndex: w.receipts.length - 1 };
  return replaySubmissionStages(m, w);
}

/** Detect the old empty-permissions bug structurally, never by interpreting blocker prose. */
function hasSubmissionPermissionGap(m: SubmissionMaterials, w: SubmissionWork, draft: Analysis) {
  if (submissionStep(w) >= submissionReadSteps(w)) return false;
  const context = submissionStageContext(m, w, draft), included = context.manifest.includedIDs;
  const input = m.base.submission.input;
  const targetIDs = input.type === "review" ? new Set([input.requirementID])
    : m.base.submission.answerScope ? new Set(m.base.submission.answerScope.requirementIDs) : undefined;
  return specificationUpdateTargets(m.project, included, included, targetIDs).length === 0
    && specificationUpdateTargets(m.project, included, m.evidenceIDs, targetIDs).length > 0;
}

/** Explicit continuation only. Preserve the terminal blocker, all earlier receipts
 * and spent attempts; re-evaluate the same unfinished read under corrected prompts. */
export function recoverSubmissionPermissions(m: SubmissionMaterials, w: SubmissionWork, job: Job) {
  const replay = replaySubmissionStages(m, w), last = w.receipts.at(-1);
  if (!replay.blocked || w.permissionRecovery || !last || last.permissionPolicy || !("submissionBlocked" in last.response)) return replay;
  const prefix = { ...w, receipts: w.receipts.slice(0, -1) }, prior = replaySubmissionStages(m, { ...prefix, attempts: w.attempts });
  if (!hasSubmissionPermissionGap(m, prefix, prior.draft)) return replay;
  w.permissionRecovery = { format: 1, policy: "staged-target-evidence-v1", receiptIndex: w.receipts.length - 1, atRevision: m.revision, jobID: job.id };
  return replaySubmissionStages(m, w);
}
export function acceptSubmissionStage(m: SubmissionMaterials, w: SubmissionWork, draft: Analysis, raw: unknown, job: Job) {
  const context = submissionStageContext(m, w, draft), next = accept(m, w, draft, context, raw, true, true);
  assertSpecificationAuthorization(next.draft, specificationAuthorizationSources(m.project, [m.item], m.evidenceIDs));
  w.receipts.push({ step: submissionStep(w), contextKey: hash(context.data), attempt: w.attempts,
    atRevision: m.revision, jobID: job.id, model: { providerID: job.model.providerID, modelID: job.model.modelID }, response: next.response,
    permissionPolicy: "staged-target-evidence-v1", ...(context.manifest.submissionStage!.phase === "check" ? { checkPolicy: "staged-check-scope-v2" as const } : {}),
    ...("questions" in next.response ? { draftPolicy: "product-rationale-v1" as const } : {}) });
  if (complete(next.response)) w.attempts = 0;
  return next;
}

/** Compatibility projection for checked legacy drafts only. No wording or authority
 * is added: redundant historical confirmations stay on the target and in receipts,
 * but cannot enter the published answer-derived authority. All other mistakes fail. */
export function submissionPublicationDraft(m: SubmissionMaterials, w: SubmissionWork, draft: Analysis): Analysis {
  if (submissionStep(w) !== submissionTotalSteps(w)) throw new Error("Only fully checked saved-response drafts can project publication citations.");
  const inputs = specificationAuthorizationSources(m.project, [m.item], m.evidenceIDs);
  const result = structuredClone(draft);
  for (const change of result.specificationUpdates?.changes ?? []) {
    const target = m.project.requirements.find((r) => r.id === change.requirementID);
    if (change.type !== "revise" || !target || !change.sourceIDs.some((id) => inputs.has(id))
      || new Set(change.sourceIDs).size !== change.sourceIDs.length) continue;
    change.sourceIDs = change.sourceIDs.filter((id) => inputs.has(id) || !(target.sourceIDs.includes(id)
      && m.evidenceIDs.includes(id) && m.project.sources.some((s) => s.id === id && s.kind === "confirmation")));
  }
  assertSpecificationAuthorization(result, inputs);
  return result;
}
export function validateSubmissionPublication(project: Project, item: Submission, job: Job, result: Analysis) {
  const w = job.submissionWork!, m = submissionMaterials(project, item, w.task, undefined, w.supportPolicy), verified = replaySubmissionStages(m, w);
  if (verified.blocked || submissionStep(w) !== submissionTotalSteps(w) || JSON.stringify(result) !== JSON.stringify(submissionPublicationDraft(m, w, verified.draft))
    || job.context?.submissionStage?.planKey !== w.planKey || JSON.stringify(job.context.submissionIDs) !== JSON.stringify([item.id])
    || JSON.stringify(job.context.includedIDs) !== JSON.stringify(submissionPublicationEvidence(m, w, verified.draft))) throw new Error("Incomplete or changed saved-response work cannot publish.");
}

/** Supplement an otherwise complete legacy draft, never relabel omitted bodies as
 * read. Original material/plan keys and paid read/check receipts remain exact. */
export function submissionPublicationSupportContext(m: SubmissionMaterials, w: SubmissionWork, draft: Analysis): ContextPack | undefined {
  if (submissionStep(w) !== submissionTotalSteps(w)) return undefined;
  const targets = [...new Set((draft.refinements ?? []).map(p => p.requirementID))];
  const required = refinementEvidenceRecords(m.project, targets);
  if (required.every(id => m.evidenceIDs.includes(id))) {
    if (w.publicationSupport) throw new Error("Saved publication support no longer matches the frozen draft.");
    return undefined;
  }
  const selected = new Set([...m.pins, ...required]);
  const detail = Object.fromEntries((["sources", "questions", "requirements", "research"] as const)
    .map(field => [field, m.project[field].filter(record => selected.has(record.id))]));
  const data = { ...m.base, ...detail, draft, publicationSupport: { format: 1,
    originalPlanKey: w.planKey, paidPrefixKey: hash(w.receipts),
    instruction: "The frozen draft passed its original saved-response batches, but omitted linked supporting records prevented publication. Check the ENTIRE unchanged draft against the exact target requirements and ALL their supporting sources supplied here, including historical/workspace sources. Earlier checks do not establish compatibility with these newly loaded bodies. Return submissionCheck:{valid,reason} only. Reject contradictions, missing human choices or unsupported changes; do not rewrite the draft, decide precedence, grant permission, or retroactively enforce new prose-style preferences. Inclusion of historical sources is not current decision authority. No tools or research." },
    submissionStage: { phase: "check", step: submissionTotalSteps(w), batches: w.batches.length } };
  const includedIDs = (["sources", "questions", "requirements", "research"] as const).flatMap(field => m.project[field].filter(record => selected.has(record.id)).map(record => record.id));
  const manifest: ContextPack["manifest"] = { revision: m.revision, focusEpicID: m.task.focusEpicID ?? null,
    characters: JSON.stringify(data).length, budget: stageLimit, includedIDs, omittedIDs: m.evidenceIDs.filter(id => !selected.has(id)),
    epicIDs: m.base.areas.map(e => e.id), partial: true, isolatedTask: true, submissionIDs: [m.item.id], taskRecordIDs: m.task.recordIDs,
    submissionDraftPolicy: "legacy", submissionStage: { policy: w.policy, planKey: w.planKey, step: submissionTotalSteps(w), phase: "check" },
    selectionReason: "Additional exact supporting evidence check of an unchanged paid draft; original batches remain separate, not replayed." };
  if (manifest.characters > stageLimit) throw new ContextBudgetError(manifest);
  return { data, manifest };
}

export function validateSubmissionPublicationSupport(m: SubmissionMaterials, w: SubmissionWork, draft: Analysis) {
  const context = submissionPublicationSupportContext(m, w, draft);
  if (!context) return;
  const support = w.publicationSupport, receipt = support?.receipt;
  if (!support || support.contextKey !== hash(context.data) || !receipt || receipt.contextKey !== support.contextKey
    || receipt.attempt !== support.attempts || receipt.atRevision !== m.revision)
    throw new Error("The saved draft needs its additional exact supporting evidence check before publication. Original paid work is retained.");
  if (!receipt.verdict.valid) throw new Error(`Additional supporting evidence review rejected the saved draft: ${receipt.verdict.reason} Original input and paid work remain saved.`);
}

export function submissionPublicationEvidence(m: SubmissionMaterials, w: SubmissionWork, draft: Analysis) {
  validateSubmissionPublicationSupport(m, w, draft);
  return [...new Set([...m.evidenceIDs, ...submissionPublicationSupportContext(m, w, draft)?.manifest.includedIDs ?? []])];
}

export function prepareSubmissionPublicationSupport(m: SubmissionMaterials, w: SubmissionWork, draft: Analysis) {
  const context = submissionPublicationSupportContext(m, w, draft);
  if (!context) return undefined;
  const contextKey = hash(context.data);
  if (w.publicationSupport && w.publicationSupport.contextKey !== contextKey) throw new Error("Saved publication support evidence changed; no attempt or paid work was reset.");
  w.publicationSupport ??= { format: 1, contextKey, attempts: 0 };
  return context;
}
