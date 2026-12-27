// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/** Normalizers that turn untrusted request bodies into safe, fully-formed
 *  domain objects. Every field is clamped/defaulted; ids and createdAt are
 *  preserved on update or generated on create. */
import { rid, screenToken, defaultIqamah } from './store';
import { THEMES } from './render/theme';
import { parseHHMM } from './prayer/engine';
import { keepRuleUnderSchedule } from './iqamahSchedule';
import type {
  Timetable,
  Source,
  Tv,
  ScheduleRule,
  Settings,
  ContentRef,
  IqamahRule,
  IqamahConfig,
  CalcMethod,
  AsrMadhab,
  TimeFormat,
  Lang,
  Quality,
  Orientation,
  Announcements,
  Ticker,
  SalahHadith,
  SalahBlackout,
  HadithItem,
  ProhibitedNotice,
  IqamahCountdown,
  IqamahChangeNotice,
  AdhanOffsets,
  AdhanPopup,
  TimetableWidget,
  TimetableSound,
  WhatsAppSettings,
  TimetableLayout,
} from './types';

type Obj = Record<string, unknown>;
const asObj = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {});

function str(v: unknown, def = '', max = 2000): string {
  if (v == null) return def;
  return String(v).slice(0, max);
}
/**
 * The on-screen design, migrating the three names this field used to hold.
 *
 * 'centered' | 'clockTop' | 'split' were arrangements of one look, collapsed into a single design
 * in v0.37.0 and drawn identically ever since. Plain validation cannot rename them: `oneOf` falls
 * back to the BASE value, and for an existing timetable the base IS the stale string — it would
 * validate 'centered' into 'centered' for ever, and a picker offering only Modern and Simple would
 * then look broken on every timetable a masjid already had. All three become 'modern', which is
 * the design they were already being drawn as.
 */
export function normLayout(v: unknown, base?: unknown): TimetableLayout {
  if (v === 'simple' || v === 'modern') return v;
  if (base === 'simple' || base === 'modern') return base;
  return 'modern';
}

function oneOf<T extends string>(v: unknown, list: readonly T[], def: T): T {
  return (list as readonly string[]).includes(String(v)) ? (v as T) : def;
}
function bool(v: unknown, def = false): boolean {
  return typeof v === 'boolean' ? v : def;
}
function intIn(v: unknown, def: number, min: number, max: number): number {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
}
/** A clamped float (allows decimals, e.g. a 17.5° angle). */
function numIn(v: unknown, def: number, min: number, max: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
}
function numOrNull(v: unknown): number | null {
  if (v === '' || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
/** A coordinate within range, or null (so the display shows "Setup needed"
 *  rather than nonsensical times for an out-of-range typo). */
function geoOrNull(v: unknown, lo: number, hi: number): number | null {
  const n = numOrNull(v);
  return n == null || n < lo || n > hi ? null : n;
}
/**
 * What is wrong with the location or time zone in a timetable somebody is saving, or null.
 *
 * `geoOrNull` drops a value it cannot use, which is right for stored data and wrong for a person
 * pressing Save: "40.7N" became no location at all, the panel said "Timetable saved", and the
 * screens lost their prayer times. Blank is allowed — that is a timetable not set up yet.
 */
export function locationError(input: unknown): string | null {
  const o = asObj(input);
  const bad = (v: unknown, lim: number): boolean => v !== undefined && v !== null && v !== '' && geoOrNull(v, -lim, lim) == null;
  if (bad(o.latitude, 90)) return 'That latitude isn’t valid. Use a number from -90 to 90, such as 40.7128.';
  if (bad(o.longitude, 180)) return 'That longitude isn’t valid. Use a number from -180 to 180, such as -74.006.';
  if ('latitude' in o && 'longitude' in o && (numOrNull(o.latitude) == null) !== (numOrNull(o.longitude) == null)) {
    return 'Enter both the latitude and the longitude. Prayer times need the two together.';
  }
  const zone = typeof o.timezone === 'string' ? o.timezone.trim() : '';
  if (zone && !validZone(zone)) return 'That time zone isn’t valid. Use a name such as America/New_York.';
  return null;
}
function validZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}
function hhmmOrNull(v: unknown): string | null {
  const s = String(v ?? '').trim();
  return parseHHMM(s) != null ? s : null;
}

const THEME_IDS = THEMES.map((t) => t.id);
const METHODS_LIST: CalcMethod[] = ['MWL', 'ISNA', 'Egypt', 'Makkah', 'Karachi', 'Custom'];

export function normContent(v: unknown): ContentRef {
  const o = asObj(v);
  const kind = oneOf(o.kind, ['timetable', 'source', 'off'] as const, 'off');
  if (kind === 'off') return { kind: 'off' };
  const id = str(o.id, '', 80);
  return id ? { kind, id } : { kind: 'off' };
}

function normIqamahRule(v: unknown, base: IqamahRule): IqamahRule {
  const o = asObj(v);
  const mode = oneOf(o.mode, ['offset', 'fixed', 'none'] as const, 'offset');
  // A fixed time that is not a time — an emptied box sends '' — keeps the one already stored. It
  // used to become '00:00', which put 12:00 AM on every screen. With nothing stored to keep, the
  // rule stays as it was rather than inventing a time.
  if (mode === 'fixed') {
    const fixed = hhmmOrNull(o.fixed) ?? (base.mode === 'fixed' ? base.fixed : undefined);
    return fixed ? { mode, fixed } : base;
  }
  if (mode === 'none') return { mode };
  return { mode: 'offset', offset: intIn(o.offset, 10, 0, 240) };
}

/** Sanitise custom label overrides: known-ish keys, short non-empty strings. */
function normLabels(v: unknown, base?: Record<string, string>): Record<string, string> | undefined {
  if (v === undefined) return base;
  const o = asObj(v);
  const out: Record<string, string> = {};
  let n = 0;
  for (const [k, val] of Object.entries(o)) {
    if (n >= 24) break;
    if (!/^[a-zA-Z][a-zA-Z0-9_]{0,23}$/.test(k)) continue;
    const s = String(val ?? '').slice(0, 40).trim();
    if (s) {
      out[k] = s;
      n++;
    }
  }
  return Object.keys(out).length ? out : undefined;
}

function normIqamah(v: unknown, base?: IqamahConfig): IqamahConfig {
  const o = asObj(v);
  const d = defaultIqamah();
  return {
    fajr: o.fajr ? normIqamahRule(o.fajr, base?.fajr ?? d.fajr) : d.fajr,
    dhuhr: o.dhuhr ? normIqamahRule(o.dhuhr, base?.dhuhr ?? d.dhuhr) : d.dhuhr,
    asr: o.asr ? normIqamahRule(o.asr, base?.asr ?? d.asr) : d.asr,
    maghrib: o.maghrib ? normIqamahRule(o.maghrib, base?.maghrib ?? d.maghrib) : d.maghrib,
    isha: o.isha ? normIqamahRule(o.isha, base?.isha ?? d.isha) : d.isha,
  };
}

/** Announcement slideshow timing/window — images are NEVER trusted from the form
 *  (they're managed by the announcements upload/delete endpoints). */
function normAnnouncements(v: unknown, base?: Announcements): Announcements | undefined {
  if (v === undefined) return base;
  const o = asObj(v);
  return {
    enabled: bool(o.enabled, base?.enabled ?? false),
    images: base?.images ?? [],
    start: hhmmOrNull(o.start) ?? '',
    end: hhmmOrNull(o.end) ?? '',
    everySeconds: intIn(o.everySeconds, base?.everySeconds ?? 60, 5, 3600),
    forSeconds: intIn(o.forSeconds, base?.forSeconds ?? 20, 3, 1800),
    imageSeconds: intIn(o.imageSeconds, base?.imageSeconds ?? 8, 2, 600),
  };
}

function normSalahHadith(v: unknown, base?: SalahHadith): SalahHadith | undefined {
  if (v === undefined) return base;
  const o = asObj(v);
  const arr = Array.isArray(o.items) ? o.items : [];
  const items = arr
    .slice(0, 50)
    .map((x): HadithItem => {
      // Legacy items were plain strings (English only) — keep them working.
      if (typeof x === 'string') return { ar: '', en: str(x, '', 800) };
      const io = asObj(x);
      const cite = str(io.cite, '', 120).trim();
      const prayers = normPrayerKeys(io.prayers);
      return { ar: str(io.ar, '', 800), en: str(io.en, '', 800), ...(cite ? { cite } : {}), ...(prayers.length ? { prayers } : {}) };
    })
    .filter((h) => h.ar.trim() !== '' || h.en.trim() !== '');
  // ids of built-in ahadith the admin turned off (kept as-is; unknown ids are harmless).
  const disabledDefaults = Array.isArray(o.disabledDefaults)
    ? o.disabledDefaults.filter((x): x is string => typeof x === 'string').slice(0, 200)
    : base?.disabledDefaults;
  // per-built-in salah targeting override (id → prayer keys), only kept for non-empty lists.
  let defaultPrayers: Record<string, string[]> | undefined = base?.defaultPrayers;
  if (o.defaultPrayers !== undefined) {
    const src = asObj(o.defaultPrayers);
    const out: Record<string, string[]> = {};
    // Keep explicitly-set entries even when empty — an empty list is a real override
    // meaning "show this built-in after ALL prayers" (vs its shipped salah-specific target).
    for (const id of Object.keys(src).slice(0, 200)) out[id] = normPrayerKeys(src[id]);
    defaultPrayers = Object.keys(out).length ? out : undefined;
  }
  return {
    enabled: bool(o.enabled, base?.enabled ?? false),
    minutes: intIn(o.minutes, base?.minutes ?? 10, 1, 60),
    items,
    ...(disabledDefaults && disabledDefaults.length ? { disabledDefaults } : {}),
    ...(defaultPrayers ? { defaultPrayers } : {}),
  };
}

const PRAYER_KEYS = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];
/** Sanitize a list of salah keys → the valid ones, de-duplicated, in canonical order. */
function normPrayerKeys(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const set = new Set(v.filter((x): x is string => typeof x === 'string'));
  return PRAYER_KEYS.filter((k) => set.has(k));
}
function normProhibited(v: unknown, base?: ProhibitedNotice): ProhibitedNotice | undefined {
  if (v === undefined) return base;
  const o = asObj(v);
  return {
    enabled: bool(o.enabled, base?.enabled ?? false),
    minutes: intIn(o.minutes, base?.minutes ?? 10, 1, 45),
    ticker: o.ticker === undefined ? base?.ticker ?? false : bool(o.ticker, false),
  };
}
function normIqamahCountdown(v: unknown, base?: IqamahCountdown): IqamahCountdown | undefined {
  if (v === undefined) return base;
  const o = asObj(v);
  return {
    enabled: bool(o.enabled, base?.enabled ?? false),
    minutes: intIn(o.minutes, base?.minutes ?? 5, 1, 30),
  };
}
function normSalahBlackout(v: unknown, base?: SalahBlackout): SalahBlackout | undefined {
  if (v === undefined) return base;
  const o = asObj(v);
  return {
    enabled: bool(o.enabled, base?.enabled ?? false),
    minutes: intIn(o.minutes, base?.minutes ?? 10, 1, 60),
  };
}
function normIqamahChangeNotice(v: unknown, base?: IqamahChangeNotice): IqamahChangeNotice | undefined {
  if (v === undefined) return base;
  const o = asObj(v);
  return {
    enabled: bool(o.enabled, base?.enabled ?? false),
    daysBefore: intIn(o.daysBefore, base?.daysBefore ?? 7, 1, 60),
  };
}

const ADHAN_KEYS = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'] as const;
/** Per-prayer Adhan delay in minutes (0–60). Zeros are omitted to keep the object small. */
function normAdhanOffsets(v: unknown, base?: AdhanOffsets): AdhanOffsets | undefined {
  if (v === undefined) return base;
  const o = asObj(v);
  const out: AdhanOffsets = {};
  for (const k of ADHAN_KEYS) {
    const cur = o[k] !== undefined ? intIn(o[k], base?.[k] ?? 0, 0, 60) : base?.[k] ?? 0;
    if (cur) out[k] = cur;
  }
  return out;
}

function normAdhanPopup(v: unknown, base?: AdhanPopup): AdhanPopup | undefined {
  if (v === undefined) return base;
  const o = asObj(v);
  return {
    enabled: bool(o.enabled, base?.enabled ?? false),
    seconds: intIn(o.seconds, base?.seconds ?? 15, 3, 120),
  };
}
/**
 * The clip filename is NOT taken from the browser. It is written by the upload endpoint, which
 * is the only thing that knows a decoded file exists under that name; a panel save carries back
 * whatever it was last given, so an edit cannot name somebody else's file or a file at all.
 */
function normSound(v: unknown, base?: TimetableSound): TimetableSound {
  const o = asObj(v);
  return {
    adhan: bool(o.adhan, base?.adhan ?? false),
    iqamah: bool(o.iqamah, base?.iqamah ?? false),
    // Set only by the upload endpoints, never from a form body.
    adhanClip: base?.adhanClip ?? '',
    iqamahClip: base?.iqamahClip ?? '',
  };
}
function normWidget(v: unknown, base?: TimetableWidget): TimetableWidget | undefined {
  if (v === undefined) return base;
  const o = asObj(v);
  return { enabled: bool(o.enabled, base?.enabled ?? false) };
}
function normTicker(v: unknown, base?: Ticker): Ticker | undefined {
  if (v === undefined) return base;
  const o = asObj(v);
  const arr = Array.isArray(o.messages) ? o.messages : [];
  const messages = arr
    .slice(0, 20)
    .map((mm) => {
      const mo = asObj(mm);
      return {
        id: str(mo.id, rid('msg'), 40) || rid('msg'),
        text: str(mo.text, '', 200),
        start: hhmmOrNull(mo.start) ?? '',
        end: hhmmOrNull(mo.end) ?? '',
      };
    })
    .filter((mm) => mm.text.trim() !== '');
  return { enabled: bool(o.enabled, base?.enabled ?? false), messages };
}

export function normTimetable(input: unknown, base?: Timetable): Timetable {
  const o = asObj(input);
  const accentRaw = str(o.accent, '', 7).trim();
  const accent = /^#?[0-9a-fA-F]{6}$/.test(accentRaw)
    ? accentRaw.startsWith('#') ? accentRaw : `#${accentRaw}`
    : undefined;
  // Custom gold accent (hex) or undefined (= use the theme's gold). Falls back to base.
  const goldRaw = (o.goldColor === undefined ? base?.goldColor ?? '' : str(o.goldColor, '', 7)).trim();
  const goldColor = /^#?[0-9a-fA-F]{6}$/.test(goldRaw)
    ? (goldRaw.startsWith('#') ? goldRaw : `#${goldRaw}`).toLowerCase()
    : undefined;
  // Text colour: '' = auto-contrast; otherwise a normalized #rrggbb. Falls back to base.
  const tcRaw = (o.textColor === undefined ? base?.textColor ?? '' : str(o.textColor, '', 7)).trim();
  const textColor = /^#?[0-9a-fA-F]{6}$/.test(tcRaw)
    ? (tcRaw.startsWith('#') ? tcRaw : `#${tcRaw}`).toLowerCase()
    : '';
  // "simple" layout's flat page background. Three kinds of value, and '' (= white) is still the
  // default, which is what keeps every Simple screen already out there looking exactly as it did:
  //   ''             white
  //   'theme-light'  a page tinted with whatever accent is in play — resolved at RENDER time, so
  //   'theme-dark'   it follows a preset, a custom accent and a wallpaper-matched one alike
  //   '#rrggbb'      the admin's own colour
  // The tokens are stored rather than the colour they resolve to precisely so that changing the
  // accent later moves the page with it; storing the hex would freeze the pairing at the moment
  // the admin happened to click.
  const sbgRaw = (o.simpleBg === undefined ? base?.simpleBg ?? '' : str(o.simpleBg, '', 12)).trim();
  const simpleBg = /^#?[0-9a-fA-F]{6}$/.test(sbgRaw)
    ? (sbgRaw.startsWith('#') ? sbgRaw : `#${sbgRaw}`).toLowerCase()
    : sbgRaw === 'theme-light' || sbgRaw === 'theme-dark'
      ? sbgRaw
      : '';
  const jumuahIn = Array.isArray(o.jumuah) ? o.jumuah : base?.jumuah ?? ['13:30'];
  const jumuah = jumuahIn.slice(0, 8).map((x) => hhmmOrNull(x)).filter((x): x is string => x != null);
  const tt: Timetable = {
    id: base?.id ?? rid('tt'),
    name: str(o.name, base?.name ?? 'Timetable', 80) || 'Timetable',
    themeId: oneOf(o.themeId, THEME_IDS, base?.themeId ?? 'emerald'),
    accent,
    goldColor,
    textColor,
    orientation: oneOf(o.orientation, ['landscape', 'portrait'] as const, base?.orientation ?? 'landscape') as Orientation,
    // Coerce the fallback too, so a timetable saved at the now-removed 4K downgrades to 1080p.
    quality: oneOf(o.quality, ['720p', '1080p'] as const, oneOf(base?.quality, ['720p', '1080p'] as const, '1080p')) as Quality,
    layout: normLayout(o.layout, base?.layout),
    layoutCarousel: o.layoutCarousel === undefined ? base?.layoutCarousel ?? false : bool(o.layoutCarousel, false),
    simpleBg,
    masjidName: str(o.masjidName, base?.masjidName ?? 'Our Masjid', 80) || 'Our Masjid',
    location: str(o.location, base?.location ?? '', 80),
    latitude: o.latitude === undefined ? base?.latitude ?? null : geoOrNull(o.latitude, -90, 90),
    longitude: o.longitude === undefined ? base?.longitude ?? null : geoOrNull(o.longitude, -180, 180),
    method: oneOf(o.method, METHODS_LIST, base?.method ?? 'MWL'),
    fajrAngle: o.fajrAngle === undefined ? base?.fajrAngle ?? 18 : numIn(o.fajrAngle, 18, 0, 30),
    ishaAngle: o.ishaAngle === undefined ? base?.ishaAngle ?? 17 : numIn(o.ishaAngle, 17, 0, 30),
    asrMadhab: oneOf(o.asrMadhab, ['Standard', 'Hanafi'] as const, base?.asrMadhab ?? 'Hanafi') as AsrMadhab,
    timezone: str(o.timezone, base?.timezone ?? '', 64).trim(),
    timeFormat: oneOf(o.timeFormat, ['12h', '24h'] as const, base?.timeFormat ?? '12h') as TimeFormat,
    language: oneOf(o.language, ['en', 'ar', 'ur'] as const, base?.language ?? 'en') as Lang,
    hijriOffset: o.hijriOffset === undefined ? base?.hijriOffset ?? 0 : intIn(o.hijriOffset, 0, -3, 3),
    gregorianOffset: o.gregorianOffset === undefined ? base?.gregorianOffset ?? 0 : intIn(o.gregorianOffset, 0, -3, 3),
    iqamah: o.iqamah ? normIqamah(o.iqamah, base?.iqamah) : base?.iqamah ?? defaultIqamah(),
    // iqamahYear (CSV import) and iqamahSchedule (the from-date change schedule) are managed
    // only by their dedicated endpoints — never taken from a normal timetable-save body.
    iqamahYear: base?.iqamahYear,
    iqamahSchedule: base?.iqamahSchedule,
    jumuah: jumuah.length ? jumuah : ['13:30'],
    showSunrise: o.showSunrise === undefined ? base?.showSunrise ?? true : bool(o.showSunrise, true),
    // 0 = not shown. Capped at two hours: past that it is not Ishrāq any more, it is a typo.
    ishraqMinutes: o.ishraqMinutes === undefined ? base?.ishraqMinutes ?? 0 : intIn(o.ishraqMinutes, 0, 0, 120),
    // The id is only shape-checked here; whether it points at a real, unlinked timetable is a
    // question about the whole store, so api.ts answers it where it can see the other rows.
    linkedTo: typeof o.linkedTo === 'string' ? str(o.linkedTo, '', 40).trim() : base?.linkedTo ?? '',
    showCountdown: o.showCountdown === undefined ? base?.showCountdown ?? true : bool(o.showCountdown, true),
    showDates: o.showDates === undefined ? base?.showDates ?? true : bool(o.showDates, true),
    showLogo: o.showLogo === undefined ? base?.showLogo ?? true : bool(o.showLogo, true),
    showSeconds: o.showSeconds === undefined ? base?.showSeconds ?? false : bool(o.showSeconds, false),
    // Defaults to 'stacked', which is what every screen already does — so turning the seconds on
    // after this change looks exactly as it did before it.
    // The fallback is the STORED value, not the default — the same shape every other enum here
    // uses. Falling back to 'stacked' would silently undo a masjid's choice the first time a
    // save carried a malformed value for this one field.
    secondsStyle: oneOf(o.secondsStyle === undefined ? base?.secondsStyle : o.secondsStyle, ['stacked', 'inline'] as const, base?.secondsStyle === 'inline' ? 'inline' : 'stacked'),
    showFooter: o.showFooter === undefined ? base?.showFooter ?? true : bool(o.showFooter, true),
    showCelestial: o.showCelestial === undefined ? base?.showCelestial ?? true : bool(o.showCelestial, true),
    bitrate720: o.bitrate720 === undefined ? base?.bitrate720 : intIn(o.bitrate720, base?.bitrate720 ?? 4000, 500, 20000),
    bitrate1080: o.bitrate1080 === undefined ? base?.bitrate1080 : intIn(o.bitrate1080, base?.bitrate1080 ?? 8000, 500, 30000),
    showName: o.showName === undefined ? base?.showName ?? true : bool(o.showName, true),
    // backgroundImage + logoImage are managed only by the upload/delete endpoints, never trusted from the form body.
    backgroundImage: base?.backgroundImage ?? '',
    logoImage: base?.logoImage ?? '',
    labels: normLabels(o.labels, base?.labels),
    announcements: normAnnouncements(o.announcements, base?.announcements),
    ticker: normTicker(o.ticker, base?.ticker),
    tickerSpeed: o.tickerSpeed === undefined ? base?.tickerSpeed ?? 5 : intIn(o.tickerSpeed, 5, 1, 10),
    salahHadith: normSalahHadith(o.salahHadith, base?.salahHadith),
    salahBlackout: normSalahBlackout(o.salahBlackout, base?.salahBlackout),
    prohibitedNotice: normProhibited(o.prohibitedNotice, base?.prohibitedNotice),
    iqamahCountdown: normIqamahCountdown(o.iqamahCountdown, base?.iqamahCountdown),
    iqamahChangeNotice: normIqamahChangeNotice(o.iqamahChangeNotice, base?.iqamahChangeNotice),
    adhanOffsets: normAdhanOffsets(o.adhanOffsets, base?.adhanOffsets),
    adhanPopup: normAdhanPopup(o.adhanPopup, base?.adhanPopup),
    widget: normWidget(o.widget, base?.widget),
    sound: normSound(o.sound, base?.sound),
    footerNote: str(o.footerNote, base?.footerNote ?? '', 160),
    createdAt: base?.createdAt ?? new Date().toISOString(),
  };
  // The panel shows a fixed Iqamah time as it stands TODAY, scheduled changes included — so what
  // comes back has to be read against that, not against the stored rule. See the function.
  if (base) keepRuleUnderSchedule(tt, base, new Date());
  return tt;
}

/** Only stream protocols are allowed for a source URL — blocks ffmpeg/MediaMTX
 *  abuse like file:// (read local files onto a screen) or http:// SSRF. */
export const ALLOWED_SOURCE_SCHEMES = ['rtsp:', 'rtsps:', 'rtmp:', 'rtmps:'];
function safeSourceUrl(raw: string): string {
  const u = raw.trim();
  if (!u) return '';
  try {
    return ALLOWED_SOURCE_SCHEMES.includes(new URL(u).protocol) ? u : '';
  } catch {
    return '';
  }
}

export function normSource(input: unknown, base?: Source): Source {
  const o = asObj(input);
  const url = safeSourceUrl(str(o.url, base?.url ?? '', 1000));
  return {
    id: base?.id ?? rid('src'),
    name: str(o.name, base?.name ?? 'Source', 80) || 'Source',
    type: oneOf(o.type, ['camera', 'hdmi'] as const, base?.type ?? 'camera'),
    url,
    mode: oneOf(o.mode, ['direct', 'normalize'] as const, base?.mode ?? 'direct'),
    quality: oneOf(o.quality, ['720p', '1080p'] as const, oneOf(base?.quality, ['720p', '1080p'] as const, '1080p')) as Quality,
    enabled: o.enabled === undefined ? base?.enabled ?? true : bool(o.enabled, true),
    createdAt: base?.createdAt ?? new Date().toISOString(),
  };
}

export function normTv(input: unknown, base?: Tv): Tv {
  const o = asObj(input);
  const kind = oneOf(o.kind, ['rtsp', 'web', 'pi'] as const, base?.kind ?? 'rtsp');
  const rotate = o.rotate === undefined ? base?.rotate : o.rotate;
  return {
    id: base?.id ?? rid('tv'),
    name: str(o.name, base?.name ?? 'Screen', 80) || 'Screen',
    room: str(o.room, base?.room ?? '', 80),
    defaultContent: o.defaultContent ? normContent(o.defaultContent) : base?.defaultContent ?? { kind: 'off' },
    override: base?.override ?? null,
    kind,
    // A web screen's token is minted here and never accepted from the client: it is the whole
    // access control on an unauthenticated page, so it must come from the CSPRNG rather than
    // from whoever is posting the form. An existing token is kept so a screen's URL survives
    // every rename and re-point — a decoder box or a Pi has that URL saved.
    ...(kind === 'web' ? { webToken: base?.webToken || screenToken() } : {}),
    // Set by the adoption handler, never by a client: it is the binding between a screen and
    // a physical device, and letting a form choose it would let a form steal one.
    ...(base?.piDeviceId ? { piDeviceId: base.piDeviceId } : {}),
    ...(kind === 'pi' && (rotate === 90 || rotate === 270) ? { rotate } : {}),
    createdAt: base?.createdAt ?? new Date().toISOString(),
  };
}

export function normSchedule(input: unknown, base?: ScheduleRule): ScheduleRule {
  const o = asObj(input);
  const targetsIn = Array.isArray(o.targets) ? o.targets : base?.targets ?? ['*'];
  const targets = targetsIn.slice(0, 200).map((x) => str(x, '', 80)).filter(Boolean);
  const daysIn = Array.isArray(o.days) ? o.days : base?.days ?? [];
  const days = [...new Set(daysIn.map((d) => intIn(d, -1, 0, 6)).filter((d) => d >= 0))];
  return {
    id: base?.id ?? rid('rule'),
    name: str(o.name, base?.name ?? 'Schedule', 80) || 'Schedule',
    enabled: o.enabled === undefined ? base?.enabled ?? true : bool(o.enabled, true),
    targets: targets.length ? targets : ['*'],
    content: o.content ? normContent(o.content) : base?.content ?? { kind: 'off' },
    days,
    start: hhmmOrNull(o.start) ?? base?.start ?? '13:00',
    end: hhmmOrNull(o.end) ?? base?.end ?? '14:00',
    priority: intIn(o.priority, base?.priority ?? 0, 0, 100),
    createdAt: base?.createdAt ?? new Date().toISOString(),
  };
}

/** How far ahead the notice may be scheduled. Two weeks is already generous for "give the
 *  congregation warning"; beyond that people forget, and the on-screen reminder covers it. */
const WA_MAX_DAYS_BEFORE = 14;

/**
 * The WhatsApp announcement settings.
 *
 * `groupId` is a group JID minted by WhatsApp and handed to us by the platform. We check the
 * SHAPE only — the platform re-checks the id against the admin's approved list on every send
 * and 403s an id we were not given, so authorisation is not ours to assert here. Rejecting a
 * malformed one early just keeps junk out of the store.
 */
function normWhatsApp(v: unknown, base: WhatsAppSettings): WhatsAppSettings {
  const o = asObj(v);
  const rawId = str(o.groupId, base.groupId, 128).trim();
  const groupId = /^[A-Za-z0-9._-]+@g\.us$/.test(rawId) ? rawId : '';
  return {
    iqamahChange: o.iqamahChange === undefined ? base.iqamahChange ?? false : bool(o.iqamahChange, false),
    groupId,
    // A label is only ever shown back to the admin; if the group is cleared, clear its name
    // too rather than leaving a caption pointing at nothing.
    groupLabel: groupId ? str(o.groupLabel, base.groupLabel, 200).trim() : '',
    timetableId: str(o.timetableId, base.timetableId, 64).trim(),
    daysBefore: intIn(o.daysBefore, base.daysBefore ?? 1, 0, WA_MAX_DAYS_BEFORE),
  };
}

export function normSettings(input: unknown, base: Settings): Settings {
  const o = asObj(input);
  return {
    defaultQuality: oneOf(o.defaultQuality, ['720p', '1080p'] as const, oneOf(base.defaultQuality, ['720p', '1080p'] as const, '1080p')) as Quality,
    scheduleTimezone: str(o.scheduleTimezone, base.scheduleTimezone, 64).trim(),
    volunteerEnabled: o.volunteerEnabled === undefined ? base.volunteerEnabled ?? false : bool(o.volunteerEnabled, false),
    volunteerRemote: o.volunteerRemote === undefined ? base.volunteerRemote ?? true : bool(o.volunteerRemote, true),
    whatsapp: normWhatsApp(o.whatsapp, base.whatsapp),
    webScreensBeta: o.webScreensBeta === undefined ? base.webScreensBeta ?? false : bool(o.webScreensBeta, false),
  };
}
