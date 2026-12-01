import type Database from "better-sqlite3";
import { projectFields } from "../core/model.js";
import type { DecisionEvidenceProject } from "../core/decision-availability.js";

const evidence = projectFields.pick({ sources: true, questions: true, requirements: true, epics: true });

/** Read all identity inputs, in original order, without decoding unrelated large
 * assessment/activity payloads. This projection cannot authorize any other task. */
export function readRefinementEvidence(db: Database.Database, projectID: string, revision: number): DecisionEvidenceProject {
  // Sort only chunk identities. Sorting reconstructed object text repeatedly
  // copies the much larger historical bodies into SQLite's temporary sorter.
  // Still reconstruct the entire document: unrelated corruption/missing chunks
  // must not disappear merely because this caller needs only four fields.
  // Keep these storage fences aligned with revision_documents.
  const row = db.prepare(`SELECT json_extract(
    CASE WHEN NOT json_valid(r.payload) THEN r.payload
      WHEN json_type(r.payload, '$.__reqwizitRevision') IS NULL THEN r.payload
      WHEN json_extract(r.payload, '$.__reqwizitRevision') != 1 OR json_extract(r.payload, '$.policy') != 'exact-json-chunks-v1'
        THEN json('Unsupported revision storage format')
      ELSE (SELECT CASE WHEN count(*) = json_array_length(r.payload, '$.chunks')
        THEN group_concat(coalesce((SELECT o.payload FROM revision_objects o WHERE o.digest=ordered.digest),
          json('Missing historical object; no evidence was omitted')), '')
        ELSE json('Missing historical object; no evidence was omitted') END FROM
        (SELECT c.value AS digest FROM json_each(r.payload, '$.chunks') c ORDER BY CAST(c.key AS INTEGER)) ordered)
    END, '$.sources', '$.questions', '$.requirements', '$.epics') AS evidence
    FROM revisions r WHERE project_id=? AND revision=?`).get(projectID, revision) as { evidence: string } | undefined;
  if (!row) throw new Error("Project or revision not found.");
  const [sources, questions, requirements, epics] = JSON.parse(row.evidence) as unknown[];
  return evidence.parse({ sources, questions, requirements, epics });
}
