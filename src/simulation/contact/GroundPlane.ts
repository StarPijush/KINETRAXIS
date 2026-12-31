import { assertFiniteNonNegative } from '../core/SimulationTypes';
import type { Vec3 } from '../dynamics/CoordinateTransforms';
import type { GroundPlaneConfig } from '../vehicle/VehicleTypes';

const WORLD_UP_NORMAL: Vec3 = Object.freeze({ x: 0, y: 0, z: 1 });

/**
 * Simple deterministic flat horizontal test ground plane (z = heightM, normal = +Z).
 * Intentionally excludes terrain heightfields, road meshes, and open-world maps (Phase 4+).
 */
export class GroundPlane {
  public readonly heightM: number;
  public readonly frictionCoefficient: number;
  public readonly normal: Vec3 = WORLD_UP_NORMAL;

  constructor(config: GroundPlaneConfig) {
    if (!Number.isFinite(config.heightM)) {
      throw new RangeError(`GroundPlane heightM must be finite (got ${config.heightM}).`);
    }
    assertFiniteNonNegative(config.frictionCoefficient, 'GroundPlane.frictionCoefficient');
    this.heightM = config.heightM;
    this.frictionCoefficient = config.frictionCoefficient;
  }

  /**
   * Intersects a downward suspension probe ray starting at `originWorld` in unit
   * direction `dirWorld` with the horizontal ground plane z = heightM.
   * Returns null if ray points upward / parallel or origin is far below ground.
   */
  public intersectRay(originWorld: Vec3, dirWorld: Vec3): {
    hitDistanceM: number;
    hitX: number;
    hitY: number;
    hitZ: number;
  } | null {
    // Require downward ray component to avoid division near zero or upside-down traction
    if (dirWorld.z >= -1e-4) {
      return null;
    }
    const distance = (this.heightM - originWorld.z) / dirWorld.z;
    if (!Number.isFinite(distance) || distance < 0) {
      return null;
    }
    return {
      hitDistanceM: distance,
      hitX: originWorld.x + dirWorld.x * distance,
      hitY: originWorld.y + dirWorld.y * distance,
      hitZ: this.heightM,
    };
  }
}
