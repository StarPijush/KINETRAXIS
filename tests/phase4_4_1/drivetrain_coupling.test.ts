import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getEngineArchitecture } from '../../src/engine/architecture/engineArchitectures';
import { buildDefaultEngineConfig } from '../../src/engine/library/EngineLibraryTypes';
import {
  compileWorkshopDrivetrainProfile,
  compileWorkshopEngineProfile,
} from '../../src/engine/performance/EnginePerformanceBridge';
import { ClutchRuntime } from '../../src/simulation/powertrain/ClutchRuntime';
import { createDefaultSimulationConfig } from '../../src/simulation/core/SimulationConfig';
import { createKx01VehicleConfig } from '../../src/simulation/vehicle/VehicleConfig';
import { SimulationRuntime } from '../../src/simulation/runtime/SimulationRuntime';
import { LongitudinalDiagnosticsRecorder } from '../../src/simulation/diagnostics/LongitudinalDiagnostics';
import type { ClutchRuntimeState, GearIndex } from '../../src/simulation/core/SimulationTypes';

function buildFixture() {
  const arch = getEngineArchitecture('I4');
  const engCfg = buildDefaultEngineConfig(arch);
  const { profile: engineProfile } = compileWorkshopEngineProfile(engCfg, arch, {
    id: 'kx01_p441_dt',
    name: 'KX-01 I4',
  });
  const drivetrainProfile = compileWorkshopDrivetrainProfile(engCfg, engineProfile);
  const vehicleConfig = createKx01VehicleConfig();
  return { engineProfile, drivetrainProfile, vehicleConfig };
}

function createSim(configOverrides?: { clutchCouplingDampingNmSPerRad?: number }) {
  const { engineProfile, drivetrainProfile, vehicleConfig } = buildFixture();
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
    assert.equal(res.accepted, true);
  };
  const step = (ticks: number, rec?: LongitudinalDiagnosticsRecorder) => {
    for (let i = 0; i < ticks; i += 1) {
      sim.stepDeterministicTicks(1);
      if (rec) rec.recordSnapshot(sim.createSnapshot());
    }
  };
  const shiftTo = (gear: GearIndex, rec?: LongitudinalDiagnosticsRecorder) => {
    cmd({ type: 'SET_CLUTCH', value: 1 });
    step(2, rec);
    cmd({ type: 'SELECT_GEAR', gear });
    step(2, rec);
    cmd({ type: 'SET_CLUTCH', value: 0 });
    step(2, rec);
  };
  return { sim, cmd, step, shiftTo };
}

describe('Phase 4.4.1 — Drivetrain & implicit clutch coupling', () => {
  it('1. backward-Euler implicit clutch solver remains strictly non-oscillatory even at extreme damping and gear ratio', () => {
    const cfg = createDefaultSimulationConfig({ clutchCouplingDampingNmSPerRad: 120 });
    const clutch = new ClutchRuntime(250, cfg);
    const state: ClutchRuntimeState = {
      pedalInput: 0,
      engagement: 1,
      slipRadS: 0,
      transmittedTorqueNm: 0,
      maxCapacityTorqueNm: clutch.capacityTorqueNm,
      slipping: false,
      modelNote: 'test fixture',
    };

    const dt = 1 / 120;
    const iEng = 0.12;
    const iWheel = 1.38;
    const ratio = 18.0; // extreme crawler/1st ratio
    const eff = 0.91;
    const nDriven = 2;

    let omegaEng = 300; // rad/s
    let omegaWheel = 5; // rad/s
    let prevSlip = omegaEng - omegaWheel * ratio;

    for (let i = 0; i < 60; i += 1) {
      const tc = clutch.evaluateImplicit(state, {
        pedalInput: 0,
        engineOmegaRadS: omegaEng,
        engineNetTorqueNm: 0,
        engineInertiaKgM2: iEng,
        engineFree: true,
        gearboxInputOmegaRadS: omegaWheel * ratio,
        gearConnected: true,
        signedTotalRatio: ratio,
        drivetrainEfficiency: eff,
        drivenWheelCount: nDriven,
        wheelEffectiveInertiaKgM2: iWheel,
        wheelFreeOmegaRadS: omegaWheel,
        dtS: dt,
      });
      omegaEng -= (tc / iEng) * dt;
      omegaWheel += ((tc * ratio * eff) / (nDriven * iWheel)) * dt;
      const slip = omegaEng - omegaWheel * ratio;
      assert.ok(slip >= -1e-9, `implicit clutch must never overshoot slip sign (tick ${i}, slip=${slip})`);
      assert.ok(slip <= prevSlip + 1e-9, `slip must decay monotonically (tick ${i})`);
      prevSlip = slip;
    }
    assert.ok(Math.abs(prevSlip) < 1.0, `slip should converge close to zero (got ${prevSlip})`);
  });

  it('2. remains stable in full-throttle 1st gear even with 6x stiffer clutch damping (110 N·m·s/rad)', () => {
    const { cmd, step, shiftTo } = createSim({ clutchCouplingDampingNmSPerRad: 110 });
    step(15);
    shiftTo(1);
    cmd({ type: 'SET_THROTTLE', value: 1.0 });
    const rec = new LongitudinalDiagnosticsRecorder({ capacity: 400 });
    step(360, rec);
    const c = rec.getReport().counters;

    assert.equal(c.accelSignReversals, 0);
    assert.equal(c.velocitySignReversals, 0);
    assert.equal(c.drivenWheelFxSignReversals, 0);
    assert.equal(c.clutchTorqueSignReversals, 0);
    assert.equal(c.engineRpmDirectionReversals, 0);
  });

  it('3. progressive clutch engagement transfers torque smoothly without impulses', () => {
    const { cmd, step } = createSim();
    step(15);
    cmd({ type: 'SET_CLUTCH', value: 1 });
    step(2);
    cmd({ type: 'SELECT_GEAR', gear: 1 });
    step(2);
    cmd({ type: 'SET_THROTTLE', value: 0.45 });
    step(15);

    const rec = new LongitudinalDiagnosticsRecorder({ capacity: 120 });
    // Smoothly release clutch over 60 ticks (0.5 s)
    for (let i = 1; i <= 60; i += 1) {
      cmd({ type: 'SET_CLUTCH', value: 1 - i / 60 });
      step(1, rec);
    }
    step(60, rec);
    const report = rec.getReport();
    assert.ok(report.latestSample!.longitudinalVelocityMS > 1.5);
    assert.equal(report.counters.velocitySignReversals, 0);
    assert.equal(report.counters.clutchTorqueSignReversals, 0);
    // Crisp organic clutch lock-in transitions cleanly from slip capacity to true engine torque
    // (no longer masked by the removed pre-4.4.3 +66.5 N·m idle-governor surge).
    assert.ok(report.counters.maxAbsClutchTorqueJumpNm < 85, `smooth ramp jump ${report.counters.maxAbsClutchTorqueJumpNm}`);
    const lastTwo = report.samples.slice(-2);
    assert.ok(Math.abs(lastTwo[1].clutchTransmittedTorqueNm - lastTwo[0].clutchTransmittedTorqueNm) < 2.0);
  });

  it('4. full clutch disengagement cleanly eliminates torque transfer to wheels', () => {
    const { sim, cmd, step, shiftTo } = createSim();
    step(15);
    shiftTo(1);
    cmd({ type: 'SET_THROTTLE', value: 0.8 });
    step(120);

    // Disengage clutch completely
    cmd({ type: 'SET_CLUTCH', value: 1.0 });
    step(5);
    const snap = sim.createSnapshot();
    assert.equal(snap.clutchEngagement, 0);
    assert.equal(snap.clutchTransmittedTorqueNm, 0);
    assert.equal(snap.vehicle!.wheels[2].driveTorqueNm, 0);
    assert.equal(snap.vehicle!.wheels[3].driveTorqueNm, 0);
  });

  it('5. gear changes under load (1->2->3) produce no backward impulse or alternating clutch reversal', () => {
    const { cmd, step, shiftTo } = createSim();
    step(15);
    shiftTo(1);
    cmd({ type: 'SET_THROTTLE', value: 0.85 });
    step(220);

    const rec = new LongitudinalDiagnosticsRecorder({ capacity: 400 });
    cmd({ type: 'SET_THROTTLE', value: 0 });
    shiftTo(2, rec);
    cmd({ type: 'SET_THROTTLE', value: 0.85 });
    step(180, rec);
    cmd({ type: 'SET_THROTTLE', value: 0 });
    shiftTo(3, rec);
    cmd({ type: 'SET_THROTTLE', value: 0.85 });
    step(180, rec);

    const report = rec.getReport();
    assert.equal(report.counters.velocitySignReversals, 0);
    assert.equal(report.counters.engineRpmDirectionReversals, 0);
    assert.ok(report.counters.minAccelMS2 > -1.0, `unexpected backward shift impulse ${report.counters.minAccelMS2}`);
  });

  it('6. preserves forward-to-reverse interlock while moving at speed', () => {
    const { sim, cmd, step, shiftTo } = createSim();
    step(15);
    shiftTo(1);
    cmd({ type: 'SET_THROTTLE', value: 0.7 });
    step(200);
    assert.ok(sim.createSnapshot().vehicle!.diagnostics.forwardSpeedMS > 4.0);

    cmd({ type: 'SET_CLUTCH', value: 1 });
    step(2);
    cmd({ type: 'SELECT_GEAR', gear: -1 });
    step(2);

    const snap = sim.createSnapshot();
    assert.equal(snap.selectedGear, 1, 'Reverse must remain rejected at speed');
    assert.equal(snap.lastShiftRejection?.reason, 'REVERSE_SPEED_TOO_HIGH');
  });
});
