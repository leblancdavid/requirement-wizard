/** Action-local exact size measurements, never model verdicts or saved evidence.
 * The owner must scope keys to immutable rendering inputs for ONE synchronous
 * planning action. Only numeric sizes and bounded keys survive between probes. */
export const packingSizeLimits = { entries: 512, keyCharacters: 262144 } as const;
export type PackingSizeStats = {
  probes: number; measuredPackets: number; reusedMeasurements: number; evictions: number;
  peakEntries: number; peakKeyCharacters: number;
};

export class PackingSizes {
  readonly stats: PackingSizeStats = { probes: 0, measuredPackets: 0, reusedMeasurements: 0,
    evictions: 0, peakEntries: 0, peakKeyCharacters: 0 };
  private readonly sizes = new Map<string, number>();
  private keyCharacters = 0;

  measure(key: string, renderSize: () => number): number {
    this.stats.probes++;
    const cached = this.sizes.get(key);
    if (cached !== undefined) {
      this.stats.reusedMeasurements++;
      this.sizes.delete(key); this.sizes.set(key, cached);
      return cached;
    }
    this.stats.measuredPackets++;
    const size = renderSize(); // Never retain failures or partial calculations.
    if (!Number.isSafeInteger(size) || size < 0) throw new Error("Packing size must be a nonnegative safe integer.");
    if (key.length > packingSizeLimits.keyCharacters) return size;
    while (this.sizes.size >= packingSizeLimits.entries || this.keyCharacters + key.length > packingSizeLimits.keyCharacters) {
      const oldest = this.sizes.keys().next().value!;
      this.sizes.delete(oldest); this.keyCharacters -= oldest.length; this.stats.evictions++;
    }
    this.sizes.set(key, size); this.keyCharacters += key.length;
    this.stats.peakEntries = Math.max(this.stats.peakEntries, this.sizes.size);
    this.stats.peakKeyCharacters = Math.max(this.stats.peakKeyCharacters, this.keyCharacters);
    return size;
  }
}
