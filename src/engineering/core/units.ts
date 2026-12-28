/**
 * SI units and engineering provenance types used across KINETRAXIS.
 *
 * Coordinate convention (ISO 8855 vehicle frame):
 * - +X: Forward (towards front bumper)
 * - +Y: Left (towards driver's left in LHD/RHD-neutral vehicle frame)
 * - +Z: Up (towards roof)
 *
 * All internal engineering quantities use strict SI units.
 */

export type SIUnit =
  | 'kg'
  | 'm'
  | 'm²'
  | 'm³'
  | 'N'
  | 'N·m'
  | 'Pa'
  | 'J'
  | 'W'
  | 'K'
  | '°C'
  | 's'
  | 'm/s'
  | 'rad'
  | 'rad/s'
  | 'kg·m²'
  | 'kg/m³'
  | 'W/(m·K)'
  | 'V'
  | 'A'
  | 'ratio'
  | 'count'
  | 'rpm' // Display / input boundary convenience where expressly marked
  | 'enum'
  | 'bool'
  | 'string';

export type DataProvenance =
  | 'VERIFIED_ENGINEERING'
  | 'FICTIONAL_DESIGN_SPEC'
  | 'CALCULATED'
  | 'PLACEHOLDER';

export interface ValidRange {
  min: number;
  max: number;
}

export interface SpecValue<T = number> {
  value: T;
  unit: SIUnit;
  provenance: DataProvenance;
  /** Textbook law, engineering formula, or explicit fictional design assumption. */
  source: string;
  validRange?: ValidRange;
  notes?: string;
}

export interface Vector3SI {
  /** Metres along ISO 8855 +X (forward). */
  x: number;
  /** Metres along ISO 8855 +Y (left). */
  y: number;
  /** Metres along ISO 8855 +Z (up). */
  z: number;
}

export interface EulerSI {
  /** Roll around +X in radians. */
  roll: number;
  /** Pitch around +Y in radians. */
  pitch: number;
  /** Yaw around +Z in radians. */
  yaw: number;
}

export interface TransformSI {
  position: Vector3SI;
  rotation: EulerSI;
}

export interface MaterialSpec {
  id: string;
  name: string;
  densityKgM3: SpecValue<number>;
  yieldStrengthPa: SpecValue<number>;
  elasticModulusPa: SpecValue<number>;
  thermalConductivityWmK: SpecValue<number>;
  maxOperatingTempK: SpecValue<number>;
}

export const ZERO_VECTOR: Vector3SI = Object.freeze({ x: 0, y: 0, z: 0 });
export const ZERO_EULER: EulerSI = Object.freeze({ roll: 0, pitch: 0, yaw: 0 });
export const IDENTITY_TRANSFORM: TransformSI = Object.freeze({
  position: ZERO_VECTOR,
  rotation: ZERO_EULER,
});

export const STANDARD_GRAVITY_MS2 = 9.80665;

export function addVector3(a: Vector3SI, b: Vector3SI): Vector3SI {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function addEuler(a: EulerSI, b: EulerSI): EulerSI {
  return { roll: a.roll + b.roll, pitch: a.pitch + b.pitch, yaw: a.yaw + b.yaw };
}

export function specNumber(
  value: number,
  unit: SIUnit,
  provenance: DataProvenance,
  source: string,
  validRange?: ValidRange,
  notes?: string,
): SpecValue<number> {
  return { value, unit, provenance, source, ...(validRange ? { validRange } : {}), ...(notes ? { notes } : {}) };
}

export function specText(
  value: string,
  provenance: DataProvenance,
  source: string,
  notes?: string,
): SpecValue<string> {
  return { value, unit: 'string', provenance, source, ...(notes ? { notes } : {}) };
}

export function specBool(
  value: boolean,
  provenance: DataProvenance,
  source: string,
  notes?: string,
): SpecValue<boolean> {
  return { value, unit: 'bool', provenance, source, ...(notes ? { notes } : {}) };
}

/** Boundary-only unit conversion helpers (never used internally in place of SI). */
export function mmToMetres(mm: number): number {
  return mm / 1000;
}

export function metresToMm(m: number): number {
  return m * 1000;
}

export function m3ToCc(m3: number): number {
  return m3 * 1_000_000;
}

export function ccToM3(cc: number): number {
  return cc / 1_000_000;
}

export function wattsToKw(watts: number): number {
  return watts / 1000;
}

export function wattsToMetricHp(watts: number): number {
  return watts / 735.49875;
}

export function wattsToMechanicalHp(watts: number): number {
  return watts / 745.69987158;
}

export function kelvinToCelsius(kelvin: number): number {
  return kelvin - 273.15;
}

export function celsiusToKelvin(celsius: number): number {
  return celsius + 273.15;
}
