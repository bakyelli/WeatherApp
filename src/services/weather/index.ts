// Provider registry + public entry points (SPEC §6.2).
import type {
  DailyPoint,
  FetchForecastOptions,
  ForecastLocation,
  NormalizedForecast,
  ProviderAdapter,
  ProviderMeta,
  WeatherProviderId,
} from '../../types';
import { fetchAlertsFor } from '../alerts';
import { fetchAirQuality } from '../airQuality';
import { compareOpenMeteoModels, fetchOpenMeteoForecast, isOpenMeteoProvider } from './openMeteo';

export const DEFAULT_PROVIDER: WeatherProviderId = 'openmeteo:ecmwf_ifs';

export const PROVIDER_CATALOG: ProviderMeta[] = [
  {
    id: 'openmeteo:ecmwf_ifs',
    name: 'ECMWF IFS (9 km)',
    group: 'free',
    horizonLabel: '10 days',
    note: 'Default. Best overall free model for Turkey & global 10-day forecasts. UV supplemented from Best Match.',
    status: 'Free',
    available: true,
  },
  {
    id: 'openmeteo:hybrid_tr_eu',
    name: 'Hybrid: ICON-EU + ECMWF',
    group: 'free',
    horizonLabel: '10 days',
    note: 'DWD ICON-EU (6.5 km) for the next 48 h, then ECMWF IFS. Falls back to ECMWF outside Europe/Turkey.',
    status: 'Free',
    available: true,
  },
  {
    id: 'openmeteo:best_match',
    name: 'Open-Meteo Best Match',
    group: 'free',
    horizonLabel: '10 days',
    note: 'Automatic local-to-global model blend chosen by Open-Meteo for each coordinate.',
    status: 'Free',
    available: true,
  },
  {
    id: 'openmeteo:icon_seamless',
    name: 'DWD ICON (6.5–13 km)',
    group: 'free',
    horizonLabel: '7.5 days (+ECMWF 8–10)',
    note: 'Strong short-term wind & local detail across Turkey & Europe; trailing days from ECMWF IFS.',
    status: 'Free',
    available: true,
  },
  {
    id: 'openmeteo:meteoswiss',
    name: 'MeteoSwiss ICON-CH',
    group: 'free',
    horizonLabel: '5 days (+ECMWF 6–10)',
    note: '1–2 km Alpine model. Ideal per-city override for Switzerland; ECMWF IFS outside the Alpine domain.',
    status: 'Free',
    available: true,
  },
  {
    id: 'openmeteo:gfs_seamless',
    name: 'NOAA GFS / HRRR',
    group: 'free',
    horizonLabel: '10 days',
    note: '3 km HRRR in the US, 13 km global. Good comparison or override for US cities.',
    status: 'Free',
    available: true,
  },
  {
    id: 'openmeteo:ukmo_seamless',
    name: 'UK Met Office',
    group: 'free',
    horizonLabel: '7 days (+ECMWF 8–10)',
    note: '10 km global; days 8–10 stitched from ECMWF IFS.',
    status: 'Free',
    available: true,
  },
  {
    id: 'openmeteo:ecmwf_aifs',
    name: 'ECMWF AIFS (AI)',
    group: 'free',
    horizonLabel: '10 days',
    note: 'Experimental ML model; missing fields supplemented from ECMWF IFS.',
    status: 'Free',
    available: true,
  },
  {
    id: 'google_weather',
    name: 'Google Weather API',
    group: 'byok',
    horizonLabel: '10 days',
    note: 'AI-enhanced, hyperlocal, official alerts incl. Turkey. Set a hard quota cap in Google Cloud.',
    status: 'API key',
    secretKey: 'googleWeatherApiKey',
    available: true,
  },
  {
    id: 'owm_onecall',
    name: 'OpenWeatherMap One Call 3.0',
    group: 'byok',
    horizonLabel: '8 days (48 h hourly)',
    note: '1,000 free calls/day (card required). Includes official alerts.',
    status: 'API key',
    secretKey: 'openWeatherApiKey',
    available: true,
  },
  {
    id: 'pirate_weather',
    name: 'Pirate Weather',
    group: 'byok',
    horizonLabel: '7–8 days',
    note: '10,000 free calls/month; Dark Sky-compatible.',
    status: 'API key',
    secretKey: 'pirateWeatherApiKey',
    available: true,
  },
  {
    id: 'tomorrow_io',
    name: 'Tomorrow.io',
    group: 'byok',
    horizonLabel: '5–6 days',
    note: '500 calls/day, strict 25 calls/hour — only the active city is fetched.',
    status: 'API key',
    secretKey: 'tomorrowApiKey',
    available: true,
  },
  {
    id: 'weatherapi',
    name: 'WeatherAPI.com',
    group: 'byok',
    horizonLabel: '3 days (free)',
    note: 'Free tier is capped at a 3-day forecast. Includes official alerts.',
    status: 'API key',
    secretKey: 'weatherApiKey',
    available: true,
  },
  {
    id: 'mgm_turkey',
    name: 'MGM (Türkiye Resmi)',
    group: 'proxy',
    horizonLabel: '5 days (+ECMWF 6–10)',
    note: 'Official Turkish State Meteorological Service. Requires a Phase 2 Cloud Function proxy.',
    status: 'Needs proxy',
    available: false,
  },
  {
    id: 'met_norway',
    name: 'MET Norway (Yr.no)',
    group: 'proxy',
    horizonLabel: '9 days',
    note: 'Requires a custom User-Agent header, so it needs a Phase 2 proxy.',
    status: 'Needs proxy',
    available: false,
  },
  {
    id: 'apple_weatherkit',
    name: 'Apple WeatherKit',
    group: 'proxy',
    horizonLabel: '10 days',
    note: 'Requires a paid Apple Developer account + JWT signing proxy.',
    status: 'Needs proxy',
    available: false,
  },
];

export function getProviderMeta(id: WeatherProviderId): ProviderMeta {
  return PROVIDER_CATALOG.find((p) => p.id === id) ?? PROVIDER_CATALOG[0];
}

/** True for providers that must never be batch-polled (only fetch the active city). */
export function isRateLimitedProvider(id: WeatherProviderId): boolean {
  return !isOpenMeteoProvider(id);
}

const registry = new Map<WeatherProviderId, ProviderAdapter>();

/** Registers (or overrides) a provider adapter at runtime. */
export function registerProvider(id: WeatherProviderId, adapter: ProviderAdapter): void {
  registry.set(id, adapter);
}

/** Lazily code-split BYOK adapters (owned by `sheets`). They import only ../../types and ../../utils/wmo. */
const BYOK_LOADERS: Partial<Record<WeatherProviderId, () => Promise<ProviderAdapter>>> = {
  google_weather: () => import('./googleWeather').then((m) => m.fetchGoogleWeather),
  owm_onecall: () => import('./owmOneCall').then((m) => m.fetchOwmOneCall),
  pirate_weather: () => import('./pirateWeather').then((m) => m.fetchPirateWeather),
  tomorrow_io: () => import('./tomorrowIo').then((m) => m.fetchTomorrowIo),
  weatherapi: () => import('./weatherApi').then((m) => m.fetchWeatherApi),
};

async function resolveAdapter(id: WeatherProviderId): Promise<ProviderAdapter | null> {
  const reg = registry.get(id);
  if (reg) return reg;
  const loader = BYOK_LOADERS[id];
  if (!loader) return null;
  const adapter = await loader();
  registry.set(id, adapter);
  return adapter;
}

/**
 * Fetches a normalized forecast straight from the network (NO cache — the SWR cache lives in
 * useForecasts / services/cache). Open-Meteo providers also attach NWS alerts (US only) and,
 * for `detail: 'full'`, air quality. Never fabricates alerts.
 */
export async function fetchForecast(
  loc: ForecastLocation,
  providerId: WeatherProviderId,
  opts: FetchForecastOptions,
): Promise<NormalizedForecast> {
  if (isOpenMeteoProvider(providerId)) {
    const [forecast, alerts, aq] = await Promise.all([
      fetchOpenMeteoForecast(loc, providerId, { detail: opts.detail, signal: opts.signal }),
      fetchAlertsFor(loc, opts.signal).catch(() => []),
      opts.detail === 'full' ? fetchAirQuality(loc.lat, loc.lon, opts.signal).catch(() => null) : Promise.resolve(null),
    ]);
    return { ...forecast, alerts, airQuality: aq };
  }
  const adapter = await resolveAdapter(providerId);
  if (!adapter) {
    throw new Error(`${getProviderMeta(providerId).name} requires a Phase 2 proxy and is not available yet.`);
  }
  const forecast = await adapter(loc, opts);
  if (forecast.alerts.length === 0 && (loc.countryCode ?? '').toUpperCase() === 'US') {
    const alerts = await fetchAlertsFor(loc, opts.signal).catch(() => []);
    return { ...forecast, alerts };
  }
  return forecast;
}

export type CompareModelId = 'ecmwf_ifs' | 'icon_seamless' | 'gfs_seamless';

/** Daily forecasts from 3 models in one batched call (Compare Sources sheet). */
export function compareModels(
  lat: number,
  lon: number,
  signal?: AbortSignal,
): Promise<Array<{ model: CompareModelId; label: string; days: DailyPoint[] }>> {
  return compareOpenMeteoModels(lat, lon, signal);
}

export { fetchOpenMeteoBatch, fetchWindGrid } from './openMeteo';
export type { WindGridPoint } from './openMeteo';
