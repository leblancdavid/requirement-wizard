import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import { ProjectStore } from "../storage/store.js";
import { runSubmissionStages } from "../service/submission-stages.js";
import { startApp } from "./server.js";
import { compactDatabaseCopy } from "../storage/compact-copy.js";
import { questionUpdateTargetsErrorMessage } from "../core/model.js";

process.env.PLAYWRIGHT_BROWSERS_PATH ??= resolve(".reqwizit-state/browsers");
const { chromium, expect } = await import("@playwright/test");
await mkdir(resolve(".reqwizit-state"), { recursive: true });
const compactHistory = process.argv.includes("--compact-history");
const guided = process.argv.includes("--guided");
const correctDraft = process.argv.includes("--correct-draft");
const narrow = process.argv.includes("--narrow-decision") || guided || correctDraft;
const legacy = process.argv.includes("--legacy") || narrow;
const uncited = process.argv.includes("--uncited") || legacy;
const directory = compactHistory ? await mkdtemp(resolve(".reqwizit-state/compact-browser-")) : undefined;
let store = new ProjectStore(directory ? join(directory, "source.sqlite") : ":memory:");
const empty = () => ({ summary: "Fixture", goals: [], actors: [], assumptions: [], requirements: [], questions: [], retireQuestions: [] });
let p = store.create("Saved conflict fixture", "Save reports", { providerID: "openai", modelID: "fixture", connectionID: "fixture-direct" });
const setup = store.beginJob(p.id, p.revision).job; store.claimJob(setup.id, Date.now() + 60000);
store.finishJob(setup.id, { ...empty(), requirements: [{ statement: "Reports can be saved offline.", rationale: "Original request", acceptance: ["Save without a network"], sourceIDs: [p.sources[0]!.id], epicID: "inbox" },
  ...legacy ? [{ statement: "Report return requires a network connection.", rationale: "Earlier rule", acceptance: ["Connect before returning"],
    sourceIDs: [p.sources[0]!.id], epicID: "inbox" }] : []] });
p = store.get(p.id);
if (legacy) {
  p = store.review(p.id, p.revision, p.requirements[0]!.id, "accepted", "Confirmed fixture offline rule");
  p = store.review(p.id, p.revision, p.requirements[1]!.id, "accepted", "Confirmed fixture return rule");
}
const questions = store.beginJob(p.id, p.revision).job; store.claimJob(questions.id, Date.now() + 60000);
store.finishJob(questions.id, { ...empty(), questions: [{ text: "How should reports be stored?", whyItMatters: "Storage", evidenceIDs: [p.requirements[0]!.id], epicID: "inbox", options: [{ label: "Local", consequence: "Offline" }, { label: "Remote", consequence: "Online" }] }] });
p = store.get(p.id); p = store.note(p.id, p.revision, "Earlier answer: reports require a network.", "inbox");
const earlier = p.sources.at(-1)!;
const queued = store.enqueue(p.id, { id: randomUUID(), auto: false, research: false, input: { type: "answer", questionID: p.questions[0]!.id, questionText: p.questions[0]!.text, sourceID: null, answer: { kind: "answer", text: "Use full report data." } } });
store.applyQueued(p.id, [queued.id]); p = store.get(p.id);
let item = store.submissions(p.id).find(s => s.id === queued.id)!;
if (legacy) { delete item.answerScope; store.saveSubmission(item); }
const task = { recordIDs: [item.appliedSourceID!, p.questions[0]!.id, ...legacy ? [] : [p.requirements[0]!.id], earlier.id], requiredEpicIDs: ["inbox"], isolatedTask: true as const, submissionFollowup: true as const, expandMandatory: true as const };
let failed = store.beginJob(p.id, p.revision).job; store.claimJob(failed.id, Date.now() + 60000);
try {
  await runSubmissionStages(store, { async analyze(_p, { context }) {
    return context.manifest.submissionStage!.phase === "read" ? empty() : { submissionCheck: { valid: false, reason: uncited
      ? "The retained offline acceptance scenario conflicts with requiring a network. The saved answer chooses the data but does not resolve whether that extra condition overrides offline saving."
      : `The retained offline acceptance scenario conflicts with earlier answer ${earlier.id}. Choose the rule.` } };
  } }, p, failed, item, task, { signal: new AbortController().signal, research: false });
} catch { store.failJob(failed.id, "failed", "Fixture product conflict"); }
item.status = "needs-attention"; item.jobID = failed.id; store.saveSubmission(item);
if (narrow) {
  const view = store.submissionConflictView(p, store.getJob(failed.id))!;
  store.resolveSavedResponse(p.id, p.revision, randomUUID(), failed.id, view.key, { kind: "custom", text: "Offline saving and return do not require a network." });
  p = store.get(p.id); item = store.submissions(p.id).find(s => s.id === item.id)!;
  failed = store.beginJob(p.id, p.revision).job; store.claimJob(failed.id, Date.now() + 60000);
  try {
    await runSubmissionStages(store, { async analyze(_p, { context }) {
      return context.manifest.submissionStage!.phase === "read" ? empty() : { submissionCheck: { valid: false,
        reason: correctDraft ? "The AI draft omitted the already-saved offline condition while adding a new storage behavior."
          : `The retained offline acceptance scenario conflicts with the earlier return requirement ${p.requirements[1]!.id}. Both govern this return.` } };
    } }, p, failed, item, task, { signal: new AbortController().signal, research: false });
  } catch { store.failJob(failed.id, "failed", "Fixture additional requirement needs an explicit decision"); }
  item.status = "needs-attention"; item.jobID = failed.id; store.saveSubmission(item);
}
const original = store.getJob(failed.id);
assert.ok(store.submissionConflictView(p, original));
if (directory) {
  store.close();
  await compactDatabaseCopy(join(directory, "source.sqlite"), join(directory, "compact.sqlite"));
  store = new ProjectStore(join(directory, "compact.sqlite"));
  assert.deepEqual(store.get(p.id), p); assert.deepEqual(store.getJob(failed.id), original);
}
let calls = 0, helpCalls = 0;
const app = await startApp({ store, port: 0, adapter: {
async clarify(_project, request) {
  helpCalls++; assert.ok(request.conflictGuide);
  return { explanation: "Your data choice is saved. Only the connection condition remains.", assumptions: [], followUp: null,
    conflictGuide: { format: 1, question: "Should reports save while there is no network?", options: [
      { label: "Keep offline saving", decision: "Saving and returning both work offline; remove the conflicting network restriction.",
        tradeoff: "Work continues without signal.", example: "Example: save a report while travelling without signal.",
        changes: ["Remove the network restriction from both affected rules."], unchanged: ["Keep the full report data and the previous offline choice."], evidenceIDs: [p.requirements[0]!.id] },
      { label: "Wait for a network", decision: "Saving and returning require a network.",
        tradeoff: "Work waits for signal.", example: "Example: wait for signal before saving.",
        changes: ["Require connectivity for saving."], unchanged: ["Keep the full report data."], evidenceIDs: [p.requirements[0]!.id] },
    ], recommendation: { optionIndex: 0, reason: "This retains the earlier offline goal.", assumptions: ["Offline access remains important."] },
      limitations: "Advisory only; the full verification still checks the resulting changes." } };
},
async analyze(project, { context }) {
  calls++;
  if (!legacy) throw new Error(questionUpdateTargetsErrorMessage);
  const decision = [...project.sources].reverse().find(s => s.savedResponseResolution?.submissionID === item.id)!;
   assert.ok(decision); assert.equal(decision.savedResponseResolution!.requirementIDs.length, correctDraft ? 1 : 2);
  if (context.manifest.submissionStage!.phase === "check") return { submissionCheck: { valid: true, reason: "Both rules checked against the explicit decision" } };
  const missing = p.requirements.flatMap(r => [r.id, ...r.sourceIDs]).filter(id => !context.manifest.includedIDs.includes(id));
  if (missing.length) return { submissionEvidence: { recordIDs: [...new Set(missing)] } };
   return { ...empty(), specificationUpdates: { format: 1, changes: p.requirements.filter(r => !correctDraft || decision.savedResponseResolution!.requirementIDs.includes(r.id)).map(r => ({
    type: "revise", requirementID: r.id, statement: r.id === p.requirements[0]!.id ? "Reports save offline without a network." : "Report return works offline without a network.",
    rationale: "Explicit decision reconciles offline saving and returning", acceptance: ["No network is required"],
    sourceIDs: [decision.id], reason: "Apply the user's explicit two-rule decision",
  })) } };
} } });
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const guideRequests: { preparation?: string; request?: unknown }[] = [];
  page.on("request", request => { if (request.url().endsWith("/question-help")) guideRequests.push(request.postDataJSON()); });
  await page.goto(app.origin);
  const card = page.getByRole("region", { name: "Resolve saved-response conflict", exact: true });
  await expect(card).toBeVisible(); await expect(card.getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Decisions to resolve", exact: true })).toBeVisible();
  await page.getByRole("tab", { name: /^Specification/ }).click(); await expect(card).toBeVisible();
  await page.getByRole("tab", { name: /^Design/ }).click(); await expect(card).toBeVisible();
   if (correctDraft) {
     const correction = page.getByRole("button", { name: "Correct draft using saved decisions · uses AI", exact: true });
     await expect(correction).toBeVisible();
     await expect(page.getByRole("region", { name: "Additional review permission", exact: true })).toContainText("checking the new draft against every original evidence batch");
     assert.equal(calls, 0); assert.equal(helpCalls, 0);
     await page.reload(); await expect(correction).toBeVisible(); assert.equal(calls, 0);
     const legacyConsent = await page.evaluate(async ({ id, revision, submissionID, jobID }) => {
       const response = await fetch(`/api/projects/${id}/process-responses`, { method: "POST", headers: {
         "Content-Type": "application/json", "X-Reqwizit-Token": document.querySelector<HTMLMetaElement>('meta[name="reqwizit-token"]')!.content,
       }, body: JSON.stringify({ revision, submissionIDs: [submissionID], research: false, resumeJobID: jobID,
         additionalRequests: 4, confirmAdditionalRequests: true }) });
       return response.status;
     }, { id: p.id, revision: p.revision, submissionID: item.id, jobID: failed.id });
     assert.equal(legacyConsent, 409); assert.equal(calls, 0);
     assert.equal(store.getJob(failed.id).submissionWork!.draftRepair, undefined);
     await page.setViewportSize({ width: 390, height: 844 });
     await expect(correction).toBeVisible();
     assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
     const request = page.waitForRequest(r => r.url().endsWith("/process-responses"));
     await correction.click();
     const body = (await request).postDataJSON();
     assert.equal(body.correctionPolicy, "saved-decision-correction-v1");
     assert.equal(body.resumeJobID, failed.id);
     await expect.poll(() => store.submissions(p.id).find(s => s.id === item.id)!.status).toBe("completed");
     const completed = store.jobs(p.id).at(-1)!;
     assert.equal(completed.submissionWork!.draftRepair!.policy, "saved-decision-correction-v1");
     assert.deepEqual(completed.submissionWork!.receipts.slice(0, original.submissionWork!.receipts.length), original.submissionWork!.receipts);
     assert.deepEqual(store.getJob(failed.id).submissionWork!.receipts, original.submissionWork!.receipts);
     assert.equal(store.submissions(p.id).find(s => s.id === item.id)!.resolutions!.length, 1, "Correction cannot manufacture another human decision");
     const used = calls; await page.reload(); assert.equal(calls, used); assert.equal(helpCalls, 0);
     await page.setViewportSize({ width: 390, height: 844 });
     assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
     console.log("Explicit saved-decision correction browser passed: no-call reload, separate correction consent, existing decision reused without restating it, original paid replies preserved and full verification before publication. Fixture only.");
   } else if (guided) {
    const guidance = card.getByRole("region", { name: "Guided decision", exact: true });
    await expect(guidance).toContainText("Offline saving and return do not require a network.");
    await expect(card.getByRole("textbox")).toHaveCount(0);
    await expect.poll(() => helpCalls).toBe(1); assert.equal(calls, 0);
    await expect.poll(() => guideRequests.length).toBe(1);
    const helpBody = guideRequests[0]!;
    assert.equal(helpBody.preparation, "automatic-once-v1");
    await expect(guidance).toContainText("Should reports save while there is no network?");
    await expect(guidance.getByRole("region", { name: "Suggested approach" })).toContainText("earlier offline goal");
    await expect(guidance.getByRole("radio", { checked: true })).toHaveCount(0);
    await expect(card.getByRole("button", { name: "Confirm & continue", exact: true })).toHaveCount(0);
    await expect(card.getByRole("button", { name: "Save & continue", exact: true })).toHaveCount(1);
    await expect(card.getByRole("button", { name: "Save & continue", exact: true })).toBeDisabled();
    assert.equal(helpCalls, 1); assert.equal(calls, 0);
    const reused = await page.evaluate(async ({ id, body }) => {
      const response = await fetch(`/api/projects/${id}/question-help`, { method: "POST", headers: { "Content-Type": "application/json",
        "X-Reqwizit-Token": document.querySelector<HTMLMetaElement>('meta[name="reqwizit-token"]')!.content }, body: JSON.stringify(body) });
      return { status: response.status, body: await response.json() };
    }, { id: p.id, body: helpBody });
    assert.equal(reused.status, 200); assert.equal(reused.body.reused, true); assert.equal(helpCalls, 1);
    await page.reload(); await expect(guidance).toContainText("Should reports save while there is no network?");
    await expect(guidance.getByRole("radio", { checked: true })).toHaveCount(0);
    assert.equal(helpCalls, 1); assert.equal(calls, 0);
    await guidance.getByRole("button", { name: "Help me decide", exact: true }).click();
    await expect(guidance).toContainText("Example—not a project fact:");
    await card.getByText("Original records & advanced editing", { exact: true }).click();
    await guidance.getByRole("radio", { name: "Keep offline saving · Suggested", exact: true }).check();
    await expect(card.getByRole("button", { name: "Save & continue", exact: true })).toHaveCount(1);
    await expect(card.getByRole("button", { name: "Save decision & continue review", exact: true })).toHaveCount(0);
    const preview = guidance.getByRole("region", { name: "Decision preview" });
    await expect(preview).toContainText("What will change"); await expect(preview).toContainText("What stays unchanged");
    await expect(preview).toContainText("Offline saving and return do not require a network.");
    assert.equal(calls, 0); assert.equal(store.submissions(p.id).find(s => s.id === item.id)!.resolutions!.length, 1);
    await page.route("**/resolve-saved-response", route => route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "Fixture failed save" }) }));
    await card.getByRole("button", { name: "Save & continue", exact: true }).click();
    await expect(card.getByRole("alert")).toContainText("draft is retained");
    await expect(guidance.getByRole("radio", { checked: true })).toHaveCount(1); assert.equal(calls, 0);
    await page.unroute("**/resolve-saved-response");
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: resolve(".reqwizit-state/guided-conflict-mobile.png"), fullPage: true });
    const saving = page.waitForRequest(r => r.url().endsWith("/resolve-saved-response"));
    await card.getByRole("button", { name: "Save & continue", exact: true }).click();
    const body = (await saving).postDataJSON();
    assert.deepEqual(body.requirementIDs, p.requirements.map(r => r.id));
    assert.match(body.choice.text, /Keep my already-saved decision/);
    assert.match(body.choice.text, /Saving and returning both work offline/);
    await expect.poll(() => store.submissions(p.id).find(s => s.id === item.id)!.status).toBe("completed");
    await expect(card).toHaveCount(0);
    const count = calls; await page.reload(); assert.equal(calls, count); assert.equal(helpCalls, 1);
    assert.deepEqual(store.getJob(failed.id), original);
    console.log("Guided conflict browser passed: automatic one-time advice, no default choice, local examples, current-decision preview, failed-save draft retention, one Save & continue even with advanced editing open, mobile, no-call reload/reuse and preserved paid history. Fixture only.");
  } else {
  await card.getByText("Original records & advanced editing", { exact: true }).click();
  if (legacy) {
    await page.getByRole("button", { name: "Needs attention 1", exact: true }).click();
    await page.getByRole("button", { name: "Edit answer", exact: true }).click();
    await page.getByRole("button", { name: "Make a decision", exact: true }).click();
    await expect(page.getByRole("tab", { name: /^Specification/ })).toHaveAttribute("aria-selected", "true");
    await expect(card).toBeFocused(); assert.equal(calls, 0);
  }
  await expect(card.getByRole("region", { name: "Why review stopped", exact: true })).toContainText("The retained offline acceptance scenario conflicts");
  await expect(card).toContainText("Reports can be saved offline."); await expect(card).toContainText("Use full report data.");
  if (uncited) {
    await expect(card).toContainText("One decision to finish this review");
    await expect(card).toContainText("You do not need to submit it again");
    await expect(card.getByRole("group", { name: "What should happen, and when?", exact: true }).getByRole("radio")).toHaveCount(0);
    await expect(card).not.toContainText(earlier.text);
    await page.reload(); await expect(card).toBeVisible(); assert.equal(calls, 0);
    await card.getByText("Original records & advanced editing", { exact: true }).click();
  } else await expect(card).toContainText(earlier.text);
  const save = card.getByRole("button", { name: "Save & continue", exact: true });
  await expect(save).toBeDisabled(); assert.equal(calls, 0);
  if (narrow) {
    await expect(card.getByRole("region", { name: "Saved decision needs additional scope" })).toContainText("all 2 listed requirements");
    await expect(card.getByRole("textbox", { name: "Your decision", exact: true })).toHaveValue("");
    await card.getByRole("button", { name: "Use my saved decision for these rules", exact: true }).click();
    await expect(card.getByRole("textbox", { name: "Your decision", exact: true })).toHaveValue("Offline saving and return do not require a network.");
    assert.equal(calls, 0);
  }
  await card.getByRole("textbox", { name: "Your decision", exact: true }).fill("Offline saving replaces only the network restriction.");
  if (!uncited) {
    await expect(card.getByRole("radio", { checked: true })).toHaveCount(1);
    await card.getByRole("radio", { name: "Use the existing requirement where the rules conflict", exact: true }).check();
    await card.getByRole("radio", { name: "Use a different rule or explain an exception", exact: true }).check();
  }
  await expect(card.getByRole("textbox")).toHaveValue("Offline saving replaces only the network restriction.");
  // Failed save retains draft and makes no inference request.
  await page.route("**/resolve-saved-response", route => route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "Fixture stale revision" }) }));
  await save.click(); await expect(card.getByRole("alert")).toContainText("draft is retained"); assert.equal(calls, 0);
  await expect(card.getByRole("textbox")).toHaveValue("Offline saving replaces only the network restriction.");
  await page.unroute("**/resolve-saved-response");
  if (legacy && !narrow) {
    await card.getByText("Also update another affected rule", { exact: true }).click();
    await card.getByRole("textbox", { name: "Find an affected requirement" }).fill("Report return");
    await expect(card.getByRole("checkbox", { checked: true })).toHaveCount(0);
    await card.getByRole("checkbox", { name: /^Also reconcile: Report return requires/ }).check();
    await card.getByRole("textbox", { name: "Your decision", exact: true }).fill("Offline saving and report return both work without a network. Remove the network restriction from both rules.");
    await page.route("**/resolve-saved-response", route => route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "Fixture changed selection" }) }));
    await save.click(); await expect(card.getByRole("alert")).toContainText("draft is retained");
    await expect(card.getByRole("checkbox", { name: /^Also reconcile: Report return requires/ })).toBeChecked();
    assert.equal(calls, 0); await page.unroute("**/resolve-saved-response");
  }
  if (narrow) {
    await card.getByRole("button", { name: "Use my saved decision for these rules", exact: true }).click();
    await card.getByRole("button", { name: "Edit resulting rules", exact: true }).click();
    await expect(card.getByRole("textbox", { name: "Resulting rule 1", exact: true })).toHaveValue(p.requirements[0]!.statement);
    await card.getByRole("textbox", { name: "Resulting rule 1", exact: true }).fill("");
    await expect(save).toBeDisabled();
    await card.getByRole("textbox", { name: "Resulting rule 1", exact: true }).fill("Reports can be saved without a network.");
    await card.getByRole("textbox", { name: "Acceptance scenarios for rule 1", exact: true }).fill("A complete report is saved offline.");
    await card.getByRole("textbox", { name: "Resulting rule 2", exact: true }).fill("Report return works without a network.");
    await card.getByRole("textbox", { name: "Acceptance scenarios for rule 2", exact: true }).fill("Return succeeds offline.");
    await expect(save).toBeEnabled(); assert.equal(calls, 0);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: resolve(`.reqwizit-state/saved-response-conflict${narrow ? "-narrow-decision" : legacy ? "-legacy" : uncited ? "-uncited" : ""}-mobile.png`), fullPage: true });
  const request = page.waitForRequest(r => r.url().endsWith("/resolve-saved-response"));
  await save.click(); const decisionBody = (await request).postDataJSON(); await expect.poll(() => calls).toBeGreaterThan(0);
  if (narrow) {
    assert.match(decisionBody.choice.text, /Requested resulting requirements/);
    assert.match(decisionBody.choice.text, /Reports can be saved without a network/);
    assert.match(decisionBody.choice.text, /Return succeeds offline/);
  }
  if (legacy) {
    assert.deepEqual(decisionBody.requirementIDs, p.requirements.map(r => r.id));
    await expect.poll(() => store.submissions(p.id).find(s => s.id === item.id)!.status).toBe("completed");
    await expect(card).toHaveCount(0);
    assert.ok(store.get(p.id).requirements.every(r => r.statement.includes("without a network")));
  } else {
    await expect(card).toContainText("Your decision is saved");
    await expect(card).toContainText("AI output-format error, not a request for another product decision");
  }
  const completedCalls = calls;
  const saved = store.submissions(p.id).find(s => s.id === item.id)!;
  assert.equal(saved.resolutions?.length, narrow ? 2 : 1); assert.deepEqual(saved.input, item.input); assert.deepEqual(store.getJob(failed.id), original);
  if (narrow) assert.deepEqual(saved.resolutions![0], item.resolutions![0], "Keep the earlier narrow decision exactly; never broaden it in place");
  const duplicate = await page.evaluate(async ({ projectID, body }) => {
    const response = await fetch(`/api/projects/${projectID}/resolve-saved-response`, { method: "POST", headers: { "Content-Type": "application/json",
      "X-Reqwizit-Token": document.querySelector<HTMLMetaElement>('meta[name="reqwizit-token"]')!.content }, body: JSON.stringify(body) });
    return { status: response.status, result: await response.json() };
  }, { projectID: p.id, body: decisionBody });
  assert.equal(duplicate.status, 200); assert.equal(duplicate.result.reused, true); assert.equal(calls, completedCalls);
  await page.reload();
  if (legacy) await expect(card).toHaveCount(0); else await expect(card).toContainText("Your decision is saved");
  assert.equal(calls, completedCalls);
  assert.equal(store.get(p.id).sources.at(-1)!.savedResponseResolution?.id, saved.resolutions!.at(-1)!.id);
  console.log(`Saved-response conflict browser passed (${narrow ? "saved narrow decision: explicit reuse for both primary rules completed both updates" : legacy ? "legacy question-only task: explicit two-rule decision completed both specification updates" : uncited ? "uncited blocker" : "cited conflict"}): Design/Specification navigation, exact evidence, no default/automatic requests, draft retention, failed save, mobile, one save-and-review action, original history and reload without retry. Synthetic adapter only.`);
  }
} finally { await browser.close(); await app.close(); store.close(); if (directory) await rm(directory, { recursive: true, force: true }); }
