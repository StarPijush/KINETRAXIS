import type { CollisionPairEvent } from '../collision/CollisionTypes';
import {
  bodyPointToWorldInto,
  bodyToWorldDirInto,
  crossVec3Into,
  vec3,
  worldPointToBodyInto,
  worldToBodyDirInto,
  type Quat,
  type Vec3,
} from '../dynamics/CoordinateTransforms';
import type { RigidBodyState } from '../dynamics/RigidBody';
import type { StructuralSolver } from './StructuralSolver';
import type { StructuralSimulationMode } from './StructuralTypes';

/**
 * Controlled bridge between KINETRAXIS's authoritative rigid-body state,
 * `CollisionWorld` events, and the Phase 5.2 XPBD `StructuralSolver`.
 *
 * Ownership contract:
 * - Default production mode is strictly `'rigid_body'`: existing driving physics
 *   remain 100% untouched.
 * - `'structural_prototype'`: standalone structural solver owns node positions.
 * - `'hybrid_test'`: rigid-body pose supplies the reference frame while collision
 *   impulses are mapped into local structural nodes with inverse-distance weighting
 *   (conserving total linear momentum and avoiding duplicate ground reaction forces).
 */
export class StructuralRigidBodyBridge {
  public mode: StructuralSimulationMode;
  public readonly solver: StructuralSolver;
  private referencePositionWorldM: Vec3 = vec3();
  private referenceOrientation: Quat = { x: 0, y: 0, z: 0, w: 1 };
  private lastTransferTimeMs = 0;

  // Scratch vectors to avoid tick allocation
  private readonly scratchLocal = vec3();
  private readonly scratchWorld = vec3();
  private readonly scratchTorque = vec3();

  constructor(
    solver: StructuralSolver,
    initialMode: StructuralSimulationMode = 'rigid_body',
  ) {
    this.solver = solver;
    this.mode = initialMode;
  }

  public setMode(mode: StructuralSimulationMode): void {
    this.mode = mode;
  }

  public getReferenceTransform(): { positionWorldM: Vec3; orientation: Quat } {
    return {
      positionWorldM: { ...this.referencePositionWorldM },
      orientation: { ...this.referenceOrientation },
    };
  }

  /** Initializes reference frame and places all structural nodes at their world-transformed rest positions. */
  public initializeFromRigidBody(body: RigidBodyState): void {
    this.syncReferenceTransformFromRigidBody(body);
    this.solver.reset();
    const g = this.solver.graph;
    for (let i = 0; i < g.nodeCount; i += 1) {
      const o = i * 3;
      this.scratchLocal.x = g.restPos[o];
      this.scratchLocal.y = g.restPos[o + 1];
      this.scratchLocal.z = g.restPos[o + 2];
      // Nodes operate strictly in chassis-local ISO 8855 coordinates in hybrid_test mode
      // while referencePositionWorldM/orientation define the exact local->world transform.
      g.pos[o] = this.scratchLocal.x;
      g.pos[o + 1] = this.scratchLocal.y;
      g.pos[o + 2] = this.scratchLocal.z;
      g.prevPos[o] = this.scratchLocal.x;
      g.prevPos[o + 1] = this.scratchLocal.y;
      g.prevPos[o + 2] = this.scratchLocal.z;
      g.vel[o] = 0;
      g.vel[o + 1] = 0;
      g.vel[o + 2] = 0;
    }
    this.solver.rebaselineEnergy();
  }

  public syncReferenceTransformFromRigidBody(body: RigidBodyState): void {
    this.referencePositionWorldM.x = body.positionWorldM.x;
    this.referencePositionWorldM.y = body.positionWorldM.y;
    this.referencePositionWorldM.z = body.positionWorldM.z;
    this.referenceOrientation.x = body.orientation.x;
    this.referenceOrientation.y = body.orientation.y;
    this.referenceOrientation.z = body.orientation.z;
    this.referenceOrientation.w = body.orientation.w;
  }

  /** Converts a local structural node position (ISO 8855 chassis frame) into world space. */
  public nodeLocalToWorld(localPos: Vec3): Vec3 {
    return bodyPointToWorldInto(
      vec3(),
      this.referencePositionWorldM,
      this.referenceOrientation,
      localPos,
    );
  }

  /** Converts a world-space point into the structural chassis local frame (ISO 8855). */
  public worldPointToNodeLocal(worldPos: Vec3): Vec3 {
    return worldPointToBodyInto(
      vec3(),
      this.referencePositionWorldM,
      this.referenceOrientation,
      worldPos,
    );
  }

  /**
   * Distributes a world-space point impulse (N·s) applied at `worldPointM` across
   * the `k` nearest dynamic structural nodes using normalized inverse-distance weights.
   *
   * Returns exact transferred impulse sum and torque contribution about the reference CoM
   * so tests can assert momentum conservation and zero duplicate impulse application.
   */
  public transferWorldImpulse(
    worldPointM: Vec3,
    worldImpulseNS: Vec3,
    maxAffectedNodes = 4,
    falloffRadiusM = 1.25,
  ): { transferredImpulseLocalNS: Vec3; torqueAboutComLocalNm: Vec3; affectedNodeCount: number } {
    const localPoint = worldPointToBodyInto(
      this.scratchLocal,
      this.referencePositionWorldM,
      this.referenceOrientation,
      worldPointM,
    );
    const localImpulse = worldToBodyDirInto(
      this.scratchWorld,
      this.referenceOrientation,
      worldImpulseNS,
    );

    const g = this.solver.graph;
    const candidates: Array<{ idx: number; dist: number; weight: number }> = [];
    for (let i = 0; i < g.nodeCount; i += 1) {
      if (g.isFixed[i]) continue;
      const o = i * 3;
      const dx = g.pos[o] - localPoint.x;
      const dy = g.pos[o + 1] - localPoint.y;
      const dz = g.pos[o + 2] - localPoint.z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (dist <= falloffRadiusM) {
        const w = 1 / Math.max(0.05, dist);
        candidates.push({ idx: i, dist, weight: w });
      }
    }

    // Fallback to nearest dynamic node if point falls outside falloff radius
    if (candidates.length === 0) {
      let bestIdx = -1;
      let bestDist = Infinity;
      for (let i = 0; i < g.nodeCount; i += 1) {
        if (g.isFixed[i]) continue;
        const o = i * 3;
        const dx = g.pos[o] - localPoint.x;
        const dy = g.pos[o + 1] - localPoint.y;
        const dz = g.pos[o + 2] - localPoint.z;
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = i;
        }
      }
      if (bestIdx >= 0) {
        candidates.push({ idx: bestIdx, dist: bestDist, weight: 1 });
      }
    }

    // Sort deterministically by distance then node index
    candidates.sort((a, b) => (a.dist !== b.dist ? a.dist - b.dist : a.idx - b.idx));
    const selected = candidates.slice(0, Math.max(1, maxAffectedNodes));

    let weightSum = 0;
    for (let i = 0; i < selected.length; i += 1) weightSum += selected[i].weight;
    if (weightSum <= 1e-12 || selected.length === 0) {
      return {
        transferredImpulseLocalNS: vec3(),
        torqueAboutComLocalNm: vec3(),
        affectedNodeCount: 0,
      };
    }

    const totalImp = vec3();
    for (let i = 0; i < selected.length; i += 1) {
      const share = selected[i].weight / weightSum;
      const nodeImp = vec3(
        localImpulse.x * share,
        localImpulse.y * share,
        localImpulse.z * share,
      );
      this.solver.applyNodeImpulse(selected[i].idx, nodeImp);
      totalImp.x += nodeImp.x;
      totalImp.y += nodeImp.y;
      totalImp.z += nodeImp.z;
    }

    crossVec3Into(this.scratchTorque, localPoint, totalImp);
    return {
      transferredImpulseLocalNS: totalImp,
      torqueAboutComLocalNm: { ...this.scratchTorque },
      affectedNodeCount: selected.length,
    };
  }

  /**
   * Transfers Phase 5.1 collision impulse events targeting `vehicleBodyId` into the
   * structural model using the exact A->B normal sign convention.
   *
   * Ground plane events are explicitly ignored to avoid duplicating normal 4-wheel
   * road suspension reactions.
   */
  public transferCollisionEvents(
    events: readonly CollisionPairEvent[],
    vehicleBodyId: string,
    ignoreGroundPlaneId = 'ground_plane',
  ): number {
    let transferredCount = 0;
    for (let i = 0; i < events.length; i += 1) {
      const e = events[i];
      if (e.normalImpulseNS <= 0) continue;
      if (e.bodyAId === ignoreGroundPlaneId || e.bodyBId === ignoreGroundPlaneId) continue;

      let sign = 0;
      if (e.bodyAId === vehicleBodyId) {
        sign = -1; // Normal points A -> B, so A receives -J * n
      } else if (e.bodyBId === vehicleBodyId) {
        sign = 1; // B receives +J * n
      } else {
        continue;
      }

      const worldImp = vec3(
        e.normalWorld.x * e.normalImpulseNS * sign,
        e.normalWorld.y * e.normalImpulseNS * sign,
        e.normalWorld.z * e.normalImpulseNS * sign,
      );
      this.transferWorldImpulse(e.pointWorldM, worldImp);
      transferredCount += 1;
    }
    return transferredCount;
  }

  /** Returns clamped chassis-local mounting-point offsets `[FL, FR, RL, RR]` when in hybrid_test mode. */
  public getMountOffsetsBodyM(): readonly [Vec3, Vec3, Vec3, Vec3] | undefined {
    if (this.mode !== 'hybrid_test') return undefined;
    return this.solver.computeMountOffsets();
  }

  /**
   * Advances the bridge for one fixed timestep according to `this.mode`:
   * - `'rigid_body'`: no-op (existing vehicle physics completely untouched).
   * - `'structural_prototype'`: steps standalone structural solver.
   * - `'hybrid_test'`: syncs reference transform from rigid body, transfers any
   *   collision impulses, and steps structural chassis in local frame.
   */
  public step(
    dtS: number,
    rigidBody?: RigidBodyState,
    collisionEvents?: readonly CollisionPairEvent[],
    vehicleBodyId?: string,
  ): void {
    if (this.mode === 'rigid_body') {
      this.lastTransferTimeMs = 0;
      return;
    }
    const t0 = typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
    if (this.mode === 'hybrid_test' && rigidBody) {
      this.syncReferenceTransformFromRigidBody(rigidBody);
      if (collisionEvents && vehicleBodyId) {
        this.transferCollisionEvents(collisionEvents, vehicleBodyId);
      }
    }
    const t1 = typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
    this.lastTransferTimeMs = t1 - t0;
    this.solver.step(dtS);
  }

  /** Computes the structural model's current center of mass transformed into world space. */
  public computeWorldCenterOfMass(): Vec3 {
    const localCom = this.solver.graph.computeCenterOfMass(false);
    return bodyPointToWorldInto(
      vec3(),
      this.referencePositionWorldM,
      this.referenceOrientation,
      localCom,
    );
  }

  /** Transforms a local structural vector into world space using the reference orientation. */
  public localDirToWorld(localDir: Vec3): Vec3 {
    return bodyToWorldDirInto(vec3(), this.referenceOrientation, localDir);
  }

  public getLastTransferTimeMs(): number {
    return this.lastTransferTimeMs;
  }
}
