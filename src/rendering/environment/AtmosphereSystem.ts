/**
 * Phase 6.3.8 — Atmospheric Lighting, Sky Dome, Mood Presets & Volumetric God-Rays.
 *
 * Provides 6 calibrated lighting/weather moods with cohesive sun/moon light,
 * hemispheric sky/ground bounce, sky-dome gradient with sun disc, fog density,
 * tone-mapping exposure, and lightweight volumetric light-shaft cones
 * (avoiding expensive ray marching on mobile browsers).
 */

import { Scene } from '@babylonjs/core/scene';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import type { QualityTier } from '../../data/settings';

export type EnvironmentMood =
  | 'daylight'
  | 'overcast'
  | 'sunrise'
  | 'sunset'
  | 'night'
  | 'foggy_mountain';

export interface MoodProfile {
  readonly id: EnvironmentMood;
  readonly label: string;
  readonly skyTop: readonly [number, number, number];
  readonly skyHorizon: readonly [number, number, number];
  readonly sunDir: readonly [number, number, number];
  readonly sunColor: readonly [number, number, number];
  readonly sunIntensity: number;
  readonly hemiIntensity: number;
  readonly hemiDiffuse: readonly [number, number, number];
  readonly hemiGround: readonly [number, number, number];
  readonly fogColor: readonly [number, number, number];
  readonly fogDensity: number;
  readonly exposure: number;
  readonly windowGlow: number;
  readonly headlightsRecommended: boolean;
  readonly godRayAlpha: number;
  readonly waterBrightness: number;
}

export const ENVIRONMENT_MOODS: Readonly<Record<EnvironmentMood, MoodProfile>> = {
  daylight: {
    id: 'daylight',
    label: 'Bright Daylight',
    skyTop: [0.22, 0.48, 0.82],
    skyHorizon: [0.72, 0.82, 0.92],
    sunDir: [-0.46, -0.78, -0.42],
    sunColor: [1.0, 0.97, 0.92],
    sunIntensity: 1.75,
    hemiIntensity: 0.78,
    hemiDiffuse: [0.92, 0.96, 1.0],
    hemiGround: [0.3, 0.31, 0.29],
    fogColor: [0.72, 0.81, 0.9],
    fogDensity: 0.0014,
    exposure: 1.05,
    windowGlow: 0.08,
    headlightsRecommended: false,
    godRayAlpha: 0.04,
    waterBrightness: 1.0,
  },
  overcast: {
    id: 'overcast',
    label: 'Overcast',
    skyTop: [0.46, 0.51, 0.57],
    skyHorizon: [0.68, 0.72, 0.78],
    sunDir: [-0.35, -0.88, -0.32],
    sunColor: [0.94, 0.95, 0.98],
    sunIntensity: 1.15,
    hemiIntensity: 0.92,
    hemiDiffuse: [0.89, 0.91, 0.95],
    hemiGround: [0.32, 0.33, 0.34],
    fogColor: [0.67, 0.72, 0.78],
    fogDensity: 0.0021,
    exposure: 1.02,
    windowGlow: 0.24,
    headlightsRecommended: false,
    godRayAlpha: 0.0,
    waterBrightness: 0.85,
  },
  sunrise: {
    id: 'sunrise',
    label: 'Sunrise',
    skyTop: [0.22, 0.34, 0.62],
    skyHorizon: [0.95, 0.66, 0.44],
    sunDir: [0.78, -0.24, 0.58],
    sunColor: [1.0, 0.76, 0.52],
    sunIntensity: 1.6,
    hemiIntensity: 0.62,
    hemiDiffuse: [0.96, 0.82, 0.72],
    hemiGround: [0.24, 0.21, 0.22],
    fogColor: [0.88, 0.69, 0.54],
    fogDensity: 0.0019,
    exposure: 1.08,
    windowGlow: 0.48,
    headlightsRecommended: true,
    godRayAlpha: 0.09,
    waterBrightness: 0.92,
  },
  sunset: {
    id: 'sunset',
    label: 'Sunset',
    skyTop: [0.16, 0.22, 0.48],
    skyHorizon: [0.94, 0.48, 0.3],
    sunDir: [-0.82, -0.2, 0.52],
    sunColor: [1.0, 0.58, 0.34],
    sunIntensity: 1.55,
    hemiIntensity: 0.56,
    hemiDiffuse: [0.92, 0.66, 0.58],
    hemiGround: [0.2, 0.16, 0.18],
    fogColor: [0.84, 0.52, 0.39],
    fogDensity: 0.0022,
    exposure: 1.06,
    windowGlow: 0.75,
    headlightsRecommended: true,
    godRayAlpha: 0.11,
    waterBrightness: 0.82,
  },
  night: {
    id: 'night',
    label: 'Night',
    skyTop: [0.02, 0.035, 0.08],
    skyHorizon: [0.07, 0.1, 0.17],
    sunDir: [-0.35, -0.82, -0.45],
    sunColor: [0.46, 0.58, 0.82],
    sunIntensity: 0.32,
    hemiIntensity: 0.28,
    hemiDiffuse: [0.34, 0.42, 0.6],
    hemiGround: [0.08, 0.09, 0.11],
    fogColor: [0.05, 0.07, 0.12],
    fogDensity: 0.0028,
    exposure: 1.18,
    windowGlow: 1.35,
    headlightsRecommended: true,
    godRayAlpha: 0.0,
    waterBrightness: 0.32,
  },
  foggy_mountain: {
    id: 'foggy_mountain',
    label: 'Foggy Mountain',
    skyTop: [0.48, 0.54, 0.6],
    skyHorizon: [0.76, 0.8, 0.84],
    sunDir: [-0.42, -0.58, 0.68],
    sunColor: [0.94, 0.96, 0.98],
    sunIntensity: 0.9,
    hemiIntensity: 0.88,
    hemiDiffuse: [0.85, 0.89, 0.92],
    hemiGround: [0.34, 0.36, 0.37],
    fogColor: [0.76, 0.8, 0.84],
    fogDensity: 0.0052,
    exposure: 1.0,
    windowGlow: 0.62,
    headlightsRecommended: true,
    godRayAlpha: 0.07,
    waterBrightness: 0.72,
  },
};

export class AtmosphereSystem {
  private readonly scene: Scene;
  private readonly sunLight: DirectionalLight;
  private readonly hemiLight: HemisphericLight;
  private readonly skyDome: Mesh;
  private readonly skyMat: StandardMaterial;
  private readonly skyTex: DynamicTexture;
  private readonly shaftMat: StandardMaterial;
  private readonly shafts: Mesh[] = [];
  private mood: EnvironmentMood = 'overcast';
  private quality: QualityTier = 'high';

  constructor(
    scene: Scene,
    sunLight: DirectionalLight,
    hemiLight: HemisphericLight,
    initialMood: EnvironmentMood = 'daylight',
    quality: QualityTier = 'high',
  ) {
    this.scene = scene;
    this.sunLight = sunLight;
    this.hemiLight = hemiLight;
    this.quality = quality;

    // Sky dome gradient sphere (centered on camera/vehicle XZ during update)
    this.skyTex = new DynamicTexture('kxpg_sky_gradient', { width: 64, height: 256 }, scene, true);
    this.skyMat = new StandardMaterial('kxpg_sky_dome_mat', scene);
    this.skyMat.emissiveTexture = this.skyTex;
    this.skyMat.disableLighting = true;
    this.skyMat.backFaceCulling = false;
    this.skyMat.fogEnabled = false;

    this.skyDome = MeshBuilder.CreateSphere(
      'kxpg_sky_dome',
      { diameter: 2400, segments: 24 },
      scene,
    );
    this.skyDome.material = this.skyMat;
    this.skyDome.isPickable = false;
    this.skyDome.infiniteDistance = true;

    // Lightweight additive volumetric light-shaft cones (no ray marching!)
    this.shaftMat = new StandardMaterial('kxpg_godray_mat', scene);
    this.shaftMat.diffuseColor = Color3.Black();
    this.shaftMat.emissiveColor = new Color3(1.0, 0.9, 0.72);
    this.shaftMat.alpha = 0;
    this.shaftMat.disableLighting = true;
    this.shaftMat.backFaceCulling = false;
    this.shaftMat.fogEnabled = false;

    for (let i = 0; i < 3; i += 1) {
      const cone = MeshBuilder.CreateCylinder(
        `kxpg_godray_${i}`,
        { diameterTop: 14, diameterBottom: 95, height: 280, tessellation: 10 },
        scene,
      );
      cone.material = this.shaftMat;
      cone.isPickable = false;
      cone.position.set(-140 + i * 165, 115, 220 + i * 75);
      cone.rotation.set(0.45, 0, -0.35);
      this.shafts.push(cone);
    }

    this.applyMood(initialMood);
  }

  private paintSkyTexture(profile: MoodProfile): void {
    const ctx = this.skyTex.getContext() as CanvasRenderingContext2D;
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    const toCss = (c: readonly [number, number, number]) =>
      `rgb(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)})`;
    grad.addColorStop(0.0, toCss(profile.skyTop));
    grad.addColorStop(0.5, toCss(profile.skyHorizon));
    grad.addColorStop(1.0, toCss(profile.hemiGround));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 256);
    this.skyTex.update(false);
  }

  public getMood(): EnvironmentMood {
    return this.mood;
  }

  public getMoodProfile(): MoodProfile {
    return ENVIRONMENT_MOODS[this.mood];
  }

  public applyMood(mood: EnvironmentMood): MoodProfile {
    this.mood = mood;
    const p = ENVIRONMENT_MOODS[mood];

    this.scene.clearColor = new Color4(p.fogColor[0], p.fogColor[1], p.fogColor[2], 1.0);
    this.scene.fogMode = Scene.FOGMODE_EXP2;
    this.scene.fogColor = new Color3(p.fogColor[0], p.fogColor[1], p.fogColor[2]);
    this.scene.fogDensity =
      this.quality === 'low' ? p.fogDensity * 0.72 : p.fogDensity;

    this.scene.imageProcessingConfiguration.toneMappingEnabled = true;
    this.scene.imageProcessingConfiguration.exposure = p.exposure;
    this.scene.imageProcessingConfiguration.contrast = 1.08;

    this.sunLight.direction = new Vector3(p.sunDir[0], p.sunDir[1], p.sunDir[2]).normalize();
    this.sunLight.diffuse = new Color3(p.sunColor[0], p.sunColor[1], p.sunColor[2]);
    this.sunLight.intensity = p.sunIntensity;

    this.hemiLight.intensity = p.hemiIntensity;
    this.hemiLight.diffuse = new Color3(p.hemiDiffuse[0], p.hemiDiffuse[1], p.hemiDiffuse[2]);
    this.hemiLight.groundColor = new Color3(p.hemiGround[0], p.hemiGround[1], p.hemiGround[2]);

    this.paintSkyTexture(p);
    this.updateShaftVisibility();
    return p;
  }

  public setQuality(quality: QualityTier): void {
    this.quality = quality;
    const p = ENVIRONMENT_MOODS[this.mood];
    this.scene.fogDensity = quality === 'low' ? p.fogDensity * 0.72 : p.fogDensity;
    this.updateShaftVisibility();
  }

  private updateShaftVisibility(): void {
    const p = ENVIRONMENT_MOODS[this.mood];
    const show = this.quality !== 'low' && p.godRayAlpha > 0.01;
    const scale = this.quality === 'ultra' ? 1.0 : this.quality === 'high' ? 0.8 : 0.55;
    this.shaftMat.emissiveColor = new Color3(p.sunColor[0], p.sunColor[1], p.sunColor[2]);
    this.shaftMat.alpha = show ? p.godRayAlpha * scale : 0;
    for (const s of this.shafts) s.setEnabled(show);
  }

  public dispose(): void {
    for (const s of this.shafts) s.dispose();
    this.shafts.length = 0;
    this.shaftMat.dispose(false, false);
    this.skyDome.dispose();
    this.skyMat.dispose(false, false);
    this.skyTex.dispose();
  }
}
