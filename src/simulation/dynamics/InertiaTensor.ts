import { assertFinitePositive } from '../core/SimulationTypes';
import type { Mat3, Quat, Vec3 } from './CoordinateTransforms';
import { mat3FromQuatInto, mulMat3Vec3Into } from './CoordinateTransforms';

/**
 * Diagonal principal inertia tensor in body frame (kg·m²).
 * ISO 8855 axes centered at vehicle CoM:
 *   ixxKgM2 = roll inertia (about +X forward)
 *   iyyKgM2 = pitch inertia (about +Y left)
 *   izzKgM2 = yaw inertia (about +Z up)
 */
export interface PrincipalInertiaSpec {
  ixxKgM2: number;
  iyyKgM2: number;
  izzKgM2: number;
}

export interface InertiaTensorData {
  readonly body: Mat3;
  readonly bodyInverse: Mat3;
  readonly ixxKgM2: number;
  readonly iyyKgM2: number;
  readonly izzKgM2: number;
}

export function createZeroMat3(): Mat3 {
  return {
    m00: 0,
    m01: 0,
    m02: 0,
    m10: 0,
    m11: 0,
    m12: 0,
    m20: 0,
    m21: 0,
    m22: 0,
  };
}

export function validatePrincipalInertia(spec: PrincipalInertiaSpec): void {
  assertFinitePositive(spec.ixxKgM2, 'inertia.ixxKgM2');
  assertFinitePositive(spec.iyyKgM2, 'inertia.iyyKgM2');
  assertFinitePositive(spec.izzKgM2, 'inertia.izzKgM2');

  // Triangle inequality required for physically realizable rigid-body principal inertias:
  // Ixx + Iyy >= Izz, Iyy + Izz >= Ixx, Izz + Ixx >= Iyy
  if (spec.ixxKgM2 + spec.iyyKgM2 < spec.izzKgM2 - 1e-6) {
    throw new RangeError(
      `Physically invalid principal inertia tensor: Ixx (${spec.ixxKgM2}) + Iyy (${spec.iyyKgM2}) < Izz (${spec.izzKgM2}).`,
    );
  }
  if (spec.iyyKgM2 + spec.izzKgM2 < spec.ixxKgM2 - 1e-6) {
    throw new RangeError(
      `Physically invalid principal inertia tensor: Iyy (${spec.iyyKgM2}) + Izz (${spec.izzKgM2}) < Ixx (${spec.ixxKgM2}).`,
    );
  }
  if (spec.izzKgM2 + spec.ixxKgM2 < spec.iyyKgM2 - 1e-6) {
    throw new RangeError(
      `Physically invalid principal inertia tensor: Izz (${spec.izzKgM2}) + Ixx (${spec.ixxKgM2}) < Iyy (${spec.iyyKgM2}).`,
    );
  }
}

export function createDiagonalInertiaTensor(spec: PrincipalInertiaSpec): InertiaTensorData {
  validatePrincipalInertia(spec);
  return {
    ixxKgM2: spec.ixxKgM2,
    iyyKgM2: spec.iyyKgM2,
    izzKgM2: spec.izzKgM2,
    body: {
      m00: spec.ixxKgM2,
      m01: 0,
      m02: 0,
      m10: 0,
      m11: spec.iyyKgM2,
      m12: 0,
      m20: 0,
      m21: 0,
      m22: spec.izzKgM2,
    },
    bodyInverse: {
      m00: 1 / spec.ixxKgM2,
      m01: 0,
      m02: 0,
      m10: 0,
      m11: 1 / spec.iyyKgM2,
      m12: 0,
      m20: 0,
      m21: 0,
      m22: 1 / spec.izzKgM2,
    },
  };
}

/**
 * Computes world-space inertia tensor I_world = R * I_body * R^T (diagonal I_body).
 * Allocation-free when `out` and `scratchRot` are reused.
 */
export function computeWorldInertiaInto(
  out: Mat3,
  orientation: Quat,
  diagX: number,
  diagY: number,
  diagZ: number,
  scratchRot: Mat3,
): Mat3 {
  const r = mat3FromQuatInto(scratchRot, orientation);
  // T = R * diag(d), then out = T * R^T
  const t00 = r.m00 * diagX;
  const t01 = r.m01 * diagY;
  const t02 = r.m02 * diagZ;
  const t10 = r.m10 * diagX;
  const t11 = r.m11 * diagY;
  const t12 = r.m12 * diagZ;
  const t20 = r.m20 * diagX;
  const t21 = r.m21 * diagY;
  const t22 = r.m22 * diagZ;

  out.m00 = t00 * r.m00 + t01 * r.m01 + t02 * r.m02;
  out.m01 = t00 * r.m10 + t01 * r.m11 + t02 * r.m12;
  out.m02 = t00 * r.m20 + t01 * r.m21 + t02 * r.m22;

  out.m10 = out.m01;
  out.m11 = t10 * r.m10 + t11 * r.m11 + t12 * r.m12;
  out.m12 = t10 * r.m20 + t11 * r.m21 + t12 * r.m22;

  out.m20 = out.m02;
  out.m21 = out.m12;
  out.m22 = t20 * r.m20 + t21 * r.m21 + t22 * r.m22;
  return out;
}

/** Multiplies world-space inertia tensor by vector into out. */
export function multiplyInertiaVec3Into(out: Vec3, tensor: Mat3, v: Vec3): Vec3 {
  return mulMat3Vec3Into(out, tensor, v);
}
