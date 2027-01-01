import type { Vec3 } from '../dynamics/CoordinateTransforms';
import type { StructuralSimulationMode } from '../structural/StructuralTypes';

/**
 * Phase 5.4 Vehicle Damage, Component Failure & Mechanical Consequence Types
 * Coordinate System: ISO 8855 (+X forward, +Y left, +Z up)
 * Units: Strict SI (m, kg, s, N, N·m, N·s, Pa, rad, J)
 */

export type ComponentConditionState =
  | 'healthy'
  | 'worn'
  | 'damaged'
  | 'critical'
  | 'failed'
  | 'detached';

export type ComponentCategory =
  | 'chassis'
  | 'suspension'
  | 'wheel'
  | 'tyre'
  | 'steering'
  | 'engine'
  | 'drivetrain';

export type AttachmentState =
  | 'attached'
  | 'compromised'
  | 'releasing'
  | 'detached';

export type DamageType =
  | 'impact'
  | 'overload'
  | 'fracture'
  | 'yield'
  | 'puncture'
  | 'wear'
  | 'thermal'
  | 'lubrication'
  | 'propagation'
  | 'manual';

export interface DamageComponentSpec {
  readonly id: string;
  readonly name: string;
  readonly category: ComponentCategory;
  readonly corner?: 'FL' | 'FR' | 'RL' | 'RR';
  readonly massKg: number;
  /** Minimum impulse/load accumulation (normalized damage units) before leaving healthy. */
  readonly damageThreshold: number;
  /** Accumulation at which component fails (condition === 'failed'). */
  readonly failureThreshold: number;
  /** Physical impulse (N·s) or load scale normalizing incoming severity into damage units. */
  readonly impulseScaleNS: number;
  /** Whether component has a valid physical detachment state machine. */
  readonly detachable: boolean;
  readonly repairable: boolean;
  /** References to structural chassis nodes/groups or sibling component IDs. */
  readonly structuralRefs: readonly string[];
  /** Body-local nominal position (ISO 8855, m) for impact targeting and detached release. */
  readonly localPositionM: Vec3;
}

export interface DamageEvent {
  readonly eventId: string;
  readonly tick: number;
  readonly simTimeS: number;
  readonly componentId: string;
  readonly damageType: DamageType;
  readonly impactLocationLocalM: Vec3;
  readonly appliedImpulseNS: number;
  readonly severity: number;
  readonly previousCondition: ComponentConditionState;
  readonly newCondition: ComponentConditionState;
  readonly failureReason: string | null;
  readonly sourceEventKey: string | null;
  readonly isPropagated: boolean;
}

export interface DamageComponentState {
  readonly spec: DamageComponentSpec;
  condition: ComponentConditionState;
  /** Normalized remaining health [0..1] derived from damage accumulation (NOT the sole damage model). */
  health: number;
  /** Cumulative physical damage [0..∞) relative to failureThreshold. */
  damageAccumulation: number;
  /** Operational capability [0..1] reflecting category-specific mechanical function. */
  functionalCapability: number;
  attachmentState: AttachmentState;
  failureReason: string | null;
  lastEventId: string | null;
  lastDamageTick: number;
  /** Category-specific physical state parameters (explicit, zero invented fluid telemetry). */
  tyrePressureRatio: number; // [0..1] nominal pressure ratio (tyres only)
  tyrePunctured: boolean;
  rimBendRatio: number; // [0..1] rim deformity (wheel_rim only)
  bearingWearRatio: number; // [0..1] bearing degradation (wheel_bearing only)
  steerOffsetRad: number; // static alignment offset from steering damage (rad)
  coolingEffectiveness: number; // [0..1] foundation only (no invented coolant °C)
  lubricationEffectiveness: number; // [0..1] foundation only (no invented oil bar)
  mountIntegrity: number; // [0..1] structural mount integrity
  /** World transform if detached (preserved at release moment and integrated afterward). */
  detachedTransform: {
    positionWorldM: Vec3;
    linearVelocityWorldMS: Vec3;
  } | null;
}

export interface DamageDependencyEdge {
  readonly id: string;
  readonly sourceId: string;
  readonly targetId: string;
  /** Condition threshold on source that triggers propagation. */
  readonly triggerCondition: 'damaged' | 'critical' | 'failed' | 'detached';
  /** Fraction [0..1] of source severity/threshold transferred along the mechanical load path. */
  readonly attenuation: number;
  readonly reason: string;
}

export interface CornerDamageModifiers {
  springFactor: number;
  dampingFactor: number;
  suspCollapsed: boolean;
  suspPlayM: number;
  tyreGripFactor: number;
  tyrePressureRatio: number;
  tyrePunctured: boolean;
  tyreRadiusOffsetM: number;
  rimBendRatio: number;
  bearingDragAddNm: number;
  viscousDragFactor: number;
  wheelDetached: boolean;
  axleConnected: boolean;
}

export interface PowertrainDamageModifiers {
  engineTorqueFactor: number;
  engineFrictionAddNm: number;
  engineMaxRpmFactor: number;
  engineFailed: boolean;
  engineShutdown: boolean;
  clutchCapacityFactor: number;
  gearboxEfficiencyFactor: number;
  gearboxMaxGear: number;
  diffTorqueFactor: number;
  drivelineConnected: boolean;
  /** Per-corner driven axle connectivity [FL, FR, RL, RR]. */
  drivenAxleConnected: [boolean, boolean, boolean, boolean];
}

export interface VehicleDamageModifiers {
  corners: [
    CornerDamageModifiers,
    CornerDamageModifiers,
    CornerDamageModifiers,
    CornerDamageModifiers,
  ];
  steerAuthorityFactor: number;
  steerOffsetRad: number;
  steerRateFactor: number;
  steerFailed: boolean;
  powertrain: PowertrainDamageModifiers;
  /** Phase 6.2 total mass (kg) of detached components removed from chassis effective mass. */
  detachedMassKg?: number;
}

export interface DetachedComponentRecord {
  readonly componentId: string;
  readonly category: ComponentCategory;
  readonly corner?: 'FL' | 'FR' | 'RL' | 'RR';
  readonly massKg: number;
  readonly radiusM: number;
  readonly widthM?: number;
  readonly rotationalInertiaKgM2?: number;
  readonly collisionProxyType?: 'sphere_with_wheel_inertia' | 'sphere_proxy';
  positionWorldM: Vec3;
  linearVelocityWorldMS: Vec3;
  angularVelocityWorldRadS?: Vec3;
  releasedAtTick: number;
  collisionRegistered: boolean;
}

export interface DamageDiagnosticsSnapshot {
  readonly mode: StructuralSimulationMode;
  readonly registeredComponentCount: number;
  readonly healthyCount: number;
  readonly wornCount: number;
  readonly damagedCount: number;
  readonly criticalCount: number;
  readonly failedCount: number;
  readonly detachedCount: number;
  readonly damageEventCount: number;
  readonly propagationEventCount: number;
  readonly failureReasons: Readonly<Record<string, string>>;
  readonly lastCollisionRef: string | null;
  readonly eventProcessingTimeMs: number;
  readonly stateUpdateTimeMs: number;
  readonly propagationTimeMs: number;
  readonly attachmentUpdateTimeMs: number;
  readonly totalDamageTimeMs: number;
}

export interface DamageComponentSnapshot {
  readonly id: string;
  readonly name: string;
  readonly category: ComponentCategory;
  readonly corner?: 'FL' | 'FR' | 'RL' | 'RR';
  readonly condition: ComponentConditionState;
  readonly attachmentState: AttachmentState;
  readonly health: number;
  readonly functionalCapability: number;
  readonly damageAccumulation: number;
  readonly failureReason: string | null;
  readonly localPositionM: Vec3;
  readonly detachedPositionWorldM: Vec3 | null;
}

export interface DamageSnapshot {
  readonly mode: StructuralSimulationMode;
  readonly components: readonly DamageComponentSnapshot[];
  readonly detachedBodies: readonly DetachedComponentRecord[];
  readonly diagnostics: DamageDiagnosticsSnapshot;
}
