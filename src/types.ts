// Canonical shared types (SPEC §7.1 + swarm contract additions).
// All values are stored metric; convert only at render time.

export type ForecastMode = 'conditions' | 'precipitation' | 'wind';

export type WeatherProviderId =
  | 'openmeteo:ecmwf_ifs'
  | 'openmeteo:hybrid_tr_eu'
  | 'openmeteo:best_match'
  | 'openmeteo:icon_seamless'
  | 'openmeteo:meteoswiss'
  | 'openmeteo:gfs_seamless'
  | 'openmeteo:ukmo_seamless'
  | 'openmeteo:ecmwf_aifs'
  | 'google_weather'
  | 'owm_onecall'
  | 'pirate_weather'
  | 'tomorrow_io'
  | 'weatherapi'
  | 'mgm_turkey'
  | 'met_norway'
  | 'apple_weatherkit';

export type SkyCondition = 'clear' | 'partly_cloudy' | 'cloudy' | 'rain' | 'storm' | 'snow' | 'fog';
export type TimeOfDay = 'dawn' | 'day' | 'dusk' | 'night';
export type PrecipType = 'none' | 'rain' | 'snow' | 'mixed';
export type AlertSeverity = 'advisory' | 'yellow' | 'orange' | 'red';

export interface UnitPreferences {
  temperature: 'C' | 'F';
  wind: 'kmh' | 'mph' | 'ms' | 'kt' | 'bft';
  precipitation: 'mm' | 'in';
  pressure: 'hPa' | 'mbar' | 'inHg' | 'mmHg';
  distance: 'km' | 'mi';
  timeFormat: '24h' | '12h' | 'auto';
}

export interface SavedLocation {
  id: string; // Firestore doc ID (e.g. "loc_38.42_27.14" or auto-ID)
  name: string; // "Izmir"
  admin1: string; // "İzmir"
  country: string; // "Türkiye"
  countryCode: string; // "TR" (ISO-3166-1 alpha-2)
  lat: number;
  lon: number;
  timezone: string; // IANA, e.g. "Europe/Istanbul"
  featureCode: string; // e.g. "PPLA", "AIRP", ""
  order: number; // 0..100
  providerOverride: WeatherProviderId | null;
  notifyAlerts: boolean;
  notifyRain: boolean;
  createdAt: number; // epoch ms, immutable
  updatedAt: number; // epoch ms
}

export interface UserSettings {
  units: UnitPreferences;
  defaultProvider: WeatherProviderId;
  useMyLocation: boolean;
  defaultForecastMode: ForecastMode;
  lastActiveLocationId: string; // 'my-location' or SavedLocation.id
  notificationsEnabled: boolean;
  dailySummaryTime: string; // 'HH:mm', default '07:30'
  updatedAt: number;
}

export interface CurrentWeather {
  observedAt: string; // local ISO 'YYYY-MM-DDTHH:mm'
  tempC: number;
  feelsLikeC: number;
  isDay: boolean;
  weatherCode: number;
  conditionLabel: string;
  iconId: string;
  skyCondition: SkyCondition;
  cloudCoverPct: number | null;
  humidityPct: number | null;
  dewPointC: number | null;
  pressureHpa: number | null;
  pressureTrend: 'rising' | 'steady' | 'falling' | null;
  visibilityKm: number | null;
  uvIndex: number | null;
  windSpeedKmh: number;
  windGustKmh: number;
  windDirDeg: number | null;
  precipMm: number;
  precipType: PrecipType;
}

export interface HourlyPoint {
  time: string; // local ISO 'YYYY-MM-DDTHH:00'
  epochMs: number; // computed accurately using utcOffsetSeconds / timezone
  tempC: number;
  feelsLikeC: number | null;
  weatherCode: number;
  iconId: string;
  isDay: boolean;
  precipMm: number;
  precipProbPct: number | null; // 0..100
  precipType: PrecipType;
  windSpeedKmh: number;
  windGustKmh: number; // normalized >= windSpeedKmh
  windDirDeg: number | null;
  humidityPct: number | null;
  dewPointC: number | null;
  pressureHpa: number | null;
  visibilityKm: number | null;
  uvIndex: number | null;
  cloudCoverPct: number | null;
}

export interface DailyPoint {
  date: string; // 'YYYY-MM-DD' in location timezone
  weatherCode: number;
  iconId: string;
  conditionLabel: string;
  tempMinC: number;
  tempMaxC: number;
  sunrise: string | null; // local ISO 'YYYY-MM-DDTHH:mm'
  sunset: string | null; // local ISO 'YYYY-MM-DDTHH:mm'
  precipSumMm: number;
  precipProbMaxPct: number | null;
  precipType: PrecipType;
  windSpeedMinKmh: number; // derived from that day's 24 hourly windSpeedKmh (fallback daily)
  windSpeedMaxKmh: number;
  windGustMaxKmh: number;
  windDirDominantDeg: number | null;
  uvIndexMax: number | null;
  /** Set when the sun never rises ('night') or never sets ('day') that local day; sunrise/sunset are then null. */
  polar?: 'day' | 'night';
}

export interface WeatherAlert {
  id: string;
  severity: AlertSeverity;
  event: string; // e.g. "Rain"
  headline: string; // e.g. "Yellow Warning for Rain"
  description: string;
  instruction: string | null;
  sender: string; // e.g. "AEMET", "NWS", "MGM"
  effectiveAt: string | null; // ISO
  expiresAt: string | null; // ISO
  url: string | null;
}

export interface AirQuality {
  europeanAqi: number | null;
  usAqi: number | null;
  pm25: number | null;
  pm10: number | null;
  fetchedAt: number;
}

export interface NormalizedForecast {
  providerId: WeatherProviderId;
  providerLabel: string; // e.g. "ECMWF IFS (Open-Meteo)"
  attributionText: string;
  attributionUrl: string;
  fallbackNote: string | null; // e.g. "Days 8–10 from ECMWF IFS"
  lat: number;
  lon: number;
  timezone: string;
  utcOffsetSeconds: number;
  fetchedAt: number; // epoch ms
  detailLevel: 'summary' | 'full';
  current: CurrentWeather;
  hourly: HourlyPoint[]; // includes today 00:00..now (via past_days=1) when detailLevel === 'full'
  daily: DailyPoint[]; // index 0 = today (up to 10 items)
  alerts: WeatherAlert[];
  airQuality: AirQuality | null;
}

// ---------------------------------------------------------------------------
// Swarm contract additions
// ---------------------------------------------------------------------------

export const MY_LOCATION_ID = 'my-location';

export type WeatherIconId =
  | 'sun-fill'
  | 'moon-stars-fill'
  | 'cloud-sun-fill'
  | 'cloud-moon-fill'
  | 'cloud-fill'
  | 'cloud-fog-fill'
  | 'cloud-drizzle-fill'
  | 'cloud-rain-fill'
  | 'cloud-heavyrain-fill'
  | 'cloud-sleet-fill'
  | 'cloud-snow-fill'
  | 'snowflake'
  | 'cloud-bolt-fill'
  | 'cloud-bolt-rain-fill';

export interface ProviderSecrets {
  googleMapsApiKey?: string;
  googleWeatherApiKey?: string;
  openWeatherApiKey?: string;
  pirateWeatherApiKey?: string;
  tomorrowApiKey?: string;
  weatherApiKey?: string;
  mapTilerApiKey?: string;
}

export interface GeoResult {
  id: number;
  name: string;
  admin1: string;
  country: string;
  countryCode: string;
  lat: number;
  lon: number;
  timezone: string;
  featureCode: string;
}

/** A location as displayed (My Location first, then saved by order). */
export interface AppLocation {
  id: string;
  name: string;
  admin1: string;
  country: string;
  countryCode: string;
  lat: number;
  lon: number;
  timezone: string;
  isMyLocation: boolean;
  providerOverride: WeatherProviderId | null;
}

export interface ForecastEntry {
  forecast: NormalizedForecast | null;
  status: 'idle' | 'loading' | 'ready' | 'error';
  error: string | null;
  offline: boolean;
}

export type SheetState =
  | { kind: 'dayDetail'; locationId: string; dayIndex: number; mode: ForecastMode }
  | { kind: 'units' }
  | { kind: 'dataSource'; locationId?: string }
  | { kind: 'compare'; locationId: string }
  | { kind: 'notifications' }
  | { kind: 'report' }
  | { kind: 'warning'; locationId: string }
  | { kind: 'cityPreview'; geo: GeoResult }
  | null;

export interface ProviderMeta {
  id: WeatherProviderId;
  name: string;
  group: 'free' | 'byok' | 'proxy';
  horizonLabel: string;
  note: string;
  status: 'Free' | 'API key' | 'Needs proxy';
  secretKey?: keyof ProviderSecrets;
  available: boolean;
}

/** Location shape accepted by provider adapters. */
export interface ForecastLocation {
  lat: number;
  lon: number;
  timezone?: string;
  countryCode?: string;
}

export interface FetchForecastOptions {
  detail: 'summary' | 'full';
  secrets: ProviderSecrets;
  signal?: AbortSignal;
}

export type ProviderAdapter = (loc: ForecastLocation, opts: FetchForecastOptions) => Promise<NormalizedForecast>;

/** Item in the hourly strip (hours + spliced sunrise/sunset events). */
export interface TimelineItem {
  kind: 'hour' | 'sunrise' | 'sunset';
  key: string;
  label: string; // 'Now' | '17' | '5PM' | '16:36'
  point: HourlyPoint; // interpolated for sun events
  isNow: boolean;
}

export interface SkyTheme {
  key: string;
  top: string;
  mid: string;
  bottom: string;
  cardTint: string;
  cardTintSolid: string; // opaque approx for Sunrise/Sunset pill
  themeColor: string;
  timeOfDay: TimeOfDay;
  sky: SkyCondition;
  intensity: 'light' | 'moderate' | 'heavy';
  stars: boolean;
  moon: boolean;
  sunGlow: boolean;
  cloudTint: string;
  cloudDensity: number; // 0..1
  precip: 'none' | 'rain' | 'snow';
  storm: boolean;
  fog: boolean;
}
