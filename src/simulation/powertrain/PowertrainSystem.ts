import type { DrivetrainRuntimeProfile } from '../../engineering/drivetrain/DrivetrainTypes';
import type { EngineRuntimeProfile } from '../../engineering/engine/compiler/EngineRuntimeProfile';
import type { PowertrainDamageModifiers } from '../damage/DamageTypes';
import type { SimulationConfig } from '../core/SimulationConfig';
import type { PowertrainSimulationState } from '../core/SimulationState';
import { ClutchRuntime } from './ClutchRuntime';
import { DrivetrainRuntime } from './DrivetrainRuntime';
import { EngineRuntime } from './EngineRuntime';

/**
 * Orchestrates deterministic fixed-timestep coupling across:
 *   EngineRuntime -> ClutchRuntime -> GearboxRuntime -> DifferentialRuntime -> Wheels.
 */
export class PowertrainSystem {
  public readonly engine: EngineRuntime;
  public readonly clutch: ClutchRuntime;
  public readonly drivetrain: DrivetrainRuntime;

  constructor(
    engineProfile: EngineRuntimeProfile,
    drivetrainProfile: DrivetrainRuntimeProfile,
    config: SimulationConfig,
  ) {
    this.engine = new EngineRuntime(engineProfile);
    this.clutch = new ClutchRuntime(engineProfile.peakTorqueNm, config);
    this.drivetrain = new DrivetrainRuntime(drivetrainProfile);
  }

  public step(
    state: PowertrainSimulationState,
    config: SimulationConfig,
    dtS: number,
    tick: number,
  ): void {
    // Clear transient per-tick warnings buffer (bounded in snapshot builder)
    state.warnings.length = 0;

    // 1. Validate & apply requested gear change (manual clutch + reverse interlocks)
    const diffInputOmega = this.drivetrain.differential.getInputOmegaRadS(
      this.drivetrain.getAverageDrivenWheelOmega(state.wheels),
    );
    const benchSpeedMS =
      this.drivetrain.getAverageDrivenWheelOmega(state.wheels) *
      this.drivetrain.profile.loadedWheelRadiusM;
    this.handleGearRequest(state, config, diffInputOmega, benchSpeedMS, tick);
    this.expireStarterFeedback(state, tick);

    // 1b. If starter motor is actively cranking, integrate crankshaft decoupled from wheels
    if (state.engine.starterActive) {
      this.engine.stepStarter(
        state.engine,
        state.controls.throttle,
        dtS,
        config,
        {
          selectedGear: state.gearbox.selectedGear,
          clutchPedalInput: state.controls.clutch,
          vehicleSpeedMS: benchSpeedMS,
          tick,
        },
        state.warnings,
      );
      state.clutch.slipping = false;
      state.clutch.slipRadS = 0;
      state.clutch.transmittedTorqueNm = 0;
      state.clutch.pedalInput = state.controls.clutch;
      state.clutch.engagement = Math.max(0, Math.min(1, 1 - state.controls.clutch));
      const dtOut = this.drivetrain.updateDrivetrainAndWheels({
        gearboxState: state.gearbox,
        differentialState: state.differential,
        wheels: state.wheels,
        controls: state.controls,
        clutchTorqueNm: 0,
        config,
        dtS,
        tick,
        warnings: state.warnings,
      });
      state.totalTractiveForceN = dtOut.totalTractiveForceN;
      state.estimatedLongitudinalSpeedMS = dtOut.estimatedLongitudinalSpeedMS;
      return;
    }

    // 2. Pre-evaluate engine torque once so implicit clutch solve and crankshaft integration agree
    const engStalledOrOff = state.engine.status === 'STALLED' || state.engine.status === 'OFF';
    const engOutput = this.engine.evaluateTorque(
      state.engine.rpm,
      state.controls.throttle,
      engStalledOrOff,
      config,
    );
    const engineFree = !engStalledOrOff && !engOutput.stallDetected;

    // 3. Implicitly coupled clutch torque using actual bench wheel impedance
    const gearConnected = state.gearbox.activeRatio !== 0;
    const avgDrivenOmega = this.drivetrain.getAverageDrivenWheelOmega(state.wheels);
    const gearboxInputOmega = this.drivetrain.getGearboxInputOmega(state.gearbox, state.wheels);
    const fd = this.drivetrain.differential.definition.finalDriveRatio;
    const signedTotalRatio = state.gearbox.activeRatio * fd;
    const drivetrainEff =
      this.drivetrain.gearbox.definition.efficiency *
      this.drivetrain.differential.definition.efficiency;
    const drivenCount = this.drivetrain.differential.drivenWheelCount;
    const benchWheelInertia =
      config.wheelRotationalInertiaKgM2 + config.virtualBenchLoadInertiaKgM2;
    const benchDrag =
      config.wheelViscousDragNmSPerRad * avgDrivenOmega +
      (Math.abs(avgDrivenOmega) > 0.01 ? Math.sign(avgDrivenOmega) * config.wheelBearingDragNm : 0);
    const benchBrakeMag =
      Math.max(0, Math.min(1, state.controls.brake)) * config.maxServiceBrakeTorquePerWheelNm;
    let wheelFreeOmega = avgDrivenOmega - (benchDrag / Math.max(1e-4, benchWheelInertia)) * dtS;
    if (benchBrakeMag > 0 && Math.abs(avgDrivenOmega) > 1e-4) {
      const brkDir = Math.sign(avgDrivenOmega);
      const next = wheelFreeOmega - ((brkDir * benchBrakeMag) / Math.max(1e-4, benchWheelInertia)) * dtS;
      wheelFreeOmega = Math.sign(next) !== brkDir ? 0 : next;
    }

    const clutchTorqueNm = this.clutch.evaluateImplicit(state.clutch, {
      pedalInput: state.controls.clutch,
      engineOmegaRadS: state.engine.angularVelocityRadS,
      engineNetTorqueNm: engOutput.netTorqueNm,
      engineInertiaKgM2: this.engine.profile.estimatedInertiaKgM2,
      engineFree,
      gearboxInputOmegaRadS: gearboxInputOmega,
      gearConnected,
      signedTotalRatio,
      drivetrainEfficiency: drivetrainEff,
      drivenWheelCount: drivenCount,
      wheelEffectiveInertiaKgM2: benchWheelInertia,
      wheelFreeOmegaRadS: wheelFreeOmega,
      dtS,
    });

    // 4. Integrate engine crankshaft using net combustion torque minus clutch reaction load
    this.engine.integrate(
      state.engine,
      clutchTorqueNm,
      state.controls.throttle,
      dtS,
      config,
      tick,
      state.warnings,
      engOutput,
    );

    // 5. Propagate clutch torque through gearbox -> differential -> wheels
    const dtOut = this.drivetrain.updateDrivetrainAndWheels({
      gearboxState: state.gearbox,
      differentialState: state.differential,
      wheels: state.wheels,
      controls: state.controls,
      clutchTorqueNm,
      config,
      dtS,
      tick,
      warnings: state.warnings,
    });

    state.totalTractiveForceN = dtOut.totalTractiveForceN;
    state.estimatedLongitudinalSpeedMS = dtOut.estimatedLongitudinalSpeedMS;
  }

  /**
   * Phase 3 vehicle-dynamics integration boundary:
   * Computes Engine -> Clutch -> Gearbox -> Differential torque output using the
   * physical vehicle's actual driven-wheel angular velocity, tyre-damped rotational
   * impedance, and free wheel velocity — WITHOUT applying Phase 2's virtual bench
   * load or integrating wheels.
   *
   * Returns per-driven-wheel drive torque (N·m) for VehicleForcePipeline to apply
   * directly to the physical wheel assemblies (eliminating torque double-counting).
   */
  public stepPowertrainForVehicle(params: {
    state: PowertrainSimulationState;
    config: SimulationConfig;
    averageDrivenWheelOmegaRadS: number;
    vehicleMassKg: number;
    wheelRadiusM: number;
    wheelInertiaKgM2: number;
    /** Effective tyre-damped wheel inertia (I_w + dt * k_t) averaged over driven wheels. */
    effectiveDrivenWheelInertiaKgM2?: number;
    /** Free driven-wheel angular velocity (rad/s) after tyre/brake/drag but before drive torque. */
    freeDrivenWheelOmegaRadS?: number;
    /** Optional exact nonlinear predictor returning post-step average driven wheel ω for a candidate drive torque. */
    predictAverageDrivenWheelOmega?: (perWheelDriveTorqueNm: number) => number;
    vehicleForwardSpeedMS?: number;
    /** Optional Phase 5.4 engine & drivetrain damage modifiers (undefined in default rigid_body mode). */
    damageModifiers?: PowertrainDamageModifiers;
    dtS: number;
    tick: number;
  }): { perWheelDriveTorqueNm: number } {
    const {
      state,
      config,
      averageDrivenWheelOmegaRadS,
      vehicleMassKg,
      wheelRadiusM,
      wheelInertiaKgM2,
      effectiveDrivenWheelInertiaKgM2,
      freeDrivenWheelOmegaRadS,
      predictAverageDrivenWheelOmega,
      vehicleForwardSpeedMS,
      damageModifiers,
      dtS,
      tick,
    } = params;

    state.warnings.length = 0;

    // 1. Validate & apply gear change using physical driven-wheel speed, clutch interlock, and damage restrictions
    if (damageModifiers && state.controls.requestedGear > damageModifiers.gearboxMaxGear) {
      state.controls.requestedGear = damageModifiers.gearboxMaxGear;
    }
    const diffInputOmega = this.drivetrain.differential.getInputOmegaRadS(
      averageDrivenWheelOmegaRadS,
    );
    const speedMS =
      vehicleForwardSpeedMS !== undefined
        ? vehicleForwardSpeedMS
        : averageDrivenWheelOmegaRadS * wheelRadiusM;
    this.handleGearRequest(state, config, diffInputOmega, speedMS, tick);
    this.expireStarterFeedback(state, tick);

    // 1b. If starter motor is actively cranking, integrate crankshaft decoupled from wheels
    // so starter torque can never creep or launch the vehicle.
    if (state.engine.starterActive) {
      this.engine.stepStarter(
        state.engine,
        state.controls.throttle,
        dtS,
        config,
        {
          selectedGear: state.gearbox.selectedGear,
          clutchPedalInput: state.controls.clutch,
          vehicleSpeedMS: speedMS,
          tick,
        },
        state.warnings,
      );
      state.clutch.slipping = false;
      state.clutch.slipRadS = 0;
      state.clutch.transmittedTorqueNm = 0;
      state.clutch.pedalInput = state.controls.clutch;
      state.clutch.engagement = Math.max(0, Math.min(1, 1 - state.controls.clutch));
      this.drivetrain.gearbox.update(state.gearbox, 0, diffInputOmega, tick, state.warnings);
      this.drivetrain.differential.update(
        state.differential,
        0,
        averageDrivenWheelOmegaRadS,
        tick,
        state.warnings,
      );
      return { perWheelDriveTorqueNm: 0 };
    }

    // 2. Pre-evaluate engine torque once for consistent implicit clutch solve (+ optional Phase 5.4 engine damage)
    if (damageModifiers?.engineShutdown) {
      state.engine.status = 'OFF';
    }
    const engStalledOrOff = state.engine.status === 'STALLED' || state.engine.status === 'OFF';
    const rawEngOutput = this.engine.evaluateTorque(
      state.engine.rpm,
      state.controls.throttle,
      engStalledOrOff,
      config,
    );
    const engOutput = damageModifiers
      ? {
          ...rawEngOutput,
          netTorqueNm: damageModifiers.engineShutdown
            ? Math.min(0, rawEngOutput.netTorqueNm - damageModifiers.engineFrictionAddNm)
            : rawEngOutput.netTorqueNm * damageModifiers.engineTorqueFactor -
              damageModifiers.engineFrictionAddNm,
          grossTorqueNm: rawEngOutput.grossTorqueNm * damageModifiers.engineTorqueFactor,
          brakeTorqueNm: rawEngOutput.brakeTorqueNm * damageModifiers.engineTorqueFactor,
          stallDetected: rawEngOutput.stallDetected || damageModifiers.engineShutdown,
        }
      : rawEngOutput;
    const engineFree = !engStalledOrOff && !engOutput.stallDetected;

    // 3. Implicit backward-Euler clutch coupling using actual wheel + tyre damping impedance
    const gearConnected =
      state.gearbox.activeRatio !== 0 &&
      (damageModifiers ? damageModifiers.drivelineConnected : true);
    const gearboxInputOmega = this.drivetrain.gearbox.getInputOmegaRadS(
      state.gearbox,
      diffInputOmega,
    );
    const fd = this.drivetrain.differential.definition.finalDriveRatio;
    const signedTotalRatio = state.gearbox.activeRatio * fd;
    const baseDrivetrainEff =
      this.drivetrain.gearbox.definition.efficiency *
      this.drivetrain.differential.definition.efficiency;
    const drivetrainEff = damageModifiers
      ? baseDrivetrainEff * damageModifiers.gearboxEfficiencyFactor * damageModifiers.diffTorqueFactor
      : baseDrivetrainEff;
    const drivenCount = this.drivetrain.differential.drivenWheelCount;
    void vehicleMassKg;

    let clutchTorqueNm: number;
    if (predictAverageDrivenWheelOmega) {
      clutchTorqueNm = this.clutch.evaluateCoupled(state.clutch, {
        pedalInput: state.controls.clutch,
        engineOmegaRadS: state.engine.angularVelocityRadS,
        engineNetTorqueNm: engOutput.netTorqueNm,
        engineInertiaKgM2: this.engine.profile.estimatedInertiaKgM2,
        engineFree,
        gearboxInputOmegaRadS: gearboxInputOmega,
        gearConnected,
        signedTotalRatio,
        drivetrainEfficiency: drivetrainEff,
        drivenWheelCount: drivenCount,
        predictWheelOmega: predictAverageDrivenWheelOmega,
        dtS,
      });
    } else {
      const wheelEffInertia =
        effectiveDrivenWheelInertiaKgM2 !== undefined && effectiveDrivenWheelInertiaKgM2 > 0
          ? effectiveDrivenWheelInertiaKgM2
          : wheelInertiaKgM2;
      const wheelFreeOmega =
        freeDrivenWheelOmegaRadS !== undefined
          ? freeDrivenWheelOmegaRadS
          : averageDrivenWheelOmegaRadS;

      clutchTorqueNm = this.clutch.evaluateImplicit(state.clutch, {
        pedalInput: state.controls.clutch,
        engineOmegaRadS: state.engine.angularVelocityRadS,
        engineNetTorqueNm: engOutput.netTorqueNm,
        engineInertiaKgM2: this.engine.profile.estimatedInertiaKgM2,
        engineFree,
        gearboxInputOmegaRadS: gearboxInputOmega,
        gearConnected,
        signedTotalRatio,
        drivetrainEfficiency: drivetrainEff,
        drivenWheelCount: drivenCount,
        wheelEffectiveInertiaKgM2: wheelEffInertia,
        wheelFreeOmegaRadS: wheelFreeOmega,
        dtS,
      });
    }

    // 4. Integrate engine crankshaft using the exact same precomputed engineOutput
    this.engine.integrate(
      state.engine,
      clutchTorqueNm,
      state.controls.throttle,
      dtS,
      config,
      tick,
      state.warnings,
      engOutput,
    );

    const scaledClutchTorqueNm = damageModifiers
      ? clutchTorqueNm * damageModifiers.clutchCapacityFactor
      : clutchTorqueNm;

    // 5. Propagate torque through gearbox & differential ONLY (wheel integration belongs to Phase 3)
    const rawGearboxOutTorqueNm = this.drivetrain.gearbox.update(
      state.gearbox,
      damageModifiers && !damageModifiers.drivelineConnected ? 0 : scaledClutchTorqueNm,
      diffInputOmega,
      tick,
      state.warnings,
    );
    const gearboxOutTorqueNm = damageModifiers
      ? rawGearboxOutTorqueNm * damageModifiers.gearboxEfficiencyFactor
      : rawGearboxOutTorqueNm;

    const rawPerWheelDriveTorqueNm = this.drivetrain.differential.update(
      state.differential,
      gearboxOutTorqueNm,
      averageDrivenWheelOmegaRadS,
      tick,
      state.warnings,
    );
    const perWheelDriveTorqueNm = damageModifiers
      ? damageModifiers.drivelineConnected
        ? rawPerWheelDriveTorqueNm * damageModifiers.diffTorqueFactor
        : 0
      : rawPerWheelDriveTorqueNm;

    return { perWheelDriveTorqueNm };
  }

  private handleGearRequest(
    state: PowertrainSimulationState,
    config: SimulationConfig,
    diffInputOmegaRadS: number,
    vehicleSpeedMS: number,
    tick: number,
  ): void {
    const prevRejection = state.gearbox.lastShiftRejection ?? null;
    const requestedGear = state.controls.requestedGear;

    const applied = this.drivetrain.gearbox.applyGearRequest(
      state.gearbox,
      requestedGear,
      diffInputOmegaRadS,
      this.engine.profile.redlineRpm,
      this.engine.profile.overRevLimitRpm,
      tick,
      state.warnings,
      {
        transmissionMode: config.transmissionMode,
        clutchPedalInput: state.controls.clutch,
        clutchDisengageThreshold: config.clutchShiftDisengageThreshold,
        vehicleSpeedMS,
        reverseMaxEngagementSpeedMS: config.reverseMaxEngagementSpeedMS,
        warningHoldTicks: config.shiftWarningHoldTicks,
      },
    );

    // Consume gear request immediately so a rejected command is never silently retried
    // on a future tick when the driver later depresses the clutch.
    if (!applied || requestedGear !== state.gearbox.selectedGear) {
      state.controls.requestedGear = state.gearbox.selectedGear;
    }

    // Keep recent shift rejection warning visible in snapshots for warningHoldTicks
    const activeRejection = state.gearbox.lastShiftRejection ?? null;
    if (activeRejection) {
      if (tick >= activeRejection.expiresAtTick) {
        state.gearbox.lastShiftRejection = null;
      } else if (activeRejection === prevRejection) {
        // Re-emit latched warning on intermediate ticks so per-tick clear doesn't drop it
        state.warnings.push({
          code:
            activeRejection.reason === 'INVALID_GEAR'
              ? 'INVALID_GEAR_REJECTED'
              : 'SHIFT_REJECTED',
          severity: 'warning',
          message: activeRejection.message,
          tick: activeRejection.tick,
        });
      }
    }
  }

  private expireStarterFeedback(state: PowertrainSimulationState, tick: number): void {
    const fb = state.engine.starterLastFeedback;
    if (fb && fb.status !== 'STARTING' && tick >= fb.expiresAtTick) {
      state.engine.starterLastFeedback = null;
    }
  }
}
