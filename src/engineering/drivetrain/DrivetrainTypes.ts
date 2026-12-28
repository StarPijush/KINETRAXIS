export type GearboxType = 'manual' | 'automatic' | 'sequential' | 'dct' | 'cvt';
export type DifferentialType = 'open' | 'lsd-mechanical' | 'lsd-torsen' | 'locking';

export interface GearboxDefinition {
  id: string;
  name: string;
  type: GearboxType;
  /** Positive forward gear ratios (input speed / output speed). */
  forwardRatios: readonly number[];
  /** Positive magnitude reverse gear ratio. */
  reverseRatio: number;
  /** Mechanical power transmission efficiency per gear (0..1). */
  efficiency: number;
  /** Continuous maximum rated input torque (N·m). */
  maxInputTorqueNm: number;
  massKg: number;
  bellhousingInterface: string;
}

export interface DifferentialDefinition {
  id: string;
  name: string;
  type: DifferentialType;
  finalDriveRatio: number;
  efficiency: number; // 0..1
  /** Locking/bias factor (0 = open, 0.25..0.55 typical LSD, 1.0 locked). */
  lockRatio: number;
  maxTorqueNm: number;
  massKg: number;
}

export interface DrivetrainPresetDefinition {
  id: string;
  name: string;
  description: string;
  gearbox: GearboxDefinition;
  differential: DifferentialDefinition;
  /** Loaded tyre rolling radius in metres (SI). */
  loadedWheelRadiusM: number;
  /** Number of driven wheels (2 for FWD/RWD, 4 for AWD). */
  drivenWheels: 2 | 4;
}

export interface GearPerformanceRow {
  gearNumber: number;
  gearRatio: number;
  overallRatio: number;
  wheelTorqueAtPeakEngineTorqueNm: number;
  wheelTorquePerEngineNm: number;
  speedAtRedlineMS: number;
  speedAtRedlineKmh: number;
  speedAtRedlineMph: number;
  rpmDropToNextGear: number | null;
  rpmAfterUpshift: number | null;
  stepRatioToNextGear: number | null;
}

export interface DrivetrainRuntimeProfile {
  schemaVersion: '1.0.0-phase1';
  id: string;
  name: string;
  gearbox: GearboxDefinition;
  differential: DifferentialDefinition;
  loadedWheelRadiusM: number;
  drivenWheels: 2 | 4;
  overallEfficiency: number;
  overallForwardRatios: number[];
  overallReverseRatio: number;
  maxSafeEngineTorqueNm: number;
  gears: GearPerformanceRow[];
}
