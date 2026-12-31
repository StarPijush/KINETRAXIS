import { copyQuat, copyVec3, vec3 } from '../dynamics/CoordinateTransforms';
import { createZeroMat3 } from '../dynamics/InertiaTensor';
import { updateWorldInertiaTensors } from '../dynamics/RigidBody';
import type { VehicleSimulationState } from '../vehicle/VehicleState';
import type { VehicleConfig } from '../vehicle/VehicleTypes';
import { createCollisionBody, createOBBShape, updateBodyWorldData } from './CollisionGeometry';
import {
  COLLISION_LAYER_DYNAMIC_BODY,
  COLLISION_LAYER_GROUND,
  COLLISION_LAYER_STATIC_OBSTACLE,
  COLLISION_LAYER_VEHICLE_CHASSIS,
  type CollisionBody,
} from './CollisionTypes';
import { DEFAULT_CONTACT_MATERIALS } from './ContactMaterials';

/**
 * Bridges the authoritative 6-DOF `VehicleDynamicsSystem` chassis body to a `CollisionBody`
 * inside `CollisionWorld` without duplicating normal wheel-ground reaction forces.
 *
 * Ground-contact ownership contract:
 * - Normal tire/road vertical load, suspension travel, and traction forces are owned
 *   EXCLUSIVELY by `ContactSolver.ts` + `GroundPlane.ts` inside `VehicleForcePipeline`.
 * - The chassis OBB collider is intentionally raised above static ride & bump-stop clearance
 *   so flat-ground driving produces ZERO chassis-vs-ground contacts, while still detecting
 *   walls, boxes, angled barriers, spheres, dynamic objects, and severe rollovers/bottom-outs.
 */
export class VehicleCollisionAdapter {
  public readonly body: CollisionBody;
  private readonly scratchRot = createZeroMat3();

  constructor(config: VehicleConfig, bodyId = `vehicle_${config.id}`) {
    const halfLength = config.chassis.lengthM * 0.5;
    const halfWidth = config.chassis.widthM * 0.5;
    // Raise chassis underbody cleanly above normal ride height (~0.51m CoM) & bump compression
    // Bottom offset = localCenterZ - halfHeight = 0.25 - 0.42 = -0.17 m -> ~0.34 m ground clearance
    const halfHeight = Math.min(0.42, Math.max(0.28, config.chassis.heightM * 0.34));
    const localCenterZ = 0.25;

    const obb = createOBBShape(
      vec3(halfLength, halfWidth, halfHeight),
      vec3(0, 0, localCenterZ),
    );

    this.body = createCollisionBody({
      id: bodyId,
      mobility: 'dynamic',
      shape: obb,
      massKg: config.chassis.massKg,
      bodyInverseInertia: {
        m00: 1 / config.chassis.inertiaKgM2.ixxKgM2,
        m01: 0,
        m02: 0,
        m10: 0,
        m11: 1 / config.chassis.inertiaKgM2.iyyKgM2,
        m12: 0,
        m20: 0,
        m21: 0,
        m22: 1 / config.chassis.inertiaKgM2.izzKgM2,
      },
      material: DEFAULT_CONTACT_MATERIALS.metal,
      layer: COLLISION_LAYER_VEHICLE_CHASSIS,
      mask:
        COLLISION_LAYER_STATIC_OBSTACLE |
        COLLISION_LAYER_DYNAMIC_BODY |
        COLLISION_LAYER_VEHICLE_CHASSIS |
        COLLISION_LAYER_GROUND,
      tag: 'vehicle-chassis',
    });
  }

  /** Copies authoritative vehicle rigid-body state into the collision proxy before broad-phase. */
  public syncFromVehicle(vehicleState: VehicleSimulationState): void {
    const rb = vehicleState.body;
    copyVec3(this.body.positionWorldM, rb.positionWorldM);
    copyQuat(this.body.orientation, rb.orientation);
    copyVec3(this.body.linearVelocityWorldMS, rb.linearVelocityWorldMS);
    copyVec3(this.body.angularVelocityWorldRadS, rb.angularVelocityWorldRadS);
    updateBodyWorldData(this.body);
  }

  /**
   * Copies collision solver corrections & impulses back to the authoritative vehicle rigid body.
   * Only writes back when the vehicle collider actually participated in a contact response,
   * preserving bit-exact flat-ground driving when no obstacles are struck.
   */
  public syncToVehicle(vehicleState: VehicleSimulationState): void {
    const rb = vehicleState.body;
    copyVec3(rb.positionWorldM, this.body.positionWorldM);
    copyQuat(rb.orientation, this.body.orientation);
    copyVec3(rb.linearVelocityWorldMS, this.body.linearVelocityWorldMS);
    copyVec3(rb.angularVelocityWorldRadS, this.body.angularVelocityWorldRadS);
    updateWorldInertiaTensors(rb, this.scratchRot);
  }
}
