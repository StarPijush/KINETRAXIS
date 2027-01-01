import type { DrivetrainRuntimeProfile } from '../../engineering/drivetrain/DrivetrainTypes';
import type { EngineRuntimeProfile } from '../../engineering/engine/compiler/EngineRuntimeProfile';
import type { SimulationConfig, TransportMode } from '../core/SimulationConfig';
import type {
  DifferentialType,
  GearIndex,
  SimulationErrorPayload,
  SimulationStatus,
} from '../core/SimulationTypes';
import type { SimulationDiagnosticsReport } from '../diagnostics/SimulationDiagnostics';
import type { SimulationSnapshot } from '../snapshots/SimulationSnapshot';
import type { RoadSurfaceId } from '../surfaces/RoadSurfaceTypes';
import type { VehicleConfig } from '../vehicle/VehicleTypes';
import {
  SharedMemoryTransport,
  isSharedArrayBufferTransportAvailable,
} from '../transport/SharedMemoryTransport';
import type { UnpackedBinarySnapshot } from '../transport/TransportTypes';
import { readSnapshotFromFloat64View } from '../transport/TransportTypes';
import {
  createWorkerHeader,
  type MainToWorkerMessage,
  type WorkerToMainMessage,
} from './SimulationWorkerProtocol';

export interface SimulationWorkerClientListeners {
  onReady?: (info: { crossOriginIsolated: boolean; sharedArrayBufferSupported: boolean }) => void;
  onInitialized?: (info: {
    status: SimulationStatus;
    transportMode: TransportMode;
    fixedHz: number;
  }) => void;
  onStatusChange?: (status: SimulationStatus) => void;
  onSnapshot?: (snapshot: SimulationSnapshot, binary?: UnpackedBinarySnapshot | null) => void;
  onDiagnostics?: (diagnostics: SimulationDiagnosticsReport) => void;
  onError?: (error: SimulationErrorPayload) => void;
}

/**
 * Main-thread bridge owning the Vite module Web Worker lifecycle safely.
 * React never mutates simulation state directly; all interaction flows through
 * sequenced typed messages and immutable snapshots.
 */
export class SimulationWorkerClient {
  private worker: Worker | null = null;
  private listeners: SimulationWorkerClientListeners;
  private nextSequence = 1;
  private disposed = false;
  private activeTransport: TransportMode = 'transferable';
  private sharedReader: SharedMemoryTransport | null = null;
  private latestSnapshot: SimulationSnapshot | null = null;
  private latestDiagnostics: SimulationDiagnosticsReport | null = null;
  private status: SimulationStatus = 'IDLE';

  constructor(listeners: SimulationWorkerClientListeners = {}) {
    this.listeners = listeners;
  }

  public getStatus(): SimulationStatus {
    return this.status;
  }

  public getLatestSnapshot(): SimulationSnapshot | null {
    return this.latestSnapshot;
  }

  public getLatestDiagnostics(): SimulationDiagnosticsReport | null {
    return this.latestDiagnostics;
  }

  public getActiveTransport(): TransportMode {
    return this.activeTransport;
  }

  /** Spawns the Vite-compatible ES module worker. Safe to call once; restarts cleanly if disposed. */
  public connect(): void {
    if (this.worker && !this.disposed) return;
    this.disposed = false;

    const worker = new Worker(
      new URL('./simulation.worker.ts', import.meta.url),
      { type: 'module', name: 'kinetraxis-simulation-worker' },
    );

    worker.onmessage = (event: MessageEvent<WorkerToMainMessage>) => {
      this.handleWorkerMessage(event.data);
    };

    worker.onerror = (event: ErrorEvent) => {
      this.status = 'ERROR';
      this.listeners.onError?.({
        code: 'WORKER_RUNTIME_ERROR',
        message: event.message || 'Unhandled simulation worker error.',
        recoverable: true,
      });
      this.listeners.onStatusChange?.('ERROR');
    };

    this.worker = worker;
  }

  public initialize(
    engineProfile: EngineRuntimeProfile,
    drivetrainProfile: DrivetrainRuntimeProfile,
    config?: Partial<SimulationConfig>,
    vehicleConfig?: VehicleConfig,
    vehicleSpawnHeightOverrideM?: number,
  ): void {
    this.ensureConnected();
    this.nextSequence = 1;
    this.post({
      ...createWorkerHeader(),
      type: 'INITIALIZE',
      engineProfile,
      drivetrainProfile,
      vehicleConfig,
      vehicleSpawnHeightOverrideM,
      config,
    });
  }

  public start(): void {
    this.post({ ...createWorkerHeader(), type: 'START' });
  }

  public pause(): void {
    this.post({ ...createWorkerHeader(), type: 'PAUSE' });
  }

  public resume(): void {
    this.post({ ...createWorkerHeader(), type: 'RESUME' });
  }

  public stop(): void {
    this.post({ ...createWorkerHeader(), type: 'STOP' });
  }

  public reset(): void {
    this.nextSequence = 1;
    this.post({ ...createWorkerHeader(), type: 'RESET' });
  }

  public setThrottle(value: number, targetTick?: number): void {
    this.post({
      ...createWorkerHeader(),
      type: 'SET_THROTTLE',
      sequence: this.nextSequence++,
      value,
      targetTick,
    });
  }

  public setBrake(value: number, targetTick?: number): void {
    this.post({
      ...createWorkerHeader(),
      type: 'SET_BRAKE',
      sequence: this.nextSequence++,
      value,
      targetTick,
    });
  }

  public setClutch(value: number, targetTick?: number): void {
    this.post({
      ...createWorkerHeader(),
      type: 'SET_CLUTCH',
      sequence: this.nextSequence++,
      value,
      targetTick,
    });
  }

  public setHandbrake(value: number, targetTick?: number): void {
    this.post({
      ...createWorkerHeader(),
      type: 'SET_HANDBRAKE',
      sequence: this.nextSequence++,
      value,
      targetTick,
    });
  }

  public setSteering(value: number, targetTick?: number): void {
    this.post({
      ...createWorkerHeader(),
      type: 'SET_STEERING',
      sequence: this.nextSequence++,
      value,
      targetTick,
    });
  }

  public selectGear(gear: GearIndex, targetTick?: number): void {
    this.post({
      ...createWorkerHeader(),
      type: 'SELECT_GEAR',
      sequence: this.nextSequence++,
      gear,
      targetTick,
    });
  }

  public setSimulationSpeed(speed: number, targetTick?: number): void {
    this.post({
      ...createWorkerHeader(),
      type: 'SET_SIMULATION_SPEED',
      sequence: this.nextSequence++,
      speed,
      targetTick,
    });
  }

  public startEngine(targetTick?: number): void {
    this.post({
      ...createWorkerHeader(),
      type: 'START_ENGINE',
      sequence: this.nextSequence++,
      targetTick,
    });
  }

  public restartEngine(targetTick?: number): void {
    this.post({
      ...createWorkerHeader(),
      type: 'RESTART_ENGINE',
      sequence: this.nextSequence++,
      targetTick,
    });
  }

  public gearUp(targetTick?: number): void {
    this.post({
      ...createWorkerHeader(),
      type: 'GEAR_UP',
      sequence: this.nextSequence++,
      targetTick,
    });
  }

  public gearDown(targetTick?: number): void {
    this.post({
      ...createWorkerHeader(),
      type: 'GEAR_DOWN',
      sequence: this.nextSequence++,
      targetTick,
    });
  }

  public setIgnition(on: boolean, targetTick?: number): void {
    this.post({
      ...createWorkerHeader(),
      type: 'SET_IGNITION',
      sequence: this.nextSequence++,
      on,
      targetTick,
    });
  }

  public shutdownEngine(targetTick?: number): void {
    this.post({
      ...createWorkerHeader(),
      type: 'SHUTDOWN_ENGINE',
      sequence: this.nextSequence++,
      targetTick,
    });
  }

  public setSurface(surfaceId: RoadSurfaceId, targetTick?: number): void {
    this.post({
      ...createWorkerHeader(),
      type: 'SET_SURFACE',
      sequence: this.nextSequence++,
      surfaceId,
      targetTick,
    });
  }

  public setAbsEnabled(enabled: boolean, targetTick?: number): void {
    this.post({
      ...createWorkerHeader(),
      type: 'SET_ABS_ENABLED',
      sequence: this.nextSequence++,
      enabled,
      targetTick,
    });
  }

  public setDifferentialType(differentialType: DifferentialType, targetTick?: number): void {
    this.post({
      ...createWorkerHeader(),
      type: 'SET_DIFFERENTIAL_TYPE',
      sequence: this.nextSequence++,
      differentialType,
      targetTick,
    });
  }

  public refuel(liters?: number, targetTick?: number): void {
    this.post({
      ...createWorkerHeader(),
      type: 'REFUEL',
      sequence: this.nextSequence++,
      liters,
      targetTick,
    });
  }

  public requestSnapshot(): void {
    this.post({ ...createWorkerHeader(), type: 'REQUEST_SNAPSHOT' });
  }

  public dispose(): void {
    this.disposed = true;
    this.sharedReader = null;
    if (this.worker) {
      this.worker.onmessage = null;
      this.worker.onerror = null;
      this.worker.terminate();
      this.worker = null;
    }
    this.status = 'STOPPED';
  }

  private ensureConnected(): void {
    if (!this.worker || this.disposed) {
      this.connect();
    }
  }

  private post(message: MainToWorkerMessage, transfer?: Transferable[]): void {
    if (!this.worker || this.disposed) {
      throw new Error('SimulationWorkerClient is not connected.');
    }
    if (transfer && transfer.length > 0) {
      this.worker.postMessage(message, transfer);
    } else {
      this.worker.postMessage(message);
    }
  }

  private handleWorkerMessage(msg: WorkerToMainMessage): void {
    if (!msg || typeof msg !== 'object') return;
    switch (msg.type) {
      case 'READY':
        this.listeners.onReady?.({
          crossOriginIsolated: msg.crossOriginIsolated,
          sharedArrayBufferSupported: msg.sharedArrayBufferSupported,
        });
        break;
      case 'INITIALIZED':
        this.status = msg.status;
        this.activeTransport = msg.transportMode;
        if (
          msg.transportMode === 'shared-array-buffer' &&
          msg.sharedBuffer &&
          isSharedArrayBufferTransportAvailable()
        ) {
          this.sharedReader = new SharedMemoryTransport(msg.sharedBuffer);
        } else {
          this.sharedReader = null;
        }
        this.listeners.onInitialized?.({
          status: msg.status,
          transportMode: msg.transportMode,
          fixedHz: msg.fixedHz,
        });
        this.listeners.onStatusChange?.(msg.status);
        break;
      case 'STARTED':
      case 'PAUSED':
      case 'STOPPED':
        this.status = msg.status;
        this.listeners.onStatusChange?.(msg.status);
        break;
      case 'SNAPSHOT': {
        this.latestSnapshot = msg.snapshot;
        let unpacked: UnpackedBinarySnapshot | null = null;
        if (msg.transportMode === 'shared-array-buffer' && this.sharedReader) {
          unpacked = this.sharedReader.readLatest();
        } else if (msg.binaryFrame instanceof ArrayBuffer) {
          unpacked = readSnapshotFromFloat64View(new Float64Array(msg.binaryFrame));
          // Return buffer ownership immediately to the worker recycling pool
          this.post(
            { ...createWorkerHeader(), type: 'RECYCLE_BUFFER', buffer: msg.binaryFrame },
            [msg.binaryFrame],
          );
        }
        this.listeners.onSnapshot?.(msg.snapshot, unpacked);
        break;
      }
      case 'DIAGNOSTICS':
        this.latestDiagnostics = msg.diagnostics;
        this.listeners.onDiagnostics?.(msg.diagnostics);
        break;
      case 'ERROR':
        this.listeners.onError?.(msg.error);
        break;
    }
  }
}
