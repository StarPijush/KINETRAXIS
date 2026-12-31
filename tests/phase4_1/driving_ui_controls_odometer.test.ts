import assert from 'node:assert/strict';
import test from 'node:test';
import { DrivingInputController } from '../../src/rendering/driving/DrivingInputController';
import {
  OdometerTracker,
  type OdometerStoragePort,
} from '../../src/rendering/driving/OdometerTracker';
import { deriveInstrumentMetrics } from '../../src/screens/Driving/InstrumentCluster';
import { SNAPSHOT_PROTOCOL_ID, SNAPSHOT_SCHEMA_VERSION } from '../../src/simulation/snapshots/SnapshotVersion';
import type { SimulationSnapshot } from '../../src/simulation/snapshots/SimulationSnapshot';
import type { SimulationStatus } from '../../src/simulation/core/SimulationTypes';

function createSinkSpy() {
  const calls: Array<[string, number]> = [];
  return {
    calls,
    setThrottle: (v: number) => calls.push(['throttle', v]),
    setBrake: (v: number) => calls.push(['brake', v]),
    setSteering: (v: number) => calls.push(['steer', v]),
    setHandbrake: (v: number) => calls.push(['handbrake', v]),
    setClutch: (v: number) => calls.push(['clutch', v]),
    selectGear: (g: number) => calls.push(['gear', g]),
  };
}

function createMemoryStorage(): OdometerStoragePort & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => { map.set(k, v); },
  };
}

function makeSnap(params: {
  tick: number;
  x: number;
  y: number;
  z?: number;
  status?: SimulationStatus;
  speedMS?: number;
  rpm?: number;
  gear?: number;
  throttle?: number;
  brake?: number;
  clutch?: number;
  handbrake?: number;
  steer?: number;
  engineStatus?: SimulationSnapshot['engineStatus'];
}): SimulationSnapshot {
  return {
    protocol: SNAPSHOT_PROTOCOL_ID,
    version: SNAPSHOT_SCHEMA_VERSION,
    tick: params.tick,
    simTimeS: params.tick / 120,
    simulationStatus: params.status ?? 'RUNNING',
    engineRpm: params.rpm ?? 2200,
    engineTorqueNm: 145,
    enginePowerWatts: 33400,
    engineStatus: params.engineStatus ?? 'RUNNING',
    throttle: params.throttle ?? 0,
    brake: params.brake ?? 0,
    clutch: params.clutch ?? 0,
    clutchEngagement: 1 - (params.clutch ?? 0),
    clutchSlipRadS: 0,
    clutchTransmittedTorqueNm: 145,
    handbrake: params.handbrake ?? 0,
    steer: params.steer ?? 0,
    selectedGear: params.gear ?? 1,
    transmissionInputRpm: 2200,
    transmissionOutputRpm: 1100,
    differentialOutputTorqueNm: 320,
    wheelAngularVelocitiesRadS: [10, 10, 10, 10],
    wheelTorquesNm: [0, 0, 160, 160],
    wheels: [],
    totalTractiveForceN: 500,
    estimatedLongitudinalSpeedMS: params.speedMS ?? 0,
    fuelFlowKgS: 0.0025,
    boostGaugePa: 0,
    warnings: [],
    diagnostics: {
      tick: params.tick,
      simTimeS: params.tick / 120,
      fixedHz: 120,
      fixedDtS: 1 / 120,
      simulationSpeed: 1,
      paused: params.status === 'PAUSED',
      lastTickDurationMs: 0.04,
      avgTickDurationMs: 0.04,
      p95TickDurationMs: 0.06,
      maxTickDurationMs: 0.1,
      workerUtilizationRatio: 0.005,
      totalTicksExecuted: params.tick,
      overloadCount: 0,
      totalDroppedTimeS: 0,
      snapshotCount: params.tick,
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
      positionWorldM: { x: params.x, y: params.y, z: params.z ?? 0.51 },
      orientation: { x: 0, y: 0, z: 0, w: 1 },
      linearVelocityWorldMS: { x: params.speedMS ?? 0, y: 0, z: 0 },
      angularVelocityWorldRadS: { x: 0, y: 0, z: 0 },
      linearAccelerationWorldMS2: { x: 0, y: 0, z: 0 },
      angularAccelerationWorldRadS2: { x: 0, y: 0, z: 0 },
      steerInput: params.steer ?? 0,
      steeringCenterAngleRad: 0,
      frontLeftSteerAngleRad: 0,
      frontRightSteerAngleRad: 0,
      wheels: [],
      diagnostics: {
        forwardSpeedMS: params.speedMS ?? 0,
        lateralSpeedMS: 0,
        verticalSpeedMS: 0,
        totalSpeedMS: Math.abs(params.speedMS ?? 0),
        rollAngleRad: 0,
        pitchAngleRad: 0,
        yawAngleRad: 0,
        yawRateRadS: 0,
        longitudinalAccelMS2: 0,
        lateralAccelMS2: 0,
        totalNormalLoadN: 12500,
        frontAxleNormalLoadN: 6000,
        rearAxleNormalLoadN: 6500,
        leftSideNormalLoadN: 6250,
        rightSideNormalLoadN: 6250,
        wheelsInContactCount: 4,
        numericalSanitizationsCount: 0,
        maxCompressionM: 0.04,
        maxExtensionM: 0,
        travelLimitHitsCount: 0,
        bumpStopHitsCount: 0,
        contactLossEventsCount: 0,
        maxNormalLoadN: 3250,
        maxNormalLoadDeltaN: 0,
        invalidForceCount: 0,
      },
    },
  };
}

test('Touch throttle, brake, clutch, handbrake, and simultaneous steering work independently', () => {
  const spy = createSinkSpy();
  const ctrl = new DrivingInputController(spy, {}, { steeringSensitivity: 1.0 });

  // Multi-touch: steer left + 65% throttle simultaneously
  ctrl.setTouchSteering(0.6);
  ctrl.setTouchThrottle(0.65);
  assert.ok(Math.abs(ctrl.getState().steering - 0.6) < 1e-6);
  assert.ok(Math.abs(ctrl.getState().throttle - 0.65) < 1e-6);

  // Add brake + clutch + handbrake independently
  ctrl.setTouchBrake(0.8);
  ctrl.setTouchClutch(0.5);
  ctrl.setTouchHandbrake(1.0);
  assert.ok(Math.abs(ctrl.getState().brake - 0.8) < 1e-6);
  assert.ok(Math.abs(ctrl.getState().clutch - 0.5) < 1e-6);
  assert.equal(ctrl.getState().handbrake, 1.0);

  // Release touch throttle only -> steering & brake remain active!
  ctrl.releaseTouchControl('throttle');
  assert.equal(ctrl.getState().throttle, 0);
  assert.ok(Math.abs(ctrl.getState().steering - 0.6) < 1e-6);
  assert.ok(Math.abs(ctrl.getState().brake - 0.8) < 1e-6);

  // Release all touch while keyboard W is held -> keyboard remains active
  ctrl.handleKeyDown({ code: 'KeyW' });
  ctrl.releaseAllTouch();
  assert.equal(ctrl.getState().steering, 0);
  assert.equal(ctrl.getState().brake, 0);
  assert.equal(ctrl.getState().throttle, 1, 'keyboard W must survive releaseAllTouch');
});

test('Touch steering sensitivity scales and clamps cleanly, focus loss & dispose release all', () => {
  const spy = createSinkSpy();
  const ctrl = new DrivingInputController(spy, {}, { steeringSensitivity: 1.5 });

  ctrl.setTouchSteering(0.4);
  assert.ok(Math.abs(ctrl.getState().steering - 0.6) < 1e-6);

  // Clamps to [-1, +1]
  ctrl.setTouchSteering(-0.9);
  assert.equal(ctrl.getState().steering, -1);

  // Live sensitivity adjustment updates immediately
  ctrl.setSteeringSensitivity(0.5);
  assert.ok(Math.abs(ctrl.getState().steering - -0.45) < 1e-6);

  // Focus loss / inactive releases everything
  ctrl.setActive(false);
  assert.deepEqual(ctrl.getState(), {
    throttle: 0,
    brake: 0,
    steering: 0,
    handbrake: 0,
    clutch: 0,
  });

  // Dispose locks out future touch & keyboard events
  ctrl.setActive(true);
  ctrl.dispose();
  ctrl.setTouchThrottle(1);
  ctrl.setTouchSteering(1);
  ctrl.handleKeyDown({ code: 'ArrowUp' });
  assert.equal(ctrl.getState().throttle, 0);
  assert.equal(ctrl.getState().steering, 0);
});

test('Gear selection routes cleanly through unified controller sink', () => {
  const spy = createSinkSpy();
  const ctrl = new DrivingInputController(spy);
  ctrl.selectGear(3);
  ctrl.selectGear(0);
  ctrl.selectGear(-1);
  const gearCalls = spy.calls.filter(([k]) => k === 'gear');
  assert.deepEqual(gearCalls, [
    ['gear', 3],
    ['gear', 0],
    ['gear', -1],
  ]);
});

test('OdometerTracker accumulates horizontal distance, ignores Z bounce/duplicates/pause/reset/teleports, and isolates Trip A/B', () => {
  const storage = createMemoryStorage();
  const odo = new OdometerTracker({ vehicleId: 'KX-01', storage, maxStepDisplacementM: 15 });

  // First anchor snapshot adds 0
  assert.equal(odo.ingestSnapshot(makeSnap({ tick: 1, x: 0, y: 0, z: 0.51 })), 0);

  // Vertical suspension bounce (only z changes) adds 0
  assert.equal(odo.ingestSnapshot(makeSnap({ tick: 2, x: 0, y: 0, z: 0.65 })), 0);

  // Move 3 m east, 4 m north -> exact 5 m horizontal
  assert.ok(Math.abs(odo.ingestSnapshot(makeSnap({ tick: 3, x: 3, y: 4, z: 0.48 })) - 5) < 1e-6);

  // Duplicate tick ignored
  assert.equal(odo.ingestSnapshot(makeSnap({ tick: 3, x: 10, y: 10 })), 0);

  // Paused state ignored
  assert.equal(odo.ingestSnapshot(makeSnap({ tick: 4, x: 8, y: 4, status: 'PAUSED' })), 0);
  assert.equal(odo.ingestSnapshot(makeSnap({ tick: 5, x: 8, y: 4 }), true), 0);

  // Normal step of +5 m from last accepted (3,4) -> (6,8)
  assert.ok(Math.abs(odo.ingestSnapshot(makeSnap({ tick: 6, x: 6, y: 8 })) - 5) < 1e-6);
  assert.ok(Math.abs(odo.getState().totalDistanceM - 10) < 1e-6);

  // Reset Trip A independently
  odo.resetTripA();
  assert.equal(odo.getState().tripAM, 0);
  assert.ok(Math.abs(odo.getState().tripBM - 10) < 1e-6);
  assert.ok(Math.abs(odo.getState().totalDistanceM - 10) < 1e-6);

  // Vehicle reset teleport back to origin adds 0
  odo.notifyVehicleReset();
  assert.equal(odo.ingestSnapshot(makeSnap({ tick: 0, x: 0, y: 0 })), 0);
  assert.ok(Math.abs(odo.getState().totalDistanceM - 10) < 1e-6);

  // Implausible teleport jump (> 15 m in 1 snap) ignored
  assert.equal(odo.ingestSnapshot(makeSnap({ tick: 2, x: 200, y: 0 })), 0);
  assert.ok(Math.abs(odo.getState().totalDistanceM - 10) < 1e-6);

  // Non-finite position ignored safely
  assert.equal(odo.ingestSnapshot(makeSnap({ tick: 3, x: Number.NaN, y: 0 })), 0);
  assert.ok(Math.abs(odo.getState().totalDistanceM - 10) < 1e-6);

  // Reset Trip B independently
  odo.resetTripB();
  assert.equal(odo.getState().tripBM, 0);
  assert.ok(Math.abs(odo.getState().totalDistanceM - 10) < 1e-6);

  // Persistence survives reload under isolated telemetry key
  odo.flush();
  const reloaded = new OdometerTracker({ vehicleId: 'KX-01', storage });
  assert.ok(Math.abs(reloaded.getState().totalDistanceM - 10) < 1e-6);
  assert.ok(storage.map.has('kinetraxis.telemetry.odometer.v1'));
});

test('deriveInstrumentMetrics converts real snapshot telemetry safely in km/h and mph', () => {
  const snap = makeSnap({
    tick: 120,
    x: 10,
    y: 0,
    speedMS: 20, // 72 km/h / 44.74 mph
    rpm: 6800,
    gear: 3,
    throttle: 0.9,
    brake: 0,
    clutch: 0.1,
    handbrake: 0,
    steer: -0.3,
    engineStatus: 'REV_LIMITED',
  });

  const kmh = deriveInstrumentMetrics({
    snapshot: snap,
    redlineRpm: 7200,
    idleRpm: 850,
    speedUnit: 'kmh',
    currentGearFallback: 0,
  });
  assert.ok(Math.abs(kmh.speedDisplay - 72) < 0.1);
  assert.equal(kmh.gearLabel, '3');
  assert.equal(kmh.isOverRev, true);
  assert.equal(kmh.isStalled, false);
  assert.ok(kmh.rpmRatio > 0.9 && kmh.rpmRatio < 1.0);

  const mph = deriveInstrumentMetrics({
    snapshot: snap,
    redlineRpm: 7200,
    idleRpm: 850,
    speedUnit: 'mph',
    currentGearFallback: 0,
  });
  assert.ok(Math.abs(mph.speedDisplay - 44.74) < 0.2);

  // Null / invalid telemetry fails safely to zeros
  const empty = deriveInstrumentMetrics({
    snapshot: null,
    redlineRpm: Number.NaN,
    idleRpm: Number.NaN,
    speedUnit: 'kmh',
    currentGearFallback: 0,
  });
  assert.equal(empty.speedDisplay, 0);
  assert.equal(empty.rpm, 0);
  assert.equal(empty.gearLabel, 'N');
});
