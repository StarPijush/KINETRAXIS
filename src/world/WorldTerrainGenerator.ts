/**
 * Phase 6.4.2 — Large-Scale Deterministic Procedural World Terrain & Chunk Generator.
 *
 * Pure TypeScript (zero React / Babylon.js imports).
 * Combines:
 *   - Domain-warped multi-octave fBm + ridged multifractal mountain chains
 *   - Deep eastern glacial valley & western alpine massif
 *   - Smooth river basin carving & lake depressions synced to WaterNetworkSystem
 *   - Flat proving-ground preservation (|x|,|z| ≤ 270 m at y = -0.02)
 *   - Smooth settlement terrace flattening
 *   - Road-bed embankment grading synced to RoadNetworkSystem (leaves gorges below
 *     bridges and ridge overburden ABOVE mountain tunnels!)
 *   - Exact global evaluation function guaranteeing ZERO cracks/seams between
 *     adjacent chunks for both height and world-space normals!
 */

import { evaluateBiome, type BiomeSample } from './BiomeSystem';
import { RoadNetworkSystem, type RoadQueryHit } from './RoadNetworkSystem';
import { createWaterNetwork, type WaterNetwork } from './WaterNetworkSystem';
import {
  createWorldInfrastructure,
  type WorldInfrastructure,
} from './InfrastructureAndSettlements';
import {
  OPEN_WORLD_CONFIG,
  chunkToWorldBounds,
  smoothstep01,
  type OpenWorldConfig,
} from './WorldCoordinates';

function hash2D(ix: number, iz: number, seed: number): number {
  let h = (ix * 374761393 + iz * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967296;
}

function valueNoise2D(x: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2D(ix, iz, seed);
  const b = hash2D(ix + 1, iz, seed);
  const c = hash2D(ix, iz + 1, seed);
  const d = hash2D(ix + 1, iz + 1, seed);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm2D(x: number, z: number, seed: number, octaves = 5): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i += 1) {
    sum += amp * valueNoise2D(x * freq, z * freq, seed + i * 101);
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return norm > 0 ? sum / norm : 0;
}

function ridged2D(x: number, z: number, seed: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i += 1) {
    const n = valueNoise2D(x * freq, z * freq, seed + 1097 + i * 139);
    const ridge = 1 - Math.abs(n * 2 - 1);
    sum += amp * ridge * ridge;
    norm += amp;
    amp *= 0.5;
    freq *= 2.07;
  }
  return norm > 0 ? sum / norm : 0;
}

export interface WorldTerrainSample {
  readonly heightM: number;
  readonly normalX: number;
  readonly normalY: number;
  readonly normalZ: number;
  readonly moisture: number;
  readonly biome: BiomeSample;
  readonly roadHit: RoadQueryHit | null;
}

export interface ChunkHeightfield {
  readonly cx: number;
  readonly cz: number;
  readonly resolution: number;
  readonly gridSize: number; // resolution + 1
  readonly centerX: number;
  readonly centerZ: number;
  readonly sizeM: number;
  /** Chunk-relative local vertex positions (x, y, z) length = gridSize^2 * 3. */
  readonly localPositions: Float32Array;
  /** Exact world-space unit normals (nx, ny, nz) matching neighbor seams. */
  readonly normals: Float32Array;
  /** Biome-blended linear RGB vertex colors (r, g, b). */
  readonly colors: Float32Array;
  /** UVs in [0..1] across the chunk. */
  readonly uvs: Float32Array;
  /** Triangle indices. */
  readonly indices: Uint32Array;
  readonly minHeightM: number;
  readonly maxHeightM: number;
  readonly generationTimeMs: number;
}

export class OpenWorldContext {
  public readonly config: OpenWorldConfig;
  public readonly roads: RoadNetworkSystem;
  public readonly water: WaterNetwork;
  public readonly infrastructure: WorldInfrastructure;

  constructor(config: OpenWorldConfig = OPEN_WORLD_CONFIG) {
    this.config = config;
    this.roads = new RoadNetworkSystem();
    this.water = createWaterNetwork(config.waterLevelM);
    this.infrastructure = createWorldInfrastructure(this.roads, config.waterLevelM);
  }

  /** Evaluates continuous moisture field [0..1] across the world. */
  public sampleMoisture(wx: number, wz: number): number {
    const base = fbm2D(wx * 0.0007, wz * 0.0007, this.config.seed + 503, 4);
    const w = this.water.sampleWaterAt(wx, wz).proximity;
    return Math.max(0, Math.min(1, base * 0.72 + w * 0.45));
  }

  /** Evaluates raw macro geography elevation (before road embankment grading). */
  private sampleMacroElevationM(wx: number, wz: number): number {
    const cfg = this.config;
    // Domain-warped coordinates eliminate repetitive grid-noise mountains
    const warpX = (fbm2D(wx * 0.0006, wz * 0.0006, cfg.seed + 11, 3) - 0.5) * 320;
    const warpZ = (fbm2D(wx * 0.0006, wz * 0.0006, cfg.seed + 29, 3) - 0.5) * 320;
    const qx = wx + warpX;
    const qz = wz + warpZ;

    const broad = fbm2D(qx * 0.00055, qz * 0.00055, cfg.seed, 5);
    const ridges = ridged2D(qx * 0.00085, qz * 0.00085, cfg.seed + 71, 4);
    const erosionMicro = (fbm2D(wx * 0.0042, wz * 0.0042, cfg.seed + 313, 3) - 0.5) * 14;

    // Large-scale geography: tall alpine massif NW (-X, +Z), broad valley floor S/center
    const nwMassif =
      smoothstep01((-wx + 200) / 1400) * smoothstep01((wz + 120) / 1300);
    const outerRing = smoothstep01((Math.hypot(wx, wz) - 520) / 1150);
    let h =
      (broad * 0.34 + ridges * 0.66) *
      (42 + outerRing * 110 + nwMassif * 115) +
      erosionMicro * (0.25 + 0.75 * outerRing);

    // Scenic Granite Ridge Tunnel overburden peak near (0, 1300) so the tunnel bores into rock!
    const tunnelPeakDist = Math.hypot((wx + 50) / 260, (wz - 1300) / 150);
    if (tunnelPeakDist < 1.8) {
      h += Math.max(0, 1 - smoothstep01(tunnelPeakDist / 1.4)) * 58;
    }

    // Carve connected river valley & lake basins
    const riverInfo = this.water.queryRiverDistance(wx, wz);
    const lakeInfo = this.water.queryLakeMask(wx, wz);
    const waterCarve = Math.max(riverInfo.normalizedProximity, lakeInfo.mask);
    if (waterCarve > 0.01) {
      const targetFloor =
        (lakeInfo.mask >= riverInfo.normalizedProximity
          ? lakeInfo.elevationM
          : riverInfo.waterElevationM) -
        5.5 * waterCarve;
      h = h * (1 - waterCarve * 0.94) + targetFloor * (waterCarve * 0.94);
    }

    // Proving ground exact flat apron clearance (y = -0.02 beneath asphalt slabs)
    const boxX = Math.max(0, Math.abs(wx) - cfg.provingGroundHalfExtentM);
    const boxZ = Math.max(0, Math.abs(wz) - cfg.provingGroundHalfExtentM);
    const apronMask = smoothstep01(Math.hypot(boxX, boxZ) / 180);
    h = apronMask <= 1e-4 ? -0.02 : -0.02 + (h + 0.02) * apronMask;

    // Gentle settlement plateau flattening
    const settle = this.infrastructure.querySettlementProximity(wx, wz);
    if (settle.proximity > 0.01) {
      h = h * (1 - settle.proximity * 0.88) + settle.elevationM * (settle.proximity * 0.88);
    }

    return Math.max(-14, Math.min(cfg.maxElevationM, h));
  }

  /**
   * Authoritative terrain mesh height at (wx, wz).
   * - Grades terrain smoothly into road embankments on surface roads.
   * - Keeps terrain carved DOWN underneath bridges so rivers flow below the deck.
   * - Keeps terrain mounded UP above tunnels so vehicles enter a real mountain ridge.
   */
  public sampleTerrainHeightM(wx: number, wz: number): number {
    const macroH = this.sampleMacroElevationM(wx, wz);
    const boxX = Math.max(0, Math.abs(wx) - this.config.provingGroundHalfExtentM);
    const boxZ = Math.max(0, Math.abs(wz) - this.config.provingGroundHalfExtentM);
    if (boxX === 0 && boxZ === 0) return -0.02;

    const roadHit = this.roads.queryNearestRoad(wx, wz, 48);
    if (!roadHit || roadHit.blendWeight <= 1e-4) return macroH;
    // Bridges span over water gorges; tunnels bore inside mountains — do not flatten them!
    if (roadHit.sample.isBridge || roadHit.sample.isTunnel) return macroH;

    // Slight -0.04m drop strictly under rendered road ribbon to prevent z-fighting
    const targetH = roadHit.onDrivableSurface
      ? roadHit.deckElevationM - 0.04
      : roadHit.deckElevationM;
    return macroH * (1 - roadHit.blendWeight) + targetH * roadHit.blendWeight;
  }

  /**
   * Authoritative drivable surface query shared across visual roads & physics:
   * returns the road deck height (including bridges and tunnel floors!) when on
   * a road, otherwise the surrounding terrain elevation.
   */
  public sampleDrivableSurface(wx: number, wz: number): {
    readonly heightM: number;
    readonly normalX: number;
    readonly normalY: number;
    readonly normalZ: number;
    readonly surfaceId: import('../simulation/surfaces/RoadSurfaceTypes').RoadSurfaceId;
    readonly frictionMu: number;
    readonly onRoad: boolean;
    readonly onBridge: boolean;
    readonly inTunnel: boolean;
  } {
    const roadHit = this.roads.queryNearestRoad(wx, wz, 22);
    if (roadHit && (roadHit.onDrivableSurface || roadHit.onShoulder)) {
      const eps = 0.25;
      const hL = this.sampleDrivableHeightOnly(wx - eps, wz);
      const hR = this.sampleDrivableHeightOnly(wx + eps, wz);
      const hD = this.sampleDrivableHeightOnly(wx, wz - eps);
      const hU = this.sampleDrivableHeightOnly(wx, wz + eps);
      const dhdx = (hR - hL) / (2 * eps);
      const dhdz = (hU - hD) / (2 * eps);
      const inv = 1 / Math.hypot(-dhdx, 1, -dhdz);
      return {
        heightM: roadHit.deckElevationM,
        normalX: -dhdx * inv,
        normalY: inv,
        normalZ: -dhdz * inv,
        surfaceId: roadHit.surfaceId,
        frictionMu: roadHit.frictionMu,
        onRoad: roadHit.onDrivableSurface,
        onBridge: roadHit.sample.isBridge,
        inTunnel: roadHit.sample.isTunnel,
      };
    }

    const eps = 0.5;
    const h = this.sampleTerrainHeightM(wx, wz);
    const dhdx = (this.sampleTerrainHeightM(wx + eps, wz) - this.sampleTerrainHeightM(wx - eps, wz)) / (2 * eps);
    const dhdz = (this.sampleTerrainHeightM(wx, wz + eps) - this.sampleTerrainHeightM(wx, wz - eps)) / (2 * eps);
    const inv = 1 / Math.hypot(-dhdx, 1, -dhdz);
    const slope = 1 - inv;
    const moist = this.sampleMoisture(wx, wz);
    const biome = evaluateBiome({
      elevationM: h,
      slope,
      moisture: moist,
      riverProximity: this.water.sampleWaterAt(wx, wz).proximity,
      settlementProximity: this.infrastructure.querySettlementProximity(wx, wz).proximity,
      maxElevationM: this.config.maxElevationM,
    });
    const surfaceId =
      biome.dominant === 'snow_peak'
        ? 'snow'
        : biome.dominant === 'dry_mountain'
          ? 'dirt'
          : biome.dominant === 'rocky_highland'
            ? 'gravel'
            : 'grass';
    const frictionMu =
      surfaceId === 'snow' ? 0.35 : surfaceId === 'dirt' ? 0.58 : surfaceId === 'gravel' ? 0.62 : 0.72;
    return {
      heightM: h,
      normalX: -dhdx * inv,
      normalY: inv,
      normalZ: -dhdz * inv,
      surfaceId,
      frictionMu,
      onRoad: false,
      onBridge: false,
      inTunnel: false,
    };
  }

  private sampleDrivableHeightOnly(wx: number, wz: number): number {
    const roadHit = this.roads.queryNearestRoad(wx, wz, 22);
    if (roadHit && (roadHit.onDrivableSurface || roadHit.onShoulder)) {
      return roadHit.deckElevationM;
    }
    return this.sampleTerrainHeightM(wx, wz);
  }

  /** Full sample including biome weights & road proximity for vegetation & chunk meshes. */
  public sampleWorld(wx: number, wz: number): WorldTerrainSample {
    const h = this.sampleTerrainHeightM(wx, wz);
    const eps = 2.0;
    const hL = this.sampleTerrainHeightM(wx - eps, wz);
    const hR = this.sampleTerrainHeightM(wx + eps, wz);
    const hD = this.sampleTerrainHeightM(wx, wz - eps);
    const hU = this.sampleTerrainHeightM(wx, wz + eps);
    const dhdx = (hR - hL) / (2 * eps);
    const dhdz = (hU - hD) / (2 * eps);
    const inv = 1 / Math.hypot(-dhdx, 1, -dhdz);
    const nx = -dhdx * inv;
    const ny = inv;
    const nz = -dhdz * inv;
    const slope = 1 - ny;
    const moisture = this.sampleMoisture(wx, wz);
    const riverProximity = this.water.sampleWaterAt(wx, wz).proximity;
    const settlementProximity = this.infrastructure.querySettlementProximity(wx, wz).proximity;
    const biome = evaluateBiome({
      elevationM: h,
      slope,
      moisture,
      riverProximity,
      settlementProximity,
      maxElevationM: this.config.maxElevationM,
    });
    const roadHit = this.roads.queryNearestRoad(wx, wz, 32);
    return { heightM: h, normalX: nx, normalY: ny, normalZ: nz, moisture, biome, roadHit };
  }

  /**
   * Generates a deterministic local-coordinate chunk heightfield mesh payload.
   * Shared edges between adjacent chunks sample identical global (wx, wz) values,
   * guaranteeing zero seams or normal creases across chunk boundaries.
   */
  public generateChunkHeightfield(cx: number, cz: number, resolution = 24): ChunkHeightfield {
    const t0 =
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();
    const res = Math.max(4, Math.floor(resolution));
    const gridSize = res + 1;
    const vertCount = gridSize * gridSize;
    const bounds = chunkToWorldBounds(cx, cz, this.config);
    const stepM = this.config.chunkSizeM / res;

    const localPositions = new Float32Array(vertCount * 3);
    const normals = new Float32Array(vertCount * 3);
    const colors = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const indices = new Uint32Array(res * res * 6);

    let minHeightM = Infinity;
    let maxHeightM = -Infinity;

    for (let iz = 0; iz < gridSize; iz += 1) {
      const wz = bounds.minZ + iz * stepM;
      const lz = wz - bounds.centerZ;
      for (let ix = 0; ix < gridSize; ix += 1) {
        const wx = bounds.minX + ix * stepM;
        const lx = wx - bounds.centerX;
        const s = this.sampleWorld(wx, wz);
        const idx = iz * gridSize + ix;

        if (s.heightM < minHeightM) minHeightM = s.heightM;
        if (s.heightM > maxHeightM) maxHeightM = s.heightM;

        const o3 = idx * 3;
        localPositions[o3] = lx;
        localPositions[o3 + 1] = s.heightM;
        localPositions[o3 + 2] = lz;

        normals[o3] = s.normalX;
        normals[o3 + 1] = s.normalY;
        normals[o3 + 2] = s.normalZ;

        colors[o3] = s.biome.tintR;
        colors[o3 + 1] = s.biome.tintG;
        colors[o3 + 2] = s.biome.tintB;

        const o2 = idx * 2;
        uvs[o2] = ix / res;
        uvs[o2 + 1] = iz / res;
      }
    }

    let p = 0;
    for (let iz = 0; iz < res; iz += 1) {
      for (let ix = 0; ix < res; ix += 1) {
        const a = iz * gridSize + ix;
        const b = a + 1;
        const c = a + gridSize;
        const d = c + 1;
        indices[p++] = a;
        indices[p++] = c;
        indices[p++] = b;
        indices[p++] = b;
        indices[p++] = c;
        indices[p++] = d;
      }
    }

    const t1 =
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();

    return {
      cx,
      cz,
      resolution: res,
      gridSize,
      centerX: bounds.centerX,
      centerZ: bounds.centerZ,
      sizeM: this.config.chunkSizeM,
      localPositions,
      normals,
      colors,
      uvs,
      indices,
      minHeightM,
      maxHeightM,
      generationTimeMs: t1 - t0,
    };
  }
}
