import type { PumpingLossResult } from './FrictionTypes';

/**
 * Gas-exchange pumping loss (PMEP) model.
 *
 * Sign convention: positive pmepPa represents net pumping WORK LOSS over the intake/exhaust strokes:
 *   PMEP ≈ (P_exhaust - P_intake_manifold) + high-flow gas-exchange restriction term
 *
 * Note: Under high boost where P_intake > P_exhaust, intake pressure helps push the piston down,
 * though net pumping loss rarely drops below a small positive/near-zero value in real engines due
 * to valve curtain flow losses. We floor net loss at 0 Pa here to avoid fabricating free power
 * from unmodeled scavenging pressure waves.
 */
export function calculatePumpingLoss(params: {
  rpm: number;
  ambientPressurePa: number;
  manifoldPressurePa: number;
  exhaustBackpressurePa: number;
  meanPistonSpeedMS: number;
  isRotary: boolean;
  valvesPerCylinder: number;
}): PumpingLossResult {
  const {
    rpm,
    ambientPressurePa,
    manifoldPressurePa,
    exhaustBackpressurePa,
    meanPistonSpeedMS,
    isRotary,
    valvesPerCylinder,
  } = params;

  if (!Number.isFinite(rpm) || rpm < 0) {
    throw new RangeError(`rpm must be finite and non-negative (got ${rpm}).`);
  }
  if (rpm === 0) {
    return {
      pmepPa: 0,
      intakeThrottleLossPa: 0,
      exhaustBackpressureLossPa: 0,
      confidence: 'ESTIMATED_MODEL',
      assumptions: ['Zero speed yields zero gas-exchange pumping loss.'],
    };
  }

  // Throttle depression across the intake manifold relative to ambient
  const intakeThrottleLossPa = Math.max(0, ambientPressurePa - manifoldPressurePa);

  // Net pressure difference opposing the exhaust stroke relative to intake pressure
  const deltaPExhaustVsIntakePa = exhaustBackpressurePa - manifoldPressurePa;

  // Dynamic valve/port restriction loss scales roughly with flow velocity squared (~Up² or RPM²)
  const kRpm = rpm / 1000;
  const valveAreaFactor = isRotary ? 0.9 : Math.max(0.75, Math.min(1.35, 4 / Math.max(2, valvesPerCylinder)));
  const dynamicPortLossPa = isRotary
    ? 680 * kRpm * kRpm
    : 135 * meanPistonSpeedMS * meanPistonSpeedMS * valveAreaFactor;

  // Exhaust backpressure contribution (weighted strictly once — never repeated in FMEP)
  const exhaustBackpressureLossPa = Math.max(0, exhaustBackpressurePa - ambientPressurePa) + dynamicPortLossPa;

  // Combined net PMEP: positive = loss
  const rawNetPmepPa = Math.max(0, deltaPExhaustVsIntakePa) + dynamicPortLossPa;

  return {
    pmepPa: rawNetPmepPa,
    intakeThrottleLossPa,
    exhaustBackpressureLossPa,
    confidence: 'ESTIMATED_MODEL',
    assumptions: [
      'PMEP is positive for pumping loss and separated from mechanical FMEP.',
      'Net pumping credit under P_intake > P_exhaust is floored at 0 Pa (no unmodeled wave scavenging).',
    ],
  };
}
