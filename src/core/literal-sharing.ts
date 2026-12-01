import { createHash } from "node:crypto";

/** Pure literal-compression work only, never context, permission or model verdict
 * reuse. The key includes every participating string in its exact traversal order.
 * Length-framed UTF-16 distinguishes lone surrogates without repeated JSON escaping. */
export class LiteralSharingCache {
  private readonly entries = new Map<string, { repeated: readonly string[]; bytes: number }>();
  private bytes = 0;
  private hits = 0;
  private misses = 0;
  constructor(private readonly limits = { entries: 64, bytes: 2 * 1024 * 1024 }) {}
  profile() { return { hits: this.hits, misses: this.misses, entries: this.entries.size, bytes: this.bytes }; }
  plan(strings: readonly string[], sharePhrases: boolean, phrasePolicy?: "joint-v1"): readonly string[] {
    // Disposable cache identity only, not any persisted context/evidence hash.
    // A decimal code-unit length followed by exactly that many UTF-16 units
    // preserves boundaries, order and multiplicity even with embedded NUL/colon.
    const digest = createHash("sha256").update(JSON.stringify(["literal-utf16-frames-v1", sharePhrases, phrasePolicy]));
    for (const text of strings) digest.update(`${text.length}:`).update(text, "utf16le");
    const key = digest.digest("hex"), cached = this.entries.get(key);
    if (cached) {
      this.hits++; this.entries.delete(key); this.entries.set(key, cached); return cached.repeated;
    }
    this.misses++;
    const repeated = Object.freeze(prepareLiteralSharing(strings, sharePhrases, phrasePolicy));
    const bytes = 256 + repeated.reduce((sum, text) => sum + text.length * 2 + 64, 0);
    if (this.limits.entries > 0 && bytes <= this.limits.bytes) {
      // Own bounded flat UTF-16 copies: a short SlicedString must not pin a huge
      // original source/JSON buffer after a project or context is released.
      // UTF-8 copying would corrupt unpaired surrogate evidence.
      const retained = Object.freeze(repeated.map(text => Buffer.from(text, "utf16le").toString("utf16le")));
      this.entries.set(key, { repeated: retained, bytes }); this.bytes += bytes;
      while (this.entries.size > this.limits.entries || this.bytes > this.limits.bytes) {
        const first = this.entries.entries().next().value!;
        this.entries.delete(first[0]); this.bytes -= first[1].bytes;
      }
      return retained;
    }
    return repeated;
  }
}
export const literalSharingCache = new LiteralSharingCache();

type LiteralPart = string | { sharedTextID: string };

/** One immutable plan invocation, not a cross-packet evidence/result cache.
 * In a nonempty longest-first plan, an exact field match cannot have been split
 * by any earlier candidate: those candidates are longer or unequal same-length
 * strings. Keep first-match IDs and fall back for arbitrary legacy plan order. */
export function createLiteralSharingEncoder(repeated: readonly string[]) {
  const exact = new Map<string, number>();
  let length = Infinity;
  for (const [index, text] of repeated.entries()) {
    if (typeof text !== "string" || !text.length || text.length > length)
      return (value: string, values: Record<string, string>) => encodeLiteralSharing(value, repeated, values);
    length = text.length;
    if (!exact.has(text)) exact.set(text, index);
  }
  return (value: string, values: Record<string, string>) => {
    const index = exact.get(value);
    if (index === undefined) return encodeLiteralSharing(value, repeated, values);
    const id = `text-${index + 1}`;
    values[id] = repeated[index]!;
    return { value: { sharedTextID: id }, references: 1, passes: 1 };
  };
}

/** Apply the frozen longest-first plan without allocating an array for every
 * unsuccessful candidate. Reference IDs, first-use dictionary order and counts
 * are identical to the original flatMap/split encoder. The pass counter is local
 * work metadata only; it is never included in the encoded evidence. */
export function encodeLiteralSharing(value: string, repeated: readonly string[], values: Record<string, string>) {
  let parts: LiteralPart[] = [value], references = 0, passes = 0;
  let longest = value.length;
  const minimum = repeated.at(-1)?.length ?? Infinity;
  for (const [index, text] of repeated.entries()) {
    // Plans are longest-first. Once every remaining literal is shorter than the
    // smallest candidate, later substitutions are impossible, not just unlikely.
    if (longest < minimum) break;
    passes++;
    const id = `text-${index + 1}`;
    let next: LiteralPart[] | undefined;
    longest = 0;
    for (let at = 0; at < parts.length; at++) {
      const part = parts[at]!;
      if (typeof part === "string") {
        if (part.length >= text.length && part.includes(text)) {
          next ??= parts.slice(0, at);
          const pieces = part.split(text);
          for (let piece = 0; piece < pieces.length; piece++) {
            if (piece) { next.push({ sharedTextID: id }); values[id] = text; references++; }
            const literal = pieces[piece]!;
            if (literal) { next.push(literal); longest = Math.max(longest, literal.length); }
          }
          continue;
        }
        longest = Math.max(longest, part.length);
      }
      next?.push(part);
    }
    if (next) parts = next;
  }
  return { value: parts.length === 1 ? parts[0]! : { textParts: parts }, references, passes };
}

function prepareLiteralSharing(strings: readonly string[], sharePhrases: boolean, phrasePolicy?: "joint-v1") {
  const frequencies = new Map<string, number>();
  for (const text of strings) frequencies.set(text, (frequencies.get(text) ?? 0) + 1);
  // First-occurrence order is identical to the legacy Set built from every field;
  // duplicate full fields cannot contribute new lines or change their order.
  const candidates = new Set([...frequencies.keys()].flatMap(text => [text, ...text.split(/\r?\n/).filter(line => line.length >= 80)]));
  if (sharePhrases) {
    const phrases = new Map<string, number>();
    let scanned = 0;
    // Keep repetitions and the exact 250k prefix: this is the historical phrase
    // inventory/ranking rule, not a new linguistic or semantic approximation.
    for (const text of strings) {
      if (scanned >= 250000) break;
      const available = text.slice(0, 250000 - scanned); scanned += available.length;
      const words = [...available.matchAll(/\S+/g)];
      for (let at = 0; at < words.length; at++) for (const width of phrasePolicy ? [8, 16, 32] : [8, 16]) {
        const last = words[at + width - 1]; if (!last) continue;
        const start = words[at]!.index!, end = last.index! + last[0].length, length = end - start;
        if (length < 80 || length > (phrasePolicy ? 1024 : 512)) continue;
        const phrase = available.slice(start, end), count = phrases.get(phrase);
        if (count !== undefined || phrases.size < (phrasePolicy ? 16384 : 4096)) phrases.set(phrase, (count ?? 0) + 1);
      }
    }
    const saving = ([text, count]: [string, number]) => count * (text.length - 32) - text.length - 40;
    for (const [text] of [...phrases].filter(entry => entry[1] >= (phrasePolicy ? 2 : 3) && saving(entry) > 0)
      .sort((a, b) => saving(b) - saving(a) || (phrasePolicy ? a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0 : a[0].localeCompare(b[0]))).slice(0, phrasePolicy ? 256 : 64)) candidates.add(text);
  }
  // Admission is a boolean count, not evidence ordering. Search only originals
  // long enough to contain a candidate; keep candidate/ranking order unchanged.
  const originals = [...frequencies].sort((a, b) => a[0].length - b[0].length);
  let first = originals.length;
  return [...candidates].sort((a, b) => b.length - a.length).filter(text => {
    // Two identical full fields already prove two occurrences. This does not
    // infer repetition from a substring/phrase approximation or change ranking.
    if ((frequencies.get(text) ?? 0) >= 2) return true;
    // Candidates are longest-first, so the lower bound only moves left.
    // Prefer the shortest adequate original before searching much larger text.
    while (first > 0 && originals[first - 1]![0].length >= text.length) first--;
    let occurrences = 0;
    for (let index = first; index < originals.length; index++) {
      const [value, frequency] = originals[index]!;
      let from = 0, at: number;
      while ((at = value.indexOf(text, from)) !== -1) {
        occurrences += frequency;
        if (occurrences >= 2) return true;
        from = at + text.length;
      }
    }
    return false;
  });
}
