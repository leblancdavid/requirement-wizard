import { parentPort, workerData } from "node:worker_threads";
import { prepareExactEpicChecks } from "../core/epic-change-impact.js";

// Pure CPU only. No store, credentials, server, model call or publication access.
const { previous, current, job, review } = workerData as {
  previous: Parameters<typeof prepareExactEpicChecks>[0]; current: Parameters<typeof prepareExactEpicChecks>[1];
  job: Parameters<typeof prepareExactEpicChecks>[2]; review: Parameters<typeof prepareExactEpicChecks>[3];
};
parentPort!.postMessage(prepareExactEpicChecks(previous, current, job, review));
