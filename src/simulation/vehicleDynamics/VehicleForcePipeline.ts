import { BrakeSystem } from '../braking/BrakeSystem';
import { ContactSolver } from '../contact/ContactSolver';
import { GroundPlane } from '../contact/GroundPlane';
import {
  bodyToWorldDirInto,
  crossVec3Into,
  dotVec3,
  vec3,
  type Vec3,
} from '../dynamics/CoordinateTransforms';
import { ForceAccumulator } from '../dynamics/ForceAccumulator';
import { RigidBodyIntegrator } from '../dynamics/RigidBodyIntegrator';
import {
  computeStrutWorldGeometry,
  computeWheelCenterWorldInto,
} from '../suspension/SuspensionGeometry';
import { SuspensionSystem } from '../suspension/SuspensionSystem';
import { SteeringSystem } from '../steering/SteeringSystem';
import { clampFinite } from '../core/SimulationTypes';
import { computeCornerSuspensionMetrics } from '../vehicle/VehicleConfig';
import type { VehicleSimulationState } from '../vehicle/VehicleState';
import type { VehicleConfig } from '../vehicle/VehicleTypes';
import { WheelSystem } from '../wheels/WheelSystem';
import type { VehicleDamageModifiers } from '../damage/DamageTypes';
import { VehicleDiagnosticsUpdater } from './VehicleDiagnostics';

const BODY_FORWARD: Vec3 = Object.freeze({ x: 1, y: 0, z: 0 });
const BODY_LEFT: Vec3 = Object.freeze({ x: 0, y: 1, z: 0 });

export interface VehicleStepInputs {
  readonly steerInput: number;
  readonly brakeInput: number;
  readonly handbrakeInput: number;
  /** Torque delivered per driven wheel from Phase 2 DifferentialRuntime (N·m). */
  readonly perDrivenWheelTorqueNm: number;
  readonly dtS: number;
  /** Optional Phase 5.3.5 clamped structural mount-point offsets in chassis-local ISO 8855 (m). */
  readonly mountOffsetsBodyM?: readonly [Vec3, Vec3, Vec3, Vec3];
  /** Optional Phase 5.4 mechanical damage modifiers (undefined in default rigid_body mode). */
  readonly damageModifiers?: VehicleDamageModifiers;
}

/**
 * Deterministic ordered vehicle force pipeline executed at 120 Hz.
 *
 * Exact execution order (per tick):
 *   1. Update steering system (rate-limited + Ackermann FL/FR angles).
 *   2. Compute brake & handbrake torque capacities per wheel.
 *   3. Clear chassis force/torque accumulator and add gravity (F_g = -m*g*Z).
 *   4. For each of 4 independent wheel corners:
 *        a. Compute world strut mount & axis geometry.
 *        b. Solve wheel-ground contact raycast & local wheel basis (f, l).
 *        c. Compute compression velocity at mount point along strut axis.
 *        d. Evaluate spring + damper + bump-stop suspension force.
 *        e. Compute vertical normal contact force Fz (>= 0).
 *        f. Update wheel hub world position.
 *        g. Compute contact-patch world velocity (v + ω × r_patch) and project onto (f, l).
 *        h. Evaluate tyre slip ratio, slip angle, longitudinal & lateral forces, rolling resistance.
 *        i. Integrate wheel rotational dynamics (drive + tyre reaction - brake - drag).
 *        j. Accumulate suspension force at mount point & tyre forces at contact patch.
 *   5. Integrate 6-DOF rigid-body chassis (semi-implicit Euler + normalized quaternion).
 *   5b. Re-synchronize wheel hub world positions to the post-integration chassis pose
 *       so emitted snapshots never lag 1 physics tick behind the body.
 *   6. Update diagnostics (body speeds, Euler attitude, axle/side loads, contact counts).
 */
export class VehicleForcePipeline {
  public readonly config: VehicleConfig;
  public readonly ground: GroundPlane;
  public readonly contactSolver: ContactSolver;
  public readonly suspensionSystem: SuspensionSystem;
  public readonly steeringSystem: SteeringSystem;
  public readonly brakeSystem: BrakeSystem;
  public readonly wheelSystem: WheelSystem;
  public readonly integrator: RigidBodyIntegrator;
  public readonly accumulator: ForceAccumulator;
  public readonly diagnosticsUpdater: VehicleDiagnosticsUpdater;

  private readonly handbrakeFlags: [boolean, boolean, boolean, boolean];
  private readonly expectedStaticSagsM: [number, number, number, number];
  private readonly maxCompressionsM: [number, number, number, number];
  private readonly maxExtensionsM: [number, number, number, number];

  // Reusable zero-allocation scratch vectors
  private readonly scratchChassisFwd: Vec3 = vec3();
  private readonly scratchChassisLeft: Vec3 = vec3();
  private readonly scratchStrutDown: Vec3 = vec3();
  private readonly scratchMountArm: Vec3 = vec3();
  private readonly scratchOmegaCrossR: Vec3 = vec3();
  private readonly scratchPointVel: Vec3 = vec3();
  private readonly scratchSuspForceWorld: Vec3 = vec3();
  private readonly scratchTyreForceWorld: Vec3 = vec3();
  private readonly scratchMountPosBody: Vec3 = vec3();

  constructor(config: VehicleConfig) {
    this.config = config;
    this.ground = new GroundPlane(config.ground);
    this.contactSolver = new ContactSolver(this.ground);
    this.suspensionSystem = new SuspensionSystem([
      config.wheels[0].suspension,
      config.wheels[1].suspension,
      config.wheels[2].suspension,
      config.wheels[3].suspension,
    ]);
    this.steeringSystem = new SteeringSystem(
      config.steering,
      config.chassis.wheelbaseM,
      config.chassis.frontTrackWidthM,
    );
    this.brakeSystem = new BrakeSystem(config.brakes);
    this.wheelSystem = new WheelSystem(config.wheels);
    this.integrator = new RigidBodyIntegrator();
    this.accumulator = new ForceAccumulator();
    this.diagnosticsUpdater = new VehicleDiagnosticsUpdater();
    this.handbrakeFlags = [
      config.wheels[0].isHandbrake,
      config.wheels[1].isHandbrake,
      config.wheels[2].isHandbrake,
      config.wheels[3].isHandbrake,
    ];
    const metrics = computeCornerSuspensionMetrics(config);
    this.expectedStaticSagsM = [
      metrics[0].staticSagM,
      metrics[1].staticSagM,
      metrics[2].staticSagM,
      metrics[3].staticSagM,
    ];
    this.maxCompressionsM = [
      config.wheels[0].suspension.maxCompressionM,
      config.wheels[1].suspension.maxCompressionM,
      config.wheels[2].suspension.maxCompressionM,
      config.wheels[3].suspension.maxCompressionM,
    ];
    this.maxExtensionsM = [
      config.wheels[0].suspension.maxExtensionM,
      config.wheels[1].suspension.maxExtensionM,
      config.wheels[2].suspension.maxExtensionM,
      config.wheels[3].suspension.maxExtensionM,
    ];
  }

  public execute(state: VehicleSimulationState, inputs: VehicleStepInputs): void {
    const { dtS } = inputs;
    const body = state.body;

    // 1. Update steering angles (speed-sensitive lock + Ackermann FL/FR + optional Phase 5.4 steering damage)
    bodyToWorldDirInto(this.scratchChassisFwd, body.orientation, BODY_FORWARD);
    const forwardSpeedMS = dotVec3(body.linearVelocityWorldMS, this.scratchChassisFwd);
    const dmg = inputs.damageModifiers;
    this.steeringSystem.update(
      state.steering,
      inputs.steerInput,
      dtS,
      forwardSpeedMS,
      dmg
        ? {
            authorityFactor: dmg.steerAuthorityFactor,
            offsetRad: dmg.steerOffsetRad,
            rateFactor: dmg.steerRateFactor,
            failed: dmg.steerFailed,
          }
        : undefined,
    );
    state.wheels[0].steerAngleRad = state.steering.frontLeftAngleRad;
    state.wheels[1].steerAngleRad = state.steering.frontRightAngleRad;
    state.wheels[2].steerAngleRad = 0;
    state.wheels[3].steerAngleRad = 0;

    // 2. Compute per-wheel brake torque capacity
    const brakeTorques = this.brakeSystem.computePerWheelBrakeTorqueNm(
      inputs.brakeInput,
      inputs.handbrakeInput,
      this.handbrakeFlags,
    );

    // 3. Clear accumulator and apply gravity at CoM (ISO 8855: +Z is up)
    this.accumulator.clear();
    this.accumulator.addForceWorld(0, 0, -body.massKg * this.config.gravityMS2);

    bodyToWorldDirInto(this.scratchChassisFwd, body.orientation, BODY_FORWARD);
    bodyToWorldDirInto(this.scratchChassisLeft, body.orientation, BODY_LEFT);

    // 4. Evaluate all 4 corners independently
    for (let i = 0; i < 4; i += 1) {
      const idx = i as 0 | 1 | 2 | 3;
      const wCfg = this.config.wheels[idx];
      const wState = state.wheels[idx];
      const suspUnit = this.suspensionSystem.units[idx];
      const wheelAsm = this.wheelSystem.assemblies[idx];

      // 4a. World strut mount point and axes (optionally offset by hybrid_test structural deformation)
      let mountBody = wCfg.mountPositionBodyM;
      const mountOff = inputs.mountOffsetsBodyM?.[idx];
      if (mountOff) {
        this.scratchMountPosBody.x = mountBody.x + mountOff.x;
        this.scratchMountPosBody.y = mountBody.y + mountOff.y;
        this.scratchMountPosBody.z = mountBody.z + mountOff.z;
        mountBody = this.scratchMountPosBody;
      }
      computeStrutWorldGeometry({
        chassisPositionWorldM: body.positionWorldM,
        chassisOrientation: body.orientation,
        mountPositionBodyM: mountBody,
        outMountWorld: wState.suspension.mountPositionWorldM,
        outStrutUpWorld: wState.suspension.strutUpDirWorld,
        outStrutDownWorld: this.scratchStrutDown,
      });

      const cornerDmg = dmg?.corners[idx];
      if (cornerDmg?.wheelDetached) {
        wState.contact.inContact = false;
        wState.contact.normalForceN = 0;
        wState.suspension.totalForceN = 0;
        wState.suspension.springForceN = 0;
        wState.suspension.dampingForceN = 0;
        wState.suspension.bumpStopForceN = 0;
        wState.tyre.longitudinalForceN = 0;
        wState.tyre.lateralForceN = 0;
        wState.tyre.rollingResistanceN = 0;
        wState.tyre.normalLoadN = 0;
        wState.tyre.forceWorldN.x = 0;
        wState.tyre.forceWorldN.y = 0;
        wState.tyre.forceWorldN.z = 0;
        continue;
      }

      // 4b. Flat ground-plane contact raycast
      const effWheelRadiusM = cornerDmg
        ? Math.max(0.18, wCfg.radiusM + cornerDmg.tyreRadiusOffsetM)
        : wCfg.radiusM;
      this.contactSolver.solveCornerContact({
        out: wState.contact,
        mountWorld: wState.suspension.mountPositionWorldM,
        strutDownWorld: this.scratchStrutDown,
        wheelRadiusM: effWheelRadiusM,
        minStrutLengthM: suspUnit.minLengthM,
        maxStrutLengthM: suspUnit.maxLengthM,
        chassisForwardWorld: this.scratchChassisFwd,
        chassisLeftWorld: this.scratchChassisLeft,
        steerAngleRad: wState.steerAngleRad,
      });

      if (cornerDmg && cornerDmg.tyreGripFactor !== 1) {
        wState.contact.roadFrictionMu *= cornerDmg.tyreGripFactor;
      }

      // 4c. Strut compression velocity at mount point (positive = compressing downward)
      this.scratchMountArm.x = wState.suspension.mountPositionWorldM.x - body.positionWorldM.x;
      this.scratchMountArm.y = wState.suspension.mountPositionWorldM.y - body.positionWorldM.y;
      this.scratchMountArm.z = wState.suspension.mountPositionWorldM.z - body.positionWorldM.z;
      crossVec3Into(this.scratchOmegaCrossR, body.angularVelocityWorldRadS, this.scratchMountArm);
      this.scratchPointVel.x = body.linearVelocityWorldMS.x + this.scratchOmegaCrossR.x;
      this.scratchPointVel.y = body.linearVelocityWorldMS.y + this.scratchOmegaCrossR.y;
      this.scratchPointVel.z = body.linearVelocityWorldMS.z + this.scratchOmegaCrossR.z;

      const compressionVelMS = -dotVec3(this.scratchPointVel, wState.suspension.strutUpDirWorld);

      // 4d. Evaluate spring + asymmetric damper + bump stop (+ optional Phase 5.4 damage)
      this.suspensionSystem.evaluateCorner(
        idx,
        wState.suspension,
        wState.contact.inContact,
        wState.contact.rawStrutLengthM,
        compressionVelMS,
        cornerDmg?.springFactor ?? 1,
        cornerDmg?.dampingFactor ?? 1,
        cornerDmg?.suspCollapsed ?? false,
      );

      // 4e. Vertical normal force (>= 0)
      const normalLoadN = this.contactSolver.computeNormalForceN(
        wState.contact,
        wState.suspension.totalForceN,
        wState.suspension.strutUpDirWorld,
      );

      // 4f. Update wheel hub world center
      computeWheelCenterWorldInto(
        wState.hubPositionWorldM,
        wState.suspension.mountPositionWorldM,
        this.scratchStrutDown,
        wState.suspension.currentLengthM,
      );

      // 4g. Contact patch world velocity: v_patch = v_com + ω × (p_contact - p_com)
      let localLongVelMS = 0;
      let localLatVelMS = 0;
      if (wState.contact.inContact) {
        this.scratchMountArm.x = wState.contact.contactPointWorldM.x - body.positionWorldM.x;
        this.scratchMountArm.y = wState.contact.contactPointWorldM.y - body.positionWorldM.y;
        this.scratchMountArm.z = wState.contact.contactPointWorldM.z - body.positionWorldM.z;
        crossVec3Into(this.scratchOmegaCrossR, body.angularVelocityWorldRadS, this.scratchMountArm);
        this.scratchPointVel.x = body.linearVelocityWorldMS.x + this.scratchOmegaCrossR.x;
        this.scratchPointVel.y = body.linearVelocityWorldMS.y + this.scratchOmegaCrossR.y;
        this.scratchPointVel.z = body.linearVelocityWorldMS.z + this.scratchOmegaCrossR.z;

        localLongVelMS = dotVec3(this.scratchPointVel, wState.contact.forwardDirWorld);
        localLatVelMS = dotVec3(this.scratchPointVel, wState.contact.leftDirWorld);
      }

      // 4h & 4i. Substep wheel-tyre longitudinal rotational coupling for rock-solid
      // stability at 120 Hz with zero alternating-tick slip chatter.
      // Preserves exact conservation: mean(reactionTorqueNm) == -mean(longitudinalForceN) * R.
      const axleOk = cornerDmg ? cornerDmg.axleConnected && dmg.powertrain.drivenAxleConnected[idx] : true;
      const driveTorqueNm = wCfg.isDriven && axleOk ? inputs.perDrivenWheelTorqueNm : 0;
      const substeps = wState.contact.inContact ? 4 : 1;
      const subDtS = dtS / substeps;

      let sumFx = 0;
      let sumFy = 0;
      let sumFrr = 0;
      let sumSlipRatio = 0;
      let sumReactionTorque = 0;
      let sumUtil = 0;
      let anyCombinedLimit = false;

      for (let s = 0; s < substeps; s += 1) {
        wState.tyre.localLongVelocityMS = localLongVelMS;
        wState.tyre.localLatVelocityMS = localLatVelMS;
        wState.tyre.normalLoadN = normalLoadN;

        if (!wState.contact.inContact) {
          wheelAsm.tyreModel.evaluateInto(wState.tyre, {
            normalLoadN: 0,
            roadFrictionMu: wState.contact.roadFrictionMu,
            inContact: false,
            wheelOmegaRadS: wState.angularVelocityRadS,
            wheelRadiusM: wCfg.radiusM,
            localLongVelocityMS: 0,
            localLatVelocityMS: 0,
          });
        }

        wheelAsm.integrateRotation(
          wState,
          driveTorqueNm,
          brakeTorques[idx],
          subDtS,
          cornerDmg?.bearingDragAddNm ?? 0,
          cornerDmg?.viscousDragFactor ?? 1,
        );

        sumFx += wState.tyre.longitudinalForceN;
        sumFy += wState.tyre.lateralForceN;
        sumFrr += wState.tyre.rollingResistanceN;
        sumSlipRatio += wState.tyre.slipRatio;
        sumReactionTorque += wState.tyre.reactionTorqueNm;
        sumUtil += wState.tyre.frictionUtilization;
        if (wState.tyre.combinedLimitApplied) anyCombinedLimit = true;
      }

      if (substeps > 1) {
        const invN = 1 / substeps;
        wState.tyre.longitudinalForceN = sumFx * invN;
        wState.tyre.lateralForceN = sumFy * invN;
        wState.tyre.rollingResistanceN = sumFrr * invN;
        wState.tyre.slipRatio = sumSlipRatio * invN;
        wState.tyre.reactionTorqueNm = sumReactionTorque * invN;
        wState.tyre.frictionUtilization = sumUtil * invN;
        wState.tyre.combinedLimitApplied = anyCombinedLimit;
        wState.tyreReactionTorqueNm = wState.tyre.reactionTorqueNm;
      }

      // 4j. Accumulate chassis forces & moments
      if (wState.contact.inContact && normalLoadN > 0) {
        // Road normal reaction acts strictly along contactNormalWorld (+Z on flat ground),
        // preventing phantom horizontal drift from small chassis pitch/roll angles.
        this.scratchSuspForceWorld.x = wState.contact.contactNormalWorld.x * normalLoadN;
        this.scratchSuspForceWorld.y = wState.contact.contactNormalWorld.y * normalLoadN;
        this.scratchSuspForceWorld.z = wState.contact.contactNormalWorld.z * normalLoadN;
        this.accumulator.addForceAtWorldPoint(
          this.scratchSuspForceWorld,
          wState.suspension.mountPositionWorldM,
          body.positionWorldM,
        );

        // Tyre horizontal force (longitudinal + rolling resistance + lateral) applied at contact patch
        const fxTotal = wState.tyre.longitudinalForceN + wState.tyre.rollingResistanceN;
        const fyTotal = wState.tyre.lateralForceN;
        this.scratchTyreForceWorld.x =
          wState.contact.forwardDirWorld.x * fxTotal + wState.contact.leftDirWorld.x * fyTotal;
        this.scratchTyreForceWorld.y =
          wState.contact.forwardDirWorld.y * fxTotal + wState.contact.leftDirWorld.y * fyTotal;
        this.scratchTyreForceWorld.z =
          wState.contact.forwardDirWorld.z * fxTotal + wState.contact.leftDirWorld.z * fyTotal;

        wState.tyre.forceWorldN.x = this.scratchTyreForceWorld.x;
        wState.tyre.forceWorldN.y = this.scratchTyreForceWorld.y;
        wState.tyre.forceWorldN.z = this.scratchTyreForceWorld.z;

        this.accumulator.addForceAtWorldPoint(
          this.scratchTyreForceWorld,
          wState.contact.contactPointWorldM,
          body.positionWorldM,
        );
      } else {
        wState.tyre.forceWorldN.x = 0;
        wState.tyre.forceWorldN.y = 0;
        wState.tyre.forceWorldN.z = 0;
      }
    }

    // 5. Integrate 6-DOF rigid-body chassis
    const { sanitized } = this.integrator.integrate(
      body,
      this.accumulator.forceWorld,
      this.accumulator.torqueWorld,
      dtS,
    );

    // 5b. Re-synchronize world wheel hub positions to the post-integration (t + dt)
    // chassis pose so emitted snapshots never lag 1 physics tick behind the body.
    for (let i = 0; i < 4; i += 1) {
      const idx = i as 0 | 1 | 2 | 3;
      const wCfg = this.config.wheels[idx];
      const wState = state.wheels[idx];
      const suspUnit = this.suspensionSystem.units[idx];

      let mountBodyPost = wCfg.mountPositionBodyM;
      const mountOffPost = inputs.mountOffsetsBodyM?.[idx];
      if (mountOffPost) {
        this.scratchMountPosBody.x = mountBodyPost.x + mountOffPost.x;
        this.scratchMountPosBody.y = mountBodyPost.y + mountOffPost.y;
        this.scratchMountPosBody.z = mountBodyPost.z + mountOffPost.z;
        mountBodyPost = this.scratchMountPosBody;
      }
      computeStrutWorldGeometry({
        chassisPositionWorldM: body.positionWorldM,
        chassisOrientation: body.orientation,
        mountPositionBodyM: mountBodyPost,
        outMountWorld: wState.suspension.mountPositionWorldM,
        outStrutUpWorld: wState.suspension.strutUpDirWorld,
        outStrutDownWorld: this.scratchStrutDown,
      });

      const hit = this.ground.intersectRay(
        wState.suspension.mountPositionWorldM,
        this.scratchStrutDown,
      );
      let visualStrutLen = suspUnit.maxLengthM;
      if (hit) {
        const rawLen = hit.hitDistanceM - wCfg.radiusM;
        if (rawLen <= suspUnit.maxLengthM) {
          visualStrutLen = clampFinite(
            rawLen,
            suspUnit.minLengthM,
            suspUnit.maxLengthM,
            wState.suspension.currentLengthM,
          );
        }
      }

      computeWheelCenterWorldInto(
        wState.hubPositionWorldM,
        wState.suspension.mountPositionWorldM,
        this.scratchStrutDown,
        visualStrutLen,
      );
    }

    // 6. Update read-only diagnostics readout
    this.diagnosticsUpdater.update(
      state,
      sanitizationsCountSafe(sanitized),
      this.expectedStaticSagsM,
      this.maxCompressionsM,
      this.maxExtensionsM,
    );
  }
}

function sanitizationsCountSafe(sanitized: boolean): number {
  return sanitized ? 1 : 0;
}
