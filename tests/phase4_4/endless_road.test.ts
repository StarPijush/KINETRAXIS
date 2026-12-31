import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_ENDLESS_ROAD_CONFIG,
  EndlessRoadPool,
  computeSegmentDashOffsets,
  computeSegmentMarker,
  validateEndlessRoadConfig,
} from '../../src/rendering/driving/EndlessRoadPool';

describe('Phase 4.4 — Endless Procedural Road Segment Pool', () => {
  it('validates default config and rejects invalid geometry', () => {
    assert.doesNotThrow(() => validateEndlessRoadConfig(DEFAULT_ENDLESS_ROAD_CONFIG));
    assert.throws(() =>
      validateEndlessRoadConfig({ ...DEFAULT_ENDLESS_ROAD_CONFIG, segmentLengthM: 0 }),
    );
    assert.throws(() =>
      validateEndlessRoadConfig({
        ...DEFAULT_ENDLESS_ROAD_CONFIG,
        laneHalfWidthM: DEFAULT_ENDLESS_ROAD_CONFIG.roadWidthM,
      }),
    );
    assert.throws(() =>
      validateEndlessRoadConfig({ ...DEFAULT_ENDLESS_ROAD_CONFIG, markerSpacingM: 20 }),
    );
  });

  it('aligns center-line dashes identically across segment boundaries with zero gaps or overlap', () => {
    const cfg = DEFAULT_ENDLESS_ROAD_CONFIG;
    const dashes = computeSegmentDashOffsets(cfg);
    assert.ok(dashes.length === 4, `expected 4 dashes per 40m segment, got ${dashes.length}`);

    const period = cfg.dashLengthM + cfg.dashSpacingM;
    // Check intra-segment spacing
    for (let i = 1; i < dashes.length; i += 1) {
      assert.ok(Math.abs(dashes[i].centerZ - dashes[i - 1].centerZ - period) < 1e-9);
    }
    // Check boundary wrap continuity between segment N last dash and segment N+1 first dash
    const lastWorld = cfg.originZ + cfg.segmentLengthM * 0.5 + dashes[dashes.length - 1].centerZ;
    const nextFirstWorld = cfg.originZ + cfg.segmentLengthM * 1.5 + dashes[0].centerZ;
    assert.ok(
      Math.abs(nextFirstWorld - lastWorld - period) < 1e-9,
      `dash period jump across boundary: ${nextFirstWorld - lastWorld} vs ${period}`,
    );
  });

  it('recycles a fixed bounded pool continuously over 50 km forward without gaps, overlap, or growth', () => {
    const pool = new EndlessRoadPool();
    const initialSize = pool.getPoolSize();

    for (let z = 0; z <= 50_000; z += 17.5) {
      pool.update(z);
      assert.equal(pool.getPoolSize(), initialSize, 'pool size must stay strictly constant');
      assert.equal(pool.getActiveCount(), initialSize, 'all pool slots must stay active');

      const active = pool
        .getSlots()
        .filter((s) => s.active)
        .sort((a, b) => a.segmentIndex - b.segmentIndex);

      // No duplicate segment indices and no overlap with static KXPG-01 corridor [-20, 260)
      const seen = new Set<number>();
      for (const s of active) {
        assert.equal(seen.has(s.segmentIndex), false, `duplicate segment index ${s.segmentIndex}`);
        seen.add(s.segmentIndex);
        assert.equal(pool.overlapsStaticCorridor(s.segmentIndex), false);
      }

      // Once well past the static corridor, all active segments must be strictly contiguous
      if (z > 600) {
        for (let i = 1; i < active.length; i += 1) {
          assert.equal(
            active[i].segmentIndex,
            active[i - 1].segmentIndex + 1,
            `gap detected at z=${z}`,
          );
          assert.ok(
            Math.abs(active[i].startZ - active[i - 1].endZ) < 1e-9,
            'adjacent segment edges must meet flush',
          );
        }
        // Vehicle must always sit strictly within the active corridor
        assert.ok(z >= active[0].startZ && z <= active[active.length - 1].endZ);
      }
    }

    assert.ok(pool.getRecycleCount() > 1000, 'segments must recycle continuously over 50 km');
  });

  it('recycles cleanly in reverse (negative Z) past the start bay', () => {
    const pool = new EndlessRoadPool();
    pool.update(0);
    for (let z = 0; z >= -2000; z -= 25) {
      pool.update(z);
      assert.equal(pool.getPoolSize(), DEFAULT_ENDLESS_ROAD_CONFIG.poolCount);
      for (const s of pool.getSlots()) {
        assert.equal(pool.overlapsStaticCorridor(s.segmentIndex), false);
      }
    }
    const active = pool.getSlots().filter((s) => s.active).sort((a, b) => a.startZ - b.startZ);
    assert.ok(-2000 >= active[0].startZ && -2000 <= active[active.length - 1].endZ);
  });

  it('places deterministic distance markers at exact world-Z multiples', () => {
    const m0 = computeSegmentMarker(260, 300, 50);
    assert.equal(m0, null, '[260, 300) contains no multiple of 50 (300 is exclusive end)');
    const m1 = computeSegmentMarker(300, 340, 50);
    assert.deepEqual(m1, { markerZ: 300, markerDistanceM: 300 });
    const m2 = computeSegmentMarker(340, 380, 50);
    assert.deepEqual(m2, { markerZ: 350, markerDistanceM: 350 });
  });
});
