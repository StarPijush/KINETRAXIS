import { STANDARD_GRAVITY_MS2, type Vector3SI } from '../../core/units';

export interface MassEntry {
  id: string;
  massKg: number;
  position: Vector3SI;
}

export interface StaticCornerLoadResult {
  frontLeftN: number;
  frontRightN: number;
  rearLeftN: number;
  rearRightN: number;
  totalWeightN: number;
  frontRatio: number;
  rearRatio: number;
}

/**
 * Total assembly mass: M = Σ m_i
 * Units: kg
 */
export function calculateTotalMass(entries: readonly MassEntry[]): number {
  let total = 0;
  for (const entry of entries) {
    if (!Number.isFinite(entry.massKg) || entry.massKg < 0) {
      throw new RangeError(`Mass entry "${entry.id}" has invalid massKg (${entry.massKg}).`);
    }
    total += entry.massKg;
  }
  return total;
}

/**
 * Centre of mass: r_com = (Σ m_i × r_i) / Σ m_i
 * Coordinate convention: ISO 8855 (+X forward, +Y left, +Z up) in metres.
 */
export function calculateCentreOfMass(entries: readonly MassEntry[]): Vector3SI {
  const totalMass = calculateTotalMass(entries);
  if (totalMass <= 0) {
    throw new RangeError('Cannot compute centre of mass for zero total mass.');
  }

  let mx = 0;
  let my = 0;
  let mz = 0;
  for (const entry of entries) {
    const { x, y, z } = entry.position;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      throw new RangeError(`Mass entry "${entry.id}" has non-finite position coordinates.`);
    }
    mx += entry.massKg * x;
    my += entry.massKg * y;
    mz += entry.massKg * z;
  }

  return {
    x: mx / totalMass,
    y: my / totalMass,
    z: mz / totalMass,
  };
}

/**
 * Static gravitational force: W = m × g
 * Units: N
 */
export function calculateWeightNewtons(
  massKg: number,
  gravityMS2: number = STANDARD_GRAVITY_MS2,
): number {
  if (!Number.isFinite(massKg) || massKg < 0) {
    throw new RangeError(`massKg must be finite and non-negative (got ${massKg}).`);
  }
  if (!Number.isFinite(gravityMS2) || gravityMS2 <= 0) {
    throw new RangeError(`gravityMS2 must be finite and positive (got ${gravityMS2}).`);
  }
  return massKg * gravityMS2;
}

/**
 * Static rigid-chassis corner weight distribution on level ground.
 * Assumes rigid frame with no anti-roll preload or chassis twist (pending suspension kinematics solver).
 *
 * Axle reference:
 * - frontAxleX: longitudinal X position of front axle (m)
 * - rearAxleX: longitudinal X position of rear axle (m)
 * - trackWidthM: lateral distance between left and right contact patches (m)
 */
export function calculateStaticCornerLoads(
  totalMassKg: number,
  centreOfMass: Vector3SI,
  frontAxleX: number,
  rearAxleX: number,
  trackWidthM: number,
): StaticCornerLoadResult {
  const wheelbase = frontAxleX - rearAxleX;
  if (!Number.isFinite(wheelbase) || wheelbase <= 0) {
    throw new RangeError('frontAxleX must be strictly greater than rearAxleX (ISO +X forward).');
  }
  if (!Number.isFinite(trackWidthM) || trackWidthM <= 0) {
    throw new RangeError(`trackWidthM must be positive (got ${trackWidthM}).`);
  }

  const totalWeightN = calculateWeightNewtons(totalMassKg);
  const clampedFrontRatio = Math.min(1, Math.max(0, (centreOfMass.x - rearAxleX) / wheelbase));
  const rearRatio = 1 - clampedFrontRatio;

  const frontTotalN = totalWeightN * clampedFrontRatio;
  const rearTotalN = totalWeightN * rearRatio;

  // Lateral offset fraction (+Y left): leftFraction = 0.5 + (y / trackWidth)
  const leftRatio = Math.min(1, Math.max(0, 0.5 + centreOfMass.y / trackWidthM));
  const rightRatio = 1 - leftRatio;

  return {
    frontLeftN: frontTotalN * leftRatio,
    frontRightN: frontTotalN * rightRatio,
    rearLeftN: rearTotalN * leftRatio,
    rearRightN: rearTotalN * rightRatio,
    totalWeightN,
    frontRatio: clampedFrontRatio,
    rearRatio,
  };
}
