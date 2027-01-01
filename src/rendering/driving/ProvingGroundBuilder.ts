import { Scene } from '@babylonjs/core/scene';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { createKxpgTerrainField } from '../../simulation/contact/TerrainField';
import { EndlessRoadSystem } from './EndlessRoadBuilder';
import { DEFAULT_ENDLESS_ROAD_CONFIG } from './EndlessRoadPool';
import {
  buildTerrainZoneMeshes,
  type BuiltTerrainZoneSet,
  type TerrainRenderQuality,
} from './TerrainMeshBuilder';
import type { PBRMaterialLibrary } from '../environment/PBRMaterialLibrary';

export interface ProvingGroundBuildResult {
  root: TransformNode;
  groundMesh: AbstractMesh;
  updateRoad: (vehicleWorldZ: number) => void;
  setTerrainQuality: (quality: TerrainRenderQuality) => void;
  environmentAssets: {
    roadSource: 'procedural-standin' | 'external-glb';
    grassSource: 'procedural-instanced' | 'external-glb';
    grassInstanceCount: number;
    treeInstanceCount: number;
    endlessRoadPoolSize: number;
    pendingExternalAssets: readonly string[];
  };
  dispose: () => void;
}

function createAsphaltTexture(scene: Scene): DynamicTexture {
  const size = 512;
  const tex = new DynamicTexture('kxpg_asphalt_tex', { width: size, height: size }, scene, true);
  const ctx = tex.getContext() as CanvasRenderingContext2D;

  // Neutral matte proving-ground asphalt base
  ctx.fillStyle = '#383c42';
  ctx.fillRect(0, 0, size, size);

  // Deterministic pseudo-random mineral grain for crisp motion cues without flicker
  let seed = 42019;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let i = 0; i < 6500; i += 1) {
    const x = rand() * size;
    const y = rand() * size;
    const shade = 44 + Math.floor(rand() * 34);
    ctx.fillStyle = `rgb(${shade},${shade + 2},${shade + 5})`;
    const r = rand() > 0.8 ? 2 : 1;
    ctx.fillRect(x, y, r, r);
  }

  // Subtle large concrete/asphalt seam lines (10m grid feel after UV scaling)
  ctx.strokeStyle = 'rgba(28, 30, 34, 0.32)';
  ctx.lineWidth = 2;
  ctx.strokeRect(0, 0, size, size);

  tex.uScale = 52;
  tex.vScale = 52;
  tex.update(false);
  return tex;
}

function createGrassTexture(scene: Scene): DynamicTexture {
  const size = 512;
  const tex = new DynamicTexture('kxpg_grass_tex', { width: size, height: size }, scene, true);
  const ctx = tex.getContext() as CanvasRenderingContext2D;

  // Subtle mown proving-ground turf with muted natural green hues
  ctx.fillStyle = '#475c3c';
  ctx.fillRect(0, 0, size, size);

  // Subtle alternating mowing stripes
  ctx.fillStyle = 'rgba(92, 118, 72, 0.24)';
  for (let y = 0; y < size; y += 64) {
    ctx.fillRect(0, y, size, 32);
  }

  let seed = 918273;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let i = 0; i < 7000; i += 1) {
    const x = rand() * size;
    const y = rand() * size;
    const g = 74 + Math.floor(rand() * 38);
    const r = Math.floor(g * 0.72 + (rand() - 0.5) * 10);
    const b = Math.floor(g * 0.58);
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(x, y, rand() > 0.75 ? 2 : 1, rand() > 0.65 ? 3 : 2);
  }

  tex.uScale = 44;
  tex.vScale = 44;
  tex.update(false);
  return tex;
}

function createStencilTexture(
  scene: Scene,
  name: string,
  text: string,
  bgColor: string,
  fgColor: string,
  width = 256,
  height = 128,
): DynamicTexture {
  const tex = new DynamicTexture(name, { width, height }, scene, true);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = fgColor;
  ctx.lineWidth = 6;
  ctx.strokeRect(8, 8, width - 16, height - 16);
  ctx.fillStyle = fgColor;
  ctx.font = 'bold 58px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, width / 2, height / 2 + 2);
  tex.update(false);
  return tex;
}

/**
 * Returns true if (x, z) lies on or near any paved driving surface
 * (acceleration straight, connector apron, slalom lane, or circular skidpad).
 * Keeps instanced grass tufts and perimeter trees strictly off driving surfaces.
 */
function isOnDrivingSurface(x: number, z: number, clearanceM = 2.0): boolean {
  // Acceleration straight & start/braking apron (x: ±11, z: -20..260)
  if (Math.abs(x) <= 11 + clearanceM && z >= -20 - clearanceM && z <= 260 + clearanceM) {
    return true;
  }
  // Slalom corridor along x = -32
  if (x >= -44 - clearanceM && x <= -11 + clearanceM && z >= -10 - clearanceM && z <= 190 + clearanceM) {
    return true;
  }
  // Paved connector road from straight to skidpad
  if (x >= 10 - clearanceM && x <= 42 + clearanceM && z >= 58 - clearanceM && z <= 92 + clearanceM) {
    return true;
  }
  // Circular handling skidpad centered at (90, 75), outer paved radius 62m
  const dx = x - 90;
  const dz = z - 75;
  if (dx * dx + dz * dz <= (62 + clearanceM) * (62 + clearanceM)) {
    return true;
  }
  return false;
}

/**
 * Builds the KXPG-01 flat-plane physics proving ground (y = 0 exact match
 * to simulation groundHeightM = 0).
 *
 * All road, turf, grass-tuft, and tree meshes are strictly visual geometry
 * aligned to the flat Phase 3 physics ground plane — zero untested terrain
 * collision is introduced.
 */
export function buildProvingGround(
  scene: Scene,
  initialQuality: TerrainRenderQuality = 'medium',
  pbrLibrary?: PBRMaterialLibrary,
): ProvingGroundBuildResult {
  const root = new TransformNode('kxpg01_root', scene);
  const disposables: Array<{ dispose: () => void }> = [];

  // 1. Wide outer mown-turf infield slightly below endless shoulders (-0.008m) to avoid z-fighting
  const worldSize = 600;
  const turfGround = MeshBuilder.CreateGround(
    'kxpg01_turf_field',
    { width: worldSize, height: worldSize, subdivisions: 2 },
    scene,
  );
  turfGround.position.set(0, -0.012, 0);
  turfGround.receiveShadows = true;
  turfGround.parent = root;

  const grassTex = createGrassTexture(scene);
  const grassFieldMat = new StandardMaterial('kxpg01_grass_field_mat', scene);
  grassFieldMat.diffuseTexture = grassTex;
  grassFieldMat.specularColor = new Color3(0.03, 0.04, 0.02);
  grassFieldMat.specularPower = 8;
  grassFieldMat.backFaceCulling = false;
  turfGround.material = grassFieldMat;
  disposables.push(grassTex, grassFieldMat);

  // 2. Paved flat asphalt driving surfaces at exact y = 0.0 (physics groundHeightM = 0)
  const asphaltMat = new StandardMaterial('kxpg01_asphalt_mat', scene);
  const asphaltTex = createAsphaltTexture(scene);
  asphaltMat.diffuseTexture = asphaltTex;
  asphaltMat.specularColor = new Color3(0.08, 0.08, 0.09);
  asphaltMat.specularPower = 24;
  asphaltMat.backFaceCulling = false;
  disposables.push(asphaltTex, asphaltMat);

  // Main straight + launch apron asphalt slab
  const straightPad = MeshBuilder.CreateGround(
    'kxpg01_ground',
    { width: 22, height: 280, subdivisions: 2 },
    scene,
  );
  straightPad.position.set(0, 0, 120);
  straightPad.receiveShadows = true;
  straightPad.material = asphaltMat;
  straightPad.parent = root;

  // Slalom pad asphalt slab (aligned with x = -32 lane)
  const slalomPad = MeshBuilder.CreateGround(
    'kxpg01_slalom_asphalt',
    { width: 32, height: 200, subdivisions: 1 },
    scene,
  );
  slalomPad.position.set(-27, -0.001, 90);
  slalomPad.receiveShadows = true;
  slalomPad.material = asphaltMat;
  slalomPad.parent = root;

  // Connector road joining main straight to skidpad
  const connectorPad = MeshBuilder.CreateGround(
    'kxpg01_connector_asphalt',
    { width: 34, height: 30, subdivisions: 1 },
    scene,
  );
  connectorPad.position.set(26, -0.001, 75);
  connectorPad.receiveShadows = true;
  connectorPad.material = asphaltMat;
  connectorPad.parent = root;

  // Circular asphalt skidpad (radius 62 m at (90, 75))
  const skidpadDisc = MeshBuilder.CreateDisc(
    'kxpg01_skidpad_asphalt',
    { radius: 62, tessellation: 64 },
    scene,
  );
  skidpadDisc.rotation.x = Math.PI / 2;
  skidpadDisc.position.set(90, 0, 75);
  skidpadDisc.receiveShadows = true;
  skidpadDisc.material = asphaltMat;
  skidpadDisc.parent = root;

  // Shared marking & prop materials
  const whitePaint = new StandardMaterial('kxpg01_paint_white', scene);
  whitePaint.diffuseColor = new Color3(0.86, 0.87, 0.85);
  whitePaint.emissiveColor = new Color3(0.08, 0.08, 0.08);
  whitePaint.specularColor = new Color3(0.05, 0.05, 0.05);
  disposables.push(whitePaint);

  const amberPaint = new StandardMaterial('kxpg01_paint_amber', scene);
  amberPaint.diffuseColor = new Color3(0.88, 0.62, 0.18);
  amberPaint.emissiveColor = new Color3(0.1, 0.06, 0.01);
  amberPaint.specularColor = new Color3(0.05, 0.05, 0.05);
  disposables.push(amberPaint);

  const redPaint = new StandardMaterial('kxpg01_paint_red', scene);
  redPaint.diffuseColor = new Color3(0.76, 0.22, 0.18);
  redPaint.specularColor = new Color3(0.05, 0.05, 0.05);
  disposables.push(redPaint);

  const concreteMat = new StandardMaterial('kxpg01_concrete', scene);
  concreteMat.diffuseColor = new Color3(0.56, 0.58, 0.6);
  concreteMat.specularColor = new Color3(0.06, 0.06, 0.06);
  disposables.push(concreteMat);

  const steelMat = new StandardMaterial('kxpg01_steel', scene);
  steelMat.diffuseColor = new Color3(0.24, 0.26, 0.29);
  steelMat.specularColor = new Color3(0.22, 0.24, 0.27);
  disposables.push(steelMat);

  const addStripe = (
    name: string,
    x: number,
    z: number,
    width: number,
    length: number,
    mat: StandardMaterial,
    y = 0.01,
  ) => {
    const stripe = MeshBuilder.CreateGround(name, { width, height: length }, scene);
    stripe.position.set(x, y, z);
    stripe.material = mat;
    stripe.receiveShadows = true;
    stripe.parent = root;
    return stripe;
  };

  // 3. Acceleration Straight markings (+Z forward aligned with ISO +X forward)
  // Exact 280 m span (-20..260) and 10 m dash period match EndlessRoadPool seamlessly.
  const straightHalfW = DEFAULT_ENDLESS_ROAD_CONFIG.laneHalfWidthM;
  const dashLen = DEFAULT_ENDLESS_ROAD_CONFIG.dashLengthM;
  const dashPeriod = dashLen + DEFAULT_ENDLESS_ROAD_CONFIG.dashSpacingM;
  addStripe('kxpg_straight_left', -straightHalfW, 120, 0.22, 280, whitePaint);
  addStripe('kxpg_straight_right', straightHalfW, 120, 0.22, 280, whitePaint);
  for (let z = -20 + dashLen * 0.5; z < 260; z += dashPeriod) {
    addStripe(`kxpg_dash_${z.toFixed(2)}`, 0, z, 0.16, dashLen, whitePaint);
  }

  // Start / Reset grid box at z = 0
  addStripe('kxpg_start_line', 0, 2.6, straightHalfW * 2, 0.35, whitePaint, 0.012);
  addStripe('kxpg_start_rear', 0, -2.6, 3.2, 0.18, amberPaint, 0.012);
  addStripe('kxpg_start_box_l', -1.6, 0, 0.18, 5.2, amberPaint, 0.012);
  addStripe('kxpg_start_box_r', 1.6, 0, 0.18, 5.2, amberPaint, 0.012);

  // Subtle start gantry framing (non-colliding, wide clearance ±9.5 m)
  const postL = MeshBuilder.CreateBox('kxpg_gantry_l', { width: 0.45, height: 6.2, depth: 0.45 }, scene);
  postL.position.set(-9.5, 3.1, 2.6);
  postL.material = steelMat;
  postL.parent = root;

  const postR = MeshBuilder.CreateBox('kxpg_gantry_r', { width: 0.45, height: 6.2, depth: 0.45 }, scene);
  postR.position.set(9.5, 3.1, 2.6);
  postR.material = steelMat;
  postR.parent = root;

  const crossBeam = MeshBuilder.CreateBox('kxpg_gantry_beam', { width: 19.6, height: 0.55, depth: 0.5 }, scene);
  crossBeam.position.set(0, 6.2, 2.6);
  crossBeam.material = steelMat;
  crossBeam.parent = root;

  const bannerTex = createStencilTexture(scene, 'kxpg_banner_tex', 'KXPG-01  PROVING GROUND', '#1a1d21', '#f0a63a', 1024, 160);
  const bannerMat = new StandardMaterial('kxpg_banner_mat', scene);
  bannerMat.diffuseTexture = bannerTex;
  bannerMat.emissiveColor = new Color3(0.08, 0.08, 0.08);
  const banner = MeshBuilder.CreatePlane('kxpg_gantry_banner', { width: 9.0, height: 1.3 }, scene);
  banner.position.set(0, 6.2, 2.3);
  banner.material = bannerMat;
  banner.parent = root;
  const bannerBack = MeshBuilder.CreatePlane('kxpg_gantry_banner_back', { width: 9.0, height: 1.3 }, scene);
  bannerBack.position.set(0, 6.2, 2.9);
  bannerBack.rotation.y = Math.PI;
  bannerBack.material = bannerMat;
  bannerBack.parent = root;
  disposables.push(bannerTex, bannerMat);

  // 4. Distance markers (25m..250m)
  const distances = [25, 50, 100, 150, 200, 250];
  for (const d of distances) {
    addStripe(`kxpg_dist_line_${d}`, 0, d, straightHalfW * 2, 0.22, d === 100 || d === 200 ? amberPaint : whitePaint, 0.011);

    const signTex = createStencilTexture(scene, `kxpg_sign_tex_${d}`, `${d} m`, '#1f2329', '#eef0ee', 256, 128);
    const signMat = new StandardMaterial(`kxpg_sign_mat_${d}`, scene);
    signMat.diffuseTexture = signTex;
    signMat.backFaceCulling = false;
    disposables.push(signTex, signMat);

    const board = MeshBuilder.CreatePlane(`kxpg_dist_board_${d}`, { width: 2.2, height: 1.1 }, scene);
    board.position.set(9.4, 1.3, d);
    board.material = signMat;
    board.parent = root;

    const pole = MeshBuilder.CreateBox(`kxpg_dist_pole_${d}`, { width: 0.14, height: 1.3, depth: 0.14 }, scene);
    pole.position.set(9.4, 0.65, d);
    pole.material = steelMat;
    pole.parent = root;
  }

  // 5. Braking test zone (z = 120..180 m)
  addStripe('kxpg_brake_start', 0, 120, straightHalfW * 2, 0.45, redPaint, 0.013);
  addStripe('kxpg_brake_end', 0, 180, straightHalfW * 2, 0.45, redPaint, 0.013);
  for (let z = 125; z < 180; z += 10) {
    addStripe(`kxpg_brake_tick_l_${z}`, -straightHalfW + 0.9, z, 1.2, 0.35, amberPaint, 0.013);
    addStripe(`kxpg_brake_tick_r_${z}`, straightHalfW - 0.9, z, 1.2, 0.35, amberPaint, 0.013);
  }

  // 6. Circular handling skidpad centered at (x = 90, z = 75)
  const padX = 90;
  const padZ = 75;
  const buildRing = (radius: number, mat: StandardMaterial, segments = 72) => {
    const segLen = (2 * Math.PI * radius) / segments;
    for (let i = 0; i < segments; i += 1) {
      const angle = (i / segments) * Math.PI * 2;
      const seg = MeshBuilder.CreateGround(
        `kxpg_ring_${radius}_${i}`,
        { width: 0.24, height: segLen + 0.06 },
        scene,
      );
      seg.position.set(
        padX + Math.cos(angle) * radius,
        0.012,
        padZ + Math.sin(angle) * radius,
      );
      seg.rotation.y = -angle;
      seg.material = mat;
      seg.parent = root;
    }
  };
  buildRing(25, whitePaint, 64);
  buildRing(40, amberPaint, 80);
  buildRing(55, whitePaint, 96);
  addStripe('kxpg_skid_cross_x', padX, padZ, 112, 0.2, whitePaint, 0.011);
  addStripe('kxpg_skid_cross_z', padX, padZ, 0.2, 112, whitePaint, 0.011);

  // 7. Slalom reference cones (visual-only guides) along x = -32
  const coneMat = new StandardMaterial('kxpg_cone_mat', scene);
  coneMat.diffuseColor = new Color3(0.95, 0.34, 0.06);
  coneMat.emissiveColor = new Color3(0.06, 0.02, 0.0);
  coneMat.specularColor = new Color3(0.18, 0.18, 0.18);
  const coneBandMat = new StandardMaterial('kxpg_cone_band_mat', scene);
  coneBandMat.diffuseColor = new Color3(0.95, 0.96, 0.97);
  coneBandMat.emissiveColor = new Color3(0.12, 0.12, 0.12);
  const coneBaseMat = new StandardMaterial('kxpg_cone_base_mat', scene);
  coneBaseMat.diffuseColor = new Color3(0.12, 0.13, 0.14);
  disposables.push(coneMat, coneBandMat, coneBaseMat);

  addStripe('kxpg_slalom_lane', -32, 95, 0.2, 175, amberPaint, 0.011);
  for (let i = 0; i < 8; i += 1) {
    const z = 25 + i * 20;
    const base = MeshBuilder.CreateBox(
      `kxpg_slalom_base_${i}`,
      { width: 0.44, height: 0.05, depth: 0.44 },
      scene,
    );
    base.position.set(-32, 0.025, z);
    base.material = coneBaseMat;
    base.parent = root;

    const cone = MeshBuilder.CreateCylinder(
      `kxpg_slalom_cone_${i}`,
      { diameterTop: 0.08, diameterBottom: 0.32, height: 0.64, tessellation: 16 },
      scene,
    );
    cone.position.set(-32, 0.37, z);
    cone.material = coneMat;
    cone.parent = root;

    const band = MeshBuilder.CreateCylinder(
      `kxpg_slalom_band_${i}`,
      { diameterTop: 0.155, diameterBottom: 0.21, height: 0.14, tessellation: 16 },
      scene,
    );
    band.position.set(-32, 0.46, z);
    band.material = coneBandMat;
    band.parent = root;
  }

  // Start bay red/white kerbs framing the launch apron (visual-only)
  for (let k = -2; k <= 2; k += 1) {
    const mat = Math.abs(k) % 2 === 0 ? redPaint : whitePaint;
    addStripe(`kxpg_kerb_l_${k}`, -straightHalfW - 0.55, k * 2.2, 0.9, 2.2, mat, 0.012);
    addStripe(`kxpg_kerb_r_${k}`, straightHalfW + 0.55, k * 2.2, 0.9, 2.2, mat, 0.012);
  }

  // 8. GPU-Instanced off-track grass tufts (1 draw call, strictly outside driving surfaces)
  const tuftMat = new StandardMaterial('kxpg_tuft_mat', scene);
  tuftMat.diffuseColor = new Color3(0.32, 0.44, 0.23);
  tuftMat.specularColor = new Color3(0.02, 0.02, 0.01);
  tuftMat.backFaceCulling = false;
  disposables.push(tuftMat);

  const tuftMaster = MeshBuilder.CreateCylinder(
    'kxpg_tuft_master',
    { diameterTop: 0.08, diameterBottom: 0.72, height: 0.42, tessellation: 5 },
    scene,
  );
  tuftMaster.material = tuftMat;
  tuftMaster.isVisible = false;
  tuftMaster.parent = root;

  let seed = 2026043;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  let grassInstanceCount = 0;
  for (let attempt = 0; attempt < 420 && grassInstanceCount < 220; attempt += 1) {
    const gx = (rand() - 0.5) * 440;
    const gz = (rand() - 0.25) * 420;
    if (Math.abs(gx) > 248 || Math.abs(gz) > 248) continue;
    if (isOnDrivingSurface(gx, gz, 3.0)) continue;
    const inst = tuftMaster.createInstance(`kxpg_grass_${grassInstanceCount}`);
    const s = 0.75 + rand() * 0.9;
    inst.position.set(gx, 0.14 * s, gz);
    inst.scaling.set(s, 0.75 + rand() * 0.7, s);
    inst.rotation.y = rand() * Math.PI * 2;
    inst.parent = root;
    grassInstanceCount += 1;
  }

  // 9. GPU-Instanced distant perimeter trees for depth & motion parallax (2 draw calls total)
  const trunkMat = new StandardMaterial('kxpg_trunk_mat', scene);
  trunkMat.diffuseColor = new Color3(0.28, 0.21, 0.15);
  trunkMat.specularColor = new Color3(0.02, 0.02, 0.02);
  const foliageMat = new StandardMaterial('kxpg_foliage_mat', scene);
  foliageMat.diffuseColor = new Color3(0.21, 0.34, 0.18);
  foliageMat.specularColor = new Color3(0.03, 0.04, 0.02);
  disposables.push(trunkMat, foliageMat);

  const trunkMaster = MeshBuilder.CreateCylinder(
    'kxpg_trunk_master',
    { diameterTop: 0.38, diameterBottom: 0.58, height: 3.4, tessellation: 6 },
    scene,
  );
  trunkMaster.material = trunkMat;
  trunkMaster.isVisible = false;
  trunkMaster.parent = root;

  const canopyMaster = MeshBuilder.CreateCylinder(
    'kxpg_canopy_master',
    { diameterTop: 0.3, diameterBottom: 4.4, height: 7.2, tessellation: 7 },
    scene,
  );
  canopyMaster.material = foliageMat;
  canopyMaster.isVisible = false;
  canopyMaster.parent = root;

  let treeInstanceCount = 0;
  for (let p = -230; p <= 230; p += 28) {
    const spots: Array<[number, number]> = [
      [p + (rand() - 0.5) * 6, 238 + (rand() - 0.5) * 8],
      [p + (rand() - 0.5) * 6, -238 + (rand() - 0.5) * 8],
      [238 + (rand() - 0.5) * 8, p + (rand() - 0.5) * 6],
      [-238 + (rand() - 0.5) * 8, p + (rand() - 0.5) * 6],
    ];
    for (const [tx, tz] of spots) {
      if (isOnDrivingSurface(tx, tz, 14)) continue;
      const sc = 0.8 + rand() * 0.6;
      const trunk = trunkMaster.createInstance(`kxpg_trunk_${treeInstanceCount}`);
      trunk.position.set(tx, 1.7 * sc, tz);
      trunk.scaling.setAll(sc);
      trunk.parent = root;

      const canopy = canopyMaster.createInstance(`kxpg_canopy_${treeInstanceCount}`);
      canopy.position.set(tx, 6.1 * sc, tz);
      canopy.scaling.set(sc, sc * (0.9 + rand() * 0.25), sc);
      canopy.rotation.y = rand() * Math.PI * 2;
      canopy.parent = root;
      treeInstanceCount += 1;
    }
  }

  // 10. Low concrete perimeter boundary walls at ±260 m, leaving a clean 24 m opening
  // on the north and south ends for the endless procedural road corridor.
  const wallDist = 260;
  const wallLen = wallDist * 2 + 1.2;
  const corridorHalfGap = 12;
  const wingLen = wallDist - corridorHalfGap + 0.6;
  const wingCenter = corridorHalfGap + wingLen * 0.5;
  const wallDefs: Array<{ name: string; x: number; z: number; w: number; d: number }> = [
    { name: 'kxpg_wall_n_w', x: -wingCenter, z: wallDist, w: wingLen, d: 1.0 },
    { name: 'kxpg_wall_n_e', x: wingCenter, z: wallDist, w: wingLen, d: 1.0 },
    { name: 'kxpg_wall_s_w', x: -wingCenter, z: -wallDist, w: wingLen, d: 1.0 },
    { name: 'kxpg_wall_s_e', x: wingCenter, z: -wallDist, w: wingLen, d: 1.0 },
    { name: 'kxpg_wall_e', x: wallDist, z: 0, w: 1.0, d: wallLen },
    { name: 'kxpg_wall_w', x: -wallDist, z: 0, w: 1.0, d: wallLen },
  ];
  for (const wd of wallDefs) {
    const wall = MeshBuilder.CreateBox(wd.name, { width: wd.w, height: 1.15, depth: wd.d }, scene);
    wall.position.set(wd.x, 0.575, wd.z);
    wall.material = concreteMat;
    wall.receiveShadows = true;
    wall.parent = root;
  }

  const markerMaster = MeshBuilder.CreateBox(
    'kxpg_marker_master',
    { width: 0.45, height: 0.35, depth: 0.45 },
    scene,
  );
  markerMaster.material = amberPaint;
  markerMaster.isVisible = false;
  markerMaster.parent = root;

  let markerIdx = 0;
  for (let p = -240; p <= 240; p += 40) {
    const candidates: Array<[number, number]> = [
      [wallDist - 0.6, p],
      [-wallDist + 0.6, p],
    ];
    if (Math.abs(p) >= corridorHalfGap) {
      candidates.push([p, wallDist - 0.6], [p, -wallDist + 0.6]);
    }
    for (const [bx, bz] of candidates) {
      const marker = markerMaster.createInstance(`kxpg_marker_${markerIdx}`);
      marker.position.set(bx, 1.32, bz);
      marker.parent = root;
      markerIdx += 1;
    }
  }

  // 11. Unified TerrainField multi-surface & elevation zone meshes (single source of truth with physics)
  const terrainField = createKxpgTerrainField(0);
  let activeTerrainZones: BuiltTerrainZoneSet = buildTerrainZoneMeshes(
    scene,
    root,
    terrainField,
    initialQuality,
    pbrLibrary,
  );
  let currentTerrainQuality: TerrainRenderQuality = initialQuality;

  // 12. Bounded reusable endless procedural road segment pool (visual-only, y = 0 exact)
  const endlessRoad = new EndlessRoadSystem(scene, root, {
    asphaltMat,
    grassFieldMat,
    whitePaintMat: whitePaint,
    amberPaintMat: amberPaint,
    steelMat,
    trunkMat,
    foliageMat,
  });

  return {
    root,
    groundMesh: straightPad,
    updateRoad: (vehicleWorldZ: number) => {
      endlessRoad.update(vehicleWorldZ);
    },
    setTerrainQuality: (quality: TerrainRenderQuality) => {
      if (quality === currentTerrainQuality) return;
      currentTerrainQuality = quality;
      activeTerrainZones.dispose();
      activeTerrainZones = buildTerrainZoneMeshes(scene, root, terrainField, quality, pbrLibrary);
    },
    environmentAssets: {
      roadSource: 'procedural-standin',
      grassSource: 'procedural-instanced',
      grassInstanceCount,
      treeInstanceCount,
      endlessRoadPoolSize: endlessRoad.pool.getPoolSize(),
      pendingExternalAssets: ['kxpg01.environment.road', 'kxpg01.environment.grass'],
    },
    dispose: () => {
      activeTerrainZones.dispose();
      endlessRoad.dispose();
      root.dispose(false, true);
      for (const item of disposables) {
        item.dispose();
      }
    },
  };
}
