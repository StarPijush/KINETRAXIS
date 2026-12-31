import {
  addVec3Into,
  normalizeQuatInto,
  quatFromEulerZYX,
  vec3,
  type Quat,
  type Vec3,
} from '../dynamics/CoordinateTransforms';
import { BroadPhaseSAP } from './BroadPhaseSAP';
import {
  DEFAULT_COLLISION_SOLVER_CONFIG,
  solveContacts,
} from './CollisionContactSolver';
import {
  cloneCollisionDiagnostics,
  createEmptyCollisionDiagnostics,
  nowMs,
} from './CollisionDiagnostics';
import {
  createAABBShape,
  createCollisionBody,
  createOBBShape,
  createPlaneShape,
  createSphereShape,
  updateBodyWorldData,
} from './CollisionGeometry';
import {
  COLLISION_LAYER_GROUND,
  COLLISION_LAYER_STATIC_OBSTACLE,
  type CollisionBody,
  type CollisionDiagnosticsSnapshot,
  type CollisionPairEvent,
  type CollisionSolverConfig,
  type ContactMaterial,
  type ContactRecord,
} from './CollisionTypes';
import { DEFAULT_CONTACT_MATERIALS } from './ContactMaterials';
import { DEFAULT_CONTACT_TOLERANCE_M, runNarrowPhase } from './NarrowPhase';

export interface CollisionWorldOptions {
  solverConfig?: Partial<CollisionSolverConfig>;
  /** Gravity applied during standalone `step(dtS)` (ISO 8855 -Z downward, m/s²). Default 0. */
  gravityZMS2?: number;
  /** Tolerance (m) for narrow-phase touching classification. */
  contactToleranceM?: number;
  /** Enable per-stage timing diagnostics (never affects physics outcomes). */
  enableDiagnosticsTiming?: boolean;
}

/**
 * Deterministic rigid-body collision world orchestrating:
 *   1. World AABB / axis / inverse-inertia cache sync
 *   2. Broad-phase Sweep-and-Prune (SAP)
 *   3. Narrow-phase exact primitive contact generation (7 pairs)
 *   4. Sequential-impulse normal + Coulomb friction + bounded positional correction solver
 *
 * Pure TypeScript, zero React/Babylon.js imports, deterministic body ordering by `id`.
 */
export class CollisionWorld {
  public readonly solverConfig: CollisionSolverConfig;
  public readonly contactToleranceM: number;
  public readonly gravityZMS2: number;
  public readonly enableDiagnosticsTiming: boolean;

  private readonly broadPhase = new BroadPhaseSAP();
  private bodies: CollisionBody[] = [];
  private bodyIndexById = new Map<string, number>();
  private activeContacts: ContactRecord[] = [];
  private lastEvents: CollisionPairEvent[] = [];
  private diagnostics: CollisionDiagnosticsSnapshot;

  constructor(options: CollisionWorldOptions = {}) {
    this.solverConfig = {
      ...DEFAULT_COLLISION_SOLVER_CONFIG,
      ...options.solverConfig,
    };
    this.contactToleranceM = options.contactToleranceM ?? DEFAULT_CONTACT_TOLERANCE_M;
    this.gravityZMS2 = options.gravityZMS2 ?? 0;
    this.enableDiagnosticsTiming = options.enableDiagnosticsTiming ?? true;
    this.diagnostics = createEmptyCollisionDiagnostics(this.solverConfig.solverIterations);
  }

  public addBody(body: CollisionBody): CollisionBody {
    if (this.bodyIndexById.has(body.id)) {
      throw new RangeError(`CollisionWorld already contains a body with id '${body.id}'.`);
    }
    this.bodies.push(body);
    this.sortBodiesDeterministically();
    this.refreshBodyCounts();
    return body;
  }

  public removeBody(id: string): boolean {
    const idx = this.bodyIndexById.get(id);
    if (idx === undefined) return false;
    this.bodies.splice(idx, 1);
    this.sortBodiesDeterministically();
    this.refreshBodyCounts();
    this.activeContacts.length = 0;
    this.lastEvents.length = 0;
    return true;
  }

  public getBody(id: string): CollisionBody | undefined {
    const idx = this.bodyIndexById.get(id);
    return idx !== undefined ? this.bodies[idx] : undefined;
  }

  public getBodies(): readonly CollisionBody[] {
    return this.bodies;
  }

  public getBodyCount(): number {
    return this.bodies.length;
  }

  public getActiveContacts(): readonly ContactRecord[] {
    return this.activeContacts;
  }

  public getLastEvents(): readonly CollisionPairEvent[] {
    return this.lastEvents;
  }

  public getDiagnostics(): CollisionDiagnosticsSnapshot {
    return cloneCollisionDiagnostics(this.diagnostics);
  }

  public clear(): void {
    this.bodies.length = 0;
    this.bodyIndexById.clear();
    this.activeContacts.length = 0;
    this.lastEvents.length = 0;
    this.broadPhase.reset();
    this.diagnostics = createEmptyCollisionDiagnostics(this.solverConfig.solverIterations);
  }

  /** Clears transient contacts/events/diagnostics without removing registered bodies. */
  public resetContacts(): void {
    this.activeContacts.length = 0;
    this.lastEvents.length = 0;
    this.broadPhase.reset();
    this.diagnostics = createEmptyCollisionDiagnostics(this.solverConfig.solverIterations);
    this.refreshBodyCounts();
  }

  // ---- Convenience Static Obstacle Factories ----

  public addGroundPlane(
    id = 'ground_plane',
    heightM = 0,
    material: ContactMaterial = DEFAULT_CONTACT_MATERIALS.asphalt,
  ): CollisionBody {
    return this.addBody(
      createCollisionBody({
        id,
        mobility: 'static',
        shape: createPlaneShape(vec3(0, 0, 1), heightM),
        material,
        layer: COLLISION_LAYER_GROUND,
        tag: 'ground-plane',
      }),
    );
  }

  public addStaticBox(
    id: string,
    centerWorldM: Vec3,
    halfExtentsM: Vec3,
    material: ContactMaterial = DEFAULT_CONTACT_MATERIALS.concrete,
    tag = 'static-box',
  ): CollisionBody {
    return this.addBody(
      createCollisionBody({
        id,
        mobility: 'static',
        shape: createAABBShape(halfExtentsM),
        positionWorldM: centerWorldM,
        material,
        layer: COLLISION_LAYER_STATIC_OBSTACLE,
        tag,
      }),
    );
  }

  public addStaticOBB(
    id: string,
    centerWorldM: Vec3,
    halfExtentsM: Vec3,
    orientation: Quat,
    material: ContactMaterial = DEFAULT_CONTACT_MATERIALS.concrete,
    tag = 'static-obb',
  ): CollisionBody {
    return this.addBody(
      createCollisionBody({
        id,
        mobility: 'static',
        shape: createOBBShape(halfExtentsM),
        positionWorldM: centerWorldM,
        orientation,
        material,
        layer: COLLISION_LAYER_STATIC_OBSTACLE,
        tag,
      }),
    );
  }

  public addStaticSphere(
    id: string,
    centerWorldM: Vec3,
    radiusM: number,
    material: ContactMaterial = DEFAULT_CONTACT_MATERIALS.metal,
    tag = 'static-sphere',
  ): CollisionBody {
    return this.addBody(
      createCollisionBody({
        id,
        mobility: 'static',
        shape: createSphereShape(radiusM),
        positionWorldM: centerWorldM,
        material,
        layer: COLLISION_LAYER_STATIC_OBSTACLE,
        tag,
      }),
    );
  }

  /**
   * Populates a standard deterministic static obstacle layout for vehicle impact testing
   * (does NOT collide with flat-ground normal ride height).
   */
  public setupDefaultObstacleTestRange(): void {
    // 1. Concrete retaining wall ahead along +X
    this.addStaticBox(
      'obs_front_wall',
      vec3(28, 0, 1.25),
      vec3(0.5, 6.0, 1.25),
      DEFAULT_CONTACT_MATERIALS.concrete,
      'wall',
    );
    // 2. Stationary wooden crate offset left (+Y)
    this.addStaticBox(
      'obs_crate_left',
      vec3(16, 4.5, 0.75),
      vec3(0.75, 0.75, 0.75),
      DEFAULT_CONTACT_MATERIALS.wood,
      'box',
    );
    // 3. Heavy metal bollard sphere offset right (-Y)
    this.addStaticSphere(
      'obs_bollard_right',
      vec3(16, -4.5, 0.8),
      0.8,
      DEFAULT_CONTACT_MATERIALS.metal,
      'sphere',
    );
    // 4. Angled concrete barrier OBB (yawed 35 deg around +Z)
    this.addStaticOBB(
      'obs_angled_barrier',
      vec3(22, -8, 0.9),
      vec3(0.4, 3.0, 0.9),
      quatFromEulerZYX(0, 0, (35 * Math.PI) / 180),
      DEFAULT_CONTACT_MATERIALS.concrete,
      'angled-obb',
    );
  }

  /**
   * Standalone fixed-timestep step: integrates dynamic body kinematics (optional gravity),
   * then runs full broad-phase -> narrow-phase -> impulse solver pipeline.
   */
  public step(dtS: number): Set<number> {
    if (!Number.isFinite(dtS) || dtS <= 0) {
      return new Set<number>();
    }

    for (let i = 0; i < this.bodies.length; i += 1) {
      const b = this.bodies[i];
      if (b.mobility !== 'dynamic') continue;

      if (this.gravityZMS2 !== 0) {
        b.linearVelocityWorldMS.z -= this.gravityZMS2 * dtS;
      }

      // Semi-implicit Euler position + quaternion orientation integration
      b.positionWorldM.x += b.linearVelocityWorldMS.x * dtS;
      b.positionWorldM.y += b.linearVelocityWorldMS.y * dtS;
      b.positionWorldM.z += b.linearVelocityWorldMS.z * dtS;

      const wx = b.angularVelocityWorldRadS.x;
      const wy = b.angularVelocityWorldRadS.y;
      const wz = b.angularVelocityWorldRadS.z;
      if (wx !== 0 || wy !== 0 || wz !== 0) {
        const q = b.orientation;
        const halfDt = 0.5 * dtS;
        const dqX = halfDt * (wx * q.w + wy * q.z - wz * q.y);
        const dqY = halfDt * (wy * q.w + wz * q.x - wx * q.z);
        const dqZ = halfDt * (wz * q.w + wx * q.y - wy * q.x);
        const dqW = halfDt * (-wx * q.x - wy * q.y - wz * q.z);
        q.x += dqX;
        q.y += dqY;
        q.z += dqZ;
        q.w += dqW;
        normalizeQuatInto(q, q);
      }
    }

    return this.stepCollisionOnly();
  }

  /**
   * Runs collision detection + impulse response WITHOUT integrating positions/velocities.
   * Used when an external physics system (e.g. VehicleDynamicsSystem) owns integration.
   */
  public stepCollisionOnly(): Set<number> {
    const tStart = this.enableDiagnosticsTiming ? nowMs() : 0;
    const count = this.bodies.length;

    if (count < 2) {
      this.activeContacts.length = 0;
      this.lastEvents.length = 0;
      this.diagnostics.broadPhaseCandidates = 0;
      this.diagnostics.narrowPhaseTests = 0;
      this.diagnostics.activeContacts = 0;
      this.diagnostics.maxPenetrationM = 0;
      this.diagnostics.lastNormalImpulseNS = 0;
      this.diagnostics.lastFrictionImpulseNS = 0;
      this.diagnostics.broadPhaseTimeMs = 0;
      this.diagnostics.narrowPhaseTimeMs = 0;
      this.diagnostics.solverTimeMs = 0;
      this.diagnostics.totalTimeMs = this.enableDiagnosticsTiming ? nowMs() - tStart : 0;
      return new Set<number>();
    }

    // 1. Update world-space caches (AABBs, OBB axes, rotated world inverse inertia)
    for (let i = 0; i < count; i += 1) {
      updateBodyWorldData(this.bodies[i]);
    }

    // 2. Broad-phase SAP
    const tBroadStart = this.enableDiagnosticsTiming ? nowMs() : 0;
    const candidates = this.broadPhase.computeCandidates(this.bodies);
    const broadTimeMs = this.enableDiagnosticsTiming ? nowMs() - tBroadStart : 0;

    // 3. Narrow-phase contact generation
    const tNarrowStart = this.enableDiagnosticsTiming ? nowMs() : 0;
    const narrowResult = runNarrowPhase(this.bodies, candidates, this.activeContacts, {
      toleranceM: this.contactToleranceM,
      deepPenetrationThresholdM: this.solverConfig.deepPenetrationThresholdM,
    });
    const narrowTimeMs = this.enableDiagnosticsTiming ? nowMs() - tNarrowStart : 0;

    // 4. Impulse + friction + bounded positional correction solver
    const tSolveStart = this.enableDiagnosticsTiming ? nowMs() : 0;
    const solveResult = solveContacts(this.bodies, this.activeContacts, this.solverConfig);
    const solveTimeMs = this.enableDiagnosticsTiming ? nowMs() - tSolveStart : 0;

    // Sync world caches for any body adjusted by positional correction
    for (const idx of solveResult.touchedBodyIndices) {
      const b = this.bodies[idx];
      if (b) updateBodyWorldData(b);
    }

    // 5. Record read-only collision events & diagnostics
    this.lastEvents.length = 0;
    let maxPen = 0;
    for (let i = 0; i < this.activeContacts.length; i += 1) {
      const c = this.activeContacts[i];
      if (c.penetrationM > maxPen) maxPen = c.penetrationM;
      this.lastEvents.push({
        bodyAId: c.bodyAId,
        bodyBId: c.bodyBId,
        pointWorldM: addVec3Into(vec3(), c.pointWorldM, vec3(0, 0, 0)),
        normalWorld: { x: c.normalWorld.x, y: c.normalWorld.y, z: c.normalWorld.z },
        penetrationM: c.penetrationM,
        normalImpulseNS: c.normalImpulseNS,
        frictionImpulseNS: c.frictionImpulseNS,
      });
    }

    this.diagnostics.broadPhaseCandidates = candidates.length;
    this.diagnostics.narrowPhaseTests = narrowResult.testsRun;
    this.diagnostics.activeContacts = this.activeContacts.length;
    this.diagnostics.contactGenerationFailures += narrowResult.contactGenerationFailures;
    this.diagnostics.maxPenetrationM = maxPen;
    if (maxPen > this.diagnostics.maxObservedPenetrationM) {
      this.diagnostics.maxObservedPenetrationM = maxPen;
    }
    this.diagnostics.lastNormalImpulseNS = solveResult.totalNormalImpulseNS;
    this.diagnostics.lastFrictionImpulseNS = solveResult.totalFrictionImpulseNS;
    this.diagnostics.solverIterations = this.solverConfig.solverIterations;
    this.diagnostics.broadPhaseTimeMs = broadTimeMs;
    this.diagnostics.narrowPhaseTimeMs = narrowTimeMs;
    this.diagnostics.solverTimeMs = solveTimeMs;
    this.diagnostics.totalTimeMs = this.enableDiagnosticsTiming ? nowMs() - tStart : 0;

    return solveResult.touchedBodyIndices;
  }

  private sortBodiesDeterministically(): void {
    this.bodies.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    this.bodyIndexById.clear();
    for (let i = 0; i < this.bodies.length; i += 1) {
      this.bodyIndexById.set(this.bodies[i].id, i);
    }
  }

  private refreshBodyCounts(): void {
    let staticCount = 0;
    let dynamicCount = 0;
    for (let i = 0; i < this.bodies.length; i += 1) {
      if (this.bodies[i].mobility === 'static') {
        staticCount += 1;
      } else {
        dynamicCount += 1;
      }
    }
    this.diagnostics.totalBodies = this.bodies.length;
    this.diagnostics.staticBodies = staticCount;
    this.diagnostics.dynamicBodies = dynamicCount;
  }
}
