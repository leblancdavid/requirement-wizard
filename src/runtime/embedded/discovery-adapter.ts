import type { DiscoveryAdapter, DiscoveryOptions } from "../../service/discovery.js";
import type { Project } from "../../core/model.js";
import { discoveryPrompt } from "../discovery.js";
import { needsJointInputAdmission, needsVerificationAdmission } from "../input-capacity.js";
import { startEmbeddedDiscoveryHelper } from "./discovery-client.js";
import { timeRuntimePhase } from "../timings.js";

type Start = typeof startEmbeddedDiscoveryHelper;
type Options = Parameters<Start>[0] & { connection: string; variant?: string };

/** Developer-selected, no-fallback route. Not installed as the default adapter
 * and never infers permission from an existing ChatGPT login. */
export class EmbeddedDiscoveryAdapter implements DiscoveryAdapter {
  private starting?: ReturnType<Start>; private closing = false; private busy = false;
  private closePromise?: Promise<void>;
  constructor(private readonly options: Options, private readonly start: Start = startEmbeddedDiscoveryHelper) {}
  async analyze(project: Project, options: DiscoveryOptions): Promise<unknown> {
    options.signal.throwIfAborted();
    if (this.closing || this.busy) throw new Error("Embedded discovery pilot is busy or closing; no fallback was attempted.");
    if (project.model.providerID !== "openai" || project.model.connectionID || options.research || options.scan || needsJointInputAdmission(options.context) || needsVerificationAdmission(options.context))
      throw new Error("Embedded discovery pilot requires an explicit OpenCode-style OpenAI selection, no scan/research and ordinary bounded input. No fallback was attempted.");
    const prompt = discoveryPrompt(project, options.context, false);
    this.busy = true;
    try {
      options.onProgress("Starting or reusing the explicitly selected embedded SDK helper…");
      this.starting ??= this.start(this.options);
      const helper = await timeRuntimePhase("startup", () => this.starting!);
      options.signal.throwIfAborted();
      const task = { model: { providerID: "openai" as const, modelID: project.model.modelID, ...(this.options.variant ? { variant: this.options.variant } : {}) },
        connection: this.options.connection, prompt };
      const prepared = await helper.prepare(task, options.signal);
      options.signal.throwIfAborted();
      // The service callback synchronously commits the job/session association.
      // Failure or cancellation here cannot cross the inference boundary.
      await options.onSession(prepared.session);
      options.signal.throwIfAborted();
      options.onProgress("Requesting JSON-only discovery through the embedded SDK…");
      const result = await timeRuntimePhase("completionWait", () => helper.generate({
        ...task, session: prepared.session,
      }, options.signal));
      options.signal.throwIfAborted();
      options.onTelemetry({ actualModel: { providerID: result.model.providerID, modelID: result.model.modelID },
        runtimeReportedCost: null, usage: null });
      options.onResearch([]);
      return JSON.parse(result.text) as unknown;
    } catch (error) {
      this.closing = true; await this.close().catch(() => {});
      throw error;
    } finally { this.busy = false; }
  }
  async recoverAnswerGroup(project: Project, options: Parameters<NonNullable<DiscoveryAdapter["recoverAnswerGroup"]>>[1]) {
    options.signal.throwIfAborted();
    if (this.busy || project.model.providerID !== "openai" || project.model.connectionID || needsJointInputAdmission(options.context) || needsVerificationAdmission(options.context))
      throw new Error("Embedded SDK recovery selection is unsupported or busy. No fallback was attempted.");
    this.busy = true;
    let helper: Awaited<ReturnType<Start>> | undefined;
    try {
      // Release any inference helper before obtaining the same exclusive store.
      await this.close();
      helper = await this.start({ ...this.options, mode: "recover", inferenceConsent: false, signal: options.signal });
      const result = await helper.recover({ session: options.sessionID,
        model: { providerID: "openai", modelID: project.model.modelID, ...(this.options.variant ? { variant: this.options.variant } : {}) },
        connection: this.options.connection, prompt: discoveryPrompt(project, options.context, false) }, options.signal);
      return { response: JSON.parse(result.text) as unknown, promptKey: result.promptKey, messageKey: result.messageKey };
    } finally { try { await helper?.close(); } finally { this.busy = false; } }
  }
  close() {
    this.closing = true;
    return this.closePromise ??= (async () => {
      if (this.starting) await (await this.starting).close();
    })();
  }
}
