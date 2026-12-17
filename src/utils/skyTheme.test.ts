import { describe, expect, it } from 'vitest';
import type { SkyCondition, TimeOfDay } from '../types';
import { compositeTint, getSkyTheme, sceneKey, skyThemeFor, SKY_PALETTES } from './skyTheme';
import { at, makeForecast } from './testFixtures';

const HEX = /^#[0-9A-F]{6}$/i;
const RGBA = /^rgba\(\s*\d+,\s*\d+,\s*\d+,\s*0?\.\d+\)$/;
const SKIES: SkyCondition[] = ['clear', 'partly_cloudy', 'cloudy', 'rain', 'storm', 'snow', 'fog'];
const TODS: TimeOfDay[] = ['dawn', 'day', 'dusk', 'night'];

describe('skyThemeFor', () => {
  it('every (sky, timeOfDay) yields valid hex stops, theme-color and card tint', () => {
    for (const sky of SKIES) {
      for (const tod of TODS) {
        const t = skyThemeFor(sky, tod);
        expect(SKY_PALETTES[sceneKey(sky, tod)]).toBeDefined();
        expect(t.top).toMatch(HEX);
        expect(t.mid).toMatch(HEX);
        expect(t.bottom).toMatch(HEX);
        expect(t.themeColor).toMatch(HEX);
        expect(t.themeColor).toBe(t.top);
        expect(t.cardTint).toMatch(RGBA);
        expect(t.cardTintSolid).toMatch(HEX);
        expect(t.cloudTint).toMatch(HEX);
        expect(t.cloudDensity).toBeGreaterThanOrEqual(0);
        expect(t.cloudDensity).toBeLessThanOrEqual(1);
        expect(t.sky).toBe(sky);
        expect(t.timeOfDay).toBe(tod);
      }
    }
  });
  it('maps scene keys per the palette table', () => {
    expect(sceneKey('clear', 'day')).toBe('clear_day');
    expect(sceneKey('partly_cloudy', 'dawn')).toBe('partly_cloudy_dawn');
    expect(sceneKey('storm', 'night')).toBe('storm_any');
    expect(sceneKey('rain', 'dusk')).toBe('rain_day');
    expect(sceneKey('snow', 'night')).toBe('snow_night');
    expect(skyThemeFor('clear', 'day').top).toBe('#3B7CC4');
    expect(skyThemeFor('cloudy', 'day').cardTint).toBe('rgba(62, 74, 92, 0.48)');
  });
  it('sets ambient flags', () => {
    expect(skyThemeFor('clear', 'night')).toMatchObject({ stars: true, moon: true, sunGlow: false });
    expect(skyThemeFor('clear', 'day')).toMatchObject({ stars: false, sunGlow: true });
    expect(skyThemeFor('rain', 'day').precip).toBe('rain');
    expect(skyThemeFor('storm', 'day')).toMatchObject({ precip: 'rain', storm: true });
    expect(skyThemeFor('snow', 'night').precip).toBe('snow');
    expect(skyThemeFor('fog', 'day').fog).toBe(true);
  });
  it('composites tints to an opaque color', () => {
    expect(compositeTint('rgba(0, 0, 0, 0.5)', '#FFFFFF')).toBe('#808080');
  });
});

describe('getSkyTheme', () => {
  it('returns a loading theme for null', () => {
    expect(getSkyTheme(null, Date.now()).key).toBe('loading');
  });
  it('follows the city clock', () => {
    const f = makeForecast({ sunrise: '08:20', sunset: '16:36' });
    expect(getSkyTheme(f, at('2026-12-17T12:00')).key).toBe('cloudy_day');
    expect(getSkyTheme(f, at('2026-12-17T08:30')).key).toBe('cloudy_dawn');
    expect(getSkyTheme(f, at('2026-12-17T08:40')).key).toBe('cloudy_day'); // overcast: dawn only until sunrise+15
    expect(getSkyTheme(f, at('2026-12-17T16:20')).key).toBe('cloudy_day'); // IMG_0087 Herrliberg: grey 16 min before sunset
    expect(getSkyTheme(f, at('2026-12-17T16:30')).key).toBe('cloudy_dusk');
    expect(getSkyTheme(f, at('2026-12-17T16:57')).key).toBe('cloudy_night');
    expect(getSkyTheme(f, at('2026-12-17T23:00')).key).toBe('cloudy_night');
  });
  it('adds the warm residual glow on early clear nights', () => {
    const f = makeForecast({ sunset: '16:36' });
    f.current.skyCondition = 'clear';
    const early = getSkyTheme(f, at('2026-12-17T18:00'));
    expect(early).toMatchObject({ key: 'clear_night_residual', top: '#192844', mid: '#3A3F5C', bottom: '#6A5868', themeColor: '#192844' });
    expect(getSkyTheme(f, at('2026-12-17T22:00')).bottom).toBe('#383C58');
  });
  it('IMG_0090: Izmir 28 min after sunset is night (moon + stars), not dusk', () => {
    const f = makeForecast({ timezone: 'Europe/Istanbul', utcOffsetSeconds: 10800, sunrise: '08:13', sunset: '17:52' });
    f.current.skyCondition = 'clear';
    const t = getSkyTheme(f, at('2026-12-17T18:20', 'Europe/Istanbul'));
    expect(t).toMatchObject({ timeOfDay: 'night', stars: true, moon: true, key: 'clear_night_residual' });
    // partly cloudy keeps its dusk palette inside the window (only overcast is neutralised)
    f.current.skyCondition = 'partly_cloudy';
    expect(getSkyTheme(f, at('2026-12-17T17:40', 'Europe/Istanbul')).key).toBe('partly_cloudy_dusk');
  });
});
