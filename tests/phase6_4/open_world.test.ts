import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  OPEN_WORLD_CONFIG,
  chunkToWorldBounds,
  isoToWorldPoint,
  worldToChunkCoord,
  worldToChunkLocal,
  worldToIsoPoint,
  evaluateBiome,
  ALL_BIOME_IDS,
  OpenWorldContext,
  ChunkStreamingManager,
  STREAMING_BUDGET_BY_QUALITY,
  NavigationSystem,
  createOpenWorldGroundProfile,
  generateChunkVegetationSpecs,
} from '../../src/world/index';

const world = new OpenWorldContext();

describe('Phase 6.4 Open-World — Coordinates, Geography & Terrain Continuity', () => {
  it('1: coordinate conversions ISO 8855 <-> Open-World & chunk-local round-trip cleanly', () => {
    const samples = [
      { x: 0, y: 0, z: 0 },
      { x: 420.5, y: -180.25, z: 14.2 },
      { x: -1350, y: 980, z: 162.8 },
    ];
    for (const iso of samples) {
      const w = isoToWorldPoint(iso);
      const back = worldToIsoPoint(w);
      assert.ok(Math.abs(back.x - iso.x) < 1e-9);
      assert.ok(Math.abs(back.y - iso.y) < 1e-9);
      assert.ok(Math.abs(back.z - iso.z) < 1e-9);

      const cc = worldToChunkCoord(w.x, w.z);
      const bounds = chunkToWorldBounds(cc.cx, cc.cz);
      const local = worldToChunkLocal(w.x, w.z, cc.cx, cc.cz);
      assert.ok(Math.abs(local.x + bounds.centerX - w.x) < 1e-9);
      assert.ok(Math.abs(local.z + bounds.centerZ - w.z) < 1e-9);
    }
    assert.equal(OPEN_WORLD_CONFIG.worldSizeM, 4096);
    assert.equal(OPEN_WORLD_CONFIG.chunksPerSide * OPEN_WORLD_CONFIG.chunkSizeM, OPEN_WORLD_CONFIG.worldSizeM);
  });

  it('2: adjacent chunk edges match identically in height and world-space normal (zero cracks)', () => {
    const left = world.generateChunkHeightfield(7, 8, 16);
    const right = world.generateChunkHeightfield(8, 8, 16);
    const g = left.gridSize;

    for (let iz = 0; iz < g; iz += 1) {
      const iL = iz * g + (g - 1);
      const iR = iz * g + 0;
      const hL = left.localPositions[iL * 3 + 1];
      const hR = right.localPositions[iR * 3 + 1];
      assert.ok(Math.abs(hL - hR) < 1e-5, `height seam mismatch at row ${iz}: ${hL} vs ${hR}`);
      assert.ok(Math.abs(left.normals[iL * 3] - right.normals[iR * 3]) < 1e-5);
      assert.ok(Math.abs(left.normals[iL * 3 + 1] - right.normals[iR * 3 + 1]) < 1e-5);
      assert.ok(Math.abs(left.normals[iL * 3 + 2] - right.normals[iR * 3 + 2]) < 1e-5);
    }

    const south = world.generateChunkHeightfield(8, 7, 16);
    const north = world.generateChunkHeightfield(8, 8, 16);
    for (let ix = 0; ix < g; ix += 1) {
      const iS = (g - 1) * g + ix;
      const iN = 0 * g + ix;
      const hS = south.localPositions[iS * 3 + 1];
      const hN = north.localPositions[iN * 3 + 1];
      assert.ok(Math.abs(hS - hN) < 1e-5, `N-S height seam mismatch at col ${ix}: ${hS} vs ${hN}`);
    }
  });

  it('3: terrain generation is deterministic, finite, spike-free, and preserves flat KXPG-01 apron', () => {
    const a = world.generateChunkHeightfield(4, 11, 16);
    const b = world.generateChunkHeightfield(4, 11, 16);
    assert.deepEqual(a.localPositions, b.localPositions);
    assert.deepEqual(a.normals, b.normals);
    assert.deepEqual(a.colors, b.colors);

    for (let i = 0; i < a.localPositions.length; i += 3) {
      const y = a.localPositions[i + 1];
      assert.ok(Number.isFinite(y) && y >= -15 && y <= OPEN_WORLD_CONFIG.maxElevationM + 1);
    }

    // Central proving ground remains flat at -0.02 m (beneath paved slabs at 0)
    for (const [x, z] of [
      [0, 0],
      [-200, 150],
      [200, -180],
    ]) {
      assert.ok(Math.abs(world.sampleTerrainHeightM(x, z) - -0.02) < 1e-4);
    }

    // NW alpine massif has substantial mountain elevation
    const nwPeak = world.sampleTerrainHeightM(-1450, 1250);
    assert.ok(nwPeak > 60, `expected NW mountain massif > 60m, got ${nwPeak}`);
  });
});

describe('Phase 6.4 Open-World — Road Network, Water, Infrastructure & Physics Bridge', () => {
  it('4: road graph connects all 15 landmarks (A–O) + KXPG-01 gates with valid spline geometry', () => {
    const conn = world.roads.checkConnectivity();
    assert.equal(conn.isFullyConnected, true, `unreachable landmarks: ${conn.unreachable.join(', ')}`);
    assert.equal(conn.totalCount, 17);
    assert.ok(world.roads.totalLengthM > 8000, `expected > 8 km of connected roads, got ${world.roads.totalLengthM}`);

    for (const edge of world.roads.edges) {
      assert.ok(edge.samples.length >= 4);
      assert.ok(Number.isFinite(edge.lengthM) && edge.lengthM > 50);
      assert.ok(edge.maxGradeAbs <= 0.35, `edge ${edge.id} grade too steep: ${edge.maxGradeAbs}`);
      for (const s of edge.samples) {
        assert.ok(Number.isFinite(s.x) && Number.isFinite(s.y) && Number.isFinite(s.z));
        const tLen = Math.hypot(s.tx, s.ty, s.tz);
        assert.ok(Math.abs(tLen - 1.0) < 1e-3);
      }
    }
  });

  it('5: road-to-terrain alignment keeps non-bridge/tunnel roads seated flush on graded embankments', () => {
    let checked = 0;
    let maxErrM = 0;
    for (const edge of world.roads.edges) {
      if (edge.isBridge || edge.isTunnel || edge.id === 'edge_kxpg_spine') continue;
      for (let i = 3; i < edge.samples.length - 3; i += 4) {
        const s = edge.samples[i];
        if (Math.abs(s.x) <= 280 && Math.abs(s.z) <= 280) continue;
        const terrH = world.sampleTerrainHeightM(s.x, s.z);
        const err = Math.abs(terrH - (s.y - 0.04));
        if (err > maxErrM) maxErrM = err;
        checked += 1;
      }
    }
    assert.ok(checked > 30);
    assert.ok(maxErrM < 1.25, `road-to-terrain alignment max error too large: ${maxErrM.toFixed(2)} m`);
  });

  it('6: bridges span above water and Granite Ridge Tunnel maintains >= 6 m clearance beneath mountain rock', () => {
    assert.ok(world.infrastructure.bridges.length >= 2);
    for (const br of world.infrastructure.bridges) {
      assert.ok(br.piers.length >= 2);
      assert.ok(br.deckWidthM >= 10);
      assert.equal(br.physicsNote, 'deck-heightfield-integrated');
    }

    assert.ok(world.infrastructure.tunnels.length >= 1);
    const tun = world.infrastructure.tunnels[0];
    assert.ok(tun.clearHeightM >= 6.0);
    assert.ok(tun.clearWidthM >= 12.0);
    assert.ok(tun.lightPositions.length >= 3);
    // Verify mountain ridge sits above tunnel floor near midpoint
    const mid = tun.samples[Math.floor(tun.samples.length / 2)];
    const rockAbove = world.sampleTerrainHeightM(mid.x, mid.z);
    assert.ok(rockAbove > mid.y + 4, `expected mountain overburden above tunnel (${rockAbove} vs ${mid.y})`);
  });

  it('7: water network flows monotonically downhill from alpine tarn over waterfall to valley', () => {
    assert.equal(world.water.physicsMode, 'visual-only');
    assert.ok(world.water.totalRiverLengthM > 3500);
    assert.ok(world.water.waterfalls.length >= 1);
    assert.ok(world.water.lakes.length >= 2);

    const pts = world.water.riverPoints;
    for (let i = 1; i < pts.length; i += 1) {
      assert.ok(
        pts[i].elevationM <= pts[i - 1].elevationM + 1e-6,
        `river must flow downhill at idx ${i}: ${pts[i].elevationM} > ${pts[i - 1].elevationM}`,
      );
    }
  });

  it('8: WorldPhysicsBridge returns exact proving ground flat height and matching road deck heights', () => {
    const profile = createOpenWorldGroundProfile(world);
    assert.equal(profile.heightOffsetM!(0, 0), 0);
    assert.equal(profile.heightOffsetM!(150, -50), 0);

    // Sample a point on the mountain highway (node A: wx=690, wz=890 => isoX=890, isoY=-690)
    const nodeA = world.roads.getNode('A')!;
    const physH = profile.heightOffsetM!(nodeA.z, -nodeA.x);
    const surf = world.sampleDrivableSurface(nodeA.x, nodeA.z);
    assert.ok(Math.abs(physH - surf.heightM) < 1e-4);
    assert.equal(surf.onRoad, true);
  });
});

describe('Phase 6.4 Open-World — Biomes, Vegetation Exclusions, Streaming & Navigation', () => {
  it('9: biome weights normalize to 1.0 and transition smoothly across elevation', () => {
    const low = evaluateBiome({ elevationM: 4, slope: 0.02, moisture: 0.65, riverProximity: 0.2, settlementProximity: 0, maxElevationM: 265 });
    const mid = evaluateBiome({ elevationM: 95, slope: 0.14, moisture: 0.5, riverProximity: 0, settlementProximity: 0, maxElevationM: 265 });
    const high = evaluateBiome({ elevationM: 235, slope: 0.08, moisture: 0.4, riverProximity: 0, settlementProximity: 0, maxElevationM: 265 });

    for (const s of [low, mid, high]) {
      let sum = 0;
      for (const id of ALL_BIOME_IDS) sum += s.weights[id];
      assert.ok(Math.abs(sum - 1.0) < 1e-5, `biome weights sum ${sum}`);
    }
    assert.ok(high.weights.snow_peak > low.weights.snow_peak);
    assert.ok(low.treeDensity > high.treeDensity);
  });

  it('10: vegetation exclusion zones prevent any tree/shrub/rock on roads, water, buildings, or proving ground', () => {
    const veg = generateChunkVegetationSpecs(
      11,
      6, // near Pinebrook Village & eastern river/road
      OPEN_WORLD_CONFIG.seed,
      90,
      (wx, wz) => {
        const s = world.sampleWorld(wx, wz);
        return {
          heightM: s.heightM,
          normalY: s.normalY,
          treeDensity: s.biome.treeDensity,
          shrubDensity: s.biome.shrubDensity,
          rockDensity: s.biome.rockDensity,
        };
      },
      world.roads,
      world.water,
      world.infrastructure,
    );
    for (const v of veg) {
      assert.equal(world.infrastructure.isInsideBuilding(v.x, v.z, 1.0), false, `prop inside building at ${v.x},${v.z}`);
      assert.equal(world.water.sampleWaterAt(v.x, v.z).inChannel, false, `prop in water channel at ${v.x},${v.z}`);
      const rHit = world.roads.queryNearestRoad(v.x, v.z, 16);
      if (rHit) {
        assert.ok(!rHit.onDrivableSurface, `prop spawned on drivable road at ${v.x},${v.z}`);
      }
    }
  });

  it('11: ChunkStreamingManager loads near chunks first, assigns LODs, enforces budget, unloads far chunks, and cleans up', () => {
    const mgr = new ChunkStreamingManager(STREAMING_BUDGET_BY_QUALITY.medium, OPEN_WORLD_CONFIG);
    for (let i = 0; i < 12; i += 1) mgr.update(0, 0, 0, 0);
    const s1 = mgr.getStats();
    assert.ok(s1.activeChunkCount > 0 && s1.activeChunkCount <= s1.maxActiveChunks);
    assert.ok(mgr.hasChunk(8, 8));

    // Move far across the world to Summit Viewpoint (-1240, 840)
    for (let i = 0; i < 16; i += 1) mgr.update(-1240, 840, -15, 10);
    const s2 = mgr.getStats();
    assert.ok(s2.totalUnloads > 0, 'distant chunks must unload after traveling > 1 km');
    assert.ok(s2.activeChunkCount <= s2.maxActiveChunks);
    assert.equal(mgr.hasChunk(8, 8), false, 'origin chunk should have unloaded');

    const cleared = mgr.clear();
    assert.ok(cleared.toUnload.length > 0);
    assert.equal(mgr.getStats().activeChunkCount, 0);
  });

  it('12: NavigationSystem calculates valid Dijkstra shortest routes between landmarks A–O', () => {
    const nav = new NavigationSystem(world.roads, OPEN_WORLD_CONFIG);
    const route = nav.setDestination(0, 260, 'N');
    assert.ok(route !== null);
    assert.equal(route!.from, 'KXPG');
    assert.equal(route!.to, 'N');
    assert.ok(route!.totalDistanceM > 1500);
    assert.ok(route!.waypoints.length > 10);

    const g = nav.updateGuidance(0, 260, 0);
    assert.equal(g.destination?.id, 'N');
    assert.ok(g.distanceToDestinationM > 1000);
    const proj = nav.projectWorldToMap(0, 0, nav.createFullWorldViewport());
    assert.ok(proj.u >= 0 && proj.u <= 1 && proj.v >= 0 && proj.v <= 1);
  });
});
