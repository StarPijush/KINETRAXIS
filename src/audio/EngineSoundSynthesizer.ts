import { createSoftSaturationCurve } from './AudioLifecycle';
import {
  type EngineAudioProfile,
  type EngineSynthesisParams,
} from './EngineAudioProfile';

/**
 * Multi-layer procedural Web Audio internal-combustion & rotary engine synthesizer.
 *
 * Uses reusable oscillators (half-order rumble, sub-fundamental, primary sawtooth,
 * 2nd-harmonic body, optional turbo/supercharger induction) routed through soft saturation,
 * exhaust formant resonance EQ, dynamic lowpass filtering, idle-lope modulation,
 * intake airflow noise, and smooth rev-limiter gating.
 *
 * Zero node creation happens per simulation frame (except rare one-shot starter/stall events).
 * PROVENANCE: 100% real-time procedural synthesis — NOT recorded engine audio samples.
 */
export class EngineSoundSynthesizer {
  private ctx: AudioContext | null = null;
  private output: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private profile: EngineAudioProfile | null = null;

  private halfOsc: OscillatorNode | null = null;
  private subOsc: OscillatorNode | null = null;
  private primaryOsc: OscillatorNode | null = null;
  private harmonic2Osc: OscillatorNode | null = null;

  private halfGain: GainNode | null = null;
  private subGain: GainNode | null = null;
  private primaryGain: GainNode | null = null;
  private harmonic2Gain: GainNode | null = null;

  private mixerGain: GainNode | null = null;
  private shaper: WaveShaperNode | null = null;
  private formantLow: BiquadFilterNode | null = null;
  private formantMid: BiquadFilterNode | null = null;
  private exhaustLp: BiquadFilterNode | null = null;
  private exhaustBus: GainNode | null = null;

  private intakeSrc: AudioBufferSourceNode | null = null;
  private intakeFilter: BiquadFilterNode | null = null;
  private intakeGain: GainNode | null = null;

  private inductionOsc: OscillatorNode | null = null;
  private inductionGain: GainNode | null = null;

  private lopeOsc: OscillatorNode | null = null;
  private lopeDepthGain: GainNode | null = null;
  private lopeTargetGain: GainNode | null = null;

  private limiterOsc: OscillatorNode | null = null;
  private limiterDepthGain: GainNode | null = null;
  private limiterGateGain: GainNode | null = null;

  private lastStarterAtMs = -10_000;
  private lastStallAtMs = -10_000;

  public mount(
    ctx: AudioContext,
    output: GainNode,
    pinkNoise: AudioBuffer,
    profile: EngineAudioProfile,
  ): void {
    this.dispose();
    this.ctx = ctx;
    this.output = output;
    this.noiseBuffer = pinkNoise;
    this.profile = profile;

    const [wHalf, wFund, w2nd] = profile.harmonicWeights;

    // 1. Harmonic combustion voices
    const halfOsc = ctx.createOscillator();
    halfOsc.type = 'sawtooth';
    halfOsc.frequency.value = 18;
    halfOsc.detune.value = -profile.voiceDetuneCents;
    const halfGain = ctx.createGain();
    halfGain.gain.value = wHalf * 0.36;

    const subOsc = ctx.createOscillator();
    subOsc.type = 'triangle';
    subOsc.frequency.value = 28;
    const subGain = ctx.createGain();
    subGain.gain.value = wFund * 0.42;

    const primaryOsc = ctx.createOscillator();
    primaryOsc.type = 'sawtooth';
    primaryOsc.frequency.value = 32;
    const primaryGain = ctx.createGain();
    primaryGain.gain.value = wFund * 0.34;

    const harmonic2Osc = ctx.createOscillator();
    harmonic2Osc.type = 'triangle';
    harmonic2Osc.frequency.value = 64;
    harmonic2Osc.detune.value = profile.voiceDetuneCents;
    const harmonic2Gain = ctx.createGain();
    harmonic2Gain.gain.value = w2nd * 0.25;

    const mixerGain = ctx.createGain();
    mixerGain.gain.value = 0.65;

    const shaper = ctx.createWaveShaper();
    shaper.curve = createSoftSaturationCurve(1.85);
    shaper.oversample = '2x';

    // 2. Exhaust body formant EQ + dynamic load lowpass
    const formantLow = ctx.createBiquadFilter();
    formantLow.type = 'peaking';
    formantLow.frequency.value = profile.exhaustFormantHz[0];
    formantLow.Q.value = 1.4;
    formantLow.gain.value = 4.5;

    const formantMid = ctx.createBiquadFilter();
    formantMid.type = 'peaking';
    formantMid.frequency.value = profile.exhaustFormantHz[1];
    formantMid.Q.value = 1.7;
    formantMid.gain.value = 2.6;

    const exhaustLp = ctx.createBiquadFilter();
    exhaustLp.type = 'lowpass';
    exhaustLp.frequency.value = profile.exhaustCutoffRangeHz[0];
    exhaustLp.Q.value = 1.6;

    // 3. Idle-lope modulation (scales to zero above ~2× idle)
    const lopeTargetGain = ctx.createGain();
    lopeTargetGain.gain.value = 1.0;
    const lopeOsc = ctx.createOscillator();
    lopeOsc.type = 'sine';
    lopeOsc.frequency.value = 7.2;
    const lopeDepthGain = ctx.createGain();
    lopeDepthGain.gain.value = 0;
    lopeOsc.connect(lopeDepthGain).connect(lopeTargetGain.gain);

    // 4. Rev-limiter smooth fuel-cut gate
    const limiterGateGain = ctx.createGain();
    limiterGateGain.gain.value = 1.0;
    const limiterOsc = ctx.createOscillator();
    limiterOsc.type = 'square';
    limiterOsc.frequency.value = profile.revLimiterHz;
    const limiterDepthGain = ctx.createGain();
    limiterDepthGain.gain.value = 0;
    limiterOsc.connect(limiterDepthGain).connect(limiterGateGain.gain);

    const exhaustBus = ctx.createGain();
    exhaustBus.gain.value = 0;

    halfOsc.connect(halfGain).connect(mixerGain);
    subOsc.connect(subGain).connect(mixerGain);
    primaryOsc.connect(primaryGain).connect(mixerGain);
    harmonic2Osc.connect(harmonic2Gain).connect(mixerGain);

    mixerGain
      .connect(shaper)
      .connect(formantLow)
      .connect(formantMid)
      .connect(exhaustLp)
      .connect(lopeTargetGain)
      .connect(limiterGateGain)
      .connect(exhaustBus)
      .connect(output);

    // 5. Throttle-reactive intake roar noise
    const intakeSrc = ctx.createBufferSource();
    intakeSrc.buffer = pinkNoise;
    intakeSrc.loop = true;
    const intakeFilter = ctx.createBiquadFilter();
    intakeFilter.type = 'bandpass';
    intakeFilter.frequency.value = 600;
    intakeFilter.Q.value = 1.2;
    const intakeGain = ctx.createGain();
    intakeGain.gain.value = 0;
    intakeSrc.connect(intakeFilter).connect(intakeGain).connect(output);

    // 6. Optional forced-induction layer (turbo spool / supercharger whine)
    const inductionOsc = ctx.createOscillator();
    inductionOsc.type = profile.induction === 'supercharger' ? 'triangle' : 'sine';
    inductionOsc.frequency.value = 1400;
    const inductionGain = ctx.createGain();
    inductionGain.gain.value = 0;
    inductionOsc.connect(inductionGain).connect(output);

    halfOsc.start();
    subOsc.start();
    primaryOsc.start();
    harmonic2Osc.start();
    lopeOsc.start();
    limiterOsc.start();
    intakeSrc.start();
    inductionOsc.start();

    this.halfOsc = halfOsc;
    this.subOsc = subOsc;
    this.primaryOsc = primaryOsc;
    this.harmonic2Osc = harmonic2Osc;
    this.halfGain = halfGain;
    this.subGain = subGain;
    this.primaryGain = primaryGain;
    this.harmonic2Gain = harmonic2Gain;
    this.mixerGain = mixerGain;
    this.shaper = shaper;
    this.formantLow = formantLow;
    this.formantMid = formantMid;
    this.exhaustLp = exhaustLp;
    this.exhaustBus = exhaustBus;
    this.intakeSrc = intakeSrc;
    this.intakeFilter = intakeFilter;
    this.intakeGain = intakeGain;
    this.inductionOsc = inductionOsc;
    this.inductionGain = inductionGain;
    this.lopeOsc = lopeOsc;
    this.lopeDepthGain = lopeDepthGain;
    this.lopeTargetGain = lopeTargetGain;
    this.limiterOsc = limiterOsc;
    this.limiterDepthGain = limiterDepthGain;
    this.limiterGateGain = limiterGateGain;
  }

  public setProfile(profile: EngineAudioProfile): void {
    this.profile = profile;
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const [wHalf, wFund, w2nd] = profile.harmonicWeights;
    this.halfGain?.gain.setTargetAtTime(wHalf * 0.36, now, 0.08);
    this.subGain?.gain.setTargetAtTime(wFund * 0.42, now, 0.08);
    this.primaryGain?.gain.setTargetAtTime(wFund * 0.34, now, 0.08);
    this.harmonic2Gain?.gain.setTargetAtTime(w2nd * 0.25, now, 0.08);
    this.formantLow?.frequency.setTargetAtTime(profile.exhaustFormantHz[0], now, 0.1);
    this.formantMid?.frequency.setTargetAtTime(profile.exhaustFormantHz[1], now, 0.1);
    this.limiterOsc?.frequency.setTargetAtTime(profile.revLimiterHz, now, 0.05);
    if (this.inductionOsc) {
      this.inductionOsc.type = profile.induction === 'supercharger' ? 'triangle' : 'sine';
    }
  }

  public applyParams(params: EngineSynthesisParams, allowOutput: boolean): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;

    if (!allowOutput || !params.active) {
      this.exhaustBus?.gain.setTargetAtTime(0, now, 0.045);
      this.intakeGain?.gain.setTargetAtTime(0, now, 0.04);
      this.inductionGain?.gain.setTargetAtTime(0, now, 0.04);
      this.limiterDepthGain?.gain.setTargetAtTime(0, now, 0.03);
      return;
    }

    // Smooth pitch tracking — responsive without zipper noise
    this.halfOsc?.frequency.setTargetAtTime(params.halfOrderHz, now, 0.025);
    this.subOsc?.frequency.setTargetAtTime(params.subHz, now, 0.022);
    this.primaryOsc?.frequency.setTargetAtTime(params.firingHz, now, 0.02);
    this.harmonic2Osc?.frequency.setTargetAtTime(params.harmonic2Hz, now, 0.022);

    // Filter brightness & resonance follow real load + overrun character
    this.exhaustLp?.frequency.setTargetAtTime(params.exhaustCutoffHz, now, 0.032);
    this.exhaustLp?.Q.setTargetAtTime(params.exhaustQ, now, 0.05);

    // Subtle idle lope
    this.lopeOsc?.frequency.setTargetAtTime(5.2 + params.rpmNorm * 8.0, now, 0.08);
    this.lopeDepthGain?.gain.setTargetAtTime(params.idleLopeDepth * 0.14, now, 0.06);

    // Smooth rev-limiter fuel cut chatter when hit
    this.limiterDepthGain?.gain.setTargetAtTime(params.limiterActive ? 0.34 : 0, now, 0.015);

    this.exhaustBus?.gain.setTargetAtTime(params.mainGain, now, 0.028);

    this.intakeFilter?.frequency.setTargetAtTime(params.intakeCutoffHz, now, 0.04);
    this.intakeGain?.gain.setTargetAtTime(params.intakeGain, now, 0.035);

    this.inductionOsc?.frequency.setTargetAtTime(params.inductionHz, now, 0.05);
    this.inductionGain?.gain.setTargetAtTime(params.inductionGain, now, 0.06);
  }

  /**
   * One-shot starter motor cranking + ignition catch sound (cooldown-guarded to prevent spam).
   */
  public triggerStarterAndCatch(nowMs = performance.now()): boolean {
    if (nowMs - this.lastStarterAtMs < 650) return false;
    this.lastStarterAtMs = nowMs;

    const ctx = this.ctx;
    const output = this.output;
    if (!ctx || !output || ctx.state !== 'running') return true;

    const now = ctx.currentTime;
    const crankOsc = ctx.createOscillator();
    crankOsc.type = 'sawtooth';
    crankOsc.frequency.setValueAtTime(68, now);
    crankOsc.frequency.linearRampToValueAtTime(84, now + 0.14);
    crankOsc.frequency.linearRampToValueAtTime(72, now + 0.24);
    crankOsc.frequency.exponentialRampToValueAtTime(145, now + 0.36);

    const crankLp = ctx.createBiquadFilter();
    crankLp.type = 'lowpass';
    crankLp.frequency.setValueAtTime(520, now);
    crankLp.frequency.linearRampToValueAtTime(1100, now + 0.34);

    const crankGain = ctx.createGain();
    crankGain.gain.setValueAtTime(0.001, now);
    crankGain.gain.linearRampToValueAtTime(0.24, now + 0.04);
    crankGain.gain.linearRampToValueAtTime(0.18, now + 0.25);
    crankGain.gain.linearRampToValueAtTime(0.32, now + 0.34);
    crankGain.gain.exponentialRampToValueAtTime(0.001, now + 0.52);

    crankOsc.connect(crankLp).connect(crankGain).connect(output);
    crankOsc.start(now);
    crankOsc.stop(now + 0.56);

    if (this.noiseBuffer) {
      const catchSrc = ctx.createBufferSource();
      catchSrc.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(420, now + 0.28);
      bp.Q.setValueAtTime(1.5, now + 0.28);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now + 0.28);
      g.gain.linearRampToValueAtTime(0.14, now + 0.33);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
      catchSrc.connect(bp).connect(g).connect(output);
      catchSrc.start(now + 0.28, Math.random() * 0.6);
      catchSrc.stop(now + 0.52);
    }

    return true;
  }

  /**
   * Subtle mechanical shudder & spin-down cough when engine stalls.
   */
  public triggerStallDieDown(nowMs = performance.now()): boolean {
    if (nowMs - this.lastStallAtMs < 500) return false;
    this.lastStallAtMs = nowMs;

    const ctx = this.ctx;
    const output = this.output;
    if (!ctx || !output || ctx.state !== 'running') return true;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    const baseHz = this.profile ? Math.max(24, (this.profile.idleRpm / 60) * this.profile.firingEventsPerRev) : 30;
    osc.frequency.setValueAtTime(baseHz, now);
    osc.frequency.exponentialRampToValueAtTime(12, now + 0.32);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.28, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.34);

    osc.connect(g).connect(output);
    osc.start(now);
    osc.stop(now + 0.36);
    return true;
  }

  public silence(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    this.exhaustBus?.gain.setTargetAtTime(0, now, 0.035);
    this.intakeGain?.gain.setTargetAtTime(0, now, 0.03);
    this.inductionGain?.gain.setTargetAtTime(0, now, 0.03);
    this.limiterDepthGain?.gain.setTargetAtTime(0, now, 0.02);
  }

  public dispose(): void {
    const stopSafe = (node: OscillatorNode | AudioBufferSourceNode | null) => {
      try {
        node?.stop();
      } catch {
        // Ignore already stopped
      }
      node?.disconnect();
    };
    stopSafe(this.halfOsc);
    stopSafe(this.subOsc);
    stopSafe(this.primaryOsc);
    stopSafe(this.harmonic2Osc);
    stopSafe(this.lopeOsc);
    stopSafe(this.limiterOsc);
    stopSafe(this.intakeSrc);
    stopSafe(this.inductionOsc);

    this.halfGain?.disconnect();
    this.subGain?.disconnect();
    this.primaryGain?.disconnect();
    this.harmonic2Gain?.disconnect();
    this.mixerGain?.disconnect();
    this.shaper?.disconnect();
    this.formantLow?.disconnect();
    this.formantMid?.disconnect();
    this.exhaustLp?.disconnect();
    this.exhaustBus?.disconnect();
    this.intakeFilter?.disconnect();
    this.intakeGain?.disconnect();
    this.inductionGain?.disconnect();
    this.lopeDepthGain?.disconnect();
    this.lopeTargetGain?.disconnect();
    this.limiterDepthGain?.disconnect();
    this.limiterGateGain?.disconnect();

    this.ctx = null;
    this.output = null;
    this.noiseBuffer = null;
    this.halfOsc = null;
    this.subOsc = null;
    this.primaryOsc = null;
    this.harmonic2Osc = null;
    this.halfGain = null;
    this.subGain = null;
    this.primaryGain = null;
    this.harmonic2Gain = null;
    this.mixerGain = null;
    this.shaper = null;
    this.formantLow = null;
    this.formantMid = null;
    this.exhaustLp = null;
    this.exhaustBus = null;
    this.intakeSrc = null;
    this.intakeFilter = null;
    this.intakeGain = null;
    this.inductionOsc = null;
    this.inductionGain = null;
    this.lopeOsc = null;
    this.lopeDepthGain = null;
    this.lopeTargetGain = null;
    this.limiterOsc = null;
    this.limiterDepthGain = null;
    this.limiterGateGain = null;
  }
}
