import { useEffect, useRef, useState } from 'react';
import { Check, ClipboardCopy, Cloud, HardDrive, LogOut, RefreshCw, RotateCw, Sparkles, Trash2, UserRound } from 'lucide-react';
import type { ProviderMeta } from '../types';
import { useApp } from '../state/AppContext';
import { PROVIDER_CATALOG } from '../services/weather';
import { Sheet } from './Sheet';
import { GlassButton, Row, Section } from './sheetUi';

const CATEGORIES = ['Temperature', 'Rain/Snow', 'Wind', 'Sky/Icon', 'Map', 'Other'] as const;
type Category = (typeof CATEGORIES)[number];

const round2 = (n: number) => Math.round(n * 100) / 100;

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall back below */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/** Report an Issue & App sheet (SPEC §5.4.5). */
export function ReportIssueSheet() {
  const app = useApp();
  const {
    sheet,
    closeSheet,
    pwa,
    clearWeatherCache,
    showToast,
    isCloudMode,
    userEmail,
    userPhotoUrl,
    signOut,
  } = app;
  const open = sheet?.kind === 'report';
  const [category, setCategory] = useState<Category | null>(null);
  const [note, setNote] = useState('');
  const [copied, setCopied] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const copiedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setAvatarFailed(false);
  }, [userPhotoUrl]);

  useEffect(
    () => () => {
      if (copiedTimerRef.current != null) window.clearTimeout(copiedTimerRef.current);
    },
    [],
  );

  /** Safe diagnostic JSON — contains ZERO API keys, tokens or emails. */
  const buildReport = () => {
    const active = app.locations.find((l) => l.id === app.activeLocationId) ?? null;
    const entry = active ? app.forecasts[active.id] : undefined;
    const f = entry?.forecast ?? null;
    const keyed = PROVIDER_CATALOG.filter((p: ProviderMeta) => p.secretKey && app.secrets[p.secretKey]?.trim()).map((p) => p.id);
    const nav = typeof navigator !== 'undefined' ? navigator : null;
    const standalone =
      typeof window !== 'undefined' &&
      (window.matchMedia?.('(display-mode: standalone)').matches || (nav as Navigator & { standalone?: boolean })?.standalone === true);
    return {
      report: { category: category ?? 'Unspecified', note: note.trim().slice(0, 1000), createdAt: new Date().toISOString() },
      app: {
        version: pwa.appVersion,
        buildId: pwa.buildId,
        build: pwa.buildLabel,
        versionStatus: pwa.versionStatus,
        mode: isCloudMode ? 'cloud' : 'local-preview',
        updateAvailable: pwa.updateAvailable,
        view: app.view,
        forecastMode: app.forecastMode,
      },
      device: {
        userAgent: nav?.userAgent ?? '',
        language: nav?.language ?? '',
        viewport: typeof window !== 'undefined' ? `${window.innerWidth}x${window.innerHeight}@${window.devicePixelRatio}` : '',
        standalone,
        online: nav?.onLine ?? null,
        deviceTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      },
      settings: {
        units: app.settings.units,
        defaultProvider: app.settings.defaultProvider,
        useMyLocation: app.settings.useMyLocation,
        notificationsEnabled: app.settings.notificationsEnabled,
        geoStatus: app.geo.status,
        providersWithKeys: keyed,
      },
      locations: app.locations.map((l) => ({
        name: l.name,
        countryCode: l.countryCode,
        timezone: l.timezone,
        lat: round2(l.lat),
        lon: round2(l.lon),
        provider: l.providerOverride ?? 'global',
        status: app.forecasts[l.id]?.status ?? 'idle',
      })),
      activeForecast: active
        ? {
            location: active.name,
            status: entry?.status ?? 'idle',
            error: entry?.error ?? null,
            offline: entry?.offline ?? false,
            providerId: f?.providerId ?? null,
            providerLabel: f?.providerLabel ?? null,
            fallbackNote: f?.fallbackNote ?? null,
            detailLevel: f?.detailLevel ?? null,
            fetchedAt: f ? new Date(f.fetchedAt).toISOString() : null,
            timezone: f?.timezone ?? null,
            utcOffsetSeconds: f?.utcOffsetSeconds ?? null,
            current: f
              ? {
                  observedAt: f.current.observedAt,
                  tempC: f.current.tempC,
                  feelsLikeC: f.current.feelsLikeC,
                  weatherCode: f.current.weatherCode,
                  condition: f.current.conditionLabel,
                  isDay: f.current.isDay,
                  windKmh: f.current.windSpeedKmh,
                  gustKmh: f.current.windGustKmh,
                  precipMm: f.current.precipMm,
                }
              : null,
            hourlyCount: f?.hourly.length ?? 0,
            dailyCount: f?.daily.length ?? 0,
            today: f?.daily[0]
              ? {
                  date: f.daily[0].date,
                  hiC: f.daily[0].tempMaxC,
                  loC: f.daily[0].tempMinC,
                  precipMm: f.daily[0].precipSumMm,
                  precipProb: f.daily[0].precipProbMaxPct,
                  sunrise: f.daily[0].sunrise,
                  sunset: f.daily[0].sunset,
                }
              : null,
            alerts: f?.alerts.map((a) => ({ severity: a.severity, headline: a.headline, sender: a.sender })) ?? [],
          }
        : null,
    };
  };

  const onCopy = async () => {
    const ok = await copyText(JSON.stringify(buildReport(), null, 2));
    if (ok) {
      setCopied(true);
      if (copiedTimerRef.current != null) window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = window.setTimeout(() => setCopied(false), 2200);
      showToast('Diagnostic report copied');
    } else {
      showToast("Couldn't access the clipboard");
    }
  };

  const onSignOut = async () => {
    setSigningOut(true);
    try {
      closeSheet();
      await signOut();
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <Sheet open={open} onClose={closeSheet} title="Report an Issue">
      <Section title="What looks wrong?">
        <div className="p-3">
          <div role="group" aria-label="Issue category" className="flex flex-wrap gap-2">
            {CATEGORIES.map((c) => {
              const active = category === c;
              return (
                <button
                  key={c}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setCategory(active ? null : c)}
                  className={`h-9 rounded-full px-3.5 text-[14px] font-semibold transition-colors ${
                    active ? 'bg-white text-[#1C2430]' : 'bg-white/12 text-white/88 hover:bg-white/18'
                  }`}
                >
                  {c}
                </button>
              );
            })}
          </div>
          <label htmlFor="report-note" className="sr-only">
            Optional note
          </label>
          <textarea
            id="report-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={1000}
            rows={3}
            placeholder="Optional short note (e.g. “Izmir showed 0 mm but it poured”)"
            className="mt-3 w-full resize-none rounded-[12px] border border-white/14 bg-white/[0.06] px-3 py-2.5 text-[16px] leading-snug text-white placeholder:text-white/45 focus:border-white/35 focus:outline-none"
          />
          <GlassButton className="mt-3 w-full" variant="primary" onClick={() => void onCopy()}>
            {copied ? <Check size={17} aria-hidden="true" /> : <ClipboardCopy size={17} aria-hidden="true" />}
            {copied ? 'Copied' : 'Copy diagnostic report'}
          </GlassButton>
          <p className="mt-2 text-[12px] leading-snug text-white/62">
            Includes app version, device, settings, cities and the active forecast summary. Never includes API keys,
            tokens or your email.
          </p>
        </div>
      </Section>

      <Section title="App & Updates">
        <Row className="flex items-center justify-between gap-3">
          <span className="text-[15px] text-white/75">Version</span>
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate text-[15px] font-medium text-white tabular-nums">v{pwa.appVersion}</span>
            {pwa.updateAvailable ? (
              <span className="shrink-0 rounded-full bg-emerald-500/25 px-2 py-0.5 text-[12px] font-medium text-emerald-200">
                Update available
              </span>
            ) : pwa.versionStatus === 'latest' ? (
              <span className="shrink-0 rounded-full bg-white/12 px-2 py-0.5 text-[12px] font-medium text-white/80">
                Latest
              </span>
            ) : null}
          </span>
        </Row>
        <Row className="flex items-center justify-between gap-3">
          <span className="text-[15px] text-white/75">Build</span>
          <span className="truncate text-[14px] text-white/85 tabular-nums">
            {pwa.buildLabel}
            {pwa.buildId ? ` (${pwa.buildId})` : ''}
          </span>
        </Row>
        {pwa.latestVersionLabel && pwa.updateAvailable && (
          <Row className="flex items-center justify-between gap-3">
            <span className="text-[15px] text-white/75">Available</span>
            <span className="truncate text-[14px] font-medium text-emerald-200 tabular-nums">{pwa.latestVersionLabel}</span>
          </Row>
        )}
        {pwa.checkStatus && (
          <Row>
            <p role="status" className="text-[13px] text-white/70">
              {pwa.checkStatus}
            </p>
          </Row>
        )}
        <Row className="flex flex-wrap gap-2">
          {pwa.updateAvailable ? (
            <GlassButton variant="primary" onClick={pwa.applyUpdate} disabled={pwa.updating}>
              <Sparkles size={16} aria-hidden="true" /> {pwa.updating ? 'Updating…' : 'Update now'}
            </GlassButton>
          ) : (
            <GlassButton onClick={() => void pwa.checkForUpdate()} disabled={pwa.checking || pwa.updating}>
              <RefreshCw size={16} className={pwa.checking ? 'animate-spin' : ''} aria-hidden="true" />
              {pwa.checking ? 'Checking…' : 'Check for update'}
            </GlassButton>
          )}
          <GlassButton onClick={pwa.forceRefresh} disabled={pwa.updating}>
            <RotateCw size={16} className={pwa.updating ? 'animate-spin' : ''} aria-hidden="true" />
            {pwa.updating ? 'Refreshing…' : 'Force refresh'}
          </GlassButton>
          <GlassButton
            onClick={() => {
              clearWeatherCache();
              showToast('Weather cache cleared');
            }}
          >
            <Trash2 size={16} aria-hidden="true" /> Clear weather cache
          </GlassButton>
        </Row>
      </Section>

      <Section title="Account">
        <Row className="flex items-center gap-3">
          {userPhotoUrl && !avatarFailed ? (
            <img
              src={userPhotoUrl}
              alt=""
              referrerPolicy="no-referrer"
              onError={() => setAvatarFailed(true)}
              className="h-10 w-10 shrink-0 rounded-full object-cover"
            />
          ) : (
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/14">
              <UserRound size={20} aria-hidden="true" className="text-white/80" />
            </span>
          )}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[16px] text-white">
              {isCloudMode ? (userEmail ?? 'Signed in') : 'Local Preview Mode'}
            </span>
            <span className="mt-0.5 flex items-center gap-1.5 text-[13px] text-white/62">
              {isCloudMode ? (
                <>
                  <Cloud size={13} aria-hidden="true" /> Synced via Firestore
                </>
              ) : (
                <>
                  <HardDrive size={13} aria-hidden="true" /> Saved on this device only
                </>
              )}
            </span>
          </span>
        </Row>
        {isCloudMode && (
          <Row>
            <GlassButton variant="danger" className="w-full" onClick={() => void onSignOut()} disabled={signingOut}>
              <LogOut size={16} aria-hidden="true" /> Sign out
            </GlassButton>
          </Row>
        )}
      </Section>
    </Sheet>
  );
}
