import { BellRing, Info } from 'lucide-react';
import { useApp } from '../state/AppContext';
import { Sheet } from './Sheet';
import { Row, Section, Toggle } from './sheetUi';

/** Notifications sheet (SPEC §5.4.4) — Phase 1: honest in-app-only alerts. */
export function NotificationsSheet() {
  const { sheet, closeSheet, settings, updateSettings } = useApp();
  const open = sheet?.kind === 'notifications';

  return (
    <Sheet open={open} onClose={closeSheet} title="Notifications">
      <div className="mt-1 flex gap-3 rounded-[16px] border border-[#00C0E8]/25 bg-[#00C0E8]/12 p-4">
        <Info size={20} className="mt-0.5 shrink-0 text-[#7FE3FF]" aria-hidden="true" />
        <div className="text-[14px] leading-snug text-white/90">
          <p>
            In-app severe weather banners are active. Background push alerts require the optional Firebase Cloud
            Functions Web Push setup (and Add to Home Screen on iPhone/iPad).
          </p>
          <p className="mt-2 text-white/70">
            Official warnings come from NWS for US locations and from key-based providers (Google Weather,
            OpenWeatherMap, Pirate Weather, WeatherAPI.com). European &amp; Turkish warning banners require a
            key-based provider like Google Weather / OWM or the Phase 2 proxy. Warnings are never invented.
          </p>
        </div>
      </div>

      <Section title="In-App Alerts">
        <Row>
          <Toggle
            checked={settings.notificationsEnabled}
            onChange={(v) => updateSettings({ notificationsEnabled: v })}
            label="Severe weather banners"
            description="Show the warning banner on a city and the warning line + badge on its City List card (silent)."
          />
        </Row>
      </Section>

      <Section title="Push Notifications" footer="Available after the optional Phase 2 Cloud Functions setup.">
        <Row className="flex items-center gap-3 opacity-60">
          <BellRing size={18} className="shrink-0 text-white/70" aria-hidden="true" />
          <span className="flex-1 text-[15px] text-white/80">Severe Weather &amp; Daily Summary</span>
          <span className="text-[13px] font-semibold text-white/60">Not configured</span>
        </Row>
      </Section>
    </Sheet>
  );
}
