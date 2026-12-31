import { SimulationClock, defaultMonotonicNowMs, type MonotonicTimeSource } from './SimulationClock';

export interface SchedulerConfig {
  fixedDtS: number;
  maxAccumulatedTimeS: number;
  maxCatchUpSteps: number;
  simulationSpeed: number;
}

export interface SchedulerStepReport {
  stepsExecuted: number;
  remainingAccumulatorS: number;
  droppedTimeS: number;
  overloaded: boolean;
  simTimeS: number;
  tick: number;
}

export interface SchedulerDiagnostics {
  tick: number;
  simTimeS: number;
  accumulatorS: number;
  paused: boolean;
  simulationSpeed: number;
  overloadCount: number;
  totalDroppedTimeS: number;
  lastStepsExecuted: number;
}

/**
 * Deterministic accumulator-based fixed-timestep scheduler (default 120 Hz).
 *
 * Guarantees:
 * - Simulation timestep never depends on rendering frame rate.
 * - Delayed frames cannot trigger unbounded catch-up loops.
 * - Excess accumulated time is NEVER discarded silently: overloadCount & droppedTimeS are updated.
 * - Supports deterministic tick stepping without wall-clock timing for tests.
 */
export class FixedTimestepScheduler {
  public readonly clock: SimulationClock;
  private readonly maxAccumulatedTimeS: number;
  private readonly maxCatchUpSteps: number;
  private accumulatorS = 0;
  private paused = false;
  private overloadCount = 0;
  private totalDroppedTimeS = 0;
  private lastStepsExecuted = 0;

  constructor(
    config: SchedulerConfig,
    timeSource: MonotonicTimeSource = defaultMonotonicNowMs,
  ) {
    if (!Number.isFinite(config.maxAccumulatedTimeS) || config.maxAccumulatedTimeS <= 0) {
      throw new RangeError('maxAccumulatedTimeS must be finite and positive.');
    }
    if (!Number.isInteger(config.maxCatchUpSteps) || config.maxCatchUpSteps <= 0) {
      throw new RangeError('maxCatchUpSteps must be a positive integer.');
    }
    this.clock = new SimulationClock(config.fixedDtS, config.simulationSpeed, timeSource);
    this.maxAccumulatedTimeS = config.maxAccumulatedTimeS;
    this.maxCatchUpSteps = config.maxCatchUpSteps;
  }

  public isPaused(): boolean {
    return this.paused;
  }

  public pause(): void {
    this.paused = true;
  }

  public resume(): void {
    this.paused = false;
    this.clock.resetWallAnchor();
  }

  public setSimulationSpeed(speed: number): void {
    this.clock.setSpeedScale(speed);
  }

  public getDiagnostics(): SchedulerDiagnostics {
    return {
      tick: this.clock.tick,
      simTimeS: this.clock.simTimeS,
      accumulatorS: this.accumulatorS,
      paused: this.paused,
      simulationSpeed: this.clock.speedScale,
      overloadCount: this.overloadCount,
      totalDroppedTimeS: this.totalDroppedTimeS,
      lastStepsExecuted: this.lastStepsExecuted,
    };
  }

  /**
   * Feeds an explicit frame delta (seconds) into the accumulator and runs
   * bounded fixed-timestep updates. Never silently discards excess time.
   */
  public advanceFrame(
    rawDeltaS: number,
    onStep: (fixedDtS: number, tick: number, simTimeS: number) => void,
  ): SchedulerStepReport {
    let droppedTimeS = 0;
    let overloaded = false;

    if (this.paused || !Number.isFinite(rawDeltaS) || rawDeltaS <= 0 || this.clock.speedScale === 0) {
      this.lastStepsExecuted = 0;
      return {
        stepsExecuted: 0,
        remainingAccumulatorS: this.accumulatorS,
        droppedTimeS: 0,
        overloaded: false,
        simTimeS: this.clock.simTimeS,
        tick: this.clock.tick,
      };
    }

    const scaledDeltaS = rawDeltaS * this.clock.speedScale;
    this.accumulatorS += scaledDeltaS;

    if (this.accumulatorS > this.maxAccumulatedTimeS) {
      droppedTimeS += this.accumulatorS - this.maxAccumulatedTimeS;
      this.accumulatorS = this.maxAccumulatedTimeS;
      overloaded = true;
    }

    let stepsExecuted = 0;
    const dt = this.clock.fixedDtS;
    const epsilon = 1e-12;

    while (this.accumulatorS + epsilon >= dt && stepsExecuted < this.maxCatchUpSteps) {
      this.accumulatorS = Math.max(0, this.accumulatorS - dt);
      const tick = this.clock.advanceTick();
      onStep(dt, tick, this.clock.simTimeS);
      stepsExecuted += 1;
    }

    // If still behind after hitting bounded catch-up ceiling, explicitly record overload.
    if (this.accumulatorS + epsilon >= dt && stepsExecuted >= this.maxCatchUpSteps) {
      overloaded = true;
      droppedTimeS += this.accumulatorS;
      this.accumulatorS = 0;
    }

    if (overloaded) {
      this.overloadCount += 1;
      this.totalDroppedTimeS += droppedTimeS;
    }
    this.lastStepsExecuted = stepsExecuted;

    return {
      stepsExecuted,
      remainingAccumulatorS: this.accumulatorS,
      droppedTimeS,
      overloaded,
      simTimeS: this.clock.simTimeS,
      tick: this.clock.tick,
    };
  }

  /** Uses the monotonic clock source to pump one real-time frame. */
  public pumpMonotonic(
    onStep: (fixedDtS: number, tick: number, simTimeS: number) => void,
  ): SchedulerStepReport {
    return this.advanceFrame(this.clock.pollWallDeltaS(), onStep);
  }

  /**
   * Deterministic test/replay stepping: executes exactly `tickCount` fixed steps
   * with zero wall-clock dependency and zero accumulator drift.
   */
  public stepExactTicks(
    tickCount: number,
    onStep: (fixedDtS: number, tick: number, simTimeS: number) => void,
  ): SchedulerStepReport {
    if (!Number.isInteger(tickCount) || tickCount < 0) {
      throw new RangeError(`tickCount must be a non-negative integer (got ${tickCount}).`);
    }
    const dt = this.clock.fixedDtS;
    for (let i = 0; i < tickCount; i += 1) {
      const tick = this.clock.advanceTick();
      onStep(dt, tick, this.clock.simTimeS);
    }
    this.lastStepsExecuted = tickCount;
    return {
      stepsExecuted: tickCount,
      remainingAccumulatorS: this.accumulatorS,
      droppedTimeS: 0,
      overloaded: false,
      simTimeS: this.clock.simTimeS,
      tick: this.clock.tick,
    };
  }

  public reset(): void {
    this.clock.reset();
    this.accumulatorS = 0;
    this.paused = false;
    this.overloadCount = 0;
    this.totalDroppedTimeS = 0;
    this.lastStepsExecuted = 0;
  }
}
