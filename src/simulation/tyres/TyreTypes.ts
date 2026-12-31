export type { TyreParameters, TyreState } from './TyreParameters';

export interface TyreForceInput {
  readonly normalLoadN: number;
  readonly roadFrictionMu: number;
  readonly inContact: boolean;
  readonly wheelOmegaRadS: number;
  readonly wheelRadiusM: number;
  readonly localLongVelocityMS: number;
  readonly localLatVelocityMS: number;
}

export interface TyreForceOutput {
  readonly slipRatio: number;
  readonly slipAngleRad: number;
  readonly effectiveFrictionMu: number;
  readonly longitudinalForceN: number;
  readonly lateralForceN: number;
  readonly rollingResistanceN: number;
  readonly reactionTorqueNm: number;
  readonly frictionUtilization: number;
  readonly combinedLimitApplied: boolean;
}
