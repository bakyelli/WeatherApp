import { ExternalLink } from 'lucide-react';
import type { AlertSeverity, WeatherAlert } from '../types';
import { useApp } from '../state/AppContext';
import { addDays, formatClock, getLocalParts, localDateIso } from '../utils/time';
import { WarningTriangleIcon } from './icons/WeatherIcons';
import { Sheet } from './Sheet';

const SEVERITY: Record<AlertSeverity, { label: string; bg: string; fg: string; rank: number }> = {
  red: { label: 'Red', bg: '#FF453A', fg: '#FFFFFF', rank: 3 },
  orange: { label: 'Orange', bg: '#FF9F0A', fg: '#1C1300', rank: 2 },
  yellow: { label: 'Yellow', bg: '#FFD60A', fg: '#1C1A00', rank: 1 },
  advisory: { label: 'Advisory', bg: 'rgba(255,255,255,0.22)', fg: '#FFFFFF', rank: 0 },
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** `Today 14:00` / `Tue 22 Dec, 2:00 PM` in the city's timezone. */
function formatAlertTime(iso: string | null, tz: string, nowMs: number, timeFormat: Parameters<typeof formatClock>[2]): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const p = getLocalParts(ms, tz);
  const clock = formatClock(ms, tz, timeFormat);
  const date = localDateIso(ms, tz);
  const today = localDateIso(nowMs, tz);
  const tomorrow = addDays(today, 1);
  if (date === today) return `Today ${clock}`;
  if (date === tomorrow) return `Tomorrow ${clock}`;
  return `${WEEKDAYS[p.weekday]} ${p.day} ${MONTHS[p.month - 1]}, ${clock}`;
}

export function SeverityBadge({ severity }: { severity: AlertSeverity }) {
  const s = SEVERITY[severity];
  return (
    <span
      className="inline-flex h-[22px] items-center rounded-full px-2.5 text-[12px] font-bold tracking-[0.02em] uppercase"
      style={{ background: s.bg, color: s.fg }}
    >
      {s.label}
    </span>
  );
}

function AlertCard({ alert, tz, nowMs, timeFormat }: { alert: WeatherAlert; tz: string; nowMs: number; timeFormat: Parameters<typeof formatClock>[2] }) {
  const eff = formatAlertTime(alert.effectiveAt, tz, nowMs, timeFormat);
  const exp = formatAlertTime(alert.expiresAt, tz, nowMs, timeFormat);
  return (
    <article className="rounded-[16px] border border-white/[0.06] bg-white/[0.08] p-4">
      <div className="flex items-center gap-2">
        <SeverityBadge severity={alert.severity} />
        <span className="min-w-0 truncate text-[13px] text-white/60">{alert.sender}</span>
      </div>
      <h3 className="mt-2 text-[18px] leading-tight font-semibold text-white break-words">{alert.headline}</h3>
      {(eff || exp) && (
        <p className="mt-1.5 text-[14px] text-white/75 tabular-nums">
          {eff ? <span>Effective {eff}</span> : null}
          {eff && exp ? <span className="mx-1.5 text-white/45">→</span> : null}
          {exp ? <span>Expires {exp}</span> : null}
        </p>
      )}
      {alert.description && (
        <p className="mt-3 text-[14px] leading-relaxed whitespace-pre-line text-white/85 break-words">{alert.description}</p>
      )}
      {alert.instruction && (
        <div className="mt-3 rounded-[12px] bg-black/20 p-3">
          <p className="text-[12px] font-semibold tracking-[0.03em] text-white/65 uppercase">Instructions</p>
          <p className="mt-1 text-[14px] leading-relaxed whitespace-pre-line text-white/85 break-words">{alert.instruction}</p>
        </div>
      )}
      {alert.url && /^https?:\/\//i.test(alert.url) && (
        <a
          href={alert.url}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-3 inline-flex items-center gap-1.5 text-[14px] font-semibold text-[#7FE3FF] hover:underline"
        >
          More information <ExternalLink size={14} aria-hidden="true" />
        </a>
      )}
    </article>
  );
}

/** Warning Detail sheet (SPEC §5.4.6) — only official alerts from the provider/NWS; never synthesized. */
export function WarningSheet() {
  const { sheet, closeSheet, forecasts, locations, nowMs, settings } = useApp();
  const open = sheet?.kind === 'warning';
  const locationId = sheet?.kind === 'warning' ? sheet.locationId : '';
  const location = locations.find((l) => l.id === locationId);
  const forecast = forecasts[locationId]?.forecast ?? null;
  const tz = forecast?.timezone ?? location?.timezone ?? 'UTC';
  const alerts = [...(forecast?.alerts ?? [])]
    .filter((a) => !a.expiresAt || Date.parse(a.expiresAt) > nowMs)
    .sort((a, b) => SEVERITY[b.severity].rank - SEVERITY[a.severity].rank);

  return (
    <Sheet
      open={open}
      onClose={closeSheet}
      title={alerts.length > 1 ? `${alerts.length} Weather Warnings` : 'Weather Warning'}
      subtitle={location?.name}
    >
      {alerts.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-10 text-center">
          <WarningTriangleIcon size={28} color="rgba(255,255,255,0.5)" />
          <p className="text-[16px] text-white/80">No active warnings</p>
          <p className="text-[13px] text-white/55">Official alerts appear here when the data source reports them.</p>
        </div>
      ) : (
        <div className="mt-1 flex flex-col gap-3">
          {alerts.map((a) => (
            <AlertCard key={a.id} alert={a} tz={tz} nowMs={nowMs} timeFormat={settings.units.timeFormat} />
          ))}
          <p className="px-1 text-[12px] text-white/62">
            Official alerts as issued. Times shown in {location?.name ?? 'the city'}&apos;s local time.
          </p>
        </div>
      )}
    </Sheet>
  );
}
