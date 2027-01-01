import type { Vec3 } from '../dynamics/CoordinateTransforms';
import type { PrincipalInertiaSpec } from '../dynamics/InertiaTensor';

export type WheelCornerId = 'FL' | 'FR' | 'RL' | 'RR';
export type DrivenAxleLayout = 'RWD' | 'FWD' | 'AWD';
export type SuspensionLayout =
  | 'macpherson'
  | 'double_wishbone'
  | 'multi_link'
  | 'solid_axle'
  | 'torsion_beam';

export const WHEEL_CORNER_IDS: readonly WheelCornerId[] = Object.freeze(['FL', 'FR', 'RL', 'RR']);

export interface ChassisConfig {
  /** Total sprung/vehicle mass (kg). */
  readonly massKg: number;
  /** Overall chassis envelope dimensions (m, ISO 8855). */
  readonly lengthM: number;
  readonly widthM: number;
  readonly heightM: number;
  /** Wheelbase L = x_front - x_rear (m). */
  readonly wheelbaseM: number;
  readonly frontTrackWidthM: number;
  readonly rearTrackWidthM: number;
  /**
   * Offset of Centre of Mass relative to geometric axle midpoint (m, ISO 8855).
   * +X forward, +Y left, +Z up.
   * Positive X shifts weight toward front axle.
   */
  readonly centerOfMassOffsetM: Vec3;
  /** Desired nominal CoM height above flat ground plane at static equilibrium (m). */
  readonly nominalComHeightM: number;
  /** Principal inertia tensor about the CoM in body frame (kg·m²). */
  readonly inertiaKgM2: PrincipalInertiaSpec;
}

export interface AxleSuspensionConfig {
  /** Spring stiffness (N/m). */
  readonly springStiffnessNM: number;
  /** Bump (compression) damping coefficient (N·s/m). */
  readonly bumpDampingNSM: number;
  /** Rebound (extension) damping coefficient (N·s/m). */
  readonly reboundDampingNSM: number;
  /** Free unloaded spring/strut length from upper mount to wheel center (m). */
  readonly restLengthM: number;
  /** Maximum allowable compression from restLengthM (m). */
  readonly maxCompressionM: number;
  /** Maximum allowable extension beyond restLengthM (m). */
  readonly maxExtensionM: number;
  /** Constant static preload force pushing chassis away from hub (N). */
  readonly staticPreloadN: number;
  /** Fraction of maxCompressionM at which progressive bump stop engages (0..1). */
  readonly bumpStopStartRatio: number;
  /** Additional progressive bump stop stiffness (N/m). */
  readonly bumpStopStiffnessNM: number;
  /** Additional progressive bump stop damping (N·s/m). */
  readonly bumpStopDampingNSM: number;
  /** Optional suspension layout architecture for kinematic camber/toe curves. */
  readonly layout?: SuspensionLayout;
  /** Optional anti-roll bar roll-transfer stiffness per axle (N/m per Δx_LR). */
  readonly antiRollBarStiffnessNM?: number;
  /** Optional unsprung mass metadata per corner (kg; informational — chassis mass remains single-source). */
  readonly unsprungMassKg?: number;
}

export interface WheelCornerConfig {
  readonly index: 0 | 1 | 2 | 3;
  readonly corner: WheelCornerId;
  readonly isFront: boolean;
  readonly isLeft: boolean;
  readonly isSteerable: boolean;
  readonly isDriven: boolean;
  readonly isHandbrake: boolean;
  /** Upper strut mount position relative to CoM in body frame (m, ISO 8855). */
  readonly mountPositionBodyM: Vec3;
  readonly radiusM: number;
  readonly widthM: number;
  /** Rotational inertia of wheel + tyre + hub + brake disc (kg·m²). */
  readonly rotationalInertiaKgM2: number;
  /** Hub bearing parasitic drag torque (N·m). */
  readonly bearingDragNm: number;
  /** Viscous shaft drag (N·m·s/rad). */
  readonly viscousDragNmSPerRad: number;
  readonly suspension: AxleSuspensionConfig;
  readonly tyreParameterId: string;
}

export interface SteeringConfig {
  /** Maximum center-line road wheel steering angle at input = ±1 (rad). */
  readonly maxSteerAngleRad: number;
  /** Hard rack clamp for inner Ackermann wheel (rad). */
  readonly maxInnerWheelAngleRad: number;
  /** Steering rack rate limit (rad/s at center reference). */
  readonly steerRateRadS: number;
  /** Whether Ackermann inside/outside angle differential is enabled. */
  readonly useAckermann: boolean;
  /**
   * Optional simplified kinematic self-centering rate toward 0 when steering input is near 0.
   * Disabled when 0; positive values return the rack smoothly toward center at this rate (rad/s).
   */
  readonly selfCenteringRateRadS: number;
  /** Forward speed below which full maxSteerAngleRad is available (m/s). */
  readonly speedSensitiveStartMS?: number;
  /** Speed delta above speedSensitiveStartMS at which steering lock halves (m/s). */
  readonly speedSensitiveHalfSpeedMS?: number;
  /** Minimum speed-sensitive steering angle scale factor (0 < scale <= 1). */
  readonly minSpeedSteerScale?: number;
  /** Mechanical steering gear ratio (steering wheel angle / road wheel angle). */
  readonly steeringRatio?: number;
  /** Steering rack travel per radian of road wheel angle (m/rad). */
  readonly rackTravelMPerRad?: number;
  /** Mechanical caster trail (m) used to estimate steering self-aligning torque. */
  readonly casterTrailM?: number;
}

export interface BrakeConfig {
  /** Maximum total service brake torque across all 4 wheels at pedal = 1 (N·m). */
  readonly maxTotalBrakeTorqueNm: number;
  /** Fraction of service brake torque routed to front axle [0..1]. */
  readonly frontBias: number;
  /** Maximum handbrake torque per rear wheel at input = 1 (N·m). */
  readonly maxHandbrakeTorquePerWheelNm: number;
}

export interface GroundPlaneConfig {
  /** World-frame Z height of the flat horizontal test surface (m). */
  readonly heightM: number;
  /** Surface friction coefficient μ_road (dimensionless, >= 0). */
  readonly frictionCoefficient: number;
}

export interface VehicleConfig {
  readonly id: string;
  readonly name: string;
  readonly provenanceNote: string;
  readonly gravityMS2: number;
  readonly drivenLayout: DrivenAxleLayout;
  readonly chassis: ChassisConfig;
  readonly wheels: readonly [
    WheelCornerConfig,
    WheelCornerConfig,
    WheelCornerConfig,
    WheelCornerConfig,
  ];
  readonly steering: SteeringConfig;
  readonly brakes: BrakeConfig;
  readonly ground: GroundPlaneConfig;
}
