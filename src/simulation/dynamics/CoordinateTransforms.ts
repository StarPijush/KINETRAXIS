/**
 * Pure SI-unit 3D vector & quaternion math for the ISO 8855 vehicle frame:
 *   +X = Forward
 *   +Y = Left
 *   +Z = Up
 *
 * Right-hand rule rotation signs:
 *   +roll  (around +X): left side (+Y) lifts up (+Z), right side drops.
 *   +pitch (around +Y): roof (+Z) pitches forward (+X) -> nose dives down.
 *   +yaw   (around +Z): nose (+X) turns left (+Y).
 *
 * Strictly independent of React and Babylon.js.
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/**
 * Unit quaternion representing rotation from body frame to world frame:
 *   v_world = rotateByQuat(q, v_body)
 */
export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface Mat3 {
  /** Row-major 3x3 matrix elements [m00, m01, m02, m10, m11, m12, m20, m21, m22]. */
  m00: number;
  m01: number;
  m02: number;
  m10: number;
  m11: number;
  m12: number;
  m20: number;
  m21: number;
  m22: number;
}

export function vec3(x = 0, y = 0, z = 0): Vec3 {
  return { x, y, z };
}

export function copyVec3(out: Vec3, src: Vec3): Vec3 {
  out.x = src.x;
  out.y = src.y;
  out.z = src.z;
  return out;
}

export function setVec3(out: Vec3, x: number, y: number, z: number): Vec3 {
  out.x = x;
  out.y = y;
  out.z = z;
  return out;
}

export function addVec3Into(out: Vec3, a: Vec3, b: Vec3): Vec3 {
  out.x = a.x + b.x;
  out.y = a.y + b.y;
  out.z = a.z + b.z;
  return out;
}

export function subVec3Into(out: Vec3, a: Vec3, b: Vec3): Vec3 {
  out.x = a.x - b.x;
  out.y = a.y - b.y;
  out.z = a.z - b.z;
  return out;
}

export function scaleVec3Into(out: Vec3, v: Vec3, s: number): Vec3 {
  out.x = v.x * s;
  out.y = v.y * s;
  out.z = v.z * s;
  return out;
}

export function dotVec3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function crossVec3Into(out: Vec3, a: Vec3, b: Vec3): Vec3 {
  const ax = a.x;
  const ay = a.y;
  const az = a.z;
  const bx = b.x;
  const by = b.y;
  const bz = b.z;
  out.x = ay * bz - az * by;
  out.y = az * bx - ax * bz;
  out.z = ax * by - ay * bx;
  return out;
}

export function lengthSqVec3(v: Vec3): number {
  return v.x * v.x + v.y * v.y + v.z * v.z;
}

export function lengthVec3(v: Vec3): number {
  return Math.sqrt(lengthSqVec3(v));
}

export function normalizeVec3Into(out: Vec3, v: Vec3, fallback: Vec3 = { x: 0, y: 0, z: 1 }): Vec3 {
  const len = lengthVec3(v);
  if (!Number.isFinite(len) || len < 1e-12) {
    out.x = fallback.x;
    out.y = fallback.y;
    out.z = fallback.z;
    return out;
  }
  const inv = 1 / len;
  out.x = v.x * inv;
  out.y = v.y * inv;
  out.z = v.z * inv;
  return out;
}

export function identityQuat(): Quat {
  return { x: 0, y: 0, z: 0, w: 1 };
}

export function copyQuat(out: Quat, src: Quat): Quat {
  out.x = src.x;
  out.y = src.y;
  out.z = src.z;
  out.w = src.w;
  return out;
}

export function quatLength(q: Quat): number {
  return Math.sqrt(q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w);
}

export function normalizeQuatInto(out: Quat, q: Quat): Quat {
  const len = quatLength(q);
  if (!Number.isFinite(len) || len < 1e-12) {
    out.x = 0;
    out.y = 0;
    out.z = 0;
    out.w = 1;
    return out;
  }
  const inv = 1 / len;
  out.x = q.x * inv;
  out.y = q.y * inv;
  out.z = q.z * inv;
  out.w = q.w * inv;
  return out;
}

/** Hamilton product: out = a * b (safe when out aliases a or b). */
export function multiplyQuatInto(out: Quat, a: Quat, b: Quat): Quat {
  const ax = a.x;
  const ay = a.y;
  const az = a.z;
  const aw = a.w;
  const bx = b.x;
  const by = b.y;
  const bz = b.z;
  const bw = b.w;
  out.x = aw * bx + ax * bw + ay * bz - az * by;
  out.y = aw * by - ax * bz + ay * bw + az * bx;
  out.z = aw * bz + ax * by - ay * bx + az * bw;
  out.w = aw * bw - ax * bx - ay * by - az * bz;
  return out;
}

/** Converts ISO 8855 Euler angles (roll X, pitch Y, yaw Z; ZYX intrinsic order) to unit quaternion. */
export function quatFromEulerZYX(rollRad: number, pitchRad: number, yawRad: number): Quat {
  const cr = Math.cos(rollRad * 0.5);
  const sr = Math.sin(rollRad * 0.5);
  const cp = Math.cos(pitchRad * 0.5);
  const sp = Math.sin(pitchRad * 0.5);
  const cy = Math.cos(yawRad * 0.5);
  const sy = Math.sin(yawRad * 0.5);
  return normalizeQuatInto(identityQuat(), {
    w: cr * cp * cy + sr * sp * sy,
    x: sr * cp * cy - cr * sp * sy,
    y: cr * sp * cy + sr * cp * sy,
    z: cr * cp * sy - sr * sp * cy,
  });
}

/** Extracts ISO 8855 Euler angles (roll X, pitch Y, yaw Z) for diagnostics/readouts only. */
export function eulerZYXFromQuat(q: Quat): { rollRad: number; pitchRad: number; yawRad: number } {
  const sinrCosp = 2 * (q.w * q.x + q.y * q.z);
  const cosrCosp = 1 - 2 * (q.x * q.x + q.y * q.y);
  const rollRad = Math.atan2(sinrCosp, cosrCosp);

  const sinp = 2 * (q.w * q.y - q.z * q.x);
  const pitchRad =
    Math.abs(sinp) >= 1 ? Math.sign(sinp) * (Math.PI / 2) : Math.asin(sinp);

  const sinyCosp = 2 * (q.w * q.z + q.x * q.y);
  const cosyCosp = 1 - 2 * (q.y * q.y + q.z * q.z);
  const yawRad = Math.atan2(sinyCosp, cosyCosp);

  return { rollRad, pitchRad, yawRad };
}

/** Transforms a body-frame vector to world frame: v_world = q * v_body * q^-1. */
export function bodyToWorldDirInto(out: Vec3, q: Quat, vBody: Vec3): Vec3 {
  const vx = vBody.x;
  const vy = vBody.y;
  const vz = vBody.z;
  const qx = q.x;
  const qy = q.y;
  const qz = q.z;
  const qw = q.w;

  // t = 2 * cross(q.xyz, v)
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);

  // out = v + qw * t + cross(q.xyz, t)
  out.x = vx + qw * tx + (qy * tz - qz * ty);
  out.y = vy + qw * ty + (qz * tx - qx * tz);
  out.z = vz + qw * tz + (qx * ty - qy * tx);
  return out;
}

/** Transforms a world-frame vector to body frame: v_body = q^-1 * v_world * q. */
export function worldToBodyDirInto(out: Vec3, q: Quat, vWorld: Vec3): Vec3 {
  const vx = vWorld.x;
  const vy = vWorld.y;
  const vz = vWorld.z;
  const qx = -q.x;
  const qy = -q.y;
  const qz = -q.z;
  const qw = q.w;

  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);

  out.x = vx + qw * tx + (qy * tz - qz * ty);
  out.y = vy + qw * ty + (qz * tx - qx * tz);
  out.z = vz + qw * tz + (qx * ty - qy * tx);
  return out;
}

/** Transforms a body-frame point (relative to CoM) into world coordinates. */
export function bodyPointToWorldInto(
  out: Vec3,
  bodyPositionWorld: Vec3,
  bodyOrientation: Quat,
  pointBody: Vec3,
): Vec3 {
  bodyToWorldDirInto(out, bodyOrientation, pointBody);
  out.x += bodyPositionWorld.x;
  out.y += bodyPositionWorld.y;
  out.z += bodyPositionWorld.z;
  return out;
}

/** Transforms a world-frame point into body-frame coordinates (relative to CoM). */
export function worldPointToBodyInto(
  out: Vec3,
  bodyPositionWorld: Vec3,
  bodyOrientation: Quat,
  pointWorld: Vec3,
): Vec3 {
  out.x = pointWorld.x - bodyPositionWorld.x;
  out.y = pointWorld.y - bodyPositionWorld.y;
  out.z = pointWorld.z - bodyPositionWorld.z;
  return worldToBodyDirInto(out, bodyOrientation, out);
}

/** Computes world-space 3x3 rotation matrix R from unit quaternion q (body -> world). */
export function mat3FromQuatInto(out: Mat3, q: Quat): Mat3 {
  const x = q.x;
  const y = q.y;
  const z = q.z;
  const w = q.w;
  const xx = x * x;
  const yy = y * y;
  const zz = z * z;
  const xy = x * y;
  const xz = x * z;
  const yz = y * z;
  const wx = w * x;
  const wy = w * y;
  const wz = w * z;

  out.m00 = 1 - 2 * (yy + zz);
  out.m01 = 2 * (xy - wz);
  out.m02 = 2 * (xz + wy);

  out.m10 = 2 * (xy + wz);
  out.m11 = 1 - 2 * (xx + zz);
  out.m12 = 2 * (yz - wx);

  out.m20 = 2 * (xz - wy);
  out.m21 = 2 * (yz + wx);
  out.m22 = 1 - 2 * (xx + yy);
  return out;
}

export function mulMat3Vec3Into(out: Vec3, m: Mat3, v: Vec3): Vec3 {
  const x = v.x;
  const y = v.y;
  const z = v.z;
  out.x = m.m00 * x + m.m01 * y + m.m02 * z;
  out.y = m.m10 * x + m.m11 * y + m.m12 * z;
  out.z = m.m20 * x + m.m21 * y + m.m22 * z;
  return out;
}

export function isFiniteVec3(v: Vec3): boolean {
  return Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
}

export function isFiniteQuat(q: Quat): boolean {
  return (
    Number.isFinite(q.x) &&
    Number.isFinite(q.y) &&
    Number.isFinite(q.z) &&
    Number.isFinite(q.w)
  );
}
