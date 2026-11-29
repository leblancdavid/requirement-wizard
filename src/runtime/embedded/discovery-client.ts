import { readFile, realpath } from "node:fs/promises";
import { join } from "node:path";
import { acquireHelperState, readableHelperAuthStateSchema, helperStateFile } from "./state.js";
import { resolveHelperBundle } from "./bundle.js";
import { connectHelperTransport, validateHelperDeadlines, type HelperDeadlines, type HelperLaunch } from "./transport.js";
import { discoveryRequestSchema, discoveryReplySchema, discoveryFrameAllowed, nativeDiscoverySession, type DiscoveryData, type DiscoveryCommand, type DiscoveryGeneration, type DiscoveryPreparation } from "./discovery-protocol.js";
import { nativeAuthID } from "./auth-protocol.js";
import { discoveryDigest } from "./discovery-journal.js";

export async function startEmbeddedDiscoveryHelper(options: HelperDeadlines & { bundleDirectory: string; dataDirectory: string; workspace: string;
  credentialStorageConsent: true; inferenceConsent: boolean; mode?: "generate" | "recover" }, createChild?: HelperLaunch, protect?: (directory: string, initialize: boolean) => Promise<void>) {
  validateHelperDeadlines(options);
  const mode = options.mode ?? "generate";
  if (options.credentialStorageConsent !== true || (mode === "generate" ? options.inferenceConsent !== true : options.inferenceConsent !== false))
    throw new Error("SDK storage and discovery inference require explicit separate consent; recovery must disable inference.");
  const bundle = await resolveHelperBundle(options.bundleDirectory, "discovery-no-tools-v2");
  // No creation/adoption/conversion of credential state. Use the existing explicit
  // SDK auth profile in place, under its same exclusive rotating-token lease.
  const root = await realpath(options.dataDirectory);
  const existing = readableHelperAuthStateSchema.parse(JSON.parse(await readFile(join(root, helperStateFile), "utf8")));
  const store = await acquireHelperState(root, options.workspace, "chatgpt-auth-v1", protect);
  if (existing.storeID !== store.state.storeID) { await store.release(); throw new Error("Embedded SDK store identity changed."); }
  const transport = await connectHelperTransport<DiscoveryData, DiscoveryCommand>(options, { bundle, store, version: 4,
    frameAllowed: discoveryFrameAllowed, stopOnRejection: true, rejectionMessage: mode === "recover"
      ? "Recovery made no model request and did not replay the saved attempt."
      : "The inference attempt may have been accepted. No automatic retry or fallback was made.",
    initialize: { op: "initialize", storeID: store.state.storeID, workspace: store.state.workspace, credentialStorageConsent: true, inferenceConsent: options.inferenceConsent, mode },
    parseRequest: value => discoveryRequestSchema.parse(value), parseReply: value => discoveryReplySchema.parse(value),
    validateData: data => {
      if (data.kind === "ready" && data.storeID !== store.state.storeID) throw new Error("scope");
      if (data.kind === "generated" || data.kind === "prepared") nativeDiscoverySession(store.state.storeID, data.session);
    },
  }, createChild);
  return {
    storeID: store.state.storeID,
    health: (signal?: AbortSignal) => transport.request({ op: "health" }, "health", signal),
    catalog: async (signal: AbortSignal) => {
      if (mode !== "generate") throw new Error("Recovery-only helper cannot inspect provider catalogs.");
      return transport.request({ op: "catalog" }, "catalog", signal);
    },
    prepare: async (input: Omit<DiscoveryPreparation, "op">, signal: AbortSignal) => {
      if (mode !== "generate") throw new Error("Recovery-only helper cannot prepare inference.");
      nativeAuthID(input.connection, store.state.storeID, "connection");
      const data = await transport.request({ op: "prepare", ...input }, "prepared", signal);
      if (data.kind !== "prepared" || JSON.stringify(data.model) !== JSON.stringify(input.model) || data.promptKey !== discoveryDigest(input.prompt))
        throw new Error("Embedded SDK preparation identity mismatch.");
      return data;
    },
    generate: async (input: Omit<DiscoveryGeneration, "op">, signal: AbortSignal) => {
      if (mode !== "generate") throw new Error("Recovery-only helper cannot dispatch inference.");
      nativeAuthID(input.connection, store.state.storeID, "connection");
      nativeDiscoverySession(store.state.storeID, input.session);
      const data = await transport.request({ op: "generate", ...input }, "generated", signal);
      if (data.kind !== "generated" || JSON.stringify(data.model) !== JSON.stringify(input.model) || data.session !== input.session || data.promptKey !== discoveryDigest(input.prompt))
        throw new Error("Embedded SDK returned a different task. No fallback was accepted.");
      return data;
    },
    recover: async (input: Omit<DiscoveryGeneration, "op">, signal: AbortSignal) => {
      if (mode !== "recover") throw new Error("Saved recovery requires an inference-disabled helper.");
      nativeAuthID(input.connection, store.state.storeID, "connection");
      nativeDiscoverySession(store.state.storeID, input.session);
      const data = await transport.request({ op: "recover", ...input }, "generated", signal);
      if (data.kind !== "generated" || JSON.stringify(data.model) !== JSON.stringify(input.model) || data.session !== input.session || data.promptKey !== discoveryDigest(input.prompt))
        throw new Error("Embedded SDK recovered a different task.");
      return data;
    },
    close: transport.close,
  };
}
