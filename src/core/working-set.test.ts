import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import Database from "better-sqlite3";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { buildContext, ContextBudgetError } from "./context.js";
import { planContext, planExactTaskContext, shareRecordStructure, shareRepeatedText } from "./working-set.js";
import { analysisSchema, reviewFingerprint, type Analysis, type Project } from "./model.js";
import { ProjectStore } from "../storage/store.js";
import { DiscoveryService } from "../service/discovery.js";
import { DiscoveryQueue } from "../service/queue.js";
import { discoveryPrompt } from "../runtime/discovery.js";
import { planGapContext } from "./gap-context.js";
import { retrievalEvidenceBasis } from "./gap-retrieval.js";
import { epicReviewContext, planEpicReview } from "./epic-review.js";
import { createHash } from "node:crypto";
import { gapEvidence } from "./gap-backlog.js";
import { createLiteralSharingEncoder, encodeLiteralSharing, LiteralSharingCache, literalSharingCache } from "./literal-sharing.js";

/** Historical compression-plan oracle. Keep the original traversal and repeated
 * substring counting independent from the memoized/frequency implementation. */
function legacyLiteralPlan(strings: string[], sharePhrases: boolean, phrasePolicy?: "joint-v1") {
  const candidates = new Set(strings.flatMap(text => [text, ...text.split(/\r?\n/).filter(line => line.length >= 80)]));
  if (sharePhrases) {
    const phrases = new Map<string, number>(); let scanned = 0;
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
  return [...candidates].filter(text => {
    let occurrences = 0;
    for (const value of strings) {
      let from = 0, at: number;
      while ((at = value.indexOf(text, from)) !== -1) { if (++occurrences >= 2) return true; from = at + text.length; }
    }
    return false;
  }).sort((a, b) => b.length - a.length);
}

/** Independent pre-optimization encoder, including exact dictionary insertion
 * order and repeated/overlapping substring behavior. */
function legacyLiteralEncoding(value: string, repeated: readonly string[], values: Record<string, string>) {
  let parts: Array<string | { sharedTextID: string }> = [value], references = 0;
  for (const [index, text] of repeated.entries()) {
    const id = `text-${index + 1}`;
    parts = parts.flatMap((part): Array<string | { sharedTextID: string }> => {
      if (typeof part !== "string" || !part.includes(text)) return [part];
      const pieces = part.split(text), result: Array<string | { sharedTextID: string }> = [];
      pieces.forEach((piece, index) => {
        if (index) { result.push({ sharedTextID: id }); values[id] = text; references++; }
        if (piece) result.push(piece);
      });
      return result;
    });
  }
  return { value: parts.length === 1 ? parts[0] : { textParts: parts }, references };
}

/** Frozen native-value comparison, independent of framing arithmetic. */
function originalRecordStructure(data: unknown, additionalRecordFields: string[] = [], compactInstructions = false) {
  const recordFields = new Set(["sources", "questions", "requirements", "research", "options", "epicMap", "focusedEpics", ...additionalRecordFields]);
  let tables = 0, rows = 0;
  const encode = (value: unknown, field = ""): unknown => {
    if (Array.isArray(value)) {
      const items = value.map(item => encode(item));
      if (!recordFields.has(field) || items.length < 2 || !items.every(item => item && typeof item === "object" && !Array.isArray(item))) return items;
      const records = items as Record<string, unknown>[];
      const columns = [...new Set(records.flatMap(item => Object.keys(item).filter(key => item[key] !== undefined)))];
      const absent: number[][] = [];
      const cells = records.map((item, row) => columns.map((key, column) => {
        if (item[key] === undefined) { absent.push([row, column]); return null; }
        return item[key];
      }));
      const table = { recordTable: { columns, rows: cells, ...(absent.length ? { absent } : {}) } };
      if (JSON.stringify(table).length >= JSON.stringify(items).length) return items;
      tables++; rows += items.length; return table;
    }
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, encode(item, key)]));
    return value;
  };
  return { data: { ...(encode(data) as Record<string, unknown>), recordTables: {
    explanation: compactInstructions
      ? "Lossless record arrays: {recordTable:{columns,rows,absent?}} restores each row's columns; omit only cells listed by [row,column] in absent, preserving other nulls. Expand tables, then IDs/shared text. No values/order change; cite original IDs."
      : "Lossless record tables: an object containing only recordTable represents an ordered array of objects. Each rows entry contains values for columns in order. Omit a field only when its [row,column] pair appears in absent; other nulls are real nulls. Expand tables first, then expand identifierTable and sharedText references using the restored field names. No values, record order, IDs, human wording, or scope changed. Cite original record IDs, never row numbers.",
  } }, tables, rows };
}

test("record-table framing matches the native oracle for dense, sparse, nested and escaped JSON records", () => {
  const values = [null, undefined, false, 0, -0, NaN, Infinity, "é😀\ud800\r\n", ["quoted\"", undefined, null], { nested: ["exact", 3] }];
  const keys = ["", "id", "quoted\"", "slash\\", "line\n", "é😀\ud800", ...Array.from({ length: 12 }, (_, index) => `field-${index}`)];
  for (const count of [2, 3, 9, 10, 11, 99, 100, 101]) for (const width of [0, 1, 3, keys.length]) for (const sparse of [false, true]) {
    const records = Array.from({ length: count }, (_, row) => Object.fromEntries(keys.slice(0, width)
      .filter((_, column) => !sparse || (row + column) % 3 !== 0)
      .map((key, column) => [key, values[(row + column) % values.length]])));
    const input = { sources: records, nested: { options: records }, extra: records }, before = structuredClone(input);
    for (const compact of [false, true]) {
      const expected = originalRecordStructure(input, ["extra"], compact), actual = shareRecordStructure(input, ["extra"], compact);
      assert.deepEqual(actual, expected); assert.equal(JSON.stringify(actual), JSON.stringify(expected));
    }
    assert.deepEqual(input, before);
  }
});

test("record-table comparison retains native fallback for unusual values, prototypes and sparse arrays", () => {
  const sparse = new Array<unknown>(12); sparse[0] = { originalField: "exact" }; sparse[11] = { originalField: "later" };
  class NativeArray extends Array<unknown> { toJSON(key: string) { return key.repeat(120); } }
  const custom = new NativeArray(); custom.push({ originalFieldWithLongName: "exact" }, { originalFieldWithLongName: "later" });
  const nestedArray = new NativeArray(); nestedArray.push("exact", "nested");
  for (const records of [
    sparse,
    custom,
    [{ originalFieldWithLongName: nestedArray }, { originalFieldWithLongName: null }],
    [{ originalField: () => "ignored" }, { otherField: Symbol("ignored") }],
    [{ nested: { toJSON(key: string) { return key.repeat(100); } } }, { nested: null }],
    [{ toJSON(key: string) { return { native: key }; }, originalField: "exact" }, { originalField: "later" }],
    [JSON.parse('{"__proto__":{"exact":true},"constructor":"original"}'), { other: "later" }],
    [{ toString: "original" }, {}],
  ]) {
    const expected = originalRecordStructure({ sources: records }), actual = shareRecordStructure({ sources: records });
    assert.deepEqual(actual, expected); assert.equal(JSON.stringify(actual), JSON.stringify(expected));
  }
  const bad = { sources: [{ originalField: 1n }, { originalField: 2n }] };
  assert.throws(() => originalRecordStructure(bad), TypeError);
  assert.throws(() => shareRecordStructure(bad), TypeError);
  assert.equal(bad.sources[0]!.originalField, 1n);
  for (const prototype of [Object.prototype, Array.prototype]) {
    const previous = Object.getOwnPropertyDescriptor(prototype, "toJSON");
    try {
      Object.defineProperty(prototype, "toJSON", { configurable: true, value() { return this; } });
      const input = { sources: [{ originalField: "exact" }, { originalField: "later" }] };
      assert.deepEqual(shareRecordStructure(input), originalRecordStructure(input));
    } finally {
      if (previous) Object.defineProperty(prototype, "toJSON", previous);
      else Reflect.deleteProperty(prototype, "toJSON");
    }
  }
});

test("large record values cancel from layout comparison without encoding their evidence again", () => {
  const text = "Exact original café 😀 \ud800 \\quoted\\ evidence.\r\n".repeat(250);
  const input = { sources: Array.from({ length: 128 }, (_, index) => ({ identifier: index, exactOriginalField: text, otherOriginalField: text })) };
  const stringify = JSON.stringify;
  const measure = (calculate: typeof shareRecordStructure) => {
    let characters = 0;
    JSON.stringify = ((...args: Parameters<typeof stringify>) => { const result = stringify(...args); characters += result?.length ?? 0; return result; }) as typeof stringify;
    try { return { result: calculate(input), characters }; } finally { JSON.stringify = stringify; }
  };
  const expected = measure(originalRecordStructure), actual = measure(shareRecordStructure);
  assert.deepEqual(actual.result, expected.result); assert.equal(actual.result.tables, 1); assert.equal(actual.result.rows, 128);
  assert.ok(expected.characters > 5_000_000);
  assert.ok(actual.characters < 1000, "Only key/framing metadata is encoded during the comparison");
  assert.equal(JSON.stringify(actual.result), JSON.stringify(expected.result));
});

test("record-table framing keeps raw records at an exact tie and switches only when strictly smaller", () => {
  for (const length of [33, 34, 35]) {
    const key = "k".repeat(length), records = [{ [key]: "a" }, { [key]: "b" }];
    const table = { recordTable: { columns: [key], rows: [["a"], ["b"]] } };
    const difference = JSON.stringify(table).length - JSON.stringify(records).length;
    assert.equal(difference, 34 - length);
    const actual = shareRecordStructure({ sources: records });
    assert.deepEqual(actual, originalRecordStructure({ sources: records }));
    assert.equal(actual.tables, length === 35 ? 1 : 0);
  }
});

test("literal substitution preserves historical bytes, reference counts and dictionary order for every compression policy", () => {
  const line = "Preserve exact human choices, café cafe\u0301 😀, escaped \\quotes\\, and original acceptance evidence. ";
  const strings = [line, line, line.repeat(2), `${line}\r\n${line}`, `Prefix ${line} suffix`,
    `${line}\ud800`, `${line}\ud801`, line.slice(1), "x".repeat(161), "x".repeat(80)];
  // Repeated overlapping and near-matching fragments, in reproducible order.
  for (let index = 0; index < 48; index++)
    strings.push(`${index % 5}: ${line.slice(index % 13)}${line.repeat(index % 4)}${index % 7}`);
  for (const [phrases, policy] of [[false, undefined], [true, undefined], [true, "joint-v1"]] as const) {
    const plan = legacyLiteralPlan(strings, phrases, policy);
    const oldValues: Record<string, string> = {}, newValues: Record<string, string> = {};
    for (const text of ["", "short", ...strings]) {
      const expected = legacyLiteralEncoding(text, plan, oldValues);
      const actual = encodeLiteralSharing(text, plan, newValues);
      assert.equal(JSON.stringify({ value: actual.value, references: actual.references }), JSON.stringify(expected));
      assert.equal(JSON.stringify(newValues), JSON.stringify(oldValues));
    }
    const wire = shareRepeatedText({ sources: strings.map((text, index) => ({ id: `s-${index}`, text })) }, false, phrases, [], policy);
    assert.deepEqual(decodeContext<{ sources: { id: string; text: string }[] }>(wire.data).sources.map(r => r.text), strings);
  }
  assert.deepEqual(encodeLiteralSharing("", [], {}).value, "");
});

test("large repeated literal packets stop impossible passes without retaining a new cache or changing any wire bytes", () => {
  const strings = Array.from({ length: 256 }, (_, index) =>
    `Exact independent original ${index.toString().padStart(4, "0")}: ${String.fromCharCode(0x400 + index).repeat(96)}`);
  const plan = legacyLiteralPlan([...strings, ...strings], false);
  assert.equal(plan.length, strings.length);
  const oldValues: Record<string, string> = {}, newValues: Record<string, string> = {};
  let passes = 0;
  for (const value of [...strings, ...strings]) {
    const expected = legacyLiteralEncoding(value, plan, oldValues), actual = encodeLiteralSharing(value, plan, newValues);
    assert.deepEqual({ value: actual.value, references: actual.references }, expected);
    assert.equal(actual.references, 1);
    passes += actual.passes;
  }
  assert.equal(passes, strings.length * (strings.length + 1));
  assert.ok(passes < 0.51 * plan.length * strings.length * 2, "Skip all candidates after exact replacement");
  assert.equal(JSON.stringify(newValues), JSON.stringify(oldValues));
  // Stop with literal fragments still present when every remaining candidate is
  // too long, without discarding the fragments or reinterpreting them.
  const fragments = encodeLiteralSharing(`a${strings[0]}z`, plan, {});
  assert.equal(fragments.passes, 1);
  assert.deepEqual(fragments.value, { textParts: ["a", { sharedTextID: "text-1" }, "z"] });
  assert.equal(encodeLiteralSharing("unrelated short input", plan, {}).passes, 0);
});

test("indexed literal encoding preserves ordered exact matches, fragments, duplicate plans and dictionary insertion", () => {
  const line = "Preserve exact café cafe\u0301 😀 \\quoted\\ human evidence and acceptance details. ".repeat(2);
  const strings = [line, line, `${line}\r\n${line}`, `${line}\ud800`, `${line}\ud801`, `Prefix ${line} suffix`];
  for (const [phrases, policy] of [[false, undefined], [true, undefined], [true, "joint-v1"]] as const) {
    const plan = Object.freeze(legacyLiteralPlan(strings, phrases, policy)), encode = createLiteralSharingEncoder(plan);
    const expectedValues: Record<string, string> = {}, actualValues: Record<string, string> = {};
    for (const value of [...strings].reverse().concat(["", "unrelated", `a${line}z`, ...strings])) {
      const expected = legacyLiteralEncoding(value, plan, expectedValues), actual = encode(value, actualValues);
      assert.deepEqual({ value: actual.value, references: actual.references }, expected);
      assert.equal(JSON.stringify(actualValues), JSON.stringify(expectedValues));
    }
  }
  for (const plan of [["same", "same", "tail"], ["aa", "bb", "a"], ["long", "a"], []]) {
    const encode = createLiteralSharingEncoder(plan), actualValues = {}, expectedValues = {};
    for (const value of [...plan].reverse().concat(["aalongbb", "missing", ...plan])) {
      const expected = encodeLiteralSharing(value, plan, expectedValues), actual = encode(value, actualValues);
      assert.deepEqual({ value: actual.value, references: actual.references }, { value: expected.value, references: expected.references });
      assert.deepEqual(Object.entries(actualValues), Object.entries(expectedValues));
    }
  }
  const first = createLiteralSharingEncoder(["same", "same"])("same", {});
  assert.deepEqual(first.value, { sharedTextID: "text-1" });
});

test("indexed literal encoding retains the existing encoder for unsorted, empty and malformed plans", () => {
  for (const plan of [["a", "aa"], ["long", "", "a"], ["", "a"], ["aa", "a", "aaa"], [null, "a"], ["aa", undefined]] as unknown as string[][]) {
    const encode = createLiteralSharingEncoder(plan);
    for (const value of ["", "a", "aa", "aaa", "longlong"]) {
      const expectedValues = {}, actualValues = {};
      let expected: ReturnType<typeof encodeLiteralSharing>;
      try { expected = encodeLiteralSharing(value, plan, expectedValues); }
      catch { assert.throws(() => encode(value, actualValues)); continue; }
      assert.deepEqual(encode(value, actualValues), expected);
      assert.deepEqual(actualValues, expectedValues);
    }
  }
});

test("large exact-field literal indexes avoid candidate scans without caching encoded evidence", () => {
  const strings = Array.from({ length: 512 }, (_, index) => `${index.toString().padStart(4, "0")}-${"x".repeat(100)}`);
  const plan = Object.freeze([...strings]), encode = createLiteralSharingEncoder(plan);
  const expectedValues = {}, actualValues = {};
  let oldPasses = 0, indexedPasses = 0;
  for (const value of [...strings].reverse().concat(strings)) {
    const expected = encodeLiteralSharing(value, plan, expectedValues), actual = encode(value, actualValues);
    assert.deepEqual({ value: actual.value, references: actual.references }, { value: expected.value, references: expected.references });
    oldPasses += expected.passes; indexedPasses += actual.passes;
  }
  assert.equal(oldPasses, 512 * 513); assert.equal(indexedPasses, 1024);
  assert.equal(JSON.stringify(actualValues), JSON.stringify(expectedValues));
  const one = encode(strings[0]!, {}), two = encode(strings[0]!, {});
  assert.notEqual(one.value, two.value, "Each field still owns a fresh encoded reference object");
  assert.deepEqual(plan, strings);
});

test("repeated full-field frequencies prove literal admission without substring scans or a new cache", () => {
  const strings = Array.from({ length: 512 }, (_, index) => `${index.toString().padStart(4, "0")}-${"x".repeat(100)}`);
  const inputs = [...strings, ...strings], expected = legacyLiteralPlan(inputs, false);
  const memo = new LiteralSharingCache({ entries: 0, bytes: 0 }), indexOf = String.prototype.indexOf;
  let searches = 0;
  String.prototype.indexOf = function(search: string, position?: number) { searches++; return indexOf.call(this, search, position); };
  let plan: readonly string[];
  try { plan = memo.plan(inputs, false); } finally { String.prototype.indexOf = indexOf; }
  assert.deepEqual(plan, expected); assert.equal(searches, 0);
  assert.deepEqual(memo.profile(), { hits: 0, misses: 1, entries: 0, bytes: 0 });
});

test("literal admission skips originals too short to contain a candidate while preserving the historical plan", () => {
  const strings = Array.from({ length: 512 }, (_, index) => String.fromCharCode(0x400 + index).repeat(80 + index));
  const expected = legacyLiteralPlan(strings, false), memo = new LiteralSharingCache({ entries: 0, bytes: 0 });
  const indexOf = String.prototype.indexOf;
  let searches = 0;
  String.prototype.indexOf = function(search: string, position?: number) { searches++; return indexOf.call(this, search, position); };
  let plan: readonly string[];
  try { plan = memo.plan(strings, false); } finally { String.prototype.indexOf = indexOf; }
  assert.deepEqual(plan, expected); assert.deepEqual(plan, []);
  assert.equal(searches, 512 * 513 / 2 + 512, "Only long-enough originals are searched, including each candidate's exhausted self-match");
  assert.ok(searches < 0.51 * (512 * 512 + 512));
});

test("literal compression memo preserves the historical plan for ordered duplicates, substrings, phrase limits and Unicode", () => {
  const memo = new LiteralSharingCache(), line = "Keep original café, cafe\u0301, 😀 and \\quoted\\ details without guessing intended recovery behavior. ";
  const cases = [[], [line], [line, line], [line.repeat(2)], [line, `First\r\n${line}\nLast`, line.slice(1)],
    ["a".repeat(81), "b".repeat(81), "a".repeat(81)], [line + "\ud800", line + "\ud801", line + "\ud800"],
    Array.from({ length: 4 }, (_, i) => `${i}: ${line.repeat(700)}`)];
  for (const strings of cases) for (const [phrases, policy] of [[false, undefined], [true, undefined], [true, "joint-v1"]] as const) {
    const expected = legacyLiteralPlan(strings, phrases, policy), before = memo.profile();
    assert.deepEqual(memo.plan(strings, phrases, policy), expected);
    assert.deepEqual(memo.plan([...strings], phrases, policy), expected);
    assert.equal(memo.profile().hits, before.hits + 1);
  }
});

test("literal compression cache keys distinguish exact order, repetition, policy and lone surrogates and enforce both retention bounds", () => {
  const memo = new LiteralSharingCache({ entries: 2, bytes: 4096 }), text = "x".repeat(100);
  for (const strings of [[text, text], [text, text, text], [text + "\ud800", text + "\ud800"], [text + "\ud801", text + "\ud801"]]) memo.plan(strings, false);
  assert.equal(memo.profile().misses, 4); assert.ok(memo.profile().entries <= 2); assert.ok(memo.profile().bytes <= 4096);
  const before = memo.profile(); memo.plan([text, text], false); assert.equal(memo.profile().misses, before.misses + 1, "Evicted plans are recomputed, not fabricated");
  const full = memo.profile(); memo.plan([text.repeat(100), text.repeat(100)], false);
  assert.equal(memo.profile().bytes, full.bytes, "Oversized plans cannot evict/retain an unbounded text graph");
  assert.ok(Object.isFrozen(memo.plan([text, text], false)), "Callers cannot corrupt a retained plan");
  const reversed = new LiteralSharingCache(); reversed.plan([text, text + "y"], false); reversed.plan([text + "y", text], false);
  reversed.plan([text, text + "y"], true); reversed.plan([text, text + "y"], true, "joint-v1");
  assert.equal(reversed.profile().misses, 4);
});

test("overlapping literal probes preserve exact plans without JSON-escaping input strings or adding retained caches", t => {
  let stringSerializations = 0;
  const stringify = JSON.stringify;
  t.mock.method(JSON, "stringify", (value: unknown, ...args: unknown[]) => {
    if (typeof value === "string") stringSerializations++;
    return Reflect.apply(stringify, JSON, [value, ...args]) as string;
  });
  const memo = new LiteralSharingCache(), originals = Array.from({ length: 128 }, (_, index) =>
    `Original ${index.toString().padStart(4, "0")}: preserve human wording, café cafe\u0301 😀, \\escapes\\ and \ud800${index}. `.repeat(2));
  for (let probe = 0; probe < 32; probe++) {
    const selected = originals.slice(probe, probe + 80), strings = [...selected, ...selected];
    assert.deepEqual(memo.plan(strings, false), legacyLiteralPlan(strings, false));
  }
  const profile = memo.profile();
  assert.equal(stringSerializations, 0, "Fingerprint exact UTF-16 units directly rather than JSON-escaping every repeated input");
  assert.ok(profile.bytes <= 2 * 1024 * 1024);
  const bounded = new LiteralSharingCache({ entries: 2, bytes: 4096 });
  for (const text of originals) {
    assert.deepEqual(bounded.plan([text, text], false), legacyLiteralPlan([text, text], false));
    const current = bounded.profile();
    assert.ok(current.bytes <= 4096 && current.entries <= 2);
  }
  const large = originals[0]!.repeat(100), before = bounded.profile();
  assert.deepEqual(bounded.plan([large, large], false), legacyLiteralPlan([large, large], false));
  assert.equal(bounded.profile().bytes, before.bytes, "Oversized plans must not evict or retain large buffers");
  const disabled = new LiteralSharingCache({ entries: 0, bytes: 0 });
  disabled.plan([originals[0]!, originals[0]!], false);
  assert.equal(disabled.profile().bytes, 0);
  const boundaries = new LiteralSharingCache();
  for (const strings of [["a", "bc"], ["ab", "c"], ["a", "bc", "bc"], ["\ud800"], ["\ud801"], ["\ufffd"],
    ["\0", ":"], ["\0:"], [], [""], ["", ""]])
    assert.deepEqual(boundaries.plan(strings, false), legacyLiteralPlan(strings, false));
  assert.equal(boundaries.profile().misses, 11, "Framing, empty fields, repetitions and distinct UTF-16 units remain distinct");
});

test("reusing a literal plan always renders current pending questions and metadata, never a cached context or verdict", () => {
  const text = "Literal-only fixture that retains each original human decision and exact supporting evidence. ".repeat(3);
  const first = { revision: 1, sources: [{ id: "literal-source", text }], questions: [{ id: "old-question", text: "Old short choice?", status: "pending" }] };
  const packed = shareRepeatedText(first), before = literalSharingCache.profile();
  const next = { revision: 2, sources: [{ id: "literal-source", text }], questions: [{ id: "new-question", text: "New short choice?", status: "answered" }] };
  const current = shareRepeatedText(next); assert.equal(literalSharingCache.profile().hits, before.hits + 1);
  assert.deepEqual(decodeContext<typeof next>(current.data).questions, next.questions);
  assert.equal(decodeContext<typeof next>(current.data).revision, 2);
  assert.notDeepEqual(current.data, packed.data);
  const changed = { ...next, questions: [{ ...next.questions[0]!, text: text + "A new foundational choice" }] };
  const cold = literalSharingCache.profile(); const updated = shareRepeatedText(changed);
  assert.equal(literalSharingCache.profile().misses, cold.misses + 1);
  assert.deepEqual(decodeContext<typeof changed>(updated.data).questions, changed.questions);
});

const empty = (): Analysis => ({ summary: "Updated interpretation", goals: ["Changed goal"], actors: [], assumptions: [],
  questions: [], requirements: [], retireQuestions: [], organization: [], assessments: [],
  scopeAssessment: { confidence: "low", explanation: "Partial work" } });

/** Independent reference decoder for exact wire round-trip checks. */
function decodeContext<T>(input: unknown): T {
  const data = input as { identifierTable?: { values: string[] }; sharedText?: { values: Record<string, string> } };
  const decode = (value: unknown, field = ""): unknown => {
    if (typeof value === "number" && data.identifierTable && field !== "sharedTextID"
      && (field === "id" || field.endsWith("ID") || field.endsWith("IDs") || field === "dependencies")) {
      assert.ok(Number.isInteger(value) && value >= 0 && value < data.identifierTable.values.length);
      return data.identifierTable.values[value];
    }
    if (Array.isArray(value)) return value.map((item) => decode(item, field));
    if (value && typeof value === "object") {
      const object = value as Record<string, unknown>;
      if (Object.keys(object).length === 1 && object.recordTable) {
        const table = object.recordTable as { columns: string[]; rows: unknown[][]; absent?: number[][] };
        const absent = new Set(table.absent?.map(([row, column]) => `${row}:${column}`));
        return table.rows.map((row, r) => Object.fromEntries(table.columns.flatMap((key, c) =>
          absent.has(`${r}:${c}`) ? [] : [[key, decode(row[c], key)]])));
      }
      if (Object.keys(object).length === 1 && typeof object.sharedTextID === "string") {
        assert.ok(data.sharedText && Object.hasOwn(data.sharedText.values, object.sharedTextID));
        return data.sharedText.values[object.sharedTextID];
      }
      if (Object.keys(object).length === 1 && Array.isArray(object.textParts)) return object.textParts.map((item) => decode(item)).join("");
      return Object.fromEntries(Object.entries(object).map(([key, item]) => [key, decode(item, key)]));
    }
    return value;
  };
  const decoded = decode(input) as { reviewSnapshotEncoding?: unknown; sources?: { requirementID?: string; text: unknown }[];
    requirements?: { id: string; statement: string; acceptance: string[] }[] };
  if (decoded.reviewSnapshotEncoding) for (const source of decoded.sources ?? []) {
    const ref = (source.text as { reviewSnapshotReference?: { requirementID: string; decision: string; addendum: string } })?.reviewSnapshotReference;
    if (!ref) continue;
    const requirement = decoded.requirements!.find((r) => r.id === ref.requirementID)!;
    assert.equal(source.requirementID, requirement.id);
    source.text = `Requirement ${requirement.id}: ${requirement.statement}\nAcceptance scenarios: ${JSON.stringify(requirement.acceptance)}\nHuman decision: ${ref.decision}\nAddendum: ${ref.addendum}`;
  }
  return decoded as T;
}

test("joint-v1 phrase pooling round-trips exact Unicode, punctuation, whitespace and source identities deterministically",()=>{
  const phrase="Preserve café, cafe\u0301, 🙂, ‘quoted words’, \\literal\\ paths and every original human condition without choosing precedence between genuinely conflicting decisions.";
  const input={sources:Array.from({length:12},(_,i)=>({id:`source-${i}`,kind:"answer",questionID:`question-${i}`,text:`Original ${i}\r\n${phrase}  ${phrase}\t${i}: ${phrase}\nEnd ${i}.`}))};
  const packed=shareRepeatedText(input,true,true,[],"joint-v1"),decoded=decodeContext<typeof input>(packed.data);
  assert.deepEqual(decoded.sources,input.sources);assert.ok(JSON.stringify(packed.data).length<JSON.stringify(input).length);
  assert.deepEqual(shareRepeatedText(input,true,true,[],"joint-v1"),packed);
  assert.deepEqual(shareRepeatedText(input,true,true),shareRepeatedText(input,true,true,[],undefined),"Existing phrase policy stays byte-for-byte unchanged");
});

function snapshotHeavyProject(store: ProjectStore, count: number) {
  const p = store.create("Project-wide approval context", "Preserve exact project-wide constraints", { providerID: "openai", modelID: "fixture" });
  for (let i = 0; i < count; i++) {
    const acceptance = Array.from({ length: 8 }, (_, n) => `Scenario ${i}-${n}: retain the original observable order behavior exactly.`);
    const r = { id: `requirement-${i}`, epicID: "project", status: "accepted" as const,
      statement: `Project-wide behavior ${i}: retain the specific order lifecycle and its visible recovery rules.`,
      rationale: "Generated explanation", acceptance, sourceIDs: [p.sources[0]!.id, `approval-${i}`, `answer-${i}`], reviewNote: "" };
    p.requirements.push(r);
    p.sources.push({ id: `approval-${i}`, kind: "confirmation", epicID: "project", requirementID: r.id,
      text: `Requirement ${r.id}: ${r.statement}\nAcceptance scenarios: ${JSON.stringify(acceptance)}\nHuman decision: accepted\nAddendum: ` },
      { id: `answer-${i}`, kind: "answer", epicID: "project", questionID: `question-${i}`, text: `Keep the original recovery behavior for order category ${i}, including retained history.` });
    p.questions.push({ id: `question-${i}`, epicID: "project", status: "answered", sourceID: `answer-${i}`,
      text: `What recovery behavior should order category ${i} retain?`, whyItMatters: "Recovery matters", evidenceIDs: [p.sources[0]!.id],
      options: [{ label: `Keep category ${i}`, consequence: `Preserve existing category ${i} behavior` }, { label: `Change category ${i}`, consequence: `Specify category ${i} behavior` }] });
  }
  return p;
}

test("current-spec requests proactively remove generated background detail while retaining exact human evidence and current rules", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = snapshotHeavyProject(store, 5);
    for (const r of p.requirements) r.rationale = `Generated rationale for ${r.id}: ` + "Redundant explanatory background. ".repeat(40);
    const q = p.questions[0]!, answer = p.sources.find((s) => s.id === q.sourceID)!;
    answer.text = q.options[0]!.label;
    q.options[1]!.consequence += " Unselected generated alternative. ".repeat(30);
    p.sources.push({ id: "human-addendum", kind: "confirmation", epicID: "project", requirementID: "requirement-1",
      text: "Human exception: keep receipts even after cancellation.\r\n", reviewAddendum: true });
    p.requirements[1]!.sourceIDs.push("human-addendum");
    const target = { id: "target", epicID: "inbox", status: "proposed" as const, statement: "Display saved receipts",
      rationale: "Target reasoning remains visible", acceptance: ["A saved receipt is readable"], sourceIDs: [p.sources[0]!.id] };
    p.requirements.push(target);
    const before = structuredClone(p), task = { recordIDs: [target.id], isolatedTask: true, gapExploration: true, compactWorkflowInstructions: true };
    const old = planContext(p, task), current = planContext(p, { ...task, currentSpecification: true });
    const previous = decodeContext<{ sources: Project["sources"]; questions: Project["questions"]; requirements: Project["requirements"] }>(old.data);
    const data = decodeContext<typeof previous>(current.data);
    assert.ok(current.manifest.characters < old.manifest.characters * .85);
    assert.deepEqual(data.sources, previous.sources, "Every human source remains byte-for-byte exact");
    assert.deepEqual(new Set(current.manifest.includedIDs), new Set(old.manifest.includedIDs));
    for (const r of data.requirements) {
      const original = p.requirements.find((item) => item.id === r.id)!;
      assert.equal(r.statement, original.statement); assert.deepEqual(r.acceptance, original.acceptance);
      assert.deepEqual(r.sourceIDs, original.sourceIDs); assert.equal(r.status, original.status);
      assert.equal(r.rationale, r.id === target.id ? original.rationale : undefined);
    }
    assert.deepEqual(data.questions[0]!.options[0], q.options[0]);
    assert.deepEqual(data.questions[0]!.options[1], { label: q.options[1]!.label });
    assert.deepEqual(data.questions[1]!.options, p.questions[1]!.options, "Freeform answers cannot discard alternatives");
    assert.deepEqual(p, before, "Original history and generated explanations stay available in storage");
    console.log(JSON.stringify({ comparison: "current-spec-background-detail", before: old.manifest.characters, after: current.manifest.characters }));
  } finally { store.close(); }
});

test("bounded repeated-phrase sharing reduces distinct human prose without changing exact text or evidence identity", () => {
  const clause = "Preserve every original decision, including its exact punctuation and provenance, while keeping recovery behavior observable to the owner.";
  const sources = Array.from({ length: 80 }, (_, i) => ({ id: `human-${i}`, kind: "note", epicID: "project",
    text: `Exception ${i}:\r\n${clause} This exception applies to area ${i}; keep 🛼 and spacing exactly.  ` }));
  const data = { sources, requirements: [], questions: [] };
  const plain = shareRepeatedText(data, true), shared = shareRepeatedText(data, true, true);
  assert.ok(JSON.stringify(shared.data).length < JSON.stringify(data).length * 0.8);
  assert.ok(JSON.stringify(shared.data).length < JSON.stringify(plain.data).length);
  assert.deepEqual(decodeContext<{ sources: typeof sources }>(shared.data).sources, sources);
  const manifest = { revision: 1, focusEpicID: "project", characters: 0, budget: 96000, includedIDs: sources.map((s) => s.id), omittedIDs: [], epicIDs: ["project"] };
  assert.deepEqual(retrievalEvidenceBasis({ data, manifest }), retrievalEvidenceBasis({ data: shared.data, manifest }));
  assert.deepEqual(shareRepeatedText(data, true, true), shared, "Encoding is deterministic and does not mutate input");
});

test("canonical approval snapshots round-trip losslessly with identical evidence identities and exact addenda", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = snapshotHeavyProject(store, 3), r = p.requirements[1]!, approval = p.sources.find((s) => s.id === "approval-1")!;
    const addendum = "  Keep this human exception exactly.\r\nDo not infer that earlier choices were resolved.  ";
    approval.text += addendum; approval.reviewAddendum = true; r.reviewNote = addendum;
    const historical = p.requirements[2]!;
    p.sources.push({ id: "older-rejection", epicID: "project", kind: "rejection", requirementID: historical.id,
      text: `Requirement ${historical.id}: ${historical.statement}\nAcceptance scenarios: ${JSON.stringify(historical.acceptance)}\nHuman decision: rejected\nAddendum:  Earlier human rejection remains history.\r\n` });
    historical.sourceIDs.push("older-rejection");
    p.sources.push({ id: "unknown-review", epicID: "project", kind: "confirmation", requirementID: r.id, text: "Unrecognized approval prose must remain exact.\r\n" });
    r.sourceIDs.push("unknown-review");
    const before = structuredClone(p), task = { isolatedTask: true, gapExploration: true, focusEpicID: "project", recordIDs: [p.requirements[0]!.id], expandMandatory: true };
    const full = planContext(p, task), compact = planContext(p, { ...task, compactReviewSnapshots: true });
    const decoded = decodeContext<{ sources: Project["sources"]; requirements: Project["requirements"] }>(compact.data);
    const original = decodeContext<typeof decoded>(full.data);
    assert.deepEqual(decoded.sources, original.sources); assert.deepEqual(decoded.requirements, original.requirements);
    assert.deepEqual(retrievalEvidenceBasis(compact), retrievalEvidenceBasis(full));
    assert.ok(JSON.stringify(compact.data).includes("reviewSnapshotReference"));
    assert.equal(decoded.sources.find((s) => s.id === approval.id)!.text, approval.text);
    assert.equal(decoded.sources.find((s) => s.id === "unknown-review")!.text, p.sources.at(-1)!.text);
    assert.deepEqual(p, before);
    const future = structuredClone(compact);
    (future.data as { reviewSnapshotEncoding: { format: number } }).reviewSnapshotEncoding.format = 99;
    assert.throws(() => retrievalEvidenceBasis(future), /Unsupported lossless approval/);
    const missing = structuredClone(compact);
    (missing.data as { requirements: unknown[] }).requirements = [];
    assert.throws(() => retrievalEvidenceBasis(missing), /Invalid lossless approval/);
    // Ambiguous envelopes and historical wording that differs cannot use a reference.
    approval.text += "\nAddendum: ambiguous second marker";
    historical.statement += " Changed after that approval.";
    const changed = planContext(p, { ...task, compactReviewSnapshots: true });
    assert.equal((changed.data as { sources: { id: string; text: unknown }[] }).sources.find((s) => s.id === approval.id)!.text, approval.text);
    assert.equal((changed.data as { sources: { id: string; text: unknown }[] }).sources.find((s) => s.id === "approval-2")!.text,
      p.sources.find((s) => s.id === "approval-2")!.text);
  } finally { store.close(); }
});

test("near-cap workflow finals recover across repeated reopen without replay or evidence changes", async () => {
  const root = join(process.cwd(), ".reqwizit-state", "tests"); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "approval-wire-upgrade-")), path = join(directory, "projects.sqlite");
  let store = new ProjectStore(path);
  try {
    const p = snapshotHeavyProject(store, 71);
    store.close();
    const db = new Database(path);
    db.transaction(() => {
      db.prepare("UPDATE projects SET payload = ? WHERE id = ?").run(JSON.stringify(p), p.id);
      db.prepare("UPDATE revisions SET payload = ? WHERE project_id = ? AND revision = ?").run(JSON.stringify(p), p.id, p.revision);
    })(); db.close(); store = new ProjectStore(path);
    const original = store.get(p.id); let calls = 0;
    // Curate an older no-policy pending package. Fresh above-target work now
    // stages; an upgrade must still finish this compatible saved legacy call.
    const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
    const record = original.requirements[0]!, recordIDs = [record.id], epicIDs = ["project"], kind = "workflow" as const;
    const semantic = hash({ version: "epic-workflow-v1", kind, epicIDs,
      evidence: [[record.id, gapEvidence(original)({ ...record, epicID: "project" }).inputKey]],
      epics: original.epics.filter((e) => epicIDs.includes(e.id)).map((e) => ({ id: e.id, purpose: e.purpose, dependencies: e.dependencies })),
      research: original.research.filter((r) => epicIDs.includes(r.epicID)) });
    const review = { format: 1 as const, epicID: "project", epicIDs, kind, recordIDs,
      packageID: hash({ kind, epicIDs, recordIDs }), inputKey: semantic };
    const legacy = epicReviewContext(original, review);
    review.inputKey = hash({ semantic, exact: retrievalEvidenceBasis(legacy).key });
    const old = store.beginJob(p.id, p.revision).job; store.claimJob(old.id, Date.now() + 60000);
    store.checkpointRetrieval(old.id, { format: 1, research: false, stages: [], attempts: 0 }, legacy.manifest);
    store.failJob(old.id, "failed", "Older binary paused before the near-cap request");
    assert.equal(planEpicReview(original, store.epicReviewHistory(p.id), "project").tasks.find((t) => t.review.packageID === review.packageID)?.prior?.id, old.id, "Curated legacy input must match the exact reconstructed policy");
    store.finishJob = () => { throw new Error("Interrupted after the exact final checkpoint"); };
    const failed = await new DiscoveryService(store, { async analyze(_project, { context }) {
      calls++; assert.match(JSON.stringify(context.data), /reviewSnapshotReference/);
      assert.ok(context.manifest.characters <= 96000);
      return { summary: "Bounded review", goals: [], actors: [], assumptions: [], questions: [], requirements: [], retireQuestions: [], organization: [], assessments: [] };
    } }).analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "project" });
    assert.equal(failed.status, "failed", failed.diagnostic); assert.ok(failed.retrievalWork?.final, failed.diagnostic);
    assert.equal(failed.retrievalWork.attempts, 1); assert.deepEqual(store.get(p.id), original);
    store.close(); store = new ProjectStore(path);
    const recovered = await new DiscoveryService(store, { async analyze() { assert.fail("Do not replay completed model output after representation recovery"); } })
      .analyze(p.id, p.revision, { gapMode: "epic", focusEpicID: "project" });
    assert.equal(recovered.status, "completed", recovered.diagnostic); assert.equal(recovered.retrievalWork!.attempts, 1);
    assert.equal(calls, 1); assert.deepEqual(store.getJob(failed.id), failed);
    const snapshot = store.get(p.id), jobs = store.jobs(p.id);
    assert.deepEqual(snapshot.sources, original.sources); assert.deepEqual(snapshot.requirements, original.requirements);
    for (let reopen = 0; reopen < 2; reopen++) {
      store.close(); store = new ProjectStore(path);
      assert.deepEqual(store.get(p.id), snapshot); assert.deepEqual(store.jobs(p.id), jobs);
    }
    const plan = planEpicReview(snapshot, store.epicReviewHistory(p.id), "project", [], (revision) => store.get(p.id, revision));
    assert.equal(plan.tasks.find((t) => t.review.packageID === recovered.context!.epicReview!.packageID)!.state, "reviewed");
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("distributed project-wide approval history fits without dropping questions, requirements or human sources", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = snapshotHeavyProject(store, 65), before = structuredClone(p);
    const task = { isolatedTask: true, gapExploration: true, focusEpicID: "project", recordIDs: [p.requirements[0]!.id], expandMandatory: true, deferWorkspaceEvidence: true };
    let originalCharacters = 0;
    assert.throws(() => planContext(p, task), (error) => {
      assert.ok(error instanceof ContextBudgetError); originalCharacters = error.manifest.characters; return true;
    });
    const compact = planContext(p, { ...task, compactReviewSnapshots: true });
    assert.ok(compact.manifest.characters <= 96000);
    const decoded = decodeContext<{ sources: Project["sources"]; requirements: Project["requirements"]; questions: Project["questions"] }>(compact.data);
    for (const source of p.sources) assert.equal(decoded.sources.find((s) => s.id === source.id)!.text, source.text);
    for (const requirement of p.requirements) {
      const actual = decoded.requirements.find((r) => r.id === requirement.id)!;
      assert.equal(actual.statement, requirement.statement); assert.deepEqual(actual.acceptance, requirement.acceptance);
    }
    for (const question of p.questions) {
      const actual = decoded.questions.find((q) => q.id === question.id)!;
      assert.equal(actual.text, question.text); assert.deepEqual(actual.options, question.options); assert.equal(actual.sourceID, question.sourceID);
    }
    assert.deepEqual(p, before);
    const workflow = epicReviewContext(p, { format: 1, packageID: "approval-heavy-fixture", inputKey: "0".repeat(64),
      epicID: "project", epicIDs: ["project"], kind: "workflow", recordIDs: [p.requirements[0]!.id] });
    assert.ok(workflow.manifest.characters <= 96000); assert.match(JSON.stringify(workflow.data), /reviewSnapshotReference/);
    console.log(JSON.stringify({ comparison: "lossless-project-wide-approval-snapshots", requirements: p.requirements.length, originalCharacters, characters: workflow.manifest.characters }));
  } finally { store.close(); }
});

test("oversized saved-response and refinement tasks use exact snapshot/phrase fallback and a bounded mandatory-only allowance", () => {
  const store = new ProjectStore(":memory:");
  try {
    for (const [count, submissionFollowup, refinementFollowup] of [[65, false, false], [80, true, false], [80, false, true]] as const) {
      const p = snapshotHeavyProject(store, count), before = structuredClone(p);
      const task = { isolatedTask: true, submissionFollowup, refinementFollowup, focusEpicID: "project", recordIDs: [p.requirements[0]!.id], expandMandatory: true };
      let previousCharacters = 0;
      assert.throws(() => planContext(p, task), (error) => { assert.ok(error instanceof ContextBudgetError); previousCharacters = error.manifest.characters; return true; });
      const context = planExactTaskContext(p, task);
      assert.ok(context.manifest.characters <= (submissionFollowup || refinementFollowup ? 144000 : 96000));
      assert.ok(context.manifest.characters < previousCharacters);
      const exact = decodeContext<{ sources: Project["sources"]; questions: Project["questions"]; requirements: Project["requirements"] }>(context.data);
      for (const source of p.sources) assert.deepEqual(exact.sources.find((s) => s.id === source.id), source);
      for (const r of p.requirements) {
        const record = exact.requirements.find((item) => item.id === r.id)!;
        assert.equal(record.statement, r.statement); assert.deepEqual(record.acceptance, r.acceptance); assert.deepEqual(record.sourceIDs, r.sourceIDs);
      }
      for (const q of p.questions) {
        const record = exact.questions.find((item) => item.id === q.id)!;
        assert.equal(record.text, q.text); assert.deepEqual(record.options, q.options); assert.equal(record.sourceID, q.sourceID);
      }
      assert.deepEqual(p, before);
      console.log(JSON.stringify({ comparison: "oversized-exact-task-recovery", count, previousCharacters, characters: context.manifest.characters, budget: context.manifest.budget }));
    }
    const small = snapshotHeavyProject(store, 2), task = { isolatedTask: true, recordIDs: [small.requirements[0]!.id], expandMandatory: true };
    assert.deepEqual(planExactTaskContext(small, task), planContext(small, task), "Already fitting tasks retain their original bytes and identities");
    small.sources.push({ id: "indivisible-input", epicID: "project", kind: "note", text: createHash("sha256").update("unique").digest("hex").repeat(3000) });
    assert.throws(() => planExactTaskContext(small, { ...task, submissionFollowup: true }), ContextBudgetError, "Oversized indivisible human evidence remains blocked");
  } finally { store.close(); }
});

test("large legacy size-blocked saved input reopens and finishes exactly once without reapplying human evidence", async () => {
  const parent = join(process.cwd(), ".reqwizit-state", "tests"); mkdirSync(parent, { recursive: true });
  const directory = mkdtempSync(join(parent, "saved-input-exact-upgrade-")), file = join(directory, "state.sqlite");
  let store = new ProjectStore(file); let queue: DiscoveryQueue | undefined;
  try {
    const fixture = snapshotHeavyProject(store, 80); store.close();
    const db = new Database(file);
    db.transaction(() => {
      db.prepare("UPDATE projects SET payload = ? WHERE id = ?").run(JSON.stringify(fixture), fixture.id);
      db.prepare("UPDATE revisions SET payload = ? WHERE project_id = ? AND revision = ?").run(JSON.stringify(fixture), fixture.id, fixture.revision);
    })(); db.close(); store = new ProjectStore(file);
    const q = fixture.questions[0]!;
    const input = store.enqueue(fixture.id, { id: crypto.randomUUID(), auto: false, research: false, input: {
      type: "answer", questionID: q.id, questionText: q.text, sourceID: q.sourceID, answer: { kind: "answer", text: "  Preserve the explicit recovery rule, including this exception.\r\n" },
    } });
    store.applyQueued(fixture.id); const project = store.get(fixture.id), saved = store.submissions(fixture.id).find((s) => s.id === input.id)!;
    assert.throws(() => planContext(project, { isolatedTask: true, submissionFollowup: true, requiredEpicIDs: ["project"], recordIDs: [saved.appliedSourceID!, q.id], expandMandatory: true }), (error) => {
      assert.ok(error instanceof ContextBudgetError); saved.status = "needs-attention";
      const { revision, characters, budget, epicIDs, sectionCharacters } = error.manifest;
      saved.contextBlock = { revision, characters, budget, epicIDs, sectionCharacters }; saved.diagnostic = error.message; return true;
    });
    store.saveSubmission(saved); store.close(); store = new ProjectStore(file);
    assert.deepEqual(store.get(project.id), project); assert.deepEqual(store.submissions(project.id)[0], saved);
    let calls = 0, discoveryCalls = 0;
    queue = new DiscoveryQueue(new DiscoveryService(store, { async analyze(snapshot, { context }) {
      calls++; assert.ok(context.manifest.characters <= 144000);
      const data = decodeContext<{ sources: Project["sources"] }>(context.data);
      for (const source of project.sources) assert.deepEqual(data.sources.find((s) => s.id === source.id), source);
      if (context.manifest.refinementPair) return { ...empty(), goals: [], scopeAssessment: undefined,
        resolutionCheck: { format: 1, outcome: "distinct", explanation: "Fixture behaviors have distinct scopes." } };
      discoveryCalls++; assert.deepEqual(snapshot, project);
      return empty();
    } }));
    assert.equal(calls, 0);
    queue.resume(project.id, { processOnly: true, submissionIDs: [saved.id] }); await idle(queue, project.id);
    assert.equal(discoveryCalls, 1); assert.equal(store.submissions(project.id)[0]!.status, "completed");
    assert.equal(store.submissions(project.id)[0]!.appliedSourceID, saved.appliedSourceID);
    assert.deepEqual(store.get(project.id).sources, project.sources);
    await queue.close(); queue = undefined; store.close(); store = new ProjectStore(file);
    assert.equal(store.submissions(project.id)[0]!.status, "completed"); assert.equal(discoveryCalls, 1);
  } finally { await queue?.close(); store.close(); rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); }
});

test("near-limit workflow contexts compact only generated instructions and include the final envelope in the cap", () => {
  const store = new ProjectStore(":memory:");
  try {
    for (const count of [70, 71]) {
      const p = snapshotHeavyProject(store, count), before = structuredClone(p);
      const task = { isolatedTask: true, gapExploration: true, focusEpicID: "project", recordIDs: [p.requirements[0]!.id],
        expandMandatory: true, deferWorkspaceEvidence: true, compactReviewSnapshots: true };
      let priorCharacters = 0;
      try { priorCharacters = planContext(p, task).manifest.characters; }
      catch (error) { assert.ok(error instanceof ContextBudgetError); priorCharacters = error.manifest.characters; }
      const context = epicReviewContext(p, { format: 1, packageID: `near-limit-${count}`, inputKey: "0".repeat(64),
        epicID: "project", epicIDs: ["project"], kind: "workflow", recordIDs: task.recordIDs });
      assert.match(context.manifest.selectionReason ?? "", /Repeated app-owned workflow policies/);
      assert.equal(context.manifest.characters, JSON.stringify(context.data).length);
      assert.ok(context.manifest.characters <= 96000);
      const decoded = decodeContext<{ sources: Project["sources"]; requirements: Project["requirements"]; questions: Project["questions"];
        gapTask?: unknown; limitations: string; epicWorkflowReview: { instruction: string; evidence: string } }>(context.data);
      assert.equal(decoded.gapTask, undefined, "The combined epic instructions replace the redundant legacy lens instructions");
      assert.match(decoded.limitations, /no organization, whole-area assessments/);
      assert.match(decoded.epicWorkflowReview.evidence, /ONE retrieveEvidence batch.*eight/);
      assert.match(decoded.epicWorkflowReview.evidence, /No search\/paging, second load/);
      assert.match(decoded.epicWorkflowReview.instruction, /Preserve human decisions/);
      for (const source of p.sources) assert.equal(decoded.sources.find((s) => s.id === source.id)!.text, source.text);
      for (const r of p.requirements) {
        const actual = decoded.requirements.find((item) => item.id === r.id)!;
        assert.equal(actual.statement, r.statement); assert.deepEqual(actual.acceptance, r.acceptance);
      }
      for (const q of p.questions) {
        const actual = decoded.questions.find((item) => item.id === q.id)!;
        assert.equal(actual.text, q.text); assert.deepEqual(actual.options, q.options); assert.equal(actual.sourceID, q.sourceID);
      }
      assert.deepEqual(p, before);
      console.log(JSON.stringify({ comparison: "near-cap-workflow-instructions", count, priorCharacters, finalCharacters: context.manifest.characters }));
    }
    const oversized = snapshotHeavyProject(store, 80), retained = structuredClone(oversized);
    assert.throws(() => epicReviewContext(oversized, { format: 1, packageID: "still-too-large", inputKey: "0".repeat(64),
      epicID: "project", epicIDs: ["project"], kind: "workflow", recordIDs: [oversized.requirements[0]!.id] }), ContextBudgetError);
    assert.deepEqual(oversized, retained, "Instruction compaction must not raise the cap or drop evidence to force a fit");
  } finally { store.close(); }
});

test("headroom policy explicitly reports indivisible mandatory context above the soft target", () => {
  const store = new ProjectStore(":memory:");
  try {
    const p = snapshotHeavyProject(store, 71), before = structuredClone(p);
    const context = epicReviewContext(p, { format: 1, contextPolicy: "headroom-v1", packageID: "mandatory-floor", inputKey: "0".repeat(64),
      epicID: "project", epicIDs: ["project"], kind: "workflow", recordIDs: [p.requirements[0]!.id] });
    const b = context.manifest.epicContextBudget!;
    assert.ok(b.characters > 72000 && b.characters <= 96000);
    assert.equal(b.aboveTarget, true); assert.ok(b.headroom < 24000);
    assert.equal(b.evidenceReserve, b.headroom);
    const decoded = decodeContext<{ sources: Project["sources"]; requirements: Project["requirements"]; questions: Project["questions"] }>(context.data);
    for (const source of p.sources) assert.equal(decoded.sources.find((s) => s.id === source.id)!.text, source.text);
    for (const r of p.requirements) assert.deepEqual(decoded.requirements.find((item) => item.id === r.id)!.acceptance, r.acceptance);
    assert.equal(decoded.questions.length, p.questions.length);
    assert.deepEqual(p, before);
    console.log(JSON.stringify({ comparison: "mandatory-context-floor-not-forced-under-target", characters: b.characters, headroom: b.headroom }));
  } finally { store.close(); }
});

function seed(store: ProjectStore): Project {
  const initial = store.create("Large area", "  Keep original idea\n", { providerID: "openai", modelID: "fixture" });
  const { job } = store.beginJob(initial.id, initial.revision); store.claimJob(job.id, Date.now() + 60000);
  store.finishJob(job.id, analysisSchema.parse({ ...empty(), summary: "Original global interpretation", questions:
    Array.from({ length: 5 }, (_, i) => ({ epicID: "inbox", text: `Choice ${i}?`, whyItMatters: "w".repeat(11000),
      options: [{ label: "Owner", consequence: "Single user" }, { label: "Team", consequence: "Shared" }] })) }));
  let project = store.get(initial.id);
  for (const q of project.questions) project = store.answer(project.id, project.revision, q.id, { kind: "answer", text: `  Exact ${q.text}\n` });
  return project;
}

async function idle(queue: DiscoveryQueue, id: string) {
  for (let i = 0; i < 100; i++) {
    if (!queue.isActive(id)) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail("Queue did not finish");
}

function corrections(store: ProjectStore, project: Project) {
  return project.questions.map((q) => store.enqueue(project.id, { id: crypto.randomUUID(), auto: false, research: false,
    input: { type: "answer", questionID: q.id, questionText: q.text, sourceID: q.sourceID,
      answer: { kind: "answer", text: `  Corrected ${q.text}\n` } } }));
}

function largeGapProject(store: ProjectStore) {
  let project = seed(store);
  for (let group = 0; group < 2; group++) {
    const job = store.beginJob(project.id, project.revision).job;
    store.claimJob(job.id, Date.now() + 60000);
    store.finishJob(job.id, { ...empty(), organization: group ? [
      { type: "upsert", epicID: "new:other", title: "Other area", purpose: "Independent behavior", dependencies: [] },
    ] : [], requirements: Array.from({ length: 10 }, (_, index) => {
      const i = group * 10 + index;
      return { epicID: group ? "new:other" : "inbox",
        statement: `Behavior ${i}: ${String.fromCharCode(65 + i).repeat(11000)}`, rationale: "Original evidence",
        acceptance: [`Scenario ${i} preserves its behavior`], sourceIDs: [project.sources[0]!.id] };
    }) });
    project = store.get(project.id);
  }
  for (const r of project.requirements) project = store.review(project.id, project.revision, r.id, "accepted", "");
  return project;
}

test("Explore next gaps falls back to exact bounded tasks and rotates only successful explorations", () => {
  const store = new ProjectStore(":memory:");
  try {
    const project = largeGapProject(store), before = structuredClone(project);
    assert.throws(() => planContext(project, { expandMandatory: true }), ContextBudgetError);
    const first = planGapContext(project, []);
    const targetID = first.manifest.gapExploration!.targetRecordID;
    const target = project.requirements.find((r) => r.id === targetID)!;
    assert.ok(first.manifest.characters <= first.manifest.budget);
    assert.equal(first.manifest.characters, JSON.stringify(first.data).length);
    assert.ok(first.manifest.partial && first.manifest.isolatedTask);
    const decoded = decodeContext<{ sources: Project["sources"]; requirements: Project["requirements"]; submissionScope: { explanation: string } }>(first.data);
    assert.deepEqual(decoded.requirements.find((r) => r.id === targetID), target);
    for (const id of target.sourceIDs) assert.deepEqual(decoded.sources.find((s) => s.id === id), project.sources.find((s) => s.id === id));
    assert.match(decoded.submissionScope.explanation, /Explore next gaps.*not a queued submission/);
    assert.match(decoded.submissionScope.explanation, /do not infer preferences from missing records/);
    assert.match(discoveryPrompt(project, first), /Global interpretation is unchanged/);
    const history = (status: import("./model.js").Job["status"]) => [{ id: "previous-gap", projectID: project.id,
      expectedRevision: project.revision, status, model: project.model, leaseUntil: null, context: first.manifest }];
    for (const status of ["failed", "cancelled", "stale", "interrupted"] as const) {
      assert.equal(planGapContext(project, history(status)).manifest.gapExploration!.targetRecordID, targetID);
    }
    const next = planGapContext(project, history("completed"));
    assert.notEqual(next.manifest.focusEpicID, target.epicID, "all-area exploration rotates features, not only records");
    const focused = planGapContext(project, history("completed"), target.epicID);
    // This smaller full feature may fit. If it needs fallback, it must stay in scope.
    assert.equal(focused.manifest.focusEpicID, target.epicID);
    if (focused.manifest.gapExploration) assert.notEqual(focused.manifest.gapExploration.targetRecordID, targetID);
    assert.deepEqual(project, before);
    const small = store.create("Small", "Small idea", project.model);
    assert.deepEqual(planGapContext(small, []), planContext(small, { expandMandatory: true }));
    for (let i = 0; i < 9; i++) project.sources.push({ id: `mandatory-${i}`, kind: "note", epicID: "project", text: `${i}:${String.fromCharCode(97 + i).repeat(12000)}` });
    assert.throws(() => planGapContext(project, []), ContextBudgetError, "genuine oversized human guardrails still block every target");
  } finally { store.close(); }
});

test("legacy projects explore gaps through the queue and retain rotation across repeated SQLite reopening", async () => {
  const directory = mkdtempSync(join(tmpdir(), "reqwizit-gap-upgrade-"));
  const path = join(directory, "projects.sqlite");
  let store = new ProjectStore(path);
  let queue: DiscoveryQueue | undefined;
  try {
    const original = largeGapProject(store), originalJobs = store.jobs(original.id);
    assert.ok(originalJobs.every((j) => !j.context?.gapExploration));
    const targets: string[] = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      store.close(); store = new ProjectStore(path);
      const before = store.get(original.id);
      queue = new DiscoveryQueue(new DiscoveryService(store, { async analyze(snapshot, options) {
        assert.deepEqual(snapshot.sources, original.sources);
        assert.ok(options.context.manifest.gapExploration);
        assert.ok(options.context.manifest.characters <= options.context.manifest.budget);
        targets.push(options.context.manifest.gapExploration.targetRecordID);
        return empty();
      } }));
      queue.resume(original.id, { research: false }); await idle(queue, original.id);
      assert.equal(store.jobs(original.id).at(-1)!.status, "completed");
      const after = store.get(original.id);
      for (const field of ["sources", "questions", "requirements", "summary", "goals", "actors", "assumptions", "assessments", "scopeAssessment"] as const) assert.deepEqual(after[field], before[field]);
      assert.deepEqual(store.jobs(original.id).slice(0, originalJobs.length), originalJobs);
      await queue.close(); queue = undefined;
    }
    assert.equal(new Set(targets).size, 3);
  } finally { await queue?.close(); store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("50,777-character focused context recovers with exact evidence and explicitly reduced AI detail", () => {
  const store = new ProjectStore(":memory:");
  try {
    const project = seed(store);
    // Match the reported post-compaction size, without relying on UUID lengths
    // or a synthetic provider context-limit exception.
    let size = 0;
    try { buildContext(project, "inbox", 1); } catch (error) {
      assert.ok(error instanceof ContextBudgetError); size = error.manifest.characters;
    }
    project.questions[4]!.whyItMatters = "w".repeat(11000 + 50777 - size);
    assert.throws(() => buildContext(project, "inbox"), (error: unknown) => {
      assert.ok(error instanceof ContextBudgetError); assert.equal(error.manifest.characters, 50777); return true;
    });
    const before = structuredClone(project);
    const pack = planContext(project, { focusEpicID: "inbox", recordIDs: [project.questions[0]!.id] });
    assert.equal(pack.manifest.partial, true);
    assert.equal(pack.manifest.characters, JSON.stringify(pack.data).length);
    assert.ok(pack.manifest.characters <= 48000);
    for (const source of project.sources) {
      assert.ok(pack.manifest.includedIDs.includes(source.id));
      assert.ok(JSON.stringify(pack.data).includes(JSON.stringify(source.text)));
    }
    const data = pack.data as { questions: Array<{ id: string; text: string; options: unknown; whyItMatters?: string }> };
    for (const q of project.questions) {
      const detail = data.questions.find((r) => r.id === q.id)!;
      assert.equal(detail.text, q.text); assert.deepEqual(detail.options, q.options);
    }
    assert.equal(data.questions[0]!.whyItMatters, project.questions[0]!.whyItMatters);
    assert.deepEqual(project, before);
  } finally { store.close(); }
});

test("48,051-character task packages reclaim optional index space before rejecting exact evidence", () => {
  const store = new ProjectStore(":memory:");
  try {
    const project = seed(store);
    project.epics.push({ id: "other", title: "Other area", purpose: "Unrelated", dependencies: [], archived: false });
    for (let i = 0; i < 60; i++) project.questions.push({ ...structuredClone(project.questions[0]!),
      id: `indexed-${i}`, epicID: "other", status: "retired", sourceID: undefined, text: `Unrelated ${i} "quoted" \\path\r\n🐾 ${"x".repeat(180)}` });
    const task = { focusEpicID: "inbox", recordIDs: [project.questions[0]!.id] };
    const baseline = planContext(project, task);
    assert.equal(baseline.manifest.partial, true);
    assert.equal(baseline.manifest.indexedIDs!.length, 60);
    project.questions[0]!.whyItMatters += "w".repeat(48051 - baseline.manifest.characters);
    const before = structuredClone(project);
    const pack = planContext(project, task);
    const data = pack.data as { recordIndex: Array<{ id: string }>; sources: unknown[]; questions: Project["questions"] };
    assert.ok(pack.manifest.characters <= 48000);
    assert.equal(pack.manifest.characters, JSON.stringify(data).length);
    assert.ok(data.recordIndex.length > 0 && data.recordIndex.length < 60);
    assert.deepEqual(pack.manifest.indexedIDs, data.recordIndex.map((r) => r.id));
    assert.equal(data.recordIndex.at(-1)!.id, "indexed-59", "most recent navigation labels take priority");
    assert.deepEqual(data.sources, project.sources);
    for (const q of project.questions.filter((q) => q.epicID === "inbox")) {
      const detail = data.questions.find((r) => r.id === q.id)!;
      assert.equal(detail.text, q.text); assert.deepEqual(detail.options, q.options);
      assert.equal(detail.sourceID, q.sourceID);
    }
    assert.equal(data.questions[0]!.whyItMatters, project.questions[0]!.whyItMatters);
    assert.deepEqual(project, before);

    // Optional detailed evidence also takes priority over navigation labels.
    project.requirements.push({ id: "optional-proposal", epicID: "inbox", status: "proposed",
      statement: "p".repeat(1000), rationale: "Related detail", acceptance: ["Review behavior"],
      sourceIDs: [project.questions[1]!.sourceID!] });
    const expanded = planContext(project, task);
    assert.ok(expanded.manifest.includedIDs.includes("optional-proposal"));
    assert.ok(expanded.manifest.indexedIDs!.length < pack.manifest.indexedIDs!.length);
    assert.equal(expanded.manifest.characters, JSON.stringify(expanded.data).length);
    assert.ok(expanded.manifest.characters <= 48000);
  } finally { store.close(); }
});

test("partial passes preserve global interpretation and reject assessments, unrelated retirement and organization", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const project = seed(store);
    const service = new DiscoveryService(store, { async analyze(_snapshot, options) {
      assert.equal(options.context.manifest.partial, true);
      return { ...empty(), summary: "Task-sized pass", goals: [], actors: [], assumptions: [],
        scopeAssessment: { confidence: "low", explanation: "Global scope unchanged." } };
    } });
    const completed = await service.analyze(project.id, project.revision, { focusEpicID: "inbox", recordIDs: [project.questions[0]!.id] });
    assert.equal(completed.status, "completed");
    const after = store.get(project.id);
    for (const field of ["summary", "goals", "actors", "assumptions", "scopeAssessment", "analysisRevision", "assessments"] as const) {
      assert.deepEqual(after[field], project[field]);
    }
    for (const output of [
      { ...empty(), assessments: [{ epicID: "inbox", confidence: "high", explanation: "Overclaim", checks: [] }] },
      { ...empty(), organization: [{ type: "upsert", epicID: "inbox", title: "Changed", purpose: "Changed", dependencies: [] }] },
      { ...empty(), retireQuestions: [{ questionID: "not-in-context", reason: "Unseen" }] },
      { ...empty(), questions: [{ epicID: "elsewhere", text: "Unseen?", whyItMatters: "Bad", options: [{ label: "A", consequence: "A" }, { label: "B", consequence: "B" }] }] },
    ]) {
      const failing = new DiscoveryService(store, { async analyze() { return output; } });
      const job = await failing.analyze(after.id, after.revision, { focusEpicID: "inbox", recordIDs: [project.questions[0]!.id] });
      assert.equal(job.status, "failed"); assert.deepEqual(store.get(project.id), after);
    }
  } finally { store.close(); }
});

test("queued answers run one at a time in isolated contexts, including manually resumed non-auto submissions", async () => {
  const store = new ProjectStore(":memory:");
  const project = seed(store);
  const submitted = corrections(store, project);
  const contexts: NonNullable<import("./model.js").Job["context"]>[] = [];
  const queue = new DiscoveryQueue(new DiscoveryService(store, { async analyze(snapshot, options) {
    contexts.push(options.context.manifest);
    const manifest = options.context.manifest;
    assert.equal(manifest.submissionIDs!.length, 1);
    assert.equal(manifest.isolatedTask, true);
    const item = store.submissions(project.id).find((s) => s.id === manifest.submissionIDs![0])!;
    assert.ok(manifest.includedIDs.includes(item.appliedSourceID!));
    for (const q of snapshot.questions) if (q.sourceID !== item.appliedSourceID) assert.ok(manifest.omittedIDs.includes(q.sourceID!));
    return empty();
  } }));
  try {
    queue.resume(project.id, { focusEpicID: "inbox", research: false }); await idle(queue, project.id);
    assert.equal(contexts.length, 5);
    assert.ok(contexts.every((c) => c.partial && c.characters <= c.budget));
    assert.ok(contexts[1]!.revision > contexts[0]!.revision);
    assert.deepEqual(new Set(contexts.flatMap((c) => c.submissionIDs!)), new Set(submitted.map((s) => s.id)));
    assert.ok(store.submissions(project.id).every((s) => s.status === "completed"));
    assert.equal(store.get(project.id).sources.length, project.sources.length + 5);
    assert.equal(store.get(project.id).summary, project.summary);
  } finally { await queue.close(); store.close(); }
});

test("twelve saved plain approvals finish locally despite oversized feature history", async () => {
  const store = new ProjectStore(":memory:");
  let queue: DiscoveryQueue | undefined;
  try {
    let project = seed(store);
    for (let group = 0; group < 3; group++) {
      const job = store.beginJob(project.id, project.revision).job; store.claimJob(job.id, Date.now() + 60000);
      store.finishJob(job.id, { ...empty(),
        questions: Array.from({ length: 4 }, (_, j) => ({ epicID: "inbox", text: `Historical question ${group * 4 + j}?`, whyItMatters: "Old context",
          options: [{ label: "A", consequence: "First" }, { label: "B", consequence: "Second" }] })),
        requirements: Array.from({ length: 4 }, (_, j) => ({ epicID: "inbox", statement: `Retain effect behavior ${group * 4 + j}`,
          rationale: `Evidence for behavior ${group * 4 + j}`, acceptance: [`Behavior ${group * 4 + j} has a concrete scenario`], sourceIDs: [project.sources[0]!.id] })),
      });
      project = store.get(project.id);
      for (const [j, q] of project.questions.slice(-4).entries()) {
        const i = group * 4 + j;
        project = store.answer(project.id, project.revision, q.id, { kind: "answer", text: `Exact historical answer ${i}\r\n${String.fromCharCode(65 + i).repeat(11000)}` });
      }
    }
    const submitted = project.requirements.map((r) => store.enqueue(project.id, { id: crypto.randomUUID(), auto: false, research: false,
      input: { type: "review", requirementID: r.id, requirementText: r.statement, fingerprint: reviewFingerprint(r), action: "accepted", note: "" } }));
    store.applyQueued(project.id);
    project = store.get(project.id);
    assert.throws(() => planContext(project, { recordIDs: [project.requirements[0]!.id], focusEpicID: "inbox", expandMandatory: true }), ContextBudgetError);
    const jobs = store.jobs(project.id);
    queue = new DiscoveryQueue(new DiscoveryService(store, { async analyze() { assert.fail("Plain approvals must not prepare model context or call AI"); } }));
    queue.resume(project.id); await idle(queue, project.id);
    assert.equal(submitted.length, 12);
    assert.ok(store.submissions(project.id).every((s) => s.status === "completed" && !s.jobID && !s.response));
    assert.deepEqual(store.jobs(project.id), jobs);
    assert.deepEqual(store.get(project.id), project, "Local completion preserves already-applied decisions and evidence");
  } finally { await queue?.close(); store.close(); }
});

test("a later group failure preserves completed groups and resume does not replay their sources", async () => {
  const store = new ProjectStore(":memory:");
  const project = seed(store); corrections(store, project);
  let calls = 0;
  const queue = new DiscoveryQueue(new DiscoveryService(store, { async analyze() {
    calls++; if (calls === 2) throw new Error("Provider unavailable"); return empty();
  } }));
  try {
    queue.resume(project.id); await idle(queue, project.id);
    assert.equal(calls, 2); assert.equal(store.queuePaused(project.id), true);
    const completed = store.submissions(project.id).filter((s) => s.status === "completed").map((s) => s.id);
    assert.ok(completed.length > 0 && completed.length < 5);
    const sources = store.get(project.id).sources;
    queue.resume(project.id); await idle(queue, project.id);
    assert.equal(calls, 6);
    assert.ok(store.submissions(project.id).every((s) => s.status === "completed"));
    assert.deepEqual(store.get(project.id).sources, sources);
    assert.ok(store.jobs(project.id).at(-1)!.context!.submissionIDs!.every((id) => !completed.includes(id)));
  } finally { await queue.close(); store.close(); }
});

test("mandatory-heavy queues retain exact project guardrails separately for each submission", async () => {
  const store = new ProjectStore(":memory:");
  let queue: DiscoveryQueue | undefined;
  try {
    let project = seed(store);
    for (let i = 0; i < 6; i++) project = store.note(project.id, project.revision, String.fromCharCode(97 + i).repeat(10000), "project");
    const submissions = corrections(store, project);
    let calls = 0;
    queue = new DiscoveryQueue(new DiscoveryService(store, { async analyze(snapshot, options) {
      calls++;
      assert.equal(options.context.manifest.submissionIDs!.length, 1);
      assert.equal(options.context.manifest.budget, 96000);
      assert.ok(options.context.manifest.characters <= 96000);
      const data = decodeContext<{ sources: Project["sources"] }>(options.context.data);
      const item = store.submissions(project.id).find((s) => s.id === options.context.manifest.submissionIDs![0])!;
      const guardrails = snapshot.sources.filter((s) => s.kind === "note" && s.epicID === "project" || s.kind === "initial" || s.id === item.appliedSourceID);
      assert.deepEqual(data.sources, guardrails);
      return empty();
    } }));
    queue.resume(project.id); await idle(queue, project.id);
    assert.equal(calls, submissions.length, "every response has its own inference and context");
    assert.ok(store.submissions(project.id).every((s) => s.status === "completed"));
  } finally { await queue?.close(); store.close(); }
});

test("early compaction fits repetitive mandatory evidence within the preferred budget without optional refill", async () => {
  const store = new ProjectStore(":memory:");
  try {
    let project = seed(store);
    for (let i = 0; i < 5; i++) project = store.note(project.id, project.revision, `Exact shared decision\r\n${"evidence ".repeat(1300)}`, "project");
    const withOptional = structuredClone(project);
    withOptional.requirements.push({ id: "optional-after-compaction", epicID: "inbox", status: "proposed",
      statement: "Unconfirmed optional behavior", rationale: "Not current task evidence", acceptance: ["Review first"], sourceIDs: [project.sources[0]!.id] });
    const compacted = planContext(withOptional, { focusEpicID: "inbox", recordIDs: [project.questions[0]!.id], expandMandatory: true });
    assert.equal(compacted.manifest.budget, 48000);
    assert.ok(compacted.manifest.omittedIDs.includes("optional-after-compaction"));
    const before = structuredClone(project);
    let calls = 0;
    const job = await new DiscoveryService(store, { async analyze(_snapshot, options) {
      calls++;
      assert.equal(options.context.manifest.budget, 48000);
      assert.ok(options.context.manifest.characters < 48000);
      assert.ok(options.context.manifest.losslessCompaction);
      assert.deepEqual(decodeContext<{ sources: Project["sources"] }>(options.context.data).sources, project.sources);
      return empty();
    } }).analyze(project.id, project.revision, { focusEpicID: "inbox", recordIDs: [project.questions[0]!.id] });
    assert.equal(calls, 1); assert.equal(job.status, "completed");
    assert.deepEqual(store.get(project.id).sources, before.sources);
    assert.deepEqual(store.get(project.id).questions, before.questions);
  } finally { store.close(); }
});

test("oversized mandatory discovery evidence uses a bounded fallback without changing human records", async () => {
  const store = new ProjectStore(":memory:");
  try {
    let project = seed(store);
    for (let i = 0; i < 4; i++) project = store.note(project.id, project.revision, `  Constraint ${i}\n${String.fromCharCode(97 + i).repeat(11970)}`, "project");
    project = store.note(project.id, project.revision, "Preserve this area constraint", "inbox");
    const task = { focusEpicID: "inbox", recordIDs: [project.questions[0]!.id] };
    assert.throws(() => planContext(project, task), ContextBudgetError, "queue planning still uses the normal bound");
    const expected = planContext(project, { ...task, expandMandatory: true });
    assert.ok(expected.manifest.characters > 48000 && expected.manifest.characters <= 96000);
    assert.equal(expected.manifest.budget, 96000);
    assert.equal(expected.manifest.characters, JSON.stringify(expected.data).length);
    assert.deepEqual((expected.data as { recordIndex: unknown[] }).recordIndex, []);
    for (const source of project.sources) {
      assert.ok(expected.manifest.includedIDs.includes(source.id));
      assert.ok(JSON.stringify(decodeContext(expected.data)).includes(JSON.stringify(source.text)));
    }
    const progress: string[] = [];
    let calls = 0;
    const job = await new DiscoveryService(store, { async analyze(_snapshot, options) {
      calls++; assert.deepEqual(options.context.data, expected.data);
      assert.equal(options.context.manifest.budget, expected.manifest.budget); return empty();
    } }).analyze(project.id, project.revision, { ...task, onProgress: (message) => progress.push(message) });
    assert.equal(job.status, "completed"); assert.equal(calls, 1);
    assert.equal(job.context!.budget, 96000);
    assert.match(progress.join("\n"), /96,000-character fallback/);
    assert.deepEqual(store.get(project.id).sources, project.sources);
    assert.deepEqual(store.get(project.id).questions, project.questions);
  } finally { store.close(); }
});

test("mandatory fallback does not add optional detail or expand advisory and explicitly smaller budgets", () => {
  const store = new ProjectStore(":memory:");
  try {
    const project = seed(store);
    for (let i = 0; i < 5; i++) project.sources.push({ id: `note-${i}`, kind: "note", text: String.fromCharCode(97 + i).repeat(11000), epicID: "project" });
    project.requirements.push({ id: "optional", epicID: "inbox", statement: "Optional proposal", rationale: "Unconfirmed",
      acceptance: ["Review"], sourceIDs: [project.sources[0]!.id], status: "proposed" });
    const task = { focusEpicID: "inbox", recordIDs: [project.questions[0]!.id], expandMandatory: true };
    const pack = planContext(project, task);
    assert.equal(pack.manifest.budget, 96000);
    assert.ok(pack.manifest.omittedIDs.includes("optional"));
    assert.throws(() => planContext(project, { ...task, advisory: true }), ContextBudgetError);
    assert.throws(() => planContext(project, { ...task, budget: 6000 }), ContextBudgetError);
  } finally { store.close(); }
});

test("102,406-character task context reclaims generated explanations before rejecting exact human evidence", () => {
  const store = new ProjectStore(":memory:");
  try {
    const project = seed(store);
    for (let i = 0; i < 8; i++) project.sources.push({ id: `note-${i}`, kind: "note", text: String.fromCharCode(97 + i).repeat(10000), epicID: "project" });
    const task = { focusEpicID: "inbox", recordIDs: [project.questions[0]!.id] };
    let size = 0;
    try { planContext(project, task); } catch (error) {
      assert.ok(error instanceof ContextBudgetError); size = error.manifest.characters;
    }
    assert.ok(size > 0);
    project.sources.at(-1)!.text += "n".repeat(102406 - size);
    const before = structuredClone(project);
    assert.throws(() => planContext(project, task), (error: unknown) => {
      assert.ok(error instanceof ContextBudgetError); assert.equal(error.manifest.characters, 102406); return true;
    });
    const pack = planContext(project, { ...task, expandMandatory: true });
    assert.equal(pack.manifest.budget, 96000);
    assert.ok(pack.manifest.characters <= 96000);
    assert.equal(pack.manifest.characters, JSON.stringify(pack.data).length);
    const data = decodeContext<{ sources: Project["sources"]; questions: Project["questions"];
      omittedTaskQuestionExplanations: { questionIDs: string[] }; recordIndex: unknown[] }>(pack.data);
    assert.deepEqual(data.sources, project.sources);
    assert.deepEqual(data.recordIndex, []);
    assert.deepEqual(data.omittedTaskQuestionExplanations.questionIDs, task.recordIDs);
    assert.match(pack.manifest.selectionReason!, /Task question explanations omitted/);
    for (const q of project.questions) {
      const detail = data.questions.find((item) => item.id === q.id)!;
      assert.equal(detail.text, q.text); assert.deepEqual(detail.options, q.options);
      assert.equal(detail.sourceID, q.sourceID); assert.equal(detail.whyItMatters, undefined);
    }
    assert.deepEqual(project, before);
  } finally { store.close(); }
});

test("discovery can run after last-resort explanation compaction without changing saved question help", async () => {
  const store = new ProjectStore(":memory:");
  try {
    let project = seed(store);
    for (let i = 0; i < 8; i++) project = store.note(project.id, project.revision, String.fromCharCode(97 + i).repeat(11000), "project");
    let calls = 0;
    const job = await new DiscoveryService(store, { async analyze(_snapshot, options) {
      calls++;
      const data = decodeContext<{ sources: Project["sources"]; omittedTaskQuestionExplanations: unknown }>(options.context.data);
      assert.ok(data.omittedTaskQuestionExplanations);
      assert.deepEqual(data.sources, project.sources);
      assert.ok(options.context.manifest.characters <= options.context.manifest.budget);
      return empty();
    } }).analyze(project.id, project.revision, { focusEpicID: "inbox", recordIDs: [project.questions[0]!.id] });
    assert.equal(calls, 1); assert.equal(job.status, "completed");
    assert.deepEqual(store.get(project.id).questions, project.questions);
    assert.deepEqual(store.get(project.id).sources, project.sources);
  } finally { store.close(); }
});

test("105,552-character mandatory packages share repeated evidence losslessly before rejecting discovery", () => {
  const store = new ProjectStore(":memory:");
  try {
    const project = seed(store);
    project.questions[0]!.whyItMatters = "Task explanation";
    const statement = `  Exact approved wording ${"wording ".repeat(1400)}\r\n`;
    project.sources.push({ id: "review-snapshot", kind: "confirmation", epicID: "inbox", requirementID: "approved",
      text: `Accepted requirement:\n${statement}\nNote: Preserve my decision exactly.\n` });
    project.requirements.push({ id: "approved", epicID: "inbox", status: "accepted", statement,
      rationale: "Confirmed", acceptance: ["Preserve exact behavior"], sourceIDs: ["review-snapshot"] });
    const padding = Array.from({ length: 8 }, (_, i) => ({ id: `unique-padding-${i}`, kind: "note" as const,
      epicID: "project", text: String.fromCharCode(97 + i).repeat(9000) }));
    project.sources.push(...padding);
    const task = { focusEpicID: "inbox", recordIDs: [project.questions[0]!.id] };
    let size = 0;
    try { planContext(project, task); } catch (error) {
      assert.ok(error instanceof ContextBudgetError); size = error.manifest.characters;
    }
    assert.ok(size > 0 && size < 105552);
    let remaining = 105552 - size;
    for (const source of padding) {
      const added = Math.min(remaining, 12000 - source.text.length);
      source.text += source.text[0]!.repeat(added); remaining -= added;
    }
    assert.equal(remaining, 0);
    const before = structuredClone(project);
    const pack = planContext(project, { ...task, expandMandatory: true });
    assert.ok(pack.manifest.losslessCompaction);
    assert.equal(pack.manifest.losslessCompaction!.originalCharacters, 105552);
    assert.ok(pack.manifest.characters <= 96000);
    assert.equal(pack.manifest.characters, JSON.stringify(pack.data).length);
    const data = pack.data as Record<string, unknown> & { sharedText: { values: Record<string, string> } };
    const decoded = decodeContext<{ sources: Project["sources"]; questions: Project["questions"]; requirements: Project["requirements"] }>(data);
    assert.deepEqual(decoded.sources, project.sources);
    assert.deepEqual(decoded.requirements, project.requirements);
    for (const q of project.questions) {
      const detail = decoded.questions.find((item) => item.id === q.id)!;
      assert.equal(detail.text, q.text); assert.deepEqual(detail.options, q.options); assert.equal(detail.sourceID, q.sourceID);
    }
    for (const [section, value] of Object.entries(data)) assert.equal(pack.manifest.sectionCharacters![section], JSON.stringify(value).length);
    assert.deepEqual(project, before);
  } finally { store.close(); }
});

test("preferred text compaction measures each candidate once and preserves phrase winners and ties", () => {
  for (const distinct of [false, true]) {
    const store = new ProjectStore(":memory:");
    try {
      const project = store.create("Measured compaction", "Keep exact original evidence", { providerID: "openai", modelID: "fixture" });
      const text = "Preserve café 😀 \ud800 exact human wording and original constraints without inferred choices. ".repeat(120);
      for (let index = 0; index < 6; index++) project.sources.push({ id: `measured-${index}`, kind: "note", epicID: "project",
        text: distinct ? `Original ${index}: ${text}` : text });
      const before = structuredClone(project), stringify = JSON.stringify;
      const measured: { value: object; characters: number }[] = [];
      JSON.stringify = ((...args: Parameters<typeof stringify>) => {
        const result = stringify(...args), value = args[0];
        if (value && typeof value === "object" && Object.hasOwn(value, "sharedText")) measured.push({ value, characters: result.length });
        return result;
      }) as typeof stringify;
      let pack: ReturnType<typeof planContext>;
      try { pack = planContext(project, { focusEpicID: "project", recordIDs: project.sources.map(source => source.id),
        isolatedTask: true, expandMandatory: true, preferCompactEvidence: true }); }
      finally { JSON.stringify = stringify; }
      assert.equal(measured.length, 2, "Plain and phrase representations each receive one full measurement, never a winner re-encode");
      assert.notEqual(measured[0]!.value, measured[1]!.value);
      assert.ok(pack.manifest.losslessCompaction!.originalCharacters > 48000);
      const winner = measured[1]!.characters < measured[0]!.characters ? measured[1]! : measured[0]!;
      assert.equal(pack.data, winner.value); assert.equal(pack.manifest.characters, winner.characters);
      assert.equal(pack.manifest.characters, JSON.stringify(pack.data).length);
      assert.deepEqual(decodeContext<{ sources: Project["sources"] }>(pack.data).sources, project.sources);
      for (const [name, value] of Object.entries(pack.data as object)) assert.equal(pack.manifest.sectionCharacters![name], JSON.stringify(value).length);
      if (distinct) assert.ok(measured[1]!.characters < measured[0]!.characters, "Repeated phrases win when complete original fields differ");
      else assert.equal(measured[0]!.characters, measured[1]!.characters, "Equal-size candidates retain the original plain encoding");
      assert.deepEqual(project, before);
    } finally { store.close(); }
  }
});

test("97,828-character review packages share ordinary short statements without losing evidence", () => {
  const store = new ProjectStore(":memory:");
  try {
    const project = seed(store);
    project.questions[0]!.whyItMatters = "Task explanation";
    const statement = "Support subsystem modules that provide a trick behavior or input modifier, a passive bonus, and a bounded set of randomized properties.";
    assert.ok(statement.length >= 80 && statement.length < 160);
    for (let i = 0; i < 45; i++) {
      const wording = `${statement} (${i})`;
      project.sources.push({ id: `approval-${i}`, kind: "confirmation", epicID: "inbox", requirementID: `reviewed-${i}`,
        text: `Accepted requirement:\n${wording}\nNote: No addendum\n` });
      project.requirements.push({ id: `reviewed-${i}`, epicID: "inbox", status: "accepted", statement: wording,
        rationale: "Human approved", acceptance: ["Module properties remain bounded"], sourceIDs: [`approval-${i}`] });
    }
    const padding = Array.from({ length: 7 }, (_, i) => ({ id: `short-review-padding-${i}`, kind: "note" as const,
      epicID: "project", text: String.fromCharCode(97 + i).repeat(8000) }));
    project.sources.push(...padding);
    const task = { focusEpicID: "inbox", recordIDs: ["approval-44", "reviewed-44"] };
    let size = 0;
    try { planContext(project, task); } catch (error) {
      assert.ok(error instanceof ContextBudgetError); size = error.manifest.characters;
    }
    assert.ok(size > 48000 && size < 97828);
    let remaining = 97828 - size;
    for (const source of padding) {
      const added = Math.min(remaining, 12000 - source.text.length);
      source.text += source.text[0]!.repeat(added); remaining -= added;
    }
    assert.equal(remaining, 0);
    const before = structuredClone(project);
    const pack = planContext(project, { ...task, expandMandatory: true });
    assert.equal(pack.manifest.losslessCompaction!.originalCharacters, 97828);
    assert.ok(pack.manifest.characters <= 96000);
    assert.equal(pack.manifest.characters, JSON.stringify(pack.data).length);
    const data = pack.data as Record<string, unknown> & { sharedText: { values: Record<string, string> } };
    const decoded = decodeContext<{ sources: Project["sources"]; requirements: Project["requirements"] }>(data);
    assert.deepEqual(decoded.sources, project.sources);
    assert.deepEqual(decoded.requirements, project.requirements);
    for (const record of [...project.sources, ...project.requirements]) assert.ok(pack.manifest.includedIDs.includes(record.id));
    for (const [section, value] of Object.entries(data)) assert.equal(pack.manifest.sectionCharacters![section], JSON.stringify(value).length);
    assert.deepEqual(project, before);
  } finally { store.close(); }
});

test("104,810-character packages retain exact decisions and links through combined text and identifier sharing", () => {
  const store = new ProjectStore(":memory:");
  try {
    const project = seed(store);
    project.questions = [];
    project.sources = project.sources.filter((s) => s.kind === "initial");
    const files = Array.from({ length: 8 }, () => ({ id: crypto.randomUUID(), kind: "workspace" as const,
      epicID: "inbox", text: "Historical file motivation" }));
    project.sources.push(...files);
    for (let i = 0; i < 28; i++) {
      const id = crypto.randomUUID(), sourceID = crypto.randomUUID();
      project.questions.push({ id, sourceID, epicID: "inbox", status: "answered", category: "rules",
        text: `Question ${i}: preserve exact wording?`, whyItMatters: "Generated help",
        options: Array.from({ length: 5 }, (_, option) => ({ label: `Choice ${i}/${option}`,
          consequence: `Consequence ${i}/${option}: ${String.fromCharCode(65 + option).repeat(180)}` })),
        evidenceIDs: files.map((s) => s.id) });
      project.sources.push({ id: sourceID, questionID: id, epicID: "inbox", kind: "answer",
        text: `  Human answer ${i}: retain option ${i % 5}, with these exact constraints.\r\n` });
    }
    const repeated = ` Exact approved constraint ${"wording ".repeat(250)}\r\n`;
    for (let i = 0; i < 20; i++) {
      const id = crypto.randomUUID(), sourceID = crypto.randomUUID();
      project.requirements.push({ id, epicID: "inbox", status: "accepted", statement: i === 0 ? repeated : `Requirement ${i}`,
        rationale: `Rationale ${i}`, acceptance: [`Acceptance ${i}`], sourceIDs: [sourceID, project.questions[i]!.sourceID!], reviewNote: `Note ${i}` });
      project.sources.push({ id: sourceID, requirementID: id, epicID: "inbox", kind: "confirmation",
        text: i === 0 ? `Accepted requirement:\n${repeated}\nNo addendum` : `Accepted requirement ${i}. No addendum` });
    }
    const padding = Array.from({ length: 4 }, (_, i) => ({ id: crypto.randomUUID(), kind: "note" as const,
      epicID: "project", text: String.fromCharCode(97 + i).repeat(5000) }));
    project.sources.push(...padding);
    const task = { focusEpicID: "inbox", recordIDs: [project.requirements[19]!.id, project.sources.at(-5)!.id] };
    let size = 0;
    try { planContext(project, task); } catch (error) {
      assert.ok(error instanceof ContextBudgetError); size = error.manifest.characters;
    }
    assert.ok(size > 48000 && size < 104810, `Unexpected unencoded size: ${size}`);
    let remaining = 104810 - size;
    for (const source of padding) {
      const added = Math.min(remaining, 12000 - source.text.length);
      source.text += source.text[0]!.repeat(added); remaining -= added;
    }
    assert.equal(remaining, 0);
    const before = structuredClone(project);
    const pack = planContext(project, { ...task, expandMandatory: true });
    assert.equal(pack.manifest.losslessCompaction!.originalCharacters, 104810);
    assert.ok(pack.manifest.identifierCompaction!.originalCharacters > 96000, "text sharing alone cannot fit this package");
    assert.equal(pack.manifest.version, "tasks-v5");
    assert.ok(pack.manifest.characters <= 96000);
    assert.equal(pack.manifest.characters, JSON.stringify(pack.data).length);
    const data = pack.data as Record<string, unknown> & { identifierTable: { values: string[] }; sharedText: { values: Record<string, string> } };
    const decoded = decodeContext<{ revision: number; taskRecordIDs: string[]; sources: Project["sources"]; questions: unknown; requirements: Project["requirements"] }>(data);
    assert.deepEqual(decoded.sources, project.sources.filter((s) => pack.manifest.includedIDs.includes(s.id)));
    assert.deepEqual(decoded.requirements, project.requirements);
    assert.deepEqual(decoded.questions, project.questions.map(({ whyItMatters: _, ...q }) => q));
    assert.deepEqual(decoded.taskRecordIDs, task.recordIDs);
    assert.equal(decoded.revision, project.revision, "non-identifier numbers are never decoded as IDs");
    for (const [section, value] of Object.entries(data)) assert.equal(pack.manifest.sectionCharacters![section], JSON.stringify(value).length);
    assert.ok(pack.manifest.includedIDs.every((id) => typeof id === "string"));
    assert.match(discoveryPrompt(project, pack), /Always use the expanded string IDs/);
    assert.deepEqual(project, before);
  } finally { store.close(); }
});

test("hard-bound review fallback omits only generated background explanations and keeps exact decisions", () => {
  const store = new ProjectStore(":memory:");
  try {
    const project = seed(store);
    for (let i = 0; i < 25; i++) {
      const questionID = `historical-${i}`, answerID = `answer-${i}`, requirementID = `accepted-${i}`, approvalID = `approval-${i}`;
      const options = Array.from({ length: 5 }, (_, choice) => ({ label: `Choice ${i}/${choice}`,
        consequence: `Consequence ${i}/${choice}: ${String.fromCharCode(65 + choice).repeat(400)}` }));
      // Include freeform, ambiguous, superseded and task-linked cases: none may
      // lose alternative consequences just because it looks like old history.
      if (i === 2) options[1]!.label = options[0]!.label;
      project.questions.push({ id: questionID, sourceID: answerID, status: "answered", epicID: "inbox", category: "rules",
        text: `Question ${i}?`, whyItMatters: "Generated question help", options });
      project.sources.push({ id: answerID, questionID, kind: "answer", epicID: "inbox",
        text: i === 1 ? "An exact freeform human decision\r\n" : `  ${options[0]!.label}\n` });
      project.requirements.push({ id: requirementID, epicID: "inbox", status: "accepted", statement: `Retain behavior ${i}`,
        rationale: `Generated rationale ${i}: ${"r".repeat(1100)}`, acceptance: [`Exact scenario ${i}`], sourceIDs: [approvalID, answerID] });
      project.sources.push({ id: approvalID, requirementID, kind: "confirmation", epicID: "inbox", text: `Human approved ${i}.\r\n` });
    }
    project.sources.push({ id: "newer-answer", supersedes: "answer-3", kind: "answer", epicID: "inbox", text: "Newer human constraint" });
    project.sources.push({ id: "newer-review", supersedes: "approval-5", kind: "rejection", epicID: "inbox", text: "Superseded approval" });
    project.requirements.push({ id: "unconfirmed", epicID: "inbox", status: "needs-review", statement: "Unconfirmed behavior",
      rationale: "Unconfirmed rationale must remain", acceptance: ["Scenario"], sourceIDs: ["answer-0"] });
    for (let i = 0; i < 5; i++) project.sources.push({ id: `guardrail-${i}`, kind: "note", epicID: "project", text: `${i}:${String.fromCharCode(97 + i).repeat(8000)}` });
    const before = structuredClone(project);
    const task = { focusEpicID: "inbox", recordIDs: ["approval-4", "accepted-4"] };
    assert.throws(() => planContext(project, task), ContextBudgetError);
    const pack = planContext(project, { ...task, expandMandatory: true });
    assert.equal(pack.manifest.version, "tasks-v7");
    assert.ok(pack.manifest.characters <= 96000);
    assert.equal(pack.manifest.characters, JSON.stringify(pack.data).length);
    const decoded = decodeContext<{ sources: Project["sources"]; requirements: Array<Omit<Project["requirements"][number], "rationale"> & { rationale?: string }>;
      questions: Array<{ id: string; text: string; sourceID?: string; options: { label: string; consequence?: string }[] }>;
      omittedBackgroundExplanations: { requirementIDs: string[]; questionOptions: { questionID: string; optionIndexes: number[] }[] } }>(pack.data);
    assert.deepEqual(decoded.sources, project.sources.filter((s) => pack.manifest.includedIDs.includes(s.id)));
    for (const r of project.requirements) {
      const detail = decoded.requirements.find((item) => item.id === r.id)!;
      const omitted = decoded.omittedBackgroundExplanations.requirementIDs.includes(r.id);
      const { rationale, ...rest } = r;
      assert.deepEqual(detail, omitted ? rest : r);
      assert.equal(omitted, r.status === "accepted" && !["accepted-4", "accepted-5"].includes(r.id));
    }
    for (const q of project.questions) {
      const detail = decoded.questions.find((item) => item.id === q.id)!;
      assert.equal(detail.text, q.text); assert.equal(detail.sourceID, q.sourceID);
      const omitted = decoded.omittedBackgroundExplanations.questionOptions.find((item) => item.questionID === q.id);
      assert.deepEqual(detail.options, q.options.map((option, index) => omitted?.optionIndexes.includes(index) ? { label: option.label } : option));
      if (["historical-1", "historical-2", "historical-3", "historical-4"].includes(q.id)) assert.equal(omitted, undefined);
    }
    assert.deepEqual(project, before);
    for (const [section, value] of Object.entries(pack.data as object)) assert.equal(pack.manifest.sectionCharacters![section], JSON.stringify(value).length);
  } finally { store.close(); }
});

test("discovery passes shared exact evidence to the adapter and preserves saved records", async () => {
  const store = new ProjectStore(":memory:");
  try {
    let project = seed(store);
    for (let i = 0; i < 9; i++) project = store.note(project.id, project.revision, `Shared decision\n${"n".repeat(11900)}\n`, "project");
    let calls = 0;
    const job = await new DiscoveryService(store, { async analyze(_snapshot, options) {
      calls++;
      assert.ok(options.context.manifest.losslessCompaction);
      assert.ok(options.context.manifest.characters <= 96000);
      assert.ok((options.context.data as { sharedText: unknown }).sharedText);
      const prompt = discoveryPrompt(_snapshot, options.context);
      assert.ok(prompt.includes(JSON.stringify(options.context.data)));
      assert.match(prompt, /Table keys are not evidence IDs/);
      return empty();
    } }).analyze(project.id, project.revision, { focusEpicID: "inbox", recordIDs: [project.questions[0]!.id] });
    assert.equal(calls, 1); assert.equal(job.status, "completed");
    assert.ok(job.context!.losslessCompaction);
    assert.deepEqual(store.get(project.id).sources, project.sources);
    assert.deepEqual(store.get(project.id).questions, project.questions);
  } finally { store.close(); }
});

test("requirement review omits only historical answered-question file motivation and retains exact decisions and required files", () => {
  const store = new ProjectStore(":memory:");
  try {
    const project = seed(store);
    const files = Array.from({ length: 9 }, (_, i) => ({ id: `workspace:motivation-${i}`, kind: "workspace" as const,
      epicID: "inbox", text: String.fromCharCode(65 + i).repeat(7100) }));
    project.sources.push(...files);
    project.questions[0]!.evidenceIDs = files.slice(0, 8).map((s) => s.id);
    project.questions[1]!.evidenceIDs = [files[8]!.id];
    for (let i = 0; i < 4; i++) project.sources.push({ id: `constraint-${i}`, kind: "note", epicID: "project",
      text: String.fromCharCode(97 + i).repeat(10000) });
    project.sources.push({ id: "approval", kind: "confirmation", epicID: "inbox", requirementID: "reviewed",
      text: "Accepted the contextual input behavior. No addendum." });
    project.requirements.push({ id: "reviewed", epicID: "inbox", status: "accepted", statement: "Contextual input",
      rationale: "Human approved", acceptance: ["Ground input jumps; airborne input grabs"], sourceIDs: [files[0]!.id, "approval"] });
    const before = structuredClone(project);
    const pack = planContext(project, { focusEpicID: "inbox", recordIDs: ["approval", "reviewed"], expandMandatory: true });
    assert.ok(pack.manifest.version?.startsWith("tasks-v"));
    assert.ok(pack.manifest.characters <= pack.manifest.budget);
    assert.equal(pack.manifest.characters, JSON.stringify(pack.data).length);
    const data = decodeContext<{ sources: Project["sources"]; questions: Project["questions"]; requirements: Project["requirements"];
      omittedQuestionWorkspaceEvidence: { questions: Array<{ questionID: string; evidenceIDs: string[] }> } }>(pack.data);
    assert.deepEqual(data.requirements, project.requirements);
    assert.ok(pack.manifest.includedIDs.includes(files[0]!.id), "requirement evidence is mandatory even when also used by a historical question");
    for (const source of project.sources.filter((s) => s.kind !== "workspace")) {
      assert.deepEqual(data.sources.find((s) => s.id === source.id), source);
    }
    for (const q of project.questions) {
      const detail = data.questions.find((item) => item.id === q.id)!;
      assert.equal(detail.text, q.text); assert.deepEqual(detail.options, q.options);
      assert.equal(detail.sourceID, q.sourceID); assert.deepEqual(detail.evidenceIDs, q.evidenceIDs);
    }
    const omitted = data.omittedQuestionWorkspaceEvidence.questions.flatMap((q) => q.evidenceIDs);
    assert.deepEqual(new Set(omitted), new Set(files.slice(1).map((s) => s.id)));
    for (const id of omitted) { assert.ok(pack.manifest.omittedIDs.includes(id)); assert.ok(!pack.manifest.includedIDs.includes(id)); }
    assert.match(discoveryPrompt(project, pack), /omitted file IDs as reviewed evidence/);
    const isolated = planContext(project, { focusEpicID: "inbox", recordIDs: ["approval", "reviewed"], isolatedTask: true, expandMandatory: true });
    assert.ok(isolated.manifest.includedIDs.includes(files[0]!.id));
    assert.deepEqual(decodeContext<{ requirements: unknown }>(isolated.data).requirements, project.requirements);
    for (const q of project.questions) assert.ok(isolated.manifest.omittedIDs.includes(q.id));
    // When the old question/answer itself is the task, all its exact file
    // evidence is required again, even if that makes the package indivisible.
    for (const recordID of [project.questions[0]!.id, project.questions[0]!.sourceID!]) {
      assert.throws(() => planContext(project, { focusEpicID: "inbox", recordIDs: [recordID], expandMandatory: true }), ContextBudgetError);
      assert.throws(() => planContext(project, { focusEpicID: "inbox", recordIDs: [recordID], expandMandatory: true, isolatedTask: true }), ContextBudgetError);
    }
    assert.deepEqual(project, before);
  } finally { store.close(); }
});

test("approval history keeps exact decisions without pinning unrelated accepted requirements' file motivation", () => {
  const store = new ProjectStore(":memory:");
  try {
    const project = seed(store);
    const files = Array.from({ length: 5 }, (_, i) => ({ id: `workspace:review-file-${i}`, kind: "workspace" as const,
      epicID: "inbox", text: String.fromCharCode(65 + i).repeat(8000) }));
    project.sources.push(...files);
    for (let i = 0; i < 5; i++) {
      const requirementID = `approved-background-${i}`, sourceID = `approval-background-${i}`;
      const statement = `Preserve reviewed behavior ${i}`;
      const acceptance = [`Reviewed scenario ${i}`];
      project.requirements.push({ id: requirementID, epicID: "inbox", status: "accepted", statement,
        rationale: `Captured static behavior ${i}`, acceptance, reviewNote: "",
        sourceIDs: [files[i]!.id, sourceID] });
      project.sources.push({ id: sourceID, epicID: "inbox", kind: "confirmation", requirementID,
        text: `Requirement ${requirementID}: ${statement}\nAcceptance scenarios: ${JSON.stringify(acceptance)}\nHuman decision: accepted\nAddendum: ` });
    }
    for (let i = 0; i < 6; i++) project.sources.push({ id: `guardrail-${i}`, kind: "note", epicID: "project",
      text: String.fromCharCode(97 + i).repeat(10000) });
    project.questions[0]!.evidenceIDs = [files[0]!.id, project.requirements[1]!.id];
    const task = { focusEpicID: "inbox", recordIDs: [project.questions[0]!.id, project.questions[0]!.sourceID!], expandMandatory: true };
    const before = structuredClone(project);
    const pack = planContext(project, task);
    assert.equal(pack.manifest.version, "tasks-v6");
    assert.ok(pack.manifest.characters <= 96000);
    assert.equal(pack.manifest.characters, JSON.stringify(pack.data).length);
    const data = decodeContext<{ sources: Project["sources"]; requirements: Project["requirements"]; questions: Project["questions"];
      omittedRequirementWorkspaceEvidence: { requirements: Array<{ requirementID: string; sourceIDs: string[] }> } }>(pack.data);
    assert.deepEqual(data.requirements, project.requirements);
    for (const source of project.sources.filter((s) => s.kind !== "workspace")) assert.deepEqual(data.sources.find((s) => s.id === source.id), source);
    for (const q of project.questions) {
      const detail = data.questions.find((item) => item.id === q.id)!;
      assert.equal(detail.text, q.text); assert.deepEqual(detail.options, q.options);
      assert.equal(detail.sourceID, q.sourceID); assert.deepEqual(detail.evidenceIDs, q.evidenceIDs);
    }
    for (const file of files.slice(0, 2)) assert.ok(pack.manifest.includedIDs.includes(file.id), "direct task files and task-motivating requirements retain their full file evidence");
    assert.deepEqual(data.omittedRequirementWorkspaceEvidence.requirements, files.slice(2).map((file, index) => ({
      requirementID: project.requirements[index + 2]!.id, sourceIDs: [file.id],
    })));
    for (const file of files.slice(2)) {
      assert.ok(pack.manifest.omittedIDs.includes(file.id));
      assert.ok(!pack.manifest.includedIDs.includes(file.id));
      assert.ok(!JSON.stringify(pack.data).includes(file.text));
    }
    assert.match(discoveryPrompt(project, pack), /Human approval does not verify the original files/);
    // Explicitly reviewing a background requirement, or asking about its approval,
    // restores its file motivation. A question citing that approval does too.
    for (const recordID of [project.requirements[2]!.id, "approval-background-2", files[2]!.id]) {
      const focused = planContext(project, { ...task, recordIDs: [recordID] });
      assert.ok(focused.manifest.includedIDs.includes(files[2]!.id));
    }
    const linkedApproval = structuredClone(project);
    linkedApproval.questions[0]!.evidenceIDs!.push("approval-background-2");
    assert.ok(planContext(linkedApproval, task).manifest.includedIDs.includes(files[2]!.id));
    // Status alone, a superseded approval, or a confirmation belonging to another
    // requirement cannot justify omitting file evidence.
    for (const variant of ["needs-review", "superseded", "wrong-owner"] as const) {
      const candidate = structuredClone(project);
      if (variant === "needs-review") candidate.requirements[2]!.status = "needs-review";
      if (variant === "superseded") candidate.sources.push({ id: "new-rejection", kind: "rejection", epicID: "inbox",
        requirementID: candidate.requirements[2]!.id, supersedes: "approval-background-2", text: "No longer approved" });
      if (variant === "wrong-owner") candidate.sources.find((s) => s.id === "approval-background-2")!.requirementID = candidate.requirements[3]!.id;
      assert.ok(planContext(candidate, task).manifest.includedIDs.includes(files[2]!.id));
    }
    const unconfirmed = structuredClone(project);
    for (const source of unconfirmed.sources) if (source.kind === "confirmation") source.kind = "note";
    assert.throws(() => planContext(unconfirmed, task), ContextBudgetError, "unconfirmed baseline files remain mandatory even when oversized");
    assert.deepEqual(project, before);
  } finally { store.close(); }
});

test("queue preflight isolates unsupported oversized notes, persists blockers, and resumes after scope changes without failed jobs", async () => {
  const store = new ProjectStore(":memory:");
  let queue: DiscoveryQueue | undefined;
  try {
    let project = seed(store);
    const setup = store.beginJob(project.id, project.revision); store.claimJob(setup.job.id, Date.now() + 60000);
    store.finishJob(setup.job.id, { ...empty(), organization: [{ type: "upsert", epicID: "new:small", title: "Small feature", purpose: "Independent", dependencies: [] }],
      questions: [{ epicID: "new:small", text: "Small feature choice?", whyItMatters: "Independent choice",
        options: [{ label: "A", consequence: "First" }, { label: "B", consequence: "Second" }] }] });
    project = store.get(project.id);
    const smallQuestion = project.questions.at(-1)!;
    for (let i = 0; i < 13; i++) project = store.note(project.id, project.revision, String.fromCharCode(97 + i).repeat(12000), "inbox");
    const notes = project.sources.filter((s) => s.kind === "note");
    const large = store.enqueue(project.id, { id: crypto.randomUUID(), auto: false, research: false,
      input: { type: "note", epicID: "inbox", text: "  Retain this blocked answer exactly\r\n" } });
    const small = store.enqueue(project.id, { id: crypto.randomUUID(), auto: false, research: false,
      input: { type: "answer", questionID: smallQuestion.id, questionText: smallQuestion.text, sourceID: null,
        answer: { kind: "answer", text: "A" } } });
    let calls = 0;
    const adapter = { async analyze(_snapshot: Project, options: Parameters<import("../service/discovery.js").DiscoveryAdapter["analyze"]>[1]) {
      calls++;
      assert.deepEqual(options.context.manifest.submissionIDs, [calls === 1 ? small.id : large.id]);
      return empty();
    } };
    queue = new DiscoveryQueue(new DiscoveryService(store, adapter));
    const jobsBefore = store.jobs(project.id).length;
    queue.resume(project.id); await idle(queue, project.id);
    assert.equal(calls, 1, "the blocked first response cannot starve a fitting response");
    assert.equal(store.jobs(project.id).length, jobsBefore + 1);
    assert.equal(store.submissions(project.id).find((s) => s.id === small.id)!.status, "completed");
    const blocked = store.submissions(project.id).find((s) => s.id === large.id)!;
    assert.equal(blocked.status, "needs-attention");
    assert.ok(blocked.applied && blocked.contextBlock);
    assert.ok(blocked.contextBlock.characters > blocked.contextBlock.budget);
    assert.equal(blocked.contextBlock.budget, 144000);
    assert.ok(blocked.contextBlock.sectionCharacters!.sources! > 0);
    assert.equal(blocked.jobID, undefined);
    assert.match(blocked.diagnostic!, /before a batch was started/);
    assert.equal(store.queuePaused(project.id), true);
    const savedSources = store.get(project.id).sources;
    assert.equal(savedSources.find((s) => s.id === blocked.appliedSourceID)!.text, "  Retain this blocked answer exactly\r\n");
    await queue.close();
    queue = new DiscoveryQueue(new DiscoveryService(store, adapter));
    assert.deepEqual(store.submissions(project.id).find((s) => s.id === large.id)!.contextBlock, blocked.contextBlock);
    for (let attempt = 0; attempt < 2; attempt++) {
      queue.resume(project.id, { focusEpicID: "inbox" }); await idle(queue, project.id);
      assert.equal(calls, 1);
      assert.equal(store.jobs(project.id).length, jobsBefore + 1, "unchanged over-budget retries must not create failed jobs");
      assert.deepEqual(store.get(project.id).sources, savedSources);
    }
    project = store.get(project.id);
    project = store.organize(project.id, project.revision, [
      { type: "upsert", epicID: "separate", title: "Separate scope", purpose: "Explicit human scope change", dependencies: [] },
      ...notes.map((note) => ({ type: "move" as const, recordID: note.id, epicID: "separate" })),
    ]);
    queue.resume(project.id, { focusEpicID: "inbox" }); await idle(queue, project.id);
    assert.equal(calls, 2);
    const completed = store.submissions(project.id).find((s) => s.id === large.id)!;
    assert.equal(completed.status, "completed");
    assert.equal(completed.contextBlock, undefined);
    assert.equal(completed.diagnostic, undefined);
    assert.equal(store.get(project.id).sources.filter((s) => s.id === blocked.appliedSourceID && s.text === "  Retain this blocked answer exactly\r\n").length, 1);
  } finally { await queue?.close(); store.close(); }
});

test("gap file retrieval does not fan out to requirements sharing its documentary source", () => {
  const store = new ProjectStore(":memory:");
  try {
    const project = seed(store);
    const file = { id: "shared-file", epicID: "project", kind: "workspace" as const, text: "Exact shared documentary evidence" };
    const guardrail = { id: "global-rule", epicID: "project", kind: "note" as const, text: "Preserve the human project rule" };
    project.sources.push(file, guardrail);
    project.requirements.push(...Array.from({ length: 24 }, (_, i) => ({ id: `file-requirement-${i}`, epicID: "inbox",
      statement: `Documented behavior ${i}`, rationale: "Documentary motivation", acceptance: [`Scenario ${i}`],
      status: "proposed" as const, sourceIDs: [file.id] })));
    const target = project.requirements[0]!;
    const options = { focusEpicID: "inbox", recordIDs: [target.id, file.id], isolatedTask: true,
      gapExploration: true, deferWorkspaceEvidence: true, expandMandatory: true };
    const before = structuredClone(project);
    const pack = planContext(project, options);
    const decoded = decodeContext<{ sources: Project["sources"]; requirements: Project["requirements"] }>(pack.data);
    assert.deepEqual(decoded.requirements, [target]);
    assert.deepEqual(decoded.sources.find((s) => s.id === file.id), file);
    assert.deepEqual(decoded.sources.find((s) => s.id === guardrail.id), guardrail);
    assert.ok(pack.manifest.omittedIDs.includes("file-requirement-1"));
    const explicit = planContext(project, { ...options, recordIDs: [...options.recordIDs, "file-requirement-1"] });
    assert.ok(explicit.manifest.includedIDs.includes("file-requirement-1"), "explicit requirement retrieval still loads exact evidence");
    const followUp = planContext(project, { ...options, gapExploration: false });
    assert.ok(followUp.manifest.includedIDs.includes("file-requirement-1"), "submission follow-up keeps its existing source-trigger policy");
    assert.deepEqual(project, before);
  } finally { store.close(); }
});

test("legacy context-blocked response reopens unchanged and retries once with the mandatory-only saved-response allowance", async () => {
  const dir = mkdtempSync(join(tmpdir(), "reqwizit-followup-budget-"));
  const path = join(dir, "projects.sqlite");
  let store = new ProjectStore(path);
  let queue: DiscoveryQueue | undefined;
  try {
    let project = seed(store);
    for (let i = 0; i < 9; i++) project = store.note(project.id, project.revision, String.fromCharCode(65 + i).repeat(12000), "project");
    const question = project.questions[0]!;
    const submission = store.enqueue(project.id, { id: crypto.randomUUID(), auto: false, research: false,
      input: { type: "answer", questionID: question.id, questionText: question.text, sourceID: question.sourceID,
        answer: { kind: "answer", text: "  Saved cross-cutting response\r\n" } } });
    store.applyQueued(project.id);
    project = store.get(project.id);
    const saved = store.submissions(project.id).find((s) => s.id === submission.id)!;
    const task = { recordIDs: [saved.appliedSourceID!, question.id], requiredEpicIDs: [question.epicID], isolatedTask: true, expandMandatory: true };
    assert.throws(() => planContext(project, task), (e: unknown) => {
      assert.ok(e instanceof ContextBudgetError);
      saved.status = "needs-attention";
      const { revision, characters, budget, epicIDs, sectionCharacters } = e.manifest;
      saved.contextBlock = { revision, characters, budget, epicIDs, sectionCharacters };
      saved.diagnostic = e.message;
      assert.equal(budget, 96000);
      return true;
    });
    store.saveSubmission(saved);
    for (const variant of [{ advisory: true }, { gapExploration: true }, { isolatedTask: false }, { budget: 48001 }]) {
      assert.throws(() => planContext(project, { ...task, submissionFollowup: true, ...variant }), ContextBudgetError);
    }
    const expected = planContext(project, { ...task, submissionFollowup: true });
    assert.equal(expected.manifest.budget, 144000);
    assert.ok(expected.manifest.characters > 96000 && expected.manifest.characters <= 144000);
    assert.equal(expected.manifest.characters, JSON.stringify(expected.data).length);
    store.close();
    store = new ProjectStore(path);
    assert.deepEqual(store.get(project.id), project);
    assert.deepEqual(store.submissions(project.id).find((s) => s.id === saved.id), saved);
    let calls = 0;
    queue = new DiscoveryQueue(new DiscoveryService(store, { async analyze(snapshot, options) {
      calls++;
      assert.equal(options.context.manifest.budget, 144000);
      assert.equal(options.context.manifest.characters, expected.manifest.characters);
      assert.deepEqual(options.context.manifest.includedIDs, expected.manifest.includedIDs);
      const data = decodeContext<{ sources: Project["sources"]; questions: Project["questions"]; relatedRecordHints?: unknown }>(options.context.data);
      assert.equal(data.relatedRecordHints, undefined, "larger allowance cannot refill optional hints");
      for (const source of project.sources.filter((s) => s.kind === "note" || s.id === saved.appliedSourceID)) {
        assert.deepEqual(data.sources.find((s) => s.id === source.id), source);
      }
      const detailed = data.questions.find((q) => q.id === question.id)!;
      assert.equal(detailed.text, question.text);
      assert.deepEqual(detailed.options, question.options);
      assert.deepEqual(snapshot, project);
      return empty();
    } }));
    assert.equal(calls, 0, "reopen does not replay model work");
    queue.resume(project.id); await idle(queue, project.id);
    assert.equal(calls, 1);
    const completed = store.submissions(project.id).find((s) => s.id === saved.id)!;
    assert.equal(completed.status, "completed");
    assert.equal(completed.contextBlock, undefined);
    assert.equal(completed.appliedSourceID, saved.appliedSourceID);
    assert.deepEqual(store.get(project.id).sources, project.sources, "retry never reapplies the human input");
    await queue.close(); queue = undefined;
    store.close(); store = new ProjectStore(path);
    assert.equal(store.submissions(project.id).find((s) => s.id === saved.id)!.status, "completed");
  } finally { await queue?.close(); store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test("isolated follow-up projects verified background approvals but never target history or human addenda", () => {
  const store = new ProjectStore(":memory:");
  try {
    const project = seed(store);
    const requirementID = "shared-decision";
    const snapshot = (statement: string, addendum = "") => `Requirement ${requirementID}: ${statement}\nAcceptance scenarios: ["Exact scenario"]\nHuman decision: accepted\nAddendum: ${addendum}`;
    const old = { id: "old-approval", epicID: "project", kind: "confirmation" as const, requirementID,
      text: snapshot("Historical wording " + "x".repeat(120000)) };
    const current = { id: "current-approval", epicID: "project", kind: "confirmation" as const, requirementID,
      supersedes: old.id, text: snapshot("Current shared behavior") };
    project.sources.push(old, current);
    project.requirements.push({ id: requirementID, epicID: "project", status: "accepted", statement: "Current shared behavior",
      acceptance: ["Exact scenario"], rationale: "Shared guardrail", reviewNote: "", sourceIDs: [old.id, current.id] });
    const task = { focusEpicID: "inbox", recordIDs: [project.questions[0]!.id, project.questions[0]!.sourceID!], isolatedTask: true, expandMandatory: true };
    const before = structuredClone(project);
    const pack = planContext(project, task);
    assert.ok(pack.manifest.characters < 48000);
    assert.ok(pack.manifest.omittedIDs.includes(old.id));
    assert.deepEqual(pack.manifest.decisionProjection?.omittedReviewSourceIDs, [old.id]);
    const data = decodeContext<{ sources: Project["sources"]; requirements: Project["requirements"]; currentDecisions: unknown }>(pack.data);
    assert.ok(data.currentDecisions);
    assert.deepEqual(data.sources.find((s) => s.id === current.id), current);
    assert.deepEqual(data.requirements.find((r) => r.id === requirementID), project.requirements[0]);
    assert.ok(!JSON.stringify(pack.data).includes(old.text));
    assert.deepEqual(planContext(project, task), pack, "repeated planning of saved evidence is deterministic");
    for (const recordID of [requirementID, old.id, current.id]) {
      assert.throws(() => planContext(project, { ...task, recordIDs: [recordID] }), ContextBudgetError, "target approval history stays exact");
      assert.throws(() => planContext(project, { ...task, supportingRecordIDs: [recordID] }), ContextBudgetError, "explicit supporting evidence stays exact");
    }
    for (const variant of ["addendum", "unknown", "branch", "mismatch"] as const) {
      const candidate = structuredClone(project);
      const previous = candidate.sources.find((s) => s.id === old.id)!;
      if (variant === "addendum") previous.text = snapshot("Historical wording " + "x".repeat(120000), "Never discard this human constraint");
      if (variant === "unknown") previous.text = "Unknown review prose " + "y".repeat(120000);
      if (variant === "branch") candidate.sources.push({ ...current, id: "branched-approval" });
      if (variant === "mismatch") candidate.requirements[0]!.statement = "Unapproved different wording";
      assert.throws(() => planContext(candidate, task), ContextBudgetError, variant);
    }
    assert.deepEqual(project, before, "stored history, source links and revision are never rewritten");
  } finally { store.close(); }
});

test("indivisible mandatory human constraints beyond the fallback fail before inference and retain the attempted manifest", async () => {
  const store = new ProjectStore(":memory:");
  try {
    let project = seed(store);
    for (let i = 0; i < 8; i++) project = store.note(project.id, project.revision, String.fromCharCode(97 + i).repeat(12000), "project");
    let calls = 0;
    const job = await new DiscoveryService(store, { async analyze() { calls++; return empty(); } })
      .analyze(project.id, project.revision, { focusEpicID: "inbox", recordIDs: [project.questions[0]!.id], submissionIDs: ["fixture-submission"] });
    assert.equal(calls, 0); assert.equal(job.status, "failed");
    assert.equal(job.context!.partial, true); assert.ok(job.context!.characters > job.context!.budget);
    assert.equal(job.context!.budget, 96000);
    assert.deepEqual(job.context!.submissionIDs, ["fixture-submission"]);
    assert.match(job.diagnostic!, /mandatory human constraints/);
    assert.deepEqual(store.get(project.id), project);
  } finally { store.close(); }
});

test("cancellation in a later group and worker restart preserve progress until explicit resume", async () => {
  const store = new ProjectStore(":memory:");
  const project = seed(store); corrections(store, project);
  let calls = 0;
  const queue = new DiscoveryQueue(new DiscoveryService(store, { async analyze() {
    calls++; if (calls === 2) queue.stop(project.id); return empty();
  } }));
  let restarted: DiscoveryQueue | undefined;
  try {
    queue.resume(project.id); await idle(queue, project.id);
    assert.equal(store.jobs(project.id).at(-1)!.status, "cancelled");
    const completed = store.submissions(project.id).filter((s) => s.status === "completed").map((s) => s.id);
    assert.ok(completed.length > 0);
    const sources = store.get(project.id).sources;
    await queue.close();
    restarted = new DiscoveryQueue(new DiscoveryService(store, { async analyze() { calls++; return empty(); } }));
    assert.equal(calls, 2); assert.equal(restarted.isActive(project.id), false);
    assert.equal(store.queuePaused(project.id), true);
    restarted.resume(project.id); await idle(restarted, project.id);
    assert.equal(calls, 6); assert.deepEqual(store.get(project.id).sources, sources);
    assert.ok(store.submissions(project.id).every((s) => s.status === "completed"));
    assert.ok(store.jobs(project.id).at(-1)!.context!.submissionIDs!.every((id) => !completed.includes(id)));
  } finally { await queue.close(); await restarted?.close(); store.close(); }
});

test("task fallback pins cross-cutting decisions, transitive dependency decisions and accepted requirements", () => {
  const store = new ProjectStore(":memory:");
  try {
    const project = seed(store);
    project.epics.push({ id: "dependency", title: "Dependency", purpose: "Shared behavior", dependencies: [], archived: false });
    project.epics.find((e) => e.id === "inbox")!.dependencies = ["dependency"];
    project.sources.push({ id: "guardrail", epicID: "project", kind: "note", text: "  Never expose customer data\n" },
      { id: "dependency-rule", epicID: "dependency", kind: "note", text: "  Retain audit events\n" });
    project.requirements.push({ id: "accepted", epicID: "dependency", statement: "Retain audit events", rationale: "Confirmed", status: "accepted",
      sourceIDs: ["dependency-rule"], acceptance: ["Audit events survive restart"] });
    for (const isolatedTask of [false, true]) {
      const pack = planContext(project, { focusEpicID: "inbox", recordIDs: [project.questions[0]!.id], isolatedTask });
      assert.equal(pack.manifest.partial, true);
      assert.ok(pack.manifest.epicIDs!.includes("dependency"));
      for (const id of ["guardrail", "dependency-rule", "accepted"]) assert.ok(pack.manifest.includedIDs.includes(id));
      const data = pack.data as { requirements: unknown[] };
      assert.deepEqual(data.requirements, project.requirements);
    }
    project.questions[0]!.epicID = "dependency";
    const moved = planContext(project, { focusEpicID: "dependency", budget: 6000 });
    assert.equal(moved.manifest.partial, true);
    assert.ok(moved.manifest.includedIDs.includes(project.questions[0]!.sourceID!), "immutable answer evidence follows its moved question");
    assert.ok(!moved.manifest.includedIDs.includes(project.questions[1]!.sourceID!), "unrelated former-area answers stay outside the focused scope");
  } finally { store.close(); }
});

test("question help can fit independently of a large area and counts omitted help history", async () => {
  const store = new ProjectStore(":memory:");
  try {
    const project = seed(store);
    assert.ok(JSON.stringify(project).length > 48000);
    let calls = 0;
    const service = new DiscoveryService(store, { async analyze() { assert.fail("Unexpected discovery"); },
      async clarify(_snapshot, _request, options) {
        calls++; assert.ok(options.context.manifest.characters <= 48000);
        assert.ok(options.context.manifest.omittedIDs.includes(project.sources.at(-1)!.id));
        const data = options.context.data as { omittedHelpExchanges: number };
        if (calls >= 7) assert.ok(data.omittedHelpExchanges > 0);
        return { explanation: "e".repeat(6000), assumptions: [], followUp: null };
      } });
    for (let i = 0; i < 8; i++) {
      const job = await service.clarify(project.id, project.revision, { questionID: project.questions[0]!.id, action: "why" });
      assert.equal(job.status, "completed");
    }
    assert.equal(calls, 8); assert.deepEqual(store.get(project.id), project);
  } finally { store.close(); }
});
