import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_STRUCTURAL_MATERIALS,
  StructuralGraph,
  computeAxialStiffnessNM,
  createStructuralBeamSpec,
  createStructuralNodeSpec,
  findConnectedComponents,
  validateStructuralMaterial,
  validateStructuralTopology,
} from '../../src/simulation/index';

describe('Phase 5.2.1 — Structural Node, Beam, Material & Graph Model', () => {
  it('validates nodes and rejects invalid mass, non-finite coordinates, or empty ids', () => {
    const n = createStructuralNodeSpec({
      id: 'n1',
      position: { x: 1, y: 2, z: 3 },
      massKg: 10,
      groupId: 'frame',
    });
    assert.equal(n.isFixed, false);
    assert.deepEqual(n.restPosition, { x: 1, y: 2, z: 3 });

    assert.throws(
      () => createStructuralNodeSpec({ id: '', position: { x: 0, y: 0, z: 0 }, massKg: 1, groupId: 'g' }),
      RangeError,
    );
    assert.throws(
      () => createStructuralNodeSpec({ id: 'bad', position: { x: Number.NaN, y: 0, z: 0 }, massKg: 1, groupId: 'g' }),
      RangeError,
    );
    assert.throws(
      () => createStructuralNodeSpec({ id: 'badm', position: { x: 0, y: 0, z: 0 }, massKg: 0, isFixed: false, groupId: 'g' }),
      RangeError,
    );
    // Fixed node may have zero mass and always has invMass = 0
    const fixed = createStructuralNodeSpec({ id: 'f1', position: { x: 0, y: 0, z: 0 }, massKg: 0, isFixed: true, groupId: 'g' });
    const g = new StructuralGraph([fixed], []);
    assert.equal(g.invMass[0], 0);
  });

  it('validates beams, forbids self-links, and computes axial stiffness k = E*A/L0', () => {
    assert.throws(
      () =>
        createStructuralBeamSpec({
          id: 'self',
          nodeAId: 'a',
          nodeBId: 'a',
          stiffnessNM: 1000,
          dampingNSM: 10,
          maxTensionN: 100,
          maxCompressionN: 100,
        }),
      RangeError,
    );
    assert.throws(
      () =>
        createStructuralBeamSpec({
          id: 'negk',
          nodeAId: 'a',
          nodeBId: 'b',
          stiffnessNM: -100,
          dampingNSM: 10,
          maxTensionN: 100,
          maxCompressionN: 100,
        }),
      RangeError,
    );

    const k = computeAxialStiffnessNM(DEFAULT_STRUCTURAL_MATERIALS.mild_steel, 1e-3, 1.0);
    assert.equal(k, 200e6);
    assert.throws(
      () =>
        validateStructuralMaterial({
          id: 'bad',
          name: 'Bad',
          youngsModulusPa: -1,
          densityKgM3: 1000,
          tensileStrengthPa: 1e6,
          compressiveStrengthPa: 1e6,
          dampingRatio: 0.1,
          failureStrain: 0.1,
          provenance: 'ESTIMATED',
          provenanceNote: 'invalid',
        }),
      RangeError,
    );
  });

  it('rejects duplicate IDs, missing node references, and unsafe node removals', () => {
    const a = createStructuralNodeSpec({ id: 'a', position: { x: 0, y: 0, z: 0 }, massKg: 5, groupId: 'g' });
    const b = createStructuralNodeSpec({ id: 'b', position: { x: 1, y: 0, z: 0 }, massKg: 5, groupId: 'g' });
    const beam = createStructuralBeamSpec({
      id: 'b1',
      nodeAId: 'a',
      nodeBId: 'b',
      stiffnessNM: 10000,
      dampingNSM: 50,
      maxTensionN: 5000,
      maxCompressionN: 5000,
    });

    assert.throws(() => new StructuralGraph([a, a], []), RangeError);
    assert.throws(
      () =>
        new StructuralGraph(
          [a, b],
          [
            {
              ...beam,
              nodeBId: 'missing',
            },
          ],
        ),
      RangeError,
    );

    const g = new StructuralGraph([b, a], [beam]);
    // Sorted deterministically by ID
    assert.equal(g.nodeSpecs[0].id, 'a');
    assert.equal(g.nodeSpecs[1].id, 'b');
    // Removing node 'a' without cascade must throw
    assert.throws(() => g.withRemovedNode('a', false), RangeError);
    const trimmed = g.withRemovedNode('a', true);
    assert.equal(trimmed.nodeCount, 1);
    assert.equal(trimmed.beamCount, 0);
  });

  it('detects connected components, isolated nodes, and topology integrity', () => {
    const nodes = [
      createStructuralNodeSpec({ id: 'n1', position: { x: 0, y: 0, z: 0 }, massKg: 1, groupId: 'c1' }),
      createStructuralNodeSpec({ id: 'n2', position: { x: 1, y: 0, z: 0 }, massKg: 1, groupId: 'c1' }),
      createStructuralNodeSpec({ id: 'n3', position: { x: 5, y: 0, z: 0 }, massKg: 1, groupId: 'c2' }),
      createStructuralNodeSpec({ id: 'n4', position: { x: 6, y: 0, z: 0 }, massKg: 1, groupId: 'c2' }),
      createStructuralNodeSpec({ id: 'iso', position: { x: 10, y: 0, z: 0 }, massKg: 1, groupId: 'c3' }),
    ];
    const beams = [
      createStructuralBeamSpec({ id: 'b1', nodeAId: 'n1', nodeBId: 'n2', stiffnessNM: 5000, dampingNSM: 10, maxTensionN: 1000, maxCompressionN: 1000 }),
      createStructuralBeamSpec({ id: 'b2', nodeAId: 'n3', nodeBId: 'n4', stiffnessNM: 5000, dampingNSM: 10, maxTensionN: 1000, maxCompressionN: 1000 }),
    ];
    const g = new StructuralGraph(nodes, beams);
    const comps = findConnectedComponents(g);
    assert.equal(comps.length, 3);
    const report = validateStructuralTopology(g);
    assert.equal(report.valid, true);
    assert.deepEqual(report.isolatedNodeIds, ['iso']);
    assert.deepEqual(report.groups, ['c1', 'c2', 'c3']);
  });
});
