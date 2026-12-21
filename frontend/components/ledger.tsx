'use client';

// Shared building blocks for EasyHajir's "ledger" look: serif page titles
// with a mono eyebrow, ticket-style stat cards, and quiet bordered panels.
// The dashboard, leave, payroll and the About-page demo all use these so
// they stay visually identical.

import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export function PageHeader({
  title,
  eyebrow,
  actions,
  className,
}: {
  title: string;
  eyebrow?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col sm:flex-row justify-between items-start sm:items-end gap-4 mb-9', className)}>
      <div className="min-w-0">
        <h1 className="font-heading text-[2.5rem] font-semibold leading-none tracking-[-0.5px] text-ink">{title}</h1>
        {eyebrow && (
          <p className="font-mono text-xs text-[#7C7460] mt-2 uppercase tracking-[0.02em]">{eyebrow}</p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2.5">{actions}</div>}
    </div>
  );
}

export function Ticket({
  label,
  value,
  valueSuffix,
  meta,
  foot,
  icon,
  iconBg,
  iconColor,
  valueColor = 'text-ink',
  flag = false,
  stamp,
  onClick,
  compact = false,
}: {
  label: string;
  value: string | number;
  valueSuffix?: string;
  meta?: ReactNode;
  foot?: string;
  icon: ReactNode;
  iconBg: string;
  iconColor: string;
  valueColor?: string;
  flag?: boolean;
  stamp?: string;
  onClick?: () => void;
  /** Smaller value text, for wide figures such as money. */
  compact?: boolean;
}) {
  const Wrapper = onClick ? 'button' : 'div';
  return (
    <Wrapper onClick={onClick} className={cn('flex h-full w-full flex-col text-left', onClick && 'group')}>
      <div
        className={cn(
          'relative flex-1 rounded-t-[10px] border border-line border-b-0 bg-card px-5 pb-4 pt-5',
          flag && 'border-[#D9BFB2] bg-absent-soft',
        )}
      >
        {stamp && (
          <span className="absolute right-4 top-3.5 -rotate-[8deg] rounded border-[1.5px] border-absent px-1.5 py-px font-mono text-[0.59375rem] font-semibold uppercase tracking-[0.12em] text-absent">
            {stamp}
          </span>
        )}
        <div className="flex items-start justify-between">
          <span className={cn('text-[0.8125rem] font-medium text-muted', flag && 'text-[#6E3123]')}>{label}</span>
          <span
            className="flex size-[30px] shrink-0 items-center justify-center rounded-full"
            style={{ background: iconBg, color: iconColor }}
          >
            {icon}
          </span>
        </div>
        <div
          className={cn(
            'mt-3.5 flex h-[2.375rem] items-end overflow-hidden whitespace-nowrap font-mono font-semibold leading-none',
            compact ? 'text-[1.5rem] tracking-[-0.5px]' : 'text-[2.375rem] tracking-[-1px]',
            valueColor,
          )}
        >
          {value}
          {valueSuffix && <span className="text-[1.1875rem] font-semibold">{valueSuffix}</span>}
        </div>
        {meta && <div className={cn('mt-1.5 text-xs text-muted', flag && 'text-[#6E3123]')}>{meta}</div>}
      </div>
      <div className={cn('ticket-perf', flag && 'ticket-perf-flag')} />
      <div
        className={cn(
          'rounded-b-[10px] border border-line border-t-0 bg-card px-5 py-2.5 font-mono text-[0.65625rem] tracking-[0.03em] text-muted',
          flag && 'border-[#D9BFB2] bg-absent-soft text-[#6E3123]',
          onClick && 'group-hover:text-ink',
        )}
      >
        {foot}
      </div>
    </Wrapper>
  );
}

export function Panel({
  title,
  subtitle,
  action,
  children,
  className,
  bodyClassName,
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={cn('min-w-0 bg-card border border-line rounded-xl', className)}>
      {(title || action) && (
        <div className="flex flex-wrap items-start justify-between gap-3 px-6 pt-6">
          <div className="min-w-0">
            {title && <h2 className="font-heading text-[1.1875rem] font-semibold leading-snug text-ink">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-[0.78125rem] text-muted">{subtitle}</p>}
          </div>
          {action}
        </div>
      )}
      <div className={cn('px-6 pb-6 pt-4', bodyClassName)}>{children}</div>
    </section>
  );
}

export function CountChip({ children, active }: { children: ReactNode; active?: boolean }) {
  return (
    <span
      className={cn(
        'rounded-[10px] px-1.5 py-px font-mono text-[0.65625rem]',
        active ? 'bg-ochre-soft text-ochre' : 'bg-paper text-muted',
      )}
    >
      {children}
    </span>
  );
}

/** Underlined tab strip that matches the dashboard's "Attendance Exceptions" tabs. */
export function LineTabs<T extends string>({
  value,
  onChange,
  tabs,
  className,
}: {
  value: T;
  onChange: (v: T) => void;
  tabs: { value: T; label: string; count?: number }[];
  className?: string;
}) {
  return (
    <div className={cn('flex gap-7 border-b border-line overflow-x-auto', className)} role="tablist">
      {tabs.map((t) => {
        const on = t.value === value;
        return (
          <button
            key={t.value}
            role="tab"
            aria-selected={on}
            onClick={() => onChange(t.value)}
            className={cn(
              'relative flex items-center gap-1.5 whitespace-nowrap pb-3 pt-1 text-[0.8125rem] transition-colors',
              on ? 'font-semibold text-ink' : 'text-muted hover:text-ink',
            )}
          >
            {t.label}
            {t.count !== undefined && <CountChip active={on}>{t.count}</CountChip>}
            {on && <span className="absolute inset-x-0 -bottom-px h-[2px] bg-ochre" />}
          </button>
        );
      })}
    </div>
  );
}

const PILL_TONES = {
  present: 'bg-present-soft text-present',
  absent: 'bg-absent-soft text-absent',
  ochre: 'bg-ochre-soft text-ochre',
  muted: 'bg-paper text-muted',
  ink: 'bg-ink text-card',
} as const;

export type PillTone = keyof typeof PILL_TONES;

/** Small mono label, same as the dashboard's check-in/check-out badges. */
export function Pill({ tone = 'muted', children, className }: { tone?: PillTone; children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-[5px] px-2 py-0.5 font-mono text-[0.6875rem] font-semibold tracking-[0.02em]',
        PILL_TONES[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

export const AVATAR_COLORS = ['#8B5CF6', '#3A6B52', '#A6782E', '#4C6E8C', '#8C3F30'];

export function initialsOf(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('');
}

export function PersonAvatar({ name, id, size = 28 }: { name: string; id?: number; size?: number }) {
  const idx = (id ?? [...name].reduce((a, c) => a + c.charCodeAt(0), 0)) % AVATAR_COLORS.length;
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-full font-mono font-semibold text-white"
      style={{ background: AVATAR_COLORS[idx], width: size, height: size, fontSize: Math.max(9, size * 0.36) }}
    >
      {initialsOf(name) || '?'}
    </span>
  );
}

/** Pill-shaped AD/BS switch used across pages. */
export function CalendarToggle({ value, onChange }: { value: 'ad' | 'bs'; onChange: (v: 'ad' | 'bs') => void }) {
  return (
    <div className="inline-flex h-9 items-center rounded-full border border-line bg-card p-1">
      {(['ad', 'bs'] as const).map((f) => (
        <button
          key={f}
          type="button"
          onClick={() => onChange(f)}
          title={f === 'ad' ? 'Gregorian (AD) calendar' : 'Bikram Sambat (BS) calendar'}
          className={cn(
            'h-7 rounded-full px-3 font-mono text-[0.6875rem] font-semibold uppercase transition-colors',
            value === f ? 'bg-ink text-card' : 'text-muted hover:text-ink',
          )}
        >
          {f}
        </button>
      ))}
    </div>
  );
}

export function EmptyState({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-14 text-center">
      {icon && <div className="text-muted/60">{icon}</div>}
      <p className="font-heading text-lg text-ink">{title}</p>
      {children && <p className="max-w-sm text-[0.8125rem] text-muted">{children}</p>}
    </div>
  );
}

/** Thin progress meter, e.g. leave used of allocated. */
export function Meter({ value, max, tone = 'ochre' }: { value: number; max: number; tone?: 'ochre' | 'present' | 'absent' }) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  const bar = { ochre: 'bg-ochre', present: 'bg-present', absent: 'bg-absent' }[tone];
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-paper">
      <div className={cn('h-full rounded-full transition-all duration-500', bar)} style={{ width: `${pct}%` }} />
    </div>
  );
}

/** Shared header/row classes so every ledger table looks the same. */
export const ledgerTh =
  'border-b border-line px-3 py-2 text-left font-mono text-[0.625rem] font-medium uppercase tracking-[0.1em] text-[#9AA1AE] whitespace-nowrap';
export const ledgerTd = 'px-3 py-3 text-[0.84375rem] align-middle whitespace-nowrap';
export const ledgerRow = 'even:bg-[#F6F2E9] dark:even:bg-white/[0.03]';

export function npr(value?: number | null, opts: { decimals?: boolean } = {}) {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return '—';
  const s = Math.abs(n).toLocaleString('en-IN', {
    minimumFractionDigits: opts.decimals ? 2 : 0,
    maximumFractionDigits: opts.decimals ? 2 : 0,
  });
  return `${n < 0 ? '−' : ''}Rs. ${s}`;
}
