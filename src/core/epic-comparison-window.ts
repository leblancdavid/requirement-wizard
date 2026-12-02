import type { Project } from "./model.js";
import type { ContextPack } from "./context.js";
import { ContextBudgetError } from "./context.js";
import { requirementDecisionUnitIndex } from "./epic-linked-evidence.js";
import { wordingSimilarity } from "./similarity.js";

export const comparisonWindowLimits = { probes: 16, candidates: 64, rankedRecords: 5000, rankedCharacters: 1_000_000, labelCharacters: 2048 } as const;
export type ComparisonWindowProfile = { probes: number; candidates: number; rankedRecords: number; rankedCharacters: number; retainedUnits: number; rejectedUnits: number };

/** Frozen connected-window-v1 replay algorithm; selection changes need a new
 * policy branch, never reinterpretation of already-paid window keys.
 * Retrieval ordering only, never semantic equivalence, precedence or completeness.
 * Required originals cannot be displaced. Optional requirement units carry ALL
 * direct support and question/answer pairs, or remain explicitly omitted. */
export function connectedComparisonWindow(project: Project, original: ContextPack, required: Set<string>, requested: string[],
  render: (ids: Set<string>) => ContextPack, profile?: ComparisonWindowProfile): ContextPack {
  const measured = profile ?? { probes: 0, candidates: 0, rankedRecords: 0, rankedCharacters: 0, retainedUnits: 0, rejectedUnits: 0 };
  Object.assign(measured, { probes: 0, candidates: 0, rankedRecords: 0, rankedCharacters: 0, retainedUnits: 0, rejectedUnits: 0 });
  const union = new Set([...original.manifest.includedIDs, ...original.manifest.omittedIDs]);
  const units = requirementDecisionUnitIndex(project);
  const requirements = new Map(project.requirements.map(r => [r.id, r]));
  const questions = new Map(project.questions.map(q => [q.id, q]));
  const sources = new Map(project.sources.map(s => [s.id, s]));
  const labels = new Map<string, string>([
    ...project.requirements.map(r => [r.id, r.statement] as const),
    ...project.questions.map(q => [q.id, q.text] as const),
    ...project.sources.map(s => [s.id, s.text] as const),
    ...project.research.map(r => [r.id, r.finding] as const),
  ]);
  const attempt = (ids: Set<string>) => { measured.probes++; return render(ids); };
  let included = new Set(required), best = attempt(included); // Required overflow must block, not degrade.
  const tryOptional = (ids: Set<string>) => {
    try { best = attempt(ids); included = ids; measured.retainedUnits++; }
    catch (error) { if (!(error instanceof ContextBudgetError)) throw error; measured.rejectedUnits++; }
  };
  // A label search must not throw away its original detailed frontier merely to
  // display navigation labels. No search result becomes detailed by this path.
  if (!requested.length) {
    const originalUnits = units(original.manifest.includedIDs);
    if (originalUnits.every(id => union.has(id))) {
      tryOptional(new Set([...included, ...originalUnits]));
      if (!measured.rejectedUnits) return best;
    }
  }
  const queries = (requested.length ? requested : original.manifest.epicReview!.recordIDs)
    .slice(0, 8).map(id => (labels.get(id) ?? "").slice(0, comparisonWindowLimits.labelCharacters)).filter(Boolean);
  const related = new Set<string>();
  for (const id of required) {
    const target = sources.get(id)?.requirementID;
    if (target) related.add(target);
    for (const evidenceID of questions.get(id)?.evidenceIDs ?? []) related.add(evidenceID);
  }
  const background = new Set(original.manifest.includedIDs);
  const originalProof = new Set(original.manifest.includedIDs.filter(id => {
    const source = sources.get(id);
    return source && ["answer", "confirmation", "rejection"].includes(source.kind);
  }));
  const activeEpics = new Set(project.epics.filter(epic => !epic.archived).map(epic => epic.id));
  type Candidate = { id: string; tier: number; links: number; score: number; current: number };
  const candidates = new Map<string, Candidate>();
  const rank = (id: string): number => {
    if (measured.rankedRecords >= comparisonWindowLimits.rankedRecords || measured.rankedCharacters >= comparisonWindowLimits.rankedCharacters) return 0;
    const text = (labels.get(id) ?? "").slice(0, Math.min(comparisonWindowLimits.labelCharacters,
      comparisonWindowLimits.rankedCharacters - measured.rankedCharacters));
    measured.rankedRecords++; measured.rankedCharacters += text.length;
    return Math.max(0, ...queries.map(query => wordingSimilarity(query, text)));
  };
  // Direct motivation links and current counterparts of displayed human records
  // are structural retrieval neighbors, not a transitive requirement closure.
  for (const record of [...project.requirements, ...project.questions]) {
    if (!union.has(record.id) || required.has(record.id)) continue;
    if (!requested.length && !background.has(record.id)) continue;
    const score = rank(record.id);
    const links = "sourceIDs" in record ? record.sourceIDs.filter(id => originalProof.has(id)).length : 0;
    const current = activeEpics.has(record.epicID) && ["accepted", "needs-review", "proposed", "pending", "answered"].includes(record.status) ? 1 : 0;
    const tier = links && current && score > 0 ? 0 : related.has(record.id) ? 1 : score >= 0.15 ? 2 : background.has(record.id) ? 3 : 4;
    if (tier < 4) candidates.set(record.id, { id: record.id, tier, links, score, current });
  }
  for (const id of original.manifest.includedIDs) if (!required.has(id) && !candidates.has(id))
    candidates.set(id, { id, tier: 3, links: 0, score: rank(id), current: 0 });
  const ordered = [...candidates.values()].sort((a, b) => a.tier - b.tier || b.links - a.links
    || b.current - a.current || b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).slice(0, comparisonWindowLimits.candidates);
  measured.candidates = ordered.length;
  for (const { id } of ordered) {
    if (measured.probes >= comparisonWindowLimits.probes) break;
    const requirement = requirements.get(id);
    const group = units([id, ...(requirement?.sourceIDs ?? [])]);
    // Optional neighbors outside the frozen union cannot authorize expansion or
    // partial support. Required/requested units use their own strict admission.
    if (group.some(recordID => !union.has(recordID)) || group.every(recordID => included.has(recordID))) continue;
    tryOptional(new Set([...included, ...group]));
  }
  return best;
}
