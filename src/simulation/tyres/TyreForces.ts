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
 * Computes aquaplaning grip retention factor [0.22..1.0] using the
 * NASA Horne dynamic hydroplaning velocity approximation:
 *   v_hydro [m/s] ≈ 1.766 * sqrt(P_kPa)  (equivalent to 6.36 * sqrt(P_kPa) km/h)
 * scaled gently by water film depth relative to 3 mm tread groove reference.
 */
export function computeAquaplaningFactor(
  speedMS: number,
  waterFilmDepthMm: number,
  pressureBar: number,
): number {
  if (!Number.isFinite(waterFilmDepthMm) || waterFilmDepthMm <= 0.8) return 1.0;
  const vAbs = Math.max(0, sanitizeFinite(speedMS, 0));
  const pKpa = Math.max(50, sanitizeFinite(pressureBar, 2.3) * 100);
  const vHydroMS = 1.766 * Math.sqrt(pKpa); // ~26.8 m/s (96 km/h) @ 2.3 bar
  const filmFactor = clampFinite((waterFilmDepthMm - 0.8) / 3.2, 0, 1.4, 0);
  const speedRatio = vAbs / Math.max(5, vHydroMS);
  const loss = filmFactor * Math.max(0, speedRatio - 0.45) * (speedRatio - 0.45) * 0.9;
  return clampFinite(1.0 - loss, 0.22, 1.0, 1.0);
}

/**
 * Evaluates bounded simplified Pacejka-inspired tyre forces with friction-circle
 * combined slip saturation, optional Phase 6.0 road/thermal/wear/pressure/camber/
 * aquaplaning modifiers, and exact instantaneous slip power dissipation:
 *
 *   sqrt(Fx^2 + Fy^2) <= μ_eff * Fz
 *   P_slip = |Fx * (ω·R - v_x)| + |Fy * v_y|
 *
 * Zero-allocation: mutates `out` directly.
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
    out.slipPowerW = 0;
    out.aquaplaningFactor = 1;
    out.targetSlipRatio = 0;
    out.targetSlipAngleRad = 0;
    out.targetLongForceN = 0;
    out.targetLatForceN = 0;
    out.relaxedSlipRatio = 0;
    out.relaxedSlipAngleRad = 0;
    out.relaxedLongForceN = 0;
    out.relaxedLatForceN = 0;
    out.relaxationLengthM = params.relaxationLengthM ?? 0;
    return;
  }

  const fz = input.normalLoadN;
  const gripScale = clampFinite(input.gripScale ?? 1, 0.25, 1.15, 1);
  const waterFilmMm = input.waterFilmDepthMm ?? 0;
  const pressureBar = input.pressureBar ?? params.nominalPressureBar ?? 2.3;
  const speedMag = Math.hypot(out.localLongVelocityMS, out.localLatVelocityMS);
  const aquaFactor = computeAquaplaningFactor(speedMag, waterFilmMm, pressureBar);

  const muEff = computeEffectiveFrictionMu(fz, input.roadFrictionMu, params) * gripScale * aquaFactor;
  const fMax = muEff * fz;

  const targetSlipRatio = computeLongitudinalSlipRatio(
    input.wheelOmegaRadS,
    input.wheelRadiusM,
    out.localLongVelocityMS,
    params,
  );
  const targetSlipAngleRad = computeSlipAngleRad(
    out.localLongVelocityMS,
    out.localLatVelocityMS,
    params,
  );

  const longScale = targetSlipRatio < 0 ? (input.brakingGripScale ?? 1) : 1;
  const latScale = input.lateralGripScale ?? 1;
  const camberRad = clampFinite(input.camberAngleRad ?? 0, -0.25, 0.25, 0);

  let targetFx = 0;
  let targetFy = 0;
  let combinedLimitApplied = false;

  if (fMax > 0) {
    // Pure slip demands (bounded sin(C * atan(B * s)) in [-1, 1]) + gentle camber thrust
    const fxRaw =
      fMax * longScale * Math.sin(params.longShapeC * Math.atan(params.longStiffnessB * targetSlipRatio));
    const camberThrust =
      fMax * 0.08 * Math.sin(camberRad * 6) * Math.tanh(speedMag / 0.25);
    const fyRaw =
      -fMax * latScale * Math.sin(params.latShapeC * Math.atan(params.latStiffnessB * targetSlipAngleRad)) +
      camberThrust;

    const combinedMag = Math.sqrt(fxRaw * fxRaw + fyRaw * fyRaw);
    if (combinedMag > fMax && combinedMag > 1e-9) {
      const scale = fMax / combinedMag;
      targetFx = fxRaw * scale;
      targetFy = fyRaw * scale;
      combinedLimitApplied = true;
    } else {
      targetFx = fxRaw;
      targetFy = fyRaw;
    }
  }

  // Phase 6.2 explicit first-order carcass relaxation-length dynamics (optional per call)
  let fx = targetFx;
  let fy = targetFy;
  let outSlipRatio = targetSlipRatio;
  let outSlipAngleRad = targetSlipAngleRad;
  const nomPressure = params.nominalPressureBar ?? 2.3;
  const pressureRatio = clampFinite(pressureBar / Math.max(0.5, nomPressure), 0.55, 1.35, 1.0);
  const baseRelaxLenM = params.relaxationLengthM ?? 0;
  const effRelaxLenM = baseRelaxLenM > 0 ? baseRelaxLenM / Math.sqrt(pressureRatio) : 0;

  if (input.relaxationDtS !== undefined && input.relaxationDtS > 0 && effRelaxLenM > 0) {
    // Effective rolling travel speed (strictly positive & symmetric for forward/reverse)
    const wheelLinSpeed = Math.abs(input.wheelOmegaRadS * input.wheelRadiusM);
    const vFloor = Math.max(0.5, params.lowSpeedFloorMS * 0.5);
    const vEff = Math.max(speedMag, wheelLinSpeed, vFloor);
    // Exact exponential-Euler step: unconditionally stable, alpha in (0, 1]
    const alpha = 1 - Math.exp((-input.relaxationDtS * vEff) / effRelaxLenM);

    const prevFx = Number.isFinite(out.relaxedLongForceN) ? (out.relaxedLongForceN as number) : 0;
    const prevFy = Number.isFinite(out.relaxedLatForceN) ? (out.relaxedLatForceN as number) : 0;
    const prevKappa = Number.isFinite(out.relaxedSlipRatio) ? (out.relaxedSlipRatio as number) : 0;
    const prevAlpha = Number.isFinite(out.relaxedSlipAngleRad) ? (out.relaxedSlipAngleRad as number) : 0;

    const relaxLong = input.relaxLongitudinal !== false;
    if (relaxLong) {
      fx = prevFx + alpha * (targetFx - prevFx);
      outSlipRatio = prevKappa + alpha * (targetSlipRatio - prevKappa);
    } else {
      fx = targetFx;
      outSlipRatio = targetSlipRatio;
    }
    fy = prevFy + alpha * (targetFy - prevFy);
    outSlipAngleRad = prevAlpha + alpha * (targetSlipAngleRad - prevAlpha);

    // Re-enforce Coulomb friction circle after relaxation so sudden load drops never exceed mu*Fz
    const relaxedMag = Math.sqrt(fx * fx + fy * fy);
    if (relaxedMag > fMax && relaxedMag > 1e-9) {
      const clampScale = fMax / relaxedMag;
      fx *= clampScale;
      fy *= clampScale;
      combinedLimitApplied = true;
    }
  }

  const rrScale = clampFinite(input.rollingResistanceScale ?? 1, 0.5, 8.0, 1);
  const baseRrN = computeRollingResistanceN(fz, out.localLongVelocityMS, params) * rrScale;
  const sinkageDragN =
    input.sinkageDragCoeff && input.sinkageDragCoeff > 0 && Math.abs(out.localLongVelocityMS) > 1e-4
      ? -input.sinkageDragCoeff * fz * Math.tanh(out.localLongVelocityMS / 0.4)
      : 0;
  const rollingResN = baseRrN + sinkageDragN;
  const combinedMagFinal = Math.sqrt(fx * fx + fy * fy);

  // Instantaneous contact-patch slip power dissipated as heat in tread rubber
  const longSlipSpeedMS = Math.abs(input.wheelOmegaRadS * input.wheelRadiusM - out.localLongVelocityMS);
  const latSlipSpeedMS = Math.abs(out.localLatVelocityMS);
  const slipPowerW = Math.abs(fx) * longSlipSpeedMS + Math.abs(fy) * latSlipSpeedMS;

  out.targetSlipRatio = targetSlipRatio;
  out.targetSlipAngleRad = targetSlipAngleRad;
  out.targetLongForceN = sanitizeFinite(targetFx, 0);
  out.targetLatForceN = sanitizeFinite(targetFy, 0);
  out.relaxedSlipRatio = outSlipRatio;
  out.relaxedSlipAngleRad = outSlipAngleRad;
  out.relaxedLongForceN = sanitizeFinite(fx, 0);
  out.relaxedLatForceN = sanitizeFinite(fy, 0);
  out.relaxationLengthM = effRelaxLenM;

  out.slipRatio = outSlipRatio;
  out.slipAngleRad = outSlipAngleRad;
  out.normalLoadN = fz;
  out.effectiveFrictionMu = muEff;
  out.longitudinalForceN = sanitizeFinite(fx, 0);
  out.lateralForceN = sanitizeFinite(fy, 0);
  out.rollingResistanceN = sanitizeFinite(rollingResN, 0);
  // Reaction torque exerted by the tyre traction force onto the wheel hub (strict conservation):
  out.reactionTorqueNm = sanitizeFinite(-out.longitudinalForceN * input.wheelRadiusM, 0);
  out.frictionUtilization = fMax > 1e-6 ? clampFinite(combinedMagFinal / fMax, 0, 1, 0) : 0;
  out.combinedLimitApplied = combinedLimitApplied;
  out.slipPowerW = sanitizeFinite(slipPowerW, 0);
  out.aquaplaningFactor = aquaFactor;
  out.camberAngleRad = camberRad;
}
