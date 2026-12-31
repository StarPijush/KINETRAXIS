import {
  bodyPointToWorldInto,
  bodyToWorldDirInto,
  dotVec3,
  identityQuat,
  isFiniteQuat,
  isFiniteVec3,
  lengthVec3,
  multiplyQuatInto,
  normalizeQuatInto,
  normalizeVec3Into,
  vec3,
  type Mat3,
  type Quat,
  type Vec3,
} from '../dynamics/CoordinateTransforms';
import { computeWorldInertiaInto, createZeroMat3 } from '../dynamics/InertiaTensor';
import type {
  AABB,
  AABBShape,
  CollisionBody,
  CollisionBodyWorldData,
  CollisionShape,
  ContactMaterial,
  OBBShape,
  PlaneShape,
  SphereShape,
} from './CollisionTypes';
import {
  COLLISION_LAYER_ALL,
  COLLISION_LAYER_DYNAMIC_BODY,
  COLLISION_LAYER_GROUND,
  COLLISION_LAYER_STATIC_OBSTACLE,
} from './CollisionTypes';
import { DEFAULT_CONTACT_MATERIALS, validateContactMaterial } from './ContactMaterials';

const UNIT_X: Vec3 = Object.freeze({ x: 1, y: 0, z: 0 });
const UNIT_Y: Vec3 = Object.freeze({ x: 0, y: 1, z: 0 });
const UNIT_Z: Vec3 = Object.freeze({ x: 0, y: 0, z: 1 });
const PLANE_AABB_BOUND_M = 1_000_000;
const SCRATCH_ROT: Mat3 = createZeroMat3();

function assertFiniteVec3(v: Vec3, label: string): void {
  if (!v || !isFiniteVec3(v)) {
    throw new RangeError(`${label} must have finite x, y, z components.`);
  }
}

function assertPositiveVec3(v: Vec3, label: string): void {
  assertFiniteVec3(v, label);
  if (v.x <= 0 || v.y <= 0 || v.z <= 0) {
    throw new RangeError(
      `${label} must have strictly positive dimensions (got ${v.x}, ${v.y}, ${v.z}).`,
    );
  }
}

function assertFinitePositive(v: number, label: string): void {
  if (!Number.isFinite(v) || v <= 0) {
    throw new RangeError(`${label} must be finite and > 0 (got ${v}).`);
  }
}

// ---- Validated Shape Factories ----

export function createSphereShape(radiusM: number, localCenter: Vec3 = vec3()): SphereShape {
  assertFinitePositive(radiusM, 'SphereShape.radiusM');
  assertFiniteVec3(localCenter, 'SphereShape.localCenter');
  return Object.freeze({
    type: 'sphere',
    radiusM,
    localCenter: Object.freeze({ x: localCenter.x, y: localCenter.y, z: localCenter.z }),
  });
}

export function createAABBShape(halfExtents: Vec3, localCenter: Vec3 = vec3()): AABBShape {
  assertPositiveVec3(halfExtents, 'AABBShape.halfExtents');
  assertFiniteVec3(localCenter, 'AABBShape.localCenter');
  return Object.freeze({
    type: 'aabb',
    halfExtents: Object.freeze({ x: halfExtents.x, y: halfExtents.y, z: halfExtents.z }),
    localCenter: Object.freeze({ x: localCenter.x, y: localCenter.y, z: localCenter.z }),
  });
}

export function createAABBFromMinMax(min: Vec3, max: Vec3): { aabb: AABB; shape: AABBShape; center: Vec3 } {
  assertFiniteVec3(min, 'AABB.min');
  assertFiniteVec3(max, 'AABB.max');
  if (max.x <= min.x || max.y <= min.y || max.z <= min.z) {
    throw new RangeError('AABB max must be strictly greater than min on all axes.');
  }
  const center = vec3((min.x + max.x) * 0.5, (min.y + max.y) * 0.5, (min.z + max.z) * 0.5);
  const halfExtents = vec3((max.x - min.x) * 0.5, (max.y - min.y) * 0.5, (max.z - min.z) * 0.5);
  return {
    aabb: { min: vec3(min.x, min.y, min.z), max: vec3(max.x, max.y, max.z) },
    shape: createAABBShape(halfExtents),
    center,
  };
}

export function createOBBShape(
  halfExtents: Vec3,
  localCenter: Vec3 = vec3(),
  localOrientation: Quat = identityQuat(),
): OBBShape {
  assertPositiveVec3(halfExtents, 'OBBShape.halfExtents');
  assertFiniteVec3(localCenter, 'OBBShape.localCenter');
  if (!localOrientation || !isFiniteQuat(localOrientation)) {
    throw new RangeError('OBBShape.localOrientation must be a finite quaternion.');
  }
  const qNorm = normalizeQuatInto(identityQuat(), localOrientation);
  return Object.freeze({
    type: 'obb',
    halfExtents: Object.freeze({ x: halfExtents.x, y: halfExtents.y, z: halfExtents.z }),
    localCenter: Object.freeze({ x: localCenter.x, y: localCenter.y, z: localCenter.z }),
    localOrientation: Object.freeze({ x: qNorm.x, y: qNorm.y, z: qNorm.z, w: qNorm.w }),
  });
}

export function createPlaneShape(normal: Vec3, distanceM: number): PlaneShape {
  assertFiniteVec3(normal, 'PlaneShape.normal');
  const len = lengthVec3(normal);
  if (!Number.isFinite(len) || len < 1e-8) {
    throw new RangeError('PlaneShape.normal must have non-zero length.');
  }
  if (!Number.isFinite(distanceM)) {
    throw new RangeError(`PlaneShape.distanceM must be finite (got ${distanceM}).`);
  }
  const n = normalizeVec3Into(vec3(), normal, UNIT_Z);
  return Object.freeze({
    type: 'plane',
    normal: Object.freeze({ x: n.x, y: n.y, z: n.z }),
    distanceM,
  });
}

export function createPlaneFromPointNormal(pointWorldM: Vec3, normal: Vec3): PlaneShape {
  assertFiniteVec3(pointWorldM, 'PlaneShape.pointWorldM');
  const plane = createPlaneShape(normal, 0);
  const d = dotVec3(plane.normal, pointWorldM);
  return Object.freeze({
    type: 'plane',
    normal: plane.normal,
    distanceM: d,
  });
}

/** Computes analytical principal inverse inertia tensor for supported dynamic primitive shapes. */
export function computePrimitiveInverseInertia(shape: CollisionShape, massKg: number): Mat3 {
  if (!Number.isFinite(massKg) || massKg <= 0) {
    return createZeroMat3();
  }
  let ixx = 1;
  let iyy = 1;
  let izz = 1;

  if (shape.type === 'sphere') {
    const i = 0.4 * massKg * shape.radiusM * shape.radiusM;
    ixx = i;
    iyy = i;
    izz = i;
  } else if (shape.type === 'aabb' || shape.type === 'obb') {
    const hx = shape.halfExtents.x * 2;
    const hy = shape.halfExtents.y * 2;
    const hz = shape.halfExtents.z * 2;
    const k = massKg / 12;
    ixx = k * (hy * hy + hz * hz);
    iyy = k * (hx * hx + hz * hz);
    izz = k * (hx * hx + hy * hy);
  }

  return {
    m00: ixx > 1e-9 ? 1 / ixx : 0,
    m01: 0,
    m02: 0,
    m10: 0,
    m11: iyy > 1e-9 ? 1 / iyy : 0,
    m12: 0,
    m20: 0,
    m21: 0,
    m22: izz > 1e-9 ? 1 / izz : 0,
  };
}

export function createInitialBodyWorldData(): CollisionBodyWorldData {
  return {
    centerWorld: vec3(),
    orientationWorld: identityQuat(),
    axisX: vec3(1, 0, 0),
    axisY: vec3(0, 1, 0),
    axisZ: vec3(0, 0, 1),
    worldAabb: {
      min: vec3(),
      max: vec3(),
    },
  };
}

export interface CreateCollisionBodyOptions {
  id: string;
  shape: CollisionShape;
  mobility?: 'static' | 'dynamic';
  positionWorldM?: Vec3;
  orientation?: Quat;
  linearVelocityWorldMS?: Vec3;
  angularVelocityWorldRadS?: Vec3;
  massKg?: number;
  bodyInverseInertia?: Mat3;
  material?: ContactMaterial;
  layer?: number;
  mask?: number;
  tag?: string;
}

export function createCollisionBody(options: CreateCollisionBodyOptions): CollisionBody {
  if (!options.id || typeof options.id !== 'string') {
    throw new RangeError('CollisionBody.id must be a non-empty string.');
  }
  const mobility = options.shape.type === 'plane' ? 'static' : (options.mobility ?? 'static');
  const pos = options.positionWorldM ? vec3(options.positionWorldM.x, options.positionWorldM.y, options.positionWorldM.z) : vec3();
  const ori = options.orientation
    ? normalizeQuatInto(identityQuat(), options.orientation)
    : identityQuat();
  const linVel = options.linearVelocityWorldMS
    ? vec3(options.linearVelocityWorldMS.x, options.linearVelocityWorldMS.y, options.linearVelocityWorldMS.z)
    : vec3();
  const angVel = options.angularVelocityWorldRadS
    ? vec3(options.angularVelocityWorldRadS.x, options.angularVelocityWorldRadS.y, options.angularVelocityWorldRadS.z)
    : vec3();

  assertFiniteVec3(pos, `CollisionBody(${options.id}).positionWorldM`);
  assertFiniteVec3(linVel, `CollisionBody(${options.id}).linearVelocityWorldMS`);
  assertFiniteVec3(angVel, `CollisionBody(${options.id}).angularVelocityWorldRadS`);
  if (!isFiniteQuat(ori)) {
    throw new RangeError(`CollisionBody(${options.id}).orientation must be finite.`);
  }

  let massKg = 0;
  let inverseMassKg = 0;
  let bodyInverseInertia = createZeroMat3();
  if (mobility === 'dynamic') {
    massKg = options.massKg ?? 1;
    assertFinitePositive(massKg, `CollisionBody(${options.id}).massKg`);
    inverseMassKg = 1 / massKg;
    bodyInverseInertia = options.bodyInverseInertia
      ? { ...options.bodyInverseInertia }
      : computePrimitiveInverseInertia(options.shape, massKg);
  }

  const material = validateContactMaterial(
    options.material ??
      (options.shape.type === 'plane'
        ? DEFAULT_CONTACT_MATERIALS.asphalt
        : DEFAULT_CONTACT_MATERIALS.concrete),
  );

  const defaultLayer =
    options.shape.type === 'plane'
      ? COLLISION_LAYER_GROUND
      : mobility === 'static'
        ? COLLISION_LAYER_STATIC_OBSTACLE
        : COLLISION_LAYER_DYNAMIC_BODY;

  const body: CollisionBody = {
    id: options.id,
    mobility,
    shape: options.shape,
    material,
    layer: options.layer ?? defaultLayer,
    mask: options.mask ?? COLLISION_LAYER_ALL,
    positionWorldM: pos,
    orientation: ori,
    linearVelocityWorldMS: linVel,
    angularVelocityWorldRadS: angVel,
    massKg,
    inverseMassKg,
    bodyInverseInertia,
    worldInverseInertia: createZeroMat3(),
    world: createInitialBodyWorldData(),
    tag: options.tag,
  };

  updateBodyWorldData(body);
  return body;
}

/**
 * Synchronizes a body's cached world center, orientation, OBB axes, world-space
 * inverse inertia tensor, and broad-phase world AABB without heap allocations.
 */
export function updateBodyWorldData(body: CollisionBody): void {
  const w = body.world;
  const shape = body.shape;

  // Rotate body-space diagonal inverse inertia into world space for dynamic bodies
  if (body.mobility === 'dynamic' && body.inverseMassKg > 0) {
    computeWorldInertiaInto(
      body.worldInverseInertia,
      body.orientation,
      body.bodyInverseInertia.m00,
      body.bodyInverseInertia.m11,
      body.bodyInverseInertia.m22,
      SCRATCH_ROT,
    );
  } else {
    body.worldInverseInertia.m00 = 0;
    body.worldInverseInertia.m01 = 0;
    body.worldInverseInertia.m02 = 0;
    body.worldInverseInertia.m10 = 0;
    body.worldInverseInertia.m11 = 0;
    body.worldInverseInertia.m12 = 0;
    body.worldInverseInertia.m20 = 0;
    body.worldInverseInertia.m21 = 0;
    body.worldInverseInertia.m22 = 0;
  }

  if (shape.type === 'plane') {
    w.centerWorld.x = shape.normal.x * shape.distanceM;
    w.centerWorld.y = shape.normal.y * shape.distanceM;
    w.centerWorld.z = shape.normal.z * shape.distanceM;
    w.orientationWorld.x = 0;
    w.orientationWorld.y = 0;
    w.orientationWorld.z = 0;
    w.orientationWorld.w = 1;
    w.worldAabb.min.x = -PLANE_AABB_BOUND_M;
    w.worldAabb.min.y = -PLANE_AABB_BOUND_M;
    w.worldAabb.min.z = -PLANE_AABB_BOUND_M;
    w.worldAabb.max.x = PLANE_AABB_BOUND_M;
    w.worldAabb.max.y = PLANE_AABB_BOUND_M;
    w.worldAabb.max.z = PLANE_AABB_BOUND_M;
    return;
  }

  if (shape.type === 'sphere') {
    bodyPointToWorldInto(w.centerWorld, body.positionWorldM, body.orientation, shape.localCenter);
    w.orientationWorld.x = body.orientation.x;
    w.orientationWorld.y = body.orientation.y;
    w.orientationWorld.z = body.orientation.z;
    w.orientationWorld.w = body.orientation.w;
    const r = shape.radiusM;
    w.worldAabb.min.x = w.centerWorld.x - r;
    w.worldAabb.min.y = w.centerWorld.y - r;
    w.worldAabb.min.z = w.centerWorld.z - r;
    w.worldAabb.max.x = w.centerWorld.x + r;
    w.worldAabb.max.y = w.centerWorld.y + r;
    w.worldAabb.max.z = w.centerWorld.z + r;
    return;
  }

  if (shape.type === 'aabb') {
    // AABB remains strictly axis-aligned in world space
    w.centerWorld.x = body.positionWorldM.x + shape.localCenter.x;
    w.centerWorld.y = body.positionWorldM.y + shape.localCenter.y;
    w.centerWorld.z = body.positionWorldM.z + shape.localCenter.z;
    w.orientationWorld.x = 0;
    w.orientationWorld.y = 0;
    w.orientationWorld.z = 0;
    w.orientationWorld.w = 1;
    w.axisX.x = 1; w.axisX.y = 0; w.axisX.z = 0;
    w.axisY.x = 0; w.axisY.y = 1; w.axisY.z = 0;
    w.axisZ.x = 0; w.axisZ.y = 0; w.axisZ.z = 1;
    w.worldAabb.min.x = w.centerWorld.x - shape.halfExtents.x;
    w.worldAabb.min.y = w.centerWorld.y - shape.halfExtents.y;
    w.worldAabb.min.z = w.centerWorld.z - shape.halfExtents.z;
    w.worldAabb.max.x = w.centerWorld.x + shape.halfExtents.x;
    w.worldAabb.max.y = w.centerWorld.y + shape.halfExtents.y;
    w.worldAabb.max.z = w.centerWorld.z + shape.halfExtents.z;
    return;
  }

  // OBB: world center, combined world orientation, orthonormal world axes, tight world AABB
  bodyPointToWorldInto(w.centerWorld, body.positionWorldM, body.orientation, shape.localCenter);
  multiplyQuatInto(w.orientationWorld, body.orientation, shape.localOrientation);
  normalizeQuatInto(w.orientationWorld, w.orientationWorld);

  bodyToWorldDirInto(w.axisX, w.orientationWorld, UNIT_X);
  bodyToWorldDirInto(w.axisY, w.orientationWorld, UNIT_Y);
  bodyToWorldDirInto(w.axisZ, w.orientationWorld, UNIT_Z);

  const hx = shape.halfExtents.x;
  const hy = shape.halfExtents.y;
  const hz = shape.halfExtents.z;

  const ex = Math.abs(w.axisX.x) * hx + Math.abs(w.axisY.x) * hy + Math.abs(w.axisZ.x) * hz;
  const ey = Math.abs(w.axisX.y) * hx + Math.abs(w.axisY.y) * hy + Math.abs(w.axisZ.y) * hz;
  const ez = Math.abs(w.axisX.z) * hx + Math.abs(w.axisY.z) * hy + Math.abs(w.axisZ.z) * hz;

  w.worldAabb.min.x = w.centerWorld.x - ex;
  w.worldAabb.min.y = w.centerWorld.y - ey;
  w.worldAabb.min.z = w.centerWorld.z - ez;
  w.worldAabb.max.x = w.centerWorld.x + ex;
  w.worldAabb.max.y = w.centerWorld.y + ey;
  w.worldAabb.max.z = w.centerWorld.z + ez;
}

export function aabbsOverlap(a: AABB, b: AABB, tolerance = 0): boolean {
  return (
    a.min.x <= b.max.x + tolerance &&
    a.max.x >= b.min.x - tolerance &&
    a.min.y <= b.max.y + tolerance &&
    a.max.y >= b.min.y - tolerance &&
    a.min.z <= b.max.z + tolerance &&
    a.max.z >= b.min.z - tolerance
  );
}
