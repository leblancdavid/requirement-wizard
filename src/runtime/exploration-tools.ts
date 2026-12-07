import { createServer } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { explorationLimits, explorationReadResult, explorationPageCount, type ExplorationWorkspace } from "../core/specification-exploration.js";
import { ExplorationCatalog } from "./exploration-catalog.js";
import { explorationKinds } from "../core/exploration-navigation.js";

export { explorationToolNames, explorationPermissions, explorationPermissionsCurrent } from "./exploration-profile.js";
const page = z.number().int().min(0).max(explorationLimits.records).default(0);
const inputs = {
  list: z.object({ offset: page }).strict(),
  search: z.object({ terms: z.array(z.string().trim().min(1).max(100)).min(1).max(8), offset: page }).strict(),
  read: z.object({ path: z.string().min(1).max(200),
    page: z.number().int().min(0).max(Math.ceil(explorationLimits.bytes / explorationLimits.documentCharacters)).default(0) }).strict(),
};
const compactRead = z.object({ path: z.string().min(1).max(200).optional(), ref: z.string().min(1).max(24).optional(),
  recordID: z.string().min(1).max(500).optional(), page: inputs.read.shape.page }).strict()
  .refine(input => [input.path, input.ref, input.recordID].filter(value => value !== undefined).length === 1, "Choose exactly one path, ref or recordID.");
export type ExplorationAudit = {
  calls: number; outputCharacters: number; searchedCharacters: number; readIDs: string[];
  navigationCharacters: number; originalCharacters: number;
  finishRequests?: number;
  searchCache?: ExplorationCatalog["metrics"];
  partialReads: Array<{ path: string; recordID: string | null; pageCount: number; readPages: number[] }>;
  events: Array<{ tool: string; path?: string; page?: number; status: "completed" | "rejected"; outputCharacters: number }>;
};

/** No filesystem APIs: tool arguments can select ONLY immutable exported documents.
 * Budgets are charged synchronously before execution, including malformed calls. */
export class ExplorationTools {
  readonly readIDs = new Set<string>();
  readonly audit: ExplorationAudit = { calls: 0, outputCharacters: 0, searchedCharacters: 0, readIDs: [], partialReads: [], events: [],
    navigationCharacters: 0, originalCharacters: 0 };
  private readonly documents;
  private readonly catalog?: ExplorationCatalog;
  private readonly readPages = new Map<string, Set<number>>();
  constructor(private readonly workspace: ExplorationWorkspace, private readonly signal: AbortSignal,
    private readonly checkpoint: (audit: ExplorationAudit) => void = () => {},
    private readonly stop: () => void = () => {}, private readonly finishReserve = false,
    catalog?: ExplorationCatalog) {
    if (![1, 2, 3].includes(workspace.format)) throw new Error("Unsupported exploration workspace format.");
    if (workspace.format === 1 && workspace.documents.some(document => explorationPageCount(document) > 1))
      throw new Error("Old single-page exports cannot be relabelled as completely read. Use a fresh format-2 export.");
    this.documents = new Map(workspace.documents.map(d => [d.path, d]));
    if (workspace.format === 3) this.catalog = catalog ?? new ExplorationCatalog(workspace);
  }
  private finish(counted = false) {
    if (!counted && this.audit.calls >= explorationLimits.toolCalls) throw new Error("Evidence allowance exhausted; final reply required.");
    const text = JSON.stringify({ status: "finish-required", remainingEvidenceCalls: 0,
      limitation: "Evidence allowance reached. Return your final JSON now using only completely read originals. Report unread comparisons as blocked/limitations. No retry or reset is authorized." });
    if (!counted) {
      this.audit.calls++;
      this.audit.events.push({ tool: "finish-required", status: "completed", outputCharacters: text.length });
    } else this.audit.events[this.audit.events.length - 1]!.outputCharacters = text.length;
    this.audit.outputCharacters += text.length;
    this.audit.navigationCharacters += text.length;
    this.audit.finishRequests = (this.audit.finishRequests ?? 0) + 1;
    return text;
  }
  call(name: string, args: unknown) {
    this.signal.throwIfAborted();
    if (this.finishReserve && (this.audit.calls >= explorationLimits.toolCalls - 4
      || this.audit.outputCharacters >= explorationLimits.outputCharacters - 100000)) {
      const text = this.finish(); this.checkpoint(this.audit); return text;
    }
    if (this.audit.calls >= explorationLimits.toolCalls) { this.stop(); throw new Error("Exploration tool budget exhausted."); }
    this.audit.calls++;
    const event: ExplorationAudit["events"][number] = { tool: name, status: "rejected", outputCharacters: 0 };
    this.audit.events.push(event);
    try {
      let result: unknown, readID: string | undefined;
      let original = false;
      let pageRead: { path: string; pages: Set<number>; pageCount: number; recordID?: string } | undefined;
      if (name === "read") {
        const input = this.catalog ? compactRead.parse(args) : inputs.read.parse(args);
        const { page } = input;
        const document = input.path !== undefined ? this.documents.get(input.path)
          : this.catalog && "ref" in input && input.ref !== undefined ? this.catalog.byRef.get(input.ref)
          : this.catalog && "recordID" in input && input.recordID !== undefined ? this.catalog.byID.get(input.recordID) : undefined;
        if (!document) throw new Error("Unknown exported Markdown path. Paths outside the frozen export are unavailable.");
        const path = document.path;
        original = document.recordID !== undefined;
        event.path = path; event.page = page;
        const pageCount = explorationPageCount(document);
        const pages = new Set(this.readPages.get(path)); pages.add(page);
        const documentComplete = pages.size === pageCount;
        if (documentComplete) readID = document.recordID;
        pageRead = { path, pages, pageCount, recordID: document.recordID };
        result = explorationReadResult(document, this.workspace.format, page, pages);
      } else if (name === "list") {
        if (this.catalog) result = this.catalog.list(args);
        else {
          const { offset } = inputs.list.parse(args);
          const selected = this.workspace.documents.slice(offset, offset + 100);
          result = { documents: selected.map(d => ({ path: d.path, recordID: d.recordID ?? null,
            ...(this.workspace.format === 2 ? { pageCount: explorationPageCount(d), characters: d.text.length } : {}) })),
            nextOffset: offset + selected.length < this.workspace.documents.length ? offset + selected.length : null,
            total: this.workspace.documents.length, limitation: "Navigation only. Read originals before citing." };
        }
      } else if (name === "search") {
        if (this.catalog) result = this.catalog.search(args, characters => { this.audit.searchedCharacters += characters; });
        else {
          const { terms, offset } = inputs.search.parse(args);
          const needles = [...new Set(terms.map(t => t.toLowerCase()))];
          const matches: Array<{ path: string; recordID: string | null; excerpt: string; pageCount?: number }> = [];
          let index = offset;
          for (; index < this.workspace.documents.length && matches.length < 8; index++) {
            const document = this.workspace.documents[index]!;
            this.audit.searchedCharacters += document.text.length;
            const lower = document.text.toLowerCase();
            if (!needles.every(term => lower.includes(term))) continue;
            const start = Math.max(0, lower.indexOf(needles[0]!) - 80);
            matches.push({ path: document.path, recordID: document.recordID ?? null, excerpt: document.text.slice(start, start + 400),
              ...(this.workspace.format === 2 ? { pageCount: explorationPageCount(document) } : {}) });
          }
          result = { matches, nextOffset: index < this.workspace.documents.length ? index : null,
            limitation: "Literal ALL-term search over full current documents. Excerpts are navigation, NOT complete evidence or a semantic judgment. Try fewer terms when empty." };
        }
      } else throw new Error("Unknown exploration tool.");
      const text = JSON.stringify(result);
      if (this.audit.outputCharacters + text.length > explorationLimits.outputCharacters) {
        if (this.finishReserve) return this.finish(true);
        this.stop(); throw new Error("Exploration output budget exhausted; no original was truncated.");
      }
      this.audit.outputCharacters += text.length;
      if (original) this.audit.originalCharacters += text.length;
      else this.audit.navigationCharacters += text.length;
      event.status = "completed"; event.outputCharacters = text.length;
      if (pageRead) {
        this.readPages.set(pageRead.path, pageRead.pages);
        // Only partially read multi-page documents need retention. Bounded by
        // the unchanged 60-call allowance, not the full document inventory.
        const partial = this.audit.partialReads.filter(read => read.path !== pageRead.path);
        if (pageRead.pages.size < pageRead.pageCount) partial.push({ path: pageRead.path,
          recordID: pageRead.recordID ?? null, pageCount: pageRead.pageCount, readPages: [...pageRead.pages].sort((a, b) => a - b) });
        this.audit.partialReads = partial;
      }
      if (readID !== undefined) { this.readIDs.add(readID); this.audit.readIDs = [...this.readIDs]; }
      return text;
    } finally {
      if (this.catalog) this.audit.searchCache = { ...this.catalog.metrics };
      this.checkpoint(this.audit);
    }
  }
}

/** Minimal stateless MCP Streamable HTTP endpoint. Loopback + per-run bearer +
 * host/origin validation; never serves disk files, credentials or saved reports. */
export async function startExplorationTools(tools: ExplorationTools) {
  const token = randomBytes(32).toString("hex");
  const server = createServer(async (request, response) => {
    const send = (status: number, body?: unknown) => {
      response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      response.end(body === undefined ? undefined : JSON.stringify(body));
    };
    const address = server.address();
    const expectedHost = typeof address === "object" && address ? `127.0.0.1:${address.port}` : "";
    const auth = Buffer.from(request.headers.authorization ?? "");
    const expected = Buffer.from(`Bearer ${token}`);
    if (request.headers.host !== expectedHost || request.headers.origin || request.url !== "/mcp"
      || auth.length !== expected.length || !timingSafeEqual(auth, expected)) { send(403); return; }
    if (request.method !== "POST") { send(405); return; }
    if (!request.headers["content-type"]?.startsWith("application/json")) { send(415); return; }
    let size = 0; const chunks: Buffer[] = [];
    try {
      for await (const chunk of request) {
        size += chunk.length;
        if (size > 16384) { send(413); return; }
        chunks.push(Buffer.from(chunk));
      }
      const message = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { id?: number | string; method?: string; params?: { name?: string; arguments?: unknown } };
      if (message.id === undefined) { send(202); return; }
      let result: unknown;
      if (message.method === "initialize") result = { protocolVersion: "2025-11-25", capabilities: { tools: {} },
        serverInfo: { name: "reqwizit-spec", version: "1" } };
      else if (message.method === "ping") result = {};
      else if (message.method === "tools/list") result = { tools: [
        { name: "list", description: "Compact feature/status catalog. Defaults to features, 20 records maximum. Filter kind, status and feature (ref or exact ID); use returned short refs to read originals. Counts/labels are not evidence.", inputSchema: { type: "object", properties: {
          kind: { type: "string", enum: ["all", ...explorationKinds] }, feature: { type: "string" }, status: { type: "string" },
          limit: { type: "integer", minimum: 1, maximum: 20 }, offset: { type: "integer", minimum: 0 } }, additionalProperties: false } },
        { name: "search", description: "Search selected current originals, ranked by distinct literal terms (ANY by default, optional ALL). Filter kind/feature/status. At most eight shortened navigation results. Read originals before citing.", inputSchema: { type: "object", properties: {
          terms: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 8 }, mode: { type: "string", enum: ["any", "all"] },
          kind: { type: "string", enum: ["all", ...explorationKinds] }, feature: { type: "string" }, status: { type: "string" },
          limit: { type: "integer", minimum: 1, maximum: 8 }, offset: { type: "integer", minimum: 0 } }, required: ["terms"], additionalProperties: false } },
        { name: "read", description: "Read one exact original by ONE of ref, recordID or path. page defaults to 0. Read ALL large-file pages before citing. Export-local refs are not citation IDs.", inputSchema: { type: "object", properties: {
          path: { type: "string" }, ref: { type: "string" }, recordID: { type: "string" }, page: { type: "integer", minimum: 0 } }, additionalProperties: false } },
      ] };
      else if (message.method === "tools/call") {
        try { result = { content: [{ type: "text", text: tools.call(message.params?.name ?? "", message.params?.arguments ?? {}) }] }; }
        catch { result = { isError: true, content: [{ type: "text", text: "Read unavailable, malformed arguments, cancellation, or experiment budget reached. Do not cite an unread original. Use exported paths and the declared tool limits." }] }; }
      } else { send(200, { jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Method unavailable" } }); return; }
      send(200, { jsonrpc: "2.0", id: message.id, result });
    } catch { if (!response.headersSent) send(400); }
  });
  server.requestTimeout = 10000;
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Cannot bind specification tool endpoint.");
  return { url: `http://127.0.0.1:${address.port}/mcp`, token,
    close: () => new Promise<void>((resolve, reject) => { server.close(error => error ? reject(error) : resolve()); server.closeAllConnections(); }) };
}
