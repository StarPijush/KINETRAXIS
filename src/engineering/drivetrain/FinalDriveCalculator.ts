/**
 * Overall drivetrain reduction ratio:
 *   i_total = i_gear × i_finalDrive
 */
export function calculateOverallRatio(gearRatio: number, finalDriveRatio: number): number {
  if (!Number.isFinite(gearRatio) || gearRatio <= 0) {
    throw new RangeError(`gearRatio must be finite and positive (got ${gearRatio}).`);
  }
  if (!Number.isFinite(finalDriveRatio) || finalDriveRatio <= 0) {
    throw new RangeError(`finalDriveRatio must be finite and positive (got ${finalDriveRatio}).`);
  }
  return gearRatio * finalDriveRatio;
}

/**
 * Combined drivetrain mechanical efficiency:
 *   η_drivetrain = η_gearbox × η_differential
 */
export function calculateDrivetrainEfficiency(
  gearboxEfficiency: number,
  differentialEfficiency: number,
): number {
  if (!Number.isFinite(gearboxEfficiency) || gearboxEfficiency <= 0 || gearboxEfficiency > 1) {
    throw new RangeError(`gearboxEfficiency must be in (0, 1] (got ${gearboxEfficiency}).`);
  }
  if (!Number.isFinite(differentialEfficiency) || differentialEfficiency <= 0 || differentialEfficiency > 1) {
    throw new RangeError(`differentialEfficiency must be in (0, 1] (got ${differentialEfficiency}).`);
  }
  return gearboxEfficiency * differentialEfficiency;
}
