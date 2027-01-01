import type { DifferentialDefinition } from '../../engineering/drivetrain/DrivetrainTypes';
import { calculateRpmFromAngularVelocity } from '../../engineering/vehicle/calculations/engineCalculations';
import {
  clampFinite,
  sanitizeFinite,
  type DifferentialRuntimeState,
  type DifferentialType,
  type SimulationWarning,
} from '../core/SimulationTypes';

export interface DifferentialSplitResult {
  readonly perWheelAverageTorqueNm: number;
  readonly leftWheelTorqueNm: number;
  readonly rightWheelTorqueNm: number;
  readonly lockingTorqueNm: number;
  readonly wheelSpeedDiffRadS: number;
}

/**
 * Runtime differential supporting `open`, `lsd` (preload + torque-bias), and `locked`
 * architectures with optional driveline torsional backlash/wind-up.
 *
 * Sign convention: positive `wheelSpeedDiffRadS = leftOmega - rightOmega`.
 * Locking torque acts strictly to oppose wheel speed difference (transfers drive
 * torque from the faster spinning wheel to the slower gripping wheel).
 */
export class DifferentialRuntime {
  public readonly definition: DifferentialDefinition;
  public readonly drivenWheelCount: 2 | 4;

  constructor(definition: DifferentialDefinition, drivenWheelCount: 2 | 4) {
    if (!Number.isFinite(definition.finalDriveRatio) || definition.finalDriveRatio <= 0) {
      throw new RangeError('DifferentialDefinition finalDriveRatio must be positive.');
    }
    this.definition = definition;
    this.drivenWheelCount = drivenWheelCount;
  }

  private resolveType(override?: DifferentialType): DifferentialType {
    if (override) return override;
    if (this.definition.lockRatio >= 0.99) return 'locked';
    if (this.definition.lockRatio > 0.05) return 'lsd';
    return 'open';
  }

  public update(
    state: DifferentialRuntimeState,
    inputTorqueNm: number,
    averageDrivenWheelOmegaRadS: number,
    tick: number,
    warnings: SimulationWarning[],
    options?: {
      readonly leftWheelOmegaRadS?: number;
      readonly rightWheelOmegaRadS?: number;
      readonly differentialType?: DifferentialType;
      readonly efficiencyScale?: number;
      readonly enableBacklash?: boolean;
      readonly dtS?: number;
    },
  ): number {
    const split = this.updateSplit(state, inputTorqueNm, averageDrivenWheelOmegaRadS, tick, warnings, options);
    return split.perWheelAverageTorqueNm;
  }

  public updateSplit(
    state: DifferentialRuntimeState,
    inputTorqueNm: number,
    averageDrivenWheelOmegaRadS: number,
    tick: number,
    warnings: SimulationWarning[],
    options?: {
      readonly leftWheelOmegaRadS?: number;
      readonly rightWheelOmegaRadS?: number;
      readonly differentialType?: DifferentialType;
      readonly efficiencyScale?: number;
      readonly enableBacklash?: boolean;
      readonly dtS?: number;
    },
  ): DifferentialSplitResult {
    const fd = this.definition.finalDriveRatio;
    const eff = clampFinite(
      this.definition.efficiency * (options?.efficiencyScale ?? 1),
      0.5,
      1,
      this.definition.efficiency,
    );
    const diffType = this.resolveType(options?.differentialType);
    const rawOutputTorqueNm = inputTorqueNm * fd * eff;

    // Optional small driveline backlash / torsional wind-up model
    let outputTorqueNm = rawOutputTorqueNm;
    if (options?.enableBacklash && options.dtS && options.dtS > 0) {
      const deadbandRad = 0.015;
      const targetAngle = clampFinite(rawOutputTorqueNm / 12_000, -0.12, 0.12, 0);
      const prevAngle = sanitizeFinite(state.backlashAngleRad ?? 0, 0);
      const nextAngle = prevAngle + (targetAngle - prevAngle) * Math.min(1, options.dtS * 28);
      state.backlashAngleRad = nextAngle;
      const windup =
        Math.abs(nextAngle) <= deadbandRad
          ? 0
          : Math.sign(nextAngle) * (Math.abs(nextAngle) - deadbandRad) * 12_000;
      state.windupTorqueNm = windup;
      outputTorqueNm = rawOutputTorqueNm * 0.25 + windup * 0.75;
    } else {
      state.backlashAngleRad = 0;
      state.windupTorqueNm = 0;
    }

    const inputOmegaRadS = averageDrivenWheelOmegaRadS * fd;
    const halfTorque = outputTorqueNm / this.drivenWheelCount;
    const leftOmega = sanitizeFinite(options?.leftWheelOmegaRadS ?? averageDrivenWheelOmegaRadS, averageDrivenWheelOmegaRadS);
    const rightOmega = sanitizeFinite(options?.rightWheelOmegaRadS ?? averageDrivenWheelOmegaRadS, averageDrivenWheelOmegaRadS);
    const speedDiff = leftOmega - rightOmega;

    let lockingTorqueNm = 0;
    if (diffType === 'open') {
      // Open differential sends equal torque to left & right wheels (bounded by lower-grip wheel in real slip)
      lockingTorqueNm = 0;
    } else if (diffType === 'lsd') {
      const effectiveLock = Math.max(0.25, clampFinite(this.definition.lockRatio, 0, 1, 0.35));
      const preloadNm = 65 * effectiveLock;
      const rampBiasNm = Math.abs(outputTorqueNm) * 0.48 * effectiveLock;
      const maxLockNm = Math.min(this.definition.maxTorqueNm * 0.5, preloadNm + rampBiasNm);
      lockingTorqueNm = clampFinite(maxLockNm * Math.tanh(speedDiff / 1.5), -maxLockNm, maxLockNm, 0);
    } else {
      // Locked differential: strong coupling torque forcing ω_L ≈ ω_R (generates realistic scrub/wind-up)
      const maxLockNm = this.definition.maxTorqueNm * 0.9;
      lockingTorqueNm = clampFinite(speedDiff * 95, -maxLockNm, maxLockNm, 0);
    }

    // Transfer torque away from faster wheel toward slower wheel (conserves total sum L + R = 2 * halfTorque)
    const leftWheelTorqueNm = halfTorque - lockingTorqueNm;
    const rightWheelTorqueNm = halfTorque + lockingTorqueNm;

    state.finalDriveRatio = fd;
    state.efficiency = eff;
    state.lockRatio = diffType === 'locked' ? 1.0 : diffType === 'open' ? 0.0 : Math.max(0.25, this.definition.lockRatio);
    state.differentialType = diffType;
    state.inputTorqueNm = inputTorqueNm;
    state.outputTorqueNm = outputTorqueNm;
    state.inputRpm = calculateRpmFromAngularVelocity(Math.abs(inputOmegaRadS));
    state.outputRpm = calculateRpmFromAngularVelocity(Math.abs(averageDrivenWheelOmegaRadS));
    state.drivenWheelCount = this.drivenWheelCount;
    state.perWheelTorqueNm = halfTorque;
    state.leftWheelTorqueNm = leftWheelTorqueNm;
    state.rightWheelTorqueNm = rightWheelTorqueNm;
    state.wheelSpeedDiffRadS = speedDiff;
    state.lockingTorqueNm = lockingTorqueNm;
    state.torqueLimitExceeded = Math.abs(outputTorqueNm) > this.definition.maxTorqueNm;

    if (state.torqueLimitExceeded) {
      warnings.push({
        code: 'DIFF_TORQUE_LIMIT',
        severity: 'warning',
        message: `Diff output ${Math.abs(outputTorqueNm).toFixed(0)} N·m exceeds ${this.definition.maxTorqueNm} N·m rating.`,
        tick,
      });
    }

    return {
      perWheelAverageTorqueNm: halfTorque,
      leftWheelTorqueNm,
      rightWheelTorqueNm,
      lockingTorqueNm,
      wheelSpeedDiffRadS: speedDiff,
    };
  }

  public getInputOmegaRadS(averageDrivenWheelOmegaRadS: number): number {
    return averageDrivenWheelOmegaRadS * this.definition.finalDriveRatio;
  }
}
