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

/**
 * Explicit mechanical load-path propagation graph & controlled detachment state machine
 * (Phase 5.4.5).
 *
 * Rules:
 * - Propagation strictly follows registered mechanical dependency edges (never visual proximity).
 * - Detachment strictly follows `attached -> compromised -> releasing -> detached` (idempotent).
 * - Detached bodies carry real world position/velocity and optionally register as dynamic
 *   sphere collision proxies inside `CollisionWorld`.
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
   * transform and physically justified release velocity (`v_body + ω × r_local + recoil`).
   * Optionally registers detached bodies in `CollisionWorld`.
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

      const radiusM = state.spec.category === 'wheel' ? 0.315 : 0.18;
      let collisionRegistered = false;
      if (collisionWorld) {
        try {
          collisionWorld.addBody(
            createCollisionBody({
              id: `detached_${state.spec.id}`,
              mobility: 'dynamic',
              shape: createSphereShape(radiusM),
              massKg: state.spec.massKg,
              positionWorldM: { ...releasePos },
              orientation: { ...vehiclePose.orientation },
              linearVelocityWorldMS: { ...releaseVel },
              angularVelocityWorldRadS: { x: 0, y: 0, z: 0 },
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
        positionWorldM: releasePos,
        linearVelocityWorldMS: releaseVel,
        releasedAtTick: tick,
        collisionRegistered,
      });
      releasedCount += 1;
    }

    this.lastAttachmentTimeMs += nowMs() - t0;
    return releasedCount;
  }

  /** Integrates free detached bodies (simple ballistic + flat ground bounce when no CollisionWorld is attached). */
  public stepDetachedBodies(dtS: number, gravityMS2 = 9.80665, collisionWorld?: CollisionWorld): void {
    const t0 = nowMs();
    for (const rec of this.detachedRecords.values()) {
      if (collisionWorld && rec.collisionRegistered) {
        const body = collisionWorld.getBody(`detached_${rec.componentId}`);
        if (body) {
          rec.positionWorldM.x = body.positionWorldM.x;
          rec.positionWorldM.y = body.positionWorldM.y;
          rec.positionWorldM.z = body.positionWorldM.z;
          rec.linearVelocityWorldMS.x = body.linearVelocityWorldMS.x;
          rec.linearVelocityWorldMS.y = body.linearVelocityWorldMS.y;
          rec.linearVelocityWorldMS.z = body.linearVelocityWorldMS.z;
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
