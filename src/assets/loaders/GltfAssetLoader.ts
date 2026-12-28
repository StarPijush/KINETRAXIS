import type { AssetContainer } from '@babylonjs/core/assetContainer';
import type { Scene } from '@babylonjs/core/scene';
import {
  detectAssetFormat,
  isLoadableAssetUrl,
  isPendingAssetRef,
  type AssetLoadResult,
  type BaseAssetDescriptor,
} from '../core/AssetTypes';
import { BabylonAssetLoader, type BabylonLoadOptions } from './BabylonAssetLoader';

export { detectAssetFormat, isLoadableAssetUrl, isPendingAssetRef };

/**
 * Focused GLB/glTF loader convenience wrapper over BabylonAssetLoader.
 * Avoids duplicating caching, validation, or disposal logic across loaders.
 */
export class GltfAssetLoader {
  private readonly loader: BabylonAssetLoader;

  constructor(scene: Scene, sharedLoader?: BabylonAssetLoader) {
    this.loader = sharedLoader ?? new BabylonAssetLoader(scene);
  }

  public async loadGltf(
    descriptor: BaseAssetDescriptor,
    options?: BabylonLoadOptions,
  ): Promise<AssetLoadResult<AssetContainer>> {
    return this.loader.load(descriptor, options);
  }

  public disposeAll(): void {
    this.loader.disposeAll();
  }
}
