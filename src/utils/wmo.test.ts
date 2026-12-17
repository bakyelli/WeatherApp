import { describe, expect, it } from 'vitest';
import type { WeatherIconId } from '../types';
import { describeWeather, precipTypeFromAmounts } from './wmo';

const ICONS: WeatherIconId[] = [
  'sun-fill',
  'moon-stars-fill',
  'cloud-sun-fill',
  'cloud-moon-fill',
  'cloud-fill',
  'cloud-fog-fill',
  'cloud-drizzle-fill',
  'cloud-rain-fill',
  'cloud-heavyrain-fill',
  'cloud-sleet-fill',
  'cloud-snow-fill',
  'snowflake',
  'cloud-bolt-fill',
  'cloud-bolt-rain-fill',
];
const SKIES = ['clear', 'partly_cloudy', 'cloudy', 'rain', 'storm', 'snow', 'fog'];
const PRECIP = ['none', 'rain', 'snow', 'mixed'];

describe('describeWeather', () => {
  it('maps every code 0..99 to a valid description (day & night)', () => {
    for (let c = 0; c <= 99; c++) {
      for (const isDay of [true, false]) {
        const d = describeWeather(c, isDay);
        expect(d.label.length).toBeGreaterThan(0);
        expect(ICONS).toContain(d.iconId);
        expect(SKIES).toContain(d.sky);
        expect(PRECIP).toContain(d.precipType);
      }
    }
  });
  it('toggles Sunny / Clear by isDay', () => {
    expect(describeWeather(0, true)).toMatchObject({ label: 'Sunny', iconId: 'sun-fill', sky: 'clear' });
    expect(describeWeather(0, false)).toMatchObject({ label: 'Clear', iconId: 'moon-stars-fill' });
    expect(describeWeather(1, true).label).toBe('Mostly Sunny');
    expect(describeWeather(1, false).label).toBe('Mostly Clear');
    expect(describeWeather(2, false).iconId).toBe('cloud-moon-fill');
    expect(describeWeather(2, true).iconId).toBe('cloud-sun-fill');
  });
  it('distinguishes Mostly Cloudy vs Cloudy via cloud cover', () => {
    expect(describeWeather(3, true, 75).label).toBe('Mostly Cloudy');
    expect(describeWeather(3, true, 88).label).toBe('Mostly Cloudy');
    expect(describeWeather(3, true, 95).label).toBe('Cloudy');
    expect(describeWeather(3, true).label).toBe('Cloudy');
    expect(describeWeather(3, true, null).label).toBe('Cloudy');
  });
  it('maps the spec table', () => {
    expect(describeWeather(45, true)).toMatchObject({ label: 'Fog', sky: 'fog' });
    expect(describeWeather(48, true).label).toBe('Rime Fog');
    expect(describeWeather(56, true)).toMatchObject({ iconId: 'cloud-sleet-fill', precipType: 'mixed' });
    expect(describeWeather(65, true)).toMatchObject({ label: 'Heavy Rain', iconId: 'cloud-heavyrain-fill' });
    expect(describeWeather(71, true).iconId).toBe('cloud-snow-fill');
    expect(describeWeather(75, true)).toMatchObject({ iconId: 'snowflake', precipType: 'snow' });
    expect(describeWeather(82, true).iconId).toBe('cloud-heavyrain-fill');
    expect(describeWeather(95, true)).toMatchObject({ sky: 'storm', precipType: 'rain' });
    expect(describeWeather(99, true)).toMatchObject({ label: 'Thunderstorm with Hail', precipType: 'mixed' });
  });
  it('degrades gracefully for unknown codes', () => {
    for (const c of [-1, 100, 150, NaN, Infinity]) {
      const d = describeWeather(c, true);
      expect(ICONS).toContain(d.iconId);
      expect(d.label.length).toBeGreaterThan(0);
    }
  });
});

describe('precipTypeFromAmounts', () => {
  it('derives type from rain/snow amounts', () => {
    expect(precipTypeFromAmounts(1, 0, 'none')).toBe('rain');
    expect(precipTypeFromAmounts(0, 1, 'none')).toBe('snow');
    expect(precipTypeFromAmounts(1, 1, 'none')).toBe('mixed');
    expect(precipTypeFromAmounts(0, 0, 'rain')).toBe('rain');
    expect(precipTypeFromAmounts(null, undefined, 'none')).toBe('none');
  });
});
