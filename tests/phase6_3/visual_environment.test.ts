import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TERRAIN_EROSION_CONFIG,
  evaluateRiverCenterX,
  generateErodedTerrain,
} from '../../src/rendering/environment/TerrainErosion';
import {
  PBR_MATERIAL_PROFILES,
  type MaterialProfileId,
} from '../../src/rendering/environment/PBRMaterialLibrary';
import {
  ENVIRONMENT_MOODS,
  type EnvironmentMood,
} from '../../src/rendering/environment/AtmosphereSystem';
import {
  VISUAL_VALIDATION_PRESETS,
  VISUAL_VALIDATION_PRESET_LIST,
} from '../../src/rendering/environment/VisualValidationScenes';
import { mapThermalVfxForQuality } from '../../src/rendering/driving/ThermalVfxAdapter';
import type { RoadSurfaceId } from '../../src/simulation/surfaces/RoadSurfaceTypes';

describe('Phase 6.3 Visual Realism — Procedural Terrain & Erosion', () => {
  it('A: deterministic generation yields bit-exact heights, normals, splats, and stats for same seed', () => {
    const a = generateErodedTerrain({ resolution: 48, hydraulicIterations: 400, thermalIterations: 3 });
    const b = generateErodedTerrain({ resolution: 48, hydraulicIterations: 400, thermalIterations: 3 });
    assert.equal(a.heights.length, b.heights.length);
    for (let i = 0; i < a.heights.length; i += 1) {
      assert.equal(a.heights[i], b.heights[i], `height mismatch at ${i}`);
      assert.equal(a.riverMask[i], b.riverMask[i], `riverMask mismatch at ${i}`);
    }
    for (let i = 0; i < a.normals.length; i += 1) {
      assert.equal(a.normals[i], b.normals[i], `normal mismatch at ${i}`);
    }
    for (let i = 0; i < a.splat.length; i += 1) {
      assert.equal(a.splat[i], b.splat[i], `splat mismatch at ${i}`);
    }
    assert.equal(a.stats.totalErodedVolume, b.stats.totalErodedVolume);
    assert.equal(a.stats.totalDepositedVolume, b.stats.totalDepositedVolume);
    assert.equal(a.stats.maxHeightM, b.stats.maxHeightM);
    assert.equal(a.stats.minHeightM, b.stats.minHeightM);
  });

  it('B: distinct seeds produce distinct terrain topography', () => {
    const a = generateErodedTerrain({ seed: 1001, resolution: 48, hydraulicIterations: 200, thermalIterations: 2 });
    const b = generateErodedTerrain({ seed: 2002, resolution: 48, hydraulicIterations: 200, thermalIterations: 2 });
    let diffs = 0;
    for (let i = 0; i < a.heights.length; i += 1) {
      if (Math.abs(a.heights[i] - b.heights[i]) > 0.05) diffs += 1;
    }
    assert.ok(diffs > 100, `expected > 100 differing vertices, got ${diffs}`);
  });

  it('C: proving ground apron & endless N-S road corridor remain flat at -0.02 m without obstructing physics', () => {
    const field = generateErodedTerrain({ resolution: 64, hydraulicIterations: 500, thermalIterations: 3 });
    // Center pad
    for (let z = -220; z <= 220; z += 55) {
      for (let x = -220; x <= 220; x += 55) {
        const h = field.sampleHeightM(x, z);
        assert.ok(
          Math.abs(h - -0.02) < 1e-3,
          `expected flat apron height -0.02 at (${x}, ${z}), got ${h}`,
        );
      }
    }
    // Endless N-S corridor along x = 0
    for (let z = -800; z <= 800; z += 100) {
      const h = field.sampleHeightM(0, z);
      assert.ok(
        Math.abs(h - -0.02) < 1e-3,
        `expected flat corridor height -0.02 at (0, ${z}), got ${h}`,
      );
    }
  });

  it('D: erosion carves mountains, deposits sediment, and yields finite unit normals & normalized splats', () => {
    const field = generateErodedTerrain({ resolution: 64, hydraulicIterations: 600, thermalIterations: 4 });
    assert.ok(field.stats.maxHeightM > 35, `expected substantial mountain peaks, got ${field.stats.maxHeightM}`);
    assert.ok(field.stats.maxHeightM <= DEFAULT_TERRAIN_EROSION_CONFIG.maxPeakHeightM * 1.15);
    assert.ok(field.stats.totalErodedVolume > 0, 'hydraulic erosion must remove non-zero sediment');
    assert.ok(field.stats.totalDepositedVolume > 0, 'hydraulic erosion must deposit non-zero sediment');
    assert.ok(field.stats.riverVertexCount > 0, 'scenic river/lake basin must carve below water shore');

    for (let i = 0; i < field.stats.vertexCount; i += 1) {
      assert.ok(Number.isFinite(field.heights[i]), `non-finite height at ${i}`);
      const nx = field.normals[i * 3];
      const ny = field.normals[i * 3 + 1];
      const nz = field.normals[i * 3 + 2];
      const nLen = Math.hypot(nx, ny, nz);
      assert.ok(Math.abs(nLen - 1.0) < 1e-3, `normal not unit length at ${i}: ${nLen}`);
      assert.ok(ny > 0, `normal must point upward at ${i}`);

      const so = i * 5;
      const sum =
        field.splat[so] +
        field.splat[so + 1] +
        field.splat[so + 2] +
        field.splat[so + 3] +
        field.splat[so + 4];
      assert.ok(Math.abs(sum - 1.0) < 1e-3, `splat weights must sum to 1 at ${i}: ${sum}`);
    }
  });

  it('E: evaluateRiverCenterX remains smooth and strictly east of the flat proving ground', () => {
    let prev = evaluateRiverCenterX(-900);
    for (let z = -900; z <= 900; z += 15) {
      const rx = evaluateRiverCenterX(z);
      assert.ok(Number.isFinite(rx));
      assert.ok(rx > 275, `river must stay east of proving ground at z=${z}, got x=${rx}`);
      assert.ok(Math.abs(rx - prev) < 12, `river curve discontinuity at z=${z}`);
      prev = rx;
    }
  });
});

describe('Phase 6.3 Visual Realism — PBR Material Library, Moods & Validation Presets', () => {
  it('F: PBR material library covers core road, terrain, vehicle & environment categories with dielectric separation', () => {
    const requiredRoadIds: RoadSurfaceId[] = [
      'dry_asphalt',
      'wet_asphalt',
      'gravel',
      'dirt',
      'mud',
      'sand',
      'grass',
      'snow',
      'ice',
    ];
    for (const id of requiredRoadIds) {
      assert.ok(PBR_MATERIAL_PROFILES[id], `missing PBR profile for surface ${id}`);
    }
    const extraProfiles: MaterialProfileId[] = ['concrete', 'cobblestone', 'soil', 'rock', 'mountain_stone', 'wood', 'metal', 'bark', 'foliage', 'window_lit'];
    for (const id of extraProfiles) {
      assert.ok(PBR_MATERIAL_PROFILES[id], `missing extra PBR profile ${id}`);
    }

    // Strict dielectric separation for non-metallic natural & road materials
    const dielectrics: MaterialProfileId[] = [
      'dry_asphalt',
      'concrete',
      'gravel',
      'dirt',
      'mud',
      'cobblestone',
      'rubber',
      'grass',
      'soil',
      'sand',
      'rock',
      'snow',
      'wood',
      'bark',
      'foliage',
    ];
    for (const id of dielectrics) {
      const p = PBR_MATERIAL_PROFILES[id];
      assert.ok(p.metallic <= 0.02, `${id} should be dielectric (metallic <= 0.02), got ${p.metallic}`);
      assert.ok(p.roughness >= 0.05 && p.roughness <= 1.0, `${id} invalid roughness ${p.roughness}`);
    }

    // Bare metals stay metallic
    assert.ok(PBR_MATERIAL_PROFILES.chrome.metallic >= 0.9);
    assert.ok(PBR_MATERIAL_PROFILES.metal.metallic >= 0.8);
    assert.ok((PBR_MATERIAL_PROFILES.wet_asphalt.clearCoat ?? 0) > 0.5);
    assert.ok(PBR_MATERIAL_PROFILES.wet_asphalt.roughness < PBR_MATERIAL_PROFILES.dry_asphalt.roughness);
  });

  it('G: all 6 lighting moods have finite optical parameters and expected night/fog relationships', () => {
    const expected: EnvironmentMood[] = [
      'daylight',
      'overcast',
      'sunrise',
      'sunset',
      'night',
      'foggy_mountain',
    ];
    for (const moodId of expected) {
      const m = ENVIRONMENT_MOODS[moodId];
      assert.ok(m, `missing mood ${moodId}`);
      assert.ok(Number.isFinite(m.sunIntensity) && m.sunIntensity > 0);
      assert.ok(Number.isFinite(m.hemiIntensity) && m.hemiIntensity > 0);
      assert.ok(Number.isFinite(m.fogDensity) && m.fogDensity > 0);
      assert.ok(Number.isFinite(m.exposure) && m.exposure > 0.5);
    }
    assert.ok(ENVIRONMENT_MOODS.night.sunIntensity < ENVIRONMENT_MOODS.daylight.sunIntensity);
    assert.ok(ENVIRONMENT_MOODS.night.windowGlow > ENVIRONMENT_MOODS.daylight.windowGlow);
    assert.equal(ENVIRONMENT_MOODS.night.headlightsRecommended, true);
    assert.equal(ENVIRONMENT_MOODS.daylight.headlightsRecommended, false);
    assert.ok(ENVIRONMENT_MOODS.foggy_mountain.fogDensity > ENVIRONMENT_MOODS.daylight.fogDensity * 2.5);
  });

  it('H: all 12 visual validation presets A–L are registered with unique codes and valid mood references', () => {
    assert.equal(VISUAL_VALIDATION_PRESET_LIST.length, 12);
    const codes = new Set<string>();
    for (const preset of VISUAL_VALIDATION_PRESET_LIST) {
      assert.ok(!codes.has(preset.code), `duplicate preset code ${preset.code}`);
      codes.add(preset.code);
      assert.ok(ENVIRONMENT_MOODS[preset.mood], `preset ${preset.id} references unknown mood ${preset.mood}`);
      assert.ok(['none', 'rain', 'snow', 'mist'].includes(preset.weather));
      assert.ok(preset.smokeDemoOverride >= 0 && preset.smokeDemoOverride <= 1);
    }
    assert.deepEqual([...codes].sort(), ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L']);
    assert.equal(VISUAL_VALIDATION_PRESETS.night_driving.headlightsOn, true);
    assert.equal(VISUAL_VALIDATION_PRESETS.vehicle_lighting.hazardLightsOn, true);
    assert.ok(VISUAL_VALIDATION_PRESETS.tyre_smoke_particles.smokeDemoOverride > 0.5);
  });

  it('I: ThermalVfxAdapter scales one-way by quality tier without mutating simulation VFX payloads', () => {
    const src = {
      brakeDiscGlow: [0.8, 0.7, 0.4, 0.3] as const,
      engineHeatHaze: 0.6,
      radiatorSteam: 0.9,
      exhaustHeat: 0.5,
      tyreSmoke: [0.2, 0.2, 0.9, 0.8] as const,
    };
    const low = mapThermalVfxForQuality(src, 'low');
    const med = mapThermalVfxForQuality(src, 'medium');
    const high = mapThermalVfxForQuality(src, 'high');
    const ultra = mapThermalVfxForQuality(src, 'ultra');

    assert.equal(low.enabled, false);
    assert.equal(low.radiatorSteam, 0);
    assert.equal(med.enabled, true);
    assert.equal(med.engineHeatHaze, 0);
    assert.ok(high.engineHeatHaze > 0);
    assert.ok(med.brakeDiscGlow[0] < high.brakeDiscGlow[0]);
    assert.ok(high.brakeDiscGlow[0] < ultra.brakeDiscGlow[0]);
    assert.equal(src.brakeDiscGlow[0], 0.8);
  });
});
