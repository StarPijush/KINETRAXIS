import type { CompressorEnvelopeStatus } from './InductionTypes';

export interface ReferenceCompressorMap {
  id: string;
  label: string;
  minFlowKgS: number;
  maxFlowKgS: number;
  surgePrAtMaxFlow: number;
  maxPressureRatio: number;
  peakEfficiency: number;
  peakEfficiencyPr: number;
  peakEfficiencyFlowRatio: number; // 0..1 between min & max flow
  note: string;
}

/**
 * Generic reference compressor maps for envelope checking only.
 * Explicitly labeled ESTIMATED_APPROXIMATE — not manufacturer-verified Garrett/BorgWarner maps.
 */
export const REFERENCE_COMPRESSOR_MAPS: Record<string, ReferenceCompressorMap> = {
  generic_small_turbo: {
    id: 'generic_small_turbo',
    label: 'Generic Compact Turbo (approx. 1.0–2.2 L)',
    minFlowKgS: 0.025,
    maxFlowKgS: 0.24,
    surgePrAtMaxFlow: 3.1,
    maxPressureRatio: 3.0,
    peakEfficiency: 0.75,
    peakEfficiencyPr: 1.9,
    peakEfficiencyFlowRatio: 0.48,
    note: 'Generic approximate envelope; verify against real hardware map before physical build.',
  },
  generic_medium_turbo: {
    id: 'generic_medium_turbo',
    label: 'Generic Mid-Frame Turbo (approx. 2.0–4.0 L)',
    minFlowKgS: 0.04,
    maxFlowKgS: 0.42,
    surgePrAtMaxFlow: 3.4,
    maxPressureRatio: 3.3,
    peakEfficiency: 0.77,
    peakEfficiencyPr: 2.1,
    peakEfficiencyFlowRatio: 0.5,
    note: 'Generic approximate envelope; verify against real hardware map before physical build.',
  },
  generic_large_turbo: {
    id: 'generic_large_turbo',
    label: 'Generic Large-Frame Turbo (approx. 3.5–8.0 L)',
    minFlowKgS: 0.07,
    maxFlowKgS: 0.72,
    surgePrAtMaxFlow: 3.6,
    maxPressureRatio: 3.6,
    peakEfficiency: 0.78,
    peakEfficiencyPr: 2.25,
    peakEfficiencyFlowRatio: 0.52,
    note: 'Generic approximate envelope; verify against real hardware map before physical build.',
  },
};

export function selectDefaultCompressorMapId(displacementM3: number, isTwin: boolean): string {
  const effectiveDispL = (displacementM3 * 1000) / (isTwin ? 2 : 1);
  if (effectiveDispL <= 1.8) return 'generic_small_turbo';
  if (effectiveDispL <= 3.6) return 'generic_medium_turbo';
  return 'generic_large_turbo';
}

export function evaluateCompressorEnvelope(params: {
  mapId?: string;
  displacementM3: number;
  isTwin: boolean;
  pressureRatio: number;
  massFlowKgS: number;
  baseEfficiency: number;
  ambientTempK: number;
  ambientPressurePa: number;
}): CompressorEnvelopeStatus {
  const resolvedId = params.mapId && REFERENCE_COMPRESSOR_MAPS[params.mapId]
    ? params.mapId
    : selectDefaultCompressorMapId(params.displacementM3, params.isTwin);
  const map = REFERENCE_COMPRESSOR_MAPS[resolvedId];

  // Standard SAE J1349-style corrected flow (T_ref=298.15 K, P_ref=101325 Pa)
  const tempFactor = Math.sqrt(Math.max(200, params.ambientTempK) / 298.15);
  const pressFactor = Math.max(40_000, params.ambientPressurePa) / 101_325;
  const perTurboFlow = params.massFlowKgS / (params.isTwin ? 2 : 1);
  const correctedMassFlowKgS = (perTurboFlow * tempFactor) / pressFactor;

  const warnings: string[] = [];
  const pr = Math.max(1.0, params.pressureRatio);

  // Simple linear surge line approximation starting near (minFlow, 1.35) rising to (0.45*maxFlow, maxPR)
  const surgePrLimit = 1.25 + ((correctedMassFlowKgS - map.minFlowKgS) / Math.max(0.01, map.maxFlowKgS * 0.42)) * (map.maxPressureRatio - 1.25);
  const inSurgeRegion = pr > 1.2 && correctedMassFlowKgS > 0.01 && pr > Math.max(1.3, surgePrLimit);
  const inChokeRegion = correctedMassFlowKgS > map.maxFlowKgS;
  const overspeedRisk = pr > map.maxPressureRatio;

  if (inSurgeRegion) {
    warnings.push(`Compressor surge risk (PR ${pr.toFixed(2)} at ${correctedMassFlowKgS.toFixed(3)} kg/s corrected).`);
  }
  if (inChokeRegion) {
    warnings.push(`Compressor choke region (${correctedMassFlowKgS.toFixed(3)} > ${map.maxFlowKgS.toFixed(2)} kg/s max).`);
  }
  if (overspeedRisk) {
    warnings.push(`Compressor overspeed risk (PR ${pr.toFixed(2)} > ${map.maxPressureRatio.toFixed(2)} map limit).`);
  }

  // Smooth efficiency island falloff around peak
  const flowSpan = Math.max(0.01, map.maxFlowKgS - map.minFlowKgS);
  const flowRatio = Math.max(0, Math.min(1.3, (correctedMassFlowKgS - map.minFlowKgS) / flowSpan));
  const flowPenalty = Math.pow(flowRatio - map.peakEfficiencyFlowRatio, 2) * 0.35;
  const prPenalty = Math.pow((pr - map.peakEfficiencyPr) / 1.4, 2) * 0.14;
  const mapEfficiency = Math.max(0.45, Math.min(0.84, Math.min(params.baseEfficiency, map.peakEfficiency) - flowPenalty - prPenalty));

  return {
    mapId: map.id,
    pressureRatio: pr,
    correctedMassFlowKgS,
    compressorEfficiency: mapEfficiency,
    inSurgeRegion,
    inChokeRegion,
    overspeedRisk,
    confidence: 'ESTIMATED_APPROXIMATE',
    warnings,
  };
}
