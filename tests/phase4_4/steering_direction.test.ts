import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getEngineArchitecture } from '../../src/engine/architecture/engineArchitectures';
import { buildDefaultEngineConfig } from '../../src/engine/library/EngineLibraryTypes';
import {
  compileWorkshopDrivetrainProfile,
  compileWorkshopEngineProfile,
} from '../../src/engine/performance/EnginePerformanceBridge';
import {
  isoToBabylonPosition,
  isoToBabylonQuat,
  rotateVecByQuat,
} from '../../src/rendering/driving/CoordinateMapping';
import {
  computeSliderSteer,
  computeWheelSteer,
} from '../../src/rendering/driving/TouchInputState';
import { createKx01VehicleConfig } from '../../src/simulation/vehicle/VehicleConfig';
import { SimulationRuntime } from '../../src/simulation/runtime/SimulationRuntime';

function makeRuntime() {
  const arch = getEngineArchitecture('I4');
  const engineCfg = buildDefaultEngineConfig(arch);
  const { profile: engineProfile } = compileWorkshopEngineProfile(engineCfg, arch, {
    id: 'p44_steer_dir',
    name: 'P4.4 Steer Dir I4',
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

describe('Phase 4.4 — Steering Direction & Sign Consistency', () => {
  it('left steering (+1) produces positive yaw, +Y ISO trajectory, and Babylon -X forward heading', () => {
    const rt = makeRuntime();
    let seq = shiftWithClutch(rt, 1, 1);
    rt.enqueueCommand({ sequence: seq++, type: 'SET_THROTTLE', value: 0.7 });
    rt.stepDeterministicTicks(180);

    rt.enqueueCommand({ sequence: seq++, type: 'SET_STEERING', value: 1.0 });
    rt.stepDeterministicTicks(120);
    const snap = rt.createSnapshot().vehicle!;

    assert.ok(snap.frontLeftSteerAngleRad > 0.1, 'FL wheel must angle left (+rad)');
    assert.ok(snap.frontRightSteerAngleRad > 0.1, 'FR wheel must angle left (+rad)');
    assert.ok(
      snap.frontLeftSteerAngleRad > snap.frontRightSteerAngleRad,
      'Ackermann inner FL wheel must turn sharper than outer FR on left turn',
    );
    assert.ok(snap.diagnostics.yawRateRadS > 0.05, 'left turn must produce positive ISO yaw rate');
    assert.ok(snap.diagnostics.yawAngleRad > 0.05, 'left turn must accumulate positive yaw angle');
    assert.ok(snap.positionWorldM.y > 0.2, 'left turn must move vehicle toward ISO +Y');

    const babPos = isoToBabylonPosition(snap.positionWorldM);
    const babFwd = rotateVecByQuat({ x: 0, y: 0, z: 1 }, isoToBabylonQuat(snap.orientation));
    assert.ok(babPos.x < -0.2, 'Babylon position must curve left (-X)');
    assert.ok(babFwd.x < -0.05, 'Babylon forward vector must aim left (-X)');
  });

  it('right steering (-1) mirrors left steering symmetrically with negative yaw and -Y ISO trajectory', () => {
    const rtL = makeRuntime();
    let seqL = shiftWithClutch(rtL, 1, 1);
    rtL.enqueueCommand({ sequence: seqL++, type: 'SET_THROTTLE', value: 0.65 });
    rtL.stepDeterministicTicks(180);
    rtL.enqueueCommand({ sequence: seqL++, type: 'SET_STEERING', value: 0.6 });
    rtL.stepDeterministicTicks(120);
    const left = rtL.createSnapshot().vehicle!;

    const rtR = makeRuntime();
    let seqR = shiftWithClutch(rtR, 1, 1);
    rtR.enqueueCommand({ sequence: seqR++, type: 'SET_THROTTLE', value: 0.65 });
    rtR.stepDeterministicTicks(180);
    rtR.enqueueCommand({ sequence: seqR++, type: 'SET_STEERING', value: -0.6 });
    rtR.stepDeterministicTicks(120);
    const right = rtR.createSnapshot().vehicle!;

    assert.ok(right.frontLeftSteerAngleRad < -0.05 && right.frontRightSteerAngleRad < -0.05);
    assert.ok(
      Math.abs(right.frontRightSteerAngleRad) > Math.abs(right.frontLeftSteerAngleRad),
      'Ackermann inner FR wheel must turn sharper than outer FL on right turn',
    );
    assert.ok(Math.abs(left.diagnostics.yawAngleRad + right.diagnostics.yawAngleRad) < 1e-4);
    assert.ok(Math.abs(left.diagnostics.yawRateRadS + right.diagnostics.yawRateRadS) < 1e-4);
    assert.ok(Math.abs(left.positionWorldM.y + right.positionWorldM.y) < 1e-3);
  });

  it('zero steering tracks straight ahead with zero yaw drift and zero lateral slide', () => {
    const rt = makeRuntime();
    let seq = shiftWithClutch(rt, 1, 1);
    rt.enqueueCommand({ sequence: seq++, type: 'SET_THROTTLE', value: 0.7 });
    rt.stepDeterministicTicks(360);
    const v = rt.createSnapshot().vehicle!;
    assert.ok(v.positionWorldM.x > 5);
    assert.ok(Math.abs(v.positionWorldM.y) < 1e-6);
    assert.ok(Math.abs(v.diagnostics.yawAngleRad) < 1e-6);
    assert.ok(Math.abs(v.diagnostics.yawRateRadS) < 1e-6);
    assert.ok(Math.abs(v.diagnostics.lateralSpeedMS) < 1e-6);
  });

  it('touch wheel and slider steering signs match ISO 8855 (+left, -right)', () => {
    // Rotary wheel: CCW (angle decreases in screen coords y-down) = positive (+left)
    const wheelLeft = computeWheelSteer(-Math.PI / 2, -Math.PI / 2 - 0.5, 0);
    const wheelRight = computeWheelSteer(-Math.PI / 2, -Math.PI / 2 + 0.5, 0);
    assert.ok(wheelLeft > 0, 'CCW wheel drag must steer left (+1)');
    assert.ok(wheelRight < 0, 'CW wheel drag must steer right (-1)');

    // Horizontal slider: left edge = +1 (left), right edge = -1 (right)
    assert.equal(computeSliderSteer(0, 0, 200), 1);
    assert.equal(computeSliderSteer(100, 0, 200), 0);
    assert.equal(computeSliderSteer(200, 0, 200), -1);
  });

  it('reverse gear with left front wheel angle swings vehicle nose right (-yaw)', () => {
    const rt = makeRuntime();
    let seq = shiftWithClutch(rt, 1, -1);
    rt.enqueueCommand({ sequence: seq++, type: 'SET_THROTTLE', value: 0.5 });
    rt.enqueueCommand({ sequence: seq++, type: 'SET_STEERING', value: 0.8 });
    rt.stepDeterministicTicks(180);
    const v = rt.createSnapshot().vehicle!;
    assert.ok(v.positionWorldM.x < -1.0, 'vehicle must move backward in Reverse');
    assert.ok(v.diagnostics.yawRateRadS < -0.05, 'backing up with front wheels left produces negative yaw');
  });
});
