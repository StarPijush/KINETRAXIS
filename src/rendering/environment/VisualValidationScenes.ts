/**
 * Phase 6.3.11 — Visual Validation Scene Presets (A–L).
 *
 * Pure TypeScript definitions linking lighting mood, precipitation/mist weather,
 * vehicle lighting defaults, smoke demo override, and suggested viewing camera
 * pose inside the integrated KXPG-01 environment.
 */

import type { EnvironmentMood } from './AtmosphereSystem';
import type { WeatherPrecipitation } from './ParticleEffectsSystem';

export type VisualValidationPresetId =
  | 'mountain_road'
  | 'eroded_valley'
  | 'forest_road'
  | 'river_bridge'
  | 'wet_asphalt'
  | 'gravel_dirt'
  | 'night_driving'
  | 'sunset'
  | 'foggy_mountain'
  | 'vehicle_lighting'
  | 'tyre_smoke_particles'
  | 'full_integrated';

export interface VisualValidationPreset {
  readonly id: VisualValidationPresetId;
  readonly code: 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | 'I' | 'J' | 'K' | 'L';
  readonly label: string;
  readonly mood: EnvironmentMood;
  readonly weather: WeatherPrecipitation;
  readonly headlightsOn: boolean;
  readonly highBeamsOn: boolean;
  readonly hazardLightsOn: boolean;
  readonly smokeDemoOverride: number;
  readonly notes: string;
}

export const VISUAL_VALIDATION_PRESETS: Readonly<Record<VisualValidationPresetId, VisualValidationPreset>> = {
  mountain_road: {
    id: 'mountain_road',
    code: 'A',
    label: 'Mountain Road',
    mood: 'daylight',
    weather: 'none',
    headlightsOn: false,
    highBeamsOn: false,
    hazardLightsOn: false,
    smokeDemoOverride: 0,
    notes: 'Bright daylight showcasing endless road framed by eroded alpine ridges.',
  },
  eroded_valley: {
    id: 'eroded_valley',
    code: 'B',
    label: 'Eroded Mountain Valley',
    mood: 'sunrise',
    weather: 'none',
    headlightsOn: true,
    highBeamsOn: false,
    hazardLightsOn: false,
    smokeDemoOverride: 0,
    notes: 'Low-angle raking sunrise accentuating hydraulic/thermal erosion channels and scree.',
  },
  forest_road: {
    id: 'forest_road',
    code: 'C',
    label: 'Forest Road',
    mood: 'overcast',
    weather: 'none',
    headlightsOn: false,
    highBeamsOn: false,
    hazardLightsOn: false,
    smokeDemoOverride: 0,
    notes: 'Soft overcast lighting across instanced alpine conifer perimeter forest.',
  },
  river_bridge: {
    id: 'river_bridge',
    code: 'D',
    label: 'River & Bridge',
    mood: 'daylight',
    weather: 'none',
    headlightsOn: false,
    highBeamsOn: false,
    hazardLightsOn: false,
    smokeDemoOverride: 0,
    notes: 'Scenic river ribbon, alpine lake, shoreline foam, and concrete arch bridge vista.',
  },
  wet_asphalt: {
    id: 'wet_asphalt',
    code: 'E',
    label: 'Wet Asphalt Road',
    mood: 'overcast',
    weather: 'rain',
    headlightsOn: true,
    highBeamsOn: false,
    hazardLightsOn: false,
    smokeDemoOverride: 0,
    notes: 'Rain precipitation with low-roughness clearcoat wet asphalt reflections.',
  },
  gravel_dirt: {
    id: 'gravel_dirt',
    code: 'F',
    label: 'Gravel & Dirt Road',
    mood: 'daylight',
    weather: 'none',
    headlightsOn: false,
    highBeamsOn: false,
    hazardLightsOn: false,
    smokeDemoOverride: 0,
    notes: 'Dielectric PBR gravel/dirt terrain zones with dust/stone surface particles.',
  },
  night_driving: {
    id: 'night_driving',
    code: 'G',
    label: 'Night Driving',
    mood: 'night',
    weather: 'none',
    headlightsOn: true,
    highBeamsOn: true,
    hazardLightsOn: false,
    smokeDemoOverride: 0,
    notes: 'Deep moonlit night testing emissive vehicle headlights, taillights, streetlamps & windows.',
  },
  sunset: {
    id: 'sunset',
    code: 'H',
    label: 'Sunset',
    mood: 'sunset',
    weather: 'none',
    headlightsOn: true,
    highBeamsOn: false,
    hazardLightsOn: false,
    smokeDemoOverride: 0,
    notes: 'Warm amber sunset with long shadows and soft volumetric light shafts.',
  },
  foggy_mountain: {
    id: 'foggy_mountain',
    code: 'I',
    label: 'Foggy Mountain',
    mood: 'foggy_mountain',
    weather: 'mist',
    headlightsOn: true,
    highBeamsOn: false,
    hazardLightsOn: false,
    smokeDemoOverride: 0,
    notes: 'High-density alpine fog with drifting mist particles and soft scattering shafts.',
  },
  vehicle_lighting: {
    id: 'vehicle_lighting',
    code: 'J',
    label: 'Vehicle Lighting Demo',
    mood: 'night',
    weather: 'none',
    headlightsOn: true,
    highBeamsOn: true,
    hazardLightsOn: true,
    smokeDemoOverride: 0,
    notes: 'Night showcase for low/high beams, DRLs, brake/tail/reverse bars & hazard blinkers.',
  },
  tyre_smoke_particles: {
    id: 'tyre_smoke_particles',
    code: 'K',
    label: 'Tyre Smoke & Particles',
    mood: 'sunset',
    weather: 'none',
    headlightsOn: true,
    highBeamsOn: false,
    hazardLightsOn: false,
    smokeDemoOverride: 0.85,
    notes: 'Bounded tyre smoke billboards and exhaust plume backlit against sunset horizon.',
  },
  full_integrated: {
    id: 'full_integrated',
    code: 'L',
    label: 'Full Integrated World',
    mood: 'daylight',
    weather: 'none',
    headlightsOn: false,
    highBeamsOn: false,
    hazardLightsOn: false,
    smokeDemoOverride: 0,
    notes: 'Complete integrated KXPG-01 world with eroded mountains, forest, river, bridge, PBR & VFX.',
  },
};

export const VISUAL_VALIDATION_PRESET_LIST: readonly VisualValidationPreset[] = Object.values(
  VISUAL_VALIDATION_PRESETS,
);
