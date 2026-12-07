import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import Database from "better-sqlite3";
import { _electron, expect } from "@playwright/test";
import { ProjectStore } from "../storage/store.js";

await mkdir(resolve(".reqwizit-state"), { recursive: true });
const directory = await mkdtemp(resolve(".reqwizit-state/startup-check-")), path = join(directory, "projects.sqlite");
const seed = new ProjectStore(path), p = seed.create("Startup continuity fixture", "Keep original work", { providerID: "openai", modelID: "fixture" }); seed.close();
const lock = new Database(path);
const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined && entry[0] !== "ELECTRON_RUN_AS_NODE"));
const launch = () => _electron.launch({ args: [resolve(process.env.REQWIZIT_DESKTOP_APP_DIRECTORY ?? "dist/desktop-app"), "--data-dir", directory], env, timeout: 30000 });
let desktop: Awaited<ReturnType<typeof launch>> | undefined, locked = false;
try {
  // An isolated SQLite writer deliberately delays backend initialization. No real
  // user store or artificial delay/permission flag is added to production code.
  lock.exec("BEGIN IMMEDIATE"); locked = true;
  desktop = await launch(); let page = await desktop.firstWindow();
  await expect(page.getByRole("heading", { name: "Opening Reqwizit", exact: true })).toBeVisible();
  assert.ok(page.url().startsWith("data:text/html"));
  assert.equal(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isVisible()), true);
  await expect(page.locator("#startup-detail")).toContainText(/Opening|Checking|Updating/);
  assert.equal(await page.evaluate(async () => { try { await window.reqwizitDesktop!.chooseDirectory(); return false; } catch { return true; } }), true, "Splash has no privileged app-origin IPC");
  await page.screenshot({ path: resolve(".reqwizit-state/desktop-startup.png") });
  const exit = desktop.waitForEvent("close");
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close());
  lock.exec("ROLLBACK"); locked = false; await exit; desktop = undefined;
  desktop = await launch(); page = await desktop.firstWindow();
  await expect(page.getByRole("heading", { name: p.name, exact: true })).toBeVisible();
  assert.equal(await page.evaluate(() => typeof (window as unknown as { require?: unknown }).require), "undefined");
  const origin = new URL(page.url()).origin, exitAgain = desktop.waitForEvent("close");
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close()); await exitAgain; desktop = undefined;
  await assert.rejects(fetch(origin));
  const lifecyclePath = join(directory, "desktop", "lifecycle.jsonl");
  const records = async () => (await readFile(lifecyclePath, "utf8")).trim().split("\n").map((line) => JSON.parse(line) as { event: string; reason?: string; exitCode?: number; role?: string; workingSetKiB?: number });
  const normal = await records();
  assert.equal(normal.filter((row) => row.event === "started").length, 2);
  assert.equal(normal.filter((row) => row.event === "shutdown-requested" && row.reason === "window-close").length, 2);
  assert.equal(normal.filter((row) => row.event === "exiting" && row.exitCode === 0).length, 2);
  for (const role of ["owner", "renderer"]) assert.ok(normal.some((row) => row.event === "memory" && row.role === role && row.workingSetKiB! > 0));
  desktop = await launch(); page = await desktop.firstWindow();
  await expect(page.getByRole("heading", { name: p.name, exact: true })).toBeVisible();
  const crashedExit = desktop.waitForEvent("close");
  await desktop.evaluate(({ BrowserWindow }) => {
    // Delay until the evaluate reply is delivered; exercise the actual native
    // render-process-gone handler, without killing any unrelated process.
    setTimeout(() => BrowserWindow.getAllWindows()[0]!.webContents.forcefullyCrashRenderer(), 100);
  });
  await crashedExit; desktop = undefined;
  const crashed = await records();
  assert.ok(crashed.some((row) => row.event === "renderer-gone" && row.reason === "crashed" && Number.isInteger(row.exitCode)));
  assert.equal(crashed.filter((row) => row.event === "shutdown-requested").at(-1)?.reason, "renderer-gone");
  assert.equal(crashed.at(-1)?.event, "exiting");
  const saved = new ProjectStore(path); try { assert.deepEqual(saved.get(p.id), p); assert.equal(saved.jobs(p.id).length, 0); } finally { saved.close(); }
  console.log("Desktop startup passed: visible spinner before a deliberately blocked database opens, splash IPC rejection, close-during-startup owned cleanup, normal relaunch, persistent normal/crashed-renderer shutdown diagnostics and unchanged saved work with no inference.");
} finally { if (locked) lock.exec("ROLLBACK"); lock.close(); await desktop?.close(); await rm(directory, { recursive: true, force: true }); }
