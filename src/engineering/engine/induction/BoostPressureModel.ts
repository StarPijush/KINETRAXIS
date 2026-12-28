import { calculateAirDensity, calculateAirMassFlow } from '../thermodynamics/AirflowModel';
import { computeCompressionGeometry } from '../thermodynamics/CompressionModel';
import type { EngineBlueprint } from '../thermodynamics/ThermodynamicTypes';
import { buildEstimatedVeMap, evaluateEffectiveVe } from '../thermodynamics/VolumetricEfficiency';
import { evaluateIntercooler } from './IntercoolerModel';
import { evaluateSupercharger } from './SuperchargerModel';
import { evaluateTurbocharger } from './TurbochargerModel';
import type { InductionPointResult } from './InductionTypes';

/**
 * Unified forced-induction solver computing intake manifold pressure, intake air temperature,
 * exhaust backpressure, and parasitic belt power draw for all 5 induction configurations.
 *
 * Uses one fixed-point estimate pass for air mass flow so compressor maps and supercharger
 * parasitic power track actual boost density consistently without circular coupling.
 */
export function evaluateInduction(params: {
  blueprint: EngineBlueprint;
  rpm: number;
  throttle: number;
}): InductionPointResult {
  const { blueprint, rpm, throttle } = params;
  const { induction, ambientPressurePa, ambientTemperatureK, exhaustBackpressureBasePa } = blueprint;

  const geom = computeCompressionGeometry(blueprint);
  const veMap = blueprint.veMap ?? buildEstimatedVeMap(blueprint);
  const maxMapRpm = veMap.points[veMap.points.length - 1].rpm;
  const veEst = evaluateEffectiveVe(veMap, Math.min(maxMapRpm, Math.max(0, rpm)), throttle).ve;

  // Throttle plate absolute pressure curve for NA / part-load throttling
  // At idle/closed throttle, manifold vacuum sits near ~30-35 kPa absolute.
  const throttleCurve = Math.pow(Math.max(0, Math.min(1, throttle)), 0.72);
  const closedThrottleAbsPa = Math.min(ambientPressurePa * 0.34, 34_000);

  const baseExhaustPa =
    ambientPressurePa +
    Math.max(0, exhaustBackpressureBasePa) * Math.pow(rpm / Math.max(1000, blueprint.redlineRpm), 1.6);

  if (induction.type === 'naturally-aspirated' || rpm === 0) {
    const manifoldPressurePa =
      rpm === 0
        ? ambientPressurePa
        : closedThrottleAbsPa + (ambientPressurePa - closedThrottleAbsPa) * throttleCurve;

    return {
      type: induction.type,
      ambientPressurePa,
      ambientTemperatureK,
      compressorOutletPressurePa: ambientPressurePa,
      compressorOutletTempK: ambientTemperatureK,
      intercoolerOutletTempK: ambientTemperatureK,
      intercoolerPressureDropPa: 0,
      preThrottleBoostPa: 0,
      manifoldPressurePa,
      intakeTemperatureK: ambientTemperatureK,
      addedExhaustBackpressurePa: 0,
      totalExhaustBackpressurePa: baseExhaustPa,
      parasiticPowerWatts: 0,
      pressureRatio: 1,
      compressorStatus: null,
      confidence: 'ESTIMATED_MODEL',
      warnings: [],
    };
  }

  // Rough first-pass air mass flow estimate for compressor map & SC parasitic load
  const approxDensity = calculateAirDensity(
    ambientPressurePa + Math.max(0, induction.targetBoostPa) * 0.55 * throttle,
    ambientTemperatureK + 20,
  );
  const estimatedMassFlowKgS = calculateAirMassFlow({
    totalDisplacementM3: geom.totalDisplacementM3,
    airDensityKgM3: approxDensity,
    volumetricEfficiency: veEst,
    rpm,
    isRotary: blueprint.isRotary,
  });

  const warnings: string[] = [];
  let preThrottleBoostPa = 0;
  let compOutletTempK = ambientTemperatureK;
  let addedExhaustBackpressurePa = 0;
  let parasiticPowerWatts = 0;
  let compressorStatus = null;

  if (induction.type === 'single-turbo' || induction.type === 'twin-turbo') {
    const turbo = evaluateTurbocharger({
      isTwin: induction.type === 'twin-turbo',
      rpm,
      redlineRpm: blueprint.redlineRpm,
      throttle,
      displacementM3: geom.totalDisplacementM3,
      targetBoostPa: induction.targetBoostPa,
      wastegateLimitPa: induction.wastegateLimitPa,
      ambientPressurePa,
      ambientTempK: ambientTemperatureK,
      compressorEfficiency: induction.compressorEfficiency,
      turbineEfficiency: induction.turbineEfficiency,
      estimatedMassFlowKgS,
      compressorMapId: induction.compressorMapId,
    });
    preThrottleBoostPa = turbo.boostPa;
    compOutletTempK = turbo.compressorOutletTempK;
    addedExhaustBackpressurePa = turbo.addedExhaustBackpressurePa;
    compressorStatus = turbo.compressorStatus;
    warnings.push(...turbo.compressorStatus.warnings);
  } else if (induction.type === 'supercharged') {
    const sc = evaluateSupercharger({
      rpm,
      redlineRpm: blueprint.redlineRpm,
      throttle,
      targetBoostPa: induction.targetBoostPa,
      wastegateLimitPa: induction.wastegateLimitPa,
      ambientPressurePa,
      ambientTempK: ambientTemperatureK,
      compressorEfficiency: induction.compressorEfficiency,
      estimatedMassFlowKgS,
    });
    preThrottleBoostPa = sc.boostPa;
    compOutletTempK = sc.compressorOutletTempK;
    parasiticPowerWatts = sc.parasiticPowerWatts;
  } else if (induction.type === 'twincharged') {
    // Low-end supercharger feeds mid/top-end turbocharger with combined cap at wastegateLimitPa
    const scShareBoost = Math.min(induction.targetBoostPa * 0.48, induction.wastegateLimitPa * 0.6);
    const sc = evaluateSupercharger({
      rpm,
      redlineRpm: blueprint.redlineRpm,
      throttle,
      targetBoostPa: scShareBoost,
      wastegateLimitPa: induction.wastegateLimitPa,
      ambientPressurePa,
      ambientTempK: ambientTemperatureK,
      compressorEfficiency: Math.min(0.72, induction.compressorEfficiency),
      estimatedMassFlowKgS,
    });
    const turbo = evaluateTurbocharger({
      isTwin: false,
      rpm,
      redlineRpm: blueprint.redlineRpm,
      throttle,
      displacementM3: geom.totalDisplacementM3,
      targetBoostPa: induction.targetBoostPa,
      wastegateLimitPa: induction.wastegateLimitPa,
      ambientPressurePa,
      ambientTempK: ambientTemperatureK,
      compressorEfficiency: induction.compressorEfficiency,
      turbineEfficiency: induction.turbineEfficiency,
      estimatedMassFlowKgS,
      compressorMapId: induction.compressorMapId,
    });
    preThrottleBoostPa = Math.min(
      induction.wastegateLimitPa,
      Math.max(sc.boostPa, turbo.boostPa) + Math.min(sc.boostPa, turbo.boostPa) * 0.2,
    );
    compOutletTempK = Math.max(sc.compressorOutletTempK, turbo.compressorOutletTempK);
    addedExhaustBackpressurePa = turbo.addedExhaustBackpressurePa;
    parasiticPowerWatts = sc.parasiticPowerWatts * 0.7;
    compressorStatus = turbo.compressorStatus;
    warnings.push(...turbo.compressorStatus.warnings);
  }

  const compressorOutletPressurePa = ambientPressurePa + preThrottleBoostPa;
  const flowRatio = rpm / Math.max(1000, blueprint.redlineRpm);
  const ic = evaluateIntercooler({
    inletTempK: compOutletTempK,
    inletPressurePa: compressorOutletPressurePa,
    ambientTempK: ambientTemperatureK,
    effectiveness: induction.intercoolerEffectiveness,
    pressureDropPa: induction.intercoolerPressureDropPa,
    massFlowRatio: flowRatio,
  });

  const manifoldPressurePa =
    closedThrottleAbsPa + (ic.outletPressurePa - closedThrottleAbsPa) * throttleCurve;

  return {
    type: induction.type,
    ambientPressurePa,
    ambientTemperatureK,
    compressorOutletPressurePa,
    compressorOutletTempK: compOutletTempK,
    intercoolerOutletTempK: ic.outletTempK,
    intercoolerPressureDropPa: ic.pressureDropPa,
    preThrottleBoostPa: Math.max(0, ic.outletPressurePa - ambientPressurePa),
    manifoldPressurePa,
    intakeTemperatureK: ic.outletTempK,
    addedExhaustBackpressurePa,
    totalExhaustBackpressurePa: baseExhaustPa + addedExhaustBackpressurePa,
    parasiticPowerWatts,
    pressureRatio: compressorOutletPressurePa / ambientPressurePa,
    compressorStatus,
    confidence: compressorStatus ? 'ESTIMATED_APPROXIMATE' : 'ESTIMATED_MODEL',
    warnings,
  };
}
