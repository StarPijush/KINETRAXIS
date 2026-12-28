import { calculateAngularVelocityFromRpm } from '../../vehicle/calculations/engineCalculations';
import type { PowerCurveSummary, TorqueCurveSummary } from './PerformanceTypes';

export interface PerformanceValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export function validatePerformanceCurves(
  torqueCurve: TorqueCurveSummary,
  powerCurve: PowerCurveSummary,
): PerformanceValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (torqueCurve.samples.length < 2) {
    errors.push('Torque curve must contain at least 2 RPM samples.');
  }
  if (torqueCurve.samples.length !== powerCurve.samples.length) {
    errors.push('Torque curve and power curve sample counts do not match.');
  }

  let prevRpm = -1;
  for (let i = 0; i < torqueCurve.samples.length; i++) {
    const t = torqueCurve.samples[i];
    const p = powerCurve.samples[i];

    if (!Number.isFinite(t.rpm) || !Number.isFinite(t.brakeTorqueNm) || !Number.isFinite(t.brakePowerWatts)) {
      errors.push(`Non-finite value at sample index ${i}.`);
      continue;
    }
    if (t.rpm <= prevRpm) {
      errors.push(`RPM axis not strictly increasing at index ${i} (${t.rpm} <= ${prevRpm}).`);
    }
    prevRpm = t.rpm;

    const omega = calculateAngularVelocityFromRpm(t.rpm);
    const expectedP = t.brakeTorqueNm * omega;
    if (Math.abs(t.brakePowerWatts - expectedP) > 1.0) {
      errors.push(`Power mismatch at ${t.rpm} RPM: ${t.brakePowerWatts} vs expected ${expectedP}.`);
    }
    if (p && Math.abs(p.brakePowerWatts - expectedP) > 1.0) {
      errors.push(`PowerCurve mismatch at ${t.rpm} RPM: ${p.brakePowerWatts} vs expected ${expectedP}.`);
    }

    if (t.volumetricEfficiency < 0 || t.volumetricEfficiency > 1.5) {
      errors.push(`Volumetric efficiency out of physical range at ${t.rpm} RPM (${t.volumetricEfficiency}).`);
    }
  }

  if (powerCurve.peakPowerWatts <= 0) {
    warnings.push('Peak brake power is non-positive.');
  }
  if (torqueCurve.peakTorqueRpm > powerCurve.peakPowerRpm) {
    warnings.push('Peak torque RPM exceeds peak power RPM (unusual tuning configuration).');
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}
