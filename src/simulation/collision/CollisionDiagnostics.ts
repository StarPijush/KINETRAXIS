import type { CollisionDiagnosticsSnapshot } from './CollisionTypes';

export function createEmptyCollisionDiagnostics(
  solverIterations: number,
): CollisionDiagnosticsSnapshot {
  return {
    totalBodies: 0,
    staticBodies: 0,
    dynamicBodies: 0,
    broadPhaseCandidates: 0,
    narrowPhaseTests: 0,
    activeContacts: 0,
    contactGenerationFailures: 0,
    maxPenetrationM: 0,
    maxObservedPenetrationM: 0,
    lastNormalImpulseNS: 0,
    lastFrictionImpulseNS: 0,
    solverIterations,
    invalidGeometryCount: 0,
    broadPhaseTimeMs: 0,
    narrowPhaseTimeMs: 0,
    solverTimeMs: 0,
    totalTimeMs: 0,
  };
}

export function nowMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

export function cloneCollisionDiagnostics(
  src: CollisionDiagnosticsSnapshot,
): CollisionDiagnosticsSnapshot {
  return { ...src };
}
