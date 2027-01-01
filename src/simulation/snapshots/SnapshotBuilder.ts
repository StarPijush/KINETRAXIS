import type { PowertrainSimulationState } from '../core/SimulationState';
import type { SimulationStatus } from '../core/SimulationTypes';
import type { SimulationDiagnosticsReport } from '../diagnostics/SimulationDiagnostics';
import type { DamageSnapshot } from '../damage/DamageTypes';
import type { StructuralSnapshot } from '../structural/StructuralTypes';
import type { VehicleSimulationState } from '../vehicle/VehicleState';
import type {
  DrivingTelemetrySnapshot,
  SimulationSnapshot,
  SnapshotQuat,
  SnapshotVec3,
  VehicleSnapshot,
  VehicleWheelSnapshot,
  WheelSnapshot,
} from './SimulationSnapshot';
import { SNAPSHOT_PROTOCOL_ID, SNAPSHOT_SCHEMA_VERSION } from './SnapshotVersion';

function freezeVec3(v: { x: number; y: number; z: number }): SnapshotVec3 {
  return Object.freeze({ x: v.x, y: v.y, z: v.z });
}

function freezeQuat(q: { x: number; y: number; z: number; w: number }): SnapshotQuat {
  return Object.freeze({ x: q.x, y: q.y, z: q.z, w: q.w });
}

function buildVehicleSnapshot(vehicleId: string, v: VehicleSimulationState): VehicleSnapshot {
  const wheels: VehicleWheelSnapshot[] = v.wheels.map((w) =>
    Object.freeze({
      index: w.index,
      corner: w.corner,
      isFront: w.isFront,
      isLeft: w.isLeft,
      isDriven: w.isDriven,
      radiusM: w.radiusM,
      hubPositionWorldM: freezeVec3(w.hubPositionWorldM),
      spinAngleRad: w.spinAngleRad,
      angularVelocityRadS: w.angularVelocityRadS,
      steerAngleRad: w.steerAngleRad,
      suspensionLengthM: w.suspension.currentLengthM,
      suspensionCompressionM: w.suspension.compressionM,
      suspensionCompressionRatio: w.suspension.compressionRatio,
      suspensionVelocityMS: w.suspension.velocityMS,
      suspensionSpringForceN: w.suspension.springForceN,
      suspensionDampingForceN: w.suspension.dampingForceN,
      suspensionBumpStopForceN: w.suspension.bumpStopForceN,
      suspensionForceN: w.suspension.totalForceN,
      staticRideHeightErrorM: w.suspension.staticRideHeightErrorM,
      travelUtilization: w.suspension.travelUtilization,
      bumpStopActive: w.suspension.bumpStopActive,
      inContact: w.contact.inContact,
      contactPointWorldM: freezeVec3(w.contact.contactPointWorldM),
      contactNormalWorld: freezeVec3(w.contact.contactNormalWorld),
      normalForceN: w.contact.normalForceN,
      slipRatio: w.tyre.slipRatio,
      slipAngleRad: w.tyre.slipAngleRad,
      longitudinalForceN: w.tyre.longitudinalForceN,
      lateralForceN: w.tyre.lateralForceN,
      rollingResistanceN: w.tyre.rollingResistanceN,
      frictionUtilization: w.tyre.frictionUtilization,
      tyreReactionTorqueNm: w.tyre.reactionTorqueNm,
      brakeTorqueNm: w.brakeTorqueNm,
      driveTorqueNm: w.driveTorqueNm,
    }),
  );

  return Object.freeze({
    vehicleId,
    positionWorldM: freezeVec3(v.body.positionWorldM),
    orientation: freezeQuat(v.body.orientation),
    linearVelocityWorldMS: freezeVec3(v.body.linearVelocityWorldMS),
    angularVelocityWorldRadS: freezeVec3(v.body.angularVelocityWorldRadS),
    linearAccelerationWorldMS2: freezeVec3(v.body.linearAccelerationWorldMS2),
    angularAccelerationWorldRadS2: freezeVec3(v.body.angularAccelerationWorldRadS2),
    steerInput: v.steering.input,
    steeringCenterAngleRad: v.steering.centerAngleRad,
    frontLeftSteerAngleRad: v.steering.frontLeftAngleRad,
    frontRightSteerAngleRad: v.steering.frontRightAngleRad,
    wheels: Object.freeze(wheels),
    diagnostics: Object.freeze({ ...v.diagnostics }),
  });
}

/**
 * Produces a detached, frozen SimulationSnapshot from internal runtime state.
 * Mutating the returned snapshot or subsequent runtime ticks never alias each other.
 */
export function buildSimulationSnapshot(params: {
  tick: number;
  simTimeS: number;
  simulationStatus: SimulationStatus;
  state: PowertrainSimulationState;
  diagnostics: SimulationDiagnosticsReport;
  maxWarnings: number;
  vehicleId?: string;
  vehicleState?: VehicleSimulationState;
  structuralSnapshot?: StructuralSnapshot;
  damageSnapshot?: DamageSnapshot;
  telemetry?: DrivingTelemetrySnapshot;
}): SimulationSnapshot {
  const {
    tick,
    simTimeS,
    simulationStatus,
    state,
    diagnostics,
    maxWarnings,
    vehicleId,
    vehicleState,
    structuralSnapshot,
    damageSnapshot,
    telemetry,
  } = params;

  const wheels: WheelSnapshot[] = state.wheels.map((w) =>
    Object.freeze({
      index: w.index,
      isDriven: w.isDriven,
      angularVelocityRadS: w.angularVelocityRadS,
      driveTorqueNm: w.driveTorqueNm,
      brakeTorqueNm: w.brakeTorqueNm,
      netTorqueNm: w.netTorqueNm,
      angularAccelerationRadS2: w.angularAccelerationRadS2,
      tractiveForceN: w.tractiveForceN,
      tangentialSpeedMS: w.tangentialSpeedMS,
    }),
  );

  const warnings = state.warnings.slice(0, maxWarnings).map((w) => Object.freeze({ ...w }));
  const lastShiftRejection = state.gearbox.lastShiftRejection
    ? Object.freeze({ ...state.gearbox.lastShiftRejection })
    : null;

  const vehicle =
    vehicleState && vehicleId ? buildVehicleSnapshot(vehicleId, vehicleState) : undefined;

  const starterLastFeedback = state.engine.starterLastFeedback
    ? Object.freeze({ ...state.engine.starterLastFeedback })
    : null;

  return Object.freeze({
    protocol: SNAPSHOT_PROTOCOL_ID,
    version: SNAPSHOT_SCHEMA_VERSION,
    tick,
    simTimeS,
    simulationStatus,
    engineRpm: state.engine.rpm,
    engineTorqueNm: state.engine.netTorqueNm,
    enginePowerWatts: state.engine.enginePowerWatts,
    engineStatus: state.engine.status,
    throttle: state.controls.throttle,
    brake: state.controls.brake,
    clutch: state.controls.clutch,
    clutchEngagement: state.clutch.engagement,
    clutchSlipRadS: state.clutch.slipRadS,
    clutchTransmittedTorqueNm: state.clutch.transmittedTorqueNm,
    handbrake: state.controls.handbrake,
    steer: state.controls.steer,
    selectedGear: state.gearbox.selectedGear,
    transmissionInputRpm: state.gearbox.inputRpm,
    transmissionOutputRpm: state.gearbox.outputRpm,
    differentialOutputTorqueNm: state.differential.outputTorqueNm,
    wheelAngularVelocitiesRadS: Object.freeze(state.wheels.map((w) => w.angularVelocityRadS)),
    wheelTorquesNm: Object.freeze(state.wheels.map((w) => w.driveTorqueNm)),
    wheels: Object.freeze(wheels),
    totalTractiveForceN: state.totalTractiveForceN,
    estimatedLongitudinalSpeedMS: state.estimatedLongitudinalSpeedMS,
    fuelFlowKgS: state.engine.fuelFlowKgS,
    boostGaugePa: state.engine.boostGaugePa,
    warnings: Object.freeze(warnings),
    lastShiftRejection,
    starterActive: state.engine.starterActive,
    starterElapsedS: state.engine.starterElapsedS,
    starterLastFeedback,
    diagnostics: Object.freeze({ ...diagnostics }),
    ...(vehicle ? { vehicle } : {}),
    ...(structuralSnapshot ? { structural: structuralSnapshot } : {}),
    ...(damageSnapshot ? { damage: damageSnapshot } : {}),
    ...(telemetry ? { telemetry: Object.freeze({ ...telemetry }) } : {}),
  });
}
