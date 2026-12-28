/**
 * Lightweight, allocation-conscious performance metrics collector for KINETRAXIS.
 *
 * Intentionally decoupled from React state so continuous render metrics NEVER trigger
 * per-frame React re-renders. UI screens (e.g., Settings Diagnostics) pull immutable
 * snapshots on demand.
 */

export interface SceneResourceStats {
  drawCalls: number | null;
  activeMeshCount: number;
  totalMeshCount: number;
  geometryCount: number;
  textureCount: number;
  estimatedTextureMemoryBytes: number;
}

export interface AssetCacheMetricsSnapshot {
  entryCount: number;
  hits: number;
  misses: number;
  evictions: number;
  estimatedBytes: number;
}

export interface PerformanceBaselineSnapshot {
  appStartupMs: number | null;
  rendererInitMs: number | null;
  sceneInitDurationsMs: Record<string, number>;
  assetLoadDurationsMs: Record<string, number>;
  rollingSampleCount: number;
  avgFrameTimeMs: number;
  p95FrameTimeMs: number;
  estimatedFps: number;
  activeSceneName: string | null;
  sceneStats: SceneResourceStats | null;
  assetCache: AssetCacheMetricsSnapshot | null;
  capturedAtMs: number;
}

export class PerformanceMetricsCollector {
  private readonly maxSamples: number;
  private readonly frameSamples: Float64Array;
  private sampleCount = 0;
  private sampleCursor = 0;

  private appStartupMs: number | null = null;
  private rendererInitMs: number | null = null;
  private readonly sceneInitDurationsMs = new Map<string, number>();
  private readonly assetLoadDurationsMs = new Map<string, number>();
  private activeSceneName: string | null = null;
  private sceneStats: SceneResourceStats | null = null;
  private cacheMetricsProvider: (() => AssetCacheMetricsSnapshot) | null = null;

  constructor(maxSamples = 120) {
    this.maxSamples = Math.max(10, maxSamples);
    this.frameSamples = new Float64Array(this.maxSamples);
  }

  public recordAppStartup(durationMs: number): void {
    if (Number.isFinite(durationMs) && durationMs >= 0) {
      this.appStartupMs = durationMs;
    }
  }

  public recordRendererInit(durationMs: number): void {
    if (Number.isFinite(durationMs) && durationMs >= 0) {
      this.rendererInitMs = durationMs;
    }
  }

  public recordSceneInit(sceneName: string, durationMs: number): void {
    if (Number.isFinite(durationMs) && durationMs >= 0) {
      this.sceneInitDurationsMs.set(sceneName, durationMs);
    }
  }

  public recordAssetLoad(assetId: string, durationMs: number): void {
    if (Number.isFinite(durationMs) && durationMs >= 0) {
      this.assetLoadDurationsMs.set(assetId, durationMs);
    }
  }

  public setActiveScene(sceneName: string): void {
    this.activeSceneName = sceneName;
  }

  public setAssetCacheProvider(provider: (() => AssetCacheMetricsSnapshot) | null): void {
    this.cacheMetricsProvider = provider;
  }

  public recordFrame(frameTimeMs: number): void {
    if (!Number.isFinite(frameTimeMs) || frameTimeMs < 0) return;
    this.frameSamples[this.sampleCursor] = frameTimeMs;
    this.sampleCursor = (this.sampleCursor + 1) % this.maxSamples;
    if (this.sampleCount < this.maxSamples) {
      this.sampleCount += 1;
    }
  }

  public updateSceneStats(stats: SceneResourceStats): void {
    this.sceneStats = { ...stats };
  }

  public getSnapshot(): PerformanceBaselineSnapshot {
    let avgFrameTimeMs = 0;
    let p95FrameTimeMs = 0;

    if (this.sampleCount > 0) {
      let sum = 0;
      const copy = new Array<number>(this.sampleCount);
      for (let i = 0; i < this.sampleCount; i += 1) {
        const val = this.frameSamples[i];
        sum += val;
        copy[i] = val;
      }
      avgFrameTimeMs = sum / this.sampleCount;
      copy.sort((a, b) => a - b);
      const p95Idx = Math.min(copy.length - 1, Math.floor(copy.length * 0.95));
      p95FrameTimeMs = copy[p95Idx];
    }

    const estimatedFps = avgFrameTimeMs > 0.0001 ? Math.min(1000, 1000 / avgFrameTimeMs) : 0;

    return {
      appStartupMs: this.appStartupMs,
      rendererInitMs: this.rendererInitMs,
      sceneInitDurationsMs: Object.fromEntries(this.sceneInitDurationsMs.entries()),
      assetLoadDurationsMs: Object.fromEntries(this.assetLoadDurationsMs.entries()),
      rollingSampleCount: this.sampleCount,
      avgFrameTimeMs,
      p95FrameTimeMs,
      estimatedFps,
      activeSceneName: this.activeSceneName,
      sceneStats: this.sceneStats ? { ...this.sceneStats } : null,
      assetCache: this.cacheMetricsProvider ? this.cacheMetricsProvider() : null,
      capturedAtMs: Date.now(),
    };
  }

  public resetFrames(): void {
    this.sampleCount = 0;
    this.sampleCursor = 0;
    this.frameSamples.fill(0);
  }
}

/** Shared singleton collector for the active KINETRAXIS runtime. */
export const performanceMetrics = new PerformanceMetricsCollector(120);

/**
 * Estimates Babylon.js Scene resource counters safely without allocating heavy arrays.
 * Texture memory estimate assumes RGBA8 (4 bytes/px) × 1.33 mipmap overhead when dimensions exist.
 */
export function sampleBabylonSceneStats(scene: {
  meshes: ReadonlyArray<{ isEnabled?: () => boolean; isVisible?: boolean; getTotalVertices?: () => number }>;
  geometries: ReadonlyArray<unknown>;
  textures: ReadonlyArray<{ getSize?: () => { width: number; height: number } }>;
  getActiveMeshes?: () => { length: number };
  getEngine?: () => { _drawCalls?: { current?: number } };
}): SceneResourceStats {
  let estimatedTextureMemoryBytes = 0;
  for (const tex of scene.textures) {
    if (typeof tex.getSize === 'function') {
      const sz = tex.getSize();
      if (sz && sz.width > 0 && sz.height > 0) {
        estimatedTextureMemoryBytes += Math.round(sz.width * sz.height * 4 * 1.33);
      }
    }
  }

  const activeMeshCount =
    typeof scene.getActiveMeshes === 'function' ? scene.getActiveMeshes().length : scene.meshes.length;
  const engine = typeof scene.getEngine === 'function' ? scene.getEngine() : undefined;
  const drawCalls =
    typeof engine?._drawCalls?.current === 'number' ? engine._drawCalls.current : null;

  return {
    drawCalls,
    activeMeshCount,
    totalMeshCount: scene.meshes.length,
    geometryCount: scene.geometries.length,
    textureCount: scene.textures.length,
    estimatedTextureMemoryBytes,
  };
}
