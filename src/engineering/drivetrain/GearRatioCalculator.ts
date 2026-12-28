/**
 * Pure SI gear ratio and shift-drop calculations.
 */
export function calculateGearSpacingRatio(lowerGearRatio: number, higherGearRatio: number): number {
  if (!Number.isFinite(lowerGearRatio) || !Number.isFinite(higherGearRatio) || higherGearRatio <= 0) {
    throw new RangeError('Gear ratios must be finite and positive.');
  }
  return lowerGearRatio / higherGearRatio;
}

/**
 * Computes engine RPM immediately after upshifting at shiftRpm from gear N to gear N+1
 * assuming matched road speed and zero clutch slip.
 */
export function calculateRpmAfterUpshift(
  shiftRpm: number,
  currentGearRatio: number,
  nextGearRatio: number,
): number {
  if (!Number.isFinite(shiftRpm) || shiftRpm < 0) {
    throw new RangeError(`shiftRpm must be finite and non-negative (got ${shiftRpm}).`);
  }
  if (!Number.isFinite(currentGearRatio) || currentGearRatio <= 0) {
    throw new RangeError(`currentGearRatio must be positive (got ${currentGearRatio}).`);
  }
  if (!Number.isFinite(nextGearRatio) || nextGearRatio <= 0) {
    throw new RangeError(`nextGearRatio must be positive (got ${nextGearRatio}).`);
  }
  return shiftRpm * (nextGearRatio / currentGearRatio);
}
