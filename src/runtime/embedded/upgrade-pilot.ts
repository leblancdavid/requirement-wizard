import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { startEmbeddedHelper } from "./client.js";

/** Explicit offline real-native-store upgrade check. Never opens an auth store. */
async function main() {
  const args = process.argv.slice(2);
  if (args.length !== 4 || args[0] !== "--old-bundle" || args[2] !== "--bundle") throw new Error("Use --old-bundle <2.1.4 bundle> --bundle <2.4.2 bundle>.");
  const oldBundle = resolve(args[1]!), bundleDirectory = resolve(args[3]!);
  const manifest = JSON.parse(await readFile(join(oldBundle, "helper-bundle.json"), "utf8"));
  assert.equal(manifest.sdkVersion, "2.1.4");
  const base = process.platform === "win32" ? join(tmpdir(), "opencode") : tmpdir();
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, "reqwizit-sdk-upgrade-")), workspace = join(root, "workspace");
  await mkdir(workspace);
  const dataDirectory = join(root, "metadata"), options = { workspace, dataDirectory };
  const oldModule = await import(pathToFileURL(join(oldBundle, "client.js")).href);
  const old = await oldModule.startEmbeddedHelper({ ...options, bundleDirectory: oldBundle });
  let handle: string;
  try { handle = await old.createSession("Original 2.1.4 offline session"); } finally { await old.close(); }
  const original = JSON.parse(await readFile(join(dataDirectory, "helper-state.json"), "utf8"));
  assert.equal(original.sdkVersion, "2.1.4");
  await writeFile(join(dataDirectory, "original-evidence.fixture"), "Exact retained evidence");
  for (let index = 0; index < 2; index++) {
    const current = await startEmbeddedHelper({ ...options, bundleDirectory });
    try {
      assert.equal(current.storeID, original.storeID);
      assert.equal((await current.getSession(handle!)).kind, "session");
      assert.equal(await readFile(join(dataDirectory, "original-evidence.fixture"), "utf8"), "Exact retained evidence");
    } finally { await current.close(); }
  }
  const upgraded = JSON.parse(await readFile(join(dataDirectory, "helper-state.json"), "utf8"));
  assert.deepEqual(upgraded, { ...original, sdkVersion: "2.4.2" });
  await assert.rejects(oldModule.startEmbeddedHelper({ ...options, bundleDirectory: oldBundle }));
  console.log(JSON.stringify({ status: "passed", sourceSDK: "2.1.4", targetSDK: "2.4.2",
    retainedSession: true, stableIdentity: true, repeatedReopen: true, downgradeRejected: true, prompts: 0, artifacts: root }));
}
main().catch(() => { console.error("Offline SDK upgrade qualification failed; original disposable evidence was retained. No auth store or model call was used."); process.exitCode = 1; });
