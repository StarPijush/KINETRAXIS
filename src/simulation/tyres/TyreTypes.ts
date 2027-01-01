export type { TyreParameters, TyreState } from './TyreParameters';

export interface TyreForceInput {
  readonly normalLoadN: number;
  readonly roadFrictionMu: number;
  readonly inContact: boolean;
  readonly wheelOmegaRadS: number;
  readonly wheelRadiusM: number;
  readonly localLongVelocityMS: number;
  readonly localLatVelocityMS: number;
  /** Optional Phase 6.0 thermal/wear/pressure grip scale [0.35..1.08]. */
  readonly gripScale?: number;
  /** Optional Phase 6.0 road + pressure rolling resistance scale [0.9..6.0]. */
  readonly rollingResistanceScale?: number;
  /** Optional Phase 6.0 surface braking/lateral grip scales. */
  readonly brakingGripScale?: number;
  readonly lateralGripScale?: number;
  /** Optional Phase 6.0 sinkage drag coefficient (relative to normal load). */
  readonly sinkageDragCoeff?: number;
  /** Optional Phase 6.0 kinematic camber angle (rad). */
  readonly camberAngleRad?: number;
  /** Optional Phase 6.0 road standing water film depth (mm) for aquaplaning. */
  readonly waterFilmDepthMm?: number;
  /** Optional Phase 6.0 tyre inflation pressure (bar) for aquaplaning speed. */
  readonly pressureBar?: number;
  /** Optional Phase 6.2 timestep (s) enabling explicit first-order carcass relaxation-length dynamics. */
  readonly relaxationDtS?: number;
  /** Whether to relax longitudinal Fx/kappa (default true; implicit wheel solvers pass false for strict passivity). */
  readonly relaxLongitudinal?: boolean;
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
