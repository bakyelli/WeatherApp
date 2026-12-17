/**
 * Small shared UI primitives for the modal sheets (owned by `sheets`).
 * Dark Liquid Glass styling to sit on `.liquid-glass-menu` panels.
 */
import type { ReactNode } from 'react';

export function Section({
  title,
  children,
  footer,
  className = '',
}: {
  title?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  return (
    <section className={`mt-5 first:mt-1 ${className}`}>
      {title && (
        <h3 className="mb-2 px-1 text-[13px] leading-tight font-semibold tracking-[0.03em] text-white/62 uppercase">
          {title}
        </h3>
      )}
      <div className="overflow-hidden rounded-[16px] border border-white/[0.06] bg-white/[0.08]">{children}</div>
      {footer && <p className="mt-2 px-1 text-[12px] leading-snug text-white/65">{footer}</p>}
    </section>
  );
}

/** Row inside a Section, with a 1px inset divider between siblings. */
export function Row({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className={`relative px-4 py-3 ${className}`}>
      <span aria-hidden="true" className="absolute inset-x-4 top-0 h-px bg-white/10 [div:first-child>&]:hidden" />
      {children}
    </div>
  );
}

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  ariaLabel?: string;
}

/** Segmented radio control (role=radiogroup). */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  size = 'md',
}: {
  value: T;
  options: SegmentOption<T>[];
  onChange(v: T): void;
  ariaLabel: string;
  size?: 'sm' | 'md';
}) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className="flex w-full gap-0.5 rounded-full bg-black/25 p-[3px]"
      onKeyDown={(e) => {
        const idx = options.findIndex((o) => o.value === value);
        let nextIdx = -1;
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') nextIdx = (idx + 1) % options.length;
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') nextIdx = (idx - 1 + options.length) % options.length;
        if (nextIdx >= 0) {
          e.preventDefault();
          onChange(options[nextIdx].value);
          const radios = e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]');
          radios[nextIdx]?.focus();
        }
      }}
    >
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={o.ariaLabel}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(o.value)}
            className={`min-w-0 flex-1 truncate rounded-full px-2 font-semibold tabular-nums transition-colors duration-150 motion-reduce:transition-none ${
              size === 'sm' ? 'h-8 text-[13px]' : 'h-9 text-[15px]'
            } ${active ? 'bg-white/90 text-[#1C2430] shadow-sm' : 'text-white/85 hover:bg-white/10'}`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** iOS-style switch (role=switch). */
export function Toggle({
  checked,
  onChange,
  label,
  description,
  disabled = false,
}: {
  checked: boolean;
  onChange(v: boolean): void;
  label: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <label className={`flex items-center gap-3 ${disabled ? 'opacity-50' : 'cursor-pointer'}`}>
      <span className="min-w-0 flex-1">
        <span className="block text-[16px] leading-tight text-white">{label}</span>
        {description && <span className="mt-0.5 block text-[13px] leading-snug text-white/60">{description}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative h-[31px] w-[51px] shrink-0 rounded-full transition-colors duration-200 motion-reduce:transition-none ${
          checked ? 'bg-[#34C759]' : 'bg-white/20'
        }`}
      >
        <span
          aria-hidden="true"
          className={`absolute top-[2px] left-[2px] h-[27px] w-[27px] rounded-full bg-white shadow transition-transform duration-200 motion-reduce:transition-none ${
            checked ? 'translate-x-5' : ''
          }`}
        />
      </button>
    </label>
  );
}

export function Pill({
  children,
  tone = 'neutral',
  className = '',
}: {
  children: ReactNode;
  tone?: 'neutral' | 'free' | 'key' | 'proxy' | 'accent';
  className?: string;
}) {
  const tones: Record<string, string> = {
    neutral: 'bg-white/12 text-white/80',
    free: 'bg-[#34C759]/20 text-[#7EE29A]',
    key: 'bg-[#FFB340]/18 text-[#FFCF7A]',
    proxy: 'bg-white/8 text-white/55',
    accent: 'bg-[#00C0E8]/20 text-[#7FE3FF]',
  };
  return (
    <span
      className={`inline-flex h-[22px] shrink-0 items-center rounded-full px-2 text-[12px] leading-none font-semibold whitespace-nowrap tabular-nums ${tones[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

export function GlassButton({
  children,
  onClick,
  disabled,
  variant = 'default',
  className = '',
  type = 'button',
  ariaLabel,
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  variant?: 'default' | 'primary' | 'danger' | 'ghost';
  className?: string;
  type?: 'button' | 'submit';
  ariaLabel?: string;
}) {
  const variants: Record<string, string> = {
    default: 'bg-white/14 text-white hover:bg-white/20',
    primary: 'bg-white text-[#1C2430] hover:bg-white/90',
    danger: 'bg-[#FF453A]/18 text-[#FF8A82] hover:bg-[#FF453A]/26',
    ghost: 'bg-transparent text-white/85 hover:bg-white/10',
  };
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
      className={`inline-flex h-10 items-center justify-center gap-2 rounded-full px-4 text-[15px] font-semibold transition active:scale-[0.98] disabled:pointer-events-none disabled:opacity-45 ${variants[variant]} ${className}`}
    >
      {children}
    </button>
  );
}
