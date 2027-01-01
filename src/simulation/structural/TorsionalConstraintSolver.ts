import type { StructuralGraph } from './StructuralGraph';
import type { StructuralTorsionConstraintSpec } from './StructuralTypes';

export interface CompiledTorsionConstraint {
  readonly id: string;
  readonly idxFL: number;
  readonly idxFR: number;
  readonly idxRL: number;
  readonly idxRR: number;
  readonly stiffnessNmPerRad: number;
  readonly dampingNmSPerRad: number;
  readonly restTwistAngleRad: number;
  readonly groupId: string;
}

export interface TorsionPassState {
  lambdas: Float64Array;
  currentTwistRad: Float64Array;
  twistDeviationsRad: Float64Array;
  potentialEnergyJ: number;
  maxAbsTwistDeviationRad: number;
  singularityGuards: number;
}

export function measureTwistRad(
  arr: Float64Array,
  idxFL: number,
  idxFR: number,
  idxRL: number,
  idxRR: number,
): { valid: boolean; twistRad: number; ax: number; ay: number; az: number; fpx: number; fpy: number; fpz: number; rpx: number; rpy: number; rpz: number; rf: number; rr: number } {
  const oFL = idxFL * 3;
  const oFR = idxFR * 3;
  const oRL = idxRL * 3;
  const oRR = idxRR * 3;

  const fcx = (arr[oFL] + arr[oFR]) * 0.5;
  const fcy = (arr[oFL + 1] + arr[oFR + 1]) * 0.5;
  const fcz = (arr[oFL + 2] + arr[oFR + 2]) * 0.5;

  const rcx = (arr[oRL] + arr[oRR]) * 0.5;
  const rcy = (arr[oRL + 1] + arr[oRR + 1]) * 0.5;
  const rcz = (arr[oRL + 2] + arr[oRR + 2]) * 0.5;

  // Longitudinal axis unit vector (rear -> front)
  let ax = fcx - rcx;
  let ay = fcy - rcy;
  let az = fcz - rcz;
  const aLen = Math.sqrt(ax * ax + ay * ay + az * az);
  if (aLen < 1e-6 || !Number.isFinite(aLen)) {
    return { valid: false, twistRad: 0, ax: 1, ay: 0, az: 0, fpx: 0, fpy: 1, fpz: 0, rpx: 0, rpy: 1, rpz: 0, rf: 0, rr: 0 };
  }
  ax /= aLen; ay /= aLen; az /= aLen;

  // Front transverse vector (FR -> FL) projected perpendicular to longitudinal axis
  const vfx = arr[oFL] - arr[oFR];
  const vfy = arr[oFL + 1] - arr[oFR + 1];
  const vfz = arr[oFL + 2] - arr[oFR + 2];
  const fd = vfx * ax + vfy * ay + vfz * az;
  let fpx = vfx - fd * ax;
  let fpy = vfy - fd * ay;
  let fpz = vfz - fd * az;
  const fLen = Math.sqrt(fpx * fpx + fpy * fpy + fpz * fpz);

  // Rear transverse vector (RR -> RL) projected perpendicular to longitudinal axis
  const vrx = arr[oRL] - arr[oRR];
  const vry = arr[oRL + 1] - arr[oRR + 1];
  const vrz = arr[oRL + 2] - arr[oRR + 2];
  const rd = vrx * ax + vry * ay + vrz * az;
  let rpx = vrx - rd * ax;
  let rpy = vry - rd * ay;
  let rpz = vrz - rd * az;
  const rLen = Math.sqrt(rpx * rpx + rpy * rpy + rpz * rpz);

  if (fLen < 1e-6 || rLen < 1e-6 || !Number.isFinite(fLen) || !Number.isFinite(rLen)) {
    return { valid: false, twistRad: 0, ax, ay, az, fpx: 0, fpy: 1, fpz: 0, rpx: 0, rpy: 1, rpz: 0, rf: 0, rr: 0 };
  }
  fpx /= fLen; fpy /= fLen; fpz /= fLen;
  rpx /= rLen; rpy /= rLen; rpz /= rLen;

  // Signed twist angle between front and rear transverse planes around longitudinal axis
  const cx = fpy * rpz - fpz * rpy;
  const cy = fpz * rpx - fpx * rpz;
  const cz = fpx * rpy - fpy * rpx;
  const sinPhi = cx * ax + cy * ay + cz * az;
  const cosPhi = fpx * rpx + fpy * rpy + fpz * rpz;
  return {
    valid: true,
    twistRad: Math.atan2(sinPhi, cosPhi),
    ax, ay, az,
    fpx, fpy, fpz,
    rpx, rpy, rpz,
    rf: fLen * 0.5,
    rr: rLen * 0.5,
  };
}

export function compileTorsionConstraints(
  graph: StructuralGraph,
  specs: readonly StructuralTorsionConstraintSpec[],
): CompiledTorsionConstraint[] {
  const seen = new Set<string>();
  const sorted = [...specs].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const out: CompiledTorsionConstraint[] = [];

  for (const s of sorted) {
    if (!s.id || seen.has(s.id)) {
      throw new RangeError(`Invalid or duplicate torsion constraint id '${s.id}'.`);
    }
    seen.add(s.id);
    if (!Number.isFinite(s.stiffnessNmPerRad) || s.stiffnessNmPerRad <= 0) {
      throw new RangeError(`TorsionConstraint(${s.id}).stiffnessNmPerRad must be finite and > 0.`);
    }
    if (!Number.isFinite(s.dampingNmSPerRad) || s.dampingNmSPerRad < 0) {
      throw new RangeError(`TorsionConstraint(${s.id}).dampingNmSPerRad must be finite and >= 0.`);
    }

    const idxFL = graph.getNodeIndex(s.frontLeftNodeId);
    const idxFR = graph.getNodeIndex(s.frontRightNodeId);
    const idxRL = graph.getNodeIndex(s.rearLeftNodeId);
    const idxRR = graph.getNodeIndex(s.rearRightNodeId);
    if (idxFL < 0 || idxFR < 0 || idxRL < 0 || idxRR < 0) {
      throw new RangeError(`TorsionConstraint(${s.id}) references missing node(s).`);
    }
    if (new Set([idxFL, idxFR, idxRL, idxRR]).size !== 4) {
      throw new RangeError(`TorsionConstraint(${s.id}) must reference 4 distinct nodes.`);
    }

    const restMeasure = measureTwistRad(graph.restPos, idxFL, idxFR, idxRL, idxRR);
    if (!restMeasure.valid) {
      throw new RangeError(`TorsionConstraint(${s.id}) has degenerate rest cross-sections.`);
    }

    out.push({
      id: s.id,
      idxFL,
      idxFR,
      idxRL,
      idxRR,
      stiffnessNmPerRad: s.stiffnessNmPerRad,
      dampingNmSPerRad: s.dampingNmSPerRad,
      restTwistAngleRad: s.restTwistAngleRad ?? restMeasure.twistRad,
      groupId: s.groupId ?? 'torsion',
    });
  }

  return out;
}

export function createTorsionPassState(count: number): TorsionPassState {
  return {
    lambdas: new Float64Array(count),
    currentTwistRad: new Float64Array(count),
    twistDeviationsRad: new Float64Array(count),
    potentialEnergyJ: 0,
    maxAbsTwistDeviationRad: 0,
    singularityGuards: 0,
  };
}

/**
 * Solves one deterministic Gauss-Seidel XPBD iteration of torsional twist constraints.
 *
 * Applies equal-and-opposite twisting couples to the front pair (FL, FR) and rear
 * pair (RL, RR) strictly in the plane perpendicular to the longitudinal axis aHat,
 * preserving linear momentum and rejecting axial elongation artifacts.
 */
export function solveTorsionConstraintsIteration(
  graph: StructuralGraph,
  constraints: readonly CompiledTorsionConstraint[],
  state: TorsionPassState,
  dtSubS: number,
  maxCorrectionM: number,
): void {
  const dtSq = dtSubS * dtSubS;
  const pos = graph.pos;
  const prevPos = graph.prevPos;
  const invMass = graph.invMass;
  const lambdas = state.lambdas;

  for (let i = 0; i < constraints.length; i += 1) {
    const tc = constraints[i];
    const wFL = invMass[tc.idxFL];
    const wFR = invMass[tc.idxFR];
    const wRL = invMass[tc.idxRL];
    const wRR = invMass[tc.idxRR];
    if (wFL + wFR + wRL + wRR <= 0) continue;

    const m = measureTwistRad(pos, tc.idxFL, tc.idxFR, tc.idxRL, tc.idxRR);
    if (!m.valid || m.rf < 1e-4 || m.rr < 1e-4) {
      state.singularityGuards += 1;
      continue;
    }

    // Wrap difference cleanly into [-PI, PI]
    let C = m.twistRad - tc.restTwistAngleRad;
    if (C > Math.PI) C -= Math.PI * 2;
    if (C < -Math.PI) C += Math.PI * 2;

    // Tangential unit vectors t = aHat × pHat (positive rotation around +aHat)
    const tFx = m.ay * m.fpz - m.az * m.fpy;
    const tFy = m.az * m.fpx - m.ax * m.fpz;
    const tFz = m.ax * m.fpy - m.ay * m.fpx;

    const tRx = m.ay * m.rpz - m.az * m.rpy;
    const tRy = m.az * m.rpx - m.ax * m.rpz;
    const tRz = m.ax * m.rpy - m.ay * m.rpx;

    const alphaTilde = 1 / (tc.stiffnessNmPerRad * dtSq);
    const gamma = tc.dampingNmSPerRad > 0 ? tc.dampingNmSPerRad / (tc.stiffnessNmPerRad * dtSubS) : 0;

    let dPhiVel = 0;
    if (gamma > 0) {
      const mPrev = measureTwistRad(prevPos, tc.idxFL, tc.idxFR, tc.idxRL, tc.idxRR);
      if (mPrev.valid) {
        let dPhi = m.twistRad - mPrev.twistRad;
        if (dPhi > Math.PI) dPhi -= Math.PI * 2;
        if (dPhi < -Math.PI) dPhi += Math.PI * 2;
        dPhiVel = gamma * dPhi;
      }
    }

    // Effective rotational inverse inertia: sum (w_k / (2 * r)^2)
    // Using grad_FL = -tF / (2*rf), grad_FR = +tF / (2*rf), grad_RL = +tR / (2*rr), grad_RR = -tR / (2*rr)
    const gF = 0.5 / m.rf;
    const gR = 0.5 / m.rr;
    const wEff = (wFL + wFR) * gF * gF + (wRL + wRR) * gR * gR;
    const denom = (1 + gamma) * wEff + alphaTilde;
    if (denom <= 1e-18 || !Number.isFinite(denom)) {
      state.singularityGuards += 1;
      continue;
    }

    let dLambda = (-C - alphaTilde * lambdas[i] - dPhiVel) / denom;
    if (!Number.isFinite(dLambda)) {
      state.singularityGuards += 1;
      continue;
    }

    // Bounded per-node displacement magnitude
    const maxStep = Math.max(
      Math.abs(wFL * gF * dLambda),
      Math.abs(wFR * gF * dLambda),
      Math.abs(wRL * gR * dLambda),
      Math.abs(wRR * gR * dLambda),
    );
    if (maxStep > maxCorrectionM && maxStep > 1e-12) {
      dLambda *= maxCorrectionM / maxStep;
    }
    lambdas[i] += dLambda;

    // Front pair rotated in direction that reduces phi = angle(front -> rear)
    // Because twistRad = atan2((f x r)·a, f·r), rotating f toward +tF decreases phi,
    // rotating r toward -tR decreases phi -> grad(phi) = [-tF*gF, +tF*gF, +tR*gR, -tR*gR].
    const oFL = tc.idxFL * 3;
    const oFR = tc.idxFR * 3;
    const oRL = tc.idxRL * 3;
    const oRR = tc.idxRR * 3;

    if (wFL > 0) {
      const s = -wFL * gF * dLambda;
      pos[oFL] += tFx * s; pos[oFL + 1] += tFy * s; pos[oFL + 2] += tFz * s;
    }
    if (wFR > 0) {
      const s = wFR * gF * dLambda;
      pos[oFR] += tFx * s; pos[oFR + 1] += tFy * s; pos[oFR + 2] += tFz * s;
    }
    if (wRL > 0) {
      const s = wRL * gR * dLambda;
      pos[oRL] += tRx * s; pos[oRL + 1] += tRy * s; pos[oRL + 2] += tRz * s;
    }
    if (wRR > 0) {
      const s = -wRR * gR * dLambda;
      pos[oRR] += tRx * s; pos[oRR + 1] += tRy * s; pos[oRR + 2] += tRz * s;
    }
  }
}

export function updateTorsionMetrics(
  graph: StructuralGraph,
  constraints: readonly CompiledTorsionConstraint[],
  state: TorsionPassState,
): void {
  let energy = 0;
  let maxTwist = 0;
  for (let i = 0; i < constraints.length; i += 1) {
    const tc = constraints[i];
    const m = measureTwistRad(graph.pos, tc.idxFL, tc.idxFR, tc.idxRL, tc.idxRR);
    if (!m.valid) {
      state.singularityGuards += 1;
      continue;
    }
    let dev = m.twistRad - tc.restTwistAngleRad;
    if (dev > Math.PI) dev -= Math.PI * 2;
    if (dev < -Math.PI) dev += Math.PI * 2;
    state.currentTwistRad[i] = m.twistRad;
    state.twistDeviationsRad[i] = dev;
    if (Math.abs(dev) > maxTwist) maxTwist = Math.abs(dev);
    energy += 0.5 * tc.stiffnessNmPerRad * dev * dev;
  }
  state.potentialEnergyJ = energy;
  state.maxAbsTwistDeviationRad = maxTwist;
}
