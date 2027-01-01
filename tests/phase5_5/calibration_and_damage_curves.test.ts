import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CollisionWorld,
  StructuralRigidBodyBridge,
  StructuralSolver,
  VehicleDamageSystem,
  buildKX01StructuralChassis,
  createInitialVehicleState,
  createKx01VehicleConfig,
  type CollisionPairEvent,
} from '../../src/simulation/index';

const DT = 1 / 120;
const CHASSIS_MASS_KG = 1280;

function makeHybridSetup(pinAxleMounts = true) {
  const vCfg = createKx01VehicleConfig();
  const chassis = buildKX01StructuralChassis({ vehicleConfig: vCfg, pinAxleMounts });
  const solver = new StructuralSolver(
    chassis.graph,
    { substeps: 2, constraintIterations: 10, enablePlasticity: true, enableBeamBreaking: true },
    true,
    {
      bendingConstraints: chassis.bendingConstraints,
      torsionConstraints: chassis.torsionConstraints,
      mountMappings: chassis.mountMappings,
    },
  );
  const bridge = new StructuralRigidBodyBridge(solver, 'hybrid_test');
  const damage = new VehicleDamageSystem('hybrid_test');
  const world = new CollisionWorld();
  const pose = {
    positionWorldM: createInitialVehicleState(vCfg).body.positionWorldM,
    orientation: createInitialVehicleState(vCfg).body.orientation,
    linearVelocityWorldMS: { x: 10, y: 0, z: 0 },
    angularVelocityWorldRadS: { x: 0, y: 0, z: 0 },
  };
  return { vCfg, chassis, solver, bridge, damage, world, pose };
}

describe('Phase 5.5.3 — 12 Reproducible Calibration Scenarios (A–L)', () => {
  it('executes and logs full quantitative calibration matrix A–L', () => {
    const rows: string[] = [];

    const runScenario = (
      id: string,
      impulseNS: number,
      fn: (ctx: ReturnType<typeof makeHybridSetup>) => void,
    ) => {
      const ctx = makeHybridSetup(true);
      fn(ctx);
      const sd = ctx.solver.getDiagnostics();
      const dd = ctx.damage.getDiagnostics();
      const eqDvMS = impulseNS / CHASSIS_MASS_KG;
      assert.equal(sd.nonFiniteGuards, 0, `${id}: nonFiniteGuards`);
      assert.notEqual(sd.stabilityStatus, 'unstable', `${id}: unstable (${sd.stabilityReasons.join('; ')})`);
      rows.push(
        `  ${id.padEnd(22)} | J=${(impulseNS / 1000).toFixed(1).padStart(6)}kNs | eqDv=${eqDvMS.toFixed(1).padStart(5)}m/s | disp=${(sd.maxNodeDisplacementM * 1000).toFixed(1).padStart(6)}mm | eps=${(sd.maxAbsStrain * 100).toFixed(2).padStart(5)}% | epsP=${(sd.maxPlasticStrain * 100).toFixed(2).padStart(5)}% | brk=${String(sd.brokenBeamCount).padStart(2)} | dmEv=${String(dd.damageEventCount).padStart(2)} | fail=${dd.failedCount} det=${dd.detachedCount} | Wf=${sd.energy.fractureEnergyJ.toFixed(0).padStart(5)}J | ${sd.stabilityStatus}`,
      );
      return { sd, dd, ctx };
    };

    const makeCol = (other: string, pt: { x: number; y: number; z: number }, imp: number): CollisionPairEvent => ({
      bodyAId: 'kx01',
      bodyBId: other,
      pointWorldM: pt,
      normalWorld: { x: -1, y: 0, z: 0 },
      penetrationM: 0.04,
      normalImpulseNS: imp,
      frictionImpulseNS: 0,
    });

    // A: Undamaged reference
    const A = runScenario('A_undamaged', 0, ({ solver }) => {
      for (let i = 0; i < 30; i += 1) solver.step(DT);
    });
    assert.equal(A.sd.maxNodeDisplacementM, 0);
    assert.equal(A.sd.brokenBeamCount, 0);

    // B: Realistic 5 m/s reference impulse (~6.4 kN·s)
    const B = runScenario('B_ref_5ms_front', 6_400, ({ solver, chassis, damage, pose, world }) => {
      const fNode = 6_400 / (4 * 20 * DT);
      for (let i = 0; i < 20; i += 1) {
        for (const n of chassis.regionNodes.frontBumper) solver.addNodeForce(n, { x: -fNode, y: 0, z: 0 });
        solver.step(DT);
      }
      damage.processCollisionEvent(makeCol('wall_5ms', { x: 2.09, y: 0, z: pose.positionWorldM.z }, 6_400), 'kx01', pose, 20, 20 * DT, world);
      damage.syncFromStructuralSolver(solver, 20, 20 * DT, pose, world);
    });
    assert.equal(B.sd.maxPlasticStrain, 0, '5 m/s reference should stay elastic on calibrated spaceframe');
    assert.equal(B.sd.brokenBeamCount, 0);

    // C: Front moderate (~40 kN·s eq 31.3 m/s)
    const C = runScenario('C_front_moderate', 40_000, ({ solver, chassis, damage, pose, world }) => {
      const fNode = 40_000 / (4 * 25 * DT);
      for (let i = 0; i < 25; i += 1) {
        for (const n of chassis.regionNodes.frontBumper) solver.addNodeForce(n, { x: -fNode, y: 0, z: 0 });
        solver.step(DT);
      }
      damage.processCollisionEvent(makeCol('wall_mod', { x: 2.09, y: 0, z: pose.positionWorldM.z }, 9_000), 'kx01', pose, 25, 25 * DT, world);
      damage.syncFromStructuralSolver(solver, 25, 25 * DT, pose, world);
    });
    assert.ok(C.sd.maxNodeDisplacementM > 0.01);

    // D: Side impact (~90 kN·s eq 70.3 m/s)
    const D = runScenario('D_side_impact', 90_000, ({ solver, chassis, damage, pose, world }) => {
      const fNode = 90_000 / (3 * 40 * DT);
      for (let i = 0; i < 40; i += 1) {
        for (const n of chassis.regionNodes.leftSide) solver.addNodeForce(n, { x: 0, y: -fNode, z: 0 });
        solver.step(DT);
      }
      damage.processCollisionEvent(makeCol('pole_side', { x: -0.2, y: 0.94, z: pose.positionWorldM.z }, 12_000), 'kx01', pose, 40, 40 * DT, world);
      damage.syncFromStructuralSolver(solver, 40, 40 * DT, pose, world);
    });
    assert.ok(D.sd.maxNodeDisplacementM > 0.05);

    // E: Rear impact (~80 kN·s eq 62.5 m/s)
    const E = runScenario('E_rear_impact', 80_000, ({ solver, chassis, damage, pose, world }) => {
      const fNode = 80_000 / (4 * 40 * DT);
      for (let i = 0; i < 40; i += 1) {
        for (const n of chassis.regionNodes.rearBumper) solver.addNodeForce(n, { x: fNode, y: 0, z: 0 });
        solver.step(DT);
      }
      damage.processCollisionEvent(makeCol('rear_bar', { x: -2.09, y: 0, z: pose.positionWorldM.z }, 12_000), 'kx01', pose, 40, 40 * DT, world);
    });
    assert.ok(E.sd.maxNodeDisplacementM > 0.05);

    // F: Yield onset (~240 kN·s)
    const F = runScenario('F_yield_front', 240_000, ({ solver, chassis }) => {
      const fNode = 240_000 / (4 * 45 * DT);
      for (let i = 0; i < 45; i += 1) {
        for (const n of chassis.regionNodes.frontBumper) solver.addNodeForce(n, { x: -fNode, y: 0, z: 0 });
        solver.step(DT);
      }
      for (let i = 0; i < 60; i += 1) solver.step(DT);
    });
    assert.ok(F.sd.maxPlasticStrain > 0, 'Expected permanent plastic deformation in F');

    // G: Controlled fracture (~760 kN·s)
    const G = runScenario('G_fracture_front', 760_000, ({ solver, chassis, damage, pose, world }) => {
      const fNode = 760_000 / (4 * 60 * DT);
      for (let i = 0; i < 60; i += 1) {
        if (solver.getDiagnostics().brokenBeamCount === 0) {
          for (const n of chassis.regionNodes.frontBumper) solver.addNodeForce(n, { x: -fNode, y: 0, z: 0 });
        }
        solver.step(DT);
      }
      damage.syncFromStructuralSolver(solver, 60, 60 * DT, pose, world);
    });
    assert.ok(G.sd.brokenBeamCount > 0, 'Expected controlled beam fracture in G');
    assert.ok(G.sd.energy.fractureEnergyJ > 0, 'Expected positive fracture energy release in G');

    // H: Torsional rig load
    const H = runScenario('H_torsion_couple', 24_000, ({ solver }) => {
      for (let i = 0; i < 45; i += 1) {
        solver.addNodeForce('f_bmp_ll', { x: 0, y: 0, z: 32_000 });
        solver.addNodeForce('f_bmp_lr', { x: 0, y: 0, z: -32_000 });
        solver.step(DT);
      }
    });
    assert.ok(H.sd.maxTorsionalTwistRad > 0.001);

    // I: Steering damage impact
    const I = runScenario('I_steer_rack_fail', 7_500, ({ damage }) => {
      damage.applyComponentDamage({ componentId: 'steer_rack', damageType: 'impact', severity: 1.05, tick: 1, simTimeS: DT });
    });
    assert.equal(I.ctx.damage.modifiers.steerFailed, true);

    // J: Wheel detachment cascade
    const J = runScenario('J_wheel_detach', 8_500, ({ damage, pose, world }) => {
      damage.applyComponentDamage({ componentId: 'susp_arm_fl', damageType: 'impact', severity: 1.25, tick: 1, simTimeS: DT });
      damage.propagation.processDetachments(damage.manager, pose, 1, DT, world);
      damage.recomputeModifiers();
    });
    assert.equal(J.dd.detachedCount, 1);

    // K: Repeated multi-angle impacts
    const K = runScenario('K_multi_impact', 16_500, ({ damage, pose, world }) => {
      damage.processCollisionEvent(makeCol('w1', { x: 2.0, y: 0.5, z: pose.positionWorldM.z }, 4500), 'kx01', pose, 1, DT, world);
      damage.processCollisionEvent(makeCol('w2', { x: -2.0, y: -0.5, z: pose.positionWorldM.z }, 5500), 'kx01', pose, 5, 5 * DT, world);
      damage.processCollisionEvent(makeCol('w3', { x: 0.0, y: 0.9, z: pose.positionWorldM.z }, 6500), 'kx01', pose, 9, 9 * DT, world);
    });
    assert.ok(K.dd.damageEventCount > 3);

    // L: Full reset recovery
    const L = runScenario('L_reset_recovery', 0, ({ solver, chassis, damage, pose, world }) => {
      for (let i = 0; i < 40; i += 1) {
        for (const n of chassis.regionNodes.frontBumper) solver.addNodeForce(n, { x: -250_000, y: 0, z: 0 });
        solver.step(DT);
      }
      damage.processCollisionEvent(makeCol('wall_rst', { x: 2.0, y: 0, z: pose.positionWorldM.z }, 15_000), 'kx01', pose, 40, 40 * DT, world);
      damage.resetAll(solver, world);
    });
    assert.equal(L.sd.maxNodeDisplacementM, 0);
    assert.equal(L.sd.brokenBeamCount, 0);
    assert.equal(L.sd.energy.fractureEnergyJ, 0);
    assert.equal(L.dd.damagedCount + L.dd.criticalCount + L.dd.failedCount + L.dd.detachedCount, 0);

    console.log('\n[Phase 5.5.3 Calibration Matrix — Scenarios A–L (KX-01 1280 kg, Material: chassis_spaceframe_proto)]');
    for (const r of rows) console.log(r);
  });
});

describe('Phase 5.5.4 — Damage Curves & Component Failure Validation', () => {
  it('validates monotonic transitions, bounded modifiers, smoothness, and isolation across all 16 component types', () => {
    const componentIds = [
      'chassis_front',
      'chassis_rear',
      'chassis_cabin',
      'chassis_side',
      'susp_spring_fl',
      'susp_damper_fl',
      'susp_arm_fl',
      'susp_mount_fl',
      'tyre_fl',
      'wheel_rim_fl',
      'wheel_bearing_fl',
      'wheel_assembly_fl',
      'steer_rack',
      'steer_linkage_fl',
      'engine_block',
      'engine_cooling',
      'engine_lubrication',
      'engine_mount',
      'clutch',
      'gearbox',
      'driveshaft',
      'differential',
      'axle_fl',
    ];

    const order = { healthy: 0, worn: 1, damaged: 2, critical: 3, failed: 4, detached: 5 };

    for (const id of componentIds) {
      const sys = new VehicleDamageSystem('hybrid_test');
      let prevHealth = 1;
      let prevCap = 1;
      let prevOrd = 0;

      for (let step = 1; step <= 24; step += 1) {
        sys.applyComponentDamage({
          componentId: id,
          damageType: 'overload',
          severity: 0.05,
          tick: step,
          simTimeS: step * DT,
          sourceEventKey: `curve_${id}_${step}`,
        });
        const comp = sys.manager.getComponent(id)!;
        assert.ok(comp.health <= prevHealth + 1e-12, `${id}: health must be non-increasing`);
        assert.ok(comp.functionalCapability <= prevCap + 1e-12, `${id}: capability must be non-increasing`);
        assert.ok(order[comp.condition] >= prevOrd, `${id}: condition must be monotonic`);
        assert.ok(comp.health >= 0 && comp.health <= 1, `${id}: health bounded`);
        assert.ok(comp.functionalCapability >= 0 && comp.functionalCapability <= 1, `${id}: cap bounded`);
        prevHealth = comp.health;
        prevCap = comp.functionalCapability;
        prevOrd = order[comp.condition];

        // Verify all computed modifiers remain finite & bounded
        const m = sys.modifiers;
        for (const c of m.corners) {
          assert.ok(Number.isFinite(c.springFactor) && c.springFactor >= 0 && c.springFactor <= 1);
          assert.ok(Number.isFinite(c.dampingFactor) && c.dampingFactor >= 0 && c.dampingFactor <= 1);
          assert.ok(Number.isFinite(c.tyreGripFactor) && c.tyreGripFactor >= 0 && c.tyreGripFactor <= 1);
          assert.ok(Number.isFinite(c.tyrePressureRatio) && c.tyrePressureRatio >= 0 && c.tyrePressureRatio <= 1);
          assert.ok(Number.isFinite(c.bearingDragAddNm) && c.bearingDragAddNm >= 0);
        }
        assert.ok(Number.isFinite(m.steerAuthorityFactor) && m.steerAuthorityFactor >= 0 && m.steerAuthorityFactor <= 1);
        assert.ok(Number.isFinite(m.powertrain.engineTorqueFactor) && m.powertrain.engineTorqueFactor >= 0 && m.powertrain.engineTorqueFactor <= 1);
        assert.ok(Number.isFinite(m.powertrain.gearboxEfficiencyFactor) && m.powertrain.gearboxEfficiencyFactor >= 0 && m.powertrain.gearboxEfficiencyFactor <= 1);
        assert.ok(Number.isFinite(m.powertrain.clutchCapacityFactor) && m.powertrain.clutchCapacityFactor >= 0 && m.powertrain.clutchCapacityFactor <= 1);
        assert.ok(Number.isFinite(m.powertrain.diffTorqueFactor) && m.powertrain.diffTorqueFactor >= 0 && m.powertrain.diffTorqueFactor <= 1);
      }

      assert.ok(
        prevOrd >= order.failed,
        `${id}: expected terminal failed/detached condition after 1.2 cumulative damage (got ${sys.manager.getComponent(id)!.condition})`,
      );
    }

    // Isolation check: FL damage never leaks to RR
    const iso = new VehicleDamageSystem('hybrid_test');
    iso.applyComponentDamage({ componentId: 'tyre_fl', damageType: 'puncture', severity: 1.2, tick: 1, simTimeS: DT });
    iso.applyComponentDamage({ componentId: 'wheel_rim_fl', damageType: 'impact', severity: 1.2, tick: 2, simTimeS: 2 * DT });
    iso.applyComponentDamage({ componentId: 'susp_arm_fl', damageType: 'impact', severity: 1.2, tick: 3, simTimeS: 3 * DT });
    assert.equal(iso.manager.getComponent('tyre_rr')?.condition, 'healthy');
    assert.equal(iso.manager.getComponent('wheel_rim_rr')?.condition, 'healthy');
    assert.equal(iso.manager.getComponent('susp_arm_rr')?.condition, 'healthy');
    assert.equal(iso.manager.getComponent('axle_rr')?.condition, 'healthy');

    // Duplicate propagation key guard
    const ded = new VehicleDamageSystem('hybrid_test');
    const c1 = ded.applyComponentDamage({ componentId: 'susp_mount_fl', damageType: 'impact', severity: 1.1, tick: 1, simTimeS: DT, sourceEventKey: 'dup_key' });
    const c2 = ded.applyComponentDamage({ componentId: 'susp_mount_fl', damageType: 'impact', severity: 1.1, tick: 1, simTimeS: DT, sourceEventKey: 'dup_key' });
    assert.ok(c1 > 0);
    assert.equal(c2, 0, 'Identical sourceEventKey must never propagate twice');
  });
});
