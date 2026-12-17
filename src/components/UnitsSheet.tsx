import type { UnitPreferences } from '../types';
import { useApp } from '../state/AppContext';
import { windUnitLabel } from '../utils/units';
import { Sheet } from './Sheet';
import { Section, Segmented, type SegmentOption } from './sheetUi';

const TEMP: SegmentOption<UnitPreferences['temperature']>[] = [
  { value: 'C', label: '°C', ariaLabel: 'Celsius' },
  { value: 'F', label: '°F', ariaLabel: 'Fahrenheit' },
];
const WIND: SegmentOption<UnitPreferences['wind']>[] = [
  { value: 'kmh', label: windUnitLabel('kmh') },
  { value: 'mph', label: windUnitLabel('mph') },
  { value: 'ms', label: windUnitLabel('ms') },
  { value: 'kt', label: windUnitLabel('kt'), ariaLabel: 'knots' },
  { value: 'bft', label: windUnitLabel('bft'), ariaLabel: 'Beaufort' },
];
const PRECIP: SegmentOption<UnitPreferences['precipitation']>[] = [
  { value: 'mm', label: 'mm', ariaLabel: 'millimetres' },
  { value: 'in', label: 'in', ariaLabel: 'inches' },
];
const PRESSURE: SegmentOption<UnitPreferences['pressure']>[] = [
  { value: 'hPa', label: 'hPa' },
  { value: 'mbar', label: 'mbar' },
  { value: 'inHg', label: 'inHg' },
  { value: 'mmHg', label: 'mmHg' },
];
const DISTANCE: SegmentOption<UnitPreferences['distance']>[] = [
  { value: 'km', label: 'km', ariaLabel: 'kilometres' },
  { value: 'mi', label: 'mi', ariaLabel: 'miles' },
];
const TIME: SegmentOption<UnitPreferences['timeFormat']>[] = [
  { value: '24h', label: '24-hour' },
  { value: '12h', label: '12-hour' },
  { value: 'auto', label: 'Auto' },
];

/** Units sheet (SPEC §5.4.2) — every change applies instantly (metric is stored, converted at render). */
export function UnitsSheet() {
  const { sheet, closeSheet, settings, updateSettings } = useApp();
  const open = sheet?.kind === 'units';
  const units = settings.units;
  const set = <K extends keyof UnitPreferences>(key: K, value: UnitPreferences[K]) => {
    if (units[key] === value) return;
    updateSettings({ units: { ...units, [key]: value } });
  };

  return (
    <Sheet open={open} onClose={closeSheet} title="Units">
      <Section title="Temperature">
        <div className="p-3">
          <Segmented ariaLabel="Temperature unit" value={units.temperature} options={TEMP} onChange={(v) => set('temperature', v)} />
        </div>
      </Section>
      <Section title="Wind">
        <div className="p-3">
          <Segmented ariaLabel="Wind speed unit" value={units.wind} options={WIND} onChange={(v) => set('wind', v)} />
        </div>
      </Section>
      <Section title="Precipitation">
        <div className="p-3">
          <Segmented ariaLabel="Precipitation unit" value={units.precipitation} options={PRECIP} onChange={(v) => set('precipitation', v)} />
        </div>
      </Section>
      <Section title="Pressure">
        <div className="p-3">
          <Segmented ariaLabel="Pressure unit" value={units.pressure} options={PRESSURE} onChange={(v) => set('pressure', v)} />
        </div>
      </Section>
      <Section title="Distance">
        <div className="p-3">
          <Segmented ariaLabel="Distance unit" value={units.distance} options={DISTANCE} onChange={(v) => set('distance', v)} />
        </div>
      </Section>
      <Section title="Time Format" footer="Auto follows your device's locale.">
        <div className="p-3">
          <Segmented ariaLabel="Time format" value={units.timeFormat} options={TIME} onChange={(v) => set('timeFormat', v)} />
        </div>
      </Section>
    </Sheet>
  );
}
