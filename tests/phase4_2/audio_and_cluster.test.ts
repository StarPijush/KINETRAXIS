import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getEngineArchitecture } from '../../src/engine/architecture/engineArchitectures';
import { buildDefaultEngineConfig } from '../../src/engine/library/EngineLibraryTypes';
import {
  compileWorkshopDrivetrainProfile,
  compileWorkshopEngineProfile,
} from '../../src/engine/performance/EnginePerformanceBridge';
import { AudioEngineController } from '../../src/audio/AudioEngineController';
import { AudioLifecycle, type AudioContextLike } from '../../src/audio/AudioLifecycle';
import { AudioManager } from '../../src/audio/AudioManager';
import { computeBrakeAudioParams } from '../../src/audio/BrakeAudio';
import {
  buildEngineAudioProfile,
  computeEngineSynthesisParams,
} from '../../src/audio/EngineAudioProfile';
import { computeTyreAudioParams } from '../../src/audio/TyreAudio';
import {
  computeRpmTicks,
  deriveInstrumentMetrics,
} from '../../src/screens/Driving/InstrumentCluster';
import { createKx01VehicleConfig } from '../../src/simulation/vehicle/VehicleConfig';
import { SimulationRuntime } from '../../src/simulation/runtime/SimulationRuntime';
import type { SimulationSnapshot } from '../../src/simulation/snapshots/SimulationSnapshot';
import { SNAPSHOT_PROTOCOL_ID, SNAPSHOT_SCHEMA_VERSION } from '../../src/simulation/snapshots/SnapshotVersion';

function buildRealProfile(family: 'I4' | 'V8' | 'ROTARY' = 'I4') {
  const arch = getEngineArchitecture(family);
  const cfg = buildDefaultEngineConfig(arch);
  return compileWorkshopEngineProfile(cfg, arch, {
    id: `test_${family.toLowerCase()}`,
    name: `Test ${family}`,
  }).profile;
}

function makeFakeContext(): AudioContextLike & {
  resumeCalls: number;
  suspendCalls: number;
  closeCalls: number;
  setState: (s: AudioContextState) => void;
} {
  let state: AudioContextState = 'suspended';
  return {
    get state() {
      return state;
    },
    sampleRate: 48000,
    currentTime: 0,
    resumeCalls: 0,
    suspendCalls: 0,
    closeCalls: 0,
    setState(s) {
      state = s;
    },
    async resume() {
      this.resumeCalls += 1;
      state = 'running';
    },
    async suspend() {
      this.suspendCalls += 1;
      state = 'suspended';
    },
    async close() {
      this.closeCalls += 1;
      state = 'closed';
    },
  };
}

function makeSnapshot(overrides: Partial<SimulationSnapshot> = {}): SimulationSnapshot {
  const baseWheel = (
    index: 0 | 1 | 2 | 3,
    corner: 'FL' | 'FR' | 'RL' | 'RR',
    overridesW: Partial<NonNullable<SimulationSnapshot['vehicle']>['wheels'][number]> = {},
  ) => ({
    index,
    corner,
    isFront: index < 2,
    isLeft: index % 2 === 0,
    isDriven: index >= 2,
    radiusM: 0.32,
    hubPositionWorldM: { x: 0, y: 0, z: 0.32 },
    spinAngleRad: 0,
    angularVelocityRadS: 50,
    steerAngleRad: 0,
    suspensionLengthM: 0.35,
    suspensionCompressionM: 0.05,
    suspensionCompressionRatio: 0.25,
    suspensionVelocityMS: 0,
    suspensionForceN: 3400,
    suspensionSpringForceN: 3400,
    suspensionDampingForceN: 0,
    suspensionBumpStopForceN: 0,
    staticRideHeightErrorM: 0,
    travelUtilization: 0.25,
    bumpStopActive: false,
    inContact: true,
    contactPointWorldM: { x: 0, y: 0, z: 0 },
    contactNormalWorld: { x: 0, y: 0, z: 1 },
    normalForceN: 3400,
    slipRatio: 0.02,
    slipAngleRad: 0.01,
    longitudinalForceN: 100,
    lateralForceN: 50,
    rollingResistanceN: 20,
    frictionUtilization: 0.25,
    tyreReactionTorqueNm: 32,
    brakeTorqueNm: 0,
    driveTorqueNm: 40,
    ...overridesW,
  });

  return {
    protocol: SNAPSHOT_PROTOCOL_ID,
    version: SNAPSHOT_SCHEMA_VERSION,
    tick: 120,
    simTimeS: 1.0,
    simulationStatus: 'RUNNING',
    engineRpm: 1800,
    engineTorqueNm: 110,
    enginePowerWatts: 20_700,
    engineStatus: 'RUNNING',
    throttle: 0.35,
    brake: 0,
    clutch: 0,
    clutchEngagement: 1,
    clutchSlipRadS: 0,
    clutchTransmittedTorqueNm: 110,
    handbrake: 0,
    steer: 0,
    selectedGear: 1,
    transmissionInputRpm: 1800,
    transmissionOutputRpm: 500,
    differentialOutputTorqueNm: 350,
    wheelAngularVelocitiesRadS: [50, 50, 50, 50],
    wheelTorquesNm: [0, 0, 175, 175],
    wheels: [],
    totalTractiveForceN: 500,
    estimatedLongitudinalSpeedMS: 16,
    fuelFlowKgS: 0.0022,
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
    vehicle: {
      vehicleId: 'kx-01',
      positionWorldM: { x: 10, y: 0, z: 0.55 },
      orientation: { x: 0, y: 0, z: 0, w: 1 },
      linearVelocityWorldMS: { x: 16, y: 0, z: 0 },
      angularVelocityWorldRadS: { x: 0, y: 0, z: 0 },
      linearAccelerationWorldMS2: { x: 0, y: 0, z: 0 },
      angularAccelerationWorldRadS2: { x: 0, y: 0, z: 0 },
      steerInput: 0,
      steeringCenterAngleRad: 0,
      frontLeftSteerAngleRad: 0,
      frontRightSteerAngleRad: 0,
      wheels: [
        baseWheel(0, 'FL'),
        baseWheel(1, 'FR'),
        baseWheel(2, 'RL'),
        baseWheel(3, 'RR'),
      ],
      diagnostics: {
        forwardSpeedMS: 16,
        lateralSpeedMS: 0,
        verticalSpeedMS: 0,
        totalSpeedMS: 16,
        rollAngleRad: 0,
        pitchAngleRad: 0,
        yawAngleRad: 0,
        yawRateRadS: 0,
        longitudinalAccelMS2: 0,
        lateralAccelMS2: 0,
        totalNormalLoadN: 13600,
        frontAxleNormalLoadN: 6800,
        rearAxleNormalLoadN: 6800,
        leftSideNormalLoadN: 6800,
        rightSideNormalLoadN: 6800,
        wheelsInContactCount: 4,
        numericalSanitizationsCount: 0,
        maxCompressionM: 0.05,
        maxExtensionM: 0,
        travelLimitHitsCount: 0,
        bumpStopHitsCount: 0,
        contactLossEventsCount: 0,
        maxNormalLoadN: 3400,
        maxNormalLoadDeltaN: 0,
        invalidForceCount: 0,
      },
    },
    ...overrides,
  };
}

describe('Phase 4.2 — Procedural Vehicle Audio', () => {
  it('1. AudioLifecycle initializes a single context only once', () => {
    let created = 0;
    const lifecycle = new AudioLifecycle({
      createContext: () => {
        created += 1;
        return makeFakeContext();
      },
    });
    const ctx1 = lifecycle.ensureInitialized();
    const ctx2 = lifecycle.ensureInitialized();
    assert.equal(created, 1);
    assert.equal(ctx1, ctx2);
  });

  it('2. AudioLifecycle resumes suspended context on user interaction', async () => {
    const fake = makeFakeContext();
    const lifecycle = new AudioLifecycle({ createContext: () => fake });
    assert.equal(lifecycle.isUnlocked(), false);
    const ok = await lifecycle.unlock();
    assert.equal(ok, true);
    assert.equal(fake.resumeCalls, 1);
    assert.equal(lifecycle.isUnlocked(), true);
  });

  it('3. Mute disables output completely while preserving volume settings', () => {
    const profile = buildEngineAudioProfile(buildRealProfile('I4'));
    const ctrl = new AudioEngineController(profile);
    ctrl.setSettings({ masterVolume: 80, engineVolume: 90, effectsVolume: 75, muted: true });
    const diag = ctrl.updateFromSnapshot(makeSnapshot({ engineRpm: 4500, throttle: 0.9 }), 1000);
    assert.equal(diag.engineGain, 0);
    assert.equal(diag.tyreRollingGain, 0);
    assert.equal(diag.tyreSquealGain, 0);
    assert.equal(diag.masterVolume, 0.8);
    assert.equal(diag.muted, true);
  });

  it('4. Master volume scales output linearly and zero silences audio', () => {
    const profile = buildEngineAudioProfile(buildRealProfile('I4'));
    const ctrl = new AudioEngineController(profile);
    const snap = makeSnapshot({ engineRpm: 4000, throttle: 0.7 });

    ctrl.setSettings({ masterVolume: 100, engineVolume: 100, effectsVolume: 100, muted: false });
    const full = ctrl.updateFromSnapshot(snap, 1000);

    ctrl.setSettings({ masterVolume: 50, engineVolume: 100, effectsVolume: 100, muted: false });
    const half = ctrl.updateFromSnapshot(snap, 1050);

    ctrl.setSettings({ masterVolume: 0, engineVolume: 100, effectsVolume: 100, muted: false });
    const zero = ctrl.updateFromSnapshot(snap, 1100);

    assert.ok(full.engineGain > 0);
    assert.ok(Math.abs(half.engineGain - full.engineGain * 0.5) < 1e-6);
    assert.equal(zero.engineGain, 0);
  });

  it('5. Engine firing frequency rises monotonically with RPM and differs by architecture', () => {
    const i4 = buildEngineAudioProfile(buildRealProfile('I4'));
    const v8 = buildEngineAudioProfile(buildRealProfile('V8'));

    const idle = computeEngineSynthesisParams(makeSnapshot({ engineRpm: 900 }), i4);
    const mid = computeEngineSynthesisParams(makeSnapshot({ engineRpm: 3500 }), i4);
    const high = computeEngineSynthesisParams(makeSnapshot({ engineRpm: 6800 }), i4);
    const v8High = computeEngineSynthesisParams(makeSnapshot({ engineRpm: 6800 }), v8);

    assert.ok(mid.firingHz > idle.firingHz);
    assert.ok(high.firingHz > mid.firingHz);
    assert.ok(v8High.firingHz > high.firingHz, 'V8 has more firing events per rev than I4');
  });

  it('6. Throttle and engine load increase synthesis intensity and filter cutoff', () => {
    const i4 = buildEngineAudioProfile(buildRealProfile('I4'));
    const coast = computeEngineSynthesisParams(
      makeSnapshot({ engineRpm: 4200, throttle: 0.0, engineTorqueNm: -25 }),
      i4,
    );
    const wot = computeEngineSynthesisParams(
      makeSnapshot({ engineRpm: 4200, throttle: 1.0, engineTorqueNm: i4.peakTorqueNm }),
      i4,
    );

    assert.ok(wot.load > coast.load);
    assert.ok(wot.mainGain > coast.mainGain);
    assert.ok(wot.exhaustCutoffHz > coast.exhaustCutoffHz);
    assert.ok(wot.intakeGain > coast.intakeGain);
    assert.ok(coast.overrunFactor > 0.2);
  });

  it('7. Engine stall silences continuous engine voice and triggers stall transition once', () => {
    const i4 = buildEngineAudioProfile(buildRealProfile('I4'));
    const ctrl = new AudioEngineController(i4);
    ctrl.setSettings({ masterVolume: 80, engineVolume: 80, effectsVolume: 75, muted: false });

    ctrl.updateFromSnapshot(makeSnapshot({ engineStatus: 'IDLE', engineRpm: 860, throttle: 0 }), 1000);
    const stalled = ctrl.updateFromSnapshot(
      makeSnapshot({ engineStatus: 'STALLED', engineRpm: 0, throttle: 0 }),
      1200,
    );
    const stillStalled = ctrl.updateFromSnapshot(
      makeSnapshot({ engineStatus: 'STALLED', engineRpm: 0, throttle: 0 }),
      1500,
    );

    assert.equal(stalled.engineAudioMode, 'stalled');
    assert.equal(stalled.engineGain, 0);
    assert.equal(stalled.stallTriggerCount, 1);
    assert.equal(stillStalled.stallTriggerCount, 1);
  });

  it('8. Engine restart triggers starter transition and cooldown avoids spam', () => {
    const i4 = buildEngineAudioProfile(buildRealProfile('I4'));
    const ctrl = new AudioEngineController(i4);
    ctrl.setSettings({ masterVolume: 80, engineVolume: 80, effectsVolume: 75, muted: false });

    ctrl.updateFromSnapshot(makeSnapshot({ engineStatus: 'STALLED', engineRpm: 0 }), 1000);
    const first = ctrl.triggerEngineRestart(1100);
    const spam = ctrl.triggerEngineRestart(1200);
    const diag = ctrl.updateFromSnapshot(makeSnapshot({ engineStatus: 'IDLE', engineRpm: 860 }), 1250);

    assert.equal(first, true);
    assert.equal(spam, false);
    assert.equal(diag.starterTriggerCount, 1);
    assert.equal(diag.engineAudioMode, 'starter');
  });

  it('9. Gear-change sound triggers strictly on real selectedGear changes (ignores steady/rejected ticks)', () => {
    const i4 = buildEngineAudioProfile(buildRealProfile('I4'));
    const ctrl = new AudioEngineController(i4);
    ctrl.setSettings({ masterVolume: 80, engineVolume: 80, effectsVolume: 75, muted: false });

    // First snap syncs gear 1 without false shift
    ctrl.updateFromSnapshot(makeSnapshot({ tick: 10, selectedGear: 1 }), 1000);
    // Repeated same gear (e.g., rejected shift command left gear at 1)
    ctrl.updateFromSnapshot(makeSnapshot({ tick: 12, selectedGear: 1 }), 1030);
    assert.equal(ctrl.getDiagnostics().shiftEventsCount, 0);

    // Real transition 1 -> 2
    const shifted = ctrl.updateFromSnapshot(makeSnapshot({ tick: 14, selectedGear: 2 }), 1060);
    assert.equal(shifted.shiftEventsCount, 1);
    assert.equal(shifted.lastShiftTick, 14);
  });

  it('10. Tyre squeal stays silent during normal grip driving and responds to real slip', () => {
    const grip = computeTyreAudioParams(makeSnapshot());
    assert.equal(grip.squealGain, 0);
    assert.ok(grip.rollingGain > 0);

    const slidingSnap = makeSnapshot();
    const slidingWheel = {
      ...slidingSnap.vehicle!.wheels[2],
      slipRatio: 0.65,
      slipAngleRad: 0.29,
      frictionUtilization: 0.98,
      normalForceN: 3600,
      angularVelocityRadS: 80,
    };
    const sliding = computeTyreAudioParams({
      ...slidingSnap,
      vehicle: {
        ...slidingSnap.vehicle!,
        wheels: [
          slidingSnap.vehicle!.wheels[0],
          slidingSnap.vehicle!.wheels[1],
          slidingWheel,
          slidingSnap.vehicle!.wheels[3],
        ],
      },
    });
    assert.ok(sliding.peakSlipLevel > 0.4);
    assert.ok(sliding.squealGain > 0.05);

    // Airborne wheels emit zero tyre sound
    const airborne = computeTyreAudioParams({
      ...slidingSnap,
      vehicle: {
        ...slidingSnap.vehicle!,
        wheels: slidingSnap.vehicle!.wheels.map((w) => ({ ...w, inContact: false, normalForceN: 0 })),
      },
    });
    assert.equal(airborne.rollingGain, 0);
    assert.equal(airborne.squealGain, 0);
  });

  it('10b. Brake hiss requires both brake pedal pressure and vehicle motion; handbrake clicks on edges', () => {
    const released = computeBrakeAudioParams(makeSnapshot({ brake: 0 }), false);
    assert.equal(released.brakeHissGain, 0);

    const stoppedBraking = computeBrakeAudioParams(
      makeSnapshot({
        brake: 1.0,
        estimatedLongitudinalSpeedMS: 0,
        vehicle: {
          ...makeSnapshot().vehicle!,
          diagnostics: { ...makeSnapshot().vehicle!.diagnostics, forwardSpeedMS: 0 },
        },
      }),
      false,
    );
    assert.equal(stoppedBraking.brakeHissGain, 0);

    const movingBraking = computeBrakeAudioParams(makeSnapshot({ brake: 0.8 }), false);
    assert.ok(movingBraking.brakeHissGain > 0.05);

    const hbEngage = computeBrakeAudioParams(makeSnapshot({ handbrake: 1.0 }), false);
    assert.equal(hbEngage.handbrakeClick, 'engage');
    const hbHold = computeBrakeAudioParams(makeSnapshot({ handbrake: 1.0 }), true);
    assert.equal(hbHold.handbrakeClick, 'none');
    const hbRelease = computeBrakeAudioParams(makeSnapshot({ handbrake: 0.0 }), true);
    assert.equal(hbRelease.handbrakeClick, 'release');
  });

  it('11. Scene exit disposes audio resources and silences outputs cleanly', async () => {
    const fake = makeFakeContext();
    const lifecycle = new AudioLifecycle({ createContext: () => fake });
    await lifecycle.unlock();
    await lifecycle.dispose();
    assert.equal(lifecycle.isDisposed(), true);
    assert.equal(fake.closeCalls, 1);

    const mgr = AudioManager.getInstance();
    mgr.attachDrivingSession(buildRealProfile('I4'));
    mgr.detachDrivingSession();
    assert.equal(mgr.getDiagnostics(), null);
  });

  it('12. Invalid/NaN/Infinity telemetry does not crash AudioEngineController', () => {
    const ctrl = new AudioEngineController(buildEngineAudioProfile(buildRealProfile('I4')));
    const bad = makeSnapshot({
      engineRpm: Number.NaN,
      throttle: Number.POSITIVE_INFINITY,
      selectedGear: Number.NaN,
    });
    const diag = ctrl.updateFromSnapshot(bad, 1000);
    assert.equal(diag.invalidTelemetryCount, 1);
    assert.equal(diag.engineGain, 0);
    const diagNull = ctrl.updateFromSnapshot(null, 1050);
    assert.equal(diagNull.invalidTelemetryCount, 2);
  });
});

describe('Phase 4.2 — Performance Instrument Cluster', () => {
  it('13–14. Speed and RPM display actual simulation snapshot values', () => {
    const m = deriveInstrumentMetrics({
      snapshot: makeSnapshot({
        engineRpm: 5432,
        estimatedLongitudinalSpeedMS: 30,
        vehicle: {
          ...makeSnapshot().vehicle!,
          diagnostics: { ...makeSnapshot().vehicle!.diagnostics, forwardSpeedMS: 30 },
        },
      }),
      redlineRpm: 8000,
      idleRpm: 900,
      speedUnit: 'kmh',
      currentGearFallback: 0,
      maxForwardGear: 6,
    });
    assert.ok(Math.abs(m.speedDisplay - 108) < 0.01);
    assert.equal(m.rpm, 5432);
  });

  it('15. Redline ticks and scale derive strictly from configured engine redline', () => {
    const lowRedline = computeRpmTicks(6200);
    const highRedline = computeRpmTicks(12500);
    assert.ok(lowRedline[lowRedline.length - 1] < highRedline[highRedline.length - 1]);
    assert.ok(highRedline[highRedline.length - 1] >= 12500);
  });

  it('16. Gear display reflects actual gear and only lists gearbox-supported gears', () => {
    const m = deriveInstrumentMetrics({
      snapshot: makeSnapshot({ selectedGear: -1 }),
      redlineRpm: 7200,
      idleRpm: 850,
      speedUnit: 'kmh',
      currentGearFallback: 0,
      maxForwardGear: 5,
    });
    assert.equal(m.gearLabel, 'R');
    assert.deepEqual(m.supportedGears, [-1, 0, 1, 2, 3, 4, 5]);
  });

  it('17. Warning indicators reflect actual snapshot states and codes', () => {
    const m = deriveInstrumentMetrics({
      snapshot: makeSnapshot({
        engineStatus: 'STALLED',
        handbrake: 1,
        warnings: [
          { code: 'ENGINE_KNOCK_RISK', severity: 'warning', message: 'Knock', tick: 10 },
          { code: 'TRANSMISSION_TORQUE_LIMIT', severity: 'warning', message: 'Torque', tick: 10 },
        ],
      }),
      redlineRpm: 7200,
      idleRpm: 850,
      speedUnit: 'kmh',
      currentGearFallback: 1,
    });
    assert.equal(m.isStalled, true);
    assert.equal(m.handbrake, 1);
    assert.equal(m.hasEngineWarning, true);
    assert.equal(m.hasTransmissionWarning, true);
  });

  it('18. Unsupported telemetry (temp, fuel tank, battery voltage) is explicitly null, never fabricated', () => {
    const m = deriveInstrumentMetrics({
      snapshot: makeSnapshot(),
      redlineRpm: 7200,
      idleRpm: 850,
      speedUnit: 'kmh',
      currentGearFallback: 1,
    });
    assert.equal(m.unsupportedTelemetry.coolantTemp, null);
    assert.equal(m.unsupportedTelemetry.oilTemp, null);
    assert.equal(m.unsupportedTelemetry.fuelLevelPct, null);
    assert.equal(m.unsupportedTelemetry.batteryVoltageV, null);
  });

  it('19–20. Speed unit conversion between km/h and mph is accurate', () => {
    const snap = makeSnapshot({
      vehicle: {
        ...makeSnapshot().vehicle!,
        diagnostics: { ...makeSnapshot().vehicle!.diagnostics, forwardSpeedMS: 20 },
      },
    });
    const kmh = deriveInstrumentMetrics({
      snapshot: snap,
      redlineRpm: 7200,
      idleRpm: 850,
      speedUnit: 'kmh',
      currentGearFallback: 1,
    });
    const mph = deriveInstrumentMetrics({
      snapshot: snap,
      redlineRpm: 7200,
      idleRpm: 850,
      speedUnit: 'mph',
      currentGearFallback: 1,
    });
    assert.ok(Math.abs(kmh.speedDisplay - 72) < 0.01);
    assert.ok(Math.abs(mph.speedDisplay - 44.7388) < 0.05);
    assert.equal(kmh.speedUnitLabel, 'km/h');
    assert.equal(mph.speedUnitLabel, 'mph');
  });
});

describe('Phase 4.2 — Live SimulationRuntime Integration', () => {
  it('21–24. AudioController and InstrumentCluster track real SimulationRuntime snapshots without duplicate init', () => {
    const arch = getEngineArchitecture('I4');
    const engineCfg = buildDefaultEngineConfig(arch);
    const { profile: engineProfile } = compileWorkshopEngineProfile(engineCfg, arch, {
      id: 'int_i4',
      name: 'Integration I4',
    });
    const drivetrainProfile = compileWorkshopDrivetrainProfile(engineCfg, engineProfile);
    const vehicleConfig = createKx01VehicleConfig();

    const runtime = new SimulationRuntime();
    runtime.initialize({
      engineProfile,
      drivetrainProfile,
      vehicleConfig,
      config: { fixedHz: 120, snapshotEveryTicks: 2 },
    });
    runtime.start();

    const audioCtrl = new AudioEngineController(buildEngineAudioProfile(engineProfile));
    audioCtrl.setSettings({ masterVolume: 85, engineVolume: 85, effectsVolume: 75, muted: false });

    // Start in Neutral and settle idle
    runtime.enqueueCommand({ type: 'SELECT_GEAR', sequence: 1, gear: 0 });
    runtime.stepDeterministicTicks(60);
    const snapIdle = runtime.createSnapshot();
    const idleAudio = audioCtrl.updateFromSnapshot(snapIdle, 100);
    const idleCluster = deriveInstrumentMetrics({
      snapshot: snapIdle,
      redlineRpm: engineProfile.redlineRpm,
      idleRpm: engineProfile.idleRpm,
      speedUnit: 'kmh',
      currentGearFallback: 0,
      maxForwardGear: drivetrainProfile.gearbox.forwardRatios.length,
    });

    // Shift into 1st with clutch disengaged, release clutch, and accelerate with full throttle for ~2.0 s
    runtime.enqueueCommand({ type: 'SET_CLUTCH', sequence: 2, value: 1.0 });
    runtime.enqueueCommand({ type: 'SELECT_GEAR', sequence: 3, gear: 1 });
    runtime.stepDeterministicTicks(1);
    runtime.enqueueCommand({ type: 'SET_CLUTCH', sequence: 4, value: 0.0 });
    runtime.enqueueCommand({ type: 'SET_THROTTLE', sequence: 5, value: 1.0 });
    runtime.stepDeterministicTicks(240);
    const snapAccel = runtime.createSnapshot();
    const accelAudio = audioCtrl.updateFromSnapshot(snapAccel, 2100);
    const accelCluster = deriveInstrumentMetrics({
      snapshot: snapAccel,
      redlineRpm: engineProfile.redlineRpm,
      idleRpm: engineProfile.idleRpm,
      speedUnit: 'kmh',
      currentGearFallback: 0,
      maxForwardGear: drivetrainProfile.gearbox.forwardRatios.length,
    });

    assert.ok(snapAccel.engineRpm > snapIdle.engineRpm, 'RPM should rise under throttle');
    assert.ok(accelAudio.firingHz > idleAudio.firingHz, 'Audio pitch must follow real RPM');
    assert.ok(accelCluster.speedDisplay > idleCluster.speedDisplay, 'Speedometer must follow real speed');
    assert.equal(accelCluster.gearLabel, '1');
    assert.equal(accelAudio.shiftEventsCount, 1);

    // No duplicate graph init in AudioManager singleton
    const mgr = AudioManager.getInstance();
    const initBefore = mgr.getGraphInitCount();
    mgr.attachDrivingSession(engineProfile);
    mgr.attachDrivingSession(engineProfile);
    assert.equal(mgr.getGraphInitCount(), initBefore);
    mgr.detachDrivingSession();
  });
});
