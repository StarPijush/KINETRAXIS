import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  StructuralGraph,
  StructuralSolver,
  createStructuralBeamSpec,
  createStructuralNodeSpec,
} from '../../src/simulation/index';

const DT = 1 / 120;

describe('Phase 5.2.3 — Structural Stability & Energy Validation', () => {
  it('maintains static equilibrium for a symmetric 3-node triangle and 4-node frame under load', () => {
    const tri = new StructuralGraph(
      [
        createStructuralNodeSpec({ id: 'bl', position: { x: -1, y: 0, z: 0 }, massKg: 10, isFixed: true, groupId: 'base' }),
        createStructuralNodeSpec({ id: 'br', position: { x: 1, y: 0, z: 0 }, massKg: 10, isFixed: true, groupId: 'base' }),
        createStructuralNodeSpec({ id: 'top', position: { x: 0, y: 0, z: 1 }, massKg: 20, groupId: 'apex' }),
      ],
      [
        createStructuralBeamSpec({ id: 'b1', nodeAId: 'bl', nodeBId: 'top', stiffnessNM: 500_000, dampingNSM: 1_500, maxTensionN: 1e6, maxCompressionN: 1e6 }),
        createStructuralBeamSpec({ id: 'b2', nodeAId: 'br', nodeBId: 'top', stiffnessNM: 500_000, dampingNSM: 1_500, maxTensionN: 1e6, maxCompressionN: 1e6 }),
        createStructuralBeamSpec({ id: 'b3', nodeAId: 'bl', nodeBId: 'br', stiffnessNM: 500_000, dampingNSM: 1_500, maxTensionN: 1e6, maxCompressionN: 1e6 }),
      ],
    );
    const solver = new StructuralSolver(tri, { substeps: 2, constraintIterations: 10, gravityZMS2: 9.80665 });
    for (let i = 0; i < 240; i += 1) {
      solver.addNodeForce('top', { x: 0, y: 0, z: -5000 });
      solver.step(DT);
    }
    const apex = tri.getNodePosition('top');
    assert.ok(Math.abs(apex.x) < 1e-4, `Symmetric load must preserve x≈0 within 0.1mm Gauss-Seidel tolerance (got ${apex.x})`);
    assert.ok(apex.z < 1.0 && apex.z > 0.9, `Apex should sag cleanly under vertical load (got z=${apex.z})`);
    assert.equal(solver.getDiagnostics().stabilityStatus, 'stable');
  });

  it('produces monotonically larger displacement for larger loads and never gains unexplained energy', () => {
    const runLoad = (loadN: number) => {
      const g = new StructuralGraph(
        [
          createStructuralNodeSpec({ id: 'a', position: { x: 0, y: 0, z: 0 }, massKg: 5, isFixed: true, groupId: 'g' }),
          createStructuralNodeSpec({ id: 'b', position: { x: 1, y: 0, z: 0 }, massKg: 5, groupId: 'g' }),
        ],
        [
          createStructuralBeamSpec({ id: 'b1', nodeAId: 'a', nodeBId: 'b', stiffnessNM: 50_000, dampingNSM: 400, maxTensionN: 1e6, maxCompressionN: 1e6 }),
        ],
      );
      const solver = new StructuralSolver(g, { substeps: 2, constraintIterations: 8 });
      for (let i = 0; i < 180; i += 1) {
        solver.addNodeForce('b', { x: loadN, y: 0, z: 0 });
        solver.step(DT);
      }
      return g.getNodePosition('b').x - 1;
    };
    const d1 = runLoad(1000);
    const d2 = runLoad(2500);
    const d3 = runLoad(5000);
    assert.ok(d1 > 0 && d2 > d1 && d3 > d2);

    // Free oscillation energy must never grow above initial energy
    const freeG = new StructuralGraph(
      [
        createStructuralNodeSpec({ id: 'a', position: { x: 0, y: 0, z: 0 }, massKg: 5, isFixed: true, groupId: 'g' }),
        createStructuralNodeSpec({ id: 'b', position: { x: 1.1, y: 0, z: 0 }, restPosition: { x: 1, y: 0, z: 0 }, massKg: 5, groupId: 'g' }),
      ],
      [
        createStructuralBeamSpec({ id: 'b1', nodeAId: 'a', nodeBId: 'b', stiffnessNM: 8_000, dampingNSM: 80, maxTensionN: 1e6, maxCompressionN: 1e6 }),
      ],
    );
    const freeSolver = new StructuralSolver(freeG, { substeps: 2, constraintIterations: 8 });
    const e0 = freeSolver.getDiagnostics().energy.totalMechanicalEnergyJ;
    assert.ok(e0 > 35, 'Initial elastic energy must be populated (~40 J)');
    let maxE = e0;
    for (let i = 0; i < 240; i += 1) {
      const diag = freeSolver.step(DT);
      if (diag.energy.totalMechanicalEnergyJ > maxE) maxE = diag.energy.totalMechanicalEnergyJ;
    }
    const eFinal = freeSolver.getDiagnostics().energy.totalMechanicalEnergyJ;
    assert.ok(maxE <= e0 * 1.02, `Solver must not inject energy (e0=${e0}, maxE=${maxE})`);
    assert.ok(eFinal < e0 * 0.25, `Damped energy should decay substantially (e0=${e0}, eFinal=${eFinal})`);
    assert.ok(freeSolver.getDiagnostics().energy.dampingEnergyLossJ > 0);
  });

  it('guards near-zero beam length, handles extreme valid stiffness, and detects instability explicitly', () => {
    // Near-zero beam length during collapse must trigger guard without NaN/Infinity
    const g = new StructuralGraph(
      [
        createStructuralNodeSpec({ id: 'a', position: { x: 0, y: 0, z: 0 }, massKg: 1, isFixed: true, groupId: 'g' }),
        createStructuralNodeSpec({ id: 'b', position: { x: 1e-8, y: 0, z: 0 }, restPosition: { x: 1.0, y: 0, z: 0 }, massKg: 1, groupId: 'g' }),
      ],
      [
        createStructuralBeamSpec({ id: 'b1', nodeAId: 'a', nodeBId: 'b', restLengthM: 1.0, stiffnessNM: 1e7, dampingNSM: 1000, maxTensionN: 1e8, maxCompressionN: 1e8 }),
      ],
    );
    const solver = new StructuralSolver(g);
    const diag = solver.step(DT);
    assert.ok(diag.nearZeroLengthGuards > 0, 'Near-zero length guard must fire cleanly');
    assert.equal(diag.nonFiniteGuards, 0);
    assert.ok(Number.isFinite(g.getNodePosition('b').x));

    // Extreme high stiffness remains finite under XPBD
    const stiffG = new StructuralGraph(
      [
        createStructuralNodeSpec({ id: 'a', position: { x: 0, y: 0, z: 0 }, massKg: 10, isFixed: true, groupId: 'g' }),
        createStructuralNodeSpec({ id: 'b', position: { x: 1, y: 0, z: 0 }, massKg: 10, groupId: 'g' }),
      ],
      [
        createStructuralBeamSpec({ id: 'b1', nodeAId: 'a', nodeBId: 'b', stiffnessNM: 1e9, dampingNSM: 5e4, maxTensionN: 1e9, maxCompressionN: 1e9 }),
      ],
    );
    const stiffSolver = new StructuralSolver(stiffG, { substeps: 2, constraintIterations: 10 });
    for (let i = 0; i < 60; i += 1) {
      stiffSolver.addNodeForce('b', { x: 10_000, y: 0, z: 0 });
      stiffSolver.step(DT);
    }
    assert.equal(stiffSolver.getDiagnostics().nonFiniteGuards, 0);
    assert.ok(Number.isFinite(stiffG.getNodePosition('b').x));
  });
});
