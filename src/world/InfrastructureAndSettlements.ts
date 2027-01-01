/**
 * Phases 6.4.6, 6.4.7 & 6.4.8 — Procedural Bridges, Tunnels, Roadside
 * Infrastructure, Settlements & Biome-Filtered Vegetation Distribution.
 *
 * Pure TypeScript (zero React / Babylon.js imports).
 * All specs are deterministic, respect road/water/building clearances, and
 * expose exact bounding footprints for exclusion checks and rendering LOD.
 */

import type { RoadNetworkSystem, RoadEdge } from './RoadNetworkSystem';
import type { WaterNetwork } from './WaterNetworkSystem';
import {
  chunkToWorldBounds,
  createSeededRandom,
  isInsideProvingGround,
} from './WorldCoordinates';

export type BuildingKind =
  | 'house'
  | 'shop'
  | 'workshop'
  | 'fuel_station'
  | 'garage'
  | 'service_booth'
  | 'parking_lot';

export interface BuildingPlacement {
  readonly id: string;
  readonly settlementId: string;
  readonly kind: BuildingKind;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly widthM: number;
  readonly depthM: number;
  readonly heightM: number;
  readonly yawRad: number;
  readonly hasLitWindows: boolean;
}

export interface SettlementDefinition {
  readonly id: string;
  readonly name: string;
  readonly centerX: number;
  readonly centerZ: number;
  readonly baseElevationM: number;
  readonly radiusM: number;
  readonly buildings: readonly BuildingPlacement[];
}

export interface BridgeSpec {
  readonly id: string;
  readonly edgeId: string;
  readonly style: 'concrete_arch' | 'steel_girder';
  readonly startX: number;
  readonly startY: number;
  readonly startZ: number;
  readonly endX: number;
  readonly endY: number;
  readonly endZ: number;
  readonly deckWidthM: number;
  readonly lengthM: number;
  readonly piers: readonly { readonly x: number; readonly z: number; readonly topY: number; readonly bottomY: number }[];
  readonly deckSamples: readonly { readonly x: number; readonly y: number; readonly z: number; readonly nx: number; readonly nz: number; readonly halfW: number }[];
  readonly physicsNote: 'deck-heightfield-integrated';
}

export interface TunnelSpec {
  readonly id: string;
  readonly edgeId: string;
  readonly clearWidthM: number;
  readonly clearHeightM: number;
  readonly lengthM: number;
  readonly samples: readonly {
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly tx: number;
    readonly tz: number;
    readonly nx: number;
    readonly nz: number;
  }[];
  readonly lightPositions: readonly { readonly x: number; readonly y: number; readonly z: number }[];
  readonly physicsNote: 'visual-shell-only-road-deck-drivable';
}

export interface RoadsidePropSpec {
  readonly kind: 'guardrail_post' | 'streetlight' | 'mile_marker' | 'road_sign' | 'utility_pole';
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yawRad: number;
}

export interface VegetationInstanceSpec {
  readonly kind: 'conifer' | 'shrub' | 'rock';
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly scale: number;
  readonly yawRad: number;
  readonly variant: number;
}

function buildSettlements(): SettlementDefinition[] {
  const mkBuilding = (
    settlementId: string,
    id: string,
    kind: BuildingKind,
    x: number,
    y: number,
    z: number,
    widthM: number,
    depthM: number,
    heightM: number,
    yawRad: number,
    hasLitWindows = true,
  ): BuildingPlacement => ({
    id,
    settlementId,
    kind,
    x,
    y,
    z,
    widthM,
    depthM,
    heightM,
    yawRad,
    hasLitWindows,
  });

  // 1. Pinebrook Village (Main settlement near landmark I: 820, 14, -480)
  const pvX = 820;
  const pvZ = -480;
  const pvY = 14;
  const pinebrookBuildings: BuildingPlacement[] = [
    mkBuilding('pinebrook', 'pv_fuel', 'fuel_station', pvX + 36, pvY, pvZ + 26, 18, 12, 5.4, 0.15, true),
    mkBuilding('pinebrook', 'pv_parking', 'parking_lot', pvX + 38, pvY, pvZ + 2, 22, 16, 0.08, 0.15, false),
    mkBuilding('pinebrook', 'pv_garage', 'garage', pvX + 42, pvY, pvZ - 26, 20, 14, 6.2, 0.15, true),
    mkBuilding('pinebrook', 'pv_workshop', 'workshop', pvX - 38, pvY, pvZ + 24, 18, 13, 5.8, -0.25, true),
    mkBuilding('pinebrook', 'pv_shop_1', 'shop', pvX - 40, pvY, pvZ - 8, 14, 11, 5.2, -0.1, true),
    mkBuilding('pinebrook', 'pv_shop_2', 'shop', pvX + 68, pvY, pvZ + 18, 13, 10, 4.9, 0.2, true),
    mkBuilding('pinebrook', 'pv_house_1', 'house', pvX + 74, pvY, pvZ - 14, 11, 9, 4.6, 0.1, true),
    mkBuilding('pinebrook', 'pv_house_2', 'house', pvX + 78, pvY, pvZ - 42, 12, 9.5, 4.8, 0.18, true),
    mkBuilding('pinebrook', 'pv_house_3', 'house', pvX - 68, pvY, pvZ + 14, 11, 9, 4.5, -0.2, true),
    mkBuilding('pinebrook', 'pv_house_4', 'house', pvX - 72, pvY, pvZ - 24, 12, 9.5, 4.7, -0.12, true),
    mkBuilding('pinebrook', 'pv_house_5', 'house', pvX - 44, pvY, pvZ - 44, 11, 8.8, 4.4, 0.05, true),
    mkBuilding('pinebrook', 'pv_house_6', 'house', pvX + 12, pvY, pvZ - 64, 12, 9, 4.8, 0.0, true),
  ];

  // 2. Summit Viewpoint & Overlook Service Area (Landmark N: -1240, 146, 840)
  const svX = -1240;
  const svZ = 840;
  const svY = 146;
  const summitBuildings: BuildingPlacement[] = [
    mkBuilding('summit_overlook', 'sv_parking', 'parking_lot', svX - 32, svY, svZ + 6, 26, 18, 0.08, 0.4, false),
    mkBuilding('summit_overlook', 'sv_booth', 'service_booth', svX - 34, svY, svZ + 26, 9, 7, 3.8, 0.4, true),
    mkBuilding('summit_overlook', 'sv_shop', 'shop', svX - 46, svY, svZ - 14, 13, 10, 4.6, 0.4, true),
  ];

  // 3. Lakeview Outpost & Rest Area (Landmark M: 520, 4, -20)
  const lvX = 520;
  const lvZ = -20;
  const lvY = 4;
  const lakeviewBuildings: BuildingPlacement[] = [
    mkBuilding('lakeview', 'lv_parking', 'parking_lot', lvX - 32, lvY, lvZ + 24, 22, 14, 0.08, -0.35, false),
    mkBuilding('lakeview', 'lv_shop', 'shop', lvX - 48, lvY, lvZ + 38, 13, 9, 4.4, -0.35, true),
    mkBuilding('lakeview', 'lv_house_1', 'house', lvX - 58, lvY, lvZ + 12, 10, 8, 4.2, -0.3, true),
  ];

  return [
    {
      id: 'pinebrook',
      name: 'Pinebrook Village',
      centerX: pvX,
      centerZ: pvZ,
      baseElevationM: pvY,
      radiusM: 120,
      buildings: pinebrookBuildings,
    },
    {
      id: 'summit_overlook',
      name: 'Summit Viewpoint',
      centerX: svX,
      centerZ: svZ,
      baseElevationM: svY,
      radiusM: 76,
      buildings: summitBuildings,
    },
    {
      id: 'lakeview',
      name: 'Lakeview Rest Area',
      centerX: lvX,
      centerZ: lvZ,
      baseElevationM: lvY,
      radiusM: 78,
      buildings: lakeviewBuildings,
    },
  ];
}

function buildBridgeFromEdge(edge: RoadEdge, waterLevelM: number): BridgeSpec {
  const s = edge.samples;
  const first = s[0];
  const last = s[s.length - 1];
  const style: BridgeSpec['style'] =
    edge.id === 'edge_river_arch_bridge' ? 'concrete_arch' : 'steel_girder';

  const piers: Array<{ x: number; z: number; topY: number; bottomY: number }> = [];
  const pierStep = Math.max(4, Math.floor(s.length / 5));
  for (let i = pierStep; i < s.length - 2; i += pierStep) {
    const p = s[i];
    piers.push({ x: p.x, z: p.z, topY: p.y - 0.5, bottomY: waterLevelM - 6 });
  }

  return {
    id: `bridge_${edge.id}`,
    edgeId: edge.id,
    style,
    startX: first.x,
    startY: first.y,
    startZ: first.z,
    endX: last.x,
    endY: last.y,
    endZ: last.z,
    deckWidthM: edge.widthM + edge.shoulderWidthM * 2,
    lengthM: edge.lengthM,
    piers,
    deckSamples: s.map((p) => ({
      x: p.x,
      y: p.y,
      z: p.z,
      nx: p.nx,
      nz: p.nz,
      halfW: p.halfWidthM + p.shoulderWidthM * 0.5,
    })),
    physicsNote: 'deck-heightfield-integrated',
  };
}

function buildTunnelFromEdge(edge: RoadEdge): TunnelSpec {
  const clearWidthM = edge.widthM + 3.4;
  const clearHeightM = 6.2;
  const samples = edge.samples.map((p) => ({
    x: p.x,
    y: p.y,
    z: p.z,
    tx: p.tx,
    tz: p.tz,
    nx: p.nx,
    nz: p.nz,
  }));
  const lightPositions: Array<{ x: number; y: number; z: number }> = [];
  for (let i = 2; i < samples.length - 2; i += 4) {
    const p = samples[i];
    lightPositions.push({ x: p.x, y: p.y + clearHeightM - 0.5, z: p.z });
  }
  return {
    id: `tunnel_${edge.id}`,
    edgeId: edge.id,
    clearWidthM,
    clearHeightM,
    lengthM: edge.lengthM,
    samples,
    lightPositions,
    physicsNote: 'visual-shell-only-road-deck-drivable',
  };
}

export interface WorldInfrastructure {
  readonly settlements: readonly SettlementDefinition[];
  readonly bridges: readonly BridgeSpec[];
  readonly tunnels: readonly TunnelSpec[];
  /** Returns normalized [0..1] settlement proximity for biome tinting & flattening. */
  querySettlementProximity(wx: number, wz: number): {
    readonly proximity: number;
    readonly elevationM: number;
  };
  /** Returns true if (wx, wz) intersects any building footprint (+ margin). */
  isInsideBuilding(wx: number, wz: number, marginM?: number): boolean;
  /** Generates roadside infrastructure props for a given world chunk. */
  getRoadsidePropsForChunk(cx: number, cz: number, roadNetwork: RoadNetworkSystem): RoadsidePropSpec[];
}

export function createWorldInfrastructure(
  roadNetwork: RoadNetworkSystem,
  waterLevelM: number,
): WorldInfrastructure {
  const settlements = buildSettlements();
  const bridges: BridgeSpec[] = [];
  const tunnels: TunnelSpec[] = [];

  for (const edge of roadNetwork.edges) {
    if (edge.isBridge) bridges.push(buildBridgeFromEdge(edge, waterLevelM));
    if (edge.isTunnel) tunnels.push(buildTunnelFromEdge(edge));
  }

  const querySettlementProximity = (wx: number, wz: number) => {
    let best = 0;
    let elev = 0;
    for (const s of settlements) {
      const d = Math.hypot(wx - s.centerX, wz - s.centerZ);
      if (d > s.radiusM * 1.4) continue;
      const t = Math.max(0, Math.min(1, (d - s.radiusM * 0.55) / (s.radiusM * 0.85)));
      const p = 1 - t * t * (3 - 2 * t);
      if (p > best) {
        best = p;
        elev = s.baseElevationM;
      }
    }
    return { proximity: best, elevationM: elev };
  };

  const isInsideBuilding = (wx: number, wz: number, marginM = 2.0): boolean => {
    for (const s of settlements) {
      if (Math.hypot(wx - s.centerX, wz - s.centerZ) > s.radiusM + marginM) continue;
      for (const b of s.buildings) {
        const dx = wx - b.x;
        const dz = wz - b.z;
        const c = Math.cos(-b.yawRad);
        const sn = Math.sin(-b.yawRad);
        const lx = dx * c - dz * sn;
        const lz = dx * sn + dz * c;
        if (Math.abs(lx) <= b.widthM * 0.5 + marginM && Math.abs(lz) <= b.depthM * 0.5 + marginM) {
          return true;
        }
      }
    }
    return false;
  };

  const getRoadsidePropsForChunk = (
    cx: number,
    cz: number,
    network: RoadNetworkSystem,
  ): RoadsidePropSpec[] => {
    const b = chunkToWorldBounds(cx, cz);
    const edges = network.getEdgesInBounds(b.minX, b.minZ, b.maxX, b.maxZ);
    const props: RoadsidePropSpec[] = [];

    for (const edge of edges) {
      if (edge.id === 'edge_kxpg_spine') continue;
      for (let i = 1; i < edge.samples.length - 1; i += 2) {
        const p = edge.samples[i];
        if (p.x < b.minX || p.x > b.maxX || p.z < b.minZ || p.z > b.maxZ) continue;
        if (isInsideProvingGround(p.x, p.z, 2)) continue;
        const yaw = Math.atan2(p.tx, p.tz);
        const edgeOffset = p.halfWidthM + p.shoulderWidthM + 0.55;

        if (edge.hasGuardrails && !edge.isTunnel) {
          props.push({
            kind: 'guardrail_post',
            x: p.x + p.nx * edgeOffset,
            y: p.y,
            z: p.z + p.nz * edgeOffset,
            yawRad: yaw,
          });
          props.push({
            kind: 'guardrail_post',
            x: p.x - p.nx * edgeOffset,
            y: p.y,
            z: p.z - p.nz * edgeOffset,
            yawRad: yaw,
          });
        }

        if (i % 6 === 1 && !edge.isTunnel) {
          props.push({
            kind:
              edge.category === 'highway' || edge.category === 'village'
                ? 'streetlight'
                : 'mile_marker',
            x: p.x + p.nx * (edgeOffset + 1.0),
            y: p.y,
            z: p.z + p.nz * (edgeOffset + 1.0),
            yawRad: yaw + Math.PI,
          });
        }

        if (i % 10 === 1 && edge.category === 'highway' && !edge.isBridge && !edge.isTunnel) {
          props.push({
            kind: 'utility_pole',
            x: p.x - p.nx * (edgeOffset + 3.2),
            y: p.y,
            z: p.z - p.nz * (edgeOffset + 3.2),
            yawRad: yaw,
          });
        }

        if (i === Math.floor(edge.samples.length * 0.5) && !edge.isTunnel) {
          props.push({
            kind: 'road_sign',
            x: p.x + p.nx * (edgeOffset + 1.6),
            y: p.y,
            z: p.z + p.nz * (edgeOffset + 1.6),
            yawRad: yaw,
          });
        }
      }
    }
    return props;
  };

  return {
    settlements,
    bridges,
    tunnels,
    querySettlementProximity,
    isInsideBuilding,
    getRoadsidePropsForChunk,
  };
}

/**
 * Generates deterministic, biome-weighted vegetation & rock placements for one
 * chunk with strict exclusion zones (proving ground, roads+shoulders, rivers,
 * lakes, buildings, and steep vertical cliffs).
 */
export function generateChunkVegetationSpecs(
  cx: number,
  cz: number,
  seed: number,
  maxInstances: number,
  sampleTerrain: (wx: number, wz: number) => {
    readonly heightM: number;
    readonly normalY: number;
    readonly treeDensity: number;
    readonly shrubDensity: number;
    readonly rockDensity: number;
  },
  roadNetwork: RoadNetworkSystem,
  waterNetwork: WaterNetwork,
  infrastructure: WorldInfrastructure,
): VegetationInstanceSpec[] {
  const bounds = chunkToWorldBounds(cx, cz);
  const rand = createSeededRandom((seed ^ Math.imul(cx + 17, 73856093) ^ Math.imul(cz + 31, 19349663)) >>> 0);
  const out: VegetationInstanceSpec[] = [];
  const attempts = maxInstances * 3;

  for (let a = 0; a < attempts && out.length < maxInstances; a += 1) {
    const wx = bounds.minX + rand() * (bounds.maxX - bounds.minX);
    const wz = bounds.minZ + rand() * (bounds.maxZ - bounds.minZ);

    // 1. Proving ground exclusion
    if (isInsideProvingGround(wx, wz, 8)) continue;

    // 2. Water channel/lake exclusion
    const water = waterNetwork.sampleWaterAt(wx, wz);
    if (water.inChannel || water.proximity > 0.78) continue;

    // 3. Building / settlement footprint exclusion
    if (infrastructure.isInsideBuilding(wx, wz, 3.5)) continue;

    // 4. Road + shoulder + clearance exclusion (never spawn trees on roads!)
    const roadHit = roadNetwork.queryNearestRoad(wx, wz, 22);
    if (roadHit && roadHit.distanceM < roadHit.sample.halfWidthM + roadHit.sample.shoulderWidthM + 4.5) {
      continue;
    }

    const t = sampleTerrain(wx, wz);
    const slope = 1 - t.normalY;
    const roll = rand();

    if (roll < 0.56) {
      // Conifer tree: avoid very steep cliffs and snow peaks
      if (slope > 0.24 || rand() > t.treeDensity) continue;
      out.push({
        kind: 'conifer',
        x: wx,
        y: t.heightM - 0.15,
        z: wz,
        scale: 0.78 + rand() * 0.95,
        yawRad: rand() * Math.PI * 2,
        variant: Math.floor(rand() * 3),
      });
    } else if (roll < 0.8) {
      // Shrub / alpine bush
      if (slope > 0.34 || rand() > t.shrubDensity) continue;
      out.push({
        kind: 'shrub',
        x: wx,
        y: t.heightM - 0.08,
        z: wz,
        scale: 0.65 + rand() * 0.85,
        yawRad: rand() * Math.PI * 2,
        variant: Math.floor(rand() * 2),
      });
    } else {
      // Rock / boulder (allowed on steeper slopes)
      if (rand() > t.rockDensity) continue;
      out.push({
        kind: 'rock',
        x: wx,
        y: t.heightM - 0.32,
        z: wz,
        scale: 0.7 + rand() * 1.9,
        yawRad: rand() * Math.PI * 2,
        variant: Math.floor(rand() * 3),
      });
    }
  }

  return out;
}
