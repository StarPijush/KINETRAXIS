import assert from 'node:assert/strict';
import test from 'node:test';
import { getEngineArchitecture } from '../../src/engine/architecture/engineArchitectures';
import { buildDefaultEngineConfig } from '../../src/engine/library/EngineLibraryTypes';
import {
  compileWorkshopDrivetrainProfile,
  compileWorkshopEngineProfile,
} from '../../src/engine/performance/EnginePerformanceBridge';
import { createKx01VehicleConfig } from '../../src/simulation/vehicle/VehicleConfig';
import { SimulationRuntime } from '../../src/simulation/runtime/SimulationRuntime';
import {
  isoToBabylonPosition,
  isoToBabylonQuat,
  rotateVecByQuat,
} from '../../src/rendering/driving/CoordinateMapping';
import { SnapshotInterpolator } from '../../src/rendering/driving/SnapshotInterpolator';

function createKx01Runtime() {
  const arch = getEngineArchitecture('I4');
  const cfg = buildDefaultEngineConfig(arch);
  const { profile: engineProfile } = compileWorkshopEngineProfile(cfg, arch, {
    id: 'kx01_i4',
    name: 'KX-01 Stock I4',
  });
  const drivetrainProfile = compileWorkshopDrivetrainProfile(cfg, engineProfile);
  const vehicleConfig = createKx01VehicleConfig();

  const runtime = new SimulationRuntime();
  runtime.initialize({
    engineProfile,
    drivetrainProfile,
    vehicleConfig,
    config: { fixedHz: 120, snapshotEveryTicks: 2 },
  });
  runtime.start();
  return { runtime, vehicleConfig };
}

function stepRuntime(runtime: SimulationRuntime, seconds: number): void {
  runtime.stepDeterministicTicks(Math.round(seconds * 120));
}

test('KX-01 settles on KXPG-01 ground (y = 0) with all 4 wheel bottoms aligned to ground', () => {
  const { runtime } = createKx01Runtime();
  runtime.enqueueCommand({ type: 'SELECT_GEAR', sequence: 1, gear: 0 });
  stepRuntime(runtime, 2.0);

  const snap = runtime.createSnapshot();
  assert.ok(snap.vehicle, 'snapshot must carry VehicleSnapshot');
  assert.equal(snap.vehicle.diagnostics.wheelsInContactCount, 4);

  const babPos = isoToBabylonPosition(snap.vehicle.positionWorldM);
  assert.ok(babPos.y > 0.4 && babPos.y < 0.7, `expected CoM height ~0.51m, got ${babPos.y}`);

  for (const w of snap.vehicle.wheels) {
    const hubBab = isoToBabylonPosition(w.hubPositionWorldM);
    const wheelBottomY = hubBab.y - w.radiusM;
    assert.ok(
      Math.abs(wheelBottomY) < 0.03,
      `wheel ${w.corner} bottom should sit at y=0, got ${wheelBottomY.toFixed(4)}`,
    );
  }
});

test('KX-01 accelerates forward, spins wheels forward, turns left, brakes, reverses, and resets cleanly', () => {
  const { runtime } = createKx01Runtime();
  const interp = new SnapshotInterpolator();
  let seq = 1;

  // Launch in 1st gear with proper manual clutch actuation and full throttle
  runtime.enqueueCommand({ type: 'SET_CLUTCH', sequence: seq++, value: 1.0 });
  runtime.enqueueCommand({ type: 'SELECT_GEAR', sequence: seq++, gear: 1 });
  runtime.stepDeterministicTicks(1);
  runtime.enqueueCommand({ type: 'SET_CLUTCH', sequence: seq++, value: 0.0 });
  runtime.enqueueCommand({ type: 'SET_THROTTLE', sequence: seq++, value: 1.0 });
  stepRuntime(runtime, 2.0);

  const accelSnap = runtime.createSnapshot();
  assert.equal(interp.push(accelSnap, 2000), true);
  assert.ok(accelSnap.vehicle!.positionWorldM.x > 1.0, `expected forward displacement, got ${accelSnap.vehicle!.positionWorldM.x}`);
  const babFwdPos = isoToBabylonPosition(accelSnap.vehicle!.positionWorldM);
  assert.ok(babFwdPos.z > 1.0, `Babylon +Z must reflect forward travel, got ${babFwdPos.z}`);
  assert.ok(
    accelSnap.vehicle!.wheels[2].angularVelocityRadS > 10.0 &&
      accelSnap.vehicle!.wheels[2].spinAngleRad >= 0 &&
      accelSnap.vehicle!.wheels[2].spinAngleRad < Math.PI * 2,
    `rear driven wheel must spin forward (+rad/s), got omega=${accelSnap.vehicle!.wheels[2].angularVelocityRadS} angle=${accelSnap.vehicle!.wheels[2].spinAngleRad}`,
  );
  assert.ok(accelSnap.vehicle!.diagnostics.forwardSpeedMS > 1.0, 'forward speed must increase');

  // Steer LEFT (+1 ISO) -> vehicle must yaw toward ISO +Y (Babylon -X)
  runtime.enqueueCommand({ type: 'SET_STEERING', sequence: seq++, value: 1.0 });
  runtime.enqueueCommand({ type: 'SET_THROTTLE', sequence: seq++, value: 0.6 });
  stepRuntime(runtime, 1.5);

  const turnSnap = runtime.createSnapshot();
  assert.ok(turnSnap.vehicle!.diagnostics.yawAngleRad > 0.05, `expected left yaw > 0, got ${turnSnap.vehicle!.diagnostics.yawAngleRad}`);
  const babFwdDir = rotateVecByQuat({ x: 0, y: 0, z: 1 }, isoToBabylonQuat(turnSnap.vehicle!.orientation));
  assert.ok(babFwdDir.x < -0.04, `left turn must aim Babylon forward toward -X, got ${babFwdDir.x}`);

  // Brake to slow down sharply
  const speedBeforeBrake = turnSnap.vehicle!.diagnostics.forwardSpeedMS;
  runtime.enqueueCommand({ type: 'SET_THROTTLE', sequence: seq++, value: 0 });
  runtime.enqueueCommand({ type: 'SET_BRAKE', sequence: seq++, value: 1.0 });
  stepRuntime(runtime, 2.0);

  const brakeSnap = runtime.createSnapshot();
  assert.ok(
    brakeSnap.vehicle!.diagnostics.forwardSpeedMS < speedBeforeBrake * 0.25,
    `expected sharp braking from ${speedBeforeBrake.toFixed(2)} to <${(speedBeforeBrake * 0.25).toFixed(2)}, got ${brakeSnap.vehicle!.diagnostics.forwardSpeedMS.toFixed(2)}`,
  );

  // Reset restores pose & interpolator snaps immediately with no stale jump
  runtime.reset();
  runtime.start();
  const resetSnap = runtime.createSnapshot();
  assert.equal(resetSnap.tick, 0);
  assert.ok(Math.abs(resetSnap.vehicle!.positionWorldM.x) < 1e-6);
  assert.equal(interp.push(resetSnap, 6000), true);
  assert.ok(Math.abs(interp.sample(6010, false)!.positionWorldM.x) < 1e-6);

  // Reverse gear drives backward along ISO -X (Babylon -Z)
  seq = 1;
  runtime.enqueueCommand({ type: 'SET_CLUTCH', sequence: seq++, value: 1.0 });
  runtime.enqueueCommand({ type: 'SELECT_GEAR', sequence: seq++, gear: -1 });
  runtime.stepDeterministicTicks(1);
  runtime.enqueueCommand({ type: 'SET_CLUTCH', sequence: seq++, value: 0.0 });
  runtime.enqueueCommand({ type: 'SET_THROTTLE', sequence: seq++, value: 0.7 });
  stepRuntime(runtime, 1.5);
  const revSnap = runtime.createSnapshot();
  assert.ok(
    revSnap.vehicle!.positionWorldM.x < -0.5,
    `expected reverse travel (< -0.5m), got ${revSnap.vehicle!.positionWorldM.x}`,
  );
  assert.ok(isoToBabylonPosition(revSnap.vehicle!.positionWorldM).z < -0.5);
});

test('KX-01 handbrake resists rolling while parked in neutral', () => {
  const { runtime } = createKx01Runtime();
  runtime.enqueueCommand({ type: 'SET_CLUTCH', sequence: 1, value: 1.0 });
  runtime.enqueueCommand({ type: 'SELECT_GEAR', sequence: 2, gear: 1 });
  runtime.stepDeterministicTicks(1);
  runtime.enqueueCommand({ type: 'SET_CLUTCH', sequence: 3, value: 0.0 });
  runtime.enqueueCommand({ type: 'SET_THROTTLE', sequence: 4, value: 0.8 });
  stepRuntime(runtime, 1.5);

  const moving = runtime.createSnapshot().vehicle!.diagnostics.forwardSpeedMS;
  assert.ok(moving > 1.0);

  runtime.enqueueCommand({ type: 'SET_THROTTLE', sequence: 3, value: 0 });
  runtime.enqueueCommand({ type: 'SELECT_GEAR', sequence: 4, gear: 0 });
  runtime.enqueueCommand({ type: 'SET_HANDBRAKE', sequence: 5, value: 1.0 });
  stepRuntime(runtime, 2.5);

  const afterHb = runtime.createSnapshot().vehicle!.diagnostics.forwardSpeedMS;
  assert.ok(afterHb < moving * 0.4, `handbrake should slow vehicle from ${moving.toFixed(2)}, got ${afterHb.toFixed(2)}`);
});

test('KX-01 spawns idling in Neutral without stalling, and RESTART_ENGINE recovers cleanly from stall', () => {
  const { runtime } = createKx01Runtime();
  // Neutral spawn idles stably
  runtime.enqueueCommand({ type: 'SELECT_GEAR', sequence: 1, gear: 0 });
  stepRuntime(runtime, 2.0);
  const idleSnap = runtime.createSnapshot();
  assert.equal(idleSnap.vehicle!.diagnostics.wheelsInContactCount, 4);
  assert.notEqual(idleSnap.engineStatus, 'STALLED', 'Neutral spawn must not stall at idle');
  assert.ok(idleSnap.engineRpm > 400, `expected stable idle RPM > 400, got ${idleSnap.engineRpm}`);

  // Engaging Gear 1 via clutch then dumping clutch at zero throttle stalls realistically
  runtime.enqueueCommand({ type: 'SET_CLUTCH', sequence: 2, value: 1.0 });
  runtime.enqueueCommand({ type: 'SELECT_GEAR', sequence: 3, gear: 1 });
  runtime.stepDeterministicTicks(1);
  runtime.enqueueCommand({ type: 'SET_CLUTCH', sequence: 4, value: 0.0 });
  stepRuntime(runtime, 1.5);
  const stalledSnap = runtime.createSnapshot();
  assert.equal(stalledSnap.engineStatus, 'STALLED', 'expected realistic stall at 0 throttle in Gear 1');

  // Neutral + RESTART_ENGINE recovers smoothly back to idle
  runtime.enqueueCommand({ type: 'SELECT_GEAR', sequence: 5, gear: 0 });
  runtime.enqueueCommand({ type: 'RESTART_ENGINE', sequence: 6 });
  stepRuntime(runtime, 0.5);
  const recoveredSnap = runtime.createSnapshot();
  assert.notEqual(recoveredSnap.engineStatus, 'STALLED', 'RESTART_ENGINE must recover from stall');
  assert.ok(recoveredSnap.engineRpm > 400, `expected recovered idle RPM > 400, got ${recoveredSnap.engineRpm}`);
});
