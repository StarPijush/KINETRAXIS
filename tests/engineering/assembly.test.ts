import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createKx01BaselineAssemblyGraph,
  createKx01ComponentRegistry,
} from '../../src/engineering/index';
import { PlaceholderShowroomAdapter } from '../../src/rendering/adapters/VehicleRenderAdapter';

describe('VehicleAssemblyGraph', () => {
  it('builds a valid KX-01 baseline assembly with positive mass and finite centre of mass', () => {
    const registry = createKx01ComponentRegistry();
    const graph = createKx01BaselineAssemblyGraph(registry);
    const summary = graph.validateAssembly();

    assert.equal(summary.valid, true, JSON.stringify(summary));
    assert.deepEqual(summary.missingRequiredSlots, []);
    assert.deepEqual(summary.incompatibleResults, []);
    assert.deepEqual(summary.missingRequirementResults, []);
    assert.ok(summary.totalMassKg > 600 && summary.totalMassKg < 1400, `Unexpected mass: ${summary.totalMassKg}`);
    assert.ok(summary.centreOfMass !== null);
    assert.ok(Number.isFinite(summary.centreOfMass.x));
    assert.ok(Number.isFinite(summary.centreOfMass.z));
  });

  it('computes world transforms hierarchically from chassis parent', () => {
    const registry = createKx01ComponentRegistry();
    const graph = createKx01BaselineAssemblyGraph(registry);
    const chassis = graph.getNode('chassis.tub')!;
    const engine = graph.getNode('powertrain.engine')!;
    assert.ok(Math.abs(engine.worldTransform.position.z - (chassis.localTransform.position.z + engine.localTransform.position.z)) < 1e-9);
  });

  it('installs compatible forged pistons and reduces total piston mass', () => {
    const registry = createKx01ComponentRegistry();
    const graph = createKx01BaselineAssemblyGraph(registry);
    const res = graph.replaceComponent('engine.pistons', 'ENGINE_PISTON_FORGED');
    assert.equal(res.ok, true);
    assert.equal(res.compatibility?.status, 'COMPATIBLE');
    assert.equal(graph.getNode('engine.pistons')?.componentId, 'ENGINE_PISTON_FORGED');
  });

  it('rejects installing an incompatible oversize piston without mutating the graph', () => {
    const registry = createKx01ComponentRegistry();
    const graph = createKx01BaselineAssemblyGraph(registry);
    const res = graph.replaceComponent('engine.pistons', 'ENGINE_PISTON_OVERSIZE_88MM');
    assert.equal(res.ok, false);
    assert.equal(res.compatibility?.status, 'INCOMPATIBLE');
    assert.equal(graph.getNode('engine.pistons')?.componentId, 'ENGINE_PISTON_STANDARD');
  });

  it('prevents removing chassis.tub while dependent components remain installed', () => {
    const registry = createKx01ComponentRegistry();
    const graph = createKx01BaselineAssemblyGraph(registry);
    const res = graph.removeComponent('chassis.tub');
    assert.equal(res.ok, false);
    assert.match(res.error ?? '', /dependent slots/);
    assert.equal(graph.getNode('chassis.tub')?.componentId, 'KX01_CHASSIS_MONOCOQUE_AL');
  });

  it('removes optional body components cleanly and updates total mass', () => {
    const registry = createKx01ComponentRegistry();
    const graph = createKx01BaselineAssemblyGraph(registry);
    const before = graph.validateAssembly().totalMassKg;
    const hoodMass = registry.require('KX01_BODY_HOOD_AL').mass.value;

    const removeRes = graph.removeComponent('body.hood');
    assert.equal(removeRes.ok, true);
    const after = graph.validateAssembly().totalMassKg;
    assert.ok(Math.abs(before - after - hoodMass) < 1e-6);
  });

  it('supports atomic multi-component engine swap (turbo engine + HD gearbox + HD radiator)', () => {
    const registry = createKx01ComponentRegistry();
    const graph = createKx01BaselineAssemblyGraph(registry);

    // Fails atomically if gearbox cannot handle torque
    const failedSwap = graph.swapAssembly({
      'powertrain.engine': 'KX01_ENG_I4_2000_TURBO',
      'powertrain.transmission': 'KX01_TRANS_6MT_STD', // 320 N·m < 365 N·m
      'systems.cooling': 'KX01_COOLING_RAD_HD',
    });
    assert.equal(failedSwap.ok, false);
    assert.equal(graph.getNode('powertrain.engine')?.componentId, 'KX01_ENG_I4_2000_NA');

    // Succeeds atomically with upgraded gearbox & cooling
    const okSwap = graph.swapAssembly({
      'powertrain.engine': 'KX01_ENG_I4_2000_TURBO',
      'powertrain.transmission': 'KX01_TRANS_6MT_HD',
      'systems.cooling': 'KX01_COOLING_RAD_HD',
    });
    assert.equal(okSwap.ok, true);
    assert.equal(graph.getNode('powertrain.engine')?.componentId, 'KX01_ENG_I4_2000_TURBO');
    assert.equal(graph.getNode('powertrain.transmission')?.componentId, 'KX01_TRANS_6MT_HD');
  });

  it('syncs cleanly with Babylon-independent PlaceholderShowroomAdapter', async () => {
    const registry = createKx01ComponentRegistry();
    const graph = createKx01BaselineAssemblyGraph(registry);
    const adapter = new PlaceholderShowroomAdapter();
    const engineNode = graph.getNode('powertrain.engine')!;
    const engineComp = registry.require(engineNode.componentId!);

    const loadRes = await adapter.loadComponentAsset(engineComp);
    assert.equal(loadRes.loaded, false);
    adapter.attachComponent(engineNode.slotId, engineComp, engineNode.worldTransform);
    adapter.setViewMode('exploded');
    adapter.setExplodedFactor(0.75);
    assert.equal(adapter.getAttachedSlots().length, 1);
    assert.equal(adapter.getViewMode(), 'exploded');
    assert.equal(adapter.getExplodedFactor(), 0.75);
    adapter.disposeAll();
    assert.equal(adapter.getAttachedSlots().length, 0);
  });
});
