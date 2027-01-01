/**
 * Phase 6.3.2 — Deterministic Procedural Terrain Generation & Natural Erosion.
 *
 * Pure TypeScript (zero React / Babylon.js imports) so it can be unit-tested
 * headlessly in Node and never touches the 120 Hz physics worker.
 *
 * Implements:
 *   - Seeded PRNG (mulberry32) for bit-reproducible terrain
 *   - Multi-octave fBm + ridged multifractal mountain/valley base relief
 *   - Particle-based hydraulic erosion (inertia, capacity, erosion/deposition)
 *   - Thermal talus-angle erosion for natural cliff scree slopes
 *   - Deterministic river channel carving & lake basin shaping
 *   - Smooth road-corridor & proving-ground clearance flattening so surrounding
 *     scenery blends seamlessly around y = 0 without obstructing physics
 *   - Slope & elevation material splat weights (grass, soil, rock, snow, sand)
 *
 * PROVENANCE:
 *   - Noise synthesis, hydraulic/thermal erosion, and splat blending are
 *     `APPROXIMATED` procedural terrain algorithms.
 *   - Visual backdrop only: never alters the authoritative `TerrainField`.
 */

export interface TerrainErosionConfig {
  readonly seed: number;
  /** Grid cells along X and Z (total vertices = (resolution + 1)^2). */
  readonly resolution: number;
  /** Total square world span in meters (centered on origin). */
  readonly worldSizeM: number;
  /** Maximum surrounding mountain peak height (m). */
  readonly maxPeakHeightM: number;
  /** Radius around origin kept flat for proving ground & endless road corridor (m). */
  readonly flatCenterHalfExtentM: number;
  /** Smooth ramp width blending flat apron into foothills (m). */
  readonly blendWidthM: number;
  /** Half-width around x = 0 endless road corridor kept clear of mountains (m). */
  readonly corridorHalfWidthM: number;
  /** Hydraulic droplet count (preprocessed once at scene init). */
  readonly hydraulicIterations: number;
  /** Thermal talus relaxation passes. */
  readonly thermalIterations: number;
  /** Water level height (m) for scenic river & alpine lake. */
  readonly waterLevelM: number;
}

export const DEFAULT_TERRAIN_EROSION_CONFIG: TerrainErosionConfig = {
  seed: 6302027,
  resolution: 96,
  worldSizeM: 1800,
  maxPeakHeightM: 145,
  flatCenterHalfExtentM: 285,
  blendWidthM: 150,
  corridorHalfWidthM: 34,
  hydraulicIterations: 1800,
  thermalIterations: 6,
  waterLevelM: -2.4,
};

export interface SplatWeights {
  grass: number;
  soil: number;
  rock: number;
  snow: number;
  sand: number;
}

export interface TerrainErosionStats {
  readonly seed: number;
  readonly resolution: number;
  readonly vertexCount: number;
  readonly minHeightM: number;
  readonly maxHeightM: number;
  readonly avgSlope: number;
  readonly totalErodedVolume: number;
  readonly totalDepositedVolume: number;
  readonly riverVertexCount: number;
  readonly generationTimeMs: number;
}

export interface ErodedTerrainField {
  readonly config: TerrainErosionConfig;
  readonly gridSize: number; // resolution + 1
  readonly cellSizeM: number;
  readonly halfWorldM: number;
  readonly heights: Float32Array;
  /** Normals in Babylon.js Y-up space (nx, ny, nz). */
  readonly normals: Float32Array;
  /** Material blend weights packed as RGBA+S (5 floats per vertex: grass, soil, rock, snow, sand). */
  readonly splat: Float32Array;
  /** River/lake mask [0..1] per vertex. */
  readonly riverMask: Float32Array;
  /** Accumulated sediment per vertex (>= 0). */
  readonly sediment: Float32Array;
  readonly stats: TerrainErosionStats;
  sampleHeightM(worldX: number, worldZ: number): number;
  sampleNormalInto(worldX: number, worldZ: number, out: { x: number; y: number; z: number }): void;
  sampleSplatInto(worldX: number, worldZ: number, out: SplatWeights): void;
  sampleRiverMask(worldX: number, worldZ: number): number;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function smoothstep01(t: number): number {
  const c = t <= 0 ? 0 : t >= 1 ? 1 : t;
  return c * c * (3 - 2 * c);
}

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
    sum += amp * valueNoise2D(x * freq, z * freq, seed + i * 97);
    norm += amp;
    amp *= 0.5;
    freq *= 2.04;
  }
  return norm > 0 ? sum / norm : 0;
}

function ridged2D(x: number, z: number, seed: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i += 1) {
    const n = valueNoise2D(x * freq, z * freq, seed + 1013 + i * 131);
    const ridge = 1 - Math.abs(n * 2 - 1);
    sum += amp * ridge * ridge;
    norm += amp;
    amp *= 0.5;
    freq *= 2.08;
  }
  return norm > 0 ? sum / norm : 0;
}

/**
 * Parametric scenic river centerline Z -> X along the eastern valley flank
 * (strictly outside the flat KXPG-01 proving ground so water never floods roads).
 */
export function evaluateRiverCenterX(worldZ: number): number {
  return 345 + Math.sin(worldZ * 0.0046) * 48 + Math.cos(worldZ * 0.0091) * 18;
}

/**
 * Distance-based clearance mask [0..1]: 0 inside the flat proving ground and
 * endless road corridor, smoothly ramping to 1 in the surrounding mountain ring.
 */
function computeMountainClearanceMask(
  worldX: number,
  worldZ: number,
  cfg: TerrainErosionConfig,
): number {
  // Square proving-ground apron clearance
  const boxDistX = Math.max(0, Math.abs(worldX) - cfg.flatCenterHalfExtentM);
  const boxDistZ = Math.max(0, Math.abs(worldZ) - cfg.flatCenterHalfExtentM);
  const distFromPad = Math.hypot(boxDistX, boxDistZ);
  const padMask = smoothstep01(distFromPad / Math.max(1, cfg.blendWidthM));

  // Endless N-S road corridor along x = 0 stays completely flat & unobstructed
  const corridorDist = Math.max(0, Math.abs(worldX) - cfg.corridorHalfWidthM);
  const corridorMask = smoothstep01(corridorDist / 90);

  return padMask * corridorMask;
}

/**
 * Generates a deterministic eroded surrounding terrain heightfield with natural
 * mountain ridges, valleys, river channels, sediment deposition, normals, and
 * slope-based PBR splat weights.
 */
export function generateErodedTerrain(
  overrides?: Partial<TerrainErosionConfig>,
): ErodedTerrainField {
  const tStart =
    typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now();

  const cfg: TerrainErosionConfig = { ...DEFAULT_TERRAIN_EROSION_CONFIG, ...overrides };
  const n = Math.max(16, Math.floor(cfg.resolution));
  const gridSize = n + 1;
  const vertCount = gridSize * gridSize;
  const cellSizeM = cfg.worldSizeM / n;
  const halfWorldM = cfg.worldSizeM * 0.5;

  const heights = new Float32Array(vertCount);
  const normals = new Float32Array(vertCount * 3);
  const splat = new Float32Array(vertCount * 5);
  const riverMask = new Float32Array(vertCount);
  const sediment = new Float32Array(vertCount);
  const clearanceMask = new Float32Array(vertCount);

  // 1. Base multi-octave mountain/valley relief + river valley carving
  const lakeCenterX = 435;
  const lakeCenterZ = -210;
  for (let iz = 0; iz < gridSize; iz += 1) {
    const wz = -halfWorldM + iz * cellSizeM;
    const riverX = evaluateRiverCenterX(wz);
    for (let ix = 0; ix < gridSize; ix += 1) {
      const wx = -halfWorldM + ix * cellSizeM;
      const idx = iz * gridSize + ix;

      const cMask = computeMountainClearanceMask(wx, wz, cfg);
      clearanceMask[idx] = cMask;

      const baseLow = fbm2D(wx * 0.0018, wz * 0.0018, cfg.seed, 5);
      const ridge = ridged2D(wx * 0.0024, wz * 0.0024, cfg.seed + 71, 4);
      const detail = (fbm2D(wx * 0.009, wz * 0.009, cfg.seed + 313, 3) - 0.5) * 0.14;

      // Natural foothills rising into dramatic distant alpine ridges
      const radialNorm = Math.min(1.2, Math.hypot(wx, wz) / (halfWorldM * 0.92));
      const amphitheater = smoothstep01(radialNorm);
      let h = (baseLow * 0.42 + ridge * 0.58 + detail) * cfg.maxPeakHeightM * (0.35 + 0.65 * amphitheater);

      // Gentle depression near scenic river channel & alpine pond/lake
      const riverDist = Math.abs(wx - riverX);
      const riverWidth = 24;
      const rCarve = 1 - smoothstep01(riverDist / (riverWidth * 2.2));
      const lakeDist = Math.hypot(wx - lakeCenterX, wz - lakeCenterZ);
      const lCarve = 1 - smoothstep01(lakeDist / 120);
      const waterCarve = Math.max(rCarve, lCarve);

      if (waterCarve > 0 && cMask > 0.02) {
        const channelFloor = cfg.waterLevelM - 4.2 * waterCarve;
        h = h * (1 - waterCarve * 0.92) + channelFloor * (waterCarve * 0.92);
        riverMask[idx] = Math.max(riverMask[idx], waterCarve);
      }

      // Blend cleanly to flat proving ground y = -0.02 (just under paved slabs)
      heights[idx] = cMask <= 1e-4 ? -0.02 : -0.02 + (h + 0.02) * cMask;
    }
  }

  // 2. Particle-based hydraulic erosion (deterministic droplets, strictly outside flat apron)
  const rand = mulberry32(cfg.seed ^ 0x9e3779b9);
  let totalErodedVolume = 0;
  let totalDepositedVolume = 0;
  const maxSteps = 28;
  const inertia = 0.25;
  const sedimentCapacityFactor = 4.0;
  const minCapacity = 0.01;
  const erodeSpeed = 0.22;
  const depositSpeed = 0.22;
  const evaporateSpeed = 0.04;
  const gravity = 4.0;

  for (let d = 0; d < cfg.hydraulicIterations; d += 1) {
    let px = 1 + rand() * (n - 2);
    let pz = 1 + rand() * (n - 2);
    let dirX = 0;
    let dirZ = 0;
    let speed = 1.0;
    let water = 1.0;
    let carry = 0;

    for (let step = 0; step < maxSteps; step += 1) {
      const ix = Math.floor(px);
      const iz = Math.floor(pz);
      if (ix <= 1 || ix >= n - 1 || iz <= 1 || iz >= n - 1) break;
      const idx = iz * gridSize + ix;
      if (clearanceMask[idx] < 0.25) break;

      const fx = px - ix;
      const fz = pz - iz;
      const h00 = heights[idx];
      const h10 = heights[idx + 1];
      const h01 = heights[idx + gridSize];
      const h11 = heights[idx + gridSize + 1];

      const gx = (h10 - h00) * (1 - fz) + (h11 - h01) * fz;
      const gz = (h01 - h00) * (1 - fx) + (h11 - h10) * fx;
      const hHere = h00 * (1 - fx) * (1 - fz) + h10 * fx * (1 - fz) + h01 * (1 - fx) * fz + h11 * fx * fz;

      dirX = dirX * inertia - gx * (1 - inertia);
      dirZ = dirZ * inertia - gz * (1 - inertia);
      const len = Math.hypot(dirX, dirZ);
      if (len < 1e-6) break;
      dirX /= len;
      dirZ /= len;

      const nx = px + dirX;
      const nz = pz + dirZ;
      if (nx <= 1 || nx >= n - 1 || nz <= 1 || nz >= n - 1) break;

      const nix = Math.floor(nx);
      const niz = Math.floor(nz);
      const nidx = niz * gridSize + nix;
      if (clearanceMask[nidx] < 0.15) break;
      const nfx = nx - nix;
      const nfz = nz - niz;
      const hNext =
        heights[nidx] * (1 - nfx) * (1 - nfz) +
        heights[nidx + 1] * nfx * (1 - nfz) +
        heights[nidx + gridSize] * (1 - nfx) * nfz +
        heights[nidx + gridSize + 1] * nfx * nfz;

      const dH = hNext - hHere;
      const capacity = Math.max(-dH * speed * water * sedimentCapacityFactor, minCapacity);

      if (carry > capacity || dH > 0) {
        const deposit = dH > 0 ? Math.min(dH, carry) : (carry - capacity) * depositSpeed;
        const clampedDep = Math.min(2.0, deposit) * clearanceMask[idx];
        carry -= clampedDep;
        heights[idx] += clampedDep * 0.5;
        heights[idx + 1] += clampedDep * 0.16;
        heights[idx + gridSize] += clampedDep * 0.17;
        heights[idx + gridSize + 1] += clampedDep * 0.17;
        sediment[idx] += clampedDep;
        totalDepositedVolume += clampedDep;
      } else {
        const erode = Math.min(2.0, (capacity - carry) * erodeSpeed, -dH) * clearanceMask[idx];
        heights[idx] -= erode * 0.65;
        heights[idx + 1] -= erode * 0.11;
        heights[idx + gridSize] -= erode * 0.12;
        heights[idx + gridSize + 1] -= erode * 0.12;
        carry += erode;
        totalErodedVolume += erode;
      }

      // Downhill (dH < 0) accelerates the droplet; uphill (dH > 0) decelerates it.
      speed = Math.min(8.0, Math.sqrt(Math.max(0.05, speed * speed - dH * gravity)));
      water *= 1 - evaporateSpeed;
      px = nx;
      pz = nz;
      if (water < 0.05) break;
    }
  }

  // 3. Thermal erosion (talus-angle relaxation for realistic scree & cliff ledges)
  const talusM = cellSizeM * 0.55;
  for (let pass = 0; pass < cfg.thermalIterations; pass += 1) {
    for (let iz = 1; iz < n; iz += 1) {
      for (let ix = 1; ix < n; ix += 1) {
        const idx = iz * gridSize + ix;
        if (clearanceMask[idx] < 0.2) continue;
        const h = heights[idx];
        let maxDiff = 0;
        let lowIdx = -1;
        const neighbors = [idx - 1, idx + 1, idx - gridSize, idx + gridSize];
        for (let k = 0; k < 4; k += 1) {
          const ni = neighbors[k];
          if (clearanceMask[ni] < 0.2) continue;
          const diff = h - heights[ni];
          if (diff > maxDiff) {
            maxDiff = diff;
            lowIdx = ni;
          }
        }
        if (lowIdx >= 0 && maxDiff > talusM) {
          const transfer = 0.28 * (maxDiff - talusM);
          heights[idx] -= transfer;
          heights[lowIdx] += transfer;
          sediment[lowIdx] += transfer * 0.5;
        }
      }
    }
  }

  // Re-enforce exact clearance flat floor on proving ground & corridor
  for (let i = 0; i < vertCount; i += 1) {
    if (clearanceMask[i] <= 1e-4) {
      heights[i] = -0.02;
    }
  }

  // 4. Compute exact normals, slope-based splat weights, and summary stats
  let minHeightM = Infinity;
  let maxHeightM = -Infinity;
  let slopeSum = 0;
  let riverVertexCount = 0;

  for (let iz = 0; iz < gridSize; iz += 1) {
    for (let ix = 0; ix < gridSize; ix += 1) {
      const idx = iz * gridSize + ix;
      const h = heights[idx];
      if (h < minHeightM) minHeightM = h;
      if (h > maxHeightM) maxHeightM = h;

      const ixL = Math.max(0, ix - 1);
      const ixR = Math.min(n, ix + 1);
      const izD = Math.max(0, iz - 1);
      const izU = Math.min(n, iz + 1);

      const hL = heights[iz * gridSize + ixL];
      const hR = heights[iz * gridSize + ixR];
      const hD = heights[izD * gridSize + ix];
      const hU = heights[izU * gridSize + ix];

      const dhdx = (hR - hL) / ((ixR - ixL) * cellSizeM);
      const dhdz = (hU - hD) / ((izU - izD) * cellSizeM);
      const invLen = 1 / Math.hypot(-dhdx, 1, -dhdz);
      const nx = -dhdx * invLen;
      const ny = invLen;
      const nz = -dhdz * invLen;

      normals[idx * 3] = nx;
      normals[idx * 3 + 1] = ny;
      normals[idx * 3 + 2] = nz;

      const slope = 1 - ny; // 0 = flat, ~1 = vertical cliff
      slopeSum += slope;

      if (riverMask[idx] > 0.25 && h <= cfg.waterLevelM + 1.2) {
        riverVertexCount += 1;
      }

      // Slope + elevation + shoreline + sediment splat weights
      const nearShore = smoothstep01(1 - Math.abs(h - cfg.waterLevelM) / 5.5);
      const snowW = smoothstep01((h - cfg.maxPeakHeightM * 0.56) / 28) * smoothstep01((ny - 0.62) / 0.28);
      const rockW = smoothstep01((slope - 0.14) / 0.24) + smoothstep01((h - cfg.maxPeakHeightM * 0.62) / 36) * 0.5;
      const sandW = nearShore * 0.9 + Math.min(0.6, riverMask[idx] * 0.7);
      const soilW = Math.min(0.75, sediment[idx] * 1.1) + smoothstep01((slope - 0.08) / 0.16) * 0.35;
      const grassW = Math.max(0.05, (1 - Math.min(1, rockW)) * (1 - snowW) * (1 - sandW * 0.8));

      const total = Math.max(1e-5, grassW + soilW + rockW + snowW + sandW);
      const o = idx * 5;
      splat[o] = grassW / total;
      splat[o + 1] = soilW / total;
      splat[o + 2] = rockW / total;
      splat[o + 3] = snowW / total;
      splat[o + 4] = sandW / total;
    }
  }

  const tEnd =
    typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now();

  const sampleHeightM = (worldX: number, worldZ: number): number => {
    const gx = (worldX + halfWorldM) / cellSizeM;
    const gz = (worldZ + halfWorldM) / cellSizeM;
    if (gx <= 0 || gx >= n || gz <= 0 || gz >= n) return -0.02;
    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    const fx = gx - ix;
    const fz = gz - iz;
    const idx = iz * gridSize + ix;
    const h00 = heights[idx];
    const h10 = heights[idx + 1];
    const h01 = heights[idx + gridSize];
    const h11 = heights[idx + gridSize + 1];
    return h00 * (1 - fx) * (1 - fz) + h10 * fx * (1 - fz) + h01 * (1 - fx) * fz + h11 * fx * fz;
  };

  const sampleNormalInto = (
    worldX: number,
    worldZ: number,
    out: { x: number; y: number; z: number },
  ): void => {
    const gx = Math.max(0, Math.min(n, Math.round((worldX + halfWorldM) / cellSizeM)));
    const gz = Math.max(0, Math.min(n, Math.round((worldZ + halfWorldM) / cellSizeM)));
    const o = (gz * gridSize + gx) * 3;
    out.x = normals[o];
    out.y = normals[o + 1];
    out.z = normals[o + 2];
  };

  const sampleSplatInto = (worldX: number, worldZ: number, out: SplatWeights): void => {
    const gx = Math.max(0, Math.min(n, Math.round((worldX + halfWorldM) / cellSizeM)));
    const gz = Math.max(0, Math.min(n, Math.round((worldZ + halfWorldM) / cellSizeM)));
    const o = (gz * gridSize + gx) * 5;
    out.grass = splat[o];
    out.soil = splat[o + 1];
    out.rock = splat[o + 2];
    out.snow = splat[o + 3];
    out.sand = splat[o + 4];
  };

  const sampleRiverMask = (worldX: number, worldZ: number): number => {
    const gx = Math.max(0, Math.min(n, Math.round((worldX + halfWorldM) / cellSizeM)));
    const gz = Math.max(0, Math.min(n, Math.round((worldZ + halfWorldM) / cellSizeM)));
    return riverMask[gz * gridSize + gx];
  };

  return {
    config: cfg,
    gridSize,
    cellSizeM,
    halfWorldM,
    heights,
    normals,
    splat,
    riverMask,
    sediment,
    stats: {
      seed: cfg.seed,
      resolution: n,
      vertexCount: vertCount,
      minHeightM,
      maxHeightM,
      avgSlope: slopeSum / vertCount,
      totalErodedVolume,
      totalDepositedVolume,
      riverVertexCount,
      generationTimeMs: tEnd - tStart,
    },
    sampleHeightM,
    sampleNormalInto,
    sampleSplatInto,
    sampleRiverMask,
  };
}
