import type { SimulationSnapshot } from '../simulation/snapshots/SimulationSnapshot';

export interface BrakeAudioParams {
  readonly brakeHissGain: number;
  readonly brakeCutoffHz: number;
  readonly handbrakeClick: 'none' | 'engage' | 'release';
  readonly handbrakeEngaged: boolean;
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.min(max, Math.max(min, v));
}

/**
 * Pure service-brake and handbrake audio computation.
 * Completely silent when brakes are released or vehicle is stationary.
 */
export function computeBrakeAudioParams(
  snapshot: SimulationSnapshot | null,
  prevHandbrakeEngaged: boolean,
): BrakeAudioParams {
  if (!snapshot) {
    return {
      brakeHissGain: 0,
      brakeCutoffHz: 900,
      handbrakeClick: 'none',
      handbrakeEngaged: false,
    };
  }

  const brake = Number.isFinite(snapshot.brake) ? clamp(snapshot.brake, 0, 1) : 0;
  const handbrake = Number.isFinite(snapshot.handbrake) ? clamp(snapshot.handbrake, 0, 1) : 0;
  const speedMS = Math.abs(
    snapshot.vehicle?.diagnostics.forwardSpeedMS ?? snapshot.estimatedLongitudinalSpeedMS ?? 0,
  );
  const safeSpeed = Number.isFinite(speedMS) ? speedMS : 0;

  let brakeHissGain = 0;
  if (brake > 0.12 && safeSpeed > 0.6) {
    const pressure = clamp((brake - 0.1) / 0.9, 0, 1);
    const speedFactor = clamp(safeSpeed / 16, 0.12, 1.0);
    brakeHissGain = clamp(pressure * speedFactor * 0.14, 0, 0.16);
  }
  const brakeCutoffHz = clamp(650 + safeSpeed * 32 + brake * 750, 550, 2600);

  let handbrakeEngaged = prevHandbrakeEngaged;
  let handbrakeClick: 'none' | 'engage' | 'release' = 'none';
  if (!prevHandbrakeEngaged && handbrake >= 0.5) {
    handbrakeEngaged = true;
    handbrakeClick = 'engage';
  } else if (prevHandbrakeEngaged && handbrake <= 0.25) {
    handbrakeEngaged = false;
    handbrakeClick = 'release';
  }

  return {
    brakeHissGain,
    brakeCutoffHz,
    handbrakeClick,
    handbrakeEngaged,
  };
}

/**
 * Persistent brake-pad scrub sound plus discrete mechanical handbrake ratchet click.
 */
export class BrakeAudio {
  private ctx: AudioContext | null = null;
  private output: GainNode | null = null;
  private hissSrc: AudioBufferSourceNode | null = null;
  private hissFilter: BiquadFilterNode | null = null;
  private hissGain: GainNode | null = null;
  private handbrakeEngaged = false;
  private lastParams: BrakeAudioParams = computeBrakeAudioParams(null, false);

  public mount(ctx: AudioContext, output: GainNode, pinkNoise: AudioBuffer): void {
    this.dispose();
    this.ctx = ctx;
    this.output = output;

    const hissSrc = ctx.createBufferSource();
    hissSrc.buffer = pinkNoise;
    hissSrc.loop = true;

    const hissFilter = ctx.createBiquadFilter();
    hissFilter.type = 'bandpass';
    hissFilter.frequency.value = 1100;
    hissFilter.Q.value = 1.9;

    const hissGain = ctx.createGain();
    hissGain.gain.value = 0;

    hissSrc.connect(hissFilter).connect(hissGain).connect(output);
    hissSrc.start();

    this.hissSrc = hissSrc;
    this.hissFilter = hissFilter;
    this.hissGain = hissGain;
  }

  public getLastParams(): BrakeAudioParams {
    return this.lastParams;
  }

  public update(snapshot: SimulationSnapshot | null, active: boolean): BrakeAudioParams {
    const params = active
      ? computeBrakeAudioParams(snapshot, this.handbrakeEngaged)
      : computeBrakeAudioParams(null, this.handbrakeEngaged);
    this.handbrakeEngaged = params.handbrakeEngaged;
    this.lastParams = params;

    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return params;

    const now = ctx.currentTime;
    this.hissFilter?.frequency.setTargetAtTime(params.brakeCutoffHz, now, 0.06);
    this.hissGain?.gain.setTargetAtTime(params.brakeHissGain, now, 0.05);

    if (active && params.handbrakeClick !== 'none') {
      this.triggerHandbrakeRatchet(params.handbrakeClick === 'engage');
    }

    return params;
  }

  private triggerHandbrakeRatchet(engaging: boolean): void {
    const ctx = this.ctx;
    const output = this.output;
    if (!ctx || !output || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    const clicks = engaging ? 3 : 1;
    for (let i = 0; i < clicks; i += 1) {
      const t = now + i * 0.032;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(engaging ? 760 + i * 110 : 520, t);
      osc.frequency.exponentialRampToValueAtTime(220, t + 0.022);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(engaging ? 0.075 : 0.06, t + 0.003);
      gain.gain.exponentialRampToValueAtTime(0.0008, t + 0.025);
      osc.connect(gain).connect(output);
      osc.start(t);
      osc.stop(t + 0.03);
    }
  }

  public silence(): void {
    if (!this.ctx) return;
    this.hissGain?.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
  }

  public dispose(): void {
    try {
      this.hissSrc?.stop();
    } catch {
      // Ignore already stopped source
    }
    this.hissSrc?.disconnect();
    this.hissFilter?.disconnect();
    this.hissGain?.disconnect();
    this.ctx = null;
    this.output = null;
    this.hissSrc = null;
    this.hissFilter = null;
    this.hissGain = null;
    this.handbrakeEngaged = false;
  }
}
