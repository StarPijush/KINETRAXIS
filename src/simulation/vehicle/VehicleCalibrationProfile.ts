import { STANDARD_GRAVITY_MS2 } from '../../engineering/core/units';
import { assertFiniteNonNegative, assertFinitePositive } from '../core/SimulationTypes';
import { getTyreParametersById } from '../tyres/TyreParameters';
import { validateVehicleConfig } from './VehicleConfig';
import type {
  AxleSuspensionConfig,
  DrivenAxleLayout,
  SuspensionLayout,
  VehicleConfig,
  WheelCornerConfig,
} from './VehicleTypes';

export type CalibrationProvenance = 'existing_baseline' | 'estimated' | 'derived_variant';

export interface VehicleCalibrationProfile {
  readonly id: string;
  readonly name: string;
  readonly provenance: CalibrationProvenance;
  readonly provenanceNote: string;
  readonly drivenLayout: DrivenAxleLayout;
  readonly chassis: {
    readonly massKg: number;
    readonly lengthM: number;
    readonly widthM: number;
    readonly heightM: number;
    readonly wheelbaseM: number;
    readonly frontTrackWidthM: number;
    readonly rearTrackWidthM: number;
    /** Target static front axle weight fraction (0.25..0.75). Determines CoM X offset cleanly. */
    readonly frontWeightFraction: number;
    readonly nominalComHeightM: number;
    readonly ixxKgM2: number;
    readonly iyyKgM2: number;
    readonly izzKgM2: number;
  };
  readonly suspension: {
    readonly mountZBodyM: number;
    readonly front: AxleSuspensionConfig;
    readonly rear: AxleSuspensionConfig;
  };
  readonly tyres: {
    readonly frontRadiusM: number;
    readonly rearRadiusM: number;
    readonly frontWidthM: number;
    readonly rearWidthM: number;
    readonly frontInertiaKgM2: number;
    readonly rearInertiaKgM2: number;
    readonly frontTyreParameterId: string;
    readonly rearTyreParameterId: string;
    readonly bearingDragNm: number;
    readonly viscousDragNmSPerRad: number;
  };
  readonly steering: {
    readonly maxSteerAngleRad: number;
    readonly maxInnerWheelAngleRad: number;
    readonly steerRateRadS: number;
    readonly useAckermann: boolean;
    readonly selfCenteringRateRadS: number;
    readonly speedSensitiveStartMS: number;
    readonly speedSensitiveHalfSpeedMS: number;
    readonly minSpeedSteerScale: number;
    readonly steeringRatio: number;
    readonly rackTravelMPerRad: number;
    readonly casterTrailM: number;
  };
  readonly brakes: {
    readonly maxTotalBrakeTorqueNm: number;
    readonly frontBias: number;
    readonly maxHandbrakeTorquePerWheelNm: number;
  };
}

/**
 * Validates a VehicleCalibrationProfile for physical plausibility before
 * building a runtime VehicleConfig. Rejects NaN, impossible weight splits,
 * negative stiffness, inverted track/wheelbase, or unknown tyre compounds.
 */
export function validateVehicleCalibrationProfile(profile: VehicleCalibrationProfile): void {
  if (!profile || typeof profile !== 'object') {
    throw new RangeError('VehicleCalibrationProfile must be an object.');
  }
  if (!profile.id || typeof profile.id !== 'string') {
    throw new RangeError('VehicleCalibrationProfile.id must be a non-empty string.');
  }
  assertFinitePositive(profile.chassis.massKg, `${profile.id}.chassis.massKg`);
  assertFinitePositive(profile.chassis.lengthM, `${profile.id}.chassis.lengthM`);
  assertFinitePositive(profile.chassis.widthM, `${profile.id}.chassis.widthM`);
  assertFinitePositive(profile.chassis.heightM, `${profile.id}.chassis.heightM`);
  assertFinitePositive(profile.chassis.wheelbaseM, `${profile.id}.chassis.wheelbaseM`);
  assertFinitePositive(profile.chassis.frontTrackWidthM, `${profile.id}.chassis.frontTrackWidthM`);
  assertFinitePositive(profile.chassis.rearTrackWidthM, `${profile.id}.chassis.rearTrackWidthM`);
  assertFinitePositive(profile.chassis.nominalComHeightM, `${profile.id}.chassis.nominalComHeightM`);

  if (profile.chassis.wheelbaseM >= profile.chassis.lengthM) {
    throw new RangeError(
      `${profile.id}.chassis.wheelbaseM (${profile.chassis.wheelbaseM}) must be < lengthM (${profile.chassis.lengthM}).`,
    );
  }
  if (
    !Number.isFinite(profile.chassis.frontWeightFraction) ||
    profile.chassis.frontWeightFraction < 0.25 ||
    profile.chassis.frontWeightFraction > 0.75
  ) {
    throw new RangeError(
      `${profile.id}.chassis.frontWeightFraction (${profile.chassis.frontWeightFraction}) must lie in [0.25, 0.75].`,
    );
  }
  assertFinitePositive(profile.chassis.ixxKgM2, `${profile.id}.chassis.ixxKgM2`);
  assertFinitePositive(profile.chassis.iyyKgM2, `${profile.id}.chassis.iyyKgM2`);
  assertFinitePositive(profile.chassis.izzKgM2, `${profile.id}.chassis.izzKgM2`);

  assertFinitePositive(profile.tyres.frontRadiusM, `${profile.id}.tyres.frontRadiusM`);
  assertFinitePositive(profile.tyres.rearRadiusM, `${profile.id}.tyres.rearRadiusM`);
  assertFinitePositive(profile.tyres.frontWidthM, `${profile.id}.tyres.frontWidthM`);
  assertFinitePositive(profile.tyres.rearWidthM, `${profile.id}.tyres.rearWidthM`);
  assertFinitePositive(profile.tyres.frontInertiaKgM2, `${profile.id}.tyres.frontInertiaKgM2`);
  assertFinitePositive(profile.tyres.rearInertiaKgM2, `${profile.id}.tyres.rearInertiaKgM2`);
  assertFiniteNonNegative(profile.tyres.bearingDragNm, `${profile.id}.tyres.bearingDragNm`);
  assertFiniteNonNegative(
    profile.tyres.viscousDragNmSPerRad,
    `${profile.id}.tyres.viscousDragNmSPerRad`,
  );

  // Validates tyre parameter IDs exist
  getTyreParametersById(profile.tyres.frontTyreParameterId);
  getTyreParametersById(profile.tyres.rearTyreParameterId);

  assertFinitePositive(profile.brakes.maxTotalBrakeTorqueNm, `${profile.id}.brakes.maxTotalBrakeTorqueNm`);
  if (!Number.isFinite(profile.brakes.frontBias) || profile.brakes.frontBias < 0.2 || profile.brakes.frontBias > 0.9) {
    throw new RangeError(`${profile.id}.brakes.frontBias must lie in [0.2, 0.9].`);
  }
  assertFiniteNonNegative(
    profile.brakes.maxHandbrakeTorquePerWheelNm,
    `${profile.id}.brakes.maxHandbrakeTorquePerWheelNm`,
  );

  const checkAxle = (label: string, s: AxleSuspensionConfig) => {
    assertFinitePositive(s.springStiffnessNM, `${label}.springStiffnessNM`);
    assertFiniteNonNegative(s.bumpDampingNSM, `${label}.bumpDampingNSM`);
    assertFiniteNonNegative(s.reboundDampingNSM, `${label}.reboundDampingNSM`);
    assertFinitePositive(s.restLengthM, `${label}.restLengthM`);
    assertFinitePositive(s.maxCompressionM, `${label}.maxCompressionM`);
    if (s.maxCompressionM >= s.restLengthM) {
      throw new RangeError(`${label}.maxCompressionM must be < restLengthM.`);
    }
    if (s.antiRollBarStiffnessNM !== undefined) {
      assertFiniteNonNegative(s.antiRollBarStiffnessNM, `${label}.antiRollBarStiffnessNM`);
    }
  };
  checkAxle(`${profile.id}.suspension.front`, profile.suspension.front);
  checkAxle(`${profile.id}.suspension.rear`, profile.suspension.rear);
}

/**
 * Converts a validated VehicleCalibrationProfile into a runtime VehicleConfig
 * ready for SimulationWorld / VehicleDynamicsSystem.
 */
export function buildVehicleConfigFromProfile(
  profile: VehicleCalibrationProfile,
  options?: {
    groundHeightM?: number;
    groundFrictionCoefficient?: number;
    drivenLayoutOverride?: DrivenAxleLayout;
  },
): VehicleConfig {
  validateVehicleCalibrationProfile(profile);

  const drivenLayout = options?.drivenLayoutOverride ?? profile.drivenLayout;
  const wheelbaseM = profile.chassis.wheelbaseM;
  // Static equilibrium: frontWeightFraction = |rearX| / L = (L/2 + comOffsetX) / L
  //   => comOffsetX = (frontWeightFraction - 0.5) * L
  const comOffsetX = (profile.chassis.frontWeightFraction - 0.5) * wheelbaseM;
  const frontAxleXBody = wheelbaseM * 0.5 - comOffsetX;
  const rearAxleXBody = -wheelbaseM * 0.5 - comOffsetX;

  const makeCorner = (
    index: 0 | 1 | 2 | 3,
    corner: 'FL' | 'FR' | 'RL' | 'RR',
    isFront: boolean,
    isLeft: boolean,
  ): WheelCornerConfig => {
    const isDriven =
      drivenLayout === 'AWD' ||
      (drivenLayout === 'FWD' && isFront) ||
      (drivenLayout === 'RWD' && !isFront);
    const halfTrack =
      (isFront ? profile.chassis.frontTrackWidthM : profile.chassis.rearTrackWidthM) * 0.5;
    return {
      index,
      corner,
      isFront,
      isLeft,
      isSteerable: isFront,
      isDriven,
      isHandbrake: !isFront,
      mountPositionBodyM: {
        x: isFront ? frontAxleXBody : rearAxleXBody,
        y: isLeft ? halfTrack : -halfTrack,
        z: profile.suspension.mountZBodyM,
      },
      radiusM: isFront ? profile.tyres.frontRadiusM : profile.tyres.rearRadiusM,
      widthM: isFront ? profile.tyres.frontWidthM : profile.tyres.rearWidthM,
      rotationalInertiaKgM2: isFront
        ? profile.tyres.frontInertiaKgM2
        : profile.tyres.rearInertiaKgM2,
      bearingDragNm: profile.tyres.bearingDragNm,
      viscousDragNmSPerRad: profile.tyres.viscousDragNmSPerRad,
      suspension: isFront ? profile.suspension.front : profile.suspension.rear,
      tyreParameterId: isFront
        ? profile.tyres.frontTyreParameterId
        : profile.tyres.rearTyreParameterId,
    };
  };

  const cfg: VehicleConfig = {
    id: profile.id,
    name: profile.name,
    provenanceNote: profile.provenanceNote,
    gravityMS2: STANDARD_GRAVITY_MS2,
    drivenLayout,
    chassis: {
      massKg: profile.chassis.massKg,
      lengthM: profile.chassis.lengthM,
      widthM: profile.chassis.widthM,
      heightM: profile.chassis.heightM,
      wheelbaseM,
      frontTrackWidthM: profile.chassis.frontTrackWidthM,
      rearTrackWidthM: profile.chassis.rearTrackWidthM,
      centerOfMassOffsetM: { x: comOffsetX, y: 0, z: 0 },
      nominalComHeightM: profile.chassis.nominalComHeightM,
      inertiaKgM2: {
        ixxKgM2: profile.chassis.ixxKgM2,
        iyyKgM2: profile.chassis.iyyKgM2,
        izzKgM2: profile.chassis.izzKgM2,
      },
    },
    wheels: [
      makeCorner(0, 'FL', true, true),
      makeCorner(1, 'FR', true, false),
      makeCorner(2, 'RL', false, true),
      makeCorner(3, 'RR', false, false),
    ],
    steering: { ...profile.steering },
    brakes: { ...profile.brakes },
    ground: {
      heightM: options?.groundHeightM ?? 0,
      frictionCoefficient: options?.groundFrictionCoefficient ?? 1.0,
    },
  };

  validateVehicleConfig(cfg);
  return cfg;
}

const KX01_FRONT_SUSPENSION: AxleSuspensionConfig = Object.freeze({
  springStiffnessNM: 34_000,
  bumpDampingNSM: 3_550,
  reboundDampingNSM: 4_500,
  restLengthM: 0.36,
  maxCompressionM: 0.16,
  maxExtensionM: 0.10,
  staticPreloadN: 0,
  bumpStopStartRatio: 0.80,
  bumpStopStiffnessNM: 120_000,
  bumpStopDampingNSM: 2_500,
  layout: 'double_wishbone' as SuspensionLayout,
  antiRollBarStiffnessNM: 18_000,
  unsprungMassKg: 34,
});

const KX01_REAR_SUSPENSION: AxleSuspensionConfig = Object.freeze({
  springStiffnessNM: 38_000,
  bumpDampingNSM: 3_900,
  reboundDampingNSM: 4_950,
  restLengthM: 0.36,
  maxCompressionM: 0.16,
  maxExtensionM: 0.10,
  staticPreloadN: 0,
  bumpStopStartRatio: 0.80,
  bumpStopStiffnessNM: 130_000,
  bumpStopDampingNSM: 2_700,
  layout: 'multi_link' as SuspensionLayout,
  antiRollBarStiffnessNM: 14_000,
  unsprungMassKg: 36,
});

/**
 * Authoritative KX-01 Roadster baseline calibration profile (exact match to
 * Phase 4–6.0 parameters, 47.98% front / 52.02% rear static weight distribution).
 */
export const KX01_BASELINE_PROFILE: VehicleCalibrationProfile = Object.freeze({
  id: 'KX-01',
  name: 'KX-01 Test Vehicle',
  provenance: 'existing_baseline',
  provenanceNote:
    'Configurable fictional engineering test vehicle (SI units, ISO 8855). Matches Phase 4–6.0 KX-01 geometry and suspension estimates.',
  drivenLayout: 'RWD',
  chassis: Object.freeze({
    massKg: 1_280,
    lengthM: 4.18,
    widthM: 1.88,
    heightM: 1.26,
    wheelbaseM: 2.47,
    frontTrackWidthM: 1.66,
    rearTrackWidthM: 1.66,
    frontWeightFraction: (2.47 * 0.5 - 0.05) / 2.47, // exact comOffsetX = -0.05 m (~48.0% F / 52.0% R)
    nominalComHeightM: 0.51,
    ixxKgM2: 460,
    iyyKgM2: 1_950,
    izzKgM2: 2_120,
  }),
  suspension: Object.freeze({
    mountZBodyM: 0.08,
    front: KX01_FRONT_SUSPENSION,
    rear: KX01_REAR_SUSPENSION,
  }),
  tyres: Object.freeze({
    frontRadiusM: 0.317,
    rearRadiusM: 0.317,
    frontWidthM: 0.225,
    rearWidthM: 0.245,
    frontInertiaKgM2: 1.25,
    rearInertiaKgM2: 1.38,
    frontTyreParameterId: 'kx01_summer_225_45r17',
    rearTyreParameterId: 'kx01_summer_225_45r17',
    bearingDragNm: 2.5,
    viscousDragNmSPerRad: 0.06,
  }),
  steering: Object.freeze({
    maxSteerAngleRad: (32 * Math.PI) / 180,
    maxInnerWheelAngleRad: (40 * Math.PI) / 180,
    steerRateRadS: 2.2,
    useAckermann: true,
    selfCenteringRateRadS: 1.8,
    speedSensitiveStartMS: 4.0,
    speedSensitiveHalfSpeedMS: 8.0,
    minSpeedSteerScale: 0.25,
    steeringRatio: 14.5,
    rackTravelMPerRad: 0.095,
    casterTrailM: 0.028,
  }),
  brakes: Object.freeze({
    maxTotalBrakeTorqueNm: 6_800,
    frontBias: 0.64,
    maxHandbrakeTorquePerWheelNm: 1_200,
  }),
});

/**
 * Derived front-heavy calibration variant (59% F / 41% R, stiffer front ARB)
 * used to verify that understeer emerges strictly from physical parameters.
 */
export const KX01_FRONT_HEAVY_PROFILE: VehicleCalibrationProfile = Object.freeze({
  ...KX01_BASELINE_PROFILE,
  id: 'KX-01-FH',
  name: 'KX-01 Front-Heavy Calibration',
  provenance: 'derived_variant',
  provenanceNote:
    'Estimated comparative variant (59% front / 41% rear weight distribution, +front ARB) derived from KX-01 baseline.',
  chassis: Object.freeze({
    ...KX01_BASELINE_PROFILE.chassis,
    frontWeightFraction: 0.59,
  }),
  suspension: Object.freeze({
    mountZBodyM: 0.08,
    front: Object.freeze({
      ...KX01_FRONT_SUSPENSION,
      springStiffnessNM: 41_000,
      bumpDampingNSM: 4_100,
      reboundDampingNSM: 5_200,
      antiRollBarStiffnessNM: 26_000,
    }),
    rear: Object.freeze({
      ...KX01_REAR_SUSPENSION,
      springStiffnessNM: 30_000,
      bumpDampingNSM: 3_200,
      reboundDampingNSM: 4_000,
      antiRollBarStiffnessNM: 9_000,
    }),
  }),
  brakes: Object.freeze({
    ...KX01_BASELINE_PROFILE.brakes,
    frontBias: 0.70,
  }),
});

/**
 * Derived rear-heavy calibration variant (39% F / 61% R, stiffer rear ARB)
 * used to verify that oversteer tendency emerges strictly from physical parameters.
 */
export const KX01_REAR_HEAVY_PROFILE: VehicleCalibrationProfile = Object.freeze({
  ...KX01_BASELINE_PROFILE,
  id: 'KX-01-RH',
  name: 'KX-01 Rear-Heavy Calibration',
  provenance: 'derived_variant',
  provenanceNote:
    'Estimated comparative variant (39% front / 61% rear weight distribution, +rear ARB) derived from KX-01 baseline.',
  chassis: Object.freeze({
    ...KX01_BASELINE_PROFILE.chassis,
    frontWeightFraction: 0.39,
  }),
  suspension: Object.freeze({
    mountZBodyM: 0.08,
    front: Object.freeze({
      ...KX01_FRONT_SUSPENSION,
      springStiffnessNM: 28_000,
      bumpDampingNSM: 3_100,
      reboundDampingNSM: 3_900,
      antiRollBarStiffnessNM: 10_000,
    }),
    rear: Object.freeze({
      ...KX01_REAR_SUSPENSION,
      springStiffnessNM: 46_000,
      bumpDampingNSM: 4_500,
      reboundDampingNSM: 5_700,
      antiRollBarStiffnessNM: 24_000,
    }),
  }),
  brakes: Object.freeze({
    ...KX01_BASELINE_PROFILE.brakes,
    frontBias: 0.56,
  }),
});

export const VEHICLE_CALIBRATION_PROFILES: Readonly<Record<string, VehicleCalibrationProfile>> =
  Object.freeze({
    'KX-01': KX01_BASELINE_PROFILE,
    'KX-01-FH': KX01_FRONT_HEAVY_PROFILE,
    'KX-01-RH': KX01_REAR_HEAVY_PROFILE,
  });

export function getVehicleCalibrationProfile(id: string): VehicleCalibrationProfile {
  const profile = VEHICLE_CALIBRATION_PROFILES[id];
  if (!profile) {
    throw new RangeError(`Unknown VehicleCalibrationProfile id: "${id}".`);
  }
  return profile;
}
