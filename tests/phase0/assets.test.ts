import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  detectAssetFormat,
  isLoadableAssetUrl,
  isPendingAssetRef,
  parseGlbBinaryHeader,
  type AssetSceneInspection,
  type BaseAssetDescriptor,
} from '../../src/assets/core/AssetTypes.ts';
import { AssetRegistry } from '../../src/assets/core/AssetRegistry.ts';
import { createDefaultAssetRegistry } from '../../src/assets/core/AssetManifest.ts';
import {
  validateAssetDescriptor,
  validateInspectedAsset,
} from '../../src/assets/core/AssetValidation.ts';
import { AssetCache } from '../../src/assets/cache/AssetCache.ts';
import {
  GlbModularVehicleAdapter,
  type ModularAssetLoaderPort,
} from '../../src/rendering/adapters/VehicleRenderAdapter.ts';
import { createKx01ComponentRegistry } from '../../src/engineering/vehicle/registry/kx01Components.ts';

describe('Asset Pipeline Core, Validation & Cache', () => {
  it('rejects pending:// references as loadable URLs and detects GLB/glTF formats', () => {
    assert.equal(isPendingAssetRef('pending://kx01/engine.block.glb'), true);
    assert.equal(isLoadableAssetUrl('pending://kx01/engine.block.glb'), false);
    assert.equal(isLoadableAssetUrl('/assets/models/car.glb'), true);
    assert.equal(isLoadableAssetUrl('https://example.com/car.gltf?v=1'), true);
    assert.equal(detectAssetFormat('/assets/car.glb'), 'glb');
    assert.equal(detectAssetFormat('/assets/car.gltf?cache=2'), 'gltf');
    assert.equal(detectAssetFormat('/assets/car.obj'), null);
  });

  it('registers, queries, deduplicates, and isolates AssetRegistry entries', () => {
    const reg = createDefaultAssetRegistry();
    assert.ok(reg.size >= 3);
    const first = reg.get('kx01.engine.block');
    assert.ok(first);
    assert.equal(isPendingAssetRef(first!.url), true);

    assert.throws(() => reg.register(first!), /Duplicate assetId/);

    const customReg = new AssetRegistry();
    customReg.register({
      assetId: 'fixture.tri',
      version: '1.0.0',
      category: 'fixture',
      format: 'glb',
      url: '/fixtures/minimal_cube.glb',
      coordinateConvention: 'iso8855',
      metadata: { label: 'Fixture', source: 'test-fixture' },
    });
    assert.equal(customReg.getByCategory('fixture').length, 1);
    assert.equal(customReg.remove('fixture.tri'), true);
    assert.equal(customReg.size, 0);
  });

  it('enforces explicit importTransform for non-ISO-8855 coordinate conventions', () => {
    const badDesc: BaseAssetDescriptor = {
      assetId: 'test.yup',
      version: '1.0.0',
      category: 'vehicle',
      format: 'glb',
      url: '/models/car.glb',
      coordinateConvention: 'gltf-y-up',
      metadata: { label: 'Y-up Car', source: 'authored' },
    };
    const badReport = validateAssetDescriptor(badDesc);
    assert.equal(badReport.valid, false);
    assert.ok(badReport.issues.some((i) => i.code === 'MISSING_IMPORT_TRANSFORM'));

    const fixedReport = validateAssetDescriptor({
      ...badDesc,
      importTransform: {
        position: { x: 0, y: 0, z: 0 },
        rotation: { roll: Math.PI / 2, pitch: 0, yaw: Math.PI / 2 },
        scale: { x: 1, y: 1, z: 1 },
      },
    });
    assert.equal(fixedReport.valid, true);
  });

  it('validates pending:// descriptors with warning rather than fake HTTP error', () => {
    const report = validateAssetDescriptor({
      assetId: 'kx01.body',
      version: '0.1.0',
      category: 'vehicle',
      format: 'glb',
      url: 'pending://kx01/body.glb',
      coordinateConvention: 'iso8855',
      metadata: { label: 'Pending body', source: 'procedural-standin' },
    });
    assert.equal(report.valid, true);
    assert.ok(report.issues.some((i) => i.code === 'PENDING_ASSET_REF' && i.severity === 'warning'));
  });

  it('validates inspected scene hierarchy for missing root/attachment nodes, scale, empty meshes, and materials', () => {
    const desc: BaseAssetDescriptor = {
      assetId: 'kx01.door',
      version: '1.0.0',
      category: 'component',
      format: 'glb',
      url: '/models/door.glb',
      coordinateConvention: 'iso8855',
      expectedRootNode: 'door_root',
      expectedAttachmentNodes: ['hinge_upper'],
      expectedMaterialSlots: ['body_paint'],
      metadata: { label: 'Door', source: 'authored' },
    };
    const badInspection: AssetSceneInspection = {
      format: 'glb',
      url: desc.url,
      rootNodes: ['wrong_root'],
      nodes: [
        {
          id: 'n1',
          name: 'wrong_root',
          parentName: null,
          position: { x: 0, y: 0, z: 0 },
          rotation: { x: 0, y: 0, z: 0 },
          scale: { x: 100000, y: 1, z: 1 },
        },
      ],
      meshes: [
        {
          id: 'm1',
          name: 'empty_mesh',
          materialName: null,
          vertexCount: 0,
          indexCount: 0,
          hasGeometry: false,
          boundingBox: null,
        },
      ],
      materials: [],
      bounds: null,
    };

    const report = validateInspectedAsset(desc, badInspection);
    assert.equal(report.valid, false);
    const codes = new Set(report.issues.map((i) => i.code));
    assert.ok(codes.has('MISSING_ROOT_NODE'));
    assert.ok(codes.has('MISSING_ATTACHMENT_NODE'));
    assert.ok(codes.has('UNEXPECTED_SCALE'));
    assert.ok(codes.has('EMPTY_GEOMETRY'));
    assert.ok(codes.has('MISSING_MATERIAL'));
    assert.ok(codes.has('MISSING_MATERIAL_SLOT'));
  });

  it('parses the minimal valid GLB 2.0 binary test fixture cleanly', () => {
    const fixturePath = path.resolve('tests/fixtures/minimal_cube.glb');
    const buffer = fs.readFileSync(fixturePath);
    const parsed = parseGlbBinaryHeader(buffer);
    assert.equal(parsed.valid, true);
    assert.equal(parsed.version, 2);
    assert.ok(parsed.json);
    assert.equal((parsed.json!.asset as { version: string }).version, '2.0');
    assert.equal((parsed.json!.nodes as Array<{ name: string }>)[0].name, 'kx_root');
  });

  it('rejects truncated or non-GLB binary data safely', () => {
    const bad = parseGlbBinaryHeader(new Uint8Array([1, 2, 3, 4]));
    assert.equal(bad.valid, false);
    assert.ok(bad.error);
  });

  it('evicts least-recently-used unretained entries in AssetCache and fires disposal callback', () => {
    const evicted: string[] = [];
    const cache = new AssetCache<string>({
      maxEntries: 2,
      onEvict: (key) => evicted.push(key),
    });

    cache.set('a', 'asset-a', 100, 1); // retained
    cache.set('b', 'asset-b', 100, 0);
    cache.set('c', 'asset-c', 100, 0); // should evict 'b', not retained 'a'

    assert.equal(cache.has('a'), true);
    assert.equal(cache.has('b'), false);
    assert.equal(cache.has('c'), true);
    assert.deepEqual(evicted, ['b']);
    assert.equal(cache.get('c'), 'asset-c');
    assert.equal(cache.get('missing'), undefined);
    const metrics = cache.getMetrics();
    assert.equal(metrics.hits, 1);
    assert.equal(metrics.misses, 1);
    assert.equal(metrics.evictions, 1);
  });

  it('GlbModularVehicleAdapter rejects pending:// safely and falls back cleanly on missing assets', async () => {
    const registry = createKx01ComponentRegistry();
    const blockComp = registry.get('kx01_engine_i4_20l_block') ?? registry.getAll()[0];
    assert.ok(blockComp);

    let loadCalls = 0;
    const mockLoader: ModularAssetLoaderPort = {
      async load(descriptor) {
        loadCalls += 1;
        return {
          ok: false,
          assetId: descriptor.assetId,
          status: 'failed',
          fromCache: false,
          durationMs: 1.5,
          error: {
            code: 'NETWORK_OR_NOT_FOUND',
            assetId: descriptor.assetId,
            url: descriptor.url,
            message: '404 Not Found',
          },
        };
      },
    };

    const adapter = new GlbModularVehicleAdapter(mockLoader);
    adapter.attachComponent('slot.test', blockComp!, {
      position: { x: 0, y: 0, z: 0 },
      rotation: { roll: 0, pitch: 0, yaw: 0 },
    });

    // pending:// must NOT even invoke the network loader
    const pendingRes = await adapter.loadComponentAsset(blockComp!);
    assert.equal(pendingRes.loaded, false);
    assert.equal(loadCalls, 0);
    assert.ok(pendingRes.note.includes('pending://'));

    // Real URL returning 404 must degrade gracefully without throwing
    const realUrlComp = {
      ...blockComp!,
      visualMetadata: {
        ...blockComp!.visualMetadata,
        assetRef: '/models/missing_part.glb',
      },
    };
    const missingRes = await adapter.loadComponentAsset(realUrlComp);
    assert.equal(missingRes.loaded, false);
    assert.equal(loadCalls, 1);
    assert.ok(missingRes.note.includes('NETWORK_OR_NOT_FOUND'));
    assert.equal(adapter.getAttachedSlots()[0].assetLoaded, false);
  });
});
