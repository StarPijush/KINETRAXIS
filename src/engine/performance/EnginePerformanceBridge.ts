import type { EngineArchitectureSpec } from '../architecture/engineArchitectures';
import {
  computeEngineMetrics,
  type EngineWorkshopConfig,
} from '../library/EngineLibraryTypes';
import { getDrivetrainPreset } from '../../engineering/drivetrain/DifferentialDefinition';
import { compileDrivetrainRuntimeProfile } from '../../engineering/drivetrain/DrivetrainCompiler';
import type { DrivetrainRuntimeProfile } from '../../engineering/drivetrain/DrivetrainTypes';
import { compileEngineRuntimeProfile } from '../../engineering/engine/compiler/EngineRuntimeCompiler';
import type { EngineRuntimeProfile } from '../../engineering/engine/compiler/EngineRuntimeProfile';
import type { InductionType as Phase1InductionType } from '../../engineering/engine/induction/InductionTypes';
import {
  getFuelDefinition,
  selectPetrolFuelByOctane,
} from '../../engineering/engine/thermodynamics/FuelModel';
import type { EngineBlueprint, FuelId } from '../../engineering/engine/thermodynamics/ThermodynamicTypes';

export const DEFAULT_AMBIENT_PRESSURE_PA = 101_325;
export const DEFAULT_AMBIENT_TEMP_K = 293.15; // 20 °C

export function resolveInductionMode(config: EngineWorkshopConfig): Phase1InductionType {
  if (config.induction.advancedType) return config.induction.advancedType;
  if (config.induction.type === 'turbocharged') return 'single-turbo';
  if (config.induction.type === 'supercharged') return 'supercharged';
  return 'naturally-aspirated';
}

export function resolveFuelId(config: EngineWorkshopConfig): FuelId {
  if (config.fuelAndIgnition.fuelId) return config.fuelAndIgnition.fuelId;
  return selectPetrolFuelByOctane(config.fuelAndIgnition.octaneRatingRON);
}

/**
 * Maps an EngineWorkshopConfig (including legacy saved v1 configs lacking Phase 1 fields)
 * into a strict-SI, rendering-independent EngineBlueprint.
 */
export function buildEngineBlueprintFromWorkshopConfig(
  config: EngineWorkshopConfig,
  arch: EngineArchitectureSpec,
  meta?: { id?: string; name?: string },
): EngineBlueprint {
  const metrics = computeEngineMetrics(config, arch);
  const fuelId = resolveFuelId(config);
  const fuel = getFuelDefinition(fuelId);
  const inductionMode = resolveInductionMode(config);
  const isBoosted = inductionMode !== 'naturally-aspirated';

  // Sensible default AFR: slightly rich for WOT SI protection (~12.8 NA / ~12.0 boosted), lean for diesel
  const defaultAfr =
    fuel.category === 'diesel'
      ? 22.0
      : fuel.category === 'ethanol-blend'
        ? isBoosted
          ? 8.2
          : 8.8
        : fuel.category === 'methanol'
          ? 5.2
          : isBoosted
            ? 11.8
            : 12.8;

  const exhaustBasePa =
    config.supportingSystems.exhaustConfig === 'equal-length'
      ? 12_000
      : config.supportingSystems.exhaustConfig === '4-2-1'
        ? 14_000
        : config.supportingSystems.exhaustConfig === 'turbo-manifold'
          ? 18_000
          : config.supportingSystems.exhaustConfig === 'side-port'
            ? 16_000
            : 20_000;

  const boreM = arch.isRotary && arch.rotarySpec
    ? arch.rotarySpec.generatingRadiusM
    : config.block.boreM;
  const strokeM = arch.isRotary && arch.rotarySpec
    ? arch.rotarySpec.eccentricityM
    : config.crankshaft.strokeM;

  const targetBoostPa = isBoosted ? Math.max(0, config.induction.targetBoostPa) : 0;
  const wastegateLimitPa = isBoosted
    ? Math.max(targetBoostPa, config.induction.wastegateLimitPa ?? Math.max(targetBoostPa, 160_000))
    : 0;

  const idleRpm = arch.isRotary ? 950 : arch.cylinderOrRotorCount >= 8 ? 750 : 850;
  const redlineRpm = arch.defaultRedlineRpm;
  const overRevLimitRpm = redlineRpm + 500;

  return {
    id: meta?.id ?? `workshop-${arch.family.toLowerCase()}`,
    name: meta?.name ?? arch.label,
    architecture: arch.family,
    isRotary: arch.isRotary,
    cylinderOrRotorCount: arch.cylinderOrRotorCount,
    boreM,
    strokeM,
    rodLengthM: arch.isRotary ? 0 : config.connectingRod.lengthM,
    rotaryHousingWidthM: arch.isRotary ? arch.rotarySpec?.housingWidthM : undefined,
    compressionRatio: metrics.compressionRatio,
    idleRpm,
    redlineRpm,
    overRevLimitRpm,
    intakeValveLiftM: config.valvetrain.intakeValveLiftM,
    intakeDurationDeg: config.valvetrain.intakeDurationDeg,
    exhaustDurationDeg: config.valvetrain.exhaustDurationDeg,
    valvesPerCylinder: config.cylinderHead.valvesPerCylinder,
    fuelId,
    targetAfr: config.fuelAndIgnition.targetAfr ?? defaultAfr,
    sparkAdvanceDeg: config.fuelAndIgnition.baseSparkAdvanceDeg,
    combustionEfficiency:
      config.fuelAndIgnition.combustionEfficiency ??
      (config.fuelAndIgnition.fuelSystem === 'direct-injection' ? 0.93 : 0.90),
    exhaustBackpressureBasePa: exhaustBasePa,
    ambientPressurePa: DEFAULT_AMBIENT_PRESSURE_PA,
    ambientTemperatureK: DEFAULT_AMBIENT_TEMP_K,
    induction: {
      type: inductionMode,
      targetBoostPa,
      wastegateLimitPa,
      compressorEfficiency: config.induction.compressorEfficiency ?? 0.72,
      turbineEfficiency: config.induction.turbineEfficiency ?? 0.7,
      intercoolerEffectiveness: config.induction.intercoolerEffectiveness ?? (isBoosted ? 0.72 : 0),
      intercoolerPressureDropPa: config.induction.intercoolerPressureDropPa ?? (isBoosted ? 7_500 : 0),
      compressorMapId: config.induction.compressorMapId,
    },
    blockMaterialId: config.block.materialId,
    pistonMassKg: config.piston.massKg,
    connectingRodMassKg: config.connectingRod.massKg,
    connectingRodYieldStrengthPa: config.connectingRod.yieldStrengthPa,
    flywheelMassKg: config.crankshaft.flywheelMassKg,
    flywheelRadiusM: config.crankshaft.flywheelRadiusM,
    totalMassKg: metrics.estimatedTotalMassKg,
    estimatedInertiaKgM2: metrics.estimatedRotationalInertiaKgM2,
    coolingCapacityWatts: config.supportingSystems.coolingCapacityWatts,
    oilCapacityM3: config.supportingSystems.oilCapacityM3,
    injectorFlowKgS: config.fuelAndIgnition.injectorFlowKgS,
    systemVoltageV: config.supportingSystems.systemVoltageV,
    dimensionsM: {
      length: config.block.lengthM,
      width: config.block.widthM,
      height: config.block.heightM,
    },
    mountInterface: arch.mountInterface,
    bellhousingInterface: arch.bellhousingInterface,
  };
}

export function compileWorkshopEngineProfile(
  config: EngineWorkshopConfig,
  arch: EngineArchitectureSpec,
  meta?: { id?: string; name?: string },
): { blueprint: EngineBlueprint; profile: EngineRuntimeProfile } {
  const blueprint = buildEngineBlueprintFromWorkshopConfig(config, arch, meta);
  const profile = compileEngineRuntimeProfile(blueprint);
  return { blueprint, profile };
}

export function compileWorkshopDrivetrainProfile(
  config: EngineWorkshopConfig,
  engineProfile: EngineRuntimeProfile,
): DrivetrainRuntimeProfile {
  const preset = getDrivetrainPreset(config.drivetrainPresetId);
  return compileDrivetrainRuntimeProfile({
    preset,
    engineRedlineRpm: engineProfile.redlineRpm,
    enginePeakTorqueNm: Math.max(0, engineProfile.peakTorqueNm),
  });
}
