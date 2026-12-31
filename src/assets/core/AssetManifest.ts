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

export const PHASE_4_3_MANIFEST_ENTRIES: readonly BaseAssetDescriptor[] = [
  {
    assetId: 'kxpg01.environment.road',
    version: '0.1.0',
    category: 'environment',
    format: 'glb',
    url: 'pending://kxpg01/road.surface.glb',
    coordinateConvention: 'iso8855',
    assetScale: 1.0,
    upAxis: 'Z',
    forwardAxis: '+X',
    expectedRootNode: 'kxpg01_road_root',
    metadata: {
      label: 'KXPG-01 Road Surface (Pending External GLB)',
      description:
        'Visual road surface aligned to flat y=0 physics plane. Procedural asphalt & markings remain active until a licence-verified GLB is supplied.',
      source: 'procedural-standin',
      importStatus: 'pending-external-asset',
      license: 'Internal procedural stand-in (no external asset bundled)',
    },
  },
  {
    assetId: 'kxpg01.environment.grass',
    version: '0.1.0',
    category: 'environment',
    format: 'glb',
    url: 'pending://kxpg01/grass.cluster.glb',
    coordinateConvention: 'iso8855',
    assetScale: 1.0,
    upAxis: 'Z',
    forwardAxis: '+X',
    expectedRootNode: 'kxpg01_grass_root',
    metadata: {
      label: 'KXPG-01 Grass Cluster (Pending External GLB)',
      description:
        'Instanced off-track grass tufts placed strictly outside driving surfaces. Procedural GPU-instanced grass remains active until a licence-verified GLB is supplied.',
      source: 'procedural-standin',
      importStatus: 'pending-external-asset',
      license: 'Internal procedural stand-in (no external asset bundled)',
    },
  },
  {
    assetId: 'kx01.vehicle.complete',
    version: '0.1.0',
    category: 'vehicle',
    format: 'glb',
    url: 'pending://kx01/vehicle.complete.glb',
    coordinateConvention: 'iso8855',
    assetScale: 1.0,
    upAxis: 'Z',
    forwardAxis: '+X',
    expectedRootNode: 'kx01_vehicle_root',
    expectedAttachmentNodes: ['wheel_FL', 'wheel_FR', 'wheel_RL', 'wheel_RR'],
    metadata: {
      label: 'KX-01 Complete Vehicle (Pending External GLB)',
      description:
        'External vehicle GLB slot mapped to physics snapshots via VehicleRenderAdapter. No external vehicle GLB is bundled in the repository yet; procedural KX-01 coupe remains active.',
      source: 'procedural-standin',
      importStatus: 'pending-external-asset',
      license: 'Internal procedural stand-in (no external asset bundled)',
    },
  },
];

export function createDefaultAssetRegistry(): AssetRegistry {
  const registry = new AssetRegistry();
  for (const entry of PHASE_0_MANIFEST_ENTRIES) {
    registry.register(entry);
  }
  for (const entry of PHASE_4_3_MANIFEST_ENTRIES) {
    registry.register(entry);
  }
  return registry;
}
