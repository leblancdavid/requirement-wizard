import { parseArgs } from "node:util";
import { basename, dirname, join, relative, resolve } from "node:path";
import { defaultDataDirectory } from "../storage/paths.js";
import { openExplorationSnapshot } from "../storage/specification-exploration.js";
import { runSpecificationExploration } from "../service/specification-exploration.js";
import { safeMessage } from "../runtime/contract.js";
import { continuationFromReport, prepareExplorationReview, readExplorationArtifact, specificationSourceFromReport } from "../storage/exploration-artifacts.js";
import { repairDigest, validateExplorationRepair } from "../core/exploration-repair.js";

const help = `Whole-specification discovery experiment (not normal discovery).
Exploration is read-only. Separate repair approval can write reviewed requirements.

npm run experiment:discovery -- --project <id> --expected-revision <n> [--data-dir <directory>]
  [--allow-inference] [--scenario-pass [--continue-from <completed-report.json> [--fresh-export]]]
  [--include-report <earlier-completed-report.json>] (repeat up to five, scenario mode)
  [--target-scenario <target.json>] (concrete request; no broad category credit)
  OR --review-report <completed-report.json> --finding <one-based-conflict-number>
  OR --repair <edited-repair.json> [--approve-repair <preview-digest>]

Default: exports a frozen Markdown specification and prompt with ZERO model calls.
--allow-inference explicitly submits one OpenCode prompt using the saved model.
Tool-driven exploration may use multiple model steps/allowance. Hard limits:
60 read/search/list calls, 750,000 returned characters, 5 minutes including startup.
Large originals are read in pages; every page must be read before citing that record.
Fresh runs use compact feature/status catalogs and classify recorded-decision mismatches
as proposed specification repairs, not another request to answer the same choice.
--scenario-pass assigns two feature/scenario pairs; --continue-from advances a completed
same-snapshot checkpoint without replaying its model call. No-finding is not completeness.
--target-scenario reads a bounded explicit request and pins its required originals.
It can continue the same checkpoint without reassigning or completing broad categories.
Repeated saved targets stop before another model call; no automatic retries.
Continuation reuses/validates its original export. --fresh-export explicitly creates a
new copy instead, preserving checkpoint progress and leaving old evidence unchanged.
--review-report saves current originals and an editable repair template, without inference.
--repair previews exact wording/digest; ONLY --approve-repair permits an atomic store write
and normal forward migrations. Every other mode opens the project read-only.
Ctrl+C cancels. No automatic retry, publication or paid-call recovery.
Only OpenCode model selections support inference; direct selections are never rerouted.
Results are private, UNVERIFIED proposals under <data-dir>/experiments/spec-exploration-*.
Current requirements, original sources, questions/options/answers, features, research
and refinements are exported, not full revision/job archives, credentials or code.
Use the same data directory as the app. Nothing is added to the question queue.`;

async function main() {
  const { values, positionals } = parseArgs({ options: {
    help: { type: "boolean" }, project: { type: "string" }, "expected-revision": { type: "string" },
    "data-dir": { type: "string" }, "allow-inference": { type: "boolean" },
    "scenario-pass": { type: "boolean" }, "continue-from": { type: "string" },
    "fresh-export": { type: "boolean" },
    "include-report": { type: "string", multiple: true },
    "target-scenario": { type: "string" },
    "review-report": { type: "string" }, finding: { type: "string" },
    repair: { type: "string" }, "approve-repair": { type: "string" },
  }, allowPositionals: true });
  if (values.help || !process.argv.slice(2).length) { console.log(help); return; }
  const revision = Number(values["expected-revision"]);
  if (positionals.length || !values.project || !Number.isSafeInteger(revision) || revision < 1) throw new Error("Supply --project and a positive --expected-revision. See --help.");
  const data = resolve(values["data-dir"] ?? defaultDataDirectory());
  if (values["approve-repair"] && !values.repair || values.finding && !values["review-report"]
    || values["continue-from"] && !values["scenario-pass"] && !values["target-scenario"] || values["fresh-export"] && !values["continue-from"]) throw new Error("Invalid mode options. See --help.");
  const reviewMode = !!values["review-report"], repairMode = !!values.repair;
  if (reviewMode && repairMode || (reviewMode || repairMode) && (values["allow-inference"] || values["scenario-pass"] || values["continue-from"] || values["target-scenario"]))
    throw new Error("Review, repair and inference modes are separate. See --help.");
  if (values["include-report"]?.length && (!values["scenario-pass"] && !values["target-scenario"] || values["include-report"].length > 5))
    throw new Error("Include at most five explicit reports in scenario-pass mode.");
  const snapshot = openExplorationSnapshot(join(data, "projects.sqlite"), values.project, revision);
  const controller = new AbortController(), cancel = () => controller.abort();
  process.once("SIGINT", cancel);
  try {
    if (reviewMode) {
      if (!values.finding || !/^[1-9]\d*$/.test(values.finding)) throw new Error("Supply a one-based --finding number.");
      const directory = await prepareExplorationReview(snapshot.project, await readExplorationArtifact(resolve(values["review-report"]!)),
        Number(values.finding) - 1, join(data, "experiments"));
      console.log(JSON.stringify({ directory, status: "awaiting-human-wording", modelCalls: 0, proposalsApplied: 0 }, null, 2));
      return;
    }
    if (repairMode) {
      const repair = validateExplorationRepair(snapshot.project, await readExplorationArtifact(resolve(values.repair!)));
      const digest = repairDigest(repair);
      if (!values["approve-repair"]) {
        console.log(JSON.stringify({ status: "preview-only", digest, repair, modelCalls: 0, proposalsApplied: 0 }, null, 2)); return;
      }
      if (values["approve-repair"] !== digest) throw new Error("Approval digest differs from the exact reviewed repair.");
      // Only the explicit approval mode can initialize the normal writable store.
      const { ProjectStore } = await import("../storage/store.js");
      const store = new ProjectStore(join(data, "projects.sqlite"));
      try {
        const project = store.reviewExplorationRepair(values.project, revision, repair);
        console.log(JSON.stringify({ status: "applied", projectID: project.id, revision: project.revision, digest, modelCalls: 0 }, null, 2));
      } finally { store.close(); }
      return;
    }
    const previousReport = values["continue-from"] ? await readExplorationArtifact(resolve(values["continue-from"])) : undefined;
    const previousPass = previousReport ? continuationFromReport(previousReport) : undefined;
    const previousDirectory = values["continue-from"] ? dirname(resolve(values["continue-from"])) : undefined;
    const previousExport = !values["fresh-export"] && previousDirectory && relative(join(data, "experiments"), previousDirectory) === basename(previousDirectory)
      ? specificationSourceFromReport(previousReport) ?? basename(previousDirectory) : undefined;
    const includedReports = [];
    for (const path of values["include-report"] ?? []) includedReports.push({
      name: basename(dirname(resolve(path))), report: await readExplorationArtifact(resolve(path)),
    });
    const target = values["target-scenario"] ? await readExplorationArtifact(resolve(values["target-scenario"])) : undefined;
    if (values["allow-inference"]) console.error("This experiment sends the specification to the saved OpenCode model and consumes allowance. Ctrl+C cancels.");
    const result = await runSpecificationExploration({ project: snapshot.project, currentRevision: snapshot.revision,
      outputRoot: join(data, "experiments"), allowInference: !!values["allow-inference"],
      signal: controller.signal, onProgress: message => console.error(message),
      scenarioPass: !!values["scenario-pass"], previousPass, previousExport, includedReports, target });
    console.log(JSON.stringify({ directory: result.directory, ...result.report }, null, 2));
    if (!["exported", "completed"].includes(String(result.report.status))) process.exitCode = 1;
  } finally { process.removeListener("SIGINT", cancel); snapshot.close(); }
}
main().catch(error => { console.error(`Experiment/review failed: ${safeMessage(error instanceof Error ? error.message : "Unknown failure")}\nNo automatic retry or model rerouting. Check --help, data directory and current revision.`); process.exitCode = 1; });
