import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { projectSchema, type Job } from "../src/core/model.js";
import { emptyExecution } from "../src/core/execution.js";
import { continuationState, portableFiles, portableStateShape } from "../src/storage/portable.js";
import { stageContinuation, discardContinuation, createContinuationStage } from "../src/storage/continuation-parts.js";
import { hash, renderWorkspace } from "../src/storage/workspace.js";

// Full staging + rendering, unlike the older delta-only memory fixture. Counts
// resemble the supplied diagnostics, but all bodies are synthetic. No user DB,
// project paths, authentication or inference; this is not a production reproduction.
const parent = resolve(".reqwizit-state/tests"); mkdirSync(parent, { recursive: true });
const directory = mkdtempSync(resolve(parent, "render-memory-"));
try {
  const phased = process.argv.includes("--phased"), snapshots = phased ? 48 : 492;
  const project = projectSchema.parse({ id: "render-memory", name: "Synthetic portable rendering", revision: 493,
    model: { providerID: "openai", modelID: "fixture" },
    sources: [{ id: "initial", kind: "initial", epicID: "project", text: "Exact synthetic human evidence. ".repeat(32000) }],
    questions: [], requirements: [], summary: "Synthetic rendering", goals: [], actors: [], assumptions: [] });
  const jobs: Job[] = Array.from({ length: 695 }, (_, i) => ({ id: `job-${i}`, projectID: project.id, expectedRevision: i % snapshots + 1,
    status: "failed", model: project.model, leaseUntil: null,
    context: { revision: i % snapshots + 1, focusEpicID: null, characters: 0, budget: 96000, includedIDs: [], omittedIDs: [], refinementOnly: true },
    result: JSON.parse(JSON.stringify({ summary: `Synthetic reply ${i}: ${"Exact retained AI explanation. ".repeat(1600)}`,
      goals: [], actors: [], assumptions: [], questions: [], requirements: [], retireQuestions: [] })),
  }));
  const sink = phased ? createContinuationStage(directory) : undefined;
  let consumed = false, shape = portableStateShape(project, emptyExecution()), objectBatches = 0;
  let continuation: ReturnType<typeof continuationState> | undefined = continuationState(project, jobs, [],
    revision => {
      if (phased) assert.ok(consumed, "No historical normalization before paid ledgers are staged");
      return { ...project, revision, ...(phased ? { sources: [{ ...project.sources[0]!, text: `Historical ${revision}: ${project.sources[0]!.text}` }] } : {}) };
    }, undefined, undefined, undefined, { transferJobs: true, ...(sink ? {
      consumeJobs(selected: Job[]) {
        shape = portableStateShape(project, emptyExecution(), { formatVersion: 1, jobs: selected, submissions: [], snapshots: {}, objects: {} });
        sink.append("jobs", selected, true); consumed = true; return true;
      },
      consumeObjects(objects: Record<string, unknown>, metadata: ReturnType<typeof portableStateShape>) {
        if (metadata.formatVersion > shape.formatVersion) shape = metadata;
        objectBatches++; sink.append("objects", objects, true); assert.equal(Object.keys(objects).length, 0);
      },
    } : {}) });
  assert.equal(continuation.jobs.length, phased ? 0 : 695); assert.equal(Object.keys(continuation.snapshots).length, snapshots);
  if (phased) assert.equal(objectBatches, snapshots);
  jobs.length = 0;
  // Force the existing segmented representation to cover both serialization
  // routes without manufacturing a giant string simply to cross its threshold.
  const execution = emptyExecution(), metadata = portableFiles(project, execution, continuation, true, phased ? shape : undefined, phased);
  const staged = sink ? (() => {
    sink.append("submissions", continuation!.submissions, true); sink.append("snapshots", continuation!.snapshots, true);
    sink.append("objects", continuation!.objects, true); return sink.finish();
  })() : stageContinuation(directory, continuation, 8 * 1024 * 1024, 16 * 1024 * 1024);
  try {
    continuation = undefined;
    const files = renderWorkspace(project, execution, undefined, staged, metadata, phased);
    assert.equal(JSON.parse(files["state.json"]!).formatVersion, 48);
    assert.equal(hash(readFileSync(staged.path, "utf8")), staged.hash);
    let bytes = staged.bytes;
    for (const part of Object.values(staged.parts ?? {})) {
      assert.equal(statSync(part.path).size, part.bytes);
      assert.equal(hash(readFileSync(part.path, "utf8")), part.hash); bytes += part.bytes;
    }
    assert.ok(bytes > 32 * 1024 * 1024);
    console.log(JSON.stringify({ fixtureOnly: true, phased, jobs: 695, snapshots, stagedBytes: bytes,
      maxRssKiB: process.resourceUsage().maxRSS, result: "Full portable staging/render memory check passed",
      limitation: "Synthetic graph; not qualification of the reported real-project abort or latency." }));
  } finally { discardContinuation(staged); }
} finally { rmSync(directory, { recursive: true, force: true }); }
