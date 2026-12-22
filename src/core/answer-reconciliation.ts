import type { Project } from "./model.js";
import { interviewIndex, suggestAnswerDetails } from "./interview.js";

/** Dispatch-only comparison hints. Links establish relevance, NEVER authority or
 * a semantic obligation to change every cited rule. No stored keys/receipts change. */
export function answerReconciliationAdvice(project: Project, includedIDs: string[], availableIDs: string[],
  currentInputIDs: string[], eligibleWriteIDs: string[]) {
  if (!currentInputIDs.length) return "";
  const included = new Set(includedIDs), available = new Set(availableIDs), writable = new Set(eligibleWriteIDs);
  const sources = new Map(project.sources.map(source => [source.id, source]));
  const questions = new Map(project.questions.map(question => [question.id, question]));
  const requirements = new Map(project.requirements.map(requirement => [requirement.id, requirement]));
  const superseded = new Set(project.sources.flatMap(source => source.supersedes ? [source.supersedes] : []));
  const comparisons: unknown[] = [];
  let interview: ReturnType<typeof interviewIndex> | undefined;
  for (const sourceID of currentInputIDs.slice(0, 5)) {
    const source = sources.get(sourceID), question = source?.questionID ? questions.get(source.questionID) : undefined;
    if (!source || source.kind !== "answer" || superseded.has(sourceID) || !included.has(sourceID)
      || !question || question.sourceID !== sourceID || !included.has(question.id)) continue;
    const linked = [...new Set(question.evidenceIDs ?? [])].flatMap(id => {
      const requirement = requirements.get(id);
      if (!requirement || requirement.status === "rejected" || !available.has(id)) return [];
      return [{ requirementID: id, status: requirement.status, detailed: included.has(id),
        completeSupportDetailed: requirement.sourceIDs.every(sourceID => included.has(sourceID)),
        eligibleForAutomaticUpdate: writable.has(id) && (!source.answerScope || source.answerScope.requirementIDs.includes(id)) }];
    });
    const history = (interview ??= interviewIndex(project, included))(question);
    const possibleLoop = history.possibleLoop || suggestAnswerDetails(source.text, question.options);
    if (linked.length || possibleLoop || history.answers.length) comparisons.push({ currentAnswerSourceID: sourceID, questionID: question.id, comparisons: linked,
      linkedPriorAnswers: history.answers.map(a => a.source.id), possibleLoop });
  }
  if (!comparisons.length) return "";
  const serialized = JSON.stringify(comparisons);
  // This optional hint cannot displace human evidence or grow with a whole archive.
  const inventory = serialized.length <= 12000 ? serialized : "Comparison hint inventory omitted because it exceeds 12,000 characters; exact original evidence and authorization rules remain unchanged.";
  return `ANSWER RECONCILIATION CHECK: ${inventory}
For possibleLoop, check the actual wording. Similarity or a label asking for details is only a warning. Separate what the reply settles from what is still open. Do not ask for the same list again. Offer a concrete configuration as a choice or ask about one missing behavior. Never put hypothetical details in requirements.
Compare the explicit answer with ALL relevant linked rules, including accepted rules, before changing only an unapproved proposal. When the exact question/options and answer explicitly replace a named accepted behavior, use an eligible specificationUpdates revise after loading its complete original support; merely changing a proposal while leaving that accepted behavior incompatible is not reconciliation. Preserve every unrelated rule and exception. Compatible rules stay unchanged.
These are comparison hints, NOT write grants or proof that any rule conflicts. Exact per-answer target boundaries, pending replacements, original support and all existing verification gates still apply. Missing support is a retrieval task; unavailable write authority/review is an existing workflow constraint, not a new product preference. Do not ask the user to reconfirm a choice their complete original question/answer already settles. Block only a specific genuine human conflict, scope limitation or indispensable unavailable evidence.`;
}
