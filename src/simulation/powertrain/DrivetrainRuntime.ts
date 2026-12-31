import type { DrivetrainRuntimeProfile } from '../../engineering/drivetrain/DrivetrainTypes';
import { calculateTractiveForceN } from '../../engineering/drivetrain/WheelTorqueCalculator';
import type { SimulationConfig } from '../core/SimulationConfig';
import {
  clampFinite,
  sanitizeFinite,
  type ControlInputsState,
  type DifferentialRuntimeState,
  type GearboxRuntimeState,
  type SimulationWarning,
  type WheelRuntimeState,
} from '../core/SimulationTypes';
import { DifferentialRuntime } from './DifferentialRuntime';
import { GearboxRuntime } from './GearboxRuntime';

/**
 * Coordinates GearboxRuntime, DifferentialRuntime, and initial wheel rotational states.
 * Strictly a longitudinal powertrain output model — NO tyre slip or suspension physics.
 */
export class DrivetrainRuntime {
  public readonly profile: DrivetrainRuntimeProfile;
  public readonly gearbox: GearboxRuntime;
  public readonly differential: DifferentialRuntime;

  constructor(profile: DrivetrainRuntimeProfile) {
    if (!Number.isFinite(profile.loadedWheelRadiusM) || profile.loadedWheelRadiusM <= 0) {
      throw new RangeError(`Invalid loadedWheelRadiusM: ${profile.loadedWheelRadiusM}`);
    }
    this.profile = profile;
    this.gearbox = new GearboxRuntime(profile.gearbox);
    this.differential = new DifferentialRuntime(profile.differential, profile.drivenWheels);
  }

  public getAverageDrivenWheelOmega(wheels: readonly WheelRuntimeState[]): number {
    let sum = 0;
    let count = 0;
    for (const w of wheels) {
      if (w.isDriven) {
        sum += w.angularVelocityRadS;
        count += 1;
      }
    }
    return count > 0 ? sum / count : 0;
  }

  public getGearboxInputOmega(
    gearboxState: GearboxRuntimeState,
    wheels: readonly WheelRuntimeState[],
  ): number {
    const wheelOmega = this.getAverageDrivenWheelOmega(wheels);
    const diffInputOmega = this.differential.getInputOmegaRadS(wheelOmega);
    return this.gearbox.getInputOmegaRadS(gearboxState, diffInputOmega);
  }

  public updateDrivetrainAndWheels(params: {
    gearboxState: GearboxRuntimeState;
    differentialState: DifferentialRuntimeState;
    wheels: WheelRuntimeState[];
    controls: ControlInputsState;
    clutchTorqueNm: number;
    config: SimulationConfig;
    dtS: number;
    tick: number;
    warnings: SimulationWarning[];
  }): { totalTractiveForceN: number; estimatedLongitudinalSpeedMS: number } {
    const {
      gearboxState,
      differentialState,
      wheels,
      controls,
      clutchTorqueNm,
      config,
      dtS,
      tick,
      warnings,
    } = params;

    const avgDrivenOmega = this.getAverageDrivenWheelOmega(wheels);
    const diffInputOmega = this.differential.getInputOmegaRadS(avgDrivenOmega);

    const gearboxOutTorqueNm = this.gearbox.update(
      gearboxState,
      clutchTorqueNm,
      diffInputOmega,
      tick,
      warnings,
    );

    const perWheelDriveTorqueNm = this.differential.update(
      differentialState,
      gearboxOutTorqueNm,
      avgDrivenOmega,
      tick,
      warnings,
    );

    const effectiveInertiaKgM2 =
      config.wheelRotationalInertiaKgM2 + config.virtualBenchLoadInertiaKgM2;
    const radiusM = this.profile.loadedWheelRadiusM;

    let totalTractiveForceN = 0;
    let drivenSpeedSum = 0;
    let drivenCount = 0;

    for (const wheel of wheels) {
      const omega = sanitizeFinite(wheel.angularVelocityRadS, 0);
      const driveTorqueNm = wheel.isDriven ? perWheelDriveTorqueNm : 0;

      // Brake & handbrake always oppose current rotation (zero-velocity static hold clamping below)
      const serviceBrakeMag =
        clampFinite(controls.brake, 0, 1, 0) * config.maxServiceBrakeTorquePerWheelNm;
      const handbrakeMag =
        wheel.index >= 2
          ? clampFinite(controls.handbrake, 0, 1, 0) * config.maxHandbrakeTorquePerWheelNm
          : 0;
      const totalBrakeMag = serviceBrakeMag + handbrakeMag;

      const viscousDragNm = config.wheelViscousDragNmSPerRad * omega;
      const bearingDragMag = Math.abs(omega) > 0.01 ? config.wheelBearingDragNm : 0;
      const resistanceDir =
        Math.abs(omega) > 1e-4 ? Math.sign(omega) : Math.sign(driveTorqueNm);
      const brakeTorqueNm = resistanceDir * totalBrakeMag;
      const loadTorqueNm = viscousDragNm + resistanceDir * bearingDragMag;

      // When nearly stopped and brakes exceed drive torque, clamp net acceleration to zero cleanly
      const staticHold =
        Math.abs(omega) < 0.05 && Math.abs(driveTorqueNm) <= totalBrakeMag + config.wheelBearingDragNm;

      let netTorqueNm = 0;
      let angularAccelRadS2 = 0;
      let nextOmega = 0;

      if (staticHold) {
        netTorqueNm = 0;
        angularAccelRadS2 = 0;
        nextOmega = 0;
      } else {
        netTorqueNm = sanitizeFinite(driveTorqueNm - brakeTorqueNm - loadTorqueNm, 0);
        angularAccelRadS2 = netTorqueNm / effectiveInertiaKgM2;
        nextOmega = clampFinite(omega + angularAccelRadS2 * dtS, -400, 400, 0);
        // Prevent brake torque from reversing wheel spin across zero in a single step
        if (Math.abs(omega) > 1e-4 && Math.sign(nextOmega) !== Math.sign(omega) && Math.abs(driveTorqueNm) < totalBrakeMag) {
          nextOmega = 0;
        }
      }

      const tractiveForceN = wheel.isDriven
        ? sanitizeFinite(calculateTractiveForceN(driveTorqueNm, radiusM), 0)
        : 0;
      const tangentialSpeedMS = sanitizeFinite(nextOmega * radiusM, 0);

      wheel.angularVelocityRadS = nextOmega;
      wheel.driveTorqueNm = driveTorqueNm;
      wheel.brakeTorqueNm = totalBrakeMag;
      wheel.loadTorqueNm = loadTorqueNm;
      wheel.netTorqueNm = netTorqueNm;
      wheel.angularAccelerationRadS2 = angularAccelRadS2;
      wheel.tractiveForceN = tractiveForceN;
      wheel.tangentialSpeedMS = tangentialSpeedMS;

      if (wheel.isDriven) {
        totalTractiveForceN += tractiveForceN;
        drivenSpeedSum += tangentialSpeedMS;
        drivenCount += 1;
      }
    }

    return {
      totalTractiveForceN: sanitizeFinite(totalTractiveForceN, 0),
      estimatedLongitudinalSpeedMS:
        drivenCount > 0 ? sanitizeFinite(drivenSpeedSum / drivenCount, 0) : 0,
    };
  }
}
