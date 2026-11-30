import { z } from "zod";
import { questionUpdateTargetsSchema, type Project } from "./model.js";

/** Dispatch only. Never reinterpret saved question metadata or paid receipts.
 * Broad questions omit write-target metadata. Targeted questions name one
 * explicit non-project feature and only its active, available requirements. */
export function questionTargetDispatchSchema(project: Project, base: z.AnyZodObject, availableIDs: string[],
  allowedEpicIDs: string[], writeTargets?: Set<string>) {
  const available = new Set(availableIDs), allowed = new Set(allowedEpicIDs);
  const active = new Set(project.epics.filter(e => !e.archived && e.id !== "project" && allowed.has(e.id)).map(e => e.id));
  const groups = new Map<string, string[]>();
  for (const r of project.requirements) if (available.has(r.id) && active.has(r.epicID) && r.status !== "rejected"
    && (!writeTargets || writeTargets.has(r.id)) && base.shape.epicID.safeParse(r.epicID).success) {
    const ids = groups.get(r.epicID) ?? []; ids.push(r.id); groups.set(r.epicID, ids);
  }
  // Keep the full question body once in JSON schema, not once per feature.
  const broad = z.object({ updateTargets: z.undefined().optional() }).passthrough();
  const targeted = [...groups].map(([epicID, ids]) => z.object({
    epicID: z.literal(epicID),
    updateTargets: questionUpdateTargetsSchema.extend({
      requirementIDs: z.array(z.enum(ids as [string, ...string[]])).min(1).max(8)
        .refine(ids => new Set(ids).size === ids.length, "Question targets must be unique."),
    }),
  }).passthrough());
  const metadata = targeted.length ? z.union([broad, targeted[0]!, ...targeted.slice(1)]) : broad;
  return z.intersection(base, metadata).refine(q => !q.updateTargets
    || q.updateTargets.requirementIDs.every((id: string) => q.evidenceIDs?.includes(id)), "Cite every question update target in evidenceIDs.");
}
