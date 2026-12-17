import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Mic, Plane, Search, X } from 'lucide-react';
import type { GeoResult, SavedLocation } from '../types';
import { useApp } from '../state/AppContext';
import { useBackHandler } from '../utils/backNavigation';
import { searchPlaces } from '../services/geocoding';

/** Window event dispatched by CityPreviewSheet after Add/Done to close the search overlay. */
export const CLOSE_SEARCH_EVENT = 'weather:close-search';

// ---- Web Speech API (feature-detected; mic is hidden when unsupported) ----
interface SpeechRecognitionLike {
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
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

export function getSpeechRecognition(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: SpeechRecognitionCtor; webkitSpeechRecognition?: SpeechRecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** Find the saved location matching a geocoding result (same place within ~1 km, or same name+country). */
export function findSavedMatch(geo: GeoResult, saved: SavedLocation[]): SavedLocation | null {
  for (const s of saved) {
    const near = Math.abs(s.lat - geo.lat) < 0.01 && Math.abs(s.lon - geo.lon) < 0.01;
    const sameName =
      s.name.toLowerCase() === geo.name.toLowerCase() &&
      s.countryCode.toUpperCase() === geo.countryCode.toUpperCase() &&
      Math.abs(s.lat - geo.lat) < 0.2 &&
      Math.abs(s.lon - geo.lon) < 0.2;
    if (near || sameName) return s;
  }
  return null;
}

/** Bold the leading characters matching the query. */
function HighlightedName({ name, query }: { name: string; query: string }) {
  const q = query.trim();
  if (q && name.toLowerCase().startsWith(q.toLowerCase())) {
    return (
      <>
        <span className="font-semibold text-white">{name.slice(0, q.length)}</span>
        <span className="font-medium text-white/80">{name.slice(q.length)}</span>
      </>
    );
  }
  return <span className="font-semibold text-white">{name}</span>;
}

export interface SearchOverlayProps {
  open: boolean;
  onClose(): void;
  /** Start dictation immediately (opened via the pill's mic button). */
  startWithVoice?: boolean;
}

type Status = 'idle' | 'loading' | 'ready' | 'error';

/**
 * Full-screen frosted search overlay (spec §5.2): input pinned at the top beside a 44×44 ✕,
 * 250ms debounced Open-Meteo geocoding, airport Plane icon, `Added` check for saved places.
 */
export function SearchOverlay({ open, onClose, startWithVoice = false }: SearchOverlayProps) {
  const { savedLocations, openSheet } = useApp();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<GeoResult[]>([]);
  const [status, setStatus] = useState<Status>('idle');
  const [listening, setListening] = useState(false);
  const [shown, setShown] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const Speech = useMemo(() => getSpeechRecognition(), []);

  const handleClose = useCallback(() => {
    recRef.current?.abort();
    onClose();
  }, [onClose]);

  useBackHandler(open, handleClose, 20);

  // Reset + focus on open.
  useEffect(() => {
    if (!open) {
      setShown(false);
      return;
    }
    setQuery('');
    setResults([]);
    setStatus('idle');
    const raf = requestAnimationFrame(() => setShown(true));
    // Focus synchronously-ish so iOS opens the keyboard within the user gesture when possible.
    inputRef.current?.focus({ preventScroll: true });
    return () => cancelAnimationFrame(raf);
  }, [open]);

  // Close when the preview sheet adds/opens a city.
  useEffect(() => {
    if (!open) return;
    const onEvt = () => handleClose();
    window.addEventListener(CLOSE_SEARCH_EVENT, onEvt);
    return () => window.removeEventListener(CLOSE_SEARCH_EVENT, onEvt);
  }, [open, handleClose]);

  // Debounced geocoding.
  useEffect(() => {
    if (!open) return;
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      setStatus('idle');
      return;
    }
    setStatus('loading');
    const ctrl = new AbortController();
    const t = window.setTimeout(() => {
      searchPlaces(q, ctrl.signal)
        .then((r) => {
          if (ctrl.signal.aborted) return;
          setResults(r);
          setStatus('ready');
        })
        .catch((err: unknown) => {
          if (ctrl.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) return;
          setResults([]);
          setStatus('error');
        });
    }, 250);
    return () => {
      window.clearTimeout(t);
      ctrl.abort();
    };
  }, [query, open]);

  const startVoice = useCallback(() => {
    if (!Speech) return;
    try {
      recRef.current?.abort();
      const rec = new Speech();
      rec.lang = navigator.language || 'en-US';
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      rec.continuous = false;
      rec.onresult = (ev) => {
        let text = '';
        for (let i = 0; i < ev.results.length; i++) text += ev.results[i][0]?.transcript ?? '';
        setQuery(text.replace(/[.?!]+$/, '').trim());
      };
      rec.onerror = () => setListening(false);
      rec.onend = () => setListening(false);
      recRef.current = rec;
      rec.start();
      setListening(true);
    } catch {
      setListening(false);
    }
  }, [Speech]);

  useEffect(() => {
    if (open && startWithVoice) startVoice();
  }, [open, startWithVoice, startVoice]);

  useEffect(() => () => recRef.current?.abort(), []);

  if (!open) return null;

  const q = query.trim();

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Search for a city or airport"
      className="fixed inset-0 z-[65] flex flex-col"
      style={{
        background: 'rgba(28, 32, 40, 0.86)',
        backdropFilter: 'blur(36px)',
        WebkitBackdropFilter: 'blur(36px)',
        opacity: shown ? 1 : 0,
        transition: 'opacity 180ms ease-out',
      }}
    >
      <div
        className="mx-auto flex w-full max-w-[560px] items-center gap-2.5 px-4"
        style={{ paddingTop: 'var(--safe-top-pad)' }}
      >
        <div className="liquid-glass-search flex h-12 min-w-0 flex-1 items-center gap-2 rounded-full pl-4 pr-1.5">
          <Search size={19} className="shrink-0 text-white/80" aria-hidden="true" />
          <input
            ref={inputRef}
            type="search"
            inputMode="search"
            enterKeyHint="search"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="words"
            spellCheck={false}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && results[0]) {
                e.preventDefault();
                (e.target as HTMLInputElement).blur();
                openSheet({ kind: 'cityPreview', geo: results[0] });
              } else if (e.key === 'Escape') {
                e.preventDefault();
                handleClose();
              }
            }}
            placeholder={listening ? 'Listening…' : 'Search for a city or airport'}
            aria-label="Search for a city or airport"
            aria-controls="weather-search-results"
            style={{ outline: 'none' }}
            className="h-full min-w-0 flex-1 bg-transparent text-[17px] text-white outline-none placeholder:text-white/[0.52] [&::-webkit-search-cancel-button]:hidden"
          />
          {query ? (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white/70 active:bg-white/10"
            >
              <span className="flex h-[18px] w-[18px] items-center justify-center rounded-full bg-white/35">
                <X size={12} strokeWidth={3} className="text-[#262A38]" aria-hidden="true" />
              </span>
            </button>
          ) : Speech ? (
            <button
              type="button"
              aria-label={listening ? 'Stop dictation' : 'Search by voice'}
              aria-pressed={listening}
              onClick={() => (listening ? recRef.current?.stop() : startVoice())}
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white ${
                listening ? 'bg-white/20' : 'active:bg-white/10'
              }`}
            >
              <Mic size={19} aria-hidden="true" className={listening ? 'animate-pulse' : ''} />
            </button>
          ) : null}
        </div>
        <button
          type="button"
          aria-label="Cancel search"
          onClick={handleClose}
          className="liquid-glass-pill flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white active:scale-95"
        >
          <X size={20} aria-hidden="true" />
        </button>
      </div>

      <div
        id="weather-search-results"
        role="listbox"
        aria-label="Search results"
        className="mx-auto mt-3 w-full max-w-[560px] flex-1 overflow-y-auto overscroll-contain px-4"
        style={{ paddingBottom: 'calc(var(--safe-bottom-pad) + 24px)' }}
      >
        {q.length >= 2 && status === 'loading' && results.length === 0 && (
          <div className="px-1 py-4 text-[15px] text-white/55" aria-live="polite">
            Searching…
          </div>
        )}
        {status === 'error' && (
          <div className="px-1 py-4 text-[15px] text-white/60" aria-live="polite">
            Search is unavailable right now. Check your connection and try again.
          </div>
        )}
        {status === 'ready' && results.length === 0 && (
          <div className="px-1 py-4 text-[15px] text-white/60" aria-live="polite">
            No results for “{q}”.
          </div>
        )}
        {q.length < 2 && (
          <div className="px-1 py-4 text-[15px] leading-snug text-white/50">
            Enter a city, postcode or airport{Speech ? ', or tap the mic to dictate' : ''}.
          </div>
        )}
        {results.map((r) => {
          const saved = findSavedMatch(r, savedLocations);
          const isAirport = r.featureCode === 'AIRP';
          const sub = [r.admin1, r.country].filter((s) => s && s !== r.name).join(', ');
          return (
            <button
              key={`${r.id}-${r.lat}-${r.lon}`}
              type="button"
              role="option"
              aria-selected={false}
              aria-label={`${r.name}${sub ? `, ${sub}` : ''}${isAirport ? ', airport' : ''}${saved ? ', added' : ''}`}
              onClick={() => {
                inputRef.current?.blur();
                openSheet({ kind: 'cityPreview', geo: r });
              }}
              className="flex min-h-[52px] w-full items-center gap-3 border-b border-white/[0.08] px-1 py-2.5 text-left active:bg-white/[0.06]"
            >
              {isAirport && <Plane size={17} className="shrink-0 text-white/60" aria-hidden="true" />}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[17px] leading-[1.25]">
                  <HighlightedName name={r.name} query={q} />
                </span>
                {sub && <span className="block truncate text-[14px] leading-[1.25] text-white/55">{sub}</span>}
              </span>
              {saved && (
                <span className="flex shrink-0 items-center gap-1 text-[13px] font-medium text-white/55">
                  <Check size={15} strokeWidth={2.4} aria-hidden="true" />
                  Added
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
