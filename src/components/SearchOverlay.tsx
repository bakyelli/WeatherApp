import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, Clock, Mic, Plane, RefreshCw, Search, WifiOff, X } from 'lucide-react';
import type { GeoResult } from '../types';
import { useApp } from '../state/AppContext';
import { isAirport, searchPlaces } from '../services/geocoding';
import {
  CLOSE_SEARCH_EVENT,
  findSavedMatch,
  getSpeechRecognition,
  loadRecentSearches,
  matchPrefixLength,
  saveRecentSearches,
  withRecent,
  type SpeechRecognitionLike,
} from './searchUtils';

export { CLOSE_SEARCH_EVENT, findSavedMatch, getSpeechRecognition };

/** Bold the leading characters matching the query (case- and diacritic-insensitive: "izm" → **İzm**ir). */
function HighlightedName({ name, query }: { name: string; query: string }) {
  const n = matchPrefixLength(name, query);
  if (n > 0) {
    return (
      <>
        <span className="font-semibold text-white">{name.slice(0, n)}</span>
        <span className="font-medium text-white/80">{name.slice(n)}</span>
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

function subtitleOf(r: GeoResult): string {
  return [r.admin1, r.country].filter((s) => s && s !== r.name).join(', ');
}

/**
 * Size the overlay to the *visual* viewport so results are never hidden behind the on-screen
 * keyboard (iOS Safari keeps the layout viewport full-height and may pan it when an input
 * focuses). Writes styles directly — resize events are rare, no per-frame React state.
 */
function useVisualViewportBox(ref: React.RefObject<HTMLDivElement | null>, active: boolean) {
  useLayoutEffect(() => {
    const el = ref.current;
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!active || !el || !vv) return;
    let raf = 0;
    const apply = () => {
      raf = 0;
      // Only constrain when the keyboard (or zoom) actually shrinks the visual viewport.
      const shrunk = vv.height < window.innerHeight - 1;
      el.style.top = shrunk ? `${Math.max(0, vv.offsetTop)}px` : '';
      el.style.height = shrunk ? `${vv.height}px` : '';
      el.style.bottom = shrunk ? 'auto' : '';
      el.dataset.keyboard = shrunk ? 'open' : 'closed';
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(apply);
    };
    apply();
    vv.addEventListener('resize', schedule);
    vv.addEventListener('scroll', schedule);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      vv.removeEventListener('resize', schedule);
      vv.removeEventListener('scroll', schedule);
    };
  }, [ref, active]);
}

/**
 * Full-screen frosted search overlay (spec §5.2): input pinned at the top beside a 44×44 ✕,
 * 250ms debounced Open-Meteo geocoding, airport Plane icon, `Added` check for saved places,
 * recent searches (clearable) when the field is empty.
 */
export function SearchOverlay({ open, onClose, startWithVoice = false }: SearchOverlayProps) {
  const { savedLocations, openSheet } = useApp();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<GeoResult[]>([]);
  const [status, setStatus] = useState<Status>('idle');
  const [offline, setOffline] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const [listening, setListening] = useState(false);
  const [shown, setShown] = useState(false);
  const [recents, setRecents] = useState<GeoResult[]>([]);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const pendingEnterRef = useRef(false);
  const touchStartYRef = useRef<number | null>(null);
  const Speech = useMemo(() => getSpeechRecognition(), []);

  useVisualViewportBox(rootRef, open);

  const handleClose = useCallback(() => {
    recRef.current?.abort();
    onClose();
  }, [onClose]);

  // Back handler (priority 20) is registered eagerly in ListPage (unmount cleanup aborts dictation).

  // Reset + focus on open.
  useEffect(() => {
    if (!open) {
      setShown(false);
      return;
    }
    setQuery('');
    setResults([]);
    setStatus('idle');
    setRecents(loadRecentSearches());
    pendingEnterRef.current = false;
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

  // Retry automatically when the connection comes back.
  useEffect(() => {
    if (!open) return;
    const onOnline = () => setRetryKey((k) => k + 1);
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [open]);

  const openPreview = useCallback(
    (geo: GeoResult) => {
      inputRef.current?.blur();
      pendingEnterRef.current = false;
      setRecents((prev) => {
        const next = withRecent(prev, geo);
        saveRecentSearches(next);
        return next;
      });
      openSheet({ kind: 'cityPreview', geo });
    },
    [openSheet],
  );

  // Debounced geocoding.
  useEffect(() => {
    if (!open) return;
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      setStatus('idle');
      pendingEnterRef.current = false;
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
          setOffline(false);
          if (pendingEnterRef.current && r[0]) openPreview(r[0]);
          pendingEnterRef.current = false;
        })
        .catch((err: unknown) => {
          if (ctrl.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) return;
          setResults([]);
          setStatus('error');
          setOffline(typeof navigator !== 'undefined' && navigator.onLine === false);
          pendingEnterRef.current = false;
        });
    }, 250);
    return () => {
      window.clearTimeout(t);
      ctrl.abort();
    };
  }, [query, open, retryKey, openPreview]);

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
  const showRecents = q.length < 2 && recents.length > 0;

  const clearRecents = () => {
    setRecents([]);
    saveRecentSearches([]);
    inputRef.current?.focus({ preventScroll: true });
  };

  const renderRow = (r: GeoResult, opts: { recent?: boolean }) => {
    const saved = findSavedMatch(r, savedLocations);
    const airport = isAirport(r);
    const sub = subtitleOf(r);
    return (
      <button
        key={`${opts.recent ? 'r' : 's'}-${r.id}-${r.lat}-${r.lon}`}
        type="button"
        role="option"
        aria-selected={false}
        onClick={() => openPreview(r)}
        className="flex min-h-[52px] w-full items-center gap-3 border-b border-white/[0.08] px-1 py-2.5 text-left active:bg-white/[0.06]"
      >
        {opts.recent && <span className="sr-only">Recent: </span>}
        {airport ? (
          <Plane size={17} className="shrink-0 text-white/60" aria-hidden="true" />
        ) : opts.recent ? (
          <Clock size={16} className="shrink-0 text-white/45" aria-hidden="true" />
        ) : null}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[17px] leading-[1.25]">
            {opts.recent ? <span className="font-medium text-white/90">{r.name}</span> : <HighlightedName name={r.name} query={q} />}
          </span>
          {sub && (
            <span className="block truncate text-[14px] leading-[1.25] text-white/65">
              <span className="sr-only">, </span>
              {sub}
            </span>
          )}
          {airport && <span className="sr-only">, airport</span>}
        </span>
        {saved && (
          <span className="flex shrink-0 items-center gap-1 text-[13px] font-medium text-white/65">
            <Check size={15} strokeWidth={2.4} aria-hidden="true" />
            <span className="sr-only">, </span>Added
          </span>
        )}
      </button>
    );
  };

  return (
    <div
      ref={rootRef}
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
        className="mx-auto flex w-full max-w-[560px] shrink-0 items-center gap-2.5 px-4"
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
              if (e.key === 'Enter') {
                e.preventDefault();
                if (status === 'ready' && results[0]) openPreview(results[0]);
                else if (q.length >= 2) pendingEnterRef.current = true; // open the top hit once it arrives
              } else if (e.key === 'Escape') {
                e.preventDefault();
                handleClose();
              }
            }}
            placeholder={listening ? 'Listening…' : 'Search for a city or airport'}
            aria-label="Search for a city or airport"
            aria-controls="weather-search-results"
            style={{ outline: 'none' }}
            // 17px (≥16px) so iOS Safari never auto-zooms on focus.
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
        className="mx-auto mt-3 min-h-0 w-full max-w-[560px] flex-1 overflow-y-auto overscroll-contain px-4"
        style={{ paddingBottom: 'calc(var(--safe-bottom-pad) + 24px)' }}
        onTouchStart={(e) => {
          touchStartYRef.current = e.touches[0]?.clientY ?? null;
        }}
        onTouchMove={(e) => {
          // Dismiss the keyboard only after an actual scroll drag, not a tap on a row.
          const sy = touchStartYRef.current;
          const cy = e.touches[0]?.clientY;
          if (sy != null && cy != null && Math.abs(cy - sy) > 10 && document.activeElement === inputRef.current) {
            inputRef.current?.blur();
            touchStartYRef.current = null;
          }
        }}
        onTouchEnd={() => {
          touchStartYRef.current = null;
        }}
      >
        <div className="sr-only" aria-live="polite">
          {status === 'ready' ? (results.length ? `${results.length} results` : `No results for ${q}`) : ''}
        </div>
        {q.length >= 2 && status === 'loading' && results.length === 0 && (
          <div className="px-1 py-4 text-[15px] text-white/65">Searching…</div>
        )}
        {status === 'error' && (
          <div className="flex flex-col items-start gap-3 px-1 py-4 text-[15px] leading-snug text-white/75" role="alert">
            <span className="flex items-center gap-2">
              {offline && <WifiOff size={17} aria-hidden="true" className="shrink-0" />}
              {offline ? "You're offline. Search needs a connection." : 'Search is unavailable right now.'}
            </span>
            <button
              type="button"
              onClick={() => setRetryKey((k) => k + 1)}
              className="liquid-glass-pill inline-flex h-10 items-center gap-2 rounded-full px-4 text-[15px] font-semibold text-white active:scale-95"
            >
              <RefreshCw size={16} aria-hidden="true" /> Try again
            </button>
          </div>
        )}
        {status === 'ready' && results.length === 0 && (
          <div className="px-1 py-4 text-[15px] leading-snug text-white/68">
            No results for “{q}”. Check the spelling, or try a nearby city or an airport code.
          </div>
        )}
        {showRecents && (
          <div className="flex items-center justify-between px-1 pt-1 pb-1.5">
            <h2 className="text-[13px] font-semibold tracking-[0.03em] text-white/65 uppercase">Recent</h2>
            <button
              type="button"
              onClick={clearRecents}
              className="-mr-2 h-9 rounded-full px-3 text-[15px] font-medium text-white/80 active:bg-white/10"
            >
              Clear
            </button>
          </div>
        )}
        <div id="weather-search-results" role="listbox" aria-label={showRecents ? 'Recent searches' : 'Search results'}>
          {showRecents && recents.map((r) => renderRow(r, { recent: true }))}
          {q.length >= 2 && results.map((r) => renderRow(r, {}))}
        </div>
        {q.length < 2 && !showRecents && (
          <div className="px-1 py-4 text-[15px] leading-snug text-white/62">
            Enter a city, postcode or airport{Speech ? ', or tap the mic to dictate' : ''}.
          </div>
        )}
      </div>
    </div>
  );
}
