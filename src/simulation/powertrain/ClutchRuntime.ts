import type { SimulationConfig } from '../core/SimulationConfig';
import { clampFinite, sanitizeFinite, type ClutchRuntimeState } from '../core/SimulationTypes';

/**
 * Continuous bite-point viscous + torque-capped clutch coupling with
 * thermal fade, disc wear, and real slip-power dissipation output.
 *
 * Engagement curve (pedal 0 = up/engaged, 1 = down/disengaged):
 *   - pedal >= biteStartPedal -> 0 (fully disengaged)
 *   - pedal <= biteEndPedal   -> 1 (fully engaged)
 *   - inside [biteEnd, biteStart] -> smooth cubic Hermite ramp (3t^2 - 2t^3)
 */
export class ClutchRuntime {
  private readonly maxCapacityTorqueNm: number;
  private readonly dampingNmSPerRad: number;
  private readonly biteStartPedal: number;
  private readonly biteEndPedal: number;

  constructor(peakEngineTorqueNm: number, config: SimulationConfig) {
    this.maxCapacityTorqueNm = Math.max(100, peakEngineTorqueNm * config.clutchCapacitySafetyFactor);
    this.dampingNmSPerRad = config.clutchCouplingDampingNmSPerRad;
    this.biteStartPedal = clampFinite(config.clutchBiteStartPedal ?? 0.94, 0.4, 1.0, 0.94);
    this.biteEndPedal = clampFinite(config.clutchBiteEndPedal ?? 0.06, 0.0, this.biteStartPedal - 0.1, 0.06);
  }

  public get capacityTorqueNm(): number {
    return this.maxCapacityTorqueNm;
  }

  public get bitePointPedal(): number {
    return 0.5 * (this.biteStartPedal + this.biteEndPedal);
  }

  /** Evaluates continuous friction-zone engagement in [0, 1] from pedal input [0, 1]. */
  public computeEngagementFromPedal(pedalInput: number): number {
    const p = clampFinite(pedalInput, 0, 1, 0);
    if (p >= this.biteStartPedal) return 0;
    if (p <= this.biteEndPedal) return 1;
    const t = (this.biteStartPedal - p) / Math.max(1e-4, this.biteStartPedal - this.biteEndPedal);
    return clampFinite(t * t * (3 - 2 * t), 0, 1, 0);
  }

  private getEffectiveMaxCapacity(state: ClutchRuntimeState): number {
    const thermal = clampFinite(state.thermalCapacityFactor ?? 1, 0.05, 1, 1);
    const wear = clampFinite(state.wearCapacityFactor ?? 1, 0.05, 1, 1);
    const dmg = clampFinite(state.damageCapacityFactor ?? 1, 0, 1, 1);
    return state.failed ? 0 : this.maxCapacityTorqueNm * thermal * wear * dmg;
  }

  /**
   * Computes transmitted torque from engine crankshaft to gearbox input shaft.
   * Convention: positive torque drives the gearbox forward relative to engine rotation.
   *
   * @param pedalInput 0 = fully engaged (pedal up), 1 = fully disengaged (pedal down)
   * @param engineOmegaRadS crankshaft angular velocity (rad/s)
   * @param gearboxInputOmegaRadS gearbox input shaft angular velocity (rad/s)
   * @param effectiveInertiaKgM2 reduced inertia pair used to prevent explicit Euler overshoot at 120 Hz
   * @param dtS fixed simulation timestep (s)
   */
  public evaluate(
    state: ClutchRuntimeState,
    pedalInput: number,
    engineOmegaRadS: number,
    gearboxInputOmegaRadS: number,
    gearConnected: boolean,
    effectiveInertiaKgM2: number,
    dtS: number,
  ): number {
    const clampedPedal = clampFinite(pedalInput, 0, 1, 0);
    const engagement = this.computeEngagementFromPedal(clampedPedal);
    const effCapacity = this.getEffectiveMaxCapacity(state);

    state.pedalInput = clampedPedal;
    state.engagement = engagement;
    state.bitePointPedal = this.bitePointPedal;
    state.maxCapacityTorqueNm = effCapacity;

    if (!gearConnected || engagement <= 1e-4 || effCapacity <= 1e-4) {
      state.slipping = false;
      state.slipRadS = 0;
      state.transmittedTorqueNm = 0;
      state.slipPowerW = 0;
      return 0;
    }

    const slipRadS = sanitizeFinite(engineOmegaRadS - gearboxInputOmegaRadS, 0);
    const maxTorque = effCapacity * engagement;

    // Stability bound: limit torque so Δω cannot invert sign inside a single fixed timestep dt
    const stabilityTorqueCap =
      dtS > 0 && effectiveInertiaKgM2 > 0
        ? (Math.abs(slipRadS) * effectiveInertiaKgM2) / dtS * 0.85
        : maxTorque;

    const rawTorque = slipRadS * this.dampingNmSPerRad * engagement;
    const clampedMag = Math.min(Math.abs(rawTorque), maxTorque, Math.max(0, stabilityTorqueCap));
    const transmittedTorqueNm = rawTorque === 0 ? 0 : Math.sign(rawTorque) * clampedMag;

    state.slipRadS = slipRadS;
    state.slipping = Math.abs(slipRadS) > 2.5 && engagement > 0.05;
    state.transmittedTorqueNm = sanitizeFinite(transmittedTorqueNm, 0);
    state.slipPowerW = Math.abs(state.transmittedTorqueNm * slipRadS);
    return state.transmittedTorqueNm;
  }

  /**
   * Unconditionally stable backward-Euler implicit coupling between engine crankshaft
   * and driven wheel shafts across the viscous torque-capped clutch:
   *
   *   ω_e' = ω_e + (dt / I_e) * (T_e - T_c)
   *   ω_w' = ω_w_free + (dt / I_w_eff) * (r * η / n_d) * T_c
   *   T_c  = c_eff * (ω_e' - r * ω_w'),   |T_c| <= T_max * engagement
   *
   * Closed-form solution:
   *   T_c = clamp( c_eff * (ω_e_free - r * ω_w_free) / (1 + c_eff * dt * (1/I_e + r²·η/(n_d·I_w_eff))), ±T_max )
   *
   * Because the denominator is strictly >= 1 and scales with r², the error eigenvalue
   * lies in (0, 1) for every gear ratio, inertia, tyre stiffness, and timestep —
   * eliminating explicit period-2 bang-bang limit cycles without artificial velocity clamping.
   */
  public evaluateImplicit(
    state: ClutchRuntimeState,
    params: {
      pedalInput: number;
      engineOmegaRadS: number;
      engineNetTorqueNm: number;
      engineInertiaKgM2: number;
      engineFree: boolean;
      gearboxInputOmegaRadS: number;
      gearConnected: boolean;
      signedTotalRatio: number;
      drivetrainEfficiency: number;
      drivenWheelCount: number;
      wheelEffectiveInertiaKgM2: number;
      wheelFreeOmegaRadS: number;
      dtS: number;
    },
  ): number {
    const clampedPedal = clampFinite(params.pedalInput, 0, 1, 0);
    const engagement = this.computeEngagementFromPedal(clampedPedal);
    const effCapacity = this.getEffectiveMaxCapacity(state);

    state.pedalInput = clampedPedal;
    state.engagement = engagement;
    state.bitePointPedal = this.bitePointPedal;
    state.maxCapacityTorqueNm = effCapacity;

    if (!params.gearConnected || engagement <= 1e-4 || effCapacity <= 1e-4 || params.signedTotalRatio === 0) {
      state.slipping = false;
      state.slipRadS = 0;
      state.transmittedTorqueNm = 0;
      state.slipPowerW = 0;
      return 0;
    }

    const dtS = Math.max(0, sanitizeFinite(params.dtS, 0));
    const cEff = this.dampingNmSPerRad * engagement;
    const maxTorque = effCapacity * engagement;

    const r = sanitizeFinite(params.signedTotalRatio, 0);
    const nAbs = Math.abs(r);
    const eff = clampFinite(params.drivetrainEfficiency, 0, 1, 1);
    const nDriven = Math.max(1, params.drivenWheelCount);
    const iEng = Math.max(1e-4, sanitizeFinite(params.engineInertiaKgM2, 0.1));
    const iWheelEff = Math.max(1e-4, sanitizeFinite(params.wheelEffectiveInertiaKgM2, 1));

    const engFreeOmega = params.engineFree
      ? params.engineOmegaRadS + (params.engineNetTorqueNm / iEng) * dtS
      : params.engineOmegaRadS;
    const freeSlipRadS = sanitizeFinite(engFreeOmega - params.wheelFreeOmegaRadS * r, 0);

    const invEngTerm = params.engineFree ? 1 / iEng : 0;
    const invWheelTerm = (nAbs * nAbs * eff) / (nDriven * iWheelEff);
    const denom = 1 + cEff * dtS * (invEngTerm + invWheelTerm);

    const rawTorque = denom > 0 ? (cEff * freeSlipRadS) / denom : 0;
    const transmittedTorqueNm = clampFinite(rawTorque, -maxTorque, maxTorque, 0);
    const slipRadS = sanitizeFinite(params.engineOmegaRadS - params.gearboxInputOmegaRadS, 0);

    state.slipRadS = slipRadS;
    state.slipping = Math.abs(slipRadS) > 2.5 && engagement > 0.05;
    state.transmittedTorqueNm = sanitizeFinite(transmittedTorqueNm, 0);
    state.slipPowerW = Math.abs(state.transmittedTorqueNm * slipRadS);
    return state.transmittedTorqueNm;
  }

  /**
   * Exact nonlinear backward-Euler coupling between crankshaft and driven wheels
   * solved via monotone 1D bisection on [-maxTorque, +maxTorque]:
   *
   *   h(T_c) = T_c - clamp(c_eff * (ω_e'(T_c) - r * ω_w'(T_c)), ±maxTorque) = 0
   *
   * Because ω_e'(T_c) is non-increasing and r * ω_w'(T_c) is non-decreasing in T_c
   * for both forward and reverse gears, h(T_c) is strictly increasing with a unique
   * global root — completely eliminating regime-transition limit cycles between
   * peak tyre grip and deep wheelspin.
   */
  public evaluateCoupled(
    state: ClutchRuntimeState,
    params: {
      pedalInput: number;
      engineOmegaRadS: number;
      engineNetTorqueNm: number;
      engineInertiaKgM2: number;
      engineFree: boolean;
      gearboxInputOmegaRadS: number;
      gearConnected: boolean;
      signedTotalRatio: number;
      drivetrainEfficiency: number;
      drivenWheelCount: number;
      predictWheelOmega: (perWheelDriveTorqueNm: number) => number;
      dtS: number;
    },
  ): number {
    const clampedPedal = clampFinite(params.pedalInput, 0, 1, 0);
    const engagement = this.computeEngagementFromPedal(clampedPedal);
    const effCapacity = this.getEffectiveMaxCapacity(state);

    state.pedalInput = clampedPedal;
    state.engagement = engagement;
    state.bitePointPedal = this.bitePointPedal;
    state.maxCapacityTorqueNm = effCapacity;

    if (!params.gearConnected || engagement <= 1e-4 || effCapacity <= 1e-4 || params.signedTotalRatio === 0) {
      state.slipping = false;
      state.slipRadS = 0;
      state.transmittedTorqueNm = 0;
      state.slipPowerW = 0;
      return 0;
    }

    const dtS = Math.max(0, sanitizeFinite(params.dtS, 0));
    const cEff = this.dampingNmSPerRad * engagement;
    const maxTorque = effCapacity * engagement;
    const r = sanitizeFinite(params.signedTotalRatio, 0);
    const eff = clampFinite(params.drivetrainEfficiency, 0, 1, 1);
    const nDriven = Math.max(1, params.drivenWheelCount);
    const iEng = Math.max(1e-4, sanitizeFinite(params.engineInertiaKgM2, 0.1));
    const drivePerClutchNm = (r * eff) / nDriven;

    const residual = (tc: number): number => {
      const engNext = params.engineFree
        ? Math.max(0, params.engineOmegaRadS + ((params.engineNetTorqueNm - tc) / iEng) * dtS)
        : params.engineOmegaRadS;
      const wheelNext = params.predictWheelOmega(tc * drivePerClutchNm);
      const target = clampFinite(cEff * (engNext - r * wheelNext), -maxTorque, maxTorque, 0);
      return tc - target;
    };

    let transmittedTorqueNm: number;
    if (residual(maxTorque) <= 0) {
      transmittedTorqueNm = maxTorque;
    } else if (residual(-maxTorque) >= 0) {
      transmittedTorqueNm = -maxTorque;
    } else {
      let lo = -maxTorque;
      let hi = maxTorque;
      for (let i = 0; i < 24; i += 1) {
        const mid = 0.5 * (lo + hi);
        const rMid = residual(mid);
        if (Math.abs(rMid) <= 1e-5 || hi - lo <= 1e-4) {
          lo = mid;
          hi = mid;
          break;
        }
        if (rMid < 0) {
          lo = mid;
        } else {
          hi = mid;
        }
      }
      transmittedTorqueNm = 0.5 * (lo + hi);
    }

    const slipRadS = sanitizeFinite(params.engineOmegaRadS - params.gearboxInputOmegaRadS, 0);
    state.slipRadS = slipRadS;
    state.slipping = Math.abs(slipRadS) > 2.5 && engagement > 0.05;
    state.transmittedTorqueNm = sanitizeFinite(transmittedTorqueNm, 0);
    state.slipPowerW = Math.abs(state.transmittedTorqueNm * slipRadS);
    return state.transmittedTorqueNm;
  }
}
