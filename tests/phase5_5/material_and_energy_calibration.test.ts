import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_STRUCTURAL_MATERIALS,
  StructuralGraph,
  StructuralSolver,
  buildKX01StructuralChassis,
  createStructuralBeamSpec,
  createStructuralNodeSpec,
  deriveBeamLimitsFromMaterial,
  getStructuralMaterial,
  validateStructuralMaterial,
} from '../../src/simulation/index';

const DT = 1 / 120;

describe('Phase 5.5.1 — Single-Source Structural Material Calibration', () => {
  it('derives 100% of KX-01 beam limits from the single authoritative StructuralMaterial definition', () => {
    const build = buildKX01StructuralChassis();
    const mat = getStructuralMaterial(build.metadata.materialId);
    assert.ok(mat, 'KX-01 materialId must exist in DEFAULT_STRUCTURAL_MATERIALS');
    assert.equal(build.metadata.materialId, 'chassis_spaceframe_proto');
    assert.equal(build.metadata.effectiveSectionFactor, mat.sectionBucklingFactor);

    for (const beam of build.graph.beamSpecs) {
      assert.equal(beam.materialId, mat.id, `${beam.id}: materialId mismatch`);
      assert.ok(beam.crossSectionAreaM2 && beam.crossSectionAreaM2 > 0, `${beam.id}: area missing`);
      const expected = deriveBeamLimitsFromMaterial(mat, beam.crossSectionAreaM2);
      assert.ok(
        Math.abs(beam.maxTensionN - expected.maxTensionN) < 1e-6,
        `${beam.id}: maxTensionN ${beam.maxTensionN} !== derived ${expected.maxTensionN}`,
      );
      assert.ok(
        Math.abs(beam.maxCompressionN - expected.maxCompressionN) < 1e-6,
        `${beam.id}: maxCompressionN ${beam.maxCompressionN} !== derived ${expected.maxCompressionN}`,
      );
      assert.equal(beam.breakStrain, expected.breakStrain, `${beam.id}: breakStrain mismatch`);
      assert.equal(beam.hardeningRatio, expected.hardeningRatio, `${beam.id}: hardeningRatio mismatch`);
      assert.equal(
        beam.fractureStressMultiplier,
        expected.fractureStressMultiplier,
        `${beam.id}: fractureStressMultiplier mismatch`,
      );
    }

    // Verify exact SI consistency for a main rail member (A = 1.4e-3 m²)
    const sampleRail = build.graph.beamSpecs.find((b) => b.id.startsWith('rail_'));
    assert.ok(sampleRail && sampleRail.crossSectionAreaM2);
    const effYieldT = sampleRail.maxTensionN / sampleRail.crossSectionAreaM2;
    const effYieldC = sampleRail.maxCompressionN / sampleRail.crossSectionAreaM2;
    assert.ok(Math.abs(effYieldT - 140e6) < 1e-2, `Rail effective tensile yield ${effYieldT} Pa`);
    assert.ok(Math.abs(effYieldC - 110e6) < 1e-2, `Rail effective compressive yield ${effYieldC} Pa`);
  });

  it('propagates material selection changes directly to beam strengths and failure strains', () => {
    const steel = buildKX01StructuralChassis({ materialId: 'hsla_steel' });
    const alum = buildKX01StructuralChassis({ materialId: 'aluminum_6061' });
    const proto = buildKX01StructuralChassis({ materialId: 'chassis_spaceframe_proto' });

    const rSteel = steel.graph.beamSpecs.find((b) => b.id.startsWith('rail_'))!;
    const rAlum = alum.graph.beamSpecs.find((b) => b.id.startsWith('rail_'))!;
    const rProto = proto.graph.beamSpecs.find((b) => b.id.startsWith('rail_'))!;

    assert.ok(rSteel.maxTensionN > rAlum.maxTensionN, 'HSLA steel rail must exceed 6061-T6 tensile limit');
    assert.ok(rAlum.maxTensionN > rProto.maxTensionN, '6061-T6 nominal * 0.60 > proto * 0.50');
    assert.equal(rSteel.breakStrain, DEFAULT_STRUCTURAL_MATERIALS.hsla_steel.failureStrain);
    assert.equal(rAlum.breakStrain, DEFAULT_STRUCTURAL_MATERIALS.aluminum_6061.failureStrain);
    assert.equal(rProto.breakStrain, DEFAULT_STRUCTURAL_MATERIALS.chassis_spaceframe_proto.failureStrain);
  });

  it('rejects invalid yield, buckling, and hardening material parameters cleanly', () => {
    assert.throws(() =>
      validateStructuralMaterial({
        ...DEFAULT_STRUCTURAL_MATERIALS.mild_steel,
        sectionBucklingFactor: 1.5,
      }),
    );
    assert.throws(() =>
      validateStructuralMaterial({
        ...DEFAULT_STRUCTURAL_MATERIALS.mild_steel,
        yieldTensilePa: -10,
      }),
    );
    assert.throws(() =>
      validateStructuralMaterial({
        ...DEFAULT_STRUCTURAL_MATERIALS.mild_steel,
        hardeningRatio: 1.0,
      }),
    );
  });
});

describe('Phase 5.5.2 — Complete Structural Energy Accounting', () => {
  it('separates axial, bending, and torsional damping losses honestly without masking numerical residual', () => {
    // 1. Axial damped bar
    const gAx = new StructuralGraph(
      [
        createStructuralNodeSpec({ id: 'a', position: { x: 0, y: 0, z: 0 }, massKg: 10, isFixed: true, groupId: 'g' }),
        createStructuralNodeSpec({ id: 'b', position: { x: 1, y: 0, z: 0 }, massKg: 10, groupId: 'g' }),
      ],
      [
        createStructuralBeamSpec({
          id: 'bar',
          nodeAId: 'a',
          nodeBId: 'b',
          stiffnessNM: 2e4,
          dampingNSM: 120,
          maxTensionN: 1e6,
          maxCompressionN: 1e6,
        }),
      ],
    );
    const sAx = new StructuralSolver(gAx, { substeps: 4, constraintIterations: 12 });
    gAx.pos[3] = 1.08;
    sAx.rebaselineEnergy();
    const e0Ax = sAx.getDiagnostics().energy.totalMechanicalEnergyJ;
    for (let i = 0; i < 60; i += 1) sAx.step(DT);
    const eAx = sAx.getDiagnostics().energy;
    assert.ok(eAx.axialDampingEnergyLossJ > 0.1, 'Expected axial damping loss > 0');
    assert.equal(eAx.bendingDampingEnergyLossJ, 0);
    assert.equal(eAx.torsionalDampingEnergyLossJ, 0);
    assert.equal(eAx.dampingEnergyLossJ, eAx.axialDampingEnergyLossJ);
    assert.equal(eAx.totalPhysicalDissipationJ, eAx.dampingEnergyLossJ + eAx.plasticWorkJ + eAx.fractureEnergyJ);
    assert.equal(eAx.numericalResidualJ, eAx.energyBalanceErrorJ);
    assert.ok(eAx.totalMechanicalEnergyJ < e0Ax, 'Damped axial oscillation must lose mechanical energy');

    // 2. Bending damped 3-node straight beam
    const gB = new StructuralGraph(
      [
        createStructuralNodeSpec({ id: 'a', position: { x: -1, y: 0, z: 0 }, massKg: 10, isFixed: true, groupId: 'g' }),
        createStructuralNodeSpec({ id: 'p', position: { x: 0, y: 0, z: 0 }, massKg: 10, groupId: 'g' }),
        createStructuralNodeSpec({ id: 'b', position: { x: 1, y: 0, z: 0 }, massKg: 10, isFixed: true, groupId: 'g' }),
      ],
      [
        createStructuralBeamSpec({ id: 'b0', nodeAId: 'a', nodeBId: 'p', stiffnessNM: 5e5, dampingNSM: 0, maxTensionN: 1e6, maxCompressionN: 1e6 }),
        createStructuralBeamSpec({ id: 'b1', nodeAId: 'p', nodeBId: 'b', stiffnessNM: 5e5, dampingNSM: 0, maxTensionN: 1e6, maxCompressionN: 1e6 }),
      ],
    );
    const sB = new StructuralSolver(
      gB,
      { substeps: 4, constraintIterations: 12 },
      true,
      {
        bendingConstraints: [
          { id: 'bend_0', nodeAId: 'a', pivotNodeId: 'p', nodeBId: 'b', stiffnessNM: 5e4, dampingNSM: 200 },
        ],
      },
    );
    gB.pos[5] = 0.08;
    sB.rebaselineEnergy();
    for (let i = 0; i < 60; i += 1) sB.step(DT);
    const eB = sB.getDiagnostics().energy;
    assert.ok(eB.bendingDampingEnergyLossJ > 0.1, 'Expected bending damping loss > 0');
    assert.equal(
      eB.dampingEnergyLossJ,
      eB.axialDampingEnergyLossJ + eB.bendingDampingEnergyLossJ + eB.torsionalDampingEnergyLossJ,
    );

    // 3. Torsional damped frame
    const gT = new StructuralGraph(
      [
        createStructuralNodeSpec({ id: 'fl', position: { x: 1, y: 0.5, z: 0 }, massKg: 10, groupId: 'g' }),
        createStructuralNodeSpec({ id: 'fr', position: { x: 1, y: -0.5, z: 0 }, massKg: 10, groupId: 'g' }),
        createStructuralNodeSpec({ id: 'rl', position: { x: -1, y: 0.5, z: 0 }, massKg: 10, isFixed: true, groupId: 'g' }),
        createStructuralNodeSpec({ id: 'rr', position: { x: -1, y: -0.5, z: 0 }, massKg: 10, isFixed: true, groupId: 'g' }),
      ],
      [
        createStructuralBeamSpec({ id: 'l', nodeAId: 'fl', nodeBId: 'rl', stiffnessNM: 5e5, dampingNSM: 0, maxTensionN: 1e6, maxCompressionN: 1e6 }),
        createStructuralBeamSpec({ id: 'r', nodeAId: 'fr', nodeBId: 'rr', stiffnessNM: 5e5, dampingNSM: 0, maxTensionN: 1e6, maxCompressionN: 1e6 }),
        createStructuralBeamSpec({ id: 'f', nodeAId: 'fl', nodeBId: 'fr', stiffnessNM: 5e5, dampingNSM: 0, maxTensionN: 1e6, maxCompressionN: 1e6 }),
        createStructuralBeamSpec({ id: 'bk', nodeAId: 'rl', nodeBId: 'rr', stiffnessNM: 5e5, dampingNSM: 0, maxTensionN: 1e6, maxCompressionN: 1e6 }),
      ],
    );
    const sT = new StructuralSolver(
      gT,
      { substeps: 4, constraintIterations: 12 },
      true,
      {
        torsionConstraints: [
          {
            id: 'tor_0',
            frontLeftNodeId: 'fl',
            frontRightNodeId: 'fr',
            rearLeftNodeId: 'rl',
            rearRightNodeId: 'rr',
            stiffnessNmPerRad: 4e4,
            dampingNmSPerRad: 300,
          },
        ],
      },
    );
    sT.applyNodeImpulse('fl', { x: 0, y: 0, z: 30 });
    sT.applyNodeImpulse('fr', { x: 0, y: 0, z: -30 });
    for (let i = 0; i < 60; i += 1) sT.step(DT);
    const eT = sT.getDiagnostics().energy;
    assert.ok(eT.torsionalDampingEnergyLossJ > 0.05, 'Expected torsional damping loss > 0');
    assert.equal(
      eT.dampingEnergyLossJ,
      eT.axialDampingEnergyLossJ + eT.bendingDampingEnergyLossJ + eT.torsionalDampingEnergyLossJ,
    );
  });

  it('tracks plastic work and fracture energy release exactly once with clean reset', () => {
    const g = new StructuralGraph(
      [
        createStructuralNodeSpec({ id: 'a', position: { x: 0, y: 0, z: 0 }, massKg: 10, isFixed: true, groupId: 'g' }),
        createStructuralNodeSpec({ id: 'b', position: { x: 1, y: 0, z: 0 }, massKg: 10, groupId: 'g' }),
      ],
      [
        createStructuralBeamSpec({
          id: 'bar',
          nodeAId: 'a',
          nodeBId: 'b',
          stiffnessNM: 1e5,
          dampingNSM: 250,
          maxTensionN: 2000,
          maxCompressionN: 2000,
          breakStrain: 0.12,
        }),
      ],
    );
    const solver = new StructuralSolver(g, {
      substeps: 2,
      constraintIterations: 8,
      enablePlasticity: true,
      enableBeamBreaking: true,
    });

    for (let i = 0; i < 60; i += 1) {
      if (solver.getDiagnostics().brokenBeamCount === 0) {
        solver.addNodeForce('b', { x: 12_000, y: 0, z: 0 });
      }
      solver.step(DT);
    }
    const eBreak = solver.getDiagnostics().energy;
    assert.equal(solver.getDiagnostics().brokenBeamCount, 1);
    assert.ok(eBreak.plasticWorkJ > 0, `Expected plastic work > 0 (got ${eBreak.plasticWorkJ})`);
    assert.ok(eBreak.fractureEnergyJ > 0, `Expected fracture energy release > 0 (got ${eBreak.fractureEnergyJ})`);

    // Step additional ticks after fracture — fracture energy MUST NOT double-count
    for (let i = 0; i < 20; i += 1) solver.step(DT);
    const eAfter = solver.getDiagnostics().energy;
    assert.equal(eAfter.fractureEnergyJ, eBreak.fractureEnergyJ, 'Fracture energy must never double-count');

    // Reset zeroes all energy accumulators cleanly
    solver.reset();
    const eReset = solver.getDiagnostics().energy;
    assert.equal(eReset.axialDampingEnergyLossJ, 0);
    assert.equal(eReset.bendingDampingEnergyLossJ, 0);
    assert.equal(eReset.torsionalDampingEnergyLossJ, 0);
    assert.equal(eReset.dampingEnergyLossJ, 0);
    assert.equal(eReset.plasticWorkJ, 0);
    assert.equal(eReset.fractureEnergyJ, 0);
    assert.equal(eReset.totalPhysicalDissipationJ, 0);
    assert.equal(eReset.numericalResidualJ, 0);

    console.log('\n[Phase 5.5.2 Energy Accounting Summary — Single Bar Plastic + Fracture]');
    console.log(
      `  Wp=${eBreak.plasticWorkJ.toFixed(2)}J | Wf=${eBreak.fractureEnergyJ.toFixed(2)}J | Wd_ax=${eBreak.axialDampingEnergyLossJ.toFixed(2)}J | Wext=${eBreak.externalWorkJ.toFixed(2)}J | res=${eBreak.numericalResidualJ.toFixed(2)}J`,
    );
  });
});
