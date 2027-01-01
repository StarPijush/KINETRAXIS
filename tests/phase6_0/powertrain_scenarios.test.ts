import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getEngineArchitecture } from '../../src/engine/architecture/engineArchitectures';
import { buildDefaultEngineConfig } from '../../src/engine/library/EngineLibraryTypes';
import {
  compileWorkshopDrivetrainProfile,
  compileWorkshopEngineProfile,
} from '../../src/engine/performance/EnginePerformanceBridge';
import { createDefaultSimulationConfig } from '../../src/simulation/core/SimulationConfig';
import { createInitialPowertrainState } from '../../src/simulation/core/SimulationState';
import { DifferentialRuntime } from '../../src/simulation/powertrain/DifferentialRuntime';
import { GearboxRuntime } from '../../src/simulation/powertrain/GearboxRuntime';
import { SimulationRuntime } from '../../src/simulation/runtime/SimulationRuntime';
import { createKx01VehicleConfig } from '../../src/simulation/vehicle/VehicleConfig';
import type { SimulationConfig } from '../../src/simulation/core/SimulationConfig';

function buildFixture() {
  const arch = getEngineArchitecture('I4');
  const engCfg = buildDefaultEngineConfig(arch);
  const { profile: engineProfile } = compileWorkshopEngineProfile(engCfg, arch, {
    id: 'kx01_p60_i4',
    name: 'KX-01 I4',
  });
  const drivetrainProfile = compileWorkshopDrivetrainProfile(engCfg, engineProfile);
  const vehicleConfig = createKx01VehicleConfig();
  return { engineProfile, drivetrainProfile, vehicleConfig };
}

function createRuntime(cfgOverrides?: Partial<SimulationConfig>) {
  const { engineProfile, drivetrainProfile, vehicleConfig } = buildFixture();
  const sim = new SimulationRuntime();
  sim.initialize({
    engineProfile,
    drivetrainProfile,
    vehicleConfig,
    config: { fixedHz: 120, snapshotEveryTicks: 1, ...cfgOverrides },
  });
  sim.start();
  let seq = 1;
  const cmd = (payload: Record<string, unknown>) => {
    const res = sim.enqueueCommand({ sequence: seq++, ...payload });
    assert.equal(res.accepted, true, `Command ${String(payload.type)} rejected: ${res.diagnostic?.reason}`);
  };
  const step = (ticks: number) => {
    sim.stepDeterministicTicks(ticks);
  };
  return { sim, cmd, step, engineProfile, drivetrainProfile, vehicleConfig };
}

describe('Phase 6.0 — Powertrain Scenarios A–N', () => {
  it('A. rejects starter cranking when ignition is OFF and preserves OFF operationState', () => {
    const { sim, cmd, step } = createRuntime();
    cmd({ type: 'SHUTDOWN_ENGINE' });
    step(240); // allow shutdown to finish
    cmd({ type: 'SET_IGNITION', on: false });
    step(2);
    cmd({ type: 'START_ENGINE' });
    step(2);
    const snap = sim.createSnapshot();
    assert.equal(snap.telemetry!.ignitionOn, false);
    assert.equal(snap.telemetry!.engineOperationState, 'OFF');
    assert.equal(snap.starterLastFeedback?.reason, 'IGNITION_OFF');
    assert.equal(snap.starterActive, false);
  });

  it('B. cranks engine through CRANKING/STARTING with battery voltage sag and starts cleanly', () => {
    const { sim, cmd, step } = createRuntime();
    const world = sim.getWorld()!;
    world.state.engine.status = 'OFF';
    world.state.engine.operationState = 'OFF';
    world.state.engine.rpm = 0;
    world.state.engine.angularVelocityRadS = 0;
    world.state.engine.ignitionOn = true;
    world.state.engine.batteryCharge = 0.95;

    const restVoltage = world.state.engine.batteryVoltageV ?? 12.6;
    cmd({ type: 'START_ENGINE' });
    step(4);
    const crankingSnap = sim.createSnapshot();
    assert.equal(crankingSnap.engineStatus, 'STARTING');
    assert.equal(crankingSnap.telemetry!.engineOperationState, 'CRANKING');
    assert.ok(crankingSnap.telemetry!.batteryVoltageV < restVoltage - 0.5, 'battery voltage must sag while cranking');

    step(240); // crank to ignition & idle settle
    const runningSnap = sim.createSnapshot();
    assert.equal(runningSnap.telemetry!.engineOperationState, 'RUNNING');
    assert.ok(runningSnap.engineRpm > 600, `expected idle RPM > 600, got ${runningSnap.engineRpm}`);
  });

  it('C. rejects cranking when battery charge is depleted (BATTERY_DEAD)', () => {
    const { sim, cmd, step } = createRuntime();
    const world = sim.getWorld()!;
    world.state.engine.status = 'OFF';
    world.state.engine.operationState = 'OFF';
    world.state.engine.rpm = 0;
    world.state.engine.angularVelocityRadS = 0;
    world.state.engine.ignitionOn = true;
    world.state.engine.batteryCharge = 0.04;

    cmd({ type: 'START_ENGINE' });
    step(2);
    const snap = sim.createSnapshot();
    assert.equal(snap.starterLastFeedback?.reason, 'BATTERY_DEAD');
    assert.equal(snap.starterActive, false);
  });

  it('D. rejects cranking when starter motor has failed (STARTER_FAILED)', () => {
    const { sim, cmd, step } = createRuntime();
    const world = sim.getWorld()!;
    world.state.engine.status = 'OFF';
    world.state.engine.operationState = 'OFF';
    world.state.engine.rpm = 0;
    world.state.engine.angularVelocityRadS = 0;
    world.state.engine.ignitionOn = true;
    world.state.engine.starterHealth = 0.0;

    cmd({ type: 'START_ENGINE' });
    step(2);
    const snap = sim.createSnapshot();
    assert.equal(snap.starterLastFeedback?.reason, 'STARTER_FAILED');
    assert.equal(snap.starterActive, false);
  });

  it('E. shuts down running engine cleanly via SHUTDOWN_ENGINE and restarts with ignition ON', () => {
    const { sim, cmd, step } = createRuntime();
    step(10);
    assert.equal(sim.createSnapshot().telemetry!.engineOperationState, 'RUNNING');
    cmd({ type: 'SHUTDOWN_ENGINE' });
    step(10);
    assert.equal(sim.createSnapshot().telemetry!.ignitionOn, false);
    step(360);
    const offSnap = sim.createSnapshot();
    assert.equal(offSnap.telemetry!.engineOperationState, 'OFF');
    assert.equal(offSnap.engineRpm, 0);

    cmd({ type: 'SET_IGNITION', on: true });
    cmd({ type: 'START_ENGINE' });
    step(240);
    assert.equal(sim.createSnapshot().telemetry!.engineOperationState, 'RUNNING');
  });

  it('F. maintains stable idle in neutral and responds monotonically to throttle input', () => {
    const { sim, cmd, step } = createRuntime();
    step(60);
    const idleRpm = sim.createSnapshot().engineRpm;
    assert.ok(idleRpm > 700 && idleRpm < 1100, `unexpected idle RPM ${idleRpm}`);

    cmd({ type: 'SET_THROTTLE', value: 0.35 });
    step(60);
    const partRpm = sim.createSnapshot().engineRpm;
    assert.ok(partRpm > idleRpm + 500, `expected RPM rise at 35% throttle, got ${partRpm}`);
  });

  it('G. rev limiter bounds engine speed near redline with finite torque and no NaN', () => {
    const { sim, cmd, step, engineProfile } = createRuntime();
    cmd({ type: 'SET_THROTTLE', value: 1.0 });
    step(360);
    const snap = sim.createSnapshot();
    assert.ok(Number.isFinite(snap.engineRpm));
    assert.ok(snap.engineRpm <= engineProfile.overRevLimitRpm + 200, `RPM ran away: ${snap.engineRpm}`);
  });

  it('H. sustained severe over-rev accumulates damage and transitions engine to FAILED', () => {
    const { sim, cmd, step, engineProfile } = createRuntime({ enableRevLimiter: false });
    const world = sim.getWorld()!;
    world.state.engine.rpm = engineProfile.overRevLimitRpm + 1400;
    world.state.engine.angularVelocityRadS = (world.state.engine.rpm * 2 * Math.PI) / 60;
    cmd({ type: 'SET_THROTTLE', value: 1.0 });
    for (let i = 0; i < 600; i += 1) {
      if (world.state.engine.status === 'FAILED') break;
      world.state.engine.rpm = Math.max(world.state.engine.rpm, engineProfile.overRevLimitRpm + 1400);
      world.state.engine.angularVelocityRadS = (world.state.engine.rpm * 2 * Math.PI) / 60;
      step(1);
    }
    const failedSnap = sim.createSnapshot();
    assert.equal(failedSnap.telemetry!.engineOperationState, 'FAILED');
    cmd({ type: 'START_ENGINE' });
    step(2);
    assert.equal(sim.createSnapshot().starterLastFeedback?.reason, 'ENGINE_FAILED');
  });

  it('I. stalls engine under heavy braking load in high gear with clutch engaged and allows restart', () => {
    const { sim, cmd, step } = createRuntime();
    cmd({ type: 'SET_CLUTCH', value: 1 });
    step(2);
    cmd({ type: 'SELECT_GEAR', gear: 4 });
    step(2);
    cmd({ type: 'SET_BRAKE', value: 1.0 });
    cmd({ type: 'SET_CLUTCH', value: 0 });
    step(360);
    const stalledSnap = sim.createSnapshot();
    assert.equal(stalledSnap.telemetry!.engineOperationState, 'STALLED');

    cmd({ type: 'SET_BRAKE', value: 0 });
    cmd({ type: 'SET_CLUTCH', value: 1 });
    cmd({ type: 'SELECT_GEAR', gear: 0 });
    step(4);
    cmd({ type: 'START_ENGINE' });
    step(240);
    assert.equal(sim.createSnapshot().telemetry!.engineOperationState, 'RUNNING');
  });

  it('J. continuous bite-point clutch smoothly modulates engagement and slip power', () => {
    const { sim, cmd, step } = createRuntime();
    cmd({ type: 'SET_CLUTCH', value: 1 });
    step(2);
    cmd({ type: 'SELECT_GEAR', gear: 1 });
    cmd({ type: 'SET_THROTTLE', value: 0.4 });
    step(20);

    const engs: number[] = [];
    let maxSlipPowerW = 0;
    for (const pedal of [1.0, 0.85, 0.65, 0.5, 0.3, 0.05, 0.0]) {
      cmd({ type: 'SET_CLUTCH', value: pedal });
      step(12);
      const snap = sim.createSnapshot();
      engs.push(snap.clutchEngagement);
      maxSlipPowerW = Math.max(maxSlipPowerW, snap.telemetry!.clutchSlipPowerW);
    }
    assert.equal(engs[0], 0);
    assert.ok(engs[2] > 0.05 && engs[2] < 0.95, `expected continuous mid-bite engagement, got ${engs[2]}`);
    assert.equal(engs[engs.length - 1], 1);
    assert.ok(maxSlipPowerW > 500, `expected real clutch slip power > 500 W, got ${maxSlipPowerW}`);
  });

  it('K. mechanical_realistic mode allows clutchless rev-matched shift and grinds un-matched shift', () => {
    const { engineProfile, drivetrainProfile } = buildFixture();
    const config = createDefaultSimulationConfig({ shiftMode: 'mechanical_realistic' });
    const gb = new GearboxRuntime(drivetrainProfile.gearbox);

    // 1. Clutchless rev-matched shift from 1st to 2nd
    const matchedState = createInitialPowertrainState(engineProfile, drivetrainProfile, 1.45).gearbox;
    matchedState.selectedGear = 1;
    matchedState.activeRatio = drivetrainProfile.gearbox.forwardRatios[0];
    const diffOmega = 50; // rad/s
    const targetInputOmega = diffOmega * drivetrainProfile.gearbox.forwardRatios[1];
    const warnings1: any[] = [];
    const ok = gb.applyGearRequest(matchedState, 2, diffOmega, 7500, 8200, 10, warnings1, {
      transmissionMode: 'manual',
      shiftMode: 'mechanical_realistic',
      reverseLockoutType: 'blocker_ring',
      clutchPedalInput: 0,
      clutchDisengageThreshold: 0.7,
      engineOmegaRadS: targetInputOmega, // exact rev match
      vehicleSpeedMS: 16,
      reverseMaxEngagementSpeedMS: 1.5,
      warningHoldTicks: 180,
      dtS: 1 / 120,
    });
    assert.equal(ok, true);
    assert.equal(matchedState.selectedGear, 2);
    assert.equal(matchedState.grindCount ?? 0, 0);

    // 2. Un-matched clutchless shift grinds & wears synchros
    const grindState = createInitialPowertrainState(engineProfile, drivetrainProfile, 1.45).gearbox;
    grindState.selectedGear = 1;
    grindState.activeRatio = drivetrainProfile.gearbox.forwardRatios[0];
    const warnings2: any[] = [];
    gb.applyGearRequest(grindState, 2, diffOmega, 7500, 8200, 10, warnings2, {
      transmissionMode: 'manual',
      shiftMode: 'mechanical_realistic',
      reverseLockoutType: 'blocker_ring',
      clutchPedalInput: 0,
      clutchDisengageThreshold: 0.7,
      engineOmegaRadS: targetInputOmega + 350, // huge mismatch
      vehicleSpeedMS: 16,
      reverseMaxEngagementSpeedMS: 1.5,
      warningHoldTicks: 180,
      dtS: 1 / 120,
    });
    assert.ok((grindState.grindCount ?? 0) >= 1, 'expected grinding on un-matched shift');
    assert.ok((grindState.synchroWear ?? 0) > 0, 'expected synchro wear on grinding');
  });

  it('L. high-speed (~200 km/h) reverse experiment obeys lockout mode and never teleports velocity', () => {
    const { engineProfile, drivetrainProfile } = buildFixture();
    const highSpeedMS = 200 / 3.6; // 55.56 m/s

    // electronic_lockout
    const gb = new GearboxRuntime(drivetrainProfile.gearbox);
    const sElec = createInitialPowertrainState(engineProfile, drivetrainProfile, 1.45).gearbox;
    sElec.selectedGear = 5;
    sElec.activeRatio = drivetrainProfile.gearbox.forwardRatios[4];
    const okElec = gb.applyGearRequest(sElec, -1, 180, 7500, 8200, 1, [], {
      transmissionMode: 'manual',
      shiftMode: 'mechanical_realistic',
      reverseLockoutType: 'electronic_lockout',
      clutchPedalInput: 1,
      clutchDisengageThreshold: 0.7,
      engineOmegaRadS: 200,
      vehicleSpeedMS: highSpeedMS,
      reverseMaxEngagementSpeedMS: 1.5,
      warningHoldTicks: 180,
      dtS: 1 / 120,
    });
    assert.equal(okElec, false);
    assert.equal(sElec.selectedGear, 5);
    assert.equal(sElec.reverseAbuseCount ?? 0, 0);

    // blocker_ring
    const sBlock = createInitialPowertrainState(engineProfile, drivetrainProfile, 1.45).gearbox;
    sBlock.selectedGear = 5;
    sBlock.activeRatio = drivetrainProfile.gearbox.forwardRatios[4];
    const okBlock = gb.applyGearRequest(sBlock, -1, 180, 7500, 8200, 1, [], {
      transmissionMode: 'manual',
      shiftMode: 'mechanical_realistic',
      reverseLockoutType: 'blocker_ring',
      clutchPedalInput: 1,
      clutchDisengageThreshold: 0.7,
      engineOmegaRadS: 200,
      vehicleSpeedMS: highSpeedMS,
      reverseMaxEngagementSpeedMS: 1.5,
      warningHoldTicks: 180,
      dtS: 1 / 120,
    });
    assert.equal(okBlock, false);
    assert.ok((sBlock.reverseAbuseCount ?? 0) >= 1);
    assert.ok((sBlock.synchroWear ?? 0) > 0);

    // none: forced engagement computes finite shock load & does not teleport vehicle velocity
    const { sim, cmd, step } = createRuntime({
      shiftMode: 'mechanical_realistic',
      reverseLockoutType: 'none',
    });
    const world = sim.getWorld()!;
    world.vehicle!.state.body.linearVelocityWorldMS.x = highSpeedMS;
    world.state.gearbox.selectedGear = 5;
    world.state.gearbox.activeRatio = drivetrainProfile.gearbox.forwardRatios[4];
    cmd({ type: 'SET_CLUTCH', value: 1 });
    cmd({ type: 'SELECT_GEAR', gear: -1 });
    step(2);
    const snap = sim.createSnapshot();
    assert.ok(snap.vehicle!.diagnostics.forwardSpeedMS > highSpeedMS - 5.0, 'velocity must NOT teleport backward');
    assert.ok(Number.isFinite(snap.telemetry!.lastReverseAbuseLoadNm));
  });

  it('M. open, LSD, and locked differentials conserve total torque and bias torque toward slower wheel', () => {
    const { engineProfile, drivetrainProfile } = buildFixture();
    const diff = new DifferentialRuntime(
      { ...drivetrainProfile.differential, lockRatio: 0.5 },
      2,
    );
    const baseState = () => createInitialPowertrainState(engineProfile, drivetrainProfile, 1.45).differential;

    const sOpen = baseState();
    const rOpen = diff.updateSplit(sOpen, 300, 50, 1, [], {
      leftWheelOmegaRadS: 70,
      rightWheelOmegaRadS: 30,
      differentialType: 'open',
    });
    assert.equal(rOpen.leftWheelTorqueNm, rOpen.rightWheelTorqueNm);
    assert.equal(rOpen.lockingTorqueNm, 0);

    const sLsd = baseState();
    const rLsd = diff.updateSplit(sLsd, 300, 50, 1, [], {
      leftWheelOmegaRadS: 70,
      rightWheelOmegaRadS: 30,
      differentialType: 'lsd',
    });
    assert.ok(rLsd.rightWheelTorqueNm > rLsd.leftWheelTorqueNm, 'LSD must bias torque to slower gripping wheel');
    assert.ok(Math.abs((rLsd.leftWheelTorqueNm + rLsd.rightWheelTorqueNm) - 2 * rLsd.perWheelAverageTorqueNm) < 1e-6);

    const sLock = baseState();
    const rLock = diff.updateSplit(sLock, 300, 50, 1, [], {
      leftWheelOmegaRadS: 70,
      rightWheelOmegaRadS: 30,
      differentialType: 'locked',
    });
    assert.ok(rLock.rightWheelTorqueNm > rLsd.rightWheelTorqueNm, 'locked diff transfers more torque than LSD');
  });

  it('N. optional driveline backlash deadzone & torsional wind-up stay finite under step torque', () => {
    const { sim, cmd, step } = createRuntime({ enableDrivelineBacklash: true });
    cmd({ type: 'SET_CLUTCH', value: 1 });
    step(2);
    cmd({ type: 'SELECT_GEAR', gear: 1 });
    step(2);
    cmd({ type: 'SET_CLUTCH', value: 0 });
    cmd({ type: 'SET_THROTTLE', value: 0.7 });
    step(60);
    const snap = sim.createSnapshot();
    assert.equal(snap.selectedGear, 1);
    assert.ok(Number.isFinite(snap.telemetry!.windupTorqueNm));
    assert.ok(Math.abs(snap.telemetry!.windupTorqueNm) > 0, 'expected nonzero wind-up torque under load');
  });
});
