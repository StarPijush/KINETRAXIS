/**
 * Phase 6.4.4 — Shared Road & Open-World Physics Integration Bridge.
 *
 * Connects the pure OpenWorldContext directly to KINETRAXIS's existing
 * `RoadTerrainProfile` contract used by `GroundPlane -> ContactSolver` inside
 * the 120 Hz physics worker — zero duplicate elevation formulas.
 *
 * Coordinate Conversion (ISO 8855 <-> Open-World Y-up):
 *   wx = -isoY,  wz = isoX,  isoZ = elevationY
 *
 * HONEST STATUS:
 *   - Terrain & road-deck elevations + bridges decks + tunnel floors:
 *     INTEGRATED via continuous heightOffsetM sampling.
 *   - Overhead tunnel ceilings, bridge side railings, and building walls:
 *     VISUAL-ONLY (no 3D convex/mesh collision registered in ContactSolver yet).
 *   - Water channels & lakes:
 *     VISUAL-ONLY (no buoyancy or hydrodynamic drag).
 */

import type { RoadTerrainProfile } from '../simulation/contact/GroundPlane';
import type { OpenWorldContext } from './WorldTerrainGenerator';

export const OPEN_WORLD_PHYSICS_STATUS = Object.freeze({
  terrainElevation: 'IMPLEMENTED' as const,
  roadDeckElevation: 'IMPLEMENTED' as const,
  bridgeDeckHeightfield: 'IMPLEMENTED' as const,
  tunnelFloorHeightfield: 'IMPLEMENTED' as const,
  tunnelCeilingCollision: 'UNVERIFIED' as const,
  buildingCollision: 'UNVERIFIED' as const,
  waterBuoyancy: 'UNVERIFIED' as const,
});

/**
 * Returns a `RoadTerrainProfile` that feeds exact open-world terrain and road
 * deck heights into `SimulationWorld.setTerrainProfile()` / `GroundPlane`.
 * Inside the flat KXPG-01 proving ground (|x|,|z| ≤ 270 m), height returns 0.
 */
export function createOpenWorldGroundProfile(world: OpenWorldContext): RoadTerrainProfile {
  return {
    slopeGrade: 0,
    heightOffsetM: (isoXM: number, isoYM: number): number => {
      const wx = -isoYM;
      const wz = isoXM;
      const half = world.config.provingGroundHalfExtentM;
      if (Math.abs(wx) <= half && Math.abs(wz) <= half) {
        return 0;
      }
      return world.sampleDrivableSurface(wx, wz).heightM;
    },
  };
}
