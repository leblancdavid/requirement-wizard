import assert from "node:assert/strict";
import { resolve } from "node:path";
import { ProjectStore } from "../storage/store.js";
import { startApp } from "./server.js";
import { OpenCodeCatalog } from "../runtime/catalog.js";
import { diagnosticSections, discoveryMetricsSchema } from "../core/discovery-diagnostics.js";
import { workspaceMenu, technicalProcessing } from "./menu-check-helpers.js";

process.env.PLAYWRIGHT_BROWSERS_PATH ??= resolve(".reqwizit-state/browsers");
const { chromium, expect } = await import("@playwright/test");
const store = new ProjectStore(":memory:");
let project = store.create("Diagnostics export fixture", "PRIVATE human input must not be exported", { providerID: "openai", modelID: "fixture" });
const initial = store.beginJob(project.id, project.revision).job; store.claimJob(initial.id, Date.now() + 60000);
store.finishJob(initial.id, { summary: "Fixture", goals: [], actors: [], assumptions: [], questions: [], retireQuestions: [],
  requirements: [{ statement: "Keep records", rationale: "Original idea", acceptance: ["Records remain"],
    epicID: "project", sourceIDs: [project.sources[0]!.id] }] });
project = store.get(project.id);
const context = { characters: 95000, budget: 96000, includedRecords: 900, omittedRecords: 3000, areas: 32,
  sections: Object.fromEntries(diagnosticSections.map(key => [key, 1234567])),
  traversal: { visitedRecords: 1000, examinedEdges: 2000, missingRecords: 0 } };
const metrics = discoveryMetricsSchema.parse({ format: 1, state: "finished", elapsedMs: 100000, planningMs: 1000,
  initialContext: context, planningDecisions: null, requests: Array.from({ length: 1000 }, (_, index) => ({
    durationMs: index + 1, gapBeforeMs: index, outcome: "returned", response: "analysis", context,
  })) });
for (let i = 0; i < 2; i++) {
  const job = store.beginJob(project.id, project.revision).job; store.claimJob(job.id, Date.now() + 60000);
  store.saveDiscoveryMetrics(job.id, metrics); store.failJob(job.id, "failed", "PRIVATE diagnostic prose");
}
const before = JSON.stringify(store.get(project.id)), savedJobs = JSON.stringify(store.jobs(project.id));
let calls = 0;
const app = await startApp({ store, port: 0, adapter: { async analyze() { calls++; assert.fail("Export must not dispatch inference"); } },
  catalog: new OpenCodeCatalog("unused", async () => ({ connected: ["openai"],
    all: [{ id: "openai", name: "OpenAI", models: { fixture: { name: "Fixture" } } }] })),
  connections: { async accounts() { return []; }, async models() { return []; }, async beginLogin() { throw new Error("No login"); },
    loginStatus() { throw new Error("No login"); }, cancelLogin() {}, async test() { assert.fail("No probe"); },
    cancelTest() {}, async disconnect() {}, async close() {} },
});
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 960 } }), errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem("reqwizit-auto", "false"));
  await page.goto(app.origin);
  await (await workspaceMenu(page)).getByRole("button", { name: project.name, exact: true }).click();
  await technicalProcessing(page);
  await page.locator("summary").filter({ hasText: /^Export discovery diagnostics$/ }).click();
  const region = page.getByRole("region", { name: "Discovery diagnostics", exact: true });
  await expect(region).toContainText("Download Design discovery report");
  const exportButton = region.getByRole("button", { name: "Export discovery diagnostics", exact: true });
  const download = async () => {
    const [file] = await Promise.all([page.waitForEvent("download"), exportButton.click()]);
    assert.equal(file.suggestedFilename(), "reqwizit-discovery-diagnostics.json");
    const stream = await file.createReadStream(); assert.ok(stream);
    const chunks: Buffer[] = []; for await (const chunk of stream) chunks.push(Buffer.from(chunk));
    return Buffer.concat(chunks);
  };
  const wire = await download(), report = JSON.parse(wire.toString("utf8"));
  assert.ok(wire.length > 256000);
  const measured = report.runs.filter((run: { measurements: unknown }) => !!run.measurements);
  assert.equal(measured.length, 2);
  for (const run of measured) assert.deepEqual(run.measurements.requests, metrics.requests);
  assert.ok(!wire.includes(Buffer.from("PRIVATE"))); assert.ok(!wire.includes(Buffer.from(project.id)));
  await region.getByText(/Select runs ·/).click();
  await page.route("**/discovery-diagnostics", route => route.fulfill({ status: 400, contentType: "application/json",
    body: JSON.stringify({ error: "Selected diagnostics exceed the 8 MiB export bound. Select fewer runs or choose Newest run only." }) }));
  await exportButton.click();
  await expect(region.getByRole("alert")).toContainText("Select fewer runs");
  await region.getByRole("button", { name: "Newest run only", exact: true }).click();
  await expect(region.getByText("Select runs · 1 selected", { exact: true })).toBeVisible();
  await page.unroute("**/discovery-diagnostics");
  const newest = JSON.parse((await download()).toString("utf8"));
  assert.equal(newest.runs.length, 1); assert.equal(newest.runs[0].measurements.requests.length, 1000);
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  assert.deepEqual(errors, []); assert.equal(calls, 0);
  assert.equal(JSON.stringify(store.get(project.id)), before); assert.equal(JSON.stringify(store.jobs(project.id)), savedJobs);
  console.log("Discovery diagnostics browser passed: real export above 256 KB, every request retained, safe overflow error/Newest run only recovery, Design-report guidance, mobile, unchanged data and zero model calls.");
} finally { await browser.close(); await app.close(); store.close(); }
