import { identityQuat, vec3 } from '../dynamics/CoordinateTransforms';
import { createRigidBodyState, resetRigidBodyState, type RigidBodyState } from '../dynamics/RigidBody';
import { createZeroMat3 } from '../dynamics/InertiaTensor';
import {
  createInitialSteeringState,
  resetSteeringState,
  type SteeringState,
} from '../steering/SteeringSystem';
import {
  createInitialWheelAssemblyState,
  resetWheelAssemblyState,
} from '../wheels/WheelState';
import type { WheelAssemblyState } from '../wheels/WheelTypes';
import { computeStaticEquilibriumComHeightM } from './VehicleConfig';
import type { VehicleConfig } from './VehicleTypes';

export interface VehicleDiagnosticsState {
  forwardSpeedMS: number;
  lateralSpeedMS: number;
  verticalSpeedMS: number;
  totalSpeedMS: number;
  rollAngleRad: number;
  pitchAngleRad: number;
  yawAngleRad: number;
  yawRateRadS: number;
  longitudinalAccelMS2: number;
  lateralAccelMS2: number;
  totalNormalLoadN: number;
  frontAxleNormalLoadN: number;
  rearAxleNormalLoadN: number;
  leftSideNormalLoadN: number;
  rightSideNormalLoadN: number;
  wheelsInContactCount: number;
  numericalSanitizationsCount: number;
  // Phase 4.3 read-only suspension & contact diagnostics
  maxCompressionM: number;
  maxExtensionM: number;
  travelLimitHitsCount: number;
  bumpStopHitsCount: number;
  contactLossEventsCount: number;
  maxNormalLoadN: number;
  maxNormalLoadDeltaN: number;
  invalidForceCount: number;
}

export interface VehicleSimulationState {
  readonly body: RigidBodyState;
  readonly steering: SteeringState;
  readonly wheels: [
    WheelAssemblyState,
    WheelAssemblyState,
    WheelAssemblyState,
    WheelAssemblyState,
  ];
  readonly diagnostics: VehicleDiagnosticsState;
}

export function createInitialVehicleDiagnostics(): VehicleDiagnosticsState {
  return {
    forwardSpeedMS: 0,
    lateralSpeedMS: 0,
    verticalSpeedMS: 0,
    totalSpeedMS: 0,
    rollAngleRad: 0,
    pitchAngleRad: 0,
    yawAngleRad: 0,
    yawRateRadS: 0,
    longitudinalAccelMS2: 0,
    lateralAccelMS2: 0,
    totalNormalLoadN: 0,
    frontAxleNormalLoadN: 0,
    rearAxleNormalLoadN: 0,
    leftSideNormalLoadN: 0,
    rightSideNormalLoadN: 0,
    wheelsInContactCount: 0,
    numericalSanitizationsCount: 0,
    maxCompressionM: 0,
    maxExtensionM: 0,
    travelLimitHitsCount: 0,
    bumpStopHitsCount: 0,
    contactLossEventsCount: 0,
    maxNormalLoadN: 0,
    maxNormalLoadDeltaN: 0,
    invalidForceCount: 0,
  };
}

export function resetVehicleDiagnostics(d: VehicleDiagnosticsState): void {
  d.forwardSpeedMS = 0;
  d.lateralSpeedMS = 0;
  d.verticalSpeedMS = 0;
  d.totalSpeedMS = 0;
  d.rollAngleRad = 0;
  d.pitchAngleRad = 0;
  d.yawAngleRad = 0;
  d.yawRateRadS = 0;
  d.longitudinalAccelMS2 = 0;
  d.lateralAccelMS2 = 0;
  d.totalNormalLoadN = 0;
  d.frontAxleNormalLoadN = 0;
  d.rearAxleNormalLoadN = 0;
  d.leftSideNormalLoadN = 0;
  d.rightSideNormalLoadN = 0;
  d.wheelsInContactCount = 0;
  d.numericalSanitizationsCount = 0;
  d.maxCompressionM = 0;
  d.maxExtensionM = 0;
  d.travelLimitHitsCount = 0;
  d.bumpStopHitsCount = 0;
  d.contactLossEventsCount = 0;
  d.maxNormalLoadN = 0;
  d.maxNormalLoadDeltaN = 0;
  d.invalidForceCount = 0;
}

export function createInitialVehicleState(
  config: VehicleConfig,
  spawnHeightOverrideM?: number,
): VehicleSimulationState {
  const spawnZ = spawnHeightOverrideM ?? computeStaticEquilibriumComHeightM(config);
  const body = createRigidBodyState({
    massKg: config.chassis.massKg,
    inertia: config.chassis.inertiaKgM2,
    positionWorldM: vec3(0, 0, spawnZ),
    orientation: identityQuat(),
  });

  return {
    body,
    steering: createInitialSteeringState(),
    wheels: [
      createInitialWheelAssemblyState(config.wheels[0]),
      createInitialWheelAssemblyState(config.wheels[1]),
      createInitialWheelAssemblyState(config.wheels[2]),
      createInitialWheelAssemblyState(config.wheels[3]),
    ],
    diagnostics: createInitialVehicleDiagnostics(),
  };
}

const SCRATCH_ROT = createZeroMat3();

export function resetVehicleState(
  state: VehicleSimulationState,
  config: VehicleConfig,
  spawnHeightOverrideM?: number,
): void {
  const spawnZ = spawnHeightOverrideM ?? computeStaticEquilibriumComHeightM(config);
  resetRigidBodyState(state.body, vec3(0, 0, spawnZ), identityQuat(), SCRATCH_ROT);
  resetSteeringState(state.steering);
  for (let i = 0; i < 4; i += 1) {
    resetWheelAssemblyState(state.wheels[i], config.wheels[i]);
  }
  resetVehicleDiagnostics(state.diagnostics);
}
