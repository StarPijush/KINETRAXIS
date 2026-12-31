import type { DifferentialDefinition } from '../../engineering/drivetrain/DrivetrainTypes';
import { calculateRpmFromAngularVelocity } from '../../engineering/vehicle/calculations/engineCalculations';
import type { DifferentialRuntimeState, SimulationWarning } from '../core/SimulationTypes';

/**
 * Runtime differential wrapper around Phase 1 DifferentialDefinition.
 * Applies final drive reduction, mechanical efficiency, and equal torque split
 * across driven wheels (longitudinal powertrain model without lateral tyre slip).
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

  public update(
    state: DifferentialRuntimeState,
    inputTorqueNm: number,
    averageDrivenWheelOmegaRadS: number,
    tick: number,
    warnings: SimulationWarning[],
  ): number {
    const fd = this.definition.finalDriveRatio;
    const eff = this.definition.efficiency;
    const outputTorqueNm = inputTorqueNm * fd * eff;
    const inputOmegaRadS = averageDrivenWheelOmegaRadS * fd;

    state.finalDriveRatio = fd;
    state.efficiency = eff;
    state.lockRatio = this.definition.lockRatio;
    state.inputTorqueNm = inputTorqueNm;
    state.outputTorqueNm = outputTorqueNm;
    state.inputRpm = calculateRpmFromAngularVelocity(Math.abs(inputOmegaRadS));
    state.outputRpm = calculateRpmFromAngularVelocity(Math.abs(averageDrivenWheelOmegaRadS));
    state.drivenWheelCount = this.drivenWheelCount;
    state.perWheelTorqueNm = outputTorqueNm / this.drivenWheelCount;
    state.torqueLimitExceeded = Math.abs(outputTorqueNm) > this.definition.maxTorqueNm;

    if (state.torqueLimitExceeded) {
      warnings.push({
        code: 'DIFF_TORQUE_LIMIT',
        severity: 'warning',
        message: `Diff output ${Math.abs(outputTorqueNm).toFixed(0)} N·m exceeds ${this.definition.maxTorqueNm} N·m rating.`,
        tick,
      });
    }

    return state.perWheelTorqueNm;
  }

  public getInputOmegaRadS(averageDrivenWheelOmegaRadS: number): number {
    return averageDrivenWheelOmegaRadS * this.definition.finalDriveRatio;
  }
}
