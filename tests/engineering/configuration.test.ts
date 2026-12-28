import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CURRENT_ENGINEERING_SCHEMA_VERSION,
  createBaselineEngineeringConfig,
  createKx01BaselineAssemblyGraph,
  createKx01ComponentRegistry,
  deserializeEngineeringConfig,
  restoreConfigToAssemblyGraph,
  serializeEngineeringConfig,
} from '../../src/engineering/index';
import {
  EngineeringConfigService,
  createInMemoryStorage,
} from '../../src/services/configuration/EngineeringConfigService';

describe('Configuration Persistence & Migration', () => {
  it('serializes, deserializes, and restores modified KX-01 configuration accurately', () => {
    const registry = createKx01ComponentRegistry();
    const graph = createKx01BaselineAssemblyGraph(registry);
    assert.equal(graph.replaceComponent('engine.pistons', 'ENGINE_PISTON_FORGED').ok, true);
    assert.equal(graph.removeComponent('body.hood').ok, true);

    const config = createBaselineEngineeringConfig('KX-01', graph, {
      colorHex: '#26342e',
      presetId: 'british-moss',
      finish: 'satin',
      clearcoat: 0.42,
    });
    const json = serializeEngineeringConfig(config);
    const decoded = deserializeEngineeringConfig(json, registry);

    assert.equal(decoded.ok, true);
    assert.equal(decoded.config?.schemaVersion, CURRENT_ENGINEERING_SCHEMA_VERSION);
    assert.equal(decoded.config?.paint.colorHex, '#26342e');

    const restored = restoreConfigToAssemblyGraph(decoded.config!, registry);
    assert.equal(restored.validation.valid, true);
    assert.equal(restored.graph.getNode('engine.pistons')?.componentId, 'ENGINE_PISTON_FORGED');
    assert.equal(restored.graph.getNode('body.hood')?.componentId, null);
  });

  it('migrates v1 engineering schema forward to v2', () => {
    const registry = createKx01ComponentRegistry();
    const v1 = JSON.stringify({
      schemaVersion: 1,
      vehicleId: 'KX-01',
      parts: { 'engine.pistons': 'ENGINE_PISTON_FORGED' },
      paintHex: '#c8cac6',
      paintFinish: 'gloss',
      clearcoat: 0.95,
      updatedAt: 123456,
    });
    const migrated = deserializeEngineeringConfig(v1, registry);
    assert.equal(migrated.ok, true);
    assert.equal(migrated.migratedFromVersion, 1);
    assert.equal(migrated.config?.schemaVersion, 2);
    assert.equal(migrated.config?.installedComponents['engine.pistons'], 'ENGINE_PISTON_FORGED');
    assert.equal(migrated.config?.paint.colorHex, '#c8cac6');
  });

  it('migrates legacy studio paint config forward to v2', () => {
    const registry = createKx01ComponentRegistry();
    const legacyStudio = JSON.stringify({
      vehicleId: 'kx-01-roadster',
      paintColor: '#7c6648',
      paintPresetId: 'anodized-bronze',
      paintFinish: 'metallic',
      clearcoat: 0.82,
      updatedAt: 999,
    });
    const migrated = deserializeEngineeringConfig(legacyStudio, registry);
    assert.equal(migrated.ok, true);
    assert.equal(migrated.migratedFromVersion, 'legacy-studio');
    assert.equal(migrated.config?.vehicleId, 'KX-01');
    assert.equal(migrated.config?.paint.colorHex, '#7c6648');
  });

  it('rejects corrupt JSON and unknown future schema versions cleanly', () => {
    const registry = createKx01ComponentRegistry();
    assert.equal(deserializeEngineeringConfig('{broken-json', registry).ok, false);
    const future = JSON.stringify({ schemaVersion: 99, vehicleId: 'KX-01' });
    const res = deserializeEngineeringConfig(future, registry);
    assert.equal(res.ok, false);
    assert.match(res.error ?? '', /future configuration schemaVersion 99/);
  });

  it('persists, reloads, and resets configurations via EngineeringConfigService', () => {
    const storage = createInMemoryStorage();
    const service = new EngineeringConfigService({ storage });

    const initial = service.load('KX-01');
    assert.equal(initial.config.installedComponents['engine.pistons'], 'ENGINE_PISTON_STANDARD');

    const updated = {
      ...initial.config,
      installedComponents: {
        ...initial.config.installedComponents,
        'engine.pistons': 'ENGINE_PISTON_FORGED',
      },
      updatedAt: Date.now(),
    };
    assert.equal(service.save(updated), true);

    const reloaded = service.load('KX-01');
    assert.equal(reloaded.config.installedComponents['engine.pistons'], 'ENGINE_PISTON_FORGED');

    const reset = service.reset('KX-01');
    assert.equal(reset.installedComponents['engine.pistons'], 'ENGINE_PISTON_STANDARD');
  });
});
