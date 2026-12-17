import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronRight, Eye, EyeOff, KeyRound, Loader2, MapPin, Scale } from 'lucide-react';
import type { AppLocation, ProviderMeta, ProviderSecrets, WeatherProviderId } from '../types';
import { useApp } from '../state/AppContext';
import { DEFAULT_PROVIDER, PROVIDER_CATALOG, fetchForecast, getProviderMeta } from '../services/weather';
import { formatTemp } from '../utils/units';
import { Sheet } from './Sheet';
import { GlassButton, Pill, Row, Section, Segmented, Toggle, type SegmentOption } from './sheetUi';

const GROUPS: Array<{ id: ProviderMeta['group']; title: string; footer?: string }> = [
  { id: 'free', title: 'Free Open-Meteo Models', footer: 'No key needed · CC BY 4.0 · Shorter models are auto-stitched with ECMWF IFS.' },
  { id: 'byok', title: 'Optional API-Key Providers', footer: 'Bring your own key. Keys are stored in Firestore, never in the app bundle.' },
  { id: 'proxy', title: 'Phase 2 · Proxy Providers', footer: 'Need a Cloud Function proxy (no browser CORS / custom headers).' },
];

/** Provider-specific quota / billing safety reminders (SPEC §6.2, §13.5). */
const QUOTA_TIPS: Partial<Record<WeatherProviderId, string>> = {
  google_weather:
    'Free tier ≈ 5,000–10,000 calls/month per SKU. Set a hard quota cap in Google Cloud Console and restrict the key by HTTP referrer (weather-app-bakyelli.web.app, localhost) and to the Weather API only. A full refresh uses ~13 calls.',
  owm_onecall: 'One Call 3.0 gives 1,000 free calls/day (card required). Set “Calls per day = 1,000” under Billing plans so you are never charged.',
  pirate_weather: '10,000 free calls/month. Each refresh of a city uses 1 call.',
  tomorrow_io: 'Free tier: 500 calls/day and a strict 25 calls/hour. Only the active city is fetched; the app stops at 24/hour.',
  weatherapi: '100,000 calls/month free, but the free plan is capped at a 3-day forecast (14 days on paid plans).',
};

const TEST_FALLBACK: Pick<AppLocation, 'lat' | 'lon' | 'timezone' | 'countryCode'> = {
  lat: 47.2896,
  lon: 8.6134,
  timezone: 'Europe/Zurich',
  countryCode: 'CH',
};

function statusTone(p: ProviderMeta): 'free' | 'key' | 'proxy' {
  return p.status === 'Free' ? 'free' : p.status === 'API key' ? 'key' : 'proxy';
}

function maskKey(key: string): string {
  const k = key.trim();
  if (k.length <= 6) return '••••••';
  return `${'•'.repeat(6)}${k.slice(-4)}`;
}

interface KeyCardProps {
  provider: ProviderMeta;
  secrets: ProviderSecrets;
  testLocation: Pick<AppLocation, 'lat' | 'lon' | 'timezone' | 'countryCode'>;
  tempUnit: 'C' | 'F';
  storageLabel: string;
  onSave(key: string): Promise<void>;
  onRemove(): Promise<void>;
}

function ApiKeyCard({ provider, secrets, testLocation, tempUnit, storageLabel, onSave, onRemove }: KeyCardProps) {
  const secretKey = provider.secretKey!;
  const saved = secrets[secretKey] ?? '';
  const [draft, setDraft] = useState('');
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState<'save' | 'test' | 'remove' | null>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const inputId = `key-${provider.id}`;

  useEffect(() => () => abortRef.current?.abort(), []);

  const effectiveKey = draft.trim() || saved;

  const test = async () => {
    if (!effectiveKey) return;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setBusy('test');
    setResult(null);
    try {
      const f = await fetchForecast(testLocation, provider.id, {
        detail: 'summary',
        secrets: { ...secrets, [secretKey]: effectiveKey },
        signal: ctrl.signal,
      });
      setResult({
        ok: true,
        text: `Works — ${formatTemp(f.current.tempC, tempUnit)} ${f.current.conditionLabel}, ${f.daily.length} day${f.daily.length === 1 ? '' : 's'}${f.alerts.length ? `, ${f.alerts.length} alert(s)` : ''}`,
      });
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      setResult({ ok: false, text: (err as Error)?.message || 'Request failed' });
    } finally {
      if (abortRef.current === ctrl) setBusy(null);
    }
  };

  const save = async () => {
    const key = draft.trim();
    if (!key) return;
    setBusy('save');
    setResult(null);
    try {
      await onSave(key);
      setDraft('');
    } catch (err) {
      setResult({ ok: false, text: `Couldn't save key: ${(err as Error)?.message ?? 'error'}` });
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    setBusy('remove');
    setResult(null);
    try {
      await onRemove();
    } catch (err) {
      setResult({ ok: false, text: `Couldn't remove key: ${(err as Error)?.message ?? 'error'}` });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="mx-3 mb-3 rounded-[14px] border border-white/10 bg-black/25 p-3.5">
      <div className="flex items-center gap-2 text-[14px] font-semibold text-white">
        <KeyRound size={16} aria-hidden="true" className="text-[#FFCF7A]" />
        Configure API Key
      </div>
      {saved && (
        <p className="mt-1.5 text-[13px] text-white/70 tabular-nums">
          Saved key: <span className="font-mono">{maskKey(saved)}</span>
        </p>
      )}
      <label htmlFor={inputId} className="sr-only">
        {provider.name} API key
      </label>
      <div className="mt-2.5 flex items-center gap-2 rounded-[12px] border border-white/14 bg-white/[0.06] pr-1 focus-within:border-white/35">
        <input
          id={inputId}
          type={reveal ? 'text' : 'password'}
          value={draft}
          maxLength={250}
          onChange={(e) => {
            setDraft(e.target.value);
            if (result) setResult(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void save();
          }}
          placeholder={saved ? 'Paste a new key to replace' : 'Paste your API key'}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          className="h-11 min-w-0 flex-1 bg-transparent px-3 font-mono text-[16px] text-white placeholder:font-sans placeholder:text-white/45 focus:outline-none"
        />
        <button
          type="button"
          onClick={() => setReveal((r) => !r)}
          aria-label={reveal ? 'Hide key' : 'Show key'}
          className="flex h-9 w-9 items-center justify-center rounded-full text-white/70 hover:bg-white/10"
        >
          {reveal ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
        </button>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <GlassButton variant="primary" onClick={() => void save()} disabled={!draft.trim() || busy != null} className="h-9 px-4">
          {busy === 'save' ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : null}
          Save
        </GlassButton>
        <GlassButton onClick={() => void test()} disabled={!effectiveKey || busy != null} className="h-9 px-4">
          {busy === 'test' ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : null}
          Test
        </GlassButton>
        {saved && (
          <GlassButton variant="danger" onClick={() => void remove()} disabled={busy != null} className="h-9 px-4">
            {busy === 'remove' ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : null}
            Remove
          </GlassButton>
        )}
      </div>
      <p role="status" aria-live="polite" className="min-h-0">
        {result && (
          <span className={`mt-2.5 block text-[13px] leading-snug ${result.ok ? 'text-[#7EE29A]' : 'text-[#FF8A82]'}`}>
            {result.ok ? '✓ ' : ''}
            {result.text}
          </span>
        )}
      </p>
      {QUOTA_TIPS[provider.id] && <p className="mt-2.5 text-[12px] leading-snug text-white/65">{QUOTA_TIPS[provider.id]}</p>}
      <p className="mt-1.5 text-[12px] leading-snug text-white/60">Stored in {storageLabel}.</p>
    </div>
  );
}

/** Data Source sheet (SPEC §5.4.3). */
export function DataSourceSheet() {
  const {
    sheet,
    closeSheet,
    openSheet,
    locations,
    activeLocationId,
    settings,
    updateSettings,
    secrets,
    saveSecrets,
    setProviderOverride,
    isAdmin,
    isCloudMode,
    showToast,
  } = useApp();
  const open = sheet?.kind === 'dataSource';
  const sheetLocationId = sheet?.kind === 'dataSource' ? sheet.locationId : undefined;
  const cityLocation = sheetLocationId ? locations.find((l) => l.id === sheetLocationId) : undefined;
  const compareLocation = cityLocation ?? locations.find((l) => l.id === activeLocationId) ?? locations[0];

  const [scope, setScope] = useState<'global' | 'city'>(cityLocation?.providerOverride ? 'city' : 'global');
  const [expanded, setExpanded] = useState<WeatherProviderId | null>(null);

  // Reset local UI state whenever the sheet is (re)opened for a different city.
  useEffect(() => {
    if (!open) return;
    setScope(cityLocation?.providerOverride ? 'city' : 'global');
    setExpanded(null);
  }, [open, sheetLocationId]);

  const isCity = scope === 'city' && cityLocation != null;
  const globalId = settings.defaultProvider ?? DEFAULT_PROVIDER;
  const selectedId: WeatherProviderId | null = isCity ? (cityLocation.providerOverride ?? null) : globalId;

  const storageLabel = !isCloudMode
    ? 'this device (Local Preview Mode)'
    : isAdmin
      ? 'shared app config (/appConfig/secrets)'
      : 'your private account secrets';

  const grouped = useMemo(
    () => GROUPS.map((g) => ({ ...g, items: PROVIDER_CATALOG.filter((p) => p.group === g.id) })),
    [],
  );

  const hasKey = (p: ProviderMeta) => !p.secretKey || Boolean(secrets[p.secretKey]?.trim());

  /** Cities that override the global source (shown so overrides are never forgotten). */
  const overrides = useMemo(() => locations.filter((l) => l.providerOverride != null), [locations]);
  const overrideNamesFor = (id: WeatherProviderId) => overrides.filter((l) => l.providerOverride === id).map((l) => l.name);

  const select = (p: ProviderMeta) => {
    if (isCity) {
      setProviderOverride(cityLocation.id, p.id);
    } else {
      updateSettings({ defaultProvider: p.id });
    }
  };

  const onRowClick = (p: ProviderMeta) => {
    if (!p.available) return;
    if (p.group === 'byok' && !hasKey(p)) {
      setExpanded((e) => (e === p.id ? null : p.id));
      return;
    }
    select(p);
  };

  const scopeOptions: SegmentOption<'global' | 'city'>[] | null = cityLocation
    ? [
        { value: 'global', label: 'Global' },
        { value: 'city', label: `${cityLocation.name} only` },
      ]
    : null;

  return (
    <Sheet open={open} onClose={closeSheet} title="Data Source" subtitle={isCity ? `Override for ${cityLocation.name}` : 'Default for all cities'}>
      {scopeOptions && (
        <div className="mt-1">
          <Segmented<'global' | 'city'> ariaLabel="Data source scope" value={scope} options={scopeOptions} onChange={setScope} />
          {!isCity && cityLocation?.providerOverride && (
            <p className="mt-2 px-1 text-[12px] text-white/65">
              {cityLocation.name} currently uses {getProviderMeta(cityLocation.providerOverride).name} (city override).
            </p>
          )}
        </div>
      )}

      {isCity && (
        <Section>
          <button
            type="button"
            onClick={() => setProviderOverride(cityLocation.id, null)}
            className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-white/[0.04]"
            aria-pressed={selectedId == null}
          >
            <span className="min-w-0 flex-1">
              <span className="block text-[16px] text-white">Use global default</span>
              <span className="mt-0.5 block truncate text-[13px] text-white/60">{getProviderMeta(globalId).name}</span>
            </span>
            {selectedId == null && <Check size={20} className="shrink-0 text-[#0A84FF]" strokeWidth={2.6} aria-label="Selected" />}
          </button>
        </Section>
      )}

      {!isCity && overrides.length > 0 && (
        <Section
          title="City Overrides"
          footer={`${overrides.length === 1 ? 'This city ignores' : 'These cities ignore'} the global default below. Tap a city to change it.`}
        >
          {overrides.map((l, idx) => (
            <div key={l.id} className="relative flex items-stretch">
              {idx > 0 && <span aria-hidden="true" className="absolute inset-x-4 top-0 h-px bg-white/10" />}
              <button
                type="button"
                onClick={() => openSheet({ kind: 'dataSource', locationId: l.id })}
                aria-label={`${l.name} uses ${getProviderMeta(l.providerOverride!).name}. Change`}
                className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left hover:bg-white/[0.04]"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[16px] text-white">{l.name}</span>
                  <span className="mt-0.5 block truncate text-[13px] text-white/60">{getProviderMeta(l.providerOverride!).name}</span>
                </span>
                <ChevronRight size={18} className="shrink-0 text-white/45" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setProviderOverride(l.id, null);
                  showToast(`${l.name} now uses the global default`);
                }}
                aria-label={`Reset ${l.name} to the global default`}
                className="shrink-0 px-4 text-[14px] font-semibold text-[#7FE3FF] hover:bg-white/[0.04]"
              >
                Reset
              </button>
            </div>
          ))}
        </Section>
      )}

      {grouped.map((g) => (
        <Section key={g.id} title={g.title} footer={g.footer}>
          {g.items.map((p, idx) => {
            const active = selectedId === p.id;
            const keyed = hasKey(p);
            const isExpanded = expanded === p.id;
            return (
              <div key={p.id} className="relative">
                {idx > 0 && <span aria-hidden="true" className="absolute inset-x-4 top-0 h-px bg-white/10" />}
                <div className="flex items-stretch">
                  <button
                    type="button"
                    disabled={!p.available}
                    onClick={() => onRowClick(p)}
                    aria-pressed={active}
                    aria-expanded={p.group === 'byok' && !keyed ? isExpanded : undefined}
                    className={`flex min-w-0 flex-1 items-start gap-3 px-4 py-3 text-left transition-colors ${
                      p.available ? 'hover:bg-white/[0.04]' : 'cursor-not-allowed opacity-55'
                    }`}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-[16px] leading-tight font-medium text-white">{p.name}</span>
                      </span>
                      <span className="mt-1 block text-[13px] leading-snug text-white/62">{p.note}</span>
                      <span className="mt-2 flex flex-wrap gap-1.5">
                        <Pill tone="accent">{p.horizonLabel}</Pill>
                        <Pill tone={statusTone(p)}>{p.status}</Pill>
                        {p.group === 'byok' && keyed && <Pill tone="free">Key saved</Pill>}
                        {!isCity &&
                          (() => {
                            const names = overrideNamesFor(p.id);
                            if (!names.length) return null;
                            return (
                              <Pill tone="neutral" className="max-w-full overflow-hidden">
                                <span className="truncate">{names.length === 1 ? names[0] : `${names.length} cities`}</span>
                              </Pill>
                            );
                          })()}
                      </span>
                    </span>
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center self-center">
                      {active ? (
                        <Check size={20} className="text-[#0A84FF]" strokeWidth={2.6} aria-label="Selected" />
                      ) : p.group === 'byok' && !keyed ? (
                        <ChevronRight
                          size={18}
                          className={`text-white/45 transition-transform ${isExpanded ? 'rotate-90' : ''}`}
                          aria-hidden="true"
                        />
                      ) : null}
                    </span>
                  </button>
                  {p.group === 'byok' && keyed && (
                    <button
                      type="button"
                      onClick={() => setExpanded((e) => (e === p.id ? null : p.id))}
                      aria-label={`Manage ${p.name} API key`}
                      aria-expanded={isExpanded}
                      className="flex w-11 shrink-0 items-center justify-center text-white/60 hover:text-white"
                    >
                      <KeyRound size={17} aria-hidden="true" />
                    </button>
                  )}
                </div>
                {isExpanded && p.secretKey && (
                  <ApiKeyCard
                    provider={p}
                    secrets={secrets}
                    testLocation={compareLocation ?? TEST_FALLBACK}
                    tempUnit={settings.units.temperature}
                    storageLabel={storageLabel}
                    onSave={async (key) => {
                      await saveSecrets({ [p.secretKey!]: key });
                      showToast(`${p.name} key saved`);
                      select(p);
                      setExpanded(null);
                    }}
                    onRemove={async () => {
                      await saveSecrets({ [p.secretKey!]: '' });
                      if (globalId === p.id) updateSettings({ defaultProvider: DEFAULT_PROVIDER });
                      for (const l of locations) {
                        if (l.providerOverride === p.id) setProviderOverride(l.id, null);
                      }
                      showToast(`${p.name} key removed`);
                    }}
                  />
                )}
              </div>
            );
          })}
        </Section>
      ))}

      <Section title="Location">
        <Row>
          <Toggle
            checked={settings.useMyLocation}
            onChange={(v) => updateSettings({ useMyLocation: v })}
            label={
              <span className="inline-flex items-center gap-2">
                <MapPin size={16} aria-hidden="true" className="text-white/70" /> My Location (GPS)
              </span>
            }
            description="Show your current location first in the City List."
          />
        </Row>
      </Section>

      {compareLocation && (
        <GlassButton
          className="mt-5 h-12 w-full"
          onClick={() => openSheet({ kind: 'compare', locationId: compareLocation.id })}
        >
          <Scale size={18} className="shrink-0" aria-hidden="true" />
          <span className="truncate">Compare Models for {compareLocation.name}</span>
        </GlassButton>
      )}
    </Sheet>
  );
}
