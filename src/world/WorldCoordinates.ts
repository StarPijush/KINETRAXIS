/**
 * Phase 6.4.1 — Open-World Coordinate System, Configuration & Spatial Indexing.
 *
 * Pure TypeScript (zero React / Babylon.js imports).
 * Double-precision JS numbers (IEEE-754 float64) are used for all global world
 * calculations; rendering meshes use chunk-relative local offsets to eliminate
 * float32 vertex jitter across multi-kilometer worlds.
 *
 * Coordinate Conventions (matching KINETRAXIS CoordinateMapping.ts):
 *   - Simulation frame (ISO 8855 right-handed): +X forward, +Y left, +Z up
 *   - Babylon.js world frame (left-handed):     +X right,   +Y up,   +Z forward
 *   - Open-world horizontal generation plane:   (wx = Babylon X, wz = Babylon Z), elevation = y (m)
 *     so bx = -isoY, bz = isoX, by = isoZ.
 *
 * World Dimensions:
 *   4,096 m × 4,096 m (16.78 km²), partitioned into 16 × 16 = 256 chunks of 256 m × 256 m.
 */

export interface OpenWorldConfig {
  readonly id: string;
  readonly name: string;
  readonly seed: number;
  /** Full world span along X and Z axes (meters). */
  readonly worldSizeM: number;
  /** Half-span from origin to outer boundary (meters). */
  readonly halfWorldM: number;
  /** Side length of each square terrain/streaming chunk (meters). */
  readonly chunkSizeM: number;
  /** Number of chunks per axis (worldSizeM / chunkSizeM). */
  readonly chunksPerSide: number;
  /** Central flat proving ground half-extent preserved at y = 0 (meters). */
  readonly provingGroundHalfExtentM: number;
  /** Baseline water surface elevation at the river mouth / alpine valley basin (meters). */
  readonly waterLevelM: number;
  /** Nominal maximum mountain ridge elevation (meters). */
  readonly maxElevationM: number;
}

export const OPEN_WORLD_CONFIG: OpenWorldConfig = Object.freeze({
  id: 'kx_alpine_basin_v1',
  name: 'KX-Alpine Basin Open World',
  seed: 6402027,
  worldSizeM: 4096,
  halfWorldM: 2048,
  chunkSizeM: 256,
  chunksPerSide: 16,
  provingGroundHalfExtentM: 270,
  waterLevelM: -2.4,
  maxElevationM: 265,
});

export interface ChunkCoord {
  readonly cx: number;
  readonly cz: number;
}

export interface WorldPoint2D {
  readonly x: number;
  readonly z: number;
}

export interface WorldPoint3D {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface IsoPoint3D {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** Deterministic string key for a chunk coordinate pair. */
export function chunkKey(cx: number, cz: number): string {
  return `${cx},${cz}`;
}

/** Converts ISO 8855 (forward +X, left +Y, up +Z) -> Open-World/Babylon (right +X, up +Y, forward +Z). */
export function isoToWorldPoint(iso: Readonly<IsoPoint3D>): WorldPoint3D {
  return { x: -iso.y, y: iso.z, z: iso.x };
}

/** Converts Open-World/Babylon (right +X, up +Y, forward +Z) -> ISO 8855 (forward +X, left +Y, up +Z). */
export function worldToIsoPoint(world: Readonly<WorldPoint3D>): IsoPoint3D {
  return { x: world.z, y: -world.x, z: world.y };
}

/** Converts global horizontal world coordinates (wx, wz) -> chunk indices (cx, cz) in [0..chunksPerSide-1]. */
export function worldToChunkCoord(
  wx: number,
  wz: number,
  cfg: OpenWorldConfig = OPEN_WORLD_CONFIG,
): ChunkCoord {
  const rawX = Math.floor((wx + cfg.halfWorldM) / cfg.chunkSizeM);
  const rawZ = Math.floor((wz + cfg.halfWorldM) / cfg.chunkSizeM);
  return {
    cx: Math.max(0, Math.min(cfg.chunksPerSide - 1, rawX)),
    cz: Math.max(0, Math.min(cfg.chunksPerSide - 1, rawZ)),
  };
}

/** Returns true if chunk index pair is inside world grid bounds. */
export function isValidChunkCoord(
  cx: number,
  cz: number,
  cfg: OpenWorldConfig = OPEN_WORLD_CONFIG,
): boolean {
  return (
    Number.isInteger(cx) &&
    Number.isInteger(cz) &&
    cx >= 0 &&
    cz >= 0 &&
    cx < cfg.chunksPerSide &&
    cz < cfg.chunksPerSide
  );
}

/** Returns the global world origin (min-X, min-Z corner) and center of chunk (cx, cz). */
export function chunkToWorldBounds(
  cx: number,
  cz: number,
  cfg: OpenWorldConfig = OPEN_WORLD_CONFIG,
): {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly centerX: number;
  readonly centerZ: number;
} {
  const minX = -cfg.halfWorldM + cx * cfg.chunkSizeM;
  const minZ = -cfg.halfWorldM + cz * cfg.chunkSizeM;
  return {
    minX,
    maxX: minX + cfg.chunkSizeM,
    minZ,
    maxZ: minZ + cfg.chunkSizeM,
    centerX: minX + cfg.chunkSizeM * 0.5,
    centerZ: minZ + cfg.chunkSizeM * 0.5,
  };
}

/** Converts a global world point to chunk-relative local coordinates (prevents float32 precision loss). */
export function worldToChunkLocal(
  wx: number,
  wz: number,
  cx: number,
  cz: number,
  cfg: OpenWorldConfig = OPEN_WORLD_CONFIG,
): WorldPoint2D {
  const bounds = chunkToWorldBounds(cx, cz, cfg);
  return { x: wx - bounds.centerX, z: wz - bounds.centerZ };
}

/** Clamps any world coordinate to stay safely within the configured map boundary. */
export function clampToWorldBounds(
  wx: number,
  wz: number,
  marginM = 0,
  cfg: OpenWorldConfig = OPEN_WORLD_CONFIG,
): WorldPoint2D {
  const limit = Math.max(0, cfg.halfWorldM - marginM);
  return {
    x: Math.max(-limit, Math.min(limit, wx)),
    z: Math.max(-limit, Math.min(limit, wz)),
  };
}

/** Returns true if (wx, wz) falls within the flat KXPG-01 proving ground apron. */
export function isInsideProvingGround(
  wx: number,
  wz: number,
  extraMarginM = 0,
  cfg: OpenWorldConfig = OPEN_WORLD_CONFIG,
): boolean {
  const limit = cfg.provingGroundHalfExtentM + extraMarginM;
  return Math.abs(wx) <= limit && Math.abs(wz) <= limit;
}

/** Lightweight uniform 2D spatial hash grid for fast road, settlement & prop queries. */
export class SpatialGrid2D<T> {
  private readonly cellSizeM: number;
  private readonly cells = new Map<string, T[]>();

  constructor(cellSizeM = 64) {
    this.cellSizeM = Math.max(1, cellSizeM);
  }

  private key(ix: number, iz: number): string {
    return `${ix},${iz}`;
  }

  public insertBounds(minX: number, minZ: number, maxX: number, maxZ: number, item: T): void {
    const ix0 = Math.floor(minX / this.cellSizeM);
    const iz0 = Math.floor(minZ / this.cellSizeM);
    const ix1 = Math.floor(maxX / this.cellSizeM);
    const iz1 = Math.floor(maxZ / this.cellSizeM);
    for (let iz = iz0; iz <= iz1; iz += 1) {
      for (let ix = ix0; ix <= ix1; ix += 1) {
        const k = this.key(ix, iz);
        let bucket = this.cells.get(k);
        if (!bucket) {
          bucket = [];
          this.cells.set(k, bucket);
        }
        bucket.push(item);
      }
    }
  }

  public queryRadius(x: number, z: number, radiusM: number, out: T[] = []): T[] {
    const ix0 = Math.floor((x - radiusM) / this.cellSizeM);
    const iz0 = Math.floor((z - radiusM) / this.cellSizeM);
    const ix1 = Math.floor((x + radiusM) / this.cellSizeM);
    const iz1 = Math.floor((z + radiusM) / this.cellSizeM);
    const seen = new Set<T>();
    for (let iz = iz0; iz <= iz1; iz += 1) {
      for (let ix = ix0; ix <= ix1; ix += 1) {
        const bucket = this.cells.get(this.key(ix, iz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i += 1) {
          const item = bucket[i];
          if (!seen.has(item)) {
            seen.add(item);
            out.push(item);
          }
        }
      }
    }
    return out;
  }

  public getCellCount(): number {
    return this.cells.size;
  }
}

/** Deterministic seeded PRNG (mulberry32). */
export function createSeededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function smoothstep01(t: number): number {
  const c = t <= 0 ? 0 : t >= 1 ? 1 : t;
  return c * c * (3 - 2 * c);
}
