import { access, mkdir, open, rename, writeFile } from "node:fs/promises";
import { join, basename } from "node:path";
import { z } from "zod";
import type { ProjectStore } from "../storage/store.js";
import { runSpecificationExploration } from "./specification-exploration.js";
import type { ExplorationAdapter } from "../runtime/specification-exploration.js";
import { continuationFromReport, explorationSourceSchema, prepareExplorationReview, readExplorationArtifact,
  specificationSourceFromReport } from "../storage/exploration-artifacts.js";
import { explorationTargetSchema } from "../core/exploration-target.js";
import { explorationRepairSchema, repairDigest, validateExplorationRepair } from "../core/exploration-repair.js";
import { safeMessage } from "../runtime/contract.js";
import { explorationResponseSchema, explorationResponseV3Schema } from "../core/specification-exploration.js";

export const browserExplorationStartSchema = z.object({
  requestID: z.string().uuid(), revision: z.number().int().positive(),
  consent: z.literal(true), previousReport: explorationSourceSchema.optional(),
  target: explorationTargetSchema.optional(),
}).strict();
const receiptSchema = z.object({ format: z.literal(1), projectID: z.string(), requestID: z.string().uuid(),
  revision: z.number().int().positive(), reportID: explorationSourceSchema.optional(),
  status: z.enum(["accepted", "finished", "failed"]), diagnostic: z.string().optional() }).strict();
type Receipt = z.infer<typeof receiptSchema>;
const packetIDSchema = z.string().regex(/^spec-review-[a-zA-Z0-9_-]+$/);

/** Separate opt-in owner. Receipts are small, immutable-identity, per-request files;
 * no history scan/poll copies, project mutation, or model retry on restart. */
export class BrowserSpecificationExploration {
  private work = new Map<string, { controller: AbortController; promise: Promise<void>; receipt: Receipt; progress: string }>();
  private closing = false;
  constructor(private store: ProjectStore, readonly root: string, private adapter?: ExplorationAdapter) {}
  active(projectID: string) { return this.work.has(projectID); }
  view(projectID: string) {
    const work = this.work.get(projectID);
    return work ? { requestID: work.receipt.requestID, progress: work.progress } : null;
  }
  private receiptPath(id: string) { return join(this.root, "browser-requests", `${z.string().uuid().parse(id)}.json`); }
  private async save(receipt: Receipt) {
    const path = this.receiptPath(receipt.requestID);
    await writeFile(`${path}.tmp`, JSON.stringify(receipt)); await rename(`${path}.tmp`, path);
  }
  async report(projectID: string, reportID: string) {
    const raw = await readExplorationArtifact(join(this.root, explorationSourceSchema.parse(reportID), "report.json"));
    const report = z.object({ format: z.union([z.literal(1), z.literal(2), z.literal(3)]), kind: z.literal("reqwizit-specification-exploration"),
      projectID: z.literal(projectID), revision: z.number().int().positive(), status: z.string(),
      proposals: z.union([explorationResponseV3Schema, explorationResponseSchema]).optional(),
      targetReview: z.object({ explanation: z.string(), outcome: z.enum(["no-finding", "finding", "blocked"]) }).passthrough().optional(),
      tools: z.object({ calls: z.number(), outputCharacters: z.number() }).passthrough().optional(),
    }).passthrough().parse(raw);
    return { ...report, current: report.revision === this.store.projectRevision(projectID),
      checkpointAvailable: report.format === 3 && report.status === "completed" && report.pass !== undefined };
  }
  async status(projectID: string, requestID: string) {
    const receipt = receiptSchema.parse(await readExplorationArtifact(this.receiptPath(requestID)));
    if (receipt.projectID !== projectID) throw new Error("Review request belongs to another project.");
    const work = this.work.get(projectID);
    const active = work?.receipt.requestID === requestID;
    return { ...receipt, active, progress: active ? work.progress : undefined,
      interrupted: !active && receipt.status === "accepted",
      report: receipt.reportID ? await this.report(projectID, receipt.reportID) : undefined };
  }
  async start(projectID: string, raw: unknown) {
    const input = browserExplorationStartSchema.parse(raw);
    if (this.closing) throw new Error("Specification review service is closing.");
    // Persisted idempotency: an ambiguous network result can be inspected, never
    // dispatched again, even after backend restart.
    await mkdir(join(this.root, "browser-requests"), { recursive: true });
    let exists = false;
    try { await access(this.receiptPath(input.requestID)); exists = true; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    if (exists) return this.status(projectID, input.requestID);
    if (this.closing) throw new Error("Specification review service is closing.");
    if (this.work.size >= 2 || this.active(projectID)) throw new Error("A specification review is already active; stop or wait.");
    const project = this.store.get(projectID);
    if (project.revision !== input.revision) throw new Error("Project changed. Reload before starting a review.");
    if (project.model.connectionID) throw new Error("Specification exploration currently requires the saved OpenCode model. No provider was switched.");
    const receipt: Receipt = { format: 1, projectID, requestID: input.requestID, revision: input.revision, status: "accepted" };
    // Claim before any awaited artifact reads, preventing same-server duplicates.
    const controller = new AbortController();
    let releaseAdmission!: () => void;
    const admission = new Promise<void>(resolve => { releaseAdmission = resolve; });
    const work = { controller, promise: admission, receipt, progress: "Preparing frozen specification…" };
    this.work.set(projectID, work);
    try {
      const file = await open(this.receiptPath(input.requestID), "wx");
      try { await file.writeFile(JSON.stringify(receipt)); } finally { await file.close(); }
    } catch (error) { this.work.delete(projectID); releaseAdmission(); throw error; }
    work.promise = (async () => {
      try {
        const prior = input.previousReport ? await this.report(projectID, input.previousReport) : undefined;
        const previousPass = prior ? continuationFromReport(prior) : undefined;
        const result = await runSpecificationExploration({ project, currentRevision: () => this.store.projectRevision(projectID),
          outputRoot: this.root, allowInference: true, signal: controller.signal, scenarioPass: true,
          previousPass, previousExport: prior ? specificationSourceFromReport(prior) ?? input.previousReport : undefined,
          target: input.target, onArtifact: async reportID => { receipt.reportID = reportID; await this.save(receipt); },
          onProgress: message => { work.progress = message; } }, this.adapter);
        receipt.status = "finished";
        work.progress = String(result.report.status);
      } catch (error) {
        receipt.status = "failed"; receipt.diagnostic = safeMessage(error instanceof Error ? error.message : "Review failed.");
      } finally { try { await this.save(receipt); } finally { this.work.delete(projectID); } }
    })();
    releaseAdmission();
    void work.promise.catch(() => {});
    return { ...receipt, active: true };
  }
  stop(projectID: string) { this.work.get(projectID)?.controller.abort(); return { stopping: this.active(projectID) }; }
  async close() {
    this.closing = true;
    // Await admission as well as its subsequently installed owner promise. Each
    // iteration awaits real work; there is no timer/polling/re-dispatch loop.
    while (this.work.size) {
      const owners = [...this.work.values()];
      for (const w of owners) w.controller.abort();
      await Promise.allSettled(owners.map(w => w.promise));
    }
  }
  async prepare(projectID: string, reportID: string, finding: number) {
    const report = await this.report(projectID, reportID);
    const directory = await prepareExplorationReview(this.store.get(projectID), report, finding, this.root);
    const packetID = basename(directory);
    return { packetID, packet: await readExplorationArtifact(join(directory, "repair.json")),
      originals: await readExplorationArtifact(join(directory, "originals.json")),
      relatedOriginals: await readExplorationArtifact(join(directory, "related-originals.json")),
      limitations: await readExplorationArtifact(join(directory, "report-limitations.json")) };
  }
  async preview(projectID: string, packetID: string, raw: unknown) {
    const base = z.object({ projectID: z.literal(projectID), format: z.literal(2), revision: z.number().int().positive(),
      fingerprint: z.string().length(64), finding: z.unknown(),
      scope: z.object({ policy: z.string(), reportReadRequirementIDs: z.array(z.string()), remainingRequirementIDs: z.array(z.string()) }).passthrough() })
      .passthrough().parse(await readExplorationArtifact(join(this.root, packetIDSchema.parse(packetID), "repair.json")));
    const packet = explorationRepairSchema.parse(raw);
    if (packet.format !== 2 || packet.projectID !== base.projectID || packet.revision !== base.revision || packet.fingerprint !== base.fingerprint
      || JSON.stringify(packet.finding) !== JSON.stringify(base.finding)
      || JSON.stringify([packet.scope.policy, packet.scope.reportReadRequirementIDs, packet.scope.remainingRequirementIDs])
        !== JSON.stringify([base.scope.policy, base.scope.reportReadRequirementIDs, base.scope.remainingRequirementIDs]))
      throw new Error("Repair finding/provenance cannot be changed. Prepare a fresh review.");
    const project = this.store.get(projectID);
    const repair = validateExplorationRepair(project, packet);
    return { digest: repairDigest(repair), repair, originals: repair.changes.map(c => project.requirements.find(r => r.id === c.requirementID)!) };
  }
  async apply(projectID: string, packetID: string, raw: unknown, digest: string) {
    if (this.active(projectID)) throw new Error("Stop the active specification review before applying edits.");
    const preview = await this.preview(projectID, packetID, raw);
    if (this.active(projectID)) throw new Error("A specification review started while preparing approval; stop it first.");
    if (preview.digest !== z.string().regex(/^[a-f0-9]{64}$/).parse(digest)) throw new Error("Approval differs from the exact preview.");
    return this.store.reviewExplorationRepair(projectID, preview.repair.revision, preview.repair);
  }
}
