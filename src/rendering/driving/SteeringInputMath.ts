export type SteeringCurveMode = 'linear' | 'progressive' | 'sensitive';

export const NATIVE_MAX_STEER_ANGLE_DEG = 32;
export const MIN_STEER_ANGLE_DEG = 20;
export const MAX_STEER_ANGLE_DEG = 36;
export const MIN_WHEEL_ROTATION_DEG = 90;
export const MAX_WHEEL_ROTATION_DEG = 270;
export const MIN_WHEEL_SIZE = 0.8;
export const MAX_WHEEL_SIZE = 1.35;
export const MAX_CONTROL_OFFSET_PX = 48;

export interface TiltProcessorState {
  filteredDeg: number;
  initialized: boolean;
}

export interface TiltProcessorOptions {
  /** Neutral resting tilt angle (deg) captured during calibration. */
  neutralDeg: number;
  /** Deadzone around neutral (deg) to prevent micro-jitter. */
  deadzoneDeg: number;
  /** Degrees of tilt away from neutral required for full steering lock. */
  fullLockDeg?: number;
  /** User sensitivity multiplier (0.4 - 1.8). */
  sensitivity: number;
  /** Low-pass smoothing factor per sample in (0, 1]. Higher = snappier. */
  alpha?: number;
  /** Invert direction for landscape-right device holding. */
  invert?: boolean;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= min) return min;
  if (value >= max) return max;
  return value;
}

export function clampSigned(value: number): number {
  const c = clamp(value, -1, 1);
  return c === 0 ? 0 : c;
}

/**
 * Applies a continuous, odd-symmetric, monotonic steering response curve on [-1, 1].
 * - linear:      exact passthrough before sensitivity scaling.
 * - progressive: smooth linear + cubic blend giving fine center precision while preserving full lock at ±1.
 * - sensitive:   slightly sharper initial turn-in response near center while preserving full lock at ±1.
 */
export function applySteeringCurve(
  rawSteer: number,
  curve: SteeringCurveMode = 'linear',
  sensitivity = 1.0,
): number {
  const x = clampSigned(rawSteer);
  if (x === 0) return 0;

  const absX = Math.abs(x);
  const sign = x < 0 ? -1 : 1;
  let shaped: number;

  switch (curve) {
    case 'progressive':
      shaped = 0.42 * absX + 0.58 * absX * absX * absX;
      break;
    case 'sensitive':
      shaped = Math.pow(absX, 0.75);
      break;
    case 'linear':
    default:
      shaped = absX;
      break;
  }

  const safeSens = Number.isFinite(sensitivity) ? clamp(sensitivity, 0.25, 2.0) : 1.0;
  return clampSigned(sign * shaped * safeSens);
}

/**
 * Mild, non-starving speed-sensitive input shaping scale in [0.75, 1.0].
 * Complements the vehicle's physical SteeringSystem speed taper without double-attenuating
 * low-speed maneuvering or causing high-speed plowing.
 */
export function computeSpeedSensitiveInputScale(
  forwardSpeedMS: number,
  speedSensitiveEnabled: boolean,
): number {
  if (!speedSensitiveEnabled) return 1.0;
  const speed = Number.isFinite(forwardSpeedMS) ? Math.abs(forwardSpeedMS) : 0;
  // Preserve full parking & low-speed agility up to ~29 km/h (8 m/s)
  if (speed <= 8) return 1.0;
  // Smoothly ease toward 0.75 minimum ceiling across highway speeds
  const excess = speed - 8;
  const scale = 1 - 0.25 * (excess / (excess + 28));
  return clamp(scale, 0.75, 1.0);
}

/**
 * Gentle steering-assist center stability factor (steering authority shaping ONLY).
 * Does not modify chassis physics, yaw torque, or wheel velocities.
 * Preserves full turn-in near full lock and full agility at low speed.
 */
export function computeSteeringAssistScale(
  rawSteerAbs: number,
  forwardSpeedMS: number,
  assistEnabled: boolean,
): number {
  if (!assistEnabled) return 1.0;
  const speed = Number.isFinite(forwardSpeedMS) ? Math.abs(forwardSpeedMS) : 0;
  if (speed <= 10) return 1.0;
  const speedBlend = clamp((speed - 10) / 30, 0, 1);
  const absX = clamp(rawSteerAbs, 0, 1);
  // Subtle damping strongest around small corrections (0.1..0.5), relaxing smoothly toward full lock
  const centerWeight = 1 - absX * 0.75;
  return clamp(1 - 0.14 * speedBlend * centerWeight, 0.86, 1.0);
}

/**
 * Maps user max steering angle preference to a normalized command ceiling in (0, 1].
 * Clamped so it never exceeds the physical vehicle's native lock.
 */
export function computeMaxSteeringCommandScale(
  maxSteeringAngleDeg: number,
  nativeMaxDeg = NATIVE_MAX_STEER_ANGLE_DEG,
): number {
  const safeNative = Number.isFinite(nativeMaxDeg) && nativeMaxDeg > 0 ? nativeMaxDeg : NATIVE_MAX_STEER_ANGLE_DEG;
  const safePref = Number.isFinite(maxSteeringAngleDeg)
    ? clamp(maxSteeringAngleDeg, MIN_STEER_ANGLE_DEG, MAX_STEER_ANGLE_DEG)
    : safeNative;
  return clamp(safePref / safeNative, 0.5, 1.0);
}

/**
 * Computes final ISO 8855 steering command [-1 = RIGHT, +1 = LEFT] combining response curve,
 * sensitivity, optional speed-sensitive authority, optional steering assist, and angle limit.
 */
export function shapeSteeringInput(params: {
  rawSteer: number;
  curve: SteeringCurveMode;
  sensitivity: number;
  maxSteeringAngleDeg?: number;
  speedSensitiveSteering?: boolean;
  steeringAssist?: boolean;
  vehicleSpeedMS?: number;
}): number {
  const {
    rawSteer,
    curve,
    sensitivity,
    maxSteeringAngleDeg = NATIVE_MAX_STEER_ANGLE_DEG,
    speedSensitiveSteering = false,
    steeringAssist = false,
    vehicleSpeedMS = 0,
  } = params;

  const curved = applySteeringCurve(rawSteer, curve, sensitivity);
  if (curved === 0) return 0;

  const speedScale = computeSpeedSensitiveInputScale(vehicleSpeedMS, speedSensitiveSteering);
  const assistScale = computeSteeringAssistScale(Math.abs(rawSteer), vehicleSpeedMS, steeringAssist);
  const angleScale = computeMaxSteeringCommandScale(maxSteeringAngleDeg);

  return clampSigned(curved * speedScale * assistScale * angleScale);
}

/**
 * Critically-damped exponential return-to-centre step.
 * Guarantees monotonic convergence toward exact 0 with ZERO overshoot and ZERO oscillation.
 */
export function stepReturnToCenter(
  current: number,
  returnSpeed: number,
  dtS: number,
  snapEpsilon = 0.002,
): number {
  if (!Number.isFinite(current) || current === 0) return 0;
  const safeDt = Number.isFinite(dtS) ? clamp(dtS, 0, 0.05) : 0;
  if (safeDt <= 0) return clampSigned(current);

  const safeRate = Number.isFinite(returnSpeed) ? clamp(returnSpeed, 1.5, 18.0) : 7.5;
  // Blend exponential decay with a small linear tail floor so it settles cleanly to exact zero
  const nextExp = current * Math.exp(-safeRate * safeDt);
  const minStep = Math.max(0.05, safeRate * 0.14) * safeDt;
  const candidate =
    Math.abs(current) - Math.abs(nextExp) < minStep
      ? current - Math.sign(current) * Math.min(Math.abs(current), minStep)
      : nextExp;

  if (Math.abs(candidate) <= snapEpsilon || Math.sign(candidate) !== Math.sign(current)) {
    return 0;
  }
  return clampSigned(candidate);
}

/**
 * Smooth analogue ramp for Left/Right button steering.
 * Holding ramps progressively toward ±1 (never instant full lock!); releasing smoothly returns to 0.
 * ISO 8855 sign convention: targetDir = +1 (LEFT), -1 (RIGHT), 0 (released/both held).
 */
export function stepButtonSteering(
  current: number,
  targetDir: number,
  rampRate: number,
  returnSpeed: number,
  dtS: number,
): number {
  const safeCur = Number.isFinite(current) ? clampSigned(current) : 0;
  const safeDir = Number.isFinite(targetDir) ? clamp(Math.round(targetDir), -1, 1) : 0;
  const safeDt = Number.isFinite(dtS) ? clamp(dtS, 0, 0.05) : 0;
  if (safeDt <= 0) return safeCur;

  if (safeDir === 0) {
    return stepReturnToCenter(safeCur, returnSpeed, safeDt);
  }

  const safeRamp = Number.isFinite(rampRate) ? clamp(rampRate, 1.2, 8.0) : 3.2;
  // If reversing direction, clear back across center swiftly before ramping the new side
  const reversing = safeCur !== 0 && Math.sign(safeCur) !== Math.sign(safeDir);
  const rate = reversing ? Math.max(safeRamp * 1.45, Math.min(returnSpeed, 10)) : safeRamp;
  const delta = safeDir - safeCur;
  const step = Math.min(Math.abs(delta), rate * safeDt);
  const next = safeCur + Math.sign(delta) * step;
  return clampSigned(Math.abs(safeDir - next) <= 0.002 ? safeDir : next);
}

/**
 * Low-pass filtered gyroscope/tilt steering processor.
 * Converts device tilt angle (deg) to ISO 8855 steering [-1 = RIGHT, +1 = LEFT]
 * with neutral calibration, deadzone, noise smoothing, and clamping.
 */
export function processTiltAngle(
  rawDeg: number,
  prevState: TiltProcessorState,
  options: TiltProcessorOptions,
): { steer: number; state: TiltProcessorState } {
  if (!Number.isFinite(rawDeg)) {
    return { steer: 0, state: prevState };
  }

  const alpha = options.alpha !== undefined ? clamp(options.alpha, 0.05, 1.0) : 0.28;
  const filteredDeg = prevState.initialized
    ? prevState.filteredDeg + alpha * (rawDeg - prevState.filteredDeg)
    : rawDeg;

  const neutralDeg = Number.isFinite(options.neutralDeg) ? options.neutralDeg : 0;
  const deadzoneDeg = Number.isFinite(options.deadzoneDeg) ? clamp(options.deadzoneDeg, 0, 12) : 3;
  const fullLockDeg = Number.isFinite(options.fullLockDeg) ? clamp(options.fullLockDeg ?? 28, 12, 55) : 28;
  const sensitivity = Number.isFinite(options.sensitivity) ? clamp(options.sensitivity, 0.4, 1.8) : 1.0;
  const signDir = options.invert ? 1 : -1; // Default: tilt RIGHT (+deg) -> RIGHT steer (-1 ISO)

  const deltaDeg = filteredDeg - neutralDeg;
  const absDelta = Math.abs(deltaDeg);

  let steer = 0;
  if (absDelta > deadzoneDeg) {
    const activeRange = Math.max(6, fullLockDeg - deadzoneDeg);
    const normalized = clamp((absDelta - deadzoneDeg) / activeRange, 0, 1);
    steer = clampSigned(signDir * Math.sign(deltaDeg) * normalized * sensitivity);
  }

  return {
    steer,
    state: {
      filteredDeg,
      initialized: true,
    },
  };
}

/**
 * Clamps persisted control pixel offsets so controls remain safely inside the viewport.
 */
export function clampControlOffset(
  x: number,
  y: number,
  maxAbsPx = MAX_CONTROL_OFFSET_PX,
): { x: number; y: number } {
  const safeMax = Number.isFinite(maxAbsPx) && maxAbsPx >= 0 ? maxAbsPx : MAX_CONTROL_OFFSET_PX;
  return {
    x: Number.isFinite(x) ? clamp(Math.round(x), -safeMax, safeMax) : 0,
    y: Number.isFinite(y) ? clamp(Math.round(y), -safeMax, safeMax) : 0,
  };
}
