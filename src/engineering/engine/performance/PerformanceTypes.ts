import type { FrictionBreakdown, PumpingLossResult } from '../friction/FrictionTypes';
import type { InductionPointResult } from '../induction/InductionTypes';
import type { EngineConstraintsReport } from '../limits/EngineConstraints';
import type { KnockRiskResult } from '../limits/KnockRiskModel';
import type { SteadyStateThermalResult } from '../limits/ThermalModel';
import type { ModelConfidence } from '../thermodynamics/ThermodynamicTypes';

export const WATTS_PER_HP_MECHANICAL = 745.699872;
export const WATTS_PER_PS_METRIC = 735.49875;

export function wattsToKw(watts: number): number {
  return watts / 1000;
}

export function wattsToMechanicalHp(watts: number): number {
  return watts / WATTS_PER_HP_MECHANICAL;
}

export function wattsToMetricPs(watts: number): number {
  return watts / WATTS_PER_PS_METRIC;
}

export function kgPerSToKgPerHour(kgPerS: number): number {
  return kgPerS * 3600;
}

/**
 * Brake Specific Fuel Consumption in SI (kg/J) and standard engineering display units (g/kWh).
 * Returns null when brakePowerWatts <= 0 (e.g., idle coasting / zero speed / motoring).
 */
export function calculateBsfcGKwh(fuelMassFlowKgS: number, brakePowerWatts: number): number | null {
  if (!Number.isFinite(fuelMassFlowKgS) || !Number.isFinite(brakePowerWatts) || brakePowerWatts <= 1) {
    return null;
  }
  const kgPerKwh = (fuelMassFlowKgS * 3600) / (brakePowerWatts / 1000);
  return kgPerKwh * 1000;
}

export interface EngineOperatingPointResult {
  rpm: number;
  throttle: number;
  angularVelocityRadS: number;
  displacementM3: number;
  manifoldPressurePa: number;
  boostGaugePa: number;
  intakeTemperatureK: number;
  airDensityKgM3: number;
  volumetricEfficiency: number;
  airMassFlowKgS: number;
  fuelMassFlowKgS: number;
  equivalenceRatio: number;
  imepPa: number;
  fmepPa: number;
  pmepPa: number;
  bmepPa: number;
  indicatedTorqueNm: number;
  indicatedPowerWatts: number;
  frictionTorqueNm: number;
  frictionPowerWatts: number;
  pumpingTorqueNm: number;
  pumpingPowerWatts: number;
  parasiticTorqueNm: number;
  parasiticPowerWatts: number;
  brakeTorqueNm: number;
  brakePowerWatts: number;
  indicatedThermalEfficiency: number;
  mechanicalEfficiency: number;
  brakeThermalEfficiency: number;
  bsfcGKwh: number | null;
  meanPistonSpeedMS: number;
  induction: InductionPointResult;
  friction: FrictionBreakdown;
  pumping: PumpingLossResult;
  thermal: SteadyStateThermalResult;
  knockRisk: KnockRiskResult;
  constraints: EngineConstraintsReport;
  confidence: ModelConfidence;
}

export interface TorqueCurveSample {
  rpm: number;
  throttle: number;
  indicatedTorqueNm: number;
  frictionTorqueNm: number;
  pumpingTorqueNm: number;
  parasiticTorqueNm: number;
  brakeTorqueNm: number;
  brakePowerWatts: number;
  imepPa: number;
  fmepPa: number;
  pmepPa: number;
  bmepPa: number;
  volumetricEfficiency: number;
  boostGaugePa: number;
  intakeTemperatureK: number;
  fuelMassFlowKgS: number;
  bsfcGKwh: number | null;
}

export interface TorqueCurveSummary {
  samples: TorqueCurveSample[];
  idleRpm: number;
  redlineRpm: number;
  overRevLimitRpm: number;
  peakTorqueNm: number;
  peakTorqueRpm: number;
  averageTorqueNm: number;
  minTorqueNm: number;
  peakBmepPa: number;
}

export interface PowerCurveSample {
  rpm: number;
  brakePowerWatts: number;
  brakeTorqueNm: number;
  specificPowerWPerL: number;
}

export interface PowerCurveSummary {
  samples: PowerCurveSample[];
  peakPowerWatts: number;
  peakPowerRpm: number;
  redlinePowerWatts: number;
  specificPowerKwPerL: number;
  torqueAtPeakPowerNm: number;
  monotonicRiseToPeakCheck: boolean;
}
