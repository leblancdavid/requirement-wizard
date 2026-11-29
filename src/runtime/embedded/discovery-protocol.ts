import { z } from "zod";
import { helperNodeVersion, helperSDKVersion } from "./protocol.js";

// Separate opt-in capability; neither v1 metadata nor v2 auth accepts prompts.
const envelope = { v: z.literal(4), id: z.number().int().min(1).max(10000) };
export const discoveryModelSchema = z.object({ providerID: z.literal("openai"), modelID: z.string().min(1).max(200),
  variant: z.string().min(1).max(100).optional() }).strict();
const model = discoveryModelSchema;
const task = { model, connection: z.string().min(1).max(440), prompt: z.string().min(1).max(500000) };
const session = z.string().min(1).max(440);
export const discoveryPhaseSchema = z.enum(["catalog", "account-selection", "model-selection", "session-preparation",
  "dispatch-binding", "dispatch-permissions", "dispatch-history", "dispatch-claim", "dispatch", "completion", "recovery"]);
export type DiscoveryPhase = z.infer<typeof discoveryPhaseSchema>;
export const discoveryRequestSchema = z.discriminatedUnion("op", [
  z.object({ ...envelope, op: z.literal("initialize"), storeID: z.string().uuid(), workspace: z.string().min(1).max(8192),
    credentialStorageConsent: z.literal(true), inferenceConsent: z.boolean(), mode: z.enum(["generate", "recover"]) }).strict(),
  z.object({ ...envelope, op: z.literal("health") }).strict(),
  z.object({ ...envelope, op: z.literal("catalog") }).strict(),
  z.object({ ...envelope, op: z.literal("prepare"), ...task }).strict(),
  z.object({ ...envelope, op: z.literal("generate"), ...task, session }).strict(),
  z.object({ ...envelope, op: z.literal("recover"), ...task, session }).strict(),
  z.object({ ...envelope, op: z.literal("close") }).strict(),
]).refine(value => value.op !== "initialize" || (value.mode === "recover" ? !value.inferenceConsent : value.inferenceConsent));
export const discoveryDataSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("ready"), profile: z.literal("discovery-no-tools-v2"), storeID: z.string().uuid(),
    sdkVersion: z.literal(helperSDKVersion), nodeVersion: z.literal(helperNodeVersion) }).strict(),
  z.object({ kind: z.literal("health"), prompts: z.number().int().nonnegative(), sessions: z.number().int().nonnegative() }).strict(),
  z.object({ kind: z.literal("catalog"), sourceModels: z.number().int().nonnegative(), openAIAvailable: z.boolean(), models: z.array(z.object({ providerID: z.literal("openai"),
    modelID: z.string().min(1).max(200), enabled: z.boolean(), variants: z.array(z.string().min(1).max(100)).max(40) }).strict()).max(100) }).strict(),
  z.object({ kind: z.literal("prepared"), model, session, promptKey: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
  z.object({ kind: z.literal("generated"), model, session, text: z.string().min(1).max(128000),
    promptKey: z.string().regex(/^[a-f0-9]{64}$/), messageKey: z.string().regex(/^[a-f0-9]{64}$/),
    request: z.object({ model: z.string().min(1).max(200), serviceTier: z.string().max(30).nullable(), effort: z.string().max(30).nullable(),
      requests: z.literal(1), inputKey: z.string().regex(/^[a-f0-9]{64}$/) }).strict().optional() }).strict(),
  z.object({ kind: z.literal("closed") }).strict(),
]);
export const discoveryReplySchema = z.discriminatedUnion("ok", [
  z.object({ ...envelope, ok: z.literal(true), data: discoveryDataSchema }).strict(),
  z.object({ ...envelope, ok: z.literal(false), code: z.enum(["protocol", "not-ready", "scope", "runtime-version",
    "storage-protection", "network-blocked", "model-unavailable", "auth-unavailable", "generation-failed"]),
    phase: discoveryPhaseSchema.optional() }).strict(),
]);
export type DiscoveryCommand = z.infer<typeof discoveryRequestSchema> extends infer R ? R extends { v: number; id: number } ? Omit<R, "v" | "id"> : never : never;
export type DiscoveryData = z.infer<typeof discoveryDataSchema>;
export type DiscoveryGeneration = Extract<DiscoveryCommand, { op: "generate" }>;
export type DiscoveryPreparation = Extract<DiscoveryCommand, { op: "prepare" }>;
export type DiscoveryRecovery = Extract<DiscoveryCommand, { op: "recover" }>;
export function discoveryFrameAllowed(value: unknown) {
  try { return Buffer.byteLength(JSON.stringify(value), "utf8") <= 2 * 1024 * 1024; } catch { return false; }
}
export function discoverySession(storeID: string, id: string) {
  if (!/^[a-zA-Z0-9_-]{1,256}$/.test(id)) throw new Error("scope");
  return `reqwizit-embedded-discovery:v1:${storeID}:${id}`;
}
export function nativeDiscoverySession(storeID: string, handle: string) {
  const prefix = discoverySession(storeID, "placeholder").replace(/placeholder$/, "");
  if (!handle.startsWith(prefix)) throw new Error("scope");
  const id = handle.slice(prefix.length);
  discoverySession(storeID, id);
  return id;
}
