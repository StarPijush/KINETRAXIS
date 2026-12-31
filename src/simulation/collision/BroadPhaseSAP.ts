import { aabbsOverlap } from './CollisionGeometry';
import type { CandidatePair, CollisionBody } from './CollisionTypes';

/**
 * Deterministic 1D Sweep-and-Prune (SAP) broad-phase along the ISO 8855 +X axis.
 *
 * Rationale:
 * - Vehicles and driving-range scenes are predominantly spread horizontally along X/Y.
 * - Insertion sort runs in O(n) for nearly-sorted frame-coherent bodies and is strictly
 *   deterministic with an explicit `body.id` tiebreaker.
 * - Eliminates static-static pairs, respects collision layer/mask filtering, and emits
 *   canonical `(idA < idB)` pairs with zero duplicates.
 */
export class BroadPhaseSAP {
  private sortedIndices: number[] = [];
  private candidates: CandidatePair[] = [];
  private lastCandidateCount = 0;

  public computeCandidates(bodies: readonly CollisionBody[]): readonly CandidatePair[] {
    const n = bodies.length;
    this.candidates.length = 0;

    if (n < 2) {
      this.lastCandidateCount = 0;
      return this.candidates;
    }

    // Reuse index array without reallocating when body count is unchanged
    if (this.sortedIndices.length !== n) {
      this.sortedIndices = new Array<number>(n);
      for (let i = 0; i < n; i += 1) {
        this.sortedIndices[i] = i;
      }
    } else {
      // Keep indices valid if bodies were removed/reordered
      for (let i = 0; i < n; i += 1) {
        if (this.sortedIndices[i] >= n) {
          for (let j = 0; j < n; j += 1) {
            this.sortedIndices[j] = j;
          }
          break;
        }
      }
    }

    // Deterministic insertion sort by worldAabb.min.x, tiebreaking by body.id
    for (let i = 1; i < n; i += 1) {
      const keyIdx = this.sortedIndices[i];
      const keyBody = bodies[keyIdx];
      const keyMinX = keyBody.world.worldAabb.min.x;
      const keyId = keyBody.id;

      let j = i - 1;
      while (j >= 0) {
        const curIdx = this.sortedIndices[j];
        const curBody = bodies[curIdx];
        const curMinX = curBody.world.worldAabb.min.x;
        if (curMinX > keyMinX || (curMinX === keyMinX && curBody.id > keyId)) {
          this.sortedIndices[j + 1] = curIdx;
          j -= 1;
        } else {
          break;
        }
      }
      this.sortedIndices[j + 1] = keyIdx;
    }

    // Sweep sorted intervals along X axis
    for (let i = 0; i < n; i += 1) {
      const idxA = this.sortedIndices[i];
      const bodyA = bodies[idxA];
      const aabbA = bodyA.world.worldAabb;
      const maxXA = aabbA.max.x;

      for (let j = i + 1; j < n; j += 1) {
        const idxB = this.sortedIndices[j];
        const bodyB = bodies[idxB];
        const aabbB = bodyB.world.worldAabb;

        // Early exit once B's min.x strictly exceeds A's max.x
        if (aabbB.min.x > maxXA) {
          break;
        }

        // Static-static pairs never produce dynamic collision response
        if (bodyA.mobility === 'static' && bodyB.mobility === 'static') {
          continue;
        }

        // Collision layer / mask filtering
        if ((bodyA.layer & bodyB.mask) === 0 || (bodyB.layer & bodyA.mask) === 0) {
          continue;
        }

        // Confirm full 3D AABB overlap (Y and Z axes)
        if (!aabbsOverlap(aabbA, aabbB)) {
          continue;
        }

        // Canonical pair ordering: bodyAId < bodyBId ensures deterministic contact normals & IDs
        if (bodyA.id < bodyB.id) {
          this.candidates.push({
            bodyAIndex: idxA,
            bodyBIndex: idxB,
            bodyAId: bodyA.id,
            bodyBId: bodyB.id,
          });
        } else {
          this.candidates.push({
            bodyAIndex: idxB,
            bodyBIndex: idxA,
            bodyAId: bodyB.id,
            bodyBId: bodyA.id,
          });
        }
      }
    }

    // Canonicalize candidate pair ordering for strictly deterministic narrow-phase & solver order
    this.candidates.sort((p1, p2) => {
      if (p1.bodyAId !== p2.bodyAId) {
        return p1.bodyAId < p2.bodyAId ? -1 : 1;
      }
      if (p1.bodyBId !== p2.bodyBId) {
        return p1.bodyBId < p2.bodyBId ? -1 : 1;
      }
      return 0;
    });

    this.lastCandidateCount = this.candidates.length;
    return this.candidates;
  }

  public getLastCandidateCount(): number {
    return this.lastCandidateCount;
  }

  public reset(): void {
    this.sortedIndices.length = 0;
    this.candidates.length = 0;
    this.lastCandidateCount = 0;
  }
}
