/**
 * Phase 6.4.11 — Open-World Navigation, Route Planning & Minimap Projection.
 *
 * Pure TypeScript (zero React / Babylon.js imports).
 * Uses the actual generated RoadNetworkSystem graph to compute real shortest-path
 * routes, remaining distances, directional bearings, and map zoom/pan transforms.
 */

import type { LandmarkCode, RoadNetworkSystem, RoadNode, RouteResult } from './RoadNetworkSystem';
import { OPEN_WORLD_CONFIG, type OpenWorldConfig } from './WorldCoordinates';

export interface MapViewportState {
  readonly centerX: number;
  readonly centerZ: number;
  /** World meters visible across the map width (smaller = zoomed in). */
  readonly spanM: number;
}

export interface NavigationGuidance {
  readonly vehicleX: number;
  readonly vehicleZ: number;
  readonly vehicleHeadingRad: number;
  readonly destination: RoadNode | null;
  readonly activeRoute: RouteResult | null;
  readonly distanceToDestinationM: number;
  readonly bearingToNextWaypointRad: number;
  readonly nearestLandmark: RoadNode;
}

export class NavigationSystem {
  private readonly roads: RoadNetworkSystem;
  private readonly worldCfg: OpenWorldConfig;
  private destinationId: LandmarkCode | null = null;
  private activeRoute: RouteResult | null = null;

  constructor(roads: RoadNetworkSystem, worldCfg: OpenWorldConfig = OPEN_WORLD_CONFIG) {
    this.roads = roads;
    this.worldCfg = worldCfg;
  }

  public getLandmarks(): readonly RoadNode[] {
    return this.roads.nodes;
  }

  public findNearestLandmark(wx: number, wz: number): RoadNode {
    let best = this.roads.nodes[0];
    let bestDistSq = Infinity;
    for (const node of this.roads.nodes) {
      const dx = wx - node.x;
      const dz = wz - node.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        best = node;
      }
    }
    return best;
  }

  public setDestination(fromX: number, fromZ: number, destinationId: LandmarkCode | null): RouteResult | null {
    this.destinationId = destinationId;
    if (!destinationId) {
      this.activeRoute = null;
      return null;
    }
    const startNode = this.findNearestLandmark(fromX, fromZ);
    this.activeRoute = this.roads.findRoute(startNode.id, destinationId);
    return this.activeRoute;
  }

  public getActiveRoute(): RouteResult | null {
    return this.activeRoute;
  }

  public getDestinationId(): LandmarkCode | null {
    return this.destinationId;
  }

  public updateGuidance(
    vehicleX: number,
    vehicleZ: number,
    vehicleHeadingRad: number,
  ): NavigationGuidance {
    const nearestLandmark = this.findNearestLandmark(vehicleX, vehicleZ);
    const dest = this.destinationId ? this.roads.getNode(this.destinationId) ?? null : null;
    if (!dest) {
      return {
        vehicleX,
        vehicleZ,
        vehicleHeadingRad,
        destination: null,
        activeRoute: null,
        distanceToDestinationM: 0,
        bearingToNextWaypointRad: 0,
        nearestLandmark,
      };
    }

    const directDist = Math.hypot(dest.x - vehicleX, dest.z - vehicleZ);
    let targetX = dest.x;
    let targetZ = dest.z;
    let remainingDist = directDist;

    if (this.activeRoute && this.activeRoute.waypoints.length > 1) {
      // Find closest waypoint on route and guide toward one ahead (~60m)
      let closestIdx = 0;
      let closestDistSq = Infinity;
      for (let i = 0; i < this.activeRoute.waypoints.length; i += 1) {
        const wp = this.activeRoute.waypoints[i];
        const dSq = (wp.x - vehicleX) ** 2 + (wp.z - vehicleZ) ** 2;
        if (dSq < closestDistSq) {
          closestDistSq = dSq;
          closestIdx = i;
        }
      }
      const lookIdx = Math.min(this.activeRoute.waypoints.length - 1, closestIdx + 3);
      targetX = this.activeRoute.waypoints[lookIdx].x;
      targetZ = this.activeRoute.waypoints[lookIdx].z;

      remainingDist = 0;
      for (let i = closestIdx; i < this.activeRoute.waypoints.length - 1; i += 1) {
        const a = this.activeRoute.waypoints[i];
        const b = this.activeRoute.waypoints[i + 1];
        remainingDist += Math.hypot(b.x - a.x, b.z - a.z);
      }
    }

    const bearing = Math.atan2(targetX - vehicleX, targetZ - vehicleZ);
    return {
      vehicleX,
      vehicleZ,
      vehicleHeadingRad,
      destination: dest,
      activeRoute: this.activeRoute,
      distanceToDestinationM: remainingDist,
      bearingToNextWaypointRad: bearing,
      nearestLandmark,
    };
  }

  /** Projects world (wx, wz) into normalized [0..1] map coordinates. */
  public projectWorldToMap(
    wx: number,
    wz: number,
    viewport: MapViewportState,
  ): { readonly u: number; readonly v: number } {
    const half = Math.max(120, viewport.spanM * 0.5);
    return {
      u: (wx - viewport.centerX) / (half * 2) + 0.5,
      v: 0.5 - (wz - viewport.centerZ) / (half * 2),
    };
  }

  /** Creates a clamped default full-world viewport state. */
  public createFullWorldViewport(): MapViewportState {
    return {
      centerX: 0,
      centerZ: 120,
      spanM: this.worldCfg.worldSizeM * 0.92,
    };
  }
}
