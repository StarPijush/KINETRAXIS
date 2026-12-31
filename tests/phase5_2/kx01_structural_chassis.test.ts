import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildKX01StructuralChassis,
  runKX01StructuralScenario,
  validateStructuralTopology,
  type KX01ScenarioId,
} from '../../src/simulation/index';
import { createKx01VehicleConfig } from '../../src/simulation/vehicle/VehicleConfig';

describe('Phase 5.2.5 — KX-01 Structural Chassis Prototype & 8 Scenarios', () => {
  it('matches KX-01 repository envelope, wheelbase, track width, height, and total mass', () => {
    const vCfg = createKx01VehicleConfig();
    const build = buildKX01StructuralChassis({ vehicleConfig: vCfg, pinAxleMounts: true });
    const g = build.graph;

    const topo = validateStructuralTopology(g);
    assert.equal(topo.valid, true, `Topology errors: ${topo.errors.join('; ')}`);
    assert.equal(topo.connectedComponents.length, 1, 'Entire KX-01 chassis must be 1 connected 3D component');
    assert.equal(topo.isolatedNodeIds.length, 0);

    // Exact total mass match
    assert.ok(Math.abs(g.totalMassKg - vCfg.chassis.massKg) < 1e-6, `Expected mass ${vCfg.chassis.massKg}, got ${g.totalMassKg}`);

    // Compute exact bounding box in ISO 8855 chassis-local coordinates
    let minX = Infinity, maxX = -Infinity;
    let minY = Infinity, maxY = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < g.nodeCount; i += 1) {
      const p = g.getNodePosition(i);
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }
    assert.ok(Math.abs((maxX - minX) - vCfg.chassis.lengthM) < 1e-6);
    assert.ok(Math.abs((maxY - minY) - vCfg.chassis.widthM) < 1e-6);
    // Max local Z + nominalComHeightM == exact KX-01 heightM
    assert.ok(Math.abs((maxZ + vCfg.chassis.nominalComHeightM) - vCfg.chassis.heightM) < 1e-6);

    // Wheelbase & track check directly from axle nodes
    const fl = g.getNodePosition('f_axl_ll');
    const fr = g.getNodePosition('f_axl_lr');
    const rl = g.getNodePosition('r_axl_ll');
    assert.ok(Math.abs((fl.x - rl.x) - vCfg.chassis.wheelbaseM) < 1e-6);
    assert.ok(Math.abs((fl.y - fr.y) - vCfg.chassis.frontTrackWidthM) < 1e-6);
    assert.ok(topo.groups.includes('front_section'));
    assert.ok(topo.groups.includes('front_cross_member'));
    assert.ok(topo.groups.includes('cabin_section'));
    assert.ok(topo.groups.includes('side_links'));
    assert.ok(topo.groups.includes('rear_cross_member'));
    assert.ok(topo.groups.includes('rear_section'));
    const beamGroups = new Set(g.beamSpecs.map((b) => b.groupId));
    assert.ok(beamGroups.has('left_rail'));
    assert.ok(beamGroups.has('right_rail'));
  });

  it('executes all 8 controlled engineering load scenarios cleanly with physically meaningful deformation', () => {
    const scenarios: KX01ScenarioId[] = [
      'A_static_equilibrium',
      'B_front_impact',
      'C_rear_impact',
      'D_side_impact',
      'E_vertical_load',
      'F_asymmetric_corner_load',
      'G_release_recovery',
      'H_repeated_load_release',
    ];

    console.log('\n[Phase 5.2.5 KX-01 Structural Scenarios]');
    for (const id of scenarios) {
      const res = runKX01StructuralScenario(id);
      assert.equal(res.finalDiagnostics.nonFiniteGuards, 0, `${id}: non-finite guard fired`);
      assert.notEqual(res.finalDiagnostics.stabilityStatus, 'unstable', `${id}: unstable (${res.finalDiagnostics.stabilityReasons.join('; ')})`);
      assert.ok(res.peakDisplacementM > 0, `${id}: expected non-zero measurable deformation`);
      console.log(
        `  ${id.padEnd(26)} | nodes=${res.chassis.graph.nodeCount} beams=${res.chassis.graph.beamCount} | peakDisp=${(res.peakDisplacementM * 1000).toFixed(2)}mm | finalDisp=${(res.finalDisplacementM * 1000).toFixed(2)}mm | peakStrain=${(res.peakAbsStrain * 100).toFixed(3)}% | status=${res.finalDiagnostics.stabilityStatus}`,
      );

      // Recovery check: scenario G final displacement must settle well below peak displacement
      if (id === 'G_release_recovery') {
        assert.ok(res.finalDisplacementM < res.peakDisplacementM * 0.35, `Expected damped recovery in G (peak=${res.peakDisplacementM}, final=${res.finalDisplacementM})`);
      }
    }
  });
});
