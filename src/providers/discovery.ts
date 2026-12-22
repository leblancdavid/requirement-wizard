import { z } from "zod";
import type { DiscoveryAdapter, DiscoveryOptions } from "../service/discovery.js";
import type { Project, QuestionHelpRequest } from "../core/model.js";
import { discoveryPrompt, questionHelpPrompt, scanPrompt } from "../runtime/discovery.js";
import { ConnectionManager, connectionError } from "./connections.js";
import { generate, ProviderError, providerStage } from "./chatgpt.js";
import { verifyDefinitionReviewScopeContext } from "../core/definition-review-scope.js";
import { verifyDefinitionMixedReviewContext } from "../core/definition-mixed-review.js";
import {needsJointInputAdmission,needsVerificationAdmission,JointInputCapacityError} from "../runtime/input-capacity.js";

/** Explicit selection dispatch: a disconnected direct account never falls back to OpenCode. */
export class ConnectedDiscovery implements DiscoveryAdapter {
  get parallelVerification() { return this.legacy.parallelVerification; }
  beginAction(signal: AbortSignal) { return this.legacy.beginAction?.(signal) ?? (async () => {}); }
  async close() { await this.legacy.close?.(); }
  async recoverAnswerGroup(project: Project, options: Parameters<NonNullable<DiscoveryAdapter["recoverAnswerGroup"]>>[1]) {
    if (project.model.connectionID || !this.legacy.recoverAnswerGroup) throw new Error("Completed-reply recovery is unavailable for this selection. No model request was made.");
    return this.legacy.recoverAnswerGroup(project, options);
  }
  constructor(private readonly connections: ConnectionManager, private readonly legacy: DiscoveryAdapter, private readonly request: typeof fetch = fetch) {}
  analyze(project: Project, options: DiscoveryOptions) {
    if (options.context.manifest.organizationCheck && (options.scan || options.research)) throw new ProviderError("Organization checks cannot use scan or research profiles.");
    if (options.context.manifest.answerGroupStage && (options.scan || options.research)) throw new ProviderError("Shared answers cannot use scan or research profiles.");
    if ((options.context.manifest.definitionChangeReview || options.context.manifest.definitionChangeGroupReview) && (options.scan || options.research)) throw new ProviderError("Change review cannot use a scan or research profile.");
    if (options.context.manifest.definitionMixedReview) {
      if (options.scan || options.research) throw new ProviderError("Mixed consistency cannot use a scan or research profile.");
      verifyDefinitionMixedReviewContext(project, options.context);
    }
    if (options.context.manifest.definitionScopeReview) {
      if (options.scan || options.research) throw new ProviderError("Scoped review cannot use a scan or research profile.");
      verifyDefinitionReviewScopeContext(project, options.context);
    }
    if (!project.model.connectionID) return this.legacy.analyze(project, options);
    if (needsVerificationAdmission(options.context)) throw new ProviderError("Large saved-answer checks require the original capacity-checked OpenCode model.");
    if(needsJointInputAdmission(options.context))throw new JointInputCapacityError("larger joint packets are not qualified for the selected direct-provider route.");
    if (options.research) throw new ProviderError("Direct ChatGPT research is not available yet. Turn off targeted research in Settings before exploring.");
    return this.direct(project, options, options.scan ? scanPrompt(project, options.context) : discoveryPrompt(project, options.context, false));
  }
  clarify(project: Project, request: QuestionHelpRequest, options: DiscoveryOptions) {
    if (options.context.manifest.answerGroupStage) throw new ProviderError("Shared answers cannot use question help.");
    if (options.context.manifest.definitionChangeReview || options.context.manifest.definitionChangeGroupReview) throw new ProviderError("Change review cannot use a question-help profile.");
    if (options.context.manifest.definitionMixedReview) throw new ProviderError("Mixed consistency cannot use a question-help profile.");
    if (options.context.manifest.definitionScopeReview) throw new ProviderError("Scoped review cannot use a question-help profile.");
    if (!project.model.connectionID) {
      if (!this.legacy.clarify) throw new ProviderError("Question help is unavailable for this connection.");
      return this.legacy.clarify(project, request, options);
    }
    return this.direct(project, options, questionHelpPrompt(project, request, options.context));
  }
  private async direct(project: Project, options: DiscoveryOptions, prompt: string): Promise<unknown> {
    try {
      if (project.model.providerID !== "openai") throw new ProviderError("Select an OpenAI model for this ChatGPT connection.");
      options.onProgress("Generating with your connected ChatGPT plan…");
      return await this.connections.withAccount(project.model.connectionID!, async (account, signal) => {
        options.onProgress("Checking the selected ChatGPT model and requesting a response…");
        const result = await generate(account, project.model.modelID, "You are Reqwizit's requirements assistant. Follow the supplied task and JSON schema. Do not use tools.", prompt, signal, this.request,
          options.context.manifest.organizationCheck || options.context.manifest.answerGroupStage || options.context.manifest.definitionChangeReview || options.context.manifest.definitionChangeGroupReview || options.context.manifest.definitionScopeReview || options.context.manifest.definitionMixedReview ? { policy: "scoped-no-tools-v1" } : undefined);
        signal.throwIfAborted();
        options.onProgress("Response received; checking the returned output…");
        const usage = z.object({ input_tokens: z.number().nonnegative(), output_tokens: z.number().nonnegative(),
          output_tokens_details: z.object({ reasoning_tokens: z.number().nonnegative() }).optional() }).safeParse(result.response.usage);
        options.onTelemetry({ actualModel: { providerID: "openai", modelID: result.response.model }, runtimeReportedCost: null,
          usage: usage.success ? { input: usage.data.input_tokens, output: usage.data.output_tokens, reasoning: usage.data.output_tokens_details?.reasoning_tokens ?? 0 } : null });
        options.onResearch([]);
        return providerStage("output JSON", signal, async () => JSON.parse(result.text) as unknown);
      }, options.signal, options.scan ? 900_000 : 300_000);
    } catch (error) { throw new ProviderError(connectionError(error)); }
  }
}
