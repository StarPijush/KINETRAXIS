/**
 * Phase 6.2 Unified Terrain Data Field (Single Source of Truth).
 *
 * Strictly independent of React and Babylon.js.
 * Coordinate system: ISO 8855 (+X forward, +Y left, +Z up). Units: SI (m).
 *
 * Consumed simultaneously by:
 *   - Simulation physics: GroundPlane -> ContactSolver (height, normal, surface friction)
 *   - 3D rendering: TerrainMeshBuilder (chunked vertex positions, normals, surface colors)
 *
 * Guarantees visual geometry and physics collision share identical elevation & surface zones.
 */

import type { Vec3 } from '../dynamics/CoordinateTransforms';
import type { RoadSurfaceId } from '../surfaces/RoadSurfaceTypes';

export interface TerrainSurfaceZone {
  readonly id: string;
  readonly label: string;
  readonly surfaceId: RoadSurfaceId;
  /** Axis-aligned ISO 8855 bounds in meters (+X forward, +Y left). */
  readonly minXM: number;
  readonly maxXM: number;
  readonly minYM: number;
  readonly maxYM: number;
  /** Optional smooth elevation mound/ramp amplitude inside this zone (m). */
  readonly peakHeightM?: number;
  /** Optional elevation profile shape. */
  readonly shape?: 'flat' | 'ramp_x' | 'berm' | 'undulation';
}

export interface TerrainFieldConfig {
  readonly id: string;
  readonly label: string;
  readonly minXM: number;
  readonly maxXM: number;
  readonly minYM: number;
  readonly maxYM: number;
  readonly baseHeightM: number;
  readonly defaultSurfaceId: RoadSurfaceId;
  /** Sample spacing used for height-normal finite differences & default mesh sampling (m). */
  readonly sampleResolutionM: number;
  readonly zones: readonly TerrainSurfaceZone[];
}

export interface TerrainSample {
  readonly heightM: number;
  readonly normal: Vec3;
  readonly surfaceId: RoadSurfaceId;
}

function smoothstep01(t: number): number {
  const c = t <= 0 ? 0 : t >= 1 ? 1 : t;
  return c * c * (3 - 2 * c);
}

function evaluateZoneHeightOffset(zone: TerrainSurfaceZone, xM: number, yM: number): number {
  const peak = zone.peakHeightM ?? 0;
  if (peak === 0 || !zone.shape || zone.shape === 'flat') return 0;

  const spanX = Math.max(1e-3, zone.maxXM - zone.minXM);
  const spanY = Math.max(1e-3, zone.maxYM - zone.minYM);
  const u = (xM - zone.minXM) / spanX;
  const v = (yM - zone.minYM) / spanY;
  if (u <= 0 || u >= 1 || v <= 0 || v >= 1) return 0;

  // Smooth lateral edge taper so zone joins the surrounding base ground with C1 continuity
  const edgeY = smoothstep01(Math.min(v, 1 - v) * 5);

  if (zone.shape === 'ramp_x') {
    // Symmetric test hill ramp: smooth ascent -> flat crest -> smooth descent
    let profile = 0;
    if (u < 0.35) {
      profile = smoothstep01(u / 0.35);
    } else if (u <= 0.65) {
      profile = 1.0;
    } else {
      profile = smoothstep01((1 - u) / 0.35);
    }
    return peak * profile * edgeY;
  }

  if (zone.shape === 'berm') {
    const edgeX = smoothstep01(Math.min(u, 1 - u) * 4);
    const dome = Math.sin(u * Math.PI) * Math.sin(v * Math.PI);
    return peak * dome * edgeX * edgeY;
  }

  // 'undulation': deterministic multi-frequency washboard/uneven surface test strip
  const edgeX = smoothstep01(Math.min(u, 1 - u) * 5);
  const wave = 0.5 + 0.5 * Math.sin(u * Math.PI * 6) * Math.cos((v - 0.5) * Math.PI);
  return peak * wave * edgeX * edgeY;
}

export class TerrainField {
  public readonly config: TerrainFieldConfig;

  constructor(config: TerrainFieldConfig) {
    this.config = config;
  }

  public sampleSurfaceId(xIsoM: number, yIsoM: number): RoadSurfaceId {
    // Last matching zone wins so specific surface strips cleanly override broad zones
    for (let i = this.config.zones.length - 1; i >= 0; i -= 1) {
      const z = this.config.zones[i];
      if (xIsoM >= z.minXM && xIsoM <= z.maxXM && yIsoM >= z.minYM && yIsoM <= z.maxYM) {
        return z.surfaceId;
      }
    }
    return this.config.defaultSurfaceId;
  }

  public sampleHeightM(xIsoM: number, yIsoM: number): number {
    let h = this.config.baseHeightM;
    for (let i = 0; i < this.config.zones.length; i += 1) {
      const z = this.config.zones[i];
      if (
        z.peakHeightM &&
        xIsoM >= z.minXM &&
        xIsoM <= z.maxXM &&
        yIsoM >= z.minYM &&
        yIsoM <= z.maxYM
      ) {
        h += evaluateZoneHeightOffset(z, xIsoM, yIsoM);
      }
    }
    return h;
  }

  public sampleNormalInto(xIsoM: number, yIsoM: number, out: Vec3): Vec3 {
    const eps = Math.max(0.05, Math.min(0.25, this.config.sampleResolutionM * 0.25));
    const dzdx = (this.sampleHeightM(xIsoM + eps, yIsoM) - this.sampleHeightM(xIsoM - eps, yIsoM)) / (2 * eps);
    const dzdy = (this.sampleHeightM(xIsoM, yIsoM + eps) - this.sampleHeightM(xIsoM, yIsoM - eps)) / (2 * eps);
    const invLen = 1 / Math.hypot(dzdx, dzdy, 1);
    out.x = -dzdx * invLen;
    out.y = -dzdy * invLen;
    out.z = invLen;
    return out;
  }

  public sample(xIsoM: number, yIsoM: number): TerrainSample {
    const normal: Vec3 = { x: 0, y: 0, z: 1 };
    this.sampleNormalInto(xIsoM, yIsoM, normal);
    return {
      heightM: this.sampleHeightM(xIsoM, yIsoM),
      normal,
      surfaceId: this.sampleSurfaceId(xIsoM, yIsoM),
    };
  }
}

/**
 * Default KXPG-01 unified terrain field.
 *
 * CRITICAL: The main straight launch corridor (x ∈ [-20, 260], y ∈ [-11, 11])
 * remains strictly flat dry_asphalt at z = 0 so Phase 3–6.1 tests and default
 * driving launches are mathematically preserved.
 *
 * Surrounding test zones expose ALL 9 RoadSurfaceId materials plus real
 * elevation geometry (hill-climb ramp + undulation strip + off-road berm).
 */
export function createKxpgTerrainField(baseHeightM = 0): TerrainField {
  const zones: TerrainSurfaceZone[] = [
    // Outer grass turf field
    { id: 'zone_grass_field', label: 'Grass Field', surfaceId: 'grass', minXM: -260, maxXM: 260, minYM: -260, maxYM: 260, shape: 'flat' },
    // Main acceleration straight (dry asphalt, strictly flat z = 0)
    { id: 'zone_main_straight', label: 'Main Straight', surfaceId: 'dry_asphalt', minXM: -20, maxXM: 260, minYM: -11, maxYM: 11, shape: 'flat' },
    // Slalom pad (dry asphalt, ISO +Y = left = Babylon -X)
    { id: 'zone_slalom', label: 'Slalom Lane', surfaceId: 'dry_asphalt', minXM: -10, maxXM: 190, minYM: 11, maxYM: 44, shape: 'flat' },
    // Surface test strips placed alongside the proving ground (ISO -Y = right side in Babylon)
    { id: 'zone_wet_asphalt', label: 'Wet Asphalt Pad', surfaceId: 'wet_asphalt', minXM: 20, maxXM: 95, minYM: -46, maxYM: -18, shape: 'flat' },
    { id: 'zone_gravel', label: 'Gravel Track', surfaceId: 'gravel', minXM: 100, maxXM: 175, minYM: -46, maxYM: -18, shape: 'undulation', peakHeightM: 0.14 },
    { id: 'zone_dirt', label: 'Dirt Section', surfaceId: 'dirt', minXM: 180, maxXM: 245, minYM: -46, maxYM: -18, shape: 'berm', peakHeightM: 0.85 },
    { id: 'zone_mud', label: 'Mud Pit', surfaceId: 'mud', minXM: 20, maxXM: 80, minYM: 52, maxYM: 84, shape: 'undulation', peakHeightM: 0.09 },
    { id: 'zone_sand', label: 'Sand Basin', surfaceId: 'sand', minXM: 86, maxXM: 150, minYM: 52, maxYM: 84, shape: 'berm', peakHeightM: 0.65 },
    { id: 'zone_snow', label: 'Snow Test Strip', surfaceId: 'snow', minXM: 156, maxXM: 220, minYM: 52, maxYM: 84, shape: 'flat' },
    { id: 'zone_ice', label: 'Ice Skid Pad', surfaceId: 'ice', minXM: 156, maxXM: 220, minYM: 90, maxYM: 126, shape: 'flat' },
    // Smooth hill-climb ramp past main braking apron (dry asphalt)
    { id: 'zone_hill_ramp', label: 'Grade Test Hill', surfaceId: 'dry_asphalt', minXM: 20, maxXM: 95, minYM: 90, maxYM: 126, shape: 'ramp_x', peakHeightM: 2.4 },
  ];

  return new TerrainField({
    id: 'kxpg01_unified_terrain',
    label: 'KXPG-01 Unified Proving Ground Terrain',
    minXM: -260,
    maxXM: 260,
    minYM: -260,
    maxYM: 260,
    baseHeightM,
    defaultSurfaceId: 'grass',
    sampleResolutionM: 1.0,
    zones,
  });
}
