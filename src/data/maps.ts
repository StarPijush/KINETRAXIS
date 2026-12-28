export type EnvironmentStatus = 'Preview Only' | 'Planned Environment';

export interface MapDefinition {
  id: string;
  code: string;
  name: string;
  category: string;
  terrainType: string;
  surfaceSummary: string;
  estimatedArea: string;
  elevationRange: string;
  status: EnvironmentStatus;
  previewImage: string;
  shortDescription: string;
  details: string[];
}

export const SHOWROOM_FALLBACK_IMAGE = '/src/assets/images/showroom_fallback_1798431528608.jpg';

export const MAPS: MapDefinition[] = [
  {
    id: 'industrial-test-facility',
    code: 'ENV-01',
    name: 'Industrial Test Facility',
    category: 'Proving Ground',
    terrainType: 'Asphalt & Concrete',
    surfaceSummary: 'Flat skidpad, slalom apron, braking lanes',
    estimatedArea: '1.8 × 1.8 km',
    elevationRange: '0–18 m',
    status: 'Preview Only',
    previewImage: '/src/assets/images/map_industrial_facility_1798431525759.jpg',
    shortDescription:
      'Enclosed proving ground featuring marked skidpads, calibration lanes, and hangar bays for controlled testing.',
    details: [
      'Wet and dry high-grip asphalt sections',
      'Marked braking corridors and steering pads',
      'Structural hangar clearances for future lighting studies',
    ],
  },
  {
    id: 'open-highway',
    code: 'ENV-02',
    name: 'Open Highway',
    category: 'Expressway',
    terrainType: 'Coastal Tarmac',
    surfaceSummary: 'Multi-lane sweeping curves, bridge spans',
    estimatedArea: '6.4 km corridor',
    elevationRange: '4–62 m',
    status: 'Preview Only',
    previewImage: '/src/assets/images/map_open_highway_1798431527750.jpg',
    shortDescription:
      'Sustained-velocity coastal expressway designed to evaluate straight-line tracking, wind stability, and lane changes.',
    details: [
      'Divided multi-lane tarmac with steel barrier shoulders',
      'Long-radius sweeping curves and expansion joints',
      'Unobstructed sightlines for high-speed calibration',
    ],
  },
  {
    id: 'mountain-road',
    code: 'ENV-03',
    name: 'Mountain Road',
    category: 'Alpine Pass',
    terrainType: 'Technical Tarmac',
    surfaceSummary: 'Hairpin switchbacks, steep gradients, granite shoulders',
    estimatedArea: '4.2 km stage',
    elevationRange: '410–980 m',
    status: 'Planned Environment',
    previewImage: '/src/assets/images/map_mountain_road_1798431526022.jpg',
    shortDescription:
      'Narrow alpine switchback stage intended for brake thermal fade, gradient traction, and lateral transfer work.',
    details: [
      'Continuous hairpin sequences over elevation change',
      'Mixed-camber corners with steel guardrails',
      'Atmospheric fog and variable overcast illumination',
    ],
  },
  {
    id: 'desert-testing-ground',
    code: 'ENV-04',
    name: 'Desert Testing Ground',
    category: 'Unpaved Proving Ground',
    terrainType: 'Hardpack & Gravel',
    surfaceSummary: 'Dry lakebed flats, corrugated gravel loops, sandstone basin',
    estimatedArea: '4.0 × 4.0 km',
    elevationRange: '0–115 m',
    status: 'Planned Environment',
    previewImage: '/src/assets/images/map_desert_ground_1798431527361.jpg',
    shortDescription:
      'Wide open dry-lakebed basin paired with graded gravel loops for loose-surface traction and suspension endurance.',
    details: [
      'Low-friction graded gravel turns and ruts',
      'High-speed compacted lakebed run-off',
      'Washboard sections reserved for damper tuning',
    ],
  },
];

export function getMapById(id: string): MapDefinition {
  return MAPS.find((m) => m.id === id) ?? MAPS[0];
}
