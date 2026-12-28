import { evaluateCompressorEnvelope } from './CompressorMap';
import type { CompressorEnvelopeStatus } from './InductionTypes';

export const GAMMA_AIR = 1.4;

export interface TurbochargerResult {
  boostPa: number;
  pressureRatio: number;
  compressorOutletPressurePa: number;
  compressorOutletTempK: number;
  addedExhaustBackpressurePa: number;
  compressorStatus: CompressorEnvelopeStatus;
}

/**
 * Steady-state turbocharger model using isentropic compression temperature rise:
 *   T2 = T1 × [ 1 + (PR^((γ-1)/γ) - 1) / η_c ]
 *
 * Includes smooth spool curve by RPM/load, wastegate cap, and turbine backpressure.
 */
export function evaluateTurbocharger(params: {
  isTwin: boolean;
  rpm: number;
  redlineRpm: number;
  throttle: number;
  displacementM3: number;
  targetBoostPa: number;
  wastegateLimitPa: number;
  ambientPressurePa: number;
  ambientTempK: number;
  compressorEfficiency: number;
  turbineEfficiency: number;
  estimatedMassFlowKgS: number;
  compressorMapId?: string;
}): TurbochargerResult {
  const {
    isTwin,
    rpm,
    redlineRpm,
    throttle,
    displacementM3,
    targetBoostPa,
    wastegateLimitPa,
    ambientPressurePa,
    ambientTempK,
    compressorEfficiency,
    turbineEfficiency,
    estimatedMassFlowKgS,
    compressorMapId,
  } = params;

  const maxBoost = Math.max(0, Math.min(targetBoostPa, wastegateLimitPa));

  // Spool threshold ratio relative to redline (twin turbos typically respond slightly earlier per bank)
  const spoolStartFrac = isTwin ? 0.2 : 0.24;
  const fullSpoolFrac = isTwin ? 0.38 : 0.44;
  const rpmFrac = redlineRpm > 0 ? rpm / redlineRpm : 0;

  let spoolFraction = 0;
  if (rpmFrac > spoolStartFrac && maxBoost > 0) {
    const x = Math.min(1, (rpmFrac - spoolStartFrac) / Math.max(0.05, fullSpoolFrac - spoolStartFrac));
    spoolFraction = x * x * (3 - 2 * x); // smoothstep
  }

  // Throttle limits exhaust enthalpy driving turbine at part load
  const loadFactor = Math.pow(Math.max(0, Math.min(1, throttle)), 1.35);
  const boostPa = maxBoost * spoolFraction * loadFactor;

  const compressorOutletPressurePa = ambientPressurePa + boostPa;
  const pressureRatio = compressorOutletPressurePa / ambientPressurePa;

  const compressorStatus = evaluateCompressorEnvelope({
    mapId: compressorMapId,
    displacementM3,
    isTwin,
    pressureRatio,
    massFlowKgS: estimatedMassFlowKgS,
    baseEfficiency: compressorEfficiency,
    ambientTempK,
    ambientPressurePa,
  });

  const etaC = Math.max(0.35, Math.min(0.88, compressorStatus.compressorEfficiency));
  const exponent = (GAMMA_AIR - 1) / GAMMA_AIR;
  const isentropicRise = Math.pow(pressureRatio, exponent) - 1;
  const compressorOutletTempK = ambientTempK * (1 + isentropicRise / etaC);

  // Turbine exhaust backpressure scales with boost work required divided by turbine efficiency
  const etaT = Math.max(0.35, Math.min(0.85, turbineEfficiency));
  const addedExhaustBackpressurePa = boostPa > 0 ? (boostPa * 0.72) / etaT : 0;

  return {
    boostPa,
    pressureRatio,
    compressorOutletPressurePa,
    compressorOutletTempK,
    addedExhaustBackpressurePa,
    compressorStatus,
  };
}
