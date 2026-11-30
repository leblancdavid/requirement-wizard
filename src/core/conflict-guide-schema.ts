import { z } from "zod";

const short = z.string().trim().min(1).max(800);
export const conflictGuideSchema = z.object({
  format: z.literal(1),
  question: z.string().trim().min(1).max(600),
  options: z.array(z.object({
    label: z.string().trim().min(1).max(120),
    decision: z.string().trim().min(1).max(3000),
    tradeoff: short, example: z.string().trim().min(1).max(1200),
    changes: z.array(short).min(1).max(4),
    unchanged: z.array(short).min(1).max(4),
    evidenceIDs: z.array(z.string().min(1).max(500)).min(1).max(16)
      .refine(ids => new Set(ids).size === ids.length, "Evidence links must be unique."),
  }).strict()).min(2).max(4),
  recommendation: z.object({ optionIndex: z.number().int().min(0).max(3), reason: short,
    assumptions: z.array(short).max(4) }).strict().nullable(),
  limitations: short,
}).strict().refine(g => !g.recommendation || g.recommendation.optionIndex < g.options.length,
  "Recommend an option that is actually shown.")
  .refine(g => new Set(g.options.map(o => o.label)).size === g.options.length
    && new Set(g.options.map(o => o.decision)).size === g.options.length, "Show distinct decision alternatives.");
export type ConflictGuide = z.infer<typeof conflictGuideSchema>;

export function conflictGuideDecision(previousText: string, option: ConflictGuide["options"][number]) {
  const text = `Keep my already-saved decision:\n${previousText}\n\nAdditional clarification:\n${option.decision}\n\n`
    + "Change only this unresolved behavior in the listed affected rules. Keep all other saved decisions and unrelated conditions unchanged.";
  if (text.length > 12000) throw new Error("The combined decision is too long. Use advanced editing without truncating the saved decision.");
  return text;
}
