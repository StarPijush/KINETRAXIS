import { clampFinite, sanitizeFinite } from '../core/SimulationTypes';
import { TyreModel } from '../tyres/TyreModel';
import type { WheelCornerConfig } from '../vehicle/VehicleTypes';
import type { WheelAssemblyState } from './WheelTypes';

const TWO_PI = Math.PI * 2;
const MAX_WHEEL_OMEGA_RAD_S = 450; // ~140 m/s (~500 km/h) safety cap against invalid impulse

export interface TyreStepModifiers {
  readonly gripScale?: number;
  readonly rollingResistanceScale?: number;
  readonly brakingGripScale?: number;
  readonly lateralGripScale?: number;
  readonly sinkageDragCoeff?: number;
  readonly camberAngleRad?: number;
  readonly waterFilmDepthMm?: number;
  readonly pressureBar?: number;
}

/**
 * Single wheel assembly integrating rotational dynamics:
 *
 *   T_net = T_drive + T_tyreReaction - T_brake - T_drag
 *   α_w   = T_net / I_wheel
 *
 * Uses linearized implicit tyre longitudinal damping denominator when in contact
 * so stiff low-speed tyre slip remains rock-solid at 120 Hz without fake speed hacks.
 * Static brake hold prevents zero-crossing sign oscillation.
 */
export class WheelAssembly {
  public readonly config: WheelCornerConfig;
  public readonly tyreModel: TyreModel;

  constructor(config: WheelCornerConfig) {
    this.config = config;
    this.tyreModel = new TyreModel(config.tyreParameterId);
  }

  /**
   * Integrates wheel angular velocity and spin angle for one fixed timestep.
   *
   * @param driveTorqueNm torque delivered from differential (0 for undriven wheels)
   * @param brakeTorqueMagNm total service + handbrake capacity magnitude (>= 0)
   * @param dtS fixed timestep (s)
   */
  private solveSubstep(
    startOmega: number,
    effectiveDrive: number,
    brakeMag: number,
    inContact: boolean,
    normalForceN: number,
    roadFrictionMu: number,
    localLongVelocityMS: number,
    localLatVelocityMS: number,
    dtS: number,
    outTyre: WheelAssemblyState['tyre'],
    bearingDragAddNm = 0,
    viscousDragFactor = 1,
    tyreMods?: TyreStepModifiers,
  ): {
    nextOmega: number;
    alpha: number;
    tyreReactionNm: number;
    totalDragNm: number;
    netTorqueNm: number;
    lockedByBrake: boolean;
  } {
    const cfg = this.config;
    const omega = sanitizeFinite(startOmega, 0);
    // Snapshot prior relaxation memory so bisection probes never double-advance relaxation within one substep
    const prevRelaxFx = outTyre.relaxedLongForceN ?? 0;
    const prevRelaxFy = outTyre.relaxedLatForceN ?? 0;
    const prevRelaxKappa = outTyre.relaxedSlipRatio ?? 0;
    const prevRelaxAlpha = outTyre.relaxedSlipAngleRad ?? 0;
    const evalTyreAt = (w: number): number => {
      if (!inContact) return 0;
      outTyre.relaxedLongForceN = prevRelaxFx;
      outTyre.relaxedLatForceN = prevRelaxFy;
      outTyre.relaxedSlipRatio = prevRelaxKappa;
      outTyre.relaxedSlipAngleRad = prevRelaxAlpha;
      this.tyreModel.evaluateInto(outTyre, {
        normalLoadN: normalForceN,
        roadFrictionMu,
        inContact: true,
        wheelOmegaRadS: w,
        wheelRadiusM: cfg.radiusM,
        localLongVelocityMS,
        localLatVelocityMS,
        gripScale: tyreMods?.gripScale,
        rollingResistanceScale: tyreMods?.rollingResistanceScale,
        brakingGripScale: tyreMods?.brakingGripScale,
        lateralGripScale: tyreMods?.lateralGripScale,
        sinkageDragCoeff: tyreMods?.sinkageDragCoeff,
        camberAngleRad: tyreMods?.camberAngleRad,
        waterFilmDepthMm: tyreMods?.waterFilmDepthMm,
        pressureBar: tyreMods?.pressureBar,
        relaxationDtS: dtS,
        relaxLongitudinal: false,
      });
      return sanitizeFinite(outTyre.reactionTorqueNm, 0);
    };

    const tyreReactionStartNm = evalTyreAt(omega);
    const slipStart = inContact ? outTyre.slipRatio : 0;

    // Bearing + viscous drag oppose rotation (scaled by optional Phase 5.4 damage modifiers)
    const viscousDragNm = cfg.viscousDragNmSPerRad * viscousDragFactor * omega;
    const bearingDir =
      Math.abs(omega) > 1e-3 ? Math.sign(omega) : Math.sign(effectiveDrive + tyreReactionStartNm);
    const totalBearingMag = cfg.bearingDragNm + Math.max(0, bearingDragAddNm);
    const bearingDragNm = Math.abs(omega) > 1e-3 ? bearingDir * totalBearingMag : 0;
    const totalDragNm = viscousDragNm + bearingDragNm;

    // Static brake hold: if nearly stationary and brakes exceed free torque, lock cleanly at 0
    const maxStaticHold = brakeMag + totalBearingMag;
    const isNearlyStopped = Math.abs(omega) < 0.08;
    if (
      isNearlyStopped &&
      brakeMag > 0 &&
      Math.abs(effectiveDrive + tyreReactionStartNm) <= maxStaticHold
    ) {
      const zeroRxn = evalTyreAt(0);
      return {
        nextOmega: 0,
        alpha: 0,
        tyreReactionNm: zeroRxn,
        totalDragNm: 0,
        netTorqueNm: 0,
        lockedByBrake: true,
      };
    }

    const freeTorqueNm = effectiveDrive + tyreReactionStartNm - totalDragNm;
    const brakeDir = Math.abs(omega) > 1e-4 ? Math.sign(omega) : Math.sign(freeTorqueNm);
    const signedBrakeNm = brakeDir * brakeMag;
    const nonTyreDriveNm = sanitizeFinite(effectiveDrive - totalDragNm - signedBrakeNm, 0);
    const netTorqueStartNm = sanitizeFinite(nonTyreDriveNm + tyreReactionStartNm, 0);

    // Linearized implicit predictor (L-stable on linear side of tyre curve)
    let effectiveInertia = cfg.rotationalInertiaKgM2;
    if (inContact && dtS > 0) {
      const slope = this.tyreModel.estimateLongitudinalDampingSlope(
        normalForceN,
        roadFrictionMu,
        localLongVelocityMS,
        omega,
        cfg.radiusM,
        slipStart,
      );
      effectiveInertia += dtS * slope;
    }

    let nextOmega = clampFinite(
      omega + sanitizeFinite(netTorqueStartNm / Math.max(0.05, effectiveInertia), 0) * dtS,
      -MAX_WHEEL_OMEGA_RAD_S,
      MAX_WHEEL_OMEGA_RAD_S,
      0,
    );

    let finalTyreReactionNm = tyreReactionStartNm;
    let finalNetTorqueNm = netTorqueStartNm;

    // Exact 1D implicit backward-Euler refinement whenever the predictor crosses
    // zero-slip rolling speed (ω_road = v_x / R) or shows a sign change in the residual.
    // Eliminates peak-grip ±F_max substep limit cycles while leaving free wheelspin exact.
    if (inContact && dtS > 0 && cfg.radiusM > 0) {
      const invDtI = cfg.rotationalInertiaKgM2 / dtS;
      const g = (w: number): number => invDtI * (w - omega) - nonTyreDriveNm - evalTyreAt(w);
      const omegaRoad = localLongVelocityMS / cfg.radiusM;
      const crossesRoad = (nextOmega - omegaRoad) * (omega - omegaRoad) <= 0;
      const gStart = -netTorqueStartNm;

      if (crossesRoad) {
        let a = omega;
        let b = omegaRoad;
        let ga = gStart;
        let gb = g(b);
        if (ga * gb > 0) {
          // Drive/brake torque pushes genuinely past ω_road; bracket against predictor
          a = omegaRoad;
          ga = gb;
          b = nextOmega;
          gb = g(b);
        }
        if (ga * gb <= 0) {
          let lo = a;
          let hi = b;
          let gLo = ga;
          if (lo > hi) {
            lo = b;
            hi = a;
            gLo = gb;
          }
          for (let k = 0; k < 14; k += 1) {
            const mid = 0.5 * (lo + hi);
            const gMid = g(mid);
            if (Math.abs(gMid) <= 1e-4 || hi - lo <= 1e-5) {
              lo = mid;
              hi = mid;
              break;
            }
            if (gLo * gMid <= 0) {
              hi = mid;
            } else {
              lo = mid;
              gLo = gMid;
            }
          }
          nextOmega = clampFinite(
            0.5 * (lo + hi),
            -MAX_WHEEL_OMEGA_RAD_S,
            MAX_WHEEL_OMEGA_RAD_S,
            0,
          );
          finalTyreReactionNm = evalTyreAt(nextOmega);
          finalNetTorqueNm = sanitizeFinite(nonTyreDriveNm + finalTyreReactionNm, 0);
        } else {
          finalTyreReactionNm = evalTyreAt(nextOmega);
          finalNetTorqueNm = sanitizeFinite(nonTyreDriveNm + finalTyreReactionNm, 0);
        }
      } else {
        // Re-check residual at predicted point to catch near-peak overshoots on same side
        const gPred = g(nextOmega);
        if (gStart * gPred < 0) {
          let lo = omega;
          let hi = nextOmega;
          let gLo = gStart;
          if (lo > hi) {
            lo = nextOmega;
            hi = omega;
            gLo = gPred;
          }
          for (let k = 0; k < 14; k += 1) {
            const mid = 0.5 * (lo + hi);
            const gMid = g(mid);
            if (Math.abs(gMid) <= 1e-4 || hi - lo <= 1e-5) {
              lo = mid;
              hi = mid;
              break;
            }
            if (gLo * gMid <= 0) {
              hi = mid;
            } else {
              lo = mid;
              gLo = gMid;
            }
          }
          nextOmega = clampFinite(
            0.5 * (lo + hi),
            -MAX_WHEEL_OMEGA_RAD_S,
            MAX_WHEEL_OMEGA_RAD_S,
            0,
          );
          finalTyreReactionNm = evalTyreAt(nextOmega);
          finalNetTorqueNm = sanitizeFinite(nonTyreDriveNm + finalTyreReactionNm, 0);
        } else {
          finalTyreReactionNm = evalTyreAt(omega);
        }
      }
    }

    // Prevent brake torque from reversing wheel spin across zero in a single timestep
    if (
      brakeMag > 0 &&
      Math.abs(omega) > 1e-4 &&
      Math.sign(nextOmega) !== Math.sign(omega) &&
      Math.abs(effectiveDrive + finalTyreReactionNm) <= maxStaticHold
    ) {
      nextOmega = 0;
      finalTyreReactionNm = evalTyreAt(0);
      finalNetTorqueNm = 0;
    }

    const alpha =
      dtS > 0 ? sanitizeFinite((nextOmega - omega) / dtS, 0) : 0;

    return {
      nextOmega,
      alpha,
      tyreReactionNm: finalTyreReactionNm,
      totalDragNm,
      netTorqueNm: finalNetTorqueNm,
      lockedByBrake: false,
    };
  }

  /**
   * Integrates wheel angular velocity and spin angle for one fixed timestep (or substep).
   *
   * @param driveTorqueNm torque delivered from differential (0 for undriven wheels)
   * @param brakeTorqueMagNm total service + handbrake capacity magnitude (>= 0)
   * @param dtS fixed timestep or substep (s)
   */
  public integrateRotation(
    state: WheelAssemblyState,
    driveTorqueNm: number,
    brakeTorqueMagNm: number,
    dtS: number,
    bearingDragAddNm = 0,
    viscousDragFactor = 1,
    tyreMods?: TyreStepModifiers,
  ): void {
    const cfg = this.config;
    const effectiveDrive = cfg.isDriven ? sanitizeFinite(driveTorqueNm, 0) : 0;
    const brakeMag = Math.max(0, sanitizeFinite(brakeTorqueMagNm, 0));

    const res = this.solveSubstep(
      state.angularVelocityRadS,
      effectiveDrive,
      brakeMag,
      state.contact.inContact,
      state.contact.normalForceN,
      state.contact.roadFrictionMu,
      state.tyre.localLongVelocityMS,
      state.tyre.localLatVelocityMS,
      dtS,
      state.tyre,
      bearingDragAddNm,
      viscousDragFactor,
      tyreMods,
    );

    if (res.lockedByBrake) {
      state.driveTorqueNm = effectiveDrive;
      state.brakeTorqueNm = brakeMag;
      state.tyreReactionTorqueNm = res.tyreReactionNm;
      state.dragTorqueNm = 0;
      state.netTorqueNm = 0;
      state.angularAccelerationRadS2 = 0;
      state.angularVelocityRadS = 0;
      return;
    }

    let nextAngle = state.spinAngleRad + res.nextOmega * dtS;
    if (Math.abs(nextAngle) >= TWO_PI) {
      nextAngle = nextAngle % TWO_PI;
    }

    state.driveTorqueNm = effectiveDrive;
    state.brakeTorqueNm = brakeMag;
    state.tyreReactionTorqueNm = res.tyreReactionNm;
    state.dragTorqueNm = res.totalDragNm;
    state.netTorqueNm = res.netTorqueNm;
    state.angularAccelerationRadS2 = res.alpha;
    state.angularVelocityRadS = res.nextOmega;
    state.spinAngleRad = nextAngle;
  }

  /**
   * Read-only 4-substep predictor matching VehicleForcePipeline's wheel-tyre loop.
   * Computes the exact free wheel angular velocity (driveTorque = 0) and secant
   * effective rotational inertia (I_eff = dt / (dω/dT)) for implicit clutch coupling,
   * using the exact same solveSubstep integrator as integrateRotation.
   */
  public predictCouplingResponse(
    state: WheelAssemblyState,
    brakeTorqueMagNm: number,
    dtS: number,
    probeDirection: 1 | -1,
    scratchTyre: WheelAssemblyState['tyre'],
  ): { freeOmegaRadS: number; effectiveInertiaKgM2: number } {
    const cfg = this.config;
    const inContact = state.contact.inContact;
    const substeps = inContact ? 4 : 1;
    const subDtS = dtS / substeps;
    const startOmega = sanitizeFinite(state.angularVelocityRadS, 0);
    const brakeMag = Math.max(0, sanitizeFinite(brakeTorqueMagNm, 0));

    const simulate = (driveTorqueNm: number): number => {
      let omega = startOmega;
      const effectiveDrive = cfg.isDriven ? sanitizeFinite(driveTorqueNm, 0) : 0;
      for (let s = 0; s < substeps; s += 1) {
        const res = this.solveSubstep(
          omega,
          effectiveDrive,
          brakeMag,
          inContact,
          state.contact.normalForceN,
          state.contact.roadFrictionMu,
          state.tyre.localLongVelocityMS,
          state.tyre.localLatVelocityMS,
          subDtS,
          scratchTyre,
        );
        omega = res.nextOmega;
      }
      return omega;
    };

    const freeOmegaRadS = simulate(0);
    const probeTorqueMagNm = 35;
    const probeOmegaRadS = simulate(probeDirection * probeTorqueMagNm);
    const dOmega = (probeOmegaRadS - freeOmegaRadS) * probeDirection;

    let effectiveInertiaKgM2 = cfg.rotationalInertiaKgM2;
    if (dtS > 0 && dOmega > 1e-6) {
      effectiveInertiaKgM2 = clampFinite(
        (dtS * probeTorqueMagNm) / dOmega,
        cfg.rotationalInertiaKgM2,
        1e5,
        cfg.rotationalInertiaKgM2,
      );
    } else if (brakeMag > 0) {
      // Wheel is held locked by brake torque against the probe torque
      effectiveInertiaKgM2 = 1e4;
    }

    return { freeOmegaRadS, effectiveInertiaKgM2 };
  }

  /**
   * Read-only 4-substep wheel velocity prediction for a candidate drive torque (N·m).
   * Matches VehicleForcePipeline's exact wheel-tyre substep loop via solveSubstep.
   */
  public predictOmegaForDriveTorque(
    state: WheelAssemblyState,
    driveTorqueNm: number,
    brakeTorqueMagNm: number,
    dtS: number,
    scratchTyre: WheelAssemblyState['tyre'],
    tyreMods?: TyreStepModifiers,
  ): number {
    const cfg = this.config;
    const inContact = state.contact.inContact;
    const substeps = inContact ? 4 : 1;
    const subDtS = dtS / substeps;
    let omega = sanitizeFinite(state.angularVelocityRadS, 0);
    const brakeMag = Math.max(0, sanitizeFinite(brakeTorqueMagNm, 0));
    const effectiveDrive = cfg.isDriven ? sanitizeFinite(driveTorqueNm, 0) : 0;

    for (let s = 0; s < substeps; s += 1) {
      const res = this.solveSubstep(
        omega,
        effectiveDrive,
        brakeMag,
        inContact,
        state.contact.normalForceN,
        state.contact.roadFrictionMu,
        state.tyre.localLongVelocityMS,
        state.tyre.localLatVelocityMS,
        subDtS,
        scratchTyre,
        0,
        1,
        tyreMods,
      );
      omega = res.nextOmega;
    }
    return omega;
  }
}
