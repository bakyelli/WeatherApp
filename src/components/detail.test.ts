import { describe, expect, it } from 'vitest';
import { fadeMaskFor, heroVars, HERO_FADE_PX, stickyExitOpacity } from '../pages/detailLayout';
import { rovingNext, timeLabelClass } from './HourlyCard';
import { fitText } from './DailyCard';
import { bentoSpans, bentoUnits, daysBetween, relativeDays, sunCurveLayout } from './BentoGrid';
import { moonLitPath } from './icons/WeatherIcons';

describe('heroVars', () => {
  it('is fully expanded at 0, fades H/L before crossing the gap, and collapses by 120', () => {
    const a = heroVars(0);
    expect(a['--temp-o']).toBe('1.000');
    expect(a['--sub-o']).toBe('0.000');
    expect(a['--hero-y']).toBe('0.00px');
    const mid = heroVars(30);
    expect(mid['--hl-o']).toBe('0.000');
    const settled = heroVars(120);
    expect(settled['--temp-o']).toBe('0.000');
    expect(settled['--sub-o']).toBe('1.000');
    expect(settled['--hero-y']).toBe('-18.00px');
    const b = heroVars(400);
    expect(b['--sy']).toBe('150.0');
    expect(b['--temp-o']).toBe('0.000');
    expect(b['--sub-o']).toBe('1.000');
    expect(b['--hl-o']).toBe('0.000');
  });
});

describe('fadeMaskFor (soft fade under the collapsed hero)', () => {
  const line = 102;
  it('no mask when the element is fully below the fade band or above the line', () => {
    expect(fadeMaskFor(line + HERO_FADE_PX, 600, line, false, false)).toBe('');
    expect(fadeMaskFor(0, line, line, false, false)).toBe('');
  });
  it('transparent exactly at the hero line, opaque 26px below', () => {
    expect(fadeMaskFor(40, 500, line, false, false)).toBe('linear-gradient(to bottom, transparent 62.0px, #000 88.0px)');
    // element starting inside the band
    expect(fadeMaskFor(110, 500, line, false, false)).toBe('linear-gradient(to bottom, transparent -8.0px, #000 18.0px)');
  });
  it('keeps the pinned sticky header crisp but fades it once pushed above the line', () => {
    expect(fadeMaskFor(line, line + 64, line, true, false)).toBe('');
    expect(fadeMaskFor(line - 20, line + 44, line, true, false)).not.toBe('');
  });
  it('skip flag wins', () => {
    expect(fadeMaskFor(40, 500, line, false, true)).toBe('');
  });
  it('stickyExitOpacity fades the pinned header out before its last 12px', () => {
    expect(stickyExitOpacity(line + 64, line)).toBe(1);
    expect(stickyExitOpacity(line + 38, line)).toBeCloseTo(0.5, 5);
    expect(stickyExitOpacity(line + 12, line)).toBe(0);
    expect(stickyExitOpacity(line - 10, line)).toBe(0);
  });
});

describe('timeLabelClass', () => {
  it('uses 21px for short labels and steps down for 12h sun times', () => {
    expect(timeLabelClass('Now')).toContain('text-[21px]');
    expect(timeLabelClass('16:36')).toContain('text-[21px]');
    expect(timeLabelClass('4:36 PM')).toContain('text-[16px]');
  });
});

describe('sunCurveLayout', () => {
  const cases: Array<[string, number, number]> = [
    ['winter (Herrliberg Dec 17)', 8 * 60 + 9, 16 * 60 + 36],
    ['equinox', 6 * 60, 18 * 60],
    ['summer (high lat)', 4 * 60 + 10, 21 * 60 + 50],
    ['extreme short winter day', 10 * 60 + 45, 13 * 60 + 15],
  ];
  for (const [name, sr, ss] of cases) {
    it(`keeps full 24h cosine inside [6, 46] for ${name}`, () => {
      const { noon, base, horizon, scale } = sunCurveLayout(sr, ss, 52, 6);
      const yOf = (m: number) => horizon - (Math.cos((2 * Math.PI * (m - noon)) / 1440) - base) * scale;
      expect(yOf(sr)).toBeCloseTo(horizon, 5);
      expect(yOf(ss)).toBeCloseTo(horizon, 5);
      for (let m = 0; m <= 1440; m += 15) {
        const y = yOf(m);
        expect(y).toBeGreaterThanOrEqual(5.99);
        expect(y).toBeLessThanOrEqual(46.01);
      }
    });
  }
});

describe('rovingNext', () => {
  it('moves and clamps', () => {
    expect(rovingNext('ArrowRight', 0, 25)).toBe(1);
    expect(rovingNext('ArrowRight', 24, 25)).toBe(24);
    expect(rovingNext('ArrowLeft', 0, 25)).toBe(0);
    expect(rovingNext('Home', 9, 25)).toBe(0);
    expect(rovingNext('End', 3, 25)).toBe(24);
    expect(rovingNext('Enter', 3, 25)).toBeNull();
    expect(rovingNext('ArrowRight', 0, 0)).toBeNull();
  });
});

describe('fitText', () => {
  it('shrinks long right-column values a step instead of ellipsizing', () => {
    expect(fitText('7 - 14 km/h')).toContain('text-[17px]');
    expect(fitText('14 - 26 km/h')).toContain('text-[17px]');
    expect(fitText('100 - 120 km/h')).toContain('text-[15px]');
    expect(fitText('100 - 120 km/h!')).toContain('text-[14px]');
    expect(fitText('16 mm', true)).toContain('text-[17px]');
    expect(fitText('273 mm', true)).toContain('text-[15px]');
    expect(fitText('1.25 in', true)).toContain('text-[14px]');
  });
});

describe('bento grid balance', () => {
  for (const aqi of [true, false]) {
    it(`fills whole rows at 2/3/4 columns (air quality ${aqi ? 'shown' : 'hidden'})`, () => {
      const u = bentoUnits(aqi);
      expect(u.phone % 2).toBe(0);
      expect(u.tablet % 3).toBe(0);
      expect(u.wide % 4).toBe(0);
    });
  }
  it('units agree with the literal span classes', () => {
    const span = (cls: string, bp: 'phone' | 'tablet' | 'wide') => {
      const tokens = cls.split(/\s+/).filter(Boolean);
      let v = 1;
      for (const t of tokens) {
        const m = t.match(/^(?:min-\[(\d+)px\]:)?col-span-(\d)$/);
        if (!m) continue;
        const min = m[1] ? +m[1] : 0;
        const w = bp === 'phone' ? 390 : bp === 'tablet' ? 744 : 1133;
        if (w >= min) v = +m[2];
      }
      return v;
    };
    for (const aqi of [true, false]) {
      const s = bentoSpans(aqi);
      for (const bp of ['phone', 'tablet', 'wide'] as const) {
        const singles = (aqi ? 8 : 7) - 1; // UV, Feels, Humidity, Visibility, Pressure, Wind (+AQ)
        const total = singles + span(s.sun, bp) + span(s.precip, bp) + span(s.moon, bp);
        expect(total).toBe(bentoUnits(aqi)[bp]);
      }
    }
  });
});

describe('moon helpers', () => {
  it('daysBetween / relativeDays use calendar dates', () => {
    expect(daysBetween('2026-12-17', '2026-12-24')).toBe(7);
    expect(daysBetween('2026-12-31', '2027-01-01')).toBe(1);
    expect(daysBetween('2026-03-07', '2026-03-09')).toBe(2); // across a DST change
    expect(relativeDays(0)).toBe('Today');
    expect(relativeDays(1)).toBe('Tomorrow');
    expect(relativeDays(6)).toBe('6 days');
  });
  it('moonLitPath: empty at new moon, full disc at full moon, half at quarters', () => {
    expect(moonLitPath(0, 14, 12)).toBe('');
    expect(moonLitPath(0.999, 14, 12)).toBe('');
    expect(moonLitPath(0.5, 14, 12)).toMatch(/A12\.000 12\.000 0 1 1/);
    // first quarter: right limb (sweep 1) + straight terminator (rx≈0)
    expect(moonLitPath(0.25, 14, 12)).toMatch(/^M14\.000 2\.000A12\.000 12\.000 0 0 1 14\.000 26\.000A0\.000 12\.000/);
    // last quarter: left limb (sweep 0)
    expect(moonLitPath(0.75, 14, 12)).toMatch(/^M14\.000 2\.000A12\.000 12\.000 0 0 0 14\.000 26\.000/);
    // waxing crescent terminator bulges toward the lit (right) side → sweep 0; waxing gibbous → sweep 1
    expect(moonLitPath(0.1, 14, 12)).toMatch(/ 0 0 0 14\.000 2\.000Z$/);
    expect(moonLitPath(0.4, 14, 12)).toMatch(/ 0 0 1 14\.000 2\.000Z$/);
  });
});
