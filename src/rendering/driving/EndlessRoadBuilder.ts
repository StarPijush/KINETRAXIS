import { Scene } from '@babylonjs/core/scene';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import {
  EndlessRoadPool,
  computeSegmentDashOffsets,
  type EndlessRoadConfig,
} from './EndlessRoadPool';

export interface EndlessRoadMaterials {
  readonly asphaltMat: StandardMaterial;
  readonly grassFieldMat: StandardMaterial;
  readonly whitePaintMat: StandardMaterial;
  readonly amberPaintMat: StandardMaterial;
  readonly steelMat: StandardMaterial;
  readonly trunkMat: StandardMaterial;
  readonly foliageMat: StandardMaterial;
}

interface RoadSegmentVisual {
  readonly slotId: number;
  readonly root: TransformNode;
  readonly markerGroup: TransformNode;
  readonly markerTex: DynamicTexture;
  readonly markerBoard: AbstractMesh;
  lastRenderedLabel: number | null;
}

function drawDistanceMarker(tex: DynamicTexture, distanceM: number): void {
  const w = 256;
  const h = 128;
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  ctx.fillStyle = '#1f2329';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = distanceM % 100 === 0 ? '#f0a63a' : '#eef0ee';
  ctx.lineWidth = 6;
  ctx.strokeRect(8, 8, w - 16, h - 16);
  ctx.fillStyle = distanceM % 100 === 0 ? '#f5b95b' : '#eef0ee';
  ctx.font = 'bold 56px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${distanceM} m`, w / 2, h / 2 + 2);
  tex.update(false);
}

/**
 * Babylon.js visual wrapper around EndlessRoadPool.
 *
 * Pre-allocates a fixed pool of reusable road segments (asphalt slab, flanking
 * turf shoulders, continuous outer lane lines, phase-aligned center dashes,
 * roadside distance markers, and light verge guide trees) and repositions them
 * cleanly as the vehicle drives along world Z.
 *
 * Strictly visual-only: never modifies simulation coordinates or the flat y = 0
 * physics GroundPlane. Zero runtime mesh creation or disposal while driving.
 */
export class EndlessRoadSystem {
  public readonly root: TransformNode;
  public readonly pool: EndlessRoadPool;
  private readonly visuals: RoadSegmentVisual[];
  private readonly disposables: Array<{ dispose: () => void }> = [];

  constructor(
    scene: Scene,
    parentRoot: TransformNode,
    materials: EndlessRoadMaterials,
    configOverrides?: Partial<EndlessRoadConfig>,
  ) {
    this.root = new TransformNode('kxpg_endless_road_root', scene);
    this.root.parent = parentRoot;
    this.pool = new EndlessRoadPool(configOverrides);

    const cfg = this.pool.config;
    const dashOffsets = computeSegmentDashOffsets(cfg);
    const halfW = cfg.roadWidthM * 0.5;
    const shoulderCenterX = halfW + cfg.shoulderWidthM * 0.5;

    // Pre-allocate reusable segment pool once — zero runtime allocations during driving
    this.visuals = Array.from({ length: cfg.poolCount }, (_, slotId) => {
      const segRoot = new TransformNode(`kxpg_endless_seg_${slotId}`, scene);
      segRoot.parent = this.root;

      // Asphalt surface at exact y = 0 (matches physics groundHeightM = 0)
      const asphalt = MeshBuilder.CreateGround(
        `kxpg_endless_asphalt_${slotId}`,
        { width: cfg.roadWidthM, height: cfg.segmentLengthM, subdivisions: 1 },
        scene,
      );
      asphalt.position.set(0, 0, 0);
      asphalt.receiveShadows = true;
      asphalt.material = materials.asphaltMat;
      asphalt.parent = segRoot;

      // Left & right turf shoulder aprons slightly below y = 0 to prevent z-fighting
      const leftShoulder = MeshBuilder.CreateGround(
        `kxpg_endless_turf_l_${slotId}`,
        { width: cfg.shoulderWidthM, height: cfg.segmentLengthM, subdivisions: 1 },
        scene,
      );
      leftShoulder.position.set(-shoulderCenterX, -0.008, 0);
      leftShoulder.receiveShadows = true;
      leftShoulder.material = materials.grassFieldMat;
      leftShoulder.parent = segRoot;

      const rightShoulder = MeshBuilder.CreateGround(
        `kxpg_endless_turf_r_${slotId}`,
        { width: cfg.shoulderWidthM, height: cfg.segmentLengthM, subdivisions: 1 },
        scene,
      );
      rightShoulder.position.set(shoulderCenterX, -0.008, 0);
      rightShoulder.receiveShadows = true;
      rightShoulder.material = materials.grassFieldMat;
      rightShoulder.parent = segRoot;

      // Continuous solid lane edge lines (exact segmentLengthM so ends meet seamlessly)
      const lineL = MeshBuilder.CreateGround(
        `kxpg_endless_edge_l_${slotId}`,
        { width: 0.22, height: cfg.segmentLengthM },
        scene,
      );
      lineL.position.set(-cfg.laneHalfWidthM, 0.01, 0);
      lineL.material = materials.whitePaintMat;
      lineL.receiveShadows = true;
      lineL.parent = segRoot;

      const lineR = MeshBuilder.CreateGround(
        `kxpg_endless_edge_r_${slotId}`,
        { width: 0.22, height: cfg.segmentLengthM },
        scene,
      );
      lineR.position.set(cfg.laneHalfWidthM, 0.01, 0);
      lineR.material = materials.whitePaintMat;
      lineR.receiveShadows = true;
      lineR.parent = segRoot;

      // Phase-aligned dashed center line markings
      for (let d = 0; d < dashOffsets.length; d += 1) {
        const dashInfo = dashOffsets[d];
        const dash = MeshBuilder.CreateGround(
          `kxpg_endless_dash_${slotId}_${d}`,
          { width: 0.16, height: dashInfo.lengthM },
          scene,
        );
        dash.position.set(0, 0.01, dashInfo.centerZ);
        dash.material = materials.whitePaintMat;
        dash.receiveShadows = true;
        dash.parent = segRoot;
      }

      // Subtle roadside guide bollards along both edges (motion parallax cues)
      for (const side of [-1, 1]) {
        const bollard = MeshBuilder.CreateBox(
          `kxpg_endless_bollard_${slotId}_${side > 0 ? 'r' : 'l'}`,
          { width: 0.16, height: 0.85, depth: 0.16 },
          scene,
        );
        bollard.position.set(side * (cfg.laneHalfWidthM + 2.4), 0.425, 0);
        bollard.material = materials.amberPaintMat;
        bollard.parent = segRoot;
      }

      // Minimal roadside verge trees for speed perception (far outside asphalt clearance)
      for (const side of [-1, 1]) {
        const treeX = side * (halfW + 18 + ((slotId % 3) * 4));
        const treeZ = side > 0 ? -cfg.segmentLengthM * 0.25 : cfg.segmentLengthM * 0.2;
        const trunk = MeshBuilder.CreateCylinder(
          `kxpg_endless_trunk_${slotId}_${side > 0 ? 'r' : 'l'}`,
          { diameterTop: 0.34, diameterBottom: 0.52, height: 3.2, tessellation: 6 },
          scene,
        );
        trunk.position.set(treeX, 1.6, treeZ);
        trunk.material = materials.trunkMat;
        trunk.parent = segRoot;

        const canopy = MeshBuilder.CreateCylinder(
          `kxpg_endless_canopy_${slotId}_${side > 0 ? 'r' : 'l'}`,
          { diameterTop: 0.3, diameterBottom: 4.2, height: 6.8, tessellation: 7 },
          scene,
        );
        canopy.position.set(treeX, 5.8, treeZ);
        canopy.material = materials.foliageMat;
        canopy.parent = segRoot;
      }

      // Reusable distance marker board (re-labeled only when recycled to a new distance)
      const markerGroup = new TransformNode(`kxpg_endless_marker_grp_${slotId}`, scene);
      markerGroup.parent = segRoot;

      const markerTex = new DynamicTexture(
        `kxpg_endless_marker_tex_${slotId}`,
        { width: 256, height: 128 },
        scene,
        true,
      );
      const markerMat = new StandardMaterial(`kxpg_endless_marker_mat_${slotId}`, scene);
      markerMat.diffuseTexture = markerTex;
      markerMat.backFaceCulling = false;
      this.disposables.push(markerTex, markerMat);

      const markerBoard = MeshBuilder.CreatePlane(
        `kxpg_endless_marker_board_${slotId}`,
        { width: 2.2, height: 1.1 },
        scene,
      );
      markerBoard.position.set(cfg.laneHalfWidthM + 2.0, 1.45, 0);
      markerBoard.material = markerMat;
      markerBoard.parent = markerGroup;

      const markerPole = MeshBuilder.CreateBox(
        `kxpg_endless_marker_pole_${slotId}`,
        { width: 0.14, height: 1.45, depth: 0.14 },
        scene,
      );
      markerPole.position.set(cfg.laneHalfWidthM + 2.0, 0.725, 0);
      markerPole.material = materials.steelMat;
      markerPole.parent = markerGroup;

      const markerLine = MeshBuilder.CreateGround(
        `kxpg_endless_marker_line_${slotId}`,
        { width: cfg.laneHalfWidthM * 2, height: 0.2 },
        scene,
      );
      markerLine.position.set(0, 0.011, 0);
      markerLine.material = materials.whitePaintMat;
      markerLine.parent = markerGroup;

      markerGroup.setEnabled(false);

      return {
        slotId,
        root: segRoot,
        markerGroup,
        markerTex,
        markerBoard,
        lastRenderedLabel: null,
      };
    });

    // Seed initial active corridor ahead of the KXPG-01 start bay
    this.update(0);
  }

  /** Repositions only recycled segments to follow the vehicle along world Z. */
  public update(vehicleWorldZ: number): void {
    const result = this.pool.update(vehicleWorldZ);
    if (result.recycledSlotIds.length === 0) return;

    const slots = this.pool.getSlots();
    for (const slotId of result.recycledSlotIds) {
      const slot = slots[slotId];
      const visual = this.visuals[slotId];
      visual.root.setEnabled(slot.active);
      if (!slot.active) continue;

      visual.root.position.set(0, 0, slot.centerZ);

      if (slot.markerZ !== null && slot.markerDistanceM !== null) {
        const localMarkerZ = slot.markerZ - slot.centerZ;
        visual.markerGroup.position.set(0, 0, localMarkerZ);
        visual.markerGroup.setEnabled(true);
        if (visual.lastRenderedLabel !== slot.markerDistanceM) {
          drawDistanceMarker(visual.markerTex, slot.markerDistanceM);
          visual.lastRenderedLabel = slot.markerDistanceM;
        }
      } else {
        visual.markerGroup.setEnabled(false);
      }
    }
  }

  public dispose(): void {
    this.root.dispose(false, true);
    for (const item of this.disposables) {
      item.dispose();
    }
  }
}
