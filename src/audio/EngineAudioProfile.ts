import type { EngineRuntimeProfile } from '../engineering/engine/compiler/EngineRuntimeProfile';
import type { EngineFamily } from '../engineering/engine/core/types';
import type { EngineOperatingStatus } from '../simulation/core/SimulationTypes';
import type { SimulationSnapshot } from '../simulation/snapshots/SimulationSnapshot';

export type EngineInductionAudioKind = 'none' | 'turbo' | 'supercharger';

/**
 * Character profile describing how a specific engine architecture sounds under
 * procedural Web Audio synthesis. Derived strictly from Phase 1 EngineRuntimeProfile.
 *
 * NOTE: This drives real-time procedural synthesis (not recorded engine samples).
 */
export interface EngineAudioProfile {
  readonly id: string;
  readonly name: string;
  readonly architecture: EngineFamily;
  readonly isRotary: boolean;
  readonly cylinderOrRotorCount: number;
  /** Firing events per crankshaft revolution (e.g., 4-stroke I4 = 2.0, V8 = 4.0, 2-rotor = 2.0). */
  readonly firingEventsPerRev: number;
  readonly idleRpm: number;
  readonly redlineRpm: number;
  readonly overRevLimitRpm: number;
  readonly peakTorqueNm: number;
  readonly displacementL: number;
  readonly induction: EngineInductionAudioKind;
  /** Relative harmonic weights [halfOrder, fundamental, 2nd, 3rd, 4th]. */
  readonly harmonicWeights: readonly [number, number, number, number, number];
  /** Exhaust resonance center frequencies in Hz (low body, mid rasp). */
  readonly exhaustFormantHz: readonly [number, number];
  /** Base lowpass filter cutoff range in Hz [idle, redlineWot]. */
  readonly exhaustCutoffRangeHz: readonly [number, number];
  /** Subtle uneven firing wobble at idle (0..1). */
  readonly idleRoughness: number;
  /** Detune spread in cents between paired voices for organic thickness. */
  readonly voiceDetuneCents: number;
  /** Rev limiter fuel-cut modulation rate in Hz. */
  readonly revLimiterHz: number;
  /** Overall profile trim (safe headroom multiplier, 0.4..1.1). */
  readonly baseGain: number;
  /** Explicit audio synthesis provenance note. */
  readonly sourceKind: 'procedural-synthesis';
}

export interface EngineSynthesisParams {
  readonly active: boolean;
  readonly mode: 'off' | 'idle' | 'running' | 'stalled' | 'rev_limited';
  readonly rpm: number;
  readonly rpmNorm: number;
  readonly throttle: number;
  readonly load: number;
  readonly overrunFactor: number;
  readonly firingHz: number;
  readonly subHz: number;
  readonly harmonic2Hz: number;
  readonly halfOrderHz: number;
  readonly exhaustCutoffHz: number;
  readonly exhaustQ: number;
  readonly intakeGain: number;
  readonly intakeCutoffHz: number;
  readonly inductionGain: number;
  readonly inductionHz: number;
  readonly mainGain: number;
  readonly idleLopeDepth: number;
  readonly limiterActive: boolean;
  readonly stallTriggered: boolean;
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  if (v < min) return min;
  if (v > max) return max;
  return v;
}

function inferCylinderCount(family: EngineFamily): number {
  switch (family) {
    case 'I3':
      return 3;
    case 'I4':
    case 'FLAT_4':
      return 4;
    case 'I5':
      return 5;
    case 'I6':
    case 'V6':
    case 'FLAT_6':
      return 6;
    case 'V8':
      return 8;
    case 'V10':
      return 10;
    case 'V12':
      return 12;
    case 'ROTARY':
      return 2;
    default:
      return 4;
  }
}

function resolveInductionAudioKind(
  inductionType: EngineRuntimeProfile['inductionType'],
): EngineInductionAudioKind {
  if (inductionType === 'supercharged' || inductionType === 'twincharged') return 'supercharger';
  if (inductionType === 'single-turbo' || inductionType === 'twin-turbo') return 'turbo';
  return 'none';
}

/**
 * Derives a deterministic EngineAudioProfile from a real Phase 1 EngineRuntimeProfile
 * so different engine architectures produce distinct procedural tonalities.
 */
export function buildEngineAudioProfile(profile: EngineRuntimeProfile): EngineAudioProfile {
  const family = profile.architecture;
  const cylinders = inferCylinderCount(family);
  const displacementL = clamp(profile.displacementM3 * 1000, 0.5, 10);
  const idleRpm = clamp(profile.idleRpm, 500, 2200);
  const redlineRpm = Math.max(idleRpm + 2000, clamp(profile.redlineRpm, 3500, 18000));
  const overRevLimitRpm = Math.max(redlineRpm + 100, clamp(profile.overRevLimitRpm, redlineRpm, 20000));
  const induction = resolveInductionAudioKind(profile.inductionType);

  let firingEventsPerRev = profile.isRotary ? cylinders : cylinders / 2;
  let harmonicWeights: [number, number, number, number, number] = [0.22, 0.85, 0.42, 0.2, 0.12];
  let exhaustFormantHz: [number, number] = [145, 560];
  let exhaustCutoffRangeHz: [number, number] = [440, 2650];
  let idleRoughness = 0.28;
  let voiceDetuneCents = 7;
  let revLimiterHz = 18;
  let baseGain = 0.85;

  if (family === 'I3') {
    harmonicWeights = [0.42, 0.8, 0.35, 0.36, 0.12];
    exhaustFormantHz = [130, 620];
    exhaustCutoffRangeHz = [420, 2400];
    idleRoughness = 0.48;
  } else if (family === 'I4') {
    harmonicWeights = [0.24, 0.88, 0.44, 0.22, 0.14];
    exhaustFormantHz = [160, 640];
    exhaustCutoffRangeHz = [480, 2750];
    idleRoughness = 0.26;
    revLimiterHz = 19;
  } else if (family === 'I5') {
    harmonicWeights = [0.45, 0.78, 0.32, 0.44, 0.18];
    exhaustFormantHz = [150, 720];
    exhaustCutoffRangeHz = [500, 2900];
    idleRoughness = 0.32;
  } else if (family === 'I6' || family === 'V6') {
    harmonicWeights = [0.16, 0.9, 0.48, 0.28, 0.14];
    exhaustFormantHz = [140, 680];
    exhaustCutoffRangeHz = [520, 3000];
    idleRoughness = family === 'I6' ? 0.16 : 0.24;
    voiceDetuneCents = 5.5;
  } else if (family === 'FLAT_4' || family === 'FLAT_6') {
    harmonicWeights = [0.5, 0.82, 0.38, 0.2, 0.12];
    exhaustFormantHz = [115, 520];
    exhaustCutoffRangeHz = [390, 2350];
    idleRoughness = family === 'FLAT_4' ? 0.46 : 0.28;
    voiceDetuneCents = 9.5;
  } else if (family === 'V8') {
    harmonicWeights = [0.58, 0.86, 0.46, 0.22, 0.1];
    exhaustFormantHz = [105, 440];
    exhaustCutoffRangeHz = [360, 2200];
    idleRoughness = 0.56;
    voiceDetuneCents = 11;
    revLimiterHz = 15;
    baseGain = 0.92;
  } else if (family === 'V10' || family === 'V12') {
    harmonicWeights = [0.18, 0.85, 0.52, 0.38, 0.24];
    exhaustFormantHz = [175, 860];
    exhaustCutoffRangeHz = [620, 3600];
    idleRoughness = 0.12;
    voiceDetuneCents = 4.5;
    revLimiterHz = 22;
    baseGain = 0.8;
  } else if (profile.isRotary) {
    firingEventsPerRev = Math.max(2, cylinders);
    harmonicWeights = [0.1, 0.92, 0.58, 0.38, 0.22];
    exhaustFormantHz = [220, 1050];
    exhaustCutoffRangeHz = [650, 4100];
    idleRoughness = 0.38;
    voiceDetuneCents = 6;
    revLimiterHz = 24;
    baseGain = 0.78;
  }

  return {
    id: profile.id,
    name: profile.name,
    architecture: family,
    isRotary: profile.isRotary,
    cylinderOrRotorCount: cylinders,
    firingEventsPerRev,
    idleRpm,
    redlineRpm,
    overRevLimitRpm,
    peakTorqueNm: Math.max(80, Number.isFinite(profile.peakTorqueNm) ? profile.peakTorqueNm : 220),
    displacementL,
    induction,
    harmonicWeights,
    exhaustFormantHz,
    exhaustCutoffRangeHz,
    idleRoughness,
    voiceDetuneCents,
    revLimiterHz,
    baseGain,
    sourceKind: 'procedural-synthesis',
  };
}

/**
 * Pure mapping from real SimulationSnapshot telemetry to procedural synthesis parameters.
 * Exported for deterministic Node unit testing without Web Audio.
 */
export function computeEngineSynthesisParams(
  snapshot: SimulationSnapshot | null,
  profile: EngineAudioProfile,
  prevEngineStatus: EngineOperatingStatus | null = null,
  shiftDipMultiplier = 1,
): EngineSynthesisParams {
  if (!snapshot) {
    return {
      active: false,
      mode: 'off',
      rpm: 0,
      rpmNorm: 0,
      throttle: 0,
      load: 0,
      overrunFactor: 0,
      firingHz: 20,
      subHz: 10,
      harmonic2Hz: 40,
      halfOrderHz: 10,
      exhaustCutoffHz: profile.exhaustCutoffRangeHz[0],
      exhaustQ: 1.4,
      intakeGain: 0,
      intakeCutoffHz: 500,
      inductionGain: 0,
      inductionHz: 1200,
      mainGain: 0,
      idleLopeDepth: 0,
      limiterActive: false,
      stallTriggered: false,
    };
  }

  const rawStatus = snapshot.engineStatus;
  const rawRpm = Number.isFinite(snapshot.engineRpm) ? Math.max(0, snapshot.engineRpm) : 0;
  const throttle = Number.isFinite(snapshot.throttle) ? clamp(snapshot.throttle, 0, 1) : 0;
  const rawTorque = Number.isFinite(snapshot.engineTorqueNm) ? snapshot.engineTorqueNm : 0;
  const rawBoostPa = Number.isFinite(snapshot.boostGaugePa) ? Math.max(0, snapshot.boostGaugePa) : 0;
  const clutchEng = Number.isFinite(snapshot.clutchEngagement)
    ? clamp(snapshot.clutchEngagement, 0, 1)
    : 1;
  const inGearFactor = snapshot.selectedGear !== 0 ? 0.65 + 0.35 * clutchEng : 0.45;

  const stallTriggered =
    rawStatus === 'STALLED' &&
    prevEngineStatus !== null &&
    prevEngineStatus !== 'STALLED' &&
    prevEngineStatus !== 'OFF';

  if (rawStatus === 'OFF' || rawStatus === 'STALLED' || rawRpm <= 120) {
    return {
      active: false,
      mode: rawStatus === 'STALLED' ? 'stalled' : 'off',
      rpm: 0,
      rpmNorm: 0,
      throttle,
      load: 0,
      overrunFactor: 0,
      firingHz: 18,
      subHz: 9,
      harmonic2Hz: 36,
      halfOrderHz: 9,
      exhaustCutoffHz: profile.exhaustCutoffRangeHz[0],
      exhaustQ: 1.2,
      intakeGain: 0,
      intakeCutoffHz: 400,
      inductionGain: 0,
      inductionHz: 1000,
      mainGain: 0,
      idleLopeDepth: 0,
      limiterActive: false,
      stallTriggered,
    };
  }

  const rpm = clamp(rawRpm, 120, profile.overRevLimitRpm * 1.25);
  const rpmNorm = clamp(
    (rpm - profile.idleRpm) / Math.max(1000, profile.redlineRpm - profile.idleRpm),
    0,
    1.15,
  );
  const rpmNormClamped = clamp(rpmNorm, 0, 1);

  // Fundamental combustion firing frequency: (RPM / 60) * firingEventsPerRev
  const rawFiringHz = (rpm / 60) * profile.firingEventsPerRev;
  const firingHz = clamp(rawFiringHz, 18, 920);
  const subHz = clamp(firingHz * 0.5, 14, 460);
  const halfOrderHz = clamp(rawFiringHz * 0.5, 12, 460);
  const harmonic2Hz = clamp(firingHz * 2, 36, 1800);

  // True torque-derived engine load blended with throttle opening
  const torqueRatio = clamp(Math.abs(rawTorque) / profile.peakTorqueNm, 0, 1.2);
  const positiveTorqueLoad = rawTorque > 0 ? clamp(rawTorque / profile.peakTorqueNm, 0, 1) : 0;
  const load = clamp(
    (throttle * 0.55 + positiveTorqueLoad * 0.45) * inGearFactor + throttle * 0.15,
    0,
    1,
  );

  // Engine-braking / closed-throttle overrun when coasting down above idle
  const overrunFactor =
    throttle < 0.08 && rpm > profile.idleRpm * 1.45
      ? clamp(((rpm - profile.idleRpm * 1.45) / (profile.redlineRpm * 0.55)) * (rawTorque <= 0 ? 1 : 0.45), 0, 1)
      : 0;

  const limiterActive = rawStatus === 'REV_LIMITED' || rawStatus === 'OVER_REV';
  const dip = clamp(shiftDipMultiplier, 0.25, 1);

  const [cutMin, cutMax] = profile.exhaustCutoffRangeHz;
  const cutoffT = clamp(rpmNormClamped * 0.55 + load * 0.45, 0, 1);
  const overrunCutoffScale = 1 - overrunFactor * 0.24;
  const exhaustCutoffHz = clamp(
    (cutMin + (cutMax - cutMin) * Math.pow(cutoffT, 0.92)) * overrunCutoffScale,
    220,
    4800,
  );
  const exhaustQ = clamp(1.3 + load * 1.2 + overrunFactor * 1.1 + torqueRatio * 0.25, 1.0, 3.8);

  // Intake roar rises strongly with throttle opening and airflow (RPM)
  const intakeGain = clamp((0.02 + throttle * 0.18 + overrunFactor * 0.05) * (0.35 + rpmNormClamped * 0.65) * dip, 0, 0.3);
  const intakeCutoffHz = clamp(420 + rpmNormClamped * 1650 + throttle * 900, 360, 3400);

  // Induction (turbo spool / supercharger whine) strictly from real profile + boostGaugePa
  let inductionGain = 0;
  let inductionHz = 1200;
  if (profile.induction === 'turbo') {
    const boostNorm = clamp(rawBoostPa / 120_000, 0, 1.1);
    inductionGain = clamp(boostNorm * 0.16 + rpmNormClamped * throttle * 0.04, 0, 0.2);
    inductionHz = clamp(1350 + boostNorm * 2400 + rpmNormClamped * 900, 900, 5200);
  } else if (profile.induction === 'supercharger') {
    inductionGain = clamp((0.02 + rpmNormClamped * 0.12) * (0.4 + throttle * 0.6), 0, 0.18);
    inductionHz = clamp(650 + rpmNormClamped * 2800, 500, 4200);
  }

  // Smooth overall engine bus amplitude: alive at idle, richer and louder under load/high RPM
  const idleBase = 0.22;
  const rpmClimb = rpmNormClamped * 0.36;
  const loadLift = load * 0.28 + overrunFactor * 0.08;
  const mainGain = clamp((idleBase + rpmClimb + loadLift) * profile.baseGain * dip, 0, 0.92);

  // Subtle idle lope disappears smoothly as RPM rises above ~2.2× idle
  const idleBlend = clamp(1 - (rpm - profile.idleRpm) / Math.max(700, profile.idleRpm * 1.35), 0, 1);
  const idleLopeDepth = profile.idleRoughness * idleBlend;

  const mode = limiterActive
    ? 'rev_limited'
    : rawStatus === 'IDLE'
      ? 'idle'
      : 'running';

  return {
    active: true,
    mode,
    rpm,
    rpmNorm: rpmNormClamped,
    throttle,
    load,
    overrunFactor,
    firingHz,
    subHz,
    harmonic2Hz,
    halfOrderHz,
    exhaustCutoffHz,
    exhaustQ,
    intakeGain,
    intakeCutoffHz,
    inductionGain,
    inductionHz,
    mainGain,
    idleLopeDepth,
    limiterActive,
    stallTriggered,
  };
}
