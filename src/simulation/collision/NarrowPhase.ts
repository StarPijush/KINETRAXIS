import {
  dotVec3,
  isFiniteVec3,
  lengthVec3,
  vec3,
  worldToBodyDirInto,
  bodyToWorldDirInto,
  type Vec3,
} from '../dynamics/CoordinateTransforms';
import type {
  AABBShape,
  CandidatePair,
  CollisionBody,
  ContactClassification,
  ContactRecord,
  OBBShape,
  PlaneShape,
  SphereShape,
} from './CollisionTypes';

export const DEFAULT_CONTACT_TOLERANCE_M = 1e-5;
export const DEFAULT_DEEP_PENETRATION_M = 0.05;
const PARALLEL_AXIS_EPSILON = 1e-6;
const RESTING_SPEED_THRESHOLD_MS = 0.15;
const OBB_EDGE_BIAS = 1.005;

export interface NarrowPhaseOptions {
  toleranceM?: number;
  deepPenetrationThresholdM?: number;
}

export interface NarrowPhaseResult {
  contacts: ContactRecord[];
  testsRun: number;
  contactGenerationFailures: number;
}

function classifyContact(
  bodyA: CollisionBody,
  bodyB: CollisionBody,
  normalWorld: Vec3,
  penetrationM: number,
  toleranceM: number,
  deepPenetrationM: number,
): ContactClassification {
  if (penetrationM >= deepPenetrationM) {
    return 'deep';
  }
  const relVx = bodyB.linearVelocityWorldMS.x - bodyA.linearVelocityWorldMS.x;
  const relVy = bodyB.linearVelocityWorldMS.y - bodyA.linearVelocityWorldMS.y;
  const relVz = bodyB.linearVelocityWorldMS.z - bodyA.linearVelocityWorldMS.z;
  const vn = Math.abs(
    relVx * normalWorld.x + relVy * normalWorld.y + relVz * normalWorld.z,
  );
  if (penetrationM <= toleranceM * 4) {
    return vn <= RESTING_SPEED_THRESHOLD_MS ? 'resting' : 'touching';
  }
  return vn <= RESTING_SPEED_THRESHOLD_MS ? 'resting' : 'shallow';
}

function pushContact(
  out: ContactRecord[],
  bodyA: CollisionBody,
  bodyB: CollisionBody,
  pair: CandidatePair,
  featureId: string,
  pointWorldM: Vec3,
  normalWorld: Vec3,
  penetrationM: number,
  toleranceM: number,
  deepPenetrationM: number,
): boolean {
  if (
    !isFiniteVec3(pointWorldM) ||
    !isFiniteVec3(normalWorld) ||
    !Number.isFinite(penetrationM)
  ) {
    return false;
  }

  const nLen = lengthVec3(normalWorld);
  if (!Number.isFinite(nLen) || nLen < 1e-8) {
    return false;
  }
  const invN = 1 / nLen;
  const n: Vec3 = {
    x: normalWorld.x * invN,
    y: normalWorld.y * invN,
    z: normalWorld.z * invN,
  };
  const clampedPen = Math.max(0, penetrationM);

  out.push({
    contactId: `${pair.bodyAId}|${pair.bodyBId}|${featureId}`,
    bodyAId: pair.bodyAId,
    bodyBId: pair.bodyBId,
    bodyAIndex: pair.bodyAIndex,
    bodyBIndex: pair.bodyBIndex,
    pointWorldM: { x: pointWorldM.x, y: pointWorldM.y, z: pointWorldM.z },
    normalWorld: n,
    penetrationM: clampedPen,
    classification: classifyContact(bodyA, bodyB, n, clampedPen, toleranceM, deepPenetrationM),
    normalImpulseNS: 0,
    frictionImpulseNS: 0,
  });
  return true;
}

// ---- 1. Sphere - Sphere ----
function collideSphereSphere(
  out: ContactRecord[],
  bodyA: CollisionBody,
  bodyB: CollisionBody,
  pair: CandidatePair,
  sA: SphereShape,
  sB: SphereShape,
  tol: number,
  deepPen: number,
): boolean {
  const cA = bodyA.world.centerWorld;
  const cB = bodyB.world.centerWorld;
  const dx = cB.x - cA.x;
  const dy = cB.y - cA.y;
  const dz = cB.z - cA.z;
  const rSum = sA.radiusM + sB.radiusM;
  const distSq = dx * dx + dy * dy + dz * dz;
  const maxDist = rSum + tol;
  if (distSq > maxDist * maxDist) return true;

  const dist = Math.sqrt(distSq);
  let nx = 1;
  let ny = 0;
  let nz = 0;
  if (dist > 1e-8) {
    const inv = 1 / dist;
    nx = dx * inv;
    ny = dy * inv;
    nz = dz * inv;
  } else {
    // Coincident centers: deterministic fallback along +Z (ISO 8855 up)
    nx = 0;
    ny = 0;
    nz = 1;
  }

  const penetration = Math.max(0, rSum - dist);
  const offset = sA.radiusM - penetration * 0.5;
  const pt = vec3(cA.x + nx * offset, cA.y + ny * offset, cA.z + nz * offset);
  return pushContact(out, bodyA, bodyB, pair, 'ss0', pt, vec3(nx, ny, nz), penetration, tol, deepPen);
}

// ---- 2. Sphere - Plane ----
function collideSpherePlane(
  out: ContactRecord[],
  bodyA: CollisionBody,
  bodyB: CollisionBody,
  pair: CandidatePair,
  sphereBody: CollisionBody,
  sphere: SphereShape,
  plane: PlaneShape,
  planeIsA: boolean,
  tol: number,
  deepPen: number,
): boolean {
  const c = sphereBody.world.centerWorld;
  const pn = plane.normal;
  const signedDist = dotVec3(pn, c) - plane.distanceM;
  if (signedDist > sphere.radiusM + tol) return true;

  const penetration = Math.max(0, sphere.radiusM - signedDist);
  // Normal ALWAYS points from A -> B:
  // Plane outward normal points Plane -> Sphere.
  const sign = planeIsA ? 1 : -1;
  const normal = vec3(pn.x * sign, pn.y * sign, pn.z * sign);
  const midDistFromCenter = (signedDist + sphere.radiusM) * 0.5;
  const pt = vec3(
    c.x - pn.x * midDistFromCenter,
    c.y - pn.y * midDistFromCenter,
    c.z - pn.z * midDistFromCenter,
  );
  return pushContact(out, bodyA, bodyB, pair, 'sp0', pt, normal, penetration, tol, deepPen);
}

// ---- 3. AABB - AABB ----
function collideAABBAABB(
  out: ContactRecord[],
  bodyA: CollisionBody,
  bodyB: CollisionBody,
  pair: CandidatePair,
  a: AABBShape,
  b: AABBShape,
  tol: number,
  deepPen: number,
): boolean {
  const cA = bodyA.world.centerWorld;
  const cB = bodyB.world.centerWorld;
  const dx = cB.x - cA.x;
  const dy = cB.y - cA.y;
  const dz = cB.z - cA.z;

  const ox = a.halfExtents.x + b.halfExtents.x - Math.abs(dx);
  if (ox < -tol) return true;
  const oy = a.halfExtents.y + b.halfExtents.y - Math.abs(dy);
  if (oy < -tol) return true;
  const oz = a.halfExtents.z + b.halfExtents.z - Math.abs(dz);
  if (oz < -tol) return true;

  let nx = 0;
  let ny = 0;
  let nz = 0;
  let pen = ox;
  let feat = 'aa_x';

  if (ox <= oy && ox <= oz) {
    nx = dx >= 0 ? 1 : -1;
    pen = Math.max(0, ox);
    feat = 'aa_x';
  } else if (oy <= oz) {
    ny = dy >= 0 ? 1 : -1;
    pen = Math.max(0, oy);
    feat = 'aa_y';
  } else {
    nz = dz >= 0 ? 1 : -1;
    pen = Math.max(0, oz);
    feat = 'aa_z';
  }

  // Overlap region center as deterministic contact point
  const minX = Math.max(cA.x - a.halfExtents.x, cB.x - b.halfExtents.x);
  const maxX = Math.min(cA.x + a.halfExtents.x, cB.x + b.halfExtents.x);
  const minY = Math.max(cA.y - a.halfExtents.y, cB.y - b.halfExtents.y);
  const maxY = Math.min(cA.y + a.halfExtents.y, cB.y + b.halfExtents.y);
  const minZ = Math.max(cA.z - a.halfExtents.z, cB.z - b.halfExtents.z);
  const maxZ = Math.min(cA.z + a.halfExtents.z, cB.z + b.halfExtents.z);

  const pt = vec3((minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5);
  return pushContact(out, bodyA, bodyB, pair, feat, pt, vec3(nx, ny, nz), pen, tol, deepPen);
}

// Helper for Sphere vs local axis-aligned box (shared by Sphere-AABB and Sphere-OBB)
function sphereVsLocalBox(
  localCenter: Vec3,
  radius: number,
  he: Vec3,
  tol: number,
): { hit: boolean; localPoint: Vec3; localNormalBoxToSphere: Vec3; penetration: number; feature: string } {
  const cx = Math.max(-he.x, Math.min(he.x, localCenter.x));
  const cy = Math.max(-he.y, Math.min(he.y, localCenter.y));
  const cz = Math.max(-he.z, Math.min(he.z, localCenter.z));

  const dx = localCenter.x - cx;
  const dy = localCenter.y - cy;
  const dz = localCenter.z - cz;
  const distSq = dx * dx + dy * dy + dz * dz;

  if (distSq > 1e-12) {
    if (distSq > (radius + tol) * (radius + tol)) {
      return {
        hit: false,
        localPoint: vec3(),
        localNormalBoxToSphere: vec3(),
        penetration: 0,
        feature: '',
      };
    }
    const dist = Math.sqrt(distSq);
    const inv = 1 / dist;
    return {
      hit: true,
      localPoint: vec3(cx, cy, cz),
      localNormalBoxToSphere: vec3(dx * inv, dy * inv, dz * inv),
      penetration: Math.max(0, radius - dist),
      feature: 'sb_out',
    };
  }

  // Sphere center lies inside (or exactly on surface of) box: choose minimum exit face
  const distX = he.x - Math.abs(localCenter.x);
  const distY = he.y - Math.abs(localCenter.y);
  const distZ = he.z - Math.abs(localCenter.z);

  let nx = 0;
  let ny = 0;
  let nz = 0;
  let px = localCenter.x;
  let py = localCenter.y;
  let pz = localCenter.z;
  let faceDist = distX;
  let feat = 'sb_ix';

  if (distX <= distY && distX <= distZ) {
    nx = localCenter.x >= 0 ? 1 : -1;
    px = nx * he.x;
    faceDist = distX;
    feat = 'sb_ix';
  } else if (distY <= distZ) {
    ny = localCenter.y >= 0 ? 1 : -1;
    py = ny * he.y;
    faceDist = distY;
    feat = 'sb_iy';
  } else {
    nz = localCenter.z >= 0 ? 1 : -1;
    pz = nz * he.z;
    faceDist = distZ;
    feat = 'sb_iz';
  }

  return {
    hit: true,
    localPoint: vec3(px, py, pz),
    localNormalBoxToSphere: vec3(nx, ny, nz),
    penetration: Math.max(0, radius + faceDist),
    feature: feat,
  };
}

// ---- 4. Sphere - AABB ----
function collideSphereAABB(
  out: ContactRecord[],
  bodyA: CollisionBody,
  bodyB: CollisionBody,
  pair: CandidatePair,
  sphereBody: CollisionBody,
  sphere: SphereShape,
  boxBody: CollisionBody,
  box: AABBShape,
  boxIsA: boolean,
  tol: number,
  deepPen: number,
): boolean {
  const cS = sphereBody.world.centerWorld;
  const cB = boxBody.world.centerWorld;
  const rel = vec3(cS.x - cB.x, cS.y - cB.y, cS.z - cB.z);
  const res = sphereVsLocalBox(rel, sphere.radiusM, box.halfExtents, tol);
  if (!res.hit) return true;

  const sign = boxIsA ? 1 : -1;
  const normal = vec3(
    res.localNormalBoxToSphere.x * sign,
    res.localNormalBoxToSphere.y * sign,
    res.localNormalBoxToSphere.z * sign,
  );
  const pt = vec3(cB.x + res.localPoint.x, cB.y + res.localPoint.y, cB.z + res.localPoint.z);
  return pushContact(out, bodyA, bodyB, pair, res.feature, pt, normal, res.penetration, tol, deepPen);
}

// ---- 5. Sphere - OBB ----
function collideSphereOBB(
  out: ContactRecord[],
  bodyA: CollisionBody,
  bodyB: CollisionBody,
  pair: CandidatePair,
  sphereBody: CollisionBody,
  sphere: SphereShape,
  obbBody: CollisionBody,
  obb: OBBShape,
  obbIsA: boolean,
  tol: number,
  deepPen: number,
): boolean {
  const cS = sphereBody.world.centerWorld;
  const cO = obbBody.world.centerWorld;
  const qO = obbBody.world.orientationWorld;
  const relWorld = vec3(cS.x - cO.x, cS.y - cO.y, cS.z - cO.z);
  const relLocal = worldToBodyDirInto(vec3(), qO, relWorld);

  const res = sphereVsLocalBox(relLocal, sphere.radiusM, obb.halfExtents, tol);
  if (!res.hit) return true;

  const worldNormalBoxToSphere = bodyToWorldDirInto(vec3(), qO, res.localNormalBoxToSphere);
  const worldOffset = bodyToWorldDirInto(vec3(), qO, res.localPoint);

  const sign = obbIsA ? 1 : -1;
  const normal = vec3(
    worldNormalBoxToSphere.x * sign,
    worldNormalBoxToSphere.y * sign,
    worldNormalBoxToSphere.z * sign,
  );
  const pt = vec3(cO.x + worldOffset.x, cO.y + worldOffset.y, cO.z + worldOffset.z);
  return pushContact(out, bodyA, bodyB, pair, `so_${res.feature}`, pt, normal, res.penetration, tol, deepPen);
}

// ---- 6. OBB - Plane (up to 8 corner manifold contacts for stable resting/tipping) ----
function collideOBBPlane(
  out: ContactRecord[],
  bodyA: CollisionBody,
  bodyB: CollisionBody,
  pair: CandidatePair,
  obbBody: CollisionBody,
  obb: OBBShape,
  plane: PlaneShape,
  planeIsA: boolean,
  tol: number,
  deepPen: number,
): boolean {
  const c = obbBody.world.centerWorld;
  const ax = obbBody.world.axisX;
  const ay = obbBody.world.axisY;
  const az = obbBody.world.axisZ;
  const hx = obb.halfExtents.x;
  const hy = obb.halfExtents.y;
  const hz = obb.halfExtents.z;
  const pn = plane.normal;

  // Quick center-distance early rejection using projected half-extent
  const rProj =
    Math.abs(dotVec3(pn, ax)) * hx +
    Math.abs(dotVec3(pn, ay)) * hy +
    Math.abs(dotVec3(pn, az)) * hz;
  const centerDist = dotVec3(pn, c) - plane.distanceM;
  if (centerDist > rProj + tol) return true;

  // Normal ALWAYS points A -> B: plane outward normal points Plane -> OBB.
  const sign = planeIsA ? 1 : -1;
  const normal = vec3(pn.x * sign, pn.y * sign, pn.z * sign);

  let ok = true;
  let cornerIdx = 0;
  for (let sx = -1; sx <= 1; sx += 2) {
    for (let sy = -1; sy <= 1; sy += 2) {
      for (let sz = -1; sz <= 1; sz += 2) {
        const vx = c.x + ax.x * (sx * hx) + ay.x * (sy * hy) + az.x * (sz * hz);
        const vy = c.y + ax.y * (sx * hx) + ay.y * (sy * hy) + az.y * (sz * hz);
        const vz = c.z + ax.z * (sx * hx) + ay.z * (sy * hy) + az.z * (sz * hz);
        const sd = vx * pn.x + vy * pn.y + vz * pn.z - plane.distanceM;
        if (sd <= tol) {
          const pen = Math.max(0, -sd);
          // Project midpoint between corner and plane surface
          const pt = vec3(
            vx + pn.x * (pen * 0.5),
            vy + pn.y * (pen * 0.5),
            vz + pn.z * (pen * 0.5),
          );
          if (!pushContact(out, bodyA, bodyB, pair, `op${cornerIdx}`, pt, normal, pen, tol, deepPen)) {
            ok = false;
          }
        }
        cornerIdx += 1;
      }
    }
  }
  return ok;
}

// ---- 7. OBB - OBB (Full 3D SAT over 15 axes + edge/face contact point generation) ----
function boxHalfExtentsArray(he: Vec3): [number, number, number] {
  return [he.x, he.y, he.z];
}

function getBoxAxes(body: CollisionBody): [Vec3, Vec3, Vec3] {
  return [body.world.axisX, body.world.axisY, body.world.axisZ];
}

function supportPointOnBox(
  center: Vec3,
  axes: [Vec3, Vec3, Vec3],
  he: [number, number, number],
  dir: Vec3,
): Vec3 {
  const sx = dotVec3(axes[0], dir) >= 0 ? he[0] : -he[0];
  const sy = dotVec3(axes[1], dir) >= 0 ? he[1] : -he[1];
  const sz = dotVec3(axes[2], dir) >= 0 ? he[2] : -he[2];
  return vec3(
    center.x + axes[0].x * sx + axes[1].x * sy + axes[2].x * sz,
    center.y + axes[0].y * sx + axes[1].y * sy + axes[2].y * sz,
    center.z + axes[0].z * sx + axes[1].z * sy + axes[2].z * sz,
  );
}

function closestPointOnSegmentPair(
  p1: Vec3,
  d1: Vec3,
  halfLen1: number,
  p2: Vec3,
  d2: Vec3,
  halfLen2: number,
): Vec3 {
  const rx = p1.x - p2.x;
  const ry = p1.y - p2.y;
  const rz = p1.z - p2.z;
  const a = dotVec3(d1, d1);
  const e = dotVec3(d2, d2);
  const b = dotVec3(d1, d2);
  const c = d1.x * rx + d1.y * ry + d1.z * rz;
  const f = d2.x * rx + d2.y * ry + d2.z * rz;
  const denom = a * e - b * b;

  let s = 0;
  let t = 0;
  if (denom > 1e-8) {
    s = (b * f - c * e) / denom;
    s = Math.max(-halfLen1, Math.min(halfLen1, s));
  }
  t = (b * s + f) / (e > 1e-8 ? e : 1);
  if (t < -halfLen2) {
    t = -halfLen2;
    s = Math.max(-halfLen1, Math.min(halfLen1, (b * t - c) / (a > 1e-8 ? a : 1)));
  } else if (t > halfLen2) {
    t = halfLen2;
    s = Math.max(-halfLen1, Math.min(halfLen1, (b * t - c) / (a > 1e-8 ? a : 1)));
  }

  const c1x = p1.x + d1.x * s;
  const c1y = p1.y + d1.y * s;
  const c1z = p1.z + d1.z * s;
  const c2x = p2.x + d2.x * t;
  const c2y = p2.y + d2.y * t;
  const c2z = p2.z + d2.z * t;
  return vec3((c1x + c2x) * 0.5, (c1y + c2y) * 0.5, (c1z + c2z) * 0.5);
}

function supportEdgeMidpoint(
  center: Vec3,
  axes: [Vec3, Vec3, Vec3],
  he: [number, number, number],
  dir: Vec3,
  axisIdx: number,
): Vec3 {
  let px = center.x;
  let py = center.y;
  let pz = center.z;
  for (let i = 0; i < 3; i += 1) {
    if (i === axisIdx) continue;
    const s = dotVec3(axes[i], dir) >= 0 ? he[i] : -he[i];
    px += axes[i].x * s;
    py += axes[i].y * s;
    pz += axes[i].z * s;
  }
  return vec3(px, py, pz);
}

/**
 * Shared oriented-box SAT solver handling both OBB–OBB and OBB–AABB
 * (AABB is treated seamlessly with identity world axes).
 */
function collideOrientedBoxes(
  out: ContactRecord[],
  bodyA: CollisionBody,
  bodyB: CollisionBody,
  pair: CandidatePair,
  heAVec: Vec3,
  heBVec: Vec3,
  tol: number,
  deepPen: number,
): boolean {
  const cA = bodyA.world.centerWorld;
  const cB = bodyB.world.centerWorld;
  const axesA = getBoxAxes(bodyA);
  const axesB = getBoxAxes(bodyB);
  const heA = boxHalfExtentsArray(heAVec);
  const heB = boxHalfExtentsArray(heBVec);

  const t = vec3(cB.x - cA.x, cB.y - cA.y, cB.z - cA.z);

  let minOverlap = Infinity;
  let minComparisonOverlap = Infinity;
  let bestAxis = vec3(1, 0, 0);
  let bestAxisId = -1;

  // Helper testing one candidate separating axis (rawAxis need not be unit length)
  const testAxis = (ax: number, ay: number, az: number, axisId: number, isEdgeEdge: boolean): boolean => {
    const len = Math.sqrt(ax * ax + ay * ay + az * az);
    if (!Number.isFinite(len) || len < PARALLEL_AXIS_EPSILON) {
      return true; // Degenerate/parallel edge cross product — skip safely
    }
    const inv = 1 / len;
    const lx = ax * inv;
    const ly = ay * inv;
    const lz = az * inv;

    const rA =
      Math.abs(axesA[0].x * lx + axesA[0].y * ly + axesA[0].z * lz) * heA[0] +
      Math.abs(axesA[1].x * lx + axesA[1].y * ly + axesA[1].z * lz) * heA[1] +
      Math.abs(axesA[2].x * lx + axesA[2].y * ly + axesA[2].z * lz) * heA[2];
    const rB =
      Math.abs(axesB[0].x * lx + axesB[0].y * ly + axesB[0].z * lz) * heB[0] +
      Math.abs(axesB[1].x * lx + axesB[1].y * ly + axesB[1].z * lz) * heB[1] +
      Math.abs(axesB[2].x * lx + axesB[2].y * ly + axesB[2].z * lz) * heB[2];

    const dist = Math.abs(t.x * lx + t.y * ly + t.z * lz);
    const overlap = rA + rB - dist;
    if (overlap < -tol) {
      return false; // Separating axis found
    }

    const comparisonOverlap = isEdgeEdge ? overlap * OBB_EDGE_BIAS : overlap;
    if (comparisonOverlap < minComparisonOverlap) {
      minComparisonOverlap = comparisonOverlap;
      minOverlap = overlap;
      bestAxisId = axisId;
      // Ensure normal strictly points from A -> B
      const sign = t.x * lx + t.y * ly + t.z * lz >= 0 ? 1 : -1;
      bestAxis = vec3(lx * sign, ly * sign, lz * sign);
    }
    return true;
  };

  // 3 face normals of A
  for (let i = 0; i < 3; i += 1) {
    if (!testAxis(axesA[i].x, axesA[i].y, axesA[i].z, i, false)) return true;
  }
  // 3 face normals of B
  for (let j = 0; j < 3; j += 1) {
    if (!testAxis(axesB[j].x, axesB[j].y, axesB[j].z, 3 + j, false)) return true;
  }
  // 9 edge-edge cross products
  for (let i = 0; i < 3; i += 1) {
    const a = axesA[i];
    for (let j = 0; j < 3; j += 1) {
      const b = axesB[j];
      const cx = a.y * b.z - a.z * b.y;
      const cy = a.z * b.x - a.x * b.z;
      const cz = a.x * b.y - a.y * b.x;
      if (!testAxis(cx, cy, cz, 6 + i * 3 + j, true)) return true;
    }
  }

  if (bestAxisId < 0 || !Number.isFinite(minOverlap)) {
    return false;
  }

  const penetration = Math.max(0, minOverlap);

  // Edge-edge contact: midpoint of closest points between the two supporting edges
  if (bestAxisId >= 6) {
    const eIdx = bestAxisId - 6;
    const iA = Math.floor(eIdx / 3);
    const iB = eIdx % 3;
    const pA = supportEdgeMidpoint(cA, axesA, heA, bestAxis, iA);
    const negN = vec3(-bestAxis.x, -bestAxis.y, -bestAxis.z);
    const pB = supportEdgeMidpoint(cB, axesB, heB, negN, iB);
    const pt = closestPointOnSegmentPair(pA, axesA[iA], heA[iA], pB, axesB[iB], heB[iB]);
    return pushContact(out, bodyA, bodyB, pair, `oo_e${eIdx}`, pt, bestAxis, penetration, tol, deepPen);
  }

  // Face-vertex/face manifold contact:
  // Emit penetrating corners of the incident box onto the reference face (capped to 4 for stability)
  const refIsA = bestAxisId < 3;
  const refAxisIdx = refIsA ? bestAxisId : bestAxisId - 3;
  const refCenter = refIsA ? cA : cB;
  const refAxes = refIsA ? axesA : axesB;
  const refHe = refIsA ? heA : heB;
  const incCenter = refIsA ? cB : cA;
  const incAxes = refIsA ? axesB : axesA;
  const incHe = refIsA ? heB : heA;

  // Outward normal of reference face toward incident box
  const refNormal = refIsA ? bestAxis : vec3(-bestAxis.x, -bestAxis.y, -bestAxis.z);
  const faceDist = refHe[refAxisIdx];
  const planeD = dotVec3(refNormal, refCenter) + faceDist;

  // Orthogonal tangent indices of reference face
  const t1Idx = (refAxisIdx + 1) % 3;
  const t2Idx = (refAxisIdx + 2) % 3;
  const refT1 = refAxes[t1Idx];
  const refT2 = refAxes[t2Idx];
  const refHeT1 = refHe[t1Idx];
  const refHeT2 = refHe[t2Idx];

  const faceCandidates: Array<{ pt: Vec3; pen: number; cornerIdx: number }> = [];
  let cIdx = 0;
  for (let sx = -1; sx <= 1; sx += 2) {
    for (let sy = -1; sy <= 1; sy += 2) {
      for (let sz = -1; sz <= 1; sz += 2) {
        const vx = incCenter.x + incAxes[0].x * (sx * incHe[0]) + incAxes[1].x * (sy * incHe[1]) + incAxes[2].x * (sz * incHe[2]);
        const vy = incCenter.y + incAxes[0].y * (sx * incHe[0]) + incAxes[1].y * (sy * incHe[1]) + incAxes[2].y * (sz * incHe[2]);
        const vz = incCenter.z + incAxes[0].z * (sx * incHe[0]) + incAxes[1].z * (sy * incHe[1]) + incAxes[2].z * (sz * incHe[2]);

        const sd = vx * refNormal.x + vy * refNormal.y + vz * refNormal.z - planeD;
        if (sd <= tol) {
          // Check vertex projects within reference face footprint (small margin)
          const rx = vx - refCenter.x;
          const ry = vy - refCenter.y;
          const rz = vz - refCenter.z;
          const u1 = rx * refT1.x + ry * refT1.y + rz * refT1.z;
          const u2 = rx * refT2.x + ry * refT2.y + rz * refT2.z;
          if (Math.abs(u1) <= refHeT1 + tol + 0.02 && Math.abs(u2) <= refHeT2 + tol + 0.02) {
            const pDepth = Math.max(0, -sd);
            // Clamp point onto midpoint along reference normal
            faceCandidates.push({
              pt: vec3(
                vx + refNormal.x * (pDepth * 0.5),
                vy + refNormal.y * (pDepth * 0.5),
                vz + refNormal.z * (pDepth * 0.5),
              ),
              pen: pDepth,
              cornerIdx: cIdx,
            });
          }
        }
        cIdx += 1;
      }
    }
  }

  if (faceCandidates.length > 0) {
    // Keep up to 4 deepest contacts deterministically
    faceCandidates.sort((p1, p2) => (p2.pen !== p1.pen ? p2.pen - p1.pen : p1.cornerIdx - p2.cornerIdx));
    const count = Math.min(4, faceCandidates.length);
    let ok = true;
    for (let k = 0; k < count; k += 1) {
      const fc = faceCandidates[k];
      if (!pushContact(out, bodyA, bodyB, pair, `oo_f${bestAxisId}_${fc.cornerIdx}`, fc.pt, bestAxis, fc.pen, tol, deepPen)) {
        ok = false;
      }
    }
    return ok;
  }

  // Fallback support midpoint (guarantees contact when deep vertex slightly misses footprint margin)
  const supA = supportPointOnBox(cA, axesA, heA, bestAxis);
  const supB = supportPointOnBox(cB, axesB, heB, vec3(-bestAxis.x, -bestAxis.y, -bestAxis.z));
  const pt = vec3((supA.x + supB.x) * 0.5, (supA.y + supB.y) * 0.5, (supA.z + supB.z) * 0.5);
  return pushContact(out, bodyA, bodyB, pair, `oo_s${bestAxisId}`, pt, bestAxis, penetration, tol, deepPen);
}

/**
 * Dispatches narrow-phase contact generation over broad-phase candidate pairs.
 * Supports all 7 required exact pairs (plus OBB–AABB seamlessly):
 * Sphere–Sphere, Sphere–Plane, AABB–AABB, OBB–OBB, Sphere–AABB, Sphere–OBB, OBB–Plane.
 */
export function runNarrowPhase(
  bodies: readonly CollisionBody[],
  candidates: readonly CandidatePair[],
  outContacts: ContactRecord[],
  options: NarrowPhaseOptions = {},
): NarrowPhaseResult {
  const tol = options.toleranceM ?? DEFAULT_CONTACT_TOLERANCE_M;
  const deepPen = options.deepPenetrationThresholdM ?? DEFAULT_DEEP_PENETRATION_M;
  outContacts.length = 0;

  let testsRun = 0;
  let failures = 0;

  for (let i = 0; i < candidates.length; i += 1) {
    const pair = candidates[i];
    const bodyA = bodies[pair.bodyAIndex];
    const bodyB = bodies[pair.bodyBIndex];
    if (!bodyA || !bodyB) {
      failures += 1;
      continue;
    }

    testsRun += 1;
    const tA = bodyA.shape.type;
    const tB = bodyB.shape.type;
    let ok = true;

    if (tA === 'sphere' && tB === 'sphere') {
      ok = collideSphereSphere(outContacts, bodyA, bodyB, pair, bodyA.shape, bodyB.shape, tol, deepPen);
    } else if (tA === 'plane' && tB === 'sphere') {
      ok = collideSpherePlane(outContacts, bodyA, bodyB, pair, bodyB, bodyB.shape, bodyA.shape, true, tol, deepPen);
    } else if (tA === 'sphere' && tB === 'plane') {
      ok = collideSpherePlane(outContacts, bodyA, bodyB, pair, bodyA, bodyA.shape, bodyB.shape, false, tol, deepPen);
    } else if (tA === 'aabb' && tB === 'aabb') {
      ok = collideAABBAABB(outContacts, bodyA, bodyB, pair, bodyA.shape, bodyB.shape, tol, deepPen);
    } else if (tA === 'obb' && tB === 'obb') {
      ok = collideOrientedBoxes(outContacts, bodyA, bodyB, pair, bodyA.shape.halfExtents, bodyB.shape.halfExtents, tol, deepPen);
    } else if (tA === 'aabb' && tB === 'obb') {
      ok = collideOrientedBoxes(outContacts, bodyA, bodyB, pair, bodyA.shape.halfExtents, bodyB.shape.halfExtents, tol, deepPen);
    } else if (tA === 'obb' && tB === 'aabb') {
      ok = collideOrientedBoxes(outContacts, bodyA, bodyB, pair, bodyA.shape.halfExtents, bodyB.shape.halfExtents, tol, deepPen);
    } else if (tA === 'aabb' && tB === 'sphere') {
      ok = collideSphereAABB(outContacts, bodyA, bodyB, pair, bodyB, bodyB.shape, bodyA, bodyA.shape, true, tol, deepPen);
    } else if (tA === 'sphere' && tB === 'aabb') {
      ok = collideSphereAABB(outContacts, bodyA, bodyB, pair, bodyA, bodyA.shape, bodyB, bodyB.shape, false, tol, deepPen);
    } else if (tA === 'obb' && tB === 'sphere') {
      ok = collideSphereOBB(outContacts, bodyA, bodyB, pair, bodyB, bodyB.shape, bodyA, bodyA.shape, true, tol, deepPen);
    } else if (tA === 'sphere' && tB === 'obb') {
      ok = collideSphereOBB(outContacts, bodyA, bodyB, pair, bodyA, bodyA.shape, bodyB, bodyB.shape, false, tol, deepPen);
    } else if (tA === 'plane' && tB === 'obb') {
      ok = collideOBBPlane(outContacts, bodyA, bodyB, pair, bodyB, bodyB.shape, bodyA.shape, true, tol, deepPen);
    } else if (tA === 'obb' && tB === 'plane') {
      ok = collideOBBPlane(outContacts, bodyA, bodyB, pair, bodyA, bodyA.shape, bodyB.shape, false, tol, deepPen);
    } else if (tA === 'plane' && tB === 'aabb') {
      ok = collideOBBPlane(outContacts, bodyA, bodyB, pair, bodyB, {
        type: 'obb',
        localCenter: bodyB.shape.localCenter,
        localOrientation: { x: 0, y: 0, z: 0, w: 1 },
        halfExtents: bodyB.shape.halfExtents,
      }, bodyA.shape, true, tol, deepPen);
    } else if (tA === 'aabb' && tB === 'plane') {
      ok = collideOBBPlane(outContacts, bodyA, bodyB, pair, bodyA, {
        type: 'obb',
        localCenter: bodyA.shape.localCenter,
        localOrientation: { x: 0, y: 0, z: 0, w: 1 },
        halfExtents: bodyA.shape.halfExtents,
      }, bodyB.shape, false, tol, deepPen);
    }

    if (!ok) {
      failures += 1;
    }
  }

  return {
    contacts: outContacts,
    testsRun,
    contactGenerationFailures: failures,
  };
}
