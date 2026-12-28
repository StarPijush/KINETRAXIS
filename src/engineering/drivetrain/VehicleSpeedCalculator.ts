import { calculateAngularVelocityFromRpm, calculateRpmFromAngularVelocity } from '../vehicle/calculations/engineCalculations';

export const MS_TO_KMH = 3.6;
export const MS_TO_MPH = 2.2369362920544;

/**
 * Longitudinal vehicle speed assuming zero tyre slip:
 *   ω_wheel = ω_engine / i_overall
 *   v = ω_wheel × r_loaded   (m/s)
 */
export function calculateVehicleSpeedMS(
  engineRpm: number,
  overallRatio: number,
  loadedWheelRadiusM: number,
): number {
  if (!Number.isFinite(engineRpm) || engineRpm < 0) {
    throw new RangeError(`engineRpm must be finite and non-negative (got ${engineRpm}).`);
  }
  if (!Number.isFinite(overallRatio) || overallRatio <= 0) {
    throw new RangeError(`overallRatio must be positive (got ${overallRatio}).`);
  }
  if (!Number.isFinite(loadedWheelRadiusM) || loadedWheelRadiusM <= 0) {
    throw new RangeError(`loadedWheelRadiusM must be positive (got ${loadedWheelRadiusM}).`);
  }
  const omegaEngine = calculateAngularVelocityFromRpm(engineRpm);
  const omegaWheel = omegaEngine / overallRatio;
  return omegaWheel * loadedWheelRadiusM;
}

export function calculateVehicleSpeedKmh(
  engineRpm: number,
  overallRatio: number,
  loadedWheelRadiusM: number,
): number {
  return calculateVehicleSpeedMS(engineRpm, overallRatio, loadedWheelRadiusM) * MS_TO_KMH;
}

export function calculateVehicleSpeedMph(
  engineRpm: number,
  overallRatio: number,
  loadedWheelRadiusM: number,
): number {
  return calculateVehicleSpeedMS(engineRpm, overallRatio, loadedWheelRadiusM) * MS_TO_MPH;
}

/**
 * Inverse calculation: engine RPM at a given vehicle speed (m/s) assuming zero slip.
 */
export function calculateEngineRpmAtSpeedMS(
  speedMS: number,
  overallRatio: number,
  loadedWheelRadiusM: number,
): number {
  if (!Number.isFinite(speedMS) || speedMS < 0) {
    throw new RangeError(`speedMS must be finite and non-negative (got ${speedMS}).`);
  }
  if (!Number.isFinite(overallRatio) || overallRatio <= 0) {
    throw new RangeError(`overallRatio must be positive (got ${overallRatio}).`);
  }
  if (!Number.isFinite(loadedWheelRadiusM) || loadedWheelRadiusM <= 0) {
    throw new RangeError(`loadedWheelRadiusM must be positive (got ${loadedWheelRadiusM}).`);
  }
  const omegaWheel = speedMS / loadedWheelRadiusM;
  return calculateRpmFromAngularVelocity(omegaWheel * overallRatio);
}
