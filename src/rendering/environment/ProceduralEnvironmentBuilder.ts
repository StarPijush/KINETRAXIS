/**
 * Phase 6.3.1 — Procedural Environment Modelling (Chunked Terrain, Forest,
 * Rocks, Roadside Barriers, Street Infrastructure, Bridge, Buildings & Tunnel).
 *
 * Strictly visual geometry placed outside the flat KXPG-01 proving ground and
 * endless road corridor clearance envelope so vehicle physics remain completely
 * unobstructed. All repeated props use Babylon.js GPU instancing.
 */

import { Scene } from '@babylonjs/core/scene';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import type { QualityTier } from '../../data/settings';
import { PBRMaterialLibrary } from './PBRMaterialLibrary';
import { evaluateRiverCenterX, type ErodedTerrainField } from './TerrainErosion';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface ProceduralEnvironmentStats {
  readonly terrainChunkCount: number;
  readonly terrainVertexCount: number;
  readonly treeInstanceCount: number;
  readonly rockInstanceCount: number;
  readonly barrierInstanceCount: number;
  readonly lampInstanceCount: number;
  readonly buildingCount: number;
  readonly hasBridge: boolean;
  readonly hasTunnelPortal: boolean;
}

export interface ProceduralEnvironmentResult {
  readonly root: TransformNode;
  readonly stats: ProceduralEnvironmentStats;
  setQuality: (quality: QualityTier) => void;
  setNightLightsIntensity: (intensity: number) => void;
  dispose: () => void;
}

/**
 * Palette RGB values matching TerrainErosion splat weights (grass, soil, rock, snow, sand).
 */
const SPLAT_RGB = {
  grass: [0.26, 0.37, 0.2],
  soil: [0.38, 0.29, 0.2],
  rock: [0.43, 0.43, 0.45],
  snow: [0.89, 0.92, 0.96],
  sand: [0.7, 0.61, 0.45],
} as const;

/**
 * Builds the chunked (2x2 quadrant) vertex-colored PBR surrounding terrain mesh
 * from an already-generated ErodedTerrainField.
 */
function buildTerrainChunks(
  scene: Scene,
  parent: TransformNode,
  field: ErodedTerrainField,
  materials: PBRMaterialLibrary,
  quality: QualityTier,
): { meshes: Mesh[]; vertexCount: number } {
  const mat = materials.get('mountain_stone');
  // Neutral albedo color so vertex color splat weights dictate exact biome hue
  const terrainMat = mat.clone('kxpg_eroded_terrain_mat');
  if (terrainMat) {
    terrainMat.albedoColor = Color3.White();
    terrainMat.albedoTexture = null;
    terrainMat.roughness = 0.91;
    terrainMat.metallic = 0.0;
    terrainMat.backFaceCulling = false;
  }

  const meshes: Mesh[] = [];
  const fullN = field.gridSize - 1;
  const stride = quality === 'low' ? 2 : 1;
  const halfCells = Math.floor(fullN / 2);
  let vertexCount = 0;

  const buildQuad = (ix0: number, iz0: number, ix1: number, iz1: number, tag: string) => {
    const positions: number[] = [];
    const normals: number[] = [];
    const colors: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    const xSamples: number[] = [];
    for (let ix = ix0; ix < ix1; ix += stride) xSamples.push(ix);
    xSamples.push(ix1);
    const zSamples: number[] = [];
    for (let iz = iz0; iz < iz1; iz += stride) zSamples.push(iz);
    zSamples.push(iz1);

    const cols = xSamples.length;
    const rows = zSamples.length;

    for (let rz = 0; rz < rows; rz += 1) {
      const iz = zSamples[rz];
      const wz = -field.halfWorldM + iz * field.cellSizeM;
      for (let cx = 0; cx < cols; cx += 1) {
        const ix = xSamples[cx];
        const wx = -field.halfWorldM + ix * field.cellSizeM;
        const idx = iz * field.gridSize + ix;
        const h = field.heights[idx];

        positions.push(wx, h, wz);
        normals.push(field.normals[idx * 3], field.normals[idx * 3 + 1], field.normals[idx * 3 + 2]);
        uvs.push(wx / 60, wz / 60);

        const o = idx * 5;
        const wg = field.splat[o];
        const ws = field.splat[o + 1];
        const wr = field.splat[o + 2];
        const wn = field.splat[o + 3];
        const wd = field.splat[o + 4];
        const r = wg * SPLAT_RGB.grass[0] + ws * SPLAT_RGB.soil[0] + wr * SPLAT_RGB.rock[0] + wn * SPLAT_RGB.snow[0] + wd * SPLAT_RGB.sand[0];
        const g = wg * SPLAT_RGB.grass[1] + ws * SPLAT_RGB.soil[1] + wr * SPLAT_RGB.rock[1] + wn * SPLAT_RGB.snow[1] + wd * SPLAT_RGB.sand[1];
        const b = wg * SPLAT_RGB.grass[2] + ws * SPLAT_RGB.soil[2] + wr * SPLAT_RGB.rock[2] + wn * SPLAT_RGB.snow[2] + wd * SPLAT_RGB.sand[2];
        colors.push(r, g, b, 1.0);
      }
    }

    for (let rz = 0; rz < rows - 1; rz += 1) {
      for (let cx = 0; cx < cols - 1; cx += 1) {
        const a = rz * cols + cx;
        const b = a + 1;
        const c = a + cols;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }

    const mesh = new Mesh(`kxpg_terrain_chunk_${tag}`, scene);
    const vData = new VertexData();
    vData.positions = positions;
    vData.normals = normals;
    vData.colors = colors;
    vData.uvs = uvs;
    vData.indices = indices;
    vData.applyToMesh(mesh, false);
    mesh.material = terrainMat ?? mat;
    mesh.receiveShadows = quality !== 'low';
    mesh.parent = parent;
    meshes.push(mesh);
    vertexCount += cols * rows;
  };

  buildQuad(0, 0, halfCells, halfCells, 'sw');
  buildQuad(halfCells, 0, fullN, halfCells, 'se');
  buildQuad(0, halfCells, halfCells, fullN, 'nw');
  buildQuad(halfCells, halfCells, fullN, fullN, 'ne');

  return { meshes, vertexCount };
}

export function buildProceduralEnvironment(
  scene: Scene,
  parent: TransformNode,
  field: ErodedTerrainField,
  materials: PBRMaterialLibrary,
  quality: QualityTier = 'high',
): ProceduralEnvironmentResult {
  const root = new TransformNode('kxpg_procedural_environment', scene);
  root.parent = parent;
  const disposables: Array<{ dispose: () => void }> = [];
  const rand = mulberry32(field.config.seed ^ 0x51f15e3);

  // 1. Chunked eroded surrounding mountain range & valleys (4 quadrant meshes)
  const terrainRes = buildTerrainChunks(scene, root, field, materials, quality);
  for (const m of terrainRes.meshes) disposables.push(m);
  if (terrainRes.meshes[0]?.material && terrainRes.meshes[0].material !== materials.get('mountain_stone')) {
    disposables.push(terrainRes.meshes[0].material);
  }

  const barkMat = materials.get('bark');
  const foliageMat = materials.get('foliage');
  const rockMat = materials.get('rock');
  const concreteMat = materials.get('structure_concrete');
  const metalMat = materials.get('metal');
  const woodMat = materials.get('wood');
  const windowMat = materials.get('window_lit');

  const lampGlowMat = new StandardMaterial('kxpg_streetlamp_glow_mat', scene);
  lampGlowMat.diffuseColor = new Color3(1.0, 0.9, 0.72);
  lampGlowMat.emissiveColor = new Color3(0.25, 0.22, 0.16);
  disposables.push(lampGlowMat);

  // 2. Instanced alpine conifer forest seated strictly on eroded terrain outside road/water clearance
  const trunkMaster = MeshBuilder.CreateCylinder(
    'kxpg_env_trunk_master',
    { diameterTop: 0.34, diameterBottom: 0.62, height: 5.0, tessellation: 6 },
    scene,
  );
  trunkMaster.material = barkMat;
  trunkMaster.isVisible = false;
  trunkMaster.parent = root;

  const crownLowMaster = MeshBuilder.CreateCylinder(
    'kxpg_env_crown_low_master',
    { diameterTop: 0.6, diameterBottom: 5.2, height: 6.2, tessellation: 7 },
    scene,
  );
  crownLowMaster.material = foliageMat;
  crownLowMaster.isVisible = false;
  crownLowMaster.parent = root;

  const crownTopMaster = MeshBuilder.CreateCylinder(
    'kxpg_env_crown_top_master',
    { diameterTop: 0.15, diameterBottom: 3.6, height: 5.4, tessellation: 6 },
    scene,
  );
  crownTopMaster.material = foliageMat;
  crownTopMaster.isVisible = false;
  crownTopMaster.parent = root;

  const targetTrees = quality === 'low' ? 60 : quality === 'medium' ? 140 : 220;
  const normalBuf = { x: 0, y: 1, z: 0 };
  let treeInstanceCount = 0;

  for (let attempt = 0; attempt < 2200 && treeInstanceCount < targetTrees; attempt += 1) {
    const wx = (rand() - 0.5) * (field.config.worldSizeM * 0.88);
    const wz = (rand() - 0.5) * (field.config.worldSizeM * 0.88);
    // Strict clearance from flat proving ground & endless road corridor
    if (Math.abs(wx) < 274 && Math.abs(wz) < 274) continue;
    if (Math.abs(wx) < 42) continue;

    const h = field.sampleHeightM(wx, wz);
    if (h < field.config.waterLevelM + 2.5 || h > field.config.maxPeakHeightM * 0.55) continue;
    if (field.sampleRiverMask(wx, wz) > 0.25) continue;
    field.sampleNormalInto(wx, wz, normalBuf);
    if (normalBuf.y < 0.78) continue; // Skip vertical cliffs

    const s = 0.85 + rand() * 0.85;
    const yaw = rand() * Math.PI * 2;
    const trunk = trunkMaster.createInstance(`env_trunk_${treeInstanceCount}`);
    trunk.position.set(wx, h + 2.1 * s - 0.35, wz);
    trunk.scaling.setAll(s);
    trunk.parent = root;

    const cLow = crownLowMaster.createInstance(`env_crown_l_${treeInstanceCount}`);
    cLow.position.set(wx, h + 5.6 * s, wz);
    cLow.scaling.setAll(s);
    cLow.rotation.y = yaw;
    cLow.parent = root;

    const cTop = crownTopMaster.createInstance(`env_crown_t_${treeInstanceCount}`);
    cTop.position.set(wx, h + 9.2 * s, wz);
    cTop.scaling.setAll(s);
    cTop.rotation.y = yaw + 0.5;
    cTop.parent = root;

    treeInstanceCount += 1;
  }

  // 3. Instanced eroded rock outcrops & boulders seated into heightfield (never floating)
  const rockMaster = MeshBuilder.CreatePolyhedron(
    'kxpg_env_rock_master',
    { type: 2, size: 1.8 },
    scene,
  );
  rockMaster.material = rockMat;
  rockMaster.isVisible = false;
  rockMaster.parent = root;

  const targetRocks = quality === 'low' ? 35 : quality === 'medium' ? 85 : 140;
  let rockInstanceCount = 0;
  for (let attempt = 0; attempt < 900 && rockInstanceCount < targetRocks; attempt += 1) {
    const wx = (rand() - 0.5) * (field.config.worldSizeM * 0.86);
    const wz = (rand() - 0.5) * (field.config.worldSizeM * 0.86);
    if (Math.abs(wx) < 270 && Math.abs(wz) < 270) continue;
    if (Math.abs(wx) < 38) continue;

    const h = field.sampleHeightM(wx, wz);
    const sx = 0.8 + rand() * 3.2;
    const sy = 0.5 + rand() * 1.8;
    const sz = 0.8 + rand() * 3.0;
    const rock = rockMaster.createInstance(`env_rock_${rockInstanceCount}`);
    // Sink ~35% into slope so boulders always look grounded
    rock.position.set(wx, h + sy * 0.65, wz);
    rock.scaling.set(sx, sy, sz);
    rock.rotation.set(rand() * 0.4, rand() * Math.PI * 2, rand() * 0.4);
    rock.parent = root;
    rockInstanceCount += 1;
  }

  // 4. Roadside steel guardrails along outer shoulders of main straight (x = ±14.2m)
  const barrierMaster = MeshBuilder.CreateBox(
    'kxpg_env_barrier_master',
    { width: 0.24, height: 0.78, depth: 7.8 },
    scene,
  );
  barrierMaster.material = metalMat;
  barrierMaster.isVisible = false;
  barrierMaster.parent = root;

  let barrierInstanceCount = 0;
  for (let z = 12; z <= 252; z += 8) {
    for (const side of [-1, 1]) {
      // Leave clear gap for connector road to skidpad (z: 54..96 on east side)
      if (side > 0 && z >= 52 && z <= 98) continue;
      // Leave clear gap for slalom corridor (z: -10..195 on west side)
      if (side < 0 && z >= -10 && z <= 198) continue;
      const b = barrierMaster.createInstance(`env_barrier_${barrierInstanceCount}`);
      b.position.set(side * 13.8, 0.52, z);
      b.parent = root;
      barrierInstanceCount += 1;
    }
  }

  // 5. Roadside street-light infrastructure (wide clearance x = ±14.8 m)
  const poleMaster = MeshBuilder.CreateCylinder(
    'kxpg_env_lamp_pole_master',
    { diameterTop: 0.14, diameterBottom: 0.22, height: 7.4, tessellation: 8 },
    scene,
  );
  poleMaster.material = metalMat;
  poleMaster.isVisible = false;
  poleMaster.parent = root;

  const headMaster = MeshBuilder.CreateBox(
    'kxpg_env_lamp_head_master',
    { width: 1.4, height: 0.18, depth: 0.45 },
    scene,
  );
  headMaster.material = lampGlowMat;
  headMaster.isVisible = false;
  headMaster.parent = root;

  let lampInstanceCount = 0;
  for (let z = -10; z <= 250; z += 50) {
    for (const side of [-1, 1]) {
      if (side > 0 && z >= 52 && z <= 98) continue;
      if (side < 0 && z >= -10 && z <= 198) continue;
      const pole = poleMaster.createInstance(`env_lamp_pole_${lampInstanceCount}`);
      pole.position.set(side * 14.8, 3.7, z);
      pole.parent = root;

      const head = headMaster.createInstance(`env_lamp_head_${lampInstanceCount}`);
      head.position.set(side * 14.1, 7.45, z);
      head.parent = root;
      lampInstanceCount += 1;
    }
  }

  // 6. Proving-ground roadside settlement / test facility buildings (pit garage, tower, alpine cabins)
  let buildingCount = 0;
  const addBuilding = (
    name: string,
    x: number,
    z: number,
    w: number,
    h: number,
    d: number,
    wallMat = concreteMat,
  ) => {
    const baseY = field.sampleHeightM(x, z);
    const body = MeshBuilder.CreateBox(`${name}_body`, { width: w, height: h, depth: d }, scene);
    body.position.set(x, Math.max(0, baseY) + h * 0.5, z);
    body.material = wallMat;
    body.receiveShadows = true;
    body.parent = root;

    const roof = MeshBuilder.CreateBox(`${name}_roof`, { width: w + 0.8, height: 0.55, depth: d + 0.8 }, scene);
    roof.position.set(x, Math.max(0, baseY) + h + 0.27, z);
    roof.material = metalMat;
    roof.parent = root;

    const win = MeshBuilder.CreateBox(`${name}_win`, { width: w * 0.72, height: Math.min(2.2, h * 0.32), depth: d + 0.14 }, scene);
    win.position.set(x, Math.max(0, baseY) + h * 0.58, z);
    win.material = windowMat;
    win.parent = root;
    buildingCount += 1;
  };

  // Pit garage & control tower flanking start apron (well clear of track)
  addBuilding('kxpg_pit_garage', 38, 12, 26, 7.2, 16, concreteMat);
  addBuilding('kxpg_control_tower', 38, 30, 10, 16.5, 10, concreteMat);
  addBuilding('kxpg_telemetry_shed', -56, 22, 14, 5.2, 10, woodMat);
  // Distant alpine valley cabins
  addBuilding('kxpg_valley_cabin_1', 292, 148, 11, 5.0, 8, woodMat);
  addBuilding('kxpg_valley_cabin_2', 298, 168, 9, 4.4, 7, woodMat);

  // 7. Scenic concrete arch bridge spanning the eastern river channel (visual vista)
  const bridgeZ = 82;
  const bridgeCX = evaluateRiverCenterX(bridgeZ);
  const bridgeY = 4.2;
  const bridgeDeck = MeshBuilder.CreateBox(
    'kxpg_scenic_bridge_deck',
    { width: 78, height: 1.4, depth: 10.5 },
    scene,
  );
  bridgeDeck.position.set(bridgeCX, bridgeY, bridgeZ);
  bridgeDeck.material = concreteMat;
  bridgeDeck.parent = root;

  for (const offset of [-32, 0, 32]) {
    const pier = MeshBuilder.CreateBox(
      `kxpg_bridge_pier_${offset}`,
      { width: 3.4, height: 11.5, depth: 9.6 },
      scene,
    );
    pier.position.set(bridgeCX + offset, bridgeY - 5.8, bridgeZ);
    pier.material = concreteMat;
    pier.parent = root;
  }
  for (const side of [-1, 1]) {
    const rail = MeshBuilder.CreateBox(
      `kxpg_bridge_rail_${side < 0 ? 'l' : 'r'}`,
      { width: 78, height: 1.1, depth: 0.45 },
      scene,
    );
    rail.position.set(bridgeCX, bridgeY + 1.25, bridgeZ + side * 4.9);
    rail.material = metalMat;
    rail.parent = root;
  }

  // 8. Distant concrete portal tunnel framing the far north vista (z = 780 m, wide open clearance)
  const tunnelZ = 780;
  const archL = MeshBuilder.CreateBox('kxpg_tunnel_wall_l', { width: 6, height: 12, depth: 28 }, scene);
  archL.position.set(-18, 6, tunnelZ);
  archL.material = concreteMat;
  archL.parent = root;
  const archR = MeshBuilder.CreateBox('kxpg_tunnel_wall_r', { width: 6, height: 12, depth: 28 }, scene);
  archR.position.set(18, 6, tunnelZ);
  archR.material = concreteMat;
  archR.parent = root;
  const archTop = MeshBuilder.CreateBox('kxpg_tunnel_cap', { width: 42, height: 5.5, depth: 28 }, scene);
  archTop.position.set(0, 14.5, tunnelZ);
  archTop.material = concreteMat;
  archTop.parent = root;

  return {
    root,
    stats: {
      terrainChunkCount: terrainRes.meshes.length,
      terrainVertexCount: terrainRes.vertexCount,
      treeInstanceCount,
      rockInstanceCount,
      barrierInstanceCount,
      lampInstanceCount,
      buildingCount,
      hasBridge: true,
      hasTunnelPortal: true,
    },
    setQuality: (nextQ: QualityTier) => {
      for (const m of terrainRes.meshes) m.receiveShadows = nextQ !== 'low';
    },
    setNightLightsIntensity: (intensity: number) => {
      const k = Math.max(0.08, Math.min(1.6, intensity));
      lampGlowMat.emissiveColor = new Color3(1.0 * k, 0.86 * k, 0.56 * k);
      materials.setWindowGlow(intensity);
    },
    dispose: () => {
      root.dispose(false, true);
      for (const item of disposables) item.dispose();
    },
  };
}
