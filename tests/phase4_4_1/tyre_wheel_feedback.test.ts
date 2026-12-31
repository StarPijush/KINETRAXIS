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
import { TyreModel } from '../../src/simulation/tyres/TyreModel';
import { LongitudinalDiagnosticsRecorder } from '../../src/simulation/diagnostics/LongitudinalDiagnostics';
import type { TyreState } from '../../src/simulation/tyres/TyreParameters';
import type { SimulationSnapshot } from '../../src/simulation/snapshots/SimulationSnapshot';

function emptyTyreState(): TyreState {
  return {
    slipRatio: 0,
    slipAngleRad: 0,
    localLongVelocityMS: 0,
    localLatVelocityMS: 0,
    normalLoadN: 0,
    effectiveFrictionMu: 0,
    longitudinalForceN: 0,
    lateralForceN: 0,
    rollingResistanceN: 0,
    reactionTorqueNm: 0,
    frictionUtilization: 0,
    combinedLimitApplied: false,
    forceWorldN: { x: 0, y: 0, z: 0 },
  };
}

describe('Phase 4.4.1 — Tyre-wheel feedback & read-only diagnostics', () => {
  it('1. analytical damping slope matches finite-difference d(-T_rxn)/dω near zero slip and vanishes in deep wheelspin', () => {
    const model = new TyreModel('kx01_summer_225_45r17');
    const radius = 0.317;
    const fz = 3200;
    const mu = 1.0;
    const vx = 10.0;
    const omega0 = vx / radius;
    const eps = 1e-4;

    const a = emptyTyreState();
    const b = emptyTyreState();
    model.evaluateInto(a, {
      normalLoadN: fz,
      roadFrictionMu: mu,
      inContact: true,
      wheelOmegaRadS: omega0 - eps,
      wheelRadiusM: radius,
      localLongVelocityMS: vx,
      localLatVelocityMS: 0,
    });
    model.evaluateInto(b, {
      normalLoadN: fz,
      roadFrictionMu: mu,
      inContact: true,
      wheelOmegaRadS: omega0 + eps,
      wheelRadiusM: radius,
      localLongVelocityMS: vx,
      localLatVelocityMS: 0,
    });

    const fdSlope = (-(b.reactionTorqueNm - a.reactionTorqueNm)) / (2 * eps);
    const analyticalSlope = model.estimateLongitudinalDampingSlope(fz, mu, vx, omega0, radius, 0);
    const relErr = Math.abs(analyticalSlope - fdSlope) / fdSlope;
    assert.ok(relErr < 0.01, `expected analytical slope (${analyticalSlope}) within 1% of FD (${fdSlope})`);

    // Post-peak saturated wheelspin (κ = 0.6) must clamp slope to 0 (no artificial overdamping)
    const spinSlope = model.estimateLongitudinalDampingSlope(fz, mu, vx, (vx * 2.5) / radius, radius, 0.6);
    assert.equal(spinSlope, 0);
  });

  it('2. wheelspin remains physically possible when available tyre grip is exceeded', () => {
    const arch = getEngineArchitecture('I4');
    const engCfg = buildDefaultEngineConfig(arch);
    const { profile: engineProfile } = compileWorkshopEngineProfile(engCfg, arch, {
      id: 'kx01_p441_spin',
      name: 'KX-01 I4',
    });
    const drivetrainProfile = compileWorkshopDrivetrainProfile(engCfg, engineProfile);
    // Low-grip surface (wet/ice μ = 0.25) so full throttle in 1st genuinely spins rear wheels
    const vehicleConfig = createKx01VehicleConfig({ groundFrictionCoefficient: 0.25 });

    const sim = new SimulationRuntime();
    sim.initialize({
      engineProfile,
      drivetrainProfile,
      vehicleConfig,
      config: { fixedHz: 120, snapshotEveryTicks: 1 },
    });
    sim.start();
    let seq = 1;
    const cmd = (p: Record<string, unknown>) =>
      sim.enqueueCommand({ protocol: 'KX_CMD_V1', version: 1, timestampMs: seq, sequence: seq++, ...p });

    sim.stepDeterministicTicks(15);
    cmd({ type: 'SET_CLUTCH', value: 1 });
    sim.stepDeterministicTicks(2);
    cmd({ type: 'SELECT_GEAR', gear: 1 });
    sim.stepDeterministicTicks(2);
    cmd({ type: 'SET_CLUTCH', value: 0 });
    sim.stepDeterministicTicks(2);
    cmd({ type: 'SET_THROTTLE', value: 1.0 });

    let maxSlip = 0;
    const rec = new LongitudinalDiagnosticsRecorder({ capacity: 300 });
    for (let i = 0; i < 240; i += 1) {
      sim.stepDeterministicTicks(1);
      const snap = sim.createSnapshot();
      rec.recordSnapshot(snap);
      const rl = snap.vehicle!.wheels[2];
      if (rl.slipRatio > maxSlip) maxSlip = rl.slipRatio;
      // Reaction torque conservation on every tick
      assert.ok(
        Math.abs(rl.tyreReactionTorqueNm + rl.longitudinalForceN * rl.radiusM) < 1e-6,
        'tyre reaction torque must equal -Fx * R',
      );
    }

    assert.ok(maxSlip > 0.2, `expected real wheelspin slip > 0.20 on low-grip μ=0.25, got ${maxSlip}`);
    assert.equal(rec.getReport().counters.velocitySignReversals, 0);
    assert.equal(rec.getReport().counters.clutchTorqueSignReversals, 0);
  });

  it('3. LongitudinalDiagnosticsRecorder accurately detects alternating sign reversals without mutating snapshots', () => {
    const rec = new LongitudinalDiagnosticsRecorder({ capacity: 10 });
    const makeSnap = (tick: number, vx: number, ax: number, fx: number, tCl: number, rpm: number): SimulationSnapshot =>
      Object.freeze({
        protocol: 'KINETRAXIS_SIM_SNAPSHOT',
        version: 2,
        tick,
        simTimeS: tick / 120,
        simulationStatus: 'RUNNING',
        engineRpm: rpm,
        engineTorqueNm: 50,
        enginePowerWatts: 1000,
        engineStatus: 'RUNNING',
        throttle: 0.5,
        brake: 0,
        clutch: 0,
        clutchEngagement: 1,
        clutchSlipRadS: 1,
        clutchTransmittedTorqueNm: tCl,
        handbrake: 0,
        steer: 0,
        selectedGear: 1,
        transmissionInputRpm: rpm,
        transmissionOutputRpm: rpm / 3.62,
        differentialOutputTorqueNm: tCl * 12,
        wheelAngularVelocitiesRadS: Object.freeze([0, 0, 10, 10]),
        wheelTorquesNm: Object.freeze([0, 0, tCl * 6, tCl * 6]),
        wheels: Object.freeze([]),
        totalTractiveForceN: fx * 2,
        estimatedLongitudinalSpeedMS: vx,
        fuelFlowKgS: 0.001,
        boostGaugePa: 0,
        warnings: Object.freeze([]),
        lastShiftRejection: null,
        diagnostics: {} as SimulationSnapshot['diagnostics'],
        vehicle: Object.freeze({
          vehicleId: 'KX-01',
          positionWorldM: Object.freeze({ x: tick * 0.05, y: 0, z: 0.5 }),
          orientation: Object.freeze({ x: 0, y: 0, z: 0, w: 1 }),
          linearVelocityWorldMS: Object.freeze({ x: vx, y: 0, z: 0 }),
          angularVelocityWorldRadS: Object.freeze({ x: 0, y: 0, z: 0 }),
          linearAccelerationWorldMS2: Object.freeze({ x: ax, y: 0, z: 0 }),
          angularAccelerationWorldRadS2: Object.freeze({ x: 0, y: 0, z: 0 }),
          steerInput: 0,
          steeringCenterAngleRad: 0,
          frontLeftSteerAngleRad: 0,
          frontRightSteerAngleRad: 0,
          wheels: Object.freeze([
            { isDriven: false, angularVelocityRadS: 10, driveTorqueNm: 0, longitudinalForceN: 0, slipRatio: 0 },
            { isDriven: false, angularVelocityRadS: 10, driveTorqueNm: 0, longitudinalForceN: 0, slipRatio: 0 },
            { isDriven: true, angularVelocityRadS: 10, driveTorqueNm: tCl * 6, longitudinalForceN: fx, slipRatio: 0.01 },
            { isDriven: true, angularVelocityRadS: 10, driveTorqueNm: tCl * 6, longitudinalForceN: fx, slipRatio: 0.01 },
          ]) as unknown as SimulationSnapshot['vehicle'] extends infer V ? (V extends { wheels: infer W } ? W : never) : never,
          diagnostics: Object.freeze({
            forwardSpeedMS: vx,
            longitudinalAccelMS2: ax,
          }) as unknown as SimulationSnapshot['vehicle'] extends infer V ? (V extends { diagnostics: infer D } ? D : never) : never,
        }),
      }) as SimulationSnapshot;

    rec.recordSnapshot(makeSnap(1, 5.0, 2.0, 500, 100, 3000));
    rec.recordSnapshot(makeSnap(2, 5.0, -2.0, -500, -100, 2900));
    rec.recordSnapshot(makeSnap(3, 5.0, 2.0, 500, 100, 3000));

    const c = rec.getReport().counters;
    assert.equal(c.sampleCount, 3);
    assert.equal(c.accelSignReversals, 2);
    assert.equal(c.totalTractiveForceSignReversals, 2);
    assert.equal(c.drivenWheelFxSignReversals, 4); // 2 driven wheels x 2 reversals
    assert.equal(c.clutchTorqueSignReversals, 2);
    assert.equal(c.engineRpmDirectionReversals, 1);
  });
});
