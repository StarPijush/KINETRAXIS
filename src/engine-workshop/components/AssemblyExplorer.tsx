import { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Crosshair,
  Eye,
  EyeOff,
  Link2,
  X,
} from 'lucide-react';
import type { EngineArchitectureSpec } from '../../engine/architecture/engineArchitectures';
import type { EngineWorkshopConfig } from '../../engine/library/EngineLibraryTypes';
import { ASSEMBLY_GROUPS, getSlotDisplayLabel } from '../engineAssemblyMeta';

interface AssemblyExplorerProps {
  arch: EngineArchitectureSpec;
  config: EngineWorkshopConfig;
  selectedSlotId: string | null;
  isolatedSlotId: string | null;
  showConnected: boolean;
  hiddenSlots: Set<string>;
  onSelectSlot: (slotId: string | null) => void;
  onToggleHiddenSlot: (slotId: string) => void;
  onToggleIsolateSlot: (slotId: string) => void;
  onToggleShowConnected: () => void;
  onCloseMobile?: () => void;
}

export function AssemblyExplorer({
  arch,
  config,
  selectedSlotId,
  isolatedSlotId,
  showConnected,
  hiddenSlots,
  onSelectSlot,
  onToggleHiddenSlot,
  onToggleIsolateSlot,
  onToggleShowConnected,
  onCloseMobile,
}: AssemblyExplorerProps) {
  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set(['block', 'crankshaft', 'pistons', 'rods', 'head', 'valvetrain', 'intake', 'exhaust']),
  );

  const toggleGroup = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const rotaryVisibleSlots = new Set([
    'engine.block',
    'engine.crankshaft',
    'engine.pistons',
    'engine.cooling',
    'engine.lubrication',
    'engine.forced_induction',
  ]);

  const groups = ASSEMBLY_GROUPS.map((g) => ({
    ...g,
    slots: arch.isRotary ? g.slots.filter((s) => rotaryVisibleSlots.has(s)) : g.slots,
  })).filter((g) => g.slots.length > 0);

  return (
    <div className="flex h-full flex-col bg-[#14171A] text-[var(--kx-text-primary)]">
      <div className="flex items-center justify-between border-b border-[var(--kx-border-subtle)] px-3.5 py-2.5">
        <div className="min-w-0">
          <h2 className="text-[11px] font-semibold tracking-[0.14em] uppercase text-[var(--kx-text-primary)]">
            Engine Assembly
          </h2>
          <p className="mt-0.5 truncate text-[11px] text-[var(--kx-text-muted)]">
            {arch.isRotary ? 'Twin-Rotor Wankel' : `${arch.cylinderOrRotorCount}-Cyl ${arch.label}`}
          </p>
        </div>
        {onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close assembly explorer"
            className="flex h-8 w-8 items-center justify-center rounded-[2px] text-[var(--kx-text-secondary)] hover:bg-[#1C2024] hover:text-[var(--kx-text-primary)] lg:hidden cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Global tree quick actions */}
      <div className="flex items-center justify-between gap-1.5 border-b border-[var(--kx-border-subtle)] px-3 py-1.5 text-[11px]">
        <button
          type="button"
          onClick={() => onSelectSlot(null)}
          className="rounded-[2px] px-2 py-1 text-[var(--kx-text-secondary)] hover:bg-[#1C2024] hover:text-[var(--kx-text-primary)] whitespace-nowrap cursor-pointer"
        >
          Overview
        </button>
        <button
          type="button"
          onClick={onToggleShowConnected}
          disabled={!selectedSlotId}
          title="Highlight connected components"
          className={`flex items-center gap-1 rounded-[2px] px-2 py-1 whitespace-nowrap cursor-pointer disabled:opacity-40 ${
            showConnected
              ? 'bg-[#24292E] text-[var(--kx-accent)]'
              : 'text-[var(--kx-text-secondary)] hover:bg-[#1C2024] hover:text-[var(--kx-text-primary)]'
          }`}
        >
          <Link2 className="h-3 w-3" />
          <span>Connected</span>
        </button>
      </div>

      <div className="kx-scroll-y min-h-0 flex-1 py-1">
        {groups.map((group) => {
          const isOpen = expanded.has(group.id);
          const groupLabel = arch.isRotary && group.rotaryLabel ? group.rotaryLabel : group.label;
          const groupSelected = group.slots.some((s) => s === selectedSlotId);

          return (
            <div key={group.id} className="border-b border-[var(--kx-border-subtle)]/40 last:border-b-0">
              <button
                type="button"
                onClick={() => toggleGroup(group.id)}
                className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-[#1C2024]/70 cursor-pointer ${
                  groupSelected ? 'text-[var(--kx-text-primary)]' : 'text-[var(--kx-text-secondary)]'
                }`}
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  {isOpen ? (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--kx-text-muted)]" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--kx-text-muted)]" />
                  )}
                  <span className="truncate text-[11px] font-medium">{groupLabel}</span>
                </span>
                <span className="shrink-0 font-mono text-[10px] tabular-nums text-[var(--kx-text-muted)]">
                  {group.slots.length}
                </span>
              </button>

              {isOpen && (
                <div className="pb-1">
                  {group.slots.map((slotId) => {
                    const compId = config.installedSubsystems[slotId];
                    const isSelected = selectedSlotId === slotId;
                    const isHidden = hiddenSlots.has(slotId);
                    const isIsolated = isolatedSlotId === slotId;
                    const label = getSlotDisplayLabel(slotId, arch.isRotary);

                    return (
                      <div
                        key={slotId}
                        className={`flex items-center gap-1 py-1.5 pl-7 pr-2 transition-colors ${
                          isSelected
                            ? 'bg-[#24292E] text-[var(--kx-text-primary)]'
                            : 'text-[var(--kx-text-secondary)] hover:bg-[#1C2024]/50'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => onSelectSlot(slotId)}
                          className="min-w-0 flex-1 text-left cursor-pointer"
                        >
                          <p className={`truncate text-[11px] ${isSelected ? 'font-semibold text-[var(--kx-accent)]' : 'font-medium'}`}>
                            {label}
                          </p>
                          <p className="truncate font-mono text-[9.5px] text-[var(--kx-text-muted)]">
                            {compId ?? (arch.family === 'I4' ? 'Uninstalled' : 'Architecture stand-in')}
                          </p>
                        </button>
                        <button
                          type="button"
                          onClick={() => onToggleIsolateSlot(slotId)}
                          aria-label={isIsolated ? `Exit isolation for ${label}` : `Isolate ${label}`}
                          title={isIsolated ? 'Exit isolate' : 'Isolate component'}
                          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-[2px] transition-colors cursor-pointer ${
                            isIsolated
                              ? 'bg-[#C7A36A]/20 text-[var(--kx-accent)]'
                              : 'text-[var(--kx-text-muted)] hover:bg-[#171A1D] hover:text-[var(--kx-text-primary)]'
                          }`}
                        >
                          <Crosshair className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onToggleHiddenSlot(slotId)}
                          aria-label={isHidden ? `Show ${label}` : `Hide ${label}`}
                          title={isHidden ? 'Show component' : 'Hide component'}
                          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-[2px] transition-colors cursor-pointer ${
                            isHidden
                              ? 'text-[#d9a650]'
                              : 'text-[var(--kx-text-muted)] hover:bg-[#171A1D] hover:text-[var(--kx-text-primary)]'
                          }`}
                        >
                          {isHidden ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
