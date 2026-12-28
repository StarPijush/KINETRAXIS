import type { EngineFamily } from '../../engineering/engine/core/types';
import type { EngineArchitectureSpec } from '../architecture/engineArchitectures';
import {
  calculateAngularVelocityFromRpm,
  calculateClearanceVolumeFromCR,
  calculateCompressionRatio,
  calculateCylinderDisplacement,
  calculateCylinderRotationalInertia,
  calculateEngineDisplacement,
  calculateInstantaneousPistonAcceleration,
  calculateInstantaneousPistonPosition,
  calculateInstantaneousPistonVelocity,
  calculateMeanPistonSpeed,
} from '../../engineering/vehicle/calculations/engineCalculations';

export type InductionType = 'naturally-aspirated' | 'turbocharged' | 'supercharged';
export type BlockCoolingJacket = 'open-deck' | 'semi-closed-deck' | 'closed-deck';
export type HeadConfiguration = 'SOHC-2V' | 'DOHC-4V' | 'PUSHROD-2V' | 'PERIPHERAL-PORT';
export type TimingDriveType = 'chain' | 'belt' | 'gear' | 'none-rotary';
export type FuelSystemType = 'port-injection' | 'direct-injection' | 'dual-injection';
export type IgnitionType = 'coil-on-plug' | 'distributor' | 'wasted-spark';
export type EngineAssetSource = 'factory' | 'custom';

/** Complete editable mechanical configuration for an engine asset. */
export interface EngineWorkshopConfig {
  architecture: EngineFamily;
  block: {
    materialId: string;
    boreM: number;
    deckHeightM: number;
    lengthM: number;
    widthM: number;
    heightM: number;
    coolingJacket: BlockCoolingJacket;
  };
  crankshaft: {
    strokeM: number;
    mainJournalDiameterM: number;
    materialId: string;
    flywheelMassKg: number;
    flywheelRadiusM: number;
  };
  piston: {
    diameterM: number;
    compressionHeightM: number;
    materialId: string;
    massKg: number;
    ringCount: 2 | 3;
    wristPinDiameterM: number;
    targetCompressionRatio: number;
  };
  connectingRod: {
    lengthM: number;
    bigEndDiameterM: number;
    smallEndDiameterM: number;
    materialId: string;
    massKg: number;
    yieldStrengthPa: number;
  };
  cylinderHead: {
    configuration: HeadConfiguration;
    valvesPerCylinder: number;
    materialId: string;
    portConfig: 'crossflow' | 'reverse-flow' | 'peripheral';
  };
  valvetrain: {
    camshaftCount: number;
    intakeValveLiftM: number;
    exhaustValveLiftM: number;
    intakeDurationDeg: number;
    exhaustDurationDeg: number;
    springRateNm: number;
    timingDrive: TimingDriveType;
  };
  induction: {
    type: InductionType;
    targetBoostPa: number; // 0 for naturally aspirated
    /** Optional Phase 1 detailed induction mode supporting twin-turbo & twincharged. */
    advancedType?:
      | 'naturally-aspirated'
      | 'single-turbo'
      | 'twin-turbo'
      | 'supercharged'
      | 'twincharged';
    wastegateLimitPa?: number;
    compressorEfficiency?: number;
    turbineEfficiency?: number;
    intercoolerEffectiveness?: number;
    intercoolerPressureDropPa?: number;
    compressorMapId?: string;
  };
  fuelAndIgnition: {
    fuelSystem: FuelSystemType;
    injectorFlowKgS: number;
    fuelPressurePa: number;
    octaneRatingRON: number;
    ignitionType: IgnitionType;
    baseSparkAdvanceDeg: number;
    /** Optional Phase 1 fuel definition ID (derived from octaneRatingRON when omitted). */
    fuelId?: 'petrol_91' | 'petrol_95' | 'petrol_98' | 'diesel' | 'e85' | 'methanol';
    /** Optional Phase 1 target AFR (defaults to fuel stoichiometric / slight power enrichment). */
    targetAfr?: number;
    /** Optional Phase 1 combustion efficiency (0.5..0.99). */
    combustionEfficiency?: number;
  };
  supportingSystems: {
    coolingCapacityWatts: number;
    oilCapacityM3: number;
    exhaustConfig: '4-2-1' | 'equal-length' | 'shorty' | 'turbo-manifold' | 'side-port';
    systemVoltageV: number;
  };
  /** Optional Phase 1 drivetrain preset ID for Workshop gear/speed analysis. */
  drivetrainPresetId?: string;
  /** Mapped subsystem slots -> ComponentRegistry IDs (null if removed). */
  installedSubsystems: Record<string, string | null>;
}

export interface CalculatedEngineMetrics {
  displacementPerCylM3: number;
  totalDisplacementM3: number;
  clearanceVolumePerCylM3: number;
  compressionRatio: number;
  meanPistonSpeedAtRedlineMS: number;
  angularVelocityAtRedlineRadS: number;
  estimatedRotationalInertiaKgM2: number;
  estimatedTotalMassKg: number;
  rodToStrokeRatio: number | null;
  peakPistonAccelAtRedlineMS2: number | null;
  /** Peak torque & power live in the Phase 1 EngineRuntimeCompiler, not this geometry-only summary. */
  performanceModelStatus: 'REQUIRES_COMBUSTION_SOLVER';
}

export interface EngineVersionSnapshot {
  version: number;
  savedAt: number;
  note: string;
  config: EngineWorkshopConfig;
}

export interface CustomEngineAsset {
  id: string;
  name: string;
  description: string;
  source: EngineAssetSource;
  architecture: EngineFamily;
  version: number;
  createdAt: number;
  updatedAt: number;
  config: EngineWorkshopConfig;
  versions: EngineVersionSnapshot[];
}

export interface EngineLibraryEnvelope {
  schemaVersion: 1;
  engines: CustomEngineAsset[];
}

export function buildDefaultEngineConfig(arch: EngineArchitectureSpec): EngineWorkshopConfig {
  const isRotary = arch.isRotary;
  return {
    architecture: arch.family,
    block: {
      materialId: 'ALUMINUM_A356_CAST',
      boreM: arch.defaultBoreM,
      deckHeightM: isRotary ? 0.08 : 0.215,
      lengthM: arch.defaultDimensionsM.length,
      widthM: arch.defaultDimensionsM.width,
      heightM: arch.defaultDimensionsM.height,
      coolingJacket: isRotary ? 'closed-deck' : 'open-deck',
    },
    crankshaft: {
      strokeM: arch.defaultStrokeM,
      mainJournalDiameterM: isRotary ? 0.045 : 0.052,
      materialId: 'STEEL_4340_FORGED',
      flywheelMassKg: isRotary ? 6.2 : 7.8,
      flywheelRadiusM: isRotary ? 0.135 : 0.15,
    },
    piston: {
      diameterM: isRotary ? 0.105 : arch.defaultBoreM,
      compressionHeightM: 0.031,
      materialId: 'ALUMINUM_A356_CAST',
      massKg: isRotary ? 0 : 0.39,
      ringCount: 3,
      wristPinDiameterM: isRotary ? 0 : 0.021,
      targetCompressionRatio: arch.defaultCompressionRatio,
    },
    connectingRod: {
      lengthM: arch.defaultRodLengthM,
      bigEndDiameterM: isRotary ? 0 : 0.048,
      smallEndDiameterM: isRotary ? 0 : 0.021,
      materialId: 'STEEL_4340_FORGED',
      massKg: isRotary ? 0 : 0.56,
      yieldStrengthPa: 860_000_000,
    },
    cylinderHead: {
      configuration: isRotary ? 'PERIPHERAL-PORT' : 'DOHC-4V',
      valvesPerCylinder: isRotary ? 0 : 4,
      materialId: 'ALUMINUM_A356_CAST',
      portConfig: isRotary ? 'peripheral' : 'crossflow',
    },
    valvetrain: {
      camshaftCount: isRotary ? 0 : arch.bankCount * 2,
      intakeValveLiftM: isRotary ? 0 : 0.0102,
      exhaustValveLiftM: isRotary ? 0 : 0.0094,
      intakeDurationDeg: isRotary ? 0 : 244,
      exhaustDurationDeg: isRotary ? 0 : 236,
      springRateNm: isRotary ? 0 : 58_000,
      timingDrive: isRotary ? 'none-rotary' : 'chain',
    },
    induction: {
      type: 'naturally-aspirated',
      targetBoostPa: 0,
    },
    fuelAndIgnition: {
      fuelSystem: 'port-injection',
      injectorFlowKgS: 0.018,
      fuelPressurePa: 380_000,
      octaneRatingRON: 95,
      ignitionType: 'coil-on-plug',
      baseSparkAdvanceDeg: 14,
    },
    supportingSystems: {
      coolingCapacityWatts: arch.baselineMassKg > 180 ? 135_000 : 85_000,
      oilCapacityM3: arch.cylinderOrRotorCount >= 8 ? 0.0075 : 0.0048,
      exhaustConfig: isRotary ? 'side-port' : 'equal-length',
      systemVoltageV: 12,
    },
    installedSubsystems:
      arch.family === 'I4'
        ? {
            'engine.block': 'ENGINE_BLOCK_KEW2000_AL',
            'engine.cylinders': 'ENGINE_CYL_LINER_IRON_86',
            'engine.pistons': 'ENGINE_PISTON_STANDARD',
            'engine.piston_rings': 'ENGINE_RINGS_STD_86',
            'engine.wrist_pins': 'ENGINE_WRIST_PIN_21MM',
            'engine.connecting_rods': 'ENGINE_CONROD_STANDARD',
            'engine.crankshaft': 'ENGINE_CRANK_KEW2000_86',
            'engine.main_bearings': 'ENGINE_MAIN_BEARINGS_STD',
            'engine.cylinder_head': 'ENGINE_HEAD_DOHC_16V',
            'engine.intake_valves': 'ENGINE_VALVE_INTAKE_STD',
            'engine.exhaust_valves': 'ENGINE_VALVE_EXHAUST_STD',
            'engine.valve_springs': 'ENGINE_VALVE_SPRINGS_STD',
            'engine.camshafts': 'ENGINE_CAM_STREET_DOHC',
            'engine.timing_system': 'ENGINE_TIMING_CHAIN_STD',
            'engine.intake_manifold': 'ENGINE_INTAKE_MANIFOLD_NA',
            'engine.throttle_body': 'ENGINE_THROTTLE_BODY_60MM',
            'engine.fuel_injection': 'ENGINE_INJECTORS_STD_320',
            'engine.ignition': 'ENGINE_IGNITION_COP_STD',
            'engine.cooling': 'ENGINE_WATER_PUMP_STD',
            'engine.lubrication': 'ENGINE_OIL_PUMP_WET_SUMP',
            'engine.exhaust': 'ENGINE_EXHAUST_HEADER_4_2_1',
            'engine.forced_induction': 'ENGINE_FI_NONE_NA_PLATE',
          }
        : {},
  };
}

/** Pure SI calculation of live engine metrics from its editable configuration. */
export function computeEngineMetrics(
  config: EngineWorkshopConfig,
  arch: EngineArchitectureSpec,
): CalculatedEngineMetrics {
  const redlineOmega = calculateAngularVelocityFromRpm(arch.defaultRedlineRpm);
  const flywheelInertia = calculateCylinderRotationalInertia(
    config.crankshaft.flywheelMassKg,
    config.crankshaft.flywheelRadiusM,
  );

  if (arch.isRotary && arch.rotarySpec) {
    const perRotorM3 =
      3 * Math.sqrt(3) * arch.rotarySpec.generatingRadiusM * arch.rotarySpec.eccentricityM * arch.rotarySpec.housingWidthM;
    const totalM3 = perRotorM3 * arch.cylinderOrRotorCount;
    const vc = calculateClearanceVolumeFromCR(perRotorM3, Math.max(1.5, config.piston.targetCompressionRatio));
    const cr = calculateCompressionRatio(perRotorM3, vc);
    const boostMass = config.induction.type === 'naturally-aspirated' ? 0 : 14.5;
    return {
      displacementPerCylM3: perRotorM3,
      totalDisplacementM3: totalM3,
      clearanceVolumePerCylM3: vc,
      compressionRatio: cr,
      meanPistonSpeedAtRedlineMS: 0,
      angularVelocityAtRedlineRadS: redlineOmega,
      estimatedRotationalInertiaKgM2: flywheelInertia * 1.35,
      estimatedTotalMassKg: arch.baselineMassKg + boostMass,
      rodToStrokeRatio: null,
      peakPistonAccelAtRedlineMS2: null,
      performanceModelStatus: 'REQUIRES_COMBUSTION_SOLVER',
    };
  }

  const cylVd = calculateCylinderDisplacement(config.block.boreM, config.crankshaft.strokeM);
  const totalVd = calculateEngineDisplacement(
    config.block.boreM,
    config.crankshaft.strokeM,
    arch.cylinderOrRotorCount,
  );
  const safeCr = Math.max(1.5, config.piston.targetCompressionRatio);
  const vc = calculateClearanceVolumeFromCR(cylVd, safeCr);
  const cr = calculateCompressionRatio(cylVd, vc);
  const meanSpeed = calculateMeanPistonSpeed(config.crankshaft.strokeM, arch.defaultRedlineRpm);
  const crankRadius = config.crankshaft.strokeM / 2;
  const rodLength = Math.max(crankRadius * 1.05, config.connectingRod.lengthM);
  const rodToStroke = rodLength / config.crankshaft.strokeM;
  const peakAccel = Math.abs(
    calculateInstantaneousPistonAcceleration(0, redlineOmega, crankRadius, rodLength),
  );

  // Reciprocating mass contribution relative to baseline
  const reciprocatingDeltaKg =
    (config.piston.massKg - 0.39 + (config.connectingRod.massKg - 0.56)) *
    arch.cylinderOrRotorCount;
  const inductionMassDeltaKg = config.induction.type === 'naturally-aspirated' ? 0 : 14.5;
  const materialFactor = config.block.materialId === 'CAST_IRON_GREY' ? 18 : 0;

  return {
    displacementPerCylM3: cylVd,
    totalDisplacementM3: totalVd,
    clearanceVolumePerCylM3: vc,
    compressionRatio: cr,
    meanPistonSpeedAtRedlineMS: meanSpeed,
    angularVelocityAtRedlineRadS: redlineOmega,
    estimatedRotationalInertiaKgM2:
      flywheelInertia + arch.cylinderOrRotorCount * 0.008 * Math.pow(crankRadius / 0.043, 2),
    estimatedTotalMassKg: Math.max(
      40,
      arch.baselineMassKg + reciprocatingDeltaKg + inductionMassDeltaKg + materialFactor,
    ),
    rodToStrokeRatio: rodToStroke,
    peakPistonAccelAtRedlineMS2: peakAccel,
    performanceModelStatus: 'REQUIRES_COMBUSTION_SOLVER',
  };
}

export function getPistonKinematicsAtAngle(
  config: EngineWorkshopConfig,
  crankAngleRad: number,
  rpm: number,
): { positionM: number; velocityMS: number; accelerationMS2: number } {
  const omega = calculateAngularVelocityFromRpm(Math.max(0, rpm));
  const r = config.crankshaft.strokeM / 2;
  const L = Math.max(r * 1.05, config.connectingRod.lengthM);
  return {
    positionM: calculateInstantaneousPistonPosition(crankAngleRad, r, L),
    velocityMS: calculateInstantaneousPistonVelocity(crankAngleRad, omega, r, L),
    accelerationMS2: calculateInstantaneousPistonAcceleration(crankAngleRad, omega, r, L),
  };
}
