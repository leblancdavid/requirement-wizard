/** Only exact failed size measurements: never contexts, originals or verdicts.
 * Owners bind keys to the immutable project, wire family and complete packet IDs.
 * An overflowing packet can skip re-encoding, never establish an accepted layout. */
export class EpicPacketOverflows {
  private readonly entries = new Map<string, { characters: number; sections: Record<string, number> }>();
  constructor(private readonly limit = 512) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 512) throw new Error("Invalid packet-measurement cache bound.");
  }
  get size() { return this.entries.size; }
  get(key: string) {
    const value = this.entries.get(key);
    if (value) { this.entries.delete(key); this.entries.set(key, value); }
    return value ? { characters: value.characters, sections: { ...value.sections } } : undefined;
  }
  set(key: string, characters: number, sections: Record<string, number>) {
    if (!/^[a-f0-9]{64}$/.test(key) || !Number.isSafeInteger(characters) || characters <= 96000)
      throw new Error("Only exact oversized packet measurements may be reused.");
    const fields = Object.entries(sections);
    if (fields.length > 32 || fields.some(([name, size]) => name.length > 64 || !Number.isSafeInteger(size) || size < 0))
      throw new Error("Packet sections must be bounded numeric size measurements.");
    this.entries.delete(key);
    if (this.entries.size >= this.limit) this.entries.delete(this.entries.keys().next().value!);
    this.entries.set(key, { characters, sections: { ...sections } });
  }
}
