import { ArrowLeft } from 'lucide-react';

interface InternalPageHeaderProps {
  onBack: () => void;
}

export function InternalPageHeader({ onBack }: InternalPageHeaderProps) {
  return (
    <header className="relative z-20 flex h-14 w-full shrink-0 items-center border-b border-[var(--kx-border-subtle)] bg-[#101214]/92 px-5 backdrop-blur-sm sm:px-6 lg:px-8">
      <button
        type="button"
        onClick={onBack}
        aria-label="Return to Main Menu"
        className="group inline-flex items-center gap-3 py-1.5 text-[var(--kx-text-primary)] transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
      >
        <ArrowLeft
          aria-hidden="true"
          className="h-4 w-4 shrink-0 text-[var(--kx-text-secondary)] transition-colors duration-150 group-hover:text-[var(--kx-accent)]"
        />
        <span className="kx-wordmark text-[15px] tracking-[0.22em] text-[var(--kx-text-primary)] transition-colors duration-150 group-hover:text-[var(--kx-accent)]">
          KINETRAXIS
        </span>
      </button>
    </header>
  );
}
