import type { AxleSuspensionConfig } from '../vehicle/VehicleTypes';
import type { SuspensionState } from './SuspensionTypes';
import { SuspensionUnit } from './SuspensionUnit';

/**
 * Owns the 4 independent SuspensionUnit instances [FL, FR, RL, RR].
 */
export class SuspensionSystem {
  public readonly units: readonly [SuspensionUnit, SuspensionUnit, SuspensionUnit, SuspensionUnit];

  constructor(configs: readonly [AxleSuspensionConfig, AxleSuspensionConfig, AxleSuspensionConfig, AxleSuspensionConfig]) {
    this.units = [
      new SuspensionUnit(configs[0]),
      new SuspensionUnit(configs[1]),
      new SuspensionUnit(configs[2]),
      new SuspensionUnit(configs[3]),
    ];
  }

  public evaluateCorner(
    index: 0 | 1 | 2 | 3,
    out: SuspensionState,
    inContact: boolean,
    rawLengthM: number,
    compressionVelocityMS: number,
    springFactor = 1,
    dampingFactor = 1,
    collapsed = false,
  ): void {
    this.units[index].evaluateInto(
      out,
      inContact,
      rawLengthM,
      compressionVelocityMS,
      springFactor,
      dampingFactor,
      collapsed,
    );
  }
}
