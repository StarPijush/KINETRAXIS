import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_FIXED_DT_S,
  SuspensionUnit,
  VehicleDynamicsSystem,
  createKx01VehicleConfig,
} from '../../src/simulation/index';

describe('Phase 3 — Suspension & Contact (Tests 7–12)', () => {
  it('7. static suspension supports full KX-01 vehicle weight in equilibrium', () => {
    const cfg = createKx01VehicleConfig();
    const vehicle = new VehicleDynamicsSystem(cfg);
    for (let i = 0; i < 600; i += 1) {
      vehicle.step({
        steerInput: 0,
        brakeInput: 0,
        handbrakeInput: 0,
        perDrivenWheelTorqueNm: 0,
        dtS: DEFAULT_FIXED_DT_S,
      });
    }

    const expectedWeight = cfg.chassis.massKg * cfg.gravityMS2;
    assert.equal(vehicle.state.diagnostics.wheelsInContactCount, 4);
    assert.ok(
      Math.abs(vehicle.state.diagnostics.totalNormalLoadN - expectedWeight) / expectedWeight < 0.01,
      `Expected ~${expectedWeight.toFixed(1)} N normal load, got ${vehicle.state.diagnostics.totalNormalLoadN.toFixed(1)} N`,
    );
    assert.ok(Math.abs(vehicle.state.diagnostics.verticalSpeedMS) < 0.02);
    assert.ok(Math.abs(vehicle.state.diagnostics.pitchAngleRad) < 0.01);
    assert.ok(Math.abs(vehicle.state.diagnostics.rollAngleRad) < 0.005);
  });

  it('8. spring force scales proportionally with compression F = k * x', () => {
    const cfg = createKx01VehicleConfig();
    const unit = new SuspensionUnit(cfg.wheels[0].suspension);
    const out = {
      restLengthM: 0,
      currentLengthM: 0,
      compressionM: 0,
      compressionRatio: 0,
      velocityMS: 0,
      springForceN: 0,
      dampingForceN: 0,
      bumpStopForceN: 0,
      totalForceN: 0,
      bumpStopActive: false,
      atExtensionLimit: false,
      atCompressionLimit: false,
      mountPositionWorldM: { x: 0, y: 0, z: 0 },
      strutUpDirWorld: { x: 0, y: 0, z: 1 },
      staticRideHeightErrorM: 0,
      travelUtilization: 0,
    };

    const compression = 0.05;
    unit.evaluateInto(out, true, cfg.wheels[0].suspension.restLengthM - compression, 0);
    const expected = cfg.wheels[0].suspension.springStiffnessNM * compression;
    assert.ok(Math.abs(out.springForceN - expected) < 1e-9);
    assert.ok(Math.abs(out.totalForceN - expected) < 1e-9);
    assert.equal(out.bumpStopActive, false);
  });

  it('9. damping force opposes compression and rebound velocities', () => {
    const cfg = createKx01VehicleConfig();
    const s = cfg.wheels[0].suspension;
    const unit = new SuspensionUnit(s);
    const state = {
      restLengthM: 0,
      currentLengthM: 0,
      compressionM: 0,
      compressionRatio: 0,
      velocityMS: 0,
      springForceN: 0,
      dampingForceN: 0,
      bumpStopForceN: 0,
      totalForceN: 0,
      bumpStopActive: false,
      atExtensionLimit: false,
      atCompressionLimit: false,
      mountPositionWorldM: { x: 0, y: 0, z: 0 },
      strutUpDirWorld: { x: 0, y: 0, z: 1 },
      staticRideHeightErrorM: 0,
      travelUtilization: 0,
    };

    const len = s.restLengthM - 0.06;
    unit.evaluateInto(state, true, len, +0.4); // compressing
    assert.ok(state.dampingForceN > 0);
    assert.ok(Math.abs(state.dampingForceN - s.bumpDampingNSM * 0.4) < 1e-9);

    unit.evaluateInto(state, true, len, -0.4); // rebounding
    assert.ok(state.dampingForceN < 0);
    assert.ok(Math.abs(state.dampingForceN + s.reboundDampingNSM * 0.4) < 1e-9);
  });

  it('10. suspension travel limits clamp length within [minLength, maxLength]', () => {
    const cfg = createKx01VehicleConfig();
    const s = cfg.wheels[0].suspension;
    const unit = new SuspensionUnit(s);
    const state = {
      restLengthM: 0,
      currentLengthM: 0,
      compressionM: 0,
      compressionRatio: 0,
      velocityMS: 0,
      springForceN: 0,
      dampingForceN: 0,
      bumpStopForceN: 0,
      totalForceN: 0,
      bumpStopActive: false,
      atExtensionLimit: false,
      atCompressionLimit: false,
      mountPositionWorldM: { x: 0, y: 0, z: 0 },
      strutUpDirWorld: { x: 0, y: 0, z: 1 },
      staticRideHeightErrorM: 0,
      travelUtilization: 0,
    };

    unit.evaluateInto(state, true, 0.05, 0.5); // far below minLength
    assert.equal(state.currentLengthM, unit.minLengthM);
    assert.equal(state.atCompressionLimit, true);

    unit.evaluateInto(state, true, 1.5, -0.2); // beyond maxLength
    assert.equal(state.currentLengthM, unit.maxLengthM);
    assert.equal(state.atExtensionLimit, true);
    assert.ok(state.totalForceN >= 0);
  });

  it('11. progressive bump stop activates near maximum compression', () => {
    const cfg = createKx01VehicleConfig();
    const s = cfg.wheels[0].suspension;
    const unit = new SuspensionUnit(s);
    const state = {
      restLengthM: 0,
      currentLengthM: 0,
      compressionM: 0,
      compressionRatio: 0,
      velocityMS: 0,
      springForceN: 0,
      dampingForceN: 0,
      bumpStopForceN: 0,
      totalForceN: 0,
      bumpStopActive: false,
      atExtensionLimit: false,
      atCompressionLimit: false,
      mountPositionWorldM: { x: 0, y: 0, z: 0 },
      strutUpDirWorld: { x: 0, y: 0, z: 1 },
      staticRideHeightErrorM: 0,
      travelUtilization: 0,
    };

    // Slightly past bump-stop threshold
    unit.evaluateInto(state, true, s.restLengthM - s.maxCompressionM * 0.85, 0.1);
    assert.equal(state.bumpStopActive, true);
    assert.ok(state.bumpStopForceN > 0);
    assert.ok(state.totalForceN > state.springForceN + state.dampingForceN);
  });

  it('12. unequal wheel loading generates physical chassis roll/pitch moments', () => {
    const cfg = createKx01VehicleConfig();
    const vehicle = new VehicleDynamicsSystem(cfg);
    // Tilt chassis left side down (negative roll around +X in ISO 8855)
    vehicle.state.body.orientation.x = -0.05;
    const len = Math.hypot(vehicle.state.body.orientation.x, vehicle.state.body.orientation.w);
    vehicle.state.body.orientation.x /= len;
    vehicle.state.body.orientation.w /= len;

    vehicle.step({
      steerInput: 0,
      brakeInput: 0,
      handbrakeInput: 0,
      perDrivenWheelTorqueNm: 0,
      dtS: DEFAULT_FIXED_DT_S,
    });

    // Left wheels compressed more than right wheels -> higher left normal load & positive restoring roll torque
    assert.ok(vehicle.state.diagnostics.leftSideNormalLoadN > vehicle.state.diagnostics.rightSideNormalLoadN);
    assert.ok(vehicle.state.body.totalTorqueWorldNm.x > 0);
  });
});
