import type { StructuralGraph } from './StructuralGraph';
import type { StructuralSolverConfig, StructuralStabilityStatus } from './StructuralTypes';

export interface StabilityCheckResult {
  status: StructuralStabilityStatus;
  reasons: string[];
  maxSpeedMS: number;
  maxAbsStrain: number;
  nonFiniteCount: number;
}

/**
 * Explicitly detects numerical instability without silently masking invalid values.
 */
export function evaluateStructuralStability(
  graph: StructuralGraph,
  config: StructuralSolverConfig,
  nearZeroLengthGuards: number,
  nonFiniteGuards: number,
): StabilityCheckResult {
  const reasons: string[] = [];
  let status: StructuralStabilityStatus = 'stable';
  let nonFiniteCount = nonFiniteGuards;
  let maxSpeedMS = 0;
  let maxAbsStrain = 0;

  for (let i = 0; i < graph.nodeCount; i += 1) {
    const o = i * 3;
    const px = graph.pos[o];
    const py = graph.pos[o + 1];
    const pz = graph.pos[o + 2];
    const vx = graph.vel[o];
    const vy = graph.vel[o + 1];
    const vz = graph.vel[o + 2];
    if (
      !Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz) ||
      !Number.isFinite(vx) || !Number.isFinite(vy) || !Number.isFinite(vz)
    ) {
      nonFiniteCount += 1;
      continue;
    }
    const spd = Math.sqrt(vx * vx + vy * vy + vz * vz);
    if (spd > maxSpeedMS) maxSpeedMS = spd;
  }

  for (let i = 0; i < graph.beamCount; i += 1) {
    const s = graph.beamStrain[i];
    if (!Number.isFinite(s)) {
      nonFiniteCount += 1;
      continue;
    }
    const absS = Math.abs(s);
    if (absS > maxAbsStrain) maxAbsStrain = absS;
  }

  if (nonFiniteCount > 0) {
    status = 'unstable';
    reasons.push(`Detected ${nonFiniteCount} non-finite numeric state guard(s).`);
  }
  if (maxSpeedMS > config.maxStableSpeedMS) {
    status = 'unstable';
    reasons.push(`Node speed ${maxSpeedMS.toFixed(2)} m/s exceeds stability limit ${config.maxStableSpeedMS} m/s.`);
  }
  if (maxAbsStrain > config.unstableStrainThreshold) {
    status = 'unstable';
    reasons.push(`Max absolute strain ${(maxAbsStrain * 100).toFixed(1)}% exceeds unstable threshold ${(config.unstableStrainThreshold * 100).toFixed(1)}%.`);
  } else if (maxAbsStrain > config.warningStrainThreshold && status === 'stable') {
    status = 'warning';
    reasons.push(`Max absolute strain ${(maxAbsStrain * 100).toFixed(1)}% exceeds warning threshold ${(config.warningStrainThreshold * 100).toFixed(1)}%.`);
  }
  if (nearZeroLengthGuards > 0 && status === 'stable') {
    status = 'warning';
    reasons.push(`${nearZeroLengthGuards} near-zero beam length guard(s) triggered.`);
  }

  return { status, reasons, maxSpeedMS, maxAbsStrain, nonFiniteCount };
}
