import { ChevronRight } from 'lucide-react';
import type { AlertSeverity, WeatherAlert } from '../types';
import { WarningTriangleIcon } from './icons/WeatherIcons';

const SEVERITY_COLOR: Record<AlertSeverity, string> = {
  advisory: '#FFD60A',
  yellow: '#FFD60A',
  orange: '#FF9F0A',
  red: '#FF453A',
};

const SEVERITY_RANK: Record<AlertSeverity, number> = { advisory: 0, yellow: 1, orange: 2, red: 3 };

function formatUntil(expiresAt: string | null, timeZone: string, hour12: boolean, nowMs: number): string | null {
  if (!expiresAt) return null;
  const ms = Date.parse(expiresAt);
  if (!Number.isFinite(ms)) return null;
  try {
    const parts = new Intl.DateTimeFormat(hour12 ? 'en-US' : 'en-GB', {
      timeZone,
      hour: hour12 ? 'numeric' : '2-digit',
      minute: '2-digit',
      hourCycle: hour12 ? 'h12' : 'h23',
      weekday: 'short',
    }).formatToParts(ms);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
    const time = hour12 ? `${get('hour')}:${get('minute')} ${get('dayPeriod')}`.trim() : `${get('hour')}:${get('minute')}`;
    const sameDay =
      new Intl.DateTimeFormat('en-CA', { timeZone }).format(ms) === new Intl.DateTimeFormat('en-CA', { timeZone }).format(nowMs);
    return sameDay ? `Until ${time}` : `Until ${get('weekday')} ${time}`;
  } catch {
    return null;
  }
}

interface WarningBannerProps {
  alerts: WeatherAlert[];
  timeZone: string;
  hour12: boolean;
  nowMs?: number;
  onOpen: () => void;
}

/**
 * Official severe-weather banner (spec §5.1.2). Rendered ONLY when the alert feed returned
 * alerts — never fabricated.
 */
export function WarningBanner({ alerts, timeZone, hour12, nowMs = Date.now(), onOpen }: WarningBannerProps) {
  if (!alerts || alerts.length === 0) return null;
  const sorted = [...alerts].sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]);
  const top = sorted[0];
  const color = SEVERITY_COLOR[top.severity] ?? '#FFD60A';
  const eyebrow = top.severity === 'advisory' ? 'WEATHER ADVISORY' : 'SEVERE WEATHER';
  const until = formatUntil(top.expiresAt, timeZone, hour12, nowMs);
  const sub = [until, top.sender].filter(Boolean).join(' · ');
  const more = sorted.length - 1;
  // Prefer the crisp event name when NWS repeats the expiry inside a long headline (F4.6).
  const title =
    top.event && top.headline && top.headline.startsWith(top.event) && top.headline.length > 40
      ? top.event
      : top.headline || top.event;

  return (
    <button
      type="button"
      onClick={onOpen}
      className="weather-card relative mb-[10px] flex w-full items-center gap-3 overflow-hidden px-4 py-3 text-left"
      aria-label={`${title}. ${sub}${more > 0 ? `. ${more} more alerts` : ''}. Open details`}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[3px]"
        style={{ background: `linear-gradient(90deg, ${color}00, ${color}CC, ${color}00)` }}
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{ background: `linear-gradient(180deg, ${color}22, transparent 60%)` }}
      />
      <div className="relative min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-[13px] font-semibold uppercase tracking-[0.03em] text-white/[0.62]">
          <WarningTriangleIcon size={14} color={color} />
          <span>{eyebrow}</span>
        </div>
        <div className="mt-1 truncate text-[17px] font-semibold leading-tight text-white">{title}</div>
        {(sub || more > 0) && (
          <div className="mt-0.5 truncate text-[14px] text-white/[0.72] tabular-nums">
            {sub}
            {more > 0 && <span className="text-white/60">{sub ? ' · ' : ''}+{more} more</span>}
          </div>
        )}
      </div>
      <ChevronRight className="relative shrink-0 text-white/60" size={20} aria-hidden="true" />
    </button>
  );
}
