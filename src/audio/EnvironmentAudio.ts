import type { SimulationSnapshot } from '../simulation/snapshots/SimulationSnapshot';

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.min(max, Math.max(min, v));
}

/**
 * Subtle speed-reactive wind rush and proving-ground air ambience.
 * Keeps volume intentionally restrained so powertrain and tyre cues remain dominant.
 */
export class EnvironmentAudio {
  private ctx: AudioContext | null = null;
  private windSrc: AudioBufferSourceNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;

  public mount(ctx: AudioContext, output: GainNode, pinkNoise: AudioBuffer): void {
    this.dispose();
    this.ctx = ctx;

    const windSrc = ctx.createBufferSource();
    windSrc.buffer = pinkNoise;
    windSrc.loop = true;

    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 320;
    windFilter.Q.value = 0.65;

    const windGain = ctx.createGain();
    windGain.gain.value = 0;

    windSrc.connect(windFilter).connect(windGain).connect(output);
    windSrc.start();

    this.windSrc = windSrc;
    this.windFilter = windFilter;
    this.windGain = windGain;
  }

  public update(snapshot: SimulationSnapshot | null, active: boolean): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;

    if (!active || !snapshot) {
      this.windGain?.gain.setTargetAtTime(0, now, 0.12);
      return;
    }

    const speedMS = Math.abs(
      snapshot.vehicle?.diagnostics.forwardSpeedMS ?? snapshot.estimatedLongitudinalSpeedMS ?? 0,
    );
    const norm = clamp((Number.isFinite(speedMS) ? speedMS : 0) / 55, 0, 1.2);
    const targetGain = clamp(0.01 + Math.pow(Math.min(1, norm), 1.45) * 0.12, 0, 0.14);
    const targetHz = clamp(240 + norm * 780, 220, 1180);

    this.windFilter?.frequency.setTargetAtTime(targetHz, now, 0.15);
    this.windGain?.gain.setTargetAtTime(targetGain, now, 0.15);
  }

  public silence(): void {
    if (!this.ctx) return;
    this.windGain?.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
  }

  public dispose(): void {
    try {
      this.windSrc?.stop();
    } catch {
      // Ignore already stopped
    }
    this.windSrc?.disconnect();
    this.windFilter?.disconnect();
    this.windGain?.disconnect();
    this.ctx = null;
    this.windSrc = null;
    this.windFilter = null;
    this.windGain = null;
  }
}
