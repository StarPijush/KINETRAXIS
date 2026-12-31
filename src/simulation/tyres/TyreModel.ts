import { evaluateTyreForcesInto } from './TyreForces';
import { getTyreParametersById, type TyreParameters, type TyreState } from './TyreParameters';
import type { TyreForceInput } from './TyreTypes';

/**
 * Wraps TyreParameters and exposes deterministic slip/force evaluation.
 */
export class TyreModel {
  public readonly parameters: TyreParameters;

  constructor(parameterId: string) {
    this.parameters = getTyreParametersById(parameterId);
  }

  /**
   * Computes linearized longitudinal damping slope d(-T_rxn)/dω (N·m·s/rad) at the
   * current operating point for implicit wheel-tyre and clutch-wheel stability.
   *
   * Uses the analytical derivative of Fx(κ) = F_max * sin(C_x * atan(B_x * κ))
   * clamped >= 0 so post-peak saturated wheelspin is never artificially overdamped.
   */
  public estimateLongitudinalDampingSlope(
    normalLoadN: number,
    roadFrictionMu: number,
    localLongVelocityMS: number,
    wheelOmegaRadS: number,
    wheelRadiusM: number,
    slipRatio = 0,
  ): number {
    if (normalLoadN <= 0 || roadFrictionMu <= 0 || wheelRadiusM <= 0) return 0;

    const p = this.parameters;
    const vxAbs = Math.abs(localLongVelocityMS);
    const vrAbs = Math.abs(wheelOmegaRadS * wheelRadiusM);
    const denom = Math.max(vxAbs, vrAbs, p.lowSpeedFloorMS);

    const loadRatio = (normalLoadN - p.nominalLoadN) / Math.max(100, p.nominalLoadN);
    const sensitivityFactor = Math.max(0.55, Math.min(1.15, 1 - p.loadSensitivity * loadRatio));
    const fMax = roadFrictionMu * p.peakFriction * sensitivityFactor * normalLoadN;

    const safeSlip = Math.max(-p.maxSlipRatio, Math.min(p.maxSlipRatio, Number.isFinite(slipRatio) ? slipRatio : 0));
    const u = p.longStiffnessB * safeSlip;
    const dFxDk = (fMax * p.longShapeC * p.longStiffnessB * Math.cos(p.longShapeC * Math.atan(u))) / (1 + u * u);
    if (dFxDk <= 0) return 0;

    // Exact dκ/dω for κ = (ωR - v_x) / max(|v_x|, |ωR|, v_floor)
    const dKdOmega =
      vrAbs > vxAbs && vrAbs > p.lowSpeedFloorMS
        ? (wheelRadiusM * vxAbs) / (denom * denom)
        : wheelRadiusM / denom;

    return Math.max(0, dFxDk * wheelRadiusM * dKdOmega);
  }

  public evaluateInto(out: TyreState, input: TyreForceInput): void {
    evaluateTyreForcesInto(out, input, this.parameters);
  }
}
