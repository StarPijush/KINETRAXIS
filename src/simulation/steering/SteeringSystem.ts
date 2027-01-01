import { clampFinite } from '../core/SimulationTypes';
import type { SteeringConfig } from '../vehicle/VehicleTypes';
import { computeAckermannAngles } from './SteeringGeometry';

export interface SteeringState {
  /** Normalized steering command [-1 (full right), +1 (full left)]. */
  input: number;
  /** Rate-limited center reference wheel angle (rad). */
  centerAngleRad: number;
  /** Computed front-left road wheel angle (rad). */
  frontLeftAngleRad: number;
  /** Computed front-right road wheel angle (rad). */
  frontRightAngleRad: number;
  /** Steering rack lateral displacement (m). */
  rackPositionM?: number;
  /** Estimated steering-wheel self-aligning torque feedback (N·m). */
  aligningTorqueNm?: number;
}

export function createInitialSteeringState(): SteeringState {
  return {
    input: 0,
    centerAngleRad: 0,
    frontLeftAngleRad: 0,
    frontRightAngleRad: 0,
    rackPositionM: 0,
    aligningTorqueNm: 0,
  };
}

export function resetSteeringState(state: SteeringState): void {
  state.input = 0;
  state.centerAngleRad = 0;
  state.frontLeftAngleRad = 0;
  state.frontRightAngleRad = 0;
  state.rackPositionM = 0;
  state.aligningTorqueNm = 0;
}

/**
 * Rate-limited front-wheel steering system with Ackermann geometry.
 * Input convention: -1 = full RIGHT, 0 = straight ahead, +1 = full LEFT.
 */
export class SteeringSystem {
  public readonly config: SteeringConfig;
  public readonly wheelbaseM: number;
  public readonly frontTrackWidthM: number;

  constructor(config: SteeringConfig, wheelbaseM: number, frontTrackWidthM: number) {
    this.config = config;
    this.wheelbaseM = wheelbaseM;
    this.frontTrackWidthM = frontTrackWidthM;
  }

  /**
   * Computes the speed-sensitive steering authority factor in (0, 1].
   * At low speeds (<= speedSensitiveStartMS), full lock is preserved for maneuvering.
   * At higher speeds, effective road-wheel lock tapers smoothly to prevent abrupt
   * front-tyre slip-angle saturation without artificial yaw assist.
   */
  public computeSpeedSteerScale(forwardSpeedMS: number): number {
    const startMS = this.config.speedSensitiveStartMS;
    const halfMS = this.config.speedSensitiveHalfSpeedMS;
    const minScale = this.config.minSpeedSteerScale ?? 0.25;
    if (
      startMS === undefined ||
      halfMS === undefined ||
      !Number.isFinite(halfMS) ||
      halfMS <= 0
    ) {
      return 1;
    }
    const speedAbs = Number.isFinite(forwardSpeedMS) ? Math.abs(forwardSpeedMS) : 0;
    const excessMS = Math.max(0, speedAbs - Math.max(0, startMS));
    const scale = 1 / (1 + excessMS / halfMS);
    return clampFinite(scale, minScale, 1, 1);
  }

  public update(
    state: SteeringState,
    steerInput: number,
    dtS: number,
    forwardSpeedMS = 0,
    damage?: {
      authorityFactor: number;
      offsetRad: number;
      rateFactor: number;
      failed: boolean;
    },
  ): void {
    const safeInput = clampFinite(steerInput, -1, 1, 0);
    const safeDt = Math.max(0, Number.isFinite(dtS) ? dtS : 0);
    state.input = safeInput;

    const authority = damage ? (damage.failed ? 0 : clampFinite(damage.authorityFactor, 0, 1, 1)) : 1;
    const offsetRad = damage ? clampFinite(damage.offsetRad, -0.35, 0.35, 0) : 0;
    const rateFactor = damage ? (damage.failed ? 0 : clampFinite(damage.rateFactor, 0, 1, 1)) : 1;

    const speedScale = this.computeSpeedSteerScale(forwardSpeedMS);
    const effectiveMaxRad = this.config.maxSteerAngleRad * speedScale * authority;
    const targetCenterRad = damage?.failed
      ? state.centerAngleRad
      : clampFinite(
          safeInput * effectiveMaxRad + offsetRad,
          -this.config.maxSteerAngleRad,
          this.config.maxSteerAngleRad,
          0,
        );
    const isReturningToCenter =
      Math.abs(safeInput) < 1e-4 && this.config.selfCenteringRateRadS > 0;
    const baseRate = isReturningToCenter
      ? this.config.selfCenteringRateRadS
      : this.config.steerRateRadS;
    const rate = baseRate * rateFactor;
    const maxDelta = Math.max(0, rate * safeDt);
    const delta = targetCenterRad - state.centerAngleRad;

    if (Math.abs(delta) <= maxDelta) {
      state.centerAngleRad = targetCenterRad;
    } else {
      state.centerAngleRad += Math.sign(delta) * maxDelta;
    }

    state.centerAngleRad = clampFinite(
      state.centerAngleRad,
      -this.config.maxSteerAngleRad,
      this.config.maxSteerAngleRad,
      0,
    );

    const angles = computeAckermannAngles({
      centerSteerAngleRad: state.centerAngleRad,
      wheelbaseM: this.wheelbaseM,
      frontTrackWidthM: this.frontTrackWidthM,
      maxInnerWheelAngleRad: this.config.maxInnerWheelAngleRad,
      useAckermann: this.config.useAckermann,
    });

    state.frontLeftAngleRad = angles.frontLeftRad;
    state.frontRightAngleRad = angles.frontRightRad;
    const rackTravelPerRad = this.config.rackTravelMPerRad ?? 0.095;
    state.rackPositionM = state.centerAngleRad * rackTravelPerRad;
  }

  /**
   * Computes steering wheel self-aligning torque feedback (N·m) from front tyre
   * lateral force × (mechanical caster trail + pneumatic trail) / steering ratio.
   */
  public updateAligningTorque(
    state: SteeringState,
    frontLeftFyN: number,
    frontRightFyN: number,
  ): number {
    const casterM = this.config.casterTrailM ?? 0.028;
    const pneumaticTrailM = 0.022;
    const ratio = Math.max(4, this.config.steeringRatio ?? 14.5);
    const totalTrailM = casterM + pneumaticTrailM;
    const kingpinMomentNm = (frontLeftFyN + frontRightFyN) * totalTrailM;
    const wheelTorqueNm = clampFinite(kingpinMomentNm / ratio, -25, 25, 0);
    state.aligningTorqueNm = wheelTorqueNm;
    return wheelTorqueNm;
  }
}
