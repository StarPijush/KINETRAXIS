import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  StructuralSolver,
  buildKX01StructuralChassis,
} from '../../src/simulation/index';

const DT = 1 / 120;

describe('Phase 5.2.6 — Structural Determinism Regression', () => {
  it('produces bit-exact node positions, velocities, strains, and energies across repeated runs', () => {
    const runOnce = () => {
      const chassis = buildKX01StructuralChassis({ pinAxleMounts: true });
      const solver = new StructuralSolver(chassis.graph, {
        substeps: 2,
        constraintIterations: 10,
        gravityZMS2: 9.80665,
      });
      for (let tick = 0; tick < 120; tick += 1) {
        if (tick < 35) {
          solver.addNodeForce('f_bmp_ll', { x: -40_000, y: -5_000, z: 0 });
          solver.addNodeForce('f_bmp_lr', { x: -40_000, y: 5_000, z: 0 });
        }
        solver.step(DT);
      }
      const d = solver.getDiagnostics();
      return {
        nodeIds: chassis.graph.nodeSpecs.map((n) => n.id),
        beamIds: chassis.graph.beamSpecs.map((b) => b.id),
        pos: Array.from(chassis.graph.pos),
        vel: Array.from(chassis.graph.vel),
        strain: Array.from(chassis.graph.beamStrain),
        energy: d.energy,
      };
    };

    const r1 = runOnce();
    const r2 = runOnce();

    assert.deepEqual(r1.nodeIds, r2.nodeIds);
    assert.deepEqual(r1.beamIds, r2.beamIds);
    assert.deepEqual(r1.pos, r2.pos);
    assert.deepEqual(r1.vel, r2.vel);
    assert.deepEqual(r1.strain, r2.strain);
    assert.deepEqual(r1.energy, r2.energy);
  });
});
