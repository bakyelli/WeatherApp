// Severe weather alerts (SPEC §6.4). Phase 1: NWS for US locations only. NEVER fabricate alerts.
import type { AlertSeverity, ForecastLocation, WeatherAlert } from '../types';

const NWS_URL = 'https://api.weather.gov/alerts/active';
const TTL_MS = 10 * 60_000;
const memo = new Map<string, { at: number; alerts: WeatherAlert[] }>();

export function mapNwsSeverity(sev: string | null | undefined): AlertSeverity {
  switch ((sev ?? '').toLowerCase()) {
    case 'extreme':
      return 'red';
    case 'severe':
      return 'orange';
    case 'moderate':
      return 'yellow';
    default:
      return 'advisory';
  }
}

interface NwsFeature {
  id?: string;
  properties?: {
    id?: string;
    '@id'?: string;
    severity?: string;
    event?: string;
    headline?: string | null;
    description?: string | null;
    instruction?: string | null;
    senderName?: string | null;
    effective?: string | null;
    onset?: string | null;
    expires?: string | null;
    ends?: string | null;
    status?: string;
    messageType?: string;
  };
}

/** Parses an NWS `alerts/active` GeoJSON payload. */
export function parseNwsAlerts(payload: unknown): WeatherAlert[] {
  const features = (payload as { features?: NwsFeature[] } | null)?.features;
  if (!Array.isArray(features)) return [];
  const out: WeatherAlert[] = [];
  for (const f of features) {
    const p = f.properties;
    if (!p || !p.event) continue;
    if (p.status && p.status !== 'Actual') continue;
    if (p.messageType === 'Cancel') continue;
    out.push({
      id: p.id ?? f.id ?? `${p.event}-${p.effective ?? ''}`,
      severity: mapNwsSeverity(p.severity),
      event: p.event,
      headline: p.headline ?? p.event,
      description: (p.description ?? '').trim(),
      instruction: p.instruction?.trim() || null,
      sender: p.senderName ? `NWS · ${p.senderName.replace(/^NWS\s+/, '')}` : 'NWS',
      effectiveAt: p.onset ?? p.effective ?? null,
      expiresAt: p.ends ?? p.expires ?? null,
      url: p['@id'] ?? f.id ?? null,
    });
  }
  const rank: Record<AlertSeverity, number> = { red: 0, orange: 1, yellow: 2, advisory: 3 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

/** NWS active alerts for a US point (10-min memory cache). */
export async function fetchNwsAlerts(lat: number, lon: number, signal?: AbortSignal): Promise<WeatherAlert[]> {
  const key = `${lat.toFixed(4)},${lon.toFixed(4)}`;
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.alerts;
  const res = await fetch(`${NWS_URL}?point=${key}`, { signal, headers: { Accept: 'application/geo+json' } });
  if (!res.ok) throw new Error(`NWS ${res.status}`);
  const alerts = parseNwsAlerts(await res.json());
  memo.set(key, { at: Date.now(), alerts });
  return alerts;
}

/** True when keyless official alerts are available for a location (US only in Phase 1). */
export function alertsSupported(countryCode: string | undefined | null): boolean {
  return (countryCode ?? '').toUpperCase() === 'US';
}

/** Alerts for a location: NWS for US, otherwise `[]` (never synthesized). */
export async function fetchAlertsFor(loc: ForecastLocation, signal?: AbortSignal): Promise<WeatherAlert[]> {
  if (!alertsSupported(loc.countryCode)) return [];
  return fetchNwsAlerts(loc.lat, loc.lon, signal);
}
