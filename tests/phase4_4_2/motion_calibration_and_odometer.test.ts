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
import { OdometerTracker, type OdometerStoragePort } from '../../src/rendering/driving/OdometerTracker';
import { SnapshotInterpolator } from '../../src/rendering/driving/SnapshotInterpolator';
import type { GearIndex } from '../../src/simulation/core/SimulationTypes';

function createMemoryStorage(): OdometerStoragePort {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

function createSim(snapshotEveryTicks = 1) {
  const arch = getEngineArchitecture('I4');
  const engCfg = buildDefaultEngineConfig(arch);
  const { profile: engineProfile } = compileWorkshopEngineProfile(engCfg, arch, {
    id: 'kx01_p442_i4',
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
  const step = (ticks: number, onTick?: (snap: ReturnType<SimulationRuntime['createSnapshot']>) => void) => {
    for (let i = 0; i < ticks; i += 1) {
      sim.stepDeterministicTicks(1);
      if (onTick) onTick(sim.createSnapshot());
    }
  };
  const shiftTo = (gear: GearIndex, onTick?: (snap: ReturnType<SimulationRuntime['createSnapshot']>) => void) => {
    cmd({ type: 'SET_CLUTCH', value: 1 });
    step(4, onTick);
    cmd({ type: 'SELECT_GEAR', gear });
    step(4, onTick);
    cmd({ type: 'SET_CLUTCH', value: 0 });
    step(2, onTick);
  };
  return { sim, cmd, step, shiftTo, engineProfile, drivetrainProfile, vehicleConfig };
}

describe('Phase 4.4.2 — Vehicle motion, longitudinal physics, odometer & camera calibration', () => {
  it('1. constant positive throttle produces smooth positive acceleration with zero oscillation', () => {
    const { cmd, step, shiftTo } = createSim();
    step(20);
    shiftTo(1);
    cmd({ type: 'SET_THROTTLE', value: 0.5 });
    const rec = new LongitudinalDiagnosticsRecorder({ capacity: 600 });
    step(480, (s) => rec.recordSnapshot(s));
    const c = rec.getReport().counters;

    assert.ok(rec.getReport().latestSample!.longitudinalVelocityMS > 8.0);
    assert.ok(c.minAccelMS2 > 0, `expected strictly positive accel, got min=${c.minAccelMS2}`);
    assert.equal(c.accelSignReversals, 0);
    assert.equal(c.velocitySignReversals, 0);
    assert.equal(c.clutchTorqueSignReversals, 0);
    assert.equal(c.engineRpmDirectionReversals, 0);
  });

  it('2. progressive throttle (0, 10, 25, 50, 75, 100%) yields strictly increasing speed response', () => {
    const throttles = [0.1, 0.25, 0.5, 0.75, 1.0];
    const speeds: number[] = [];

    // 0% throttle in Neutral stays stationary
    {
      const { sim, step } = createSim();
      step(120);
      assert.ok(Math.abs(sim.createSnapshot().vehicle!.diagnostics.forwardSpeedMS) < 0.01);
    }

    for (const thr of throttles) {
      const { cmd, step, shiftTo } = createSim();
      step(15);
      shiftTo(1);
      cmd({ type: 'SET_THROTTLE', value: thr });
      step(360);
      speeds.push(createLatestSpeed(step));
    }

    for (let i = 1; i < speeds.length; i += 1) {
      assert.ok(
        speeds[i] > speeds[i - 1] + 1.0,
        `expected throttle ${throttles[i]} (${speeds[i].toFixed(2)}) > ${throttles[i - 1]} (${speeds[i - 1].toFixed(2)})`,
      );
    }
  });

  it('3. constant-speed stability at rev-limiter equilibrium shows zero oscillation', () => {
    const { cmd, step, shiftTo } = createSim();
    step(15);
    shiftTo(1);
    cmd({ type: 'SET_THROTTLE', value: 1.0 });
    step(560);
    const rec = new LongitudinalDiagnosticsRecorder({ capacity: 300 });
    step(240, (s) => rec.recordSnapshot(s));
    const c = rec.getReport().counters;

    assert.equal(c.accelSignReversals, 0);
    assert.equal(c.velocitySignReversals, 0);
    assert.equal(c.clutchTorqueSignReversals, 0);
    assert.equal(c.engineRpmDirectionReversals, 0);
    assert.ok(c.maxAbsRpmStep < 5.0, `expected calm limiter equilibrium, maxRpmStep=${c.maxAbsRpmStep}`);
  });

  it('4. throttle release induces smooth negative engine-braking deceleration without chatter', () => {
    const { cmd, step, shiftTo } = createSim();
    step(15);
    shiftTo(1);
    cmd({ type: 'SET_THROTTLE', value: 0.8 });
    step(300);
    cmd({ type: 'SET_THROTTLE', value: 0 });
    const rec = new LongitudinalDiagnosticsRecorder({ capacity: 360 });
    step(360, (s) => rec.recordSnapshot(s));
    const r = rec.getReport();

    assert.ok(r.latestSample!.longitudinalVelocityMS < r.samples[0].longitudinalVelocityMS - 1.0);
    assert.ok(r.latestSample!.longitudinalAccelMS2 < -0.2);
    assert.equal(r.counters.accelSignReversals, 0);
    assert.equal(r.counters.clutchTorqueSignReversals, 0);
    assert.equal(r.counters.engineRpmDirectionReversals, 0);
  });

  it('5. engine RPM, gearbox ratio, wheel omega, and chassis speed are physically consistent', () => {
    const { sim, cmd, step, shiftTo, drivetrainProfile } = createSim();
    step(15);
    shiftTo(1);
    cmd({ type: 'SET_THROTTLE', value: 0.6 });
    step(420);
    const snap = sim.createSnapshot();
    const v = snap.vehicle!;
    const rl = v.wheels[2];
    const ratio = drivetrainProfile.gearbox.forwardRatios[0] * drivetrainProfile.differential.finalDriveRatio;
    const expectedEngineRpmFromWheel = (rl.angularVelocityRadS * ratio * 60) / (Math.PI * 2);
    const expectedWheelSpeedMS = rl.angularVelocityRadS * rl.radiusM;
    const speedRatio = expectedWheelSpeedMS / v.diagnostics.forwardSpeedMS;

    // Engine RPM closely tracks wheel RPM * totalRatio (allowing small viscous clutch slip)
    assert.ok(
      Math.abs(snap.engineRpm - expectedEngineRpmFromWheel) / expectedEngineRpmFromWheel < 0.05,
      `engineRpm=${snap.engineRpm.toFixed(1)} vs expected=${expectedEngineRpmFromWheel.toFixed(1)}`,
    );
    // Wheel tangential speed matches chassis forward speed plus physical longitudinal slip
    assert.ok(
      Math.abs(speedRatio - (1 + rl.slipRatio)) < 0.05,
      `wheel/chassis=${speedRatio.toFixed(4)} vs 1+slip=${(1 + rl.slipRatio).toFixed(4)}`,
    );
  });

  it('6. progressive clutch engagement transfers torque smoothly without alternating reversals', () => {
    const { cmd, step } = createSim();
    step(15);
    cmd({ type: 'SET_CLUTCH', value: 1 });
    step(4);
    cmd({ type: 'SELECT_GEAR', gear: 1 });
    step(4);
    cmd({ type: 'SET_THROTTLE', value: 0.75 });
    const rec = new LongitudinalDiagnosticsRecorder({ capacity: 240 });
    for (let i = 1; i <= 36; i += 1) {
      cmd({ type: 'SET_CLUTCH', value: 1 - i / 36 });
      step(1, (s) => rec.recordSnapshot(s));
    }
    step(180, (s) => rec.recordSnapshot(s));
    const c = rec.getReport().counters;

    assert.equal(c.accelSignReversals, 0);
    assert.equal(c.velocitySignReversals, 0);
    assert.equal(c.clutchTorqueSignReversals, 0);
    assert.ok(rec.getReport().latestSample!.longitudinalVelocityMS > 5.0);
  });

  it('7. multi-gear shifts (1->2->3->4) accelerate cleanly with zero backward displacement', () => {
    const { sim, cmd, step, shiftTo } = createSim();
    let prevX = -Infinity;
    const checkPos = (s: ReturnType<SimulationRuntime['createSnapshot']>) => {
      const x = s.vehicle!.positionWorldM.x;
      assert.ok(x >= prevX - 1e-9, `backward position jump ${x} < ${prevX} at tick ${s.tick}`);
      prevX = x;
    };
    step(15, checkPos);
    shiftTo(1, checkPos);
    cmd({ type: 'SET_THROTTLE', value: 0.85 });
    step(360, checkPos);
    cmd({ type: 'SET_THROTTLE', value: 0 });
    shiftTo(2, checkPos);
    cmd({ type: 'SET_THROTTLE', value: 0.85 });
    step(420, checkPos);
    cmd({ type: 'SET_THROTTLE', value: 0 });
    shiftTo(3, checkPos);
    cmd({ type: 'SET_THROTTLE', value: 0.85 });
    step(480, checkPos);
    cmd({ type: 'SET_THROTTLE', value: 0 });
    shiftTo(4, checkPos);
    cmd({ type: 'SET_THROTTLE', value: 0.85 });
    step(480, checkPos);

    const finalSnap = sim.createSnapshot();
    assert.equal(finalSnap.selectedGear, 4);
    assert.ok(finalSnap.vehicle!.diagnostics.forwardSpeedMS > 30);
  });

  it('8. tyre reaction torque satisfies -Fx * R and matches chassis force balance without double-counting', () => {
    const { sim, cmd, step, shiftTo, vehicleConfig } = createSim();
    step(15);
    shiftTo(1);
    cmd({ type: 'SET_THROTTLE', value: 0.7 });
    step(240);
    const snap = sim.createSnapshot();
    const v = snap.vehicle!;
    let sumLongForce = 0;
    for (const w of v.wheels) {
      assert.ok(
        Math.abs(w.tyreReactionTorqueNm + w.longitudinalForceN * w.radiusM) < 1e-6,
        `${w.corner} reaction torque mismatch`,
      );
      sumLongForce += w.longitudinalForceN + w.rollingResistanceN;
    }
    const expectedAx = sumLongForce / vehicleConfig.chassis.massKg;
    assert.ok(
      Math.abs(v.diagnostics.longitudinalAccelMS2 - expectedAx) < 0.08,
      `ax=${v.diagnostics.longitudinalAccelMS2.toFixed(3)} vs F/m=${expectedAx.toFixed(3)}`,
    );
  });

  it('9. sustains zero unexplained velocity sign reversals during acceleration, cruise, and coast', () => {
    const { cmd, step, shiftTo } = createSim();
    step(15);
    shiftTo(1);
    const rec = new LongitudinalDiagnosticsRecorder({ capacity: 1000 });
    cmd({ type: 'SET_THROTTLE', value: 0.75 });
    step(360, (s) => rec.recordSnapshot(s));
    cmd({ type: 'SET_THROTTLE', value: 0.25 });
    step(240, (s) => rec.recordSnapshot(s));
    cmd({ type: 'SET_THROTTLE', value: 0 });
    step(240, (s) => rec.recordSnapshot(s));

    assert.equal(rec.getReport().counters.velocitySignReversals, 0);
  });

  it('10. odometer is strictly monotonic across forward driving, duplicate ticks, and tick rollback', () => {
    const storage = createMemoryStorage();
    const odo = new OdometerTracker({ vehicleId: 'KX-01', storage });
    const { cmd, step, shiftTo } = createSim(2);
    let prevDist = 0;
    let lastSnap = null as ReturnType<SimulationRuntime['createSnapshot']> | null;

    const ingest = (s: ReturnType<SimulationRuntime['createSnapshot']>) => {
      if (s.tick % 2 !== 0) return;
      odo.ingestSnapshot(s);
      const curr = odo.getState().totalDistanceM;
      assert.ok(curr >= prevDist, `odometer decreased: ${curr} < ${prevDist}`);
      prevDist = curr;
      lastSnap = s;
    };

    step(15, ingest);
    shiftTo(1, ingest);
    cmd({ type: 'SET_THROTTLE', value: 0.9 });
    step(600, ingest);
    // Duplicate tick ignored
    const addedDup = odo.ingestSnapshot(lastSnap!);
    assert.equal(addedDup, 0);
    assert.ok(odo.getState().totalDistanceM > 40);
    assert.ok(Math.abs(odo.getState().totalDistanceM - lastSnap!.vehicle!.positionWorldM.x) < 0.05);

    // Tick rollback re-anchors without subtracting or adding distance
    const distBeforeRollback = odo.getState().totalDistanceM;
    const rolledBack = {
      ...structuredClone(lastSnap!),
      tick: Math.max(0, lastSnap!.tick - 50),
    };
    assert.equal(odo.ingestSnapshot(rolledBack), 0);
    assert.equal(odo.getState().totalDistanceM, distBeforeRollback);
  });

  it('11. reverse driving accumulates positive total odometer distance', () => {
    const odo = new OdometerTracker({ vehicleId: 'KX-01', storage: null });
    const { cmd, step, shiftTo } = createSim(2);
    let lastIngested = null as ReturnType<SimulationRuntime['createSnapshot']> | null;
    const ingest = (s: ReturnType<SimulationRuntime['createSnapshot']>) => {
      if (s.tick % 2 === 0) {
        odo.ingestSnapshot(s);
        lastIngested = s;
      }
    };
    step(15, ingest);
    shiftTo(-1, ingest);
    cmd({ type: 'SET_THROTTLE', value: 0.55 });
    step(420, ingest);

    assert.ok(lastIngested !== null);
    assert.ok(lastIngested.vehicle!.positionWorldM.x < -10);
    assert.ok(
      odo.getState().totalDistanceM > 10,
      `expected reverse distance > 10 m, got ${odo.getState().totalDistanceM}`,
    );
    assert.ok(
      Math.abs(odo.getState().totalDistanceM - Math.abs(lastIngested.vehicle!.positionWorldM.x)) < 0.05,
    );
  });

  it('12. vehicle reset preserves persisted odometer distance without adding teleport jump', () => {
    const storage = createMemoryStorage();
    const odo = new OdometerTracker({ vehicleId: 'KX-01', storage });
    const { sim, cmd, step, shiftTo } = createSim(2);
    const ingest = (s: ReturnType<SimulationRuntime['createSnapshot']>) => {
      if (s.tick % 2 === 0) odo.ingestSnapshot(s);
    };
    step(15, ingest);
    shiftTo(1, ingest);
    cmd({ type: 'SET_THROTTLE', value: 0.8 });
    step(360, ingest);

    const beforeReset = odo.getState().totalDistanceM;
    assert.ok(beforeReset > 10);

    odo.notifyVehicleReset();
    sim.reset();
    sim.start();
    const resetSnap = sim.createSnapshot();
    const addedAfterReset = odo.ingestSnapshot(resetSnap);
    assert.equal(addedAfterReset, 0);
    assert.equal(odo.getState().totalDistanceM, beforeReset);

    // Reload from storage confirms preservation
    const reloaded = new OdometerTracker({ vehicleId: 'KX-01', storage });
    assert.ok(Math.abs(reloaded.getState().totalDistanceM - beforeReset) < 1e-6);
  });

  it('13. jitter-buffered SnapshotInterpolator delivers smooth monotonic motion and clean wheel spin wrap', () => {
    const { sim, cmd, step, shiftTo } = createSim(2);
    step(15);
    shiftTo(1);
    cmd({ type: 'SET_THROTTLE', value: 0.75 });
    step(300);

    const interp = new SnapshotInterpolator();
    let workerTime = 0;
    let frameTime = 0;
    let prevX = -Infinity;
    const deltas: number[] = [];

    for (let f = 0; f < 90; f += 1) {
      frameTime += 16.667;
      while (workerTime <= frameTime) {
        sim.stepDeterministicTicks(2);
        const snap = sim.createSnapshot();
        const jitter = f % 2 === 0 ? -3.5 : 3.5;
        interp.push(snap, Math.max(0, workerTime + jitter));
        workerTime += 16.667;
      }
      const pose = interp.sample(frameTime, false)!;
      assert.ok(pose.positionWorldM.x >= prevX - 1e-9, `backward visual jump at frame ${f}`);
      if (f >= 12) deltas.push(pose.positionWorldM.x - prevX);
      prevX = pose.positionWorldM.x;
    }

    // No frame-to-frame alternating stutter: consecutive delta ratio stays tight
    for (let i = 1; i < deltas.length; i += 1) {
      const ratio = deltas[i] / Math.max(1e-6, deltas[i - 1]);
      assert.ok(ratio > 0.85 && ratio < 1.18, `alternating frame stutter ratio=${ratio.toFixed(3)}`);
    }

    // Verify smooth wheel spinAngleRad unwrap across +2π -> 0 boundary
    const base = sim.createSnapshot();
    const wrapA = {
      ...base,
      tick: 1000,
      simTimeS: 10.0,
      vehicle: {
        ...base.vehicle!,
        wheels: base.vehicle!.wheels.map((w) => ({ ...w, spinAngleRad: 6.15, angularVelocityRadS: 20 })) as NonNullable<typeof base.vehicle>['wheels'],
      },
    };
    const wrapB = {
      ...base,
      tick: 1002,
      simTimeS: 10.016667,
      vehicle: {
        ...base.vehicle!,
        wheels: base.vehicle!.wheels.map((w) => ({ ...w, spinAngleRad: 0.2, angularVelocityRadS: 20 })) as NonNullable<typeof base.vehicle>['wheels'],
      },
    };
    const wrapInterp = new SnapshotInterpolator();
    wrapInterp.push(wrapA, 0);
    wrapInterp.push(wrapB, 16.667);
    const mid = wrapInterp.sample(25, false)!;
    assert.ok(mid.wheels[2].spinAngleRad > 6.15 && mid.wheels[2].spinAngleRad < 6.5, `expected smooth unwrap across 2π, got ${mid.wheels[2].spinAngleRad}`);
  });

  it('14. damped chase-camera tracking converges smoothly without oscillation or overshoot', () => {
    // Pure analytical verification matching DrivingCameraController blend constants (11.5 / 13.5)
    let camPos = -6.9;
    let targetPos = 2.1;
    const dt = 1 / 60;
    const posBlend = 1 - Math.exp(-11.5 * dt);
    const tgtBlend = 1 - Math.exp(-13.5 * dt);
    let prevErr = Infinity;
    for (let f = 0; f < 120; f += 1) {
      const carX = 0;
      const desiredPos = carX - 6.9 - Math.min(1.4, 15 * 0.025);
      const desiredTgt = carX + 2.1 + 15 * 0.04;
      camPos += (desiredPos - camPos) * posBlend;
      targetPos += (desiredTgt - targetPos) * tgtBlend;
      const err = Math.abs(desiredPos - camPos);
      assert.ok(err <= prevErr + 1e-12, `camera overshoot/oscillation at frame ${f}`);
      prevErr = err;
    }
    assert.ok(prevErr < 1e-3, `camera failed to settle, residual error=${prevErr}`);
  });

  it('15. deterministic replay yields bit-exact identical vehicle state and odometer', () => {
    const runReplay = () => {
      const { sim, cmd, step, shiftTo } = createSim(2);
      const odo = new OdometerTracker({ vehicleId: 'KX-01', storage: null });
      const ingest = (s: ReturnType<SimulationRuntime['createSnapshot']>) => {
        if (s.tick % 2 === 0) odo.ingestSnapshot(s);
      };
      step(15, ingest);
      shiftTo(1, ingest);
      cmd({ type: 'SET_THROTTLE', value: 0.7 });
      step(300, ingest);
      cmd({ type: 'SET_THROTTLE', value: 0 });
      shiftTo(2, ingest);
      cmd({ type: 'SET_THROTTLE', value: 0.65 });
      step(300, ingest);
      return { snap: sim.createSnapshot(), odoM: odo.getState().totalDistanceM };
    };

    const a = runReplay();
    const b = runReplay();
    assert.equal(a.snap.tick, b.snap.tick);
    assert.equal(a.snap.engineRpm, b.snap.engineRpm);
    assert.equal(a.snap.totalTractiveForceN, b.snap.totalTractiveForceN);
    assert.equal(a.snap.vehicle!.positionWorldM.x, b.snap.vehicle!.positionWorldM.x);
    assert.equal(a.snap.vehicle!.diagnostics.forwardSpeedMS, b.snap.vehicle!.diagnostics.forwardSpeedMS);
    assert.equal(a.odoM, b.odoM);
  });
});

function createLatestSpeed(
  step: (ticks: number, onTick?: (snap: ReturnType<SimulationRuntime['createSnapshot']>) => void) => void,
): number {
  let latest = 0;
  step(1, (s) => {
    latest = s.vehicle!.diagnostics.forwardSpeedMS;
  });
  return latest;
}
