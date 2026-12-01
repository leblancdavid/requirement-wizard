import { createHash } from "node:crypto";

/** Exact legacy tuple JSON, without a temporary tuple/native JSON call for
 * ordinary short strings and scalar values. Complex/long strings retain the
 * native encoder; this is not another memo or a relaxed identity encoding. */
function primitiveSignature(input: unknown): string {
  if (typeof input === "string" && input.length <= 51 && !/["\\\u0000-\u001f\ud800-\udfff]/.test(input))
    return `["string","${input}"]`;
  if (typeof input === "number")
    return Object.is(input, -0) ? '["number","negative-zero"]' : `["number",${Number.isFinite(input) ? input : "null"}]`;
  if (typeof input === "boolean") return input ? '["boolean",true]' : '["boolean",false]';
  if (input === null) return '["object",null]';
  if (input === undefined) return '["undefined",null]';
  return JSON.stringify([typeof input, input]);
}

/** Publication-private structural sharing, never a durable format or authority.
 * Exact ordered JSON structure is shared across separately decoded paid jobs so
 * repeated stage prefixes do not retain hundreds of duplicate object graphs.
 * Callers must use copy-on-write when sanitizing these private shared values. */
export class PublicationObjects {
  private readonly nodes = new Map<string, { value: unknown; bytes: number }>();
  private bytes = 0;
  private hashes = 0;
  private containers = 0;
  readonly profile = { reusedNodes: 0, createdNodes: 0, peakCacheBytes: 0 };
  constructor(private readonly limit = 8 * 1024 * 1024, private readonly entries = 8192) {}

  share<T>(value: T): T { return this.visit(value).value as T; }

  /** The output graph owns retained nodes; the lookup table is no longer needed
   * during rendering and must not pin discarded historical jobs. */
  clear() { this.nodes.clear(); this.bytes = 0; }

  workProfile() { return { hashes: this.hashes, containers: this.containers }; }

  private visit(input: unknown): { value: unknown; id: string } {
    let signature: string, bytes: number;
    let arrayChildren: { value: unknown; id: string }[] | undefined;
    let objectEntries: [string, unknown][] | undefined;
    let objectValues: unknown[] | undefined;
    const primitive = input === null || typeof input !== "object";
    if (Array.isArray(input)) {
      const children = input.map(item => this.visit(item));
      arrayChildren = children;
      signature = JSON.stringify(["array", children.map(child => child.id)]);
      bytes = 192 + input.length * 8;
    } else if (input !== null && typeof input === "object") {
      // These entries are private temporary tuples, not evidence. Reuse them as
      // the exact ordered signature instead of allocating two more tuple sets.
      const entries = Object.entries(input), values: unknown[] = [];
      bytes = 192;
      for (let index = 0; index < entries.length; index++) {
        const entry = entries[index]!, child = this.visit(entry[1]);
        values[index] = child.value; entry[1] = child.id;
        bytes += 24 + entry[0].length * 2;
      }
      objectEntries = entries; objectValues = values;
      signature = JSON.stringify(["object", entries]);
    } else {
      signature = primitiveSignature(input);
      bytes = 192 + (typeof input === "string" ? input.length * 2 : 8);
    }
    // Short primitive signatures already encode exact type/value, including -0.
    // Their namespace cannot collide with hexadecimal container/long-value hashes.
    // Keep large evidence hashed; never retain another large encoded text as a key.
    let id: string;
    if (primitive && signature.length <= 64) {
      id = `p:${signature}`;
      bytes += Math.max(0, id.length - 64) * 2;
    } else {
      this.hashes++;
      id = createHash("sha256").update(signature).digest("hex");
    }
    const cached = this.nodes.get(id);
    if (cached) { this.profile.reusedNodes++; return { id, value: cached.value }; }
    this.profile.createdNodes++;
    const value = arrayChildren ? arrayChildren.map(child => child.value)
      : objectEntries ? Object.fromEntries(objectEntries.map(([key], index) => [key, objectValues![index]])) : input;
    if (!primitive) this.containers++;
    if (bytes <= this.limit) {
      this.nodes.set(id, { value, bytes }); this.bytes += bytes;
      while (this.bytes > this.limit || this.nodes.size > this.entries) {
        const first = this.nodes.keys().next().value!;
        this.bytes -= this.nodes.get(first)!.bytes; this.nodes.delete(first);
      }
      this.profile.peakCacheBytes = Math.max(this.profile.peakCacheBytes, this.bytes);
    }
    return { id, value };
  }
}
