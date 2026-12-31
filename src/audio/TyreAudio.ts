import type { SimulationSnapshot } from '../simulation/snapshots/SimulationSnapshot';

export interface TyreAudioParams {
  readonly groundedCount: number;
  readonly rollingSpeedMS: number;
  readonly rollingGain: number;
  readonly rollingCutoffHz: number;
  readonly peakSlipLevel: number;
  readonly squealGain: number;
  readonly squealFreqHz: number;
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.min(max, Math.max(min, v));
}

/**
 * Pure tyre-audio mapping derived strictly from grounded wheel physics in SimulationSnapshot.
 * Normal straight driving produces zero tyre squeal; only real elevated slipRatio, slipAngleRad,
 * or near-limit frictionUtilization engages the rubber screech voice.
 */
export function computeTyreAudioParams(snapshot: SimulationSnapshot | null): TyreAudioParams {
  const wheels = snapshot?.vehicle?.wheels;
  if (!snapshot || !wheels || wheels.length === 0) {
    return {
      groundedCount: 0,
      rollingSpeedMS: 0,
      rollingGain: 0,
      rollingCutoffHz: 200,
      peakSlipLevel: 0,
      squealGain: 0,
      squealFreqHz: 1100,
    };
  }

  let groundedCount = 0;
  let speedSum = 0;
  let peakSlip = 0;

  for (const w of wheels) {
    if (!w.inContact || !Number.isFinite(w.normalForceN) || w.normalForceN < 60) continue;
    groundedCount += 1;
    const wheelSpeed = Math.abs(
      (Number.isFinite(w.angularVelocityRadS) ? w.angularVelocityRadS : 0) *
        (Number.isFinite(w.radiusM) ? w.radiusM : 0.32),
    );
    speedSum += wheelSpeed;

    const absRatio = Number.isFinite(w.slipRatio) ? Math.abs(w.slipRatio) : 0;
    const absAngle = Number.isFinite(w.slipAngleRad) ? Math.abs(w.slipAngleRad) : 0;
    const frictionUtil = Number.isFinite(w.frictionUtilization) ? w.frictionUtilization : 0;

    // Require meaningful slip and wheel motion before tyre squeal begins
    const latSlip = Math.max(0, (absAngle - 0.13) / 0.32); // ~7.5° threshold
    const longSlip = Math.max(0, (absRatio - 0.18) / 0.45);
    const loadGate = clamp(w.normalForceN / 2200, 0, 1);
    const utilGate = clamp((frictionUtil - 0.72) / 0.28, 0, 1);
    const speedGate = clamp((wheelSpeed - 1.5) / 4.0, 0, 1);

    const rawWheelSlip = Math.max(latSlip, longSlip) * Math.max(0.35, utilGate) * loadGate;
    const effectiveSlip = rawWheelSlip * (absRatio > 0.35 ? clamp(wheelSpeed / 2.0, 0, 1) : speedGate);
    if (effectiveSlip > peakSlip) peakSlip = effectiveSlip;
  }

  if (groundedCount === 0) {
    return {
      groundedCount: 0,
      rollingSpeedMS: 0,
      rollingGain: 0,
      rollingCutoffHz: 200,
      peakSlipLevel: 0,
      squealGain: 0,
      squealFreqHz: 1100,
    };
  }

  const avgSpeed = speedSum / groundedCount;
  const speedNorm = clamp(avgSpeed / 45, 0, 1.2);
  const rollingGain =
    avgSpeed < 0.3 ? 0 : clamp(0.015 + Math.pow(Math.min(1, speedNorm), 0.75) * 0.15, 0, 0.18);
  const rollingCutoffHz = clamp(180 + speedNorm * 680, 160, 1100);

  const clampedSlip = clamp(peakSlip, 0, 1);
  const squealGain = clampedSlip < 0.06 ? 0 : clamp(Math.pow(clampedSlip, 1.15) * 0.22, 0, 0.24);
  const squealFreqHz = clamp(980 + clampedSlip * 560 + Math.min(280, avgSpeed * 7), 900, 1950);

  return {
    groundedCount,
    rollingSpeedMS: avgSpeed,
    rollingGain,
    rollingCutoffHz,
    peakSlipLevel: clampedSlip,
    squealGain,
    squealFreqHz,
  };
}

/**
 * Persistent Web Audio synthesizer for road rolling noise and slip-driven tyre squeal.
 */
export class TyreAudio {
  private ctx: AudioContext | null = null;
  private rollSrc: AudioBufferSourceNode | null = null;
  private rollFilter: BiquadFilterNode | null = null;
  private rollGain: GainNode | null = null;

  private squealSrc: AudioBufferSourceNode | null = null;
  private squealBpA: BiquadFilterNode | null = null;
  private squealBpB: BiquadFilterNode | null = null;
  private squealGain: GainNode | null = null;
  private squealTone: OscillatorNode | null = null;
  private squealToneGain: GainNode | null = null;

  private lastParams: TyreAudioParams = computeTyreAudioParams(null);

  public mount(ctx: AudioContext, output: GainNode, pinkNoise: AudioBuffer): void {
    this.dispose();
    this.ctx = ctx;

    // 1. Broadband rolling tyre hum
    const rollSrc = ctx.createBufferSource();
    rollSrc.buffer = pinkNoise;
    rollSrc.loop = true;
    const rollFilter = ctx.createBiquadFilter();
    rollFilter.type = 'lowpass';
    rollFilter.frequency.value = 220;
    rollFilter.Q.value = 0.7;
    const rollGain = ctx.createGain();
    rollGain.gain.value = 0;
    rollSrc.connect(rollFilter).connect(rollGain).connect(output);
    rollSrc.start();

    // 2. Dual-band filtered noise + subtle resonant screech for real tyre slip
    const squealSrc = ctx.createBufferSource();
    squealSrc.buffer = pinkNoise;
    squealSrc.loop = true;
    const squealBpA = ctx.createBiquadFilter();
    squealBpA.type = 'bandpass';
    squealBpA.frequency.value = 1150;
    squealBpA.Q.value = 9.5;
    const squealBpB = ctx.createBiquadFilter();
    squealBpB.type = 'bandpass';
    squealBpB.frequency.value = 1680;
    squealBpB.Q.value = 11.0;
    const squealGain = ctx.createGain();
    squealGain.gain.value = 0;
    squealSrc.connect(squealBpA);
    squealSrc.connect(squealBpB);
    squealBpA.connect(squealGain);
    squealBpB.connect(squealGain);
    squealGain.connect(output);
    squealSrc.start();

    const squealTone = ctx.createOscillator();
    squealTone.type = 'sine';
    squealTone.frequency.value = 1220;
    const squealToneGain = ctx.createGain();
    squealToneGain.gain.value = 0;
    squealTone.connect(squealToneGain).connect(output);
    squealTone.start();

    this.rollSrc = rollSrc;
    this.rollFilter = rollFilter;
    this.rollGain = rollGain;
    this.squealSrc = squealSrc;
    this.squealBpA = squealBpA;
    this.squealBpB = squealBpB;
    this.squealGain = squealGain;
    this.squealTone = squealTone;
    this.squealToneGain = squealToneGain;
  }

  public getLastParams(): TyreAudioParams {
    return this.lastParams;
  }

  public update(snapshot: SimulationSnapshot | null, active: boolean): TyreAudioParams {
    const params = active ? computeTyreAudioParams(snapshot) : computeTyreAudioParams(null);
    this.lastParams = params;

    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return params;

    const now = ctx.currentTime;
    this.rollFilter?.frequency.setTargetAtTime(params.rollingCutoffHz, now, 0.08);
    this.rollGain?.gain.setTargetAtTime(params.rollingGain, now, 0.08);

    this.squealBpA?.frequency.setTargetAtTime(params.squealFreqHz, now, 0.04);
    this.squealBpB?.frequency.setTargetAtTime(params.squealFreqHz * 1.44, now, 0.04);
    this.squealGain?.gain.setTargetAtTime(params.squealGain, now, 0.035);

    this.squealTone?.frequency.setTargetAtTime(params.squealFreqHz * 1.02, now, 0.04);
    this.squealToneGain?.gain.setTargetAtTime(params.squealGain * 0.14, now, 0.035);

    return params;
  }

  public silence(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    this.rollGain?.gain.setTargetAtTime(0, now, 0.04);
    this.squealGain?.gain.setTargetAtTime(0, now, 0.03);
    this.squealToneGain?.gain.setTargetAtTime(0, now, 0.03);
  }

  public dispose(): void {
    try {
      this.rollSrc?.stop();
      this.squealSrc?.stop();
      this.squealTone?.stop();
    } catch {
      // Ignore already stopped sources
    }
    this.rollSrc?.disconnect();
    this.rollFilter?.disconnect();
    this.rollGain?.disconnect();
    this.squealSrc?.disconnect();
    this.squealBpA?.disconnect();
    this.squealBpB?.disconnect();
    this.squealGain?.disconnect();
    this.squealTone?.disconnect();
    this.squealToneGain?.disconnect();

    this.ctx = null;
    this.rollSrc = null;
    this.rollFilter = null;
    this.rollGain = null;
    this.squealSrc = null;
    this.squealBpA = null;
    this.squealBpB = null;
    this.squealGain = null;
    this.squealTone = null;
    this.squealToneGain = null;
  }
}
