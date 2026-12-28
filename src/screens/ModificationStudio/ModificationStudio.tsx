import { useEffect, useState } from 'react';
import { ArrowLeft, RotateCcw } from 'lucide-react';
import { VEHICLE_PAINT_FINISHES, getVehicleById } from '../../data/vehicles';
import {
  BODY_SLOTS,
  BRAKE_PLANNED_SLOTS,
  CALIPER_FINISH_OPTIONS,
  ENGINE_SLOTS,
  INTERIOR_SLOTS,
  RIM_FINISH_OPTIONS,
  STUDIO_CATEGORIES,
  STUDIO_PAINT_FINISHES,
  SUSPENSION_SLOTS,
  TRANSMISSION_SLOTS,
  WHEEL_PLANNED_SLOTS,
  isVehicleConfigDefault,
  type CaliperFinishId,
  type RimFinishId,
  type StudioCategoryId,
  type StudioComponentSlot,
  type StudioPaintFinish,
  type VehicleConfiguration,
} from '../../data/customization';
import { Button } from '../../components/buttons/Button';
import { SpecRow } from '../../components/typography/SpecRow';

interface ModificationStudioProps {
  vehicleId: string;
  config: VehicleConfiguration;
  onUpdateConfig: (updater: (prev: VehicleConfiguration) => VehicleConfiguration) => void;
  onResetConfig: () => void;
  onResetCamera: () => void;
  onBackToGarage: () => void;
}

function SlotList({
  slots,
  intro,
}: {
  slots: StudioComponentSlot[];
  intro: string;
}) {
  return (
    <div className="space-y-4">
      <p className="text-xs leading-relaxed text-[var(--kx-text-muted)]">{intro}</p>
      <div className="divide-y divide-[var(--kx-border-subtle)] border-t border-b border-[var(--kx-border-subtle)]">
        {slots.map((slot) => (
          <div key={slot.id} className="flex items-start justify-between gap-3 py-3">
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-[var(--kx-text-primary)]">{slot.label}</p>
              <p className="mt-0.5 text-[11px] text-[var(--kx-text-muted)]">{slot.compatibility}</p>
              <p className="mt-1 font-mono text-[10px] text-[var(--kx-text-muted)]/75">
                {slot.slotKey}
              </p>
            </div>
            <span className="shrink-0 pt-0.5 text-[10px] font-medium tracking-[0.08em] uppercase text-[var(--kx-text-muted)]">
              {slot.status === 'glb-pending' ? 'GLB Pending' : 'Planned'}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function CaliperFinishControl({
  selected,
  onSelect,
}: {
  selected: CaliperFinishId;
  onSelect: (id: CaliperFinishId) => void;
}) {
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <p className="text-[11px] font-medium tracking-[0.1em] uppercase text-[var(--kx-text-secondary)]">
          Brake Caliper Finish
        </p>
        <span className="text-[10px] font-medium tracking-[0.08em] uppercase text-[var(--kx-accent)]">
          Live 3D
        </span>
      </div>
      <div className="mt-2.5 grid grid-cols-2 gap-2">
        {CALIPER_FINISH_OPTIONS.map((option) => {
          const isActive = selected === option.id;
          return (
            <button
              key={option.id}
              type="button"
              onClick={() => onSelect(option.id)}
              aria-pressed={isActive}
              className={`flex h-10 items-center gap-2.5 rounded-[2px] border px-3 text-left transition-colors duration-150 cursor-pointer ${
                isActive
                  ? 'border-[var(--kx-accent)] bg-[#24292E] text-[var(--kx-text-primary)]'
                  : 'border-[var(--kx-border-default)] bg-[#171A1D] text-[var(--kx-text-secondary)] hover:border-[var(--kx-border-strong)] hover:text-[var(--kx-text-primary)]'
              }`}
            >
              <span
                className="h-3.5 w-3.5 shrink-0 rounded-[1px] border border-white/15"
                style={{ backgroundColor: option.hex }}
              />
              <span className="truncate text-[11px] font-medium">{option.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function RimFinishControl({
  selected,
  onSelect,
}: {
  selected: RimFinishId;
  onSelect: (id: RimFinishId) => void;
}) {
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <p className="text-[11px] font-medium tracking-[0.1em] uppercase text-[var(--kx-text-secondary)]">
          Rim Finish
        </p>
        <span className="text-[10px] font-medium tracking-[0.08em] uppercase text-[var(--kx-accent)]">
          Live 3D
        </span>
      </div>
      <div className="mt-2.5 grid grid-cols-2 gap-2">
        {RIM_FINISH_OPTIONS.map((option) => {
          const isActive = selected === option.id;
          return (
            <button
              key={option.id}
              type="button"
              onClick={() => onSelect(option.id)}
              aria-pressed={isActive}
              className={`flex h-10 items-center gap-2.5 rounded-[2px] border px-3 text-left transition-colors duration-150 cursor-pointer ${
                isActive
                  ? 'border-[var(--kx-accent)] bg-[#24292E] text-[var(--kx-text-primary)]'
                  : 'border-[var(--kx-border-default)] bg-[#171A1D] text-[var(--kx-text-secondary)] hover:border-[var(--kx-border-strong)] hover:text-[var(--kx-text-primary)]'
              }`}
            >
              <span
                className="h-3.5 w-3.5 shrink-0 rounded-[1px] border border-white/15"
                style={{ backgroundColor: option.hex }}
              />
              <span className="truncate text-[11px] font-medium">{option.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ModificationStudio({
  vehicleId,
  config,
  onUpdateConfig,
  onResetConfig,
  onResetCamera,
  onBackToGarage,
}: ModificationStudioProps) {
  const vehicle = getVehicleById(vehicleId);
  const [activeCategory, setActiveCategory] = useState<StudioCategoryId>('paint');
  const [statusMessage, setStatusMessage] = useState('Changes auto-save locally');

  useEffect(() => {
    setStatusMessage('Changes auto-save locally');
  }, [vehicleId]);

  const isDefault = isVehicleConfigDefault(config, vehicle);
  const clearcoatPercent = Math.round(config.clearcoat * 100);

  const handleSelectSwatch = (presetId: string, hex: string, finish: StudioPaintFinish) => {
    const presetClearcoat =
      STUDIO_PAINT_FINISHES.find((f) => f.id === finish)?.clearcoat ?? config.clearcoat;
    onUpdateConfig((prev) => ({
      ...prev,
      paintPresetId: presetId,
      paintColor: hex,
      paintFinish: finish,
      clearcoat: presetClearcoat,
      updatedAt: Date.now(),
    }));
    setStatusMessage('Applied · Saved locally');
  };

  const handleCustomColor = (hex: string) => {
    if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return;
    onUpdateConfig((prev) => ({
      ...prev,
      paintPresetId: null,
      paintColor: hex,
      updatedAt: Date.now(),
    }));
    setStatusMessage('Applied · Saved locally');
  };

  const handleFinishChange = (finish: StudioPaintFinish) => {
    const preset = STUDIO_PAINT_FINISHES.find((f) => f.id === finish);
    onUpdateConfig((prev) => ({
      ...prev,
      paintFinish: finish,
      clearcoat: preset ? preset.clearcoat : prev.clearcoat,
      updatedAt: Date.now(),
    }));
    setStatusMessage('Applied · Saved locally');
  };

  const handleClearcoatChange = (percent: number) => {
    onUpdateConfig((prev) => ({
      ...prev,
      clearcoat: Math.max(0, Math.min(1, percent / 100)),
      updatedAt: Date.now(),
    }));
    setStatusMessage('Applied · Saved locally');
  };

  const handleRimFinish = (rimFinish: RimFinishId) => {
    onUpdateConfig((prev) => ({
      ...prev,
      wheelConfiguration: {
        ...prev.wheelConfiguration,
        rimFinish,
      },
      updatedAt: Date.now(),
    }));
    setStatusMessage('Applied · Saved locally');
  };

  const handleCaliperFinish = (caliperFinish: CaliperFinishId) => {
    onUpdateConfig((prev) => ({
      ...prev,
      mechanicalConfiguration: {
        ...prev.mechanicalConfiguration,
        caliperFinish,
      },
      updatedAt: Date.now(),
    }));
    setStatusMessage('Applied · Saved locally');
  };

  const handleReset = () => {
    onResetConfig();
    setStatusMessage('Configuration reset to factory default');
  };

  const activeCategoryMeta = STUDIO_CATEGORIES.find((c) => c.id === activeCategory);

  return (
    <div className="kx-screen-enter pointer-events-none relative z-10 flex h-full w-full flex-col overflow-hidden">
      {/* Studio Top Bar */}
      <header className="pointer-events-auto flex h-14 shrink-0 items-center justify-between gap-4 border-b border-[var(--kx-border-subtle)] bg-[#101214]/92 px-4 backdrop-blur-sm sm:px-6">
        <div className="flex min-w-0 items-center gap-3 sm:gap-4">
          <button
            type="button"
            onClick={onBackToGarage}
            aria-label="Back to Garage"
            className="flex h-9 shrink-0 items-center gap-2 rounded-[2px] border border-[var(--kx-border-subtle)] bg-[#171A1D] px-2.5 text-[11px] font-medium tracking-[0.1em] uppercase text-[var(--kx-text-secondary)] transition-colors hover:border-[var(--kx-accent)] hover:text-[var(--kx-text-primary)] cursor-pointer sm:px-3"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Back to Garage</span>
          </button>

          <div className="min-w-0">
            <p className="truncate text-[10px] font-medium tracking-[0.18em] uppercase text-[var(--kx-accent)]">
              KINETRAXIS Vehicle Modification Studio
            </p>
            <p className="truncate text-xs font-medium text-[var(--kx-text-primary)]">
              {vehicle.name}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onResetCamera}
          className="flex h-9 shrink-0 items-center gap-2 rounded-[2px] border border-[var(--kx-border-subtle)] bg-[#171A1D] px-2.5 text-[11px] font-medium tracking-[0.08em] uppercase text-[var(--kx-text-secondary)] transition-colors hover:border-[var(--kx-border-default)] hover:text-[var(--kx-text-primary)] cursor-pointer sm:px-3"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span className="hidden md:inline">Reset View</span>
        </button>
      </header>

      {/* Main Workspace: Live 3D Viewport + Studio Customization Panel */}
      <div className="relative flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Dominant 3D Preview Viewport Area */}
        <div className="relative flex min-h-[38vh] min-w-0 flex-1 flex-col justify-end p-4 sm:p-6 lg:min-h-0">
          <p className="hidden text-[10px] tracking-[0.14em] uppercase text-[var(--kx-text-muted)]/80 lg:block">
            Drag to orbit · Scroll to zoom · Right-drag to pan · R to reset view
          </p>
        </div>

        {/* Customization Panel (Right rail on desktop, comfortable bottom drawer on mobile) */}
        <aside className="pointer-events-auto flex max-h-[56vh] w-full shrink-0 flex-col border-t border-[var(--kx-border-default)] bg-[#14171A]/95 backdrop-blur-md lg:h-full lg:max-h-none lg:w-[400px] lg:border-t-0 lg:border-l xl:w-[440px]">
          {/* Horizontal Scrollable Category Strip */}
          <nav
            aria-label="Modification categories"
            className="kx-no-scrollbar flex shrink-0 gap-1 overflow-x-auto border-b border-[var(--kx-border-subtle)] px-3 py-2.5 sm:px-4"
          >
            {STUDIO_CATEGORIES.map((category) => {
              const isSelected = activeCategory === category.id;
              return (
                <button
                  key={category.id}
                  type="button"
                  onClick={() => setActiveCategory(category.id)}
                  aria-current={isSelected ? 'page' : undefined}
                  className={`h-8 shrink-0 rounded-[2px] border px-3 text-[11px] font-medium tracking-[0.06em] whitespace-nowrap transition-colors duration-150 cursor-pointer ${
                    isSelected
                      ? 'border-[var(--kx-accent)] bg-[#1C2024] text-[var(--kx-text-primary)]'
                      : 'border-transparent bg-transparent text-[var(--kx-text-secondary)] hover:bg-[#1C2024]/60 hover:text-[var(--kx-text-primary)]'
                  }`}
                >
                  {category.label}
                </button>
              );
            })}
          </nav>

          {/* Active Category Body */}
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-5">
            <div className="mb-4 flex items-baseline justify-between">
              <h2 className="text-sm font-semibold tracking-[0.06em] uppercase text-[var(--kx-text-primary)]">
                {activeCategoryMeta?.label}
              </h2>
              {(activeCategory === 'paint' ||
                activeCategory === 'wheels' ||
                activeCategory === 'brakes') && (
                <span className="text-[10px] font-medium tracking-[0.1em] uppercase text-[var(--kx-accent)]">
                  Live Preview
                </span>
              )}
            </div>

            {activeCategory === 'paint' && (
              <div className="space-y-6">
                {/* Curated Color Swatches */}
                <div>
                  <p className="text-[11px] font-medium tracking-[0.1em] uppercase text-[var(--kx-text-secondary)]">
                    Paint Color
                  </p>
                  <div className="mt-2.5 grid grid-cols-2 gap-2">
                    {VEHICLE_PAINT_FINISHES.map((swatch) => {
                      const isSelected =
                        config.paintColor.toLowerCase() === swatch.hex.toLowerCase();
                      return (
                        <button
                          key={swatch.id}
                          type="button"
                          onClick={() =>
                            handleSelectSwatch(swatch.id, swatch.hex, swatch.surfaceType)
                          }
                          aria-pressed={isSelected}
                          className={`flex h-10 items-center gap-2.5 rounded-[2px] border px-3 text-left transition-colors duration-150 cursor-pointer ${
                            isSelected
                              ? 'border-[var(--kx-accent)] bg-[#24292E] text-[var(--kx-text-primary)]'
                              : 'border-[var(--kx-border-default)] bg-[#171A1D] text-[var(--kx-text-secondary)] hover:border-[var(--kx-border-strong)] hover:text-[var(--kx-text-primary)]'
                          }`}
                        >
                          <span
                            className="h-4 w-4 shrink-0 rounded-[1px] border border-white/15"
                            style={{ backgroundColor: swatch.hex }}
                          />
                          <span className="truncate text-[11px] font-medium">{swatch.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Custom Color Picker */}
                <div className="flex items-center justify-between gap-3 border-t border-b border-[var(--kx-border-subtle)] py-3.5">
                  <div>
                    <p className="text-[11px] font-medium tracking-[0.1em] uppercase text-[var(--kx-text-secondary)]">
                      Custom Paint Color
                    </p>
                    <p className="mt-0.5 font-mono text-xs uppercase text-[var(--kx-text-muted)]">
                      {config.paintColor}
                    </p>
                  </div>
                  <label className="relative flex h-9 cursor-pointer items-center gap-2 rounded-[2px] border border-[var(--kx-border-default)] bg-[#171A1D] px-2.5 transition-colors hover:border-[var(--kx-accent)]">
                    <span
                      className="h-4 w-6 rounded-[1px] border border-white/15"
                      style={{ backgroundColor: config.paintColor }}
                    />
                    <span className="text-[10px] font-medium tracking-[0.08em] uppercase text-[var(--kx-text-secondary)]">
                      Pick
                    </span>
                    <input
                      type="color"
                      aria-label="Custom paint color"
                      value={config.paintColor}
                      onChange={(e) => handleCustomColor(e.target.value)}
                      className="sr-only"
                    />
                  </label>
                </div>

                {/* Surface Finish Selector */}
                <div>
                  <p className="text-[11px] font-medium tracking-[0.1em] uppercase text-[var(--kx-text-secondary)]">
                    Finish Type
                  </p>
                  <div className="mt-2.5 grid grid-cols-4 gap-1.5">
                    {STUDIO_PAINT_FINISHES.map((preset) => {
                      const isActive = config.paintFinish === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => handleFinishChange(preset.id)}
                          aria-pressed={isActive}
                          className={`h-9 rounded-[2px] border text-[11px] font-medium tracking-[0.04em] transition-colors duration-150 cursor-pointer ${
                            isActive
                              ? 'border-[var(--kx-accent)] bg-[#24292E] text-[var(--kx-text-primary)]'
                              : 'border-[var(--kx-border-default)] bg-[#171A1D] text-[var(--kx-text-secondary)] hover:border-[var(--kx-border-strong)] hover:text-[var(--kx-text-primary)]'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                  <p className="mt-2 text-[11px] text-[var(--kx-text-muted)]">
                    {STUDIO_PAINT_FINISHES.find((f) => f.id === config.paintFinish)?.description}
                  </p>
                </div>

                {/* Clearcoat Intensity Slider */}
                <div>
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="kx-clearcoat-slider"
                      className="text-[11px] font-medium tracking-[0.1em] uppercase text-[var(--kx-text-secondary)]"
                    >
                      Clearcoat
                    </label>
                    <span className="font-mono text-xs text-[var(--kx-text-primary)]">
                      {clearcoatPercent}%
                    </span>
                  </div>
                  <input
                    id="kx-clearcoat-slider"
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={clearcoatPercent}
                    onChange={(e) => handleClearcoatChange(Number(e.target.value))}
                    className="mt-2.5 h-1.5 w-full cursor-pointer appearance-none rounded-[1px] bg-[#24292E] accent-[#C7A36A]"
                  />
                </div>
              </div>
            )}

            {activeCategory === 'wheels' && (
              <div className="space-y-6">
                <RimFinishControl
                  selected={config.wheelConfiguration.rimFinish}
                  onSelect={handleRimFinish}
                />
                <CaliperFinishControl
                  selected={config.mechanicalConfiguration.caliperFinish}
                  onSelect={handleCaliperFinish}
                />
                <div className="pt-1">
                  <SlotList
                    slots={WHEEL_PLANNED_SLOTS}
                    intro="Rim and brake caliper finishes update live on the current placeholder geometry. Modular wheel meshes, sizing, and tyre compounds require future GLB assets and the tire simulation runtime."
                  />
                </div>
              </div>
            )}

            {activeCategory === 'body' && (
              <SlotList
                slots={BODY_SLOTS}
                intro="Body panel slots are registered to stable GLB/glTF attachment node keys. Swappable exterior geometry is not yet bundled for this placeholder chassis."
              />
            )}

            {activeCategory === 'engine' && (
              <div className="space-y-5">
                <div className="divide-y divide-[var(--kx-border-subtle)] border-t border-b border-[var(--kx-border-subtle)]">
                  <SpecRow label="Reference Layout" value={vehicle.specs.layout} />
                  <SpecRow label="Reference Output" value={`${vehicle.specs.powerHp} hp`} />
                  <SpecRow
                    label="Curb Mass"
                    value={`${vehicle.specs.massKg.toLocaleString()} kg`}
                  />
                </div>
                <SlotList
                  slots={ENGINE_SLOTS}
                  intro="Powertrain modifications are mapped below as planned configuration slots. Vehicle physics and drivetrain solvers are not active in this milestone."
                />
              </div>
            )}

            {activeCategory === 'transmission' && (
              <div className="space-y-5">
                <div className="divide-y divide-[var(--kx-border-subtle)] border-t border-b border-[var(--kx-border-subtle)]">
                  <SpecRow label="Stock Gearbox" value={vehicle.specs.transmission} />
                  <SpecRow label="Drivetrain" value={vehicle.specs.drivetrain} />
                </div>
                <SlotList
                  slots={TRANSMISSION_SLOTS}
                  intro="Gearbox types, ratios, and differential locks are structured here for the upcoming drivetrain simulation milestone."
                />
              </div>
            )}

            {activeCategory === 'suspension' && (
              <SlotList
                slots={SUSPENSION_SLOTS}
                intro="Ride height, spring/damper tuning, and alignment controls are reserved for the kinematics and physics solver milestone."
              />
            )}

            {activeCategory === 'brakes' && (
              <div className="space-y-6">
                <CaliperFinishControl
                  selected={config.mechanicalConfiguration.caliperFinish}
                  onSelect={handleCaliperFinish}
                />
                <SlotList
                  slots={BRAKE_PLANNED_SLOTS}
                  intro="Caliper finish updates live on the 3D showroom chassis and syncs with the Wheels & Tyres tab. Brake disc, pad, and bias modeling require the physics runtime."
                />
              </div>
            )}

            {activeCategory === 'interior' && (
              <SlotList
                slots={INTERIOR_SLOTS}
                intro="Cabin slots are defined for future modular GLB interior packs. The current exterior showroom chassis does not include a modeled interior."
              />
            )}
          </div>

          {/* Studio Footer: Auto-save status, Reset Configuration & Back to Garage */}
          <div className="shrink-0 space-y-3 border-t border-[var(--kx-border-subtle)] bg-[#101214]/90 px-4 py-3.5 sm:px-5">
            <p className="text-[11px] text-[var(--kx-text-muted)]" aria-live="polite">
              {statusMessage}
            </p>
            <div className="flex items-center gap-2.5">
              <Button
                variant="secondary"
                size="md"
                onClick={handleReset}
                disabled={isDefault}
                className="flex-1"
              >
                Reset Configuration
              </Button>
              <Button variant="ghost" size="md" onClick={onBackToGarage}>
                Done
              </Button>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
