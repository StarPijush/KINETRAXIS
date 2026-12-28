import { APP_VERSION, BUILD_LABEL } from '../../data/settings';
import { Button } from '../../components/buttons/Button';

interface LoadingScreenProps {
  stage: string;
  progress: number; // 0 to 100 based on real initialization steps
  detail: string;
  error: string | null;
  exiting: boolean;
  onRetry: () => void;
}

export function LoadingScreen({
  stage,
  progress,
  detail,
  error,
  exiting,
  onRetry,
}: LoadingScreenProps) {
  const clamped = Math.max(0, Math.min(100, progress));

  return (
    <div
      className={`fixed inset-0 z-50 flex flex-col justify-between bg-[#101214] p-10 transition-opacity duration-500 ${
        exiting ? 'pointer-events-none opacity-0' : 'opacity-100'
      }`}
    >
      {/* Subtle architectural hairline frame */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-6 border border-[rgba(241,242,240,0.05)]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-6 bottom-6 hidden w-px bg-[rgba(241,242,240,0.025)] lg:block"
      />

      {/* Top metadata line */}
      <div className="relative flex items-center justify-between text-[11px] tracking-[0.12em] uppercase text-[var(--kx-text-muted)]">
        <span>{BUILD_LABEL}</span>
        <span className="kx-mono-num">v{APP_VERSION}</span>
      </div>

      {/* Centered wordmark & initialization bar */}
      <div className="relative mx-auto flex w-full max-w-md flex-col items-start">
        <div className="flex items-center gap-3">
          <svg
            viewBox="0 0 24 24"
            className="h-6 w-6 text-[var(--kx-accent)]"
            fill="none"
            aria-hidden="true"
          >
            <path d="M4 19L10.5 5H13.5L7 19H4Z" fill="currentColor" />
            <path d="M12 19L18.5 5H21L14.5 19H12Z" fill="currentColor" fillOpacity="0.45" />
          </svg>
          <span className="kx-wordmark text-3xl text-[var(--kx-text-primary)]">KINETRAXIS</span>
        </div>
        <p className="mt-2.5 text-xs tracking-[0.18em] uppercase text-[var(--kx-text-secondary)]">
          Vehicle Simulation Sandbox
        </p>

        {error ? (
          <div className="mt-10 w-full border border-[rgba(191,90,84,0.45)] bg-[#171A1D] p-5">
            <p className="text-[11px] font-medium tracking-[0.1em] uppercase text-[#cf6f69]">
              Initialization Failed
            </p>
            <p className="mt-2 text-sm text-[var(--kx-text-secondary)]">{error}</p>
            <Button variant="secondary" size="sm" onClick={onRetry} className="mt-5">
              Retry Initialization
            </Button>
          </div>
        ) : (
          <div className="mt-10 w-full">
            <div className="flex items-baseline justify-between gap-4">
              <span className="text-xs font-medium tracking-[0.04em] text-[var(--kx-text-primary)]">
                {stage}
              </span>
              <span className="kx-mono-num text-[11px] text-[var(--kx-text-muted)]">
                {Math.round(clamped)}%
              </span>
            </div>

            <div className="mt-2.5 h-[2px] w-full overflow-hidden bg-[rgba(241,242,240,0.09)]">
              <div
                className="h-full bg-[var(--kx-accent)] transition-transform duration-300 ease-out origin-left"
                style={{ transform: `scaleX(${clamped / 100})` }}
              />
            </div>

            <p className="mt-2.5 truncate text-[11px] text-[var(--kx-text-muted)]">{detail}</p>
          </div>
        )}
      </div>

      {/* Bottom restrained credit line */}
      <div className="relative flex items-center justify-between text-[11px] text-[var(--kx-text-muted)]">
        <span>Browser-based Simulation Interface</span>
        <span>Babylon.js · WebGPU / WebGL2</span>
      </div>
    </div>
  );
}
