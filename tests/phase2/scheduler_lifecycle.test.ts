import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_FIXED_DT_S,
  DEFAULT_SIMULATION_HZ,
  FixedTimestepScheduler,
  SimulationClock,
  SimulationLifecycle,
} from '../../src/simulation/index';

const near = (actual: number, expected: number, tol = 1e-9) => {
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `Expected ${actual} within ${tol} of ${expected} (diff=${Math.abs(actual - expected)})`,
  );
};

describe('Phase 2 — SimulationClock', () => {
  it('advances discrete ticks deterministically and reads monotonic deltas safely', () => {
    let fakeNowMs = 1000;
    const clock = new SimulationClock(DEFAULT_FIXED_DT_S, 1.0, () => fakeNowMs);
    assert.equal(clock.tick, 0);
    assert.equal(clock.simTimeS, 0);

    // First poll sets anchor, returns 0
    assert.equal(clock.pollWallDeltaS(), 0);
    fakeNowMs += 25;
    near(clock.pollWallDeltaS(), 0.025, 1e-12);
    // Negative monotonic glitch yields 0
    fakeNowMs -= 10;
    assert.equal(clock.pollWallDeltaS(), 0);

    for (let i = 0; i < 120; i += 1) {
      clock.advanceTick();
    }
    assert.equal(clock.tick, 120);
    near(clock.simTimeS, 1.0, 1e-12);

    clock.reset();
    assert.equal(clock.tick, 0);
    assert.equal(clock.simTimeS, 0);
  });

  it('rejects invalid fixedDtS and speed scaling values', () => {
    assert.throws(() => new SimulationClock(0), RangeError);
    assert.throws(() => new SimulationClock(-0.01), RangeError);
    const clock = new SimulationClock(DEFAULT_FIXED_DT_S);
    assert.throws(() => clock.setSpeedScale(-0.1), RangeError);
    assert.throws(() => clock.setSpeedScale(99), RangeError);
    assert.throws(() => clock.setSpeedScale(Number.NaN), RangeError);
  });
});

describe('Phase 2 — FixedTimestepScheduler (120 Hz)', () => {
  it('accumulates sub-frame deltas accurately without frame-rate dependence', () => {
    assert.equal(DEFAULT_SIMULATION_HZ, 120);
    const scheduler = new FixedTimestepScheduler({
      fixedDtS: DEFAULT_FIXED_DT_S,
      maxAccumulatedTimeS: 0.25,
      maxCatchUpSteps: 8,
      simulationSpeed: 1.0,
    });

    let executed = 0;
    // Two 1/60s frames should execute 4 total ticks at 120 Hz
    scheduler.advanceFrame(1 / 60, () => { executed += 1; });
    scheduler.advanceFrame(1 / 60, () => { executed += 1; });
    assert.equal(executed, 4);
    assert.equal(scheduler.getDiagnostics().overloadCount, 0);
    assert.equal(scheduler.getDiagnostics().totalDroppedTimeS, 0);
  });

  it('bounds catch-up steps and explicitly reports overload & dropped simulation time', () => {
    const scheduler = new FixedTimestepScheduler({
      fixedDtS: DEFAULT_FIXED_DT_S,
      maxAccumulatedTimeS: 0.2,
      maxCatchUpSteps: 5,
      simulationSpeed: 1.0,
    });

    let executed = 0;
    const report = scheduler.advanceFrame(1.5, () => { executed += 1; });
    assert.equal(executed, 5);
    assert.equal(report.stepsExecuted, 5);
    assert.equal(report.overloaded, true);
    assert.ok(report.droppedTimeS > 1.0, 'Excess simulation time must be reported, never silently dropped');
    assert.equal(scheduler.getDiagnostics().overloadCount, 1);
    assert.ok(scheduler.getDiagnostics().totalDroppedTimeS > 1.0);
  });

  it('supports pause/resume, slow-motion speed scaling, exact deterministic ticks, and reset', () => {
    const scheduler = new FixedTimestepScheduler({
      fixedDtS: DEFAULT_FIXED_DT_S,
      maxAccumulatedTimeS: 0.25,
      maxCatchUpSteps: 10,
      simulationSpeed: 0.25,
    });

    let count = 0;
    // 1/30 s at 0.25x = 1/120 s = exactly 1 step
    scheduler.advanceFrame(1 / 30, () => { count += 1; });
    assert.equal(count, 1);

    scheduler.pause();
    scheduler.advanceFrame(0.05, () => { count += 1; });
    assert.equal(count, 1);

    scheduler.resume();
    scheduler.stepExactTicks(12, () => { count += 1; });
    assert.equal(count, 13);
    assert.equal(scheduler.clock.tick, 13);

    scheduler.reset();
    assert.equal(scheduler.clock.tick, 0);
    assert.equal(scheduler.getDiagnostics().overloadCount, 0);
    assert.equal(scheduler.isPaused(), false);
  });
});

describe('Phase 2 — SimulationLifecycle FSM', () => {
  it('enforces valid lifecycle transitions and rejects illegal ones', () => {
    const lc = new SimulationLifecycle();
    assert.equal(lc.status, 'IDLE');
    assert.throws(() => lc.transitionTo('RUNNING'), /Invalid simulation lifecycle transition/);

    lc.transitionTo('INITIALIZED');
    lc.transitionTo('RUNNING');
    lc.transitionTo('PAUSED');
    lc.transitionTo('RUNNING');
    lc.transitionTo('STOPPED');
    assert.equal(lc.status, 'STOPPED');

    lc.transitionTo('ERROR', 'test fault');
    assert.equal(lc.status, 'ERROR');
    assert.equal(lc.lastErrorMessage, 'test fault');

    lc.transitionTo('INITIALIZED');
    assert.equal(lc.lastErrorMessage, null);
    lc.reset();
    assert.equal(lc.status, 'IDLE');
  });
});
