/**
 * Phase 6.3 Simulation-Driven Thermal Visual Effects Foundation.
 *
 * Pure TypeScript — strictly free of React and Babylon.js imports.
 * One-way boundary: physics computes normalized [0..1] intensities here;
 * rendering may read them (and gate them by quality tier) without ever
 * feeding back into simulation physics.
 */

import { clampFinite } from '../core/SimulationTypes';

export interface ThermalVisualEffectsState {
  /** Per-corner brake disc thermal incandescence intensity [0..1] (onset ~450 °C). */
  brakeDiscGlow: [number, number, number, number];
  /** Under-hood heat shimmer intensity [0..1]. */
  engineHeatHaze: number;
  /** Radiator steam plume intensity [0..1] (boiling or hot coolant leak only). */
  radiatorSteam: number;
  /** Exhaust heat shimmer intensity [0..1]. */
  exhaustHeat: number;
  /** Per-corner tyre slip smoke intensity [0..1]. */
  tyreSmoke: [number, number, number, number];
}

export function createInitialThermalVfxState(): ThermalVisualEffectsState {
  return {
    brakeDiscGlow: [0, 0, 0, 0],
    engineHeatHaze: 0,
    radiatorSteam: 0,
    exhaustHeat: 0,
    tyreSmoke: [0, 0, 0, 0],
  };
}

export interface ThermalVfxUpdateInput {
  readonly brakeDiscTempC: readonly [number, number, number, number];
  readonly coolantTempC: number;
  readonly coolantBoiling: boolean;
  readonly coolantLeakRateLPerS: number;
  readonly engineBlockTempC: number;
  readonly exhaustTempC: number;
  readonly ambientTempC: number;
  readonly vehicleSpeedMS: number;
  readonly tyreTreadTempC: readonly [number, number, number, number];
  readonly tyreSlipPowerW: readonly [number, number, number, number];
}

/**
 * Updates ThermalVisualEffectsState in-place (zero allocations).
 */
export function updateThermalVfxInto(
  out: ThermalVisualEffectsState,
  input: ThermalVfxUpdateInput,
): void {
  const speedAbs = Math.max(0, input.vehicleSpeedMS);

  // Blackbody glow onset ~450 °C -> bright cherry-orange ~850 °C
  for (let i = 0; i < 4; i += 1) {
    out.brakeDiscGlow[i] = clampFinite((input.brakeDiscTempC[i] - 450) / 400, 0, 1, 0);
  }

  // Heat haze rises with hot engine block above ambient and fades at higher airspeeds
  const bayDeltaC = Math.max(0, input.engineBlockTempC - input.ambientTempC - 35);
  const lowSpeedFactor = 1 / (1 + speedAbs * 0.14);
  out.engineHeatHaze = clampFinite((bayDeltaC / 80) * lowSpeedFactor, 0, 1, 0);

  // Radiator steam ONLY when coolant is genuinely boiling or leaking hot coolant
  const hotEnoughToSteam = input.coolantTempC >= 92;
  const leakSteam =
    hotEnoughToSteam && input.coolantLeakRateLPerS > 1e-5
      ? clampFinite(input.coolantLeakRateLPerS / 0.015, 0, 0.85, 0)
      : 0;
  const boilSteam = input.coolantBoiling
    ? clampFinite(0.45 + (input.coolantTempC - 108) / 30, 0.45, 1, 0)
    : 0;
  out.radiatorSteam = Math.max(leakSteam, boilSteam);

  // Exhaust thermal plume scaled from EGT above ambient
  out.exhaustHeat = clampFinite((input.exhaustTempC - input.ambientTempC - 150) / 550, 0, 1, 0);

  // Tyre smoke requires BOTH substantial contact-patch slip power AND hot tread rubber
  for (let i = 0; i < 4; i += 1) {
    const tempFactor = clampFinite((input.tyreTreadTempC[i] - 78) / 70, 0, 1, 0);
    const slipFactor = clampFinite((input.tyreSlipPowerW[i] - 1200) / 9000, 0, 1, 0);
    out.tyreSmoke[i] = clampFinite(tempFactor * slipFactor, 0, 1, 0);
  }
}
