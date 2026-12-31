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
import type { SimulationSnapshot } from '../snapshots/SimulationSnapshot';
import { buildSimulationSnapshot } from '../snapshots/SnapshotBuilder';
import { isSharedArrayBufferTransportAvailable } from '../transport/SharedMemoryTransport';
import { validateVehicleConfig } from '../vehicle/VehicleConfig';
import type { VehicleConfig } from '../vehicle/VehicleTypes';
import { SimulationRegistry } from './SimulationRegistry';
import { SimulationWorld } from './SimulationWorld';

export interface SimulationInitializeOptions {
  engineProfile: EngineRuntimeProfile;
  drivetrainProfile: DrivetrainRuntimeProfile;
  vehicleConfig?: VehicleConfig;
  vehicleSpawnHeightOverrideM?: number;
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
    return buildSimulationSnapshot({
      tick: this.scheduler.clock.tick,
      simTimeS: this.scheduler.clock.simTimeS,
      simulationStatus: this.lifecycle.status,
      state: world.state,
      diagnostics: diag,
      maxWarnings: this.config.maxSnapshotWarnings,
      vehicleId: world.vehicle?.config.id,
      vehicleState: world.vehicle?.state,
    });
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
