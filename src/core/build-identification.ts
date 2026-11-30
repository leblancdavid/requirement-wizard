import { z } from "zod";

/** Public application metadata only; no paths, timestamps or environment values. */
export const buildIdentificationSchema = z.object({
  format: z.literal(1), mode: z.enum(["source", "packaged"]),
  status: z.enum(["identified", "unavailable"]),
  version: z.string().regex(/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?(?:\+[A-Za-z0-9.-]+)?$/).max(80).nullable(),
  commit: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/).nullable(),
  dirty: z.boolean().nullable(), fingerprint: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
}).strict().refine(value => value.status !== "identified" || value.fingerprint !== null,
  "Identified builds require an exact code fingerprint.");
export type BuildIdentification = z.infer<typeof buildIdentificationSchema>;
