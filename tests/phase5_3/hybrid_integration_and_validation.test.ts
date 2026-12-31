import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  StructuralRigidBodyBridge,
  StructuralSolver,
  VehicleForcePipeline,
  buildKX01StructuralChassis,
  createInitialVehicleState,
  createKx01VehicleConfig,
  type CollisionPairEvent,
} from '../../src/simulation/index';
import type { Vec3 } from '../../src/simulation/dynamics/CoordinateTransforms';

const DT = 1 / 120;

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function createHybridKX01(opts: { enablePlasticity?: boolean; enableBeamBreaking?: boolean; pinAxleMounts?: boolean } = {}) {
  const vCfg = createKx01VehicleConfig();
  const chassis = buildKX01StructuralChassis({
    vehicleConfig: vCfg,
    pinAxleMounts: opts.pinAxleMounts ?? false,
  });
  const solver = new StructuralSolver(
    chassis.graph,
    {
      substeps: 2,
      constraintIterations: 10,
      enablePlasticity: opts.enablePlasticity ?? true,
      enableBeamBreaking: opts.enableBeamBreaking ?? true,
    },
    true,
    {
      bendingConstraints: chassis.bendingConstraints,
      torsionConstraints: chassis.torsionConstraints,
      mountMappings: chassis.mountMappings,
    },
  );
  const bridge = new StructuralRigidBodyBridge(solver, 'hybrid_test');
  return { vCfg, chassis, solver, bridge };
}

describe('Phase 5.3.5 — Suspension Mounting-Point Coupling & Hybrid Mode Safety', () => {
  it('aligns KX-01 mount mappings with VehicleConfig wheels and clamps offsets safely', () => {
    const { vCfg, chassis, solver } = createHybridKX01({ pinAxleMounts: false });
    assert.equal(chassis.mountMappings.length, 4);
    const snaps = solver.createMountPointSnapshots();
    assert.deepEqual(snaps.map((s) => s.corner), ['FL', 'FR', 'RL', 'RR']);

    for (let i = 0; i < 4; i += 1) {
      const wheelMount = vCfg.wheels[i].mountPositionBodyM;
      assert.ok(Math.abs(snaps[i].restPosition.x - wheelMount.x) < 1e-6, `${snaps[i].corner} X alignment`);
      assert.ok(Math.abs(Math.sign(snaps[i].restPosition.y) - Math.sign(wheelMount.y)) < 1e-6, `${snaps[i].corner} Y side`);
    }

    // Force extreme node displacement to verify hard clamp at maxOffsetM (0.25 m)
    const idx = chassis.graph.getNodeIndex('f_axl_ll');
    chassis.graph.pos[idx * 3] += 5.0;
    const offsets = solver.computeMountOffsets();
    const flMag = Math.hypot(offsets[0].x, offsets[0].y, offsets[0].z);
    assert.ok(flMag <= 0.25 + 1e-9, `Mount offset must clamp to <= 0.25m (got ${flMag})`);
  });

  it('keeps default rigid_body mode bit-exact unchanged and returns undefined mount offsets', () => {
    const { vCfg, bridge } = createHybridKX01();
    bridge.setMode('rigid_body');
    assert.equal(bridge.getMountOffsetsBodyM(), undefined);

    const stateA = createInitialVehicleState(vCfg);
    const stateB = createInitialVehicleState(vCfg);
    const pipeA = new VehicleForcePipeline(vCfg);
    const pipeB = new VehicleForcePipeline(vCfg);

    for (let i = 0; i < 60; i += 1) {
      pipeA.execute(stateA, { steerInput: 0.2, brakeInput: 0, handbrakeInput: 0, perDrivenWheelTorqueNm: 180, dtS: DT });
      pipeB.execute(stateB, {
        steerInput: 0.2,
        brakeInput: 0,
        handbrakeInput: 0,
        perDrivenWheelTorqueNm: 180,
        dtS: DT,
        mountOffsetsBodyM: bridge.getMountOffsetsBodyM(),
      });
    }

    assert.deepEqual(stateA.body.positionWorldM, stateB.body.positionWorldM);
    assert.deepEqual(stateA.body.linearVelocityWorldMS, stateB.body.linearVelocityWorldMS);
    assert.deepEqual(stateA.body.orientation, stateB.body.orientation);
  });

  it('applies deformed mount offsets live to VehicleForcePipeline in hybrid_test mode', () => {
    const vCfg = createKx01VehicleConfig();
    const stateBase = createInitialVehicleState(vCfg);
    const stateDeformed = createInitialVehicleState(vCfg);
    const pipeBase = new VehicleForcePipeline(vCfg);
    const pipeDeformed = new VehicleForcePipeline(vCfg);

    const offsets: [Vec3, Vec3, Vec3, Vec3] = [
      { x: -0.08, y: -0.05, z: 0.04 },
      { x: 0, y: 0, z: 0 },
      { x: 0, y: 0, z: 0 },
      { x: 0, y: 0, z: 0 },
    ];

    for (let i = 0; i < 60; i += 1) {
      pipeBase.execute(stateBase, { steerInput: 0, brakeInput: 0, handbrakeInput: 0, perDrivenWheelTorqueNm: 0, dtS: DT });
      pipeDeformed.execute(stateDeformed, {
        steerInput: 0,
        brakeInput: 0,
        handbrakeInput: 0,
        perDrivenWheelTorqueNm: 0,
        dtS: DT,
        mountOffsetsBodyM: offsets,
      });
    }

    const wheelDx = Math.abs(
      stateDeformed.wheels[0].hubPositionWorldM.x - stateBase.wheels[0].hubPositionWorldM.x,
    );
    const wheelDy = Math.abs(
      stateDeformed.wheels[0].hubPositionWorldM.y - stateBase.wheels[0].hubPositionWorldM.y,
    );
    const suspDiff = Math.abs(
      stateDeformed.wheels[0].suspension.compressionM - stateBase.wheels[0].suspension.compressionM,
    );
    const bodyRollDiff = Math.abs(stateDeformed.diagnostics.rollAngleRad - stateBase.diagnostics.rollAngleRad);
    assert.ok(wheelDx > 0.05 && wheelDy > 0.03, `Deformed FL mount must shift wheel hub X/Y (dx=${wheelDx}, dy=${wheelDy})`);
    assert.ok(suspDiff > 0.003, `Vertical FL mount offset must shift suspension compression (diff=${suspDiff})`);
    assert.ok(bodyRollDiff > 1e-4, `Asymmetric FL mount deformation must alter vehicle roll (diff=${bodyRollDiff})`);
    assert.ok(Number.isFinite(stateDeformed.body.positionWorldM.z));
  });

  it('transfers Phase 5.1 wall collision impulse in hybrid_test while ignoring ground_plane', () => {
    const { vCfg, solver, bridge } = createHybridKX01({ enablePlasticity: true, enableBeamBreaking: true });
    const body = createInitialVehicleState(vCfg).body;
    bridge.initializeFromRigidBody(body);

    const events: CollisionPairEvent[] = [
      {
        bodyAId: 'kx01',
        bodyBId: 'ground_plane',
        pointWorldM: { x: 0, y: 0, z: 0 },
        normalWorld: { x: 0, y: 0, z: 1 },
        penetrationM: 0.02,
        normalImpulseNS: 50_000,
        frictionImpulseNS: 0,
      },
      {
        bodyAId: 'kx01',
        bodyBId: 'wall_front',
        pointWorldM: { x: 2.09, y: 0.5, z: 0.55 },
        normalWorld: { x: 1, y: 0, z: 0 },
        penetrationM: 0.05,
        normalImpulseNS: 18_000,
        frictionImpulseNS: 0,
      },
    ];

    const transferred = bridge.transferCollisionEvents(events, 'kx01');
    assert.equal(transferred, 1, 'Must transfer only non-ground collision event');
    for (let i = 0; i < 40; i += 1) {
      bridge.step(DT, body);
    }
    const diag = solver.getDiagnostics();
    const mounts = bridge.getMountOffsetsBodyM();
    assert.ok(mounts !== undefined);
    assert.ok(diag.maxNodeDisplacementM > 0.01, `Expected front structural deformation (got ${diag.maxNodeDisplacementM})`);
    assert.equal(diag.nonFiniteGuards, 0);
  });
});

describe('Phase 5.3.6 — Integrated Scenarios A–J, Determinism & Performance Benchmark', () => {
  it('runs integrated validation scenarios A–J with physically coherent outputs', () => {
    const run = (id: string, fn: (h: ReturnType<typeof createHybridKX01>) => void) => {
      const h = createHybridKX01({ pinAxleMounts: true, enablePlasticity: true, enableBeamBreaking: true });
      fn(h);
      const d = h.solver.getDiagnostics();
      assert.equal(d.nonFiniteGuards, 0, `${id}: nonFiniteGuards`);
      assert.notEqual(d.stabilityStatus, 'unstable', `${id}: unstable (${d.stabilityReasons.join('; ')})`);
      return { h, d };
    };

    const A = run('A_undamaged', ({ solver }) => {
      for (let i = 0; i < 30; i += 1) solver.step(DT);
    });
    assert.equal(A.d.maxNodeDisplacementM, 0);
    assert.equal(A.d.brokenBeamCount, 0);

    const B = run('B_front_impact', ({ solver, chassis }) => {
      for (let i = 0; i < 40; i += 1) {
        for (const n of chassis.regionNodes.frontBumper) solver.addNodeForce(n, { x: -80_000, y: 0, z: 0 });
        solver.step(DT);
      }
    });
    assert.ok(B.d.maxNodeDisplacementM > 0.01);

    const C = run('C_rear_impact', ({ solver, chassis }) => {
      for (let i = 0; i < 40; i += 1) {
        for (const n of chassis.regionNodes.rearBumper) solver.addNodeForce(n, { x: 80_000, y: 0, z: 0 });
        solver.step(DT);
      }
    });
    assert.ok(C.d.maxNodeDisplacementM > 0.01);

    const D = run('D_side_impact', ({ solver, chassis }) => {
      for (let i = 0; i < 40; i += 1) {
        for (const n of chassis.regionNodes.leftSide) solver.addNodeForce(n, { x: 0, y: -90_000, z: 0 });
        solver.step(DT);
      }
    });
    assert.ok(D.d.maxNodeDisplacementM > 0.01);

    const E = run('E_torsion_load', ({ solver }) => {
      for (let i = 0; i < 45; i += 1) {
        solver.addNodeForce('f_bmp_ll', { x: 0, y: 0, z: 32_000 });
        solver.addNodeForce('f_bmp_lr', { x: 0, y: 0, z: -32_000 });
        solver.step(DT);
      }
    });
    assert.ok(E.d.maxTorsionalTwistRad > 0.001);

    const F = run('F_yield_deformation', ({ solver, chassis }) => {
      for (let i = 0; i < 45; i += 1) {
        for (const n of chassis.regionNodes.frontBumper) solver.addNodeForce(n, { x: -160_000, y: 0, z: 0 });
        solver.step(DT);
      }
      for (let i = 0; i < 120; i += 1) solver.step(DT);
    });
    assert.ok(F.d.maxPlasticStrain > 0, 'Expected permanent plastic strain in F');

    const G = run('G_controlled_fracture', ({ solver, chassis }) => {
      for (let i = 0; i < 60; i += 1) {
        if (solver.getDiagnostics().brokenBeamCount === 0) {
          for (const n of chassis.regionNodes.frontBumper) solver.addNodeForce(n, { x: -380_000, y: 0, z: 0 });
        }
        solver.step(DT);
      }
    });
    assert.ok(G.d.brokenBeamCount > 0, 'Expected controlled beam fracture in G');
    assert.ok(G.d.fractureEventsCount > 0);

    const H = run('H_deformed_mount_driving', ({ vCfg, bridge, solver, chassis }) => {
      // Unpin axle mounts so mount offsets move
      for (const n of ['f_axl_ll', 'f_twr_ul']) {
        const idx = chassis.graph.getNodeIndex(n);
        chassis.graph.isFixed[idx] = 0;
        chassis.graph.invMass[idx] = 1 / chassis.graph.mass[idx];
      }
      for (let i = 0; i < 20; i += 1) {
        solver.addNodeForce('f_axl_ll', { x: -120_000, y: -40_000, z: 40_000 });
        solver.step(DT);
      }
      const offsets = bridge.getMountOffsetsBodyM();
      assert.ok(offsets && Math.hypot(offsets[0].x, offsets[0].y, offsets[0].z) > 0.005);
      const state = createInitialVehicleState(vCfg);
      const pipe = new VehicleForcePipeline(vCfg);
      for (let i = 0; i < 20; i += 1) {
        pipe.execute(state, { steerInput: 0, brakeInput: 0, handbrakeInput: 0, perDrivenWheelTorqueNm: 120, dtS: DT, mountOffsetsBodyM: offsets });
      }
      assert.ok(Number.isFinite(state.body.positionWorldM.x));
    });
    assert.ok(H.d.mountDisplacementsM[0] > 0.005);

    const I = run('I_reset_recovery', ({ solver, chassis }) => {
      for (let i = 0; i < 40; i += 1) {
        for (const n of chassis.regionNodes.frontBumper) solver.addNodeForce(n, { x: -250_000, y: 0, z: 0 });
        solver.step(DT);
      }
      solver.reset();
    });
    assert.equal(I.d.maxNodeDisplacementM, 0);
    assert.equal(I.d.maxPlasticStrain, 0);
    assert.equal(I.d.brokenBeamCount, 0);
    assert.equal(I.d.fractureEventsCount, 0);

    const J = run('J_repeated_collision', ({ solver, chassis }) => {
      for (let hit = 0; hit < 3; hit += 1) {
        for (let i = 0; i < 20; i += 1) {
          for (const n of chassis.regionNodes.frontBumper) solver.addNodeForce(n, { x: -140_000, y: 0, z: 0 });
          solver.step(DT);
        }
        for (let i = 0; i < 40; i += 1) solver.step(DT);
      }
    });
    assert.ok(J.d.maxPlasticStrain > 0);
    assert.equal(J.d.nonFiniteGuards, 0);

    console.log('\n[Phase 5.3.6 Integrated Validation Scenarios A–J]');
    for (const [name, r] of [['A', A], ['B', B], ['C', C], ['D', D], ['E', E], ['F', F], ['G', G], ['H', H], ['I', I], ['J', J]] as const) {
      console.log(
        `  ${name} | disp=${(r.d.maxNodeDisplacementM * 1000).toFixed(2)}mm | bend=${(r.d.maxBendingAngleRad * 180 / Math.PI).toFixed(2)}deg | twist=${(r.d.maxTorsionalTwistRad * 180 / Math.PI).toFixed(2)}deg | epsP=${(r.d.maxPlasticStrain * 100).toFixed(3)}% | broken=${r.d.brokenBeamCount} | status=${r.d.stabilityStatus}`,
      );
    }
  });

  it('produces bit-exact deterministic state, strain, plasticity, fracture events, mounts, and energy', () => {
    const run = () => {
      const h = createHybridKX01({ pinAxleMounts: true, enablePlasticity: true, enableBeamBreaking: true });
      for (let i = 0; i < 80; i += 1) {
        if (i < 45) {
          for (const n of h.chassis.regionNodes.frontBumper) h.solver.addNodeForce(n, { x: -260_000, y: 0, z: 0 });
          h.solver.addNodeForce('f_bmp_ll', { x: 0, y: 0, z: 25_000 });
        }
        h.solver.step(DT);
      }
      return {
        pos: Array.from(h.chassis.graph.pos),
        vel: Array.from(h.chassis.graph.vel),
        strain: Array.from(h.chassis.graph.beamStrain),
        plastic: Array.from(h.chassis.graph.beamPlasticStrain),
        fractures: h.solver.getFractureEvents(),
        mounts: h.bridge.getMountOffsetsBodyM(),
        energy: h.solver.getDiagnostics().energy,
      };
    };

    const r1 = run();
    const r2 = run();
    assert.deepEqual(r1.pos, r2.pos);
    assert.deepEqual(r1.vel, r2.vel);
    assert.deepEqual(r1.strain, r2.strain);
    assert.deepEqual(r1.plastic, r2.plastic);
    assert.deepEqual(r1.fractures, r2.fractures);
    assert.deepEqual(r1.mounts, r2.mounts);
    assert.deepEqual(r1.energy, r2.energy);
  });

  it('benchmarks full Phase 5.3 KX-01 solver breakdown @ 120 Hz', () => {
    const h = createHybridKX01({ pinAxleMounts: true, enablePlasticity: true, enableBeamBreaking: true });
    const body = createInitialVehicleState(h.vCfg).body;
    h.bridge.initializeFromRigidBody(body);

    // Warm-up
    for (let i = 0; i < 30; i += 1) {
      h.bridge.step(DT, body);
    }

    const nodeT: number[] = [];
    const axialT: number[] = [];
    const bendT: number[] = [];
    const torT: number[] = [];
    const pfT: number[] = [];
    const bridgeT: number[] = [];
    const totalT: number[] = [];

    for (let i = 0; i < 200; i += 1) {
      h.solver.addNodeForce('f_bmp_ll', { x: -20_000, y: 0, z: 5000 });
      h.bridge.step(DT, body);
      const d = h.solver.getDiagnostics();
      nodeT.push(d.nodeUpdateTimeMs);
      axialT.push(d.constraintSolverTimeMs);
      bendT.push(d.bendingSolveTimeMs);
      torT.push(d.torsionalSolveTimeMs);
      pfT.push(d.plasticityUpdateTimeMs + d.fractureUpdateTimeMs);
      bridgeT.push(h.bridge.getLastTransferTimeMs());
      totalT.push(d.totalStepTimeMs);
    }

    const fmt = (arr: number[]) => {
      const m = median(arr);
      const min = Math.min(...arr);
      const max = Math.max(...arr);
      return `${m.toFixed(4)}ms [${min.toFixed(4)}..${max.toFixed(4)}]`;
    };

    console.log('\n[Phase 5.3.6 Benchmark — KX-01 34N/154B/20Bend/5Tor @ 120 Hz (8.333ms budget)]');
    console.log(`  nodeUpdate:        ${fmt(nodeT)}`);
    console.log(`  axialSolve:        ${fmt(axialT)}`);
    console.log(`  bendingSolve:      ${fmt(bendT)}`);
    console.log(`  torsionSolve:      ${fmt(torT)}`);
    console.log(`  plastic+fracture:  ${fmt(pfT)}`);
    console.log(`  bridgeTransfer:    ${fmt(bridgeT)}`);
    console.log(`  totalStep:         ${fmt(totalT)}`);

    assert.ok(median(totalT) < 8.333, `Median step ${median(totalT)}ms exceeded 120 Hz budget (8.333ms)`);
  });
});
