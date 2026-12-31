import type { Vec3 } from '../dynamics/CoordinateTransforms';
import type {
  ComponentConditionState,
  DamageComponentSnapshot,
  DamageComponentSpec,
  DamageComponentState,
  DamageEvent,
  DamageType,
} from './DamageTypes';

export const CONDITION_ORDER: Readonly<Record<ComponentConditionState, number>> = Object.freeze({
  healthy: 0,
  worn: 1,
  damaged: 2,
  critical: 3,
  failed: 4,
  detached: 5,
});

export interface ApplyDamageInput {
  readonly componentId: string;
  readonly damageType: DamageType;
  readonly appliedImpulseNS: number;
  readonly severity: number;
  readonly tick: number;
  readonly simTimeS: number;
  readonly impactLocationLocalM?: Vec3;
  readonly failureReason?: string;
  readonly sourceEventKey?: string;
  readonly isPropagated?: boolean;
}

export interface DamageTransitionListener {
  (event: DamageEvent, state: DamageComponentState): void;
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

/**
 * Authoritative, UI-independent, deterministic vehicle damage manager (Phase 5.4.1).
 *
 * Responsibilities:
 * - Validate and register damage-capable components in stable sorted ID order
 * - Enforce monotonic condition state transitions (`healthy -> worn -> damaged -> critical -> failed -> detached`)
 * - Prevent duplicate failure events and duplicate per-tick source event application
 * - Maintain deterministic ordered event history
 * - Support safe per-component repair and full vehicle reset
 */
export class DamageManager {
  private readonly componentMap = new Map<string, DamageComponentState>();
  private sortedIds: string[] = [];
  private readonly events: DamageEvent[] = [];
  private readonly seenSourceKeys = new Set<string>();
  private readonly listeners: DamageTransitionListener[] = [];
  private eventSeq = 0;
  private propagationEventCount = 0;
  private lastEventProcessingTimeMs = 0;

  public registerComponent(spec: DamageComponentSpec): void {
    if (!spec.id || typeof spec.id !== 'string') {
      throw new RangeError('DamageComponentSpec.id must be a non-empty string.');
    }
    if (this.componentMap.has(spec.id)) {
      throw new RangeError(`Duplicate damage component id '${spec.id}'.`);
    }
    if (!Number.isFinite(spec.massKg) || spec.massKg <= 0) {
      throw new RangeError(`DamageComponentSpec(${spec.id}).massKg must be finite and > 0.`);
    }
    if (!Number.isFinite(spec.damageThreshold) || spec.damageThreshold < 0) {
      throw new RangeError(`DamageComponentSpec(${spec.id}).damageThreshold must be finite and >= 0.`);
    }
    if (!Number.isFinite(spec.failureThreshold) || spec.failureThreshold <= spec.damageThreshold) {
      throw new RangeError(`DamageComponentSpec(${spec.id}).failureThreshold must be > damageThreshold.`);
    }
    if (!Number.isFinite(spec.impulseScaleNS) || spec.impulseScaleNS <= 0) {
      throw new RangeError(`DamageComponentSpec(${spec.id}).impulseScaleNS must be finite and > 0.`);
    }

    this.componentMap.set(spec.id, createHealthyComponentState(spec));
    this.sortedIds = Array.from(this.componentMap.keys()).sort();
  }

  public registerComponents(specs: readonly DamageComponentSpec[]): void {
    const ordered = [...specs].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    for (const spec of ordered) {
      this.registerComponent(spec);
    }
  }

  public onTransition(listener: DamageTransitionListener): void {
    this.listeners.push(listener);
  }

  public getComponent(id: string): DamageComponentState | undefined {
    return this.componentMap.get(id);
  }

  public getComponentIds(): readonly string[] {
    return this.sortedIds;
  }

  public getEvents(): readonly DamageEvent[] {
    return this.events;
  }

  public getPropagationEventCount(): number {
    return this.propagationEventCount;
  }

  public getLastEventProcessingTimeMs(): number {
    return this.lastEventProcessingTimeMs;
  }

  /** Computes monotonic condition state from cumulative physical damage relative to thresholds. */
  public evaluateCondition(spec: DamageComponentSpec, damageAccum: number): ComponentConditionState {
    if (damageAccum >= spec.failureThreshold) return 'failed';
    if (damageAccum <= 0) return 'healthy';
    const ratio = damageAccum / spec.failureThreshold;
    if (ratio >= 0.72) return 'critical';
    if (ratio >= 0.40) return 'damaged';
    if (damageAccum >= spec.damageThreshold || ratio >= 0.12) return 'worn';
    return 'healthy';
  }

  /**
   * Applies a validated damage event deterministically.
   * Returns the recorded `DamageEvent`, or `null` if rejected (unknown id, duplicate source key,
   * non-positive severity, or component already failed/detached).
   */
  public applyDamage(input: ApplyDamageInput): DamageEvent | null {
    const t0 = nowMs();
    const state = this.componentMap.get(input.componentId);
    if (!state) {
      this.lastEventProcessingTimeMs += nowMs() - t0;
      return null;
    }
    if (!Number.isFinite(input.severity) || input.severity <= 0) {
      this.lastEventProcessingTimeMs += nowMs() - t0;
      return null;
    }

    // Deduplicate identical contact/propagation events within the same source key
    if (input.sourceEventKey) {
      const dedupeKey = `${input.componentId}::${input.sourceEventKey}`;
      if (this.seenSourceKeys.has(dedupeKey)) {
        this.lastEventProcessingTimeMs += nowMs() - t0;
        return null;
      }
      this.seenSourceKeys.add(dedupeKey);
    }

    const prevCondition = state.condition;
    // Prevent repeated failure/detach transitions
    if (prevCondition === 'detached') {
      this.lastEventProcessingTimeMs += nowMs() - t0;
      return null;
    }
    if (prevCondition === 'failed' && input.damageType !== 'manual') {
      this.lastEventProcessingTimeMs += nowMs() - t0;
      return null;
    }

    const prevAccum = state.damageAccumulation;
    state.damageAccumulation = Math.min(state.spec.failureThreshold * 1.5, prevAccum + input.severity);
    const computed = this.evaluateCondition(state.spec, state.damageAccumulation);

    // Strictly monotonic forward progression
    const nextCondition: ComponentConditionState =
      CONDITION_ORDER[computed] >= CONDITION_ORDER[prevCondition] ? computed : prevCondition;

    state.condition = nextCondition;
    state.health = Math.max(0, Math.min(1, 1 - state.damageAccumulation / state.spec.failureThreshold));
    state.functionalCapability = computeFunctionalCapability(nextCondition, state.health);
    state.lastDamageTick = input.tick;

    // Update attachment state when compromised/failed
    if (state.attachmentState !== 'detached') {
      if (nextCondition === 'failed') {
        state.attachmentState = state.spec.detachable ? 'releasing' : 'compromised';
      } else if (nextCondition === 'critical' || nextCondition === 'damaged') {
        state.attachmentState = 'compromised';
      }
    }

    // Update category-specific physical parameters deterministically from damage
    applyCategorySpecificDamageEffects(state, input.damageType, input.severity, input.impactLocationLocalM);

    let failureReason: string | null = state.failureReason;
    if (nextCondition === 'failed' && prevCondition !== 'failed') {
      failureReason =
        input.failureReason ??
        `${input.damageType}_exceeded_threshold(${state.damageAccumulation.toFixed(2)}>=${state.spec.failureThreshold.toFixed(2)})`;
      state.failureReason = failureReason;
    }

    this.eventSeq += 1;
    const event: DamageEvent = {
      eventId: `dmg_${String(this.eventSeq).padStart(6, '0')}`,
      tick: input.tick,
      simTimeS: input.simTimeS,
      componentId: state.spec.id,
      damageType: input.damageType,
      impactLocationLocalM: input.impactLocationLocalM
        ? { ...input.impactLocationLocalM }
        : { ...state.spec.localPositionM },
      appliedImpulseNS: Number.isFinite(input.appliedImpulseNS) ? input.appliedImpulseNS : 0,
      severity: input.severity,
      previousCondition: prevCondition,
      newCondition: nextCondition,
      failureReason: nextCondition === 'failed' ? failureReason : null,
      sourceEventKey: input.sourceEventKey ?? null,
      isPropagated: Boolean(input.isPropagated),
    };

    state.lastEventId = event.eventId;
    this.events.push(event);
    if (event.isPropagated) this.propagationEventCount += 1;

    this.lastEventProcessingTimeMs += nowMs() - t0;

    if (nextCondition !== prevCondition) {
      for (let i = 0; i < this.listeners.length; i += 1) {
        this.listeners[i](event, state);
      }
    }

    return event;
  }

  /** Marks a releasing/failed detachable component as fully detached (idempotent). */
  public finalizeDetachment(
    componentId: string,
    worldPositionM: Vec3,
    worldVelocityMS: Vec3,
    tick: number,
    simTimeS: number,
  ): DamageEvent | null {
    const state = this.componentMap.get(componentId);
    if (!state || !state.spec.detachable) return null;
    if (state.condition === 'detached' || state.attachmentState === 'detached') return null;

    const prev = state.condition;
    state.condition = 'detached';
    state.attachmentState = 'detached';
    state.health = 0;
    state.functionalCapability = 0;
    state.detachedTransform = {
      positionWorldM: { ...worldPositionM },
      linearVelocityWorldMS: { ...worldVelocityMS },
    };
    state.failureReason = state.failureReason ?? 'attachment_released';

    this.eventSeq += 1;
    const event: DamageEvent = {
      eventId: `dmg_${String(this.eventSeq).padStart(6, '0')}`,
      tick,
      simTimeS,
      componentId,
      damageType: 'propagation',
      impactLocationLocalM: { ...state.spec.localPositionM },
      appliedImpulseNS: 0,
      severity: 0,
      previousCondition: prev,
      newCondition: 'detached',
      failureReason: state.failureReason,
      sourceEventKey: `detach_${componentId}`,
      isPropagated: true,
    };
    state.lastEventId = event.eventId;
    this.events.push(event);
    this.propagationEventCount += 1;
    return event;
  }

  /** Repairs/resets a single damage-capable component to healthy factory condition. */
  public repairComponent(id: string): boolean {
    const existing = this.componentMap.get(id);
    if (!existing) return false;
    this.componentMap.set(id, createHealthyComponentState(existing.spec));
    return true;
  }

  /** Resets all components, events, and deduplication history to healthy state. */
  public resetAll(): void {
    for (const id of this.sortedIds) {
      const existing = this.componentMap.get(id);
      if (existing) {
        this.componentMap.set(id, createHealthyComponentState(existing.spec));
      }
    }
    this.events.length = 0;
    this.seenSourceKeys.clear();
    this.eventSeq = 0;
    this.propagationEventCount = 0;
    this.lastEventProcessingTimeMs = 0;
  }

  public resetTimingCounters(): void {
    this.lastEventProcessingTimeMs = 0;
  }

  public createComponentSnapshots(): DamageComponentSnapshot[] {
    const out: DamageComponentSnapshot[] = [];
    for (let i = 0; i < this.sortedIds.length; i += 1) {
      const s = this.componentMap.get(this.sortedIds[i])!;
      out.push({
        id: s.spec.id,
        name: s.spec.name,
        category: s.spec.category,
        corner: s.spec.corner,
        condition: s.condition,
        attachmentState: s.attachmentState,
        health: s.health,
        functionalCapability: s.functionalCapability,
        damageAccumulation: s.damageAccumulation,
        failureReason: s.failureReason,
        localPositionM: { ...s.spec.localPositionM },
        detachedPositionWorldM: s.detachedTransform
          ? { ...s.detachedTransform.positionWorldM }
          : null,
      });
    }
    return out;
  }

  public countByCondition(): Record<ComponentConditionState, number> {
    const counts: Record<ComponentConditionState, number> = {
      healthy: 0,
      worn: 0,
      damaged: 0,
      critical: 0,
      failed: 0,
      detached: 0,
    };
    for (let i = 0; i < this.sortedIds.length; i += 1) {
      const s = this.componentMap.get(this.sortedIds[i])!;
      counts[s.condition] += 1;
    }
    return counts;
  }

  public collectFailureReasons(): Record<string, string> {
    const out: Record<string, string> = {};
    for (let i = 0; i < this.sortedIds.length; i += 1) {
      const s = this.componentMap.get(this.sortedIds[i])!;
      if (s.failureReason) out[s.spec.id] = s.failureReason;
    }
    return out;
  }
}

function createHealthyComponentState(spec: DamageComponentSpec): DamageComponentState {
  return {
    spec,
    condition: 'healthy',
    health: 1,
    damageAccumulation: 0,
    functionalCapability: 1,
    attachmentState: 'attached',
    failureReason: null,
    lastEventId: null,
    lastDamageTick: -1,
    tyrePressureRatio: 1,
    tyrePunctured: false,
    rimBendRatio: 0,
    bearingWearRatio: 0,
    steerOffsetRad: 0,
    coolingEffectiveness: 1,
    lubricationEffectiveness: 1,
    mountIntegrity: 1,
    detachedTransform: null,
  };
}

function computeFunctionalCapability(cond: ComponentConditionState, health: number): number {
  switch (cond) {
    case 'healthy': return 1;
    case 'worn': return Math.max(0.8, 0.8 + 0.2 * health);
    case 'damaged': return Math.max(0.45, 0.3 + 0.55 * health);
    case 'critical': return Math.max(0.15, 0.1 + 0.4 * health);
    case 'failed':
    case 'detached':
      return 0;
  }
}

function applyCategorySpecificDamageEffects(
  state: DamageComponentState,
  damageType: DamageType,
  _severity: number,
  impactLocal?: Vec3,
): void {
  const frac = Math.min(1, state.damageAccumulation / state.spec.failureThreshold);
  switch (state.spec.category) {
    case 'tyre':
      if (damageType === 'puncture' || frac >= 0.42) {
        state.tyrePunctured = true;
      }
      if (state.tyrePunctured) {
        state.tyrePressureRatio = Math.max(0.15, 1 - Math.min(1, frac * 1.15));
      } else {
        state.tyrePressureRatio = Math.max(0.65, 1 - frac * 0.4);
      }
      break;
    case 'wheel':
      if (state.spec.id.startsWith('wheel_rim_')) {
        state.rimBendRatio = frac;
      } else if (state.spec.id.startsWith('wheel_bearing_')) {
        state.bearingWearRatio = frac;
      }
      break;
    case 'steering':
      if (state.spec.id === 'steer_rack' || state.spec.id.startsWith('steer_linkage_')) {
        const sideSign =
          impactLocal && Math.abs(impactLocal.y) > 0.05
            ? Math.sign(impactLocal.y)
            : state.spec.corner === 'FR'
              ? -1
              : 1;
        state.steerOffsetRad = sideSign * frac * 0.10; // up to ~5.7 deg alignment pull
      }
      break;
    case 'engine':
      if (state.spec.id === 'engine_cooling') {
        state.coolingEffectiveness = Math.max(0, 1 - frac);
      } else if (state.spec.id === 'engine_lubrication') {
        state.lubricationEffectiveness = Math.max(0, 1 - frac);
      } else if (state.spec.id === 'engine_mount') {
        state.mountIntegrity = Math.max(0, 1 - frac);
      }
      break;
    case 'suspension':
      if (state.spec.id.startsWith('susp_mount_')) {
        state.mountIntegrity = Math.max(0, 1 - frac);
      }
      break;
    case 'chassis':
      state.mountIntegrity = Math.max(0, 1 - frac);
      break;
    default:
      break;
  }
}
