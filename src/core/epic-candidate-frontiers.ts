/** Versioned selection only, never evidence independence or a completed review.
 * V1 paid screens keep their one first packet. V2 samples first/middle/last
 * mandatory packets before freezing one draft and checking ALL originals. */
type Schedule = { batches: number; discoveryPolicy?: string };
export const epicCandidateFrontiers = (work: Schedule): number[] => ["candidate-frontiers-v2", "candidate-pool-v3"].includes(work.discoveryPolicy ?? "")
  ? [...new Set([0, Math.floor((work.batches - 1) / 2), work.batches - 1])]
  : work.discoveryPolicy ? [0] : Array.from({ length: work.batches }, (_, i) => i);
export const epicDiscoveryBatch = (work: Schedule, step: number) => epicCandidateFrontiers(work)[step]!;
