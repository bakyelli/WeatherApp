// Provider-layer type re-exports (canonical definitions live in src/types.ts).
export type {
  WeatherProviderId,
  NormalizedForecast,
  CurrentWeather,
  HourlyPoint,
  DailyPoint,
  WeatherAlert,
  AirQuality,
  ProviderMeta,
  ProviderSecrets,
  ForecastLocation,
  FetchForecastOptions,
  ProviderAdapter,
} from '../../types';

/** Open-Meteo model ids used by the built-in providers. */
export type OpenMeteoModel =
  | 'ecmwf_ifs'
  | 'best_match'
  | 'icon_seamless'
  | 'icon_eu'
  | 'meteoswiss_icon_seamless'
  | 'gfs_seamless'
  | 'ukmo_seamless'
  | 'ecmwf_aifs025_single';
