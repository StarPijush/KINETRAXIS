import type { DrivetrainRuntimeProfile } from '../../engineering/drivetrain/DrivetrainTypes';
import type { EngineRuntimeProfile } from '../../engineering/engine/compiler/EngineRuntimeProfile';
import type { SimulationConfig, TransportMode } from '../../simulation/core/SimulationConfig';
import type {
  DifferentialType,
  GearIndex,
  SimulationErrorPayload,
  SimulationStatus,
} from '../../simulation/core/SimulationTypes';
import type { SimulationDiagnosticsReport } from '../../simulation/diagnostics/SimulationDiagnostics';
import type { SimulationSnapshot } from '../../simulation/snapshots/SimulationSnapshot';
import type { RoadSurfaceId } from '../../simulation/surfaces/RoadSurfaceTypes';
import type { VehicleConfig } from '../../simulation/vehicle/VehicleTypes';
import {
  SimulationWorkerClient,
  type SimulationWorkerClientListeners,
} from '../../simulation/workers/SimulationWorkerClient';
import type { DrivingCommandSink } from './DrivingInputController';

export type DrivingSessionPhase =
  | 'idle'
  | 'connecting'
  | 'initializing'
  | 'running'
  | 'paused'
  | 'stopped'
  | 'error';

export interface DrivingSessionState {
  phase: DrivingSessionPhase;
  workerStatus: SimulationStatus;
  transportMode: TransportMode;
  crossOriginIsolated: boolean;
  sharedArrayBufferSupported: boolean;
  fixedHz: number;
  maxForwardGear: number;
  currentGear: GearIndex;
  snapshotCount: number;
  lastSnapshotAtMs: number;
  staleSnapshot: boolean;
  lastTick?: number;
  invalidSnapshotCount?: number;
  tickRollbackCount?: number;
  error: SimulationErrorPayload | null;
  lastDiagnostics: SimulationDiagnosticsReport | null;
}

export interface SimulationWorkerClientPort {
  connect(): void;
  initialize(
    engineProfile: EngineRuntimeProfile,
    drivetrainProfile: DrivetrainRuntimeProfile,
    config?: Partial<SimulationConfig>,
    vehicleConfig?: VehicleConfig,
    vehicleSpawnHeightOverrideM?: number,
  ): void;
  start(): void;
  pause(): void;
  resume(): void;
  stop(): void;
  reset(): void;
  setThrottle(value: number): void;
  setBrake(value: number): void;
  setClutch(value: number): void;
  setHandbrake(value: number): void;
  setSteering(value: number): void;
  selectGear(gear: GearIndex): void;
  gearUp?(): void;
  gearDown?(): void;
  setIgnition?(on: boolean): void;
  shutdownEngine?(): void;
  setSurface?(surfaceId: RoadSurfaceId): void;
  setAbsEnabled?(enabled: boolean): void;
  setDifferentialType?(differentialType: DifferentialType): void;
  refuel?(liters?: number): void;
  startEngine?(): void;
  restartEngine(): void;
  dispose(): void;
}

export interface DrivingWorkerSessionOptions {
  engineProfile: EngineRuntimeProfile;
  drivetrainProfile: DrivetrainRuntimeProfile;
  vehicleConfig: VehicleConfig;
  simulationConfig?: Partial<SimulationConfig>;
  initialGear?: GearIndex;
  staleThresholdMs?: number;
  /** Injectable worker factory for deterministic Node lifecycle tests. */
  createClient?: (listeners: SimulationWorkerClientListeners) => SimulationWorkerClientPort;
  nowMs?: () => number;
  onStateChange?: (state: Readonly<DrivingSessionState>) => void;
  onSnapshot?: (snapshot: SimulationSnapshot, receivedAtMs: number) => void;
}

/**
 * Owns the single SimulationWorkerClient instance for a driving session.
 * Prevents duplicate worker spawns, tracks initialization/errors/staleness,
 * and cleans up deterministically on exit.
 */
export class DrivingWorkerSession implements DrivingCommandSink {
  private readonly options: DrivingWorkerSessionOptions;
  private readonly nowMs: () => number;
  private readonly staleThresholdMs: number;
  private readonly maxForwardGear: number;

  private client: SimulationWorkerClientPort | null = null;
  private disposed = false;
  private startedOnce = false;
  private initializePosted = false;

  private state: DrivingSessionState;

  constructor(options: DrivingWorkerSessionOptions) {
    this.options = options;
    this.nowMs = options.nowMs ?? (() => performance.now());
    this.staleThresholdMs = options.staleThresholdMs ?? 1500;
    this.maxForwardGear = Math.max(1, options.drivetrainProfile.gearbox.forwardRatios.length);

    this.state = {
      phase: 'idle',
      workerStatus: 'IDLE',
      transportMode: 'transferable',
      crossOriginIsolated: false,
      sharedArrayBufferSupported: false,
      fixedHz: 120,
      maxForwardGear: this.maxForwardGear,
      currentGear: options.initialGear ?? 0,
      snapshotCount: 0,
      lastSnapshotAtMs: 0,
      staleSnapshot: false,
      lastTick: -1,
      invalidSnapshotCount: 0,
      tickRollbackCount: 0,
      error: null,
      lastDiagnostics: null,
    };
  }

  public getState(): Readonly<DrivingSessionState> {
    return this.state;
  }

  public isDisposed(): boolean {
    return this.disposed;
  }

  public start(): void {
    if (this.disposed || this.startedOnce) return;
    this.startedOnce = true;

    this.updateState({ phase: 'connecting', error: null });

    const listeners: SimulationWorkerClientListeners = {
      onReady: (info) => {
        if (this.disposed) return;
        this.updateState({
          crossOriginIsolated: info.crossOriginIsolated,
          sharedArrayBufferSupported: info.sharedArrayBufferSupported,
        });
        this.postInitializeIfNeeded();
      },
      onInitialized: (info) => {
        if (this.disposed) return;
        this.updateState({
          workerStatus: info.status,
          transportMode: info.transportMode,
          fixedHz: info.fixedHz,
          phase: 'running',
        });
        try {
          this.client?.selectGear(this.state.currentGear);
          this.client?.start();
        } catch (err) {
          this.handleRuntimeException(err);
        }
      },
      onStatusChange: (status) => {
        if (this.disposed) return;
        let phase = this.state.phase;
        if (status === 'RUNNING') phase = 'running';
        else if (status === 'PAUSED') phase = 'paused';
        else if (status === 'STOPPED') phase = 'stopped';
        else if (status === 'ERROR') phase = 'error';
        this.updateState({ workerStatus: status, phase });
      },
      onSnapshot: (snapshot) => {
        if (this.disposed) return;
        const now = this.nowMs();
        const isFiniteOrAbsent = (v: unknown): boolean => v === undefined || Number.isFinite(v);
        const isFiniteCore =
          Number.isFinite(snapshot.tick) &&
          isFiniteOrAbsent(snapshot.engineRpm) &&
          isFiniteOrAbsent(snapshot.estimatedLongitudinalSpeedMS) &&
          (!snapshot.vehicle ||
            (Number.isFinite(snapshot.vehicle.positionWorldM.x) &&
              Number.isFinite(snapshot.vehicle.positionWorldM.y) &&
              Number.isFinite(snapshot.vehicle.positionWorldM.z) &&
              Number.isFinite(snapshot.vehicle.diagnostics.forwardSpeedMS)));
        if (!isFiniteCore) {
          this.updateState({
            invalidSnapshotCount: (this.state.invalidSnapshotCount ?? 0) + 1,
          });
          return;
        }
        const prevTick = this.state.lastTick ?? -1;
        if (prevTick >= 0 && snapshot.tick < prevTick) {
          this.updateState({
            tickRollbackCount: (this.state.tickRollbackCount ?? 0) + 1,
          });
          return;
        }
        this.state = {
          ...this.state,
          snapshotCount: this.state.snapshotCount + 1,
          lastSnapshotAtMs: now,
          lastTick: snapshot.tick,
          staleSnapshot: false,
          currentGear: snapshot.selectedGear,
        };
        this.options.onSnapshot?.(snapshot, now);
      },
      onDiagnostics: (diagnostics) => {
        if (this.disposed) return;
        this.updateState({ lastDiagnostics: diagnostics });
      },
      onError: (error) => {
        if (this.disposed) return;
        this.updateState({
          phase: 'error',
          workerStatus: 'ERROR',
          error,
        });
      },
    };

    try {
      const factory =
        this.options.createClient ??
        ((ls: SimulationWorkerClientListeners) => new SimulationWorkerClient(ls));
      this.client = factory(listeners);
      this.client.connect();
      // In real browsers we also wait briefly or post INITIALIZE immediately so no READY race occurs
      this.postInitializeIfNeeded();
    } catch (err) {
      this.handleRuntimeException(err);
    }
  }

  public checkStaleness(nowMs = this.nowMs()): boolean {
    if (this.state.phase !== 'running' || this.state.snapshotCount === 0) return false;
    const isStale = nowMs - this.state.lastSnapshotAtMs > this.staleThresholdMs;
    if (isStale !== this.state.staleSnapshot) {
      this.updateState({ staleSnapshot: isStale });
    }
    return isStale;
  }

  public pause(): void {
    if (this.disposed || !this.client || this.state.phase !== 'running') return;
    try {
      this.client.pause();
      this.updateState({ phase: 'paused', workerStatus: 'PAUSED' });
    } catch (err) {
      this.handleRuntimeException(err);
    }
  }

  public resume(): void {
    if (this.disposed || !this.client || this.state.phase !== 'paused') return;
    try {
      this.client.resume();
      this.updateState({
        phase: 'running',
        workerStatus: 'RUNNING',
        lastSnapshotAtMs: this.nowMs(),
        staleSnapshot: false,
      });
    } catch (err) {
      this.handleRuntimeException(err);
    }
  }

  public togglePause(): void {
    if (this.state.phase === 'running') this.pause();
    else if (this.state.phase === 'paused') this.resume();
  }

  public reset(): void {
    if (this.disposed || !this.client) return;
    try {
      const initialGear = this.options.initialGear ?? 0;
      this.updateState({
        currentGear: initialGear,
        staleSnapshot: false,
        lastTick: -1,
        lastSnapshotAtMs: this.nowMs(),
      });
      this.client.reset();
    } catch (err) {
      this.handleRuntimeException(err);
    }
  }

  public shiftUp(): void {
    if (this.disposed || !this.client || this.state.phase === 'error') return;
    if (typeof this.client.gearUp === 'function') {
      try {
        this.client.gearUp();
      } catch {
        // Safe swallow when worker is torn down mid-frame
      }
      return;
    }
    const next = Math.min(this.maxForwardGear, this.state.currentGear + 1);
    if (next !== this.state.currentGear) this.selectGear(next);
  }

  public shiftDown(): void {
    if (this.disposed || !this.client || this.state.phase === 'error') return;
    if (typeof this.client.gearDown === 'function') {
      try {
        this.client.gearDown();
      } catch {
        // Safe swallow when worker is torn down mid-frame
      }
      return;
    }
    const next = Math.max(-1, this.state.currentGear - 1);
    if (next !== this.state.currentGear) this.selectGear(next);
  }

  public setIgnition(on: boolean): void {
    if (this.disposed || !this.client || this.state.phase === 'error') return;
    try {
      this.client.setIgnition?.(on);
    } catch {
      // Safe swallow
    }
  }

  public shutdownEngine(): void {
    if (this.disposed || !this.client || this.state.phase === 'error') return;
    try {
      this.client.shutdownEngine?.();
    } catch {
      // Safe swallow
    }
  }

  public setSurface(surfaceId: RoadSurfaceId): void {
    if (this.disposed || !this.client || this.state.phase === 'error') return;
    try {
      this.client.setSurface?.(surfaceId);
    } catch {
      // Safe swallow
    }
  }

  public setAbsEnabled(enabled: boolean): void {
    if (this.disposed || !this.client || this.state.phase === 'error') return;
    try {
      this.client.setAbsEnabled?.(enabled);
    } catch {
      // Safe swallow
    }
  }

  public setDifferentialType(differentialType: DifferentialType): void {
    if (this.disposed || !this.client || this.state.phase === 'error') return;
    try {
      this.client.setDifferentialType?.(differentialType);
    } catch {
      // Safe swallow
    }
  }

  public refuel(liters?: number): void {
    if (this.disposed || !this.client || this.state.phase === 'error') return;
    try {
      this.client.refuel?.(liters);
    } catch {
      // Safe swallow
    }
  }

  public setThrottle(value: number): void {
    if (this.disposed || !this.client || this.state.phase === 'error') return;
    try {
      this.client.setThrottle(value);
    } catch {
      // Safe swallow when worker is torn down mid-frame
    }
  }

  public setBrake(value: number): void {
    if (this.disposed || !this.client || this.state.phase === 'error') return;
    try {
      this.client.setBrake(value);
    } catch {
      // Safe swallow when worker is torn down mid-frame
    }
  }

  public setSteering(value: number): void {
    if (this.disposed || !this.client || this.state.phase === 'error') return;
    try {
      this.client.setSteering(value);
    } catch {
      // Safe swallow when worker is torn down mid-frame
    }
  }

  public setHandbrake(value: number): void {
    if (this.disposed || !this.client || this.state.phase === 'error') return;
    try {
      this.client.setHandbrake(value);
    } catch {
      // Safe swallow when worker is torn down mid-frame
    }
  }

  public setClutch(value: number): void {
    if (this.disposed || !this.client || this.state.phase === 'error') return;
    try {
      this.client.setClutch(value);
    } catch {
      // Safe swallow when worker is torn down mid-frame
    }
  }

  public selectGear(gear: GearIndex): void {
    if (this.disposed || !this.client || this.state.phase === 'error') return;
    const clamped = Math.max(-1, Math.min(this.maxForwardGear, Math.round(gear)));
    try {
      // Do NOT optimistically overwrite currentGear; wait for simulation snapshot validation.
      this.client.selectGear(clamped);
    } catch {
      // Safe swallow when worker is torn down mid-frame
    }
  }

  public startEngine(): void {
    if (this.disposed || !this.client || this.state.phase === 'error') return;
    try {
      if (typeof this.client.startEngine === 'function') {
        this.client.startEngine();
      } else {
        this.client.restartEngine();
      }
    } catch {
      // Safe swallow
    }
  }

  public restartEngine(): void {
    if (this.disposed || !this.client || this.state.phase === 'error') return;
    try {
      this.client.restartEngine();
    } catch {
      // Safe swallow
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.client) {
      try {
        this.client.dispose();
      } catch {
        // Ignore teardown exceptions
      }
      this.client = null;
    }
    this.state = {
      ...this.state,
      phase: 'stopped',
      workerStatus: 'STOPPED',
    };
  }

  private postInitializeIfNeeded(): void {
    if (this.initializePosted || this.disposed || !this.client) return;
    this.initializePosted = true;
    this.updateState({ phase: 'initializing' });
    try {
      this.client.initialize(
        this.options.engineProfile,
        this.options.drivetrainProfile,
        this.options.simulationConfig,
        this.options.vehicleConfig,
      );
    } catch (err) {
      this.handleRuntimeException(err);
    }
  }

  private handleRuntimeException(err: unknown): void {
    const message = err instanceof Error ? err.message : 'Unable to start simulation worker.';
    this.updateState({
      phase: 'error',
      workerStatus: 'ERROR',
      error: {
        code: 'WORKER_INIT_FAILED',
        message,
        recoverable: false,
      },
    });
  }

  private updateState(patch: Partial<DrivingSessionState>): void {
    this.state = { ...this.state, ...patch };
    this.options.onStateChange?.(this.state);
  }
}
