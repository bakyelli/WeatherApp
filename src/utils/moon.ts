// Pure, dependency-free lunar ephemeris: phase, illumination, next full/new moon and
// moonrise/moonset for a city-local calendar day.
// Position: truncated Meeus "Astronomical Algorithms" ch. 47 (largest terms, ~0.01°).
// Phases: Meeus ch. 49 incl. periodic + planetary corrections (≈ 1 min vs USNO).
// All local-time math goes through Intl with the city's IANA zone — never host getters.

export type MoonPhaseName =
  | 'New Moon' | 'Waxing Crescent' | 'First Quarter' | 'Waxing Gibbous'
  | 'Full Moon' | 'Waning Gibbous' | 'Last Quarter' | 'Waning Crescent';

export interface MoonInfo {
  phase: number;
  phaseName: MoonPhaseName;
  illuminationPct: number;
  waxing: boolean;
  nextFullMoon: number;
  nextNewMoon: number;
  nextFullMoonDate: string;
  nextNewMoonDate: string;
  moonrise: string | null;
  moonset: string | null;
  alwaysUp: boolean;
  alwaysDown: boolean;
}

const RAD = Math.PI / 180;
const DAY_MS = 86_400_000;
const sin = (deg: number) => Math.sin(deg * RAD);
const cos = (deg: number) => Math.cos(deg * RAD);
const norm360 = (deg: number) => ((deg % 360) + 360) % 360;

/** Approximate ΔT = TT − UT in seconds (Espenak–Meeus polynomial, 2005–2050). */
function deltaTSec(ms: number): number {
  const t = ms / (365.25 * DAY_MS) + 1970 - 2000;
  return 62.92 + 0.32217 * t + 0.005589 * t * t;
}
const jdUT = (ms: number) => ms / DAY_MS + 2440587.5;
/** Julian centuries (TT) since J2000.0. */
const centuriesTT = (ms: number) => (jdUT(ms) + deltaTSec(ms) / 86400 - 2451545) / 36525;

// Meeus table 47.A: D, M, M', F, Σl (1e-6°), Σr (1e-3 km)
const LR: ReadonlyArray<readonly [number, number, number, number, number, number]> = [
  [0, 0, 1, 0, 6288774, -20905355], [2, 0, -1, 0, 1274027, -3699111], [2, 0, 0, 0, 658314, -2955968],
  [0, 0, 2, 0, 213618, -569925], [0, 1, 0, 0, -185116, 48888], [0, 0, 0, 2, -114332, -3149],
  [2, 0, -2, 0, 58793, 246158], [2, -1, -1, 0, 57066, -152138], [2, 0, 1, 0, 53322, -170733],
  [2, -1, 0, 0, 45758, -204586], [0, 1, -1, 0, -40923, -129620], [1, 0, 0, 0, -34720, 108743],
  [0, 1, 1, 0, -30383, 104755], [2, 0, 0, -2, 15327, 10321], [0, 0, 1, 2, -12528, 0],
  [0, 0, 1, -2, 10980, 79661], [4, 0, -1, 0, 10675, -34782], [0, 0, 3, 0, 10034, -23210],
  [4, 0, -2, 0, 8548, -21636], [2, 1, -1, 0, -7888, 24208], [2, 1, 0, 0, -6766, 30824],
  [1, 0, -1, 0, -5163, -8379], [1, 1, 0, 0, 4987, -16675], [2, -1, 1, 0, 4036, -12831],
  [2, 0, 2, 0, 3994, -10445], [4, 0, 0, 0, 3861, -11650], [2, 0, -3, 0, 3665, 14403],
  [0, 1, -2, 0, -2689, -7003], [2, 0, -1, 2, -2602, 0], [2, -1, -2, 0, 2390, 10056],
  [1, 0, 1, 0, -2348, 6322], [2, -2, 0, 0, 2236, -9884],
];
// Meeus table 47.B: D, M, M', F, Σb (1e-6°)
const B: ReadonlyArray<readonly [number, number, number, number, number]> = [
  [0, 0, 0, 1, 5128122], [0, 0, 1, 1, 280602], [0, 0, 1, -1, 277693], [2, 0, 0, -1, 173237],
  [2, 0, -1, 1, 55413], [2, 0, -1, -1, 46271], [2, 0, 0, 1, 32573], [0, 0, 2, 1, 17198],
  [2, 0, 1, -1, 9266], [0, 0, 2, -1, 8822], [2, -1, 0, -1, 8216], [2, 0, -2, -1, 4324],
  [2, 0, 1, 1, 4200], [2, 1, 0, -1, -3359], [2, -1, -1, 1, 2463], [2, -1, 0, 1, 2211],
  [2, -1, -1, -1, 2065], [0, 1, -1, -1, -1870], [4, 0, -1, -1, 1828], [0, 1, 0, 1, -1794],
];

interface Ecliptic { lon: number; lat: number; distKm: number; sunLon: number; sunDistKm: number; T: number }

function ecliptic(ms: number): Ecliptic {
  const T = centuriesTT(ms);
  const Lp = 218.3164477 + 481267.88123421 * T - 0.0015786 * T * T;
  const D = 297.8501921 + 445267.1114034 * T - 0.0018819 * T * T;
  const M = 357.5291092 + 35999.0502909 * T - 0.0001536 * T * T;
  const Mp = 134.9633964 + 477198.8675055 * T + 0.0087414 * T * T;
  const F = 93.272095 + 483202.0175233 * T - 0.0036539 * T * T;
  const E = 1 - 0.002516 * T - 0.0000074 * T * T;
  const A1 = 119.75 + 131.849 * T, A2 = 53.09 + 479264.29 * T, A3 = 313.45 + 481266.484 * T;
  let sl = 3958 * sin(A1) + 1962 * sin(Lp - F) + 318 * sin(A2);
  let sr = 0;
  for (const [d, m, mp, f, l, r] of LR) {
    const arg = d * D + m * M + mp * Mp + f * F;
    const e = m === 0 ? 1 : Math.abs(m) === 1 ? E : E * E;
    sl += l * e * sin(arg);
    sr += r * e * cos(arg);
  }
  let sb = -2235 * sin(Lp) + 382 * sin(A3) + 175 * sin(A1 - F) + 175 * sin(A1 + F) + 127 * sin(Lp - Mp) - 115 * sin(Lp + Mp);
  for (const [d, m, mp, f, b] of B) {
    const e = m === 0 ? 1 : Math.abs(m) === 1 ? E : E * E;
    sb += b * e * sin(d * D + m * M + mp * Mp + f * F);
  }
  // Sun (Meeus ch. 25, low precision).
  const C = (1.914602 - 0.004817 * T) * sin(M) + 0.019993 * sin(2 * M) + 0.000289 * sin(3 * M);
  const e0 = 0.016708634 - 0.000042037 * T;
  const nu = M + C;
  const sunDistKm = (1.000001018 * (1 - e0 * e0)) / (1 + e0 * cos(nu)) * 149_597_870.7;
  return { lon: norm360(Lp + sl / 1e6), lat: sb / 1e6, distKm: 385000.56 + sr / 1000, sunLon: norm360(280.46646 + 36000.76983 * T + C), sunDistKm, T };
}

/** Illuminated fraction 0..1 and phase 0..1 (elongation / 360) at `ms`. */
function phaseAt(ms: number): { phase: number; fraction: number; ecl: Ecliptic } {
  const ecl = ecliptic(ms);
  const psi = Math.acos(cos(ecl.lat) * cos(ecl.lon - ecl.sunLon)); // geocentric elongation (rad)
  const i = Math.atan2(ecl.sunDistKm * Math.sin(psi), ecl.distKm - ecl.sunDistKm * Math.cos(psi));
  return { phase: norm360(ecl.lon - ecl.sunLon) / 360, fraction: (1 + Math.cos(i)) / 2, ecl };
}

/** Illuminated fraction of the lunar disc (0..1). */
export function lunarIllumination(nowMs: number): number {
  return phaseAt(nowMs).fraction;
}

/** Principal phase names apply within ±6.1° of elongation (≈ ±12 h of the exact instant). */
export function moonPhaseName(phase: number): MoonPhaseName {
  const deg = norm360(phase * 360);
  const near = (target: number) => Math.abs(((deg - target + 540) % 360) - 180) < 6.1;
  if (near(0)) return 'New Moon';
  if (near(90)) return 'First Quarter';
  if (near(180)) return 'Full Moon';
  if (near(270)) return 'Last Quarter';
  if (deg < 90) return 'Waxing Crescent';
  if (deg < 180) return 'Waxing Gibbous';
  return deg < 270 ? 'Waning Gibbous' : 'Waning Crescent';
}

// Meeus ch. 49 periodic terms common to new & full moon (after the first 15).
const PHASE_TAIL: ReadonlyArray<readonly [number, number, number, number]> = [
  // coeff, M', M, F  (Ω handled separately)
  [-0.00007, 1, 2, 0], [0.00004, 2, 0, -2], [0.00004, 0, 3, 0], [0.00003, 1, 1, -2], [0.00003, 2, 0, 2],
  [-0.00003, 1, 1, 2], [0.00003, 1, -1, 2], [-0.00002, 1, -1, -2], [-0.00002, 3, 1, 0], [0.00002, 4, 0, 0],
];
const PLANETARY: ReadonlyArray<readonly [number, number, number]> = [
  [299.77, 0.107408, 325], [251.88, 0.016321, 165], [251.83, 26.651886, 164], [349.42, 36.412478, 126],
  [84.66, 18.206239, 110], [141.74, 53.303771, 62], [207.14, 2.453732, 60], [154.84, 7.30686, 56],
  [34.52, 27.261239, 47], [207.19, 0.121824, 42], [291.34, 1.844379, 40], [161.72, 24.198154, 37],
  [239.56, 25.513099, 35], [331.55, 3.592518, 23],
];

/** Epoch ms of the lunation `k` (integer = new moon, +0.5 = full moon). */
function phaseInstant(k: number): number {
  const full = Math.abs(k - Math.floor(k) - 0.5) < 1e-6;
  const T = k / 1236.85, T2 = T * T;
  let jde = 2451550.09766 + 29.530588861 * k + 0.00015437 * T2 - 0.00000015 * T2 * T + 0.00000000073 * T2 * T2;
  const M = 2.5534 + 29.1053567 * k - 0.0000014 * T2;
  const Mp = 201.5643 + 385.81693528 * k + 0.0107582 * T2 + 0.00001238 * T2 * T;
  const F = 160.7108 + 390.67050284 * k - 0.0016118 * T2 - 0.00000227 * T2 * T;
  const Om = 124.7746 - 1.56375588 * k + 0.0020672 * T2;
  const E = 1 - 0.002516 * T - 0.0000074 * T2;
  const c = full
    ? [-0.40614, 0.17302, 0.01614, 0.01043, 0.00734, -0.00515, 0.00209]
    : [-0.4072, 0.17241, 0.01608, 0.01039, 0.00739, -0.00514, 0.00208];
  jde += c[0] * sin(Mp) + c[1] * E * sin(M) + c[2] * sin(2 * Mp) + c[3] * sin(2 * F) + c[4] * E * sin(Mp - M) +
    c[5] * E * sin(Mp + M) + c[6] * E * E * sin(2 * M) - 0.00111 * sin(Mp - 2 * F) - 0.00057 * sin(Mp + 2 * F) +
    0.00056 * E * sin(2 * Mp + M) - 0.00042 * sin(3 * Mp) + 0.00042 * E * sin(M + 2 * F) +
    0.00038 * E * sin(M - 2 * F) - 0.00024 * E * sin(2 * Mp - M) - 0.00017 * sin(Om);
  for (const [co, a, b, f] of PHASE_TAIL) jde += co * sin(a * Mp + b * M + f * F);
  for (const [a0, a1, co] of PLANETARY) jde += (co / 1e6) * sin(a0 + a1 * k + (a0 === 299.77 ? -0.009173 * T2 : 0));
  const ttMs = (jde - 2440587.5) * DAY_MS;
  return ttMs - deltaTSec(ttMs) * 1000;
}

/** Next exact new (`offset` 0) or full (`offset` 0.5) moon strictly after `nowMs`. */
function nextPhase(nowMs: number, offset: 0 | 0.5): number {
  const kApprox = (jdUT(nowMs) - 2451550.09766) / 29.530588861;
  let k = Math.floor(kApprox) - 1 + offset;
  let t = phaseInstant(k);
  while (t <= nowMs) t = phaseInstant(++k);
  return t;
}

// ---- Time-zone helpers (Intl only) ----
const fmtCache = new Map<string, Intl.DateTimeFormat>();
function parts(ms: number, tz: string): [number, number, number, number, number, number] {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    fmtCache.set(tz, f);
  }
  const o: Record<string, number> = {};
  for (const p of f.formatToParts(ms)) if (p.type !== 'literal') o[p.type] = Number(p.value);
  return [o.year, o.month, o.day, o.hour % 24, o.minute, o.second];
}
const pad = (n: number) => String(n).padStart(2, '0');
const localDate = (ms: number, tz: string) => { const [y, m, d] = parts(ms, tz); return `${y}-${pad(m)}-${pad(d)}`; };
const localIso = (ms: number, tz: string) => { const [y, m, d, h, mi] = parts(ms, tz); return `${y}-${pad(m)}-${pad(d)}T${pad(h)}:${pad(mi)}`; };
const offsetMs = (ms: number, tz: string) => { const [y, m, d, h, mi, s] = parts(ms, tz); return Date.UTC(y, m - 1, d, h, mi, s) - Math.floor(ms / 1000) * 1000; };
/** Epoch ms of local midnight starting the given local Y-M-D (day may overflow). */
function localMidnight(y: number, m: number, d: number, tz: string): number {
  const utc = Date.UTC(y, m - 1, d);
  let t = utc - offsetMs(utc, tz);
  t = utc - offsetMs(t, tz);
  return t;
}

/** Geocentric altitude (deg) of the moon minus its standard rise/set altitude h0. */
function altitudeAboveH0(ms: number, lat: number, lon: number): number {
  const { lon: L, lat: b, distKm, T } = ecliptic(ms);
  const eps = 23.439291 - 0.0130042 * T;
  const ra = Math.atan2(sin(L) * cos(eps) - Math.tan(b * RAD) * sin(eps), cos(L)) / RAD;
  const dec = Math.asin(sin(b) * cos(eps) + cos(b) * sin(eps) * sin(L)) / RAD;
  const d = jdUT(ms) - 2451545;
  const gmst = 280.46061837 + 360.98564736629 * d + 0.000387933 * (d / 36525) ** 2;
  const H = gmst + lon - ra;
  const alt = Math.asin(sin(lat) * sin(dec) + cos(lat) * cos(dec) * cos(H)) / RAD;
  const parallax = Math.asin(6378.14 / distKm) / RAD;
  return alt - (0.7275 * parallax - 0.5667); // h0 ≈ +0.13° (parallax − refraction − semidiameter)
}

export function moonInfo(nowMs: number, lat: number, lon: number, tz: string): MoonInfo {
  const { phase, fraction } = phaseAt(nowMs);
  const nextFullMoon = nextPhase(nowMs, 0.5);
  const nextNewMoon = nextPhase(nowMs, 0);

  const [y, m, d] = parts(nowMs, tz);
  const start = localMidnight(y, m, d, tz);
  const end = localMidnight(y, m, d + 1, tz);
  const step = 10 * 60_000;
  let rise: number | null = null, set: number | null = null, anyUp = false, anyDown = false;
  let t0 = start, a0 = altitudeAboveH0(t0, lat, lon);
  while (t0 < end) {
    const t1 = Math.min(t0 + step, end);
    const a1 = altitudeAboveH0(t1, lat, lon);
    if (a0 > 0) anyUp = true; else anyDown = true;
    if ((a0 <= 0) !== (a1 <= 0)) {
      const tc = t0 + ((t1 - t0) * a0) / (a0 - a1);
      if (a0 <= 0 && rise == null) rise = tc;
      if (a0 > 0 && set == null) set = tc;
    }
    t0 = t1; a0 = a1;
  }
  if (a0 > 0) anyUp = true; else anyDown = true;
  const fmtEvent = (t: number | null) => {
    if (t == null) return null;
    const r = Math.round(t / 60_000) * 60_000;
    return localIso(r >= end ? r - 60_000 : r, tz);
  };
  return {
    phase,
    phaseName: moonPhaseName(phase),
    illuminationPct: Math.round(fraction * 100),
    waxing: phase < 0.5,
    nextFullMoon,
    nextNewMoon,
    nextFullMoonDate: localDate(nextFullMoon, tz),
    nextNewMoonDate: localDate(nextNewMoon, tz),
    moonrise: fmtEvent(rise),
    moonset: fmtEvent(set),
    alwaysUp: rise == null && set == null && anyUp && !anyDown,
    alwaysDown: rise == null && set == null && anyDown && !anyUp,
  };
}
