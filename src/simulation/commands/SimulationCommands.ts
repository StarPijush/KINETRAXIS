import type { GearIndex } from '../core/SimulationTypes';

export type SimulationCommandType =
  | 'SET_THROTTLE'
  | 'SET_BRAKE'
  | 'SET_CLUTCH'
  | 'SET_HANDBRAKE'
  | 'SET_STEERING'
  | 'SELECT_GEAR'
  | 'START_ENGINE'
  | 'RESTART_ENGINE'
  | 'SET_SIMULATION_SPEED';

export interface BaseSimulationCommand {
  /** Monotonic command sequence number for duplicate rejection & deterministic ordering. */
  sequence: number;
  /** Optional target simulation tick (if omitted or <= current tick, applies immediately on next step). */
  targetTick?: number;
  /** Optional monotonic caller timestamp (ms) for diagnostics only — never affects deterministic ordering. */
  clientTimestampMs?: number;
}

export interface SetThrottleCommand extends BaseSimulationCommand {
  type: 'SET_THROTTLE';
  value: number; // Normalized [0, 1]
}

export interface SetBrakeCommand extends BaseSimulationCommand {
  type: 'SET_BRAKE';
  value: number; // Normalized [0, 1]
}

export interface SetClutchCommand extends BaseSimulationCommand {
  type: 'SET_CLUTCH';
  value: number; // Normalized [0, 1] (0 = engaged, 1 = disengaged)
}

export interface SetHandbrakeCommand extends BaseSimulationCommand {
  type: 'SET_HANDBRAKE';
  value: number; // Normalized [0, 1]
}

export interface SetSteeringCommand extends BaseSimulationCommand {
  type: 'SET_STEERING';
  value: number; // Normalized [-1 (full right), +1 (full left)]
}

export interface SelectGearCommand extends BaseSimulationCommand {
  type: 'SELECT_GEAR';
  gear: GearIndex; // -1 = R, 0 = N, 1..N = Forward
}

export interface StartEngineCommand extends BaseSimulationCommand {
  type: 'START_ENGINE';
}

export interface RestartEngineCommand extends BaseSimulationCommand {
  type: 'RESTART_ENGINE';
}

export interface SetSimulationSpeedCommand extends BaseSimulationCommand {
  type: 'SET_SIMULATION_SPEED';
  speed: number; // [0, 10]
}

export type SimulationCommand =
  | SetThrottleCommand
  | SetBrakeCommand
  | SetClutchCommand
  | SetHandbrakeCommand
  | SetSteeringCommand
  | SelectGearCommand
  | StartEngineCommand
  | RestartEngineCommand
  | SetSimulationSpeedCommand;

export interface RejectedCommandDiagnostic {
  sequence: number | null;
  type: string;
  reason: string;
  code: 'INVALID_COMMAND' | 'DUPLICATE_SEQUENCE' | 'INVALID_VALUE' | 'INVALID_GEAR';
}
