import { Color4, Mesh, MeshBuilder, StandardMaterial, Color3, Vector3, type Scene, type LinesMesh } from '@babylonjs/core';
import type { StructuralSnapshot } from '../../simulation/structural/StructuralTypes';
import { isoToBabylonPositionInto, type Vec3Like } from './CoordinateMapping';

/**
 * Developer-only Babylon.js structural visualization adapter.
 *
 * Strictly read-only: reads authoritative `StructuralSnapshot` produced by the
 * simulation domain (`src/simulation/structural/`). Never runs physics or modifies
 * structural positions/strains inside rendering.
 *
 * Displays:
 * - Rest-pose wireframe (muted slate lines)
 * - Deformed structural beams color-coded by strain / yield / broken state
 * - Structural node markers (fixed vs dynamic)
 */
export class StructuralVisualizer {
  private readonly scene: Scene;
  private restLinesMesh: LinesMesh | null = null;
  private beamLinesMesh: LinesMesh | null = null;
  private nodeMeshes: Mesh[] = [];
  private dynamicNodeMat: StandardMaterial | null = null;
  private fixedNodeMat: StandardMaterial | null = null;
  private readonly scratchA: Vec3Like = { x: 0, y: 0, z: 0 };
  private readonly scratchB: Vec3Like = { x: 0, y: 0, z: 0 };
  private visible = false;

  constructor(scene: Scene) {
    this.scene = scene;
  }

  public setVisible(visible: boolean): void {
    this.visible = visible;
    if (this.restLinesMesh) this.restLinesMesh.setEnabled(visible);
    if (this.beamLinesMesh) this.beamLinesMesh.setEnabled(visible);
    for (let i = 0; i < this.nodeMeshes.length; i += 1) {
      this.nodeMeshes[i].setEnabled(visible);
    }
  }

  public isVisible(): boolean {
    return this.visible;
  }

  /** Updates Babylon.js debug meshes directly from an authoritative `StructuralSnapshot`. */
  public updateFromSnapshot(snapshot: StructuralSnapshot, worldOffsetIso: Vec3Like = { x: 0, y: 0, z: 0 }): void {
    if (!this.dynamicNodeMat) {
      this.dynamicNodeMat = new StandardMaterial('struct_node_dyn_mat', this.scene);
      this.dynamicNodeMat.emissiveColor = new Color3(0.22, 0.74, 0.97);
      this.dynamicNodeMat.disableLighting = true;
    }
    if (!this.fixedNodeMat) {
      this.fixedNodeMat = new StandardMaterial('struct_node_fix_mat', this.scene);
      this.fixedNodeMat.emissiveColor = new Color3(0.98, 0.75, 0.14);
      this.fixedNodeMat.disableLighting = true;
    }

    const nCount = snapshot.nodes.length;
    if (this.nodeMeshes.length !== nCount) {
      this.disposeNodes();
      for (let i = 0; i < nCount; i += 1) {
        const node = snapshot.nodes[i];
        const m = MeshBuilder.CreateSphere(
          `struct_node_${node.id}`,
          { diameter: node.isFixed ? 0.08 : 0.06, segments: 6 },
          this.scene,
        );
        m.material = node.isFixed ? this.fixedNodeMat : this.dynamicNodeMat;
        m.isPickable = false;
        m.setEnabled(this.visible);
        this.nodeMeshes.push(m);
      }
    }

    // Update node transforms from authoritative ISO 8855 positions
    for (let i = 0; i < nCount; i += 1) {
      const n = snapshot.nodes[i];
      isoToBabylonPositionInto(
        {
          x: n.position.x + worldOffsetIso.x,
          y: n.position.y + worldOffsetIso.y,
          z: n.position.z + worldOffsetIso.z,
        },
        this.scratchA,
      );
      this.nodeMeshes[i].position.set(this.scratchA.x, this.scratchA.y, this.scratchA.z);
    }

    // Build rest-pose lines once
    if (!this.restLinesMesh && snapshot.beams.length > 0) {
      const restLines: Vector3[][] = [];
      for (let i = 0; i < snapshot.beams.length; i += 1) {
        const b = snapshot.beams[i];
        const nA = snapshot.nodes[b.nodeAIndex];
        const nB = snapshot.nodes[b.nodeBIndex];
        isoToBabylonPositionInto(
          {
            x: nA.restPosition.x + worldOffsetIso.x,
            y: nA.restPosition.y + worldOffsetIso.y,
            z: nA.restPosition.z + worldOffsetIso.z,
          },
          this.scratchA,
        );
        isoToBabylonPositionInto(
          {
            x: nB.restPosition.x + worldOffsetIso.x,
            y: nB.restPosition.y + worldOffsetIso.y,
            z: nB.restPosition.z + worldOffsetIso.z,
          },
          this.scratchB,
        );
        restLines.push([
          new Vector3(this.scratchA.x, this.scratchA.y, this.scratchA.z),
          new Vector3(this.scratchB.x, this.scratchB.y, this.scratchB.z),
        ]);
      }
      this.restLinesMesh = MeshBuilder.CreateLineSystem(
        'struct_rest_lines',
        { lines: restLines },
        this.scene,
      );
      this.restLinesMesh.color = new Color3(0.38, 0.44, 0.52);
      this.restLinesMesh.alpha = 0.35;
      this.restLinesMesh.isPickable = false;
      this.restLinesMesh.setEnabled(this.visible);
    }

    // Rebuild deformed strain-colored beam line system cleanly from snapshot
    if (this.beamLinesMesh) {
      this.beamLinesMesh.dispose();
      this.beamLinesMesh = null;
    }
    if (snapshot.beams.length > 0) {
      const lines: Vector3[][] = [];
      const colors: Color4[][] = [];
      for (let i = 0; i < snapshot.beams.length; i += 1) {
        const b = snapshot.beams[i];
        const nA = snapshot.nodes[b.nodeAIndex];
        const nB = snapshot.nodes[b.nodeBIndex];
        isoToBabylonPositionInto(
          {
            x: nA.position.x + worldOffsetIso.x,
            y: nA.position.y + worldOffsetIso.y,
            z: nA.position.z + worldOffsetIso.z,
          },
          this.scratchA,
        );
        isoToBabylonPositionInto(
          {
            x: nB.position.x + worldOffsetIso.x,
            y: nB.position.y + worldOffsetIso.y,
            z: nB.position.z + worldOffsetIso.z,
          },
          this.scratchB,
        );
        lines.push([
          new Vector3(this.scratchA.x, this.scratchA.y, this.scratchA.z),
          new Vector3(this.scratchB.x, this.scratchB.y, this.scratchB.z),
        ]);

        const c = colorForBeam(b.state, b.strain, b.plasticStrain);
        colors.push([c, c]);
      }
      this.beamLinesMesh = MeshBuilder.CreateLineSystem(
        'struct_deformed_lines',
        { lines, colors },
        this.scene,
      );
      this.beamLinesMesh.isPickable = false;
      this.beamLinesMesh.setEnabled(this.visible);
    }

    // Phase 5.3: Render live suspension mounting-point markers & rest->current displacement vectors
    if (this.mountLinesMesh) {
      this.mountLinesMesh.dispose();
      this.mountLinesMesh = null;
    }
    const mounts = snapshot.mountPoints ?? [];
    if (mounts.length > 0) {
      if (!this.mountNodeMat) {
        this.mountNodeMat = new StandardMaterial('struct_mount_mat', this.scene);
        this.mountNodeMat.emissiveColor = new Color3(0.95, 0.35, 0.95);
        this.mountNodeMat.disableLighting = true;
      }
      if (this.mountMeshes.length !== mounts.length) {
        for (const m of this.mountMeshes) m.dispose();
        this.mountMeshes = mounts.map((mp) => {
          const s = MeshBuilder.CreateSphere(
            `struct_mount_${mp.corner}`,
            { diameter: 0.12, segments: 8 },
            this.scene,
          );
          s.material = this.mountNodeMat;
          s.isPickable = false;
          s.setEnabled(this.visible);
          return s;
        });
      }
      const mLines: Vector3[][] = [];
      for (let i = 0; i < mounts.length; i += 1) {
        const mp = mounts[i];
        isoToBabylonPositionInto(
          {
            x: mp.restPosition.x + worldOffsetIso.x,
            y: mp.restPosition.y + worldOffsetIso.y,
            z: mp.restPosition.z + worldOffsetIso.z,
          },
          this.scratchA,
        );
        isoToBabylonPositionInto(
          {
            x: mp.currentPosition.x + worldOffsetIso.x,
            y: mp.currentPosition.y + worldOffsetIso.y,
            z: mp.currentPosition.z + worldOffsetIso.z,
          },
          this.scratchB,
        );
        this.mountMeshes[i].position.set(this.scratchB.x, this.scratchB.y, this.scratchB.z);
        mLines.push([
          new Vector3(this.scratchA.x, this.scratchA.y, this.scratchA.z),
          new Vector3(this.scratchB.x, this.scratchB.y, this.scratchB.z),
        ]);
      }
      this.mountLinesMesh = MeshBuilder.CreateLineSystem(
        'struct_mount_offsets',
        { lines: mLines },
        this.scene,
      );
      this.mountLinesMesh.color = new Color3(0.95, 0.35, 0.95);
      this.mountLinesMesh.isPickable = false;
      this.mountLinesMesh.setEnabled(this.visible);
    }
  }

  private mountMeshes: Mesh[] = [];
  private mountLinesMesh: LinesMesh | null = null;
  private mountNodeMat: StandardMaterial | null = null;

  private disposeNodes(): void {
    for (let i = 0; i < this.nodeMeshes.length; i += 1) {
      this.nodeMeshes[i].dispose();
    }
    this.nodeMeshes.length = 0;
  }

  public dispose(): void {
    if (this.restLinesMesh) {
      this.restLinesMesh.dispose();
      this.restLinesMesh = null;
    }
    if (this.beamLinesMesh) {
      this.beamLinesMesh.dispose();
      this.beamLinesMesh = null;
    }
    if (this.mountLinesMesh) {
      this.mountLinesMesh.dispose();
      this.mountLinesMesh = null;
    }
    for (const m of this.mountMeshes) m.dispose();
    this.mountMeshes.length = 0;
    this.disposeNodes();
    if (this.dynamicNodeMat) {
      this.dynamicNodeMat.dispose();
      this.dynamicNodeMat = null;
    }
    if (this.fixedNodeMat) {
      this.fixedNodeMat.dispose();
      this.fixedNodeMat = null;
    }
    if (this.mountNodeMat) {
      this.mountNodeMat.dispose();
      this.mountNodeMat = null;
    }
  }
}

function colorForBeam(state: string, strain: number, plasticStrain = 0): Color4 {
  if (state === 'broken') return new Color4(0.35, 0.08, 0.08, 0.25);
  if (Math.abs(plasticStrain) > 1e-4) return new Color4(0.95, 0.25, 0.85, 1); // Permanent plastic yield
  if (state === 'yield_tension') return new Color4(1.0, 0.22, 0.18, 1);
  if (state === 'yield_compression') return new Color4(1.0, 0.55, 0.1, 1);
  const t = Math.min(1, Math.abs(strain) / 0.04);
  if (strain >= 0) {
    return new Color4(0.15 + 0.85 * t, 0.85 - 0.35 * t, 0.55 - 0.45 * t, 1);
  }
  return new Color4(0.15 + 0.75 * t, 0.75 - 0.5 * t, 0.95 - 0.4 * t, 1);
}
