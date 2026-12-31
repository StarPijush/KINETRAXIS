import type { ScreenId } from '../../app/AppState';
import { Button } from '../../components/buttons/Button';

interface MainMenuProps {
  selectedVehicleId: string;
  selectedMapId: string;
  onNavigate: (screen: ScreenId) => void;
}

const PRIMARY_NAV: { id: 'drive' | ScreenId; label: string }[] = [
  { id: 'drive', label: 'DRIVE' },
  { id: 'garage', label: 'GARAGE' },
  { id: 'engine', label: 'ENGINE' },
  { id: 'maps', label: 'MAPS' },
  { id: 'vehicles', label: 'VEHICLES' },
  { id: 'settings', label: 'SETTINGS' },
];

export function MainMenu({
  onNavigate,
}: MainMenuProps) {
  const handleNavClick = (id: 'drive' | ScreenId) => {
    onNavigate(id);
  };

  return (
    <div className="kx-screen-enter pointer-events-none relative z-10 flex h-full w-full flex-col">
      {/* Contrast scrim keeping typography legible while preserving the dominant showroom */}
      <div aria-hidden="true" className="kx-scrim-left pointer-events-none absolute inset-0" />

      <div className="relative flex flex-1 flex-col justify-between px-6 py-8 sm:px-10 sm:py-10 lg:px-14 lg:py-12">
        {/* Top Wordmark */}
        <header className="pointer-events-auto flex items-center gap-3">
          <svg
            viewBox="0 0 24 24"
            className="h-5 w-5 shrink-0 text-[var(--kx-accent)]"
            fill="none"
            aria-hidden="true"
          >
            <path d="M4 19L10.5 5H13.5L7 19H4Z" fill="currentColor" />
            <path d="M12 19L18.5 5H21L14.5 19H12Z" fill="currentColor" fillOpacity="0.45" />
          </svg>
          <span className="kx-wordmark text-lg text-[var(--kx-text-primary)]">KINETRAXIS</span>
        </header>

        {/* Centered Left Column: Navigation + Hero Lockup + Primary Actions */}
        <div className="pointer-events-auto my-auto flex w-full max-w-[440px] flex-col gap-10 py-8 lg:gap-12">
          <nav aria-label="Main menu" className="flex flex-col items-start gap-1">
            {PRIMARY_NAV.map((item) => {
              const isPrimary = item.id === 'drive';
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavClick(item.id)}
                  className={`group flex items-center gap-4 py-1.5 text-left transition-colors duration-150 cursor-pointer ${
                    isPrimary
                      ? 'text-[var(--kx-text-primary)]'
                      : 'text-[var(--kx-text-secondary)] hover:text-[var(--kx-text-primary)]'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`h-[1.5px] shrink-0 transition-all duration-150 ${
                      isPrimary
                        ? 'w-6 bg-[var(--kx-accent)]'
                        : 'w-2 bg-[rgba(241,242,240,0.22)] group-hover:w-5 group-hover:bg-[var(--kx-accent)]'
                    }`}
                  />
                  <span className="kx-display text-[1.45rem] font-medium tracking-[0.14em] leading-none">
                    {item.label}
                  </span>
                </button>
              );
            })}
          </nav>

          <div className="h-px w-16 bg-[var(--kx-border-default)]" aria-hidden="true" />

          <div>
            <h1 className="kx-heading-xl">KINETRAXIS</h1>
            <p className="mt-2.5 text-xs font-medium tracking-[0.2em] uppercase text-[var(--kx-text-secondary)]">
              Vehicle Simulation Sandbox
            </p>
            <p className="mt-3 text-sm text-[var(--kx-text-secondary)]">
              Explore. Configure. Experiment.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Button
                variant="primary"
                size="lg"
                onClick={() => onNavigate('drive')}
              >
                Enter Sandbox
              </Button>
              <Button
                variant="secondary"
                size="lg"
                onClick={() => onNavigate('garage')}
              >
                Open Garage
              </Button>
            </div>
          </div>
        </div>

        {/* Intentional quiet bottom margin preserving cinematic framing */}
        <div className="h-4 shrink-0" aria-hidden="true" />
      </div>
    </div>
  );
}
