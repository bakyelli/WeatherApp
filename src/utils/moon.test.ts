import { describe, expect, it } from 'vitest';
import { lunarIllumination, moonInfo, moonPhaseName, type MoonPhaseName } from './moon';

// Reference data: USNO Astronomical Applications API (aa.usno.navy.mil, rstt/oneday + moon/phases),
// cross-checked with timeanddate.com for the headline full/new moons.
const utc = (iso: string) => Date.parse(`${iso}Z`);
/** Epoch ms of local noon for a city with a fixed UTC offset (hours) on that date. */
const localNoon = (date: string, offsetH: number) => utc(`${date}T12:00:00`) - offsetH * 3_600_000;
const minutesOf = (localIso: string) => Number(localIso.slice(11, 13)) * 60 + Number(localIso.slice(14, 16));
const diffMin = (actual: string | null, expected: string) => {
  expect(actual).not.toBeNull();
  expect(actual!.slice(0, 10)).toBe(expected.slice(0, 10));
  return Math.abs(minutesOf(actual!) - minutesOf(expected));
};

const LONDON = [51.5074, -0.1278, 'Europe/London'] as const;
const IZMIR = [38.4237, 27.1428, 'Europe/Istanbul'] as const;
const NYC = [40.7128, -74.006, 'America/New_York'] as const;
const AUCKLAND = [-36.8485, 174.7633, 'Pacific/Auckland'] as const;
const LYR = [78.2232, 15.6267, 'Arctic/Longyearbyen'] as const;

describe('moon phases (Meeus ch. 49)', () => {
  const fulls = ['2024-01-25T17:54', '2024-02-24T12:30', '2024-03-25T07:00', '2024-04-23T23:49', '2024-05-23T13:53', '2025-12-04T23:14', '2026-12-24T01:28'];
  const news = ['2024-01-11T11:57', '2024-02-09T22:59', '2024-03-10T09:00', '2024-04-08T18:21', '2024-05-08T03:22', '2027-01-07T20:24'];

  it.each(fulls)('next full moon %s UTC within 2 min', (iso) => {
    const ref = utc(iso);
    const info = moonInfo(ref - 3 * 86_400_000, ...LONDON);
    expect(Math.abs(info.nextFullMoon - ref)).toBeLessThan(2 * 60_000);
    expect(info.illuminationPct).toBeLessThan(100);
    expect(moonInfo(ref, ...LONDON).illuminationPct).toBeGreaterThanOrEqual(99);
  });

  it.each(news)('next new moon %s UTC within 2 min', (iso) => {
    const ref = utc(iso);
    const info = moonInfo(ref - 5 * 86_400_000, ...LONDON);
    expect(Math.abs(info.nextNewMoon - ref)).toBeLessThan(2 * 60_000);
    expect(moonInfo(ref, ...LONDON).illuminationPct).toBeLessThanOrEqual(1);
  });

  it('formats next-phase dates in the city zone (Dec 2026 full moon is the 23rd in New York)', () => {
    const now = utc('2026-12-17T19:00');
    expect(moonInfo(now, ...NYC).nextFullMoonDate).toBe('2026-12-23');
    expect(moonInfo(now, ...IZMIR).nextFullMoonDate).toBe('2026-12-24');
    expect(moonInfo(now, ...LONDON).nextNewMoonDate).toBe('2027-01-07');
  });

  it('is ≈50% lit at the quarters and waxing/waning flips correctly', () => {
    for (const iso of ['2024-01-18T03:52', '2024-02-16T15:01']) {
      const i = moonInfo(utc(iso), ...LONDON);
      expect(Math.abs(i.illuminationPct - 50)).toBeLessThanOrEqual(1);
      expect(i.phaseName).toBe('First Quarter');
      expect(i.waxing).toBe(true);
      expect(Math.abs(i.phase - 0.25)).toBeLessThan(0.003);
    }
    for (const iso of ['2024-01-04T03:30', '2024-03-03T15:23']) {
      const i = moonInfo(utc(iso), ...LONDON);
      expect(Math.abs(i.illuminationPct - 50)).toBeLessThanOrEqual(1);
      expect(i.phaseName).toBe('Last Quarter');
      expect(i.waxing).toBe(false);
    }
    expect(Math.abs(lunarIllumination(utc('2024-01-25T17:54')) - 1)).toBeLessThan(0.005);
  });

  it('walks through every phase name in order over a month', () => {
    const seq: MoonPhaseName[] = [];
    for (let h = 0; h <= 31 * 24; h += 6) {
      const name = moonInfo(utc('2024-01-01T00:00') + h * 3_600_000, ...LONDON).phaseName;
      if (seq[seq.length - 1] !== name) seq.push(name);
    }
    expect(seq).toEqual(['Waning Gibbous', 'Last Quarter', 'Waning Crescent', 'New Moon', 'Waxing Crescent',
      'First Quarter', 'Waxing Gibbous', 'Full Moon', 'Waning Gibbous']);
    expect(moonPhaseName(0.999)).toBe('New Moon');
    expect(moonPhaseName(0.1)).toBe('Waxing Crescent');
  });
});

describe('moonrise / moonset (USNO reference, ±2 min)', () => {
  const cases: Array<[string, readonly [number, number, string], number, string | null, string | null]> = [
    ['London 2025-12-04', LONDON, localNoon('2025-12-04', 0), '2025-12-04T14:52', '2025-12-04T07:33'],
    ['London 2026-12-17', LONDON, localNoon('2026-12-17', 0), '2026-12-17T11:56', null],
    ['Izmir 2026-12-17', IZMIR, localNoon('2026-12-17', 3), '2026-12-17T13:09', '2026-12-17T00:48'],
    ['Izmir 2025-06-15', IZMIR, localNoon('2025-06-15', 3), null, '2025-06-15T09:20'],
    ['New York DST day 2026-03-08', NYC, localNoon('2026-03-08', -4), null, '2026-03-08T09:23'],
    ['New York 2026-03-09', NYC, localNoon('2026-03-09', -4), '2026-03-09T00:42', '2026-03-09T09:54'],
    ['Auckland 2026-12-17', AUCKLAND, localNoon('2026-12-17', 13), '2026-12-17T13:05', '2026-12-17T00:56'],
  ];
  it.each(cases)('%s', (_label, city, now, rise, set) => {
    const info = moonInfo(now, ...city);
    if (rise) expect(diffMin(info.moonrise, rise)).toBeLessThanOrEqual(2); else expect(info.moonrise).toBeNull();
    if (set) expect(diffMin(info.moonset, set)).toBeLessThanOrEqual(2); else expect(info.moonset).toBeNull();
    expect(info.alwaysUp || info.alwaysDown).toBe(false);
  });

  it('handles the 23-hour DST day near midnight in New York', () => {
    const info = moonInfo(utc('2026-03-08T04:59'), ...NYC); // 23:59 EST on Mar 7
    expect(info.moonrise).toMatch(/^2026-03-07T\d{2}:\d{2}$/);
    const late = moonInfo(utc('2026-03-09T03:59'), ...NYC); // 23:59 EDT on Mar 8
    expect(late.moonset).toMatch(/^2026-03-08T09:2\d$/);
  });

  it('reports polar always-up / always-down days in Longyearbyen', () => {
    const at = (date: string) => moonInfo(localNoon(date, 1), ...LYR);
    expect(at('2026-12-10')).toMatchObject({ alwaysDown: true, alwaysUp: false, moonrise: null, moonset: null });
    expect(at('2026-12-14')).toMatchObject({ alwaysDown: true, alwaysUp: false });
    expect(at('2026-12-20')).toMatchObject({ alwaysUp: true, alwaysDown: false, moonrise: null, moonset: null });
    expect(at('2026-12-24')).toMatchObject({ alwaysUp: true, alwaysDown: false });
    const d17 = at('2026-12-17');
    expect(diffMin(d17.moonrise, '2026-12-17T11:27')).toBeLessThanOrEqual(3);
    expect(d17.moonset).toBeNull();
    const d28 = at('2026-12-28');
    expect(diffMin(d28.moonset, '2026-12-28T12:33')).toBeLessThanOrEqual(3);
    expect(diffMin(d28.moonrise, '2026-12-28T20:43')).toBeLessThanOrEqual(3);
  });
});
