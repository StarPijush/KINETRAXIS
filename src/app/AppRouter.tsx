import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_SETTINGS, type KinetraxisSettings } from '../data/settings';
import {
  getVehicleById,
  resolveEffectivePaintFinish,
} from '../data/vehicles';
import {
  buildDefaultVehicleConfiguration,
  type VehicleConfiguration,
} from '../data/customization';
import {
  clearLocalConfiguration,
  loadSettings,
  saveSettings,
} from '../services/SettingsService';
import {
  clearAllVehicleConfigurations,
  getOrDefaultVehicleConfig,
  loadAllVehicleConfigurations,
  saveAllVehicleConfigurations,
  type VehicleConfigurationMap,
} from '../services/VehicleConfigService';
import {
  probeGraphicsCapabilities,
  type GraphicsCapabilities,
} from '../services/GraphicsService';
import { preloadInterfaceAssets } from '../services/AssetService';
import {
  BabylonRenderer,
  type RendererStatusPayload,
} from '../rendering/BabylonRenderer';
import type { ViewportBoundsPx } from '../rendering/engine/EngineAssetTypes';
import type { EngineViewportMode } from '../rendering/engine/EngineSceneAdapter';
import { performanceMetrics } from '../performance/PerformanceMetrics';
import {
  EngineRepository,
  ExportService,
  ImportService,
  VehicleRepository,
  getSharedDatabase,
  migrateLocalStorageToIndexedDb,
  triggerJsonDownload,
  type ImportConflictStrategy,
  type ImportPreviewReport,
} from '../persistence';
import { EngineLibraryService } from '../engine/persistence/EngineLibraryService';
import { buildFactoryEnginePresets } from '../engine/presets/enginePresets';
import { EngineKinematicSimulator } from '../engine/kinematics/engineKinematics';
import type {
  CustomEngineAsset,
  EngineWorkshopConfig,
} from '../engine/library/EngineLibraryTypes';
import type { EngineFamily } from '../engineering/engine/core/types';
import {
  EngineWorkshopPage,
  type WorkshopSubView,
} from '../engine-workshop/pages/EngineWorkshopPage';
import { LoadingScreen } from '../screens/LoadingScreen/LoadingScreen';
import { MainMenu } from '../screens/MainMenu/MainMenu';
import { Garage } from '../screens/Garage/Garage';
import { ModificationStudio } from '../screens/ModificationStudio/ModificationStudio';
import { Maps } from '../screens/Maps/Maps';
import { Vehicles } from '../screens/Vehicles/Vehicles';
import { Settings } from '../screens/Settings/Settings';
import { About } from '../screens/About/About';
import { DrivingScreen } from '../screens/Driving/DrivingScreen';
import type { DrivingCameraMode } from '../rendering/driving/DrivingCameraController';
import type { DrivingScene } from '../rendering/driving/DrivingScene';
import type { VehicleConfig } from '../simulation/vehicle/VehicleTypes';
import type { ScreenId } from './AppState';

export function AppRouter() {
  const [screen, setScreen] = useState<ScreenId>('loading');
  const [loadingExiting, setLoadingExiting] = useState(false);
  const [loadingStage, setLoadingStage] = useState('Initializing application');
  const [loadingDetail, setLoadingDetail] = useState('Reading saved configuration');
  const [loadingProgress, setLoadingProgress] = useState(8);
  const [loadingError, setLoadingError] = useState<string | null>(null);
  const [initRunId, setInitRunId] = useState(0);

  const [settings, setSettings] = useState<KinetraxisSettings>(() => loadSettings());
  const [vehicleConfigs, setVehicleConfigs] = useState<VehicleConfigurationMap>(() =>
    loadAllVehicleConfigurations(),
  );
  const [capabilities, setCapabilities] = useState<GraphicsCapabilities | null>(null);
  const [rendererStatus, setRendererStatus] = useState<RendererStatusPayload>({
    ready: false,
    backend: 'WebGL2',
    fallbackUsed: false,
    error: null,
  });
  const [cameraResetSignal, setCameraResetSignal] = useState(0);
  const rendererReadyRef = useRef(false);

  // Standalone Engine Workshop state & services (reusing single Babylon.js engine)
  const sharedDb = useMemo(() => getSharedDatabase(), []);
  const engineRepo = useMemo(() => new EngineRepository(sharedDb), [sharedDb]);
  const vehicleRepo = useMemo(() => new VehicleRepository(sharedDb), [sharedDb]);
  const exportService = useMemo(() => new ExportService(sharedDb), [sharedDb]);
  const importService = useMemo(() => new ImportService(sharedDb), [sharedDb]);
  const engineLibraryService = useMemo(() => new EngineLibraryService(), []);
  const factoryEngines = useMemo(() => buildFactoryEnginePresets(), []);
  const engineSimulator = useMemo(() => new EngineKinematicSimulator(), []);
  const [customEngines, setCustomEngines] = useState<CustomEngineAsset[]>(() =>
    engineLibraryService.loadAll(),
  );
  const [workshopSubView, setWorkshopSubView] = useState<WorkshopSubView>('home');
  const [activeEngineAsset, setActiveEngineAsset] = useState<CustomEngineAsset | null>(null);
  const [activeEngineConfig, setActiveEngineConfig] = useState<EngineWorkshopConfig | null>(null);
  const [undoStack, setUndoStack] = useState<EngineWorkshopConfig[]>([]);
  const [redoStack, setRedoStack] = useState<EngineWorkshopConfig[]>([]);
  const [engineSaveStatus, setEngineSaveStatus] = useState('Saved');
  const [engineViewMode, setEngineViewMode] = useState<EngineViewportMode>('assembled');
  const [engineExplodedFactor, setEngineExplodedFactor] = useState(0.55);
  const [engineSelectedSlot, setEngineSelectedSlot] = useState<string | null>(null);
  const [engineIsolatedSlot, setEngineIsolatedSlot] = useState<string | null>(null);
  const [engineConnectedHighlight, setEngineConnectedHighlight] = useState<ReadonlySet<string>>(() => new Set());
  const [engineHiddenSlots, setEngineHiddenSlots] = useState<Set<string>>(() => new Set());
  const [engineCameraResetSignal, setEngineCameraResetSignal] = useState(0);
  const [engineViewportBounds, setEngineViewportBounds] = useState<ViewportBoundsPx | null>(null);

  // Phase 4 KXPG-01 driving viewport state
  const [drivingCameraMode, setDrivingCameraMode] = useState<DrivingCameraMode>('chase');
  const [drivingPaused, setDrivingPaused] = useState(false);
  const [drivingVehicleConfig, setDrivingVehicleConfig] = useState<VehicleConfig | null>(null);
  const drivingSceneRef = useRef<DrivingScene | null>(null);
  const drivingGamepadPollRef = useRef<(() => void) | null>(null);
  const handleDrivingSceneReady = useCallback((scene: DrivingScene | null) => {
    drivingSceneRef.current = scene;
  }, []);
  const handleDrivingRenderFrame = useCallback(() => {
    drivingGamepadPollRef.current?.();
  }, []);
  const handleUpdateDrivingControls = useCallback(
    (patch: Partial<KinetraxisSettings['controls']['driving']>) => {
      setSettings((prev) => ({
        ...prev,
        controls: {
          ...prev.controls,
          driving: {
            ...prev.controls.driving,
            ...patch,
          },
        },
      }));
    },
    [],
  );
  const handleUpdateAudioSettings = useCallback(
    (patch: Partial<KinetraxisSettings['audio']>) => {
      setSettings((prev) => ({
        ...prev,
        audio: {
          ...prev.audio,
          ...patch,
        },
      }));
    },
    [],
  );
  const handleUpdateDashboardSettings = useCallback(
    (patch: Partial<KinetraxisSettings['dashboard']>) => {
      setSettings((prev) => ({
        ...prev,
        dashboard: {
          ...prev.dashboard,
          ...patch,
        },
      }));
    },
    [],
  );
  const handleChangeSpeedUnit = useCallback(
    (speedUnit: KinetraxisSettings['gameplay']['speedUnit']) => {
      setSettings((prev) => ({
        ...prev,
        gameplay: {
          ...prev.gameplay,
          speedUnit,
        },
      }));
    },
    [],
  );

  // Sync UI scale preference onto root document font size
  useEffect(() => {
    const basePx = 16;
    document.documentElement.style.fontSize = `${Math.round(basePx * settings.display.uiScale)}px`;
  }, [settings.display.uiScale]);

  // Persist settings updates cleanly to localStorage
  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

  // Persist per-vehicle modification configurations cleanly to localStorage + IndexedDB mirror
  useEffect(() => {
    saveAllVehicleConfigurations(vehicleConfigs);
    if (sharedDb.isSupported()) {
      void vehicleRepo.putMany(Object.values(vehicleConfigs)).catch(() => {
        // Non-fatal mirror error; localStorage remains active fallback
      });
    }
  }, [vehicleConfigs, sharedDb, vehicleRepo]);

  // Real staged initialization sequence for the Loading Screen
  useEffect(() => {
    let cancelled = false;
    const bootStartedAt = performance.now();

    const runInit = async () => {
      try {
        setLoadingError(null);
        setLoadingExiting(false);
        setLoadingStage('Initializing application');
        setLoadingDetail('Validating local configuration');
        setLoadingProgress(15);

        if (sharedDb.isSupported()) {
          void migrateLocalStorageToIndexedDb(sharedDb).catch(() => {
            // Safe retry on next boot; localStorage remains untouched
          });
        }

        setLoadingStage('Initializing graphics engine');
        setLoadingDetail('Probing WebGPU and WebGL2 adapters');
        const caps = await probeGraphicsCapabilities();
        if (cancelled) return;
        setCapabilities(caps);
        setLoadingProgress(40);

        setLoadingStage('Loading interface resources');
        setLoadingDetail('Preloading environment previews and fonts');
        await preloadInterfaceAssets((loaded, total, label) => {
          if (cancelled) return;
          const pct = 40 + (loaded / Math.max(1, total)) * 42;
          setLoadingProgress(pct);
          setLoadingDetail(`Prepared ${label}`);
        });
        if (cancelled) return;

        setLoadingStage('Preparing simulation runtime');
        setLoadingDetail(`Starting ${caps.activeBackend} showroom renderer`);
        setLoadingProgress(90);

        // Give the mounted Babylon.js canvas up to 2.2s to report ready so the transition is seamless
        await new Promise<void>((resolve) => {
          const started = performance.now();
          const check = () => {
            if (cancelled || rendererReadyRef.current || performance.now() - started > 2200) {
              resolve();
              return;
            }
            window.setTimeout(check, 60);
          };
          check();
        });
        if (cancelled) return;

        performanceMetrics.recordAppStartup(performance.now() - bootStartedAt);
        setLoadingStage('Ready');
        setLoadingDetail('Showroom initialized');
        setLoadingProgress(100);

        // Smooth fade into Main Menu
        window.setTimeout(() => {
          if (cancelled) return;
          setLoadingExiting(true);
          setScreen('menu');
        }, 280);
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : 'Initialization sequence failed.';
        setLoadingError(msg);
      }
    };

    void runInit();
    return () => {
      cancelled = true;
    };
  }, [initRunId, sharedDb]);

  const handleRendererStatus = useCallback((status: RendererStatusPayload) => {
    rendererReadyRef.current = status.ready;
    setRendererStatus(status);
  }, []);

  const navigate = useCallback((next: ScreenId) => {
    setScreen(next);
  }, []);

  const goBackToMenu = useCallback(() => {
    setScreen('menu');
  }, []);

  const updateSettings = useCallback(
    (updater: (prev: KinetraxisSettings) => KinetraxisSettings) => {
      setSettings((prev) => updater(prev));
    },
    [],
  );

  const selectVehicle = useCallback((vehicleId: string, resetFinish = false) => {
    const vehicle = getVehicleById(vehicleId);
    setSettings((prev) => ({
      ...prev,
      selectedVehicleId: vehicle.id,
      selectedFinishId: resetFinish ? vehicle.defaultFinishId : prev.selectedFinishId,
      selectedPaintSurface: resetFinish ? null : prev.selectedPaintSurface,
    }));
  }, []);

  const updateActiveVehicleConfig = useCallback(
    (updater: (prev: VehicleConfiguration) => VehicleConfiguration) => {
      setVehicleConfigs((prev) => {
        const vehicleId = settings.selectedVehicleId;
        const current = getOrDefaultVehicleConfig(prev, vehicleId);
        return {
          ...prev,
          [vehicleId]: updater(current),
        };
      });
    },
    [settings.selectedVehicleId],
  );

  const resetActiveVehicleConfig = useCallback(() => {
    setVehicleConfigs((prev) => {
      const vehicle = getVehicleById(settings.selectedVehicleId);
      return {
        ...prev,
        [vehicle.id]: buildDefaultVehicleConfiguration(vehicle),
      };
    });
  }, [settings.selectedVehicleId]);

  const selectMap = useCallback((mapId: string) => {
    setSettings((prev) => ({
      ...prev,
      selectedMapId: mapId,
    }));
  }, []);

  const resetAllSettings = useCallback(() => {
    setSettings(structuredClone(DEFAULT_SETTINGS));
  }, []);

  const clearStoredConfig = useCallback(() => {
    clearLocalConfiguration();
    clearAllVehicleConfigurations();
    engineLibraryService.clearAll();
    if (sharedDb.isSupported()) {
      void Promise.all([engineRepo.clear(), vehicleRepo.clear()]).catch(() => {
        // Non-fatal clear error
      });
    }
    setSettings(structuredClone(DEFAULT_SETTINGS));
    setVehicleConfigs(loadAllVehicleConfigurations());
    setCustomEngines([]);
  }, [engineLibraryService, sharedDb, engineRepo, vehicleRepo]);

  // Mirror custom engine updates to IndexedDB repository (non-blocking)
  useEffect(() => {
    if (!sharedDb.isSupported() || customEngines.length === 0) return;
    void engineRepo.putMany(customEngines).catch(() => {
      // Non-fatal mirror error; localStorage remains active fallback
    });
  }, [customEngines, sharedDb, engineRepo]);

  const handleExportBackup = useCallback(async (): Promise<string | null> => {
    if (!sharedDb.isSupported()) return null;
    try {
      const result = await exportService.createBackup({
        activeVehicleId: settings.selectedVehicleId,
        activeMapId: settings.selectedMapId,
      });
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      triggerJsonDownload(`kinetraxis-backup-${stamp}.json`, result.json);
      return `Exported ${result.bundle.integrity.counts.engines} engines, ${result.bundle.integrity.counts.vehicles} vehicles, ${result.bundle.integrity.counts.engineeringConfigs} engineering configs.`;
    } catch {
      return null;
    }
  }, [sharedDb, exportService, settings.selectedVehicleId, settings.selectedMapId]);

  const handlePreviewImportBackup = useCallback(
    async (rawJson: string) => {
      const preview = await importService.previewBackup(rawJson);
      const dupCount =
        preview.duplicateEngineIds.length +
        preview.duplicateVehicleIds.length +
        preview.duplicateEngineeringIds.length +
        preview.duplicateSaveIds.length;
      const summary = `${preview.counts.engines} engine(s), ${preview.counts.vehicles} vehicle(s), ${preview.counts.engineeringConfigs} engineering config(s), ${preview.counts.gameSaves} save(s)`;
      return {
        valid: preview.valid,
        summary,
        errors: preview.errors,
        warnings: preview.warnings,
        hasDuplicates: dupCount > 0,
        rawPreview: preview,
      };
    },
    [importService],
  );

  const handleApplyImportBackup = useCallback(
    async (rawPreview: unknown, strategy: ImportConflictStrategy) => {
      const preview = rawPreview as ImportPreviewReport;
      const result = await importService.applyBackup(preview, strategy);
      if (!result.applied) {
        return { applied: false, message: result.error ?? 'Import failed and was rolled back.' };
      }
      // Refresh in-memory state from IndexedDB after verified commit
      const [enginesRes, vehiclesRes] = await Promise.all([
        engineRepo.listAll(),
        vehicleRepo.listAll(),
      ]);
      if (enginesRes.assets.length > 0) {
        engineLibraryService.saveAll(enginesRes.assets);
        setCustomEngines(enginesRes.assets);
      }
      if (vehiclesRes.configs.length > 0) {
        setVehicleConfigs((prev) => {
          const next = { ...prev };
          for (const cfg of vehiclesRes.configs) {
            next[cfg.vehicleId] = cfg;
          }
          return next;
        });
      }
      return {
        applied: true,
        message: `Imported ${result.imported.engines} engine(s), ${result.imported.vehicles} vehicle(s), ${result.imported.engineeringConfigs} engineering config(s).`,
      };
    },
    [importService, engineRepo, vehicleRepo, engineLibraryService],
  );

  // Engine Workshop actions
  const openEngineAsset = useCallback((asset: CustomEngineAsset) => {
    setActiveEngineAsset(asset);
    setActiveEngineConfig(structuredClone(asset.config));
    setUndoStack([]);
    setRedoStack([]);
    setEngineHiddenSlots(new Set());
    setEngineIsolatedSlot(null);
    setEngineConnectedHighlight(new Set());
    setEngineViewMode('assembled');
    setEngineExplodedFactor(0);
    setEngineSelectedSlot(null);
    setEngineSaveStatus(asset.source === 'factory' ? 'Factory Preset' : 'Saved');
    setWorkshopSubView('workspace');
  }, []);

  const createEngineFromArch = useCallback(
    (family: EngineFamily) => {
      const created = engineLibraryService.createEngine({ architecture: family });
      setCustomEngines(engineLibraryService.loadAll());
      openEngineAsset(created);
    },
    [engineLibraryService, openEngineAsset],
  );

  const clonePresetToLibrary = useCallback(
    (preset: CustomEngineAsset) => {
      const cloned = engineLibraryService.createEngine({
        architecture: preset.architecture,
        name: `${preset.name} Custom`,
        description: preset.description,
        config: structuredClone(preset.config),
      });
      setCustomEngines(engineLibraryService.loadAll());
      openEngineAsset(cloned);
    },
    [engineLibraryService, openEngineAsset],
  );

  const updateEngineConfig = useCallback(
    (next: EngineWorkshopConfig, pushHistory = true) => {
      if (pushHistory && activeEngineConfig) {
        setUndoStack((prev) => [...prev.slice(-24), structuredClone(activeEngineConfig)]);
        setRedoStack([]);
      }
      setActiveEngineConfig(next);
      setEngineSaveStatus('Unsaved');
    },
    [activeEngineConfig],
  );

  const handleEngineUndo = useCallback(() => {
    if (undoStack.length === 0 || !activeEngineConfig) return;
    const previous = undoStack[undoStack.length - 1];
    setRedoStack((r) => [...r, structuredClone(activeEngineConfig)]);
    setUndoStack((u) => u.slice(0, -1));
    setActiveEngineConfig(previous);
    setEngineSaveStatus('Unsaved');
  }, [undoStack, activeEngineConfig]);

  const handleEngineRedo = useCallback(() => {
    if (redoStack.length === 0 || !activeEngineConfig) return;
    const next = redoStack[redoStack.length - 1];
    setUndoStack((u) => [...u, structuredClone(activeEngineConfig)]);
    setRedoStack((r) => r.slice(0, -1));
    setActiveEngineConfig(next);
    setEngineSaveStatus('Unsaved');
  }, [redoStack, activeEngineConfig]);

  const handleSaveEngine = useCallback(() => {
    if (!activeEngineAsset || !activeEngineConfig) return;
    if (activeEngineAsset.source === 'factory') {
      const cloned = engineLibraryService.createEngine({
        architecture: activeEngineConfig.architecture,
        name: `${activeEngineAsset.name} Custom`,
        description: activeEngineAsset.description,
        config: activeEngineConfig,
      });
      setCustomEngines(engineLibraryService.loadAll());
      setActiveEngineAsset(cloned);
      setEngineSaveStatus('Saved to My Engines');
      return;
    }
    const saved = engineLibraryService.saveEngineUpdate({
      ...activeEngineAsset,
      config: activeEngineConfig,
    });
    setActiveEngineAsset(saved);
    setCustomEngines(engineLibraryService.loadAll());
    setEngineSaveStatus('Saved');
  }, [activeEngineAsset, activeEngineConfig, engineLibraryService]);

  const handleCreateEngineVersion = useCallback(() => {
    if (!activeEngineAsset || !activeEngineConfig || activeEngineAsset.source !== 'custom') return;
    const updated = engineLibraryService.createNewVersion(
      activeEngineAsset.id,
      `Snapshot v${activeEngineAsset.version + 1}`,
      activeEngineConfig,
    );
    if (updated) {
      setActiveEngineAsset(updated);
      setCustomEngines(engineLibraryService.loadAll());
      setEngineSaveStatus(`Saved v${updated.version}`);
    }
  }, [activeEngineAsset, activeEngineConfig, engineLibraryService]);

  const handleRenameEngine = useCallback(
    (id: string, name: string) => {
      if (activeEngineAsset?.id === id) {
        setActiveEngineAsset((prev) => (prev ? { ...prev, name } : prev));
      }
      if (activeEngineAsset?.id === id && activeEngineAsset.source === 'factory') return;
      const updated = engineLibraryService.renameEngine(id, name);
      if (updated) {
        setCustomEngines(engineLibraryService.loadAll());
        if (activeEngineAsset?.id === id) setActiveEngineAsset(updated);
      }
    },
    [activeEngineAsset, engineLibraryService],
  );

  const handleDuplicateEngine = useCallback(
    (id: string) => {
      engineLibraryService.duplicateEngine(id);
      setCustomEngines(engineLibraryService.loadAll());
    },
    [engineLibraryService],
  );

  const handleDeleteEngine = useCallback(
    (id: string) => {
      engineLibraryService.deleteEngine(id);
      if (sharedDb.isSupported()) {
        void engineRepo.delete(id).catch(() => {
          // Non-fatal mirror error
        });
      }
      setCustomEngines(engineLibraryService.loadAll());
      if (activeEngineAsset?.id === id) {
        setActiveEngineAsset(null);
        setActiveEngineConfig(null);
        setWorkshopSubView('library');
      }
    },
    [activeEngineAsset, engineLibraryService, sharedDb, engineRepo],
  );

  const handleRestoreVersion = useCallback(
    (id: string, version: number) => {
      const restored = engineLibraryService.restoreVersion(id, version);
      if (restored) {
        setCustomEngines(engineLibraryService.loadAll());
        if (activeEngineAsset?.id === id) {
          setActiveEngineAsset(restored);
          setActiveEngineConfig(structuredClone(restored.config));
        }
      }
    },
    [activeEngineAsset, engineLibraryService],
  );

  const toggleEngineHiddenSlot = useCallback((slotId: string) => {
    setEngineHiddenSlots((prev) => {
      const next = new Set(prev);
      if (next.has(slotId)) next.delete(slotId);
      else next.add(slotId);
      return next;
    });
  }, []);

  const toggleEngineIsolateSlot = useCallback((slotId: string) => {
    setEngineIsolatedSlot((prev) => (prev === slotId ? null : slotId));
  }, []);

  const restoreEngineAssembled = useCallback(() => {
    setEngineViewMode('assembled');
    setEngineExplodedFactor(0);
    setEngineIsolatedSlot(null);
    setEngineHiddenSlots(new Set());
    setEngineConnectedHighlight(new Set());
    setEngineCameraResetSignal((n) => n + 1);
  }, []);

  const toggleFullscreen = useCallback(async (): Promise<boolean> => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        return true;
      }
      await document.documentElement.requestFullscreen();
      return true;
    } catch {
      return false;
    }
  }, []);

  // Keyboard shortcuts: Escape navigates back cleanly
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) {
        return;
      }
      if (screen === 'drive') {
        // DrivingInputController owns Escape, P, R, C, and driving keys exclusively
        return;
      }
      if (event.key === 'Escape') {
        if (screen === 'studio') {
          setScreen('garage');
        } else if (screen === 'engine' && workshopSubView !== 'home') {
          setWorkshopSubView('home');
        } else if (screen !== 'menu' && screen !== 'loading') {
          setScreen('menu');
        }
      } else if ((event.key === 'r' || event.key === 'R') && (screen === 'garage' || screen === 'studio')) {
        setCameraResetSignal((n) => n + 1);
      } else if ((event.key === 'r' || event.key === 'R') && screen === 'engine' && workshopSubView === 'workspace') {
        setEngineCameraResetSignal((n) => n + 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [screen, workshopSubView]);

  const activeVehicle = getVehicleById(settings.selectedVehicleId);
  const activeFinish = resolveEffectivePaintFinish(
    settings.selectedFinishId,
    settings.selectedPaintSurface,
  );
  const activeVehicleConfig = getOrDefaultVehicleConfig(vehicleConfigs, activeVehicle.id);
  const isEngineWorkspace3D = screen === 'engine' && workshopSubView === 'workspace' && activeEngineConfig !== null;
  const isDriving3D = screen === 'drive';
  const showShowroom =
    screen === 'menu' ||
    screen === 'garage' ||
    screen === 'studio' ||
    screen === 'loading' ||
    isEngineWorkspace3D ||
    isDriving3D;

  return (
    <div className="kx-shell">
      {/* Persistent single-engine Babylon.js layer shared by Showroom and Engine Workshop */}
      <div
        style={
          isEngineWorkspace3D && engineViewportBounds
            ? {
                left: `${engineViewportBounds.left}px`,
                top: `${engineViewportBounds.top}px`,
                width: `${engineViewportBounds.width}px`,
                height: `${engineViewportBounds.height}px`,
              }
            : undefined
        }
        className={`absolute transition-opacity duration-300 ${
          isEngineWorkspace3D && engineViewportBounds ? '' : 'inset-0'
        } ${showShowroom ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'}`}
        aria-hidden={!showShowroom}
      >
        <BabylonRenderer
          mode={screen === 'studio' ? 'studio' : screen === 'garage' ? 'garage' : 'menu'}
          paused={!showShowroom}
          pauseWhenHidden={settings.display.windowBehavior === 'focus-pause'}
          orbitSpeed={settings.controls.mouseOrbitSpeed}
          vehicle={activeVehicle}
          finish={activeFinish}
          vehicleConfig={activeVehicleConfig}
          graphics={settings.graphics}
          cameraPreset={settings.gameplay.cameraDefault}
          resetSignal={cameraResetSignal}
          engineViewport={{
            active: isEngineWorkspace3D,
            config: activeEngineConfig,
            simulator: engineSimulator,
            viewMode: engineViewMode,
            explodedFactor: engineExplodedFactor,
            selectedSlotId: engineSelectedSlot,
            isolatedSlotId: engineIsolatedSlot,
            connectedHighlightSlots: engineConnectedHighlight,
            hiddenSlots: engineHiddenSlots,
            resetSignal: engineCameraResetSignal,
            onPickSlot: (payload) => setEngineSelectedSlot(payload ? payload.slotId : null),
          }}
          drivingViewport={{
            active: isDriving3D,
            vehicleConfig: drivingVehicleConfig,
            paintHex: activeVehicleConfig.paintColor || '#c9432a',
            cameraMode: drivingCameraMode,
            paused: drivingPaused,
            onSceneReady: handleDrivingSceneReady,
            onRenderFrame: handleDrivingRenderFrame,
          }}
          onStatusChange={handleRendererStatus}
        />
      </div>

      {/* Active Screen Overlay */}
      {screen === 'menu' && (
        <MainMenu
          selectedVehicleId={settings.selectedVehicleId}
          selectedMapId={settings.selectedMapId}
          onNavigate={navigate}
        />
      )}

      {screen === 'drive' && (
        <DrivingScreen
          cameraMode={drivingCameraMode}
          drivingControls={settings.controls.driving}
          audioSettings={settings.audio}
          dashboardSettings={settings.dashboard}
          speedUnit={settings.gameplay.speedUnit}
          graphicsSettings={settings.graphics}
          onUpdateGraphicsQuality={(tier) => {
            updateSettings((prev) => ({
              ...prev,
              graphics: {
                ...prev.graphics,
                overallQuality: tier,
                shadowQuality: tier,
                textureQuality: tier,
                reflectionQuality: tier,
                ambientOcclusion: tier === 'high' || tier === 'ultra',
                resolutionScale:
                  tier === 'low' ? 0.75 : tier === 'medium' ? 0.9 : tier === 'high' ? 1.0 : 1.15,
              },
            }));
          }}
          onUpdateDrivingControls={handleUpdateDrivingControls}
          onUpdateAudioSettings={handleUpdateAudioSettings}
          onUpdateDashboardSettings={handleUpdateDashboardSettings}
          onChangeSpeedUnit={handleChangeSpeedUnit}
          onChangeCameraMode={setDrivingCameraMode}
          onBindSceneRef={drivingSceneRef}
          onBindGamepadPollRef={drivingGamepadPollRef}
          onVehicleConfigReady={setDrivingVehicleConfig}
          onPausedChange={setDrivingPaused}
          onExit={goBackToMenu}
        />
      )}

      {screen === 'garage' && (
        <Garage
          selectedVehicleId={settings.selectedVehicleId}
          installedEngineRef={activeVehicleConfig.installedEngineRef}
          factoryEngines={factoryEngines}
          customEngines={customEngines}
          onSelectVehicle={selectVehicle}
          onInstallEngine={(ref) => {
            updateActiveVehicleConfig((prev) => ({
              ...prev,
              installedEngineRef: ref,
              updatedAt: Date.now(),
            }));
          }}
          onOpenStudio={() => setScreen('studio')}
          onOpenWorkshop={() => {
            setWorkshopSubView('home');
            setScreen('engine');
          }}
          onBack={goBackToMenu}
        />
      )}

      {screen === 'engine' && (
        <EngineWorkshopPage
          subView={workshopSubView}
          customEngines={customEngines}
          activeAsset={activeEngineAsset}
          activeConfig={activeEngineConfig}
          simulator={engineSimulator}
          viewMode={engineViewMode}
          explodedFactor={engineExplodedFactor}
          selectedSlotId={engineSelectedSlot}
          isolatedSlotId={engineIsolatedSlot}
          connectedHighlightSlots={engineConnectedHighlight}
          hiddenSlots={engineHiddenSlots}
          canUndo={undoStack.length > 0}
          canRedo={redoStack.length > 0}
          saveStatus={engineSaveStatus}
          onChangeSubView={setWorkshopSubView}
          onCreateFromArchitecture={createEngineFromArch}
          onOpenEngine={openEngineAsset}
          onClonePresetToLibrary={clonePresetToLibrary}
          onDuplicateEngine={handleDuplicateEngine}
          onDeleteEngine={handleDeleteEngine}
          onRenameEngine={handleRenameEngine}
          onRestoreVersion={handleRestoreVersion}
          onChangeConfig={updateEngineConfig}
          onSaveWorkspace={handleSaveEngine}
          onCreateVersion={handleCreateEngineVersion}
          onUndo={handleEngineUndo}
          onRedo={handleEngineRedo}
          onChangeViewMode={(mode) => {
            setEngineViewMode(mode);
            if (mode === 'exploded' && engineExplodedFactor < 0.05) {
              setEngineExplodedFactor(0.6);
            } else if (mode === 'assembled') {
              setEngineExplodedFactor(0);
            }
          }}
          onChangeExplodedFactor={setEngineExplodedFactor}
          onSelectSlot={setEngineSelectedSlot}
          onToggleIsolateSlot={toggleEngineIsolateSlot}
          onSetConnectedHighlight={setEngineConnectedHighlight}
          onToggleHiddenSlot={toggleEngineHiddenSlot}
          onRestoreAssembled={restoreEngineAssembled}
          onResetCamera={() => setEngineCameraResetSignal((n) => n + 1)}
          onViewportBoundsChange={setEngineViewportBounds}
          onBackToMenu={goBackToMenu}
        />
      )}

      {screen === 'studio' && (
        <ModificationStudio
          vehicleId={settings.selectedVehicleId}
          config={activeVehicleConfig}
          onUpdateConfig={updateActiveVehicleConfig}
          onResetConfig={resetActiveVehicleConfig}
          onResetCamera={() => setCameraResetSignal((n) => n + 1)}
          onBackToGarage={() => setScreen('garage')}
        />
      )}

      {screen === 'maps' && (
        <Maps
          selectedMapId={settings.selectedMapId}
          onSelectMap={selectMap}
          onNavigate={navigate}
          onBack={goBackToMenu}
        />
      )}

      {screen === 'vehicles' && (
        <Vehicles
          selectedVehicleId={settings.selectedVehicleId}
          onSelectVehicle={selectVehicle}
          onNavigate={navigate}
          onBack={goBackToMenu}
        />
      )}

      {screen === 'settings' && (
        <Settings
          settings={settings}
          capabilities={capabilities}
          rendererStatus={rendererStatus}
          onUpdateSettings={updateSettings}
          onResetSettings={resetAllSettings}
          onClearLocalConfig={clearStoredConfig}
          onExportBackup={handleExportBackup}
          onPreviewImportBackup={handlePreviewImportBackup}
          onApplyImportBackup={handleApplyImportBackup}
          onToggleFullscreen={toggleFullscreen}
          onNavigate={navigate}
          onBack={goBackToMenu}
        />
      )}

      {screen === 'about' && <About onNavigate={navigate} onBack={goBackToMenu} />}

      {/* Loading screen overlay fades smoothly into Main Menu */}
      {(screen === 'loading' || !loadingExiting) && (
        <LoadingScreen
          stage={loadingStage}
          progress={loadingProgress}
          detail={loadingDetail}
          error={loadingError}
          exiting={loadingExiting}
          onRetry={() => setInitRunId((n) => n + 1)}
        />
      )}
    </div>
  );
}
