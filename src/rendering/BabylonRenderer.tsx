import { useEffect, useRef, useState } from 'react';
import { initializeBabylonEngine } from './BackendManager';
import { RenderLifecycle } from './RenderLifecycle';
import { ShowroomScene, type ShowroomCameraMode } from './ShowroomScene';
import {
  EngineSceneAdapter,
  type EnginePickPayload,
  type EngineViewportMode,
} from './engine/EngineSceneAdapter';
import type { EngineWorkshopConfig } from '../engine/library/EngineLibraryTypes';
import type { EngineKinematicSimulator } from '../engine/kinematics/engineKinematics';
import { getEngineArchitecture } from '../engine/architecture/engineArchitectures';
import type { CameraDefault, GraphicsSettings } from '../data/settings';
import type { VehicleDefinition, VehiclePaintFinish } from '../data/vehicles';
import type { VehicleConfiguration } from '../data/customization';
import { SHOWROOM_FALLBACK_IMAGE } from '../data/maps';
import type { ActiveGraphicsBackend } from '../services/GraphicsService';
import type { BackendCapabilityReport } from './BackendManager';
import {
  performanceMetrics,
  sampleBabylonSceneStats,
} from '../performance/PerformanceMetrics';
import { DrivingScene } from './driving/DrivingScene';
import type { DrivingCameraMode } from './driving/DrivingCameraController';
import type { VehicleConfig } from '../simulation/vehicle/VehicleTypes';

export interface RendererStatusPayload {
  ready: boolean;
  backend: ActiveGraphicsBackend;
  fallbackUsed: boolean;
  error: string | null;
  report?: BackendCapabilityReport;
}

export interface EngineViewportBinding {
  active: boolean;
  config: EngineWorkshopConfig | null;
  simulator: EngineKinematicSimulator | null;
  viewMode: EngineViewportMode;
  explodedFactor: number;
  selectedSlotId: string | null;
  isolatedSlotId: string | null;
  connectedHighlightSlots: ReadonlySet<string>;
  hiddenSlots: ReadonlySet<string>;
  resetSignal: number;
  onPickSlot?: (payload: EnginePickPayload | null) => void;
}

export interface DrivingViewportBinding {
  active: boolean;
  vehicleConfig: VehicleConfig | null;
  paintHex: string;
  cameraMode: DrivingCameraMode;
  paused: boolean;
  onSceneReady?: (scene: DrivingScene | null) => void;
  onRenderFrame?: (dtSeconds: number, nowMs: number) => void;
}

interface BabylonRendererProps {
  mode: ShowroomCameraMode;
  paused: boolean;
  pauseWhenHidden: boolean;
  orbitSpeed: number;
  vehicle: VehicleDefinition;
  finish: VehiclePaintFinish;
  vehicleConfig: VehicleConfiguration;
  graphics: GraphicsSettings;
  cameraPreset: CameraDefault;
  resetSignal: number;
  engineViewport?: EngineViewportBinding;
  drivingViewport?: DrivingViewportBinding;
  onStatusChange?: (status: RendererStatusPayload) => void;
}

export function BabylonRenderer({
  mode,
  paused,
  pauseWhenHidden,
  orbitSpeed,
  vehicle,
  finish,
  vehicleConfig,
  graphics,
  cameraPreset,
  resetSignal,
  engineViewport,
  drivingViewport,
  onStatusChange,
}: BabylonRendererProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sceneRef = useRef<ShowroomScene | null>(null);
  const engineSceneRef = useRef<EngineSceneAdapter | null>(null);
  const drivingSceneRef = useRef<DrivingScene | null>(null);
  const lifecycleRef = useRef<RenderLifecycle | null>(null);
  const engineViewportRef = useRef<EngineViewportBinding | undefined>(engineViewport);
  engineViewportRef.current = engineViewport;
  const drivingViewportRef = useRef<DrivingViewportBinding | undefined>(drivingViewport);
  drivingViewportRef.current = drivingViewport;

  const initialPropsRef = useRef({
    vehicle,
    finish,
    vehicleConfig,
    graphics,
    mode,
    cameraPreset,
    paused,
    pauseWhenHidden,
    orbitSpeed,
  });

  const [fallbackActive, setFallbackActive] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);

  initialPropsRef.current = {
    vehicle,
    finish,
    vehicleConfig,
    graphics,
    mode,
    cameraPreset,
    paused,
    pauseWhenHidden,
    orbitSpeed,
  };

  // Initialize Babylon.js engine once per backend preference change
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let cancelled = false;
    setFallbackActive(false);
    setStatusError(null);

    const boot = async () => {
      try {
        const init = await initializeBabylonEngine(
          canvas,
          graphics.backend,
          graphics.antiAliasing !== 'off',
        );

        if (cancelled) {
          init.engine.dispose();
          return;
        }

        performanceMetrics.recordRendererInit(init.report.initDurationMs);

        const current = initialPropsRef.current;
        const showroomStart = performance.now();
        const showroom = new ShowroomScene(init.engine, canvas, current.graphics);
        showroom.setVehicle(current.vehicle, current.finish);
        showroom.applyVehicleConfiguration(current.vehicleConfig);
        showroom.setMode(current.mode, current.cameraPreset);
        showroom.setOrbitSpeed(current.orbitSpeed);
        performanceMetrics.recordSceneInit('showroom', performance.now() - showroomStart);

        const engineSceneStart = performance.now();
        const engineAdapter = new EngineSceneAdapter(init.engine, canvas, (payload) => {
          engineViewportRef.current?.onPickSlot?.(payload);
        });
        performanceMetrics.recordSceneInit('engine-workshop', performance.now() - engineSceneStart);

        const startActiveSceneName = engineViewportRef.current?.active
          ? 'engine-workshop'
          : 'showroom';
        performanceMetrics.setActiveScene(startActiveSceneName);

        let statsTick = 0;
        const lifecycle = new RenderLifecycle({
          engine: init.engine,
          scene: engineViewportRef.current?.active ? engineAdapter.scene : showroom.scene,
          canvas,
          onBeforeRender: (dt) => {
            const dv = drivingViewportRef.current;
            const ev = engineViewportRef.current;
            if (dv?.active && drivingSceneRef.current) {
              const nowMs = performance.now();
              dv.onRenderFrame?.(dt, nowMs);
              drivingSceneRef.current.update(dt, nowMs);
            } else if (ev?.active) {
              if (ev.config && ev.simulator) {
                ev.simulator.step(dt);
                const arch = getEngineArchitecture(ev.config.architecture);
                engineAdapter.syncKinematics(ev.simulator.sample(ev.config, arch));
              }
            } else {
              showroom.update(dt);
            }
          },
          onAfterRender: (frameTimeMs, activeScene) => {
            performanceMetrics.recordFrame(frameTimeMs);
            statsTick += 1;
            if (statsTick >= 60) {
              statsTick = 0;
              performanceMetrics.updateSceneStats(sampleBabylonSceneStats(activeScene));
            }
          },
          onContextLost: () => {
            setFallbackActive(true);
            setStatusError('Graphics context lost. Attempting recovery.');
          },
          onContextRestored: () => {
            setFallbackActive(false);
            setStatusError(null);
          },
        });
        lifecycle.setFrameRateLimit(current.graphics.frameRateLimit);
        lifecycle.setPauseWhenHidden(current.pauseWhenHidden);
        lifecycle.setPaused(current.paused);
        lifecycle.start();

        sceneRef.current = showroom;
        engineSceneRef.current = engineAdapter;
        lifecycleRef.current = lifecycle;

        if (engineViewportRef.current?.active && engineViewportRef.current.config) {
          engineAdapter.buildEngine(engineViewportRef.current.config);
          engineAdapter.setViewMode(engineViewportRef.current.viewMode);
          engineAdapter.setExplodedFactor(engineViewportRef.current.explodedFactor);
          engineAdapter.setSelectedSlot(engineViewportRef.current.selectedSlotId);
          engineAdapter.setIsolatedSlot(engineViewportRef.current.isolatedSlotId);
          engineAdapter.setConnectedHighlightSlots(engineViewportRef.current.connectedHighlightSlots);
          engineAdapter.setHiddenSlots(engineViewportRef.current.hiddenSlots);
        }

        onStatusChange?.({
          ready: true,
          backend: init.backend,
          fallbackUsed: init.fallbackUsed,
          error: init.errorMessage ?? null,
          report: init.report,
        });
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : 'Unable to start 3D renderer.';
        setFallbackActive(true);
        setStatusError(msg);
        onStatusChange?.({
          ready: false,
          backend: 'Unavailable',
          fallbackUsed: false,
          error: msg,
        });
      }
    };

    void boot();

    return () => {
      cancelled = true;
      drivingViewportRef.current?.onSceneReady?.(null);
      drivingSceneRef.current?.dispose();
      drivingSceneRef.current = null;
      engineSceneRef.current?.dispose();
      engineSceneRef.current = null;
      lifecycleRef.current?.dispose();
      lifecycleRef.current = null;
      sceneRef.current = null;
    };
    // Intentionally re-initialize engine only when graphics backend preference changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graphics.backend]);

  // Switch active scene on the single persistent engine between Showroom, Engine Workshop, and Driving Proving Ground
  useEffect(() => {
    const lc = lifecycleRef.current;
    if (!lc) return;

    if (drivingViewport?.active && drivingViewport.vehicleConfig && sceneRef.current) {
      if (!drivingSceneRef.current) {
        const start = performance.now();
        const eng = sceneRef.current.scene.getEngine();
        const canvas = canvasRef.current;
        if (canvas) {
          const ds = new DrivingScene(
            eng,
            canvas,
            drivingViewport.vehicleConfig,
            initialPropsRef.current.graphics,
            drivingViewport.paintHex,
          );
          ds.setCameraMode(drivingViewport.cameraMode);
          ds.setPaused(drivingViewport.paused);
          drivingSceneRef.current = ds;
          drivingViewport.onSceneReady?.(ds);
          performanceMetrics.recordSceneInit('driving-kxpg01', performance.now() - start);
        }
      }
      if (drivingSceneRef.current) {
        lc.setScene(drivingSceneRef.current.scene);
        performanceMetrics.setActiveScene('driving-kxpg01');
      }
      return;
    }

    // Leaving driving screen: dispose DrivingScene cleanly to prevent GPU/memory leaks
    if (drivingSceneRef.current) {
      drivingViewportRef.current?.onSceneReady?.(null);
      drivingSceneRef.current.dispose();
      drivingSceneRef.current = null;
    }

    if (engineViewport?.active && engineSceneRef.current) {
      lc.setScene(engineSceneRef.current.scene);
      performanceMetrics.setActiveScene('engine-workshop');
      if (engineViewport.config) {
        engineSceneRef.current.buildEngine(engineViewport.config);
        engineSceneRef.current.setViewMode(engineViewport.viewMode);
        engineSceneRef.current.setExplodedFactor(engineViewport.explodedFactor);
        engineSceneRef.current.setSelectedSlot(engineViewport.selectedSlotId);
        engineSceneRef.current.setIsolatedSlot(engineViewport.isolatedSlotId);
        engineSceneRef.current.setConnectedHighlightSlots(engineViewport.connectedHighlightSlots);
        engineSceneRef.current.setHiddenSlots(engineViewport.hiddenSlots);
      }
    } else if (sceneRef.current) {
      lc.setScene(sceneRef.current.scene);
      performanceMetrics.setActiveScene('showroom');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engineViewport?.active, drivingViewport?.active, drivingViewport?.vehicleConfig]);

  useEffect(() => {
    if (!drivingViewport?.active || !drivingSceneRef.current) return;
    drivingSceneRef.current.setCameraMode(drivingViewport.cameraMode);
  }, [drivingViewport?.active, drivingViewport?.cameraMode]);

  useEffect(() => {
    if (!drivingViewport?.active || !drivingSceneRef.current) return;
    drivingSceneRef.current.setPaused(drivingViewport.paused);
  }, [drivingViewport?.active, drivingViewport?.paused]);

  // Rebuild procedural engine CAD scene when config architecture or key dimensions/induction change
  useEffect(() => {
    if (!engineViewport?.active || !engineViewport.config) return;
    engineSceneRef.current?.buildEngine(engineViewport.config);
    engineSceneRef.current?.setViewMode(engineViewport.viewMode);
    engineSceneRef.current?.setExplodedFactor(engineViewport.explodedFactor);
    engineSceneRef.current?.setSelectedSlot(engineViewport.selectedSlotId);
    engineSceneRef.current?.setIsolatedSlot(engineViewport.isolatedSlotId);
    engineSceneRef.current?.setConnectedHighlightSlots(engineViewport.connectedHighlightSlots);
    engineSceneRef.current?.setHiddenSlots(engineViewport.hiddenSlots);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    engineViewport?.active,
    engineViewport?.config?.architecture,
    engineViewport?.config?.block.materialId,
    engineViewport?.config?.block.boreM,
    engineViewport?.config?.block.lengthM,
    engineViewport?.config?.crankshaft.strokeM,
    engineViewport?.config?.crankshaft.flywheelRadiusM,
    engineViewport?.config?.connectingRod.lengthM,
    engineViewport?.config?.piston.materialId,
    engineViewport?.config?.induction.type,
    engineViewport?.config?.installedSubsystems['engine.pistons'],
    engineViewport?.config?.installedSubsystems['engine.forced_induction'],
  ]);

  useEffect(() => {
    if (!engineViewport?.active) return;
    engineSceneRef.current?.setViewMode(engineViewport.viewMode);
  }, [engineViewport?.active, engineViewport?.viewMode]);

  useEffect(() => {
    if (!engineViewport?.active) return;
    engineSceneRef.current?.setExplodedFactor(engineViewport.explodedFactor);
  }, [engineViewport?.active, engineViewport?.explodedFactor]);

  useEffect(() => {
    if (!engineViewport?.active) return;
    engineSceneRef.current?.setSelectedSlot(engineViewport.selectedSlotId);
  }, [engineViewport?.active, engineViewport?.selectedSlotId]);

  useEffect(() => {
    if (!engineViewport?.active) return;
    engineSceneRef.current?.setIsolatedSlot(engineViewport.isolatedSlotId);
  }, [engineViewport?.active, engineViewport?.isolatedSlotId]);

  useEffect(() => {
    if (!engineViewport?.active) return;
    engineSceneRef.current?.setConnectedHighlightSlots(engineViewport.connectedHighlightSlots);
  }, [engineViewport?.active, engineViewport?.connectedHighlightSlots]);

  useEffect(() => {
    if (!engineViewport?.active) return;
    engineSceneRef.current?.setHiddenSlots(engineViewport.hiddenSlots);
  }, [engineViewport?.active, engineViewport?.hiddenSlots]);

  useEffect(() => {
    if (engineViewport?.active && engineViewport.resetSignal > 0) {
      engineSceneRef.current?.resetCamera();
    }
  }, [engineViewport?.active, engineViewport?.resetSignal]);

  // Update vehicle geometry when vehicle selection changes
  useEffect(() => {
    sceneRef.current?.setVehicle(vehicle, finish);
    sceneRef.current?.applyVehicleConfiguration(vehicleConfig);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vehicle.id]);

  // Update live PBR materials (paint color, finish, clearcoat, rim finish, caliper finish) without rebuilding geometry
  useEffect(() => {
    sceneRef.current?.applyVehicleConfiguration(vehicleConfig);
  }, [
    vehicleConfig.paintColor,
    vehicleConfig.paintFinish,
    vehicleConfig.clearcoat,
    vehicleConfig.wheelConfiguration.rimFinish,
    vehicleConfig.mechanicalConfiguration.caliperFinish,
  ]);

  // Smooth camera transition when switching between Menu and Garage or camera preset
  useEffect(() => {
    sceneRef.current?.setMode(mode, cameraPreset);
  }, [mode, cameraPreset]);

  // Reset camera when requested
  useEffect(() => {
    if (resetSignal > 0) {
      sceneRef.current?.resetCamera();
    }
  }, [resetSignal]);

  // Pause render loop on non-showroom screens
  useEffect(() => {
    lifecycleRef.current?.setPaused(paused);
  }, [paused]);

  // Sync tab-visibility pause behavior
  useEffect(() => {
    lifecycleRef.current?.setPauseWhenHidden(pauseWhenHidden);
  }, [pauseWhenHidden]);

  // Sync mouse orbit sensitivity
  useEffect(() => {
    sceneRef.current?.setOrbitSpeed(orbitSpeed);
  }, [orbitSpeed]);

  // Dynamic graphics settings update without engine rebuild
  useEffect(() => {
    sceneRef.current?.applyGraphicsSettings(graphics);
    if (drivingViewport?.active) {
      drivingSceneRef.current?.applyGraphicsSettings(graphics);
    }
    lifecycleRef.current?.setFrameRateLimit(graphics.frameRateLimit);
  }, [
    drivingViewport?.active,
    graphics.resolutionScale,
    graphics.overallQuality,
    graphics.shadowQuality,
    graphics.textureQuality,
    graphics.anisotropicFiltering,
    graphics.reflectionQuality,
    graphics.ambientOcclusion,
    graphics.frameRateLimit,
  ]);

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#101214]">
      {/* Fallback architectural showroom image beneath canvas so there is never an empty void */}
      <img
        src={SHOWROOM_FALLBACK_IMAGE}
        alt="Industrial automotive showroom studio"
        referrerPolicy="no-referrer"
        className="absolute inset-0 h-full w-full object-cover opacity-35"
      />
      <canvas
        ref={canvasRef}
        aria-label="KINETRAXIS 3D vehicle showroom viewport"
        className={`relative block h-full w-full touch-none transition-opacity duration-500 ${
          fallbackActive ? 'opacity-0' : 'opacity-100'
        }`}
      />
      {fallbackActive && statusError && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#101214]/75 p-8">
          <div className="max-w-md border border-[var(--kx-border-default)] bg-[var(--kx-bg-panel)] p-6">
            <p className="kx-label text-[var(--kx-status-warn)]">Renderer Notice</p>
            <h2 className="kx-heading-md mt-2">3D Viewport Unavailable</h2>
            <p className="mt-2 text-sm text-[var(--kx-text-secondary)]">{statusError}</p>
            <p className="mt-3 text-xs text-[var(--kx-text-muted)]">
              Interface navigation remains available. Try switching the graphics backend to WebGL2 in Settings.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
