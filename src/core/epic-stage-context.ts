import { analysisSchema, type Analysis } from "./model.js";
import { ContextBudgetError, type ContextPack } from "./context.js";
import type { EpicStages } from "./gap-retrieval.js";
import { epicCandidateFrontiers } from "./epic-candidate-frontiers.js";

export const stagedDraftLimit = 12000;
/** V3 trades proposal capacity, never evidence, for near-cap exact chains. */
export const epicDraftLimit = (context: ContextPack) => ["staged-current-spec-v3", "staged-records-v4", "staged-dense-records-v5"].includes(context.manifest.epicReview?.contextPolicy ?? "") ? 8000 : stagedDraftLimit;
export const emptyEpicDraft = (): Analysis => analysisSchema.parse({ summary: "Task-sized pass", goals: [], actors: [], assumptions: [],
  questions: [], requirements: [], retireQuestions: [], organization: [], assessments: [],
  scopeAssessment: { confidence: "low", explanation: "Global scope unchanged." } });

type StageInput = Pick<EpicStages, "phase" | "nextBatch" | "batches" | "candidates" | "verification" | "proposalPolicy" | "discoveryPolicy" | "checkPolicy" | "proposalWindowPolicy">;
function stageReview(base: ContextPack, work: StageInput) {
  const batches = work.phase === "discover" ? epicCandidateFrontiers(work).length : work.verification?.groups.length ?? work.batches;
  return {
    format: 1, phase: work.phase, batch: Math.min(work.nextBatch + 1, batches), batches,
    draft: work.candidates,
    ...(["staged-current-spec-v3", "staged-records-v4", "staged-dense-records-v5"].includes(base.manifest.epicReview?.contextPolicy ?? "") ? { draftCharacterLimit: epicDraftLimit(base), capacity: "All accumulated drafts, including JSON structure, must fit 8,000 characters. Return fewer concise proposals if needed; never truncate evidence or existing drafts to make room." } : {}),
    instruction: work.phase === "discover"
      ? work.discoveryPolicy
        ? work.discoveryPolicy === "candidate-pool-v3"
          ? `CANDIDATE POOL v3. Add up to ${Math.max(0, 5 - work.candidates.questions.length)} independent questions across the detailed workflows, not just the target. Preserve drafts; five TOTAL, never a quota. Compare detailed settled choices and options. Cite detailed originals only. Omitted evidence is unread. Request bounded search/exact comparison loading when needed. All survivors share ALL mandatory checks; no edits, approvals, research or completeness claims.`
          : work.discoveryPolicy === "candidate-frontiers-v2"
          ? `CANDIDATE SCREEN ONLY v2. Use ONLY detailed targets/originals here to add at most ${Math.max(0, 5 - work.candidates.questions.length)} NEW independent consequential questions. Five is the TOTAL draft-pool limit across frontiers, never a quota. Preserve prior drafts. Compare premises AND options with detailed questions/answers; avoid duplicates, settled choices and dependent follow-ups. Invent no preferences; cite detailed evidence only. Requirements/unrelated arrays stay empty. Omitted originals are UNREAD, not proof of gaps or independence. Every survivor needs ALL mandatory checks before publication. No loads, research, edits, approvals or completeness/readiness claims. Return reviewBlocked for indispensable missing comparisons.`
          : "CANDIDATE SCREEN ONLY. Use ONLY the exact target, human input and records detailed here to propose up to five independent high-impact open questions across distinct behavioral frontiers. Compare their premises AND options with detailed existing questions and answers. Do not repeat settled choices, invent missing preferences, fill a quota or ask dependent follow-ups. Cite only detailed evidence. Requirements and unrelated arrays must be empty. Other evidence is still UNREAD: make no scope-review, no-gaps, completeness or readiness claim. Each surviving candidate must pass separate checks against ALL mandatory evidence before publication. No loads, research, edits or approvals. If an indispensable comparison cannot be made, return reviewBlocked rather than guess."
        : work.proposalPolicy
        ? "Review ONLY this exact batch for open choices across workflows, failures, data, permissions, dependencies and acceptance. Prefer several genuinely independent questions, not variants of the first gap, when supported. Compare premises AND options against existing questions/drafts; foundational choices precede dependent follow-ups. Never fill a quota, reopen settled answers or invent omitted preferences. At most five questions and ten requirements TOTAL across drafts/additions. Drafts are proposals, not evidence. No edits, retirements, research, search, loads or approval; return reviewBlocked for indispensable missing comparisons. All discovery and current-evidence validation batches must finish before publication."
        : "Review the exact target against ONLY this exact decision batch. Return ordinary analysis with new consequential draft gaps, avoiding the displayed drafts. At most five questions and ten requirements TOTAL across drafts and additions. Drafts are AI proposals, not evidence or decisions; do not cite them or infer omitted preferences. Other shared decisions are checked separately. No retirement, updates, research, search or loads: reviewBlocked for indispensable missing facts. Nothing publishes until every discovery and validation batch finishes."
      : "CHECK ONLY: return ONLY {guardrailVerdict:{keepQuestions:[zero-based draft indexes],keepRequirements:[zero-based draft indexes]}} or reviewBlocked. Keep a proposal only if this batch does not already answer it, duplicate it or contradict its premises. Remove unsupported/answered/conflicting proposals; do not rewrite, add or renumber before selecting. Earlier drafts are AI proposals, never authoritative evidence. Their original citations were validated when generated; unseen citations do not mean their contents are in this batch. Check compatibility with the exact target and this batch only; indispensable missing information must block, not be guessed. No search, loads, analysis or changes. All batches must check the surviving exact proposals before publication.",
  };
}
function stageData(base: ContextPack, work: StageInput) {
  return { ...(base.data as object), stagedGuardrailReview: stageReview(base, work) };
}

// Fixed app-owned slots only. Never retain a caller's policy string: even a short
// sliced string could keep a large historical JSON buffer alive across projects.
const reservationOverheads = new Map<string, { characters: number | undefined }>(["", "headroom-v1", "staged-guardrails-v1", "staged-headroom-v2",
  "staged-current-spec-v3", "staged-records-v4", "staged-dense-records-v5", "current-spec-v1"]
  .map(policy => [policy, { characters: undefined as number | undefined }] as const));
/** Exact envelope size plus the entire existing draft allowance. No fabricated
 * proposals or assumptions about future draft wording/escaping are needed. */
export function reservedStageCharacters(base: ContextPack) {
  const policy = base.manifest.epicReview?.contextPolicy ?? "";
  const slot = reservationOverheads.get(policy);
  let overhead = slot?.characters;
  if (overhead === undefined) {
    const candidates = emptyEpicDraft(), draftCharacters = JSON.stringify(candidates).length;
    overhead = Math.max(...(["discover", "validate", "complete"] as const).map(phase => JSON.stringify({
      stagedGuardrailReview: stageReview(base, { phase, nextBatch: 16, batches: 16, candidates }),
    }).length)) + epicDraftLimit(base) - draftCharacters;
    if (slot) slot.characters = overhead;
  }
  // The old spread overwrites an existing stage section, including an undefined
  // one. Remove it before measuring, then add the exact serialized envelope.
  // Measure the actual data rather than trusting potentially stale manifest sizes.
  const data = { ...(base.data as Record<string, unknown>) }; delete data.stagedGuardrailReview;
  const characters = JSON.stringify(data).length;
  return characters + overhead - 2 + (characters > 2 ? 1 : 0);
}

export function epicStageContext(base: ContextPack, work: StageInput): ContextPack {
  const context = structuredClone(base);
  if (work.discoveryPolicy === "candidate-pool-v3" && work.phase === "discover") context.epicCandidatePool ??= { attempts: 0 };
  if (work.checkPolicy && work.phase === "validate") context.epicExactCheck = work.checkPolicy;
  context.data = stageData(context, work);
  context.manifest.characters = JSON.stringify(context.data).length;
  const expanded = ["staged-headroom-v2", "staged-current-spec-v3", "staged-records-v4", "staged-dense-records-v5"].includes(base.manifest.epicReview?.contextPolicy ?? "");
  const limit = expanded ? 96000 : 72000;
  if (context.manifest.characters > limit) throw new ContextBudgetError({ ...context.manifest, budget: limit });
  if (expanded) {
    if (JSON.stringify(work.candidates).length > epicDraftLimit(base)) throw new Error(`Staged draft exceeds its ${epicDraftLimit(base).toLocaleString("en-US")}-character reserve; no proposals were published or silently truncated. Narrow the review scope.`);
    context.manifest.budget = limit;
    context.manifest.sectionCharacters = Object.fromEntries(Object.entries(context.data as object).map(([name, value]) => [name, JSON.stringify(value).length]));
    context.manifest.selectionReason += ` Staged headroom measures exact evidence, stage instructions and current drafts together against the unchanged 96,000-character hard bound, reserving ${epicDraftLimit(base).toLocaleString("en-US")} characters for drafts; the preferred target remains 72,000.`;
  }
  const characters = context.manifest.characters, headroom = 96000 - characters;
  context.manifest.epicContextBudget = { format: 1, target: 72000, hardLimit: 96000, characters, headroom, evidenceReserve: Math.min(24000, headroom), aboveTarget: characters > 72000 };
  return context;
}
