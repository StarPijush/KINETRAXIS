import { LoadAssetContainerAsync } from '@babylonjs/core/Loading/sceneLoader';
import '@babylonjs/loaders/glTF';
import type { AssetContainer } from '@babylonjs/core/assetContainer';
import type { Scene } from '@babylonjs/core/scene';
import { AssetCache } from '../cache/AssetCache';
import {
  detectAssetFormat,
  isLoadableAssetUrl,
  isPendingAssetRef,
  type AssetBoundingBoxSI,
  type AssetLoadProgress,
  type AssetLoadResult,
  type AssetSceneInspection,
  type BaseAssetDescriptor,
  type InspectedMaterialSummary,
  type InspectedMeshSummary,
  type InspectedNodeSummary,
} from '../core/AssetTypes';
import { validateAssetDescriptor, validateInspectedAsset } from '../core/AssetValidation';
import { performanceMetrics } from '../../performance/PerformanceMetrics';

export interface BabylonLoadOptions {
  signal?: AbortSignal;
  onProgress?: (progress: AssetLoadProgress) => void;
  bypassCache?: boolean;
}

export interface LoadedAssetRecord {
  descriptor: BaseAssetDescriptor;
  container: AssetContainer;
  inspection: AssetSceneInspection;
}

function splitUrlAndFilename(url: string): { rootUrl: string; sceneFilename: string } {
  if (url.startsWith('data:') || url.startsWith('blob:')) {
    return { rootUrl: '', sceneFilename: url };
  }
  const qIdx = url.indexOf('?');
  const clean = qIdx >= 0 ? url.slice(0, qIdx) : url;
  const query = qIdx >= 0 ? url.slice(qIdx) : '';
  const slashIdx = clean.lastIndexOf('/');
  if (slashIdx < 0) {
    return { rootUrl: '', sceneFilename: clean + query };
  }
  return {
    rootUrl: clean.slice(0, slashIdx + 1),
    sceneFilename: clean.slice(slashIdx + 1) + query,
  };
}

function computeCombinedBounds(meshes: ReadonlyArray<InspectedMeshSummary>): AssetBoundingBoxSI | null {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  let found = false;

  for (const m of meshes) {
    if (!m.boundingBox) continue;
    found = true;
    minX = Math.min(minX, m.boundingBox.min.x);
    minY = Math.min(minY, m.boundingBox.min.y);
    minZ = Math.min(minZ, m.boundingBox.min.z);
    maxX = Math.max(maxX, m.boundingBox.max.x);
    maxY = Math.max(maxY, m.boundingBox.max.y);
    maxZ = Math.max(maxZ, m.boundingBox.max.z);
  }

  if (!found) return null;
  return {
    min: { x: minX, y: minY, z: minZ },
    max: { x: maxX, y: maxY, z: maxZ },
    size: { x: maxX - minX, y: maxY - minY, z: maxZ - minZ },
  };
}

/**
 * Inspects a Babylon.js AssetContainer hierarchy, meshes, materials, transforms, and bounding boxes.
 */
export function inspectAssetContainer(
  container: AssetContainer,
  descriptor: BaseAssetDescriptor,
): AssetSceneInspection {
  const nodes: InspectedNodeSummary[] = [];
  const rootNodes: string[] = [];

  for (const tn of container.transformNodes) {
    const parentName = tn.parent?.name ?? null;
    if (!parentName) rootNodes.push(tn.name);
    nodes.push({
      id: tn.id || tn.name,
      name: tn.name,
      parentName,
      position: { x: tn.position.x, y: tn.position.y, z: tn.position.z },
      rotation: { x: tn.rotation.x, y: tn.rotation.y, z: tn.rotation.z },
      scale: { x: tn.scaling.x, y: tn.scaling.y, z: tn.scaling.z },
    });
  }

  const meshes: InspectedMeshSummary[] = [];
  for (const mesh of container.meshes) {
    const vertexCount = typeof mesh.getTotalVertices === 'function' ? mesh.getTotalVertices() : 0;
    const indexCount = typeof mesh.getTotalIndices === 'function' ? mesh.getTotalIndices() : 0;
    let boundingBox: AssetBoundingBoxSI | null = null;
    if (vertexCount > 0 && typeof mesh.getBoundingInfo === 'function') {
      const bi = mesh.getBoundingInfo();
      const bMin = bi.boundingBox.minimumWorld;
      const bMax = bi.boundingBox.maximumWorld;
      boundingBox = {
        min: { x: bMin.x, y: bMin.y, z: bMin.z },
        max: { x: bMax.x, y: bMax.y, z: bMax.z },
        size: { x: bMax.x - bMin.x, y: bMax.y - bMin.y, z: bMax.z - bMin.z },
      };
    }

    if (!mesh.parent && !rootNodes.includes(mesh.name)) {
      rootNodes.push(mesh.name);
    }

    meshes.push({
      id: mesh.id || mesh.name,
      name: mesh.name,
      materialName: mesh.material?.name ?? null,
      vertexCount,
      indexCount,
      hasGeometry: vertexCount > 0,
      boundingBox,
    });
  }

  const materials: InspectedMaterialSummary[] = container.materials.map((mat) => ({
    name: mat.name,
    kind: mat.getClassName ? mat.getClassName() : 'Material',
  }));

  return {
    format: detectAssetFormat(descriptor.url) ?? descriptor.format,
    url: descriptor.url,
    rootNodes,
    nodes,
    meshes,
    materials,
    bounds: computeCombinedBounds(meshes),
  };
}

/**
 * Reusable Babylon.js GLB/glTF AssetContainer loader with LRU caching,
 * abort cancellation, progress reporting, validation, and safe disposal.
 */
export class BabylonAssetLoader {
  public readonly cache: AssetCache<LoadedAssetRecord>;
  private readonly scene: Scene;

  constructor(scene: Scene, cache?: AssetCache<LoadedAssetRecord>) {
    this.scene = scene;
    this.cache =
      cache ??
      new AssetCache<LoadedAssetRecord>({
        maxEntries: 32,
        maxEstimatedBytes: 256 * 1024 * 1024,
        onEvict: (_key, record) => {
          try {
            record.container.dispose();
          } catch {
            // Ignore disposal errors during eviction
          }
        },
      });
    performanceMetrics.setAssetCacheProvider(() => this.cache.getMetrics());
  }

  public async load(
    descriptor: BaseAssetDescriptor,
    options?: BabylonLoadOptions,
  ): Promise<AssetLoadResult<AssetContainer>> {
    const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const cacheKey = `${descriptor.assetId}@${descriptor.version}:${descriptor.url}`;

    // Pre-flight guard: never treat pending:// as a loadable HTTP URL
    if (isPendingAssetRef(descriptor.url)) {
      return {
        ok: false,
        assetId: descriptor.assetId,
        status: 'pending',
        fromCache: false,
        durationMs: 0,
        validation: validateAssetDescriptor(descriptor),
        error: {
          code: 'PENDING_ASSET_REF',
          assetId: descriptor.assetId,
          url: descriptor.url,
          message: `Asset "${descriptor.assetId}" references unbundled placeholder "${descriptor.url}".`,
        },
      };
    }

    if (!isLoadableAssetUrl(descriptor.url)) {
      return {
        ok: false,
        assetId: descriptor.assetId,
        status: 'failed',
        fromCache: false,
        durationMs: 0,
        validation: validateAssetDescriptor(descriptor),
        error: {
          code: 'INVALID_URL',
          assetId: descriptor.assetId,
          url: descriptor.url,
          message: `Asset URL "${descriptor.url}" is invalid or unsupported.`,
        },
      };
    }

    const format = detectAssetFormat(descriptor.url);
    if (!format) {
      return {
        ok: false,
        assetId: descriptor.assetId,
        status: 'failed',
        fromCache: false,
        durationMs: 0,
        validation: validateAssetDescriptor(descriptor),
        error: {
          code: 'UNSUPPORTED_FORMAT',
          assetId: descriptor.assetId,
          url: descriptor.url,
          message: `Unsupported asset format for URL "${descriptor.url}" (expected .glb or .gltf).`,
        },
      };
    }

    if (options?.signal?.aborted) {
      return {
        ok: false,
        assetId: descriptor.assetId,
        status: 'cancelled',
        fromCache: false,
        durationMs: 0,
        error: {
          code: 'ABORTED',
          assetId: descriptor.assetId,
          url: descriptor.url,
          message: 'Asset load was aborted before starting.',
        },
      };
    }

    const preValidation = validateAssetDescriptor(descriptor);
    if (!preValidation.valid) {
      return {
        ok: false,
        assetId: descriptor.assetId,
        status: 'failed',
        fromCache: false,
        durationMs: 0,
        validation: preValidation,
        error: {
          code: 'VALIDATION_FAILED',
          assetId: descriptor.assetId,
          url: descriptor.url,
          message: preValidation.issues.map((i) => i.message).join(' '),
        },
      };
    }

    if (!options?.bypassCache) {
      const cached = this.cache.get(cacheKey);
      if (cached) {
        const durationMs =
          (typeof performance !== 'undefined' ? performance.now() : Date.now()) - started;
        return {
          ok: true,
          assetId: descriptor.assetId,
          status: 'loaded',
          fromCache: true,
          durationMs,
          container: cached.container,
          inspection: cached.inspection,
          validation: validateInspectedAsset(descriptor, cached.inspection),
        };
      }
    }

    const { rootUrl, sceneFilename } = splitUrlAndFilename(descriptor.url);
    try {
      const container = await LoadAssetContainerAsync(`${rootUrl}${sceneFilename}`, this.scene, {
        pluginExtension: format === 'glb' ? '.glb' : '.gltf',
        onProgress: (evt) => {
          if (!options?.onProgress) return;
          const totalBytes = evt.lengthComputable && evt.total > 0 ? evt.total : null;
          options.onProgress({
            assetId: descriptor.assetId,
            loadedBytes: evt.loaded,
            totalBytes,
            fraction: totalBytes ? Math.min(1, evt.loaded / totalBytes) : null,
          });
        },
      });

      if (options?.signal?.aborted) {
        container.dispose();
        const durationMs =
          (typeof performance !== 'undefined' ? performance.now() : Date.now()) - started;
        return {
          ok: false,
          assetId: descriptor.assetId,
          status: 'cancelled',
          fromCache: false,
          durationMs,
          error: {
            code: 'ABORTED',
            assetId: descriptor.assetId,
            url: descriptor.url,
            message: 'Asset load was cancelled after download; container disposed.',
          },
        };
      }

      const inspection = inspectAssetContainer(container, descriptor);
      const validation = validateInspectedAsset(descriptor, inspection);
      const durationMs =
        (typeof performance !== 'undefined' ? performance.now() : Date.now()) - started;
      performanceMetrics.recordAssetLoad(descriptor.assetId, durationMs);

      this.cache.set(
        cacheKey,
        { descriptor: structuredClone(descriptor), container, inspection },
        descriptor.metadata.estimatedBytes ?? 0,
      );

      return {
        ok: true,
        assetId: descriptor.assetId,
        status: 'loaded',
        fromCache: false,
        durationMs,
        container,
        inspection,
        validation,
      };
    } catch (err) {
      const durationMs =
        (typeof performance !== 'undefined' ? performance.now() : Date.now()) - started;
      const message = err instanceof Error ? err.message : 'Failed to load GLB/glTF asset.';
      const isNetwork =
        /404|not found|failed to fetch|network/i.test(message);
      return {
        ok: false,
        assetId: descriptor.assetId,
        status: 'failed',
        fromCache: false,
        durationMs,
        error: {
          code: isNetwork ? 'NETWORK_OR_NOT_FOUND' : 'PARSE_ERROR',
          assetId: descriptor.assetId,
          url: descriptor.url,
          message,
        },
      };
    }
  }

  public disposeAsset(assetId: string, version: string, url: string): boolean {
    const cacheKey = `${assetId}@${version}:${url}`;
    return this.cache.delete(cacheKey);
  }

  public disposeAll(): void {
    this.cache.clear(true);
    performanceMetrics.setAssetCacheProvider(null);
  }
}
