import type { SpecValue, Vector3SI } from '../../core/units';

/** Supported future engine architectures. Only I4 is implemented as KX-01 reference in Phase 1. */
export type EngineFamily =
  | 'I3'
  | 'I4'
  | 'I5'
  | 'I6'
  | 'V6'
  | 'V8'
  | 'V10'
  | 'V12'
  | 'FLAT_4'
  | 'FLAT_6'
  | 'ROTARY';

/** Complete 22 modular engine subsystems (A–V). */
export type EngineSubsystemId =
  | 'block'
  | 'cylinders'
  | 'pistons'
  | 'piston_rings'
  | 'wrist_pins'
  | 'connecting_rods'
  | 'crankshaft'
  | 'main_bearings'
  | 'cylinder_head'
  | 'intake_valves'
  | 'exhaust_valves'
  | 'valve_springs'
  | 'camshafts'
  | 'timing_system'
  | 'intake_manifold'
  | 'throttle_body'
  | 'fuel_injection'
  | 'ignition'
  | 'cooling'
  | 'lubrication'
  | 'exhaust'
  | 'forced_induction';

export const ENGINE_SUBSYSTEM_ORDER: readonly EngineSubsystemId[] = [
  'block',
  'cylinders',
  'pistons',
  'piston_rings',
  'wrist_pins',
  'connecting_rods',
  'crankshaft',
  'main_bearings',
  'cylinder_head',
  'intake_valves',
  'exhaust_valves',
  'valve_springs',
  'camshafts',
  'timing_system',
  'intake_manifold',
  'throttle_body',
  'fuel_injection',
  'ignition',
  'cooling',
  'lubrication',
  'exhaust',
  'forced_induction',
] as const;

export interface CylinderBankSpec {
  id: string;
  cylinderIndices: number[];
  /** Angle relative to vertical +Z in radians (0 for inline vertical). */
  bankAngleRad: number;
  offset: Vector3SI;
}

export interface EngineKinematicsSpec {
  family: EngineFamily;
  cylinderCount: SpecValue<number>;
  boreM: SpecValue<number>;
  strokeM: SpecValue<number>;
  connectingRodLengthM: SpecValue<number>;
  clearanceVolumePerCylM3: SpecValue<number>;
  firingOrder: number[];
  idleRpm: SpecValue<number>;
  redlineRpm: SpecValue<number>;
  /** True crank-angle degrees per cycle (720° = 4π rad for 4-stroke). */
  cycleRadians: number;
  banks: CylinderBankSpec[];
}

export interface EngineSubsystemBinding {
  subsystem: EngineSubsystemId;
  slotId: string;
  defaultComponentId: string;
  required: boolean;
  description: string;
}

export interface EngineAssemblyDefinition {
  id: string;
  name: string;
  family: EngineFamily;
  /** Baseline SI kinematic geometry. */
  kinematics: EngineKinematicsSpec;
  /** Fictional target ratings — full torque/power curve requires a combustion solver. */
  nominalPeakTorqueNm: SpecValue<number>;
  nominalPeakTorqueRpm: SpecValue<number>;
  nominalPeakPowerW: SpecValue<number>;
  nominalPeakPowerRpm: SpecValue<number>;
  /** All 22 independent subsystems mapped to assembly slots. */
  subsystems: EngineSubsystemBinding[];
  /** Explicit declaration of unimplemented simulation models. */
  pendingPhysicsModels: string[];
}

/**
 * Runtime engine simulation state contract.
 * Future visual engine animations must read from this state rather than fake timers.
 */
export interface EngineSimulationState {
  crankAngleRad: number;
  rpm: number;
  throttleFraction: number;
  coolantTempK: number;
  oilTempK: number;
  oilPressurePa: number;
  manifoldPressurePa: number;
  brakeTorqueNm: number;
  brakePowerW: number;
}
