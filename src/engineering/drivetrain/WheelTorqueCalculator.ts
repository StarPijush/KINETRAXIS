/**
 * Total torque delivered to the driven axle(s) in N·m:
 *   T_wheel = T_engine × i_overall × η_drivetrain
 */
export function calculateWheelTorqueNm(
  engineTorqueNm: number,
  overallRatio: number,
  overallEfficiency: number,
): number {
  if (!Number.isFinite(engineTorqueNm)) {
    throw new RangeError(`engineTorqueNm must be finite (got ${engineTorqueNm}).`);
  }
  if (!Number.isFinite(overallRatio) || overallRatio <= 0) {
    throw new RangeError(`overallRatio must be positive (got ${overallRatio}).`);
  }
  if (!Number.isFinite(overallEfficiency) || overallEfficiency <= 0 || overallEfficiency > 1) {
    throw new RangeError(`overallEfficiency must be in (0, 1] (got ${overallEfficiency}).`);
  }
  return engineTorqueNm * overallRatio * overallEfficiency;
}

/**
 * Longitudinal tractive force at tyre contact patches (ignoring slip/limits) in N:
 *   F_tractive = T_wheel / r_loaded
 */
export function calculateTractiveForceN(wheelTorqueNm: number, loadedWheelRadiusM: number): number {
  if (!Number.isFinite(wheelTorqueNm)) {
    throw new RangeError(`wheelTorqueNm must be finite (got ${wheelTorqueNm}).`);
  }
  if (!Number.isFinite(loadedWheelRadiusM) || loadedWheelRadiusM <= 0) {
    throw new RangeError(`loadedWheelRadiusM must be positive (got ${loadedWheelRadiusM}).`);
  }
  return wheelTorqueNm / loadedWheelRadiusM;
}
