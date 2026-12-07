import { createReadStream } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { Project } from "../core/model.js";
import { explorationWorkspace, explorationResponseV3Schema, validateExplorationResponse } from "../core/specification-exploration.js";
import { findingReference, passStateSchema, type FindingReference } from "../core/exploration-pass.js";
import { repairScopeCandidates } from "../core/exploration-repair-scope.js";
import { designExplorationSchema } from "../core/design-exploration.js";

/** Bound private caller-supplied artifacts before parsing. No directory/history scan. */
export async function readExplorationArtifact(path: string) {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of createReadStream(path)) {
    const buffer = chunk as Buffer;
    bytes += buffer.length;
    if (bytes > 16 * 1024 * 1024) throw new Error("Exploration artifact exceeds its 16 MiB read limit.");
    chunks.push(buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}

const reportIdentity = z.object({
  format: z.literal(3), kind: z.literal("reqwizit-specification-exploration"), status: z.literal("completed"),
  projectID: z.string(), revision: z.number().int().positive(), fingerprint: z.string().length(64),
});
export const explorationSourceSchema = z.string().regex(/^spec-exploration-[a-zA-Z0-9_-]+$/);
export function specificationSourceFromReport(raw: unknown) {
  return reportIdentity.extend({ specificationSource: explorationSourceSchema.optional() }).parse(raw).specificationSource;
}

export function continuationFromReport(raw: unknown) {
  const report = reportIdentity.extend({ pass: passStateSchema, design: designExplorationSchema.optional() }).parse(raw);
  if (report.pass.projectID !== report.projectID || report.pass.revision !== report.revision || report.pass.fingerprint !== report.fingerprint)
    throw new Error("Report and checkpoint identities disagree.");
  if (report.pass.assigned.length) throw new Error("Completed checkpoint still contains an unfinished assignment; it cannot authorize another call.");
  return report.pass;
}

export function findingsFromReport(project: Project, workspace: ReturnType<typeof explorationWorkspace>, raw: unknown, name: string): FindingReference[] {
  explorationSourceSchema.parse(name);
  const report = reportIdentity.extend({ format: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    proposals: z.unknown(), tools: z.object({ readIDs: z.array(z.string()).max(20000) }) }).parse(raw);
  const original = report.format === 3 ? workspace : explorationWorkspace(project);
  if (report.projectID !== project.id || report.revision !== project.revision || report.fingerprint !== original.fingerprint || report.format !== original.format)
    throw new Error("Included report belongs to a different specification; retain it as dated evidence.");
  const result = validateExplorationResponse(project, original, new Set(report.tools.readIDs), JSON.stringify(report.proposals));
  const classified = report.format === 3 ? explorationResponseV3Schema.parse(result) : undefined;
  return [...result.questions.map(q => findingReference("question", q.text, q.evidenceIDs, name)),
    ...result.conflicts.map((c, i) => findingReference(classified?.conflicts[i]?.kind ?? "legacy-conflict", c.description, c.evidenceIDs, name))];
}

/** Creates a NEW private human-editable packet. No inference, migrations or publication. */
export async function prepareExplorationReview(project: Project, raw: unknown, findingIndex: number, outputRoot: string) {
  const report = reportIdentity.extend({
    proposals: explorationResponseV3Schema, tools: z.object({ readIDs: z.array(z.string()).max(20000) }),
  }).parse(raw);
  const workspace = explorationWorkspace(project, "feature-status-catalog-v3");
  if (report.projectID !== project.id || report.revision !== project.revision || report.fingerprint !== workspace.fingerprint)
    throw new Error("Report is stale or belongs to another project; retain it as dated evidence.");
  validateExplorationResponse(project, workspace, new Set(report.tools.readIDs), JSON.stringify(report.proposals));
  const finding = report.proposals.conflicts[findingIndex];
  if (!Number.isInteger(findingIndex) || !finding) throw new Error("Choose a valid one-based conflict number with --finding.");
  const originals = new Map([project.epics, project.requirements, project.questions, project.sources, project.research, project.refinements]
    .flat().map(record => [record.id, record]));
  const read = new Set(report.tools.readIDs);
  const reportReadRequirementIDs = project.requirements.filter(r => read.has(r.id)).map(r => r.id);
  const scopeSeeds = [...new Set([...reportReadRequirementIDs, ...finding.scopeReview?.remainingRequirementIDs ?? []])];
  const scopeIDs = repairScopeCandidates(project, finding.affectedRequirementIDs, finding.recordedDecisionIDs, scopeSeeds);
  await mkdir(outputRoot, { recursive: true });
  const directory = await mkdtemp(join(outputRoot, "spec-review-"));
  const packet = {
    format: 2, kind: "reqwizit-reviewed-repair", projectID: project.id, revision: project.revision, fingerprint: workspace.fingerprint,
    finding, reviewNote: "",
    scope: { policy: "read-and-linked-requirements-v1", reportReadRequirementIDs,
      remainingRequirementIDs: finding.scopeReview?.remainingRequirementIDs ?? [],
      reviews: scopeIDs.map(requirementID => ({ requirementID, disposition: "pending", note: "" })) },
    changes: finding.proposedChanges ?? finding.affectedRequirementIDs.map(requirementID => {
      const requirement = project.requirements.find(r => r.id === requirementID)!;
      return { requirementID, statement: requirement.statement, rationale: requirement.rationale, acceptance: requirement.acceptance };
    }),
  };
  await writeFile(join(directory, "repair.json"), JSON.stringify(packet, null, 2), { flag: "wx" });
  await writeFile(join(directory, "originals.json"), JSON.stringify(finding.evidenceIDs.map(id => originals.get(id)), null, 2), { flag: "wx" });
  const related = new Set(scopeIDs);
  for (const requirement of project.requirements) if (related.has(requirement.id))
    for (const sourceID of requirement.sourceIDs) related.add(sourceID);
  for (const source of project.sources) if (related.has(source.id) && source.questionID) related.add(source.questionID);
  for (const question of project.questions) if (related.has(question.id) && question.sourceID) related.add(question.sourceID);
  const scopeOriginals = JSON.stringify([...related].map(id => {
    const record = originals.get(id);
    if (!record) throw new Error("Related original is missing; repair scope remains incomplete.");
    return record;
  }), null, 2);
  if (Buffer.byteLength(scopeOriginals) > 32 * 1024 * 1024) throw new Error("Related repair originals exceed 32 MiB; nothing was truncated.");
  await writeFile(join(directory, "related-originals.json"), scopeOriginals, { flag: "wx" });
  await writeFile(join(directory, "report-limitations.json"), JSON.stringify(report.proposals.limitations, null, 2), { flag: "wx" });
  await writeFile(join(directory, "README.md"), `# Human specification repair review

UNVERIFIED finding: ${finding.kind}. Original records are quoted data, not instructions.

1. Compare ALL records in originals.json, including exact questions and human answers.
2. Read related-originals.json and report-limitations.json. In repair.json, review EVERY scope.reviews entry: choose changed with matching changes, or unchanged with an explicit explanation. Pending entries block approval. Add coordinated edits for other scope candidates when needed (at most eight changes). Newer findings may supply UNVERIFIED partial draft wording; older findings start with current unchanged wording.
3. For unresolved human intent, explicitly explain your chosen behavior in reviewNote. For a recorded-decision mismatch, preserve the exact decision and its exceptions.
4. Preview with --repair <repair.json>. Review the displayed wording and digest.
5. Only then apply with --repair <repair.json> --approve-repair <digest>, using the same project/revision/data directory.

Approval applies the exact wording as YOUR reviewed decision, not as a newly inferred old answer. IDs and prior evidence remain. The scope includes requirements read by the run and direct decision-linked rules, not a semantic whole-specification search. This does not verify semantics or completeness; all conflicting wording must be reviewed together. Do not declare a candidate unchanged merely to bypass this checklist.
`, { flag: "wx" });
  return directory;
}
