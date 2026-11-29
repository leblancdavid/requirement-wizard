import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { acquireHelperState, helperStateFile } from "./state.js";
import { authHandle } from "./auth-protocol.js";
import { startEmbeddedDiscoveryHelper } from "./discovery-client.js";
import { discoverySession } from "./discovery-protocol.js";
import { FileDiscoveryJournal, discoveryRecord } from "./discovery-journal.js";

/** Offline package qualification only: no signed-in account or inference. */
export async function runEmbeddedDiscoveryGuardPilot(bundleDirectory: string) {
  const base = process.platform === "win32" ? join(tmpdir(), "opencode") : tmpdir();
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, "reqwizit-sdk-recovery-guards-")), workspace = join(root, "workspace");
  await mkdir(workspace);
  const dataDirectory = join(root, "auth"), store = await acquireHelperState(dataDirectory, workspace, "chatgpt-auth-v1");
  const originalState = await readFile(join(dataDirectory, helperStateFile), "utf8");
  const session = discoverySession(store.state.storeID, "ses_synthetic_missing");
  const input = { model: { providerID: "openai" as const, modelID: "synthetic-no-inference" },
    connection: authHandle(store.state.storeID, "connection", "cred_synthetic"), prompt: "Synthetic recovery guards only" };
  const journal = new FileDiscoveryJournal(dataDirectory, store.state.storeID);
  const record = discoveryRecord(store.state.storeID, store.state.workspace, session, input);
  await journal.prepare(record); await journal.claim(record);
  await store.release();
  const helper = await startEmbeddedDiscoveryHelper({ bundleDirectory, dataDirectory, workspace,
    credentialStorageConsent: true, inferenceConsent: false, mode: "recover" });
  try {
    const health = await helper.health();
    assert.deepEqual(health, { kind: "health", prompts: 0, sessions: 0 });
    await assert.rejects(acquireHelperState(dataDirectory, workspace, "chatgpt-auth-v1"), /lease|another|owner/i);
    await assert.rejects(helper.prepare(input, new AbortController().signal), /Recovery-only/);
    await assert.rejects(helper.generate({ ...input, session }, new AbortController().signal), /Recovery-only/);
    // The journal is real; the native SDK session deliberately does not exist.
    // Recovery must fail instead of generating a replacement answer.
    await assert.rejects(helper.recover({ ...input, session }, new AbortController().signal));
  } finally { await helper.close().catch(() => {}); }
  const reopened = await acquireHelperState(dataDirectory, workspace, "chatgpt-auth-v1");
  try {
    assert.equal(await readFile(join(dataDirectory, helperStateFile), "utf8"), originalState);
    assert.deepEqual(await new FileDiscoveryJournal(dataDirectory, reopened.state.storeID).read(session), record);
  } finally { await reopened.release(); }
  return { status: "passed", profile: "discovery-no-tools-v2", prompts: 0, artifacts: root,
    recoveryOnly: true, missingNativeSessionRejected: true };
}
