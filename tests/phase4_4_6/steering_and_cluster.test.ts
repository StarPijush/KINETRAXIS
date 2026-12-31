import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applySteeringCurve,
  clampControlOffset,
  computeMaxSteeringCommandScale,
  computeSpeedSensitiveInputScale,
  computeSteeringAssistScale,
  processTiltAngle,
  shapeSteeringInput,
  stepButtonSteering,
  stepReturnToCenter,
} from '../../src/rendering/driving/SteeringInputMath';
import {
  DrivingInputController,
  type DrivingCommandSink,
} from '../../src/rendering/driving/DrivingInputController';
import { deriveInstrumentMetrics } from '../../src/screens/Driving/InstrumentCluster';
import { DEFAULT_DRIVING_CONTROL_SETTINGS } from '../../src/data/settings';
import { loadSettings } from '../../src/services/SettingsService';
import type { SimulationSnapshot } from '../../src/simulation/snapshots/SimulationSnapshot';
import {
  SNAPSHOT_PROTOCOL_ID,
  SNAPSHOT_SCHEMA_VERSION,
} from '../../src/simulation/snapshots/SnapshotVersion';

function makeSinkSpy() {
  const sent = {
    throttle: [] as number[],
    brake: [] as number[],
    steering: [] as number[],
    handbrake: [] as number[],
    clutch: [] as number[],
    gear: [] as number[],
  };
  const sink: DrivingCommandSink = {
    setThrottle: (v) => sent.throttle.push(v),
    setBrake: (v) => sent.brake.push(v),
    setSteering: (v) => sent.steering.push(v),
    setHandbrake: (v) => sent.handbrake.push(v),
    setClutch: (v) => sent.clutch.push(v),
    selectGear: (g) => sent.gear.push(g),
  };
  return { sink, sent };
}

function makeSnapshot(overrides: Partial<SimulationSnapshot> = {}): SimulationSnapshot {
  return {
    protocol: SNAPSHOT_PROTOCOL_ID,
    version: SNAPSHOT_SCHEMA_VERSION,
    tick: 120,
    simTimeS: 1.0,
    simulationStatus: 'RUNNING',
    engineRpm: 3200,
    engineTorqueNm: 145,
    enginePowerWatts: 48_500,
    engineStatus: 'RUNNING',
    throttle: 0.4,
    brake: 0,
    clutch: 0,
    clutchEngagement: 1,
    clutchSlipRadS: 0,
    clutchTransmittedTorqueNm: 145,
    handbrake: 0,
    steer: 0.25,
    selectedGear: 3,
    transmissionInputRpm: 3200,
    transmissionOutputRpm: 2400,
    differentialOutputTorqueNm: 520,
    wheelAngularVelocitiesRadS: [45, 45, 45, 45],
    wheelTorquesNm: [0, 0, 260, 260],
    wheels: [],
    totalTractiveForceN: 700,
    estimatedLongitudinalSpeedMS: 14,
    fuelFlowKgS: 0.004,
    boostGaugePa: 0,
    warnings: [],
    diagnostics: {
      tick: 120,
      simTimeS: 1.0,
      fixedHz: 120,
      fixedDtS: 1 / 120,
      simulationSpeed: 1,
      paused: false,
      lastTickDurationMs: 0.2,
      avgTickDurationMs: 0.2,
      p95TickDurationMs: 0.3,
      maxTickDurationMs: 0.5,
      workerUtilizationRatio: 0.05,
      totalTicksExecuted: 120,
      overloadCount: 0,
      totalDroppedTimeS: 0,
      snapshotCount: 60,
      snapshotHzEstimate: 60,
      bufferAllocationCount: 0,
      activeTransport: 'transferable',
      crossOriginIsolated: false,
      commandQueueDepth: 0,
      commandsProcessed: 0,
      commandsRejected: 0,
      duplicateCommandsRejected: 0,
    },
    ...overrides,
  };
}

describe('Phase 4.4.6 — Steering Response Math & Controls', () => {
  it('steering curves are odd-symmetric, continuous, monotonic, and preserve full lock', () => {
    for (const curve of ['linear', 'progressive', 'sensitive'] as const) {
      assert.equal(applySteeringCurve(0, curve, 1.0), 0);
      assert.equal(applySteeringCurve(1, curve, 1.0), 1);
      assert.equal(applySteeringCurve(-1, curve, 1.0), -1);
      assert.equal(applySteeringCurve(Number.NaN, curve, 1.0), 0);
      assert.equal(applySteeringCurve(Number.POSITIVE_INFINITY, curve, 1.0), 0);

      let prev = -2;
      for (let i = -20; i <= 20; i += 1) {
        const x = i / 20;
        const y = applySteeringCurve(x, curve, 1.0);
        assert.ok(y >= -1 && y <= 1);
        assert.ok(y >= prev, `${curve} must be monotonic at x=${x}`);
        const negY = applySteeringCurve(-x, curve, 1.0);
        assert.ok(Math.abs(y + negY) < 1e-12, `${curve} must be odd-symmetric at x=${x}`);
        prev = y;
      }
    }

    // Progressive gives calmer precision near center than linear; sensitive responds sharper
    const prog = applySteeringCurve(0.3, 'progressive', 1.0);
    const lin = applySteeringCurve(0.3, 'linear', 1.0);
    const sens = applySteeringCurve(0.3, 'sensitive', 1.0);
    assert.ok(prog < lin, `progressive (${prog}) should be calmer near center than linear (${lin})`);
    assert.ok(sens > lin, `sensitive (${sens}) should be sharper near center than linear (${lin})`);
  });

  it('return-to-centre decays monotonically to exact 0 with zero overshoot or oscillation', () => {
    for (const startVal of [1.0, -0.85, 0.25, -0.05]) {
      let cur = startVal;
      const sign = Math.sign(startVal);
      for (let i = 0; i < 180; i += 1) {
        const next = stepReturnToCenter(cur, 7.5, 1 / 60);
        assert.ok(Math.abs(next) <= Math.abs(cur), 'return must never increase magnitude');
        assert.ok(next === 0 || Math.sign(next) === sign, 'return must never overshoot past zero');
        cur = next;
        if (cur === 0) break;
      }
      assert.equal(cur, 0, `must converge to exact zero from ${startVal}`);
    }
  });

  it('button steering ramps progressively and returns smoothly without instant full lock', () => {
    const dt = 1 / 60;
    let cur = 0;

    // First frame holding LEFT must NOT snap immediately to +1
    cur = stepButtonSteering(cur, 1, 3.4, 7.5, dt);
    assert.ok(cur > 0 && cur < 0.2, `expected smooth initial ramp, got ${cur}`);

    // Holding reaches full left lock smoothly
    for (let i = 0; i < 40; i += 1) {
      const next = stepButtonSteering(cur, 1, 3.4, 7.5, dt);
      assert.ok(next >= cur && next <= 1);
      cur = next;
    }
    assert.equal(cur, 1);

    // Releasing returns smoothly, NOT instant 0
    const firstRelease = stepButtonSteering(cur, 0, 3.4, 7.5, dt);
    assert.ok(firstRelease > 0.5 && firstRelease < 1.0);
    cur = firstRelease;
    for (let i = 0; i < 120; i += 1) {
      cur = stepButtonSteering(cur, 0, 3.4, 7.5, dt);
      if (cur === 0) break;
    }
    assert.equal(cur, 0);

    // Rapid direction reversal clears through smoothly
    cur = 0.8;
    const rev = stepButtonSteering(cur, -1, 3.4, 7.5, dt);
    assert.ok(rev < cur && rev > 0, 'reversal must sweep down smoothly, not teleport');
  });

  it('tilt processor calibrates neutral, applies deadzone, filters noise, and preserves ISO sign', () => {
    const init = { filteredDeg: 0, initialized: false };
    // Resting at +5° neutral should output exact 0 inside deadzone
    const neutral = processTiltAngle(5, init, {
      neutralDeg: 5,
      deadzoneDeg: 3,
      sensitivity: 1.0,
    });
    assert.equal(neutral.steer, 0);

    // Small jitter within deadzone remains exact 0
    const jitter = processTiltAngle(7.2, neutral.state, {
      neutralDeg: 5,
      deadzoneDeg: 3,
      sensitivity: 1.0,
      alpha: 0.3,
    });
    assert.equal(jitter.steer, 0);

    // Tilt RIGHT (+25° from 5° neutral) produces NEGATIVE ISO steering
    let state = neutral.state;
    let rightSteer = 0;
    for (let i = 0; i < 20; i += 1) {
      const res = processTiltAngle(25, state, {
        neutralDeg: 5,
        deadzoneDeg: 3,
        sensitivity: 1.0,
        alpha: 0.3,
      });
      state = res.state;
      rightSteer = res.steer;
    }
    assert.ok(rightSteer < -0.5 && rightSteer >= -1, `expected right steer < -0.5, got ${rightSteer}`);

    // Tilt LEFT (-20° from 5° neutral) produces POSITIVE ISO steering
    let leftSteer = 0;
    for (let i = 0; i < 25; i += 1) {
      const res = processTiltAngle(-20, state, {
        neutralDeg: 5,
        deadzoneDeg: 3,
        sensitivity: 1.0,
        alpha: 0.3,
      });
      state = res.state;
      leftSteer = res.steer;
    }
    assert.ok(leftSteer > 0.5 && leftSteer <= 1, `expected left steer > 0.5, got ${leftSteer}`);

    // Invalid NaN angle never poisons state or output
    const bad = processTiltAngle(Number.NaN, state, {
      neutralDeg: 5,
      deadzoneDeg: 3,
      sensitivity: 1.0,
    });
    assert.equal(bad.steer, 0);
  });

  it('speed-sensitive steering and steering assist attenuate gently without starving low-speed agility', () => {
    assert.equal(computeSpeedSensitiveInputScale(0, true), 1.0);
    assert.equal(computeSpeedSensitiveInputScale(6, true), 1.0);
    const s20 = computeSpeedSensitiveInputScale(20, true);
    const s45 = computeSpeedSensitiveInputScale(45, true);
    assert.ok(s20 < 1.0 && s20 > s45);
    assert.ok(s45 >= 0.75, 'high-speed input scale must keep strong authority floor');
    assert.equal(computeSpeedSensitiveInputScale(45, false), 1.0);

    assert.equal(computeSteeringAssistScale(0.2, 5, true), 1.0);
    assert.ok(computeSteeringAssistScale(0.2, 35, true) < 1.0);
    assert.ok(
      computeSteeringAssistScale(1.0, 35, true) > computeSteeringAssistScale(0.15, 35, true),
      'assist keeps more authority near full lock than micro-center corrections',
    );
    assert.equal(computeSteeringAssistScale(0.2, 35, false), 1.0);

    // Max angle scale respects preference & never exceeds native limit
    assert.equal(computeMaxSteeringCommandScale(32, 32), 1.0);
    assert.equal(computeMaxSteeringCommandScale(40, 32), 1.0);
    assert.ok(Math.abs(computeMaxSteeringCommandScale(24, 32) - 0.75) < 1e-9);

    const shapedLow = shapeSteeringInput({
      rawSteer: 0.5,
      curve: 'progressive',
      sensitivity: 1.0,
      speedSensitiveSteering: true,
      steeringAssist: true,
      vehicleSpeedMS: 3,
    });
    const shapedHigh = shapeSteeringInput({
      rawSteer: 0.5,
      curve: 'progressive',
      sensitivity: 1.0,
      speedSensitiveSteering: true,
      steeringAssist: true,
      vehicleSpeedMS: 40,
    });
    assert.ok(shapedHigh < shapedLow && shapedHigh > 0.15);
  });

  it('control offset clamping keeps layout safely bounded', () => {
    assert.deepEqual(clampControlOffset(120, -900), { x: 48, y: -48 });
    assert.deepEqual(clampControlOffset(Number.NaN, Number.POSITIVE_INFINITY), { x: 0, y: 0 });
    assert.deepEqual(clampControlOffset(11.6, -12.4), { x: 12, y: -12 });
  });

  it('DrivingInputController integrates curve, speed-sensitivity, profile updates, and multitouch isolation', () => {
    const { sink } = makeSinkSpy();
    const ctrl = new DrivingInputController(sink, {}, {
      steeringCurve: 'progressive',
      steeringSensitivity: 1.0,
      speedSensitiveSteering: true,
      steeringAssist: true,
    });

    // Simultaneous multitouch: throttle + brake + steering
    ctrl.updateVehicleSpeed(4);
    ctrl.setTouchThrottle(0.75);
    ctrl.setTouchBrake(0.1);
    ctrl.setTouchSteering(0.5);
    const lowSpeedSteer = ctrl.getState().steering;
    assert.ok(Math.abs(lowSpeedSteer - applySteeringCurve(0.5, 'progressive', 1.0)) < 1e-6);
    assert.equal(ctrl.getState().throttle, 0.75);
    assert.equal(ctrl.getState().brake, 0.1);

    // At highway speed, steering shapes smoothly without disturbing throttle
    ctrl.updateVehicleSpeed(38);
    ctrl.setTouchSteering(0.5);
    const highSpeedSteer = ctrl.getState().steering;
    assert.ok(highSpeedSteer < lowSpeedSteer && highSpeedSteer > 0);
    assert.equal(ctrl.getState().throttle, 0.75);

    // Switching curve live updates output immediately
    ctrl.setSteeringProfile({ steeringCurve: 'linear', speedSensitiveSteering: false, steeringAssist: false });
    assert.ok(Math.abs(ctrl.getState().steering - 0.5) < 1e-6);

    // Releasing steering preserves throttle
    ctrl.releaseTouchControl('steering');
    assert.equal(ctrl.getState().steering, 0);
    assert.equal(ctrl.getState().throttle, 0.75);

    // Pause / blur clears everything cleanly
    ctrl.setActive(false);
    assert.equal(ctrl.getState().throttle, 0);
    assert.equal(ctrl.getState().steering, 0);
  });

  it('SettingsService loads defaults cleanly when legacy settings lack Phase 4.4.6 fields', () => {
    const previousWindow = (globalThis as unknown as { window?: unknown }).window;
    const store = new Map<string, string>();
    store.set(
      'kinetraxis.settings.v1',
      JSON.stringify({
        controls: {
          driving: {
            steeringMode: 'tilt',
            wheelOffsetX: 999,
            wheelSize: 5.0,
          },
        },
      }),
    );
    (globalThis as unknown as { window: unknown }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
    };
    try {
      const loaded = loadSettings();
      assert.equal(loaded.controls.driving.steeringMode, 'tilt');
      assert.equal(loaded.controls.driving.steeringCurve, DEFAULT_DRIVING_CONTROL_SETTINGS.steeringCurve);
      assert.equal(loaded.controls.driving.wheelOffsetX, 48);
      assert.equal(loaded.controls.driving.wheelSize, 1.35);
      assert.equal(loaded.controls.driving.speedSensitiveSteering, true);
      assert.equal(loaded.controls.driving.steeringAssist, true);
    } finally {
      if (previousWindow === undefined) {
        delete (globalThis as unknown as { window?: unknown }).window;
      } else {
        (globalThis as unknown as { window: unknown }).window = previousWindow;
      }
    }
  });
});

describe('Phase 4.4.6 — Digital Instrument Cluster', () => {
  it('prefers authoritative interpolated forward speed and handles invalid values safely', () => {
    const snap = makeSnapshot({ estimatedLongitudinalSpeedMS: 10 });
    const mInterp = deriveInstrumentMetrics({
      snapshot: snap,
      renderForwardSpeedMS: 20,
      redlineRpm: 7200,
      idleRpm: 850,
      speedUnit: 'kmh',
      currentGearFallback: 0,
    });
    assert.ok(Math.abs(mInterp.speedDisplay - 72) < 0.01);

    const mMph = deriveInstrumentMetrics({
      snapshot: snap,
      renderForwardSpeedMS: 20,
      redlineRpm: 7200,
      idleRpm: 850,
      speedUnit: 'mph',
      currentGearFallback: 0,
    });
    assert.ok(Math.abs(mMph.speedDisplay - 44.7388) < 0.05);

    const mFallback = deriveInstrumentMetrics({
      snapshot: snap,
      renderForwardSpeedMS: Number.NaN,
      redlineRpm: 7200,
      idleRpm: 850,
      speedUnit: 'kmh',
      currentGearFallback: 0,
    });
    assert.ok(Math.abs(mFallback.speedDisplay - 36) < 0.01);
  });

  it('strictly separates transmission gear from engine state (starting/off/stalled/rev-limited)', () => {
    const startingInGear = deriveInstrumentMetrics({
      snapshot: makeSnapshot({
        selectedGear: 1,
        engineStatus: 'STARTING',
        starterActive: true,
        engineRpm: 240,
      }),
      redlineRpm: 7200,
      idleRpm: 850,
      speedUnit: 'kmh',
      currentGearFallback: 0,
    });
    assert.equal(startingInGear.gearLabel, '1');
    assert.equal(startingInGear.isStarting, true);
    assert.equal(startingInGear.engineStatus, 'STARTING');

    const stalledReverse = deriveInstrumentMetrics({
      snapshot: makeSnapshot({
        selectedGear: -1,
        engineStatus: 'STALLED',
        engineRpm: 0,
      }),
      redlineRpm: 7200,
      idleRpm: 850,
      speedUnit: 'kmh',
      currentGearFallback: 0,
    });
    assert.equal(stalledReverse.gearLabel, 'R');
    assert.equal(stalledReverse.isStalled, true);

    const revLimited = deriveInstrumentMetrics({
      snapshot: makeSnapshot({
        selectedGear: 2,
        engineStatus: 'REV_LIMITED',
        engineRpm: 7200,
      }),
      redlineRpm: 7200,
      idleRpm: 850,
      speedUnit: 'kmh',
      currentGearFallback: 0,
    });
    assert.equal(revLimited.gearLabel, '2');
    assert.equal(revLimited.isOverRev, true);
  });

  it('does not mutate snapshot and keeps unmodeled telemetry strictly null', () => {
    const snap = makeSnapshot({ selectedGear: 4, engineRpm: 4500 });
    const frozen = Object.freeze(snap);
    const m = deriveInstrumentMetrics({
      snapshot: frozen,
      redlineRpm: 7200,
      idleRpm: 850,
      speedUnit: 'kmh',
      currentGearFallback: 0,
    });
    assert.equal(m.gearLabel, '4');
    assert.equal(m.rpm, 4500);
    assert.equal(m.unsupportedTelemetry.coolantTemp, null);
    assert.equal(m.unsupportedTelemetry.oilTemp, null);
    assert.equal(m.unsupportedTelemetry.fuelLevelPct, null);
    assert.equal(m.unsupportedTelemetry.batteryVoltageV, null);
  });
});
