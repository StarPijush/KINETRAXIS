import {
  calculateClearanceVolumeFromCR,
  calculateCompressionRatio,
  calculateCylinderDisplacement,
} from '../../vehicle/calculations/engineCalculations';
import type { EngineBlueprint } from './ThermodynamicTypes';

export interface CompressionGeometryResult {
  sweptPerChamberM3: number;
  clearancePerChamberM3: number;
  totalDisplacementM3: number;
  compressionRatio: number;
  geometryNote: string;
}

/**
 * Architecture-aware displacement & compression geometry.
 * - Reciprocating 4-stroke: Vd_cyl = (π/4) × B² × S
 * - Twin-rotor Wankel: V_chamber ≈ 3√3 × R × e × W (single face equivalent per eccentric shaft rev)
 */
export function computeCompressionGeometry(blueprint: EngineBlueprint): CompressionGeometryResult {
  if (!Number.isInteger(blueprint.cylinderOrRotorCount) || blueprint.cylinderOrRotorCount <= 0) {
    throw new RangeError('cylinderOrRotorCount must be a positive integer.');
  }
  if (!Number.isFinite(blueprint.compressionRatio) || blueprint.compressionRatio <= 1.05) {
    throw new RangeError(
      `compressionRatio must exceed 1.05 (got ${blueprint.compressionRatio}).`,
    );
  }

  let sweptPerChamberM3: number;
  let geometryNote: string;

  if (blueprint.isRotary) {
    const widthM = blueprint.rotaryHousingWidthM ?? 0.08;
    if (!Number.isFinite(blueprint.boreM) || blueprint.boreM <= 0) {
      throw new RangeError('Rotary generating radius (boreM) must be positive.');
    }
    if (!Number.isFinite(blueprint.strokeM) || blueprint.strokeM <= 0) {
      throw new RangeError('Rotary eccentricity (strokeM) must be positive.');
    }
    if (!Number.isFinite(widthM) || widthM <= 0) {
      throw new RangeError('Rotary housing width must be positive.');
    }
    sweptPerChamberM3 = 3 * Math.sqrt(3) * blueprint.boreM * blueprint.strokeM * widthM;
    geometryNote = 'Wankel epitrochoid single-chamber swept volume (3√3·R·e·W).';
  } else {
    sweptPerChamberM3 = calculateCylinderDisplacement(blueprint.boreM, blueprint.strokeM);
    geometryNote = 'Reciprocating 4-stroke cylinder swept volume (π/4·B²·S).';
  }

  const clearancePerChamberM3 =
    blueprint.clearanceVolumeOverrideM3 !== undefined
      ? blueprint.clearanceVolumeOverrideM3
      : calculateClearanceVolumeFromCR(sweptPerChamberM3, blueprint.compressionRatio);

  if (!Number.isFinite(clearancePerChamberM3) || clearancePerChamberM3 <= 0) {
    throw new RangeError('clearanceVolumePerChamberM3 must be finite and positive.');
  }

  const compressionRatio = calculateCompressionRatio(sweptPerChamberM3, clearancePerChamberM3);
  const totalDisplacementM3 = sweptPerChamberM3 * blueprint.cylinderOrRotorCount;

  return {
    sweptPerChamberM3,
    clearancePerChamberM3,
    totalDisplacementM3,
    compressionRatio,
    geometryNote,
  };
}

/**
 * Ideal air-standard Otto cycle efficiency: η_otto = 1 - 1 / CR^(γ - 1)
 */
export function calculateIdealOttoEfficiency(compressionRatio: number, gamma = 1.35): number {
  if (!Number.isFinite(compressionRatio) || compressionRatio <= 1) {
    throw new RangeError(`compressionRatio must be > 1 (got ${compressionRatio}).`);
  }
  if (!Number.isFinite(gamma) || gamma <= 1.01) {
    throw new RangeError(`gamma must be > 1.01 (got ${gamma}).`);
  }
  return 1 - 1 / Math.pow(compressionRatio, gamma - 1);
}

/**
 * Ideal air-standard Diesel cycle efficiency (cutoff ratio r_c >= 1).
 */
export function calculateIdealDieselEfficiency(
  compressionRatio: number,
  cutoffRatio: number,
  gamma = 1.37,
): number {
  if (compressionRatio <= 1 || cutoffRatio < 1 || gamma <= 1.01) {
    throw new RangeError('Invalid Diesel cycle parameters.');
  }
  if (cutoffRatio === 1) {
    return calculateIdealOttoEfficiency(compressionRatio, gamma);
  }
  const factor = (Math.pow(cutoffRatio, gamma) - 1) / (gamma * (cutoffRatio - 1));
  return 1 - factor / Math.pow(compressionRatio, gamma - 1);
}

/**
 * Polytropic end-of-compression pressure & temperature (before combustion).
 */
export function calculatePolytropicCompressionEnd(
  intakePressurePa: number,
  intakeTempK: number,
  compressionRatio: number,
  polytropicIndex = 1.32,
): { pressurePa: number; temperatureK: number } {
  return {
    pressurePa: intakePressurePa * Math.pow(compressionRatio, polytropicIndex),
    temperatureK: intakeTempK * Math.pow(compressionRatio, polytropicIndex - 1),
  };
}
