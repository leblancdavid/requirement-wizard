import assert from "node:assert/strict";
import test from "node:test";
import { projectSchema, reviewFingerprint, type Project, type Job, type Submission } from "./model.js";
import { definitionInputKey } from "./definition-identity.js";
import { emptyExecution, type Assessment, type ExecutionState } from "./execution.js";
import { requirementFingerprint } from "./implementation.js";
import { definitionAssessmentDetail, localAssessmentCounts, progressLabel, projectProgress } from "./progress.js";
import { coverage } from "./coverage.js";
import { definitionProgress, definitionProgressChanges } from "./definition-progress.js";

function fixture() {
  return projectSchema.parse({ id: "p", name: "Progress", revision: 1, model: { providerID: "openai", modelID: "fixture" },
    sources: [], questions: [], requirements: [], summary: "", goals: [], actors: [], assumptions: [] });
}
function requirement(id: string, status: Project["requirements"][number]["status"], epicID = "project"): Project["requirements"][number] {
  return { id, status, epicID, statement: `Save ${id}`, rationale: "Retain work", acceptance: ["Survives restart"], sourceIDs: ["source"] };
}
function deliver(state: ExecutionState, r: Project["requirements"][number]) {
  state.config = { repository: "owner/repo", strategy: "main", branch: "implementation", providerID: "openai", modelID: "fixture", checks: ["npm test"], dependencies: {} };
  state.delivered[r.id] = { fingerprint: requirementFingerprint(r), repository: "owner/repo", main: "abc", at: "now", checks: [] };
}

test("empty stages stay zero and retain unknown definition areas", () => {
  const result = projectProgress(fixture(), emptyExecution());
  assert.equal(result.percent, 0);
  assert.equal(result.status, "Getting started");
  assert.deepEqual(result.stages.map((s) => s.percent), [0, 0, 0]);
  assert.deepEqual(result.stages[0]!.epics.map((e) => e.epicID), ["project"]);
  assert.equal(result.stages[0]!.epics[0]!.status, "Not assessed");
  assert.equal(progressLabel(result.stages[0]!), "Not assessed");
  assert.deepEqual(result.questions, { answered: 0, total: 0, percent: 0 });
});

test("saved answers are visible independently of absent or outdated definition coverage", () => {
  const project = fixture();
  project.epics.push({ ...project.epics[0]!, id: "archived", archived: true });
  project.questions = ["answered", "answered", "pending", "deferred", "delegated", "retired"].map((status, i) => ({
    id: `q${i}`, epicID: "project", text: "A choice?", whyItMatters: "Behavior", options: [], status: status as Project["questions"][number]["status"],
  }));
  project.questions.push({ ...project.questions[0]!, id: "old", epicID: "archived" });
  const before = JSON.stringify(project);
  const initial = projectProgress(project, emptyExecution());
  assert.deepEqual(initial.questions, { answered: 2, total: 5, percent: 40 });
  assert.equal(progressLabel(initial.stages[0]!), "Not assessed");
  const definition = coverage(project);
  const outdated = { ...definition, percent: 40, epics: definition.epics.map((e) => ({ ...e, assessed: true, stale: true })) };
  const old = projectProgress(project, emptyExecution(), outdated);
  assert.equal(progressLabel(old.stages[0]!), `${old.stages[0]!.percent}% saved · validity pending`);
  assert.equal(progressLabel(old.stages[0]!.epics[0]!), `${old.stages[0]!.epics[0]!.percent}% saved · validity pending`);
  assert.equal(old.stages[0]!.percent, 40, "Saved score remains available for the existing overall estimate");
  const current = projectProgress(project, emptyExecution(), { ...outdated, stale: false, epics: outdated.epics.map((e) => ({ ...e, stale: false })) });
  assert.equal(progressLabel(current.stages[0]!), "40%");
  assert.equal(JSON.stringify(project), before, "Presentation never rewrites saved answers or evidence");
});

test("definition summary separates current gaps, previous flags and unknown areas without rewriting old data", () => {
  const project = fixture();
  project.revision = 2;
  project.epics.push(...["skating", "missions"].map((id) => ({ ...project.epics[0]!, id, title: id })));
  for (const epicID of ["project", "skating"]) project.assessments.push({ epicID, atRevision: 1, confidence: "low", explanation: "Earlier review", answerVersions: {},
    checks: ["purpose", "workflows", "rules", "failures", "acceptance"].map((dimension) => ({ dimension: dimension as Project["assessments"][number]["checks"][number]["dimension"], importance: "critical", status: "unknown", explanation: "Needs detail", evidenceIDs: [] })) });
  const before = JSON.stringify(project);
  const stage = projectProgress(project, emptyExecution()).stages[0]!;
  assert.equal(stage.status, "Definition assessment incomplete");
  assert.match(stage.detail, /0 current · 2 awaiting change review · 1 not assessed/);
  assert.match(stage.detail, /10 previously flagged critical areas need rechecking/);
  assert.match(stage.detail, /gaps unknown/);
  assert.match(stage.detail, /No open questions recorded/);
  assert.doesNotMatch(stage.detail, /current critical gaps/);
  assert.doesNotMatch(stage.epics.find((e) => e.epicID === "missions")!.detail, /0 critical gaps/);
  project.assessments[0]!.atRevision = 2;
  const detail = definitionAssessmentDetail(coverage(project).epics.filter((e) => e.epicID !== "inbox"));
  assert.match(detail, /5 current critical gaps/);
  assert.match(detail, /5 previously flagged critical areas/);
  project.assessments[0]!.atRevision = 1;
  assert.equal(JSON.stringify(project), before);
});

test("current completed areas plus unassessed areas are incomplete, not mislabeled outdated", () => {
  const project = fixture();
  project.epics.push({ id: "runtime", title: "Runtime", purpose: "Startup", dependencies: [], archived: false });
  project.assessments.push({ epicID: "runtime", atRevision: project.revision, confidence: "medium", explanation: "Current runtime evidence", checks: [], answerVersions: {} });
  const stage = projectProgress(project, emptyExecution()).stages[0]!;
  assert.equal(stage.assessmentState, "incomplete"); assert.equal(progressLabel(stage), "Assessment incomplete");
  assert.match(stage.detail, /1 current · 0 awaiting change review · 1 not assessed/);
  assert.equal(stage.epics.find((e) => e.epicID === "runtime")!.assessmentState, "current");
});

test("stage totals use current active scope, reviewed decisions, and actual main delivery", () => {
  const project = fixture(), state = emptyExecution();
  project.epics.push({ ...project.epics[0]!, id: "archived", archived: true });
  project.requirements = [requirement("approved", "accepted"), requirement("pending", "proposed"), requirement("rejected", "rejected"), requirement("old", "accepted", "archived")];
  deliver(state, project.requirements[0]!);
  const definition = { ...coverage(project), percent: 60 };
  const result = projectProgress(project, state, definition);
  assert.deepEqual(result.stages.map((s) => s.percent), [60, 67, 50]);
  assert.equal(result.percent, 59);
  assert.equal(result.status, "Review needed");
  assert.equal(result.stages[2]!.epics.find((e) => e.epicID === "project")!.percent, 50);
  assert.ok(result.stages.every((s) => !s.epics.some((e) => e.epicID === "archived")));
  state.config!.repository = "other/repo";
  assert.equal(projectProgress(project, state).stages[2]!.percent, 0);
  state.config!.repository = "owner/repo";
  project.requirements[0]!.acceptance = ["New scenario"];
  assert.equal(projectProgress(project, state).stages[2]!.percent, 0);
});

test("manual verification and static code assessments earn no implementation credit", () => {
  const project = fixture(), state = emptyExecution(), r = requirement("r", "accepted");
  project.requirements = [r];
  project.implementation.push({ requirementID: r.id, status: "verified", requirementFingerprint: requirementFingerprint(r), notes: "", evidence: "Tested", updatedAt: "now" });
  state.assessments[r.id] = { fingerprint: requirementFingerprint(r), status: "complete", explanation: "Found code", evidenceIDs: [], scenarios: [], head: "abc", capturedAt: "now", scope: "workspace", files: [], omissions: 0, verified: true };
  assert.equal(projectProgress(project, state).stages[2]!.percent, 0);
});

test("local progress counts current working-folder checkpoints independently of main, filters and delivery", () => {
  const project = fixture(), state = emptyExecution();
  project.epics.push({ ...project.epics[0]!, id: "other" }, { ...project.epics[0]!, id: "archived", archived: true });
  project.requirements = ["complete", "partial", "missing", "unknown", "stale", "none", "main-only", "legacy-local"].map((id) => requirement(id, "accepted"));
  project.requirements.push(requirement("pending", "proposed"), requirement("rejected", "rejected"), requirement("old", "accepted", "archived"), requirement("other", "accepted", "other"));
  const assessment = (id: string, status: Assessment["status"], scope: Assessment["scope"] = "workspace"): Assessment => ({ status, scope,
    fingerprint: requirementFingerprint(project.requirements.find((r) => r.id === id)!), specificationRevision: project.revision,
    explanation: "Saved code evidence", evidenceIDs: [], scenarios: [], head: "abc", capturedAt: "now", files: [], omissions: 0, verified: scope === "main" });
  state.workspaceAssessments = { complete: assessment("complete", "complete"), partial: assessment("partial", "partial"), missing: assessment("missing", "missing"), unknown: assessment("unknown", "unknown"), stale: { ...assessment("stale", "complete"), fingerprint: "old requirement" } };
  state.assessments.complete = assessment("complete", "missing", "main");
  state.assessments.partial = assessment("partial", "complete", "main");
  state.assessments["main-only"] = assessment("main-only", "complete", "main");
  state.assessments["legacy-local"] = assessment("legacy-local", "complete");
  state.workspaceAssessments.other = assessment("other", "complete");
  state.workspaceAssessments.old = assessment("old", "complete");
  const ids = project.requirements.filter((r) => r.epicID === "project").map((r) => r.id);
  const expected = { total: 8, assessed: 5, complete: 2, partial: 1, missing: 1, unknown: 1, notAssessed: 2, stale: 1, completePercent: 25 };
  assert.deepEqual(localAssessmentCounts(project, state, ids), expected);
  let implementation = projectProgress(project, state).stages[2]!;
  assert.deepEqual(implementation.epics.find((e) => e.epicID === "project")!.localAssessment, expected);
  assert.equal(implementation.localAssessment!.complete, 3, "Project total includes current results in every active epic");
  assert.equal(implementation.percent, 0, "Local completeness does not establish delivery");
  deliver(state, project.requirements[0]!);
  implementation = projectProgress(project, state).stages[2]!;
  assert.ok(implementation.percent > 0);
  assert.deepEqual(localAssessmentCounts(project, state, ids), expected, "Delivery changes do not rewrite local code findings");
  state.workspaceAssessments.none = assessment("none", "unknown");
  const checkpoint = localAssessmentCounts(project, state, ids);
  assert.equal(checkpoint.assessed, 6); assert.equal(checkpoint.unknown, 2); assert.equal(checkpoint.notAssessed, 1);
  assert.equal(checkpoint.assessed + checkpoint.notAssessed + checkpoint.stale, checkpoint.total);
  project.requirements[0]!.statement = "Changed accepted requirement";
  assert.equal(localAssessmentCounts(project, state, ids).complete, 1);
  assert.equal(localAssessmentCounts(project, state, ids).stale, 2, "Stale completions do not count as current local code");
  assert.deepEqual(localAssessmentCounts(project, state, ["main-only", "main-only"]), { total: 1, assessed: 0, complete: 0, partial: 0, missing: 0, unknown: 0, notAssessed: 1, stale: 0, completePercent: 0 });
  assert.equal(localAssessmentCounts(fixture(), emptyExecution()).completePercent, 0);
});

test("current pending refinements reopen review; stale suggestions do not", () => {
  const project = fixture(), r = requirement("r", "accepted");
  project.requirements = [r];
  project.refinements.push({ id: "f", requirementID: r.id, fingerprint: reviewFingerprint(r), original: { ...r }, statement: "Refined", rationale: "Clearer", acceptance: r.acceptance, reason: "Clarify", status: "pending", createdAtRevision: 1 });
  assert.equal(projectProgress(project, emptyExecution()).stages[1]!.percent, 0);
  project.refinements[0]!.status = "dismissed";
  assert.equal(projectProgress(project, emptyExecution()).stages[1]!.percent, 100);
  project.refinements[0]!.status = "pending";
  r.statement = "Changed wording";
  assert.equal(projectProgress(project, emptyExecution()).stages[1]!.percent, 100);
});

test("100% overall requires current definition and finished tracked work", () => {
  const project = fixture(), state = emptyExecution(), r = requirement("r", "accepted");
  project.requirements = [r]; deliver(state, r);
  const definition = { ...coverage(project), percent: 100, stale: false };
  assert.equal(projectProgress(project, state, definition).percent, 100);
  assert.equal(projectProgress(project, state, definition).status, "Tracked scope complete");
  assert.equal(projectProgress(project, state, { ...definition, stale: true }).percent, 99);
  assert.equal(projectProgress(project, state, { ...definition, openQuestions: 1 }).status, "In progress");
  assert.equal(projectProgress(project, state, { ...definition, pendingReviews: 1 }).status, "Review needed");
  project.requirements = Array.from({ length: 201 }, (_, index) => requirement(`r${index}`, index ? "accepted" : "proposed"));
  assert.equal(projectProgress(project, state).stages[1]!.percent, 99, "Outstanding review cannot round up to 100%");
});

test("definition workflow facts move immediately without granting unassessed definition credit", () => {
  const p = fixture();
  p.questions = ["pending", "deferred", "delegated", "retired"].map((status, i) => ({
    id: `q${i}`, epicID: "project", text: "Choice", whyItMatters: "Behavior", options: [], status: status as Project["questions"][number]["status"],
  }));
  p.requirements = [requirement("a", "accepted"), requirement("b", "proposed"), requirement("c", "rejected")];
  const initial = definitionProgress(p, coverage(p));
  assert.deepEqual(initial.questions, { answered: 0, unanswered: 3, total: 3 });
  assert.deepEqual(initial.requirements, { settled: 2, remaining: 1, total: 3 });
  assert.equal(initial.state, "Needs assessment");
  p.questions[0]!.status = "answered"; p.questions[0]!.sourceID = "human-answer";
  p.requirements[1]!.status = "accepted";
  const next = definitionProgress(p, coverage(p));
  assert.equal(next.questions.answered, 1);
  assert.equal(next.requirements.settled, 3);
  assert.equal(next.assessments.unassessed, 1);
  assert.ok(next.areas[0]!.cells.every(c => c.state === "unassessed"));
  assert.equal(coverage(p).percent, 0);
  assert.equal(next.state, "Needs assessment", "Zero pending requirement reviews is not definition completeness");
});

test("unfinished input and current technical blockers stay distinct from missing product choices", () => {
  const p = fixture();
  p.requirements = [requirement("r", "accepted")];
  const job: Job = { id: "failed-check", projectID: p.id, expectedRevision: p.revision, model: p.model, leaseUntil: null, status: "failed",
    context: { revision: p.revision, focusEpicID: "project", characters: 0, budget: 96000, includedIDs: [], omittedIDs: [],
      definitionAssessment: { format: 1, epicID: "project", inputKey: definitionInputKey(p, "project") } },
    definitionBlock: { format: 1, reason: "Original evidence could not be loaded." } };
  const blocked = definitionProgress(p, coverage(p), [], [job]);
  assert.equal(blocked.state, "Assessment blocked");
  assert.ok(blocked.areas[0]!.cells.every(c => c.state === "blocked"));
  assert.equal(blocked.questions.unanswered, 0, "A technical failure is not an invented product question");
  job.context!.definitionAssessment!.inputKey = "outdated";
  assert.ok(definitionProgress(p, coverage(p), [], [job]).areas[0]!.cells.every(c => c.state === "unassessed"));
  const submission: Submission = { id: "saved-input", projectID: p.id, status: "queued", applied: false, auto: false, research: false,
    submittedAt: "2026-12-07T10:00:00Z", input: { type: "note", text: "A new human choice", epicID: "project" } };
  const original = JSON.stringify(submission);
  const queued = definitionProgress(p, coverage(p), [submission]);
  assert.equal(queued.state, "Process saved responses");
  assert.equal(queued.responses.unfinished, 1);
  assert.equal(queued.questions.answered, 0);
  assert.equal(JSON.stringify(submission), original, "Observing an input cannot apply or complete it");
  assert.equal(definitionProgress(p, coverage(p), [{ ...submission, archivedAt: submission.submittedAt }]).responses.unfinished, 0);
  assert.equal(definitionProgress(p, coverage(p), [{ ...submission, status: "completed", applied: true }]).responses.unfinished, 0);
});

test("coverage grid preserves unknowns, stale scores and original evidence without upgrading findings", () => {
  const p = fixture();
  p.sources.push({ id: "human", kind: "initial", text: "Original intent", epicID: "project" });
  p.assessments.push({ epicID: "project", atRevision: p.revision, confidence: "low", explanation: "Saved review", answerVersions: {},
    checks: [{ dimension: "purpose", importance: "critical", status: "defined", evidenceIDs: ["human"], explanation: "Purpose settled" },
      { dimension: "rules", importance: "important", status: "partial", evidenceIDs: ["human"], explanation: "Rules incomplete" }] });
  const original = structuredClone(p);
  const current = definitionProgress(p, coverage(p));
  assert.equal(current.areas[0]!.cells.find(c => c.dimension === "purpose")!.state, "defined");
  assert.equal(current.areas[0]!.cells.find(c => c.dimension === "rules")!.state, "partial");
  assert.equal(current.areas[0]!.cells.find(c => c.dimension === "failures")!.state, "unknown");
  assert.equal(current.state, "Definition needs detail");
  p.revision++;
  const stale = definitionProgress(p, coverage(p));
  assert.ok(stale.areas[0]!.cells.every(c => c.state === "outdated"));
  assert.equal(stale.areas[0]!.cells[0]!.status, "defined", "Earlier findings remain available behind Needs recheck");
  assert.deepEqual(p.assessments, original.assessments);
  assert.equal(stale.assessments.outdated, 1);
  assert.equal(stale.assessments.criticalGaps, 0, "Earlier flags cannot be presented as current gaps");
});

test("snapshot comparison counts exact active changes, not edits, retired records or proposal volume", () => {
  const before = fixture();
  before.epics.push({ ...before.epics[0]!, id: "old", archived: true });
  before.questions.push({ id: "q", text: "Choice", whyItMatters: "Behavior", options: [], status: "answered", sourceID: "a1", epicID: "project" });
  before.requirements = [requirement("r", "proposed"), requirement("same", "accepted")];
  const after = structuredClone(before); after.revision++;
  after.questions[0]!.sourceID = "a2";
  after.questions.push({ ...after.questions[0]!, id: "new", status: "pending" }, { ...after.questions[0]!, id: "retired", status: "retired" },
    { ...after.questions[0]!, id: "archived", epicID: "old" });
  after.requirements[0]!.statement = "Updated behavior"; after.requirements[0]!.status = "accepted";
  after.requirements.push(requirement("new", "proposed"), requirement("archived", "accepted", "old"));
  assert.deepEqual(definitionProgressChanges(before, after), { answersRecorded: 1, questionsAdded: 1, requirementsAdded: 1, requirementsUpdated: 1, decisionsRecorded: 1 });
  assert.deepEqual(definitionProgressChanges(after, after), { answersRecorded: 0, questionsAdded: 0, requirementsAdded: 0, requirementsUpdated: 0, decisionsRecorded: 0 });
  assert.throws(() => definitionProgressChanges(after, before), /snapshots/);
  assert.throws(() => definitionProgressChanges(before, { ...after, id: "another-project" }), /snapshots/);
});

test("large repeated progress projections stay bounded by current records and preserve all evidence", () => {
  const before = fixture();
  before.requirements = Array.from({ length: 5000 }, (_, i) => requirement(`r${i}`, "accepted"));
  const after = structuredClone(before); after.revision++;
  after.requirements[4999]!.acceptance.push("One new scenario");
  after.epics.push(...Array.from({ length: 200 }, (_, i) => ({ id: `area${i}`, title: `Area ${i}`, purpose: "", archived: false, dependencies: [] })));
  const original = JSON.stringify(after);
  const definition = coverage(after);
  for (let visit = 0; visit < 12; visit++) {
    assert.equal(definitionProgressChanges(before, after).requirementsUpdated, 1);
    const view = definitionProgress(after, definition);
    assert.equal(view.requirements.settled, 5000);
    assert.equal(view.areas.length, 201);
    assert.equal(view.areas.reduce((n, a) => n + a.cells.length, 0), 201 * 9);
  }
  assert.equal(JSON.stringify(after), original);
});
