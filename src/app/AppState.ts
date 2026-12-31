import type { KinetraxisSettings } from '../data/settings';
import type { GraphicsCapabilities } from '../services/GraphicsService';
import type { RendererStatusPayload } from '../rendering/BabylonRenderer';

export type ScreenId =
  | 'loading'
  | 'menu'
  | 'drive'
  | 'garage'
  | 'engine'
  | 'studio'
  | 'maps'
  | 'vehicles'
  | 'settings'
  | 'about';

export interface AppContextValue {
  screen: ScreenId;
  settings: KinetraxisSettings;
  capabilities: GraphicsCapabilities | null;
  rendererStatus: RendererStatusPayload;
  navigate: (screen: ScreenId) => void;
  updateSettings: (updater: (prev: KinetraxisSettings) => KinetraxisSettings) => void;
  selectVehicle: (vehicleId: string, resetFinish?: boolean) => void;
  selectFinish: (finishId: string) => void;
  selectMap: (mapId: string) => void;
  resetAllSettings: () => void;
  clearStoredConfig: () => void;
  toggleFullscreen: () => Promise<boolean>;
}
