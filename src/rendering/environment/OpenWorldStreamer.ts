/**
 * Phase 6.4.10 & 6.4.12 — Babylon.js Open-World Streaming & Geometry Renderer.
 *
 * Bridges the pure-TypeScript `src/world/` generators into the existing
 * Babylon.js `EnvironmentPipeline` without duplicating render loops or physics:
 *   - Chunk-based terrain streaming with chunk-relative local vertex coordinates
 *   - Spline-aligned banked road ribbons reusing PBRMaterialLibrary profiles
 *   - Connected downhill river, alpine mirror lake, headwater tarn & waterfall
 *   - Arch/girder bridges with piers & railings
 *   - Granite Ridge Tunnel portal, vaulted shell & ceiling lights
 *   - Settlements (Pinebrook Village, Summit Viewpoint, Lakeview Outpost)
 *   - Per-chunk instanced conifers, shrubs, rocks & roadside props with clean disposal
 */

import { Scene } from '@babylonjs/core/scene';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import type { QualityTier } from '../../data/settings';
import {
  ChunkStreamingManager,
  STREAMING_BUDGET_BY_QUALITY,
  type ChunkLodTier,
  type StreamingStats,
} from '../../world/ChunkStreamingManager';
import { OpenWorldContext } from '../../world/WorldTerrainGenerator';
import {
  generateChunkVegetationSpecs,
  type BuildingPlacement,
} from '../../world/InfrastructureAndSettlements';
import { chunkKey } from '../../world/WorldCoordinates';
import type { PBRMaterialLibrary } from './PBRMaterialLibrary';
import type { RoadEdge } from '../../world/RoadNetworkSystem';

interface BuiltChunkHandle {
  readonly key: string;
  readonly cx: number;
  readonly cz: number;
  lod: ChunkLodTier;
  readonly root: TransformNode;
  readonly terrainMesh: Mesh;
  readonly disposables: Array<{ dispose: () => void }>;
}

export interface OpenWorldRenderStats {
  readonly worldSizeM: number;
  readonly chunkSizeM: number;
  readonly totalRoadLengthM: number;
  readonly roadEdgeCount: number;
  readonly bridgeCount: number;
  readonly tunnelCount: number;
  readonly settlementCount: number;
  readonly buildingCount: number;
  readonly streaming: StreamingStats;
}

export class OpenWorldStreamer {
  public readonly world: OpenWorldContext;
  public readonly streamer: ChunkStreamingManager;
  public readonly root: TransformNode;

  private readonly scene: Scene;
  private readonly materials: PBRMaterialLibrary;
  private readonly terrainMat: PBRMaterial;
  private readonly waterMat: PBRMaterial;
  private readonly tunnelLightMat: StandardMaterial;
  private readonly chunks = new Map<string, BuiltChunkHandle>();
  private readonly staticMeshes: Mesh[] = [];
  private readonly masterNodes: Mesh[] = [];
  private readonly chunkRoot: TransformNode;
  private quality: QualityTier;

  // Shared master meshes for cheap GPU instancing inside streamed chunks
  private readonly coniferTrunkMaster: Mesh;
  private readonly coniferCrownMaster: Mesh;
  private readonly shrubMaster: Mesh;
  private readonly rockMaster: Mesh;
  private readonly postMaster: Mesh;
  private readonly poleMaster: Mesh;

  constructor(
    scene: Scene,
    parent: TransformNode,
    materials: PBRMaterialLibrary,
    quality: QualityTier = 'high',
    world?: OpenWorldContext,
  ) {
    this.scene = scene;
    this.materials = materials;
    this.quality = quality;
    this.world = world ?? new OpenWorldContext();
    this.streamer = new ChunkStreamingManager(
      STREAMING_BUDGET_BY_QUALITY[quality],
      this.world.config,
    );

    this.root = new TransformNode('kx_open_world_root', scene);
    this.root.parent = parent;
    this.chunkRoot = new TransformNode('kx_open_world_chunks', scene);
    this.chunkRoot.parent = this.root;

    this.terrainMat = new PBRMaterial('kx_ow_terrain_mat', scene);
    this.terrainMat.albedoColor = Color3.White();
    this.terrainMat.metallic = 0.0;
    this.terrainMat.roughness = 0.92;
    this.terrainMat.backFaceCulling = false;

    this.waterMat = new PBRMaterial('kx_ow_water_mat', scene);
    this.waterMat.albedoColor = new Color3(0.06, 0.23, 0.31);
    this.waterMat.metallic = 0.06;
    this.waterMat.roughness = 0.09;
    this.waterMat.alpha = 0.86;
    this.waterMat.clearCoat.isEnabled = quality !== 'low';
    this.waterMat.clearCoat.intensity = 0.88;
    this.waterMat.clearCoat.roughness = 0.05;
    this.waterMat.backFaceCulling = false;

    this.tunnelLightMat = new StandardMaterial('kx_ow_tunnel_light_mat', scene);
    this.tunnelLightMat.diffuseColor = new Color3(1.0, 0.92, 0.72);
    this.tunnelLightMat.emissiveColor = new Color3(1.0, 0.86, 0.56);

    // Master instancing meshes (hidden templates)
    this.coniferTrunkMaster = MeshBuilder.CreateCylinder(
      'kx_ow_trunk_tpl',
      { diameterTop: 0.3, diameterBottom: 0.52, height: 3.4, tessellation: 5 },
      scene,
    );
    this.coniferTrunkMaster.material = materials.get('bark');
    this.coniferTrunkMaster.isVisible = false;
    this.coniferTrunkMaster.parent = this.root;

    this.coniferCrownMaster = MeshBuilder.CreateCylinder(
      'kx_ow_crown_tpl',
      { diameterTop: 0.18, diameterBottom: 4.0, height: 7.4, tessellation: 6 },
      scene,
    );
    this.coniferCrownMaster.material = materials.get('foliage');
    this.coniferCrownMaster.isVisible = false;
    this.coniferCrownMaster.parent = this.root;

    this.shrubMaster = MeshBuilder.CreateIcoSphere(
      'kx_ow_shrub_tpl',
      { radius: 1.05, subdivisions: 1 },
      scene,
    );
    this.shrubMaster.scaling.set(1.1, 0.65, 1.0);
    this.shrubMaster.material = materials.get('foliage');
    this.shrubMaster.isVisible = false;
    this.shrubMaster.parent = this.root;

    this.rockMaster = MeshBuilder.CreateIcoSphere(
      'kx_ow_rock_tpl',
      { radius: 1.2, subdivisions: 1 },
      scene,
    );
    this.rockMaster.material = materials.get('mountain_stone');
    this.rockMaster.isVisible = false;
    this.rockMaster.parent = this.root;

    this.postMaster = MeshBuilder.CreateBox(
      'kx_ow_post_tpl',
      { width: 0.16, height: 0.92, depth: 0.16 },
      scene,
    );
    this.postMaster.material = materials.get('metal');
    this.postMaster.isVisible = false;
    this.postMaster.parent = this.root;

    this.poleMaster = MeshBuilder.CreateCylinder(
      'kx_ow_pole_tpl',
      { diameterTop: 0.12, diameterBottom: 0.2, height: 7.2, tessellation: 5 },
      scene,
    );
    this.poleMaster.material = materials.get('metal');
    this.poleMaster.isVisible = false;
    this.poleMaster.parent = this.root;

    this.masterNodes.push(
      this.coniferTrunkMaster,
      this.coniferCrownMaster,
      this.shrubMaster,
      this.rockMaster,
      this.postMaster,
      this.poleMaster,
    );

    // Build global connected spline roads, water network, bridges, tunnel & settlements
    this.buildRoadRibbons();
    this.buildWaterNetwork();
    this.buildBridges();
    this.buildTunnels();
    this.buildSettlements();

    // Prime initial ring around origin immediately so first frame has surrounding world
    for (let i = 0; i < 10; i += 1) {
      this.update(0, 0, 0, 0);
    }
  }

  private buildRoadRibbons(): void {
    const roadRoot = new TransformNode('kx_ow_roads', this.scene);
    roadRoot.parent = this.root;
    const stripeMat = this.materials.get('road_marking_white');

    const buildEdgeMesh = (edge: RoadEdge) => {
      // Proving ground central straight is already rendered by ProvingGroundBuilder at exact y = 0
      if (edge.id === 'edge_kxpg_spine') return;

      const s = edge.samples;
      const positions: number[] = [];
      const normals: number[] = [];
      const uvs: number[] = [];
      const indices: number[] = [];
      const stripePos: number[] = [];
      const stripeNorm: number[] = [];
      const stripeUv: number[] = [];
      const stripeIdx: number[] = [];

      for (let i = 0; i < s.length; i += 1) {
        const p = s[i];
        const hw = p.halfWidthM;
        const bankDrop = Math.sin(p.bankingRad) * hw;
        const lx = p.x - p.nx * hw;
        const lz = p.z - p.nz * hw;
        const rx = p.x + p.nx * hw;
        const rz = p.z + p.nz * hw;

        positions.push(lx, p.y + bankDrop + 0.04, lz, rx, p.y - bankDrop + 0.04, rz);
        normals.push(0, 1, 0, 0, 1, 0);
        const vCoord = p.s * 0.08;
        uvs.push(0, vCoord, 1, vCoord);

        if (i < s.length - 1) {
          const a = i * 2;
          indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
        }

        if (edge.category === 'highway' || edge.category === 'mountain') {
          const sw = 0.14;
          stripePos.push(
            p.x - p.nx * sw,
            p.y + 0.075,
            p.z - p.nz * sw,
            p.x + p.nx * sw,
            p.y + 0.075,
            p.z + p.nz * sw,
          );
          stripeNorm.push(0, 1, 0, 0, 1, 0);
          stripeUv.push(0, vCoord, 1, vCoord);
          if (i < s.length - 1) {
            const a = i * 2;
            stripeIdx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
          }
        }
      }

      const mesh = new Mesh(`kx_ow_road_${edge.id}`, this.scene);
      const vd = new VertexData();
      vd.positions = positions;
      vd.normals = normals;
      vd.uvs = uvs;
      vd.indices = indices;
      vd.applyToMesh(mesh, false);
      mesh.material = this.materials.get(
        edge.surfaceId === 'gravel'
          ? 'gravel'
          : edge.surfaceId === 'dirt'
            ? 'dirt'
            : 'dry_asphalt',
      );
      mesh.receiveShadows = true;
      mesh.parent = roadRoot;
      this.staticMeshes.push(mesh);

      if (stripeIdx.length > 0) {
        const sm = new Mesh(`kx_ow_stripe_${edge.id}`, this.scene);
        const svd = new VertexData();
        svd.positions = stripePos;
        svd.normals = stripeNorm;
        svd.uvs = stripeUv;
        svd.indices = stripeIdx;
        svd.applyToMesh(sm, false);
        sm.material = stripeMat;
        sm.parent = roadRoot;
        this.staticMeshes.push(sm);
      }
    };

    for (const edge of this.world.roads.edges) buildEdgeMesh(edge);
  }

  private buildWaterNetwork(): void {
    const wRoot = new TransformNode('kx_ow_water', this.scene);
    wRoot.parent = this.root;
    const pts = this.world.water.riverPoints;
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    for (let i = 0; i < pts.length; i += 1) {
      const curr = pts[i];
      const prev = pts[Math.max(0, i - 1)];
      const next = pts[Math.min(pts.length - 1, i + 1)];
      const dx = next.x - prev.x;
      const dz = next.z - prev.z;
      const len = Math.max(1e-4, Math.hypot(dx, dz));
      const nx = dz / len;
      const nz = -dx / len;
      const hw = curr.widthM * 0.55;

      positions.push(
        curr.x - nx * hw,
        curr.elevationM,
        curr.z - nz * hw,
        curr.x + nx * hw,
        curr.elevationM,
        curr.z + nz * hw,
      );
      normals.push(0, 1, 0, 0, 1, 0);
      uvs.push(0, curr.s * 0.02, 1, curr.s * 0.02);
      if (i < pts.length - 1) {
        const a = i * 2;
        indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    }

    const riverMesh = new Mesh('kx_ow_river_network', this.scene);
    const rv = new VertexData();
    rv.positions = positions;
    rv.normals = normals;
    rv.uvs = uvs;
    rv.indices = indices;
    rv.applyToMesh(riverMesh, false);
    riverMesh.material = this.waterMat;
    riverMesh.receiveShadows = true;
    riverMesh.parent = wRoot;
    this.staticMeshes.push(riverMesh);

    for (const lake of this.world.water.lakes) {
      const disc = MeshBuilder.CreateDisc(
        `kx_ow_${lake.id}`,
        { radius: 1, tessellation: 40 },
        this.scene,
      );
      disc.rotation.x = Math.PI / 2;
      disc.position.set(lake.centerX, lake.elevationM + 0.02, lake.centerZ);
      disc.scaling.set(lake.radiusXM, lake.radiusZM, 1);
      disc.material = this.waterMat;
      disc.parent = wRoot;
      this.staticMeshes.push(disc);
    }

    // Waterfall vertical sheet
    for (const wf of this.world.water.waterfalls) {
      const h = Math.max(2, wf.topElevationM - wf.bottomElevationM);
      const sheet = MeshBuilder.CreatePlane(
        `kx_ow_${wf.id}`,
        { width: wf.widthM, height: h },
        this.scene,
      );
      sheet.position.set(wf.x, wf.bottomElevationM + h * 0.5, wf.z);
      sheet.rotation.y = wf.headingRad;
      sheet.material = this.waterMat;
      sheet.parent = wRoot;
      this.staticMeshes.push(sheet);
    }
  }

  private buildBridges(): void {
    const bRoot = new TransformNode('kx_ow_bridges', this.scene);
    bRoot.parent = this.root;
    const concreteMat = this.materials.get('structure_concrete');
    const metalMat = this.materials.get('metal');

    for (const br of this.world.infrastructure.bridges) {
      for (let i = 0; i < br.piers.length; i += 1) {
        const pier = br.piers[i];
        const h = Math.max(4, pier.topY - pier.bottomY);
        const col = MeshBuilder.CreateCylinder(
          `${br.id}_pier_${i}`,
          { diameter: br.style === 'concrete_arch' ? 2.8 : 1.9, height: h, tessellation: 8 },
          this.scene,
        );
        col.position.set(pier.x, pier.bottomY + h * 0.5, pier.z);
        col.material = br.style === 'concrete_arch' ? concreteMat : metalMat;
        col.parent = bRoot;
        this.staticMeshes.push(col);
      }

      // Parapet railings following deck sample curve
      for (let i = 0; i < br.deckSamples.length - 1; i += 1) {
        const a = br.deckSamples[i];
        const b = br.deckSamples[i + 1];
        const len = Math.hypot(b.x - a.x, b.z - a.z);
        const yaw = Math.atan2(b.x - a.x, b.z - a.z);
        for (const side of [-1, 1]) {
          const rail = MeshBuilder.CreateBox(
            `${br.id}_rail_${i}_${side}`,
            { width: 0.35, height: 1.05, depth: len + 0.25 },
            this.scene,
          );
          rail.position.set(
            (a.x + b.x) * 0.5 + a.nx * side * (a.halfW + 0.2),
            (a.y + b.y) * 0.5 + 0.55,
            (a.z + b.z) * 0.5 + a.nz * side * (a.halfW + 0.2),
          );
          rail.rotation.y = yaw;
          rail.material = br.style === 'concrete_arch' ? concreteMat : metalMat;
          rail.parent = bRoot;
          this.staticMeshes.push(rail);
        }
      }
    }
  }

  private buildTunnels(): void {
    const tRoot = new TransformNode('kx_ow_tunnels', this.scene);
    tRoot.parent = this.root;
    const concreteMat = this.materials.get('structure_concrete');

    for (const tun of this.world.infrastructure.tunnels) {
      const halfW = tun.clearWidthM * 0.5;
      for (let i = 0; i < tun.samples.length - 1; i += 1) {
        const a = tun.samples[i];
        const b = tun.samples[i + 1];
        const len = Math.hypot(b.x - a.x, b.z - a.z);
        const yaw = Math.atan2(b.x - a.x, b.z - a.z);
        const mx = (a.x + b.x) * 0.5;
        const my = (a.y + b.y) * 0.5;
        const mz = (a.z + b.z) * 0.5;

        // Left & right tunnel walls
        for (const side of [-1, 1]) {
          const wall = MeshBuilder.CreateBox(
            `${tun.id}_wall_${i}_${side}`,
            { width: 0.85, height: tun.clearHeightM, depth: len + 0.4 },
            this.scene,
          );
          wall.position.set(
            mx + a.nx * side * (halfW + 0.4),
            my + tun.clearHeightM * 0.5,
            mz + a.nz * side * (halfW + 0.4),
          );
          wall.rotation.y = yaw;
          wall.material = concreteMat;
          wall.parent = tRoot;
          this.staticMeshes.push(wall);
        }

        // Ceiling slab spanning clear width
        const roof = MeshBuilder.CreateBox(
          `${tun.id}_roof_${i}`,
          { width: tun.clearWidthM + 1.7, height: 1.0, depth: len + 0.4 },
          this.scene,
        );
        roof.position.set(mx, my + tun.clearHeightM + 0.45, mz);
        roof.rotation.y = yaw;
        roof.material = concreteMat;
        roof.parent = tRoot;
        this.staticMeshes.push(roof);
      }

      // Warm ceiling strips inside tunnel
      for (let i = 0; i < tun.lightPositions.length; i += 1) {
        const lp = tun.lightPositions[i];
        const lamp = MeshBuilder.CreateBox(
          `${tun.id}_lamp_${i}`,
          { width: 1.4, height: 0.16, depth: 0.5 },
          this.scene,
        );
        lamp.position.set(lp.x, lp.y, lp.z);
        lamp.material = this.tunnelLightMat;
        lamp.parent = tRoot;
        this.staticMeshes.push(lamp);
      }
    }
  }

  private buildSettlements(): void {
    const sRoot = new TransformNode('kx_ow_settlements', this.scene);
    sRoot.parent = this.root;
    const concreteMat = this.materials.get('structure_concrete');
    const woodMat = this.materials.get('wood');
    const metalMat = this.materials.get('metal');
    const windowMat = this.materials.get('window_lit');
    const asphaltMat = this.materials.get('dry_asphalt');

    const buildOne = (b: BuildingPlacement) => {
      if (b.kind === 'parking_lot') {
        const pad = MeshBuilder.CreateBox(
          `kx_ow_b_${b.id}`,
          { width: b.widthM, height: 0.18, depth: b.depthM },
          this.scene,
        );
        pad.position.set(b.x, b.y + 0.04, b.z);
        pad.rotation.y = b.yawRad;
        pad.material = asphaltMat;
        pad.receiveShadows = true;
        pad.parent = sRoot;
        this.staticMeshes.push(pad);
        return;
      }

      const body = MeshBuilder.CreateBox(
        `kx_ow_b_${b.id}`,
        { width: b.widthM, height: b.heightM, depth: b.depthM },
        this.scene,
      );
      body.position.set(b.x, b.y + b.heightM * 0.5 - 0.15, b.z);
      body.rotation.y = b.yawRad;
      body.material =
        b.kind === 'house' ? woodMat : b.kind === 'fuel_station' ? metalMat : concreteMat;
      body.receiveShadows = true;
      body.parent = sRoot;
      this.staticMeshes.push(body);

      if (b.hasLitWindows) {
        const win = MeshBuilder.CreateBox(
          `kx_ow_win_${b.id}`,
          { width: b.widthM * 0.72, height: Math.min(1.5, b.heightM * 0.34), depth: b.depthM + 0.12 },
          this.scene,
        );
        win.position.set(b.x, b.y + b.heightM * 0.58, b.z);
        win.rotation.y = b.yawRad;
        win.material = windowMat;
        win.parent = sRoot;
        this.staticMeshes.push(win);
      }
    };

    for (const settlement of this.world.infrastructure.settlements) {
      for (const b of settlement.buildings) buildOne(b);
    }
  }

  private buildChunkHandle(cx: number, cz: number, lod: ChunkLodTier): BuiltChunkHandle {
    const key = chunkKey(cx, cz);
    const budget = this.streamer.getBudget();
    const res = budget.lodMeshResolutions[lod];
    const field = this.world.generateChunkHeightfield(cx, cz, res);

    const root = new TransformNode(`kx_ow_chunk_${cx}_${cz}`, this.scene);
    root.position.set(field.centerX, 0, field.centerZ);
    root.parent = this.chunkRoot;

    const terrainMesh = new Mesh(`kx_ow_terrain_${cx}_${cz}`, this.scene);
    const vd = new VertexData();
    vd.positions = field.localPositions;
    vd.normals = field.normals;
    vd.uvs = field.uvs;
    vd.indices = field.indices;

    // Pack RGBA vertex colors from biome blend
    const vertCount = field.gridSize * field.gridSize;
    const rgba = new Float32Array(vertCount * 4);
    for (let i = 0; i < vertCount; i += 1) {
      rgba[i * 4] = field.colors[i * 3];
      rgba[i * 4 + 1] = field.colors[i * 3 + 1];
      rgba[i * 4 + 2] = field.colors[i * 3 + 2];
      rgba[i * 4 + 3] = 1.0;
    }
    vd.colors = rgba;
    vd.applyToMesh(terrainMesh, false);
    terrainMesh.material = this.terrainMat;
    terrainMesh.receiveShadows = lod <= 1;
    terrainMesh.parent = root;

    const disposables: Array<{ dispose: () => void }> = [];

    // Populate vegetation & roadside props on near/medium LODs only (mobile budget!)
    if (lod <= 1) {
      const vegBudget =
        lod === 0
          ? this.quality === 'low'
            ? 24
            : this.quality === 'medium'
              ? 44
              : 68
          : this.quality === 'low'
            ? 10
            : 22;

      const vegSpecs = generateChunkVegetationSpecs(
        cx,
        cz,
        this.world.config.seed,
        vegBudget,
        (wx, wz) => {
          const s = this.world.sampleWorld(wx, wz);
          return {
            heightM: s.heightM,
            normalY: s.normalY,
            treeDensity: s.biome.treeDensity,
            shrubDensity: s.biome.shrubDensity,
            rockDensity: s.biome.rockDensity,
          };
        },
        this.world.roads,
        this.world.water,
        this.world.infrastructure,
      );

      for (let i = 0; i < vegSpecs.length; i += 1) {
        const v = vegSpecs[i];
        const lx = v.x - field.centerX;
        const lz = v.z - field.centerZ;
        if (v.kind === 'conifer') {
          const tr = this.coniferTrunkMaster.createInstance(`ow_tr_${key}_${i}`);
          tr.position.set(lx, v.y + 1.7 * v.scale, lz);
          tr.scaling.setAll(v.scale);
          tr.parent = root;
          disposables.push(tr);

          const cr = this.coniferCrownMaster.createInstance(`ow_cr_${key}_${i}`);
          cr.position.set(lx, v.y + 5.6 * v.scale, lz);
          cr.scaling.set(v.scale, v.scale * 1.08, v.scale);
          cr.rotation.y = v.yawRad;
          cr.parent = root;
          disposables.push(cr);
        } else if (v.kind === 'shrub') {
          const sh = this.shrubMaster.createInstance(`ow_sh_${key}_${i}`);
          sh.position.set(lx, v.y + 0.45 * v.scale, lz);
          sh.scaling.setAll(v.scale);
          sh.rotation.y = v.yawRad;
          sh.parent = root;
          disposables.push(sh);
        } else {
          const rk = this.rockMaster.createInstance(`ow_rk_${key}_${i}`);
          rk.position.set(lx, v.y + 0.55 * v.scale, lz);
          rk.scaling.set(v.scale * 1.15, v.scale * 0.72, v.scale);
          rk.rotation.set(0.1 * (i % 3), v.yawRad, 0.08 * (i % 2));
          rk.parent = root;
          disposables.push(rk);
        }
      }

      const props = this.world.infrastructure.getRoadsidePropsForChunk(cx, cz, this.world.roads);
      for (let i = 0; i < props.length; i += 1) {
        const p = props[i];
        const lx = p.x - field.centerX;
        const lz = p.z - field.centerZ;
        if (p.kind === 'streetlight' || p.kind === 'utility_pole') {
          const pole = this.poleMaster.createInstance(`ow_pl_${key}_${i}`);
          pole.position.set(lx, p.y + 3.5, lz);
          pole.parent = root;
          disposables.push(pole);
        } else {
          const post = this.postMaster.createInstance(`ow_ps_${key}_${i}`);
          post.position.set(lx, p.y + 0.46, lz);
          post.rotation.y = p.yawRad;
          post.parent = root;
          disposables.push(post);
        }
      }
    }

    return { key, cx, cz, lod, root, terrainMesh, disposables };
  }

  private disposeChunkHandle(handle: BuiltChunkHandle): void {
    for (const d of handle.disposables) d.dispose();
    handle.terrainMesh.dispose();
    handle.root.dispose();
  }

  public update(playerX: number, playerZ: number, velX = 0, velZ = 0): void {
    const delta = this.streamer.update(playerX, playerZ, velX, velZ);

    for (const u of delta.toUnload) {
      const existing = this.chunks.get(u.key);
      if (existing) {
        this.disposeChunkHandle(existing);
        this.chunks.delete(u.key);
      }
    }

    for (const l of delta.toLoad) {
      if (this.chunks.has(l.key)) continue;
      this.chunks.set(l.key, this.buildChunkHandle(l.cx, l.cz, l.lod));
    }

    // Re-mesh chunk smoothly only when LOD tier changes
    for (const up of delta.toUpdateLod) {
      const existing = this.chunks.get(up.key);
      if (!existing || existing.lod === up.lod) continue;
      this.disposeChunkHandle(existing);
      this.chunks.set(up.key, this.buildChunkHandle(up.cx, up.cz, up.lod));
    }
  }

  public setQuality(quality: QualityTier): void {
    this.quality = quality;
    this.streamer.setBudget(STREAMING_BUDGET_BY_QUALITY[quality]);
    this.waterMat.clearCoat.isEnabled = quality !== 'low';
  }

  public getStats(): OpenWorldRenderStats {
    let buildingCount = 0;
    for (const s of this.world.infrastructure.settlements) buildingCount += s.buildings.length;
    return {
      worldSizeM: this.world.config.worldSizeM,
      chunkSizeM: this.world.config.chunkSizeM,
      totalRoadLengthM: this.world.roads.totalLengthM,
      roadEdgeCount: this.world.roads.edges.length,
      bridgeCount: this.world.infrastructure.bridges.length,
      tunnelCount: this.world.infrastructure.tunnels.length,
      settlementCount: this.world.infrastructure.settlements.length,
      buildingCount,
      streaming: this.streamer.getStats(),
    };
  }

  public dispose(): void {
    for (const handle of this.chunks.values()) {
      this.disposeChunkHandle(handle);
    }
    this.chunks.clear();
    this.streamer.clear();
    for (const m of this.staticMeshes) m.dispose();
    this.staticMeshes.length = 0;
    for (const m of this.masterNodes) m.dispose();
    this.masterNodes.length = 0;
    this.terrainMat.dispose(false, false);
    this.waterMat.dispose(false, false);
    this.tunnelLightMat.dispose();
    this.chunkRoot.dispose();
    this.root.dispose();
  }
}
