/**
 * Core strict-SI types and numerical safety guards for the KINETRAXIS Phase 2
 * deterministic simulation runtime.
 *
 * Strictly independent of React and Babylon.js.
 */

export const SIMULATION_SCHEMA_VERSION = '2.0.0-phase2' as const;

export type SimulationStatus =
  | 'IDLE'
  | 'INITIALIZED'
  | 'RUNNING'
  | 'PAUSED'
  | 'STOPPED'
  | 'ERROR';

export type EngineOperatingStatus =
  | 'OFF'
  | 'STARTING'
  | 'IDLE'
  | 'RUNNING'
  | 'STALLED'
  | 'REV_LIMITED'
  | 'OVER_REV';

/**
 * Gear index convention:
 *  -1 = Reverse
 *   0 = Neutral
 *  1..N = Forward gears
 */
export type GearIndex = number;

export type SimulationWarningSeverity = 'info' | 'warning' | 'critical';

export interface SimulationWarning {
  code: string;
  severity: SimulationWarningSeverity;
  message: string;
  tick: number;
}

export interface WheelRuntimeState {
  index: number;
  isDriven: boolean;
  angularVelocityRadS: number;
  driveTorqueNm: number;
  brakeTorqueNm: number;
  loadTorqueNm: number;
  netTorqueNm: number;
  angularAccelerationRadS2: number;
  tractiveForceN: number;
  tangentialSpeedMS: number;
}

export interface ClutchRuntimeState {
  /** Normalized pedal command: 0 = fully engaged (pedal up), 1 = fully disengaged (pedal down). */
  pedalInput: number;
  /** Effective coupling factor: 0 = fully open, 1 = fully locked. */
  engagement: number;
  slipping: boolean;
  slipRadS: number;
  transmittedTorqueNm: number;
  maxCapacityTorqueNm: number;
  /** Explicit provenance: simplified kinematic/torque coupling model (no thermal disc dynamics). */
  modelNote: string;
}

export type ShiftRejectionReason =
  | 'CLUTCH_NOT_DISENGAGED'
  | 'REVERSE_SPEED_TOO_HIGH'
  | 'DIRECTION_CHANGE_SPEED_TOO_HIGH'
  | 'INVALID_GEAR';

export interface ShiftRejectionInfo {
  readonly requestedGear: GearIndex;
  readonly currentGear: GearIndex;
  readonly reason: ShiftRejectionReason;
  readonly message: string;
  readonly tick: number;
  readonly expiresAtTick: number;
}

export type StarterFailureReason =
  | 'IN_GEAR_CLUTCH_REQUIRED'
  | 'VEHICLE_MOVING'
  | 'CRITICAL_FAULT'
  | 'ALREADY_RUNNING'
  | 'CLUTCH_RELEASED_DURING_START'
  | 'TIMEOUT';

export type StarterFeedbackStatus =
  | 'STARTING'
  | 'SUCCEEDED'
  | 'REJECTED'
  | 'FAILED'
  | 'ALREADY_RUNNING';

export interface StarterFeedbackInfo {
  readonly status: StarterFeedbackStatus;
  readonly reason: StarterFailureReason | null;
  readonly message: string;
  readonly tick: number;
  readonly expiresAtTick: number;
}

export interface GearboxRuntimeState {
  selectedGear: GearIndex;
  activeRatio: number; // Signed: negative for reverse, 0 for neutral, positive for forward
  efficiency: number;
  inputRpm: number;
  outputRpm: number;
  inputTorqueNm: number;
  outputTorqueNm: number;
  torqueLimitExceeded: boolean;
  lastShiftRejection?: ShiftRejectionInfo | null;
}

export interface DifferentialRuntimeState {
  finalDriveRatio: number;
  efficiency: number;
  lockRatio: number;
  inputRpm: number;
  outputRpm: number;
  inputTorqueNm: number;
  outputTorqueNm: number;
  drivenWheelCount: 2 | 4;
  perWheelTorqueNm: number;
  torqueLimitExceeded: boolean;
}

export interface EngineRuntimeState {
  rpm: number;
  angularVelocityRadS: number;
  throttle: number; // 0..1
  brakeTorqueNm: number;
  grossTorqueNm: number;
  netTorqueNm: number;
  enginePowerWatts: number;
  fuelFlowKgS: number;
  boostGaugePa: number;
  volumetricEfficiency: number;
  status: EngineOperatingStatus;
  atRedline: boolean;
  overRev: boolean;
  stallDetected: boolean;
  revLimiterCutActive: boolean;
  starterActive: boolean;
  starterElapsedS: number;
  starterLastFeedback?: StarterFeedbackInfo | null;
}

export interface ControlInputsState {
  throttle: number; // 0..1
  brake: number; // 0..1
  clutch: number; // 0..1 (0 = engaged, 1 = disengaged)
  handbrake: number; // 0..1
  steer: number; // -1 (full right) .. +1 (full left)
  requestedGear: GearIndex;
}

export interface SimulationErrorPayload {
  code: string;
  message: string;
  recoverable: boolean;
  tick?: number;
  detail?: string;
}

/** Clamps a number to [min, max], replacing NaN/Infinity with fallback. */
export function clampFinite(
  value: number,
  min: number,
  max: number,
  fallback = min,
): number {
  if (!Number.isFinite(value)) return fallback;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function sanitizeFinite(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback;
}

export function assertFinitePositive(value: number, label: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${label} must be finite and positive (got ${value}).`);
  }
}

export function assertFiniteNonNegative(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${label} must be finite and non-negative (got ${value}).`);
  }
}
