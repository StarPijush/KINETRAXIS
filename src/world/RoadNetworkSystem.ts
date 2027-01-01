/**
 * Phase 6.4.3 & 6.4.4 — Procedural Open-World Road Network, Splines & Graph Routing.
 *
 * Pure TypeScript (zero React / Babylon.js imports).
 * Defines a continuous, fully connected 15-landmark road network (A–O + KXPG-01
 * north/south exits) spanning the 4,096 m × 4,096 m open world:
 *   - Catmull-Rom spline sampling with smooth vertical grade curves
 *   - Banking / superelevation and drainage crossfall per road category
 *   - Shoulder width, guardrail flags, bridge/tunnel flags
 *   - Spatial hash grid for fast nearest-road elevation/surface/normal queries
 *     shared identically by terrain generation, rendering meshes, and GroundPlane physics
 *   - Dijkstra shortest-path route solver between any two landmarks
 */

import type { RoadSurfaceId } from '../simulation/surfaces/RoadSurfaceTypes';
import { getRoadSurfaceProperties } from '../simulation/surfaces/RoadSurfaceTypes';
import { SpatialGrid2D } from './WorldCoordinates';

export type RoadCategory = 'highway' | 'mountain' | 'village' | 'gravel' | 'dirt';

export type LandmarkCode =
  | 'KXPG'
  | 'KXPG_S'
  | 'A'
  | 'B'
  | 'C'
  | 'D'
  | 'E'
  | 'F'
  | 'G'
  | 'H'
  | 'I'
  | 'J'
  | 'K'
  | 'L'
  | 'M'
  | 'N'
  | 'O';

export interface RoadNode {
  readonly id: LandmarkCode;
  readonly label: string;
  readonly description: string;
  readonly x: number;
  readonly y: number; // nominal elevation (m)
  readonly z: number;
  readonly category: 'hub' | 'landmark' | 'village' | 'junction' | 'viewpoint';
}

export interface RoadSample {
  readonly edgeId: string;
  readonly s: number; // cumulative arclength along edge (m)
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly tx: number; // unit tangent X
  readonly ty: number; // unit tangent Y (vertical slope)
  readonly tz: number; // unit tangent Z
  readonly nx: number; // unit right-hand horizontal normal X
  readonly nz: number; // unit right-hand horizontal normal Z
  readonly bankingRad: number; // superelevation (+ tilts left edge higher)
  readonly crossfallRad: number; // drainage crown
  readonly halfWidthM: number;
  readonly shoulderWidthM: number;
  readonly surfaceId: RoadSurfaceId;
  readonly category: RoadCategory;
  readonly isBridge: boolean;
  readonly isTunnel: boolean;
  readonly hasGuardrails: boolean;
}

export interface RoadEdgeSpec {
  readonly id: string;
  readonly name: string;
  readonly from: LandmarkCode;
  readonly to: LandmarkCode;
  readonly category: RoadCategory;
  readonly surfaceId: RoadSurfaceId;
  readonly widthM: number;
  readonly shoulderWidthM: number;
  readonly laneCount: number;
  readonly crossfallRad: number;
  readonly maxBankingRad: number;
  readonly hasGuardrails: boolean;
  readonly isBridge?: boolean;
  readonly isTunnel?: boolean;
  /** Intermediate control points [x, y, z] shaping curves, hairpins, passes. */
  readonly via?: readonly (readonly [number, number, number])[];
}

export interface RoadEdge extends RoadEdgeSpec {
  readonly samples: readonly RoadSample[];
  readonly lengthM: number;
  readonly maxGradeAbs: number;
  readonly elevationGainM: number;
}

export interface RoadQueryHit {
  readonly edge: RoadEdge;
  readonly sample: RoadSample;
  readonly distanceM: number;
  readonly signedOffsetM: number; // + right of tangent, - left
  readonly deckElevationM: number;
  readonly surfaceId: RoadSurfaceId;
  readonly frictionMu: number;
  readonly onDrivableSurface: boolean;
  readonly onShoulder: boolean;
  readonly blendWeight: number; // 1 on road/shoulder, smoothly fades to 0 over embankment
}

export interface RouteResult {
  readonly from: LandmarkCode;
  readonly to: LandmarkCode;
  readonly nodeIds: readonly LandmarkCode[];
  readonly edgeIds: readonly string[];
  readonly totalDistanceM: number;
  readonly totalElevationGainM: number;
  readonly waypoints: readonly { readonly x: number; readonly y: number; readonly z: number }[];
}

interface IndexedRoadSegment {
  readonly edge: RoadEdge;
  readonly i0: number;
  readonly i1: number;
}

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

export const OPEN_WORLD_NODES: readonly RoadNode[] = Object.freeze([
  { id: 'KXPG', label: 'KXPG-01 North Gate', description: 'Proving ground northern exit to open world.', x: 0, y: 0, z: 260, category: 'hub' },
  { id: 'KXPG_S', label: 'KXPG-01 South Gate', description: 'Proving ground southern exit to valley basin.', x: 0, y: 0, z: -260, category: 'hub' },
  { id: 'O', label: 'North Basin Junction', description: 'Connected long-distance highway interchange.', x: 0, y: 8, z: 720, category: 'junction' },
  { id: 'G', label: 'River Gorge Bridge', description: 'Large concrete & steel arch bridge over the eastern river.', x: 375, y: 12, z: 430, category: 'landmark' },
  { id: 'M', label: 'Alpine Mirror Lake', description: 'Lakeside viewpoint pullout and calm shoreline.', x: 520, y: 4, z: -20, category: 'viewpoint' },
  { id: 'I', label: 'Pinebrook Village', description: 'Settlement hub with fuel station, garage, workshop & parking.', x: 820, y: 14, z: -480, category: 'village' },
  { id: 'F', label: 'South River Crossing', description: 'Low-elevation girder bridge across the lower valley river.', x: 365, y: 5, z: -840, category: 'landmark' },
  { id: 'E', label: 'Deep Valley Floor', description: 'Wide glacial valley floor connecting south roads.', x: 60, y: 1, z: -760, category: 'landmark' },
  { id: 'A', label: 'Eastern Mountain Highway', description: 'Wide banked alpine highway climbing the eastern ridge.', x: 690, y: 36, z: 890, category: 'landmark' },
  { id: 'H', label: 'Granite Ridge Tunnel', description: 'Concrete-lined mountain tunnel boring beneath the north massif.', x: 140, y: 52, z: 1290, category: 'landmark' },
  { id: 'B', label: 'Eagle Hairpin Switchbacks', description: 'Series of tight ascending cliffside hairpins.', x: -390, y: 86, z: 1320, category: 'landmark' },
  { id: 'C', label: 'Steep Alpine Climb', description: 'High-grade mountain ascent with outer guardrails.', x: -890, y: 124, z: 1200, category: 'landmark' },
  { id: 'N', label: 'Summit Viewpoint', description: 'Panoramic alpine overlook with parking apron.', x: -1240, y: 146, z: 840, category: 'viewpoint' },
  { id: 'D', label: 'Long Mountain Descent', description: 'Sweeping downhill highway with banked corners.', x: -1190, y: 82, z: 240, category: 'landmark' },
  { id: 'K', label: 'West Gravel Ridge', description: 'Loose gravel secondary road across western foothills.', x: -910, y: 34, z: -320, category: 'landmark' },
  { id: 'L', label: 'Valley Dirt Trail', description: 'Winding dirt track returning toward the south gate.', x: -560, y: 12, z: -740, category: 'landmark' },
  { id: 'J', label: 'Conifer Forest Road', description: 'Shaded pine forest connector road.', x: -490, y: 18, z: 360, category: 'landmark' },
]);

const NODE_MAP = new Map<LandmarkCode, RoadNode>(OPEN_WORLD_NODES.map((n) => [n.id, n]));

const ROAD_EDGE_SPECS: readonly RoadEdgeSpec[] = [
  // Central proving ground straight bridge (keeps seamless link KXPG_S <-> KXPG)
  {
    id: 'edge_kxpg_spine',
    name: 'Proving Ground Corridor',
    from: 'KXPG_S',
    to: 'KXPG',
    category: 'highway',
    surfaceId: 'dry_asphalt',
    widthM: 18,
    shoulderWidthM: 3,
    laneCount: 2,
    crossfallRad: 0.0,
    maxBankingRad: 0.0,
    hasGuardrails: false,
  },
  {
    id: 'edge_north_approach',
    name: 'North Highway Approach',
    from: 'KXPG',
    to: 'O',
    category: 'highway',
    surfaceId: 'dry_asphalt',
    widthM: 14,
    shoulderWidthM: 2.5,
    laneCount: 2,
    crossfallRad: 0.015,
    maxBankingRad: 0.03,
    hasGuardrails: true,
    via: [[0, 2, 480]],
  },
  {
    id: 'edge_junction_to_bridge',
    name: 'Gorge Bridge Approach',
    from: 'O',
    to: 'G',
    category: 'highway',
    surfaceId: 'dry_asphalt',
    widthM: 12,
    shoulderWidthM: 2.2,
    laneCount: 2,
    crossfallRad: 0.015,
    maxBankingRad: 0.04,
    hasGuardrails: true,
    via: [[180, 10, 580]],
  },
  {
    id: 'edge_river_arch_bridge',
    name: 'River Gorge Arch Bridge',
    from: 'G',
    to: 'M',
    category: 'highway',
    surfaceId: 'dry_asphalt',
    widthM: 11.5,
    shoulderWidthM: 1.8,
    laneCount: 2,
    crossfallRad: 0.012,
    maxBankingRad: 0.02,
    hasGuardrails: true,
    isBridge: true,
    via: [
      [485, 11, 290],
      [530, 7, 130],
    ],
  },
  {
    id: 'edge_lake_to_village',
    name: 'Lakeside Drive',
    from: 'M',
    to: 'I',
    category: 'village',
    surfaceId: 'dry_asphalt',
    widthM: 10,
    shoulderWidthM: 2.0,
    laneCount: 2,
    crossfallRad: 0.015,
    maxBankingRad: 0.03,
    hasGuardrails: false,
    via: [
      [710, 6, -160],
      [790, 10, -320],
    ],
  },
  {
    id: 'edge_village_to_crossing',
    name: 'Pinebrook South Road',
    from: 'I',
    to: 'F',
    category: 'village',
    surfaceId: 'dry_asphalt',
    widthM: 9.5,
    shoulderWidthM: 1.8,
    laneCount: 2,
    crossfallRad: 0.015,
    maxBankingRad: 0.025,
    hasGuardrails: false,
    isBridge: true,
    via: [[630, 9, -710]],
  },
  {
    id: 'edge_crossing_to_valley',
    name: 'Lower Valley Causeway',
    from: 'F',
    to: 'E',
    category: 'highway',
    surfaceId: 'dry_asphalt',
    widthM: 11,
    shoulderWidthM: 2.2,
    laneCount: 2,
    crossfallRad: 0.015,
    maxBankingRad: 0.02,
    hasGuardrails: true,
    via: [[210, 2, -810]],
  },
  {
    id: 'edge_valley_to_south_gate',
    name: 'South Gate Connector',
    from: 'E',
    to: 'KXPG_S',
    category: 'highway',
    surfaceId: 'dry_asphalt',
    widthM: 13,
    shoulderWidthM: 2.5,
    laneCount: 2,
    crossfallRad: 0.01,
    maxBankingRad: 0.02,
    hasGuardrails: true,
    via: [[20, 0.4, -520]],
  },
  // Eastern Mountain Highway climb up to Tunnel H
  {
    id: 'edge_junction_to_highway',
    name: 'North Alpine Highway',
    from: 'O',
    to: 'A',
    category: 'highway',
    surfaceId: 'dry_asphalt',
    widthM: 12.5,
    shoulderWidthM: 2.4,
    laneCount: 2,
    crossfallRad: 0.015,
    maxBankingRad: 0.06,
    hasGuardrails: true,
    via: [
      [290, 18, 760],
      [510, 27, 810],
    ],
  },
  {
    id: 'edge_highway_to_tunnel',
    name: 'Granite Pass Approach',
    from: 'A',
    to: 'H',
    category: 'mountain',
    surfaceId: 'dry_asphalt',
    widthM: 11,
    shoulderWidthM: 2.0,
    laneCount: 2,
    crossfallRad: 0.015,
    maxBankingRad: 0.055,
    hasGuardrails: true,
    via: [
      [620, 44, 1140],
      [380, 49, 1280],
    ],
  },
  {
    id: 'edge_tunnel_to_hairpins',
    name: 'Granite Ridge Tunnel',
    from: 'H',
    to: 'B',
    category: 'mountain',
    surfaceId: 'dry_asphalt',
    widthM: 10.5,
    shoulderWidthM: 1.8,
    laneCount: 2,
    crossfallRad: 0.01,
    maxBankingRad: 0.03,
    hasGuardrails: true,
    isTunnel: true,
    via: [
      [-60, 62, 1300],
      [-230, 74, 1310],
    ],
  },
  {
    id: 'edge_hairpins_climb',
    name: 'Eagle Hairpin Switchbacks',
    from: 'B',
    to: 'C',
    category: 'mountain',
    surfaceId: 'dry_asphalt',
    widthM: 9.0,
    shoulderWidthM: 1.6,
    laneCount: 2,
    crossfallRad: 0.015,
    maxBankingRad: 0.085,
    hasGuardrails: true,
    via: [
      [-510, 94, 1460],
      [-660, 102, 1210],
      [-740, 114, 1440],
    ],
  },
  {
    id: 'edge_steep_climb_viewpoint',
    name: 'Summit Approach Grade',
    from: 'C',
    to: 'N',
    category: 'mountain',
    surfaceId: 'dry_asphalt',
    widthM: 9.2,
    shoulderWidthM: 1.8,
    laneCount: 2,
    crossfallRad: 0.015,
    maxBankingRad: 0.06,
    hasGuardrails: true,
    via: [
      [-1090, 135, 1090],
    ],
  },
  {
    id: 'edge_long_descent',
    name: 'Long Mountain Descent',
    from: 'N',
    to: 'D',
    category: 'mountain',
    surfaceId: 'dry_asphalt',
    widthM: 10.5,
    shoulderWidthM: 2.0,
    laneCount: 2,
    crossfallRad: 0.015,
    maxBankingRad: 0.075,
    hasGuardrails: true,
    via: [
      [-1340, 124, 620],
      [-1260, 102, 420],
    ],
  },
  {
    id: 'edge_descent_to_gravel',
    name: 'Western Foothill Gravel',
    from: 'D',
    to: 'K',
    category: 'gravel',
    surfaceId: 'gravel',
    widthM: 8.2,
    shoulderWidthM: 1.5,
    laneCount: 2,
    crossfallRad: 0.02,
    maxBankingRad: 0.04,
    hasGuardrails: false,
    via: [
      [-1090, 58, -40],
    ],
  },
  {
    id: 'edge_gravel_to_dirt',
    name: 'Dry Creek Dirt Route',
    from: 'K',
    to: 'L',
    category: 'dirt',
    surfaceId: 'dirt',
    widthM: 7.4,
    shoulderWidthM: 1.2,
    laneCount: 1,
    crossfallRad: 0.02,
    maxBankingRad: 0.03,
    hasGuardrails: false,
    via: [
      [-760, 22, -550],
    ],
  },
  {
    id: 'edge_dirt_to_valley',
    name: 'South Valley Trail',
    from: 'L',
    to: 'E',
    category: 'dirt',
    surfaceId: 'dirt',
    widthM: 7.8,
    shoulderWidthM: 1.4,
    laneCount: 1,
    crossfallRad: 0.018,
    maxBankingRad: 0.025,
    hasGuardrails: false,
    via: [
      [-260, 6, -790],
    ],
  },
  {
    id: 'edge_forest_connector_w',
    name: 'Conifer Forest Road',
    from: 'D',
    to: 'J',
    category: 'gravel',
    surfaceId: 'gravel',
    widthM: 8.0,
    shoulderWidthM: 1.5,
    laneCount: 2,
    crossfallRad: 0.018,
    maxBankingRad: 0.04,
    hasGuardrails: false,
    via: [
      [-840, 46, 300],
    ],
  },
  {
    id: 'edge_forest_to_junction',
    name: 'Upper Forest Link',
    from: 'J',
    to: 'O',
    category: 'gravel',
    surfaceId: 'gravel',
    widthM: 8.5,
    shoulderWidthM: 1.6,
    laneCount: 2,
    crossfallRad: 0.015,
    maxBankingRad: 0.04,
    hasGuardrails: false,
    via: [
      [-280, 14, 580],
    ],
  },
  {
    id: 'edge_highway_to_bridge',
    name: 'East Ridge Bypass',
    from: 'A',
    to: 'G',
    category: 'highway',
    surfaceId: 'dry_asphalt',
    widthM: 11.5,
    shoulderWidthM: 2.0,
    laneCount: 2,
    crossfallRad: 0.015,
    maxBankingRad: 0.05,
    hasGuardrails: true,
    via: [
      [560, 24, 650],
    ],
  },
];

function buildEdge(spec: RoadEdgeSpec): RoadEdge {
  const fromNode = NODE_MAP.get(spec.from)!;
  const toNode = NODE_MAP.get(spec.to)!;
  const ctrl: Array<[number, number, number]> = [
    [fromNode.x, fromNode.y, fromNode.z],
    ...(spec.via ? spec.via.map((p): [number, number, number] => [p[0], p[1], p[2]]) : []),
    [toNode.x, toNode.y, toNode.z],
  ];

  const spans = ctrl.length - 1;
  const rawPts: Array<{ x: number; y: number; z: number }> = [];
  const samplesPerSpan = 16;

  for (let s = 0; s < spans; s += 1) {
    const p0 = ctrl[Math.max(0, s - 1)];
    const p1 = ctrl[s];
    const p2 = ctrl[s + 1];
    const p3 = ctrl[Math.min(ctrl.length - 1, s + 2)];
    const steps = s === spans - 1 ? samplesPerSpan : samplesPerSpan - 1;
    for (let k = 0; k <= steps; k += 1) {
      const t = k / samplesPerSpan;
      rawPts.push({
        x: catmullRom(p0[0], p1[0], p2[0], p3[0], t),
        y: catmullRom(p0[1], p1[1], p2[1], p3[1], t),
        z: catmullRom(p0[2], p1[2], p2[2], p3[2], t),
      });
    }
  }

  const samples: RoadSample[] = [];
  let sAcc = 0;
  let maxGradeAbs = 0;
  let elevationGainM = 0;

  for (let i = 0; i < rawPts.length; i += 1) {
    const curr = rawPts[i];
    const prev = rawPts[Math.max(0, i - 1)];
    const next = rawPts[Math.min(rawPts.length - 1, i + 1)];
    if (i > 0) {
      sAcc += Math.hypot(curr.x - prev.x, curr.y - prev.y, curr.z - prev.z);
      const dy = curr.y - prev.y;
      if (dy > 0) elevationGainM += dy;
    }

    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const dz = next.z - prev.z;
    const len3 = Math.max(1e-5, Math.hypot(dx, dy, dz));
    const lenH = Math.max(1e-5, Math.hypot(dx, dz));
    const tx = dx / len3;
    const ty = dy / len3;
    const tz = dz / len3;
    const grade = Math.abs(dy / lenH);
    if (grade > maxGradeAbs) maxGradeAbs = grade;

    // Right-hand horizontal normal in Y-up space: (tz, -tx)
    const nx = dz / lenH;
    const nz = -dx / lenH;

    // Estimate curvature for realistic superelevation / banking on corners
    let bankingRad = 0;
    if (i > 0 && i < rawPts.length - 1 && spec.maxBankingRad > 0) {
      const aX = curr.x - prev.x;
      const aZ = curr.z - prev.z;
      const bX = next.x - curr.x;
      const bZ = next.z - curr.z;
      const cross = aX * bZ - aZ * bX;
      const denom = Math.max(1e-4, Math.hypot(aX, aZ) * Math.hypot(bX, bZ));
      const curvature = cross / denom;
      bankingRad = Math.max(
        -spec.maxBankingRad,
        Math.min(spec.maxBankingRad, curvature * spec.maxBankingRad * 5.0),
      );
    }

    samples.push({
      edgeId: spec.id,
      s: sAcc,
      x: curr.x,
      y: curr.y,
      z: curr.z,
      tx,
      ty,
      tz,
      nx,
      nz,
      bankingRad,
      crossfallRad: spec.crossfallRad,
      halfWidthM: spec.widthM * 0.5,
      shoulderWidthM: spec.shoulderWidthM,
      surfaceId: spec.surfaceId,
      category: spec.category,
      isBridge: Boolean(spec.isBridge),
      isTunnel: Boolean(spec.isTunnel),
      hasGuardrails: spec.hasGuardrails,
    });
  }

  return {
    ...spec,
    samples,
    lengthM: sAcc,
    maxGradeAbs,
    elevationGainM,
  };
}

export class RoadNetworkSystem {
  public readonly nodes: readonly RoadNode[];
  public readonly edges: readonly RoadEdge[];
  public readonly totalLengthM: number;
  private readonly nodeMap = new Map<LandmarkCode, RoadNode>();
  private readonly edgeMap = new Map<string, RoadEdge>();
  private readonly adjacency = new Map<LandmarkCode, Array<{ to: LandmarkCode; edge: RoadEdge }>>();
  private readonly spatialGrid = new SpatialGrid2D<IndexedRoadSegment>(64);

  constructor() {
    this.nodes = OPEN_WORLD_NODES;
    for (const n of this.nodes) {
      this.nodeMap.set(n.id, n);
      this.adjacency.set(n.id, []);
    }

    const built: RoadEdge[] = [];
    let totalLen = 0;
    for (const spec of ROAD_EDGE_SPECS) {
      const edge = buildEdge(spec);
      built.push(edge);
      this.edgeMap.set(edge.id, edge);
      totalLen += edge.lengthM;
      this.adjacency.get(edge.from)!.push({ to: edge.to, edge });
      this.adjacency.get(edge.to)!.push({ to: edge.from, edge });

      for (let i = 0; i < edge.samples.length - 1; i += 1) {
        const a = edge.samples[i];
        const b = edge.samples[i + 1];
        const pad = a.halfWidthM + a.shoulderWidthM + 36;
        this.spatialGrid.insertBounds(
          Math.min(a.x, b.x) - pad,
          Math.min(a.z, b.z) - pad,
          Math.max(a.x, b.x) + pad,
          Math.max(a.z, b.z) + pad,
          { edge, i0: i, i1: i + 1 },
        );
      }
    }

    this.edges = built;
    this.totalLengthM = totalLen;
  }

  public getNode(id: LandmarkCode): RoadNode | undefined {
    return this.nodeMap.get(id);
  }

  public getEdge(id: string): RoadEdge | undefined {
    return this.edgeMap.get(id);
  }

  public getSpatialCellCount(): number {
    return this.spatialGrid.getCellCount();
  }

  /** Fast spatial query finding the nearest road segment and deck height at (wx, wz). */
  public queryNearestRoad(wx: number, wz: number, maxSearchDistM = 48): RoadQueryHit | null {
    const candidates = this.spatialGrid.queryRadius(wx, wz, maxSearchDistM);
    if (candidates.length === 0) return null;

    let bestDistSq = maxSearchDistM * maxSearchDistM;
    let bestHit: RoadQueryHit | null = null;

    for (let c = 0; c < candidates.length; c += 1) {
      const seg = candidates[c];
      const a = seg.edge.samples[seg.i0];
      const b = seg.edge.samples[seg.i1];
      const abX = b.x - a.x;
      const abZ = b.z - a.z;
      const abLenSq = abX * abX + abZ * abZ;
      const t =
        abLenSq > 1e-8
          ? Math.max(0, Math.min(1, ((wx - a.x) * abX + (wz - a.z) * abZ) / abLenSq))
          : 0;

      const px = a.x + abX * t;
      const pz = a.z + abZ * t;
      const dx = wx - px;
      const dz = wz - pz;
      const distSq = dx * dx + dz * dz;
      if (distSq >= bestDistSq) continue;

      bestDistSq = distSq;
      const py = a.y + (b.y - a.y) * t;
      const dist = Math.sqrt(distSq);
      const nx = a.nx + (b.nx - a.nx) * t;
      const nz = a.nz + (b.nz - a.nz) * t;
      const signedOffsetM = dx * nx + dz * nz;
      const bankingRad = a.bankingRad + (b.bankingRad - a.bankingRad) * t;
      const halfW = a.halfWidthM;
      const shoulderW = a.shoulderWidthM;

      // Subtle superelevation / drainage crossfall deck elevation
      const clampedLat = Math.max(-halfW, Math.min(halfW, signedOffsetM));
      const deckElevationM =
        py - clampedLat * Math.sin(bankingRad) - Math.abs(clampedLat) * Math.sin(a.crossfallRad) * 0.35;

      const onDrivableSurface = dist <= halfW;
      const onShoulder = dist > halfW && dist <= halfW + shoulderW;
      const outerFade = halfW + shoulderW + 28;
      const blendWeight =
        dist <= halfW + shoulderW
          ? 1
          : dist >= outerFade
            ? 0
            : 1 -
              ((dist - (halfW + shoulderW)) / (outerFade - (halfW + shoulderW))) *
                ((dist - (halfW + shoulderW)) / (outerFade - (halfW + shoulderW))) *
                (3 - 2 * ((dist - (halfW + shoulderW)) / (outerFade - (halfW + shoulderW))));

      const surfaceId = onShoulder && a.surfaceId === 'dry_asphalt' ? 'gravel' : a.surfaceId;
      const frictionMu = getRoadSurfaceProperties(surfaceId).peakFrictionMu;

      bestHit = {
        edge: seg.edge,
        sample: {
          ...a,
          x: px,
          y: py,
          z: pz,
          bankingRad,
        },
        distanceM: dist,
        signedOffsetM,
        deckElevationM,
        surfaceId,
        frictionMu,
        onDrivableSurface,
        onShoulder,
        blendWeight,
      };
    }

    return bestHit;
  }

  /** Returns all edges whose bounding polyline passes near a square chunk. */
  public getEdgesInBounds(minX: number, minZ: number, maxX: number, maxZ: number): RoadEdge[] {
    const result = new Set<RoadEdge>();
    for (const edge of this.edges) {
      for (let i = 0; i < edge.samples.length; i += 1) {
        const p = edge.samples[i];
        const pad = p.halfWidthM + p.shoulderWidthM + 10;
        if (p.x >= minX - pad && p.x <= maxX + pad && p.z >= minZ - pad && p.z <= maxZ + pad) {
          result.add(edge);
          break;
        }
      }
    }
    return [...result];
  }

  /** Verifies full BFS graph connectivity starting from KXPG hub. */
  public checkConnectivity(): {
    readonly isFullyConnected: boolean;
    readonly reachableCount: number;
    readonly totalCount: number;
    readonly unreachable: readonly LandmarkCode[];
  } {
    const visited = new Set<LandmarkCode>();
    const queue: LandmarkCode[] = ['KXPG'];
    visited.add('KXPG');
    while (queue.length > 0) {
      const curr = queue.shift()!;
      for (const next of this.adjacency.get(curr) ?? []) {
        if (!visited.has(next.to)) {
          visited.add(next.to);
          queue.push(next.to);
        }
      }
    }
    const unreachable = this.nodes.filter((n) => !visited.has(n.id)).map((n) => n.id);
    return {
      isFullyConnected: unreachable.length === 0,
      reachableCount: visited.size,
      totalCount: this.nodes.length,
      unreachable,
    };
  }

  /** Dijkstra shortest-path route solver using actual edge lengths. */
  public findRoute(from: LandmarkCode, to: LandmarkCode): RouteResult | null {
    if (!this.nodeMap.has(from) || !this.nodeMap.has(to)) return null;
    if (from === to) {
      const n = this.nodeMap.get(from)!;
      return {
        from,
        to,
        nodeIds: [from],
        edgeIds: [],
        totalDistanceM: 0,
        totalElevationGainM: 0,
        waypoints: [{ x: n.x, y: n.y, z: n.z }],
      };
    }

    const dist = new Map<LandmarkCode, number>();
    const prev = new Map<LandmarkCode, { node: LandmarkCode; edge: RoadEdge }>();
    const unvisited = new Set<LandmarkCode>(this.nodes.map((n) => n.id));
    for (const n of this.nodes) dist.set(n.id, Infinity);
    dist.set(from, 0);

    while (unvisited.size > 0) {
      let bestNode: LandmarkCode | null = null;
      let bestDist = Infinity;
      for (const id of unvisited) {
        const d = dist.get(id)!;
        if (d < bestDist) {
          bestDist = d;
          bestNode = id;
        }
      }
      if (!bestNode || !Number.isFinite(bestDist)) break;
      if (bestNode === to) break;
      unvisited.delete(bestNode);

      for (const nb of this.adjacency.get(bestNode) ?? []) {
        if (!unvisited.has(nb.to)) continue;
        const alt = bestDist + nb.edge.lengthM;
        if (alt < dist.get(nb.to)!) {
          dist.set(nb.to, alt);
          prev.set(nb.to, { node: bestNode, edge: nb.edge });
        }
      }
    }

    if (!prev.has(to)) return null;

    const nodeIds: LandmarkCode[] = [to];
    const edgeIds: string[] = [];
    const waypoints: Array<{ x: number; y: number; z: number }> = [];
    let curr: LandmarkCode = to;
    let totalGain = 0;

    while (curr !== from) {
      const step = prev.get(curr)!;
      edgeIds.push(step.edge.id);
      const pts =
        step.edge.to === curr ? [...step.edge.samples].reverse() : [...step.edge.samples];
      for (const p of pts) {
        waypoints.push({ x: p.x, y: p.y, z: p.z });
      }
      totalGain += step.edge.elevationGainM;
      curr = step.node;
      nodeIds.push(curr);
    }

    nodeIds.reverse();
    edgeIds.reverse();
    waypoints.reverse();

    return {
      from,
      to,
      nodeIds,
      edgeIds,
      totalDistanceM: dist.get(to)!,
      totalElevationGainM: totalGain,
      waypoints,
    };
  }
}
