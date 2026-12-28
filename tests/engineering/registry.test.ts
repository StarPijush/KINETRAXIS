import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ComponentRegistry,
  ENGINE_SUBSYSTEM_ORDER,
  KX01_REFERENCE_ENGINE,
  createKx01ComponentRegistry,
} from '../../src/engineering/index';

describe('ComponentRegistry', () => {
  it('registers all KX-01 components with unique IDs and valid integrity', () => {
    const registry = createKx01ComponentRegistry();
    assert.ok(registry.size >= 40, `Expected comprehensive catalog, got ${registry.size}`);
    const integrityIssues = registry.validateIntegrity();
    assert.deepEqual(integrityIssues, []);
  });

  it('includes all 22 modular engine subsystems (A–V) registered as real components', () => {
    const registry = createKx01ComponentRegistry();
    const mapped = KX01_REFERENCE_ENGINE.subsystems.map((s) => s.subsystem);
    assert.deepEqual(mapped.sort(), [...ENGINE_SUBSYSTEM_ORDER].sort());
    for (const sub of KX01_REFERENCE_ENGINE.subsystems) {
      assert.ok(
        registry.has(sub.defaultComponentId),
        `Missing default component "${sub.defaultComponentId}" for subsystem "${sub.subsystem}"`,
      );
    }
  });

  it('separates piston variants as independent component definitions', () => {
    const registry = createKx01ComponentRegistry();
    const pistons = registry.getByType('piston');
    const ids = new Set(pistons.map((p) => p.id));
    assert.ok(ids.has('ENGINE_PISTON_STANDARD'));
    assert.ok(ids.has('ENGINE_PISTON_FORGED'));
    assert.ok(ids.has('ENGINE_PISTON_HIGH_COMPRESSION'));
    assert.ok(pistons.length >= 3);
  });

  it('rejects duplicate component IDs', () => {
    const registry = new ComponentRegistry();
    const base = createKx01ComponentRegistry().require('ENGINE_PISTON_STANDARD');
    registry.register(base);
    assert.throws(() => registry.register(base), /Duplicate component ID/);
  });

  it('rejects non-positive or non-finite mass values', () => {
    const registry = new ComponentRegistry();
    const template = createKx01ComponentRegistry().require('ENGINE_PISTON_STANDARD');
    const bad = {
      ...template,
      id: 'TEST_BAD_MASS',
      mass: { ...template.mass, value: 0 },
    };
    assert.throws(() => registry.register(bad), /finite positive mass/);
  });

  it('rejects non-positive dimensions', () => {
    const registry = new ComponentRegistry();
    const template = createKx01ComponentRegistry().require('ENGINE_PISTON_STANDARD');
    const bad = {
      ...template,
      id: 'TEST_BAD_DIM',
      dimensions: {
        ...template.dimensions,
        width: { ...template.dimensions.width, value: -0.05 },
      },
    };
    assert.throws(() => registry.register(bad), /finite positive width/);
  });
});
