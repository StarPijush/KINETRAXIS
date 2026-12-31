import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getEngineArchitecture } from '../../src/engine/architecture/engineArchitectures';
import { buildDefaultEngineConfig } from '../../src/engine/library/EngineLibraryTypes';
import {
  compileWorkshopDrivetrainProfile,
  compileWorkshopEngineProfile,
} from '../../src/engine/performance/EnginePerformanceBridge';
import {
  SteeringSystem,
  createInitialSteeringState,
} from '../../src/simulation/steering/SteeringSystem';
import { createKx01VehicleConfig } from '../../src/simulation/vehicle/VehicleConfig';
import { SimulationRuntime } from '../../src/simulation/runtime/SimulationRuntime';

function makeRuntime() {
  const arch = getEngineArchitecture('I4');
  const engineCfg = buildDefaultEngineConfig(arch);
  const { profile: engineProfile } = compileWorkshopEngineProfile(engineCfg, arch, {
    id: 'p44_steer_dyn',
    name: 'P4.4 Steer Dyn I4',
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

describe('Phase 4.4 — Steering Dynamics, Speed Taper & Self-Centering', () => {
  it('speed-sensitive steering preserves full low-speed lock and tapers smoothly at highway speed', () => {
    const cfg = createKx01VehicleConfig();
    const sys = new SteeringSystem(
      cfg.steering,
      cfg.chassis.wheelbaseM,
      cfg.chassis.frontTrackWidthM,
    );

    const s0 = sys.computeSpeedSteerScale(0);
    const sLow = sys.computeSpeedSteerScale(3.5);
    const sMid = sys.computeSpeedSteerScale(12);
    const sHigh = sys.computeSpeedSteerScale(24);
    const sVeryHigh = sys.computeSpeedSteerScale(60);

    assert.equal(s0, 1);
    assert.equal(sLow, 1);
    assert.ok(sMid < sLow && sMid > sHigh, `expected monotonic taper: ${sLow} > ${sMid} > ${sHigh}`);
    assert.ok(sVeryHigh >= (cfg.steering.minSpeedSteerScale ?? 0.25));
    assert.ok(sHigh < 0.45, 'high-speed steering angle must taper to avoid instant full-lock plowing');
  });

  it('steering response scales progressively with steering input magnitude', () => {
    const runWithSteer = (steer: number) => {
      const rt = makeRuntime();
      let seq = shiftWithClutch(rt, 1, 1);
      rt.enqueueCommand({ sequence: seq++, type: 'SET_THROTTLE', value: 0.65 });
      rt.stepDeterministicTicks(180);
      rt.enqueueCommand({ sequence: seq++, type: 'SET_STEERING', value: steer });
      rt.stepDeterministicTicks(90);
      return rt.createSnapshot().vehicle!.diagnostics.yawRateRadS;
    };

    const yrSmall = runWithSteer(0.2);
    const yrMedium = runWithSteer(0.5);
    const yrFull = runWithSteer(0.9);
    assert.ok(yrSmall > 0.02);
    assert.ok(yrMedium > yrSmall, `expected progressive yaw: ${yrMedium} > ${yrSmall}`);
    assert.ok(yrFull > yrMedium * 0.95, `expected strong turn at high input: ${yrFull} vs ${yrMedium}`);
  });

  it('returning steering to zero self-centers smoothly without instantaneous snapping', () => {
    const cfg = createKx01VehicleConfig();
    const sys = new SteeringSystem(
      cfg.steering,
      cfg.chassis.wheelbaseM,
      cfg.chassis.frontTrackWidthM,
    );
    const state = createInitialSteeringState();
    const dt = 1 / 120;

    // Build full left lock at low speed
    for (let i = 0; i < 60; i += 1) {
      sys.update(state, 1.0, dt, 2.0);
    }
    const peakAngle = state.centerAngleRad;
    assert.ok(peakAngle > 0.45);

    // Return input to zero: first tick must NOT snap to 0
    sys.update(state, 0.0, dt, 2.0);
    assert.ok(state.centerAngleRad > 0 && state.centerAngleRad < peakAngle);
    const stepDelta = peakAngle - state.centerAngleRad;
    assert.ok(
      stepDelta <= cfg.steering.selfCenteringRateRadS * dt + 1e-9,
      'self-centering step must obey selfCenteringRateRadS',
    );

    // After sufficient ticks it reaches exact 0
    for (let i = 0; i < 120; i += 1) {
      sys.update(state, 0.0, dt, 2.0);
    }
    assert.equal(state.centerAngleRad, 0);
    assert.equal(state.frontLeftAngleRad, 0);
    assert.equal(state.frontRightAngleRad, 0);
  });

  it('high-speed cornering remains stable with bounded lateral slide and no yaw reversals', () => {
    const rt = makeRuntime();
    let seq = shiftWithClutch(rt, 1, 1);
    rt.enqueueCommand({ sequence: seq++, type: 'SET_THROTTLE', value: 1.0 });
    rt.stepDeterministicTicks(240);
    seq = shiftWithClutch(rt, seq, 2);
    rt.stepDeterministicTicks(300);
    seq = shiftWithClutch(rt, seq, 3);
    rt.stepDeterministicTicks(240);

    const speedBeforeTurn = rt.createSnapshot().vehicle!.diagnostics.forwardSpeedMS;
    assert.ok(speedBeforeTurn > 15, `expected high speed > 15 m/s, got ${speedBeforeTurn}`);

    rt.enqueueCommand({ sequence: seq++, type: 'SET_STEERING', value: 0.6 });
    let signFlips = 0;
    let prevSign = 0;
    let maxSlipAngleDeg = 0;
    for (let i = 0; i < 180; i += 1) {
      rt.stepDeterministicTicks(1);
      const v = rt.createSnapshot().vehicle!;
      assert.ok(Number.isFinite(v.diagnostics.yawRateRadS));
      assert.ok(Number.isFinite(v.diagnostics.lateralSpeedMS));
      assert.equal(v.diagnostics.invalidForceCount, 0);
      assert.equal(v.diagnostics.wheelsInContactCount, 4);
      maxSlipAngleDeg = Math.max(maxSlipAngleDeg, (Math.abs(v.wheels[0].slipAngleRad) * 180) / Math.PI);
      if (i > 20) {
        const s = Math.sign(v.diagnostics.yawRateRadS);
        if (prevSign !== 0 && s !== 0 && s !== prevSign) signFlips += 1;
        prevSign = s;
      }
    }
    assert.equal(signFlips, 0, 'sustained left cornering must not oscillate yaw sign');
    assert.ok(
      maxSlipAngleDeg < 20,
      `speed-sensitive steering must avoid extreme front slip saturation (got ${maxSlipAngleDeg.toFixed(1)}°)`,
    );
  });

  it('rapid left-right-left steering reversals stay smooth, grounded, and finite', () => {
    const rt = makeRuntime();
    let seq = shiftWithClutch(rt, 1, 1);
    rt.enqueueCommand({ sequence: seq++, type: 'SET_THROTTLE', value: 0.7 });
    rt.stepDeterministicTicks(200);

    const sequence = [1.0, -1.0, 1.0, -1.0, 0.0];
    for (const steer of sequence) {
      rt.enqueueCommand({ sequence: seq++, type: 'SET_STEERING', value: steer });
      for (let t = 0; t < 45; t += 1) {
        rt.stepDeterministicTicks(1);
        const v = rt.createSnapshot().vehicle!;
        assert.equal(v.diagnostics.invalidForceCount, 0);
        assert.equal(v.diagnostics.wheelsInContactCount, 4);
        assert.ok(Number.isFinite(v.diagnostics.rollAngleRad));
        assert.ok(Math.abs(v.diagnostics.rollAngleRad) < 0.35);
      }
    }
    // After returning to 0 and settling, yaw rate should decay smoothly near 0
    rt.stepDeterministicTicks(120);
    const settled = rt.createSnapshot().vehicle!;
    assert.ok(Math.abs(settled.diagnostics.yawRateRadS) < 0.08);
  });
});
