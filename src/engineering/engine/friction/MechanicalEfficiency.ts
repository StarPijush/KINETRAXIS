import { calculateAngularVelocityFromRpm } from '../../vehicle/calculations/engineCalculations';
import { calculateFmepBreakdown } from './FMEPModel';
import { calculatePumpingLoss } from './PumpingLossModel';
import type { MechanicalEfficiencyResult } from './FrictionTypes';

/**
 * Combines indicated thermodynamics with FMEP and PMEP using strict SI conversions:
 *   cycleFactor = 4π (4-stroke) | 2π (Wankel equivalent per rotor rev)
 *   BMEP = IMEP - FMEP - PMEP
 *   T_brake = BMEP × Vd / cycleFactor
 *   P_brake = T_brake × ω
 *
 * External belt-driven parasitic loads (e.g. supercharger shaft power) are subtracted
 * explicitly at the operating-point layer so mechanical friction vs. accessory boost load
 * remain transparently separated.
 */
export function evaluateMechanicalEfficiency(params: {
  rpm: number;
  displacementM3: number;
  isRotary: boolean;
  imepPa: number;
  indicatedTorqueNm: number;
  indicatedPowerWatts: number;
  meanPistonSpeedMS: number;
  estimatedPeakCylinderPressurePa: number;
  ambientPressurePa: number;
  manifoldPressurePa: number;
  exhaustBackpressurePa: number;
  valvesPerCylinder: number;
}): MechanicalEfficiencyResult {
  const {
    rpm,
    displacementM3,
    isRotary,
    imepPa,
    indicatedTorqueNm,
    indicatedPowerWatts,
    meanPistonSpeedMS,
    estimatedPeakCylinderPressurePa,
    ambientPressurePa,
    manifoldPressurePa,
    exhaustBackpressurePa,
    valvesPerCylinder,
  } = params;

  const cycleFactor = isRotary ? 2 * Math.PI : 4 * Math.PI;
  const omega = calculateAngularVelocityFromRpm(rpm);

  const frictionBreakdown = calculateFmepBreakdown({
    rpm,
    isRotary,
    meanPistonSpeedMS,
    estimatedPeakCylinderPressurePa,
    valvesPerCylinder,
  });

  const pumpingLoss = calculatePumpingLoss({
    rpm,
    ambientPressurePa,
    manifoldPressurePa,
    exhaustBackpressurePa,
    meanPistonSpeedMS,
    isRotary,
    valvesPerCylinder,
  });

  const fmepPa = frictionBreakdown.totalFmepPa;
  const pmepPa = pumpingLoss.pmepPa;
  const bmepPa = imepPa - fmepPa - pmepPa;

  const frictionTorqueNm = (fmepPa * displacementM3) / cycleFactor;
  const pumpingTorqueNm = (pmepPa * displacementM3) / cycleFactor;
  const brakeTorqueNm = (bmepPa * displacementM3) / cycleFactor;

  const frictionPowerWatts = frictionTorqueNm * omega;
  const pumpingPowerWatts = pumpingTorqueNm * omega;
  const brakePowerWatts = brakeTorqueNm * omega;

  const mechanicalEfficiency =
    imepPa > 0 ? Math.max(0, Math.min(1, bmepPa / imepPa)) : 0;

  return {
    imepPa,
    fmepPa,
    pmepPa,
    bmepPa,
    mechanicalEfficiency,
    indicatedTorqueNm,
    indicatedPowerWatts,
    frictionTorqueNm,
    frictionPowerWatts,
    pumpingTorqueNm,
    pumpingPowerWatts,
    brakeTorqueNm,
    brakePowerWatts,
    frictionBreakdown,
    pumpingLoss,
    confidence: frictionBreakdown.confidence,
  };
}
