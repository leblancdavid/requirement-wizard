import { basename } from "node:path";
import type { Project } from "../core/model.js";
import { designQuestions } from "../core/design-exploration.js";
import type { DesignCollectionReceipt } from "../core/design-collection.js";
import type { ExplorationAdapter } from "../runtime/specification-exploration.js";
import type { ProjectStore } from "../storage/store.js";
import { continuationFromReport } from "../storage/exploration-artifacts.js";
import { ExplorationPreparation, runSpecificationExploration } from "./specification-exploration.js";
import { safeMessage } from "../runtime/contract.js";

/** One durable, explicitly authorized collection. No failed-call retry, no restart
 * dispatch, one frozen projection/export, and at most one project publication. */
export async function collectDesignQuestions(options: {
  store: ProjectStore; project: Project; root: string; receipt: DesignCollectionReceipt; signal: AbortSignal;
  previousPass?: unknown; previousExport?: string; adapter?: ExplorationAdapter;
  save: () => Promise<void>; progress: (message: string) => void;
  checkpoint: (reportID: string) => Promise<void>;
}) {
  const { project, receipt, store } = options, state = receipt.collection, started = performance.now();
  const signal = AbortSignal.any([options.signal, AbortSignal.timeout(state.limits.durationMs)]);
  const completed: Array<{ reportID: string; report: unknown }> = [];
  const drafted: string[] = [];
  let previousPass = options.previousPass, previousExport = options.previousExport, empty = 0;
  const progress = (message: string) => options.progress(`${state.pendingAtStart + state.found} of ${state.questionTarget} questions ready. ${message}`);
  try {
    const preparation = new ExplorationPreparation(project);
    for (let round = 0; round < state.limits.maxRounds; round++) {
      signal.throwIfAborted();
      if (store.projectRevision(project.id) !== project.revision) { state.stopReason = "stale"; break; }
      const remaining = state.questionTarget - state.pendingAtStart - state.found;
      if (remaining <= 0) { state.stopReason = "target-reached"; break; }
      const design = { ...receipt.design, maxQuestions: Math.min(5, remaining) };
      progress(`Looking in new areas (review ${round + 1})…`);
      const result = await runSpecificationExploration({ project, preparation, priorQuestions: drafted,
        currentRevision: () => store.projectRevision(project.id), outputRoot: options.root, allowInference: true, signal,
        scenarioPass: true, design, previousPass, previousExport,
        onArtifact: async reportID => {
          receipt.reportID = reportID; state.rounds.push({ reportID, maxQuestions: design.maxQuestions });
          await options.save(); // Original reservation is durable BEFORE adapter dispatch.
        }, onProgress: progress }, options.adapter);
      if (result.report.status !== "completed") {
        state.stopReason = result.report.status === "stale" ? "stale"
          : signal.aborted ? options.signal.aborted ? "cancelled" : "time-limit" : "failed";
        receipt.diagnostic = safeMessage(String(result.report.diagnostic ?? "Question review did not complete."));
        break;
      }
      const reportID = basename(result.directory);
      const questions = designQuestions(project, reportID, result.report, preparation.workspace);
      completed.push({ reportID, report: result.report });
      drafted.push(...questions.map(q => q.text)); state.found += questions.length;
      empty = questions.length ? 0 : empty + 1;
      previousPass = continuationFromReport(result.report);
      previousExport = String(result.report.specificationSource);
      await options.checkpoint(reportID);
      await options.save();
      if (state.pendingAtStart + state.found >= state.questionTarget) { state.stopReason = "target-reached"; break; }
      if (state.limits.maxEmptyRounds !== undefined && empty >= state.limits.maxEmptyRounds) {
        state.stopReason = "no-progress"; break;
      }
    }
    state.stopReason ??= "round-limit";
  } catch (error) {
    state.stopReason = signal.aborted ? options.signal.aborted ? "cancelled" : "time-limit"
      : /memory is full|inventory is full/.test(error instanceof Error ? error.message : "") ? "exhausted" : "failed";
    receipt.diagnostic = safeMessage(error instanceof Error ? error.message : "Question collection failed.");
  }
  // Stop retains valid completed work; a human edit still rejects ALL stale writes.
  if (store.projectRevision(project.id) === project.revision) {
    receipt.publication = store.publishDesignCollection(project.id, project.revision, completed, state.questionTarget, receipt.design.focusEpicID);
  } else state.stopReason = "stale";
  state.elapsedMs = performance.now() - started;
  progress(state.stopReason === "target-reached" ? "Question target reached." : "Search stopped; saved results are retained.");
}
