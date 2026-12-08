import { mkdir, mkdtemp, writeFile, rename } from "node:fs/promises";
import { writeFileSync, renameSync } from "node:fs";
import { basename, join } from "node:path";
import type { Project } from "../core/model.js";
import { explorationLimits, explorationPageCount, explorationWorkspace, validateExplorationResponse } from "../core/specification-exploration.js";
import { verifyExplorationWorkspace, writeExplorationWorkspace } from "../storage/specification-exploration.js";
import { ExplorationTools, startExplorationTools } from "../runtime/exploration-tools.js";
import { OpenCodeExploration, explorationPrompt, type ExplorationAdapter } from "../runtime/specification-exploration.js";
import { safeMessage } from "../runtime/contract.js";
import { stageExplorationLocation } from "../runtime/exploration-location.js";
import { mergeFindingReferences, planExplorationPass, scenarioResponseSchema, validateScenarioReviews } from "../core/exploration-pass.js";
import { findingsFromReport } from "../storage/exploration-artifacts.js";
import { admitExplorationTarget, prepareExplorationTarget, targetedExplorationResponseSchema, validateTargetedExploration } from "../core/exploration-target.js";
import { designExplorationSchema, designQuestions, type DesignExploration } from "../core/design-exploration.js";
import { applicationBuildIdentification } from "../runtime/build-identification.js";
import { opportunityResponseSchema, prepareOpportunityPass, planOpportunityFocus, validateOpportunityReviews } from "../core/design-opportunities.js";
import { ExplorationCatalog } from "../runtime/exploration-catalog.js";
import { wordingKey } from "../core/similarity.js";

/** Scoped to one owned collection, never startup/global state or a disk-trust cache. */
export class ExplorationPreparation {
  readonly workspace;
  readonly catalog;
  readonly projectionMs;
  artifact?: { root: string; source: string; manifestBytes: number; totalBytes: number };
  constructor(readonly project: Project) {
    const started = performance.now();
    this.workspace = explorationWorkspace(project, "feature-status-catalog-v3");
    this.catalog = new ExplorationCatalog(this.workspace);
    this.projectionMs = performance.now() - started;
  }
}

export type ExplorationOptions = {
  project: Project; currentRevision: () => number; outputRoot: string;
  allowInference: boolean; signal: AbortSignal; onProgress: (message: string) => void;
  scenarioPass?: boolean; previousPass?: unknown;
  previousExport?: string;
  includedReports?: Array<{ name: string; report: unknown }>;
  target?: unknown;
  onArtifact?: (reportID: string) => Promise<void>;
  design?: DesignExploration;
  preparation?: ExplorationPreparation;
  priorQuestions?: string[];
};

/** One frozen review batch: independent paid artifacts, no store mutations,
 * automatic retry, attempt resets or promotion to verified findings. */
export async function runSpecificationExploration(options: ExplorationOptions, adapter: ExplorationAdapter = new OpenCodeExploration()) {
  const started = performance.now();
  if (options.preparation && options.preparation.project !== options.project) throw new Error("Prepared exploration belongs to another frozen snapshot.");
  const workspace = options.preparation?.workspace ?? explorationWorkspace(options.project, "feature-status-catalog-v3");
  const projectionMs = performance.now() - started;
  const design = options.design ? designExplorationSchema.parse(options.design) : undefined;
  if (design && (options.target !== undefined || !options.scenarioPass)) throw new Error("Design discovery requires ordinary scenario passes, not a concrete target.");
  const scenarioMode = options.scenarioPass || options.target !== undefined;
  if (options.previousPass !== undefined && !scenarioMode) throw new Error("Continuation requires scenario-pass mode.");
  if (options.previousExport && (options.previousPass === undefined || !/^spec-exploration-[a-zA-Z0-9_-]+$/.test(options.previousExport)))
    throw new Error("Export reuse requires a same-snapshot checkpoint and an exact experiment directory name.");
  if (options.includedReports?.length && (!scenarioMode || options.includedReports.length > 5))
    throw new Error("Include at most five explicit reports in scenario-pass mode.");
  const target = options.target === undefined ? undefined : prepareExplorationTarget(options.project, workspace, options.target);
  let pass = design && design.format >= 2 ? prepareOpportunityPass(options.project, workspace, options.previousPass)
    : scenarioMode ? planExplorationPass(options.project, workspace, options.previousPass, design?.focusEpicID,
    design?.format === 1 ? new Set(options.project.requirements.filter(r => r.status !== "rejected").map(r => r.epicID)) : undefined) : undefined;
  const opportunityFocus = design && design.format >= 2 ? planOpportunityFocus(options.project, pass!, design.focusEpicID) : undefined;
  if (opportunityFocus) pass = { ...pass!, assigned: [] };
  if (target) { admitExplorationTarget(pass!, target); pass = { ...pass!, assigned: [] }; }
  for (const included of options.includedReports ?? []) pass = mergeFindingReferences(pass!,
    findingsFromReport(options.project, workspace, included.report, included.name));
  if (pass && pass.findings.length > 190) throw new Error("Finding inventory is full; no model call made and no references discarded.");
  if (pass && !target && !opportunityFocus && !pass.assigned.length) throw new Error("All scenario pairs have been explored for this snapshot; this is not completeness verification. No request made.");
  options.signal.throwIfAborted();
  if (options.currentRevision() !== workspace.revision) throw new Error("Project changed before export. No model request made.");
  if (options.allowInference && options.project.model.connectionID) throw new Error("This experiment supports OpenCode selections only; the saved direct provider was not changed.");
  await mkdir(options.outputRoot, { recursive: true });
  const directory = await mkdtemp(join(options.outputRoot, "spec-exploration-"));
  const write = async (name: string, value: unknown) => {
    const path = join(directory, name);
    await writeFile(`${path}.tmp`, JSON.stringify(value, null, 2), "utf8");
    await rename(`${path}.tmp`, path);
  };
  const report: Record<string, unknown> = {
    format: workspace.format, kind: "reqwizit-specification-exploration", status: "preparing",
    projectID: workspace.projectID, revision: workspace.revision, fingerprint: workspace.fingerprint,
    selectedModel: { providerID: options.project.model.providerID, modelID: options.project.model.modelID },
    createdAt: new Date().toISOString(), limits: explorationLimits,
    export: { records: workspace.documents.filter(d => d.recordID !== undefined).length, documents: workspace.documents.length, bytes: workspace.bytes,
      pagedDocuments: workspace.documents.filter(d => explorationPageCount(d) > 1).length,
      largestDocumentPages: workspace.documents.reduce((largest, d) => Math.max(largest, explorationPageCount(d)), 1) },
    promptDispatches: 0, proposalsApplied: 0,
    ...(pass ? { specificationSource: options.previousExport ?? basename(directory) } : {}),
    ...(pass ? { pass } : {}),
    ...(target ? { target } : {}),
    ...(design ? { design, build: applicationBuildIdentification() } : {}),
    ...(opportunityFocus ? { opportunityFocus, featureReadPolicy: "audited-owner-v1" } : {}),
    preparation: { reusedProjection: !!options.preparation, projectionMs,
      initialProjectionMs: options.preparation?.projectionMs ?? projectionMs, reusedVerifiedArtifact: false },
    limitations: ["Experimental, unverified proposals only; no full-scope verification or semantic novelty guarantee.",
      "Recorded-decision mismatches are proposed specification repairs, not new human choices or permission to edit saved requirements.",
      "Usage is runtime-reported, not subscription billing. One prompt can involve multiple model steps.",
      "Current specification only; full activity archives, codebase and external research are not exported.",
      "Reports and originals can contain private project information. No automatic retention cleanup."],
  };
  await write("report.json", report);
  await options.onArtifact?.(basename(directory));
  const stop = new AbortController();
  const signal = AbortSignal.any([options.signal, stop.signal, AbortSignal.timeout(explorationLimits.durationMs)]);
  const tools = new ExplorationTools(workspace, signal, audit => {
    // Paid read progress survives interruption. Only the bounded audit is replaced.
    const path = join(directory, "tool-audit.json");
    try { writeFileSync(`${path}.tmp`, JSON.stringify(audit, null, 2)); renameSync(`${path}.tmp`, path); }
    catch (error) { stop.abort(); throw error; }
  }, () => stop.abort(), design?.format === 3, options.preparation?.catalog);
  let endpoint: Awaited<ReturnType<typeof startExplorationTools>> | undefined;
  let runtimeLocation: Awaited<ReturnType<typeof stageExplorationLocation>> | undefined;
  try {
    const artifactStarted = performance.now();
    const saved = options.preparation?.artifact;
    const reuseVerified = !!saved && options.previousExport === saved.source && options.outputRoot === saved.root;
    const artifact = reuseVerified ? saved : options.previousExport
      ? await verifyExplorationWorkspace(join(options.outputRoot, options.previousExport, "specification"), workspace, signal)
      : await writeExplorationWorkspace(join(directory, "specification"), workspace, signal);
    if (options.preparation) options.preparation.artifact = { ...artifact, root: options.outputRoot, source: options.previousExport ?? basename(directory) };
    report.preparation = { ...(report.preparation as object), artifactMs: performance.now() - artifactStarted,
      reusedVerifiedArtifact: reuseVerified };
    report.export = { ...(report.export as Record<string, number>), manifestBytes: artifact.manifestBytes, totalBytes: artifact.totalBytes,
      reused: !!options.previousExport, writtenBytes: options.previousExport ? 0 : artifact.totalBytes };
    if (options.previousExport) await write("specification-reference.json", {
      format: 1, report: options.previousExport, fingerprint: workspace.fingerprint,
      limitation: "Shared exact original export; retain its source directory. Model tools still read the immutable current in-memory workspace.",
    });
    if (target) await write("target.json", target);
    await writeFile(join(directory, "prompt.txt"), explorationPrompt(workspace, pass, target, design, opportunityFocus, options.priorQuestions), { encoding: "utf8", flag: "wx" });
    report.exportMs = performance.now() - started;
    signal.throwIfAborted();
    if (!options.allowInference) {
      report.status = "exported"; report.stale = options.currentRevision() !== workspace.revision;
    } else {
      if (options.currentRevision() !== workspace.revision) throw new Error("Project changed before inference. No request made.");
      endpoint = await startExplorationTools(tools);
      // Outside any user source worktree; only the MCP sees the frozen export.
      runtimeLocation = await stageExplorationLocation(signal);
      report.status = "running"; report.promptDispatches = "unknown-until-adapter-completes";
      await write("report.json", report);
      const modelStarted = performance.now();
      const result = await adapter.explore({
        directory: runtimeLocation.directory, model: options.project.model, workspace, endpoint, signal, ...(pass ? { pass } : {}),
        ...(target ? { target } : {}),
        ...(design ? { design } : {}),
        ...(opportunityFocus ? { opportunityFocus } : {}),
        ...(options.priorQuestions ? { priorQuestions: options.priorQuestions } : {}),
        onProgress: options.onProgress, onSession: id => {
          report.sessionID = id;
          const path = join(directory, "session.json");
          writeFileSync(path, JSON.stringify({ format: 1, sessionID: id, revision: workspace.revision }), { flag: "wx" });
        },
      });
      report.modelMs = performance.now() - modelStarted;
      report.promptDispatches = 1;
      // Preserve paid output before structural validation/freshness checks.
      await writeFile(join(directory, "response.txt"), result.text, { encoding: "utf8", flag: "wx" });
      report.usage = result.usage; report.assistantSteps = result.assistantSteps;
      signal.throwIfAborted();
      if (result.text.length > explorationLimits.responseCharacters) throw new Error("Exploration response exceeds its limit.");
      const parsed = opportunityFocus ? opportunityResponseSchema.parse(JSON.parse(result.text))
        : target ? targetedExplorationResponseSchema.parse(JSON.parse(result.text))
        : pass ? scenarioResponseSchema.parse(JSON.parse(result.text)) : undefined;
      const nextPass = opportunityFocus ? validateOpportunityReviews(options.project, pass!, opportunityFocus, tools.readIDs, parsed, basename(directory), "audited-owner-v1")
        : target ? validateTargetedExploration(options.project, pass!, target, tools.readIDs, parsed, basename(directory))
        : pass ? validateScenarioReviews(options.project, pass, tools.readIDs, parsed, basename(directory)) : undefined;
      const findings = parsed ? { summary: parsed.summary, questions: parsed.questions, conflicts: parsed.conflicts, limitations: parsed.limitations } : undefined;
      const proposals = validateExplorationResponse(options.project, workspace, tools.readIDs, parsed
        ? JSON.stringify(findings) : result.text);
      const earlier = new Set((options.priorQuestions ?? []).map(wordingKey));
      if (proposals.questions.some(question => earlier.has(wordingKey(question.text))))
        throw new Error("Design repeated a question already drafted in this collection. Paid reply retained; no retry or publication of this batch.");
      report.status = options.currentRevision() === workspace.revision ? "completed" : "stale";
      report.proposals = proposals;
      const reviews = parsed && "opportunityReviews" in parsed ? parsed.opportunityReviews
        : parsed && "targetReview" in parsed ? [parsed.targetReview]
        : parsed && "scenarioReviews" in parsed ? parsed.scenarioReviews : [];
      if (parsed && "opportunityReviews" in parsed) report.opportunityReviews = parsed.opportunityReviews;
      else if (target && parsed && "targetReview" in parsed) report.targetReview = parsed.targetReview;
      else if (parsed && "scenarioReviews" in parsed) report.scenarioReviews = parsed.scenarioReviews;
      if (nextPass && pass) report.findingSummary = { newReferences: nextPass.findings.length - pass.findings.length,
        reusedReferences: proposals.questions.length + proposals.conflicts.length - (nextPass.findings.length - pass.findings.length),
        knownReferences: new Set(reviews.flatMap(r => r.knownFindingKeys ?? [])).size };
      // Stale/failed/cancelled results never advance a current checkpoint.
      if (nextPass && report.status === "completed") {
        if (design) designQuestions(options.project, basename(directory), { ...report, pass: nextPass, tools: tools.audit }, workspace);
        report.pass = nextPass;
      }
      report.validation = "schema, complete-read citation IDs, active conflict targets/current human decision sources and normalized exact question duplicates; NOT semantic verification";
    }
  } catch (error) {
    report.status = signal.aborted ? "cancelled" : "failed";
    report.diagnostic = safeMessage(error instanceof Error ? error.message : "Exploration failed.");
  } finally {
    stop.abort();
    await endpoint?.close();
    await runtimeLocation?.close();
    report.elapsedMs = performance.now() - started;
    report.tools = tools.audit;
    await write("report.json", report);
  }
  return { directory, report };
}
