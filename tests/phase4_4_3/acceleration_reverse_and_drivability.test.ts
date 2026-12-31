import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getEngineArchitecture } from '../../src/engine/architecture/engineArchitectures';
import { buildDefaultEngineConfig } from '../../src/engine/library/EngineLibraryTypes';
import {
  compileWorkshopDrivetrainProfile,
  compileWorkshopEngineProfile,
} from '../../src/engine/performance/EnginePerformanceBridge';
import { createKx01VehicleConfig } from '../../src/simulation/vehicle/VehicleConfig';
import { SimulationRuntime } from '../../src/simulation/runtime/SimulationRuntime';
import { LongitudinalDiagnosticsRecorder } from '../../src/simulation/diagnostics/LongitudinalDiagnostics';
import type { GearIndex } from '../../src/simulation/core/SimulationTypes';

function createSim(snapshotEveryTicks = 1) {
  const arch = getEngineArchitecture('I4');
  const engCfg = buildDefaultEngineConfig(arch);
  const { profile: engineProfile } = compileWorkshopEngineProfile(engCfg, arch, {
    id: 'kx01_p443_i4',
    name: 'KX-01 I4',
  });
  const drivetrainProfile = compileWorkshopDrivetrainProfile(engCfg, engineProfile);
  const vehicleConfig = createKx01VehicleConfig();
  const sim = new SimulationRuntime();
  sim.initialize({
    engineProfile,
    drivetrainProfile,
    vehicleConfig,
    config: { fixedHz: 120, snapshotEveryTicks },
  });
  sim.start();
  let seq = 1;
  const cmd = (payload: Record<string, unknown>) => {
    const res = sim.enqueueCommand({
      protocol: 'KX_CMD_V1',
      version: 1,
      timestampMs: seq,
      sequence: seq++,
      ...payload,
    });
    assert.equal(res.accepted, true, `Command ${String(payload.type)} rejected`);
  };
  const step = (
    ticks: number,
    onTick?: (snap: ReturnType<SimulationRuntime['createSnapshot']>) => void,
  ) => {
    for (let i = 0; i < ticks; i += 1) {
      sim.stepDeterministicTicks(1);
      if (onTick) onTick(sim.createSnapshot());
    }
  };
  const launch = (
    gear: GearIndex,
    throttle: number,
    releaseTicks = 30,
    onTick?: (snap: ReturnType<SimulationRuntime['createSnapshot']>) => void,
  ) => {
    step(20);
    cmd({ type: 'SET_CLUTCH', value: 1 });
    step(4);
    cmd({ type: 'SELECT_GEAR', gear });
    step(4);
    cmd({ type: 'SET_THROTTLE', value: throttle });
    for (let i = 0; i <= releaseTicks; i += 1) {
      cmd({ type: 'SET_CLUTCH', value: releaseTicks === 0 ? 0 : 1 - i / releaseTicks });
      step(1, onTick);
    }
  };
  return { sim, cmd, step, launch, engineProfile, drivetrainProfile, vehicleConfig };
}

describe('Phase 4.4.3 — Longitudinal oscillation elimination, acceleration, reverse & drivability', () => {
  it('1. progressive throttle (10, 25, 50, 75, 100%) in 1st yields monotonic speed and zero reversals', () => {
    const throttles = [0.1, 0.25, 0.5, 0.75, 1.0];
    const endSpeeds: number[] = [];
    for (const throttle of throttles) {
      const { step, launch } = createSim();
      const rec = new LongitudinalDiagnosticsRecorder({ capacity: 600 });
      launch(1, throttle, 30, (s) => rec.recordSnapshot(s));
      step(360, (s) => rec.recordSnapshot(s));
      const r = rec.getReport();
      assert.equal(r.counters.velocitySignReversals, 0, `thr=${throttle} velocitySignReversals`);
      assert.equal(r.counters.accelSignReversals, 0, `thr=${throttle} accelSignReversals`);
      assert.equal(r.counters.clutchTorqueSignReversals, 0, `thr=${throttle} clutchTorqueSignReversals`);
      endSpeeds.push(r.latestSample!.longitudinalVelocityMS);
    }
    for (let i = 1; i < endSpeeds.length; i += 1) {
      assert.ok(
        endSpeeds[i] > endSpeeds[i - 1],
        `expected speed at thr=${throttles[i]} (${endSpeeds[i].toFixed(2)}) > thr=${throttles[i - 1]} (${endSpeeds[i - 1].toFixed(2)})`,
      );
    }
  });

  it('2. quarter-throttle launch produces zero idle-governor bonus torque surge', () => {
    const { step, launch } = createSim();
    const rec = new LongitudinalDiagnosticsRecorder({ capacity: 400 });
    launch(1, 0.25, 30, (s) => rec.recordSnapshot(s));
    step(240, (s) => rec.recordSnapshot(s));
    const r = rec.getReport();
    // Engine peak torque is ~189.9 N·m; at 25% throttle (0.25^0.85 ≈ 0.308) net engine torque stays well below 65 N·m
    const maxEngineTorque = Math.max(...r.samples.map((s) => s.engineTorqueNm));
    assert.ok(
      maxEngineTorque < 65,
      `expected no idle-governor surge at 25% throttle, got maxTe=${maxEngineTorque.toFixed(1)} N·m`,
    );
    assert.equal(r.counters.accelSignReversals, 0);
  });

  it('3. locked sport clutch exhibits crisp slip (< 40 RPM) at steady WOT in 1st gear', () => {
    const { sim, step, launch } = createSim();
    launch(1, 1.0, 24);
    step(240);
    const snap = sim.createSnapshot();
    const slipRpm = Math.abs(snap.clutchSlipRadS) * (60 / (2 * Math.PI));
    assert.ok(slipRpm < 40, `expected crisp locked clutch slip < 40 RPM, got ${slipRpm.toFixed(1)} RPM`);
  });

  it('4. full 1st->5th gear progression accelerates cleanly with realistic road-load times', () => {
    const { sim, cmd, step, launch } = createSim();
    launch(1, 1.0, 24);
    let t60 = -1;
    let t100 = -1;
    let gear: GearIndex = 1;
    let shiftLeft = 0;
    for (let i = 0; i < 120 * 18; i += 1) {
      const s0 = sim.createSnapshot();
      if (shiftLeft > 0) {
        shiftLeft -= 1;
        if (shiftLeft === 10) cmd({ type: 'SELECT_GEAR', gear });
        if (shiftLeft === 6) cmd({ type: 'SET_CLUTCH', value: 0.5 });
        if (shiftLeft === 0) {
          cmd({ type: 'SET_CLUTCH', value: 0 });
          cmd({ type: 'SET_THROTTLE', value: 1.0 });
        }
      } else if (gear < 5 && s0.engineRpm >= 7050) {
        gear = (gear + 1) as GearIndex;
        shiftLeft = 18;
        cmd({ type: 'SET_THROTTLE', value: 0 });
        cmd({ type: 'SET_CLUTCH', value: 1 });
      }
      step(1);
      const kmh = sim.createSnapshot().vehicle!.diagnostics.forwardSpeedMS * 3.6;
      if (t60 < 0 && kmh >= 60) t60 = (i + 25) / 120;
      if (t100 < 0 && kmh >= 100) t100 = (i + 25) / 120;
    }
    assert.ok(t60 > 2.0 && t60 < 5.5, `0-60 km/h out of physical band: ${t60.toFixed(2)}s`);
    assert.ok(t100 > 5.0 && t100 < 10.5, `0-100 km/h out of physical band: ${t100.toFixed(2)}s`);
    assert.ok(gear >= 4, `expected shift progression through at least 4th gear, got ${gear}`);
  });

  it('5. reverse gear (25, 50, 75, 100%) drives smoothly backward with zero reversal bounce', () => {
    const speeds: number[] = [];
    for (const throttle of [0.25, 0.5, 0.75, 1.0]) {
      const { step, launch } = createSim();
      const rec = new LongitudinalDiagnosticsRecorder({ capacity: 450 });
      launch(-1, throttle, 30, (s) => rec.recordSnapshot(s));
      step(300, (s) => rec.recordSnapshot(s));
      const r = rec.getReport();
      assert.equal(r.latestSample!.gear, -1);
      assert.ok(r.latestSample!.longitudinalVelocityMS < -0.5, `REV ${throttle} speed too slow: ${r.latestSample!.longitudinalVelocityMS}`);
      assert.equal(r.counters.velocitySignReversals, 0, `REV ${throttle} vRev`);
      assert.equal(r.counters.accelSignReversals, 0, `REV ${throttle} aRev`);
      assert.equal(r.counters.clutchTorqueSignReversals, 0, `REV ${throttle} clRev`);
      speeds.push(r.latestSample!.longitudinalVelocityMS);
    }
    for (let i = 1; i < speeds.length; i += 1) {
      assert.ok(speeds[i] < speeds[i - 1], `expected more negative reverse speed at index ${i}`);
    }
  });

  it('6. instant 0-tick clutch dump in both 1st and Reverse has zero oscillation reversals', () => {
    for (const gear of [1, -1] as GearIndex[]) {
      const { step, launch } = createSim();
      const rec = new LongitudinalDiagnosticsRecorder({ capacity: 400 });
      launch(gear, 0.25, 0, (s) => rec.recordSnapshot(s));
      step(240, (s) => rec.recordSnapshot(s));
      const r = rec.getReport();
      assert.equal(r.counters.velocitySignReversals, 0, `gear=${gear} dump vRev`);
      assert.equal(r.counters.accelSignReversals, 0, `gear=${gear} dump aRev`);
      assert.equal(r.counters.clutchTorqueSignReversals, 0, `gear=${gear} dump clRev`);
    }
  });

  it('7. preserves reverse-speed safety interlock when moving forward', () => {
    const { sim, cmd, step, launch } = createSim();
    launch(1, 0.8, 24);
    step(240);
    assert.ok(sim.createSnapshot().vehicle!.diagnostics.forwardSpeedMS > 3.0);
    cmd({ type: 'SET_CLUTCH', value: 1 });
    step(4);
    cmd({ type: 'SELECT_GEAR', gear: -1 });
    step(4);
    assert.notEqual(sim.createSnapshot().selectedGear, -1, 'reverse shift must be rejected above safety speed');
  });

  it('8. wheel reaction torque strictly matches -Fx * R (momentum conservation)', () => {
    const { sim, step, launch } = createSim();
    launch(1, 0.7, 24);
    for (let i = 0; i < 180; i += 1) {
      step(1);
      const snap = sim.createSnapshot();
      for (const w of snap.vehicle!.wheels) {
        if (!w.inContact) continue;
        const expected = -w.longitudinalForceN * w.radiusM;
        const err = Math.abs(w.tyreReactionTorqueNm - expected);
        assert.ok(err < 1e-3, `corner ${w.corner} torque mismatch: rxn=${w.tyreReactionTorqueNm} expected=${expected}`);
      }
    }
  });

  it('9. throttle release from speed decelerates smoothly via engine braking', () => {
    const { cmd, step, launch } = createSim();
    launch(1, 0.8, 24);
    step(240);
    cmd({ type: 'SET_THROTTLE', value: 0 });
    step(12); // allow single throttle-lift transition from +ax to -ax
    const rec = new LongitudinalDiagnosticsRecorder({ capacity: 360 });
    step(300, (s) => rec.recordSnapshot(s));
    const r = rec.getReport();
    assert.ok(r.latestSample!.longitudinalVelocityMS < r.samples[0].longitudinalVelocityMS - 0.8);
    assert.ok(r.latestSample!.longitudinalAccelMS2 < -0.15);
    assert.equal(r.counters.accelSignReversals, 0);
    assert.equal(r.counters.clutchTorqueSignReversals, 0);
  });

  it('10. hard braking from speed stops cleanly with zero NaN/Infinity', () => {
    const { sim, cmd, step, launch } = createSim();
    launch(1, 1.0, 24);
    step(360);
    cmd({ type: 'SET_THROTTLE', value: 0 });
    cmd({ type: 'SET_BRAKE', value: 1.0 });
    step(420);
    const snap = sim.createSnapshot();
    const vx = snap.vehicle!.diagnostics.forwardSpeedMS;
    assert.ok(Number.isFinite(vx) && Math.abs(vx) < 0.1, `expected stopped vehicle, vx=${vx}`);
    assert.equal(snap.vehicle!.diagnostics.numericalSanitizationsCount, 0);
  });

  it('11. anomaly detector catches tick rollbacks, time regressions, RPM/wheel discontinuities, and position jumps', () => {
    const { sim, step, launch } = createSim();
    launch(1, 0.6, 24);
    step(20);
    const s1 = sim.createSnapshot();
    step(10);
    const s2 = sim.createSnapshot();

    const rec = new LongitudinalDiagnosticsRecorder();
    rec.recordSnapshot(s2);
    // Feed an older snapshot (rollback + time regression) with synthetic large jumps
    const badSnap = {
      ...s1,
      engineRpm: s2.engineRpm + 900,
      vehicle: s1.vehicle
        ? {
            ...s1.vehicle,
            positionWorldM: { ...s1.vehicle.positionWorldM, x: s2.vehicle!.positionWorldM.x + 12 },
            wheels: s1.vehicle.wheels.map((w) =>
              w.isDriven ? { ...w, angularVelocityRadS: w.angularVelocityRadS + 40 } : w,
            ),
          }
        : undefined,
    };
    rec.recordSnapshot(badSnap);
    const a = rec.getReport().anomalies;
    assert.equal(a.snapshotTickRollbacks, 1);
    assert.equal(a.snapshotTimeRegressions, 1);
    assert.equal(a.rpmDiscontinuities, 1);
    assert.equal(a.wheelSpeedDiscontinuities, 1);
    assert.equal(a.chassisPositionJumps, 1);
  });

  it('12. deterministic replay produces bit-exact longitudinal state and 120 Hz step budget stays well under 8.33 ms', () => {
    const run = () => {
      const { sim, step, launch } = createSim();
      launch(1, 0.75, 24);
      const t0 = performance.now();
      step(360);
      const msPerTick = (performance.now() - t0) / 360;
      return { snap: sim.createSnapshot(), msPerTick };
    };
    const r1 = run();
    const r2 = run();
    assert.equal(r1.snap.vehicle!.positionWorldM.x, r2.snap.vehicle!.positionWorldM.x);
    assert.equal(r1.snap.vehicle!.diagnostics.forwardSpeedMS, r2.snap.vehicle!.diagnostics.forwardSpeedMS);
    assert.equal(r1.snap.engineRpm, r2.snap.engineRpm);
    assert.ok(r1.msPerTick < 8.33, `120 Hz step exceeded budget: ${r1.msPerTick.toFixed(3)} ms/tick`);
  });
});
