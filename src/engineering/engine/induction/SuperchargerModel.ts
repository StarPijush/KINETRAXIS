import { GAMMA_AIR } from './TurbochargerModel';

const CP_AIR_J_KG_K = 1005;

export interface SuperchargerResult {
  boostPa: number;
  pressureRatio: number;
  compressorOutletPressurePa: number;
  compressorOutletTempK: number;
  /** Parasitic crank shaft power drawn to drive the belt supercharger (W). */
  parasiticPowerWatts: number;
}

/**
 * Positive-displacement belt-driven supercharger model:
 * - Boost builds linearly from idle and plateaus at regulated target pressure.
 * - Shaft power draw: P_sc = ṁ_air × cp × (T2 - T1) / η_belt
 */
export function evaluateSupercharger(params: {
  rpm: number;
  redlineRpm: number;
  throttle: number;
  targetBoostPa: number;
  wastegateLimitPa: number;
  ambientPressurePa: number;
  ambientTempK: number;
  compressorEfficiency: number;
  estimatedMassFlowKgS: number;
}): SuperchargerResult {
  const {
    rpm,
    redlineRpm,
    throttle,
    targetBoostPa,
    wastegateLimitPa,
    ambientPressurePa,
    ambientTempK,
    compressorEfficiency,
    estimatedMassFlowKgS,
  } = params;

  const maxBoost = Math.max(0, Math.min(targetBoostPa, wastegateLimitPa));
  const rpmFrac = redlineRpm > 0 ? Math.min(1, rpm / redlineRpm) : 0;

  // PD blowers deliver strong low-end boost from ~12% redline
  const deliveryFrac = rpm > 0 ? Math.min(1, 0.55 + 0.45 * rpmFrac) : 0;
  const boostPa = maxBoost * deliveryFrac * Math.max(0, Math.min(1, throttle));

  const compressorOutletPressurePa = ambientPressurePa + boostPa;
  const pressureRatio = compressorOutletPressurePa / ambientPressurePa;

  const etaC = Math.max(0.35, Math.min(0.82, compressorEfficiency));
  const exponent = (GAMMA_AIR - 1) / GAMMA_AIR;
  const compressorOutletTempK = ambientTempK * (1 + (Math.pow(pressureRatio, exponent) - 1) / etaC);

  // Drive belt mechanical efficiency ~0.94
  const deltaT = Math.max(0, compressorOutletTempK - ambientTempK);
  const parasiticPowerWatts =
    boostPa > 0 ? (Math.max(0, estimatedMassFlowKgS) * CP_AIR_J_KG_K * deltaT) / 0.94 : 0;

  return {
    boostPa,
    pressureRatio,
    compressorOutletPressurePa,
    compressorOutletTempK,
    parasiticPowerWatts,
  };
}
