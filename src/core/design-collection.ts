import { z } from "zod";
import { designExplorationSchema } from "./design-exploration.js";

export const designCollectionLimits = { maxRounds: 50, maxEmptyRounds: 3, durationMs: 15 * 60 * 1000 } as const;
export const sustainedDesignCollectionLimits = { maxRounds: 50, durationMs: 15 * 60 * 1000 } as const;
export const singleDesignReviewLimits = { maxRounds: 1, durationMs: 15 * 60 * 1000 } as const;
export const designCollectionReceiptSchema = z.object({
  format: z.literal(3), projectID: z.string(), requestID: z.string().uuid(), revision: z.number().int().positive(),
  reportID: z.string().regex(/^spec-exploration-[a-zA-Z0-9_-]+$/).optional(),
  status: z.enum(["accepted", "finished", "failed"]), diagnostic: z.string().optional(),
  design: designExplorationSchema.extend({ format: z.literal(3) }),
  previousReport: z.string().regex(/^spec-exploration-[a-zA-Z0-9_-]+$/).optional(),
  publication: z.object({ revision: z.number().int().positive(), questionIDs: z.array(z.string()).max(50),
    alreadyPublished: z.boolean() }).strict().optional(),
  collection: z.object({
    format: z.literal(1), questionTarget: z.number().int().min(1).max(50), pendingAtStart: z.number().int().min(0).max(49),
    startedAt: z.string().datetime(),
    limits: z.object({ maxRounds: z.union([z.literal(1), z.literal(50)]), maxEmptyRounds: z.literal(3).optional(), durationMs: z.literal(900000) }).strict(),
    rounds: z.array(z.object({ reportID: z.string().regex(/^spec-exploration-[a-zA-Z0-9_-]+$/),
      maxQuestions: z.number().int().min(1).max(5) }).strict()).max(50),
    found: z.number().int().min(0).max(50), elapsedMs: z.number().min(0).optional(),
    stopReason: z.enum(["target-reached", "no-progress", "round-limit", "time-limit", "cancelled", "failed", "stale", "exhausted"]).optional(),
  }).strict(),
}).strict();
export type DesignCollectionReceipt = z.infer<typeof designCollectionReceiptSchema>;
