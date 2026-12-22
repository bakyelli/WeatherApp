import { describe, expect, it } from 'vitest';
import { skyThemeFor } from '../../utils/skyTheme';
import { hashString } from './SkyBackground';
import { cardAnimConfig, rainTile, snowTile, starsSvg } from './CityCardSky';

describe('CityCardSky helpers', () => {
  it('scales precipitation & cloud speeds with intensity and storms', () => {
    const h = hashString('izmir');
    const lightRain = cardAnimConfig(skyThemeFor('rain', 'night', { intensity: 'light' }), h);
    const modRain = cardAnimConfig(skyThemeFor('rain', 'night', { intensity: 'moderate' }), h);
    const heavyRain = cardAnimConfig(skyThemeFor('rain', 'night', { intensity: 'heavy' }), h);
    const storm = cardAnimConfig(skyThemeFor('storm', 'night', { intensity: 'light' }), h);
    const cloudy = cardAnimConfig(skyThemeFor('cloudy', 'day'), h);

    expect(lightRain.tier).toBe('light');
    expect(modRain.tier).toBe('moderate');
    expect(heavyRain.tier).toBe('heavy');
    expect(storm.tier).toBe('heavy');

    // Faster rain (shorter period) for heavier intensities; foreground faster than background.
    expect(heavyRain.rainDurSec[0]).toBeLessThan(modRain.rainDurSec[0]);
    expect(modRain.rainDurSec[0]).toBeLessThan(lightRain.rainDurSec[0]);
    expect(modRain.rainDurSec[0]).toBeLessThan(modRain.rainDurSec[1]);

    // Clouds drift faster during rain than calm overcast, and fastest during storms.
    expect(storm.billowDurSec).toBeLessThan(modRain.billowDurSec);
    expect(modRain.billowDurSec).toBeLessThan(cloudy.billowDurSec);
  });

  it('scales snow fall speeds with intensity while keeping parallax depth', () => {
    const h = hashString('zurich');
    const lightSnow = cardAnimConfig(skyThemeFor('snow', 'day', { intensity: 'light' }), h);
    const heavySnow = cardAnimConfig(skyThemeFor('snow', 'day', { intensity: 'heavy' }), h);

    expect(heavySnow.snowFallDurSec[0]).toBeLessThan(lightSnow.snowFallDurSec[0]);
    expect(lightSnow.snowFallDurSec[0]).toBeLessThan(lightSnow.snowFallDurSec[1]);
    expect(lightSnow.snowSwayDurSec[0]).not.toBe(lightSnow.snowSwayDurSec[1]);
  });

  it('produces deterministic, distinct animation phases and lightning positions per city', () => {
    const theme = skyThemeFor('storm', 'night');
    const a = cardAnimConfig(theme, hashString('izmir'));
    const b = cardAnimConfig(theme, hashString('istanbul'));

    expect(a.phaseFraction).toBeGreaterThanOrEqual(0);
    expect(a.phaseFraction).toBeLessThan(1);
    expect(a.phaseFraction).not.toBe(b.phaseFraction);
    expect(a.lightningXPercent).toBeGreaterThanOrEqual(24);
    expect(a.lightningXPercent).toBeLessThanOrEqual(75);
    expect(a.lightningDurSec).toBeGreaterThanOrEqual(11.5);
    expect(a.lightningDurSec).toBeLessThanOrEqual(16);
  });

  it('builds seamless SVG data URLs for rain, snow, and stars', () => {
    const rain = decodeURIComponent(rainTile(120, 160, 16, 3, 0.34, 10, 20, 1.05));
    expect(rain).toContain("width='120' height='160'");
    // Vertical streaks inside rotated container (x1 === x2)
    expect(rain).toMatch(/<line x1='([\d.]+)' y1='[^']+' x2='\1'/);

    const snow = decodeURIComponent(snowTile(128, 128, 15, 41, 2.2, 3.8, 0.82));
    expect(snow).toContain("width='128' height='128'");
    expect(snow).toContain('<radialGradient id=\'f\'>');
    expect(snow).toContain("fill='url(#f)'");

    const starsA = decodeURIComponent(starsSvg(hashString('istanbul'), 17));
    const starsB = decodeURIComponent(starsSvg(hashString('istanbul') ^ 0x9e3779b9, 17));
    expect((starsA.match(/<circle /g) ?? []).length).toBe(17);
    expect(starsA).not.toBe(starsB);
  });
});
