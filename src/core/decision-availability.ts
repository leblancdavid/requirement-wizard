import { reviewFingerprint, type Job, type Project, type Submission, type ReviewAction } from "./model.js";
import { discoveryBlockReason } from "./operations.js";
import { z } from "zod";
import { effectiveAnswerScope } from "./input-scope.js";

/** Complete inputs to identity calculation; assessments/activity are not evidence here. */
export type DecisionEvidenceProject = Pick<Project, "sources" | "questions" | "requirements" | "epics">;

export type DecisionAvailability = {
  state: "ready" | "waiting" | "needs-review";
  reason?: string;
  submissionIDs: string[];
  jobIDs: string[];
  questionIDs?: string[];
};

function decisionScope(project: DecisionEvidenceProject, requirementIDs: readonly string[]) {
  const targets = project.requirements.filter((r) => requirementIDs.includes(r.id));
  const areas = new Set(["project", ...targets.map((r) => r.epicID)]);
  const visit = (id: string) => {
    for (const dependency of project.epics.find((e) => e.id === id)?.dependencies ?? []) {
      if (!areas.has(dependency)) { areas.add(dependency); visit(dependency); }
    }
  };
  for (const id of [...areas]) visit(id);
  const sources = new Set(targets.flatMap((r) => r.sourceIDs));
  const sourceQuestions = new Set(project.sources.filter((s) => sources.has(s.id) && s.questionID).map((s) => s.questionID));
  const targetAreas = new Set(targets.map((r) => r.epicID));
  const superseded = new Set(project.sources.flatMap((s) => s.supersedes ? [s.supersedes] : []));
  const wideReviews = new Set(project.sources.filter((s) => (s.changeRequest || s.reviewAddendum && ["confirmation", "rejection"].includes(s.kind)) && s.requirementID && !superseded.has(s.id)).map((s) => s.requirementID));
  const guardrails = project.requirements.filter((r) => !requirementIDs.includes(r.id) && areas.has(r.epicID)
    && (!targetAreas.has(r.epicID) || wideReviews.has(r.id)) && (["accepted", "needs-review"].includes(r.status) || wideReviews.has(r.id)));
  const questions = project.questions.filter((q) => sourceQuestions.has(q.id) || q.evidenceIDs?.some((id) => requirementIDs.includes(id) || sources.has(id))
    || !!q.sourceID && sources.has(q.sourceID));
  return { targets, areas, sources, questions, targetAreas, guardrails };
}

/** Read-only navigation for the same explicitly linked questions used by approval.
 * Keep them visible even while a worker or pending input takes gate priority. */
export function decisionClarifications(project: Project, requirementIDs: readonly string[]) {
  return decisionScope(project, requirementIDs).questions.filter((q) => ["pending", "deferred", "delegated"].includes(q.status));
}

/** Invert the question links in decisionScope once for an idle review list.
 * Display only: writes still run the complete availability and evidence checks. */
export function requirementsWithOpenQuestions(project: DecisionEvidenceProject): Set<string> {
  const open = new Set<string>(), evidence = new Set<string>(), sources = new Set<string>();
  for (const q of project.questions) {
    if (!["pending", "deferred", "delegated"].includes(q.status)) continue;
    open.add(q.id);
    if (q.sourceID) sources.add(q.sourceID);
    for (const id of q.evidenceIDs ?? []) evidence.add(id);
  }
  const linked = new Set<string>();
  if (!open.size) return linked;
  for (const s of project.sources) if (s.questionID && open.has(s.questionID)) sources.add(s.id);
  for (const r of project.requirements) {
    if (evidence.has(r.id) || r.sourceIDs.some(id => sources.has(id) || evidence.has(id))) linked.add(r.id);
  }
  return linked;
}

/** Relevant immutable evidence, not a project-wide revision. Independent reviews
 * must not invalidate one another solely because they share a feature. */
export function legacyDecisionContextKey(project: DecisionEvidenceProject, requirementIDs: readonly string[]): string {
  return JSON.stringify(legacyDecisionBasis(project, requirementIDs, decisionScope(project, requirementIDs)));
}

function legacyDecisionBasis(project: DecisionEvidenceProject, requirementIDs: readonly string[], scope: ReturnType<typeof decisionScope>) {
  const { targets, areas, questions, guardrails } = scope;
  return ["human-review-basis-v1",
    targets.map((r) => [r.id, reviewFingerprint(r)]).sort((a, b) => a[0]!.localeCompare(b[0]!)),
    legacyDecisionEvidenceSources(project, requirementIDs, scope).map((s) => s.id).sort(),
    project.epics.filter((e) => areas.has(e.id)).map((e) => [e.id, e.archived, [...e.dependencies].sort()]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    questions.map((q) => [q.id, q.text, q.status, q.sourceID ?? null]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    guardrails.map((r) => [r.id, reviewFingerprint(r)]).sort((a, b) => a[0]!.localeCompare(b[0]!)),
  ];
}

/** Exact human/source evidence used in the existing version-1 decision basis. */
function legacyDecisionEvidenceSources(project: DecisionEvidenceProject, requirementIDs: readonly string[], scope: ReturnType<typeof decisionScope>) {
  const { areas, sources, questions, targetAreas, guardrails } = scope;
  const questionAreas = new Map(project.questions.map((q) => [q.id, q.epicID]));
  const superseded = new Set(project.sources.flatMap((s) => s.supersedes ? [s.supersedes] : []));
  const linkedQuestions = new Set(questions.map((q) => q.id));
  const guardrailIDs = new Set(guardrails.map((r) => r.id));
  return project.sources.filter((s) => sources.has(s.id) || !superseded.has(s.id)
      && (s.kind === "initial" || (s.requirementID ? requirementIDs.includes(s.requirementID) || guardrailIDs.has(s.requirementID) || areas.has(s.epicID) && !targetAreas.has(s.epicID)
        : !!s.questionID && linkedQuestions.has(s.questionID) || s.kind !== "workspace" && areas.has((s.questionID ? questionAreas.get(s.questionID) : undefined) ?? s.epicID))));
}

const fingerprintRows = z.array(z.tuple([z.string(), z.string()]));
const legacyKeySchema = z.tuple([z.literal("human-review-basis-v1"), fingerprintRows, z.array(z.string()),
  z.array(z.tuple([z.string(), z.boolean(), z.array(z.string())])), z.array(z.tuple([z.string(), z.string(), z.string(), z.string().nullable()])), fingerprintRows]);

function linkedRequirements(project: DecisionEvidenceProject, ids: readonly string[], questionIDs: readonly string[], hasRequirement?: (id: string) => boolean): Set<string> {
  const linked = new Set(ids);
  for (const r of project.requirements) if (ids.includes(r.id)) for (const s of project.sources) if (r.sourceIDs.includes(s.id)) {
    if (s.requirementID) linked.add(s.requirementID);
    for (const id of s.answerScope?.requirementIDs ?? []) linked.add(id);
  }
  for (const q of project.questions) if (questionIDs.includes(q.id)) for (const id of q.evidenceIDs ?? [])
    if (hasRequirement ? hasRequirement(id) : project.requirements.some((r) => r.id === id)) linked.add(id);
  return linked;
}

function firstByID<T extends { id: string }>(records: readonly T[]) {
  const index = new Map<string, T>();
  for (const record of records) if (!index.has(record.id)) index.set(record.id, record);
  return index;
}

/** Project only evidence whose scope is structurally known. Missing metadata is
 * retained conservatively. This also compares older keys without rewriting them. */
export function narrowDecisionEvidence(project: DecisionEvidenceProject, targets: [string, string][], sourceIDs: string[], areas: string[], questionIDs: string[], guardrails: [string, string][] = [], pinned: readonly string[] = []) {
  const fingerprints = targets.map(([, value]) => JSON.parse(value) as unknown[]);
  const targetAreas = new Set(fingerprints.map((f) => f[3]));
  // Lazy, call-local indexes retain the old Array.find first-match semantics.
  // Sources deliberately keep their existing LAST-match Map semantics below.
  let requirements: Map<string, Project["requirements"][number]> | undefined;
  let questions: Map<string, Project["questions"][number]> | undefined;
  const requirement = (id: string) => (requirements ??= firstByID(project.requirements)).get(id);
  const question = (id: string) => (questions ??= firstByID(project.questions)).get(id);
  const related = linkedRequirements(project, targets.map(([id]) => id), questionIDs, id => requirement(id) !== undefined);
  const sources = new Map(project.sources.map((s) => [s.id, s]));
  for (const fields of fingerprints) for (const id of fields[5] as string[]) {
    const source = sources.get(id);
    if (source?.requirementID) related.add(source.requirementID);
    for (const id of source?.answerScope?.requirementIDs ?? []) related.add(id);
  }
  let reviewOffset = 0, reviewIDs: Set<string | undefined> | undefined;
  const hasReview = (id: string) => {
    // Preserve short-circuit work for a lone/early match. Later queries reuse
    // exact witnesses from the scanned prefix and scan only an unseen suffix.
    if (typeof id !== "string") return sourceIDs.some((sourceID) => { const s = sources.get(sourceID); return s?.requirementID === id && s.reviewAddendum && !s.changeRequest && ["confirmation", "rejection"].includes(s.kind); });
    if (reviewIDs?.has(id)) return true;
    while (reviewOffset < sourceIDs.length) {
      const source = sources.get(sourceIDs[reviewOffset++]!);
      if (source?.reviewAddendum && !source.changeRequest && ["confirmation", "rejection"].includes(source.kind)) {
        (reviewIDs ??= new Set()).add(source.requirementID);
        if (source.requirementID === id) return true;
      }
    }
    return false;
  };
  // Keep only the parsed source lists, not decoded guard descriptions/acceptance.
  const keptSourceLists: unknown[] = [];
  const keptGuards = guardrails.filter(([id, value]) => {
    const fields = JSON.parse(value) as unknown[];
    const keep = !targetAreas.has(fields[3]) || related.has(id) || hasReview(id);
    if (keep) keptSourceLists.push(fields[5]);
    return keep;
  });
  const guardIDs = new Set(keptGuards.map(([id]) => id));
  const explicit = new Set([...pinned, ...fingerprints.flatMap(fields => fields[5] as string[]),
    ...keptSourceLists.flatMap(ids => ids as string[])]);
  const areaIDs = new Set(areas), linkedQuestions = new Set(questionIDs);
  return { guardrails: keptGuards, sourceIDs: sourceIDs.filter((id) => {
    const s = sources.get(id);
    if (!s || explicit.has(id)) return true;
    const area = (s.questionID ? question(s.questionID)?.epicID : undefined)
      ?? (s.requirementID ? requirement(s.requirementID)?.epicID : undefined) ?? s.epicID;
    const dependency = areaIDs.has(area) && !targetAreas.has(area);
    if (s.requirementID) return related.has(s.requirementID) || guardIDs.has(s.requirementID) || dependency || !!s.reviewAddendum && !s.changeRequest;
    if (s.answerScope) return dependency || linkedQuestions.has(s.answerScope.questionID) || s.answerScope.requirementIDs.some((id) => {
      const r = requirement(id);
      return !r || related.has(id) || areaIDs.has(r.epicID) && !targetAreas.has(r.epicID);
    });
    return true; // General notes, unscoped/legacy answers and shared evidence stay broad.
  }) };
}

function narrowLegacyKey(project: DecisionEvidenceProject, raw: string): string {
  const key = legacyKeySchema.parse(JSON.parse(raw));
  const evidence = narrowDecisionEvidence(project, key[1], key[2], key[3].map(([id]) => id), key[4].map(([id]) => id), key[5]);
  return JSON.stringify(["human-review-basis-v2", key[1], evidence.sourceIDs, key[3], key[4], evidence.guardrails]);
}

/** Newly generated keys keep the same schema checks without JSON round trips.
 * Saved legacy text still uses narrowLegacyKey's independent parse/validation. */
function currentDecisionBasis(project: DecisionEvidenceProject, requirementIDs: readonly string[]) {
  const scope = decisionScope(project, requirementIDs);
  const key = legacyKeySchema.parse(legacyDecisionBasis(project, requirementIDs, scope));
  const evidence = narrowDecisionEvidence(project, key[1], key[2], key[3].map(([id]) => id), key[4].map(([id]) => id), key[5]);
  return { scope, key, evidence };
}

export function decisionContextKey(project: DecisionEvidenceProject, requirementIDs: readonly string[]): string {
  const { scope, key, evidence } = currentDecisionBasis(project, requirementIDs);
  // New bases also capture exact relationship routing. Do not invent these fields for v1 evidence.
  const questions = scope.questions.map((q) => [q.id, q.text, q.status, q.sourceID ?? null, q.epicID, [...(q.evidenceIDs ?? [])].sort()]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  return JSON.stringify(["human-review-basis-v2", key[1], evidence.sourceIDs, key[3], questions, evidence.guardrails]);
}

export function decisionContextMatches(project: Project, requirementIDs: readonly string[], savedKey: string): boolean {
  if (savedKey === decisionContextKey(project, requirementIDs)) return true;
  try { return narrowLegacyKey(project, savedKey) === narrowLegacyKey(project, legacyDecisionContextKey(project, requirementIDs)); }
  catch { return false; } // Unknown/future bases fail closed; never replace stored provenance.
}

export function decisionEvidenceSources(project: DecisionEvidenceProject, requirementIDs: readonly string[]) {
  const ids = new Set(currentDecisionBasis(project, requirementIDs).evidence.sourceIDs);
  return project.sources.filter((s) => ids.has(s.id));
}

/** Shared UI/storage policy. This is explicit relationship checking, not a
 * semantic conflict verdict. Call inside the write transaction before applying. */
export function decisionAvailability(project: Project, requirementIDs: readonly string[], submissions: Submission[], jobs: Job[] = [],
  options: { excludeSubmissionID?: string; contextKey?: string; now?: number; action?: ReviewAction } = {}): DecisionAvailability {
  const empty = { submissionIDs: [], jobIDs: [] };
  // Even a focused discovery job publishes against a whole-project revision.
  // This takes priority over stale/missing targets: dismissing an outdated
  // proposal still changes that revision. Advisory help owns no snapshot.
  const activeJobs = jobs.filter((j) => !j.helpRequest && ["pending", "running"].includes(j.status) && (j.leaseUntil ?? 0) > (options.now ?? Date.now()));
  if (activeJobs.length) return { ...empty, state: "waiting", reason: discoveryBlockReason, jobIDs: activeJobs.map((j) => j.id) };
  const { targets, areas, sources, questions, targetAreas } = decisionScope(project, requirementIDs);
  if (requirementIDs.some((id) => !targets.some((r) => r.id === id && project.epics.some((e) => e.id === r.epicID && !e.archived)))) {
    return { ...empty, state: "needs-review", reason: "The requirement or its feature is no longer active. Review the current records." };
  }
  if (options.contextKey !== undefined && !decisionContextMatches(project, requirementIDs, options.contextKey)) {
    return { ...empty, state: "needs-review", reason: "Relevant human evidence, clarification or feature dependencies changed. Review the current requirement before deciding again." };
  }
  const questionIDs = new Set(questions.map((q) => q.id));
  const related = linkedRequirements(project, requirementIDs, [...questionIDs]);
  const waiting = submissions.filter((s) => s.id !== options.excludeSubmissionID && !s.conflict
    && ["queued", "saved", "processing", "needs-attention"].includes(s.status) && (() => {
      if (s.overlapFollowup?.state === "pending" && s.overlapFollowup.pairs.some((p) => p.status === "pending" && p.requirementIDs.some((id) => requirementIDs.includes(id)))) return true;
      const input = s.input;
      // A review addendum can authorize wider feature changes, unlike a plain
      // approval. Treat its unfinished follow-up as feature-level input.
      if (input.type === "review") return related.has(input.requirementID)
        || project.requirements.some((r) => r.id === input.requirementID && areas.has(r.epicID) && (!targetAreas.has(r.epicID) || input.action !== "changes-requested" && !!input.note.trim()));
      if (input.type === "note") return areas.has(input.epicID);
      const question = project.questions.find((q) => q.id === input.questionID);
      // An obsolete unapplied response cannot change the specification. Keep its
      // history, but do not let it permanently block the replacement decision.
      if (!question || question.status === "retired" || !s.applied && (question.text !== input.questionText || (question.sourceID ?? null) !== input.sourceID)
        || s.applied && question.sourceID !== s.appliedSourceID) return false;
      const scope = effectiveAnswerScope(project, s);
      return questionIDs.has(input.questionID) || !!s.appliedSourceID && sources.has(s.appliedSourceID)
        || (scope ? scope.requirementIDs.some((id) => related.has(id) || project.requirements.some((r) => r.id === id && areas.has(r.epicID) && !targetAreas.has(r.epicID))) || areas.has(question.epicID) && !targetAreas.has(question.epicID) : areas.has(question.epicID));
    })());
  if (waiting.length) return { ...empty, state: "waiting", reason: "Process the pending human input for this requirement or its dependencies before applying this decision. Your response can still be saved for another review.", submissionIDs: waiting.map((s) => s.id) };
  // A rejection declines this behavior; it does not resolve or approve its open
  // choices. Preserve the questions for follow-up instead of requiring answers
  // about behavior the human may be explicitly replacing in their review note.
  const unresolved = options.action === "rejected" || options.action === "changes-requested" ? [] : questions.filter((q) => ["pending", "deferred", "delegated"].includes(q.status));
  if (unresolved.length) {
    return { ...empty, state: "waiting", questionIDs: unresolved.map((q) => q.id),
      reason: `Answer the linked clarification and process its follow-up before applying this decision: ${unresolved.map((q) => `“${q.text}” (${q.status}; ${project.epics.find((e) => e.id === q.epicID)?.title ?? q.epicID})`).join("; ")}. Deferral or delegation does not resolve the choice.` };
  }
  return { ...empty, state: "ready" };
}
