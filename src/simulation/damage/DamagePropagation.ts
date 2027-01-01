import {
  bodyPointToWorldInto,
  bodyToWorldDirInto,
  crossVec3Into,
  vec3,
  type Quat,
  type Vec3,
} from '../dynamics/CoordinateTransforms';
import { createCollisionBody, createSphereShape } from '../collision/CollisionGeometry';
import { COLLISION_LAYER_ALL, COLLISION_LAYER_DYNAMIC_BODY } from '../collision/CollisionTypes';
import type { CollisionWorld } from '../collision/CollisionWorld';
import { CONDITION_ORDER, type DamageManager } from './DamageManager';
import type {
  DamageDependencyEdge,
  DetachedComponentRecord,
} from './DamageTypes';

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

export interface DetachedWheelTransferState {
  readonly corner: 'FL' | 'FR' | 'RL' | 'RR';
  readonly radiusM: number;
  readonly widthM: number;
  readonly rotationalInertiaKgM2: number;
  readonly angularVelocityRadS: number;
  readonly steerAngleRad: number;
}

/**
 * Explicit mechanical load-path propagation graph & controlled detachment state machine
 * (Phase 5.4.5 + Phase 5.5.5 wheel inertia/spin upgrade).
 *
 * Rules:
 * - Propagation strictly follows registered mechanical dependency edges (never visual proximity).
 * - Detachment strictly follows `attached -> compromised -> releasing -> detached` (idempotent).
 * - Detached wheel bodies carry real world position, tangential linear velocity, world-space
 *   wheel spin angular velocity, wheel radius/width metadata, and principal diagonal inertia
 *   inside `CollisionWorld` using an explicitly labelled `sphere_with_wheel_inertia` proxy
 *   (no native cylinder primitive exists in `CollisionWorld`; avoids box-corner snagging).
 */
export class DamagePropagationEngine {
  private readonly edges: DamageDependencyEdge[] = [];
  private readonly outgoing = new Map<string, DamageDependencyEdge[]>();
  private readonly detachedRecords = new Map<string, DetachedComponentRecord>();
  private lastPropagationTimeMs = 0;
  private lastAttachmentTimeMs = 0;

  private readonly scratchWorldPos = vec3();
  private readonly scratchArm = vec3();
  private readonly scratchOmegaCrossR = vec3();
  private readonly scratchRecoilWorld = vec3();
  private readonly scratchSpinLocal = vec3();
  private readonly scratchSpinWorld = vec3();

  public registerEdge(edge: DamageDependencyEdge): void {
    if (!edge.id || !edge.sourceId || !edge.targetId) {
      throw new RangeError('DamageDependencyEdge requires non-empty id, sourceId, and targetId.');
    }
    if (edge.sourceId === edge.targetId) {
      throw new RangeError(`DamageDependencyEdge(${edge.id}) cannot self-loop.`);
    }
    if (!Number.isFinite(edge.attenuation) || edge.attenuation <= 0 || edge.attenuation > 1) {
      throw new RangeError(`DamageDependencyEdge(${edge.id}).attenuation must be in (0, 1].`);
    }
    this.edges.push(edge);
    const list = this.outgoing.get(edge.sourceId) ?? [];
    list.push(edge);
    list.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    this.outgoing.set(edge.sourceId, list);
  }

  public registerEdges(edges: readonly DamageDependencyEdge[]): void {
    const sorted = [...edges].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    for (const e of sorted) this.registerEdge(e);
  }

  public getEdges(): readonly DamageDependencyEdge[] {
    return this.edges;
  }

  public getDetachedBodies(): DetachedComponentRecord[] {
    return Array.from(this.detachedRecords.values()).sort((a, b) =>
      a.componentId < b.componentId ? -1 : a.componentId > b.componentId ? 1 : 0,
    );
  }

  public getLastPropagationTimeMs(): number {
    return this.lastPropagationTimeMs;
  }

  public getLastAttachmentTimeMs(): number {
    return this.lastAttachmentTimeMs;
  }

  public resetTimingCounters(): void {
    this.lastPropagationTimeMs = 0;
    this.lastAttachmentTimeMs = 0;
  }

  /**
   * Evaluates explicit load-path propagation after a direct damage event on `sourceComponentId`.
   * Uses a bounded BFS queue with visited edge guard to prevent cycles and duplicate cascades.
   */
  public propagateFrom(
    manager: DamageManager,
    sourceComponentId: string,
    sourceSeverity: number,
    sourceEventKey: string,
    tick: number,
    simTimeS: number,
    skipTargetIds?: ReadonlySet<string>,
  ): number {
    const t0 = nowMs();
    let propagatedCount = 0;
    const queue: Array<{ id: string; severity: number; depth: number }> = [
      { id: sourceComponentId, severity: sourceSeverity, depth: 0 },
    ];
    const visitedEdges = new Set<string>();

    while (queue.length > 0) {
      const cur = queue.shift()!;
      if (cur.depth >= 4) continue;

      const srcState = manager.getComponent(cur.id);
      if (!srcState) continue;

      const outEdges = this.outgoing.get(cur.id);
      if (!outEdges || outEdges.length === 0) continue;

      for (let i = 0; i < outEdges.length; i += 1) {
        const edge = outEdges[i];
        if (visitedEdges.has(edge.id)) continue;
        if (skipTargetIds?.has(edge.targetId)) continue;
        if (CONDITION_ORDER[srcState.condition] < CONDITION_ORDER[edge.triggerCondition]) {
          continue;
        }
        const target = manager.getComponent(edge.targetId);
        if (!target) continue;

        visitedEdges.add(edge.id);
        const transferredSeverity = Math.max(0.05, cur.severity * edge.attenuation);
        const evt = manager.applyDamage({
          componentId: edge.targetId,
          damageType: 'propagation',
          appliedImpulseNS: 0,
          severity: transferredSeverity,
          tick,
          simTimeS,
          failureReason: edge.reason,
          sourceEventKey: `prop_${edge.id}_${sourceEventKey}`,
          isPropagated: true,
        });
        if (evt) {
          propagatedCount += 1;
          queue.push({ id: edge.targetId, severity: transferredSeverity, depth: cur.depth + 1 });
        }
      }
    }

    this.lastPropagationTimeMs += nowMs() - t0;
    return propagatedCount;
  }

  /**
   * Advances releasing detachable components into `detached` state, computing exact world
   * transform, tangential linear velocity (`v_body + ω × r_local + recoil`), and for wheels
   * world-space spin angular velocity (`ω_body + R(q_body) * R_z(steer) * [0, ω_spin, 0]`)
   * plus principal wheel inertia tensor. Optionally registers detached bodies in `CollisionWorld`.
   */
  public processDetachments(
    manager: DamageManager,
    vehiclePose: {
      positionWorldM: Vec3;
      orientation: Quat;
      linearVelocityWorldMS: Vec3;
      angularVelocityWorldRadS: Vec3;
    },
    tick: number,
    simTimeS: number,
    collisionWorld?: CollisionWorld,
    wheelStates?: readonly DetachedWheelTransferState[],
  ): number {
    const t0 = nowMs();
    let releasedCount = 0;
    const ids = manager.getComponentIds();

    for (let i = 0; i < ids.length; i += 1) {
      const state = manager.getComponent(ids[i]);
      if (!state || !state.spec.detachable) continue;
      if (state.attachmentState !== 'releasing') continue;
      if (this.detachedRecords.has(state.spec.id)) continue;

      // World position of the component at release instant
      bodyPointToWorldInto(
        this.scratchWorldPos,
        vehiclePose.positionWorldM,
        vehiclePose.orientation,
        state.spec.localPositionM,
      );

      // Tangential release velocity v_point = v_com + ω × (p_world - p_com)
      this.scratchArm.x = this.scratchWorldPos.x - vehiclePose.positionWorldM.x;
      this.scratchArm.y = this.scratchWorldPos.y - vehiclePose.positionWorldM.y;
      this.scratchArm.z = this.scratchWorldPos.z - vehiclePose.positionWorldM.z;
      crossVec3Into(this.scratchOmegaCrossR, vehiclePose.angularVelocityWorldRadS, this.scratchArm);

      // Small outward lateral recoil away from vehicle centerline (+Y left / -Y right)
      const sideSign = state.spec.localPositionM.y >= 0 ? 1 : -1;
      bodyToWorldDirInto(this.scratchRecoilWorld, vehiclePose.orientation, {
        x: 0,
        y: sideSign * 0.85,
        z: 0.35,
      });

      const releaseVel: Vec3 = {
        x: vehiclePose.linearVelocityWorldMS.x + this.scratchOmegaCrossR.x + this.scratchRecoilWorld.x,
        y: vehiclePose.linearVelocityWorldMS.y + this.scratchOmegaCrossR.y + this.scratchRecoilWorld.y,
        z: vehiclePose.linearVelocityWorldMS.z + this.scratchOmegaCrossR.z + this.scratchRecoilWorld.z,
      };
      const releasePos: Vec3 = { ...this.scratchWorldPos };

      const evt = manager.finalizeDetachment(state.spec.id, releasePos, releaseVel, tick, simTimeS);
      if (!evt) continue;

      const isWheel = state.spec.category === 'wheel';
      const wTransfer = isWheel && state.spec.corner && wheelStates
        ? wheelStates.find((w) => w.corner === state.spec.corner)
        : undefined;

      const radiusM = wTransfer?.radiusM ?? (isWheel ? 0.317 : 0.18);
      const widthM = wTransfer?.widthM ?? (isWheel ? 0.225 : undefined);
      const rotationalInertiaKgM2 = wTransfer?.rotationalInertiaKgM2 ?? (isWheel ? 1.25 : undefined);
      const collisionProxyType = isWheel ? 'sphere_with_wheel_inertia' : 'sphere_proxy';

      // Preserve wheel spin angular velocity around steered local +Y axle axis (ISO 8855)
      const releaseAngVel: Vec3 = {
        x: vehiclePose.angularVelocityWorldRadS.x,
        y: vehiclePose.angularVelocityWorldRadS.y,
        z: vehiclePose.angularVelocityWorldRadS.z,
      };
      if (wTransfer && Number.isFinite(wTransfer.angularVelocityRadS)) {
        const cSteer = Math.cos(wTransfer.steerAngleRad);
        const sSteer = Math.sin(wTransfer.steerAngleRad);
        // Rotating local +Y axis by yaw steerAngleRad around +Z yields (-sin, cos, 0)
        this.scratchSpinLocal.x = -sSteer * wTransfer.angularVelocityRadS;
        this.scratchSpinLocal.y = cSteer * wTransfer.angularVelocityRadS;
        this.scratchSpinLocal.z = 0;
        bodyToWorldDirInto(this.scratchSpinWorld, vehiclePose.orientation, this.scratchSpinLocal);
        releaseAngVel.x += this.scratchSpinWorld.x;
        releaseAngVel.y += this.scratchSpinWorld.y;
        releaseAngVel.z += this.scratchSpinWorld.z;
      }

      // Principal wheel inverse inertia tensor (I_spin about local Y, I_lat ≈ 0.6 * I_spin about X/Z)
      const bodyInverseInertia = isWheel && rotationalInertiaKgM2 && rotationalInertiaKgM2 > 1e-6
        ? {
            m00: 1 / (0.6 * rotationalInertiaKgM2),
            m01: 0,
            m02: 0,
            m10: 0,
            m11: 1 / rotationalInertiaKgM2,
            m12: 0,
            m20: 0,
            m21: 0,
            m22: 1 / (0.6 * rotationalInertiaKgM2),
          }
        : undefined;

      let collisionRegistered = false;
      if (collisionWorld) {
        try {
          collisionWorld.addBody(
            createCollisionBody({
              id: `detached_${state.spec.id}`,
              mobility: 'dynamic',
              shape: createSphereShape(radiusM),
              massKg: state.spec.massKg,
              bodyInverseInertia,
              positionWorldM: { ...releasePos },
              orientation: { ...vehiclePose.orientation },
              linearVelocityWorldMS: { ...releaseVel },
              angularVelocityWorldRadS: { ...releaseAngVel },
              layer: COLLISION_LAYER_DYNAMIC_BODY,
              mask: COLLISION_LAYER_ALL,
              tag: `detached_${state.spec.category}`,
            }),
          );
          collisionRegistered = true;
        } catch {
          collisionRegistered = false;
        }
      }

      this.detachedRecords.set(state.spec.id, {
        componentId: state.spec.id,
        category: state.spec.category,
        corner: state.spec.corner,
        massKg: state.spec.massKg,
        radiusM,
        widthM,
        rotationalInertiaKgM2,
        collisionProxyType,
        positionWorldM: releasePos,
        linearVelocityWorldMS: releaseVel,
        angularVelocityWorldRadS: releaseAngVel,
        releasedAtTick: tick,
        collisionRegistered,
      });
      releasedCount += 1;
    }

    this.lastAttachmentTimeMs += nowMs() - t0;
    return releasedCount;
  }

  /**
   * Integrates free detached bodies (or syncs/optionally integrates bodies owned by `CollisionWorld`
   * when the host uses `stepCollisionOnly()`).
   */
  public stepDetachedBodies(
    dtS: number,
    gravityMS2 = 9.80665,
    collisionWorld?: CollisionWorld,
    integrateRegisteredBodies = false,
  ): void {
    const t0 = nowMs();
    for (const rec of this.detachedRecords.values()) {
      if (collisionWorld && rec.collisionRegistered) {
        const body = collisionWorld.getBody(`detached_${rec.componentId}`);
        if (body) {
          if (integrateRegisteredBodies) {
            body.linearVelocityWorldMS.z -= gravityMS2 * dtS;
            body.positionWorldM.x += body.linearVelocityWorldMS.x * dtS;
            body.positionWorldM.y += body.linearVelocityWorldMS.y * dtS;
            body.positionWorldM.z += body.linearVelocityWorldMS.z * dtS;

            // Integrate quaternion orientation from world angular velocity
            const wx = body.angularVelocityWorldRadS.x;
            const wy = body.angularVelocityWorldRadS.y;
            const wz = body.angularVelocityWorldRadS.z;
            if (wx !== 0 || wy !== 0 || wz !== 0) {
              const q = body.orientation;
              const h = 0.5 * dtS;
              const nx = q.x + h * (wx * q.w + wy * q.z - wz * q.y);
              const ny = q.y + h * (wy * q.w + wz * q.x - wx * q.z);
              const nz = q.z + h * (wz * q.w + wx * q.y - wy * q.x);
              const nw = q.w + h * (-wx * q.x - wy * q.y - wz * q.z);
              const len = Math.sqrt(nx * nx + ny * ny + nz * nz + nw * nw);
              if (len > 1e-12) {
                q.x = nx / len;
                q.y = ny / len;
                q.z = nz / len;
                q.w = nw / len;
              }
            }

            // Minimal flat ground clamp when no explicit ground_plane body is registered
            if (!collisionWorld.getBody('ground_plane') && body.positionWorldM.z < rec.radiusM) {
              body.positionWorldM.z = rec.radiusM;
              if (body.linearVelocityWorldMS.z < 0) {
                body.linearVelocityWorldMS.z = -body.linearVelocityWorldMS.z * 0.25;
              }
              body.linearVelocityWorldMS.x *= 0.985;
              body.linearVelocityWorldMS.y *= 0.985;
              body.angularVelocityWorldRadS.x *= 0.985;
              body.angularVelocityWorldRadS.y *= 0.985;
              body.angularVelocityWorldRadS.z *= 0.985;
            }
          }

          rec.positionWorldM.x = body.positionWorldM.x;
          rec.positionWorldM.y = body.positionWorldM.y;
          rec.positionWorldM.z = body.positionWorldM.z;
          rec.linearVelocityWorldMS.x = body.linearVelocityWorldMS.x;
          rec.linearVelocityWorldMS.y = body.linearVelocityWorldMS.y;
          rec.linearVelocityWorldMS.z = body.linearVelocityWorldMS.z;
          if (!rec.angularVelocityWorldRadS) {
            rec.angularVelocityWorldRadS = { x: 0, y: 0, z: 0 };
          }
          rec.angularVelocityWorldRadS.x = body.angularVelocityWorldRadS.x;
          rec.angularVelocityWorldRadS.y = body.angularVelocityWorldRadS.y;
          rec.angularVelocityWorldRadS.z = body.angularVelocityWorldRadS.z;
          continue;
        }
      }

      rec.linearVelocityWorldMS.z -= gravityMS2 * dtS;
      rec.positionWorldM.x += rec.linearVelocityWorldMS.x * dtS;
      rec.positionWorldM.y += rec.linearVelocityWorldMS.y * dtS;
      rec.positionWorldM.z += rec.linearVelocityWorldMS.z * dtS;

      if (rec.positionWorldM.z < rec.radiusM) {
        rec.positionWorldM.z = rec.radiusM;
        if (rec.linearVelocityWorldMS.z < 0) {
          rec.linearVelocityWorldMS.z = -rec.linearVelocityWorldMS.z * 0.25;
        }
        rec.linearVelocityWorldMS.x *= 0.96;
        rec.linearVelocityWorldMS.y *= 0.96;
      }
    }
    this.lastAttachmentTimeMs += nowMs() - t0;
  }

  public resetAll(collisionWorld?: CollisionWorld): void {
    if (collisionWorld) {
      for (const rec of this.detachedRecords.values()) {
        if (rec.collisionRegistered) {
          collisionWorld.removeBody(`detached_${rec.componentId}`);
        }
      }
    }
    this.detachedRecords.clear();
    this.lastPropagationTimeMs = 0;
    this.lastAttachmentTimeMs = 0;
  }
}
