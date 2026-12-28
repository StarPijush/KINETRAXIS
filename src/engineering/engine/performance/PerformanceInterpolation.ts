/**
 * Safe bounded linear interpolation for compiled performance tables.
 * NEVER silently extrapolates outside the validated RPM range.
 */
export interface RpmLookupPoint {
  rpm: number;
  value: number;
}

export function interpolateRpmTableStrict(
  points: readonly RpmLookupPoint[],
  rpm: number,
): number {
  if (points.length === 0) {
    throw new RangeError('Cannot interpolate an empty RPM lookup table.');
  }
  if (!Number.isFinite(rpm)) {
    throw new RangeError(`rpm must be finite (got ${rpm}).`);
  }
  const minRpm = points[0].rpm;
  const maxRpm = points[points.length - 1].rpm;
  if (rpm < minRpm || rpm > maxRpm) {
    throw new RangeError(
      `RPM ${rpm} is outside validated lookup range [${minRpm}, ${maxRpm}].`,
    );
  }
  if (rpm === minRpm) return points[0].value;
  if (rpm === maxRpm) return points[points.length - 1].value;

  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (rpm >= a.rpm && rpm <= b.rpm) {
      const span = b.rpm - a.rpm;
      if (span <= 0) return a.value;
      const t = (rpm - a.rpm) / span;
      return a.value + t * (b.value - a.value);
    }
  }
  throw new RangeError(`Failed to interpolate RPM ${rpm}.`);
}

export function interpolateRpmTableOrNull(
  points: readonly RpmLookupPoint[],
  rpm: number,
): number | null {
  if (points.length === 0 || !Number.isFinite(rpm)) return null;
  if (rpm < points[0].rpm || rpm > points[points.length - 1].rpm) return null;
  return interpolateRpmTableStrict(points, rpm);
}
