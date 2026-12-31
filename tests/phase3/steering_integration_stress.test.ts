import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getEngineArchitecture } from '../../src/engine/architecture/engineArchitectures';
import { buildDefaultEngineConfig } from '../../src/engine/library/EngineLibraryTypes';
import {
  compileWorkshopDrivetrainProfile,
  compileWorkshopEngineProfile,
} from '../../src/engine/performance/EnginePerformanceBridge';
import {
  DEFAULT_FIXED_DT_S,
  SNAPSHOT_PROTOCOL_ID,
  SNAPSHOT_SCHEMA_VERSION,
  SimulationRuntime,
  SteeringSystem,
  WORKER_PROTOCOL_ID,
  WORKER_PROTOCOL_VERSION,
  computeAckermannAngles,
  createInitialSteeringState,
  createKx01VehicleConfig,
  validateMainToWorkerMessage,
  validateVehicleConfig,
} from '../../src/simulation/index';

function makeStockPowertrain() {
  const arch = getEngineArchitecture('I4');
  const cfg = buildDefaultEngineConfig(arch);
  const { profile: engineProfile } = compileWorkshopEngineProfile(cfg, arch, {
    id: 'kx01-p3-i4',
    name: 'KX-01 Test I4',
  });
  const drivetrainProfile = compileWorkshopDrivetrainProfile(cfg, engineProfile);
  return { engineProfile, drivetrainProfile };
}

describe('Phase 3 — Steering Geometry (Tests 26–29)', () => {
  const cfg = createKx01VehicleConfig();

  it('26. zero steering input produces straight-ahead wheel angles', () => {
    const sys = new SteeringSystem(cfg.steering, cfg.chassis.wheelbaseM, cfg.chassis.frontTrackWidthM);
    const state = createInitialSteeringState();
    sys.update(state, 0, DEFAULT_FIXED_DT_S);
    assert.equal(state.frontLeftAngleRad, 0);
    assert.equal(state.frontRightAngleRad, 0);
  });

  it('27. positive and negative steering inputs produce opposite wheel directions', () => {
    const sys = new SteeringSystem(cfg.steering, cfg.chassis.wheelbaseM, cfg.chassis.frontTrackWidthM);
    const leftState = createInitialSteeringState();
    const rightState = createInitialSteeringState();
    for (let i = 0; i < 60; i += 1) {
      sys.update(leftState, +0.6, DEFAULT_FIXED_DT_S);
      sys.update(rightState, -0.6, DEFAULT_FIXED_DT_S);
    }
    assert.ok(leftState.frontLeftAngleRad > 0);
    assert.ok(leftState.frontRightAngleRad > 0);
    assert.ok(rightState.frontLeftAngleRad < 0);
    assert.ok(rightState.frontRightAngleRad < 0);
    assert.ok(Math.abs(leftState.frontLeftAngleRad + rightState.frontRightAngleRad) < 1e-12);
  });

  it('28. Ackermann geometry assigns larger angle to inside front wheel', () => {
    const leftTurn = computeAckermannAngles({
      centerSteerAngleRad: 0.35,
      wheelbaseM: cfg.chassis.wheelbaseM,
      frontTrackWidthM: cfg.chassis.frontTrackWidthM,
      maxInnerWheelAngleRad: cfg.steering.maxInnerWheelAngleRad,
      useAckermann: true,
    });
    // Left turn: FL is inside wheel
    assert.ok(leftTurn.frontLeftRad > leftTurn.frontRightRad);

    const rightTurn = computeAckermannAngles({
      centerSteerAngleRad: -0.35,
      wheelbaseM: cfg.chassis.wheelbaseM,
      frontTrackWidthM: cfg.chassis.frontTrackWidthM,
      maxInnerWheelAngleRad: cfg.steering.maxInnerWheelAngleRad,
      useAckermann: true,
    });
    // Right turn: FR is inside wheel
    assert.ok(Math.abs(rightTurn.frontRightRad) > Math.abs(rightTurn.frontLeftRad));
  });

  it('29. steering angles remain bounded under extreme inputs', () => {
    const sys = new SteeringSystem(cfg.steering, cfg.chassis.wheelbaseM, cfg.chassis.frontTrackWidthM);
    const state = createInitialSteeringState();
    for (let i = 0; i < 300; i += 1) {
      sys.update(state, 99, DEFAULT_FIXED_DT_S);
    }
    assert.ok(state.centerAngleRad <= cfg.steering.maxSteerAngleRad + 1e-12);
    assert.ok(state.frontLeftAngleRad <= cfg.steering.maxInnerWheelAngleRad + 1e-12);
    assert.ok(state.frontRightAngleRad <= cfg.steering.maxInnerWheelAngleRad + 1e-12);
  });
});

describe('Phase 3 — Full Vehicle Integration & Determinism (Tests 30–35)', () => {
  it('30. accelerates KX-01 under Phase 2 powertrain torque in 1st gear', () => {
    const { engineProfile, drivetrainProfile } = makeStockPowertrain();
    const vehicleConfig = createKx01VehicleConfig();
    const rt = new SimulationRuntime(() => 0);
    rt.initialize({ engineProfile, drivetrainProfile, vehicleConfig });

    rt.enqueueCommand({ sequence: 1, type: 'SET_CLUTCH', value: 1.0, targetTick: 1 });
    rt.enqueueCommand({ sequence: 2, type: 'SELECT_GEAR', gear: 1, targetTick: 1 });
    rt.enqueueCommand({ sequence: 3, type: 'SET_CLUTCH', value: 0.0, targetTick: 2 });
    rt.enqueueCommand({ sequence: 4, type: 'SET_THROTTLE', value: 0.9, targetTick: 2 });
    rt.stepDeterministicTicks(360); // 3.0 simulated seconds

    const snap = rt.createSnapshot();
    assert.equal(snap.protocol, SNAPSHOT_PROTOCOL_ID);
    assert.equal(snap.version, SNAPSHOT_SCHEMA_VERSION);
    assert.ok(snap.vehicle !== undefined);
    assert.equal(Object.isFrozen(snap.vehicle), true);
    assert.ok(snap.vehicle!.diagnostics.forwardSpeedMS > 3.0, `Expected forward speed > 3 m/s, got ${snap.vehicle!.diagnostics.forwardSpeedMS}`);
    assert.ok(snap.vehicle!.positionWorldM.x > 2.0);
    assert.ok(snap.vehicle!.wheels[2].driveTorqueNm > 0);
    assert.equal(snap.vehicle!.wheels[0].driveTorqueNm, 0);
    assert.equal(snap.vehicle!.diagnostics.wheelsInContactCount, 4);
  });

  it('31. decelerates vehicle under service braking and shifts load forward', () => {
    const { engineProfile, drivetrainProfile } = makeStockPowertrain();
    const vehicleConfig = createKx01VehicleConfig();
    const rt = new SimulationRuntime(() => 0);
    rt.initialize({ engineProfile, drivetrainProfile, vehicleConfig });

    rt.enqueueCommand({ sequence: 1, type: 'SET_CLUTCH', value: 1.0, targetTick: 1 });
    rt.enqueueCommand({ sequence: 2, type: 'SELECT_GEAR', gear: 1, targetTick: 1 });
    rt.enqueueCommand({ sequence: 3, type: 'SET_CLUTCH', value: 0.0, targetTick: 2 });
    rt.enqueueCommand({ sequence: 4, type: 'SET_THROTTLE', value: 0.9, targetTick: 2 });
    rt.stepDeterministicTicks(300);
    const beforeBrake = rt.createSnapshot().vehicle!;

    rt.enqueueCommand({ sequence: 5, type: 'SET_THROTTLE', value: 0.0, targetTick: 301 });
    rt.enqueueCommand({ sequence: 6, type: 'SET_CLUTCH', value: 1.0, targetTick: 301 });
    rt.enqueueCommand({ sequence: 7, type: 'SET_BRAKE', value: 0.8, targetTick: 301 });
    rt.stepDeterministicTicks(30); // mid-braking snapshot for load transfer
    const midBrake = rt.createSnapshot().vehicle!;

    rt.stepDeterministicTicks(270);
    const afterBrake = rt.createSnapshot().vehicle!;

    assert.ok(midBrake.diagnostics.frontAxleNormalLoadN > midBrake.diagnostics.rearAxleNormalLoadN);
    assert.ok(afterBrake.diagnostics.forwardSpeedMS < beforeBrake.diagnostics.forwardSpeedMS * 0.25);
  });

  it('32. responds physically to left and right steering with yaw rate & lateral load transfer', () => {
    const { engineProfile, drivetrainProfile } = makeStockPowertrain();
    const vehicleConfig = createKx01VehicleConfig();
    const rt = new SimulationRuntime(() => 0);
    rt.initialize({ engineProfile, drivetrainProfile, vehicleConfig });

    rt.enqueueCommand({ sequence: 1, type: 'SET_CLUTCH', value: 1.0, targetTick: 1 });
    rt.enqueueCommand({ sequence: 2, type: 'SELECT_GEAR', gear: 1, targetTick: 1 });
    rt.enqueueCommand({ sequence: 3, type: 'SET_CLUTCH', value: 0.0, targetTick: 2 });
    rt.enqueueCommand({ sequence: 4, type: 'SET_THROTTLE', value: 0.75, targetTick: 2 });
    rt.stepDeterministicTicks(240); // build speed

    rt.enqueueCommand({ sequence: 5, type: 'SET_STEERING', value: 0.45, targetTick: 241 });
    rt.stepDeterministicTicks(120); // 1 s left turn
    const leftTurn = rt.createSnapshot().vehicle!;

    assert.ok(leftTurn.diagnostics.yawRateRadS > 0.05, `Expected positive yaw rate, got ${leftTurn.diagnostics.yawRateRadS}`);
    assert.ok(leftTurn.diagnostics.yawAngleRad > 0.05);
    assert.ok(leftTurn.positionWorldM.y > 0.1);
    // Turning LEFT loads the outside RIGHT wheels more heavily than inside LEFT wheels
    assert.ok(leftTurn.diagnostics.rightSideNormalLoadN > leftTurn.diagnostics.leftSideNormalLoadN);
  });

  it('33. suspension responds cleanly to uneven vertical wheel drop onto flat ground', () => {
    const { engineProfile, drivetrainProfile } = makeStockPowertrain();
    const vehicleConfig = createKx01VehicleConfig();
    const rt = new SimulationRuntime(() => 0);
    // Drop vehicle from 0.25 m above equilibrium height
    rt.initialize({
      engineProfile,
      drivetrainProfile,
      vehicleConfig,
      vehicleSpawnHeightOverrideM: 0.78,
    });
    rt.stepDeterministicTicks(360); // 3 s settle
    const snap = rt.createSnapshot().vehicle!;
    assert.equal(snap.diagnostics.wheelsInContactCount, 4);
    assert.ok(Math.abs(snap.diagnostics.verticalSpeedMS) < 0.05);
    assert.ok(snap.wheels.every((w) => w.suspensionCompressionM > 0.03));
  });

  it('34. remains stationary and stable on flat ground with zero inputs', () => {
    const { engineProfile, drivetrainProfile } = makeStockPowertrain();
    const vehicleConfig = createKx01VehicleConfig();
    const rt = new SimulationRuntime(() => 0);
    rt.initialize({ engineProfile, drivetrainProfile, vehicleConfig });
    rt.stepDeterministicTicks(1200); // 10 s resting
    const snap = rt.createSnapshot().vehicle!;
    assert.equal(snap.diagnostics.wheelsInContactCount, 4);
    assert.ok(Math.abs(snap.positionWorldM.x) < 5e-3, `Expected resting |x| < 5mm, got ${snap.positionWorldM.x}`);
    assert.ok(Math.abs(snap.positionWorldM.y) < 1e-4, `Expected resting |y| < 0.1mm, got ${snap.positionWorldM.y}`);
    assert.ok(Math.abs(snap.diagnostics.totalSpeedMS) < 1e-3, `Expected settled speed < 1mm/s, got ${snap.diagnostics.totalSpeedMS}`);
  });

  it('35. produces bit-exact deterministic replays for identical commands', () => {
    const { engineProfile, drivetrainProfile } = makeStockPowertrain();
    const vehicleConfig = createKx01VehicleConfig();
    const run = () => {
      const rt = new SimulationRuntime(() => 0);
      rt.initialize({ engineProfile, drivetrainProfile, vehicleConfig });
      rt.enqueueCommand({ sequence: 1, type: 'SELECT_GEAR', gear: 1, targetTick: 1 });
      rt.enqueueCommand({ sequence: 2, type: 'SET_THROTTLE', value: 0.85, targetTick: 5 });
      rt.enqueueCommand({ sequence: 3, type: 'SET_STEERING', value: 0.35, targetTick: 120 });
      rt.enqueueCommand({ sequence: 4, type: 'SET_BRAKE', value: 0.6, targetTick: 240 });
      rt.enqueueCommand({ sequence: 5, type: 'SET_STEERING', value: -0.2, targetTick: 260 });
      rt.stepDeterministicTicks(360);
      return rt.createSnapshot();
    };
    const a = run();
    const b = run();
    assert.deepEqual(a.vehicle, b.vehicle);
    assert.equal(a.engineRpm, b.engineRpm);
    assert.equal(a.totalTractiveForceN, b.totalTractiveForceN);
  });
});

describe('Phase 3 — Numerical Stress, Protocol & 120 Hz Benchmark (Tests 36–40)', () => {
  it('36. extreme clamped inputs never produce NaN or Infinity', () => {
    const { engineProfile, drivetrainProfile } = makeStockPowertrain();
    const vehicleConfig = createKx01VehicleConfig();
    const rt = new SimulationRuntime(() => 0);
    rt.initialize({ engineProfile, drivetrainProfile, vehicleConfig });

    rt.enqueueCommand({ sequence: 1, type: 'SELECT_GEAR', gear: 1, targetTick: 1 });
    rt.enqueueCommand({ sequence: 2, type: 'SET_THROTTLE', value: 999, targetTick: 1 });
    rt.enqueueCommand({ sequence: 3, type: 'SET_STEERING', value: -999, targetTick: 1 });
    rt.enqueueCommand({ sequence: 4, type: 'SET_HANDBRAKE', value: 50, targetTick: 120 });
    rt.enqueueCommand({ sequence: 5, type: 'SET_BRAKE', value: 50, targetTick: 180 });
    rt.stepDeterministicTicks(480);

    const v = rt.createSnapshot().vehicle!;
    assert.ok(Number.isFinite(v.positionWorldM.x));
    assert.ok(Number.isFinite(v.positionWorldM.y));
    assert.ok(Number.isFinite(v.positionWorldM.z));
    assert.ok(Number.isFinite(v.orientation.w));
    assert.ok(v.wheels.every((w) => Number.isFinite(w.normalForceN) && w.normalForceN >= 0));
    assert.ok(v.wheels.every((w) => Number.isFinite(w.slipRatio) && Number.isFinite(w.longitudinalForceN)));
    assert.equal(v.diagnostics.numericalSanitizationsCount, 0);
  });

  it('37. low-speed full braking holds cleanly without sign oscillation', () => {
    const { engineProfile, drivetrainProfile } = makeStockPowertrain();
    const vehicleConfig = createKx01VehicleConfig();
    const rt = new SimulationRuntime(() => 0);
    rt.initialize({ engineProfile, drivetrainProfile, vehicleConfig });

    rt.enqueueCommand({ sequence: 1, type: 'SELECT_GEAR', gear: 1, targetTick: 1 });
    rt.enqueueCommand({ sequence: 2, type: 'SET_THROTTLE', value: 0.4, targetTick: 1 });
    rt.stepDeterministicTicks(120);
    rt.enqueueCommand({ sequence: 3, type: 'SET_THROTTLE', value: 0, targetTick: 121 });
    rt.enqueueCommand({ sequence: 4, type: 'SET_CLUTCH', value: 1, targetTick: 121 });
    rt.enqueueCommand({ sequence: 5, type: 'SET_BRAKE', value: 1.0, targetTick: 121 });
    rt.stepDeterministicTicks(360);

    const v = rt.createSnapshot().vehicle!;
    assert.ok(Math.abs(v.diagnostics.forwardSpeedMS) < 0.05);
    assert.ok(v.wheels.every((w) => Math.abs(w.angularVelocityRadS) < 0.1));
  });

  it('38. long-duration simulation (12,000 ticks = 100 s) stays stable and measures real throughput', () => {
    const { engineProfile, drivetrainProfile } = makeStockPowertrain();
    const vehicleConfig = createKx01VehicleConfig();
    const rt = new SimulationRuntime();
    rt.initialize({ engineProfile, drivetrainProfile, vehicleConfig });

    rt.enqueueCommand({ sequence: 1, type: 'SELECT_GEAR', gear: 1, targetTick: 1 });
    rt.enqueueCommand({ sequence: 2, type: 'SET_THROTTLE', value: 0.85, targetTick: 1 });
    rt.enqueueCommand({ sequence: 3, type: 'SELECT_GEAR', gear: 2, targetTick: 300 });
    rt.enqueueCommand({ sequence: 4, type: 'SET_STEERING', value: 0.18, targetTick: 600 });
    rt.enqueueCommand({ sequence: 5, type: 'SET_STEERING', value: 0.0, targetTick: 1200 });
    rt.enqueueCommand({ sequence: 6, type: 'SELECT_GEAR', gear: 3, targetTick: 1800 });

    const t0 = performance.now();
    rt.stepDeterministicTicks(12_000);
    const totalMs = performance.now() - t0;
    const diag = rt.getDiagnosticsReport();
    const v = rt.createSnapshot().vehicle!;
    const achievedHz = (12_000 / Math.max(0.001, totalMs)) * 1000;

    console.log(
      `[PHASE3 BENCH] 12,000 ticks in ${totalMs.toFixed(2)} ms | ` +
        `avg=${diag.avgTickDurationMs.toFixed(4)} ms | p95=${diag.p95TickDurationMs.toFixed(4)} ms | ` +
        `max=${diag.maxTickDurationMs.toFixed(4)} ms | achieved=${Math.round(achievedHz).toLocaleString()} Hz | ` +
        `util=${(diag.workerUtilizationRatio * 100).toFixed(3)}% | overloads=${diag.overloadCount}`,
    );

    assert.ok(achievedHz > 120, `Expected >120 Hz throughput, measured ${achievedHz.toFixed(1)} Hz`);
    assert.equal(diag.overloadCount, 0);
    assert.ok(Number.isFinite(v.positionWorldM.x));
    assert.equal(v.diagnostics.wheelsInContactCount, 4);
    assert.equal(v.diagnostics.numericalSanitizationsCount, 0);
  });

  it('39. repeated reset and re-initialization do not leak state', () => {
    const { engineProfile, drivetrainProfile } = makeStockPowertrain();
    const vehicleConfig = createKx01VehicleConfig();
    const rt = new SimulationRuntime(() => 0);
    rt.initialize({ engineProfile, drivetrainProfile, vehicleConfig });

    rt.enqueueCommand({ sequence: 1, type: 'SELECT_GEAR', gear: 1, targetTick: 1 });
    rt.enqueueCommand({ sequence: 2, type: 'SET_THROTTLE', value: 1.0, targetTick: 1 });
    rt.enqueueCommand({ sequence: 3, type: 'SET_STEERING', value: 0.5, targetTick: 1 });
    rt.stepDeterministicTicks(240);
    const run1 = rt.createSnapshot().vehicle!;

    rt.reset();
    const afterReset = rt.createSnapshot().vehicle!;
    assert.equal(afterReset.positionWorldM.x, 0);
    assert.equal(afterReset.diagnostics.totalSpeedMS, 0);
    assert.equal(afterReset.steerInput, 0);

    rt.enqueueCommand({ sequence: 1, type: 'SELECT_GEAR', gear: 1, targetTick: 1 });
    rt.enqueueCommand({ sequence: 2, type: 'SET_THROTTLE', value: 1.0, targetTick: 1 });
    rt.enqueueCommand({ sequence: 3, type: 'SET_STEERING', value: 0.5, targetTick: 1 });
    rt.stepDeterministicTicks(240);
    const run2 = rt.createSnapshot().vehicle!;
    assert.deepEqual(run1, run2);
  });

  it('40. worker protocol validates SET_STEERING and rejects invalid vehicle configs', () => {
    const hdr = { protocol: WORKER_PROTOCOL_ID, protocolVersion: WORKER_PROTOCOL_VERSION };
    assert.equal(
      validateMainToWorkerMessage({ ...hdr, type: 'SET_STEERING', sequence: 1, value: -0.4 }).valid,
      true,
    );
    assert.equal(
      validateMainToWorkerMessage({ ...hdr, type: 'SET_STEERING', sequence: 2, value: Number.NaN })
        .valid,
      false,
    );

    const cfg = createKx01VehicleConfig();
    assert.throws(() =>
      validateVehicleConfig({
        ...cfg,
        chassis: { ...cfg.chassis, massKg: -100 },
      }),
    );
    assert.throws(() =>
      validateVehicleConfig({
        ...cfg,
        brakes: { ...cfg.brakes, frontBias: 1.5 },
      }),
    );
  });
});
