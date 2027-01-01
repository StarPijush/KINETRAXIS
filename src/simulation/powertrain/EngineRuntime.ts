import type { EngineRuntimeProfile } from '../../engineering/engine/compiler/EngineRuntimeProfile';
import { interpolateRpmTableOrNull } from '../../engineering/engine/performance/PerformanceInterpolation';
import {
  calculateAngularVelocityFromRpm,
  calculateRpmFromAngularVelocity,
} from '../../engineering/vehicle/calculations/engineCalculations';
import type { SimulationConfig } from '../core/SimulationConfig';
import {
  clampFinite,
  sanitizeFinite,
  type EngineRuntimeState,
  type SimulationWarning,
} from '../core/SimulationTypes';

export interface EngineStepOutput {
  netTorqueNm: number;
  grossTorqueNm: number;
  brakeTorqueNm: number;
  fuelFlowKgS: number;
  boostGaugePa: number;
  volumetricEfficiency: number;
  enginePowerWatts: number;
  revLimiterCutActive: boolean;
  atRedline: boolean;
  overRev: boolean;
  stallDetected: boolean;
  stallingWarning?: boolean;
}

export interface EngineStartRequestParams {
  readonly selectedGear: number;
  readonly clutchPedalInput: number;
  readonly vehicleSpeedMS: number;
  readonly hasCriticalFault?: boolean;
  readonly tick: number;
}

/**
 * Runtime execution wrapper around Phase 1 immutable EngineRuntimeProfile lookup tables.
 * Zero thermodynamic equations are duplicated here.
 */
export class EngineRuntime {
  public readonly profile: EngineRuntimeProfile;
  private readonly minLookupRpm: number;
  private readonly maxLookupRpm: number;

  constructor(profile: EngineRuntimeProfile) {
    if (profile.lookupTables.wotTorqueNmByRpm.length < 2) {
      throw new RangeError('EngineRuntimeProfile must provide at least 2 WOT torque lookup points.');
    }
    if (!Number.isFinite(profile.estimatedInertiaKgM2) || profile.estimatedInertiaKgM2 <= 0) {
      throw new RangeError(`Invalid engine inertia: ${profile.estimatedInertiaKgM2}`);
    }
    this.profile = profile;
    this.minLookupRpm = profile.lookupTables.wotTorqueNmByRpm[0].rpm;
    this.maxLookupRpm =
      profile.lookupTables.wotTorqueNmByRpm[profile.lookupTables.wotTorqueNmByRpm.length - 1].rpm;
  }

  /** Evaluates instantaneous engine torque/fuel/boost from validated Phase 1 lookup tables. */
  public evaluateTorque(
    rpm: number,
    throttle: number,
    stalled: boolean,
    config: SimulationConfig,
    options?: {
      readonly ignitionOn?: boolean;
      readonly shuttingDown?: boolean;
      readonly failed?: boolean;
      readonly fuelAvailable?: boolean;
      readonly thermalTorqueFactor?: number;
      readonly extraFrictionNm?: number;
    },
  ): EngineStepOutput {
    const safeRpm = clampFinite(rpm, 0, this.profile.overRevLimitRpm * 1.4, 0);
    const safeThrottle = clampFinite(throttle, 0, 1, 0);
    const omega = calculateAngularVelocityFromRpm(safeRpm);

    if (stalled || safeRpm <= 10) {
      return {
        netTorqueNm: 0,
        grossTorqueNm: 0,
        brakeTorqueNm: 0,
        fuelFlowKgS: 0,
        boostGaugePa: 0,
        volumetricEfficiency: 0,
        enginePowerWatts: 0,
        revLimiterCutActive: false,
        atRedline: false,
        overRev: false,
        stallDetected: true,
      };
    }

    // Clamp strictly to Phase 1 validated lookup range for table queries (never extrapolate silently)
    const lookupRpm = clampFinite(safeRpm, this.minLookupRpm, this.maxLookupRpm, this.minLookupRpm);

    const wotTorqueNm =
      interpolateRpmTableOrNull(this.profile.lookupTables.wotTorqueNmByRpm, lookupRpm) ?? 0;
    const wotFuelFlowKgS =
      interpolateRpmTableOrNull(this.profile.lookupTables.wotFuelFlowKgSByRpm, lookupRpm) ?? 0;
    const wotBoostPa =
      interpolateRpmTableOrNull(this.profile.lookupTables.wotBoostPaByRpm, lookupRpm) ?? 0;
    const wotVe =
      interpolateRpmTableOrNull(this.profile.lookupTables.wotVolumetricEfficiencyByRpm, lookupRpm) ??
      0;

    const ignitionOn = options?.ignitionOn ?? true;
    const shuttingDown = options?.shuttingDown ?? false;
    const failed = options?.failed ?? false;
    const fuelAvailable = options?.fuelAvailable ?? true;
    const fuelEnabled = ignitionOn && !shuttingDown && !failed && fuelAvailable;
    const thermalScale = clampFinite(options?.thermalTorqueFactor ?? 1, 0, 1.05, 1);
    const extraFrictionNm = Math.max(0, sanitizeFinite(options?.extraFrictionNm ?? 0, 0));

    // Smooth non-linear throttle torque shaping with mild engine-braking drag at closed throttle
    const effectiveThrottle = Math.pow(safeThrottle, 0.85);
    const closedThrottleDragNm =
      -(0.12 * Math.max(40, this.profile.peakTorqueNm) * (safeRpm / Math.max(1000, this.profile.redlineRpm)));

    // Hold the validated min-lookup torque floor down to stallRpmThreshold so clutch
    // launches from idle pull away smoothly without dead bogging; taper smoothly below stall.
    let subIdleTorqueScale = 1.0;
    if (safeRpm < config.stallRpmThreshold) {
      const stallRpm = Math.max(100, config.stallRpmThreshold);
      subIdleTorqueScale = 0.65 + 0.35 * clampFinite(safeRpm / stallRpm, 0, 1, 0);
    }

    const atRedline = safeRpm >= this.profile.redlineRpm;
    const overRev = safeRpm > this.profile.overRevLimitRpm;
    const revLimiterCutActive = fuelEnabled && config.enableRevLimiter && atRedline;

    // Soft fuel-cut rev limiter tapers combustion torque smoothly inside [redline, redline + 120]
    let limiterScale = 1.0;
    if (revLimiterCutActive) {
      const overshoot = safeRpm - this.profile.redlineRpm;
      limiterScale = clampFinite(1 - overshoot / 120, 0, 1, 0);
    }

    // Idle speed governor:
    // - Fades smoothly to zero above ~22% throttle so it NEVER surges quarter/half-throttle launches.
    // - Tapers smoothly off near stallRpmThreshold so there is zero discontinuous step cliff in torque.
    const idleErrorRpm = this.profile.idleRpm - safeRpm;
    let idleAssistTorqueNm = 0;
    if (fuelEnabled && idleErrorRpm > 0) {
      const throttleFade = clampFinite(1 - safeThrottle / 0.22, 0, 1, 0);
      const stallFloor = Math.max(100, config.stallRpmThreshold * 0.85);
      const stallRampTop = Math.max(stallFloor + 120, config.stallRpmThreshold * 1.45);
      const rpmFade = clampFinite((safeRpm - stallFloor) / (stallRampTop - stallFloor), 0, 1, 0);
      const rawIdleAssist = clampFinite(idleErrorRpm * 0.15, 0, this.profile.peakTorqueNm * 0.22, 0);
      idleAssistTorqueNm = rawIdleAssist * throttleFade * rpmFade;
    }

    const combustionTorqueNm = fuelEnabled
      ? Math.max(0, wotTorqueNm) * subIdleTorqueScale * effectiveThrottle * limiterScale * thermalScale
      : 0;
    const grossTorqueNm = sanitizeFinite(combustionTorqueNm + idleAssistTorqueNm * thermalScale, 0);
    const shutdownStaticDragNm = !fuelEnabled && safeRpm > 0 ? -8.0 : 0;
    const engineBrakeNm =
      (fuelEnabled ? 1 - effectiveThrottle : 1) * closedThrottleDragNm +
      shutdownStaticDragNm -
      extraFrictionNm;
    const netTorqueNm = sanitizeFinite(grossTorqueNm + engineBrakeNm, 0);
    const enginePowerWatts = sanitizeFinite(netTorqueNm * omega, 0);

    // Overrun fuel cut when coasting off-throttle above idle + 450 RPM
    const overrunFuelCut = safeThrottle < 0.02 && safeRpm > this.profile.idleRpm + 450;
    const idleFuelFlow = wotFuelFlowKgS * 0.14;
    const fuelFlowKgS = sanitizeFinite(
      !fuelEnabled || overrunFuelCut || (revLimiterCutActive && limiterScale <= 0.05)
        ? 0
        : Math.max(idleFuelFlow, wotFuelFlowKgS * effectiveThrottle * limiterScale),
      0,
    );

    const stallDetected =
      safeRpm < config.stallRpmThreshold && (safeThrottle < 0.08 || !fuelEnabled);
    const stallingWarning =
      fuelEnabled &&
      !stallDetected &&
      safeRpm < config.stallRpmThreshold * 1.42;

    return {
      netTorqueNm,
      grossTorqueNm,
      brakeTorqueNm: Math.abs(Math.min(0, engineBrakeNm)),
      fuelFlowKgS,
      boostGaugePa: fuelEnabled ? Math.max(0, wotBoostPa * effectiveThrottle * limiterScale) : 0,
      volumetricEfficiency: clampFinite(wotVe * (0.4 + 0.6 * effectiveThrottle), 0, 1.5, 0),
      enginePowerWatts,
      revLimiterCutActive,
      atRedline,
      overRev,
      stallDetected,
      stallingWarning,
    };
  }

  /**
   * Integrates engine crankshaft angular velocity given net engine torque minus
   * clutch reaction torque load.
   */
  public integrate(
    state: EngineRuntimeState,
    clutchLoadTorqueNm: number,
    throttle: number,
    dtS: number,
    config: SimulationConfig,
    tick: number,
    warnings: SimulationWarning[],
    precomputedOutput?: EngineStepOutput,
  ): void {
    const output =
      precomputedOutput ??
      this.evaluateTorque(
        state.rpm,
        throttle,
        state.status === 'STALLED' || state.status === 'OFF' || state.status === 'FAILED',
        config,
        {
          ignitionOn: state.ignitionOn ?? true,
          shuttingDown: state.shuttingDown ?? false,
          failed: state.status === 'FAILED',
          fuelAvailable: state.fuelAvailable ?? true,
        },
      );

    if (state.status === 'FAILED' || state.operationState === 'FAILED') {
      state.rpm = 0;
      state.angularVelocityRadS = 0;
      state.grossTorqueNm = 0;
      state.netTorqueNm = 0;
      state.brakeTorqueNm = 0;
      state.enginePowerWatts = 0;
      state.fuelFlowKgS = 0;
      state.boostGaugePa = 0;
      state.status = 'FAILED';
      state.operationState = 'FAILED';
      state.stallDetected = true;
      state.starterActive = false;
      return;
    }

    if (state.shuttingDown && state.rpm <= 120) {
      state.rpm = 0;
      state.angularVelocityRadS = 0;
      state.grossTorqueNm = 0;
      state.netTorqueNm = 0;
      state.brakeTorqueNm = 0;
      state.enginePowerWatts = 0;
      state.fuelFlowKgS = 0;
      state.boostGaugePa = 0;
      state.volumetricEfficiency = 0;
      state.status = 'OFF';
      state.operationState = 'OFF';
      state.shuttingDown = false;
      state.stallDetected = false;
      state.atRedline = false;
      state.overRev = false;
      state.revLimiterCutActive = false;
      return;
    }

    if (output.stallDetected && !state.shuttingDown) {
      state.rpm = 0;
      state.angularVelocityRadS = 0;
      state.throttle = throttle;
      state.grossTorqueNm = 0;
      state.netTorqueNm = 0;
      state.brakeTorqueNm = 0;
      state.enginePowerWatts = 0;
      state.fuelFlowKgS = 0;
      state.boostGaugePa = 0;
      state.volumetricEfficiency = 0;
      state.status = state.ignitionOn === false ? 'OFF' : 'STALLED';
      state.operationState = state.ignitionOn === false ? 'OFF' : 'STALLED';
      state.atRedline = false;
      state.overRev = false;
      state.stallDetected = true;
      state.revLimiterCutActive = false;
      state.hardStallTimerS = 0;
      if (state.ignitionOn !== false) {
        warnings.push({
          code: 'ENGINE_STALLED',
          severity: 'warning',
          message: `Engine stalled below ${config.stallRpmThreshold} RPM.`,
          tick,
        });
      }
      return;
    }

    const totalTorqueNm = sanitizeFinite(output.netTorqueNm - clutchLoadTorqueNm, 0);
    const angularAccelRadS2 = totalTorqueNm / this.profile.estimatedInertiaKgM2;
    const nextOmega = clampFinite(
      state.angularVelocityRadS + angularAccelRadS2 * dtS,
      0,
      calculateAngularVelocityFromRpm(this.profile.overRevLimitRpm * 1.4),
      0,
    );
    const nextRpm = calculateRpmFromAngularVelocity(nextOmega);

    state.angularVelocityRadS = nextOmega;
    state.rpm = nextRpm;
    state.throttle = throttle;
    state.grossTorqueNm = output.grossTorqueNm;
    state.netTorqueNm = output.netTorqueNm;
    state.brakeTorqueNm = output.brakeTorqueNm;
    state.enginePowerWatts = sanitizeFinite(output.netTorqueNm * nextOmega, 0);
    state.fuelFlowKgS = output.fuelFlowKgS;
    state.boostGaugePa = output.boostGaugePa;
    state.volumetricEfficiency = output.volumetricEfficiency;
    state.atRedline = nextRpm >= this.profile.redlineRpm;
    state.overRev = nextRpm > this.profile.overRevLimitRpm;
    const hardStallRpm = Math.max(120, config.stallRpmThreshold * 0.42);
    const hardStallDurationS = 0.35;
    if (!state.shuttingDown && nextRpm < hardStallRpm) {
      state.hardStallTimerS = (state.hardStallTimerS ?? 0) + Math.max(0, dtS);
    } else {
      state.hardStallTimerS = 0;
    }
    state.stallDetected =
      !state.shuttingDown &&
      ((state.hardStallTimerS ?? 0) >= hardStallDurationS ||
        (nextRpm < config.stallRpmThreshold && throttle < 0.08));
    state.revLimiterCutActive = output.revLimiterCutActive;

    // Alternator recharges battery while engine runs
    if (!state.shuttingDown && nextRpm > config.stallRpmThreshold) {
      const chargeRate = 0.008 * clampFinite(nextRpm / 2000, 0.4, 1.5, 1.0);
      state.batteryCharge = clampFinite((state.batteryCharge ?? 1) + chargeRate * dtS, 0, 1, 1);
      state.batteryVoltageV = 13.6 + 0.6 * (state.batteryCharge ?? 1);
    } else {
      state.batteryVoltageV = 11.4 + 1.2 * (state.batteryCharge ?? 1);
    }

    // Severe sustained over-rev damage accumulation -> mechanical failure
    if (state.overRev) {
      const severity = clampFinite(
        (nextRpm - this.profile.overRevLimitRpm) / 1000,
        0.1,
        3.0,
        0.2,
      );
      const nextDmg = clampFinite((state.overRevDamageAccum ?? 0) + severity * 0.22 * dtS, 0, 1, 0);
      state.overRevDamageAccum = nextDmg;
      if (nextDmg >= 1.0) {
        state.status = 'FAILED';
        state.operationState = 'FAILED';
        state.rpm = 0;
        state.angularVelocityRadS = 0;
        state.grossTorqueNm = 0;
        state.netTorqueNm = 0;
        state.fuelFlowKgS = 0;
        warnings.push({
          code: 'ENGINE_FAILED',
          severity: 'critical',
          message: `Engine suffered catastrophic mechanical failure from sustained over-rev (${Math.round(nextRpm)} RPM).`,
          tick,
        });
        return;
      }
      state.status = 'OVER_REV';
      state.operationState = 'RUNNING';
      warnings.push({
        code: 'ENGINE_OVER_REV',
        severity: 'critical',
        message: `Engine exceeded over-rev limit (${Math.round(nextRpm)} > ${this.profile.overRevLimitRpm} RPM).`,
        tick,
      });
    } else if (state.shuttingDown) {
      if (nextRpm <= 40) {
        state.shuttingDown = false;
        state.status = 'OFF';
        state.operationState = 'OFF';
        state.rpm = 0;
        state.angularVelocityRadS = 0;
        state.grossTorqueNm = 0;
        state.netTorqueNm = 0;
        state.fuelFlowKgS = 0;
      } else {
        state.status = 'SHUTTING_DOWN';
        state.operationState = 'SHUTTING_DOWN';
      }
    } else if (state.revLimiterCutActive) {
      state.status = 'REV_LIMITED';
      state.operationState = 'RUNNING';
      warnings.push({
        code: 'REV_LIMITER_ACTIVE',
        severity: 'info',
        message: `Rev limiter fuel cut active at ${Math.round(nextRpm)} RPM.`,
        tick,
      });
    } else if (state.stallDetected) {
      state.status = 'STALLED';
      state.operationState = 'STALLED';
      state.rpm = 0;
      state.angularVelocityRadS = 0;
    } else if (output.stallingWarning) {
      state.status = 'RUNNING';
      state.operationState = 'STALLING';
    } else if (nextRpm <= this.profile.idleRpm * 1.1 && throttle < 0.03) {
      state.status = 'IDLE';
      state.operationState = 'RUNNING';
    } else {
      state.status = 'RUNNING';
      state.operationState = 'RUNNING';
    }
  }

  /**
   * Validates and initiates a physical starter-motor cranking sequence.
   * - Neutral (0): allowed without clutch (if safe speed & no critical fault).
   * - Forward (1..N) or Reverse (-1): requires clutch >= starterClutchThreshold AND safe speed.
   * - Already running: returns false with ALREADY_RUNNING feedback and NEVER resets engine state.
   */
  public requestStart(
    state: EngineRuntimeState,
    config: SimulationConfig,
    params: EngineStartRequestParams,
    warnings: SimulationWarning[],
  ): boolean {
    const holdTicks = config.starterFeedbackHoldTicks;
    const isRunning =
      state.status === 'IDLE' ||
      state.status === 'RUNNING' ||
      state.status === 'REV_LIMITED' ||
      state.status === 'OVER_REV';

    if (isRunning) {
      const message = 'Engine is already running.';
      state.starterLastFeedback = {
        status: 'ALREADY_RUNNING',
        reason: 'ALREADY_RUNNING',
        message,
        tick: params.tick,
        expiresAtTick: params.tick + holdTicks,
      };
      return false;
    }

    // Already cranking: ignore duplicate button press without resetting timer/RPM
    if (state.starterActive || state.status === 'STARTING' || state.status === 'CRANKING') {
      return false;
    }

    if (state.status === 'FAILED' || state.operationState === 'FAILED') {
      const message = 'Cannot start engine: mechanical failure.';
      state.starterLastFeedback = {
        status: 'REJECTED',
        reason: 'ENGINE_FAILED',
        message,
        tick: params.tick,
        expiresAtTick: params.tick + holdTicks,
      };
      warnings.push({ code: 'ENGINE_START_REJECTED', severity: 'critical', message, tick: params.tick });
      return false;
    }

    if (state.ignitionOn === false) {
      const message = 'Ignition is OFF. Turn ignition ON to start engine.';
      state.starterLastFeedback = {
        status: 'REJECTED',
        reason: 'IGNITION_OFF',
        message,
        tick: params.tick,
        expiresAtTick: params.tick + holdTicks,
      };
      warnings.push({ code: 'ENGINE_START_REJECTED', severity: 'warning', message, tick: params.tick });
      return false;
    }

    if ((state.batteryCharge ?? 1) <= 0.05) {
      const message = 'Cannot start engine: battery depleted.';
      state.starterLastFeedback = {
        status: 'REJECTED',
        reason: 'BATTERY_DEAD',
        message,
        tick: params.tick,
        expiresAtTick: params.tick + holdTicks,
      };
      warnings.push({ code: 'ENGINE_START_REJECTED', severity: 'warning', message, tick: params.tick });
      return false;
    }

    if ((state.starterHealth ?? 1) <= 0.05) {
      const message = 'Cannot start engine: starter motor failed.';
      state.starterLastFeedback = {
        status: 'REJECTED',
        reason: 'STARTER_FAILED',
        message,
        tick: params.tick,
        expiresAtTick: params.tick + holdTicks,
      };
      warnings.push({ code: 'ENGINE_START_REJECTED', severity: 'warning', message, tick: params.tick });
      return false;
    }

    if (params.hasCriticalFault) {
      const message = 'Cannot start engine: critical fault active.';
      state.starterLastFeedback = {
        status: 'REJECTED',
        reason: 'CRITICAL_FAULT',
        message,
        tick: params.tick,
        expiresAtTick: params.tick + holdTicks,
      };
      warnings.push({
        code: 'ENGINE_START_REJECTED',
        severity: 'warning',
        message,
        tick: params.tick,
      });
      return false;
    }

    const speedAbs = Number.isFinite(params.vehicleSpeedMS) ? Math.abs(params.vehicleSpeedMS) : 0;
    if (speedAbs > config.starterMaxVehicleSpeedMS) {
      const message = `Stop vehicle (below ${(config.starterMaxVehicleSpeedMS * 3.6).toFixed(0)} km/h) to start engine.`;
      state.starterLastFeedback = {
        status: 'REJECTED',
        reason: 'VEHICLE_MOVING',
        message,
        tick: params.tick,
        expiresAtTick: params.tick + holdTicks,
      };
      warnings.push({
        code: 'ENGINE_START_REJECTED',
        severity: 'warning',
        message,
        tick: params.tick,
      });
      return false;
    }

    if (params.selectedGear !== 0) {
      const safeClutch = clampFinite(params.clutchPedalInput, 0, 1, 0);
      if (safeClutch < config.starterClutchThreshold) {
        const message = `Hold clutch (${Math.round(config.starterClutchThreshold * 100)}%) to start in gear.`;
        state.starterLastFeedback = {
          status: 'REJECTED',
          reason: 'IN_GEAR_CLUTCH_REQUIRED',
          message,
          tick: params.tick,
          expiresAtTick: params.tick + holdTicks,
        };
        warnings.push({
          code: 'ENGINE_START_REJECTED',
          severity: 'warning',
          message,
          tick: params.tick,
        });
        return false;
      }
    }

    state.starterActive = true;
    state.starterElapsedS = 0;
    state.shuttingDown = false;
    state.crankAttempts = (state.crankAttempts ?? 0) + 1;
    // Keep legacy status='STARTING' for Phase 4.4.4 compatibility while exposing canonical CRANKING in operationState
    state.status = 'STARTING';
    state.operationState = 'CRANKING';
    state.stallDetected = false;
    state.atRedline = false;
    state.overRev = false;
    state.revLimiterCutActive = false;
    state.starterLastFeedback = {
      status: 'STARTING',
      reason: null,
      message: 'Cranking engine...',
      tick: params.tick,
      expiresAtTick: params.tick + Math.max(holdTicks, Math.ceil(config.starterTimeoutS * config.fixedHz)),
    };
    return true;
  }

  /**
   * Advances physical starter-motor cranking for one fixed timestep.
   * Integrates starter torque against cranking compression drag and engine inertia
   * until ignition RPM is reached or starter timeout elapses.
   */
  public stepStarter(
    state: EngineRuntimeState,
    throttle: number,
    dtS: number,
    config: SimulationConfig,
    params: {
      readonly selectedGear: number;
      readonly clutchPedalInput: number;
      readonly vehicleSpeedMS: number;
      readonly tick: number;
    },
    warnings: SimulationWarning[],
  ): void {
    const holdTicks = config.starterFeedbackHoldTicks;
    const safeThrottle = clampFinite(throttle, 0, 1, 0);
    const speedAbs = Number.isFinite(params.vehicleSpeedMS) ? Math.abs(params.vehicleSpeedMS) : 0;

    // Safety abort: vehicle began moving faster than safe start threshold
    if (speedAbs > config.starterMaxVehicleSpeedMS) {
      this.abortStarter(state, 'VEHICLE_MOVING', 'Start aborted: vehicle is moving.', params.tick, holdTicks, warnings);
      return;
    }

    // Safety abort: clutch released while cranking in gear (starter must never move the car)
    if (
      params.selectedGear !== 0 &&
      clampFinite(params.clutchPedalInput, 0, 1, 0) < config.starterClutchThreshold * 0.9
    ) {
      this.abortStarter(
        state,
        'CLUTCH_RELEASED_DURING_START',
        'Start aborted: clutch released in gear.',
        params.tick,
        holdTicks,
        warnings,
      );
      return;
    }

    const nextElapsed = state.starterElapsedS + Math.max(0, dtS);
    state.starterElapsedS = nextElapsed;

    if (nextElapsed >= config.starterTimeoutS) {
      this.abortStarter(
        state,
        state.fuelAvailable === false ? 'FUEL_EMPTY' : 'TIMEOUT',
        state.fuelAvailable === false
          ? 'Start failed: fuel tank is empty.'
          : 'Starter timed out. Try again.',
        params.tick,
        holdTicks,
        warnings,
      );
      return;
    }

    // Battery drains & voltage sags physically while starter draws cranking current
    const batteryCharge = clampFinite((state.batteryCharge ?? 1) - 0.015 * dtS, 0, 1, 0);
    state.batteryCharge = batteryCharge;
    const starterHealth = clampFinite(state.starterHealth ?? 1, 0, 1, 1);
    const batteryVoltageV = 8.4 + 3.2 * batteryCharge;
    state.batteryVoltageV = batteryVoltageV;

    if (batteryCharge <= 0.02) {
      this.abortStarter(state, 'BATTERY_DEAD', 'Start failed: battery depleted.', params.tick, holdTicks, warnings);
      return;
    }

    // Starter torque scales physically with battery voltage & starter motor health
    const crankFactor = clampFinite((batteryVoltageV / 11.4) * starterHealth, 0.15, 1.05, 1.0);
    const speedRatio = clampFinite(state.rpm / Math.max(100, config.starterMaxRpm), 0, 1, 0);
    const starterMotorTorqueNm = config.starterTorqueNm * crankFactor * (1 - speedRatio);
    const crankingDragNm = config.starterTorqueNm * 0.14 * (0.25 + 0.75 * speedRatio);
    const netCrankTorqueNm = sanitizeFinite(starterMotorTorqueNm - crankingDragNm, 0);
    const alphaRadS2 = netCrankTorqueNm / this.profile.estimatedInertiaKgM2;
    const nextOmega = clampFinite(
      state.angularVelocityRadS + alphaRadS2 * dtS,
      0,
      calculateAngularVelocityFromRpm(config.starterMaxRpm * 1.1),
      0,
    );
    const nextRpm = calculateRpmFromAngularVelocity(nextOmega);

    state.angularVelocityRadS = nextOmega;
    state.rpm = nextRpm;
    state.throttle = safeThrottle;
    state.grossTorqueNm = starterMotorTorqueNm;
    state.netTorqueNm = netCrankTorqueNm;
    state.brakeTorqueNm = crankingDragNm;
    state.enginePowerWatts = sanitizeFinite(netCrankTorqueNm * nextOmega, 0);
    state.fuelFlowKgS = 0;
    state.boostGaugePa = 0;
    state.volumetricEfficiency = 0;
    state.status = 'STARTING';
    // Transition CRANKING -> STARTING once near firing speed (ignition & combustion ramp)
    state.operationState = nextRpm >= config.starterIgnitionRpm * 0.78 ? 'STARTING' : 'CRANKING';
    state.stallDetected = false;
    state.atRedline = false;
    state.overRev = false;
    state.revLimiterCutActive = false;

    if (nextRpm >= config.starterIgnitionRpm && state.ignitionOn !== false && state.fuelAvailable !== false) {
      state.starterActive = false;
      state.starterElapsedS = 0;
      state.hardStallTimerS = 0;
      state.status =
        nextRpm <= this.profile.idleRpm * 1.1 && safeThrottle < 0.03 ? 'IDLE' : 'RUNNING';
      state.operationState = 'RUNNING';
      const message = 'Engine running.';
      state.starterLastFeedback = {
        status: 'SUCCEEDED',
        reason: null,
        message,
        tick: params.tick,
        expiresAtTick: params.tick + holdTicks,
      };
      warnings.push({
        code: 'ENGINE_STARTED',
        severity: 'info',
        message,
        tick: params.tick,
      });
    }
  }

  private abortStarter(
    state: EngineRuntimeState,
    reason: 'VEHICLE_MOVING' | 'CLUTCH_RELEASED_DURING_START' | 'TIMEOUT' | 'BATTERY_DEAD' | 'FUEL_EMPTY',
    message: string,
    tick: number,
    holdTicks: number,
    warnings: SimulationWarning[],
  ): void {
    state.starterActive = false;
    state.starterElapsedS = 0;
    state.hardStallTimerS = 0;
    state.status = 'STALLED';
    state.operationState = 'STALLED';
    state.grossTorqueNm = 0;
    state.netTorqueNm = 0;
    state.brakeTorqueNm = 0;
    state.enginePowerWatts = 0;
    state.fuelFlowKgS = 0;
    state.starterLastFeedback = {
      status: 'FAILED',
      reason,
      message,
      tick,
      expiresAtTick: tick + holdTicks,
    };
    warnings.push({
      code: 'ENGINE_START_FAILED',
      severity: 'warning',
      message,
      tick,
    });
  }

  /** Switches ignition power ON/OFF. Turning ignition OFF initiates smooth fuel-cut shutdown. */
  public setIgnition(state: EngineRuntimeState, on: boolean): void {
    state.ignitionOn = on;
    if (!on) {
      if (state.starterActive) {
        state.starterActive = false;
        state.starterElapsedS = 0;
      }
      if (state.rpm > 120) {
        state.shuttingDown = true;
        state.status = 'SHUTTING_DOWN';
        state.operationState = 'SHUTTING_DOWN';
      } else if (state.status !== 'FAILED') {
        state.status = 'OFF';
        state.operationState = 'OFF';
        state.shuttingDown = false;
      }
    } else if (state.status === 'OFF' || state.operationState === 'OFF') {
      state.shuttingDown = false;
      state.status = 'OFF';
      state.operationState = 'OFF';
    }
  }

  /** Requests an orderly engine shutdown (cuts fuel/ignition, spins down naturally via engine drag). */
  public requestShutdown(state: EngineRuntimeState): void {
    this.setIgnition(state, false);
  }

  /** Restarts a stalled engine back to idle speed (legacy direct reset path). */
  public restartToIdle(state: EngineRuntimeState): void {
    state.rpm = this.profile.idleRpm;
    state.angularVelocityRadS = calculateAngularVelocityFromRpm(this.profile.idleRpm);
    state.status = 'IDLE';
    state.operationState = 'RUNNING';
    state.ignitionOn = true;
    state.shuttingDown = false;
    state.stallDetected = false;
    state.hardStallTimerS = 0;
    state.atRedline = false;
    state.overRev = false;
    state.revLimiterCutActive = false;
    state.starterActive = false;
    state.starterElapsedS = 0;
    state.starterLastFeedback = null;
  }
}
