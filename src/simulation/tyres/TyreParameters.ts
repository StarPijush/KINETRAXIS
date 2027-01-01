import type { Vec3 } from '../dynamics/CoordinateTransforms';

export type TyreCompound = 'soft' | 'medium' | 'hard' | 'all_season' | 'winter';

export interface TyreParameters {
  readonly id: string;
  readonly label: string;
  /** Explicit provenance notice. */
  readonly confidence: 'ESTIMATED_APPROXIMATE';
  /** Peak dry nominal tyre friction coefficient μ_tyre (dimensionless). */
  readonly peakFriction: number;
  /** Reference normal load for load-sensitivity scaling (N). */
  readonly nominalLoadN: number;
  /** Friction reduction fraction per +nominalLoadN (dimensionless, >= 0). */
  readonly loadSensitivity: number;
  /** Simplified Magic-Formula-inspired longitudinal stiffness factor B_x. */
  readonly longStiffnessB: number;
  /** Longitudinal shape factor C_x (typically 1.3..1.7). */
  readonly longShapeC: number;
  /** Simplified Magic-Formula-inspired lateral stiffness factor B_y. */
  readonly latStiffnessB: number;
  /** Lateral shape factor C_y (typically 1.2..1.6). */
  readonly latShapeC: number;
  /** Rolling resistance coefficient C_rr (dimensionless). */
  readonly rollingResistanceCoeff: number;
  /** Low-speed slip denominator floor (m/s) preventing division near zero. */
  readonly lowSpeedFloorMS: number;
  /** Maximum clamped slip ratio magnitude (prevents unbounded numerical values). */
  readonly maxSlipRatio: number;
  /** Optional Phase 6.0 carcass & compound parameters. */
  readonly widthMm?: number;
  readonly aspectRatio?: number;
  readonly rimDiameterIn?: number;
  readonly nominalPressureBar?: number;
  readonly compound?: TyreCompound;
  readonly optimalTempC?: number;
  readonly tempWindowC?: number;
  readonly relaxationLengthM?: number;
}

const TYRE_CATALOG: Record<string, TyreParameters> = {
  kx01_summer_225_45r17: Object.freeze({
    id: 'kx01_summer_225_45r17',
    label: 'KX-01 Summer 225/45R17 (Estimated Approximate)',
    confidence: 'ESTIMATED_APPROXIMATE',
    peakFriction: 1.05,
    nominalLoadN: 3_200,
    loadSensitivity: 0.08,
    longStiffnessB: 10.5,
    longShapeC: 1.55,
    latStiffnessB: 8.5,
    latShapeC: 1.38,
    rollingResistanceCoeff: 0.012,
    lowSpeedFloorMS: 1.5,
    maxSlipRatio: 2.0,
    widthMm: 225,
    aspectRatio: 45,
    rimDiameterIn: 17,
    nominalPressureBar: 2.3,
    compound: 'medium',
    optimalTempC: 82,
    tempWindowC: 65,
    relaxationLengthM: 0.32,
  }),
  kx01_touring_all_season: Object.freeze({
    id: 'kx01_touring_all_season',
    label: 'Touring All-Season (Estimated Approximate)',
    confidence: 'ESTIMATED_APPROXIMATE',
    peakFriction: 0.88,
    nominalLoadN: 3_200,
    loadSensitivity: 0.07,
    longStiffnessB: 9.0,
    longShapeC: 1.5,
    latStiffnessB: 7.4,
    latShapeC: 1.35,
    rollingResistanceCoeff: 0.014,
    lowSpeedFloorMS: 1.1,
    maxSlipRatio: 2.0,
    widthMm: 215,
    aspectRatio: 50,
    rimDiameterIn: 17,
    nominalPressureBar: 2.2,
    compound: 'all_season',
    optimalTempC: 65,
    tempWindowC: 75,
    relaxationLengthM: 0.38,
  }),
};

export function getTyreParametersById(id: string): TyreParameters {
  const params = TYRE_CATALOG[id];
  if (!params) {
    throw new RangeError(`Unknown tyre parameter profile "${id}".`);
  }
  return params;
}

export function listTyreParameterIds(): readonly string[] {
  return Object.keys(TYRE_CATALOG);
}

export interface TyreState {
  slipRatio: number;
  slipAngleRad: number;
  localLongVelocityMS: number;
  localLatVelocityMS: number;
  normalLoadN: number;
  effectiveFrictionMu: number;
  longitudinalForceN: number;
  lateralForceN: number;
  rollingResistanceN: number;
  reactionTorqueNm: number;
  frictionUtilization: number;
  combinedLimitApplied: boolean;
  /** World-space tyre force vector applied at the contact patch (N). */
  forceWorldN: Vec3;
  // Phase 6.0 tyre slip power, aquaplaning, camber & state telemetry
  slipPowerW?: number;
  aquaplaningFactor?: number;
  camberAngleRad?: number;
  toeAngleRad?: number;
  temperatureC?: number;
  wear?: number;
  pressureBar?: number;
  punctured?: boolean;
  // Phase 6.2 tyre relaxation-length transient state
  targetSlipRatio?: number;
  targetSlipAngleRad?: number;
  targetLongForceN?: number;
  targetLatForceN?: number;
  relaxedSlipRatio?: number;
  relaxedSlipAngleRad?: number;
  relaxedLongForceN?: number;
  relaxedLatForceN?: number;
  relaxationLengthM?: number;
}
