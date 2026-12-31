import { assertFinitePositive } from '../core/SimulationTypes';
import {
  copyQuat,
  copyVec3,
  identityQuat,
  isFiniteQuat,
  isFiniteVec3,
  normalizeQuatInto,
  setVec3,
  vec3,
  type Mat3,
  type Quat,
  type Vec3,
} from './CoordinateTransforms';
import {
  computeWorldInertiaInto,
  createDiagonalInertiaTensor,
  createZeroMat3,
  type PrincipalInertiaSpec,
} from './InertiaTensor';

/**
 * Six-degree-of-freedom rigid-body state in strict SI units (ISO 8855 world frame).
 */
export interface RigidBodyState {
  positionWorldM: Vec3;
  orientation: Quat;
  linearVelocityWorldMS: Vec3;
  angularVelocityWorldRadS: Vec3;
  linearAccelerationWorldMS2: Vec3;
  angularAccelerationWorldRadS2: Vec3;
  totalForceWorldN: Vec3;
  totalTorqueWorldNm: Vec3;
  massKg: number;
  inverseMassKg: number;
  bodyInertia: Mat3;
  bodyInverseInertia: Mat3;
  worldInertia: Mat3;
  worldInverseInertia: Mat3;
}

export interface RigidBodyInitOptions {
  massKg: number;
  inertia: PrincipalInertiaSpec;
  positionWorldM?: Vec3;
  orientation?: Quat;
  linearVelocityWorldMS?: Vec3;
  angularVelocityWorldRadS?: Vec3;
}

export function createRigidBodyState(options: RigidBodyInitOptions): RigidBodyState {
  assertFinitePositive(options.massKg, 'rigidBody.massKg');
  const tensor = createDiagonalInertiaTensor(options.inertia);
  const orientation = options.orientation
    ? normalizeQuatInto(identityQuat(), options.orientation)
    : identityQuat();
  const position = options.positionWorldM ? copyVec3(vec3(), options.positionWorldM) : vec3();
  const linVel = options.linearVelocityWorldMS
    ? copyVec3(vec3(), options.linearVelocityWorldMS)
    : vec3();
  const angVel = options.angularVelocityWorldRadS
    ? copyVec3(vec3(), options.angularVelocityWorldRadS)
    : vec3();

  if (!isFiniteVec3(position) || !isFiniteVec3(linVel) || !isFiniteVec3(angVel) || !isFiniteQuat(orientation)) {
    throw new RangeError('RigidBody initial state vectors/quaternion must be finite.');
  }

  const worldInertia = createZeroMat3();
  const worldInverseInertia = createZeroMat3();
  const scratchRot = createZeroMat3();

  computeWorldInertiaInto(
    worldInertia,
    orientation,
    tensor.ixxKgM2,
    tensor.iyyKgM2,
    tensor.izzKgM2,
    scratchRot,
  );
  computeWorldInertiaInto(
    worldInverseInertia,
    orientation,
    tensor.bodyInverse.m00,
    tensor.bodyInverse.m11,
    tensor.bodyInverse.m22,
    scratchRot,
  );

  return {
    positionWorldM: position,
    orientation,
    linearVelocityWorldMS: linVel,
    angularVelocityWorldRadS: angVel,
    linearAccelerationWorldMS2: vec3(),
    angularAccelerationWorldRadS2: vec3(),
    totalForceWorldN: vec3(),
    totalTorqueWorldNm: vec3(),
    massKg: options.massKg,
    inverseMassKg: 1 / options.massKg,
    bodyInertia: tensor.body,
    bodyInverseInertia: tensor.bodyInverse,
    worldInertia,
    worldInverseInertia,
  };
}

export function resetRigidBodyState(
  state: RigidBodyState,
  positionWorldM: Vec3,
  orientation: Quat,
  scratchRot: Mat3,
): void {
  copyVec3(state.positionWorldM, positionWorldM);
  copyQuat(state.orientation, orientation);
  normalizeQuatInto(state.orientation, state.orientation);
  setVec3(state.linearVelocityWorldMS, 0, 0, 0);
  setVec3(state.angularVelocityWorldRadS, 0, 0, 0);
  setVec3(state.linearAccelerationWorldMS2, 0, 0, 0);
  setVec3(state.angularAccelerationWorldRadS2, 0, 0, 0);
  setVec3(state.totalForceWorldN, 0, 0, 0);
  setVec3(state.totalTorqueWorldNm, 0, 0, 0);
  updateWorldInertiaTensors(state, scratchRot);
}

export function updateWorldInertiaTensors(state: RigidBodyState, scratchRot: Mat3): void {
  computeWorldInertiaInto(
    state.worldInertia,
    state.orientation,
    state.bodyInertia.m00,
    state.bodyInertia.m11,
    state.bodyInertia.m22,
    scratchRot,
  );
  computeWorldInertiaInto(
    state.worldInverseInertia,
    state.orientation,
    state.bodyInverseInertia.m00,
    state.bodyInverseInertia.m11,
    state.bodyInverseInertia.m22,
    scratchRot,
  );
}
