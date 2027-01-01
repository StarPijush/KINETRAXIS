import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getEngineArchitecture } from '../../src/engine/architecture/engineArchitectures';
import { buildDefaultEngineConfig } from '../../src/engine/library/EngineLibraryTypes';
import {
  compileWorkshopDrivetrainProfile,
  compileWorkshopEngineProfile,
} from '../../src/engine/performance/EnginePerformanceBridge';
import {
  DrivingInputController,
  type DrivingCommandSink,
} from '../../src/rendering/driving/DrivingInputController';
import { DrivingWorkerSession } from '../../src/rendering/driving/DrivingWorkerSession';
import { PowertrainSystem } from '../../src/simulation/powertrain/PowertrainSystem';
import { createDefaultSimulationConfig } from '../../src/simulation/core/SimulationConfig';
import { createInitialPowertrainState } from '../../src/simulation/core/SimulationState';
import { SimulationRuntime } from '../../src/simulation/runtime/SimulationRuntime';
import {
  KX01_BASELINE_PROFILE,
  KX01_FRONT_HEAVY_PROFILE,
  KX01_REAR_HEAVY_PROFILE,
  buildVehicleConfigFromProfile,
  validateVehicleCalibrationProfile,
} from '../../src/simulation/vehicle/VehicleCalibrationProfile';
import { createKx01VehicleConfig } from '../../src/simulation/vehicle/VehicleConfig';
import { VehicleForcePipeline } from '../../src/simulation/vehicleDynamics/VehicleForcePipeline';
import { createInitialVehicleState } from '../../src/simulation/vehicle/VehicleState';

function buildProfiles() {
  const arch = getEngineArchitecture('I4');
  const cfg = buildDefaultEngineConfig(arch);
  const { profile: engineProfile } = compileWorkshopEngineProfile(cfg, arch, {
    id: 'kx01_p61_cal_i4',
    name: 'KX-01 Cal I4',
  });
  const drivetrainProfile = compileWorkshopDrivetrainProfile(cfg, engineProfile);
  return { engineProfile, drivetrainProfile };
}

describe('Phase 6.1 — Vehicle Calibration Profiles, Conservation Laws & Control Integration', () => {
  it('validates calibration profiles strictly and reproduces KX-01 baseline identically', () => {
    const built = buildVehicleConfigFromProfile(KX01_BASELINE_PROFILE);
    const legacy = createKx01VehicleConfig();

    assert.equal(built.id, legacy.id);
    assert.equal(built.chassis.massKg, legacy.chassis.massKg);
    assert.equal(built.chassis.wheelbaseM, legacy.chassis.wheelbaseM);
    assert.ok(Math.abs(built.chassis.centerOfMassOffsetM.x - legacy.chassis.centerOfMassOffsetM.x) < 1e-12);
    assert.equal(built.wheels[0].suspension.springStiffnessNM, legacy.wheels[0].suspension.springStiffnessNM);
    assert.equal(built.wheels[2].suspension.antiRollBarStiffnessNM, legacy.wheels[2].suspension.antiRollBarStiffnessNM);
    assert.equal(built.brakes.frontBias, legacy.brakes.frontBias);

    // Rejects physically invalid weight fraction
    assert.throws(() =>
      validateVehicleCalibrationProfile({
        ...KX01_BASELINE_PROFILE,
        chassis: { ...KX01_BASELINE_PROFILE.chassis, frontWeightFraction: 0.92 },
      }),
    );

    // Rejects wheelbase >= length
    assert.throws(() =>
      validateVehicleCalibrationProfile({
        ...KX01_BASELINE_PROFILE,
        chassis: { ...KX01_BASELINE_PROFILE.chassis, wheelbaseM: 4.5 },
      }),
    );

    // Rejects unknown tyre compound
    assert.throws(() =>
      validateVehicleCalibrationProfile({
        ...KX01_BASELINE_PROFILE,
        tyres: { ...KX01_BASELINE_PROFILE.tyres, frontTyreParameterId: 'nonexistent_tyre' },
      }),
    );
  });

  it('front-heavy and rear-heavy profiles exhibit physically distinct understeer/oversteer balance', () => {
    const { engineProfile, drivetrainProfile } = buildProfiles();

    const measureBalance = (profile: typeof KX01_BASELINE_PROFILE) => {
      const runtime = new SimulationRuntime();
      runtime.initialize({
        engineProfile,
        drivetrainProfile,
        vehicleConfig: buildVehicleConfigFromProfile(profile),
        config: { fixedHz: 120, enableThermalSystem: false },
      });
      runtime.start();
      let seq = 1;
      const cmd = (p: Record<string, unknown>) =>
        runtime.enqueueCommand({ ...p, sequence: seq++ });

      cmd({ type: 'SET_CLUTCH', value: 1 });
      runtime.stepDeterministicTicks(2);
      cmd({ type: 'SELECT_GEAR', gear: 2 });
      runtime.stepDeterministicTicks(2);
      cmd({ type: 'SET_THROTTLE', value: 0.8 });
      for (let i = 1; i <= 20; i += 1) {
        cmd({ type: 'SET_CLUTCH', value: 1 - i / 20 });
        runtime.stepDeterministicTicks(1);
      }
      runtime.stepDeterministicTicks(240);

      // Hold constant moderate steering input and sample steady-state front vs rear slip angles
      cmd({ type: 'SET_THROTTLE', value: 0.3 });
      cmd({ type: 'SET_STEERING', value: 0.42 });
      runtime.stepDeterministicTicks(150);

      const s = runtime.createSnapshot();
      const frontSlipAbs =
        0.5 * (Math.abs(s.vehicle!.wheels[0].slipAngleRad) + Math.abs(s.vehicle!.wheels[1].slipAngleRad));
      const rearSlipAbs =
        0.5 * (Math.abs(s.vehicle!.wheels[2].slipAngleRad) + Math.abs(s.vehicle!.wheels[3].slipAngleRad));
      return {
        understeerGradientRad: frontSlipAbs - rearSlipAbs,
        yawRateRadS: s.vehicle!.diagnostics.yawRateRadS,
        frontShare:
          s.vehicle!.diagnostics.frontAxleNormalLoadN /
          Math.max(1, s.vehicle!.diagnostics.totalNormalLoadN),
      };
    };

    const fh = measureBalance(KX01_FRONT_HEAVY_PROFILE);
    const rh = measureBalance(KX01_REAR_HEAVY_PROFILE);

    assert.ok(fh.frontShare > 0.54, `Expected front-heavy axle share > 0.54, got ${fh.frontShare.toFixed(3)}`);
    assert.ok(rh.frontShare < 0.44, `Expected rear-heavy axle share < 0.44, got ${rh.frontShare.toFixed(3)}`);
    // Front-heavy + stiffer front ARB must show more understeer (α_front - α_rear) than rear-heavy + stiffer rear ARB
    assert.ok(
      fh.understeerGradientRad > rh.understeerGradientRad,
      `Expected FH understeer (${fh.understeerGradientRad.toFixed(4)}) > RH (${rh.understeerGradientRad.toFixed(4)})`,
    );
  });

  it('symmetric current-tick ARB transfer conserves axle vertical force exactly even under extreme roll', () => {
    const cfg = createKx01VehicleConfig();
    const pipeline = new VehicleForcePipeline(cfg);
    const state = createInitialVehicleState(cfg);

    // Induce strong body roll angle so L/R compressions diverge sharply
    state.body.orientation = { x: 0.14, y: 0, z: 0, w: Math.sqrt(1 - 0.14 * 0.14) };
    pipeline.execute(state, {
      steerInput: 0,
      brakeInput: 0,
      handbrakeInput: 0,
      perDrivenWheelTorqueNm: 0,
      dtS: 1 / 120,
    });

    const fl = state.wheels[0].suspension;
    const fr = state.wheels[1].suspension;
    const rl = state.wheels[2].suspension;
    const rr = state.wheels[3].suspension;

    // Equal and opposite ARB transfers on each axle guarantee zero phantom vertical force
    const flArb = fl.arbForceN ?? 0;
    const frArb = fr.arbForceN ?? 0;
    const rlArb = rl.arbForceN ?? 0;
    const rrArb = rr.arbForceN ?? 0;
    assert.ok(Math.abs(flArb + frArb) < 1e-9, `Front ARB must sum to 0, got ${flArb + frArb}`);
    assert.ok(Math.abs(rlArb + rrArb) < 1e-9, `Rear ARB must sum to 0, got ${rlArb + rrArb}`);
  });

  it('damaged clutch capacity obeys Newton 3rd law (engine load torque === gearbox input torque)', () => {
    const { engineProfile, drivetrainProfile } = buildProfiles();
    const simCfg = createDefaultSimulationConfig();
    const pt = new PowertrainSystem(engineProfile, drivetrainProfile, simCfg);
    const st = createInitialPowertrainState(engineProfile, drivetrainProfile, simCfg.clutchCapacitySafetyFactor);
    st.controls.clutch = 0; // engaged
    st.controls.throttle = 1.0;
    st.controls.requestedGear = 1;
    st.gearbox.selectedGear = 1;
    st.gearbox.activeRatio = drivetrainProfile.gearbox.forwardRatios[0];

    pt.stepPowertrainForVehicle({
      state: st,
      config: simCfg,
      averageDrivenWheelOmegaRadS: 5,
      vehicleMassKg: 1280,
      wheelRadiusM: 0.317,
      wheelInertiaKgM2: 1.38,
      damageModifiers: {
        powertrain: undefined as never,
        engineTorqueFactor: 1,
        engineFrictionAddNm: 0,
        engineShutdown: false,
        clutchCapacityFactor: 0.35,
        gearboxMaxGear: 6,
        gearboxEfficiencyFactor: 1,
        drivelineConnected: true,
        diffTorqueFactor: 1,
        drivenAxleConnected: [false, false, true, true],
      } as never,
      dtS: 1 / 120,
      tick: 1,
    });

    assert.equal(
      st.clutch.transmittedTorqueNm,
      st.gearbox.inputTorqueNm,
      'Engine-side clutch torque must equal gearbox input torque identically under damage',
    );
    assert.ok(st.clutch.maxCapacityTorqueNm < engineProfile.peakTorqueNm * simCfg.clutchCapacitySafetyFactor * 0.4);
  });

  it('DrivingInputController supports ignition, shutdown, direct gears, repeat suppression & clean release', () => {
    const sent: Array<{ ch: string; v: number }> = [];
    const actions: string[] = [];
    const sink: DrivingCommandSink = {
      setThrottle: (v) => sent.push({ ch: 'thr', v }),
      setBrake: (v) => sent.push({ ch: 'brk', v }),
      setSteering: (v) => sent.push({ ch: 'str', v }),
      setHandbrake: (v) => sent.push({ ch: 'hb', v }),
      setClutch: (v) => sent.push({ ch: 'cl', v }),
      selectGear: (g) => sent.push({ ch: 'gear', v: g }),
    };
    const input = new DrivingInputController(sink, {
      onToggleIgnition: () => actions.push('ign'),
      onShutdownEngine: () => actions.push('off'),
    });

    input.handleKeyDown({ code: 'KeyK', repeat: false });
    input.handleKeyDown({ code: 'KeyK', repeat: true }); // suppressed
    input.handleKeyDown({ code: 'KeyO', repeat: false });
    input.handleKeyDown({ code: 'Digit3', repeat: false });
    input.handleKeyDown({ code: 'Digit0', repeat: false });
    input.handleKeyDown({ code: 'KeyW', repeat: false });
    input.handleKeyDown({ code: 'KeyA', repeat: false });
    assert.deepEqual(actions, ['ign', 'off']);
    assert.deepEqual(
      sent.filter((x) => x.ch === 'gear').map((x) => x.v),
      [3, 0],
    );
    assert.equal(input.getState().throttle, 1);
    assert.equal(input.getState().steering, 1);

    // Pause / focus loss releases all controls cleanly
    input.setActive(false);
    assert.equal(input.getState().throttle, 0);
    assert.equal(input.getState().steering, 0);
  });

  it('DrivingWorkerSession rejects NaN snapshots, detects tick rollbacks, and forwards Phase 6.0 controls', () => {
    const { engineProfile, drivetrainProfile } = buildProfiles();
    const calls: string[] = [];
    let capturedListeners: {
      onSnapshot?: (s: unknown) => void;
    } = {};

    const session = new DrivingWorkerSession({
      engineProfile,
      drivetrainProfile,
      vehicleConfig: createKx01VehicleConfig(),
      createClient: (ls) => {
        capturedListeners = ls as { onSnapshot?: (s: unknown) => void };
        return {
          connect: () => calls.push('connect'),
          initialize: () => calls.push('init'),
          start: () => calls.push('start'),
          pause: () => calls.push('pause'),
          resume: () => calls.push('resume'),
          stop: () => calls.push('stop'),
          reset: () => calls.push('reset'),
          setThrottle: () => calls.push('thr'),
          setBrake: () => calls.push('brk'),
          setClutch: () => calls.push('cl'),
          setHandbrake: () => calls.push('hb'),
          setSteering: () => calls.push('str'),
          selectGear: () => calls.push('gear'),
          gearUp: () => calls.push('gearUp'),
          gearDown: () => calls.push('gearDown'),
          setIgnition: (on) => calls.push(`ign:${on}`),
          shutdownEngine: () => calls.push('shutdown'),
          setSurface: (s) => calls.push(`surf:${s}`),
          setAbsEnabled: (e) => calls.push(`abs:${e}`),
          setDifferentialType: (d) => calls.push(`diff:${d}`),
          restartEngine: () => calls.push('restart'),
          dispose: () => calls.push('dispose'),
        };
      },
    });
    session.start();

    session.shiftUp();
    session.shiftDown();
    session.setIgnition(false);
    session.shutdownEngine();
    session.setSurface('wet_asphalt');
    session.setAbsEnabled(false);
    session.setDifferentialType('lsd');

    assert.ok(calls.includes('gearUp'));
    assert.ok(calls.includes('gearDown'));
    assert.ok(calls.includes('ign:false'));
    assert.ok(calls.includes('shutdown'));
    assert.ok(calls.includes('surf:wet_asphalt'));
    assert.ok(calls.includes('abs:false'));
    assert.ok(calls.includes('diff:lsd'));

    // Snapshot health guards
    capturedListeners.onSnapshot?.({
      tick: 10,
      engineRpm: 1200,
      estimatedLongitudinalSpeedMS: 2,
      selectedGear: 1,
    });
    assert.equal(session.getState().snapshotCount, 1);

    capturedListeners.onSnapshot?.({
      tick: 12,
      engineRpm: Number.NaN,
      estimatedLongitudinalSpeedMS: 2,
      selectedGear: 1,
    });
    assert.equal(session.getState().invalidSnapshotCount, 1);

    capturedListeners.onSnapshot?.({
      tick: 5, // rollback!
      engineRpm: 1200,
      estimatedLongitudinalSpeedMS: 2,
      selectedGear: 1,
    });
    assert.equal(session.getState().tickRollbackCount, 1);
  });
});
