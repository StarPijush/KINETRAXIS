import type { FrictionBreakdown } from './FrictionTypes';

/**
 * Chen–Flynn-inspired mean-value mechanical friction decomposition.
 *
 * Reference basis: Chen & Flynn (1965) / Heywood Ch. 13 typical SI & CI FMEP decomposition.
 * Pumping work is intentionally EXCLUDED here and evaluated separately in PumpingLossModel.ts
 * to guarantee zero double-counting.
 *
 * Units: Pa (N/m²).
 */
export interface FmepCoefficients {
  constantBearingPa: number;
  peakPressureFactor: number; // dimensionless multiplier of P_max
  pistonSpeedCoeffPaPerMS: number; // Pa / (m/s)
  pistonSpeedQuadCoeffPaPerM2S2: number; // Pa / (m/s)^2
  valvetrainBasePa: number;
  oilPumpBasePa: number;
  accessoryBasePa: number;
}

export const RECIPROCATING_FMEP_COEFFS: FmepCoefficients = {
  constantBearingPa: 38_000, // ~0.38 bar baseline journal bearing shear
  peakPressureFactor: 0.0045, // ~0.45% of peak cylinder pressure (Heywood ~0.004-0.006)
  pistonSpeedCoeffPaPerMS: 3_600, // hydrodynamic ring/skirt linear term
  pistonSpeedQuadCoeffPaPerM2S2: 240, // turbulent oil shear / reciprocating inertia term
  valvetrainBasePa: 18_000, // ~0.18 bar baseline per 2-4 valve head
  oilPumpBasePa: 12_000, // ~0.12 bar baseline oil pump parasitic
  accessoryBasePa: 14_000, // ~0.14 bar alternator + water pump baseline
};

export const ROTARY_FMEP_COEFFS = {
  apexSealBasePa: 52_000, // higher seal rubbing perimeter than cylindrical rings
  peakPressureFactor: 0.0052,
  eccentricSpeedCoeffPaPerKRpm: 9_800,
  eccentricSpeedQuadCoeffPaPerKRpm2: 1_150,
  bearingBasePa: 26_000,
  oilPumpBasePa: 16_000, // rotary oil injection + cooling pump load
  accessoryBasePa: 14_000,
} as const;

export function calculateFmepBreakdown(params: {
  rpm: number;
  isRotary: boolean;
  meanPistonSpeedMS: number;
  estimatedPeakCylinderPressurePa: number;
  valvesPerCylinder: number;
}): FrictionBreakdown {
  const {
    rpm,
    isRotary,
    meanPistonSpeedMS,
    estimatedPeakCylinderPressurePa,
    valvesPerCylinder,
  } = params;

  if (!Number.isFinite(rpm) || rpm < 0) {
    throw new RangeError(`rpm must be finite and non-negative (got ${rpm}).`);
  }
  const peakP = Math.max(0, estimatedPeakCylinderPressurePa);
  const kRpm = rpm / 1000;

  if (rpm === 0) {
    return {
      pistonRingPa: 0,
      bearingPa: 0,
      valvetrainPa: 0,
      oilPumpPa: 0,
      accessoryPa: 0,
      totalFmepPa: 0,
      confidence: 'ESTIMATED_MODEL',
      referenceNote: 'Zero rotational speed yields zero dynamic FMEP.',
    };
  }

  if (isRotary) {
    const apexSealPa =
      ROTARY_FMEP_COEFFS.apexSealBasePa +
      ROTARY_FMEP_COEFFS.peakPressureFactor * peakP +
      ROTARY_FMEP_COEFFS.eccentricSpeedCoeffPaPerKRpm * kRpm +
      ROTARY_FMEP_COEFFS.eccentricSpeedQuadCoeffPaPerKRpm2 * kRpm * kRpm;
    const bearingPa = ROTARY_FMEP_COEFFS.bearingBasePa + 2_200 * kRpm;
    const oilPumpPa = ROTARY_FMEP_COEFFS.oilPumpBasePa + 2_400 * kRpm;
    const accessoryPa = ROTARY_FMEP_COEFFS.accessoryBasePa + 1_100 * kRpm;
    const totalFmepPa = apexSealPa + bearingPa + oilPumpPa + accessoryPa;
    return {
      pistonRingPa: apexSealPa,
      bearingPa,
      valvetrainPa: 0,
      oilPumpPa,
      accessoryPa,
      totalFmepPa,
      confidence: 'ESTIMATED_APPROXIMATE',
      referenceNote:
        'Wankel apex-seal & eccentric bearing correlation (estimated approximate; no reciprocating valvetrain).',
    };
  }

  const up = Math.max(0, meanPistonSpeedMS);
  const valveFactor = Math.max(0.7, valvesPerCylinder / 4);

  const pistonRingPa =
    RECIPROCATING_FMEP_COEFFS.peakPressureFactor * peakP +
    RECIPROCATING_FMEP_COEFFS.pistonSpeedCoeffPaPerMS * up +
    RECIPROCATING_FMEP_COEFFS.pistonSpeedQuadCoeffPaPerM2S2 * up * up * 0.65;

  const bearingPa =
    RECIPROCATING_FMEP_COEFFS.constantBearingPa +
    RECIPROCATING_FMEP_COEFFS.pistonSpeedQuadCoeffPaPerM2S2 * up * up * 0.25;

  // Valvetrain rubbing decreases slightly at high RPM due to hydrodynamic wedge (Heywood Ch. 13)
  const valvetrainPa =
    RECIPROCATING_FMEP_COEFFS.valvetrainBasePa * valveFactor * (1 / (1 + 0.08 * kRpm)) +
    950 * kRpm;

  const oilPumpPa = RECIPROCATING_FMEP_COEFFS.oilPumpBasePa + 2_000 * kRpm + 260 * kRpm * kRpm;
  const accessoryPa = RECIPROCATING_FMEP_COEFFS.accessoryBasePa + 1_050 * kRpm;

  const totalFmepPa = pistonRingPa + bearingPa + valvetrainPa + oilPumpPa + accessoryPa;

  return {
    pistonRingPa,
    bearingPa,
    valvetrainPa,
    oilPumpPa,
    accessoryPa,
    totalFmepPa,
    confidence: 'ESTIMATED_MODEL',
    referenceNote:
      'Chen–Flynn-inspired mean-value decomposition (Heywood Ch. 13). Excludes gas-exchange pumping (PMEP).',
  };
}
