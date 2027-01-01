import { useCallback, useEffect, useRef, useState } from 'react';
import { getEngineArchitecture } from '../../engine/architecture/engineArchitectures';
import { buildDefaultEngineConfig } from '../../engine/library/EngineLibraryTypes';
import {
  compileWorkshopDrivetrainProfile,
  compileWorkshopEngineProfile,
} from '../../engine/performance/EnginePerformanceBridge';
import { createKx01VehicleConfig } from '../../simulation/vehicle/VehicleConfig';
import type { SimulationSnapshot } from '../../simulation/snapshots/SimulationSnapshot';
import type { VehicleConfig } from '../../simulation/vehicle/VehicleTypes';
import type { GearIndex } from '../../simulation/core/SimulationTypes';
import type {
  AudioSettings,
  DashboardSettings,
  DrivingControlSettings,
  GraphicsSettings,
  QualityTier,
  SpeedUnit,
} from '../../data/settings';
import {
  DRIVING_CAMERA_LABELS,
  DRIVING_CAMERA_MODES,
  type DrivingCameraMode,
} from '../../rendering/driving/DrivingCameraController';
import { DrivingInputController } from '../../rendering/driving/DrivingInputController';
import {
  DrivingWorkerSession,
  type DrivingSessionState,
} from '../../rendering/driving/DrivingWorkerSession';
import {
  OdometerTracker,
  type OdometerSnapshotState,
} from '../../rendering/driving/OdometerTracker';
import type { DrivingScene } from '../../rendering/driving/DrivingScene';
import { audioManager } from '../../audio/AudioManager';
import {
  LongitudinalDiagnosticsRecorder,
  type LongitudinalAnomalyCounters,
} from '../../simulation/diagnostics/LongitudinalDiagnostics';
import { DrivingHUD } from './DrivingHUD';
import { WorldMapOverlay } from './WorldMapOverlay';
import { computeIsoHeadingRad } from '../../rendering/driving/CoordinateMapping';
import {
  formatGearLabel,
  type DiagnosticCaptureMeta,
  type MotionDiagnosticSnapshot,
  type MotionHistoryPoint,
} from './DevMotionDiagnosticOverlay';

interface DrivingScreenProps {
  cameraMode: DrivingCameraMode;
  drivingControls: DrivingControlSettings;
  audioSettings: AudioSettings;
  dashboardSettings: DashboardSettings;
  speedUnit: SpeedUnit;
  graphicsSettings?: GraphicsSettings;
  onUpdateGraphicsQuality?: (tier: QualityTier) => void;
  onUpdateDrivingControls: (patch: Partial<DrivingControlSettings>) => void;
  onUpdateAudioSettings: (patch: Partial<AudioSettings>) => void;
  onUpdateDashboardSettings: (patch: Partial<DashboardSettings>) => void;
  onChangeSpeedUnit: (unit: SpeedUnit) => void;
  onChangeCameraMode: (mode: DrivingCameraMode) => void;
  onBindSceneRef: React.MutableRefObject<DrivingScene | null>;
  onBindGamepadPollRef: React.MutableRefObject<(() => void) | null>;
  onVehicleConfigReady: (config: VehicleConfig) => void;
  onPausedChange: (paused: boolean) => void;
  onExit: () => void;
}

function detectTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(pointer: coarse)').matches === true ||
    navigator.maxTouchPoints > 0 ||
    window.innerWidth <= 960
  );
}

/**
 * Full-viewport KXPG-01 driving screen.
 * Owns the single DrivingWorkerSession, DrivingInputController, and OdometerTracker.
 * Forwards snapshots directly to Babylon.js DrivingScene with zero per-tick React churn
 * and throttles UI telemetry/instrument updates (~20 Hz).
 */
export function DrivingScreen({
  cameraMode,
  drivingControls,
  audioSettings,
  dashboardSettings,
  speedUnit,
  graphicsSettings,
  onUpdateGraphicsQuality,
  onUpdateDrivingControls,
  onUpdateAudioSettings,
  onUpdateDashboardSettings,
  onChangeSpeedUnit,
  onChangeCameraMode,
  onBindSceneRef,
  onBindGamepadPollRef,
  onVehicleConfigReady,
  onPausedChange,
  onExit,
}: DrivingScreenProps) {
  const [sessionAttempt, setSessionAttempt] = useState(0);
  const [pauseMenuOpen, setPauseMenuOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() =>
    typeof document !== 'undefined' ? Boolean(document.fullscreenElement) : false,
  );
  const [hudSnapshot, setHudSnapshot] = useState<SimulationSnapshot | null>(null);
  const [audioUnlocked, setAudioUnlocked] = useState<boolean>(() => audioManager.isUnlocked());
  const [odometerState, setOdometerState] = useState<OdometerSnapshotState>({
    totalDistanceM: 0,
    tripAM: 0,
    tripBM: 0,
  });
  const [renderFps, setRenderFps] = useState(0);
  const [rejectedSnapshots, setRejectedSnapshots] = useState(0);
  const [devDiagOpen, setDevDiagOpen] = useState(false);
  const [motionDiag, setMotionDiag] = useState<MotionDiagnosticSnapshot>({
    cameraPositionErrorM: 0,
    cameraTargetErrorM: 0,
    cameraMode: 'chase',
    cameraPosition: { x: 0, y: 2.15, z: -6.4 },
    cameraTarget: { x: 0, y: 0.58, z: 4.5 },
    interpolationAlpha: 1,
    bufferedSnapshots: 0,
    rejectedSnapshots: 0,
    renderForwardSpeedMS: 0,
    renderPosX: 0,
    renderPosition: { x: 0, y: 0, z: 0 },
    renderOrientation: { x: 0, y: 0, z: 0, w: 1 },
    renderTick: 0,
    renderSimTimeS: 0,
  });
  const [devAnomalies, setDevAnomalies] = useState<LongitudinalAnomalyCounters>({
    velocitySignReversals: 0,
    accelSignReversals: 0,
    alternatingForceOscillations: 0,
    wheelSpeedDiscontinuities: 0,
    rpmDiscontinuities: 0,
    snapshotTickRollbacks: 0,
    snapshotTimeRegressions: 0,
    chassisPositionJumps: 0,
    highSpeedForceSpikes: 0,
    highSpeedAccelReversals: 0,
    highSpeedSlipSpikes: 0,
  });
  const [motionHistory, setMotionHistory] = useState<MotionHistoryPoint[]>([]);
  const [captureMeta, setCaptureMeta] = useState<DiagnosticCaptureMeta>({
    status: 'IDLE',
    scenario: 'progressive-accel',
    startedAt: null,
    stoppedAt: null,
    intervalMs: 50,
  });
  const devDiagOpenRef = useRef(false);
  devDiagOpenRef.current = devDiagOpen;
  const captureMetaRef = useRef<DiagnosticCaptureMeta>(captureMeta);
  captureMetaRef.current = captureMeta;
  const motionHistoryRef = useRef<MotionHistoryPoint[]>([]);
  const devDiagRecorderRef = useRef<LongitudinalDiagnosticsRecorder | null>(null);
  const [redlineRpm, setRedlineRpm] = useState(7200);
  const [idleRpm, setIdleRpm] = useState(850);
  const [renderForwardSpeedMS, setRenderForwardSpeedMS] = useState<number | null>(null);
  const [isAutoTouch, setIsAutoTouch] = useState<boolean>(() => detectTouchDevice());
  const [sessionState, setSessionState] = useState<DrivingSessionState>({
    phase: 'connecting',
    workerStatus: 'IDLE',
    transportMode: 'transferable',
    crossOriginIsolated: false,
    sharedArrayBufferSupported: false,
    fixedHz: 120,
    maxForwardGear: 6,
    currentGear: 0,
    snapshotCount: 0,
    lastSnapshotAtMs: 0,
    staleSnapshot: false,
    error: null,
    lastDiagnostics: null,
  });

  const sessionRef = useRef<DrivingWorkerSession | null>(null);
  const inputRef = useRef<DrivingInputController | null>(null);
  const odometerRef = useRef<OdometerTracker | null>(null);
  const latestSnapshotRef = useRef<SimulationSnapshot | null>(null);
  const cameraModeRef = useRef(cameraMode);
  cameraModeRef.current = cameraMode;
  const pauseMenuOpenRef = useRef(pauseMenuOpen);
  pauseMenuOpenRef.current = pauseMenuOpen;
  const steeringProfileRef = useRef({
    steeringCurve: drivingControls.steeringCurve,
    steeringSensitivity: drivingControls.steeringSensitivity,
    steeringMaxAngleDeg: drivingControls.steeringMaxAngleDeg,
    speedSensitiveSteering: drivingControls.speedSensitiveSteering,
    steeringAssist: drivingControls.steeringAssist,
  });
  steeringProfileRef.current = {
    steeringCurve: drivingControls.steeringCurve,
    steeringSensitivity: drivingControls.steeringSensitivity,
    steeringMaxAngleDeg: drivingControls.steeringMaxAngleDeg,
    speedSensitiveSteering: drivingControls.speedSensitiveSteering,
    steeringAssist: drivingControls.steeringAssist,
  };

  // Keep auto touch-detection updated on viewport/orientation changes
  useEffect(() => {
    const update = () => setIsAutoTouch(detectTouchDevice());
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    };
  }, []);

  // Push steering profile updates live into the single input controller
  useEffect(() => {
    inputRef.current?.setSteeringProfile({
      steeringCurve: drivingControls.steeringCurve,
      steeringSensitivity: drivingControls.steeringSensitivity,
      steeringMaxAngleDeg: drivingControls.steeringMaxAngleDeg,
      speedSensitiveSteering: drivingControls.speedSensitiveSteering,
      steeringAssist: drivingControls.steeringAssist,
    });
  }, [
    drivingControls.steeringCurve,
    drivingControls.steeringSensitivity,
    drivingControls.steeringMaxAngleDeg,
    drivingControls.speedSensitiveSteering,
    drivingControls.steeringAssist,
  ]);

  // Sync persisted audio mix settings into AudioManager immediately
  useEffect(() => {
    audioManager.setSettings({
      masterVolume: audioSettings.masterVolume,
      engineVolume: audioSettings.engineVolume,
      effectsVolume: audioSettings.effectsVolume,
      muted: audioSettings.muted,
    });
  }, [
    audioSettings.masterVolume,
    audioSettings.engineVolume,
    audioSettings.effectsVolume,
    audioSettings.muted,
  ]);

  const handleUnlockAudio = useCallback(() => {
    void audioManager.unlock().then((ok) => {
      setAudioUnlocked(ok || audioManager.isUnlocked());
    });
  }, []);

  const handleToggleAudioMute = useCallback(() => {
    if (!audioManager.isUnlocked()) {
      void audioManager.unlock().then((ok) => {
        setAudioUnlocked(ok || audioManager.isUnlocked());
      });
      if (audioSettings.muted) {
        onUpdateAudioSettings({ muted: false });
      }
      return;
    }
    onUpdateAudioSettings({ muted: !audioSettings.muted });
  }, [audioSettings.muted, onUpdateAudioSettings]);

  const handleTogglePause = useCallback(() => {
    const session = sessionRef.current;
    if (!session) return;
    const phase = session.getState().phase;
    if (phase === 'running') {
      inputRef.current?.setActive(false);
      session.pause();
      audioManager.setPaused(true);
      onPausedChange(true);
      setPauseMenuOpen(true);
    } else if (phase === 'paused') {
      setPauseMenuOpen(false);
      onPausedChange(false);
      audioManager.setPaused(false);
      session.resume();
      inputRef.current?.setActive(true);
    }
  }, [onPausedChange]);

  const handleResumeFromMenu = useCallback(() => {
    const session = sessionRef.current;
    setPauseMenuOpen(false);
    onPausedChange(false);
    audioManager.setPaused(false);
    if (session && session.getState().phase === 'paused') {
      session.resume();
    }
    inputRef.current?.setActive(true);
  }, [onPausedChange]);

  const handleReset = useCallback(() => {
    inputRef.current?.releaseAll();
    odometerRef.current?.notifyVehicleReset();
    audioManager.notifyReset();
    audioManager.setPaused(false);
    onBindSceneRef.current?.resetInterpolation();
    sessionRef.current?.reset();
    setPauseMenuOpen(false);
    onPausedChange(false);
    inputRef.current?.setActive(true);
  }, [onBindSceneRef, onPausedChange]);

  const handleStartEngine = useCallback(() => {
    handleUnlockAudio();
    audioManager.triggerEngineRestart();
    sessionRef.current?.startEngine();
  }, [handleUnlockAudio]);

  const handleToggleIgnition = useCallback(() => {
    const currentlyOn = hudSnapshot?.telemetry?.ignitionOn ?? true;
    sessionRef.current?.setIgnition(!currentlyOn);
  }, [hudSnapshot?.telemetry?.ignitionOn]);

  const handleShutdownEngine = useCallback(() => {
    sessionRef.current?.shutdownEngine();
  }, []);

  const handleRefuel = useCallback(() => {
    sessionRef.current?.refuel();
  }, []);

  const handleToggleFullscreen = useCallback(() => {
    if (typeof document === 'undefined') return;
    if (document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => {
        // Ignore browser fullscreen rejection
      });
    } else {
      void document.documentElement.requestFullscreen?.().catch(() => {
        // Ignore browser fullscreen rejection (e.g. iframe policy)
      });
    }
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, []);

  const handleResetTripA = useCallback(() => {
    odometerRef.current?.resetTripA();
    if (odometerRef.current) setOdometerState(odometerRef.current.getState());
  }, []);

  const handleResetTripB = useCallback(() => {
    odometerRef.current?.resetTripB();
    if (odometerRef.current) setOdometerState(odometerRef.current.getState());
  }, []);

  const handleCycleCamera = useCallback(() => {
    const idx = DRIVING_CAMERA_MODES.indexOf(cameraModeRef.current);
    const next = DRIVING_CAMERA_MODES[(idx + 1) % DRIVING_CAMERA_MODES.length];
    onChangeCameraMode(next);
  }, [onChangeCameraMode]);

  const handleExit = useCallback(() => {
    inputRef.current?.releaseAll();
    odometerRef.current?.flush();
    audioManager.detachDrivingSession();
    onPausedChange(false);
    onExit();
  }, [onPausedChange, onExit]);

  // Spawn worker session + unified input controller + odometer tracker exactly once per attempt
  useEffect(() => {
    const vehicleConfig = createKx01VehicleConfig();
    onVehicleConfigReady(vehicleConfig);

    const arch = getEngineArchitecture('I4');
    const engineConfig = buildDefaultEngineConfig(arch);
    const { profile: engineProfile } = compileWorkshopEngineProfile(engineConfig, arch, {
      id: 'kx01_stock_i4',
      name: 'KX-01 Stock I4',
    });
    const drivetrainProfile = compileWorkshopDrivetrainProfile(engineConfig, engineProfile);
    setRedlineRpm(engineProfile.redlineRpm);
    setIdleRpm(engineProfile.idleRpm);

    // Attach AudioManager once per session using real Phase 1 EngineRuntimeProfile
    audioManager.attachDrivingSession(engineProfile);
    setAudioUnlocked(audioManager.isUnlocked());

    const odometer = new OdometerTracker({ vehicleId: vehicleConfig.id });
    odometerRef.current = odometer;
    setOdometerState(odometer.getState());

    latestSnapshotRef.current = null;
    setHudSnapshot(null);
    setPauseMenuOpen(false);
    onPausedChange(false);

    const session = new DrivingWorkerSession({
      engineProfile,
      drivetrainProfile,
      vehicleConfig,
      initialGear: 0,
      simulationConfig: {
        fixedHz: 120,
        snapshotEveryTicks: 2,
      },
      onStateChange: (next) => {
        setSessionState(next);
        audioManager.setPaused(next.phase !== 'running');
        if (next.phase === 'error' || next.phase === 'paused' || next.phase === 'stopped') {
          inputRef.current?.setActive(false);
        } else if (next.phase === 'running' && !pauseMenuOpenRef.current) {
          inputRef.current?.setActive(true);
        }
      },
      onSnapshot: (snap, receivedAtMs) => {
        latestSnapshotRef.current = snap;
        const speedMS =
          snap.vehicle?.diagnostics.forwardSpeedMS ?? snap.estimatedLongitudinalSpeedMS ?? 0;
        inputRef.current?.updateVehicleSpeed(speedMS);
        odometer.ingestSnapshot(snap, pauseMenuOpenRef.current);
        audioManager.updateFromSnapshot(snap);
        onBindSceneRef.current?.onSnapshot(snap, receivedAtMs);
      },
    });

    const input = new DrivingInputController(
      session,
      {
        onShiftUp: () => session.shiftUp(),
        onShiftDown: () => session.shiftDown(),
        onSelectNeutral: () => session.selectGear(0),
        onSelectReverse: () => session.selectGear(-1),
        onReset: () => {
          input.releaseAll();
          odometer.notifyVehicleReset();
          audioManager.notifyReset();
          audioManager.setPaused(false);
          onBindSceneRef.current?.resetInterpolation();
          session.reset();
          setPauseMenuOpen(false);
          onPausedChange(false);
          input.setActive(true);
        },
        onStartEngine: () => {
          handleUnlockAudio();
          audioManager.triggerEngineRestart();
          session.startEngine();
        },
        onRestartEngine: () => {
          handleUnlockAudio();
          audioManager.triggerEngineRestart();
          session.startEngine();
        },
        onToggleIgnition: () => {
          const ignOn = latestSnapshotRef.current?.telemetry?.ignitionOn ?? true;
          session.setIgnition(!ignOn);
        },
        onShutdownEngine: () => {
          session.shutdownEngine();
        },
        onTogglePause: () => handleTogglePause(),
        onTogglePauseMenu: () => handleTogglePause(),
        onCycleCamera: () => handleCycleCamera(),
      },
      {
        steeringCurve: steeringProfileRef.current.steeringCurve,
        steeringSensitivity: steeringProfileRef.current.steeringSensitivity,
        steeringMaxAngleDeg: steeringProfileRef.current.steeringMaxAngleDeg,
        speedSensitiveSteering: steeringProfileRef.current.speedSensitiveSteering,
        steeringAssist: steeringProfileRef.current.steeringAssist,
      },
    );

    sessionRef.current = session;
    inputRef.current = input;
    onBindGamepadPollRef.current = () => input.pollGamepad();

    const onKeyDown = (e: KeyboardEvent) => {
      input.handleKeyDown({
        code: e.code,
        key: e.key,
        repeat: e.repeat,
        target: e.target as HTMLElement | null,
        preventDefault: () => e.preventDefault(),
      });
    };
    const onKeyUp = (e: KeyboardEvent) => {
      input.handleKeyUp({
        code: e.code,
        key: e.key,
        repeat: e.repeat,
        target: e.target as HTMLElement | null,
        preventDefault: () => e.preventDefault(),
      });
    };
    const onWindowBlur = () => input.releaseAll();
    const onVisibilityChange = () => {
      if (document.hidden) input.releaseAll();
      audioManager.setTabHidden(document.hidden);
    };
    const onOrientationChange = () => input.releaseAllTouch();
    const onFirstUserGesture = () => {
      if (audioManager.isUnlocked()) return;
      void audioManager.unlock().then((ok) => {
        if (ok) setAudioUnlocked(true);
      });
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onWindowBlur);
    window.addEventListener('orientationchange', onOrientationChange);
    window.addEventListener('pointerdown', onFirstUserGesture, { passive: true });
    window.addEventListener('keydown', onFirstUserGesture, { passive: true });
    document.addEventListener('visibilitychange', onVisibilityChange);

    session.start();

    let lastTickTime = performance.now();
    let frameCounter = 0;
    let rafId = 0;
    const countFrames = () => {
      frameCounter += 1;
      rafId = requestAnimationFrame(countFrames);
    };
    rafId = requestAnimationFrame(countFrames);

    // Throttled ~20 Hz UI telemetry refresh
    const hudTimer = window.setInterval(() => {
      const now = performance.now();
      const elapsedS = Math.max(0.05, (now - lastTickTime) / 1000);
      lastTickTime = now;
      setRenderFps(frameCounter / elapsedS);
      frameCounter = 0;

      session.checkStaleness(now);
      if (latestSnapshotRef.current) {
        setHudSnapshot(latestSnapshotRef.current);
      }
      setOdometerState(odometer.getState());
      setAudioUnlocked(audioManager.isUnlocked());
      if (onBindSceneRef.current) {
        setRejectedSnapshots(onBindSceneRef.current.getRejectedSnapshotCount());
        const liveDiag = onBindSceneRef.current.getMotionDiagnostics();
        if (Number.isFinite(liveDiag.renderForwardSpeedMS)) {
          setRenderForwardSpeedMS(liveDiag.renderForwardSpeedMS);
        }
        if (import.meta.env.DEV && devDiagOpenRef.current) {
          const diag = liveDiag;
          setMotionDiag(diag);
          const snap = latestSnapshotRef.current;
          if (snap?.vehicle && captureMetaRef.current.status === 'RECORDING') {
            if (!devDiagRecorderRef.current) {
              devDiagRecorderRef.current = new LongitudinalDiagnosticsRecorder({ capacity: 3600 });
            }
            const lastH = motionHistoryRef.current[motionHistoryRef.current.length - 1];
            if (!lastH || lastH.snapshotTick !== snap.tick) {
              devDiagRecorderRef.current.recordSnapshot(snap);
              setDevAnomalies(devDiagRecorderRef.current.getReport().anomalies);
              const driven = snap.vehicle.wheels.filter((w) => w.isDriven);
              const next =
                motionHistoryRef.current.length >= 3600
                  ? motionHistoryRef.current.slice(-3599)
                  : motionHistoryRef.current.slice();
              next.push({
                snapshotTick: snap.tick,
                simTimeS: snap.simTimeS,
                renderSimTimeS: diag.renderSimTimeS,
                speedMS: snap.vehicle.diagnostics.forwardSpeedMS,
                renderSpeedMS: diag.renderForwardSpeedMS,
                longitudinalAccelMS2: snap.vehicle.diagnostics.longitudinalAccelMS2,
                totalTyreForceN: snap.totalTractiveForceN,
                engineRpm: snap.engineRpm,
                engineStatus: snap.engineStatus,
                transmissionGear: snap.selectedGear,
                transmissionGearLabel: formatGearLabel(snap.selectedGear),
                throttle: snap.throttle,
                brake: snap.brake,
                clutch: snap.clutch,
                engineTorqueNm: snap.engineTorqueNm,
                clutchTorqueNm: snap.clutchTransmittedTorqueNm,
                drivenWheelOmegaRadS: driven.map((w) => w.angularVelocityRadS),
                drivenWheelSlipRatio: driven.map((w) => w.slipRatio),
                physicsPosition: { ...snap.vehicle.positionWorldM },
                renderPosition: { ...diag.renderPosition },
                physicsOrientation: { ...snap.vehicle.orientation },
                renderOrientation: { ...diag.renderOrientation },
                cameraPosition: { ...diag.cameraPosition },
                cameraTarget: { ...diag.cameraTarget },
                cameraMode: diag.cameraMode,
              });
              motionHistoryRef.current = next;
              setMotionHistory(next);
            }
          }
        }
      }
    }, 50);

    return () => {
      window.clearInterval(hudTimer);
      cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('orientationchange', onOrientationChange);
      window.removeEventListener('pointerdown', onFirstUserGesture);
      window.removeEventListener('keydown', onFirstUserGesture);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      onBindGamepadPollRef.current = null;
      odometer.flush();
      odometerRef.current = null;
      audioManager.detachDrivingSession();
      input.dispose();
      session.dispose();
      sessionRef.current = null;
      inputRef.current = null;
    };
  }, [
    sessionAttempt,
    handleCycleCamera,
    handleTogglePause,
    handleUnlockAudio,
    onBindGamepadPollRef,
    onBindSceneRef,
    onPausedChange,
    onVehicleConfigReady,
  ]);

  const touchVisible =
    drivingControls.touchControls === 'always' ||
    (drivingControls.touchControls === 'auto' && isAutoTouch);

  const controlsInteractive = sessionState.phase === 'running' && !pauseMenuOpen;

  const showError = sessionState.phase === 'error' && sessionState.error;
  const showInitializing =
    sessionState.phase === 'connecting' || sessionState.phase === 'initializing';

  return (
    <>
      <DrivingHUD
        sessionState={sessionState}
        snapshot={hudSnapshot}
        renderForwardSpeedMS={renderForwardSpeedMS}
        redlineRpm={redlineRpm}
        idleRpm={idleRpm}
        odometer={odometerState}
        speedUnit={speedUnit}
        drivingControls={drivingControls}
        audioSettings={audioSettings}
        dashboardSettings={dashboardSettings}
        audioUnlocked={audioUnlocked}
        touchVisible={touchVisible && !showError && !showInitializing}
        controlsInteractive={controlsInteractive}
        cameraMode={cameraMode}
        renderFps={renderFps}
        rejectedSnapshots={rejectedSnapshots}
        devDiagOpen={devDiagOpen}
        motionDiag={motionDiag}
        devAnomalies={devAnomalies}
        motionHistory={motionHistory}
        captureMeta={captureMeta}
        onStartDevDiagRecording={
          import.meta.env.DEV
            ? () => {
                motionHistoryRef.current = [];
                setMotionHistory([]);
                devDiagRecorderRef.current?.reset();
                setDevAnomalies({
                  velocitySignReversals: 0,
                  accelSignReversals: 0,
                  alternatingForceOscillations: 0,
                  wheelSpeedDiscontinuities: 0,
                  rpmDiscontinuities: 0,
                  snapshotTickRollbacks: 0,
                  snapshotTimeRegressions: 0,
                  chassisPositionJumps: 0,
                  highSpeedForceSpikes: 0,
                  highSpeedAccelReversals: 0,
                  highSpeedSlipSpikes: 0,
                });
                setCaptureMeta((prev) => ({
                  ...prev,
                  status: 'RECORDING',
                  startedAt: new Date().toISOString(),
                  stoppedAt: null,
                }));
              }
            : undefined
        }
        onStopDevDiagRecording={
          import.meta.env.DEV
            ? () => {
                setCaptureMeta((prev) => ({
                  ...prev,
                  status: 'STOPPED',
                  stoppedAt: new Date().toISOString(),
                }));
              }
            : undefined
        }
        onChangeDevDiagScenario={
          import.meta.env.DEV
            ? (scenario: string) => {
                setCaptureMeta((prev) => ({ ...prev, scenario }));
              }
            : undefined
        }
        onClearDevDiag={
          import.meta.env.DEV
            ? () => {
                motionHistoryRef.current = [];
                setMotionHistory([]);
                devDiagRecorderRef.current?.reset();
                setDevAnomalies({
                  velocitySignReversals: 0,
                  accelSignReversals: 0,
                  alternatingForceOscillations: 0,
                  wheelSpeedDiscontinuities: 0,
                  rpmDiscontinuities: 0,
                  snapshotTickRollbacks: 0,
                  snapshotTimeRegressions: 0,
                  chassisPositionJumps: 0,
                  highSpeedForceSpikes: 0,
                  highSpeedAccelReversals: 0,
                  highSpeedSlipSpikes: 0,
                });
                setCaptureMeta((prev) => ({
                  ...prev,
                  status: 'IDLE',
                  startedAt: null,
                  stoppedAt: null,
                }));
              }
            : undefined
        }
        onToggleDevDiag={
          import.meta.env.DEV
            ? () => {
                setDevDiagOpen((prev) => !prev);
              }
            : undefined
        }
        onUpdateDrivingControls={onUpdateDrivingControls}
        onUpdateAudioSettings={onUpdateAudioSettings}
        onUpdateDashboardSettings={onUpdateDashboardSettings}
        onChangeSpeedUnit={onChangeSpeedUnit}
        onToggleAudioMute={handleToggleAudioMute}
        onUnlockAudio={handleUnlockAudio}
        onResetTripA={handleResetTripA}
        onResetTripB={handleResetTripB}
        onTogglePause={handleTogglePause}
        onReset={handleReset}
        onStartEngine={handleStartEngine}
        onCycleCamera={handleCycleCamera}
        onExit={handleExit}
        onSetSteering={(v) => inputRef.current?.setTouchSteering(v)}
        onSetThrottle={(v) => inputRef.current?.setTouchThrottle(v)}
        onSetBrake={(v) => inputRef.current?.setTouchBrake(v)}
        onSetHandbrake={(v) => inputRef.current?.setTouchHandbrake(v)}
        onSetClutch={(v) => inputRef.current?.setTouchClutch(v)}
        onSelectGear={(g: GearIndex) => inputRef.current?.selectGear(g)}
        onShiftUp={() => inputRef.current?.shiftUp()}
        onShiftDown={() => inputRef.current?.shiftDown()}
        graphicsSettings={graphicsSettings}
        isFullscreen={isFullscreen}
        onUpdateGraphicsQuality={onUpdateGraphicsQuality}
        onToggleFullscreen={handleToggleFullscreen}
        onToggleIgnition={handleToggleIgnition}
        onShutdownEngine={handleShutdownEngine}
        onRefuel={handleRefuel}
      />

      {/* Compact open-world minimap & interactive route planner */}
      <WorldMapOverlay
        vehicleX={-(hudSnapshot?.vehicle?.positionWorldM.y ?? 0)}
        vehicleZ={hudSnapshot?.vehicle?.positionWorldM.x ?? 0}
        vehicleHeadingRad={
          hudSnapshot?.vehicle?.orientation
            ? computeIsoHeadingRad(hudSnapshot.vehicle.orientation)
            : 0
        }
        roadNetwork={onBindSceneRef.current?.getOpenWorldRoads() ?? undefined}
      />

      {/* Initializing overlay */}
      {showInitializing && (
        <div className="pointer-events-none fixed inset-0 z-30 flex items-center justify-center bg-[#101214]/45">
          <div className="border border-white/12 bg-[#121518]/90 px-6 py-4 text-center backdrop-blur-sm">
            <div className="text-[11px] uppercase tracking-[0.2em] text-amber-400">
              KXPG-01 Proving Ground
            </div>
            <div className="mt-1.5 text-sm text-zinc-200">
              Starting simulation worker...
            </div>
          </div>
        </div>
      )}

      {/* Pause Menu */}
      {pauseMenuOpen && !showError && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-[#0e1013]/72 p-5 backdrop-blur-[3px]"
          role="dialog"
          aria-modal="true"
          aria-label="Driving pause menu"
        >
          <div className="w-full max-w-xs border border-white/14 bg-gradient-to-b from-[#1a1d22] to-[#121417] p-6 shadow-2xl">
            <p className="text-[10px] uppercase tracking-[0.22em] text-amber-400">
              KXPG-01 · KX-01
            </p>
            <h2 className="mt-1 text-xl font-semibold tracking-wide text-white">Paused</h2>

            <div className="mt-5 flex flex-col gap-2">
              <button
                type="button"
                onClick={handleResumeFromMenu}
                className="w-full bg-amber-500 px-4 py-2.5 text-xs font-semibold uppercase tracking-[0.14em] text-[#101214] hover:bg-amber-400 transition-colors cursor-pointer"
              >
                Resume
              </button>
              <button
                type="button"
                onClick={handleReset}
                className="w-full border border-white/14 bg-white/5 px-4 py-2.5 text-xs uppercase tracking-[0.14em] text-zinc-100 hover:bg-white/10 transition-colors cursor-pointer"
              >
                Reset Vehicle
              </button>

              <div className="mt-2 border-t border-white/10 pt-3">
                <div className="mb-1.5 text-[10px] uppercase tracking-[0.16em] text-zinc-400">
                  Camera Mode
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {DRIVING_CAMERA_MODES.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => onChangeCameraMode(m)}
                      className={`border px-2 py-1.5 text-[10.5px] uppercase tracking-[0.1em] transition-colors cursor-pointer ${
                        cameraMode === m
                          ? 'border-amber-400/80 bg-amber-500/15 text-white'
                          : 'border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10'
                      }`}
                    >
                      {DRIVING_CAMERA_LABELS[m]}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                onClick={handleExit}
                className="mt-3 w-full border border-white/14 px-4 py-2.5 text-xs uppercase tracking-[0.14em] text-zinc-300 hover:border-red-400/50 hover:text-red-300 transition-colors cursor-pointer"
              >
                Exit to Menu
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Recoverable Error Modal */}
      {showError && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-[#0e1013]/80 p-5 backdrop-blur-sm"
          role="alertdialog"
          aria-modal="true"
          aria-label="Simulation error"
        >
          <div className="w-full max-w-sm border border-red-500/40 bg-[#15181c] p-6 shadow-2xl">
            <p className="text-[10px] uppercase tracking-[0.2em] text-red-400">
              Simulation Error · {sessionState.error?.code}
            </p>
            <h2 className="mt-1.5 text-base font-semibold text-white">
              Worker Runtime Unavailable
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-zinc-300">
              {sessionState.error?.message}
            </p>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setSessionAttempt((n) => n + 1)}
                className="border border-white/15 bg-white/5 px-3.5 py-2 text-xs uppercase tracking-[0.12em] text-white hover:bg-white/10 cursor-pointer"
              >
                Retry
              </button>
              <button
                type="button"
                onClick={handleExit}
                className="bg-amber-500 px-3.5 py-2 text-xs font-semibold uppercase tracking-[0.12em] text-[#101214] hover:bg-amber-400 cursor-pointer"
              >
                Exit to Menu
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
