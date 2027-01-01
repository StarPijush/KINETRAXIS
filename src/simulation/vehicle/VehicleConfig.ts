import { STANDARD_GRAVITY_MS2 } from '../../engineering/core/units';
import { assertFiniteNonNegative, assertFinitePositive } from '../core/SimulationTypes';
import { validatePrincipalInertia } from '../dynamics/InertiaTensor';
import { getTyreParametersById } from '../tyres/TyreParameters';
import type {
  AxleSuspensionConfig,
  DrivenAxleLayout,
  VehicleConfig,
  WheelCornerConfig,
} from './VehicleTypes';

/**
 * Validates a VehicleConfig strictly, rejecting physically impossible or
 * numerically unstable definitions with descriptive RangeErrors.
 */
export function validateVehicleConfig(config: VehicleConfig): void {
  if (!config || typeof config !== 'object') {
    throw new RangeError('VehicleConfig must be an object.');
  }
  if (!config.id || typeof config.id !== 'string') {
    throw new RangeError('VehicleConfig.id must be a non-empty string.');
  }
  assertFiniteNonNegative(config.gravityMS2, 'vehicle.gravityMS2');

  const c = config.chassis;
  assertFinitePositive(c.massKg, 'chassis.massKg');
  assertFinitePositive(c.lengthM, 'chassis.lengthM');
  assertFinitePositive(c.widthM, 'chassis.widthM');
  assertFinitePositive(c.heightM, 'chassis.heightM');
  assertFinitePositive(c.wheelbaseM, 'chassis.wheelbaseM');
  assertFinitePositive(c.frontTrackWidthM, 'chassis.frontTrackWidthM');
  assertFinitePositive(c.rearTrackWidthM, 'chassis.rearTrackWidthM');
  assertFinitePositive(c.nominalComHeightM, 'chassis.nominalComHeightM');
  validatePrincipalInertia(c.inertiaKgM2);

  if (
    !Number.isFinite(c.centerOfMassOffsetM.x) ||
    !Number.isFinite(c.centerOfMassOffsetM.y) ||
    !Number.isFinite(c.centerOfMassOffsetM.z)
  ) {
    throw new RangeError('chassis.centerOfMassOffsetM must be finite.');
  }

  if (Math.abs(c.centerOfMassOffsetM.x) >= c.wheelbaseM * 0.49) {
    throw new RangeError(
      `chassis.centerOfMassOffsetM.x (${c.centerOfMassOffsetM.x}) must lie strictly inside wheelbase.`,
    );
  }

  if (!Array.isArray(config.wheels) || config.wheels.length !== 4) {
    throw new RangeError('VehicleConfig must define exactly 4 wheel corners.');
  }

  let drivenCount = 0;
  for (let i = 0; i < 4; i += 1) {
    const w = config.wheels[i];
    if (w.index !== i) {
      throw new RangeError(`Wheel index mismatch at slot ${i}: got ${w.index}.`);
    }
    assertFinitePositive(w.radiusM, `wheels[${i}].radiusM`);
    assertFinitePositive(w.widthM, `wheels[${i}].widthM`);
    assertFinitePositive(w.rotationalInertiaKgM2, `wheels[${i}].rotationalInertiaKgM2`);
    assertFiniteNonNegative(w.bearingDragNm, `wheels[${i}].bearingDragNm`);
    assertFiniteNonNegative(w.viscousDragNmSPerRad, `wheels[${i}].viscousDragNmSPerRad`);
    if (
      !Number.isFinite(w.mountPositionBodyM.x) ||
      !Number.isFinite(w.mountPositionBodyM.y) ||
      !Number.isFinite(w.mountPositionBodyM.z)
    ) {
      throw new RangeError(`wheels[${i}].mountPositionBodyM must be finite.`);
    }

    const s = w.suspension;
    assertFinitePositive(s.springStiffnessNM, `wheels[${i}].suspension.springStiffnessNM`);
    assertFiniteNonNegative(s.bumpDampingNSM, `wheels[${i}].suspension.bumpDampingNSM`);
    assertFiniteNonNegative(s.reboundDampingNSM, `wheels[${i}].suspension.reboundDampingNSM`);
    assertFinitePositive(s.restLengthM, `wheels[${i}].suspension.restLengthM`);
    assertFinitePositive(s.maxCompressionM, `wheels[${i}].suspension.maxCompressionM`);
    assertFiniteNonNegative(s.maxExtensionM, `wheels[${i}].suspension.maxExtensionM`);
    assertFiniteNonNegative(s.staticPreloadN, `wheels[${i}].suspension.staticPreloadN`);
    assertFiniteNonNegative(s.bumpStopStiffnessNM, `wheels[${i}].suspension.bumpStopStiffnessNM`);
    assertFiniteNonNegative(s.bumpStopDampingNSM, `wheels[${i}].suspension.bumpStopDampingNSM`);

    if (s.maxCompressionM >= s.restLengthM) {
      throw new RangeError(
        `wheels[${i}].suspension.maxCompressionM (${s.maxCompressionM}) must be < restLengthM (${s.restLengthM}).`,
      );
    }
    if (s.bumpStopStartRatio < 0 || s.bumpStopStartRatio > 1) {
      throw new RangeError(`wheels[${i}].suspension.bumpStopStartRatio must be in [0, 1].`);
    }

    // Throws if unknown tyreParameterId
    getTyreParametersById(w.tyreParameterId);

    if (w.isDriven) drivenCount += 1;
  }

  if (drivenCount === 0) {
    throw new RangeError('VehicleConfig must have at least one driven wheel.');
  }

  const st = config.steering;
  assertFinitePositive(st.maxSteerAngleRad, 'steering.maxSteerAngleRad');
  if (st.maxSteerAngleRad >= Math.PI / 2 - 0.1) {
    throw new RangeError('steering.maxSteerAngleRad must be < 1.47 rad.');
  }
  assertFinitePositive(st.maxInnerWheelAngleRad, 'steering.maxInnerWheelAngleRad');
  if (st.maxInnerWheelAngleRad < st.maxSteerAngleRad) {
    throw new RangeError('steering.maxInnerWheelAngleRad must be >= maxSteerAngleRad.');
  }
  assertFinitePositive(st.steerRateRadS, 'steering.steerRateRadS');
  assertFiniteNonNegative(st.selfCenteringRateRadS, 'steering.selfCenteringRateRadS');
  if (st.speedSensitiveStartMS !== undefined) {
    assertFiniteNonNegative(st.speedSensitiveStartMS, 'steering.speedSensitiveStartMS');
  }
  if (st.speedSensitiveHalfSpeedMS !== undefined) {
    assertFinitePositive(st.speedSensitiveHalfSpeedMS, 'steering.speedSensitiveHalfSpeedMS');
  }
  if (st.minSpeedSteerScale !== undefined) {
    if (
      !Number.isFinite(st.minSpeedSteerScale) ||
      st.minSpeedSteerScale <= 0 ||
      st.minSpeedSteerScale > 1
    ) {
      throw new RangeError('steering.minSpeedSteerScale must be in (0, 1].');
    }
  }

  const b = config.brakes;
  assertFinitePositive(b.maxTotalBrakeTorqueNm, 'brakes.maxTotalBrakeTorqueNm');
  if (!Number.isFinite(b.frontBias) || b.frontBias < 0 || b.frontBias > 1) {
    throw new RangeError('brakes.frontBias must be in [0, 1].');
  }
  assertFiniteNonNegative(b.maxHandbrakeTorquePerWheelNm, 'brakes.maxHandbrakeTorquePerWheelNm');

  if (!Number.isFinite(config.ground.heightM)) {
    throw new RangeError('ground.heightM must be finite.');
  }
  assertFiniteNonNegative(config.ground.frictionCoefficient, 'ground.frictionCoefficient');
}

function buildCorner(params: {
  index: 0 | 1 | 2 | 3;
  corner: 'FL' | 'FR' | 'RL' | 'RR';
  isFront: boolean;
  isLeft: boolean;
  drivenLayout: DrivenAxleLayout;
  axleXBodyM: number;
  halfTrackM: number;
  mountZBodyM: number;
  radiusM: number;
  widthM: number;
  inertiaKgM2: number;
  suspension: AxleSuspensionConfig;
  tyreParameterId: string;
}): WheelCornerConfig {
  const { drivenLayout, isFront } = params;
  const isDriven =
    drivenLayout === 'AWD' ||
    (drivenLayout === 'FWD' && isFront) ||
    (drivenLayout === 'RWD' && !isFront);
  return {
    index: params.index,
    corner: params.corner,
    isFront,
    isLeft: params.isLeft,
    isSteerable: isFront,
    isDriven,
    isHandbrake: !isFront,
    mountPositionBodyM: {
      x: params.axleXBodyM,
      y: params.isLeft ? params.halfTrackM : -params.halfTrackM,
      z: params.mountZBodyM,
    },
    radiusM: params.radiusM,
    widthM: params.widthM,
    rotationalInertiaKgM2: params.inertiaKgM2,
    bearingDragNm: 2.5,
    viscousDragNmSPerRad: 0.06,
    suspension: params.suspension,
    tyreParameterId: params.tyreParameterId,
  };
}

export interface CreateKx01VehicleOptions {
  drivenLayout?: DrivenAxleLayout;
  loadedWheelRadiusM?: number;
  groundHeightM?: number;
  groundFrictionCoefficient?: number;
  tyreParameterId?: string;
}

/**
 * Creates the baseline KX-01 configurable test vehicle definition.
 *
 * PROVENANCE: Fictional engineering test configuration — plausible SI starting
 * parameters aligned with KX-01 Roadster geometry (wheelbase 2.47 m, track 1.66 m).
 * Does NOT represent a certified production vehicle dataset.
 */
export function createKx01VehicleConfig(options?: CreateKx01VehicleOptions): VehicleConfig {
  const drivenLayout: DrivenAxleLayout = options?.drivenLayout ?? 'RWD';
  const radiusM = options?.loadedWheelRadiusM ?? 0.317; // ~225/45R17 loaded radius
  const tyreParameterId = options?.tyreParameterId ?? 'kx01_summer_225_45r17';

  const wheelbaseM = 2.47;
  const frontTrackWidthM = 1.66;
  const rearTrackWidthM = 1.66;
  // Slightly rear-biased CoM (48% front / 52% rear) relative to axle midpoint
  const comOffsetX = -0.05;
  const frontAxleXBody = wheelbaseM * 0.5 - comOffsetX; // +1.285 m forward of CoM
  const rearAxleXBody = -wheelbaseM * 0.5 - comOffsetX; // -1.185 m aft of CoM
  // Raise upper strut mount + rest length together by +0.02 m so static ride height
  // stays ~0.508 m while giving 39–42 mm of clean linear bump travel before bump stop.
  const mountZBodyM = 0.08;

  // Front corner m_s = 1280 * (1.185 / 2.47) / 2 = 307.04 kg
  //   k = 34,000 N/m -> f_n = 1.675 Hz, c_crit = 6,462.1 N·s/m
  //   bump c = 3,550 -> zeta_bump = 0.549, rebound c = 4,500 -> zeta_rebound = 0.696
  const frontSuspension: AxleSuspensionConfig = Object.freeze({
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
    layout: 'double_wishbone',
    antiRollBarStiffnessNM: 18_000,
    unsprungMassKg: 34,
  });

  // Rear corner m_s = 1280 * (1.285 / 2.47) / 2 = 332.96 kg
  //   k = 38,000 N/m -> f_n = 1.700 Hz, c_crit = 7,114.1 N·s/m
  //   bump c = 3,900 -> zeta_bump = 0.548, rebound c = 4,950 -> zeta_rebound = 0.696
  const rearSuspension: AxleSuspensionConfig = Object.freeze({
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
    layout: 'multi_link',
    antiRollBarStiffnessNM: 14_000,
    unsprungMassKg: 36,
  });

  const cfg: VehicleConfig = {
    id: 'KX-01',
    name: 'KX-01 Test Vehicle',
    provenanceNote:
      'Configurable fictional engineering test vehicle (SI units, ISO 8855). Not real production vehicle telemetry.',
    gravityMS2: STANDARD_GRAVITY_MS2,
    drivenLayout,
    chassis: {
      massKg: 1_280,
      lengthM: 4.18,
      widthM: 1.88,
      heightM: 1.26,
      wheelbaseM,
      frontTrackWidthM,
      rearTrackWidthM,
      centerOfMassOffsetM: { x: comOffsetX, y: 0, z: 0 },
      nominalComHeightM: 0.51,
      // Plausible sports coupe/roadster box-like principal inertia estimates around CoM (kg·m²)
      inertiaKgM2: {
        ixxKgM2: 460, // roll
        iyyKgM2: 1_950, // pitch
        izzKgM2: 2_120, // yaw
      },
    },
    wheels: [
      buildCorner({
        index: 0,
        corner: 'FL',
        isFront: true,
        isLeft: true,
        drivenLayout,
        axleXBodyM: frontAxleXBody,
        halfTrackM: frontTrackWidthM * 0.5,
        mountZBodyM,
        radiusM,
        widthM: 0.225,
        inertiaKgM2: 1.25,
        suspension: frontSuspension,
        tyreParameterId,
      }),
      buildCorner({
        index: 1,
        corner: 'FR',
        isFront: true,
        isLeft: false,
        drivenLayout,
        axleXBodyM: frontAxleXBody,
        halfTrackM: frontTrackWidthM * 0.5,
        mountZBodyM,
        radiusM,
        widthM: 0.225,
        inertiaKgM2: 1.25,
        suspension: frontSuspension,
        tyreParameterId,
      }),
      buildCorner({
        index: 2,
        corner: 'RL',
        isFront: false,
        isLeft: true,
        drivenLayout,
        axleXBodyM: rearAxleXBody,
        halfTrackM: rearTrackWidthM * 0.5,
        mountZBodyM,
        radiusM,
        widthM: 0.245,
        inertiaKgM2: 1.38,
        suspension: rearSuspension,
        tyreParameterId,
      }),
      buildCorner({
        index: 3,
        corner: 'RR',
        isFront: false,
        isLeft: false,
        drivenLayout,
        axleXBodyM: rearAxleXBody,
        halfTrackM: rearTrackWidthM * 0.5,
        mountZBodyM,
        radiusM,
        widthM: 0.245,
        inertiaKgM2: 1.38,
        suspension: rearSuspension,
        tyreParameterId,
      }),
    ],
    steering: {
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
    },
    brakes: {
      maxTotalBrakeTorqueNm: 6_800,
      frontBias: 0.64,
      maxHandbrakeTorquePerWheelNm: 1_200,
    },
    ground: {
      heightM: options?.groundHeightM ?? 0,
      frictionCoefficient: options?.groundFrictionCoefficient ?? 1.0,
    },
  };

  validateVehicleConfig(cfg);
  return cfg;
}

/**
 * Computes static vertical equilibrium CoM height above ground plane
 * using exact static axle weight distribution and spring stiffnesses.
 */
export function computeStaticEquilibriumComHeightM(config: VehicleConfig): number {
  const totalWeight = config.chassis.massKg * config.gravityMS2;
  const frontX = (config.wheels[0].mountPositionBodyM.x + config.wheels[1].mountPositionBodyM.x) * 0.5;
  const rearX = (config.wheels[2].mountPositionBodyM.x + config.wheels[3].mountPositionBodyM.x) * 0.5;
  const span = Math.max(0.1, frontX - rearX);

  const frontAxleWeight = totalWeight * (Math.abs(rearX) / span);
  const rearAxleWeight = totalWeight * (Math.abs(frontX) / span);

  const fCorner = config.wheels[0];
  const rCorner = config.wheels[2];
  const fSag = Math.max(
    0,
    (frontAxleWeight * 0.5 - fCorner.suspension.staticPreloadN) / fCorner.suspension.springStiffnessNM,
  );
  const rSag = Math.max(
    0,
    (rearAxleWeight * 0.5 - rCorner.suspension.staticPreloadN) / rCorner.suspension.springStiffnessNM,
  );

  const fComZ =
    config.ground.heightM + fCorner.radiusM + (fCorner.suspension.restLengthM - fSag) - fCorner.mountPositionBodyM.z;
  const rComZ =
    config.ground.heightM + rCorner.radiusM + (rCorner.suspension.restLengthM - rSag) - rCorner.mountPositionBodyM.z;

  return 0.5 * (fComZ + rComZ);
}

export interface CornerSuspensionMetrics {
  readonly corner: 'FL' | 'FR' | 'RL' | 'RR';
  readonly supportedMassKg: number;
  readonly staticLoadN: number;
  readonly springStiffnessNM: number;
  readonly naturalFrequencyHz: number;
  readonly criticalDampingNSM: number;
  readonly bumpDampingRatio: number;
  readonly reboundDampingRatio: number;
  readonly staticSagM: number;
  readonly bumpStopStartCompressionM: number;
  readonly headroomToBumpStopM: number;
}

/**
 * Computes analytical suspension metrics for all four corners [FL, FR, RL, RR]
 * using the actual axle weight distribution derived from CoM position.
 */
export function computeCornerSuspensionMetrics(
  config: VehicleConfig,
): [
  CornerSuspensionMetrics,
  CornerSuspensionMetrics,
  CornerSuspensionMetrics,
  CornerSuspensionMetrics,
] {
  const frontX = (config.wheels[0].mountPositionBodyM.x + config.wheels[1].mountPositionBodyM.x) * 0.5;
  const rearX = (config.wheels[2].mountPositionBodyM.x + config.wheels[3].mountPositionBodyM.x) * 0.5;
  const span = Math.max(0.1, frontX - rearX);
  const frontAxleShare = Math.abs(rearX) / span;
  const rearAxleShare = Math.abs(frontX) / span;

  const compute = (idx: 0 | 1 | 2 | 3): CornerSuspensionMetrics => {
    const w = config.wheels[idx];
    const s = w.suspension;
    const supportedMassKg = config.chassis.massKg * (w.isFront ? frontAxleShare : rearAxleShare) * 0.5;
    const staticLoadN = supportedMassKg * config.gravityMS2;
    const naturalFrequencyHz = (1 / (2 * Math.PI)) * Math.sqrt(s.springStiffnessNM / supportedMassKg);
    const criticalDampingNSM = 2 * Math.sqrt(s.springStiffnessNM * supportedMassKg);
    const staticSagM = Math.max(0, (staticLoadN - s.staticPreloadN) / s.springStiffnessNM);
    const bumpStopStartCompressionM = s.maxCompressionM * s.bumpStopStartRatio;
    return {
      corner: w.corner,
      supportedMassKg,
      staticLoadN,
      springStiffnessNM: s.springStiffnessNM,
      naturalFrequencyHz,
      criticalDampingNSM,
      bumpDampingRatio: s.bumpDampingNSM / criticalDampingNSM,
      reboundDampingRatio: s.reboundDampingNSM / criticalDampingNSM,
      staticSagM,
      bumpStopStartCompressionM,
      headroomToBumpStopM: bumpStopStartCompressionM - staticSagM,
    };
  };

  return [compute(0), compute(1), compute(2), compute(3)];
}
