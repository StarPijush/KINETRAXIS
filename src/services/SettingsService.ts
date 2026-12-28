import { DEFAULT_SETTINGS, type KinetraxisSettings } from '../data/settings';

const STORAGE_KEY = 'kinetraxis.settings.v1';

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || Number.isNaN(value)) return fallback;
  return Math.min(max, Math.max(min, value));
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
      },
      gameplay: {
        ...DEFAULT_SETTINGS.gameplay,
        ...(parsed.gameplay ?? {}),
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
