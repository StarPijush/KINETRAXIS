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
import { isValidRoadSurfaceId, type RoadSurfaceId } from '../surfaces/RoadSurfaceTypes';
import type { VehicleConfig } from '../vehicle/VehicleTypes';

export const WORKER_PROTOCOL_ID = 'KINETRAXIS_SIM_WORKER' as const;
export const WORKER_PROTOCOL_VERSION = 2 as const;

interface ProtocolHeader {
  protocol: typeof WORKER_PROTOCOL_ID;
  protocolVersion: typeof WORKER_PROTOCOL_VERSION;
}

export type MainToWorkerMessage = ProtocolHeader &
  (
    | {
        type: 'INITIALIZE';
        engineProfile: EngineRuntimeProfile;
        drivetrainProfile: DrivetrainRuntimeProfile;
        vehicleConfig?: VehicleConfig;
        vehicleSpawnHeightOverrideM?: number;
        config?: Partial<SimulationConfig>;
      }
    | { type: 'START' }
    | { type: 'PAUSE' }
    | { type: 'RESUME' }
    | { type: 'STOP' }
    | { type: 'RESET' }
    | { type: 'SET_THROTTLE'; sequence: number; value: number; targetTick?: number }
    | { type: 'SET_BRAKE'; sequence: number; value: number; targetTick?: number }
    | { type: 'SET_CLUTCH'; sequence: number; value: number; targetTick?: number }
    | { type: 'SET_HANDBRAKE'; sequence: number; value: number; targetTick?: number }
    | { type: 'SET_STEERING'; sequence: number; value: number; targetTick?: number }
    | { type: 'SELECT_GEAR'; sequence: number; gear: GearIndex; targetTick?: number }
    | { type: 'GEAR_UP'; sequence: number; targetTick?: number }
    | { type: 'GEAR_DOWN'; sequence: number; targetTick?: number }
    | { type: 'SET_IGNITION'; sequence: number; on: boolean; targetTick?: number }
    | { type: 'SHUTDOWN_ENGINE'; sequence: number; targetTick?: number }
    | { type: 'SET_SURFACE'; sequence: number; surfaceId: RoadSurfaceId; targetTick?: number }
    | { type: 'SET_ABS_ENABLED'; sequence: number; enabled: boolean; targetTick?: number }
    | {
        type: 'SET_DIFFERENTIAL_TYPE';
        sequence: number;
        differentialType: DifferentialType;
        targetTick?: number;
      }
    | { type: 'REFUEL'; sequence: number; liters?: number; targetTick?: number }
    | { type: 'SET_SIMULATION_SPEED'; sequence: number; speed: number; targetTick?: number }
    | { type: 'START_ENGINE'; sequence: number; targetTick?: number }
    | { type: 'RESTART_ENGINE'; sequence: number; targetTick?: number }
    | { type: 'REQUEST_SNAPSHOT' }
    | { type: 'RECYCLE_BUFFER'; buffer: ArrayBuffer }
  );

export type WorkerToMainMessage = ProtocolHeader &
  (
    | { type: 'READY'; crossOriginIsolated: boolean; sharedArrayBufferSupported: boolean }
    | {
        type: 'INITIALIZED';
        status: SimulationStatus;
        transportMode: TransportMode;
        sharedBuffer?: SharedArrayBuffer;
        fixedHz: number;
      }
    | { type: 'STARTED'; status: SimulationStatus }
    | { type: 'PAUSED'; status: SimulationStatus }
    | { type: 'STOPPED'; status: SimulationStatus }
    | {
        type: 'SNAPSHOT';
        snapshot: SimulationSnapshot;
        binaryFrame?: ArrayBuffer;
        transportMode: TransportMode;
      }
    | { type: 'DIAGNOSTICS'; diagnostics: SimulationDiagnosticsReport }
    | { type: 'ERROR'; error: SimulationErrorPayload }
  );

export function createWorkerHeader(): ProtocolHeader {
  return {
    protocol: WORKER_PROTOCOL_ID,
    protocolVersion: WORKER_PROTOCOL_VERSION,
  };
}

export type ProtocolValidationResult =
  | { valid: true; message: MainToWorkerMessage }
  | { valid: false; error: SimulationErrorPayload };

/**
 * Validates every incoming main-to-worker message for protocol tag, version,
 * message type, and required numeric/object fields before mutating runtime state.
 */
export function validateMainToWorkerMessage(raw: unknown): ProtocolValidationResult {
  if (!raw || typeof raw !== 'object') {
    return {
      valid: false,
      error: {
        code: 'INVALID_MESSAGE',
        message: 'Worker message must be a non-null object.',
        recoverable: true,
      },
    };
  }
  const msg = raw as Record<string, unknown>;
  if (msg.protocol !== WORKER_PROTOCOL_ID || msg.protocolVersion !== WORKER_PROTOCOL_VERSION) {
    return {
      valid: false,
      error: {
        code: 'PROTOCOL_VERSION_MISMATCH',
        message: `Expected ${WORKER_PROTOCOL_ID} v${WORKER_PROTOCOL_VERSION}, received ${String(msg.protocol)} v${String(msg.protocolVersion)}.`,
        recoverable: true,
      },
    };
  }

  const type = msg.type;
  if (typeof type !== 'string') {
    return {
      valid: false,
      error: {
        code: 'MISSING_MESSAGE_TYPE',
        message: 'Worker message is missing a string type field.',
        recoverable: true,
      },
    };
  }

  switch (type) {
    case 'INITIALIZE': {
      if (!msg.engineProfile || typeof msg.engineProfile !== 'object') {
        return {
          valid: false,
          error: {
            code: 'INVALID_INITIALIZE',
            message: 'INITIALIZE requires a valid engineProfile object.',
            recoverable: true,
          },
        };
      }
      if (!msg.drivetrainProfile || typeof msg.drivetrainProfile !== 'object') {
        return {
          valid: false,
          error: {
            code: 'INVALID_INITIALIZE',
            message: 'INITIALIZE requires a valid drivetrainProfile object.',
            recoverable: true,
          },
        };
      }
      return { valid: true, message: msg as unknown as MainToWorkerMessage };
    }

    case 'START':
    case 'PAUSE':
    case 'RESUME':
    case 'STOP':
    case 'RESET':
    case 'REQUEST_SNAPSHOT':
      return { valid: true, message: msg as unknown as MainToWorkerMessage };

    case 'SET_THROTTLE':
    case 'SET_BRAKE':
    case 'SET_CLUTCH':
    case 'SET_HANDBRAKE':
    case 'SET_STEERING': {
      if (typeof msg.sequence !== 'number' || !Number.isInteger(msg.sequence) || msg.sequence < 0) {
        return {
          valid: false,
          error: {
            code: 'INVALID_SEQUENCE',
            message: `${type} requires a non-negative integer sequence.`,
            recoverable: true,
          },
        };
      }
      if (typeof msg.value !== 'number' || !Number.isFinite(msg.value)) {
        return {
          valid: false,
          error: {
            code: 'INVALID_VALUE',
            message: `${type} requires a finite numeric value.`,
            recoverable: true,
          },
        };
      }
      return { valid: true, message: msg as unknown as MainToWorkerMessage };
    }

    case 'SELECT_GEAR': {
      if (typeof msg.sequence !== 'number' || !Number.isInteger(msg.sequence) || msg.sequence < 0) {
        return {
          valid: false,
          error: {
            code: 'INVALID_SEQUENCE',
            message: 'SELECT_GEAR requires a non-negative integer sequence.',
            recoverable: true,
          },
        };
      }
      if (typeof msg.gear !== 'number' || !Number.isInteger(msg.gear)) {
        return {
          valid: false,
          error: {
            code: 'INVALID_GEAR',
            message: 'SELECT_GEAR requires an integer gear.',
            recoverable: true,
          },
        };
      }
      return { valid: true, message: msg as unknown as MainToWorkerMessage };
    }

    case 'SET_SIMULATION_SPEED': {
      if (typeof msg.sequence !== 'number' || !Number.isInteger(msg.sequence) || msg.sequence < 0) {
        return {
          valid: false,
          error: {
            code: 'INVALID_SEQUENCE',
            message: 'SET_SIMULATION_SPEED requires a non-negative integer sequence.',
            recoverable: true,
          },
        };
      }
      if (typeof msg.speed !== 'number' || !Number.isFinite(msg.speed) || msg.speed < 0 || msg.speed > 10) {
        return {
          valid: false,
          error: {
            code: 'INVALID_SPEED',
            message: 'SET_SIMULATION_SPEED speed must be finite within [0, 10].',
            recoverable: true,
          },
        };
      }
      return { valid: true, message: msg as unknown as MainToWorkerMessage };
    }

    case 'GEAR_UP':
    case 'GEAR_DOWN':
    case 'SHUTDOWN_ENGINE':
    case 'START_ENGINE':
    case 'RESTART_ENGINE': {
      if (typeof msg.sequence !== 'number' || !Number.isInteger(msg.sequence) || msg.sequence < 0) {
        return {
          valid: false,
          error: {
            code: 'INVALID_SEQUENCE',
            message: `${type} requires a non-negative integer sequence.`,
            recoverable: true,
          },
        };
      }
      return { valid: true, message: msg as unknown as MainToWorkerMessage };
    }

    case 'SET_IGNITION': {
      if (typeof msg.sequence !== 'number' || !Number.isInteger(msg.sequence) || msg.sequence < 0) {
        return {
          valid: false,
          error: {
            code: 'INVALID_SEQUENCE',
            message: 'SET_IGNITION requires a non-negative integer sequence.',
            recoverable: true,
          },
        };
      }
      if (typeof msg.on !== 'boolean') {
        return {
          valid: false,
          error: {
            code: 'INVALID_VALUE',
            message: 'SET_IGNITION requires a boolean "on" field.',
            recoverable: true,
          },
        };
      }
      return { valid: true, message: msg as unknown as MainToWorkerMessage };
    }

    case 'SET_SURFACE': {
      if (typeof msg.sequence !== 'number' || !Number.isInteger(msg.sequence) || msg.sequence < 0) {
        return {
          valid: false,
          error: {
            code: 'INVALID_SEQUENCE',
            message: 'SET_SURFACE requires a non-negative integer sequence.',
            recoverable: true,
          },
        };
      }
      if (!isValidRoadSurfaceId(msg.surfaceId)) {
        return {
          valid: false,
          error: {
            code: 'INVALID_VALUE',
            message: `SET_SURFACE surfaceId "${String(msg.surfaceId)}" is invalid.`,
            recoverable: true,
          },
        };
      }
      return { valid: true, message: msg as unknown as MainToWorkerMessage };
    }

    case 'SET_ABS_ENABLED': {
      if (typeof msg.sequence !== 'number' || !Number.isInteger(msg.sequence) || msg.sequence < 0) {
        return {
          valid: false,
          error: {
            code: 'INVALID_SEQUENCE',
            message: 'SET_ABS_ENABLED requires a non-negative integer sequence.',
            recoverable: true,
          },
        };
      }
      if (typeof msg.enabled !== 'boolean') {
        return {
          valid: false,
          error: {
            code: 'INVALID_VALUE',
            message: 'SET_ABS_ENABLED requires a boolean "enabled" field.',
            recoverable: true,
          },
        };
      }
      return { valid: true, message: msg as unknown as MainToWorkerMessage };
    }

    case 'SET_DIFFERENTIAL_TYPE': {
      if (typeof msg.sequence !== 'number' || !Number.isInteger(msg.sequence) || msg.sequence < 0) {
        return {
          valid: false,
          error: {
            code: 'INVALID_SEQUENCE',
            message: 'SET_DIFFERENTIAL_TYPE requires a non-negative integer sequence.',
            recoverable: true,
          },
        };
      }
      if (
        msg.differentialType !== 'open' &&
        msg.differentialType !== 'lsd' &&
        msg.differentialType !== 'locked'
      ) {
        return {
          valid: false,
          error: {
            code: 'INVALID_VALUE',
            message: `SET_DIFFERENTIAL_TYPE must be 'open', 'lsd', or 'locked'.`,
            recoverable: true,
          },
        };
      }
      return { valid: true, message: msg as unknown as MainToWorkerMessage };
    }

    case 'REFUEL': {
      if (typeof msg.sequence !== 'number' || !Number.isInteger(msg.sequence) || msg.sequence < 0) {
        return {
          valid: false,
          error: {
            code: 'INVALID_SEQUENCE',
            message: 'REFUEL requires a non-negative integer sequence.',
            recoverable: true,
          },
        };
      }
      if (msg.liters !== undefined && (typeof msg.liters !== 'number' || !Number.isFinite(msg.liters) || msg.liters < 0)) {
        return {
          valid: false,
          error: {
            code: 'INVALID_VALUE',
            message: 'REFUEL liters must be a non-negative finite number when provided.',
            recoverable: true,
          },
        };
      }
      return { valid: true, message: msg as unknown as MainToWorkerMessage };
    }

    case 'RECYCLE_BUFFER': {
      if (!(msg.buffer instanceof ArrayBuffer)) {
        return {
          valid: false,
          error: {
            code: 'INVALID_BUFFER',
            message: 'RECYCLE_BUFFER requires an ArrayBuffer instance.',
            recoverable: true,
          },
        };
      }
      return { valid: true, message: msg as unknown as MainToWorkerMessage };
    }

    default:
      return {
        valid: false,
        error: {
          code: 'UNKNOWN_MESSAGE_TYPE',
          message: `Unknown worker message type "${type}".`,
          recoverable: true,
        },
      };
  }
}
