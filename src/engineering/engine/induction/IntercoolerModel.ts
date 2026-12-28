/**
 * Charge-air intercooler steady-state heat-exchanger model:
 *   T_out = T_in - ε × (T_in - T_ambient)
 *   P_out = P_in - ΔP_intercooler
 *
 * Units: K, Pa.
 */
export interface IntercoolerResult {
  outletTempK: number;
  outletPressurePa: number;
  pressureDropPa: number;
  heatRejectedK: number;
}

export function evaluateIntercooler(params: {
  inletTempK: number;
  inletPressurePa: number;
  ambientTempK: number;
  effectiveness: number; // 0..0.95
  pressureDropPa: number;
  massFlowRatio: number; // 0..1+ scaling pressure drop with flow squared
}): IntercoolerResult {
  const {
    inletTempK,
    inletPressurePa,
    ambientTempK,
    effectiveness,
    pressureDropPa,
    massFlowRatio,
  } = params;

  const eff = Math.max(0, Math.min(0.95, effectiveness));
  const deltaT = Math.max(0, inletTempK - ambientTempK);
  const heatRejectedK = eff * deltaT;
  const outletTempK = inletTempK - heatRejectedK;

  const scaledDrop = Math.max(0, pressureDropPa) * Math.max(0, Math.min(2.2, massFlowRatio * massFlowRatio));
  const outletPressurePa = Math.max(10_000, inletPressurePa - scaledDrop);

  return {
    outletTempK,
    outletPressurePa,
    pressureDropPa: Math.min(scaledDrop, inletPressurePa - outletPressurePa),
    heatRejectedK,
  };
}
