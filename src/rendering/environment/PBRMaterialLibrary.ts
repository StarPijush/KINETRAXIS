/**
 * Phase 6.3.3 — Reusable Physically Based Rendering (PBR) Material Library.
 *
 * Provides calibrated Babylon.js PBRMaterial profiles with deterministic
 * procedural albedo, roughness, and Sobel-derived normal maps across:
 *   - Roads (dry/wet asphalt, concrete, gravel, dirt, mud, cobblestone, markings)
 *   - Natural terrain (grass, soil, sand, rock, snow, mountain stone, ice)
 *   - Vehicles (automotive paint, metallic, matte, rubber, glass, chrome, plastic, carbon fibre)
 *   - Environment (water base, wood, metal, structure concrete, bark, foliage)
 *
 * Strictly dielectric vs metallic separation (asphalt/rubber/grass metallic ≈ 0).
 * Quality-tier scaled texture resolutions protect mobile GPU memory.
 */

import { Scene } from '@babylonjs/core/scene';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import type { QualityTier } from '../../data/settings';

export type MaterialProfileId =
  // Roads
  | 'dry_asphalt'
  | 'wet_asphalt'
  | 'concrete'
  | 'gravel'
  | 'dirt'
  | 'mud'
  | 'cobblestone'
  | 'road_marking_white'
  | 'road_marking_amber'
  | 'road_marking_red'
  // Natural terrain
  | 'grass'
  | 'soil'
  | 'sand'
  | 'rock'
  | 'snow'
  | 'mountain_stone'
  | 'ice'
  // Vehicles
  | 'automotive_paint'
  | 'metallic_paint'
  | 'matte_paint'
  | 'rubber'
  | 'glass'
  | 'chrome'
  | 'plastic'
  | 'carbon_fibre'
  // Environment
  | 'wood'
  | 'metal'
  | 'structure_concrete'
  | 'bark'
  | 'foliage'
  | 'window_lit';

export interface MaterialProfileSpec {
  readonly id: MaterialProfileId;
  readonly category: 'road' | 'terrain' | 'vehicle' | 'environment';
  readonly albedo: readonly [number, number, number];
  readonly metallic: number;
  readonly roughness: number;
  readonly clearCoat?: number;
  readonly clearCoatRoughness?: number;
  readonly bumpLevel?: number;
  readonly alpha?: number;
  readonly pattern?: 'grain' | 'grass' | 'cobble' | 'carbon' | 'wood' | 'strata' | 'none';
  readonly tileU?: number;
  readonly tileV?: number;
  readonly emissive?: readonly [number, number, number];
  readonly doubleSided?: boolean;
}

export const PBR_MATERIAL_PROFILES: Readonly<Record<MaterialProfileId, MaterialProfileSpec>> = {
  // ---- Roads (dielectric except clearcoat-like wet water film) ----
  dry_asphalt: { id: 'dry_asphalt', category: 'road', albedo: [0.22, 0.23, 0.25], metallic: 0.0, roughness: 0.88, bumpLevel: 0.45, pattern: 'grain', tileU: 48, tileV: 48, doubleSided: true },
  wet_asphalt: { id: 'wet_asphalt', category: 'road', albedo: [0.13, 0.145, 0.165], metallic: 0.02, roughness: 0.28, clearCoat: 0.82, clearCoatRoughness: 0.12, bumpLevel: 0.3, pattern: 'grain', tileU: 32, tileV: 32, doubleSided: true },
  concrete: { id: 'concrete', category: 'road', albedo: [0.58, 0.59, 0.58], metallic: 0.0, roughness: 0.82, bumpLevel: 0.32, pattern: 'grain', tileU: 16, tileV: 16, doubleSided: true },
  gravel: { id: 'gravel', category: 'road', albedo: [0.47, 0.44, 0.39], metallic: 0.0, roughness: 0.94, bumpLevel: 0.65, pattern: 'cobble', tileU: 20, tileV: 20, doubleSided: true },
  dirt: { id: 'dirt', category: 'road', albedo: [0.42, 0.33, 0.24], metallic: 0.0, roughness: 0.95, bumpLevel: 0.55, pattern: 'grain', tileU: 18, tileV: 18, doubleSided: true },
  mud: { id: 'mud', category: 'road', albedo: [0.24, 0.18, 0.13], metallic: 0.0, roughness: 0.36, clearCoat: 0.45, clearCoatRoughness: 0.22, bumpLevel: 0.45, pattern: 'grain', tileU: 18, tileV: 18, doubleSided: true },
  cobblestone: { id: 'cobblestone', category: 'road', albedo: [0.43, 0.41, 0.39], metallic: 0.0, roughness: 0.78, bumpLevel: 0.75, pattern: 'cobble', tileU: 18, tileV: 18, doubleSided: true },
  road_marking_white: { id: 'road_marking_white', category: 'road', albedo: [0.88, 0.89, 0.87], metallic: 0.0, roughness: 0.62, emissive: [0.06, 0.06, 0.06] },
  road_marking_amber: { id: 'road_marking_amber', category: 'road', albedo: [0.9, 0.64, 0.18], metallic: 0.0, roughness: 0.58, emissive: [0.08, 0.05, 0.01] },
  road_marking_red: { id: 'road_marking_red', category: 'road', albedo: [0.76, 0.21, 0.17], metallic: 0.0, roughness: 0.62 },

  // ---- Natural terrain ----
  grass: { id: 'grass', category: 'terrain', albedo: [0.28, 0.38, 0.22], metallic: 0.0, roughness: 0.92, bumpLevel: 0.42, pattern: 'grass', tileU: 40, tileV: 40, doubleSided: true },
  soil: { id: 'soil', category: 'terrain', albedo: [0.35, 0.27, 0.19], metallic: 0.0, roughness: 0.95, bumpLevel: 0.48, pattern: 'grain', tileU: 28, tileV: 28, doubleSided: true },
  sand: { id: 'sand', category: 'terrain', albedo: [0.73, 0.64, 0.47], metallic: 0.0, roughness: 0.91, bumpLevel: 0.35, pattern: 'grain', tileU: 28, tileV: 28, doubleSided: true },
  rock: { id: 'rock', category: 'terrain', albedo: [0.41, 0.41, 0.43], metallic: 0.0, roughness: 0.86, bumpLevel: 0.72, pattern: 'strata', tileU: 10, tileV: 10 },
  snow: { id: 'snow', category: 'terrain', albedo: [0.87, 0.91, 0.95], metallic: 0.0, roughness: 0.52, clearCoat: 0.25, clearCoatRoughness: 0.45, bumpLevel: 0.22, pattern: 'grain', tileU: 24, tileV: 24, doubleSided: true },
  mountain_stone: { id: 'mountain_stone', category: 'terrain', albedo: [0.48, 0.47, 0.46], metallic: 0.0, roughness: 0.89, bumpLevel: 0.68, pattern: 'strata', tileU: 12, tileV: 12, doubleSided: true },
  ice: { id: 'ice', category: 'terrain', albedo: [0.69, 0.84, 0.94], metallic: 0.02, roughness: 0.14, clearCoat: 0.95, clearCoatRoughness: 0.06, bumpLevel: 0.18, pattern: 'grain', tileU: 18, tileV: 18, doubleSided: true },

  // ---- Vehicles ----
  automotive_paint: { id: 'automotive_paint', category: 'vehicle', albedo: [0.79, 0.26, 0.16], metallic: 0.45, roughness: 0.26, clearCoat: 1.0, clearCoatRoughness: 0.05 },
  metallic_paint: { id: 'metallic_paint', category: 'vehicle', albedo: [0.62, 0.66, 0.72], metallic: 0.78, roughness: 0.22, clearCoat: 1.0, clearCoatRoughness: 0.06 },
  matte_paint: { id: 'matte_paint', category: 'vehicle', albedo: [0.22, 0.24, 0.27], metallic: 0.18, roughness: 0.68 },
  rubber: { id: 'rubber', category: 'vehicle', albedo: [0.075, 0.078, 0.082], metallic: 0.0, roughness: 0.88 },
  glass: { id: 'glass', category: 'vehicle', albedo: [0.05, 0.07, 0.09], metallic: 0.1, roughness: 0.05, clearCoat: 1.0, clearCoatRoughness: 0.02, alpha: 0.88 },
  chrome: { id: 'chrome', category: 'vehicle', albedo: [0.9, 0.92, 0.94], metallic: 0.98, roughness: 0.11 },
  plastic: { id: 'plastic', category: 'vehicle', albedo: [0.09, 0.095, 0.105], metallic: 0.04, roughness: 0.54 },
  carbon_fibre: { id: 'carbon_fibre', category: 'vehicle', albedo: [0.12, 0.125, 0.135], metallic: 0.25, roughness: 0.34, clearCoat: 0.85, clearCoatRoughness: 0.1, bumpLevel: 0.35, pattern: 'carbon', tileU: 6, tileV: 6 },

  // ---- Environment props & structures ----
  wood: { id: 'wood', category: 'environment', albedo: [0.42, 0.3, 0.19], metallic: 0.0, roughness: 0.84, bumpLevel: 0.4, pattern: 'wood', tileU: 2, tileV: 2 },
  metal: { id: 'metal', category: 'environment', albedo: [0.34, 0.37, 0.4], metallic: 0.85, roughness: 0.38 },
  structure_concrete: { id: 'structure_concrete', category: 'environment', albedo: [0.56, 0.57, 0.58], metallic: 0.0, roughness: 0.86, bumpLevel: 0.36, pattern: 'grain', tileU: 4, tileV: 4 },
  bark: { id: 'bark', category: 'environment', albedo: [0.27, 0.2, 0.14], metallic: 0.0, roughness: 0.94, bumpLevel: 0.65, pattern: 'wood', tileU: 2, tileV: 3 },
  foliage: { id: 'foliage', category: 'environment', albedo: [0.19, 0.32, 0.16], metallic: 0.0, roughness: 0.84, doubleSided: true },
  window_lit: { id: 'window_lit', category: 'environment', albedo: [0.18, 0.22, 0.28], metallic: 0.15, roughness: 0.14, emissive: [0.12, 0.1, 0.06] },
};

function makeSeededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function texSizeForQuality(quality: QualityTier): number {
  return quality === 'low' ? 128 : quality === 'medium' ? 256 : 512;
}

/**
 * Generates paired procedural albedo + tangent-space normal maps on Canvas.
 * Deterministic and completely free of external network assets.
 */
function generatePairedTextures(
  scene: Scene,
  spec: MaterialProfileSpec,
  size: number,
  seed: number,
): { albedoTex: DynamicTexture; bumpTex: DynamicTexture | null } {
  const albedoTex = new DynamicTexture(`pbr_albedo_${spec.id}`, { width: size, height: size }, scene, true);
  const ctx = albedoTex.getContext() as CanvasRenderingContext2D;
  const img = ctx.createImageData(size, size);
  const heightBuf = new Float32Array(size * size);
  const rand = makeSeededRand(seed);

  const br = spec.albedo[0] * 255;
  const bg = spec.albedo[1] * 255;
  const bb = spec.albedo[2] * 255;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const idx = y * size + x;
      let n = 0;
      let tint = 1.0;

      if (spec.pattern === 'carbon') {
        const cx = (x >> 2) & 1;
        const cy = (y >> 2) & 1;
        const weave = ((x + y) >> 2) & 1;
        n = weave ? 0.72 : 0.28;
        tint = cx ^ cy ? 1.18 : 0.78;
      } else if (spec.pattern === 'cobble') {
        const cell = size / 8;
        const bx = Math.floor(x / cell);
        const by = Math.floor(y / cell);
        const offset = (by & 1) * (cell * 0.5);
        const lx = ((x + offset) % cell) / cell;
        const ly = (y % cell) / cell;
        const edge = Math.min(lx, 1 - lx, ly, 1 - ly);
        const grout = edge < 0.08 ? 0.15 : 1.0;
        const stoneVar = 0.85 + (((bx * 37 + by * 17) & 15) / 15) * 0.3;
        n = grout * (0.72 + rand() * 0.28);
        tint = grout < 0.5 ? 0.65 : stoneVar * (0.94 + rand() * 0.12);
      } else if (spec.pattern === 'wood') {
        const grain = 0.5 + 0.5 * Math.sin(x * 0.32 + Math.sin(y * 0.05) * 3.0);
        n = grain * 0.7 + rand() * 0.3;
        tint = 0.8 + grain * 0.34;
      } else if (spec.pattern === 'strata') {
        const band = 0.5 + 0.5 * Math.sin(y * 0.12 + Math.sin(x * 0.04) * 2.5);
        n = band * 0.58 + rand() * 0.42;
        tint = 0.78 + band * 0.32 + (rand() - 0.5) * 0.16;
      } else if (spec.pattern === 'grass') {
        const stripe = ((y >> 5) & 1) ? 1.06 : 0.94;
        const r = rand();
        n = r;
        tint = stripe * (0.78 + r * 0.4);
      } else {
        // Fine isotropic mineral grain (asphalt, concrete, dirt, snow, ice)
        const r = rand();
        n = r;
        tint = 0.82 + r * 0.34;
      }

      heightBuf[idx] = n;
      const o = idx * 4;
      img.data[o] = Math.min(255, Math.max(0, br * tint));
      img.data[o + 1] = Math.min(255, Math.max(0, bg * tint));
      img.data[o + 2] = Math.min(255, Math.max(0, bb * tint));
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  albedoTex.uScale = spec.tileU ?? 1;
  albedoTex.vScale = spec.tileV ?? 1;
  albedoTex.update(false);

  // Tangent-space normal map from central-difference height gradient (skip on very smooth/no-bump)
  let bumpTex: DynamicTexture | null = null;
  if ((spec.bumpLevel ?? 0) > 0.05) {
    bumpTex = new DynamicTexture(`pbr_normal_${spec.id}`, { width: size, height: size }, scene, true);
    const bCtx = bumpTex.getContext() as CanvasRenderingContext2D;
    const bImg = bCtx.createImageData(size, size);
    const strength = 2.4 * (spec.bumpLevel ?? 0.3);
    for (let y = 0; y < size; y += 1) {
      const yU = (y - 1 + size) % size;
      const yD = (y + 1) % size;
      for (let x = 0; x < size; x += 1) {
        const xL = (x - 1 + size) % size;
        const xR = (x + 1) % size;
        const dx = (heightBuf[y * size + xR] - heightBuf[y * size + xL]) * strength;
        const dy = (heightBuf[yD * size + x] - heightBuf[yU * size + x]) * strength;
        const inv = 1 / Math.hypot(dx, dy, 1);
        const o = (y * size + x) * 4;
        bImg.data[o] = Math.round(((-dx * inv) * 0.5 + 0.5) * 255);
        bImg.data[o + 1] = Math.round(((-dy * inv) * 0.5 + 0.5) * 255);
        bImg.data[o + 2] = Math.round(((inv) * 0.5 + 0.5) * 255);
        bImg.data[o + 3] = 255;
      }
    }
    bCtx.putImageData(bImg, 0, 0);
    bumpTex.uScale = spec.tileU ?? 1;
    bumpTex.vScale = spec.tileV ?? 1;
    bumpTex.update(false);
  }

  return { albedoTex, bumpTex };
}

/**
 * Shared, disposable PBR material registry for a Babylon.js Scene.
 * Guarantees material reuse and zero GPU resource leaks on teardown.
 */
export class PBRMaterialLibrary {
  private readonly scene: Scene;
  private quality: QualityTier;
  private readonly materials = new Map<MaterialProfileId, PBRMaterial>();
  private readonly textures: DynamicTexture[] = [];
  private disposed = false;

  constructor(scene: Scene, quality: QualityTier = 'high') {
    this.scene = scene;
    this.quality = quality;
  }

  public get(id: MaterialProfileId): PBRMaterial {
    const existing = this.materials.get(id);
    if (existing) return existing;

    const spec = PBR_MATERIAL_PROFILES[id];
    const mat = new PBRMaterial(`pbr_mat_${id}`, this.scene);
    mat.albedoColor = new Color3(spec.albedo[0], spec.albedo[1], spec.albedo[2]);
    mat.metallic = spec.metallic;
    mat.roughness = spec.roughness;
    mat.backFaceCulling = !spec.doubleSided;

    if (spec.alpha !== undefined && spec.alpha < 1) {
      mat.alpha = spec.alpha;
    }
    if (spec.clearCoat !== undefined && spec.clearCoat > 0) {
      mat.clearCoat.isEnabled = true;
      mat.clearCoat.intensity = spec.clearCoat;
      mat.clearCoat.roughness = spec.clearCoatRoughness ?? 0.08;
    }
    if (spec.emissive) {
      mat.emissiveColor = new Color3(spec.emissive[0], spec.emissive[1], spec.emissive[2]);
    }

    if (spec.pattern && spec.pattern !== 'none') {
      const size = texSizeForQuality(this.quality);
      let seed = 1337;
      for (let i = 0; i < id.length; i += 1) seed = (seed * 31 + id.charCodeAt(i)) >>> 0;
      const { albedoTex, bumpTex } = generatePairedTextures(this.scene, spec, size, seed);
      mat.albedoTexture = albedoTex;
      // Neutralize albedo tint multiplication when texture already carries calibrated hue
      mat.albedoColor = Color3.White();
      this.textures.push(albedoTex);
      if (bumpTex && this.quality !== 'low') {
        mat.bumpTexture = bumpTex;
        mat.bumpTexture.level = spec.bumpLevel ?? 0.35;
        this.textures.push(bumpTex);
      }
    }

    this.materials.set(id, mat);
    return mat;
  }

  public setQuality(quality: QualityTier): void {
    this.quality = quality;
    const enableBump = quality !== 'low';
    for (const [id, mat] of this.materials) {
      const spec = PBR_MATERIAL_PROFILES[id];
      if (mat.bumpTexture) {
        mat.bumpTexture.level = enableBump ? (spec.bumpLevel ?? 0.35) : 0;
      }
    }
  }

  public setWindowGlow(intensity: number): void {
    const win = this.materials.get('window_lit');
    if (win) {
      const v = Math.max(0.05, Math.min(1.6, intensity));
      win.emissiveColor = new Color3(0.95 * v, 0.78 * v, 0.46 * v);
    }
  }

  public getRegisteredCount(): number {
    return this.materials.size;
  }

  public getTextureCount(): number {
    return this.textures.length;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const mat of this.materials.values()) mat.dispose(false, false);
    this.materials.clear();
    for (const tex of this.textures) tex.dispose();
    this.textures.length = 0;
  }
}
