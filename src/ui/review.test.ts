import assert from "node:assert/strict";
import { projectLogs } from "./log-records.js";
import test from "node:test";
import { projectSchema, reviewFingerprint, type Project, type Submission } from "../core/model.js";
import { DuplicateRemovalForm, ReviewQueue, ReviewComparison, reviewItems, reviewReadiness, reviewListReadiness, reviewProcessingScope } from "./review.js";
import { decisionClarifications, decisionContextKey, decisionEvidenceSources } from "../core/decision-availability.js";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { pageWindow, PagedList } from "./pagination.js";
import { ReviewUpdateNotice } from "./review-update.js";
import { GapExplorationStatus } from "./gap-status.js";
import { GapContinuation } from "./gap-continuation.js";
import type { Job } from "../core/model.js";
import { searchPrefixAuxEvidence } from "../core/gap-prefix-aux.js";
import { planGapContext } from "../core/gap-context.js";
import { ChangeRequestForm } from "./change-request.js";
import { DefinitionAssessment } from "./definition-assessment.js";
import { DefinitionCoverageGrid, DefinitionOverview } from "./definition-overview.js";
import { definitionProgress } from "../core/definition-progress.js";
import { coverage } from "../core/coverage.js";
import { EpicRequirements, matchesRequirementSearch } from "./epic-requirements.js";
import { definitionDecisionPrefix, definitionDecisions } from "../core/definition-decisions.js";
import { definitionInputKey } from "../core/definition-identity.js";
import { DefinitionDecisionCard, pendingDefinitionDecision } from "./definition-decisions.js";
import { dimensions } from "../core/epics.js";
import { currentSharedConflicts, sharedReviewCards, sharedAnswerDecision, sharedConflictJob } from "./shared-answer-decision.js";
import { SharedConflictNotice } from "./shared-conflict-notice.js";
import { SharedAnswerClarification } from "./shared-answer-clarification.js";
import { BlockingInputList } from "./decision-recovery.js";
import { RequirementPairIssue, RequirementResolutionForm } from "./requirement-resolution.js";
import { reviewReason } from "./review-reason.js";
import { sharedConflictRequirements } from "./shared-answer-decision.js";

test("a possible duplicate names the exact other story and offers one plain Resolve action", () => {
  const p = fixture(), original = structuredClone(p);
  const html = renderToStaticMarkup(createElement(RequirementPairIssue, { project: p, requirementID: "jump", otherRequirementID: "aim", submissions: [], jobs: [], disabled: false,
    save: async () => { assert.fail("No decisions on render"); } }));
  assert.match(html, /Other requirement:<\/strong> Behavior aim/); assert.match(html, /Possible overlap/);
  assert.equal((html.match(/<button/g) ?? []).length, 1); assert.match(html, />Resolve<\/button>/);
  assert.doesNotMatch(html, /Remove as duplicate|fingerprint|Approve refinement|<select/);
  const form = renderToStaticMarkup(createElement(RequirementResolutionForm, { project: p, requirementID: "jump", otherRequirementID: "aim", submissions: [], jobs: [], disabled: false,
    save: async () => true, close() {} }));
  assert.match(form, /This requirement/); assert.match(form, /Other requirement/);
  assert.match(form, /Remove this requirement/); assert.match(form, /Replace the other requirement with this one/); assert.match(form, /Combine both requirements/);
  assert.doesNotMatch(form, /checked=""/); assert.match(form, /aria-disabled="true"[^>]*>Save resolution/);
  assert.deepEqual(p, original);
});

test("review explanations distinguish new behavior, changed suggestions, missing choices and saved processing without invented conflict claims", () => {
  const p = fixture();
  assert.equal(reviewReason(p, ["aim"], [], [])?.title, "New requirement");
  assert.equal(reviewReason(p, ["jump"], [], [], p.refinements[0])?.title, "A change is suggested");
  const note: Submission = { id: "waiting", projectID: p.id, input: { type: "note", epicID: "inbox", text: "Explain ability tradeoffs" }, status: "needs-attention", applied: false,
    conflict: false, auto: false, research: false, submittedAt: "2026-11-11T00:00:00Z" };
  const reason = reviewReason(p, ["jump"], [note], []);
  assert.equal(reason?.actionNeeded, false); assert.equal(reason?.title, "A saved answer needs checking");
  assert.match(reason!.explanation, /does not mean the requirements conflict/);
  p.questions.push({ id: "choice", text: "Can upgrades reduce another ability?", whyItMatters: "Define tradeoffs", epicID: "inbox", status: "pending", evidenceIDs: ["jump"], options: [{ label: "Yes", consequence: "Tradeoffs allowed" }, { label: "No", consequence: "Only benefits" }] });
  assert.equal(reviewReason(p, ["jump"], [], [])?.explanation, "Can upgrades reduce another ability?");
});

test("saved-answer conflicts show only requirements linked by exact originals, not guessed similar stories", () => {
  const p = fixture();
  p.sources.push({ id: "answer", kind: "answer", text: "Between missions only", questionID: "upgrade-question", epicID: "inbox" });
  p.questions.push({ id: "upgrade-question", text: "When can upgrades apply?", whyItMatters: "Timing", epicID: "inbox", status: "answered", sourceID: "answer", evidenceIDs: ["aim"], options: [{ label: "Before", consequence: "Prepare" }, { label: "During", consequence: "Adapt" }] });
  p.requirements[0]!.sourceIDs.push("answer");
  assert.deepEqual(sharedConflictRequirements(p, ["answer"]).map(r => r.id), ["jump", "aim"]);
});

test("duplicate choices are bounded, searchable and retain explicitly selected pairs outside the first page", () => {
  const p = fixture();
  const base = p.requirements[0]!;
  p.requirements = Array.from({ length: 600 }, (_, i) => ({ ...base, id: `large-${i}`, statement: `Rule ${String(i).padStart(3, "0")}`, acceptance: [`Scenario ${i}`] }));
  const original = structuredClone(p);
  const html = renderToStaticMarkup(createElement(DuplicateRemovalForm, { project: p, removeID: "large-598", keepID: "large-599", disabled: false,
    save: async () => { assert.fail("Never remove on render"); }, close() {} }));
  assert.match(html, /Search remove requirements/); assert.match(html, /Search keep unchanged requirements/);
  assert.match(html, /showing the first 25/);
  assert.ok((html.match(/<option/g) ?? []).length <= 54, "Do not render hundreds of options");
  assert.match(html, /value="large-598" selected=""/); assert.match(html, /value="large-599" selected=""/);
  assert.match(html, /Scenario 598/); assert.match(html, /Scenario 599/);
  assert.deepEqual(p, original);
});

test("blocked review identifies original responses and opens exact recovery without treating processing as duplication", () => {
  const p = fixture();
  const input: Submission = { id: "blocked", projectID: p.id, status: "needs-attention", applied: true, conflict: false, auto: false, research: false,
    submittedAt: "2026-11-11T00:00:00Z", diagnostic: "Publication failed <script>", input: { type: "note", epicID: "inbox", text: "Preserve all existing benefits <script>" } };
  const html = renderToStaticMarkup(createElement(BlockingInputList, { availability: { state: "waiting", submissionIDs: [input.id], jobIDs: [] },
    submissions: [input, { ...input, id: "unrelated", input: { type: "note", epicID: "inbox", text: "Unrelated private note" } }], open() { assert.fail("Never open on render"); } }));
  assert.match(html, /answers are already saved/); assert.match(html, /View &amp; resolve saved response/);
  assert.match(html, /Preserve all existing benefits &lt;script&gt;/);
  assert.doesNotMatch(html, /Unrelated private note|<script>/);
});

test("focused approved requirement links its pending replacement and labels old hold notes as history", () => {
  const p = fixture(); const target = p.requirements.find(r => r.id === "aim")!;
  target.status = "accepted"; target.reviewNote = "Automatic update held for a decision: Earlier update";
  const proposal = p.refinements[0]!; proposal.requirementID = target.id; proposal.status = "pending";
  const html = renderToStaticMarkup(createElement(ReviewQueue, { project: p, submissions: [], epicID: "all", sending: [], disabled: false,
    focusRequirementID: target.id, refine() {}, submit: async () => true, reviewRefinement: async () => true }));
  assert.match(html, /A replacement proposal is not an extra requirement/);
  assert.match(html, /Review proposed update:/);
  assert.match(html, /saved history, not a current conflict verdict/);
});

test("shared conflict choices preserve exact originals, require an explicit selection and allow a custom exception without guessed precedence", () => {
  const p = fixture();
  for (let i = 0; i < 2; i++) {
    p.questions.push({ id: `question-${i}`, epicID: "inbox", status: "answered", sourceID: `answer-${i}`, text: `Original situation ${i}?`, whyItMatters: "Choose the outcome", options: [{ label: "Yes", consequence: "Keep" }, { label: "No", consequence: "Change" }] });
    p.sources.push({ id: `answer-${i}`, kind: "answer", text: i ? "Keep pending <script>" : "Cancel at mission end", questionID: `question-${i}`, epicID: "inbox" });
  }
  const conflict = { jobID: "saved-job", reason: "Exact technical conflict", conflictIDs: ["answer-0", "answer-1"] }, original = structuredClone(p);
  assert.equal(sharedAnswerDecision(p, conflict, "", ""), "");
  assert.equal(sharedAnswerDecision(p, conflict, "foreign", ""), "");
  const chosen = sharedAnswerDecision(p, conflict, "answer-1", "");
  assert.match(chosen, /explicitly establishes priority for that conflict only/);
  assert.ok(chosen.includes("Original situation 1?")); assert.ok(chosen.includes("Keep pending <script>"));
  assert.equal(sharedAnswerDecision(p, conflict, "custom", "  Disconnection is the exception.  "), "Disconnection is the exception.");
  assert.equal(sharedAnswerDecision(p, conflict, "custom", "x".repeat(12001)), "");
  const oversized = structuredClone(p); oversized.sources.find(s => s.id === "answer-0")!.text = "x".repeat(12000);
  assert.equal(sharedAnswerDecision(oversized, conflict, "answer-0", ""), "", "Never truncate an original to create a selectable decision");
  const html = renderToStaticMarkup(createElement(SharedAnswerClarification, { project: p, conflict, disabled: false, save: async () => ({ saved: true as const, continued: true }), resume: async () => {} }));
  assert.match(html, /Two earlier answers disagree/); assert.match(html, /Save decision &amp; continue/);
  assert.doesNotMatch(html, /checked=""|<script>/); assert.match(html, /Keep pending &lt;script&gt;/);
  assert.match(html, /<button class="primary" disabled=""/);
  const jobs = [{ id: "old", context: { submissionIDs: ["old-input"] }, answerGroupClarification: conflict }, { id: "current", context: { submissionIDs: ["current-input"] }, answerGroupClarification: conflict }] as Job[];
  assert.equal(sharedConflictJob(jobs, ["current-input"])?.id, "current");
  assert.equal(sharedConflictJob(jobs, ["unrelated-input"]), undefined);
  assert.deepEqual(p, original);
});

test("workspace conflict action selects only current owned cohorts, collapsing shared inputs and excluding historical failures", () => {
  const project = fixture();
  const job = { id: "current", projectID: project.id, expectedRevision: project.revision, status: "failed",
    context: { submissionIDs: ["one", "two"] }, answerGroupClarification: { jobID: "current", conflictIDs: ["a", "b"], reason: "Overlap" } } as Job;
  const submissions = ["one", "two"].map(id => ({ id, projectID: project.id, jobID: job.id, applied: true, status: "needs-attention" })) as Submission[];
  const selected = currentSharedConflicts(project, [job], submissions);
  assert.deepEqual(selected, [{ jobID: job.id, submissionID: "one" }]);
  for (const change of [{ expectedRevision: project.revision - 1 }, { projectID: "other" }, { status: "completed" }, { status: "running" },
    { answerGroupClarification: undefined }, { answerGroupClarification: { ...job.answerGroupClarification!, jobID: "old" } }])
    assert.deepEqual(currentSharedConflicts(project, [{ ...job, ...change } as Job], submissions), []);
  for (const change of [{ jobID: "new" }, { archivedAt: 123 }, { conflict: true }, { applied: false }, { status: "completed" }, { status: "processing" }, { projectID: "other" }])
    assert.deepEqual(currentSharedConflicts(project, [job], [submissions[0]!, { ...submissions[1]!, ...change } as Submission]), []);
  assert.deepEqual(currentSharedConflicts(project, [job], submissions.slice(0, 1)), []);
  const html = renderToStaticMarkup(createElement(SharedConflictNotice, { conflicts: selected, open: () => {} }));
  assert.match(html, /Resolve saved-answer conflict/); assert.match(html, /exception in Specification/);
  assert.equal((html.match(/<button/g) ?? []).length, 1);
  assert.equal(renderToStaticMarkup(createElement(SharedConflictNotice, { conflicts: [], open: () => {} })), "");
});

test("saved shared decisions retain their inline progress without becoming another decision or reviving historical work", () => {
  const project = fixture();
  const job = { id: "current", projectID: project.id, expectedRevision: project.revision, status: "running",
    context: { submissionIDs: ["one", "two"] }, answerGroupClarification: { jobID: "current", conflictIDs: ["a", "b"], reason: "Saved", savedText: "Use the mission-end exception" } } as Job;
  const submissions = ["one", "two"].map(id => ({ id, projectID: project.id, jobID: job.id, applied: true, status: "processing" })) as Submission[];
  const before = structuredClone({ project, job, submissions });
  assert.deepEqual(sharedReviewCards(project, [job], submissions), [{ jobID: job.id, submissionID: "one" }]);
  assert.deepEqual(currentSharedConflicts(project, [job], submissions), [], "Applying a saved choice is not another human decision");
  for (const change of [{ expectedRevision: project.revision - 1 }, { status: "completed" }, { projectID: "other" },
    { answerGroupClarification: { ...job.answerGroupClarification!, savedText: undefined } }])
    assert.deepEqual(sharedReviewCards(project, [{ ...job, ...change } as Job], submissions), []);
  for (const change of [{ jobID: "other" }, { applied: false }, { archivedAt: 1 }, { conflict: true }, { status: "completed" }])
    assert.deepEqual(sharedReviewCards(project, [job], [submissions[0]!, { ...submissions[1]!, ...change } as Submission]), []);
  assert.deepEqual({ project, job, submissions }, before);
});

test("saved blocked assessments appear in Specification without manufacturing a question, approval or product gap", () => {
  const p = fixture();
  p.refinements = []; p.requirements.forEach((r) => { r.status = "accepted"; });
  const job: Job = { id: "blocked-review", projectID: p.id, expectedRevision: p.revision, model: p.model, status: "failed", leaseUntil: null,
    context: { revision: p.revision, focusEpicID: "inbox", includedIDs: ["idea"], omittedIDs: [], characters: 0, budget: 48000,
      definitionAssessment: { format: 1, epicID: "inbox", inputKey: definitionInputKey(p, "inbox") } },
    definitionBlock: { format: 1, reason: "Earlier answers specify both one trick and two tricks. Which minimum governs?" } };
  const before = JSON.stringify({ p, job });
  const findings = definitionDecisions(p, [job]);
  assert.equal(findings.length, 1); assert.equal(findings[0]!.stale, false);
  const props = { project: p, jobs: [job], submissions: [], epicID: "all", sending: [], disabled: false,
    refine: () => assert.fail("No inference on render"), submit: async () => { assert.fail("No automatic correction"); }, reviewRefinement: async () => true };
  const html = renderToStaticMarkup(createElement(ReviewQueue, props));
  assert.match(html, /Needs your decision <span>1/);
  assert.match(html, /Definition findings needing review/);
  assert.match(html, /Which minimum governs/);
  assert.match(html, /A game/);
  assert.match(html, /Your decision or correction/);
  assert.match(html, /Save clarification/);
  assert.match(html, /not proof of a missing feature or unfinished implementation/);
  assert.doesNotMatch(html, /No requirements waiting for review/);
  assert.equal(JSON.stringify({ p, job }), before);
  assert.deepEqual(definitionDecisions(p, JSON.parse(JSON.stringify([job]))), findings, "Older saved payloads project identically after reopen");
  const otherScope = renderToStaticMarkup(createElement(ReviewQueue, { ...props, epicID: "project" }));
  assert.doesNotMatch(otherScope, /Definition findings needing review/);
  const next = { ...job, id: "completed-review", status: "completed" as const, definitionBlock: undefined };
  assert.equal(definitionDecisions(p, [job, next]).length, 0, "Superseded blocked jobs do not remain active");
  p.sources.push({ id: "new-answer", kind: "note", text: "One trick earns both rewards", epicID: "inbox" });
  const stale = definitionDecisions(p, [job])[0]!;
  assert.equal(stale.stale, true);
  const earlier = renderToStaticMarkup(createElement(DefinitionDecisionCard, { finding: stale, project: p, submissions: [], submit: async () => true, disabled: false }));
  assert.match(earlier, /Refresh definition coverage before making a decision/);
  assert.doesNotMatch(earlier, /<textarea/);
  const saved: Submission = { id: "correction", projectID: p.id, status: "saved", applied: false, conflict: false, auto: false, research: false, submittedAt: "2026-10-25T00:00:00.000Z",
    input: { type: "note", epicID: "inbox", text: definitionDecisionPrefix(findings[0]!) + "One trick earns both rewards; replaces the earlier two-trick minimum." } };
  const pending = renderToStaticMarkup(createElement(DefinitionDecisionCard, { finding: stale, project: p, submissions: [saved], submit: async () => true, disabled: false }));
  assert.match(pending, /Your clarification is saved/);
  assert.match(pending, /Choose Continue to review your saved clarification and update the specification/);
  assert.equal(saved.status, "saved", "Rendering a saved clarification does not complete its review");
  assert.doesNotMatch(pending, /<textarea/);
});

test("decision counts exclude six stale findings and saved clarifications without discarding recovery evidence", () => {
  const p = fixture();
  p.refinements = []; p.requirements.forEach(r => { r.status = "accepted"; });
  const template = p.epics.find(e => e.id === "inbox")!;
  p.epics = Array.from({ length: 6 }, (_, i) => ({ ...template, id: `area-${i}`, title: `Area ${i}` }));
  const jobs = p.epics.map(area => ({
    id: `blocked-${area.id}`, projectID: p.id, expectedRevision: p.revision, model: p.model, status: "failed", leaseUntil: null,
    context: { revision: p.revision, focusEpicID: area.id, includedIDs: ["idea"], omittedIDs: [], characters: 0, budget: 48000,
      definitionAssessment: { format: 1, epicID: area.id, inputKey: definitionInputKey(p, area.id) } },
    definitionBlock: { format: 1, reason: `Which behavior governs ${area.title}?` },
  } as Job));
  const findings = definitionDecisions(p, jobs);
  assert.equal(findings.filter(f => pendingDefinitionDecision(f, [])).length, 6);
  const props = { project: p, jobs, submissions: [] as Submission[], epicID: "all", sending: [], disabled: false,
    refine() { assert.fail("No inference"); }, submit: async () => true, reviewRefinement: async () => true };
  for (const status of ["saved", "queued", "processing", "needs-attention", "completed"] as const) {
    const submissions: Submission[] = findings.map(finding => ({
      id: `clarification-${finding.id}`, projectID: p.id, status, applied: false, conflict: false, auto: false, research: false,
      submittedAt: "2026-12-04T00:00:00Z", input: { type: "note", epicID: finding.epicID, text: definitionDecisionPrefix(finding) + "Use the saved rule." },
    }));
    assert.equal(findings.filter(f => pendingDefinitionDecision(f, submissions)).length, 0, status);
    const html = renderToStaticMarkup(createElement(ReviewQueue, { ...props, submissions }));
    assert.match(html, /Needs your decision <span>0/);
    assert.match(html, /Earlier findings and saved clarifications/);
    assert.equal((html.match(/Your clarification is saved/g) ?? []).length, 6);
    assert.equal(findings.filter(f => pendingDefinitionDecision(f, submissions.map(s => ({ ...s, status: "superseded" })))).length, 6);
  }
  p.sources.push({ id: "new-note", kind: "note", epicID: "project", text: "New shared behavior" });
  const before = structuredClone({ p, jobs });
  assert.equal(definitionDecisions(p, jobs).filter(f => pendingDefinitionDecision(f, [])).length, 0);
  const staleHTML = renderToStaticMarkup(createElement(ReviewQueue, props));
  assert.match(staleHTML, /Needs your decision <span>0/);
  assert.equal((staleHTML.match(/Refresh definition coverage before making a decision/g) ?? []).length, 6);
  assert.deepEqual({ p, jobs }, before);
});

test("technical blockers stay neutral; partial assessment categories are not human input tasks", () => {
  const p = fixture();
  p.assessments = [{ epicID: "project", atRevision: p.revision, confidence: "low", explanation: "Review", answerVersions: {},
    checks: [{ dimension: "failures", status: "needs-review", importance: "critical", explanation: "Human decisions conflict", evidenceIDs: ["idea"] }] }];
  assert.equal(definitionDecisions(p, []).length, 0);
  p.epics.find((e) => e.id === "project")!.archived = true;
  assert.equal(definitionDecisions(p, []).length, 0, "Archived areas do not create inbox work");
  const job: Job = { id: "technical", projectID: p.id, expectedRevision: p.revision, model: p.model, status: "failed", leaseUntil: null,
    context: { revision: p.revision, focusEpicID: "inbox", includedIDs: ["missing-evidence"], omittedIDs: [], characters: 0, budget: 48000,
      definitionAssessment: { format: 1, epicID: "inbox", inputKey: definitionInputKey(p, "inbox") } },
    definitionBlock: { format: 1, reason: "An evidence record is unavailable" } };
  const finding = definitionDecisions(p, [job])[0]!;
  assert.equal(finding.label, "Assessment needs attention");
  const html = renderToStaticMarkup(createElement(DefinitionDecisionCard, { finding, project: p, submissions: [], submit: async () => true, disabled: false }));
  assert.match(html, /Evidence unavailable/); assert.match(html, /check Logs instead/);
  assert.ok(definitionDecisionPrefix({ ...finding, evidenceIDs: Array(2000).fill("long-evidence-id") }).length < 12000, "Notes reference the retained finding without copying an unbounded evidence list");
});

test("typed evidence lookup blockers stay outside product-decision counts and cannot invite clarification or correction", () => {
  const p = fixture(); p.requirements = []; p.refinements = [];
  const job: Job = { id: "lookup", projectID: p.id, expectedRevision: p.revision, model: p.model, status: "failed", leaseUntil: null,
    context: { revision: p.revision, focusEpicID: "inbox", includedIDs: ["idea"], omittedIDs: [], characters: 0, budget: 48000,
      definitionAssessment: { format: 1, epicID: "inbox", inputKey: definitionInputKey(p, "inbox") } },
    definitionBlock: { format: 1, kind: "evidence-lookup", reason: "The original saved death decision could not be identified safely." } };
  const props = { project: p, jobs: [job], submissions: [], epicID: "all", sending: [], disabled: false,
    refine: () => assert.fail("No inference"), submit: async () => { assert.fail("No automatic correction"); }, reviewRefinement: async () => true,
    clarifyDefinition: async () => { assert.fail("Do not turn lookup failures into human questions"); } };
  const before = JSON.stringify({ p, job });
  const html = renderToStaticMarkup(createElement(ReviewQueue, props));
  assert.match(html, /Needs your decision <span>0/);
  assert.match(html, /Review evidence problems — not product decisions/);
  assert.match(html, /Review blocked by evidence lookup/);
  assert.match(html, /refresh definition coverage/i);
  assert.doesNotMatch(html, /Clarify in Design|Save clarification|Your decision or correction|<textarea/);
  assert.equal(JSON.stringify({ p, job }), before);
  const product = { ...job, definitionBlock: { ...job.definitionBlock!, kind: "product-decision" as const } };
  const productHTML = renderToStaticMarkup(createElement(ReviewQueue, { ...props, jobs: [product] }));
  assert.match(productHTML, /Needs your decision <span>1/);
  assert.match(productHTML, /Clarify in Design/);
});

test("large assessment summaries never become hundreds of correction forms or decision counts", () => {
  const p = fixture(); p.requirements = []; p.refinements = [];
  p.epics = Array.from({ length: 20 }, (_, i) => ({ ...p.epics[0]!, id: `area-${i}`, title: `Area ${i}` }));
  p.assessments = p.epics.map((epic) => ({ epicID: epic.id, atRevision: p.revision, confidence: "medium", answerVersions: {},
    explanation: "Retain the previously evidenced computer release and human-directed 3D conversion.",
    checks: dimensions.map((dimension) => ({ dimension, importance: "important", status: "partial", evidenceIDs: ["idea"], explanation: "Already settled scope, not a question." })) }));
  const before = JSON.stringify(p);
  const html = renderToStaticMarkup(createElement(ReviewQueue, { project: p, submissions: [], jobs: [], epicID: "all", sending: [], disabled: false,
    refine: () => assert.fail("No inference"), submit: async () => { assert.fail("No automatic human note"); }, reviewRefinement: async () => true,
    clarifyDefinition: async () => { assert.fail("Explicit confirmation required"); } }));
  assert.match(html, /Needs your decision <span>0/);
  assert.match(html, /Let AI turn definition findings into Design questions/);
  assert.match(html, /Assessment categories are not a to-do list/);
  assert.doesNotMatch(html, /Save clarification|<textarea|Definition findings needing review/);
  assert.equal(JSON.stringify(p), before);
});

test("epic browsing paginates epics independently and explicit targets open the correct requirement page", () => {
  const groups = Array.from({ length: 30 }, (_, epic) => ({ id: `epic-${epic}`, title: `Epic ${epic}`,
    items: Array.from({ length: 60 }, (_, row) => ({ id: `r-${epic}-${row}` })) }));
  const props = { groups, scope: "fixture", label: "Specification", itemID: (item: { id: string }) => item.id,
    children: (item: { id: string }) => createElement("article", null, item.id) };
  const closed = renderToStaticMarkup(createElement(EpicRequirements<{ id: string }>, props));
  assert.match(closed, /1–25 of 30/);
  assert.equal((closed.match(/class="feature-group"/g) ?? []).length, 25);
  assert.doesNotMatch(closed, /<article/);
  const opened = renderToStaticMarkup(createElement(EpicRequirements<{ id: string }>, { ...props, target: "r-29-59" }));
  assert.match(opened, /26–30 of 30/);
  assert.match(opened, /51–60 of 60/);
  assert.match(opened, /Specification Epic 29 requirements pages/);
  assert.equal((opened.match(/<article/g) ?? []).length, 10);
  assert.match(opened, /r-29-59/);
  assert.doesNotMatch(opened, /<article>r-29-49/);
});

test("requirement search ignores case and whitespace and matches all words across evidence fields", () => {
  const fields = ["EPIC-access", "Account access", "REQ-42", "Save encrypted reports", "Local privacy", "Works offline"];
  assert.ok(matchesRequirementSearch("  REQ-42 OFFLINE  ", fields));
  assert.ok(matchesRequirementSearch("ACCESS privacy", fields));
  assert.ok(matchesRequirementSearch("", fields));
  assert.equal(matchesRequirementSearch("reports online", fields), false);
});

test("definition inspection exposes outdated category explanations and exact linked evidence, never gap-free unknown areas", () => {
  const project = fixture();
  project.revision = 2;
  project.assessments = [{ epicID: "project", atRevision: 1, confidence: "low", explanation: "Earlier whole-area review", answerVersions: {},
    checks: [{ dimension: "failures", importance: "critical", status: "unknown", explanation: "Recovery after failed saves is undecided.", evidenceIDs: [project.requirements[0]!.id, "missing-evidence"] }] }];
  const before = JSON.stringify(project);
  const html = renderToStaticMarkup(createElement(DefinitionAssessment, { project, area: coverage(project).epics.find((e) => e.epicID === "project")! }));
  assert.match(html, /Saved findings are retained/);
  assert.match(html, /Affected or uncertain findings may need deeper evidence review/);
  assert.match(html, /Checked at project version 1; current version 2/);
  assert.match(html, /Failure behavior/);
  assert.match(html, /Recovery after failed saves is undecided/);
  assert.ok(html.includes(project.requirements[0]!.statement));
  assert.match(html, /Evidence unavailable/);
  assert.match(html, /Previously flagged critical area/);
  const unassessed = renderToStaticMarkup(createElement(DefinitionAssessment, { project, area: coverage(project).epics.find((e) => e.epicID === "inbox")! }));
  assert.match(unassessed, /don’t yet know what details may be missing/);
  assert.doesNotMatch(unassessed, /0 critical gaps/);
  project.assessments[0]!.atRevision = 2;
  const current = renderToStaticMarkup(createElement(DefinitionAssessment, { project, area: coverage(project).epics.find((e) => e.epicID === "project")! }));
  assert.match(current, /Critical area needs clarification/);
  assert.doesNotMatch(current, /Previously flagged/);
  project.assessments[0]!.atRevision = 1;
  assert.equal(JSON.stringify(project), before);
});

test("gap backlog status distinguishes saved checks, unresolved decisions and no-call reuse without a completeness claim", () => {
  const job: Job = { id: "gap-job", projectID: "project", expectedRevision: 1, model: { providerID: "openai", modelID: "fixture" },
    status: "completed", leaseUntil: null, gapReport: { format: 1, state: "idle", checked: 2, pending: 0, waiting: 1, blocked: 1,
      total: 4, modelCalls: 0, explanation: "Bounded task checks are not proof of completeness." } };
  const before = structuredClone(job), html = renderToStaticMarkup(createElement(GapExplorationStatus, { job }));
  assert.match(html, /Gap exploration backlog/); assert.match(html, /2 groups reviewed/); assert.match(html, /waiting for your decisions/);
  assert.match(html, /No new questions does not mean/); assert.match(html, /View logs/);
  assert.equal(JSON.parse(projectLogs([job], [])[0]!.detail).gapReport.modelCalls, 0);
  assert.ok(!html.includes("100%")); assert.deepEqual(job, before);
});

test("gap status separates request-limit blockers from context blockers and names the incomplete saved check", () => {
  const project = fixture(), target = project.requirements[0]!;
  const job: Job = { id: "next-gap-job", projectID: project.id, expectedRevision: project.revision, model: project.model,
    status: "completed", leaseUntil: null, gapReport: { format: 1, state: "checked", checked: 1, pending: 0, waiting: 1, blocked: 2,
      total: 4, modelCalls: 1, requestBlocked: 1, exhaustedTasks: [{ format: 1, compatibility: "gap-evidence-v1", lens: "behavior",
        targetRecordID: target.id, inputKey: "0".repeat(64), sourceJobID: "saved-six-attempt-job" }], explanation: "Partial task check only." } };
  const before = structuredClone(job);
  const html = renderToStaticMarkup(createElement(GapExplorationStatus, { job, project }));
  assert.match(html, /2 unable to finish/); assert.match(html, /View logs/);
  const saved = JSON.parse(projectLogs([job], [])[0]!.detail).gapReport;
  assert.equal(saved.requestBlocked, 1); assert.equal(saved.blocked, 2);
  assert.equal(saved.exhaustedTasks[0].targetRecordID, target.id); assert.deepEqual(job, before);
});

test("pilot status distinguishes requested default from saved experimental policy and explains bounded auxiliary omissions", () => {
  const p = fixture(), context = planGapContext(p, [], "inbox");
  const request = { searchEvidence: { format: 1 as const, query: "gameplay", limit: 2 } };
  const result = searchPrefixAuxEvidence(p, context, request);
  const job: Job = { id: "pilot-job", projectID: p.id, expectedRevision: p.revision, model: p.model, status: "failed", leaseUntil: null,
    gapReport: { format: 1, state: "planned", checked: 0, pending: 3, waiting: 0, blocked: 0, total: 3, modelCalls: 1, explanation: "Not proof of completeness." },
    retrievalWork: { format: 1, research: false, requestedPolicy: "prefix", attempts: 1, stages: [{ revision: p.revision,
      contextKey: "0".repeat(64), includedIDs: context.manifest.includedIDs, request, searchResult: result }] } };
  const before = structuredClone(job), html = renderToStaticMarkup(createElement(GapExplorationStatus, { job }));
  assert.match(html, /View logs/); assert.doesNotMatch(html, /scan characters|auxiliary/);
  const saved = JSON.parse(projectLogs([job], [])[0]!.detail).retrieval;
  assert.equal(saved.requestedPolicy, "prefix");
  assert.deepEqual(saved.stages[0].searchResult.policy, result.policy);
  assert.deepEqual(job, before);
});

test("gap continuation status shows the durable six-request limit and never grants calls on render", () => {
  const job: Job = { id: "continued-job", projectID: "project", expectedRevision: 1, model: { providerID: "openai", modelID: "fixture" },
    status: "failed", leaseUntil: null, gapReport: { format: 1, state: "planned", checked: 0, pending: 3, waiting: 0, blocked: 0,
      total: 3, modelCalls: 6, explanation: "Exploration is not complete." },
    retrievalWork: { format: 1, research: false, attempts: 6, stages: [], continuation: { format: 1, sourceJobID: "exhausted-job", fromStage: 0 } } };
  const html = renderToStaticMarkup(createElement(GapExplorationStatus, { job }));
  assert.match(html, /View logs/);
  const saved = JSON.parse(projectLogs([job], [])[0]!.detail).retrieval;
  assert.equal(saved.attempts, 6); assert.deepEqual(saved.continuation, job.retrievalWork!.continuation);
  const continued = () => assert.fail("Rendering must not grant requests");
  assert.equal(renderToStaticMarkup(createElement(GapContinuation, { job, available: false, disabled: false, continueExploration: continued })), "");
  const offered = renderToStaticMarkup(createElement(GapContinuation, { job: { ...job, retrievalWork: { ...job.retrievalWork!, attempts: 3, continuation: undefined } }, available: true, disabled: false, continueExploration: continued }));
  assert.match(offered, /Continue exploration/); assert.match(offered, /up to three additional AI requests/);
  assert.match(offered, /Not now/); assert.match(offered, /<details><summary>Details/);
  assert.doesNotMatch(offered, /Choosing Resume|type="checkbox"/, "Consent is one direct action with usage disclosed beforehand");
});

test("page windows bound large lists and clamp empty, negative and shortened pages", () => {
  assert.deepEqual(pageWindow(500, 25, 25), { page: 1, pages: 20, start: 25, end: 50 });
  assert.deepEqual(pageWindow(26, 499, 25), { page: 1, pages: 2, start: 25, end: 26 });
  assert.deepEqual(pageWindow(0, 25, 25), { page: 0, pages: 1, start: 0, end: 0 });
  assert.equal(pageWindow(100, -25, 10).start, 0);
  assert.equal(pageWindow(101, 100, 50).end, 101);
});

test("secondary histories only render the first 25 rows without changing saved items", () => {
  const items = Array.from({ length: 500 }, (_, id) => ({ id: String(id) }));
  const html = renderToStaticMarkup(createElement(PagedList<{ id: string }>, { items, itemID: (item) => item.id, label: "History", children: (item) => createElement("article", null, item.id) }));
  assert.equal((html.match(/<article>/g) ?? []).length, 25);
  assert.match(html, /1–25 of 500/);
  assert.match(html, /Page 1 of 20/);
  assert.equal(items.length, 500);
});

function fixture(): Project {
  const project = projectSchema.parse({ id: "project", name: "Game", revision: 1, model: { providerID: "openai", modelID: "fixture" },
    sources: [{ id: "idea", kind: "initial", text: "A game" }], questions: [], summary: "Game", goals: [], actors: [], assumptions: [],
    requirements: ["jump", "aim", "pause"].map((id, index) => ({ id, statement: `Behavior ${id}`, rationale: "Gameplay", sourceIDs: ["idea"], epicID: "inbox", acceptance: ["Observable outcome"], status: index ? "proposed" : "accepted" })),
  });
  project.refinements = project.requirements.slice(0, 2).map((r) => ({ id: `cleanup-${r.id}`, requirementID: r.id, original: structuredClone(r),
    fingerprint: reviewFingerprint(r), status: "pending", statement: `Refined ${r.id}`, rationale: "Observable behavior", acceptance: ["Behavior is preserved"], reason: "Abstracted code", createdAtRevision: 1 }));
  return project;
}

test("definition overview separates live decisions from completeness and grids paginate before rendering", () => {
  const p = fixture();
  p.epics.push(...Array.from({ length: 180 }, (_, i) => ({ id: `epic${i}`, title: `Epic ${i}`, purpose: "", archived: false, dependencies: [] })));
  const original = JSON.stringify(p), view = definitionProgress(p, coverage(p));
  const overview = renderToStaticMarkup(createElement(DefinitionOverview, { view }));
  assert.match(overview, /Answers recorded/);
  assert.match(overview, /Requirement decisions/);
  assert.match(overview, /Needs assessment/);
  assert.doesNotMatch(overview, /Overall progress|100%|ready to build/i);
  const grid = renderToStaticMarkup(createElement(DefinitionCoverageGrid, { view, project: p }));
  assert.equal((grid.match(/class="coverage-cell /g) ?? []).length, 10 * 9);
  assert.match(grid, /Epic-by-topic coverage/);
  assert.match(grid, /Not assessed/);
  assert.doesNotMatch(grid, />Epic 179</);
  assert.equal(JSON.stringify(p), original);
});

test("updated Review warns immediately above decisions without an acknowledgement gate", () => {
  for (const contextOnly of [false, true]) {
    const p = fixture();
    p.refinements = [];
    const r = p.requirements[1]!;
    const draft = { note: "Keep my note", edited: true, fingerprint: reviewFingerprint(r), contextKey: decisionContextKey(p, [r.id]), revision: p.revision, original: structuredClone(r) };
    if (contextOnly) p.sources.push({ id: "new-context", kind: "note", text: "New gameplay constraint", epicID: "inbox" });
    else r.statement = "Updated aiming behavior";
    p.revision++;
    const before = structuredClone(p);
    const html = renderToStaticMarkup(createElement(ReviewQueue, { project: p, submissions: [], epicID: "all", sending: [], disabled: false,
      focusRequirementID: r.id, draftStore: { current: { [r.id]: draft } }, refine: () => {}, submit: async () => true, reviewRefinement: async () => true }));
    assert.match(html, /role="alert"><strong>Updated since you started reviewing\.<\/strong>[^<]*<\/p><div class="button-row">/);
    assert.match(html, /Keep my note/);
    assert.doesNotMatch(html, /Use note with updated requirement/);
    for (const label of ["Approve", "Reject", "Request changes"]) {
      assert.match(html, new RegExp(`<button class="[^"]+">${label}</button>`));
    }
    assert.equal(draft.revision, 1, "The original comparison basis is retained");
    assert.deepEqual(p, before);
  }
});

test("Review uses Refine as the single duplicate/conflict workflow without running it on render", () => {
  const p = fixture(), before = structuredClone(p);
  let calls = 0;
  const html = renderToStaticMarkup(createElement(ReviewQueue, { project: p, submissions: [], epicID: "all", sending: [], disabled: false,
    refine: () => { calls++; }, submit: async () => true, reviewRefinement: async () => true }));
  assert.match(html, /Improve requirements/);
  assert.match(html, /More specification actions/);
  assert.match(html, /opening this section starts no requests/);
  assert.match(html, /duplicates and conflicting choices/);
  assert.ok(!html.includes("Check approved requirements for duplicates and conflicts"));
  assert.ok(!html.includes("Approved requirement audit"));
  assert.equal(calls, 0);
  assert.deepEqual(p, before);
});

test("requirement review places duplicate removal and Request changes after Reject in the same button row", () => {
  const p = fixture();
  p.refinements = [];
  const html = renderToStaticMarkup(createElement(ReviewQueue, { project: p, submissions: [], epicID: "all", sending: [], disabled: false,
    focusItemID: "requirement:aim", refine: () => {}, submit: async () => true, reviewRefinement: async () => true, removeDuplicate: async () => true }));
  assert.match(html, /<div class="button-row"><button[^>]*>Approve<\/button><button[^>]*>Reject<\/button><button[^>]*>Remove as duplicate…<\/button><button[^>]*>Request changes<\/button><\/div>/);
});

test("refinement review places duplicate removal next to the keep action in the same button row", () => {
  const p = fixture();
  p.requirements = p.requirements.filter((r) => r.id !== "pause");
  const html = renderToStaticMarkup(createElement(ReviewQueue, { project: p, submissions: [], epicID: "all", sending: [], disabled: false,
    focusItemID: "refinement:cleanup-jump", refine: () => {}, submit: async () => true, reviewRefinement: async () => true, removeDuplicate: async () => true }));
  assert.match(html, /<div class="button-row"><button[^>]*>Approve refinement<\/button><button[^>]*>Keep current wording<\/button><button[^>]*>Remove as duplicate…<\/button><\/div>/);
});

test("Review opens the first decision while bounding a 500-item list and preserving counts and evidence", () => {
  const p = fixture();
  p.refinements = [];
  p.requirements = Array.from({ length: 500 }, (_, index) => ({ ...p.requirements[1]!, id: `pending-${index}`, statement: `Pending behavior ${index}` }));
  const before = structuredClone(p);
  const html = renderToStaticMarkup(createElement(ReviewQueue, { project: p, submissions: [], epicID: "all", sending: [], disabled: false,
    refine: () => assert.fail("Paging must not invoke a model"), submit: async () => true, reviewRefinement: async () => true }));
  assert.equal((html.match(/class="question-card review-card"/g) ?? []).length, 25);
  assert.equal((html.match(/class="review-card-heading" aria-expanded="true"/g) ?? []).length, 1);
  assert.match(html, /500 requirements/);
  assert.match(html, /Specification epics pages/);
  assert.ok(!html.includes("Pending behavior 25<"));
  assert.deepEqual(p, before);
});

test("unified review includes approved-target refinements without duplicating their pending original and restores the original after dismissal", () => {
  const p = fixture();
  assert.deepEqual(reviewItems(p, [], "pending").map((item) => item.id), ["requirement:pause", "refinement:cleanup-jump", "refinement:cleanup-aim"]);
  assert.equal(p.requirements[0]!.status, "accepted");
  assert.equal(reviewItems(p, [], "refinements").length, 2);
  assert.equal(reviewItems(p, [], "pending", "project").length, 0);
  p.refinements[1]!.status = "dismissed";
  assert.ok(reviewItems(p, [], "pending").some((item) => item.id === "requirement:aim"));
  p.refinements[0]!.status = "accepted";
  assert.equal(reviewItems(p, [], "refinements").length, 0);
  assert.deepEqual(reviewItems(p, [], "reviewed").filter((item) => item.kind === "refinement").map((item) => item.refinement.status), ["accepted", "dismissed"]);
});

test("stale cleanup does not hide changed requirements or pending review submissions", () => {
  const p = fixture();
  p.requirements[1]!.statement = "Changed aim behavior";
  assert.ok(reviewItems(p, [], "pending").some((item) => item.id === "requirement:aim"));
  const waiting: Submission = { id: "submission", projectID: p.id, status: "queued", applied: false, auto: false, research: false, submittedAt: "2026-01-01", input: {
    type: "review", requirementID: "aim", requirementText: p.requirements[1]!.statement, fingerprint: reviewFingerprint(p.requirements[1]!), action: "accepted", note: "",
  } };
  assert.ok(!reviewItems(p, [waiting], "pending").some((item) => item.id === "requirement:aim"));
  assert.ok(reviewItems(p, [waiting], "pending").some((item) => item.id === "refinement:cleanup-aim"));
  assert.equal(reviewItems(p, [waiting], "submitted").length, 0, "submitted records use their separate durable submission list");
});

test("outdated proposals expose explicit dismissal, targeted refresh and human duplicate removal without inference", () => {
  const p = fixture();
  p.requirements = p.requirements.filter((r) => r.id !== "pause");
  p.requirements[0]!.statement = "Current jump wording";
  // Keep this test focused on the stale card; the queue now prefers ready work.
  p.refinements[1]!.status = "dismissed";
  p.requirements[1]!.status = "accepted";
  const before = structuredClone(p);
  const html = renderToStaticMarkup(createElement(ReviewQueue, { project: p, submissions: [], epicID: "all", sending: [], disabled: false,
    focusItemID: "refinement:cleanup-jump", refine: () => assert.fail("No model calls on render"), refreshRefinement: () => assert.fail("No refresh on render"),
    removeDuplicate: async () => assert.fail("No decisions on render"), submit: async () => true, reviewRefinement: async () => true }));
  assert.match(html, /Dismiss outdated proposal/);
  assert.match(html, /Refresh this requirement/);
  assert.match(html, /Remove as duplicate/);
  assert.match(html, /No full refinement run is needed/);
  const form = renderToStaticMarkup(createElement(DuplicateRemovalForm, { project: p, removeID: "aim", keepID: "jump", disabled: false,
    save: async () => assert.fail("No automatic removal"), close: () => {} }));
  assert.match(form, /Current jump wording/);
  assert.match(form, /Confirm removal as duplicate/);
  assert.match(form, /survivor will not be rewritten/);
  assert.deepEqual(p, before);
});

test("review and duplicate removal explain pending evidence without invoking decisions or losing editable input", () => {
  const p = fixture();
  // Make a refinement the first expanded card.
  p.requirements = p.requirements.filter((r) => r.id !== "pause");
  const waiting: Submission = { id: "pending-note", projectID: p.id, status: "needs-attention", applied: true, auto: false, research: false, submittedAt: "2026-10-20",
    input: { type: "note", epicID: "project", text: "A changed shared choice" } };
  const before = structuredClone(p);
  const html = renderToStaticMarkup(createElement(ReviewQueue, { project: p, submissions: [waiting], epicID: "all", sending: [], disabled: false,
    focusItemID: "refinement:cleanup-jump", refine: () => assert.fail("No model calls"), submit: async () => assert.fail("No submission on render"), reviewRefinement: async () => assert.fail("No approval on render") }));
  assert.match(html, /Process the pending human input/);
  assert.match(html, /aria-disabled="true"[^>]*>Approve refinement/);
  const form = renderToStaticMarkup(createElement(DuplicateRemovalForm, { project: p, submissions: [waiting], removeID: "aim", keepID: "jump", disabled: false,
    save: async () => assert.fail("No removal on render"), close: () => {} }));
  assert.match(form, /pending human input/);
  assert.match(form, /aria-disabled="true"[^>]*>Confirm removal as duplicate/);
  p.refinements = [];
  const ordinary = renderToStaticMarkup(createElement(ReviewQueue, { project: p, submissions: [waiting], epicID: "all", sending: [], disabled: false, focusItemID: "requirement:aim",
    refine: () => {}, submit: async () => true, reviewRefinement: async () => true }));
  assert.match(ordinary, /Related processing needs attention/);
  assert.match(ordinary, /aria-disabled="true"[^>]*>Approve<\/button>/);
  assert.match(ordinary, /aria-disabled="true"[^>]*>Reject<\/button>/);
  assert.match(ordinary, /<textarea/);
  assert.equal(reviewReadiness(p, reviewItems(p, [waiting], "pending")[0]!, [waiting]), "attention", "Failed related input must not look like a running update");
  assert.deepEqual({ ...p, refinements: before.refinements }, before);
});

test("completion notices expose job/revision provenance and withdrawn suggestions leave actionable review without losing history", () => {
  const p = fixture(), proposal = p.refinements[0]!;
  proposal.status = "dismissed";
  p.reviewUpdates = { format: 1, items: [{ recordID: proposal.id, recordType: "refinement", kind: "withdrawn", jobID: "completed-job", revision: 2, submissionIDs: ["saved-response"], reason: "Related input changed its review basis; no human rejection was inferred." }] };
  const before = structuredClone(p);
  assert.ok(!reviewItems(p, [], "pending").some((item) => item.id === `refinement:${proposal.id}`));
  assert.ok(reviewItems(p, [], "reviewed").some((item) => item.id === `refinement:${proposal.id}`));
  const html = renderToStaticMarkup(createElement(ReviewUpdateNotice, { project: p, recordType: "refinement", recordID: proposal.id }));
  assert.match(html, /Proposal withdrawn after processing/); assert.match(html, /no human rejection was inferred/);
  assert.match(html, /completed-job/); assert.match(html, /saved-response/); assert.match(html, /revision 2/);
  assert.deepEqual(p, before);
});

test("idle review lists index all clarification link types once and match individual checks", () => {
  const p = fixture();
  p.refinements = [];
  p.requirements = Array.from({ length: 5000 }, (_, i) => ({ ...p.requirements[1]!, id: `r${i}`, sourceIDs: [`s${i}`] }));
  p.sources = p.requirements.map((_, i) => ({ ...p.sources[0]!, id: `s${i}`, questionID: `q${i}` }));
  const question = { text: "Which behavior?", whyItMatters: "Choice", options: [], epicID: "inbox" };
  p.questions = [
    { ...question, id: "q0", status: "pending" },
    { ...question, id: "linked", status: "delegated", evidenceIDs: ["r1", "s2"] },
    { ...question, id: "direct", status: "deferred", sourceID: "s3" },
    { ...question, id: "q4", status: "answered", evidenceIDs: ["r5"] },
    { ...question, id: "q6", status: "retired" },
  ];
  const pending = reviewItems(p, [], "pending");
  let reads = 0;
  p.requirements = new Proxy(p.requirements, { get(target, key, receiver) {
    if (typeof key === "string" && /^\d+$/.test(key)) reads++;
    return Reflect.get(target, key, receiver);
  } });
  const labels = reviewListReadiness(p, pending, [], [], {});
  assert.equal(labels.size, 5000);
  assert.equal(reads, 5000);
  assert.equal([...labels.values()].filter(label => label === "decision").length, 4);
  for (const item of pending.slice(0, 8)) assert.equal(labels.get(item.id), reviewReadiness(p, item, []));
});

test("review readiness distinguishes linked decisions, pending processing and stale proposals without treating all Design questions as blockers", () => {
  const p = fixture(); p.refinements = [];
  p.questions.push({ id: "unrelated", text: "An unrelated choice?", whyItMatters: "Another behavior", options: [], epicID: "inbox", status: "pending" });
  const item = reviewItems(p, [], "pending")[0]!;
  assert.equal(reviewReadiness(p, item, []), "ready");
  p.questions.push({ id: "linked", text: "Which aim behavior?", whyItMatters: "Required choice", options: [], epicID: "inbox", status: "pending", evidenceIDs: ["aim"] });
  for (const status of ["pending", "deferred", "delegated"] as const) {
    p.questions[1]!.status = status;
    assert.equal(reviewReadiness(p, item, []), "decision");
    assert.deepEqual(decisionClarifications(p, ["aim"]).map((q) => q.id), ["linked"]);
  }
  const job: Job = { id: "worker", projectID: p.id, expectedRevision: 1, model: p.model, status: "running", leaseUntil: Date.now() + 60000 };
  assert.equal(reviewReadiness(p, item, [], [job]), "updating");
  assert.deepEqual(decisionClarifications(p, ["aim"]).map((q) => q.id), ["linked"], "Worker priority must not hide clarification navigation");
  assert.equal(reviewReadiness(p, item, [], [job], true), "changed");
  const waiting: Submission = { id: "answer", projectID: p.id, status: "queued", auto: false, research: false, applied: false, submittedAt: "2026-10-21", input: { type: "answer", questionID: "linked", questionText: p.questions[1]!.text, sourceID: null, answer: { kind: "answer", text: "Concrete behavior" } } };
  assert.equal(reviewReadiness(p, item, [waiting]), "updating");
  assert.equal(reviewListReadiness(p, [item], [waiting], [], {}).get(item.id), "updating");
  waiting.conflict = true;
  assert.equal(reviewReadiness(p, item, [waiting]), "decision", "An unapplied conflicted answer must not hold the processing gate");
  p.questions[1]!.status = "answered";
  assert.equal(reviewReadiness(p, item, [waiting]), "ready");
  const failed: Submission = { ...waiting, id: "failed-review", status: "needs-attention", conflict: false, applied: true, input: { type: "review", requirementID: "aim", requirementText: p.requirements[1]!.statement, fingerprint: reviewFingerprint(p.requirements[1]!), action: "accepted", note: "" } };
  assert.equal(reviewReadiness(p, item, [failed]), "attention", "Failed follow-up must not look like active updating");
  assert.equal(p.questions[0]!.status, "pending");
});

test("Review opens a ready decision first and shows inline questions when explicitly focused, without submitting", () => {
  const p = fixture(); p.refinements = [];
  p.questions.push({ id: "linked", text: "Which aim behavior?", whyItMatters: "Required choice", options: [], epicID: "inbox", status: "deferred", evidenceIDs: ["aim"] });
  const before = structuredClone(p);
  const props = { project: p, submissions: [], epicID: "all", sending: [], disabled: false, refine: () => assert.fail("No model call"), submit: async () => assert.fail("No submission"), reviewRefinement: async () => assert.fail("No decision") };
  const html = renderToStaticMarkup(createElement(ReviewQueue, props));
  assert.match(html, /Ready to review <span>1<\/span>/);
  assert.match(html, /Needs a decision <span>1<\/span>/);
  assert.match(html, /class="review-card-heading" aria-expanded="true"/);
  p.requirements = p.requirements.filter((r) => r.id !== "pause");
  const inline = renderToStaticMarkup(createElement(ReviewQueue, { ...props, focusItemID: "requirement:aim", renderClarification: (q) => createElement("p", null, `Inline: ${q.text}`) }));
  assert.match(inline, /Decisions needed before approval/);
  assert.match(inline, /Inline: Which aim behavior\?/);
  assert.match(inline, /aria-disabled="true"[^>]*>Approve<\/button>/);
  assert.match(inline, /<button class="secondary">Reject<\/button>/);
  assert.match(inline, /Deferring or delegating does not settle/);
  assert.deepEqual({ ...p, requirements: before.requirements }, before);
});

test("processing a Review blocker follows a shared clarification outside the target feature and retains broader queue scope for mixed input", () => {
  const p = fixture();
  p.questions.push({ id: "shared", text: "Shared decision?", whyItMatters: "Affects aim", options: [], epicID: "project", status: "pending", evidenceIDs: ["aim"] });
  const answer: Submission = { id: "answer", projectID: p.id, status: "queued", auto: false, research: false, applied: false, submittedAt: "2026-10-21", input: { type: "answer", questionID: "shared", questionText: "Shared decision?", sourceID: null, answer: { kind: "answer", text: "Human choice" } } };
  const note: Submission = { ...answer, id: "note", input: { type: "note", epicID: "inbox", text: "Feature constraint" } };
  const before = structuredClone({ p, answer, note });
  assert.deepEqual(reviewProcessingScope(p, [answer, note], ["answer"]), { focusEpicID: "project" });
  assert.deepEqual(reviewProcessingScope(p, [answer, note], ["note"]), { focusEpicID: "inbox" });
  assert.deepEqual(reviewProcessingScope(p, [answer, note], ["answer", "note"]), {});
  assert.deepEqual({ p, answer, note }, before);
});

test("Review comparison shows new relevant human evidence even when the requirement does not directly cite the new answer", () => {
  const p = fixture(), original = structuredClone(p.requirements[1]!);
  const originalEvidence = decisionEvidenceSources(p, ["aim"]).map((s) => s.id);
  p.sources.push({ id: "shared-answer", kind: "answer", text: "Never expose private reports", epicID: "project", questionID: "shared" });
  const before = structuredClone(p);
  const html = renderToStaticMarkup(createElement(ReviewComparison, { project: p, original, current: p.requirements[1]!, evidenceIDs: originalEvidence }));
  assert.match(html, /wording and scenarios are unchanged/);
  assert.match(html, /New supporting evidence/);
  assert.match(html, /Never expose private reports/);
  assert.ok(!original.sourceIDs.includes("shared-answer"));
  // New scoped bases retain shared evidence; legacy key compatibility is checked separately.
  assert.deepEqual(JSON.parse(decisionContextKey(p, ["aim"])), ["human-review-basis-v2", [["aim", reviewFingerprint(original)]], ["idea", "shared-answer"], [["inbox", false, []], ["project", false, []]], [], []]);
  assert.deepEqual(p, before);
});

test("change requests use a separate required feedback editor without treating feedback as a decision", () => {
  const html = renderToStaticMarkup(createElement(ChangeRequestForm, { initialText: "", disabled: false, change: () => {}, send: async () => assert.fail("No submission on render"), close: () => {} }));
  assert.match(html, /Requested changes/); assert.match(html, /not approval or rejection/);
  assert.match(html, /maxlength="12000"/i); assert.match(html, /aria-disabled="true"[^>]*>Send change request/);
  const retained = renderToStaticMarkup(createElement(ChangeRequestForm, { initialText: "Keep my exact requested changes", disabled: true, reason: "Review updated evidence first", change: () => {}, send: async () => false, close: () => {} }));
  assert.match(retained, /Keep my exact requested changes/); assert.match(retained, /Review updated evidence first/);
});

test("active workers pause review decisions without hiding wording or disabling notes; completion and failure release the worker lock", () => {
  const p = fixture(); p.refinements = [];
  const job: Job = { id: "scan", projectID: p.id, expectedRevision: p.revision, model: p.model, kind: "scan", status: "running", leaseUntil: Date.now() + 60000 };
  const props = { project: p, submissions: [], epicID: "all", sending: [], disabled: false, focusRequirementID: "aim",
    refine: () => assert.fail("No inference"), submit: async () => assert.fail("No decision on render"), reviewRefinement: async () => assert.fail("No decision") };
  const active = renderToStaticMarkup(createElement(ReviewQueue, { ...props, jobs: [job] }));
  assert.match(active, /Project processing—decisions temporarily paused/);
  assert.match(active, /does not necessarily mean this requirement is changing/);
  assert.match(active, /Acceptance scenarios/);
  assert.match(active, /<textarea[^>]*>/);
  assert.doesNotMatch(active, /<textarea[^>]*disabled/);
  for (const label of ["Approve", "Reject", "Request changes"]) assert.match(active, new RegExp(`aria-disabled="true"[^>]*>${label}<\\/button>`));
  for (const status of ["completed", "failed", "cancelled"] as const) {
    const finished = renderToStaticMarkup(createElement(ReviewQueue, { ...props, jobs: [{ ...job, status }] }));
    assert.doesNotMatch(finished, /Project processing—decisions temporarily paused/);
    assert.match(finished, /<button class="primary">Approve<\/button>/);
  }
  const expired = renderToStaticMarkup(createElement(ReviewQueue, { ...props, jobs: [{ ...job, leaseUntil: 0 }] }));
  assert.match(expired, /<button class="primary">Approve<\/button>/);
  const help = renderToStaticMarkup(createElement(ReviewQueue, { ...props, jobs: [{ ...job, helpRequest: { questionID: "question", action: "why" } }] }));
  assert.match(help, /<button class="primary">Approve<\/button>/, "Advisory help does not own a specification write snapshot");
});
