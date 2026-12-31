import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_FIXED_DT_S,
  VehicleDynamicsSystem,
  WheelAssembly,
  createInitialTyreState,
  createInitialWheelAssemblyState,
  createKx01VehicleConfig,
  evaluateTyreForcesInto,
  getTyreParametersById,
} from '../../src/simulation/index';

describe('Phase 3 — Tyre Forces & Wheel Rotational Dynamics (Tests 13–25)', () => {
  const tyreParams = getTyreParametersById('kx01_summer_225_45r17');

  it('13. zero slip produces zero artificial longitudinal traction', () => {
    const out = createInitialTyreState();
    evaluateTyreForcesInto(
      out,
      {
        normalLoadN: 3200,
        roadFrictionMu: 1.0,
        inContact: true,
        wheelOmegaRadS: 10 / 0.317,
        wheelRadiusM: 0.317,
        localLongVelocityMS: 10,
        localLatVelocityMS: 0,
      },
      tyreParams,
    );
    assert.ok(Math.abs(out.slipRatio) < 1e-12);
    assert.ok(Math.abs(out.longitudinalForceN) < 1e-9);
    assert.ok(Math.abs(out.lateralForceN) < 1e-9);
  });

  it('14. longitudinal slip generates bounded directional traction force', () => {
    const out = createInitialTyreState();
    evaluateTyreForcesInto(
      out,
      {
        normalLoadN: 3200,
        roadFrictionMu: 1.0,
        inContact: true,
        wheelOmegaRadS: 12 / 0.317,
        wheelRadiusM: 0.317,
        localLongVelocityMS: 10,
        localLatVelocityMS: 0,
      },
      tyreParams,
    );
    assert.ok(out.slipRatio > 0);
    assert.ok(out.longitudinalForceN > 0);
    assert.ok(out.longitudinalForceN <= out.effectiveFrictionMu * out.normalLoadN + 1e-6);

    // Braking slip (wheel slower than ground) produces negative Fx
    evaluateTyreForcesInto(
      out,
      {
        normalLoadN: 3200,
        roadFrictionMu: 1.0,
        inContact: true,
        wheelOmegaRadS: 6 / 0.317,
        wheelRadiusM: 0.317,
        localLongVelocityMS: 10,
        localLatVelocityMS: 0,
      },
      tyreParams,
    );
    assert.ok(out.slipRatio < 0);
    assert.ok(out.longitudinalForceN < 0);
  });

  it('15. slip angle generates restoring lateral force opposing lateral sliding', () => {
    const out = createInitialTyreState();
    // Sliding right (v_y < 0) -> tyre pushes left (Fy > 0)
    evaluateTyreForcesInto(
      out,
      {
        normalLoadN: 3200,
        roadFrictionMu: 1.0,
        inContact: true,
        wheelOmegaRadS: 15 / 0.317,
        wheelRadiusM: 0.317,
        localLongVelocityMS: 15,
        localLatVelocityMS: -2.0,
      },
      tyreParams,
    );
    assert.ok(out.slipAngleRad < 0);
    assert.ok(out.lateralForceN > 0);

    // Sliding left (v_y > 0) -> tyre pushes right (Fy < 0)
    evaluateTyreForcesInto(
      out,
      {
        normalLoadN: 3200,
        roadFrictionMu: 1.0,
        inContact: true,
        wheelOmegaRadS: 15 / 0.317,
        wheelRadiusM: 0.317,
        localLongVelocityMS: 15,
        localLatVelocityMS: 2.0,
      },
      tyreParams,
    );
    assert.ok(out.slipAngleRad > 0);
    assert.ok(out.lateralForceN < 0);
  });

  it('16. combined longitudinal and lateral slip strictly obeys friction circle limit', () => {
    const out = createInitialTyreState();
    evaluateTyreForcesInto(
      out,
      {
        normalLoadN: 3500,
        roadFrictionMu: 0.9,
        inContact: true,
        wheelOmegaRadS: 30 / 0.317,
        wheelRadiusM: 0.317,
        localLongVelocityMS: 10,
        localLatVelocityMS: -6,
      },
      tyreParams,
    );
    const maxForce = out.effectiveFrictionMu * out.normalLoadN;
    const totalForce = Math.hypot(out.longitudinalForceN, out.lateralForceN);
    assert.equal(out.combinedLimitApplied, true);
    assert.ok(totalForce <= maxForce + 1e-6, `Exceeded friction circle: ${totalForce} > ${maxForce}`);
    assert.ok(out.frictionUtilization <= 1.0 + 1e-6);
  });

  it('17. airborne wheels generate zero normal load and zero tyre traction', () => {
    const out = createInitialTyreState();
    evaluateTyreForcesInto(
      out,
      {
        normalLoadN: 0,
        roadFrictionMu: 1.0,
        inContact: false,
        wheelOmegaRadS: 50,
        wheelRadiusM: 0.317,
        localLongVelocityMS: 10,
        localLatVelocityMS: 5,
      },
      tyreParams,
    );
    assert.equal(out.longitudinalForceN, 0);
    assert.equal(out.lateralForceN, 0);
    assert.equal(out.rollingResistanceN, 0);
    assert.equal(out.reactionTorqueNm, 0);

    // Also verify full vehicle spawned high in air produces zero wheel contact & zero tyre forces
    const cfg = createKx01VehicleConfig();
    const airborne = new VehicleDynamicsSystem(cfg, 5.0);
    airborne.step({
      steerInput: 0.5,
      brakeInput: 0,
      handbrakeInput: 0,
      perDrivenWheelTorqueNm: 500,
      dtS: DEFAULT_FIXED_DT_S,
    });
    assert.equal(airborne.state.diagnostics.wheelsInContactCount, 0);
    for (const w of airborne.state.wheels) {
      assert.equal(w.tyre.longitudinalForceN, 0);
      assert.equal(w.tyre.lateralForceN, 0);
    }
  });

  it('18. low-speed slip calculations remain finite and bounded near zero velocity', () => {
    const out = createInitialTyreState();
    evaluateTyreForcesInto(
      out,
      {
        normalLoadN: 3200,
        roadFrictionMu: 1.0,
        inContact: true,
        wheelOmegaRadS: 0.0001,
        wheelRadiusM: 0.317,
        localLongVelocityMS: 0.0,
        localLatVelocityMS: 0.0001,
      },
      tyreParams,
    );
    assert.ok(Number.isFinite(out.slipRatio));
    assert.ok(Number.isFinite(out.slipAngleRad));
    assert.ok(Number.isFinite(out.longitudinalForceN));
    assert.ok(Number.isFinite(out.lateralForceN));
  });

  it('19. rolling resistance opposes forward and reverse motion cleanly', () => {
    const out = createInitialTyreState();
    evaluateTyreForcesInto(
      out,
      {
        normalLoadN: 3200,
        roadFrictionMu: 1.0,
        inContact: true,
        wheelOmegaRadS: 5 / 0.317,
        wheelRadiusM: 0.317,
        localLongVelocityMS: 5,
        localLatVelocityMS: 0,
      },
      tyreParams,
    );
    assert.ok(out.rollingResistanceN < 0);

    evaluateTyreForcesInto(
      out,
      {
        normalLoadN: 3200,
        roadFrictionMu: 1.0,
        inContact: true,
        wheelOmegaRadS: -5 / 0.317,
        wheelRadiusM: 0.317,
        localLongVelocityMS: -5,
        localLatVelocityMS: 0,
      },
      tyreParams,
    );
    assert.ok(out.rollingResistanceN > 0);
  });

  it('20. drive torque accelerates a driven wheel forward', () => {
    const cfg = createKx01VehicleConfig();
    const asm = new WheelAssembly(cfg.wheels[2]); // Rear Left (driven)
    const state = createInitialWheelAssemblyState(cfg.wheels[2]);
    asm.integrateRotation(state, 300, 0, DEFAULT_FIXED_DT_S);
    assert.ok(state.angularAccelerationRadS2 > 0);
    assert.ok(state.angularVelocityRadS > 0);
  });

  it('21. tyre longitudinal reaction torque decelerates wheel spin', () => {
    const cfg = createKx01VehicleConfig();
    const asm = new WheelAssembly(cfg.wheels[2]);
    const state = createInitialWheelAssemblyState(cfg.wheels[2]);
    state.contact.inContact = true;
    state.contact.normalForceN = 3200;
    state.contact.roadFrictionMu = 1.0;
    state.angularVelocityRadS = 40;
    state.tyre.reactionTorqueNm = -400; // road resists forward wheel spin

    asm.integrateRotation(state, 100, 0, DEFAULT_FIXED_DT_S);
    assert.ok(state.netTorqueNm < 0);
    assert.ok(state.angularVelocityRadS < 40);
  });

  it('22. braking torque reduces wheel angular velocity smoothly', () => {
    const cfg = createKx01VehicleConfig();
    const asm = new WheelAssembly(cfg.wheels[0]);
    const state = createInitialWheelAssemblyState(cfg.wheels[0]);
    state.angularVelocityRadS = 30;
    for (let i = 0; i < 120; i += 1) {
      asm.integrateRotation(state, 0, 800, DEFAULT_FIXED_DT_S);
    }
    assert.equal(state.angularVelocityRadS, 0);
  });

  it('23. undriven front wheels receive zero drive torque on RWD KX-01', () => {
    const cfg = createKx01VehicleConfig({ drivenLayout: 'RWD' });
    const vehicle = new VehicleDynamicsSystem(cfg);
    vehicle.step({
      steerInput: 0,
      brakeInput: 0,
      handbrakeInput: 0,
      perDrivenWheelTorqueNm: 450,
      dtS: DEFAULT_FIXED_DT_S,
    });
    assert.equal(vehicle.state.wheels[0].driveTorqueNm, 0);
    assert.equal(vehicle.state.wheels[1].driveTorqueNm, 0);
    assert.equal(vehicle.state.wheels[2].driveTorqueNm, 450);
    assert.equal(vehicle.state.wheels[3].driveTorqueNm, 450);
  });

  it('24. wheel and chassis force coupling uses a single torque path without double-counting', () => {
    const cfg = createKx01VehicleConfig({ drivenLayout: 'RWD' });
    const vehicle = new VehicleDynamicsSystem(cfg);
    vehicle.step({
      steerInput: 0,
      brakeInput: 0,
      handbrakeInput: 0,
      perDrivenWheelTorqueNm: 400,
      dtS: DEFAULT_FIXED_DT_S,
    });
    // Step 2: rear wheels now have slip -> positive Fx -> reaction torque equals -Fx * R exactly
    vehicle.step({
      steerInput: 0,
      brakeInput: 0,
      handbrakeInput: 0,
      perDrivenWheelTorqueNm: 400,
      dtS: DEFAULT_FIXED_DT_S,
    });
    const rl = vehicle.state.wheels[2];
    assert.ok(rl.tyre.longitudinalForceN > 0);
    assert.ok(
      Math.abs(rl.tyreReactionTorqueNm + rl.tyre.longitudinalForceN * rl.radiusM) < 1e-9,
    );
  });

  it('25. wheel forward traction accelerates chassis forward consistently with F = m * a', () => {
    const cfg = createKx01VehicleConfig({ drivenLayout: 'RWD' });
    const vehicle = new VehicleDynamicsSystem(cfg);
    for (let i = 0; i < 60; i += 1) {
      vehicle.step({
        steerInput: 0,
        brakeInput: 0,
        handbrakeInput: 0,
        perDrivenWheelTorqueNm: 500,
        dtS: DEFAULT_FIXED_DT_S,
      });
    }
    const totalFx = vehicle.state.wheels.reduce(
      (sum, w) => sum + w.tyre.longitudinalForceN + w.tyre.rollingResistanceN,
      0,
    );
    const expectedAx = totalFx / cfg.chassis.massKg;
    // Exact Newtonian consistency: chassis longitudinal acceleration matches sum(Fx)/m
    assert.ok(
      Math.abs(vehicle.state.diagnostics.longitudinalAccelMS2 - expectedAx) < 0.15,
      `Expected ax ~${expectedAx.toFixed(2)} m/s², got ${vehicle.state.diagnostics.longitudinalAccelMS2.toFixed(2)} m/s²`,
    );
    // Theoretical max from 2 * 500 Nm / 0.317 m / 1280 kg ~ 2.46 m/s² -> ~0.9–1.2 m/s in 0.5 s
    assert.ok(vehicle.state.diagnostics.forwardSpeedMS > 0.8);
    assert.ok(vehicle.state.diagnostics.forwardSpeedMS < 1.5);
    assert.ok(vehicle.state.body.positionWorldM.x > 0.15);
    assert.ok(vehicle.state.diagnostics.longitudinalAccelMS2 > 1.0);
    // Squat load transfer: rear axle carries more load than static equilibrium during acceleration
    assert.ok(
      vehicle.state.diagnostics.rearAxleNormalLoadN >
        vehicle.state.diagnostics.frontAxleNormalLoadN,
    );
  });
});
