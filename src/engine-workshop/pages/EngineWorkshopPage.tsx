import { useMemo, useState } from 'react';
import { Copy, FolderOpen, Plus, Trash2 } from 'lucide-react';
import {
  ENGINE_ARCHITECTURE_LIST,
  getEngineArchitecture,
} from '../../engine/architecture/engineArchitectures';
import {
  computeEngineMetrics,
  type CustomEngineAsset,
  type EngineWorkshopConfig,
} from '../../engine/library/EngineLibraryTypes';
import type { EngineFamily } from '../../engineering/engine/core/types';
import { buildFactoryEnginePresets } from '../../engine/presets/enginePresets';
import { m3ToCc } from '../../engineering/core/units';
import { InternalPageHeader } from '../../components/navigation/InternalPageHeader';
import { Button } from '../../components/buttons/Button';
import type { EngineKinematicSimulator } from '../../engine/kinematics/engineKinematics';
import type { ViewportBoundsPx } from '../../rendering/engine/EngineAssetTypes';
import type { EngineViewportMode } from '../../rendering/engine/EngineSceneAdapter';
import { EngineAssemblyWorkspace } from '../components/EngineAssemblyWorkspace';

export type WorkshopSubView = 'home' | 'architectures' | 'library' | 'presets' | 'workspace';

interface EngineWorkshopPageProps {
  subView: WorkshopSubView;
  customEngines: CustomEngineAsset[];
  activeAsset: CustomEngineAsset | null;
  activeConfig: EngineWorkshopConfig | null;
  simulator: EngineKinematicSimulator;
  viewMode: EngineViewportMode;
  explodedFactor: number;
  selectedSlotId: string | null;
  isolatedSlotId: string | null;
  connectedHighlightSlots: ReadonlySet<string>;
  hiddenSlots: Set<string>;
  canUndo: boolean;
  canRedo: boolean;
  saveStatus: string;
  onChangeSubView: (view: WorkshopSubView) => void;
  onCreateFromArchitecture: (family: EngineFamily) => void;
  onOpenEngine: (asset: CustomEngineAsset) => void;
  onClonePresetToLibrary: (preset: CustomEngineAsset) => void;
  onDuplicateEngine: (id: string) => void;
  onDeleteEngine: (id: string) => void;
  onRenameEngine: (id: string, name: string) => void;
  onRestoreVersion: (id: string, version: number) => void;
  onChangeConfig: (next: EngineWorkshopConfig, pushHistory?: boolean) => void;
  onSaveWorkspace: () => void;
  onCreateVersion: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onChangeViewMode: (mode: EngineViewportMode) => void;
  onChangeExplodedFactor: (factor: number) => void;
  onSelectSlot: (slotId: string | null) => void;
  onToggleIsolateSlot: (slotId: string) => void;
  onSetConnectedHighlight: (slots: ReadonlySet<string>) => void;
  onToggleHiddenSlot: (slotId: string) => void;
  onRestoreAssembled: () => void;
  onResetCamera: () => void;
  onViewportBoundsChange: (bounds: ViewportBoundsPx | null) => void;
  onBackToMenu: () => void;
}

export function EngineWorkshopPage(props: EngineWorkshopPageProps) {
  const presets = useMemo(() => buildFactoryEnginePresets(), []);
  const recentlyEdited = useMemo(
    () => [...props.customEngines].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 4),
    [props.customEngines],
  );
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  if (props.subView === 'workspace' && props.activeAsset && props.activeConfig) {
    return (
      <EngineAssemblyWorkspace
        asset={props.activeAsset}
        config={props.activeConfig}
        simulator={props.simulator}
        viewMode={props.viewMode}
        explodedFactor={props.explodedFactor}
        selectedSlotId={props.selectedSlotId}
        isolatedSlotId={props.isolatedSlotId}
        connectedHighlightSlots={props.connectedHighlightSlots}
        hiddenSlots={props.hiddenSlots}
        canUndo={props.canUndo}
        canRedo={props.canRedo}
        saveStatus={props.saveStatus}
        onChangeConfig={props.onChangeConfig}
        onRenameAsset={(newName) => props.onRenameEngine(props.activeAsset!.id, newName)}
        onSave={props.onSaveWorkspace}
        onCreateVersion={props.onCreateVersion}
        onUndo={props.onUndo}
        onRedo={props.onRedo}
        onChangeViewMode={props.onChangeViewMode}
        onChangeExplodedFactor={props.onChangeExplodedFactor}
        onSelectSlot={props.onSelectSlot}
        onToggleIsolateSlot={props.onToggleIsolateSlot}
        onSetConnectedHighlight={props.onSetConnectedHighlight}
        onToggleHiddenSlot={props.onToggleHiddenSlot}
        onRestoreAssembled={props.onRestoreAssembled}
        onResetCamera={props.onResetCamera}
        onViewportBoundsChange={props.onViewportBoundsChange}
        onBack={() => props.onChangeSubView('home')}
      />
    );
  }

  return (
    <div className="kx-screen-enter relative z-10 flex h-full w-full flex-col bg-[#101214]">
      <InternalPageHeader
        onBack={
          props.subView === 'home' ? props.onBackToMenu : () => props.onChangeSubView('home')
        }
      />

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-7 sm:px-10 lg:px-14 lg:py-10">
        {props.subView === 'home' && (
          <div className="mx-auto max-w-6xl space-y-10">
            <div>
              <p className="text-[11px] font-medium tracking-[0.2em] uppercase text-[var(--kx-accent)]">
                Engine Engineering Workstation
              </p>
              <h1 className="kx-heading-xl mt-1.5">Engine Workshop</h1>
              <p className="mt-2 max-w-2xl text-sm text-[var(--kx-text-secondary)]">
                Design, configure, inspect, and save independent engine architectures. Compatible engines are available directly in the Garage.
              </p>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <button
                type="button"
                onClick={() => props.onChangeSubView('architectures')}
                className="flex flex-col items-start justify-between rounded-[2px] border border-[var(--kx-accent)] bg-[#1C2024] p-6 text-left transition-colors hover:bg-[#24292E] cursor-pointer"
              >
                <Plus className="h-5 w-5 text-[var(--kx-accent)]" />
                <div className="mt-6">
                  <p className="text-sm font-semibold tracking-[0.06em] uppercase text-[var(--kx-text-primary)]">
                    Create New Engine
                  </p>
                  <p className="mt-1 text-xs text-[var(--kx-text-secondary)]">
                    Choose from 11 reciprocating & rotary architectures.
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => props.onChangeSubView('library')}
                className="flex flex-col items-start justify-between rounded-[2px] border border-[var(--kx-border-default)] bg-[#171A1D] p-6 text-left transition-colors hover:border-[var(--kx-accent)] hover:bg-[#1C2024] cursor-pointer"
              >
                <FolderOpen className="h-5 w-5 text-[var(--kx-text-secondary)]" />
                <div className="mt-6">
                  <p className="text-sm font-semibold tracking-[0.06em] uppercase text-[var(--kx-text-primary)]">
                    My Engines
                  </p>
                  <p className="mt-1 text-xs text-[var(--kx-text-secondary)]">
                    {props.customEngines.length} saved custom {props.customEngines.length === 1 ? 'build' : 'builds'}.
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => props.onChangeSubView('presets')}
                className="flex flex-col items-start justify-between rounded-[2px] border border-[var(--kx-border-default)] bg-[#171A1D] p-6 text-left transition-colors hover:border-[var(--kx-accent)] hover:bg-[#1C2024] cursor-pointer"
              >
                <Copy className="h-5 w-5 text-[var(--kx-text-secondary)]" />
                <div className="mt-6">
                  <p className="text-sm font-semibold tracking-[0.06em] uppercase text-[var(--kx-text-primary)]">
                    Engine Presets
                  </p>
                  <p className="mt-1 text-xs text-[var(--kx-text-secondary)]">
                    {presets.length} factory reference configurations.
                  </p>
                </div>
              </button>
            </div>

            <div>
              <h2 className="text-xs font-semibold tracking-[0.14em] uppercase text-[var(--kx-text-muted)]">
                Recently Edited Engines
              </h2>
              {recentlyEdited.length === 0 ? (
                <p className="mt-3 text-sm text-[var(--kx-text-muted)]">
                  No custom engines saved yet. Create a new engine or clone a factory preset to start building.
                </p>
              ) : (
                <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                  {recentlyEdited.map((eng) => {
                    const arch = getEngineArchitecture(eng.architecture);
                    const metrics = computeEngineMetrics(eng.config, arch);
                    return (
                      <button
                        key={eng.id}
                        type="button"
                        onClick={() => props.onOpenEngine(eng)}
                        className="rounded-[2px] border border-[var(--kx-border-subtle)] bg-[#171A1D] p-4 text-left transition-colors hover:border-[var(--kx-accent)] cursor-pointer"
                      >
                        <p className="truncate text-sm font-medium text-[var(--kx-text-primary)]">{eng.name}</p>
                        <p className="mt-1 text-[10px] font-medium tracking-[0.08em] uppercase text-[var(--kx-accent)]">
                          {arch.label} · v{eng.version}
                        </p>
                        <p className="mt-2 font-mono text-[11px] text-[var(--kx-text-muted)]">
                          {m3ToCc(metrics.totalDisplacementM3).toFixed(0)} cc · {metrics.estimatedTotalMassKg.toFixed(0)} kg
                        </p>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {props.subView === 'architectures' && (
          <div className="mx-auto max-w-6xl space-y-6">
            <div>
              <p className="text-[11px] font-medium tracking-[0.2em] uppercase text-[var(--kx-accent)]">
                Create New Engine
              </p>
              <h1 className="kx-heading-lg mt-1">Select Engine Architecture</h1>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {ENGINE_ARCHITECTURE_LIST.map((arch) => (
                <div
                  key={arch.family}
                  className="flex flex-col justify-between rounded-[2px] border border-[var(--kx-border-default)] bg-[#171A1D] p-5"
                >
                  <div>
                    <div className="flex items-baseline justify-between gap-2">
                      <h2 className="text-base font-semibold text-[var(--kx-text-primary)]">{arch.label}</h2>
                      <span className="font-mono text-[10px] tracking-[0.08em] uppercase text-[var(--kx-accent)]">
                        {arch.isRotary ? `${arch.cylinderOrRotorCount} Rotors` : `${arch.cylinderOrRotorCount} Cyl`}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-[var(--kx-text-muted)]">
                      {arch.arrangement} · Firing {arch.firingOrder.join('-')} ({arch.firingIntervalDeg}°)
                    </p>
                    <p className="mt-3 text-xs leading-relaxed text-[var(--kx-text-secondary)]">
                      {arch.summary}
                    </p>
                  </div>

                  <div className="mt-5 flex items-center justify-between border-t border-[var(--kx-border-subtle)] pt-3.5">
                    <span className="font-mono text-[11px] text-[var(--kx-text-muted)]">
                      ~{arch.baselineMassKg} kg baseline
                    </span>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => props.onCreateFromArchitecture(arch.family)}
                    >
                      Create
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {props.subView === 'library' && (
          <div className="mx-auto max-w-6xl space-y-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="text-[11px] font-medium tracking-[0.2em] uppercase text-[var(--kx-accent)]">
                  Saved Configurations
                </p>
                <h1 className="kx-heading-lg mt-1">My Engines</h1>
              </div>
              <Button variant="primary" size="md" onClick={() => props.onChangeSubView('architectures')}>
                Create New Engine
              </Button>
            </div>

            {props.customEngines.length === 0 ? (
              <p className="text-sm text-[var(--kx-text-muted)]">
                Your custom engine library is empty. Create a new engine or duplicate a factory preset.
              </p>
            ) : (
              <div className="space-y-2.5">
                {props.customEngines.map((eng) => {
                  const arch = getEngineArchitecture(eng.architecture);
                  const metrics = computeEngineMetrics(eng.config, arch);
                  return (
                    <div
                      key={eng.id}
                      className="flex flex-wrap items-center justify-between gap-4 rounded-[2px] border border-[var(--kx-border-default)] bg-[#171A1D] p-4"
                    >
                      <div className="min-w-0 flex-1">
                        {renamingId === eng.id ? (
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              value={renameDraft}
                              onChange={(e) => setRenameDraft(e.target.value)}
                              className="rounded-[2px] border border-[var(--kx-accent)] bg-[#101214] px-2 py-1 text-sm text-[var(--kx-text-primary)] outline-none"
                            />
                            <Button
                              variant="primary"
                              size="sm"
                              onClick={() => {
                                props.onRenameEngine(eng.id, renameDraft);
                                setRenamingId(null);
                              }}
                            >
                              Save
                            </Button>
                          </div>
                        ) : (
                          <p className="truncate text-sm font-semibold text-[var(--kx-text-primary)]">{eng.name}</p>
                        )}
                        <p className="mt-1 font-mono text-[11px] text-[var(--kx-text-muted)]">
                          {arch.label} · {m3ToCc(metrics.totalDisplacementM3).toFixed(0)} cc · CR {metrics.compressionRatio.toFixed(1)}:1 · {metrics.estimatedTotalMassKg.toFixed(0)} kg · v{eng.version} ({eng.versions.length} snapshots)
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button variant="primary" size="sm" onClick={() => props.onOpenEngine(eng)}>
                          Open
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setRenamingId(eng.id);
                            setRenameDraft(eng.name);
                          }}
                        >
                          Rename
                        </Button>
                        <Button variant="secondary" size="sm" onClick={() => props.onDuplicateEngine(eng.id)}>
                          Duplicate
                        </Button>
                        {eng.versions.length > 1 && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => props.onRestoreVersion(eng.id, eng.versions[0].version)}
                          >
                            Restore v1
                          </Button>
                        )}
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => props.onDeleteEngine(eng.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {props.subView === 'presets' && (
          <div className="mx-auto max-w-6xl space-y-6">
            <div>
              <p className="text-[11px] font-medium tracking-[0.2em] uppercase text-[var(--kx-accent)]">
                Factory Reference Designs
              </p>
              <h1 className="kx-heading-lg mt-1">Engine Presets</h1>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {presets.map((preset) => {
                const arch = getEngineArchitecture(preset.architecture);
                const metrics = computeEngineMetrics(preset.config, arch);
                return (
                  <div
                    key={preset.id}
                    className="flex flex-col justify-between rounded-[2px] border border-[var(--kx-border-default)] bg-[#171A1D] p-5"
                  >
                    <div>
                      <p className="text-[10px] font-medium tracking-[0.12em] uppercase text-[var(--kx-accent)]">
                        Factory · {arch.label}
                      </p>
                      <h2 className="mt-1 text-base font-semibold text-[var(--kx-text-primary)]">{preset.name}</h2>
                      <p className="mt-2 text-xs leading-relaxed text-[var(--kx-text-secondary)]">
                        {preset.description}
                      </p>
                      <p className="mt-3 font-mono text-[11px] text-[var(--kx-text-muted)]">
                        {m3ToCc(metrics.totalDisplacementM3).toFixed(0)} cc · CR {metrics.compressionRatio.toFixed(1)}:1 · {metrics.estimatedTotalMassKg.toFixed(0)} kg
                      </p>
                    </div>
                    <div className="mt-5 flex gap-2 border-t border-[var(--kx-border-subtle)] pt-3.5">
                      <Button variant="secondary" size="sm" onClick={() => props.onOpenEngine(preset)} className="flex-1">
                        Inspect 3D
                      </Button>
                      <Button variant="primary" size="sm" onClick={() => props.onClonePresetToLibrary(preset)} className="flex-1">
                        Clone to My Engines
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
