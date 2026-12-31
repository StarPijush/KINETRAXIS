import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  StructuralGraph,
  StructuralSolver,
  buildKX01StructuralChassis,
  createStructuralBeamSpec,
  createStructuralNodeSpec,
  type StructuralBendingConstraintSpec,
} from '../../src/simulation/index';

const DT = 1 / 120;

function makeStraightChain(bendingStiffnessNM: number, bendingDampingNSM = 500) {
  const nodes = [
    createStructuralNodeSpec({ id: 'n0', position: { x: 0, y: 0, z: 0 }, massKg: 10, isFixed: true, groupId: 'beam' }),
    createStructuralNodeSpec({ id: 'n1', position: { x: 1, y: 0, z: 0 }, massKg: 10, isFixed: false, groupId: 'beam' }),
    createStructuralNodeSpec({ id: 'n2', position: { x: 2, y: 0, z: 0 }, massKg: 10, isFixed: true, groupId: 'beam' }),
  ];
  const beams = [
    createStructuralBeamSpec({ id: 'b0', nodeAId: 'n0', nodeBId: 'n1', stiffnessNM: 5e5, dampingNSM: 400, maxTensionN: 1e6, maxCompressionN: 1e6 }),
    createStructuralBeamSpec({ id: 'b1', nodeAId: 'n1', nodeBId: 'n2', stiffnessNM: 5e5, dampingNSM: 400, maxTensionN: 1e6, maxCompressionN: 1e6 }),
  ];
  const graph = new StructuralGraph(nodes, beams);
  const bendingConstraints: StructuralBendingConstraintSpec[] = bendingStiffnessNM > 0
    ? [{ id: 'bend_0', nodeAId: 'n0', pivotNodeId: 'n1', nodeBId: 'n2', stiffnessNM: bendingStiffnessNM, dampingNSM: bendingDampingNSM }]
    : [];
  const solver = new StructuralSolver(
    graph,
    { substeps: 2, constraintIterations: 12, gravityZMS2: 0 },
    true,
    { bendingConstraints },
  );
  return { graph, solver };
}

describe('Phase 5.3.1 — Singularity-Free Bending Constraints', () => {
  it('resists transverse deflection on a straight 3-node beam without singularity or axial coupling', () => {
    const noBend = makeStraightChain(0);
    const softBend = makeStraightChain(2e4, 150);
    const stiffBend = makeStraightChain(2e5, 300);

    for (let i = 0; i < 60; i += 1) {
      noBend.solver.addNodeForce('n1', { x: 0, y: 0, z: -2000 });
      softBend.solver.addNodeForce('n1', { x: 0, y: 0, z: -2000 });
      stiffBend.solver.addNodeForce('n1', { x: 0, y: 0, z: -2000 });
      noBend.solver.step(DT);
      softBend.solver.step(DT);
      stiffBend.solver.step(DT);
    }

    const zNoBend = Math.abs(noBend.graph.getNodePosition('n1').z);
    const zSoft = Math.abs(softBend.graph.getNodePosition('n1').z);
    const zStiff = Math.abs(stiffBend.graph.getNodePosition('n1').z);
    const xStiff = Math.abs(stiffBend.graph.getNodePosition('n1').x - 1.0);

    assert.equal(softBend.solver.getDiagnostics().nonFiniteGuards, 0);
    assert.equal(stiffBend.solver.getDiagnostics().nonFiniteGuards, 0);
    assert.ok(zSoft < zNoBend, `Bending must reduce deflection (${zSoft} < ${zNoBend})`);
    assert.ok(zStiff < zSoft, `Higher bending stiffness must reduce deflection (${zStiff} < ${zSoft})`);
    assert.ok(xStiff < 1e-4, `Straight perpendicular bending must preserve longitudinal symmetry (dx=${xStiff})`);
    assert.ok(stiffBend.solver.getDiagnostics().maxBendingAngleRad > 0);
    assert.ok(stiffBend.solver.getDiagnostics().energy.bendingPotentialEnergyJ > 0);

    // Release load and verify damped elastic recovery toward straight rest pose
    const peakZ = zStiff;
    for (let i = 0; i < 180; i += 1) {
      stiffBend.solver.step(DT);
    }
    const finalZ = Math.abs(stiffBend.graph.getNodePosition('n1').z);
    assert.ok(finalZ < peakZ * 0.25, `Expected damped recovery after release (peak=${peakZ}, final=${finalZ})`);
  });

  it('preserves rest angle on an angled joint (L-bracket) under opening load', () => {
    const buildJoint = (kBend: number) => {
      const nodes = [
        createStructuralNodeSpec({ id: 'a', position: { x: 0, y: 0, z: 0 }, massKg: 10, isFixed: true, groupId: 'j' }),
        createStructuralNodeSpec({ id: 'p', position: { x: 1, y: 0, z: 0 }, massKg: 10, isFixed: true, groupId: 'j' }),
        createStructuralNodeSpec({ id: 'b', position: { x: 1, y: 0, z: 1 }, massKg: 10, isFixed: false, groupId: 'j' }),
      ];
      const beams = [
        createStructuralBeamSpec({ id: 'ba', nodeAId: 'a', nodeBId: 'p', stiffnessNM: 5e5, dampingNSM: 400, maxTensionN: 1e6, maxCompressionN: 1e6 }),
        createStructuralBeamSpec({ id: 'bb', nodeAId: 'p', nodeBId: 'b', stiffnessNM: 5e5, dampingNSM: 400, maxTensionN: 1e6, maxCompressionN: 1e6 }),
      ];
      const graph = new StructuralGraph(nodes, beams);
      const bendingConstraints: StructuralBendingConstraintSpec[] = kBend > 0
        ? [{ id: 'jb', nodeAId: 'a', pivotNodeId: 'p', nodeBId: 'b', stiffnessNM: kBend, dampingNSM: 400 }]
        : [];
      const solver = new StructuralSolver(graph, { substeps: 2, constraintIterations: 10 }, true, { bendingConstraints });
      return { graph, solver };
    };

    const free = buildJoint(0);
    const braced = buildJoint(1.5e5);
    for (let i = 0; i < 60; i += 1) {
      free.solver.addNodeForce('b', { x: 1500, y: 0, z: 0 });
      braced.solver.addNodeForce('b', { x: 1500, y: 0, z: 0 });
      free.solver.step(DT);
      braced.solver.step(DT);
    }

    const freeDisp = Math.abs(free.graph.getNodePosition('b').x - 1.0);
    const bracedDisp = Math.abs(braced.graph.getNodePosition('b').x - 1.0);
    assert.ok(bracedDisp < freeDisp * 0.25, `Angled bending constraint must preserve 90 deg angle (braced=${bracedDisp}, free=${freeDisp})`);
    assert.ok(Number.isFinite(braced.solver.getDiagnostics().maxBendingAngleRad));
  });

  it('rejects duplicate or degenerate bending specs cleanly', () => {
    const graph = new StructuralGraph(
      [
        createStructuralNodeSpec({ id: 'a', position: { x: 0, y: 0, z: 0 }, massKg: 5, groupId: 'g' }),
        createStructuralNodeSpec({ id: 'b', position: { x: 1, y: 0, z: 0 }, massKg: 5, groupId: 'g' }),
        createStructuralNodeSpec({ id: 'c', position: { x: 2, y: 0, z: 0 }, massKg: 5, groupId: 'g' }),
      ],
      [createStructuralBeamSpec({ id: 'b0', nodeAId: 'a', nodeBId: 'b', stiffnessNM: 1e5, dampingNSM: 100, maxTensionN: 1e5, maxCompressionN: 1e5 })],
    );
    assert.throws(() => new StructuralSolver(graph, {}, true, {
      bendingConstraints: [
        { id: 'dup', nodeAId: 'a', pivotNodeId: 'b', nodeBId: 'c', stiffnessNM: 1e4, dampingNSM: 10 },
        { id: 'dup', nodeAId: 'a', pivotNodeId: 'b', nodeBId: 'c', stiffnessNM: 1e4, dampingNSM: 10 },
      ],
    }));
    assert.throws(() => new StructuralSolver(graph, {}, true, {
      bendingConstraints: [
        { id: 'bad', nodeAId: 'a', pivotNodeId: 'a', nodeBId: 'c', stiffnessNM: 1e4, dampingNSM: 10 },
      ],
    }));
  });
});

describe('Phase 5.3.2 — Torsional Rigidity Constraints', () => {
  it('applies exact restoring torque resisting differential twist between front and rear cross-sections', () => {
    const runTwist = (torsionStiffness: number) => {
      const nodes = [
        createStructuralNodeSpec({ id: 'fl', position: { x: 1, y: 0.8, z: 0 }, massKg: 25, isFixed: false, groupId: 't' }),
        createStructuralNodeSpec({ id: 'fr', position: { x: 1, y: -0.8, z: 0 }, massKg: 25, isFixed: false, groupId: 't' }),
        createStructuralNodeSpec({ id: 'rl', position: { x: -1, y: 0.8, z: 0 }, massKg: 25, isFixed: true, groupId: 't' }),
        createStructuralNodeSpec({ id: 'rr', position: { x: -1, y: -0.8, z: 0 }, massKg: 25, isFixed: true, groupId: 't' }),
      ];
      const beams = [
        createStructuralBeamSpec({ id: 'l', nodeAId: 'fl', nodeBId: 'rl', stiffnessNM: 2e6, dampingNSM: 1000, maxTensionN: 1e6, maxCompressionN: 1e6 }),
        createStructuralBeamSpec({ id: 'r', nodeAId: 'fr', nodeBId: 'rr', stiffnessNM: 2e6, dampingNSM: 1000, maxTensionN: 1e6, maxCompressionN: 1e6 }),
        createStructuralBeamSpec({ id: 'f', nodeAId: 'fl', nodeBId: 'fr', stiffnessNM: 2e6, dampingNSM: 1000, maxTensionN: 1e6, maxCompressionN: 1e6 }),
        createStructuralBeamSpec({ id: 'b', nodeAId: 'rl', nodeBId: 'rr', stiffnessNM: 2e6, dampingNSM: 1000, maxTensionN: 1e6, maxCompressionN: 1e6 }),
      ];
      const graph = new StructuralGraph(nodes, beams);
      const solver = new StructuralSolver(
        graph,
        { substeps: 2, constraintIterations: 12 },
        true,
        {
          torsionConstraints: torsionStiffness > 0
            ? [{ id: 'tor', frontLeftNodeId: 'fl', frontRightNodeId: 'fr', rearLeftNodeId: 'rl', rearRightNodeId: 'rr', stiffnessNmPerRad: torsionStiffness, dampingNmSPerRad: 400 }]
            : [],
        },
      );

      for (let i = 0; i < 60; i += 1) {
        solver.addNodeForce('fl', { x: 0, y: 0, z: 8000 });
        solver.addNodeForce('fr', { x: 0, y: 0, z: -8000 });
        solver.step(DT);
      }
      const twistAfterLoad = Math.abs(graph.getNodePosition('fl').z - graph.getNodePosition('fr').z);
      const diagAfterLoad = solver.getDiagnostics();

      for (let i = 0; i < 180; i += 1) solver.step(DT);
      const twistAfterRelease = Math.abs(graph.getNodePosition('fl').z - graph.getNodePosition('fr').z);
      return { twistAfterLoad, twistAfterRelease, diagAfterLoad };
    };

    const soft = runTwist(0);
    const stiff = runTwist(2e5);
    const stiffer = runTwist(6e5);

    assert.equal(stiff.diagAfterLoad.nonFiniteGuards, 0);
    assert.ok(stiff.twistAfterLoad < soft.twistAfterLoad * 0.5, `Torsion must resist twist (${stiff.twistAfterLoad} vs ${soft.twistAfterLoad})`);
    assert.ok(stiffer.twistAfterLoad < stiff.twistAfterLoad, `Higher torsional stiffness must reduce twist (${stiffer.twistAfterLoad} < ${stiff.twistAfterLoad})`);
    assert.ok(stiff.twistAfterRelease < stiff.twistAfterLoad * 0.35, `Expected damped twist recovery (load=${stiff.twistAfterLoad}, release=${stiff.twistAfterRelease})`);
    assert.ok(stiff.diagAfterLoad.energy.torsionalPotentialEnergyJ > 0);
  });

  it('executes KX-01 torsion scenarios A-F cleanly with measurable twist resistance', () => {
    const runKX01Load = (
      mode: 'symmetric_vert' | 'single_corner' | 'opposing_diag' | 'front_twist' | 'rear_twist' | 'combined_bend_twist',
      includeTorsion: boolean,
    ) => {
      const chassis = buildKX01StructuralChassis({ pinAxleMounts: mode === 'rear_twist' ? false : true });
      if (mode === 'rear_twist') {
        // Pin front axle mounts when twisting the rear
        chassis.graph.isFixed[chassis.graph.getNodeIndex('f_axl_ll')] = 1;
        chassis.graph.invMass[chassis.graph.getNodeIndex('f_axl_ll')] = 0;
        chassis.graph.isFixed[chassis.graph.getNodeIndex('f_axl_lr')] = 1;
        chassis.graph.invMass[chassis.graph.getNodeIndex('f_axl_lr')] = 0;
      }
      const solver = new StructuralSolver(
        chassis.graph,
        { substeps: 2, constraintIterations: 10 },
        true,
        {
          bendingConstraints: includeTorsion ? chassis.bendingConstraints : [],
          torsionConstraints: includeTorsion ? chassis.torsionConstraints : [],
          mountMappings: chassis.mountMappings,
        },
      );

      for (let i = 0; i < 45; i += 1) {
        switch (mode) {
          case 'symmetric_vert':
            solver.addNodeForce('f_bmp_ll', { x: 0, y: 0, z: -18_000 });
            solver.addNodeForce('f_bmp_lr', { x: 0, y: 0, z: -18_000 });
            break;
          case 'single_corner':
            solver.addNodeForce('f_bmp_ll', { x: 0, y: 0, z: -32_000 });
            break;
          case 'opposing_diag':
            solver.addNodeForce('f_bmp_ll', { x: 0, y: 0, z: 24_000 });
            solver.addNodeForce('f_bmp_lr', { x: 0, y: 0, z: -24_000 });
            solver.addNodeForce('r_bmp_ll', { x: 0, y: 0, z: -24_000 });
            solver.addNodeForce('r_bmp_lr', { x: 0, y: 0, z: 24_000 });
            break;
          case 'front_twist':
            solver.addNodeForce('f_bmp_ll', { x: 0, y: 0, z: 28_000 });
            solver.addNodeForce('f_bmp_lr', { x: 0, y: 0, z: -28_000 });
            break;
          case 'rear_twist':
            solver.addNodeForce('r_bmp_ll', { x: 0, y: 0, z: 28_000 });
            solver.addNodeForce('r_bmp_lr', { x: 0, y: 0, z: -28_000 });
            break;
          case 'combined_bend_twist':
            solver.addNodeForce('c_mid_ll', { x: 0, y: 0, z: -20_000 });
            solver.addNodeForce('c_mid_lr', { x: 0, y: 0, z: -20_000 });
            solver.addNodeForce('f_bmp_ll', { x: 0, y: 0, z: 26_000 });
            solver.addNodeForce('f_bmp_lr', { x: 0, y: 0, z: -26_000 });
            break;
        }
        solver.step(DT);
      }
      return { diag: solver.getDiagnostics(), chassis };
    };

    const sym = runKX01Load('symmetric_vert', true);
    assert.ok(sym.diag.maxTorsionalTwistRad < 0.002, `Symmetric load should produce near-zero twist (${sym.diag.maxTorsionalTwistRad})`);

    for (const mode of ['single_corner', 'opposing_diag', 'front_twist', 'rear_twist', 'combined_bend_twist'] as const) {
      const bare = runKX01Load(mode, false);
      const stiff = runKX01Load(mode, true);
      assert.equal(stiff.diag.nonFiniteGuards, 0, `${mode}: nonFiniteGuards`);
      assert.notEqual(stiff.diag.stabilityStatus, 'unstable', `${mode}: unstable`);
      assert.ok(stiff.diag.maxTorsionalTwistRad > 0, `${mode}: expected positive measured twist`);
      assert.ok(
        stiff.diag.maxNodeDisplacementM <= bare.diag.maxNodeDisplacementM + 1e-6,
        `${mode}: Phase 5.3 constraints should stiffen or match bare truss (${stiff.diag.maxNodeDisplacementM} vs ${bare.diag.maxNodeDisplacementM})`,
      );
    }
  });
});
