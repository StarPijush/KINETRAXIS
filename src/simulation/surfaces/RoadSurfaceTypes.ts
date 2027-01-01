/**
 * Road surface definitions for KINETRAXIS Phase 6.0.
 *
 * PROVENANCE: All surface friction, rolling resistance, water-film, and wear
 * multipliers are `ESTIMATED` representative automotive engineering ranges
 * compiled from standard tire-road literature (e.g., Gillespie, Wong, Pacejka).
 * They are NOT certified site-specific skid-trailer measurements.
 */

export type RoadSurfaceId =
  | 'dry_asphalt'
  | 'wet_asphalt'
  | 'gravel'
  | 'dirt'
  | 'mud'
  | 'sand'
  | 'grass'
  | 'snow'
  | 'ice';

export interface RoadSurfaceProperties {
  readonly id: RoadSurfaceId;
  readonly label: string;
  readonly confidence: 'ESTIMATED';
  /** Nominal peak tire-road friction scaling coefficient μ_road (dimensionless). */
  readonly peakFrictionMu: number;
  /** Multiplier applied to nominal tire rolling resistance C_rr (dimensionless). */
  readonly rollingResistanceScale: number;
  /** Effective longitudinal braking grip scale (accounts for loose-surface wedging vs film). */
  readonly brakingGripScale: number;
  /** Effective lateral cornering grip scale. */
  readonly lateralGripScale: number;
  /** Standing water film depth (mm) used by NASA Horne aquaplaning approximation. */
  readonly waterFilmDepthMm: number;
  /** Relative tire abrasive wear multiplier (dimensionless). */
  readonly tyreWearScale: number;
  /** Sinkage/compliance extra drag factor relative to normal load (dimensionless, >= 0). */
  readonly sinkageDragCoeff: number;
  /** Effective road thermal conductivity factor relative to dry asphalt (affects tire cooling). */
  readonly thermalCoolingScale: number;
}

export const ROAD_SURFACES: Readonly<Record<RoadSurfaceId, RoadSurfaceProperties>> = Object.freeze({
  dry_asphalt: Object.freeze({
    id: 'dry_asphalt',
    label: 'Dry Asphalt',
    confidence: 'ESTIMATED',
    peakFrictionMu: 1.0,
    rollingResistanceScale: 1.0,
    brakingGripScale: 1.0,
    lateralGripScale: 1.0,
    waterFilmDepthMm: 0.0,
    tyreWearScale: 1.0,
    sinkageDragCoeff: 0.0,
    thermalCoolingScale: 1.0,
  }),
  wet_asphalt: Object.freeze({
    id: 'wet_asphalt',
    label: 'Wet Asphalt',
    confidence: 'ESTIMATED',
    peakFrictionMu: 0.72,
    rollingResistanceScale: 1.12,
    brakingGripScale: 0.94,
    lateralGripScale: 0.92,
    waterFilmDepthMm: 3.5,
    tyreWearScale: 0.65,
    sinkageDragCoeff: 0.002,
    thermalCoolingScale: 1.55,
  }),
  gravel: Object.freeze({
    id: 'gravel',
    label: 'Loose Gravel',
    confidence: 'ESTIMATED',
    peakFrictionMu: 0.62,
    rollingResistanceScale: 1.85,
    brakingGripScale: 1.06,
    lateralGripScale: 0.88,
    waterFilmDepthMm: 0.0,
    tyreWearScale: 1.35,
    sinkageDragCoeff: 0.012,
    thermalCoolingScale: 0.95,
  }),
  dirt: Object.freeze({
    id: 'dirt',
    label: 'Packed Dirt',
    confidence: 'ESTIMATED',
    peakFrictionMu: 0.58,
    rollingResistanceScale: 2.1,
    brakingGripScale: 1.02,
    lateralGripScale: 0.86,
    waterFilmDepthMm: 0.0,
    tyreWearScale: 1.05,
    sinkageDragCoeff: 0.016,
    thermalCoolingScale: 0.92,
  }),
  mud: Object.freeze({
    id: 'mud',
    label: 'Deep Mud',
    confidence: 'ESTIMATED',
    peakFrictionMu: 0.34,
    rollingResistanceScale: 4.5,
    brakingGripScale: 0.95,
    lateralGripScale: 0.72,
    waterFilmDepthMm: 6.0,
    tyreWearScale: 0.55,
    sinkageDragCoeff: 0.055,
    thermalCoolingScale: 1.4,
  }),
  sand: Object.freeze({
    id: 'sand',
    label: 'Soft Sand',
    confidence: 'ESTIMATED',
    peakFrictionMu: 0.42,
    rollingResistanceScale: 5.2,
    brakingGripScale: 1.1,
    lateralGripScale: 0.78,
    waterFilmDepthMm: 0.0,
    tyreWearScale: 0.8,
    sinkageDragCoeff: 0.068,
    thermalCoolingScale: 0.85,
  }),
  grass: Object.freeze({
    id: 'grass',
    label: 'Wet Grass',
    confidence: 'ESTIMATED',
    peakFrictionMu: 0.45,
    rollingResistanceScale: 2.4,
    brakingGripScale: 0.9,
    lateralGripScale: 0.82,
    waterFilmDepthMm: 0.8,
    tyreWearScale: 0.4,
    sinkageDragCoeff: 0.018,
    thermalCoolingScale: 1.15,
  }),
  snow: Object.freeze({
    id: 'snow',
    label: 'Packed Snow',
    confidence: 'ESTIMATED',
    peakFrictionMu: 0.32,
    rollingResistanceScale: 2.8,
    brakingGripScale: 0.96,
    lateralGripScale: 0.84,
    waterFilmDepthMm: 0.5,
    tyreWearScale: 0.35,
    sinkageDragCoeff: 0.025,
    thermalCoolingScale: 1.85,
  }),
  ice: Object.freeze({
    id: 'ice',
    label: 'Glazed Ice',
    confidence: 'ESTIMATED',
    peakFrictionMu: 0.14,
    rollingResistanceScale: 0.9,
    brakingGripScale: 0.92,
    lateralGripScale: 0.9,
    waterFilmDepthMm: 0.2,
    tyreWearScale: 0.15,
    sinkageDragCoeff: 0.0,
    thermalCoolingScale: 2.1,
  }),
});

export const ROAD_SURFACE_IDS: readonly RoadSurfaceId[] = Object.freeze([
  'dry_asphalt',
  'wet_asphalt',
  'gravel',
  'dirt',
  'mud',
  'sand',
  'grass',
  'snow',
  'ice',
]);

export function isValidRoadSurfaceId(value: unknown): value is RoadSurfaceId {
  return typeof value === 'string' && value in ROAD_SURFACES;
}

export function getRoadSurfaceProperties(id: RoadSurfaceId): RoadSurfaceProperties {
  return ROAD_SURFACES[id] ?? ROAD_SURFACES.dry_asphalt;
}
