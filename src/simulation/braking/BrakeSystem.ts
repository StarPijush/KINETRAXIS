import { clampFinite, sanitizeFinite } from '../core/SimulationTypes';
import type { BrakeConfig } from '../vehicle/VehicleTypes';

export type AbsPhase = 'INACTIVE' | 'HOLD' | 'REDUCE' | 'INCREASE';

export interface BrakeSystemTelemetry {
  readonly absEnabled: boolean;
  readonly absActive: boolean;
  readonly linePressureBar: number;
  readonly absPressureFactor: readonly [number, number, number, number];
  readonly absPhase: readonly [AbsPhase, AbsPhase, AbsPhase, AbsPhase];
  readonly fadeFactor: readonly [number, number, number, number];
}

/**
 * Hydraulic braking system with front/rear bias, rear handbrake, thermal fade
 * & fluid vapor-lock scaling, and deterministic per-wheel slip-ratio ABS.
 *
 * ABS operates on actual wheel longitudinal slip ratio κ (NOT vehicle speed cutoffs):
 *   - κ < -0.16 (excess braking lock) -> REDUCE hydraulic pressure
 *   - -0.16 <= κ < -0.10              -> HOLD pressure
 *   - κ >= -0.08 (grip recovered)     -> INCREASE pressure smoothly back to 1.0
 */
export class BrakeSystem {
  public readonly config: BrakeConfig;
  private readonly torquesOut: [number, number, number, number] = [0, 0, 0, 0];
  private readonly absPressureFactor: [number, number, number, number] = [1, 1, 1, 1];
  private readonly absPhase: [AbsPhase, AbsPhase, AbsPhase, AbsPhase] = [
    'INACTIVE',
    'INACTIVE',
    'INACTIVE',
    'INACTIVE',
  ];
  private readonly fadeFactor: [number, number, number, number] = [1, 1, 1, 1];
  private absEnabled = true;
  private absActive = false;
  private linePressureBar = 0;

  constructor(config: BrakeConfig, absEnabled = true) {
    this.config = config;
    this.absEnabled = absEnabled;
  }

  public setAbsEnabled(enabled: boolean): void {
    this.absEnabled = enabled;
    if (!enabled) {
      this.resetAbs();
    }
  }

  public isAbsEnabled(): boolean {
    return this.absEnabled;
  }

  public resetAbs(): void {
    this.absActive = false;
    for (let i = 0; i < 4; i += 1) {
      this.absPressureFactor[i] = 1;
      this.absPhase[i] = 'INACTIVE';
      this.fadeFactor[i] = 1;
    }
    this.linePressureBar = 0;
  }

  public getTelemetry(): BrakeSystemTelemetry {
    return {
      absEnabled: this.absEnabled,
      absActive: this.absActive,
      linePressureBar: this.linePressureBar,
      absPressureFactor: [
        this.absPressureFactor[0],
        this.absPressureFactor[1],
        this.absPressureFactor[2],
        this.absPressureFactor[3],
      ],
      absPhase: [this.absPhase[0], this.absPhase[1], this.absPhase[2], this.absPhase[3]],
      fadeFactor: [this.fadeFactor[0], this.fadeFactor[1], this.fadeFactor[2], this.fadeFactor[3]],
    };
  }

  /**
   * Returns reusable tuple [FL, FR, RL, RR] of maximum braking torque magnitudes (N·m, >= 0).
   */
  public computePerWheelBrakeTorqueNm(
    serviceBrakeInput: number,
    handbrakeInput: number,
    handbrakeWheelFlags: readonly [boolean, boolean, boolean, boolean],
    options?: {
      readonly dtS?: number;
      readonly wheelSlipRatios?: readonly [number, number, number, number];
      readonly wheelInContact?: readonly [boolean, boolean, boolean, boolean];
      readonly vehicleSpeedMS?: number;
      readonly brakeFadeFactor?: readonly [number, number, number, number];
      readonly brakeFluidFactor?: number;
      readonly absEnabledOverride?: boolean;
    },
  ): readonly [number, number, number, number] {
    const pedal = clampFinite(serviceBrakeInput, 0, 1, 0);
    const hb = clampFinite(handbrakeInput, 0, 1, 0);
    const fluidFactor = clampFinite(options?.brakeFluidFactor ?? 1, 0.12, 1, 1);
    const absOn = options?.absEnabledOverride ?? this.absEnabled;
    const dtS = clampFinite(options?.dtS ?? 0, 0, 0.1, 0);

    // Hydraulic master-cylinder line pressure (bar, nominal peak ≈ 115 bar)
    this.linePressureBar = pedal * 115 * fluidFactor;

    let anyAbsActive = false;
    const speedAbs = Math.abs(sanitizeFinite(options?.vehicleSpeedMS ?? 0, 0));

    for (let i = 0; i < 4; i += 1) {
      const fade = clampFinite(options?.brakeFadeFactor?.[i] ?? 1, 0.2, 1, 1);
      this.fadeFactor[i] = fade;

      // Deterministic per-wheel slip-ratio ABS controller
      if (absOn && pedal > 0.08 && speedAbs > 2.2 && options?.wheelSlipRatios && dtS > 0) {
        const inContact = options.wheelInContact ? options.wheelInContact[i] : true;
        const kappa = sanitizeFinite(options.wheelSlipRatios[i], 0);
        if (!inContact) {
          this.absPressureFactor[i] = Math.max(0.2, this.absPressureFactor[i] - 4.0 * dtS);
          this.absPhase[i] = 'REDUCE';
          anyAbsActive = true;
        } else if (kappa < -0.19) {
          // Excess braking slip detected -> dump pressure quickly
          this.absPressureFactor[i] = Math.max(0.18, this.absPressureFactor[i] - 5.2 * dtS);
          this.absPhase[i] = 'REDUCE';
          anyAbsActive = true;
        } else if (kappa < -0.12) {
          // Near optimal slip (12–19%) -> hold pressure steady
          this.absPhase[i] = 'HOLD';
          if (this.absPressureFactor[i] < 0.99) anyAbsActive = true;
        } else if (this.absPressureFactor[i] < 1.0) {
          // Wheel recovered -> rebuild pressure progressively
          this.absPressureFactor[i] = Math.min(1.0, this.absPressureFactor[i] + 3.2 * dtS);
          this.absPhase[i] = 'INCREASE';
          if (this.absPressureFactor[i] < 0.99) anyAbsActive = true;
        } else {
          this.absPhase[i] = 'INACTIVE';
        }
      } else {
        this.absPressureFactor[i] = 1.0;
        this.absPhase[i] = 'INACTIVE';
      }
    }
    this.absActive = anyAbsActive;

    const frontBase = 0.5 * pedal * this.config.maxTotalBrakeTorqueNm * this.config.frontBias * fluidFactor;
    const rearBase = 0.5 * pedal * this.config.maxTotalBrakeTorqueNm * (1 - this.config.frontBias) * fluidFactor;
    const hbPerWheel = hb * this.config.maxHandbrakeTorquePerWheelNm;

    this.torquesOut[0] =
      frontBase * this.absPressureFactor[0] * this.fadeFactor[0] +
      (handbrakeWheelFlags[0] ? hbPerWheel : 0);
    this.torquesOut[1] =
      frontBase * this.absPressureFactor[1] * this.fadeFactor[1] +
      (handbrakeWheelFlags[1] ? hbPerWheel : 0);
    this.torquesOut[2] =
      rearBase * this.absPressureFactor[2] * this.fadeFactor[2] +
      (handbrakeWheelFlags[2] ? hbPerWheel : 0);
    this.torquesOut[3] =
      rearBase * this.absPressureFactor[3] * this.fadeFactor[3] +
      (handbrakeWheelFlags[3] ? hbPerWheel : 0);

    return this.torquesOut;
  }

  /**
   * Read-only preview of per-wheel brake torque magnitudes using the current ABS,
   * fade, and fluid-boil factors without mutating ABS controller state.
   */
  public peekPerWheelBrakeTorqueNm(
    serviceBrakeInput: number,
    handbrakeInput: number,
    handbrakeWheelFlags: readonly [boolean, boolean, boolean, boolean],
    brakeFluidFactor = 1,
    out?: [number, number, number, number],
  ): [number, number, number, number] {
    const pedal = clampFinite(serviceBrakeInput, 0, 1, 0);
    const hb = clampFinite(handbrakeInput, 0, 1, 0);
    const fluidFactor = clampFinite(brakeFluidFactor, 0.12, 1, 1);
    const frontBase = 0.5 * pedal * this.config.maxTotalBrakeTorqueNm * this.config.frontBias * fluidFactor;
    const rearBase = 0.5 * pedal * this.config.maxTotalBrakeTorqueNm * (1 - this.config.frontBias) * fluidFactor;
    const hbPerWheel = hb * this.config.maxHandbrakeTorquePerWheelNm;

    const target: [number, number, number, number] = out ?? [0, 0, 0, 0];
    target[0] =
      frontBase * this.absPressureFactor[0] * this.fadeFactor[0] +
      (handbrakeWheelFlags[0] ? hbPerWheel : 0);
    target[1] =
      frontBase * this.absPressureFactor[1] * this.fadeFactor[1] +
      (handbrakeWheelFlags[1] ? hbPerWheel : 0);
    target[2] =
      rearBase * this.absPressureFactor[2] * this.fadeFactor[2] +
      (handbrakeWheelFlags[2] ? hbPerWheel : 0);
    target[3] =
      rearBase * this.absPressureFactor[3] * this.fadeFactor[3] +
      (handbrakeWheelFlags[3] ? hbPerWheel : 0);
    return target;
  }
}
