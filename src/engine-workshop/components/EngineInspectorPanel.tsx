import { useMemo } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Crosshair,
  Eye,
  EyeOff,
  Link2,
  RefreshCw,
  X,
  XCircle,
} from 'lucide-react';
import type { EngineArchitectureSpec } from '../../engine/architecture/engineArchitectures';
import {
  type CalculatedEngineMetrics,
  type EngineWorkshopConfig,
  type InductionType,
} from '../../engine/library/EngineLibraryTypes';
import type { EngineKinematicSimulationState } from '../../engine/kinematics/engineKinematics';
import { ENGINEERING_MATERIALS } from '../../engineering/core/materials';
import { m3ToCc, metresToMm } from '../../engineering/core/units';
import type { ComponentRegistry } from '../../engineering/vehicle/registry/ComponentRegistry';
import { createKx01BaselineAssemblyGraph } from '../../engineering/vehicle/definitions/kx01Roadster';
import { Button } from '../../components/buttons/Button';
import { SpecRow } from '../../components/typography/SpecRow';
import {
  CONNECTED_SLOTS,
  SLOT_COMPONENT_TYPE,
  getSlotDisplayLabel,
} from '../engineAssemblyMeta';
import {
  compileWorkshopDrivetrainProfile,
  compileWorkshopEngineProfile,
  resolveFuelId,
  resolveInductionMode,
} from '../../engine/performance/EnginePerformanceBridge';
import { DRIVETRAIN_PRESET_LIST } from '../../engineering/drivetrain/DifferentialDefinition';
import { MS_TO_KMH, calculateVehicleSpeedMS } from '../../engineering/drivetrain/VehicleSpeedCalculator';
import { evaluateEngineOperatingPoint } from '../../engineering/engine/performance/EngineOperatingPoint';
import {
  kgPerSToKgPerHour,
  wattsToKw,
  wattsToMechanicalHp,
  wattsToMetricPs,
} from '../../engineering/engine/performance/PerformanceTypes';
import { FUEL_LIST } from '../../engineering/engine/thermodynamics/FuelModel';
import type { FuelId } from '../../engineering/engine/thermodynamics/ThermodynamicTypes';
import type { InductionType as Phase1InductionType } from '../../engineering/engine/induction/InductionTypes';
import { PerformanceCurveChart } from './PerformanceCurveChart';

export type InspectorTab = 'inspect' | 'replace' | 'configure' | 'specs' | 'testing';

interface EngineInspectorPanelProps {
  tab: InspectorTab;
  arch: EngineArchitectureSpec;
  config: EngineWorkshopConfig;
  metrics: CalculatedEngineMetrics;
  registry: ComponentRegistry;
  selectedSlotId: string | null;
  isolatedSlotId: string | null;
  showConnected: boolean;
  hiddenSlots: Set<string>;
  rpm: number;
  throttle: number;
  simSnapshot: EngineKinematicSimulationState;
  onChangeTab: (tab: InspectorTab) => void;
  onSelectSlot: (slotId: string | null) => void;
  onToggleHiddenSlot: (slotId: string) => void;
  onToggleIsolateSlot: (slotId: string) => void;
  onToggleShowConnected: () => void;
  onInstallCandidate: (slotId: string, candidateId: string) => void;
  onUpdateConfigField: (mutator: (draft: EngineWorkshopConfig) => void) => void;
  onChangeRpm: (rpm: number) => void;
  onChangeThrottle: (throttle: number) => void;
  onScrubCycleAngle: (deg: number) => void;
  onCloseMobile?: () => void;
}

const TABS: { id: InspectorTab; label: string }[] = [
  { id: 'inspect', label: 'Inspect' },
  { id: 'replace', label: 'Replace' },
  { id: 'configure', label: 'Configure' },
  { id: 'specs', label: 'Specs' },
  { id: 'testing', label: 'Testing' },
];

function NumberSlider({
  label,
  value,
  unit,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number;
  unit: string;
  min: number;
  max: number;
  step: number;
  onChange: (next: number) => void;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-[var(--kx-text-secondary)]">{label}</span>
        <span className="font-mono tabular-nums text-[var(--kx-text-primary)]">
          {Number.isInteger(step) ? value : value.toFixed(step < 0.1 ? 2 : 1)} {unit}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-1.5 w-full cursor-pointer appearance-none rounded-[1px] bg-[#24292E] accent-[#C7A36A]"
      />
    </div>
  );
}

export function EngineInspectorPanel({
  tab,
  arch,
  config,
  metrics,
  registry,
  selectedSlotId,
  isolatedSlotId,
  showConnected,
  hiddenSlots,
  rpm,
  throttle,
  simSnapshot,
  onChangeTab,
  onSelectSlot,
  onToggleHiddenSlot,
  onToggleIsolateSlot,
  onToggleShowConnected,
  onInstallCandidate,
  onUpdateConfigField,
  onChangeRpm,
  onChangeThrottle,
  onScrubCycleAngle,
  onCloseMobile,
}: EngineInspectorPanelProps) {
  const activeComponentId = selectedSlotId ? (config.installedSubsystems[selectedSlotId] ?? null) : null;
  const activeComponent = activeComponentId ? registry.get(activeComponentId) : undefined;
  const activeMaterial = activeComponent ? ENGINEERING_MATERIALS[activeComponent.materialId] : undefined;
  const connectedSlots = selectedSlotId ? (CONNECTED_SLOTS[selectedSlotId] ?? []) : [];

  const replacementSlot = selectedSlotId ?? 'engine.pistons';
  const replacementCandidates = useMemo(() => {
    const targetType = SLOT_COMPONENT_TYPE[replacementSlot];
    if (!targetType) return [];
    return registry.getByType(targetType);
  }, [replacementSlot, registry]);

  const evaluateCandidate = (candidateId: string) => {
    const graph = createKx01BaselineAssemblyGraph(registry);
    for (const [slotId, compId] of Object.entries(config.installedSubsystems)) {
      const node = graph.getNode(slotId);
      if (node && compId && registry.has(compId)) {
        node.componentId = compId;
      }
    }
    return graph.validateInstall(replacementSlot, candidateId);
  };

  // Current dynamic mean piston speed at active RPM
  const currentMeanPistonSpeedMS = arch.isRotary
    ? 0
    : (2 * config.crankshaft.strokeM * rpm) / 60;

  // Phase 1 compiled mean-value performance & drivetrain profiles
  const { blueprint, profile } = useMemo(
    () => compileWorkshopEngineProfile(config, arch),
    [config, arch],
  );
  const drivetrainProfile = useMemo(
    () => compileWorkshopDrivetrainProfile(config, profile),
    [config, profile],
  );
  const livePoint = useMemo(() => {
    const clampedRpm = Math.max(0, Math.min(profile.overRevLimitRpm, rpm));
    const clampedThrottle = Math.max(0, Math.min(1, throttle / 100));
    return evaluateEngineOperatingPoint(blueprint, clampedRpm, clampedThrottle);
  }, [blueprint, profile.overRevLimitRpm, rpm, throttle]);

  const activeFuelId = resolveFuelId(config);
  const activeInductionMode = resolveInductionMode(config);
  const statusBadgeColor = (status: string) =>
    status === 'SAFE_WITHIN_MODEL'
      ? 'text-[#7ab88c]'
      : status === 'CAUTION'
        ? 'text-[#d9a650]'
        : status === 'LIMIT_EXCEEDED'
          ? 'text-[#d17873]'
          : 'text-[var(--kx-text-muted)]';

  return (
    <div className="flex h-full flex-col bg-[#14171A] text-[var(--kx-text-primary)]">
      {/* Consistent unified 5-tab secondary nav */}
      <div className="flex shrink-0 items-center justify-between border-b border-[var(--kx-border-subtle)] px-2.5">
        <nav
          role="tablist"
          aria-label="Inspector sections"
          className="kx-no-scrollbar flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto py-1.5"
        >
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => onChangeTab(item.id)}
              className={`h-8 shrink-0 whitespace-nowrap rounded-[2px] px-2.5 text-[11px] font-medium transition-colors cursor-pointer ${
                tab === item.id
                  ? 'bg-[#24292E] text-[var(--kx-accent)]'
                  : 'text-[var(--kx-text-secondary)] hover:bg-[#1C2024] hover:text-[var(--kx-text-primary)]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>
        {onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close inspector"
            className="ml-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-[2px] text-[var(--kx-text-secondary)] hover:bg-[#1C2024] lg:hidden cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="kx-scroll-y min-h-0 flex-1 px-4 py-4">
        {/* ================= INSPECT TAB ================= */}
        {tab === 'inspect' && !selectedSlotId && (
          <div className="space-y-5">
            <div>
              <p className="text-[11px] font-medium text-[var(--kx-accent)]">Engine Overview</p>
              <h3 className="mt-1 text-base font-semibold text-[var(--kx-text-primary)]">{arch.label}</h3>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--kx-text-secondary)]">
                {arch.summary}
              </p>
            </div>

            <div className="divide-y divide-[var(--kx-border-subtle)] border-t border-b border-[var(--kx-border-subtle)]">
              <SpecRow label="Architecture" value={arch.arrangement} />
              <SpecRow
                label={arch.isRotary ? 'Rotors' : 'Cylinders'}
                value={String(arch.cylinderOrRotorCount)}
              />
              <SpecRow label="Displacement" value={`${m3ToCc(metrics.totalDisplacementM3).toFixed(1)} cc`} />
              {!arch.isRotary && (
                <>
                  <SpecRow label="Bore" value={`${metresToMm(config.block.boreM).toFixed(1)} mm`} />
                  <SpecRow label="Stroke" value={`${metresToMm(config.crankshaft.strokeM).toFixed(1)} mm`} />
                </>
              )}
              <SpecRow label="Compression Ratio" value={`${metrics.compressionRatio.toFixed(2)} : 1`} />
              <SpecRow label="Firing Order" value={arch.firingOrder.join(' - ')} />
              <SpecRow label="Estimated Mass" value={`${metrics.estimatedTotalMassKg.toFixed(1)} kg`} />
              <SpecRow label="Induction" value={config.induction.type.replace(/-/g, ' ')} />
            </div>

            <p className="text-xs text-[var(--kx-text-muted)]">
              Select any component in the Assembly Explorer or click directly on the 3D engine to inspect its material, dimensions, connections, and compatible replacements.
            </p>
          </div>
        )}

        {tab === 'inspect' && selectedSlotId && (
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[11px] font-medium text-[var(--kx-accent)]">
                  {activeComponent?.category.replace(/_/g, ' ') ?? 'Assembly Component'}
                </p>
                <h3 className="mt-0.5 text-sm font-semibold text-[var(--kx-text-primary)]">
                  {activeComponent?.name ?? getSlotDisplayLabel(selectedSlotId, arch.isRotary)}
                </h3>
                <p className="mt-0.5 truncate font-mono text-[10.5px] text-[var(--kx-text-muted)]">
                  {activeComponent?.id ?? selectedSlotId}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onSelectSlot(null)}
                title="Clear selection"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[2px] text-[var(--kx-text-muted)] hover:bg-[#1C2024] hover:text-[var(--kx-text-primary)] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            {activeComponent && (
              <p className="text-xs leading-relaxed text-[var(--kx-text-secondary)]">
                {activeComponent.visualMetadata.inspectionDescription}
              </p>
            )}

            {/* Quick component actions */}
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => onToggleIsolateSlot(selectedSlotId)}
                className={`flex h-8 items-center justify-center gap-1 rounded-[2px] border text-[11px] font-medium cursor-pointer ${
                  isolatedSlotId === selectedSlotId
                    ? 'border-[var(--kx-accent)] bg-[#24292E] text-[var(--kx-accent)]'
                    : 'border-[var(--kx-border-subtle)] bg-[#171A1D] text-[var(--kx-text-secondary)] hover:text-[var(--kx-text-primary)]'
                }`}
              >
                <Crosshair className="h-3 w-3" />
                <span>{isolatedSlotId === selectedSlotId ? 'All' : 'Isolate'}</span>
              </button>
              <button
                type="button"
                onClick={() => onToggleHiddenSlot(selectedSlotId)}
                className="flex h-8 items-center justify-center gap-1 rounded-[2px] border border-[var(--kx-border-subtle)] bg-[#171A1D] text-[11px] font-medium text-[var(--kx-text-secondary)] hover:text-[var(--kx-text-primary)] cursor-pointer"
              >
                {hiddenSlots.has(selectedSlotId) ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
                <span>{hiddenSlots.has(selectedSlotId) ? 'Show' : 'Hide'}</span>
              </button>
              <button
                type="button"
                onClick={onToggleShowConnected}
                className={`flex h-8 items-center justify-center gap-1 rounded-[2px] border text-[11px] font-medium cursor-pointer ${
                  showConnected
                    ? 'border-[var(--kx-accent)] bg-[#24292E] text-[var(--kx-accent)]'
                    : 'border-[var(--kx-border-subtle)] bg-[#171A1D] text-[var(--kx-text-secondary)] hover:text-[var(--kx-text-primary)]'
                }`}
              >
                <Link2 className="h-3 w-3" />
                <span>Links</span>
              </button>
            </div>

            {/* Core Registry Properties */}
            <div className="divide-y divide-[var(--kx-border-subtle)] border-t border-b border-[var(--kx-border-subtle)]">
              <SpecRow
                label="Category"
                value={activeComponent?.componentType.replace(/_/g, ' ') ?? 'Architecture stand-in'}
              />
              <SpecRow
                label="Material"
                value={activeMaterial?.name ?? activeComponent?.materialId ?? (selectedSlotId === 'engine.block' ? ENGINEERING_MATERIALS[config.block.materialId]?.name ?? config.block.materialId : 'Configured alloy')}
              />
              {activeComponent && (
                <>
                  <SpecRow label="Mass" value={`${activeComponent.mass.value.toFixed(2)} kg`} />
                  <SpecRow
                    label="Envelope"
                    value={`${metresToMm(activeComponent.dimensions.length.value).toFixed(0)} × ${metresToMm(activeComponent.dimensions.width.value).toFixed(0)} × ${metresToMm(activeComponent.dimensions.height.value).toFixed(0)} mm`}
                  />
                  <SpecRow label="Asset Status" value={activeComponent.availability.replace(/_/g, ' ')} />
                </>
              )}

              {/* Real domain-specific engineering rows for key subsystems */}
              {selectedSlotId === 'engine.pistons' && !arch.isRotary && (
                <>
                  <SpecRow label="Cylinder Count" value={String(arch.cylinderOrRotorCount)} />
                  <SpecRow label="Piston Diameter" value={`${metresToMm(config.piston.diameterM).toFixed(1)} mm`} />
                  <SpecRow label="Bore Compatibility" value={`${metresToMm(config.block.boreM).toFixed(1)} mm bore`} />
                  <SpecRow label="Compression Height" value={`${metresToMm(config.piston.compressionHeightM).toFixed(1)} mm`} />
                  <SpecRow label="Mass (each)" value={`${config.piston.massKg.toFixed(2)} kg`} />
                  <SpecRow label="Ring Pack" value={`${config.piston.ringCount}-ring configuration`} />
                  <SpecRow label="Wrist-Pin Diameter" value={`${metresToMm(config.piston.wristPinDiameterM).toFixed(1)} mm`} />
                </>
              )}

              {selectedSlotId === 'engine.crankshaft' && !arch.isRotary && (
                <>
                  <SpecRow label="Main Journal" value={`${metresToMm(config.crankshaft.mainJournalDiameterM).toFixed(1)} mm`} />
                  <SpecRow label="Stroke" value={`${metresToMm(config.crankshaft.strokeM).toFixed(1)} mm`} />
                  <SpecRow label="Crankpin Dia." value={`${metresToMm(config.connectingRod.bigEndDiameterM).toFixed(1)} mm`} />
                  <SpecRow label="Rotational Inertia" value={`${metrics.estimatedRotationalInertiaKgM2.toFixed(3)} kg·m²`} />
                  <SpecRow label="Flywheel Mass" value={`${config.crankshaft.flywheelMassKg.toFixed(1)} kg`} />
                </>
              )}

              {selectedSlotId === 'engine.connecting_rods' && !arch.isRotary && (
                <>
                  <SpecRow label="Center-to-Center" value={`${metresToMm(config.connectingRod.lengthM).toFixed(1)} mm`} />
                  <SpecRow label="Big End Dia." value={`${metresToMm(config.connectingRod.bigEndDiameterM).toFixed(1)} mm`} />
                  <SpecRow label="Small End Dia." value={`${metresToMm(config.connectingRod.smallEndDiameterM).toFixed(1)} mm`} />
                  <SpecRow label="Rod Mass (each)" value={`${config.connectingRod.massKg.toFixed(2)} kg`} />
                  <SpecRow label="Rod / Stroke" value={metrics.rodToStrokeRatio?.toFixed(3) ?? '—'} />
                </>
              )}
            </div>

            {!activeComponent && arch.family !== 'I4' && (
              <p className="text-xs leading-relaxed text-[var(--kx-text-muted)]">
                This {arch.label} layout renders architecture-accurate parametric stand-in geometry. Dedicated modular component registry entries are authored for the KX-01 Inline-4 reference engine.
              </p>
            )}

            {/* Connected components */}
            {connectedSlots.length > 0 && (
              <div className="space-y-2">
                <p className="text-[11px] font-medium text-[var(--kx-text-secondary)]">
                  Connected Components
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {connectedSlots.map((relSlot) => (
                    <button
                      key={relSlot}
                      type="button"
                      onClick={() => onSelectSlot(relSlot)}
                      className="rounded-[2px] border border-[var(--kx-border-subtle)] bg-[#171A1D] px-2 py-1 text-[11px] text-[var(--kx-text-secondary)] hover:border-[var(--kx-accent)] hover:text-[var(--kx-text-primary)] cursor-pointer"
                    >
                      {getSlotDisplayLabel(relSlot, arch.isRotary)}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <Button variant="primary" size="sm" onClick={() => onChangeTab('replace')} className="w-full">
              <RefreshCw className="h-3.5 w-3.5" />
              <span>View Compatible Replacements</span>
            </Button>
          </div>
        )}

        {/* ================= REPLACE TAB ================= */}
        {tab === 'replace' && (
          <div className="space-y-3">
            <div>
              <p className="text-[11px] font-medium text-[var(--kx-accent)]">Component Replacement</p>
              <p className="mt-0.5 text-xs text-[var(--kx-text-secondary)]">
                {getSlotDisplayLabel(replacementSlot, arch.isRotary)}
              </p>
            </div>
            {replacementCandidates.length === 0 ? (
              <p className="text-xs text-[var(--kx-text-muted)]">
                No interchangeable catalog variants are registered for this subsystem yet.
              </p>
            ) : (
              <div className="space-y-2.5">
                {replacementCandidates.map((cand) => {
                  const check = evaluateCandidate(cand.id);
                  const isCurrent = config.installedSubsystems[replacementSlot] === cand.id;
                  const status = 'status' in check ? check.status : 'INCOMPATIBLE';
                  const StatusIcon =
                    status === 'COMPATIBLE'
                      ? CheckCircle2
                      : status === 'COMPATIBLE_WITH_WARNINGS'
                        ? AlertTriangle
                        : XCircle;
                  const statusColor =
                    status === 'COMPATIBLE'
                      ? 'text-[var(--kx-accent)]'
                      : status === 'COMPATIBLE_WITH_WARNINGS'
                        ? 'text-[#d9a650]'
                        : 'text-[#d17873]';
                  return (
                    <div
                      key={cand.id}
                      className={`rounded-[2px] border p-3 ${
                        isCurrent
                          ? 'border-[var(--kx-accent)] bg-[#1C2024]'
                          : 'border-[var(--kx-border-subtle)] bg-[#171A1D]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-[var(--kx-text-primary)]">{cand.name}</p>
                          <p className="truncate font-mono text-[10px] text-[var(--kx-text-muted)]">{cand.id}</p>
                        </div>
                        <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--kx-text-secondary)]">
                          {cand.mass.value.toFixed(2)} kg
                        </span>
                      </div>
                      <p className={`mt-2 flex items-center gap-1.5 text-[10.5px] font-medium ${statusColor}`}>
                        <StatusIcon className="h-3.5 w-3.5 shrink-0" />
                        <span>{status.replace(/_/g, ' ')}</span>
                      </p>
                      {'issues' in check && check.issues.length > 0 && (
                        <ul className="mt-1.5 space-y-1 text-[11px] leading-snug text-[var(--kx-text-secondary)]">
                          {check.issues.map((iss, i) => (
                            <li key={`${iss.code}-${i}`}>{iss.message}</li>
                          ))}
                        </ul>
                      )}
                      <div className="mt-3">
                        <Button
                          variant={isCurrent ? 'ghost' : 'secondary'}
                          size="sm"
                          disabled={isCurrent}
                          onClick={() => onInstallCandidate(replacementSlot, cand.id)}
                          className="w-full"
                        >
                          {isCurrent ? 'Installed' : 'Validate & Install'}
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ================= CONFIGURE TAB ================= */}
        {tab === 'configure' && (
          <div className="space-y-5">
            {!arch.isRotary ? (
              <>
                <div className="space-y-3.5">
                  <p className="text-[11px] font-medium text-[var(--kx-accent)]">Block & Rotating Assembly</p>
                  <NumberSlider
                    label="Cylinder Bore"
                    value={metresToMm(config.block.boreM)}
                    unit="mm"
                    min={70}
                    max={105}
                    step={0.5}
                    onChange={(mm) =>
                      onUpdateConfigField((d) => {
                        d.block.boreM = mm / 1000;
                        d.piston.diameterM = mm / 1000;
                      })
                    }
                  />
                  <NumberSlider
                    label="Stroke"
                    value={metresToMm(config.crankshaft.strokeM)}
                    unit="mm"
                    min={60}
                    max={105}
                    step={0.5}
                    onChange={(mm) =>
                      onUpdateConfigField((d) => {
                        d.crankshaft.strokeM = mm / 1000;
                      })
                    }
                  />
                  <NumberSlider
                    label="Connecting Rod Length"
                    value={metresToMm(config.connectingRod.lengthM)}
                    unit="mm"
                    min={115}
                    max={180}
                    step={1}
                    onChange={(mm) =>
                      onUpdateConfigField((d) => {
                        d.connectingRod.lengthM = mm / 1000;
                      })
                    }
                  />
                  <NumberSlider
                    label="Target Compression Ratio"
                    value={config.piston.targetCompressionRatio}
                    unit=":1"
                    min={8.0}
                    max={13.5}
                    step={0.1}
                    onChange={(v) =>
                      onUpdateConfigField((d) => {
                        d.piston.targetCompressionRatio = v;
                      })
                    }
                  />
                  <div className="grid grid-cols-2 gap-1.5 pt-1">
                    {(['ALUMINUM_A356_CAST', 'CAST_IRON_GREY'] as const).map((mat) => (
                      <button
                        key={mat}
                        type="button"
                        onClick={() =>
                          onUpdateConfigField((d) => {
                            d.block.materialId = mat;
                          })
                        }
                        className={`h-8 rounded-[2px] border text-[11px] font-medium cursor-pointer ${
                          config.block.materialId === mat
                            ? 'border-[var(--kx-accent)] bg-[#24292E] text-[var(--kx-text-primary)]'
                            : 'border-[var(--kx-border-subtle)] bg-[#171A1D] text-[var(--kx-text-secondary)]'
                        }`}
                      >
                        {mat === 'CAST_IRON_GREY' ? 'Cast Iron' : 'Aluminum'}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-3.5 border-t border-[var(--kx-border-subtle)] pt-4">
                  <p className="text-[11px] font-medium text-[var(--kx-accent)]">Valvetrain & Mass</p>
                  <NumberSlider
                    label="Intake Valve Lift"
                    value={metresToMm(config.valvetrain.intakeValveLiftM)}
                    unit="mm"
                    min={6}
                    max={14}
                    step={0.2}
                    onChange={(mm) =>
                      onUpdateConfigField((d) => {
                        d.valvetrain.intakeValveLiftM = mm / 1000;
                      })
                    }
                  />
                  <NumberSlider
                    label="Piston Mass (each)"
                    value={config.piston.massKg}
                    unit="kg"
                    min={0.22}
                    max={0.65}
                    step={0.01}
                    onChange={(v) =>
                      onUpdateConfigField((d) => {
                        d.piston.massKg = v;
                      })
                    }
                  />
                  <NumberSlider
                    label="Flywheel Mass"
                    value={config.crankshaft.flywheelMassKg}
                    unit="kg"
                    min={3.0}
                    max={16.0}
                    step={0.2}
                    onChange={(v) =>
                      onUpdateConfigField((d) => {
                        d.crankshaft.flywheelMassKg = v;
                      })
                    }
                  />
                </div>
              </>
            ) : (
              <p className="text-xs leading-relaxed text-[var(--kx-text-secondary)]">
                Twin-rotor epitrochoid geometry uses R = 105 mm, e = 15 mm, W = 80 mm with an exact 3:1 eccentric-shaft-to-rotor ratio.
              </p>
            )}

            <div className="space-y-3.5 border-t border-[var(--kx-border-subtle)] pt-4">
              <p className="text-[11px] font-medium text-[var(--kx-accent)]">Induction & Combustion</p>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    ['naturally-aspirated', 'NA'],
                    ['single-turbo', '1x Turbo'],
                    ['twin-turbo', '2x Turbo'],
                    ['supercharged', 'Superch.'],
                    ['twincharged', 'Twinch.'],
                  ] as [Phase1InductionType, string][]
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() =>
                      onUpdateConfigField((d) => {
                        d.induction.advancedType = id;
                        d.induction.type =
                          id === 'naturally-aspirated'
                            ? 'naturally-aspirated'
                            : id === 'supercharged'
                              ? 'supercharged'
                              : ('turbocharged' as InductionType);
                        d.induction.targetBoostPa = id === 'naturally-aspirated' ? 0 : 90_000;
                        d.induction.wastegateLimitPa = id === 'naturally-aspirated' ? 0 : 180_000;
                        d.supportingSystems.coolingCapacityWatts =
                          id === 'naturally-aspirated' ? 85_000 : 130_000;
                      })
                    }
                    className={`h-8 rounded-[2px] border text-[11px] font-medium cursor-pointer ${
                      activeInductionMode === id
                        ? 'border-[var(--kx-accent)] bg-[#24292E] text-[var(--kx-text-primary)]'
                        : 'border-[var(--kx-border-subtle)] bg-[#171A1D] text-[var(--kx-text-secondary)]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {activeInductionMode !== 'naturally-aspirated' && (
                <>
                  <NumberSlider
                    label="Target Boost"
                    value={config.induction.targetBoostPa / 100_000}
                    unit="bar"
                    min={0.2}
                    max={2.2}
                    step={0.05}
                    onChange={(bar) =>
                      onUpdateConfigField((d) => {
                        d.induction.targetBoostPa = Math.round(bar * 100_000);
                        d.induction.wastegateLimitPa = Math.max(
                          d.induction.wastegateLimitPa ?? 180_000,
                          Math.round((bar + 0.15) * 100_000),
                        );
                      })
                    }
                  />
                  <NumberSlider
                    label="Intercooler Eff."
                    value={Math.round((config.induction.intercoolerEffectiveness ?? 0.72) * 100)}
                    unit="%"
                    min={0}
                    max={90}
                    step={2}
                    onChange={(pct) =>
                      onUpdateConfigField((d) => {
                        d.induction.intercoolerEffectiveness = pct / 100;
                      })
                    }
                  />
                </>
              )}
              <div className="space-y-1.5">
                <label className="block text-[11px] text-[var(--kx-text-secondary)]" htmlFor="kx-fuel-select">
                  Fuel Definition (Reference)
                </label>
                <select
                  id="kx-fuel-select"
                  value={activeFuelId}
                  onChange={(e) => {
                    const nextFuel = e.target.value as FuelId;
                    onUpdateConfigField((d) => {
                      d.fuelAndIgnition.fuelId = nextFuel;
                      if (nextFuel === 'petrol_91') d.fuelAndIgnition.octaneRatingRON = 91;
                      if (nextFuel === 'petrol_95') d.fuelAndIgnition.octaneRatingRON = 95;
                      if (nextFuel === 'petrol_98') d.fuelAndIgnition.octaneRatingRON = 98;
                      d.fuelAndIgnition.targetAfr = undefined;
                    });
                  }}
                  className="h-8 w-full rounded-[2px] border border-[var(--kx-border-subtle)] bg-[#171A1D] px-2 text-[11px] text-[var(--kx-text-primary)]"
                >
                  {FUEL_LIST.map((fuel) => (
                    <option key={fuel.id} value={fuel.id}>
                      {fuel.name}
                    </option>
                  ))}
                </select>
              </div>
              <NumberSlider
                label="Target AFR (WOT)"
                value={blueprint.targetAfr}
                unit=":1"
                min={activeFuelId === 'methanol' ? 4.2 : activeFuelId === 'e85' ? 7.0 : 10.5}
                max={activeFuelId === 'diesel' ? 30 : activeFuelId === 'methanol' ? 7.2 : activeFuelId === 'e85' ? 10.8 : 16.0}
                step={0.1}
                onChange={(afr) =>
                  onUpdateConfigField((d) => {
                    d.fuelAndIgnition.targetAfr = afr;
                  })
                }
              />
              <NumberSlider
                label="Spark Advance"
                value={config.fuelAndIgnition.baseSparkAdvanceDeg}
                unit="deg"
                min={4}
                max={34}
                step={0.5}
                onChange={(deg) =>
                  onUpdateConfigField((d) => {
                    d.fuelAndIgnition.baseSparkAdvanceDeg = deg;
                  })
                }
              />
              <NumberSlider
                label="Cooling Capacity"
                value={Math.round(config.supportingSystems.coolingCapacityWatts / 1000)}
                unit="kW"
                min={60}
                max={260}
                step={5}
                onChange={(kw) =>
                  onUpdateConfigField((d) => {
                    d.supportingSystems.coolingCapacityWatts = kw * 1000;
                  })
                }
              />
            </div>

            <div className="space-y-2.5 border-t border-[var(--kx-border-subtle)] pt-4">
              <p className="text-[11px] font-medium text-[var(--kx-accent)]">Drivetrain Pairing</p>
              <select
                aria-label="Drivetrain Preset"
                value={drivetrainProfile.id}
                onChange={(e) =>
                  onUpdateConfigField((d) => {
                    d.drivetrainPresetId = e.target.value;
                  })
                }
                className="h-8 w-full rounded-[2px] border border-[var(--kx-border-subtle)] bg-[#171A1D] px-2 text-[11px] text-[var(--kx-text-primary)]"
              >
                {DRIVETRAIN_PRESET_LIST.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.name}
                  </option>
                ))}
              </select>
              <p className="text-[10.5px] leading-snug text-[var(--kx-text-muted)]">
                Safe input rating: {drivetrainProfile.maxSafeEngineTorqueNm.toFixed(0)} N·m · Final drive {drivetrainProfile.differential.finalDriveRatio.toFixed(2)}:1
              </p>
            </div>
          </div>
        )}

        {/* ================= SPECS TAB ================= */}
        {tab === 'specs' && (
          <div className="space-y-5">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-medium text-[var(--kx-accent)]">
                  Estimated Performance Curve
                </p>
                <span className="font-mono text-[9.5px] uppercase text-[var(--kx-text-muted)]">
                  {profile.provenance.overallConfidence.replace(/_/g, ' ')}
                </span>
              </div>
              <PerformanceCurveChart profile={profile} currentRpm={rpm} />
              <div className="divide-y divide-[var(--kx-border-subtle)] border-t border-b border-[var(--kx-border-subtle)]">
                <SpecRow
                  label="Peak Torque"
                  value={`${profile.peakTorqueNm.toFixed(1)} N·m @ ${profile.peakTorqueRpm}`}
                />
                <SpecRow
                  label="Peak Power (kW)"
                  value={`${wattsToKw(profile.peakPowerWatts).toFixed(1)} kW @ ${profile.peakPowerRpm}`}
                />
                <SpecRow
                  label="Peak Power (hp / PS)"
                  value={`${wattsToMechanicalHp(profile.peakPowerWatts).toFixed(0)} hp / ${wattsToMetricPs(profile.peakPowerWatts).toFixed(0)} PS`}
                />
                <SpecRow label="Specific Power" value={`${profile.specificPowerKwPerL.toFixed(1)} kW/L`} />
                <SpecRow label="Peak BMEP" value={`${(profile.peakBmepPa / 100_000).toFixed(2)} bar`} />
                <SpecRow
                  label="Best BSFC"
                  value={profile.bestBsfcGKwh !== null ? `${profile.bestBsfcGKwh.toFixed(0)} g/kWh` : '—'}
                />
                <SpecRow
                  label="Redline Constraints"
                  value={
                    <span className={statusBadgeColor(profile.constraintsAtRedline.overallStatus)}>
                      {profile.constraintsAtRedline.overallStatus.replace(/_/g, ' ')}
                    </span>
                  }
                />
                <SpecRow
                  label="Knock Screening"
                  value={
                    <span className={statusBadgeColor(profile.knockAtPeakTorque.status)}>
                      {profile.knockAtPeakTorque.status.replace(/_/g, ' ')}
                    </span>
                  }
                />
              </div>
            </div>

            <div>
              <p className="mb-2 text-[11px] font-medium text-[var(--kx-accent)]">
                Steady-State Thermal Balance @ Peak Power
              </p>
              <div className="divide-y divide-[var(--kx-border-subtle)] border-t border-b border-[var(--kx-border-subtle)]">
                <SpecRow label="Coolant Rejection" value={`${wattsToKw(profile.thermalAtPeakPower.coolantHeatRejectionWatts).toFixed(1)} kW`} />
                <SpecRow label="Oil Rejection" value={`${wattsToKw(profile.thermalAtPeakPower.oilHeatRejectionWatts).toFixed(1)} kW`} />
                <SpecRow label="Exhaust Enthalpy" value={`${wattsToKw(profile.thermalAtPeakPower.exhaustHeatRejectionWatts).toFixed(1)} kW`} />
                <SpecRow label="Radiator Utilization" value={`${(profile.thermalAtPeakPower.coolingUtilizationRatio * 100).toFixed(0)}%`} />
              </div>
            </div>

            <div>
              <p className="mb-2 text-[11px] font-medium text-[var(--kx-accent)]">
                Drivetrain Ratios ({drivetrainProfile.gearbox.name})
              </p>
              <div className="overflow-hidden rounded-[2px] border border-[var(--kx-border-subtle)] text-[10px]">
                <div className="grid grid-cols-4 bg-[#1C2024] px-2 py-1 font-medium text-[var(--kx-text-secondary)]">
                  <span>Gear</span>
                  <span className="text-right">Ratio</span>
                  <span className="text-right">Wheel N·m</span>
                  <span className="text-right">km/h @ RL</span>
                </div>
                <div className="divide-y divide-[var(--kx-border-subtle)] font-mono tabular-nums">
                  {drivetrainProfile.gears.map((g) => (
                    <div key={g.gearNumber} className="grid grid-cols-4 px-2 py-1 text-[var(--kx-text-primary)]">
                      <span>{g.gearNumber}</span>
                      <span className="text-right">{g.gearRatio.toFixed(2)}</span>
                      <span className="text-right">{g.wheelTorqueAtPeakEngineTorqueNm.toFixed(0)}</span>
                      <span className="text-right">{g.speedAtRedlineKmh.toFixed(0)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div>
              <p className="mb-2 text-[11px] font-medium text-[var(--kx-text-secondary)]">Geometry & Kinematics</p>
              <div className="divide-y divide-[var(--kx-border-subtle)] border-t border-b border-[var(--kx-border-subtle)]">
                <SpecRow label="Architecture" value={arch.label} />
                <SpecRow label={arch.isRotary ? 'Rotor Count' : 'Cylinder Count'} value={String(arch.cylinderOrRotorCount)} />
                <SpecRow label="Displacement" value={`${m3ToCc(metrics.totalDisplacementM3).toFixed(1)} cc`} />
                {!arch.isRotary && (
                  <>
                    <SpecRow label="Bore × Stroke" value={`${metresToMm(config.block.boreM).toFixed(1)} × ${metresToMm(config.crankshaft.strokeM).toFixed(1)} mm`} />
                    <SpecRow label="Rod / Stroke" value={metrics.rodToStrokeRatio?.toFixed(3) ?? '—'} />
                    <SpecRow label="Mean Speed @ Redline" value={`${metrics.meanPistonSpeedAtRedlineMS.toFixed(2)} m/s`} />
                    <SpecRow label="Mean Speed @ RPM" value={`${currentMeanPistonSpeedMS.toFixed(2)} m/s`} />
                    <SpecRow
                      label="Peak Accel @ Redline"
                      value={metrics.peakPistonAccelAtRedlineMS2 ? `${Math.round(metrics.peakPistonAccelAtRedlineMS2).toLocaleString()} m/s²` : '—'}
                    />
                  </>
                )}
                <SpecRow label="Compression Ratio" value={`${metrics.compressionRatio.toFixed(2)} : 1`} />
                <SpecRow label="Firing Order" value={arch.firingOrder.join(' - ')} />
                <SpecRow label="Est. Engine Mass" value={`${metrics.estimatedTotalMassKg.toFixed(1)} kg`} />
                <SpecRow label="Rotational Inertia" value={`${metrics.estimatedRotationalInertiaKgM2.toFixed(3)} kg·m²`} />
              </div>
            </div>

            <p className="text-[10.5px] leading-relaxed text-[var(--kx-text-muted)]">
              Phase 1 mean-value model estimates are deterministic SI outputs labeled {profile.provenance.overallConfidence}. They are not dyno-validated or CFD/FEA measurements.
            </p>
          </div>
        )}

        {/* ================= TESTING TAB ================= */}
        {tab === 'testing' && (
          <div className="space-y-4">
            <p className="text-[11px] font-medium text-[var(--kx-accent)]">Mean-Value Test Bench</p>
            <NumberSlider label="Engine Speed" value={rpm} unit="RPM" min={0} max={arch.defaultRedlineRpm} step={50} onChange={onChangeRpm} />
            <NumberSlider
              label="Manual Cycle Angle"
              value={Math.round((simSnapshot.cycleAngleRad * 180) / Math.PI)}
              unit="deg"
              min={0}
              max={arch.cycleDegrees}
              step={1}
              onChange={onScrubCycleAngle}
            />
            <NumberSlider label="Throttle Input" value={throttle} unit="%" min={0} max={100} step={1} onChange={onChangeThrottle} />

            <div className="divide-y divide-[var(--kx-border-subtle)] border-t border-b border-[var(--kx-border-subtle)]">
              <SpecRow label="Brake Torque" value={`${livePoint.brakeTorqueNm.toFixed(1)} N·m`} />
              <SpecRow
                label="Brake Power"
                value={`${wattsToKw(livePoint.brakePowerWatts).toFixed(1)} kW (${wattsToMechanicalHp(livePoint.brakePowerWatts).toFixed(0)} hp)`}
              />
              <SpecRow label="BMEP / FMEP / PMEP" value={`${(livePoint.bmepPa / 1e5).toFixed(1)} / ${(livePoint.fmepPa / 1e5).toFixed(1)} / ${(livePoint.pmepPa / 1e5).toFixed(1)} bar`} />
              <SpecRow label="Boost (Gauge)" value={`${(livePoint.boostGaugePa / 100_000).toFixed(2)} bar`} />
              <SpecRow label="Intake Air Temp" value={`${(livePoint.intakeTemperatureK - 273.15).toFixed(1)} °C`} />
              <SpecRow label="Volumetric Eff." value={`${(livePoint.volumetricEfficiency * 100).toFixed(1)}%`} />
              <SpecRow label="Fuel Flow" value={`${kgPerSToKgPerHour(livePoint.fuelMassFlowKgS).toFixed(2)} kg/h`} />
              <SpecRow
                label="BSFC"
                value={livePoint.bsfcGKwh !== null ? `${livePoint.bsfcGKwh.toFixed(0)} g/kWh` : '—'}
              />
              <SpecRow
                label="Cooling Util. (SS)"
                value={`${(livePoint.thermal.coolingUtilizationRatio * 100).toFixed(0)}%`}
              />
              <SpecRow
                label="Knock Screening"
                value={
                  <span className={statusBadgeColor(livePoint.knockRisk.status)}>
                    {livePoint.knockRisk.status.replace(/_/g, ' ')}
                  </span>
                }
              />
              <SpecRow label="Crank / Cycle" value={`${(((simSnapshot.crankAngleRad * 180) / Math.PI) % 360).toFixed(0)}° / ${((simSnapshot.cycleAngleRad * 180) / Math.PI).toFixed(0)}°`} />
              <SpecRow label="Angular Velocity" value={`${simSnapshot.angularVelocityRadS.toFixed(1)} rad/s`} />
              <SpecRow
                label="Firing Now"
                value={simSnapshot.firingCylinderIndices.length > 0 ? `#${simSnapshot.firingCylinderIndices.join(', #')}` : '—'}
              />
            </div>

            {rpm > 0 && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-medium text-[var(--kx-text-secondary)]">
                  Estimated Road Speed @ {rpm} RPM
                </p>
                <div className="grid grid-cols-3 gap-1.5 font-mono text-[10px] tabular-nums">
                  {drivetrainProfile.gears.map((g) => (
                    <div
                      key={g.gearNumber}
                      className="rounded-[2px] border border-[var(--kx-border-subtle)] bg-[#171A1D] px-2 py-1 text-center"
                    >
                      <div className="text-[var(--kx-text-muted)]">G{g.gearNumber}</div>
                      <div className="text-[var(--kx-text-primary)]">
                        {(calculateVehicleSpeedMS(rpm, g.overallRatio, drivetrainProfile.loadedWheelRadiusM) * MS_TO_KMH).toFixed(0)} km/h
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {!arch.isRotary && simSnapshot.cylinders.length > 0 && (
              <div className="space-y-2">
                <p className="text-[11px] font-medium text-[var(--kx-text-secondary)]">
                  Cylinder Cycle Phases
                </p>
                <div className="grid grid-cols-2 gap-1.5">
                  {simSnapshot.cylinders.map((cyl) => (
                    <div
                      key={cyl.index}
                      className={`rounded-[2px] border px-2.5 py-2 text-[10.5px] ${
                        cyl.firingActive
                          ? 'border-[var(--kx-accent)] bg-[#24292E]'
                          : 'border-[var(--kx-border-subtle)] bg-[#171A1D]'
                      }`}
                    >
                      <div className="flex justify-between">
                        <span className="font-mono text-[var(--kx-text-primary)]">Cyl {cyl.index}</span>
                        <span className="capitalize text-[var(--kx-accent)]">{cyl.strokePhase}</span>
                      </div>
                      <p className="mt-0.5 font-mono text-[9.5px] tabular-nums text-[var(--kx-text-muted)]">
                        {metresToMm(cyl.pistonPositionM).toFixed(1)} mm · {cyl.pistonVelocityMS.toFixed(1)} m/s
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
