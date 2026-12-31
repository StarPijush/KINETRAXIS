import assert from 'node:assert/strict';
import test from 'node:test';
import {
  babylonToIsoPositionInto,
  computeIsoHeadingRad,
  computeWheelSpinRadBabylon,
  computeWheelSteerRadBabylon,
  isoToBabylonPosition,
  isoToBabylonQuat,
  lerpAngleRad,
  rotateVecByQuat,
  slerpQuatInto,
  type QuatLike,
  type Vec3Like,
} from '../../src/rendering/driving/CoordinateMapping';
import { SnapshotInterpolator } from '../../src/rendering/driving/SnapshotInterpolator';
import { SNAPSHOT_PROTOCOL_ID, SNAPSHOT_SCHEMA_VERSION } from '../../src/simulation/snapshots/SnapshotVersion';
import type { SimulationSnapshot } from '../../src/simulation/snapshots/SimulationSnapshot';

function assertVecClose(a: Vec3Like, b: Vec3Like, eps = 1e-6, label = ''): void {
  assert.ok(Math.abs(a.x - b.x) < eps, `${label} x: ${a.x} !== ${b.x}`);
  assert.ok(Math.abs(a.y - b.y) < eps, `${label} y: ${a.y} !== ${b.y}`);
  assert.ok(Math.abs(a.z - b.z) < eps, `${label} z: ${a.z} !== ${b.z}`);
}

function makeAxisAngleQuat(ax: number, ay: number, az: number, angleRad: number): QuatLike {
  const half = angleRad * 0.5;
  const s = Math.sin(half);
  const len = Math.hypot(ax, ay, az);
  return { x: (ax / len) * s, y: (ay / len) * s, z: (az / len) * s, w: Math.cos(half) };
}

function makeSnapshot(tick: number, simTimeS: number, xM: number, yawRad = 0, spinRad = 0): SimulationSnapshot {
  const q = makeAxisAngleQuat(0, 0, 1, yawRad);
  const makeWheel = (index: 0 | 1 | 2 | 3, corner: 'FL' | 'FR' | 'RL' | 'RR', isFront: boolean, isLeft: boolean) => ({
    index,
    corner,
    isFront,
    isLeft,
    isDriven: !isFront,
    radiusM: 0.317,
    hubPositionWorldM: { x: xM + (isFront ? 1.285 : -1.185), y: isLeft ? 0.83 : -0.83, z: 0.317 },
    spinAngleRad: spinRad,
    angularVelocityRadS: 10,
    steerAngleRad: isFront ? 0.12 : 0,
    suspensionLengthM: 0.3,
    suspensionCompressionM: 0.04,
    suspensionCompressionRatio: 0.28,
    suspensionVelocityMS: 0,
    suspensionForceN: 3100,
    suspensionSpringForceN: 3100,
    suspensionDampingForceN: 0,
    suspensionBumpStopForceN: 0,
    staticRideHeightErrorM: 0,
    travelUtilization: 0.28,
    bumpStopActive: false,
    inContact: true,
    contactPointWorldM: { x: xM + (isFront ? 1.285 : -1.185), y: isLeft ? 0.83 : -0.83, z: 0 },
    contactNormalWorld: { x: 0, y: 0, z: 1 },
    normalForceN: 3100,
    slipRatio: 0.01,
    slipAngleRad: 0.0,
    longitudinalForceN: 100,
    lateralForceN: 0,
    rollingResistanceN: 15,
    frictionUtilization: 0.05,
    tyreReactionTorqueNm: -31,
    brakeTorqueNm: 0,
    driveTorqueNm: 40,
  });

  return {
    protocol: SNAPSHOT_PROTOCOL_ID,
    version: SNAPSHOT_SCHEMA_VERSION,
    tick,
    simTimeS,
    simulationStatus: 'RUNNING',
    engineRpm: 2500,
    engineTorqueNm: 140,
    enginePowerWatts: 36650,
    engineStatus: 'RUNNING',
    throttle: 0.4,
    brake: 0,
    clutch: 0,
    clutchEngagement: 1,
    clutchSlipRadS: 0,
    clutchTransmittedTorqueNm: 140,
    handbrake: 0,
    steer: 0.2,
    selectedGear: 2,
    transmissionInputRpm: 2500,
    transmissionOutputRpm: 1200,
    differentialOutputTorqueNm: 380,
    wheelAngularVelocitiesRadS: [10, 10, 10, 10],
    wheelTorquesNm: [0, 0, 190, 190],
    wheels: [],
    totalTractiveForceN: 200,
    estimatedLongitudinalSpeedMS: 3.17,
    fuelFlowKgS: 0.002,
    boostGaugePa: 0,
    warnings: [],
    diagnostics: {
      tick,
      simTimeS,
      fixedHz: 120,
      fixedDtS: 1 / 120,
      simulationSpeed: 1,
      paused: false,
      lastTickDurationMs: 0.04,
      avgTickDurationMs: 0.05,
      p95TickDurationMs: 0.08,
      maxTickDurationMs: 0.2,
      workerUtilizationRatio: 0.006,
      totalTicksExecuted: tick,
      overloadCount: 0,
      totalDroppedTimeS: 0,
      snapshotCount: tick,
      snapshotHzEstimate: 60,
      bufferAllocationCount: 1,
      activeTransport: 'transferable',
      crossOriginIsolated: false,
      commandQueueDepth: 0,
      commandsProcessed: 0,
      commandsRejected: 0,
      duplicateCommandsRejected: 0,
    },
    vehicle: {
      vehicleId: 'KX-01',
      positionWorldM: { x: xM, y: 0, z: 0.51 },
      orientation: q,
      linearVelocityWorldMS: { x: 3.17, y: 0, z: 0 },
      angularVelocityWorldRadS: { x: 0, y: 0, z: 0 },
      linearAccelerationWorldMS2: { x: 0, y: 0, z: 0 },
      angularAccelerationWorldRadS2: { x: 0, y: 0, z: 0 },
      steerInput: 0.2,
      steeringCenterAngleRad: 0.12,
      frontLeftSteerAngleRad: 0.12,
      frontRightSteerAngleRad: 0.11,
      wheels: [
        makeWheel(0, 'FL', true, true),
        makeWheel(1, 'FR', true, false),
        makeWheel(2, 'RL', false, true),
        makeWheel(3, 'RR', false, false),
      ],
      diagnostics: {
        forwardSpeedMS: 3.17,
        lateralSpeedMS: 0,
        verticalSpeedMS: 0,
        totalSpeedMS: 3.17,
        rollAngleRad: 0,
        pitchAngleRad: 0,
        yawAngleRad: yawRad,
        yawRateRadS: 0,
        longitudinalAccelMS2: 0,
        lateralAccelMS2: 0,
        totalNormalLoadN: 12400,
        frontAxleNormalLoadN: 6000,
        rearAxleNormalLoadN: 6400,
        leftSideNormalLoadN: 6200,
        rightSideNormalLoadN: 6200,
        wheelsInContactCount: 4,
        numericalSanitizationsCount: 0,
        maxCompressionM: 0.04,
        maxExtensionM: 0,
        travelLimitHitsCount: 0,
        bumpStopHitsCount: 0,
        contactLossEventsCount: 0,
        maxNormalLoadN: 3100,
        maxNormalLoadDeltaN: 0,
        invalidForceCount: 0,
      },
    },
  };
}

test('ISO 8855 <-> Babylon.js position mapping preserves axes and round-trips', () => {
  assertVecClose(isoToBabylonPosition({ x: 1, y: 0, z: 0 }), { x: 0, y: 0, z: 1 }, 1e-9, 'forward');
  assertVecClose(isoToBabylonPosition({ x: 0, y: 1, z: 0 }), { x: -1, y: 0, z: 0 }, 1e-9, 'left');
  assertVecClose(isoToBabylonPosition({ x: 0, y: 0, z: 1 }), { x: 0, y: 1, z: 0 }, 1e-9, 'up');

  const roundTrip: Vec3Like = { x: 0, y: 0, z: 0 };
  const orig: Vec3Like = { x: 14.5, y: -3.2, z: 0.51 };
  babylonToIsoPositionInto(isoToBabylonPosition(orig), roundTrip);
  assertVecClose(roundTrip, orig, 1e-9, 'roundtrip');
});

test('ISO 8855 -> Babylon.js quaternion mapping matches yaw, pitch, and roll handedness', () => {
  // Yaw LEFT by +90° around ISO +Z -> forward (ISO +X -> Babylon +Z) must map to left (ISO +Y -> Babylon -X)
  const yawQ = makeAxisAngleQuat(0, 0, 1, Math.PI / 2);
  const babYawFwd = rotateVecByQuat({ x: 0, y: 0, z: 1 }, isoToBabylonQuat(yawQ));
  assertVecClose(babYawFwd, { x: -1, y: 0, z: 0 }, 1e-6, 'yaw left');

  // Pitch DOWN by +30° around ISO +Y (left) -> nose dives toward Babylon -Y
  const pitchAngle = Math.PI / 6;
  const pitchQ = makeAxisAngleQuat(0, 1, 0, pitchAngle);
  const babPitchFwd = rotateVecByQuat({ x: 0, y: 0, z: 1 }, isoToBabylonQuat(pitchQ));
  assert.ok(babPitchFwd.y < -0.45, `pitch down should lower nose Y, got ${babPitchFwd.y}`);

  // Roll RIGHT DOWN / LEFT UP by +25° around ISO +X (forward) -> left (-X) lifts toward +Y
  const rollAngle = (25 * Math.PI) / 180;
  const rollQ = makeAxisAngleQuat(1, 0, 0, rollAngle);
  const babLeftVec = rotateVecByQuat({ x: -1, y: 0, z: 0 }, isoToBabylonQuat(rollQ));
  assert.ok(babLeftVec.y > 0.35, `positive roll should lift left side, got ${babLeftVec.y}`);

  assert.ok(Math.abs(computeIsoHeadingRad(yawQ) - Math.PI / 2) < 1e-6);
});

test('Wheel steer and spin sign conventions match Babylon.js left-handed axes', () => {
  // Positive ISO steer = LEFT turn = negative Y rotation in LH Babylon
  assert.equal(computeWheelSteerRadBabylon(0.25), -0.25);
  assert.equal(computeWheelSteerRadBabylon(Number.NaN), 0);
  // Positive ISO spin = forward rolling = positive X rotation in LH Babylon (+Y rolls toward +Z)
  assert.equal(computeWheelSpinRadBabylon(12.3), 12.3);
  assert.equal(computeWheelSpinRadBabylon(Number.POSITIVE_INFINITY), 0);
});

test('slerpQuatInto and lerpAngleRad handle shortest arc across sign flips and ±π', () => {
  const a = { x: 0, y: 0, z: 0, w: 1 };
  const b = { x: 0, y: 0, z: 0, w: -1 }; // Same orientation, negated hemisphere
  const out = { x: 0, y: 0, z: 0, w: 1 };
  slerpQuatInto(a, b, 0.5, out);
  const len = Math.hypot(out.x, out.y, out.z, out.w);
  assert.ok(Math.abs(len - 1) < 1e-6);
  assert.ok(Math.abs(out.w) > 0.999);

  const wrapped = lerpAngleRad(Math.PI - 0.1, -Math.PI + 0.1, 0.5);
  assert.ok(Math.abs(Math.abs(wrapped) - Math.PI) < 0.05, `expected near ±π, got ${wrapped}`);
});

test('SnapshotInterpolator interpolates smoothly, clamps [0,1], holds when paused, and snaps on reset', () => {
  const interp = new SnapshotInterpolator();
  assert.equal(interp.sample(0), null);

  const s1 = makeSnapshot(10, 0.1, 0, 0, 0);
  const s2 = makeSnapshot(12, 0.116667, 10, 0.2, 4);
  assert.equal(interp.push(s1, 100), true);
  assert.equal(interp.push(s2, 116.667), true);

  // Midpoint interpolation
  const mid = interp.sample(116.667 + 8.3335, false)!;
  assert.ok(mid.positionWorldM.x > 4.5 && mid.positionWorldM.x < 5.5, `expected ~5m, got ${mid.positionWorldM.x}`);
  assert.ok(mid.wheels[0].spinAngleRad > 1.8 && mid.wheels[0].spinAngleRad < 2.2);

  // Extrapolation clamp (> interval -> alpha clamped to 1)
  const clamped = interp.sample(500, false)!;
  assert.equal(clamped.alpha, 1);
  assert.equal(clamped.positionWorldM.x, 10);

  // Paused holds at latest snapshot
  const pausedPose = interp.sample(116.667, true)!;
  assert.equal(pausedPose.positionWorldM.x, 10);

  // Reset / tick rollback snaps immediately with zero stale blend
  const sReset = makeSnapshot(0, 0, 0, 0, 0);
  assert.equal(interp.push(sReset, 600), true);
  const afterReset = interp.sample(601, false)!;
  assert.equal(afterReset.positionWorldM.x, 0);
  assert.equal(afterReset.tick, 0);
});

test('SnapshotInterpolator rejects malformed or non-finite snapshots cleanly', () => {
  const interp = new SnapshotInterpolator();
  const valid = makeSnapshot(1, 0.01, 2.0);
  assert.equal(interp.push(valid, 10), true);

  const badPos = makeSnapshot(2, 0.02, Number.NaN);
  assert.equal(interp.push(badPos, 20), false);

  const missingVehicle = { ...makeSnapshot(3, 0.03, 5.0), vehicle: undefined };
  assert.equal(interp.push(missingVehicle, 30), false);

  assert.equal(interp.getRejectedCount(), 2);
  const pose = interp.sample(40, false)!;
  assert.equal(pose.positionWorldM.x, 2.0, 'valid state preserved after rejected snapshots');
});
