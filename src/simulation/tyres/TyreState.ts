import { vec3 } from '../dynamics/CoordinateTransforms';
import type { TyreState } from './TyreParameters';

export function createInitialTyreState(): TyreState {
  return {
    slipRatio: 0,
    slipAngleRad: 0,
    localLongVelocityMS: 0,
    localLatVelocityMS: 0,
    normalLoadN: 0,
    effectiveFrictionMu: 0,
    longitudinalForceN: 0,
    lateralForceN: 0,
    rollingResistanceN: 0,
    reactionTorqueNm: 0,
    frictionUtilization: 0,
    combinedLimitApplied: false,
    forceWorldN: vec3(),
    targetSlipRatio: 0,
    targetSlipAngleRad: 0,
    targetLongForceN: 0,
    targetLatForceN: 0,
    relaxedSlipRatio: 0,
    relaxedSlipAngleRad: 0,
    relaxedLongForceN: 0,
    relaxedLatForceN: 0,
    relaxationLengthM: 0,
  };
}

export function resetTyreState(state: TyreState): void {
  state.slipRatio = 0;
  state.slipAngleRad = 0;
  state.localLongVelocityMS = 0;
  state.localLatVelocityMS = 0;
  state.normalLoadN = 0;
  state.effectiveFrictionMu = 0;
  state.longitudinalForceN = 0;
  state.lateralForceN = 0;
  state.rollingResistanceN = 0;
  state.reactionTorqueNm = 0;
  state.frictionUtilization = 0;
  state.combinedLimitApplied = false;
  state.forceWorldN.x = 0;
  state.forceWorldN.y = 0;
  state.forceWorldN.z = 0;
  state.targetSlipRatio = 0;
  state.targetSlipAngleRad = 0;
  state.targetLongForceN = 0;
  state.targetLatForceN = 0;
  state.relaxedSlipRatio = 0;
  state.relaxedSlipAngleRad = 0;
  state.relaxedLongForceN = 0;
  state.relaxedLatForceN = 0;
  state.relaxationLengthM = 0;
}
