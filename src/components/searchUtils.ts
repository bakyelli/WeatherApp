/**
 * Pure helpers for the search overlay (owned by `lists`): diacritic-insensitive prefix matching
 * for result highlighting, and the recent-searches store (localStorage, max 8, clearable).
 */
import type { GeoResult, SavedLocation } from '../types';

/** Window event dispatched by CityPreviewSheet after Add/Done to close the search overlay. */
export const CLOSE_SEARCH_EVENT = 'weather:close-search';

export interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  continuous: boolean;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }> }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
export type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

/** Feature-detect Web Speech API without importing SearchOverlay eagerly. */
export function getSpeechRecognition(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: SpeechRecognitionCtor; webkitSpeechRecognition?: SpeechRecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** Find the saved location matching a geocoding result (within ~1 km, or same folded name+country). */
export function findSavedMatch(geo: GeoResult, saved: SavedLocation[]): SavedLocation | null {
  const geoFolded = foldText(geo.name);
  const geoCc = geo.countryCode.toUpperCase();
  for (const s of saved) {
    const near = Math.abs(s.lat - geo.lat) < 0.01 && Math.abs(s.lon - geo.lon) < 0.01;
    const sameName =
      foldText(s.name) === geoFolded &&
      s.countryCode.toUpperCase() === geoCc &&
      Math.abs(s.lat - geo.lat) < 0.2 &&
      Math.abs(s.lon - geo.lon) < 0.2;
    if (near || sameName) return s;
  }
  return null;
}

export const RECENT_SEARCHES_KEY = 'weather_recent_searches_v1';
export const MAX_RECENTS = 8;

/** Fold one character for matching: strip combining marks, lowercase, Turkish ı → i, ß → ss. */
function foldChar(ch: string): string {
  if (ch === 'ı') return 'i';
  if (ch === 'ß') return 'ss';
  return ch.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** Diacritic- and case-insensitive form of a string ("İzmir" → "izmir", "Zürich" → "zurich"). */
export function foldText(s: string): string {
  let out = '';
  for (const ch of s) out += foldChar(ch);
  return out;
}

/**
 * Length (in UTF-16 units of `name`) of the prefix of `name` that matches `query`
 * ignoring case and diacritics, or 0 when `name` does not start with `query`.
 */
export function matchPrefixLength(name: string, query: string): number {
  const q = foldText(query.trim());
  if (!q) return 0;
  let folded = '';
  let idx = 0;
  for (const ch of name) {
    folded += foldChar(ch);
    idx += ch.length;
    if (folded.length >= q.length) return folded.startsWith(q) ? idx : 0;
    if (!q.startsWith(folded)) return 0;
  }
  return 0;
}

function isGeo(x: unknown): x is GeoResult {
  const g = x as GeoResult;
  return (
    !!g &&
    typeof g.name === 'string' &&
    typeof g.lat === 'number' &&
    typeof g.lon === 'number' &&
    Number.isFinite(g.lat) &&
    Number.isFinite(g.lon) &&
    typeof g.timezone === 'string'
  );
}

function sameGeo(a: GeoResult, b: GeoResult): boolean {
  return Math.abs(a.lat - b.lat) < 0.01 && Math.abs(a.lon - b.lon) < 0.01 && a.featureCode === b.featureCode;
}

export function loadRecentSearches(storage: Pick<Storage, 'getItem'> | null = safeStorage()): GeoResult[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(RECENT_SEARCHES_KEY);
    const arr: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(arr)) return [];
    return arr
      .filter(isGeo)
      .slice(0, MAX_RECENTS)
      .map((g) => ({
        id: typeof g.id === 'number' ? g.id : 0,
        name: g.name,
        admin1: typeof g.admin1 === 'string' ? g.admin1 : '',
        country: typeof g.country === 'string' ? g.country : '',
        countryCode: typeof g.countryCode === 'string' ? g.countryCode : '',
        lat: g.lat,
        lon: g.lon,
        timezone: g.timezone,
        featureCode: typeof g.featureCode === 'string' ? g.featureCode : '',
      }));
  } catch {
    return [];
  }
}

/** Most-recent-first list with `geo` moved to the front (deduped), capped at MAX_RECENTS. */
export function withRecent(list: GeoResult[], geo: GeoResult): GeoResult[] {
  return [geo, ...list.filter((g) => !sameGeo(g, geo))].slice(0, MAX_RECENTS);
}

export function saveRecentSearches(list: GeoResult[], storage: Pick<Storage, 'setItem' | 'removeItem'> | null = safeStorage()): void {
  if (!storage) return;
  try {
    if (list.length === 0) storage.removeItem(RECENT_SEARCHES_KEY);
    else storage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(list.slice(0, MAX_RECENTS)));
  } catch {
    /* quota / private mode: recents are best-effort */
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/**
 * Short card wording for imminent precipitation (keeps IMG_0087's one-line condition slot).
 * Only `soon` (starts within the hour) replaces the condition; everything else keeps it.
 */
export function cardPrecipHint(kind: string, type: string): string | null {
  if (kind !== 'soon') return null;
  const word = type === 'snow' ? 'Snow' : type === 'mixed' ? 'Rain and snow' : 'Rain';
  return `${word} expected soon`;
}
