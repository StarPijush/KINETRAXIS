/**
 * Pure TypeScript coordinate conversion between:
 *   - Simulation frame: ISO 8855 right-handed (+X forward, +Y left, +Z up)
 *   - Babylon.js world: left-handed (+X right, +Y up, +Z forward)
 *
 * Linear position/direction reflection matrix M (det = -1):
 *   bx = -sy
 *   by =  sz
 *   bz =  sx
 *
 * Quaternion conversion for a reflection with det = -1:
 *   Axis maps via M: (qx, qy, qz) -> (-qy, qz, qx).
 *   Handedness inversion negates the rotation angle θ -> -θ,
 *   which negates the vector part:
 *     bq = ( qy, -qz, -qx, qw )  (normalized)
 *
 * Strictly zero React or Babylon.js imports so it runs in Node tests cleanly.
 */

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface QuatLike {
  x: number;
  y: number;
  z: number;
  w: number;
}

export function isoToBabylonPositionInto(
  iso: Readonly<Vec3Like>,
  out: Vec3Like,
): Vec3Like {
  out.x = -iso.y;
  out.y = iso.z;
  out.z = iso.x;
  return out;
}

export function isoToBabylonPosition(iso: Readonly<Vec3Like>): Vec3Like {
  return { x: -iso.y, y: iso.z, z: iso.x };
}

export function babylonToIsoPositionInto(
  babylon: Readonly<Vec3Like>,
  out: Vec3Like,
): Vec3Like {
  out.x = babylon.z;
  out.y = -babylon.x;
  out.z = babylon.y;
  return out;
}

export function isoToBabylonDirectionInto(
  iso: Readonly<Vec3Like>,
  out: Vec3Like,
): Vec3Like {
  return isoToBabylonPositionInto(iso, out);
}

export function normalizeQuatInto(q: Readonly<QuatLike>, out: QuatLike): QuatLike {
  const lenSq = q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w;
  if (!Number.isFinite(lenSq) || lenSq < 1e-16) {
    out.x = 0;
    out.y = 0;
    out.z = 0;
    out.w = 1;
    return out;
  }
  const inv = 1 / Math.sqrt(lenSq);
  out.x = q.x * inv;
  out.y = q.y * inv;
  out.z = q.z * inv;
  out.w = q.w * inv;
  return out;
}

export function isoToBabylonQuatInto(
  iso: Readonly<QuatLike>,
  out: QuatLike,
): QuatLike {
  const x = iso.y;
  const y = -iso.z;
  const z = -iso.x;
  const w = iso.w;
  const lenSq = x * x + y * y + z * z + w * w;
  if (!Number.isFinite(lenSq) || lenSq < 1e-16) {
    out.x = 0;
    out.y = 0;
    out.z = 0;
    out.w = 1;
    return out;
  }
  const inv = 1 / Math.sqrt(lenSq);
  out.x = x * inv;
  out.y = y * inv;
  out.z = z * inv;
  out.w = w * inv;
  return out;
}

export function isoToBabylonQuat(iso: Readonly<QuatLike>): QuatLike {
  return isoToBabylonQuatInto(iso, { x: 0, y: 0, z: 0, w: 1 });
}

/**
 * Rotates a vector by a unit quaternion: v' = q * v * q^-1.
 * Useful for unit-testing coordinate equivalence without Babylon.js.
 */
export function rotateVecByQuat(v: Readonly<Vec3Like>, q: Readonly<QuatLike>): Vec3Like {
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + (q.y * tz - q.z * ty),
    y: v.y + q.w * ty + (q.z * tx - q.x * tz),
    z: v.z + q.w * tz + (q.x * ty - q.y * tx),
  };
}

/**
 * Converts ISO 8855 steering angle (+ = left CCW around +Z) to Babylon.js
 * wheel pivot rotation around local +Y up (- = left turn toward -X).
 */
export function computeWheelSteerRadBabylon(isoSteerAngleRad: number): number {
  return Number.isFinite(isoSteerAngleRad) ? -isoSteerAngleRad : 0;
}

/**
 * Converts ISO 8855 wheel spin angle (+ = forward roll) to Babylon.js
 * wheel mesh rotation around local +X right (+ = top +Y rolls toward forward +Z).
 */
export function computeWheelSpinRadBabylon(isoSpinAngleRad: number): number {
  return Number.isFinite(isoSpinAngleRad) ? isoSpinAngleRad : 0;
}

/**
 * Shortest-arc spherical linear interpolation between two unit quaternions.
 * Writes directly into `out` with zero heap allocation.
 */
export function slerpQuatInto(
  a: Readonly<QuatLike>,
  b: Readonly<QuatLike>,
  tRaw: number,
  out: QuatLike,
): QuatLike {
  const t = tRaw <= 0 ? 0 : tRaw >= 1 ? 1 : tRaw;
  let bx = b.x;
  let by = b.y;
  let bz = b.z;
  let bw = b.w;

  let dot = a.x * bx + a.y * by + a.z * bz + a.w * bw;
  if (dot < 0) {
    dot = -dot;
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
  }

  if (dot > 0.9995) {
    out.x = a.x + t * (bx - a.x);
    out.y = a.y + t * (by - a.y);
    out.z = a.z + t * (bz - a.z);
    out.w = a.w + t * (bw - a.w);
    return normalizeQuatInto(out, out);
  }

  const theta0 = Math.acos(Math.min(1, Math.max(-1, dot)));
  const sinTheta0 = Math.sin(theta0);
  if (Math.abs(sinTheta0) < 1e-8) {
    out.x = a.x;
    out.y = a.y;
    out.z = a.z;
    out.w = a.w;
    return out;
  }
  const theta = theta0 * t;
  const s0 = Math.cos(theta) - (dot * Math.sin(theta)) / sinTheta0;
  const s1 = Math.sin(theta) / sinTheta0;

  out.x = s0 * a.x + s1 * bx;
  out.y = s0 * a.y + s1 * by;
  out.z = s0 * a.z + s1 * bz;
  out.w = s0 * a.w + s1 * bw;
  return normalizeQuatInto(out, out);
}

/**
 * Shortest-arc interpolation between two angles in radians (wraps across ±π).
 */
export function lerpAngleRad(a: number, b: number, t: number): number {
  let diff = (b - a) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

/**
 * Computes yaw heading angle (radians) of an ISO 8855 vehicle quaternion
 * projected onto the horizontal XY plane (0 = +X forward, +π/2 = +Y left).
 */
export function computeIsoHeadingRad(q: Readonly<QuatLike>): number {
  const fwd = rotateVecByQuat({ x: 1, y: 0, z: 0 }, q);
  return Math.atan2(fwd.y, fwd.x);
}
