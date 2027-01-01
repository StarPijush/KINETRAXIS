import type { Vec3 } from '../dynamics/CoordinateTransforms';
import {
  solveBeamConstraintsIteration,
  updateBeamMetricsAndStates,
  type BeamConstraintPassStats,
} from './BeamConstraintSolver';
import {
  compileBendingConstraints,
  createBendingPassState,
  solveBendingConstraintsIteration,
  updateBendingMetrics,
  type BendingPassState,
  type CompiledBendingConstraint,
} from './BendingConstraintSolver';
import {
  cloneStructuralDiagnostics,
  createEmptyStructuralDiagnostics,
  structuralNowMs,
} from './StructuralDiagnostics';
import { computeInstantaneousEnergy } from './StructuralEnergy';
import { BEAM_STATE_CODE, type StructuralGraph } from './StructuralGraph';
import { findConnectedComponents } from './StructuralTopology';
import type {
  StructuralBendingConstraintSpec,
  StructuralDiagnosticsSnapshot,
  StructuralFractureEvent,
  StructuralMountMappingSpec,
  StructuralMountPointSnapshot,
  StructuralSimulationMode,
  StructuralSnapshot,
  StructuralSolverConfig,
  StructuralTorsionConstraintSpec,
} from './StructuralTypes';
import { evaluateStructuralStability } from './StructuralValidation';
import {
  compileTorsionConstraints,
  createTorsionPassState,
  measureTwistRad,
  solveTorsionConstraintsIteration,
  updateTorsionMetrics,
  type CompiledTorsionConstraint,
  type TorsionPassState,
} from './TorsionalConstraintSolver';

export const DEFAULT_STRUCTURAL_SOLVER_CONFIG: Readonly<StructuralSolverConfig> = Object.freeze({
  substeps: 2,
  constraintIterations: 8,
  gravityZMS2: 0,
  maxCorrectionPerSolveM: 0.25,
  minBeamLengthM: 1e-6,
  enablePlasticity: false,
  enableBeamBreaking: false,
  warningStrainThreshold: 0.08,
  unstableStrainThreshold: 0.60,
  maxStableSpeedMS: 250,
});

export interface StructuralSolverExtensions {
  bendingConstraints?: readonly StructuralBendingConstraintSpec[];
  torsionConstraints?: readonly StructuralTorsionConstraintSpec[];
  mountMappings?: readonly StructuralMountMappingSpec[];
}

/**
 * High-level deterministic XPBD structural simulator driving:
 *   - Axial beam constraints (with optional elastoplasticity & controlled fracture)
 *   - Singularity-free bending constraints (Phase 5.3.1)
 *   - Cross-section torsional rigidity constraints (Phase 5.3.2)
 *   - Suspension mounting-point displacement readouts (Phase 5.3.5)
 */
export class StructuralSolver {
  public readonly graph: StructuralGraph;
  public readonly config: StructuralSolverConfig;
  public readonly enableTimingDiagnostics: boolean;

  public readonly bendingConstraints: readonly CompiledBendingConstraint[];
  public readonly torsionConstraints: readonly CompiledTorsionConstraint[];
  public readonly mountMappings: readonly StructuralMountMappingSpec[];

  private readonly bendingState: BendingPassState;
  private readonly torsionState: TorsionPassState;
  private readonly fractureEvents: StructuralFractureEvent[] = [];

  private tickCount = 0;
  private externalWorkJ = 0;
  private axialDampingEnergyLossJ = 0;
  private bendingDampingEnergyLossJ = 0;
  private torsionalDampingEnergyLossJ = 0;
  private dampingEnergyLossJ = 0;
  private plasticWorkJ = 0;
  private fractureEnergyJ = 0;
  private initialTotalEnergyJ = 0;
  private totalNearZeroGuards = 0;
  private totalNonFiniteGuards = 0;
  private totalClampedCorrections = 0;
  private diagnostics: StructuralDiagnosticsSnapshot;
  private cachedComponentCount = 0;
  private lastBrokenCount = 0;

  private readonly passStats: BeamConstraintPassStats = {
    nearZeroLengthGuards: 0,
    nonFiniteGuards: 0,
    clampedCorrections: 0,
  };

  constructor(
    graph: StructuralGraph,
    config: Partial<StructuralSolverConfig> = {},
    enableTimingDiagnostics = true,
    extensions: StructuralSolverExtensions = {},
  ) {
    this.graph = graph;
    this.config = {
      ...DEFAULT_STRUCTURAL_SOLVER_CONFIG,
      ...config,
    };
    this.enableTimingDiagnostics = enableTimingDiagnostics;
    this.bendingConstraints = compileBendingConstraints(graph, extensions.bendingConstraints ?? []);
    this.torsionConstraints = compileTorsionConstraints(graph, extensions.torsionConstraints ?? []);
    this.mountMappings = extensions.mountMappings ? [...extensions.mountMappings] : [];
    this.bendingState = createBendingPassState(this.bendingConstraints.length);
    this.torsionState = createTorsionPassState(this.torsionConstraints.length);
    this.diagnostics = createEmptyStructuralDiagnostics();
    this.cachedComponentCount = findConnectedComponents(this.graph, false).length;
    this.rebaselineEnergy();
    this.refreshReadOnlyMetrics(0, 0, 0, 0, 0, 0, 0, 0);
  }

  public getFractureEvents(): readonly StructuralFractureEvent[] {
    return this.fractureEvents;
  }

  /** Re-baselines reference initial energy (call after manually setting initial deformation/velocity). */
  public rebaselineEnergy(): void {
    this.externalWorkJ = 0;
    this.axialDampingEnergyLossJ = 0;
    this.bendingDampingEnergyLossJ = 0;
    this.torsionalDampingEnergyLossJ = 0;
    this.dampingEnergyLossJ = 0;
    this.plasticWorkJ = 0;
    this.fractureEnergyJ = 0;
    updateBendingMetrics(this.graph, this.bendingConstraints, this.bendingState, this.config.minBeamLengthM);
    updateTorsionMetrics(this.graph, this.torsionConstraints, this.torsionState);
    const snap = computeInstantaneousEnergy(
      this.graph,
      this.config.gravityZMS2,
      0,
      0,
      0,
      this.bendingState.potentialEnergyJ,
      this.torsionState.potentialEnergyJ,
      0,
      {
        axialDampingEnergyLossJ: 0,
        bendingDampingEnergyLossJ: 0,
        torsionalDampingEnergyLossJ: 0,
        fractureEnergyJ: 0,
      },
    );
    this.initialTotalEnergyJ = snap.totalMechanicalEnergyJ;
    if (this.diagnostics) {
      this.diagnostics.energy = { ...snap };
    }
  }

  public addNodeForce(idOrIndex: string | number, forceWorldN: Vec3): void {
    this.graph.addNodeForce(idOrIndex, forceWorldN);
  }

  /** Applies an instantaneous impulse (N·s) to a dynamic node: deltaV = J * invMass. */
  public applyNodeImpulse(idOrIndex: string | number, impulseWorldNS: Vec3): void {
    const idx = typeof idOrIndex === 'string' ? this.graph.getNodeIndex(idOrIndex) : idOrIndex;
    if (idx < 0 || idx >= this.graph.nodeCount) {
      throw new RangeError(`Invalid structural node reference: ${idOrIndex}.`);
    }
    if (this.graph.isFixed[idx]) return;
    const invM = this.graph.invMass[idx];
    const o = idx * 3;
    const vx0 = this.graph.vel[o];
    const vy0 = this.graph.vel[o + 1];
    const vz0 = this.graph.vel[o + 2];
    const vx1 = vx0 + impulseWorldNS.x * invM;
    const vy1 = vy0 + impulseWorldNS.y * invM;
    const vz1 = vz0 + impulseWorldNS.z * invM;
    const m = this.graph.mass[idx];
    const dKe = 0.5 * m * (vx1 * vx1 + vy1 * vy1 + vz1 * vz1 - (vx0 * vx0 + vy0 * vy0 + vz0 * vz0));
    this.externalWorkJ += dKe;
    this.graph.vel[o] = vx1;
    this.graph.vel[o + 1] = vy1;
    this.graph.vel[o + 2] = vz1;
  }

  public clearExternalForces(): void {
    this.graph.clearForces();
  }

  /** Computes clamped suspension mounting-point offsets `[FL, FR, RL, RR]` from live node displacements. */
  public computeMountOffsets(): [Vec3, Vec3, Vec3, Vec3] {
    const out: [Vec3, Vec3, Vec3, Vec3] = [
      { x: 0, y: 0, z: 0 },
      { x: 0, y: 0, z: 0 },
      { x: 0, y: 0, z: 0 },
      { x: 0, y: 0, z: 0 },
    ];
    const cornerIndex = { FL: 0, FR: 1, RL: 2, RR: 3 } as const;

    for (let m = 0; m < this.mountMappings.length; m += 1) {
      const spec = this.mountMappings[m];
      const slot = cornerIndex[spec.corner];
      let dx = 0;
      let dy = 0;
      let dz = 0;
      let wSum = 0;

      for (let i = 0; i < spec.nodeIds.length; i += 1) {
        const idx = this.graph.getNodeIndex(spec.nodeIds[i]);
        if (idx < 0) continue;
        const w = spec.weights[i] ?? 1;
        const o = idx * 3;
        dx += (this.graph.pos[o] - this.graph.restPos[o]) * w;
        dy += (this.graph.pos[o + 1] - this.graph.restPos[o + 1]) * w;
        dz += (this.graph.pos[o + 2] - this.graph.restPos[o + 2]) * w;
        wSum += w;
      }

      if (wSum > 1e-12) {
        dx /= wSum;
        dy /= wSum;
        dz /= wSum;
        const mag = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (mag > spec.maxOffsetM && mag > 1e-12) {
          const s = spec.maxOffsetM / mag;
          dx *= s; dy *= s; dz *= s;
        }
        out[slot].x = dx;
        out[slot].y = dy;
        out[slot].z = dz;
      }
    }

    return out;
  }

  public createMountPointSnapshots(): StructuralMountPointSnapshot[] {
    const offsets = this.computeMountOffsets();
    const cornerIndex = { FL: 0, FR: 1, RL: 2, RR: 3 } as const;
    return this.mountMappings.map((spec) => {
      let rx = 0; let ry = 0; let rz = 0; let wSum = 0;
      for (let i = 0; i < spec.nodeIds.length; i += 1) {
        const idx = this.graph.getNodeIndex(spec.nodeIds[i]);
        if (idx < 0) continue;
        const w = spec.weights[i] ?? 1;
        const o = idx * 3;
        rx += this.graph.restPos[o] * w;
        ry += this.graph.restPos[o + 1] * w;
        rz += this.graph.restPos[o + 2] * w;
        wSum += w;
      }
      if (wSum > 1e-12) { rx /= wSum; ry /= wSum; rz /= wSum; }
      const off = offsets[cornerIndex[spec.corner]];
      return {
        corner: spec.corner,
        restPosition: { x: rx, y: ry, z: rz },
        currentPosition: { x: rx + off.x, y: ry + off.y, z: rz + off.z },
        offsetM: off,
        magnitudeM: Math.sqrt(off.x * off.x + off.y * off.y + off.z * off.z),
      };
    });
  }

  /**
   * Advances the structural simulation by one fixed timestep `dtS` (e.g. 1/120 s).
   */
  public step(dtS: number, keepForces = false): StructuralDiagnosticsSnapshot {
    if (!Number.isFinite(dtS) || dtS <= 0) {
      throw new RangeError(`StructuralSolver.step dtS must be finite and > 0 (got ${dtS}).`);
    }

    this.tickCount += 1;
    const tStart = this.enableTimingDiagnostics ? structuralNowMs() : 0;
    const substeps = Math.max(1, Math.floor(this.config.substeps));
    const iterations = Math.max(1, Math.floor(this.config.constraintIterations));
    const dtSub = dtS / substeps;
    const gZ = this.config.gravityZMS2;

    let nodeUpdateTimeMs = 0;
    let constraintSolverTimeMs = 0;
    let bendingSolveTimeMs = 0;
    let torsionalSolveTimeMs = 0;

    this.passStats.nearZeroLengthGuards = 0;
    this.passStats.nonFiniteGuards = 0;
    this.passStats.clampedCorrections = 0;
    this.bendingState.singularityGuards = 0;
    this.torsionState.singularityGuards = 0;

    const g = this.graph;
    const nCount = g.nodeCount;
    const pos = g.pos;
    const prevPos = g.prevPos;
    const vel = g.vel;
    const force = g.force;
    const invMass = g.invMass;
    const isFixed = g.isFixed;

    for (let sub = 0; sub < substeps; sub += 1) {
      // 1. Semi-implicit Euler prediction
      const tNodeStart = this.enableTimingDiagnostics ? structuralNowMs() : 0;
      for (let i = 0; i < nCount; i += 1) {
        const o = i * 3;
        prevPos[o] = pos[o];
        prevPos[o + 1] = pos[o + 1];
        prevPos[o + 2] = pos[o + 2];

        if (isFixed[i]) {
          vel[o] = 0; vel[o + 1] = 0; vel[o + 2] = 0;
          continue;
        }
        const w = invMass[i];
        vel[o] += force[o] * w * dtSub;
        vel[o + 1] += force[o + 1] * w * dtSub;
        vel[o + 2] += (force[o + 2] * w - gZ) * dtSub;

        pos[o] += vel[o] * dtSub;
        pos[o + 1] += vel[o + 1] * dtSub;
        pos[o + 2] += vel[o + 2] * dtSub;
      }
      if (this.enableTimingDiagnostics) nodeUpdateTimeMs += structuralNowMs() - tNodeStart;

      // 2. Reset XPBD Lagrange multipliers
      g.beamLambda.fill(0);
      this.bendingState.lambdas.fill(0);
      this.torsionState.lambdas.fill(0);

      // 3. Solve axial -> bending -> torsional constraints iteratively
      for (let iter = 0; iter < iterations; iter += 1) {
        const tAx = this.enableTimingDiagnostics ? structuralNowMs() : 0;
        solveBeamConstraintsIteration(g, dtSub, this.config, this.passStats);
        if (this.enableTimingDiagnostics) constraintSolverTimeMs += structuralNowMs() - tAx;

        if (this.bendingConstraints.length > 0) {
          const tB = this.enableTimingDiagnostics ? structuralNowMs() : 0;
          solveBendingConstraintsIteration(
            g,
            this.bendingConstraints,
            this.bendingState,
            dtSub,
            this.config.minBeamLengthM,
            this.config.maxCorrectionPerSolveM,
          );
          if (this.enableTimingDiagnostics) bendingSolveTimeMs += structuralNowMs() - tB;
        }

        if (this.torsionConstraints.length > 0) {
          const tT = this.enableTimingDiagnostics ? structuralNowMs() : 0;
          solveTorsionConstraintsIteration(
            g,
            this.torsionConstraints,
            this.torsionState,
            dtSub,
            this.config.maxCorrectionPerSolveM,
          );
          if (this.enableTimingDiagnostics) torsionalSolveTimeMs += structuralNowMs() - tT;
        }
      }

      // 4. Derive velocities & track external work + axial damping loss
      const tPostStart = this.enableTimingDiagnostics ? structuralNowMs() : 0;
      const invDtSub = 1 / dtSub;
      for (let i = 0; i < nCount; i += 1) {
        const o = i * 3;
        if (isFixed[i]) {
          pos[o] = prevPos[o]; pos[o + 1] = prevPos[o + 1]; pos[o + 2] = prevPos[o + 2];
          vel[o] = 0; vel[o + 1] = 0; vel[o + 2] = 0;
          continue;
        }
        const dx = pos[o] - prevPos[o];
        const dy = pos[o + 1] - prevPos[o + 1];
        const dz = pos[o + 2] - prevPos[o + 2];
        if (!Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(dz)) {
          this.passStats.nonFiniteGuards += 1;
          pos[o] = prevPos[o]; pos[o + 1] = prevPos[o + 1]; pos[o + 2] = prevPos[o + 2];
          vel[o] = 0; vel[o + 1] = 0; vel[o + 2] = 0;
          continue;
        }
        vel[o] = dx * invDtSub;
        vel[o + 1] = dy * invDtSub;
        vel[o + 2] = dz * invDtSub;
        if (force[o] !== 0 || force[o + 1] !== 0 || force[o + 2] !== 0) {
          this.externalWorkJ += force[o] * dx + force[o + 1] * dy + force[o + 2] * dz;
        }
      }

      for (let i = 0; i < g.beamCount; i += 1) {
        const c = g.beamDamping[i];
        if (c <= 0 || g.beamState[i] === BEAM_STATE_CODE.broken) continue;
        const oA = g.beamNodeA[i] * 3;
        const oB = g.beamNodeB[i] * 3;
        const dx = pos[oB] - pos[oA];
        const dy = pos[oB + 1] - pos[oA + 1];
        const dz = pos[oB + 2] - pos[oA + 2];
        const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (len < this.config.minBeamLengthM) continue;
        const invLen = 1 / len;
        const vAxial = ((vel[oB] - vel[oA]) * dx + (vel[oB + 1] - vel[oA + 1]) * dy + (vel[oB + 2] - vel[oA + 2]) * dz) * invLen;
        this.axialDampingEnergyLossJ += c * vAxial * vAxial * dtSub;
      }

      // Bending damping energy loss (matches BendingConstraintSolver exact constraint axes)
      for (let i = 0; i < this.bendingConstraints.length; i += 1) {
        const bc = this.bendingConstraints[i];
        if (bc.dampingNSM <= 0) continue;
        const oA = bc.idxA * 3;
        const oP = bc.idxPivot * 3;
        const oB = bc.idxB * 3;
        if (bc.isStraightMode) {
          const chx = pos[oB] - pos[oA];
          const chy = pos[oB + 1] - pos[oA + 1];
          const chz = pos[oB + 2] - pos[oA + 2];
          const chLen = Math.sqrt(chx * chx + chy * chy + chz * chz);
          if (chLen < this.config.minBeamLengthM) continue;
          const invCh = 1 / chLen;
          const cx = chx * invCh;
          const cy = chy * invCh;
          const cz = chz * invCh;
          const t = bc.pivotFractionT;
          const oneMinusT = 1 - t;
          const evx = oneMinusT * vel[oA] + t * vel[oB] - vel[oP];
          const evy = oneMinusT * vel[oA + 1] + t * vel[oB + 1] - vel[oP + 1];
          const evz = oneMinusT * vel[oA + 2] + t * vel[oB + 2] - vel[oP + 2];
          const evDotC = evx * cx + evy * cy + evz * cz;
          const pvx = evx - evDotC * cx;
          const pvy = evy - evDotC * cy;
          const pvz = evz - evDotC * cz;
          this.bendingDampingEnergyLossJ += bc.dampingNSM * (pvx * pvx + pvy * pvy + pvz * pvz) * dtSub;
        } else {
          const dx = pos[oB] - pos[oA];
          const dy = pos[oB + 1] - pos[oA + 1];
          const dz = pos[oB + 2] - pos[oA + 2];
          const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (len < this.config.minBeamLengthM) continue;
          const invLen = 1 / len;
          const vChord = ((vel[oB] - vel[oA]) * dx + (vel[oB + 1] - vel[oA + 1]) * dy + (vel[oB + 2] - vel[oA + 2]) * dz) * invLen;
          this.bendingDampingEnergyLossJ += bc.dampingNSM * vChord * vChord * dtSub;
        }
      }

      // Torsional damping energy loss (matches TorsionalConstraintSolver twist-rate axis)
      for (let i = 0; i < this.torsionConstraints.length; i += 1) {
        const tc = this.torsionConstraints[i];
        if (tc.dampingNmSPerRad <= 0) continue;
        const mCur = measureTwistRad(pos, tc.idxFL, tc.idxFR, tc.idxRL, tc.idxRR);
        const mPrev = measureTwistRad(prevPos, tc.idxFL, tc.idxFR, tc.idxRL, tc.idxRR);
        if (!mCur.valid || !mPrev.valid) continue;
        let dPhi = mCur.twistRad - mPrev.twistRad;
        if (dPhi > Math.PI) dPhi -= Math.PI * 2;
        if (dPhi < -Math.PI) dPhi += Math.PI * 2;
        const omegaTwist = dPhi * invDtSub;
        this.torsionalDampingEnergyLossJ += tc.dampingNmSPerRad * omegaTwist * omegaTwist * dtSub;
      }

      this.dampingEnergyLossJ =
        this.axialDampingEnergyLossJ + this.bendingDampingEnergyLossJ + this.torsionalDampingEnergyLossJ;
      if (this.enableTimingDiagnostics) nodeUpdateTimeMs += structuralNowMs() - tPostStart;
    }

    if (!keepForces) {
      g.force.fill(0);
    }

    this.totalNearZeroGuards += this.passStats.nearZeroLengthGuards;
    this.totalNonFiniteGuards += this.passStats.nonFiniteGuards;
    this.totalClampedCorrections += this.passStats.clampedCorrections;

    const tMetricsStart = this.enableTimingDiagnostics ? structuralNowMs() : 0;
    const totalBefore = this.enableTimingDiagnostics ? tMetricsStart - tStart : 0;
    this.refreshReadOnlyMetrics(
      nodeUpdateTimeMs,
      0,
      constraintSolverTimeMs,
      bendingSolveTimeMs,
      torsionalSolveTimeMs,
      0,
      0,
      totalBefore,
    );
    if (this.enableTimingDiagnostics) {
      this.diagnostics.beamConstraintTimeMs = structuralNowMs() - tMetricsStart;
      this.diagnostics.totalStepTimeMs = structuralNowMs() - tStart;
    }

    return cloneStructuralDiagnostics(this.diagnostics);
  }

  public getDiagnostics(): StructuralDiagnosticsSnapshot {
    return cloneStructuralDiagnostics(this.diagnostics);
  }

  public createSnapshot(mode: StructuralSimulationMode = 'structural_prototype'): StructuralSnapshot {
    return {
      mode,
      stabilityStatus: this.diagnostics.stabilityStatus,
      nodes: this.graph.createNodeSnapshots(),
      beams: this.graph.createBeamSnapshots(),
      mountPoints: this.mountMappings.length > 0 ? this.createMountPointSnapshots() : undefined,
      maxBendingAngleRad: this.bendingState.maxAbsAngleDeviationRad,
      maxTorsionalTwistRad: this.torsionState.maxAbsTwistDeviationRad,
    };
  }

  public reset(): void {
    this.graph.reset();
    this.tickCount = 0;
    this.fractureEvents.length = 0;
    this.lastBrokenCount = 0;
    this.totalNearZeroGuards = 0;
    this.totalNonFiniteGuards = 0;
    this.totalClampedCorrections = 0;
    this.bendingState.lambdas.fill(0);
    this.bendingState.currentAnglesRad.fill(0);
    this.bendingState.angleDeviationsRad.fill(0);
    this.bendingState.potentialEnergyJ = 0;
    this.bendingState.maxAbsAngleDeviationRad = 0;
    this.bendingState.singularityGuards = 0;
    this.torsionState.lambdas.fill(0);
    this.torsionState.currentTwistRad.fill(0);
    this.torsionState.twistDeviationsRad.fill(0);
    this.torsionState.potentialEnergyJ = 0;
    this.torsionState.maxAbsTwistDeviationRad = 0;
    this.torsionState.singularityGuards = 0;
    this.cachedComponentCount = findConnectedComponents(this.graph, false).length;
    this.rebaselineEnergy();
    this.refreshReadOnlyMetrics(0, 0, 0, 0, 0, 0, 0, 0);
  }

  private refreshReadOnlyMetrics(
    nodeUpdateTimeMs: number,
    beamConstraintTimeMs: number,
    constraintSolverTimeMs: number,
    bendingSolveTimeMs: number,
    torsionalSolveTimeMs: number,
    plasticityUpdateTimeMs: number,
    fractureUpdateTimeMs: number,
    totalStepTimeMs: number,
  ): void {
    const tPF = this.enableTimingDiagnostics ? structuralNowMs() : 0;
    const beamSummary = updateBeamMetricsAndStates(
      this.graph,
      this.config.enableBeamBreaking,
      this.config.enablePlasticity,
    );
    this.plasticWorkJ += beamSummary.newPlasticWorkJ;
    this.fractureEnergyJ += beamSummary.newFractureEnergyJ;
    const pfTime = this.enableTimingDiagnostics ? structuralNowMs() - tPF : 0;

    let fracTime = fractureUpdateTimeMs;
    if (beamSummary.newlyBrokenIndices.length > 0 || beamSummary.brokenCount !== this.lastBrokenCount) {
      const tFr = this.enableTimingDiagnostics ? structuralNowMs() : 0;
      this.cachedComponentCount = findConnectedComponents(this.graph, false).length;
      this.lastBrokenCount = beamSummary.brokenCount;
      for (const item of beamSummary.newlyBrokenIndices) {
        const i = item.idx;
        this.fractureEvents.push({
          tick: this.tickCount,
          beamId: this.graph.beamSpecs[i].id,
          cause: item.cause,
          strain: this.graph.beamStrain[i],
          plasticStrain: this.graph.beamPlasticStrain[i],
          axialForceN: this.graph.beamAxialForce[i],
          stressEstimatePa: this.graph.beamStressEstimate[i],
          connectedComponentsAfter: this.cachedComponentCount,
        });
      }
      if (this.enableTimingDiagnostics) fracTime = structuralNowMs() - tFr;
    }

    updateBendingMetrics(this.graph, this.bendingConstraints, this.bendingState, this.config.minBeamLengthM);
    updateTorsionMetrics(this.graph, this.torsionConstraints, this.torsionState);

    let maxDisp = 0;
    for (let i = 0; i < this.graph.nodeCount; i += 1) {
      const d = this.graph.getNodeDisplacementM(i);
      if (d > maxDisp) maxDisp = d;
    }

    const mountOffsets = this.computeMountOffsets();
    const mountMags: [number, number, number, number] = [
      Math.hypot(mountOffsets[0].x, mountOffsets[0].y, mountOffsets[0].z),
      Math.hypot(mountOffsets[1].x, mountOffsets[1].y, mountOffsets[1].z),
      Math.hypot(mountOffsets[2].x, mountOffsets[2].y, mountOffsets[2].z),
      Math.hypot(mountOffsets[3].x, mountOffsets[3].y, mountOffsets[3].z),
    ];

    const stability = evaluateStructuralStability(
      this.graph,
      this.config,
      this.passStats.nearZeroLengthGuards + this.bendingState.singularityGuards + this.torsionState.singularityGuards,
      this.passStats.nonFiniteGuards,
    );

    const energy = computeInstantaneousEnergy(
      this.graph,
      this.config.gravityZMS2,
      this.externalWorkJ,
      this.dampingEnergyLossJ,
      this.initialTotalEnergyJ,
      this.bendingState.potentialEnergyJ,
      this.torsionState.potentialEnergyJ,
      this.plasticWorkJ,
      {
        axialDampingEnergyLossJ: this.axialDampingEnergyLossJ,
        bendingDampingEnergyLossJ: this.bendingDampingEnergyLossJ,
        torsionalDampingEnergyLossJ: this.torsionalDampingEnergyLossJ,
        fractureEnergyJ: this.fractureEnergyJ,
      },
    );

    this.diagnostics = {
      nodeCount: this.graph.nodeCount,
      dynamicNodeCount: this.graph.dynamicNodeCount,
      fixedNodeCount: this.graph.fixedNodeCount,
      beamCount: this.graph.beamCount,
      bendingConstraintCount: this.bendingConstraints.length,
      torsionalConstraintCount: this.torsionConstraints.length,
      activeConstraintCount:
        beamSummary.intactCount + beamSummary.yieldedCount + this.bendingConstraints.length + this.torsionConstraints.length,
      intactBeamCount: beamSummary.intactCount,
      yieldedBeamCount: beamSummary.yieldedCount,
      brokenBeamCount: beamSummary.brokenCount,
      fractureEventsCount: this.fractureEvents.length,
      connectedComponentCount: this.cachedComponentCount,
      maxNodeDisplacementM: maxDisp,
      maxAbsStrain: beamSummary.maxAbsStrain,
      maxPlasticStrain: beamSummary.maxPlasticStrain,
      maxBendingAngleRad: this.bendingState.maxAbsAngleDeviationRad,
      maxTorsionalTwistRad: this.torsionState.maxAbsTwistDeviationRad,
      maxTensionN: beamSummary.maxTensionN,
      maxCompressionN: beamSummary.maxCompressionN,
      maxStressEstimatePa: beamSummary.maxStressEstimatePa,
      nearZeroLengthGuards: this.totalNearZeroGuards,
      nonFiniteGuards: this.totalNonFiniteGuards,
      clampedCorrections: this.totalClampedCorrections,
      stabilityStatus: stability.status,
      stabilityReasons: stability.reasons,
      nodeUpdateTimeMs,
      beamConstraintTimeMs,
      constraintSolverTimeMs,
      bendingSolveTimeMs,
      torsionalSolveTimeMs,
      plasticityUpdateTimeMs: plasticityUpdateTimeMs + pfTime,
      fractureUpdateTimeMs: fracTime,
      syncTimeMs: 0,
      bridgeTimeMs: 0,
      totalStepTimeMs,
      mountDisplacementsM: mountMags,
      energy,
    };
  }
}
