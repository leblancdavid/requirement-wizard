import type { Project } from "./model.js";

export const explorationKinds = ["features", "requirements", "questions", "sources", "research", "refinements"] as const;
export type ExplorationKind = typeof explorationKinds[number];
export type ExplorationNavigation = {
  ref: string; kind: ExplorationKind; label: string; status: string; featureID?: string;
  questionCounts?: Record<string, number>;
};

/** Bounded navigation labels, not evidence or semantic summaries. Never scan jobs
 * or copy record bodies. Refs are local to one frozen export, never citations. */
export function explorationNavigation(project: Project) {
  const questionCounts = new Map<string, Record<string, number>>();
  const counts = () => ({ pending: 0, answered: 0, deferred: 0, delegated: 0, retired: 0 });
  const global = counts();
  for (const question of project.questions) {
    global[question.status]++;
    let feature = questionCounts.get(question.epicID);
    if (!feature) questionCounts.set(question.epicID, feature = counts());
    feature[question.status] = (feature[question.status] ?? 0) + 1;
  }
  const result = new Map<string, ExplorationNavigation>();
  const collections = [project.epics, project.requirements, project.questions, project.sources, project.research, project.refinements];
  for (const [index, records] of collections.entries()) for (const record of records!) {
    const value = record as unknown as Record<string, unknown>, kind = explorationKinds[index]!;
    result.set(record.id, { ref: `n${result.size.toString(36)}`, kind,
      label: String(value.statement ?? value.text ?? value.title ?? value.finding ?? record.id).replace(/\s+/g, " ").slice(0, 100),
      status: String(value.status ?? (kind === "features" ? value.archived ? "archived" : "active" : value.kind ?? "record")),
      ...(typeof value.epicID === "string" ? { featureID: value.epicID } : {}),
      ...(kind === "features" ? { questionCounts: questionCounts.get(record.id) ?? counts() } : {}),
    });
  }
  return { records: result, questionCounts: global };
}
