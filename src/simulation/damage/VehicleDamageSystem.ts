import type { CollisionPairEvent } from '../collision/CollisionTypes';
import type { CollisionWorld } from '../collision/CollisionWorld';
import {
  worldPointToBodyInto,
  vec3,
  type Quat,
  type Vec3,
} from '../dynamics/CoordinateTransforms';
import type { StructuralSolver } from '../structural/StructuralSolver';
import type { StructuralSimulationMode } from '../structural/StructuralTypes';
import { createKx01VehicleConfig } from '../vehicle/VehicleConfig';
import { DamageManager } from './DamageManager';
import { DamagePropagationEngine, type DetachedWheelTransferState } from './DamagePropagation';
import type {
  CornerDamageModifiers,
  DamageComponentSpec,
  DamageDependencyEdge,
  DamageDiagnosticsSnapshot,
  DamageSnapshot,
  DamageType,
  VehicleDamageModifiers,
} from './DamageTypes';
import type { VehicleThermalState } from '../thermal/VehicleThermalTypes';

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

const CORNERS = ['FL', 'FR', 'RL', 'RR'] as const;
const CORNER_LOWER = ['fl', 'fr', 'rl', 'rr'] as const;

export function createHealthyCornerModifiers(): CornerDamageModifiers {
  return {
    springFactor: 1,
    dampingFactor: 1,
    suspCollapsed: false,
    suspPlayM: 0,
    tyreGripFactor: 1,
    tyrePressureRatio: 1,
    tyrePunctured: false,
    tyreRadiusOffsetM: 0,
    rimBendRatio: 0,
    bearingDragAddNm: 0,
    viscousDragFactor: 1,
    wheelDetached: false,
    axleConnected: true,
  };
}

export function createHealthyVehicleDamageModifiers(): VehicleDamageModifiers {
  return {
    corners: [
      createHealthyCornerModifiers(),
      createHealthyCornerModifiers(),
      createHealthyCornerModifiers(),
      createHealthyCornerModifiers(),
    ],
    steerAuthorityFactor: 1,
    steerOffsetRad: 0,
    steerRateFactor: 1,
    steerFailed: false,
    powertrain: {
      engineTorqueFactor: 1,
      engineFrictionAddNm: 0,
      engineMaxRpmFactor: 1,
      engineFailed: false,
      engineShutdown: false,
      clutchCapacityFactor: 1,
      gearboxEfficiencyFactor: 1,
      gearboxMaxGear: 99,
      diffTorqueFactor: 1,
      drivelineConnected: true,
      drivenAxleConnected: [true, true, true, true],
    },
    detachedMassKg: 0,
  };
}

/**
 * Authoritative KX-01 Vehicle Damage System (Phases 5.4.1–5.4.6).
 *
 * Registers 52 mechanical components across chassis, suspension, tyres, wheels,
 * steering, engine, and drivetrain with explicit mechanical dependency edges.
 * Translates authoritative Phase 5.1 collisions and Phase 5.3 structural states
 * into concrete `VehicleDamageModifiers` consumed by `VehicleForcePipeline` and
 * `PowertrainSystem` ONLY when explicitly enabled (keeping `rigid_body` mode untouched).
 */
export class VehicleDamageSystem {
  public mode: StructuralSimulationMode;
  public readonly manager: DamageManager;
  public readonly propagation: DamagePropagationEngine;
  public readonly modifiers: VehicleDamageModifiers;

  private lastCollisionRef: string | null = null;
  private lastStateUpdateTimeMs = 0;
  private lastTotalDamageTimeMs = 0;
  private readonly processedStructuralFractures = new Set<string>();
  private readonly thermalEpisodeFlags = new Set<string>();
  private readonly scratchLocal = vec3();

  constructor(initialMode: StructuralSimulationMode = 'rigid_body') {
    this.mode = initialMode;
    this.manager = new DamageManager();
    this.propagation = new DamagePropagationEngine();
    this.modifiers = createHealthyVehicleDamageModifiers();

    const { specs, edges } = buildKX01DamageManifest();
    this.manager.registerComponents(specs);
    this.propagation.registerEdges(edges);
    this.recomputeModifiers();
  }

  public setMode(mode: StructuralSimulationMode): void {
    this.mode = mode;
  }

  /** Applies targeted damage to a specific component and cascades along explicit mechanical edges. */
  public applyComponentDamage(params: {
    componentId: string;
    damageType: DamageType;
    severity: number;
    appliedImpulseNS?: number;
    tick: number;
    simTimeS: number;
    impactLocationLocalM?: Vec3;
    failureReason?: string;
    sourceEventKey?: string;
    skipTargetIds?: ReadonlySet<string>;
  }): number {
    const t0 = nowMs();
    const evt = this.manager.applyDamage({
      componentId: params.componentId,
      damageType: params.damageType,
      severity: params.severity,
      appliedImpulseNS: params.appliedImpulseNS ?? 0,
      tick: params.tick,
      simTimeS: params.simTimeS,
      impactLocationLocalM: params.impactLocationLocalM,
      failureReason: params.failureReason,
      sourceEventKey: params.sourceEventKey,
    });
    let totalEvents = evt ? 1 : 0;
    if (evt) {
      totalEvents += this.propagation.propagateFrom(
        this.manager,
        params.componentId,
        params.severity,
        params.sourceEventKey ?? evt.eventId,
        params.tick,
        params.simTimeS,
        params.skipTargetIds,
      );
      this.recomputeModifiers();
    }
    this.lastTotalDamageTimeMs += nowMs() - t0;
    return totalEvents;
  }

  /** Maps a Phase 5.1 non-ground collision event to real impacted vehicle components. */
  public processCollisionEvent(
    event: CollisionPairEvent,
    vehicleBodyId: string,
    vehiclePose: {
      positionWorldM: Vec3;
      orientation: Quat;
      linearVelocityWorldMS: Vec3;
      angularVelocityWorldRadS: Vec3;
    },
    tick: number,
    simTimeS: number,
    collisionWorld?: CollisionWorld,
    ignoreGroundPlaneId = 'ground_plane',
    wheelStates?: readonly DetachedWheelTransferState[],
  ): number {
    const t0 = nowMs();
    if (event.normalImpulseNS <= 0) return 0;
    if (event.bodyAId === ignoreGroundPlaneId || event.bodyBId === ignoreGroundPlaneId) return 0;
    if (event.bodyAId !== vehicleBodyId && event.bodyBId !== vehicleBodyId) return 0;

    const otherId = event.bodyAId === vehicleBodyId ? event.bodyBId : event.bodyAId;
    this.lastCollisionRef = `${otherId}@tick${tick}`;
    const localPt = worldPointToBodyInto(
      this.scratchLocal,
      vehiclePose.positionWorldM,
      vehiclePose.orientation,
      event.pointWorldM,
    );

    const baseKey = `col_${otherId}_${tick}`;
    const directTargets: Array<{ componentId: string; impulseNS: number }> = [];

    // Zone-based targeting using exact KX-01 ISO 8855 coordinates (+X fwd, +Y left, +Z up)
    if (localPt.x > 0.85) {
      directTargets.push({ componentId: 'chassis_front', impulseNS: event.normalImpulseNS });
      if (event.normalImpulseNS > 2500) {
        directTargets.push({ componentId: 'engine_cooling', impulseNS: event.normalImpulseNS * 0.65 });
      }
      if (event.normalImpulseNS > 4000) {
        directTargets.push({ componentId: 'engine_mount', impulseNS: event.normalImpulseNS * 0.55 });
        directTargets.push({ componentId: 'steer_rack', impulseNS: event.normalImpulseNS * 0.45 });
      }
    } else if (localPt.x < -0.85) {
      directTargets.push({ componentId: 'chassis_rear', impulseNS: event.normalImpulseNS });
      if (event.normalImpulseNS > 3500) {
        directTargets.push({ componentId: 'differential', impulseNS: event.normalImpulseNS * 0.5 });
      }
    } else {
      directTargets.push({ componentId: 'chassis_side', impulseNS: event.normalImpulseNS });
      directTargets.push({ componentId: 'chassis_cabin', impulseNS: event.normalImpulseNS * 0.5 });
    }

    // Check proximity to each corner wheel/suspension assembly (local X, Y)
    for (let i = 0; i < 4; i += 1) {
      const lower = CORNER_LOWER[i];
      const mountSpec = this.manager.getComponent(`susp_mount_${lower}`)?.spec.localPositionM;
      if (!mountSpec) continue;
      const dist = Math.hypot(localPt.x - mountSpec.x, localPt.y - mountSpec.y);
      if (dist < 0.95) {
        const factor = Math.max(0.25, 1 - dist / 1.1);
        const cornerImp = event.normalImpulseNS * factor;
        directTargets.push({ componentId: `wheel_rim_${lower}`, impulseNS: cornerImp * 0.8 });
        directTargets.push({ componentId: `tyre_${lower}`, impulseNS: cornerImp * 0.7 });
        directTargets.push({ componentId: `susp_arm_${lower}`, impulseNS: cornerImp * 0.65 });
        directTargets.push({ componentId: `susp_mount_${lower}`, impulseNS: cornerImp * 0.55 });
        if (i < 2) {
          directTargets.push({ componentId: `steer_linkage_${lower}`, impulseNS: cornerImp * 0.55 });
        }
      }
    }

    // Prevent load-path propagation from double-damaging any component directly hit in this same event
    const directHitIds = new Set<string>(directTargets.map((t) => t.componentId));
    let hitCount = 0;
    for (let i = 0; i < directTargets.length; i += 1) {
      const target = directTargets[i];
      hitCount += this.applyScaledImpulse(
        target.componentId,
        target.impulseNS,
        localPt,
        tick,
        simTimeS,
        baseKey,
        directHitIds,
      );
    }

    this.propagation.processDetachments(this.manager, vehiclePose, tick, simTimeS, collisionWorld, wheelStates);
    this.recomputeModifiers();
    this.lastTotalDamageTimeMs += nowMs() - t0;
    return hitCount;
  }

  /**
   * Synchronizes chassis & suspension mount damage directly from authoritative Phase 5.3
   * `StructuralSolver` state (NO duplicate chassis damage model).
   */
  public syncFromStructuralSolver(
    solver: StructuralSolver,
    tick: number,
    simTimeS: number,
    vehiclePose?: {
      positionWorldM: Vec3;
      orientation: Quat;
      linearVelocityWorldMS: Vec3;
      angularVelocityWorldRadS: Vec3;
    },
    collisionWorld?: CollisionWorld,
    wheelStates?: readonly DetachedWheelTransferState[],
  ): number {
    const t0 = nowMs();
    const diag = solver.getDiagnostics();
    let events = 0;

    // 1. Newly fractured structural beams map to their exact region component
    const fractures = solver.getFractureEvents();
    for (let i = 0; i < fractures.length; i += 1) {
      const f = fractures[i];
      const key = `${f.beamId}@${f.tick}`;
      if (this.processedStructuralFractures.has(key)) continue;
      this.processedStructuralFractures.add(key);

      const regionId = f.beamId.includes('f_') || i % 4 === 0 ? 'chassis_front' : 'chassis_cabin';
      events += this.applyComponentDamage({
        componentId: regionId,
        damageType: 'fracture',
        severity: 0.25,
        appliedImpulseNS: Math.abs(f.axialForceN) * (1 / 120),
        tick,
        simTimeS,
        failureReason: `structural_beam_fracture:${f.beamId}:${f.cause}`,
        sourceEventKey: `frac_${key}`,
      });
    }

    // 2. Live structural mounting-point displacements affect suspension mounts authoritatively
    for (let i = 0; i < 4; i += 1) {
      const dispM = diag.mountDisplacementsM[i];
      if (dispM > 0.03) {
        const lower = CORNER_LOWER[i];
        const sev = Math.min(0.6, (dispM - 0.03) * 3.5);
        events += this.applyComponentDamage({
          componentId: `susp_mount_${lower}`,
          damageType: 'yield',
          severity: sev,
          tick,
          simTimeS,
          sourceEventKey: `smount_${lower}_${Math.floor(dispM * 50)}`,
        });
      }
    }

    if (vehiclePose) {
      this.propagation.processDetachments(this.manager, vehiclePose, tick, simTimeS, collisionWorld, wheelStates);
    }
    if (events > 0) this.recomputeModifiers();
    this.lastTotalDamageTimeMs += nowMs() - t0;
    return events;
  }

  /** Recomputes zero-allocation `VehicleDamageModifiers` from authoritative component states. */
  public recomputeModifiers(): VehicleDamageModifiers {
    const t0 = nowMs();
    const m = this.modifiers;

    for (let i = 0; i < 4; i += 1) {
      const lower = CORNER_LOWER[i];
      const cm = m.corners[i];
      const spring = this.manager.getComponent(`susp_spring_${lower}`)!;
      const damper = this.manager.getComponent(`susp_damper_${lower}`)!;
      const arm = this.manager.getComponent(`susp_arm_${lower}`)!;
      const mount = this.manager.getComponent(`susp_mount_${lower}`)!;
      const tyre = this.manager.getComponent(`tyre_${lower}`)!;
      const rim = this.manager.getComponent(`wheel_rim_${lower}`)!;
      const bearing = this.manager.getComponent(`wheel_bearing_${lower}`)!;
      const wheelAsm = this.manager.getComponent(`wheel_assembly_${lower}`)!;
      const axle = this.manager.getComponent(`axle_${lower}`)!;

      const structuralSupport = Math.min(arm.functionalCapability, mount.functionalCapability);
      cm.suspCollapsed =
        spring.condition === 'failed' || arm.condition === 'failed' || mount.condition === 'failed';
      cm.springFactor = cm.suspCollapsed ? 0.15 : Math.max(0.25, spring.functionalCapability * (0.5 + 0.5 * structuralSupport));
      cm.dampingFactor = damper.condition === 'failed' ? 0.1 : Math.max(0.15, damper.functionalCapability);
      cm.suspPlayM = (1 - structuralSupport) * 0.04;

      cm.tyrePressureRatio = tyre.tyrePressureRatio;
      cm.tyrePunctured = tyre.tyrePunctured;
      cm.rimBendRatio = rim.rimBendRatio;
      const tyreCap = tyre.condition === 'failed' ? 0.25 : tyre.functionalCapability;
      cm.tyreGripFactor = Math.max(0.18, tyreCap * (0.55 + 0.45 * tyre.tyrePressureRatio));
      cm.tyreRadiusOffsetM = -(tyre.tyrePunctured ? (1 - tyre.tyrePressureRatio) * 0.055 : 0);

      cm.bearingDragAddNm = bearing.bearingWearRatio * 28 + (bearing.condition === 'failed' ? 45 : 0);
      cm.viscousDragFactor = 1 + bearing.bearingWearRatio * 3.0 + (tyre.tyrePunctured ? 1.5 : 0);
      cm.wheelDetached =
        wheelAsm.condition === 'detached' || wheelAsm.attachmentState === 'detached';
      cm.axleConnected = axle.condition !== 'failed' && axle.condition !== 'detached' && !cm.wheelDetached;
    }

    // Steering consequences
    const rack = this.manager.getComponent('steer_rack')!;
    const col = this.manager.getComponent('steer_column')!;
    const linkFL = this.manager.getComponent('steer_linkage_fl')!;
    const linkFR = this.manager.getComponent('steer_linkage_fr')!;
    m.steerFailed =
      rack.condition === 'failed' ||
      col.condition === 'failed' ||
      (linkFL.condition === 'failed' && linkFR.condition === 'failed');
    const linkAvg = 0.5 * (linkFL.functionalCapability + linkFR.functionalCapability);
    m.steerAuthorityFactor = m.steerFailed
      ? 0
      : Math.max(0.2, Math.min(rack.functionalCapability, col.functionalCapability) * (0.35 + 0.65 * linkAvg));
    m.steerOffsetRad = rack.steerOffsetRad + linkFL.steerOffsetRad + linkFR.steerOffsetRad;
    m.steerRateFactor = m.steerFailed ? 0 : Math.max(0.25, rack.functionalCapability);

    // Engine & Drivetrain consequences
    const eng = this.manager.getComponent('engine_block')!;
    const cool = this.manager.getComponent('engine_cooling')!;
    const lube = this.manager.getComponent('engine_lubrication')!;
    const engMount = this.manager.getComponent('engine_mount')!;
    const clutch = this.manager.getComponent('clutch')!;
    const gearbox = this.manager.getComponent('gearbox')!;
    const diff = this.manager.getComponent('differential')!;
    const shaft = this.manager.getComponent('driveshaft')!;

    const pt = m.powertrain;
    pt.engineFailed = eng.condition === 'failed';
    pt.engineShutdown = pt.engineFailed || lube.condition === 'failed';
    const coolPenalty = cool.condition === 'failed' ? 0.65 : 0.8 + 0.2 * cool.coolingEffectiveness;
    const lubePenalty = lube.condition === 'failed' ? 0 : 0.75 + 0.25 * lube.lubricationEffectiveness;
    pt.engineTorqueFactor = pt.engineShutdown
      ? 0
      : Math.max(0.15, eng.functionalCapability * coolPenalty * lubePenalty);
    pt.engineFrictionAddNm = (1 - eng.functionalCapability) * 28 + (1 - lube.lubricationEffectiveness) * 35;
    pt.engineMaxRpmFactor = pt.engineShutdown ? 0 : Math.max(0.55, 0.55 + 0.45 * eng.functionalCapability);

    pt.clutchCapacityFactor = clutch.condition === 'failed' ? 0 : Math.max(0.2, clutch.functionalCapability);
    pt.gearboxEfficiencyFactor =
      gearbox.condition === 'failed' ? 0 : Math.max(0.35, 0.35 + 0.65 * gearbox.functionalCapability);
    pt.gearboxMaxGear =
      gearbox.condition === 'failed'
        ? 0
        : gearbox.condition === 'critical'
          ? 2
          : gearbox.condition === 'damaged'
            ? 4
            : 99;
    pt.diffTorqueFactor = diff.condition === 'failed' ? 0 : Math.max(0.25, diff.functionalCapability);
    pt.drivelineConnected =
      shaft.condition !== 'failed' &&
      diff.condition !== 'failed' &&
      gearbox.condition !== 'failed' &&
      engMount.condition !== 'failed';
    pt.drivenAxleConnected = [
      m.corners[0].axleConnected && pt.drivelineConnected,
      m.corners[1].axleConnected && pt.drivelineConnected,
      m.corners[2].axleConnected && pt.drivelineConnected,
      m.corners[3].axleConnected && pt.drivelineConnected,
    ];

    // Track total detached component mass so chassis effective mass decreases cleanly on wheel release
    let detachedMassKg = 0;
    const detachedBodies = this.propagation.getDetachedBodies();
    for (let i = 0; i < detachedBodies.length; i += 1) {
      detachedMassKg += detachedBodies[i].massKg;
    }
    m.detachedMassKg = detachedMassKg;

    this.lastStateUpdateTimeMs += nowMs() - t0;
    return m;
  }

  /** Returns active modifiers ONLY when operating in non-production experimental mode (or explicit override). */
  public getActiveModifiers(forceApply = false): VehicleDamageModifiers | undefined {
    if (!forceApply && this.mode === 'rigid_body') return undefined;
    return this.modifiers;
  }

  /** Resets all damage, attachments, detached bodies, modifiers, and optionally the structural solver. */
  public resetAll(structuralSolver?: StructuralSolver, collisionWorld?: CollisionWorld): void {
    this.manager.resetAll();
    this.propagation.resetAll(collisionWorld);
    this.processedStructuralFractures.clear();
    this.thermalEpisodeFlags.clear();
    this.lastCollisionRef = null;
    this.lastStateUpdateTimeMs = 0;
    this.lastTotalDamageTimeMs = 0;
    if (structuralSolver) structuralSolver.reset();
    this.recomputeModifiers();
  }

  /**
   * Synchronizes sustained thermal and lubrication exposure into Phase 5.4
   * mechanical component damage events.
   *
   * Each failure mode is guarded by per-episode hysteresis flags so a single
   * overheat/starvation episode records at most one damage event instead of
   * spamming damage every 120 Hz tick. Flags clear on resetAll() or once the
   * subsystem cools/recovers cleanly below its reset threshold.
   */
  public syncThermalFailures(
    thermalState: VehicleThermalState,
    tick: number,
    simTimeS: number,
  ): number {
    const t0 = nowMs();
    let events = 0;

    // 1. Coolant boiling / severe cooling fault -> engine_cooling
    if (thermalState.coolantBoiling) {
      if (!this.thermalEpisodeFlags.has('coolant_boil')) {
        this.thermalEpisodeFlags.add('coolant_boil');
        events += this.applyComponentDamage({
          componentId: 'engine_cooling',
          damageType: 'thermal',
          severity: 0.35,
          tick,
          simTimeS,
          failureReason: 'coolant_boiling_overpressure',
          sourceEventKey: `thermal_coolant_boil@${tick}`,
        });
      }
    } else if (thermalState.coolantTempC < 100 && thermalState.engineOverheatAccumS <= 0.5) {
      this.thermalEpisodeFlags.delete('coolant_boil');
    }

    // 2. Sustained engine overheating -> engine_block
    if (thermalState.engineThermalSeized) {
      if (!this.thermalEpisodeFlags.has('engine_seize')) {
        this.thermalEpisodeFlags.add('engine_seize');
        events += this.applyComponentDamage({
          componentId: 'engine_block',
          damageType: 'thermal',
          severity: 1.0,
          tick,
          simTimeS,
          failureReason: 'thermal_seizure_sustained_overheat',
          sourceEventKey: `thermal_engine_seize@${tick}`,
        });
      }
    } else if (thermalState.engineOverheatAccumS >= 8) {
      if (!this.thermalEpisodeFlags.has('engine_overheat')) {
        this.thermalEpisodeFlags.add('engine_overheat');
        events += this.applyComponentDamage({
          componentId: 'engine_block',
          damageType: 'thermal',
          severity: 0.45,
          tick,
          simTimeS,
          failureReason: 'sustained_engine_overheat',
          sourceEventKey: `thermal_engine_overheat@${tick}`,
        });
      }
    } else if (thermalState.coolantTempC < 98 && thermalState.engineOverheatAccumS <= 0.5) {
      this.thermalEpisodeFlags.delete('engine_overheat');
    }

    // 3. Sustained oil starvation / pump loss -> engine_lubrication
    if (thermalState.oilStarveAccumS >= 5) {
      if (!this.thermalEpisodeFlags.has('oil_starve')) {
        this.thermalEpisodeFlags.add('oil_starve');
        events += this.applyComponentDamage({
          componentId: 'engine_lubrication',
          damageType: 'lubrication',
          severity: 0.55,
          tick,
          simTimeS,
          failureReason: thermalState.oilPumpFailed
            ? 'oil_pump_failure_starvation'
            : 'low_oil_starvation',
          sourceEventKey: `thermal_oil_starve@${tick}`,
        });
      }
    } else if (!thermalState.oilStarved && thermalState.oilStarveAccumS <= 0.5) {
      this.thermalEpisodeFlags.delete('oil_starve');
    }

    // 4. Sustained clutch overheating -> clutch
    if (thermalState.clutchOverheatAccumS >= 4) {
      if (!this.thermalEpisodeFlags.has('clutch_overheat')) {
        this.thermalEpisodeFlags.add('clutch_overheat');
        events += this.applyComponentDamage({
          componentId: 'clutch',
          damageType: 'thermal',
          severity: 0.4,
          tick,
          simTimeS,
          failureReason: 'clutch_sustained_thermal_glazing',
          sourceEventKey: `thermal_clutch_overheat@${tick}`,
        });
      }
    } else if (thermalState.clutchTempC < 200 && thermalState.clutchOverheatAccumS <= 0.5) {
      this.thermalEpisodeFlags.delete('clutch_overheat');
    }

    // 5. Sustained gearbox overheating -> gearbox
    if (thermalState.gearboxOverheatAccumS >= 8) {
      if (!this.thermalEpisodeFlags.has('gearbox_overheat')) {
        this.thermalEpisodeFlags.add('gearbox_overheat');
        events += this.applyComponentDamage({
          componentId: 'gearbox',
          damageType: 'thermal',
          severity: 0.35,
          tick,
          simTimeS,
          failureReason: 'gearbox_oil_overheat',
          sourceEventKey: `thermal_gearbox_overheat@${tick}`,
        });
      }
    } else if (thermalState.gearboxTempC < 115 && thermalState.gearboxOverheatAccumS <= 0.5) {
      this.thermalEpisodeFlags.delete('gearbox_overheat');
    }

    // 6. Sustained differential overheating -> differential
    if (thermalState.diffOverheatAccumS >= 8) {
      if (!this.thermalEpisodeFlags.has('diff_overheat')) {
        this.thermalEpisodeFlags.add('diff_overheat');
        events += this.applyComponentDamage({
          componentId: 'differential',
          damageType: 'thermal',
          severity: 0.35,
          tick,
          simTimeS,
          failureReason: 'differential_oil_overheat',
          sourceEventKey: `thermal_diff_overheat@${tick}`,
        });
      }
    } else if (thermalState.differentialTempC < 115 && thermalState.diffOverheatAccumS <= 0.5) {
      this.thermalEpisodeFlags.delete('diff_overheat');
    }

    // 7. Sustained per-corner tyre overheating -> tyre_fl..rr
    for (let i = 0; i < 4; i += 1) {
      const lower = CORNER_LOWER[i];
      const flag = `tyre_overheat_${lower}`;
      if (thermalState.tyreOverheatAccumS[i] >= 6) {
        if (!this.thermalEpisodeFlags.has(flag)) {
          this.thermalEpisodeFlags.add(flag);
          events += this.applyComponentDamage({
            componentId: `tyre_${lower}`,
            damageType: 'thermal',
            severity: 0.35,
            tick,
            simTimeS,
            failureReason: 'tyre_sustained_thermal_degradation',
            sourceEventKey: `thermal_tyre_overheat_${lower}@${tick}`,
          });
        }
      } else if (thermalState.tyreTreadTempC[i] < 105 && thermalState.tyreOverheatAccumS[i] <= 0.5) {
        this.thermalEpisodeFlags.delete(flag);
      }
    }

    this.lastTotalDamageTimeMs += nowMs() - t0;
    return events;
  }

  public resetTimingCounters(): void {
    this.manager.resetTimingCounters();
    this.propagation.resetTimingCounters();
    this.lastStateUpdateTimeMs = 0;
    this.lastTotalDamageTimeMs = 0;
  }

  public getDiagnostics(): DamageDiagnosticsSnapshot {
    const counts = this.manager.countByCondition();
    return {
      mode: this.mode,
      registeredComponentCount: this.manager.getComponentIds().length,
      healthyCount: counts.healthy,
      wornCount: counts.worn,
      damagedCount: counts.damaged,
      criticalCount: counts.critical,
      failedCount: counts.failed,
      detachedCount: counts.detached,
      damageEventCount: this.manager.getEvents().length,
      propagationEventCount: this.manager.getPropagationEventCount(),
      failureReasons: this.manager.collectFailureReasons(),
      lastCollisionRef: this.lastCollisionRef,
      eventProcessingTimeMs: this.manager.getLastEventProcessingTimeMs(),
      stateUpdateTimeMs: this.lastStateUpdateTimeMs,
      propagationTimeMs: this.propagation.getLastPropagationTimeMs(),
      attachmentUpdateTimeMs: this.propagation.getLastAttachmentTimeMs(),
      totalDamageTimeMs: this.lastTotalDamageTimeMs,
    };
  }

  public createSnapshot(): DamageSnapshot {
    return {
      mode: this.mode,
      components: this.manager.createComponentSnapshots(),
      detachedBodies: this.propagation.getDetachedBodies(),
      diagnostics: this.getDiagnostics(),
    };
  }

  private applyScaledImpulse(
    componentId: string,
    impulseNS: number,
    localPt: Vec3,
    tick: number,
    simTimeS: number,
    sourceEventKey: string,
    skipTargetIds?: ReadonlySet<string>,
  ): number {
    const comp = this.manager.getComponent(componentId);
    if (!comp) return 0;
    const sev = impulseNS / comp.spec.impulseScaleNS;
    if (sev < 0.05) return 0;
    return this.applyComponentDamage({
      componentId,
      damageType: 'impact',
      severity: sev,
      appliedImpulseNS: impulseNS,
      tick,
      simTimeS,
      impactLocationLocalM: localPt,
      sourceEventKey,
      skipTargetIds,
    });
  }
}

function buildKX01DamageManifest(): { specs: DamageComponentSpec[]; edges: DamageDependencyEdge[] } {
  const vCfg = createKx01VehicleConfig();
  const specs: DamageComponentSpec[] = [
    // Chassis structural regions (mapped to KX-01 Phase 5.3 groups)
    { id: 'chassis_front', name: 'Front Chassis Structure', category: 'chassis', massKg: 140, damageThreshold: 0.12, failureThreshold: 1.0, impulseScaleNS: 9000, detachable: false, repairable: true, structuralRefs: ['front_section', 'front_cross_member'], localPositionM: { x: 1.65, y: 0, z: 0.05 } },
    { id: 'chassis_rear', name: 'Rear Chassis Structure', category: 'chassis', massKg: 130, damageThreshold: 0.12, failureThreshold: 1.0, impulseScaleNS: 9000, detachable: false, repairable: true, structuralRefs: ['rear_section', 'rear_cross_member'], localPositionM: { x: -1.65, y: 0, z: 0.05 } },
    { id: 'chassis_cabin', name: 'Cabin Safety Cell', category: 'chassis', massKg: 320, damageThreshold: 0.15, failureThreshold: 1.0, impulseScaleNS: 12000, detachable: false, repairable: true, structuralRefs: ['cabin_section'], localPositionM: { x: -0.1, y: 0, z: 0.15 } },
    { id: 'chassis_side', name: 'Side Rocker Sills', category: 'chassis', massKg: 90, damageThreshold: 0.12, failureThreshold: 1.0, impulseScaleNS: 8000, detachable: false, repairable: true, structuralRefs: ['side_links'], localPositionM: { x: -0.22, y: 0.94, z: -0.13 } },

    // Steering system
    { id: 'steer_rack', name: 'Steering Rack', category: 'steering', massKg: 12, damageThreshold: 0.12, failureThreshold: 1.0, impulseScaleNS: 7000, detachable: false, repairable: true, structuralRefs: ['front_cross_member'], localPositionM: { x: 1.32, y: 0, z: -0.08 } },
    { id: 'steer_column', name: 'Steering Column', category: 'steering', massKg: 8, damageThreshold: 0.12, failureThreshold: 1.0, impulseScaleNS: 8000, detachable: false, repairable: true, structuralRefs: ['cabin_section'], localPositionM: { x: 0.65, y: 0.35, z: 0.25 } },
    { id: 'steer_linkage_fl', name: 'FL Steering Tie-Rod', category: 'steering', corner: 'FL', massKg: 2.5, damageThreshold: 0.10, failureThreshold: 1.0, impulseScaleNS: 4500, detachable: false, repairable: true, structuralRefs: ['f_axl_ll'], localPositionM: { x: 1.285, y: 0.68, z: -0.08 } },
    { id: 'steer_linkage_fr', name: 'FR Steering Tie-Rod', category: 'steering', corner: 'FR', massKg: 2.5, damageThreshold: 0.10, failureThreshold: 1.0, impulseScaleNS: 4500, detachable: false, repairable: true, structuralRefs: ['f_axl_lr'], localPositionM: { x: 1.285, y: -0.68, z: -0.08 } },

    // Engine (explicit component-condition foundations; no invented coolant °C / oil bar telemetry)
    { id: 'engine_block', name: 'Engine Block', category: 'engine', massKg: 145, damageThreshold: 0.12, failureThreshold: 1.0, impulseScaleNS: 11000, detachable: false, repairable: true, structuralRefs: ['front_section'], localPositionM: { x: 1.15, y: 0, z: 0.05 } },
    { id: 'engine_cooling', name: 'Cooling System (Condition)', category: 'engine', massKg: 16, damageThreshold: 0.10, failureThreshold: 1.0, impulseScaleNS: 5000, detachable: false, repairable: true, structuralRefs: ['front_section'], localPositionM: { x: 1.85, y: 0, z: 0.04 } },
    { id: 'engine_lubrication', name: 'Lubrication System (Condition)', category: 'engine', massKg: 10, damageThreshold: 0.10, failureThreshold: 1.0, impulseScaleNS: 7500, detachable: false, repairable: true, structuralRefs: ['front_section'], localPositionM: { x: 1.15, y: 0, z: -0.14 } },
    { id: 'engine_mount', name: 'Engine Mounts', category: 'engine', massKg: 14, damageThreshold: 0.12, failureThreshold: 1.0, impulseScaleNS: 6500, detachable: false, repairable: true, structuralRefs: ['front_cross_member'], localPositionM: { x: 1.15, y: 0, z: -0.10 } },

    // Drivetrain
    { id: 'clutch', name: 'Clutch Assembly', category: 'drivetrain', massKg: 12, damageThreshold: 0.12, failureThreshold: 1.0, impulseScaleNS: 9500, detachable: false, repairable: true, structuralRefs: ['cabin_section'], localPositionM: { x: 0.65, y: 0, z: -0.08 } },
    { id: 'gearbox', name: 'Gearbox', category: 'drivetrain', massKg: 48, damageThreshold: 0.12, failureThreshold: 1.0, impulseScaleNS: 10500, detachable: false, repairable: true, structuralRefs: ['cabin_section'], localPositionM: { x: 0.35, y: 0, z: -0.08 } },
    { id: 'driveshaft', name: 'Driveshaft', category: 'drivetrain', massKg: 14, damageThreshold: 0.12, failureThreshold: 1.0, impulseScaleNS: 8500, detachable: false, repairable: true, structuralRefs: ['cabin_section'], localPositionM: { x: -0.4, y: 0, z: -0.12 } },
    { id: 'differential', name: 'Rear Differential', category: 'drivetrain', massKg: 34, damageThreshold: 0.12, failureThreshold: 1.0, impulseScaleNS: 9500, detachable: false, repairable: true, structuralRefs: ['rear_cross_member'], localPositionM: { x: -1.185, y: 0, z: -0.12 } },
  ];

  const edges: DamageDependencyEdge[] = [
    // Chassis load paths
    { id: 'e_chf_cool', sourceId: 'chassis_front', targetId: 'engine_cooling', triggerCondition: 'damaged', attenuation: 0.70, reason: 'front_structure_crush_cooling' },
    { id: 'e_chf_emnt', sourceId: 'chassis_front', targetId: 'engine_mount', triggerCondition: 'critical', attenuation: 0.55, reason: 'front_structure_shift_engine_mount' },
    { id: 'e_chf_rack', sourceId: 'chassis_front', targetId: 'steer_rack', triggerCondition: 'critical', attenuation: 0.50, reason: 'front_structure_deform_rack' },
    { id: 'e_emnt_eng', sourceId: 'engine_mount', targetId: 'engine_block', triggerCondition: 'failed', attenuation: 0.45, reason: 'engine_mount_failure_shock' },
    { id: 'e_emnt_shaft', sourceId: 'engine_mount', targetId: 'driveshaft', triggerCondition: 'failed', attenuation: 0.55, reason: 'engine_shift_driveshaft_bind' },
    { id: 'e_rack_lfl', sourceId: 'steer_rack', targetId: 'steer_linkage_fl', triggerCondition: 'failed', attenuation: 0.65, reason: 'rack_failure_tie_rod' },
    { id: 'e_rack_lfr', sourceId: 'steer_rack', targetId: 'steer_linkage_fr', triggerCondition: 'failed', attenuation: 0.65, reason: 'rack_failure_tie_rod' },
    { id: 'e_cool_eng', sourceId: 'engine_cooling', targetId: 'engine_block', triggerCondition: 'failed', attenuation: 0.45, reason: 'cooling_loss_engine_damage' },
    { id: 'e_lube_eng', sourceId: 'engine_lubrication', targetId: 'engine_block', triggerCondition: 'failed', attenuation: 0.75, reason: 'lubrication_loss_seizure' },
    { id: 'e_chr_diff', sourceId: 'chassis_rear', targetId: 'differential', triggerCondition: 'critical', attenuation: 0.50, reason: 'rear_structure_impact_diff' },
    { id: 'e_gbx_clutch', sourceId: 'gearbox', targetId: 'clutch', triggerCondition: 'failed', attenuation: 0.50, reason: 'gearbox_lock_clutch_shock' },
  ];

  // Register per-corner suspension, tyre, wheel, rim, bearing, wheel assembly (detachable), and axle
  for (let i = 0; i < 4; i += 1) {
    const corner = CORNERS[i];
    const lower = CORNER_LOWER[i];
    const mp = vCfg.wheels[i].mountPositionBodyM;
    const isFront = i < 2;
    const refNode = isFront
      ? (i === 0 ? 'f_axl_ll' : 'f_axl_lr')
      : (i === 2 ? 'r_axl_ll' : 'r_axl_lr');

    specs.push(
      { id: `susp_spring_${lower}`, name: `${corner} Coil Spring`, category: 'suspension', corner, massKg: 4.5, damageThreshold: 0.12, failureThreshold: 1.0, impulseScaleNS: 7500, detachable: false, repairable: true, structuralRefs: [refNode], localPositionM: { ...mp } },
      { id: `susp_damper_${lower}`, name: `${corner} Damper`, category: 'suspension', corner, massKg: 3.5, damageThreshold: 0.12, failureThreshold: 1.0, impulseScaleNS: 6500, detachable: false, repairable: true, structuralRefs: [refNode], localPositionM: { ...mp } },
      { id: `susp_arm_${lower}`, name: `${corner} Control Arm`, category: 'suspension', corner, massKg: 6.5, damageThreshold: 0.12, failureThreshold: 1.0, impulseScaleNS: 6000, detachable: false, repairable: true, structuralRefs: [refNode], localPositionM: { ...mp } },
      { id: `susp_mount_${lower}`, name: `${corner} Strut Mount`, category: 'suspension', corner, massKg: 5.0, damageThreshold: 0.12, failureThreshold: 1.0, impulseScaleNS: 6500, detachable: false, repairable: true, structuralRefs: [refNode], localPositionM: { ...mp } },
      { id: `tyre_${lower}`, name: `${corner} Tyre`, category: 'tyre', corner, massKg: 10.0, damageThreshold: 0.10, failureThreshold: 1.0, impulseScaleNS: 4500, detachable: false, repairable: true, structuralRefs: [`wheel_assembly_${lower}`], localPositionM: { x: mp.x, y: mp.y, z: -0.2 } },
      { id: `wheel_rim_${lower}`, name: `${corner} Wheel Rim`, category: 'wheel', corner, massKg: 9.5, damageThreshold: 0.10, failureThreshold: 1.0, impulseScaleNS: 5500, detachable: false, repairable: true, structuralRefs: [`wheel_assembly_${lower}`], localPositionM: { x: mp.x, y: mp.y, z: -0.2 } },
      { id: `wheel_bearing_${lower}`, name: `${corner} Wheel Bearing`, category: 'wheel', corner, massKg: 2.0, damageThreshold: 0.12, failureThreshold: 1.0, impulseScaleNS: 6500, detachable: false, repairable: true, structuralRefs: [`wheel_assembly_${lower}`], localPositionM: { x: mp.x, y: mp.y, z: -0.2 } },
      { id: `wheel_assembly_${lower}`, name: `${corner} Wheel Assembly`, category: 'wheel', corner, massKg: 21.5, damageThreshold: 0.15, failureThreshold: 1.0, impulseScaleNS: 8500, detachable: true, repairable: true, structuralRefs: [refNode, `susp_arm_${lower}`], localPositionM: { x: mp.x, y: mp.y, z: -0.2 } },
      { id: `axle_${lower}`, name: `${corner} Half-Shaft / Axle`, category: 'drivetrain', corner, massKg: 6.0, damageThreshold: 0.12, failureThreshold: 1.0, impulseScaleNS: 7000, detachable: false, repairable: true, structuralRefs: [refNode], localPositionM: { x: mp.x, y: mp.y * 0.5, z: -0.15 } },
    );

    // Explicit per-corner load-path dependencies
    edges.push(
      { id: `e_mnt_arm_${lower}`, sourceId: `susp_mount_${lower}`, targetId: `susp_arm_${lower}`, triggerCondition: 'failed', attenuation: 0.70, reason: `${lower}_mount_failure_control_arm` },
      { id: `e_mnt_spr_${lower}`, sourceId: `susp_mount_${lower}`, targetId: `susp_spring_${lower}`, triggerCondition: 'failed', attenuation: 0.60, reason: `${lower}_mount_failure_spring` },
      { id: `e_mnt_dmp_${lower}`, sourceId: `susp_mount_${lower}`, targetId: `susp_damper_${lower}`, triggerCondition: 'failed', attenuation: 0.55, reason: `${lower}_mount_failure_damper` },
      { id: `e_arm_wsm_${lower}`, sourceId: `susp_arm_${lower}`, targetId: `wheel_assembly_${lower}`, triggerCondition: 'failed', attenuation: 1.0, reason: `${lower}_control_arm_severed_wheel` },
      { id: `e_rim_tyr_${lower}`, sourceId: `wheel_rim_${lower}`, targetId: `tyre_${lower}`, triggerCondition: 'critical', attenuation: 0.65, reason: `${lower}_bent_rim_tyre_puncture` },
      { id: `e_arm_axl_${lower}`, sourceId: `susp_arm_${lower}`, targetId: `axle_${lower}`, triggerCondition: 'failed', attenuation: 0.85, reason: `${lower}_control_arm_failure_axle` },
      { id: `e_wsm_axl_${lower}`, sourceId: `wheel_assembly_${lower}`, targetId: `axle_${lower}`, triggerCondition: 'detached', attenuation: 1.0, reason: `${lower}_wheel_detached_axle_disconnect` },
    );
    if (!isFront) {
      edges.push({ id: `e_diff_axl_${lower}`, sourceId: 'differential', targetId: `axle_${lower}`, triggerCondition: 'failed', attenuation: 0.70, reason: `diff_failure_${lower}_axle` });
    }
  }

  return { specs, edges };
}
