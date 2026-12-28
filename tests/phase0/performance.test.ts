import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  PerformanceMetricsCollector,
  sampleBabylonSceneStats,
} from '../../src/performance/PerformanceMetrics.ts';

describe('PerformanceMetricsCollector', () => {
  it('computes rolling avg, p95 frame time, and estimated FPS accurately', () => {
    const collector = new PerformanceMetricsCollector(20);
    collector.recordAppStartup(420.5);
    collector.recordRendererInit(130.2);
    collector.recordSceneInit('showroom', 55.1);
    collector.recordAssetLoad('fixture.glb', 12.4);
    collector.setActiveScene('showroom');

    for (let i = 1; i <= 20; i += 1) {
      collector.recordFrame(i === 20 ? 40 : 10);
    }

    const snap = collector.getSnapshot();
    assert.equal(snap.appStartupMs, 420.5);
    assert.equal(snap.rendererInitMs, 130.2);
    assert.equal(snap.sceneInitDurationsMs.showroom, 55.1);
    assert.equal(snap.assetLoadDurationsMs['fixture.glb'], 12.4);
    assert.equal(snap.activeSceneName, 'showroom');
    assert.equal(snap.rollingSampleCount, 20);
    assert.ok(Math.abs(snap.avgFrameTimeMs - 11.5) < 1e-6);
    assert.equal(snap.p95FrameTimeMs, 40);
    assert.ok(snap.estimatedFps > 80 && snap.estimatedFps < 95);
  });

  it('estimates Babylon scene resource counts and texture memory safely', () => {
    const stats = sampleBabylonSceneStats({
      meshes: [{}, {}, {}],
      geometries: [{}, {}],
      textures: [{ getSize: () => ({ width: 512, height: 512 }) }],
      getActiveMeshes: () => ({ length: 2 }),
      getEngine: () => ({ _drawCalls: { current: 14 } }),
    });
    assert.equal(stats.totalMeshCount, 3);
    assert.equal(stats.activeMeshCount, 2);
    assert.equal(stats.geometryCount, 2);
    assert.equal(stats.textureCount, 1);
    assert.equal(stats.drawCalls, 14);
    assert.ok(stats.estimatedTextureMemoryBytes > 1_000_000);
  });
});
