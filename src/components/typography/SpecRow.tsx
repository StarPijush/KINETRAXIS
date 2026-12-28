import type { ReactNode } from 'react';

interface SpecRowProps {
  label: string;
  value: ReactNode;
  mono?: boolean;
}

export function SpecRow({ label, value, mono = true }: SpecRowProps) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-[var(--kx-border-subtle)] py-2.5 last:border-b-0">
      <span className="text-xs text-[var(--kx-text-muted)]">{label}</span>
      <span
        className={`text-right text-xs text-[var(--kx-text-primary)] ${
          mono ? 'kx-mono-num' : 'font-medium'
        }`}
      >
        {value}
      </span>
    </div>
  );
}
