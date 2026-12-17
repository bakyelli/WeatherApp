import { describe, expect, it } from 'vitest';
import {
  beaufort,
  distanceUnitLabel,
  formatPrecipRate,
  formatPrecipTotal,
  formatTemp,
  pressureUnitLabel,
  roundTo5,
  toDisplayDistance,
  toDisplayPressure,
  toDisplayTemp,
  toDisplayWind,
  windUnitLabel,
} from './units';

describe('temperature', () => {
  it('rounds °C and converts to °F', () => {
    expect(toDisplayTemp(5.4, 'C')).toBe(5);
    expect(toDisplayTemp(5.5, 'C')).toBe(6);
    expect(toDisplayTemp(0, 'F')).toBe(32);
    expect(toDisplayTemp(100, 'F')).toBe(212);
    expect(toDisplayTemp(-40, 'F')).toBe(-40);
    expect(toDisplayTemp(21.7, 'F')).toBe(71);
  });
  it('normalizes -0 to 0', () => {
    expect(Object.is(toDisplayTemp(-0.4, 'C'), 0)).toBe(true);
    expect(Object.is(toDisplayTemp(-0.2, 'C'), -0)).toBe(false);
    expect(formatTemp(-0.3, 'C')).toBe('0°');
    // -17.9 °C → -0.22 °F → 0
    expect(Object.is(toDisplayTemp(-17.9, 'F'), 0)).toBe(true);
  });
});

describe('wind', () => {
  it('converts all 5 units', () => {
    expect(toDisplayWind(36, 'kmh')).toBe(36);
    expect(toDisplayWind(36, 'ms')).toBe(10);
    expect(toDisplayWind(16.0934, 'mph')).toBe(10);
    expect(toDisplayWind(18.52, 'kt')).toBe(10);
    expect(toDisplayWind(36, 'bft')).toBe(5);
    expect(windUnitLabel('kmh')).toBe('km/h');
    expect(windUnitLabel('ms')).toBe('m/s');
    expect(windUnitLabel('mph')).toBe('mph');
    expect(windUnitLabel('kt')).toBe('kn');
    expect(windUnitLabel('bft')).toBe('Bft');
  });
  it('applies Beaufort thresholds', () => {
    const cases: Array<[number, number]> = [
      [0, 0],
      [0.9, 0],
      [1, 1],
      [5.9, 1],
      [6, 2],
      [11.9, 2],
      [12, 3],
      [20, 4],
      [29, 5],
      [39, 6],
      [50, 7],
      [62, 8],
      [75, 9],
      [89, 10],
      [103, 11],
      [117.9, 11],
      [118, 12],
      [250, 12],
    ];
    for (const [kmh, b] of cases) expect(beaufort(kmh)).toBe(b);
  });
});

describe('precipitation', () => {
  it('formats mm totals per spec', () => {
    expect(formatPrecipTotal(0, 'mm')).toBe('0 mm');
    expect(formatPrecipTotal(0.05, 'mm')).toBe('0 mm');
    expect(formatPrecipTotal(0.7, 'mm')).toBe('1 mm');
    expect(formatPrecipTotal(1.4, 'mm')).toBe('1 mm');
    expect(formatPrecipTotal(31.5, 'mm')).toBe('32 mm');
  });
  it('formats inches', () => {
    expect(formatPrecipTotal(0, 'in')).toBe('0.0 in');
    expect(formatPrecipTotal(1, 'in')).toBe('0.04 in');
    expect(formatPrecipTotal(2.54, 'in')).toBe('0.1 in');
    expect(formatPrecipTotal(33, 'in')).toBe('1.3 in');
  });
  it('formats rates', () => {
    expect(formatPrecipRate(0, 'mm')).toBe('0 mm/h');
    expect(formatPrecipRate(0.4, 'mm')).toBe('0.4 mm/h');
    expect(formatPrecipRate(12.3, 'mm')).toBe('12 mm/h');
    expect(formatPrecipRate(25.4, 'in')).toBe('1.0 in/h');
  });
});

describe('percent, pressure, distance', () => {
  it('rounds to nearest 5%', () => {
    expect(roundTo5(0)).toBe(0);
    expect(roundTo5(2)).toBe(0);
    expect(roundTo5(2.5)).toBe(5);
    expect(roundTo5(83)).toBe(85);
    expect(roundTo5(87)).toBe(85);
    expect(roundTo5(88)).toBe(90);
    expect(roundTo5(104)).toBe(100);
    expect(roundTo5(-3)).toBe(0);
  });
  it('converts pressure', () => {
    expect(toDisplayPressure(1013.25, 'hPa')).toBe(1013);
    expect(toDisplayPressure(1013.25, 'mbar')).toBe(1013);
    expect(toDisplayPressure(1013.25, 'inHg')).toBe(29.92);
    expect(toDisplayPressure(1013.25, 'mmHg')).toBe(760);
    expect(pressureUnitLabel('inHg')).toBe('inHg');
  });
  it('converts distance', () => {
    expect(toDisplayDistance(24.1, 'km')).toBe(24);
    expect(toDisplayDistance(8.04, 'km')).toBe(8);
    expect(toDisplayDistance(9.66, 'km')).toBe(9.7);
    expect(toDisplayDistance(16.09344, 'mi')).toBe(10);
    expect(toDisplayDistance(8.04672, 'mi')).toBe(5);
    expect(distanceUnitLabel('mi')).toBe('mi');
  });
});
