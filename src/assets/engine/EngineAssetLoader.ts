import type { AssetContainer } from '@babylonjs/core/assetContainer';
import type { AssetLoadResult } from '../core/AssetTypes';
import type { EngineAssetPipelineDescriptor } from './EngineAssetDefinition';
import type { BabylonAssetLoader, BabylonLoadOptions } from '../loaders/BabylonAssetLoader';

export interface EngineAssetLoadSummary {
  loadResult: AssetLoadResult<AssetContainer>;
  resolvedSubsystems: string[];
  missingSubsystems: string[];
}

/**
 * Loads and checks an EngineAssetPipelineDescriptor against the actual GLB hierarchy.
 */
export class EngineAssetLoader {
  private readonly loader: BabylonAssetLoader;

  constructor(loader: BabylonAssetLoader) {
    this.loader = loader;
  }

  public async loadEngineAsset(
    descriptor: EngineAssetPipelineDescriptor,
    options?: BabylonLoadOptions,
  ): Promise<EngineAssetLoadSummary> {
    const expectedIds: string[] = [
      ...(descriptor.blockNode ? [descriptor.blockNode] : []),
      ...(descriptor.crankshaftNode ? [descriptor.crankshaftNode] : []),
      ...(descriptor.cylinderHeadNode ? [descriptor.cylinderHeadNode] : []),
      ...descriptor.cylinderAssemblies,
      ...descriptor.connectingRodNodes,
      ...descriptor.pistonNodes,
      ...descriptor.valvetrainNodes,
      ...Object.values(descriptor.accessoryNodes),
      ...Object.values(descriptor.attachmentNodes),
    ];

    const loadResult = await this.loader.load(descriptor, options);
    if (!loadResult.ok || !loadResult.inspection) {
      return {
        loadResult,
        resolvedSubsystems: [],
        missingSubsystems: expectedIds,
      };
    }

    const available = new Set<string>([
      ...loadResult.inspection.nodes.map((n) => n.name),
      ...loadResult.inspection.meshes.map((m) => m.name),
    ]);

    const resolvedSubsystems = expectedIds.filter((id) => available.has(id));
    const missingSubsystems = expectedIds.filter((id) => !available.has(id));

    return {
      loadResult,
      resolvedSubsystems,
      missingSubsystems,
    };
  }
}
