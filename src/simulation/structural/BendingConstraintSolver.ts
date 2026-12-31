import type { StructuralGraph } from './StructuralGraph';
import type { StructuralBendingConstraintSpec } from './StructuralTypes';

export interface CompiledBendingConstraint {
  readonly id: string;
  readonly idxA: number;
  readonly idxPivot: number;
  readonly idxB: number;
  readonly stiffnessNM: number;
  readonly dampingNSM: number;
  readonly restAngleRad: number;
  readonly restChordLengthM: number;
  /** True when near-collinear (|sin(theta0)| <= 0.01): uses singularity-free perpendicular 3-point bending. */
  readonly isStraightMode: boolean;
  /** Rest perpendicular deflection magnitude (m) so C === 0 at rest pose even for slight offsets. */
  readonly restPerpMagM: number;
  /** Rest interpolation parameter t = L_AP / (L_AP + L_PB) along AB for straight-beam bending. */
  readonly pivotFractionT: number;
  readonly maxBendAngleRad: number; // NaN when unset
  readonly groupId: string;
}

export interface BendingPassState {
  lambdas: Float64Array;
  currentAnglesRad: Float64Array;
  angleDeviationsRad: Float64Array;
  potentialEnergyJ: number;
  maxAbsAngleDeviationRad: number;
  singularityGuards: number;
}

export function compileBendingConstraints(
  graph: StructuralGraph,
  specs: readonly StructuralBendingConstraintSpec[],
): CompiledBendingConstraint[] {
  const seen = new Set<string>();
  const sorted = [...specs].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const out: CompiledBendingConstraint[] = [];

  for (const s of sorted) {
    if (!s.id || seen.has(s.id)) {
      throw new RangeError(`Invalid or duplicate bending constraint id '${s.id}'.`);
    }
    seen.add(s.id);
    if (!Number.isFinite(s.stiffnessNM) || s.stiffnessNM <= 0) {
      throw new RangeError(`BendingConstraint(${s.id}).stiffnessNM must be finite and > 0.`);
    }
    if (!Number.isFinite(s.dampingNSM) || s.dampingNSM < 0) {
      throw new RangeError(`BendingConstraint(${s.id}).dampingNSM must be finite and >= 0.`);
    }

    const idxA = graph.getNodeIndex(s.nodeAId);
    const idxP = graph.getNodeIndex(s.pivotNodeId);
    const idxB = graph.getNodeIndex(s.nodeBId);
    if (idxA < 0 || idxP < 0 || idxB < 0) {
      throw new RangeError(`BendingConstraint(${s.id}) references missing node(s).`);
    }
    if (idxA === idxP || idxB === idxP || idxA === idxB) {
      throw new RangeError(`BendingConstraint(${s.id}) must reference 3 distinct nodes.`);
    }

    const oA = idxA * 3;
    const oP = idxP * 3;
    const oB = idxB * 3;

    const u1x = graph.restPos[oA] - graph.restPos[oP];
    const u1y = graph.restPos[oA + 1] - graph.restPos[oP + 1];
    const u1z = graph.restPos[oA + 2] - graph.restPos[oP + 2];
    const l1 = Math.sqrt(u1x * u1x + u1y * u1y + u1z * u1z);

    const u2x = graph.restPos[oB] - graph.restPos[oP];
    const u2y = graph.restPos[oB + 1] - graph.restPos[oP + 1];
    const u2z = graph.restPos[oB + 2] - graph.restPos[oP + 2];
    const l2 = Math.sqrt(u2x * u2x + u2y * u2y + u2z * u2z);

    if (l1 < 1e-6 || l2 < 1e-6) {
      throw new RangeError(`BendingConstraint(${s.id}) has near-zero rest arm length.`);
    }

    const chx = graph.restPos[oB] - graph.restPos[oA];
    const chy = graph.restPos[oB + 1] - graph.restPos[oA + 1];
    const chz = graph.restPos[oB + 2] - graph.restPos[oA + 2];
    const restChord = Math.sqrt(chx * chx + chy * chy + chz * chz);

    const cosTheta0 = Math.max(-1, Math.min(1, (u1x * u2x + u1y * u2y + u1z * u2z) / (l1 * l2)));
    const restAngle = s.restAngleRad ?? Math.acos(cosTheta0);
    if (!Number.isFinite(restAngle) || restAngle <= 0 || restAngle > Math.PI + 1e-6) {
      throw new RangeError(`BendingConstraint(${s.id}).restAngleRad must be in (0, PI].`);
    }

    const isStraightMode = Math.abs(Math.sin(restAngle)) <= 0.01;
    const pivotFractionT = l1 / (l1 + l2);
    let restPerpMagM = 0;
    if (isStraightMode && restChord >= 1e-6) {
      const invCh = 1 / restChord;
      const cx = chx * invCh;
      const cy = chy * invCh;
      const cz = chz * invCh;
      const ex = (1 - pivotFractionT) * graph.restPos[oA] + pivotFractionT * graph.restPos[oB] - graph.restPos[oP];
      const ey = (1 - pivotFractionT) * graph.restPos[oA + 1] + pivotFractionT * graph.restPos[oB + 1] - graph.restPos[oP + 1];
      const ez = (1 - pivotFractionT) * graph.restPos[oA + 2] + pivotFractionT * graph.restPos[oB + 2] - graph.restPos[oP + 2];
      const d = ex * cx + ey * cy + ez * cz;
      const px = ex - d * cx;
      const py = ey - d * cy;
      const pz = ez - d * cz;
      restPerpMagM = Math.sqrt(px * px + py * py + pz * pz);
    }
    out.push({
      id: s.id,
      idxA,
      idxPivot: idxP,
      idxB,
      stiffnessNM: s.stiffnessNM,
      dampingNSM: s.dampingNSM,
      restAngleRad: Math.min(Math.PI, restAngle),
      restChordLengthM: restChord,
      isStraightMode,
      restPerpMagM,
      pivotFractionT,
      maxBendAngleRad: s.maxBendAngleRad ?? Number.NaN,
      groupId: s.groupId ?? 'bending',
    });
  }

  return out;
}

export function createBendingPassState(count: number): BendingPassState {
  return {
    lambdas: new Float64Array(count),
    currentAnglesRad: new Float64Array(count),
    angleDeviationsRad: new Float64Array(count),
    potentialEnergyJ: 0,
    maxAbsAngleDeviationRad: 0,
    singularityGuards: 0,
  };
}

/**
 * Solves one deterministic Gauss-Seidel XPBD iteration of bending constraints.
 *
 * Formulation (zero singularities across [0, PI]):
 * - Straight-beam mode (`|sin(theta0)| <= 0.15`): perpendicular 3-point bending vector
 *     e     = (1 - t)*xA + t*xB - xP
 *     ePerp = e - (e · cHat) * cHat
 *   Pure axial stretching along AB produces ePerp == 0 (cleanly decoupled from axial beams!).
 * - Angled-joint mode (`|sin(theta0)| > 0.15`): chord-length constraint preserving rest angle.
 */
export function solveBendingConstraintsIteration(
  graph: StructuralGraph,
  constraints: readonly CompiledBendingConstraint[],
  state: BendingPassState,
  dtSubS: number,
  minLengthM: number,
  maxCorrectionM: number,
): void {
  const dtSq = dtSubS * dtSubS;
  const pos = graph.pos;
  const prevPos = graph.prevPos;
  const invMass = graph.invMass;
  const lambdas = state.lambdas;

  for (let i = 0; i < constraints.length; i += 1) {
    const bc = constraints[i];
    const wA = invMass[bc.idxA];
    const wP = invMass[bc.idxPivot];
    const wB = invMass[bc.idxB];
    if (wA + wP + wB <= 0) continue;

    const oA = bc.idxA * 3;
    const oP = bc.idxPivot * 3;
    const oB = bc.idxB * 3;

    const alphaTilde = 1 / (bc.stiffnessNM * dtSq);
    const gamma = bc.dampingNSM > 0 ? bc.dampingNSM / (bc.stiffnessNM * dtSubS) : 0;

    if (bc.isStraightMode) {
      // Chord axis unit vector A -> B
      const chx = pos[oB] - pos[oA];
      const chy = pos[oB + 1] - pos[oA + 1];
      const chz = pos[oB + 2] - pos[oA + 2];
      const chLen = Math.sqrt(chx * chx + chy * chy + chz * chz);
      if (chLen < minLengthM || !Number.isFinite(chLen)) {
        state.singularityGuards += 1;
        continue;
      }
      const invCh = 1 / chLen;
      const cx = chx * invCh;
      const cy = chy * invCh;
      const cz = chz * invCh;

      const t = bc.pivotFractionT;
      const oneMinusT = 1 - t;

      // Deflection vector e = (1-t)*xA + t*xB - xP
      const ex = oneMinusT * pos[oA] + t * pos[oB] - pos[oP];
      const ey = oneMinusT * pos[oA + 1] + t * pos[oB + 1] - pos[oP + 1];
      const ez = oneMinusT * pos[oA + 2] + t * pos[oB + 2] - pos[oP + 2];

      // Remove axial component so bending does NOT fight axial beam stretching
      const eDotC = ex * cx + ey * cy + ez * cz;
      const px = ex - eDotC * cx;
      const py = ey - eDotC * cy;
      const pz = ez - eDotC * cz;
      const perpLen = Math.sqrt(px * px + py * py + pz * pz);
      if (perpLen < 1e-10 || !Number.isFinite(perpLen)) continue;
      const C = perpLen - bc.restPerpMagM;
      if (Math.abs(C) < 1e-10) continue;

      const invC = 1 / perpLen;
      const nx = px * invC;
      const ny = py * invC;
      const nz = pz * invC;

      // Relative transverse velocity term from substep delta
      let dVelTerm = 0;
      if (gamma > 0) {
        const ePrevX = oneMinusT * prevPos[oA] + t * prevPos[oB] - prevPos[oP];
        const ePrevY = oneMinusT * prevPos[oA + 1] + t * prevPos[oB + 1] - prevPos[oP + 1];
        const ePrevZ = oneMinusT * prevPos[oA + 2] + t * prevPos[oB + 2] - prevPos[oP + 2];
        dVelTerm = gamma * ((ex - ePrevX) * nx + (ey - ePrevY) * ny + (ez - ePrevZ) * nz);
      }

      const wEff = oneMinusT * oneMinusT * wA + t * t * wB + wP;
      const denom = (1 + gamma) * wEff + alphaTilde;
      if (denom <= 1e-18 || !Number.isFinite(denom)) {
        state.singularityGuards += 1;
        continue;
      }

      let dLambda = (-C - alphaTilde * lambdas[i] - dVelTerm) / denom;
      if (!Number.isFinite(dLambda)) {
        state.singularityGuards += 1;
        continue;
      }
      const maxStep = Math.max(
        Math.abs(wA * oneMinusT * dLambda),
        Math.abs(wB * t * dLambda),
        Math.abs(wP * dLambda),
      );
      if (maxStep > maxCorrectionM && maxStep > 1e-12) {
        dLambda *= maxCorrectionM / maxStep;
      }
      lambdas[i] += dLambda;

      if (wA > 0) {
        const sA = wA * oneMinusT * dLambda;
        pos[oA] += nx * sA;
        pos[oA + 1] += ny * sA;
        pos[oA + 2] += nz * sA;
      }
      if (wB > 0) {
        const sB = wB * t * dLambda;
        pos[oB] += nx * sB;
        pos[oB + 1] += ny * sB;
        pos[oB + 2] += nz * sB;
      }
      if (wP > 0) {
        const sP = -wP * dLambda;
        pos[oP] += nx * sP;
        pos[oP + 1] += ny * sP;
        pos[oP + 2] += nz * sP;
      }
    } else {
      // Angled joint: preserve rest chord distance between A and B without angle singularity
      const wSum = wA + wB;
      if (wSum <= 0) continue;

      const dx = pos[oB] - pos[oA];
      const dy = pos[oB + 1] - pos[oA + 1];
      const dz = pos[oB + 2] - pos[oA + 2];
      const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (len < minLengthM || !Number.isFinite(len)) {
        state.singularityGuards += 1;
        continue;
      }
      const invLen = 1 / len;
      const nx = dx * invLen;
      const ny = dy * invLen;
      const nz = dz * invLen;

      const C = len - bc.restChordLengthM;
      let dVelTerm = 0;
      if (gamma > 0) {
        const rx = dx - (prevPos[oB] - prevPos[oA]);
        const ry = dy - (prevPos[oB + 1] - prevPos[oA + 1]);
        const rz = dz - (prevPos[oB + 2] - prevPos[oA + 2]);
        dVelTerm = gamma * (rx * nx + ry * ny + rz * nz);
      }

      const denom = (1 + gamma) * wSum + alphaTilde;
      if (denom <= 1e-18 || !Number.isFinite(denom)) {
        state.singularityGuards += 1;
        continue;
      }

      let dLambda = (-C - alphaTilde * lambdas[i] - dVelTerm) / denom;
      if (!Number.isFinite(dLambda)) {
        state.singularityGuards += 1;
        continue;
      }
      const maxStep = Math.max(Math.abs(wA * dLambda), Math.abs(wB * dLambda));
      if (maxStep > maxCorrectionM && maxStep > 1e-12) {
        dLambda *= maxCorrectionM / maxStep;
      }
      lambdas[i] += dLambda;

      if (wA > 0) {
        const sA = -wA * dLambda;
        pos[oA] += nx * sA;
        pos[oA + 1] += ny * sA;
        pos[oA + 2] += nz * sA;
      }
      if (wB > 0) {
        const sB = wB * dLambda;
        pos[oB] += nx * sB;
        pos[oB + 1] += ny * sB;
        pos[oB + 2] += nz * sB;
      }
    }
  }
}

/** Updates read-only bending angles, deviations, and bending elastic potential energy. */
export function updateBendingMetrics(
  graph: StructuralGraph,
  constraints: readonly CompiledBendingConstraint[],
  state: BendingPassState,
  minLengthM: number,
): void {
  const pos = graph.pos;
  let energy = 0;
  let maxDev = 0;

  for (let i = 0; i < constraints.length; i += 1) {
    const bc = constraints[i];
    const oA = bc.idxA * 3;
    const oP = bc.idxPivot * 3;
    const oB = bc.idxB * 3;

    const u1x = pos[oA] - pos[oP];
    const u1y = pos[oA + 1] - pos[oP + 1];
    const u1z = pos[oA + 2] - pos[oP + 2];
    const l1 = Math.sqrt(u1x * u1x + u1y * u1y + u1z * u1z);

    const u2x = pos[oB] - pos[oP];
    const u2y = pos[oB + 1] - pos[oP + 1];
    const u2z = pos[oB + 2] - pos[oP + 2];
    const l2 = Math.sqrt(u2x * u2x + u2y * u2y + u2z * u2z);

    if (l1 < minLengthM || l2 < minLengthM) {
      state.singularityGuards += 1;
      continue;
    }
    const cosTheta = Math.max(-1, Math.min(1, (u1x * u2x + u1y * u2y + u1z * u2z) / (l1 * l2)));
    const theta = Math.acos(cosTheta);
    const dev = theta - bc.restAngleRad;
    state.currentAnglesRad[i] = theta;
    state.angleDeviationsRad[i] = dev;
    if (Math.abs(dev) > maxDev) maxDev = Math.abs(dev);

    if (bc.isStraightMode) {
      const chx = pos[oB] - pos[oA];
      const chy = pos[oB + 1] - pos[oA + 1];
      const chz = pos[oB + 2] - pos[oA + 2];
      const chLen = Math.sqrt(chx * chx + chy * chy + chz * chz);
      if (chLen >= minLengthM) {
        const invCh = 1 / chLen;
        const cx = chx * invCh;
        const cy = chy * invCh;
        const cz = chz * invCh;
        const t = bc.pivotFractionT;
        const ex = (1 - t) * pos[oA] + t * pos[oB] - pos[oP];
        const ey = (1 - t) * pos[oA + 1] + t * pos[oB + 1] - pos[oP + 1];
        const ez = (1 - t) * pos[oA + 2] + t * pos[oB + 2] - pos[oP + 2];
        const d = ex * cx + ey * cy + ez * cz;
        const px = ex - d * cx;
        const py = ey - d * cy;
        const pz = ez - d * cz;
        const devP = Math.sqrt(px * px + py * py + pz * pz) - bc.restPerpMagM;
        energy += 0.5 * bc.stiffnessNM * devP * devP;
      }
    } else {
      const dx = pos[oB] - pos[oA];
      const dy = pos[oB + 1] - pos[oA + 1];
      const dz = pos[oB + 2] - pos[oA + 2];
      const c = Math.sqrt(dx * dx + dy * dy + dz * dz) - bc.restChordLengthM;
      energy += 0.5 * bc.stiffnessNM * c * c;
    }
  }

  state.potentialEnergyJ = energy;
  state.maxAbsAngleDeviationRad = maxDev;
}
