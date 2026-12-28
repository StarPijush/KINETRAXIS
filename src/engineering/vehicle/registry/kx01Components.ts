import { mmToMetres, specNumber, specText, type Vector3SI } from '../../core/units';
import type {
  AnimationRole,
  ComponentAvailability,
  ComponentCategory,
  ComponentDefinition,
} from '../components/types';
import { ComponentRegistry } from './ComponentRegistry';

const FICTIONAL_MFG = 'Kinetraxis Engineering Works (fictional)';
const ZERO: Vector3SI = { x: 0, y: 0, z: 0 };

function makeVisual(
  mountNodeKey: string,
  description: string,
  options?: {
    assetRef?: string;
    animationRole?: AnimationRole;
    rotationAxis?: Vector3SI;
    explodedOffset?: Vector3SI;
    defaultVisible?: boolean;
  },
) {
  return {
    assetRef: options?.assetRef ?? `pending://kx01/${mountNodeKey}.glb`,
    mountNodeKey,
    animationRole: options?.animationRole ?? 'static',
    rotationAxis: options?.rotationAxis,
    explodedOffset: options?.explodedOffset ?? ZERO,
    defaultVisible: options?.defaultVisible ?? true,
    inspectionDescription: description,
  };
}

function makeDims(lengthM: number, widthM: number, heightM: number, source = 'KX-01 fictional packaging envelope') {
  return {
    length: specNumber(lengthM, 'm', 'FICTIONAL_DESIGN_SPEC', source),
    width: specNumber(widthM, 'm', 'FICTIONAL_DESIGN_SPEC', source),
    height: specNumber(heightM, 'm', 'FICTIONAL_DESIGN_SPEC', source),
  };
}

function buildBodyPanel(
  id: string,
  name: string,
  massKg: number,
  dims: [number, number, number],
  mountNodeKey: string,
  explodedOffset: Vector3SI,
): ComponentDefinition {
  return {
    id,
    name,
    category: 'body',
    manufacturer: FICTIONAL_MFG,
    componentType: 'body_panel',
    mass: specNumber(massKg, 'kg', 'FICTIONAL_DESIGN_SPEC', 'KX-01 lightweight aluminum/composite panel estimate'),
    dimensions: makeDims(dims[0], dims[1], dims[2]),
    materialId: 'ALUMINUM_6061_T6',
    connectionPoints: [
      { id: `${id}.mount`, interfaceType: `kx01_body_${mountNodeKey}`, localPosition: ZERO, direction: 'male', required: true },
    ],
    compatibility: {
      compatibleVehicleIds: ['KX-01', 'kx-01-roadster'],
      mountInterfaces: [`kx01_body_${mountNodeKey}`],
    },
    properties: {},
    visualMetadata: makeVisual(`body.${mountNodeKey}`, `${name} modular exterior panel (GLB asset pending).`, {
      explodedOffset,
    }),
    availability: 'ASSET_PENDING',
  };
}

function buildEngineSubsystemPart(params: {
  id: string;
  name: string;
  componentType: string;
  massKg: number;
  dims: [number, number, number];
  materialId: string;
  mountNodeKey: string;
  description: string;
  category?: ComponentCategory;
  animationRole?: AnimationRole;
  rotationAxis?: Vector3SI;
  explodedOffset?: Vector3SI;
  availability?: ComponentAvailability;
  compatibility?: ComponentDefinition['compatibility'];
  properties?: ComponentDefinition['properties'];
  connectionPoints?: ComponentDefinition['connectionPoints'];
  notes?: string;
}): ComponentDefinition {
  return {
    id: params.id,
    name: params.name,
    category: params.category ?? 'engine_internal',
    manufacturer: FICTIONAL_MFG,
    componentType: params.componentType,
    mass: specNumber(params.massKg, 'kg', 'FICTIONAL_DESIGN_SPEC', 'KX-01 KEW-2000-I4 baseline component mass estimate'),
    dimensions: makeDims(params.dims[0], params.dims[1], params.dims[2], 'KEW-2000-I4 packaging estimate'),
    materialId: params.materialId,
    connectionPoints: params.connectionPoints ?? [
      { id: `${params.id}.mount`, interfaceType: `kew2000_${params.componentType}`, localPosition: ZERO, direction: 'bidirectional', required: true },
    ],
    compatibility: params.compatibility ?? {},
    properties: params.properties ?? {},
    visualMetadata: makeVisual(params.mountNodeKey, params.description, {
      animationRole: params.animationRole,
      rotationAxis: params.rotationAxis,
      explodedOffset: params.explodedOffset,
    }),
    availability: params.availability ?? 'IMPLEMENTED_DATA',
    notes: params.notes,
  };
}

export const KX01_COMPONENTS: ComponentDefinition[] = [
  // ======================== CHASSIS ========================
  {
    id: 'KX01_CHASSIS_MONOCOQUE_AL',
    name: 'KX-01 Bonded Aluminum Chassis Tub',
    category: 'chassis',
    manufacturer: FICTIONAL_MFG,
    componentType: 'chassis',
    mass: specNumber(268, 'kg', 'FICTIONAL_DESIGN_SPEC', 'KX-01 baseline roadster chassis tub estimate', { min: 210, max: 360 }),
    dimensions: makeDims(4.02, 1.76, 0.88, 'KX-01 baseline wheelbase/track envelope'),
    materialId: 'ALUMINUM_6061_T6',
    connectionPoints: [
      { id: 'chassis.engine_mount', interfaceType: 'engine_mount_kx_3pt', localPosition: { x: 0.72, y: 0, z: 0.38 }, direction: 'female', required: true },
      { id: 'chassis.trans_mount', interfaceType: 'trans_mount_kx_rwd', localPosition: { x: 0.08, y: 0, z: 0.3 }, direction: 'female', required: true },
      { id: 'chassis.diff_mount', interfaceType: 'diff_mount_kx_rear', localPosition: { x: -1.235, y: 0, z: 0.31 }, direction: 'female', required: true },
      { id: 'chassis.susp_fl', interfaceType: 'susp_double_wishbone_kx', localPosition: { x: 1.235, y: 0.72, z: 0.44 }, direction: 'female', required: true },
    ],
    compatibility: {
      compatibleVehicleIds: ['KX-01', 'kx-01-roadster'],
      mountInterfaces: ['engine_mount_kx_3pt', 'trans_mount_kx_rwd', 'diff_mount_kx_rear'],
      maxDimensionsM: { length: 0.82, width: 0.68, height: 0.72 },
      maxMassKg: 210,
      systemVoltageV: 12,
    },
    properties: {
      wheelbase: specNumber(2.47, 'm', 'FICTIONAL_DESIGN_SPEC', 'KX-01 baseline roadster wheelbase (matches vehicle catalog)'),
      trackWidthFront: specNumber(1.64, 'm', 'FICTIONAL_DESIGN_SPEC', 'KX-01 front track width'),
      trackWidthRear: specNumber(1.66, 'm', 'FICTIONAL_DESIGN_SPEC', 'KX-01 rear track width'),
    },
    visualMetadata: makeVisual('chassis.tub', 'Bonded aluminum roadster chassis structure (placeholder geometry active).'),
    availability: 'ASSET_PENDING',
  },

  // ======================== BODY PANELS ========================
  buildBodyPanel('KX01_BODY_FRONT_BUMPER_STD', 'KX-01 Standard Front Bumper', 9.5, [0.48, 1.84, 0.46], 'front_bumper', { x: 0.45, y: 0, z: 0 }),
  buildBodyPanel('KX01_BODY_REAR_BUMPER_STD', 'KX-01 Standard Rear Bumper', 9.0, [0.45, 1.84, 0.48], 'rear_bumper', { x: -0.45, y: 0, z: 0 }),
  buildBodyPanel('KX01_BODY_HOOD_AL', 'KX-01 Aluminum Hood', 11.2, [1.28, 1.48, 0.16], 'hood', { x: 0.12, y: 0, z: 0.42 }),
  buildBodyPanel('KX01_BODY_FENDER_L_STD', 'KX-01 Left Front Fender', 4.6, [1.05, 0.22, 0.56], 'fender_front_left', { x: 0, y: 0.35, z: 0.05 }),
  buildBodyPanel('KX01_BODY_FENDER_R_STD', 'KX-01 Right Front Fender', 4.6, [1.05, 0.22, 0.56], 'fender_front_right', { x: 0, y: -0.35, z: 0.05 }),
  buildBodyPanel('KX01_BODY_SIDE_SKIRTS_STD', 'KX-01 Side Skirts Pair', 5.2, [1.82, 1.86, 0.16], 'side_skirts', { x: 0, y: 0, z: -0.25 }),
  buildBodyPanel('KX01_BODY_DOOR_L_STD', 'KX-01 Left Door Assembly', 21.0, [1.14, 0.18, 0.72], 'door_left', { x: 0, y: 0.45, z: 0 }),
  buildBodyPanel('KX01_BODY_DOOR_R_STD', 'KX-01 Right Door Assembly', 21.0, [1.14, 0.18, 0.72], 'door_right', { x: 0, y: -0.45, z: 0 }),
  buildBodyPanel('KX01_BODY_MIRRORS_STD', 'KX-01 Side Mirrors Pair', 2.4, [0.22, 1.98, 0.16], 'mirrors', { x: 0, y: 0.3, z: 0.15 }),
  buildBodyPanel('KX01_BODY_HARDTOP_OPT', 'KX-01 Removable Composite Hardtop', 19.5, [1.22, 1.38, 0.32], 'roof_panel', { x: 0, y: 0, z: 0.55 }),
  buildBodyPanel('KX01_BODY_SPOILER_GT', 'KX-01 Rear Deck Spoiler', 3.8, [0.32, 1.56, 0.18], 'spoiler', { x: -0.25, y: 0, z: 0.28 }),

  // ======================== COMPLETE ENGINE ASSEMBLIES ========================
  {
    id: 'KX01_ENG_I4_2000_NA',
    name: 'KEW-2000-I4 NA (2.0 L Inline-4)',
    category: 'engine',
    manufacturer: FICTIONAL_MFG,
    componentType: 'engine_assembly',
    mass: specNumber(132, 'kg', 'FICTIONAL_DESIGN_SPEC', 'Dressed inline-4 engine assembly baseline', { min: 100, max: 180 }),
    dimensions: makeDims(0.56, 0.48, 0.62, 'KEW-2000-I4 envelope'),
    materialId: 'ALUMINUM_A356_CAST',
    connectionPoints: [
      { id: 'eng.mount', interfaceType: 'engine_mount_kx_3pt', localPosition: ZERO, direction: 'male', required: true },
      { id: 'eng.bellhousing', interfaceType: 'bellhousing_kx_rwd', localPosition: { x: -0.28, y: 0, z: 0 }, direction: 'female', required: true },
    ],
    compatibility: {
      mountInterfaces: ['engine_mount_kx_3pt'],
      bellhousingInterface: 'bellhousing_kx_rwd',
      cylinderCount: 4,
      cylinderBoreM: mmToMetres(86.0),
      peakTorqueNm: 215,
      requiredCoolingWatts: 68_000,
      requiredFuelOctaneRON: 95,
      requiredFuelFlowKgS: 0.014,
      requiredVoltageV: 12,
    },
    properties: {
      family: specText('I4', 'FICTIONAL_DESIGN_SPEC', 'KX-01 baseline inline-4'),
      nominalTorqueNm: specNumber(215, 'N·m', 'FICTIONAL_DESIGN_SPEC', 'Target torque envelope'),
      nominalPowerW: specNumber(149_000, 'W', 'FICTIONAL_DESIGN_SPEC', 'Target power envelope'),
    },
    visualMetadata: makeVisual('powertrain.engine', 'Complete KEW-2000-I4 naturally aspirated engine assembly.'),
    availability: 'IMPLEMENTED_DATA',
  },
  {
    id: 'KX01_ENG_I4_2000_TURBO',
    name: 'KEW-2000T-I4 Turbocharged (2.0 L Inline-4)',
    category: 'engine',
    manufacturer: FICTIONAL_MFG,
    componentType: 'engine_assembly',
    mass: specNumber(154, 'kg', 'FICTIONAL_DESIGN_SPEC', 'Dressed turbo inline-4 assembly estimate'),
    dimensions: makeDims(0.60, 0.56, 0.64, 'KEW-2000T-I4 envelope with turbo manifold'),
    materialId: 'ALUMINUM_A356_CAST',
    connectionPoints: [
      { id: 'engt.mount', interfaceType: 'engine_mount_kx_3pt', localPosition: ZERO, direction: 'male', required: true },
      { id: 'engt.bellhousing', interfaceType: 'bellhousing_kx_rwd', localPosition: { x: -0.30, y: 0, z: 0 }, direction: 'female', required: true },
    ],
    compatibility: {
      mountInterfaces: ['engine_mount_kx_3pt'],
      bellhousingInterface: 'bellhousing_kx_rwd',
      cylinderCount: 4,
      cylinderBoreM: mmToMetres(86.0),
      peakTorqueNm: 365,
      requiredCoolingWatts: 105_000,
      requiredFuelOctaneRON: 98,
      requiredFuelFlowKgS: 0.024,
      requiredVoltageV: 12,
    },
    properties: {
      family: specText('I4', 'FICTIONAL_DESIGN_SPEC', 'Turbocharged variant sharing block family'),
      nominalTorqueNm: specNumber(365, 'N·m', 'FICTIONAL_DESIGN_SPEC', 'Target turbocharged torque'),
      nominalPowerW: specNumber(224_000, 'W', 'FICTIONAL_DESIGN_SPEC', 'Target turbocharged power'),
    },
    visualMetadata: makeVisual('powertrain.engine', 'Turbocharged KEW-2000T engine assembly (requires upgraded cooling & HD gearbox).'),
    availability: 'CONCEPT',
  },
  {
    id: 'KEW_ENG_V8_4000_NA',
    name: 'KEW-4000-V8 Reference Crate (4.0 L V8 — Oversize Swap Test)',
    category: 'engine',
    manufacturer: FICTIONAL_MFG,
    componentType: 'engine_assembly',
    mass: specNumber(228, 'kg', 'FICTIONAL_DESIGN_SPEC', 'Heavy V8 crate engine concept'),
    dimensions: makeDims(0.76, 0.74, 0.74, 'Concept V8 envelope exceeding KX-01 bay width/height'),
    materialId: 'ALUMINUM_A356_CAST',
    connectionPoints: [
      { id: 'v8.mount', interfaceType: 'engine_mount_v8_subframe', localPosition: ZERO, direction: 'male', required: true },
      { id: 'v8.bellhousing', interfaceType: 'bellhousing_kew_v8', localPosition: { x: -0.38, y: 0, z: 0 }, direction: 'female', required: true },
    ],
    compatibility: {
      mountInterfaces: ['engine_mount_v8_subframe'],
      bellhousingInterface: 'bellhousing_kew_v8',
      cylinderCount: 8,
      cylinderBoreM: mmToMetres(89.0),
      peakTorqueNm: 470,
      requiredCoolingWatts: 135_000,
      requiredFuelOctaneRON: 98,
      requiredFuelFlowKgS: 0.032,
      requiredVoltageV: 12,
    },
    properties: {
      family: specText('V8', 'FICTIONAL_DESIGN_SPEC', 'Oversized V8 swap compatibility reference'),
    },
    visualMetadata: makeVisual('powertrain.engine', 'Oversized V8 assembly used to validate engine bay, mount, and bellhousing incompatibility checks.'),
    availability: 'CONCEPT',
  },

  // ======================== ENGINE SUBSYSTEMS A–V ========================
  buildEngineSubsystemPart({
    id: 'ENGINE_BLOCK_KEW2000_AL',
    name: 'KEW-2000 Open-Deck Aluminum Block',
    componentType: 'engine_block',
    massKg: 34.5,
    dims: [0.46, 0.28, 0.26],
    materialId: 'ALUMINUM_A356_CAST',
    mountNodeKey: 'engine.block',
    description: 'Cast aluminum inline-4 block (86.0 mm nominal bore, 5 main journals).',
    explodedOffset: { x: 0, y: 0, z: 0 },
    compatibility: {
      cylinderCount: 4,
      cylinderBoreM: mmToMetres(86.0),
      compressionHeightM: mmToMetres(31.0),
      connectingRodLengthM: mmToMetres(145.0),
      bellhousingInterface: 'bellhousing_kx_rwd',
    },
  }),
  buildEngineSubsystemPart({
    id: 'ENGINE_CYL_LINER_IRON_86',
    name: 'Cast Iron Cylinder Liners (4x, 86.0 mm)',
    componentType: 'cylinder_liners',
    massKg: 6.4,
    dims: [0.40, 0.11, 0.15],
    materialId: 'CAST_IRON_GREY',
    mountNodeKey: 'engine.cylinders',
    description: 'Pressed grey cast iron liners machined to 86.00 mm bore.',
    explodedOffset: { x: 0, y: 0, z: 0.14 },
    compatibility: {
      cylinderBoreM: mmToMetres(86.0),
      cylinderCount: 4,
    },
  }),

  // --- Pistons (multiple variants for component registry & compatibility engine) ---
  buildEngineSubsystemPart({
    id: 'ENGINE_PISTON_STANDARD',
    name: 'Standard Cast Aluminum Piston Set (4x, 86.0 mm)',
    componentType: 'piston',
    massKg: 1.56, // 0.39 kg per piston × 4
    dims: [0.38, 0.086, 0.056],
    materialId: 'ALUMINUM_A356_CAST',
    mountNodeKey: 'engine.pistons',
    description: 'Baseline cast aluminum piston set matching 86.0 mm bore, 31.0 mm compression height, 21.0 mm wrist pin.',
    animationRole: 'piston',
    explodedOffset: { x: 0, y: 0, z: 0.28 },
    compatibility: {
      cylinderBoreM: mmToMetres(86.0),
      boreClearanceMinM: mmToMetres(0.03),
      compressionHeightM: mmToMetres(31.0),
      wristPinDiameterM: mmToMetres(21.0),
      cylinderCount: 4,
    },
    properties: {
      perPistonMassKg: specNumber(0.39, 'kg', 'FICTIONAL_DESIGN_SPEC', 'Baseline single piston mass'),
      compressionRatioDelta: specNumber(0, 'ratio', 'FICTIONAL_DESIGN_SPEC', 'Baseline flat-top crown profile'),
    },
  }),
  buildEngineSubsystemPart({
    id: 'ENGINE_PISTON_FORGED',
    name: 'Forged 4032 Low-Expansion Piston Set (4x, 86.0 mm)',
    componentType: 'piston',
    massKg: 1.44, // 0.36 kg per piston × 4
    dims: [0.38, 0.086, 0.054],
    materialId: 'ALUMINUM_4032_FORGED',
    mountNodeKey: 'engine.pistons',
    description: 'Lighter forged piston set rated for higher cylinder pressures and thermal loads.',
    animationRole: 'piston',
    explodedOffset: { x: 0, y: 0, z: 0.28 },
    compatibility: {
      cylinderBoreM: mmToMetres(86.0),
      boreClearanceMinM: mmToMetres(0.06),
      compressionHeightM: mmToMetres(31.0),
      wristPinDiameterM: mmToMetres(21.0),
      cylinderCount: 4,
    },
    properties: {
      perPistonMassKg: specNumber(0.36, 'kg', 'FICTIONAL_DESIGN_SPEC', 'Forged single piston mass'),
      compressionRatioDelta: specNumber(0, 'ratio', 'FICTIONAL_DESIGN_SPEC', 'Matches baseline 11.0:1 crown dish'),
    },
  }),
  buildEngineSubsystemPart({
    id: 'ENGINE_PISTON_HIGH_COMPRESSION',
    name: 'Forged High-Compression Piston Set (4x, 86.0 mm, +1.2 CR)',
    componentType: 'piston',
    massKg: 1.48,
    dims: [0.38, 0.086, 0.058],
    materialId: 'ALUMINUM_4032_FORGED',
    mountNodeKey: 'engine.pistons',
    description: 'Domed-crown piston set raising static compression ratio (requires high-octane fuel).',
    animationRole: 'piston',
    explodedOffset: { x: 0, y: 0, z: 0.28 },
    compatibility: {
      cylinderBoreM: mmToMetres(86.0),
      boreClearanceMinM: mmToMetres(0.06),
      compressionHeightM: mmToMetres(31.0),
      wristPinDiameterM: mmToMetres(21.0),
      requiredFuelOctaneRON: 98,
      cylinderCount: 4,
    },
    properties: {
      perPistonMassKg: specNumber(0.37, 'kg', 'FICTIONAL_DESIGN_SPEC', 'Domed forged single piston mass'),
      compressionRatioDelta: specNumber(1.2, 'ratio', 'FICTIONAL_DESIGN_SPEC', 'Nominal dome reduction in clearance volume'),
    },
  }),
  buildEngineSubsystemPart({
    id: 'ENGINE_PISTON_OVERSIZE_88MM',
    name: 'Oversize Bore Piston Set (4x, 88.0 mm — Bore Mismatch Test)',
    componentType: 'piston',
    massKg: 1.62,
    dims: [0.38, 0.088, 0.056],
    materialId: 'ALUMINUM_4032_FORGED',
    mountNodeKey: 'engine.pistons',
    description: '88.0 mm bore piston set incompatible with stock 86.0 mm cylinder liners.',
    animationRole: 'piston',
    explodedOffset: { x: 0, y: 0, z: 0.28 },
    compatibility: {
      cylinderBoreM: mmToMetres(88.0),
      boreClearanceMinM: mmToMetres(0.06),
      compressionHeightM: mmToMetres(31.0),
      wristPinDiameterM: mmToMetres(21.0),
      cylinderCount: 4,
    },
  }),
  buildEngineSubsystemPart({
    id: 'ENGINE_PISTON_PIN_23MM',
    name: 'Heavy-Duty Pin Piston Set (4x, 86.0 mm, 23 mm Pin — Mismatch Test)',
    componentType: 'piston',
    massKg: 1.60,
    dims: [0.38, 0.086, 0.056],
    materialId: 'ALUMINUM_4032_FORGED',
    mountNodeKey: 'engine.pistons',
    description: '86.0 mm piston using 23.0 mm wrist pin incompatible with standard 21.0 mm rods.',
    animationRole: 'piston',
    explodedOffset: { x: 0, y: 0, z: 0.28 },
    compatibility: {
      cylinderBoreM: mmToMetres(86.0),
      boreClearanceMinM: mmToMetres(0.06),
      compressionHeightM: mmToMetres(31.0),
      wristPinDiameterM: mmToMetres(23.0),
      cylinderCount: 4,
    },
  }),

  buildEngineSubsystemPart({
    id: 'ENGINE_RINGS_STD_86',
    name: 'Piston Ring Pack Set (4x, 86.0 mm)',
    componentType: 'piston_rings',
    massKg: 0.24,
    dims: [0.38, 0.086, 0.012],
    materialId: 'STEEL_4340_FORGED',
    mountNodeKey: 'engine.piston_rings',
    description: 'Top compression, scraper, and oil control ring sets for 86.0 mm bore.',
    explodedOffset: { x: 0, y: 0, z: 0.36 },
    compatibility: { cylinderBoreM: mmToMetres(86.0) },
  }),
  buildEngineSubsystemPart({
    id: 'ENGINE_WRIST_PIN_21MM',
    name: 'Floating Wrist Pin Set (4x, 21.0 mm)',
    componentType: 'wrist_pin',
    massKg: 0.44,
    dims: [0.38, 0.021, 0.021],
    materialId: 'STEEL_4340_FORGED',
    mountNodeKey: 'engine.wrist_pins',
    description: 'Full-floating alloy steel wrist pins (21.0 mm OD).',
    explodedOffset: { x: 0, y: 0.14, z: 0.24 },
    compatibility: { wristPinDiameterM: mmToMetres(21.0) },
  }),
  buildEngineSubsystemPart({
    id: 'ENGINE_CONROD_STANDARD',
    name: 'Standard Forged I-Beam Connecting Rods (4x, 145 mm)',
    componentType: 'connecting_rod',
    massKg: 2.24,
    dims: [0.38, 0.072, 0.195],
    materialId: 'STEEL_4340_FORGED',
    mountNodeKey: 'engine.connecting_rods',
    description: 'Baseline connecting rods (145 mm C-to-C, 21 mm small end, 48 mm big end).',
    animationRole: 'connecting_rod',
    explodedOffset: { x: 0, y: 0, z: -0.08 },
    compatibility: {
      connectingRodLengthM: mmToMetres(145.0),
      wristPinDiameterM: mmToMetres(21.0),
      bigEndJournalDiameterM: mmToMetres(48.0),
      cylinderCount: 4,
    },
  }),
  buildEngineSubsystemPart({
    id: 'ENGINE_CONROD_FORGED_HBEAM',
    name: 'Heavy-Duty H-Beam Connecting Rods (4x, 145 mm)',
    componentType: 'connecting_rod',
    massKg: 2.08,
    dims: [0.38, 0.074, 0.195],
    materialId: 'STEEL_4340_FORGED',
    mountNodeKey: 'engine.connecting_rods',
    description: 'Lightened H-beam connecting rods for high-RPM/boosted loads.',
    animationRole: 'connecting_rod',
    explodedOffset: { x: 0, y: 0, z: -0.08 },
    compatibility: {
      connectingRodLengthM: mmToMetres(145.0),
      wristPinDiameterM: mmToMetres(21.0),
      bigEndJournalDiameterM: mmToMetres(48.0),
      cylinderCount: 4,
    },
  }),
  buildEngineSubsystemPart({
    id: 'ENGINE_CRANK_KEW2000_86',
    name: 'KEW-2000 Forged Steel Crankshaft (86 mm Stroke)',
    componentType: 'crankshaft',
    massKg: 14.8,
    dims: [0.51, 0.15, 0.15],
    materialId: 'STEEL_4340_FORGED',
    mountNodeKey: 'engine.crankshaft',
    description: 'Five-main-journal inline-4 forged crankshaft (48 mm rod journals, 86 mm stroke).',
    animationRole: 'crankshaft',
    rotationAxis: { x: 1, y: 0, z: 0 },
    explodedOffset: { x: 0, y: 0, z: -0.26 },
    compatibility: {
      bigEndJournalDiameterM: mmToMetres(48.0),
      cylinderCount: 4,
    },
  }),
  buildEngineSubsystemPart({
    id: 'ENGINE_MAIN_BEARINGS_STD',
    name: 'Tri-Metal Main Bearing Set (5 Journals)',
    componentType: 'main_bearings',
    massKg: 0.36,
    dims: [0.46, 0.06, 0.06],
    materialId: 'STEEL_MILD_STRUCTURAL',
    mountNodeKey: 'engine.main_bearings',
    description: 'Hydrodynamic journal bearing shells for 5 main saddles.',
    explodedOffset: { x: 0, y: 0, z: -0.34 },
  }),
  buildEngineSubsystemPart({
    id: 'ENGINE_HEAD_DOHC_16V',
    name: 'DOHC 16-Valve Cast Aluminum Cylinder Head',
    componentType: 'cylinder_head',
    massKg: 16.2,
    dims: [0.48, 0.28, 0.16],
    materialId: 'ALUMINUM_A356_CAST',
    mountNodeKey: 'engine.cylinder_head',
    description: 'Pent-roof combustion chamber head with dual overhead cam carriers.',
    explodedOffset: { x: 0, y: 0, z: 0.44 },
    compatibility: { cylinderCount: 4, cylinderBoreM: mmToMetres(86.0) },
  }),
  buildEngineSubsystemPart({
    id: 'ENGINE_VALVE_INTAKE_STD',
    name: 'Intake Valve Set (8x, 33 mm)',
    componentType: 'intake_valves',
    massKg: 0.48,
    dims: [0.40, 0.08, 0.10],
    materialId: 'STEEL_4340_FORGED',
    mountNodeKey: 'engine.intake_valves',
    description: 'Eight stainless-steel intake valves.',
    animationRole: 'valve_intake',
    explodedOffset: { x: 0, y: 0.12, z: 0.52 },
  }),
  buildEngineSubsystemPart({
    id: 'ENGINE_VALVE_EXHAUST_STD',
    name: 'Exhaust Valve Set (8x, 28 mm)',
    componentType: 'exhaust_valves',
    massKg: 0.42,
    dims: [0.40, 0.08, 0.10],
    materialId: 'STEEL_4340_FORGED',
    mountNodeKey: 'engine.exhaust_valves',
    description: 'Eight heat-resistant exhaust valves.',
    animationRole: 'valve_exhaust',
    explodedOffset: { x: 0, y: -0.12, z: 0.52 },
  }),
  buildEngineSubsystemPart({
    id: 'ENGINE_VALVE_SPRINGS_STD',
    name: 'Valve Spring & Retainer Set (16x)',
    componentType: 'valve_springs',
    massKg: 0.72,
    dims: [0.40, 0.16, 0.06],
    materialId: 'STEEL_4340_FORGED',
    mountNodeKey: 'engine.valve_springs',
    description: 'Conical steel valve springs rated to 7400 RPM baseline.',
    explodedOffset: { x: 0, y: 0, z: 0.58 },
  }),
  buildEngineSubsystemPart({
    id: 'ENGINE_CAM_STREET_DOHC',
    name: 'Street Profile DOHC Camshaft Pair',
    componentType: 'camshafts',
    massKg: 4.9,
    dims: [0.44, 0.16, 0.06],
    materialId: 'CAST_IRON_GREY',
    mountNodeKey: 'engine.camshafts',
    description: 'Baseline intake and exhaust camshafts (driven at 0.5× crankshaft speed).',
    animationRole: 'camshaft',
    rotationAxis: { x: 1, y: 0, z: 0 },
    explodedOffset: { x: 0, y: 0, z: 0.66 },
  }),
  buildEngineSubsystemPart({
    id: 'ENGINE_TIMING_CHAIN_STD',
    name: 'Roller Timing Chain Kit',
    componentType: 'timing_system',
    massKg: 1.9,
    dims: [0.12, 0.22, 0.36],
    materialId: 'STEEL_4340_FORGED',
    mountNodeKey: 'engine.timing_system',
    description: 'Front-mounted roller timing chain, guides, sprockets, and hydraulic tensioner.',
    explodedOffset: { x: 0.34, y: 0, z: 0.12 },
  }),
  buildEngineSubsystemPart({
    id: 'ENGINE_INTAKE_MANIFOLD_NA',
    name: 'Tuned Composite Intake Manifold (NA)',
    componentType: 'intake_manifold',
    massKg: 3.4,
    dims: [0.42, 0.24, 0.22],
    materialId: 'COMPOSITE_TRIM',
    mountNodeKey: 'engine.intake_manifold',
    description: 'Four-runner plenum intake manifold for naturally aspirated breathing.',
    explodedOffset: { x: 0, y: 0.34, z: 0.28 },
  }),
  buildEngineSubsystemPart({
    id: 'ENGINE_THROTTLE_BODY_60MM',
    name: '60 mm Electronic Throttle Body',
    componentType: 'throttle_body',
    massKg: 1.1,
    dims: [0.12, 0.12, 0.12],
    materialId: 'ALUMINUM_6061_T6',
    mountNodeKey: 'engine.throttle_body',
    description: 'Drive-by-wire butterfly throttle valve.',
    explodedOffset: { x: 0.24, y: 0.38, z: 0.28 },
  }),
  buildEngineSubsystemPart({
    id: 'ENGINE_INJECTORS_STD_320',
    name: 'Sequential Fuel Rail & Injectors (4x)',
    componentType: 'fuel_injection',
    massKg: 1.3,
    dims: [0.38, 0.10, 0.08],
    materialId: 'ALUMINUM_6061_T6',
    mountNodeKey: 'engine.fuel_injection',
    description: 'Port fuel rail supporting baseline NA fuel flow.',
    explodedOffset: { x: 0, y: 0.28, z: 0.40 },
    compatibility: {
      fuelFlowCapacityKgS: 0.018,
    },
  }),
  buildEngineSubsystemPart({
    id: 'ENGINE_IGNITION_COP_STD',
    name: 'Coil-on-Plug Ignition Set (4x)',
    componentType: 'ignition',
    massKg: 1.15,
    dims: [0.38, 0.08, 0.14],
    materialId: 'COMPOSITE_TRIM',
    mountNodeKey: 'engine.ignition',
    description: 'Individual ignition coils and iridium spark plugs.',
    explodedOffset: { x: 0, y: 0, z: 0.74 },
  }),
  buildEngineSubsystemPart({
    id: 'ENGINE_WATER_PUMP_STD',
    name: 'Mechanical Water Pump & Thermostat',
    componentType: 'cooling',
    massKg: 2.3,
    dims: [0.16, 0.16, 0.14],
    materialId: 'ALUMINUM_A356_CAST',
    mountNodeKey: 'engine.cooling',
    description: 'Belt-driven centrifugal coolant pump and thermostat housing.',
    explodedOffset: { x: 0.40, y: 0.16, z: 0 },
  }),
  buildEngineSubsystemPart({
    id: 'ENGINE_OIL_PUMP_WET_SUMP',
    name: 'Wet-Sump Oil Pan & Pump Assembly',
    componentType: 'lubrication',
    massKg: 7.4,
    dims: [0.46, 0.26, 0.16],
    materialId: 'ALUMINUM_A356_CAST',
    mountNodeKey: 'engine.lubrication',
    description: 'Internal rotor oil pump, windage tray, pickup, filter housing, and cast aluminum sump.',
    explodedOffset: { x: 0, y: 0, z: -0.44 },
  }),
  buildEngineSubsystemPart({
    id: 'ENGINE_EXHAUST_HEADER_4_2_1',
    name: '4-2-1 Tubular Exhaust Manifold',
    componentType: 'exhaust',
    massKg: 6.8,
    dims: [0.46, 0.24, 0.26],
    materialId: 'STEEL_MILD_STRUCTURAL',
    mountNodeKey: 'engine.exhaust',
    description: 'Equal-length primary exhaust header for naturally aspirated scavenging.',
    explodedOffset: { x: 0, y: -0.34, z: 0.18 },
  }),
  buildEngineSubsystemPart({
    id: 'ENGINE_FI_NONE_NA_PLATE',
    name: 'Naturally Aspirated (No Forced Induction)',
    componentType: 'forced_induction',
    massKg: 0.25,
    dims: [0.10, 0.10, 0.04],
    materialId: 'ALUMINUM_6061_T6',
    mountNodeKey: 'engine.forced_induction',
    description: 'Blanking cover preserving NA configuration and forced-induction mounting interface.',
    availability: 'IMPLEMENTED_DATA',
  }),
  buildEngineSubsystemPart({
    id: 'ENGINE_FI_TURBO_KIT_CONCEPT',
    name: 'KEW-T28 Turbocharger Kit (Requires Upgraded Cooling & Fuel)',
    componentType: 'forced_induction',
    massKg: 14.5,
    dims: [0.32, 0.28, 0.28],
    materialId: 'CAST_IRON_GREY',
    mountNodeKey: 'engine.forced_induction',
    description: 'Single-scroll turbocharger assembly requiring intercooled cooling upgrade and higher-flow fuel rail.',
    animationRole: 'turbo_rotor',
    explodedOffset: { x: 0.18, y: -0.46, z: 0.16 },
    availability: 'CONCEPT',
    compatibility: {
      requiresSubsystemSlots: ['cooling.radiator_hd', 'fuel.injectors_hd'],
      requiredCoolingWatts: 105_000,
      requiredFuelOctaneRON: 98,
    },
  }),

  // ======================== TRANSMISSION ========================
  {
    id: 'KX01_TRANS_6MT_STD',
    name: 'KEW-M60 6-Speed Manual Gearbox (320 N·m Rated)',
    category: 'transmission',
    manufacturer: FICTIONAL_MFG,
    componentType: 'transmission',
    mass: specNumber(41.5, 'kg', 'FICTIONAL_DESIGN_SPEC', 'KX-01 baseline 6MT aluminum-case gearbox'),
    dimensions: makeDims(0.62, 0.34, 0.34),
    materialId: 'ALUMINUM_A356_CAST',
    connectionPoints: [
      { id: 'trans.bellhousing', interfaceType: 'bellhousing_kx_rwd', localPosition: { x: 0.31, y: 0, z: 0 }, direction: 'male', required: true },
      { id: 'trans.output', interfaceType: 'driveshaft_kx_rwd', localPosition: { x: -0.31, y: 0, z: 0 }, direction: 'female', required: true },
    ],
    compatibility: {
      bellhousingInterface: 'bellhousing_kx_rwd',
      inputShaftInterface: 'spline_24t_kx',
      driveshaftInterface: 'driveshaft_kx_rwd',
      maxTorqueNm: 320,
    },
    properties: {
      gears: specNumber(6, 'count', 'FICTIONAL_DESIGN_SPEC', 'Six forward speeds + reverse'),
    },
    visualMetadata: makeVisual('powertrain.transmission', '6-speed manual gearbox casing and internal gearset (asset pending).', {
      explodedOffset: { x: -0.52, y: 0, z: 0 },
    }),
    availability: 'ASSET_PENDING',
  },
  {
    id: 'KX01_TRANS_6MT_HD',
    name: 'KEW-M60-HD Reinforced 6-Speed Manual (550 N·m Rated)',
    category: 'transmission',
    manufacturer: FICTIONAL_MFG,
    componentType: 'transmission',
    mass: specNumber(48.0, 'kg', 'FICTIONAL_DESIGN_SPEC', 'Upgraded gearset and housing'),
    dimensions: makeDims(0.64, 0.36, 0.36),
    materialId: 'ALUMINUM_A356_CAST',
    connectionPoints: [
      { id: 'transhd.bellhousing', interfaceType: 'bellhousing_kx_rwd', localPosition: { x: 0.32, y: 0, z: 0 }, direction: 'male', required: true },
      { id: 'transhd.output', interfaceType: 'driveshaft_kx_rwd', localPosition: { x: -0.32, y: 0, z: 0 }, direction: 'female', required: true },
    ],
    compatibility: {
      bellhousingInterface: 'bellhousing_kx_rwd',
      inputShaftInterface: 'spline_24t_kx',
      driveshaftInterface: 'driveshaft_kx_rwd',
      maxTorqueNm: 550,
    },
    properties: {
      gears: specNumber(6, 'count', 'FICTIONAL_DESIGN_SPEC', 'Reinforced six-speed ratios'),
    },
    visualMetadata: makeVisual('powertrain.transmission', 'Heavy-duty manual gearbox for turbocharged powertrains.'),
    availability: 'ASSET_PENDING',
  },
  {
    id: 'KX01_TRANS_6MT_LIGHT',
    name: 'KEW-M50 Light Manual (220 N·m Rated — Torque Limit Test)',
    category: 'transmission',
    manufacturer: FICTIONAL_MFG,
    componentType: 'transmission',
    mass: specNumber(34.0, 'kg', 'FICTIONAL_DESIGN_SPEC', 'Light-duty gearbox for torque warning check'),
    dimensions: makeDims(0.56, 0.30, 0.30),
    materialId: 'ALUMINUM_A356_CAST',
    connectionPoints: [
      { id: 'translt.bellhousing', interfaceType: 'bellhousing_kx_rwd', localPosition: { x: 0.28, y: 0, z: 0 }, direction: 'male', required: true },
      { id: 'translt.output', interfaceType: 'driveshaft_kx_rwd', localPosition: { x: -0.28, y: 0, z: 0 }, direction: 'female', required: true },
    ],
    compatibility: {
      bellhousingInterface: 'bellhousing_kx_rwd',
      inputShaftInterface: 'spline_24t_kx',
      driveshaftInterface: 'driveshaft_kx_rwd',
      maxTorqueNm: 220,
    },
    properties: {},
    visualMetadata: makeVisual('powertrain.transmission', 'Light-duty gearbox near torque ceiling of baseline engine.'),
    availability: 'CONCEPT',
  },

  // ======================== DIFFERENTIAL ========================
  {
    id: 'KX01_DIFF_OPEN_390',
    name: 'Rear Differential (Open, 3.90:1 Final Drive)',
    category: 'differential',
    manufacturer: FICTIONAL_MFG,
    componentType: 'differential',
    mass: specNumber(29.0, 'kg', 'FICTIONAL_DESIGN_SPEC', 'Cast aluminum housing rear differential'),
    dimensions: makeDims(0.32, 0.36, 0.28),
    materialId: 'ALUMINUM_A356_CAST',
    connectionPoints: [
      { id: 'diff.input', interfaceType: 'driveshaft_kx_rwd', localPosition: { x: 0.16, y: 0, z: 0 }, direction: 'male', required: true },
    ],
    compatibility: {
      driveshaftInterface: 'driveshaft_kx_rwd',
      maxTorqueNm: 380,
    },
    properties: {
      finalDriveRatio: specNumber(3.9, 'ratio', 'FICTIONAL_DESIGN_SPEC', 'Baseline final drive ratio'),
    },
    visualMetadata: makeVisual('powertrain.differential', 'Open rear differential assembly (torque vectoring pending physics engine).'),
    availability: 'ASSET_PENDING',
  },
  {
    id: 'KX01_DIFF_LSD_410',
    name: 'Helical LSD Rear Differential (4.10:1 Final Drive)',
    category: 'differential',
    manufacturer: FICTIONAL_MFG,
    componentType: 'differential',
    mass: specNumber(31.5, 'kg', 'FICTIONAL_DESIGN_SPEC', 'Helical gear limited-slip differential'),
    dimensions: makeDims(0.32, 0.36, 0.28),
    materialId: 'STEEL_4340_FORGED',
    connectionPoints: [
      { id: 'difflsd.input', interfaceType: 'driveshaft_kx_rwd', localPosition: { x: 0.16, y: 0, z: 0 }, direction: 'male', required: true },
    ],
    compatibility: {
      driveshaftInterface: 'driveshaft_kx_rwd',
      maxTorqueNm: 550,
    },
    properties: {
      finalDriveRatio: specNumber(4.1, 'ratio', 'FICTIONAL_DESIGN_SPEC', 'Shorter sport final drive'),
    },
    visualMetadata: makeVisual('powertrain.differential', 'Limited-slip rear differential unit.'),
    availability: 'ASSET_PENDING',
  },

  // ======================== SUSPENSION & STEERING ========================
  {
    id: 'KX01_SUSP_COILOVER_STD',
    name: 'KX-01 Double-Wishbone Coilover Set (4 Corners)',
    category: 'suspension',
    manufacturer: FICTIONAL_MFG,
    componentType: 'suspension',
    mass: specNumber(38.0, 'kg', 'FICTIONAL_DESIGN_SPEC', 'Combined control arms, uprights, springs, and dampers'),
    dimensions: makeDims(0.42, 0.38, 0.48),
    materialId: 'ALUMINUM_6061_T6',
    connectionPoints: [
      { id: 'susp.mount', interfaceType: 'susp_double_wishbone_kx', localPosition: ZERO, direction: 'male', required: true },
    ],
    compatibility: {
      mountInterfaces: ['susp_double_wishbone_kx'],
      travelRangeM: { min: -0.075, max: 0.085 },
      maxLoadN: 5500, // per corner static/dynamic rating assumption
    },
    properties: {
      springRateFrontNm: specNumber(52_000, 'N', 'FICTIONAL_DESIGN_SPEC', 'Nominal spring rate N/m (stored as baseline parameter)'),
    },
    visualMetadata: makeVisual('chassis.suspension', 'Baseline double-wishbone coilover suspension.', {
      animationRole: 'suspension_upright',
    }),
    availability: 'PHYSICS_PENDING',
  },
  {
    id: 'KX01_STEER_RACK_EPAS',
    name: 'Electric Power-Assisted Rack & Pinion Steering',
    category: 'steering',
    manufacturer: FICTIONAL_MFG,
    componentType: 'steering_rack',
    mass: specNumber(13.5, 'kg', 'FICTIONAL_DESIGN_SPEC', 'Baseline steering rack and electric assist column'),
    dimensions: makeDims(0.24, 1.18, 0.22),
    materialId: 'ALUMINUM_6061_T6',
    connectionPoints: [
      { id: 'steer.mount', interfaceType: 'steering_rack_kx', localPosition: ZERO, direction: 'male', required: true },
    ],
    compatibility: { compatibleVehicleIds: ['KX-01', 'kx-01-roadster'] },
    properties: {},
    visualMetadata: makeVisual('chassis.steering', 'Steering rack assembly (force feedback solver pending).', {
      animationRole: 'steering_rack',
    }),
    availability: 'PHYSICS_PENDING',
  },

  // ======================== WHEELS, TYRES & BRAKES ========================
  {
    id: 'KX01_WHEEL_17X8_ALLOY',
    name: '17×8J Cast Alloy Wheel Set (4x, 5×114.3)',
    category: 'wheel',
    manufacturer: FICTIONAL_MFG,
    componentType: 'wheel',
    mass: specNumber(36.0, 'kg', 'FICTIONAL_DESIGN_SPEC', '9.0 kg per wheel × 4'),
    dimensions: makeDims(0.47, 0.47, 0.23),
    materialId: 'ALUMINUM_A356_CAST',
    connectionPoints: [
      { id: 'wheel17.hub', interfaceType: 'wheel_hub_5x114_3', localPosition: ZERO, direction: 'male', required: true },
    ],
    compatibility: {
      boltPattern: '5x114.3',
      wheelDiameterM: 0.4318, // 17 inches in exact metres
    },
    properties: {
      diameterIn: specNumber(17, 'enum', 'FICTIONAL_DESIGN_SPEC', 'Nominal bead seat diameter (0.4318 m)'),
    },
    visualMetadata: makeVisual('wheels.rims', '17-inch cast alloy wheel set (5×114.3).', {
      animationRole: 'wheel',
      rotationAxis: { x: 0, y: 1, z: 0 },
    }),
    availability: 'ASSET_PENDING',
  },
  {
    id: 'KX01_WHEEL_18X9_FORGED',
    name: '18×9J Forged Alloy Wheel Set (4x, 5×114.3)',
    category: 'wheel',
    manufacturer: FICTIONAL_MFG,
    componentType: 'wheel',
    mass: specNumber(33.2, 'kg', 'FICTIONAL_DESIGN_SPEC', '8.3 kg per forged wheel × 4'),
    dimensions: makeDims(0.50, 0.50, 0.25),
    materialId: 'ALUMINUM_6061_T6',
    connectionPoints: [
      { id: 'wheel18.hub', interfaceType: 'wheel_hub_5x114_3', localPosition: ZERO, direction: 'male', required: true },
    ],
    compatibility: {
      boltPattern: '5x114.3',
      wheelDiameterM: 0.4572, // 18 inches in exact metres
    },
    properties: {},
    visualMetadata: makeVisual('wheels.rims', '18-inch forged alloy wheel set clearing larger brake rotors.', {
      animationRole: 'wheel',
      rotationAxis: { x: 0, y: 1, z: 0 },
    }),
    availability: 'ASSET_PENDING',
  },
  {
    id: 'KX01_WHEEL_INCOMPAT_4X100',
    name: '15×7J Classic Wheel Set (4x, 4×100 — Bolt Mismatch Test)',
    category: 'wheel',
    manufacturer: FICTIONAL_MFG,
    componentType: 'wheel',
    mass: specNumber(28.0, 'kg', 'FICTIONAL_DESIGN_SPEC', 'Test wheel with incompatible 4×100 hub pattern'),
    dimensions: makeDims(0.41, 0.41, 0.20),
    materialId: 'ALUMINUM_A356_CAST',
    connectionPoints: [
      { id: 'wheel15.hub', interfaceType: 'wheel_hub_4x100', localPosition: ZERO, direction: 'male', required: true },
    ],
    compatibility: {
      boltPattern: '4x100',
      wheelDiameterM: 0.381, // 15 inches
    },
    properties: {},
    visualMetadata: makeVisual('wheels.rims', 'Test wheel incompatible with KX-01 5×114.3 hubs.'),
    availability: 'CONCEPT',
  },
  {
    id: 'KX01_TYRE_225_45_R17_SUMMER',
    name: '225/45 R17 Performance Summer Tyre Set (4x)',
    category: 'tyre',
    manufacturer: FICTIONAL_MFG,
    componentType: 'tyre',
    mass: specNumber(40.0, 'kg', 'FICTIONAL_DESIGN_SPEC', '10.0 kg per tyre × 4'),
    dimensions: makeDims(0.634, 0.634, 0.225),
    materialId: 'RUBBER_COMPOUND_PERFORMANCE',
    connectionPoints: [
      { id: 'tyre17.bead', interfaceType: 'tyre_bead_17', localPosition: ZERO, direction: 'male', required: true },
    ],
    compatibility: {
      tyreRimDiameterM: 0.4318, // 17 inches
    },
    properties: {},
    visualMetadata: makeVisual('wheels.tyres', '225/45 R17 street summer tyres (Pacejka/brush tyre physics pending).'),
    availability: 'PHYSICS_PENDING',
  },
  {
    id: 'KX01_TYRE_245_40_R18_TRACK',
    name: '245/40 R18 Track Compound Tyre Set (4x)',
    category: 'tyre',
    manufacturer: FICTIONAL_MFG,
    componentType: 'tyre',
    mass: specNumber(42.4, 'kg', 'FICTIONAL_DESIGN_SPEC', '10.6 kg per tyre × 4'),
    dimensions: makeDims(0.653, 0.653, 0.245),
    materialId: 'RUBBER_COMPOUND_PERFORMANCE',
    connectionPoints: [
      { id: 'tyre18.bead', interfaceType: 'tyre_bead_18', localPosition: ZERO, direction: 'male', required: true },
    ],
    compatibility: {
      tyreRimDiameterM: 0.4572, // 18 inches
    },
    properties: {},
    visualMetadata: makeVisual('wheels.tyres', '245/40 R18 track tyres requiring 18-inch wheels.'),
    availability: 'PHYSICS_PENDING',
  },
  {
    id: 'KX01_BRAKE_STD_300MM',
    name: '300 mm Ventilated Disc Brake Set (4 Corners, 5×114.3)',
    category: 'brake',
    manufacturer: FICTIONAL_MFG,
    componentType: 'brake_assembly',
    mass: specNumber(34.0, 'kg', 'FICTIONAL_DESIGN_SPEC', 'Rotors, calipers, pads, lines across 4 corners'),
    dimensions: makeDims(0.30, 0.30, 0.14),
    materialId: 'CAST_IRON_GREY',
    connectionPoints: [
      { id: 'brake300.hub', interfaceType: 'wheel_hub_5x114_3', localPosition: ZERO, direction: 'bidirectional', required: true },
    ],
    compatibility: {
      boltPattern: '5x114.3',
      minWheelDiameterM: 0.4064, // 16-inch minimum wheel clearance
    },
    properties: {},
    visualMetadata: makeVisual('chassis.brakes', '300 mm baseline disc brakes with 5×114.3 hub flange.'),
    availability: 'PHYSICS_PENDING',
  },
  {
    id: 'KX01_BRAKE_TRACK_330MM',
    name: '330 mm 4-Piston Track Brake Set (Requires ≥ 18" Wheels)',
    category: 'brake',
    manufacturer: FICTIONAL_MFG,
    componentType: 'brake_assembly',
    mass: specNumber(38.5, 'kg', 'FICTIONAL_DESIGN_SPEC', 'Larger rotors and forged 4-piston calipers'),
    dimensions: makeDims(0.33, 0.33, 0.16),
    materialId: 'CAST_IRON_GREY',
    connectionPoints: [
      { id: 'brake330.hub', interfaceType: 'wheel_hub_5x114_3', localPosition: ZERO, direction: 'bidirectional', required: true },
    ],
    compatibility: {
      boltPattern: '5x114.3',
      minWheelDiameterM: 0.4572, // requires 18-inch wheels minimum
    },
    properties: {},
    visualMetadata: makeVisual('chassis.brakes', '330 mm track brake package requiring 18-inch wheel clearance.'),
    availability: 'PHYSICS_PENDING',
  },

  // ======================== FUEL, COOLING, ELECTRICAL, INTERIOR ========================
  {
    id: 'KX01_FUEL_TANK_STD',
    name: '50 L Fuel Tank & Pump Assembly (Dry)',
    category: 'fuel',
    manufacturer: FICTIONAL_MFG,
    componentType: 'fuel_system',
    mass: specNumber(14.5, 'kg', 'FICTIONAL_DESIGN_SPEC', 'Dry fuel cell, baffles, sender, and lift pump'),
    dimensions: makeDims(0.68, 0.84, 0.28),
    materialId: 'ALUMINUM_6061_T6',
    connectionPoints: [
      { id: 'fuel.mount', interfaceType: 'fuel_tank_kx', localPosition: ZERO, direction: 'male', required: true },
    ],
    compatibility: {
      fuelOctaneSupportRON: 98,
      fuelFlowCapacityKgS: 0.03,
    },
    properties: {
      capacityM3: specNumber(0.05, 'm³', 'FICTIONAL_DESIGN_SPEC', '50 L baseline fuel capacity'),
    },
    visualMetadata: makeVisual('systems.fuel', 'Fuel tank and pump module (slosh/mass depletion pending).'),
    availability: 'ASSET_PENDING',
  },
  {
    id: 'KX01_COOLING_RAD_STD',
    name: 'Baseline Aluminum Radiator & Fan (85 kW Rejection)',
    category: 'cooling',
    manufacturer: FICTIONAL_MFG,
    componentType: 'cooling_system',
    mass: specNumber(10.8, 'kg', 'FICTIONAL_DESIGN_SPEC', 'Dry radiator core, shroud, and electric fan'),
    dimensions: makeDims(0.08, 0.68, 0.44),
    materialId: 'ALUMINUM_6061_T6',
    connectionPoints: [
      { id: 'cool.mount', interfaceType: 'radiator_kx', localPosition: ZERO, direction: 'male', required: true },
    ],
    compatibility: {
      coolingCapacityWatts: 85_000,
    },
    properties: {},
    visualMetadata: makeVisual('systems.cooling', 'Front-mounted radiator rated for 85 kW baseline NA heat rejection.'),
    availability: 'ASSET_PENDING',
  },
  {
    id: 'KX01_COOLING_RAD_HD',
    name: 'High-Capacity Twin-Pass Radiator (150 kW Rejection)',
    category: 'cooling',
    manufacturer: FICTIONAL_MFG,
    componentType: 'cooling_system',
    mass: specNumber(14.2, 'kg', 'FICTIONAL_DESIGN_SPEC', 'Thicker aluminum core for boosted/track duty'),
    dimensions: makeDims(0.11, 0.68, 0.46),
    materialId: 'ALUMINUM_6061_T6',
    connectionPoints: [
      { id: 'coolhd.mount', interfaceType: 'radiator_kx', localPosition: ZERO, direction: 'male', required: true },
    ],
    compatibility: {
      coolingCapacityWatts: 150_000,
    },
    properties: {},
    visualMetadata: makeVisual('systems.cooling', 'High-capacity radiator supporting turbocharged engine heat loads.'),
    availability: 'ASSET_PENDING',
  },
  {
    id: 'KX01_ELEC_12V_STD',
    name: '12 V Electrical Harness, Battery & ECU Pack',
    category: 'electrical',
    manufacturer: FICTIONAL_MFG,
    componentType: 'electrical_system',
    mass: specNumber(22.0, 'kg', 'FICTIONAL_DESIGN_SPEC', 'AGM battery, alternator, wiring harness, and ECU'),
    dimensions: makeDims(0.32, 0.24, 0.22),
    materialId: 'COMPOSITE_TRIM',
    connectionPoints: [
      { id: 'elec.mount', interfaceType: 'electrical_12v_kx', localPosition: ZERO, direction: 'bidirectional', required: true },
    ],
    compatibility: {
      systemVoltageV: 12,
    },
    properties: {
      voltageV: specNumber(12, 'V', 'FICTIONAL_DESIGN_SPEC', 'Nominal automotive 12 V bus'),
    },
    visualMetadata: makeVisual('systems.electrical', '12 V power distribution, AGM battery, and ECU assembly.'),
    availability: 'ASSET_PENDING',
  },
  {
    id: 'KX01_INT_SEATS_SPORT',
    name: 'Sport Bucket Seats Pair',
    category: 'interior',
    manufacturer: FICTIONAL_MFG,
    componentType: 'interior_seats',
    mass: specNumber(32.0, 'kg', 'FICTIONAL_DESIGN_SPEC', 'Two manual-adjust composite sport seats'),
    dimensions: makeDims(0.62, 1.18, 0.88),
    materialId: 'COMPOSITE_TRIM',
    connectionPoints: [{ id: 'int.seats', interfaceType: 'interior_seats_kx', localPosition: ZERO, direction: 'male', required: true }],
    compatibility: { compatibleVehicleIds: ['KX-01', 'kx-01-roadster'] },
    properties: {},
    visualMetadata: makeVisual('interior.seats', 'Twin roadster sport seats (interior GLB pack pending).'),
    availability: 'ASSET_PENDING',
  },
  {
    id: 'KX01_INT_DASH_STD',
    name: 'Instrument Dashboard & Center Console',
    category: 'interior',
    manufacturer: FICTIONAL_MFG,
    componentType: 'interior_dashboard',
    mass: specNumber(24.0, 'kg', 'FICTIONAL_DESIGN_SPEC', 'Dashboard carrier, gauges, and HVAC ducting'),
    dimensions: makeDims(0.46, 1.38, 0.36),
    materialId: 'COMPOSITE_TRIM',
    connectionPoints: [{ id: 'int.dash', interfaceType: 'interior_dash_kx', localPosition: ZERO, direction: 'male', required: true }],
    compatibility: { compatibleVehicleIds: ['KX-01', 'kx-01-roadster'] },
    properties: {},
    visualMetadata: makeVisual('interior.dashboard', 'Roadster dashboard assembly (interior GLB pack pending).'),
    availability: 'ASSET_PENDING',
  },
  {
    id: 'KX01_INT_STEER_WHEEL',
    name: '350 mm Sport Steering Wheel',
    category: 'interior',
    manufacturer: FICTIONAL_MFG,
    componentType: 'interior_steering_wheel',
    mass: specNumber(2.1, 'kg', 'FICTIONAL_DESIGN_SPEC', 'Aluminum-spoke 350 mm steering wheel'),
    dimensions: makeDims(0.12, 0.35, 0.35),
    materialId: 'ALUMINUM_6061_T6',
    connectionPoints: [{ id: 'int.wheel', interfaceType: 'interior_steer_kx', localPosition: ZERO, direction: 'male', required: true }],
    compatibility: { compatibleVehicleIds: ['KX-01', 'kx-01-roadster'] },
    properties: {},
    visualMetadata: makeVisual('interior.steering_wheel', 'Driver steering wheel assembly.'),
    availability: 'ASSET_PENDING',
  },
];

/** Creates a pre-populated ComponentRegistry containing all KX-01 baseline & variant parts. */
export function createKx01ComponentRegistry(): ComponentRegistry {
  const registry = new ComponentRegistry();
  registry.registerMany(KX01_COMPONENTS);
  return registry;
}
