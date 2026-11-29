import { createHash } from "node:crypto";
import { mkdir, open } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { discoveryModelSchema, nativeDiscoverySession, type DiscoveryPreparation } from "./discovery-protocol.js";

export const discoveryDigest = (text: string) => createHash("sha256").update(text).digest("hex");
const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const discoveryRecordSchema = z.object({
  format: z.literal(1), contract: z.literal("discovery-no-tools-v2"),
  storeID: z.string().uuid(), workspaceKey: hash, session: z.string().min(1).max(440),
  model: discoveryModelSchema, promptKey: hash, connectionKey: hash,
}).strict();
export type DiscoveryRecord = z.infer<typeof discoveryRecordSchema>;
export interface DiscoveryJournal {
  prepare(record: DiscoveryRecord): Promise<void>;
  read(session: string): Promise<DiscoveryRecord>;
  claim(record: DiscoveryRecord): Promise<void>;
  dispatched(record: DiscoveryRecord): Promise<boolean>;
}
export function discoveryRecord(storeID: string, workspace: string, session: string, input: Omit<DiscoveryPreparation, "op">): DiscoveryRecord {
  nativeDiscoverySession(storeID, session);
  return discoveryRecordSchema.parse({ format: 1, contract: "discovery-no-tools-v2", storeID,
    workspaceKey: discoveryDigest(workspace), session, model: input.model,
    promptKey: discoveryDigest(input.prompt), connectionKey: discoveryDigest(input.connection) });
}

/** Immutable, constant-time per-session evidence in the protected SDK store.
 * Claim is fsynced before inference; its existence prohibits all future dispatch.
 * No prompt bodies, responses, credentials or growing archive scans. */
export class FileDiscoveryJournal implements DiscoveryJournal {
  constructor(private readonly root: string, private readonly storeID: string) {}
  private path(session: string, suffix: "prepared" | "dispatch") {
    nativeDiscoverySession(this.storeID, session);
    return join(this.root, "discovery-recovery-v1", `${discoveryDigest(session)}.${suffix}.json`);
  }
  private async write(session: string, suffix: "prepared" | "dispatch", record: DiscoveryRecord) {
    const text = JSON.stringify(discoveryRecordSchema.parse(record));
    if (record.storeID !== this.storeID || Buffer.byteLength(text) > 4096) throw new Error("scope");
    await mkdir(join(this.root, "discovery-recovery-v1"), { recursive: true });
    const file = await open(this.path(session, suffix), "wx", 0o600);
    try { await file.writeFile(text, "utf8"); await file.sync(); } finally { await file.close(); }
    // A partial/interrupted file is never overwritten or automatically repaired.
  }
  private async readFile(session: string, suffix: "prepared" | "dispatch") {
    const file = await open(this.path(session, suffix), "r");
    try {
      if ((await file.stat()).size > 4096) throw new Error("scope");
      const buffer = Buffer.alloc(4097);
      let length = 0;
      for (;;) {
        const { bytesRead } = await file.read(buffer, length, buffer.length - length, null);
        length += bytesRead;
        if (length > 4096) throw new Error("scope");
        if (!bytesRead) break;
      }
      const record = discoveryRecordSchema.parse(JSON.parse(buffer.subarray(0, length).toString("utf8")));
      if (record.storeID !== this.storeID || record.session !== session) throw new Error("scope");
      return record;
    } finally { await file.close(); }
  }
  prepare(record: DiscoveryRecord) { return this.write(record.session, "prepared", record); }
  read(session: string) { return this.readFile(session, "prepared"); }
  async claim(record: DiscoveryRecord) {
    if (JSON.stringify(await this.read(record.session)) !== JSON.stringify(record)) throw new Error("scope");
    await this.write(record.session, "dispatch", record);
  }
  async dispatched(record: DiscoveryRecord) {
    try {
      if (JSON.stringify(await this.readFile(record.session, "dispatch")) !== JSON.stringify(record)) throw new Error("scope");
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw error;
    }
  }
}
