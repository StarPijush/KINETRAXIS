import {
  assertFiniteNonNegative,
  assertFinitePositive,
  type DifferentialType,
  type ReverseLockoutType,
  type ShiftMode,
} from './SimulationTypes';
import type { RoadSurfaceId } from '../surfaces/RoadSurfaceTypes';
import type { StructuralSimulationMode } from '../structural/StructuralTypes';

export const DEFAULT_SIMULATION_HZ = 120 as const;
export const DEFAULT_FIXED_DT_S = 1 / DEFAULT_SIMULATION_HZ;
export const DEFAULT_MAX_ACCUMULATED_S = 0.25;
export const DEFAULT_MAX_CATCHUP_STEPS = 8;

export type TransportMode = 'transferable' | 'shared-array-buffer';
export type TransmissionMode = 'manual' | 'automatic';

export interface SimulationConfig {
  /** Target fixed update frequency in Hz (default 120 Hz). */
  fixedHz: number;
  /** Fixed timestep in seconds (1 / fixedHz). */
  fixedDtS: number;
  /** Upper bound on accumulated wall-clock time before overload clamping (s). */
  maxAccumulatedTimeS: number;
  /** Upper bound on simulation ticks executed in a single frame pump. */
  maxCatchUpSteps: number;
  /** Simulation speed multiplier (1.0 = real-time, 0.25 = slow-motion). */
  simulationSpeed: number;
  /** Snapshot emission cadence in ticks (e.g. 2 ticks = 60 Hz snapshots at 120 Hz sim). */
  snapshotEveryTicks: number;
  /** Rotational inertia per wheel + hub + brake disc assembly (kg·m²). */
  wheelRotationalInertiaKgM2: number;
  /** Equivalent driveline/chassis rotational inertia reflected per wheel for bench stability (kg·m²). */
  virtualBenchLoadInertiaKgM2: number;
  /** Viscous resistance coefficient on wheel shaft (N·m·s/rad). */
  wheelViscousDragNmSPerRad: number;
  /** Constant rolling/bearing drag torque when wheel rotates (N·m per wheel). */
  wheelBearingDragNm: number;
  /** Maximum service brake torque per wheel (N·m). */
  maxServiceBrakeTorquePerWheelNm: number;
  /** Maximum handbrake torque applied to rear/driven wheels (N·m per wheel). */
  maxHandbrakeTorquePerWheelNm: number;
  /** Clutch torque capacity multiplier relative to engine peak torque. */
  clutchCapacitySafetyFactor: number;
  /** Viscous coupling gain (N·m·s/rad) for simplified clutch approximation. */
  clutchCouplingDampingNmSPerRad: number;
  /** Transmission mode: manual enforces clutch disengagement interlock on gear shifts. */
  transmissionMode: TransmissionMode;
  /** Minimum clutch pedal travel [0..1] (0 = engaged, 1 = disengaged) required to shift in manual mode. */
  clutchShiftDisengageThreshold: number;
  /** Maximum vehicle speed magnitude (m/s) allowed when shifting into Reverse. */
  reverseMaxEngagementSpeedMS: number;
  /** Number of ticks a SHIFT_REJECTED warning stays latched in snapshots for UI visibility. */
  shiftWarningHoldTicks: number;
  /** Enable automatic soft fuel-cut rev limiter at redline. */
  enableRevLimiter: boolean;
  /** Engine RPM threshold below which engine stalls when loaded in gear. */
  stallRpmThreshold: number;
  /** Starter-motor cranking torque applied to crankshaft (N·m). */
  starterTorqueNm: number;
  /** Starter-motor free-cranking speed ceiling (RPM). */
  starterMaxRpm: number;
  /** Crankshaft speed at which ignition fires and starter disengages (RPM). */
  starterIgnitionRpm: number;
  /** Maximum continuous starter cranking duration before automatic timeout cutoff (s). */
  starterTimeoutS: number;
  /** Minimum clutch pedal depression [0..1] required to start in forward or reverse gear. */
  starterClutchThreshold: number;
  /** Maximum safe vehicle speed magnitude (m/s) allowed for engine start. */
  starterMaxVehicleSpeedMS: number;
  /** Number of ticks starter feedback stays latched in snapshots for UI display. */
  starterFeedbackHoldTicks: number;
  /** Maximum number of warnings kept inside a snapshot. */
  maxSnapshotWarnings: number;
  /** Preferred transport mode; falls back safely to transferable if SharedArrayBuffer unavailable. */
  preferredTransport: TransportMode;
  /** Optional structural simulation mode (default `'rigid_body'`, leaving production physics unchanged). */
  simulationMode?: StructuralSimulationMode;
  /** Optional flag enabling VehicleDamageSystem in `hybrid_test` mode (default `false`). */
  enableExperimentalDamage?: boolean;
  /** Phase 6.0 shift physics mode: `'manual_interlock'` preserves legacy interlocks; `'mechanical_realistic'` enables clutchless/synchro/grinding/reverse-abuse physics. */
  shiftMode?: ShiftMode;
  /** Reverse-gear lockout mechanism type (`'electronic_lockout' | 'blocker_ring' | 'none'`). */
  reverseLockoutType?: ReverseLockoutType;
  /** Enable slip-ratio ABS controller per wheel (default `true`). */
  enableAbs?: boolean;
  /** Enable energy-coupled VehicleThermalSystem (default `true`). */
  enableThermalSystem?: boolean;
  /** Feed thermal fade/wear/pressure back into powertrain, brakes, clutch, tyres (default `true`). */
  enableThermalConsequences?: boolean;
  /** Enable driveline backlash deadzone & wind-up spring (default `false` for sawtooth-free baseline). */
  enableDrivelineBacklash?: boolean;
  /** Optional differential architecture override (`'open' | 'lsd' | 'locked'`). */
  differentialTypeOverride?: DifferentialType;
  /** Initial road surface ID (default `'dry_asphalt'`). */
  roadSurfaceId?: RoadSurfaceId;
  /** Ambient air temperature in °C (default `22`). */
  ambientTempC?: number;
  /** Clutch bite zone start pedal position [0..1] (engagement starts rising here; default `0.94`). */
  clutchBiteStartPedal?: number;
  /** Clutch bite zone end pedal position [0..1] (full engagement reached here; default `0.06`). */
  clutchBiteEndPedal?: number;
  /** Fuel tank volume in litres (default `55`, estimated). */
  fuelTankCapacityLiters?: number;
  /** Initial fuel fill level fraction [0..1] (default `1.0`). */
  initialFuelLevelFraction?: number;
}

export function createDefaultSimulationConfig(
  overrides?: Partial<SimulationConfig>,
): SimulationConfig {
  const fixedHz = overrides?.fixedHz ?? DEFAULT_SIMULATION_HZ;
  const cfg: SimulationConfig = {
    fixedHz,
    fixedDtS: overrides?.fixedDtS ?? 1 / fixedHz,
    maxAccumulatedTimeS: overrides?.maxAccumulatedTimeS ?? DEFAULT_MAX_ACCUMULATED_S,
    maxCatchUpSteps: overrides?.maxCatchUpSteps ?? DEFAULT_MAX_CATCHUP_STEPS,
    simulationSpeed: overrides?.simulationSpeed ?? 1.0,
    snapshotEveryTicks: overrides?.snapshotEveryTicks ?? 2,
    wheelRotationalInertiaKgM2: overrides?.wheelRotationalInertiaKgM2 ?? 1.25,
    virtualBenchLoadInertiaKgM2: overrides?.virtualBenchLoadInertiaKgM2 ?? 12.0,
    wheelViscousDragNmSPerRad: overrides?.wheelViscousDragNmSPerRad ?? 0.85,
    wheelBearingDragNm: overrides?.wheelBearingDragNm ?? 6.0,
    maxServiceBrakeTorquePerWheelNm: overrides?.maxServiceBrakeTorquePerWheelNm ?? 1_600,
    maxHandbrakeTorquePerWheelNm: overrides?.maxHandbrakeTorquePerWheelNm ?? 900,
    clutchCapacitySafetyFactor: overrides?.clutchCapacitySafetyFactor ?? 1.45,
    clutchCouplingDampingNmSPerRad: overrides?.clutchCouplingDampingNmSPerRad ?? 60.0,
    transmissionMode: overrides?.transmissionMode ?? 'manual',
    clutchShiftDisengageThreshold: overrides?.clutchShiftDisengageThreshold ?? 0.7,
    reverseMaxEngagementSpeedMS: overrides?.reverseMaxEngagementSpeedMS ?? 1.5,
    shiftWarningHoldTicks: overrides?.shiftWarningHoldTicks ?? Math.round(fixedHz * 1.5),
    enableRevLimiter: overrides?.enableRevLimiter ?? true,
    stallRpmThreshold: overrides?.stallRpmThreshold ?? 360,
    starterTorqueNm: overrides?.starterTorqueNm ?? 55,
    starterMaxRpm: overrides?.starterMaxRpm ?? 460,
    starterIgnitionRpm: overrides?.starterIgnitionRpm ?? 390,
    starterTimeoutS: overrides?.starterTimeoutS ?? 3.0,
    starterClutchThreshold: overrides?.starterClutchThreshold ?? 0.85,
    starterMaxVehicleSpeedMS: overrides?.starterMaxVehicleSpeedMS ?? 1.5,
    starterFeedbackHoldTicks: overrides?.starterFeedbackHoldTicks ?? Math.round(fixedHz * 2.5),
    maxSnapshotWarnings: overrides?.maxSnapshotWarnings ?? 16,
    preferredTransport: overrides?.preferredTransport ?? 'transferable',
    simulationMode: overrides?.simulationMode ?? 'rigid_body',
    enableExperimentalDamage: overrides?.enableExperimentalDamage ?? false,
    shiftMode: overrides?.shiftMode ?? 'manual_interlock',
    reverseLockoutType: overrides?.reverseLockoutType ?? 'blocker_ring',
    enableAbs: overrides?.enableAbs ?? true,
    enableThermalSystem: overrides?.enableThermalSystem ?? true,
    enableThermalConsequences: overrides?.enableThermalConsequences ?? true,
    enableDrivelineBacklash: overrides?.enableDrivelineBacklash ?? false,
    differentialTypeOverride: overrides?.differentialTypeOverride,
    roadSurfaceId: overrides?.roadSurfaceId ?? 'dry_asphalt',
    ambientTempC: overrides?.ambientTempC ?? 22,
    clutchBiteStartPedal: overrides?.clutchBiteStartPedal ?? 0.94,
    clutchBiteEndPedal: overrides?.clutchBiteEndPedal ?? 0.06,
    fuelTankCapacityLiters: overrides?.fuelTankCapacityLiters ?? 55,
    initialFuelLevelFraction: overrides?.initialFuelLevelFraction ?? 1.0,
  };
  validateSimulationConfig(cfg);
  return cfg;
}

export function validateSimulationConfig(config: SimulationConfig): void {
  assertFinitePositive(config.fixedHz, 'fixedHz');
  assertFinitePositive(config.fixedDtS, 'fixedDtS');
  assertFinitePositive(config.maxAccumulatedTimeS, 'maxAccumulatedTimeS');
  if (!Number.isInteger(config.maxCatchUpSteps) || config.maxCatchUpSteps <= 0) {
    throw new RangeError(`maxCatchUpSteps must be a positive integer (got ${config.maxCatchUpSteps}).`);
  }
  assertFiniteNonNegative(config.simulationSpeed, 'simulationSpeed');
  if (config.simulationSpeed > 10) {
    throw new RangeError(`simulationSpeed must be <= 10 (got ${config.simulationSpeed}).`);
  }
  if (!Number.isInteger(config.snapshotEveryTicks) || config.snapshotEveryTicks <= 0) {
    throw new RangeError(`snapshotEveryTicks must be a positive integer (got ${config.snapshotEveryTicks}).`);
  }
  assertFinitePositive(config.wheelRotationalInertiaKgM2, 'wheelRotationalInertiaKgM2');
  assertFiniteNonNegative(config.virtualBenchLoadInertiaKgM2, 'virtualBenchLoadInertiaKgM2');
  assertFiniteNonNegative(config.wheelViscousDragNmSPerRad, 'wheelViscousDragNmSPerRad');
  assertFiniteNonNegative(config.wheelBearingDragNm, 'wheelBearingDragNm');
  assertFinitePositive(config.maxServiceBrakeTorquePerWheelNm, 'maxServiceBrakeTorquePerWheelNm');
  assertFiniteNonNegative(config.maxHandbrakeTorquePerWheelNm, 'maxHandbrakeTorquePerWheelNm');
  assertFinitePositive(config.clutchCapacitySafetyFactor, 'clutchCapacitySafetyFactor');
  assertFinitePositive(config.clutchCouplingDampingNmSPerRad, 'clutchCouplingDampingNmSPerRad');
  if (config.transmissionMode !== 'manual' && config.transmissionMode !== 'automatic') {
    throw new RangeError(`transmissionMode must be 'manual' or 'automatic'.`);
  }
  if (
    !Number.isFinite(config.clutchShiftDisengageThreshold) ||
    config.clutchShiftDisengageThreshold < 0 ||
    config.clutchShiftDisengageThreshold > 1
  ) {
    throw new RangeError('clutchShiftDisengageThreshold must be in [0, 1].');
  }
  assertFiniteNonNegative(config.reverseMaxEngagementSpeedMS, 'reverseMaxEngagementSpeedMS');
  if (!Number.isInteger(config.shiftWarningHoldTicks) || config.shiftWarningHoldTicks < 0) {
    throw new RangeError('shiftWarningHoldTicks must be a non-negative integer.');
  }
  assertFinitePositive(config.stallRpmThreshold, 'stallRpmThreshold');
  assertFinitePositive(config.starterTorqueNm, 'starterTorqueNm');
  assertFinitePositive(config.starterMaxRpm, 'starterMaxRpm');
  assertFinitePositive(config.starterIgnitionRpm, 'starterIgnitionRpm');
  assertFinitePositive(config.starterTimeoutS, 'starterTimeoutS');
  if (
    !Number.isFinite(config.starterClutchThreshold) ||
    config.starterClutchThreshold < 0 ||
    config.starterClutchThreshold > 1
  ) {
    throw new RangeError('starterClutchThreshold must be in [0, 1].');
  }
  assertFiniteNonNegative(config.starterMaxVehicleSpeedMS, 'starterMaxVehicleSpeedMS');
  if (!Number.isInteger(config.starterFeedbackHoldTicks) || config.starterFeedbackHoldTicks < 0) {
    throw new RangeError('starterFeedbackHoldTicks must be a non-negative integer.');
  }
  if (!Number.isInteger(config.maxSnapshotWarnings) || config.maxSnapshotWarnings <= 0) {
    throw new RangeError('maxSnapshotWarnings must be a positive integer.');
  }
  if (
    config.simulationMode !== undefined &&
    config.simulationMode !== 'rigid_body' &&
    config.simulationMode !== 'structural_prototype' &&
    config.simulationMode !== 'hybrid_test'
  ) {
    throw new RangeError(`simulationMode '${String(config.simulationMode)}' is invalid.`);
  }
}
