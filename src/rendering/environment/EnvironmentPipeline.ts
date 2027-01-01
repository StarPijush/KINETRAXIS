/**
 * Phase 6.3.9 — Unified Environment & Rendering Pipeline.
 *
 * Orchestrates PBRMaterialLibrary, TerrainErosion, ProceduralEnvironmentBuilder,
 * WaterSystem, AtmosphereSystem, and ParticleEffectsSystem inside DrivingScene
 * with shared quality settings, shared mood state, zero duplicate render loops,
 * and complete GPU resource disposal.
 */

import { Scene } from '@babylonjs/core/scene';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import type { QualityTier } from '../../data/settings';
import { PBRMaterialLibrary } from './PBRMaterialLibrary';
import {
  generateErodedTerrain,
  type ErodedTerrainField,
  type TerrainErosionStats,
} from './TerrainErosion';
import {
  buildProceduralEnvironment,
  type ProceduralEnvironmentResult,
  type ProceduralEnvironmentStats,
} from './ProceduralEnvironmentBuilder';
import { WaterSystem } from './WaterSystem';
import { AtmosphereSystem, type EnvironmentMood } from './AtmosphereSystem';
import {
  ParticleEffectsSystem,
  type ParticleUpdateInput,
  type WeatherPrecipitation,
} from './ParticleEffectsSystem';
import {
  VISUAL_VALIDATION_PRESETS,
  type VisualValidationPreset,
  type VisualValidationPresetId,
} from './VisualValidationScenes';
import {
  OpenWorldStreamer,
  type OpenWorldRenderStats,
} from './OpenWorldStreamer';
import { NavigationSystem } from '../../world/NavigationSystem';

export interface EnvironmentPipelineStats {
  readonly mode: 'proving_ground' | 'open_world';
  readonly mood: EnvironmentMood;
  readonly weather: WeatherPrecipitation;
  readonly quality: QualityTier;
  readonly activePreset: VisualValidationPresetId;
  readonly initDurationMs: number;
  readonly erosion: TerrainErosionStats | null;
  readonly environment: ProceduralEnvironmentStats | null;
  readonly openWorld: OpenWorldRenderStats | null;
  readonly materialCount: number;
  readonly textureCount: number;
  readonly waterMeshCount: number;
  readonly particleCapacity: number;
}

export class EnvironmentPipeline {
  public readonly mode: 'proving_ground' | 'open_world';
  public readonly root: TransformNode;
  public readonly materials: PBRMaterialLibrary;
  public readonly terrainField: ErodedTerrainField | null = null;
  public readonly world: ProceduralEnvironmentResult | null = null;
  public readonly water: WaterSystem | null = null;
  public readonly openWorld: OpenWorldStreamer | null = null;
  public readonly navigation: NavigationSystem | null = null;
  public readonly atmosphere: AtmosphereSystem;
  public readonly particles: ParticleEffectsSystem;

  private quality: QualityTier;
  private activePreset: VisualValidationPresetId = 'full_integrated';
  private readonly initDurationMs: number;

  constructor(
    scene: Scene,
    sunLight: DirectionalLight,
    hemiLight: HemisphericLight,
    quality: QualityTier = 'high',
    initialMood: EnvironmentMood = 'daylight',
    mode: 'proving_ground' | 'open_world' = 'open_world',
  ) {
    const t0 = performance.now();
    this.mode = mode;
    this.quality = quality;
    this.root = new TransformNode('kxpg_environment_pipeline', scene);

    this.materials = new PBRMaterialLibrary(scene, quality);
    this.atmosphere = new AtmosphereSystem(scene, sunLight, hemiLight, initialMood, quality);
    this.particles = new ParticleEffectsSystem(scene, quality);

    if (mode === 'open_world') {
      // Phase 6.4: Streaming 4,096 m × 4,096 m open world wrapped seamlessly around KXPG-01
      this.openWorld = new OpenWorldStreamer(scene, this.root, this.materials, quality);
      this.navigation = new NavigationSystem(this.openWorld.world.roads, this.openWorld.world.config);
    } else {
      // Phase 6.3 standalone proving-ground mountain basin
      this.terrainField = generateErodedTerrain({
        resolution: quality === 'low' ? 64 : quality === 'medium' ? 80 : 96,
        hydraulicIterations: quality === 'low' ? 600 : quality === 'medium' ? 1200 : 1800,
        thermalIterations: quality === 'low' ? 3 : 6,
      });
      this.world = buildProceduralEnvironment(scene, this.root, this.terrainField, this.materials, quality);
      this.water = new WaterSystem(
        scene,
        this.root,
        this.terrainField.config.waterLevelM,
        this.terrainField.config.worldSizeM,
        quality,
      );
    }

    this.applyMood(initialMood);
    this.initDurationMs = performance.now() - t0;
  }

  public applyMood(mood: EnvironmentMood): void {
    const profile = this.atmosphere.applyMood(mood);
    this.materials.setWindowGlow(profile.windowGlow);
    if (this.world) {
      this.world.setNightLightsIntensity(profile.windowGlow);
    }
    if (this.water) {
      this.water.setSkyTint(
        profile.skyHorizon[0],
        profile.skyHorizon[1],
        profile.skyHorizon[2],
        profile.waterBrightness,
      );
    }
  }

  public applyPreset(presetId: VisualValidationPresetId): VisualValidationPreset {
    const preset = VISUAL_VALIDATION_PRESETS[presetId];
    this.activePreset = presetId;
    this.applyMood(preset.mood);
    this.particles.setWeather(preset.weather);
    this.particles.setSmokeDemoOverride(preset.smokeDemoOverride);
    return preset;
  }

  public getActivePreset(): VisualValidationPreset {
    return VISUAL_VALIDATION_PRESETS[this.activePreset];
  }

  public setQuality(quality: QualityTier): void {
    this.quality = quality;
    this.materials.setQuality(quality);
    this.atmosphere.setQuality(quality);
    this.world?.setQuality(quality);
    this.water?.setQuality(quality);
    this.openWorld?.setQuality(quality);
    this.particles.setQuality(quality);
  }

  public update(
    dtSeconds: number,
    particleInput?: ParticleUpdateInput,
    velWorldX = 0,
    velWorldZ = 0,
  ): void {
    this.water?.update(dtSeconds);
    if (particleInput) {
      this.particles.update(particleInput);
      this.openWorld?.update(
        particleInput.chassisWorldPos.x,
        particleInput.chassisWorldPos.z,
        velWorldX,
        velWorldZ,
      );
    }
  }

  public getStats(): EnvironmentPipelineStats {
    return {
      mode: this.mode,
      mood: this.atmosphere.getMood(),
      weather: this.particles.getStats().weather,
      quality: this.quality,
      activePreset: this.activePreset,
      initDurationMs: this.initDurationMs,
      erosion: this.terrainField?.stats ?? null,
      environment: this.world?.stats ?? null,
      openWorld: this.openWorld?.getStats() ?? null,
      materialCount: this.materials.getRegisteredCount(),
      textureCount: this.materials.getTextureCount(),
      waterMeshCount: this.water ? this.water.getMeshCount() : this.openWorld ? 3 : 0,
      particleCapacity: this.particles.getStats().totalCapacity,
    };
  }

  public dispose(): void {
    this.particles.dispose();
    this.openWorld?.dispose();
    this.water?.dispose();
    this.world?.dispose();
    this.atmosphere.dispose();
    this.materials.dispose();
    this.root.dispose();
  }
}
