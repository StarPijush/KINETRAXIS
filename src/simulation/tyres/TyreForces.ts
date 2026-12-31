import { clampFinite, sanitizeFinite } from '../core/SimulationTypes';
import type { TyreParameters, TyreState } from './TyreParameters';
import type { TyreForceInput } from './TyreTypes';

/**
 * Computes longitudinal slip ratio using a numerically safe low-speed formulation:
 *
 *   κ = (ω·R - v_x) / max(|v_x|, |ω·R|, v_floor)
 *
 * Sign convention (ISO 8855):
 *   κ > 0: wheel spins faster than ground speed (acceleration / forward traction Fx > 0)
 *   κ < 0: wheel spins slower than ground speed (braking / retarding force Fx < 0)
 */
export function computeLongitudinalSlipRatio(
  wheelOmegaRadS: number,
  wheelRadiusM: number,
  localLongVelocityMS: number,
  params: TyreParameters,
): number {
  const wheelLinearSpeed = sanitizeFinite(wheelOmegaRadS * wheelRadiusM, 0);
  const vx = sanitizeFinite(localLongVelocityMS, 0);
  const denom = Math.max(Math.abs(vx), Math.abs(wheelLinearSpeed), params.lowSpeedFloorMS);
  const rawSlip = (wheelLinearSpeed - vx) / denom;
  return clampFinite(rawSlip, -params.maxSlipRatio, params.maxSlipRatio, 0);
}

/**
 * Computes tyre slip angle α in radians using a safe low-speed denominator:
 *
 *   α = atan2(v_y, max(|v_x|, v_floor))
 *
 * Sign convention (ISO 8855):
 *   v_y > 0 means wheel slides toward local +Y (left) -> negative restoring Fy pushes right.
 *   v_y < 0 means wheel slides toward local -Y (right) -> positive restoring Fy pushes left.
 */
export function computeSlipAngleRad(
  localLongVelocityMS: number,
  localLatVelocityMS: number,
  params: TyreParameters,
): number {
  const vx = sanitizeFinite(localLongVelocityMS, 0);
  const vy = sanitizeFinite(localLatVelocityMS, 0);
  const safeVx = Math.max(Math.abs(vx), params.lowSpeedFloorMS);
  return clampFinite(Math.atan2(vy, safeVx), -Math.PI * 0.5, Math.PI * 0.5, 0);
}

/**
 * Load-sensitive effective friction coefficient μ_eff = μ_road * μ_tyre * loadFactor.
 * Clamped safely so extreme vertical loads never yield negative or absurd friction.
 */
export function computeEffectiveFrictionMu(
  normalLoadN: number,
  roadFrictionMu: number,
  params: TyreParameters,
): number {
  if (!Number.isFinite(normalLoadN) || normalLoadN <= 0 || !Number.isFinite(roadFrictionMu) || roadFrictionMu <= 0) {
    return 0;
  }
  const loadRatio = (normalLoadN - params.nominalLoadN) / Math.max(100, params.nominalLoadN);
  const sensitivityFactor = clampFinite(1 - params.loadSensitivity * loadRatio, 0.55, 1.15, 1.0);
  return sanitizeFinite(roadFrictionMu * params.peakFriction * sensitivityFactor, 0);
}

/**
 * Evaluates rolling resistance force opposing longitudinal travel smoothly through zero speed.
 */
export function computeRollingResistanceN(
  normalLoadN: number,
  localLongVelocityMS: number,
  params: TyreParameters,
): number {
  if (normalLoadN <= 0) return 0;
  const vx = sanitizeFinite(localLongVelocityMS, 0);
  if (Math.abs(vx) < 1e-4) return 0;
  return -params.rollingResistanceCoeff * normalLoadN * Math.tanh(vx / 0.25);
}

/**
 * Evaluates bounded simplified Pacejka-inspired tyre forces with friction-circle
 * combined slip saturation:
 *
 *   sqrt(Fx^2 + Fy^2) <= μ_eff * Fz
 *
 * Zero-allocation: mutates `out` directly.
 *
 * NOTE: This is explicitly a simplified `ESTIMATED_APPROXIMATE` empirical model
 * — NOT a full Pacejka 2002 Magic Formula implementation (no camber thrust,
 * aligning torque Mz, relaxation length, or thermal tyre carcass dynamics).
 */
export function evaluateTyreForcesInto(
  out: TyreState,
  input: TyreForceInput,
  params: TyreParameters,
): void {
  out.localLongVelocityMS = sanitizeFinite(input.localLongVelocityMS, 0);
  out.localLatVelocityMS = sanitizeFinite(input.localLatVelocityMS, 0);

  if (!input.inContact || !Number.isFinite(input.normalLoadN) || input.normalLoadN <= 0) {
    out.slipRatio = 0;
    out.slipAngleRad = 0;
    out.normalLoadN = 0;
    out.effectiveFrictionMu = 0;
    out.longitudinalForceN = 0;
    out.lateralForceN = 0;
    out.rollingResistanceN = 0;
    out.reactionTorqueNm = 0;
    out.frictionUtilization = 0;
    out.combinedLimitApplied = false;
    return;
  }

  const fz = input.normalLoadN;
  const muEff = computeEffectiveFrictionMu(fz, input.roadFrictionMu, params);
  const fMax = muEff * fz;

  const slipRatio = computeLongitudinalSlipRatio(
    input.wheelOmegaRadS,
    input.wheelRadiusM,
    out.localLongVelocityMS,
    params,
  );
  const slipAngleRad = computeSlipAngleRad(
    out.localLongVelocityMS,
    out.localLatVelocityMS,
    params,
  );

  let fx = 0;
  let fy = 0;
  let combinedLimitApplied = false;

  if (fMax > 0) {
    // Pure slip demands (bounded sin(C * atan(B * s)) in [-1, 1])
    const fxRaw = fMax * Math.sin(params.longShapeC * Math.atan(params.longStiffnessB * slipRatio));
    const fyRaw = -fMax * Math.sin(params.latShapeC * Math.atan(params.latStiffnessB * slipAngleRad));

    const combinedMag = Math.sqrt(fxRaw * fxRaw + fyRaw * fyRaw);
    if (combinedMag > fMax && combinedMag > 1e-9) {
      const scale = fMax / combinedMag;
      fx = fxRaw * scale;
      fy = fyRaw * scale;
      combinedLimitApplied = true;
    } else {
      fx = fxRaw;
      fy = fyRaw;
    }
  }

  const rollingResN = computeRollingResistanceN(fz, out.localLongVelocityMS, params);
  const combinedMagFinal = Math.sqrt(fx * fx + fy * fy);

  out.slipRatio = slipRatio;
  out.slipAngleRad = slipAngleRad;
  out.normalLoadN = fz;
  out.effectiveFrictionMu = muEff;
  out.longitudinalForceN = sanitizeFinite(fx, 0);
  out.lateralForceN = sanitizeFinite(fy, 0);
  out.rollingResistanceN = sanitizeFinite(rollingResN, 0);
  // Reaction torque exerted by the tyre traction force onto the wheel hub:
  // Positive Fx (pushes car forward) applies negative (-Fx * R) torque decelerating wheel spin.
  out.reactionTorqueNm = sanitizeFinite(-out.longitudinalForceN * input.wheelRadiusM, 0);
  out.frictionUtilization = fMax > 1e-6 ? clampFinite(combinedMagFinal / fMax, 0, 1, 0) : 0;
  out.combinedLimitApplied = combinedLimitApplied;
}
