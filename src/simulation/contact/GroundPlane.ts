import { assertFiniteNonNegative } from '../core/SimulationTypes';
import type { Vec3 } from '../dynamics/CoordinateTransforms';
import {
  getRoadSurfaceProperties,
  type RoadSurfaceId,
  type RoadSurfaceProperties,
} from '../surfaces/RoadSurfaceTypes';
import type { GroundPlaneConfig } from '../vehicle/VehicleTypes';
import type { TerrainField } from './TerrainField';

const WORLD_UP_NORMAL: Vec3 = Object.freeze({ x: 0, y: 0, z: 1 });

export interface RoadTerrainProfile {
  /** Constant forward (+X) road slope grade as rise/run (e.g. 0.12 = 12% uphill). */
  readonly slopeGrade?: number;
  /** Optional custom deterministic height offset relative to heightM + slopeGrade * x (m). */
  readonly heightOffsetM?: (xWorldM: number, yWorldM: number) => number;
}

export interface GroundRayHit {
  readonly hitDistanceM: number;
  readonly hitX: number;
  readonly hitY: number;
  readonly hitZ: number;
  readonly normalX: number;
  readonly normalY: number;
  readonly normalZ: number;
  readonly surfaceId?: RoadSurfaceId;
  readonly frictionMu?: number;
}

/**
 * Deterministic test ground surface (default flat horizontal z = heightM, normal = +Z)
 * with Phase 6.0 road surface property catalog (9 surfaces), optional Phase 6.1
 * terrain profile, and optional Phase 6.2 unified TerrainField (height + normal + zones).
 */
export class GroundPlane {
  public readonly heightM: number;
  private baseFrictionCoefficient: number;
  private activeSurfaceId: RoadSurfaceId = 'dry_asphalt';
  private activeSurface: RoadSurfaceProperties = getRoadSurfaceProperties('dry_asphalt');
  private terrainProfile: RoadTerrainProfile | null = null;
  private terrainField: TerrainField | null = null;
  public readonly normal: Vec3 = WORLD_UP_NORMAL;

  constructor(
    config: GroundPlaneConfig,
    initialSurfaceId: RoadSurfaceId = 'dry_asphalt',
    terrainProfile: RoadTerrainProfile | null = null,
    terrainField: TerrainField | null = null,
  ) {
    if (!Number.isFinite(config.heightM)) {
      throw new RangeError(`GroundPlane heightM must be finite (got ${config.heightM}).`);
    }
    assertFiniteNonNegative(config.frictionCoefficient, 'GroundPlane.frictionCoefficient');
    this.heightM = config.heightM;
    this.baseFrictionCoefficient = config.frictionCoefficient;
    this.activeSurfaceId = initialSurfaceId;
    this.activeSurface = getRoadSurfaceProperties(initialSurfaceId);
    this.terrainProfile = terrainProfile;
    this.terrainField = terrainField;
  }

  public get frictionCoefficient(): number {
    return this.activeSurfaceId === 'dry_asphalt'
      ? this.baseFrictionCoefficient
      : this.activeSurface.peakFrictionMu;
  }

  public get surfaceId(): RoadSurfaceId {
    return this.activeSurfaceId;
  }

  public get surfaceProperties(): RoadSurfaceProperties {
    return this.activeSurface;
  }

  public setSurface(surfaceId: RoadSurfaceId): void {
    this.activeSurfaceId = surfaceId;
    this.activeSurface = getRoadSurfaceProperties(surfaceId);
  }

  public setTerrainProfile(profile: RoadTerrainProfile | null): void {
    this.terrainProfile = profile;
  }

  public getTerrainProfile(): RoadTerrainProfile | null {
    return this.terrainProfile;
  }

  public setTerrainField(field: TerrainField | null): void {
    this.terrainField = field;
  }

  public getTerrainField(): TerrainField | null {
    return this.terrainField;
  }

  public sampleSurfaceAt(xWorldM: number, yWorldM: number): RoadSurfaceProperties {
    if (this.terrainField) {
      const id = this.terrainField.sampleSurfaceId(xWorldM, yWorldM);
      return getRoadSurfaceProperties(id);
    }
    return this.activeSurface;
  }

  /** Evaluates world ground height Z(x, y) in meters. */
  public sampleHeightM(xWorldM: number, yWorldM: number): number {
    if (this.terrainField) {
      return this.terrainField.sampleHeightM(xWorldM, yWorldM);
    }
    const profile = this.terrainProfile;
    if (!profile) return this.heightM;
    const slope = profile.slopeGrade ?? 0;
    const baseZ = this.heightM + slope * xWorldM;
    const extra = profile.heightOffsetM ? profile.heightOffsetM(xWorldM, yWorldM) : 0;
    return Number.isFinite(extra) ? baseZ + extra : baseZ;
  }

  /** Computes unit outward (+Z) surface normal at (x, y) via central finite differences. */
  public sampleNormalInto(xWorldM: number, yWorldM: number, out: Vec3): Vec3 {
    if (this.terrainField) {
      return this.terrainField.sampleNormalInto(xWorldM, yWorldM, out);
    }
    const profile = this.terrainProfile;
    if (!profile) {
      out.x = 0;
      out.y = 0;
      out.z = 1;
      return out;
    }
    const slope = profile.slopeGrade ?? 0;
    let dzdx = slope;
    let dzdy = 0;
    if (profile.heightOffsetM) {
      const eps = 0.05;
      dzdx += (profile.heightOffsetM(xWorldM + eps, yWorldM) - profile.heightOffsetM(xWorldM - eps, yWorldM)) / (2 * eps);
      dzdy += (profile.heightOffsetM(xWorldM, yWorldM + eps) - profile.heightOffsetM(xWorldM, yWorldM - eps)) / (2 * eps);
    }
    const invLen = 1 / Math.hypot(dzdx, dzdy, 1);
    out.x = -dzdx * invLen;
    out.y = -dzdy * invLen;
    out.z = invLen;
    return out;
  }

  /**
   * Intersects a downward suspension probe ray starting at `originWorld` in unit
   * direction `dirWorld` with the ground surface.
   * Uses exact closed-form intersection on flat ground and planar slopes, and
   * fast damped fixed-point refinement for arbitrary uneven height profiles / TerrainField.
   */
  public intersectRay(originWorld: Vec3, dirWorld: Vec3): GroundRayHit | null {
    if (dirWorld.z >= -1e-4) {
      return null;
    }

    if (this.terrainField) {
      const field = this.terrainField;
      let distance = (field.config.baseHeightM - originWorld.z) / dirWorld.z;
      if (!Number.isFinite(distance) || distance < 0) {
        return null;
      }
      for (let i = 0; i < 4; i += 1) {
        const hx = originWorld.x + dirWorld.x * distance;
        const hy = originWorld.y + dirWorld.y * distance;
        const hz = field.sampleHeightM(hx, hy);
        const err = originWorld.z + dirWorld.z * distance - hz;
        distance -= err / dirWorld.z;
        if (Math.abs(err) < 1e-5) break;
      }
      if (!Number.isFinite(distance) || distance < 0) {
        return null;
      }
      const hitX = originWorld.x + dirWorld.x * distance;
      const hitY = originWorld.y + dirWorld.y * distance;
      const hitZ = field.sampleHeightM(hitX, hitY);
      const n: Vec3 = { x: 0, y: 0, z: 1 };
      field.sampleNormalInto(hitX, hitY, n);
      const surfId = field.sampleSurfaceId(hitX, hitY);
      const surfProps = getRoadSurfaceProperties(surfId);
      const mu =
        surfId === 'dry_asphalt' ? this.baseFrictionCoefficient : surfProps.peakFrictionMu;
      return {
        hitDistanceM: distance,
        hitX,
        hitY,
        hitZ,
        normalX: n.x,
        normalY: n.y,
        normalZ: n.z,
        surfaceId: surfId,
        frictionMu: mu,
      };
    }

    const profile = this.terrainProfile;
    if (!profile) {
      const distance = (this.heightM - originWorld.z) / dirWorld.z;
      if (!Number.isFinite(distance) || distance < 0) {
        return null;
      }
      return {
        hitDistanceM: distance,
        hitX: originWorld.x + dirWorld.x * distance,
        hitY: originWorld.y + dirWorld.y * distance,
        hitZ: this.heightM,
        normalX: 0,
        normalY: 0,
        normalZ: 1,
      };
    }

    const slope = profile.slopeGrade ?? 0;
    const denom = dirWorld.z - slope * dirWorld.x;
    if (denom >= -1e-4) {
      return null;
    }

    // Closed-form exact solution for constant-grade planar slope
    let distance = (this.heightM + slope * originWorld.x - originWorld.z) / denom;
    if (!Number.isFinite(distance) || distance < 0) {
      return null;
    }

    // Fast 3-iteration refinement when an uneven height profile is active
    if (profile.heightOffsetM) {
      for (let i = 0; i < 3; i += 1) {
        const hx = originWorld.x + dirWorld.x * distance;
        const hy = originWorld.y + dirWorld.y * distance;
        const hz = this.sampleHeightM(hx, hy);
        const err = originWorld.z + dirWorld.z * distance - hz;
        distance -= err / denom;
        if (Math.abs(err) < 1e-5) break;
      }
      if (!Number.isFinite(distance) || distance < 0) {
        return null;
      }
    }

    const hitX = originWorld.x + dirWorld.x * distance;
    const hitY = originWorld.y + dirWorld.y * distance;
    const hitZ = this.sampleHeightM(hitX, hitY);

    let dzdx = slope;
    let dzdy = 0;
    if (profile.heightOffsetM) {
      const eps = 0.05;
      dzdx += (profile.heightOffsetM(hitX + eps, hitY) - profile.heightOffsetM(hitX - eps, hitY)) / (2 * eps);
      dzdy += (profile.heightOffsetM(hitX, hitY + eps) - profile.heightOffsetM(hitX, hitY - eps)) / (2 * eps);
    }
    const invLen = 1 / Math.hypot(dzdx, dzdy, 1);

    return {
      hitDistanceM: distance,
      hitX,
      hitY,
      hitZ,
      normalX: -dzdx * invLen,
      normalY: -dzdy * invLen,
      normalZ: invLen,
    };
  }
}
