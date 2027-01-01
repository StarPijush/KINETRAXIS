import {
  copyVec3,
  crossVec3Into,
  isFiniteQuat,
  isFiniteVec3,
  mulMat3Vec3Into,
  normalizeQuatInto,
  setVec3,
  vec3,
  type Mat3,
  type Vec3,
} from './CoordinateTransforms';
import { createZeroMat3 } from './InertiaTensor';
import { updateWorldInertiaTensors, type RigidBodyState } from './RigidBody';

/**
 * Semi-implicit (symplectic) Euler 6-DOF rigid-body integrator.
 *
 * Equations of motion in world space:
 *   a = F / m
 *   v(t+dt) = v(t) + a * dt
 *   p(t+dt) = p(t) + v(t+dt) * dt
 *
 *   I_w = R * I_b * R^T,   I_w^-1 = R * I_b^-1 * R^T
 *   α = I_w^-1 * (τ - ω × (I_w * ω))
 *   ω(t+dt) = ω(t) + α * dt
 *   dq/dt = 0.5 * (ω_x, ω_y, ω_z, 0) ⊗ q
 *   q(t+dt) = normalize(q(t) + dq/dt * dt)
 *
 * Assumptions & limitations:
 * - Fixed small timestep (default 1/120 s) so symplectic Euler preserves energy
 *   boundedly for stiff spring-damper suspension modes (ω_n * dt << 1).
 * - Gyroscopic term ω × (I·ω) is evaluated explicitly at step start.
 * - Angular & linear states guard against NaN/Infinity propagation without hiding
 *   normal physics behavior.
 */
export class RigidBodyIntegrator {
  private readonly scratchRot: Mat3 = createZeroMat3();
  private readonly scratchIwOmega: Vec3 = vec3();
  private readonly scratchGyro: Vec3 = vec3();
  private readonly scratchNetTorque: Vec3 = vec3();

  public integrate(
    body: RigidBodyState,
    forceWorldN: Vec3,
    torqueWorldNm: Vec3,
    dtS: number,
    effectiveMassKg?: number,
  ): { sanitized: boolean } {
    if (!Number.isFinite(dtS) || dtS <= 0) {
      return { sanitized: false };
    }

    let sanitized = false;
    const fx = Number.isFinite(forceWorldN.x) ? forceWorldN.x : ((sanitized = true), 0);
    const fy = Number.isFinite(forceWorldN.y) ? forceWorldN.y : ((sanitized = true), 0);
    const fz = Number.isFinite(forceWorldN.z) ? forceWorldN.z : ((sanitized = true), 0);
    const tx = Number.isFinite(torqueWorldNm.x) ? torqueWorldNm.x : ((sanitized = true), 0);
    const ty = Number.isFinite(torqueWorldNm.y) ? torqueWorldNm.y : ((sanitized = true), 0);
    const tz = Number.isFinite(torqueWorldNm.z) ? torqueWorldNm.z : ((sanitized = true), 0);

    setVec3(body.totalForceWorldN, fx, fy, fz);
    setVec3(body.totalTorqueWorldNm, tx, ty, tz);

    // Ensure world-space inertia reflects current orientation before computing α
    updateWorldInertiaTensors(body, this.scratchRot);

    // 1. Linear acceleration: a = F / m_eff (without mutating baseline body.massKg)
    const invMass =
      effectiveMassKg !== undefined && Number.isFinite(effectiveMassKg) && effectiveMassKg > 0
        ? 1 / effectiveMassKg
        : body.inverseMassKg;
    const ax = fx * invMass;
    const ay = fy * invMass;
    const az = fz * invMass;
    setVec3(body.linearAccelerationWorldMS2, ax, ay, az);

    // 2. Angular acceleration: α = I_w^-1 * (τ - ω × (I_w * ω))
    mulMat3Vec3Into(this.scratchIwOmega, body.worldInertia, body.angularVelocityWorldRadS);
    crossVec3Into(this.scratchGyro, body.angularVelocityWorldRadS, this.scratchIwOmega);
    this.scratchNetTorque.x = tx - this.scratchGyro.x;
    this.scratchNetTorque.y = ty - this.scratchGyro.y;
    this.scratchNetTorque.z = tz - this.scratchGyro.z;
    mulMat3Vec3Into(
      body.angularAccelerationWorldRadS2,
      body.worldInverseInertia,
      this.scratchNetTorque,
    );

    // 3. Semi-implicit velocity update
    body.linearVelocityWorldMS.x += body.linearAccelerationWorldMS2.x * dtS;
    body.linearVelocityWorldMS.y += body.linearAccelerationWorldMS2.y * dtS;
    body.linearVelocityWorldMS.z += body.linearAccelerationWorldMS2.z * dtS;

    body.angularVelocityWorldRadS.x += body.angularAccelerationWorldRadS2.x * dtS;
    body.angularVelocityWorldRadS.y += body.angularAccelerationWorldRadS2.y * dtS;
    body.angularVelocityWorldRadS.z += body.angularAccelerationWorldRadS2.z * dtS;

    if (!isFiniteVec3(body.linearVelocityWorldMS)) {
      setVec3(body.linearVelocityWorldMS, 0, 0, 0);
      sanitized = true;
    }
    if (!isFiniteVec3(body.angularVelocityWorldRadS)) {
      setVec3(body.angularVelocityWorldRadS, 0, 0, 0);
      sanitized = true;
    }

    // 4. Position update using updated velocity (symplectic Euler)
    body.positionWorldM.x += body.linearVelocityWorldMS.x * dtS;
    body.positionWorldM.y += body.linearVelocityWorldMS.y * dtS;
    body.positionWorldM.z += body.linearVelocityWorldMS.z * dtS;

    // 5. Quaternion update: q' = normalize(q + 0.5 * (ω, 0) ⊗ q * dt)
    const wx = body.angularVelocityWorldRadS.x;
    const wy = body.angularVelocityWorldRadS.y;
    const wz = body.angularVelocityWorldRadS.z;
    const qx = body.orientation.x;
    const qy = body.orientation.y;
    const qz = body.orientation.z;
    const qw = body.orientation.w;

    const dqX = 0.5 * (wx * qw + wy * qz - wz * qy);
    const dqY = 0.5 * (-wx * qz + wy * qw + wz * qx);
    const dqZ = 0.5 * (wx * qy - wy * qx + wz * qw);
    const dqW = 0.5 * (-wx * qx - wy * qy - wz * qz);

    body.orientation.x = qx + dqX * dtS;
    body.orientation.y = qy + dqY * dtS;
    body.orientation.z = qz + dqZ * dtS;
    body.orientation.w = qw + dqW * dtS;
    normalizeQuatInto(body.orientation, body.orientation);

    if (!isFiniteVec3(body.positionWorldM)) {
      setVec3(body.positionWorldM, 0, 0, 0);
      sanitized = true;
    }
    if (!isFiniteQuat(body.orientation)) {
      body.orientation.x = 0;
      body.orientation.y = 0;
      body.orientation.z = 0;
      body.orientation.w = 1;
      sanitized = true;
    }

    // Keep world inertia tensors synchronized with new orientation
    updateWorldInertiaTensors(body, this.scratchRot);
    return { sanitized };
  }

  public resetBody(
    body: RigidBodyState,
    position: Vec3,
    orientation: { x: number; y: number; z: number; w: number },
  ): void {
    copyVec3(body.positionWorldM, position);
    body.orientation.x = orientation.x;
    body.orientation.y = orientation.y;
    body.orientation.z = orientation.z;
    body.orientation.w = orientation.w;
    normalizeQuatInto(body.orientation, body.orientation);
    setVec3(body.linearVelocityWorldMS, 0, 0, 0);
    setVec3(body.angularVelocityWorldRadS, 0, 0, 0);
    setVec3(body.linearAccelerationWorldMS2, 0, 0, 0);
    setVec3(body.angularAccelerationWorldRadS2, 0, 0, 0);
    setVec3(body.totalForceWorldN, 0, 0, 0);
    setVec3(body.totalTorqueWorldNm, 0, 0, 0);
    updateWorldInertiaTensors(body, this.scratchRot);
  }
}
