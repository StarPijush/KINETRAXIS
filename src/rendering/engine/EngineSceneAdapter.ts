import { Scene } from '@babylonjs/core/scene';
import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator';
import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { PointerEventTypes } from '@babylonjs/core/Events/pointerEvents';
import type { AbstractEngine } from '@babylonjs/core/Engines/abstractEngine';
import type { EngineFamily } from '../../engineering/engine/core/types';
import { getEngineArchitecture } from '../../engine/architecture/engineArchitectures';
import type { EngineWorkshopConfig } from '../../engine/library/EngineLibraryTypes';
import type { EngineKinematicSimulationState } from '../../engine/kinematics/engineKinematics';
import type { EngineMaterialKey } from './EngineAssetTypes';
import { EngineMaterialLibrary } from './EngineMaterials';
import {
  buildDetailedReciprocatingEngine,
  buildDetailedRotaryEngine,
  type CylinderRig,
  type RotorRig,
} from './EngineGeometryBuilders';

export type EngineViewportMode =
  | 'assembled'
  | 'transparent'
  | 'cutaway'
  | 'exploded'
  | 'inspection'
  | 'animated';

export interface EnginePickPayload {
  slotId: string;
  componentId: string | null;
}

interface RegisteredMeshRecord {
  mesh: Mesh;
  slotId: string;
  componentId: string | null;
  materialKey: EngineMaterialKey;
  isExterior: boolean;
  isCutawayCover: boolean;
  isDecorative: boolean;
  assetId: string;
}

const EXPLODE_VECTORS: Record<string, Vector3> = {
  'engine.block': new Vector3(0, 0, 0),
  'engine.cylinders': new Vector3(0, 0.14, 0),
  'engine.pistons': new Vector3(0, 0.34, 0),
  'engine.piston_rings': new Vector3(0, 0.34, 0),
  'engine.wrist_pins': new Vector3(0, 0.34, 0),
  'engine.connecting_rods': new Vector3(0, -0.04, 0),
  'engine.main_bearings': new Vector3(0, -0.18, 0),
  'engine.crankshaft': new Vector3(0, -0.32, 0),
  'engine.lubrication': new Vector3(0, -0.52, 0),
  'engine.cylinder_head': new Vector3(0, 0.48, 0),
  'engine.camshafts': new Vector3(0, 0.72, 0),
  'engine.intake_valves': new Vector3(0, 0.62, 0.12),
  'engine.exhaust_valves': new Vector3(0, 0.62, -0.12),
  'engine.valve_springs': new Vector3(0, 0.65, 0),
  'engine.ignition': new Vector3(0, 0.78, 0),
  'engine.intake_manifold': new Vector3(0, 0.32, 0.38),
  'engine.throttle_body': new Vector3(0.18, 0.34, 0.44),
  'engine.fuel_injection': new Vector3(0, 0.40, 0.24),
  'engine.exhaust': new Vector3(0, 0.12, -0.38),
  'engine.forced_induction': new Vector3(0.24, 0.08, -0.50),
  'engine.timing_system': new Vector3(0.32, 0.12, 0),
  'engine.cooling': new Vector3(0.28, 0.06, 0.24),
};

const HIGHLIGHT_EMISSIVE = new Color3(0.52, 0.38, 0.18);
const CONNECTED_EMISSIVE = new Color3(0.18, 0.26, 0.34);
const BLACK_COLOR = Color3.Black();

/**
 * EngineSceneAdapter — Detailed CAD-style Babylon.js engine assembly viewer.
 * Shares the single persistent AbstractEngine with ShowroomScene.
 *
 * Notice: Procedural geometry is used as an engineering stand-in while production
 * modular GLB/glTF component assets are not yet bundled.
 */
export class EngineSceneAdapter {
  public readonly scene: Scene;
  private readonly camera: ArcRotateCamera;
  private readonly engineRoot: TransformNode;
  private readonly materials: EngineMaterialLibrary;
  private readonly shadowGen: ShadowGenerator;

  private readonly groupNodes = new Map<string, { node: TransformNode; basePos: Vector3; slotId: string; isExterior: boolean }>();
  private readonly meshRecords: RegisteredMeshRecord[] = [];
  private boltTemplates: Mesh[] = [];

  private crankshaftNode: TransformNode | null = null;
  private camshaftNodes: TransformNode[] = [];
  private cylinderRigs: CylinderRig[] = [];
  private rotorRigs: RotorRig[] = [];
  private activeFamily: EngineFamily | null = null;
  private activeConfig: EngineWorkshopConfig | null = null;

  private viewMode: EngineViewportMode = 'assembled';
  private explodedFactor = 0;
  private selectedSlotId: string | null = null;
  private isolatedSlotId: string | null = null;
  private connectedHighlightSlots = new Set<string>();
  private hiddenSlots = new Set<string>();
  private onPick?: (payload: EnginePickPayload | null) => void;

  private readonly defaultCam = {
    alpha: -0.92,
    beta: 1.16,
    radius: 1.62,
    target: new Vector3(0, 0.13, 0),
  };

  constructor(
    engine: AbstractEngine,
    canvas: HTMLCanvasElement,
    onPick?: (payload: EnginePickPayload | null) => void,
  ) {
    this.onPick = onPick;
    this.scene = new Scene(engine);
    this.scene.clearColor = new Color4(0.058, 0.066, 0.074, 1);
    this.materials = new EngineMaterialLibrary(this.scene);

    this.camera = new ArcRotateCamera(
      'kx-engine-camera',
      this.defaultCam.alpha,
      this.defaultCam.beta,
      this.defaultCam.radius,
      this.defaultCam.target.clone(),
      this.scene,
    );
    this.camera.lowerBetaLimit = 0.22;
    this.camera.upperBetaLimit = Math.PI - 0.14;
    this.camera.lowerRadiusLimit = 0.42;
    this.camera.upperRadiusLimit = 4.6;
    this.camera.wheelDeltaPercentage = 0.025;
    this.camera.pinchDeltaPercentage = 0.015;
    this.camera.panningSensibility = 850;
    this.camera.inertia = 0.86;
    this.camera.minZ = 0.02;
    this.camera.maxZ = 40;
    this.camera.attachControl(canvas, true);

    // Three-point CAD studio lighting (warm key + cool fill + sharp rim separation)
    const hemi = new HemisphericLight('kx-eng-hemi', new Vector3(0, 1, 0), this.scene);
    hemi.intensity = 0.85;
    hemi.diffuse = new Color3(0.86, 0.90, 0.96);
    hemi.groundColor = new Color3(0.16, 0.18, 0.21);

    const key = new DirectionalLight('kx-eng-key', new Vector3(0.45, -0.78, 0.42), this.scene);
    key.position = new Vector3(-2.4, 4.2, -2.1);
    key.intensity = 2.05;
    key.diffuse = new Color3(0.99, 0.95, 0.88);

    const rim = new DirectionalLight('kx-eng-rim', new Vector3(-0.62, -0.28, -0.72), this.scene);
    rim.position = new Vector3(2.8, 2.3, 2.6);
    rim.intensity = 1.15;
    rim.diffuse = new Color3(0.72, 0.84, 0.98);

    this.shadowGen = new ShadowGenerator(1024, key);
    this.shadowGen.useBlurExponentialShadowMap = true;
    this.shadowGen.blurKernel = 16;

    // Ground turntable stand (decorative, non-pickable)
    const standMat = new PBRMaterial('kx-eng-stand-mat', this.scene);
    standMat.albedoColor = Color3.FromHexString('#121518');
    standMat.metallic = 0.20;
    standMat.roughness = 0.86;
    const floor = MeshBuilder.CreateCylinder(
      'kx-eng-plinth',
      { diameter: 2.3, height: 0.012, tessellation: 56 },
      this.scene,
    );
    floor.position.y = -0.34;
    floor.isPickable = false;
    floor.receiveShadows = true;
    floor.material = standMat;

    const ringMat = new PBRMaterial('kx-eng-ring-mat', this.scene);
    ringMat.albedoColor = Color3.FromHexString('#C7A36A');
    ringMat.metallic = 0.72;
    ringMat.roughness = 0.40;
    const plinthRing = MeshBuilder.CreateTorus(
      'kx-eng-plinth-ring',
      { diameter: 2.3, thickness: 0.006, tessellation: 64 },
      this.scene,
    );
    plinthRing.position.y = -0.332;
    plinthRing.isPickable = false;
    plinthRing.material = ringMat;

    this.engineRoot = new TransformNode('kx-eng-root', this.scene);

    // Strictly skip decorative meshes on pointer pick so only registered mechanical components are selectable
    this.scene.onPointerObservable.add((pointerInfo) => {
      if (pointerInfo.type === PointerEventTypes.POINTERTAP) {
        const hit = this.scene.pick(
          this.scene.pointerX,
          this.scene.pointerY,
          (m) => m.isPickable && m.isVisible && !m.metadata?.isDecorative,
        );
        if (hit?.hit && hit.pickedMesh) {
          const rec = this.meshRecords.find((r) => r.mesh === hit.pickedMesh && !r.isDecorative);
          if (rec) {
            this.setSelectedSlot(rec.slotId);
            this.onPick?.({
              slotId: rec.slotId,
              componentId: rec.componentId,
            });
            return;
          }
        }
        this.setSelectedSlot(null);
        this.onPick?.(null);
      }
    });
  }

  public setOnPick(cb?: (payload: EnginePickPayload | null) => void): void {
    this.onPick = cb;
  }

  public resetCamera(): void {
    const arch = this.activeFamily ? getEngineArchitecture(this.activeFamily) : null;
    const distScale = arch
      ? Math.max(0.88, Math.min(1.42, 0.85 + arch.cylinderOrRotorCount * 0.055))
      : 1.0;
    this.camera.alpha = this.defaultCam.alpha;
    this.camera.beta = this.defaultCam.beta;
    this.camera.radius = this.defaultCam.radius * distScale;
    this.camera.target = this.defaultCam.target.clone();
  }

  private clearEngineMeshes(): void {
    const renderList = this.shadowGen.getShadowMap()?.renderList;
    if (renderList) renderList.length = 0;

    for (const child of this.engineRoot.getChildren(undefined, true)) {
      child.dispose(false, true);
    }
    for (const tmpl of this.boltTemplates) {
      tmpl.dispose();
    }
    this.boltTemplates = [];
    this.materials.resetSlotMaterials();
    this.groupNodes.clear();
    this.meshRecords.length = 0;
    this.cylinderRigs = [];
    this.rotorRigs = [];
    this.camshaftNodes = [];
    this.crankshaftNode = null;
  }

  private ensureGroupNode(slotId: string, isExterior: boolean, basePos = Vector3.Zero()): TransformNode {
    const existing = this.groupNodes.get(slotId);
    if (existing) return existing.node;
    const node = new TransformNode(`grp-${slotId}`, this.scene);
    node.parent = this.engineRoot;
    node.position.copyFrom(basePos);
    this.groupNodes.set(slotId, { node, basePos: basePos.clone(), slotId, isExterior });
    return node;
  }

  public buildEngine(config: EngineWorkshopConfig): void {
    this.clearEngineMeshes();
    this.activeFamily = config.architecture;
    this.activeConfig = config;
    const arch = getEngineArchitecture(config.architecture);
    const subId = (slot: string) => config.installedSubsystems[slot] ?? null;

    const ctx = {
      scene: this.scene,
      materials: this.materials,
      getGroup: (slotId: string, isExterior: boolean) => this.ensureGroupNode(slotId, isExterior),
      onBoltTemplate: (bolt: Mesh) => {
        bolt.parent = this.engineRoot;
        this.boltTemplates.push(bolt);
      },
      registerMesh: (
        mesh: Mesh,
        slotId: string,
        materialKey: EngineMaterialKey,
        options: { isExterior: boolean; isCutawayCover?: boolean; isDecorative?: boolean; assetId?: string },
      ) => {
        const componentId = subId(slotId);
        const isDecorative = Boolean(options.isDecorative);
        mesh.material = isDecorative
          ? this.materials.getDecorativeMaterial(materialKey)
          : this.materials.getSlotMaterial(slotId, materialKey);
        mesh.metadata = {
          slotId,
          componentId,
          isDecorative,
          assetId: options.assetId ?? mesh.name,
        };
        mesh.isPickable = !isDecorative;
        mesh.receiveShadows = true;
        if (options.isExterior) {
          this.shadowGen.addShadowCaster(mesh, false);
        }
        this.meshRecords.push({
          mesh,
          slotId,
          componentId,
          materialKey,
          isExterior: options.isExterior,
          isCutawayCover: Boolean(options.isCutawayCover),
          isDecorative,
          assetId: options.assetId ?? mesh.name,
        });
      },
    };

    const handles = arch.isRotary
      ? buildDetailedRotaryEngine(config, ctx)
      : buildDetailedReciprocatingEngine(config, ctx);

    this.crankshaftNode = handles.crankshaftNode;
    this.camshaftNodes = handles.camshaftNodes;
    this.cylinderRigs = handles.cylinderRigs;
    this.rotorRigs = handles.rotorRigs;

    this.applyViewState();
  }

  /**
   * Synchronizes crankshaft, camshafts, pistons, connecting rods (exact crankpin-to-wrist-pin vector!),
   * poppet valves, and Wankel rotors deterministically from EngineKinematicSimulationState.
   */
  public syncKinematics(state: EngineKinematicSimulationState): void {
    if (!this.activeFamily || !this.activeConfig) return;
    const arch = getEngineArchitecture(this.activeFamily);
    const stroke = this.activeConfig.crankshaft.strokeM;
    const crankR = stroke * 0.5;
    const rodLen = Math.max(crankR * 1.15, this.activeConfig.connectingRod.lengthM);

    if (this.crankshaftNode) {
      this.crankshaftNode.rotation.x = state.crankAngleRad;
    }

    if (arch.isRotary) {
      for (const rState of state.rotors) {
        const rig = this.rotorRigs.find((r) => r.index === rState.index);
        if (rig) {
          rig.rotorNode.rotation.x = rState.rotorAngleRad;
        }
      }
      return;
    }

    // 4-stroke camshafts rotate at exact 2:1 crank-to-cam ratio
    for (const cam of this.camshaftNodes) {
      cam.rotation.x = state.crankAngleRad * 0.5;
    }

    for (const cState of state.cylinders) {
      const rig = this.cylinderRigs.find((r) => r.index === cState.index);
      if (!rig) continue;

      // Exact global crankpin position rotated into this cylinder bank frame:
      // In bank frame, crankpin starts at (0, crankR, 0) when totalAngle = 0
      const pinTheta = state.crankAngleRad + rig.crankPinPhaseRad - rig.bankAngleRad;
      const pinY = Math.cos(pinTheta) * crankR;
      const pinZ = Math.sin(pinTheta) * crankR;

      // Exact slider-crank wrist-pin Y position so rod length stays strictly constant!
      const disc = Math.max(0, rodLen * rodLen - pinZ * pinZ);
      const wristY = pinY + Math.sqrt(disc);

      // Update piston group (moves crown, rings & wrist pin together)
      rig.pistonGroup.position.y = wristY;

      // Update connecting rod big end right onto the rotating crankpin, oriented exactly to wrist pin
      rig.rodGroup.position.set(rig.localOffsetX, pinY, pinZ);
      const rodTiltX = Math.atan2(-pinZ, wristY - pinY);
      rig.rodGroup.rotation.x = rodTiltX;

      // Synchronized intake & exhaust poppet valve lift
      for (const iv of rig.intakeValves) {
        iv.mesh.position.y = iv.baseY - cState.intakeValveLiftM * 1.45;
      }
      for (const ev of rig.exhaustValves) {
        ev.mesh.position.y = ev.baseY - cState.exhaustValveLiftM * 1.45;
      }
    }
  }

  public setViewMode(mode: EngineViewportMode): void {
    this.viewMode = mode;
    this.applyViewState();
  }

  public setExplodedFactor(factor: number): void {
    this.explodedFactor = Math.max(0, Math.min(1, factor));
    this.applyViewState();
  }

  public setSelectedSlot(slotId: string | null): void {
    this.selectedSlotId = slotId;
    this.applyViewState();
  }

  public setIsolatedSlot(slotId: string | null): void {
    this.isolatedSlotId = slotId;
    this.applyViewState();
  }

  public setConnectedHighlightSlots(slots: ReadonlySet<string>): void {
    this.connectedHighlightSlots = new Set(slots);
    this.applyViewState();
  }

  public setHiddenSlots(hidden: ReadonlySet<string>): void {
    this.hiddenSlots = new Set(hidden);
    this.applyViewState();
  }

  private applyViewState(): void {
    const explode = this.viewMode === 'exploded' ? Math.max(0.06, this.explodedFactor) : this.explodedFactor;

    // 1. Exploded transform offsets driven by assembly group hierarchy
    this.groupNodes.forEach(({ node, basePos, slotId }) => {
      const vec = EXPLODE_VECTORS[slotId] ?? Vector3.Zero();
      node.position.set(
        basePos.x + vec.x * explode,
        basePos.y + vec.y * explode,
        basePos.z + vec.z * explode,
      );
    });

    // 2. Shared slot-level material appearance (zero per-mesh material bloat)
    const activeSlots = new Set(this.meshRecords.map((r) => r.slotId));
    activeSlots.forEach((slotId) => {
      const isSelected = this.selectedSlotId !== null && slotId === this.selectedSlotId;
      const isConnected = !isSelected && this.connectedHighlightSlots.has(slotId);
      const isIsolatedOther = this.isolatedSlotId !== null && slotId !== this.isolatedSlotId;
      const isInspectionDim = this.viewMode === 'inspection' && this.selectedSlotId !== null && !isSelected && !isConnected;
      const isExteriorSlot = this.groupNodes.get(slotId)?.isExterior ?? false;

      let alpha = 1;
      if (isIsolatedOther) {
        alpha = 0.08;
      } else if (this.viewMode === 'transparent' && isExteriorSlot) {
        alpha = 0.22;
      } else if (isInspectionDim) {
        alpha = 0.16;
      } else if (this.viewMode === 'cutaway' && slotId === 'engine.block') {
        alpha = 0.34;
      }

      const emissive = isSelected ? HIGHLIGHT_EMISSIVE : isConnected ? CONNECTED_EMISSIVE : BLACK_COLOR;
      this.materials.updateSlotAppearance(slotId, alpha, emissive, this.viewMode === 'transparent' || this.viewMode === 'cutaway');
    });

    // 3. Mesh visibility for manual hide, cutaway covers & isolation
    for (const rec of this.meshRecords) {
      const isHiddenManually = this.hiddenSlots.has(rec.slotId);
      const isCutawayRemoved =
        this.viewMode === 'cutaway' &&
        (rec.isCutawayCover || rec.slotId === 'engine.intake_manifold' || rec.slotId === 'engine.fuel_injection');
      const isIsoHidden =
        this.isolatedSlotId !== null &&
        rec.slotId !== this.isolatedSlotId &&
        !this.connectedHighlightSlots.has(rec.slotId);

      rec.mesh.isVisible = !isHiddenManually && !isCutawayRemoved && !isIsoHidden;
    }
  }

  public dispose(): void {
    this.clearEngineMeshes();
    this.shadowGen.dispose();
    this.materials.dispose();
    this.scene.dispose();
  }
}
