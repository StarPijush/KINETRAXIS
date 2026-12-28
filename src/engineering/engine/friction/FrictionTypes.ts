import type { ModelConfidence } from '../thermodynamics/ThermodynamicTypes';

/**
 * Sign convention (strictly enforced across the entire friction module):
 * - imepPa  > 0 (gross indicated mean effective pressure from combustion work)
 * - fmepPa >= 0 (mechanical friction loss, POSITIVE magnitude)
 * - pmepPa >= 0 (net gas-exchange pumping loss, POSITIVE magnitude)
 * - bmepPa  = imepPa - fmepPa - pmepPa
 *
 * No double-counting: pumping losses are NOT included inside fmepPa.
 */
export interface FrictionBreakdown {
  pistonRingPa: number;
  bearingPa: number;
  valvetrainPa: number;
  oilPumpPa: number;
  accessoryPa: number;
  /** Sum of mechanical friction terms only (excludes gas-exchange pumping). */
  totalFmepPa: number;
  confidence: ModelConfidence;
  referenceNote: string;
}

export interface PumpingLossResult {
  /** Positive value represents net pumping work loss per cycle volume (Pa). */
  pmepPa: number;
  intakeThrottleLossPa: number;
  exhaustBackpressureLossPa: number;
  confidence: ModelConfidence;
  assumptions: string[];
}

export interface MechanicalEfficiencyResult {
  imepPa: number;
  fmepPa: number;
  pmepPa: number;
  /** Net brake mean effective pressure before external supercharger/belt loads. */
  bmepPa: number;
  /** Mechanical efficiency = bmepPa / imepPa (clamped to [0, 1] when positive). */
  mechanicalEfficiency: number;
  indicatedTorqueNm: number;
  indicatedPowerWatts: number;
  frictionTorqueNm: number;
  frictionPowerWatts: number;
  pumpingTorqueNm: number;
  pumpingPowerWatts: number;
  brakeTorqueNm: number;
  brakePowerWatts: number;
  frictionBreakdown: FrictionBreakdown;
  pumpingLoss: PumpingLossResult;
  confidence: ModelConfidence;
}
