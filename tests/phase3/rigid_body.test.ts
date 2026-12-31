import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_FIXED_DT_S,
  ForceAccumulator,
  RigidBodyIntegrator,
  bodyPointToWorldInto,
  bodyToWorldDirInto,
  createRigidBodyState,
  quatFromEulerZYX,
  quatLength,
  vec3,
  worldPointToBodyInto,
  worldToBodyDirInto,
} from '../../src/simulation/index';

describe('Phase 3 — Rigid-Body Dynamics (Tests 1–6)', () => {
  it('1. keeps stationary body stationary with zero forces and zero torques', () => {
    const body = createRigidBodyState({
      massKg: 1200,
      inertia: { ixxKgM2: 450, iyyKgM2: 1800, izzKgM2: 2000 },
      positionWorldM: vec3(1.5, -2.0, 0.52),
    });
    const integrator = new RigidBodyIntegrator();
    for (let i = 0; i < 240; i += 1) {
      integrator.integrate(body, vec3(0, 0, 0), vec3(0, 0, 0), DEFAULT_FIXED_DT_S);
    }
    assert.equal(body.positionWorldM.x, 1.5);
    assert.equal(body.positionWorldM.y, -2.0);
    assert.equal(body.positionWorldM.z, 0.52);
    assert.equal(body.linearVelocityWorldMS.x, 0);
    assert.equal(body.angularVelocityWorldRadS.z, 0);
    assert.equal(body.orientation.w, 1);
  });

  it('2. constant force produces exact Newtonian acceleration a = F / m', () => {
    const body = createRigidBodyState({
      massKg: 1000,
      inertia: { ixxKgM2: 400, iyyKgM2: 1500, izzKgM2: 1600 },
    });
    const integrator = new RigidBodyIntegrator();
    const force = vec3(2500, 0, 0); // expected ax = 2.5 m/s²
    const steps = 120; // 1.0 s
    for (let i = 0; i < steps; i += 1) {
      integrator.integrate(body, force, vec3(0, 0, 0), DEFAULT_FIXED_DT_S);
    }
    assert.ok(Math.abs(body.linearAccelerationWorldMS2.x - 2.5) < 1e-12);
    assert.ok(Math.abs(body.linearVelocityWorldMS.x - 2.5) < 1e-9);
    // Semi-implicit Euler position over N steps: 0.5*a*t^2 + 0.5*a*dt*t
    const expectedX = 0.5 * 2.5 * 1.0 + 0.5 * 2.5 * DEFAULT_FIXED_DT_S;
    assert.ok(Math.abs(body.positionWorldM.x - expectedX) < 1e-9);
  });

  it('3. applied torque produces expected angular acceleration α = τ / I', () => {
    const body = createRigidBodyState({
      massKg: 1200,
      inertia: { ixxKgM2: 400, iyyKgM2: 1600, izzKgM2: 2000 },
    });
    const integrator = new RigidBodyIntegrator();
    const torque = vec3(0, 0, 1000); // expected α_z = 0.5 rad/s²
    for (let i = 0; i < 120; i += 1) {
      integrator.integrate(body, vec3(0, 0, 0), torque, DEFAULT_FIXED_DT_S);
    }
    assert.ok(Math.abs(body.angularAccelerationWorldRadS2.z - 0.5) < 1e-12);
    assert.ok(Math.abs(body.angularVelocityWorldRadS.z - 0.5) < 1e-9);
  });

  it('4. quaternion remains unit-normalized across sustained multi-axis rotation', () => {
    const body = createRigidBodyState({
      massKg: 1200,
      inertia: { ixxKgM2: 450, iyyKgM2: 1900, izzKgM2: 2100 },
      angularVelocityWorldRadS: vec3(1.2, -0.7, 2.3),
    });
    const integrator = new RigidBodyIntegrator();
    const acc = new ForceAccumulator();
    for (let i = 0; i < 600; i += 1) {
      acc.clear();
      acc.addTorqueWorld(Math.sin(i * 0.05) * 400, Math.cos(i * 0.03) * 350, 220);
      integrator.integrate(body, acc.forceWorld, acc.torqueWorld, DEFAULT_FIXED_DT_S);
      const norm = quatLength(body.orientation);
      assert.ok(Math.abs(norm - 1.0) < 1e-9, `Quaternion drifted from unit norm: ${norm}`);
    }
  });

  it('5. body/world coordinate transformations are invertible and match ISO 8855 signs', () => {
    const q = quatFromEulerZYX(0.15, -0.08, Math.PI / 2); // +90° yaw: +X forward -> +Y world
    const bodyPos = vec3(10, -4, 0.6);
    const localPoint = vec3(2.0, 0.5, -0.2);
    const worldPoint = vec3();
    const backToLocal = vec3();

    bodyPointToWorldInto(worldPoint, bodyPos, q, localPoint);
    worldPointToBodyInto(backToLocal, bodyPos, q, worldPoint);

    assert.ok(Math.abs(backToLocal.x - localPoint.x) < 1e-12);
    assert.ok(Math.abs(backToLocal.y - localPoint.y) < 1e-12);
    assert.ok(Math.abs(backToLocal.z - localPoint.z) < 1e-12);

    // Pure +90° yaw check: body forward (+1, 0, 0) maps to world left (0, +1, 0)
    const yawLeft90 = quatFromEulerZYX(0, 0, Math.PI / 2);
    const fwdWorld = bodyToWorldDirInto(vec3(), yawLeft90, vec3(1, 0, 0));
    assert.ok(Math.abs(fwdWorld.x) < 1e-12);
    assert.ok(Math.abs(fwdWorld.y - 1) < 1e-12);
    const backFwd = worldToBodyDirInto(vec3(), yawLeft90, fwdWorld);
    assert.ok(Math.abs(backFwd.x - 1) < 1e-12);
  });

  it('6. rejects invalid mass and physically impossible inertia configurations', () => {
    assert.throws(() =>
      createRigidBodyState({ massKg: 0, inertia: { ixxKgM2: 400, iyyKgM2: 1500, izzKgM2: 1600 } }),
    );
    assert.throws(() =>
      createRigidBodyState({ massKg: -500, inertia: { ixxKgM2: 400, iyyKgM2: 1500, izzKgM2: 1600 } }),
    );
    assert.throws(() =>
      createRigidBodyState({ massKg: 1000, inertia: { ixxKgM2: Number.NaN, iyyKgM2: 1500, izzKgM2: 1600 } }),
    );
    // Violates triangle inequality: Ixx + Iyy < Izz
    assert.throws(() =>
      createRigidBodyState({ massKg: 1000, inertia: { ixxKgM2: 100, iyyKgM2: 100, izzKgM2: 500 } }),
    );
  });
});
