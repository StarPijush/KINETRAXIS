import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  StructuralGraph,
  StructuralSolver,
  createStructuralBeamSpec,
  createStructuralNodeSpec,
} from '../../src/simulation/index';

const DT = 1 / 120;

function makeSingleBar(opts: {
  stiffnessNM?: number;
  maxTensionN?: number;
  maxCompressionN?: number;
  breakStrain?: number;
  hardeningRatio?: number;
  fractureStressMultiplier?: number;
  enablePlasticity?: boolean;
  enableBeamBreaking?: boolean;
}) {
  const graph = new StructuralGraph(
    [
      createStructuralNodeSpec({ id: 'a', position: { x: 0, y: 0, z: 0 }, massKg: 10, isFixed: true, groupId: 'bar' }),
      createStructuralNodeSpec({ id: 'b', position: { x: 1, y: 0, z: 0 }, massKg: 10, isFixed: false, groupId: 'bar' }),
    ],
    [
      createStructuralBeamSpec({
        id: 'bar_0',
        nodeAId: 'a',
        nodeBId: 'b',
        stiffnessNM: opts.stiffnessNM ?? 1e5,
        dampingNSM: 600,
        crossSectionAreaM2: 1e-4,
        maxTensionN: opts.maxTensionN ?? 2000,
        maxCompressionN: opts.maxCompressionN ?? 2000,
        breakStrain: opts.breakStrain ?? 0.35,
        hardeningRatio: opts.hardeningRatio ?? 0.15,
        fractureStressMultiplier: opts.fractureStressMultiplier ?? 1.8,
      }),
    ],
  );
  const solver = new StructuralSolver(graph, {
    substeps: 2,
    constraintIterations: 10,
    enablePlasticity: opts.enablePlasticity ?? true,
    enableBeamBreaking: opts.enableBeamBreaking ?? false,
  });
  return { graph, solver };
}

describe('Phase 5.3.3 — Elastoplastic Deformation', () => {
  it('produces zero plastic strain below yield and full elastic recovery on release', () => {
    const { graph, solver } = makeSingleBar({ stiffnessNM: 1e5, maxTensionN: 5000, enablePlasticity: true });
    for (let i = 0; i < 60; i += 1) {
      solver.addNodeForce('b', { x: 2000, y: 0, z: 0 });
      solver.step(DT);
    }
    assert.equal(graph.beamPlasticStrain[0], 0);
    assert.equal(solver.getDiagnostics().yieldedBeamCount, 0);
    for (let i = 0; i < 180; i += 1) solver.step(DT);
    assert.ok(Math.abs(graph.getNodePosition('b').x - 1.0) < 1e-3, 'Elastic load must recover fully');
    assert.equal(solver.getDiagnostics().energy.plasticWorkJ, 0);
  });

  it('retains permanent plastic displacement after unloading beyond yield threshold', () => {
    const { graph, solver } = makeSingleBar({ stiffnessNM: 1e5, maxTensionN: 2000, hardeningRatio: 0.15, enablePlasticity: true });
    for (let i = 0; i < 60; i += 1) {
      solver.addNodeForce('b', { x: 8000, y: 0, z: 0 });
      solver.step(DT);
    }
    const peakLen = graph.getNodePosition('b').x;
    const peakPlastic = graph.beamPlasticStrain[0];
    assert.ok(peakPlastic > 0.01, `Expected positive plastic strain above yield (got ${peakPlastic})`);
    assert.ok(solver.getDiagnostics().energy.plasticWorkJ > 0);
    assert.equal(solver.getDiagnostics().yieldedBeamCount, 1);
    assert.equal(solver.getDiagnostics().brokenBeamCount, 0, 'Yielding must remain distinct from fracture');

    // Fully unload and let settle
    for (let i = 0; i < 200; i += 1) solver.step(DT);
    const unloadedLen = graph.getNodePosition('b').x;
    assert.ok(unloadedLen > 1.01, `Permanent elongation must remain after unloading (got ${unloadedLen})`);
    assert.ok(unloadedLen < peakLen, 'Elastic portion must still recover on unloading');
    assert.ok(Math.abs(graph.beamRestLen[0] - unloadedLen) < 5e-3);
  });

  it('shows smaller permanent deformation for higher yield strength and accumulates damage across cycles', () => {
    const weak = makeSingleBar({ stiffnessNM: 1e5, maxTensionN: 1500, enablePlasticity: true });
    const strong = makeSingleBar({ stiffnessNM: 1e5, maxTensionN: 5000, enablePlasticity: true });
    for (let i = 0; i < 50; i += 1) {
      weak.solver.addNodeForce('b', { x: 7000, y: 0, z: 0 });
      strong.solver.addNodeForce('b', { x: 7000, y: 0, z: 0 });
      weak.solver.step(DT);
      strong.solver.step(DT);
    }
    assert.ok(
      weak.graph.beamPlasticStrain[0] > strong.graph.beamPlasticStrain[0],
      `Weak bar (${weak.graph.beamPlasticStrain[0]}) must deform more plastically than strong bar (${strong.graph.beamPlasticStrain[0]})`,
    );

    // Reversed cyclic plasticity check (tension + compression exceeds elastic shakedown range)
    const cyc = makeSingleBar({ stiffnessNM: 1e5, maxTensionN: 1500, maxCompressionN: 1500, enablePlasticity: true });
    let dmgAfter1 = 0;
    for (let cycle = 0; cycle < 3; cycle += 1) {
      const sign = cycle % 2 === 0 ? 1 : -1;
      for (let i = 0; i < 20; i += 1) {
        cyc.solver.addNodeForce('b', { x: 2600 * sign, y: 0, z: 0 });
        cyc.solver.step(DT);
      }
      if (cycle === 0) dmgAfter1 = cyc.graph.beamAccumulatedDamage[0];
      for (let i = 0; i < 30; i += 1) cyc.solver.step(DT);
    }
    assert.ok(dmgAfter1 > 0 && dmgAfter1 < 1, `Cycle 1 should cause partial damage (got ${dmgAfter1})`);
    assert.ok(cyc.graph.beamAccumulatedDamage[0] > dmgAfter1, `Repeated plastic cycles must accumulate damage (after1=${dmgAfter1}, final=${cyc.graph.beamAccumulatedDamage[0]})`);
  });
});

describe('Phase 5.3.4 — Controlled Fracture & Failure Events', () => {
  it('triggers tensile fracture above strain limit, stops bearing load, records event, and updates connected components', () => {
    const { graph, solver } = makeSingleBar({
      stiffnessNM: 1e5,
      maxTensionN: 2000,
      breakStrain: 0.12,
      enablePlasticity: true,
      enableBeamBreaking: true,
    });
    assert.equal(solver.getDiagnostics().connectedComponentCount, 1);

    for (let i = 0; i < 120; i += 1) {
      solver.addNodeForce('b', { x: 25_000, y: 0, z: 0 });
      solver.step(DT);
    }

    const diag = solver.getDiagnostics();
    const events = solver.getFractureEvents();
    assert.equal(diag.brokenBeamCount, 1);
    assert.equal(diag.fractureEventsCount, 1);
    assert.equal(events[0].beamId, 'bar_0');
    assert.equal(events[0].cause, 'strain');
    assert.equal(events[0].connectedComponentsAfter, 2);
    assert.equal(diag.connectedComponentCount, 2);
    assert.equal(graph.beamAxialForce[0], 0, 'Broken beam must stop bearing load');
    assert.equal(graph.beamStressEstimate[0], 0);
    assert.equal(diag.nonFiniteGuards, 0);

    // Ensure further stepping does not duplicate fracture events or blow up
    const xAfterBreak = graph.getNodePosition('b').x;
    for (let i = 0; i < 30; i += 1) {
      solver.step(DT);
    }
    assert.equal(solver.getFractureEvents().length, 1);
    assert.ok(Number.isFinite(graph.getNodePosition('b').x));
    assert.ok(graph.getNodePosition('b').x >= xAfterBreak, 'Broken bar no longer pulls node b back');
  });

  it('triggers compressive fracture distinctly under heavy crushing load', () => {
    const { graph, solver } = makeSingleBar({
      stiffnessNM: 1e5,
      maxCompressionN: 1800,
      breakStrain: 0.12,
      enablePlasticity: true,
      enableBeamBreaking: true,
    });
    for (let i = 0; i < 120; i += 1) {
      solver.addNodeForce('b', { x: -25_000, y: 0, z: 0 });
      solver.step(DT);
    }
    assert.equal(solver.getDiagnostics().brokenBeamCount, 1);
    assert.equal(solver.getFractureEvents().length, 1);
    assert.ok(graph.beamStrain[0] < 0, 'Compressive fracture must occur at negative strain');
    assert.equal(graph.beamAxialForce[0], 0);
  });

  it('keeps fracture event ordering deterministic across identical runs', () => {
    const runPair = () => {
      const nodes = [
        createStructuralNodeSpec({ id: 'a', position: { x: 0, y: 0, z: 0 }, massKg: 10, isFixed: true, groupId: 'g' }),
        createStructuralNodeSpec({ id: 'b', position: { x: 1, y: 0, z: 0 }, massKg: 10, isFixed: false, groupId: 'g' }),
        createStructuralNodeSpec({ id: 'c', position: { x: 1, y: 1, z: 0 }, massKg: 10, isFixed: false, groupId: 'g' }),
      ];
      const beams = [
        createStructuralBeamSpec({ id: 'beam_b', nodeAId: 'a', nodeBId: 'b', stiffnessNM: 1e5, dampingNSM: 400, maxTensionN: 1500, maxCompressionN: 1500, breakStrain: 0.08 }),
        createStructuralBeamSpec({ id: 'beam_a', nodeAId: 'a', nodeBId: 'c', stiffnessNM: 1e5, dampingNSM: 400, maxTensionN: 1500, maxCompressionN: 1500, breakStrain: 0.08 }),
      ];
      const solver = new StructuralSolver(new StructuralGraph(nodes, beams), {
        substeps: 2,
        constraintIterations: 8,
        enablePlasticity: true,
        enableBeamBreaking: true,
      });
      for (let i = 0; i < 80; i += 1) {
        solver.addNodeForce('b', { x: 20_000, y: 0, z: 0 });
        solver.addNodeForce('c', { x: 20_000, y: 20_000, z: 0 });
        solver.step(DT);
      }
      return solver.getFractureEvents();
    };

    const e1 = runPair();
    const e2 = runPair();
    assert.deepEqual(e1, e2);
    assert.equal(e1.length, 2);
  });
});
