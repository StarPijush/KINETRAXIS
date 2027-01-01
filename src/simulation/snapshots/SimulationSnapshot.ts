import type { AbsPhase } from '../braking/BrakeSystem';
import type {
  DifferentialType,
  EngineOperatingStatus,
  EngineOperationState,
  GearboxShiftOutcome,
  GearboxShiftPhase,
  GearIndex,
  ShiftRejectionInfo,
  SimulationStatus,
  SimulationWarning,
  StarterFeedbackInfo,
} from '../core/SimulationTypes';
import type { SimulationDiagnosticsReport } from '../diagnostics/SimulationDiagnostics';
import type { DamageSnapshot } from '../damage/DamageTypes';
import type { StructuralSnapshot } from '../structural/StructuralTypes';
import type { RoadSurfaceId } from '../surfaces/RoadSurfaceTypes';
import type { SuspensionLayout } from '../vehicle/VehicleTypes';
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

export interface DrivingTelemetrySnapshot {
  // Engine 8-state machine & electrical/mechanical condition
  readonly engineOperationState: EngineOperationState;
  readonly ignitionOn: boolean;
  readonly batteryCharge: number;
  readonly batteryVoltageV: number;
  readonly starterHealth: number;
  readonly oilPressureKpa: number;
  readonly engineFailureReason: string | null;
  // Thermal state (°C)
  readonly coolantTempC: number;
  readonly oilTempC: number;
  readonly intakeTempC: number;
  readonly exhaustTempC: number;
  readonly transmissionTempC: number;
  readonly clutchTempC: number;
  readonly brakeDiscTempC: readonly [number, number, number, number];
  readonly brakeFluidTempC: number;
  readonly brakeFluidBoiling: boolean;
  readonly tyreTempC: readonly [number, number, number, number];
  // Clutch wear & bite
  readonly clutchWear: number;
  readonly clutchSlipPowerW: number;
  readonly clutchMaxCapacityNm: number;
  readonly clutchBitePointPedal: number;
  readonly clutchOverheated: boolean;
  readonly clutchFailed: boolean;
  // Gearbox synchro & abuse
  readonly shiftPhase: GearboxShiftPhase;
  readonly synchroWear: number;
  readonly grindCount: number;
  readonly missedShiftCount: number;
  readonly reverseAbuseCount: number;
  readonly lastReverseAbuseLoadNm: number;
  readonly lastShiftOutcome: GearboxShiftOutcome;
  // Differential
  readonly differentialType: DifferentialType;
  readonly leftWheelTorqueNm: number;
  readonly rightWheelTorqueNm: number;
  readonly wheelSpeedDiffRadS: number;
  readonly windupTorqueNm: number;
  // Road surface
  readonly roadSurfaceId: RoadSurfaceId;
  readonly roadSurfaceMu: number;
  // Brakes & ABS
  readonly absEnabled: boolean;
  readonly absActive: boolean;
  readonly absPhases: readonly [AbsPhase, AbsPhase, AbsPhase, AbsPhase];
  readonly brakeLinePressureBar: number;
  readonly brakeFadeFactor: readonly [number, number, number, number];
  readonly brakePadWear: readonly [number, number, number, number];
  // Tyres
  readonly tyreWear: readonly [number, number, number, number];
  readonly tyrePressureBar: readonly [number, number, number, number];
  readonly tyreAquaplaningFactor: readonly [number, number, number, number];
  readonly tyreCamberAngleRad: readonly [number, number, number, number];
  readonly tyrePunctured: readonly [boolean, boolean, boolean, boolean];
  // Suspension & ARBs
  readonly frontSuspensionLayout: SuspensionLayout;
  readonly rearSuspensionLayout: SuspensionLayout;
  readonly frontArbTransferN: number;
  readonly rearArbTransferN: number;
  // Steering feedback
  readonly steeringRackPositionM: number;
  readonly steeringAligningTorqueNm: number;
  // Fuel tank & consumption (Phase 6.2)
  readonly fuelLiters?: number;
  readonly fuelCapacityLiters?: number;
  readonly fuelLevelPct?: number;
  readonly fuelMassKg?: number;
  readonly fuelFlowLPerH?: number;
  readonly instantConsumptionLPer100Km?: number | null;
  readonly averageConsumptionLPer100Km?: number | null;
  readonly estimatedRangeKm?: number | null;
  readonly fuelEmpty?: boolean;
  readonly lowFuelWarning?: boolean;
  // Phase 6.3 thermal, cooling, lubrication, drivetrain, environment & VFX telemetry
  readonly engineBlockTempC?: number;
  readonly radiatorTempC?: number;
  readonly coolantFlowLPerMin?: number;
  readonly coolantLevelL?: number;
  readonly coolantCapacityL?: number;
  readonly coolantPressureKpa?: number;
  readonly coolantBoiling?: boolean;
  readonly thermostatOpening?: number;
  readonly thermostatMode?: 'normal' | 'stuck_open' | 'stuck_closed';
  readonly fanActive?: boolean;
  readonly coolingStatus?: 'WARMING_UP' | 'NORMAL' | 'OVERHEATING' | 'BOILING' | 'LOW_COOLANT' | 'FAULT';
  readonly oilLevelL?: number;
  readonly oilCapacityL?: number;
  readonly oilViscosityCSt?: number;
  readonly oilStarved?: boolean;
  readonly lubricationEffectiveness?: number;
  readonly gearboxTempC?: number;
  readonly differentialTempC?: number;
  readonly brakePadTempC?: readonly [number, number, number, number];
  readonly tyreTreadTempC?: readonly [number, number, number, number];
  readonly tyreCarcassTempC?: readonly [number, number, number, number];
  readonly ambientTempC?: number;
  readonly altitudeM?: number;
  readonly airDensityKgM3?: number;
  readonly radiatorAirflowMS?: number;
  readonly engineBayAirflowMS?: number;
  readonly isWetSurface?: boolean;
  readonly thermalVfx?: {
    readonly brakeDiscGlow: readonly [number, number, number, number];
    readonly engineHeatHaze: number;
    readonly radiatorSteam: number;
    readonly exhaustHeat: number;
    readonly tyreSmoke: readonly [number, number, number, number];
  };
  readonly thermalDiagnostics?: {
    readonly allFinite: boolean;
    readonly invalidFieldCount: number;
    readonly coolingSensorValid: boolean;
    readonly oilSensorValid: boolean;
  };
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
  readonly structural?: StructuralSnapshot;
  readonly damage?: DamageSnapshot;
  readonly telemetry?: DrivingTelemetrySnapshot;
}
