import type { DrivetrainRuntimeProfile } from '../../engineering/drivetrain/DrivetrainTypes';
import type { EngineRuntimeProfile } from '../../engineering/engine/compiler/EngineRuntimeProfile';
import { CollisionWorld } from '../collision/CollisionWorld';
import { VehicleCollisionAdapter } from '../collision/VehicleCollisionAdapter';
import type { SimulationConfig } from '../core/SimulationConfig';
import {
  createInitialPowertrainState,
  type PowertrainSimulationState,
} from '../core/SimulationState';
import type { DifferentialType } from '../core/SimulationTypes';
import type { DetachedWheelTransferState } from '../damage/DamagePropagation';
import { VehicleDamageSystem } from '../damage/VehicleDamageSystem';
import { lengthVec3, vec3, worldToBodyDirInto } from '../dynamics/CoordinateTransforms';
import { FuelSystem } from '../powertrain/FuelSystem';
import { PowertrainSystem } from '../powertrain/PowertrainSystem';
import { StructuralRigidBodyBridge } from '../structural/StructuralRigidBodyBridge';
import { StructuralSolver } from '../structural/StructuralSolver';
import {
  buildKX01StructuralChassis,
  type KX01StructuralChassisBuild,
} from '../structural/vehicles/KX01StructuralChassis';
import type { RoadTerrainProfile } from '../contact/GroundPlane';
import type { RoadSurfaceId } from '../surfaces/RoadSurfaceTypes';
import { VehicleThermalSystem } from '../thermal/VehicleThermalSystem';
import { createInitialTyreState } from '../tyres/TyreState';
import type { VehicleConfig } from '../vehicle/VehicleTypes';
import { VehicleDynamicsSystem } from '../vehicleDynamics/VehicleDynamicsSystem';

/**
 * SimulationWorld owns the active simulation state and systems:
 * - PowertrainSystem (Phase 2)
 * - Optional VehicleDynamicsSystem (Phase 3 6-DOF chassis, suspension, tyres, wheels, contact)
 * - CollisionWorld + VehicleCollisionAdapter (Phase 5.1 deterministic collision & contact response)
 * - Optional opt-in hybrid structural & damage pipeline (Phases 5.3–5.5; `null` in default `rigid_body` mode)
 *
 * When `vehicleConfig` is omitted, operates in Phase 2 bench mode using virtual bench inertia.
 * When `vehicleConfig` is supplied, PowertrainSystem feeds differential torque directly into
 * physical wheel assemblies with zero double-counting of wheel resistance or virtual bench inertia.
 *
 * Ground-contact ownership:
 * - Normal 4-wheel tire-road reaction forces remain exclusively owned by `ContactSolver.ts`
 *   inside `VehicleForcePipeline`. The chassis collision proxy sits above normal ride/bump-stop
 *   clearance and responds only to obstacles, walls, barriers, dynamic bodies, and severe rollovers.
 */
export class SimulationWorld {
  public readonly engineProfile: EngineRuntimeProfile;
  public readonly drivetrainProfile: DrivetrainRuntimeProfile;
  public readonly powertrain: PowertrainSystem;
  public readonly vehicle: VehicleDynamicsSystem | null;
  public readonly collisionWorld: CollisionWorld;
  public readonly vehicleCollider: VehicleCollisionAdapter | null;
  public readonly vehicleSpawnHeightOverrideM?: number;
  public readonly structuralChassis: KX01StructuralChassisBuild | null;
  public readonly structuralSolver: StructuralSolver | null;
  public readonly structuralBridge: StructuralRigidBodyBridge | null;
  public readonly damageSystem: VehicleDamageSystem | null;
  public readonly thermalSystem: VehicleThermalSystem;
  public readonly fuelSystem: FuelSystem;
  public state: PowertrainSimulationState;
  private differentialTypeOverride?: DifferentialType;
  private absEnabled: boolean;
  private readonly scratchTyreState = createInitialTyreState();
  private readonly scratchBodyVel = vec3();
  private readonly scratchHandbrakeFlags: [boolean, boolean, boolean, boolean] = [false, false, false, false];
  private readonly scratchBrakeTorques: [number, number, number, number] = [0, 0, 0, 0];
  private readonly scratchPredictTyreMods = {
    gripScale: 1,
    rollingResistanceScale: 1,
    brakingGripScale: 1,
    lateralGripScale: 1,
    sinkageDragCoeff: 0,
    camberAngleRad: 0,
    waterFilmDepthMm: 0,
    pressureBar: 2.3,
  };

  constructor(
    engineProfile: EngineRuntimeProfile,
    drivetrainProfile: DrivetrainRuntimeProfile,
    config: SimulationConfig,
    vehicleConfig?: VehicleConfig,
    vehicleSpawnHeightOverrideM?: number,
    collisionWorld?: CollisionWorld,
  ) {
    this.engineProfile = engineProfile;
    this.drivetrainProfile = drivetrainProfile;
    this.powertrain = new PowertrainSystem(engineProfile, drivetrainProfile, config);
    this.vehicleSpawnHeightOverrideM = vehicleSpawnHeightOverrideM;
    this.vehicle = vehicleConfig
      ? new VehicleDynamicsSystem(vehicleConfig, vehicleSpawnHeightOverrideM)
      : null;
    this.collisionWorld = collisionWorld ?? new CollisionWorld();
    this.vehicleCollider = this.vehicle
      ? new VehicleCollisionAdapter(this.vehicle.config)
      : null;
    this.thermalSystem = new VehicleThermalSystem(
      { ambientTempC: config.ambientTempC ?? 22 },
      true,
    );
    this.fuelSystem = new FuelSystem({
      capacityLiters: config.fuelTankCapacityLiters ?? 55,
      initialLevelFraction: config.initialFuelLevelFraction ?? 1.0,
    });
    this.differentialTypeOverride = config.differentialTypeOverride;
    this.absEnabled = config.enableAbs ?? true;
    this.state = createInitialPowertrainState(
      engineProfile,
      drivetrainProfile,
      config.clutchCapacitySafetyFactor,
    );
    this.state.engine.fuelAvailable = this.fuelSystem.hasFuel();
    if (this.vehicle) {
      this.vehicle.pipeline.ground.setSurface(config.roadSurfaceId ?? 'dry_asphalt');
      this.vehicle.pipeline.brakeSystem.setAbsEnabled(this.absEnabled);
    }

    const mode = config.simulationMode ?? 'rigid_body';
    const enableHybrid = this.vehicle !== null && (mode === 'hybrid_test' || Boolean(config.enableExperimentalDamage));
    if (enableHybrid && this.vehicle) {
      const effectiveMode = mode === 'rigid_body' ? 'hybrid_test' : mode;
      this.structuralChassis = buildKX01StructuralChassis({
        vehicleConfig: this.vehicle.config,
        pinAxleMounts: false,
      });
      this.structuralSolver = new StructuralSolver(
        this.structuralChassis.graph,
        {
          substeps: 2,
          constraintIterations: 10,
          enablePlasticity: true,
          enableBeamBreaking: true,
        },
        true,
        {
          bendingConstraints: this.structuralChassis.bendingConstraints,
          torsionConstraints: this.structuralChassis.torsionConstraints,
          mountMappings: this.structuralChassis.mountMappings,
        },
      );
      this.structuralBridge = new StructuralRigidBodyBridge(this.structuralSolver, effectiveMode);
      this.structuralBridge.initializeFromRigidBody(this.vehicle.state.body);
      this.damageSystem = new VehicleDamageSystem(effectiveMode);
    } else {
      this.structuralChassis = null;
      this.structuralSolver = null;
      this.structuralBridge = null;
      this.damageSystem = null;
    }

    if (this.vehicle) {
      // Align wheel driven flags with physical vehicle layout
      for (let i = 0; i < 4; i += 1) {
        this.state.wheels[i].isDriven = this.vehicle.config.wheels[i].isDriven;
      }
      if (this.vehicleCollider) {
        this.vehicleCollider.syncFromVehicle(this.vehicle.state);
        if (!this.collisionWorld.getBody(this.vehicleCollider.body.id)) {
          this.collisionWorld.addBody(this.vehicleCollider.body);
        }
      }
    }
  }

  public setRoadSurface(surfaceId: RoadSurfaceId): void {
    if (this.vehicle) {
      this.vehicle.pipeline.ground.setSurface(surfaceId);
    }
  }

  public getRoadSurface(): RoadSurfaceId {
    return this.vehicle ? this.vehicle.pipeline.ground.surfaceId : 'dry_asphalt';
  }

  public setTerrainProfile(profile: RoadTerrainProfile | null): void {
    if (this.vehicle) {
      this.vehicle.pipeline.ground.setTerrainProfile(profile);
    }
  }

  public getTerrainProfile(): RoadTerrainProfile | null {
    return this.vehicle ? this.vehicle.pipeline.ground.getTerrainProfile() : null;
  }

  public setTerrainField(field: import('../contact/TerrainField').TerrainField | null): void {
    if (this.vehicle) {
      this.vehicle.pipeline.ground.setTerrainField(field);
    }
  }

  public getTerrainField(): import('../contact/TerrainField').TerrainField | null {
    return this.vehicle ? this.vehicle.pipeline.ground.getTerrainField() : null;
  }

  public setAbsEnabled(enabled: boolean): void {
    this.absEnabled = enabled;
    if (this.vehicle) {
      this.vehicle.pipeline.brakeSystem.setAbsEnabled(enabled);
    }
  }

  public isAbsEnabled(): boolean {
    return this.vehicle ? this.vehicle.pipeline.brakeSystem.isAbsEnabled() : this.absEnabled;
  }

  public setDifferentialType(diffType: DifferentialType): void {
    this.differentialTypeOverride = diffType;
    this.state.differential.differentialType = diffType;
  }

  public getDifferentialType(): DifferentialType {
    return (
      this.differentialTypeOverride ??
      this.state.differential.differentialType ??
      'open'
    );
  }

  public punctureTyre(cornerIndex: 0 | 1 | 2 | 3, targetPressureBar = 0.35): void {
    this.thermalSystem.punctureTyre(cornerIndex, targetPressureBar);
  }

  public refuel(liters?: number): number {
    const added = this.fuelSystem.refuel(liters);
    this.state.engine.fuelAvailable = this.fuelSystem.hasFuel();
    return added;
  }

  public step(config: SimulationConfig, dtS: number, tick: number): void {
    // Sync authoritative fuel availability BEFORE evaluating engine combustion
    this.state.engine.fuelAvailable = this.fuelSystem.hasFuel();

    if (!this.vehicle) {
      this.powertrain.step(this.state, config, dtS, tick);
      this.fuelSystem.step({
        dtS,
        engineFuelFlowKgS: this.state.engine.fuelFlowKgS,
        starterActive: Boolean(this.state.engine.starterActive),
        ignitionOn: this.state.engine.ignitionOn ?? true,
        vehicleSpeedMS: Math.abs(this.state.estimatedLongitudinalSpeedMS),
      });
      this.state.engine.fuelAvailable = this.fuelSystem.hasFuel();
      return;
    }

    const vState = this.vehicle.state;
    const vCfg = this.vehicle.config;
    const avgDrivenOmega = this.vehicle.getAverageDrivenWheelOmega();
    const wheelInertia = vCfg.wheels[2].rotationalInertiaKgM2;
    const wheelRadius = vCfg.wheels[2].radiusM;

    // Compute per-side driven wheel angular velocities for open / LSD / locked differential
    let leftOmegaSum = 0;
    let leftCount = 0;
    let rightOmegaSum = 0;
    let rightCount = 0;
    for (let i = 0; i < 4; i += 1) {
      if (!vCfg.wheels[i].isDriven) continue;
      if (vCfg.wheels[i].isLeft) {
        leftOmegaSum += vState.wheels[i].angularVelocityRadS;
        leftCount += 1;
      } else {
        rightOmegaSum += vState.wheels[i].angularVelocityRadS;
        rightCount += 1;
      }
    }
    const leftDrivenOmega = leftCount > 0 ? leftOmegaSum / leftCount : avgDrivenOmega;
    const rightDrivenOmega = rightCount > 0 ? rightOmegaSum / rightCount : avgDrivenOmega;

    const damageModifiers = this.damageSystem?.getActiveModifiers();
    const mountOffsetsBodyM = this.structuralBridge?.getMountOffsetsBodyM();
    const useThermal = config.enableThermalSystem ?? true;
    const useThermalConsequences = useThermal && (config.enableThermalConsequences ?? true);
    const thermalConsequences = useThermalConsequences
      ? this.thermalSystem.getConsequences()
      : undefined;
    const surf = this.vehicle.pipeline.ground.surfaceProperties;

    // Read-only preview of brake torque magnitudes (does NOT mutate ABS state, zero heap alloc)
    const handbrakeFlags = this.scratchHandbrakeFlags;
    handbrakeFlags[0] = vCfg.wheels[0].isHandbrake;
    handbrakeFlags[1] = vCfg.wheels[1].isHandbrake;
    handbrakeFlags[2] = vCfg.wheels[2].isHandbrake;
    handbrakeFlags[3] = vCfg.wheels[3].isHandbrake;
    const brakeTorques = this.vehicle.pipeline.brakeSystem.peekPerWheelBrakeTorqueNm(
      this.state.controls.brake,
      this.state.controls.handbrake,
      handbrakeFlags,
      thermalConsequences?.brakeFluidFactor ?? 1,
      this.scratchBrakeTorques,
    );

    // Exact read-only 4-substep wheel velocity predictor passed to PowertrainSystem's
    // monotone nonlinear implicit clutch solver (evaluateCoupled). Zero heap allocation.
    const predMods = this.scratchPredictTyreMods;
    const predictAverageDrivenWheelOmega = (perWheelDriveTorqueNm: number): number => {
      let omegaSum = 0;
      let count = 0;
      for (let i = 0; i < 4; i += 1) {
        const wCfg = vCfg.wheels[i];
        if (!wCfg.isDriven) continue;
        const vw = vState.wheels[i];
        const wheelAsm = this.vehicle!.pipeline.wheelSystem.assemblies[i];
        predMods.gripScale = thermalConsequences?.tyreGripFactor[i] ?? 1;
        predMods.rollingResistanceScale =
          surf.rollingResistanceScale *
          (thermalConsequences?.tyreRollingResistanceFactor[i] ?? 1);
        predMods.brakingGripScale = surf.brakingGripScale;
        predMods.lateralGripScale = surf.lateralGripScale;
        predMods.sinkageDragCoeff = surf.sinkageDragCoeff;
        predMods.camberAngleRad = wCfg.isLeft
          ? (vw.suspension.camberAngleRad ?? 0)
          : -(vw.suspension.camberAngleRad ?? 0);
        predMods.waterFilmDepthMm = surf.waterFilmDepthMm;
        predMods.pressureBar = this.thermalSystem.state.tyrePressureBar[i];
        omegaSum += wheelAsm.predictOmegaForDriveTorque(
          vw,
          perWheelDriveTorqueNm,
          brakeTorques[i],
          dtS,
          this.scratchTyreState,
          predMods,
        );
        count += 1;
      }
      return count > 0 ? omegaSum / count : avgDrivenOmega;
    };

    const effectiveConfig: SimulationConfig =
      this.differentialTypeOverride &&
      this.differentialTypeOverride !== config.differentialTypeOverride
        ? { ...config, differentialTypeOverride: this.differentialTypeOverride }
        : config;

    // 1. Powertrain computes torque up to the differential (NO virtual bench load or wheel integration)
    const {
      perWheelDriveTorqueNm,
      leftDrivenWheelTorqueNm,
      rightDrivenWheelTorqueNm,
      drivetrainLossPowerW,
    } = this.powertrain.stepPowertrainForVehicle({
      state: this.state,
      config: effectiveConfig,
      averageDrivenWheelOmegaRadS: avgDrivenOmega,
      leftDrivenWheelOmegaRadS: leftDrivenOmega,
      rightDrivenWheelOmegaRadS: rightDrivenOmega,
      vehicleMassKg: vCfg.chassis.massKg,
      wheelRadiusM: wheelRadius,
      wheelInertiaKgM2: wheelInertia,
      predictAverageDrivenWheelOmega,
      vehicleForwardSpeedMS: vState.diagnostics.forwardSpeedMS,
      damageModifiers: damageModifiers?.powertrain,
      thermalEngineTorqueFactor: thermalConsequences?.engineTorqueFactor,
      thermalEngineFrictionAddNm: thermalConsequences?.engineFrictionAddNm,
      thermalTransmissionEffFactor: thermalConsequences?.transmissionEfficiencyFactor,
      thermalClutchCapacityFactor: thermalConsequences?.clutchThermalCapacityFactor,
      thermalClutchWearFactor: thermalConsequences?.clutchWearCapacityFactor,
      dtS,
      tick,
    });

    // 2. Physical 6-DOF vehicle dynamics consumes differential torque & integrates wheels + chassis
    this.vehicle.step({
      steerInput: this.state.controls.steer,
      brakeInput: this.state.controls.brake,
      handbrakeInput: this.state.controls.handbrake,
      perDrivenWheelTorqueNm: perWheelDriveTorqueNm,
      leftDrivenWheelTorqueNm,
      rightDrivenWheelTorqueNm,
      mountOffsetsBodyM,
      damageModifiers,
      thermalConsequences,
      tyrePressureBar: this.thermalSystem.state.tyrePressureBar,
      absEnabled: this.absEnabled,
      fuelMassDeltaKg: this.fuelSystem.getFuelMassDeltaKg(),
      dtS,
    });

    // 2a. Consume real engine fuel mass flow from EngineRuntimeProfile tables
    this.fuelSystem.step({
      dtS,
      engineFuelFlowKgS: this.state.engine.fuelFlowKgS,
      starterActive: Boolean(this.state.engine.starterActive),
      ignitionOn: this.state.engine.ignitionOn ?? true,
      vehicleSpeedMS: vState.diagnostics.totalSpeedMS,
    });
    this.state.engine.fuelAvailable = this.fuelSystem.hasFuel();

    // 2b. Step energy-coupled lumped thermal & wear subsystem using real physical power losses
    if (useThermal) {
      let coolingHealthFactor = 1;
      let engineHealthFactor = 1;
      if (this.damageSystem) {
        const coolingComp = this.damageSystem.manager.getComponent('engine_cooling');
        const engineComp = this.damageSystem.manager.getComponent('engine_block');
        if (coolingComp) coolingHealthFactor = coolingComp.coolingEffectiveness;
        if (engineComp) engineHealthFactor = engineComp.lubricationEffectiveness;
      }

      const engineRunning =
        this.state.engine.status === 'RUNNING' || this.state.engine.status === 'STALLING';
      const nextThermal = this.thermalSystem.step({
        dtS,
        vehicleSpeedMS: vState.diagnostics.totalSpeedMS,
        engineRpm: this.state.engine.rpm,
        engineRunning,
        ignitionOn: this.state.engine.ignitionOn ?? true,
        fuelFlowKgS: this.state.engine.fuelFlowKgS,
        engineNetPowerW: this.state.engine.enginePowerWatts,
        engineBoostGaugePa: this.state.engine.boostGaugePa,
        coolingHealthFactor,
        engineHealthFactor,
        clutchSlipPowerW: this.state.clutch.slipPowerW ?? 0,
        drivetrainLossPowerW,
        brakePowerW: this.vehicle.pipeline.lastBrakePowerW,
        tyreSlipPowerW: this.vehicle.pipeline.lastTyreSlipPowerW,
        wheelNormalLoadsN: [
          vState.wheels[0].contact.normalForceN,
          vState.wheels[1].contact.normalForceN,
          vState.wheels[2].contact.normalForceN,
          vState.wheels[3].contact.normalForceN,
        ],
        roadCoolingScale: surf.thermalCoolingScale,
        roadTyreWearScale: surf.tyreWearScale,
        ambientTempC: config.ambientTempC,
      });

      // Mirror thermal states onto runtime telemetry fields
      this.state.engine.oilPressureKpa = nextThermal.oilPressureKpa;
      this.state.clutch.clutchTempC = this.thermalSystem.state.clutchTempC;
      this.state.clutch.clutchWear = this.thermalSystem.state.clutchWear;
      this.state.clutch.overheated = nextThermal.clutchOverheated;
      for (let i = 0; i < 4; i += 1) {
        const vw = vState.wheels[i];
        vw.tyre.temperatureC = this.thermalSystem.state.tyreTempC[i];
        vw.tyre.wear = this.thermalSystem.state.tyreWear[i];
        vw.tyre.pressureBar = this.thermalSystem.state.tyrePressureBar[i];
        vw.tyre.punctured = this.thermalSystem.state.tyrePunctured[i];
      }

      if (useThermalConsequences && this.damageSystem) {
        this.damageSystem.syncThermalFailures(this.thermalSystem.state, tick, tick * dtS);
      }

      if (useThermalConsequences && nextThermal.engineThermalSeized && this.state.engine.status !== 'FAILED') {
        this.state.engine.status = 'FAILED';
        this.state.engine.operationState = 'FAILED';
        this.state.engine.failureReason = 'THERMAL_SEIZURE';
        this.state.warnings.push({
          code: 'ENGINE_OVER_REV',
          severity: 'critical',
          message: 'Engine seized due to sustained severe overheating.',
          tick,
        });
      }
    }

    // 3. Deterministic rigid-body collision detection & impulse response (no-op when no obstacles hit)
    let vehicleTouched = false;
    if (this.vehicleCollider && this.collisionWorld.getBodyCount() > 1) {
      this.vehicleCollider.syncFromVehicle(vState);
      const touched = this.collisionWorld.stepCollisionOnly();
      if (touched.size > 0) {
        const bodies = this.collisionWorld.getBodies();
        const vehicleBodyId = this.vehicleCollider.body.id;
        for (const idx of touched) {
          if (bodies[idx]?.id === vehicleBodyId) {
            vehicleTouched = true;
            break;
          }
        }
        if (vehicleTouched) {
          this.vehicleCollider.syncToVehicle(vState);
          // Refresh velocity diagnostics immediately to reflect collision impulse
          worldToBodyDirInto(
            this.scratchBodyVel,
            vState.body.orientation,
            vState.body.linearVelocityWorldMS,
          );
          vState.diagnostics.forwardSpeedMS = this.scratchBodyVel.x;
          vState.diagnostics.lateralSpeedMS = this.scratchBodyVel.y;
          vState.diagnostics.verticalSpeedMS = this.scratchBodyVel.z;
          vState.diagnostics.totalSpeedMS = lengthVec3(vState.body.linearVelocityWorldMS);
        }
      }
    }

    // 3b. Opt-in hybrid structural + damage pipeline (completely skipped in default rigid_body mode)
    if (this.structuralBridge && this.structuralSolver && this.damageSystem && this.vehicleCollider) {
      this.damageSystem.resetTimingCounters();
      const colEvents = this.collisionWorld.getLastEvents();
      const vehicleBodyId = this.vehicleCollider.body.id;
      const simTimeS = tick * dtS;

      this.structuralBridge.step(dtS, vState.body, colEvents, vehicleBodyId);

      const wheelStates: DetachedWheelTransferState[] = vState.wheels.map((vw, idx) => ({
        corner: vw.corner,
        radiusM: vw.radiusM,
        widthM: vCfg.wheels[idx].widthM,
        rotationalInertiaKgM2: vCfg.wheels[idx].rotationalInertiaKgM2,
        angularVelocityRadS: vw.angularVelocityRadS,
        steerAngleRad: vw.steerAngleRad,
      }));

      for (let i = 0; i < colEvents.length; i += 1) {
        this.damageSystem.processCollisionEvent(
          colEvents[i],
          vehicleBodyId,
          vState.body,
          tick,
          simTimeS,
          this.collisionWorld,
          'ground_plane',
          wheelStates,
        );
      }

      this.damageSystem.syncFromStructuralSolver(
        this.structuralSolver,
        tick,
        simTimeS,
        vState.body,
        this.collisionWorld,
        wheelStates,
      );

      this.damageSystem.propagation.stepDetachedBodies(
        dtS,
        vCfg.gravityMS2,
        this.collisionWorld,
        true,
      );
    }

    // 4. Synchronize read-only legacy powertrain telemetry fields from physical vehicle state
    let totalTractiveForceN = 0;
    for (let i = 0; i < 4; i += 1) {
      const pw = this.state.wheels[i];
      const vw = vState.wheels[i];
      pw.isDriven = vw.isDriven;
      pw.angularVelocityRadS = vw.angularVelocityRadS;
      pw.driveTorqueNm = vw.driveTorqueNm;
      pw.brakeTorqueNm = vw.brakeTorqueNm;
      pw.loadTorqueNm = vw.tyreReactionTorqueNm + vw.dragTorqueNm;
      pw.netTorqueNm = vw.netTorqueNm;
      pw.angularAccelerationRadS2 = vw.angularAccelerationRadS2;
      pw.tractiveForceN = vw.tyre.longitudinalForceN;
      pw.tangentialSpeedMS = vw.angularVelocityRadS * vw.radiusM;
      totalTractiveForceN += vw.tyre.longitudinalForceN;
    }

    this.state.totalTractiveForceN = totalTractiveForceN;
    this.state.estimatedLongitudinalSpeedMS = vState.diagnostics.forwardSpeedMS;
  }

  public drivetrainSpeedFallback(): number {
    return (
      this.powertrain.drivetrain.getAverageDrivenWheelOmega(this.state.wheels) *
      this.drivetrainProfile.loadedWheelRadiusM
    );
  }

  public reset(config: SimulationConfig): void {
    this.state = createInitialPowertrainState(
      this.engineProfile,
      this.drivetrainProfile,
      config.clutchCapacitySafetyFactor,
    );
    this.differentialTypeOverride = config.differentialTypeOverride;
    this.absEnabled = config.enableAbs ?? true;
    this.thermalSystem.reset(true);
    this.fuelSystem.reset();
    this.state.engine.fuelAvailable = this.fuelSystem.hasFuel();
    if (this.damageSystem) {
      this.damageSystem.resetAll(this.structuralSolver ?? undefined, this.collisionWorld);
    } else if (this.structuralSolver) {
      this.structuralSolver.reset();
    }
    if (this.vehicle) {
      this.vehicle.reset(this.vehicleSpawnHeightOverrideM);
      this.vehicle.pipeline.ground.setSurface(config.roadSurfaceId ?? 'dry_asphalt');
      this.vehicle.pipeline.brakeSystem.setAbsEnabled(this.absEnabled);
      this.vehicle.pipeline.brakeSystem.resetAbs();
      for (let i = 0; i < 4; i += 1) {
        this.state.wheels[i].isDriven = this.vehicle.config.wheels[i].isDriven;
      }
      if (this.structuralBridge) {
        this.structuralBridge.initializeFromRigidBody(this.vehicle.state.body);
      }
      if (this.vehicleCollider) {
        this.vehicleCollider.syncFromVehicle(this.vehicle.state);
      }
    }
    this.collisionWorld.resetContacts();
  }
}
