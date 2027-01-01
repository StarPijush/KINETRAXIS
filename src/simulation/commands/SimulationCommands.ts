import type { DifferentialType, GearIndex } from '../core/SimulationTypes';
import type { RoadSurfaceId } from '../surfaces/RoadSurfaceTypes';

export type SimulationCommandType =
  | 'SET_THROTTLE'
  | 'SET_BRAKE'
  | 'SET_CLUTCH'
  | 'SET_HANDBRAKE'
  | 'SET_STEERING'
  | 'SELECT_GEAR'
  | 'GEAR_UP'
  | 'GEAR_DOWN'
  | 'SET_IGNITION'
  | 'SHUTDOWN_ENGINE'
  | 'START_ENGINE'
  | 'RESTART_ENGINE'
  | 'SET_SURFACE'
  | 'SET_ABS_ENABLED'
  | 'SET_DIFFERENTIAL_TYPE'
  | 'REFUEL'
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

export interface GearUpCommand extends BaseSimulationCommand {
  type: 'GEAR_UP';
}

export interface GearDownCommand extends BaseSimulationCommand {
  type: 'GEAR_DOWN';
}

export interface SetIgnitionCommand extends BaseSimulationCommand {
  type: 'SET_IGNITION';
  on: boolean;
}

export interface ShutdownEngineCommand extends BaseSimulationCommand {
  type: 'SHUTDOWN_ENGINE';
}

export interface StartEngineCommand extends BaseSimulationCommand {
  type: 'START_ENGINE';
}

export interface RestartEngineCommand extends BaseSimulationCommand {
  type: 'RESTART_ENGINE';
}

export interface SetSurfaceCommand extends BaseSimulationCommand {
  type: 'SET_SURFACE';
  surfaceId: RoadSurfaceId;
}

export interface SetAbsEnabledCommand extends BaseSimulationCommand {
  type: 'SET_ABS_ENABLED';
  enabled: boolean;
}

export interface SetDifferentialTypeCommand extends BaseSimulationCommand {
  type: 'SET_DIFFERENTIAL_TYPE';
  differentialType: DifferentialType;
}

export interface RefuelCommand extends BaseSimulationCommand {
  type: 'REFUEL';
  /** Optional liters to add; when omitted, fills tank to capacity. */
  liters?: number;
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
  | GearUpCommand
  | GearDownCommand
  | SetIgnitionCommand
  | ShutdownEngineCommand
  | StartEngineCommand
  | RestartEngineCommand
  | SetSurfaceCommand
  | SetAbsEnabledCommand
  | SetDifferentialTypeCommand
  | RefuelCommand
  | SetSimulationSpeedCommand;

export interface RejectedCommandDiagnostic {
  sequence: number | null;
  type: string;
  reason: string;
  code: 'INVALID_COMMAND' | 'DUPLICATE_SEQUENCE' | 'INVALID_VALUE' | 'INVALID_GEAR';
}
