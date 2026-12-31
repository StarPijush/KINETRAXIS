import { clampFinite } from '../core/SimulationTypes';
import type { BrakeConfig } from '../vehicle/VehicleTypes';

/**
 * Computes per-wheel brake torque capacity magnitudes [FL, FR, RL, RR] in N·m.
 *
 * Explicitly excludes ABS, brake disc heating, fade, and hydraulic line lag
 * (out of scope for Phase 3).
 */
export class BrakeSystem {
  public readonly config: BrakeConfig;
  private readonly torquesOut: [number, number, number, number] = [0, 0, 0, 0];

  constructor(config: BrakeConfig) {
    this.config = config;
  }

  /**
   * Returns reusable tuple [FL, FR, RL, RR] of maximum braking torque magnitudes (N·m, >= 0).
   */
  public computePerWheelBrakeTorqueNm(
    serviceBrakeInput: number,
    handbrakeInput: number,
    handbrakeWheelFlags: readonly [boolean, boolean, boolean, boolean],
  ): readonly [number, number, number, number] {
    const pedal = clampFinite(serviceBrakeInput, 0, 1, 0);
    const hb = clampFinite(handbrakeInput, 0, 1, 0);

    const frontPerWheel =
      0.5 * pedal * this.config.maxTotalBrakeTorqueNm * this.config.frontBias;
    const rearPerWheel =
      0.5 * pedal * this.config.maxTotalBrakeTorqueNm * (1 - this.config.frontBias);
    const hbPerWheel = hb * this.config.maxHandbrakeTorquePerWheelNm;

    this.torquesOut[0] = frontPerWheel + (handbrakeWheelFlags[0] ? hbPerWheel : 0);
    this.torquesOut[1] = frontPerWheel + (handbrakeWheelFlags[1] ? hbPerWheel : 0);
    this.torquesOut[2] = rearPerWheel + (handbrakeWheelFlags[2] ? hbPerWheel : 0);
    this.torquesOut[3] = rearPerWheel + (handbrakeWheelFlags[3] ? hbPerWheel : 0);
    return this.torquesOut;
  }
}
