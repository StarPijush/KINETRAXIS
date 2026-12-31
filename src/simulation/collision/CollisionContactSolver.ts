import {
  dotVec3,
  isFiniteVec3,
  lengthVec3,
  mulMat3Vec3Into,
  vec3,
  type Vec3,
} from '../dynamics/CoordinateTransforms';
import type {
  CollisionBody,
  CollisionSolverConfig,
  CombinedContactMaterial,
  ContactRecord,
} from './CollisionTypes';
import { combineContactMaterials } from './ContactMaterials';

export const DEFAULT_COLLISION_SOLVER_CONFIG: Readonly<CollisionSolverConfig> = Object.freeze({
  solverIterations: 6,
  restitutionThresholdMS: 0.8,
  penetrationSlopM: 0.005,
  positionCorrectionPercent: 0.35,
  maxPositionCorrectionPerStepM: 0.05,
  deepPenetrationThresholdM: 0.05,
});

interface PreparedContact {
  record: ContactRecord;
  bodyA: CollisionBody;
  bodyB: CollisionBody;
  material: CombinedContactMaterial;
  rA: Vec3;
  rB: Vec3;
  normal: Vec3;
  t1: Vec3;
  t2: Vec3;
  normalEffMassInv: number;
  t1EffMassInv: number;
  t2EffMassInv: number;
  restitutionBiasMS: number;
  accumNormalImpulse: number;
  accumTangent1Impulse: number;
  accumTangent2Impulse: number;
}

export interface SolveContactsResult {
  totalNormalImpulseNS: number;
  totalFrictionImpulseNS: number;
  maxNormalImpulseNS: number;
  maxFrictionImpulseNS: number;
  touchedBodyIndices: Set<number>;
}

const SCRATCH_RXN = vec3();
const SCRATCH_IRXN = vec3();
const SCRATCH_ANG = vec3();

function computeOrthonormalTangents(normal: Vec3): { t1: Vec3; t2: Vec3 } {
  // Deterministic basis perpendicular to normal (branch on smallest component)
  let ax = 1;
  let ay = 0;
  let az = 0;
  if (Math.abs(normal.x) > 0.7) {
    ax = 0;
    ay = 1;
    az = 0;
  }
  const d = ax * normal.x + ay * normal.y + az * normal.z;
  let tx = ax - d * normal.x;
  let ty = ay - d * normal.y;
  let tz = az - d * normal.z;
  const len1 = Math.sqrt(tx * tx + ty * ty + tz * tz);
  if (len1 > 1e-8) {
    const inv = 1 / len1;
    tx *= inv;
    ty *= inv;
    tz *= inv;
  }
  const t1 = vec3(tx, ty, tz);
  const t2 = vec3(
    normal.y * t1.z - normal.z * t1.y,
    normal.z * t1.x - normal.x * t1.z,
    normal.x * t1.y - normal.y * t1.x,
  );
  return { t1, t2 };
}

function effectiveMassInvAlongDir(
  bodyA: CollisionBody,
  bodyB: CollisionBody,
  rA: Vec3,
  rB: Vec3,
  dir: Vec3,
): number {
  let invMass = bodyA.inverseMassKg + bodyB.inverseMassKg;

  if (bodyA.mobility === 'dynamic' && bodyA.inverseMassKg > 0) {
    SCRATCH_RXN.x = rA.y * dir.z - rA.z * dir.y;
    SCRATCH_RXN.y = rA.z * dir.x - rA.x * dir.z;
    SCRATCH_RXN.z = rA.x * dir.y - rA.y * dir.x;
    mulMat3Vec3Into(SCRATCH_IRXN, bodyA.worldInverseInertia, SCRATCH_RXN);
    SCRATCH_ANG.x = SCRATCH_IRXN.y * rA.z - SCRATCH_IRXN.z * rA.y;
    SCRATCH_ANG.y = SCRATCH_IRXN.z * rA.x - SCRATCH_IRXN.x * rA.z;
    SCRATCH_ANG.z = SCRATCH_IRXN.x * rA.y - SCRATCH_IRXN.y * rA.x;
    invMass += dotVec3(SCRATCH_ANG, dir);
  }

  if (bodyB.mobility === 'dynamic' && bodyB.inverseMassKg > 0) {
    SCRATCH_RXN.x = rB.y * dir.z - rB.z * dir.y;
    SCRATCH_RXN.y = rB.z * dir.x - rB.x * dir.z;
    SCRATCH_RXN.z = rB.x * dir.y - rB.y * dir.x;
    mulMat3Vec3Into(SCRATCH_IRXN, bodyB.worldInverseInertia, SCRATCH_RXN);
    SCRATCH_ANG.x = SCRATCH_IRXN.y * rB.z - SCRATCH_IRXN.z * rB.y;
    SCRATCH_ANG.y = SCRATCH_IRXN.z * rB.x - SCRATCH_IRXN.x * rB.z;
    SCRATCH_ANG.z = SCRATCH_IRXN.x * rB.y - SCRATCH_IRXN.y * rB.x;
    invMass += dotVec3(SCRATCH_ANG, dir);
  }

  return invMass;
}

function applyImpulse(
  body: CollisionBody,
  r: Vec3,
  impulseX: number,
  impulseY: number,
  impulseZ: number,
  sign: 1 | -1,
): void {
  if (body.mobility !== 'dynamic' || body.inverseMassKg <= 0) return;

  const jx = impulseX * sign;
  const jy = impulseY * sign;
  const jz = impulseZ * sign;

  body.linearVelocityWorldMS.x += jx * body.inverseMassKg;
  body.linearVelocityWorldMS.y += jy * body.inverseMassKg;
  body.linearVelocityWorldMS.z += jz * body.inverseMassKg;

  // Angular impulse: tau = r × J, deltaOmega = I_world^-1 * tau
  SCRATCH_RXN.x = r.y * jz - r.z * jy;
  SCRATCH_RXN.y = r.z * jx - r.x * jz;
  SCRATCH_RXN.z = r.x * jy - r.y * jx;
  mulMat3Vec3Into(SCRATCH_ANG, body.worldInverseInertia, SCRATCH_RXN);
  body.angularVelocityWorldRadS.x += SCRATCH_ANG.x;
  body.angularVelocityWorldRadS.y += SCRATCH_ANG.y;
  body.angularVelocityWorldRadS.z += SCRATCH_ANG.z;
}

function relativeVelocityAtContact(
  bodyA: CollisionBody,
  bodyB: CollisionBody,
  rA: Vec3,
  rB: Vec3,
): Vec3 {
  const vAx =
    bodyA.linearVelocityWorldMS.x +
    (bodyA.angularVelocityWorldRadS.y * rA.z - bodyA.angularVelocityWorldRadS.z * rA.y);
  const vAy =
    bodyA.linearVelocityWorldMS.y +
    (bodyA.angularVelocityWorldRadS.z * rA.x - bodyA.angularVelocityWorldRadS.x * rA.z);
  const vAz =
    bodyA.linearVelocityWorldMS.z +
    (bodyA.angularVelocityWorldRadS.x * rA.y - bodyA.angularVelocityWorldRadS.y * rA.x);

  const vBx =
    bodyB.linearVelocityWorldMS.x +
    (bodyB.angularVelocityWorldRadS.y * rB.z - bodyB.angularVelocityWorldRadS.z * rB.y);
  const vBy =
    bodyB.linearVelocityWorldMS.y +
    (bodyB.angularVelocityWorldRadS.z * rB.x - bodyB.angularVelocityWorldRadS.x * rB.z);
  const vBz =
    bodyB.linearVelocityWorldMS.z +
    (bodyB.angularVelocityWorldRadS.x * rB.y - bodyB.angularVelocityWorldRadS.y * rB.x);

  return vec3(vBx - vAx, vBy - vAy, vBz - vAz);
}

/**
 * Deterministic sequential-impulse rigid-body contact solver:
 * - Normal impulse strictly along `normalWorld` (pointing A -> B)
 * - Restitution applied ONLY when closing speed exceeds `restitutionThresholdMS`
 * - Static & dynamic Coulomb friction cone in orthonormal tangent plane (t1, t2)
 * - Angular response via world-space inverse inertia tensor
 * - Bounded slop-based positional correction (without injecting artificial velocity)
 */
export function solveContacts(
  bodies: readonly CollisionBody[],
  contacts: ContactRecord[],
  config: CollisionSolverConfig = DEFAULT_COLLISION_SOLVER_CONFIG,
): SolveContactsResult {
  const touchedBodyIndices = new Set<number>();
  if (contacts.length === 0) {
    return {
      totalNormalImpulseNS: 0,
      totalFrictionImpulseNS: 0,
      maxNormalImpulseNS: 0,
      maxFrictionImpulseNS: 0,
      touchedBodyIndices,
    };
  }

  const prepared: PreparedContact[] = [];
  for (let i = 0; i < contacts.length; i += 1) {
    const rec = contacts[i];
    const bodyA = bodies[rec.bodyAIndex];
    const bodyB = bodies[rec.bodyBIndex];
    if (!bodyA || !bodyB) continue;
    if (bodyA.mobility === 'static' && bodyB.mobility === 'static') continue;

    const invMassSum = bodyA.inverseMassKg + bodyB.inverseMassKg;
    if (invMassSum <= 0) continue;

    const rA = vec3(
      rec.pointWorldM.x - bodyA.positionWorldM.x,
      rec.pointWorldM.y - bodyA.positionWorldM.y,
      rec.pointWorldM.z - bodyA.positionWorldM.z,
    );
    const rB = vec3(
      rec.pointWorldM.x - bodyB.positionWorldM.x,
      rec.pointWorldM.y - bodyB.positionWorldM.y,
      rec.pointWorldM.z - bodyB.positionWorldM.z,
    );

    const n = rec.normalWorld;
    const kn = effectiveMassInvAlongDir(bodyA, bodyB, rA, rB, n);
    if (!Number.isFinite(kn) || kn <= 1e-12) continue;

    const { t1, t2 } = computeOrthonormalTangents(n);
    const kt1 = effectiveMassInvAlongDir(bodyA, bodyB, rA, rB, t1);
    const kt2 = effectiveMassInvAlongDir(bodyA, bodyB, rA, rB, t2);

    const material = combineContactMaterials(bodyA.material, bodyB.material);

    // Precompute restitution velocity bias once from pre-solve closing speed
    const vRelInit = relativeVelocityAtContact(bodyA, bodyB, rA, rB);
    const vnInit = dotVec3(vRelInit, n);
    const restitutionBiasMS =
      -vnInit > config.restitutionThresholdMS ? material.restitution * -vnInit : 0;

    prepared.push({
      record: rec,
      bodyA,
      bodyB,
      material,
      rA,
      rB,
      normal: n,
      t1,
      t2,
      normalEffMassInv: kn,
      t1EffMassInv: kt1,
      t2EffMassInv: kt2,
      restitutionBiasMS,
      accumNormalImpulse: 0,
      accumTangent1Impulse: 0,
      accumTangent2Impulse: 0,
    });
  }

  // Velocity sequential impulse iterations
  const iterations = Math.max(1, Math.floor(config.solverIterations));
  for (let iter = 0; iter < iterations; iter += 1) {
    for (let i = 0; i < prepared.length; i += 1) {
      const c = prepared[i];
      const vRel = relativeVelocityAtContact(c.bodyA, c.bodyB, c.rA, c.rB);
      const vn = dotVec3(vRel, c.normal);

      // Normal impulse: closing when vn < 0 (since normal points A -> B)
      const dJn = -(vn - c.restitutionBiasMS) / c.normalEffMassInv;
      const prevJn = c.accumNormalImpulse;
      const newJn = Math.max(0, prevJn + dJn);
      const appliedJn = newJn - prevJn;
      c.accumNormalImpulse = newJn;

      if (appliedJn !== 0 && Number.isFinite(appliedJn)) {
        applyImpulse(
          c.bodyA,
          c.rA,
          c.normal.x * appliedJn,
          c.normal.y * appliedJn,
          c.normal.z * appliedJn,
          -1,
        );
        applyImpulse(
          c.bodyB,
          c.rB,
          c.normal.x * appliedJn,
          c.normal.y * appliedJn,
          c.normal.z * appliedJn,
          1,
        );
        touchedBodyIndices.add(c.record.bodyAIndex);
        touchedBodyIndices.add(c.record.bodyBIndex);
      }

      // Coulomb friction impulse in orthonormal tangent basis (t1, t2)
      if (c.material.staticFriction > 0 && newJn > 0) {
        const vRelPost = relativeVelocityAtContact(c.bodyA, c.bodyB, c.rA, c.rB);
        const vt1 = dotVec3(vRelPost, c.t1);
        const vt2 = dotVec3(vRelPost, c.t2);

        const dJt1 = c.t1EffMassInv > 1e-12 ? -vt1 / c.t1EffMassInv : 0;
        const dJt2 = c.t2EffMassInv > 1e-12 ? -vt2 / c.t2EffMassInv : 0;

        const prevJt1 = c.accumTangent1Impulse;
        const prevJt2 = c.accumTangent2Impulse;
        let newJt1 = prevJt1 + dJt1;
        let newJt2 = prevJt2 + dJt2;

        const mag = Math.sqrt(newJt1 * newJt1 + newJt2 * newJt2);
        const maxStatic = c.material.staticFriction * newJn;
        if (mag > maxStatic && mag > 1e-12) {
          const maxDynamic = c.material.dynamicFriction * newJn;
          const scale = maxDynamic / mag;
          newJt1 *= scale;
          newJt2 *= scale;
        }

        const appJt1 = newJt1 - prevJt1;
        const appJt2 = newJt2 - prevJt2;
        c.accumTangent1Impulse = newJt1;
        c.accumTangent2Impulse = newJt2;

        const fx = c.t1.x * appJt1 + c.t2.x * appJt2;
        const fy = c.t1.y * appJt1 + c.t2.y * appJt2;
        const fz = c.t1.z * appJt1 + c.t2.z * appJt2;

        if ((fx !== 0 || fy !== 0 || fz !== 0) && Number.isFinite(fx) && Number.isFinite(fy) && Number.isFinite(fz)) {
          applyImpulse(c.bodyA, c.rA, fx, fy, fz, -1);
          applyImpulse(c.bodyB, c.rB, fx, fy, fz, 1);
          touchedBodyIndices.add(c.record.bodyAIndex);
          touchedBodyIndices.add(c.record.bodyBIndex);
        }
      }
    }
  }

  // Bounded positional correction (slop + percent, clamped per body per step)
  const bodyCorrections = new Map<number, Vec3>();
  const slop = Math.max(0, config.penetrationSlopM);
  const percent = Math.max(0, Math.min(1, config.positionCorrectionPercent));
  const maxCorr = Math.max(0, config.maxPositionCorrectionPerStepM);

  for (let i = 0; i < prepared.length; i += 1) {
    const c = prepared[i];
    const excessPen = c.record.penetrationM - slop;
    if (excessPen <= 0) continue;

    const invMassSum = c.bodyA.inverseMassKg + c.bodyB.inverseMassKg;
    if (invMassSum <= 0) continue;

    const corrMag = Math.min(maxCorr, (excessPen / invMassSum) * percent);
    if (corrMag <= 0 || !Number.isFinite(corrMag)) continue;

    if (c.bodyA.mobility === 'dynamic' && c.bodyA.inverseMassKg > 0) {
      let acc = bodyCorrections.get(c.record.bodyAIndex);
      if (!acc) {
        acc = vec3();
        bodyCorrections.set(c.record.bodyAIndex, acc);
      }
      const scaleA = -corrMag * c.bodyA.inverseMassKg;
      acc.x += c.normal.x * scaleA;
      acc.y += c.normal.y * scaleA;
      acc.z += c.normal.z * scaleA;
    }
    if (c.bodyB.mobility === 'dynamic' && c.bodyB.inverseMassKg > 0) {
      let acc = bodyCorrections.get(c.record.bodyBIndex);
      if (!acc) {
        acc = vec3();
        bodyCorrections.set(c.record.bodyBIndex, acc);
      }
      const scaleB = corrMag * c.bodyB.inverseMassKg;
      acc.x += c.normal.x * scaleB;
      acc.y += c.normal.y * scaleB;
      acc.z += c.normal.z * scaleB;
    }
  }

  for (const [bodyIdx, delta] of bodyCorrections.entries()) {
    const body = bodies[bodyIdx];
    if (!body || body.mobility !== 'dynamic') continue;
    const mag = lengthVec3(delta);
    if (!Number.isFinite(mag) || mag <= 1e-12) continue;
    const clampScale = mag > maxCorr ? maxCorr / mag : 1;
    body.positionWorldM.x += delta.x * clampScale;
    body.positionWorldM.y += delta.y * clampScale;
    body.positionWorldM.z += delta.z * clampScale;
    touchedBodyIndices.add(bodyIdx);
  }

  // Write solved impulse telemetry back to ContactRecords & sanitize non-finite guards
  let totalNormalImpulseNS = 0;
  let totalFrictionImpulseNS = 0;
  let maxNormalImpulseNS = 0;
  let maxFrictionImpulseNS = 0;

  for (let i = 0; i < prepared.length; i += 1) {
    const c = prepared[i];
    const jn = c.accumNormalImpulse;
    const jt = Math.sqrt(
      c.accumTangent1Impulse * c.accumTangent1Impulse +
      c.accumTangent2Impulse * c.accumTangent2Impulse,
    );
    c.record.normalImpulseNS = jn;
    c.record.frictionImpulseNS = jt;
    totalNormalImpulseNS += jn;
    totalFrictionImpulseNS += jt;
    if (jn > maxNormalImpulseNS) maxNormalImpulseNS = jn;
    if (jt > maxFrictionImpulseNS) maxFrictionImpulseNS = jt;

    // Last-resort finite guard
    if (!isFiniteVec3(c.bodyA.linearVelocityWorldMS)) {
      c.bodyA.linearVelocityWorldMS.x = 0;
      c.bodyA.linearVelocityWorldMS.y = 0;
      c.bodyA.linearVelocityWorldMS.z = 0;
    }
    if (!isFiniteVec3(c.bodyA.angularVelocityWorldRadS)) {
      c.bodyA.angularVelocityWorldRadS.x = 0;
      c.bodyA.angularVelocityWorldRadS.y = 0;
      c.bodyA.angularVelocityWorldRadS.z = 0;
    }
    if (!isFiniteVec3(c.bodyB.linearVelocityWorldMS)) {
      c.bodyB.linearVelocityWorldMS.x = 0;
      c.bodyB.linearVelocityWorldMS.y = 0;
      c.bodyB.linearVelocityWorldMS.z = 0;
    }
    if (!isFiniteVec3(c.bodyB.angularVelocityWorldRadS)) {
      c.bodyB.angularVelocityWorldRadS.x = 0;
      c.bodyB.angularVelocityWorldRadS.y = 0;
      c.bodyB.angularVelocityWorldRadS.z = 0;
    }
  }

  return {
    totalNormalImpulseNS,
    totalFrictionImpulseNS,
    maxNormalImpulseNS,
    maxFrictionImpulseNS,
    touchedBodyIndices,
  };
}
