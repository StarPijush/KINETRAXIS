import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CollisionWorld,
  StructuralSolver,
  VehicleDamageSystem,
  buildKX01StructuralChassis,
  createInitialVehicleState,
  createKx01VehicleConfig,
  type CollisionPairEvent,
} from '../../src/simulation/index';

const DT = 1 / 120;

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function defaultPose() {
  const vCfg = createKx01VehicleConfig();
  const s = createInitialVehicleState(vCfg);
  return {
    positionWorldM: s.body.positionWorldM,
    orientation: s.body.orientation,
    linearVelocityWorldMS: { x: 12, y: 0, z: 0 },
    angularVelocityWorldRadS: { x: 0, y: 0, z: 0.2 },
  };
}

describe('Phase 5.4.5 — Damage Propagation & Controlled Detachment', () => {
  it('propagates along explicit load-path edges only, detaches once, and registers/removes CollisionWorld bodies', () => {
    const world = new CollisionWorld();
    const sys = new VehicleDamageSystem('hybrid_test');
    const pose = defaultPose();

    // Failing FL control arm must cascade to wheel_assembly_fl (detachable) & axle_fl — NOT rear wheels
    sys.applyComponentDamage({ componentId: 'susp_arm_fl', damageType: 'impact', severity: 1.2, tick: 10, simTimeS: 10 * DT });
    assert.equal(sys.manager.getComponent('susp_arm_fl')?.condition, 'failed');
    assert.equal(sys.manager.getComponent('wheel_assembly_fl')?.attachmentState, 'releasing');
    assert.equal(sys.manager.getComponent('susp_arm_rr')?.condition, 'healthy', 'Unconnected RR must stay healthy');

    const rel1 = sys.propagation.processDetachments(sys.manager, pose, 10, 10 * DT, world);
    const rel2 = sys.propagation.processDetachments(sys.manager, pose, 11, 11 * DT, world);
    assert.equal(rel1, 1);
    assert.equal(rel2, 0, 'Duplicate detachment must be prevented');
    assert.equal(sys.manager.getComponent('wheel_assembly_fl')?.condition, 'detached');
    assert.ok(world.getBody('detached_wheel_assembly_fl'), 'Detached wheel must register in CollisionWorld');

    // Step ballistic / CollisionWorld sync cleanly
    sys.propagation.stepDetachedBodies(DT, 9.80665, world);
    const detached = sys.propagation.getDetachedBodies();
    assert.equal(detached.length, 1);
    assert.ok(detached[0].linearVelocityWorldMS.x > 10, 'Detached wheel preserves vehicle forward velocity');

    // Full reset clears detached bodies from both manager and CollisionWorld
    sys.resetAll(undefined, world);
    assert.equal(sys.propagation.getDetachedBodies().length, 0);
    assert.equal(world.getBody('detached_wheel_assembly_fl'), undefined);
    assert.equal(sys.manager.getComponent('wheel_assembly_fl')?.condition, 'healthy');
  });
});

describe('Phase 5.4.7 — Integrated Scenarios A–L, Determinism & Performance Benchmark', () => {
  it('executes all 12 integrated deterministic damage scenarios A–L', () => {
    const makeCollision = (id: string, pt: { x: number; y: number; z: number }, imp: number): CollisionPairEvent => ({
      bodyAId: 'kx01',
      bodyBId: id,
      pointWorldM: pt,
      normalWorld: { x: -1, y: 0, z: 0 },
      penetrationM: 0.04,
      normalImpulseNS: imp,
      frictionImpulseNS: 0,
    });

    const summary: string[] = [];
    const run = (label: string, fn: (sys: VehicleDamageSystem, world: CollisionWorld) => void) => {
      const world = new CollisionWorld();
      const sys = new VehicleDamageSystem('hybrid_test');
      fn(sys, world);
      const d = sys.getDiagnostics();
      summary.push(
        `  ${label.padEnd(28)} | dmg=${d.damagedCount} crit=${d.criticalCount} fail=${d.failedCount} det=${d.detachedCount} | ev=${d.damageEventCount} prop=${d.propagationEventCount}`,
      );
      return { sys, d };
    };

    const pose = defaultPose();
    const pZ = pose.positionWorldM.z;

    const A = run('A_light_front_impact', (s, w) => s.processCollisionEvent(makeCollision('wall', { x: 2.0, y: 0, z: pZ }, 3000), 'kx01', pose, 1, DT, w));
    assert.ok(A.d.damageEventCount > 0 && A.d.detachedCount === 0);

    const B = run('B_severe_front_impact', (s, w) => s.processCollisionEvent(makeCollision('wall', { x: 2.0, y: 0, z: pZ }, 15000), 'kx01', pose, 1, DT, w));
    assert.ok(B.d.failedCount >= 1);

    const C = run('C_rear_collision', (s, w) => s.processCollisionEvent(makeCollision('wall_r', { x: -2.0, y: 0, z: pZ }, 12000), 'kx01', pose, 1, DT, w));
    assert.ok(C.sys.manager.getComponent('chassis_rear')?.condition !== 'healthy');

    const D = run('D_side_collision', (s, w) => s.processCollisionEvent(makeCollision('pole', { x: -0.2, y: 0.94, z: pZ }, 12000), 'kx01', pose, 1, DT, w));
    assert.ok(D.sys.manager.getComponent('chassis_side')?.condition !== 'healthy');

    const E = run('E_asymmetric_wheel_susp', (s) => {
      s.applyComponentDamage({ componentId: 'susp_spring_fl', damageType: 'impact', severity: 0.9, tick: 1, simTimeS: DT });
      s.applyComponentDamage({ componentId: 'tyre_fl', damageType: 'puncture', severity: 0.7, tick: 1, simTimeS: DT });
    });
    assert.ok(E.sys.modifiers.corners[0].tyreGripFactor < E.sys.modifiers.corners[1].tyreGripFactor);

    const F = run('F_steering_damage', (s) => {
      s.applyComponentDamage({ componentId: 'steer_rack', damageType: 'impact', severity: 1.0, tick: 1, simTimeS: DT });
    });
    assert.equal(F.sys.modifiers.steerFailed, true);

    const G = run('G_engine_mount_damage', (s) => {
      s.applyComponentDamage({ componentId: 'engine_mount', damageType: 'impact', severity: 1.1, tick: 1, simTimeS: DT });
    });
    assert.equal(G.sys.modifiers.powertrain.drivelineConnected, false);

    const H = run('H_drivetrain_damage', (s) => {
      s.applyComponentDamage({ componentId: 'differential', damageType: 'overload', severity: 1.0, tick: 1, simTimeS: DT });
    });
    assert.equal(H.sys.modifiers.powertrain.diffTorqueFactor, 0);

    const I = run('I_structural_fracture_dmg', (s) => {
      const ch = buildKX01StructuralChassis({ pinAxleMounts: true });
      const solver = new StructuralSolver(ch.graph, { substeps: 2, constraintIterations: 10, enablePlasticity: true, enableBeamBreaking: true }, true, { bendingConstraints: ch.bendingConstraints, torsionConstraints: ch.torsionConstraints, mountMappings: ch.mountMappings });
      for (let t = 0; t < 45; t += 1) {
        if (solver.getDiagnostics().brokenBeamCount === 0) {
          for (const n of ch.regionNodes.frontBumper) solver.addNodeForce(n, { x: -350_000, y: 0, z: 0 });
        }
        solver.step(DT);
      }
      s.syncFromStructuralSolver(solver, 45, 45 * DT, pose);
    });
    assert.ok(I.d.damageEventCount > 0);

    const J = run('J_wheel_detachment', (s, w) => {
      s.applyComponentDamage({ componentId: 'susp_arm_fl', damageType: 'impact', severity: 1.2, tick: 1, simTimeS: DT });
      s.propagation.processDetachments(s.manager, pose, 1, DT, w);
      s.recomputeModifiers();
    });
    assert.equal(J.d.detachedCount, 1);

    const K = run('K_multiple_collisions', (s, w) => {
      s.processCollisionEvent(makeCollision('wall_1', { x: 2.0, y: 0.5, z: pZ }, 4500), 'kx01', pose, 1, DT, w);
      s.processCollisionEvent(makeCollision('wall_2', { x: -2.0, y: -0.5, z: pZ }, 5500), 'kx01', pose, 5, 5 * DT, w);
      s.processCollisionEvent(makeCollision('wall_3', { x: 0.0, y: 0.9, z: pZ }, 6500), 'kx01', pose, 9, 9 * DT, w);
    });
    assert.ok(K.d.damageEventCount > 3);

    const L = run('L_reset_recovery', (s, w) => {
      s.processCollisionEvent(makeCollision('wall', { x: 2.0, y: 0, z: pZ }, 15000), 'kx01', pose, 1, DT, w);
      s.resetAll(undefined, w);
    });
    assert.equal(L.d.damagedCount + L.d.criticalCount + L.d.failedCount + L.d.detachedCount, 0);
    assert.equal(L.d.damageEventCount, 0);

    console.log('\n[Phase 5.4.7 Integrated Damage Scenarios A–L]');
    for (const line of summary) console.log(line);
  });

  it('produces bit-exact deterministic event ordering, conditions, detachments, and modifiers', () => {
    const run = () => {
      const sys = new VehicleDamageSystem('hybrid_test');
      const pose = defaultPose();
      sys.processCollisionEvent(
        { bodyAId: 'kx01', bodyBId: 'barrier', pointWorldM: { x: 1.9, y: 0.65, z: pose.positionWorldM.z }, normalWorld: { x: -1, y: 0, z: 0 }, penetrationM: 0.05, normalImpulseNS: 11_000, frictionImpulseNS: 0 },
        'kx01',
        pose,
        12,
        12 * DT,
      );
      sys.applyComponentDamage({ componentId: 'susp_arm_rl', damageType: 'impact', severity: 1.1, tick: 20, simTimeS: 20 * DT });
      sys.propagation.processDetachments(sys.manager, pose, 20, 20 * DT);
      sys.recomputeModifiers();
      return {
        events: sys.manager.getEvents(),
        components: sys.createSnapshot().components,
        modifiers: sys.modifiers,
      };
    };

    const r1 = run();
    const r2 = run();
    assert.deepEqual(r1.events, r2.events);
    assert.deepEqual(r1.components, r2.components);
    assert.deepEqual(r1.modifiers, r2.modifiers);
  });

  it('benchmarks Phase 5.4 damage processing overhead well within 120 Hz budget', () => {
    const sys = new VehicleDamageSystem('hybrid_test');
    const pose = defaultPose();
    const totalT: number[] = [];
    const stateT: number[] = [];
    const propT: number[] = [];

    for (let i = 0; i < 200; i += 1) {
      sys.resetTimingCounters();
      sys.processCollisionEvent(
        { bodyAId: 'kx01', bodyBId: `hit_${i}`, pointWorldM: { x: 1.8, y: 0.4, z: pose.positionWorldM.z }, normalWorld: { x: -1, y: 0, z: 0 }, penetrationM: 0.01, normalImpulseNS: 1200, frictionImpulseNS: 0 },
        'kx01',
        pose,
        i,
        i * DT,
      );
      const d = sys.getDiagnostics();
      totalT.push(d.totalDamageTimeMs);
      stateT.push(d.stateUpdateTimeMs);
      propT.push(d.propagationTimeMs);
      if (i % 20 === 19) sys.resetAll();
    }

    const fmt = (arr: number[]) =>
      `${median(arr).toFixed(4)}ms [${Math.min(...arr).toFixed(4)}..${Math.max(...arr).toFixed(4)}]`;
    console.log('\n[Phase 5.4.7 Damage Processing Benchmark @ 120 Hz (8.333ms budget)]');
    console.log(`  stateUpdate:       ${fmt(stateT)}`);
    console.log(`  propagation:       ${fmt(propT)}`);
    console.log(`  totalDamageStep:   ${fmt(totalT)}`);

    assert.ok(median(totalT) < 1.0, `Median damage step ${median(totalT)}ms exceeded 1.0ms target`);
  });
});
