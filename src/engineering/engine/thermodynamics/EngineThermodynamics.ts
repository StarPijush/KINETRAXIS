import { calculateMeanPistonSpeed } from '../../vehicle/calculations/engineCalculations';
import { calculateAirDensity, calculateAirMassFlow } from './AirflowModel';
import { evaluateCombustion } from './CombustionModel';
import { computeCompressionGeometry } from './CompressionModel';
import { calculateFuelMassFlow, getFuelDefinition } from './FuelModel';
import { buildEstimatedVeMap, evaluateEffectiveVe } from './VolumetricEfficiency';
import type { EngineBlueprint, ThermodynamicPointResult } from './ThermodynamicTypes';

/**
 * Orchestrates mean-value steady-state engine thermodynamics for one operating point.
 * Induction manifold pressure/temp & exhaust backpressure are supplied explicitly by the
 * forced-induction solver so no hidden coupling or double-counting exists.
 */
export function evaluateEngineThermodynamics(params: {
  blueprint: EngineBlueprint;
  rpm: number;
  throttle: number;
  manifoldPressurePa: number;
  intakeTemperatureK: number;
  exhaustBackpressurePa: number;
}): ThermodynamicPointResult {
  const {
    blueprint,
    rpm,
    throttle,
    manifoldPressurePa,
    intakeTemperatureK,
    exhaustBackpressurePa,
  } = params;

  if (!Number.isFinite(rpm) || rpm < 0) {
    throw new RangeError(`rpm must be finite and non-negative (got ${rpm}).`);
  }
  if (!Number.isFinite(throttle) || throttle < 0 || throttle > 1) {
    throw new RangeError(`throttle must be in [0, 1] (got ${throttle}).`);
  }

  const fuel = getFuelDefinition(blueprint.fuelId);
  const geom = computeCompressionGeometry(blueprint);
  const veMap = blueprint.veMap ?? buildEstimatedVeMap(blueprint);
  const maxMapRpm = veMap.points[veMap.points.length - 1].rpm;
  const clampedQueryRpm = Math.min(maxMapRpm, Math.max(0, rpm));
  const veResult = evaluateEffectiveVe(veMap, clampedQueryRpm, throttle);

  // Charge cooling lowers intake mixture temp slightly
  const effectiveIntakeTempK = Math.max(250, intakeTemperatureK - fuel.chargeCoolingK);
  const airDensityKgM3 = calculateAirDensity(manifoldPressurePa, effectiveIntakeTempK);

  const airMassFlowKgS = calculateAirMassFlow({
    totalDisplacementM3: geom.totalDisplacementM3,
    airDensityKgM3,
    volumetricEfficiency: veResult.ve,
    rpm,
    isRotary: blueprint.isRotary,
  });

  // Validate AFR (reject physically impossible values)
  const afr = Math.max(4, Math.min(35, blueprint.targetAfr));
  const fuelMassFlowKgS = calculateFuelMassFlow(airMassFlowKgS, afr);
  const equivalenceRatio = fuel.stoichAfr / afr;

  const combustion = evaluateCombustion({
    fuel,
    rpm,
    totalDisplacementM3: geom.totalDisplacementM3,
    compressionRatio: geom.compressionRatio,
    intakePressurePa: manifoldPressurePa,
    intakeTemperatureK: effectiveIntakeTempK,
    airMassFlowKgS,
    fuelMassFlowKgS,
    equivalenceRatio,
    combustionEfficiency: blueprint.combustionEfficiency,
    sparkAdvanceDeg: blueprint.sparkAdvanceDeg,
    isRotary: blueprint.isRotary,
  });

  const meanPistonSpeedMS = blueprint.isRotary
    ? 0
    : calculateMeanPistonSpeed(blueprint.strokeM, rpm);

  return {
    rpm,
    throttle,
    displacementM3: geom.totalDisplacementM3,
    sweptPerChamberM3: geom.sweptPerChamberM3,
    clearancePerChamberM3: geom.clearancePerChamberM3,
    compressionRatio: geom.compressionRatio,
    meanPistonSpeedMS,
    ambientPressurePa: blueprint.ambientPressurePa,
    manifoldPressurePa,
    intakeTemperatureK: effectiveIntakeTempK,
    airDensityKgM3,
    volumetricEfficiency: veResult.ve,
    veSource: veResult.confidence,
    airMassFlowKgS,
    fuelMassFlowKgS,
    equivalenceRatio,
    fuelEnergyInputWatts: combustion.fuelEnergyInputWatts,
    idealCycleEfficiency: combustion.idealCycleEfficiency,
    combustionEfficiency: blueprint.combustionEfficiency,
    burnQualityFactor: combustion.burnQualityFactor,
    indicatedThermalEfficiency: combustion.indicatedThermalEfficiency,
    indicatedPowerWatts: combustion.indicatedPowerWatts,
    indicatedTorqueNm: combustion.indicatedTorqueNm,
    imepPa: combustion.imepPa,
    estimatedPeakCylinderPressurePa: combustion.estimatedPeakCylinderPressurePa,
    estimatedPeakCombustionTempK: combustion.estimatedPeakCombustionTempK,
    exhaustBackpressurePa,
    confidence: 'ESTIMATED_MODEL',
    assumptions: [geom.geometryNote, ...combustion.assumptions],
  };
}
