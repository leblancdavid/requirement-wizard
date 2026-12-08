import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { startApp } from "./server.js";
import { ProjectStore } from "../storage/store.js";
import { OpenCodeCatalog } from "../runtime/catalog.js";
import { workspaceMenu, technicalProcessing, closeTechnicalViews } from "./menu-check-helpers.js";
import { browserDiagnostics } from "./browser-diagnostics.js";
import { emptyExecution } from "../core/execution.js";

process.env.PLAYWRIGHT_BROWSERS_PATH ??= resolve(".reqwizit-state/browsers");
const { chromium, expect } = await import("@playwright/test");
await mkdir(resolve(".reqwizit-state"), { recursive: true });
const store = new ProjectStore(":memory:");
let p = store.create("Workspace layout fixture", "Save offline reports", { providerID: "openai", modelID: "fixture" });
const seed = store.beginJob(p.id, p.revision).job;
store.claimJob(seed.id, Date.now() + 60000);
store.finishJob(seed.id, { summary: "Offline reports", goals: [], actors: [], assumptions: [], questions: [{ text: "Should reports work offline?", whyItMatters: "Choose disconnected behavior", epicID: "inbox", options: [{ label: "Offline", consequence: "Keep reports available" }, { label: "Online", consequence: "Require a connection" }] }], retireQuestions: [], requirements: [{ localID: "new:offline", statement: "Save reports offline", rationale: "Reports must survive disconnection", acceptance: ["A report saves without a network"], sourceIDs: [p.sources[0]!.id], epicID: "inbox" }] });
p = store.get(p.id);
const question = p.questions[0]!;
const response = store.enqueue(p.id, { id: crypto.randomUUID(), auto: false, research: false, input: { type: "answer", questionID: question.id, questionText: question.text, sourceID: null, answer: { kind: "answer", text: "Keep reports available offline" } } });
store.applyQueued(p.id);
store.saveSubmission({ ...store.submissions(p.id).find(item => item.id === response.id)!, status: "needs-attention", diagnostic: "Saved response review paused" });
p = store.get(p.id);
const failed = store.beginJob(p.id, p.revision).job;
store.claimJob(failed.id, Date.now() + 60000);
store.failJob(failed.id, "failed", "Original review diagnostic <script>not executable</script> access_token=private-secret");
const attentionResponse = structuredClone(store.submissions(p.id).find(item => item.id === response.id)!);
store.saveSubmission({ ...attentionResponse, status: "completed" });
let calls = 0;
const app = await startApp({ store, port: 0,
  catalog: new OpenCodeCatalog("unused", async () => ({ connected: ["openai"], all: [{ id: "openai", name: "OpenAI", models: { fixture: { name: "Fixture" } } }] })),
  connections: { async accounts() { return []; }, async models() { return []; }, async beginLogin() { throw new Error("No live sign-in"); }, loginStatus() { throw new Error("No live sign-in"); }, cancelLogin() {}, async test() { assert.fail("No connection probes"); }, cancelTest() {}, async disconnect() {}, async close() {} },
  adapter: { async analyze() { calls++; assert.fail("Navigation must not start AI work"); } },
});
const browser = await chromium.launch();
let diagnose: ReturnType<typeof browserDiagnostics> | undefined;
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 960 } });
  const progressReads: string[] = [];
  page.on("request", req => { if (req.url().includes("/progress-insights?")) progressReads.push(req.url()); });
  diagnose = browserDiagnostics(page);
  const errors: string[] = []; page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(app.origin);
  await (await workspaceMenu(page)).getByRole("button", { name: "Workspace layout fixture", exact: true }).click();
  await expect(page.getByRole("tab", { name: "Project map", exact: true })).toHaveCount(0);
  await expect(page.getByRole("tab")).toHaveCount(5);
  let before = structuredClone(store.get(p.id));
  const footer = page.getByRole("contentinfo", { name: "Discovery controls", exact: true });
  await expect(footer).toBeInViewport();
  const assertActionBarPosition = async () => {
    const header = (await page.locator(".topbar").boundingBox())!;
    const actions = (await page.locator(".design-footer").boundingBox())!;
    const content = (await page.locator(".tab-content").boundingBox())!;
    assert.ok(Math.abs(actions.y - header.y - header.height) < 1, "Actions sit directly below tabs");
    assert.ok(Math.abs(content.y - actions.y - actions.height) < 1, "Content starts below actions");
  };
  await assertActionBarPosition();
  await expect(page.getByRole("region", { name: "Current processing", exact: true })).toHaveCount(0);
  assert.ok((await page.locator(".topbar").boundingBox())!.height < 80, "Idle desktop header uses one compact row");
  const assertHeaderRow = async () => {
    const identity = (await page.locator(".app-header-leading").boundingBox())!;
    const tabs = (await page.getByRole("tablist", { name: "Workspace", exact: true }).boundingBox())!;
    assert.ok(identity.x + identity.width <= tabs.x, "Identity precedes the tabs without overlap");
    const header = (await page.locator(".topbar").boundingBox())!;
    assert.ok(tabs.y < identity.y + identity.height, "Identity and tabs remain on the same row");
    assert.ok(Math.abs(tabs.y + tabs.height - (header.y + header.height - 1)) < 1, "Tabs sit flush with the header bottom border");
    const content = (await page.locator(".workspace-content").boundingBox())!;
    assert.ok(Math.abs(tabs.x + tabs.width / 2 - content.x - content.width / 2) < 1, "Tabs are centered above the content, not the remaining header space");
  };
  await assertHeaderRow();
  // A snapshot-backed task exercises the notification without an AI request.
  const processingSnapshotRoute = `**/api/projects/${p.id}`;
  let processing = true;
  let stopped = 0;
  await page.route(processingSnapshotRoute, async route => {
    const snapshot = await (await route.fetch()).json();
    await route.fulfill({ json: { ...snapshot, active: processing } });
  });
  await page.route(`**/api/projects/${p.id}/cancel`, async route => {
    stopped++; processing = false; await route.fulfill({ json: {} });
  });
  await page.reload();
  const status = page.getByRole("region", { name: "Current processing", exact: true });
  await expect(status).toBeVisible();
  await expect(status.getByRole("progressbar", { name: "Project work" })).toBeVisible();
  await expect(status.getByRole("button")).toHaveCount(1);
  await expect(status.getByRole("button", { name: "Stop", exact: true })).toBeEnabled();
  await expect(page.locator(".topbar .project-status")).toHaveCount(0);
  const activeHeaderHeight = (await page.locator(".topbar").boundingBox())!.height;
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    if (width > 1100) await assertHeaderRow();
    await assertActionBarPosition();
    await expect(status).toBeInViewport({ ratio: 1 });
    const bounds = (await status.boundingBox())!;
    assert.ok(bounds.y > 844 / 2 && bounds.y + bounds.height <= 844 - 15, "Status floats near the bottom");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  }
  await page.screenshot({ path: ".reqwizit-state/browser-floating-processing-mobile.png" });
  await status.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(status).toHaveCount(0);
  assert.equal(stopped, 1, "Stop dispatches once to the task owner");
  await page.setViewportSize({ width: 1280, height: 960 });
  assert.equal((await page.locator(".topbar").boundingBox())!.height, activeHeaderHeight, "Processing never expands the header");
  processing = true;
  await page.reload();
  await expect(status).toBeVisible();
  processing = false;
  await expect(status).toHaveCount(0); // Completion disappears on the normal snapshot poll.
  await page.unroute(processingSnapshotRoute);
  await page.unroute(`**/api/projects/${p.id}/cancel`);
  await expect(footer.getByRole("button", { name: "Discover", exact: true })).toBeEnabled();
  await expect(footer.getByRole("combobox", { name: "Filter by feature" })).toHaveValue("all");
  await expect(footer.getByRole("combobox", { name: "Filter by feature" }).locator('option[value="all"]')).toHaveText("All epics");
  // Footer guidance stays off the layout, waits for sustained hover, and is
  // immediately available to keyboard users without starting any work.
  const discover = footer.getByRole("button", { name: "Discover", exact: true });
  await expect(footer.locator("small")).toHaveCount(0);
  await expect(discover).toHaveAccessibleDescription(/Find unanswered decisions.*Uses your connected account/);
  await expect(discover).not.toHaveAttribute("title");
  await discover.hover();
  await page.waitForTimeout(600);
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await page.mouse.move(0, 0);
  await page.waitForTimeout(2100);
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await discover.hover();
  await expect(page.getByRole("tooltip")).toContainText("Find unanswered decisions for your project", { timeout: 4000 });
  await expect(page.getByRole("tooltip")).toBeInViewport();
  await discover.press("Escape");
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await footer.getByRole("combobox", { name: "Question batch target" }).focus();
  await page.keyboard.press("Tab");
  await expect(discover).toBeFocused();
  await expect(page.getByRole("tooltip")).toContainText("Uses your connected account");
  await page.mouse.move(0, 0);
  await footer.getByRole("combobox", { name: "Filter by feature" }).focus();
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await expect(page.locator(".work-heading")).toHaveCount(0);
  await expect(page.locator(".workspace-status")).toHaveCount(0);
  await expect(page.locator(".question-cleanup")).toHaveCount(0);
  // Answered questions with failed follow-up must remain reachable from the badge
  // without recreating the duplicate attention list or starting AI work.
  store.saveSubmission(attentionResponse);
  await page.reload();
  await expect(footer.getByRole("button", { name: "Process answers", exact: true })).toBeEnabled();
  await expect(footer.getByRole("button", { name: "Discover", exact: true })).toHaveCount(0);
  await expect(footer.getByRole("combobox", { name: "Question batch target" })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: /^Design/ })).toContainText("1");
  await expect(page.getByRole("button", { name: "To answer 0", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Submitted 0", exact: true })).toBeVisible();
  await footer.getByRole("combobox", { name: "Filter by feature" }).selectOption("project");
  await page.getByRole("button", { name: "Needs attention 1", exact: true }).click();
  await expect(page.getByRole("heading", { name: question.text, exact: true })).toBeVisible();
  await expect(page.getByText(question.text, { exact: true })).toHaveCount(1);
  await expect(page.getByRole("region", { name: "Answers needing attention", exact: true })).toHaveCount(0);
  await page.locator(".question-card").getByRole("button", { name: "Edit answer", exact: true }).click();
  await expect(page.getByRole("textbox", { name: `Your answer to ${question.text}`, exact: true })).toHaveValue("Keep reports available offline");
  await expect(page.getByRole("region", { name: "Item processing error", exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Needs attention 1", exact: true }).click();
  await expect(page.getByRole("heading", { name: question.text, exact: true })).toBeVisible();
  await page.getByRole("button", { name: "To answer 0", exact: true }).click();
  await footer.getByRole("combobox", { name: "Filter by feature" }).selectOption("all");
  // A newer waiting correction belongs only in Submitted. Once its review has
  // completed, reopening must not resurrect the original failed attempt.
  const originalAttempt = structuredClone(store.submissions(p.id).find(item => item.id === response.id)!);
  const corrected = store.enqueue(p.id, { id: crypto.randomUUID(), auto: false, research: false, input: { type: "answer", questionID: question.id, questionText: question.text, sourceID: store.get(p.id).questions[0]!.sourceID!, answer: { kind: "answer", text: "Keep reports available offline" } } });
  await page.reload();
  const processRequests: Record<string, unknown>[] = [];
  const processRoute = `**/api/projects/${p.id}/process-responses`;
  await page.route(processRoute, async route => {
    processRequests.push(route.request().postDataJSON());
    await route.fulfill({ json: {} });
  });
  await footer.getByRole("combobox", { name: "Filter by feature" }).selectOption("project");
  const processAnswers = footer.getByRole("button", { name: "Process answers", exact: true });
  await expect(processAnswers).toBeEnabled();
  await expect(processAnswers).toHaveAccessibleDescription(/up to 128 saved answers across all features.*Uses your connected account/);
  await expect(footer.getByRole("button", { name: "Discover", exact: true })).toHaveCount(0);
  await expect(footer.getByRole("combobox", { name: "Question batch target" })).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(processAnswers).toBeInViewport();
  assert.equal(processRequests.length, 0, "Navigation and filtering cannot process answers");
  await processAnswers.click();
  await expect.poll(() => processRequests.length).toBe(1);
  assert.deepEqual(processRequests[0]!.submissionIDs, [response.id, corrected.id], "Retain both unfinished answer attempts, even outside the selected epic");
  assert.equal(processRequests[0]!.research, false);
  assert.equal(processRequests[0]!.revision, store.get(p.id).revision);
  await page.reload();
  await expect(processAnswers).toBeVisible();
  assert.equal(processRequests.length, 1, "Reload cannot repeat processing");
  await footer.getByRole("combobox", { name: "Filter by feature" }).selectOption("all");
  await page.setViewportSize({ width: 1280, height: 960 });
  await page.unroute(processRoute);
  await expect(page.getByRole("button", { name: "Needs attention 1", exact: true })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Current processing", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Submitted 1", exact: true }).click();
  await expect(page.getByRole("heading", { name: question.text, exact: true })).toBeVisible();
  store.applyQueued(p.id);
  store.saveSubmission({ ...store.submissions(p.id).find(item => item.id === corrected.id)!, status: "completed" });
  p = store.get(p.id); before = structuredClone(p);
  for (let reopen = 0; reopen < 2; reopen++) {
    await page.reload();
    await expect(page.getByRole("button", { name: /^Needs attention/ })).toHaveCount(0);
    await expect(page.getByRole("tab", { name: /^Design/ })).toContainText("0");
    await expect(page.getByRole("button", { name: "Previous answers 1", exact: true })).toBeVisible();
    await expect(footer.getByRole("button", { name: "Process answers", exact: true })).toHaveCount(0);
    await expect(footer.getByRole("button", { name: "Discover", exact: true })).toBeVisible();
  }
  assert.deepEqual(store.submissions(p.id).find(item => item.id === response.id), originalAttempt, "Old diagnostics and paid-work links remain untouched");
  // Intercept dispatch only: verify the existing bounded action and scope without inference.
  const requests: Record<string, unknown>[] = [];
  const analyzeRoute = `**/api/projects/${p.id}/analyze`;
  await page.route(analyzeRoute, async route => { requests.push(route.request().postDataJSON()); await route.fulfill({ status: 200, contentType: "application/json", body: "{}" }); });
  await footer.getByRole("button", { name: "Discover", exact: true }).click();
  await expect.poll(() => requests.length).toBe(1);
  assert.equal(requests[0]!.focusEpicID, undefined);
  assert.equal(requests[0]!.gapMode, "epic");
  assert.equal(requests[0]!.collectQuestionBatch, true);
  assert.equal(requests[0]!.questionTarget, 5);
  await footer.getByRole("combobox", { name: "Question batch target" }).selectOption("10");
  assert.equal(requests.length, 1, "Changing the batch size starts no request");
  await footer.getByRole("combobox", { name: "Filter by feature" }).selectOption("inbox");
  await footer.getByRole("button", { name: "Discover", exact: true }).click();
  await expect.poll(() => requests.length).toBe(2);
  assert.equal(requests[1]!.focusEpicID, "inbox");
  assert.equal(requests[1]!.questionTarget, 10);
  assert.equal(requests[1]!.collectQuestionBatch, true);
  await page.setViewportSize({ width: 390, height: 844 });
  await assertActionBarPosition();
  await expect(footer).toBeInViewport();
  await expect(footer.getByRole("combobox", { name: "Question batch target" })).toBeInViewport();
  await expect(footer.getByRole("button", { name: "Discover", exact: true })).toBeInViewport();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await page.screenshot({ path: ".reqwizit-state/browser-design-footer-mobile.png", fullPage: true });
  await footer.getByRole("combobox", { name: "Filter by feature" }).selectOption("all");
  await page.setViewportSize({ width: 1280, height: 960 });
  await page.unroute(analyzeRoute);
  await page.getByRole("tab", { name: /^Specification/ }).click();
  await expect(footer).toHaveCount(0);
  const refinementFooter = page.getByRole("contentinfo", { name: "Refinement controls", exact: true });
  await expect(refinementFooter).toBeInViewport();
  await assertActionBarPosition();
  await expect(refinementFooter.getByRole("button", { name: "Refine", exact: true })).toBeEnabled();
  await expect(refinementFooter.locator("small")).toHaveCount(0);
  await expect(refinementFooter.getByRole("button", { name: "Refine", exact: true })).toHaveAccessibleDescription(/You review changes before applying them.*Uses your connected account/);
  await page.route(analyzeRoute, async route => { requests.push(route.request().postDataJSON()); await route.fulfill({ status: 200, contentType: "application/json", body: "{}" }); });
  await refinementFooter.getByRole("combobox").selectOption("inbox");
  await refinementFooter.getByRole("button", { name: "Refine", exact: true }).click();
  await expect.poll(() => requests.length).toBe(3);
  assert.equal(requests[2]!.refinementOnly, true);
  assert.equal(requests[2]!.focusEpicID, "inbox");
  assert.equal(requests[2]!.research, false);
  await refinementFooter.getByRole("combobox").selectOption("all");
  await page.unroute(analyzeRoute);
  const specification = page.getByRole("region", { name: "Requirement review", exact: true });
  await expect(page.getByRole("tab", { name: /^Specification/ })).toHaveText("Specification1");
  await specification.getByRole("button", { name: /^Current specification/ }).click();
  await specification.getByRole("searchbox").fill("no matching requirement");
  await refinementFooter.getByRole("combobox").selectOption("project");
  await page.getByRole("tab", { name: /^Design/ }).click();
  await page.getByRole("tab", { name: /^Specification/ }).click();
  await expect(refinementFooter.getByRole("combobox")).toHaveValue("all");
  await expect(specification.getByRole("button", { name: /^Needs your decision/ })).toHaveAttribute("aria-pressed", "true");
  await expect(specification.getByRole("searchbox")).toHaveValue("");
  if (await specification.locator(".feature-group").getAttribute("open") === null) await specification.locator(".feature-group > summary").click();
  if (await specification.locator(".review-card-heading").getAttribute("aria-expanded") !== "true") await specification.locator(".review-card-heading").click();
  await expect(specification.getByText("A report saves without a network", { exact: true })).toBeVisible();
  await expect(page.locator(".definition-details")).toHaveCount(0);
  await page.getByText("Organize features", { exact: true }).click();
  await expect(page.getByLabel("Feature for Save reports offline", { exact: true })).toBeVisible();
  await page.getByText("Organize features", { exact: true }).click();
  await expect(page.getByRole("region", { name: "Current processing", exact: true })).toHaveCount(0);
  await expect(page.locator(".queue-trigger")).toHaveCount(0);
  assert.equal(progressReads.length, 0, "Other tabs do not load progress history or Design receipts");
  await page.getByRole("tab", { name: /^Progress/ }).click();
  const progressControls = page.getByRole("contentinfo", { name: "Project progress controls", exact: true });
  const progressPanel = page.getByRole("region", { name: "Project progress", exact: true });
  const definitionOverview = progressPanel.getByRole("region", { name: "Definition overview", exact: true });
  await expect(definitionOverview).toContainText("Answers recorded");
  await expect(definitionOverview).toContainText("1 of 1 active questions");
  await expect(progressPanel.getByRole("region", { name: "Recent progress", exact: true })).toContainText("No definition assessment yet");
  const refreshDefinition = progressControls.getByRole("button", { name: "Refresh definition coverage", exact: true });
  await expect(progressControls).toBeInViewport();
  await assertActionBarPosition();
  await expect(progressPanel.getByRole("button", { name: "Refresh definition coverage", exact: true })).toHaveCount(0);
  await expect(refreshDefinition).toHaveAccessibleDescription(/Uses your connected account.*Reuses current assessments.*does not change requirements or start coding/);
  await refreshDefinition.focus();
  await expect(page.getByRole("tooltip")).toContainText("Review how clearly your project is defined");
  await refreshDefinition.press("Escape");
  const progressStages = progressPanel.locator(".progress-stages > details");
  await expect(progressStages).toHaveCount(3);
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 960 });
    await assertActionBarPosition();
    await expect(progressControls).toBeInViewport();
    const boxes = await progressStages.evaluateAll(elements => elements.map(element => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height };
    }));
    for (let index = 1; index < boxes.length; index++) {
      assert.equal(boxes[index]!.x, boxes[0]!.x, "Status breakdowns share a column");
      assert.equal(boxes[index]!.width, boxes[0]!.width);
      assert.ok(boxes[index]!.y >= boxes[index - 1]!.y + boxes[index - 1]!.height, "Status breakdowns never overlap");
    }
    const heading = (await progressStages.first().locator(".progress-stage-heading").boundingBox())!;
    assert.ok(heading.width > boxes[0]!.width / 2, "Definition status keeps room for readable text");
    await progressStages.first().locator("summary").click();
    await expect(progressStages.first()).toHaveAttribute("open", "");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await progressStages.first().locator("summary").click();
    await page.locator(".tab-content").evaluate(element => { element.scrollTop = 0; });
    await page.screenshot({ path: `.reqwizit-state/browser-progress-${width}.png`, fullPage: true });
  }
  const refreshRequests: Record<string, unknown>[] = [];
  const refreshRoute = `**/api/projects/${p.id}/refresh-definition`;
  await page.route(refreshRoute, async route => { refreshRequests.push(route.request().postDataJSON()); await route.fulfill({ json: {} }); });
  assert.equal(refreshRequests.length, 0);
  await refreshDefinition.click();
  await expect.poll(() => refreshRequests.length).toBe(1);
  assert.equal(refreshRequests[0]!.revision, store.get(p.id).revision);
  assert.equal(refreshRequests[0]!.focusEpicID, undefined);
  await progressPanel.getByRole("button", { name: /Purpose & scope — Not assessed$/ }).first().click();
  const topic = progressPanel.getByRole("region", { name: "Selected definition topic", exact: true });
  await expect(topic).toBeFocused();
  await expect(topic).toContainText("Not assessed");
  assert.equal(refreshRequests.length, 1, "Inspecting a topic starts no assessment");
  await topic.getByRole("button", { name: "Check this area", exact: true }).click();
  await expect.poll(() => refreshRequests.length).toBe(2);
  assert.equal(refreshRequests[1]!.focusEpicID, "project", "Topic action uses the existing bounded single-area refresh");
  for (let visit = 0; visit < 3; visit++) {
    await page.getByRole("tab", { name: /^Design/ }).click();
    await expect(progressControls).toHaveCount(0);
    await page.getByRole("tab", { name: /^Progress/ }).click();
    await expect(refreshDefinition).toHaveCount(1);
    await expect(progressPanel.getByRole("button", { name: "Refresh definition coverage", exact: true })).toHaveCount(0);
  }
  assert.equal(refreshRequests.length, 2, "Repeated tab visits do not refresh or duplicate work");
  const insightsRoute = `**/api/projects/${p.id}/progress-insights?*`;
  let mismatchedReads = 0;
  await page.route(insightsRoute, async route => {
    mismatchedReads++;
    await route.fulfill({ json: { projectID: "another-project", revision: store.get(p.id).revision,
      baselineRevision: null, status: "no-assessment", changes: null, design: null } });
  });
  await page.getByRole("tab", { name: /^Design/ }).click();
  await page.getByRole("tab", { name: /^Progress/ }).click();
  const recentProgress = progressPanel.getByRole("region", { name: "Recent progress", exact: true });
  await expect(recentProgress).toContainText("Recent progress could not be loaded");
  await expect(recentProgress.getByRole("region", { name: "Latest Design search", exact: true })).toHaveCount(0);
  assert.equal(mismatchedReads, 1, "A mismatched response is rejected without an automatic retry");
  await page.unroute(insightsRoute);
  await recentProgress.getByRole("button", { name: "Check progress status", exact: true }).click();
  await expect(recentProgress).toContainText("No definition assessment yet");
  assert.equal(refreshRequests.length, 2, "Status recovery cannot dispatch an assessment");
  await page.unroute(refreshRoute);
  await page.setViewportSize({ width: 1280, height: 960 });
  await page.getByRole("tab", { name: /^Implement/ }).click();
  await expect(progressControls).toHaveCount(0);
  const buildFooter = page.getByRole("contentinfo", { name: "Planning and implementation controls", exact: true });
  await expect(buildFooter).toBeInViewport();
  await assertActionBarPosition();
  await expect(buildFooter.getByRole("button", { name: "Prepare plan", exact: true })).toBeDisabled();
  await expect(buildFooter.getByRole("button", { name: "Start implementation", exact: true })).toBeDisabled();
  await expect(buildFooter.locator("small")).toHaveCount(0);
  await buildFooter.getByRole("button", { name: "Prepare plan", exact: true }).focus();
  await expect(page.getByRole("tooltip")).toContainText("Review and approve it before coding");
  await buildFooter.getByRole("button", { name: "Start implementation", exact: true }).focus();
  await expect(page.getByRole("tooltip")).toContainText("can run commands and commit code");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(buildFooter).toBeInViewport();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await page.screenshot({ path: ".reqwizit-state/browser-implementation-footer-mobile.png", fullPage: true });
  await page.setViewportSize({ width: 1280, height: 960 });
  await page.getByRole("tab", { name: /^Specification/ }).click();
  const evidenceBlocked = store.beginJob(p.id, store.get(p.id).revision).job;
  store.claimJob(evidenceBlocked.id, Date.now() + 60000);
  store.checkpointRetrieval(evidenceBlocked.id, { format: 1, research: false, stages: [], attempts: 1 }, {
    revision: store.get(p.id).revision, focusEpicID: "inbox", characters: 100, budget: 96000,
    includedIDs: [p.sources[0]!.id], omittedIDs: [], epicReview: { format: 1, packageID: "fixture-evidence-block", inputKey: "a".repeat(64),
      epicID: "inbox", epicIDs: ["inbox"], recordIDs: [p.sources[0]!.id], kind: "workflow" } });
  store.finishEpicReviewBlocked(evidenceBlocked.id, { format: 1, total: 1, reviewed: 0, pending: 0, waiting: 0, blocked: 1, modelCalls: 1,
    explanation: "Saved bounded evidence review", blockers: [{ packageID: "fixture-evidence-block", epicID: "inbox", reason: "Original linked evidence is unavailable" }] });
  await (await workspaceMenu(page)).getByRole("button", { name: "Logs", exact: true }).click();
  const logs = page.getByRole("region", { name: "Logs", exact: true });
  await expect(page.getByRole("dialog", { name: "Logs", exact: true })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Activity & logs", exact: true })).toHaveAttribute("aria-selected", "true");
  const activityViews = page.getByRole("tablist", { name: "Activity & logs views", exact: true });
  await expect(activityViews.getByRole("tab", { name: "Logs", exact: true })).toHaveAttribute("aria-selected", "true");
  assert.notEqual(await page.evaluate(() => document.body.style.overflow), "hidden", "Logs is a page, not a modal scroll lock");
  const diagnostics = logs.locator("summary").filter({ hasText: /^Export discovery diagnostics$/ });
  await expect(diagnostics).toBeInViewport();
  assert.equal(await diagnostics.evaluate((element) => Boolean(element.compareDocumentPosition(document.querySelector("#logs .log-filters")!) & Node.DOCUMENT_POSITION_FOLLOWING)), true, "Diagnostics precede the log filters and entries");
  await logs.getByLabel("Search logs", { exact: true }).fill("Original review diagnostic");
  await logs.getByText("Log details", { exact: true }).click();
  await expect(logs.locator("pre")).toContainText("<script>not executable</script>");
  await expect(logs.locator("pre")).not.toContainText("private-secret");
  await expect(logs.locator("script")).toHaveCount(0);
  await expect(logs).toContainText("Started:");
  await expect(logs).toContainText("Finished:");
  await logs.getByLabel("Problems only", { exact: true }).check();
  await expect(logs.locator(".log-record")).toHaveCount(1);
  await logs.getByText("Export these logs", { exact: true }).click();
  const downloadPromise = page.waitForEvent("download");
  await logs.getByRole("button", { name: "Download loaded logs", exact: true }).click();
  const download = await downloadPromise;
  const { readFile } = await import("node:fs/promises");
  const exported = await readFile((await download.path())!, "utf8");
  assert.match(exported, /Loaded matching logs only/); assert.match(exported, /Original review diagnostic/);
  assert.doesNotMatch(exported, /private-secret/);
  await logs.getByLabel("Search logs", { exact: true }).fill("Original linked evidence is unavailable");
  await expect(logs.locator(".log-record")).toHaveCount(1);
  await expect(logs.locator(".log-record > small")).toContainText("Needs attention");
  await expect(logs.locator(".log-record")).toContainText("Blocked—supporting evidence needed; drafts not published");
  assert.equal(store.getJob(evidenceBlocked.id).status, "completed", "Logs must not rewrite the original worker receipt");
  await logs.getByLabel("Search logs", { exact: true }).fill("Original review diagnostic");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator(".tab-content").evaluate((element) => { element.scrollTop = 0; });
  await expect(diagnostics).toBeInViewport();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await page.screenshot({ path: ".reqwizit-state/browser-workspace-logs-mobile.png", fullPage: true });
  await diagnostics.focus();
  await page.keyboard.press("Escape"); await expect(logs).toBeVisible();
  await logs.getByRole("button", { name: "Back to workspace", exact: true }).click();
  await expect(logs).toHaveCount(0);
  assert.deepEqual(store.get(p.id), before);
  // Task-backed Activity links select the existing diagnostic rather than
  // manufacturing a duplicate browser-session record from its summary.
  const savedJobs = structuredClone(store.jobs(p.id));
  await page.getByRole("tab", { name: "Activity & logs", exact: true }).click();
  const activity = page.getByRole("region", { name: "Project activity feed", exact: true });
  await activity.getByLabel("Activity view", { exact: true }).selectOption("all");
  await activity.getByLabel("Activity type", { exact: true }).selectOption("problems");
  const failedActivity = activity.locator(".activity-entry").filter({ has: page.getByRole("heading", { name: "Discovery failed", exact: true }) });
  await failedActivity.getByText("View changes & details", { exact: true }).click();
  await failedActivity.getByRole("button", { name: "View logs", exact: true }).click();
  await expect(logs.locator(".log-record")).toHaveCount(1);
  await expect(logs).toContainText(failed.id);
  await expect(logs.locator("pre")).toContainText("Original review diagnostic");
  await expect(logs).not.toContainText("Activity record");
  await logs.getByRole("button", { name: "Back to workspace", exact: true }).click();
  await expect(activity.getByLabel("Activity type", { exact: true })).toHaveValue("problems");
  await expect(failedActivity.getByRole("button", { name: "View logs", exact: true })).toBeVisible();
  assert.deepEqual(store.jobs(p.id), savedJobs);
  // Deterministic live snapshot: keep mechanics out of the queue, swap to Pause,
  // and expose the exact current messages in the same Logs viewer.
  let running = true, stops = 0;
  const snapshotRoute = `**/api/projects/${p.id}`, stopRoute = `**/api/projects/${p.id}/cancel`;
  await page.route(snapshotRoute, async (route) => {
    const response = await route.fetch({ headers: { ...route.request().headers(), "if-none-match": "" } });
    const snapshot = await response.json();
    await route.fulfill({ response, json: { ...snapshot, active: running, progress: ["internal-stage-marker · lease checkpoint at revision 2"] } });
  });
  await page.route(stopRoute, async (route) => { stops++; running = false; await route.fulfill({ status: 200, contentType: "application/json", body: "{}" }); });
  await page.reload();
  await expect(status.getByRole("button", { name: "Stop", exact: true })).toBeEnabled();
  await expect(status.getByRole("button", { name: /^Continue/ })).toHaveCount(0);
  await expect(status).not.toContainText("You can keep reading and answering questions.");
  await expect(status).not.toContainText("internal-stage-marker");
  await status.getByRole("button", { name: "Stop", exact: true }).click();
  await expect.poll(() => stops).toBe(1);
  await (await workspaceMenu(page)).getByRole("button", { name: "Logs", exact: true }).click();
  await logs.getByLabel("Source", { exact: true }).selectOption("Live status");
  await logs.getByText("Log details", { exact: true }).click();
  await expect(logs.locator("pre")).toContainText("internal-stage-marker");
  await logs.getByRole("button", { name: "Back to workspace", exact: true }).click();
  await page.unroute(snapshotRoute); await page.unroute(stopRoute);
  // A saved plan remains a plan even after browsing Specification or Design.
  // Pausing must target execution, and Continue must never start coding/discovery.
  let planning = true, executionStops = 0;
  const continued: Record<string, unknown>[] = [];
  await page.route(snapshotRoute, async route => {
    const response = await route.fetch({ headers: { ...route.request().headers(), "if-none-match": "" } });
    const snapshot = await response.json();
    await route.fulfill({ response, json: { ...snapshot, active: false, implementationActive: planning, implementationOperation: planning ? "plan" : undefined,
      execution: { ...emptyExecution(), ...snapshot.execution, planning: { format: 1, id: "saved-plan", revision: p.revision, bindingID: "fixture", createdAt: "2099-01-01T00:00:00.000Z",
        status: planning ? "generating" : "interrupted", configFingerprint: "fixture", model: p.model } } } });
  });
  const executionStopRoute = `**/api/projects/${p.id}/execution-stop`, executionStartRoute = `**/api/projects/${p.id}/execution-start`;
  await page.route(executionStopRoute, async route => { executionStops++; planning = false; await route.fulfill({ status: 200, contentType: "application/json", body: "{}" }); });
  await page.route(executionStartRoute, async route => { continued.push(route.request().postDataJSON()); await route.fulfill({ status: 200, contentType: "application/json", body: "{}" }); });
  await page.reload();
  await expect(page.locator(".project-status")).toContainText("Planning implementation");
  await status.getByRole("button", { name: "Stop", exact: true }).click();
  await expect.poll(() => executionStops).toBe(1);
  await expect(status).toHaveCount(0);
  await (await technicalProcessing(page)).getByRole("button", { name: "Continue planning", exact: true }).click();
  await closeTechnicalViews(page);
  await expect.poll(() => continued.length).toBe(1);
  assert.equal(continued[0]!.operation, "plan");
  assert.equal(stops, 1, "Planning Pause did not cancel discovery");
  assert.deepEqual(store.get(p.id), before);
  await page.unroute(snapshotRoute); await page.unroute(executionStopRoute); await page.unroute(executionStartRoute);
  // Old workflow permission and completed work are not a queue. Even after
  // reopening, the user chooses the next process using the explicit footers.
  await page.getByRole("tab", { name: /^Design/ }).click();
  for (const completed of [false, true]) {
    await page.route(snapshotRoute, async route => {
      const response = await route.fetch({ headers: { ...route.request().headers(), "if-none-match": "" } });
      const snapshot = await response.json();
      await route.fulfill({ response, json: { ...snapshot, jobs: [], active: false, queuePaused: true,
        implementationActive: false, execution: emptyExecution(),
        workflow: { ...snapshot.workflow, enabled: true, active: false, paused: true, suspended: true, phase: "paused",
          grant: { used: 3, remainingMs: 1000, continuous: true },
          current: completed ? { kind: "discover", completed: true } : undefined,
          answerBatch: { savedResponses: 0, waiting: true }, questionBatch: undefined } } });
    });
    await page.reload();
    await expect(status).toHaveCount(0);
    await expect(page.locator(".queue-header").getByRole("button")).toHaveCount(0);
    await expect(footer.getByRole("button", { name: "Discover", exact: true })).toBeVisible();
    await page.unroute(snapshotRoute);
  }
  await page.reload();
  await (await workspaceMenu(page)).getByRole("button", { name: "Logs", exact: true }).click();
  await logs.getByLabel("Search logs", { exact: true }).fill("Original review diagnostic");
  await expect(logs.locator(".log-record")).toHaveCount(1);
  await page.getByRole("tab", { name: "Activity & logs", exact: true }).focus();
  await expect(page.getByRole("tab", { name: "Activity & logs", exact: true })).toBeFocused();
  await activityViews.getByRole("tab", { name: "Activity", exact: true }).click();
  await expect(logs).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Project activity feed", exact: true })).toBeVisible();
  await activityViews.getByRole("tab", { name: "Logs", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(logs).toBeVisible();
  await page.reload();
  await expect(logs).toHaveCount(0);
  // App errors remain accessible even while creating a project, without a project scope.
  await (await workspaceMenu(page)).getByRole("button", { name: "New project", exact: true }).click();
  await page.route("**/api/connections", (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Connection fixture failure Bearer private-connection-secret" }) }));
  await (await workspaceMenu(page)).getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page.getByRole("alert").first()).toBeVisible();
  const detailLink = page.getByRole("button", { name: "View logs", exact: true }).first();
  await detailLink.focus(); await detailLink.press("Enter");
  await expect(logs).toContainText("Connection fixture failure");
  await expect(logs).not.toContainText("private-connection-secret");
  await logs.getByRole("button", { name: "Show all logs", exact: true }).click();
  await logs.getByLabel("Scope", { exact: true }).selectOption("app");
  await logs.getByLabel("Search logs", { exact: true }).fill("Connection fixture failure");
  await expect(logs.locator(".log-record")).not.toHaveCount(0);
  await expect(activityViews.getByRole("tab", { name: "Activity", exact: true })).toBeDisabled();
  await logs.getByRole("button", { name: "Back to workspace", exact: true }).click();
  await expect(detailLink).toBeFocused();
  await expect(page.getByRole("region", { name: "Settings", exact: true })).toBeVisible();
  assert.equal(calls, 0); assert.deepEqual(errors, []);
  console.log("Workspace layout browser checks passed: canonical specification, unfinished queue, consolidated/redacted logs, reload, keyboard, app errors without a project, mobile. No inference.");
} catch (error) { await diagnose?.(".reqwizit-state/browser-workspace-layout-failure"); throw error; }
finally { await browser.close(); await app.close(); store.close(); }
