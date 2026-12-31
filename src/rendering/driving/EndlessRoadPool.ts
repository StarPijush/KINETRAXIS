/**
 * Pure deterministic segment-pool state manager for the KXPG-01 endless driving road.
 * Strictly free of Babylon.js and React imports so pool recycling, continuity,
 * boundary alignment, and bounded-memory invariants are unit-testable in Node.
 */

export interface EndlessRoadConfig {
  /** Length of each reusable road segment along world +Z (m). */
  readonly segmentLengthM: number;
  /** Total asphalt slab width (m). Matches KXPG-01 straightPad width (22 m). */
  readonly roadWidthM: number;
  /** Half-width between left and right solid edge markings (m). Matches KXPG-01 (7.5 m). */
  readonly laneHalfWidthM: number;
  /** Width of each flanking turf shoulder apron attached to every segment (m). */
  readonly shoulderWidthM: number;
  /** Length of each center-line dash (m). */
  readonly dashLengthM: number;
  /** Gap between consecutive center-line dashes (m). */
  readonly dashSpacingM: number;
  /** World-Z spacing between roadside distance marker boards (m). */
  readonly markerSpacingM: number;
  /** Fixed number of reusable segments held in memory at all times. */
  readonly poolCount: number;
  /** Desired number of segments kept behind the vehicle along +Z. */
  readonly segmentsBehind: number;
  /** World-Z origin aligned with the north edge of KXPG-01's static straight (m). */
  readonly originZ: number;
  /** Start of the static KXPG-01 straight corridor (m). Protected from overlap. */
  readonly staticMinZ: number;
  /** End of the static KXPG-01 straight corridor (m). Protected from overlap. */
  readonly staticMaxZ: number;
}

export const DEFAULT_ENDLESS_ROAD_CONFIG: EndlessRoadConfig = Object.freeze({
  segmentLengthM: 40,
  roadWidthM: 22,
  laneHalfWidthM: 7.5,
  shoulderWidthM: 220,
  dashLengthM: 4.5,
  dashSpacingM: 5.5, // Period = 10.0 m (exact divisor of 40 m -> 4 dashes/segment)
  markerSpacingM: 50, // At most 1 marker per 40 m segment (300m, 350m, 400m, ...)
  poolCount: 16, // 16 * 40 m = 640 m active corridor
  segmentsBehind: 4, // 160 m behind, up to 480 m ahead
  originZ: 260,
  staticMinZ: -20,
  staticMaxZ: 260,
});

export interface EndlessRoadSlot {
  readonly slotId: number;
  active: boolean;
  segmentIndex: number;
  startZ: number;
  endZ: number;
  centerZ: number;
  /** World-Z position of the distance marker inside this segment, or null if none. */
  markerZ: number | null;
  /** Integer distance label in metres (e.g. 300, 350, 400), or null if none. */
  markerDistanceM: number | null;
}

export interface DashPlacement {
  readonly centerZ: number;
  readonly lengthM: number;
}

export function validateEndlessRoadConfig(config: EndlessRoadConfig): void {
  if (!Number.isFinite(config.segmentLengthM) || config.segmentLengthM <= 0) {
    throw new RangeError('segmentLengthM must be finite and positive.');
  }
  if (!Number.isFinite(config.roadWidthM) || config.roadWidthM <= 0) {
    throw new RangeError('roadWidthM must be finite and positive.');
  }
  if (
    !Number.isFinite(config.laneHalfWidthM) ||
    config.laneHalfWidthM <= 0 ||
    config.laneHalfWidthM * 2 >= config.roadWidthM
  ) {
    throw new RangeError('laneHalfWidthM must be positive and strictly inside roadWidthM.');
  }
  if (!Number.isFinite(config.shoulderWidthM) || config.shoulderWidthM <= 0) {
    throw new RangeError('shoulderWidthM must be finite and positive.');
  }
  if (!Number.isFinite(config.dashLengthM) || config.dashLengthM <= 0) {
    throw new RangeError('dashLengthM must be finite and positive.');
  }
  if (!Number.isFinite(config.dashSpacingM) || config.dashSpacingM <= 0) {
    throw new RangeError('dashSpacingM must be finite and positive.');
  }
  if (!Number.isFinite(config.markerSpacingM) || config.markerSpacingM <= config.segmentLengthM) {
    throw new RangeError('markerSpacingM must exceed segmentLengthM (max 1 marker/segment).');
  }
  if (!Number.isInteger(config.poolCount) || config.poolCount < 4) {
    throw new RangeError('poolCount must be an integer >= 4.');
  }
  if (
    !Number.isInteger(config.segmentsBehind) ||
    config.segmentsBehind < 0 ||
    config.segmentsBehind >= config.poolCount
  ) {
    throw new RangeError('segmentsBehind must be in [0, poolCount - 1].');
  }
}

/**
 * Returns local-Z offsets (relative to segment centerZ) for center-line dashes.
 * Because dashPeriod divides segmentLengthM evenly, dashes align identically
 * across every segment boundary with zero gaps or overlap.
 */
export function computeSegmentDashOffsets(config: EndlessRoadConfig): DashPlacement[] {
  const period = config.dashLengthM + config.dashSpacingM;
  const count = Math.floor(config.segmentLengthM / period);
  const startEdge = -config.segmentLengthM * 0.5;
  const dashes: DashPlacement[] = [];

  for (let i = 0; i < count; i += 1) {
    const centerZ = startEdge + i * period + config.dashLengthM * 0.5;
    dashes.push({ centerZ, lengthM: config.dashLengthM });
  }
  return dashes;
}

/**
 * Computes the unique world-Z distance marker strictly inside [startZ, endZ),
 * if any exact multiple of markerSpacingM falls within the interval.
 */
export function computeSegmentMarker(
  startZ: number,
  endZ: number,
  markerSpacingM: number,
): { markerZ: number; markerDistanceM: number } | null {
  const firstMultiple = Math.ceil(startZ / markerSpacingM) * markerSpacingM;
  if (firstMultiple >= startZ && firstMultiple < endZ - 1e-6) {
    return {
      markerZ: firstMultiple,
      markerDistanceM: Math.round(firstMultiple),
    };
  }
  return null;
}

export interface RoadPoolUpdateResult {
  readonly recycledSlotIds: readonly number[];
  readonly activeCount: number;
}

/**
 * Bounded, zero-growth pool manager for endless straight road segments along world Z.
 * Skips segment indices that overlap KXPG-01's static proving-ground corridor
 * [staticMinZ, staticMaxZ) so the start bay, gantry, braking zone, connector,
 * and skidpad remain untouched and completely free of z-fighting.
 */
export class EndlessRoadPool {
  public readonly config: EndlessRoadConfig;
  private readonly slots: EndlessRoadSlot[];
  private readonly slotBySegment = new Map<number, number>();
  private recycleCount = 0;

  constructor(overrides?: Partial<EndlessRoadConfig>) {
    this.config = { ...DEFAULT_ENDLESS_ROAD_CONFIG, ...overrides };
    validateEndlessRoadConfig(this.config);

    this.slots = Array.from({ length: this.config.poolCount }, (_, slotId) => ({
      slotId,
      active: false,
      segmentIndex: Number.NaN,
      startZ: 0,
      endZ: 0,
      centerZ: 0,
      markerZ: null,
      markerDistanceM: null,
    }));
  }

  public getSlots(): readonly EndlessRoadSlot[] {
    return this.slots;
  }

  public getPoolSize(): number {
    return this.slots.length;
  }

  public getRecycleCount(): number {
    return this.recycleCount;
  }

  public getActiveCount(): number {
    let count = 0;
    for (const s of this.slots) {
      if (s.active) count += 1;
    }
    return count;
  }

  public getSegmentBounds(segmentIndex: number): { startZ: number; endZ: number; centerZ: number } {
    const startZ = this.config.originZ + segmentIndex * this.config.segmentLengthM;
    const endZ = startZ + this.config.segmentLengthM;
    return {
      startZ,
      endZ,
      centerZ: startZ + this.config.segmentLengthM * 0.5,
    };
  }

  /**
   * Returns true if this segment overlaps KXPG-01's static proving ground corridor
   * (so it must NOT be spawned on top of the static asphalt slab).
   */
  public overlapsStaticCorridor(segmentIndex: number): boolean {
    const { startZ, endZ } = this.getSegmentBounds(segmentIndex);
    return endZ > this.config.staticMinZ + 1e-6 && startZ < this.config.staticMaxZ - 1e-6;
  }

  /**
   * Computes the ordered list of desired non-static segment indices around vehicleZ.
   * Guarantees exactly `poolCount` distinct active indices spanning behind & ahead.
   */
  public getDesiredSegmentIndices(vehicleZ: number): number[] {
    const safeZ = Number.isFinite(vehicleZ) ? vehicleZ : 0;
    const centerIdx = Math.floor((safeZ - this.config.originZ) / this.config.segmentLengthM);
    const startIdx = centerIdx - this.config.segmentsBehind;
    const indices: number[] = [];

    // Collect non-overlapping indices ahead first (biased forward along driving direction)
    let aheadCursor = Math.max(startIdx, Math.ceil(0));
    if (safeZ >= this.config.staticMinZ && safeZ <= this.config.staticMaxZ) {
      // While inside the static proving ground, preload corridor ahead of z = staticMaxZ
      // and a short rear buffer behind z = staticMinZ so driving either direction is seamless.
      for (let i = 0; i < this.config.poolCount - 2; i += 1) {
        if (!this.overlapsStaticCorridor(i)) {
          indices.push(i);
        }
      }
      for (let back = -1; indices.length < this.config.poolCount; back -= 1) {
        if (!this.overlapsStaticCorridor(back)) {
          indices.push(back);
        }
      }
      return indices.sort((a, b) => a - b);
    }

    // Outside the static corridor: keep segmentsBehind behind and the rest ahead
    const desired = new Set<number>();
    let backPlaced = 0;
    let cursor = centerIdx;
    while (backPlaced < this.config.segmentsBehind) {
      cursor -= 1;
      if (!this.overlapsStaticCorridor(cursor)) {
        desired.add(cursor);
        backPlaced += 1;
      }
    }

    aheadCursor = centerIdx;
    while (desired.size < this.config.poolCount) {
      if (!this.overlapsStaticCorridor(aheadCursor)) {
        desired.add(aheadCursor);
      }
      aheadCursor += 1;
    }

    return Array.from(desired).sort((a, b) => a - b);
  }

  /**
   * Synchronizes the fixed-size segment pool to the vehicle's current world-Z position.
   * Only slots that leave the active window are recycled — in-range slots stay untouched.
   */
  public update(vehicleZ: number): RoadPoolUpdateResult {
    const desiredIndices = this.getDesiredSegmentIndices(vehicleZ);
    const desiredSet = new Set(desiredIndices);

    // 1. Identify reusable slots whose current segment fell out of range (or inactive)
    const freeSlotIds: number[] = [];
    for (const slot of this.slots) {
      if (!slot.active || !desiredSet.has(slot.segmentIndex)) {
        if (slot.active) {
          this.slotBySegment.delete(slot.segmentIndex);
        }
        freeSlotIds.push(slot.slotId);
      }
    }

    // 2. Assign every missing desired segment index into a free slot
    const recycledSlotIds: number[] = [];
    let freeCursor = 0;
    for (const segIdx of desiredIndices) {
      if (this.slotBySegment.has(segIdx)) continue;
      if (freeCursor >= freeSlotIds.length) break;
      const slotId = freeSlotIds[freeCursor];
      freeCursor += 1;
      const slot = this.slots[slotId];
      const bounds = this.getSegmentBounds(segIdx);
      const marker = computeSegmentMarker(
        bounds.startZ,
        bounds.endZ,
        this.config.markerSpacingM,
      );

      slot.active = true;
      slot.segmentIndex = segIdx;
      slot.startZ = bounds.startZ;
      slot.endZ = bounds.endZ;
      slot.centerZ = bounds.centerZ;
      slot.markerZ = marker ? marker.markerZ : null;
      slot.markerDistanceM = marker ? marker.markerDistanceM : null;

      this.slotBySegment.set(segIdx, slotId);
      recycledSlotIds.push(slotId);
      this.recycleCount += 1;
    }

    // 3. Deactivate any leftover unused slots (normally none)
    while (freeCursor < freeSlotIds.length) {
      const slot = this.slots[freeSlotIds[freeCursor]];
      slot.active = false;
      slot.segmentIndex = Number.NaN;
      slot.markerZ = null;
      slot.markerDistanceM = null;
      freeCursor += 1;
    }

    return {
      recycledSlotIds,
      activeCount: this.getActiveCount(),
    };
  }
}
