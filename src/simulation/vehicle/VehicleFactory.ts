import {
  createKx01VehicleConfig,
  validateVehicleConfig,
  type CreateKx01VehicleOptions,
} from './VehicleConfig';
import { createInitialVehicleState, type VehicleSimulationState } from './VehicleState';
import type { VehicleConfig } from './VehicleTypes';

export interface CreatedVehicleBundle {
  readonly config: VehicleConfig;
  readonly state: VehicleSimulationState;
}

export function createVehicleFromConfig(
  config: VehicleConfig,
  spawnHeightOverrideM?: number,
): CreatedVehicleBundle {
  validateVehicleConfig(config);
  return {
    config,
    state: createInitialVehicleState(config, spawnHeightOverrideM),
  };
}

export function createKx01Vehicle(
  options?: CreateKx01VehicleOptions,
  spawnHeightOverrideM?: number,
): CreatedVehicleBundle {
  const config = createKx01VehicleConfig(options);
  return {
    config,
    state: createInitialVehicleState(config, spawnHeightOverrideM),
  };
}
