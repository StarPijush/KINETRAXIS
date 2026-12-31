import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  APP_VERSION,
  BUILD_LABEL,
  DEFAULT_SETTINGS,
  PLANNED_KEY_BINDINGS,
  type AnisotropicLevel,
  type AntiAliasingMode,
  type CameraDefault,
  type GraphicsBackendPreference,
  type KinetraxisSettings,
  type QualityTier,
  type SpeedUnit,
  type WindowBehavior,
} from '../../data/settings';
import type { GraphicsCapabilities } from '../../services/GraphicsService';
import type { RendererStatusPayload } from '../../rendering/BabylonRenderer';
import type { ScreenId } from '../../app/AppState';
import { InternalPageHeader } from '../../components/navigation/InternalPageHeader';
import { Button } from '../../components/buttons/Button';
import { StatusText } from '../../components/status/StatusText';

type SettingsCategory = 'graphics' | 'display' | 'audio' | 'controls' | 'gameplay' | 'system';

const CATEGORIES: { id: SettingsCategory; label: string }[] = [
  { id: 'graphics', label: 'Graphics' },
  { id: 'display', label: 'Display' },
  { id: 'audio', label: 'Audio' },
  { id: 'controls', label: 'Controls' },
  { id: 'gameplay', label: 'Gameplay' },
  { id: 'system', label: 'System' },
];

interface SettingsProps {
  settings: KinetraxisSettings;
  capabilities: GraphicsCapabilities | null;
  rendererStatus: RendererStatusPayload;
  onUpdateSettings: (updater: (prev: KinetraxisSettings) => KinetraxisSettings) => void;
  onResetSettings: () => void;
  onClearLocalConfig: () => void;
  onExportBackup?: () => Promise<string | null>;
  onPreviewImportBackup?: (rawJson: string) => Promise<{
    valid: boolean;
    summary: string;
    errors: string[];
    warnings: string[];
    hasDuplicates: boolean;
    rawPreview: unknown;
  }>;
  onApplyImportBackup?: (
    rawPreview: unknown,
    strategy: 'skip' | 'overwrite' | 'rename',
  ) => Promise<{ applied: boolean; message: string }>;
  onToggleFullscreen: () => Promise<boolean>;
  onNavigate: (screen: ScreenId) => void;
  onBack: () => void;
}

/* ---------- Standardized Settings Primitives ---------- */

function SettingsGroup({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="pt-8 first:pt-2">
      <div className="mb-1 flex items-center gap-4">
        <h2 className="text-[11px] font-medium tracking-[0.14em] uppercase text-[var(--kx-text-muted)] whitespace-nowrap shrink-0">
          {title}
        </h2>
        <div className="h-px flex-1 bg-[var(--kx-border-subtle)]" aria-hidden="true" />
      </div>
      <div className="divide-y divide-[var(--kx-border-subtle)]">{children}</div>
    </section>
  );
}

function SettingRow({
  label,
  description,
  note,
  children,
}: {
  label: string;
  description?: string;
  note?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-2.5">
          <span className="text-[13px] font-medium text-[var(--kx-text-primary)]">{label}</span>
          {note && (
            <span className="text-[10px] font-medium tracking-[0.08em] uppercase text-[var(--kx-text-muted)]">
              {note}
            </span>
          )}
        </div>
        {description && (
          <p className="mt-1 text-xs text-[var(--kx-text-secondary)]">{description}</p>
        )}
      </div>
      <div className="flex shrink-0 items-center sm:justify-end">{children}</div>
    </div>
  );
}

function InfoRow({
  label,
  value,
  mono = false,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-6 py-3">
      <span className="text-xs text-[var(--kx-text-muted)]">{label}</span>
      <span
        className={`text-right text-xs text-[var(--kx-text-primary)] ${
          mono ? 'kx-mono-num' : 'font-medium'
        }`}
      >
        {value}
      </span>
    </div>
  );
}

function SegmentedControl<T extends string>({
  value,
  options,
  ariaLabel,
  onChange,
}: {
  value: T;
  options: { value: T; label: string; disabled?: boolean }[];
  ariaLabel: string;
  onChange: (value: T) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className="inline-flex max-w-full flex-wrap items-center gap-0.5 rounded-[2px] border border-[var(--kx-border-default)] bg-[#101214] p-0.5"
    >
      {options.map((opt) => {
        const active = value === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={opt.disabled}
            onClick={() => onChange(opt.value)}
            className={`h-8 rounded-[1px] px-3 text-[11px] font-medium tracking-[0.06em] uppercase transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
              active
                ? 'bg-[#24292E] text-[var(--kx-accent)]'
                : 'text-[var(--kx-text-secondary)] hover:bg-[#1C2024] hover:text-[var(--kx-text-primary)]'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

function ToggleControl({
  checked,
  ariaLabel,
  disabled,
  onChange,
}: {
  checked: boolean;
  ariaLabel: string;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`inline-flex h-8 w-[84px] items-center justify-between rounded-[2px] border px-3 text-[11px] font-medium tracking-[0.08em] uppercase transition-colors duration-150 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
        checked
          ? 'border-[var(--kx-accent-border)] bg-[var(--kx-accent-soft)] text-[var(--kx-accent)]'
          : 'border-[var(--kx-border-default)] bg-[#101214] text-[var(--kx-text-muted)] hover:border-[var(--kx-border-strong)] hover:text-[var(--kx-text-secondary)]'
      }`}
    >
      <span>{checked ? 'On' : 'Off'}</span>
      <span
        aria-hidden="true"
        className={`h-2 w-2 transition-colors duration-150 ${
          checked ? 'bg-[var(--kx-accent)]' : 'bg-[#495057]'
        }`}
      />
    </button>
  );
}

function SliderControl({
  value,
  min,
  max,
  step,
  suffix,
  ariaLabel,
  onChange,
}: {
  value: number;
  min: number;
  max: number;
  step: number;
  suffix: string;
  ariaLabel: string;
  onChange: (val: number) => void;
}) {
  return (
    <div className="flex w-full items-center gap-4 sm:w-auto">
      <input
        type="range"
        aria-label={ariaLabel}
        className="kx-slider w-full min-w-[140px] sm:w-44"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
      />
      <span className="kx-mono-num w-14 shrink-0 text-right text-xs text-[var(--kx-text-primary)]">
        {suffix === '%' ? `${Math.round(value)}%` : `${value.toFixed(2)}${suffix}`}
      </span>
    </div>
  );
}

function SelectControl<T extends string>({
  value,
  options,
  ariaLabel,
  onChange,
}: {
  value: T;
  options: { value: T; label: string }[];
  ariaLabel: string;
  onChange: (value: T) => void;
}) {
  return (
    <select
      aria-label={ariaLabel}
      value={value}
      onChange={(e) => onChange(e.target.value as T)}
      className="h-9 min-w-[148px] rounded-[2px] border border-[var(--kx-border-default)] bg-[#101214] px-3 text-xs font-medium text-[var(--kx-text-primary)] transition-colors hover:border-[var(--kx-border-strong)] cursor-pointer"
    >
      {options.map((opt) => (
        <option key={opt.value} value={opt.value} className="bg-[#171A1D] text-[#F1F2F0]">
          {opt.label}
        </option>
      ))}
    </select>
  );
}

/* ---------- Option Definitions ---------- */

const QUALITY_OPTIONS: { value: QualityTier; label: string }[] = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'ultra', label: 'Ultra' },
];

const ANISO_OPTIONS: { value: string; label: string }[] = [
  { value: '1', label: 'Off (1×)' },
  { value: '2', label: '2×' },
  { value: '4', label: '4×' },
  { value: '8', label: '8×' },
  { value: '16', label: '16×' },
];

const FPS_OPTIONS: { value: string; label: string }[] = [
  { value: '0', label: 'Uncapped' },
  { value: '30', label: '30 FPS' },
  { value: '60', label: '60 FPS' },
  { value: '120', label: '120 FPS' },
  { value: '144', label: '144 FPS' },
];

const CATEGORY_TITLES: Record<SettingsCategory, { heading: string; subtitle: string }> = {
  graphics: {
    heading: 'Graphics',
    subtitle: 'Rendering backend, image fidelity, lighting, and frame pacing.',
  },
  display: {
    heading: 'Display',
    subtitle: 'Window presentation, viewport dimensions, and interface scale.',
  },
  audio: {
    heading: 'Audio',
    subtitle: 'Level preferences stored for upcoming sound synthesis.',
  },
  controls: {
    heading: 'Controls',
    subtitle: 'Sensitivity tuning, connected devices, and key bindings.',
  },
  gameplay: {
    heading: 'Gameplay',
    subtitle: 'Default camera framing, measurement units, and assistance.',
  },
  system: {
    heading: 'System',
    subtitle: 'Hardware capabilities, runtime details, and local storage.',
  },
};

/* ---------- Main Settings Screen ---------- */

export function Settings({
  settings,
  capabilities,
  rendererStatus,
  onUpdateSettings,
  onResetSettings,
  onClearLocalConfig,
  onExportBackup,
  onPreviewImportBackup,
  onApplyImportBackup,
  onToggleFullscreen,
  onNavigate,
  onBack,
}: SettingsProps) {
  const [activeCategory, setActiveCategory] = useState<SettingsCategory>('graphics');
  const [fullscreenNote, setFullscreenNote] = useState<string | null>(null);
  const [feedbackNote, setFeedbackNote] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [backupMessage, setBackupMessage] = useState<string | null>(null);
  const [importStrategy, setImportStrategy] = useState<'skip' | 'overwrite' | 'rename'>('skip');
  const [importPreview, setImportPreview] = useState<{
    valid: boolean;
    summary: string;
    errors: string[];
    warnings: string[];
    hasDuplicates: boolean;
    rawPreview: unknown;
  } | null>(null);
  const [connectedGamepads, setConnectedGamepads] = useState<string[]>([]);
  const [viewportSize, setViewportSize] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 0,
    h: typeof window !== 'undefined' ? window.innerHeight : 0,
  }));

  useEffect(() => {
    const handleResize = () => setViewportSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    const refreshGamepads = () => {
      if (typeof navigator === 'undefined' || !navigator.getGamepads) {
        setConnectedGamepads([]);
        return;
      }
      const list = navigator
        .getGamepads()
        .filter((pad): pad is Gamepad => pad !== null)
        .map((pad) => pad.id);
      setConnectedGamepads(list);
    };
    refreshGamepads();
    window.addEventListener('gamepadconnected', refreshGamepads);
    window.addEventListener('gamepaddisconnected', refreshGamepads);
    return () => {
      window.removeEventListener('gamepadconnected', refreshGamepads);
      window.removeEventListener('gamepaddisconnected', refreshGamepads);
    };
  }, []);

  // Determine honestly whether current settings differ from defaults
  const isModifiedFromDefaults = useMemo(() => {
    return (
      JSON.stringify(settings.graphics) !== JSON.stringify(DEFAULT_SETTINGS.graphics) ||
      JSON.stringify(settings.display) !== JSON.stringify(DEFAULT_SETTINGS.display) ||
      JSON.stringify(settings.audio) !== JSON.stringify(DEFAULT_SETTINGS.audio) ||
      JSON.stringify(settings.controls) !== JSON.stringify(DEFAULT_SETTINGS.controls) ||
      JSON.stringify(settings.gameplay) !== JSON.stringify(DEFAULT_SETTINGS.gameplay)
    );
  }, [settings]);

  const handleFullscreenClick = async () => {
    const ok = await onToggleFullscreen();
    if (!ok) {
      setFullscreenNote('Fullscreen is restricted by the browser context.');
    } else {
      setFullscreenNote(null);
    }
  };

  const handleReset = () => {
    onResetSettings();
    setConfirmClear(false);
    setFeedbackNote('Settings restored to defaults.');
    window.setTimeout(() => setFeedbackNote(null), 2600);
  };

  const handleClear = () => {
    onClearLocalConfig();
    setConfirmClear(false);
    setFeedbackNote('Local configuration cleared.');
    window.setTimeout(() => setFeedbackNote(null), 2600);
  };

  const isFullscreen =
    typeof document !== 'undefined' && Boolean(document.fullscreenElement);
  const webgpuAvailable = Boolean(capabilities?.webgpuSupported);
  const activeMeta = CATEGORY_TITLES[activeCategory];

  return (
    <div className="kx-screen-enter flex h-full w-full flex-col overflow-x-hidden bg-[#101214]">
      <InternalPageHeader onBack={onBack} />

      <div className="flex flex-1 min-h-0 flex-col overflow-hidden md:flex-row">
        {/* Desktop Left Category Rail */}
        <aside className="hidden w-60 shrink-0 flex-col justify-between border-r border-[var(--kx-border-subtle)] bg-[#14171A] px-5 py-8 md:flex">
          <div>
            <p className="px-3 text-[10px] font-medium tracking-[0.16em] uppercase text-[var(--kx-text-muted)]">
              Settings
            </p>
            <nav aria-label="Settings categories" className="mt-5 flex flex-col gap-0.5">
              {CATEGORIES.map((category) => {
                const active = activeCategory === category.id;
                return (
                  <button
                    key={category.id}
                    type="button"
                    onClick={() => setActiveCategory(category.id)}
                    className={`group flex items-center gap-3 rounded-[2px] px-3 py-2.5 text-left text-xs font-medium tracking-[0.1em] uppercase transition-colors duration-150 cursor-pointer ${
                      active
                        ? 'bg-[#1C2024] text-[var(--kx-text-primary)]'
                        : 'text-[var(--kx-text-muted)] hover:bg-[#171A1D] hover:text-[var(--kx-text-secondary)]'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`h-[1.5px] shrink-0 transition-all duration-150 ${
                        active
                          ? 'w-3.5 bg-[var(--kx-accent)]'
                          : 'w-1.5 bg-transparent group-hover:bg-[var(--kx-border-strong)]'
                      }`}
                    />
                    <span className={active ? 'text-[var(--kx-accent)]' : ''}>
                      {category.label}
                    </span>
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="border-t border-[var(--kx-border-subtle)] px-3 pt-4 text-[11px] text-[var(--kx-text-muted)]">
            <p className="text-[var(--kx-text-secondary)]">Renderer: {rendererStatus.backend}</p>
            <p className="mt-1">Changes persist automatically.</p>
          </div>
        </aside>

        {/* Mobile Compact Horizontally Scrollable Category Bar */}
        <nav
          aria-label="Settings categories"
          className="kx-no-scrollbar flex shrink-0 items-center gap-5 overflow-x-auto border-b border-[var(--kx-border-subtle)] bg-[#14171A] px-5 md:hidden"
        >
          {CATEGORIES.map((category) => {
            const active = activeCategory === category.id;
            return (
              <button
                key={category.id}
                type="button"
                onClick={() => setActiveCategory(category.id)}
                className={`relative py-3 text-[11px] font-medium tracking-[0.1em] uppercase transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'text-[var(--kx-accent)]'
                    : 'text-[var(--kx-text-muted)] hover:text-[var(--kx-text-secondary)]'
                }`}
              >
                {category.label}
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-0 left-0 right-0 h-[2px] bg-[var(--kx-accent)]"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Right Content Column + Restrained Footer */}
        <div className="flex min-h-0 flex-1 flex-col bg-[#101214]">
          <div className="kx-scroll-y flex-1">
            <div
              key={activeCategory}
              className="kx-screen-enter mx-auto w-full max-w-4xl px-5 py-7 sm:px-8 lg:px-12 lg:py-10"
            >
              {/* Category Heading */}
              <header className="pb-6">
                <p className="text-[11px] font-medium tracking-[0.14em] uppercase text-[var(--kx-accent)]">
                  Settings
                </p>
                <h1 className="kx-heading-lg mt-1">{activeMeta.heading}</h1>
                <p className="mt-1.5 text-xs text-[var(--kx-text-secondary)]">
                  {activeMeta.subtitle}
                </p>
              </header>

              {/* GRAPHICS */}
              {activeCategory === 'graphics' && (
                <div>
                  <SettingsGroup title="Rendering">
                    <SettingRow
                      label="Graphics Backend"
                      description={
                        webgpuAvailable
                          ? 'Preferred rendering API. Automatic selects WebGPU with WebGL2 fallback.'
                          : 'WebGPU unavailable in this browser. WebGL2 fallback active.'
                      }
                    >
                      <SegmentedControl<GraphicsBackendPreference>
                        ariaLabel="Graphics Backend"
                        value={settings.graphics.backend}
                        options={[
                          { value: 'auto', label: 'Auto' },
                          { value: 'webgpu', label: 'WebGPU', disabled: !webgpuAvailable },
                          { value: 'webgl2', label: 'WebGL2' },
                        ]}
                        onChange={(backend) =>
                          onUpdateSettings((prev) => ({
                            ...prev,
                            graphics: { ...prev.graphics, backend },
                          }))
                        }
                      />
                    </SettingRow>

                    <SettingRow
                      label="Resolution Scale"
                      description="Internal render resolution relative to display size."
                    >
                      <SliderControl
                        ariaLabel="Resolution Scale"
                        value={settings.graphics.resolutionScale * 100}
                        min={50}
                        max={150}
                        step={5}
                        suffix="%"
                        onChange={(val) =>
                          onUpdateSettings((prev) => ({
                            ...prev,
                            graphics: { ...prev.graphics, resolutionScale: val / 100 },
                          }))
                        }
                      />
                    </SettingRow>

                    <SettingRow
                      label="Overall Quality"
                      description="Master detail preset for the showroom environment."
                    >
                      <SegmentedControl<QualityTier>
                        ariaLabel="Overall Quality"
                        value={settings.graphics.overallQuality}
                        options={QUALITY_OPTIONS}
                        onChange={(overallQuality) =>
                          onUpdateSettings((prev) => ({
                            ...prev,
                            graphics: { ...prev.graphics, overallQuality },
                          }))
                        }
                      />
                    </SettingRow>
                  </SettingsGroup>

                  <SettingsGroup title="Image Quality">
                    <SettingRow
                      label="Anti-Aliasing"
                      note="Applies on restart"
                      description="Edge smoothing mode used when initializing the renderer."
                    >
                      <SegmentedControl<AntiAliasingMode>
                        ariaLabel="Anti-Aliasing"
                        value={settings.graphics.antiAliasing}
                        options={[
                          { value: 'off', label: 'Off' },
                          { value: 'fxaa', label: 'FXAA' },
                          { value: 'msaa4x', label: 'MSAA' },
                        ]}
                        onChange={(antiAliasing) =>
                          onUpdateSettings((prev) => ({
                            ...prev,
                            graphics: { ...prev.graphics, antiAliasing },
                          }))
                        }
                      />
                    </SettingRow>

                    <SettingRow
                      label="Texture Quality"
                      note="Saved"
                      description="Resolution target for upcoming vehicle and map textures."
                    >
                      <SegmentedControl<QualityTier>
                        ariaLabel="Texture Quality"
                        value={settings.graphics.textureQuality}
                        options={QUALITY_OPTIONS}
                        onChange={(textureQuality) =>
                          onUpdateSettings((prev) => ({
                            ...prev,
                            graphics: { ...prev.graphics, textureQuality },
                          }))
                        }
                      />
                    </SettingRow>

                    <SettingRow
                      label="Anisotropic Filtering"
                      description="Sharpness of floor and turntable textures at low angles."
                    >
                      <SelectControl<string>
                        ariaLabel="Anisotropic Filtering"
                        value={String(settings.graphics.anisotropicFiltering)}
                        options={ANISO_OPTIONS}
                        onChange={(val) =>
                          onUpdateSettings((prev) => ({
                            ...prev,
                            graphics: {
                              ...prev.graphics,
                              anisotropicFiltering: Number(val) as AnisotropicLevel,
                            },
                          }))
                        }
                      />
                    </SettingRow>
                  </SettingsGroup>

                  <SettingsGroup title="Lighting and Environment">
                    <SettingRow
                      label="Shadow Quality"
                      description="Density and softness of directional showroom shadows."
                    >
                      <SegmentedControl<QualityTier>
                        ariaLabel="Shadow Quality"
                        value={settings.graphics.shadowQuality}
                        options={QUALITY_OPTIONS}
                        onChange={(shadowQuality) =>
                          onUpdateSettings((prev) => ({
                            ...prev,
                            graphics: { ...prev.graphics, shadowQuality },
                          }))
                        }
                      />
                    </SettingRow>

                    <SettingRow
                      label="Reflection Quality"
                      description="Intensity of studio reflections on metallic paint."
                    >
                      <SegmentedControl<QualityTier>
                        ariaLabel="Reflection Quality"
                        value={settings.graphics.reflectionQuality}
                        options={QUALITY_OPTIONS}
                        onChange={(reflectionQuality) =>
                          onUpdateSettings((prev) => ({
                            ...prev,
                            graphics: { ...prev.graphics, reflectionQuality },
                          }))
                        }
                      />
                    </SettingRow>

                    <SettingRow
                      label="Ambient Occlusion"
                      description="Enhances contact shadows and surface depth."
                    >
                      <ToggleControl
                        ariaLabel="Ambient Occlusion"
                        checked={settings.graphics.ambientOcclusion}
                        onChange={(ambientOcclusion) =>
                          onUpdateSettings((prev) => ({
                            ...prev,
                            graphics: { ...prev.graphics, ambientOcclusion },
                          }))
                        }
                      />
                    </SettingRow>
                  </SettingsGroup>

                  <SettingsGroup title="Performance">
                    <SettingRow
                      label="VSync"
                      note="Browser managed"
                      description="Synchronizes output with your display refresh rate."
                    >
                      <ToggleControl
                        ariaLabel="VSync"
                        checked={settings.graphics.vsync}
                        disabled
                        onChange={() => {}}
                      />
                    </SettingRow>

                    <SettingRow
                      label="Frame Rate Limit"
                      description="Maximum frames rendered per second."
                    >
                      <SelectControl<string>
                        ariaLabel="Frame Rate Limit"
                        value={String(settings.graphics.frameRateLimit)}
                        options={FPS_OPTIONS}
                        onChange={(val) =>
                          onUpdateSettings((prev) => ({
                            ...prev,
                            graphics: { ...prev.graphics, frameRateLimit: Number(val) },
                          }))
                        }
                      />
                    </SettingRow>
                  </SettingsGroup>
                </div>
              )}

              {/* DISPLAY */}
              {activeCategory === 'display' && (
                <div>
                  <SettingsGroup title="Window and Viewport">
                    <SettingRow
                      label="Fullscreen Mode"
                      description="Toggle native fullscreen when allowed by the browser."
                    >
                      <div className="flex flex-col items-start gap-1.5 sm:items-end">
                        <Button variant="secondary" size="sm" onClick={handleFullscreenClick}>
                          {isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
                        </Button>
                        {fullscreenNote && (
                          <span className="text-[11px] text-[#c79a4b]">{fullscreenNote}</span>
                        )}
                      </div>
                    </SettingRow>

                    <SettingRow
                      label="Viewport Resolution"
                      description="Current active browser canvas dimensions."
                    >
                      <span className="kx-mono-num text-xs text-[var(--kx-text-primary)]">
                        {viewportSize.w} × {viewportSize.h} px
                      </span>
                    </SettingRow>

                    <SettingRow
                      label="Window Behaviour"
                      description="Controls rendering when the browser tab loses focus."
                    >
                      <SegmentedControl<WindowBehavior>
                        ariaLabel="Window Behaviour"
                        value={settings.display.windowBehavior}
                        options={[
                          { value: 'focus-pause', label: 'Pause' },
                          { value: 'standard', label: 'Standard' },
                          { value: 'background-active', label: 'Active' },
                        ]}
                        onChange={(windowBehavior) =>
                          onUpdateSettings((prev) => ({
                            ...prev,
                            display: { ...prev.display, windowBehavior },
                          }))
                        }
                      />
                    </SettingRow>
                  </SettingsGroup>

                  <SettingsGroup title="Interface">
                    <SettingRow
                      label="Interface Scaling"
                      description="Adjusts overall text and control scale."
                    >
                      <SliderControl
                        ariaLabel="Interface Scaling"
                        value={settings.display.uiScale * 100}
                        min={85}
                        max={115}
                        step={5}
                        suffix="%"
                        onChange={(val) =>
                          onUpdateSettings((prev) => ({
                            ...prev,
                            display: { ...prev.display, uiScale: val / 100 },
                          }))
                        }
                      />
                    </SettingRow>
                  </SettingsGroup>
                </div>
              )}

              {/* AUDIO */}
              {activeCategory === 'audio' && (
                <div>
                  <div className="mb-2 border border-[var(--kx-border-subtle)] bg-[#171A1D] px-4 py-3 text-xs text-[var(--kx-text-secondary)]">
                    Real-time procedural Web Audio engine active during driving (engine harmonics, shifts, tyres, brakes, and wind). Audio unlocks after your first tap or key press.
                  </div>

                  <SettingsGroup title="Output Levels">
                    <SettingRow label="Mute All Audio" description="Silences driving audio without losing volume levels.">
                      <ToggleControl
                        ariaLabel="Mute All Audio"
                        checked={settings.audio.muted}
                        onChange={(muted) =>
                          onUpdateSettings((prev) => ({
                            ...prev,
                            audio: { ...prev.audio, muted },
                          }))
                        }
                      />
                    </SettingRow>

                    <SettingRow label="Master Volume" description="Global sound output level.">
                      <SliderControl
                        ariaLabel="Master Volume"
                        value={settings.audio.masterVolume}
                        min={0}
                        max={100}
                        step={1}
                        suffix="%"
                        onChange={(masterVolume) =>
                          onUpdateSettings((prev) => ({
                            ...prev,
                            audio: { ...prev.audio, masterVolume },
                          }))
                        }
                      />
                    </SettingRow>

                    <SettingRow label="Engine Volume" description="Powertrain harmonics, intake, and exhaust audio.">
                      <SliderControl
                        ariaLabel="Engine Volume"
                        value={settings.audio.engineVolume}
                        min={0}
                        max={100}
                        step={1}
                        suffix="%"
                        onChange={(engineVolume) =>
                          onUpdateSettings((prev) => ({
                            ...prev,
                            audio: { ...prev.audio, engineVolume },
                          }))
                        }
                      />
                    </SettingRow>

                    <SettingRow
                      label="Effects Volume"
                      description="Gear shifts, tyre slip, braking, and wind audio."
                    >
                      <SliderControl
                        ariaLabel="Effects Volume"
                        value={settings.audio.effectsVolume}
                        min={0}
                        max={100}
                        step={1}
                        suffix="%"
                        onChange={(effectsVolume) =>
                          onUpdateSettings((prev) => ({
                            ...prev,
                            audio: { ...prev.audio, effectsVolume },
                          }))
                        }
                      />
                    </SettingRow>

                    <SettingRow
                      label="Environment Volume"
                      description="Ambient wind, tires, and surface audio."
                    >
                      <SliderControl
                        ariaLabel="Environment Volume"
                        value={settings.audio.environmentVolume}
                        min={0}
                        max={100}
                        step={1}
                        suffix="%"
                        onChange={(environmentVolume) =>
                          onUpdateSettings((prev) => ({
                            ...prev,
                            audio: { ...prev.audio, environmentVolume },
                          }))
                        }
                      />
                    </SettingRow>

                    <SettingRow
                      label="Interface Volume"
                      description="Menu feedback and navigation cues."
                    >
                      <SliderControl
                        ariaLabel="Interface Volume"
                        value={settings.audio.interfaceVolume}
                        min={0}
                        max={100}
                        step={1}
                        suffix="%"
                        onChange={(interfaceVolume) =>
                          onUpdateSettings((prev) => ({
                            ...prev,
                            audio: { ...prev.audio, interfaceVolume },
                          }))
                        }
                      />
                    </SettingRow>
                  </SettingsGroup>
                </div>
              )}

              {/* CONTROLS */}
              {activeCategory === 'controls' && (
                <div>
                  <SettingsGroup title="Sensitivity and Mouse">
                    <SettingRow
                      label="Steering Sensitivity"
                      note="Saved"
                      description="Reserved multiplier for vehicle steering input."
                    >
                      <SliderControl
                        ariaLabel="Steering Sensitivity"
                        value={settings.controls.steeringSensitivity}
                        min={0.2}
                        max={2.0}
                        step={0.05}
                        suffix="×"
                        onChange={(steeringSensitivity) =>
                          onUpdateSettings((prev) => ({
                            ...prev,
                            controls: { ...prev.controls, steeringSensitivity },
                          }))
                        }
                      />
                    </SettingRow>

                    <SettingRow
                      label="Mouse Orbit Speed"
                      description="Rotation speed for the showroom camera."
                    >
                      <SliderControl
                        ariaLabel="Mouse Orbit Speed"
                        value={settings.controls.mouseOrbitSpeed}
                        min={0.4}
                        max={2.0}
                        step={0.05}
                        suffix="×"
                        onChange={(mouseOrbitSpeed) =>
                          onUpdateSettings((prev) => ({
                            ...prev,
                            controls: { ...prev.controls, mouseOrbitSpeed },
                          }))
                        }
                      />
                    </SettingRow>

                    <SettingRow
                      label="Invert Vertical Axis"
                      note="Saved"
                      description="Inverts vertical camera look direction."
                    >
                      <ToggleControl
                        ariaLabel="Invert Vertical Axis"
                        checked={settings.controls.invertMouseVertical}
                        onChange={(invertMouseVertical) =>
                          onUpdateSettings((prev) => ({
                            ...prev,
                            controls: { ...prev.controls, invertMouseVertical },
                          }))
                        }
                      />
                    </SettingRow>
                  </SettingsGroup>

                  <SettingsGroup title="Input Devices">
                    <SettingRow
                      label="Controller Status"
                      description={
                        connectedGamepads.length > 0
                          ? connectedGamepads.join(', ')
                          : 'No controller detected. Press any button to detect.'
                      }
                    >
                      <StatusText
                        tone={connectedGamepads.length > 0 ? 'ok' : 'neutral'}
                        label={
                          connectedGamepads.length > 0
                            ? `${connectedGamepads.length} Connected`
                            : 'None Detected'
                        }
                      />
                    </SettingRow>
                  </SettingsGroup>

                  <SettingsGroup title="Keyboard Bindings">
                    <div className="overflow-x-auto py-3">
                      <table className="w-full min-w-[440px] text-left text-xs">
                        <thead className="border-b border-[var(--kx-border-subtle)] text-[10px] tracking-[0.1em] uppercase text-[var(--kx-text-muted)]">
                          <tr>
                            <th className="py-2.5 pr-4 font-medium">Action</th>
                            <th className="py-2.5 pr-4 font-medium">Primary</th>
                            <th className="py-2.5 pr-4 font-medium">Secondary</th>
                            <th className="py-2.5 text-right font-medium">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--kx-border-subtle)]">
                          {PLANNED_KEY_BINDINGS.map((row) => (
                            <tr key={row.action}>
                              <td className="py-2.5 pr-4 text-[var(--kx-text-primary)]">
                                {row.action}
                              </td>
                              <td className="py-2.5 pr-4 kx-mono-num text-[var(--kx-accent)]">
                                {row.primary}
                              </td>
                              <td className="py-2.5 pr-4 kx-mono-num text-[var(--kx-text-secondary)]">
                                {row.secondary}
                              </td>
                              <td className="py-2.5 text-right text-[var(--kx-text-muted)]">
                                {row.scope}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </SettingsGroup>
                </div>
              )}

              {/* GAMEPLAY */}
              {activeCategory === 'gameplay' && (
                <div>
                  <SettingsGroup title="Presentation">
                    <SettingRow
                      label="Default Camera"
                      description="Starting camera preset when entering the Garage."
                    >
                      <SegmentedControl<CameraDefault>
                        ariaLabel="Default Camera"
                        value={settings.gameplay.cameraDefault}
                        options={[
                          { value: 'orbit-hero', label: '3/4 Hero' },
                          { value: 'studio-front', label: 'Front' },
                          { value: 'low-profile', label: 'Low' },
                        ]}
                        onChange={(cameraDefault) =>
                          onUpdateSettings((prev) => ({
                            ...prev,
                            gameplay: { ...prev.gameplay, cameraDefault },
                          }))
                        }
                      />
                    </SettingRow>

                    <SettingRow
                      label="Speed Units"
                      description="Measurement units used for future speed readouts."
                    >
                      <SegmentedControl<SpeedUnit>
                        ariaLabel="Speed Units"
                        value={settings.gameplay.speedUnit}
                        options={[
                          { value: 'kmh', label: 'km/h' },
                          { value: 'mph', label: 'mph' },
                        ]}
                        onChange={(speedUnit) =>
                          onUpdateSettings((prev) => ({
                            ...prev,
                            gameplay: { ...prev.gameplay, speedUnit },
                          }))
                        }
                      />
                    </SettingRow>
                  </SettingsGroup>

                  <SettingsGroup title="Driving Assistance">
                    <SettingRow
                      label="Anti-Lock Braking (ABS)"
                      note="Saved"
                      description="Default braking lockup prevention preference."
                    >
                      <ToggleControl
                        ariaLabel="Anti-Lock Braking"
                        checked={settings.gameplay.absEnabled}
                        onChange={(absEnabled) =>
                          onUpdateSettings((prev) => ({
                            ...prev,
                            gameplay: { ...prev.gameplay, absEnabled },
                          }))
                        }
                      />
                    </SettingRow>

                    <SettingRow
                      label="Traction Control (TC)"
                      note="Saved"
                      description="Default wheel-slip intervention preference."
                    >
                      <ToggleControl
                        ariaLabel="Traction Control"
                        checked={settings.gameplay.tractionControl}
                        onChange={(tractionControl) =>
                          onUpdateSettings((prev) => ({
                            ...prev,
                            gameplay: { ...prev.gameplay, tractionControl },
                          }))
                        }
                      />
                    </SettingRow>

                    <SettingRow
                      label="Stability Assistance"
                      note="Saved"
                      description="Default yaw stability intervention preference."
                    >
                      <ToggleControl
                        ariaLabel="Stability Assistance"
                        checked={settings.gameplay.stabilityAssist}
                        onChange={(stabilityAssist) =>
                          onUpdateSettings((prev) => ({
                            ...prev,
                            gameplay: { ...prev.gameplay, stabilityAssist },
                          }))
                        }
                      />
                    </SettingRow>
                  </SettingsGroup>
                </div>
              )}

              {/* SYSTEM */}
              {activeCategory === 'system' && (
                <div>
                  <SettingsGroup title="Application and Graphics">
                    <InfoRow label="Application Version" value={`v${APP_VERSION}`} mono />
                    <InfoRow label="Build Stage" value={BUILD_LABEL} />
                    <InfoRow label="Active Rendering Backend" value={rendererStatus.backend} mono />
                    <InfoRow
                      label="WebGPU Compatibility"
                      value={capabilities?.webgpuSupported ? 'Supported' : 'Unavailable'}
                    />
                    <InfoRow
                      label="WebGL2 Compatibility"
                      value={capabilities?.webgl2Supported ? 'Supported' : 'Unavailable'}
                    />
                    <InfoRow
                      label="Graphics Device"
                      value={capabilities?.rendererInfo ?? 'Unavailable'}
                    />
                    <InfoRow
                      label="Graphics Vendor"
                      value={capabilities?.vendorInfo ?? 'Unavailable'}
                    />
                    <InfoRow
                      label="Max Texture Size"
                      value={
                        capabilities?.maxTextureSize ? `${capabilities.maxTextureSize} px` : '—'
                      }
                      mono
                    />
                    <InfoRow
                      label="Device Pixel Ratio"
                      value={`${capabilities?.devicePixelRatio ?? 1}×`}
                      mono
                    />
                    <InfoRow
                      label="Cross-Origin Isolation (SAB)"
                      value={capabilities?.crossOriginIsolated ? 'Enabled' : 'Disabled (Transferable Fallback)'}
                    />
                  </SettingsGroup>

                  <SettingsGroup title="Browser Information">
                    <InfoRow label="Platform" value={capabilities?.platform ?? 'Unavailable'} />
                    <div className="py-3">
                      <p className="text-xs text-[var(--kx-text-muted)]">User Agent</p>
                      <p className="mt-1.5 break-all kx-mono-num text-[11px] leading-relaxed text-[var(--kx-text-secondary)]">
                        {capabilities?.browserAgent ?? 'Unavailable'}
                      </p>
                    </div>
                  </SettingsGroup>

                  <SettingsGroup title="Local Configuration">
                    {onExportBackup && (
                      <SettingRow
                        label="Export Portable Backup"
                        description="Downloads custom engines, vehicle configs, and engineering configs as a checksummed JSON file."
                      >
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={async () => {
                            const msg = await onExportBackup();
                            setBackupMessage(msg ?? 'Export unavailable in this browser context.');
                          }}
                        >
                          Export Backup
                        </Button>
                      </SettingRow>
                    )}

                    {onPreviewImportBackup && onApplyImportBackup && (
                      <SettingRow
                        label="Import Backup"
                        description="Validates structure, integrity checksum, and duplicates before applying changes."
                      >
                        <label className="inline-flex cursor-pointer items-center border border-[var(--kx-border-default)] bg-[#1C2024] px-3 py-1.5 text-xs font-medium text-[var(--kx-text-primary)] transition-colors hover:border-[var(--kx-accent)]">
                          <span>Select JSON File</span>
                          <input
                            type="file"
                            accept="application/json,.json"
                            className="hidden"
                            onChange={async (e) => {
                              const file = e.target.files?.[0];
                              e.target.value = '';
                              if (!file) return;
                              const raw = await file.text();
                              const preview = await onPreviewImportBackup(raw);
                              setImportPreview(preview);
                              setBackupMessage(null);
                            }}
                          />
                        </label>
                      </SettingRow>
                    )}

                    {importPreview && onApplyImportBackup && (
                      <div className="my-3 border border-[var(--kx-border-subtle)] bg-[#131619] p-3.5 text-xs">
                        <p className="font-medium text-[var(--kx-text-primary)]">
                          {importPreview.valid ? 'Backup Preview Ready' : 'Backup Validation Failed'}
                        </p>
                        <p className="mt-1 text-[var(--kx-text-secondary)]">{importPreview.summary}</p>
                        {importPreview.errors.map((err) => (
                          <p key={err} className="mt-1 text-[#e3a09c]">
                            {err}
                          </p>
                        ))}
                        {importPreview.warnings.map((warn) => (
                          <p key={warn} className="mt-1 text-[#d9b372]">
                            {warn}
                          </p>
                        ))}
                        {importPreview.valid && (
                          <div className="mt-3 flex flex-wrap items-center gap-2">
                            {importPreview.hasDuplicates && (
                              <select
                                value={importStrategy}
                                onChange={(e) =>
                                  setImportStrategy(e.target.value as 'skip' | 'overwrite' | 'rename')
                                }
                                className="border border-[var(--kx-border-default)] bg-[#1C2024] px-2 py-1 text-xs text-[var(--kx-text-primary)]"
                              >
                                <option value="skip">Skip Duplicates</option>
                                <option value="rename">Keep Both (Rename)</option>
                                <option value="overwrite">Overwrite Existing</option>
                              </select>
                            )}
                            <Button
                              variant="primary"
                              size="sm"
                              onClick={async () => {
                                const res = await onApplyImportBackup(
                                  importPreview.rawPreview,
                                  importStrategy,
                                );
                                setBackupMessage(res.message);
                                if (res.applied) setImportPreview(null);
                              }}
                            >
                              Apply Import
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setImportPreview(null)}
                            >
                              Cancel
                            </Button>
                          </div>
                        )}
                        {!importPreview.valid && (
                          <div className="mt-3">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setImportPreview(null)}
                            >
                              Dismiss
                            </Button>
                          </div>
                        )}
                      </div>
                    )}

                    {backupMessage && (
                      <p className="py-2 text-xs text-[#6fa985]">{backupMessage}</p>
                    )}

                    <SettingRow
                      label="Clear Stored Data"
                      description="Removes saved KINETRAXIS preferences from browser storage."
                    >
                      {!confirmClear ? (
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => setConfirmClear(true)}
                        >
                          Clear Local Configuration
                        </Button>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs text-[#e3a09c]">Confirm?</span>
                          <Button variant="danger" size="sm" onClick={handleClear}>
                            Clear
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setConfirmClear(false)}
                          >
                            Cancel
                          </Button>
                        </div>
                      )}
                    </SettingRow>
                  </SettingsGroup>
                </div>
              )}
            </div>
          </div>

          {/* Restrained Action Footer */}
          <footer className="flex shrink-0 flex-wrap items-center justify-between gap-4 border-t border-[var(--kx-border-subtle)] bg-[#14171A] px-5 py-3.5 sm:px-8 lg:px-12">
            <div className="text-xs text-[var(--kx-text-muted)]">
              {feedbackNote ? (
                <span className="text-[#6fa985]">{feedbackNote}</span>
              ) : isModifiedFromDefaults ? (
                <span>Changes saved automatically to browser storage</span>
              ) : (
                <span>Default configuration active</span>
              )}
            </div>

            <Button
              variant="secondary"
              size="sm"
              disabled={!isModifiedFromDefaults && !confirmClear}
              onClick={handleReset}
            >
              Reset to Defaults
            </Button>
          </footer>
        </div>
      </div>
    </div>
  );
}
