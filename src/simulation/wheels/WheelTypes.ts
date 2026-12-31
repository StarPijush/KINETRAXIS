import type { WheelContactState } from '../contact/WheelContact';
import type { Vec3 } from '../dynamics/CoordinateTransforms';
import type { SuspensionState } from '../suspension/SuspensionTypes';
import type { TyreState } from '../tyres/TyreParameters';
import type { WheelCornerId } from '../vehicle/VehicleTypes';

export interface WheelAssemblyState {
  readonly index: 0 | 1 | 2 | 3;
  readonly corner: WheelCornerId;
  readonly isFront: boolean;
  readonly isLeft: boolean;
  readonly isSteerable: boolean;
  readonly isDriven: boolean;
  readonly isHandbrake: boolean;
  readonly radiusM: number;
  readonly rotationalInertiaKgM2: number;

  /** Wheel spin angle around local +Y axle (rad). Positive rotates top forward (+X). */
  spinAngleRad: number;
  /** Wheel angular velocity around local +Y axle (rad/s). */
  angularVelocityRadS: number;
  /** Wheel angular acceleration (rad/s²). */
  angularAccelerationRadS2: number;
  /** Wheel steering angle around local +Z (rad). Positive = steer LEFT. */
  steerAngleRad: number;

  /** Drive torque delivered from differential (N·m). */
  driveTorqueNm: number;
  /** Brake + handbrake magnitude applied to this wheel (N·m, >= 0). */
  brakeTorqueNm: number;
  /** Reaction torque from tyre longitudinal force (-Fx * R) (N·m). */
  tyreReactionTorqueNm: number;
  /** Parasitic bearing + viscous drag torque (N·m). */
  dragTorqueNm: number;
  /** Net rotational torque acting on wheel (N·m). */
  netTorqueNm: number;

  /** Wheel hub center position in world frame (m). */
  hubPositionWorldM: Vec3;

  readonly suspension: SuspensionState;
  readonly contact: WheelContactState;
  readonly tyre: TyreState;
}
