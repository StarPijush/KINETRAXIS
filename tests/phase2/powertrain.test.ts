import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getEngineArchitecture } from '../../src/engine/architecture/engineArchitectures';
import { buildDefaultEngineConfig } from '../../src/engine/library/EngineLibraryTypes';
import {
  compileWorkshopDrivetrainProfile,
  compileWorkshopEngineProfile,
} from '../../src/engine/performance/EnginePerformanceBridge';
import {
  ClutchRuntime,
  DifferentialRuntime,
  EngineRuntime,
  GearboxRuntime,
  PowertrainSystem,
  SimulationRuntime,
  type SimulationWarning,
  createDefaultSimulationConfig,
  createInitialPowertrainState,
} from '../../src/simulation/index';

const near = (actual: number, expected: number, tol = 1e-4) => {
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `Expected ${actual} within ${tol} of ${expected} (diff=${Math.abs(actual - expected)})`,
  );
};

function makeStockProfiles() {
  const arch = getEngineArchitecture('I4');
  const cfg = buildDefaultEngineConfig(arch);
  const { profile: engineProfile } = compileWorkshopEngineProfile(cfg, arch, {
    id: 'test-i4',
    name: 'Test I4 2.0L',
  });
  const drivetrainProfile = compileWorkshopDrivetrainProfile(cfg, engineProfile);
  return { engineProfile, drivetrainProfile };
}

describe('Phase 2 — Engine, Clutch, Gearbox & Differential Runtimes', () => {
  it('consumes Phase 1 EngineRuntimeProfile, activates rev limiter, detects stall, and restarts', () => {
    const { engineProfile } = makeStockProfiles();
    const simCfg = createDefaultSimulationConfig();
    const eng = new EngineRuntime(engineProfile);

    const mid = eng.evaluateTorque(engineProfile.peakTorqueRpm, 1.0, false, simCfg);
    assert.ok(mid.netTorqueNm > 100);
    assert.ok(mid.fuelFlowKgS > 0);
    assert.equal(mid.revLimiterCutActive, false);

    const limited = eng.evaluateTorque(engineProfile.redlineRpm + 200, 1.0, false, simCfg);
    assert.equal(limited.atRedline, true);
    assert.equal(limited.revLimiterCutActive, true);
    assert.equal(limited.grossTorqueNm, 0);

    const stalled = eng.evaluateTorque(100, 0.0, false, simCfg);
    assert.equal(stalled.stallDetected, true);
  });

  it('couples and decouples torque smoothly in ClutchRuntime approximation', () => {
    const { engineProfile, drivetrainProfile } = makeStockProfiles();
    const simCfg = createDefaultSimulationConfig();
    const state = createInitialPowertrainState(engineProfile, drivetrainProfile);
    const clutch = new ClutchRuntime(engineProfile.peakTorqueNm, simCfg);

    const openTorque = clutch.evaluate(state.clutch, 1.0, 300, 0, true, 0.15, simCfg.fixedDtS);
    assert.equal(openTorque, 0);
    assert.equal(state.clutch.engagement, 0);

    const neutralTorque = clutch.evaluate(state.clutch, 0.0, 300, 0, false, 0.15, simCfg.fixedDtS);
    assert.equal(neutralTorque, 0);

    const engagedTorque = clutch.evaluate(state.clutch, 0.0, 200, 100, true, 0.15, simCfg.fixedDtS);
    assert.ok(engagedTorque > 0);
    assert.ok(engagedTorque <= clutch.capacityTorqueNm);
    assert.equal(state.clutch.slipping, true);
  });

  it('conserves torque through GearboxRuntime and DifferentialRuntime ratios & efficiency', () => {
    const { engineProfile, drivetrainProfile } = makeStockProfiles();
    const state = createInitialPowertrainState(engineProfile, drivetrainProfile);
    const gb = new GearboxRuntime(drivetrainProfile.gearbox);
    const diff = new DifferentialRuntime(drivetrainProfile.differential, drivetrainProfile.drivenWheels);
    const warnings: SimulationWarning[] = [];

    assert.equal(gb.applyGearRequest(state.gearbox, 1, 0, engineProfile.redlineRpm, engineProfile.overRevLimitRpm, 1, warnings), true);
    const gbOut = gb.update(state.gearbox, 200, 50, 1, warnings);
    near(gbOut, 200 * drivetrainProfile.gearbox.forwardRatios[0] * drivetrainProfile.gearbox.efficiency, 1e-6);

    const perWheel = diff.update(state.differential, gbOut, 10, 1, warnings);
    const expectedTotalWheel = gbOut * drivetrainProfile.differential.finalDriveRatio * drivetrainProfile.differential.efficiency;
    near(state.differential.outputTorqueNm, expectedTotalWheel, 1e-6);
    near(perWheel, expectedTotalWheel / drivetrainProfile.drivenWheels, 1e-6);

    // Reverse produces negative signed torque
    gb.applyGearRequest(state.gearbox, -1, 0, engineProfile.redlineRpm, engineProfile.overRevLimitRpm, 2, warnings);
    const revOut = gb.update(state.gearbox, 150, 0, 2, warnings);
    assert.ok(revOut < 0);

    // Over-rev shift warning when selecting 1st gear at high shaft speed
    gb.applyGearRequest(state.gearbox, 1, 400, engineProfile.redlineRpm, engineProfile.overRevLimitRpm, 3, warnings);
    assert.ok(warnings.some((w) => w.code === 'OVER_REV_SHIFT_WARNING'));
  });

  it('accelerates wheels and generates tractive force under throttle in 1st gear, and stops under braking', () => {
    const { engineProfile, drivetrainProfile } = makeStockProfiles();
    const simCfg = createDefaultSimulationConfig();
    const pt = new PowertrainSystem(engineProfile, drivetrainProfile, simCfg);
    const state = createInitialPowertrainState(engineProfile, drivetrainProfile);

    // Proper manual shift: disengage clutch, select gear 1, then release clutch
    state.controls.clutch = 1.0;
    state.controls.requestedGear = 1;
    pt.step(state, simCfg, simCfg.fixedDtS, 1);
    state.controls.throttle = 0.75;
    state.controls.clutch = 0.0;

    for (let tick = 2; tick <= 240; tick += 1) {
      pt.step(state, simCfg, simCfg.fixedDtS, tick);
    }

    assert.ok(state.estimatedLongitudinalSpeedMS > 2.0, `Expected wheel speed > 2 m/s, got ${state.estimatedLongitudinalSpeedMS}`);
    assert.ok(state.totalTractiveForceN > 0);
    assert.ok(state.wheels[2].angularVelocityRadS > 0);
    assert.equal(state.wheels[0].angularVelocityRadS, 0); // FWD/RWD 2WD non-driven axle stays stationary

    // Verify tractive force equals sum(driveTorque / r_loaded)
    const driven = state.wheels.filter((w) => w.isDriven);
    const expectedForce = driven.reduce((acc, w) => acc + w.driveTorqueNm / drivetrainProfile.loadedWheelRadiusM, 0);
    near(state.totalTractiveForceN, expectedForce, 1e-4);

    // Apply full brake + clutch in -> wheels decelerate smoothly to zero without reversing sign
    state.controls.throttle = 0;
    state.controls.clutch = 1.0;
    state.controls.brake = 1.0;
    for (let tick = 241; tick <= 600; tick += 1) {
      pt.step(state, simCfg, simCfg.fixedDtS, tick);
    }
    near(state.estimatedLongitudinalSpeedMS, 0, 1e-3);
  });

  it('detects engine stall when braking hard in gear with clutch engaged', () => {
    const { engineProfile, drivetrainProfile } = makeStockProfiles();
    const rt = new SimulationRuntime();
    rt.initialize({ engineProfile, drivetrainProfile });
    rt.enqueueCommand({ sequence: 1, type: 'SET_CLUTCH', value: 1.0, targetTick: 1 });
    rt.enqueueCommand({ sequence: 2, type: 'SELECT_GEAR', gear: 4, targetTick: 1 });
    rt.enqueueCommand({ sequence: 3, type: 'SET_CLUTCH', value: 0.0, targetTick: 2 });
    rt.enqueueCommand({ sequence: 4, type: 'SET_BRAKE', value: 1.0, targetTick: 2 });
    rt.stepDeterministicTicks(240);
    const snap = rt.createSnapshot();
    assert.equal(snap.engineStatus, 'STALLED');
    assert.equal(snap.engineRpm, 0);

    // Restart recovers cleanly to idle
    rt.enqueueCommand({ sequence: 5, type: 'SET_CLUTCH', value: 1.0, targetTick: 241 });
    rt.enqueueCommand({ sequence: 6, type: 'RESTART_ENGINE', targetTick: 241 });
    rt.stepDeterministicTicks(10);
    const recovered = rt.createSnapshot();
    assert.ok(recovered.engineRpm > 500);
    assert.notEqual(recovered.engineStatus, 'STALLED');
  });
});
