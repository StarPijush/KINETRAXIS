import { getEngineArchitecture } from '../architecture/engineArchitectures';
import {
  buildDefaultEngineConfig,
  type CustomEngineAsset,
} from '../library/EngineLibraryTypes';

/**
 * Factory reference engine presets.
 * Only real, structurally valid engine configurations are listed here.
 * Factory presets are kept strictly separate from player-created engines in My Engines.
 */
export function buildFactoryEnginePresets(): CustomEngineAsset[] {
  const i4Arch = getEngineArchitecture('I4');
  const i4NaConfig = buildDefaultEngineConfig(i4Arch);

  const i4TurboConfig = buildDefaultEngineConfig(i4Arch);
  i4TurboConfig.induction = { type: 'turbocharged', targetBoostPa: 95_000 };
  i4TurboConfig.piston.materialId = 'ALUMINUM_4032_FORGED';
  i4TurboConfig.piston.massKg = 0.36;
  i4TurboConfig.piston.targetCompressionRatio = 9.8;
  i4TurboConfig.connectingRod.massKg = 0.52;
  i4TurboConfig.fuelAndIgnition.octaneRatingRON = 98;
  i4TurboConfig.fuelAndIgnition.injectorFlowKgS = 0.026;
  i4TurboConfig.supportingSystems.coolingCapacityWatts = 115_000;
  i4TurboConfig.supportingSystems.exhaustConfig = 'turbo-manifold';
  i4TurboConfig.installedSubsystems['engine.pistons'] = 'ENGINE_PISTON_FORGED';
  i4TurboConfig.installedSubsystems['engine.connecting_rods'] = 'ENGINE_CONROD_FORGED_HBEAM';
  i4TurboConfig.installedSubsystems['engine.forced_induction'] = 'ENGINE_FI_TURBO_KIT_CONCEPT';

  const v8Arch = getEngineArchitecture('V8');
  const v8Config = buildDefaultEngineConfig(v8Arch);

  const f4Arch = getEngineArchitecture('FLAT_4');
  const f4Config = buildDefaultEngineConfig(f4Arch);

  const rotaryArch = getEngineArchitecture('ROTARY');
  const rotaryConfig = buildDefaultEngineConfig(rotaryArch);

  return [
    {
      id: 'KX01_ENG_I4_2000_NA',
      name: 'KEW-2000-I4 NA (KX-01 Stock)',
      description: 'Baseline fictional 2.0 L inline-4 naturally aspirated DOHC 16-valve reference engine for the KX-01 Roadster.',
      source: 'factory',
      architecture: 'I4',
      version: 1,
      createdAt: 0,
      updatedAt: 0,
      config: i4NaConfig,
      versions: [{ version: 1, savedAt: 0, note: 'Factory baseline', config: structuredClone(i4NaConfig) }],
    },
    {
      id: 'KX01_ENG_I4_2000_TURBO',
      name: 'KEW-2000T-I4 Turbo',
      description: 'Boosted 2.0 L inline-4 concept with forged pistons, H-beam rods, lower compression, and upgraded fueling. Requires HD gearbox and radiator in KX-01.',
      source: 'factory',
      architecture: 'I4',
      version: 1,
      createdAt: 0,
      updatedAt: 0,
      config: i4TurboConfig,
      versions: [{ version: 1, savedAt: 0, note: 'Factory concept preset', config: structuredClone(i4TurboConfig) }],
    },
    {
      id: 'PRESET_KEW_FLAT4_2000',
      name: 'KEW-2000-F4 Boxer',
      description: 'Low-centre-of-gravity horizontally opposed flat-4 boxer concept.',
      source: 'factory',
      architecture: 'FLAT_4',
      version: 1,
      createdAt: 0,
      updatedAt: 0,
      config: f4Config,
      versions: [{ version: 1, savedAt: 0, note: 'Factory boxer preset', config: structuredClone(f4Config) }],
    },
    {
      id: 'KEW_ENG_V8_4000_NA',
      name: 'KEW-4000-V8 Reference Crate',
      description: '90° cross-plane 4.0 L V8 crate concept. Exceeds stock KX-01 engine bay width, mass limit, and mount interface.',
      source: 'factory',
      architecture: 'V8',
      version: 1,
      createdAt: 0,
      updatedAt: 0,
      config: v8Config,
      versions: [{ version: 1, savedAt: 0, note: 'Factory crate preset', config: structuredClone(v8Config) }],
    },
    {
      id: 'PRESET_KEW_ROTARY_13B_CONCEPT',
      name: 'KEW-R2 Twin-Rotor Wankel',
      description: 'Twin-rotor non-reciprocating Wankel rotary reference architecture with 3:1 eccentric shaft ratio.',
      source: 'factory',
      architecture: 'ROTARY',
      version: 1,
      createdAt: 0,
      updatedAt: 0,
      config: rotaryConfig,
      versions: [{ version: 1, savedAt: 0, note: 'Factory rotary preset', config: structuredClone(rotaryConfig) }],
    },
  ];
}
