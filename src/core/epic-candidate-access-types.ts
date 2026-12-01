import { z } from "zod";
import { searchEvidenceSchema, savedEvidenceSearchSchema } from "./gap-navigation.js";

export const candidateLoadSchema = z.object({ retrieveEvidence: z.object({
  format: z.literal(1), recordIDs: z.array(z.string().min(1).max(200)).min(1).max(8),
  reason: z.string().min(1).max(600),
}).strict() }).strict();
export const candidateAccessSchema = z.object({
  fromReceipt: z.number().int().min(0).max(2), attempt: z.number().int().min(1).max(2),
  prefixKey: z.string().regex(/^[a-f0-9]{64}$/), draftKey: z.string().regex(/^[a-f0-9]{64}$/),
  beforeKey: z.string().regex(/^[a-f0-9]{64}$/), afterKey: z.string().regex(/^[a-f0-9]{64}$/),
  request: z.union([candidateLoadSchema, searchEvidenceSchema]),
  searchResult: savedEvidenceSearchSchema.optional(),
}).strict().refine(value => ("searchEvidence" in value.request) === !!value.searchResult,
  "Candidate search must retain its exact navigation result.");
