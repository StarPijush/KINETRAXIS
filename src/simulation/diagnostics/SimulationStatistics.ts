/**
 * Rolling window statistics collector with zero per-tick object allocations.
 * Measures average and p95 update durations safely for real-time 120 Hz targets.
 */
export class SimulationStatistics {
  private readonly samplesMs: Float64Array;
  private readonly sortedScratch: Float64Array;
  private writeIndex = 0;
  private sampleCount = 0;
  private totalUpdates = 0;
  private maxDurationMs = 0;
  private lastDurationMs = 0;
  private sumDurationMs = 0;

  constructor(windowSize = 240) {
    this.samplesMs = new Float64Array(Math.max(16, windowSize));
    this.sortedScratch = new Float64Array(Math.max(16, windowSize));
  }

  public recordUpdateMs(durationMs: number): void {
    const safe = Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : 0;
    const cap = this.samplesMs.length;

    if (this.sampleCount < cap) {
      this.sampleCount += 1;
    } else {
      this.sumDurationMs -= this.samplesMs[this.writeIndex];
    }

    this.samplesMs[this.writeIndex] = safe;
    this.sumDurationMs += safe;
    this.writeIndex = (this.writeIndex + 1) % cap;
    this.totalUpdates += 1;
    this.lastDurationMs = safe;
    if (safe > this.maxDurationMs) this.maxDurationMs = safe;
  }

  public getAverageMs(): number {
    return this.sampleCount > 0 ? this.sumDurationMs / this.sampleCount : 0;
  }

  public getP95Ms(): number {
    if (this.sampleCount === 0) return 0;
    for (let i = 0; i < this.sampleCount; i += 1) {
      this.sortedScratch[i] = this.samplesMs[i];
    }
    const slice = this.sortedScratch.subarray(0, this.sampleCount);
    slice.sort();
    const idx = Math.min(this.sampleCount - 1, Math.floor(this.sampleCount * 0.95));
    return slice[idx];
  }

  public getMaxMs(): number {
    return this.maxDurationMs;
  }

  public getLastMs(): number {
    return this.lastDurationMs;
  }

  public getTotalUpdates(): number {
    return this.totalUpdates;
  }

  public reset(): void {
    this.samplesMs.fill(0);
    this.writeIndex = 0;
    this.sampleCount = 0;
    this.totalUpdates = 0;
    this.maxDurationMs = 0;
    this.lastDurationMs = 0;
    this.sumDurationMs = 0;
  }
}
