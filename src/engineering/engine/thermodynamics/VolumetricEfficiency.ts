import type {
  EngineBlueprint,
  ModelConfidence,
  VolumetricEfficiencyMap,
} from './ThermodynamicTypes';

/**
 * Builds an ESTIMATED (never fabricated as measured!) RPM-dependent VE curve
 * informed by architecture, valve count, cam duration, lift, and rotary porting.
 */
export function buildEstimatedVeMap(blueprint: EngineBlueprint): VolumetricEfficiencyMap {
  const redline = Math.max(2000, blueprint.redlineRpm);

  if (blueprint.isRotary) {
    // Peripheral/side-port Wankel engines peak high with softer low-RPM trapping efficiency
    return {
      id: `est_ve_${blueprint.architecture}`,
      label: `Estimated ${blueprint.architecture} Volumetric Efficiency`,
      source: 'estimated',
      points: [
        { rpm: 0, ve: 0.45 },
        { rpm: Math.round(redline * 0.12), ve: 0.62 },
        { rpm: Math.round(redline * 0.28), ve: 0.72 },
        { rpm: Math.round(redline * 0.48), ve: 0.80 },
        { rpm: Math.round(redline * 0.68), ve: 0.86 },
        { rpm: Math.round(redline * 0.82), ve: 0.87 },
        { rpm: Math.round(redline * 0.94), ve: 0.82 },
        { rpm: Math.round(redline * 1.08), ve: 0.71 },
      ],
    };
  }

  // Modest physically defensible adjustments from head/valvetrain breathing capacity
  const valveBonus = blueprint.valvesPerCylinder >= 4 ? 0.05 : -0.02;
  const liftNorm = Math.min(1.2, Math.max(0.75, blueprint.intakeValveLiftM / 0.01));
  const durationNorm = Math.min(1.15, Math.max(0.85, blueprint.intakeDurationDeg / 244));
  // Longer duration shifts peak VE upward while trimming very low RPM trapping
  const lowRpmPenalty = Math.max(-0.08, Math.min(0.04, (1 - durationNorm) * 0.25));
  const peakBonus = Math.min(0.09, Math.max(-0.06, valveBonus + (liftNorm - 1) * 0.14 + (durationNorm - 1) * 0.12));

  const clampedPeakRpmFactor = Math.min(0.86, Math.max(0.58, 0.68 + (durationNorm - 1) * 0.45));

  return {
    id: `est_ve_${blueprint.architecture}`,
    label: `Estimated ${blueprint.architecture} Volumetric Efficiency`,
    source: 'estimated',
    points: [
      { rpm: 0, ve: clampVe(0.52) },
      { rpm: Math.round(redline * 0.12), ve: clampVe(0.68 + lowRpmPenalty) },
      { rpm: Math.round(redline * 0.28), ve: clampVe(0.79 + lowRpmPenalty * 0.6 + valveBonus * 0.4) },
      { rpm: Math.round(redline * 0.46), ve: clampVe(0.86 + peakBonus * 0.75) },
      { rpm: Math.round(redline * clampedPeakRpmFactor), ve: clampVe(0.90 + peakBonus) },
      { rpm: Math.round(redline * Math.min(0.96, clampedPeakRpmFactor + 0.16)), ve: clampVe(0.87 + peakBonus * 0.85) },
      { rpm: Math.round(redline * 1.0), ve: clampVe(0.82 + peakBonus * 0.65) },
      { rpm: Math.round(redline * 1.12), ve: clampVe(0.70 + peakBonus * 0.3) },
    ],
  };
}

function clampVe(v: number): number {
  return Math.min(1.12, Math.max(0.3, v));
}

/**
 * Interpolates a VE map strictly within its defined RPM bounds (no silent extrapolation).
 */
export function interpolateVeMap(
  map: VolumetricEfficiencyMap,
  rpm: number,
): { ve: number; confidence: ModelConfidence } {
  const pts = map.points;
  if (pts.length === 0) {
    throw new RangeError('VE map contains no operating points.');
  }
  const minRpm = pts[0].rpm;
  const maxRpm = pts[pts.length - 1].rpm;
  if (!Number.isFinite(rpm) || rpm < minRpm || rpm > maxRpm) {
    throw new RangeError(
      `RPM ${rpm} is outside validated VE map range [${minRpm}, ${maxRpm}].`,
    );
  }

  let ve = pts[0].ve;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const a = pts[i];
    const b = pts[i + 1];
    if (rpm >= a.rpm && rpm <= b.rpm) {
      const span = b.rpm - a.rpm;
      const t = span > 0 ? (rpm - a.rpm) / span : 0;
      ve = a.ve + (b.ve - a.ve) * t;
      break;
    }
  }

  const confidence: ModelConfidence =
    map.source === 'calibrated'
      ? 'REFERENCE_LITERATURE'
      : map.source === 'reference'
        ? 'REFERENCE_LITERATURE'
        : 'ESTIMATED_MODEL';

  return { ve, confidence };
}

/**
 * Effective VE factoring throttle plate restriction (non-linear airflow response)
 * and slight intake-temp density/charge-heating correction.
 */
export function evaluateEffectiveVe(
  map: VolumetricEfficiencyMap,
  rpm: number,
  throttle: number,
): { ve: number; confidence: ModelConfidence } {
  const clampedThrottle = Math.min(1, Math.max(0, throttle));
  const base = interpolateVeMap(map, rpm);
  // Note: primary throttle effect occurs via manifold pressure drop in AirflowModel;
  // here only a minor plate-turbulence VE factor applies at very low openings.
  const plateFactor = 0.88 + 0.12 * Math.pow(clampedThrottle, 0.5);
  return {
    ve: base.ve * plateFactor,
    confidence: base.confidence,
  };
}
