import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Layers,
  MoreHorizontal,
  Pause,
  Play,
  Redo2,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Undo2,
  X,
} from 'lucide-react';
import { getEngineArchitecture } from '../../engine/architecture/engineArchitectures';
import {
  buildDefaultEngineConfig,
  computeEngineMetrics,
  type CustomEngineAsset,
  type EngineWorkshopConfig,
} from '../../engine/library/EngineLibraryTypes';
import type {
  EngineKinematicSimulationState,
  EngineKinematicSimulator,
} from '../../engine/kinematics/engineKinematics';
import { createKx01ComponentRegistry } from '../../engineering/vehicle/registry/kx01Components';
import { createKx01BaselineAssemblyGraph } from '../../engineering/vehicle/definitions/kx01Roadster';
import type { ViewportBoundsPx } from '../../rendering/engine/EngineAssetTypes';
import type { EngineViewportMode } from '../../rendering/engine/EngineSceneAdapter';
import { Button } from '../../components/buttons/Button';
import { AssemblyExplorer } from './AssemblyExplorer';
import { EngineInspectorPanel, type InspectorTab } from './EngineInspectorPanel';
import { CONNECTED_SLOTS } from '../engineAssemblyMeta';

interface EngineAssemblyWorkspaceProps {
  asset: CustomEngineAsset;
  config: EngineWorkshopConfig;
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
  onChangeConfig: (next: EngineWorkshopConfig, pushHistory?: boolean) => void;
  onRenameAsset: (newName: string) => void;
  onSave: () => void;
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
  onBack: () => void;
}

const VIEW_MODES: { id: EngineViewportMode; label: string }[] = [
  { id: 'assembled', label: 'Assembled' },
  { id: 'transparent', label: 'Transparent' },
  { id: 'cutaway', label: 'Cutaway' },
  { id: 'exploded', label: 'Exploded' },
  { id: 'inspection', label: 'Inspect' },
];

const SPEED_OPTIONS: { value: number; label: string }[] = [
  { value: 0.06, label: '0.1×' },
  { value: 0.18, label: '0.25×' },
  { value: 0.4, label: '0.5×' },
  { value: 1.0, label: '1×' },
];

export function EngineAssemblyWorkspace({
  asset,
  config,
  simulator,
  viewMode,
  explodedFactor,
  selectedSlotId,
  isolatedSlotId,
  hiddenSlots,
  canUndo,
  canRedo,
  saveStatus,
  onChangeConfig,
  onRenameAsset,
  onSave,
  onCreateVersion,
  onUndo,
  onRedo,
  onChangeViewMode,
  onChangeExplodedFactor,
  onSelectSlot,
  onToggleIsolateSlot,
  onSetConnectedHighlight,
  onToggleHiddenSlot,
  onRestoreAssembled,
  onResetCamera,
  onViewportBoundsChange,
  onBack,
}: EngineAssemblyWorkspaceProps) {
  const registry = useMemo(() => createKx01ComponentRegistry(), []);
  const arch = getEngineArchitecture(config.architecture);
  const metrics = useMemo(() => computeEngineMetrics(config, arch), [config, arch]);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('inspect');
  const [rpm, setRpm] = useState(850);
  const [playing, setPlaying] = useState(true);
  const [slowMo, setSlowMo] = useState(true);
  const [speedFactor, setSpeedFactor] = useState(0.06);
  const [throttle, setThrottle] = useState(12);
  const [showConnected, setShowConnected] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [confirmResetDefaults, setConfirmResetDefaults] = useState(false);
  const [mobileExplorerOpen, setMobileExplorerOpen] = useState(false);
  const [mobileInspectorOpen, setMobileInspectorOpen] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [simSnapshot, setSimSnapshot] = useState<EngineKinematicSimulationState>(() =>
    simulator.sample(config, arch),
  );

  // Measure central 3D viewport frame so the persistent Babylon.js canvas sits strictly inside Area C
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    const report = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 10 && rect.height > 10) {
        onViewportBoundsChange({
          left: Math.round(rect.left),
          top: Math.round(rect.top),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        });
      }
    };

    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    window.addEventListener('resize', report);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', report);
      onViewportBoundsChange(null);
    };
  }, [onViewportBoundsChange]);

  // Close overflow menu on outside click
  useEffect(() => {
    if (!moreMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMoreMenuOpen(false);
        setConfirmResetDefaults(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [moreMenuOpen]);

  // Sync kinematic simulator parameters
  useEffect(() => {
    simulator.setRpm(rpm);
  }, [rpm, simulator]);

  useEffect(() => {
    simulator.setPaused(!playing);
  }, [playing, simulator]);

  useEffect(() => {
    simulator.setSlowMotionFactor(slowMo ? Math.min(0.18, speedFactor) : speedFactor);
  }, [slowMo, speedFactor, simulator]);

  useEffect(() => {
    simulator.setThrottle(throttle / 100);
  }, [throttle, simulator]);

  // Light UI snapshot refresh from deterministic simulator (no fake data)
  useEffect(() => {
    const id = window.setInterval(() => {
      setSimSnapshot(simulator.sample(config, arch));
    }, 100);
    return () => window.clearInterval(id);
  }, [simulator, config, arch]);

  // Update connected-component highlights in 3D when toggled or selection changes
  useEffect(() => {
    if (showConnected && selectedSlotId) {
      onSetConnectedHighlight(new Set(CONNECTED_SLOTS[selectedSlotId] ?? []));
    } else {
      onSetConnectedHighlight(new Set());
    }
  }, [showConnected, selectedSlotId, onSetConnectedHighlight]);

  // Auto-fade transient status toast
  useEffect(() => {
    if (!feedback) return;
    const t = window.setTimeout(() => setFeedback(null), 4200);
    return () => window.clearTimeout(t);
  }, [feedback]);

  const handleSelectSlot = (slotId: string | null) => {
    onSelectSlot(slotId);
    if (slotId && inspectorTab !== 'replace' && inspectorTab !== 'inspect') {
      setInspectorTab('inspect');
    }
  };

  const handleInstallCandidate = (targetSlot: string, candidateId: string) => {
    const graph = createKx01BaselineAssemblyGraph(registry);
    for (const [slotId, compId] of Object.entries(config.installedSubsystems)) {
      const node = graph.getNode(slotId);
      if (node && compId && registry.has(compId)) {
        node.componentId = compId;
      }
    }
    const validation = graph.validateInstall(targetSlot, candidateId);
    if (!('status' in validation)) {
      setFeedback(validation.error);
      return;
    }
    if (validation.status === 'INCOMPATIBLE' || validation.status === 'MISSING_REQUIREMENTS') {
      setFeedback(`Blocked: ${validation.issues.map((i) => i.message).join(' ')}`);
      return;
    }
    const next = structuredClone(config);
    next.installedSubsystems[targetSlot] = candidateId;

    const part = registry.require(candidateId);
    if (targetSlot === 'engine.pistons') {
      next.piston.materialId = part.materialId;
      if (part.compatibility.cylinderBoreM) next.piston.diameterM = part.compatibility.cylinderBoreM;
      const perPiston = part.properties.perPistonMassKg?.value;
      if (typeof perPiston === 'number') next.piston.massKg = perPiston;
      const crDelta = part.properties.compressionRatioDelta?.value;
      if (typeof crDelta === 'number') next.piston.targetCompressionRatio = arch.defaultCompressionRatio + crDelta;
    } else if (targetSlot === 'engine.connecting_rods') {
      next.connectingRod.materialId = part.materialId;
      next.connectingRod.massKg = part.mass.value / arch.cylinderOrRotorCount;
    } else if (targetSlot === 'engine.forced_induction') {
      next.induction.type = candidateId.includes('TURBO') ? 'turbocharged' : 'naturally-aspirated';
    }

    onChangeConfig(next, true);
    setFeedback(
      validation.status === 'COMPATIBLE_WITH_WARNINGS'
        ? `Installed with warnings: ${validation.issues.map((i) => i.message).join(' ')}`
        : `Installed ${part.name}.`,
    );
  };

  const updateConfigField = (mutator: (draft: EngineWorkshopConfig) => void) => {
    const draft = structuredClone(config);
    mutator(draft);
    onChangeConfig(draft, true);
  };

  const handleScrubCycleAngle = (deg: number) => {
    setPlaying(false);
    simulator.setPaused(true);
    simulator.setCrankAngle((deg * Math.PI) / 180);
    setSimSnapshot(simulator.sample(config, arch));
  };

  const handleResetToDefaults = () => {
    onChangeConfig(buildDefaultEngineConfig(arch), true);
    setConfirmResetDefaults(false);
    setMoreMenuOpen(false);
    setFeedback(`Reset configuration to ${arch.label} defaults.`);
  };

  const cycleDeg = (simSnapshot.cycleAngleRad * 180) / Math.PI;
  const fixedStepMs = 16.7;

  return (
    <div className="kx-screen-enter pointer-events-none relative z-10 flex h-full w-full flex-col overflow-hidden bg-transparent">
      {/* ================= AREA A: GLOBAL WORKSPACE HEADER ================= */}
      <header className="pointer-events-auto flex h-[52px] shrink-0 items-center justify-between gap-3 border-b border-[var(--kx-border-subtle)] bg-[#101214] px-3 sm:px-4">
        {/* Left: Back, Engine Name & Quiet Architecture Metadata */}
        <div className="flex min-w-0 flex-1 items-center gap-2.5 sm:gap-3">
          <button
            type="button"
            onClick={onBack}
            className="flex h-8 shrink-0 items-center gap-1.5 rounded-[2px] border border-[var(--kx-border-subtle)] bg-[#171A1D] px-2.5 text-[11px] font-medium text-[var(--kx-text-secondary)] hover:border-[var(--kx-accent)] hover:text-[var(--kx-text-primary)] whitespace-nowrap cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Workshop</span>
          </button>

          <div className="min-w-0 flex-1">
            <input
              type="text"
              value={asset.name}
              onChange={(e) => onRenameAsset(e.target.value)}
              aria-label="Engine name"
              className="block w-full max-w-[300px] truncate bg-transparent text-sm font-semibold text-[var(--kx-text-primary)] outline-none border-b border-transparent focus:border-[var(--kx-accent)]"
            />
            <p className="truncate text-[11px] text-[var(--kx-text-muted)]">
              <span>{arch.label}</span>
              <span aria-hidden="true"> · </span>
              <span className="font-mono tabular-nums">v{asset.version}</span>
              <span aria-hidden="true"> · </span>
              <span className={saveStatus === 'Unsaved' ? 'text-[var(--kx-accent)]' : ''}>{saveStatus}</span>
            </p>
          </div>
        </div>

        {/* Right: Undo, Redo, More Actions overflow menu, prominent Save */}
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            title="Undo"
            aria-label="Undo"
            className="hidden h-8 w-8 items-center justify-center rounded-[2px] border border-[var(--kx-border-subtle)] bg-[#171A1D] text-[var(--kx-text-secondary)] hover:text-[var(--kx-text-primary)] disabled:opacity-35 sm:flex cursor-pointer"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            title="Redo"
            aria-label="Redo"
            className="hidden h-8 w-8 items-center justify-center rounded-[2px] border border-[var(--kx-border-subtle)] bg-[#171A1D] text-[var(--kx-text-secondary)] hover:text-[var(--kx-text-primary)] disabled:opacity-35 sm:flex cursor-pointer"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>

          <div ref={menuRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setMoreMenuOpen((v) => !v);
                setConfirmResetDefaults(false);
              }}
              aria-label="More actions"
              aria-expanded={moreMenuOpen}
              className="flex h-8 items-center gap-1 rounded-[2px] border border-[var(--kx-border-subtle)] bg-[#171A1D] px-2 text-[11px] font-medium text-[var(--kx-text-secondary)] hover:text-[var(--kx-text-primary)] whitespace-nowrap cursor-pointer"
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>

            {moreMenuOpen && (
              <div className="absolute right-0 top-10 z-40 w-56 rounded-[2px] border border-[var(--kx-border-default)] bg-[#171A1D] py-1 shadow-xl">
                <button
                  type="button"
                  onClick={() => {
                    onUndo();
                    setMoreMenuOpen(false);
                  }}
                  disabled={!canUndo}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-[var(--kx-text-secondary)] hover:bg-[#24292E] hover:text-[var(--kx-text-primary)] disabled:opacity-40 sm:hidden cursor-pointer"
                >
                  <Undo2 className="h-3.5 w-3.5" /> Undo
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onRedo();
                    setMoreMenuOpen(false);
                  }}
                  disabled={!canRedo}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-[var(--kx-text-secondary)] hover:bg-[#24292E] hover:text-[var(--kx-text-primary)] disabled:opacity-40 sm:hidden cursor-pointer"
                >
                  <Redo2 className="h-3.5 w-3.5" /> Redo
                </button>
                {asset.source === 'custom' && (
                  <button
                    type="button"
                    onClick={() => {
                      onCreateVersion();
                      setMoreMenuOpen(false);
                    }}
                    className="flex w-full items-center justify-between px-3 py-2 text-left text-xs text-[var(--kx-text-primary)] hover:bg-[#24292E] cursor-pointer"
                  >
                    <span>Create New Version</span>
                    <span className="font-mono text-[10px] text-[var(--kx-text-muted)]">v{asset.version + 1}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onResetCamera();
                    setMoreMenuOpen(false);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-[var(--kx-text-primary)] hover:bg-[#24292E] cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Reset Camera View</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onRestoreAssembled();
                    setMoreMenuOpen(false);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-[var(--kx-text-primary)] hover:bg-[#24292E] cursor-pointer"
                >
                  <span>Restore Assembled View</span>
                </button>
                <div className="my-1 border-t border-[var(--kx-border-subtle)]" />
                {!confirmResetDefaults ? (
                  <button
                    type="button"
                    onClick={() => setConfirmResetDefaults(true)}
                    className="flex w-full items-center px-3 py-2 text-left text-xs text-[#d17873] hover:bg-[#24292E] cursor-pointer"
                  >
                    Reset to Architecture Defaults
                  </button>
                ) : (
                  <div className="space-y-2 px-3 py-2">
                    <p className="text-[11px] text-[var(--kx-text-secondary)]">
                      Reset all dimensions & parts?
                    </p>
                    <div className="flex gap-1.5">
                      <Button variant="danger" size="sm" onClick={handleResetToDefaults} className="flex-1">
                        Confirm
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => setConfirmResetDefaults(false)}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          <Button variant="primary" size="sm" onClick={onSave} className="h-8 whitespace-nowrap shrink-0">
            <Save className="h-3.5 w-3.5" />
            <span>{asset.source === 'factory' ? 'Save Copy' : 'Save'}</span>
          </Button>
        </div>
      </header>

      {/* ================= DESKTOP 3-COLUMN WORKSPACE / MOBILE STAGE ================= */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* AREA B: LEFT ASSEMBLY EXPLORER (Desktop Fixed Column) */}
        <aside className="pointer-events-auto hidden w-[256px] shrink-0 flex-col border-r border-[var(--kx-border-subtle)] lg:flex">
          <AssemblyExplorer
            arch={arch}
            config={config}
            selectedSlotId={selectedSlotId}
            isolatedSlotId={isolatedSlotId}
            showConnected={showConnected}
            hiddenSlots={hiddenSlots}
            onSelectSlot={handleSelectSlot}
            onToggleHiddenSlot={onToggleHiddenSlot}
            onToggleIsolateSlot={onToggleIsolateSlot}
            onToggleShowConnected={() => setShowConnected((v) => !v)}
          />
        </aside>

        {/* AREA C: DOMINANT CENTRAL 3D VIEWPORT */}
        <main
          ref={viewportRef}
          className="relative flex min-h-0 min-w-0 flex-1 flex-col justify-between bg-transparent p-3"
        >
          {/* Minimal floating top notice / feedback toast — never obscures engine */}
          <div className="flex items-start justify-between gap-2">
            <p className="text-[11px] text-[var(--kx-text-muted)]/90">
              Procedural CAD visualization · Click a part to inspect
            </p>
            {feedback && (
              <div className="pointer-events-auto flex max-w-sm items-center gap-2 rounded-[2px] border border-[var(--kx-accent)]/60 bg-[#171A1D]/95 px-3 py-1.5 text-[11px] text-[var(--kx-text-primary)]">
                <span className="min-w-0 flex-1">{feedback}</span>
                <button
                  type="button"
                  onClick={() => setFeedback(null)}
                  className="text-[var(--kx-text-muted)] hover:text-[var(--kx-text-primary)] cursor-pointer"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )}
          </div>

          {/* Subtle viewport controls footer (desktop orbit hint + mobile drawer triggers) */}
          <div className="flex items-end justify-between gap-2">
            <p className="hidden text-[11px] text-[var(--kx-text-muted)]/75 lg:block">
              Drag to orbit · Scroll to zoom · Right-drag to pan
            </p>

            {/* Mobile panel trigger buttons (mutually exclusive drawers) */}
            <div className="pointer-events-auto flex w-full items-center justify-between gap-2 lg:hidden">
              <button
                type="button"
                onClick={() => {
                  setMobileInspectorOpen(false);
                  setMobileExplorerOpen(true);
                }}
                className="flex h-10 flex-1 items-center justify-center gap-2 rounded-[2px] border border-[var(--kx-border-default)] bg-[#14171A]/95 text-xs font-medium text-[var(--kx-text-primary)] cursor-pointer"
              >
                <Layers className="h-3.5 w-3.5 text-[var(--kx-accent)]" />
                <span>Assembly</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileExplorerOpen(false);
                  setMobileInspectorOpen(true);
                }}
                className="flex h-10 flex-1 items-center justify-center gap-2 rounded-[2px] border border-[var(--kx-border-default)] bg-[#14171A]/95 text-xs font-medium text-[var(--kx-text-primary)] cursor-pointer"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--kx-accent)]" />
                <span>Inspector</span>
              </button>
            </div>
          </div>
        </main>

        {/* AREA D: RIGHT INSPECTOR PANEL (Desktop Fixed Column) */}
        <aside className="pointer-events-auto hidden w-[328px] shrink-0 flex-col border-l border-[var(--kx-border-subtle)] lg:flex xl:w-[360px]">
          <EngineInspectorPanel
            tab={inspectorTab}
            arch={arch}
            config={config}
            metrics={metrics}
            registry={registry}
            selectedSlotId={selectedSlotId}
            isolatedSlotId={isolatedSlotId}
            showConnected={showConnected}
            hiddenSlots={hiddenSlots}
            rpm={rpm}
            throttle={throttle}
            simSnapshot={simSnapshot}
            onChangeTab={setInspectorTab}
            onSelectSlot={handleSelectSlot}
            onToggleHiddenSlot={onToggleHiddenSlot}
            onToggleIsolateSlot={onToggleIsolateSlot}
            onToggleShowConnected={() => setShowConnected((v) => !v)}
            onInstallCandidate={handleInstallCandidate}
            onUpdateConfigField={updateConfigField}
            onChangeRpm={setRpm}
            onChangeThrottle={setThrottle}
            onScrubCycleAngle={handleScrubCycleAngle}
          />
        </aside>

        {/* MOBILE DRAWER: ASSEMBLY EXPLORER */}
        {mobileExplorerOpen && (
          <div className="pointer-events-auto fixed inset-0 z-40 flex lg:hidden">
            <div
              className="absolute inset-0 bg-black/60"
              onClick={() => setMobileExplorerOpen(false)}
            />
            <div className="relative z-10 h-full w-[min(86vw,300px)] border-r border-[var(--kx-border-default)] bg-[#14171A] shadow-2xl">
              <AssemblyExplorer
                arch={arch}
                config={config}
                selectedSlotId={selectedSlotId}
                isolatedSlotId={isolatedSlotId}
                showConnected={showConnected}
                hiddenSlots={hiddenSlots}
                onSelectSlot={(slot) => {
                  handleSelectSlot(slot);
                  setMobileExplorerOpen(false);
                }}
                onToggleHiddenSlot={onToggleHiddenSlot}
                onToggleIsolateSlot={onToggleIsolateSlot}
                onToggleShowConnected={() => setShowConnected((v) => !v)}
                onCloseMobile={() => setMobileExplorerOpen(false)}
              />
            </div>
          </div>
        )}

        {/* MOBILE BOTTOM SHEET: INSPECTOR */}
        {mobileInspectorOpen && (
          <div className="pointer-events-auto fixed inset-0 z-40 flex flex-col justify-end lg:hidden">
            <div
              className="absolute inset-0 bg-black/55"
              onClick={() => setMobileInspectorOpen(false)}
            />
            <div className="relative z-10 flex h-[62vh] max-h-[540px] flex-col rounded-t-[4px] border-t border-[var(--kx-border-default)] bg-[#14171A] pb-[env(safe-area-inset-bottom)] shadow-2xl">
              <EngineInspectorPanel
                tab={inspectorTab}
                arch={arch}
                config={config}
                metrics={metrics}
                registry={registry}
                selectedSlotId={selectedSlotId}
                isolatedSlotId={isolatedSlotId}
                showConnected={showConnected}
                hiddenSlots={hiddenSlots}
                rpm={rpm}
                throttle={throttle}
                simSnapshot={simSnapshot}
                onChangeTab={setInspectorTab}
                onSelectSlot={handleSelectSlot}
                onToggleHiddenSlot={onToggleHiddenSlot}
                onToggleIsolateSlot={onToggleIsolateSlot}
                onToggleShowConnected={() => setShowConnected((v) => !v)}
                onInstallCandidate={handleInstallCandidate}
                onUpdateConfigField={updateConfigField}
                onChangeRpm={setRpm}
                onChangeThrottle={setThrottle}
                onScrubCycleAngle={handleScrubCycleAngle}
                onCloseMobile={() => setMobileInspectorOpen(false)}
              />
            </div>
          </div>
        )}
      </div>

      {/* ================= DEDICATED BOTTOM ENGINE CONTROL STRIP ================= */}
      <footer className="pointer-events-auto shrink-0 border-t border-[var(--kx-border-subtle)] bg-[#101214] pb-[env(safe-area-inset-bottom)]">
        <div className="flex flex-col gap-2 px-3 py-2 lg:h-[52px] lg:flex-row lg:items-center lg:justify-between lg:gap-4 lg:py-0 lg:px-4">
          {/* GROUP A — VIEW MODE */}
          <div className="kx-no-scrollbar flex items-center gap-1 overflow-x-auto">
            <span className="mr-1.5 hidden text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--kx-text-muted)] xl:inline">
              View
            </span>
            {VIEW_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => onChangeViewMode(m.id)}
                className={`h-8 shrink-0 whitespace-nowrap rounded-[2px] border px-2.5 text-[11px] font-medium transition-colors cursor-pointer ${
                  viewMode === m.id
                    ? 'border-[var(--kx-accent)] bg-[#1C2024] text-[var(--kx-text-primary)]'
                    : 'border-transparent text-[var(--kx-text-secondary)] hover:bg-[#171A1D] hover:text-[var(--kx-text-primary)]'
                }`}
              >
                {m.label}
              </button>
            ))}
            {viewMode === 'exploded' && (
              <input
                type="range"
                aria-label="Exploded view separation"
                min={0}
                max={1}
                step={0.01}
                value={explodedFactor}
                onChange={(e) => onChangeExplodedFactor(Number(e.target.value))}
                className="ml-2 h-1.5 w-20 shrink-0 cursor-pointer appearance-none rounded-[1px] bg-[#24292E] accent-[#C7A36A]"
              />
            )}
          </div>

          {/* GROUP B — ANIMATION */}
          <div className="kx-no-scrollbar flex items-center justify-between gap-2 overflow-x-auto border-t border-[var(--kx-border-subtle)]/70 pt-2 lg:justify-start lg:border-t-0 lg:border-l lg:border-[var(--kx-border-subtle)] lg:pt-0 lg:pl-4">
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setPlaying((p) => !p)}
                className="flex h-8 items-center gap-1.5 rounded-[2px] border border-[var(--kx-border-subtle)] bg-[#171A1D] px-2.5 text-[11px] font-medium text-[var(--kx-text-primary)] hover:border-[var(--kx-accent)] whitespace-nowrap cursor-pointer"
              >
                {playing ? <Pause className="h-3.5 w-3.5 text-[var(--kx-accent)]" /> : <Play className="h-3.5 w-3.5" />}
                <span>{playing ? 'Pause' : 'Play'}</span>
              </button>
              <button
                type="button"
                onClick={() => setSlowMo((s) => !s)}
                className={`h-8 shrink-0 whitespace-nowrap rounded-[2px] border px-2.5 text-[11px] font-medium cursor-pointer ${
                  slowMo
                    ? 'border-[var(--kx-accent)] bg-[#1C2024] text-[var(--kx-accent)]'
                    : 'border-[var(--kx-border-subtle)] bg-[#171A1D] text-[var(--kx-text-secondary)]'
                }`}
              >
                Slow-Mo
              </button>
            </div>

            <div className="flex items-center gap-0.5 shrink-0">
              {SPEED_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    setSpeedFactor(opt.value);
                    if (opt.value > 0.2) setSlowMo(false);
                  }}
                  className={`h-7 rounded-[2px] px-2 font-mono text-[10.5px] tabular-nums cursor-pointer ${
                    Math.abs(speedFactor - opt.value) < 0.01
                      ? 'bg-[#24292E] text-[var(--kx-accent)]'
                      : 'text-[var(--kx-text-muted)] hover:text-[var(--kx-text-primary)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* GROUP C — SIMULATION STATUS (Desktop unboxed tabular telemetry) */}
          <div className="hidden shrink-0 items-center gap-2 border-l border-[var(--kx-border-subtle)] pl-4 font-mono text-[11px] tabular-nums text-[var(--kx-text-secondary)] xl:flex">
            <span className="text-[var(--kx-text-muted)]">
              {playing ? 'Kinematics' : 'Paused'}
            </span>
            <span aria-hidden="true">·</span>
            <span>{rpm} RPM</span>
            <span aria-hidden="true">·</span>
            <span>{cycleDeg.toFixed(0)}°/{arch.cycleDegrees}°</span>
            <span aria-hidden="true">·</span>
            <span className="text-[var(--kx-text-muted)]">{fixedStepMs.toFixed(1)} ms</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
