import { SimulationRuntime } from '../runtime/SimulationRuntime';
import {
  SharedMemoryTransport,
  isSharedArrayBufferTransportAvailable,
} from '../transport/SharedMemoryTransport';
import { TransferableTransport } from '../transport/TransferableTransport';
import {
  createWorkerHeader,
  validateMainToWorkerMessage,
  type WorkerToMainMessage,
} from './SimulationWorkerProtocol';

/**
 * Structural subset of DedicatedWorkerGlobalScope so this file type-checks cleanly
 * under TypeScript's DOM lib without colliding with DOM Window declarations.
 */
interface WorkerGlobalScopeLike {
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
}

const workerScope = self as unknown as WorkerGlobalScopeLike;

const runtime = new SimulationRuntime();
const transferableTransport = new TransferableTransport(6);
let sharedTransport: SharedMemoryTransport | null = null;
let pumpTimerId: ReturnType<typeof setInterval> | null = null;
let lastSnapshotTick = -1;

function post(message: WorkerToMainMessage, transfer?: Transferable[]): void {
  if (transfer && transfer.length > 0) {
    workerScope.postMessage(message, transfer);
  } else {
    workerScope.postMessage(message);
  }
}

function postError(code: string, err: unknown, recoverable = true): void {
  post({
    ...createWorkerHeader(),
    type: 'ERROR',
    error: {
      code,
      message: err instanceof Error ? err.message : String(err),
      recoverable,
      tick: runtime.status === 'IDLE' ? undefined : runtime.getCurrentTick(),
    },
  });
}

function emitSnapshot(force = false): void {
  if (runtime.status === 'IDLE' || runtime.status === 'ERROR') return;
  const tick = runtime.getCurrentTick();
  if (!force && tick === lastSnapshotTick) return;
  lastSnapshotTick = tick;

  const snapshot = runtime.createSnapshot();
  const mode = runtime.getActiveTransport();

  if (mode === 'shared-array-buffer' && sharedTransport) {
    sharedTransport.publish(snapshot);
    runtime.diagnostics.recordSnapshot(snapshot.simTimeS, false);
    post({
      ...createWorkerHeader(),
      type: 'SNAPSHOT',
      snapshot,
      transportMode: 'shared-array-buffer',
    });
    return;
  }

  const { frame, allocatedNew } = transferableTransport.pack(snapshot);
  runtime.diagnostics.recordSnapshot(snapshot.simTimeS, allocatedNew);
  post(
    {
      ...createWorkerHeader(),
      type: 'SNAPSHOT',
      snapshot,
      binaryFrame: frame.buffer,
      transportMode: 'transferable',
    },
    [frame.buffer],
  );
}

function startPumpLoop(): void {
  if (pumpTimerId !== null) return;
  const tickIntervalMs = 1000 / 120;
  pumpTimerId = setInterval(() => {
    if (runtime.status !== 'RUNNING') return;
    try {
      const report = runtime.pumpMonotonic();
      const currentTick = runtime.getCurrentTick();
      const snapEvery = runtime.getSnapshotIntervalTicks();
      if (
        report.stepsExecuted > 0 &&
        (currentTick - lastSnapshotTick >= snapEvery || lastSnapshotTick < 0)
      ) {
        emitSnapshot(true);
      }
      if (report.overloaded) {
        post({
          ...createWorkerHeader(),
          type: 'DIAGNOSTICS',
          diagnostics: runtime.getDiagnosticsReport(),
        });
      }
    } catch (err) {
      postError('SIMULATION_STEP_ERROR', err, true);
    }
  }, Math.max(4, Math.floor(tickIntervalMs)));
}

function stopPumpLoop(): void {
  if (pumpTimerId !== null) {
    clearInterval(pumpTimerId);
    pumpTimerId = null;
  }
}

workerScope.onmessage = (event: MessageEvent<unknown>) => {
  const parsed = validateMainToWorkerMessage(event.data);
  if (!parsed.valid) {
    post({ ...createWorkerHeader(), type: 'ERROR', error: parsed.error });
    return;
  }

  const msg = parsed.message;
  try {
    switch (msg.type) {
      case 'INITIALIZE': {
        stopPumpLoop();
        transferableTransport.reset();
        sharedTransport = null;
        lastSnapshotTick = -1;
        runtime.initialize({
          engineProfile: msg.engineProfile,
          drivetrainProfile: msg.drivetrainProfile,
          vehicleConfig: msg.vehicleConfig,
          vehicleSpawnHeightOverrideM: msg.vehicleSpawnHeightOverrideM,
          config: msg.config,
        });
        const mode = runtime.getActiveTransport();
        if (mode === 'shared-array-buffer' && isSharedArrayBufferTransportAvailable()) {
          sharedTransport = new SharedMemoryTransport();
        }
        const cfg = runtime.getConfig();
        post({
          ...createWorkerHeader(),
          type: 'INITIALIZED',
          status: runtime.status,
          transportMode: mode,
          sharedBuffer: sharedTransport?.buffer,
          fixedHz: cfg.fixedHz,
        });
        emitSnapshot(true);
        break;
      }

      case 'START': {
        runtime.start();
        startPumpLoop();
        post({ ...createWorkerHeader(), type: 'STARTED', status: runtime.status });
        break;
      }

      case 'PAUSE': {
        runtime.pause();
        post({ ...createWorkerHeader(), type: 'PAUSED', status: runtime.status });
        emitSnapshot(true);
        break;
      }

      case 'RESUME': {
        runtime.resume();
        startPumpLoop();
        post({ ...createWorkerHeader(), type: 'STARTED', status: runtime.status });
        break;
      }

      case 'STOP': {
        stopPumpLoop();
        runtime.stop();
        post({ ...createWorkerHeader(), type: 'STOPPED', status: runtime.status });
        emitSnapshot(true);
        break;
      }

      case 'RESET': {
        stopPumpLoop();
        runtime.reset();
        transferableTransport.reset();
        lastSnapshotTick = -1;
        post({
          ...createWorkerHeader(),
          type: 'INITIALIZED',
          status: runtime.status,
          transportMode: runtime.getActiveTransport(),
          sharedBuffer: sharedTransport?.buffer,
          fixedHz: runtime.getConfig().fixedHz,
        });
        emitSnapshot(true);
        break;
      }

      case 'SET_THROTTLE':
      case 'SET_BRAKE':
      case 'SET_CLUTCH':
      case 'SET_HANDBRAKE':
      case 'SET_STEERING':
      case 'SELECT_GEAR':
      case 'GEAR_UP':
      case 'GEAR_DOWN':
      case 'SET_IGNITION':
      case 'SHUTDOWN_ENGINE':
      case 'SET_SURFACE':
      case 'SET_ABS_ENABLED':
      case 'SET_DIFFERENTIAL_TYPE':
      case 'REFUEL':
      case 'SET_SIMULATION_SPEED':
      case 'START_ENGINE':
      case 'RESTART_ENGINE': {
        const res = runtime.enqueueCommand(msg);
        if (!res.accepted && res.diagnostic) {
          post({
            ...createWorkerHeader(),
            type: 'ERROR',
            error: {
              code: res.diagnostic.code,
              message: res.diagnostic.reason,
              recoverable: true,
              tick: runtime.getCurrentTick(),
            },
          });
        }
        break;
      }

      case 'REQUEST_SNAPSHOT': {
        emitSnapshot(true);
        post({
          ...createWorkerHeader(),
          type: 'DIAGNOSTICS',
          diagnostics: runtime.getDiagnosticsReport(),
        });
        break;
      }

      case 'RECYCLE_BUFFER': {
        transferableTransport.recycle(msg.buffer);
        break;
      }
    }
  } catch (err) {
    postError('WORKER_HANDLER_ERROR', err, true);
  }
};

// Signal worker readiness on load
post({
  ...createWorkerHeader(),
  type: 'READY',
  crossOriginIsolated: isSharedArrayBufferTransportAvailable(),
  sharedArrayBufferSupported: typeof SharedArrayBuffer !== 'undefined',
});
