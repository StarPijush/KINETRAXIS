import type { GearboxDefinition } from './DrivetrainTypes';

export const STANDARD_GEARBOXES: Record<string, GearboxDefinition> = {
  KX01_6MT_STD: {
    id: 'KX01_6MT_STD',
    name: 'KX-01 6-Speed Manual (Stock)',
    type: 'manual',
    forwardRatios: [3.62, 2.18, 1.54, 1.18, 0.94, 0.78],
    reverseRatio: 3.45,
    efficiency: 0.94,
    maxInputTorqueNm: 420,
    massKg: 48,
    bellhousingInterface: 'KX01_BELL_A',
  },
  KX01_6MT_HD: {
    id: 'KX01_6MT_HD',
    name: 'KX-01 6-Speed Manual (Heavy-Duty)',
    type: 'manual',
    forwardRatios: [3.36, 2.08, 1.48, 1.14, 0.92, 0.74],
    reverseRatio: 3.22,
    efficiency: 0.935,
    maxInputTorqueNm: 750,
    massKg: 58,
    bellhousingInterface: 'KX01_BELL_A',
  },
  KX01_7DCT_SPORT: {
    id: 'KX01_7DCT_SPORT',
    name: 'KX-01 7-Speed DCT (Sport)',
    type: 'dct',
    forwardRatios: [3.55, 2.29, 1.66, 1.28, 1.02, 0.84, 0.69],
    reverseRatio: 3.15,
    efficiency: 0.92,
    maxInputTorqueNm: 680,
    massKg: 76,
    bellhousingInterface: 'KX01_BELL_A',
  },
  KX01_5MT_TOURING: {
    id: 'KX01_5MT_TOURING',
    name: 'KX-01 5-Speed Manual (Touring)',
    type: 'manual',
    forwardRatios: [3.58, 2.05, 1.38, 1.0, 0.76],
    reverseRatio: 3.4,
    efficiency: 0.95,
    maxInputTorqueNm: 340,
    massKg: 41,
    bellhousingInterface: 'KX01_BELL_A',
  },
};

export function getGearboxDefinition(id: string): GearboxDefinition {
  const box = STANDARD_GEARBOXES[id];
  if (!box) {
    throw new RangeError(`Unknown gearbox definition "${id}".`);
  }
  return box;
}
