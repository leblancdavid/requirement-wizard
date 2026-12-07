import { z } from "zod";
import type { Project, Analysis } from "./model.js";
import type { ContextPack } from "./context.js";
import { requirementDecisionUnitIndex } from "./epic-linked-evidence.js";
import { guardrailVerdictSchema } from "./epic-review-types.js";

const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const epicDecisionEventSchema = z.object({
  phase: z.enum(["discover", "validate", "complete"]), batch: count.max(16),
  receipt: count.max(32), request: count.nullable(), reused: z.boolean(),
  outcome: z.enum(["kept", "removed", "evidence-blocked", "attempt-limit", "response-limit", "empty-screen", "citation-rejected"]),
  questionsBefore: count, questionsAfter: count,
  requirementsBefore: count, requirementsAfter: count,
  removedQuestionIndexes: z.array(count).max(1000),
  removedRequirementIndexes: z.array(count).max(1000),
  rejectionReason: z.enum(["not-reported-by-verifier", "reported-by-verifier"]).nullable(),
  evidence: z.object({
    scope: z.literal("direct-requirement-and-question-answer-links"),
    status: z.enum(["measured", "unavailable"]),
    includedRecords: count, omittedRecords: count, characters: count, budget: count,
    missingLinkedRecords: count.nullable(), missingQuestions: count.nullable(), missingAnswers: count.nullable(),
    outsideOriginalUnion: count.nullable(),
  }).strict(),
}).strict();
export type EpicDecisionEvent = z.infer<typeof epicDecisionEventSchema>;
export const epicDecisionTraceSchema = z.object({ format: z.literal(1),
  events: z.array(epicDecisionEventSchema).max(96), omittedEvents: count }).strict();

/** One job-local index, never model authority or a prose-based blocker diagnosis.
 * Report structural missing comparisons without exporting record IDs or bodies. */
export function epicDiagnosticEvidence(project: Project) {
  const units = requirementDecisionUnitIndex(project);
  const questions = new Set(project.questions.map(q => q.id));
  const answers = new Set(project.sources.filter(s => ["answer", "delegation", "deferral"].includes(s.kind)).map(s => s.id));
  return (context: ContextPack): EpicDecisionEvent["evidence"] => {
    const included = new Set(context.manifest.includedIDs), omitted = new Set(context.manifest.omittedIDs);
    const base = { scope: "direct-requirement-and-question-answer-links" as const,
      includedRecords: included.size, omittedRecords: omitted.size,
      characters: context.manifest.characters, budget: context.manifest.budget };
    try {
      const missing = units(included).filter(id => !included.has(id));
      return { ...base, status: "measured", missingLinkedRecords: missing.length,
        missingQuestions: missing.filter(id => questions.has(id)).length,
        missingAnswers: missing.filter(id => answers.has(id)).length,
        outsideOriginalUnion: missing.filter(id => !omitted.has(id)).length };
    } catch {
      // Diagnostics must not invent a zero or replace the workflow's independent
      // validation/error when a linked record is genuinely unavailable.
      return { ...base, status: "unavailable", missingLinkedRecords: null, missingQuestions: null,
        missingAnswers: null, outsideOriginalUnion: null };
    }
  };
}

/** Indexes address the incoming draft at THIS check, not project questions or a
 * stable index across filtering steps. The keep-only verifier supplies no reason. */
export function epicVerdictRemovals(before: Analysis, raw: unknown) {
  const verdict = guardrailVerdictSchema.parse(raw).guardrailVerdict;
  const removedQuestionIndexes = before.questions.flatMap((_q, i) => verdict.keepQuestions.includes(i) ? [] : [i]);
  const removedRequirementIndexes = before.requirements.flatMap((_r, i) => verdict.keepRequirements.includes(i) ? [] : [i]);
  return { removedQuestionIndexes, removedRequirementIndexes,
    rejectionReason: removedQuestionIndexes.length || removedRequirementIndexes.length
      ? verdict.rejections?.length ? "reported-by-verifier" as const : "not-reported-by-verifier" as const : null };
}
