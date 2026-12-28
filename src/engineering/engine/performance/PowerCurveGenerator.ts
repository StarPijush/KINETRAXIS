import { calculateAngularVelocityFromRpm } from '../../vehicle/calculations/engineCalculations';
import type { PowerCurveSample, PowerCurveSummary, TorqueCurveSummary } from './PerformanceTypes';

/**
 * Generates the mechanical shaft power curve strictly from P = T × ω.
 */
export function generatePowerCurve(
  torqueCurve: TorqueCurveSummary,
  displacementM3: number,
): PowerCurveSummary {
  const displacementL = Math.max(1e-6, displacementM3 * 1000);

  const samples: PowerCurveSample[] = torqueCurve.samples.map((s) => {
    const omega = calculateAngularVelocityFromRpm(s.rpm);
    const brakePowerWatts = s.brakeTorqueNm * omega;
    return {
      rpm: s.rpm,
      brakePowerWatts,
      brakeTorqueNm: s.brakeTorqueNm,
      specificPowerWPerL: brakePowerWatts / displacementL,
    };
  });

  const operatingSamples = samples.filter((s) => s.rpm <= torqueCurve.redlineRpm);
  let peakPowerWatts = -Infinity;
  let peakPowerRpm = torqueCurve.idleRpm;
  let torqueAtPeakPowerNm = 0;
  let peakIdx = 0;

  for (let i = 0; i < operatingSamples.length; i++) {
    const s = operatingSamples[i];
    if (s.brakePowerWatts > peakPowerWatts) {
      peakPowerWatts = s.brakePowerWatts;
      peakPowerRpm = s.rpm;
      torqueAtPeakPowerNm = s.brakeTorqueNm;
      peakIdx = i;
    }
  }

  const redlineSample = operatingSamples[operatingSamples.length - 1];
  const redlinePowerWatts = redlineSample ? redlineSample.brakePowerWatts : 0;

  // Verify reasonable progression (allow minor noise < 1.5% on turbo spool knees)
  let monotonicRiseToPeakCheck = true;
  for (let i = 1; i <= peakIdx; i++) {
    if (operatingSamples[i].brakePowerWatts + Math.abs(peakPowerWatts) * 0.015 < operatingSamples[i - 1].brakePowerWatts) {
      monotonicRiseToPeakCheck = false;
      break;
    }
  }

  return {
    samples,
    peakPowerWatts,
    peakPowerRpm,
    redlinePowerWatts,
    specificPowerKwPerL: peakPowerWatts / 1000 / displacementL,
    torqueAtPeakPowerNm,
    monotonicRiseToPeakCheck,
  };
}
