import type {
  EngineOperatingStatus,
  GearIndex,
  ShiftRejectionInfo,
  SimulationStatus,
  SimulationWarning,
  StarterFeedbackInfo,
} from '../core/SimulationTypes';
import type { SimulationDiagnosticsReport } from '../diagnostics/SimulationDiagnostics';
import type { SNAPSHOT_PROTOCOL_ID, SNAPSHOT_SCHEMA_VERSION } from './SnapshotVersion';

export interface WheelSnapshot {
  readonly index: number;
  readonly isDriven: boolean;
  readonly angularVelocityRadS: number;
  readonly driveTorqueNm: number;
  readonly brakeTorqueNm: number;
  readonly netTorqueNm: number;
  readonly angularAccelerationRadS2: number;
  readonly tractiveForceN: number;
  readonly tangentialSpeedMS: number;
}

export interface SnapshotVec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface SnapshotQuat {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly w: number;
}

export interface VehicleWheelSnapshot {
  readonly index: 0 | 1 | 2 | 3;
  readonly corner: 'FL' | 'FR' | 'RL' | 'RR';
  readonly isFront: boolean;
  readonly isLeft: boolean;
  readonly isDriven: boolean;
  readonly radiusM: number;
  readonly hubPositionWorldM: SnapshotVec3;
  readonly spinAngleRad: number;
  readonly angularVelocityRadS: number;
  readonly steerAngleRad: number;
  readonly suspensionLengthM: number;
  readonly suspensionCompressionM: number;
  readonly suspensionCompressionRatio: number;
  readonly suspensionVelocityMS: number;
  readonly suspensionSpringForceN: number;
  readonly suspensionDampingForceN: number;
  readonly suspensionBumpStopForceN: number;
  readonly suspensionForceN: number;
  readonly staticRideHeightErrorM: number;
  readonly travelUtilization: number;
  readonly bumpStopActive: boolean;
  readonly inContact: boolean;
  readonly contactPointWorldM: SnapshotVec3;
  readonly contactNormalWorld: SnapshotVec3;
  readonly normalForceN: number;
  readonly slipRatio: number;
  readonly slipAngleRad: number;
  readonly longitudinalForceN: number;
  readonly lateralForceN: number;
  readonly rollingResistanceN: number;
  readonly frictionUtilization: number;
  readonly tyreReactionTorqueNm: number;
  readonly brakeTorqueNm: number;
  readonly driveTorqueNm: number;
}

export interface VehicleDiagnosticsSnapshot {
  readonly forwardSpeedMS: number;
  readonly lateralSpeedMS: number;
  readonly verticalSpeedMS: number;
  readonly totalSpeedMS: number;
  readonly rollAngleRad: number;
  readonly pitchAngleRad: number;
  readonly yawAngleRad: number;
  readonly yawRateRadS: number;
  readonly longitudinalAccelMS2: number;
  readonly lateralAccelMS2: number;
  readonly totalNormalLoadN: number;
  readonly frontAxleNormalLoadN: number;
  readonly rearAxleNormalLoadN: number;
  readonly leftSideNormalLoadN: number;
  readonly rightSideNormalLoadN: number;
  readonly wheelsInContactCount: number;
  readonly numericalSanitizationsCount: number;
  readonly maxCompressionM: number;
  readonly maxExtensionM: number;
  readonly travelLimitHitsCount: number;
  readonly bumpStopHitsCount: number;
  readonly contactLossEventsCount: number;
  readonly maxNormalLoadN: number;
  readonly maxNormalLoadDeltaN: number;
  readonly invalidForceCount: number;
}

export interface VehicleSnapshot {
  readonly vehicleId: string;
  readonly positionWorldM: SnapshotVec3;
  readonly orientation: SnapshotQuat;
  readonly linearVelocityWorldMS: SnapshotVec3;
  readonly angularVelocityWorldRadS: SnapshotVec3;
  readonly linearAccelerationWorldMS2: SnapshotVec3;
  readonly angularAccelerationWorldRadS2: SnapshotVec3;
  readonly steerInput: number;
  readonly steeringCenterAngleRad: number;
  readonly frontLeftSteerAngleRad: number;
  readonly frontRightSteerAngleRad: number;
  readonly wheels: readonly VehicleWheelSnapshot[];
  readonly diagnostics: VehicleDiagnosticsSnapshot;
}

/**
 * Immutable, versioned simulation snapshot emitted from the worker/runtime.
 * Safe for structured cloning, transferable binary packing, or UI read-only binding.
 */
export interface SimulationSnapshot {
  readonly protocol: typeof SNAPSHOT_PROTOCOL_ID;
  readonly version: typeof SNAPSHOT_SCHEMA_VERSION;
  readonly tick: number;
  readonly simTimeS: number;
  readonly simulationStatus: SimulationStatus;
  readonly engineRpm: number;
  readonly engineTorqueNm: number;
  readonly enginePowerWatts: number;
  readonly engineStatus: EngineOperatingStatus;
  readonly throttle: number;
  readonly brake: number;
  readonly clutch: number;
  readonly clutchEngagement: number;
  readonly clutchSlipRadS: number;
  readonly clutchTransmittedTorqueNm: number;
  readonly handbrake: number;
  readonly steer: number;
  readonly selectedGear: GearIndex;
  readonly transmissionInputRpm: number;
  readonly transmissionOutputRpm: number;
  readonly differentialOutputTorqueNm: number;
  readonly wheelAngularVelocitiesRadS: readonly number[];
  readonly wheelTorquesNm: readonly number[];
  readonly wheels: readonly WheelSnapshot[];
  readonly totalTractiveForceN: number;
  readonly estimatedLongitudinalSpeedMS: number;
  readonly fuelFlowKgS: number;
  readonly boostGaugePa: number;
  readonly warnings: readonly SimulationWarning[];
  readonly lastShiftRejection?: ShiftRejectionInfo | null;
  readonly starterActive?: boolean;
  readonly starterElapsedS?: number;
  readonly starterLastFeedback?: StarterFeedbackInfo | null;
  readonly diagnostics: SimulationDiagnosticsReport;
  readonly vehicle?: VehicleSnapshot;
}
