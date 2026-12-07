import { z } from "zod";
import { searchEvidenceSchema, savedEvidenceSearchSchema } from "./gap-navigation.js";

export const candidateLoadSchema = z.object({ retrieveEvidence: z.object({
  format: z.literal(1), recordIDs: z.array(z.string().min(1).max(200)).min(1).max(8),
  reason: z.string().min(1).max(600),
}).strict() }).strict();
export const candidateAccessSchema = z.object({
  fromReceipt: z.number().int().min(0).max(2), attempt: z.number().int().min(1).max(2),
  loadPolicy: z.enum(["exact-budget-v2", "bounded-admission-v3", "scoped-admission-v4", "idempotent-scoped-v5", "unavailable-scoped-v6"]).optional(),
  windowPolicy: z.literal("connected-window-v1").optional(),
  searchPolicy: z.literal("ranked-literal-v2").optional(),
  prefixKey: z.string().regex(/^[a-f0-9]{64}$/), draftKey: z.string().regex(/^[a-f0-9]{64}$/),
  beforeKey: z.string().regex(/^[a-f0-9]{64}$/), afterKey: z.string().regex(/^[a-f0-9]{64}$/),
  request: z.union([candidateLoadSchema, searchEvidenceSchema]),
  searchResult: savedEvidenceSearchSchema.optional(),
}).strict().refine(value => ("searchEvidence" in value.request) === !!value.searchResult,
  "Candidate search must retain its exact navigation result.")
  .refine(value => !value.loadPolicy || "retrieveEvidence" in value.request,
    "A comparison load policy requires an exact-load request.")
  .refine(value => !value.searchPolicy || "searchEvidence" in value.request,
    "A ranked search policy requires its exact search request.");
