import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import { tmpdir } from "node:os";
import { startApp } from "./server.js";
import { ProjectStore } from "../storage/store.js";
import { OpenCodeCatalog } from "../runtime/catalog.js";
import { workspaceMenu, technicalProcessing, closeTechnicalViews } from "./menu-check-helpers.js";
import type { ExplorationAdapter } from "../runtime/specification-exploration.js";

process.env.PLAYWRIGHT_BROWSERS_PATH ??= resolve(".reqwizit-state/browsers");
const { chromium, expect } = await import("@playwright/test");
const directory = await mkdtemp(join(tmpdir(), "reqwizit-design-ui-"));
const store = new ProjectStore(join(directory, "projects.sqlite"));
let project = store.create("Normal Design fixture", "Recover orders without duplicates", { providerID: "openai", modelID: "fixture" });
const job = store.beginJob(project.id, project.revision).job; store.claimJob(job.id, Date.now() + 60000);
store.finishJob(job.id, { summary: "Fixture", goals: [], actors: [], assumptions: [], questions: [], retireQuestions: [],
  requirements: ["Restore earlier orders after reconnecting", "Preserve earlier purchases"].map(statement => ({
    epicID: "project", statement, rationale: "Original idea", acceptance: ["Retain gains"], sourceIDs: [project.sources[0]!.id],
  })) });
project = store.get(project.id);
const emptyProject = store.create("No questions fixture", "Review a small project", { providerID: "openai", modelID: "fixture" });
const emptyJob = store.beginJob(emptyProject.id, emptyProject.revision).job; store.claimJob(emptyJob.id, Date.now() + 60000);
store.finishJob(emptyJob.id, { summary: "Empty-result fixture", goals: [], actors: [], assumptions: [], questions: [], retireQuestions: [],
  requirements: [{ epicID: "project", statement: "Keep saved records", rationale: "Original idea",
    acceptance: ["Retain records"], sourceIDs: [emptyProject.sources[0]!.id] }] });
const originalRequirements = structuredClone(project.requirements);
const question = "What should happen to an unfinished order after the customer reconnects?";
let calls = 0;
const adapter: ExplorationAdapter = { async explore(input) {
  calls++; assert.ok(input.design); assert.equal(input.design.format, 3);
  assert.ok(input.design.maxQuestions >= 1 && input.design.maxQuestions <= 5);
  if (calls === 2) await new Promise<void>((_, reject) => {
    if (input.signal.aborted) reject(new Error("Cancelled"));
    else input.signal.addEventListener("abort", () => reject(new Error("Cancelled")), { once: true });
  });
  for (const d of input.workspace.documents.filter(d => d.recordID)) await fetch(input.endpoint.url, { method: "POST",
    headers: { Authorization: `Bearer ${input.endpoint.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: d.recordID, method: "tools/call", params: { name: "read", arguments: { recordID: d.recordID } } }) });
  const questions = calls === 1 ? [{ text: question, whyItMatters: "Choose the visible recovery behavior.",
    evidenceIDs: [project.requirements[0]!.id], priorDecisionCheck: "Earlier gains remain preserved; this order behavior remains open.",
    options: [{ label: "Restore the order", consequence: "Continue the customer's saved order." },
      { label: "Ask before restoring", consequence: "Let the customer choose whether to resume." }] }] : [];
   const evidenceIDs = input.workspace.documents.flatMap(d => d.recordID && d.recordID !== input.opportunityFocus!.featureIDs[0] ? [d.recordID] : []);
  return { text: JSON.stringify({ summary: "Opportunity-first Design discovery", questions, conflicts: [], limitations: ["Not completeness proof."],
    opportunityReviews: [{ featureID: input.opportunityFocus!.featureIDs[0]!, topic: `Customer order choice ${calls}`,
      outcome: questions.length ? "finding" : "no-finding", intendedExperience: "Continue purchasing after returning.",
      decisionGap: "Whether to restore the unfinished order.", whyItMatters: "Changes the next customer action.",
      priorDecisionCheck: "Compared original order choices.", evidenceIDs, questionIndexes: questions.length ? [0] : [],
      conflictIndexes: [], knownFindingKeys: [] }],
  }), usage: [], assistantSteps: 1 };
} };
const app = await startApp({ store, port: 0, explorationRoot: join(directory, "experiments"), explorationAdapter: adapter,
  adapter: { async analyze() { assert.fail("Manual Design must not call the legacy evidence-packet adapter"); } },
  catalog: new OpenCodeCatalog("unused", async () => ({ connected: ["openai"], all: [{ id: "openai", name: "OpenAI", models: { fixture: { name: "Fixture" } } }] })),
  connections: { async accounts() { return []; }, async models() { return []; }, async beginLogin() { throw new Error("No login"); },
    loginStatus() { throw new Error("No login"); }, cancelLogin() {}, async test() { assert.fail("No probe"); }, cancelTest() {}, async disconnect() {}, async close() {} },
});
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 960 } }), errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.addInitScript(() => localStorage.setItem("reqwizit-auto", "false"));
  await page.goto(app.origin);
  await (await workspaceMenu(page)).getByRole("button", { name: "Normal Design fixture", exact: true }).click();
  const technicalStatus = page.getByRole("region", { name: "Design discovery", exact: true });
  const status = page.getByRole("region", { name: "Question search", exact: true });
  await expect(technicalStatus).toHaveCount(0);
  await expect(page.locator(".topbar")).not.toContainText("OpenCode");
  await expect(page.getByRole("button", { name: "Download Design discovery report", exact: true })).toHaveCount(0);
  assert.equal(calls, 0);
  await page.getByLabel("Question batch target", { exact: true }).selectOption("1");
  await page.getByRole("button", { name: "Discover", exact: true }).click();
  await expect(page.getByRole("heading", { name: question, exact: true })).toBeVisible({ timeout: 15000 });
  assert.equal(calls, 1); assert.equal(store.get(project.id).questions[0]!.status, "pending");
  await expect(page.getByRole("button", { name: "Discover", exact: true })).toBeDisabled();
  assert.deepEqual(store.get(project.id).requirements, originalRequirements);
  await page.getByRole("tab", { name: "Progress", exact: true }).click();
  const latestSearch = page.getByRole("region", { name: "Latest Design search", exact: true });
  await expect(latestSearch).toContainText("1 question added by this search");
  await expect(latestSearch).toContainText("1 review started");
  await expect(page.getByRole("region", { name: "Definition overview", exact: true })).toContainText("0 of 1 active questions");
  await expect(page.getByRole("region", { name: "Definition overview", exact: true })).toContainText("not been assessed");
  await expect(page.getByRole("region", { name: "Project exploration progress", exact: true })).toContainText("Earlier discovery explored");
  assert.equal(calls, 1, "Displaying new Design activity cannot repeat discovery or grant definition credit");
  await page.getByRole("tab", { name: /^Design/ }).click();
  await page.reload();
  await expect(page.getByRole("heading", { name: question, exact: true })).toBeVisible();
  await expect(technicalStatus).toHaveCount(0); assert.equal(calls, 1);
  const tools = await technicalProcessing(page);
  await expect(technicalStatus).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Logs", exact: true }).locator(".log-record").filter({ hasText: "Question search" }).first())
    .toContainText("1 question added");
  await tools.getByText("Question discovery diagnostics", { exact: true }).click();
  await expect(technicalStatus).toContainText("added 1 answerable");
  const downloading = page.waitForEvent("download");
  await technicalStatus.getByRole("button", { name: "Download Design discovery report", exact: true }).click();
  const download = await downloading, downloadedPath = join(directory, "design-report.json");
  await download.saveAs(downloadedPath);
  const exported = JSON.parse(await readFile(downloadedPath, "utf8"));
  assert.equal(exported.kind, "reqwizit-specification-exploration"); assert.equal(exported.status, "completed");
  assert.equal(exported.designPublication.questionIDs.length, 1); assert.equal(exported.proposals.questions[0].text, question);
  assert.equal(exported.collection.limits.maxEmptyRounds, undefined, "UI authorizes sustained v2 collection");
  assert.equal(exported.build.fingerprint.length, 64); assert.equal(calls, 1);
  await closeTechnicalViews(page);
  await expect(technicalStatus).toHaveCount(0);
  await page.getByLabel("Question batch target", { exact: true }).selectOption("5");
  await page.getByRole("button", { name: "Discover", exact: true }).click();
  await expect.poll(() => calls).toBe(2);
  const runningToast = page.getByRole("complementary", { name: "Active specification review", exact: true });
  await expect(runningToast).toContainText("1 of 5");
  await expect(runningToast.locator(".activity-spinner")).toBeVisible();
  await expect(runningToast.locator(".activity-spinner")).toHaveCSS("animation-name", "activity-spin");
  await page.getByRole("tab", { name: "Progress", exact: true }).click();
  await expect(latestSearch).toContainText("Finding questions");
  assert.equal(calls, 2);
  await page.getByRole("tab", { name: /^Design/ }).click();
  await runningToast.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(status).toContainText("Question search stopped", { timeout: 15000 });
  assert.equal(store.get(project.id).questions.length, 1);
  await page.getByRole("button", { name: "Discover", exact: true }).click();
   await expect(status).toContainText("No additional questions found", { timeout: 60000 });
   assert.equal(calls, 52, "Empty reviews continue to the fifty-review bound, not the old three-review stop");
  await expect(status).toContainText("1 of 5 questions ready");
  await expect(page.getByRole("button", { name: "Refresh Design discovery status", exact: true })).toHaveCount(0);
  const diagnostics = await technicalProcessing(page);
  await diagnostics.getByText("Question discovery diagnostics", { exact: true }).click();
  await technicalStatus.getByRole("button", { name: "Refresh Design discovery status", exact: true }).click();
   await expect(technicalStatus).toContainText("no request is running"); assert.equal(calls, 52);
  await technicalStatus.getByRole("button", { name: "Inspect Design discovery report", exact: true }).click();
  await expect(page.getByRole("article", { name: "Specification review result", exact: true })).toContainText("completed");
  await page.getByRole("tab", { name: /^Design/ }).click();
  const answer = page.getByRole("button", { name: "Answer", exact: true });
  if (await answer.count()) await answer.first().click();
  await page.getByRole("textbox", { name: `Your answer to ${question}`, exact: true }).fill("Restore the order and preserve earlier gains.");
  await page.getByRole("button", { name: "Save response →", exact: true }).click();
  await expect.poll(() => store.submissions(project.id).filter(s => s.input.type === "answer").length).toBe(1);
    assert.equal(calls, 52); assert.deepEqual(store.get(project.id).requirements, originalRequirements);
  await page.getByRole("tab", { name: "Progress", exact: true }).click();
  await expect(page.getByRole("region", { name: "Definition overview", exact: true })).toContainText("Process saved responses");
  await expect(page.getByRole("button", { name: "Refresh definition coverage", exact: true })).toBeDisabled();
  await expect(latestSearch).toContainText("50 reviews started");
  assert.equal(calls, 52);
  await (await workspaceMenu(page)).getByRole("button", { name: emptyProject.name, exact: true }).click();
  await expect(page.getByRole("heading", { name: "Ready for the next questions?", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Review pending decisions (1)", exact: true })).toBeVisible();
  await expect(page.getByText("Choose Discover for one review and up to five new questions.")).toBeVisible();
   assert.equal(calls, 52);
  await page.getByRole("button", { name: "Discover", exact: true }).click();
   await expect(page.getByRole("heading", { name: "No new questions found in this review.", exact: true })).toBeVisible({ timeout: 60000 });
  await expect(page.getByText("Ready for the next questions?", { exact: true })).toHaveCount(0);
  await expect(technicalStatus).toHaveCount(0);
  for (const name of ["Download Design discovery report", "Inspect Design discovery report", "Refresh Design discovery status"])
    await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
  const visibleCopy = await page.locator(".tab-content").innerText();
  assert.ok(!/OpenCode|evidence-linked|bounded review|model request|exploration checkpoint|Review result:/.test(visibleCopy));
  await expect(page.getByLabel("Question batch target", { exact: true })).toHaveValue("quick");
  assert.equal(calls, 53, "Quick stops after one empty review");
  await page.getByRole("tab", { name: "Progress", exact: true }).click();
  await expect(latestSearch).toContainText("0 questions added by this search");
  await expect(latestSearch).not.toContainText("1 question added by this search");
  await expect(page.getByRole("region", { name: "Definition overview", exact: true })).toContainText("0 of 0 active questions");
  assert.equal(calls, 53, "Project switching cannot show another project's paid activity or start work");
  await page.getByRole("tab", { name: /^Design/ }).click();
  const failedStatusRoute = `**/api/projects/${emptyProject.id}/design-discovery*`;
  await page.route(failedStatusRoute, route => route.fulfill({ status: 500, contentType: "application/json",
    body: JSON.stringify({ error: "Internal OpenCode checkpoint protocol failure" }) }));
  await page.reload();
  await expect(status).toContainText("We couldn’t check the latest results.");
  assert.ok(!/OpenCode|checkpoint protocol|Your work is saved/.test(await page.locator(".tab-content").innerText()));
   assert.equal(calls, 53);
  await page.unroute(failedStatusRoute);
  await status.getByRole("button", { name: "Check status", exact: true }).click();
  await expect(page.getByRole("heading", { name: "No new questions found in this review.", exact: true })).toBeVisible();
   assert.equal(calls, 53, "Status recovery never repeats the search");
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await page.screenshot({ path: resolve(".reqwizit-state/browser-design-simple.png"), fullPage: true });
  await page.getByRole("button", { name: "Review pending decisions (1)", exact: true }).click();
  await expect(page.getByRole("tab", { name: /^Specification/ })).toHaveAttribute("aria-selected", "true");
  assert.equal(calls, 53);
  assert.deepEqual(errors, []);
  console.log("Normal Design browser passed: plain idle/success/empty UI, hidden engine controls/header, explicit Logs-only diagnostics/export, normal answer cards, saved answers, reload, Stop, report navigation and mobile; no live inference.");
} finally { await browser.close(); await app.close(); store.close(); await rm(directory, { recursive: true, force: true }); }
