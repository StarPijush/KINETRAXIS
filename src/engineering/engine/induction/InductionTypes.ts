import type { ModelConfidence } from '../thermodynamics/ThermodynamicTypes';

export type InductionType =
  | 'naturally-aspirated'
  | 'single-turbo'
  | 'twin-turbo'
  | 'supercharged'
  | 'twincharged';

export interface CompressorEnvelopeStatus {
  mapId: string;
  pressureRatio: number;
  correctedMassFlowKgS: number;
  compressorEfficiency: number;
  inSurgeRegion: boolean;
  inChokeRegion: boolean;
  overspeedRisk: boolean;
  confidence: ModelConfidence;
  warnings: string[];
}

export interface InductionPointResult {
  type: InductionType;
  ambientPressurePa: number;
  ambientTemperatureK: number;
  compressorOutletPressurePa: number;
  compressorOutletTempK: number;
  intercoolerOutletTempK: number;
  intercoolerPressureDropPa: number;
  /** Gauge boost pressure upstream of throttle plate (Pa). */
  preThrottleBoostPa: number;
  /** Absolute pressure downstream of throttle plate inside intake manifold (Pa). */
  manifoldPressurePa: number;
  /** Absolute intake air temperature entering runners prior to fuel charge cooling (K). */
  intakeTemperatureK: number;
  /** Gauge exhaust backpressure added on top of base exhaust system pressure (Pa). */
  addedExhaustBackpressurePa: number;
  /** Total absolute exhaust backpressure seen by exhaust ports (Pa). */
  totalExhaustBackpressurePa: number;
  /** Parasitic crankshaft power consumed by belt-driven supercharger (W). */
  parasiticPowerWatts: number;
  pressureRatio: number;
  compressorStatus: CompressorEnvelopeStatus | null;
  confidence: ModelConfidence;
  warnings: string[];
}
