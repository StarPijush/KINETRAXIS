import type { GearIndex } from '../simulation/core/SimulationTypes';
import type { SimulationSnapshot } from '../simulation/snapshots/SimulationSnapshot';

export interface ShiftAudioEvent {
  readonly fromGear: GearIndex;
  readonly toGear: GearIndex;
  readonly tick: number;
  readonly direction: 'up' | 'down' | 'neutral' | 'reverse';
}

/**
 * Detects real successful gear transitions strictly from SimulationSnapshot
 * (never from rejected input commands) and plays subtle mechanical shift engagement audio
 * plus supplies a brief engine torque-cut dip multiplier.
 */
export class TransmissionAudio {
  private ctx: AudioContext | null = null;
  private output: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private lastObservedGear: GearIndex | null = null;
  private lastEventTick: number | null = null;
  private lastEventTimeS = -10;
  private lastDirection: ShiftAudioEvent['direction'] = 'up';
  private shiftEventsCount = 0;

  public mount(ctx: AudioContext, output: GainNode, noiseBuffer: AudioBuffer): void {
    this.ctx = ctx;
    this.output = output;
    this.noiseBuffer = noiseBuffer;
  }

  public resetTracking(): void {
    this.lastObservedGear = null;
    this.lastEventTick = null;
    this.lastEventTimeS = -10;
  }

  public getShiftEventsCount(): number {
    return this.shiftEventsCount;
  }

  public getLastShiftTick(): number | null {
    return this.lastEventTick;
  }

  /**
   * Brief engine audio torque-cut dip during real gear shifts (~75 ms on upshift).
   */
  public getEngineShiftDipMultiplier(nowS: number): number {
    const elapsed = nowS - this.lastEventTimeS;
    if (elapsed < 0 || elapsed > 0.14) return 1.0;
    if (this.lastDirection === 'up') {
      // Smooth quick cut then recover
      const t = elapsed / 0.11;
      if (t >= 1) return 1.0;
      return 0.42 + 0.58 * Math.pow(t, 1.6);
    }
    if (this.lastDirection === 'down') {
      // Subtle rev-match dip/swell
      const t = elapsed / 0.12;
      if (t >= 1) return 1.0;
      return 0.72 + 0.28 * t;
    }
    return 1.0;
  }

  /**
   * Evaluates snapshot gear state; only emits shift event/audio when actual selectedGear changes.
   */
  public processSnapshot(
    snapshot: SimulationSnapshot,
    nowS: number,
    allowAudio: boolean,
  ): ShiftAudioEvent | null {
    const gear = snapshot.selectedGear;
    if (!Number.isFinite(gear)) return null;

    if (this.lastObservedGear === null) {
      this.lastObservedGear = gear;
      return null;
    }

    // Ignore resets / backwards tick jumps (sync without false shift sound)
    if (this.lastEventTick !== null && snapshot.tick < this.lastEventTick) {
      this.lastObservedGear = gear;
      this.lastEventTick = null;
      return null;
    }

    if (gear === this.lastObservedGear) return null;

    const fromGear = this.lastObservedGear;
    const toGear = gear;
    this.lastObservedGear = toGear;

    const direction: ShiftAudioEvent['direction'] =
      toGear === 0
        ? 'neutral'
        : toGear < 0
          ? 'reverse'
          : toGear > fromGear
            ? 'up'
            : 'down';

    const event: ShiftAudioEvent = {
      fromGear,
      toGear,
      tick: snapshot.tick,
      direction,
    };

    this.shiftEventsCount += 1;
    this.lastEventTick = snapshot.tick;
    this.lastEventTimeS = nowS;
    this.lastDirection = direction;

    if (allowAudio) {
      this.triggerShiftClunk(direction);
    }
    return event;
  }

  private triggerShiftClunk(direction: ShiftAudioEvent['direction']): void {
    const ctx = this.ctx;
    const output = this.output;
    const noiseBuffer = this.noiseBuffer;
    if (!ctx || !output || !noiseBuffer || ctx.state !== 'running') return;

    const now = ctx.currentTime;

    // 1. Short low mechanical linkage thump
    const thumpOsc = ctx.createOscillator();
    const thumpGain = ctx.createGain();
    thumpOsc.type = 'triangle';
    const startHz = direction === 'up' ? 148 : direction === 'down' ? 124 : 98;
    thumpOsc.frequency.setValueAtTime(startHz, now);
    thumpOsc.frequency.exponentialRampToValueAtTime(48, now + 0.055);
    thumpGain.gain.setValueAtTime(0.001, now);
    thumpGain.gain.linearRampToValueAtTime(0.24, now + 0.006);
    thumpGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.08);
    thumpOsc.connect(thumpGain).connect(output);
    thumpOsc.start(now);
    thumpOsc.stop(now + 0.09);

    // 2. Crisp synchro/dog-clutch metallic tick
    const clickSrc = ctx.createBufferSource();
    clickSrc.buffer = noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(direction === 'neutral' ? 880 : 1480, now);
    bp.Q.setValueAtTime(3.2, now);
    const clickGain = ctx.createGain();
    clickGain.gain.setValueAtTime(0.001, now);
    clickGain.gain.linearRampToValueAtTime(direction === 'up' ? 0.16 : 0.12, now + 0.004);
    clickGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.048);
    clickSrc.connect(bp).connect(clickGain).connect(output);
    clickSrc.start(now, Math.random() * 0.8);
    clickSrc.stop(now + 0.06);
  }

  public dispose(): void {
    this.ctx = null;
    this.output = null;
    this.noiseBuffer = null;
    this.resetTracking();
  }
}
