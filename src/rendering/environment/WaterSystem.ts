/**
 * Phase 6.3.4 — Scalable Water Rendering System (Visual-Only).
 *
 * Renders the scenic eroded river channel, alpine lake, and shoreline foam
 * skirts with Fresnel-responsive PBR water, animated dual-scroll normal maps,
 * and quality-tier scaling for mobile browsers.
 *
 * HONEST LIMITATION:
 *   Strictly visual water rendering. Does NOT implement physical water buoyancy,
 *   hydrodynamic drag, or vehicle displacement inside the physics worker.
 */

import { Scene } from '@babylonjs/core/scene';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import type { QualityTier } from '../../data/settings';
import { evaluateRiverCenterX } from './TerrainErosion';

function createWaveNormalTexture(scene: Scene, size = 256): DynamicTexture {
  const tex = new DynamicTexture('kxpg_water_wave_normal', { width: size, height: size }, scene, true);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  const img = ctx.createImageData(size, size);
  const h = new Float32Array(size * size);

  for (let y = 0; y < size; y += 1) {
    const v = (y / size) * Math.PI * 2;
    for (let x = 0; x < size; x += 1) {
      const u = (x / size) * Math.PI * 2;
      h[y * size + x] =
        0.4 * Math.sin(u * 2 + v * 3) +
        0.3 * Math.cos(u * 5 - v * 2) +
        0.18 * Math.sin(u * 7 + v * 6) +
        0.12 * Math.cos(u * 11 - v * 9);
    }
  }

  const strength = 1.65;
  for (let y = 0; y < size; y += 1) {
    const yU = (y - 1 + size) % size;
    const yD = (y + 1) % size;
    for (let x = 0; x < size; x += 1) {
      const xL = (x - 1 + size) % size;
      const xR = (x + 1) % size;
      const dx = (h[y * size + xR] - h[y * size + xL]) * strength;
      const dy = (h[yD * size + x] - h[yU * size + x]) * strength;
      const inv = 1 / Math.hypot(dx, dy, 1);
      const o = (y * size + x) * 4;
      img.data[o] = Math.round(((-dx * inv) * 0.5 + 0.5) * 255);
      img.data[o + 1] = Math.round(((-dy * inv) * 0.5 + 0.5) * 255);
      img.data[o + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  tex.uScale = 12;
  tex.vScale = 24;
  tex.update(false);
  return tex;
}

export class WaterSystem {
  public readonly root: TransformNode;
  private readonly waterMat: PBRMaterial;
  private readonly foamMat: StandardMaterial;
  private readonly waveNormal: DynamicTexture;
  private readonly meshes: Mesh[] = [];
  private quality: QualityTier;
  private flowTimeS = 0;

  constructor(
    scene: Scene,
    parent: TransformNode,
    waterLevelM: number,
    worldSpanM: number,
    quality: QualityTier = 'high',
  ) {
    this.root = new TransformNode('kxpg_water_system', scene);
    this.root.parent = parent;
    this.quality = quality;

    this.waveNormal = createWaveNormalTexture(scene, quality === 'low' ? 128 : 256);

    // Depth-tinted reflective Fresnel water (visual-only approximation)
    this.waterMat = new PBRMaterial('kxpg_water_pbr_mat', scene);
    this.waterMat.albedoColor = new Color3(0.06, 0.21, 0.28);
    this.waterMat.metallic = 0.08;
    this.waterMat.roughness = 0.1;
    this.waterMat.alpha = 0.86;
    this.waterMat.clearCoat.isEnabled = true;
    this.waterMat.clearCoat.intensity = 0.9;
    this.waterMat.clearCoat.roughness = 0.04;
    this.waterMat.bumpTexture = this.waveNormal;
    this.waterMat.bumpTexture.level = quality === 'low' ? 0.18 : 0.45;
    this.waterMat.backFaceCulling = false;

    this.foamMat = new StandardMaterial('kxpg_water_foam_mat', scene);
    this.foamMat.diffuseColor = new Color3(0.84, 0.91, 0.95);
    this.foamMat.emissiveColor = new Color3(0.12, 0.15, 0.17);
    this.foamMat.alpha = 0.42;
    this.foamMat.backFaceCulling = false;

    // 1. Curved scenic river ribbon following exact TerrainErosion centerline
    const riverSegs = quality === 'low' ? 36 : 72;
    const riverHalfW = 28;
    const zMin = -worldSpanM * 0.48;
    const zMax = worldSpanM * 0.48;
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const foamPosL: number[] = [];
    const foamPosR: number[] = [];

    for (let i = 0; i <= riverSegs; i += 1) {
      const v = i / riverSegs;
      const wz = zMin + v * (zMax - zMin);
      const cx = evaluateRiverCenterX(wz);

      positions.push(cx - riverHalfW, waterLevelM, wz, cx + riverHalfW, waterLevelM, wz);
      normals.push(0, 1, 0, 0, 1, 0);
      uvs.push(0, v, 1, v);

      // Shoreline foam edge strips slightly above water surface
      foamPosL.push(cx - riverHalfW - 0.8, waterLevelM + 0.06, wz, cx - riverHalfW + 3.2, waterLevelM + 0.04, wz);
      foamPosR.push(cx + riverHalfW - 3.2, waterLevelM + 0.04, wz, cx + riverHalfW + 0.8, waterLevelM + 0.06, wz);

      if (i < riverSegs) {
        const a = i * 2;
        indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    }

    const riverMesh = new Mesh('kxpg_scenic_river', scene);
    const rv = new VertexData();
    rv.positions = positions;
    rv.normals = normals;
    rv.uvs = uvs;
    rv.indices = indices;
    rv.applyToMesh(riverMesh, false);
    riverMesh.material = this.waterMat;
    riverMesh.receiveShadows = true;
    riverMesh.parent = this.root;
    this.meshes.push(riverMesh);

    const buildFoam = (name: string, fPos: number[]) => {
      const fm = new Mesh(name, scene);
      const fv = new VertexData();
      fv.positions = fPos;
      fv.normals = normals;
      fv.uvs = uvs;
      fv.indices = indices;
      fv.applyToMesh(fm, false);
      fm.material = this.foamMat;
      fm.parent = this.root;
      this.meshes.push(fm);
    };
    buildFoam('kxpg_river_foam_l', foamPosL);
    buildFoam('kxpg_river_foam_r', foamPosR);

    // 2. Alpine lake / pond basin at (435, -210)
    const lake = MeshBuilder.CreateDisc(
      'kxpg_alpine_lake',
      { radius: 108, tessellation: quality === 'low' ? 28 : 48 },
      scene,
    );
    lake.rotation.x = Math.PI / 2;
    lake.position.set(435, waterLevelM + 0.01, -210);
    lake.material = this.waterMat;
    lake.receiveShadows = true;
    lake.parent = this.root;
    this.meshes.push(lake);
  }

  public setQuality(quality: QualityTier): void {
    this.quality = quality;
    if (this.waterMat.bumpTexture) {
      this.waterMat.bumpTexture.level = quality === 'low' ? 0.14 : quality === 'medium' ? 0.32 : 0.5;
    }
    this.waterMat.clearCoat.isEnabled = quality !== 'low';
    this.foamMat.alpha = quality === 'low' ? 0.25 : 0.44;
  }

  public setSkyTint(r: number, g: number, b: number, brightness: number): void {
    const k = Math.max(0.18, Math.min(1.2, brightness));
    this.waterMat.albedoColor = new Color3(
      (0.05 + r * 0.12) * k,
      (0.16 + g * 0.14) * k,
      (0.24 + b * 0.18) * k,
    );
    this.foamMat.emissiveColor = new Color3(0.08 * k, 0.1 * k, 0.12 * k);
  }

  public update(dtSeconds: number): void {
    if (dtSeconds <= 0) return;
    this.flowTimeS += dtSeconds;
    const speed = this.quality === 'low' ? 0.06 : 0.11;
    this.waveNormal.vOffset = (this.flowTimeS * speed) % 1;
    this.waveNormal.uOffset = Math.sin(this.flowTimeS * 0.25) * 0.08;
  }

  public getMeshCount(): number {
    return this.meshes.length;
  }

  public dispose(): void {
    for (const m of this.meshes) m.dispose();
    this.meshes.length = 0;
    this.waterMat.dispose(false, false);
    this.foamMat.dispose(false, false);
    this.waveNormal.dispose();
    this.root.dispose();
  }
}
