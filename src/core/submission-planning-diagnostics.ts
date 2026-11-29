import { z } from "zod";

const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
/** Local routing observations only; never evidence, a saved layout or permission. */
export const submissionPlanningSchema = z.object({
  policy: z.enum(["scoped-check-first-v1", "read-layout-first-v1", "retained-explicit-layout"]),
  origin: z.enum(["fresh", "retained"]),
  proposalPolicy: z.enum(["scoped-target-v1", "scoped-review-target-v1", "saved-answer-first-v1"]).nullable(),
  proposal: z.enum(["selected", "not-requested", "not-scoped-answer", "support-unavailable", "record-limit",
    "context-limit", "draft-headroom", "check-capacity", "single-batch", "retained-selected", "retained-all-read"]),
  proposalRecords: count.nullable(), proposalCharacters: count.nullable(),
  budget: z.literal(96000), draftReserve: z.literal(18000),
  readSteps: count.nullable(), checkSteps: count.nullable(),
  contextProbes: count,
}).strict();
export type SubmissionPlanningDiagnostic = z.infer<typeof submissionPlanningSchema>;
