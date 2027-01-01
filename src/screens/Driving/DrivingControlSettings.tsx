import { useState } from 'react';
import { Volume2, VolumeX, X, RotateCcw } from 'lucide-react';
import {
  DEFAULT_DRIVING_CONTROL_SETTINGS,
  type AudioSettings,
  type DashboardRpmStyle,
  type DashboardSettings,
  type DrivingControlLayout,
  type DrivingControlSettings,
  type GraphicsSettings,
  type HandbrakeInputMode,
  type QualityTier,
  type SpeedUnit,
  type SteeringInputMode,
  type SteeringResponseCurve,
  type TouchVisibilityMode,
} from '../../data/settings';

type SettingsTab = 'controls' | 'audio' | 'display';

interface DrivingControlSettingsProps {
  settings: DrivingControlSettings;
  audioSettings: AudioSettings;
  dashboardSettings: DashboardSettings;
  speedUnit: SpeedUnit;
  audioUnlocked: boolean;
  graphicsSettings?: GraphicsSettings;
  isFullscreen?: boolean;
  ignitionOn?: boolean;
  onUpdateGraphicsQuality?: (tier: QualityTier) => void;
  onToggleFullscreen?: () => void;
  onToggleIgnition?: () => void;
  onShutdownEngine?: () => void;
  onRefuel?: () => void;
  onChange: (patch: Partial<DrivingControlSettings>) => void;
  onChangeAudio: (patch: Partial<AudioSettings>) => void;
  onChangeDashboard: (patch: Partial<DashboardSettings>) => void;
  onChangeSpeedUnit: (unit: SpeedUnit) => void;
  onUnlockAudio: () => void;
  onClose: () => void;
}

const STEERING_OPTIONS: Array<{ id: SteeringInputMode; label: string }> = [
  { id: 'wheel', label: 'Wheel' },
  { id: 'buttons', label: 'Buttons' },
  { id: 'slider', label: 'Slider' },
  { id: 'tilt', label: 'Tilt' },
];

const CURVE_OPTIONS: Array<{ id: SteeringResponseCurve; label: string }> = [
  { id: 'linear', label: 'Linear' },
  { id: 'progressive', label: 'Progressive' },
  { id: 'sensitive', label: 'Sensitive' },
];

const VISIBILITY_OPTIONS: Array<{ id: TouchVisibilityMode; label: string }> = [
  { id: 'auto', label: 'Auto' },
  { id: 'always', label: 'Always' },
  { id: 'hidden', label: 'Off' },
];

const HANDBRAKE_OPTIONS: Array<{ id: HandbrakeInputMode; label: string }> = [
  { id: 'hold', label: 'Hold' },
  { id: 'toggle', label: 'Toggle' },
];

const LAYOUT_OPTIONS: Array<{ id: DrivingControlLayout; label: string }> = [
  { id: 'standard', label: 'Standard' },
  { id: 'compact', label: 'Compact' },
];

const RPM_STYLE_OPTIONS: Array<{ id: DashboardRpmStyle; label: string }> = [
  { id: 'sweep', label: 'Sweep' },
  { id: 'segmented', label: 'Segments' },
  { id: 'bar', label: 'Linear' },
];

const QUALITY_OPTIONS: Array<{ id: QualityTier; label: string }> = [
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Med' },
  { id: 'high', label: 'High' },
  { id: 'ultra', label: 'Ultra' },
];

export function DrivingControlSettingsPanel({
  settings,
  audioSettings,
  dashboardSettings,
  speedUnit,
  audioUnlocked,
  graphicsSettings,
  isFullscreen = false,
  ignitionOn = true,
  onUpdateGraphicsQuality,
  onToggleFullscreen,
  onToggleIgnition,
  onShutdownEngine,
  onRefuel,
  onChange,
  onChangeAudio,
  onChangeDashboard,
  onChangeSpeedUnit,
  onUnlockAudio,
  onClose,
}: DrivingControlSettingsProps) {
  const [tab, setTab] = useState<SettingsTab>('controls');
  const [layoutExpanded, setLayoutExpanded] = useState(false);
  const vibrationSupported =
    typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';

  return (
    <aside
      aria-label="Driving settings"
      className="pointer-events-auto fixed right-2 top-[4.8rem] sm:right-3 sm:top-[3.5rem] z-40 w-[19.5rem] max-w-[calc(100vw-1rem)] max-h-[calc(100dvh-7rem)] overflow-y-auto border border-white/14 bg-[#0b0d10]/96 p-3.5 text-[11px] text-zinc-300 backdrop-blur-md shadow-2xl"
    >
      <div className="mb-2.5 flex items-center justify-between border-b border-white/10 pb-2">
        <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-zinc-100">
          Driving Setup
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close driving settings"
          className="p-0.5 text-zinc-400 hover:text-white cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Clean Tab Bar */}
      <div className="mb-3 grid grid-cols-3 gap-1">
        {(
          [
            ['audio', 'Audio'],
            ['display', 'Cluster'],
            ['controls', 'Controls'],
          ] as Array<[SettingsTab, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`border py-1.5 text-[10px] font-semibold uppercase tracking-[0.1em] cursor-pointer transition-colors ${
              tab === id
                ? 'border-amber-400/80 bg-amber-500/16 text-white'
                : 'border-white/10 bg-white/4 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* AUDIO TAB */}
      {tab === 'audio' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2 border border-white/10 bg-white/4 px-2.5 py-2">
            <div className="text-[10px] text-zinc-400 leading-snug">
              Procedural Web Audio synthesizer
              <div className="text-[9.5px] text-zinc-500">
                {audioUnlocked ? 'Audio engine active' : 'Tap Enable to unlock browser audio'}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                if (!audioUnlocked) onUnlockAudio();
                onChangeAudio({ muted: !audioSettings.muted });
              }}
              className={`flex shrink-0 items-center gap-1 border px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-[0.1em] cursor-pointer ${
                audioSettings.muted
                  ? 'border-red-400/60 bg-red-500/14 text-red-200'
                  : 'border-emerald-400/65 bg-emerald-500/14 text-emerald-200'
              }`}
            >
              {audioSettings.muted ? (
                <>
                  <VolumeX className="h-3.5 w-3.5" />
                  <span>Muted</span>
                </>
              ) : (
                <>
                  <Volume2 className="h-3.5 w-3.5" />
                  <span>{audioUnlocked ? 'On' : 'Enable'}</span>
                </>
              )}
            </button>
          </div>

          <label className="block">
            <div className="mb-1 flex justify-between text-[10px] uppercase tracking-[0.12em]">
              <span className="text-zinc-400">Master Volume</span>
              <span className="text-zinc-100 tabular-nums">{audioSettings.masterVolume}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={audioSettings.masterVolume}
              onChange={(e) => {
                if (!audioUnlocked) onUnlockAudio();
                onChangeAudio({ masterVolume: Number(e.target.value) });
              }}
              className="w-full accent-amber-400"
            />
          </label>

          <label className="block">
            <div className="mb-1 flex justify-between text-[10px] uppercase tracking-[0.12em]">
              <span className="text-zinc-400">Engine Volume</span>
              <span className="text-zinc-100 tabular-nums">{audioSettings.engineVolume}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={audioSettings.engineVolume}
              onChange={(e) => onChangeAudio({ engineVolume: Number(e.target.value) })}
              className="w-full accent-amber-400"
            />
          </label>

          <label className="block">
            <div className="mb-1 flex justify-between text-[10px] uppercase tracking-[0.12em]">
              <span className="text-zinc-400">Effects Volume</span>
              <span className="text-zinc-100 tabular-nums">{audioSettings.effectsVolume}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={audioSettings.effectsVolume}
              onChange={(e) => onChangeAudio({ effectsVolume: Number(e.target.value) })}
              className="w-full accent-amber-400"
            />
          </label>
        </div>
      )}

      {/* INSTRUMENT CLUSTER TAB */}
      {tab === 'display' && (
        <div className="space-y-3">
          <div>
            <div className="mb-1.5 text-[10px] uppercase tracking-[0.14em] text-zinc-400">
              Speed Units
            </div>
            <div className="grid grid-cols-2 gap-1">
              {(
                [
                  ['kmh', 'KM/H'],
                  ['mph', 'MPH'],
                ] as Array<[SpeedUnit, string]>
              ).map(([u, label]) => (
                <button
                  key={u}
                  type="button"
                  onClick={() => onChangeSpeedUnit(u)}
                  className={`border py-1.5 text-[10.5px] font-semibold uppercase tracking-[0.1em] cursor-pointer ${
                    speedUnit === u
                      ? 'border-amber-400/80 bg-amber-500/15 text-white'
                      : 'border-white/10 bg-white/5 text-zinc-400'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="mb-1.5 text-[10px] uppercase tracking-[0.14em] text-zinc-400">
              Tachometer Style
            </div>
            <div className="grid grid-cols-3 gap-1">
              {RPM_STYLE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChangeDashboard({ rpmStyle: opt.id })}
                  className={`border py-1.5 text-[10px] uppercase tracking-[0.08em] cursor-pointer ${
                    dashboardSettings.rpmStyle === opt.id
                      ? 'border-amber-400/80 bg-amber-500/15 text-white'
                      : 'border-white/10 bg-white/5 text-zinc-400'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <label className="block">
            <div className="mb-1 flex justify-between text-[10px] uppercase tracking-[0.12em]">
              <span className="text-zinc-400">Cluster Brightness</span>
              <span className="text-zinc-100 tabular-nums">
                {Math.round(dashboardSettings.brightness * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.45}
              max={1.25}
              step={0.05}
              value={dashboardSettings.brightness}
              onChange={(e) => onChangeDashboard({ brightness: Number(e.target.value) })}
              className="w-full accent-amber-400"
            />
          </label>

          <label className="block">
            <div className="mb-1 flex justify-between text-[10px] uppercase tracking-[0.12em]">
              <span className="text-zinc-400">Cluster Scale</span>
              <span className="text-zinc-100 tabular-nums">
                {Math.round(dashboardSettings.scale * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.85}
              max={1.2}
              step={0.05}
              value={dashboardSettings.scale}
              onChange={(e) => onChangeDashboard({ scale: Number(e.target.value) })}
              className="w-full accent-amber-400"
            />
          </label>

          {graphicsSettings && onUpdateGraphicsQuality && (
            <div className="border-t border-white/10 pt-2.5">
              <div className="mb-1.5 text-[10px] uppercase tracking-[0.14em] text-zinc-400">
                Rendering Quality
              </div>
              <div className="grid grid-cols-4 gap-1">
                {QUALITY_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onUpdateGraphicsQuality(opt.id)}
                    className={`border min-h-[40px] py-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] cursor-pointer ${
                      graphicsSettings.overallQuality === opt.id
                        ? 'border-amber-400/80 bg-amber-500/15 text-white'
                        : 'border-white/10 bg-white/5 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <p className="mt-1 text-[9.5px] text-zinc-500">
                Adjusts resolution, shadows, and terrain mesh detail without changing physics.
              </p>
            </div>
          )}

          {(onToggleFullscreen || onToggleIgnition || onShutdownEngine || onRefuel) && (
            <div className="border-t border-white/10 pt-2.5">
              <div className="mb-1.5 text-[10px] uppercase tracking-[0.14em] text-zinc-400">
                Vehicle &amp; Display Actions
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {onToggleIgnition && (
                  <button
                    type="button"
                    onClick={onToggleIgnition}
                    className={`border min-h-[42px] px-2 text-[10px] font-semibold uppercase tracking-[0.08em] cursor-pointer ${
                      ignitionOn
                        ? 'border-emerald-400/60 bg-emerald-500/12 text-emerald-200'
                        : 'border-amber-400/60 bg-amber-500/12 text-amber-200'
                    }`}
                  >
                    {ignitionOn ? 'Ignition On' : 'Ignition Off'}
                  </button>
                )}
                {onShutdownEngine && (
                  <button
                    type="button"
                    onClick={onShutdownEngine}
                    className="border border-white/12 bg-white/5 min-h-[42px] px-2 text-[10px] font-semibold uppercase tracking-[0.08em] text-zinc-200 hover:border-red-400/60 hover:text-red-200 cursor-pointer"
                  >
                    Stop Engine
                  </button>
                )}
                {onRefuel && (
                  <button
                    type="button"
                    onClick={onRefuel}
                    className="border border-sky-400/45 bg-sky-500/10 min-h-[42px] px-2 text-[10px] font-semibold uppercase tracking-[0.08em] text-sky-200 hover:bg-sky-500/20 cursor-pointer"
                  >
                    Refuel Full
                  </button>
                )}
                {onToggleFullscreen && (
                  <button
                    type="button"
                    onClick={onToggleFullscreen}
                    className="border border-white/12 bg-white/5 min-h-[42px] px-2 text-[10px] font-semibold uppercase tracking-[0.08em] text-zinc-200 hover:bg-white/12 cursor-pointer"
                  >
                    {isFullscreen ? 'Exit Full' : 'Fullscreen'}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* CONTROLS TAB */}
      {tab === 'controls' && (
        <div className="space-y-3.5">
          <div>
            <div className="mb-1.5 text-[10px] uppercase tracking-[0.14em] text-zinc-400">
              Touch Controls
            </div>
            <div className="grid grid-cols-3 gap-1">
              {VISIBILITY_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChange({ touchControls: opt.id })}
                  className={`border py-1.5 text-[10.5px] uppercase tracking-[0.1em] cursor-pointer ${
                    settings.touchControls === opt.id
                      ? 'border-amber-400/80 bg-amber-500/15 text-white'
                      : 'border-white/10 bg-white/5 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="mb-1.5 text-[10px] uppercase tracking-[0.14em] text-zinc-400">
              Steering Method
            </div>
            <div className="grid grid-cols-4 gap-1">
              {STEERING_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChange({ steeringMode: opt.id })}
                  className={`border min-h-[36px] py-1.5 text-[10px] uppercase tracking-[0.06em] cursor-pointer ${
                    settings.steeringMode === opt.id
                      ? 'border-amber-400/80 bg-amber-500/15 text-white'
                      : 'border-white/10 bg-white/5 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="mb-1.5 text-[10px] uppercase tracking-[0.14em] text-zinc-400">
              Response Curve
            </div>
            <div className="grid grid-cols-3 gap-1">
              {CURVE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChange({ steeringCurve: opt.id })}
                  className={`border min-h-[34px] py-1 text-[9.5px] uppercase tracking-[0.06em] cursor-pointer ${
                    settings.steeringCurve === opt.id
                      ? 'border-amber-400/80 bg-amber-500/15 text-white'
                      : 'border-white/10 bg-white/5 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <label className="block">
            <div className="mb-1 flex justify-between text-[10px] uppercase tracking-[0.12em]">
              <span className="text-zinc-400">Steering Sensitivity</span>
              <span className="text-zinc-100 tabular-nums">
                {settings.steeringSensitivity.toFixed(2)}×
              </span>
            </div>
            <input
              type="range"
              min={0.35}
              max={1.8}
              step={0.05}
              value={settings.steeringSensitivity}
              onChange={(e) => onChange({ steeringSensitivity: Number(e.target.value) })}
              className="w-full accent-amber-400"
            />
          </label>

          <label className="block">
            <div className="mb-1 flex justify-between text-[10px] uppercase tracking-[0.12em]">
              <span className="text-zinc-400">Return-to-Centre</span>
              <span className="text-zinc-100 tabular-nums">
                {settings.steeringReturnSpeed.toFixed(1)} /s
              </span>
            </div>
            <input
              type="range"
              min={2.0}
              max={16.0}
              step={0.5}
              value={settings.steeringReturnSpeed}
              onChange={(e) => onChange({ steeringReturnSpeed: Number(e.target.value) })}
              className="w-full accent-amber-400"
            />
          </label>

          <label className="block">
            <div className="mb-1 flex justify-between text-[10px] uppercase tracking-[0.12em]">
              <span className="text-zinc-400">Max Steering Angle</span>
              <span className="text-zinc-100 tabular-nums">{settings.steeringMaxAngleDeg}°</span>
            </div>
            <input
              type="range"
              min={20}
              max={32}
              step={1}
              value={Math.min(32, settings.steeringMaxAngleDeg)}
              onChange={(e) => onChange({ steeringMaxAngleDeg: Number(e.target.value) })}
              className="w-full accent-amber-400"
            />
          </label>

          {settings.steeringMode === 'wheel' && (
            <label className="block">
              <div className="mb-1 flex justify-between text-[10px] uppercase tracking-[0.12em]">
                <span className="text-zinc-400">Wheel Lock Rotation</span>
                <span className="text-zinc-100 tabular-nums">±{settings.wheelRotationDeg}°</span>
              </div>
              <input
                type="range"
                min={90}
                max={270}
                step={15}
                value={settings.wheelRotationDeg}
                onChange={(e) => onChange({ wheelRotationDeg: Number(e.target.value) })}
                className="w-full accent-amber-400"
              />
            </label>
          )}

          {settings.steeringMode === 'tilt' && (
            <div className="space-y-2.5 border border-white/10 bg-white/3 p-2">
              <label className="block">
                <div className="mb-1 flex justify-between text-[10px] uppercase tracking-[0.12em]">
                  <span className="text-zinc-400">Tilt Sensitivity</span>
                  <span className="text-zinc-100 tabular-nums">
                    {settings.tiltSensitivity.toFixed(2)}×
                  </span>
                </div>
                <input
                  type="range"
                  min={0.4}
                  max={1.8}
                  step={0.05}
                  value={settings.tiltSensitivity}
                  onChange={(e) => onChange({ tiltSensitivity: Number(e.target.value) })}
                  className="w-full accent-amber-400"
                />
              </label>
              <label className="block">
                <div className="mb-1 flex justify-between text-[10px] uppercase tracking-[0.12em]">
                  <span className="text-zinc-400">Tilt Deadzone</span>
                  <span className="text-zinc-100 tabular-nums">
                    {settings.tiltDeadzoneDeg.toFixed(1)}°
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={10}
                  step={0.5}
                  value={settings.tiltDeadzoneDeg}
                  onChange={(e) => onChange({ tiltDeadzoneDeg: Number(e.target.value) })}
                  className="w-full accent-amber-400"
                />
              </label>
            </div>
          )}

          <label className="block">
            <div className="mb-1 flex justify-between text-[10px] uppercase tracking-[0.12em]">
              <span className="text-zinc-400">Control Opacity</span>
              <span className="text-zinc-100 tabular-nums">
                {Math.round(settings.pedalOpacity * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.35}
              max={1.0}
              step={0.05}
              value={settings.pedalOpacity}
              onChange={(e) => onChange({ pedalOpacity: Number(e.target.value) })}
              className="w-full accent-amber-400"
            />
          </label>

          <label className="block">
            <div className="mb-1 flex justify-between text-[10px] uppercase tracking-[0.12em]">
              <span className="text-zinc-400">Control Size</span>
              <span className="text-zinc-100 tabular-nums">
                {Math.round(settings.pedalScale * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.8}
              max={1.25}
              step={0.05}
              value={settings.pedalScale}
              onChange={(e) => onChange({ pedalScale: Number(e.target.value) })}
              className="w-full accent-amber-400"
            />
          </label>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <div className="mb-1.5 text-[10px] uppercase tracking-[0.14em] text-zinc-400">
                Handbrake
              </div>
              <div className="grid grid-cols-2 gap-1">
                {HANDBRAKE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChange({ handbrakeMode: opt.id })}
                    className={`border py-1.5 text-[10px] uppercase tracking-[0.1em] cursor-pointer ${
                      settings.handbrakeMode === opt.id
                        ? 'border-amber-400/80 bg-amber-500/15 text-white'
                        : 'border-white/10 bg-white/5 text-zinc-400'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="mb-1.5 text-[10px] uppercase tracking-[0.14em] text-zinc-400">
                Layout
              </div>
              <div className="grid grid-cols-2 gap-1">
                {LAYOUT_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChange({ controlLayout: opt.id })}
                    className={`border py-1.5 text-[10px] uppercase tracking-[0.1em] cursor-pointer ${
                      settings.controlLayout === opt.id
                        ? 'border-amber-400/80 bg-amber-500/15 text-white'
                        : 'border-white/10 bg-white/5 text-zinc-400'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-2 border-t border-white/10 pt-2.5">
            <label className="flex items-center justify-between cursor-pointer min-h-[28px]">
              <span className="text-[10.5px] uppercase tracking-[0.1em] text-zinc-300">
                Speed-Sensitive Steering
              </span>
              <input
                type="checkbox"
                checked={settings.speedSensitiveSteering}
                onChange={(e) => onChange({ speedSensitiveSteering: e.target.checked })}
                className="h-4 w-4 accent-amber-400"
              />
            </label>

            <label className="flex items-center justify-between cursor-pointer min-h-[28px]">
              <span className="text-[10.5px] uppercase tracking-[0.1em] text-zinc-300">
                Steering Assist
              </span>
              <input
                type="checkbox"
                checked={settings.steeringAssist}
                onChange={(e) => onChange({ steeringAssist: e.target.checked })}
                className="h-4 w-4 accent-amber-400"
              />
            </label>

            <label className="flex items-center justify-between cursor-pointer min-h-[28px]">
              <span className="text-[10.5px] uppercase tracking-[0.1em] text-zinc-300">
                Left-Handed Layout
              </span>
              <input
                type="checkbox"
                checked={settings.leftHandedLayout}
                onChange={(e) => onChange({ leftHandedLayout: e.target.checked })}
                className="h-4 w-4 accent-amber-400"
              />
            </label>

            {vibrationSupported && (
              <label className="flex items-center justify-between cursor-pointer min-h-[28px]">
                <span className="text-[10.5px] uppercase tracking-[0.1em] text-zinc-300">
                  Vibration Feedback
                </span>
                <input
                  type="checkbox"
                  checked={settings.vibrationEnabled}
                  onChange={(e) => onChange({ vibrationEnabled: e.target.checked })}
                  className="h-4 w-4 accent-amber-400"
                />
              </label>
            )}
          </div>

          <div className="border-t border-white/10 pt-2">
            <button
              type="button"
              onClick={() => setLayoutExpanded((v) => !v)}
              className="flex w-full items-center justify-between py-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-zinc-300 hover:text-white cursor-pointer"
            >
              <span>Control Position &amp; Size</span>
              <span className="text-zinc-500">{layoutExpanded ? 'Hide' : 'Edit'}</span>
            </button>
            {layoutExpanded && (
              <div className="mt-2 space-y-2 border border-white/10 bg-white/3 p-2">
                <label className="block">
                  <div className="mb-0.5 flex justify-between text-[9.5px] uppercase tracking-[0.1em]">
                    <span className="text-zinc-400">Wheel Size</span>
                    <span className="tabular-nums text-zinc-200">{Math.round(settings.wheelSize * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0.8}
                    max={1.35}
                    step={0.05}
                    value={settings.wheelSize}
                    onChange={(e) => onChange({ wheelSize: Number(e.target.value) })}
                    className="w-full accent-amber-400"
                  />
                </label>

                <div className="grid grid-cols-2 gap-2">
                  <label className="block">
                    <div className="flex justify-between text-[9px] text-zinc-400">
                      <span>Wheel X</span>
                      <span className="tabular-nums">{settings.wheelOffsetX}px</span>
                    </div>
                    <input
                      type="range"
                      min={-48}
                      max={48}
                      step={4}
                      value={settings.wheelOffsetX}
                      onChange={(e) => onChange({ wheelOffsetX: Number(e.target.value) })}
                      className="w-full accent-amber-400"
                    />
                  </label>
                  <label className="block">
                    <div className="flex justify-between text-[9px] text-zinc-400">
                      <span>Wheel Y</span>
                      <span className="tabular-nums">{settings.wheelOffsetY}px</span>
                    </div>
                    <input
                      type="range"
                      min={-48}
                      max={48}
                      step={4}
                      value={settings.wheelOffsetY}
                      onChange={(e) => onChange({ wheelOffsetY: Number(e.target.value) })}
                      className="w-full accent-amber-400"
                    />
                  </label>
                  <label className="block">
                    <div className="flex justify-between text-[9px] text-zinc-400">
                      <span>Brake X</span>
                      <span className="tabular-nums">{settings.brakeOffsetX}px</span>
                    </div>
                    <input
                      type="range"
                      min={-48}
                      max={48}
                      step={4}
                      value={settings.brakeOffsetX}
                      onChange={(e) => onChange({ brakeOffsetX: Number(e.target.value) })}
                      className="w-full accent-amber-400"
                    />
                  </label>
                  <label className="block">
                    <div className="flex justify-between text-[9px] text-zinc-400">
                      <span>Brake Y</span>
                      <span className="tabular-nums">{settings.brakeOffsetY}px</span>
                    </div>
                    <input
                      type="range"
                      min={-48}
                      max={48}
                      step={4}
                      value={settings.brakeOffsetY}
                      onChange={(e) => onChange({ brakeOffsetY: Number(e.target.value) })}
                      className="w-full accent-amber-400"
                    />
                  </label>
                  <label className="block">
                    <div className="flex justify-between text-[9px] text-zinc-400">
                      <span>Throttle X</span>
                      <span className="tabular-nums">{settings.throttleOffsetX}px</span>
                    </div>
                    <input
                      type="range"
                      min={-48}
                      max={48}
                      step={4}
                      value={settings.throttleOffsetX}
                      onChange={(e) => onChange({ throttleOffsetX: Number(e.target.value) })}
                      className="w-full accent-amber-400"
                    />
                  </label>
                  <label className="block">
                    <div className="flex justify-between text-[9px] text-zinc-400">
                      <span>Throttle Y</span>
                      <span className="tabular-nums">{settings.throttleOffsetY}px</span>
                    </div>
                    <input
                      type="range"
                      min={-48}
                      max={48}
                      step={4}
                      value={settings.throttleOffsetY}
                      onChange={(e) => onChange({ throttleOffsetY: Number(e.target.value) })}
                      className="w-full accent-amber-400"
                    />
                  </label>
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => onChange({ ...DEFAULT_DRIVING_CONTROL_SETTINGS })}
            className="flex min-h-[38px] w-full items-center justify-center gap-1.5 border border-white/14 bg-white/5 text-[10px] font-semibold uppercase tracking-[0.12em] text-zinc-200 hover:border-amber-400/60 hover:text-amber-200 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reset Controls to Defaults</span>
          </button>
        </div>
      )}
    </aside>
  );
}
