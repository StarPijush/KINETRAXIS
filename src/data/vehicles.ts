export type VehicleCategory = 'Sports' | 'Utility' | 'Off-road' | 'Performance';

export type VehicleAvailability = 'Placeholder Ready' | 'Chassis Concept' | 'Planned';

export type PaintSurfaceFinish = 'metallic' | 'gloss' | 'matte';

export type CustomizationCategoryId =
  | 'body'
  | 'paint'
  | 'wheels'
  | 'engine'
  | 'transmission'
  | 'suspension'
  | 'brakes'
  | 'interior';

export type CustomizationSlotStatus = 'available' | 'coming-soon' | 'not-available';

export interface CustomizationSlot {
  id: string;
  label: string;
  value?: string;
  status: CustomizationSlotStatus;
}

export interface CustomizationCategorySpec {
  id: CustomizationCategoryId;
  label: string;
  slots: CustomizationSlot[];
}

export interface VehiclePaintFinish {
  id: string;
  label: string;
  hex: string;
  metallic: number;
  roughness: number;
  clearCoatIntensity?: number;
  surfaceType: PaintSurfaceFinish;
}

export interface VehicleChassisDimensions {
  length: number;
  width: number;
  bodyHeight: number;
  cabinHeight: number;
  groundClearance: number;
  wheelbase: number;
  wheelRadius: number;
  wheelWidth: number;
  trackWidth: number;
  style: 'roadster' | 'coupe' | 'utility' | 'sedan';
  hasRearWing?: boolean;
  hasRoofRack?: boolean;
  hasSpareWheel?: boolean;
}

export interface VehicleDefinition {
  id: string;
  code: string;
  name: string;
  category: VehicleCategory;
  availability: VehicleAvailability;
  modelAssetRef: string;
  shortDescription: string;
  notes: string;
  defaultFinishId: string;
  defaultConfiguration: {
    finishId: string;
    surfaceOverride: PaintSurfaceFinish | null;
  };
  specs: {
    massKg: number;
    powerHp: number;
    drivetrain: 'RWD' | 'AWD' | '4WD';
    transmission: string;
    wheelbaseMm: number;
    lengthMm: number;
    layout: string;
    targetRole: string;
  };
  dimensions: VehicleChassisDimensions;
  customization: CustomizationCategorySpec[];
}

export const PAINT_SURFACE_OPTIONS: {
  id: PaintSurfaceFinish;
  label: string;
  metallic: number;
  roughness: number;
  clearCoatIntensity: number;
}[] = [
  { id: 'metallic', label: 'Metallic', metallic: 0.82, roughness: 0.24, clearCoatIntensity: 0.85 },
  { id: 'gloss', label: 'Gloss', metallic: 0.12, roughness: 0.16, clearCoatIntensity: 1.0 },
  { id: 'matte', label: 'Matte', metallic: 0.18, roughness: 0.64, clearCoatIntensity: 0.08 },
];

export const VEHICLE_PAINT_FINISHES: VehiclePaintFinish[] = [
  {
    id: 'slate-graphite',
    label: 'Slate Graphite',
    hex: '#2f353b',
    metallic: 0.72,
    roughness: 0.24,
    clearCoatIntensity: 0.85,
    surfaceType: 'metallic',
  },
  {
    id: 'tungsten-silver',
    label: 'Tungsten Silver',
    hex: '#8b9196',
    metallic: 0.85,
    roughness: 0.22,
    clearCoatIntensity: 0.88,
    surfaceType: 'metallic',
  },
  {
    id: 'obsidian-matte',
    label: 'Obsidian Matte',
    hex: '#1d2023',
    metallic: 0.25,
    roughness: 0.56,
    clearCoatIntensity: 0.12,
    surfaceType: 'matte',
  },
  {
    id: 'anodized-bronze',
    label: 'Anodized Bronze',
    hex: '#7c6648',
    metallic: 0.78,
    roughness: 0.28,
    clearCoatIntensity: 0.82,
    surfaceType: 'metallic',
  },
  {
    id: 'alpine-chalk',
    label: 'Alpine Chalk',
    hex: '#c8cac6',
    metallic: 0.14,
    roughness: 0.2,
    clearCoatIntensity: 1.0,
    surfaceType: 'gloss',
  },
  {
    id: 'british-moss',
    label: 'Deep Moss',
    hex: '#26342e',
    metallic: 0.68,
    roughness: 0.26,
    clearCoatIntensity: 0.86,
    surfaceType: 'metallic',
  },
];

export const CUSTOMIZATION_CATEGORY_ORDER: { id: CustomizationCategoryId; label: string }[] = [
  { id: 'body', label: 'Body' },
  { id: 'paint', label: 'Paint' },
  { id: 'wheels', label: 'Wheels' },
  { id: 'engine', label: 'Engine' },
  { id: 'transmission', label: 'Transmission' },
  { id: 'suspension', label: 'Suspension' },
  { id: 'brakes', label: 'Brakes' },
  { id: 'interior', label: 'Interior' },
];

function buildStandardCustomization(specs: VehicleDefinition['specs']): CustomizationCategorySpec[] {
  return [
    {
      id: 'body',
      label: 'Body',
      slots: [
        { id: 'front-bumper', label: 'Front Bumper', status: 'coming-soon' },
        { id: 'rear-bumper', label: 'Rear Bumper', status: 'coming-soon' },
        { id: 'hood', label: 'Hood', status: 'coming-soon' },
        { id: 'doors', label: 'Doors', status: 'coming-soon' },
        { id: 'body-panels', label: 'Body Panels', status: 'coming-soon' },
      ],
    },
    {
      id: 'paint',
      label: 'Paint',
      slots: [
        { id: 'paint-color', label: 'Paint Color', status: 'available' },
        { id: 'paint-finish', label: 'Paint Finish', status: 'available' },
      ],
    },
    {
      id: 'wheels',
      label: 'Wheels',
      slots: [
        { id: 'wheel-selection', label: 'Wheel Selection', status: 'coming-soon' },
        { id: 'rim-style', label: 'Rim Style', status: 'coming-soon' },
        { id: 'tyre-selection', label: 'Tyre Selection', status: 'coming-soon' },
        { id: 'wheel-size', label: 'Wheel Size', status: 'coming-soon' },
      ],
    },
    {
      id: 'engine',
      label: 'Engine',
      slots: [
        { id: 'engine-config', label: 'Engine Configuration', status: 'not-available' },
        { id: 'engine-type', label: 'Engine Layout', value: specs.layout, status: 'available' },
        {
          id: 'engine-output',
          label: 'Reference Output',
          value: `${specs.powerHp} hp`,
          status: 'available',
        },
        {
          id: 'engine-mass',
          label: 'Estimated Curb Mass',
          value: `${specs.massKg.toLocaleString()} kg`,
          status: 'available',
        },
      ],
    },
    {
      id: 'transmission',
      label: 'Transmission',
      slots: [
        {
          id: 'gearbox',
          label: 'Gearbox',
          value: specs.transmission,
          status: 'coming-soon',
        },
        { id: 'differential', label: 'Differential', status: 'not-available' },
        {
          id: 'drivetrain-config',
          label: 'Drivetrain Configuration',
          value: specs.drivetrain,
          status: 'not-available',
        },
      ],
    },
    {
      id: 'suspension',
      label: 'Suspension',
      slots: [
        { id: 'ride-height', label: 'Ride Height', status: 'not-available' },
        { id: 'spring-config', label: 'Spring Configuration', status: 'not-available' },
        { id: 'damper-config', label: 'Damper Configuration', status: 'not-available' },
      ],
    },
    {
      id: 'brakes',
      label: 'Brakes',
      slots: [
        { id: 'brake-config', label: 'Brake Configuration', status: 'not-available' },
        { id: 'brake-components', label: 'Brake Components', status: 'not-available' },
      ],
    },
    {
      id: 'interior',
      label: 'Interior',
      slots: [
        { id: 'seat-config', label: 'Seat Configuration', status: 'coming-soon' },
        { id: 'steering-wheel', label: 'Steering Wheel', status: 'coming-soon' },
        { id: 'dashboard', label: 'Dashboard', status: 'coming-soon' },
        { id: 'interior-materials', label: 'Interior Materials', status: 'coming-soon' },
      ],
    },
  ];
}

const KX01_SPECS: VehicleDefinition['specs'] = {
  massKg: 1180,
  powerHp: 340,
  drivetrain: 'RWD',
  transmission: '6-speed manual',
  wheelbaseMm: 2470,
  lengthMm: 4180,
  layout: 'Front-mid engine',
  targetRole: 'Balance & weight transfer',
};

const KX02_SPECS: VehicleDefinition['specs'] = {
  massKg: 1410,
  powerHp: 465,
  drivetrain: 'RWD',
  transmission: '7-speed dual-clutch',
  wheelbaseMm: 2630,
  lengthMm: 4480,
  layout: 'Mid-rear engine',
  targetRole: 'High-speed stability',
};

const KX03_SPECS: VehicleDefinition['specs'] = {
  massKg: 2140,
  powerHp: 390,
  drivetrain: '4WD',
  transmission: '8-speed automatic',
  wheelbaseMm: 2920,
  lengthMm: 4820,
  layout: 'Front longitudinal',
  targetRole: 'Suspension travel & load',
};

const KX04_SPECS: VehicleDefinition['specs'] = {
  massKg: 1760,
  powerHp: 510,
  drivetrain: 'AWD',
  transmission: '8-speed dual-clutch',
  wheelbaseMm: 2870,
  lengthMm: 4780,
  layout: 'Front longitudinal',
  targetRole: 'All-surface calibration',
};

export const VEHICLES: VehicleDefinition[] = [
  {
    id: 'kx-01-roadster',
    code: 'KX-01',
    name: 'KX-01 Roadster',
    category: 'Sports',
    availability: 'Placeholder Ready',
    modelAssetRef: 'procedural://kx-01-roadster',
    shortDescription:
      'Open-top lightweight two-seat chassis reference designed for low-center-of-gravity handling studies.',
    notes: 'Temporary parametric geometry placeholder. Production bodywork and node-beam chassis pending.',
    defaultFinishId: 'tungsten-silver',
    defaultConfiguration: { finishId: 'tungsten-silver', surfaceOverride: null },
    specs: KX01_SPECS,
    dimensions: {
      length: 4.18,
      width: 1.88,
      bodyHeight: 0.56,
      cabinHeight: 0.34,
      groundClearance: 0.15,
      wheelbase: 2.52,
      wheelRadius: 0.33,
      wheelWidth: 0.27,
      trackWidth: 1.66,
      style: 'roadster',
    },
    customization: buildStandardCustomization(KX01_SPECS),
  },
  {
    id: 'kx-02-coupe',
    code: 'KX-02',
    name: 'KX-02 Sport Coupe',
    category: 'Sports',
    availability: 'Placeholder Ready',
    modelAssetRef: 'procedural://kx-02-coupe',
    shortDescription:
      'Rigid fastback coupe reference with wide track geometry and rear aerodynamic load structure.',
    notes: 'Temporary parametric geometry placeholder. Aero maps and suspension kinematics not yet active.',
    defaultFinishId: 'slate-graphite',
    defaultConfiguration: { finishId: 'slate-graphite', surfaceOverride: null },
    specs: KX02_SPECS,
    dimensions: {
      length: 4.46,
      width: 1.98,
      bodyHeight: 0.58,
      cabinHeight: 0.44,
      groundClearance: 0.14,
      wheelbase: 2.66,
      wheelRadius: 0.35,
      wheelWidth: 0.29,
      trackWidth: 1.74,
      style: 'coupe',
      hasRearWing: true,
    },
    customization: buildStandardCustomization(KX02_SPECS),
  },
  {
    id: 'kx-03-utility',
    code: 'KX-03',
    name: 'KX-03 Off-Road Utility',
    category: 'Off-road',
    availability: 'Chassis Concept',
    modelAssetRef: 'procedural://kx-03-utility',
    shortDescription:
      'Body-on-frame high-clearance utility platform built around long-travel articulation envelopes.',
    notes: 'Temporary parametric geometry placeholder. Differential locks and tire deformation pending.',
    defaultFinishId: 'anodized-bronze',
    defaultConfiguration: { finishId: 'anodized-bronze', surfaceOverride: null },
    specs: KX03_SPECS,
    dimensions: {
      length: 4.72,
      width: 2.04,
      bodyHeight: 0.78,
      cabinHeight: 0.66,
      groundClearance: 0.34,
      wheelbase: 2.86,
      wheelRadius: 0.44,
      wheelWidth: 0.31,
      trackWidth: 1.78,
      style: 'utility',
      hasRoofRack: true,
      hasSpareWheel: true,
    },
    customization: buildStandardCustomization(KX03_SPECS),
  },
  {
    id: 'kx-04-sedan',
    code: 'KX-04',
    name: 'KX-04 Performance Sedan',
    category: 'Performance',
    availability: 'Chassis Concept',
    modelAssetRef: 'procedural://kx-04-sedan',
    shortDescription:
      'Four-door all-wheel-drive benchmark chassis balancing highway stability with torsional rigidity.',
    notes: 'Temporary parametric geometry placeholder. Active torque vectoring simulation planned.',
    defaultFinishId: 'obsidian-matte',
    defaultConfiguration: { finishId: 'obsidian-matte', surfaceOverride: null },
    specs: KX04_SPECS,
    dimensions: {
      length: 4.74,
      width: 1.94,
      bodyHeight: 0.6,
      cabinHeight: 0.5,
      groundClearance: 0.16,
      wheelbase: 2.84,
      wheelRadius: 0.36,
      wheelWidth: 0.27,
      trackWidth: 1.7,
      style: 'sedan',
    },
    customization: buildStandardCustomization(KX04_SPECS),
  },
];

export const VEHICLE_CATEGORIES: ('All' | VehicleCategory)[] = [
  'All',
  'Sports',
  'Utility',
  'Off-road',
  'Performance',
];

export function getVehicleById(id: string): VehicleDefinition {
  return VEHICLES.find((v) => v.id === id) ?? VEHICLES[0];
}

export function getFinishById(id: string): VehiclePaintFinish {
  return VEHICLE_PAINT_FINISHES.find((f) => f.id === id) ?? VEHICLE_PAINT_FINISHES[0];
}

export function resolveEffectivePaintFinish(
  finishId: string,
  surfaceOverride: PaintSurfaceFinish | null | undefined,
): VehiclePaintFinish {
  const base = getFinishById(finishId);
  if (!surfaceOverride) return base;
  const surface = PAINT_SURFACE_OPTIONS.find((opt) => opt.id === surfaceOverride);
  if (!surface) return base;
  return {
    ...base,
    metallic: surface.metallic,
    roughness: surface.roughness,
    clearCoatIntensity: surface.clearCoatIntensity,
    surfaceType: surface.id,
  };
}
