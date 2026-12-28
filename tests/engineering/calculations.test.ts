import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  KX01_REFERENCE_ENGINE,
  calculateAngularVelocityFromRpm,
  calculateCentreOfMass,
  calculateClearanceVolumeFromCR,
  calculateCompressionRatio,
  calculateCylinderDisplacement,
  calculateCylinderRotationalInertia,
  calculateEngineDisplacement,
  calculateInstantaneousPistonPosition,
  calculateInstantaneousPistonVelocity,
  calculateMeanPistonSpeed,
  calculateMechanicalEfficiency,
  calculatePowerFromTorqueAndRpm,
  calculatePowerWatts,
  calculateRpmFromAngularVelocity,
  calculateStaticCornerLoads,
  calculateTorqueFromPowerAndRpm,
  calculateTotalMass,
  m3ToCc,
  mmToMetres,
} from '../../src/engineering/index';

const near = (actual: number, expected: number, tol = 1e-6) => {
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `Expected ${actual} to be within ${tol} of ${expected} (diff=${Math.abs(actual - expected)})`,
  );
};

describe('Mechanical Calculations (SI)', () => {
  it('computes exact KX-01 engine displacement (86×86 mm I4 ≈ 1998.23 cc)', () => {
    const bore = mmToMetres(86.0);
    const stroke = mmToMetres(86.0);
    const vdM3 = calculateEngineDisplacement(bore, stroke, 4);
    const expectedM3 = (Math.PI / 4) * bore * bore * stroke * 4;
    near(vdM3, expectedM3, 1e-12);
    near(m3ToCc(vdM3), 1998.228857, 1e-5);
  });

  it('computes compression ratio and clearance volume round-trip', () => {
    const cylVd = calculateCylinderDisplacement(
      KX01_REFERENCE_ENGINE.kinematics.boreM.value,
      KX01_REFERENCE_ENGINE.kinematics.strokeM.value,
    );
    const cr = calculateCompressionRatio(
      cylVd,
      KX01_REFERENCE_ENGINE.kinematics.clearanceVolumePerCylM3.value,
    );
    near(cr, 11.0, 1e-9);
    const vc = calculateClearanceVolumeFromCR(cylVd, 11.0);
    near(vc, KX01_REFERENCE_ENGINE.kinematics.clearanceVolumePerCylM3.value, 1e-12);
  });

  it('computes mean piston speed accurately (Up = 2 * stroke * RPM / 60)', () => {
    const stroke = mmToMetres(86.0);
    const up = calculateMeanPistonSpeed(stroke, 7400);
    near(up, (2 * 0.086 * 7400) / 60, 1e-9);
    near(up, 21.213333, 1e-4);
  });

  it('computes angular velocity, torque, and power P = T * ω consistently', () => {
    const omega = calculateAngularVelocityFromRpm(6000);
    near(omega, 200 * Math.PI, 1e-9);
    near(calculateRpmFromAngularVelocity(omega), 6000, 1e-9);

    const p = calculatePowerWatts(200, omega);
    near(p, calculatePowerFromTorqueAndRpm(200, 6000), 1e-6);
    near(calculateTorqueFromPowerAndRpm(p, 6000), 200, 1e-9);
  });

  it('computes mechanical efficiency and rejects impossible >100% values', () => {
    near(calculateMechanicalEfficiency(85_000, 100_000), 0.85, 1e-9);
    assert.throws(() => calculateMechanicalEfficiency(105_000, 100_000), RangeError);
  });

  it('verifies exact slider-crank piston position & velocity at TDC and BDC', () => {
    const r = 0.043; // half of 86 mm stroke
    const L = 0.145;
    const omega = calculateAngularVelocityFromRpm(3000);

    // TDC (θ = 0): position = 0, velocity = 0
    near(calculateInstantaneousPistonPosition(0, r, L), 0, 1e-12);
    near(calculateInstantaneousPistonVelocity(0, omega, r, L), 0, 1e-12);

    // BDC (θ = π): position = 2r (full stroke), velocity = 0
    near(calculateInstantaneousPistonPosition(Math.PI, r, L), 2 * r, 1e-12);
    near(calculateInstantaneousPistonVelocity(Math.PI, omega, r, L), 0, 1e-9);
  });

  it('computes cylinder rotational inertia (I = 0.5 * m * r²)', () => {
    near(calculateCylinderRotationalInertia(8, 0.15), 0.5 * 8 * 0.0225, 1e-12);
  });

  it('computes total mass, centre of mass, and static corner loads', () => {
    const entries = [
      { id: 'front', massKg: 500, position: { x: 1.0, y: 0, z: 0.5 } },
      { id: 'rear', massKg: 500, position: { x: -1.0, y: 0, z: 0.5 } },
    ];
    near(calculateTotalMass(entries), 1000, 1e-9);
    const com = calculateCentreOfMass(entries);
    near(com.x, 0, 1e-9);
    near(com.z, 0.5, 1e-9);

    const loads = calculateStaticCornerLoads(1000, com, 1.25, -1.25, 1.6);
    near(loads.frontRatio, 0.5, 1e-9);
    near(loads.frontLeftN + loads.frontRightN + loads.rearLeftN + loads.rearRightN, 1000 * 9.80665, 1e-6);
  });

  it('rejects invalid edge-case inputs', () => {
    assert.throws(() => calculateEngineDisplacement(0, 0.086, 4), RangeError);
    assert.throws(() => calculateEngineDisplacement(0.086, 0.086, 2.5), RangeError);
    assert.throws(() => calculateClearanceVolumeFromCR(0.0005, 1.0), RangeError);
    assert.throws(() => calculateInstantaneousPistonPosition(0, 0.05, 0.04), RangeError);
    assert.throws(() => calculateCentreOfMass([]), RangeError);
  });
});
