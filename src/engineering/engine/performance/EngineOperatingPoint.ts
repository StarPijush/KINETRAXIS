import { calculateAngularVelocityFromRpm } from '../../vehicle/calculations/engineCalculations';
import { evaluateMechanicalEfficiency } from '../friction/MechanicalEfficiency';
import { evaluateInduction } from '../induction/BoostPressureModel';
import { evaluateEngineConstraints } from '../limits/EngineConstraints';
import { evaluateKnockRisk } from '../limits/KnockRiskModel';
import { evaluateSteadyStateThermalBalance } from '../limits/ThermalModel';
import { evaluateEngineThermodynamics } from '../thermodynamics/EngineThermodynamics';
import type { EngineBlueprint } from '../thermodynamics/ThermodynamicTypes';
import { calculateBsfcGKwh, type EngineOperatingPointResult } from './PerformanceTypes';

/**
 * Evaluates a single steady-state engine operating point (rpm, throttle) end-to-end:
 *   Induction -> Thermodynamics (indicated) -> Friction & Pumping -> Parasitic belt drag
 *   -> Brake Torque & Power -> Thermal balance -> Knock risk -> Mechanical constraints.
 */
export function evaluateEngineOperatingPoint(
  blueprint: EngineBlueprint,
  rpm: number,
  throttle: number,
): EngineOperatingPointResult {
  if (!Number.isFinite(rpm) || rpm < 0) {
    throw new RangeError(`rpm must be finite and non-negative (got ${rpm}).`);
  }
  if (!Number.isFinite(throttle) || throttle < 0 || throttle > 1) {
    throw new RangeError(`throttle must be in [0, 1] (got ${throttle}).`);
  }

  const omega = calculateAngularVelocityFromRpm(rpm);
  const induction = evaluateInduction({ blueprint, rpm, throttle });

  const thermo = evaluateEngineThermodynamics({
    blueprint,
    rpm,
    throttle,
    manifoldPressurePa: induction.manifoldPressurePa,
    intakeTemperatureK: induction.intakeTemperatureK,
    exhaustBackpressurePa: induction.totalExhaustBackpressurePa,
  });

  const mech = evaluateMechanicalEfficiency({
    rpm,
    displacementM3: thermo.displacementM3,
    isRotary: blueprint.isRotary,
    imepPa: thermo.imepPa,
    indicatedTorqueNm: thermo.indicatedTorqueNm,
    indicatedPowerWatts: thermo.indicatedPowerWatts,
    meanPistonSpeedMS: thermo.meanPistonSpeedMS,
    estimatedPeakCylinderPressurePa: thermo.estimatedPeakCylinderPressurePa,
    ambientPressurePa: blueprint.ambientPressurePa,
    manifoldPressurePa: induction.manifoldPressurePa,
    exhaustBackpressurePa: induction.totalExhaustBackpressurePa,
    valvesPerCylinder: blueprint.valvesPerCylinder,
  });

  // Explicit subtraction of belt-driven parasitic load (e.g. supercharger)
  const parasiticPowerWatts = Math.max(0, induction.parasiticPowerWatts);
  const parasiticTorqueNm = omega > 0 ? parasiticPowerWatts / omega : 0;

  const netBrakeTorqueNm = mech.brakeTorqueNm - parasiticTorqueNm;
  const netBrakePowerWatts = netBrakeTorqueNm * omega;
  const cycleFactor = blueprint.isRotary ? 2 * Math.PI : 4 * Math.PI;
  const netBmepPa =
    thermo.displacementM3 > 0 ? (netBrakeTorqueNm * cycleFactor) / thermo.displacementM3 : 0;

  const brakeThermalEfficiency =
    thermo.fuelEnergyInputWatts > 0 && netBrakePowerWatts > 0
      ? netBrakePowerWatts / thermo.fuelEnergyInputWatts
      : 0;

  const bsfcGKwh = calculateBsfcGKwh(thermo.fuelMassFlowKgS, netBrakePowerWatts);

  const thermal = evaluateSteadyStateThermalBalance({
    fuelEnergyInputWatts: thermo.fuelEnergyInputWatts,
    brakePowerWatts: netBrakePowerWatts,
    frictionPowerWatts: mech.frictionPowerWatts + parasiticPowerWatts,
    coolingCapacityWatts: blueprint.coolingCapacityWatts,
    isRotary: blueprint.isRotary,
  });

  const knockRisk = evaluateKnockRisk({
    blueprint,
    rpm,
    manifoldPressurePa: induction.manifoldPressurePa,
    intakeTemperatureK: thermo.intakeTemperatureK,
    equivalenceRatio: thermo.equivalenceRatio,
  });

  const constraints = evaluateEngineConstraints({
    blueprint,
    rpm,
    manifoldPressurePa: induction.manifoldPressurePa,
    fuelMassFlowKgS: thermo.fuelMassFlowKgS,
    knockRisk,
    thermal,
    compressorWarnings: induction.warnings,
  });

  return {
    rpm,
    throttle,
    angularVelocityRadS: omega,
    displacementM3: thermo.displacementM3,
    manifoldPressurePa: induction.manifoldPressurePa,
    boostGaugePa: Math.max(0, induction.manifoldPressurePa - blueprint.ambientPressurePa),
    intakeTemperatureK: thermo.intakeTemperatureK,
    airDensityKgM3: thermo.airDensityKgM3,
    volumetricEfficiency: thermo.volumetricEfficiency,
    airMassFlowKgS: thermo.airMassFlowKgS,
    fuelMassFlowKgS: thermo.fuelMassFlowKgS,
    equivalenceRatio: thermo.equivalenceRatio,
    imepPa: thermo.imepPa,
    fmepPa: mech.fmepPa,
    pmepPa: mech.pmepPa,
    bmepPa: netBmepPa,
    indicatedTorqueNm: thermo.indicatedTorqueNm,
    indicatedPowerWatts: thermo.indicatedPowerWatts,
    frictionTorqueNm: mech.frictionTorqueNm,
    frictionPowerWatts: mech.frictionPowerWatts,
    pumpingTorqueNm: mech.pumpingTorqueNm,
    pumpingPowerWatts: mech.pumpingPowerWatts,
    parasiticTorqueNm,
    parasiticPowerWatts,
    brakeTorqueNm: netBrakeTorqueNm,
    brakePowerWatts: netBrakePowerWatts,
    indicatedThermalEfficiency: thermo.indicatedThermalEfficiency,
    mechanicalEfficiency:
      thermo.imepPa > 0 ? Math.max(0, Math.min(1, netBmepPa / thermo.imepPa)) : 0,
    brakeThermalEfficiency,
    bsfcGKwh,
    meanPistonSpeedMS: thermo.meanPistonSpeedMS,
    induction,
    friction: mech.frictionBreakdown,
    pumping: mech.pumpingLoss,
    thermal,
    knockRisk,
    constraints,
    confidence: induction.compressorStatus ? 'ESTIMATED_APPROXIMATE' : 'ESTIMATED_MODEL',
  };
}
