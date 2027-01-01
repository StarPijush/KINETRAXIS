import type { GearboxDefinition } from '../../engineering/drivetrain/DrivetrainTypes';
import {
  calculateAngularVelocityFromRpm,
  calculateRpmFromAngularVelocity,
} from '../../engineering/vehicle/calculations/engineCalculations';
import {
  clampFinite,
  type GearIndex,
  type GearboxRuntimeState,
  type ReverseLockoutType,
  type ShiftMode,
  type SimulationWarning,
} from '../core/SimulationTypes';

export interface GearboxShiftInterlockOptions {
  readonly transmissionMode?: 'manual' | 'automatic';
  readonly shiftMode?: ShiftMode;
  readonly reverseLockoutType?: ReverseLockoutType;
  readonly clutchPedalInput?: number;
  readonly clutchDisengageThreshold?: number;
  readonly engineOmegaRadS?: number;
  readonly vehicleSpeedMS?: number;
  readonly reverseMaxEngagementSpeedMS?: number;
  readonly warningHoldTicks?: number;
  readonly dtS?: number;
}

/**
 * Runtime gearbox execution wrapper around Phase 1 GearboxDefinition.
 * Gear convention: -1 = Reverse, 0 = Neutral, 1..N = Forward gears.
 *
 * Supports two deterministic modes:
 *   - `'manual_interlock'` (default): preserves Phase 4.4 manual clutch & speed interlocks.
 *   - `'mechanical_realistic'` (Phase 6.0): permits driver freedom (clutchless shifts,
 *     rev-matched shifts, synchro wear, grinding, missed shifts, torque interruption,
 *     and physically modeled high-speed reverse shift attempts).
 */
export class GearboxRuntime {
  public readonly definition: GearboxDefinition;

  constructor(definition: GearboxDefinition) {
    if (definition.forwardRatios.length === 0) {
      throw new RangeError('GearboxDefinition must contain at least one forward gear ratio.');
    }
    this.definition = definition;
  }

  public get forwardGearCount(): number {
    return this.definition.forwardRatios.length;
  }

  public isValidGear(gear: number): boolean {
    if (!Number.isInteger(gear)) return false;
    return gear >= -1 && gear <= this.definition.forwardRatios.length;
  }

  /** Returns signed ratio: negative for reverse, 0 for neutral, positive for forward. */
  public getSignedRatio(gear: GearIndex): number {
    if (gear === 0) return 0;
    if (gear === -1) return -Math.abs(this.definition.reverseRatio);
    if (gear >= 1 && gear <= this.definition.forwardRatios.length) {
      return this.definition.forwardRatios[gear - 1];
    }
    throw new RangeError(`Invalid gear index ${gear} for ${this.definition.name}.`);
  }

  /**
   * Validates and applies a gear change request, enforcing either legacy manual
   * interlocks or full Phase 6.0 mechanical synchro/grinding/abuse physics.
   */
  public applyGearRequest(
    state: GearboxRuntimeState,
    requestedGear: GearIndex,
    outputOmegaRadS: number,
    redlineRpm: number,
    overRevLimitRpm: number,
    tick: number,
    warnings: SimulationWarning[],
    interlock?: GearboxShiftInterlockOptions,
  ): boolean {
    const holdTicks = interlock?.warningHoldTicks ?? 180;
    const formatGear = (g: GearIndex) => (g < 0 ? 'R' : g === 0 ? 'N' : String(g));

    if (!this.isValidGear(requestedGear)) {
      const message = `Rejected invalid gear ${requestedGear} for ${this.definition.name}.`;
      state.lastShiftRejection = {
        requestedGear,
        currentGear: state.selectedGear,
        reason: 'INVALID_GEAR',
        message,
        tick,
        expiresAtTick: tick + holdTicks,
      };
      state.lastShiftOutcome = 'REJECTED';
      warnings.push({
        code: 'INVALID_GEAR_REJECTED',
        severity: 'warning',
        message,
        tick,
      });
      return false;
    }

    if (requestedGear === state.selectedGear) {
      return true;
    }

    const shiftMode = interlock?.shiftMode ?? 'manual_interlock';
    if (shiftMode === 'mechanical_realistic') {
      return this.applyMechanicalRealisticShift(
        state,
        requestedGear,
        outputOmegaRadS,
        redlineRpm,
        overRevLimitRpm,
        tick,
        warnings,
        interlock ?? {},
        holdTicks,
        formatGear,
      );
    }

    const mode = interlock?.transmissionMode ?? 'manual';
    const clutchPedal = interlock?.clutchPedalInput;
    const clutchThreshold = interlock?.clutchDisengageThreshold ?? 0.7;

    // Neutral (0) always remains selectable without clutch disengagement.
    if (requestedGear !== 0 && mode === 'manual' && clutchPedal !== undefined) {
      const safeClutch = Number.isFinite(clutchPedal) ? clutchPedal : 0;
      if (safeClutch < clutchThreshold) {
        const message = `Hold clutch (${Math.round(clutchThreshold * 100)}%) to shift ${formatGear(state.selectedGear)} -> ${formatGear(requestedGear)}.`;
        state.lastShiftRejection = {
          requestedGear,
          currentGear: state.selectedGear,
          reason: 'CLUTCH_NOT_DISENGAGED',
          message,
          tick,
          expiresAtTick: tick + holdTicks,
        };
        state.lastShiftOutcome = 'REJECTED';
        warnings.push({
          code: 'SHIFT_REJECTED',
          severity: 'warning',
          message,
          tick,
        });
        return false;
      }
    }

    // Reverse (-1) interlock: reject engaging reverse while moving above safe speed threshold.
    if (requestedGear === -1 && interlock?.vehicleSpeedMS !== undefined) {
      const maxRevSpeed = interlock.reverseMaxEngagementSpeedMS ?? 1.5;
      const speedAbs = Number.isFinite(interlock.vehicleSpeedMS)
        ? Math.abs(interlock.vehicleSpeedMS)
        : 0;
      if (speedAbs > maxRevSpeed) {
        const message = `Reduce speed below ${(maxRevSpeed * 3.6).toFixed(0)} km/h to engage Reverse.`;
        state.lastShiftRejection = {
          requestedGear,
          currentGear: state.selectedGear,
          reason: 'REVERSE_SPEED_TOO_HIGH',
          message,
          tick,
          expiresAtTick: tick + holdTicks,
        };
        state.lastShiftOutcome = 'REJECTED';
        warnings.push({
          code: 'SHIFT_REJECTED',
          severity: 'warning',
          message,
          tick,
        });
        return false;
      }
    }

    // Symmetric Reverse -> Forward interlock
    if (
      requestedGear >= 1 &&
      interlock?.vehicleSpeedMS !== undefined &&
      Number.isFinite(interlock.vehicleSpeedMS)
    ) {
      const maxDirSpeed = interlock.reverseMaxEngagementSpeedMS ?? 1.5;
      if (interlock.vehicleSpeedMS < -maxDirSpeed) {
        const message = `Stop reversing (below ${(maxDirSpeed * 3.6).toFixed(0)} km/h) before shifting to ${formatGear(requestedGear)}.`;
        state.lastShiftRejection = {
          requestedGear,
          currentGear: state.selectedGear,
          reason: 'DIRECTION_CHANGE_SPEED_TOO_HIGH',
          message,
          tick,
          expiresAtTick: tick + holdTicks,
        };
        state.lastShiftOutcome = 'REJECTED';
        warnings.push({
          code: 'SHIFT_REJECTED',
          severity: 'warning',
          message,
          tick,
        });
        return false;
      }
    }

    this.commitGearChange(state, requestedGear, outputOmegaRadS, redlineRpm, overRevLimitRpm, tick, warnings);
    state.shiftPhase = 'ENGAGED';
    state.synchroProgress = 1;
    state.grindIntensity = 0;
    state.shiftTorqueInterrupted = false;
    state.lastShiftOutcome = 'ENGAGED';
    return true;
  }

  /**
   * Phase 6.0 mechanical shifting model:
   * Evaluates actual shaft speed delta Δω = ω_output * r_target - ω_input,
   * clutch disengagement, synchro wear/capacity, reverse lockout architecture,
   * grinding, missed shifts, and bounded mechanical shock torque loads.
   *
   * NEVER teleports vehicle velocity or causes arbitrary explosions.
   */
  private applyMechanicalRealisticShift(
    state: GearboxRuntimeState,
    requestedGear: GearIndex,
    outputOmegaRadS: number,
    redlineRpm: number,
    overRevLimitRpm: number,
    tick: number,
    warnings: SimulationWarning[],
    interlock: GearboxShiftInterlockOptions,
    holdTicks: number,
    formatGear: (g: GearIndex) => string,
  ): boolean {
    // Neutral is always immediately selectable with no synchro load
    if (requestedGear === 0) {
      this.commitGearChange(state, 0, outputOmegaRadS, redlineRpm, overRevLimitRpm, tick, warnings);
      state.shiftPhase = 'ENGAGED';
      state.pendingGear = null;
      state.synchroProgress = 1;
      state.grindIntensity = 0;
      state.shiftTorqueInterrupted = false;
      state.lastShiftOutcome = 'ENGAGED';
      return true;
    }

    const nextRatio = this.getSignedRatio(requestedGear);
    const currentInputOmega =
      interlock.engineOmegaRadS !== undefined
        ? interlock.engineOmegaRadS
        : calculateAngularVelocityFromRpm(state.inputRpm);
    const targetInputOmega = outputOmegaRadS * nextRatio;
    const speedDeltaRadS = Math.abs(targetInputOmega - currentInputOmega);
    const clutchPedal = clampFinite(interlock.clutchPedalInput ?? 0, 0, 1, 0);
    const clutchDisengaged = clutchPedal >= (interlock.clutchDisengageThreshold ?? 0.7);
    const vehicleSpeedMS = interlock.vehicleSpeedMS ?? 0;
    const lockout = interlock.reverseLockoutType ?? 'blocker_ring';
    const maxRevSpeed = interlock.reverseMaxEngagementSpeedMS ?? 1.5;

    // 1. High-speed Reverse (or Reverse -> Forward) mechanical experiment
    const isHighSpeedReverse = requestedGear === -1 && vehicleSpeedMS > maxRevSpeed;
    const isHighSpeedDirFlip = requestedGear >= 1 && vehicleSpeedMS < -maxRevSpeed;

    if (isHighSpeedReverse || isHighSpeedDirFlip) {
      if (lockout === 'electronic_lockout') {
        const message = `Electronic lockout blocked ${formatGear(requestedGear)} at ${(Math.abs(vehicleSpeedMS) * 3.6).toFixed(0)} km/h.`;
        state.lastShiftRejection = {
          requestedGear,
          currentGear: state.selectedGear,
          reason: isHighSpeedReverse ? 'REVERSE_SPEED_TOO_HIGH' : 'DIRECTION_CHANGE_SPEED_TOO_HIGH',
          message,
          tick,
          expiresAtTick: tick + holdTicks,
        };
        state.shiftPhase = 'ENGAGED';
        state.lastShiftOutcome = 'REJECTED';
        warnings.push({ code: 'SHIFT_REJECTED', severity: 'warning', message, tick });
        return false;
      }

      const revDeltaRadS = Math.max(speedDeltaRadS, Math.abs(outputOmegaRadS * nextRatio));
      // Physical bounded impulse load on gearbox/synchro collar: τ = min(cap, I_eff * |Δω| / Δt_mesh)
      const effectiveShaftInertiaKgM2 = 0.28;
      const meshDurationS = 0.04;
      const computedLoadNm = Math.min(
        this.definition.maxInputTorqueNm * 4.5,
        (effectiveShaftInertiaKgM2 * revDeltaRadS) / meshDurationS,
      );
      state.reverseAbuseCount = (state.reverseAbuseCount ?? 0) + 1;
      state.lastReverseAbuseLoadNm = computedLoadNm;
      state.grindCount = (state.grindCount ?? 0) + 1;
      state.grindIntensity = clampFinite(revDeltaRadS / 400, 0.25, 1.0, 0.8);
      state.synchroWear = clampFinite((state.synchroWear ?? 0) + revDeltaRadS / 3_500, 0, 1, 0);

      if (lockout === 'blocker_ring') {
        const message = `Synchro blocker ring rejected ${formatGear(requestedGear)} at ${(Math.abs(vehicleSpeedMS) * 3.6).toFixed(0)} km/h (load ${computedLoadNm.toFixed(0)} N·m, grinding!).`;
        state.lastShiftRejection = {
          requestedGear,
          currentGear: state.selectedGear,
          reason: 'SYNCHRO_LOCKOUT',
          message,
          tick,
          expiresAtTick: tick + holdTicks,
        };
        state.shiftPhase = 'GRINDING';
        state.lastShiftOutcome = 'GRINDING';
        warnings.push({ code: 'GEARBOX_GRINDING', severity: 'critical', message, tick });
        return false;
      }

      // lockout === 'none': forced mechanical engagement — damages synchros & applies gear
      // without teleporting vehicle velocity! Next ticks naturally experience real torque/slip.
      state.synchroWear = clampFinite((state.synchroWear ?? 0) + 0.18, 0, 1, 0);
      state.lastShiftOutcome = 'DAMAGED';
      state.shiftPhase = 'GRINDING';
      state.shiftTorqueInterrupted = true;
      warnings.push({
        code: 'GEARBOX_REVERSE_ABUSE_DAMAGE',
        severity: 'critical',
        message: `Forced ${formatGear(requestedGear)} engagement at ${(Math.abs(vehicleSpeedMS) * 3.6).toFixed(0)} km/h! Peak shock load ${computedLoadNm.toFixed(0)} N·m.`,
        tick,
      });
      this.commitGearChange(state, requestedGear, outputOmegaRadS, redlineRpm, overRevLimitRpm, tick, warnings);
      return true;
    }

    // 2. Clutchless shifting: evaluate rev-match quality
    if (!clutchDisengaged) {
      // Good rev-match window (~105 rad/s ≈ 1000 RPM difference)
      const revMatchWindowRadS = 105;
      if (speedDeltaRadS <= revMatchWindowRadS) {
        // Clean rev-matched clutchless shift with minor synchro wear
        state.synchroWear = clampFinite((state.synchroWear ?? 0) + speedDeltaRadS / 25_000, 0, 1, 0);
        state.grindIntensity = clampFinite(speedDeltaRadS / (revMatchWindowRadS * 2), 0, 0.25, 0);
        state.shiftPhase = 'ENGAGED';
        state.lastShiftOutcome = 'ENGAGED';
        state.shiftTorqueInterrupted = true;
        this.commitGearChange(state, requestedGear, outputOmegaRadS, redlineRpm, overRevLimitRpm, tick, warnings);
        return true;
      }

      // Large mismatch without clutch -> grinding & missed shift (lands in Neutral)
      state.grindCount = (state.grindCount ?? 0) + 1;
      state.missedShiftCount = (state.missedShiftCount ?? 0) + 1;
      state.grindIntensity = clampFinite(speedDeltaRadS / 450, 0.3, 1.0, 0.5);
      state.synchroWear = clampFinite((state.synchroWear ?? 0) + speedDeltaRadS / 6_000, 0, 1, 0);
      state.selectedGear = 0;
      state.activeRatio = 0;
      state.shiftPhase = 'MISSED';
      state.shiftTorqueInterrupted = true;
      state.lastShiftOutcome = 'MISSED';
      state.lastShiftRejection = {
        requestedGear,
        currentGear: 0,
        reason: 'CLUTCH_NOT_DISENGAGED',
        message: `Grinding / missed shift to ${formatGear(requestedGear)} (speed mismatch ${Math.round(calculateRpmFromAngularVelocity(speedDeltaRadS))} RPM).`,
        tick,
        expiresAtTick: tick + holdTicks,
      };
      warnings.push({
        code: 'GEARBOX_GRINDING',
        severity: 'warning',
        message: state.lastShiftRejection.message,
        tick,
      });
      return false;
    }

    // 3. Normal clutch-assisted synchronized shift
    const synchroWearPenalty = 1 + 1.5 * (state.synchroWear ?? 0);
    state.synchroWear = clampFinite((state.synchroWear ?? 0) + speedDeltaRadS / 80_000, 0, 1, 0);
    state.synchroProgress = 1;
    state.synchroTimerS = Math.min(0.28, (0.04 + speedDeltaRadS / 3_500) * synchroWearPenalty);
    state.grindIntensity = 0;
    state.shiftPhase = 'ENGAGED';
    state.shiftTorqueInterrupted = false;
    state.lastShiftOutcome = 'ENGAGED';
    this.commitGearChange(state, requestedGear, outputOmegaRadS, redlineRpm, overRevLimitRpm, tick, warnings);
    return true;
  }

  private commitGearChange(
    state: GearboxRuntimeState,
    requestedGear: GearIndex,
    outputOmegaRadS: number,
    redlineRpm: number,
    overRevLimitRpm: number,
    tick: number,
    warnings: SimulationWarning[],
  ): void {
    const nextRatio = this.getSignedRatio(requestedGear);
    if (nextRatio !== 0) {
      const projectedInputRpm = Math.abs(
        calculateRpmFromAngularVelocity(Math.abs(outputOmegaRadS * nextRatio)),
      );
      if (projectedInputRpm > overRevLimitRpm) {
        warnings.push({
          code: 'OVER_REV_SHIFT_WARNING',
          severity: 'critical',
          message: `Shift to gear ${requestedGear} projects ${Math.round(projectedInputRpm)} RPM (above ${overRevLimitRpm} RPM limit).`,
          tick,
        });
      } else if (projectedInputRpm > redlineRpm) {
        warnings.push({
          code: 'REDLINE_SHIFT_WARNING',
          severity: 'warning',
          message: `Shift to gear ${requestedGear} projects ${Math.round(projectedInputRpm)} RPM (above ${redlineRpm} RPM redline).`,
          tick,
        });
      }
    }

    state.selectedGear = requestedGear;
    state.activeRatio = nextRatio;
    state.efficiency = this.definition.efficiency;
    state.lastShiftRejection = null;
  }

  /** Computes gearbox output torque & input/output shaft speeds from current ratio and efficiency. */
  public update(
    state: GearboxRuntimeState,
    inputTorqueNm: number,
    outputOmegaRadS: number,
    tick: number,
    warnings: SimulationWarning[],
    efficiencyScale = 1,
  ): number {
    const ratio = state.activeRatio;
    const eff = clampFinite(this.definition.efficiency * efficiencyScale, 0.5, 1, this.definition.efficiency);
    state.inputTorqueNm = inputTorqueNm;
    state.efficiency = eff;
    state.torqueLimitExceeded = Math.abs(inputTorqueNm) > this.definition.maxInputTorqueNm;

    if (state.torqueLimitExceeded) {
      warnings.push({
        code: 'GEARBOX_TORQUE_LIMIT',
        severity: 'warning',
        message: `Input torque ${Math.abs(inputTorqueNm).toFixed(0)} N·m exceeds ${this.definition.maxInputTorqueNm} N·m rating.`,
        tick,
      });
    }

    if (ratio === 0) {
      state.outputTorqueNm = 0;
      state.outputRpm = calculateRpmFromAngularVelocity(Math.abs(outputOmegaRadS));
      return 0;
    }

    // Torque multiplies by signed gear ratio and mechanical efficiency
    const outputTorqueNm = inputTorqueNm * ratio * eff;
    const inputOmegaRadS = outputOmegaRadS * ratio;

    state.inputRpm = calculateRpmFromAngularVelocity(Math.abs(inputOmegaRadS));
    state.outputRpm = calculateRpmFromAngularVelocity(Math.abs(outputOmegaRadS));
    state.outputTorqueNm = outputTorqueNm;
    return outputTorqueNm;
  }

  public getInputOmegaRadS(state: GearboxRuntimeState, outputOmegaRadS: number): number {
    if (state.activeRatio === 0) return 0;
    return outputOmegaRadS * state.activeRatio;
  }

  public static rpmToOmega(rpm: number): number {
    return calculateAngularVelocityFromRpm(Math.max(0, rpm));
  }
}
