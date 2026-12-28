import { calculateAngularVelocityFromRpm } from '../../vehicle/calculations/engineCalculations';
import {
  calculateIdealDieselEfficiency,
  calculateIdealOttoEfficiency,
  calculatePolytropicCompressionEnd,
} from './CompressionModel';
import { calculateFuelEnergyInputWatts } from './FuelModel';
import { evaluateBurnQualityFactor } from './HeatReleaseModel';
import type { FuelDefinition } from './ThermodynamicTypes';

export interface CombustionEvaluation {
  fuelEnergyInputWatts: number;
  idealCycleEfficiency: number;
  burnQualityFactor: number;
  indicatedThermalEfficiency: number;
  indicatedPowerWatts: number;
  indicatedTorqueNm: number;
  imepPa: number;
  estimatedPeakCylinderPressurePa: number;
  estimatedPeakCombustionTempK: number;
  carnotCeiling: number;
  assumptions: string[];
}

/**
 * Computes indicated combustion outputs from fuel energy input.
 * Strictly distinguishes indicated power/torque (before FMEP/PMEP) from brake output.
 */
export function evaluateCombustion(params: {
  fuel: FuelDefinition;
  rpm: number;
  totalDisplacementM3: number;
  compressionRatio: number;
  intakePressurePa: number;
  intakeTemperatureK: number;
  airMassFlowKgS: number;
  fuelMassFlowKgS: number;
  equivalenceRatio: number;
  combustionEfficiency: number;
  sparkAdvanceDeg: number;
  isRotary: boolean;
}): CombustionEvaluation {
  const {
    fuel,
    rpm,
    totalDisplacementM3,
    compressionRatio,
    intakePressurePa,
    intakeTemperatureK,
    fuelMassFlowKgS,
    equivalenceRatio,
    combustionEfficiency,
    sparkAdvanceDeg,
    isRotary,
  } = params;

  const clampedCombEff = Math.min(0.99, Math.max(0.5, combustionEfficiency));
  const fuelEnergyInputWatts = calculateFuelEnergyInputWatts(
    fuelMassFlowKgS,
    fuel.lowerHeatingValueJKg,
  );

  // Air-standard cycle efficiency
  const idealCycleEfficiency =
    fuel.category === 'diesel'
      ? calculateIdealDieselEfficiency(compressionRatio, 1.55, fuel.gamma)
      : calculateIdealOttoEfficiency(compressionRatio, fuel.gamma);

  // Real-world indicated-to-ideal diagram factor relative to γ=1.35 air-standard cycle
  // (Heywood Ch. 5: wall heat loss, finite burn duration, dissociation, crevices).
  // Wankel rotary carries a lower surface-to-volume thermal efficiency factor than compact pent-roof 4-stroke.
  const diagramFactor = isRotary ? 0.68 : fuel.category === 'diesel' ? 0.84 : 0.80;

  const burn = evaluateBurnQualityFactor({
    fuel,
    rpm,
    sparkAdvanceDeg,
    equivalenceRatio,
    compressionRatio,
  });

  // Excess rich fuel cannot release full LHV energy without oxygen
  const oxygenLimitedFactor =
    equivalenceRatio > 1.0 ? 1 / equivalenceRatio : 1.0;

  const compEnd = calculatePolytropicCompressionEnd(
    intakePressurePa,
    intakeTemperatureK,
    compressionRatio,
    isRotary ? 1.29 : 1.32,
  );

  // Estimate peak combustion temperature (bounded physical range)
  const effectiveDeltaT = 1550 * oxygenLimitedFactor * burn.factor * clampedCombEff;
  const estimatedPeakCombustionTempK = Math.min(
    2950,
    Math.max(compEnd.temperatureK + 150, compEnd.temperatureK + effectiveDeltaT),
  );
  const carnotCeiling = Math.max(0.05, 1 - intakeTemperatureK / estimatedPeakCombustionTempK);

  const rawIndicatedEff =
    idealCycleEfficiency * diagramFactor * clampedCombEff * burn.factor * oxygenLimitedFactor;
  // Strictly cap below Carnot ceiling (physical law)
  const indicatedThermalEfficiency = Math.min(
    carnotCeiling * 0.92,
    Math.max(0, rawIndicatedEff),
  );

  const indicatedPowerWatts = fuelEnergyInputWatts * indicatedThermalEfficiency;
  const omega = calculateAngularVelocityFromRpm(Math.max(0, rpm));
  const indicatedTorqueNm = omega > 0 ? indicatedPowerWatts / omega : 0;

  // IMEP = 4π × T_indicated / Vd for 4-stroke (2π for Wankel equivalent per eccentric rev)
  const cycleFactor = isRotary ? 2 * Math.PI : 4 * Math.PI;
  const imepPa = totalDisplacementM3 > 0 ? (indicatedTorqueNm * cycleFactor) / totalDisplacementM3 : 0;

  // Approximate peak cylinder pressure (ideal ratio scaling from end-of-compression)
  const tempRatio = estimatedPeakCombustionTempK / Math.max(200, compEnd.temperatureK);
  const estimatedPeakCylinderPressurePa = Math.min(
    22_000_000,
    compEnd.pressurePa * (fuel.category === 'diesel' ? 1.35 * Math.sqrt(tempRatio) : tempRatio * 0.85),
  );

  return {
    fuelEnergyInputWatts,
    idealCycleEfficiency,
    burnQualityFactor: burn.factor,
    indicatedThermalEfficiency,
    indicatedPowerWatts,
    indicatedTorqueNm,
    imepPa,
    estimatedPeakCylinderPressurePa,
    estimatedPeakCombustionTempK,
    carnotCeiling,
    assumptions: [
      isRotary
        ? 'Mean-value Wankel chamber cycle (diagram factor 0.68 accounting for higher surface-to-volume heat loss).'
        : fuel.category === 'diesel'
          ? 'Air-standard Diesel cycle approximation with cutoff ratio 1.55 and diagram factor 0.84.'
          : 'Air-standard Otto cycle approximation with diagram factor 0.80 (Heywood fuel-air cycle range).',
      `Peak combustion temperature & pressure are estimated steady-state bounds (not 3D CFD).`,
      `Indicated thermal efficiency bounded strictly below Carnot ceiling (${(carnotCeiling * 100).toFixed(1)}%).`,
    ],
  };
}
