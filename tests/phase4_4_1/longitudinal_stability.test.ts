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

function buildFixture() {
  const arch = getEngineArchitecture('I4');
  const engCfg = buildDefaultEngineConfig(arch);
  const { profile: engineProfile } = compileWorkshopEngineProfile(engCfg, arch, {
    id: 'kx01_p441_i4',
    name: 'KX-01 I4',
  });
  const drivetrainProfile = compileWorkshopDrivetrainProfile(engCfg, engineProfile);
  const vehicleConfig = createKx01VehicleConfig();
  return { engineProfile, drivetrainProfile, vehicleConfig };
}

function createSim() {
  const { engineProfile, drivetrainProfile, vehicleConfig } = buildFixture();
  const sim = new SimulationRuntime();
  sim.initialize({
    engineProfile,
    drivetrainProfile,
    vehicleConfig,
    config: { fixedHz: 120, snapshotEveryTicks: 1 },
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
    assert.equal(res.accepted, true, `Command ${String(payload.type)} must be accepted`);
  };
  const step = (ticks: number, rec?: LongitudinalDiagnosticsRecorder) => {
    for (let i = 0; i < ticks; i += 1) {
      sim.stepDeterministicTicks(1);
      if (rec) rec.recordSnapshot(sim.createSnapshot());
    }
  };
  const shiftTo = (gear: GearIndex, rec?: LongitudinalDiagnosticsRecorder) => {
    cmd({ type: 'SET_CLUTCH', value: 1 });
    step(2, rec);
    cmd({ type: 'SELECT_GEAR', gear });
    step(2, rec);
    cmd({ type: 'SET_CLUTCH', value: 0 });
    step(2, rec);
  };
  return { sim, cmd, step, shiftTo };
}

describe('Phase 4.4.1 — Longitudinal vehicle stability', () => {
  it('1. keeps stationary idle in Neutral completely stable with zero oscillation', () => {
    const { sim, step } = createSim();
    const rec = new LongitudinalDiagnosticsRecorder({ capacity: 360 });
    step(360, rec);
    const report = rec.getReport();
    const last = report.latestSample!;

    assert.equal(last.gear, 0);
    assert.ok(Math.abs(last.longitudinalVelocityMS) < 0.005, `idle drift ${last.longitudinalVelocityMS}`);
    assert.ok(last.engineRpm > 800 && last.engineRpm < 900, `idle RPM ${last.engineRpm}`);
    assert.equal(report.counters.accelSignReversals, 0);
    assert.equal(report.counters.velocitySignReversals, 0);
    assert.equal(report.counters.clutchTorqueSignReversals, 0);
    assert.equal(report.counters.engineRpmDirectionReversals, 0);
    assert.equal(report.counters.drivenWheelFxSignReversals, 0);
    assert.equal(sim.createSnapshot().vehicle!.diagnostics.numericalSanitizationsCount, 0);
  });

  it('2. progressive throttle (25%, 50%, 100%) yields strictly increasing acceleration', () => {
    const measureEndSpeed = (throttle: number) => {
      const { cmd, step, shiftTo } = createSim();
      step(15);
      shiftTo(1);
      cmd({ type: 'SET_THROTTLE', value: throttle });
      const rec = new LongitudinalDiagnosticsRecorder({ capacity: 300 });
      step(240, rec);
      const r = rec.getReport();
      assert.equal(r.counters.engineRpmDirectionReversals, 0);
      assert.equal(r.counters.velocitySignReversals, 0);
      assert.equal(r.counters.accelSignReversals, 0);
      return r.latestSample!.longitudinalVelocityMS;
    };

    const v25 = measureEndSpeed(0.25);
    const v50 = measureEndSpeed(0.5);
    const v100 = measureEndSpeed(1.0);
    assert.ok(v25 > 1.5, `25% throttle speed ${v25}`);
    assert.ok(v50 > v25 + 1.0, `50% (${v50}) must exceed 25% (${v25})`);
    assert.ok(v100 > v50 + 1.0, `100% (${v100}) must exceed 50% (${v50})`);
  });

  it('3. constant throttle produces smooth, oscillation-free acceleration across gears 1 and 2', () => {
    // 1st gear @ 30%
    {
      const { cmd, step, shiftTo } = createSim();
      step(15);
      shiftTo(1);
      cmd({ type: 'SET_THROTTLE', value: 0.3 });
      const rec = new LongitudinalDiagnosticsRecorder({ capacity: 600 });
      step(540, rec);
      const c = rec.getReport().counters;
      assert.equal(c.accelSignReversals, 0);
      assert.equal(c.velocitySignReversals, 0);
      assert.equal(c.drivenWheelFxSignReversals, 0);
      assert.equal(c.clutchTorqueSignReversals, 0);
      assert.equal(c.engineRpmDirectionReversals, 0);
    }

    // 2nd gear @ 50%
    {
      const { cmd, step, shiftTo } = createSim();
      step(15);
      shiftTo(1);
      cmd({ type: 'SET_THROTTLE', value: 0.5 });
      step(240);
      cmd({ type: 'SET_THROTTLE', value: 0 });
      shiftTo(2);
      cmd({ type: 'SET_THROTTLE', value: 0.5 });
      const rec = new LongitudinalDiagnosticsRecorder({ capacity: 480 });
      step(420, rec);
      const c = rec.getReport().counters;
      assert.equal(c.accelSignReversals, 0);
      assert.equal(c.velocitySignReversals, 0);
      assert.equal(c.drivenWheelFxSignReversals, 0);
      assert.equal(c.clutchTorqueSignReversals, 0);
      assert.equal(c.engineRpmDirectionReversals, 0);
    }
  });

  it('4. full-throttle launch in 1st climbs smoothly to redline with zero bang-bang oscillation', () => {
    const { cmd, step, shiftTo } = createSim();
    step(20);
    shiftTo(1);
    cmd({ type: 'SET_THROTTLE', value: 1.0 });
    const rec = new LongitudinalDiagnosticsRecorder({ capacity: 600 });
    step(570, rec);
    const report = rec.getReport();
    const c = report.counters;

    assert.ok(report.latestSample!.longitudinalVelocityMS > 17, `end vx=${report.latestSample!.longitudinalVelocityMS}`);
    assert.ok(report.latestSample!.engineRpm >= 7350, `end rpm=${report.latestSample!.engineRpm}`);
    assert.equal(c.accelSignReversals, 0);
    assert.equal(c.velocitySignReversals, 0);
    assert.equal(c.drivenWheelFxSignReversals, 0);
    assert.equal(c.clutchTorqueSignReversals, 0);
    assert.equal(c.engineRpmDirectionReversals, 0);
    assert.ok(c.maxAbsClutchTorqueJumpNm < 45, `max clutch jump ${c.maxAbsClutchTorqueJumpNm}`);
    assert.ok(c.maxAbsRpmStep < 45, `max rpm step ${c.maxAbsRpmStep}`);
    // Verify post-lock steady climb (ticks 60..570) has zero sharp torque jumps
    let maxPostLockJump = 0;
    for (let i = 61; i < report.samples.length; i += 1) {
      maxPostLockJump = Math.max(
        maxPostLockJump,
        Math.abs(report.samples[i].clutchTransmittedTorqueNm - report.samples[i - 1].clutchTransmittedTorqueNm),
      );
    }
    assert.ok(maxPostLockJump < 10, `post-lock clutch jump ${maxPostLockJump}`);
  });

  it('5. throttle release decelerates smoothly via engine braking without chatter', () => {
    const { cmd, step, shiftTo } = createSim();
    step(20);
    shiftTo(1);
    cmd({ type: 'SET_THROTTLE', value: 0.8 });
    step(240);
    cmd({ type: 'SET_THROTTLE', value: 0 });
    shiftTo(2);
    cmd({ type: 'SET_THROTTLE', value: 0.8 });
    step(180);

    cmd({ type: 'SET_THROTTLE', value: 0 });
    const rec = new LongitudinalDiagnosticsRecorder({ capacity: 420 });
    step(400, rec);
    const report = rec.getReport();
    const samples = report.samples;
    const peakVx = Math.max(...samples.map((s) => s.longitudinalVelocityMS));
    const endVx = report.latestSample!.longitudinalVelocityMS;

    assert.ok(endVx < peakVx - 0.5, `expected deceleration: peak=${peakVx}, end=${endVx}`);
    assert.ok(report.latestSample!.longitudinalAccelMS2 < -0.1, `expected negative coast accel`);
    assert.equal(report.counters.accelSignReversals, 0);
    assert.equal(report.counters.clutchTorqueSignReversals, 0);
    assert.equal(report.counters.engineRpmDirectionReversals, 0);
  });

  it('6. braking from speed produces predictable deceleration without RPM/clutch chatter', () => {
    const { cmd, step, shiftTo } = createSim();
    step(20);
    shiftTo(1);
    cmd({ type: 'SET_THROTTLE', value: 1.0 });
    step(300);
    cmd({ type: 'SET_THROTTLE', value: 0 });
    cmd({ type: 'SET_BRAKE', value: 0.8 });

    const rec = new LongitudinalDiagnosticsRecorder({ capacity: 500 });
    step(500, rec);
    const report = rec.getReport();
    assert.ok(Math.abs(report.latestSample!.longitudinalVelocityMS) < 0.05);
    assert.ok(report.counters.minAccelMS2 < -7.0, `expected strong braking decel`);
    assert.equal(report.counters.engineRpmDirectionReversals, 0);
    assert.equal(report.counters.velocitySignReversals, 0);
    // At most 1 single torque transition when braking pulls engine down to stall
    assert.ok(report.counters.clutchTorqueSignReversals <= 1);
  });

  it('7. reverse driving remains smooth and oscillation-free', () => {
    const { cmd, step, shiftTo } = createSim();
    step(20);
    shiftTo(-1);
    cmd({ type: 'SET_THROTTLE', value: 0.5 });
    const rec = new LongitudinalDiagnosticsRecorder({ capacity: 400 });
    step(380, rec);
    const report = rec.getReport();

    assert.equal(report.latestSample!.gear, -1);
    assert.ok(report.latestSample!.longitudinalVelocityMS < -5.0);
    assert.equal(report.counters.accelSignReversals, 0);
    assert.equal(report.counters.velocitySignReversals, 0);
    assert.equal(report.counters.drivenWheelFxSignReversals, 0);
    assert.equal(report.counters.clutchTorqueSignReversals, 0);
    assert.equal(report.counters.engineRpmDirectionReversals, 0);
  });

  it('8. combined steering and throttle maintain longitudinal stability', () => {
    const { cmd, step, shiftTo } = createSim();
    step(20);
    shiftTo(1);
    cmd({ type: 'SET_THROTTLE', value: 0.65 });
    step(200);
    cmd({ type: 'SET_THROTTLE', value: 0 });
    shiftTo(2);
    cmd({ type: 'SET_THROTTLE', value: 0.55 });
    cmd({ type: 'SET_STEERING', value: 0.35 });
    const rec = new LongitudinalDiagnosticsRecorder({ capacity: 360 });
    step(360, rec);
    const c = rec.getReport().counters;

    assert.ok(rec.getReport().latestSample!.longitudinalVelocityMS > 8.0);
    assert.ok(rec.getReport().latestSample!.longitudinalVelocityMS > rec.getReport().samples[0].longitudinalVelocityMS + 3.0);
    assert.equal(c.accelSignReversals, 0);
    assert.equal(c.velocitySignReversals, 0);
    assert.equal(c.drivenWheelFxSignReversals, 0);
    assert.equal(c.clutchTorqueSignReversals, 0);
    assert.equal(c.engineRpmDirectionReversals, 0);
  });

  it('9. sustains 60 simulated seconds (7,200 ticks) of driving stably', () => {
    const { sim, cmd, step, shiftTo } = createSim();
    const rec = new LongitudinalDiagnosticsRecorder({ capacity: 120 });

    step(20, rec);
    shiftTo(1, rec);
    cmd({ type: 'SET_THROTTLE', value: 0.7 });
    step(260, rec);
    cmd({ type: 'SET_THROTTLE', value: 0 });
    shiftTo(2, rec);
    cmd({ type: 'SET_THROTTLE', value: 0.65 });
    step(320, rec);
    cmd({ type: 'SET_THROTTLE', value: 0 });
    shiftTo(3, rec);
    cmd({ type: 'SET_THROTTLE', value: 0.55 });
    step(400, rec);
    cmd({ type: 'SET_THROTTLE', value: 0 });
    shiftTo(4, rec);
    cmd({ type: 'SET_THROTTLE', value: 0.45 });
    step(480, rec);
    cmd({ type: 'SET_THROTTLE', value: 0 });
    shiftTo(5, rec);
    cmd({ type: 'SET_THROTTLE', value: 0.38 });
    // Run remaining ticks to hit exactly 7,200 ticks (60 simulated seconds)
    const remaining = 7200 - sim.getCurrentTick();
    assert.ok(remaining > 5000);
    const cruiseRec = new LongitudinalDiagnosticsRecorder({ capacity: 240 });
    step(remaining, cruiseRec);

    const snap = sim.createSnapshot();
    assert.equal(snap.tick, 7200);
    assert.ok(Math.abs(snap.simTimeS - 60.0) < 1e-6);
    assert.ok(Number.isFinite(snap.vehicle!.diagnostics.forwardSpeedMS));
    assert.ok(snap.vehicle!.diagnostics.forwardSpeedMS > 15);
    assert.equal(snap.vehicle!.diagnostics.numericalSanitizationsCount, 0);
    assert.equal(cruiseRec.getReport().counters.accelSignReversals, 0);
    assert.equal(cruiseRec.getReport().counters.velocitySignReversals, 0);
    assert.equal(cruiseRec.getReport().counters.clutchTorqueSignReversals, 0);
    assert.equal(cruiseRec.getReport().counters.drivenWheelFxSignReversals, 0);
    assert.equal(cruiseRec.getReport().counters.engineRpmDirectionReversals, 0);
  });

  it('10. replays identical command sequences with bit-exact determinism', () => {
    const runReplay = () => {
      const { sim, cmd, step, shiftTo } = createSim();
      const rec = new LongitudinalDiagnosticsRecorder({ capacity: 240 });
      step(15, rec);
      shiftTo(1, rec);
      cmd({ type: 'SET_THROTTLE', value: 0.72 });
      step(240, rec);
      cmd({ type: 'SET_THROTTLE', value: 0 });
      shiftTo(2, rec);
      cmd({ type: 'SET_THROTTLE', value: 0.55 });
      step(200, rec);
      cmd({ type: 'SET_THROTTLE', value: 0 });
      cmd({ type: 'SET_BRAKE', value: 0.5 });
      step(120, rec);
      return { snap: sim.createSnapshot(), report: rec.getReport() };
    };

    const a = runReplay();
    const b = runReplay();
    assert.equal(a.snap.tick, b.snap.tick);
    assert.equal(a.snap.engineRpm, b.snap.engineRpm);
    assert.equal(a.snap.clutchTransmittedTorqueNm, b.snap.clutchTransmittedTorqueNm);
    assert.equal(a.snap.totalTractiveForceN, b.snap.totalTractiveForceN);
    assert.equal(a.snap.vehicle!.positionWorldM.x, b.snap.vehicle!.positionWorldM.x);
    assert.equal(a.snap.vehicle!.diagnostics.forwardSpeedMS, b.snap.vehicle!.diagnostics.forwardSpeedMS);
    assert.deepEqual(a.report.counters, b.report.counters);
  });
});
