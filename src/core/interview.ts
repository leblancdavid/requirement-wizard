import type { Project } from "./model.js";
import { wordingSimilarity } from "./similarity.js";

type Question = Project["questions"][number];

/** A prompt to supply details can itself be a valid product action. Advisory only. */
export function suggestAnswerDetails(text: string, options: readonly { label: string }[]) {
  return /^(?:list|describe|specify|name|provide|enter)\s/i.test(text.trim())
    && options.some(option => option.label.trim() === text.trim());
}

/** Walk only explicit question/answer links, never the whole feature. Keep pairs
 * together and stop at superseded, retired, missing or unavailable evidence. */
export function interviewIndex(project: Pick<Project, "questions" | "sources" | "requirements">, loaded?: Set<string>) {
  const visible = (id: string) => !loaded || loaded.has(id);
  const questions = new Map(project.questions.map(q => [q.id, q]));
  const sources = new Map(project.sources.map(s => [s.id, s]));
  const superseded = new Set(project.sources.flatMap(s => s.supersedes ? [s.supersedes] : []));
  const requirements = new Map(project.requirements.map(r => [r.id, r]));
  return (question: Question) => {
    const seen = new Set([question.id]);
    const chain = [question];
    const rules = new Set<Project["requirements"][number]>();
    const answers: { question: Question; source: Project["sources"][number]; asksForDetails: boolean; similar: boolean }[] = [];
    for (const current of chain) {
      for (const id of current.evidenceIDs ?? []) {
        if (!visible(id)) continue;
        const rule = requirements.get(id);
        if (rule?.status === "accepted" && rules.size < 3) rules.add(rule);
        const prior = questions.get(id) ?? questions.get(sources.get(id)?.questionID ?? "");
        if (!prior || !visible(prior.id) || seen.has(prior.id) || prior.status !== "answered" || !prior.sourceID
          || !visible(prior.sourceID) || superseded.has(prior.sourceID) || answers.length >= 8) continue;
        const source = sources.get(prior.sourceID);
        if (source?.kind !== "answer" || source.questionID !== prior.id || (id !== prior.id && source.id !== id)) continue;
        seen.add(prior.id);
        chain.push(prior);
        answers.push({ question: prior, source, asksForDetails: suggestAnswerDetails(source.text, prior.options),
          similar: wordingSimilarity(question.text, prior.text) >= 0.55 });
      }
    }
    const repeats = answers.filter(a => a.similar);
    const possibleLoop = repeats.length >= 2 || repeats.some(a => a.asksForDetails);
    const current = question.sourceID && visible(question.sourceID) && !superseded.has(question.sourceID)
      ? sources.get(question.sourceID) : undefined;
    return { answers, rules: [...rules], possibleLoop,
      currentAnswer: current?.kind === "answer" && current.questionID === question.id && question.status === "answered" ? current : undefined };
  };
}
