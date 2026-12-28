import { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { getEngineArchitecture } from '../../engine/architecture/engineArchitectures';
import {
  computeEngineMetrics,
  type CustomEngineAsset,
  type EngineAssetSource,
} from '../../engine/library/EngineLibraryTypes';
import {
  evaluateVehicleEngineCompatibility,
  type InstalledEngineReference,
} from '../../integration/garage/EngineInstallationService';
import {
  wattsToKw,
  wattsToMechanicalHp,
} from '../../engineering/engine/performance/PerformanceTypes';
import { m3ToCc } from '../../engineering/core/units';
import { Button } from '../../components/buttons/Button';
import { SpecRow } from '../../components/typography/SpecRow';

interface GarageEngineDrawerProps {
  vehicleId: string;
  vehicleName: string;
  factoryEngines: CustomEngineAsset[];
  customEngines: CustomEngineAsset[];
  installedEngineRef?: InstalledEngineReference;
  onInstallEngine: (ref: InstalledEngineReference) => void;
  onOpenWorkshop: () => void;
  onClose: () => void;
}

export function GarageEngineDrawer({
  vehicleId,
  vehicleName,
  factoryEngines,
  customEngines,
  installedEngineRef,
  onInstallEngine,
  onOpenWorkshop,
  onClose,
}: GarageEngineDrawerProps) {
  const [sourceTab, setSourceTab] = useState<EngineAssetSource>('factory');
  const list = sourceTab === 'factory' ? factoryEngines : customEngines;
  const [selectedId, setSelectedId] = useState<string | null>(
    installedEngineRef?.engineId ?? factoryEngines[0]?.id ?? null,
  );

  const selectedEngine = useMemo(() => {
    return (
      list.find((e) => e.id === selectedId) ??
      list[0] ??
      null
    );
  }, [list, selectedId]);

  const report = useMemo(() => {
    if (!selectedEngine) return null;
    return evaluateVehicleEngineCompatibility(selectedEngine, vehicleId);
  }, [selectedEngine, vehicleId]);

  const isInstalled =
    selectedEngine !== null &&
    installedEngineRef?.engineId === selectedEngine.id &&
    installedEngineRef?.version === selectedEngine.version;

  const canInstall =
    report !== null &&
    report.compatibility.status !== 'INCOMPATIBLE' &&
    report.compatibility.status !== 'MISSING_REQUIREMENTS';

  return (
    <div
      className="pointer-events-auto fixed inset-0 z-30 flex items-end justify-center bg-[#101214]/70 backdrop-blur-[2px] lg:items-center lg:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Vehicle Engine Selection"
    >
      <div className="flex max-h-[86vh] w-full max-w-4xl flex-col rounded-[2px] border border-[var(--kx-border-default)] bg-[#14171A] lg:h-[600px]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--kx-border-subtle)] px-5 py-4">
          <div>
            <p className="text-[10px] font-medium tracking-[0.16em] uppercase text-[var(--kx-accent)]">
              Engine Selection · {vehicleName}
            </p>
            <h2 className="mt-0.5 text-base font-semibold text-[var(--kx-text-primary)]">
              Install Powertrain Asset
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close engine selection"
            className="p-1.5 text-[var(--kx-text-muted)] hover:text-[var(--kx-text-primary)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Two Distinct Sources */}
        <div className="flex gap-2 border-b border-[var(--kx-border-subtle)] px-5 py-3">
          <button
            type="button"
            onClick={() => {
              setSourceTab('factory');
              setSelectedId(factoryEngines[0]?.id ?? null);
            }}
            className={`h-9 rounded-[2px] border px-4 text-xs font-medium tracking-[0.08em] uppercase cursor-pointer ${
              sourceTab === 'factory'
                ? 'border-[var(--kx-accent)] bg-[#1C2024] text-[var(--kx-text-primary)]'
                : 'border-[var(--kx-border-subtle)] bg-transparent text-[var(--kx-text-secondary)]'
            }`}
          >
            Factory Engines ({factoryEngines.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setSourceTab('custom');
              setSelectedId(customEngines[0]?.id ?? null);
            }}
            className={`h-9 rounded-[2px] border px-4 text-xs font-medium tracking-[0.08em] uppercase cursor-pointer ${
              sourceTab === 'custom'
                ? 'border-[var(--kx-accent)] bg-[#1C2024] text-[var(--kx-text-primary)]'
                : 'border-[var(--kx-border-subtle)] bg-transparent text-[var(--kx-text-secondary)]'
            }`}
          >
            My Custom Engines ({customEngines.length})
          </button>
        </div>

        {/* Body: List + Compatibility Preview */}
        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-2 lg:overflow-hidden">
          <div className="border-b border-[var(--kx-border-subtle)] p-4 lg:overflow-y-auto lg:border-b-0 lg:border-r">
            {list.length === 0 ? (
              <div className="space-y-3 py-8 text-center">
                <p className="text-sm text-[var(--kx-text-secondary)]">
                  No custom engines saved in your Engine Workshop library yet.
                </p>
                <Button variant="primary" size="sm" onClick={onOpenWorkshop}>
                  Open Engine Workshop
                </Button>
              </div>
            ) : (
              <div className="space-y-2">
                {list.map((eng) => {
                  const arch = getEngineArchitecture(eng.architecture);
                  const metrics = computeEngineMetrics(eng.config, arch);
                  const active = selectedEngine?.id === eng.id;
                  const installed = installedEngineRef?.engineId === eng.id;
                  return (
                    <button
                      key={eng.id}
                      type="button"
                      onClick={() => setSelectedId(eng.id)}
                      className={`w-full rounded-[2px] border p-3.5 text-left transition-colors cursor-pointer ${
                        active
                          ? 'border-[var(--kx-accent)] bg-[#1C2024]'
                          : 'border-[var(--kx-border-subtle)] bg-[#171A1D] hover:border-[var(--kx-border-default)]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="truncate text-sm font-medium text-[var(--kx-text-primary)]">{eng.name}</p>
                        {installed && (
                          <span className="shrink-0 text-[10px] font-medium tracking-[0.08em] uppercase text-[var(--kx-accent)]">
                            Installed
                          </span>
                        )}
                      </div>
                      <p className="mt-1 font-mono text-[11px] text-[var(--kx-text-muted)]">
                        {arch.label} · {m3ToCc(metrics.totalDisplacementM3).toFixed(0)} cc · {metrics.estimatedTotalMassKg.toFixed(0)} kg · v{eng.version}
                      </p>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex flex-col justify-between p-5 lg:overflow-y-auto">
            {selectedEngine && report ? (
              <div className="space-y-4">
                <div>
                  <p className="text-[10px] font-medium tracking-[0.14em] uppercase text-[var(--kx-text-muted)]">
                    {sourceTab === 'factory' ? 'Factory Reference Engine' : 'Custom Workshop Engine'}
                  </p>
                  <h3 className="mt-0.5 text-base font-semibold text-[var(--kx-text-primary)]">
                    {selectedEngine.name}
                  </h3>
                  <p className="mt-1 text-xs text-[var(--kx-text-secondary)]">
                    {selectedEngine.description}
                  </p>
                </div>

                <div className="divide-y divide-[var(--kx-border-subtle)] border-t border-b border-[var(--kx-border-subtle)]">
                  <SpecRow
                    label="Est. Peak Power"
                    value={`${wattsToKw(report.peakPowerWatts).toFixed(1)} kW (${wattsToMechanicalHp(report.peakPowerWatts).toFixed(0)} hp) @ ${report.peakPowerRpm}`}
                  />
                  <SpecRow
                    label="Est. Peak Torque"
                    value={`${report.peakTorqueNm.toFixed(0)} N·m @ ${report.peakTorqueRpm}`}
                  />
                  <SpecRow label="Redline" value={`${report.redlineRpm} RPM`} />
                  <SpecRow
                    label="Cooling Load (SS)"
                    value={`${wattsToKw(report.coolantHeatRejectionWatts).toFixed(1)} kW`}
                  />
                  <SpecRow label="Engine Mass" value={`${report.engineMassKg.toFixed(1)} kg`} />
                  <SpecRow label="Est. Vehicle Mass" value={`${report.estimatedVehicleMassKg.toFixed(1)} kg`} />
                  <SpecRow
                    label="Weight Split (F/R)"
                    value={
                      report.frontWeightRatio !== null
                        ? `${(report.frontWeightRatio * 100).toFixed(1)}% / ${((1 - report.frontWeightRatio) * 100).toFixed(1)}%`
                        : '—'
                    }
                  />
                  <SpecRow
                    label="Compatibility"
                    value={report.compatibility.status.replace(/_/g, ' ')}
                  />
                </div>

                {report.compatibility.issues.length > 0 && (
                  <div className="space-y-1.5 rounded-[2px] border border-[var(--kx-border-subtle)] bg-[#171A1D] p-3">
                    {report.compatibility.issues.map((issue, idx) => (
                      <p
                        key={`${issue.code}-${idx}`}
                        className={`text-xs leading-relaxed ${
                          issue.severity === 'error'
                            ? 'text-[#d17873]'
                            : issue.severity === 'missing'
                              ? 'text-[#d9a650]'
                              : 'text-[var(--kx-text-secondary)]'
                        }`}
                      >
                        • {issue.message}
                      </p>
                    ))}
                  </div>
                )}

                <div className="pt-2">
                  <Button
                    variant="primary"
                    size="md"
                    disabled={isInstalled || !canInstall}
                    onClick={() =>
                      onInstallEngine({
                        engineId: selectedEngine.id,
                        source: selectedEngine.source,
                        version: selectedEngine.version,
                      })
                    }
                    className="w-full"
                  >
                    {isInstalled
                      ? 'Currently Installed'
                      : canInstall
                        ? 'Install Engine'
                        : 'Incompatible — See Reasons Above'}
                  </Button>
                </div>
              </div>
            ) : (
              <p className="text-sm text-[var(--kx-text-muted)]">Select an engine to inspect specifications and compatibility.</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
