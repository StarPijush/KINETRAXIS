import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  StructuralRigidBodyBridge,
  StructuralSolver,
  buildKX01StructuralChassis,
  type CollisionPairEvent,
} from '../../src/simulation/index';
import { quatFromEulerZYX, vec3 } from '../../src/simulation/dynamics/CoordinateTransforms';
import { createRigidBodyState } from '../../src/simulation/dynamics/RigidBody';

const DT = 1 / 120;

describe('Phase 5.2.4 — Rigid-Body Integration Bridge', () => {
  it('defaults to rigid_body mode (zero-cost no-op) and synchronizes ISO 8855 transforms accurately', () => {
    const chassis = buildKX01StructuralChassis({ pinAxleMounts: false });
    const solver = new StructuralSolver(chassis.graph);
    const bridge = new StructuralRigidBodyBridge(solver); // default = 'rigid_body'
    assert.equal(bridge.mode, 'rigid_body');

    const rb = createRigidBodyState({
      massKg: 1280,
      inertia: { ixxKgM2: 460, iyyKgM2: 1950, izzKgM2: 2120 },
      positionWorldM: vec3(10, -4, 0.51),
      orientation: quatFromEulerZYX(0, 0, Math.PI / 2), // +90 deg yaw: local +X -> world +Y
    });
    bridge.initializeFromRigidBody(rb);

    // Local front point (+2.09, 0, 0) maps to world (10, -4 + 2.09, 0.51)
    const worldNose = bridge.nodeLocalToWorld(vec3(2.09, 0, 0));
    assert.ok(Math.abs(worldNose.x - 10) < 1e-6);
    assert.ok(Math.abs(worldNose.y - (-4 + 2.09)) < 1e-6);
    assert.ok(Math.abs(worldNose.z - 0.51) < 1e-6);

    const roundTrip = bridge.worldPointToNodeLocal(worldNose);
    assert.ok(Math.abs(roundTrip.x - 2.09) < 1e-6);
    assert.ok(Math.abs(roundTrip.y) < 1e-6);

    // In rigid_body mode, step() must NOT disturb structural nodes
    bridge.step(DT, rb);
    assert.equal(solver.getDiagnostics().maxNodeDisplacementM, 0);
  });

  it('conserves linear momentum & torque when transferring world collision impulses and ignores ground_plane events', () => {
    const chassis = buildKX01StructuralChassis({ pinAxleMounts: false });
    const solver = new StructuralSolver(chassis.graph, { substeps: 2, constraintIterations: 8 });
    const bridge = new StructuralRigidBodyBridge(solver, 'hybrid_test');

    const rb = createRigidBodyState({
      massKg: 1280,
      inertia: { ixxKgM2: 460, iyyKgM2: 1950, izzKgM2: 2120 },
      positionWorldM: vec3(0, 0, 0.51),
    });
    bridge.initializeFromRigidBody(rb);

    const worldImpulse = vec3(-2400, 0, 0);
    const res = bridge.transferWorldImpulse(vec3(2.09, 0.4, 0.51), worldImpulse, 4, 1.5);
    assert.ok(res.affectedNodeCount >= 1 && res.affectedNodeCount <= 4);
    assert.ok(Math.abs(res.transferredImpulseLocalNS.x - (-2400)) < 1e-6, 'Linear momentum impulse must be conserved exactly');
    assert.ok(res.torqueAboutComLocalNm.z > 500, 'Offset impact (+Y, -X impulse) must yield positive yaw torque about CoM');

    // Ground plane event must be ignored to prevent duplicate road reaction forces
    const events: CollisionPairEvent[] = [
      {
        bodyAId: 'ground_plane',
        bodyBId: 'vehicle_KX-01',
        pointWorldM: vec3(0, 0, 0),
        normalWorld: vec3(0, 0, 1),
        penetrationM: 0.01,
        normalImpulseNS: 5000,
        frictionImpulseNS: 200,
      },
      {
        bodyAId: 'front_wall',
        bodyBId: 'vehicle_KX-01',
        pointWorldM: vec3(2.09, 0, 0.51),
        normalWorld: vec3(-1, 0, 0), // A->B pushes vehicle backward (-X)
        penetrationM: 0.02,
        normalImpulseNS: 1800,
        frictionImpulseNS: 0,
      },
    ];
    const count = bridge.transferCollisionEvents(events, 'vehicle_KX-01');
    assert.equal(count, 1, 'Only non-ground wall event must be transferred');

    // Step hybrid_test cleanly -> structural nose deforms backward without NaN/Inf
    for (let i = 0; i < 30; i += 1) {
      bridge.step(DT, rb);
    }
    assert.equal(solver.getDiagnostics().nonFiniteGuards, 0);
    assert.ok(solver.getDiagnostics().maxNodeDisplacementM > 0.005);
  });
});
