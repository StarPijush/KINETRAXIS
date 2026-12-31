import {
  DEFAULT_DRIVING_CONTROL_SETTINGS,
  DEFAULT_SETTINGS,
  type DrivingControlSettings,
  type KinetraxisSettings,
} from '../data/settings';

const STORAGE_KEY = 'kinetraxis.settings.v1';

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || Number.isNaN(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function normalizeDrivingControls(
  raw: Partial<DrivingControlSettings> | undefined,
): DrivingControlSettings {
  const d = DEFAULT_DRIVING_CONTROL_SETTINGS;
  return {
    steeringMode:
      raw?.steeringMode === 'wheel' ||
      raw?.steeringMode === 'buttons' ||
      raw?.steeringMode === 'slider' ||
      raw?.steeringMode === 'tilt'
        ? raw.steeringMode
        : d.steeringMode,
    steeringCurve:
      raw?.steeringCurve === 'linear' ||
      raw?.steeringCurve === 'progressive' ||
      raw?.steeringCurve === 'sensitive'
        ? raw.steeringCurve
        : d.steeringCurve,
    steeringSensitivity: clampNumber(raw?.steeringSensitivity, 0.35, 1.8, d.steeringSensitivity),
    steeringReturnSpeed: clampNumber(raw?.steeringReturnSpeed, 2.0, 16.0, d.steeringReturnSpeed),
    steeringMaxAngleDeg: clampNumber(raw?.steeringMaxAngleDeg, 20, 36, d.steeringMaxAngleDeg),
    wheelRotationDeg: clampNumber(raw?.wheelRotationDeg, 90, 270, d.wheelRotationDeg),
    speedSensitiveSteering:
      typeof raw?.speedSensitiveSteering === 'boolean'
        ? raw.speedSensitiveSteering
        : d.speedSensitiveSteering,
    steeringAssist:
      typeof raw?.steeringAssist === 'boolean' ? raw.steeringAssist : d.steeringAssist,
    tiltSensitivity: clampNumber(raw?.tiltSensitivity, 0.4, 1.8, d.tiltSensitivity),
    tiltDeadzoneDeg: clampNumber(raw?.tiltDeadzoneDeg, 0, 10, d.tiltDeadzoneDeg),
    pedalOpacity: clampNumber(raw?.pedalOpacity, 0.35, 1.0, d.pedalOpacity),
    pedalScale: clampNumber(raw?.pedalScale, 0.8, 1.25, d.pedalScale),
    wheelSize: clampNumber(raw?.wheelSize, 0.8, 1.35, d.wheelSize),
    wheelOffsetX: clampNumber(raw?.wheelOffsetX, -48, 48, d.wheelOffsetX),
    wheelOffsetY: clampNumber(raw?.wheelOffsetY, -48, 48, d.wheelOffsetY),
    throttleOffsetX: clampNumber(raw?.throttleOffsetX, -48, 48, d.throttleOffsetX),
    throttleOffsetY: clampNumber(raw?.throttleOffsetY, -48, 48, d.throttleOffsetY),
    brakeOffsetX: clampNumber(raw?.brakeOffsetX, -48, 48, d.brakeOffsetX),
    brakeOffsetY: clampNumber(raw?.brakeOffsetY, -48, 48, d.brakeOffsetY),
    handbrakeMode:
      raw?.handbrakeMode === 'hold' || raw?.handbrakeMode === 'toggle'
        ? raw.handbrakeMode
        : d.handbrakeMode,
    leftHandedLayout: typeof raw?.leftHandedLayout === 'boolean' ? raw.leftHandedLayout : d.leftHandedLayout,
    controlLayout:
      raw?.controlLayout === 'standard' || raw?.controlLayout === 'compact'
        ? raw.controlLayout
        : d.controlLayout,
    touchControls:
      raw?.touchControls === 'auto' ||
      raw?.touchControls === 'always' ||
      raw?.touchControls === 'hidden'
        ? raw.touchControls
        : d.touchControls,
    vibrationEnabled:
      typeof raw?.vibrationEnabled === 'boolean' ? raw.vibrationEnabled : d.vibrationEnabled,
  };
}

export function loadSettings(): KinetraxisSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_SETTINGS);
    const parsed = JSON.parse(raw) as Partial<KinetraxisSettings>;

    return {
      graphics: {
        ...DEFAULT_SETTINGS.graphics,
        ...(parsed.graphics ?? {}),
        resolutionScale: clampNumber(
          parsed.graphics?.resolutionScale,
          0.5,
          1.5,
          DEFAULT_SETTINGS.graphics.resolutionScale,
        ),
        frameRateLimit:
          typeof parsed.graphics?.frameRateLimit === 'number'
            ? parsed.graphics.frameRateLimit
            : DEFAULT_SETTINGS.graphics.frameRateLimit,
        anisotropicFiltering:
          parsed.graphics?.anisotropicFiltering === 1 ||
          parsed.graphics?.anisotropicFiltering === 2 ||
          parsed.graphics?.anisotropicFiltering === 4 ||
          parsed.graphics?.anisotropicFiltering === 8 ||
          parsed.graphics?.anisotropicFiltering === 16
            ? parsed.graphics.anisotropicFiltering
            : DEFAULT_SETTINGS.graphics.anisotropicFiltering,
      },
      display: {
        ...DEFAULT_SETTINGS.display,
        ...(parsed.display ?? {}),
        uiScale: clampNumber(
          parsed.display?.uiScale,
          0.85,
          1.15,
          DEFAULT_SETTINGS.display.uiScale,
        ),
      },
      audio: {
        masterVolume: clampNumber(parsed.audio?.masterVolume, 0, 100, DEFAULT_SETTINGS.audio.masterVolume),
        engineVolume: clampNumber(parsed.audio?.engineVolume, 0, 100, DEFAULT_SETTINGS.audio.engineVolume),
        effectsVolume: clampNumber(parsed.audio?.effectsVolume, 0, 100, DEFAULT_SETTINGS.audio.effectsVolume),
        environmentVolume: clampNumber(
          parsed.audio?.environmentVolume,
          0,
          100,
          DEFAULT_SETTINGS.audio.environmentVolume,
        ),
        interfaceVolume: clampNumber(
          parsed.audio?.interfaceVolume,
          0,
          100,
          DEFAULT_SETTINGS.audio.interfaceVolume,
        ),
        muted: typeof parsed.audio?.muted === 'boolean' ? parsed.audio.muted : DEFAULT_SETTINGS.audio.muted,
      },
      controls: {
        ...DEFAULT_SETTINGS.controls,
        ...(parsed.controls ?? {}),
        steeringSensitivity: clampNumber(
          parsed.controls?.steeringSensitivity,
          0.2,
          2.0,
          DEFAULT_SETTINGS.controls.steeringSensitivity,
        ),
        mouseOrbitSpeed: clampNumber(
          parsed.controls?.mouseOrbitSpeed,
          0.4,
          2.0,
          DEFAULT_SETTINGS.controls.mouseOrbitSpeed,
        ),
        driving: normalizeDrivingControls(parsed.controls?.driving),
      },
      gameplay: {
        ...DEFAULT_SETTINGS.gameplay,
        ...(parsed.gameplay ?? {}),
      },
      dashboard: {
        brightness: clampNumber(
          parsed.dashboard?.brightness,
          0.45,
          1.25,
          DEFAULT_SETTINGS.dashboard.brightness,
        ),
        scale: clampNumber(
          parsed.dashboard?.scale,
          0.85,
          1.2,
          DEFAULT_SETTINGS.dashboard.scale,
        ),
        rpmStyle:
          parsed.dashboard?.rpmStyle === 'sweep' ||
          parsed.dashboard?.rpmStyle === 'segmented' ||
          parsed.dashboard?.rpmStyle === 'bar'
            ? parsed.dashboard.rpmStyle
            : DEFAULT_SETTINGS.dashboard.rpmStyle,
      },
      selectedVehicleId:
        typeof parsed.selectedVehicleId === 'string'
          ? parsed.selectedVehicleId
          : DEFAULT_SETTINGS.selectedVehicleId,
      selectedFinishId:
        typeof parsed.selectedFinishId === 'string'
          ? parsed.selectedFinishId
          : DEFAULT_SETTINGS.selectedFinishId,
      selectedPaintSurface:
        parsed.selectedPaintSurface === 'metallic' ||
        parsed.selectedPaintSurface === 'gloss' ||
        parsed.selectedPaintSurface === 'matte'
          ? parsed.selectedPaintSurface
          : null,
      selectedMapId:
        typeof parsed.selectedMapId === 'string'
          ? parsed.selectedMapId
          : DEFAULT_SETTINGS.selectedMapId,
    };
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

export function saveSettings(settings: KinetraxisSettings): boolean {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    return true;
  } catch {
    return false;
  }
}

export function clearLocalConfiguration(): boolean {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}
