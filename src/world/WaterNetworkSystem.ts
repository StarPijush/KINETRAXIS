/**
 * Phase 6.4.5 — Connected Geographical Water Network (Visual-Only).
 *
 * Pure TypeScript (zero React / Babylon.js imports).
 * Models a continuous alpine drainage basin flowing downhill from northern
 * mountain headwaters over a tiered waterfall, past the proving ground,
 * feeding the Alpine Mirror Lake, and exiting through the southern valley.
 *
 * HONEST LIMITATION:
 *   WATER_PHYSICS_MODE = 'visual-only'. No vehicle buoyancy, water drag,
 *   or hydrodynamic displacement is simulated in the 120 Hz physics worker.
 */

import { OPEN_WORLD_CONFIG, smoothstep01 } from './WorldCoordinates';

export const WATER_PHYSICS_MODE = 'visual-only' as const;

export interface WaterSamplePoint {
  readonly s: number; // arc distance from headwater (m)
  readonly x: number;
  readonly z: number;
  readonly widthM: number;
  readonly elevationM: number;
  readonly isWaterfall: boolean;
}

export interface LakeDefinition {
  readonly id: string;
  readonly label: string;
  readonly centerX: number;
  readonly centerZ: number;
  readonly radiusXM: number;
  readonly radiusZM: number;
  readonly elevationM: number;
}

export interface WaterfallDefinition {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  readonly topElevationM: number;
  readonly bottomElevationM: number;
  readonly widthM: number;
  readonly headingRad: number;
}

export interface WaterNetwork {
  readonly physicsMode: typeof WATER_PHYSICS_MODE;
  readonly riverPoints: readonly WaterSamplePoint[];
  readonly totalRiverLengthM: number;
  readonly lakes: readonly LakeDefinition[];
  readonly waterfalls: readonly WaterfallDefinition[];
  /** Evaluates closest river centerline point & distance at (x, z). */
  queryRiverDistance(wx: number, wz: number): {
    readonly distanceM: number;
    readonly halfWidthM: number;
    readonly waterElevationM: number;
    readonly normalizedProximity: number; // 1 in channel, 0 beyond bank fade
  };
  /** Evaluates lake proximity [0..1] and surface elevation. */
  queryLakeMask(wx: number, wz: number): {
    readonly mask: number;
    readonly elevationM: number;
  };
  /** Combined water surface mask [0..1] and highest local water elevation. */
  sampleWaterAt(wx: number, wz: number): {
    readonly proximity: number;
    readonly waterElevationM: number;
    readonly inChannel: boolean;
  };
}

/** Smooth continuous eastern valley river centerline (strictly east of proving ground). */
export function evaluateOpenWorldRiverCenterX(worldZ: number): number {
  const base = 365 + Math.sin(worldZ * 0.0021) * 95 + Math.cos(worldZ * 0.0042) * 32;
  // Bend east into the upper alpine headwaters in the north
  const headBend = smoothstep01((worldZ - 700) / 900) * 580;
  return base + headBend;
}

export function createWaterNetwork(
  waterLevelM = OPEN_WORLD_CONFIG.waterLevelM,
): WaterNetwork {
  const lakes: readonly LakeDefinition[] = [
    {
      id: 'lake_alpine_mirror',
      label: 'Alpine Mirror Lake',
      centerX: 525,
      centerZ: -210,
      radiusXM: 138,
      radiusZM: 112,
      elevationM: waterLevelM,
    },
    {
      id: 'pond_high_basin',
      label: 'Headwater Tarn',
      centerX: 965,
      centerZ: 1210,
      radiusXM: 72,
      radiusZM: 58,
      elevationM: 28.0,
    },
  ];

  // Build monotonic downhill river samples from z = +1880 (north headwaters) -> z = -1960 (south exit)
  const samples: WaterSamplePoint[] = [];
  const stepZ = 40;
  let arcM = 0;
  let prevX = evaluateOpenWorldRiverCenterX(1880);
  let prevZ = 1880;
  let lastElev = 36.0;

  for (let wz = 1880; wz >= -1960; wz -= stepZ) {
    const wx = evaluateOpenWorldRiverCenterX(wz);
    arcM += Math.hypot(wx - prevX, wz - prevZ);
    prevX = wx;
    prevZ = wz;

    // Monotonic drop: headwaters (+36 m) -> tarn (+28 m) -> waterfall drop -> valley floor (waterLevelM)
    let elev: number;
    let isWaterfall = false;
    if (wz > 1210) {
      const t = (wz - 1210) / (1880 - 1210);
      elev = 28.0 + t * 8.0;
    } else if (wz > 1060) {
      const t = (wz - 1060) / (1210 - 1060);
      elev = waterLevelM + 2.2 + smoothstep01(t) * (28.0 - (waterLevelM + 2.2));
      isWaterfall = true;
    } else if (wz > -210) {
      const t = (wz + 210) / (1060 + 210);
      elev = waterLevelM + t * 2.2;
    } else {
      elev = waterLevelM;
    }
    elev = Math.min(lastElev, elev);
    lastElev = elev;

    const widthM = wz > 1100 ? 18 : wz > -200 ? 34 : 42;
    samples.push({ s: arcM, x: wx, z: wz, widthM, elevationM: elev, isWaterfall });
  }

  // Locate waterfall drop from generated sample curve
  const wfTop = samples.find((p) => p.isWaterfall) ?? samples[0];
  const wfBot =
    [...samples].reverse().find((p) => p.isWaterfall) ?? samples[Math.min(10, samples.length - 1)];
  const wfHeading = Math.atan2(wfBot.x - wfTop.x, wfBot.z - wfTop.z);

  const waterfalls: readonly WaterfallDefinition[] = [
    {
      id: 'wf_north_gorge',
      x: (wfTop.x + wfBot.x) * 0.5,
      z: (wfTop.z + wfBot.z) * 0.5,
      topElevationM: wfTop.elevationM,
      bottomElevationM: wfBot.elevationM,
      widthM: 22,
      headingRad: wfHeading,
    },
  ];

  const queryRiverDistance = (wx: number, wz: number) => {
    let bestDist = Infinity;
    let bestPt = samples[0];
    for (let i = 0; i < samples.length; i += 1) {
      const p = samples[i];
      const d = Math.hypot(wx - p.x, wz - p.z);
      if (d < bestDist) {
        bestDist = d;
        bestPt = p;
      }
    }
    const halfW = bestPt.widthM * 0.5;
    const proximity = 1 - smoothstep01((bestDist - halfW) / 56);
    return {
      distanceM: bestDist,
      halfWidthM: halfW,
      waterElevationM: bestPt.elevationM,
      normalizedProximity: proximity,
    };
  };

  const queryLakeMask = (wx: number, wz: number) => {
    let bestMask = 0;
    let bestElev = waterLevelM;
    for (const lake of lakes) {
      const nx = (wx - lake.centerX) / lake.radiusXM;
      const nz = (wz - lake.centerZ) / lake.radiusZM;
      const r = Math.hypot(nx, nz);
      const mask = 1 - smoothstep01((r - 0.88) / 0.35);
      if (mask > bestMask) {
        bestMask = mask;
        bestElev = lake.elevationM;
      }
    }
    return { mask: bestMask, elevationM: bestElev };
  };

  const sampleWaterAt = (wx: number, wz: number) => {
    const r = queryRiverDistance(wx, wz);
    const l = queryLakeMask(wx, wz);
    const proximity = Math.max(r.normalizedProximity, l.mask);
    const inChannel = r.distanceM <= r.halfWidthM + 4 || l.mask > 0.72;
    const waterElevationM = l.mask >= r.normalizedProximity ? l.elevationM : r.waterElevationM;
    return { proximity, waterElevationM, inChannel };
  };

  return {
    physicsMode: WATER_PHYSICS_MODE,
    riverPoints: samples,
    totalRiverLengthM: arcM,
    lakes,
    waterfalls,
    queryRiverDistance,
    queryLakeMask,
    sampleWaterAt,
  };
}
