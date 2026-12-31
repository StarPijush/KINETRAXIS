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
  effectsVolume: number;
  environmentVolume: number;
  interfaceVolume: number;
  muted: boolean;
}

export type DashboardRpmStyle = 'sweep' | 'segmented' | 'bar';

export interface DashboardSettings {
  brightness: number; // 0.45 - 1.25
  scale: number; // 0.85 - 1.2
  rpmStyle: DashboardRpmStyle;
}

export type SteeringInputMode = 'wheel' | 'buttons' | 'slider' | 'tilt';
export type SteeringResponseCurve = 'linear' | 'progressive' | 'sensitive';
export type HandbrakeInputMode = 'hold' | 'toggle';
export type TouchVisibilityMode = 'auto' | 'always' | 'hidden';
export type DrivingControlLayout = 'standard' | 'compact';

export interface DrivingControlSettings {
  steeringMode: SteeringInputMode;
  steeringCurve: SteeringResponseCurve;
  steeringSensitivity: number; // 0.35 - 1.8
  steeringReturnSpeed: number; // 2.0 - 16.0 (exponential return rate)
  steeringMaxAngleDeg: number; // 20 - 36 (preferred max road wheel angle cap)
  wheelRotationDeg: number; // 90 - 270 (visual steering wheel half-range)
  speedSensitiveSteering: boolean;
  steeringAssist: boolean;
  tiltSensitivity: number; // 0.4 - 1.8
  tiltDeadzoneDeg: number; // 0 - 10
  pedalOpacity: number; // 0.35 - 1.0
  pedalScale: number; // 0.8 - 1.25
  wheelSize: number; // 0.8 - 1.35
  wheelOffsetX: number; // -48..48 px
  wheelOffsetY: number; // -48..48 px
  throttleOffsetX: number; // -48..48 px
  throttleOffsetY: number; // -48..48 px
  brakeOffsetX: number; // -48..48 px
  brakeOffsetY: number; // -48..48 px
  handbrakeMode: HandbrakeInputMode;
  leftHandedLayout: boolean;
  controlLayout: DrivingControlLayout;
  touchControls: TouchVisibilityMode;
  vibrationEnabled: boolean;
}

export interface ControlSettings {
  steeringSensitivity: number;
  invertMouseVertical: boolean;
  mouseOrbitSpeed: number;
  driving: DrivingControlSettings;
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
  dashboard: DashboardSettings;
  selectedVehicleId: string;
  selectedFinishId: string;
  selectedPaintSurface: 'metallic' | 'gloss' | 'matte' | null;
  selectedMapId: string;
}

export const APP_VERSION = '0.1.0-foundation';
export const BUILD_LABEL = 'Foundation Milestone';

export const DEFAULT_DRIVING_CONTROL_SETTINGS: DrivingControlSettings = {
  steeringMode: 'wheel',
  steeringCurve: 'progressive',
  steeringSensitivity: 1.0,
  steeringReturnSpeed: 7.5,
  steeringMaxAngleDeg: 32,
  wheelRotationDeg: 180,
  speedSensitiveSteering: true,
  steeringAssist: true,
  tiltSensitivity: 1.0,
  tiltDeadzoneDeg: 3,
  pedalOpacity: 0.9,
  pedalScale: 1.0,
  wheelSize: 1.0,
  wheelOffsetX: 0,
  wheelOffsetY: 0,
  throttleOffsetX: 0,
  throttleOffsetY: 0,
  brakeOffsetX: 0,
  brakeOffsetY: 0,
  handbrakeMode: 'hold',
  leftHandedLayout: false,
  controlLayout: 'standard',
  touchControls: 'auto',
  vibrationEnabled: false,
};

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
    effectsVolume: 75,
    environmentVolume: 60,
    interfaceVolume: 50,
    muted: false,
  },
  controls: {
    steeringSensitivity: 1.0,
    invertMouseVertical: false,
    mouseOrbitSpeed: 1.0,
    driving: { ...DEFAULT_DRIVING_CONTROL_SETTINGS },
  },
  gameplay: {
    cameraDefault: 'orbit-hero',
    speedUnit: 'kmh',
    absEnabled: true,
    tractionControl: true,
    stabilityAssist: false,
  },
  dashboard: {
    brightness: 1.0,
    scale: 1.0,
    rpmStyle: 'sweep',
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
