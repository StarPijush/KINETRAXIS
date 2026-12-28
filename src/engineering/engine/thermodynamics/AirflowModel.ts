export const SPECIFIC_GAS_CONSTANT_AIR = 287.058; // J/(kg·K)

/**
 * Ideal-gas dry air density: ρ = P / (R_specific × T)
 * Units: kg/m³
 */
export function calculateAirDensity(pressurePa: number, temperatureK: number): number {
  if (!Number.isFinite(pressurePa) || pressurePa <= 0) {
    throw new RangeError(`pressurePa must be positive (got ${pressurePa}).`);
  }
  if (!Number.isFinite(temperatureK) || temperatureK <= 0) {
    throw new RangeError(`temperatureK must be positive (got ${temperatureK}).`);
  }
  return pressurePa / (SPECIFIC_GAS_CONSTANT_AIR * temperatureK);
}

/**
 * Mean-value mass airflow rate into an internal combustion engine.
 * - 4-stroke reciprocating: ṁ_a = Vd × ρ × η_v × (RPM / 60) / 2
 * - Twin-rotor Wankel: each rotor completes 1 full intake event per eccentric shaft revolution,
 *   so effective induction rate = V_single_rotor_eq_total × ρ × η_v × (RPM / 60).
 * Units: kg/s
 */
export function calculateAirMassFlow(params: {
  totalDisplacementM3: number;
  airDensityKgM3: number;
  volumetricEfficiency: number;
  rpm: number;
  isRotary: boolean;
}): number {
  const { totalDisplacementM3, airDensityKgM3, volumetricEfficiency, rpm, isRotary } = params;
  if (!Number.isFinite(totalDisplacementM3) || totalDisplacementM3 <= 0) {
    throw new RangeError('totalDisplacementM3 must be positive.');
  }
  if (!Number.isFinite(airDensityKgM3) || airDensityKgM3 <= 0) {
    throw new RangeError('airDensityKgM3 must be positive.');
  }
  if (!Number.isFinite(volumetricEfficiency) || volumetricEfficiency < 0) {
    throw new RangeError('volumetricEfficiency must be non-negative.');
  }
  if (!Number.isFinite(rpm) || rpm < 0) {
    throw new RangeError('rpm must be non-negative.');
  }

  const cyclesPerSecond = isRotary ? rpm / 60 : rpm / 120;
  return totalDisplacementM3 * airDensityKgM3 * volumetricEfficiency * cyclesPerSecond;
}
