import { clampFinite } from '../core/SimulationTypes';
import { isValidRoadSurfaceId } from '../surfaces/RoadSurfaceTypes';
import type { RejectedCommandDiagnostic, SimulationCommand } from './SimulationCommands';

export interface CommandValidationContext {
  forwardGearCount: number;
}

export type CommandValidationResult =
  | { valid: true; command: SimulationCommand; clamped: boolean }
  | { valid: false; diagnostic: RejectedCommandDiagnostic };

export function validateAndNormalizeCommand(
  raw: unknown,
  ctx: CommandValidationContext,
): CommandValidationResult {
  if (!raw || typeof raw !== 'object') {
    return {
      valid: false,
      diagnostic: {
        sequence: null,
        type: 'UNKNOWN',
        code: 'INVALID_COMMAND',
        reason: 'Command must be a non-null object.',
      },
    };
  }

  const candidate = raw as Record<string, unknown>;
  const seq = candidate.sequence;
  const type = candidate.type;

  if (typeof seq !== 'number' || !Number.isInteger(seq) || seq < 0) {
    return {
      valid: false,
      diagnostic: {
        sequence: typeof seq === 'number' ? seq : null,
        type: typeof type === 'string' ? type : 'UNKNOWN',
        code: 'INVALID_COMMAND',
        reason: 'Command sequence must be a non-negative integer.',
      },
    };
  }

  const targetTick = candidate.targetTick;
  if (
    targetTick !== undefined &&
    (typeof targetTick !== 'number' || !Number.isInteger(targetTick) || targetTick < 0)
  ) {
    return {
      valid: false,
      diagnostic: {
        sequence: seq,
        type: typeof type === 'string' ? type : 'UNKNOWN',
        code: 'INVALID_VALUE',
        reason: 'targetTick must be a non-negative integer when provided.',
      },
    };
  }

  const base = {
    sequence: seq,
    ...(targetTick !== undefined ? { targetTick } : {}),
    ...(typeof candidate.clientTimestampMs === 'number' && Number.isFinite(candidate.clientTimestampMs)
      ? { clientTimestampMs: candidate.clientTimestampMs }
      : {}),
  };

  switch (type) {
    case 'SET_THROTTLE':
    case 'SET_BRAKE':
    case 'SET_CLUTCH':
    case 'SET_HANDBRAKE': {
      const value = candidate.value;
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return {
          valid: false,
          diagnostic: {
            sequence: seq,
            type,
            code: 'INVALID_VALUE',
            reason: `${type} value must be a finite number.`,
          },
        };
      }
      const clampedValue = clampFinite(value, 0, 1, 0);
      return {
        valid: true,
        clamped: clampedValue !== value,
        command: { ...base, type, value: clampedValue },
      };
    }

    case 'SET_STEERING': {
      const value = candidate.value;
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return {
          valid: false,
          diagnostic: {
            sequence: seq,
            type,
            code: 'INVALID_VALUE',
            reason: 'SET_STEERING value must be a finite number.',
          },
        };
      }
      const clampedValue = clampFinite(value, -1, 1, 0);
      return {
        valid: true,
        clamped: clampedValue !== value,
        command: { ...base, type, value: clampedValue },
      };
    }

    case 'SELECT_GEAR': {
      const gear = candidate.gear;
      if (typeof gear !== 'number' || !Number.isInteger(gear)) {
        return {
          valid: false,
          diagnostic: {
            sequence: seq,
            type,
            code: 'INVALID_GEAR',
            reason: 'SELECT_GEAR gear must be an integer.',
          },
        };
      }
      if (gear < -1 || gear > ctx.forwardGearCount) {
        return {
          valid: false,
          diagnostic: {
            sequence: seq,
            type,
            code: 'INVALID_GEAR',
            reason: `Gear ${gear} outside valid range [-1, ${ctx.forwardGearCount}].`,
          },
        };
      }
      return {
        valid: true,
        clamped: false,
        command: { ...base, type, gear },
      };
    }

    case 'SET_SIMULATION_SPEED': {
      const speed = candidate.speed;
      if (typeof speed !== 'number' || !Number.isFinite(speed) || speed < 0) {
        return {
          valid: false,
          diagnostic: {
            sequence: seq,
            type,
            code: 'INVALID_VALUE',
            reason: 'SET_SIMULATION_SPEED speed must be a finite non-negative number.',
          },
        };
      }
      const clampedSpeed = clampFinite(speed, 0, 10, 1);
      return {
        valid: true,
        clamped: clampedSpeed !== speed,
        command: { ...base, type, speed: clampedSpeed },
      };
    }

    case 'GEAR_UP':
    case 'GEAR_DOWN':
    case 'SHUTDOWN_ENGINE':
    case 'START_ENGINE':
    case 'RESTART_ENGINE': {
      return {
        valid: true,
        clamped: false,
        command: { ...base, type },
      };
    }

    case 'SET_IGNITION': {
      if (typeof candidate.on !== 'boolean') {
        return {
          valid: false,
          diagnostic: {
            sequence: seq,
            type,
            code: 'INVALID_VALUE',
            reason: 'SET_IGNITION "on" must be a boolean.',
          },
        };
      }
      return {
        valid: true,
        clamped: false,
        command: { ...base, type, on: candidate.on },
      };
    }

    case 'SET_SURFACE': {
      if (!isValidRoadSurfaceId(candidate.surfaceId)) {
        return {
          valid: false,
          diagnostic: {
            sequence: seq,
            type,
            code: 'INVALID_VALUE',
            reason: `SET_SURFACE surfaceId "${String(candidate.surfaceId)}" is not a supported road surface.`,
          },
        };
      }
      return {
        valid: true,
        clamped: false,
        command: { ...base, type, surfaceId: candidate.surfaceId },
      };
    }

    case 'SET_ABS_ENABLED': {
      if (typeof candidate.enabled !== 'boolean') {
        return {
          valid: false,
          diagnostic: {
            sequence: seq,
            type,
            code: 'INVALID_VALUE',
            reason: 'SET_ABS_ENABLED "enabled" must be a boolean.',
          },
        };
      }
      return {
        valid: true,
        clamped: false,
        command: { ...base, type, enabled: candidate.enabled },
      };
    }

    case 'SET_DIFFERENTIAL_TYPE': {
      const dt = candidate.differentialType;
      if (dt !== 'open' && dt !== 'lsd' && dt !== 'locked') {
        return {
          valid: false,
          diagnostic: {
            sequence: seq,
            type,
            code: 'INVALID_VALUE',
            reason: `SET_DIFFERENTIAL_TYPE must be 'open', 'lsd', or 'locked' (got "${String(dt)}").`,
          },
        };
      }
      return {
        valid: true,
        clamped: false,
        command: { ...base, type, differentialType: dt },
      };
    }

    case 'REFUEL': {
      const liters = candidate.liters;
      if (liters !== undefined && (typeof liters !== 'number' || !Number.isFinite(liters) || liters < 0)) {
        return {
          valid: false,
          diagnostic: {
            sequence: seq,
            type,
            code: 'INVALID_VALUE',
            reason: 'REFUEL liters must be a finite non-negative number when provided.',
          },
        };
      }
      return {
        valid: true,
        clamped: false,
        command: liters === undefined ? { ...base, type } : { ...base, type, liters },
      };
    }

    default:
      return {
        valid: false,
        diagnostic: {
          sequence: seq,
          type: typeof type === 'string' ? type : 'UNKNOWN',
          code: 'INVALID_COMMAND',
          reason: `Unsupported simulation command type "${String(type)}".`,
        },
      };
  }
}
