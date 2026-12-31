import {
  Color3,
  Mesh,
  MeshBuilder,
  StandardMaterial,
  type Scene,
} from '@babylonjs/core';
import type {
  ComponentConditionState,
  DamageSnapshot,
} from '../../simulation/damage/DamageTypes';
import { isoToBabylonPositionInto, type Vec3Like } from './CoordinateMapping';

/**
 * Developer-only, strictly read-only Babylon.js damage visualization adapter (Phase 5.4.6).
 *
 * Reads authoritative `DamageSnapshot` objects emitted by `VehicleDamageSystem`.
 * Never computes, modifies, or owns damage state.
 */
export class DamageVisualizer {
  private readonly scene: Scene;
  private componentMeshes = new Map<string, Mesh>();
  private detachedMeshes = new Map<string, Mesh>();
  private materials = new Map<ComponentConditionState, StandardMaterial>();
  private readonly scratchPos: Vec3Like = { x: 0, y: 0, z: 0 };
  private visible = false;

  constructor(scene: Scene) {
    this.scene = scene;
  }

  public setVisible(visible: boolean): void {
    this.visible = visible;
    for (const m of this.componentMeshes.values()) m.setEnabled(visible);
    for (const m of this.detachedMeshes.values()) m.setEnabled(visible);
  }

  public isVisible(): boolean {
    return this.visible;
  }

  public updateFromSnapshot(
    snapshot: DamageSnapshot,
    vehicleWorldOffsetIso: Vec3Like = { x: 0, y: 0, z: 0 },
  ): void {
    this.ensureMaterials();

    // Update attached/damaged/failed component markers relative to vehicle world origin
    for (let i = 0; i < snapshot.components.length; i += 1) {
      const c = snapshot.components[i];
      if (c.condition === 'detached') {
        const existing = this.componentMeshes.get(c.id);
        if (existing) existing.setEnabled(false);
        continue;
      }

      let mesh = this.componentMeshes.get(c.id);
      if (!mesh) {
        mesh = MeshBuilder.CreateSphere(
          `dmg_comp_${c.id}`,
          { diameter: c.category === 'chassis' ? 0.14 : 0.09, segments: 6 },
          this.scene,
        );
        mesh.isPickable = false;
        this.componentMeshes.set(c.id, mesh);
      }

      mesh.material = this.materials.get(c.condition) ?? null;
      isoToBabylonPositionInto(
        {
          x: c.localPositionM.x + vehicleWorldOffsetIso.x,
          y: c.localPositionM.y + vehicleWorldOffsetIso.y,
          z: c.localPositionM.z + vehicleWorldOffsetIso.z,
        },
        this.scratchPos,
      );
      mesh.position.set(this.scratchPos.x, this.scratchPos.y, this.scratchPos.z);
      mesh.setEnabled(this.visible);
    }

    // Update detached rigid-body proxies at their authoritative world transforms
    const activeDetached = new Set<string>();
    for (let i = 0; i < snapshot.detachedBodies.length; i += 1) {
      const d = snapshot.detachedBodies[i];
      activeDetached.add(d.componentId);
      let mesh = this.detachedMeshes.get(d.componentId);
      if (!mesh) {
        mesh = MeshBuilder.CreateSphere(
          `dmg_detached_${d.componentId}`,
          { diameter: d.radiusM * 2, segments: 10 },
          this.scene,
        );
        mesh.material = this.materials.get('detached') ?? null;
        mesh.isPickable = false;
        this.detachedMeshes.set(d.componentId, mesh);
      }
      isoToBabylonPositionInto(d.positionWorldM, this.scratchPos);
      mesh.position.set(this.scratchPos.x, this.scratchPos.y, this.scratchPos.z);
      mesh.setEnabled(this.visible);
    }

    for (const [id, mesh] of this.detachedMeshes.entries()) {
      if (!activeDetached.has(id)) {
        mesh.dispose();
        this.detachedMeshes.delete(id);
      }
    }
  }

  public dispose(): void {
    for (const m of this.componentMeshes.values()) m.dispose();
    this.componentMeshes.clear();
    for (const m of this.detachedMeshes.values()) m.dispose();
    this.detachedMeshes.clear();
    for (const mat of this.materials.values()) mat.dispose();
    this.materials.clear();
  }

  private ensureMaterials(): void {
    if (this.materials.size > 0) return;
    const palette: Record<ComponentConditionState, [number, number, number]> = {
      healthy: [0.16, 0.85, 0.45],
      worn: [0.95, 0.85, 0.2],
      damaged: [0.98, 0.52, 0.12],
      critical: [0.95, 0.18, 0.18],
      failed: [0.45, 0.05, 0.05],
      detached: [0.78, 0.92, 1.0],
    };
    for (const [state, rgb] of Object.entries(palette) as Array<
      [ComponentConditionState, [number, number, number]]
    >) {
      const mat = new StandardMaterial(`dmg_mat_${state}`, this.scene);
      mat.emissiveColor = new Color3(rgb[0], rgb[1], rgb[2]);
      mat.disableLighting = true;
      this.materials.set(state, mat);
    }
  }
}
