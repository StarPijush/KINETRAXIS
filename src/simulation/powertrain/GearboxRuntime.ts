import type { GearboxDefinition } from '../../engineering/drivetrain/DrivetrainTypes';
import {
  calculateAngularVelocityFromRpm,
  calculateRpmFromAngularVelocity,
} from '../../engineering/vehicle/calculations/engineCalculations';
import type {
  GearIndex,
  GearboxRuntimeState,
  SimulationWarning,
} from '../core/SimulationTypes';

/**
 * Runtime gearbox execution wrapper around Phase 1 GearboxDefinition.
 * Gear convention: -1 = Reverse, 0 = Neutral, 1..N = Forward gears.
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
   * Validates and applies a gear change request, enforcing manual-mode clutch
   * disengagement and reverse-speed interlocks while preserving Neutral availability.
   * Also emits over-rev prevention warnings when downshifting projects excessive RPM.
   */
  public applyGearRequest(
    state: GearboxRuntimeState,
    requestedGear: GearIndex,
    outputOmegaRadS: number,
    redlineRpm: number,
    overRevLimitRpm: number,
    tick: number,
    warnings: SimulationWarning[],
    interlock?: {
      readonly transmissionMode?: 'manual' | 'automatic';
      readonly clutchPedalInput?: number;
      readonly clutchDisengageThreshold?: number;
      readonly vehicleSpeedMS?: number;
      readonly reverseMaxEngagementSpeedMS?: number;
      readonly warningHoldTicks?: number;
    },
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
        warnings.push({
          code: 'SHIFT_REJECTED',
          severity: 'warning',
          message,
          tick,
        });
        return false;
      }
    }

    // Symmetric Reverse -> Forward interlock: reject engaging forward gear while reversing
    // above the safe direction-change speed threshold.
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
        warnings.push({
          code: 'SHIFT_REJECTED',
          severity: 'warning',
          message,
          tick,
        });
        return false;
      }
    }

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
    return true;
  }

  /** Computes gearbox output torque & input/output shaft speeds from current ratio and efficiency. */
  public update(
    state: GearboxRuntimeState,
    inputTorqueNm: number,
    outputOmegaRadS: number,
    tick: number,
    warnings: SimulationWarning[],
  ): number {
    const ratio = state.activeRatio;
    state.inputTorqueNm = inputTorqueNm;
    state.efficiency = this.definition.efficiency;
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
    const outputTorqueNm = inputTorqueNm * ratio * this.definition.efficiency;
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
