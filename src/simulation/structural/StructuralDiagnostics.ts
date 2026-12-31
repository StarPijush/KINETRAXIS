import { createEmptyEnergySnapshot } from './StructuralEnergy';
import type { StructuralDiagnosticsSnapshot } from './StructuralTypes';

export function createEmptyStructuralDiagnostics(): StructuralDiagnosticsSnapshot {
  return {
    nodeCount: 0,
    dynamicNodeCount: 0,
    fixedNodeCount: 0,
    beamCount: 0,
    bendingConstraintCount: 0,
    torsionalConstraintCount: 0,
    activeConstraintCount: 0,
    intactBeamCount: 0,
    yieldedBeamCount: 0,
    brokenBeamCount: 0,
    fractureEventsCount: 0,
    connectedComponentCount: 0,
    maxNodeDisplacementM: 0,
    maxAbsStrain: 0,
    maxPlasticStrain: 0,
    maxBendingAngleRad: 0,
    maxTorsionalTwistRad: 0,
    maxTensionN: 0,
    maxCompressionN: 0,
    maxStressEstimatePa: 0,
    nearZeroLengthGuards: 0,
    nonFiniteGuards: 0,
    clampedCorrections: 0,
    stabilityStatus: 'stable',
    stabilityReasons: [],
    nodeUpdateTimeMs: 0,
    beamConstraintTimeMs: 0,
    constraintSolverTimeMs: 0,
    bendingSolveTimeMs: 0,
    torsionalSolveTimeMs: 0,
    plasticityUpdateTimeMs: 0,
    fractureUpdateTimeMs: 0,
    syncTimeMs: 0,
    bridgeTimeMs: 0,
    totalStepTimeMs: 0,
    mountDisplacementsM: [0, 0, 0, 0],
    energy: createEmptyEnergySnapshot(),
  };
}

export function cloneStructuralDiagnostics(
  src: StructuralDiagnosticsSnapshot,
): StructuralDiagnosticsSnapshot {
  return {
    ...src,
    stabilityReasons: [...src.stabilityReasons],
    mountDisplacementsM: [...src.mountDisplacementsM] as [number, number, number, number],
    energy: { ...src.energy },
  };
}

export function structuralNowMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}
