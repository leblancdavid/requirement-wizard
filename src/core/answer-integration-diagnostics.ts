import { z } from "zod";

export const answerIntegrationReasons = {
  shared: "Compatible new answers share one evidence read/check schedule while retaining their own feature and target permissions.",
  "retained-group": "The original shared group is continuing with its saved steps and spent attempts.",
  "separate-action": "This action processes responses individually; shared integration is available through the specification workflow.",
  research: "Research permission in the selected responses prevents shared no-research integration.",
  "already-started": "This response already has paid or started work. Its original processing path and attempts are retained.",
  "scoped-answer": "This targeted answer is processing individually; no compatible scoped cohort was selected. Its exact target permissions remain unchanged.",
  "other-input": "Reviews, notes, deferred choices and delegated choices retain their individual processing paths.",
  resolution: "This answer belongs to a duplicate/conflict resolution task and must stay on that task.",
  "different-features": "This run kept answers from different features separate under its original processing policy.",
  "single-answer": "Only one response was available in the submitted set. Save several answers before submitting to allow eligible grouping.",
  "single-compatible-answer": "No second compatible new answer with the same scoped/unscoped processing policy was available in the submitted set.",
  "context-budget": "The exact combined evidence cannot fit a shared schedule. Individual work was selected before any shared request started.",
  "estimated-cost": "The new shared schedule is estimated to need more requests than individual processing. Individual work was selected before any shared request started; repairs and actual frozen drafts can change the final cost.",
  ineligible: "The saved answer does not meet the current exact-source eligibility checks for shared integration.",
} as const;
const requests = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const legacyCost = z.object({ policy: z.literal("complete-evidence-estimate-v1"),
  sharedReadRequests: requests, sharedVerificationProxyRequests: requests, individualRequests: requests,
  selected: z.enum(["shared", "individual"]), uncertainty: z.literal("draft-lookups-and-repairs-unknown") }).strict();
export const answerIntegrationCostSchema = z.discriminatedUnion("policy", [legacyCost,
  legacyCost.extend({ policy: z.literal("draft-headroom-estimate-v2"),
    headroom: z.object({ sharedCharacters: z.union([z.literal(24000), z.literal(48000)]), individualCharacters: z.literal(18000),
      sharedWithoutDraft: requests, individualWithoutDraft: requests,
      basis: z.enum(["reserved-draft", "draftless-fallback"]) }).strict() }).strict()]);
export type AnswerIntegrationCost = z.infer<typeof answerIntegrationCostSchema>;
export const answerFitBreakdownSchema = z.object({ kind: z.enum(["pinned-input", "evidence-unit"]),
  budget: requests, packetCharacters: requests, draftReserve: requests,
  pinnedRecords: requests, pinnedRawCharacters: requests, unitRecords: requests, unitRawCharacters: requests,
  supportRecords: requests, supportRawCharacters: requests }).strict();
export type AnswerFitBreakdown = z.infer<typeof answerFitBreakdownSchema>;
export const answerCohortSearchSchema = z.object({ policy: z.literal("bounded-cohorts-v1"),
  attemptedGroups: z.number().int().min(0).max(16), pinnedInput: requests, evidenceUnit: requests, batchLimit: requests,
  unknownFit: requests, higherEstimatedCost: requests, selectedAnswers: z.number().int().min(0).max(5), searchLimitReached: z.boolean(),
  elapsedMs: z.number().finite().nonnegative().optional(), fitFailures: z.array(answerFitBreakdownSchema).max(16).optional() }).strict();
export type AnswerCohortSearch = z.infer<typeof answerCohortSearchSchema>;
export const answerIntegrationSchema = z.object({ format: z.literal(1), reason: z.enum(Object.keys(answerIntegrationReasons) as [keyof typeof answerIntegrationReasons, ...(keyof typeof answerIntegrationReasons)[]]),
  selectedResponses: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER), compatibleAnswers: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  groupedAnswers: z.number().int().min(0).max(5),
  cost: answerIntegrationCostSchema.optional(),
  cohortSearch: answerCohortSearchSchema.optional(),
}).strict();
export type AnswerIntegrationDiagnostic = z.infer<typeof answerIntegrationSchema>;
