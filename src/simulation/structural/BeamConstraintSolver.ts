import { BEAM_MODE_CODE, BEAM_STATE_CODE, type StructuralGraph } from './StructuralGraph';
import type { StructuralSolverConfig } from './StructuralTypes';

export interface BeamConstraintPassStats {
  nearZeroLengthGuards: number;
  nonFiniteGuards: number;
  clampedCorrections: number;
}

/**
 * Solves one Gauss-Seidel iteration of XPBD damped axial beam constraints across
 * the graph in deterministic beam-index (sorted ID) order.
 *
 * Exact XPBD formulation (SI units):
 *   C = L - L0
 *   alphaTilde = 1 / (k * dtSub^2)             [m / (N·s²)]
 *   gamma      = c / (k * dtSub)               [dimensionless]
 *   dLambda    = (-C - alphaTilde * lambda - gamma * (d - dPrev)·n)
 *                / ((1 + gamma) * (wA + wB) + alphaTilde)
 *   xA -= wA * dLambda * n,   xB += wB * dLambda * n
 *
 * Zero heap allocation per call.
 */
export function solveBeamConstraintsIteration(
  graph: StructuralGraph,
  dtSubS: number,
  config: StructuralSolverConfig,
  stats: BeamConstraintPassStats,
): void {
  const dtSq = dtSubS * dtSubS;
  const minLen = config.minBeamLengthM;
  const maxCorr = config.maxCorrectionPerSolveM;

  const pos = graph.pos;
  const prevPos = graph.prevPos;
  const invMass = graph.invMass;
  const nodeA = graph.beamNodeA;
  const nodeB = graph.beamNodeB;
  const restLen = graph.beamRestLen;
  const stiffness = graph.beamStiffness;
  const damping = graph.beamDamping;
  const mode = graph.beamMode;
  const state = graph.beamState;
  const lambda = graph.beamLambda;

  for (let i = 0; i < graph.beamCount; i += 1) {
    if (state[i] === BEAM_STATE_CODE.broken) continue;

    const iA = nodeA[i];
    const iB = nodeB[i];
    const wA = invMass[iA];
    const wB = invMass[iB];
    const wSum = wA + wB;
    if (wSum <= 0) continue; // Both endpoints fixed

    const oA = iA * 3;
    const oB = iB * 3;

    const dx = pos[oB] - pos[oA];
    const dy = pos[oB + 1] - pos[oA + 1];
    const dz = pos[oB + 2] - pos[oA + 2];
    const lenSq = dx * dx + dy * dy + dz * dz;

    if (!Number.isFinite(lenSq)) {
      stats.nonFiniteGuards += 1;
      continue;
    }

    const len = Math.sqrt(lenSq);
    if (len < minLen) {
      stats.nearZeroLengthGuards += 1;
      continue;
    }

    const l0 = restLen[i];
    const C = len - l0;
    const m = mode[i];

    // Mode gating: tension-only skips compression, compression-only skips tension
    if (m === BEAM_MODE_CODE.tension_only && C <= 0) continue;
    if (m === BEAM_MODE_CODE.compression_only && C >= 0) continue;

    const invLen = 1 / len;
    const nx = dx * invLen;
    const ny = dy * invLen;
    const nz = dz * invLen;

    const k = stiffness[i];
    const c = damping[i];
    const alphaTilde = 1 / (k * dtSq);
    const gamma = c > 0 ? c / (k * dtSubS) : 0;

    // Axial relative displacement since start of substep for XPBD Rayleigh-like damping
    let dVelTerm = 0;
    if (gamma > 0) {
      const rx = dx - (prevPos[oB] - prevPos[oA]);
      const ry = dy - (prevPos[oB + 1] - prevPos[oA + 1]);
      const rz = dz - (prevPos[oB + 2] - prevPos[oA + 2]);
      dVelTerm = gamma * (rx * nx + ry * ny + rz * nz);
    }

    const denom = (1 + gamma) * wSum + alphaTilde;
    if (!Number.isFinite(denom) || denom <= 1e-18) {
      stats.nonFiniteGuards += 1;
      continue;
    }

    let dLambda = (-C - alphaTilde * lambda[i] - dVelTerm) / denom;
    if (!Number.isFinite(dLambda)) {
      stats.nonFiniteGuards += 1;
      continue;
    }

    // Tension-only / compression-only unilateral multiplier clamping
    const prevLam = lambda[i];
    let nextLam = prevLam + dLambda;
    if (m === BEAM_MODE_CODE.tension_only && nextLam > 0) {
      nextLam = 0;
      dLambda = nextLam - prevLam;
    } else if (m === BEAM_MODE_CODE.compression_only && nextLam < 0) {
      nextLam = 0;
      dLambda = nextLam - prevLam;
    }

    // Bound maximum per-node position correction magnitude per constraint solve
    const maxNodeStep = Math.max(Math.abs(wA * dLambda), Math.abs(wB * dLambda));
    if (maxNodeStep > maxCorr && maxNodeStep > 1e-12) {
      const scale = maxCorr / maxNodeStep;
      dLambda *= scale;
      nextLam = prevLam + dLambda;
      stats.clampedCorrections += 1;
    }

    lambda[i] = nextLam;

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

export interface BeamMetricsSummary {
  intactCount: number;
  yieldedCount: number;
  brokenCount: number;
  maxAbsStrain: number;
  maxPlasticStrain: number;
  maxTensionN: number;
  maxCompressionN: number;
  maxStressEstimatePa: number;
  newPlasticWorkJ: number;
  newFractureEnergyJ: number;
  newlyBrokenIndices: Array<{ idx: number; cause: 'tension' | 'compression' | 'strain' | 'damage' }>;
}

/**
 * Updates beam lengths, total/elastic/plastic strains, 1D Hookean axial force,
 * 1D stress estimate (F / A — NOT 3D FEA), optional elastoplastic return mapping
 * (permanent rest-length shift after yield), and controlled fracture states.
 */
export function updateBeamMetricsAndStates(
  graph: StructuralGraph,
  enableBeamBreaking: boolean,
  enablePlasticity = false,
): BeamMetricsSummary {
  let intactCount = 0;
  let yieldedCount = 0;
  let brokenCount = 0;
  let maxAbsStrain = 0;
  let maxPlasticStrain = 0;
  let maxTensionN = 0;
  let maxCompressionN = 0;
  let maxStressEstimatePa = 0;
  let newPlasticWorkJ = 0;
  let newFractureEnergyJ = 0;
  const newlyBrokenIndices: Array<{ idx: number; cause: 'tension' | 'compression' | 'strain' | 'damage' }> = [];

  const pos = graph.pos;
  const nodeA = graph.beamNodeA;
  const nodeB = graph.beamNodeB;
  const restLen = graph.beamRestLen;
  const initRestLen = graph.beamInitialRestLen;
  const curLenArr = graph.beamCurrentLen;
  const stiffness = graph.beamStiffness;
  const area = graph.beamArea;
  const maxT = graph.beamMaxTension;
  const maxC = graph.beamMaxCompression;
  const breakS = graph.beamBreakStrain;
  const harden = graph.beamHardeningRatio;
  const fracMult = graph.beamFractureStressMult;
  const plasticArr = graph.beamPlasticStrain;
  const elasticArr = graph.beamElasticStrain;
  const damageArr = graph.beamAccumulatedDamage;
  const mode = graph.beamMode;
  const state = graph.beamState;
  const strainArr = graph.beamStrain;
  const forceArr = graph.beamAxialForce;
  const stressArr = graph.beamStressEstimate;

  for (let i = 0; i < graph.beamCount; i += 1) {
    if (state[i] === BEAM_STATE_CODE.broken) {
      forceArr[i] = 0;
      stressArr[i] = 0;
      brokenCount += 1;
      continue;
    }

    const oA = nodeA[i] * 3;
    const oB = nodeB[i] * 3;
    const dx = pos[oB] - pos[oA];
    const dy = pos[oB + 1] - pos[oA + 1];
    const dz = pos[oB + 2] - pos[oA + 2];
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const l0Init = initRestLen[i];
    let l0 = restLen[i];
    const k = stiffness[i];
    const m = mode[i];

    // 1D elastoplastic return mapping when yield threshold is exceeded
    let extElastic = len - l0;
    let fTrial = k * extElastic;
    if (m === BEAM_MODE_CODE.tension_only && fTrial < 0) fTrial = 0;
    if (m === BEAM_MODE_CODE.compression_only && fTrial > 0) fTrial = 0;

    if (enablePlasticity) {
      const h = harden[i];
      if (fTrial > maxT[i] && m !== BEAM_MODE_CODE.compression_only) {
        const dLp = (fTrial - maxT[i]) / (k * (1 + h));
        const nextL0 = Math.min(l0Init * 2.5, l0 + dLp);
        const actualDLp = nextL0 - l0;
        if (actualDLp > 0) {
          l0 = nextL0;
          restLen[i] = l0;
          newPlasticWorkJ += maxT[i] * actualDLp;
          damageArr[i] = Math.min(1, damageArr[i] + Math.abs(actualDLp / l0Init) * 4.0);
        }
      } else if (fTrial < -maxC[i] && m !== BEAM_MODE_CODE.tension_only) {
        const dLp = (fTrial + maxC[i]) / (k * (1 + h)); // negative
        const nextL0 = Math.max(l0Init * 0.25, l0 + dLp);
        const actualDLp = nextL0 - l0;
        if (actualDLp < 0) {
          l0 = nextL0;
          restLen[i] = l0;
          newPlasticWorkJ += maxC[i] * Math.abs(actualDLp);
          damageArr[i] = Math.min(1, damageArr[i] + Math.abs(actualDLp / l0Init) * 4.0);
        }
      }
      extElastic = len - l0;
    }

    const totalStrain = (len - l0Init) / l0Init;
    const elasticStrain = extElastic / l0;
    const plasticStrain = (l0 - l0Init) / l0Init;

    curLenArr[i] = len;
    strainArr[i] = totalStrain;
    elasticArr[i] = elasticStrain;
    plasticArr[i] = plasticStrain;

    let fAxial = k * extElastic; // + tension, - compression
    if (m === BEAM_MODE_CODE.tension_only && fAxial < 0) fAxial = 0;
    if (m === BEAM_MODE_CODE.compression_only && fAxial > 0) fAxial = 0;

    forceArr[i] = fAxial;
    const a = area[i];
    const stress = a > 0 ? fAxial / a : 0;
    stressArr[i] = stress;

    const absEps = Math.abs(totalStrain);
    const absPlas = Math.abs(plasticStrain);
    if (absEps > maxAbsStrain) maxAbsStrain = absEps;
    if (absPlas > maxPlasticStrain) maxPlasticStrain = absPlas;
    if (fAxial > maxTensionN) maxTensionN = fAxial;
    if (-fAxial > maxCompressionN) maxCompressionN = -fAxial;
    if (Math.abs(stress) > maxStressEstimatePa) maxStressEstimatePa = Math.abs(stress);

    // Controlled fracture check (distinct from yielding)
    if (enableBeamBreaking) {
      let fractureCause: 'tension' | 'compression' | 'strain' | 'damage' | null = null;
      if (Number.isFinite(breakS[i]) && absEps >= breakS[i]) {
        fractureCause = 'strain';
      } else if (fAxial > maxT[i] * fracMult[i]) {
        fractureCause = 'tension';
      } else if (-fAxial > maxC[i] * fracMult[i]) {
        fractureCause = 'compression';
      } else if (damageArr[i] >= 1.0) {
        fractureCause = 'damage';
      }
      if (fractureCause !== null) {
        // Record exact elastic strain energy released at fracture (broken beams are skipped on all later ticks)
        const activeExt =
          (m === BEAM_MODE_CODE.tension_only && extElastic <= 0) ||
          (m === BEAM_MODE_CODE.compression_only && extElastic >= 0)
            ? 0
            : extElastic;
        newFractureEnergyJ += 0.5 * k * activeExt * activeExt;
        state[i] = BEAM_STATE_CODE.broken;
        forceArr[i] = 0;
        stressArr[i] = 0;
        brokenCount += 1;
        newlyBrokenIndices.push({ idx: i, cause: fractureCause });
        continue;
      }
    }

    if (fAxial > maxT[i] || (enablePlasticity && plasticStrain > 1e-6)) {
      state[i] = BEAM_STATE_CODE.yield_tension;
      yieldedCount += 1;
    } else if (-fAxial > maxC[i] || (enablePlasticity && plasticStrain < -1e-6)) {
      state[i] = BEAM_STATE_CODE.yield_compression;
      yieldedCount += 1;
    } else {
      state[i] = BEAM_STATE_CODE.intact;
      intactCount += 1;
    }
  }

  return {
    intactCount,
    yieldedCount,
    brokenCount,
    maxAbsStrain,
    maxPlasticStrain,
    maxTensionN,
    maxCompressionN,
    maxStressEstimatePa,
    newPlasticWorkJ,
    newFractureEnergyJ,
    newlyBrokenIndices,
  };
}
