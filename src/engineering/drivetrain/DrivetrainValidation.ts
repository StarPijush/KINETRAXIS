import type { DifferentialDefinition, GearboxDefinition } from './DrivetrainTypes';

export interface DrivetrainValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export function validateDrivetrainSetup(params: {
  gearbox: GearboxDefinition;
  differential: DifferentialDefinition;
  loadedWheelRadiusM: number;
  enginePeakTorqueNm?: number;
}): DrivetrainValidationResult {
  const { gearbox, differential, loadedWheelRadiusM, enginePeakTorqueNm } = params;
  const errors: string[] = [];
  const warnings: string[] = [];

  if (gearbox.forwardRatios.length === 0) {
    errors.push('Gearbox must define at least one forward gear ratio.');
  }
  for (let i = 0; i < gearbox.forwardRatios.length; i++) {
    const r = gearbox.forwardRatios[i];
    if (!Number.isFinite(r) || r <= 0) {
      errors.push(`Forward gear ${i + 1} ratio must be finite and positive (got ${r}).`);
    } else if (i > 0 && r >= gearbox.forwardRatios[i - 1]) {
      warnings.push(`Gear ${i + 1} ratio (${r}) is not shorter/taller descending from gear ${i} (${gearbox.forwardRatios[i - 1]}).`);
    }
  }
  if (!Number.isFinite(gearbox.reverseRatio) || gearbox.reverseRatio <= 0) {
    errors.push('Gearbox reverse ratio must be finite and positive.');
  }
  if (!Number.isFinite(gearbox.efficiency) || gearbox.efficiency <= 0 || gearbox.efficiency > 1) {
    errors.push('Gearbox efficiency must be in (0, 1].');
  }
  if (!Number.isFinite(differential.finalDriveRatio) || differential.finalDriveRatio <= 0) {
    errors.push('Differential final drive ratio must be finite and positive.');
  }
  if (!Number.isFinite(differential.efficiency) || differential.efficiency <= 0 || differential.efficiency > 1) {
    errors.push('Differential efficiency must be in (0, 1].');
  }
  if (!Number.isFinite(loadedWheelRadiusM) || loadedWheelRadiusM <= 0) {
    errors.push('Loaded wheel radius must be finite and positive.');
  }

  if (enginePeakTorqueNm !== undefined && Number.isFinite(enginePeakTorqueNm)) {
    if (enginePeakTorqueNm > gearbox.maxInputTorqueNm) {
      warnings.push(
        `Engine peak torque (${enginePeakTorqueNm.toFixed(0)} N·m) exceeds ${gearbox.name} rating (${gearbox.maxInputTorqueNm} N·m).`,
      );
    }
    const maxFirstGearOutput = enginePeakTorqueNm * gearbox.forwardRatios[0] * gearbox.efficiency;
    if (maxFirstGearOutput > differential.maxTorqueNm) {
      warnings.push(
        `1st-gear output torque (${maxFirstGearOutput.toFixed(0)} N·m) exceeds ${differential.name} rating (${differential.maxTorqueNm} N·m).`,
      );
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}
