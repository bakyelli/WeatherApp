// Dynamic sky palette (SPEC §4.4) → SkyTheme consumed by SkyBackground / CityCardSky / theme-color.
import type { NormalizedForecast, SkyCondition, SkyTheme, TimeOfDay } from '../types';
import { DUSK_AFTER, eventMinutes, getTimeOfDay } from './sunMoon';

const CLOUDY_DUSK_BEFORE = 10;
const CLOUDY_DAWN_AFTER = 15;
import { localNowIso, minutesOfDay } from './time';

export interface SkyPalette {
  top: string;
  mid: string;
  bottom: string;
  cardTint: string;
}

// Bright daytime scenes (clear / partly / snow / fog day) use deeper card tints for white-text
// contrast (perf #107: ~3.7:1 → ~4.2:1); cloudy_day stays matched to IMG_0088.
export const SKY_PALETTES: Record<string, SkyPalette> = {
  clear_day: { top: '#3B7CC4', mid: '#5F99CF', bottom: '#7DAED6', cardTint: 'rgba(30, 80, 140, 0.46)' },
  clear_dawn: { top: '#43568C', mid: '#7A6A94', bottom: '#C78A89', cardTint: 'rgba(62, 54, 96, 0.36)' },
  clear_dusk: { top: '#2D4578', mid: '#695985', bottom: '#BA777A', cardTint: 'rgba(48, 46, 86, 0.38)' },
  clear_night: { top: '#192943', mid: '#202D4A', bottom: '#383C58', cardTint: 'rgba(30, 38, 72, 0.48)' },
  partly_cloudy_day: { top: '#4B7FB3', mid: '#6D97BF', bottom: '#84A4C2', cardTint: 'rgba(40, 76, 118, 0.46)' },
  partly_cloudy_dawn: { top: '#536394', mid: '#6D6799', bottom: '#B67A86', cardTint: 'rgba(74, 62, 108, 0.34)' },
  partly_cloudy_dusk: { top: '#3E4E7A', mid: '#685B82', bottom: '#A66E7C', cardTint: 'rgba(58, 50, 88, 0.38)' },
  partly_cloudy_night: { top: '#1C2740', mid: '#27324F', bottom: '#3D4059', cardTint: 'rgba(32, 40, 70, 0.48)' },
  cloudy_day: { top: '#757F8D', mid: '#88909B', bottom: '#6F7C8C', cardTint: 'rgba(62, 74, 92, 0.48)' },
  cloudy_dawn: { top: '#5B6691', mid: '#7D719E', bottom: '#AE7888', cardTint: 'rgba(80, 64, 106, 0.36)' },
  cloudy_dusk: { top: '#495270', mid: '#695E7A', bottom: '#8A6873', cardTint: 'rgba(64, 56, 78, 0.42)' },
  cloudy_night: { top: '#252C3D', mid: '#2F374A', bottom: '#3B4254', cardTint: 'rgba(30, 36, 52, 0.52)' },
  rain_day: { top: '#5B6676', mid: '#667182', bottom: '#4B596B', cardTint: 'rgba(42, 52, 68, 0.50)' },
  rain_night: { top: '#1D2433', mid: '#273142', bottom: '#2F3B4D', cardTint: 'rgba(22, 28, 42, 0.54)' },
  storm_any: { top: '#2A3140', mid: '#353D4F', bottom: '#232A38', cardTint: 'rgba(24, 28, 40, 0.56)' },
  snow_day: { top: '#6F7D91', mid: '#8B98AB', bottom: '#7B899C', cardTint: 'rgba(52, 64, 84, 0.52)' },
  snow_night: { top: '#273245', mid: '#364257', bottom: '#414D63', cardTint: 'rgba(30, 38, 54, 0.50)' },
  fog_day: { top: '#858E99', mid: '#969EA8', bottom: '#7D8691', cardTint: 'rgba(58, 66, 80, 0.54)' },
  fog_night: { top: '#313845', mid: '#3C4452', bottom: '#464E5C', cardTint: 'rgba(34, 40, 52, 0.52)' },
  // Neutral slate used while no forecast is available yet.
  loading: { top: '#1E2636', mid: '#283245', bottom: '#323C50', cardTint: 'rgba(30, 38, 54, 0.50)' },
};

/** Scene key for a (sky, timeOfDay) pair. */
export function sceneKey(sky: SkyCondition, tod: TimeOfDay): string {
  switch (sky) {
    case 'clear':
    case 'partly_cloudy':
    case 'cloudy':
      return `${sky}_${tod}`;
    case 'storm':
      return 'storm_any';
    case 'rain':
    case 'snow':
    case 'fog':
      return `${sky}_${tod === 'night' ? 'night' : 'day'}`;
  }
}

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

function rgbToHex(r: number, g: number, b: number): string {
  const c = (n: number) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`.toUpperCase();
}

/** Composites an `rgba(...)` tint over an opaque hex background → opaque hex. */
export function compositeTint(tint: string, overHex: string): string {
  const m = tint.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+))?\s*\)/);
  const [br, bg, bb] = hexToRgb(overHex);
  if (!m) return overHex.toUpperCase();
  const a = m[4] != null ? Number(m[4]) : 1;
  const r = Number(m[1]) * a + br * (1 - a);
  const g = Number(m[2]) * a + bg * (1 - a);
  const b = Number(m[3]) * a + bb * (1 - a);
  return rgbToHex(r, g, b);
}

const CLOUD_TINT: Record<TimeOfDay, string> = {
  day: '#FFFFFF',
  dawn: '#D8B4E2',
  dusk: '#F2C2D4',
  night: '#3A4660',
};

const CLOUD_DENSITY: Record<SkyCondition, number> = {
  clear: 0,
  partly_cloudy: 0.35,
  cloudy: 0.85,
  rain: 0.9,
  storm: 1,
  snow: 0.7,
  fog: 0.5,
};

export interface SkyThemeExtras {
  intensity?: 'light' | 'moderate' | 'heavy';
  /** Minutes after sunset (for the warm residual glow on early clear nights). */
  minutesAfterSunset?: number | null;
}

/** Builds a theme for an explicit (sky, timeOfDay) pair — pure, used by tests and getSkyTheme. */
export function skyThemeFor(sky: SkyCondition, tod: TimeOfDay, extras: SkyThemeExtras = {}): SkyTheme {
  const key = sceneKey(sky, tod);
  const pal = SKY_PALETTES[key] ?? SKY_PALETTES.cloudy_day;
  let bottom = pal.bottom;
  // IMG_0090: warm residual glow at the bottom of clear night skies within 2h of sunset.
  let top = pal.top;
  let mid = pal.mid;
  const residual =
    key === 'clear_night' && extras.minutesAfterSunset != null && extras.minutesAfterSunset >= 0 && extras.minutesAfterSunset <= 120;
  if (residual) {
    // sampled from IMG_0090 (top #192844 · 43% #313959 · 65% #464560 · bottom #6A5868)
    top = '#192844';
    mid = '#3A3F5C';
    bottom = '#6A5868';
  }
  const night = tod === 'night';
  const cloudyish = sky === 'clear' || sky === 'partly_cloudy';
  return {
    key: residual ? `${key}_residual` : key,
    top,
    mid,
    bottom,
    cardTint: pal.cardTint,
    cardTintSolid: compositeTint(pal.cardTint, mid),
    themeColor: top,
    timeOfDay: tod,
    sky,
    intensity: extras.intensity ?? 'moderate',
    stars: night && cloudyish,
    moon: night && cloudyish,
    sunGlow: tod === 'day' && cloudyish,
    cloudTint: CLOUD_TINT[tod],
    cloudDensity: CLOUD_DENSITY[sky],
    precip: sky === 'rain' || sky === 'storm' ? 'rain' : sky === 'snow' ? 'snow' : 'none',
    storm: sky === 'storm',
    fog: sky === 'fog',
  };
}

const LOADING_THEME: SkyTheme = {
  ...skyThemeFor('cloudy', 'night'),
  key: 'loading',
  top: SKY_PALETTES.loading.top,
  mid: SKY_PALETTES.loading.mid,
  bottom: SKY_PALETTES.loading.bottom,
  cardTint: SKY_PALETTES.loading.cardTint,
  cardTintSolid: compositeTint(SKY_PALETTES.loading.cardTint, SKY_PALETTES.loading.mid),
  themeColor: SKY_PALETTES.loading.top,
  cloudDensity: 0,
};

function intensityFor(code: number, precipMm: number): 'light' | 'moderate' | 'heavy' {
  if ([65, 67, 75, 82, 86, 95, 96, 99].includes(code) || precipMm > 7.6) return 'heavy';
  if ([51, 56, 61, 71, 77, 80, 85].includes(code) && precipMm < 2.5) return 'light';
  if (precipMm > 2.5 || [63, 73, 81].includes(code)) return 'moderate';
  return 'light';
}

/** Sky theme for a city's forecast at an instant (timezone-safe). */
export function getSkyTheme(forecast: NormalizedForecast | null, nowMs: number): SkyTheme {
  if (!forecast) return LOADING_THEME;
  let tod = getTimeOfDay(nowMs, forecast);
  const cur = forecast.current;
  let minutesAfterSunset: number | null = null;
  const today = localNowIso(nowMs, forecast.timezone);
  const nowMin = minutesOfDay(today);
  const day = forecast.daily.find((d) => d.date === today.slice(0, 10));
  if (day?.sunset) {
    // residual glow starts when the dusk window ends
    minutesAfterSunset = nowMin - eventMinutes(day.sunset, day.date) - DUSK_AFTER;
  }
  // Overcast skies stay neutral grey until the sun is nearly down / soon after it is up
  // (IMG_0087/0088: Herrliberg cloudy 16 min before sunset is grey, not mauve).
  if (cur.skyCondition === 'cloudy' && day?.sunrise && day?.sunset) {
    if (tod === 'dusk' && nowMin < eventMinutes(day.sunset, day.date) - CLOUDY_DUSK_BEFORE) tod = 'day';
    if (tod === 'dawn' && nowMin > eventMinutes(day.sunrise, day.date) + CLOUDY_DAWN_AFTER) tod = 'day';
  }
  return skyThemeFor(cur.skyCondition, tod, {
    intensity: intensityFor(cur.weatherCode, cur.precipMm),
    minutesAfterSunset,
  });
}
