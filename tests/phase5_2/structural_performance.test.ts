import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  StructuralGraph,
  StructuralSolver,
  buildKX01StructuralChassis,
  createStructuralBeamSpec,
  createStructuralNodeSpec,
  type StructuralBeamSpec,
  type StructuralNodeSpec,
} from '../../src/simulation/index';

const DT = 1 / 120;

function makeGridTruss(nx: number, ny: number, nz: number): StructuralGraph {
  const nodes: StructuralNodeSpec[] = [];
  const beams: StructuralBeamSpec[] = [];
  const idOf = (x: number, y: number, z: number) => `g_${x}_${y}_${z}`;

  for (let z = 0; z < nz; z += 1) {
    for (let y = 0; y < ny; y += 1) {
      for (let x = 0; x < nx; x += 1) {
        nodes.push(
          createStructuralNodeSpec({
            id: idOf(x, y, z),
            position: { x: x * 0.5, y: y * 0.5, z: z * 0.5 },
            massKg: 10,
            isFixed: z === 0 && (x === 0 || x === nx - 1) && (y === 0 || y === ny - 1),
            groupId: 'synthetic',
          }),
        );
      }
    }
  }

  let seq = 0;
  const link = (a: string, b: string) => {
    seq += 1;
    beams.push(
      createStructuralBeamSpec({
        id: `b_${String(seq).padStart(4, '0')}`,
        nodeAId: a,
        nodeBId: b,
        stiffnessNM: 1.5e6,
        dampingNSM: 900,
        maxTensionN: 200_000,
        maxCompressionN: 200_000,
      }),
    );
  };

  for (let z = 0; z < nz; z += 1) {
    for (let y = 0; y < ny; y += 1) {
      for (let x = 0; x < nx; x += 1) {
        const cur = idOf(x, y, z);
        if (x + 1 < nx) link(cur, idOf(x + 1, y, z));
        if (y + 1 < ny) link(cur, idOf(x, y + 1, z));
        if (z + 1 < nz) link(cur, idOf(x, y, z + 1));
        if (x + 1 < nx && y + 1 < ny) link(cur, idOf(x + 1, y + 1, z));
      }
    }
  }

  return new StructuralGraph(nodes, beams);
}

function summarize(samples: number[]): { median: number; min: number; max: number } {
  const sorted = [...samples].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) * 0.5 : sorted[mid];
  return { median, min: sorted[0], max: sorted[sorted.length - 1] };
}

describe('Phase 5.2.6 — Structural Performance Benchmarks (120 Hz Budget = 8.33 ms)', () => {
  it('measures median and spread across small frame, KX-01 chassis, medium truss, and large synthetic graph', () => {
    const cases: Array<{ name: string; graph: StructuralGraph }> = [
      { name: 'Small Frame (8N)', graph: makeGridTruss(2, 2, 2) },
      { name: 'KX-01 Chassis', graph: buildKX01StructuralChassis({ pinAxleMounts: true }).graph },
      { name: 'Medium Truss (60N)', graph: makeGridTruss(5, 4, 3) },
      { name: 'Large Truss (125N)', graph: makeGridTruss(5, 5, 5) },
    ];

    console.log('\n[Phase 5.2.6 Structural Benchmark — 40-tick median (min..max) @ 120 Hz, 2 substeps x 8 iters]');
    for (const c of cases) {
      const solver = new StructuralSolver(c.graph, {
        substeps: 2,
        constraintIterations: 8,
        gravityZMS2: 9.80665,
      });

      // Warm up 5 ticks to stabilize JIT
      for (let w = 0; w < 5; w += 1) solver.step(DT);

      const totalSamples: number[] = [];
      const nodeSamples: number[] = [];
      const solveSamples: number[] = [];
      const metricSamples: number[] = [];

      for (let i = 0; i < 40; i += 1) {
        const d = solver.step(DT);
        totalSamples.push(d.totalStepTimeMs);
        nodeSamples.push(d.nodeUpdateTimeMs);
        solveSamples.push(d.constraintSolverTimeMs);
        metricSamples.push(d.beamConstraintTimeMs);
      }

      const t = summarize(totalSamples);
      const n = summarize(nodeSamples);
      const s = summarize(solveSamples);
      const m = summarize(metricSamples);

      assert.ok(Number.isFinite(t.median) && t.median >= 0);
      assert.equal(solver.getDiagnostics().nonFiniteGuards, 0);

      console.log(
        `  ${c.name.padEnd(20)} | N=${String(c.graph.nodeCount).padStart(3)} B=${String(c.graph.beamCount).padStart(3)} | node=${n.median.toFixed(4)}ms | solve=${s.median.toFixed(4)}ms | metrics=${m.median.toFixed(4)}ms | total=${t.median.toFixed(4)}ms (${t.min.toFixed(4)}..${t.max.toFixed(4)})`,
      );
    }
  });
});
