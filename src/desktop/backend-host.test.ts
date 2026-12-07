import assert from "node:assert/strict";
import test from "node:test";
import { DesktopBackend } from "./backend-host.js";
import { backendFailure, type BackendFailure } from "./backend-failure.js";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DesktopLifecycleLog } from "./lifecycle-log.js";

const fixture = new URL("./fixtures/backend-worker.mjs", import.meta.url);
test("lifecycle log persists allowlisted reasons/codes across restarts without raw details", () => {
  const directory = mkdtempSync(join(tmpdir(), "reqwizit-lifecycle-"));
  try {
    const log = new DesktopLifecycleLog(directory);
    assert.equal(log.record("started"), true);
    log.record("renderer-gone", { reason: "oom", exitCode: -536870904 });
    log.record("shutdown-requested", { reason: "renderer-gone" });
    log.record("exiting", { exitCode: 0 });
    new DesktopLifecycleLog(directory).record("started");
    log.record("child-process-gone", { reason: "Bearer secret project text", exitCode: "secret" });
    log.record("memory", { role: "renderer", processID: 123, workingSetKiB: 1024, privateKiB: 2048 });
    log.record("memory", { role: "secret", processID: -1, workingSetKiB: Infinity, privateKiB: "secret" });
    const text = readFileSync(join(directory, "lifecycle.jsonl"), "utf8");
    const rows = text.trim().split("\n").map((line) => JSON.parse(line));
    assert.deepEqual(rows.map((row) => row.event), ["started", "renderer-gone", "shutdown-requested", "exiting", "started", "child-process-gone", "memory", "memory"]);
    assert.equal(rows[1].reason, "oom"); assert.equal(rows[1].exitCode, -536870904);
    assert.equal(rows[3].exitCode, 0);
    assert.equal(rows[5].reason, undefined); assert.equal(rows[5].exitCode, undefined);
    assert.equal(rows[6].role, "renderer"); assert.equal(rows[6].workingSetKiB, 1024); assert.equal(rows[6].privateKiB, 2048);
    for (const key of ["role", "processID", "workingSetKiB", "privateKiB"]) assert.equal(rows[7][key], undefined);
    assert.doesNotMatch(text, /Bearer|secret|project text/);
    assert.ok(rows.every((row) => row.format === 1 && row.pid === process.pid && Number.isFinite(Date.parse(row.at))));
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test("repeated lifecycle events retain only two bounded files and write failures are harmless", () => {
  const directory = mkdtempSync(join(tmpdir(), "reqwizit-lifecycle-"));
  try {
    const log = new DesktopLifecycleLog(directory);
    for (let index = 0; index < 1200; index++) assert.equal(log.record("child-process-gone", { reason: "crashed", exitCode: 1 }), true);
    for (const name of ["lifecycle.jsonl", "lifecycle.previous.jsonl"]) {
      assert.ok(statSync(join(directory, name)).size <= DesktopLifecycleLog.maxBytes);
      for (const line of readFileSync(join(directory, name), "utf8").trim().split("\n")) assert.equal(JSON.parse(line).event, "child-process-gone");
    }
    const blocked = join(directory, "not-a-directory"); writeFileSync(blocked, "preserve");
    assert.equal(new DesktopLifecycleLog(blocked).record("started"), false);
    assert.equal(readFileSync(blocked, "utf8"), "preserve");
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
test("startup stages are allowlisted and display failures cannot change backend readiness or shutdown", async () => {
  const stages: string[] = [];
  const backend = new DesktopBackend("normal", "unused", () => assert.fail(), fixture, (phase) => { stages.push(phase); throw new Error("Display failed"); });
  try { assert.equal(await backend.ready, "http://127.0.0.1:12345"); assert.deepEqual(stages, ["opening-data", "checking-data"]); }
  finally { await backend.close(); }
});

test("CPU-bound backend startup leaves owner responsive; close waits for flush and is idempotent", async () => {
  let ticks = 0, failures = 0;
  const timer = setInterval(() => ticks++, 20);
  const backend = new DesktopBackend("normal", "unused", () => failures++, fixture);
  try {
    assert.equal(await backend.ready, "http://127.0.0.1:12345");
    assert.ok(ticks >= 3, `Owner event loop continued during synchronous backend work (${ticks} ticks)`);
    const started = Date.now(), closing = backend.close();
    assert.equal(backend.close(), closing);
    await closing;
    assert.ok(Date.now() - started >= 90, "Shutdown awaits the worker's durable flush");
    assert.equal(failures, 0);
  } finally { clearInterval(timer); await backend.close(); }
});

test("close during startup retains ownership until backend cleanup finishes", async () => {
  let failures = 0;
  const backend = new DesktopBackend("normal", "unused", () => failures++, fixture);
  await backend.close();
  assert.equal(failures, 0);
});

for (const mode of ["startup-failure", "unexpected-exit", "runtime-failure"]) {
  test(`backend ${mode} is reported once and cannot be mistaken for clean shutdown`, async () => {
    let failures = 0;
    let notify: () => void;
    const failed = new Promise<void>((resolve) => { notify = resolve; });
    const backend = new DesktopBackend(mode, "unused", () => { failures++; notify(); }, fixture);
    if (mode === "runtime-failure") await backend.ready;
    else await assert.rejects(backend.ready, /stopped unexpectedly/);
    await failed;
    await assert.rejects(backend.close(), /cleanup did not complete/);
    assert.equal(failures, 1);
  });
}

test("worker diagnostics classify memory/string/stack failures without exporting raw messages, paths or credentials", () => {
  const error = new RangeError("Invalid string length: private project text, Bearer secret-fixture");
  error.stack = "RangeError: private project text\n    at exportState (D:\\private-user\\src\\storage\\portable.js:240:19)\n    at secret-fixture (file:///D:/private-user/store.js:330:7)\n    at https://private.example/api?access_token=secret-fixture:4:2";
  const diagnostic = backendFailure(error);
  assert.equal(diagnostic.category, "string-size-limit"); assert.equal(diagnostic.name, "RangeError");
  assert.deepEqual(diagnostic.locations, ["portable.js:240:19", "store.js:330:7"]);
  assert.doesNotMatch(JSON.stringify(diagnostic), /private|secret|Bearer|https|exportState/);
  assert.equal(backendFailure(new RangeError("Maximum call stack size exceeded")).category, "stack-overflow");
  assert.equal(backendFailure({ code: "ERR_WORKER_OUT_OF_MEMORY", message: "private" }).category, "out-of-memory");
  assert.equal(backendFailure({ name: "private-project", code: "private-token", message: "private" }).name, "Error");
  assert.equal(backendFailure({ code: "private-token" }).code, undefined);
  assert.equal(backendFailure(undefined).category, "worker-error");
});

test("runtime worker error preserves safe diagnostic code once and display failure cannot prevent cleanup", async () => {
  const diagnostics: BackendFailure[] = [];
  let notify: () => void;
  const failed = new Promise<void>((resolve) => { notify = resolve; });
  const backend = new DesktopBackend("runtime-memory-error", "unused", (detail) => { diagnostics.push(detail); notify(); throw new Error("Display failed"); }, fixture);
  await backend.ready; await failed;
  await assert.rejects(backend.close(), /cleanup did not complete/);
  assert.equal(diagnostics.length, 1); assert.equal(diagnostics[0]!.category, "out-of-memory");
  assert.equal(diagnostics[0]!.code, "ERR_WORKER_OUT_OF_MEMORY");
  assert.doesNotMatch(JSON.stringify(diagnostics), /private-fixture|Bearer|heap out of memory/);
});
