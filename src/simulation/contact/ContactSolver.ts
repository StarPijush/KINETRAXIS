import {
  dotVec3,
  normalizeVec3Into,
  vec3,
  type Vec3,
} from '../dynamics/CoordinateTransforms';
import type { GroundPlane } from './GroundPlane';
import type { WheelContactState } from './WheelContact';

/**
 * Deterministic wheel-ground contact solver against flat GroundPlane.
 * Supports independent per-wheel airborne/contact transitions and computes
 * orthonormal wheel-local horizontal basis vectors on the contact plane.
 */
export class ContactSolver {
  public readonly ground: GroundPlane;
  private readonly scratchForward: Vec3 = vec3();

  constructor(ground: GroundPlane) {
    this.ground = ground;
  }

  public solveCornerContact(params: {
    out: WheelContactState;
    mountWorld: Vec3;
    strutDownWorld: Vec3;
    wheelRadiusM: number;
    minStrutLengthM: number;
    maxStrutLengthM: number;
    chassisForwardWorld: Vec3;
    chassisLeftWorld: Vec3;
    steerAngleRad: number;
  }): void {
    const {
      out,
      mountWorld,
      strutDownWorld,
      wheelRadiusM,
      minStrutLengthM,
      maxStrutLengthM,
      chassisForwardWorld,
      chassisLeftWorld,
      steerAngleRad,
    } = params;

    const hit = this.ground.intersectRay(mountWorld, strutDownWorld);
    if (!hit) {
      out.inContact = false;
      out.rawStrutLengthM = maxStrutLengthM;
      out.hardStopPenetrationM = 0;
      out.normalForceN = 0;
      out.roadFrictionMu = 0;
      return;
    }

    const rawStrutLengthM = hit.hitDistanceM - wheelRadiusM;
    if (rawStrutLengthM > maxStrutLengthM) {
      // Wheel is airborne beyond full suspension droop
      out.inContact = false;
      out.rawStrutLengthM = maxStrutLengthM;
      out.hardStopPenetrationM = 0;
      out.normalForceN = 0;
      out.roadFrictionMu = 0;
      return;
    }

    out.inContact = true;
    out.contactPointWorldM.x = hit.hitX;
    out.contactPointWorldM.y = hit.hitY;
    out.contactPointWorldM.z = hit.hitZ;
    out.contactNormalWorld.x = this.ground.normal.x;
    out.contactNormalWorld.y = this.ground.normal.y;
    out.contactNormalWorld.z = this.ground.normal.z;
    out.rawStrutLengthM = rawStrutLengthM;
    out.hardStopPenetrationM = Math.max(0, minStrutLengthM - rawStrutLengthM);
    out.roadFrictionMu = this.ground.frictionCoefficient;

    // Steered wheel forward direction: rotate chassis forward toward chassis left by +steerAngleRad
    const cosS = Math.cos(steerAngleRad);
    const sinS = Math.sin(steerAngleRad);
    this.scratchForward.x = chassisForwardWorld.x * cosS + chassisLeftWorld.x * sinS;
    this.scratchForward.y = chassisForwardWorld.y * cosS + chassisLeftWorld.y * sinS;
    this.scratchForward.z = chassisForwardWorld.z * cosS + chassisLeftWorld.z * sinS;

    // Project steered forward onto horizontal ground plane (n = +Z)
    const fDotN = dotVec3(this.scratchForward, this.ground.normal);
    out.forwardDirWorld.x = this.scratchForward.x - this.ground.normal.x * fDotN;
    out.forwardDirWorld.y = this.scratchForward.y - this.ground.normal.y * fDotN;
    out.forwardDirWorld.z = this.scratchForward.z - this.ground.normal.z * fDotN;
    normalizeVec3Into(out.forwardDirWorld, out.forwardDirWorld, { x: 1, y: 0, z: 0 });

    // Orthonormal wheel-left axis: n × f (since +Z × +X = +Y in ISO 8855)
    out.leftDirWorld.x =
      this.ground.normal.y * out.forwardDirWorld.z -
      this.ground.normal.z * out.forwardDirWorld.y;
    out.leftDirWorld.y =
      this.ground.normal.z * out.forwardDirWorld.x -
      this.ground.normal.x * out.forwardDirWorld.z;
    out.leftDirWorld.z =
      this.ground.normal.x * out.forwardDirWorld.y -
      this.ground.normal.y * out.forwardDirWorld.x;
    normalizeVec3Into(out.leftDirWorld, out.leftDirWorld, { x: 0, y: 1, z: 0 });
  }

  /**
   * Projects upward strut force onto ground normal so normal force Fz is strictly >= 0.
   */
  public computeNormalForceN(
    out: WheelContactState,
    strutForceN: number,
    strutUpWorld: Vec3,
  ): number {
    if (!out.inContact || !Number.isFinite(strutForceN) || strutForceN <= 0) {
      out.normalForceN = 0;
      return 0;
    }
    const cosTilt = Math.max(0, dotVec3(strutUpWorld, out.contactNormalWorld));
    const fz = strutForceN * cosTilt;
    out.normalForceN = fz;
    return fz;
  }
}
