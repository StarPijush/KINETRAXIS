export type SemanticTone = 'ok' | 'warn' | 'error' | 'neutral';

interface StatusTextProps {
  tone: SemanticTone;
  label: string;
  className?: string;
}

const TONE_COLOR: Record<SemanticTone, string> = {
  ok: 'text-[#6fa985]',
  warn: 'text-[#c79a4b]',
  error: 'text-[#cf6f69]',
  neutral: 'text-[#92999F]',
};

const TONE_DOT: Record<SemanticTone, string> = {
  ok: 'bg-[#5E9B76]',
  warn: 'bg-[#C79A4B]',
  error: 'bg-[#BF5A54]',
  neutral: 'bg-[#646C73]',
};

export function StatusText({ tone, label, className = '' }: StatusTextProps) {
  return (
    <span
      className={`inline-flex items-center gap-2 whitespace-nowrap shrink-0 text-[11px] font-medium tracking-[0.04em] ${TONE_COLOR[tone]} ${className}`}
    >
      <span className={`h-1.5 w-1.5 shrink-0 ${TONE_DOT[tone]}`} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
