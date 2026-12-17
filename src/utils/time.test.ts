import { describe, expect, it } from 'vitest';
import {
  formatClock,
  formatLocalIsoTime,
  formatLongDate,
  formatRelative,
  getLocalParts,
  hourLabel,
  localNowIso,
  minutesOfDay,
  weekdayShort,
  zonedIsoToEpoch,
} from './time';

const T = Date.UTC(2026, 11, 17, 16, 36); // 2026-12-17 16:36Z (Thursday)

describe('getLocalParts', () => {
  it('resolves positive and negative offsets without host timezone drift', () => {
    expect(getLocalParts(T, 'Europe/Istanbul')).toMatchObject({ year: 2026, month: 12, day: 17, hour: 19, minute: 36, weekday: 4 });
    expect(getLocalParts(T, 'Europe/Zurich')).toMatchObject({ day: 17, hour: 17, minute: 36 });
    expect(getLocalParts(T, 'America/Los_Angeles')).toMatchObject({ day: 17, hour: 8, minute: 36 });
  });
  it('crosses date boundaries per city', () => {
    const late = Date.UTC(2026, 11, 17, 23, 30);
    expect(getLocalParts(late, 'Europe/Istanbul')).toMatchObject({ day: 18, hour: 2, minute: 30, weekday: 5 });
    expect(getLocalParts(late, 'America/Los_Angeles')).toMatchObject({ day: 17, hour: 15 });
    expect(localNowIso(late, 'Europe/Istanbul')).toBe('2026-12-18T02:30');
  });
  it('handles midnight as hour 0', () => {
    expect(getLocalParts(Date.UTC(2026, 11, 17, 23, 0), 'Europe/Zurich').hour).toBe(0);
  });
  it('handles summer DST', () => {
    expect(getLocalParts(Date.UTC(2026, 6, 1, 12, 0), 'Europe/Zurich').hour).toBe(14);
    expect(getLocalParts(Date.UTC(2026, 6, 1, 12, 0), 'America/Los_Angeles').hour).toBe(5);
  });
});

describe('formatting', () => {
  it('24h vs 12h clock', () => {
    expect(formatClock(T, 'Europe/Zurich', '24h')).toBe('17:36');
    expect(formatClock(T, 'Europe/Zurich', '12h')).toBe('5:36 PM');
    expect(formatClock(T, 'America/Los_Angeles', '24h')).toBe('08:36');
    expect(formatClock(T, 'America/Los_Angeles', '12h')).toBe('8:36 AM');
    expect(formatClock(Date.UTC(2026, 11, 17, 23, 5), 'Europe/Zurich', '12h')).toBe('12:05 AM');
  });
  it('formats local ISO strings by slicing', () => {
    expect(formatLocalIsoTime('2026-12-17T16:36', '24h')).toBe('16:36');
    expect(formatLocalIsoTime('2026-12-17T16:36', '12h')).toBe('4:36 PM');
    expect(hourLabel('2026-12-17T17:00', '24h')).toBe('17');
    expect(hourLabel('2026-12-17T08:00', '24h')).toBe('08');
    expect(hourLabel('2026-12-17T17:00', '12h')).toBe('5PM');
    expect(hourLabel('2026-12-17T00:00', '12h')).toBe('12AM');
    expect(hourLabel('2026-12-17T12:00', '12h')).toBe('12PM');
    expect(minutesOfDay('2026-12-17T16:36')).toBe(996);
  });
  it('weekday & long date', () => {
    expect(weekdayShort('2026-12-17', 'Europe/Istanbul')).toBe('Thu');
    expect(weekdayShort('2026-12-18', 'America/Los_Angeles')).toBe('Fri');
    expect(formatLongDate('2026-12-22')).toBe('Tuesday, 22 December');
  });
  it('relative "Updated X ago"', () => {
    expect(formatRelative(T, T + 20_000)).toBe('Just now');
    expect(formatRelative(T, T + 4 * 60_000)).toBe('4m ago');
    expect(formatRelative(T, T + 59 * 60_000)).toBe('59m ago');
    expect(formatRelative(T, T + 3 * 3600_000)).toBe('3h ago');
    expect(formatRelative(T, T + 50 * 3600_000)).toBe('2d ago');
    expect(formatRelative(T + 1000, T)).toBe('Just now');
  });
});

describe('zonedIsoToEpoch', () => {
  it('converts local wall time to epoch incl. DST', () => {
    expect(zonedIsoToEpoch('2026-12-17T17:36', 'Europe/Zurich', 3600)).toBe(T);
    expect(zonedIsoToEpoch('2026-12-17T08:36', 'America/Los_Angeles', 0)).toBe(T);
    // summer: Zurich UTC+2 even if the fallback offset is the winter one
    expect(zonedIsoToEpoch('2026-07-01T14:00', 'Europe/Zurich', 3600)).toBe(Date.UTC(2026, 6, 1, 12, 0));
  });
});
