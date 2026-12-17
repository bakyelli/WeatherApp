import { describe, expect, it } from 'vitest';
import {
  gridCovers,
  gridSpec,
  gridUrl,
  latFromMercY,
  mercY,
  parseGrid,
  snapStep,
  tempLegendGradient,
  windLegendGradient,
  windVector,
  type GridRequest,
} from './WindCanvasLayer';
import { formatLatLon, parsePointWeather, pointKey, pointWeatherUrl, wrapLon } from './pointWeather';

const close = (a: number, b: number, eps = 1e-9) => expect(Math.abs(a - b)).toBeLessThan(eps);

describe('windVector (meteorological "from" → flow "toward")', () => {
  it('westerly (270°) flows east', () => {
    const [u, v] = windVector(10, 270);
    close(u, 10);
    close(v, 0);
  });
  it('northerly (0°) flows south', () => {
    const [u, v] = windVector(10, 0);
    close(u, 0);
    close(v, -10);
  });
  it('southwesterly (225°) flows north-east', () => {
    const [u, v] = windVector(10, 225);
    expect(u).toBeGreaterThan(7);
    expect(v).toBeGreaterThan(7);
  });
  it('easterly (90°) flows west', () => {
    const [u] = windVector(5, 90);
    close(u, -5);
  });
});

describe('mercator helpers', () => {
  it('round-trips latitudes and clamps at 85°', () => {
    for (const lat of [-80, -45, 0, 12.5, 47.3, 70, 84.9]) close(latFromMercY(mercY(lat)), lat, 1e-9);
    close(mercY(89), mercY(85));
  });
});

const base: GridRequest = {
  south: 44,
  north: 50.5,
  west: 5.2,
  east: 11.7,
  zoom: 6,
  points: 64,
  aspect: 1,
  hourly: false,
};

describe('gridSpec', () => {
  it('snaps bounds outward to the zoom step and covers the view', () => {
    const s = gridSpec(base);
    expect(snapStep(6)).toBe(1);
    expect(s.lats[0]).toBe(44);
    expect(s.lats[s.rows - 1]).toBe(51);
    expect(s.lons[0]).toBe(5);
    expect(s.lons[s.cols - 1]).toBe(12);
    expect(s.rows * s.cols).toBe(64);
  });

  it('follows the viewport aspect (portrait → more rows than cols)', () => {
    const s = gridSpec({ ...base, aspect: 428 / 926 });
    expect(s.rows).toBeGreaterThan(s.cols);
    expect(s.rows * s.cols).toBeGreaterThanOrEqual(55);
    expect(s.rows * s.cols).toBeLessThanOrEqual(72);
    const l = gridSpec({ ...base, aspect: 1133 / 744 });
    expect(l.cols).toBeGreaterThan(l.rows);
  });

  it('spaces rows evenly in Mercator y (uniform pixels at high latitude)', () => {
    const s = gridSpec({ ...base, south: 55, north: 80, zoom: 4 });
    const ys = s.lats.map(mercY);
    const d0 = ys[1] - ys[0];
    for (let i = 1; i < ys.length; i++) expect(Math.abs(ys[i] - ys[i - 1] - d0)).toBeLessThan(1e-4);
    // degree spacing shrinks toward the pole
    expect(s.lats[s.rows - 1] - s.lats[s.rows - 2]).toBeLessThan(s.lats[1] - s.lats[0]);
  });

  it('clamps to ±85° and never collapses near the poles', () => {
    const s = gridSpec({ ...base, south: 83.5, north: 89, zoom: 8 });
    expect(s.lats[s.rows - 1]).toBe(85);
    expect(s.lats[0]).toBeLessThan(85);
    const t = gridSpec({ ...base, south: -89, north: -86, zoom: 8 });
    expect(t.lats[0]).toBe(-85);
    expect(t.lats[t.rows - 1]).toBeGreaterThan(-85);
  });

  it('pads the requested area for panning headroom', () => {
    const p = gridSpec({ ...base, pad: 0.25 });
    expect(p.lons[0]).toBeLessThan(5);
    expect(p.lons[p.cols - 1]).toBeGreaterThan(12);
    expect(p.lats[0]).toBeLessThan(44);
  });

  it('keeps unwrapped monotonic longitudes across the antimeridian and requests wrapped ones', () => {
    const s = gridSpec({ ...base, west: 170, east: 195, south: -50, north: -30, zoom: 4 });
    // Center is normalized near [-180, 180], so [170, 196] (mid 183) shifts to [-190, -164].
    // Either way, longitudes stay strictly increasing with span ~26° and cross ±180°.
    expect(s.lons[s.cols - 1] - s.lons[0]).toBeGreaterThanOrEqual(25);
    expect(s.lons[0] < -180 || s.lons[s.cols - 1] > 180).toBe(true);
    for (let i = 1; i < s.lons.length; i++) expect(s.lons[i]).toBeGreaterThan(s.lons[i - 1]);
    // Same view shifted by +360° produces the exact same cache key (worldCopyJump).
    const sShift = gridSpec({ ...base, west: 170 + 360, east: 195 + 360, south: -50, north: -30, zoom: 4 });
    expect(sShift.key).toBe(s.key);
    const url = new URL(gridUrl(s, false));
    const lons = url.searchParams.get('longitude')!.split(',').map(Number);
    expect(Math.max(...lons)).toBeLessThanOrEqual(180);
    expect(Math.min(...lons)).toBeGreaterThanOrEqual(-180);
    expect(lons).toHaveLength(s.rows * s.cols);
    expect(url.searchParams.get('current')).toContain('temperature_2m');
    expect(url.searchParams.get('hourly')).toBeNull();
    expect(new URL(gridUrl(s, true)).searchParams.get('forecast_hours')).toBe('26');
  });

  it('clamps full-globe spans to [-180, 180] and wraps col 0 to col N-1 seamlessly', () => {
    const s = gridSpec({ ...base, west: -220, east: 220, south: -60, north: 60, zoom: 2, points: 16, aspect: 2 });
    expect(s.lons[0]).toBe(-180);
    expect(s.lons[s.cols - 1]).toBe(180);
    const n = s.rows * s.cols;
    const pts = Array.from({ length: n }, (_, i) => ({
      current: { time: 1000, wind_speed_10m: i, wind_direction_10m: (i * 17) % 360, temperature_2m: i - 10 },
    }));
    const g = parseGrid(pts, s, 2, 1000);
    for (let r = 0; r < s.rows; r++) {
      const a = r * s.cols;
      const b = a + s.cols - 1;
      expect(g.speed[0][b]).toBe(g.speed[0][a]);
      expect(g.dir[0][b]).toBe(g.dir[0][a]);
      expect(g.temp[0][b]).toBe(g.temp[0][a]);
    }
    expect(gridCovers(g, { south: -50, north: 50, west: 500, east: 600 }, 2)).toBe(true);
  });
});

describe('parseGrid / gridCovers', () => {
  const spec = gridSpec({ ...base, points: 9 });
  const n = spec.rows * spec.cols;
  const pts = Array.from({ length: n }, (_, i) => ({
    current: { time: 1000, wind_speed_10m: i, wind_direction_10m: 270, temperature_2m: i === 3 ? null : 10 + i },
    hourly: {
      time: [0, 1000, 4600, 8200],
      wind_speed_10m: [0, 0, 20, null],
      wind_direction_10m: [0, 0, 90, 90],
      temperature_2m: [0, 0, 5, 6],
    },
  }));
  const grid = parseGrid(pts, spec, 6, 5_000_000);

  it('keeps current as step 0 and only future hourly steps after it', () => {
    expect(grid.timesMs).toEqual([1_000_000, 4_600_000, 8_200_000]);
    expect(grid.speed[1][0]).toBe(20);
    expect(grid.speed[2][5]).toBe(5); // null → falls back to current
    expect(grid.dir[1][0]).toBe(90);
  });

  it('fills temperature holes with the layer mean', () => {
    expect(Number.isFinite(grid.temp[0][3])).toBe(true);
    expect(grid.temp[0][0]).toBe(10);
  });

  it('rejects size mismatches', () => {
    expect(() => parseGrid(pts.slice(1), spec, 6)).toThrow();
  });

  it('guards against non-numeric or non-finite timestamps', () => {
    const bad = Array.from({ length: n }, () => ({
      current: { time: '2026-12-17T00:00' as unknown as number, wind_speed_10m: 5, wind_direction_10m: 90, temperature_2m: 2 },
      hourly: {
        time: ['2026-12-17T01:00' as unknown as number, NaN, Infinity, 9_999_999_999],
        wind_speed_10m: [1, 2, 3, 4],
        wind_direction_10m: [0, 0, 0, 0],
        temperature_2m: [0, 0, 0, 0],
      },
    }));
    const g = parseGrid(bad, spec, 6, 1_700_000_000_000);
    expect(g.timesMs.every((t) => Number.isFinite(t))).toBe(true);
    expect(g.timesMs).toEqual([1_700_000_000_000, 9_999_999_999_000]);
  });

  it('covers the original view at a similar zoom only', () => {
    expect(gridCovers(grid, base, 6)).toBe(true);
    expect(gridCovers(grid, base, 7)).toBe(true);
    expect(gridCovers(grid, base, 8)).toBe(false);
    expect(gridCovers(grid, { ...base, east: 13 }, 6)).toBe(false);
  });
});

describe('legends', () => {
  it('builds CSS gradients', () => {
    expect(windLegendGradient(50)).toMatch(/^linear-gradient\(90deg, #2374AB 0\.0%/);
    expect(tempLegendGradient()).toMatch(/#5E5CE6 0\.0%.*#E03A3A 100\.0%\)$/);
  });
});

describe('pointWeather', () => {
  it('wraps longitudes and builds one current-conditions request', () => {
    expect(wrapLon(190)).toBe(-170);
    expect(wrapLon(-181)).toBe(179);
    const url = new URL(pointWeatherUrl(47.29, 368.61));
    expect(url.searchParams.get('longitude')).toBe('8.61');
    expect(url.searchParams.get('current')).toBe(
      'temperature_2m,wind_speed_10m,wind_direction_10m,precipitation,weather_code,is_day',
    );
    expect(url.searchParams.get('wind_speed_unit')).toBe('kmh');
  });

  it('keys taps by ~0.05° cell', () => {
    expect(pointKey(47.291, 8.612)).toBe(pointKey(47.3, 8.6));
    expect(pointKey(47.291, 8.612)).not.toBe(pointKey(47.5, 8.6));
  });

  it('parses (metric) and tolerates nulls', () => {
    const p = parsePointWeather(
      {
        timezone: 'Europe/Zurich',
        current: {
          time: 1797536000,
          temperature_2m: 3.4,
          wind_speed_10m: 12,
          wind_direction_10m: 300,
          precipitation: null,
          weather_code: 61,
          is_day: 0,
        },
      },
      47.29,
      8.61,
    );
    expect(p.tempC).toBe(3.4);
    expect(p.windKmh).toBe(12);
    expect(p.precipMm).toBeNull();
    expect(p.isDay).toBe(false);
    expect(p.timeMs).toBe(1797536000_000);
    expect(p.timezone).toBe('Europe/Zurich');
  });

  it('formats coordinates', () => {
    expect(formatLatLon(47.2896, 8.6134)).toBe('47.29° N, 8.61° E');
    expect(formatLatLon(-33.9, -151.2 + 360)).toBe('33.90° S, 151.20° W');
    expect(formatLatLon(40.71, -74.01)).toBe('40.71° N, 74.01° W');
  });
});
