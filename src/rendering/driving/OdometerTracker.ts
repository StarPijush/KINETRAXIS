import type { SimulationSnapshot } from '../../simulation/snapshots/SimulationSnapshot';

const ODOMETER_STORAGE_KEY = 'kinetraxis.telemetry.odometer.v1';

export interface OdometerSnapshotState {
  totalDistanceM: number;
  tripAM: number;
  tripBM: number;
}

export interface PersistedOdometerRecord {
  schemaVersion: 1;
  vehicles: Record<
    string,
    {
      totalDistanceM: number;
      tripAM: number;
      tripBM: number;
      updatedAt: number;
    }
  >;
}

export interface OdometerStoragePort {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface OdometerTrackerOptions {
  /** Vehicle ID namespace for persistence (e.g. 'KX-01'). */
  vehicleId: string;
  /** Maximum plausible horizontal displacement (m) in a single snapshot step before treating as teleport/reset. */
  maxStepDisplacementM?: number;
  /** Ignore tiny floating-point numerical jitter (m) while stationary. */
  jitterThresholdM?: number;
  /** Optional injected storage for Node unit tests. Defaults to window.localStorage if available. */
  storage?: OdometerStoragePort | null;
  /** Initial persisted distances override (optional). */
  initialState?: Partial<OdometerSnapshotState>;
}

function getDefaultStorage(): OdometerStoragePort | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function sanitizeDistance(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
}

/**
 * Isolated horizontal-plane odometer and Trip A/B accumulator.
 *
 * Guarantees:
 * - Derived strictly from simulation snapshot horizontal displacement (ISO X/Y),
 *   ignoring vertical Z suspension bounce.
 * - Independent of rendering FPS (accumulates once per unique snapshot tick).
 * - Ignores duplicate ticks, regressed ticks, paused states, non-finite coordinates,
 *   explicit resets, and implausible teleport jumps.
 * - Never mutates game-save data or main settings; persists only to an isolated
 *   telemetry key (`kinetraxis.telemetry.odometer.v1`).
 */
export class OdometerTracker {
  private readonly vehicleId: string;
  private readonly maxStepDisplacementM: number;
  private readonly jitterThresholdM: number;
  private readonly storage: OdometerStoragePort | null;

  private totalDistanceM = 0;
  private tripAM = 0;
  private tripBM = 0;

  private lastTick: number | null = null;
  private lastX: number | null = null;
  private lastY: number | null = null;
  private lastPersistAtMs = 0;
  private dirty = false;

  constructor(options: OdometerTrackerOptions) {
    this.vehicleId = options.vehicleId || 'KX-01';
    this.maxStepDisplacementM = options.maxStepDisplacementM ?? 15.0;
    this.jitterThresholdM = options.jitterThresholdM ?? 0.0005;
    this.storage = options.storage === undefined ? getDefaultStorage() : options.storage;

    if (options.initialState) {
      this.totalDistanceM = sanitizeDistance(options.initialState.totalDistanceM);
      this.tripAM = sanitizeDistance(options.initialState.tripAM);
      this.tripBM = sanitizeDistance(options.initialState.tripBM);
    } else {
      this.load();
    }
  }

  public getState(): Readonly<OdometerSnapshotState> {
    return {
      totalDistanceM: this.totalDistanceM,
      tripAM: this.tripAM,
      tripBM: this.tripBM,
    };
  }

  public getTotalKm(): number {
    return this.totalDistanceM / 1000;
  }

  public getTripAKm(): number {
    return this.tripAM / 1000;
  }

  public getTripBKm(): number {
    return this.tripBM / 1000;
  }

  public resetTripA(): void {
    this.tripAM = 0;
    this.dirty = true;
    this.persist(true);
  }

  public resetTripB(): void {
    this.tripBM = 0;
    this.dirty = true;
    this.persist(true);
  }

  /**
   * Call immediately when the user resets/respawns the vehicle so the
   * teleport displacement back to origin is NEVER added to odometer or trips.
   */
  public notifyVehicleReset(): void {
    this.lastTick = null;
    this.lastX = null;
    this.lastY = null;
    this.persist(true);
  }

  /**
   * Processes one SimulationSnapshot. Returns the horizontal displacement added (m).
   */
  public ingestSnapshot(snapshot: SimulationSnapshot | null | undefined, isPaused = false): number {
    if (!snapshot || !snapshot.vehicle) return 0;
    if (isPaused || snapshot.simulationStatus === 'PAUSED' || snapshot.simulationStatus === 'STOPPED') {
      return 0;
    }

    const tick = snapshot.tick;
    const pos = snapshot.vehicle.positionWorldM;
    if (
      !Number.isFinite(tick) ||
      !pos ||
      !Number.isFinite(pos.x) ||
      !Number.isFinite(pos.y)
    ) {
      return 0;
    }

    // First sample or tick rollback (e.g. reset without explicit notify): anchor without adding distance
    if (this.lastTick === null || this.lastX === null || this.lastY === null || tick < this.lastTick) {
      this.lastTick = tick;
      this.lastX = pos.x;
      this.lastY = pos.y;
      return 0;
    }

    // Ignore duplicate snapshots for the same tick
    if (tick === this.lastTick) {
      return 0;
    }

    const dx = pos.x - this.lastX;
    const dy = pos.y - this.lastY;
    const horizDistM = Math.hypot(dx, dy);

    this.lastTick = tick;
    this.lastX = pos.x;
    this.lastY = pos.y;

    // Guard against teleport jumps and non-finite/negative deltas
    if (!Number.isFinite(horizDistM) || horizDistM < 0 || horizDistM > this.maxStepDisplacementM) {
      return 0;
    }

    // Ignore resting micro-jitter from numerical integration
    if (horizDistM < this.jitterThresholdM) {
      return 0;
    }

    // Hard monotonicity invariant: both forward and reverse travel accumulate positively
    const nextTotal = this.totalDistanceM + horizDistM;
    const nextTripA = this.tripAM + horizDistM;
    const nextTripB = this.tripBM + horizDistM;
    if (nextTotal > this.totalDistanceM) this.totalDistanceM = nextTotal;
    if (nextTripA > this.tripAM) this.tripAM = nextTripA;
    if (nextTripB > this.tripBM) this.tripBM = nextTripB;
    this.dirty = true;
    this.persist(false);
    return horizDistM;
  }

  public flush(): void {
    this.persist(true);
  }

  private load(): void {
    if (!this.storage) return;
    try {
      const raw = this.storage.getItem(ODOMETER_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<PersistedOdometerRecord>;
      if (parsed.schemaVersion !== 1 || !parsed.vehicles || typeof parsed.vehicles !== 'object') {
        return;
      }
      const entry = parsed.vehicles[this.vehicleId];
      if (!entry) return;
      this.totalDistanceM = sanitizeDistance(entry.totalDistanceM);
      this.tripAM = sanitizeDistance(entry.tripAM);
      this.tripBM = sanitizeDistance(entry.tripBM);
    } catch {
      // Ignore corrupt isolated telemetry record
    }
  }

  private persist(force: boolean): void {
    if (!this.storage || (!this.dirty && !force)) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (!force && now - this.lastPersistAtMs < 2000) return;

    try {
      let record: PersistedOdometerRecord = { schemaVersion: 1, vehicles: {} };
      const existingRaw = this.storage.getItem(ODOMETER_STORAGE_KEY);
      if (existingRaw) {
        const parsed = JSON.parse(existingRaw) as Partial<PersistedOdometerRecord>;
        if (parsed.schemaVersion === 1 && parsed.vehicles && typeof parsed.vehicles === 'object') {
          record = { schemaVersion: 1, vehicles: { ...parsed.vehicles } };
        }
      }

      record.vehicles[this.vehicleId] = {
        totalDistanceM: this.totalDistanceM,
        tripAM: this.tripAM,
        tripBM: this.tripBM,
        updatedAt: Date.now(),
      };
      this.storage.setItem(ODOMETER_STORAGE_KEY, JSON.stringify(record));
      this.lastPersistAtMs = now;
      this.dirty = false;
    } catch {
      // Non-fatal quota/privacy error; keep running in memory
    }
  }
}
