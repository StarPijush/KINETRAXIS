import { useState } from 'react';
import { MAPS, getMapById } from '../../data/maps';
import type { ScreenId } from '../../app/AppState';
import { InternalPageHeader } from '../../components/navigation/InternalPageHeader';
import { Button } from '../../components/buttons/Button';
import { SpecRow } from '../../components/typography/SpecRow';
import { StatusText } from '../../components/status/StatusText';

interface MapsProps {
  selectedMapId: string;
  onSelectMap: (mapId: string) => void;
  onNavigate: (screen: ScreenId) => void;
  onBack: () => void;
}

export function Maps({ selectedMapId, onSelectMap, onNavigate, onBack }: MapsProps) {
  const [focusedMapId, setFocusedMapId] = useState(selectedMapId);
  const [confirmNote, setConfirmNote] = useState<string | null>(null);

  const focusedMap = getMapById(focusedMapId);
  const isSelected = focusedMap.id === selectedMapId;

  const handleSelectEnvironment = () => {
    onSelectMap(focusedMap.id);
    setConfirmNote(`${focusedMap.name} saved as active preview environment.`);
    window.setTimeout(() => setConfirmNote(null), 2600);
  };

  return (
    <div className="kx-screen-enter flex h-full w-full flex-col bg-[#101214]">
      <InternalPageHeader onBack={onBack} />

      <div className="kx-scroll-y flex-1">
        <div className="mx-auto flex max-w-[1440px] flex-col gap-6 p-6 lg:p-8">
          {/* Page heading */}
          <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[var(--kx-border-subtle)] pb-5">
            <div>
              <p className="kx-label">Environment Selection</p>
              <h1 className="kx-heading-lg mt-1">Proving Grounds &amp; Maps</h1>
            </div>
            <p className="max-w-md text-xs text-[var(--kx-text-muted)]">
              Environments shown below are visual previews and design specifications. Playable
              terrain loading is scheduled after physics runtime integration.
            </p>
          </div>

          {/* Dominant Preview Split */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_360px]">
            {/* Large 16:9 Environment Preview */}
            <div className="relative aspect-video w-full overflow-hidden border border-[var(--kx-border-subtle)] bg-[#171A1D]">
              <img
                src={focusedMap.previewImage}
                alt={`${focusedMap.name} preview`}
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#101214]/92 via-[#101214]/20 to-transparent"
              />
              <div className="absolute bottom-0 left-0 right-0 flex flex-wrap items-end justify-between gap-4 p-6">
                <div>
                  <div className="flex items-center gap-2.5 text-[11px] tracking-[0.1em] uppercase text-[var(--kx-text-secondary)]">
                    <span className="kx-mono-num text-[var(--kx-accent)]">{focusedMap.code}</span>
                    <span aria-hidden="true">·</span>
                    <span>{focusedMap.category}</span>
                    <span aria-hidden="true">·</span>
                    <span>{focusedMap.terrainType}</span>
                  </div>
                  <h2 className="kx-heading-xl mt-1.5 text-[2rem] lg:text-[2.6rem]">
                    {focusedMap.name}
                  </h2>
                </div>

                <StatusText
                  tone={focusedMap.status === 'Preview Only' ? 'warn' : 'neutral'}
                  label={focusedMap.status}
                />
              </div>
            </div>

            {/* Right Specification Rail */}
            <div className="flex flex-col justify-between border border-[var(--kx-border-subtle)] bg-[#171A1D] p-6">
              <div>
                <p className="kx-label">Environment Brief</p>
                <p className="mt-3 text-sm leading-relaxed text-[var(--kx-text-secondary)]">
                  {focusedMap.shortDescription}
                </p>

                <div className="mt-5 border-t border-[var(--kx-border-subtle)] pt-4">
                  <SpecRow label="Terrain Type" value={focusedMap.terrainType} mono={false} />
                  <SpecRow label="Target Area" value={focusedMap.estimatedArea} />
                  <SpecRow label="Elevation Span" value={focusedMap.elevationRange} />
                  <SpecRow label="Implementation" value={focusedMap.status} mono={false} />
                </div>

                <div className="mt-5 border-t border-[var(--kx-border-subtle)] pt-4">
                  <p className="kx-label">Planned Surface Features</p>
                  <ul className="mt-3 space-y-2 text-xs text-[var(--kx-text-secondary)]">
                    {focusedMap.details.map((line) => (
                      <li key={line} className="flex items-start gap-2.5">
                        <span
                          aria-hidden="true"
                          className="mt-1.5 h-1 w-1 shrink-0 bg-[var(--kx-accent)]"
                        />
                        <span>{line}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              <div className="mt-6 border-t border-[var(--kx-border-subtle)] pt-5">
                <Button
                  variant={isSelected ? 'secondary' : 'primary'}
                  size="lg"
                  onClick={handleSelectEnvironment}
                  className="w-full"
                >
                  {isSelected ? 'Environment Selected' : 'Select Environment'}
                </Button>
                {confirmNote && (
                  <p className="mt-2.5 text-center text-[11px] text-[#6fa985]">{confirmNote}</p>
                )}
              </div>
            </div>
          </div>

          {/* Environment Thumbnail Grid */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {MAPS.map((map) => {
              const active = map.id === focusedMap.id;
              const selected = map.id === selectedMapId;
              return (
                <button
                  key={map.id}
                  type="button"
                  onClick={() => {
                    setFocusedMapId(map.id);
                    setConfirmNote(null);
                  }}
                  className={`group flex flex-col border text-left transition-colors duration-150 cursor-pointer ${
                    active
                      ? 'border-[var(--kx-accent)] bg-[#1C2024]'
                      : 'border-[var(--kx-border-subtle)] bg-[#171A1D] hover:border-[var(--kx-border-strong)]'
                  }`}
                >
                  <div className="relative aspect-[16/9] w-full overflow-hidden bg-[#101214]">
                    <img
                      src={map.previewImage}
                      alt={map.name}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                  </div>
                  <div className="flex flex-col gap-1 p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium text-[var(--kx-text-primary)]">
                        {map.name}
                      </span>
                      {selected && (
                        <span className="text-[10px] font-medium tracking-[0.08em] uppercase text-[var(--kx-accent)] shrink-0">
                          Active
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 text-[11px] text-[var(--kx-text-muted)]">
                      <span>{map.category}</span>
                      <span aria-hidden="true">·</span>
                      <span>{map.terrainType}</span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
