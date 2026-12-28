import { useState } from 'react';
import { VEHICLES, getVehicleById } from '../../data/vehicles';
import type { CustomEngineAsset } from '../../engine/library/EngineLibraryTypes';
import type { InstalledEngineReference } from '../../integration/garage/EngineInstallationService';
import { InternalPageHeader } from '../../components/navigation/InternalPageHeader';
import { Button } from '../../components/buttons/Button';
import { VehicleSchematic } from '../../components/VehicleSchematic';
import { GarageEngineDrawer } from './GarageEngineDrawer';

interface GarageProps {
  selectedVehicleId: string;
  installedEngineRef?: InstalledEngineReference;
  factoryEngines: CustomEngineAsset[];
  customEngines: CustomEngineAsset[];
  onSelectVehicle: (vehicleId: string, resetFinish?: boolean) => void;
  onInstallEngine: (ref: InstalledEngineReference) => void;
  onOpenStudio: () => void;
  onOpenWorkshop: () => void;
  onBack: () => void;
}

export function Garage({
  selectedVehicleId,
  installedEngineRef,
  factoryEngines,
  customEngines,
  onSelectVehicle,
  onInstallEngine,
  onOpenStudio,
  onOpenWorkshop,
  onBack,
}: GarageProps) {
  const vehicle = getVehicleById(selectedVehicleId);
  const [engineDrawerOpen, setEngineDrawerOpen] = useState(false);

  return (
    <div className="kx-screen-enter pointer-events-none relative z-10 flex h-full w-full flex-col">
      <div className="pointer-events-auto">
        <InternalPageHeader onBack={onBack} />
      </div>

      {/* Subtle right contrast scrim on desktop so compact selector stays crisp */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 top-14 hidden bg-gradient-to-l from-[#101214]/88 via-[#101214]/15 to-transparent lg:block"
      />

      {/* Two-Part Garage Composition */}
      <div className="relative flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Dominant 3D Showroom Viewport Area */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col justify-between p-5 sm:p-7 lg:p-10">
          {/* Clean Selected Vehicle Name Only */}
          <div>
            <h1 className="kx-heading-xl">{vehicle.name}</h1>
          </div>

          {/* Bottom Action & Mobile Selector */}
          <div className="flex flex-col gap-3">
            <div className="pointer-events-auto flex flex-col gap-2.5 sm:flex-row sm:items-center">
              <div className="w-full sm:w-[228px]">
                <Button
                  variant="primary"
                  size="lg"
                  onClick={onOpenStudio}
                  className="w-full h-12 rounded-[2px] border-[var(--kx-accent)] text-xs font-semibold tracking-[0.12em]"
                >
                  Modify Vehicle
                </Button>
              </div>
              <div className="w-full sm:w-[200px]">
                <Button
                  variant="secondary"
                  size="lg"
                  onClick={() => setEngineDrawerOpen(true)}
                  className="w-full h-12 rounded-[2px] text-xs font-semibold tracking-[0.12em]"
                >
                  Engine Swap
                </Button>
              </div>
            </div>

            {/* Narrow/Mobile Horizontal Vehicle Selector — uniform h-12 matching Modify Vehicle */}
            <div
              role="listbox"
              aria-label="Select vehicle"
              className="pointer-events-auto kx-no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 pb-1 lg:hidden"
            >
              {VEHICLES.map((item) => {
                const isSelected = item.id === vehicle.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => onSelectVehicle(item.id, false)}
                    className={`flex h-12 w-[176px] shrink-0 items-center gap-2.5 rounded-[2px] border px-3 text-left transition-colors duration-150 cursor-pointer ${
                      isSelected
                        ? 'border-[var(--kx-accent)] bg-[#1C2024]/95'
                        : 'border-[var(--kx-border-default)] bg-[#14171A]/88 hover:border-[var(--kx-border-strong)] hover:bg-[#1C2024]/90'
                    }`}
                  >
                    <div className="flex h-7 w-11 shrink-0 items-center justify-center">
                      <VehicleSchematic vehicle={item} active={isSelected} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p
                        className={`truncate text-xs font-medium leading-tight tracking-[0.02em] ${
                          isSelected
                            ? 'text-[var(--kx-text-primary)]'
                            : 'text-[var(--kx-text-secondary)]'
                        }`}
                      >
                        {item.name}
                      </p>
                      <p className="mt-0.5 truncate text-[10px] font-medium leading-none tracking-[0.08em] uppercase text-[var(--kx-text-muted)]">
                        {item.category}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Desktop Compact Vertical Vehicle Selector */}
        <aside className="pointer-events-auto hidden w-[290px] shrink-0 flex-col border-l border-[var(--kx-border-subtle)] bg-[#14171A]/92 p-5 backdrop-blur-sm lg:flex xl:w-[310px]">
          <p className="px-1 text-[10px] font-medium tracking-[0.16em] uppercase text-[var(--kx-text-muted)]">
            Vehicles
          </p>

          <div
            role="listbox"
            aria-label="Vehicle selection"
            className="mt-4 flex flex-col gap-2"
          >
            {VEHICLES.map((item) => {
              const isSelected = item.id === vehicle.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => onSelectVehicle(item.id, false)}
                  className={`group flex h-16 items-center gap-3.5 rounded-[2px] border px-3 text-left transition-colors duration-150 cursor-pointer ${
                    isSelected
                      ? 'border-[var(--kx-accent)] bg-[#1C2024]'
                      : 'border-[var(--kx-border-default)] bg-[#171A1D]/75 hover:border-[var(--kx-border-strong)] hover:bg-[#1C2024]/80'
                  }`}
                >
                  <div className="flex h-10 w-16 shrink-0 items-center justify-center">
                    <VehicleSchematic vehicle={item} active={isSelected} />
                  </div>

                  <div className="min-w-0 flex-1">
                    <p
                      className={`truncate text-sm font-medium leading-tight tracking-[0.01em] transition-colors ${
                        isSelected
                          ? 'text-[var(--kx-text-primary)]'
                          : 'text-[var(--kx-text-secondary)] group-hover:text-[var(--kx-text-primary)]'
                      }`}
                    >
                      {item.name}
                    </p>
                    <p
                      className={`mt-1 text-[10px] font-medium leading-none tracking-[0.08em] uppercase ${
                        isSelected ? 'text-[var(--kx-accent)]' : 'text-[var(--kx-text-muted)]'
                      }`}
                    >
                      {item.category}
                    </p>
                  </div>

                  <span
                    aria-hidden="true"
                    className={`h-1.5 w-1.5 shrink-0 transition-colors ${
                      isSelected ? 'bg-[var(--kx-accent)]' : 'bg-transparent'
                    }`}
                  />
                </button>
              );
            })}
          </div>
        </aside>
      </div>

      {engineDrawerOpen && (
        <GarageEngineDrawer
          vehicleId={vehicle.id}
          vehicleName={vehicle.name}
          factoryEngines={factoryEngines}
          customEngines={customEngines}
          installedEngineRef={installedEngineRef}
          onInstallEngine={(ref) => {
            onInstallEngine(ref);
            setEngineDrawerOpen(false);
          }}
          onOpenWorkshop={() => {
            setEngineDrawerOpen(false);
            onOpenWorkshop();
          }}
          onClose={() => setEngineDrawerOpen(false)}
        />
      )}
    </div>
  );
}
