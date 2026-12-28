import { Color3 } from '@babylonjs/core/Maths/math.color';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import type { Scene } from '@babylonjs/core/scene';
import type { EngineMaterialKey } from './EngineAssetTypes';

interface MaterialPreset {
  hex: string;
  metallic: number;
  roughness: number;
  useCastBump?: boolean;
  bumpLevel?: number;
}

const MATERIAL_PRESETS: Record<EngineMaterialKey, MaterialPreset> = {
  castAluminum: { hex: '#889098', metallic: 0.72, roughness: 0.56, useCastBump: true, bumpLevel: 0.14 },
  machinedAluminum: { hex: '#bcc3ca', metallic: 0.88, roughness: 0.25 },
  castIron: { hex: '#3d4349', metallic: 0.54, roughness: 0.68, useCastBump: true, bumpLevel: 0.22 },
  forgedSteel: { hex: '#767f88', metallic: 0.90, roughness: 0.30 },
  hardenedSteel: { hex: '#9ea7b0', metallic: 0.92, roughness: 0.21 },
  bearingBronze: { hex: '#b5915b', metallic: 0.86, roughness: 0.32 },
  copperGasket: { hex: '#9c6a49', metallic: 0.84, roughness: 0.38 },
  blackRubber: { hex: '#1e2124', metallic: 0.04, roughness: 0.88 },
  darkPolymer: { hex: '#282d33', metallic: 0.08, roughness: 0.62 },
  paintedMetal: { hex: '#2c3238', metallic: 0.45, roughness: 0.42, useCastBump: true, bumpLevel: 0.08 },
  heatTintedExhaust: { hex: '#7f6956', metallic: 0.78, roughness: 0.46, useCastBump: true, bumpLevel: 0.12 },
  coolantAnodized: { hex: '#4f7083', metallic: 0.78, roughness: 0.36 },
  ceramicWhite: { hex: '#d4d6d2', metallic: 0.02, roughness: 0.34 },
  rotaryGold: { hex: '#C7A36A', metallic: 0.82, roughness: 0.30 },
};

/**
 * Generates a subtle deterministic tileable sand-cast metal micro-bump texture
 * so cast aluminum, iron blocks, and exhaust housings read like real hardware.
 */
function createCastMetalBumpTexture(scene: Scene): DynamicTexture {
  const size = 128;
  const tex = new DynamicTexture('kx-cast-bump', { width: size, height: size }, scene, false);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  const img = ctx.createImageData(size, size);
  let seed = 0x5f3759df;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < size * size; i++) {
    const n = 108 + Math.floor(rand() * 40);
    const idx = i * 4;
    img.data[idx] = n;
    img.data[idx + 1] = n;
    img.data[idx + 2] = n;
    img.data[idx + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  tex.update(false);
  tex.wrapU = DynamicTexture.WRAP_ADDRESSMODE;
  tex.wrapV = DynamicTexture.WRAP_ADDRESSMODE;
  tex.uScale = 3;
  tex.vScale = 3;
  return tex;
}

/**
 * Shared PBR material library keyed by (slotId, materialKey) to drastically reduce
 * material switches and draw calls while allowing independent per-slot highlight and transparency.
 */
export class EngineMaterialLibrary {
  private readonly scene: Scene;
  private readonly slotMaterials = new Map<string, { mat: PBRMaterial; baseAlpha: number; baseEmissive: Color3 }>();
  private readonly decorativeMaterials = new Map<EngineMaterialKey, PBRMaterial>();
  private readonly castBumpTex: DynamicTexture;

  constructor(scene: Scene) {
    this.scene = scene;
    this.castBumpTex = createCastMetalBumpTexture(scene);
  }

  public getSlotMaterial(slotId: string, key: EngineMaterialKey): PBRMaterial {
    const cacheKey = `${slotId}::${key}`;
    const existing = this.slotMaterials.get(cacheKey);
    if (existing) return existing.mat;

    const preset = MATERIAL_PRESETS[key];
    const mat = new PBRMaterial(`kx-mat-${cacheKey}`, this.scene);
    mat.albedoColor = Color3.FromHexString(preset.hex);
    mat.metallic = preset.metallic;
    mat.roughness = preset.roughness;
    mat.backFaceCulling = true;
    mat.emissiveColor = Color3.Black();
    if (preset.useCastBump) {
      mat.bumpTexture = this.castBumpTex;
      mat.bumpTexture.level = preset.bumpLevel ?? 0.14;
    }

    this.slotMaterials.set(cacheKey, {
      mat,
      baseAlpha: 1,
      baseEmissive: Color3.Black(),
    });
    return mat;
  }

  public getDecorativeMaterial(key: EngineMaterialKey): PBRMaterial {
    const existing = this.decorativeMaterials.get(key);
    if (existing) return existing;

    const preset = MATERIAL_PRESETS[key];
    const mat = new PBRMaterial(`kx-dec-${key}`, this.scene);
    mat.albedoColor = Color3.FromHexString(preset.hex);
    mat.metallic = preset.metallic;
    mat.roughness = preset.roughness;
    if (preset.useCastBump) {
      mat.bumpTexture = this.castBumpTex;
      mat.bumpTexture.level = preset.bumpLevel ?? 0.12;
    }
    this.decorativeMaterials.set(key, mat);
    return mat;
  }

  public updateSlotAppearance(
    slotId: string,
    alpha: number,
    emissive: Color3,
    doubleSidedWhenTransparent = false,
  ): void {
    const prefix = `${slotId}::`;
    this.slotMaterials.forEach((entry, key) => {
      if (!key.startsWith(prefix)) return;
      entry.mat.alpha = alpha;
      entry.mat.emissiveColor.copyFrom(emissive);
      entry.mat.transparencyMode = alpha < 0.99 ? PBRMaterial.PBRMATERIAL_ALPHABLEND : PBRMaterial.PBRMATERIAL_OPAQUE;
      entry.mat.backFaceCulling = doubleSidedWhenTransparent ? alpha >= 0.99 : true;
    });
  }

  public resetSlotMaterials(): void {
    this.slotMaterials.forEach(({ mat }) => mat.dispose());
    this.slotMaterials.clear();
  }

  public dispose(): void {
    this.resetSlotMaterials();
    this.decorativeMaterials.forEach((mat) => mat.dispose());
    this.decorativeMaterials.clear();
    this.castBumpTex.dispose();
  }
}
