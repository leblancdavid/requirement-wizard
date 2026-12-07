import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, renameSync, existsSync, rmSync, cpSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { spawnSync } from "node:child_process";
import Database from "better-sqlite3";
import { ProjectStore } from "./store.js";
import { hash, renderWorkspace, publishWorkspace, readPortableWorkspace } from "./workspace.js";
import { portableExecution, continuationState, decodePortable, portableFiles, portableStateShape, portableCompatibilityValue } from "./portable.js";
import { createContinuationStage, decodeContinuationParts, discardContinuation } from "./continuation-parts.js";
import { stageJSON, discardStaged } from "./staged-json.js";
import { ImplementationService } from "../service/implementation.js";
import { DiscoveryService, type DiscoveryOptions } from "../service/discovery.js";
import { reviewFingerprint, type Analysis, type Project, type Job } from "../core/model.js";
import { refinementContextKey, legacyRefinementContextKey, refinementCheckCurrent } from "../core/refinement-identity.js";
import { readRefinementEvidence } from "./refinement-evidence.js";
import { command } from "../service/git-delivery.js";
import { emptyExecution, type ExecutionConfig } from "../core/execution.js";
import { assessmentCaptureFingerprint, assessmentFootprint } from "./assessment.js";
import { captureWorkspace } from "./scan.js";
import { definitionQuestionTask } from "../core/readiness-questions.js";
import { definitionInputKey, definitionInputKeyIndex } from "../core/definition-identity.js";
import { changeGuardKey } from "../core/definition-change-guard.js";
import { DiscoveryQueue } from "../service/queue.js";
import { runReadinessStages } from "../service/readiness-stages.js";

const parent = resolve(".reqwizit-state/tests"); mkdirSync(parent, { recursive: true });
const selection = { providerID: "openai", modelID: "fixture", connectionID: "local-private-account" } as const;
const config: ExecutionConfig = { repository: "fixture/project", strategy: "main", branch: "implementation", providerID: "openai", modelID: "fixture", checks: ["node --version"], dependencies: {} };
test("publication identity reuse hashes repeated exact scopes once and keeps bounded metadata without caching evidence bodies", () => {
  const f = fixture();
  try {
    const project = { ...f.project, sources: [...f.project.sources, ...Array.from({ length: 1000 }, (_, i) => ({
      ...f.project.sources[0]!, id: `identity-source-${i}`, text: `Original decision ${i} ${"exact evidence ".repeat(20)}`,
    }))] };
    const before = JSON.stringify(project), index = definitionInputKeyIndex(project);
    const areas = [{ epicID: "project", evidenceIDs: [project.sources[0]!.id, "identity-source-3"] }];
    const expected = changeGuardKey(project, areas), direct = definitionInputKey(project, "project", areas[0]!.evidenceIDs);
    for (let i = 0; i < 400; i++) {
      const reordered = [...areas[0]!.evidenceIDs].reverse();
      assert.equal(index.key("project", [...reordered, reordered[0]!]), direct);
      assert.equal(changeGuardKey(project, areas, index.key), expected);
    }
    assert.equal(index.profile.computations, 1); assert.equal(index.profile.hits, 799);
    for (let i = 0; i < 400; i++) index.key("project", [`identity-source-${i}`]);
    assert.ok(index.profile.entries <= 256); assert.ok(index.profile.keyCharacters <= 131072);
    assert.equal(index.key("project", areas[0]!.evidenceIDs), direct, "Evicted scopes recompute exactly");
    const changed = { ...project, sources: project.sources.map((s, i) => i ? s : { ...s, text: "New human decision" }) };
    assert.notEqual(definitionInputKeyIndex(changed).key("project", areas[0]!.evidenceIDs), direct);
    assert.equal(JSON.stringify(project), before);
    const large = Array.from({ length: 1000 }, (_, i) => `missing-${i}-${"x".repeat(40)}`);
    const bounded = definitionInputKeyIndex(project);
    assert.equal(bounded.key("project", large), definitionInputKey(project, "project", large));
    assert.equal(bounded.profile.entries, 0, "Oversized scope keys are not retained or truncated");
  } finally { f.cleanup(); }
});

function fixture() {
  const directory = mkdtempSync(join(parent, "portable-")), root = join(directory, "repo"); mkdirSync(root);
  const database = join(directory, "source.sqlite"), store = new ProjectStore(database);
  let project = store.create("Portable app", "Keep saved work across clones", selection);
  const { job } = store.beginJob(project.id, project.revision); store.claimJob(job.id, Date.now() + 60000);
  store.finishJob(job.id, { summary: "Portable work", goals: [], actors: [], assumptions: [], questions: [], retireQuestions: [], requirements: Array.from({ length: 3 }, (_, i) => ({ statement: `Preserve saved behavior ${i}`, rationale: "Continue work", acceptance: [`Behavior ${i} survives restart`], sourceIDs: [project.sources[0]!.id] })) });
  project = store.get(project.id);
  for (const requirement of project.requirements) project = store.review(project.id, project.revision, requirement.id, "accepted", "");
  return { directory, root, database, store, project, cleanup() { store.close(); rmSync(directory, { recursive: true, force: true }); } };
}
async function wait(service: ImplementationService, id: string) {
  for (let attempt = 0; service.isActive(id) && attempt < 3000; attempt++) await delay(10);
  assert.equal(service.isActive(id), false, `Fixture worker finished: ${JSON.stringify(service.snapshot(id).assessmentRuns?.at(-1))}`);
}
function rewrite(root: string, name: string, mutate: (value: any) => void) {
  const directory = join(root, ".reqwizit"), target = join(directory, name);
  const value = JSON.parse(readFileSync(target, "utf8")); mutate(value);
  const content = JSON.stringify(value, null, 2) + "\n"; writeFileSync(target, content);
  const manifest = JSON.parse(readFileSync(join(directory, "manifest.json"), "utf8")); manifest.hashes[name] = hash(content);
  writeFileSync(join(directory, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
}

test("portable definition clarification retains current receipts and exact blocker provenance without replay or full activity history", async () => {
  const f = fixture(); let clone: ProjectStore | undefined, queue: DiscoveryQueue | undefined;
  try {
    const p = f.store.get(f.project.id), { job } = f.store.beginJob(p.id, p.revision);
    f.store.claimJob(job.id, Date.now() + 60000);
    f.store.attachContext(job.id, { revision: p.revision, focusEpicID: "project", includedIDs: [p.sources[0]!.id], omittedIDs: [], budget: 48000, characters: 0,
      definitionAssessment: { format: 1, epicID: "project", inputKey: definitionInputKey(p, "project") } });
    const blocked = f.store.blockDefinition(job.id, "Review the settled release scope before inventing a new decision.");
    const task = definitionQuestionTask(p, "project", blocked);
    const service = new DiscoveryService(f.store, { async analyze() { return { summary: "No new human decision is needed.", goals: [], actors: [], assumptions: [], questions: [], requirements: [], retireQuestions: [] }; } });
    const completed = await service.analyze(p.id, p.revision, { readinessQuestions: task });
    assert.equal(completed.status, "completed", completed.diagnostic);
    const current = f.store.get(p.id);
    f.store.connectWorkspace(p.id, current.revision, f.root); assert.equal(f.store.syncWorkspace(p.id)?.status, "saved");
    const bundle = readPortableWorkspace(f.root), decoded = decodePortable(bundle.files, selection);
    assert.ok(decoded.continuation.jobs.some((j) => j.id === job.id), "Keep exact source blocker needed by the task");
    assert.ok(decoded.continuation.jobs.some((j) => j.id === completed.id), "Keep the completed no-question receipt");
    assert.equal(decoded.continuation.jobs.length, 2, "Do not export unrelated interpretation/approval activity");
    const future = structuredClone(bundle.files), payload = JSON.parse(future["continuation.json"]!);
    payload.jobs.find((j: { id: string }) => j.id === completed.id).context.readinessQuestions.format = 99;
    future["continuation.json"] = JSON.stringify(payload);
    assert.throws(() => decodePortable(future, selection), /discriminator|Expected/);
    clone = new ProjectStore(":memory:"); const opened = clone.openWorkspace(f.root, selection);
    queue = new DiscoveryQueue(new DiscoveryService(clone, { async analyze() { assert.fail("Cloned compatible clarification must be reused"); } }));
    const reused = queue.clarifyDefinition(opened.id, opened.revision, "project");
    assert.equal(reused.reused, true); assert.match(reused.result!.summary, /No new human decision/);
    assert.deepEqual(clone.get(opened.id).sources, current.sources);
    assert.deepEqual(clone.get(opened.id).requirements, current.requirements);
  } finally { await queue?.close(); clone?.close(); f.cleanup(); }
});

test("portable staged clarification resumes in an empty store without repeating a completed read", async () => {
  const f = fixture(); let clone: ProjectStore | undefined;
  try {
    const p = f.project, source = f.store.beginJob(p.id, p.revision).job;
    f.store.claimJob(source.id, Date.now() + 60000);
    f.store.attachContext(source.id, { revision: p.revision, focusEpicID: "project", includedIDs: [p.sources[0]!.id], omittedIDs: [], characters: 0, budget: 48000,
      definitionAssessment: { format: 1, epicID: "project", inputKey: definitionInputKey(p, "project") } });
    const blocked = f.store.blockDefinition(source.id, "Compare original product rules"), task = definitionQuestionTask(p, "project", blocked);
    const job = f.store.beginJob(p.id, p.revision).job; f.store.claimJob(job.id, Date.now() + 60000);
    await runReadinessStages(f.store, { async analyze() { return { summary: "Saved reading", goals: [], actors: [], assumptions: [], questions: [], requirements: [], retireQuestions: [] }; } },
      p, job, task, { signal: new AbortController().signal, blockedJob: blocked, limits: { requests: 1, durationMs: 60000 } });
    f.store.connectWorkspace(p.id, p.revision, f.root); assert.equal(f.store.syncWorkspace(p.id)?.status, "saved");
    clone = new ProjectStore(":memory:"); const opened = clone.openWorkspace(f.root, selection); let calls = 0;
    const service = new DiscoveryService(clone, { async analyze(_p, { context }) {
      calls++; assert.equal(context.manifest.readinessStage!.phase, "check", "Completed read must not repeat");
      return { clarificationVerdict: { keepQuestions: [], summary: "No human question remains" } };
    } });
    const completed = await service.analyze(opened.id, opened.revision, { readinessQuestions: task });
    assert.equal(completed.status, "completed", completed.diagnostic); assert.equal(calls, 1);
    assert.deepEqual(clone.get(opened.id).requirements, p.requirements);
  } finally { clone?.close(); f.cleanup(); }
});

test("release gate: partial assessment -> commit -> actual clone -> empty database -> reuse completed calls", async () => {
  const f = fixture(); let producer: ImplementationService | undefined, consumer: ImplementationService | undefined, clonedStore: ProjectStore | undefined;
  let originalCalls = 0, cloneCalls = 0;
  const git = async (directory: string, args: string[]) => {
    const result = await command(directory, "git", args, AbortSignal.timeout(15000)); assert.equal(result.code, 0, result.output);
  };
  try {
    writeFileSync(join(f.root, "README.md"), "Saved behavior survives application restart.\n");
    writeFileSync(join(f.root, ".gitattributes"), "* -text\n");
    await git(f.root, ["init", "-b", "main"]); await git(f.root, ["add", "."]);
    await git(f.root, ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-m", "Code baseline"]);
    f.store.connectWorkspace(f.project.id, f.project.revision, f.root);
    producer = new ImplementationService(f.store, { async perform(request) {
      if (++originalCalls === 2) throw new Error("Fixture interruption after first saved assessment");
      const data = JSON.parse(request.prompt.slice(request.prompt.indexOf('\n{"requirement"') + 1));
      return JSON.stringify({ status: "missing", explanation: "Not established", evidenceIDs: [data.evidence[0].id], scenarios: [{ index: 0, status: "missing", explanation: "Not established" }] });
    } });
    producer.configure(f.project.id, f.project.revision, config);
    producer.start(f.project.id, f.project.revision, "assess"); await wait(producer, f.project.id);
    const before = f.store.execution(f.project.id);
    assert.equal(Object.keys(before.workspaceAssessments!).length, 1);
    assert.equal(f.store.syncWorkspace(f.project.id)?.status, "saved");
    const bundle = readPortableWorkspace(f.root);
    assert.ok(!Object.values(bundle.files).join("").includes("local-private-account"));
    await git(f.root, ["add", ".reqwizit"]);
    await git(f.root, ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-m", "Share partial assessment"]);
    const clone = join(f.directory, "clone"); await git(f.directory, ["clone", f.root, clone]);
    clonedStore = new ProjectStore(join(f.directory, "clone.sqlite"));
    const opened = clonedStore.openWorkspace(clone, { ...selection, connectionID: "another-local-account" });
    assert.equal(clonedStore.queuePaused(opened.id), true);
    assert.deepEqual(clonedStore.execution(opened.id).workspaceAssessments, before.workspaceAssessments);
    assert.equal(clonedStore.history(opened.id).length, 1, "No intermediate activity/revision archive imported");
    assert.equal(clonedStore.jobs(opened.id).length, 0, "Ordinary completed analysis jobs do not travel");
    clonedStore.openWorkspace(clone, selection); // idempotent open makes no calls
    consumer = new ImplementationService(clonedStore, { async perform(request) {
      cloneCalls++;
      const data = JSON.parse(request.prompt.slice(request.prompt.indexOf('\n{"requirement"') + 1));
      return JSON.stringify({ status: "missing", explanation: "Still not established", evidenceIDs: [data.evidence[0].id], scenarios: [{ index: 0, status: "missing", explanation: "Not established" }] });
    } });
    consumer.start(opened.id, opened.revision, "assess"); await wait(consumer, opened.id);
    assert.equal(clonedStore.execution(opened.id).assessmentRuns!.at(-1)!.status, "completed", clonedStore.execution(opened.id).assessmentStatus);
    assert.equal(cloneCalls, 2, `Only the two unfinished requirements invoke the model: ${JSON.stringify(clonedStore.execution(opened.id).assessmentRuns!.at(-1)!.impacts)}`);
    const first = Object.keys(before.workspaceAssessments!)[0]!;
    assert.deepEqual(clonedStore.execution(opened.id).workspaceAssessments![first], before.workspaceAssessments![first], "Exact original findings and reuse provenance preserved");
    // Genuinely changed code must still invalidate imported results.
    writeFileSync(join(clone, "README.md"), "Relevant implementation changed.\n");
    consumer.start(opened.id, opened.revision, "assess"); await wait(consumer, opened.id);
    assert.equal(cloneCalls, 5);
  } finally { await producer?.close(); await consumer?.close(); clonedStore?.close(); f.cleanup(); }
});

test("legacy folder migration validates edits, preserves unrelated files, and reopens without a revision or model call", () => {
  const f = fixture();
  try {
    const files = renderWorkspace(f.project);
    for (const name of ["state.json", "execution.json", "continuation.json"]) delete files[name];
    const manifest = JSON.parse(files["manifest.json"]!); manifest.formatVersion = 2;
    manifest.hashes = Object.fromEntries(Object.entries(files).filter(([name]) => name !== "manifest.json").map(([name, text]) => [name, hash(text)]));
    files["manifest.json"] = JSON.stringify(manifest);
    const old = join(f.root, ".requirement-wizard"); publishWorkspace(old, files); writeFileSync(join(old, "notes.txt"), "Keep original notes");
    writeFileSync(join(old, "requirements.md"), "External change");
    assert.throws(() => f.store.connectWorkspace(f.project.id, f.project.revision, f.root), /changed outside/);
    assert.equal(existsSync(old), true);
    writeFileSync(join(old, "requirements.md"), files["requirements.md"]!);
    assert.equal(f.store.connectWorkspace(f.project.id, f.project.revision, f.root).status, "saved");
    assert.equal(existsSync(old), false); assert.equal(readFileSync(join(f.root, ".reqwizit/notes.txt"), "utf8"), "Keep original notes");
    assert.equal(f.store.get(f.project.id).revision, f.project.revision);
    const reopened = new ProjectStore(f.database);
    try { assert.equal(reopened.workspace(f.project.id)?.status, "saved"); } finally { reopened.close(); }
  } finally { f.cleanup(); }
});

test("terminal open restores a project into an explicit fresh data directory without inference", () => {
  const f = fixture();
  try {
    f.store.connectWorkspace(f.project.id, f.project.revision, f.root);
    const result = spawnSync(process.execPath, ["--import", "tsx", "src/terminal/cli.ts", "open", "--path", f.root,
      "--data-dir", join(f.directory, "terminal-data"), "--provider", "openai", "--model", "fixture", "--json"], { encoding: "utf8", timeout: 20000 });
    assert.equal(result.status, 0, result.stderr);
    const opened = JSON.parse(result.stdout) as Project;
    assert.equal(opened.id, f.project.id); assert.deepEqual(opened.sources, f.project.sources);
    assert.match(result.stderr, /No model calls were made/);
    const terminal = new ProjectStore(join(f.directory, "terminal-data/projects.sqlite"));
    try { assert.equal(terminal.queuePaused(opened.id), true); assert.equal(terminal.history(opened.id).length, 1); } finally { terminal.close(); }
  } finally { f.cleanup(); }
});

test("interrupted folder rename recovers and dual-folder ownership conflicts never overwrite either side", () => {
  const f = fixture();
  try {
    f.store.connectWorkspace(f.project.id, f.project.revision, f.root);
    renameSync(join(f.root, ".reqwizit"), join(f.root, ".requirement-wizard"));
    const reopened = new ProjectStore(f.database);
    try { assert.equal(reopened.workspace(f.project.id)?.status, "saved"); assert.equal(existsSync(join(f.root, ".reqwizit")), true); } finally { reopened.close(); }
    mkdirSync(join(f.root, ".requirement-wizard")); writeFileSync(join(f.root, ".requirement-wizard/sentinel"), "Keep me");
    assert.equal(f.store.syncWorkspace(f.project.id)?.status, "conflict");
    assert.equal(readFileSync(join(f.root, ".requirement-wizard/sentinel"), "utf8"), "Keep me");
  } finally { f.cleanup(); }
});

test("pull adoption preserves local history, detects divergent execution-only work, and rejects future/malformed input atomically", () => {
  const f = fixture(), target = join(f.directory, "target"); mkdirSync(target);
  const other = new ProjectStore(join(f.directory, "other.sqlite"));
  try {
    const workflow = f.store.workflow(f.project.id); workflow.enabled = true; workflow.paused = false;
    workflow.grant = { id: "private-workflow-authority", used: 2, remainingMs: 1000, submissionIDs: [] };
    f.store.saveWorkflow(f.project.id, workflow);
    f.store.connectWorkspace(f.project.id, f.project.revision, f.root);
    cpSync(join(f.root, ".reqwizit"), join(target, ".reqwizit"), { recursive: true });
    other.openWorkspace(target, selection);
    assert.equal(other.workflow(f.project.id).enabled, false, "Local coordination authority never travels with a checkpoint");
    assert.ok(!Object.values(readPortableWorkspace(target).files).join("").includes("private-workflow-authority"));
    const local = other.workflow(f.project.id); local.enabled = true; local.paused = false;
    local.grant = { id: "local-consent", used: 1, remainingMs: 2000, submissionIDs: [] }; other.saveWorkflow(f.project.id, local);
    const changed = f.store.note(f.project.id, f.project.revision, "Preserve this new human constraint"); f.store.syncWorkspace(changed.id);
    cpSync(join(f.root, ".reqwizit"), join(target, ".reqwizit"), { recursive: true });
    assert.equal(other.syncWorkspace(changed.id)?.status, "conflict", "Polling detects pull; it does not overwrite it");
    assert.equal(other.openWorkspace(target, selection).revision, changed.revision);
    assert.equal(other.workflow(changed.id).enabled, true);
    assert.equal(other.workflow(changed.id).paused, true, "Adoption requires new explicit model-call consent");
    assert.equal(other.workflow(changed.id).grant!.id, "local-consent");
    assert.match(other.workflow(changed.id).message, /checkpoint adopted/);
    assert.equal(other.history(changed.id).length, 2);
    const inspect = new Database(join(f.directory, "other.sqlite"), { readonly: true });
    try {
      assert.equal((inspect.prepare("SELECT count(*) n FROM portable_import_backups").get() as { n: number }).n, 1);
      const backup = inspect.prepare("SELECT project_payload FROM portable_import_backups").get() as { project_payload: string };
      assert.equal(JSON.parse(backup.project_payload).revision, f.project.revision);
      other.openWorkspace(target, selection);
      assert.equal((inspect.prepare("SELECT count(*) n FROM portable_import_backups").get() as { n: number }).n, 1, "Idempotent reopen does not create another backup");
    } finally { inspect.close(); }
    const state = other.execution(changed.id); state.config = config; other.saveExecution(changed.id, state); other.syncWorkspace(changed.id);
    const next = f.store.note(changed.id, changed.revision, "Another shared constraint"); f.store.syncWorkspace(next.id);
    cpSync(join(f.root, ".reqwizit"), join(target, ".reqwizit"), { recursive: true });
    assert.throws(() => other.openWorkspace(target, selection), /diverged/);
    assert.equal(other.get(changed.id).revision, changed.revision); assert.deepEqual(other.execution(changed.id).config, config);
    const fresh = new ProjectStore(":memory:");
    try {
      rewrite(target, "execution.json", (value) => { value.formatVersion = 99; });
      assert.throws(() => fresh.openWorkspace(target, selection)); assert.deepEqual(fresh.list(), []);
      cpSync(join(f.root, ".reqwizit"), join(target, ".reqwizit"), { recursive: true });
      rewrite(target, "state.json", (value) => { value.project.refinements = "malformed"; });
      assert.throws(() => fresh.openWorkspace(target, selection)); assert.deepEqual(fresh.list(), []);
    } finally { fresh.close(); }
  } finally { other.close(); f.cleanup(); }
});

test("a late import collision rolls back project, revisions, execution and backup together", () => {
  const f = fixture(), target = join(f.directory, "rollback-clone"), database = join(f.directory, "rollback.sqlite"); mkdirSync(target);
  const consumer = new ProjectStore(database);
  try {
    f.store.connectWorkspace(f.project.id, f.project.revision, f.root);
    cpSync(join(f.root, ".reqwizit"), join(target, ".reqwizit"), { recursive: true }); consumer.openWorkspace(target, selection);
    const unrelated = consumer.create("Unrelated project", "Do not overwrite me", selection);
    const collision = consumer.beginJob(unrelated.id, unrelated.revision).job;
    const next = f.store.note(f.project.id, f.project.revision, "New shared decision"); f.store.syncWorkspace(next.id);
    cpSync(join(f.root, ".reqwizit"), join(target, ".reqwizit"), { recursive: true });
    rewrite(target, "continuation.json", (value) => { value.jobs.push({ id: collision.id, projectID: next.id, expectedRevision: next.revision, status: "completed",
      model: { providerID: "openai", modelID: "fixture" }, leaseUntil: null }); });
    assert.throws(() => consumer.openWorkspace(target, selection), /another local project/);
    assert.equal(consumer.get(next.id).revision, f.project.revision);
    assert.equal(consumer.history(next.id).length, 1);
    assert.equal(consumer.getJob(collision.id).projectID, unrelated.id);
    const inspect = new Database(database, { readonly: true });
    try { assert.equal((inspect.prepare("SELECT count(*) n FROM portable_import_backups").get() as { n: number }).n, 0); } finally { inspect.close(); }
  } finally { consumer.close(); f.cleanup(); }
});

test("rename alone preserves legacy capture and scoped assessment identities", async () => {
  const f = fixture();
  try {
    writeFileSync(join(f.root, "README.md"), "Saved work\n"); mkdirSync(join(f.root, ".requirement-wizard"));
    const before = await captureWorkspace(f.root, undefined, AbortSignal.timeout(10000));
    renameSync(join(f.root, ".requirement-wizard"), join(f.root, ".reqwizit"));
    const after = await captureWorkspace(f.root, undefined, AbortSignal.timeout(10000));
    assert.equal(assessmentCaptureFingerprint(before), assessmentCaptureFingerprint(after));
    const id = f.project.requirements[0]!.id;
    assert.deepEqual(assessmentFootprint(f.project, id, config, before), assessmentFootprint(f.project, id, config, after));
  } finally { f.cleanup(); }
});

test("portable continuation retains exact original revision evidence but excludes unrelated activity", () => {
  const f = fixture();
  try {
    const original = f.project;
    const current = f.store.note(original.id, original.revision, "A later constraint");
    const job = { id: "checkpoint", projectID: current.id, expectedRevision: original.revision, status: "failed" as const, model: selection, leaseUntil: null,
      context: { revision: original.revision, focusEpicID: null, characters: 1, budget: 100, includedIDs: [], omittedIDs: [], refinementOnly: true } };
    const continuation = continuationState(current, [...f.store.jobs(current.id), job], [], (revision) => f.store.get(current.id, revision));
    assert.deepEqual(continuation.jobs.map((j) => j.id), [job.id]);
    const files = renderWorkspace(current, emptyExecution(), continuation);
    const imported = decodePortable(files, selection);
    assert.deepEqual(imported.snapshots().next().value, { ...original, model: { providerID: "openai", modelID: "fixture" } });
    const execution = emptyExecution(); execution.planning = { format: 1, id: "plan", revision: current.revision, bindingID: "machine-binding", createdAt: "now", status: "generating", configFingerprint: "config", model: selection, sessions: ["secret-session"] };
    assert.equal(portableExecution(execution).planning?.status, "interrupted");
    assert.equal(portableExecution(execution).planning?.sessions, undefined);
  } finally { f.cleanup(); }
});

test("portable selection uses existing scoped/legacy refinement freshness, retaining current, unknown, linked and unfinished evidence", () => {
  const f = fixture();
  try {
    const before = f.project, current = f.store.note(before.id, before.revision, "Changed applicable human constraint"), target = current.requirements[0]!;
    const make = (id: string, key: string, status: Job["status"] = "completed"): Job => ({ id, projectID: current.id, expectedRevision: before.revision,
      status, model: selection, leaseUntil: null, result: status === "completed" ? { summary: "Dated unchanged check", goals: [], actors: [], assumptions: [], questions: [], requirements: [], retireQuestions: [] } : undefined,
      context: { revision: before.revision, focusEpicID: target.epicID, characters: 100, budget: 1000, includedIDs: [target.id], omittedIDs: [], refinementOnly: true,
        refinementTarget: { requirementID: target.id, fingerprint: reviewFingerprint(target), contextKey: key } } });
    const jobs = [make("stale-v2", refinementContextKey(before, before.requirements[0]!)), make("stale-legacy", legacyRefinementContextKey(before, before.requirements[0]!)),
      make("current-v2", refinementContextKey(current, target)), make("current-legacy", legacyRefinementContextKey(current, target)),
      make("unknown", "future-unrecognized-key"), make("unfinished", refinementContextKey(before, before.requirements[0]!), "interrupted")];
    const originals = structuredClone(jobs), reader = new Database(f.database, { readonly: true });
    try {
      const evidence = readRefinementEvidence(reader, current.id, before.revision);
      assert.deepEqual(Object.keys(evidence).sort(), ["epics", "questions", "requirements", "sources"]);
      assert.equal(legacyRefinementContextKey(evidence, evidence.requirements[0]!), legacyRefinementContextKey(before, before.requirements[0]!));
      assert.equal(refinementContextKey(evidence, evidence.requirements[0]!), refinementContextKey(before, before.requirements[0]!));
      const work = continuationState(current, jobs, [], revision => f.store.get(current.id, revision), undefined, revision => readRefinementEvidence(reader, current.id, revision));
      assert.deepEqual(work.jobs.map(j => j.id), ["current-v2", "current-legacy", "unknown", "unfinished"]);
      const decoded = decodePortable(renderWorkspace(current, emptyExecution(), work), selection);
      const retained = decoded.continuation.jobs.find(j => j.id === "current-v2")!;
      assert.equal(refinementCheckCurrent(current, target, retained, () => { throw new Error("Current v2 receipt needs no historical inference/replay"); }), true);
      const waiting = f.store.enqueue(current.id, { id: "94c2c552-ed6a-41ab-8254-b581a63f4178", auto: false, research: false, input: { type: "note", epicID: "project", text: "Keep this linked pending task" } });
      waiting.status = "needs-attention"; waiting.jobID = "stale-v2";
      assert.ok(continuationState(current, jobs, [waiting], revision => f.store.get(current.id, revision)).jobs.some(j => j.id === "stale-v2"));
      assert.throws(() => continuationState(current, [jobs[1]!], [], () => { throw new Error("Project or revision not found."); }), /not found/, "Missing legacy proof is retained, not silently treated as stale and omitted");
      assert.deepEqual(jobs, originals, "Selection never edits the SQLite/archive originals");
    } finally { reader.close(); }
  } finally { f.cleanup(); }
});

test("required stale retrieval ancestors survive selection without recursive export builds, including cycles", () => {
  const f = fixture();
  try {
    const before = f.project, current = f.store.note(before.id, before.revision, "New applicable constraint"), target = before.requirements[0]!;
    const base: Job = { id: "parent", projectID: current.id, expectedRevision: before.revision, status: "completed", model: selection, leaseUntil: null,
      context: { revision: before.revision, focusEpicID: target.epicID, characters: 1, budget: 1000, includedIDs: [], omittedIDs: [], refinementOnly: true,
        refinementTarget: { requirementID: target.id, fingerprint: reviewFingerprint(target), contextKey: refinementContextKey(before, target) } } };
    const jobs: Job[] = [{ ...base, id: "ancestor-a", retrievalWork: { format: 1, research: false, stages: [], attempts: 0, originJobID: "ancestor-b" } },
      { ...base, id: "ancestor-b", retrievalWork: { format: 1, research: false, stages: [], attempts: 0, originJobID: "ancestor-a" } },
      { ...base, id: "child", expectedRevision: current.revision, status: "interrupted", retrievalWork: { format: 1, research: false, stages: [], attempts: 0, originJobID: "ancestor-b" } }];
    let fullReads = 0;
    const work = continuationState(current, jobs, [], revision => { fullReads++; return f.store.get(current.id, revision); });
    assert.deepEqual(work.jobs.map(j => j.id), ["ancestor-a", "ancestor-b", "child"]);
    assert.equal(fullReads, 1, "One final historical delta, not an export per ancestor");
    assert.equal(work.jobs[0]!.context!.refinementTarget!.contextKey, base.context!.refinementTarget!.contextKey);
    assert.equal(work.jobs[0]!.retrievalWork!.originJobID, "ancestor-b");
  } finally { f.cleanup(); }
});

test("a legacy completed check remains portable when only the broader old identity changed, not its scoped human evidence", () => {
  const f = fixture();
  try {
    const before = f.project, target = before.requirements[0]!, current = structuredClone(before); current.revision++;
    current.sources.push({ id: "unrelated-explicit-change", kind: "note", epicID: "project", requirementID: before.requirements[1]!.id,
      changeRequest: true, text: "Change only the other requirement; no instruction about this target" });
    const legacy = legacyRefinementContextKey(before, target);
    assert.notEqual(legacyRefinementContextKey(current, target), legacy);
    assert.equal(refinementContextKey(current, target), refinementContextKey(before, target));
    const job: Job = { id: "legacy-current-after-narrowing", projectID: current.id, expectedRevision: before.revision, status: "completed", model: selection, leaseUntil: null,
      context: { revision: before.revision, focusEpicID: target.epicID, characters: 1, budget: 1000, includedIDs: [], omittedIDs: [], refinementOnly: true,
        refinementTarget: { requirementID: target.id, fingerprint: reviewFingerprint(target), contextKey: legacy } } };
    const reader = new Database(f.database, { readonly: true });
    try {
      const continuation = continuationState(current, [job], [], revision => f.store.get(current.id, revision), undefined, revision => readRefinementEvidence(reader, current.id, revision));
      assert.equal(continuation.jobs.length, 1); assert.equal(continuation.jobs[0]!.context!.refinementTarget!.contextKey, legacy);
      const imported = decodePortable(renderWorkspace(current, emptyExecution(), continuation), selection);
      assert.ok(refinementCheckCurrent(current, target, imported.continuation.jobs[0]!, () => before));
    } finally { reader.close(); }
  } finally { f.cleanup(); }
});

test("obsolete checks are excluded, retained outcomes are compact receipts, and historical evidence is not silently repaired", () => {
  const f = fixture();
  try {
    const original = structuredClone(f.project); original.sources.push(structuredClone(original.sources[0]!));
    const current = f.store.note(f.project.id, f.project.revision, "New current intent");
    const target = current.requirements[0]!;
    const base = { id: "receipt", projectID: current.id, expectedRevision: f.project.revision, status: "completed" as const, model: selection, leaseUntil: null,
      context: { revision: f.project.revision, focusEpicID: null, characters: 100, budget: 1000, includedIDs: [target.id], omittedIDs: ["navigation-only"], refinementOnly: true,
        refinementTarget: { requirementID: target.id, fingerprint: reviewFingerprint(target), contextKey: "legacy-key" } } };
    const obsolete = { ...base, id: "obsolete", context: { ...base.context, refinementTarget: { ...base.context.refinementTarget, fingerprint: "old target" } } };
    const work = continuationState(current, [obsolete, base], [], () => original);
    assert.deepEqual(work.jobs.map((j) => j.id), ["receipt"]);
    assert.equal(work.jobs[0]!.portableReceipt, 1); assert.deepEqual(work.jobs[0]!.context!.includedIDs, []);
    assert.ok(Object.keys(work.objects).length > 0);
    const restored = decodePortable(renderWorkspace(current, emptyExecution(), work), selection).snapshots().next().value!;
    assert.deepEqual(restored.sources, original.sources, "Even historical duplicates are retained exactly, not manufactured into different provenance");
    const broken = structuredClone(work); delete broken.objects[Object.keys(broken.objects)[0]!];
    assert.throws(() => [...decodePortable(renderWorkspace(current, emptyExecution(), broken), selection).snapshots()], /missing a shared object/);
  } finally { f.cleanup(); }
});

test("shared revision objects bound exports when scattered edits defeat simple array deltas", () => {
  const f = fixture();
  try {
    const large: Project = { ...f.project, revision: 100, requirements: [...f.project.requirements, ...Array.from({ length: 300 }, (_, index) => ({ ...f.project.requirements[0]!,
      id: `scale-${index}`, statement: `Capability ${index}: ${"Detailed approved behavior. ".repeat(60)}`.trim(), sourceIDs: [f.project.sources[0]!.id] }))] };
    const originals = new Map(Array.from({ length: 20 }, (_, index) => {
      const value = structuredClone(large); value.revision = index + 1;
      value.requirements[3 + index]!.reviewNote = `Earlier reviewed evidence ${index}`;
      value.requirements[302 - index]!.reviewNote = `Earlier constraint ${index}`;
      return [value.revision, value] as const;
    }));
    const jobs = [...originals.keys()].map((revision) => ({ id: `saved-${revision}`, projectID: large.id, expectedRevision: revision, status: "failed" as const, model: selection, leaseUntil: null,
      context: { revision, focusEpicID: null, characters: 1, budget: 100, includedIDs: [], omittedIDs: [], refinementOnly: true } }));
    const profile = { selectionMs: 0, snapshotReadMs: 0, deltaMs: 0, serializedRecords: 0, digestComputations: 0, digestHits: 0 };
    const work = continuationState(large, jobs, [], (revision) => originals.get(revision)!, undefined, undefined, profile);
    assert.ok(profile.digestHits > profile.digestComputations, "Repeated exact historical objects reuse their digest rather than hashing per snapshot");
    assert.ok(profile.serializedRecords > 0);
    for (const phase of ["selectionMs", "snapshotReadMs", "deltaMs"] as const) assert.ok(profile[phase] >= 0);
    const originalBytes = [...originals.values()].reduce((n, p) => n + Buffer.byteLength(JSON.stringify(p)), 0);
    assert.ok(Buffer.byteLength(JSON.stringify(work)) < originalBytes / 5, "Repeated records are shared, not copied into each wide middle-array delta");
    const decoded = decodePortable(renderWorkspace(large, emptyExecution(), work), selection);
    for (const snapshot of decoded.snapshots()) assert.deepEqual(snapshot, { ...originals.get(snapshot.revision)!, model: { providerID: "openai", modelID: "fixture" } });
  } finally { f.cleanup(); }
});

test("cached continuation comparisons preserve legacy delta bytes and exact older snapshots", () => {
  const f = fixture();
  try {
    const current = structuredClone(f.project); current.revision = 100;
    current.goals = ["Keep prefix", "Current middle", "Keep suffix"];
    const originals = Array.from({ length: 12 }, (_, index) => {
      const value = structuredClone(current); value.revision = index + 1;
      value.goals = index % 3 === 0 ? ["Keep prefix", `Old middle ${index}`, "Keep suffix"]
        : index % 3 === 1 ? [] : ["Extra", ...current.goals, "Tail"];
      value.requirements[0]!.statement = `Original statement ${index}`;
      value.requirements.at(-1)!.reviewNote = `Original note ${index}`;
      value.sources = index % 2 ? value.sources.slice(0, -1) : [...value.sources, { ...value.sources[0]!, id: `old-${index}`, text: `Original evidence ${index}` }];
      return value;
    });
    const jobs = originals.map((p) => ({ id: `checkpoint-${p.revision}`, projectID: p.id, expectedRevision: p.revision, status: "failed" as const, model: selection, leaseUntil: null,
      context: { revision: p.revision, focusEpicID: null, characters: 1, budget: 100, includedIDs: [], omittedIDs: [], refinementOnly: true } }));
    const work = continuationState(current, jobs, [], (revision) => originals[revision - 1]!);
    // Independent pre-optimization encoder: compatibility is byte-for-byte, not
    // merely equivalent decoded evidence or a new format requiring reassessment.
    const clean = (p: Project): Record<string, unknown> => ({ ...p, model: { providerID: p.model.providerID, modelID: p.model.modelID } });
    const base = clean(current), objects: Record<string, unknown> = {}, snapshots: Record<string, unknown> = {};
    const intern = (value: unknown) => {
      const key = createHash("sha256").update(JSON.stringify(value)).digest("hex"); objects[key] ??= value; return key;
    };
    for (const original of originals) {
      const previous = clean(original), delta: Record<string, unknown> = { model: { value: intern(previous.model) } };
      for (const key of new Set([...Object.keys(base), ...Object.keys(previous)])) {
        const before = previous[key], after = base[key];
        if (JSON.stringify(before) === JSON.stringify(after)) continue;
        if (Array.isArray(before) && Array.isArray(after)) {
          let prefix = 0, suffix = 0;
          while (prefix < Math.min(before.length, after.length) && JSON.stringify(before[prefix]) === JSON.stringify(after[prefix])) prefix++;
          while (suffix < Math.min(before.length, after.length) - prefix && JSON.stringify(before[before.length - suffix - 1]) === JSON.stringify(after[after.length - suffix - 1])) suffix++;
          delta[key] = { prefix, suffix, items: before.slice(prefix, before.length - suffix).map(intern) };
        } else delta[key] = { value: intern(before ?? null) };
      }
      snapshots[String(original.revision)] = delta;
    }
    assert.equal(JSON.stringify(work.snapshots), JSON.stringify(snapshots));
    assert.equal(JSON.stringify(work.objects), JSON.stringify(objects));
    const decoded = decodePortable(renderWorkspace(current, emptyExecution(), work), selection);
    for (const snapshot of decoded.snapshots()) assert.deepEqual(snapshot, clean(originals[snapshot.revision - 1]!));
    assert.deepEqual(work, continuationState(current, jobs, [], (revision) => originals[revision - 1]!), "Repeated publication is deterministic");
  } finally { f.cleanup(); }
});

test("many assessment publications fit a capped heap without retaining all full historical projects", () => {
  const result = spawnSync(process.execPath, ["--max-old-space-size=128", "--import", "tsx", "scripts/check-portable-memory.ts"],
    { cwd: resolve("."), encoding: "utf8", timeout: 90000, maxBuffer: 256000, windowsHide: true });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, `Capped-heap publication failed: ${result.stderr.slice(-2000)}`);
  assert.match(result.stdout, /96 independent 2-MiB publication snapshots/);
});

test("publication releases discarded history before reading deltas without changing portable bytes or source records", () => {
  const f = fixture();
  try {
    const original = f.store.jobs(f.project.id)[0]!;
    const jobs: Job[] = Array.from({ length: 2000 }, (_, i) => ({ ...structuredClone(original), id: `discarded-${i}`,
      result: { ...original.result!, summary: `Discarded ordinary job ${i}: ${"x".repeat(8000)}` } }));
    jobs.push({ ...structuredClone(original), id: "retained-paid-origin", status: "interrupted",
      retrievalWork: { format: 1, research: false, stages: [], attempts: 1 } });
    const current = f.store.get(f.project.id), read = (revision: number) => f.store.get(current.id, revision);
    const expected = continuationState(current, jobs, [], read);
    const before = JSON.stringify(jobs), disposable = structuredClone(jobs);
    let released = 0, snapshots = 0;
    const transferred = continuationState(current, disposable, [], revision => {
      snapshots++; assert.equal(released, 1); assert.equal(disposable.length, 0);
      return read(revision);
    }, undefined, undefined, undefined, { transferJobs: true, releaseHistory() { released++; assert.equal(disposable.length, 0); } });
    assert.ok(snapshots > 0); assert.equal(released, 1);
    assert.equal(JSON.stringify(transferred), JSON.stringify(expected));
    assert.equal(JSON.stringify(jobs), before);
    assert.deepEqual(f.store.jobs(current.id)[0], original);
    continuationState(current, jobs, [], read, undefined, undefined, undefined,
      { releaseHistory() { assert.fail("Borrowed history cannot be released"); } });
    assert.equal(JSON.stringify(jobs), before);
  } finally { f.cleanup(); }
});

test("publication stages exact paid jobs before snapshot reads and streams each historical object once", () => {
  const f = fixture();
  const sink = createContinuationStage(f.directory, 2048);
  let staged: ReturnType<typeof sink.finish> | undefined;
  try {
    const current = structuredClone(f.store.get(f.project.id)); current.revision = 100;
    const original = f.store.jobs(current.id)[0]!;
    const jobs: Job[] = [1, 2, 3, 4].map(revision => ({ ...structuredClone(original), id: `paid-${revision}`,
      expectedRevision: revision, status: "interrupted", context: { revision, focusEpicID: null,
        characters: 0, budget: 96000, includedIDs: [], omittedIDs: [], refinementOnly: true } }));
    const read = (revision: number) => ({ ...structuredClone(current), revision,
      summary: `Historical summary ${revision}`, sources: current.sources.map(source => ({ ...source, text: `Exact historical text ${revision}` })) });
    const expected = continuationState(current, jobs, [], read), sourceBytes = JSON.stringify(jobs);
    let consumed = false, shape = portableStateShape(current, emptyExecution());
    const streamedKeys = new Set<string>();
    const work = continuationState(current, structuredClone(jobs), [], revision => {
      assert.ok(consumed, "Paid ledgers must be on disk before any large snapshot is decoded");
      return read(revision);
    }, undefined, undefined, undefined, { transferJobs: true,
      consumeJobs(selected) {
        shape = portableStateShape(current, emptyExecution(), { formatVersion: 1, jobs: selected, submissions: [], snapshots: {}, objects: {} });
        sink.append("jobs", selected, true); consumed = true; return true;
      },
      consumeObjects(objects, metadata) {
        for (const key of Object.keys(objects)) { assert.ok(!streamedKeys.has(key)); streamedKeys.add(key); }
        if (metadata.formatVersion > shape.formatVersion) shape = metadata;
        sink.append("objects", objects, true);
        assert.deepEqual(Object.keys(objects), [], "No historical body remains pinned after its durable part");
      },
    });
    assert.equal(work.jobs.length, 0); assert.deepEqual(work.objects, {});
    const prepared = portableFiles(current, emptyExecution(), work, true, shape, true);
    sink.append("submissions", work.submissions, true); sink.append("snapshots", work.snapshots, true); sink.append("objects", work.objects, true);
    staged = sink.finish();
    const files = { "continuation.json": readFileSync(staged.path, "utf8"),
      ...Object.fromEntries(Object.entries(staged.parts!).map(([name, part]) => [name, readFileSync(part.path, "utf8")])) };
    assert.deepEqual(decodeContinuationParts(files, JSON.parse(files["continuation.json"])), expected);
    assert.deepEqual(new Set(streamedKeys), new Set(Object.keys(expected.objects)));
    assert.equal(JSON.stringify(jobs), sourceBytes, "Borrowed original receipts were never consumed");
    const ordinary = renderWorkspace(current, emptyExecution(), expected, staged);
    const streamed = renderWorkspace(current, emptyExecution(), undefined, staged, prepared, true);
    assert.equal(streamed["state.json"], ordinary["state.json"]);
    assert.equal(streamed["manifest.json"], ordinary["manifest.json"]);
  } finally { if (staged) discardContinuation(staged); else sink.discard(); f.cleanup(); }
});

test("format-only projections preserve all historical marker predicates without retaining bodies", () => {
  const f = fixture();
  try {
    const project = { ...f.project, definitionChangeReviews: undefined, questions: [], refinements: [], organizationReviews: [] };
    const cases: unknown[] = [
      { combinedReview: {}, text: "private-body".repeat(10000) }, [{ mixedReview: false }],
      { organizationBasis: null }, { updateTargets: [] }, { guard: null }, { groupKey: "group" },
      { format: 3, baseline: { revision: 2 } }, [{ format: 2, baseline: null }],
      { nested: [{ split: {} }, { splitRequirementIDs: [] }] }, { policy: "exact-decomposition-batches-v1" },
      { nested: [{ text: "unmarked", policy: "other", format: 1 }] }, null, 1, false,
    ];
    for (const value of cases) {
      const metadata = portableCompatibilityValue(value);
      const continuation = { formatVersion: 1 as const, jobs: [], submissions: [], objects: { value },
        snapshots: { "1": { assessments: { value: "value" }, definitionChangeReviews: { value: "value" } } } };
      assert.deepEqual(portableStateShape(project, emptyExecution(), { ...continuation, objects: { value: metadata } }),
        portableStateShape(project, emptyExecution(), continuation));
      assert.ok(!JSON.stringify(metadata).includes("private-body"));
    }
  } finally { f.cleanup(); }
});

test("failed phased continuation staging discards its private files and cannot finish a misleading index", () => {
  const f = fixture(), sink = createContinuationStage(f.directory, 256);
  try {
    sink.append("jobs", [{ exact: "paid original" }] as never);
    sink.append("objects", { exact: { text: "Original body" } });
    assert.throws(() => sink.append("objects", { exact: { text: "A duplicate cannot replace evidence" } }), /already staged/);
    assert.throws(() => sink.finish(), /incomplete/);
    assert.ok(!existsSync(join(f.directory, "manifest.json")));
    assert.deepEqual(f.store.get(f.project.id), f.project, "Staging failure never modifies authoritative project state");
  } finally { sink.discard(); f.cleanup(); }
});

test("staged execution avoids rendering its large JSON string while publishing identical bytes and hashes", () => {
  const f = fixture();
  const execution = emptyExecution();
  const staged = stageJSON(f.directory, { formatVersion: 1, execution: portableExecution(execution) });
  try {
    const normal = renderWorkspace(f.project, execution);
    const prepared = portableFiles(f.project, execution, undefined, false, undefined, false, true);
    const files = renderWorkspace(f.project, execution, undefined, undefined, prepared, false, { "execution.json": staged });
    assert.equal(files["execution.json"], undefined);
    assert.equal(staged.hash, hash(normal["execution.json"]!));
    assert.equal(readFileSync(staged.path, "utf8"), normal["execution.json"]);
    assert.equal(files["manifest.json"], normal["manifest.json"]);
    const directory = join(f.directory, "staged-execution"); mkdirSync(directory);
    publishWorkspace(directory, files, [], undefined, { "execution.json": staged });
    assert.equal(readFileSync(join(directory, "execution.json"), "utf8"), normal["execution.json"]);
  } finally { discardStaged(staged); f.cleanup(); }
});

test("large continuation staging and workspace rendering fit the production heap cap with synthetic history", () => {
  const result = spawnSync(process.execPath, ["--max-old-space-size=256", "--import", "tsx", "scripts/check-portable-render-memory.ts"],
    { cwd: resolve("."), encoding: "utf8", timeout: 90000, maxBuffer: 256000, windowsHide: true });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, `Full capped-heap render failed: ${result.stderr.slice(-2000)}`);
  assert.match(result.stdout, /Full portable staging\/render memory check passed/);
});

test("phased publication consumes paid ledgers before distinct large historical deltas under the unchanged heap cap", () => {
  const result = spawnSync(process.execPath, ["--max-old-space-size=256", "--import", "tsx", "scripts/check-portable-render-memory.ts", "--phased"],
    { cwd: resolve("."), encoding: "utf8", timeout: 90000, maxBuffer: 256000, windowsHide: true });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, `Phased capped-heap publication failed: ${result.stderr.slice(-2000)}`);
  assert.match(result.stdout, /"phased":true/);
});

test("optional assessment origins are loaded once in revision order and missing required history still fails closed", () => {
  const f = fixture();
  try {
    const current = structuredClone(f.project); current.revision = 100;
    current.assessments = [3, 1, 2, 3].map((atRevision, index) => ({ epicID: `area-${index}`, atRevision, confidence: "medium" as const,
      explanation: "Saved review", answerVersions: {}, checks: Array.from({ length: 9 }, () => ({ dimension: "rules" as const, importance: "important" as const,
        status: "partial" as const, explanation: "Retained", evidenceIDs: [current.sources[0]!.id] })) }));
    const reads: number[] = [];
    const work = continuationState(current, [], [], (revision) => {
      reads.push(revision); if (revision === 2) throw new Error("Project or revision not found.");
      return { ...structuredClone(current), revision };
    });
    assert.deepEqual(reads, [1, 2, 3]); assert.deepEqual(Object.keys(work.snapshots), ["1", "3"]);
    const job = { id: "required-original", projectID: current.id, expectedRevision: 2, status: "failed" as const, model: selection, leaseUntil: null,
      context: { revision: 2, focusEpicID: null, characters: 0, budget: 100, includedIDs: [], omittedIDs: [], refinementOnly: true } };
    assert.throws(() => continuationState(current, [job], [], () => { throw new Error("Project or revision not found."); }), /not found/);
    assert.throws(() => continuationState(current, [], [], () => { throw new Error("Database read failed"); }), /Database read failed/);
  } finally { f.cleanup(); }
});

test("interrupted source scans continue in another folder/account without repeating saved batches", async () => {
  const f = fixture(), target = join(f.directory, "scan-clone"), consumer = new ProjectStore(":memory:"); mkdirSync(target);
  let calls = 0, resumed = 0;
  function proposal(options: DiscoveryOptions): Analysis {
    const files = (options.context.data as { capturedFiles: Project["sources"] }).capturedFiles;
    return { summary: "Static scan", goals: [], actors: [], assumptions: [], questions: [], retireQuestions: [],
      requirements: [{ statement: `Scan observed ${files[0]!.id}`, rationale: "Static evidence", sourceIDs: [files[0]!.id], acceptance: ["Review the observed behavior"] }] };
  }
  try {
    writeFileSync(join(f.root, "README.md"), "# Saved scan fixture\n");
    writeFileSync(join(f.root, "first.ts"), "// feature evidence\n".repeat(1200));
    f.store.connectWorkspace(f.project.id, f.project.revision, f.root);
    const producer = new DiscoveryService(f.store, { async analyze(_p, options) {
      if (++calls === 2) throw new Error("Fixture interrupted scan"); return proposal(options);
    } });
    const failed = await producer.scan(f.project.id, f.project.revision);
    assert.equal(failed.status, "failed", failed.diagnostic);
    assert.equal(failed.scanWork!.batches.filter((b) => b.output).length, 1);
    assert.equal(f.store.syncWorkspace(f.project.id)?.status, "saved");
    cpSync(join(f.root, ".reqwizit"), join(target, ".reqwizit"), { recursive: true });
    const opened = consumer.openWorkspace(target, { ...selection, connectionID: "teammate-account" });
    const service = new DiscoveryService(consumer, { async analyze(_p, options) { resumed++; return proposal(options); } });
    const completed = await service.scan(opened.id, opened.revision, { resumeJobID: failed.id });
    assert.equal(completed.status, "completed", completed.diagnostic);
    assert.equal(resumed, failed.scanWork!.batches.length - 1);
    assert.equal(consumer.get(opened.id).scans.length, 1);
  } finally { consumer.close(); f.cleanup(); }
});

test("partial implementation planning rebinds to a clone and skips completed packages without sharing sessions", async () => {
  const f = fixture(), target = join(f.directory, "plan-clone"); mkdirSync(target);
  const consumer = new ProjectStore(":memory:"); let producerService: ImplementationService | undefined, consumerService: ImplementationService | undefined;
  let calls = 0, resumed = 0;
  const output = (id: string) => JSON.stringify({ summary: "Build approved outcomes", packages: [{ requirementID: id, title: "Build outcome", reason: "Approved behavior", steps: ["Implement outcome"], verification: ["Check acceptance"], prerequisites: [], questions: [] }] });
  try {
    for (const directory of [f.root, target]) {
      const result = await command(directory, "git", ["init", "-b", "main"], AbortSignal.timeout(10000)); assert.equal(result.code, 0, result.output);
    }
    f.store.connectWorkspace(f.project.id, f.project.revision, f.root);
    producerService = new ImplementationService(f.store, { async perform(request) {
      request.onSession(`local-only-${++calls}`);
      if (calls === 2) throw new Error("Fixture planning interruption"); return output(request.requirementID!);
    } });
    producerService.configure(f.project.id, f.project.revision, config);
    producerService.start(f.project.id, f.project.revision, "plan"); await wait(producerService, f.project.id);
    assert.equal(f.store.execution(f.project.id).planning!.output!.packages.length, 1);
    f.store.syncWorkspace(f.project.id);
    assert.ok(!readFileSync(join(f.root, ".reqwizit/execution.json"), "utf8").includes("local-only-"));
    cpSync(join(f.root, ".reqwizit"), join(target, ".reqwizit"), { recursive: true });
    const opened = consumer.openWorkspace(target, selection);
    consumerService = new ImplementationService(consumer, { async perform(request) { resumed++; return output(request.requirementID!); } });
    consumerService.start(opened.id, opened.revision, "plan"); await wait(consumerService, opened.id);
    assert.equal(consumer.execution(opened.id).planning!.status, "proposed");
    assert.equal(consumer.execution(opened.id).planning!.output!.packages.length, 3);
    assert.equal(resumed, 2);
  } finally { await producerService?.close(); await consumerService?.close(); consumer.close(); f.cleanup(); }
});
