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
import { designExplorationSchema, designReportSchema, type DesignExploration } from "../core/design-exploration.js";
import { importLegacyOpportunityTopics, opportunityReviewSchema } from "../core/design-opportunities.js";
import { designCollectionLimits, sustainedDesignCollectionLimits, singleDesignReviewLimits, designCollectionReceiptSchema } from "../core/design-collection.js";
import { collectDesignQuestions } from "./design-collection.js";
import type { DesignProgressSummary } from "../core/design-progress.js";

export const browserExplorationStartSchema = z.object({
  requestID: z.string().uuid(), revision: z.number().int().positive(),
  consent: z.literal(true), previousReport: explorationSourceSchema.optional(),
  target: explorationTargetSchema.optional(),
}).strict();
const reviewReceiptSchema = z.object({ format: z.literal(1), projectID: z.string(), requestID: z.string().uuid(),
  revision: z.number().int().positive(), reportID: explorationSourceSchema.optional(),
  status: z.enum(["accepted", "finished", "failed"]), diagnostic: z.string().optional() }).strict();
const receiptSchema = z.union([reviewReceiptSchema, reviewReceiptSchema.extend({
  format: z.literal(2), design: designExplorationSchema.refine(design => design.format < 3, "Legacy receipts cannot authorize target collection."),
  previousReport: explorationSourceSchema.optional(),
  publication: z.object({ revision: z.number().int().positive(), questionIDs: z.array(z.string()).max(5), alreadyPublished: z.boolean() }).strict().optional(),
}).strict(), designCollectionReceiptSchema]);
type Receipt = z.infer<typeof receiptSchema>;
const packetIDSchema = z.string().regex(/^spec-review-[a-zA-Z0-9_-]+$/);
export const designStartSchema = z.object({ requestID: z.string().uuid(), revision: z.number().int().positive(),
  consent: z.literal(true), questionTarget: z.number().int().min(1).max(50),
  collectionPolicy: z.enum(["single-review", "target-collection-v1", "target-collection-v2"]).optional(),
  focusEpicID: z.string().min(1).max(500).optional(), previousReport: explorationSourceSchema.optional() }).strict();
const designHeadSchema = z.object({ format: z.literal(1), projectID: z.string(), requestID: z.string().uuid(),
  checkpointReport: explorationSourceSchema.optional(), checkpointRevision: z.number().int().positive().optional() }).strict();

/** Owned reviews/target collection. Small durable per-request grants, no history
 * scan or polling copies, and never a model retry on restart. */
export class BrowserSpecificationExploration {
  private work = new Map<string, { controller: AbortController; promise: Promise<void>; receipt: Receipt; progress: string }>();
  private closing = false;
  constructor(private store: ProjectStore, readonly root: string, private adapter?: ExplorationAdapter,
    private readonly readReceipt: (path: string) => Promise<unknown> = readExplorationArtifact) {}
  active(projectID: string) { return this.work.has(projectID); }
  view(projectID: string) {
    const work = this.work.get(projectID);
    return work ? { requestID: work.receipt.requestID, progress: work.progress, purpose: work.receipt.format !== 1 ? "design" : "review" } : null;
  }
  private headPath(projectID: string) { return join(this.root, "design-heads", `${z.string().uuid().parse(projectID)}.json`); }
  private async head(projectID: string) {
    try {
      const head = designHeadSchema.parse(await readExplorationArtifact(this.headPath(projectID)));
      if (head.projectID !== projectID) throw new Error("Design head belongs to another project.");
      return head;
    } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw error; }
  }
  private async saveHead(head: z.infer<typeof designHeadSchema>) {
    await mkdir(join(this.root, "design-heads"), { recursive: true });
    const path = this.headPath(head.projectID);
    await writeFile(`${path}.tmp`, JSON.stringify(head)); await rename(`${path}.tmp`, path);
  }
  async latestDesign(projectID: string) {
    const head = await this.head(projectID);
    return head ? this.status(projectID, head.requestID) : null;
  }
  /** Progress reads the head and small receipt only, not report bodies, tool
   * archives or the growing run directory. Compatible old grants need no replay. */
  async designProgress(projectID: string): Promise<DesignProgressSummary | null> {
    const owner = this.work.get(projectID);
    const head = owner && owner.receipt.format !== 1 ? { requestID: owner.receipt.requestID } : await this.head(projectID);
    if (!head) return null;
    const read = async () => receiptSchema.parse(await this.readReceipt(this.receiptPath(head.requestID)));
    let receipt = owner?.receipt.requestID === head.requestID ? owner.receipt : await read();
    if (receipt.projectID !== projectID || receipt.format === 1) throw new Error("Design progress receipt does not match this project.");
    if (!this.work.has(projectID) && receipt.status === "accepted") receipt = await read();
    if (receipt.projectID !== projectID || receipt.format === 1) throw new Error("Design progress receipt does not match this project.");
    const active = this.work.get(projectID)?.receipt.requestID === receipt.requestID;
    return { projectID, requestID: receipt.requestID, revision: receipt.revision, active,
      status: active ? "running" : receipt.status === "accepted" ? "interrupted" : receipt.status === "failed" ? "failed" : "finished",
      publishedQuestions: receipt.publication?.questionIDs.length ?? null,
      ...(receipt.format === 3 ? { collection: { startedAt: receipt.collection.startedAt,
        reviewsStarted: receipt.collection.rounds.length, draftedQuestions: receipt.collection.found,
        questionTarget: receipt.collection.questionTarget, pendingAtStart: receipt.collection.pendingAtStart,
        ...(receipt.collection.stopReason ? { stopReason: receipt.collection.stopReason } : {}) } } : {}) };
  }
  async startDesign(projectID: string, raw: unknown) {
    const input = designStartSchema.parse(raw);
    // Repeated UUIDs are resolved before target/freshness checks, including after
    // a successful publication changed the project's revision.
    try { await access(this.receiptPath(input.requestID)); return this.status(projectID, input.requestID); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    const project = this.store.get(projectID);
    if (project.revision !== input.revision) throw new Error("Project changed. Reload before discovering questions.");
    if (project.analysisRevision === null || !project.requirements.some(r => r.status !== "rejected"))
      throw new Error("Interpret the project before whole-specification Design discovery.");
    if (input.focusEpicID && !project.epics.some(e => e.id === input.focusEpicID && !e.archived))
      throw new Error("Choose an active feature before Design discovery.");
    const pending = project.questions.filter(q => q.status === "pending" && (!input.focusEpicID || q.epicID === input.focusEpicID)).length;
    if (pending >= input.questionTarget) throw new Error("The selected pending-question target is already reached. Answer questions or increase the target.");
    const head = await this.head(projectID);
    if (input.previousReport && head?.checkpointRevision === project.revision && head.checkpointReport
      && input.previousReport !== head.checkpointReport)
      throw new Error("Design already has a current checkpoint. Leave the source blank to continue it without discarding paid progress.");
    const previousReport = input.previousReport ?? (head?.checkpointRevision === project.revision ? head.checkpointReport : undefined);
    const collect = input.collectionPolicy !== undefined;
    return this.start(projectID, { requestID: input.requestID, revision: input.revision, consent: true,
      ...(previousReport ? { previousReport } : {}) },
    { format: collect ? 3 : 2, maxQuestions: Math.min(5, input.questionTarget - pending), ...(input.focusEpicID ? { focusEpicID: input.focusEpicID } : {}) },
    collect ? { questionTarget: input.questionTarget, pendingAtStart: pending,
      limits: input.collectionPolicy === "single-review" ? singleDesignReviewLimits
        : input.collectionPolicy === "target-collection-v2" ? sustainedDesignCollectionLimits : designCollectionLimits } : undefined);
  }
  async publishSavedDesign(projectID: string, requestID: string) {
    if (this.active(projectID)) throw new Error("Stop the active review before recovering saved questions.");
    const receipt = receiptSchema.parse(await readExplorationArtifact(this.receiptPath(requestID)));
    if (receipt.projectID !== projectID || receipt.format === 1 || !receipt.reportID)
      throw new Error("Choose a saved Design-discovery report, not a read-only review.");
    if (receipt.format === 3) {
      const entries = [];
      for (const round of receipt.collection.rounds) {
        const report = await this.report(projectID, round.reportID);
        if (report.status !== "completed") continue;
        if (JSON.stringify(report.design) !== JSON.stringify({ ...receipt.design, maxQuestions: round.maxQuestions }))
          throw new Error("Design collection receipt and original report disagree.");
        entries.push({ reportID: round.reportID, report });
      }
      receipt.publication = this.store.publishDesignCollection(projectID, receipt.revision, entries,
        receipt.collection.questionTarget, receipt.design.focusEpicID);
      receipt.collection.found = receipt.publication.questionIDs.length;
      receipt.collection.stopReason ??= "cancelled";
      receipt.status = "finished";
      await this.save(receipt);
      return this.status(projectID, requestID);
    }
    const report = await this.report(projectID, receipt.reportID);
    if (JSON.stringify(designReportSchema.parse(report).design) !== JSON.stringify(receipt.design)) throw new Error("Design receipt and report disagree.");
    receipt.publication = this.store.publishDesignQuestions(projectID, receipt.revision, receipt.reportID, report);
    receipt.status = "finished";
    await this.save(receipt);
    await this.saveHead({ format: 1, projectID, requestID, checkpointReport: receipt.reportID, checkpointRevision: receipt.revision });
    return this.status(projectID, requestID);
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
      design: designExplorationSchema.optional(),
      proposals: z.union([explorationResponseV3Schema, explorationResponseSchema]).optional(),
      targetReview: z.object({ explanation: z.string(), outcome: z.enum(["no-finding", "finding", "blocked"]) }).passthrough().optional(),
      opportunityReviews: z.array(opportunityReviewSchema).min(1).max(3).optional(),
      tools: z.object({ calls: z.number(), outputCharacters: z.number() }).passthrough().optional(),
    }).passthrough().parse(raw);
    return { ...report, current: report.revision === this.store.projectRevision(projectID),
      checkpointAvailable: report.format === 3 && report.status === "completed" && report.pass !== undefined };
  }
  async status(projectID: string, requestID: string) {
    const owner = this.work.get(projectID);
    if (owner?.receipt.requestID === requestID) return { ...owner.receipt,
      purpose: owner.receipt.format !== 1 ? "design" : "review", active: true, progress: owner.progress,
      interrupted: false, report: undefined };
    let receipt = receiptSchema.parse(await this.readReceipt(this.receiptPath(requestID)));
    if (receipt.projectID !== projectID) throw new Error("Review request belongs to another project.");
    let work = this.work.get(projectID);
    let active = work?.receipt.requestID === requestID;
    // A stream can have opened the accepted receipt just before final atomic
    // replacement and owner release. Re-read once before declaring interruption;
    // this is a bounded local read, never a model retry or archive scan.
    if (!active && receipt.status === "accepted") {
      receipt = receiptSchema.parse(await this.readReceipt(this.receiptPath(requestID)));
      if (receipt.projectID !== projectID) throw new Error("Review request belongs to another project.");
      work = this.work.get(projectID); active = work?.receipt.requestID === requestID;
    }
    return { ...receipt, purpose: receipt.format !== 1 ? "design" : "review", active, progress: active ? work?.progress : undefined,
      interrupted: !active && receipt.status === "accepted",
      report: receipt.reportID ? await this.report(projectID, receipt.reportID) : undefined };
  }
  async start(projectID: string, raw: unknown, design?: DesignExploration, collection?: {
    questionTarget: number; pendingAtStart: number;
    limits: { maxRounds: 1 | 50; maxEmptyRounds?: 3; durationMs: number };
  }) {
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
    if (design?.format === 3 && !collection) throw new Error("Target discovery requires its original collection grant.");
    const receipt: Receipt = collection ? designCollectionReceiptSchema.parse({
      format: 3, projectID, requestID: input.requestID, revision: input.revision, status: "accepted", design,
      ...(input.previousReport ? { previousReport: input.previousReport } : {}),
      collection: { format: 1, ...collection, startedAt: new Date().toISOString(), rounds: [], found: 0 },
    }) : design ? { format: 2, projectID, requestID: input.requestID, revision: input.revision, status: "accepted", design,
      ...(input.previousReport ? { previousReport: input.previousReport } : {}) }
      : { format: 1, projectID, requestID: input.requestID, revision: input.revision, status: "accepted" };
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
        const oldHead = design ? await this.head(projectID) : undefined;
        if (design) await this.saveHead({ ...oldHead, format: 1, projectID, requestID: input.requestID });
        const prior = input.previousReport ? await this.report(projectID, input.previousReport) : undefined;
        let previousPass = prior ? continuationFromReport(prior) : undefined;
        if (design && design.format >= 2 && previousPass && prior && input.previousReport)
          previousPass = importLegacyOpportunityTopics(previousPass, prior, input.previousReport);
        if (design && input.previousReport && previousPass?.revision === project.revision)
          await this.saveHead({ format: 1, projectID, requestID: input.requestID,
            checkpointReport: input.previousReport, checkpointRevision: previousPass.revision });
        if (receipt.format === 3) {
          await collectDesignQuestions({ store: this.store, project, root: this.root, receipt, signal: controller.signal,
            previousPass, previousExport: prior ? specificationSourceFromReport(prior) ?? input.previousReport : undefined,
            adapter: this.adapter, save: () => this.save(receipt), progress: message => { work.progress = message; },
            checkpoint: reportID => this.saveHead({ format: 1, projectID, requestID: input.requestID,
              checkpointReport: reportID, checkpointRevision: project.revision }) });
          receipt.status = "finished";
          return;
        }
        const result = await runSpecificationExploration({ project, currentRevision: () => this.store.projectRevision(projectID),
          outputRoot: this.root, allowInference: true, signal: controller.signal, scenarioPass: true, design,
          previousPass, previousExport: prior ? specificationSourceFromReport(prior) ?? input.previousReport : undefined,
          target: input.target, onArtifact: async reportID => { receipt.reportID = reportID; await this.save(receipt); },
          onProgress: message => { work.progress = message; } }, this.adapter);
        if (design && result.report.status === "completed" && !controller.signal.aborted) {
          const publication = this.store.publishDesignQuestions(projectID, project.revision, basename(result.directory), result.report);
          if (receipt.format === 2) receipt.publication = publication;
          await this.saveHead({ format: 1, projectID, requestID: input.requestID,
            checkpointReport: basename(result.directory), checkpointRevision: project.revision });
        }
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
