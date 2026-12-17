import { describe, expect, it } from 'vitest';
import type { GeoResult } from '../types';
import {
  MAX_RECENTS,
  RECENT_SEARCHES_KEY,
  cardPrecipHint,
  findSavedMatch,
  foldText,
  loadRecentSearches,
  matchPrefixLength,
  saveRecentSearches,
  withRecent,
} from './searchUtils';

const geo = (name: string, lat: number, lon: number, featureCode = 'PPL'): GeoResult => ({
  id: Math.round(lat * 1000 + lon),
  name,
  admin1: '',
  country: 'X',
  countryCode: 'XX',
  lat,
  lon,
  timezone: 'UTC',
  featureCode,
});

function memStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    m,
  };
}

describe('foldText', () => {
  it('folds diacritics, case and Turkish dotted/dotless i', () => {
    expect(foldText('İzmir')).toBe('izmir');
    expect(foldText('Zürich')).toBe('zurich');
    expect(foldText('Diyarbakır')).toBe('diyarbakir');
    expect(foldText('Tromsø')).toBe('tromsø'); // ø is a base letter, not a mark
    expect(foldText('São Paulo')).toBe('sao paulo');
  });
});

describe('matchPrefixLength', () => {
  it('matches across diacritics and returns the length in the original name', () => {
    expect(matchPrefixLength('İzmir', 'izm')).toBe(3);
    expect(matchPrefixLength('İzmir', 'İzmir')).toBe(5);
    expect(matchPrefixLength('Zürich', 'zur')).toBe(3);
    expect(matchPrefixLength('Zürich', 'Zü')).toBe(2);
    expect(matchPrefixLength('Zurich', 'Zü')).toBe(2);
    expect(matchPrefixLength('São Paulo', 'sao p')).toBe(5);
  });
  it('returns 0 for non-prefix, empty or over-long queries', () => {
    expect(matchPrefixLength('Izmir', 'zmi')).toBe(0);
    expect(matchPrefixLength('Izmir', '  ')).toBe(0);
    expect(matchPrefixLength('Iz', 'Izmir')).toBe(0);
    expect(matchPrefixLength('Zurich Airport', 'ZRH')).toBe(0);
  });
});

describe('recent searches', () => {
  it('moves a repeated place to the front, dedupes and caps the list', () => {
    let list: GeoResult[] = [];
    for (let i = 0; i < MAX_RECENTS + 3; i++) list = withRecent(list, geo(`C${i}`, i, i));
    expect(list).toHaveLength(MAX_RECENTS);
    expect(list[0].name).toBe(`C${MAX_RECENTS + 2}`);
    list = withRecent(list, geo('again', 5.001, 5.001));
    expect(list[0].name).toBe('again');
    expect(list.filter((g) => Math.abs(g.lat - 5) < 0.01)).toHaveLength(1);
    // An airport next to a city is a different entry.
    const withAirport = withRecent([geo('Zurich', 47.37, 8.54)], geo('Zurich Airport', 47.372, 8.541, 'AIRP'));
    expect(withAirport).toHaveLength(2);
  });

  it('round-trips through storage and ignores malformed data', () => {
    const s = memStorage();
    expect(loadRecentSearches(s)).toEqual([]);
    saveRecentSearches([geo('A', 1, 2)], s);
    expect(loadRecentSearches(s).map((g) => g.name)).toEqual(['A']);
    s.setItem(RECENT_SEARCHES_KEY, JSON.stringify([{ name: 'bad' }, geo('B', 3, 4), null]));
    expect(loadRecentSearches(s).map((g) => g.name)).toEqual(['B']);
    s.setItem(RECENT_SEARCHES_KEY, '{not json');
    expect(loadRecentSearches(s)).toEqual([]);
    saveRecentSearches([], s);
    expect(s.m.has(RECENT_SEARCHES_KEY)).toBe(false);
  });
});

describe('findSavedMatch & cardPrecipHint', () => {
  it('matches saved cities across diacritics and Turkish dotted/dotless i', () => {
    const saved = [
      {
        ...geo('Izmir', 38.41, 27.14),
        id: 'loc_38.41_27.14',
        countryCode: 'TR',
        order: 0,
        providerOverride: null,
        notifyAlerts: true,
        notifyRain: false,
        createdAt: 0,
        updatedAt: 0,
      },
      {
        ...geo('Zurich', 47.37, 8.54),
        id: 'loc_47.37_8.54',
        countryCode: 'CH',
        order: 1,
        providerOverride: null,
        notifyAlerts: true,
        notifyRain: false,
        createdAt: 0,
        updatedAt: 0,
      },
    ];
    expect(findSavedMatch({ ...geo('İzmir', 38.45, 27.18), countryCode: 'TR' }, saved)?.id).toBe('loc_38.41_27.14');
    expect(findSavedMatch({ ...geo('Zürich', 47.4, 8.56), countryCode: 'CH' }, saved)?.id).toBe('loc_47.37_8.54');
    expect(findSavedMatch({ ...geo('Zurich', 47.37, 8.54), countryCode: 'US' }, saved)?.id).toBe('loc_47.37_8.54'); // within ~1 km
    expect(findSavedMatch({ ...geo('Zurich', 48.6, -109.0), countryCode: 'US' }, saved)).toBeNull();
  });

  it('only replaces card condition text when precipitation is imminent (soon)', () => {
    expect(cardPrecipHint('soon', 'rain')).toBe('Rain expected soon');
    expect(cardPrecipHint('soon', 'snow')).toBe('Snow expected soon');
    expect(cardPrecipHint('soon', 'mixed')).toBe('Rain and snow expected soon');
    expect(cardPrecipHint('now', 'rain')).toBeNull();
    expect(cardPrecipHint('later', 'rain')).toBeNull();
    expect(cardPrecipHint('none', 'none')).toBeNull();
    expect(cardPrecipHint('unknown', 'none')).toBeNull();
  });
});
