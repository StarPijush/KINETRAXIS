import { clampFinite } from './SimulationTypes';

export type MonotonicTimeSource = () => number;

/**
 * Default monotonic wall-clock reader in milliseconds.
 * Falls back safely to Date.now() only if global performance API is absent.
 */
export const defaultMonotonicNowMs: MonotonicTimeSource = () => {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
};

/**
 * SimulationClock tracks discrete integer tick counts and accumulated simulation time
 * separately from wall-clock rendering frames.
 */
export class SimulationClock {
  private _tick = 0;
  private _simTimeS = 0;
  private _speedScale: number;
  private readonly _fixedDtS: number;
  private readonly _nowMs: MonotonicTimeSource;
  private _lastWallMs: number | null = null;

  constructor(
    fixedDtS: number,
    initialSpeedScale = 1.0,
    timeSource: MonotonicTimeSource = defaultMonotonicNowMs,
  ) {
    if (!Number.isFinite(fixedDtS) || fixedDtS <= 0) {
      throw new RangeError(`fixedDtS must be finite and positive (got ${fixedDtS}).`);
    }
    this._fixedDtS = fixedDtS;
    this._speedScale = clampFinite(initialSpeedScale, 0, 10, 1.0);
    this._nowMs = timeSource;
  }

  public get tick(): number {
    return this._tick;
  }

  public get simTimeS(): number {
    return this._simTimeS;
  }

  public get fixedDtS(): number {
    return this._fixedDtS;
  }

  public get speedScale(): number {
    return this._speedScale;
  }

  public setSpeedScale(scale: number): void {
    if (!Number.isFinite(scale) || scale < 0 || scale > 10) {
      throw new RangeError(`simulationSpeed must be within [0, 10] (got ${scale}).`);
    }
    this._speedScale = scale;
  }

  /** Advance exactly one deterministic fixed tick. */
  public advanceTick(): number {
    this._tick += 1;
    this._simTimeS = this._tick * this._fixedDtS;
    return this._tick;
  }

  /** Reads monotonic wall delta in seconds since previous poll; returns 0 on initial poll. */
  public pollWallDeltaS(): number {
    const now = this._nowMs();
    if (this._lastWallMs === null) {
      this._lastWallMs = now;
      return 0;
    }
    const deltaMs = now - this._lastWallMs;
    this._lastWallMs = now;
    if (!Number.isFinite(deltaMs) || deltaMs <= 0) {
      return 0;
    }
    return deltaMs / 1000;
  }

  public resetWallAnchor(): void {
    this._lastWallMs = this._nowMs();
  }

  public reset(): void {
    this._tick = 0;
    this._simTimeS = 0;
    this._lastWallMs = null;
  }
}
