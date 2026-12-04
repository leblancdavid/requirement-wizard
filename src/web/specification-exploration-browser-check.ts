import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import { tmpdir } from "node:os";
import { startApp } from "./server.js";
import { ProjectStore } from "../storage/store.js";
import { OpenCodeCatalog } from "../runtime/catalog.js";
import { workspaceMenu } from "./menu-check-helpers.js";
import type { ExplorationAdapter } from "../runtime/specification-exploration.js";

process.env.PLAYWRIGHT_BROWSERS_PATH ??= resolve(".reqwizit-state/browsers");
const { chromium, expect } = await import("@playwright/test");
const directory = await mkdtemp(join(tmpdir(), "reqwizit-spec-ui-"));
const store = new ProjectStore(join(directory, "projects.sqlite"));
let project = store.create("Specification exploration fixture", "Recover orders without duplicates", { providerID: "openai", modelID: "fixture" });
const job = store.beginJob(project.id, project.revision).job; store.claimJob(job.id, Date.now() + 60000);
store.finishJob(job.id, { summary: "Fixture", goals: [], actors: [], assumptions: [], questions: [], retireQuestions: [],
  requirements: ["Restore earlier orders after reconnecting", "Preserve earlier purchases"].map(statement => ({
    epicID: "project", statement, rationale: "Original idea", acceptance: ["Retain gains"],
    sourceIDs: [project.sources[0]!.id],
  })) });
project = store.get(project.id);
const originalRevision = project.revision;
let calls = 0;
const adapter: ExplorationAdapter = { async explore(input) {
  calls++;
  if (calls > 1) await new Promise<void>((_, reject) => {
    if (input.signal.aborted) reject(new Error("Cancelled"));
    else input.signal.addEventListener("abort", () => reject(new Error("Cancelled")), { once: true });
  });
  for (const d of input.workspace.documents.filter(d => d.recordID)) {
    await fetch(input.endpoint.url, { method: "POST", headers: { Authorization: `Bearer ${input.endpoint.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: d.recordID, method: "tools/call", params: { name: "read", arguments: { recordID: d.recordID } } }) });
  }
  const evidenceIDs = input.workspace.documents.flatMap(d => d.recordID ? [d.recordID] : []);
  return { text: JSON.stringify({ summary: "Review one concrete restoration conflict", questions: [], limitations: ["Not completeness proof."],
    conflicts: [{ kind: "unresolved-human-intent", description: "The two order rules need an exact restoration boundary.",
      decisionNeeded: "Choose how to restore orders once.", evidenceIDs,
      affectedRequirementIDs: project.requirements.map(r => r.id), recordedDecisionIDs: [] }],
    scenarioReviews: input.pass!.assigned.map(pair => ({ ...pair, outcome: "finding",
      explanation: "Reviewed exact order restoration", evidenceIDs, questionIndexes: [], conflictIndexes: [0], knownFindingKeys: [] })),
  }), usage: [], assistantSteps: 1 };
} };
const app = await startApp({ store, port: 0, explorationRoot: join(directory, "experiments"), explorationAdapter: adapter,
  adapter: { async analyze() { assert.fail("Normal discovery must not run"); } },
  catalog: new OpenCodeCatalog("unused", async () => ({ connected: ["openai"], all: [{ id: "openai", name: "OpenAI", models: { fixture: { name: "Fixture" } } }] })),
  connections: { async accounts() { return []; }, async models() { return []; }, async beginLogin() { throw new Error("No login"); },
    loginStatus() { throw new Error("No login"); }, cancelLogin() {}, async test() { assert.fail("No probe"); }, cancelTest() {}, async disconnect() {}, async close() {} },
});
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 960 } });
  const errors: string[] = []; page.on("pageerror", e => errors.push(e.message));
  await page.goto(app.origin);
  await (await workspaceMenu(page)).getByRole("button", { name: "Specification exploration fixture", exact: true }).click();
  await page.getByRole("tab", { name: /^Specification/ }).click();
  await page.getByText("Experimental specification exploration", { exact: true }).click();
  const panel = page.getByRole("region", { name: "Specification exploration", exact: true });
  // A named section maps to region; no inference on mount, opening or reload.
  await expect(panel.getByRole("button", { name: "Start specification review", exact: true })).toBeDisabled();
  assert.equal(calls, 0);
  await panel.getByLabel(/I authorize sending/).check();
  await panel.getByRole("button", { name: "Start specification review", exact: true }).click();
  const result = panel.getByRole("article", { name: "Specification review result", exact: true });
  try { await expect(result).toContainText("completed", { timeout: 15000 }); }
  catch (error) { console.error({ calls, errors, panel: await panel.innerText() }); throw error; }
  assert.equal(calls, 1); assert.equal(store.get(project.id).revision, originalRevision);
  const reportID = await panel.getByLabel("Saved report ID", { exact: true }).inputValue();
  await page.reload();
  await page.getByRole("tab", { name: /^Specification/ }).click();
  await page.getByText("Experimental specification exploration", { exact: true }).click();
  await expect(result).toContainText("completed"); assert.equal(calls, 1);
  await panel.getByRole("button", { name: "Refresh saved review status", exact: true }).click();
  await expect(result).toContainText("completed"); assert.equal(calls, 1);
  await result.getByRole("button", { name: "Review repair 1", exact: true }).click();
  const repair = panel.getByRole("region", { name: "Human repair review", exact: true });
  await repair.getByLabel("Your repair review note").fill("I choose restoration exactly once and preserve earlier purchases.");
  await repair.getByRole("textbox", { name: "Statement", exact: true }).first().fill("Restore every saved order exactly once after reconnecting.");
  for (let i = 1; i <= 2; i++) {
    await repair.getByRole("combobox", { name: `Scope disposition ${i}`, exact: true }).selectOption("changed");
    await repair.getByRole("textbox", { name: `Scope review reason ${i}`, exact: true }).fill("Reviewed together against original evidence.");
  }
  await repair.getByRole("button", { name: "Preview exact repair", exact: true }).click();
  await expect(repair.getByRole("region", { name: "Exact repair preview", exact: true })).toBeVisible();
  assert.equal(store.get(project.id).revision, originalRevision);
  await expect(repair.getByRole("button", { name: "Apply approved repair", exact: true })).toBeDisabled();
  // Editing wording invalidates the previous preview and approval.
  await repair.getByLabel("Your repair review note").fill("I approve exactly-once restoration and preservation of earlier purchases.");
  await expect(repair.getByRole("region", { name: "Exact repair preview", exact: true })).toHaveCount(0);
  await repair.getByRole("button", { name: "Preview exact repair", exact: true }).click();
  await repair.getByLabel(/I reviewed the originals/).check();
  await repair.getByRole("button", { name: "Apply approved repair", exact: true }).click();
  await expect(result).toContainText("Dated result"); assert.equal(store.get(project.id).revision, originalRevision + 1);
  assert.equal(calls, 1); assert.equal(store.get(project.id).requirements[0]!.statement, "Restore every saved order exactly once after reconnecting.");
  await panel.getByLabel(/I authorize sending/).check();
  await panel.getByRole("button", { name: "Start specification review", exact: true }).click();
  await expect.poll(() => calls).toBe(2);
  await page.getByRole("tab", { name: /^Design/ }).click();
  await page.getByRole("complementary", { name: "Active specification review", exact: true })
    .getByRole("button", { name: "Stop specification review", exact: true }).click();
  await page.getByRole("tab", { name: /^Specification/ }).click();
  await expect(result).toContainText("cancelled", { timeout: 15000 });
  assert.equal(calls, 2);
  await panel.getByLabel("Saved report ID", { exact: true }).fill(reportID);
  await panel.getByRole("button", { name: "Load saved specification report", exact: true }).click();
  await expect(result).toContainText("Dated result");
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  assert.deepEqual(errors, []);
  console.log("Specification exploration browser check passed: consent, start, reload, review, preview invalidation, exact approval, stop and mobile; no live inference.");
} finally { await browser.close(); await app.close(); store.close(); await rm(directory, { recursive: true, force: true }); }
