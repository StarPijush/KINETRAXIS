import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  StructuralGraph,
  StructuralSolver,
  createStructuralBeamSpec,
  createStructuralNodeSpec,
} from '../../src/simulation/index';

const DT = 1 / 120;

describe('Phase 5.2.2 — XPBD Beam Constraints & Damping Solver', () => {
  it('converges single beam tension and compression toward analytical equilibrium', () => {
    const k = 20_000;
    const F = 2_000; // Expected static extension = F / k = 0.10 m
    const g = new StructuralGraph(
      [
        createStructuralNodeSpec({ id: 'anchor', position: { x: 0, y: 0, z: 0 }, massKg: 10, isFixed: true, groupId: 'g' }),
        createStructuralNodeSpec({ id: 'tip', position: { x: 1, y: 0, z: 0 }, massKg: 10, groupId: 'g' }),
      ],
      [
        createStructuralBeamSpec({
          id: 'b1',
          nodeAId: 'anchor',
          nodeBId: 'tip',
          stiffnessNM: k,
          dampingNSM: 600,
          maxTensionN: 50_000,
          maxCompressionN: 50_000,
        }),
      ],
    );

    const solver = new StructuralSolver(g, { substeps: 2, constraintIterations: 8 });
    for (let i = 0; i < 360; i += 1) {
      solver.addNodeForce('tip', { x: F, y: 0, z: 0 });
      solver.step(DT);
    }
    const ext = g.getNodePosition('tip').x - 1.0;
    assert.ok(Math.abs(ext - F / k) < 0.005, `Expected tension ext ~0.10 m, got ${ext}`);
    assert.deepEqual(g.getNodePosition('anchor'), { x: 0, y: 0, z: 0 });

    // Compression
    g.reset();
    solver.reset();
    for (let i = 0; i < 360; i += 1) {
      solver.addNodeForce('tip', { x: -F, y: 0, z: 0 });
      solver.step(DT);
    }
    const comp = g.getNodePosition('tip').x - 1.0;
    assert.ok(Math.abs(comp + F / k) < 0.005, `Expected compression ~-0.10 m, got ${comp}`);
  });

  it('enforces tension-only and compression-only beam modes strictly', () => {
    const makeSingleMode = (mode: 'tension_only' | 'compression_only') =>
      new StructuralGraph(
        [
          createStructuralNodeSpec({ id: 'a', position: { x: 0, y: 0, z: 0 }, massKg: 1, isFixed: true, groupId: 'g' }),
          createStructuralNodeSpec({ id: 'b', position: { x: 1, y: 0, z: 0 }, massKg: 5, groupId: 'g' }),
        ],
        [
          createStructuralBeamSpec({
            id: 'b1',
            nodeAId: 'a',
            nodeBId: 'b',
            mode,
            stiffnessNM: 50_000,
            dampingNSM: 0,
            maxTensionN: 100_000,
            maxCompressionN: 100_000,
          }),
        ],
      );

    // Tension-only pushed into compression must offer zero resistance
    const tGraph = makeSingleMode('tension_only');
    const tSolver = new StructuralSolver(tGraph);
    tSolver.applyNodeImpulse('b', { x: -10, y: 0, z: 0 });
    tSolver.step(DT);
    assert.ok(tGraph.beamAxialForce[0] === 0, 'Tension-only beam must carry zero compression force');
    assert.ok(tGraph.getNodePosition('b').x < 0.99);

    // Compression-only pulled into tension must offer zero resistance
    const cGraph = makeSingleMode('compression_only');
    const cSolver = new StructuralSolver(cGraph);
    cSolver.applyNodeImpulse('b', { x: 10, y: 0, z: 0 });
    cSolver.step(DT);
    assert.ok(cGraph.beamAxialForce[0] === 0, 'Compression-only beam must carry zero tension force');
    assert.ok(cGraph.getNodePosition('b').x > 1.01);
  });

  it('reduces oscillation amplitude monotonically across undamped -> low -> moderate -> high damping', () => {
    const measureResidualEnergy = (dampingNSM: number): number => {
      const g = new StructuralGraph(
        [
          createStructuralNodeSpec({ id: 'a', position: { x: 0, y: 0, z: 0 }, massKg: 10, isFixed: true, groupId: 'g' }),
          createStructuralNodeSpec({ id: 'b', position: { x: 1.15, y: 0, z: 0 }, restPosition: { x: 1.0, y: 0, z: 0 }, massKg: 10, groupId: 'g' }),
        ],
        [
          createStructuralBeamSpec({
            id: 'b1',
            nodeAId: 'a',
            nodeBId: 'b',
            stiffnessNM: 10_000,
            dampingNSM,
            maxTensionN: 100_000,
            maxCompressionN: 100_000,
          }),
        ],
      );
      const solver = new StructuralSolver(g, { substeps: 2, constraintIterations: 8 });
      for (let i = 0; i < 180; i += 1) {
        solver.step(DT);
      }
      return solver.getDiagnostics().energy.totalMechanicalEnergyJ;
    };

    const eUndamped = measureResidualEnergy(0);
    const eLow = measureResidualEnergy(20);
    const eMod = measureResidualEnergy(150);
    const eHigh = measureResidualEnergy(800);

    assert.ok(eLow < eUndamped, `Low damping (${eLow}) should decay below undamped (${eUndamped})`);
    assert.ok(eMod < eLow, `Moderate damping (${eMod}) should decay below low (${eLow})`);
    assert.ok(eHigh < eMod, `High damping (${eHigh}) should decay below moderate (${eMod})`);
  });

  it('supports optional beam breaking when strain exceeds breakStrain and tracks updated components', () => {
    const g = new StructuralGraph(
      [
        createStructuralNodeSpec({ id: 'a', position: { x: 0, y: 0, z: 0 }, massKg: 1, isFixed: true, groupId: 'g' }),
        createStructuralNodeSpec({ id: 'b', position: { x: 1, y: 0, z: 0 }, massKg: 1, groupId: 'g' }),
      ],
      [
        createStructuralBeamSpec({
          id: 'b1',
          nodeAId: 'a',
          nodeBId: 'b',
          stiffnessNM: 500,
          dampingNSM: 0,
          maxTensionN: 100,
          maxCompressionN: 100,
          breakStrain: 0.2,
        }),
      ],
    );
    const solver = new StructuralSolver(g, { enableBeamBreaking: true });
    for (let i = 0; i < 60; i += 1) {
      solver.addNodeForce('b', { x: 500, y: 0, z: 0 });
      solver.step(DT);
    }
    const diag = solver.getDiagnostics();
    assert.equal(diag.brokenBeamCount, 1);
    assert.equal(diag.connectedComponentCount, 2);
  });
});
