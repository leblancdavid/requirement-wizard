/** Lightweight: shared runtime startup must not load experiment schemas/storage. */
export const explorationLimits = {
  // Historical name: format 1 capped documents, later formats cap each read page.
  records: 20000, bytes: 32 * 1024 * 1024, documentCharacters: 128000,
  toolCalls: 60, outputCharacters: 750000, durationMs: 300000, responseCharacters: 32000,
  modelSteps: 32,
} as const;
