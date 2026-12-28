import type { Vector3SI } from '../../engineering/core/units';
import type { AnimationRole } from '../../engineering/vehicle/components/types';
import type { EngineSimulationState, EngineSubsystemId } from '../../engineering/engine/core/types';

export type EngineVisualizationMode =
  | 'complete'
  | 'transparent'
  | 'cutaway'
  | 'exploded'
  | 'animated'
  | 'inspection';

export interface EngineComponentVisualNode {
  subsystem: EngineSubsystemId;
  componentId: string;
  mountNodeKey: string;
  localPosition: Vector3SI;
  rotationAxis?: Vector3SI;
  animationRole: AnimationRole;
  connectedSubsystems: EngineSubsystemId[];
  explodedOffset: Vector3SI;
  visible: boolean;
  opacity: number;
  inspectionSummary: string;
}

/**
 * Contract for synchronizing future 3D engine visuals strictly from mechanical simulation state.
 * Implementations must NOT run independent fake animation timers unconnected to crankAngleRad.
 */
export interface EngineVisualizationDriver {
  setMode(mode: EngineVisualizationMode): void;
  setExplodedFactor(factor: number): void;
  focusSubsystem(subsystem: EngineSubsystemId | null): void;
  syncFromSimulationState(state: EngineSimulationState): void;
  getNodes(): readonly EngineComponentVisualNode[];
}
