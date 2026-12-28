import type { AssetContainer } from '@babylonjs/core/assetContainer';
import type { AssetLoadResult } from '../core/AssetTypes';
import type { VehicleAssetDescriptor } from './VehicleAssetDefinition';
import type { BabylonAssetLoader, BabylonLoadOptions } from '../loaders/BabylonAssetLoader';

export interface VehicleAssetLoadSummary {
  loadResult: AssetLoadResult<AssetContainer>;
  resolvedBodyMeshes: string[];
  missingBodyMeshes: string[];
  resolvedMountNodes: string[];
  missingMountNodes: string[];
}

/**
 * Loads and checks a modular VehicleAssetDescriptor against the actual GLB hierarchy.
 */
export class VehicleAssetLoader {
  private readonly loader: BabylonAssetLoader;

  constructor(loader: BabylonAssetLoader) {
    this.loader = loader;
  }

  public async loadVehicleAsset(
    descriptor: VehicleAssetDescriptor,
    options?: BabylonLoadOptions,
  ): Promise<VehicleAssetLoadSummary> {
    const loadResult = await this.loader.load(descriptor, options);
    if (!loadResult.ok || !loadResult.inspection) {
      return {
        loadResult,
        resolvedBodyMeshes: [],
        missingBodyMeshes: [...descriptor.bodyMeshes],
        resolvedMountNodes: [],
        missingMountNodes: Object.keys(descriptor.componentMountNodes),
      };
    }

    const meshNames = new Set(loadResult.inspection.meshes.map((m) => m.name));
    const nodeNames = new Set(loadResult.inspection.nodes.map((n) => n.name));

    const resolvedBodyMeshes = descriptor.bodyMeshes.filter((m) => meshNames.has(m));
    const missingBodyMeshes = descriptor.bodyMeshes.filter((m) => !meshNames.has(m));

    const resolvedMountNodes: string[] = [];
    const missingMountNodes: string[] = [];
    for (const [mountId, nodeName] of Object.entries(descriptor.componentMountNodes)) {
      if (nodeNames.has(nodeName) || meshNames.has(nodeName)) {
        resolvedMountNodes.push(mountId);
      } else {
        missingMountNodes.push(mountId);
      }
    }

    return {
      loadResult,
      resolvedBodyMeshes,
      missingBodyMeshes,
      resolvedMountNodes,
      missingMountNodes,
    };
  }
}
