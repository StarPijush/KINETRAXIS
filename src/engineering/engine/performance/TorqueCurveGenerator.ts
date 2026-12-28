import type { EngineBlueprint } from '../thermodynamics/ThermodynamicTypes';
import { evaluateEngineOperatingPoint } from './EngineOperatingPoint';
import type { TorqueCurveSample, TorqueCurveSummary } from './PerformanceTypes';

/**
 * Generates a deterministic steady-state torque curve from idle up to over-rev limit.
 * Strictly honors T = BMEP × Vd / cycleFactor and P = T × ω at every point.
 */
export function generateTorqueCurve(
  blueprint: EngineBlueprint,
  options?: {
    throttle?: number;
    stepRpm?: number;
  },
): TorqueCurveSummary {
  const throttle = options?.throttle ?? 1.0;
  const stepRpm = options?.stepRpm ?? 250;

  if (!Number.isFinite(stepRpm) || stepRpm <= 0) {
    throw new RangeError(`stepRpm must be finite and positive (got ${stepRpm}).`);
  }

  const rpmSet = new Set<number>();
  const startRpm = Math.max(250, Math.round(blueprint.idleRpm));
  const endRpm = Math.max(blueprint.redlineRpm, blueprint.overRevLimitRpm);

  rpmSet.add(startRpm);
  for (let r = Math.ceil(startRpm / stepRpm) * stepRpm; r < blueprint.redlineRpm; r += stepRpm) {
    if (r > startRpm) rpmSet.add(r);
  }
  rpmSet.add(blueprint.redlineRpm);
  if (endRpm > blueprint.redlineRpm) {
    rpmSet.add(endRpm);
  }

  const sortedRpms = Array.from(rpmSet).sort((a, b) => a - b);
  const samples: TorqueCurveSample[] = sortedRpms.map((rpm) => {
    const pt = evaluateEngineOperatingPoint(blueprint, rpm, throttle);
    return {
      rpm,
      throttle,
      indicatedTorqueNm: pt.indicatedTorqueNm,
      frictionTorqueNm: pt.frictionTorqueNm,
      pumpingTorqueNm: pt.pumpingTorqueNm,
      parasiticTorqueNm: pt.parasiticTorqueNm,
      brakeTorqueNm: pt.brakeTorqueNm,
      brakePowerWatts: pt.brakePowerWatts,
      imepPa: pt.imepPa,
      fmepPa: pt.fmepPa,
      pmepPa: pt.pmepPa,
      bmepPa: pt.bmepPa,
      volumetricEfficiency: pt.volumetricEfficiency,
      boostGaugePa: pt.boostGaugePa,
      intakeTemperatureK: pt.intakeTemperatureK,
      fuelMassFlowKgS: pt.fuelMassFlowKgS,
      bsfcGKwh: pt.bsfcGKwh,
    };
  });

  // Compute peaks strictly inside [idleRpm, redlineRpm]
  const operatingSamples = samples.filter((s) => s.rpm <= blueprint.redlineRpm);
  let peakTorqueNm = -Infinity;
  let peakTorqueRpm = startRpm;
  let minTorqueNm = Infinity;
  let peakBmepPa = -Infinity;
  let sumTorque = 0;

  for (const s of operatingSamples) {
    if (s.brakeTorqueNm > peakTorqueNm) {
      peakTorqueNm = s.brakeTorqueNm;
      peakTorqueRpm = s.rpm;
    }
    if (s.brakeTorqueNm < minTorqueNm) minTorqueNm = s.brakeTorqueNm;
    if (s.bmepPa > peakBmepPa) peakBmepPa = s.bmepPa;
    sumTorque += s.brakeTorqueNm;
  }

  const averageTorqueNm = operatingSamples.length > 0 ? sumTorque / operatingSamples.length : 0;

  return {
    samples,
    idleRpm: startRpm,
    redlineRpm: blueprint.redlineRpm,
    overRevLimitRpm: endRpm,
    peakTorqueNm,
    peakTorqueRpm,
    averageTorqueNm,
    minTorqueNm,
    peakBmepPa,
  };
}
