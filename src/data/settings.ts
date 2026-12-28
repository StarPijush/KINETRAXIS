export type GraphicsBackendPreference = 'auto' | 'webgpu' | 'webgl2';
export type QualityTier = 'low' | 'medium' | 'high' | 'ultra';
export type AntiAliasingMode = 'off' | 'fxaa' | 'msaa4x';
export type AnisotropicLevel = 1 | 2 | 4 | 8 | 16;
export type SpeedUnit = 'kmh' | 'mph';
export type CameraDefault = 'orbit-hero' | 'studio-front' | 'low-profile';
export type WindowBehavior = 'standard' | 'focus-pause' | 'background-active';

export interface GraphicsSettings {
  backend: GraphicsBackendPreference;
  resolutionScale: number; // 0.5 - 1.5
  overallQuality: QualityTier;
  shadowQuality: QualityTier;
  textureQuality: QualityTier;
  anisotropicFiltering: AnisotropicLevel;
  reflectionQuality: QualityTier;
  antiAliasing: AntiAliasingMode;
  ambientOcclusion: boolean;
  vsync: boolean;
  frameRateLimit: number; // 0 = uncapped, 30, 60, 120, 144
}

export interface DisplaySettings {
  uiScale: number; // 0.85 - 1.15
  preferredResolution: string;
  windowBehavior: WindowBehavior;
}

export interface AudioSettings {
  masterVolume: number;
  engineVolume: number;
  environmentVolume: number;
  interfaceVolume: number;
}

export interface ControlSettings {
  steeringSensitivity: number;
  invertMouseVertical: boolean;
  mouseOrbitSpeed: number;
}

export interface GameplaySettings {
  cameraDefault: CameraDefault;
  speedUnit: SpeedUnit;
  absEnabled: boolean;
  tractionControl: boolean;
  stabilityAssist: boolean;
}

export interface KinetraxisSettings {
  graphics: GraphicsSettings;
  display: DisplaySettings;
  audio: AudioSettings;
  controls: ControlSettings;
  gameplay: GameplaySettings;
  selectedVehicleId: string;
  selectedFinishId: string;
  selectedPaintSurface: 'metallic' | 'gloss' | 'matte' | null;
  selectedMapId: string;
}

export const APP_VERSION = '0.1.0-foundation';
export const BUILD_LABEL = 'Foundation Milestone';

export const DEFAULT_SETTINGS: KinetraxisSettings = {
  graphics: {
    backend: 'auto',
    resolutionScale: 1.0,
    overallQuality: 'high',
    shadowQuality: 'high',
    textureQuality: 'high',
    anisotropicFiltering: 8,
    reflectionQuality: 'high',
    antiAliasing: 'fxaa',
    ambientOcclusion: true,
    vsync: true,
    frameRateLimit: 0,
  },
  display: {
    uiScale: 1.0,
    preferredResolution: 'Native',
    windowBehavior: 'focus-pause',
  },
  audio: {
    masterVolume: 75,
    engineVolume: 80,
    environmentVolume: 60,
    interfaceVolume: 50,
  },
  controls: {
    steeringSensitivity: 1.0,
    invertMouseVertical: false,
    mouseOrbitSpeed: 1.0,
  },
  gameplay: {
    cameraDefault: 'orbit-hero',
    speedUnit: 'kmh',
    absEnabled: true,
    tractionControl: true,
    stabilityAssist: false,
  },
  selectedVehicleId: 'kx-01-roadster',
  selectedFinishId: 'tungsten-silver',
  selectedPaintSurface: null,
  selectedMapId: 'industrial-test-facility',
};

export interface KeyBindingRow {
  action: string;
  primary: string;
  secondary: string;
  scope: string;
}

export const PLANNED_KEY_BINDINGS: KeyBindingRow[] = [
  { action: 'Throttle', primary: 'W', secondary: 'Up Arrow', scope: 'Simulation (Planned)' },
  { action: 'Brake / Reverse', primary: 'S', secondary: 'Down Arrow', scope: 'Simulation (Planned)' },
  { action: 'Steer Left', primary: 'A', secondary: 'Left Arrow', scope: 'Simulation (Planned)' },
  { action: 'Steer Right', primary: 'D', secondary: 'Right Arrow', scope: 'Simulation (Planned)' },
  { action: 'Handbrake', primary: 'Space', secondary: '—', scope: 'Simulation (Planned)' },
  { action: 'Shift Up / Down', primary: 'E / Q', secondary: '—', scope: 'Simulation (Planned)' },
  { action: 'Return / Back', primary: 'Esc', secondary: '—', scope: 'Interface (Active)' },
  { action: 'Reset Camera', primary: 'R', secondary: '—', scope: 'Garage (Active)' },
];
