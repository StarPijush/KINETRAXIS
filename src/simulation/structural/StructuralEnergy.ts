import { BEAM_MODE_CODE, BEAM_STATE_CODE, type StructuralGraph } from './StructuralGraph';
import type { StructuralEnergySnapshot } from './StructuralTypes';

/**
 * Computes instantaneous structural mechanical energy terms:
 * - Kinetic energy:             Ek = 0.5 * sum_i m_i * |v_i|^2 (dynamic nodes)
 * - Axial elastic potential:    Ep = 0.5 * sum_b k_b * (L_b - L0_b)^2 (active intact beams)
 * - Bending potential:          Eb (passed from BendingConstraintSolver)
 * - Torsional potential:        Et (passed from TorsionalConstraintSolver)
 * - Gravitational potential:    Eg = sum_i m_i * g * (z_i - z_ref_i) (dynamic nodes)
 * - Damping losses:             Wd = Wd_axial + Wd_bending + Wd_torsional
 * - Plastic work dissipated:    Wp (cumulative permanent deformation energy)
 * - Fracture energy released:   Wf (elastic strain energy lost when beams transition to broken)
 * - Numerical residual:         R  = total - (initial + externalWork - (Wd + Wp + Wf))
 */
export function computeInstantaneousEnergy(
  graph: StructuralGraph,
  gravityZMS2: number,
  externalWorkJ: number,
  dampingEnergyLossJ: number,
  initialTotalEnergyJ: number,
  bendingPotentialEnergyJ = 0,
  torsionalPotentialEnergyJ = 0,
  plasticWorkJ = 0,
  breakdown?: {
    axialDampingEnergyLossJ?: number;
    bendingDampingEnergyLossJ?: number;
    torsionalDampingEnergyLossJ?: number;
    fractureEnergyJ?: number;
  },
): StructuralEnergySnapshot {
  let kinetic = 0;
  let grav = 0;
  for (let i = 0; i < graph.nodeCount; i += 1) {
    if (graph.isFixed[i]) continue;
    const m = graph.mass[i];
    const o = i * 3;
    const vx = graph.vel[o];
    const vy = graph.vel[o + 1];
    const vz = graph.vel[o + 2];
    kinetic += 0.5 * m * (vx * vx + vy * vy + vz * vz);
    if (gravityZMS2 !== 0) {
      grav += m * gravityZMS2 * (graph.pos[o + 2] - graph.restPos[o + 2]);
    }
  }

  let elastic = 0;
  for (let i = 0; i < graph.beamCount; i += 1) {
    if (graph.beamState[i] === BEAM_STATE_CODE.broken) continue;
    const oA = graph.beamNodeA[i] * 3;
    const oB = graph.beamNodeB[i] * 3;
    const dx = graph.pos[oB] - graph.pos[oA];
    const dy = graph.pos[oB + 1] - graph.pos[oA + 1];
    const dz = graph.pos[oB + 2] - graph.pos[oA + 2];
    const curLen = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const ext = curLen - graph.beamRestLen[i];
    const mode = graph.beamMode[i];

    if (mode === BEAM_MODE_CODE.tension_only && ext <= 0) continue;
    if (mode === BEAM_MODE_CODE.compression_only && ext >= 0) continue;

    elastic += 0.5 * graph.beamStiffness[i] * ext * ext;
  }

  const axialDampingEnergyLossJ = breakdown?.axialDampingEnergyLossJ ?? dampingEnergyLossJ;
  const bendingDampingEnergyLossJ = breakdown?.bendingDampingEnergyLossJ ?? 0;
  const torsionalDampingEnergyLossJ = breakdown?.torsionalDampingEnergyLossJ ?? 0;
  const fractureEnergyJ = breakdown?.fractureEnergyJ ?? 0;
  const totalDampingJ = breakdown
    ? axialDampingEnergyLossJ + bendingDampingEnergyLossJ + torsionalDampingEnergyLossJ
    : dampingEnergyLossJ;
  const totalPhysicalDissipationJ = totalDampingJ + plasticWorkJ + fractureEnergyJ;

  const total = kinetic + elastic + bendingPotentialEnergyJ + torsionalPotentialEnergyJ + grav;
  const expected = initialTotalEnergyJ + externalWorkJ - totalPhysicalDissipationJ;
  const residual = total - expected;

  return {
    kineticEnergyJ: kinetic,
    elasticPotentialEnergyJ: elastic,
    bendingPotentialEnergyJ,
    torsionalPotentialEnergyJ,
    gravitationalPotentialEnergyJ: grav,
    externalWorkJ,
    axialDampingEnergyLossJ,
    bendingDampingEnergyLossJ,
    torsionalDampingEnergyLossJ,
    dampingEnergyLossJ: totalDampingJ,
    plasticWorkJ,
    fractureEnergyJ,
    totalPhysicalDissipationJ,
    totalMechanicalEnergyJ: total,
    energyBalanceErrorJ: residual,
    numericalResidualJ: residual,
  };
}

export function createEmptyEnergySnapshot(): StructuralEnergySnapshot {
  return {
    kineticEnergyJ: 0,
    elasticPotentialEnergyJ: 0,
    bendingPotentialEnergyJ: 0,
    torsionalPotentialEnergyJ: 0,
    gravitationalPotentialEnergyJ: 0,
    externalWorkJ: 0,
    axialDampingEnergyLossJ: 0,
    bendingDampingEnergyLossJ: 0,
    torsionalDampingEnergyLossJ: 0,
    dampingEnergyLossJ: 0,
    plasticWorkJ: 0,
    fractureEnergyJ: 0,
    totalPhysicalDissipationJ: 0,
    totalMechanicalEnergyJ: 0,
    energyBalanceErrorJ: 0,
    numericalResidualJ: 0,
  };
}
