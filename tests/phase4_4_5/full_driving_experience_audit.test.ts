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
import {
  CAMERA_PRESET_SPECS,
  createInitialCameraRigState,
  DRIVING_CAMERA_MODES,
  MIN_CAMERA_GROUND_CLEARANCE_M,
  stepCameraRig,
} from '../../src/rendering/driving/CameraRigMath';
import {
  computeWheelSpinRadBabylon,
  computeWheelSteerRadBabylon,
  isoToBabylonPosition,
  isoToBabylonQuat,
  rotateVecByQuat,
} from '../../src/rendering/driving/CoordinateMapping';
import { SnapshotInterpolator } from '../../src/rendering/driving/SnapshotInterpolator';
import { deriveInstrumentMetrics } from '../../src/screens/Driving/InstrumentCluster';
import {
  buildDiagnosticExportPayload,
  formatGearLabel,
} from '../../src/screens/Driving/DevMotionDiagnosticOverlay';
import type { GearIndex } from '../../src/simulation/core/SimulationTypes';
import type { SimulationSnapshot } from '../../src/simulation/snapshots/SimulationSnapshot';

function buildProfiles() {
  const arch = getEngineArchitecture('I4');
  const engCfg = buildDefaultEngineConfig(arch);
  const { profile: engineProfile } = compileWorkshopEngineProfile(engCfg, arch, {
    id: 'kx01_p445_i4',
    name: 'KX-01 I4',
  });
  const drivetrainProfile = compileWorkshopDrivetrainProfile(engCfg, engineProfile);
  const vehicleConfig = createKx01VehicleConfig();
  return { engineProfile, drivetrainProfile, vehicleConfig };
}

function createSim(snapshotEveryTicks = 1) {
  const { engineProfile, drivetrainProfile, vehicleConfig } = buildProfiles();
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
  const step = (ticks: number, cb?: (snap: SimulationSnapshot) => void) => {
    for (let i = 0; i < ticks; i += 1) {
      sim.stepDeterministicTicks(1);
      if (cb) cb(sim.createSnapshot());
    }
  };
  const launch = (throttle = 1.0, releaseTicks = 20) => {
    step(20);
    cmd({ type: 'SET_CLUTCH', value: 1 });
    step(4);
    cmd({ type: 'SELECT_GEAR', gear: 1 });
    step(4);
    cmd({ type: 'SET_THROTTLE', value: throttle });
    for (let i = 0; i <= releaseTicks; i += 1) {
      cmd({ type: 'SET_CLUTCH', value: releaseTicks === 0 ? 0 : 1 - i / releaseTicks });
      step(1);
    }
  };
  const shiftTo = (gear: GearIndex, throttleAfter = 1.0) => {
    cmd({ type: 'SET_THROTTLE', value: 0 });
    cmd({ type: 'SET_CLUTCH', value: 1 });
    step(5);
    cmd({ type: 'SELECT_GEAR', gear });
    step(4);
    cmd({ type: 'SET_THROTTLE', value: throttleAfter });
    for (let i = 0; i <= 12; i += 1) {
      cmd({ type: 'SET_CLUTCH', value: 1 - i / 12 });
      step(1);
    }
  };
  return { sim, cmd, step, launch, shiftTo, engineProfile, drivetrainProfile, vehicleConfig };
}

describe('Phase 4.4.5 — Full vehicle motion, camera rig, model alignment, UI & diagnostic audit', () => {
  it('1. progressive acceleration 0->120 km/h traverses every speed band with zero reversals or discontinuities', () => {
    const { sim, step, launch, shiftTo } = createSim();
    const rec = new LongitudinalDiagnosticsRecorder({ capacity: 4000 });
    launch(1.0, 20);
    const bandsKmh = [20, 40, 60, 80, 100, 120];
    let bandIdx = 0;
    let gear: GearIndex = 1;

    for (let t = 0; t < 2400; t += 1) {
      step(1, (s) => rec.recordSnapshot(s));
      const snap = sim.createSnapshot();
      const kmh = (snap.vehicle?.diagnostics.forwardSpeedMS ?? 0) * 3.6;
      while (bandIdx < bandsKmh.length && kmh >= bandsKmh[bandIdx]) {
        bandIdx += 1;
      }
      if (bandIdx === bandsKmh.length) break;
      if (snap.engineRpm >= 6900 && gear < 4) {
        gear += 1;
        shiftTo(gear, 1.0);
      }
    }

    assert.equal(bandIdx, bandsKmh.length, 'expected vehicle to reach every band up to 120 km/h');
    const report = rec.getReport();
    assert.equal(report.anomalies.velocitySignReversals, 0);
    assert.equal(report.anomalies.wheelSpeedDiscontinuities, 0);
    assert.equal(report.anomalies.rpmDiscontinuities, 0);
    assert.equal(report.anomalies.alternatingForceOscillations, 0);
    assert.equal(report.anomalies.highSpeedForceSpikes, 0);
    assert.equal(report.anomalies.highSpeedSlipSpikes, 0);
  });

  it('2. constant high-speed throttle (60 km/h -> 50/75/100% in G3) produces strictly smooth positive acceleration', () => {
    for (const thr of [0.5, 0.75, 1.0]) {
      const { sim, cmd, step, launch, shiftTo } = createSim();
      launch(1.0, 20);
      let gear: GearIndex = 1;
      for (let t = 0; t < 2000; t += 1) {
        step(1);
        const s = sim.createSnapshot();
        if ((s.vehicle?.diagnostics.forwardSpeedMS ?? 0) * 3.6 >= 60) break;
        if (s.engineRpm >= 6900 && gear < 3) {
          gear += 1;
          shiftTo(gear, 1.0);
        }
      }
      if (gear < 3) shiftTo(3, thr);
      else cmd({ type: 'SET_THROTTLE', value: thr });
      step(60);

      const rec = new LongitudinalDiagnosticsRecorder({ capacity: 300 });
      let prevCl = 0;
      let maxDCl = 0;
      let sumRxn = 0;
      let sumFxR = 0;
      let samples = 0;
      step(240, (s) => {
        rec.recordSnapshot(s);
        if (samples > 0) {
          maxDCl = Math.max(maxDCl, Math.abs(s.clutchTransmittedTorqueNm - prevCl));
        }
        prevCl = s.clutchTransmittedTorqueNm;
        const rw = s.vehicle!.wheels[2];
        sumRxn += rw.tyreReactionTorqueNm;
        sumFxR += -rw.longitudinalForceN * rw.radiusM;
        samples += 1;
      });

      const r = rec.getReport();
      assert.equal(r.anomalies.accelSignReversals, 0, `thr=${thr} accelSignReversals`);
      assert.equal(r.anomalies.highSpeedAccelReversals, 0, `thr=${thr} highSpeedAccelReversals`);
      assert.ok(r.counters.minAccelMS2 > 0.5, `thr=${thr} expected positive steady acceleration`);
      assert.ok(maxDCl < 0.25, `thr=${thr} clutch jump too high: ${maxDCl}`);
      assert.ok(Math.abs(sumRxn / samples - sumFxR / samples) < 0.5, 'reaction torque conservation');
    }
  });

  it('3. high-speed throttle release & 25% reapplication (80–100 km/h) transitions smoothly without oscillation', () => {
    const { sim, cmd, step, launch, shiftTo } = createSim();
    launch(1.0, 20);
    let gear: GearIndex = 1;
    for (let t = 0; t < 2400; t += 1) {
      step(1);
      const s = sim.createSnapshot();
      if ((s.vehicle?.diagnostics.forwardSpeedMS ?? 0) * 3.6 >= 90) break;
      if (s.engineRpm >= 6900 && gear < 3) {
        gear += 1;
        shiftTo(gear, 1.0);
      }
    }

    const rec = new LongitudinalDiagnosticsRecorder({ capacity: 400 });
    cmd({ type: 'SET_THROTTLE', value: 1.0 });
    step(60, (s) => rec.recordSnapshot(s));
    const endWotAx = sim.createSnapshot().vehicle!.diagnostics.longitudinalAccelMS2;

    cmd({ type: 'SET_THROTTLE', value: 0.0 });
    step(120, (s) => rec.recordSnapshot(s));
    const endRelAx = sim.createSnapshot().vehicle!.diagnostics.longitudinalAccelMS2;

    cmd({ type: 'SET_THROTTLE', value: 0.25 });
    step(120, (s) => rec.recordSnapshot(s));
    const endReapplyAx = sim.createSnapshot().vehicle!.diagnostics.longitudinalAccelMS2;

    assert.ok(endWotAx > 1.5, 'WOT should accelerate');
    assert.ok(endRelAx < -0.2, 'zero throttle at 90 km/h should decelerate via engine braking/drag');
    assert.ok(endReapplyAx > 0.1, '25% throttle should resume gentle acceleration');
    assert.equal(rec.getReport().anomalies.velocitySignReversals, 0);
    assert.equal(rec.getReport().anomalies.alternatingForceOscillations, 0);
  });

  it('4. vehicle-frame CameraRigMath eliminates unbounded v/k world-space speed lag and frame-hitch surging at 60/120/180 km/h', () => {
    const dtSeq = [1 / 60, 1 / 60, 1 / 60, 1 / 30, 1 / 120, 1 / 60, 1 / 60, 0.022, 0.011, 1 / 60];
    for (const kmh of [60, 120, 180]) {
      const v = kmh / 3.6;
      const rig = createInitialCameraRigState();
      let carX = 0;
      const dists: number[] = [];

      for (let f = 0; f < 180; f += 1) {
        const dt = dtSeq[f % dtSeq.length];
        carX += v * dt;
        stepCameraRig(rig, {
          mode: 'chase',
          positionWorldIso: { x: carX, y: 0, z: 0.51 },
          orientationIso: { x: 0, y: 0, z: 0, w: 1 },
          forwardSpeedMS: v,
          orbitYaw: 0,
          orbitPitch: 0.3,
          orbitDistance: 7.4,
          dtSeconds: dt,
          paused: false,
        });
        if (f > 90) {
          // Babylon +Z corresponds to ISO +X
          dists.push(carX - rig.worldPos.z);
        }
      }

      const expectedPull = Math.min(
        CAMERA_PRESET_SPECS.chase.maxSpeedPullM,
        Math.max(0, v - 4) * 0.018,
      );
      const expectedDist = -CAMERA_PRESET_SPECS.chase.pos.forward + expectedPull;
      const meanDist = dists.reduce((a, b) => a + b, 0) / dists.length;
      const surgeSpan = Math.max(...dists) - Math.min(...dists);

      assert.ok(
        Math.abs(meanDist - expectedDist) < 0.05,
        `${kmh}km/h camera lag detected: meanDist=${meanDist.toFixed(3)}m vs expected=${expectedDist.toFixed(3)}m`,
      );
      assert.ok(
        surgeSpan < 0.005,
        `${kmh}km/h frame-hitch rubber-band surge detected: ${surgeSpan.toFixed(4)}m`,
      );
      assert.ok(rig.worldPos.y >= MIN_CAMERA_GROUND_CLEARANCE_M);
    }
  });

  it('5. camera supports all 5 presets, transitions smoothly, freezes while paused, and snaps on reset', () => {
    assert.deepEqual(DRIVING_CAMERA_MODES, ['chase', 'close', 'far', 'hood', 'orbit']);
    const rig = createInitialCameraRigState();

    // Initialize at origin
    stepCameraRig(rig, {
      mode: 'chase',
      positionWorldIso: { x: 0, y: 0, z: 0.51 },
      orientationIso: { x: 0, y: 0, z: 0, w: 1 },
      forwardSpeedMS: 10,
      orbitYaw: 0.5,
      orbitPitch: 0.25,
      orbitDistance: 7.4,
      dtSeconds: 1 / 60,
      paused: false,
    });
    const chaseZ = rig.worldPos.z;

    // Switch to far chase -> must transition smoothly (never jump in 1 frame)
    stepCameraRig(rig, {
      mode: 'far',
      positionWorldIso: { x: 0, y: 0, z: 0.51 },
      orientationIso: { x: 0, y: 0, z: 0, w: 1 },
      forwardSpeedMS: 10,
      orbitYaw: 0.5,
      orbitPitch: 0.25,
      orbitDistance: 7.4,
      dtSeconds: 1 / 60,
      paused: false,
    });
    assert.ok(rig.worldPos.z < chaseZ && rig.worldPos.z > CAMERA_PRESET_SPECS.far.pos.forward);

    // Pause freezes non-orbit camera position completely
    const pausedPos = { ...rig.worldPos };
    stepCameraRig(rig, {
      mode: 'far',
      positionWorldIso: { x: 50, y: 0, z: 0.51 },
      orientationIso: { x: 0, y: 0, z: 0, w: 1 },
      forwardSpeedMS: 20,
      orbitYaw: 0.5,
      orbitPitch: 0.25,
      orbitDistance: 7.4,
      dtSeconds: 1 / 60,
      paused: true,
    });
    assert.deepEqual(rig.worldPos, pausedPos);

    // Hood camera snaps cleanly on reset to forward cowl position
    rig.initialized = false;
    stepCameraRig(rig, {
      mode: 'hood',
      positionWorldIso: { x: 0, y: 0, z: 0.51 },
      orientationIso: { x: 0, y: 0, z: 0, w: 1 },
      forwardSpeedMS: 0,
      orbitYaw: 0.5,
      orbitPitch: 0.25,
      orbitDistance: 7.4,
      dtSeconds: 1 / 60,
      paused: false,
    });
    assert.ok(rig.worldPos.z > 0.3 && rig.worldPos.z < 0.8);
    assert.ok(rig.worldTarget.z > 15);
  });

  it('6. physics/visual coordinate mapping, wheel alignment, steering sign & spin wrap are exact', () => {
    const vc = createKx01VehicleConfig();
    const fl = vc.wheels[0];
    const rl = vc.wheels[2];
    const wheelbase = fl.mountPositionBodyM.x - rl.mountPositionBodyM.x;
    assert.ok(Math.abs(wheelbase - vc.chassis.wheelbaseM) < 1e-6);

    // ISO +X forward -> Babylon +Z forward; ISO +Y left -> Babylon -X left
    const fwd = isoToBabylonPosition({ x: 1, y: 0, z: 0 });
    assert.ok(fwd.x === 0 && fwd.y === 0 && fwd.z === 1);
    const left = isoToBabylonPosition({ x: 0, y: 1, z: 0 });
    assert.ok(left.x === -1 && left.y === 0 && left.z === 0);

    // Left steering (+0.3 rad CCW around +Z) -> negative Babylon Y rotation
    assert.equal(computeWheelSteerRadBabylon(0.3), -0.3);
    assert.equal(computeWheelSpinRadBabylon(1.25), 1.25);

    // Quaternion conversion preserves unit length & left turn maps to Babylon -X
    const yawLeftIso = { x: 0, y: 0, z: Math.sin(0.25), w: Math.cos(0.25) };
    const bq = isoToBabylonQuat(yawLeftIso);
    assert.ok(Math.abs(Math.hypot(bq.x, bq.y, bq.z, bq.w) - 1) < 1e-9);
    const turnedFwd = rotateVecByQuat({ x: 1, y: 0, z: 0 }, yawLeftIso);
    assert.ok(turnedFwd.y > 0, 'positive ISO yaw turns left (+Y)');

    // SnapshotInterpolator tracks render pose cleanly in lockstep with physics
    const { sim, step } = createSim(2);
    const interp = new SnapshotInterpolator();
    for (let i = 0; i < 6; i += 1) {
      step(2);
      interp.push(sim.createSnapshot(), i * 16.67);
    }
    const pose = interp.sample(100);
    assert.ok(pose !== null);
    assert.equal(pose.wheels.length, 4);
  });

  it('7. InstrumentCluster and Phase 4.4.5 diagnostic export strictly separate engineStatus from transmissionGear', () => {
    const { sim, cmd, step } = createSim();
    step(2);
    cmd({ type: 'SET_CLUTCH', value: 1 });
    step(2);
    cmd({ type: 'SELECT_GEAR', gear: 6 });
    step(2);
    const snap = sim.createSnapshot();

    const metrics = deriveInstrumentMetrics({
      snapshot: snap,
      redlineRpm: 7400,
      idleRpm: 850,
      speedUnit: 'kmh',
      currentGearFallback: 0,
      maxForwardGear: 6,
    });
    assert.equal(metrics.gear, 6);
    assert.equal(metrics.gearLabel, '6');
    assert.equal(metrics.engineStatus, 'IDLE');
    assert.equal(formatGearLabel(-1), 'R');
    assert.equal(formatGearLabel(0), 'N');
    assert.equal(formatGearLabel(6), '6');

    const payload = buildDiagnosticExportPayload({
      snapshot: snap,
      odometer: { totalDistanceM: 12.5, tripAM: 12.5, tripBM: 0 },
      motionDiag: {
        cameraPositionErrorM: 0,
        cameraTargetErrorM: 0,
        cameraMode: 'chase',
        cameraPosition: { x: 0, y: 2.15, z: -6.4 },
        cameraTarget: { x: 0, y: 0.58, z: 4.5 },
        interpolationAlpha: 1,
        bufferedSnapshots: 4,
        rejectedSnapshots: 0,
        renderForwardSpeedMS: 0,
        renderPosX: 0,
        renderPosition: { x: 0, y: 0, z: 0.51 },
        renderOrientation: { x: 0, y: 0, z: 0, w: 1 },
        renderTick: snap.tick,
        renderSimTimeS: snap.simTimeS,
      },
      anomalies: {
        velocitySignReversals: 0,
        accelSignReversals: 0,
        alternatingForceOscillations: 0,
        wheelSpeedDiscontinuities: 0,
        rpmDiscontinuities: 0,
        snapshotTickRollbacks: 0,
        snapshotTimeRegressions: 0,
        chassisPositionJumps: 0,
        highSpeedForceSpikes: 0,
        highSpeedAccelReversals: 0,
        highSpeedSlipSpikes: 0,
      },
      history: [
        {
          snapshotTick: snap.tick,
          simTimeS: snap.simTimeS,
          renderSimTimeS: snap.simTimeS,
          speedMS: 0,
          renderSpeedMS: 0,
          longitudinalAccelMS2: 0,
          totalTyreForceN: 0,
          engineRpm: snap.engineRpm,
          engineStatus: snap.engineStatus,
          transmissionGear: 6,
          transmissionGearLabel: '6',
          throttle: 0,
          brake: 0,
          clutch: 1,
          engineTorqueNm: snap.engineTorqueNm,
          clutchTorqueNm: snap.clutchTransmittedTorqueNm,
          drivenWheelOmegaRadS: [0, 0],
          drivenWheelSlipRatio: [0, 0],
          physicsPosition: { x: 0, y: 0, z: 0.51 },
          renderPosition: { x: 0, y: 0, z: 0.51 },
          physicsOrientation: { x: 0, y: 0, z: 0, w: 1 },
          renderOrientation: { x: 0, y: 0, z: 0, w: 1 },
          cameraPosition: { x: 0, y: 2.15, z: -6.4 },
          cameraTarget: { x: 0, y: 0.58, z: 4.5 },
          cameraMode: 'chase',
        },
      ],
      capture: {
        status: 'STOPPED',
        scenario: 'gear-shifts',
        startedAt: '2026-12-30T00:00:00.000Z',
        stoppedAt: '2026-12-30T00:00:05.000Z',
        intervalMs: 50,
      },
    });

    assert.equal(payload.schemaVersion, '4.4.5-telemetry');
    assert.equal(payload.capture.status, 'STOPPED');
    assert.equal(payload.capture.scenario, 'gear-shifts');
    assert.equal(payload.capture.wasMovingDuringCapture, false);
    assert.equal(payload.latestState?.transmissionGear, 6);
    assert.equal(payload.latestState?.transmissionGearLabel, '6');
    assert.equal(payload.latestState?.engineStatus, 'IDLE');
    assert.equal(payload.history[0].transmissionGear, 6);
    assert.equal(payload.history[0].engineStatus, 'IDLE');
  });

  it('8. deterministic replay produces bit-exact longitudinal & camera states', () => {
    const run = () => {
      const { sim, step, launch, shiftTo } = createSim();
      launch(0.9, 20);
      step(180);
      shiftTo(2, 0.9);
      step(180);
      const snap = sim.createSnapshot();
      const rig = createInitialCameraRigState();
      stepCameraRig(rig, {
        mode: 'chase',
        positionWorldIso: snap.vehicle!.positionWorldM,
        orientationIso: snap.vehicle!.orientation,
        forwardSpeedMS: snap.vehicle!.diagnostics.forwardSpeedMS,
        orbitYaw: 0,
        orbitPitch: 0.25,
        orbitDistance: 7.4,
        dtSeconds: 1 / 60,
        paused: false,
      });
      return {
        tick: snap.tick,
        x: snap.vehicle!.positionWorldM.x,
        vx: snap.vehicle!.diagnostics.forwardSpeedMS,
        rpm: snap.engineRpm,
        camZ: rig.worldPos.z,
      };
    };

    assert.deepEqual(run(), run());
  });
});
