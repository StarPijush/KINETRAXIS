/**
 * Phase 6.3 Shared Thermal Environment State (Single Source of Truth).
 *
 * Pure TypeScript — strictly free of React and Babylon.js imports.
 * Internal units: SI (K, m, m/s, Pa, kg/m³); °C provided for display/telemetry.
 *
 * PROVENANCE: `APPROXIMATED`
 * - Uses the International Standard Atmosphere (ISA) troposphere model for
 *   ambient barometric pressure and air density vs. altitude.
 * - Engine-bay and radiator airflow combine vehicle ram speed, electric fan
 *   induced velocity, and radiator louver/obstruction derating.
 */

import { clampFinite, sanitizeFinite } from '../core/SimulationTypes';

export interface ThermalEnvironmentConfig {
  /** Base ambient air temperature at test site (°C). */
  readonly ambientTempC: number;
  /** Test site altitude above mean sea level (m). */
  readonly altitudeM: number;
  /** Headwind speed along vehicle travel axis (m/s, >= 0). */
  readonly windSpeedMS: number;
  /** Ambient relative humidity [0..1] (informational / mild cooling effect). */
  readonly humidity: number;
}

export interface ThermalEnvironmentState {
  ambientTempC: number;
  ambientTempK: number;
  altitudeM: number;
  ambientPressurePa: number;
  airDensityKgM3: number;
  /** Air density normalized to sea-level 1.225 kg/m³. */
  airDensityRatio: number;
  humidity: number;
  isWetSurface: boolean;
  wetCoolingMultiplier: number;
  /** Free-stream ram airflow speed from vehicle motion + wind (m/s). */
  ramAirflowMS: number;
  /** Induced airflow velocity across radiator from electric cooling fan (m/s). */
  fanAirflowMS: number;
  /** Effective total airflow velocity passing through the radiator core (m/s). */
  radiatorAirflowMS: number;
  /** Estimated airflow velocity inside the engine bay (m/s). */
  engineBayAirflowMS: number;
}

const SEA_LEVEL_PRESSURE_PA = 101_325;
const SEA_LEVEL_TEMP_K = 288.15;
const LAPSE_RATE_K_PER_M = 0.0065;
const SPECIFIC_GAS_AIR = 287.058;
const SEA_LEVEL_DENSITY_KG_M3 = 1.225;

export function computeIsaAirPressurePa(altitudeM: number): number {
  const h = clampFinite(altitudeM, -500, 6000, 0);
  const ratio = clampFinite(1 - (LAPSE_RATE_K_PER_M * h) / SEA_LEVEL_TEMP_K, 0.2, 1.1, 1.0);
  return SEA_LEVEL_PRESSURE_PA * Math.pow(ratio, 5.25588);
}

export function computeAirDensityKgM3(ambientTempK: number, ambientPressurePa: number): number {
  const tK = Math.max(200, sanitizeFinite(ambientTempK, 295.15));
  const pPa = Math.max(20_000, sanitizeFinite(ambientPressurePa, SEA_LEVEL_PRESSURE_PA));
  return clampFinite(pPa / (SPECIFIC_GAS_AIR * tK), 0.35, 1.6, SEA_LEVEL_DENSITY_KG_M3);
}

export function createThermalEnvironmentState(
  config?: Partial<ThermalEnvironmentConfig>,
): ThermalEnvironmentState {
  const ambientTempC = clampFinite(config?.ambientTempC ?? 22, -35, 55, 22);
  const ambientTempK = ambientTempC + 273.15;
  const altitudeM = clampFinite(config?.altitudeM ?? 0, -500, 6000, 0);
  const ambientPressurePa = computeIsaAirPressurePa(altitudeM);
  const airDensityKgM3 = computeAirDensityKgM3(ambientTempK, ambientPressurePa);
  return {
    ambientTempC,
    ambientTempK,
    altitudeM,
    ambientPressurePa,
    airDensityKgM3,
    airDensityRatio: airDensityKgM3 / SEA_LEVEL_DENSITY_KG_M3,
    humidity: clampFinite(config?.humidity ?? 0.45, 0, 1, 0.45),
    isWetSurface: false,
    wetCoolingMultiplier: 1.0,
    ramAirflowMS: 0,
    fanAirflowMS: 0,
    radiatorAirflowMS: 0,
    engineBayAirflowMS: 0,
  };
}

/**
 * Updates the shared ThermalEnvironmentState in-place (zero allocations).
 */
export function updateThermalEnvironmentInto(
  out: ThermalEnvironmentState,
  ambientTempC: number,
  altitudeM: number,
  vehicleSpeedMS: number,
  fanActive: boolean,
  radiatorObstruction: number,
  roadCoolingScale: number,
  windSpeedMS = 0,
): void {
  const tC = clampFinite(ambientTempC, -35, 55, 22);
  const tK = tC + 273.15;
  const alt = clampFinite(altitudeM, -500, 6000, 0);
  const pPa = computeIsaAirPressurePa(alt);
  const rho = computeAirDensityKgM3(tK, pPa);

  const speedAbs = Math.max(0, sanitizeFinite(vehicleSpeedMS, 0));
  const ramMS = speedAbs + Math.max(0, sanitizeFinite(windSpeedMS, 0));
  const fanMS = fanActive ? 5.8 : 0;
  const openFraction = clampFinite(1 - radiatorObstruction, 0.1, 1.0, 1.0);
  // Fan and ram combine sub-additively (approx. velocity-head superposition)
  const radAirMS = Math.hypot(ramMS * 0.85, fanMS) * openFraction;
  const bayAirMS = Math.max(0.35, ramMS * 0.28 + fanMS * 0.35);

  const roadScale = clampFinite(roadCoolingScale, 0.5, 2.5, 1.0);
  const isWet = roadScale > 1.2;

  out.ambientTempC = tC;
  out.ambientTempK = tK;
  out.altitudeM = alt;
  out.ambientPressurePa = pPa;
  out.airDensityKgM3 = rho;
  out.airDensityRatio = rho / SEA_LEVEL_DENSITY_KG_M3;
  out.isWetSurface = isWet;
  out.wetCoolingMultiplier = isWet ? Math.min(1.45, 0.8 + roadScale * 0.35) : 1.0;
  out.ramAirflowMS = ramMS;
  out.fanAirflowMS = fanMS;
  out.radiatorAirflowMS = radAirMS;
  out.engineBayAirflowMS = bayAirMS;
}
