import {
  createInitialWheelContactState,
  resetWheelContactState,
} from '../contact/WheelContact';
import { vec3 } from '../dynamics/CoordinateTransforms';
import { createInitialTyreState, resetTyreState } from '../tyres/TyreState';
import type { WheelCornerConfig } from '../vehicle/VehicleTypes';
import type { WheelAssemblyState } from './WheelTypes';

export function createInitialWheelAssemblyState(cfg: WheelCornerConfig): WheelAssemblyState {
  return {
    index: cfg.index,
    corner: cfg.corner,
    isFront: cfg.isFront,
    isLeft: cfg.isLeft,
    isSteerable: cfg.isSteerable,
    isDriven: cfg.isDriven,
    isHandbrake: cfg.isHandbrake,
    radiusM: cfg.radiusM,
    rotationalInertiaKgM2: cfg.rotationalInertiaKgM2,
    spinAngleRad: 0,
    angularVelocityRadS: 0,
    angularAccelerationRadS2: 0,
    steerAngleRad: 0,
    driveTorqueNm: 0,
    brakeTorqueNm: 0,
    tyreReactionTorqueNm: 0,
    dragTorqueNm: 0,
    netTorqueNm: 0,
    hubPositionWorldM: vec3(),
    suspension: {
      restLengthM: cfg.suspension.restLengthM,
      currentLengthM: cfg.suspension.restLengthM,
      compressionM: 0,
      compressionRatio: 0,
      velocityMS: 0,
      springForceN: 0,
      dampingForceN: 0,
      bumpStopForceN: 0,
      totalForceN: 0,
      bumpStopActive: false,
      atExtensionLimit: false,
      atCompressionLimit: false,
      mountPositionWorldM: vec3(),
      strutUpDirWorld: vec3(0, 0, 1),
      staticRideHeightErrorM: 0,
      travelUtilization: 0,
    },
    contact: createInitialWheelContactState(),
    tyre: createInitialTyreState(),
  };
}

export function resetWheelAssemblyState(
  state: WheelAssemblyState,
  cfg: WheelCornerConfig,
): void {
  state.spinAngleRad = 0;
  state.angularVelocityRadS = 0;
  state.angularAccelerationRadS2 = 0;
  state.steerAngleRad = 0;
  state.driveTorqueNm = 0;
  state.brakeTorqueNm = 0;
  state.tyreReactionTorqueNm = 0;
  state.dragTorqueNm = 0;
  state.netTorqueNm = 0;
  state.hubPositionWorldM.x = 0;
  state.hubPositionWorldM.y = 0;
  state.hubPositionWorldM.z = 0;

  state.suspension.restLengthM = cfg.suspension.restLengthM;
  state.suspension.currentLengthM = cfg.suspension.restLengthM;
  state.suspension.compressionM = 0;
  state.suspension.compressionRatio = 0;
  state.suspension.velocityMS = 0;
  state.suspension.springForceN = 0;
  state.suspension.dampingForceN = 0;
  state.suspension.bumpStopForceN = 0;
  state.suspension.totalForceN = 0;
  state.suspension.bumpStopActive = false;
  state.suspension.atExtensionLimit = false;
  state.suspension.atCompressionLimit = false;
  state.suspension.mountPositionWorldM.x = 0;
  state.suspension.mountPositionWorldM.y = 0;
  state.suspension.mountPositionWorldM.z = 0;
  state.suspension.strutUpDirWorld.x = 0;
  state.suspension.strutUpDirWorld.y = 0;
  state.suspension.strutUpDirWorld.z = 1;
  state.suspension.staticRideHeightErrorM = 0;
  state.suspension.travelUtilization = 0;

  resetWheelContactState(state.contact);
  resetTyreState(state.tyre);
}
