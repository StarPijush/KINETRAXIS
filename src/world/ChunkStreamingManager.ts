/**
 * Phases 6.4.10 & 6.4.12 — Open-World Chunk Streaming & LOD Lifecycle Manager.
 *
 * Pure TypeScript (zero React / Babylon.js imports).
 * Tracks loaded chunks, prioritizes loading near the vehicle with velocity
 * lookahead, assigns LOD tiers (0 near high -> 3 horizon silhouette), unloads
 * distant chunks with hysteresis, enforces strict active-chunk & memory budgets,
 * and avoids unnecessary regeneration or premature disposal.
 */

import {
  OPEN_WORLD_CONFIG,
  chunkKey,
  isValidChunkCoord,
  worldToChunkCoord,
  type OpenWorldConfig,
} from './WorldCoordinates';

export type ChunkLodTier = 0 | 1 | 2 | 3;

export interface StreamingBudgetConfig {
  /** Radius in chunks around vehicle loaded at max/active LODs. */
  readonly loadRadiusChunks: number;
  /** Unload radius in chunks (must be >= loadRadiusChunks for hysteresis). */
  readonly unloadRadiusChunks: number;
  /** Maximum active chunks retained simultaneously (mobile memory ceiling). */
  readonly maxActiveChunks: number;
  /** Maximum chunks scheduled for load per frame/tick to prevent hitches. */
  readonly maxLoadsPerUpdate: number;
  /** Estimated bytes per chunk by LOD tier for budget reporting. */
  readonly lodMeshResolutions: readonly [number, number, number, number];
}

export const STREAMING_BUDGET_BY_QUALITY: Readonly<
  Record<'low' | 'medium' | 'high' | 'ultra', StreamingBudgetConfig>
> = Object.freeze({
  low: {
    loadRadiusChunks: 2,
    unloadRadiusChunks: 3,
    maxActiveChunks: 25,
    maxLoadsPerUpdate: 1,
    lodMeshResolutions: [16, 10, 6, 4],
  },
  medium: {
    loadRadiusChunks: 2,
    unloadRadiusChunks: 3,
    maxActiveChunks: 36,
    maxLoadsPerUpdate: 2,
    lodMeshResolutions: [24, 14, 8, 4],
  },
  high: {
    loadRadiusChunks: 3,
    unloadRadiusChunks: 4,
    maxActiveChunks: 49,
    maxLoadsPerUpdate: 2,
    lodMeshResolutions: [32, 18, 10, 6],
  },
  ultra: {
    loadRadiusChunks: 4,
    unloadRadiusChunks: 5,
    maxActiveChunks: 64,
    maxLoadsPerUpdate: 3,
    lodMeshResolutions: [32, 20, 12, 6],
  },
});

export interface LoadedChunkRecord {
  readonly key: string;
  readonly cx: number;
  readonly cz: number;
  lod: ChunkLodTier;
  distanceChunks: number;
  loadedAtStep: number;
  estimatedBytes: number;
}

export interface StreamingDelta {
  readonly toLoad: ReadonlyArray<{ readonly key: string; readonly cx: number; readonly cz: number; readonly lod: ChunkLodTier }>;
  readonly toUpdateLod: ReadonlyArray<{ readonly key: string; readonly cx: number; readonly cz: number; readonly lod: ChunkLodTier }>;
  readonly toUnload: ReadonlyArray<{ readonly key: string; readonly cx: number; readonly cz: number }>;
}

export interface StreamingStats {
  readonly activeChunkCount: number;
  readonly maxActiveChunks: number;
  readonly queuedCount: number;
  readonly totalLoads: number;
  readonly totalUnloads: number;
  readonly totalLodUpdates: number;
  readonly estimatedMemoryBytes: number;
  readonly centerChunkX: number;
  readonly centerChunkZ: number;
}

function estimateChunkBytes(resolution: number): number {
  const verts = (resolution + 1) * (resolution + 1);
  // pos (12) + norm (12) + color (12) + uv (8) + indices (~24)
  return verts * 68;
}

export function selectLodForDistance(distChunks: number): ChunkLodTier {
  if (distChunks <= 1.45) return 0;
  if (distChunks <= 2.45) return 1;
  if (distChunks <= 3.45) return 2;
  return 3;
}

export class ChunkStreamingManager {
  private readonly worldCfg: OpenWorldConfig;
  private budget: StreamingBudgetConfig;
  private readonly loaded = new Map<string, LoadedChunkRecord>();
  private stepCount = 0;
  private totalLoads = 0;
  private totalUnloads = 0;
  private totalLodUpdates = 0;
  private lastCenterX = 0;
  private lastCenterZ = 0;
  private queuedCount = 0;

  constructor(
    budget: StreamingBudgetConfig = STREAMING_BUDGET_BY_QUALITY.high,
    worldCfg: OpenWorldConfig = OPEN_WORLD_CONFIG,
  ) {
    this.budget = budget;
    this.worldCfg = worldCfg;
  }

  public setBudget(budget: StreamingBudgetConfig): void {
    this.budget = budget;
  }

  public getBudget(): StreamingBudgetConfig {
    return this.budget;
  }

  public getLoadedChunks(): ReadonlyArray<LoadedChunkRecord> {
    return [...this.loaded.values()];
  }

  public hasChunk(cx: number, cz: number): boolean {
    return this.loaded.has(chunkKey(cx, cz));
  }

  /**
   * Computes deterministic streaming delta centered on player position (+ light
   * velocity lookahead). Does NOT touch Babylon.js or the physics worker directly.
   */
  public update(playerX: number, playerZ: number, velX = 0, velZ = 0): StreamingDelta {
    this.stepCount += 1;
    // Clamp gentle lookahead to at most 1 chunk ahead
    const lookX = playerX + Math.max(-180, Math.min(180, velX * 2.5));
    const lookZ = playerZ + Math.max(-180, Math.min(180, velZ * 2.5));
    const center = worldToChunkCoord(lookX, lookZ, this.worldCfg);
    const vehicleChunk = worldToChunkCoord(playerX, playerZ, this.worldCfg);
    this.lastCenterX = vehicleChunk.cx;
    this.lastCenterZ = vehicleChunk.cz;

    const toUnload: Array<{ key: string; cx: number; cz: number }> = [];
    const toUpdateLod: Array<{ key: string; cx: number; cz: number; lod: ChunkLodTier }> = [];

    // 1. Update distance & flag out-of-range chunks beyond hysteresis unload radius
    for (const rec of this.loaded.values()) {
      const dist = Math.hypot(rec.cx - vehicleChunk.cx, rec.cz - vehicleChunk.cz);
      rec.distanceChunks = dist;
      if (dist > this.budget.unloadRadiusChunks) {
        toUnload.push({ key: rec.key, cx: rec.cx, cz: rec.cz });
      } else {
        const nextLod = selectLodForDistance(dist);
        if (nextLod !== rec.lod) {
          rec.lod = nextLod;
          rec.estimatedBytes = estimateChunkBytes(this.budget.lodMeshResolutions[nextLod]);
          toUpdateLod.push({ key: rec.key, cx: rec.cx, cz: rec.cz, lod: nextLod });
          this.totalLodUpdates += 1;
        }
      }
    }

    for (const u of toUnload) {
      this.loaded.delete(u.key);
      this.totalUnloads += 1;
    }

    // 2. Collect missing chunks inside loadRadiusChunks, sorted nearest-first
    const candidates: Array<{ key: string; cx: number; cz: number; dist: number; lod: ChunkLodTier }> = [];
    const r = this.budget.loadRadiusChunks;
    for (let dz = -r; dz <= r; dz += 1) {
      for (let dx = -r; dx <= r; dx += 1) {
        const cx = center.cx + dx;
        const cz = center.cz + dz;
        if (!isValidChunkCoord(cx, cz, this.worldCfg)) continue;
        const dist = Math.hypot(cx - vehicleChunk.cx, cz - vehicleChunk.cz);
        if (dist > r + 0.5) continue;
        const key = chunkKey(cx, cz);
        if (this.loaded.has(key)) continue;
        candidates.push({ key, cx, cz, dist, lod: selectLodForDistance(dist) });
      }
    }
    candidates.sort((a, b) => a.dist - b.dist);
    this.queuedCount = candidates.length;

    // 3. Evict farthest chunks if adding would exceed active-chunk memory ceiling
    const toLoad: Array<{ key: string; cx: number; cz: number; lod: ChunkLodTier }> = [];
    const maxLoads = this.budget.maxLoadsPerUpdate;
    for (let i = 0; i < candidates.length && toLoad.length < maxLoads; i += 1) {
      if (this.loaded.size >= this.budget.maxActiveChunks) {
        // Evict farthest loaded chunk if strictly farther than candidate
        let farthest: LoadedChunkRecord | null = null;
        for (const rec of this.loaded.values()) {
          if (!farthest || rec.distanceChunks > farthest.distanceChunks) {
            farthest = rec;
          }
        }
        if (farthest && farthest.distanceChunks > candidates[i].dist + 0.25) {
          this.loaded.delete(farthest.key);
          toUnload.push({ key: farthest.key, cx: farthest.cx, cz: farthest.cz });
          this.totalUnloads += 1;
        } else {
          break;
        }
      }

      const c = candidates[i];
      this.loaded.set(c.key, {
        key: c.key,
        cx: c.cx,
        cz: c.cz,
        lod: c.lod,
        distanceChunks: c.dist,
        loadedAtStep: this.stepCount,
        estimatedBytes: estimateChunkBytes(this.budget.lodMeshResolutions[c.lod]),
      });
      toLoad.push({ key: c.key, cx: c.cx, cz: c.cz, lod: c.lod });
      this.totalLoads += 1;
    }
    this.queuedCount = Math.max(0, candidates.length - toLoad.length);

    return { toLoad, toUpdateLod, toUnload };
  }

  public getStats(): StreamingStats {
    let mem = 0;
    for (const rec of this.loaded.values()) mem += rec.estimatedBytes;
    return {
      activeChunkCount: this.loaded.size,
      maxActiveChunks: this.budget.maxActiveChunks,
      queuedCount: this.queuedCount,
      totalLoads: this.totalLoads,
      totalUnloads: this.totalUnloads,
      totalLodUpdates: this.totalLodUpdates,
      estimatedMemoryBytes: mem,
      centerChunkX: this.lastCenterX,
      centerChunkZ: this.lastCenterZ,
    };
  }

  public clear(): StreamingDelta {
    const toUnload = [...this.loaded.values()].map((r) => ({
      key: r.key,
      cx: r.cx,
      cz: r.cz,
    }));
    this.totalUnloads += toUnload.length;
    this.loaded.clear();
    this.queuedCount = 0;
    return { toLoad: [], toUpdateLod: [], toUnload };
  }
}
