import type { EngineRuntimeProfile } from './EngineRuntimeProfile';

export interface RuntimeProfileValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export function validateRuntimeProfile(
  profile: EngineRuntimeProfile,
): RuntimeProfileValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!Number.isFinite(profile.displacementM3) || profile.displacementM3 <= 0) {
    errors.push(`Invalid displacementM3: ${profile.displacementM3}`);
  }
  if (!Number.isFinite(profile.compressionRatio) || profile.compressionRatio <= 1) {
    errors.push(`Invalid compressionRatio: ${profile.compressionRatio}`);
  }
  if (!Number.isFinite(profile.idleRpm) || !Number.isFinite(profile.redlineRpm) || profile.idleRpm >= profile.redlineRpm) {
    errors.push(`Invalid RPM bounds: idle=${profile.idleRpm}, redline=${profile.redlineRpm}`);
  }
  if (!Number.isFinite(profile.peakTorqueNm) || !Number.isFinite(profile.peakPowerWatts)) {
    errors.push('Non-finite peak torque or peak power.');
  }
  if (!Number.isFinite(profile.estimatedInertiaKgM2) || profile.estimatedInertiaKgM2 <= 0) {
    errors.push(`Invalid estimatedInertiaKgM2: ${profile.estimatedInertiaKgM2}`);
  }
  if (!Number.isFinite(profile.estimatedMassKg) || profile.estimatedMassKg <= 0) {
    errors.push(`Invalid estimatedMassKg: ${profile.estimatedMassKg}`);
  }

  const checkMonotonic = (name: string, table: readonly { rpm: number; value: number }[]) => {
    if (table.length < 2) {
      errors.push(`Lookup table "${name}" requires at least 2 points.`);
      return;
    }
    for (let i = 0; i < table.length; i++) {
      if (!Number.isFinite(table[i].rpm) || !Number.isFinite(table[i].value)) {
        errors.push(`Lookup table "${name}" has non-finite value at index ${i}.`);
      }
      if (i > 0 && table[i].rpm <= table[i - 1].rpm) {
        errors.push(`Lookup table "${name}" RPM axis not strictly increasing at index ${i}.`);
      }
    }
  };

  checkMonotonic('wotTorqueNmByRpm', profile.lookupTables.wotTorqueNmByRpm);
  checkMonotonic('wotPowerWattsByRpm', profile.lookupTables.wotPowerWattsByRpm);
  checkMonotonic('wotBoostPaByRpm', profile.lookupTables.wotBoostPaByRpm);
  checkMonotonic('wotFuelFlowKgSByRpm', profile.lookupTables.wotFuelFlowKgSByRpm);
  checkMonotonic('wotVolumetricEfficiencyByRpm', profile.lookupTables.wotVolumetricEfficiencyByRpm);

  if (profile.peakPowerWatts <= 0) {
    warnings.push('Compiled peak power is non-positive.');
  }
  if (profile.constraintsAtRedline.overallStatus === 'LIMIT_EXCEEDED') {
    warnings.push('Engine exceeds one or more modeled constraints at redline.');
  }
  if (profile.constraintsAtRedline.overallStatus === 'INSUFFICIENT_DATA') {
    warnings.push('Some constraints could not be verified due to missing input parameters.');
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}
