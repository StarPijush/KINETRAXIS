import type { VehicleDefinition } from './vehicles';

export type StudioPaintFinish = 'metallic' | 'gloss' | 'matte' | 'satin';

export type StudioCategoryId =
  | 'body'
  | 'paint'
  | 'wheels'
  | 'engine'
  | 'transmission'
  | 'suspension'
  | 'brakes'
  | 'interior';

export type RimFinishId = 'machined-alloy' | 'satin-black' | 'gunmetal' | 'anodized-bronze';

export type CaliperFinishId = 'metallic-gold' | 'raw-silver' | 'obsidian-black' | 'signal-red';

export type AssetSlotStatus = 'live' | 'planned' | 'glb-pending';

export interface StudioPaintFinishPreset {
  id: StudioPaintFinish;
  label: string;
  metallic: number;
  roughness: number;
  clearcoat: number;
  clearcoatRoughness: number;
  description: string;
}

export interface RimFinishOption {
  id: RimFinishId;
  label: string;
  hex: string;
  metallic: number;
  roughness: number;
}

export interface CaliperFinishOption {
  id: CaliperFinishId;
  label: string;
  hex: string;
  metallic: number;
  roughness: number;
}

export interface StudioComponentSlot {
  id: string;
  slotKey: string; // stable identifier for future GLB/glTF attachment node
  label: string;
  compatibility: string;
  status: AssetSlotStatus;
  detail?: string;
}

export interface BodyConfiguration {
  frontBumperId: string;
  rearBumperId: string;
  hoodId: string;
  frontFendersId: string;
  rearFendersId: string;
  sideSkirtsId: string;
  spoilerId: string;
  mirrorsId: string;
  roofId: string;
  doorsId: string;
}

export interface WheelConfiguration {
  rimModelId: string;
  rimFinish: RimFinishId;
  wheelSizeIn: number;
  tyreTypeId: string;
  tyreAppearance: string;
}

export interface InteriorConfiguration {
  seatsId: string;
  steeringWheelId: string;
  dashboardId: string;
  materialsId: string;
  trimId: string;
}

export interface MechanicalConfiguration {
  engineConfigId: string;
  intakeId: string;
  forcedInductionId: string;
  exhaustId: string;
  transmissionId: string;
  differentialId: string;
  rideHeightMm: number;
  springRatePreset: string;
  damperPreset: string;
  brakeDiscId: string;
  caliperFinish: CaliperFinishId;
  brakePadId: string;
}

export interface VehicleConfiguration {
  vehicleId: string;
  paintColor: string;
  paintPresetId: string | null;
  paintFinish: StudioPaintFinish;
  clearcoat: number; // 0..1
  bodyConfiguration: BodyConfiguration;
  wheelConfiguration: WheelConfiguration;
  interiorConfiguration: InteriorConfiguration;
  mechanicalConfiguration: MechanicalConfiguration;
  installedEngineRef?: {
    engineId: string;
    source: 'factory' | 'custom';
    version: number;
  };
  updatedAt: number;
}

export const STUDIO_CATEGORIES: { id: StudioCategoryId; label: string }[] = [
  { id: 'body', label: 'Body & Exterior' },
  { id: 'paint', label: 'Paint & Finish' },
  { id: 'wheels', label: 'Wheels & Tyres' },
  { id: 'engine', label: 'Engine' },
  { id: 'transmission', label: 'Transmission' },
  { id: 'suspension', label: 'Suspension' },
  { id: 'brakes', label: 'Brakes' },
  { id: 'interior', label: 'Interior' },
];

export const STUDIO_PAINT_FINISHES: StudioPaintFinishPreset[] = [
  {
    id: 'metallic',
    label: 'Metallic',
    metallic: 0.82,
    roughness: 0.24,
    clearcoat: 0.85,
    clearcoatRoughness: 0.14,
    description: 'High metallic flake with reflective clearcoat.',
  },
  {
    id: 'gloss',
    label: 'Gloss',
    metallic: 0.12,
    roughness: 0.15,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    description: 'Deep solid lacquer finish.',
  },
  {
    id: 'satin',
    label: 'Satin',
    metallic: 0.48,
    roughness: 0.38,
    clearcoat: 0.35,
    clearcoatRoughness: 0.34,
    description: 'Semi-sheen anodized finish.',
  },
  {
    id: 'matte',
    label: 'Matte',
    metallic: 0.14,
    roughness: 0.68,
    clearcoat: 0.05,
    clearcoatRoughness: 0.65,
    description: 'Low-gloss non-reflective surface.',
  },
];

export const RIM_FINISH_OPTIONS: RimFinishOption[] = [
  { id: 'machined-alloy', label: 'Machined Alloy', hex: '#8b9299', metallic: 0.92, roughness: 0.26 },
  { id: 'gunmetal', label: 'Gunmetal', hex: '#3d4349', metallic: 0.85, roughness: 0.3 },
  { id: 'satin-black', label: 'Satin Black', hex: '#1d2023', metallic: 0.45, roughness: 0.44 },
  { id: 'anodized-bronze', label: 'Anodized Bronze', hex: '#8c6f46', metallic: 0.86, roughness: 0.3 },
];

export const CALIPER_FINISH_OPTIONS: CaliperFinishOption[] = [
  { id: 'metallic-gold', label: 'Anodized Gold', hex: '#C7A36A', metallic: 0.78, roughness: 0.32 },
  { id: 'raw-silver', label: 'Raw Silver', hex: '#9fa5ab', metallic: 0.9, roughness: 0.28 },
  { id: 'obsidian-black', label: 'Obsidian Black', hex: '#1f2327', metallic: 0.35, roughness: 0.42 },
  { id: 'signal-red', label: 'Caliper Red', hex: '#8c302c', metallic: 0.3, roughness: 0.26 },
];

export const BODY_SLOTS: StudioComponentSlot[] = [
  { id: 'front-bumper', slotKey: 'body.front_bumper', label: 'Front Bumper', compatibility: 'All chassis · GLB node', status: 'glb-pending' },
  { id: 'rear-bumper', slotKey: 'body.rear_bumper', label: 'Rear Bumper', compatibility: 'All chassis · GLB node', status: 'glb-pending' },
  { id: 'hood', slotKey: 'body.hood', label: 'Hood', compatibility: 'All chassis · GLB node', status: 'glb-pending' },
  { id: 'front-fenders', slotKey: 'body.fenders_front', label: 'Front Fenders', compatibility: 'All chassis · GLB node', status: 'glb-pending' },
  { id: 'rear-fenders', slotKey: 'body.fenders_rear', label: 'Rear Fenders', compatibility: 'All chassis · GLB node', status: 'glb-pending' },
  { id: 'side-skirts', slotKey: 'body.side_skirts', label: 'Side Skirts', compatibility: 'All chassis · GLB node', status: 'glb-pending' },
  { id: 'spoiler', slotKey: 'body.spoiler', label: 'Spoiler / Rear Wing', compatibility: 'Coupe / Sedan · GLB node', status: 'glb-pending' },
  { id: 'mirrors', slotKey: 'body.mirrors', label: 'Side Mirrors', compatibility: 'All chassis · GLB node', status: 'glb-pending' },
  { id: 'roof', slotKey: 'body.roof_panel', label: 'Roof Components', compatibility: 'Closed-roof chassis · GLB node', status: 'glb-pending' },
  { id: 'doors', slotKey: 'body.doors', label: 'Doors', compatibility: 'All chassis · GLB node', status: 'glb-pending' },
];

export const WHEEL_PLANNED_SLOTS: StudioComponentSlot[] = [
  { id: 'rim-model', slotKey: 'wheel.rim_mesh', label: 'Rim Style / Mesh', compatibility: 'Requires modular GLB wheel pack', status: 'glb-pending' },
  { id: 'wheel-size', slotKey: 'wheel.diameter', label: 'Wheel Size', compatibility: 'Linked to future suspension clearance', status: 'planned' },
  { id: 'tyre-type', slotKey: 'wheel.tyre_compound', label: 'Tyre Type', compatibility: 'Requires tire physics model', status: 'planned' },
  { id: 'tyre-appearance', slotKey: 'wheel.tyre_sidewall', label: 'Tyre Appearance', compatibility: 'Requires modular sidewall textures', status: 'glb-pending' },
];

export const ENGINE_SLOTS: StudioComponentSlot[] = [
  { id: 'engine-config', slotKey: 'powertrain.engine', label: 'Engine Configuration', compatibility: 'Physics runtime required', status: 'planned' },
  { id: 'engine-swap', slotKey: 'powertrain.swap', label: 'Engine Swap', compatibility: 'Mount frame specs required', status: 'planned' },
  { id: 'intake', slotKey: 'powertrain.intake', label: 'Intake System', compatibility: 'Airflow model required', status: 'planned' },
  { id: 'turbo', slotKey: 'powertrain.turbo', label: 'Turbocharger', compatibility: 'Forced induction model required', status: 'planned' },
  { id: 'supercharger', slotKey: 'powertrain.supercharger', label: 'Supercharger', compatibility: 'Belt-drive torque curve required', status: 'planned' },
  { id: 'exhaust', slotKey: 'powertrain.exhaust', label: 'Exhaust System', compatibility: 'Audio & thermal model required', status: 'planned' },
  { id: 'upgrades', slotKey: 'powertrain.internals', label: 'Engine Upgrades', compatibility: 'Simulation runtime required', status: 'planned' },
];

export const TRANSMISSION_SLOTS: StudioComponentSlot[] = [
  { id: 'manual', slotKey: 'drivetrain.gearbox_manual', label: 'Manual Gearbox', compatibility: 'Clutch model required', status: 'planned' },
  { id: 'auto', slotKey: 'drivetrain.gearbox_auto', label: 'Automatic Gearbox', compatibility: 'Shift logic required', status: 'planned' },
  { id: 'ratios', slotKey: 'drivetrain.gear_ratios', label: 'Gear Ratios', compatibility: 'Drivetrain solver required', status: 'planned' },
  { id: 'diff', slotKey: 'drivetrain.differential', label: 'Differential Configuration', compatibility: 'Torque split solver required', status: 'planned' },
  { id: 'final-drive', slotKey: 'drivetrain.final_drive', label: 'Final Drive Ratio', compatibility: 'Drivetrain solver required', status: 'planned' },
];

export const SUSPENSION_SLOTS: StudioComponentSlot[] = [
  { id: 'ride-height', slotKey: 'suspension.ride_height', label: 'Ride Height', compatibility: 'Kinematics solver required', status: 'planned' },
  { id: 'spring-rate', slotKey: 'suspension.spring_rate', label: 'Spring Rate', compatibility: 'Physics solver required', status: 'planned' },
  { id: 'dampers', slotKey: 'suspension.dampers', label: 'Damper Configuration', compatibility: 'Compression/rebound solver required', status: 'planned' },
  { id: 'type', slotKey: 'suspension.geometry', label: 'Suspension Type', compatibility: 'Modular GLB wishbone/strut', status: 'glb-pending' },
  { id: 'alignment', slotKey: 'suspension.alignment', label: 'Alignment (Camber / Toe)', compatibility: 'Tire contact patch solver required', status: 'planned' },
];

export const BRAKE_PLANNED_SLOTS: StudioComponentSlot[] = [
  { id: 'discs', slotKey: 'brakes.discs', label: 'Brake Discs', compatibility: 'Thermal fade model required', status: 'planned' },
  { id: 'pads', slotKey: 'brakes.pads', label: 'Brake Pads', compatibility: 'Friction curve required', status: 'planned' },
  { id: 'config', slotKey: 'brakes.bias', label: 'Brake Configuration & Bias', compatibility: 'Physics braking model required', status: 'planned' },
];

export const INTERIOR_SLOTS: StudioComponentSlot[] = [
  { id: 'seats', slotKey: 'interior.seats', label: 'Seats', compatibility: 'Interior GLB cabin pack', status: 'glb-pending' },
  { id: 'steering-wheel', slotKey: 'interior.steering_wheel', label: 'Steering Wheel', compatibility: 'Interior GLB cabin pack', status: 'glb-pending' },
  { id: 'dashboard', slotKey: 'interior.dashboard', label: 'Dashboard', compatibility: 'Interior GLB cabin pack', status: 'glb-pending' },
  { id: 'materials', slotKey: 'interior.materials', label: 'Interior Materials', compatibility: 'Interior GLB cabin pack', status: 'glb-pending' },
  { id: 'trim', slotKey: 'interior.trim', label: 'Trim', compatibility: 'Interior GLB cabin pack', status: 'glb-pending' },
];

export function getStudioPaintFinish(id: StudioPaintFinish): StudioPaintFinishPreset {
  return STUDIO_PAINT_FINISHES.find((f) => f.id === id) ?? STUDIO_PAINT_FINISHES[0];
}

export function getRimFinish(id: RimFinishId): RimFinishOption {
  return RIM_FINISH_OPTIONS.find((r) => r.id === id) ?? RIM_FINISH_OPTIONS[0];
}

export function getCaliperFinish(id: CaliperFinishId): CaliperFinishOption {
  return CALIPER_FINISH_OPTIONS.find((c) => c.id === id) ?? CALIPER_FINISH_OPTIONS[0];
}

export function buildDefaultVehicleConfiguration(vehicle: VehicleDefinition): VehicleConfiguration {
  const finishHexMap: Record<string, { hex: string; finish: StudioPaintFinish; clearcoat: number }> = {
    'slate-graphite': { hex: '#2f353b', finish: 'metallic', clearcoat: 0.85 },
    'tungsten-silver': { hex: '#8b9196', finish: 'metallic', clearcoat: 0.88 },
    'obsidian-matte': { hex: '#1d2023', finish: 'matte', clearcoat: 0.08 },
    'anodized-bronze': { hex: '#7c6648', finish: 'metallic', clearcoat: 0.82 },
    'alpine-chalk': { hex: '#c8cac6', finish: 'gloss', clearcoat: 1.0 },
    'british-moss': { hex: '#26342e', finish: 'metallic', clearcoat: 0.86 },
  };
  const base = finishHexMap[vehicle.defaultFinishId] ?? finishHexMap['slate-graphite'];

  return {
    vehicleId: vehicle.id,
    paintColor: base.hex,
    paintPresetId: vehicle.defaultFinishId,
    paintFinish: base.finish,
    clearcoat: base.clearcoat,
    bodyConfiguration: {
      frontBumperId: 'stock',
      rearBumperId: 'stock',
      hoodId: 'stock',
      frontFendersId: 'stock',
      rearFendersId: 'stock',
      sideSkirtsId: 'stock',
      spoilerId: 'stock',
      mirrorsId: 'stock',
      roofId: 'stock',
      doorsId: 'stock',
    },
    wheelConfiguration: {
      rimModelId: 'stock-5-spoke',
      rimFinish: 'machined-alloy',
      wheelSizeIn: vehicle.dimensions.style === 'utility' ? 18 : 19,
      tyreTypeId: vehicle.dimensions.style === 'utility' ? 'all-terrain' : 'performance-summer',
      tyreAppearance: 'standard-sidewall',
    },
    interiorConfiguration: {
      seatsId: 'stock',
      steeringWheelId: 'stock',
      dashboardId: 'stock',
      materialsId: 'stock',
      trimId: 'stock',
    },
    mechanicalConfiguration: {
      engineConfigId: 'stock',
      intakeId: 'stock',
      forcedInductionId: 'none',
      exhaustId: 'stock',
      transmissionId: 'stock',
      differentialId: 'stock',
      rideHeightMm: 0,
      springRatePreset: 'stock',
      damperPreset: 'stock',
      brakeDiscId: 'stock',
      caliperFinish: 'metallic-gold',
      brakePadId: 'stock',
    },
    updatedAt: 0,
  };
}

export function isVehicleConfigDefault(
  config: VehicleConfiguration,
  vehicle: VehicleDefinition,
): boolean {
  const def = buildDefaultVehicleConfiguration(vehicle);
  return (
    config.paintColor.toLowerCase() === def.paintColor.toLowerCase() &&
    config.paintFinish === def.paintFinish &&
    Math.abs(config.clearcoat - def.clearcoat) < 0.01 &&
    config.wheelConfiguration.rimFinish === def.wheelConfiguration.rimFinish &&
    config.mechanicalConfiguration.caliperFinish === def.mechanicalConfiguration.caliperFinish
  );
}
