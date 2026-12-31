import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getEngineArchitecture } from '../../src/engine/architecture/engineArchitectures';
import { buildDefaultEngineConfig } from '../../src/engine/library/EngineLibraryTypes';
import {
  compileWorkshopDrivetrainProfile,
  compileWorkshopEngineProfile,
} from '../../src/engine/performance/EnginePerformanceBridge';
import { createKx01VehicleConfig } from '../../src/simulation/vehicle/VehicleConfig';
import { SimulationRuntime } from '../../src/simulation/runtime/SimulationRuntime';

function makeRuntime() {
  const arch = getEngineArchitecture('I4');
  const engineCfg = buildDefaultEngineConfig(arch);
  const { profile: engineProfile } = compileWorkshopEngineProfile(engineCfg, arch, {
    id: 'p44_stab_i4',
    name: 'P4.4 Stability I4',
  });
  const drivetrainProfile = compileWorkshopDrivetrainProfile(engineCfg, engineProfile);
  const vehicleConfig = createKx01VehicleConfig();
  const rt = new SimulationRuntime(() => 0);
  rt.initialize({ engineProfile, drivetrainProfile, vehicleConfig });
  return rt;
}

function shiftWithClutch(rt: SimulationRuntime, seqStart: number, gear: number): number {
  let seq = seqStart;
  rt.enqueueCommand({ sequence: seq++, type: 'SET_CLUTCH', value: 1.0 });
  rt.enqueueCommand({ sequence: seq++, type: 'SELECT_GEAR', gear });
  rt.stepDeterministicTicks(1);
  rt.enqueueCommand({ sequence: seq++, type: 'SET_CLUTCH', value: 0.0 });
  return seq;
}

function assertCleanState(rt: SimulationRuntime, context: string) {
  const snap = rt.createSnapshot();
  const v = snap.vehicle!;
  assert.ok(Number.isFinite(snap.engineRpm), `${context}: non-finite RPM`);
  assert.ok(Number.isFinite(v.positionWorldM.x) && Number.isFinite(v.positionWorldM.y) && Number.isFinite(v.positionWorldM.z), `${context}: non-finite pos`);
  assert.ok(Number.isFinite(v.diagnostics.forwardSpeedMS), `${context}: non-finite forwardSpeedMS`);
  assert.ok(Number.isFinite(v.diagnostics.yawRateRadS), `${context}: non-finite yawRateRadS`);
  assert.ok(Number.isFinite(v.diagnostics.rollAngleRad), `${context}: non-finite rollAngleRad`);
  assert.ok(Number.isFinite(v.diagnostics.pitchAngleRad), `${context}: non-finite pitchAngleRad`);
  assert.equal(v.diagnostics.invalidForceCount, 0, `${context}: invalidForceCount > 0`);
  assert.ok(v.positionWorldM.z > 0.2 && v.positionWorldM.z < 1.2, `${context}: chassis z=${v.positionWorldM.z} out of range`);
  for (const w of v.wheels) {
    assert.ok(Number.isFinite(w.normalForceN) && w.normalForceN >= 0, `${context}: bad Fz on ${w.corner}`);
    assert.ok(Number.isFinite(w.longitudinalForceN), `${context}: bad Fx on ${w.corner}`);
    assert.ok(Number.isFinite(w.lateralForceN), `${context}: bad Fy on ${w.corner}`);
  }
}

describe('Phase 4.4 — Full Driving Scenario Stability & Glitch Audit', () => {
  it('stays numerically stable across idle, progressive/full throttle, shifts under load, braking+steering, and reverse', () => {
    const rt = makeRuntime();
    let seq = 1;

    // 1. Extended idle
    rt.stepDeterministicTicks(240);
    assertCleanState(rt, 'idle');

    // 2. Progressive throttle launch in 1st
    seq = shiftWithClutch(rt, seq, 1);
    for (const thr of [0.2, 0.45, 0.75, 1.0]) {
      rt.enqueueCommand({ sequence: seq++, type: 'SET_THROTTLE', value: thr });
      rt.stepDeterministicTicks(60);
      assertCleanState(rt, `throttle-${thr}`);
    }

    // 3. Shift under load 1 -> 2 -> 3
    seq = shiftWithClutch(rt, seq, 2);
    rt.stepDeterministicTicks(120);
    assertCleanState(rt, 'gear-2');
    seq = shiftWithClutch(rt, seq, 3);
    rt.stepDeterministicTicks(120);
    assertCleanState(rt, 'gear-3');

    // 4. Combined braking + steering (trail-braking)
    rt.enqueueCommand({ sequence: seq++, type: 'SET_THROTTLE', value: 0.0 });
    rt.enqueueCommand({ sequence: seq++, type: 'SET_CLUTCH', value: 1.0 });
    rt.enqueueCommand({ sequence: seq++, type: 'SET_BRAKE', value: 0.75 });
    rt.enqueueCommand({ sequence: seq++, type: 'SET_STEERING', value: 0.65 });
    rt.stepDeterministicTicks(180);
    assertCleanState(rt, 'brake-steer');

    // 5. Stop completely, select Reverse, back up while turning right
    rt.enqueueCommand({ sequence: seq++, type: 'SET_BRAKE', value: 1.0 });
    rt.enqueueCommand({ sequence: seq++, type: 'SET_STEERING', value: 0.0 });
    rt.stepDeterministicTicks(240);
    rt.enqueueCommand({ sequence: seq++, type: 'SET_BRAKE', value: 0.0 });
    seq = shiftWithClutch(rt, seq, -1);
    rt.enqueueCommand({ sequence: seq++, type: 'SET_THROTTLE', value: 0.5 });
    rt.enqueueCommand({ sequence: seq++, type: 'SET_STEERING', value: -0.5 });
    rt.stepDeterministicTicks(180);
    assertCleanState(rt, 'reverse-turn');
  });

  it('runs 30 s continuous high-speed straight driving with zero NaN, zero contact loss, and exact determinism', () => {
    const run = () => {
      const rt = makeRuntime();
      let seq = shiftWithClutch(rt, 1, 1);
      rt.enqueueCommand({ sequence: seq++, type: 'SET_THROTTLE', value: 1.0 });
      rt.stepDeterministicTicks(240);
      seq = shiftWithClutch(rt, seq, 2);
      rt.stepDeterministicTicks(240);
      seq = shiftWithClutch(rt, seq, 3);
      rt.stepDeterministicTicks(240);
      seq = shiftWithClutch(rt, seq, 4);
      rt.stepDeterministicTicks(2880); // 24 s more = 30 s total (3,600 ticks)
      assertCleanState(rt, 'high-speed-30s');
      return rt.createSnapshot();
    };

    const a = run();
    const b = run();
    assert.ok(a.vehicle!.positionWorldM.x > 400, `expected > 400 m traveled onto endless road, got ${a.vehicle!.positionWorldM.x.toFixed(1)} m`);
    assert.equal(a.vehicle!.diagnostics.wheelsInContactCount, 4);
    assert.equal(a.vehicle!.diagnostics.contactLossEventsCount, 0);
    assert.equal(a.vehicle!.diagnostics.numericalSanitizationsCount, 0);
    assert.equal(a.vehicle!.positionWorldM.x, b.vehicle!.positionWorldM.x, 'must be bit-deterministic');
    assert.equal(a.vehicle!.diagnostics.forwardSpeedMS, b.vehicle!.diagnostics.forwardSpeedMS);
  });
});
