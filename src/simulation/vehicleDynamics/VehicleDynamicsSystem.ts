import { validateVehicleConfig } from '../vehicle/VehicleConfig';
import { createInitialVehicleState, resetVehicleState, type VehicleSimulationState } from '../vehicle/VehicleState';
import type { VehicleConfig } from '../vehicle/VehicleTypes';
import { VehicleForcePipeline, type VehicleStepInputs } from './VehicleForcePipeline';

/**
 * Owns a validated vehicle configuration, runtime state, and deterministic force pipeline.
 * Pure TypeScript simulation module — zero React or Babylon.js dependencies.
 */
export class VehicleDynamicsSystem {
  public readonly config: VehicleConfig;
  public readonly pipeline: VehicleForcePipeline;
  public readonly state: VehicleSimulationState;

  constructor(config: VehicleConfig, spawnHeightOverrideM?: number) {
    validateVehicleConfig(config);
    this.config = config;
    this.pipeline = new VehicleForcePipeline(config);
    this.state = createInitialVehicleState(config, spawnHeightOverrideM);
  }

  public step(inputs: VehicleStepInputs): void {
    this.pipeline.execute(this.state, inputs);
  }

  public reset(spawnHeightOverrideM?: number): void {
    resetVehicleState(this.state, this.config, spawnHeightOverrideM);
    this.pipeline.diagnosticsUpdater.resetHistory();
  }

  public getAverageDrivenWheelOmega(): number {
    return this.pipeline.wheelSystem.getAverageDrivenWheelOmega(this.state.wheels);
  }

  public getDrivenWheelCount(): 2 | 4 {
    return this.pipeline.wheelSystem.getDrivenWheelCount();
  }
}
