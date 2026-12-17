// WMO weather code → label / icon / sky / precip type (SPEC §6.5).
import type { PrecipType, SkyCondition, WeatherIconId } from '../types';

export interface WeatherDescription {
  label: string;
  iconId: WeatherIconId;
  sky: SkyCondition;
  precipType: PrecipType;
}

const d = (label: string, iconId: WeatherIconId, sky: SkyCondition, precipType: PrecipType): WeatherDescription => ({
  label,
  iconId,
  sky,
  precipType,
});

/**
 * Describes a WMO weather code. `cloudCoverPct` refines code 3 into
 * `Mostly Cloudy` (≤ 88%) vs `Cloudy` (> 88% or unknown).
 */
export function describeWeather(code: number, isDay: boolean, cloudCoverPct?: number | null): WeatherDescription {
  const c = Number.isFinite(code) ? Math.round(code) : 3;
  switch (c) {
    case 0:
      return isDay ? d('Sunny', 'sun-fill', 'clear', 'none') : d('Clear', 'moon-stars-fill', 'clear', 'none');
    case 1:
      return isDay
        ? d('Mostly Sunny', 'sun-fill', 'clear', 'none')
        : d('Mostly Clear', 'moon-stars-fill', 'clear', 'none');
    case 2:
      return d('Partly Cloudy', isDay ? 'cloud-sun-fill' : 'cloud-moon-fill', 'partly_cloudy', 'none');
    case 3:
      if (cloudCoverPct != null && Number.isFinite(cloudCoverPct) && cloudCoverPct <= 88) {
        return d('Mostly Cloudy', 'cloud-fill', 'cloudy', 'none');
      }
      return d('Cloudy', 'cloud-fill', 'cloudy', 'none');
    case 45:
      return d('Fog', 'cloud-fog-fill', 'fog', 'none');
    case 48:
      return d('Rime Fog', 'cloud-fog-fill', 'fog', 'none');
    case 51:
      return d('Light Drizzle', 'cloud-drizzle-fill', 'rain', 'rain');
    case 53:
      return d('Drizzle', 'cloud-drizzle-fill', 'rain', 'rain');
    case 55:
      return d('Heavy Drizzle', 'cloud-drizzle-fill', 'rain', 'rain');
    case 56:
    case 57:
      return d('Freezing Drizzle', 'cloud-sleet-fill', 'rain', 'mixed');
    case 61:
      return d('Light Rain', 'cloud-rain-fill', 'rain', 'rain');
    case 63:
      return d('Rain', 'cloud-rain-fill', 'rain', 'rain');
    case 65:
      return d('Heavy Rain', 'cloud-heavyrain-fill', 'rain', 'rain');
    case 66:
    case 67:
      return d('Freezing Rain', 'cloud-sleet-fill', 'rain', 'mixed');
    case 71:
      return d('Light Snow', 'cloud-snow-fill', 'snow', 'snow');
    case 73:
      return d('Snow', 'snowflake', 'snow', 'snow');
    case 75:
      return d('Heavy Snow', 'snowflake', 'snow', 'snow');
    case 77:
      return d('Snow Grains', 'snowflake', 'snow', 'snow');
    case 80:
      return d('Light Showers', 'cloud-rain-fill', 'rain', 'rain');
    case 81:
      return d('Showers', 'cloud-rain-fill', 'rain', 'rain');
    case 82:
      return d('Heavy Showers', 'cloud-heavyrain-fill', 'rain', 'rain');
    case 85:
    case 86:
      return d('Snow Showers', 'snowflake', 'snow', 'snow');
    case 95:
      return d('Thunderstorm', 'cloud-bolt-rain-fill', 'storm', 'rain');
    case 96:
    case 99:
      return d('Thunderstorm with Hail', 'cloud-bolt-rain-fill', 'storm', 'mixed');
  }
  // Graceful degradation for non-standard / unexpected codes (full WMO 4677 ranges).
  if (c >= 4 && c <= 12) return d('Haze', 'cloud-fog-fill', 'fog', 'none');
  if (c >= 13 && c <= 19) return d('Thunderstorm', 'cloud-bolt-fill', 'storm', 'none');
  if (c >= 20 && c <= 29) return d('Cloudy', 'cloud-fill', 'cloudy', 'none');
  if (c >= 30 && c <= 35) return d('Dust', 'cloud-fog-fill', 'fog', 'none');
  if (c >= 36 && c <= 39) return d('Blowing Snow', 'snowflake', 'snow', 'snow');
  if (c >= 40 && c <= 49) return d('Fog', 'cloud-fog-fill', 'fog', 'none');
  if (c >= 50 && c <= 59) return d('Drizzle', 'cloud-drizzle-fill', 'rain', 'rain');
  if (c >= 60 && c <= 69) return d('Rain', 'cloud-rain-fill', 'rain', 'rain');
  if (c >= 70 && c <= 79) return d('Snow', 'snowflake', 'snow', 'snow');
  if (c >= 80 && c <= 84) return d('Showers', 'cloud-rain-fill', 'rain', 'rain');
  if (c >= 85 && c <= 90) return d('Snow Showers', 'snowflake', 'snow', 'snow');
  if (c >= 91 && c <= 99) return d('Thunderstorm', 'cloud-bolt-rain-fill', 'storm', 'rain');
  return d('Cloudy', 'cloud-fill', 'cloudy', 'none');
}

/** Derives precip type from amounts (falls back to the WMO-derived type). */
export function precipTypeFromAmounts(
  rainMm: number | null | undefined,
  snowCm: number | null | undefined,
  fallback: PrecipType,
): PrecipType {
  const r = rainMm ?? 0;
  const s = snowCm ?? 0;
  if (r > 0 && s > 0) return 'mixed';
  if (s > 0) return 'snow';
  if (r > 0) return 'rain';
  return fallback;
}

/** Severity rank for choosing the "dominant" code of a period. */
export function weatherCodeSeverity(code: number): number {
  if (code >= 95) return 100 + code;
  if (code >= 80 && code <= 82) return 70 + (code - 80) * 2;
  if (code >= 71 && code <= 86) return 80 + (code % 10);
  if (code >= 61 && code <= 67) return 70 + (code - 60);
  if (code >= 51 && code <= 57) return 60 + (code - 50);
  if (code === 45 || code === 48) return 40;
  return code;
}
