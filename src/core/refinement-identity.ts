import { createHash } from "node:crypto";
import { reviewFingerprint, type Job, type Project } from "./model.js";
import { decisionEvidenceSources, type DecisionEvidenceProject } from "./decision-availability.js";

function firstByID<T extends { id: string }>(records: T[]) {
  const index = new Map<string, T>();
  for (const record of records) if (!index.has(record.id)) index.set(record.id, record);
  return index;
}
function contextIndex(project: DecisionEvidenceProject) {
  return { requirements: firstByID(project.requirements), questions: firstByID(project.questions), epics: firstByID(project.epics),
    superseded: new Set(project.sources.flatMap(s => s.supersedes ? [s.supersedes] : [])) };
}

/** Invalidate completed checks when applicable human evidence or guardrails change. */
function refinementContextData(project: DecisionEvidenceProject, target: Project["requirements"][number], index = contextIndex(project)) {
  const areas = new Set(["project", target.epicID]);
  const add = (id: string) => {
    for (const dependency of index.epics.get(id)?.dependencies ?? []) {
      if (!areas.has(dependency)) { areas.add(dependency); add(dependency); }
    }
  };
  for (const id of [...areas]) add(id);
  const sourceIDs = new Set(target.sourceIDs);
  const sources = project.sources.filter((s) => {
    const area = (s.requirementID ? index.requirements.get(s.requirementID)?.epicID : undefined)
      ?? (s.questionID ? index.questions.get(s.questionID)?.epicID : undefined) ?? s.epicID;
    return sourceIDs.has(s.id) || s.kind === "initial" || s.kind !== "workspace" && !index.superseded.has(s.id) && areas.has(area)
      && (area === "project" || area !== target.epicID || s.kind === "note");
  });
  return { target: reviewFingerprint(target), sources,
    epics: project.epics.filter((e) => areas.has(e.id)),
    guardrails: project.requirements.filter((r) => areas.has(r.epicID) && r.epicID !== target.epicID).map(reviewFingerprint),
  };
}

export function legacyRefinementContextKey(project: DecisionEvidenceProject, target: Project["requirements"][number]) {
  return createHash("sha256").update(JSON.stringify(refinementContextData(project, target))).digest("hex");
}

export function refinementContextKey(project: DecisionEvidenceProject, target: Project["requirements"][number]) {
  return scopedKey(project, target, refinementContextData(project, target));
}

function scopedKey(project: DecisionEvidenceProject, target: Project["requirements"][number], data: ReturnType<typeof refinementContextData>) {
  const relevant = new Set(decisionEvidenceSources(project, [target.id]).map((s) => s.id));
  return `refinement-task-v2:${createHash("sha256").update(JSON.stringify({ ...data, sources: data.sources.filter((s) => relevant.has(s.id)) })).digest("hex")}`;
}

/** Invocation-local memoization only. The caller's project must stay immutable. */
export function refinementCheckCurrentMatcher(project: DecisionEvidenceProject) {
  const keys = new Map<string, { scoped: string; legacy: string }>();
  let index: ReturnType<typeof contextIndex> | undefined;
  return (target: Project["requirements"][number], job: { context?: Pick<NonNullable<Job["context"]>, "refinementTarget"> }, original: () => DecisionEvidenceProject): boolean => {
    const check = job.context?.refinementTarget;
    if (!check?.contextKey || check.requirementID !== target.id || check.fingerprint !== reviewFingerprint(target)) return false;
    let current = keys.get(target.id);
    if (!current) {
      const data = refinementContextData(project, target, index ??= contextIndex(project));
      current = { scoped: scopedKey(project, target, data), legacy: createHash("sha256").update(JSON.stringify(data)).digest("hex") };
      keys.set(target.id, current);
    }
    if (check.contextKey === current.scoped || check.contextKey === current.legacy) return true;
    if (!/^[a-f0-9]{64}$/.test(check.contextKey)) return false;
    const before = original(), old = before.requirements.find((r) => r.id === target.id);
    if (!old || check.fingerprint !== reviewFingerprint(old)) return false;
    const data = refinementContextData(before, old);
    return createHash("sha256").update(JSON.stringify(data)).digest("hex") === check.contextKey
      && scopedKey(before, old, data) === current.scoped;
  };
}

/** Legacy hashes require their original evidence before comparing scoped identities. */
export function refinementCheckCurrent(project: DecisionEvidenceProject, target: Project["requirements"][number], job: { context?: Pick<NonNullable<Job["context"]>, "refinementTarget"> }, original: () => DecisionEvidenceProject): boolean {
  return refinementCheckCurrentMatcher(project)(target, job, original);
}
