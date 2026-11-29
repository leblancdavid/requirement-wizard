import type { OpenCodeClient, SessionMessageInfo } from "@opencode/client";
import { nativeAuthID } from "./auth-protocol.js";
import { discoverySession, nativeDiscoverySession, type DiscoveryData, type DiscoveryPreparation, type DiscoveryGeneration, type DiscoveryRecovery, type DiscoveryPhase } from "./discovery-protocol.js";
import { discoveryDigest, discoveryRecord, type DiscoveryJournal, type DiscoveryRecord } from "./discovery-journal.js";

type Host = Pick<OpenCodeClient, "session" | "message" | "model" | "integration" | "credential" | "server" | "provider">;
type Policy = { arm(sessionID: string): void; disarm(): void; assertAllowed(): void };
const deny = [{ action: "*", resource: "*", effect: "deny" as const }];
function preparationPrefix(messages: SessionMessageInfo[], model: DiscoveryRecord["model"]) {
  return messages.length <= 2 && messages.every(message => message.type === "agent-switched"
    ? message.agent === "reqwizit-discovery"
    : message.type === "model-switched" && message.model.providerID === model.providerID
      && message.model.id === model.modelID && message.model.variant === model.variant)
    && new Set(messages.map(message => message.type)).size === messages.length;
}

/** Native cursors are anchors, not has-more flags: even the last nonempty
 * page has cursor.next. Follow it to an empty page, admitting at most two setup
 * records. Three pages suffice even if the native service returns one per page. */
export async function assertDiscoveryPreparationHistory(host: Pick<Host, "message">, sessionID: string, model: DiscoveryRecord["model"]) {
  const history: SessionMessageInfo[] = [], seen = new Set<string>();
  let cursor: string | undefined;
  for (let pages = 0; pages < 3; pages++) {
    const page = await host.message.list({ sessionID, ...(cursor ? { cursor } : { order: "asc" as const }), limit: 3 });
    history.push(...page.data);
    if (!preparationPrefix(history, model)) throw new Error("scope");
    const next = page.cursor.next;
    if (!next) return;
    if (!page.data.length || seen.has(next)) throw new Error("scope");
    seen.add(next); cursor = next;
  }
  throw new Error("scope");
}

/** Two-phase dispatch: prepare -> owner persists handle -> one-shot generate.
 * Read-only recovery never activates credentials, waits, interrupts or prompts. */
export class HelperDiscoveryController {
  phase: DiscoveryPhase = "catalog";
  private prompts = 0; private sessions = 0; private busy = false; private poisoned = false;
  private prepared = new Set<string>();
  constructor(private readonly host: Host, private readonly storeID: string, private readonly workspace: string,
    private readonly policy: Policy, private readonly journal: DiscoveryJournal) {}
  async health(): Promise<DiscoveryData> { await this.host.server.info(); return { kind: "health", prompts: this.prompts, sessions: this.sessions }; }
  async catalog(): Promise<Extract<DiscoveryData, { kind: "catalog" }>> {
    this.phase = "catalog";
    const listed = await this.host.model.list({ location: { directory: this.workspace } });
    const providers = await this.host.provider.list({ location: { directory: this.workspace } });
    const models = listed.data.filter(m => m.providerID === "openai");
    if (models.length > 100) throw new Error("scope");
    return { kind: "catalog", sourceModels: listed.data.length, openAIAvailable: providers.data.some(p => p.id === "openai"),
      models: models.map(m => ({ providerID: "openai", modelID: m.id, enabled: m.enabled, variants: m.variants.map(v => v.id) })) };
  }
  private enter() {
    if (this.busy || this.poisoned) throw new Error("not-ready");
    this.busy = true;
  }
  private async selection(input: DiscoveryPreparation | DiscoveryGeneration) {
    this.phase = "account-selection";
    const location = { directory: this.workspace }, id = nativeAuthID(input.connection, this.storeID, "connection");
    const { data } = await this.host.integration.get({ integrationID: "openai", location });
    if (data.id !== "openai" || data.connections.length !== 1 || data.connections[0]?.type !== "credential"
      || data.connections[0].method !== "oauth" || data.connections[0].id !== id
      || data.connections[0].status?.status === "needs_auth") throw new Error("auth-unavailable");
    await this.host.credential.activate({ credentialID: id });
    this.phase = "model-selection";
    const models = await this.host.model.list({ location });
    const selected = models.data.find(m => m.providerID === input.model.providerID && m.id === input.model.modelID && m.enabled);
    if (!selected || input.model.variant && !selected.variants.some(v => v.id === input.model.variant)) throw new Error("model-unavailable");
  }
  private async denied(sessionID: string) {
    const info = await this.host.session.get({ sessionID });
    if (info.permissions?.length !== 1 || JSON.stringify(info.permissions[0]) !== JSON.stringify(deny[0])) throw new Error("scope");
  }
  async prepare(input: DiscoveryPreparation): Promise<Extract<DiscoveryData, { kind: "prepared" }>> {
    this.enter();
    try {
      if (this.sessions >= 64) throw new Error("not-ready");
      await this.selection(input);
      this.phase = "session-preparation";
      const session = await this.host.session.create({ title: "Reqwizit SDK discovery pilot",
        location: { directory: this.workspace }, permissions: deny });
      this.sessions++;
      await this.host.session.switchAgent({ sessionID: session.id, agent: "reqwizit-discovery" });
      await this.host.session.switchModel({ sessionID: session.id, model: { providerID: input.model.providerID, id: input.model.modelID,
        ...(input.model.variant ? { variant: input.model.variant } : {}) } });
      await this.denied(session.id);
      this.phase = "dispatch-history";
      await assertDiscoveryPreparationHistory(this.host, session.id, input.model);
      const handle = discoverySession(this.storeID, session.id);
      const record = discoveryRecord(this.storeID, this.workspace, handle, input);
      await this.journal.prepare(record);
      this.prepared.add(handle);
      return { kind: "prepared", model: input.model, session: handle, promptKey: record.promptKey };
    } catch (error) { this.poisoned = true; throw error; }
    finally { this.busy = false; }
  }
  private async bound(input: DiscoveryGeneration | DiscoveryRecovery) {
    nativeAuthID(input.connection, this.storeID, "connection");
    const expected = discoveryRecord(this.storeID, this.workspace, input.session, input);
    const record = await this.journal.read(input.session);
    if (JSON.stringify(record) !== JSON.stringify(expected)) throw new Error("scope");
    return record;
  }
  async generate(input: DiscoveryGeneration): Promise<Extract<DiscoveryData, { kind: "generated" }>> {
    this.enter();
    let sessionID: string | undefined;
    let dispatchedHere = false;
    try {
      if (this.prompts >= 64) throw new Error("not-ready");
      // Only this live helper may dispatch its freshly prepared sessions.
      // Reopen is read-only even if an interrupted/power-lost claim is missing.
      if (!this.prepared.delete(input.session)) throw new Error("scope");
      this.phase = "dispatch-binding";
      const record = await this.bound(input);
      sessionID = nativeDiscoverySession(this.storeID, input.session);
      // Refuse uncertain acceptance even after a helper restart.
      if (await this.journal.dispatched(record)) throw new Error("scope");
      await this.selection(input);
      this.phase = "dispatch-permissions";
      await this.denied(sessionID);
      this.phase = "dispatch-history";
      await assertDiscoveryPreparationHistory(this.host, sessionID, record.model);
      this.policy.assertAllowed();
      this.phase = "dispatch-claim";
      await this.journal.claim(record); // durable barrier before the paid boundary
      dispatchedHere = true;
      this.phase = "dispatch";
      this.policy.arm(sessionID); this.prompts++;
      const queued = await this.host.session.prompt({ sessionID, text: input.prompt });
      this.phase = "completion";
      await this.host.session.wait({ sessionID });
      this.policy.disarm(); this.policy.assertAllowed();
      return await this.completed(record, input.prompt, queued.id);
    } catch (error) {
      this.poisoned = true;
      if (dispatchedHere && sessionID) await this.host.session.interrupt({ sessionID }, { signal: AbortSignal.timeout(3000) }).catch(() => {});
      throw error;
    } finally { this.policy.disarm(); this.busy = false; }
  }
  async recover(input: DiscoveryRecovery): Promise<Extract<DiscoveryData, { kind: "generated" }>> {
    this.enter();
    this.phase = "recovery";
    try {
      const record = await this.bound(input);
      if (!await this.journal.dispatched(record)) throw new Error("scope");
      // No wait: unfinished/failed/extra-input histories simply fail validation.
      return await this.completed(record, input.prompt);
    } finally { this.busy = false; }
  }
  private async completed(record: DiscoveryRecord, prompt: string, queuedID?: string): Promise<Extract<DiscoveryData, { kind: "generated" }>> {
    const sessionID = nativeDiscoverySession(this.storeID, record.session);
    const history: SessionMessageInfo[] = []; let cursor: string | undefined, characters = 0;
    const seen = new Set<string>();
    for (;;) {
      const page = await this.host.message.list({ sessionID, ...(cursor ? { cursor } : { order: "asc" as const }), limit: 100 });
      characters += JSON.stringify(page.data).length;
      history.push(...page.data);
      if (history.length > 1600 || characters > 2 * 1024 * 1024) throw new Error("scope");
      if (!page.cursor.next) break;
      if (seen.has(page.cursor.next)) throw new Error("scope");
      seen.add(page.cursor.next); cursor = page.cursor.next;
    }
    const userIndex = history.findIndex(message => message.type === "user");
    if (userIndex < 0 || !preparationPrefix(history.slice(0, userIndex), record.model)) throw new Error("scope");
    const first = history[userIndex], last = history.at(-1);
    if (!first || first.type !== "user" || queuedID && first.id !== queuedID || first.text !== prompt
      || first.files?.length || first.agents?.length || first.skills?.length || !last || last.type !== "idle"
      || last.outcome !== "succeeded" || history.filter(m => m.type === "idle").length !== 1) throw new Error("scope");
    const assistants = history.slice(userIndex + 1, -1);
    if (!assistants.length || assistants.some(m => m.type !== "assistant" || m.agent !== "reqwizit-discovery"
      || m.model.providerID !== record.model.providerID || m.model.id !== record.model.modelID
      || m.model.variant !== record.model.variant || m.error || !m.time.completed
      || m.content.some(p => p.type !== "text" && p.type !== "reasoning"))) throw new Error("scope");
    const response = assistants.at(-1)!;
    if (response.type !== "assistant") throw new Error("scope");
    const text = response.content.filter(p => p.type === "text").map(p => p.text).join("");
    if (!text || text.length > 128000) throw new Error("scope");
    return { kind: "generated", model: record.model, session: record.session, text, promptKey: record.promptKey,
      messageKey: discoveryDigest(JSON.stringify([response.id, text])) };
  }
}
