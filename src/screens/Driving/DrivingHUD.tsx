import { useState } from 'react';
import {
  Camera,
  ChevronRight,
  Eye,
  EyeOff,
  LogOut,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  Settings2,
  SlidersHorizontal,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { SimulationSnapshot } from '../../simulation/snapshots/SimulationSnapshot';
import type { GearIndex } from '../../simulation/core/SimulationTypes';
import {
  DRIVING_CAMERA_LABELS,
  type DrivingCameraMode,
} from '../../rendering/driving/DrivingCameraController';
import type { DrivingSessionState } from '../../rendering/driving/DrivingWorkerSession';
import type { OdometerSnapshotState } from '../../rendering/driving/OdometerTracker';
import type {
  AudioSettings,
  DashboardSettings,
  DrivingControlSettings,
  GraphicsSettings,
  QualityTier,
  SpeedUnit,
} from '../../data/settings';
import { InstrumentCluster } from './InstrumentCluster';
import { DrivingControlSettingsPanel } from './DrivingControlSettings';
import { TouchDrivingControls } from './TouchDrivingControls';
import type { LongitudinalAnomalyCounters } from '../../simulation/diagnostics/LongitudinalDiagnostics';
import {
  DevMotionDiagnosticOverlay,
  type DiagnosticCaptureMeta,
  type MotionDiagnosticSnapshot,
  type MotionHistoryPoint,
} from './DevMotionDiagnosticOverlay';

interface DrivingHUDProps {
  sessionState: DrivingSessionState;
  snapshot: SimulationSnapshot | null;
  renderForwardSpeedMS?: number | null;
  redlineRpm: number;
  idleRpm: number;
  odometer: OdometerSnapshotState;
  speedUnit: SpeedUnit;
  drivingControls: DrivingControlSettings;
  audioSettings: AudioSettings;
  dashboardSettings: DashboardSettings;
  audioUnlocked: boolean;
  touchVisible: boolean;
  controlsInteractive: boolean;
  cameraMode: DrivingCameraMode;
  renderFps: number;
  rejectedSnapshots: number;
  devDiagOpen?: boolean;
  motionDiag?: MotionDiagnosticSnapshot;
  devAnomalies?: LongitudinalAnomalyCounters;
  motionHistory?: readonly MotionHistoryPoint[];
  captureMeta?: DiagnosticCaptureMeta;
  onStartDevDiagRecording?: () => void;
  onStopDevDiagRecording?: () => void;
  onChangeDevDiagScenario?: (scenario: string) => void;
  onClearDevDiag?: () => void;
  onToggleDevDiag?: () => void;
  onUpdateDrivingControls: (patch: Partial<DrivingControlSettings>) => void;
  onUpdateAudioSettings: (patch: Partial<AudioSettings>) => void;
  onUpdateDashboardSettings: (patch: Partial<DashboardSettings>) => void;
  onChangeSpeedUnit: (unit: SpeedUnit) => void;
  onToggleAudioMute: () => void;
  onUnlockAudio: () => void;
  onResetTripA: () => void;
  onResetTripB: () => void;
  onTogglePause: () => void;
  onReset: () => void;
  onStartEngine: () => void;
  onCycleCamera: () => void;
  onExit: () => void;
  onSetSteering: (value: number) => void;
  onSetThrottle: (value: number) => void;
  onSetBrake: (value: number) => void;
  onSetHandbrake: (value: number) => void;
  onSetClutch: (value: number) => void;
  onSelectGear: (gear: GearIndex) => void;
  onShiftUp: () => void;
  onShiftDown: () => void;
  graphicsSettings?: GraphicsSettings;
  isFullscreen?: boolean;
  onUpdateGraphicsQuality?: (tier: QualityTier) => void;
  onToggleFullscreen?: () => void;
  onToggleIgnition?: () => void;
  onShutdownEngine?: () => void;
  onRefuel?: () => void;
}

function radToDeg(rad: number): string {
  return ((rad * 180) / Math.PI).toFixed(1);
}

/**
 * Single responsive 100dvh safe-area flex layout for the driving HUD:
 *   Top row:    TFT InstrumentCluster (upper-left) | Utility + Audio Buttons (upper-right)
 *   Center row: Clear open driving viewport
 *   Bottom row: TouchDrivingControls (or compact desktop key legend)
 */
export function DrivingHUD({
  sessionState,
  snapshot,
  renderForwardSpeedMS = null,
  redlineRpm,
  idleRpm,
  odometer,
  speedUnit,
  drivingControls,
  audioSettings,
  dashboardSettings,
  audioUnlocked,
  touchVisible,
  controlsInteractive,
  cameraMode,
  renderFps,
  rejectedSnapshots,
  devDiagOpen = false,
  motionDiag,
  devAnomalies,
  motionHistory = [],
  captureMeta,
  onStartDevDiagRecording,
  onStopDevDiagRecording,
  onChangeDevDiagScenario,
  onClearDevDiag,
  onToggleDevDiag,
  onUpdateDrivingControls,
  onUpdateAudioSettings,
  onUpdateDashboardSettings,
  onChangeSpeedUnit,
  onToggleAudioMute,
  onUnlockAudio,
  onResetTripA,
  onResetTripB,
  onTogglePause,
  onReset,
  onStartEngine,
  onCycleCamera,
  onExit,
  onSetSteering,
  onSetThrottle,
  onSetBrake,
  onSetHandbrake,
  onSetClutch,
  onSelectGear,
  onShiftUp,
  onShiftDown,
  graphicsSettings,
  isFullscreen = false,
  onUpdateGraphicsQuality,
  onToggleFullscreen,
  onToggleIgnition,
  onShutdownEngine,
  onRefuel,
}: DrivingHUDProps) {
  const [telemetryOpen, setTelemetryOpen] = useState(false);
  const [controlsOpen, setControlsOpen] = useState(false);
  const [hudMinimal, setHudMinimal] = useState(false);

  const vehicle = snapshot?.vehicle ?? null;
  const speedMs = vehicle?.diagnostics.forwardSpeedMS ?? snapshot?.estimatedLongitudinalSpeedMS ?? 0;
  const rpm = snapshot?.engineRpm ?? 0;
  const audioEffectivelyOff = audioSettings.muted || audioSettings.masterVolume <= 0 || !audioUnlocked;
  const shiftRejection = snapshot?.lastShiftRejection ?? null;
  const starterFeedback = snapshot?.starterLastFeedback ?? null;

  return (
    <div
      className="pointer-events-none fixed inset-0 z-20 flex h-[100dvh] w-full flex-col justify-between overflow-hidden select-none"
      style={{
        paddingTop: 'max(0.5rem, env(safe-area-inset-top))',
        paddingRight: 'max(0.5rem, env(safe-area-inset-right))',
        paddingBottom: 'max(0.6rem, env(safe-area-inset-bottom))',
        paddingLeft: 'max(0.5rem, env(safe-area-inset-left))',
      }}
    >
      {/* Top Row: Performance TFT Instrument Cluster + Compact Utility & Audio Controls */}
      <div className="flex items-start justify-between gap-2 min-w-0">
        <InstrumentCluster
          sessionState={sessionState}
          snapshot={snapshot}
          renderForwardSpeedMS={renderForwardSpeedMS}
          redlineRpm={redlineRpm}
          idleRpm={idleRpm}
          maxForwardGear={sessionState.maxForwardGear}
          odometer={odometer}
          speedUnit={speedUnit}
          dashboardSettings={dashboardSettings}
          onResetTripA={onResetTripA}
          onResetTripB={onResetTripB}
          onStartEngine={onStartEngine}
        />

        <div className="pointer-events-auto grid grid-cols-3 sm:flex sm:flex-wrap sm:justify-end gap-1 shrink-0">
          <button
            type="button"
            onClick={() => {
              setHudMinimal((m) => !m);
              setControlsOpen(false);
              setTelemetryOpen(false);
            }}
            className={`flex h-11 w-11 sm:h-9 sm:w-auto sm:px-2 items-center justify-center gap-1 border text-[10px] uppercase tracking-[0.08em] transition-colors cursor-pointer backdrop-blur-md ${
              hudMinimal
                ? 'border-amber-400/75 bg-amber-500/18 text-amber-200'
                : 'border-white/14 bg-[#0b0d10]/88 text-zinc-200 hover:bg-white/12'
            }`}
            title={hudMinimal ? 'Show Full HUD' : 'Minimal HUD'}
            aria-label={hudMinimal ? 'Show full HUD' : 'Switch to minimal HUD'}
          >
            {hudMinimal ? <Eye className="h-4 w-4 sm:h-3.5 sm:w-3.5" /> : <EyeOff className="h-4 w-4 sm:h-3.5 sm:w-3.5" />}
          </button>

          {!hudMinimal && (
            <>
              <button
                type="button"
                onClick={onToggleAudioMute}
                className={`flex h-11 w-11 sm:h-9 sm:w-auto sm:px-2 items-center justify-center gap-1 border text-[10px] uppercase tracking-[0.08em] transition-colors cursor-pointer backdrop-blur-md ${
                  audioSettings.muted
                    ? 'border-red-400/55 bg-[#121518]/88 text-red-300'
                    : !audioUnlocked
                      ? 'border-amber-400/70 bg-amber-500/18 text-amber-200'
                      : 'border-white/14 bg-[#0b0d10]/88 text-emerald-300 hover:bg-white/12'
                }`}
                title={
                  audioSettings.muted
                    ? 'Unmute Audio'
                    : !audioUnlocked
                      ? 'Enable Audio'
                      : 'Mute Audio'
                }
                aria-label={
                  audioSettings.muted
                    ? 'Unmute audio'
                    : !audioUnlocked
                      ? 'Enable audio'
                      : 'Mute audio'
                }
              >
                {audioSettings.muted ? (
                  <VolumeX className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                ) : (
                  <Volume2 className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                )}
                <span className="hidden xl:inline">
                  {audioSettings.muted ? 'Muted' : audioEffectivelyOff ? 'Enable Audio' : 'Sound'}
                </span>
              </button>

              <button
                type="button"
                onClick={onTogglePause}
                className="flex h-11 w-11 sm:h-9 sm:w-auto sm:px-2.5 items-center justify-center gap-1 border border-white/14 bg-[#0b0d10]/88 text-[10px] uppercase tracking-[0.1em] text-zinc-200 hover:bg-white/12 transition-colors cursor-pointer backdrop-blur-md"
                title="Pause / Resume (P)"
                aria-label={sessionState.phase === 'paused' ? 'Resume simulation' : 'Pause simulation'}
              >
                {sessionState.phase === 'paused' ? (
                  <Play className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                ) : (
                  <Pause className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                )}
                <span className="hidden md:inline">
                  {sessionState.phase === 'paused' ? 'Resume' : 'Pause'}
                </span>
              </button>

              <button
                type="button"
                onClick={onReset}
                className="flex h-11 w-11 sm:h-9 sm:w-auto sm:px-2.5 items-center justify-center gap-1 border border-white/14 bg-[#0b0d10]/88 text-[10px] uppercase tracking-[0.1em] text-zinc-200 hover:bg-white/12 transition-colors cursor-pointer backdrop-blur-md"
                title="Reset Vehicle (R)"
                aria-label="Reset vehicle"
              >
                <RotateCcw className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                <span className="hidden md:inline">Reset</span>
              </button>

              <button
                type="button"
                onClick={onCycleCamera}
                className="flex h-11 w-11 sm:h-9 sm:w-auto sm:px-2.5 items-center justify-center gap-1 border border-white/14 bg-[#0b0d10]/88 text-[10px] uppercase tracking-[0.1em] text-zinc-200 hover:bg-white/12 transition-colors cursor-pointer backdrop-blur-md"
                title="Cycle Camera (C)"
                aria-label="Cycle camera mode"
              >
                <Camera className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                <span className="hidden lg:inline">{DRIVING_CAMERA_LABELS[cameraMode]}</span>
              </button>

              {onToggleFullscreen && (
                <button
                  type="button"
                  onClick={onToggleFullscreen}
                  className="flex h-11 w-11 sm:h-9 sm:w-auto sm:px-2 items-center justify-center gap-1 border border-white/14 bg-[#0b0d10]/88 text-[10px] uppercase tracking-[0.1em] text-zinc-200 hover:bg-white/12 transition-colors cursor-pointer backdrop-blur-md"
                  title={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
                  aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                >
                  {isFullscreen ? (
                    <Minimize2 className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                  ) : (
                    <Maximize2 className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setControlsOpen((o) => !o);
                  setTelemetryOpen(false);
                }}
                className={`flex h-11 w-11 sm:h-9 sm:w-auto sm:px-2.5 items-center justify-center gap-1 border text-[10px] uppercase tracking-[0.1em] transition-colors cursor-pointer backdrop-blur-md ${
                  controlsOpen
                    ? 'border-amber-400/75 bg-[#0b0d10]/96 text-white'
                    : 'border-white/14 bg-[#0b0d10]/88 text-zinc-200 hover:bg-white/12'
                }`}
                title="Driving Setup (Audio / Cluster / Controls)"
                aria-label="Toggle driving setup"
              >
                <Settings2 className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                <span className="hidden lg:inline">Setup</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setTelemetryOpen((o) => !o);
                  setControlsOpen(false);
                }}
                className={`flex h-11 w-11 sm:h-9 sm:w-auto sm:px-2.5 items-center justify-center gap-1 border text-[10px] uppercase tracking-[0.1em] transition-colors cursor-pointer backdrop-blur-md ${
                  telemetryOpen
                    ? 'border-amber-400/75 bg-[#0b0d10]/96 text-white'
                    : 'border-white/14 bg-[#0b0d10]/88 text-zinc-200 hover:bg-white/12'
                }`}
                title="Live Telemetry"
                aria-label="Toggle telemetry panel"
              >
                <SlidersHorizontal className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                <span className="hidden lg:inline">Telemetry</span>
              </button>

              {import.meta.env.DEV && onToggleDevDiag && (
                <button
                  type="button"
                  onClick={onToggleDevDiag}
                  className={`flex h-11 w-11 sm:h-9 sm:w-auto sm:px-2 items-center justify-center border text-[10px] font-mono uppercase tracking-[0.08em] transition-colors cursor-pointer backdrop-blur-md ${
                    devDiagOpen
                      ? 'border-amber-400/80 bg-amber-500/20 text-amber-200'
                      : 'border-white/14 bg-[#0b0d10]/88 text-amber-300/85 hover:bg-white/12'
                  }`}
                  title="Toggle Dev Motion Diagnostics"
                  aria-label="Toggle dev motion diagnostics"
                >
                  <span>Diag</span>
                </button>
              )}

              <button
                type="button"
                onClick={onExit}
                className="flex h-11 w-11 sm:h-9 sm:w-auto sm:px-2.5 items-center justify-center gap-1 border border-white/14 bg-[#0b0d10]/88 text-[10px] uppercase tracking-[0.1em] text-zinc-200 hover:border-red-400/55 hover:text-red-300 transition-colors cursor-pointer backdrop-blur-md"
                title="Exit to Menu"
                aria-label="Exit to menu"
              >
                <LogOut className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                <span className="hidden md:inline">Exit</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Clear Center Driving Viewport Spacer + Restrained Starter/Shift Feedback */}
      <div className="min-h-0 flex-1 flex flex-col items-center justify-end pb-2 pointer-events-none" aria-hidden={starterFeedback === null}>
        {starterFeedback && (
          <div
            role="status"
            aria-live="polite"
            className={`border px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] backdrop-blur-md ${
              starterFeedback.status === 'SUCCEEDED'
                ? 'border-emerald-400/75 bg-[#0b1712]/92 text-emerald-200'
                : starterFeedback.status === 'STARTING'
                  ? 'border-amber-400/80 bg-[#1c160a]/92 text-amber-200'
                  : starterFeedback.status === 'ALREADY_RUNNING'
                    ? 'border-sky-400/65 bg-[#0b141c]/92 text-sky-200'
                    : 'border-red-400/75 bg-[#1c0d0d]/92 text-red-200'
            }`}
          >
            {starterFeedback.status === 'SUCCEEDED'
              ? 'Engine Running'
              : starterFeedback.status === 'STARTING'
                ? 'Starting Engine...'
                : starterFeedback.message}
          </div>
        )}
      </div>

      {/* Bottom Row: Multi-Touch Mobile Controls OR Compact Desktop Key Legend */}
      <div className="w-full min-w-0">
        {touchVisible ? (
          <TouchDrivingControls
            settings={drivingControls}
            active={controlsInteractive}
            currentGear={snapshot?.selectedGear ?? sessionState.currentGear}
            maxForwardGear={sessionState.maxForwardGear}
            actualSteer={snapshot?.steer ?? 0}
            actualThrottle={snapshot?.throttle ?? 0}
            actualBrake={snapshot?.brake ?? 0}
            actualHandbrake={snapshot?.handbrake ?? 0}
            actualClutch={snapshot?.clutch ?? 0}
            shiftRejection={shiftRejection}
            onSetSteering={onSetSteering}
            onSetThrottle={onSetThrottle}
            onSetBrake={onSetBrake}
            onSetHandbrake={onSetHandbrake}
            onSetClutch={onSetClutch}
            onSelectGear={onSelectGear}
            onShiftUp={onShiftUp}
            onShiftDown={onShiftDown}
            onSwitchSteeringMode={(mode) => onUpdateDrivingControls({ steeringMode: mode })}
          />
        ) : (
          <div className="flex items-end justify-between gap-2">
            <div className="hidden md:block border border-white/12 bg-[#0b0d10]/82 px-3 py-2 text-[10px] text-zinc-400 backdrop-blur-sm">
              <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 tracking-[0.06em]">
                <span><strong className="text-zinc-200">W/S</strong> Thr / Brk</span>
                <span><strong className="text-zinc-200">A/D</strong> Steer</span>
                <span><strong className="text-zinc-200">Q/E</strong> Shift · <strong className="text-zinc-200">N/X</strong> N/R</span>
                <span><strong className="text-zinc-200">Space</strong> HBrake</span>
                <span><strong className="text-zinc-200">Shift</strong> Clutch · <strong className="text-zinc-200">I</strong> Start</span>
                <span><strong className="text-zinc-200">C</strong> Cam · <strong className="text-zinc-200">R</strong> Reset</span>
              </div>
            </div>
            {shiftRejection && (
              <div
                role="status"
                aria-live="polite"
                className="border border-amber-400/75 bg-[#19150c]/92 px-3 py-1.5 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-amber-200 backdrop-blur-md"
              >
                {shiftRejection.reason === 'CLUTCH_NOT_DISENGAGED'
                  ? 'Hold Clutch (Shift) to Shift'
                  : shiftRejection.reason === 'REVERSE_SPEED_TOO_HIGH'
                    ? 'Stop Vehicle Before Reverse'
                    : shiftRejection.reason === 'DIRECTION_CHANGE_SPEED_TOO_HIGH'
                      ? 'Stop Reversing Before Forward Gear'
                      : shiftRejection.message}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Tabbed Driving Setup Drawer (Audio / Cluster / Controls) */}
      {controlsOpen && !hudMinimal && (
        <DrivingControlSettingsPanel
          settings={drivingControls}
          audioSettings={audioSettings}
          dashboardSettings={dashboardSettings}
          speedUnit={speedUnit}
          audioUnlocked={audioUnlocked}
          graphicsSettings={graphicsSettings}
          isFullscreen={isFullscreen}
          ignitionOn={snapshot?.telemetry?.ignitionOn ?? true}
          onUpdateGraphicsQuality={onUpdateGraphicsQuality}
          onToggleFullscreen={onToggleFullscreen}
          onToggleIgnition={onToggleIgnition}
          onShutdownEngine={onShutdownEngine}
          onRefuel={onRefuel}
          onChange={onUpdateDrivingControls}
          onChangeAudio={onUpdateAudioSettings}
          onChangeDashboard={onUpdateDashboardSettings}
          onChangeSpeedUnit={onChangeSpeedUnit}
          onUnlockAudio={onUnlockAudio}
          onClose={() => setControlsOpen(false)}
        />
      )}

      {/* Collapsible Advanced Telemetry Drawer (strictly real snapshot values + honest N/A) */}
      {telemetryOpen && (
        <aside className="pointer-events-auto fixed right-2 top-[4.8rem] sm:right-3 sm:top-[3.5rem] z-40 w-[19.5rem] max-w-[calc(100vw-1rem)] max-h-[calc(100dvh-7rem)] overflow-y-auto border border-white/14 bg-[#0b0d10]/96 p-3.5 text-[11px] text-zinc-300 backdrop-blur-md shadow-2xl">
          <div className="mb-2.5 flex items-center justify-between border-b border-white/10 pb-2">
            <span className="font-semibold uppercase tracking-[0.16em] text-zinc-100">
              Live Telemetry
            </span>
            <button
              type="button"
              onClick={() => setTelemetryOpen(false)}
              className="text-zinc-400 hover:text-white cursor-pointer"
              aria-label="Close telemetry panel"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 tabular-nums">
            <span className="text-zinc-500">Speed</span>
            <span className="text-right text-zinc-100">
              {speedMs.toFixed(2)} m/s ({(speedMs * 3.6).toFixed(1)} km/h)
            </span>
            <span className="text-zinc-500">Engine</span>
            <span className="text-right text-zinc-100">
              {Math.round(rpm)} RPM · {snapshot?.engineStatus ?? 'OFF'}
            </span>
            <span className="text-zinc-500">Torque / Power</span>
            <span className="text-right text-zinc-100">
              {(snapshot?.engineTorqueNm ?? 0).toFixed(0)} N·m ·{' '}
              {((snapshot?.enginePowerWatts ?? 0) / 1000).toFixed(1)} kW
            </span>
            <span className="text-zinc-500">Gear</span>
            <span className="text-right text-zinc-100">
              {snapshot
                ? snapshot.selectedGear < 0
                  ? 'R'
                  : snapshot.selectedGear === 0
                    ? 'N'
                    : snapshot.selectedGear
                : '—'}
            </span>
            <span className="text-zinc-500">Inputs (T/B/C/S)</span>
            <span className="text-right text-zinc-100">
              {snapshot
                ? `${Math.round(snapshot.throttle * 100)} / ${Math.round(snapshot.brake * 100)} / ${Math.round(snapshot.clutch * 100)} / ${snapshot.steer.toFixed(2)}`
                : '—'}
            </span>
            <span className="text-zinc-500">Fuel Flow</span>
            <span className="text-right text-zinc-100">
              {snapshot
                ? `${(snapshot.fuelFlowKgS * 1000).toFixed(2)} g/s${snapshot.telemetry?.fuelFlowLPerH !== undefined ? ` · ${snapshot.telemetry.fuelFlowLPerH.toFixed(1)} L/h` : ''}`
                : '—'}
            </span>
            <span className="text-zinc-500">Fuel Tank Level</span>
            <span
              className={`text-right ${
                snapshot?.telemetry?.fuelEmpty
                  ? 'text-red-400 font-semibold'
                  : snapshot?.telemetry?.lowFuelWarning
                    ? 'text-amber-300 font-semibold'
                    : 'text-zinc-100'
              }`}
            >
              {snapshot?.telemetry?.fuelLiters !== undefined &&
              snapshot?.telemetry?.fuelCapacityLiters !== undefined
                ? `${snapshot.telemetry.fuelLiters.toFixed(1)} / ${snapshot.telemetry.fuelCapacityLiters.toFixed(0)} L (${Math.round(snapshot.telemetry.fuelLevelPct ?? 0)}%)${snapshot.telemetry.fuelEmpty ? ' EMPTY' : snapshot.telemetry.lowFuelWarning ? ' LOW' : ''}`
                : '—'}
            </span>
            {snapshot?.telemetry?.averageConsumptionLPer100Km !== undefined &&
              snapshot.telemetry.averageConsumptionLPer100Km !== null && (
              <>
                <span className="text-zinc-500">Consump / Range</span>
                <span className="text-right text-zinc-100">
                  {snapshot.telemetry.averageConsumptionLPer100Km.toFixed(1)} L/100km ·{' '}
                  {Math.round(snapshot.telemetry.estimatedRangeKm ?? 0)} km
                </span>
              </>
            )}
            {snapshot?.telemetry && (
              <>
                <span className="text-zinc-500">Engine State</span>
                <span className="text-right text-zinc-100">
                  {snapshot.telemetry.engineOperationState}
                  {snapshot.telemetry.ignitionOn ? '' : ' (IGN OFF)'}
                </span>
                <span className="text-zinc-500">Coolant / Oil</span>
                <span className="text-right text-zinc-100">
                  {snapshot.telemetry.coolantTempC.toFixed(0)}°C / {snapshot.telemetry.oilTempC.toFixed(0)}°C
                </span>
                {snapshot.telemetry.engineBlockTempC !== undefined &&
                  snapshot.telemetry.radiatorTempC !== undefined && (
                    <>
                      <span className="text-zinc-500">Block / Rad</span>
                      <span className="text-right text-zinc-100">
                        {snapshot.telemetry.engineBlockTempC.toFixed(0)}°C / {snapshot.telemetry.radiatorTempC.toFixed(0)}°C
                      </span>
                    </>
                  )}
                {snapshot.telemetry.coolingStatus !== undefined && (
                  <>
                    <span className="text-zinc-500">Cooling</span>
                    <span
                      className={`text-right ${
                        snapshot.telemetry.coolingStatus === 'BOILING' ||
                        snapshot.telemetry.coolingStatus === 'OVERHEATING'
                          ? 'text-red-400 font-semibold'
                          : snapshot.telemetry.coolingStatus === 'LOW_COOLANT' ||
                              snapshot.telemetry.coolingStatus === 'FAULT'
                            ? 'text-amber-300 font-semibold'
                            : 'text-zinc-100'
                      }`}
                    >
                      {snapshot.telemetry.coolingStatus}
                      {snapshot.telemetry.fanActive ? ' · FAN' : ''}
                      {snapshot.telemetry.thermostatOpening !== undefined
                        ? ` · T ${Math.round(snapshot.telemetry.thermostatOpening * 100)}%`
                        : ''}
                    </span>
                  </>
                )}
                {snapshot.telemetry.coolantLevelL !== undefined &&
                  snapshot.telemetry.coolantPressureKpa !== undefined && (
                    <>
                      <span className="text-zinc-500">Cool L / P / Q</span>
                      <span className="text-right text-zinc-100">
                        {snapshot.telemetry.coolantLevelL.toFixed(1)}L ·{' '}
                        {snapshot.telemetry.coolantPressureKpa.toFixed(0)} kPa ·{' '}
                        {(snapshot.telemetry.coolantFlowLPerMin ?? 0).toFixed(0)} L/m
                      </span>
                    </>
                  )}
                <span className="text-zinc-500">Oil P / Batt</span>
                <span
                  className={`text-right ${
                    snapshot.telemetry.oilStarved ? 'text-red-400 font-semibold' : 'text-zinc-100'
                  }`}
                >
                  {snapshot.telemetry.oilPressureKpa.toFixed(0)} kPa · {snapshot.telemetry.batteryVoltageV.toFixed(1)} V
                  {snapshot.telemetry.oilStarved ? ' LOW' : ''}
                </span>
                {snapshot.telemetry.oilLevelL !== undefined &&
                  snapshot.telemetry.oilViscosityCSt !== undefined && (
                    <>
                      <span className="text-zinc-500">Oil L / μ / Lube</span>
                      <span className="text-right text-zinc-100">
                        {snapshot.telemetry.oilLevelL.toFixed(2)}L ·{' '}
                        {snapshot.telemetry.oilViscosityCSt.toFixed(1)} cSt ·{' '}
                        {Math.round((snapshot.telemetry.lubricationEffectiveness ?? 1) * 100)}%
                      </span>
                    </>
                  )}
                <span className="text-zinc-500">Clutch T / Wear</span>
                <span className="text-right text-zinc-100">
                  {snapshot.telemetry.clutchTempC.toFixed(0)}°C · {(snapshot.telemetry.clutchWear * 100).toFixed(1)}%
                  {snapshot.telemetry.clutchOverheated ? ' HOT' : ''}
                </span>
                <span className="text-zinc-500">GBX / Diff</span>
                <span className="text-right text-zinc-100">
                  {snapshot.telemetry.shiftPhase} · {snapshot.telemetry.differentialType.toUpperCase()}
                </span>
                {snapshot.telemetry.gearboxTempC !== undefined &&
                  snapshot.telemetry.differentialTempC !== undefined && (
                    <>
                      <span className="text-zinc-500">GBX / Diff T</span>
                      <span className="text-right text-zinc-100">
                        {snapshot.telemetry.gearboxTempC.toFixed(0)}°C / {snapshot.telemetry.differentialTempC.toFixed(0)}°C
                      </span>
                    </>
                  )}
                <span className="text-zinc-500">Brk Disc F/R</span>
                <span className="text-right text-zinc-100">
                  {Math.max(snapshot.telemetry.brakeDiscTempC[0], snapshot.telemetry.brakeDiscTempC[1]).toFixed(0)}°C /{' '}
                  {Math.max(snapshot.telemetry.brakeDiscTempC[2], snapshot.telemetry.brakeDiscTempC[3]).toFixed(0)}°C
                  {snapshot.telemetry.brakeFluidBoiling ? ' BOIL' : ''}
                </span>
                {snapshot.telemetry.tyreTreadTempC !== undefined &&
                  snapshot.telemetry.tyreCarcassTempC !== undefined && (
                    <>
                      <span className="text-zinc-500">Tyre Trd / Carc</span>
                      <span className="text-right text-zinc-100">
                        {Math.round(
                          (snapshot.telemetry.tyreTreadTempC[0] +
                            snapshot.telemetry.tyreTreadTempC[1] +
                            snapshot.telemetry.tyreTreadTempC[2] +
                            snapshot.telemetry.tyreTreadTempC[3]) /
                            4,
                        )}
                        °C /{' '}
                        {Math.round(
                          (snapshot.telemetry.tyreCarcassTempC[0] +
                            snapshot.telemetry.tyreCarcassTempC[1] +
                            snapshot.telemetry.tyreCarcassTempC[2] +
                            snapshot.telemetry.tyreCarcassTempC[3]) /
                            4,
                        )}
                        °C
                      </span>
                    </>
                  )}
                {snapshot.telemetry.ambientTempC !== undefined &&
                  snapshot.telemetry.radiatorAirflowMS !== undefined && (
                    <>
                      <span className="text-zinc-500">Amb / Air / Wet</span>
                      <span className="text-right text-zinc-100">
                        {snapshot.telemetry.ambientTempC.toFixed(0)}°C ·{' '}
                        {snapshot.telemetry.radiatorAirflowMS.toFixed(1)} m/s ·{' '}
                        {snapshot.telemetry.isWetSurface ? 'WET' : 'DRY'}
                      </span>
                    </>
                  )}
                <span className="text-zinc-500">Surface / μ</span>
                <span className="text-right text-zinc-100">
                  {snapshot.telemetry.roadSurfaceId} ({snapshot.telemetry.roadSurfaceMu.toFixed(2)})
                </span>
                <span className="text-zinc-500">ABS / Line P</span>
                <span className="text-right text-zinc-100">
                  {!snapshot.telemetry.absEnabled
                    ? 'OFF'
                    : snapshot.telemetry.absActive
                      ? 'ACTIVE'
                      : 'READY'}{' '}
                  · {snapshot.telemetry.brakeLinePressureBar.toFixed(0)} bar
                </span>
                <span className="text-zinc-500">Steer Torque</span>
                <span className="text-right text-zinc-100">
                  {snapshot.telemetry.steeringAligningTorqueNm.toFixed(1)} N·m
                </span>
                <span className="text-zinc-500">ARB F / R</span>
                <span className="text-right text-zinc-100">
                  {snapshot.telemetry.frontArbTransferN.toFixed(0)} / {snapshot.telemetry.rearArbTransferN.toFixed(0)} N
                </span>
              </>
            )}
            <span className="text-zinc-500">Audio Engine</span>
            <span className="text-right text-zinc-300">
              {audioSettings.muted ? 'Muted' : audioUnlocked ? 'Procedural Active' : 'Tap to Unlock'}
            </span>
            <span className="text-zinc-500">Pitch / Roll</span>
            <span className="text-right text-zinc-100">
              {vehicle
                ? `${radToDeg(vehicle.diagnostics.pitchAngleRad)}° / ${radToDeg(vehicle.diagnostics.rollAngleRad)}°`
                : '—'}
            </span>
            <span className="text-zinc-500">Yaw Rate</span>
            <span className="text-right text-zinc-100">
              {vehicle ? `${vehicle.diagnostics.yawRateRadS.toFixed(3)} rad/s` : '—'}
            </span>
            <span className="text-zinc-500">Contacts</span>
            <span className="text-right text-zinc-100">
              {vehicle ? `${vehicle.diagnostics.wheelsInContactCount} / 4` : '—'}
            </span>
            <span className="text-zinc-500">Odometer</span>
            <span className="text-right text-zinc-100">
              {(odometer.totalDistanceM / 1000).toFixed(3)} km
            </span>
            <span className="text-zinc-500">Sim Tick / Time</span>
            <span className="text-right text-zinc-100">
              {snapshot ? `${snapshot.tick} (${snapshot.simTimeS.toFixed(2)} s)` : '—'}
            </span>
            <span className="text-zinc-500">Worker / Hz</span>
            <span className="text-right text-zinc-100">
              {sessionState.workerStatus} · {sessionState.fixedHz} Hz
            </span>
            <span className="text-zinc-500">Render FPS</span>
            <span className="text-right text-zinc-100">
              {renderFps > 0 ? renderFps.toFixed(0) : '—'}
            </span>
            <span className="text-zinc-500">Transport</span>
            <span className="text-right text-zinc-100">{sessionState.transportMode}</span>
            <span className="text-zinc-500">Rejected Snaps</span>
            <span className="text-right text-zinc-100">{rejectedSnapshots}</span>
          </div>

          {vehicle && (
            <div className="mt-3 border-t border-white/10 pt-2.5">
              <div className="mb-1.5 text-[10px] uppercase tracking-[0.14em] text-zinc-400">
                Wheels (rad/s · slip · α° · comp)
              </div>
              <div className="space-y-1 tabular-nums">
                {vehicle.wheels.map((w, i) => {
                  const th = snapshot?.telemetry;
                  return (
                    <div
                      key={w.corner}
                      className="border-b border-white/5 pb-1 text-[10px]"
                    >
                      <div className="flex items-center justify-between">
                        <span className="flex items-center gap-1.5 font-medium text-zinc-100">
                          <span
                            className={`inline-block h-1.5 w-1.5 ${
                              w.inContact ? 'bg-emerald-400' : 'bg-zinc-600'
                            }`}
                          />
                          {w.corner}
                        </span>
                        <span className="text-zinc-300">
                          {w.angularVelocityRadS.toFixed(1)} · {w.slipRatio.toFixed(2)} ·{' '}
                          {radToDeg(w.slipAngleRad)}° · {(w.suspensionCompressionM * 1000).toFixed(0)}mm
                        </span>
                      </div>
                      {th && (
                        <div className="mt-0.5 flex items-center justify-between pl-3 text-[9px] text-zinc-500">
                          <span>
                            {th.tyreTempC[i].toFixed(0)}°C · {th.tyrePressureBar[i].toFixed(2)} bar
                            {th.tyrePunctured[i] ? ' FLAT' : ''}
                          </span>
                          <span>
                            Brk {th.brakeDiscTempC[i].toFixed(0)}°C · {th.absPhases[i]}
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </aside>
      )}

      {import.meta.env.DEV &&
        devDiagOpen &&
        motionDiag &&
        devAnomalies &&
        captureMeta &&
        onStartDevDiagRecording &&
        onStopDevDiagRecording &&
        onChangeDevDiagScenario &&
        onClearDevDiag &&
        onToggleDevDiag && (
        <DevMotionDiagnosticOverlay
          snapshot={snapshot}
          odometer={odometer}
          motionDiag={motionDiag}
          anomalies={devAnomalies}
          history={motionHistory}
          captureMeta={captureMeta}
          onStartRecording={onStartDevDiagRecording}
          onStopRecording={onStopDevDiagRecording}
          onChangeScenario={onChangeDevDiagScenario}
          onClear={onClearDevDiag}
          onClose={onToggleDevDiag}
        />
      )}
    </div>
  );
}
