import type { TransformSI } from '../../engineering/core/units';
import type { ComponentDefinition } from '../../engineering/vehicle/components/types';
import {
  detectAssetFormat,
  isPendingAssetRef,
  type AssetLoadResult,
  type AssetSceneInspection,
  type BaseAssetDescriptor,
} from '../../assets/core/AssetTypes';

export type VehicleRenderViewMode =
  | 'complete'
  | 'transparent'
  | 'cutaway'
  | 'exploded'
  | 'inspection';

export interface RenderMaterialOverride {
  albedoHex?: string;
  metallic?: number;
  roughness?: number;
  clearcoat?: number;
  alpha?: number;
}

export interface AttachedRenderSlotState {
  slotId: string;
  componentId: string;
  assetRef: string;
  assetLoaded: boolean;
  diagnosticNote?: string;
  visible: boolean;
  worldTransform: TransformSI;
}

/**
 * Rendering adapter contract keeping Babylon.js completely out of src/engineering/.
 * Modular GLB/glTF adapters implement this interface to bind real loaded assets
 * while falling back safely when references are pending:// or missing.
 */
export interface VehicleRenderAdapter {
  readonly adapterKind: 'placeholder' | 'glb-modular';
  loadComponentAsset(component: ComponentDefinition): Promise<{ loaded: boolean; note: string }>;
  attachComponent(slotId: string, component: ComponentDefinition, worldTransform: TransformSI): void;
  replaceComponent(slotId: string, component: ComponentDefinition, worldTransform: TransformSI): void;
  removeComponent(slotId: string): void;
  updateMaterial(slotId: string, override: RenderMaterialOverride): void;
  updateTransform(slotId: string, worldTransform: TransformSI): void;
  setAssemblyVisibility(slotId: string, visible: boolean): void;
  setViewMode(mode: VehicleRenderViewMode): void;
  setExplodedFactor(factor: number): void;
  getAttachedSlots(): AttachedRenderSlotState[];
  disposeComponent(slotId: string): void;
  disposeAll(): void;
}

/**
 * Minimal loader interface injected into GlbModularVehicleAdapter so unit tests
 * can verify success, pending:// rejection, and missing-asset fallback without GPU.
 */
export interface ModularAssetLoaderPort {
  load(descriptor: BaseAssetDescriptor): Promise<AssetLoadResult<unknown>>;
  disposeAll?(): void;
}

/**
 * Honest placeholder adapter for the current procedural showroom chassis.
 * Tracks logical attachment state, transforms, visibility, and view modes without
 * claiming procedural placeholder geometry supports individual GLB part swaps.
 */
export class PlaceholderShowroomAdapter implements VehicleRenderAdapter {
  public readonly adapterKind = 'placeholder' as const;
  private readonly attached = new Map<string, AttachedRenderSlotState>();
  private viewMode: VehicleRenderViewMode = 'complete';
  private explodedFactor = 0;

  public async loadComponentAsset(
    component: ComponentDefinition,
  ): Promise<{ loaded: boolean; note: string }> {
    return {
      loaded: false,
      note: `Modular GLB asset "${component.visualMetadata.assetRef}" is not bundled yet; procedural placeholder geometry remains active.`,
    };
  }

  public attachComponent(
    slotId: string,
    component: ComponentDefinition,
    worldTransform: TransformSI,
  ): void {
    this.attached.set(slotId, {
      slotId,
      componentId: component.id,
      assetRef: component.visualMetadata.assetRef,
      assetLoaded: false,
      visible: component.visualMetadata.defaultVisible,
      worldTransform: {
        position: { ...worldTransform.position },
        rotation: { ...worldTransform.rotation },
      },
    });
  }

  public replaceComponent(
    slotId: string,
    component: ComponentDefinition,
    worldTransform: TransformSI,
  ): void {
    this.disposeComponent(slotId);
    this.attachComponent(slotId, component, worldTransform);
  }

  public removeComponent(slotId: string): void {
    this.disposeComponent(slotId);
  }

  public updateMaterial(_slotId: string, _override: RenderMaterialOverride): void {
    // Live PBR material updates on the showroom chassis remain delegated to ShowroomScene.applyVehicleConfiguration.
  }

  public updateTransform(slotId: string, worldTransform: TransformSI): void {
    const entry = this.attached.get(slotId);
    if (!entry) return;
    entry.worldTransform = {
      position: { ...worldTransform.position },
      rotation: { ...worldTransform.rotation },
    };
  }

  public setAssemblyVisibility(slotId: string, visible: boolean): void {
    const entry = this.attached.get(slotId);
    if (entry) entry.visible = visible;
  }

  public setViewMode(mode: VehicleRenderViewMode): void {
    this.viewMode = mode;
  }

  public getViewMode(): VehicleRenderViewMode {
    return this.viewMode;
  }

  public setExplodedFactor(factor: number): void {
    this.explodedFactor = Math.max(0, Math.min(1, factor));
  }

  public getExplodedFactor(): number {
    return this.explodedFactor;
  }

  public getAttachedSlots(): AttachedRenderSlotState[] {
    return Array.from(this.attached.values());
  }

  public disposeComponent(slotId: string): void {
    this.attached.delete(slotId);
  }

  public disposeAll(): void {
    this.attached.clear();
  }
}

/**
 * Modular GLB/glTF vehicle render adapter backed by the Phase 0 asset loader pipeline.
 * Retains PlaceholderShowroomAdapter as an automatic safe fallback whenever an asset
 * is pending://, missing, or fails validation — never crashing the showroom.
 */
export class GlbModularVehicleAdapter implements VehicleRenderAdapter {
  public readonly adapterKind = 'glb-modular' as const;
  private readonly loader: ModularAssetLoaderPort;
  private readonly fallback: PlaceholderShowroomAdapter;
  private readonly attached = new Map<string, AttachedRenderSlotState>();
  private viewMode: VehicleRenderViewMode = 'complete';
  private explodedFactor = 0;

  constructor(loader: ModularAssetLoaderPort, fallback?: PlaceholderShowroomAdapter) {
    this.loader = loader;
    this.fallback = fallback ?? new PlaceholderShowroomAdapter();
  }

  public async loadComponentAsset(
    component: ComponentDefinition,
  ): Promise<{ loaded: boolean; note: string }> {
    const ref = component.visualMetadata.assetRef;
    if (isPendingAssetRef(ref)) {
      return {
        loaded: false,
        note: `Asset "${ref}" is marked pending:// (not bundled yet). Procedural placeholder remains active.`,
      };
    }

    const descriptor: BaseAssetDescriptor = {
      assetId: component.id,
      version: '1.0.0',
      category: 'component',
      format: detectAssetFormat(ref) ?? 'glb',
      url: ref,
      coordinateConvention: 'iso8855',
      expectedRootNode: component.visualMetadata.mountNodeKey,
      metadata: {
        label: component.name,
        source: 'authored',
      },
    };

    try {
      const result = await this.loader.load(descriptor);
      if (!result.ok) {
        return {
          loaded: false,
          note: result.error
            ? `${result.error.code}: ${result.error.message} (placeholder retained)`
            : `Failed to load "${ref}" (placeholder retained).`,
        };
      }

      // Mark any matching attached slot as loaded
      for (const entry of this.attached.values()) {
        if (entry.componentId === component.id) {
          entry.assetLoaded = true;
          entry.diagnosticNote = result.fromCache ? 'Loaded from cache' : 'Loaded GLB asset';
        }
      }
      return {
        loaded: true,
        note: result.fromCache
          ? `Loaded "${ref}" from asset cache.`
          : `Loaded "${ref}" in ${result.durationMs.toFixed(1)} ms.`,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unexpected loader error.';
      return {
        loaded: false,
        note: `Loader error for "${ref}": ${msg} (placeholder retained).`,
      };
    }
  }

  public attachComponent(
    slotId: string,
    component: ComponentDefinition,
    worldTransform: TransformSI,
  ): void {
    this.fallback.attachComponent(slotId, component, worldTransform);
    this.attached.set(slotId, {
      slotId,
      componentId: component.id,
      assetRef: component.visualMetadata.assetRef,
      assetLoaded: false,
      visible: component.visualMetadata.defaultVisible,
      diagnosticNote: isPendingAssetRef(component.visualMetadata.assetRef)
        ? 'pending:// reference — placeholder active'
        : 'Awaiting loadComponentAsset()',
      worldTransform: {
        position: { ...worldTransform.position },
        rotation: { ...worldTransform.rotation },
      },
    });
  }

  public replaceComponent(
    slotId: string,
    component: ComponentDefinition,
    worldTransform: TransformSI,
  ): void {
    this.disposeComponent(slotId);
    this.attachComponent(slotId, component, worldTransform);
  }

  public removeComponent(slotId: string): void {
    this.disposeComponent(slotId);
  }

  public updateMaterial(slotId: string, override: RenderMaterialOverride): void {
    this.fallback.updateMaterial(slotId, override);
  }

  public updateTransform(slotId: string, worldTransform: TransformSI): void {
    this.fallback.updateTransform(slotId, worldTransform);
    const entry = this.attached.get(slotId);
    if (!entry) return;
    entry.worldTransform = {
      position: { ...worldTransform.position },
      rotation: { ...worldTransform.rotation },
    };
  }

  public setAssemblyVisibility(slotId: string, visible: boolean): void {
    this.fallback.setAssemblyVisibility(slotId, visible);
    const entry = this.attached.get(slotId);
    if (entry) entry.visible = visible;
  }

  public setViewMode(mode: VehicleRenderViewMode): void {
    this.viewMode = mode;
    this.fallback.setViewMode(mode);
  }

  public getViewMode(): VehicleRenderViewMode {
    return this.viewMode;
  }

  public setExplodedFactor(factor: number): void {
    this.explodedFactor = Math.max(0, Math.min(1, factor));
    this.fallback.setExplodedFactor(this.explodedFactor);
  }

  public getExplodedFactor(): number {
    return this.explodedFactor;
  }

  public getAttachedSlots(): AttachedRenderSlotState[] {
    return Array.from(this.attached.values());
  }

  public disposeComponent(slotId: string): void {
    this.fallback.disposeComponent(slotId);
    this.attached.delete(slotId);
  }

  public disposeAll(): void {
    this.fallback.disposeAll();
    this.attached.clear();
    this.loader.disposeAll?.();
  }
}

export interface GlbWheelPivotReport {
  readonly corner: 'FL' | 'FR' | 'RL' | 'RR';
  readonly nodeName: string | null;
  readonly found: boolean;
  readonly offsetFromExpectedM: number | null;
  readonly needsPivotCorrection: boolean;
}

export interface GlbVehicleInspectionReport {
  readonly readyForPhysicsBinding: boolean;
  readonly hasBodyMesh: boolean;
  readonly materialCount: number;
  readonly dimensionsM: { length: number; width: number; height: number } | null;
  readonly scaleWarnings: readonly string[];
  readonly orientationNote: string;
  readonly wheelPivots: readonly GlbWheelPivotReport[];
  readonly issues: readonly string[];
}

const WHEEL_NODE_ALIASES: Record<'FL' | 'FR' | 'RL' | 'RR', readonly string[]> = {
  FL: ['wheel_FL', 'Wheel_FL', 'wheel_fl', 'kx01_wheel_root_FL', 'FL_wheel'],
  FR: ['wheel_FR', 'Wheel_FR', 'wheel_fr', 'kx01_wheel_root_FR', 'FR_wheel'],
  RL: ['wheel_RL', 'Wheel_RL', 'wheel_rl', 'kx01_wheel_root_RL', 'RL_wheel'],
  RR: ['wheel_RR', 'Wheel_RR', 'wheel_rr', 'kx01_wheel_root_RR', 'RR_wheel'],
};

/**
 * Pure pre-flight inspector auditing an imported GLB/glTF vehicle scene hierarchy
 * before binding simulation snapshots. Never mutates simulation coordinates.
 */
export function inspectGlbVehicleHierarchy(
  inspection: AssetSceneInspection,
  expectedWheelPositionsBodyM: Record<
    'FL' | 'FR' | 'RL' | 'RR',
    { x: number; y: number; z: number }
  >,
  pivotToleranceM = 0.08,
): GlbVehicleInspectionReport {
  const issues: string[] = [];
  const scaleWarnings: string[] = [];

  for (const node of inspection.nodes) {
    const sx = node.scale.x;
    const sy = node.scale.y;
    const sz = node.scale.z;
    if (sx <= 0 || sy <= 0 || sz <= 0) {
      scaleWarnings.push(`Node "${node.name}" has non-positive scale (${sx}, ${sy}, ${sz}).`);
    } else if (Math.abs(sx - 1) > 0.05 || Math.abs(sy - 1) > 0.05 || Math.abs(sz - 1) > 0.05) {
      scaleWarnings.push(
        `Node "${node.name}" has non-unit scale (${sx.toFixed(3)}, ${sy.toFixed(3)}, ${sz.toFixed(3)}); verify SI metre export.`,
      );
    }
  }

  const hasBodyMesh = inspection.meshes.some((m) => m.hasGeometry && m.vertexCount > 0);
  if (!hasBodyMesh) {
    issues.push('No renderable body/chassis mesh with vertices found in vehicle asset.');
  }

  const dimensionsM = inspection.bounds
    ? {
        length: Math.abs(inspection.bounds.size.x),
        width: Math.abs(inspection.bounds.size.y),
        height: Math.abs(inspection.bounds.size.z),
      }
    : null;

  if (dimensionsM) {
    const maxDim = Math.max(dimensionsM.length, dimensionsM.width, dimensionsM.height);
    if (maxDim < 0.5 || maxDim > 20) {
      issues.push(
        `Suspicious vehicle bounding size (${dimensionsM.length.toFixed(2)}×${dimensionsM.width.toFixed(2)}×${dimensionsM.height.toFixed(2)} m). Check cm/mm vs metre units.`,
      );
    }
  }

  const corners: Array<'FL' | 'FR' | 'RL' | 'RR'> = ['FL', 'FR', 'RL', 'RR'];
  const wheelPivots: GlbWheelPivotReport[] = corners.map((corner) => {
    const aliases = WHEEL_NODE_ALIASES[corner];
    const match = inspection.nodes.find((n) => aliases.includes(n.name));
    if (!match) {
      issues.push(`Missing wheel pivot node for corner ${corner} (expected one of: ${aliases.join(', ')}).`);
      return {
        corner,
        nodeName: null,
        found: false,
        offsetFromExpectedM: null,
        needsPivotCorrection: true,
      };
    }
    const exp = expectedWheelPositionsBodyM[corner];
    const dx = match.position.x - exp.x;
    const dy = match.position.y - exp.y;
    const dz = match.position.z - exp.z;
    const dist = Math.hypot(dx, dy, dz);
    const needsCorrection = dist > pivotToleranceM;
    if (needsCorrection) {
      issues.push(
        `Wheel pivot "${match.name}" (${corner}) differs from physics mount by ${(dist * 1000).toFixed(1)} mm; adapter offset required.`,
      );
    }
    return {
      corner,
      nodeName: match.name,
      found: true,
      offsetFromExpectedM: dist,
      needsPivotCorrection: needsCorrection,
    };
  });

  const allWheelsFound = wheelPivots.every((w) => w.found);
  const readyForPhysicsBinding = hasBodyMesh && allWheelsFound && scaleWarnings.every((w) => !w.includes('non-positive'));

  return {
    readyForPhysicsBinding,
    hasBodyMesh,
    materialCount: inspection.materials.length,
    dimensionsM,
    scaleWarnings,
    orientationNote:
      'KINETRAXIS uses ISO 8855 (+X forward, +Y left, +Z up). glTF +Y-up assets require an explicit importTransform rotation at the adapter boundary.',
    wheelPivots,
    issues,
  };
}
