import type { Mat3, Quat, Vec3 } from '../dynamics/CoordinateTransforms';

/**
 * Collision system coordinate & normal convention (ISO 8855, SI units):
 * - +X forward, +Y left, +Z up
 * - Distances in meters (m), mass in kg, time in s, impulse in N·s.
 * - Contact normal `normal` ALWAYS points from Body A toward Body B (A -> B).
 * - Penetration depth `penetrationM` is >= 0 when overlapping or touching.
 */

export type CollisionShapeType = 'sphere' | 'aabb' | 'obb' | 'plane';
export type BodyMobility = 'static' | 'dynamic';

/** Bitmask layers preventing duplicate or unwanted contact checks. */
export const COLLISION_LAYER_GROUND = 1 << 0;
export const COLLISION_LAYER_STATIC_OBSTACLE = 1 << 1;
export const COLLISION_LAYER_VEHICLE_CHASSIS = 1 << 2;
export const COLLISION_LAYER_DYNAMIC_BODY = 1 << 3;
export const COLLISION_LAYER_ALL = 0xffffffff;

export interface ContactMaterial {
  readonly id: string;
  /** Coefficient of restitution in [0, 1] (0 = perfectly inelastic, 1 = elastic). */
  readonly restitution: number;
  /** Static Coulomb friction coefficient (>= 0). */
  readonly staticFriction: number;
  /** Dynamic (kinetic) Coulomb friction coefficient (>= 0, <= staticFriction). */
  readonly dynamicFriction: number;
}

export interface CombinedContactMaterial {
  readonly restitution: number;
  readonly staticFriction: number;
  readonly dynamicFriction: number;
}

export interface Transform3D {
  position: Vec3;
  orientation: Quat;
}

export interface AABB {
  min: Vec3;
  max: Vec3;
}

export interface SphereShape {
  readonly type: 'sphere';
  /** Local center offset relative to body origin (m). */
  readonly localCenter: Vec3;
  /** Positive sphere radius (m). */
  readonly radiusM: number;
}

export interface AABBShape {
  readonly type: 'aabb';
  /** Local center offset relative to body origin (m). */
  readonly localCenter: Vec3;
  /** Positive half-extents along world X, Y, Z axes (m). */
  readonly halfExtents: Vec3;
}

export interface OBBShape {
  readonly type: 'obb';
  /** Local center offset relative to body origin (m). */
  readonly localCenter: Vec3;
  /** Local orientation offset relative to body orientation. */
  readonly localOrientation: Quat;
  /** Positive half-extents along local X, Y, Z axes (m). */
  readonly halfExtents: Vec3;
}

export interface PlaneShape {
  readonly type: 'plane';
  /** Unit normal vector in world space pointing into the open half-space. */
  readonly normal: Vec3;
  /** Signed distance from origin along normal: dot(normal, p) = distanceM. */
  readonly distanceM: number;
}

export type CollisionShape = SphereShape | AABBShape | OBBShape | PlaneShape;

export interface CollisionBodyWorldData {
  /** Cached world center of shape (unused for infinite plane). */
  centerWorld: Vec3;
  /** Cached world orientation quaternion of shape. */
  orientationWorld: Quat;
  /** Cached world-space basis axes (columns of R) for OBB narrow-phase. */
  axisX: Vec3;
  axisY: Vec3;
  axisZ: Vec3;
  /** Cached world-space AABB for broad-phase Sweep-and-Prune. */
  worldAabb: AABB;
}

export interface CollisionBody {
  readonly id: string;
  readonly mobility: BodyMobility;
  readonly shape: CollisionShape;
  material: ContactMaterial;
  layer: number;
  mask: number;

  // Authoritative rigid-body kinematics (SI units, ISO 8855)
  positionWorldM: Vec3;
  orientation: Quat;
  linearVelocityWorldMS: Vec3;
  angularVelocityWorldRadS: Vec3;

  // Mass & inertia properties (0 for static bodies)
  massKg: number;
  inverseMassKg: number;
  bodyInverseInertia: Mat3;
  worldInverseInertia: Mat3;

  // Derived world-space collision caches updated before broad-phase
  world: CollisionBodyWorldData;

  /** Optional user tag (e.g. 'vehicle-chassis', 'obstacle-wall'). */
  tag?: string;
}

export type ContactClassification = 'touching' | 'shallow' | 'deep' | 'resting';

export interface ContactRecord {
  /** Stable pair key `${bodyAId}|${bodyBId}|${featureId}`. */
  readonly contactId: string;
  readonly bodyAId: string;
  readonly bodyBId: string;
  /** Index inside CollisionWorld's ordered body array (resolved at solve time). */
  readonly bodyAIndex: number;
  readonly bodyBIndex: number;
  /** Contact point in world space (m). */
  readonly pointWorldM: Vec3;
  /** Unit normal pointing consistently from Body A -> Body B. */
  readonly normalWorld: Vec3;
  /** Non-negative penetration depth (m). */
  readonly penetrationM: number;
  readonly classification: ContactClassification;
  /** Solver-populated total applied normal impulse (N·s). */
  normalImpulseNS: number;
  /** Solver-populated total applied tangential friction impulse magnitude (N·s). */
  frictionImpulseNS: number;
}

export interface CandidatePair {
  readonly bodyAIndex: number;
  readonly bodyBIndex: number;
  readonly bodyAId: string;
  readonly bodyBId: string;
}

export interface CollisionSolverConfig {
  /** Sequential impulse velocity iterations per tick (default 6). */
  solverIterations: number;
  /** Minimum closing speed (m/s) required before applying restitution bounce (default 0.8). */
  restitutionThresholdMS: number;
  /** Allowed penetration slop before positional correction engages (default 0.005 m). */
  penetrationSlopM: number;
  /** Fraction of excess penetration corrected per step (default 0.35). */
  positionCorrectionPercent: number;
  /** Hard cap on positional correction magnitude per step per body (default 0.05 m). */
  maxPositionCorrectionPerStepM: number;
  /** Penetration threshold (m) distinguishing shallow vs deep contact classification. */
  deepPenetrationThresholdM: number;
}

export interface CollisionDiagnosticsSnapshot {
  totalBodies: number;
  staticBodies: number;
  dynamicBodies: number;
  broadPhaseCandidates: number;
  narrowPhaseTests: number;
  activeContacts: number;
  contactGenerationFailures: number;
  maxPenetrationM: number;
  maxObservedPenetrationM: number;
  lastNormalImpulseNS: number;
  lastFrictionImpulseNS: number;
  solverIterations: number;
  invalidGeometryCount: number;
  broadPhaseTimeMs: number;
  narrowPhaseTimeMs: number;
  solverTimeMs: number;
  totalTimeMs: number;
}

export interface CollisionPairEvent {
  readonly bodyAId: string;
  readonly bodyBId: string;
  readonly pointWorldM: Vec3;
  readonly normalWorld: Vec3;
  readonly penetrationM: number;
  readonly normalImpulseNS: number;
  readonly frictionImpulseNS: number;
}
