import assert from "node:assert/strict";
import { resolve } from "node:path";
import { ProjectStore } from "../storage/store.js";
import { startApp } from "./server.js";
import { SnapshotEncoder } from "./snapshot.js";
import { OpenCodeCatalog } from "../runtime/catalog.js";
import { assessmentContextFingerprint } from "../core/execution-context.js";
import { requirementFingerprint } from "../core/implementation.js";

// Synthetic original text only. Never open a user store or invoke a model.
process.env.PLAYWRIGHT_BROWSERS_PATH ??= resolve(".reqwizit-state/browsers");
const { chromium, expect } = await import("@playwright/test");
const store = new ProjectStore(":memory:");
const p = store.create("Renderer memory fixture", "Keep saved decisions", { providerID: "openai", modelID: "fixture" });
const app = await startApp({ store, port: 0,
  catalog: new OpenCodeCatalog("unused", async () => ({ connected: ["openai"], all: [{ id: "openai", name: "Fixture", models: { fixture: { name: "Fixture" } } }] })),
  adapter: { async analyze() { assert.fail("Memory checks must not invoke inference"); } },
});
const browser = await chromium.launch();
try {
  const response = await fetch(`${app.origin}/api/projects/${p.id}`, { headers: { "X-Reqwizit-Token": app.token } });
  const snapshot = await response.json();
  snapshot.project.sources = Array.from({ length: 1419 }, (_, i) => ({ id: `s-${i}`, kind: "note", epicID: "inbox", text: `${i}: ${"Synthetic retained human evidence. ".repeat(350)}` }));
  snapshot.project.requirements = Array.from({ length: 539 }, (_, i) => ({ id: `r-${i}`, epicID: "inbox", status: "accepted", statement: `Save item ${i}`, rationale: "Preserve decisions", acceptance: ["Available after restart"], sourceIDs: [`s-${i}`] }));
  snapshot.project.questions = Array.from({ length: 545 }, (_, i) => ({ id: `q-${i}`, epicID: "inbox", status: "answered", sourceID: `s-${i}`, text: `How should item ${i} work?`, whyItMatters: "Decide behavior", options: [] }));
  const historyHeavy = process.argv.includes("--history-heavy");
  if (historyHeavy) {
    snapshot.project.sources = snapshot.project.sources.map((source: object, i: number) => ({ ...source, text: `${i}: ${"Synthetic human decision. ".repeat(50)}` }));
    snapshot.project.requirements = snapshot.project.requirements.map((r: { statement: string }) => ({ ...r, statement: `${r.statement}: ${"Synthetic requirement behavior. ".repeat(50)}` }));
    snapshot.project.questions = snapshot.project.questions.map((q: { text: string }) => ({ ...q, text: `${q.text} ${"Synthetic question context. ".repeat(50)}` }));
    snapshot.project.refinements = Array.from({ length: 352 }, (_, i) => {
      const original = snapshot.project.requirements[i];
      return { id: `refinement-${i}`, requirementID: original.id, original, fingerprint: "synthetic", statement: original.statement,
        rationale: "Preserve earlier wording", acceptance: original.acceptance, reason: "Saved earlier suggestion", status: "dismissed", createdAtRevision: 1,
        decisionBasis: { format: 1, contextKey: `${i}: ${"Synthetic frozen decision context. ".repeat(840)}` } };
    });
    snapshot.submissions = Array.from({ length: 1060 }, (_, i) => ({ id: `submission-${i}`, projectID: p.id, status: "completed", applied: false,
      auto: false, research: false, submittedAt: "2026-12-04T00:00:00.000Z", input: { type: "note", epicID: "inbox", text: `${i}: ${"Original synthetic note. ".repeat(38)}` },
      decisionBasis: { format: 1, contextKey: `${i}: ${"Original decision context. ".repeat(560)}` } }));
  }
  const page = await browser.newPage();
  const assessmentPublication = process.argv.includes("--assessment-publication");
  if (assessmentPublication) {
    assert.equal(historyHeavy, false, "Use each fixture independently");
    snapshot.project.sources = [{ id: "original", kind: "initial", epicID: "project", text: "Keep original decisions" }];
    snapshot.project.requirements = Array.from({ length: 96 }, (_, i) => ({ id: `r${i}`, epicID: "inbox", status: "accepted",
      statement: `Save record ${i}`, rationale: "Preserve decisions", acceptance: ["Survives restart"], sourceIDs: ["original"] }));
    snapshot.project.questions = [];
    const assessments = Object.fromEntries(snapshot.project.requirements.map((r: Parameters<typeof requirementFingerprint>[0]) => [r.id, {
      status: "complete", scope: "workspace", fingerprint: requirementFingerprint(r),
      contextFingerprint: assessmentContextFingerprint(snapshot.project, r.id), explanation: "Dated assessment",
      head: "head", capturedAt: "then", files: [], evidenceIDs: [], scenarios: [], omissions: 0, verified: false,
    }]));
    snapshot.execution = { ...snapshot.execution, assessments, workspaceAssessments: assessments };
    // New answer evidence expands every old context. Exact old saved fingerprints
    // stay present; current contexts must be checked, not silently invalidated.
    snapshot.project.sources.push({ id: "new-answer", kind: "note", epicID: "project",
      text: "Exact new human constraints. ".repeat(80_000) });
    snapshot.submissions = [{ id: "saved-answer", projectID: p.id, input: { type: "note", epicID: "project", text: "Keep the new constraints" },
      auto: false, research: false, status: "saved", applied: true, submittedAt: "2026-12-05T00:00:00.000Z" }];
  }
  await page.clock.install();
  const encoder = new SnapshotEncoder();
  let polls = 0;
  await page.route(`**/api/projects/${p.id}`, async route => {
    snapshot.project = { ...snapshot.project, revision: ++polls, name: `Renderer memory fixture ${polls}` };
    if (assessmentPublication) {
      snapshot.active = polls % 2 === 0;
      snapshot.submissions = snapshot.submissions.map((item: object) => ({ ...item, status: snapshot.active ? "processing" : "completed" }));
    }
    const known = JSON.parse(route.request().headers()["x-reqwizit-snapshot"] ?? "{}");
    const encoded = encoder.encode(snapshot, known);
    await route.fulfill({ body: encoded.body, contentType: "application/json", headers: { "X-Reqwizit-Snapshot": JSON.stringify(encoded.tokens) } });
  });
  await page.goto(app.origin);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Renderer memory fixture 1");
  const cdp = await page.context().newCDPSession(page);
  const sample = async () => {
    await cdp.send("HeapProfiler.collectGarbage");
    const heap = await cdp.send("Runtime.getHeapUsage");
    const dom = await cdp.send("Memory.getDOMCounters");
    return { usedMiB: Math.round(heap.usedSize / 1024 / 1024), nodes: dom.nodes, listeners: dom.jsEventListeners };
  };
  const samples = [{ polls, ...await sample() }];
  const iterations = assessmentPublication ? 12 : 60;
  for (let i = 0; i < iterations; i++) {
    const before = polls;
    await page.clock.runFor(2100);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Renderer memory fixture ${before + 1}`);
    if ((i + 1) % (assessmentPublication ? 4 : 10) === 0) samples.push({ polls, ...await sample() });
  }
  console.log(JSON.stringify({ historyHeavy, assessmentPublication, syntheticProjectCharacters: JSON.stringify(snapshot.project).length,
    syntheticSubmissionCharacters: JSON.stringify(snapshot.submissions).length, samples }, null, 2));
  assert.ok(samples.at(-1)!.usedMiB < samples[1]!.usedMiB + 48, "Repeated refreshes must not retain a project copy per poll");
  assert.ok(samples.at(-1)!.nodes < samples[1]!.nodes + 100, "Repeated refreshes must not accumulate detached UI trees");
  if (assessmentPublication) assert.ok(samples.every(sample => sample.usedMiB < 128),
    "Assessed publication must not retain a multi-megabyte current context for each of 96 requirements");
} finally { await browser.close(); await app.close(); store.close(); }
