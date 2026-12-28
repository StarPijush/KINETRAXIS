import type { Vector3SI } from '../../engineering/core/units';
import type { EngineFamily } from '../../engineering/engine/core/types';

export interface CylinderPlacementSpec {
  index: number; // 1-based cylinder or rotor index
  bankIndex: number; // 0 for inline / rotary / bank A, 1 for bank B
  bankAngleRad: number; // angle from vertical +Z in radians (0 upright, ±π/2 boxer)
  localOffset: Vector3SI; // centre position along engine local frame (X forward, Y left, Z up)
  crankPinPhaseRad: number; // angular crank offset in radians
  firingPhaseRad: number; // firing event phase inside 4-stroke 4π (720°) cycle
}

export interface EngineArchitectureSpec {
  family: EngineFamily;
  label: string;
  shortLabel: string;
  isRotary: boolean;
  cylinderOrRotorCount: number;
  arrangement: string;
  bankCount: number;
  bankAngleDeg: number;
  firingOrder: number[];
  firingIntervalDeg: number;
  cycleDegrees: number;
  defaultBoreM: number;
  defaultStrokeM: number;
  defaultRodLengthM: number;
  defaultCompressionRatio: number;
  defaultRedlineRpm: number;
  /** Rotary-specific geometry in metres (ignored for reciprocating engines). */
  rotarySpec?: {
    generatingRadiusM: number;
    eccentricityM: number;
    housingWidthM: number;
    chamberDisplacementM3: number;
  };
  defaultDimensionsM: { length: number; width: number; height: number };
  baselineMassKg: number;
  mountInterface: string;
  bellhousingInterface: string;
  summary: string;
  cylinders: CylinderPlacementSpec[];
}

function buildInlineCylinders(
  count: number,
  spacingM: number,
  firingOrder: number[],
  crankPhasesDeg: number[],
): CylinderPlacementSpec[] {
  const intervalRad = (Math.PI * 4) / count;
  const firingMap = new Map<number, number>();
  firingOrder.forEach((cyl, orderIdx) => firingMap.set(cyl, orderIdx * intervalRad));

  return Array.from({ length: count }, (_, idx) => {
    const cylNum = idx + 1;
    const x = ((count - 1) / 2 - idx) * spacingM;
    return {
      index: cylNum,
      bankIndex: 0,
      bankAngleRad: 0,
      localOffset: { x, y: 0, z: 0 },
      crankPinPhaseRad: (crankPhasesDeg[idx] * Math.PI) / 180,
      firingPhaseRad: firingMap.get(cylNum) ?? 0,
    };
  });
}

function buildVCylinders(
  count: number,
  bankAngleDeg: number,
  spacingM: number,
  firingOrder: number[],
  crankPhasesDeg: number[],
): CylinderPlacementSpec[] {
  const halfBankRad = ((bankAngleDeg / 2) * Math.PI) / 180;
  const perBank = count / 2;
  const intervalRad = (Math.PI * 4) / count;
  const firingMap = new Map<number, number>();
  firingOrder.forEach((cyl, orderIdx) => firingMap.set(cyl, orderIdx * intervalRad));

  const cylinders: CylinderPlacementSpec[] = [];
  for (let i = 0; i < count; i++) {
    const cylNum = i + 1;
    const bankIndex = i % 2; // 0 = left bank (+Y tilt), 1 = right bank (-Y tilt)
    const row = Math.floor(i / 2);
    const bankOffsetX = bankIndex === 0 ? 0.012 : -0.012;
    const x = ((perBank - 1) / 2 - row) * spacingM + bankOffsetX;
    cylinders.push({
      index: cylNum,
      bankIndex,
      bankAngleRad: bankIndex === 0 ? halfBankRad : -halfBankRad,
      localOffset: { x, y: bankIndex === 0 ? 0.04 : -0.04, z: 0 },
      crankPinPhaseRad: (crankPhasesDeg[i] * Math.PI) / 180,
      firingPhaseRad: firingMap.get(cylNum) ?? 0,
    });
  }
  return cylinders;
}

function buildFlatCylinders(
  count: number,
  spacingM: number,
  firingOrder: number[],
  crankPhasesDeg: number[],
): CylinderPlacementSpec[] {
  const perBank = count / 2;
  const intervalRad = (Math.PI * 4) / count;
  const firingMap = new Map<number, number>();
  firingOrder.forEach((cyl, orderIdx) => firingMap.set(cyl, orderIdx * intervalRad));

  const cylinders: CylinderPlacementSpec[] = [];
  for (let i = 0; i < count; i++) {
    const cylNum = i + 1;
    const bankIndex = i % 2;
    const row = Math.floor(i / 2);
    const bankOffsetX = bankIndex === 0 ? 0.015 : -0.015;
    const x = ((perBank - 1) / 2 - row) * spacingM + bankOffsetX;
    cylinders.push({
      index: cylNum,
      bankIndex,
      bankAngleRad: bankIndex === 0 ? Math.PI / 2 : -Math.PI / 2,
      localOffset: { x, y: 0, z: 0 },
      crankPinPhaseRad: (crankPhasesDeg[i] * Math.PI) / 180,
      firingPhaseRad: firingMap.get(cylNum) ?? 0,
    });
  }
  return cylinders;
}

export const ENGINE_ARCHITECTURES: Record<EngineFamily, EngineArchitectureSpec> = {
  I3: {
    family: 'I3',
    label: 'Inline-3',
    shortLabel: 'I3',
    isRotary: false,
    cylinderOrRotorCount: 3,
    arrangement: 'Single vertical bank',
    bankCount: 1,
    bankAngleDeg: 0,
    firingOrder: [1, 2, 3],
    firingIntervalDeg: 240,
    cycleDegrees: 720,
    defaultBoreM: 0.082,
    defaultStrokeM: 0.086,
    defaultRodLengthM: 0.142,
    defaultCompressionRatio: 10.5,
    defaultRedlineRpm: 6800,
    defaultDimensionsM: { length: 0.44, width: 0.42, height: 0.58 },
    baselineMassKg: 98,
    mountInterface: 'engine_mount_kx_3pt',
    bellhousingInterface: 'bellhousing_kx_rwd',
    summary: 'Compact three-cylinder inline architecture with 120° crank throws and 240° even firing intervals.',
    cylinders: buildInlineCylinders(3, 0.095, [1, 2, 3], [0, 240, 120]),
  },
  I4: {
    family: 'I4',
    label: 'Inline-4',
    shortLabel: 'I4',
    isRotary: false,
    cylinderOrRotorCount: 4,
    arrangement: 'Single vertical bank',
    bankCount: 1,
    bankAngleDeg: 0,
    firingOrder: [1, 3, 4, 2],
    firingIntervalDeg: 180,
    cycleDegrees: 720,
    defaultBoreM: 0.086,
    defaultStrokeM: 0.086,
    defaultRodLengthM: 0.145,
    defaultCompressionRatio: 11.0,
    defaultRedlineRpm: 7400,
    defaultDimensionsM: { length: 0.56, width: 0.48, height: 0.62 },
    baselineMassKg: 132,
    mountInterface: 'engine_mount_kx_3pt',
    bellhousingInterface: 'bellhousing_kx_rwd',
    summary: 'KX-01 baseline inline-4 architecture with flat-plane 180° throws and even 180° four-stroke firing.',
    cylinders: buildInlineCylinders(4, 0.098, [1, 3, 4, 2], [0, 180, 180, 0]),
  },
  I5: {
    family: 'I5',
    label: 'Inline-5',
    shortLabel: 'I5',
    isRotary: false,
    cylinderOrRotorCount: 5,
    arrangement: 'Single vertical bank',
    bankCount: 1,
    bankAngleDeg: 0,
    firingOrder: [1, 2, 4, 5, 3],
    firingIntervalDeg: 144,
    cycleDegrees: 720,
    defaultBoreM: 0.083,
    defaultStrokeM: 0.090,
    defaultRodLengthM: 0.148,
    defaultCompressionRatio: 10.6,
    defaultRedlineRpm: 7000,
    defaultDimensionsM: { length: 0.65, width: 0.48, height: 0.63 },
    baselineMassKg: 158,
    mountInterface: 'engine_mount_kx_3pt',
    bellhousingInterface: 'bellhousing_kx_rwd',
    summary: 'Five-cylinder inline layout with 72° crankpin spacing and characteristic 144° firing cadence.',
    cylinders: buildInlineCylinders(5, 0.096, [1, 2, 4, 5, 3], [0, 144, 288, 216, 72]),
  },
  I6: {
    family: 'I6',
    label: 'Inline-6',
    shortLabel: 'I6',
    isRotary: false,
    cylinderOrRotorCount: 6,
    arrangement: 'Single vertical bank',
    bankCount: 1,
    bankAngleDeg: 0,
    firingOrder: [1, 5, 3, 6, 2, 4],
    firingIntervalDeg: 120,
    cycleDegrees: 720,
    defaultBoreM: 0.084,
    defaultStrokeM: 0.088,
    defaultRodLengthM: 0.148,
    defaultCompressionRatio: 10.8,
    defaultRedlineRpm: 7200,
    defaultDimensionsM: { length: 0.76, width: 0.50, height: 0.64 },
    baselineMassKg: 186,
    mountInterface: 'engine_mount_kx_3pt',
    bellhousingInterface: 'bellhousing_kx_rwd',
    summary: 'Inherently primary and secondary balanced straight-six with mirrored throws and 120° firing intervals.',
    cylinders: buildInlineCylinders(6, 0.096, [1, 5, 3, 6, 2, 4], [0, 240, 120, 120, 240, 0]),
  },
  V6: {
    family: 'V6',
    label: 'V6 (60°)',
    shortLabel: 'V6',
    isRotary: false,
    cylinderOrRotorCount: 6,
    arrangement: 'Dual angled banks (60°)',
    bankCount: 2,
    bankAngleDeg: 60,
    firingOrder: [1, 4, 2, 5, 3, 6],
    firingIntervalDeg: 120,
    cycleDegrees: 720,
    defaultBoreM: 0.089,
    defaultStrokeM: 0.080,
    defaultRodLengthM: 0.144,
    defaultCompressionRatio: 11.0,
    defaultRedlineRpm: 7500,
    defaultDimensionsM: { length: 0.58, width: 0.64, height: 0.66 },
    baselineMassKg: 174,
    mountInterface: 'engine_mount_kx_3pt',
    bellhousingInterface: 'bellhousing_kx_rwd',
    summary: 'Compact 60° V-angle six-cylinder layout enabling even 120° firing intervals inside a shorter block.',
    cylinders: buildVCylinders(6, 60, 0.104, [1, 4, 2, 5, 3, 6], [0, 60, 120, 180, 240, 300]),
  },
  V8: {
    family: 'V8',
    label: 'V8 (90°)',
    shortLabel: 'V8',
    isRotary: false,
    cylinderOrRotorCount: 8,
    arrangement: 'Dual angled banks (90°)',
    bankCount: 2,
    bankAngleDeg: 90,
    firingOrder: [1, 8, 4, 3, 6, 5, 7, 2],
    firingIntervalDeg: 90,
    cycleDegrees: 720,
    defaultBoreM: 0.089,
    defaultStrokeM: 0.080,
    defaultRodLengthM: 0.146,
    defaultCompressionRatio: 10.8,
    defaultRedlineRpm: 7200,
    defaultDimensionsM: { length: 0.76, width: 0.74, height: 0.74 },
    baselineMassKg: 228,
    mountInterface: 'engine_mount_v8_subframe',
    bellhousingInterface: 'bellhousing_kew_v8',
    summary: '90° cross-plane V8 delivering 90° firing intervals. Exceeds stock KX-01 engine bay width and mount specs.',
    cylinders: buildVCylinders(8, 90, 0.105, [1, 8, 4, 3, 6, 5, 7, 2], [0, 0, 90, 90, 270, 270, 180, 180]),
  },
  V10: {
    family: 'V10',
    label: 'V10 (72°)',
    shortLabel: 'V10',
    isRotary: false,
    cylinderOrRotorCount: 10,
    arrangement: 'Dual angled banks (72°)',
    bankCount: 2,
    bankAngleDeg: 72,
    firingOrder: [1, 6, 5, 10, 2, 7, 3, 8, 4, 9],
    firingIntervalDeg: 72,
    cycleDegrees: 720,
    defaultBoreM: 0.084,
    defaultStrokeM: 0.075,
    defaultRodLengthM: 0.140,
    defaultCompressionRatio: 11.4,
    defaultRedlineRpm: 8200,
    defaultDimensionsM: { length: 0.86, width: 0.72, height: 0.72 },
    baselineMassKg: 256,
    mountInterface: 'engine_mount_v10_subframe',
    bellhousingInterface: 'bellhousing_kew_v10',
    summary: 'High-revving 72° V10 layout achieving even 72° firing intervals across ten cylinders.',
    cylinders: buildVCylinders(10, 72, 0.100, [1, 6, 5, 10, 2, 7, 3, 8, 4, 9], [0, 72, 144, 216, 288, 360, 72, 144, 216, 288]),
  },
  V12: {
    family: 'V12',
    label: 'V12 (60°)',
    shortLabel: 'V12',
    isRotary: false,
    cylinderOrRotorCount: 12,
    arrangement: 'Dual angled banks (60°)',
    bankCount: 2,
    bankAngleDeg: 60,
    firingOrder: [1, 12, 5, 8, 3, 10, 6, 7, 2, 11, 4, 9],
    firingIntervalDeg: 60,
    cycleDegrees: 720,
    defaultBoreM: 0.082,
    defaultStrokeM: 0.072,
    defaultRodLengthM: 0.138,
    defaultCompressionRatio: 11.2,
    defaultRedlineRpm: 8400,
    defaultDimensionsM: { length: 0.96, width: 0.70, height: 0.72 },
    baselineMassKg: 294,
    mountInterface: 'engine_mount_v12_subframe',
    bellhousingInterface: 'bellhousing_kew_v12',
    summary: 'Two coupled inline-6 banks at 60° delivering continuous 60° firing overlap and inherent balance.',
    cylinders: buildVCylinders(12, 60, 0.098, [1, 12, 5, 8, 3, 10, 6, 7, 2, 11, 4, 9], [0, 0, 240, 240, 120, 120, 120, 120, 240, 240, 0, 0]),
  },
  FLAT_4: {
    family: 'FLAT_4',
    label: 'Flat-4 (Boxer)',
    shortLabel: 'F4',
    isRotary: false,
    cylinderOrRotorCount: 4,
    arrangement: 'Horizontally opposed (180°)',
    bankCount: 2,
    bankAngleDeg: 180,
    firingOrder: [1, 3, 2, 4],
    firingIntervalDeg: 180,
    cycleDegrees: 720,
    defaultBoreM: 0.088,
    defaultStrokeM: 0.082,
    defaultRodLengthM: 0.136,
    defaultCompressionRatio: 10.9,
    defaultRedlineRpm: 7400,
    defaultDimensionsM: { length: 0.44, width: 0.74, height: 0.46 },
    baselineMassKg: 138,
    mountInterface: 'engine_mount_flat_4pt',
    bellhousingInterface: 'bellhousing_kx_rwd',
    summary: 'Low-centre-of-gravity horizontally opposed four-cylinder boxer with opposing crankpin symmetry.',
    cylinders: buildFlatCylinders(4, 0.106, [1, 3, 2, 4], [0, 180, 180, 0]),
  },
  FLAT_6: {
    family: 'FLAT_6',
    label: 'Flat-6 (Boxer)',
    shortLabel: 'F6',
    isRotary: false,
    cylinderOrRotorCount: 6,
    arrangement: 'Horizontally opposed (180°)',
    bankCount: 2,
    bankAngleDeg: 180,
    firingOrder: [1, 6, 2, 4, 3, 5],
    firingIntervalDeg: 120,
    cycleDegrees: 720,
    defaultBoreM: 0.092,
    defaultStrokeM: 0.076,
    defaultRodLengthM: 0.134,
    defaultCompressionRatio: 11.2,
    defaultRedlineRpm: 8000,
    defaultDimensionsM: { length: 0.56, width: 0.76, height: 0.48 },
    baselineMassKg: 184,
    mountInterface: 'engine_mount_flat_4pt',
    bellhousingInterface: 'bellhousing_kx_rwd',
    summary: 'Wide, low-height horizontally opposed six-cylinder boxer with 120° even firing.',
    cylinders: buildFlatCylinders(6, 0.106, [1, 6, 2, 4, 3, 5], [0, 180, 240, 60, 120, 300]),
  },
  ROTARY: {
    family: 'ROTARY',
    label: 'Wankel Rotary (Twin-Rotor)',
    shortLabel: 'WANKEL',
    isRotary: true,
    cylinderOrRotorCount: 2,
    arrangement: 'Twin epitrochoid rotor housings',
    bankCount: 1,
    bankAngleDeg: 0,
    firingOrder: [1, 2],
    firingIntervalDeg: 180,
    cycleDegrees: 1080, // 3 eccentric-shaft revolutions per full rotor revolution
    defaultBoreM: 0.105, // Reference generating radius R stored separately in rotarySpec
    defaultStrokeM: 0.015, // Reference eccentricity e
    defaultRodLengthM: 0.0, // No connecting rods in Wankel architecture
    defaultCompressionRatio: 10.0,
    defaultRedlineRpm: 9000,
    rotarySpec: {
      generatingRadiusM: 0.105,
      eccentricityM: 0.015,
      housingWidthM: 0.080,
      // Single rotor chamber swept volume ≈ 3 × sqrt(3) × R × e × W
      chamberDisplacementM3: 3 * Math.sqrt(3) * 0.105 * 0.015 * 0.080,
    },
    defaultDimensionsM: { length: 0.48, width: 0.44, height: 0.46 },
    baselineMassKg: 112,
    mountInterface: 'engine_mount_kx_3pt',
    bellhousingInterface: 'bellhousing_kx_rwd',
    summary: 'Non-reciprocating twin-rotor Wankel engine using triangular rotors and an eccentric shaft (3:1 shaft-to-rotor ratio). No pistons or connecting rods.',
    cylinders: [
      { index: 1, bankIndex: 0, bankAngleRad: 0, localOffset: { x: 0.06, y: 0, z: 0 }, crankPinPhaseRad: 0, firingPhaseRad: 0 },
      { index: 2, bankIndex: 0, bankAngleRad: 0, localOffset: { x: -0.06, y: 0, z: 0 }, crankPinPhaseRad: Math.PI, firingPhaseRad: Math.PI },
    ],
  },
};

export const ENGINE_ARCHITECTURE_LIST: EngineArchitectureSpec[] = [
  ENGINE_ARCHITECTURES.I3,
  ENGINE_ARCHITECTURES.I4,
  ENGINE_ARCHITECTURES.I5,
  ENGINE_ARCHITECTURES.I6,
  ENGINE_ARCHITECTURES.V6,
  ENGINE_ARCHITECTURES.V8,
  ENGINE_ARCHITECTURES.V10,
  ENGINE_ARCHITECTURES.V12,
  ENGINE_ARCHITECTURES.FLAT_4,
  ENGINE_ARCHITECTURES.FLAT_6,
  ENGINE_ARCHITECTURES.ROTARY,
];

export function getEngineArchitecture(family: EngineFamily): EngineArchitectureSpec {
  return ENGINE_ARCHITECTURES[family];
}
