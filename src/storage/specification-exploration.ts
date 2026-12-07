import Database from "better-sqlite3";
import { createReadStream } from "node:fs";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { projectSchema } from "../core/model.js";
import { explorationLimits, explorationPageCount, type ExplorationWorkspace } from "../core/specification-exploration.js";
import { databaseSchemaVersion } from "./schema-version.js";

/** Never initializes/migrates a user's store or scans historical revisions. */
export function openExplorationSnapshot(path: string, projectID: string, expectedRevision: number) {
  const db = new Database(path, { readonly: true, fileMustExist: true });
  try {
    const version = db.pragma("user_version", { simple: true });
    if (typeof version !== "number" || version > databaseSchemaVersion || version < 1) throw new Error("Unsupported database version for exploration.");
    const revision = () => {
      const row = db.prepare("SELECT revision FROM projects WHERE id = ?").get(projectID) as { revision: number } | undefined;
      if (!row) throw new Error("Project not found.");
      return row.revision;
    };
    const row = db.prepare("SELECT revision, CASE WHEN length(CAST(payload AS BLOB)) <= ? THEN payload END AS payload FROM projects WHERE id = ?")
      .get(explorationLimits.bytes, projectID) as { revision: number; payload: string | null } | undefined;
    if (!row || row.revision !== expectedRevision) throw new Error("Project revision changed or project not found. Inspect the current revision.");
    if (!row.payload) throw new Error("Project snapshot exceeds experiment size limits.");
    const project = projectSchema.parse(JSON.parse(row.payload));
    if (project.id !== projectID || project.revision !== expectedRevision) throw new Error("Project snapshot identity is inconsistent.");
    return { project, revision, close: () => db.close() };
  } catch (error) { db.close(); throw error; }
}

function explorationManifest(workspace: ExplorationWorkspace) {
  if (![1, 2, 3].includes(workspace.format)) throw new Error("Unsupported exploration workspace format.");
  return JSON.stringify({
    format: workspace.format, projectID: workspace.projectID, revision: workspace.revision,
    fingerprint: workspace.fingerprint, bytes: workspace.bytes,
    ...(workspace.format >= 2 ? { readPolicy: "complete-original-pages-v2", pageCharacters: explorationLimits.documentCharacters } : {}),
    ...(workspace.format === 3 ? { navigationPolicy: "feature-status-catalog-v3" } : {}),
    documents: workspace.documents.map(d => ({ path: d.path, recordID: d.recordID,
      ...(workspace.format >= 2 ? { pageCount: explorationPageCount(d), characters: d.text.length } : {}),
      ...(d.navigation ? { navigation: d.navigation } : {}) })),
  }, null, 2);
}

/** Eight owned file operations maximum. Await every worker even after failure,
 * so a rejected export never leaves unobserved writers racing later recovery. */
export async function explorationFiles<T>(items: readonly T[], operation: (item: T) => Promise<void>) {
  let next = 0, failed = false;
  const results = await Promise.allSettled(Array.from({ length: Math.min(8, items.length) }, async () => {
    while (!failed) {
      const index = next++;
      if (index >= items.length) return;
      try { await operation(items[index]!); } catch (error) { failed = true; throw error; }
    }
  }));
  const failure = results.find(result => result.status === "rejected");
  if (failure?.status === "rejected") throw failure.reason;
}

/** Caller supplies a new owned run directory. Exclusive files never overwrite user work. */
export async function writeExplorationWorkspace(directory: string, workspace: ExplorationWorkspace, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const manifest = explorationManifest(workspace);
  const manifestBytes = Buffer.byteLength(manifest), totalBytes = workspace.bytes + manifestBytes;
  if (workspace.format === 3 && totalBytes > explorationLimits.bytes)
    throw new Error("Specification and compact navigation exceed the experiment's export limit; nothing was truncated.");
  const directories = [...new Set(workspace.documents.map(document => dirname(join(directory, document.path))))];
  await explorationFiles(directories, async path => { signal?.throwIfAborted(); await mkdir(path, { recursive: true }); });
  await explorationFiles(workspace.documents, async document => {
    signal?.throwIfAborted();
    const path = join(directory, document.path);
    await writeFile(path, document.text, { encoding: "utf8", flag: "wx", signal });
  });
  await writeFile(join(directory, "manifest.json"), manifest, { encoding: "utf8", flag: "wx", signal });
  return { manifestBytes, totalBytes };
}

/** Reuse only exact frozen artifacts for explicit same-snapshot continuation.
 * Stream-compare each expected file without loading any directory/history archive
 * or trusting filenames from a saved manifest. Never repair/overwrite paid evidence. */
export async function verifyExplorationWorkspace(directory: string, workspace: ExplorationWorkspace, signal: AbortSignal) {
  const manifest = explorationManifest(workspace);
  if (workspace.format === 3 && workspace.bytes + Buffer.byteLength(manifest) > explorationLimits.bytes)
    throw new Error("Specification and compact navigation exceed the experiment's export limit; nothing was truncated.");
  const verify = async (path: string, expected: string) => {
    signal.throwIfAborted();
    const bytes = Buffer.byteLength(expected), hash = createHash("sha256");
    let seen = 0;
    for await (const chunk of createReadStream(join(directory, path), { signal })) {
      seen += (chunk as Buffer).length;
      if (seen > bytes) throw new Error("Previous frozen export was changed; no model call made.");
      hash.update(chunk);
    }
    if (seen !== bytes || hash.digest("hex") !== createHash("sha256").update(expected).digest("hex"))
      throw new Error("Previous frozen export was changed; no model call made.");
  };
  await verify("manifest.json", manifest);
  await explorationFiles(workspace.documents, document => verify(document.path, document.text));
  const manifestBytes = Buffer.byteLength(manifest);
  return { manifestBytes, totalBytes: workspace.bytes + manifestBytes };
}
