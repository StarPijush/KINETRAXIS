import { useMemo, useState } from 'react';
import {
  VEHICLES,
  VEHICLE_CATEGORIES,
  type VehicleCategory,
} from '../../data/vehicles';
import type { ScreenId } from '../../app/AppState';
import { InternalPageHeader } from '../../components/navigation/InternalPageHeader';
import { Button } from '../../components/buttons/Button';
import { SpecRow } from '../../components/typography/SpecRow';
import { VehicleSchematic } from '../../components/VehicleSchematic';
import { StatusText } from '../../components/status/StatusText';

interface VehiclesProps {
  selectedVehicleId: string;
  onSelectVehicle: (vehicleId: string, resetFinish?: boolean) => void;
  onNavigate: (screen: ScreenId) => void;
  onBack: () => void;
}

export function Vehicles({
  selectedVehicleId,
  onSelectVehicle,
  onNavigate,
  onBack,
}: VehiclesProps) {
  const [filter, setFilter] = useState<'All' | VehicleCategory>('All');
  const [focusedId, setFocusedId] = useState(selectedVehicleId);

  const filteredVehicles = useMemo(() => {
    if (filter === 'All') return VEHICLES;
    return VEHICLES.filter((v) => v.category === filter);
  }, [filter]);

  const focusedVehicle =
    filteredVehicles.find((v) => v.id === focusedId) ?? filteredVehicles[0] ?? null;

  return (
    <div className="kx-screen-enter flex h-full w-full flex-col bg-[#101214]">
      <InternalPageHeader onBack={onBack} />

      <div className="kx-scroll-y flex-1">
        <div className="mx-auto flex max-w-[1440px] flex-col gap-6 p-6 lg:p-8">
          {/* Header & Filter Bar */}
          <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[var(--kx-border-subtle)] pb-5">
            <div>
              <p className="kx-label">Reference Fleet</p>
              <h1 className="kx-heading-lg mt-1">Vehicles Catalogue</h1>
            </div>

            <div
              role="tablist"
              aria-label="Filter vehicles by category"
              className="flex flex-wrap items-center gap-1 border border-[var(--kx-border-subtle)] bg-[#171A1D] p-1"
            >
              {VEHICLE_CATEGORIES.map((category) => {
                const active = filter === category;
                return (
                  <button
                    key={category}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setFilter(category)}
                    className={`px-3.5 py-1.5 text-xs font-medium tracking-[0.06em] uppercase transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-[#24292E] text-[var(--kx-accent)]'
                        : 'text-[var(--kx-text-muted)] hover:text-[var(--kx-text-primary)]'
                    }`}
                  >
                    {category}
                  </button>
                );
              })}
            </div>
          </div>

          {filteredVehicles.length === 0 ? (
            <div className="border border-[var(--kx-border-subtle)] bg-[#171A1D] p-12 text-center">
              <p className="kx-heading-md">No Vehicles in Category</p>
              <p className="mx-auto mt-2 max-w-md text-sm text-[var(--kx-text-secondary)]">
                No {filter.toLowerCase()} placeholder models are registered in the current
                foundation fleet configuration.
              </p>
              <Button variant="secondary" size="sm" onClick={() => setFilter('All')} className="mt-5">
                Show All Vehicles
              </Button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_400px]">
              {/* Catalogue Grid */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {filteredVehicles.map((vehicle) => {
                  const isFocused = focusedVehicle?.id === vehicle.id;
                  const isSelected = selectedVehicleId === vehicle.id;
                  return (
                    <button
                      key={vehicle.id}
                      type="button"
                      onClick={() => setFocusedId(vehicle.id)}
                      className={`flex flex-col justify-between border p-5 text-left transition-colors duration-150 cursor-pointer ${
                        isFocused
                          ? 'border-[var(--kx-accent)] bg-[#1C2024]'
                          : 'border-[var(--kx-border-subtle)] bg-[#171A1D] hover:border-[var(--kx-border-strong)]'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2 text-[11px] tracking-[0.08em] uppercase text-[var(--kx-text-muted)]">
                          <span className="kx-mono-num text-[var(--kx-accent)]">{vehicle.code}</span>
                          <span>{vehicle.category}</span>
                        </div>
                        <div className="my-5 flex items-center justify-center border border-[var(--kx-border-subtle)] bg-[#101214] px-4 py-6">
                          <VehicleSchematic vehicle={vehicle} active={isFocused} />
                        </div>
                        <div className="flex items-baseline justify-between gap-2">
                          <h2 className="kx-heading-md">{vehicle.name}</h2>
                          {isSelected && (
                            <span className="text-[10px] font-medium tracking-[0.08em] uppercase text-[var(--kx-accent)]">
                              Selected
                            </span>
                          )}
                        </div>
                        <p className="mt-2 text-xs leading-relaxed text-[var(--kx-text-secondary)]">
                          {vehicle.shortDescription}
                        </p>
                      </div>

                      <div className="mt-4 flex items-center justify-between border-t border-[var(--kx-border-subtle)] pt-3 text-[11px] text-[var(--kx-text-muted)]">
                        <span className="kx-mono-num">
                          {vehicle.specs.powerHp} hp · {vehicle.specs.massKg} kg · {vehicle.specs.drivetrain}
                        </span>
                        <StatusText
                          tone={vehicle.availability === 'Placeholder Ready' ? 'ok' : 'warn'}
                          label={vehicle.availability}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Detail Specification Column */}
              {focusedVehicle && (
                <aside className="flex flex-col justify-between border border-[var(--kx-border-subtle)] bg-[#171A1D] p-6">
                  <div>
                    <div className="flex items-center justify-between">
                      <span className="kx-label">Technical Sheet</span>
                      <span className="kx-mono-num text-xs text-[var(--kx-accent)]">
                        {focusedVehicle.code}
                      </span>
                    </div>
                    <h2 className="kx-heading-lg mt-2">{focusedVehicle.name}</h2>
                    <div className="mt-1 flex items-center gap-2 text-xs text-[var(--kx-text-muted)]">
                      <span>{focusedVehicle.category}</span>
                      <span aria-hidden="true">·</span>
                      <span>{focusedVehicle.specs.targetRole}</span>
                    </div>

                    <div className="my-5 border border-[var(--kx-border-subtle)] bg-[#101214] p-5">
                      <VehicleSchematic vehicle={focusedVehicle} active />
                    </div>

                    <p className="text-xs leading-relaxed text-[var(--kx-text-secondary)]">
                      {focusedVehicle.shortDescription}
                    </p>
                    <p className="mt-2 text-[11px] leading-relaxed text-[var(--kx-text-muted)]">
                      {focusedVehicle.notes}
                    </p>

                    <div className="mt-5 border-t border-[var(--kx-border-subtle)] pt-4">
                      <SpecRow label="Curb Mass (est.)" value={`${focusedVehicle.specs.massKg.toLocaleString()} kg`} />
                      <SpecRow label="Target Output" value={`${focusedVehicle.specs.powerHp} hp`} />
                      <SpecRow label="Drivetrain" value={focusedVehicle.specs.drivetrain} />
                      <SpecRow label="Transmission" value={focusedVehicle.specs.transmission} mono={false} />
                      <SpecRow label="Engine Layout" value={focusedVehicle.specs.layout} mono={false} />
                      <SpecRow label="Wheelbase" value={`${focusedVehicle.specs.wheelbaseMm} mm`} />
                      <SpecRow label="Overall Length" value={`${focusedVehicle.specs.lengthMm} mm`} />
                      <SpecRow label="Asset Status" value={focusedVehicle.availability} mono={false} />
                    </div>
                  </div>

                  <div className="mt-6 flex flex-col gap-2.5 border-t border-[var(--kx-border-subtle)] pt-5">
                    <Button
                      variant="primary"
                      size="lg"
                      onClick={() => {
                        onSelectVehicle(focusedVehicle.id, true);
                        onNavigate('garage');
                      }}
                      className="w-full"
                    >
                      Inspect in Garage
                    </Button>
                    <Button
                      variant="secondary"
                      size="md"
                      onClick={() => onSelectVehicle(focusedVehicle.id, false)}
                      className="w-full"
                    >
                      {selectedVehicleId === focusedVehicle.id
                        ? 'Currently Selected'
                        : 'Set as Active Vehicle'}
                    </Button>
                  </div>
                </aside>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
