import { calculateAngularVelocityFromRpm } from '../../engineering/vehicle/calculations/engineCalculations';
import type { DrivetrainRuntimeProfile } from '../../engineering/drivetrain/DrivetrainTypes';
import type { EngineRuntimeProfile } from '../../engineering/engine/compiler/EngineRuntimeProfile';
import type {
  ClutchRuntimeState,
  ControlInputsState,
  DifferentialRuntimeState,
  EngineRuntimeState,
  GearboxRuntimeState,
  SimulationWarning,
  WheelRuntimeState,
} from './SimulationTypes';

export interface PowertrainSimulationState {
  controls: ControlInputsState;
  engine: EngineRuntimeState;
  clutch: ClutchRuntimeState;
  gearbox: GearboxRuntimeState;
  differential: DifferentialRuntimeState;
  wheels: WheelRuntimeState[];
  totalTractiveForceN: number;
  estimatedLongitudinalSpeedMS: number;
  warnings: SimulationWarning[];
}

export function createInitialPowertrainState(
  engineProfile: EngineRuntimeProfile,
  drivetrainProfile: DrivetrainRuntimeProfile,
  clutchSafetyFactor = 1.45,
): PowertrainSimulationState {
  const initialRpm = engineProfile.idleRpm;
  const initialOmega = calculateAngularVelocityFromRpm(initialRpm);
  const drivenCount = drivetrainProfile.drivenWheels;
  const wheels: WheelRuntimeState[] = Array.from({ length: 4 }, (_, idx) => {
    // 2WD convention: indices 0,1 = rear/driven axle? Keep driven indices [2,3] (rear) or all 4 for AWD.
    const isDriven = drivenCount === 4 ? true : idx >= 2;
    return {
      index: idx,
      isDriven,
      angularVelocityRadS: 0,
      driveTorqueNm: 0,
      brakeTorqueNm: 0,
      loadTorqueNm: 0,
      netTorqueNm: 0,
      angularAccelerationRadS2: 0,
      tractiveForceN: 0,
      tangentialSpeedMS: 0,
    };
  });

  return {
    controls: {
      throttle: 0,
      brake: 0,
      clutch: 0, // Pedal released (engaged)
      handbrake: 0,
      steer: 0,
      requestedGear: 0, // Neutral
    },
    engine: {
      rpm: initialRpm,
      angularVelocityRadS: initialOmega,
      throttle: 0,
      brakeTorqueNm: 0,
      grossTorqueNm: 0,
      netTorqueNm: 0,
      enginePowerWatts: 0,
      fuelFlowKgS: 0,
      boostGaugePa: 0,
      volumetricEfficiency: 0,
      status: 'IDLE',
      atRedline: false,
      overRev: false,
      stallDetected: false,
      revLimiterCutActive: false,
      starterActive: false,
      starterElapsedS: 0,
      starterLastFeedback: null,
    },
    clutch: {
      pedalInput: 0,
      engagement: 1,
      slipping: false,
      slipRadS: 0,
      transmittedTorqueNm: 0,
      maxCapacityTorqueNm: Math.max(100, engineProfile.peakTorqueNm * clutchSafetyFactor),
      modelNote:
        'Simplified kinematic/viscous torque coupling approximation (no thermal disc wear/fade).',
    },
    gearbox: {
      selectedGear: 0,
      activeRatio: 0,
      efficiency: drivetrainProfile.gearbox.efficiency,
      inputRpm: initialRpm,
      outputRpm: 0,
      inputTorqueNm: 0,
      outputTorqueNm: 0,
      torqueLimitExceeded: false,
      lastShiftRejection: null,
    },
    differential: {
      finalDriveRatio: drivetrainProfile.differential.finalDriveRatio,
      efficiency: drivetrainProfile.differential.efficiency,
      lockRatio: drivetrainProfile.differential.lockRatio,
      inputRpm: 0,
      outputRpm: 0,
      inputTorqueNm: 0,
      outputTorqueNm: 0,
      drivenWheelCount: drivenCount,
      perWheelTorqueNm: 0,
      torqueLimitExceeded: false,
    },
    wheels,
    totalTractiveForceN: 0,
    estimatedLongitudinalSpeedMS: 0,
    warnings: [],
  };
}
