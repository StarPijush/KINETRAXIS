import type { DifferentialDefinition, DrivetrainPresetDefinition } from './DrivetrainTypes';
import { STANDARD_GEARBOXES } from './GearboxDefinition';

export const STANDARD_DIFFERENTIALS: Record<string, DifferentialDefinition> = {
  DIFF_OPEN_373: {
    id: 'DIFF_OPEN_373',
    name: 'Open Differential (3.73:1)',
    type: 'open',
    finalDriveRatio: 3.73,
    efficiency: 0.97,
    lockRatio: 0,
    maxTorqueNm: 2_600,
    massKg: 28,
  },
  DIFF_LSD_391: {
    id: 'DIFF_LSD_391',
    name: 'Mechanical LSD (3.91:1)',
    type: 'lsd-mechanical',
    finalDriveRatio: 3.91,
    efficiency: 0.96,
    lockRatio: 0.4,
    maxTorqueNm: 4_200,
    massKg: 34,
  },
  DIFF_TORSEN_355: {
    id: 'DIFF_TORSEN_355',
    name: 'Torsen LSD (3.55:1)',
    type: 'lsd-torsen',
    finalDriveRatio: 3.55,
    efficiency: 0.965,
    lockRatio: 0.35,
    maxTorqueNm: 3_800,
    massKg: 33,
  },
  DIFF_LONG_323: {
    id: 'DIFF_LONG_323',
    name: 'Open Highway Diff (3.23:1)',
    type: 'open',
    finalDriveRatio: 3.23,
    efficiency: 0.975,
    lockRatio: 0,
    maxTorqueNm: 2_400,
    massKg: 26,
  },
};

export const DRIVETRAIN_PRESETS: Record<string, DrivetrainPresetDefinition> = {
  KX01_6MT_STD: {
    id: 'KX01_6MT_STD',
    name: 'KX-01 Stock 6MT + 3.73 Open',
    description: 'Baseline KX-01 factory manual drivetrain rated to 420 N·m input.',
    gearbox: STANDARD_GEARBOXES.KX01_6MT_STD,
    differential: STANDARD_DIFFERENTIALS.DIFF_OPEN_373,
    loadedWheelRadiusM: 0.318, // ~225/45R17 loaded radius
    drivenWheels: 2,
  },
  KX01_6MT_HD: {
    id: 'KX01_6MT_HD',
    name: 'KX-01 HD 6MT + 3.91 LSD',
    description: 'Reinforced 6-speed manual with mechanical LSD rated to 750 N·m input.',
    gearbox: STANDARD_GEARBOXES.KX01_6MT_HD,
    differential: STANDARD_DIFFERENTIALS.DIFF_LSD_391,
    loadedWheelRadiusM: 0.318,
    drivenWheels: 2,
  },
  KX01_7DCT_SPORT: {
    id: 'KX01_7DCT_SPORT',
    name: 'KX-01 Sport 7DCT + 3.55 Torsen',
    description: 'Close-ratio 7-speed dual-clutch with Torsen LSD rated to 680 N·m input.',
    gearbox: STANDARD_GEARBOXES.KX01_7DCT_SPORT,
    differential: STANDARD_DIFFERENTIALS.DIFF_TORSEN_355,
    loadedWheelRadiusM: 0.322,
    drivenWheels: 2,
  },
  KX01_5MT_TOURING: {
    id: 'KX01_5MT_TOURING',
    name: 'KX-01 Touring 5MT + 3.23 Open',
    description: 'Tall-ratio highway touring drivetrain rated to 340 N·m input.',
    gearbox: STANDARD_GEARBOXES.KX01_5MT_TOURING,
    differential: STANDARD_DIFFERENTIALS.DIFF_LONG_323,
    loadedWheelRadiusM: 0.318,
    drivenWheels: 2,
  },
};

export const DRIVETRAIN_PRESET_LIST: readonly DrivetrainPresetDefinition[] =
  Object.values(DRIVETRAIN_PRESETS);

export function getDrivetrainPreset(id?: string): DrivetrainPresetDefinition {
  if (id && DRIVETRAIN_PRESETS[id]) return DRIVETRAIN_PRESETS[id];
  return DRIVETRAIN_PRESETS.KX01_6MT_STD;
}
