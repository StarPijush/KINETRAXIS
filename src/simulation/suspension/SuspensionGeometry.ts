import {
  bodyPointToWorldInto,
  bodyToWorldDirInto,
  vec3,
  type Quat,
  type Vec3,
} from '../dynamics/CoordinateTransforms';

const BODY_UP: Vec3 = Object.freeze({ x: 0, y: 0, z: 1 });
const BODY_DOWN: Vec3 = Object.freeze({ x: 0, y: 0, z: -1 });

/**
 * Simplified vertical strut suspension geometry in ISO 8855 coordinates.
 *
 * Limitation (Phase 3): Does NOT solve full multibody double-wishbone/McPherson
 * camber-gain, bump-steer, or anti-dive/anti-squat kinematic linkages.
 * Strut acts along chassis local Z axis through the configured mount point.
 */
export function computeStrutWorldGeometry(params: {
  chassisPositionWorldM: Vec3;
  chassisOrientation: Quat;
  mountPositionBodyM: Vec3;
  outMountWorld: Vec3;
  outStrutUpWorld: Vec3;
  outStrutDownWorld: Vec3;
}): void {
  bodyPointToWorldInto(
    params.outMountWorld,
    params.chassisPositionWorldM,
    params.chassisOrientation,
    params.mountPositionBodyM,
  );
  bodyToWorldDirInto(params.outStrutUpWorld, params.chassisOrientation, BODY_UP);
  bodyToWorldDirInto(params.outStrutDownWorld, params.chassisOrientation, BODY_DOWN);
}

/**
 * Computes wheel hub center world position along the strut axis given strut length.
 */
export function computeWheelCenterWorldInto(
  outHubWorld: Vec3,
  mountWorld: Vec3,
  strutDownWorld: Vec3,
  strutLengthM: number,
): Vec3 {
  outHubWorld.x = mountWorld.x + strutDownWorld.x * strutLengthM;
  outHubWorld.y = mountWorld.y + strutDownWorld.y * strutLengthM;
  outHubWorld.z = mountWorld.z + strutDownWorld.z * strutLengthM;
  return outHubWorld;
}

export function createZeroVec3(): Vec3 {
  return vec3();
}
