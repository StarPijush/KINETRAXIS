import { validateRuntimeProfile } from '../../engineering/engine/compiler/RuntimeProfileValidation';
import type { EngineRuntimeProfile } from '../../engineering/engine/compiler/EngineRuntimeProfile';
import { validateDrivetrainSetup } from '../../engineering/drivetrain/DrivetrainValidation';
import type { DrivetrainRuntimeProfile } from '../../engineering/drivetrain/DrivetrainTypes';
import { CommandQueue } from '../commands/CommandQueue';
import type { RejectedCommandDiagnostic, SimulationCommand } from '../commands/SimulationCommands';
import {
  defaultMonotonicNowMs,
  type MonotonicTimeSource,
} from '../core/SimulationClock';
import {
  createDefaultSimulationConfig,
  validateSimulationConfig,
  type SimulationConfig,
  type TransportMode,
} from '../core/SimulationConfig';
import { FixedTimestepScheduler, type SchedulerStepReport } from '../core/FixedTimestepScheduler';
import { SimulationLifecycle } from '../core/SimulationLifecycle';
import type { SimulationStatus } from '../core/SimulationTypes';
import {
  SimulationDiagnostics,
  type SimulationDiagnosticsReport,
} from '../diagnostics/SimulationDiagnostics';
import type {
  DrivingTelemetrySnapshot,
  SimulationSnapshot,
} from '../snapshots/SimulationSnapshot';
import { buildSimulationSnapshot } from '../snapshots/SnapshotBuilder';
import { isSharedArrayBufferTransportAvailable } from '../transport/SharedMemoryTransport';
import { validateVehicleConfig } from '../vehicle/VehicleConfig';
import type { VehicleConfig } from '../vehicle/VehicleTypes';
import type { CollisionWorld } from '../collision/CollisionWorld';
import { SimulationRegistry } from './SimulationRegistry';
import { SimulationWorld } from './SimulationWorld';

export interface SimulationInitializeOptions {
  engineProfile: EngineRuntimeProfile;
  drivetrainProfile: DrivetrainRuntimeProfile;
  vehicleConfig?: VehicleConfig;
  vehicleSpawnHeightOverrideM?: number;
  collisionWorld?: CollisionWorld;
  config?: Partial<SimulationConfig>;
  entityId?: string;
  entityLabel?: string;
}

/**
 * Complete self-contained deterministic simulation runtime.
 * Runs identically inside a dedicated Web Worker OR directly inside Node/unit tests.
 * Zero React or Babylon.js dependencies.
 */
export class SimulationRuntime {
  public readonly lifecycle = new SimulationLifecycle();
  public readonly registry = new SimulationRegistry();
  public readonly commandQueue = new CommandQueue();
  public readonly diagnostics = new SimulationDiagnostics(240);

  private config: SimulationConfig = createDefaultSimulationConfig();
  private scheduler: FixedTimestepScheduler;
  private world: SimulationWorld | null = null;
  private activeTransport: TransportMode = 'transferable';
  private readonly timeSource: MonotonicTimeSource;

  constructor(timeSource: MonotonicTimeSource = defaultMonotonicNowMs) {
    this.timeSource = timeSource;
    this.scheduler = new FixedTimestepScheduler(
      {
        fixedDtS: this.config.fixedDtS,
        maxAccumulatedTimeS: this.config.maxAccumulatedTimeS,
        maxCatchUpSteps: this.config.maxCatchUpSteps,
        simulationSpeed: this.config.simulationSpeed,
      },
      this.timeSource,
    );
  }

  public get status(): SimulationStatus {
    return this.lifecycle.status;
  }

  public getConfig(): SimulationConfig {
    return { ...this.config };
  }

  public getActiveTransport(): TransportMode {
    return this.activeTransport;
  }

  public initialize(options: SimulationInitializeOptions): void {
    // Reject invalid Phase 1 profiles before altering runtime state
    const engCheck = validateRuntimeProfile(options.engineProfile);
    if (!engCheck.valid) {
      this.lifecycle.transitionTo('ERROR', engCheck.errors.join('; '));
      throw new Error(`Invalid EngineRuntimeProfile: ${engCheck.errors.join('; ')}`);
    }

    const dtCheck = validateDrivetrainSetup({
      gearbox: options.drivetrainProfile.gearbox,
      differential: options.drivetrainProfile.differential,
      loadedWheelRadiusM: options.drivetrainProfile.loadedWheelRadiusM,
      enginePeakTorqueNm: options.engineProfile.peakTorqueNm,
    });
    if (!dtCheck.valid) {
      this.lifecycle.transitionTo('ERROR', dtCheck.errors.join('; '));
      throw new Error(`Invalid DrivetrainRuntimeProfile: ${dtCheck.errors.join('; ')}`);
    }

    const nextConfig = createDefaultSimulationConfig(options.config);
    validateSimulationConfig(nextConfig);
    this.config = nextConfig;

    this.activeTransport =
      nextConfig.preferredTransport === 'shared-array-buffer' &&
      isSharedArrayBufferTransportAvailable()
        ? 'shared-array-buffer'
        : 'transferable';

    this.registry.clear();
    this.registry.register({
      id: options.entityId ?? options.engineProfile.id,
      label: options.entityLabel ?? options.engineProfile.name,
      engineProfile: options.engineProfile,
      drivetrainProfile: options.drivetrainProfile,
    });

    if (options.vehicleConfig) {
      try {
        validateVehicleConfig(options.vehicleConfig);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.lifecycle.transitionTo('ERROR', msg);
        throw err;
      }
    }

    this.world = new SimulationWorld(
      options.engineProfile,
      options.drivetrainProfile,
      this.config,
      options.vehicleConfig,
      options.vehicleSpawnHeightOverrideM,
      options.collisionWorld,
    );

    this.commandQueue.reset();
    this.diagnostics.reset();
    this.scheduler = new FixedTimestepScheduler(
      {
        fixedDtS: this.config.fixedDtS,
        maxAccumulatedTimeS: this.config.maxAccumulatedTimeS,
        maxCatchUpSteps: this.config.maxCatchUpSteps,
        simulationSpeed: this.config.simulationSpeed,
      },
      this.timeSource,
    );

    this.lifecycle.transitionTo('INITIALIZED');
  }

  public start(): void {
    this.ensureInitialized();
    this.scheduler.resume();
    this.lifecycle.transitionTo('RUNNING');
  }

  public pause(): void {
    if (this.lifecycle.status === 'RUNNING') {
      this.scheduler.pause();
      this.lifecycle.transitionTo('PAUSED');
    }
  }

  public resume(): void {
    if (this.lifecycle.status === 'PAUSED') {
      this.scheduler.resume();
      this.lifecycle.transitionTo('RUNNING');
    }
  }

  public stop(): void {
    if (this.lifecycle.canTransitionTo('STOPPED')) {
      this.scheduler.pause();
      this.lifecycle.transitionTo('STOPPED');
    }
  }

  public reset(): void {
    this.ensureInitialized();
    this.world!.reset(this.config);
    this.commandQueue.reset();
    this.scheduler.reset();
    this.diagnostics.reset();
    if (this.lifecycle.status !== 'INITIALIZED') {
      this.lifecycle.transitionTo('INITIALIZED');
    }
  }

  public setSimulationSpeed(speed: number): void {
    this.scheduler.setSimulationSpeed(speed);
    this.config.simulationSpeed = speed;
  }

  public enqueueCommand(raw: unknown): {
    accepted: boolean;
    diagnostic?: RejectedCommandDiagnostic;
  } {
    this.ensureInitialized();
    return this.commandQueue.enqueue(raw, {
      forwardGearCount: this.world!.drivetrainProfile.gearbox.forwardRatios.length,
    });
  }

  /**
   * Advances the simulation by a frame delta (seconds) using the bounded
   * 120 Hz accumulator scheduler.
   */
  public advanceFrame(rawDeltaS: number): SchedulerStepReport {
    this.ensureInitialized();
    if (this.lifecycle.status !== 'RUNNING') {
      return {
        stepsExecuted: 0,
        remainingAccumulatorS: this.scheduler.getDiagnostics().accumulatorS,
        droppedTimeS: 0,
        overloaded: false,
        simTimeS: this.scheduler.clock.simTimeS,
        tick: this.scheduler.clock.tick,
      };
    }
    return this.scheduler.advanceFrame(rawDeltaS, (dtS, tick) => {
      this.executeSingleTick(dtS, tick);
    });
  }

  /** Pumps one real-time frame using the monotonic clock source. */
  public pumpMonotonic(): SchedulerStepReport {
    this.ensureInitialized();
    if (this.lifecycle.status !== 'RUNNING') {
      return {
        stepsExecuted: 0,
        remainingAccumulatorS: this.scheduler.getDiagnostics().accumulatorS,
        droppedTimeS: 0,
        overloaded: false,
        simTimeS: this.scheduler.clock.simTimeS,
        tick: this.scheduler.clock.tick,
      };
    }
    return this.scheduler.pumpMonotonic((dtS, tick) => {
      this.executeSingleTick(dtS, tick);
    });
  }

  /**
   * Deterministic test/replay entry point: runs exactly `tickCount` fixed steps
   * regardless of wall-clock timing.
   */
  public stepDeterministicTicks(tickCount: number): SchedulerStepReport {
    this.ensureInitialized();
    return this.scheduler.stepExactTicks(tickCount, (dtS, tick) => {
      this.executeSingleTick(dtS, tick);
    });
  }

  public getDiagnosticsReport(): SimulationDiagnosticsReport {
    return this.diagnostics.buildReport({
      fixedHz: this.config.fixedHz,
      fixedDtS: this.config.fixedDtS,
      scheduler: this.scheduler.getDiagnostics(),
      commandQueue: this.commandQueue.getDiagnostics(),
      activeTransport: this.activeTransport,
      crossOriginIsolated: isSharedArrayBufferTransportAvailable(),
    });
  }

  public createSnapshot(): SimulationSnapshot {
    this.ensureInitialized();
    const diag = this.getDiagnosticsReport();
    const world = this.world!;
    const telemetry = this.buildDrivingTelemetrySnapshot(world);
    return buildSimulationSnapshot({
      tick: this.scheduler.clock.tick,
      simTimeS: this.scheduler.clock.simTimeS,
      simulationStatus: this.lifecycle.status,
      state: world.state,
      diagnostics: diag,
      maxWarnings: this.config.maxSnapshotWarnings,
      vehicleId: world.vehicle?.config.id,
      vehicleState: world.vehicle?.state,
      structuralSnapshot:
        world.structuralSolver && world.structuralBridge
          ? world.structuralSolver.createSnapshot(world.structuralBridge.mode)
          : undefined,
      damageSnapshot: world.damageSystem?.createSnapshot(),
      telemetry,
    });
  }

  private buildDrivingTelemetrySnapshot(world: SimulationWorld): DrivingTelemetrySnapshot {
    const s = world.state;
    const th = world.thermalSystem.state;
    const thCons = world.thermalSystem.getConsequences();
    const v = world.vehicle;
    const brakeTel = v
      ? v.pipeline.brakeSystem.getTelemetry()
      : {
          absEnabled: world.isAbsEnabled(),
          absActive: false,
          linePressureBar: 0,
          absPressureFactor: [1, 1, 1, 1] as const,
          absPhase: ['INACTIVE', 'INACTIVE', 'INACTIVE', 'INACTIVE'] as const,
          fadeFactor: [1, 1, 1, 1] as const,
        };
    const surf = v ? v.pipeline.ground : null;
    return {
      engineOperationState: s.engine.operationState ?? 'OFF',
      ignitionOn: s.engine.ignitionOn ?? true,
      batteryCharge: s.engine.batteryCharge ?? 1,
      batteryVoltageV: s.engine.batteryVoltageV ?? 12.6,
      starterHealth: s.engine.starterHealth ?? 1,
      oilPressureKpa: s.engine.oilPressureKpa ?? th.oilPressureKpa,
      engineFailureReason: s.engine.failureReason ?? null,
      coolantTempC: th.coolantTempC,
      oilTempC: th.oilTempC,
      intakeTempC: th.intakeTempC,
      exhaustTempC: th.exhaustTempC,
      transmissionTempC: th.transmissionTempC,
      clutchTempC: th.clutchTempC,
      brakeDiscTempC: [
        th.brakeDiscTempC[0],
        th.brakeDiscTempC[1],
        th.brakeDiscTempC[2],
        th.brakeDiscTempC[3],
      ],
      brakeFluidTempC: th.brakeFluidTempC,
      brakeFluidBoiling: thCons.brakeFluidBoiling,
      tyreTempC: [th.tyreTempC[0], th.tyreTempC[1], th.tyreTempC[2], th.tyreTempC[3]],
      clutchWear: th.clutchWear,
      clutchSlipPowerW: s.clutch.slipPowerW ?? 0,
      clutchMaxCapacityNm: s.clutch.maxCapacityTorqueNm,
      clutchBitePointPedal: s.clutch.bitePointPedal ?? 0.5,
      clutchOverheated: s.clutch.overheated ?? false,
      clutchFailed: s.clutch.failed ?? false,
      shiftPhase: s.gearbox.shiftPhase ?? 'ENGAGED',
      synchroWear: s.gearbox.synchroWear ?? 0,
      grindCount: s.gearbox.grindCount ?? 0,
      missedShiftCount: s.gearbox.missedShiftCount ?? 0,
      reverseAbuseCount: s.gearbox.reverseAbuseCount ?? 0,
      lastReverseAbuseLoadNm: s.gearbox.lastReverseAbuseLoadNm ?? 0,
      lastShiftOutcome: s.gearbox.lastShiftOutcome ?? 'ENGAGED',
      differentialType: world.getDifferentialType(),
      leftWheelTorqueNm: s.differential.leftWheelTorqueNm ?? s.differential.perWheelTorqueNm,
      rightWheelTorqueNm: s.differential.rightWheelTorqueNm ?? s.differential.perWheelTorqueNm,
      wheelSpeedDiffRadS: s.differential.wheelSpeedDiffRadS ?? 0,
      windupTorqueNm: s.differential.windupTorqueNm ?? 0,
      roadSurfaceId: surf ? surf.surfaceId : 'dry_asphalt',
      roadSurfaceMu: surf ? surf.frictionCoefficient : 1.0,
      absEnabled: brakeTel.absEnabled,
      absActive: brakeTel.absActive,
      absPhases: [
        brakeTel.absPhase[0],
        brakeTel.absPhase[1],
        brakeTel.absPhase[2],
        brakeTel.absPhase[3],
      ],
      brakeLinePressureBar: brakeTel.linePressureBar,
      brakeFadeFactor: [
        brakeTel.fadeFactor[0],
        brakeTel.fadeFactor[1],
        brakeTel.fadeFactor[2],
        brakeTel.fadeFactor[3],
      ],
      brakePadWear: [
        th.brakePadWear[0],
        th.brakePadWear[1],
        th.brakePadWear[2],
        th.brakePadWear[3],
      ],
      tyreWear: [th.tyreWear[0], th.tyreWear[1], th.tyreWear[2], th.tyreWear[3]],
      tyrePressureBar: [
        th.tyrePressureBar[0],
        th.tyrePressureBar[1],
        th.tyrePressureBar[2],
        th.tyrePressureBar[3],
      ],
      tyreAquaplaningFactor: v
        ? [
            v.state.wheels[0].tyre.aquaplaningFactor ?? 1,
            v.state.wheels[1].tyre.aquaplaningFactor ?? 1,
            v.state.wheels[2].tyre.aquaplaningFactor ?? 1,
            v.state.wheels[3].tyre.aquaplaningFactor ?? 1,
          ]
        : [1, 1, 1, 1],
      tyreCamberAngleRad: v
        ? [
            v.state.wheels[0].suspension.camberAngleRad ?? 0,
            v.state.wheels[1].suspension.camberAngleRad ?? 0,
            v.state.wheels[2].suspension.camberAngleRad ?? 0,
            v.state.wheels[3].suspension.camberAngleRad ?? 0,
          ]
        : [0, 0, 0, 0],
      tyrePunctured: [
        th.tyrePunctured[0],
        th.tyrePunctured[1],
        th.tyrePunctured[2],
        th.tyrePunctured[3],
      ],
      frontSuspensionLayout: v?.config.wheels[0].suspension.layout ?? 'double_wishbone',
      rearSuspensionLayout: v?.config.wheels[2].suspension.layout ?? 'multi_link',
      frontArbTransferN: v?.pipeline.lastFrontArbTransferN ?? 0,
      rearArbTransferN: v?.pipeline.lastRearArbTransferN ?? 0,
      steeringRackPositionM: v?.state.steering.rackPositionM ?? 0,
      steeringAligningTorqueNm: v?.state.steering.aligningTorqueNm ?? 0,
      fuelLiters: world.fuelSystem.state.fuelLiters,
      fuelCapacityLiters: world.fuelSystem.config.capacityLiters,
      fuelLevelPct: world.fuelSystem.state.fuelLevelPct,
      fuelMassKg: world.fuelSystem.state.fuelMassKg,
      fuelFlowLPerH: world.fuelSystem.state.fuelFlowLPerH,
      instantConsumptionLPer100Km: world.fuelSystem.state.instantConsumptionLPer100Km,
      averageConsumptionLPer100Km: world.fuelSystem.state.averageConsumptionLPer100Km,
      estimatedRangeKm: world.fuelSystem.state.estimatedRangeKm,
      fuelEmpty: world.fuelSystem.state.fuelEmpty,
      lowFuelWarning: world.fuelSystem.state.lowFuelWarning,
      engineBlockTempC: th.engineBlockTempC,
      radiatorTempC: th.radiatorTempC,
      coolantFlowLPerMin: th.coolantFlowLPerMin,
      coolantLevelL: th.coolantLevelL,
      coolantCapacityL: world.thermalSystem.config.coolantCapacityL,
      coolantPressureKpa: th.coolantPressureKpa,
      coolantBoiling: th.coolantBoiling,
      thermostatOpening: th.thermostatOpening,
      thermostatMode: th.thermostatMode,
      fanActive: th.fanActive,
      coolingStatus: th.coolingStatus,
      oilLevelL: th.oilLevelL,
      oilCapacityL: world.thermalSystem.config.oilCapacityL,
      oilViscosityCSt: th.oilViscosityCSt,
      oilStarved: th.oilStarved,
      lubricationEffectiveness: th.lubricationEffectiveness,
      gearboxTempC: th.gearboxTempC,
      differentialTempC: th.differentialTempC,
      brakePadTempC: [
        th.brakePadTempC[0],
        th.brakePadTempC[1],
        th.brakePadTempC[2],
        th.brakePadTempC[3],
      ],
      tyreTreadTempC: [
        th.tyreTreadTempC[0],
        th.tyreTreadTempC[1],
        th.tyreTreadTempC[2],
        th.tyreTreadTempC[3],
      ],
      tyreCarcassTempC: [
        th.tyreCarcassTempC[0],
        th.tyreCarcassTempC[1],
        th.tyreCarcassTempC[2],
        th.tyreCarcassTempC[3],
      ],
      ambientTempC: th.environment.ambientTempC,
      altitudeM: th.environment.altitudeM,
      airDensityKgM3: th.environment.airDensityKgM3,
      radiatorAirflowMS: th.environment.radiatorAirflowMS,
      engineBayAirflowMS: th.environment.engineBayAirflowMS,
      isWetSurface: th.environment.isWetSurface,
      thermalVfx: {
        brakeDiscGlow: [
          th.vfx.brakeDiscGlow[0],
          th.vfx.brakeDiscGlow[1],
          th.vfx.brakeDiscGlow[2],
          th.vfx.brakeDiscGlow[3],
        ],
        engineHeatHaze: th.vfx.engineHeatHaze,
        radiatorSteam: th.vfx.radiatorSteam,
        exhaustHeat: th.vfx.exhaustHeat,
        tyreSmoke: [
          th.vfx.tyreSmoke[0],
          th.vfx.tyreSmoke[1],
          th.vfx.tyreSmoke[2],
          th.vfx.tyreSmoke[3],
        ],
      },
      thermalDiagnostics: (() => {
        const values = [
          th.engineBlockTempC,
          th.coolantTempC,
          th.radiatorTempC,
          th.coolantFlowLPerMin,
          th.coolantLevelL,
          th.coolantPressureKpa,
          th.oilTempC,
          th.oilPressureKpa,
          th.oilLevelL,
          th.oilViscosityCSt,
          th.gearboxTempC,
          th.differentialTempC,
          th.clutchTempC,
          th.brakeFluidTempC,
          th.environment.ambientTempC,
          th.environment.airDensityKgM3,
          th.environment.radiatorAirflowMS,
          th.brakeDiscTempC[0],
          th.brakeDiscTempC[1],
          th.brakeDiscTempC[2],
          th.brakeDiscTempC[3],
          th.brakePadTempC[0],
          th.brakePadTempC[1],
          th.brakePadTempC[2],
          th.brakePadTempC[3],
          th.tyreTreadTempC[0],
          th.tyreTreadTempC[1],
          th.tyreTreadTempC[2],
          th.tyreTreadTempC[3],
          th.tyreCarcassTempC[0],
          th.tyreCarcassTempC[1],
          th.tyreCarcassTempC[2],
          th.tyreCarcassTempC[3],
        ];
        let invalidFieldCount = 0;
        for (let i = 0; i < values.length; i += 1) {
          if (!Number.isFinite(values[i])) invalidFieldCount += 1;
        }
        return {
          allFinite: invalidFieldCount === 0,
          invalidFieldCount,
          coolingSensorValid:
            Number.isFinite(th.coolantTempC) &&
            th.coolantTempC >= -50 &&
            th.coolantTempC <= 220,
          oilSensorValid:
            Number.isFinite(th.oilTempC) &&
            Number.isFinite(th.oilPressureKpa) &&
            th.oilPressureKpa >= 0,
        };
      })(),
    };
  }

  public getWorld(): SimulationWorld | null {
    return this.world;
  }

  public getCollisionWorld(): CollisionWorld | null {
    return this.world?.collisionWorld ?? null;
  }

  public getSnapshotIntervalTicks(): number {
    return this.config.snapshotEveryTicks;
  }

  public getCurrentTick(): number {
    return this.scheduler.clock.tick;
  }

  private executeSingleTick(dtS: number, tick: number): void {
    const startMs = this.timeSource();
    const world = this.world!;

    const readyCommands = this.commandQueue.drainForTick(tick);
    for (const cmd of readyCommands) {
      this.applyCommand(cmd);
    }

    world.step(this.config, dtS, tick);

    const endMs = this.timeSource();
    const durationMs = endMs >= startMs ? endMs - startMs : 0;
    this.diagnostics.stats.recordUpdateMs(durationMs);
  }

  private applyCommand(cmd: SimulationCommand): void {
    const world = this.world!;
    switch (cmd.type) {
      case 'SET_THROTTLE':
        world.state.controls.throttle = cmd.value;
        break;
      case 'SET_BRAKE':
        world.state.controls.brake = cmd.value;
        break;
      case 'SET_CLUTCH':
        world.state.controls.clutch = cmd.value;
        break;
      case 'SET_HANDBRAKE':
        world.state.controls.handbrake = cmd.value;
        break;
      case 'SET_STEERING':
        world.state.controls.steer = cmd.value;
        break;
      case 'SELECT_GEAR':
        world.state.controls.requestedGear = cmd.gear;
        break;
      case 'GEAR_UP': {
        const maxGear = world.drivetrainProfile.gearbox.forwardRatios.length;
        const nextGear = Math.min(maxGear, world.state.gearbox.selectedGear + 1);
        world.state.controls.requestedGear = nextGear;
        break;
      }
      case 'GEAR_DOWN': {
        const nextGear = Math.max(-1, world.state.gearbox.selectedGear - 1);
        world.state.controls.requestedGear = nextGear;
        break;
      }
      case 'SET_IGNITION':
        world.state.controls.ignitionOn = cmd.on;
        world.powertrain.engine.setIgnition(world.state.engine, cmd.on);
        break;
      case 'SHUTDOWN_ENGINE':
        world.powertrain.engine.requestShutdown(world.state.engine);
        world.state.controls.ignitionOn = false;
        break;
      case 'SET_SURFACE':
        world.setRoadSurface(cmd.surfaceId);
        break;
      case 'SET_ABS_ENABLED':
        world.setAbsEnabled(cmd.enabled);
        break;
      case 'SET_DIFFERENTIAL_TYPE':
        world.setDifferentialType(cmd.differentialType);
        break;
      case 'REFUEL':
        world.refuel(cmd.liters);
        break;
      case 'START_ENGINE': {
        const vehicleSpeedMS = world.vehicle
          ? world.vehicle.state.diagnostics.forwardSpeedMS
          : world.drivetrainSpeedFallback();
        const hasCriticalFault = world.state.warnings.some(
          (w) => w.severity === 'critical' && w.code !== 'ENGINE_OVER_REV',
        );
        world.powertrain.engine.requestStart(
          world.state.engine,
          this.config,
          {
            selectedGear: world.state.gearbox.selectedGear,
            clutchPedalInput: world.state.controls.clutch,
            vehicleSpeedMS,
            hasCriticalFault,
            tick: this.scheduler.clock.tick,
          },
          world.state.warnings,
        );
        break;
      }
      case 'RESTART_ENGINE':
        world.powertrain.engine.restartToIdle(world.state.engine);
        break;
      case 'SET_SIMULATION_SPEED':
        this.setSimulationSpeed(cmd.speed);
        break;
    }
  }

  private ensureInitialized(): void {
    if (!this.world) {
      throw new Error('SimulationRuntime must be initialized before stepping or inspecting.');
    }
  }
}
