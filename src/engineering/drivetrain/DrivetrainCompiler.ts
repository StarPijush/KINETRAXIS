import type {
  DrivetrainPresetDefinition,
  DrivetrainRuntimeProfile,
  GearPerformanceRow,
} from './DrivetrainTypes';
import { validateDrivetrainSetup } from './DrivetrainValidation';
import { calculateDrivetrainEfficiency, calculateOverallRatio } from './FinalDriveCalculator';
import { calculateGearSpacingRatio, calculateRpmAfterUpshift } from './GearRatioCalculator';
import { MS_TO_KMH, MS_TO_MPH, calculateVehicleSpeedMS } from './VehicleSpeedCalculator';
import { calculateWheelTorqueNm } from './WheelTorqueCalculator';

/**
 * Compiles an immutable, deterministic DrivetrainRuntimeProfile ready for
 * Workshop visualization, Garage compatibility checks, and Phase 2 simulation.
 */
export function compileDrivetrainRuntimeProfile(params: {
  preset: DrivetrainPresetDefinition;
  engineRedlineRpm: number;
  enginePeakTorqueNm: number;
}): DrivetrainRuntimeProfile {
  const { preset, engineRedlineRpm, enginePeakTorqueNm } = params;
  const validation = validateDrivetrainSetup({
    gearbox: preset.gearbox,
    differential: preset.differential,
    loadedWheelRadiusM: preset.loadedWheelRadiusM,
    enginePeakTorqueNm,
  });
  if (!validation.valid) {
    throw new Error(`Invalid drivetrain configuration: ${validation.errors.join('; ')}`);
  }

  const overallEfficiency = calculateDrivetrainEfficiency(
    preset.gearbox.efficiency,
    preset.differential.efficiency,
  );
  const overallForwardRatios = preset.gearbox.forwardRatios.map((r) =>
    calculateOverallRatio(r, preset.differential.finalDriveRatio),
  );
  const overallReverseRatio = calculateOverallRatio(
    preset.gearbox.reverseRatio,
    preset.differential.finalDriveRatio,
  );

  // Max safe input torque limited by gearbox input rating OR differential torque rating in 1st gear
  const maxByDiff =
    preset.differential.maxTorqueNm /
    Math.max(0.1, preset.gearbox.forwardRatios[0] * preset.gearbox.efficiency);
  const maxSafeEngineTorqueNm = Math.min(preset.gearbox.maxInputTorqueNm, maxByDiff);

  const gears: GearPerformanceRow[] = preset.gearbox.forwardRatios.map((gearRatio, idx) => {
    const overallRatio = overallForwardRatios[idx];
    const speedAtRedlineMS = calculateVehicleSpeedMS(
      engineRedlineRpm,
      overallRatio,
      preset.loadedWheelRadiusM,
    );
    const nextRatio = preset.gearbox.forwardRatios[idx + 1];
    const rpmAfterUpshift =
      nextRatio !== undefined
        ? calculateRpmAfterUpshift(engineRedlineRpm, gearRatio, nextRatio)
        : null;

    return {
      gearNumber: idx + 1,
      gearRatio,
      overallRatio,
      wheelTorqueAtPeakEngineTorqueNm: calculateWheelTorqueNm(
        enginePeakTorqueNm,
        overallRatio,
        overallEfficiency,
      ),
      wheelTorquePerEngineNm: calculateWheelTorqueNm(1, overallRatio, overallEfficiency),
      speedAtRedlineMS,
      speedAtRedlineKmh: speedAtRedlineMS * MS_TO_KMH,
      speedAtRedlineMph: speedAtRedlineMS * MS_TO_MPH,
      rpmDropToNextGear: rpmAfterUpshift !== null ? engineRedlineRpm - rpmAfterUpshift : null,
      rpmAfterUpshift,
      stepRatioToNextGear:
        nextRatio !== undefined ? calculateGearSpacingRatio(gearRatio, nextRatio) : null,
    };
  });

  return {
    schemaVersion: '1.0.0-phase1',
    id: preset.id,
    name: preset.name,
    gearbox: preset.gearbox,
    differential: preset.differential,
    loadedWheelRadiusM: preset.loadedWheelRadiusM,
    drivenWheels: preset.drivenWheels,
    overallEfficiency,
    overallForwardRatios,
    overallReverseRatio,
    maxSafeEngineTorqueNm,
    gears,
  };
}
