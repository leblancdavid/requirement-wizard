import { z } from "zod";
import { conflictGuideSchema } from "./conflict-guide-schema.js";
import { folderPreviewSchema } from "./folder-preview.js";
import type { GapReport, gapCheckSchema } from "./gap-types.js";
import { wordingKey } from "./similarity.js";
import { definitionFindingIdentityKey } from "./definition-finding-identity.js";
import { definitionChangeReceiptSchema } from "./definition-change-schema.js";
import { validateRequirementSplit } from "./requirement-split.js";
import { dimensions, epicSchema, initialEpics, organizationSchema, organizationReviewSchema, assessmentSchema, assessmentProposal, accumulatedAssessmentProposal } from "./epics.js";

const text = z.string().trim().min(1).max(12000);
export const answerScopeSchema = z.object({ format: z.literal(1), questionID: z.string().min(1), requirementIDs: z.array(z.string().min(1)).min(1).max(8).refine((ids) => new Set(ids).size === ids.length, "Scoped target IDs must be unique") }).strict();
export type AnswerScope = z.infer<typeof answerScopeSchema>;
export const questionUpdateTargetsSchema = z.object({ format: z.literal(1), requirementIDs: z.array(z.string().min(1)).min(1).max(8)
  .refine(ids => new Set(ids).size === ids.length, "Question update targets must be unique") }).strict();
export const decisionBasisSchema = z.object({ format: z.literal(1), contextKey: z.string().min(1) }).strict();
export const reviewUpdatesSchema = z.object({ format: z.literal(1), items: z.array(z.object({
  recordID: z.string().min(1), recordType: z.enum(["requirement", "question", "refinement"]),
  kind: z.enum(["updated", "context-changed", "retired", "withdrawn"]),
  jobID: z.string().min(1), revision: z.number().int().positive(), submissionIDs: z.array(z.string().min(1)),
  reason: z.string().min(1).max(1200),
}).strict()) }).strict();
export type ReviewUpdate = z.infer<typeof reviewUpdatesSchema>["items"][number];
export const modelSelection = z.object({
  providerID: z.string().min(1), modelID: z.string().min(1),
  connectionID: z.string().min(1).max(500).optional(),
}).strict();
export type ModelSelection = z.infer<typeof modelSelection>;

export const savedResponseSourceResolutionSchema = z.object({ format: z.literal(1), policy: z.literal("saved-response-decision-v1"), id: z.string().uuid(),
  submissionID: z.string().uuid(), blockedJobID: z.string().uuid(), requirementIDs: z.array(z.string()).min(1).max(8),
  supersededRecordIDs: z.array(z.string()).max(16) }).strict();
const source = z.object({
   id: z.string(), kind: z.enum(["initial", "note", "answer", "delegation", "deferral", "confirmation", "rejection", "workspace"]),
  text: z.string().min(1), questionID: z.string().optional(), supersedes: z.string().optional(),
  requirementID: z.string().optional(),
  /** Explicit ordinary review note, not an AI cleanup explanation. Absent on legacy evidence. */
  reviewAddendum: z.boolean().optional(),
  /** Targeted human feedback, not an approval/rejection or permission for wider edits. */
  changeRequest: z.literal(true).optional(),
  answerScope: answerScopeSchema.optional(),
  /** A human resolution supersedes conflicting outcomes only for these targets. */
  savedResponseResolution: savedResponseSourceResolutionSchema.optional(),
  epicID: z.string().default("project"),
}).superRefine((value, context) => {
  if (value.answerScope && (value.answerScope.questionID !== value.questionID || !["answer", "delegation", "deferral"].includes(value.kind))) context.addIssue({ code: "custom", message: "Answer scope must match its original question response." });
  if (value.savedResponseResolution && value.kind !== "note") context.addIssue({ code: "custom", message: "A saved-response resolution must retain its human note source." });
});
export const conceptSchema = z.object({
  field: z.enum(["text", "whyItMatters", "label", "consequence"]),
  optionIndex: z.number().int().min(0).max(4).optional(),
  phrase: z.string().trim().min(1).max(160),
  meaning: z.string().trim().min(1).max(800),
  impact: z.string().trim().min(1).max(800),
}).strict();
export type Concept = z.infer<typeof conceptSchema>;

export const questionHelpRequestSchema = z.object({
  questionID: z.string().min(1),
  action: z.enum(["rephrase", "why", "example", "decide", "follow-up", "define", "draft-example"]),
  message: z.string().min(1).max(4000).refine((value) => !!value.trim()).optional(),
  word: z.object({ phrase: z.string().trim().min(1).max(160), text: z.string().min(1).max(12000) }).strict().optional(),
  conflictGuide: z.object({ format: z.literal(1), jobID: z.string().uuid(), conflictKey: z.string().regex(/^[a-f0-9]{64}$/) }).strict().optional(),
}).strict().refine(value => value.action !== "draft-example" || value.message === undefined, "Example drafts use the saved question.")
  .refine((value) => value.action !== "follow-up" || !!value.message, "A follow-up needs a message.")
  .refine((value) => value.action === "define" ? !!value.word && !value.message : !value.word, "Only word definitions require a word and its displayed text.")
  .refine(value => !value.conflictGuide || value.action === "decide" && !value.message && !value.word,
    "Conflict guidance is one explicit decision-help request.");
export type QuestionHelpRequest = z.infer<typeof questionHelpRequestSchema>;
export const questionHelpResponseSchema = z.object({
  explanation: z.string().trim().min(1).max(6000),
  assumptions: z.array(z.string().trim().min(1).max(600)).max(5),
  followUp: z.string().trim().min(1).max(1000).nullable(),
  conflictGuide: conflictGuideSchema.optional(),
}).strict();
export type QuestionHelpResponse = z.infer<typeof questionHelpResponseSchema>;

const question = z.object({
  id: z.string(), text, whyItMatters: text,
  epicID: z.string().default("inbox"),
  options: z.array(z.object({ label: text, consequence: text }).strict()).min(2).max(5),
  status: z.enum(["pending", "answered", "deferred", "delegated", "retired"]),
  sourceID: z.string().optional(), retirementReason: z.string().optional(),
  concepts: z.array(conceptSchema).max(8).optional(),
  category: z.enum(dimensions).optional(),
  evidenceIDs: z.array(z.string().min(1)).min(1).max(8).optional(),
  /** Explicit write boundary, distinct from supporting citations. Absent on legacy questions. */
  updateTargets: questionUpdateTargetsSchema.optional(),
});
export const requirementAuthoritySchema = z.object({
  format: z.literal(1), kind: z.literal("answer-derived"), sourceIDs: z.array(z.string().min(1)).min(1).max(8),
  reason: z.string().trim().min(1).max(1200), atRevision: z.number().int().positive(),
}).strict();
const requirement = z.object({
  id: z.string(), statement: text, rationale: text, sourceIDs: z.array(z.string()).min(1),
  epicID: z.string().default("inbox"),
  acceptance: z.array(text).min(1).max(8),
  status: z.enum(["proposed", "accepted", "rejected", "needs-review"]),
  reviewNote: z.string().optional(),
  /** Current wording derived from explicit input, not a human approval of generated text. */
  authority: requirementAuthoritySchema.optional(),
});
export const researchEvidenceSchema = z.object({
  url: z.string().url().refine((value) => value.startsWith("https://") || value.startsWith("http://")),
  excerpt: z.string().max(16000), retrievedAt: z.string(), kind: z.enum(["search-result", "fetched-page"]),
});
export type ResearchEvidence = z.infer<typeof researchEvidenceSchema>;

export const requirementSplitSchema = z.object({ format: z.literal(1), children: z.array(z.object({
  statement: text, rationale: text, acceptance: z.array(text).min(1).max(8),
  originalAcceptance: z.array(z.number().int().min(0).max(7)).min(1).max(8),
}).strict()).min(2).max(5) }).strict();
export const refinementProposalSchema = z.object({
  requirementID: z.string().min(1), statement: text, rationale: text,
  acceptance: z.array(text).min(1).max(8), reason: text,
  split: requirementSplitSchema.optional(),
  resolution: z.object({
    format: z.literal(1), relatedRequirementID: z.string().min(1),
    basis: z.enum(["duplicate", "human-decision"]), evidenceIDs: z.array(z.string().min(1)).min(1).max(20),
    change: z.discriminatedUnion("type", [
      z.object({ type: z.literal("consolidate") }).strict(),
      z.object({ type: z.literal("revise"), statement: text, rationale: text, acceptance: z.array(text).min(1).max(8) }).strict(),
    ]),
  }).strict().optional(),
}).strict();
const refinementSchema = refinementProposalSchema.extend({
  id: z.string(), fingerprint: z.string(), original: requirement,
  relatedOriginal: requirement.optional(), resolutionContextKey: z.string().optional(), decisionBasis: decisionBasisSchema.optional(),
  resolutionTriggerSourceIDs: z.array(z.string().min(1)).min(1).max(8).optional(),
  splitRequirementIDs: z.array(z.string().min(1)).min(2).max(5).optional(),
  status: z.enum(["pending", "accepted", "dismissed"]), createdAtRevision: z.number().int(),
}).superRefine((value, ctx) => {
  if (value.resolution && (!value.relatedOriginal || value.relatedOriginal.id !== value.resolution.relatedRequirementID || !value.resolutionContextKey)) ctx.addIssue({ code: "custom", message: "Resolution provenance is incomplete." });
  if (value.split) {
    try { validateRequirementSplit(value.original, value); }
    catch (error) { ctx.addIssue({ code: "custom", message: error instanceof Error ? error.message : "Invalid requirement split." }); }
    if (value.status === "accepted" && (!value.splitRequirementIDs || value.splitRequirementIDs.length !== value.split.children.length
      || new Set(value.splitRequirementIDs).size !== value.splitRequirementIDs.length)) ctx.addIssue({ code: "custom", message: "Approved splits require distinct durable child identities." });
  }
  if (value.splitRequirementIDs && (!value.split || value.status !== "accepted")) ctx.addIssue({ code: "custom", message: "Split lineage requires an approved decomposition." });
});

/** Schema composition only; persisted/imported projects must use projectSchema. */
export const projectFields = z.object({
  id: z.string(), name: text, revision: z.number().int().positive(),
  analysisRevision: z.number().int().positive().nullable().default(null),
  model: modelSelection, sources: z.array(source), questions: z.array(question),
  requirements: z.array(requirement), summary: z.string(), goals: z.array(text),
  refinements: z.array(refinementSchema).default([]),
  /** Latest per-item completion notices; revision history retains earlier notices. Not decision evidence. */
  reviewUpdates: reviewUpdatesSchema.optional(),
  actors: z.array(text), assumptions: z.array(text),
  origin: z.object({ mode: z.literal("existing"), preview: folderPreviewSchema, descriptionEdited: z.boolean(), nameEdited: z.boolean() }).optional(),
  epics: z.array(epicSchema).default(initialEpics),
  assessments: z.array(assessmentSchema).default([]),
  /** Dated change-only reviews; never rewrite original findings or input bases. */
  definitionChangeReviews: z.array(definitionChangeReceiptSchema).max(256).optional(),
  organizationReviews: z.array(organizationReviewSchema).default([]),
  roundChanges: z.array(z.string()).default([]),
  scopeAssessment: z.object({ confidence: z.enum(["low", "medium", "high"]), explanation: text }).nullable().default(null),
  research: z.array(researchEvidenceSchema.extend({ id: z.string(), title: text, finding: text, epicID: z.string() })).default([]),
  implementation: z.array(z.object({
    requirementID: z.string(), status: z.enum(["not-started", "in-progress", "blocked", "implemented", "verified"]),
    notes: z.string().max(12000), evidence: z.string().max(12000),
    requirementFingerprint: z.string(), updatedAt: z.string(),
  })).default([]),
  scans: z.array(z.object({
    id: z.string(), capturedAt: z.string(), files: z.array(z.object({ path: z.string(), hash: z.string(), sourceID: z.string(), lines: z.number(), startLine: z.number().int().positive().optional(), endLine: z.number().int().positive().optional() })),
    omitted: z.array(z.object({ path: z.string(), reason: z.string() })), traversalLimited: z.boolean(),
    changes: z.array(z.object({ path: z.string(), kind: z.enum(["added", "changed", "removed"]) })),
    affectedRequirementIDs: z.array(z.string()),
  })).default([]),
});
export const projectSchema = projectFields.superRefine((project, ctx) => {
  if (project.refinements.some(p => !!p.splitRequirementIDs)) {
    const requirements = new Set(project.requirements.map(r => r.id));
    if (project.refinements.some(p => p.splitRequirementIDs?.some(id => id === p.requirementID || !requirements.has(id))))
      ctx.addIssue({ code: "custom", message: "Split lineage must reference retained child requirements, never the parent or missing records." });
  }
  if (new Set(project.definitionChangeReviews?.map((r) => r.epicID)).size !== (project.definitionChangeReviews?.length ?? 0)
    || project.definitionChangeReviews?.some((r) => r.projectID !== project.id || r.reviewedRevision > project.revision))
    ctx.addIssue({ code: "custom", message: "Change reviews require distinct area identities and original dated revisions." });
  for (const [index, assessment] of project.assessments.entries()) {
    const mixed = assessment.mixedReview;
    if (mixed && (!assessment.inputBasis || assessment.stagedReview || assessment.combinedReview || assessment.confidence !== "low"
      || assessment.atRevision !== mixed.assessmentRevision || assessment.atRevision > project.revision
      || project.assessments.filter((a) => a.epicID === assessment.epicID).length !== 1
      || mixed.assembly.projectID !== project.id || mixed.assembly.epicID !== assessment.epicID
      || assessment.checks.length !== 9 || new Set(assessment.checks.map((c) => c.dimension)).size !== 9
      || mixed.assembly.findings.some((f) => definitionFindingIdentityKey(assessment.checks.find((c) => c.dimension === f.origin.dimension)) !== f.origin.findingKey)))
      ctx.addIssue({ code: "custom", path: ["assessments", index, "mixedReview"], message: "Mixed findings do not match their immutable original sources and conservative wrapper." });
    const combined = assessment.combinedReview; if (!combined) continue;
    if (!assessment.inputBasis || assessment.stagedReview || assessment.atRevision !== combined.assessmentRevision || assessment.atRevision > project.revision
      || project.assessments.filter((a) => a.epicID === assessment.epicID).length !== 1
      || assessment.checks.length !== 9 || new Set(assessment.checks.map((c) => c.dimension)).size !== 9
      || combined.origins.some((origin) => origin.projectID !== project.id || origin.epicID !== assessment.epicID
        || definitionFindingIdentityKey(assessment.checks.find((c) => c.dimension === origin.dimension)) !== origin.findingKey))
      ctx.addIssue({ code: "custom", path: ["assessments", index, "combinedReview"], message: "Combined findings do not match their immutable original provenance." });
  }
});
export type Project = z.infer<typeof projectSchema>;

/** Exact review snapshot, shared with the browser; unrelated revisions do not conflict. */
export function reviewFingerprint(item: Project["requirements"][number]): string {
  return JSON.stringify([item.statement, item.rationale, item.acceptance, item.epicID, item.status, item.sourceIDs, item.reviewNote ?? ""]);
}

export function questionReviewFingerprint(item: Project["questions"][number]): string {
  return JSON.stringify([item.text, item.whyItMatters, item.options, item.epicID, item.evidenceIDs ?? [], item.status, item.sourceID ?? null,
    ...(item.updateTargets ? [item.updateTargets] : [])]);
}

// Every field is required so JSON-text output has one unambiguous shape.
const pendingChangeEvidence = { sourceIDs: z.array(z.string().min(1)).min(1).max(8), reason: z.string().trim().min(1).max(1200) };
export const pendingChangesSchema = z.object({ format: z.literal(1), changes: z.array(z.discriminatedUnion("type", [
  question.pick({ text: true, whyItMatters: true, options: true }).extend({ type: z.literal("revise-question"), questionID: z.string().min(1), ...pendingChangeEvidence }).strict(),
  requirement.pick({ statement: true, rationale: true, acceptance: true }).extend({ type: z.literal("revise-requirement"), requirementID: z.string().min(1), ...pendingChangeEvidence }).strict(),
  z.object({ type: z.literal("withdraw-requirement"), requirementID: z.string().min(1), ...pendingChangeEvidence }).strict(),
])).max(10) }).strict();

/** Opt-in attestation for this response only. Missing on legacy/checkpoint outputs. */
export const specificationUpdatesSchema = z.object({ format: z.literal(1), changes: z.array(z.discriminatedUnion("type", [
  z.object({ type: z.literal("activate"), requirementID: z.string().min(1), ...pendingChangeEvidence }).strict(),
  requirement.pick({ statement: true, rationale: true, acceptance: true }).extend({ type: z.literal("revise"), requirementID: z.string().min(1), ...pendingChangeEvidence }).strict(),
])).max(10) }).strict();

export const analysisSchema = z.object({
  summary: text, goals: z.array(text).max(10), actors: z.array(text).max(10),
  assumptions: z.array(text).max(15),
  questions: z.array(question.omit({ id: true, status: true, sourceID: true, retirementReason: true }).extend({ localID: z.string().optional(), epicID: z.string().optional() }).strict()).max(5),
  retireQuestions: z.array(z.object({ questionID: z.string(), reason: text }).strict()).max(30),
  requirements: z.array(requirement.omit({ id: true, status: true, reviewNote: true, authority: true }).extend({ localID: z.string().optional(), epicID: z.string().optional() }).strict()).max(10),
  organization: z.array(organizationSchema).max(40).optional(),
  assessments: z.array(assessmentProposal).max(30).optional(),
  scopeAssessment: z.object({ confidence: z.enum(["low", "medium", "high"]), explanation: text }).strict().optional(),
  researchFindings: z.array(z.object({ localID: z.string().optional(), url: z.string().url(), title: text, finding: text, epicID: z.string() }).strict()).max(6).optional(),
  reviewResponses: z.array(z.object({ sourceID: z.string(), text }).strict()).max(30).optional(),
  refinements: z.array(refinementProposalSchema).max(10).optional(),
  resolutionCheck: z.object({ format: z.literal(1), outcome: z.enum(["distinct", "proposal", "question", "blocked"]), explanation: text }).strict().optional(),
  pendingChanges: pendingChangesSchema.optional(),
  specificationUpdates: specificationUpdatesSchema.optional(),
  reviewChanges: z.array(z.discriminatedUnion("type", [
    z.object({ type: z.literal("revise"), sourceID: z.string(), requirementID: z.string(), statement: text, rationale: text, acceptance: z.array(text).min(1).max(8), reason: text }).strict(),
    z.object({ type: z.literal("reject"), sourceID: z.string(), requirementID: z.string(), reason: text }).strict(),
    z.object({ type: z.literal("archive-feature"), sourceID: z.string(), epicID: z.string(), reason: text }).strict(),
  ])).max(30).optional(),
}).strict();
export type Analysis = z.infer<typeof analysisSchema>;

/** Engine-built result only. Never use this schema for a model response: the
 * write boundary independently reconstructs and compares the complete ledger. */
export const stagedDefinitionAnalysisSchema = analysisSchema.extend({ assessments: z.array(accumulatedAssessmentProposal).length(1) });

/** Tooltips are explanatory metadata; malformed entries must not discard product proposals. */
export function parseDiscoveryAnalysis(raw: unknown): { result: Analysis; omittedConcepts: number } {
  let omittedConcepts = 0;
  let input = raw;
  if (raw && typeof raw === "object" && !Array.isArray(raw) && "questions" in raw && Array.isArray(raw.questions)) {
    input = { ...raw, questions: raw.questions.map((question: unknown) => {
      if (!question || typeof question !== "object" || Array.isArray(question) || !("concepts" in question) || !Array.isArray(question.concepts)) return question;
      // Keep array bounds and container validation strict. Only individual entries
      // in an otherwise valid-size metadata array may be omitted.
      if (question.concepts.length > 8) return question;
      const concepts = question.concepts.filter((concept: unknown) => {
        const valid = conceptSchema.safeParse(concept).success;
        if (!valid) omittedConcepts++;
        return valid;
      });
      return { ...question, concepts };
    }) };
  }
  return { result: analysisSchema.parse(input), omittedConcepts };
}

export const scanAnalysisSchema = analysisSchema.extend({ requirements: analysisSchema.shape.requirements.max(100) });
export const scanBatchAnalysisSchema = scanAnalysisSchema.extend({
  requirements: scanAnalysisSchema.shape.requirements.max(20),
  moreWork: z.boolean().default(false),
});
export type ScanBatch = {
  excerpts: { sourceID: string; start: number; end: number }[];
  depth: number; attempts: number; timedOut?: boolean; output?: Analysis;
};
export type ScanWork = { version: 1; bindingID: string; batches: ScanBatch[]; resumedFrom?: string };

export const answerSchema = z.object({
  kind: z.enum(["answer", "delegation", "deferral"]),
  // Keep the human's exact text; trim is used only to check non-emptiness.
  text: z.string().min(1).max(12000).refine((value) => value.trim().length > 0, "Answer cannot be blank"),
}).strict();
export type Answer = z.infer<typeof answerSchema>;

export const reviewActionSchema = z.enum(["accepted", "rejected", "changes-requested"]);
export type ReviewAction = z.infer<typeof reviewActionSchema>;
export const submissionSchema = z.object({
  id: z.string().uuid(),
  input: z.discriminatedUnion("type", [
    z.object({ type: z.literal("answer"), questionID: z.string(), questionText: z.string(), sourceID: z.string().nullable(), answer: answerSchema, fingerprint: z.string().min(1).max(100000).optional(), reviewedRevision: z.number().int().positive().optional() }).strict(),
    z.object({ type: z.literal("note"), text: answerSchema.shape.text, epicID: z.string() }).strict(),
    z.object({ type: z.literal("review"), requirementID: z.string(), requirementText: z.string().min(1).max(12000), fingerprint: z.string().min(1).max(100000), action: reviewActionSchema, note: z.string().max(12000), reviewedRevision: z.number().int().positive().optional() }).strict(),
  ]),
  auto: z.boolean(), research: z.boolean(),
  replaces: z.string().uuid().optional(),
}).strict().superRefine(({ input }, context) => {
  if (input.type === "review" && input.action === "changes-requested" && !input.note.trim()) context.addIssue({ code: z.ZodIssueCode.custom, path: ["input", "note"], message: "Describe the changes you want before requesting changes." });
});
export const overlapFollowupSchema = z.object({
  format: z.literal(1), discoveryJobID: z.string().min(1),
  requirementIDs: z.array(z.string().min(1)), triggerSourceIDs: z.array(z.string().min(1)).min(1).max(8),
  state: z.enum(["pending", "completed"]), candidateCount: z.number().int().nonnegative(),
  pairs: z.array(z.object({ requirementIDs: z.tuple([z.string().min(1), z.string().min(1)]),
    status: z.enum(["pending", "completed", "skipped"]), jobID: z.string().optional(), reason: z.string().optional(),
  }).strict()).max(3),
}).strict();
export type Submission = z.infer<typeof submissionSchema> & {
  projectID: string; status: "queued" | "saved" | "processing" | "completed" | "needs-attention" | "superseded";
  applied: boolean; appliedSourceID?: string; conflict?: boolean; submittedAt: string; jobID?: string; diagnostic?: string;
  /** Exact immutable revision that first applied this input; absent on older saved submissions. */
  appliedRevision?: number;
  /** Explicit archive of an unapplied conflicting review; original diagnostic/input remain intact. */
  archivedAt?: string;
  response?: string;
  /** Server-captured evidence at submission/reviewed revision; absent on legacy submissions. */
  decisionBasis?: z.infer<typeof decisionBasisSchema>;
  /** Server-captured, publication-enforced scope; absent means conservative legacy/general input. */
  answerScope?: AnswerScope;
  overlapFollowup?: z.infer<typeof overlapFollowupSchema>;
  /** Explicit human decisions scoped to this saved response; original records stay unchanged. */
  resolutions?: import("./submission-resolution.js").SavedResponseResolution[];
  /** Durable preflight result; input/approval is already saved, inference not started. */
  contextBlock?: Pick<NonNullable<Job["context"]>, "revision" | "characters" | "budget" | "epicIDs" | "sectionCharacters">;
};

export const telemetrySchema = z.object({
  actualModel: z.object({ providerID: z.string(), modelID: z.string() }),
  usage: z.object({ input: z.number().finite().nonnegative(), output: z.number().finite().nonnegative(),
    reasoning: z.number().finite().nonnegative(),
    cache: z.object({ read: z.number().finite().nonnegative(), write: z.number().finite().nonnegative() }).optional() }).nullable(),
  runtimeReportedCost: z.number().finite().nonnegative().nullable(),
});
export type Telemetry = z.infer<typeof telemetrySchema>;

export type Job = {
  /** Recorded lifecycle times, optional for older/portable saved jobs. */
  createdAt?: string; startedAt?: string; finishedAt?: string;
  id: string; projectID: string; expectedRevision: number;
  kind?: "scan" | "definition-joint-review" | "definition-scope-review" | "definition-mixed-review" | "definition-change-review" | "definition-change-group" | "organization-check";
  status: "pending" | "running" | "completed" | "failed" | "cancelled" | "interrupted" | "stale";
  model: ModelSelection; leaseUntil: number | null;
  /** Portable completed-check ledger, not a full runtime/navigation transcript. */
  portableReceipt?: 1;
  /** Local metadata measurements only; absence means not measured by this version. */
  discoveryMetrics?: import("./discovery-diagnostics.js").DiscoveryMetrics;
  diagnostic?: string; sessionID?: string; result?: Analysis; telemetry?: Telemetry;
  organizationCheck?: import("./organization-check.js").OrganizationCheck;
  context?: { revision: number; focusEpicID: string | null; characters: number; budget: number; includedIDs: string[]; omittedIDs: string[]; epicIDs?: string[]; version?: string; sectionCharacters?: Record<string, number>;
    partial?: boolean; taskRecordIDs?: string[]; indexedIDs?: string[]; selectionReason?: string;
    epicContextBudget?: import("./epic-review-types.js").EpicContextBudget;
    isolatedTask?: boolean;
    organizationCheck?: { format: 1; inputKey: string; phase: "read" | "decide" | "check"; index: number };
    gapExploration?: { targetRecordID: string; check?: z.infer<typeof gapCheckSchema> };
    gapRetrieval?: boolean;
    epicReview?: import("./epic-review-types.js").EpicReview;
    definitionAssessment?: { format: 1; epicID: string; inputKey: string; staged?: { policy: "exact-batches-v1"; planKey: string; baselineKey?: string } };
    definitionChangeReview?: { format: 1 | 2 | 3; taskKey: string; currentInputKey: string };
    definitionChangeGroupReview?: z.infer<typeof import("./definition-change-group.js").definitionChangeGroupMarkerSchema>;
    definitionJointReview?: { format: 1; policy: "definition-joint-review-v1"; candidateKey: string; contextKey: string; snapshotKey: string };
    definitionScopeReview?: { format: 1; policy: "definition-review-scope-v1"; scopeKey: string; contextKey: string; snapshotKey: string };
    definitionMixedReview?: { format: 1; policy: "definition-mixed-review-v1"; requestKey: string; assemblyKey: string; contextKey: string; snapshotKey: string };
    readinessQuestions?: import("./readiness-questions.js").ReadinessQuestionTask;
    readinessStage?: { policy: "exact-readiness-batches-v1"; planKey: string; step: number; phase: "read" | "check" };
    decisionProjection?: { format: 1; omittedReviewSourceIDs: string[]; retainedReviewNoteSourceIDs: string[]; projectedReceiptSourceIDs?: string[] };
    refinementOnly?: boolean;
    refinementStage?: { policy: "exact-refinement-batches-v1" | "exact-resolution-batches-v1" | "exact-decomposition-batches-v1"; planKey: string; step: number; phase: "read" | "check" };
    /** Soft stopping target; a completed package may exceed it. */
    questionTarget?: number;
    refinementTarget?: { requirementID: string; fingerprint: string; contextKey?: string };
    refinementPair?: { requirementIDs: [string, string]; contextKey: string; includeUnapproved?: boolean; triggerSourceIDs?: string[] };
    submissionIDs?: string[];
    submissionStage?: { policy: "exact-submission-batches-v1"; planKey: string; step: number; phase: "read" | "check" };
    answerGroupStage?: { policy: "exact-answer-group-v1"; planKey: string; step: number; phase: "read" | "check" | "repair" };
    reviewSourceIDs?: string[];
    scopedAnswerSourceIDs?: string[];
    submissionAuthorizationSourceIDs?: string[];
    submissionPriorRejection?: string;
    submissionDraftPolicy?: "legacy" | "product-rationale-v1";
    reviewChangeSourceIDs?: string[];
    losslessCompaction?: { originalCharacters: number; sharedTexts: number; references: number };
    identifierCompaction?: { originalCharacters: number; identifiers: number; references: number };
    structureCompaction?: { originalCharacters: number; tables: number; rows: number };
    compaction?: { originalCharacters: number; omittedQuestionConcepts: number; duplicateIndexEntries: number } };
  researchEvidence?: ResearchEvidence[];
  helpRequest?: QuestionHelpRequest;
  helpResponse?: QuestionHelpResponse;
  gapReport?: GapReport;
  epicReviewReport?: import("./epic-review-types.js").EpicReviewReport;
  retrievalWork?: import("./gap-retrieval.js").RetrievalWork;
  scan?: { workspaceKey: string; snapshot: Project["scans"][number]; sources: Project["sources"] };
  scanWork?: ScanWork;
  definitionWork?: import("./definition-stages.js").DefinitionWork;
  definitionChangeWork?: import("./definition-change-schema.js").DefinitionChangeWork;
  definitionChangeGroupWork?: import("./definition-change-group.js").DefinitionChangeGroupWork;
  readinessWork?: import("./readiness-stages.js").ReadinessWork;
  submissionWork?: import("./submission-stages.js").SubmissionWork;
  answerGroupWork?: import("./answer-group.js").AnswerGroupWork;
  answerGroupProgress?: { answers: number; completed: number; total: number; phase: "read" | "check" | "repair" | "complete"; evidencePage?: { completed: number; total: number } };
  answerGroupClarification?: { jobID: string; reason: string; conflictIDs: string[]; savedText?: string; previousText?: string };
  refinementWork?: import("./refinement-stages.js").RefinementWork;
  /** Attempts dispatched by this job only; reused receipts are not new calls. */
  refinementRequests?: number;
  refinementStageProgress?: { completed: number; total: number; phase: "read" | "check" | "complete" };
  /** Metadata-only browser projection; never a request grant by itself. */
  submissionAllowance?: { step: number; attempts: number; limit: number; canExtend: boolean; recovery?: "headerless-sse-v1" | "target-originals-v1" | "saved-decision-correction-v1" };
  submissionProgress?: { completed: number; total: number; phase: "read" | "check" | "complete" };
  submissionConflict?: import("./submission-resolution.js").SavedResponseConflict;
  readinessProgress?: { completed: number; total: number; phase: "read" | "check" | "complete" };
  definitionBlock?: { format: 1; reason: string; kind?: import("./definition-evidence-issue.js").DefinitionBlockKind };
  definitionInterruption?: import("./definition-interruption.js").DefinitionInterruption;
  /** Browser-safe checkpoint summary; batch outputs remain in the local store. */
  scanProgress?: { completed: number; total: number; capturedAt: string; resumable: boolean };
};

export class StaleRevisionError extends Error {
  constructor() { super("Project changed. Refresh it before retrying; no newer decisions were overwritten."); }
}

/** A source may be relevant history without authorizing a new requirement. */
export function requirementEvidenceIssues(project: Project): Map<string, string | undefined> {
  const superseded = new Set(project.sources.flatMap((source) => source.supersedes ? [source.supersedes] : []));
  const accepted = new Set(project.requirements.filter((item) => item.status === "accepted").flatMap((item) => item.sourceIDs));
  return new Map(project.sources.map((source) => {
    const issue = superseded.has(source.id) ? "superseded source; historical evidence cannot authorize new requirements"
      : ["initial", "note", "answer", "workspace"].includes(source.kind) || source.kind === "rejection" && source.requirementID
        || source.kind === "confirmation" && accepted.has(source.id) ? undefined
      : source.kind === "delegation" ? "delegated choice; permission is not a resolved product decision"
      : source.kind === "deferral" ? "deferred decision; the choice remains unresolved"
      : "review source does not support a currently accepted requirement";
    return [source.id, issue];
  }));
}

export function requirementEvidenceIDs(project: Project): string[] {
  return [...requirementEvidenceIssues(project)].filter(([, issue]) => !issue).map(([id]) => id);
}

export function validateRequirementEvidence(project: Project, requirements: Analysis["requirements"]) {
  const issues = requirementEvidenceIssues(project);
  for (const [index, item] of requirements.entries()) {
    const seen = new Set<string>();
    for (const id of item.sourceIDs) {
      const issue = seen.has(id) ? "duplicate source ID" : issues.has(id) ? issues.get(id) : "missing source (question, requirement and research IDs are not source IDs)";
      if (issue) throw new Error(`Requirement ${index + 1}${item.localID ? ` (${item.localID})` : ""} cites invalid evidence ${JSON.stringify(id)}: ${issue}. No proposals were applied; saved submissions are retained.`);
      seen.add(id);
    }
  }
}

export function validateAnalysisReferences(project: Project, result: Analysis, batchQuestions = false) {
  const knownEvidence = new Set([...project.sources, ...project.requirements, ...project.questions, ...project.research].map((r) => r.id));
  for (const question of result.questions) {
    validateConcepts(question);
    if (question.evidenceIDs?.some((id) => !knownEvidence.has(id))) throw new Error("Question references missing project evidence.");
    validateQuestionUpdateTargets(project, question);
  }
  validateRequirementEvidence(project, result.requirements);
  const retired = new Set<string>();
  for (const item of result.retireQuestions) {
    const question = project.questions.find((question) => question.id === item.questionID);
    if (!question || !["pending", "deferred"].includes(question.status) || retired.has(item.questionID)) {
      throw new Error("Only an existing pending/deferred question can be retired once per analysis.");
    }
    retired.add(item.questionID);
  }
  // Exact duplicate prevention is deterministic; semantic duplicates still need review.
  const seen = new Set(project.questions.filter((item) => item.status !== "retired" && !retired.has(item.id))
    .map((item) => wordingKey(item.text)));
  for (const item of result.questions) {
    const key = wordingKey(item.text);
    if (seen.has(key)) throw new Error("Analysis repeated an existing question without retiring it.");
    seen.add(key);
  }
  const pending = project.questions.filter((item) => item.status === "pending" && !retired.has(item.id)).length;
  if (!batchQuestions && result.questions.length && pending + result.questions.length > 5) throw new Error("Analysis exceeds the five-question active batch limit.");
  const requirements = new Set(project.requirements.map((item) => wordingKey(item.statement)));
  for (const item of result.requirements) {
    const key = wordingKey(item.statement);
    if (requirements.has(key)) throw new Error("Analysis repeated an existing requirement instead of preserving its stable ID.");
    requirements.add(key);
  }
}

/** Targets restrict writes; supporting citations retain the original evidence and
 * dependency links. Absence preserves every legacy question's original scope. */
export const questionUpdateTargetsErrorMessage = "Question update targets must cite existing active requirements in the question's own feature.";
export function validateQuestionUpdateTargets(project: Project, question: Analysis["questions"][number], defaultEpicID?: string) {
  const epicID = question.epicID ?? defaultEpicID;
  if (question.updateTargets && (epicID === "project" || question.updateTargets.requirementIDs.some(id =>
    !question.evidenceIDs?.includes(id) || !project.requirements.some(r => r.id === id && r.epicID === epicID && r.status !== "rejected"
      && project.epics.some(e => e.id === r.epicID && !e.archived)))))
    throw new Error(questionUpdateTargetsErrorMessage);
}

/** Optional presentation metadata must not prevent otherwise valid discovery work. */
export function validConcepts(question: Parameters<typeof validateConcepts>[0]): Concept[] {
  const concepts: Concept[] = [];
  for (const concept of question.concepts ?? []) {
    try {
      validateConcepts({ ...question, concepts: [...concepts, concept] });
      concepts.push(concept);
    } catch {
      // Keep only exact, unambiguous, non-overlapping references; never guess a span.
    }
  }
  return concepts;
}

/** Exact field references prevent invented or overlapping highlights. */
export function validateConcepts(question: { text: string; whyItMatters: string; options: { label: string; consequence: string }[]; concepts?: Concept[] }) {
  const spans = new Map<string, Array<[number, number]>>();
  for (const concept of question.concepts ?? []) {
    const optionField = concept.field === "label" || concept.field === "consequence";
    if (optionField !== (concept.optionIndex !== undefined)) throw new Error("Concept option reference does not match its field.");
    const value = concept.field === "text" || concept.field === "whyItMatters" ? question[concept.field]
      : question.options[concept.optionIndex!]?.[concept.field];
    const start = value?.indexOf(concept.phrase) ?? -1;
    if (start < 0 || value!.indexOf(concept.phrase, start + 1) >= 0) throw new Error("Concept phrase must appear exactly once in its field.");
    const key = `${concept.field}:${concept.optionIndex ?? ""}`;
    const ranges = spans.get(key) ?? [];
    const end = start + concept.phrase.length;
    if (ranges.some(([a, b]) => start < b && end > a)) throw new Error("Concept highlights cannot overlap.");
    ranges.push([start, end]); spans.set(key, ranges);
  }
}
