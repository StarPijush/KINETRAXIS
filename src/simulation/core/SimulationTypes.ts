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
  | 'CRANKING'
  | 'STARTING'
  | 'IDLE'
  | 'RUNNING'
  | 'STALLING'
  | 'STALLED'
  | 'SHUTTING_DOWN'
  | 'FAILED'
  | 'REV_LIMITED'
  | 'OVER_REV';

/**
 * Canonical Phase 6.0 8-state engine operation state machine exposed in telemetry.
 * `engineStatus` keeps legacy `'STARTING'` / `'IDLE'` / `'REV_LIMITED'` / `'OVER_REV'`
 * compatibility for existing tests and HUD components.
 */
export type EngineOperationState =
  | 'OFF'
  | 'CRANKING'
  | 'STARTING'
  | 'RUNNING'
  | 'STALLING'
  | 'STALLED'
  | 'SHUTTING_DOWN'
  | 'FAILED';

export type DifferentialType = 'open' | 'lsd' | 'locked';
export type ShiftMode = 'manual_interlock' | 'mechanical_realistic';
export type ReverseLockoutType = 'electronic_lockout' | 'blocker_ring' | 'none';
export type GearboxShiftPhase =
  | 'ENGAGED'
  | 'NEUTRAL_TRANSIT'
  | 'SYNCHRONIZING'
  | 'GRINDING'
  | 'MISSED';
export type GearboxShiftOutcome =
  | 'ENGAGED'
  | 'REJECTED'
  | 'GRINDING'
  | 'MISSED'
  | 'DAMAGED';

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
  /** Instantaneous slip energy dissipation rate |τ_c * ω_slip| (W). */
  slipPowerW?: number;
  /** Pedal travel midpoint of the clutch friction bite zone [0..1]. */
  bitePointPedal?: number;
  /** Friction-disc surface temperature (°C). */
  clutchTempC?: number;
  /** Normalized clutch disc wear [0..1] (0 = new, 1 = worn out). */
  clutchWear?: number;
  /** Torque capacity multiplier from thermal fade [0.15..1]. */
  thermalCapacityFactor?: number;
  /** Torque capacity multiplier from disc wear [0.08..1]. */
  wearCapacityFactor?: number;
  /** Torque capacity multiplier from structural/mechanical damage [0..1]. */
  damageCapacityFactor?: number;
  /** True when clutch temperature exceeds fade onset threshold. */
  overheated?: boolean;
  /** True when clutch disc has worn out / failed. */
  failed?: boolean;
  /** Explicit provenance: continuous bite-point viscous/Coulomb coupling with lumped thermal fade & wear. */
  modelNote: string;
}

export type ShiftRejectionReason =
  | 'CLUTCH_NOT_DISENGAGED'
  | 'REVERSE_SPEED_TOO_HIGH'
  | 'DIRECTION_CHANGE_SPEED_TOO_HIGH'
  | 'SYNCHRO_LOCKOUT'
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
  | 'IGNITION_OFF'
  | 'BATTERY_DEAD'
  | 'STARTER_FAILED'
  | 'ENGINE_FAILED'
  | 'FUEL_EMPTY'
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
  // Phase 6.0 synchro / grinding / missed-shift / reverse-abuse state
  shiftPhase?: GearboxShiftPhase;
  pendingGear?: GearIndex | null;
  synchroProgress?: number;
  synchroTimerS?: number;
  synchroWear?: number;
  grindCount?: number;
  grindIntensity?: number;
  missedShiftCount?: number;
  reverseAbuseCount?: number;
  lastReverseAbuseLoadNm?: number;
  shiftTorqueInterrupted?: boolean;
  lastShiftOutcome?: GearboxShiftOutcome;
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
  // Phase 6.0 differential architecture & torque split telemetry
  differentialType?: DifferentialType;
  leftWheelTorqueNm?: number;
  rightWheelTorqueNm?: number;
  wheelSpeedDiffRadS?: number;
  lockingTorqueNm?: number;
  backlashAngleRad?: number;
  windupTorqueNm?: number;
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
  // Phase 6.0 extended engine state machine & electrical/mechanical condition
  operationState?: EngineOperationState;
  ignitionOn?: boolean;
  batteryCharge?: number; // [0..1]
  batteryVoltageV?: number; // ~12.6 V nominal, dips under cranking
  starterHealth?: number; // [0..1]
  crankAttempts?: number;
  overRevDamageAccum?: number; // [0..1], >= 1 triggers FAILED
  shuttingDown?: boolean;
  oilPressureKpa?: number;
  failureReason?: string | null;
  /** Elapsed time (s) spent continuously below hard-stall RPM while throttle is applied. */
  hardStallTimerS?: number;
  /** False when the fuel tank is exhausted (cuts combustion & prevents engine firing). */
  fuelAvailable?: boolean;
}

export interface ControlInputsState {
  throttle: number; // 0..1
  brake: number; // 0..1
  clutch: number; // 0..1 (0 = engaged, 1 = disengaged)
  handbrake: number; // 0..1
  steer: number; // -1 (full right) .. +1 (full left)
  requestedGear: GearIndex;
  ignitionOn?: boolean;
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
