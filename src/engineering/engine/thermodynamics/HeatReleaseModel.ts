import type { FuelDefinition } from './ThermodynamicTypes';

/**
 * Simplified Wiebe-inspired burn-quality factor capturing:
 * - Spark timing offset relative to approximate MBT advance.
 * - Equivalence ratio (rich power margin vs. lean efficiency/misfire roll-off).
 * - Fuel flame-speed scaling.
 *
 * Explicitly an ESTIMATED_MODEL (not 3D combustion CFD).
 */
export function evaluateBurnQualityFactor(params: {
  fuel: FuelDefinition;
  rpm: number;
  sparkAdvanceDeg: number;
  equivalenceRatio: number;
  compressionRatio: number;
}): { factor: number; estimatedMbtDeg: number } {
  const { fuel, rpm, sparkAdvanceDeg, equivalenceRatio, compressionRatio } = params;

  if (fuel.category === 'diesel') {
    // Compression-ignition engines do not use spark advance MBT
    const phiFactor =
      equivalenceRatio <= 0.85
        ? 1.0
        : Math.max(0.65, 1.0 - (equivalenceRatio - 0.85) * 0.65);
    return { factor: phiFactor, estimatedMbtDeg: 0 };
  }

  // Approximate MBT advance climbs with RPM and drops slightly with higher CR/flame speed
  const estimatedMbtDeg = Math.min(
    40,
    Math.max(12, (16 + rpm * 0.0024) / fuel.flameSpeedFactor - (compressionRatio - 10) * 0.8),
  );
  // Treat baseSparkAdvanceDeg as base idle timing (nominal ~14 deg) augmented by dynamic ECU RPM advance
  const ecuRpmAdvanceDeg = Math.max(0, Math.min(18, (rpm - 800) * 0.003));
  const effectiveAdvanceDeg = sparkAdvanceDeg + ecuRpmAdvanceDeg;
  const timingDelta = effectiveAdvanceDeg - estimatedMbtDeg;
  // Gentle parabolic drop around MBT (roughly -0.04% per deg² near peak)
  const timingFactor = Math.max(0.68, 1.0 - Math.min(0.32, timingDelta * timingDelta * 0.00055));

  // Equivalence ratio effect on indicated work: slight rich peak around φ = 1.08–1.15
  let afrFactor = 1.0;
  if (equivalenceRatio < 1.0) {
    // Lean misfire rolloff below φ = 0.85
    afrFactor =
      equivalenceRatio < 0.85
        ? Math.max(0.45, 0.94 - (0.85 - equivalenceRatio) * 1.9)
        : 0.94 + (equivalenceRatio - 0.85) * 0.4;
  } else if (equivalenceRatio <= 1.22) {
    afrFactor = 1.0 + Math.sin(((equivalenceRatio - 1.0) / 0.22) * (Math.PI / 2)) * 0.035;
  } else {
    afrFactor = Math.max(0.75, 1.035 - (equivalenceRatio - 1.22) * 0.55);
  }

  return {
    factor: Math.min(1.04, Math.max(0.4, timingFactor * afrFactor)),
    estimatedMbtDeg,
  };
}
