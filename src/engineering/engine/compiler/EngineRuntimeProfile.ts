import type { EngineFamily } from '../core/types';
import type { EngineConstraintsReport } from '../limits/EngineConstraints';
import type { KnockRiskResult } from '../limits/KnockRiskModel';
import type { SteadyStateThermalResult } from '../limits/ThermalModel';
import type { RpmLookupPoint } from '../performance/PerformanceInterpolation';
import type {
  EngineOperatingPointResult,
  PowerCurveSummary,
  TorqueCurveSummary,
} from '../performance/PerformanceTypes';
import type { EngineBlueprint, FuelId, ModelConfidence } from '../thermodynamics/ThermodynamicTypes';

export const ENGINE_MODEL_VERSION = '1.0.0-phase1' as const;

export interface EngineRuntimeProfile {
  modelVersion: typeof ENGINE_MODEL_VERSION;
  id: string;
  name: string;
  architecture: EngineFamily;
  isRotary: boolean;
  displacementM3: number;
  compressionRatio: number;
  fuelId: FuelId;
  inductionType: EngineBlueprint['induction']['type'];
  idleRpm: number;
  redlineRpm: number;
  overRevLimitRpm: number;
  peakTorqueNm: number;
  peakTorqueRpm: number;
  peakPowerWatts: number;
  peakPowerRpm: number;
  redlinePowerWatts: number;
  specificPowerKwPerL: number;
  peakBmepPa: number;
  maxFuelMassFlowKgS: number;
  bestBsfcGKwh: number | null;
  estimatedMassKg: number;
  estimatedInertiaKgM2: number;
  /** Immutable lookup tables covering [idleRpm, overRevLimitRpm] — never extrapolate beyond. */
  lookupTables: {
    wotTorqueNmByRpm: readonly RpmLookupPoint[];
    wotPowerWattsByRpm: readonly RpmLookupPoint[];
    wotBsfcGKwhByRpm: readonly RpmLookupPoint[];
    wotBoostPaByRpm: readonly RpmLookupPoint[];
    wotFuelFlowKgSByRpm: readonly RpmLookupPoint[];
    wotVolumetricEfficiencyByRpm: readonly RpmLookupPoint[];
  };
  torqueCurve: TorqueCurveSummary;
  powerCurve: PowerCurveSummary;
  peakPowerOperatingPoint: EngineOperatingPointResult;
  redlineOperatingPoint: EngineOperatingPointResult;
  thermalAtPeakPower: SteadyStateThermalResult;
  knockAtPeakTorque: KnockRiskResult;
  constraintsAtRedline: EngineConstraintsReport;
  mountInterface: string;
  bellhousingInterface: string;
  dimensionsM: { length: number; width: number; height: number };
  coolingCapacityWatts: number;
  systemVoltageV: number;
  provenance: {
    overallConfidence: ModelConfidence;
    notes: string[];
    modelScope: string;
  };
}
