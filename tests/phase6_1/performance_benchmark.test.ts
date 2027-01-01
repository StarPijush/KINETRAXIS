import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getEngineArchitecture } from '../../src/engine/architecture/engineArchitectures';
import { buildDefaultEngineConfig } from '../../src/engine/library/EngineLibraryTypes';
import {
  compileWorkshopDrivetrainProfile,
  compileWorkshopEngineProfile,
} from '../../src/engine/performance/EnginePerformanceBridge';
import { SimulationRuntime } from '../../src/simulation/runtime/SimulationRuntime';
import { createKx01VehicleConfig } from '../../src/simulation/vehicle/VehicleConfig';

function stats(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
  const outliers = sorted.filter((v) => v > 8.333).length;
  return {
    med: at(0.5),
    p95: at(0.95),
    p99: at(0.99),
    max: sorted[sorted.length - 1],
    outliers,
  };
}

describe('Phase 6.1 — Performance Investigation (Cold Start vs Warm Steady-State vs Snapshot)', () => {
  it('separates cold JIT ticks, warm 120 Hz steady-state ticks, and snapshot build cost', () => {
    const arch = getEngineArchitecture('I4');
    const engineCfg = buildDefaultEngineConfig(arch);
    const { profile: engineProfile } = compileWorkshopEngineProfile(engineCfg, arch, {
      id: 'kx01_p61_bench_i4',
      name: 'KX-01 Bench I4',
    });
    const drivetrainProfile = compileWorkshopDrivetrainProfile(engineCfg, engineProfile);
    const vehicleConfig = createKx01VehicleConfig();

    const runtime = new SimulationRuntime();
    runtime.initialize({
      engineProfile,
      drivetrainProfile,
      vehicleConfig,
      config: { fixedHz: 120, enableThermalSystem: true, enableThermalConsequences: true },
    });
    runtime.start();

    // 1. Cold-start window (first 12 ticks: JIT compilation & initial cache warmup)
    const coldMs: number[] = [];
    for (let i = 0; i < 12; i += 1) {
      const t0 = performance.now();
      runtime.stepDeterministicTicks(1);
      coldMs.push(performance.now() - t0);
    }

    // Engage driving load (G1 -> accelerate + steer)
    runtime.enqueueCommand({ type: 'SET_CLUTCH', value: 1, sequence: 1 });
    runtime.stepDeterministicTicks(2);
    runtime.enqueueCommand({ type: 'SELECT_GEAR', gear: 1, sequence: 2 });
    runtime.stepDeterministicTicks(2);
    runtime.enqueueCommand({ type: 'SET_THROTTLE', value: 0.8, sequence: 3 });
    runtime.enqueueCommand({ type: 'SET_STEERING', value: 0.15, sequence: 4 });
    for (let i = 1; i <= 20; i += 1) {
      runtime.enqueueCommand({ type: 'SET_CLUTCH', value: 1 - i / 20, sequence: 10 + i });
      runtime.stepDeterministicTicks(1);
    }
    // Additional warmup ticks before steady-state measurement
    runtime.stepDeterministicTicks(60);

    // 2. Warm steady-state window (480 ticks = 4 seconds of real 120 Hz simulation)
    const warmMs: number[] = [];
    for (let i = 0; i < 480; i += 1) {
      const t0 = performance.now();
      runtime.stepDeterministicTicks(1);
      warmMs.push(performance.now() - t0);
    }

    // 3. Snapshot build cost (120 snapshots)
    const snapMs: number[] = [];
    for (let i = 0; i < 120; i += 1) {
      const t0 = performance.now();
      runtime.createSnapshot();
      snapMs.push(performance.now() - t0);
    }

    const cold = stats(coldMs);
    const warm = stats(warmMs);
    const snap = stats(snapMs);

    console.log(
      `[Phase 6.1 Perf — COLD 12 ticks] med=${cold.med.toFixed(4)}ms p95=${cold.p95.toFixed(4)}ms max=${cold.max.toFixed(4)}ms outliers=${cold.outliers}`,
    );
    console.log(
      `[Phase 6.1 Perf — WARM 480 ticks, budget=8.333ms] med=${warm.med.toFixed(4)}ms p95=${warm.p95.toFixed(4)}ms p99=${warm.p99.toFixed(4)}ms max=${warm.max.toFixed(4)}ms outliers=${warm.outliers}`,
    );
    console.log(
      `[Phase 6.1 Perf — SNAPSHOT 120 builds] med=${snap.med.toFixed(4)}ms p95=${snap.p95.toFixed(4)}ms max=${snap.max.toFixed(4)}ms`,
    );

    // Warm steady-state median & p95 must stay comfortably inside the 8.333 ms 120 Hz tick budget
    assert.ok(warm.med < 2.0, `Warm median too high: ${warm.med.toFixed(4)} ms`);
    assert.ok(warm.p95 < 8.333, `Warm p95 exceeded 120 Hz budget: ${warm.p95.toFixed(4)} ms`);
    assert.ok(snap.p95 < 2.0, `Snapshot p95 too high: ${snap.p95.toFixed(4)} ms`);
  });
});
