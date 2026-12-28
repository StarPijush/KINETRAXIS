import type { ButtonHTMLAttributes, ReactNode } from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  children: ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-[#C7A36A] text-[#101214] border border-[#C7A36A] hover:bg-[#D4B482] hover:border-[#D4B482] font-semibold',
  secondary:
    'bg-[#1C2024] text-[#F1F2F0] border border-[rgba(241,242,240,0.16)] hover:bg-[#24292E] hover:border-[rgba(241,242,240,0.28)] font-medium',
  ghost:
    'bg-transparent text-[#92999F] border border-transparent hover:text-[#F1F2F0] hover:bg-[rgba(241,242,240,0.05)] font-medium',
  danger:
    'bg-transparent text-[#d17873] border border-[rgba(191,90,84,0.45)] hover:bg-[rgba(191,90,84,0.14)] font-medium',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-xs tracking-[0.06em]',
  md: 'h-10 px-5 text-xs tracking-[0.08em]',
  lg: 'h-12 px-7 text-xs tracking-[0.1em]',
};

export function Button({
  variant = 'secondary',
  size = 'md',
  className = '',
  disabled,
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      disabled={disabled}
      className={`inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 rounded-[2px] uppercase transition-colors duration-150 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}
