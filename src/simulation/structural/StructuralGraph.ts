import { getStructuralMaterial } from './StructuralMaterial';
import { computeAxialStiffnessNM, validateStructuralBeamSpec } from './StructuralBeam';
import { validateStructuralNodeSpec } from './StructuralNode';
import type {
  StructuralBeamMode,
  StructuralBeamSnapshot,
  StructuralBeamSpec,
  StructuralBeamState,
  StructuralMaterial,
  StructuralNodeCollisionMeta,
  StructuralNodeSnapshot,
  StructuralNodeSpec,
} from './StructuralTypes';
import type { Vec3 } from '../dynamics/CoordinateTransforms';

export const BEAM_MODE_CODE: Readonly<Record<StructuralBeamMode, number>> = Object.freeze({
  normal: 0,
  tension_only: 1,
  compression_only: 2,
  link: 3,
});

export const BEAM_STATE_CODE: Readonly<Record<StructuralBeamState, number>> = Object.freeze({
  intact: 0,
  yield_tension: 1,
  yield_compression: 2,
  broken: 3,
});

const CODE_TO_BEAM_MODE: readonly StructuralBeamMode[] = [
  'normal',
  'tension_only',
  'compression_only',
  'link',
];

const CODE_TO_BEAM_STATE: readonly StructuralBeamState[] = [
  'intact',
  'yield_tension',
  'yield_compression',
  'broken',
];

/**
 * Data-oriented, deterministically ordered structural node-and-beam graph.
 *
 * Uses packed Float64Array / Int32Array / Uint8Array buffers so XPBD simulation
 * ticks allocate zero garbage and iterate in deterministic sorted ID order.
 * Topology mutations rebuild index maps cleanly and reject invalid references.
 */
export class StructuralGraph {
  // Authoritative specs sorted deterministically by ID
  public readonly nodeSpecs: StructuralNodeSpec[];
  public readonly beamSpecs: StructuralBeamSpec[];
  public readonly materials: ReadonlyMap<string, StructuralMaterial>;

  private readonly nodeIndexById = new Map<string, number>();
  private readonly beamIndexById = new Map<string, number>();

  public readonly nodeCount: number;
  public readonly beamCount: number;

  // Packed node arrays (length = nodeCount or nodeCount * 3)
  public readonly pos: Float64Array;
  public readonly prevPos: Float64Array;
  public readonly restPos: Float64Array;
  public readonly vel: Float64Array;
  public readonly force: Float64Array;
  public readonly mass: Float64Array;
  public readonly invMass: Float64Array;
  public readonly isFixed: Uint8Array;
  public readonly nodeCollisionMeta: (StructuralNodeCollisionMeta | undefined)[];

  // Packed beam arrays (length = beamCount)
  public readonly beamNodeA: Int32Array;
  public readonly beamNodeB: Int32Array;
  public readonly beamRestLen: Float64Array;
  public readonly beamInitialRestLen: Float64Array;
  public readonly beamCurrentLen: Float64Array;
  public readonly beamStiffness: Float64Array;
  public readonly beamDamping: Float64Array;
  public readonly beamArea: Float64Array;
  public readonly beamMaxTension: Float64Array;
  public readonly beamMaxCompression: Float64Array;
  public readonly beamBreakStrain: Float64Array; // NaN means no break threshold
  public readonly beamHardeningRatio: Float64Array;
  public readonly beamFractureStressMult: Float64Array;
  public readonly beamPlasticStrain: Float64Array;
  public readonly beamElasticStrain: Float64Array;
  public readonly beamAccumulatedDamage: Float64Array;
  public readonly beamMode: Uint8Array;
  public readonly beamState: Uint8Array;
  public readonly beamLambda: Float64Array; // XPBD accumulated Lagrange multiplier
  public readonly beamStrain: Float64Array;
  public readonly beamAxialForce: Float64Array;
  public readonly beamStressEstimate: Float64Array;

  // Adjacency lists built deterministically (node index -> connected beam indices)
  public readonly nodeToBeams: readonly (readonly number[])[];

  public readonly dynamicNodeCount: number;
  public readonly fixedNodeCount: number;
  public readonly totalMassKg: number;

  constructor(
    nodes: readonly StructuralNodeSpec[],
    beams: readonly StructuralBeamSpec[],
    materials: Readonly<Record<string, StructuralMaterial>> = {},
  ) {
    const matMap = new Map<string, StructuralMaterial>();
    for (const [k, v] of Object.entries(materials)) {
      matMap.set(k, v);
    }
    this.materials = matMap;

    // 1. Validate & deduplicate nodes, then sort deterministically by ID
    const seenNodeIds = new Set<string>();
    const validatedNodes: StructuralNodeSpec[] = [];
    for (const raw of nodes) {
      const n = validateStructuralNodeSpec(raw);
      if (seenNodeIds.has(n.id)) {
        throw new RangeError(`Duplicate structural node id '${n.id}'.`);
      }
      seenNodeIds.add(n.id);
      validatedNodes.push({
        ...n,
        position: { ...n.position },
        restPosition: n.restPosition ? { ...n.restPosition } : { ...n.position },
        velocity: n.velocity ? { ...n.velocity } : { x: 0, y: 0, z: 0 },
        isFixed: Boolean(n.isFixed),
      });
    }
    validatedNodes.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

    this.nodeSpecs = validatedNodes;
    this.nodeCount = validatedNodes.length;
    for (let i = 0; i < this.nodeCount; i += 1) {
      this.nodeIndexById.set(validatedNodes[i].id, i);
    }

    // 2. Validate & deduplicate beams, check endpoints exist, sort deterministically by ID
    const seenBeamIds = new Set<string>();
    const validatedBeams: StructuralBeamSpec[] = [];
    for (const raw of beams) {
      const b = validateStructuralBeamSpec(raw);
      if (seenBeamIds.has(b.id)) {
        throw new RangeError(`Duplicate structural beam id '${b.id}'.`);
      }
      if (!this.nodeIndexById.has(b.nodeAId)) {
        throw new RangeError(`StructuralBeam(${b.id}) references missing nodeAId '${b.nodeAId}'.`);
      }
      if (!this.nodeIndexById.has(b.nodeBId)) {
        throw new RangeError(`StructuralBeam(${b.id}) references missing nodeBId '${b.nodeBId}'.`);
      }
      seenBeamIds.add(b.id);
      validatedBeams.push({ ...b, mode: b.mode ?? 'normal' });
    }
    validatedBeams.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

    this.beamSpecs = validatedBeams;
    this.beamCount = validatedBeams.length;
    for (let i = 0; i < this.beamCount; i += 1) {
      this.beamIndexById.set(validatedBeams[i].id, i);
    }

    // 3. Allocate packed typed arrays for nodes
    this.pos = new Float64Array(this.nodeCount * 3);
    this.prevPos = new Float64Array(this.nodeCount * 3);
    this.restPos = new Float64Array(this.nodeCount * 3);
    this.vel = new Float64Array(this.nodeCount * 3);
    this.force = new Float64Array(this.nodeCount * 3);
    this.mass = new Float64Array(this.nodeCount);
    this.invMass = new Float64Array(this.nodeCount);
    this.isFixed = new Uint8Array(this.nodeCount);
    this.nodeCollisionMeta = new Array(this.nodeCount);

    let dynCount = 0;
    let fixCount = 0;
    let totalMass = 0;
    for (let i = 0; i < this.nodeCount; i += 1) {
      const n = validatedNodes[i];
      const o = i * 3;
      const rest = n.restPosition!;
      const vel = n.velocity!;
      this.pos[o] = n.position.x;
      this.pos[o + 1] = n.position.y;
      this.pos[o + 2] = n.position.z;
      this.prevPos[o] = n.position.x;
      this.prevPos[o + 1] = n.position.y;
      this.prevPos[o + 2] = n.position.z;
      this.restPos[o] = rest.x;
      this.restPos[o + 1] = rest.y;
      this.restPos[o + 2] = rest.z;
      this.vel[o] = vel.x;
      this.vel[o + 1] = vel.y;
      this.vel[o + 2] = vel.z;
      this.mass[i] = n.massKg;
      if (n.isFixed) {
        this.isFixed[i] = 1;
        this.invMass[i] = 0;
        fixCount += 1;
      } else {
        this.isFixed[i] = 0;
        this.invMass[i] = 1 / n.massKg;
        dynCount += 1;
      }
      totalMass += n.massKg;
      this.nodeCollisionMeta[i] = n.collision;
    }
    this.dynamicNodeCount = dynCount;
    this.fixedNodeCount = fixCount;
    this.totalMassKg = totalMass;

    // 4. Allocate packed typed arrays for beams & build adjacency list
    this.beamNodeA = new Int32Array(this.beamCount);
    this.beamNodeB = new Int32Array(this.beamCount);
    this.beamRestLen = new Float64Array(this.beamCount);
    this.beamInitialRestLen = new Float64Array(this.beamCount);
    this.beamCurrentLen = new Float64Array(this.beamCount);
    this.beamStiffness = new Float64Array(this.beamCount);
    this.beamDamping = new Float64Array(this.beamCount);
    this.beamArea = new Float64Array(this.beamCount);
    this.beamMaxTension = new Float64Array(this.beamCount);
    this.beamMaxCompression = new Float64Array(this.beamCount);
    this.beamBreakStrain = new Float64Array(this.beamCount);
    this.beamHardeningRatio = new Float64Array(this.beamCount);
    this.beamFractureStressMult = new Float64Array(this.beamCount);
    this.beamPlasticStrain = new Float64Array(this.beamCount);
    this.beamElasticStrain = new Float64Array(this.beamCount);
    this.beamAccumulatedDamage = new Float64Array(this.beamCount);
    this.beamMode = new Uint8Array(this.beamCount);
    this.beamState = new Uint8Array(this.beamCount);
    this.beamLambda = new Float64Array(this.beamCount);
    this.beamStrain = new Float64Array(this.beamCount);
    this.beamAxialForce = new Float64Array(this.beamCount);
    this.beamStressEstimate = new Float64Array(this.beamCount);

    const adj: number[][] = Array.from({ length: this.nodeCount }, () => []);

    for (let i = 0; i < this.beamCount; i += 1) {
      const b = validatedBeams[i];
      const idxA = this.nodeIndexById.get(b.nodeAId)!;
      const idxB = this.nodeIndexById.get(b.nodeBId)!;
      this.beamNodeA[i] = idxA;
      this.beamNodeB[i] = idxB;

      const oA = idxA * 3;
      const oB = idxB * 3;
      const rdx = this.restPos[oB] - this.restPos[oA];
      const rdy = this.restPos[oB + 1] - this.restPos[oA + 1];
      const rdz = this.restPos[oB + 2] - this.restPos[oA + 2];
      const computedRestLen = Math.sqrt(rdx * rdx + rdy * rdy + rdz * rdz);
      const restLen = b.restLengthM ?? computedRestLen;
      if (!Number.isFinite(restLen) || restLen <= 1e-8) {
        throw new RangeError(
          `StructuralBeam(${b.id}) has near-zero rest length (${restLen}). Supply explicit positive restLengthM or separate nodes.`,
        );
      }

      const pdx = this.pos[oB] - this.pos[oA];
      const pdy = this.pos[oB + 1] - this.pos[oA + 1];
      const pdz = this.pos[oB + 2] - this.pos[oA + 2];
      const curLen = Math.sqrt(pdx * pdx + pdy * pdy + pdz * pdz);

      let stiffness = b.stiffnessNM;
      if (stiffness === undefined) {
        const mat = b.materialId
          ? (this.materials.get(b.materialId) ?? getStructuralMaterial(b.materialId))
          : undefined;
        if (!mat || !b.crossSectionAreaM2) {
          throw new RangeError(
            `StructuralBeam(${b.id}) must provide stiffnessNM OR both valid materialId and crossSectionAreaM2.`,
          );
        }
        stiffness = computeAxialStiffnessNM(mat, b.crossSectionAreaM2, restLen);
      }

      this.beamRestLen[i] = restLen;
      this.beamInitialRestLen[i] = restLen;
      this.beamCurrentLen[i] = curLen;
      this.beamStiffness[i] = stiffness;
      this.beamDamping[i] = b.dampingNSM;
      this.beamArea[i] = b.crossSectionAreaM2 ?? 0;
      this.beamMaxTension[i] = b.maxTensionN;
      this.beamMaxCompression[i] = b.maxCompressionN;
      this.beamBreakStrain[i] = b.breakStrain ?? Number.NaN;
      const matForHardening = b.materialId
        ? (this.materials.get(b.materialId) ?? getStructuralMaterial(b.materialId))
        : undefined;
      this.beamHardeningRatio[i] = Math.max(0, Math.min(0.95, b.hardeningRatio ?? matForHardening?.hardeningRatio ?? 0.15));
      this.beamFractureStressMult[i] = Math.max(1.05, b.fractureStressMultiplier ?? 1.8);
      this.beamPlasticStrain[i] = 0;
      this.beamElasticStrain[i] = (curLen - restLen) / restLen;
      this.beamAccumulatedDamage[i] = 0;
      this.beamMode[i] = BEAM_MODE_CODE[b.mode ?? 'normal'];
      this.beamState[i] = BEAM_STATE_CODE.intact;
      this.beamLambda[i] = 0;
      this.beamStrain[i] = (curLen - restLen) / restLen;
      this.beamAxialForce[i] = 0;
      this.beamStressEstimate[i] = 0;

      adj[idxA].push(i);
      adj[idxB].push(i);
    }

    this.nodeToBeams = adj;
  }

  public getNodeIndex(id: string): number {
    const idx = this.nodeIndexById.get(id);
    return idx === undefined ? -1 : idx;
  }

  public getBeamIndex(id: string): number {
    const idx = this.beamIndexById.get(id);
    return idx === undefined ? -1 : idx;
  }

  public hasNode(id: string): boolean {
    return this.nodeIndexById.has(id);
  }

  public hasBeam(id: string): boolean {
    return this.beamIndexById.has(id);
  }

  public getNodePosition(idOrIndex: string | number): Vec3 {
    const idx = typeof idOrIndex === 'string' ? this.getNodeIndex(idOrIndex) : idOrIndex;
    if (idx < 0 || idx >= this.nodeCount) {
      throw new RangeError(`Invalid structural node reference: ${idOrIndex}.`);
    }
    const o = idx * 3;
    return { x: this.pos[o], y: this.pos[o + 1], z: this.pos[o + 2] };
  }

  public getNodeVelocity(idOrIndex: string | number): Vec3 {
    const idx = typeof idOrIndex === 'string' ? this.getNodeIndex(idOrIndex) : idOrIndex;
    if (idx < 0 || idx >= this.nodeCount) {
      throw new RangeError(`Invalid structural node reference: ${idOrIndex}.`);
    }
    const o = idx * 3;
    return { x: this.vel[o], y: this.vel[o + 1], z: this.vel[o + 2] };
  }

  public getNodeDisplacementM(idx: number): number {
    const o = idx * 3;
    const dx = this.pos[o] - this.restPos[o];
    const dy = this.pos[o + 1] - this.restPos[o + 1];
    const dz = this.pos[o + 2] - this.restPos[o + 2];
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }

  public setNodePosition(idOrIndex: string | number, p: Vec3): void {
    const idx = typeof idOrIndex === 'string' ? this.getNodeIndex(idOrIndex) : idOrIndex;
    if (idx < 0 || idx >= this.nodeCount) {
      throw new RangeError(`Invalid structural node reference: ${idOrIndex}.`);
    }
    const o = idx * 3;
    this.pos[o] = p.x;
    this.pos[o + 1] = p.y;
    this.pos[o + 2] = p.z;
    this.prevPos[o] = p.x;
    this.prevPos[o + 1] = p.y;
    this.prevPos[o + 2] = p.z;
  }

  public setNodeVelocity(idOrIndex: string | number, v: Vec3): void {
    const idx = typeof idOrIndex === 'string' ? this.getNodeIndex(idOrIndex) : idOrIndex;
    if (idx < 0 || idx >= this.nodeCount) {
      throw new RangeError(`Invalid structural node reference: ${idOrIndex}.`);
    }
    const o = idx * 3;
    this.vel[o] = v.x;
    this.vel[o + 1] = v.y;
    this.vel[o + 2] = v.z;
  }

  public addNodeForce(idOrIndex: string | number, f: Vec3): void {
    const idx = typeof idOrIndex === 'string' ? this.getNodeIndex(idOrIndex) : idOrIndex;
    if (idx < 0 || idx >= this.nodeCount) {
      throw new RangeError(`Invalid structural node reference: ${idOrIndex}.`);
    }
    if (this.isFixed[idx]) return;
    const o = idx * 3;
    this.force[o] += f.x;
    this.force[o + 1] += f.y;
    this.force[o + 2] += f.z;
  }

  public clearForces(): void {
    this.force.fill(0);
  }

  public getBeamState(idx: number): StructuralBeamState {
    return CODE_TO_BEAM_STATE[this.beamState[idx]] ?? 'intact';
  }

  public getBeamMode(idx: number): StructuralBeamMode {
    return CODE_TO_BEAM_MODE[this.beamMode[idx]] ?? 'normal';
  }

  /** Computes exact mass-weighted center of mass of the current deformed graph (ISO 8855). */
  public computeCenterOfMass(dynamicOnly = false): Vec3 {
    let sx = 0;
    let sy = 0;
    let sz = 0;
    let mSum = 0;
    for (let i = 0; i < this.nodeCount; i += 1) {
      if (dynamicOnly && this.isFixed[i]) continue;
      const m = this.mass[i];
      if (m <= 0) continue;
      const o = i * 3;
      sx += this.pos[o] * m;
      sy += this.pos[o + 1] * m;
      sz += this.pos[o + 2] * m;
      mSum += m;
    }
    if (mSum <= 1e-12) return { x: 0, y: 0, z: 0 };
    return { x: sx / mSum, y: sy / mSum, z: sz / mSum };
  }

  /** Restores all nodes & beams strictly to their initial specification state. */
  public reset(): void {
    for (let i = 0; i < this.nodeCount; i += 1) {
      const n = this.nodeSpecs[i];
      const o = i * 3;
      const rest = n.restPosition!;
      const vel = n.velocity!;
      this.pos[o] = n.position.x;
      this.pos[o + 1] = n.position.y;
      this.pos[o + 2] = n.position.z;
      this.prevPos[o] = n.position.x;
      this.prevPos[o + 1] = n.position.y;
      this.prevPos[o + 2] = n.position.z;
      this.restPos[o] = rest.x;
      this.restPos[o + 1] = rest.y;
      this.restPos[o + 2] = rest.z;
      this.vel[o] = vel.x;
      this.vel[o + 1] = vel.y;
      this.vel[o + 2] = vel.z;
      this.force[o] = 0;
      this.force[o + 1] = 0;
      this.force[o + 2] = 0;
    }

    for (let i = 0; i < this.beamCount; i += 1) {
      const idxA = this.beamNodeA[i];
      const idxB = this.beamNodeB[i];
      const oA = idxA * 3;
      const oB = idxB * 3;
      const dx = this.pos[oB] - this.pos[oA];
      const dy = this.pos[oB + 1] - this.pos[oA + 1];
      const dz = this.pos[oB + 2] - this.pos[oA + 2];
      const curLen = Math.sqrt(dx * dx + dy * dy + dz * dz);
      this.beamRestLen[i] = this.beamInitialRestLen[i];
      this.beamCurrentLen[i] = curLen;
      this.beamLambda[i] = 0;
      this.beamState[i] = BEAM_STATE_CODE.intact;
      this.beamPlasticStrain[i] = 0;
      this.beamElasticStrain[i] = (curLen - this.beamInitialRestLen[i]) / this.beamInitialRestLen[i];
      this.beamAccumulatedDamage[i] = 0;
      this.beamStrain[i] = this.beamElasticStrain[i];
      this.beamAxialForce[i] = 0;
      this.beamStressEstimate[i] = 0;
    }
  }

  /** Controlled topology update returning a NEW validated graph without silently corrupting references. */
  public withAddedBeam(beam: StructuralBeamSpec): StructuralGraph {
    return new StructuralGraph(this.nodeSpecs, [...this.beamSpecs, beam], Object.fromEntries(this.materials));
  }

  /** Controlled topology update removing a node and explicitly refusing if beams still reference it. */
  public withRemovedNode(nodeId: string, cascadeBeams = false): StructuralGraph {
    if (!this.hasNode(nodeId)) {
      throw new RangeError(`Cannot remove missing node '${nodeId}'.`);
    }
    const attached = this.beamSpecs.filter((b) => b.nodeAId === nodeId || b.nodeBId === nodeId);
    if (attached.length > 0 && !cascadeBeams) {
      throw new RangeError(
        `Cannot remove node '${nodeId}': still referenced by ${attached.length} beam(s). Pass cascadeBeams=true explicitly.`,
      );
    }
    const nextNodes = this.nodeSpecs.filter((n) => n.id !== nodeId);
    const nextBeams = this.beamSpecs.filter((b) => b.nodeAId !== nodeId && b.nodeBId !== nodeId);
    return new StructuralGraph(nextNodes, nextBeams, Object.fromEntries(this.materials));
  }

  /** Controlled topology update removing a single beam cleanly. */
  public withRemovedBeam(beamId: string): StructuralGraph {
    if (!this.hasBeam(beamId)) {
      throw new RangeError(`Cannot remove missing beam '${beamId}'.`);
    }
    const nextBeams = this.beamSpecs.filter((b) => b.id !== beamId);
    return new StructuralGraph(this.nodeSpecs, nextBeams, Object.fromEntries(this.materials));
  }

  public createNodeSnapshots(): StructuralNodeSnapshot[] {
    const out: StructuralNodeSnapshot[] = new Array(this.nodeCount);
    for (let i = 0; i < this.nodeCount; i += 1) {
      const n = this.nodeSpecs[i];
      const o = i * 3;
      out[i] = {
        id: n.id,
        groupId: n.groupId,
        isFixed: this.isFixed[i] === 1,
        position: { x: this.pos[o], y: this.pos[o + 1], z: this.pos[o + 2] },
        restPosition: { x: this.restPos[o], y: this.restPos[o + 1], z: this.restPos[o + 2] },
        displacementM: this.getNodeDisplacementM(i),
      };
    }
    return out;
  }

  public createBeamSnapshots(): StructuralBeamSnapshot[] {
    const out: StructuralBeamSnapshot[] = new Array(this.beamCount);
    for (let i = 0; i < this.beamCount; i += 1) {
      out[i] = {
        id: this.beamSpecs[i].id,
        nodeAIndex: this.beamNodeA[i],
        nodeBIndex: this.beamNodeB[i],
        restLengthM: this.beamRestLen[i],
        initialRestLengthM: this.beamInitialRestLen[i],
        currentLengthM: this.beamCurrentLen[i],
        strain: this.beamStrain[i],
        plasticStrain: this.beamPlasticStrain[i],
        elasticStrain: this.beamElasticStrain[i],
        accumulatedDamage: this.beamAccumulatedDamage[i],
        axialForceN: this.beamAxialForce[i],
        stressEstimatePa: this.beamStressEstimate[i],
        state: this.getBeamState(i),
        mode: this.getBeamMode(i),
      };
    }
    return out;
  }
}
