import type Database from "better-sqlite3";
import { definitionProgressChanges, type ProgressComparison } from "../core/definition-progress.js";
import { projectSchema, type Project } from "../core/model.js";

/** Optional on-demand view. Keep at most eight tiny results, never snapshots or
 * serialized original evidence. One indexed historical read on a cache miss. */
export class ProgressComparisons {
  private cache = new Map<string, ProgressComparison>();
  cached(projectID: string, revision: number) {
    // At most eight count-only entries; do not parse a large unchanged current
    // snapshot for every active-search status poll.
    for (const result of this.cache.values()) if (result.projectID === projectID && result.revision === revision) return result;
    return undefined;
  }
  read(db: Database.Database, project: Project): ProgressComparison {
    const active = new Set(project.epics.filter(e => !e.archived).map(e => e.id));
    const revisions = project.assessments.filter(a => active.has(a.epicID)).map(a => a.atRevision);
    const baselineRevision = revisions.length ? revisions.reduce((n, revision) => Math.max(n, revision), 0) : null;
    const key = `${project.id}:${project.revision}:${baselineRevision}`;
    const cached = this.cache.get(key);
    if (cached) return cached;
    let result: ProgressComparison = { projectID: project.id, revision: project.revision, baselineRevision,
      status: baselineRevision === null ? "no-assessment" : "unavailable", changes: null };
    if (baselineRevision !== null && baselineRevision <= project.revision) {
      const row = baselineRevision === project.revision ? undefined : db.prepare(
        "SELECT payload FROM revision_documents WHERE project_id = ? AND revision = ?").get(project.id, baselineRevision) as { payload: string } | undefined;
      if (baselineRevision === project.revision || row) {
        // Do not run legacy freshness projection: this comparison needs original
        // answers/requirements, not additional historical assessment snapshots.
        const before = row ? projectSchema.parse(JSON.parse(row.payload)) : project;
        if (before.id !== project.id || before.revision !== baselineRevision) throw new Error("Progress comparison history has inconsistent identity.");
        result = { ...result, status: "available", changes: definitionProgressChanges(before, project) };
      }
    }
    this.cache.set(key, result);
    while (this.cache.size > 8) this.cache.delete(this.cache.keys().next().value!);
    return result;
  }
}
