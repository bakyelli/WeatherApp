// Deterministic model stitching on raw Open-Meteo series (SPEC §7.3). Pure functions.
// All merges align by `time` / `date` strings (never by array index across responses).

export type RawValue = number | string | null;

export interface RawBlock {
  time: string[];
  values: Record<string, RawValue[]>;
}

/** One model's data for one location, with model key suffixes already removed. */
export interface RawModelData {
  latitude: number;
  longitude: number;
  timezone: string;
  utcOffsetSeconds: number;
  current: Record<string, RawValue> | null;
  hourly: RawBlock | null;
  daily: RawBlock | null;
}

export interface StitchResult {
  data: RawModelData;
  fallbackNote: string | null;
}

export const NOTE_SUPPLEMENTED = 'Supplemented with ECMWF IFS';
export const NOTE_OUTSIDE_ICON_EU = 'Outside ICON-EU area · Using ECMWF IFS';

const isNum = (v: RawValue | undefined): v is number => typeof v === 'number' && Number.isFinite(v);

function indexByTime(block: RawBlock | null): Map<string, number> {
  const m = new Map<string, number>();
  block?.time.forEach((t, i) => m.set(t, i));
  return m;
}

function cloneBlock(block: RawBlock | null): RawBlock | null {
  if (!block) return null;
  const values: Record<string, RawValue[]> = {};
  for (const k of Object.keys(block.values)) values[k] = block.values[k].slice();
  return { time: block.time.slice(), values };
}

function cloneData(d: RawModelData): RawModelData {
  return { ...d, current: d.current ? { ...d.current } : null, hourly: cloneBlock(d.hourly), daily: cloneBlock(d.daily) };
}

/** Copies row `si` of `src` into row `di` of `dst` for every variable in either block. */
function copyRow(dst: RawBlock, di: number, src: RawBlock, si: number) {
  for (const k of Object.keys(src.values)) {
    if (!dst.values[k]) dst.values[k] = new Array(dst.time.length).fill(null);
    dst.values[k][di] = src.values[k][si] ?? null;
  }
}

/** Fills null cells of row `di` in `dst` from row `si` of `src`. */
function fillRowNulls(dst: RawBlock, di: number, src: RawBlock, si: number): boolean {
  let filled = false;
  for (const k of Object.keys(src.values)) {
    if (!dst.values[k]) dst.values[k] = new Array(dst.time.length).fill(null);
    if (dst.values[k][di] == null && src.values[k][si] != null) {
      dst.values[k][di] = src.values[k][si];
      filled = true;
    }
  }
  return filled;
}

function fillBlockNulls(dst: RawBlock | null, src: RawBlock | null, vars: string[]): boolean {
  if (!dst || !src) return false;
  const srcIdx = indexByTime(src);
  let filled = false;
  for (const v of vars) {
    const sv = src.values[v];
    if (!sv) continue;
    if (!dst.values[v]) dst.values[v] = new Array(dst.time.length).fill(null);
    const dv = dst.values[v];
    dst.time.forEach((t, i) => {
      if (dv[i] != null) return;
      const si = srcIdx.get(t);
      if (si != null && sv[si] != null) {
        dv[i] = sv[si];
        filled = true;
      }
    });
  }
  return filled;
}

/**
 * Fills null values of the listed hourly/daily variables in `primary` from `fallback`
 * (e.g. ECMWF IFS null UV from best_match, or AIFS gaps from IFS).
 */
export function supplementNulls(
  primary: RawModelData,
  fallback: RawModelData,
  hourlyVars: string[],
  dailyVars: string[],
): { data: RawModelData; filled: boolean } {
  const data = cloneData(primary);
  const a = fillBlockNulls(data.hourly, fallback.hourly, hourlyVars);
  const b = fillBlockNulls(data.daily, fallback.daily, dailyVars);
  if (data.current && fallback.current) {
    for (const v of hourlyVars) {
      if (data.current[v] == null && fallback.current[v] != null) data.current[v] = fallback.current[v];
    }
  }
  return { data, filled: a || b };
}

function hasAnyTemp(d: RawModelData): boolean {
  const t = d.hourly?.values.temperature_2m ?? d.daily?.values.temperature_2m_max ?? [];
  return t.some(isNum);
}

/**
 * Shorter-horizon / regional model (`icon_seamless`, `meteoswiss`, `ukmo_seamless`): keep the
 * primary wherever `temperature_2m` is non-null, fill trailing gaps from ECMWF IFS.
 * `todayDate` (YYYY-MM-DD) makes the "Days X–10" note relative to today (past_days rows skipped).
 */
export function stitchShorterModel(
  primary: RawModelData,
  fallback: RawModelData,
  opts: { modelLabel: string; todayDate?: string; totalDays?: number },
): StitchResult {
  if (!hasAnyTemp(primary)) {
    return { data: cloneData(fallback), fallbackNote: `Outside ${opts.modelLabel} area · Using ECMWF IFS` };
  }
  const data = cloneData(fallback);
  const fallbackHourDates = new Set<string>();
  if (data.hourly && primary.hourly) {
    const pIdx = indexByTime(primary.hourly);
    const pTemp = primary.hourly.values.temperature_2m ?? [];
    data.hourly.time.forEach((t, i) => {
      const pi = pIdx.get(t);
      if (pi != null && isNum(pTemp[pi])) {
        // primary row wins; any individual null variable is filled from the fallback
        const fbRow: RawBlock = { time: [t], values: {} };
        for (const k of Object.keys(data.hourly!.values)) fbRow.values[k] = [data.hourly!.values[k][i]];
        copyRow(data.hourly!, i, primary.hourly!, pi);
        fillRowNulls(data.hourly!, i, fbRow, 0);
      } else {
        fallbackHourDates.add(t.slice(0, 10));
      }
    });
  } else if (primary.hourly && !data.hourly) {
    data.hourly = cloneBlock(primary.hourly);
  }
  let firstFallbackDay: number | null = null;
  let dayCounter = 0;
  if (data.daily && primary.daily) {
    const pIdx = indexByTime(primary.daily);
    const pMax = primary.daily.values.temperature_2m_max ?? [];
    data.daily.time.forEach((date, i) => {
      const counted = !opts.todayDate || date >= opts.todayDate;
      if (counted) dayCounter++;
      const pi = pIdx.get(date);
      const usable = pi != null && isNum(pMax[pi]) && !fallbackHourDates.has(date);
      if (usable) {
        const fbRow: RawBlock = { time: [date], values: {} };
        for (const k of Object.keys(data.daily!.values)) fbRow.values[k] = [data.daily!.values[k][i]];
        copyRow(data.daily!, i, primary.daily!, pi!);
        fillRowNulls(data.daily!, i, fbRow, 0);
      } else if (counted && firstFallbackDay == null) {
        firstFallbackDay = dayCounter;
      }
    });
  }
  if (primary.current && isNum(primary.current.temperature_2m)) data.current = { ...primary.current };
  const total = opts.totalDays ?? dayCounter;
  let note: string | null = null;
  if (firstFallbackDay != null) {
    note = firstFallbackDay >= total ? `Day ${total} from ECMWF IFS` : `Days ${firstFallbackDay}–${total} from ECMWF IFS`;
  }
  return { data, fallbackNote: note };
}

function sumOrNull(vals: RawValue[]): number | null {
  const nums = vals.filter(isNum);
  return nums.length ? Math.round(nums.reduce((a, b) => a + b, 0) * 100) / 100 : null;
}

/**
 * `hybrid_tr_eu`: ICON-EU for 0 ≤ offsetHours ≤ 48 from the current local hour (where non-null),
 * ECMWF IFS elsewhere. Daily rows touched by ICON hours get temps/precip/wind re-aggregated from
 * the stitched hourly so the 10-day card agrees with the hourly strip.
 */
export function stitchHybrid(icon: RawModelData, ecmwf: RawModelData, nowIso: string): StitchResult {
  if (!hasAnyTemp(icon)) return { data: cloneData(ecmwf), fallbackNote: NOTE_OUTSIDE_ICON_EU };
  const data = cloneData(ecmwf);
  const touched = new Set<string>();
  if (data.hourly && icon.hourly) {
    const iIdx = indexByTime(icon.hourly);
    const iTemp = icon.hourly.values.temperature_2m ?? [];
    const nowHour = `${nowIso.slice(0, 13)}:00`;
    let nowIdx = data.hourly.time.findIndex((t) => t >= nowHour);
    if (nowIdx < 0) nowIdx = data.hourly.time.length;
    data.hourly.time.forEach((t, i) => {
      const offset = i - nowIdx;
      if (offset < 0 || offset > 48) return;
      const ii = iIdx.get(t);
      if (ii == null || !isNum(iTemp[ii])) return;
      const fbRow: RawBlock = { time: [t], values: {} };
      for (const k of Object.keys(data.hourly!.values)) fbRow.values[k] = [data.hourly!.values[k][i]];
      copyRow(data.hourly!, i, icon.hourly!, ii);
      fillRowNulls(data.hourly!, i, fbRow, 0);
      touched.add(t.slice(0, 10));
    });
    if (data.daily && touched.size) {
      const hv = data.hourly.values;
      data.daily.time.forEach((date, di) => {
        if (!touched.has(date)) return;
        const rows: number[] = [];
        data.hourly!.time.forEach((t, i) => t.startsWith(date) && rows.push(i));
        if (rows.length < 24) return;
        const pick = (k: string) => rows.map((i) => (hv[k] ? hv[k][i] : null));
        const set = (k: string, v: number | null) => {
          if (v == null) return;
          if (!data.daily!.values[k]) data.daily!.values[k] = new Array(data.daily!.time.length).fill(null);
          data.daily!.values[k][di] = v;
        };
        const temps = pick('temperature_2m').filter(isNum);
        if (temps.length) {
          set('temperature_2m_max', Math.max(...temps));
          set('temperature_2m_min', Math.min(...temps));
        }
        set('precipitation_sum', sumOrNull(pick('precipitation')));
        const rain = sumOrNull([...pick('rain'), ...pick('showers')]);
        set('rain_sum', rain);
        set('snowfall_sum', sumOrNull(pick('snowfall')));
        const probs = pick('precipitation_probability').filter(isNum);
        if (probs.length) set('precipitation_probability_max', Math.max(...probs));
        const ws = pick('wind_speed_10m').filter(isNum);
        if (ws.length) set('wind_speed_10m_max', Math.max(...ws));
        const wg = pick('wind_gusts_10m').filter(isNum);
        if (wg.length) set('wind_gusts_10m_max', Math.max(...wg));
      });
    }
  }
  if (icon.current && isNum(icon.current.temperature_2m)) data.current = { ...icon.current };
  return { data, fallbackNote: null };
}

/** `ecmwf_aifs`: fill null precip probability / visibility / gusts / UV from ECMWF IFS. */
export function supplementAifs(aifs: RawModelData, ecmwf: RawModelData): StitchResult {
  const { data, filled } = supplementNulls(
    aifs,
    ecmwf,
    ['precipitation_probability', 'visibility', 'wind_gusts_10m', 'uv_index'],
    ['precipitation_probability_max', 'wind_gusts_10m_max', 'uv_index_max'],
  );
  return { data, fallbackNote: filled ? NOTE_SUPPLEMENTED : null };
}
