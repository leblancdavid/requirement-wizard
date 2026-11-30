import type Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { deflateSync, inflateSync } from "node:zlib";
import type { Project } from "../core/model.js";
import { isPortableRecords, portableRecords, projectFromPortableRecords, type PortableSnapshotRecords } from "./portable-records.js";

// Disposable local computation, never exported evidence. Bump independently of
// project revisions when normalization changes. Source bytes authenticate reuse.
const generation = 3;
const maxBytes = 64 * 1024 * 1024;
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

/** Borrow the already-live current comparison strings, never historical bodies.
 * Copy only bounded identities; callers cannot mutate the index after creation.
 * Membership is NOT authentication: each reader must load/check its first use. */
export class SnapshotReferences {
  private readonly values = new Map<string, { text: string; bytes: number }>();
  constructor(records: PortableSnapshotRecords) {
    for (const [, field] of records.fields) for (const text of Array.isArray(field) ? field : field === null ? [] : [field]) {
      if (this.values.size >= 4096) return;
      this.values.set(digest(text), { text, bytes: Buffer.byteLength(text) });
    }
  }
  get(key: string) { return this.values.get(key)?.text; }
  byteLength(key: string) { return this.values.get(key)?.bytes; }
}

export function portableSnapshot(db: Database.Database, projectID: string, revision: number, normalize: () => Project,
  originals: Database.Database = db): Project {
  return projectFromPortableRecords(portableSnapshotRecords(db, projectID, revision, normalize, originals));
}

/** Keep stable historical records encoded: exports only parse objects actually
 * needed by their deltas, and never serialize the entire history again. */
export function portableSnapshotRecords(db: Database.Database, projectID: string, revision: number, normalize: () => Project,
  originals: Database.Database = db): PortableSnapshotRecords {
  return createPortableSnapshotReader(db, projectID, () => normalize(), originals)(revision);
}

export type SnapshotCacheProfile = {
  sourceReadMs: number; sourceHashMs: number; cacheReadMs: number; inflateMs: number; parseMs: number;
  normalizeMs: number; cacheWriteMs: number; hits: number; misses: number; upgrades: number;
  objectReads: number; objectHits: number;
  sourceDigestHits: number; sourceDigestMisses: number;
};
export const snapshotCacheProfile = (): SnapshotCacheProfile => ({ sourceReadMs: 0, sourceHashMs: 0, cacheReadMs: 0,
  inflateMs: 0, parseMs: 0, normalizeMs: 0, cacheWriteMs: 0, hits: 0, misses: 0, upgrades: 0, objectReads: 0, objectHits: 0,
  sourceDigestHits: 0, sourceDigestMisses: 0 });

/** Publication-local exact strings only. Under pressure, release obsolete
 * versions before reading the next authenticated manifest. Never evict needed
 * records merely to admit later records in the SAME oversized snapshot: ordinary
 * LRU would turn a repeated sequential scan into all misses. */
export class SnapshotRecordMemo {
  private readonly values = new Map<string, string>();
  private bytes = 0;
  private pressure = false;
  constructor(private readonly limit = 16 * 1024 * 1024) {
    if (!Number.isSafeInteger(limit) || limit < 0 || limit > 16 * 1024 * 1024) throw new Error("Invalid snapshot memo limit");
  }
  get(key: string) { return this.values.get(key); }
  profile() { return { bytes: this.bytes, records: this.values.size }; }
  remember(key: string, text: string) {
    if (this.values.has(key)) return;
    const bytes = (key.length + text.length) * 2 + 64;
    if (bytes > this.limit) return;
    if (this.bytes + bytes > this.limit) { this.pressure = true; return; }
    this.values.set(key, text); this.bytes += bytes;
  }
  beginSnapshot(fields: PortableSnapshotRecords["fields"]) {
    if (!this.pressure) return;
    // Retain at most the already-cached keys, not a second full snapshot index.
    const needed = new Set<string>();
    for (const [, field] of fields) {
      if (Array.isArray(field)) { for (const key of field) if (this.values.has(key)) needed.add(key); }
      else if (field !== null && this.values.has(field)) needed.add(field);
    }
    for (const [key, text] of this.values) if (!needed.has(key)) {
      this.values.delete(key); this.bytes -= (key.length + text.length) * 2 + 64;
    }
    this.pressure = false;
  }
  clear() { this.values.clear(); this.bytes = 0; this.pressure = false; }
}

/** Publication-local, bounded exact-string sharing. Never retains mutable records
 * or trusts a snapshot without checking its original revision bytes. */
export function createPortableSnapshotReader(db: Database.Database, projectID: string, normalize: (revision: number) => Project,
  originals: Database.Database = db, profile = snapshotCacheProfile()): ((revision: number, references?: () => SnapshotReferences) => PortableSnapshotRecords) & { clear(): void } {
  const memo = new SnapshotRecordMemo();
  let references: SnapshotReferences | undefined;
  const verifiedReferences = new Set<string>();
  const measure = <T>(field: "sourceReadMs" | "sourceHashMs" | "cacheReadMs" | "inflateMs" | "parseMs" | "normalizeMs" | "cacheWriteMs", run: () => T): T => {
    const start = performance.now(); try { return run(); } finally { profile[field] += performance.now() - start; }
  };
  const decode = (payload: Buffer) => measure("inflateMs", () => inflateSync(payload, { maxOutputLength: maxBytes }).toString("utf8"));
  const readObject = db.prepare("SELECT payload FROM portable_record_cache WHERE project_id = ? AND digest = ?");
  const writeObject = db.prepare("INSERT OR REPLACE INTO portable_record_cache (project_id, digest, payload) VALUES (?, ?, ?)");
  const resolve = (key: string): string => {
    if (!/^[a-f0-9]{64}$/.test(key)) throw new Error("Invalid disposable record identity");
    const reference = references?.get(key);
    if (reference !== undefined && verifiedReferences.has(key)) { profile.objectHits++; return reference; }
    const known = memo.get(key);
    if (known !== undefined) {
      profile.objectHits++;
      if (known === reference) verifiedReferences.add(key);
      return known;
    }
    profile.objectReads++;
    const row = measure("cacheReadMs", () => readObject.get(projectID, key)) as { payload: Buffer } | undefined;
    if (!row) throw new Error("Missing disposable record");
    const text = decode(row.payload);
    if (digest(text) !== key) throw new Error("Corrupt disposable record");
    if (text === reference) verifiedReferences.add(key);
    else memo.remember(key, text);
    return text;
  };
  const read = (revision: number) => {
    // Only the same database can prove trigger-based invalidation. A separate
    // originals connection retains full-byte authentication, never trusts a cache
    // belonging to another database or races its source with a digest write.
    const saved = db === originals ? measure("cacheReadMs", () => db.prepare(
      "SELECT digest FROM portable_source_digests WHERE project_id = ? AND revision = ?").get(projectID, revision)) as { digest: string } | undefined : undefined;
    let sourceDigest: string;
    if (saved && /^[a-f0-9]{64}$/.test(saved.digest)) { sourceDigest = saved.digest; profile.sourceDigestHits++; }
    else {
      profile.sourceDigestMisses++;
      const source = measure("sourceReadMs", () => originals.prepare("SELECT payload FROM revision_documents WHERE project_id = ? AND revision = ?").get(projectID, revision)) as { payload: string } | undefined;
      if (!source) throw new Error("Project or revision not found.");
      sourceDigest = measure("sourceHashMs", () => digest(source.payload));
      if (db === originals) measure("cacheWriteMs", () => db.prepare("INSERT OR REPLACE INTO portable_source_digests VALUES (?, ?, ?)").run(projectID, revision, sourceDigest));
    }
    const cached = measure("cacheReadMs", () => db.prepare("SELECT generation, source_digest, payload_digest, payload FROM portable_snapshot_cache WHERE project_id = ? AND revision = ?")
      .get(projectID, revision)) as { generation: number; source_digest: string; payload_digest: string; payload: Buffer } | undefined;
    let records: PortableSnapshotRecords | undefined;
    if (cached && [1, 2, generation].includes(cached.generation) && cached.source_digest === sourceDigest) {
      try {
        const text = decode(cached.payload);
        if (digest(text) === cached.payload_digest) {
          const value: unknown = measure("parseMs", () => JSON.parse(text) as unknown);
          if (cached.generation === generation && isPortableRecords(value)) {
            memo.beginSnapshot(value.fields);
            let expandedBytes = 0;
            const expand = (key: string) => {
              const encoded = resolve(key);
              expandedBytes += verifiedReferences.has(key) ? references!.byteLength(key)! : Buffer.byteLength(encoded);
              if (expandedBytes > maxBytes) throw new Error("Disposable snapshot exceeds its supported bound");
              return encoded;
            };
            const records: PortableSnapshotRecords = { format: "portable-records-v1", fields: value.fields.map(([key, field]) => [key,
              Array.isArray(field) ? field.map(expand) : field === null ? null : expand(field)]) };
            profile.hits++; return records;
          }
          if (cached.generation === 2 && isPortableRecords(value)) records = value;
          // Upgrade valid older computation without repeating normalization.
          if (cached.generation === 1) records = portableRecords(value as Project);
        }
      } catch {
        // Failed authentication cannot leave borrowed-reference grants behind.
        verifiedReferences.clear();
        /* Corrupt/partial derived cache: rebuild from original evidence. */
      }
    }
    if (records) profile.upgrades++; else profile.misses++;
    records ??= measure("normalizeMs", () => portableRecords(normalize(revision)));
    const originalRecords = records;
    try {
      measure("cacheWriteMs", () => db.transaction(() => {
        const intern = (text: string) => {
          const key = digest(text);
          if (memo.get(key) !== text) {
            writeObject.run(projectID, key, deflateSync(text, { level: 1 }));
            memo.remember(key, text);
          }
          return key;
        };
        const manifest: PortableSnapshotRecords = { format: "portable-records-v1", fields: originalRecords.fields.map(([key, field]) => [key,
          Array.isArray(field) ? field.map(intern) : field === null ? null : intern(field)]) };
        const text = JSON.stringify(manifest);
        if (Buffer.byteLength(text) <= maxBytes) db.prepare(`INSERT INTO portable_snapshot_cache VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(project_id, revision) DO UPDATE SET generation=excluded.generation, source_digest=excluded.source_digest,
          payload_digest=excluded.payload_digest, payload=excluded.payload`)
          .run(projectID, revision, generation, sourceDigest, digest(text), deflateSync(text, { level: 1 }));
      })());
    } catch (error) {
      // A failed transaction must not leave memo entries for rolled-back objects.
      memo.clear(); verifiedReferences.clear(); throw error;
    }
    return records;
  };
  // Keep the source read/digest/cache resolution in one SQLite snapshot. A source
  // replacement cannot commit between authentication and use of its derived data.
  const transactionalRead = db.transaction(read);
  return Object.assign((revision: number, currentReferences?: () => SnapshotReferences) => {
    try {
      const nextReferences = currentReferences?.();
      if (references !== nextReferences) { references = nextReferences; verifiedReferences.clear(); }
      return transactionalRead(revision);
    } catch (error) { memo.clear(); verifiedReferences.clear(); throw error; }
  }, { clear() { memo.clear(); verifiedReferences.clear(); references = undefined; } });
}
