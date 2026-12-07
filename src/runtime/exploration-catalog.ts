import { z } from "zod";
import { explorationKinds } from "../core/exploration-navigation.js";
import { explorationLimits, explorationPageCount, type ExplorationDocument, type ExplorationWorkspace } from "../core/specification-exploration.js";

export const catalogFilters = z.object({
  kind: z.enum(["all", ...explorationKinds]).default("features"),
  feature: z.string().min(1).max(500).optional(),
  status: z.string().min(1).max(40).optional(),
  offset: z.number().int().min(0).max(explorationLimits.records).default(0),
});
const listSchema = catalogFilters.extend({ limit: z.number().int().min(1).max(20).default(20) }).strict();
const searchSchema = catalogFilters.extend({
  kind: catalogFilters.shape.kind.removeDefault().default("all"),
  limit: z.number().int().min(1).max(8).default(8),
  terms: z.array(z.string().trim().min(1).max(100)).min(1).max(8),
  mode: z.enum(["any", "all"]).default("any"),
}).strict();
type Query = z.infer<typeof catalogFilters>;

/** An immutable current-record catalog, never a history/paid-result cache.
 * Filtering uses metadata only. Normalization and pagination reuse have bounded
 * catalog-local LRU caches, never citation/read authority. */
export class ExplorationCatalog {
  readonly byRef = new Map<string, ExplorationDocument>();
  readonly byID = new Map<string, ExplorationDocument>();
  private readonly records: ExplorationDocument[] = [];
  private readonly normalized = new Map<ExplorationDocument, string>();
  private normalizedCharacters = 0;
  private readonly queries = new Map<string, Array<{ document: ExplorationDocument; score: number; first: number; order: number }>>();
  private queryRecords = 0;
  readonly metrics = { scope: "catalog-lifetime" as const, normalizedCharacters: 0, normalizationHits: 0, queryHits: 0, cacheCharacters: 0 };
  constructor(workspace: ExplorationWorkspace) {
    for (const document of workspace.documents) if (document.recordID !== undefined) {
      const navigation = document.navigation;
      if (!navigation || this.byRef.has(navigation.ref) || this.byID.has(document.recordID))
        throw new Error("Compact navigation requires distinct exact export-local refs and original IDs.");
      this.records.push(document); this.byRef.set(navigation.ref, document); this.byID.set(document.recordID, document);
    }
  }
  private feature(value?: string) {
    if (value === undefined) return undefined;
    const candidates = [this.byRef.get(value), this.byID.get(value)].filter(document => document?.navigation?.kind === "features");
    const ids = new Set(candidates.map(document => document!.recordID!));
    if (ids.size !== 1) throw new Error("Unknown or ambiguous feature. Use an exact feature ref from the catalog.");
    return [...ids][0]!;
  }
  private select(query: Query) {
    const feature = this.feature(query.feature);
    return this.records.filter(document => {
      const navigation = document.navigation!;
      return (query.kind === "all" || navigation.kind === query.kind)
        && (query.status === undefined || navigation.status === query.status)
        && (feature === undefined || (navigation.kind === "features" ? document.recordID === feature : navigation.featureID === feature));
    });
  }
  private entry(document: ExplorationDocument) {
    const navigation = document.navigation!;
    return { ref: navigation.ref, kind: navigation.kind, label: navigation.label, status: navigation.status,
      feature: navigation.featureID ? this.byID.get(navigation.featureID)?.navigation?.ref ?? null : null,
      pageCount: explorationPageCount(document),
      ...(navigation.questionCounts ? { questionCounts: navigation.questionCounts } : {}) };
  }
  list(args: unknown) {
    const query = listSchema.parse(args), records = this.select(query), selected = records.slice(query.offset, query.offset + query.limit);
    return { records: selected.map(document => this.entry(document)), total: records.length,
      nextOffset: query.offset + selected.length < records.length ? query.offset + selected.length : null,
      filters: query, limitation: "Exact status counts and shortened labels are navigation ONLY, not semantic findings or citation authority. Refs work only in this frozen export. Read complete originals for citation IDs. No matches does not prove completeness." };
  }
  search(args: unknown, scanned: (characters: number) => void) {
    const query = searchSchema.parse(args), records = this.select(query);
    const terms = [...new Set(query.terms.map(term => term.toLowerCase()))];
    const key = JSON.stringify([query.kind, this.feature(query.feature), query.status, query.mode, terms]);
    let matches = this.queries.get(key);
    if (matches) {
      this.metrics.queryHits++;
      this.queries.delete(key); this.queries.set(key, matches);
    } else {
      matches = [];
      for (const [order, document] of records.entries()) {
        scanned(document.text.length);
        let lower = this.normalized.get(document);
        if (lower !== undefined) {
          this.metrics.normalizationHits++;
          this.normalized.delete(document); this.normalized.set(document, lower);
        } else {
          lower = document.text.toLowerCase(); this.metrics.normalizedCharacters += document.text.length;
          if (lower.length <= 4_000_000) {
            while (this.normalizedCharacters + lower.length > 4_000_000) {
              const oldest = this.normalized.keys().next().value!;
              this.normalizedCharacters -= this.normalized.get(oldest)!.length; this.normalized.delete(oldest);
            }
            this.normalized.set(document, lower); this.normalizedCharacters += lower.length;
            this.metrics.cacheCharacters = this.normalizedCharacters;
          }
        }
        let score = 0, first = -1;
        for (const term of terms) {
          const index = lower.indexOf(term);
          if (index >= 0) { score++; if (first < 0 || index < first) first = index; }
        }
        if (score && (query.mode === "any" || score === terms.length)) matches.push({ document, score, first, order });
      }
      matches.sort((a, b) => b.score - a.score || a.order - b.order);
      while (this.queries.size >= 8 || this.queryRecords + matches.length > 20000) {
        const oldest = this.queries.keys().next().value;
        if (oldest === undefined) break;
        this.queryRecords -= this.queries.get(oldest)!.length; this.queries.delete(oldest);
      }
      if (matches.length <= 20000) { this.queries.set(key, matches); this.queryRecords += matches.length; }
    }
    const selected = matches.slice(query.offset, query.offset + query.limit);
    return { matches: selected.map(({ document, score, first }) => ({ ...this.entry(document), matchedTerms: score,
      excerpt: document.text.slice(Math.max(0, first - 60), Math.max(0, first - 60) + 240) })),
      total: matches.length, nextOffset: query.offset + selected.length < matches.length ? query.offset + selected.length : null,
      filters: query,
      limitation: "Ranked literal navigation over the selected current originals (ANY terms by default; ALL is optional). Ranking/excerpts are NOT semantic evidence or citations. Read complete originals. Broaden/change filters or terms rather than assuming no gap." };
  }
}
