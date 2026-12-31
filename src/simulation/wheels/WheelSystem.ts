import type { WheelCornerConfig } from '../vehicle/VehicleTypes';
import { WheelAssembly } from './WheelAssembly';
import type { WheelAssemblyState } from './WheelTypes';

/**
 * Coordinates the 4 independent wheel assemblies [FL, FR, RL, RR].
 */
export class WheelSystem {
  public readonly assemblies: readonly [
    WheelAssembly,
    WheelAssembly,
    WheelAssembly,
    WheelAssembly,
  ];

  constructor(
    configs: readonly [
      WheelCornerConfig,
      WheelCornerConfig,
      WheelCornerConfig,
      WheelCornerConfig,
    ],
  ) {
    this.assemblies = [
      new WheelAssembly(configs[0]),
      new WheelAssembly(configs[1]),
      new WheelAssembly(configs[2]),
      new WheelAssembly(configs[3]),
    ];
  }

  public getAverageDrivenWheelOmega(wheels: readonly WheelAssemblyState[]): number {
    let sum = 0;
    let count = 0;
    for (let i = 0; i < 4; i += 1) {
      if (wheels[i].isDriven) {
        sum += wheels[i].angularVelocityRadS;
        count += 1;
      }
    }
    return count > 0 ? sum / count : 0;
  }

  public getDrivenWheelCount(): 2 | 4 {
    let count = 0;
    for (let i = 0; i < 4; i += 1) {
      if (this.assemblies[i].config.isDriven) count += 1;
    }
    return count >= 4 ? 4 : 2;
  }
}
