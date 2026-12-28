import {
  buildDefaultVehicleConfiguration,
  type CaliperFinishId,
  type RimFinishId,
  type StudioPaintFinish,
  type VehicleConfiguration,
} from '../data/customization';
import { VEHICLES, getVehicleById } from '../data/vehicles';

const STORAGE_KEY = 'kinetraxis.vehicleConfigs.v1';

export type VehicleConfigurationMap = Record<string, VehicleConfiguration>;

function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value);
}

function isPaintFinish(value: unknown): value is StudioPaintFinish {
  return value === 'metallic' || value === 'gloss' || value === 'matte' || value === 'satin';
}

function isRimFinish(value: unknown): value is RimFinishId {
  return (
    value === 'machined-alloy' ||
    value === 'satin-black' ||
    value === 'gunmetal' ||
    value === 'anodized-bronze'
  );
}

function isCaliperFinish(value: unknown): value is CaliperFinishId {
  return (
    value === 'metallic-gold' ||
    value === 'raw-silver' ||
    value === 'obsidian-black' ||
    value === 'signal-red'
  );
}

export function loadAllVehicleConfigurations(): VehicleConfigurationMap {
  const defaults: VehicleConfigurationMap = {};
  for (const v of VEHICLES) {
    defaults[v.id] = buildDefaultVehicleConfiguration(v);
  }

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Record<string, Partial<VehicleConfiguration>>;

    for (const v of VEHICLES) {
      const saved = parsed[v.id];
      if (!saved || typeof saved !== 'object') continue;
      const base = defaults[v.id];
      defaults[v.id] = {
        ...base,
        paintColor: isHexColor(saved.paintColor) ? saved.paintColor : base.paintColor,
        paintPresetId:
          typeof saved.paintPresetId === 'string' || saved.paintPresetId === null
            ? saved.paintPresetId
            : base.paintPresetId,
        paintFinish: isPaintFinish(saved.paintFinish) ? saved.paintFinish : base.paintFinish,
        clearcoat:
          typeof saved.clearcoat === 'number' && !Number.isNaN(saved.clearcoat)
            ? Math.min(1, Math.max(0, saved.clearcoat))
            : base.clearcoat,
        wheelConfiguration: {
          ...base.wheelConfiguration,
          ...(saved.wheelConfiguration ?? {}),
          rimFinish: isRimFinish(saved.wheelConfiguration?.rimFinish)
            ? saved.wheelConfiguration.rimFinish
            : base.wheelConfiguration.rimFinish,
        },
        bodyConfiguration: {
          ...base.bodyConfiguration,
          ...(saved.bodyConfiguration ?? {}),
        },
        interiorConfiguration: {
          ...base.interiorConfiguration,
          ...(saved.interiorConfiguration ?? {}),
        },
        mechanicalConfiguration: {
          ...base.mechanicalConfiguration,
          ...(saved.mechanicalConfiguration ?? {}),
          caliperFinish: isCaliperFinish(saved.mechanicalConfiguration?.caliperFinish)
            ? saved.mechanicalConfiguration.caliperFinish
            : base.mechanicalConfiguration.caliperFinish,
        },
        installedEngineRef:
          saved.installedEngineRef &&
          typeof saved.installedEngineRef.engineId === 'string' &&
          (saved.installedEngineRef.source === 'factory' ||
            saved.installedEngineRef.source === 'custom') &&
          typeof saved.installedEngineRef.version === 'number'
            ? saved.installedEngineRef
            : undefined,
        updatedAt: typeof saved.updatedAt === 'number' ? saved.updatedAt : 0,
      };
    }
  } catch {
    return defaults;
  }

  return defaults;
}

export function saveAllVehicleConfigurations(map: VehicleConfigurationMap): boolean {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
    return true;
  } catch {
    return false;
  }
}

export function clearAllVehicleConfigurations(): boolean {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

export function getOrDefaultVehicleConfig(
  map: VehicleConfigurationMap,
  vehicleId: string,
): VehicleConfiguration {
  return map[vehicleId] ?? buildDefaultVehicleConfiguration(getVehicleById(vehicleId));
}
