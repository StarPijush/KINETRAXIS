import {
  isoToBabylonPositionInto,
  lerpAngleRad,
  rotateVecByQuat,
  type QuatLike,
  type Vec3Like,
} from './CoordinateMapping';

export type DrivingCameraMode = 'chase' | 'close' | 'far' | 'hood' | 'orbit';

export const DRIVING_CAMERA_MODES: readonly DrivingCameraMode[] = [
  'chase',
  'close',
  'far',
  'hood',
  'orbit',
];

export const DRIVING_CAMERA_LABELS: Record<DrivingCameraMode, string> = {
  chase: 'Chase',
  close: 'Close Chase',
  far: 'Far Chase',
  hood: 'Hood',
  orbit: 'Orbit',
};

export const MIN_CAMERA_GROUND_CLEARANCE_M = 0.45;

export interface CameraLocalOffset {
  forward: number;
  right: number;
  up: number;
}

export interface CameraPresetSpec {
  readonly pos: CameraLocalOffset;
  readonly target: CameraLocalOffset;
  readonly maxSpeedPullM: number;
  readonly yawRate: number;
  readonly offsetRate: number;
  readonly fovRad: number;
}

export const CAMERA_PRESET_SPECS: Record<Exclude<DrivingCameraMode, 'orbit'>, CameraPresetSpec> = {
  chase: {
    pos: { forward: -6.4, right: 0, up: 2.15 },
    target: { forward: 4.5, right: 0, up: 0.58 },
    maxSpeedPullM: 0.85,
    yawRate: 10.5,
    offsetRate: 9.0,
    fovRad: 0.88,
  },
  close: {
    pos: { forward: -4.7, right: 0, up: 1.62 },
    target: { forward: 4.0, right: 0, up: 0.55 },
    maxSpeedPullM: 0.5,
    yawRate: 12.0,
    offsetRate: 9.5,
    fovRad: 0.9,
  },
  far: {
    pos: { forward: -8.6, right: 0, up: 2.95 },
    target: { forward: 5.5, right: 0, up: 0.62 },
    maxSpeedPullM: 1.0,
    yawRate: 9.5,
    offsetRate: 8.5,
    fovRad: 0.86,
  },
  hood: {
    pos: { forward: 0.45, right: 0, up: 0.72 },
    target: { forward: 18.0, right: 0, up: 0.52 },
    maxSpeedPullM: 0,
    yawRate: 40.0,
    offsetRate: 12.0,
    fovRad: 0.96,
  },
};

export interface CameraRigState {
  initialized: boolean;
  smoothedYawRad: number;
  smoothedSpeedPullM: number;
  smoothedFovRad: number;
  localPos: CameraLocalOffset;
  localTarget: CameraLocalOffset;
  worldPos: Vec3Like;
  worldTarget: Vec3Like;
  positionErrorM: number;
  targetErrorM: number;
}

export function createInitialCameraRigState(): CameraRigState {
  return {
    initialized: false,
    smoothedYawRad: 0,
    smoothedSpeedPullM: 0,
    smoothedFovRad: CAMERA_PRESET_SPECS.chase.fovRad,
    localPos: { ...CAMERA_PRESET_SPECS.chase.pos },
    localTarget: { ...CAMERA_PRESET_SPECS.chase.target },
    worldPos: { x: 0, y: 2.15, z: -6.4 },
    worldTarget: { x: 0, y: 0.58, z: 4.5 },
    positionErrorM: 0,
    targetErrorM: 0,
  };
}

export interface CameraRigUpdateInput {
  mode: DrivingCameraMode;
  positionWorldIso: Readonly<Vec3Like>;
  orientationIso: Readonly<QuatLike>;
  forwardSpeedMS: number;
  orbitYaw: number;
  orbitPitch: number;
  orbitDistance: number;
  dtSeconds: number;
  paused: boolean;
}

function lerpScalar(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Vehicle-frame camera rig solver (strictly zero Babylon.js imports).
 *
 * Eliminates unbounded world-space exponential lag (v / k) that previously caused
 * 2.5–3.9 m of speed-dependent rubber-band lag and hitch surging at 120–180 km/h.
 * Instead, the camera stays anchored to the rendered vehicle's interpolated world
 * position while smoothly damping yaw heading, bounded speed pull-back, and
 * preset transition offsets in the vehicle's local frame.
 */
export function stepCameraRig(state: CameraRigState, input: CameraRigUpdateInput): void {
  const dt = Math.max(0.001, Math.min(0.1, input.dtSeconds));
  const carBab: Vec3Like = { x: 0, y: 0, z: 0 };
  isoToBabylonPositionInto(input.positionWorldIso, carBab);

  const isoFwd = rotateVecByQuat({ x: 1, y: 0, z: 0 }, input.orientationIso);
  const fwdFlatBab: Vec3Like = { x: 0, y: 0, z: 1 };
  isoToBabylonPositionInto({ x: isoFwd.x, y: isoFwd.y, z: 0 }, fwdFlatBab);
  const fwdLen = Math.hypot(fwdFlatBab.x, fwdFlatBab.z);
  const rawYaw = fwdLen > 1e-4 ? Math.atan2(fwdFlatBab.x, fwdFlatBab.z) : state.smoothedYawRad;

  if (input.mode === 'orbit') {
    const cosP = Math.cos(input.orbitPitch);
    const sinP = Math.sin(input.orbitPitch);
    const ox = Math.sin(input.orbitYaw) * cosP * input.orbitDistance;
    const oz = Math.cos(input.orbitYaw) * cosP * input.orbitDistance;
    const oy = sinP * input.orbitDistance;
    const desiredPos: Vec3Like = {
      x: carBab.x + ox,
      y: Math.max(MIN_CAMERA_GROUND_CLEARANCE_M, carBab.y + 0.65 + oy),
      z: carBab.z + oz,
    };
    const desiredTarget: Vec3Like = { x: carBab.x, y: carBab.y + 0.45, z: carBab.z };
    if (!state.initialized) {
      state.worldPos = { ...desiredPos };
      state.worldTarget = { ...desiredTarget };
      state.smoothedYawRad = rawYaw;
      state.smoothedFovRad = 0.88;
      state.initialized = true;
    } else {
      const blend = 1 - Math.exp(-16 * dt);
      state.worldPos.x = lerpScalar(state.worldPos.x, desiredPos.x, blend);
      state.worldPos.y = Math.max(
        MIN_CAMERA_GROUND_CLEARANCE_M,
        lerpScalar(state.worldPos.y, desiredPos.y, blend),
      );
      state.worldPos.z = lerpScalar(state.worldPos.z, desiredPos.z, blend);
      state.worldTarget.x = lerpScalar(state.worldTarget.x, desiredTarget.x, blend);
      state.worldTarget.y = lerpScalar(state.worldTarget.y, desiredTarget.y, blend);
      state.worldTarget.z = lerpScalar(state.worldTarget.z, desiredTarget.z, blend);
      state.smoothedFovRad = lerpScalar(state.smoothedFovRad, 0.88, 1 - Math.exp(-8 * dt));
    }
    state.positionErrorM = Math.hypot(
      state.worldPos.x - desiredPos.x,
      state.worldPos.y - desiredPos.y,
      state.worldPos.z - desiredPos.z,
    );
    state.targetErrorM = Math.hypot(
      state.worldTarget.x - desiredTarget.x,
      state.worldTarget.y - desiredTarget.y,
      state.worldTarget.z - desiredTarget.z,
    );
    return;
  }

  const spec = CAMERA_PRESET_SPECS[input.mode];
  const desiredSpeedPull =
    spec.maxSpeedPullM > 0
      ? Math.min(spec.maxSpeedPullM, Math.max(0, Math.abs(input.forwardSpeedMS) - 4) * 0.018)
      : 0;

  const desiredPosOffset: CameraLocalOffset = {
    forward: spec.pos.forward - desiredSpeedPull,
    right: spec.pos.right,
    up: spec.pos.up,
  };
  const desiredTargetOffset: CameraLocalOffset = {
    forward: spec.target.forward,
    right: spec.target.right,
    up: spec.target.up,
  };

  if (!state.initialized) {
    state.smoothedYawRad = rawYaw;
    state.smoothedSpeedPullM = desiredSpeedPull;
    state.smoothedFovRad = spec.fovRad;
    state.localPos = { ...desiredPosOffset };
    state.localTarget = { ...desiredTargetOffset };
    state.initialized = true;
  } else if (!input.paused) {
    const yawBlend = input.mode === 'hood' ? 1 : 1 - Math.exp(-spec.yawRate * dt);
    const offsetBlend = 1 - Math.exp(-spec.offsetRate * dt);
    const pullBlend = 1 - Math.exp(-3.5 * dt);
    const fovBlend = 1 - Math.exp(-7.0 * dt);

    state.smoothedYawRad = lerpAngleRad(state.smoothedYawRad, rawYaw, yawBlend);
    state.smoothedSpeedPullM = lerpScalar(state.smoothedSpeedPullM, desiredSpeedPull, pullBlend);
    state.smoothedFovRad = lerpScalar(state.smoothedFovRad, spec.fovRad, fovBlend);

    const targetPosForward = spec.pos.forward - state.smoothedSpeedPullM;
    state.localPos.forward = lerpScalar(state.localPos.forward, targetPosForward, offsetBlend);
    state.localPos.right = lerpScalar(state.localPos.right, spec.pos.right, offsetBlend);
    state.localPos.up = lerpScalar(state.localPos.up, spec.pos.up, offsetBlend);

    state.localTarget.forward = lerpScalar(
      state.localTarget.forward,
      desiredTargetOffset.forward,
      offsetBlend,
    );
    state.localTarget.right = lerpScalar(
      state.localTarget.right,
      desiredTargetOffset.right,
      offsetBlend,
    );
    state.localTarget.up = lerpScalar(state.localTarget.up, desiredTargetOffset.up, offsetBlend);
  }

  // Compute exact world positions relative to interpolated vehicle pose (zero v/k world lag)
  let desiredWorldPos: Vec3Like;
  let desiredWorldTarget: Vec3Like;

  if (input.mode === 'hood' && Math.abs(state.localPos.forward - spec.pos.forward) < 0.25) {
    // When settled in hood camera, follow full interpolated chassis orientation (pitch/roll/yaw)
    const pBodyIso = { x: state.localPos.forward, y: -state.localPos.right, z: state.localPos.up };
    const tBodyIso = {
      x: state.localTarget.forward,
      y: -state.localTarget.right,
      z: state.localTarget.up,
    };
    const pRotIso = rotateVecByQuat(pBodyIso, input.orientationIso);
    const tRotIso = rotateVecByQuat(tBodyIso, input.orientationIso);
    const pBab: Vec3Like = { x: 0, y: 0, z: 0 };
    const tBab: Vec3Like = { x: 0, y: 0, z: 0 };
    isoToBabylonPositionInto(pRotIso, pBab);
    isoToBabylonPositionInto(tRotIso, tBab);
    desiredWorldPos = {
      x: carBab.x + pBab.x,
      y: Math.max(MIN_CAMERA_GROUND_CLEARANCE_M, carBab.y + pBab.y),
      z: carBab.z + pBab.z,
    };
    desiredWorldTarget = {
      x: carBab.x + tBab.x,
      y: carBab.y + tBab.y,
      z: carBab.z + tBab.z,
    };
  } else {
    const sinY = Math.sin(state.smoothedYawRad);
    const cosY = Math.cos(state.smoothedYawRad);
    const rightX = cosY;
    const rightZ = -sinY;

    desiredWorldPos = {
      x: carBab.x + sinY * state.localPos.forward + rightX * state.localPos.right,
      y: Math.max(MIN_CAMERA_GROUND_CLEARANCE_M, carBab.y + state.localPos.up),
      z: carBab.z + cosY * state.localPos.forward + rightZ * state.localPos.right,
    };
    desiredWorldTarget = {
      x: carBab.x + sinY * state.localTarget.forward + rightX * state.localTarget.right,
      y: carBab.y + state.localTarget.up,
      z: carBab.z + cosY * state.localTarget.forward + rightZ * state.localTarget.right,
    };
  }

  // Exact settled distance error in vehicle local frame (shows preset transition settling cleanly)
  state.positionErrorM = Math.hypot(
    state.localPos.forward - desiredPosOffset.forward,
    state.localPos.right - desiredPosOffset.right,
    state.localPos.up - desiredPosOffset.up,
  );
  state.targetErrorM = Math.hypot(
    state.localTarget.forward - desiredTargetOffset.forward,
    state.localTarget.right - desiredTargetOffset.right,
    state.localTarget.up - desiredTargetOffset.up,
  );

  if (!input.paused) {
    state.worldPos.x = desiredWorldPos.x;
    state.worldPos.y = desiredWorldPos.y;
    state.worldPos.z = desiredWorldPos.z;
    state.worldTarget.x = desiredWorldTarget.x;
    state.worldTarget.y = desiredWorldTarget.y;
    state.worldTarget.z = desiredWorldTarget.z;
  }
}
