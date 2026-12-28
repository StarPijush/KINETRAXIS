import { AssetRegistry } from './AssetRegistry';
import type { BaseAssetDescriptor } from './AssetTypes';

/**
 * Baseline Phase 0 manifest honestly reflecting current repository asset status.
 * Existing `pending://` references are retained strictly as pending descriptors
 * and are NEVER treated as loadable HTTP URLs.
 */
export const PHASE_0_MANIFEST_ENTRIES: readonly BaseAssetDescriptor[] = [
  {
    assetId: 'kx01.chassis.tub',
    version: '0.1.0',
    category: 'component',
    format: 'glb',
    url: 'pending://kx01/chassis.tub.glb',
    coordinateConvention: 'iso8855',
    expectedRootNode: 'kx01_chassis_root',
    metadata: {
      label: 'KX-01 Monocoque Tub (Pending GLB)',
      description: 'Placeholder procedural showroom geometry active until production GLB is authored.',
      source: 'procedural-standin',
    },
  },
  {
    assetId: 'kx01.engine.block',
    version: '0.1.0',
    category: 'engine',
    format: 'glb',
    url: 'pending://kx01/engine.block.glb',
    coordinateConvention: 'iso8855',
    expectedRootNode: 'kx01_engine_block',
    metadata: {
      label: 'KX-01 Engine Block (Pending GLB)',
      description: 'Detailed procedural CAD stand-in active in Engine Workshop 2.0.',
      source: 'procedural-standin',
    },
  },
  {
    assetId: 'kx01.body.shell',
    version: '0.1.0',
    category: 'vehicle',
    format: 'glb',
    url: 'pending://kx01/body.shell.glb',
    coordinateConvention: 'iso8855',
    expectedRootNode: 'kx01_body_root',
    metadata: {
      label: 'KX-01 Body Shell (Pending GLB)',
      description: 'Placeholder procedural showroom body active until production GLB is authored.',
      source: 'procedural-standin',
    },
  },
];

export function createDefaultAssetRegistry(): AssetRegistry {
  const registry = new AssetRegistry();
  for (const entry of PHASE_0_MANIFEST_ENTRIES) {
    registry.register(entry);
  }
  return registry;
}
