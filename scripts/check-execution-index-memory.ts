import assert from "node:assert/strict";
import { projectSchema } from "../src/core/model.js";
import { assessmentCurrent, createExecutionIndex, emptyExecution } from "../src/core/execution.js";
import { requirementFingerprint } from "../src/core/implementation.js";
import { assessmentContextFingerprint } from "../src/core/execution-context.js";

// Keep previous/current calculation indexes alive across answer publications.
// Original saved fingerprints and evidence are untouched; no model or user data.
const p = projectSchema.parse({ id: "memory", name: "Execution context memory", revision: 1,
  model: { providerID: "openai", modelID: "fixture" },
  questions: [], summary: "", goals: [], actors: [], assumptions: [],
  sources: [{ id: "original", kind: "initial", epicID: "project", text: "Original decision" }],
  requirements: Array.from({ length: 96 }, (_, i) => ({ id: `r${i}`, epicID: "inbox", status: "accepted",
    statement: `Save record ${i}`, rationale: "Retain exact decisions", acceptance: ["Survives restart"], sourceIDs: ["original"] })),
});
const state = emptyExecution();
for (const r of p.requirements) state.assessments[r.id] = { status: "complete", scope: "workspace",
  fingerprint: requirementFingerprint(r), contextFingerprint: assessmentContextFingerprint(p, r.id),
  explanation: "Earlier saved finding", head: "head", capturedAt: "then", files: [], evidenceIDs: [], scenarios: [], omissions: 0, verified: false };
const original = JSON.stringify(state);
const indexes = [];
for (let revision = 2; revision <= 4; revision++) {
  const project = { ...p, revision, sources: [...p.sources, { id: `new-${revision}`, kind: "note" as const, epicID: "project",
    text: `${revision}: ${"Exact new human constraints. ".repeat(80_000)}` }] };
  const index = createExecutionIndex(project, state); indexes.push(index);
  for (let repeat = 0; repeat < 3; repeat++) for (const r of project.requirements)
    assert.equal(assessmentCurrent(project, state, r.id, state.assessments[r.id], index), false);
}
assert.equal(indexes.length, 3);
assert.ok(indexes.every(index => index.requirements.size === 96));
assert.equal(JSON.stringify(state), original, "Earlier saved findings and full fingerprints must remain exact");
console.log("Execution-index memory passed: three retained 96-requirement indexes with >2-MiB current evidence per target, under a 128-MiB heap; exact stale findings preserved.");
