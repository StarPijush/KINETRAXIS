import { vec3, type Vec3 } from '../dynamics/CoordinateTransforms';

export interface WheelContactState {
  inContact: boolean;
  contactPointWorldM: Vec3;
  contactNormalWorld: Vec3;
  /** Wheel forward direction projected onto ground plane (unit vector). */
  forwardDirWorld: Vec3;
  /** Wheel left direction projected onto ground plane (unit vector, normal × forward). */
  leftDirWorld: Vec3;
  /** Unclamped strut length from mount point to wheel hub when touching ground (m). */
  rawStrutLengthM: number;
  /** Positive penetration beyond maximum bump compression stop (m, >= 0). */
  hardStopPenetrationM: number;
  /** Vertical normal force exerted by ground onto tyre patch (N, >= 0). */
  normalForceN: number;
  /** Active surface friction coefficient at contact patch. */
  roadFrictionMu: number;
}

export function createInitialWheelContactState(): WheelContactState {
  return {
    inContact: false,
    contactPointWorldM: vec3(),
    contactNormalWorld: vec3(0, 0, 1),
    forwardDirWorld: vec3(1, 0, 0),
    leftDirWorld: vec3(0, 1, 0),
    rawStrutLengthM: 0,
    hardStopPenetrationM: 0,
    normalForceN: 0,
    roadFrictionMu: 1,
  };
}

export function resetWheelContactState(state: WheelContactState): void {
  state.inContact = false;
  state.contactPointWorldM.x = 0;
  state.contactPointWorldM.y = 0;
  state.contactPointWorldM.z = 0;
  state.contactNormalWorld.x = 0;
  state.contactNormalWorld.y = 0;
  state.contactNormalWorld.z = 1;
  state.forwardDirWorld.x = 1;
  state.forwardDirWorld.y = 0;
  state.forwardDirWorld.z = 0;
  state.leftDirWorld.x = 0;
  state.leftDirWorld.y = 1;
  state.leftDirWorld.z = 0;
  state.rawStrutLengthM = 0;
  state.hardStopPenetrationM = 0;
  state.normalForceN = 0;
  state.roadFrictionMu = 1;
}
