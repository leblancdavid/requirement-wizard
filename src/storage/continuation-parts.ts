import { createHash } from "node:crypto";
import { z } from "zod";
import { getHeapStatistics } from "node:v8";
import { stageJSON, openJSONStage, discardStaged, writePrettyJSON, measurePrettyJSON, portableArtifactLimit, portableProjectLimit, type StagedArtifact } from "./staged-json.js";
import type { Continuation } from "./portable.js";

export type StagedContinuation = StagedArtifact & { parts?: Record<string, StagedArtifact> };
const fields = ["jobs", "submissions", "snapshots", "objects"] as const;
const fieldSchema = z.enum(fields);
const partSchema = z.object({ field: fieldSchema, path: z.string().regex(/^continuation\/[a-f0-9]{64}\.json$/),
  hash: z.string().regex(/^[a-f0-9]{64}$/), count: z.number().int().positive() }).strict();
const indexSchema = z.object({ formatVersion: z.literal(2), parts: z.array(partSchema).min(1).max(10000),
  counts: z.object({ jobs: z.number().int().nonnegative().max(10000), submissions: z.number().int().nonnegative(),
    snapshots: z.number().int().nonnegative(), objects: z.number().int().nonnegative() }).strict() }).strict();
const entriesSchema = z.object({ formatVersion: z.literal(1), field: fieldSchema,
  entries: z.array(z.tuple([z.string(), z.unknown()])).min(1) }).strict();
const digest = (text: string) => createHash("sha256").update(text).digest("hex");
const hasRecords = (value: Continuation) => value.jobs.length > 0 || value.submissions.length > 0
  || Object.keys(value.snapshots).length > 0 || Object.keys(value.objects).length > 0;

/** Publication owns this graph. Record counts alone do not bound its size: a
 * handful of jobs can retain hundreds of MiB of original paid stage receipts.
 * Under the publisher's 256-MiB cap, reserve headroom before a speculative 64-MiB
 * whole-file pass. This selects an existing lossless representation, not omission,
 * a larger heap, a semantic freshness change or permission to repeat model calls.
 * The explicit numeric argument permits deterministic boundary tests. */
export function transferPublicationContinuation(value: Continuation, heapUsedBytes = getHeapStatistics().used_heap_size): boolean {
  return hasRecords(value) && (value.jobs.length >= 128 || Object.keys(value.objects).length >= 8192 || heapUsedBytes >= 128 * 1024 * 1024);
}

/** Same format-2 records as stageContinuation, but fields can be durably consumed
 * before the next expensive computation starts. Consume only explicitly owned graphs. */
export function createContinuationStage(directory: string, partLimit = 8 * 1024 * 1024, owner?: string) {
  if (partLimit < 128 || partLimit > portableArtifactLimit) throw new Error("Invalid continuation part bound.");
  const parts: Record<string, StagedArtifact> = {}, descriptors: z.infer<typeof partSchema>[] = [];
  const counts = { jobs: 0, submissions: 0, snapshots: 0, objects: 0 };
  const written = new Set<typeof fields[number]>();
  const objectKeys = new Set<string>();
  let bytes = 0, finished = false;
  let sink: ReturnType<typeof openJSONStage> | undefined;
  const discard = () => { finished = true; sink?.discard(); sink = undefined; for (const part of Object.values(parts)) discardStaged(part); };
  return {
    append(field: typeof fields[number], value: Continuation[typeof field], transfer = false) {
      if (finished || written.has(field) && field !== "objects") throw new Error("Continuation field was already staged.");
      written.add(field);
      let count = 0, size = 128;
      const flush = () => {
        if (!count) return;
        sink!.write("\n  ]\n}\n");
        const staged = sink!.finish(); sink = undefined;
        const path = `continuation/${staged.hash}.json`;
        parts[path] = staged; bytes += staged.bytes;
        if (bytes > portableProjectLimit) throw new Error("Portable project exceeds supported import size bounds. SQLite work is retained; no managed files were replaced.");
        descriptors.push({ field, path, hash: staged.hash, count }); count = 0; size = 128;
      };
      try {
        for (const key in value) {
          if (!Object.hasOwn(value, key)) continue;
          if (field === "objects") {
            if (objectKeys.has(key)) throw new Error("Continuation object was already staged.");
            objectKeys.add(key);
          }
          const item = (value as unknown as Record<string, unknown>)[key];
          // Only explicitly transferred, publication-private graphs can reuse
          // first-pass bytes. Caller-owned inputs retain their ordinary reread.
          const measured = measurePrettyJSON([key, item], { depth: 2, trailingNewline: false, replay: transfer });
          const recordBytes = measured.bytes;
          if (count && size + recordBytes + 8 > partLimit) flush();
          if (!sink) {
            sink = openJSONStage(directory, portableArtifactLimit, owner);
            sink.write(`{\n  "formatVersion": 1,\n  "field": ${JSON.stringify(field)},\n  "entries": [`);
          }
          sink.write(count ? ",\n    " : "\n    ");
          if (measured.chunks) for (const chunk of measured.chunks) sink.write(chunk);
          else writePrettyJSON([key, item], chunk => sink!.write(chunk), 2, false);
          count++; size += recordBytes + 8; counts[field]++;
          if (transfer) delete (value as unknown as Record<string, unknown>)[key];
          if (size >= partLimit) flush();
        }
        flush();
      } catch (error) { discard(); throw error; }
    },
    finish(): StagedContinuation {
      if (finished || fields.some(field => !written.has(field))) throw new Error("Continuation staging is incomplete.");
      const index = stageJSON(directory, indexSchema.parse({ formatVersion: 2, parts: descriptors, counts }), portableArtifactLimit, owner);
      finished = true; return { ...index, parts };
    },
    discard,
  };
}

/** Keep small checkpoints byte-identical. Large checkpoints use independently
 * bounded JSON parts, not a giant string concatenated again during import. */
export function stageContinuation(directory: string, value: Continuation, partLimit = 8 * 1024 * 1024,
  singleLimit = portableArtifactLimit, transfer = false, owner?: string): StagedContinuation {
  // Publication-private graphs may be consumed. Stage them directly as existing
  // format-2 parts, avoiding the doomed whole-file pass and releasing each batch
  // before walking the rest. Never use this for caller/store-owned evidence.
  if (!transfer || !hasRecords(value)) {
    try { return stageJSON(directory, value, singleLimit, owner); }
    catch (error) { if (!(error instanceof Error) || !error.message.startsWith("Portable artifact exceeds")) throw error; }
  }
  const sink = createContinuationStage(directory, partLimit, owner);
  try {
    for (const field of fields) sink.append(field, value[field], transfer);
    return sink.finish();
  } catch (error) { sink.discard(); throw error; }
}

export function decodeContinuationParts(files: Record<string, string>, value: unknown): unknown {
  if (!value || typeof value !== "object" || !("formatVersion" in value) || value.formatVersion !== 2) return value;
  const index = indexSchema.parse(value), paths = new Set<string>();
  const result: Continuation = { formatVersion: 1, jobs: [], submissions: [], snapshots: {}, objects: {} };
  const counts = { jobs: 0, submissions: 0, snapshots: 0, objects: 0 };
  let bytes = 0;
  for (const part of index.parts) {
    if (paths.has(part.path) || part.path !== `continuation/${part.hash}.json`) throw new Error("Duplicate or mismatched continuation part.");
    paths.add(part.path);
    const text = files[part.path];
    if (text === undefined) throw new Error("Portable continuation part is missing. Saved work was not adopted.");
    const size = Buffer.byteLength(text, "utf8"); bytes += size;
    if (size > portableArtifactLimit || bytes > portableProjectLimit || digest(text) !== part.hash)
      throw new Error("Portable continuation part size or hash mismatch. Saved work was not adopted.");
    const decoded = entriesSchema.parse(JSON.parse(text));
    if (decoded.field !== part.field || decoded.entries.length !== part.count) throw new Error("Portable continuation part inventory mismatch.");
    const target = result[part.field];
    for (const [key, item] of decoded.entries) {
      if (Array.isArray(target)) {
        if (key !== String(target.length)) throw new Error("Portable continuation array order mismatch.");
        (target as unknown[]).push(item);
      } else {
        if (Object.hasOwn(target, key)) throw new Error("Duplicate portable continuation record.");
        Object.defineProperty(target, key, { value: item, enumerable: true, writable: true, configurable: true });
      }
      counts[part.field]++;
    }
  }
  if (fields.some(field => counts[field] !== index.counts[field])) throw new Error("Portable continuation is incomplete.");
  if (Object.keys(files).some(path => path.startsWith("continuation/") && !paths.has(path))) throw new Error("Unreferenced portable continuation part.");
  return result;
}

export function discardContinuation(value: StagedContinuation | undefined) {
  if (!value) return;
  for (const part of Object.values(value.parts ?? {})) discardStaged(part);
  discardStaged(value);
}
