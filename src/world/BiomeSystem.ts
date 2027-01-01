/**
 * Phase 6.4.9 — Continuous Biome & Geographical Region System.
 *
 * Pure TypeScript (zero React / Babylon.js imports).
 * Computes smoothly blended region weights (summing strictly to 1.0) from
 * elevation, slope, moisture, river proximity, and settlement proximity so
 * terrain color, vegetation density, fog bias, and surface profiles never exhibit
 * abrupt hard-edged boundaries.
 */

import { smoothstep01 } from './WorldCoordinates';

export type BiomeId =
  | 'alpine_mountain'
  | 'rocky_highland'
  | 'river_valley'
  | 'grassland'
  | 'forested'
  | 'snow_peak'
  | 'dry_mountain'
  | 'settlement';

export interface BiomeDefinition {
  readonly id: BiomeId;
  readonly label: string;
  /** Linear RGB terrain vertex color tint [0..1]. */
  readonly terrainTint: readonly [number, number, number];
  /** Relative tree/conifer spawn density [0..1]. */
  readonly treeDensity: number;
  /** Relative shrub/bush spawn density [0..1]. */
  readonly shrubDensity: number;
  /** Relative rock/boulder spawn density [0..1]. */
  readonly rockDensity: number;
  /** Relative fog multiplier for atmospheric region mood. */
  readonly fogScale: number;
}

export const BIOME_DEFINITIONS: Readonly<Record<BiomeId, BiomeDefinition>> = Object.freeze({
  alpine_mountain: {
    id: 'alpine_mountain',
    label: 'Alpine Mountains',
    terrainTint: [0.46, 0.49, 0.46],
    treeDensity: 0.25,
    shrubDensity: 0.35,
    rockDensity: 0.78,
    fogScale: 1.15,
  },
  rocky_highland: {
    id: 'rocky_highland',
    label: 'Rocky Highlands',
    terrainTint: [0.49, 0.46, 0.43],
    treeDensity: 0.08,
    shrubDensity: 0.22,
    rockDensity: 0.92,
    fogScale: 1.05,
  },
  river_valley: {
    id: 'river_valley',
    label: 'River Valley',
    terrainTint: [0.27, 0.41, 0.24],
    treeDensity: 0.62,
    shrubDensity: 0.85,
    rockDensity: 0.25,
    fogScale: 1.25,
  },
  grassland: {
    id: 'grassland',
    label: 'Grassland Basin',
    terrainTint: [0.33, 0.46, 0.25],
    treeDensity: 0.16,
    shrubDensity: 0.48,
    rockDensity: 0.14,
    fogScale: 0.95,
  },
  forested: {
    id: 'forested',
    label: 'Conifer Forest',
    terrainTint: [0.21, 0.34, 0.19],
    treeDensity: 0.95,
    shrubDensity: 0.72,
    rockDensity: 0.28,
    fogScale: 1.08,
  },
  snow_peak: {
    id: 'snow_peak',
    label: 'Snow Peaks',
    terrainTint: [0.86, 0.9, 0.95],
    treeDensity: 0.0,
    shrubDensity: 0.0,
    rockDensity: 0.32,
    fogScale: 1.3,
  },
  dry_mountain: {
    id: 'dry_mountain',
    label: 'Dry Mountain Ridge',
    terrainTint: [0.56, 0.46, 0.34],
    treeDensity: 0.06,
    shrubDensity: 0.24,
    rockDensity: 0.7,
    fogScale: 0.88,
  },
  settlement: {
    id: 'settlement',
    label: 'Settlement',
    terrainTint: [0.44, 0.43, 0.4],
    treeDensity: 0.04,
    shrubDensity: 0.12,
    rockDensity: 0.02,
    fogScale: 0.92,
  },
});

export const ALL_BIOME_IDS: readonly BiomeId[] = Object.keys(BIOME_DEFINITIONS) as BiomeId[];

export interface BiomeSampleInput {
  readonly elevationM: number;
  /** Surface normal slope metric = 1 - normalY (0 = flat, ~1 = vertical cliff). */
  readonly slope: number;
  /** Normalized moisture [0..1]. */
  readonly moisture: number;
  /** Normalized river/lake proximity [0..1] (1 = shoreline/channel). */
  readonly riverProximity: number;
  /** Normalized settlement proximity [0..1] (1 = inside village). */
  readonly settlementProximity: number;
  /** Max world elevation for normalization (m). */
  readonly maxElevationM: number;
}

export interface BiomeSample {
  readonly dominant: BiomeId;
  readonly weights: Readonly<Record<BiomeId, number>>;
  readonly tintR: number;
  readonly tintG: number;
  readonly tintB: number;
  readonly treeDensity: number;
  readonly shrubDensity: number;
  readonly rockDensity: number;
  readonly fogScale: number;
}

export function evaluateBiome(input: BiomeSampleInput): BiomeSample {
  const elevNorm = Math.max(0, Math.min(1.2, input.elevationM / Math.max(1, input.maxElevationM)));
  const slope = Math.max(0, Math.min(1, input.slope));
  const moist = Math.max(0, Math.min(1, input.moisture));
  const river = Math.max(0, Math.min(1, input.riverProximity));
  const settle = Math.max(0, Math.min(1, input.settlementProximity));

  // Raw smooth ecological suitability weights
  const wSnow = smoothstep01((elevNorm - 0.56) / 0.24) * smoothstep01((0.36 - slope) / 0.22);
  const wRocky = smoothstep01((slope - 0.18) / 0.22) * (0.55 + 0.45 * elevNorm);
  const wDry =
    smoothstep01((elevNorm - 0.22) / 0.28) *
    smoothstep01((0.46 - moist) / 0.3) *
    (1 - wSnow * 0.8);
  const wAlpine =
    smoothstep01((elevNorm - 0.3) / 0.25) *
    smoothstep01((0.72 - elevNorm) / 0.22) *
    (0.45 + 0.55 * moist);
  const wRiver = river * smoothstep01((0.28 - elevNorm) / 0.24);
  const wForest =
    smoothstep01((moist - 0.36) / 0.34) *
    smoothstep01((0.5 - elevNorm) / 0.26) *
    smoothstep01((0.28 - slope) / 0.16);
  const wGrass =
    Math.max(0.05, smoothstep01((0.34 - elevNorm) / 0.24) * smoothstep01((0.22 - slope) / 0.16)) *
    (1 - wForest * 0.55);
  const wSettle = settle * 2.2;

  const raw: Record<BiomeId, number> = {
    alpine_mountain: wAlpine,
    rocky_highland: wRocky,
    river_valley: wRiver,
    grassland: wGrass,
    forested: wForest,
    snow_peak: wSnow,
    dry_mountain: wDry,
    settlement: wSettle,
  };

  let sum = 0;
  let dominant: BiomeId = 'grassland';
  let best = -1;
  for (const id of ALL_BIOME_IDS) {
    const v = raw[id];
    sum += v;
    if (v > best) {
      best = v;
      dominant = id;
    }
  }
  const invSum = sum > 1e-6 ? 1 / sum : 1;

  const weights: Record<BiomeId, number> = {
    alpine_mountain: raw.alpine_mountain * invSum,
    rocky_highland: raw.rocky_highland * invSum,
    river_valley: raw.river_valley * invSum,
    grassland: raw.grassland * invSum,
    forested: raw.forested * invSum,
    snow_peak: raw.snow_peak * invSum,
    dry_mountain: raw.dry_mountain * invSum,
    settlement: raw.settlement * invSum,
  };

  let tintR = 0;
  let tintG = 0;
  let tintB = 0;
  let treeDensity = 0;
  let shrubDensity = 0;
  let rockDensity = 0;
  let fogScale = 0;

  for (const id of ALL_BIOME_IDS) {
    const w = weights[id];
    const def = BIOME_DEFINITIONS[id];
    tintR += def.terrainTint[0] * w;
    tintG += def.terrainTint[1] * w;
    tintB += def.terrainTint[2] * w;
    treeDensity += def.treeDensity * w;
    shrubDensity += def.shrubDensity * w;
    rockDensity += def.rockDensity * w;
    fogScale += def.fogScale * w;
  }

  return {
    dominant,
    weights,
    tintR,
    tintG,
    tintB,
    treeDensity,
    shrubDensity,
    rockDensity,
    fogScale,
  };
}
