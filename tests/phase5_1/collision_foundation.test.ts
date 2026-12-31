import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  BroadPhaseSAP,
  COLLISION_LAYER_DYNAMIC_BODY,
  COLLISION_LAYER_GROUND,
  COLLISION_LAYER_STATIC_OBSTACLE,
  CollisionWorld,
  DEFAULT_CONTACT_MATERIALS,
  VehicleCollisionAdapter,
  combineContactMaterials,
  createAABBFromMinMax,
  createAABBShape,
  createCollisionBody,
  createOBBShape,
  createPlaneFromPointNormal,
  createPlaneShape,
  createSphereShape,
  runNarrowPhase,
  solveContacts,
  updateBodyWorldData,
  validateContactMaterial,
  type CollisionBody,
  type ContactRecord,
} from '../../src/simulation/index';
import {
  dotVec3,
  lengthVec3,
  quatFromEulerZYX,
  vec3,
} from '../../src/simulation/dynamics/CoordinateTransforms';
import { createDefaultSimulationConfig } from '../../src/simulation/core/SimulationConfig';
import { SimulationWorld } from '../../src/simulation/runtime/SimulationWorld';
import { createKx01VehicleConfig } from '../../src/simulation/vehicle/VehicleConfig';
import { getEngineArchitecture } from '../../src/engine/architecture/engineArchitectures';
import { buildDefaultEngineConfig } from '../../src/engine/library/EngineLibraryTypes';
import {
  compileWorkshopDrivetrainProfile,
  compileWorkshopEngineProfile,
} from '../../src/engine/performance/EnginePerformanceBridge';

const DT = 1 / 120;

function makePairContacts(bodyA: CollisionBody, bodyB: CollisionBody, tol?: number): ContactRecord[] {
  // Canonicalize order so normalWorld strictly points bodyA.id -> bodyB.id
  const bodies = bodyA.id < bodyB.id ? [bodyA, bodyB] : [bodyB, bodyA];
  updateBodyWorldData(bodies[0]);
  updateBodyWorldData(bodies[1]);
  const contacts: ContactRecord[] = [];
  runNarrowPhase(
    bodies,
    [{ bodyAIndex: 0, bodyBIndex: 1, bodyAId: bodies[0].id, bodyBId: bodies[1].id }],
    contacts,
    tol !== undefined ? { toleranceM: tol } : undefined,
  );
  return contacts;
}

function makeSimulationWorld(collisionWorld?: CollisionWorld): SimulationWorld {
  const arch = getEngineArchitecture('I4');
  const eCfg = buildDefaultEngineConfig(arch);
  const { profile: engineProfile } = compileWorkshopEngineProfile(eCfg, arch, {
    id: 'kx01_p51_i4',
    name: 'KX-01 P5.1 I4',
  });
  const drivetrainProfile = compileWorkshopDrivetrainProfile(eCfg, engineProfile);
  const vehicleConfig = createKx01VehicleConfig();
  const simConfig = createDefaultSimulationConfig({ fixedHz: 120, snapshotEveryTicks: 2 });
  return new SimulationWorld(engineProfile, drivetrainProfile, simConfig, vehicleConfig, undefined, collisionWorld);
}

describe('Phase 5.1 — Collision Geometry & Materials', () => {
  it('validates primitive shapes and rejects invalid dimensions/normals', () => {
    const sphere = createSphereShape(0.5);
    assert.equal(sphere.type, 'sphere');
    assert.equal(sphere.radiusM, 0.5);
    assert.throws(() => createSphereShape(0), RangeError);
    assert.throws(() => createSphereShape(-1), RangeError);
    assert.throws(() => createSphereShape(Number.NaN), RangeError);

    const aabb = createAABBShape(vec3(1, 2, 3));
    assert.equal(aabb.type, 'aabb');
    assert.throws(() => createAABBShape(vec3(1, 0, 1)), RangeError);
    assert.throws(() => createAABBFromMinMax(vec3(2, 0, 0), vec3(1, 1, 1)), RangeError);

    const obb = createOBBShape(vec3(1, 0.5, 0.4), vec3(0, 0, 0.2), quatFromEulerZYX(0, 0, Math.PI / 4));
    assert.equal(obb.type, 'obb');
    assert.throws(() => createOBBShape(vec3(-1, 1, 1)), RangeError);

    // Plane normal must be automatically normalized
    const plane = createPlaneShape(vec3(0, 0, 5), 2);
    assert.ok(Math.abs(lengthVec3(plane.normal) - 1) < 1e-12);
    assert.equal(plane.normal.z, 1);
    assert.throws(() => createPlaneShape(vec3(0, 0, 0), 0), RangeError);

    const planeFromPt = createPlaneFromPointNormal(vec3(10, -4, 3), vec3(0, 0, 2));
    assert.ok(Math.abs(planeFromPt.distanceM - 3) < 1e-12);
  });

  it('computes tight rotated OBB world AABB in ISO 8855 coordinates', () => {
    const body = createCollisionBody({
      id: 'rot_obb',
      mobility: 'dynamic',
      shape: createOBBShape(vec3(2, 1, 0.5)),
      positionWorldM: vec3(10, 5, 2),
      orientation: quatFromEulerZYX(0, 0, Math.PI / 2), // +90 deg yaw: local X -> world +Y
      massKg: 100,
    });
    updateBodyWorldData(body);
    // After 90 deg yaw around +Z, X half-extent becomes ~1 and Y half-extent becomes ~2
    assert.ok(Math.abs((body.world.worldAabb.max.x - body.world.worldAabb.min.x) - 2) < 1e-6);
    assert.ok(Math.abs((body.world.worldAabb.max.y - body.world.worldAabb.min.y) - 4) < 1e-6);
    assert.ok(Math.abs((body.world.worldAabb.max.z - body.world.worldAabb.min.z) - 1) < 1e-6);
  });

  it('validates and symmetrically combines contact materials', () => {
    assert.throws(
      () => validateContactMaterial({ id: 'bad', restitution: 1.5, staticFriction: 0.5, dynamicFriction: 0.3 }),
      RangeError,
    );
    assert.throws(
      () => validateContactMaterial({ id: 'bad2', restitution: 0.2, staticFriction: 0.3, dynamicFriction: 0.5 }),
      RangeError,
    );
    const ab = combineContactMaterials(DEFAULT_CONTACT_MATERIALS.metal, DEFAULT_CONTACT_MATERIALS.concrete);
    const ba = combineContactMaterials(DEFAULT_CONTACT_MATERIALS.concrete, DEFAULT_CONTACT_MATERIALS.metal);
    assert.deepEqual(ab, ba);
    assert.equal(ab.restitution, Math.min(DEFAULT_CONTACT_MATERIALS.metal.restitution, DEFAULT_CONTACT_MATERIALS.concrete.restitution));
    assert.ok(ab.dynamicFriction <= ab.staticFriction);
  });
});

describe('Phase 5.1 — Broad-Phase Sweep-and-Prune', () => {
  it('excludes separated and static-static pairs, emits zero duplicates, and is deterministic across insertion order', () => {
    const a = createCollisionBody({ id: 'b_dyn_1', mobility: 'dynamic', shape: createSphereShape(1), positionWorldM: vec3(0, 0, 1) });
    const b = createCollisionBody({ id: 'a_dyn_2', mobility: 'dynamic', shape: createSphereShape(1), positionWorldM: vec3(1.5, 0, 1) });
    const c = createCollisionBody({ id: 'c_dyn_far', mobility: 'dynamic', shape: createSphereShape(1), positionWorldM: vec3(20, 0, 1) });
    const s1 = createCollisionBody({ id: 's_1', mobility: 'static', shape: createAABBShape(vec3(2, 2, 2)), positionWorldM: vec3(0, 0, 1) });
    const s2 = createCollisionBody({ id: 's_2', mobility: 'static', shape: createAABBShape(vec3(2, 2, 2)), positionWorldM: vec3(0.5, 0, 1) });

    const sap = new BroadPhaseSAP();
    const list1 = [a, b, c, s1, s2];
    const list2 = [s2, c, b, s1, a];
    list1.forEach(updateBodyWorldData);

    const cand1 = sap.computeCandidates(list1).map((p) => `${p.bodyAId}|${p.bodyBId}`);
    const cand2 = sap.computeCandidates(list2).map((p) => `${p.bodyAId}|${p.bodyBId}`);

    assert.deepEqual(cand1, cand2);
    assert.equal(new Set(cand1).size, cand1.length, 'No duplicate candidate pairs');
    assert.ok(!cand1.includes('s_1|s_2'), 'Static-static pair must be skipped');
    assert.ok(!cand1.some((k) => k.includes('c_dyn_far')), 'Separated far body must be culled');
    assert.ok(cand1.includes('a_dyn_2|b_dyn_1'), 'Canonical idA < idB ordering required');
  });

  it('respects collision layer masks and updates cleanly after body removal', () => {
    const world = new CollisionWorld();
    world.addBody(
      createCollisionBody({
        id: 'masked_a',
        mobility: 'dynamic',
        shape: createSphereShape(1),
        positionWorldM: vec3(0, 0, 1),
        layer: COLLISION_LAYER_DYNAMIC_BODY,
        mask: COLLISION_LAYER_STATIC_OBSTACLE, // ignores other dynamic bodies
      }),
    );
    world.addBody(
      createCollisionBody({
        id: 'masked_b',
        mobility: 'dynamic',
        shape: createSphereShape(1),
        positionWorldM: vec3(0.2, 0, 1),
        layer: COLLISION_LAYER_DYNAMIC_BODY,
        mask: COLLISION_LAYER_DYNAMIC_BODY,
      }),
    );
    world.stepCollisionOnly();
    assert.equal(world.getDiagnostics().broadPhaseCandidates, 0);
    assert.equal(world.removeBody('masked_a'), true);
    assert.equal(world.getBodyCount(), 1);
  });
});

describe('Phase 5.1 — Narrow-Phase Exact Pairs (Normal A -> B)', () => {
  it('1. Sphere–Sphere: separated, touching, shallow, deep, coincident fallback', () => {
    const a = createCollisionBody({ id: 'a', mobility: 'dynamic', shape: createSphereShape(1), positionWorldM: vec3(0, 0, 0) });
    const b = createCollisionBody({ id: 'b', mobility: 'dynamic', shape: createSphereShape(1), positionWorldM: vec3(3, 0, 0) });
    assert.equal(makePairContacts(a, b).length, 0);

    b.positionWorldM = vec3(2, 0, 0);
    const touch = makePairContacts(a, b);
    assert.equal(touch.length, 1);
    assert.ok(touch[0].normalWorld.x > 0.99, 'Normal must point A -> B (+X)');
    assert.ok(touch[0].penetrationM < 1e-4);

    b.positionWorldM = vec3(1.9, 0, 0);
    const shallow = makePairContacts(a, b);
    assert.equal(shallow.length, 1);
    assert.ok(Math.abs(shallow[0].penetrationM - 0.1) < 1e-6);

    b.positionWorldM = vec3(0, 0, 0);
    const coincident = makePairContacts(a, b);
    assert.equal(coincident.length, 1);
    assert.ok(Math.abs(lengthVec3(coincident[0].normalWorld) - 1) < 1e-6);
  });

  it('2. Sphere–Plane: handles both (Plane, Sphere) and (Sphere, Plane) A -> B signs', () => {
    // Case A = plane, B = sphere
    const planeA = createCollisionBody({ id: 'a_plane', shape: createPlaneShape(vec3(0, 0, 1), 0), layer: COLLISION_LAYER_GROUND });
    const sphB = createCollisionBody({ id: 'b_sphere', mobility: 'dynamic', shape: createSphereShape(0.5), positionWorldM: vec3(0, 0, 0.4) });
    const c1 = makePairContacts(planeA, sphB);
    assert.equal(c1.length, 1);
    assert.ok(c1[0].normalWorld.z > 0.99, 'Plane->Sphere normal must be +Z');
    assert.ok(Math.abs(c1[0].penetrationM - 0.1) < 1e-6);

    // Case A = sphere, B = plane
    const sphA = createCollisionBody({ id: 'a_sphere', mobility: 'dynamic', shape: createSphereShape(0.5), positionWorldM: vec3(0, 0, 0.4) });
    const planeB = createCollisionBody({ id: 'b_plane', shape: createPlaneShape(vec3(0, 0, 1), 0), layer: COLLISION_LAYER_GROUND });
    const c2 = makePairContacts(sphA, planeB);
    assert.equal(c2.length, 1);
    assert.ok(c2[0].normalWorld.z < -0.99, 'Sphere->Plane normal must be -Z');
    assert.ok(Math.abs(c2[0].penetrationM - 0.1) < 1e-6);
  });

  it('3. AABB–AABB: separated, shallow, axis normal A -> B', () => {
    const a = createCollisionBody({ id: 'a', mobility: 'dynamic', shape: createAABBShape(vec3(1, 1, 1)), positionWorldM: vec3(0, 0, 0) });
    const b = createCollisionBody({ id: 'b', mobility: 'dynamic', shape: createAABBShape(vec3(1, 1, 1)), positionWorldM: vec3(2.5, 0, 0) });
    assert.equal(makePairContacts(a, b).length, 0);

    b.positionWorldM = vec3(1.8, 0.1, 0);
    const c = makePairContacts(a, b);
    assert.equal(c.length, 1);
    assert.ok(c[0].normalWorld.x > 0.99, 'Normal must point A -> B (+X)');
    assert.ok(Math.abs(c[0].penetrationM - 0.2) < 1e-6);
  });

  it('4. OBB–OBB: rotated face & edge contact, separating axis rejection, normal A -> B', () => {
    const a = createCollisionBody({
      id: 'a',
      mobility: 'dynamic',
      shape: createOBBShape(vec3(1, 1, 1)),
      positionWorldM: vec3(0, 0, 0),
      orientation: quatFromEulerZYX(0, 0, Math.PI / 4),
    });
    const b = createCollisionBody({
      id: 'b',
      mobility: 'dynamic',
      shape: createOBBShape(vec3(1, 1, 1)),
      positionWorldM: vec3(3.0, 0, 0),
      orientation: quatFromEulerZYX(0, 0, Math.PI / 6),
    });
    assert.equal(makePairContacts(a, b).length, 0);

    b.positionWorldM = vec3(2.0, 0, 0);
    const c = makePairContacts(a, b);
    assert.ok(c.length >= 1, 'Rotated overlapping OBBs must generate contact(s)');
    for (const rec of c) {
      assert.ok(dotVec3(rec.normalWorld, vec3(1, 0, 0)) > 0.3, 'Normal must point generally A -> B');
      assert.ok(Math.abs(lengthVec3(rec.normalWorld) - 1) < 1e-6);
    }
  });

  it('5. Sphere–AABB: outside closest point and deep center-inside-AABB fallback', () => {
    const sph = createCollisionBody({ id: 'a_sph', mobility: 'dynamic', shape: createSphereShape(0.5), positionWorldM: vec3(-1.3, 0, 0) });
    const box = createCollisionBody({ id: 'b_box', mobility: 'static', shape: createAABBShape(vec3(1, 1, 1)), positionWorldM: vec3(0, 0, 0) });
    const outside = makePairContacts(sph, box);
    assert.equal(outside.length, 1);
    assert.ok(outside[0].normalWorld.x > 0.99, 'Sphere->AABB normal points +X');
    assert.ok(Math.abs(outside[0].penetrationM - 0.2) < 1e-6);

    // Center strictly inside AABB
    sph.positionWorldM = vec3(-0.7, 0, 0);
    const inside = makePairContacts(sph, box);
    assert.equal(inside.length, 1);
    assert.ok(inside[0].penetrationM > 0.5);
    assert.ok(Math.abs(lengthVec3(inside[0].normalWorld) - 1) < 1e-6);
  });

  it('6. Sphere–OBB: rotated box frame transform check', () => {
    const obb = createCollisionBody({
      id: 'a_obb',
      mobility: 'static',
      shape: createOBBShape(vec3(2, 0.5, 1)),
      positionWorldM: vec3(0, 0, 0),
      orientation: quatFromEulerZYX(0, 0, Math.PI / 2), // local X along world +Y
    });
    // Sphere at y = 2.3 (box reaches y = 2.0) -> overlaps by 0.2 with r = 0.5
    const sph = createCollisionBody({
      id: 'b_sph',
      mobility: 'dynamic',
      shape: createSphereShape(0.5),
      positionWorldM: vec3(0, 2.3, 0),
    });
    const c = makePairContacts(obb, sph);
    assert.equal(c.length, 1);
    assert.ok(c[0].normalWorld.y > 0.99, 'OBB->Sphere normal must be +Y');
    assert.ok(Math.abs(c[0].penetrationM - 0.2) < 1e-6);
  });

  it('7. OBB–Plane: multi-point corner manifold and tilted single-corner contact', () => {
    const plane = createCollisionBody({ id: 'a_plane', shape: createPlaneShape(vec3(0, 0, 1), 0), layer: COLLISION_LAYER_GROUND });
    const box = createCollisionBody({
      id: 'b_box',
      mobility: 'dynamic',
      shape: createOBBShape(vec3(1, 0.5, 0.5)),
      positionWorldM: vec3(0, 0, 0.45),
    });
    const flatContacts = makePairContacts(plane, box);
    assert.equal(flatContacts.length, 4, 'All 4 bottom corners must emit contacts');
    for (const fc of flatContacts) {
      assert.ok(fc.normalWorld.z > 0.99);
      assert.ok(Math.abs(fc.penetrationM - 0.05) < 1e-6);
    }

    // Tilt 30 deg around Y so one edge dips cleanly
    box.orientation = quatFromEulerZYX(0, Math.PI / 6, 0);
    box.positionWorldM = vec3(0, 0, 0.85);
    const tilted = makePairContacts(plane, box);
    assert.equal(tilted.length, 2, 'Two bottom front corners should touch when pitched');
  });
});

describe('Phase 5.1 — Impulse Solver, Friction & Stability', () => {
  it('keeps static obstacles immovable and eliminates inward closing velocity with restitution threshold', () => {
    // High-speed impact above threshold -> bounces with combined restitution
    const wall = createCollisionBody({ id: 'a_wall', mobility: 'static', shape: createAABBShape(vec3(1, 5, 5)), positionWorldM: vec3(0, 0, 0), material: DEFAULT_CONTACT_MATERIALS.concrete });
    const ball = createCollisionBody({ id: 'b_ball', mobility: 'dynamic', shape: createSphereShape(0.5), positionWorldM: vec3(1.45, 0, 0), linearVelocityWorldMS: vec3(-10, 0, 0), massKg: 10, material: DEFAULT_CONTACT_MATERIALS.rubber });
    const contacts = makePairContacts(wall, ball);
    solveContacts([wall, ball], contacts, {
      solverIterations: 6,
      restitutionThresholdMS: 0.8,
      penetrationSlopM: 0.005,
      positionCorrectionPercent: 0.35,
      maxPositionCorrectionPerStepM: 0.05,
      deepPenetrationThresholdM: 0.05,
    });
    assert.equal(wall.linearVelocityWorldMS.x, 0);
    assert.deepEqual(wall.positionWorldM, vec3(0, 0, 0));
    const expectedE = Math.min(wall.material.restitution, ball.material.restitution);
    assert.ok(Math.abs(ball.linearVelocityWorldMS.x - 10 * expectedE) < 0.05, `Expected rebound ~${10 * expectedE}, got ${ball.linearVelocityWorldMS.x}`);

    // Low-speed impact below threshold -> zero bounce (restitution suppressed)
    const slowBall = createCollisionBody({ id: 'b_slow', mobility: 'dynamic', shape: createSphereShape(0.5), positionWorldM: vec3(1.48, 0, 0), linearVelocityWorldMS: vec3(-0.3, 0, 0), massKg: 10, material: DEFAULT_CONTACT_MATERIALS.rubber });
    const slowContacts = makePairContacts(wall, slowBall);
    solveContacts([wall, slowBall], slowContacts);
    assert.ok(Math.abs(slowBall.linearVelocityWorldMS.x) < 1e-4, 'Low closing speed must not bounce');
  });

  it('applies Coulomb friction opposing tangential slip and bounded positional correction', () => {
    const plane = createCollisionBody({ id: 'a_floor', shape: createPlaneShape(vec3(0, 0, 1), 0), material: DEFAULT_CONTACT_MATERIALS.concrete });
    const block = createCollisionBody({
      id: 'b_block',
      mobility: 'dynamic',
      shape: createSphereShape(0.5),
      positionWorldM: vec3(0, 0, 0.2), // Deep penetration 0.3m to test correction cap
      linearVelocityWorldMS: vec3(5, 0, -4),
      massKg: 20,
      material: DEFAULT_CONTACT_MATERIALS.rubber,
    });
    const contacts = makePairContacts(plane, block);
    solveContacts([plane, block], contacts);
    assert.ok(block.linearVelocityWorldMS.x < 5, 'Friction must reduce tangential velocity');
    assert.ok(block.linearVelocityWorldMS.x >= 0, 'Friction must never reverse sliding direction');
    assert.ok(block.positionWorldM.z - 0.2 <= 0.05 + 1e-9, 'Positional correction must respect max cap per step');
  });

  it('produces physically signed angular velocity from off-center impact', () => {
    const wall = createCollisionBody({ id: 'a_wall', mobility: 'static', shape: createAABBShape(vec3(0.5, 1, 1)), positionWorldM: vec3(2.5, 1.0, 0) });
    const crate = createCollisionBody({
      id: 'b_crate',
      mobility: 'dynamic',
      shape: createOBBShape(vec3(2, 1.5, 0.5)),
      positionWorldM: vec3(0, 0, 0),
      linearVelocityWorldMS: vec3(8, 0, 0),
      massKg: 100,
    });
    // Contact on front-left corner (+X, +Y) pushing backward (-X) creates positive yaw torque (+Z = r × F = (+2, +1) × (-F, 0) = +F)
    const contacts = makePairContacts(wall, crate);
    assert.ok(contacts.length >= 1);
    solveContacts([wall, crate], contacts);
    assert.ok(crate.angularVelocityWorldRadS.z > 0.05, `Expected positive yaw angular velocity, got ${crate.angularVelocityWorldRadS.z}`);
    assert.ok(crate.linearVelocityWorldMS.x < 8, 'Forward speed must drop on impact');
  });

  it('maintains resting stability of a dynamic box on a plane over 2 seconds at 120 Hz without NaN/drift', () => {
    const world = new CollisionWorld({ gravityZMS2: 9.80665 });
    world.addGroundPlane('ground', 0, DEFAULT_CONTACT_MATERIALS.concrete);
    const box = world.addBody(
      createCollisionBody({
        id: 'crate',
        mobility: 'dynamic',
        shape: createOBBShape(vec3(0.5, 0.5, 0.5)),
        positionWorldM: vec3(0, 0, 0.50),
        massKg: 25,
        material: DEFAULT_CONTACT_MATERIALS.wood,
      }),
    );

    for (let i = 0; i < 240; i += 1) {
      world.step(DT);
    }
    assert.ok(Number.isFinite(box.positionWorldM.z));
    assert.ok(box.positionWorldM.z > 0.45 && box.positionWorldM.z < 0.55, `Resting box z drifted to ${box.positionWorldM.z}`);
    assert.ok(Math.abs(box.linearVelocityWorldMS.z) < 0.25, `Resting box vertical velocity unstable: ${box.linearVelocityWorldMS.z}`);
    assert.equal(world.getDiagnostics().contactGenerationFailures, 0);
  });
});

describe('Phase 5.1 — Vehicle Collision Integration & Ground-Contact Ownership', () => {
  it('generates ZERO duplicate chassis-vs-ground contacts during normal flat-ground driving', () => {
    const world = makeSimulationWorld();
    const simCfg = createDefaultSimulationConfig({
      fixedHz: 120,
      snapshotEveryTicks: 2,
      transmissionMode: 'automatic',
    });
    // Explicitly register flat ground plane at z = 0 in CollisionWorld to prove clearance invariant
    world.collisionWorld.addGroundPlane('ground_plane', 0, DEFAULT_CONTACT_MATERIALS.asphalt);

    // Engage 1st gear and accelerate smoothly across flat ground for 2 seconds
    world.state.engine.status = 'RUNNING';
    world.state.controls.requestedGear = 1;
    world.state.controls.clutch = 0;
    world.state.controls.throttle = 0.75;

    let chassisGroundContacts = 0;
    for (let tick = 1; tick <= 240; tick += 1) {
      world.step(simCfg, DT, tick);
      const events = world.collisionWorld.getLastEvents();
      for (const e of events) {
        if (e.bodyAId === 'ground_plane' || e.bodyBId === 'ground_plane') {
          chassisGroundContacts += 1;
        }
      }
    }

    assert.equal(chassisGroundContacts, 0, 'Chassis collider must NEVER duplicate normal flat-ground wheel reaction forces');
    assert.ok(world.vehicle!.state.diagnostics.wheelsInContactCount === 4, '4 wheels must retain exclusive ground contact');
    assert.ok(world.vehicle!.state.body.positionWorldM.x > 1, `Vehicle must accelerate cleanly forward (got x=${world.vehicle!.state.body.positionWorldM.x})`);
  });

  it('detects and resolves KX-01 chassis collision with static concrete wall, box, and angled OBB deterministically', () => {
    const runImpactScenario = () => {
      const world = makeSimulationWorld();
      const simCfg = createDefaultSimulationConfig({ fixedHz: 120, snapshotEveryTicks: 2 });
      world.collisionWorld.addStaticBox(
        'front_wall',
        vec3(5.0, 0, 1.0),
        vec3(0.5, 5.0, 1.0),
        DEFAULT_CONTACT_MATERIALS.concrete,
      );
      // Place vehicle moving directly toward wall at +12 m/s
      world.vehicle!.state.body.positionWorldM = vec3(0, 0, 0.51);
      world.vehicle!.state.body.linearVelocityWorldMS = vec3(12, 0, 0);
      world.vehicleCollider!.syncFromVehicle(world.vehicle!.state);

      let maxImpulse = 0;
      let hit = false;
      for (let tick = 1; tick <= 60; tick += 1) {
        world.step(simCfg, DT, tick);
        const diag = world.collisionWorld.getDiagnostics();
        if (diag.activeContacts > 0) hit = true;
        if (diag.lastNormalImpulseNS > maxImpulse) maxImpulse = diag.lastNormalImpulseNS;
      }

      return {
        hit,
        maxImpulse,
        finalX: world.vehicle!.state.body.positionWorldM.x,
        finalVx: world.vehicle!.state.body.linearVelocityWorldMS.x,
        finalYawRate: world.vehicle!.state.body.angularVelocityWorldRadS.z,
      };
    };

    const r1 = runImpactScenario();
    const r2 = runImpactScenario();

    assert.equal(r1.hit, true, 'Vehicle must detect impact with static front wall');
    assert.ok(r1.maxImpulse > 1000, `Expected substantial impact impulse, got ${r1.maxImpulse}`);
    assert.ok(r1.finalVx < 3.0, `Wall impact must arrest forward velocity (got ${r1.finalVx} m/s)`);
    assert.ok(r1.finalX < 3.0, `Vehicle chassis must not tunnel through wall (finalX=${r1.finalX})`);
    // Bit-exact determinism across repeated runs
    assert.deepEqual(r1, r2);
  });

  it('produces yaw rotation on offset angled OBB barrier impact and matches VehicleCollisionAdapter dimensions', () => {
    const cfg = createKx01VehicleConfig();
    const adapter = new VehicleCollisionAdapter(cfg);
    assert.equal(adapter.body.shape.type, 'obb');
    if (adapter.body.shape.type === 'obb') {
      assert.ok(Math.abs(adapter.body.shape.halfExtents.x - cfg.chassis.lengthM * 0.5) < 1e-6);
      assert.ok(Math.abs(adapter.body.shape.halfExtents.y - cfg.chassis.widthM * 0.5) < 1e-6);
    }

    const world = makeSimulationWorld();
    const simCfg = createDefaultSimulationConfig({ fixedHz: 120, snapshotEveryTicks: 2 });
    world.collisionWorld.addStaticOBB(
      'angled_barrier',
      vec3(4.2, 0.85, 0.9),
      vec3(0.4, 2.5, 0.9),
      quatFromEulerZYX(0, 0, (30 * Math.PI) / 180),
      DEFAULT_CONTACT_MATERIALS.concrete,
    );
    world.vehicle!.state.body.positionWorldM = vec3(0, 0, 0.51);
    world.vehicle!.state.body.linearVelocityWorldMS = vec3(10, 0, 0);
    world.vehicleCollider!.syncFromVehicle(world.vehicle!.state);

    let peakYawRate = 0;
    for (let tick = 1; tick <= 60; tick += 1) {
      world.step(simCfg, DT, tick);
      peakYawRate = Math.max(peakYawRate, Math.abs(world.vehicle!.state.body.angularVelocityWorldRadS.z));
    }
    assert.ok(peakYawRate > 0.05, `Angled barrier impact must induce chassis yaw rate (got ${peakYawRate})`);
  });
});

describe('Phase 5.1 — Collision Performance Benchmarks (10, 50, 100, 250 Objects)', () => {
  it('measures real deterministic step timings across 10, 50, 100, and 250 objects', () => {
    const counts = [10, 50, 100, 250];
    const results: Array<{
      objects: number;
      broadMs: number;
      narrowMs: number;
      solverMs: number;
      totalMs: number;
      candidates: number;
      contacts: number;
    }> = [];

    for (const n of counts) {
      const world = new CollisionWorld({ gravityZMS2: 0 });
      world.addGroundPlane('ground', 0);

      // Deterministic grid of mixed dynamic spheres and OBBs with gentle motion & real overlaps
      const cols = Math.ceil(Math.sqrt(n));
      for (let i = 0; i < n; i += 1) {
        const row = Math.floor(i / cols);
        const col = i % cols;
        const x = col * 1.45;
        const y = row * 1.45;
        const z = i % 3 === 0 ? 0.48 : 0.65;
        const isBox = i % 2 === 0;
        world.addBody(
          createCollisionBody({
            id: `obj_${String(i).padStart(4, '0')}`,
            mobility: 'dynamic',
            shape: isBox ? createOBBShape(vec3(0.45, 0.45, 0.45)) : createSphereShape(0.5),
            positionWorldM: vec3(x, y, z),
            linearVelocityWorldMS: vec3((i % 5 - 2) * 0.25, ((i * 3) % 5 - 2) * 0.25, -0.4),
            massKg: 10 + (i % 7) * 5,
            material: isBox ? DEFAULT_CONTACT_MATERIALS.wood : DEFAULT_CONTACT_MATERIALS.rubber,
          }),
        );
      }

      // Warm up 2 ticks, then measure average over 30 ticks
      for (let w = 0; w < 2; w += 1) world.step(DT);

      let broadSum = 0;
      let narrowSum = 0;
      let solverSum = 0;
      let totalSum = 0;
      let candSum = 0;
      let contactSum = 0;
      const steps = 30;
      for (let s = 0; s < steps; s += 1) {
        world.step(DT);
        const d = world.getDiagnostics();
        broadSum += d.broadPhaseTimeMs;
        narrowSum += d.narrowPhaseTimeMs;
        solverSum += d.solverTimeMs;
        totalSum += d.totalTimeMs;
        candSum += d.broadPhaseCandidates;
        contactSum += d.activeContacts;
      }

      const row = {
        objects: n,
        broadMs: Number((broadSum / steps).toFixed(4)),
        narrowMs: Number((narrowSum / steps).toFixed(4)),
        solverMs: Number((solverSum / steps).toFixed(4)),
        totalMs: Number((totalSum / steps).toFixed(4)),
        candidates: Math.round(candSum / steps),
        contacts: Math.round(contactSum / steps),
      };
      results.push(row);
      assert.ok(Number.isFinite(row.totalMs) && row.totalMs >= 0);
      assert.equal(world.getDiagnostics().contactGenerationFailures, 0);
    }

    // Print real measured benchmark table for engineering report verification
    console.log('\n[Phase 5.1 Collision Benchmark — 30-tick mean @ 120 Hz]');
    for (const r of results) {
      console.log(
        `  N=${String(r.objects).padStart(3)} | broad=${r.broadMs.toFixed(4)}ms | narrow=${r.narrowMs.toFixed(4)}ms | solver=${r.solverMs.toFixed(4)}ms | total=${r.totalMs.toFixed(4)}ms | candidates=${r.candidates} | contacts=${r.contacts}`,
      );
    }
  });
});
