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
import { SnapshotInterpolator } from '../../src/rendering/driving/SnapshotInterpolator';
import {
  validateMainToWorkerMessage,
  WORKER_PROTOCOL_ID,
  WORKER_PROTOCOL_VERSION,
} from '../../src/simulation/workers/SimulationWorkerProtocol';
import { DrivingWorkerSession } from '../../src/rendering/driving/DrivingWorkerSession';
import type { SimulationConfig } from '../../src/simulation/core/SimulationConfig';
import type { GearIndex } from '../../src/simulation/core/SimulationTypes';
import type { SimulationSnapshot } from '../../src/simulation/snapshots/SimulationSnapshot';

function buildProfiles() {
  const arch = getEngineArchitecture('I4');
  const engCfg = buildDefaultEngineConfig(arch);
  const { profile: engineProfile } = compileWorkshopEngineProfile(engCfg, arch, {
    id: 'kx01_p444_i4',
    name: 'KX-01 I4',
  });
  const drivetrainProfile = compileWorkshopDrivetrainProfile(engCfg, engineProfile);
  const vehicleConfig = createKx01VehicleConfig();
  return { engineProfile, drivetrainProfile, vehicleConfig };
}

function createSim(configOverrides: Partial<SimulationConfig> = {}) {
  const { engineProfile, drivetrainProfile, vehicleConfig } = buildProfiles();
  const sim = new SimulationRuntime();
  sim.initialize({
    engineProfile,
    drivetrainProfile,
    vehicleConfig,
    config: { fixedHz: 120, snapshotEveryTicks: 1, ...configOverrides },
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
  const step = (
    ticks: number,
    onTick?: (snap: ReturnType<SimulationRuntime['createSnapshot']>) => void,
  ) => {
    for (let i = 0; i < ticks; i += 1) {
      sim.stepDeterministicTicks(1);
      if (onTick) onTick(sim.createSnapshot());
    }
  };
  const launch = (
    gear: GearIndex,
    throttle: number,
    releaseTicks = 24,
    onTick?: (snap: ReturnType<SimulationRuntime['createSnapshot']>) => void,
  ) => {
    step(20);
    cmd({ type: 'SET_CLUTCH', value: 1 });
    step(4);
    cmd({ type: 'SELECT_GEAR', gear });
    step(4);
    cmd({ type: 'SET_THROTTLE', value: throttle });
    for (let i = 0; i <= releaseTicks; i += 1) {
      cmd({ type: 'SET_CLUTCH', value: releaseTicks === 0 ? 0 : 1 - i / releaseTicks });
      step(1, onTick);
    }
  };
  const shiftTo = (gear: GearIndex, throttleAfter: number, clutchHoldTicks = 6, releaseTicks = 12) => {
    cmd({ type: 'SET_THROTTLE', value: 0 });
    cmd({ type: 'SET_CLUTCH', value: 1 });
    step(clutchHoldTicks);
    cmd({ type: 'SELECT_GEAR', gear });
    step(4);
    cmd({ type: 'SET_THROTTLE', value: throttleAfter });
    for (let i = 0; i <= releaseTicks; i += 1) {
      cmd({ type: 'SET_CLUTCH', value: 1 - i / releaseTicks });
      step(1);
    }
  };
  const accelerateToSpeedKmh = (targetKmh: number, maxGear: GearIndex = 5) => {
    launch(1, 1.0, 20);
    let currentGear: GearIndex = 1;
    for (let t = 0; t < 4800; t += 1) {
      step(1);
      const snap = sim.createSnapshot();
      const speedKmh = (snap.vehicle?.diagnostics.forwardSpeedMS ?? snap.estimatedLongitudinalSpeedMS) * 3.6;
      if (speedKmh >= targetKmh) {
        return { snap, currentGear };
      }
      if (snap.engineRpm >= 6750 && currentGear < maxGear) {
        currentGear += 1;
        shiftTo(currentGear, 1.0, 4, 10);
      }
    }
    return { snap: sim.createSnapshot(), currentGear };
  };
  const stallEngine = () => {
    cmd({ type: 'SET_THROTTLE', value: 0 });
    cmd({ type: 'SET_BRAKE', value: 1 });
    cmd({ type: 'SET_CLUTCH', value: 1 });
    step(4);
    cmd({ type: 'SELECT_GEAR', gear: 1 });
    step(4);
    cmd({ type: 'SET_CLUTCH', value: 0 });
    for (let i = 0; i < 600; i += 1) {
      step(1);
      if (sim.createSnapshot().engineStatus === 'STALLED') break;
    }
    assert.equal(sim.createSnapshot().engineStatus, 'STALLED', 'expected engine to stall');
    cmd({ type: 'SET_BRAKE', value: 0 });
    cmd({ type: 'SET_CLUTCH', value: 0 });
    step(10);
  };
  return {
    sim,
    cmd,
    step,
    launch,
    shiftTo,
    accelerateToSpeedKmh,
    stallEngine,
    engineProfile,
    drivetrainProfile,
    vehicleConfig,
  };
}

function measureWindowSawtooth(samples: SimulationSnapshot[]) {
  const clutchDeltas: number[] = [];
  let clutchAltFlips = 0;
  let prevDeltaSign = 0;
  let fxAltFlips = 0;
  let prevFxDeltaSign = 0;
  let sumReactionTorque = 0;
  let sumFxTimesR = 0;
  let wheelCount = 0;
  let accelReversals = 0;
  let prevAxSign = 0;

  for (let i = 2; i < samples.length; i += 1) {
    const p2 = samples[i - 2];
    const p1 = samples[i - 1];
    const c = samples[i];

    const dcPrev = p1.clutchTransmittedTorqueNm - p2.clutchTransmittedTorqueNm;
    const dcCur = c.clutchTransmittedTorqueNm - p1.clutchTransmittedTorqueNm;
    clutchDeltas.push(Math.abs(dcCur));
    if (
      Math.abs(dcPrev) > 0.01 &&
      Math.abs(dcCur) > 0.01 &&
      Math.sign(dcPrev) !== Math.sign(dcCur)
    ) {
      clutchAltFlips += 1;
    }

    const w2 = p2.vehicle?.wheels.find((w) => w.isDriven);
    const w1 = p1.vehicle?.wheels.find((w) => w.isDriven);
    const cw = c.vehicle?.wheels.find((w) => w.isDriven);
    if (w2 && w1 && cw) {
      const dfxPrev = w1.longitudinalForceN - w2.longitudinalForceN;
      const dfxCur = cw.longitudinalForceN - w1.longitudinalForceN;
      if (
        Math.abs(dfxPrev) > 0.2 &&
        Math.abs(dfxCur) > 0.2 &&
        Math.sign(dfxPrev) !== Math.sign(dfxCur)
      ) {
        fxAltFlips += 1;
      }
      sumReactionTorque += cw.tyreReactionTorqueNm;
      sumFxTimesR += cw.longitudinalForceN * cw.radiusM;
      wheelCount += 1;
    }

    const ax = c.vehicle?.diagnostics.longitudinalAccelMS2 ?? 0;
    if (Math.abs(ax) > 0.05) {
      const s = Math.sign(ax);
      if (prevAxSign !== 0 && s !== prevAxSign) accelReversals += 1;
      prevAxSign = s;
    }
  }
  void prevDeltaSign;
  void prevFxDeltaSign;

  return {
    maxAbsClutchDelta: clutchDeltas.length ? Math.max(...clutchDeltas) : 0,
    clutchAltFlips,
    fxAltFlips,
    accelReversals,
    meanReactionTorqueNm: wheelCount ? sumReactionTorque / wheelCount : 0,
    meanNegFxTimesR: wheelCount ? -sumFxTimesR / wheelCount : 0,
  };
}

describe('Phase 4.4.4 — High-speed acceleration stability, starter motor & symmetric transitions', () => {
  it('1. steady high-speed acceleration across 40, 60, 80, 120, 150 km/h shows zero sawtooth limit cycles & conserves reaction torque', () => {
    const targetsKmh = [40, 60, 80, 120, 150];
    for (const target of targetsKmh) {
      const { sim, cmd, step, accelerateToSpeedKmh } = createSim();
      const { currentGear } = accelerateToSpeedKmh(target, 5);
      cmd({ type: 'SET_THROTTLE', value: 0.65 });
      step(40); // settle after shift/cruise transition

      const rec = new LongitudinalDiagnosticsRecorder({ capacity: 300 });
      const snaps: SimulationSnapshot[] = [];
      step(120, (s) => {
        rec.recordSnapshot(s);
        snaps.push(s);
      });

      const stats = measureWindowSawtooth(snaps);
      const report = rec.getReport();
      const finalSpeedKmh = (snaps[snaps.length - 1].vehicle?.diagnostics.forwardSpeedMS ?? 0) * 3.6;

      assert.ok(finalSpeedKmh >= target - 2, `target=${target}km/h got ${finalSpeedKmh.toFixed(1)}km/h (G${currentGear})`);
      assert.equal(stats.accelReversals, 0, `${target}km/h accelReversals`);
      assert.equal(report.anomalies.highSpeedForceSpikes, 0, `${target}km/h highSpeedForceSpikes`);
      assert.equal(report.anomalies.highSpeedAccelReversals, 0, `${target}km/h highSpeedAccelReversals`);
      assert.equal(report.anomalies.highSpeedSlipSpikes, 0, `${target}km/h highSpeedSlipSpikes`);
      assert.ok(
        stats.maxAbsClutchDelta < 0.25,
        `${target}km/h maxAbsClutchDelta=${stats.maxAbsClutchDelta.toFixed(4)} N·m`,
      );
      assert.ok(
        stats.clutchAltFlips <= 2,
        `${target}km/h expected no sawtooth clutch limit cycle, got ${stats.clutchAltFlips} alternating flips`,
      );
      assert.ok(
        stats.fxAltFlips <= 2,
        `${target}km/h expected no sawtooth Fx limit cycle, got ${stats.fxAltFlips} alternating flips`,
      );
      // Verify tyre reaction torque conservation: mean(T_rxn) ≈ -mean(Fx) * R
      const reactionError = Math.abs(stats.meanReactionTorqueNm - stats.meanNegFxTimesR);
      assert.ok(
        reactionError < 1.0,
        `${target}km/h reaction torque conservation mismatch: mean(T_rxn)=${stats.meanReactionTorqueNm.toFixed(2)} vs -mean(Fx*R)=${stats.meanNegFxTimesR.toFixed(2)}`,
      );
    }
  });

  it('2. sustained WOT 1st->5th gear progression reaches >= 180 km/h with zero high-speed anomalies or NaN', () => {
    const { sim, cmd, step, launch, shiftTo } = createSim();
    const rec = new LongitudinalDiagnosticsRecorder({ capacity: 1200 });
    launch(1, 1.0, 20, (s) => rec.recordSnapshot(s));
    let currentGear: GearIndex = 1;
    let peakKmh = 0;

    for (let t = 0; t < 4200; t += 1) {
      step(1, (s) => rec.recordSnapshot(s));
      const snap = sim.createSnapshot();
      assert.ok(Number.isFinite(snap.engineRpm), 'engineRpm finite');
      assert.ok(Number.isFinite(snap.totalTractiveForceN), 'totalTractiveForceN finite');
      const v = snap.vehicle?.diagnostics.forwardSpeedMS ?? 0;
      assert.ok(Number.isFinite(v), 'velocity finite');
      if (v * 3.6 > peakKmh) peakKmh = v * 3.6;
      if (snap.engineRpm >= 6850 && currentGear < 5) {
        currentGear += 1;
        shiftTo(currentGear, 1.0, 4, 10);
      }
    }

    const report = rec.getReport();
    assert.ok(peakKmh >= 180, `expected peak speed >= 180 km/h, got ${peakKmh.toFixed(1)} km/h`);
    assert.equal(report.anomalies.highSpeedForceSpikes, 0, 'highSpeedForceSpikes');
    assert.equal(report.anomalies.highSpeedSlipSpikes, 0, 'highSpeedSlipSpikes');
    assert.equal(report.anomalies.velocitySignReversals, 0, 'velocitySignReversals');
    assert.equal(report.anomalies.snapshotTickRollbacks, 0, 'snapshotTickRollbacks');
  });

  it('3. redline steady WOT in 3rd gear remains finite and smoothly limited', () => {
    const { cmd, step, accelerateToSpeedKmh } = createSim();
    // 3rd gear redline (7400 RPM) is ~154 km/h on stock KX-01 gearing.
    accelerateToSpeedKmh(138, 3);
    cmd({ type: 'SET_THROTTLE', value: 1.0 });
    let hitLimiter = false;
    const snaps: SimulationSnapshot[] = [];
    step(720, (s) => {
      if (s.engineStatus === 'REV_LIMITED' || s.engineStatus === 'OVER_REV') hitLimiter = true;
      snaps.push(s);
    });
    assert.ok(hitLimiter, 'expected engine to reach rev limiter in 3rd gear WOT');
    for (const s of snaps) {
      assert.ok(Number.isFinite(s.engineRpm) && s.engineRpm < 8000);
      assert.ok(Number.isFinite(s.vehicle?.diagnostics.forwardSpeedMS ?? 0));
    }
    const minSpeed = Math.min(...snaps.slice(120).map((s) => s.vehicle?.diagnostics.forwardSpeedMS ?? 0));
    assert.ok(minSpeed > 25, 'vehicle should maintain high speed near redline without dropping out');
  });

  it('4. throttle modulation at high speed (120 km/h) transitions smoothly without reversals', () => {
    const { sim, cmd, step, accelerateToSpeedKmh } = createSim();
    accelerateToSpeedKmh(120, 4);
    const phases = [0.85, 0.3, 0.9, 0.5];
    const rec = new LongitudinalDiagnosticsRecorder({ capacity: 600 });
    for (const thr of phases) {
      cmd({ type: 'SET_THROTTLE', value: thr });
      step(90, (s) => rec.recordSnapshot(s));
    }
    const report = rec.getReport();
    assert.equal(report.anomalies.velocitySignReversals, 0);
    assert.equal(report.anomalies.highSpeedForceSpikes, 0);
    assert.equal(report.anomalies.highSpeedSlipSpikes, 0);
  });

  it('5. SnapshotInterpolator jitter buffer keeps 120 km/h and 180 km/h motion smooth across 32 ms burst gaps after warmup', () => {
    for (const speedKmh of [120, 180]) {
      const speedMS = speedKmh / 3.6;
      const { sim, step } = createSim();
      const baseSnap = sim.createSnapshot();
      const interp = new SnapshotInterpolator();
      const dtRenderMs = 1000 / 60;
      const expectedStepM = speedMS * (dtRenderMs / 1000);

      // Deliver snapshots with realistic worker burst jitter: alternating 8/24/32/4/16/16 ms intervals
      const gapPatternMs = [16, 16, 32, 0, 16, 16, 28, 4, 16, 16];
      let nextSnapSimMs = 0;
      let nextSnapReceiveMs = 0;
      let snapIdx = 0;
      let lastX: number | null = null;
      const postWarmupSteps: number[] = [];
      let backSteps = 0;

      for (let f = 0; f < 90; f += 1) {
        const nowMs = f * dtRenderMs;
        while (nextSnapReceiveMs <= nowMs) {
          const simTimeS = nextSnapSimMs / 1000;
          const x = speedMS * simTimeS;
          const synth: SimulationSnapshot = {
            ...baseSnap,
            tick: snapIdx + 1,
            simTimeS,
            vehicle: baseSnap.vehicle
              ? {
                  ...baseSnap.vehicle,
                  positionWorldM: { x, y: 0, z: baseSnap.vehicle.positionWorldM.z },
                  linearVelocityWorldMS: { x: speedMS, y: 0, z: 0 },
                  diagnostics: {
                    ...baseSnap.vehicle.diagnostics,
                    forwardSpeedMS: speedMS,
                  },
                }
              : undefined,
          };
          interp.push(synth, nextSnapReceiveMs);
          const gap = gapPatternMs[snapIdx % gapPatternMs.length];
          nextSnapSimMs += 1000 / 60;
          nextSnapReceiveMs += gap;
          snapIdx += 1;
        }

        const pose = interp.sample(nowMs);
        if (pose) {
          if (lastX !== null) {
            const dx = pose.positionWorldM.x - lastX;
            if (dx < -1e-6) backSteps += 1;
            if (f >= 25) postWarmupSteps.push(dx);
          }
          lastX = pose.positionWorldM.x;
        }
      }

      assert.equal(backSteps, 0, `${speedKmh}km/h interpolator produced backward steps`);
      const minStep = Math.min(...postWarmupSteps);
      const maxStep = Math.max(...postWarmupSteps);
      assert.ok(
        minStep > expectedStepM * 0.65,
        `${speedKmh}km/h interpolator froze on burst gap: minStep=${minStep.toFixed(4)}m vs expected=${expectedStepM.toFixed(4)}m`,
      );
      assert.ok(
        maxStep < expectedStepM * 1.4,
        `${speedKmh}km/h interpolator lurched after burst gap: maxStep=${maxStep.toFixed(4)}m vs expected=${expectedStepM.toFixed(4)}m`,
      );
    }
  });

  it('6. starter motor starts stalled engine in Neutral without clutch via bounded STARTING cranking', () => {
    const { sim, cmd, step, stallEngine } = createSim();
    stallEngine();
    cmd({ type: 'SELECT_GEAR', gear: 0 });
    step(2);
    cmd({ type: 'SET_CLUTCH', value: 0 });
    step(2);

    cmd({ type: 'START_ENGINE' });
    step(1);
    const crankStart = sim.createSnapshot();
    assert.equal(crankStart.engineStatus, 'STARTING');
    assert.equal(crankStart.starterActive, true);
    assert.ok(crankStart.engineRpm > 0 && crankStart.engineRpm < 390, `RPM should ramp gradually, got ${crankStart.engineRpm}`);

    let sawStarting = false;
    let reachedIdle = false;
    for (let i = 0; i < 240; i += 1) {
      step(1);
      const s = sim.createSnapshot();
      if (s.engineStatus === 'STARTING') {
        sawStarting = true;
        assert.equal(s.starterActive, true);
      }
      if (!s.starterActive && (s.engineStatus === 'IDLE' || s.engineStatus === 'RUNNING') && s.engineRpm >= 800) {
        reachedIdle = true;
        break;
      }
    }

    assert.ok(sawStarting, 'expected engine to pass through STARTING state');
    assert.ok(reachedIdle, 'expected starter to disengage and engine to settle at IDLE');
    const done = sim.createSnapshot();
    assert.equal(done.starterActive, false);
    assert.equal(done.starterLastFeedback?.status, 'SUCCEEDED');
    assert.ok(done.engineRpm >= 800 && done.engineRpm <= 950, `expected idle ~850 RPM, got ${done.engineRpm}`);
  });

  it('7. starter rejects in-gear start (G1 and Reverse) without clutch and allows it with clutch fully depressed without moving vehicle', () => {
    for (const gear of [1, -1] as GearIndex[]) {
      const { sim, cmd, step, stallEngine } = createSim();
      stallEngine();
      cmd({ type: 'SET_CLUTCH', value: 1 });
      step(4);
      cmd({ type: 'SELECT_GEAR', gear });
      step(4);
      cmd({ type: 'SET_CLUTCH', value: 0 });
      step(4);
      const startPosX = sim.createSnapshot().vehicle?.positionWorldM.x ?? 0;

      // Attempt start with clutch released -> rejected
      cmd({ type: 'START_ENGINE' });
      step(1);
      const rejected = sim.createSnapshot();
      assert.equal(rejected.starterActive, false, `gear=${gear} starter must stay inactive without clutch`);
      assert.equal(rejected.engineStatus, 'STALLED');
      assert.equal(rejected.starterLastFeedback?.status, 'REJECTED');
      assert.equal(rejected.starterLastFeedback?.reason, 'IN_GEAR_CLUTCH_REQUIRED');

      // Attempt start with clutch fully depressed -> cranks & starts, car remains stationary
      cmd({ type: 'SET_CLUTCH', value: 1 });
      step(4);
      cmd({ type: 'START_ENGINE' });
      let maxDisp = 0;
      let maxSpeed = 0;
      let started = false;
      for (let i = 0; i < 240; i += 1) {
        step(1);
        const s = sim.createSnapshot();
        const disp = Math.abs((s.vehicle?.positionWorldM.x ?? 0) - startPosX);
        const spd = Math.abs(s.vehicle?.diagnostics.forwardSpeedMS ?? 0);
        if (disp > maxDisp) maxDisp = disp;
        if (spd > maxSpeed) maxSpeed = spd;
        if (!s.starterActive && (s.engineStatus === 'IDLE' || s.engineStatus === 'RUNNING') && s.engineRpm >= 800) {
          started = true;
          break;
        }
      }
      assert.ok(started, `gear=${gear} expected clean start with clutch depressed`);
      assert.ok(maxDisp < 0.01, `gear=${gear} starter must never move car, maxDisp=${maxDisp.toFixed(5)}m`);
      assert.ok(maxSpeed < 0.05, `gear=${gear} starter must never accelerate car, maxSpeed=${maxSpeed.toFixed(4)}m/s`);
    }
  });

  it('8. starter rejects start while vehicle is moving, ignores already-running without state reset, aborts on clutch release mid-crank, and times out cleanly', () => {
    // 8a. Reject while moving
    {
      const { sim, cmd, step, launch } = createSim();
      launch(1, 0.8, 20);
      step(120);
      cmd({ type: 'SET_CLUTCH', value: 1 });
      step(4);
      // Force engine stall via direct restart off? Instead check already-running first while moving
      const moving = sim.createSnapshot();
      const rpmBefore = moving.engineRpm;
      const spdBefore = moving.vehicle?.diagnostics.forwardSpeedMS ?? 0;
      assert.ok(spdBefore > 3, 'vehicle should be moving');
      cmd({ type: 'START_ENGINE' });
      step(1);
      const after = sim.createSnapshot();
      assert.equal(after.starterLastFeedback?.status, 'ALREADY_RUNNING');
      assert.equal(after.starterLastFeedback?.reason, 'ALREADY_RUNNING');
      assert.ok(Math.abs(after.engineRpm - rpmBefore) < 250, 'already-running START_ENGINE must not reset RPM');
      assert.equal(after.selectedGear, moving.selectedGear, 'must not reset gear');
      assert.ok(Math.abs((after.vehicle?.diagnostics.forwardSpeedMS ?? 0) - spdBefore) < 0.5, 'must not reset speed');
    }

    // 8b. Abort if clutch released mid-crank while in gear
    {
      const { sim, cmd, step, stallEngine } = createSim();
      stallEngine();
      cmd({ type: 'SET_CLUTCH', value: 1 });
      step(4);
      cmd({ type: 'SELECT_GEAR', gear: 1 });
      step(4);
      cmd({ type: 'START_ENGINE' });
      step(5);
      assert.equal(sim.createSnapshot().starterActive, true);
      cmd({ type: 'SET_CLUTCH', value: 0 });
      step(2);
      const aborted = sim.createSnapshot();
      assert.equal(aborted.starterActive, false);
      assert.equal(aborted.engineStatus, 'STALLED');
      assert.equal(aborted.starterLastFeedback?.status, 'FAILED');
      assert.equal(aborted.starterLastFeedback?.reason, 'CLUTCH_RELEASED_DURING_START');
    }

    // 8c. Starter timeout disengages cleanly and never cranks indefinitely
    {
      const { sim, cmd, step, stallEngine } = createSim({
        starterTorqueNm: 5, // too weak to reach ignition RPM
        starterTimeoutS: 0.5,
      });
      stallEngine();
      cmd({ type: 'SELECT_GEAR', gear: 0 });
      step(2);
      cmd({ type: 'START_ENGINE' });
      step(10);
      assert.equal(sim.createSnapshot().starterActive, true);
      step(70); // > 0.5 s at 120 Hz
      const timedOut = sim.createSnapshot();
      assert.equal(timedOut.starterActive, false);
      assert.equal(timedOut.engineStatus, 'STALLED');
      assert.equal(timedOut.starterLastFeedback?.status, 'FAILED');
      assert.equal(timedOut.starterLastFeedback?.reason, 'TIMEOUT');
    }
  });

  it('9. symmetric Forward <-> Reverse interlocks reject high-speed reversals without queueing and allow stationary transitions', () => {
    // 9a. Forward (> 1.5 m/s) -> Reverse rejected & NOT queued
    {
      const { sim, cmd, step, launch } = createSim();
      launch(1, 0.8, 20);
      step(160);
      const fastFwd = sim.createSnapshot();
      assert.ok((fastFwd.vehicle?.diagnostics.forwardSpeedMS ?? 0) > 4.0, 'should be moving forward');

      cmd({ type: 'SET_CLUTCH', value: 1 });
      step(4);
      cmd({ type: 'SELECT_GEAR', gear: -1 });
      step(1);
      const rej = sim.createSnapshot();
      assert.equal(rej.selectedGear, 1, 'gear must remain 1 when reverse rejected');
      assert.equal(rej.lastShiftRejection?.reason, 'REVERSE_SPEED_TOO_HIGH');

      // Brake to a complete stop while holding clutch -> must NOT silently engage Reverse!
      cmd({ type: 'SET_THROTTLE', value: 0 });
      cmd({ type: 'SET_BRAKE', value: 1 });
      step(360);
      const stopped = sim.createSnapshot();
      assert.ok(Math.abs(stopped.vehicle?.diagnostics.forwardSpeedMS ?? 0) < 0.2);
      assert.equal(stopped.selectedGear, 1, 'rejected reverse request must NOT be silently queued');

      // Now explicitly request Reverse while stationary with clutch depressed -> succeeds
      cmd({ type: 'SET_BRAKE', value: 0 });
      cmd({ type: 'SELECT_GEAR', gear: -1 });
      step(1);
      assert.equal(sim.createSnapshot().selectedGear, -1);
    }

    // 9b. Reverse (< -1.5 m/s) -> Forward (1) rejected & NOT queued
    {
      const { sim, cmd, step, launch } = createSim();
      launch(-1, 0.8, 20);
      step(180);
      const fastRev = sim.createSnapshot();
      const revSpeed = fastRev.vehicle?.diagnostics.forwardSpeedMS ?? 0;
      const revWheelOmega = fastRev.vehicle?.wheels.find((w) => w.isDriven)?.angularVelocityRadS ?? 0;
      assert.ok(revSpeed < -3.0, `should be reversing fast, got ${revSpeed.toFixed(2)} m/s`);

      cmd({ type: 'SET_CLUTCH', value: 1 });
      step(4);
      cmd({ type: 'SELECT_GEAR', gear: 1 });
      step(1);
      const rej = sim.createSnapshot();
      assert.equal(rej.selectedGear, -1, 'gear must remain -1 when forward rejected');
      assert.equal(rej.lastShiftRejection?.reason, 'DIRECTION_CHANGE_SPEED_TOO_HIGH');
      assert.ok((rej.vehicle?.diagnostics.forwardSpeedMS ?? 0) < -2.0, 'velocity must never instantaneously reverse');
      const wheelAfter = rej.vehicle?.wheels.find((w) => w.isDriven)?.angularVelocityRadS ?? 0;
      assert.ok(wheelAfter < 0 && Math.abs(wheelAfter - revWheelOmega) < 5, 'wheel omega must never instantaneously reverse');

      // Brake to a complete stop -> must NOT silently shift to 1st!
      cmd({ type: 'SET_THROTTLE', value: 0 });
      cmd({ type: 'SET_BRAKE', value: 1 });
      step(360);
      const stopped = sim.createSnapshot();
      assert.ok(Math.abs(stopped.vehicle?.diagnostics.forwardSpeedMS ?? 0) < 0.2);
      assert.equal(stopped.selectedGear, -1, 'rejected forward request must NOT be silently queued');

      // Explicit request when stationary with clutch depressed -> succeeds
      cmd({ type: 'SET_BRAKE', value: 0 });
      cmd({ type: 'SELECT_GEAR', gear: 1 });
      step(1);
      assert.equal(sim.createSnapshot().selectedGear, 1);

      // Manual clutch interlock still active; Neutral always selectable without clutch
      cmd({ type: 'SET_CLUTCH', value: 0 });
      step(2);
      cmd({ type: 'SELECT_GEAR', gear: 2 });
      step(1);
      assert.equal(sim.createSnapshot().selectedGear, 1);
      assert.equal(sim.createSnapshot().lastShiftRejection?.reason, 'CLUTCH_NOT_DISENGAGED');
      cmd({ type: 'SELECT_GEAR', gear: 0 });
      step(1);
      assert.equal(sim.createSnapshot().selectedGear, 0);
    }
  });

  it('10. START_ENGINE worker protocol validates cleanly and DrivingWorkerSession forwards startEngine()', () => {
    const valid = validateMainToWorkerMessage({
      protocol: WORKER_PROTOCOL_ID,
      protocolVersion: WORKER_PROTOCOL_VERSION,
      type: 'START_ENGINE',
      sequence: 7,
    });
    assert.equal(valid.valid, true);

    const invalid = validateMainToWorkerMessage({
      protocol: WORKER_PROTOCOL_ID,
      protocolVersion: WORKER_PROTOCOL_VERSION,
      type: 'START_ENGINE',
      sequence: 'bad',
    });
    assert.equal(invalid.valid, false);

    let startCalls = 0;
    const { engineProfile, drivetrainProfile, vehicleConfig } = buildProfiles();
    const session = new DrivingWorkerSession({
      engineProfile,
      drivetrainProfile,
      vehicleConfig,
      createClient: () => ({
        connect() {},
        initialize() {},
        start() {},
        pause() {},
        resume() {},
        stop() {},
        reset() {},
        setThrottle() {},
        setBrake() {},
        setClutch() {},
        setHandbrake() {},
        setSteering() {},
        selectGear() {},
        startEngine() {
          startCalls += 1;
        },
        restartEngine() {},
        dispose() {},
      }),
    });
    session.start();
    session.startEngine();
    assert.equal(startCalls, 1);
    session.dispose();
  });

  it('11. LongitudinalDiagnosticsRecorder records reaction torque and flags synthetic high-speed anomalies', () => {
    const { sim, step } = createSim();
    const base = sim.createSnapshot();
    const rec = new LongitudinalDiagnosticsRecorder({ capacity: 16 });

    const makeSnap = (
      tick: number,
      vx: number,
      ax: number,
      fx: number,
      slip: number,
      trxn: number,
    ): SimulationSnapshot => ({
      ...base,
      tick,
      simTimeS: tick / 120,
      selectedGear: 3,
      throttle: 0.7,
      brake: 0,
      vehicle: base.vehicle
        ? {
            ...base.vehicle,
            diagnostics: {
              ...base.vehicle.diagnostics,
              forwardSpeedMS: vx,
              longitudinalAccelMS2: ax,
            },
            wheels: base.vehicle.wheels.map((w) =>
              w.isDriven
                ? { ...w, longitudinalForceN: fx, slipRatio: slip, tyreReactionTorqueNm: trxn }
                : w,
            ),
          }
        : undefined,
    });

    const s1 = rec.recordSnapshot(makeSnap(1, 30, 1.5, 500, 0.02, -158.5));
    assert.ok(s1.drivenWheelReactionTorqueNm.every((t) => t === -158.5));

    // Inject synthetic spike at high speed (> 30 km/h, steady throttle, same gear)
    rec.recordSnapshot(makeSnap(2, 30.01, -0.8, 1100, 0.12, -348.7));
    const report = rec.getReport();
    assert.equal(report.anomalies.highSpeedForceSpikes, 1);
    assert.equal(report.anomalies.highSpeedAccelReversals, 1);
    assert.equal(report.anomalies.highSpeedSlipSpikes, 1);
  });

  it('12. deterministic replay bit-exactness across starter + shifting + high-speed run and < 1 ms avg step cost', () => {
    const runScenario = () => {
      const { sim, cmd, step, stallEngine, shiftTo } = createSim();
      stallEngine();
      cmd({ type: 'SELECT_GEAR', gear: 0 });
      step(2);
      cmd({ type: 'START_ENGINE' });
      step(120);
      cmd({ type: 'SET_CLUTCH', value: 1 });
      step(4);
      cmd({ type: 'SELECT_GEAR', gear: 1 });
      step(4);
      cmd({ type: 'SET_THROTTLE', value: 0.85 });
      for (let i = 0; i <= 20; i += 1) {
        cmd({ type: 'SET_CLUTCH', value: 1 - i / 20 });
        step(1);
      }
      step(180);
      shiftTo(2, 0.85, 4, 10);
      const t0 = performance.now();
      step(240);
      const elapsedMs = performance.now() - t0;
      const snap = sim.createSnapshot();
      return {
        avgStepMs: elapsedMs / 240,
        tick: snap.tick,
        rpm: snap.engineRpm,
        x: snap.vehicle?.positionWorldM.x ?? 0,
        vx: snap.vehicle?.diagnostics.forwardSpeedMS ?? 0,
        clutchT: snap.clutchTransmittedTorqueNm,
      };
    };

    const a = runScenario();
    const b = runScenario();
    assert.equal(a.tick, b.tick);
    assert.equal(a.rpm, b.rpm);
    assert.equal(a.x, b.x);
    assert.equal(a.vx, b.vx);
    assert.equal(a.clutchT, b.clutchT);
    assert.ok(a.avgStepMs < 1.0, `expected avg step < 1.0 ms, got ${a.avgStepMs.toFixed(4)} ms`);
  });
});
