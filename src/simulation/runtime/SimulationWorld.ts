import type { DrivetrainRuntimeProfile } from '../../engineering/drivetrain/DrivetrainTypes';
import type { EngineRuntimeProfile } from '../../engineering/engine/compiler/EngineRuntimeProfile';
import { CollisionWorld } from '../collision/CollisionWorld';
import { VehicleCollisionAdapter } from '../collision/VehicleCollisionAdapter';
import type { SimulationConfig } from '../core/SimulationConfig';
import {
  createInitialPowertrainState,
  type PowertrainSimulationState,
} from '../core/SimulationState';
import { lengthVec3, vec3, worldToBodyDirInto } from '../dynamics/CoordinateTransforms';
import { PowertrainSystem } from '../powertrain/PowertrainSystem';
import { createInitialTyreState } from '../tyres/TyreState';
import type { VehicleConfig } from '../vehicle/VehicleTypes';
import { VehicleDynamicsSystem } from '../vehicleDynamics/VehicleDynamicsSystem';

/**
 * SimulationWorld owns the active simulation state and systems:
 * - PowertrainSystem (Phase 2)
 * - Optional VehicleDynamicsSystem (Phase 3 6-DOF chassis, suspension, tyres, wheels, contact)
 * - CollisionWorld + VehicleCollisionAdapter (Phase 5.1 deterministic collision & contact response)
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
  public state: PowertrainSimulationState;
  private readonly scratchTyreState = createInitialTyreState();
  private readonly scratchBodyVel = vec3();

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
    this.state = createInitialPowertrainState(
      engineProfile,
      drivetrainProfile,
      config.clutchCapacitySafetyFactor,
    );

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

  public step(config: SimulationConfig, dtS: number, tick: number): void {
    if (!this.vehicle) {
      this.powertrain.step(this.state, config, dtS, tick);
      return;
    }

    const vState = this.vehicle.state;
    const vCfg = this.vehicle.config;
    const avgDrivenOmega = this.vehicle.getAverageDrivenWheelOmega();
    const wheelInertia = vCfg.wheels[2].rotationalInertiaKgM2;
    const wheelRadius = vCfg.wheels[2].radiusM;

    // Read-only prediction of driven-wheel effective impedance (I_w + dt * k_t)
    // and free angular velocity (after tyre reaction, brake, and drag, before drive torque)
    // so PowertrainSystem's implicit clutch solver matches the physical wheel assemblies.
    const handbrakeFlags: [boolean, boolean, boolean, boolean] = [
      vCfg.wheels[0].isHandbrake,
      vCfg.wheels[1].isHandbrake,
      vCfg.wheels[2].isHandbrake,
      vCfg.wheels[3].isHandbrake,
    ];
    const brakeTorques = this.vehicle.pipeline.brakeSystem.computePerWheelBrakeTorqueNm(
      this.state.controls.brake,
      this.state.controls.handbrake,
      handbrakeFlags,
    );

    // Exact read-only 4-substep wheel velocity predictor passed to PowertrainSystem's
    // monotone nonlinear implicit clutch solver (evaluateCoupled).
    const predictAverageDrivenWheelOmega = (perWheelDriveTorqueNm: number): number => {
      let omegaSum = 0;
      let count = 0;
      for (let i = 0; i < 4; i += 1) {
        const wCfg = vCfg.wheels[i];
        if (!wCfg.isDriven) continue;
        const vw = vState.wheels[i];
        const wheelAsm = this.vehicle!.pipeline.wheelSystem.assemblies[i];
        omegaSum += wheelAsm.predictOmegaForDriveTorque(
          vw,
          perWheelDriveTorqueNm,
          brakeTorques[i],
          dtS,
          this.scratchTyreState,
        );
        count += 1;
      }
      return count > 0 ? omegaSum / count : avgDrivenOmega;
    };

    // 1. Powertrain computes torque up to the differential (NO virtual bench load or wheel integration)
    const { perWheelDriveTorqueNm } = this.powertrain.stepPowertrainForVehicle({
      state: this.state,
      config,
      averageDrivenWheelOmegaRadS: avgDrivenOmega,
      vehicleMassKg: vCfg.chassis.massKg,
      wheelRadiusM: wheelRadius,
      wheelInertiaKgM2: wheelInertia,
      predictAverageDrivenWheelOmega,
      vehicleForwardSpeedMS: vState.diagnostics.forwardSpeedMS,
      dtS,
      tick,
    });

    // 2. Physical 6-DOF vehicle dynamics consumes differential torque & integrates wheels + chassis
    this.vehicle.step({
      steerInput: this.state.controls.steer,
      brakeInput: this.state.controls.brake,
      handbrakeInput: this.state.controls.handbrake,
      perDrivenWheelTorqueNm: perWheelDriveTorqueNm,
      dtS,
    });

    // 3. Deterministic rigid-body collision detection & impulse response (no-op when no obstacles hit)
    if (this.vehicleCollider && this.collisionWorld.getBodyCount() > 1) {
      this.vehicleCollider.syncFromVehicle(vState);
      const touched = this.collisionWorld.stepCollisionOnly();
      if (touched.size > 0) {
        const bodies = this.collisionWorld.getBodies();
        const vehicleBodyId = this.vehicleCollider.body.id;
        let vehicleTouched = false;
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
    if (this.vehicle) {
      this.vehicle.reset(this.vehicleSpawnHeightOverrideM);
      for (let i = 0; i < 4; i += 1) {
        this.state.wheels[i].isDriven = this.vehicle.config.wheels[i].isDriven;
      }
      if (this.vehicleCollider) {
        this.vehicleCollider.syncFromVehicle(this.vehicle.state);
      }
    }
    this.collisionWorld.resetContacts();
  }
}
