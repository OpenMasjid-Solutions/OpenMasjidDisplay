// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/**
 * render/svg.ts — builds the full-screen prayer-times display as an SVG string,
 * which resvg rasterizes into video frames.
 *
 * The look mirrors the OpenMasjidOS "liquid glass" language: a soft aurora scene
 * (or the masjid's own background image, gently frosted), a live **sun or moon**
 * that arcs across the sky by the real time of day and casts its glow onto the
 * translucent glass panels (top sheen + hairline borders), emerald/cyan primary
 * and a gold accent. Two designs — Modern (this file's themed look) and Simple — and
 * per-element toggles are honoured; a carousel option rotates the layout over the
 * day to avoid screen burn-in. No sacred/Arabic text appears in decorative chrome.
 */
import type { Timetable, HadithItem, SalahHadith, TimeFormat, Lang } from '../types';
import { getPalette, simplePage, type Palette } from './theme';
import { DEFAULT_SALAH_HADITH } from './defaultHadith';
import { resolveSchedule } from '../iqamahSchedule';
import {
  prayerTimes,
  iqamahHours,
  localParts,
  timezoneOffsetHours,
  zonedNoon,
  dayOfWeek,
  parseHHMM,
  METHODS,
  resolveMethod,
  type PrayerTimes,
} from '../prayer/engine';

export interface Dims {
  width: number;
  height: number;
}

export function dimsFor(orientation: string, quality: string): Dims {
  const long = quality === '1080p' ? 1920 : 1280;
  const short = quality === '1080p' ? 1080 : 720;
  return orientation === 'portrait'
    ? { width: short, height: long }
    : { width: long, height: short };
}

// Match the OpenMasjidOS UI, which uses a clean system sans everywhere (no serif).
// Noto Sans is the bundled equivalent; weight carries the "display" emphasis.
const FONT_DISPLAY = 'Noto Sans, Noto Sans Arabic, DejaVu Sans, sans-serif';
/**
 * Exported for the browser screen.
 *
 * There, the scrolling ticker is a DOM node rather than SVG text — CSS moves it, where ffmpeg
 * moves it on the video path — so it does not inherit the family the renderer puts on every
 * other string. It was inheriting the page default, which on a device without the masjid's
 * fonts meant the ticker was set in something other than the rest of the screen. Shared rather
 * than copied into the web app, because two copies of a font stack drift.
 */
export const FONT_SANS = 'Noto Sans, Noto Sans Arabic, DejaVu Sans, sans-serif';
// Arabic-first stack: name the Arabic faces FIRST so resvg shapes Arabic with them
// directly (it doesn't always fall back from a Latin-only face). Naskh is the
// traditional hand; Sans Arabic is the modern fallback. Used for Arabic hadith text.
const FONT_ARABIC = 'Amiri, Noto Naskh Arabic, Noto Sans Arabic, Noto Sans, DejaVu Sans, sans-serif';

// Warning red for the prohibited-time scrolling message (shared by the SVG band and the
// ffmpeg drawtext so the preview and the live video match).
export const TICKER_RED = '#f2453d';

/** The frost, in one place. Named because two callers now emit it and identical pixels depend on
 *  them emitting the same thing — see frostedBackgroundSvg. */
const FROST_FILTER =
  '<filter id="frost" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="14"/></filter>';

// Glass surfaces are white-translucent regardless of theme, so the scene (or the
// masjid's photo) shows through them — that is what reads as "glass".
const GLASS = 'rgba(255,255,255,0.06)';
const GLASS_RAISED = 'rgba(255,255,255,0.10)';
const HAIR = 'rgba(255,255,255,0.16)';
// Light-theme variants: over a bright (parchment) background the panels are white
// and the hairline dark, so the cards still read. Selected per render via LIGHTUI.
const GLASS_L = 'rgba(255,255,255,0.5)';
const GLASS_RAISED_L = 'rgba(255,255,255,0.66)';
const HAIR_L = 'rgba(36,53,48,0.14)';
let LIGHTUI = false;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const pad2 = (n: number) => String(n).padStart(2, '0');

/** Rough rendered width of a string at a given font size (no real metrics; good
 *  enough to place an AM/PM marker and to size click-to-edit hotspots). */
/** Rough text width for autofitting. Exported so tests can assert a zone actually fits
 *  (and is not far wider than) the sentence it is sized for. */
export function approxWidth(s: string, size: number): number {
  let w = 0;
  for (const ch of s) {
    const cp = ch.codePointAt(0) ?? 0;
    // Arabic combining marks (harakat/tashkīl, superscript alef, Quranic annotation
    // marks) carry ~no advance width. Counting a vowelled hadith's marks like letters
    // roughly doubles its estimated width, so it wraps into a tall narrow block with big
    // empty side margins. Skip them, and treat base Arabic letters as narrower than Latin
    // (it's a connected script), so wrapped Arabic actually reaches the sides.
    if ((cp >= 0x064b && cp <= 0x065f) || cp === 0x0670 || (cp >= 0x06d6 && cp <= 0x06ed) || (cp >= 0x0610 && cp <= 0x061a)) continue;
    if ((cp >= 0x0600 && cp <= 0x06ff) || (cp >= 0xfb50 && cp <= 0xfeff)) { w += 0.45; continue; }
    if (ch === ':' || ch === '.' || ch === ' ' || ch === "'") w += 0.3;
    else if (/[0-9]/.test(ch)) w += 0.56;
    else if (/[A-Z]/.test(ch)) w += 0.64;
    else w += 0.52;
  }
  return w * size;
}

/**
 * How wide a BOLD word really is — for placing something directly after it.
 *
 * `approxWidth` is fitted to regular type and falls about a sixth short of Noto Sans Bold, so the
 * Arabic gloss measured from it landed on the end of "Maghrib" and "Dhuhr". These are the face's
 * own advances, rounded up, so whatever comes next always starts past the word.
 */
export function boldWidth(s: string, size: number, letter = 0): number {
  let w = 0;
  for (const ch of s) {
    if (RTL_SCRIPT.test(ch)) w += approxWidth(ch, 1) * 1.2;
    else if (/[mwMW@%]/.test(ch)) w += 0.97;
    else if (/[ijlI :.,'’-]/.test(ch)) w += 0.37;
    else if (/[frtJ()]/.test(ch)) w += 0.46;
    else if (/[scz]/.test(ch)) w += 0.53;
    else if (/[A-Z]/.test(ch)) w += 0.76;
    else w += 0.665;
  }
  return w * size + Math.max(0, [...s].length - 1) * letter;
}

/** A click-to-edit region collected during a render (only when a sink is given);
 *  coordinates are fractions of the canvas so the UI can overlay them at any size. */
export interface Hotspot {
  id: string;
  /** the text currently rendered there (used to prefill the edit field) */
  value: string;
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
}
interface RawHotspot {
  id: string;
  value: string;
  x: number;
  y: number;
  w: number;
  h: number;
}
let HOT: RawHotspot[] | null = null;
// When true, time colons are drawn dim this frame (the "blink"). Toggled per second
// in build() from the frame time; the 1fps render gives a gentle 1s-on/1s-off blink.
let COLON_DIM = false;

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function hexToRgba(hex: string, a: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return `rgba(255,255,255,${a})`;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/** Lighten a solid hex toward white by `amt` (0..1). Used so the clock gradient
 *  follows the chosen text colour instead of always starting at white. */
function lighten(hex: string, amt: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const mix = (c: number) => Math.round(c + (255 - c) * clamp(amt, 0, 1));
  const r = mix((n >> 16) & 255), g = mix((n >> 8) & 255), b = mix(n & 255);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

/** Blend two solid hex colours: t=0 → a, t=1 → b. */
function mixHex(a: string, b: string, t: number): string {
  const pa = /^#?([0-9a-f]{6})$/i.exec(a.trim());
  const pb = /^#?([0-9a-f]{6})$/i.exec(b.trim());
  if (!pa || !pb) return a;
  const na = parseInt(pa[1], 16), nb = parseInt(pb[1], 16);
  const k = clamp(t, 0, 1);
  const ch = (sh: number) => Math.round(((na >> sh) & 255) + (((nb >> sh) & 255) - ((na >> sh) & 255)) * k);
  return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, '0')}`;
}

/** Perceived brightness (0..1) of a hex colour, ITU-R BT.601 weights — good enough to
 *  decide "is this background light or dark", not for colour-accurate work. */
function relLuminance(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return 1;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

/**
 * WCAG relative luminance — the sRGB one, with the gamma curve.
 *
 * `relLuminance` above is a different thing and both are wanted: that one is a cheap
 * perceived-brightness number used to answer "is this colour light or dark", this one is the
 * quantity the contrast ratio is defined in terms of. Using the cheap one for a ratio gives
 * numbers that look right and are not the standard's.
 */
function wcagLum(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return 1;
  const n = parseInt(m[1], 16);
  const ch = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch((n >> 16) & 255) + 0.7152 * ch((n >> 8) & 255) + 0.0722 * ch(n & 255);
}

/** WCAG contrast ratio between two opaque colours: 1 (identical) to 21 (black on white). */
export function contrastRatio(a: string, b: string): number {
  const la = wcagLum(a);
  const lb = wcagLum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/**
 * `fg` nudged toward black or white until it clears AA against `bg`, and left alone if it
 * already does.
 *
 * The Simple design puts the ACCENT on text — the Iqamah times, the Jumu'ah times, the
 * "next prayer in" line — and the accent is a colour an admin picks. Several of the ready-made
 * ones are pale by design (Graphite's slate, Sunset's yellow, the golds), and a pale accent on
 * this design's flat page is the exact pairing that fails: Sunset's #facc15 Jumu'ah time on its
 * own pale band is 1.8:1, which on a wall read from the back of a hall is not a colour choice,
 * it is an unreadable time. Modern never had this because its accent text sits on dark glass
 * over a scene, never on the page.
 *
 * So the hue is kept and the lightness gives way. AA (4.5) rather than the large-text 3.0 that
 * these sizes would technically allow: this is a sign read from across a room, and CLAUDE.md
 * puts WCAG AA among the things this app holds to.
 */
function readableOn(fg: string, bg: string, min = 4.5): string {
  if (!/^#?[0-9a-f]{6}$/i.test(fg.trim()) || !/^#?[0-9a-f]{6}$/i.test(bg.trim())) return fg;
  if (contrastRatio(fg, bg) >= min) return fg;
  // Toward whichever end the background is NOT, so a pale accent darkens on a light page and a
  // deep one lightens on a dark page. Stepped rather than solved because the ratio is not
  // monotone in a linear mix for every pair — stepping and stopping at the first pass is.
  const target = wcagLum(bg) > 0.18 ? '#000000' : '#ffffff';
  let out = fg;
  for (let t = 0.1; t <= 1.0001; t += 0.1) {
    out = mixHex(fg, target, t);
    if (contrastRatio(out, bg) >= min) return out;
  }
  return out;
}

/** Derive the dim/faint text shades from a chosen main text colour. We blend toward
 *  a neutral grey to make them *solid* (de-emphasised but readable), rather than
 *  semi-transparent — a translucent dim text lets a busy photo show through and
 *  washes out to an unreadable grey (that was the "grey Adhan column" bug). This
 *  mirrors how the theme palettes define solid textDim/textFaint. */
function derivedText(hex: string): Pick<Palette, 'text' | 'textDim' | 'textFaint'> {
  const NEUTRAL = '#7c7c7c';
  return { text: hex, textDim: mixHex(hex, NEUTRAL, 0.34), textFaint: mixHex(hex, NEUTRAL, 0.56) };
}

/**
 * Resolve the effective text colours for a timetable. A manual `textColor`
 * (hex) always wins. Otherwise "auto": keep the theme's tuned text, except when
 * a custom background photo is light enough that light text would wash out — then
 * flip to dark text. `bgLight` is decided by the render worker (it can sample the
 * photo); themed scenes leave it undefined and use the theme palette as-is.
 */
function applyTextColor(base: Palette, textColor: string | undefined, hasImage: boolean, bgLight: boolean): Palette {
  if (textColor && /^#?[0-9a-f]{6}$/i.test(textColor.trim())) {
    const hex = textColor.trim().startsWith('#') ? textColor.trim() : `#${textColor.trim()}`;
    return { ...base, ...derivedText(hex) };
  }
  if (hasImage && bgLight) {
    return { ...base, ...derivedText('#10161d') };
  }
  return base;
}

interface ClockText {
  time: string;
  period: string;
}

/**
 * `hours` arrives as `hour + minute/60 + second/3600`, which is a float that has already lost
 * the exactness of the integers it was built from: multiplying it back up lands a hair BELOW
 * the whole number about one second in twenty-five, and flooring that shows the previous second.
 * On a wall clock with the seconds displayed, that is a digit that visibly repeats and then
 * skips. EPS is smaller than any real sub-second this is ever called with and larger than the
 * round-trip error.
 */
export const CLOCK_EPS = 1e-6;

function fmtClock(hours: number, timeFormat: string, withSeconds = false): ClockText {
  let h: number, m: number, s = 0;
  if (withSeconds) {
    // Second precision (floor) — a live wall clock shouldn't round the minute up.
    let total = Math.floor(hours * 3600 + CLOCK_EPS);
    total = ((total % 86400) + 86400) % 86400;
    h = Math.floor(total / 3600);
    m = Math.floor((total % 3600) / 60);
    s = total % 60;
  } else {
    // Minute precision — FLOOR, never round: a wall clock must not show the next
    // minute early (rounding made 10:53:40 read as 10:54, i.e. up to a minute fast). The same
    // round-trip epsilon as above: without it the clock sits on the previous minute for a
    // fraction of a second at the turn.
    let total = Math.floor(hours * 60 + CLOCK_EPS);
    total = ((total % 1440) + 1440) % 1440;
    h = Math.floor(total / 60);
    m = total % 60;
  }
  const sec = withSeconds ? `:${pad2(s)}` : '';
  if (timeFormat === '24h') return { time: `${pad2(h)}:${pad2(m)}${sec}`, period: '' };
  const period = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return { time: `${h}:${pad2(m)}${sec}`, period };
}

export function fmtShort(hours: number | null, timeFormat: string): string {
  if (hours == null || !Number.isFinite(hours)) return '—';
  const c = fmtClock(hours, timeFormat);
  return c.period ? `${c.time} ${c.period}` : c.time; // AM/PM stays uppercase
}

function gregorian(parts: { year: number; month: number; day: number }, lang: string, offsetDays = 0): string {
  return new Intl.DateTimeFormat(lang, {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(parts.year, parts.month - 1, parts.day + offsetDays, 12)));
}

/** Exported for the Fabric `timetable` capability, which hands this label to another app
 *  because that app is not allowed to work a Hijri date out for itself. */
export function hijri(parts: { year: number; month: number; day: number }, lang: string, offsetDays = 0): string {
  try {
    return new Intl.DateTimeFormat(`${lang}-u-ca-islamic-umalqura`, {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(Date.UTC(parts.year, parts.month - 1, parts.day + offsetDays, 12)));
  } catch {
    return '';
  }
}

/** Is the current minute-of-day inside a daily "HH:MM"–"HH:MM" window? Empty/equal
 *  bounds = always on. Handles windows that wrap past midnight. */
function inDailyWindow(nowMin: number, start: string, end: string): boolean {
  const s = parseHHMM(start);
  const e = parseHHMM(end);
  if (s == null || e == null) return true;
  const sm = Math.round(s * 60);
  const em = Math.round(e * 60);
  if (sm === em) return true;
  return sm < em ? nowMin >= sm && nowMin < em : nowMin >= sm || nowMin < em;
}

/** Which announcement image (if any) should be the backdrop right now. The display
 *  alternates: `everySeconds` of normal timetable, then `forSeconds` of cycling
 *  images (each `imageSeconds`). Stateless — derived from the clock so every
 *  screen/worker agrees. Returns the image filename or null.
 *
 *  Two sources feed the rotation:
 *   - the admin's uploaded slideshow images (only when the slideshow is enabled, and
 *     honoring its daily window), and
 *   - `reportFrames`: incorrect-parking alert cards, one per active volunteer report
 *     targeting this timetable. These rotate WHENEVER present — filing a report is
 *     the opt-in — independent of the image slideshow and its window. */
export function activeAnnouncementImage(tt: Timetable, now: Date, reportFrames: string[] = []): string | null {
  const a = tt.announcements;
  const images = a?.enabled && a.images ? [...a.images] : [];
  const pool = [...images, ...reportFrames];
  if (pool.length === 0) return null;
  const parts = localParts(now, tt.timezone || undefined);
  // Uploaded images respect the slideshow's daily window; alerts ignore it. So when
  // there are no alerts, apply the window; when alerts are present, always rotate.
  if (reportFrames.length === 0 && a && !inDailyWindow(parts.hour * 60 + parts.minute, a.start, a.end)) return null;
  const every = Math.max(1, Math.floor(a?.everySeconds ?? 25));
  const imgS = Math.max(1, Math.floor(a?.imageSeconds ?? 8));
  // The "show" window must be long enough to cycle EVERY frame at least once, or a
  // multi-photo report only ever shows its first photo before flipping back to the
  // timetable. So stretch it to cover the whole pool when needed.
  const forS = Math.max(Math.max(1, Math.floor(a?.forSeconds ?? 20)), pool.length * imgS);
  const cycle = every + forS;
  const phase = ((Math.floor(now.getTime() / 1000) % cycle) + cycle) % cycle;
  if (phase < every) return null; // showing the normal timetable
  const idx = Math.floor((phase - every) / imgS) % pool.length;
  return pool[idx] ?? null;
}

/**
 * The slide to show right now, as something the caller can load: one of `assets.announcements`
 * (1:1 with the timetable's own images) or `assets.parking`, or null for the plain timetable.
 *
 * For the screens that draw themselves — a browser, a Pi, a Pi on its own. They hold URLs rather
 * than files, and each used to match one against the other with `endsWith`: a standalone Pi's are
 * `data:` URIs, so its slideshow never matched anything, and none of the three passed the parking
 * alerts in at all, while the volunteer was told the report was on every screen.
 */
export function activeSlide(
  tt: Timetable,
  now: Date,
  assets: { announcements: string[]; parking?: string[] },
): string | null {
  const parking = assets.parking ?? [];
  const pick = activeAnnouncementImage(tt, now, parking);
  if (!pick || parking.includes(pick)) return pick;
  return assets.announcements[(tt.announcements?.images ?? []).indexOf(pick)] || null;
}

// Separator between ticker messages. Uses non-breaking spaces ( ) because SVG
// <text> collapses ordinary whitespace runs to a single space — nbsp keeps the gap,
// and ffmpeg drawtext renders it fine too.
const TICKER_SEP = '     •     ';

/** The combined ticker text active right now (messages within their windows), or ''. */
function activeTickerText(tt: Timetable, parts: ReturnType<typeof localParts>): string {
  const tk = tt.ticker;
  if (!tk || !tk.enabled || !tk.messages || tk.messages.length === 0) return '';
  const nowMin = parts.hour * 60 + parts.minute;
  return tk.messages
    .filter((mm) => mm.text.trim() && inDailyWindow(nowMin, mm.start, mm.end))
    .map((mm) => mm.text.trim())
    .join(TICKER_SEP);
}

/** The active ticker string for the given instant (used by the renderer to drive the
 *  smooth ffmpeg-side scroll). */
/** The bottom-ticker content for this instant: the normal scrolling ticker, OR a red
 *  prohibited-time message that OVERRIDES it (when the notice is in "ticker" mode), OR
 *  nothing while a full-screen overlay shows. `prohibited` drives the red colour in both
 *  the SVG band and the ffmpeg drawtext. */
export function activeTicker(tt: Timetable, now: Date): { text: string; prohibited: boolean } {
  if (tt.latitude == null || tt.longitude == null) return { text: '', prohibited: false };
  const m = buildModel(tt, now);
  const nowHours = m.parts.hour + m.parts.minute / 60 + m.parts.second / 3600;
  // A full-screen overlay (pre-Iqāmah countdown, during-salah hadith, or a full-screen
  // prohibited notice) takes over the whole screen — hide the scrolling ticker.
  if (activeOverlay(tt, m, nowHours)) return { text: '', prohibited: false };
  // Ticker-mode prohibited window → a red message that overrides any normal ticker,
  // for the whole window (it clears itself when prayer is allowed again).
  if (prohibitedOnTicker(tt) && prohibitedWindow(tt, m, nowHours)) {
    return { text: prohibitedMessage(tt, m), prohibited: true };
  }
  return { text: activeTickerText(tt, m.parts), prohibited: false };
}

/** The colour ffmpeg's drawtext should paint the scrolling ticker, matching the themed
 *  band it scrolls over — the live video draws the text with ffmpeg, so it can't read the
 *  SVG palette and used to be hardcoded white (invisible on the light theme's pale band).
 *  Returns a "#rrggbb" hex; the renderer converts it to ffmpeg's 0xRRGGBB form. */
export function tickerTextColor(tt: Timetable): string {
  // This is the ffmpeg drawtext colour for a LIVE video screen — a completely separate path
  // from the SVG's own `p.text` (which `build()` already derives correctly for the "simple"
  // layout's flat, admin-chosen background). Missing that here meant a video screen kept
  // drawing the classic theme's light ticker text — fine on a dark scene, invisible on
  // Simple's usual white page — while the browser/web-screen preview, which computes its
  // colour from `build()`, looked correct. Same derivation as there, so the two can't drift.
  if (tt.layout === 'simple') {
    const raw = (tt.simpleBg || '').trim();
    const bgHex = /^#?[0-9a-f]{6}$/i.test(raw) ? (raw.startsWith('#') ? raw : `#${raw}`) : '#ffffff';
    return relLuminance(bgHex) > 0.6 ? '#1c2620' : '#f2f6f3';
  }
  return getPalette(tt.themeId, tt.accent).text;
}

/** The upcoming-Iqāmah-change sentence to show right now, or '' — the reminder that used
 *  to sit in its own strip above the ticker and now shares the ticker's band. */
export function iqamahNoticeText(tt: Timetable, now: Date): string {
  const icn = tt.iqamahChangeNotice;
  if (!icn?.enabled) return '';
  try {
    return upcomingIqamahChange(tt, now, icn.daysBefore) ?? '';
  } catch {
    return ''; // a malformed schedule must never take the screen down
  }
}

/**
 * How the bottom band is divided between the red Iqāmah-change reminder and the scrolling
 * ticker.
 *
 * Shared by the SVG and the ffmpeg drawtext for the same reason `tickerLayout` is: the live
 * video's scrolling text is drawn by ffmpeg, which cannot read the SVG, so both sides must
 * derive the geometry from one function or the moving text will run over the reminder.
 *
 * The band stays the FLAT, full-height strip it has always been — the reminder is a red zone
 * at its left, the announcements scroll to its right, and a divider separates them. An
 * earlier attempt made each side a rounded inset card, which read as boxes inside a box and
 * was worse than what it replaced.
 *
 * `reserveW` is the red zone: 0 with no reminder (the band is untouched and the ticker keeps
 * its original full-bleed look AND its original ffmpeg chain), the full width when there is
 * no ticker to share with, and otherwise a slice sized to the sentence. `scroll` is where
 * ffmpeg may draw — after the divider, so the moving text stops at a line you can see rather
 * than appearing to slide underneath the reminder.
 */
export function bottomBandSplit(
  tt: Timetable,
  now: Date,
  W: number,
  H: number,
  hasTicker: boolean,
): {
  y: number;
  bandH: number;
  fs: number;
  notice: string;
  reserveW: number;
  sep: { x: number; w: number } | null;
  scroll: { x: number; w: number } | null;
} {
  const { y, bandH, fs } = tickerLayout(W, H);
  const notice = iqamahNoticeText(tt, now);
  if (!notice) return { y, bandH, fs, notice: '', reserveW: 0, sep: null, scroll: null };
  if (!hasTicker) return { y, bandH, fs, notice, reserveW: W, sep: null, scroll: null };

  const pad = fs * 1.1; // breathing space each side of the sentence
  // Sized to the sentence so the red zone is not much wider than the words in it — the text
  // is centred within it, so a zone forced far wider than its content just looks off-centre.
  const want = approxWidth(notice, fs) + 2 * pad;
  const reserveW = Math.round(clamp(want, W * 0.22, W * 0.58));
  const sepW = Math.max(2, Math.round(bandH * 0.055));
  const gap = clamp(bandH * 0.22, 5, 14); // keeps the moving text off the divider
  const scrollX = Math.round(reserveW + sepW + gap);
  return {
    y,
    bandH,
    fs,
    notice,
    reserveW,
    sep: { x: reserveW, w: sepW },
    scroll: { x: scrollX, w: Math.max(16, W - scrollX) },
  };
}

/** Geometry of the bottom ticker strip — shared by the SVG band and the ffmpeg
 *  drawtext overlay so the moving text lands exactly on the strip. */
export function tickerLayout(_W: number, H: number): { y: number; bandH: number; fs: number } {
  const bandH = clamp(H * 0.07, 30, 92);
  return { y: H - bandH, bandH, fs: clamp(bandH * 0.46, 14, 40) };
}

interface TextOpts {
  size: number;
  fill: string;
  family?: string;
  weight?: number;
  anchor?: 'start' | 'middle' | 'end';
  letter?: number;
  opacity?: number;
  /** marks this text as click-to-edit in the live editor (collected into a sink) */
  editId?: string;
  /** clock/countdown time → the colons blink (dim every other second) like a digital clock */
  blink?: boolean;
}

/**
 * Letter-spacing is dropped for Arabic script, wherever it is asked for.
 *
 * Arabic is cursive: the join between letters is part of the writing, not decoration between
 * glyphs. Spacing it apart is the typographic equivalent of s p e l l i n g a word out, and on a
 * wall it reads as broken rendering rather than as a style.
 *
 * Guarded HERE, in the one helper every string goes through, rather than at each call site. The
 * call sites ask for letter-spacing because it suits the Latin label they were written for, and
 * the same label is Arabic in two of the three languages this app ships — so every site would
 * have to remember, and the Modern table header is the one that did not.
 */
const RTL_SCRIPT = /[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/;

function text(x: number, baseline: number, content: string, o: TextOpts): string {
  if (o.letter && RTL_SCRIPT.test(content)) o = { ...o, letter: 0 };
  const attrs = [
    `x="${x.toFixed(1)}"`,
    `y="${baseline.toFixed(1)}"`,
    `font-family="${o.family ?? FONT_SANS}"`,
    `font-size="${o.size.toFixed(1)}"`,
    `font-weight="${o.weight ?? 400}"`,
    `fill="${o.fill}"`,
    `text-anchor="${o.anchor ?? 'start'}"`,
    o.letter ? `letter-spacing="${o.letter}"` : '',
    o.opacity != null ? `opacity="${o.opacity}"` : '',
    'font-variant-numeric="tabular-nums"',
  ].filter(Boolean);
  if (HOT && o.editId) {
    const w = Math.max(o.size * 1.2, approxWidth(content, o.size) + (o.letter ?? 0) * Math.max(0, content.length - 1));
    const anchor = o.anchor ?? 'start';
    const left = anchor === 'middle' ? x - w / 2 : anchor === 'end' ? x - w : x;
    HOT.push({ id: o.editId, value: content, x: left - o.size * 0.15, y: baseline - o.size * 0.92, w: w + o.size * 0.3, h: o.size * 1.28 });
  }
  let inner = esc(content);
  // Blink the colon(s) by dimming just those glyphs (wrapped in a tspan so the digit
  // positions never move — only its opacity changes between frames).
  if (o.blink && COLON_DIM && inner.includes(':')) {
    inner = inner.split(':').join('<tspan fill-opacity="0.12">:</tspan>');
  }
  return `<text ${attrs.join(' ')}>${inner}</text>`;
}

function rect(x: number, y: number, w: number, h: number, r: number, fill: string, extra = ''): string {
  return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(
    1,
  )}" rx="${r.toFixed(1)}" ry="${r.toFixed(1)}" fill="${fill}" ${extra}/>`;
}

/** A frosted-glass panel: translucent fill + a top sheen + a hairline border. */
function glass(
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  opts: { fill?: string; stroke?: string; sw?: number; glow?: string; raised?: boolean } = {},
): string {
  const baseFill = opts.raised ? (LIGHTUI ? GLASS_RAISED_L : GLASS_RAISED) : LIGHTUI ? GLASS_L : GLASS;
  const fill = opts.fill ?? baseFill;
  const stroke = opts.stroke ?? (LIGHTUI ? HAIR_L : HAIR);
  const sw = opts.sw ?? 1;
  const parts: string[] = [];
  if (opts.glow) {
    // A subtle outer ring (no blur — keeps per-frame rendering cheap for live video).
    parts.push(
      `<rect x="${(x - 2).toFixed(1)}" y="${(y - 2).toFixed(1)}" width="${(w + 4).toFixed(1)}" height="${(h + 4).toFixed(1)}" rx="${(r + 2).toFixed(1)}" fill="none" stroke="${opts.glow}" stroke-width="2" opacity="0.4"/>`,
    );
  }
  parts.push(rect(x, y, w, h, r, fill));
  parts.push(rect(x, y, w, h, r, 'url(#sheen)'));
  parts.push(rect(x, y, w, h, r, 'url(#litsheen)')); // light from the sun/moon falls on the glass
  parts.push(rect(x, y, w, h, r, 'none', `stroke="${stroke}" stroke-width="${sw}"`));
  return parts.join('');
}

/** The masjid brand: an uploaded logo image if provided, else the built-in
 *  dome + mihrab-arch mark in the primary colour. */
function mark(x: number, y: number, size: number, color: string, logo?: string | null): string {
  if (logo) {
    return `<image href="${logo}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${size.toFixed(1)}" height="${size.toFixed(1)}" preserveAspectRatio="xMidYMid meet"/>`;
  }
  const s = size / 48;
  const t = `translate(${x.toFixed(1)},${y.toFixed(1)}) scale(${s.toFixed(3)})`;
  return `<g transform="${t}" fill="${color}">
    <path d="M24 3c1.6 0 3 .6 4 1.6A5.6 5.6 0 0 0 24 14a5.6 5.6 0 0 0 4-1.4A5.8 5.8 0 0 1 24 3Z"/>
    <path d="M12 26c0-8 5.4-12 12-12s12 4 12 12v2H12v-2Z" opacity="0.9"/>
    <path d="M10 28h28v15H10V28Zm10 15V36a4 4 0 0 1 8 0v7h-8Z" opacity="0.55"/>
  </g>`;
}

export interface Row {
  key: string;
  label: string;
  adhan: number | null;
  iqamah: number | null;
  minor?: boolean;
  active?: boolean;
  next?: boolean;
  /** when set (>0) the row is the Nth Jumu'ah → label reads "Jumu'ah 1", "Jumu'ah 2", … */
  jumuahNum?: number;
}

/** The on-screen name for a row: the (localized, overridable) label, plus a Jumu'ah
 *  number when there is more than one Jumu'ah (so two times don't read as Adhan/Iqamah). */
export function rowName(r: Row, L: Record<string, string>): string {
  const base = L[r.label] ?? r.label;
  return r.jumuahNum ? `${base} ${r.jumuahNum}` : base;
}

/** English ordinal: 1 → "1st", 2 → "2nd", 3 → "3rd", … */
function ordinalEn(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
}

export const PRAYER_LABELS: Record<string, Record<string, string>> = {
  en: { fajr: 'Fajr', sunrise: 'Sunrise', sunset: 'Sunset', ishraq: 'Ishrāq', dhuhr: 'Dhuhr', asr: 'Asr', maghrib: 'Maghrib', isha: 'Isha', jumuah: "Jumu'ah", iqamah: 'Iqāmah', athan: 'Adhan', next: 'Next prayer', prayer: 'Prayer' },
  // `sunset` was missing from all three until the Simple column started setting it at 34px
  // directly under an Arabic date — the English word had always been there, just too small to
  // notice.
  ar: { fajr: 'الفجر', sunrise: 'الشروق', sunset: 'الغروب', ishraq: 'الإشراق', dhuhr: 'الظهر', asr: 'العصر', maghrib: 'المغرب', isha: 'العشاء', jumuah: 'الجمعة', iqamah: 'الإقامة', athan: 'الأذان', next: 'الصلاة القادمة', prayer: 'الصلاة' },
  ur: { fajr: 'فجر', sunrise: 'طلوع', sunset: 'غروب', ishraq: 'اشراق', dhuhr: 'ظہر', asr: 'عصر', maghrib: 'مغرب', isha: 'عشاء', jumuah: 'جمعہ', iqamah: 'اقامہ', athan: 'اذان', next: 'اگلی نماز', prayer: 'نماز' },
};

/**
 * The countdown's own words: the unit beside each number, and the line naming what is counted to.
 *
 * Kept apart from PRAYER_LABELS because these are not labels an admin may override — they are
 * grammar. A masjid can rename "Fajr"; it cannot usefully rename the plural of "minute".
 *
 * ## Arabic counts its nouns, and this is the part to be careful with
 *
 * Arabic agreement depends on the number: 3–10 take the plural (٣ ساعات), 11 and above take the
 * singular (١٥ ساعة), and 1 and 2 are normally carried by the noun's own form (ساعة / ساعتان)
 * rather than by a digit at all.
 *
 * This display always shows the digit, because that is the point of a countdown — the number is
 * the big glyph and the word is the small one beside it. So the DUAL is deliberately not used:
 * "2 ساعتان" would say "two" twice. The rule here is the one that is correct and uncontroversial
 * when a digit is present — plural for 3–10, singular otherwise — and a countdown only ever
 * shows 0–23 hours and 0–59 minutes, so nothing falls outside it.
 *
 * Urdu does not inflect منٹ or سیکنڈ for number, and its "until" is a POSTPOSITION: تک follows
 * the thing, where Arabic's حتى precedes it. Hence `until` is a function rather than a prefix
 * string — word order is part of the translation, not something a caller can assume.
 *
 * **Worth a native speaker's eye before this reaches a wall**, which is why it is written out
 * here rather than buried: docs/audit/ACTION_REQUIRED.md §9.8.
 */
interface CountdownWords {
  hour: (n: number) => string;
  minute: (n: number) => string;
  second: (n: number) => string;
  /** The whole "until X" line, because the word's position differs by language. */
  until: (what: string) => string;
  /** "Maghrib Iqamah": one event of one prayer, in the order the language puts them. */
  of: (prayer: string, event: string) => string;
}

/** 3–10 take the plural; 1, 2 and 11+ take the singular. See the note above. */
const arPlural = (n: number, one: string, few: string): string => (n >= 3 && n <= 10 ? few : one);

const COUNTDOWN_WORDS: Record<string, CountdownWords> = {
  en: {
    hour: (n) => (n === 1 ? 'HOUR' : 'HOURS'),
    minute: (n) => (n === 1 ? 'MINUTE' : 'MINUTES'),
    second: (n) => (n === 1 ? 'SECOND' : 'SECONDS'),
    until: (what) => `UNTIL ${what}`,
    of: (prayer, event) => `${prayer} ${event}`,
  },
  ar: {
    hour: (n) => arPlural(n, 'ساعة', 'ساعات'),
    minute: (n) => arPlural(n, 'دقيقة', 'دقائق'),
    second: (n) => arPlural(n, 'ثانية', 'ثوانٍ'),
    until: (what) => `حتى ${what}`,
    // The event comes first and drops its article: إقامة المغرب, not المغرب الإقامة.
    of: (prayer, event) => `${event.replace(/^ال/, '')} ${prayer}`,
  },
  ur: {
    hour: (n) => (n === 1 ? 'گھنٹہ' : 'گھنٹے'),
    minute: () => 'منٹ',
    second: () => 'سیکنڈ',
    // تک is a postposition: it follows what it refers to.
    until: (what) => `${what} تک`,
    of: (prayer, event) => `${prayer} ${event}`,
  },
};

function countdownWords(lang: string): CountdownWords {
  return COUNTDOWN_WORDS[lang] ?? COUNTDOWN_WORDS.en;
}

export function labels(lang: string, overrides?: Record<string, string>): Record<string, string> {
  const base = PRAYER_LABELS[lang] ?? PRAYER_LABELS.en;
  if (!overrides) return base;
  // Only non-empty overrides win, so clearing a custom label restores the default.
  const merged: Record<string, string> = { ...base };
  for (const [k, v] of Object.entries(overrides)) if (typeof v === 'string' && v.trim()) merged[k] = v;
  return merged;
}

/**
 * One jamā'ah of THIS day — the moment a congregation actually lines up.
 *
 * Not the same list as `rows`, and the difference is the whole point. `rows` is the daily
 * TABLE: five prayers, every day, Dhuhr included on a Friday (a masjid still wants to see the
 * Dhuhr time on the wall). But on Friday there is no Dhuhr *jamā'ah* — Jumu'ah stands in for
 * it — and there may be several Jumu'ah jamā'āt. Anything that acts on "a congregation is
 * about to pray / is praying" must key on this, never on `rows`.
 */
export interface Jamaah {
  /** a prayer key, or `'jumuah'` */
  key: string;
  /** when the congregation lines up, decimal hours */
  at: number;
  /** the call that precedes it — a pre-jamā'ah countdown only opens once this has passed.
   *  For Jumu'ah this is the Dhuhr adhan, which is what is called on a Friday. */
  adhan: number | null;
  /** 1-based, set only when the day holds more than one of this key (several Jumu'ah) */
  ordinal?: number;
}

interface Model {
  parts: ReturnType<typeof localParts>;
  times: PrayerTimes;
  rows: Row[];
  activeKey: string | null;
  nextKey: string;
  nextHours: number;
  /** true when nextHours/nextKey point at the CURRENT prayer's Iqāmah (its adhan has
   *  passed, iqamah hasn't) — so the countdown reads "Iqāmah in" and the next prayer
   *  isn't highlighted until this one is over. */
  countdownToIqamah: boolean;
  isFriday: boolean;
  /** configured Jumu'ah time(s), decimal hours, sorted — shown as a separate strip
   *  on every day (NOT part of the daily prayer rows). */
  jumuah: number[];
  /** Today's jamā'āt in order — see `Jamaah`. On Friday, Dhuhr is replaced by the Jumu'ah
   *  times. This is what the pre-jamā'ah countdown and the during-salah window key on. */
  jamaah: Jamaah[];
  /** on Friday, the upcoming Jumu'ah the ring counts down to; null on other days or once
   *  every Jumu'ah time has passed. `adhan` marks the FIRST phase — counting to the Dhuhr
   *  adhan (labeled "Jumu'ah", never "Dhuhr") — before the Jumu'ah jamā'ah countdowns
   *  (1st, then 2nd, …). `ordinal` is the Jumu'ah being headed toward (1-based). */
  nextJumuah: { time: number; ordinal: number; count: number; adhan: boolean } | null;
  /** LAST NIGHT's Isha while it is still running past midnight, in hours on today's clock (so
   *  0.28 is 00:17, and a negative Adhan was before midnight). Null whenever it is over. */
  lateIsha: { adhan: number; iqamah: number | null } | null;
}

/** The longest anything keeps acting on a jamā'ah after its Iqāmah — the blackout and hadith
 *  windows are capped at an hour in validate.ts. */
const AFTER_IQAMAH_HOURS = 1;

/** `lastNight: false` is how the previous day's model is built without looking back again. */
export function buildModel(tt: Timetable, now: Date, lastNight = true): Model {
  const tz = tt.timezone || undefined;
  const parts = localParts(now, tz);
  /**
   * The day's UTC offset, taken at local NOON of the day being drawn — never at the render
   * instant.
   *
   * `prayerTimes` applies one fixed offset to the whole day, and on a DST-transition day the
   * offset at the render instant is not the day's offset. Measured, America/New_York,
   * 2026-03-08 (02:00 → 03:00): rendered at 00:30 or 01:30 the board showed Fajr 04:53,
   * Dhuhr 12:11, Maghrib 18:00; from 03:30 onward the same day read 05:53, 13:11, 19:00.
   * Every time was exactly an hour out for the two hours before the change — and the
   * post-transition values are the correct ones, because every prayer that day happens after
   * the clock moves. So the screen was an hour wrong, twice a year, in the window that ends
   * at Fajr: the countdown, the Iqāmah countdown and the adhan popup all fired against it.
   *
   * Noon is the right anchor for the same reason `zonedNoon` exists, and it makes the live
   * render agree with the two callers that were already correct — `posterModel` and the Fabric
   * timetable feed both anchor at noon, so before this the wall and the phone disagreed.
   */
  const off = timezoneOffsetHours(zonedNoon(parts.year, parts.month, parts.day, tz), tz);
  const method = resolveMethod(tt);
  const times = prayerTimes(parts, tt.latitude!, tt.longitude!, off, method, tt.asrMadhab);

  /**
   * Tomorrow, by the CALENDAR, not by adding 24 hours.
   *
   * A DST day is not 86,400,000 ms long, so the old arithmetic could skip a date outright:
   * 2026-03-07 23:30 EST + 24h lands on 2026-03-09 00:30 EDT, and the "next prayer is
   * tomorrow's Fajr" countdown shown after Isha was then counting to the wrong day's Fajr.
   * Anchored at noon for the same reason as `off` above.
   */
  const tomorrow = zonedNoon(parts.year, parts.month, parts.day + 1, tz);
  const tParts = localParts(tomorrow, tz);
  const tOff = timezoneOffsetHours(tomorrow, tz);
  const tomorrowFajr = prayerTimes(tParts, tt.latitude!, tt.longitude!, tOff, method, tt.asrMadhab).fajr;

  const nowHours = parts.hour + parts.minute / 60 + parts.second / 3600;
  const isFriday = dayOfWeek(now, tz) === 5;
  // Scheduled "from this date onward" Iqamah changes effective on the display's date (the
  // times below, and — when set — the Jumu'ah times, carried forward from the latest entry).
  const sched = resolveSchedule(tt.iqamahSchedule, parts.year, parts.month, parts.day);
  // Jumu'ah times are shown as a SEPARATE strip on EVERY day; they don't replace Dhuhr in
  // the daily table and don't drive the active/next countdown (which always tracks the five
  // daily prayers, Dhuhr included). A scheduled Jumu'ah change replaces the base times.
  const jumuahSrc = sched.jumuah && sched.jumuah.length ? sched.jumuah : tt.jumuah;
  const jumuah = jumuahSrc.map(parseHHMM).filter((x): x is number => x != null).sort((a, b) => a - b);
  const order = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'] as const;
  // Per-prayer Adhan delay: the masjid may call the Adhan a few minutes after the
  // astronomical time. `adj()` gives the DISPLAYED Adhan (astronomical + offset); the
  // real `times` are kept untouched for the sun/moon position.
  const ao = tt.adhanOffsets ?? {};
  const adj = (k: (typeof order)[number]) => times[k] + (ao[k] ?? 0) / 60;
  const eff: Record<string, number> = { ...(times as unknown as Record<string, number>) };
  for (const k of order) eff[k] = adj(k);
  let activeKey: string | null = null;
  let nextKey: string | null = null;
  let nextHours = 0;
  for (const k of order) if (eff[k] <= nowHours) activeKey = k;
  for (const k of order) {
    if (eff[k] > nowHours) {
      nextKey = k;
      nextHours = eff[k];
      break;
    }
  }
  if (!nextKey) {
    nextKey = 'fajr';
    nextHours = tomorrowFajr + (ao.fajr ?? 0) / 60 + 24;
    activeKey = 'isha';
  }
  if (!activeKey) activeKey = 'isha';

  // Override precedence for a prayer's Iqamah on this date: a CSV-imported per-day time
  // (keyed by month-day) wins over a scheduled "from this date" change, which wins over the
  // base rule.
  const dayKey = `${pad2(parts.month)}-${pad2(parts.day)}`;
  const yearRow = tt.iqamahYear?.[dayKey];
  // A clock time written for an Isha near midnight — Adhan 23:50 or 00:17, Iqāmah "00:30" — means
  // the coming midnight, not the one before. Only within three hours of the Adhan, so an AM/PM
  // slip on an ordinary Isha is still treated as the mistake it is (see iqamahLive).
  const pastMidnight = (k: string, adhan: number, h: number): number =>
    k === 'isha' && h < adhan && h + 24 >= adhan && h + 24 - adhan <= 3 ? h + 24 : h;
  const iq = (k: keyof typeof tt.iqamah, adhan: number): number | null => {
    // Maghrib is ALWAYS the calculated sunset adhan + its rule offset — never overridden,
    // since a fixed clock time can't track the drifting sunset. (Any legacy stored Maghrib
    // value is ignored.) Every other prayer takes its per-day / scheduled override when set.
    if (k !== 'maghrib') {
      const ov = yearRow?.[k] ?? (sched as Record<string, string | undefined>)[k];
      const csvH = ov ? parseHHMM(ov) : null;
      if (csvH != null) return pastMidnight(k, adhan, csvH);
    }
    const h = iqamahHours(adhan, tt.iqamah[k]);
    return h == null ? null : pastMidnight(k, adhan, h);
  };
  const rows: Row[] = [];
  rows.push({ key: 'fajr', label: 'fajr', adhan: adj('fajr'), iqamah: iq('fajr', adj('fajr')) });
  if (tt.showSunrise) rows.push({ key: 'sunrise', label: 'sunrise', adhan: times.sunrise, iqamah: null, minor: true });
  // Ishrāq is sunrise plus the masjid's own number of minutes. Like Sunrise it has no Adhan and
  // no jamā'ah, so it is a display row only and stays out of `order` — nothing counts down to it
  // and it never becomes the "next" prayer.
  if (tt.ishraqMinutes > 0) {
    rows.push({ key: 'ishraq', label: 'ishraq', adhan: times.sunrise + tt.ishraqMinutes / 60, iqamah: null, minor: true });
  }
  rows.push({ key: 'dhuhr', label: 'dhuhr', adhan: adj('dhuhr'), iqamah: iq('dhuhr', adj('dhuhr')) });
  rows.push({ key: 'asr', label: 'asr', adhan: adj('asr'), iqamah: iq('asr', adj('asr')) });
  rows.push({ key: 'maghrib', label: 'maghrib', adhan: adj('maghrib'), iqamah: iq('maghrib', adj('maghrib')) });
  rows.push({ key: 'isha', label: 'isha', adhan: adj('isha'), iqamah: iq('isha', adj('isha')) });

  // Highlight/countdown fix: while a prayer's Adhan has passed but its Iqāmah hasn't,
  // THAT prayer stays the focus — count down to its Iqāmah, and don't promote the next
  // prayer yet. Only once the Iqāmah passes does the upcoming prayer become "next".
  let countdownToIqamah = false;
  /**
   * An Iqāmah counts only while its OWN prayer's time lasts: from its Adhan to the next prayer's.
   *
   * A Fajr Iqāmah set to 6:25 PM — an AM/PM slip, and nothing on a phone's time picker stops one —
   * held the whole morning: at 6:49 AM the screen counted down eleven and a half hours "until
   * Iqāmah" instead of to Dhuhr's Adhan, and at 6:25 PM it would have run a Fajr Iqāmah countdown,
   * blacked out for a Fajr salah and sounded the Iqāmah. The time still shows in the table, where
   * the admin can see it and put it right; it just drives nothing that a congregation acts on.
   */
  const nextAdhanAfter: Record<string, number> = {};
  order.forEach((k, i) => {
    nextAdhanAfter[k] = i + 1 < order.length ? eff[order[i + 1]] : tomorrowFajr + (ao.fajr ?? 0) / 60 + 24;
  });
  const iqamahLive = (r: Row): boolean =>
    r.adhan != null && r.iqamah != null && r.iqamah >= r.adhan && r.iqamah < (nextAdhanAfter[r.key] ?? Infinity);
  const inWindow = rows.find((r) => iqamahLive(r) && r.adhan! <= nowHours && nowHours < r.iqamah!);
  if (inWindow) {
    nextKey = inWindow.key;
    nextHours = inWindow.iqamah!;
    countdownToIqamah = true;
  }

  // A prayer's time is over once the next one begins — for Fajr that's Sunrise, so stop
  // highlighting Fajr from Sunrise onward (until then no prayer is "active", which is
  // correct: the ring just counts down to Dhuhr).
  if (activeKey === 'fajr' && !countdownToIqamah && nowHours >= times.sunrise) activeKey = null;

  // In a northern summer Isha comes after midnight, and at 00:00 this model starts a new day whose
  // own Isha is the FOLLOWING night's. Without looking back, the Isha people are waiting for was
  // simply gone: no countdown, no pop-up, no sound. So until Fajr, last night's still counts.
  let lateIsha: Model['lateIsha'] = null;
  if (lastNight && nowHours < eff.fajr) {
    const prev = buildModel(tt, zonedNoon(parts.year, parts.month, parts.day - 1, tz), false);
    const adhan = prev.rows.find((r) => r.key === 'isha')!.adhan! - 24;
    const jam = prev.jamaah.find((j) => j.key === 'isha');
    const iqamah = jam ? jam.at - 24 : null;
    // Where the sun never sets far enough, Isha and Fajr are worked out as the same moment; then
    // there is no Isha left to wait for that Fajr does not already cover.
    if (adhan < eff.fajr && Math.max(adhan, iqamah ?? adhan) > -AFTER_IQAMAH_HOURS) lateIsha = { adhan, iqamah };
  }
  if (lateIsha && nowHours < lateIsha.adhan) {
    activeKey = 'maghrib';
    nextKey = 'isha';
    nextHours = lateIsha.adhan;
  } else if (lateIsha?.iqamah != null && nowHours < lateIsha.iqamah) {
    nextKey = 'isha';
    nextHours = lateIsha.iqamah;
    countdownToIqamah = true;
  }

  const dhuhrAdhan = adj('dhuhr');
  const asrAdhan = eff['asr'];

  /**
   * The jamā'āt of this day, which on a Friday are NOT the five rows.
   *
   * Derived here, once, because three different things acted on "a congregation is about to
   * pray" and all of them read `rows` — so on a Friday all three were wrong in the same way:
   * the full-screen pre-Iqāmah countdown announced DHUHR IQĀMAH while the ring beside it
   * correctly said Jumu'ah, the salah blackout blacked the wall out for a Dhuhr jamā'ah that
   * was not happening, and neither of them fired for the actual Jumu'ah — not the first one,
   * and not the second. Measured on a real Friday before this existed: 12:57–13:07 the screen
   * counted down to a Dhuhr Iqāmah, 13:08–13:22 it went black for it, and the two Jumu'ah
   * jamā'āt at 13:15 and 14:00 got nothing at all.
   *
   * Dhuhr is dropped only when there is a Jumu'ah to stand in for it: a masjid with no Jumu'ah
   * configured still prays Dhuhr on a Friday, and must keep its countdown.
   *
   * Deliberately NOT bounded to the midday window the way the ring bounds `nextJumuah`. The
   * ring makes an exclusive claim about the next event, so a mistyped 03:00 Jumu'ah there would
   * hide Asr, Maghrib and Isha for the rest of the day; this list only opens a window a few
   * minutes wide, so the same typo shows a brief overlay at the wrong time — visible, and
   * obviously the configuration rather than the app.
   */
  const jamaah: Jamaah[] = [];
  for (const r of rows) {
    if (r.adhan == null || r.iqamah == null) continue; // Sunrise has no jamā'ah
    if (!iqamahLive(r)) continue; // an Iqāmah outside its prayer's time — see iqamahLive
    if (isFriday && r.key === 'dhuhr' && jumuah.length) continue;
    jamaah.push({ key: r.key, at: r.iqamah, adhan: r.adhan });
  }
  if (isFriday && jumuah.length) {
    for (let i = 0; i < jumuah.length; i++) {
      jamaah.push({
        key: 'jumuah',
        at: jumuah[i],
        adhan: dhuhrAdhan,
        ...(jumuah.length > 1 ? { ordinal: i + 1 } : {}),
      });
    }
  }
  jamaah.sort((a, b) => a.at - b.at);

  // On Friday, Jumu'ah stands in for the Dhuhr jamā'ah, so the next-prayer ring counts down —
  // in order — to the Dhuhr ADHAN (labeled "Jumu'ah"), then the 1st Jumu'ah jamā'ah, then the
  // 2nd, … and NEVER shows "Dhuhr". This holds even inside the zawāl (prohibited) window just
  // before the adhan: the ring keeps the Jumu'ah label while the render layers the red
  // "Prohibited time" styling on top, so it reads "…UNTIL JUMU'AH ADHAN", never "…DHUHR ADHAN".
  // But it must NOT hijack the rest of the day: phase 1 fires only when the Dhuhr adhan is the
  // next event (nothing non-Dhuhr comes first — so a pre-Fajr render still counts to Fajr), and
  // a Jumu'ah only wins inside the MIDDAY window (at/after the adhan, no later than Asr) — so a
  // mistyped evening Jumu'ah can't shadow Asr/Maghrib/Isha. It overrides a Dhuhr-Iqāmah
  // countdown, but not another prayer's Iqāmah window. The daily TABLE still tracks the five
  // prayers (Dhuhr stays active through midday); only the ring switches.
  let nextJumuah: Model['nextJumuah'] = null;
  if (isFriday && jumuah.length) {
    // The next daily prayer that ISN'T Dhuhr (bounds phase 1 so it can't fire before Fajr).
    let nnKey = 'fajr';
    let nnHours = tomorrowFajr + (ao.fajr ?? 0) / 60 + 24;
    for (const k of order) {
      if (k !== 'dhuhr' && eff[k] > nowHours) {
        nnKey = k;
        nnHours = eff[k];
        break;
      }
    }
    const canTake = !countdownToIqamah || inWindow?.key === 'dhuhr';
    const upcoming = jumuah.filter((t) => t > nowHours);
    if (canTake && nowHours < dhuhrAdhan && dhuhrAdhan <= nnHours) {
      // Phase 1: before the Dhuhr adhan — count to it, labeled "Jumu'ah" (Dhuhr becomes Jumu'ah
      // on Friday). ordinal 1 = heading toward the 1st Jumu'ah next.
      nextJumuah = { time: dhuhrAdhan, ordinal: 1, count: jumuah.length, adhan: true };
      nextHours = dhuhrAdhan;
      countdownToIqamah = false;
    } else if (canTake && nowHours >= dhuhrAdhan && upcoming.length && upcoming[0] <= asrAdhan) {
      // Phase 2+: after the adhan — count to the upcoming Jumu'ah jamā'ah (1st, then 2nd, …),
      // but only within the midday window (a Jumu'ah after Asr is a typo, not the jamā'ah).
      // "After the adhan" has to be asked: from midnight to Fajr phase 1 declines because Fajr is
      // next, and this then counted ten hours to Jumu'ah straight past it, every Friday.
      nextJumuah = { time: upcoming[0], ordinal: jumuah.indexOf(upcoming[0]) + 1, count: jumuah.length, adhan: false };
      nextHours = upcoming[0];
      countdownToIqamah = false;
    } else if (nextKey === 'dhuhr') {
      // We'd otherwise point at Dhuhr — skip it (never count to Dhuhr on a Jumu'ah day) and
      // target the next non-Dhuhr prayer instead.
      nextKey = nnKey;
      nextHours = nnHours;
      countdownToIqamah = false;
    }
  }

  for (const r of rows) {
    if (r.key === activeKey) r.active = true;
    // When the ring is counting to a Jumu'ah, no daily row is the "next" one.
    if (!nextJumuah && r.key === nextKey) r.next = true;
  }
  return { parts, times, rows, activeKey, nextKey, nextHours, countdownToIqamah, isFriday, jumuah, jamaah, nextJumuah, lateIsha };
}

/** One prayer line for the public web widget. */
export interface WidgetRow {
  key: string;
  /** display name (localized + Jumu'ah-numbered) */
  label: string;
  /** Arabic gloss shown beside the label (omitted when the widget language is Arabic) */
  sub?: string;
  /** "h:mm" formatted Adhan time (or null) */
  adhan: string | null;
  /** "h:mm" formatted Iqamah time (or null) */
  iqamah: string | null;
  active: boolean;
  next: boolean;
}
export interface WidgetData {
  masjidName: string;
  hijri: string;
  gregorian: string;
  timeFormat: TimeFormat;
  language: Lang;
  /** RTL languages render the widget right-to-left */
  rtl: boolean;
  rows: WidgetRow[];
}

/** Compute today's prayer + Jumu'ah times for the embeddable widget (just the times,
 *  not the full TV scene). Sunrise and other "minor" rows are omitted. */
export function widgetData(tt: Timetable, now: Date): WidgetData {
  const m = buildModel(tt, now);
  const L = labels(tt.language, tt.labels);
  const lang = (tt.language || 'en') as Lang;
  return {
    masjidName: tt.masjidName || 'Our Masjid',
    hijri: hijri(m.parts, tt.language, tt.hijriOffset ?? 0),
    gregorian: gregorian(m.parts, tt.language, tt.gregorianOffset ?? 0),
    timeFormat: tt.timeFormat,
    language: lang,
    rtl: lang === 'ar' || lang === 'ur',
    rows: [
      ...m.rows
        .filter((r) => !r.minor) // drop Sunrise — widget shows the 5 prayers + Jumu'ah
        .map((r) => ({
          key: r.key,
          label: rowName(r, L),
          adhan: r.adhan != null ? fmtShort(r.adhan, tt.timeFormat) : null,
          iqamah: r.iqamah != null ? fmtShort(r.iqamah, tt.timeFormat) : null,
          active: !!r.active,
          next: !!r.next,
        })),
      // Jumu'ah as separate entries (every day), numbered when there's more than one.
      ...m.jumuah.map((t, i) => ({
        key: `jumuah${i + 1}`,
        label: (L.jumuah ?? "Jumu'ah") + (m.jumuah.length > 1 ? ` ${i + 1}` : ''),
        adhan: null,
        iqamah: fmtShort(t, tt.timeFormat),
        active: false,
        next: m.nextJumuah?.ordinal === i + 1,
      })),
    ],
  };
}

/** One day in the widget's week table (Adhan times for the five prayers). */
export interface WidgetDay {
  iso: string;
  dow: string;
  dayLabel: string;
  isToday: boolean;
  isFocus: boolean;
  fajr: string;
  dhuhr: string;
  asr: string;
  maghrib: string;
  isha: string;
}
/** The interactive web widget's data: the focus day's full card + a Mon–Sun week table. */
export interface WidgetPayload {
  masjidName: string;
  timezone: string;
  language: Lang;
  rtl: boolean;
  timeFormat: TimeFormat;
  focus: {
    iso: string;
    gregorian: string;
    hijri: string;
    isToday: boolean;
    rows: WidgetRow[];
    next: { label: string; inSeconds: number } | null;
  };
  week: { startIso: string; endIso: string; label: string; days: WidgetDay[] };
}

const isoOf = (y: number, mo: number, d: number) => `${y}-${pad2(mo)}-${pad2(d)}`;
function parseIsoDate(s?: string): { y: number; m: number; d: number } | null {
  const m = s ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim()) : null;
  if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3];
  return mo >= 1 && mo <= 12 && d >= 1 && d <= 31 ? { y, m: mo, d } : null;
}
/** The Monday (UTC Y-M-D) of the week containing the given date. */
function mondayOf(y: number, mo: number, d: number): { y: number; m: number; d: number } {
  const base = new Date(Date.UTC(y, mo - 1, d, 12));
  const back = (base.getUTCDay() + 6) % 7; // days since Monday (0=Sun…6=Sat)
  const mon = new Date(Date.UTC(y, mo - 1, d - back, 12));
  return { y: mon.getUTCFullYear(), m: mon.getUTCMonth() + 1, d: mon.getUTCDate() };
}

/** Rich payload for the interactive web widget. `opts.date` (YYYY-MM-DD) sets the
 *  card's focus day; `opts.weekStart` (any date in the week) sets the week table. Both
 *  default to today so a plain `/w/<id>.json` still returns today + this week. */
export function widgetPayload(tt: Timetable, now: Date, opts: { date?: string; weekStart?: string } = {}): WidgetPayload {
  const tz = tt.timezone || undefined;
  const L = labels(tt.language, tt.labels);
  const lang = (tt.language || 'en') as Lang;
  const method = resolveMethod(tt);
  const hasLoc = tt.latitude != null && tt.longitude != null;
  // Per-prayer Adhan delay, needed here because the week table below computes its own times
  // rather than going through buildModel — see the note on `wf`.
  const ao = tt.adhanOffsets ?? {};
  const today = localParts(now, tz);

  const fd = parseIsoDate(opts.date);
  const isToday = !fd || (fd.y === today.year && fd.m === today.month && fd.d === today.day);
  // Anchor a non-today focus at LOCAL noon (not 12:00 UTC) so the focus card lands on the
  // intended calendar date even in UTC+13/+14 zones (a UTC-noon instant rolls to the next day).
  const focusDate = isToday ? now : zonedNoon(fd!.y, fd!.m, fd!.d, tz);
  const fParts = localParts(focusDate, tz);

  let rows: WidgetRow[] = [];
  let next: { label: string; inSeconds: number } | null = null;
  if (hasLoc) {
    const fm = buildModel(tt, focusDate);
    const nowHours = fm.parts.hour + fm.parts.minute / 60 + fm.parts.second / 3600;
    rows = [
      ...fm.rows.map((r) => ({
        key: r.key,
        label: rowName(r, L),
        sub: lang !== 'ar' ? PRAYER_LABELS.ar[r.key] ?? '' : '',
        adhan: r.adhan != null ? fmtShort(r.adhan, tt.timeFormat) : null,
        iqamah: r.iqamah != null ? fmtShort(r.iqamah, tt.timeFormat) : null,
        active: isToday && !!r.active,
        next: isToday && !!r.next,
      })),
      ...fm.jumuah.map((t, i) => ({
        key: `jumuah${i + 1}`,
        label: (L.jumuah ?? "Jumu'ah") + (fm.jumuah.length > 1 ? ` ${i + 1}` : ''),
        sub: lang !== 'ar' ? PRAYER_LABELS.ar.jumuah : '',
        adhan: null,
        iqamah: fmtShort(t, tt.timeFormat),
        active: false,
        // On Friday the ring counts to a Jumu'ah — highlight that row as "next" here too.
        next: isToday && fm.nextJumuah?.ordinal === i + 1,
      })),
    ];
    if (isToday) {
      const jm = fm.nextJumuah;
      const jLabel = (L.jumuah ?? "Jumu'ah") + (jm && jm.count > 1 ? ` ${jm.ordinal}` : '');
      const nr = fm.rows.find((r) => r.next) ?? fm.rows[0];
      next = {
        label: jm ? jLabel : rowName(nr, L),
        inSeconds: Math.max(0, Math.round((fm.nextHours - nowHours) * 3600)),
      };
    }
  }

  const anchor = parseIsoDate(opts.weekStart) ?? fd ?? { y: today.year, m: today.month, d: today.day };
  const mon = mondayOf(anchor.y, anchor.m, anchor.d);
  const dow = new Intl.DateTimeFormat(lang, { weekday: 'short', timeZone: 'UTC' });
  const focusIso = isoOf(fParts.year, fParts.month, fParts.day);
  const days: WidgetDay[] = [];
  for (let i = 0; i < 7; i++) {
    const dObj = zonedNoon(mon.y, mon.m, mon.d + i, tz);
    const dp = localParts(dObj, tz);
    const lbl = new Date(Date.UTC(dp.year, dp.month - 1, dp.day, 12));
    const iso = isoOf(dp.year, dp.month, dp.day);
    const times = hasLoc ? prayerTimes(dp, tt.latitude!, tt.longitude!, timezoneOffsetHours(dObj, tz), method, tt.asrMadhab) : null;
    /**
     * The DISPLAYED Adhan, offsets included — the same value the focus card shows.
     *
     * These are raw astronomical times, and the card above them comes from `buildModel`, which
     * adds `tt.adhanOffsets`. So a masjid that calls the Adhan five minutes after the
     * astronomical time got a widget whose card said 5:19 and whose week table said 5:14 for the
     * same prayer on the same day, side by side on one page, with nothing to say which was
     * meant. Whichever a visitor believed, half the page was wrong.
     */
    const wf = (k: keyof typeof ao, h: number | undefined) =>
      times && h != null ? fmtShort(h + (ao[k] ?? 0) / 60, tt.timeFormat) : '—';
    days.push({
      iso,
      dow: dow.format(lbl),
      dayLabel: `${dow.format(lbl)} ${dp.day}`,
      isToday: dp.year === today.year && dp.month === today.month && dp.day === today.day,
      isFocus: iso === focusIso,
      fajr: wf('fajr', times?.fajr), dhuhr: wf('dhuhr', times?.dhuhr), asr: wf('asr', times?.asr),
      maghrib: wf('maghrib', times?.maghrib), isha: wf('isha', times?.isha),
    });
  }
  const rangeFmt = new Intl.DateTimeFormat(lang, { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const endObj = new Date(Date.UTC(mon.y, mon.m - 1, mon.d + 6, 12));

  return {
    masjidName: tt.masjidName || 'Our Masjid',
    timezone: tt.timezone || '',
    language: lang,
    rtl: lang === 'ar' || lang === 'ur',
    timeFormat: tt.timeFormat,
    focus: {
      iso: focusIso,
      gregorian: gregorian(fParts, tt.language, tt.gregorianOffset ?? 0),
      hijri: hijri(fParts, tt.language, tt.hijriOffset ?? 0),
      isToday,
      rows,
      next,
    },
    week: {
      startIso: isoOf(mon.y, mon.m, mon.d),
      endIso: isoOf(endObj.getUTCFullYear(), endObj.getUTCMonth() + 1, endObj.getUTCDate()),
      label: `${rangeFmt.format(new Date(Date.UTC(mon.y, mon.m - 1, mon.d, 12)))} – ${rangeFmt.format(endObj)}`,
      days,
    },
  };
}

/** Where the sun/moon sits right now (an arc across the sky) + day/night. */
interface Celestial {
  isDay: boolean;
  x: number;
  y: number;
}
function celestialPos(times: PrayerTimes, nowHours: number, W: number, H: number, P: number): Celestial {
  const { sunrise, sunset } = times;
  const isDay = nowHours >= sunrise && nowHours < sunset;
  let t: number;
  if (isDay) {
    t = clamp((nowHours - sunrise) / Math.max(0.1, sunset - sunrise), 0, 1);
  } else {
    const span = sunrise + 24 - sunset;
    const elapsed = nowHours >= sunset ? nowHours - sunset : nowHours + 24 - sunset;
    t = clamp(elapsed / Math.max(0.1, span), 0, 1);
  }
  const left = P + W * 0.08;
  const right = W - P - W * 0.08;
  const x = left + t * (right - left);
  // Landscape: a wide arc across the upper sky (sits in the gaps between cards).
  // Portrait has no such gaps, so keep it small and high near the very top, where it
  // reads as a soft sky glow rather than a bright blob sitting on a card.
  const portrait = H > W;
  const y = portrait ? H * 0.05 - Math.sin(t * Math.PI) * H * 0.015 : H * 0.34 - Math.sin(t * Math.PI) * H * 0.2;
  return { isDay, x, y };
}

/** Shared <defs>. The celestial glow is centred on the sun/moon position. */
function defs(p: Palette, hasImage: boolean, cel: Celestial, W: number, H: number): string {
  const glowColor = cel.isDay ? '#ffd98a' : '#cdd9f2';
  const cxPct = ((cel.x / W) * 100).toFixed(1);
  const cyPct = ((cel.y / H) * 100).toFixed(1);
  return `<defs>
    <radialGradient id="scene" cx="50%" cy="-10%" r="130%">
      <stop offset="0%" stop-color="${p.bg2}"/>
      <stop offset="55%" stop-color="${p.bg}"/>
      <stop offset="100%" stop-color="${p.bg}"/>
    </radialGradient>
    <radialGradient id="cglow" cx="${cxPct}%" cy="${cyPct}%" r="60%">
      <stop offset="0%" stop-color="${hexToRgba(glowColor, cel.isDay ? 0.4 : 0.28)}"/>
      <stop offset="45%" stop-color="${hexToRgba(p.primary, 0.12)}"/>
      <stop offset="100%" stop-color="${hexToRgba(p.primary, 0)}"/>
    </radialGradient>
    <radialGradient id="suncorona" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="${hexToRgba('#fff3cc', 0.34)}"/>
      <stop offset="34%" stop-color="${hexToRgba('#ffd98a', 0.16)}"/>
      <stop offset="66%" stop-color="${hexToRgba('#ffc869', 0.05)}"/>
      <stop offset="100%" stop-color="${hexToRgba('#ffc869', 0)}"/>
    </radialGradient>
    <radialGradient id="sun" cx="50%" cy="48%" r="50%">
      <stop offset="0%" stop-color="#fff7db"/>
      <stop offset="48%" stop-color="#ffe7a3"/>
      <stop offset="82%" stop-color="#ffd277"/>
      <stop offset="100%" stop-color="${hexToRgba('#f6c256', 0.85)}"/>
    </radialGradient>
    <radialGradient id="sunray" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="${hexToRgba('#ffe9b0', 0.35)}"/>
      <stop offset="100%" stop-color="${hexToRgba('#ffe9b0', 0)}"/>
    </radialGradient>
    <radialGradient id="moon" cx="38%" cy="34%" r="68%">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="55%" stop-color="#dde4f4"/>
      <stop offset="100%" stop-color="#b6c2dc"/>
    </radialGradient>
    <radialGradient id="moonglow" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="${hexToRgba('#cdd9f2', 0.45)}"/>
      <stop offset="60%" stop-color="${hexToRgba('#cdd9f2', 0.12)}"/>
      <stop offset="100%" stop-color="${hexToRgba('#cdd9f2', 0)}"/>
    </radialGradient>
    <linearGradient id="sheen" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="rgba(255,255,255,0.18)"/>
      <stop offset="42%" stop-color="rgba(255,255,255,0.03)"/>
      <stop offset="100%" stop-color="rgba(255,255,255,0)"/>
    </linearGradient>
    <linearGradient id="litsheen" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${hexToRgba(glowColor, cel.isDay ? 0.22 : 0.14)}"/>
      <stop offset="55%" stop-color="${hexToRgba(glowColor, 0)}"/>
      <stop offset="100%" stop-color="${hexToRgba(glowColor, 0)}"/>
    </linearGradient>
    <linearGradient id="clockg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${p.light ? p.text : lighten(p.text, 0.3)}"/>
      <stop offset="100%" stop-color="${p.textDim}"/>
    </linearGradient>
    <linearGradient id="scrim" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${hexToRgba(p.bg, 0.62)}"/>
      <stop offset="50%" stop-color="${hexToRgba(p.bg, 0.52)}"/>
      <stop offset="100%" stop-color="${hexToRgba(p.bg, 0.8)}"/>
    </linearGradient>
    ${hasImage ? FROST_FILTER : ''}
    <pattern id="khatam" width="58" height="58" patternUnits="userSpaceOnUse">
      <g fill="none" stroke="${p.pattern}" stroke-width="1" opacity="0.05">
        <path d="M0 0 L58 58 M58 0 L0 58"/>
        <rect x="15" y="15" width="28" height="28" transform="rotate(45 29 29)"/>
      </g>
    </pattern>
  </defs>`;
}

/** A whisper-soft sunburst: thin tapered rays that fade out via the #sunray
 *  gradient. Kept very subtle (low opacity, short) so it reads as a gentle shimmer,
 *  not hard spikes. Blur-free, so each video frame stays cheap to rasterize. */
function sunburst(cx: number, cy: number, r: number): string {
  const N = 12;
  const inner = r * 1.2;
  const out: string[] = [`<g opacity="0.16">`];
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    const long = i % 2 === 0;
    const len = inner + r * (long ? 1.7 : 1.0);
    const halfBase = r * 0.09;
    const tx = cx + Math.cos(a) * len;
    const ty = cy + Math.sin(a) * len;
    const px = Math.cos(a + Math.PI / 2);
    const py = Math.sin(a + Math.PI / 2);
    const b1x = cx + Math.cos(a) * inner + px * halfBase;
    const b1y = cy + Math.sin(a) * inner + py * halfBase;
    const b2x = cx + Math.cos(a) * inner - px * halfBase;
    const b2y = cy + Math.sin(a) * inner - py * halfBase;
    out.push(
      `<path d="M${b1x.toFixed(1)} ${b1y.toFixed(1)} L${tx.toFixed(1)} ${ty.toFixed(1)} L${b2x.toFixed(1)} ${b2y.toFixed(1)} Z" fill="url(#sunray)" opacity="${long ? 1 : 0.6}"/>`,
    );
  }
  out.push(`</g>`);
  return out.join('');
}

/**
 * How much of the sun's or moon's hard body reaches the eye.
 *
 * ## Why this is not 1
 *
 * The body travels an arc across the scene by time of day, and it is drawn BEHIND the glass
 * cards. The comment that used to sit here said it rides "in the open sky between the cards" —
 * it does not, and in the Modern design there is barely any open sky: the arc's midday height
 * puts it inside the header band, and at roughly t=0.6 its x lands exactly where the clock's
 * digits begin. At full strength the disc then sits behind the most-read element on the screen
 * and takes the contrast out of it. Measured on a television: on a 24-hour dark-theme screen at
 * 13:58 the disc covered the "1" outright.
 *
 * Fixing it by moving the arc was the obvious idea and the wrong one. There is nowhere to move
 * it to — the body crosses SOME card for nearly the whole day, so an arc that avoids the clock
 * just lands on the table or the ring instead. Haloing the text underneath has the same problem
 * in reverse: it would mean haloing most of the screen.
 *
 * So the body is dimmed instead, which is also what it should have looked like all along. A
 * bright object behind frosted glass reads as a diffuse glow, not as a hard disc with a crisp
 * edge. Opacity stands in for that diffusion because a real blur filter is the single most
 * expensive thing this renderer can do (see docs/RENDER_PERFORMANCE.md — gradients alone are 85%
 * of rasterisation).
 *
 * 0.4 was chosen by rendering 1.0 / 0.4 / 0.25 / none at the worst-case minute and looking: at
 * 0.4 the sun still reads as the sun and the digits read cleanly through it; by 0.25 it is a
 * faint smudge and the sky loses its anchor. The corona, the ray shimmer and #cglow are left at
 * full strength — they are already soft and low-contrast, and they are what carries the warmth.
 */
const BODY_THROUGH_GLASS = 0.4;

/** The sun (day) or moon (night). Soft edges come from gradient fades, not a blur
 *  filter. The sun is a gentle warm orb with a faint corona + the lightest ray
 *  shimmer; the glow it casts onto the glass comes from #cglow + #litsheen. */
function celestialBody(cel: Celestial, W: number, H: number): string {
  const r = Math.min(W, H) * (H > W ? 0.028 : 0.04);
  const cx = cel.x.toFixed(1);
  const cy = cel.y.toFixed(1);
  if (cel.isDay) {
    return (
      `<circle cx="${cx}" cy="${cy}" r="${(r * 3.0).toFixed(1)}" fill="url(#suncorona)"/>` +
      sunburst(cel.x, cel.y, r) +
      `<circle cx="${cx}" cy="${cy}" r="${(r * 1.0).toFixed(1)}" fill="url(#sun)" opacity="${BODY_THROUGH_GLASS}"/>`
    );
  }
  // The moon's disc and its craters dim together, or the craters would float free of it.
  return (
    `<circle cx="${cx}" cy="${cy}" r="${(r * 2.6).toFixed(1)}" fill="url(#moonglow)"/>` +
    `<g opacity="${BODY_THROUGH_GLASS}">` +
    `<circle cx="${cx}" cy="${cy}" r="${r.toFixed(1)}" fill="url(#moon)"/>` +
    // a couple of faint craters for a less "fake" moon
    `<circle cx="${(cel.x - r * 0.3).toFixed(1)}" cy="${(cel.y - r * 0.25).toFixed(1)}" r="${(r * 0.16).toFixed(1)}" fill="rgba(120,135,165,0.22)"/>` +
    `<circle cx="${(cel.x + r * 0.28).toFixed(1)}" cy="${(cel.y + r * 0.18).toFixed(1)}" r="${(r * 0.12).toFixed(1)}" fill="rgba(120,135,165,0.18)"/>` +
    `<circle cx="${(cel.x + r * 0.05).toFixed(1)}" cy="${(cel.y + r * 0.4).toFixed(1)}" r="${(r * 0.09).toFixed(1)}" fill="rgba(120,135,165,0.16)"/>` +
    `</g>`
  );
}

/** Barely-there light shafts spilling from the sun/moon across the scene, so the
 *  light just softly falls over the glass. Extremely low opacity; no blur. */
function lightBeams(cel: Celestial, W: number, H: number): string {
  const color = cel.isDay ? '#ffe9b0' : '#c9d6f0';
  const baseA = cel.isDay ? 0.022 : 0.014;
  const out: string[] = [`<g>`];
  // two soft beams fanning toward the lower part of the screen
  const spread = [-0.16, 0.2];
  for (let i = 0; i < spread.length; i++) {
    const ang = Math.PI / 2 + spread[i]; // mostly downward
    const len = H * 1.2;
    const tipx = cel.x + Math.cos(ang) * len;
    const tipy = cel.y + Math.sin(ang) * len;
    const halfBase = Math.min(W, H) * 0.04;
    const px = Math.cos(ang + Math.PI / 2) * halfBase;
    const py = Math.sin(ang + Math.PI / 2) * halfBase;
    const wideEnd = Math.min(W, H) * 0.13;
    const wx = Math.cos(ang + Math.PI / 2) * wideEnd;
    const wy = Math.sin(ang + Math.PI / 2) * wideEnd;
    out.push(
      `<path d="M${(cel.x + px).toFixed(1)} ${(cel.y + py).toFixed(1)} L${(tipx + wx).toFixed(1)} ${(tipy + wy).toFixed(1)} L${(tipx - wx).toFixed(1)} ${(tipy - wy).toFixed(1)} L${(cel.x - px).toFixed(1)} ${(cel.y - py).toFixed(1)} Z" fill="${hexToRgba(color, baseA)}"/>`,
    );
  }
  out.push(`</g>`);
  return out.join('');
}

// English ordinals for the Jumu'ah label (1st, 2nd, …); other languages use a number.
const JUMUAH_ORD = ['1st', '2nd', '3rd', '4th', '5th'];

// ── Display widgets ──────────────────────────────────────────────────────────
// One design (see layoutReference), faithfully modelled on the reference: brand
// top-left, live clock top-right, a circular NEXT-PRAYER countdown ring, the prayer
// table (bilingual) on the right, and a Jumu'ah bar across the bottom. Every widget
// draws into a box {x,y,w,h} over the sky scene, whose sun/moon glow shows through.
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
interface Ctx {
  p: Palette;
  L: Record<string, string>;
  logo: string | null;
  timeFormat: string;
  lang: string;
  masjidName: string;
  location: string;
  clock: ClockText;
  secStr: string;
  showSeconds: boolean;
  /**
   * The seconds are IN `clock.time` already, so nothing should draw `secStr` beside it.
   *
   * Both halves of this are load-bearing and they are set together in `build`: `clock` is
   * formatted with seconds only when this is true, and every site that draws the small stacked
   * seconds checks it. Setting one without the other either loses the seconds or prints them
   * twice.
   */
  secondsInline: boolean;
  greg: string;
  hij: string;
  nextLabel: string;
  /** the "1st"/"2nd" ordinal shown on its own line above a numbered Jumu'ah label; '' otherwise */
  nextOrdinal: string;
  nextArabic: string;
  eventWord: string;
  /** What the countdown runs to, prayer included — for a design with no ring to name it. */
  nextEvent: string;
  /** whole seconds until the next event (Adhan/Iqāmah) — drives the H/M/S countdown */
  remainingSec: number;
  ringProgress: number;
  showLogo: boolean;
  showName: boolean;
  showDates: boolean;
  showCountdown: boolean;
  showSunrise: boolean;
  /** Active zawāl (pre-Dhuhr) prohibited-to-pray window — the ring reframes itself as a
   *  "Prohibited time" notice counting down to when prayer is allowed again (Dhuhr). */
  prohibited?: boolean;
  /** 1 Hz on/off toggle (even second) — used to flash the prohibited-time ring. */
  flash?: boolean;
}

/** Brand panel: logo, masjid name, and a small uppercase location line under it. */
function panelHeader(b: Box, c: Ctx): string {
  const out: string[] = [];
  out.push(glass(b.x, b.y, b.w, b.h, clamp(Math.min(b.w, b.h) * 0.16, 10, 34), { raised: true }));
  const pad = b.w * 0.055;
  const midY = b.y + b.h / 2;
  // Logo-only mode (name hidden): center a larger mark and stop.
  if (!c.showName) {
    if (c.showLogo) {
      const ms = Math.min(b.h * 0.66, b.w * 0.5);
      out.push(mark(b.x + b.w / 2 - ms / 2, midY - ms / 2, ms, c.p.primary, c.logo));
    }
    return out.join('');
  }
  let nameX = b.x + pad;
  if (c.showLogo) {
    const ms = Math.min(b.h * 0.52, b.w * 0.2);
    out.push(mark(b.x + pad, midY - ms / 2, ms, c.p.primary, c.logo));
    nameX = b.x + pad + ms + b.w * 0.03;
  }
  const avail = b.x + b.w - pad - nameX;
  const hasLoc = !!c.location.trim();
  let ns = clamp(b.h * (hasLoc ? 0.3 : 0.34), 15, 56);
  const nw = approxWidth(c.masjidName, ns);
  if (nw > avail) ns = Math.max(12, ns * (avail / nw));
  const nameY = hasLoc ? midY - b.h * 0.04 : midY + ns * 0.34;
  out.push(text(nameX, nameY, c.masjidName, { size: ns, fill: c.p.text, family: FONT_DISPLAY, weight: 700, anchor: 'start', editId: 'masjidName' }));
  if (hasLoc) {
    const ls = clamp(b.h * 0.12, 10, 22);
    out.push(text(nameX, midY + b.h * 0.24, c.location.toUpperCase(), { size: ls, fill: c.p.textDim, family: FONT_SANS, weight: 600, anchor: 'start', letter: 2, editId: 'location' }));
  }
  return out.join('');
}

/** Clock panel: big right-aligned time (small seconds + AM/PM stacked beside it),
 *  then the Gregorian date and the Hijri date. */
function panelClock(b: Box, c: Ctx, align: 'start' | 'end' = 'end'): string {
  const out: string[] = [];
  out.push(glass(b.x, b.y, b.w, b.h, clamp(Math.min(b.w, b.h) * 0.12, 10, 30), { raised: true }));
  const pad = b.w * 0.07;
  const showDates = c.showDates && (!!c.greg || !!c.hij);
  // Stacked seconds are a separate little block beside the clock; inline ones are part of the
  // clock's own string and must not be drawn again.
  const stackedSec = c.showSeconds && !c.secondsInline;
  const markStr = stackedSec ? c.secStr : c.clock.period || '';

  // Wide, short panels (the landscape top clock): time on the LEFT, the date block on
  // the RIGHT at a comfortable size — fills the space instead of leaving it empty.
  if (showDates && b.w > b.h * 1.9) {
    const cy = b.y + b.h * 0.52;
    const timeMax = b.w * 0.46;
    let ts = clamp(b.h * 0.52, 30, 160);
    const needT = () => approxWidth(c.clock.time, ts) + (markStr ? ts * 0.1 + approxWidth(markStr, ts * 0.3) : 0);
    if (needT() > timeMax) ts *= timeMax / needT();
    const ss = ts * 0.3;
    const tBase = cy + ts * 0.34;
    const leftX = b.x + pad;
    out.push(text(leftX, tBase, c.clock.time, { size: ts, fill: 'url(#clockg)', family: FONT_DISPLAY, weight: 700, anchor: 'start', letter: -ts * 0.01, blink: true }));
    const markX = leftX + approxWidth(c.clock.time, ts) + ts * 0.1;
    if (stackedSec) out.push(text(markX, tBase - ts * 0.44, c.secStr, { size: ss, fill: c.p.textDim, family: FONT_DISPLAY, weight: 700, anchor: 'start' }));
    if (c.clock.period) out.push(text(markX, tBase - (stackedSec ? 0 : ts * 0.02), c.clock.period, { size: ss, fill: c.p.textDim, family: FONT_DISPLAY, weight: 700, anchor: 'start' }));
    const rightX = b.x + b.w - pad;
    const dateMax = b.w - timeMax - pad * 2.5;
    // Split the long Gregorian line ("Wednesday, January 7, 2026") on its first comma
    // into weekday + date so each line can be larger and the block fills the panel's
    // height instead of floating small in empty space. (No comma → keep one line.)
    const gi = c.greg.indexOf(',');
    const gLines = c.greg ? (gi > 0 ? [c.greg.slice(0, gi), c.greg.slice(gi + 1).trim()] : [c.greg]) : [];
    const lines = [
      ...gLines.map((t) => ({ t, gold: false })),
      ...(c.hij ? [{ t: c.hij, gold: true }] : []),
    ];
    let ds = clamp(b.h * 0.24, 16, 44);
    const widest = Math.max(1, ...lines.map((l) => approxWidth(l.t, ds)));
    if (widest > dateMax) ds *= dateMax / widest;
    const lh = ds * 1.3;
    let y = cy - ((lines.length - 1) * lh) / 2 + ds * 0.34;
    for (const ln of lines) {
      out.push(text(rightX, y, ln.t, { size: ds * (ln.gold ? 0.98 : 1), fill: ln.gold ? c.p.goldSoft : c.p.textDim, family: FONT_DISPLAY, anchor: 'end' }));
      y += lh;
    }
    return out.join('');
  }

  // Narrow/tall panels: time (top) + dates (below), hugging the leading/trailing edge.
  const edge = align === 'end' ? b.x + b.w - pad : b.x + pad;
  let ts = clamp(b.h * (showDates ? 0.42 : 0.6), 28, 150);
  const avail = b.w - 2 * pad;
  const fit = () => approxWidth(c.clock.time, ts) + (markStr ? ts * 0.1 + approxWidth(markStr, ts * 0.3) : 0);
  if (fit() > avail) ts *= avail / fit();
  const ss = ts * 0.3;
  const mW = markStr ? approxWidth(markStr, ss) : 0;
  const gap = markStr ? ts * 0.1 : 0;
  const timeW = approxWidth(c.clock.time, ts);
  const tBase = b.y + b.h * (showDates ? 0.4 : 0.62);
  const timeX = align === 'end' ? edge - mW - gap : edge;
  const markX = align === 'end' ? edge : edge + timeW + gap;
  out.push(text(timeX, tBase, c.clock.time, { size: ts, fill: 'url(#clockg)', family: FONT_DISPLAY, weight: 700, anchor: align, letter: -ts * 0.01, blink: true }));
  if (stackedSec) out.push(text(markX, tBase - ts * 0.44, c.secStr, { size: ss, fill: c.p.textDim, family: FONT_DISPLAY, weight: 700, anchor: align }));
  if (c.clock.period) out.push(text(markX, tBase - (stackedSec ? 0 : ts * 0.02), c.clock.period, { size: ss, fill: c.p.textDim, family: FONT_DISPLAY, weight: 700, anchor: align }));
  if (showDates) {
    let ds = clamp(b.h * 0.11, 12, 26);
    // Shrink to fit, exactly as the clock above already does.
    //
    // This panel draws the FULL date on one line, and the long English form is 29 characters —
    // "Wednesday, September 30, 2026". On a narrow panel that runs past the card's edge, which is
    // what "text spilling out of the box" was. It only showed sometimes because it needs both this
    // layout (the burn-in rotation changes every five minutes) and a long date: "Sunday, May 3,
    // 2026" fits comfortably.
    //
    // Both lines are measured and ONE scale is applied to both, so the Gregorian and Hijri lines
    // stay the same size as each other — shrinking only the offender would look like a mistake.
    const widestDate = Math.max(
      c.greg ? approxWidth(c.greg, ds) : 0,
      c.hij ? approxWidth(c.hij, ds * 0.98) : 0,
    );
    if (widestDate > avail) ds *= avail / widestDate;
    if (c.greg) out.push(text(edge, b.y + b.h * 0.68, c.greg, { size: ds, fill: c.p.textDim, family: FONT_DISPLAY, anchor: align }));
    if (c.hij) out.push(text(edge, b.y + b.h * 0.86, c.hij, { size: ds * 0.98, fill: c.p.goldSoft, family: FONT_DISPLAY, anchor: align }));
  }
  return out.join('');
}

/**
 * How much room the countdown block needs for a given number size — the reserve, so a caller
 * that has to centre a column can work its total height out before it draws anything.
 *
 * It is a function rather than a constant multiple because the unit word's size is CLAMPED, so
 * a small countdown is proportionally taller than a big one.
 */
const countdownUnit = (size: number) => clamp(size * 0.32, 11, 30);
const countdownH = (size: number) => size * 1.15 + countdownUnit(size) * 2;

/**
 * The countdown in words: the number(s) big, the unit word(s) small beside them, and a line
 * under both naming what is being counted to ("12 MINUTES / UNTIL IQAMAH").
 *
 * Modern sets this under its ring; Simple sets it on its own, because Simple has no ring — so it
 * lives here rather than inside `panelRing`, and the two designs cannot drift into saying the
 * same thing two different ways. `topY` is the top of the block; the number's baseline sits one
 * `size` below it, which is also where the gap above the block comes from.
 */
function countdownText(cx: number, topY: number, maxW: number, size: number, c: Ctx, target = c.eventWord): string {
  const out: string[] = [];
  // Under a minute it counts seconds; under an hour, minutes; otherwise "1 HOUR" / "1 HOUR 15
  // MINUTES" (never "1 HOUR 0 MINUTES"). Proper singular/plural throughout.
  const sec = Math.max(0, c.remainingSec);
  const h = Math.floor(sec / 3600), mm = Math.floor((sec % 3600) / 60), s = sec % 60;
  // The unit words come from the language, not from English + "S" — see COUNTDOWN_WORDS. Arabic
  // and Urdu do not pluralise by suffix, and Urdu's "until" follows what it refers to.
  const W = countdownWords(c.lang);
  const seg = (n: number, w: (n: number) => string) => ({ n: String(n), w: w(n) });
  const segs =
    sec < 60 ? [seg(s, W.second)] : h === 0 ? [seg(mm, W.minute)] : mm === 0 ? [seg(h, W.hour)] : [seg(h, W.hour), seg(mm, W.minute)];
  let numSize = size;
  const usz = () => countdownUnit(numSize);
  // The unit word is drawn with `letter: 1`; counting its width without that tracking under-
  // reserves by a pixel per letter, which is what put "44" on top of "HOURS" in the mini ring.
  const unitW = (w: string) => approxWidth(w, usz()) + Math.max(0, w.length - 1);
  const width = () => segs.reduce((a, p, i) => a + approxWidth(p.n, numSize) + numSize * 0.12 + unitW(p.w) + (i < segs.length - 1 ? numSize * 0.3 : 0), 0);
  // Converge rather than divide once: the unit word's size is clamped, so shrinking the number
  // does not shrink the line in proportion — and the group is CENTRED, so whatever is left over
  // escapes BOTH edges at once.
  for (let i = 0; i < 4; i++) {
    const over = width() / maxW;
    if (over <= 1) break;
    numSize /= over * 1.002;
  }
  const us = usz();
  const numBase = topY + numSize;
  let x = cx - width() / 2;
  for (let i = 0; i < segs.length; i++) {
    out.push(text(x, numBase, segs[i].n, { size: numSize, fill: c.p.text, family: FONT_DISPLAY, weight: 800, anchor: 'start' }));
    x += approxWidth(segs[i].n, numSize) + numSize * 0.12;
    out.push(text(x, numBase, segs[i].w, { size: us, fill: c.p.textDim, family: FONT_SANS, weight: 600, anchor: 'start', letter: 1 }));
    x += approxWidth(segs[i].w, us) + Math.max(0, segs[i].w.length - 1) + (i < segs.length - 1 ? numSize * 0.3 : 0);
  }
  // `toUpperCase` only for English: it is a no-op on Arabic and Urdu, and on a Latin-script label
  // a masjid typed itself it would shout back something they wrote in sentence case.
  const untilWord = W.until(c.lang === 'en' ? target.toUpperCase() : target);
  const track = Math.max(0, untilWord.length - 1) * 3;
  // Same subtract-the-tracking-first rule as above: it is pixels per gap, not a share of the type.
  let uSize = us;
  if (approxWidth(untilWord, uSize) + track > maxW) uSize = Math.max(8, (maxW - track) / Math.max(0.001, approxWidth(untilWord, 1)));
  out.push(text(cx, numBase + us * 1.6, untilWord, { size: uSize, fill: c.p.textDim, family: FONT_SANS, weight: 600, anchor: 'middle', letter: 3 }));
  return out.join('');
}

/** The circular NEXT-PRAYER countdown ring: an emerald progress arc (rounded caps)
 *  around the next prayer's Arabic + English name, with the minutes-until below. */
function panelRing(b: Box, c: Ctx): string {
  const out: string[] = [];
  out.push(glass(b.x, b.y, b.w, b.h, clamp(Math.min(b.w, b.h) * 0.06, 12, 34), { raised: true }));
  const cx = b.x + b.w / 2;
  const eye = clamp(b.h * 0.05, 11, 26);
  // During the zawāl window the ring becomes a "Prohibited time" notice (warning red)
  // that still counts down to when prayer resumes (the Dhuhr adhan).
  const eyebrow = c.prohibited ? (c.L.prohibitedTime ?? 'Prohibited time').toUpperCase() : (c.L.next ?? 'Next prayer').toUpperCase();
  out.push(text(cx, b.y + b.h * 0.13, eyebrow, { size: eye, fill: c.prohibited ? TICKER_RED : c.p.textDim, weight: 700, anchor: 'middle', letter: 4 }));
  // Ring — kept in the upper part of the card so the countdown below never touches it.
  const ringCy = b.y + b.h * 0.4;
  const R = Math.min(b.w * 0.3, b.h * 0.23);
  const sw = Math.max(6, R * 0.13);
  const C = 2 * Math.PI * R;
  const cxs = cx.toFixed(1), cys = ringCy.toFixed(1), rs = R.toFixed(1), sws = sw.toFixed(1);
  // During the prohibited (zawāl) window the ring turns red and pulses on/off each second
  // so it clearly reads as a warning, not a normal countdown.
  const ringCol = c.prohibited ? TICKER_RED : c.p.primary;
  const ringOpacity = c.prohibited && !c.flash ? 0.35 : 1;
  out.push(`<g opacity="${ringOpacity}">`);
  out.push(`<circle cx="${cxs}" cy="${cys}" r="${rs}" fill="none" stroke="${hexToRgba(ringCol, 0.15)}" stroke-width="${sws}"/>`);
  const off = C * (1 - clamp(c.ringProgress, 0.001, 1));
  out.push(`<circle cx="${cxs}" cy="${cys}" r="${rs}" fill="none" stroke="${ringCol}" stroke-width="${sws}" stroke-linecap="round" stroke-dasharray="${C.toFixed(1)}" stroke-dashoffset="${off.toFixed(1)}" transform="rotate(-90 ${cxs} ${cys})"/>`);
  out.push(`</g>`);
  // Center: Arabic name (gold) over English (dim, letter-spaced). For a numbered Jumu'ah the
  // "1ST"/"2ND" sits on its OWN line above "JUMU'AH" ("2ND JUMU'AH" on one line was too wide
  // for the ring). Non-Jumu'ah / single-Jumu'ah output is unchanged (the else branch).
  const arSize = clamp(R * 0.48, 18, 60);
  if (c.nextArabic) out.push(text(cx, ringCy + R * 0.04, c.nextArabic, { size: arSize, fill: c.p.gold, family: FONT_ARABIC, weight: 700, anchor: 'middle' }));
  const lblSize = clamp(R * 0.22, 12, 32);
  /**
   * The gloss under the Arabic name, unless it WOULD BE the Arabic name.
   *
   * The ring draws the Arabic name in gold with the English beneath it. In a language whose own
   * prayer names are the Arabic ones, both lines are the same string, so an Arabic screen showed
   * “العصر” over “العصر” — and the second one drawn through the LATIN display face with
   * letter-spacing, which is not how Arabic should be set.
   *
   * Compared as strings rather than keyed on `c.lang === 'ar'`, which is the idiom used for the
   * same problem in the table and the Jumu'ah band. The labels are admin-editable, so equality
   * also catches a masjid that has typed the Arabic name into the label field by hand, which a
   * language check cannot see.
   */
  const gloss = c.nextArabic && c.nextLabel.trim() === c.nextArabic.trim() ? '' : c.nextLabel;
  // Inside the ring, however long an admin has made the name. The tracking is per gap, so it goes first.
  const glossTrack = Math.max(0, gloss.length - 1) * 3;
  const glossSize = Math.min(lblSize, Math.max(6, (R * 1.55 - glossTrack) / Math.max(0.001, boldWidth(gloss.toUpperCase(), 1))));
  if (c.nextOrdinal) {
    // Two lines: drop the ordinal CLEAR of the Arabic gloss's descenders (Amiri's jīm reaches
    // ~0.5em below the baseline), then "JUMU'AH" beneath it.
    const ordY = ringCy + R * 0.04 + arSize * 0.5 + lblSize * 0.82;
    out.push(text(cx, ordY, c.nextOrdinal.toUpperCase(), { size: lblSize, fill: c.p.textDim, family: FONT_DISPLAY, weight: 600, anchor: 'middle', letter: 3 }));
    if (gloss) out.push(text(cx, ordY + lblSize * 1.05, gloss.toUpperCase(), { size: glossSize, fill: c.p.textDim, family: FONT_DISPLAY, weight: 600, anchor: 'middle', letter: 3 }));
  } else if (gloss) {
    out.push(text(cx, ringCy + R * (c.nextArabic ? 0.4 : 0.08), gloss.toUpperCase(), { size: glossSize, fill: c.p.textDim, family: FONT_DISPLAY, weight: 600, anchor: 'middle', letter: 3 }));
  }
  // Below the ring: the countdown in words — the same block the Simple column now draws.
  if (c.showCountdown) out.push(countdownText(cx, ringCy + R + sw, b.w * 0.9, clamp(b.h * 0.14, 22, 84), c, c.prohibited ? `${c.nextLabel} ${c.eventWord}` : c.eventWord)); // the red ring's own words do not name Dhuhr
  return out.join('');
}

/**
 * How much larger the TIMES are set than the prayer names beside them.
 *
 * The name is context; the time is the content. Someone glancing up from the back of a hall
 * is reading the number, and they already know which row is Asr from where it sits — so the
 * times carry the extra size and the names stay put.
 *
 * What actually limits this is the ROW BAND, not the columns. Both times are right-anchored
 * (`colAd`/`colIq`) with the name growing at them from the left, and at 1080p that gap is
 * ~880px wide — horizontal collision is nowhere near. But the size is a fraction of `rowH`
 * (`nameSize` is `rowH * 0.38`), and the text is centred on a baseline at `rowH * 0.66`, so
 * pushing the ratio far enough sends ascenders into the row above before anything overlaps
 * sideways.
 *
 * It was 1.1 and is now 1.25 — a masjid asked for larger times on both designs, and this is
 * the "tiny bit" half of that (`simpleTable` solves its own, much larger, size from the room
 * it has). The arithmetic says the band does not run out until about 2.1, so 1.25 is nowhere
 * near it; what stops this going further is that the Modern table is a composed panel with a
 * fixed look, not that it would collide.
 *
 * `tableFit.test.ts` now walks the RENDERED frames — every quality, both orientations, both
 * designs, beside a picture and not, in three languages — and fails on an actual overlap, so
 * this number no longer rests on having looked at one 1080p frame. Raise it and that test is
 * what tells you whether it still fits; the tightest `rowH` is a 720p portrait column beside
 * a slideshow image, which is a shape that did not exist when 1.1 was chosen.
 */
const TIME_SCALE = 1.25;

/** The prayer table: PRAYER · ADHAN · IQAMAH, bilingual names (English + Arabic gloss)
 *  on the leading side, active prayer highlighted with a primary accent bar. */
function panelTable(b: Box, m: Model, c: Ctx): string {
  const out: string[] = [];
  out.push(glass(b.x, b.y, b.w, b.h, clamp(Math.min(b.w, b.h) * 0.06, 12, 34), { raised: true }));
  const pad = b.w * 0.05;
  const innerX = b.x + pad;
  const colIq = b.x + b.w - pad;
  const colAd = b.x + b.w * 0.68;
  const headSize = clamp(b.h * 0.045, 10, 20);
  let y = b.y + pad + headSize;
  out.push(text(innerX, y, (c.L.prayer ?? 'Prayer').toUpperCase(), { size: headSize, fill: c.p.textDim, weight: 700, anchor: 'start', letter: 1.5 }));
  out.push(text(colAd, y, (c.L.athan ?? 'Adhan').toUpperCase(), { size: headSize, fill: c.p.textDim, weight: 700, anchor: 'end', letter: 1.5 }));
  out.push(text(colIq, y, (c.L.iqamah ?? 'Iqamah').toUpperCase(), { size: headSize, fill: c.p.textDim, weight: 700, anchor: 'end', letter: 1.5 }));
  y += headSize * 0.5;
  out.push(rect(innerX, y, b.w - 2 * pad, Math.max(1, b.h * 0.004), 0, hexToRgba(c.p.text, 0.12)));
  const listTop = y + headSize * 0.3;
  const listH = b.y + b.h - pad - listTop;
  const rowH = listH / m.rows.length;
  const baseSize = clamp(rowH * 0.38, 12, 34);
  // The Arabic gloss, unless the name already is it (an Arabic screen, or a label typed in Arabic).
  const glossOf = (row: Row) => {
    const ar = PRAYER_LABELS.ar[row.label];
    return ar && c.lang !== 'ar' && ar !== rowName(row, c.L).trim() ? ar : '';
  };
  const glossGap = Math.max(b.w * 0.02, baseSize * 0.5);
  // One size for every name, taken from the longest: each has to end before the Adhan time starts,
  // and an admin can rename a prayer to anything.
  const nameRoom = Math.min(
    ...m.rows.map((row) => {
      const en = rowName(row, c.L);
      const ar = glossOf(row);
      const timeW = row.iqamah != null ? approxWidth(fmtShort(row.adhan, c.timeFormat), baseSize * TIME_SCALE * 0.92) : 0;
      const room = colAd - timeW - innerX - baseSize * 0.5 - (ar ? glossGap : 0);
      return room / (boldWidth(en, baseSize, 0.3) + approxWidth(ar, baseSize * 0.86));
    }),
  );
  const nameSize = baseSize * clamp(nameRoom, 0.2, 1);
  m.rows.forEach((row, i) => {
    const ry = listTop + i * rowH;
    const midY = ry + rowH * 0.66;
    if (row.active) {
      out.push(rect(b.x + pad * 0.4, ry + rowH * 0.08, b.w - pad * 0.8, rowH * 0.84, rowH * 0.22, hexToRgba(c.p.primary, 0.16)));
      out.push(rect(b.x + pad * 0.4, ry + rowH * 0.08, Math.max(3, b.w * 0.008), rowH * 0.84, 1.5, c.p.primary));
    }
    const nameColor = row.active ? c.p.primarySoft : row.next ? c.p.goldSoft : c.p.text;
    // Sized off the name so the row still scales as one thing with rowH — only the ratio
    // between name and time changes. See TIME_SCALE.
    const timeSize = baseSize * TIME_SCALE;
    // Every prayer name starts at the SAME x (innerX): the active row's accent bar sits
    // in the padding well to the left of innerX, so an extra indent for the active row
    // only knocks it out of the column and reads as a misaligned row.
    const nx = innerX;
    const en = rowName(row, c.L);
    out.push(text(nx, midY, en, { size: nameSize, fill: nameColor, family: FONT_SANS, weight: 700, anchor: 'start', letter: 0.3, editId: `label.${row.label}` }));
    const ar = glossOf(row);
    if (ar) out.push(text(nx + boldWidth(en, nameSize, 0.3) + glossGap, midY, ar, { size: nameSize * 0.86, fill: hexToRgba(c.p.gold, 0.85), family: FONT_ARABIC, weight: 600, anchor: 'start' }));
    if (row.iqamah != null) {
      out.push(text(colAd, midY, fmtShort(row.adhan, c.timeFormat), { size: timeSize * 0.92, fill: c.p.textDim, family: FONT_DISPLAY, weight: 600, anchor: 'end' }));
      out.push(text(colIq, midY, fmtShort(row.iqamah, c.timeFormat), { size: timeSize, fill: c.p.primarySoft, family: FONT_DISPLAY, weight: 700, anchor: 'end' }));
    } else {
      // Sunrise: a single time (no Iqamah), centred BETWEEN the two time values. Both the
      // Adhan and Iqamah times are right-anchored (at colAd / colIq), so their visual
      // centres sit half a text-width left of those edges — shift the midpoint left by
      // that half-width so Sunrise lands truly between them, not skewed right.
      const tsz = timeSize * 0.92;
      const tstr = fmtShort(row.adhan, c.timeFormat);
      const cxSun = (colAd + colIq) / 2 - approxWidth(tstr, tsz) / 2;
      out.push(text(cxSun, midY, tstr, { size: tsz, fill: c.p.textDim, family: FONT_DISPLAY, weight: 600, anchor: 'middle' }));
    }
  });
  return out.join('');
}

/** Full-width Jumu'ah bar along the bottom: gold "JUMU'AH" (+ Arabic) on the leading
 *  side, then each configured time with a small "1st / 2nd" label. */
function jumuahBar(b: Box, m: Model, c: Ctx): string {
  if (!m.jumuah.length) return '';
  const out: string[] = [];
  out.push(glass(b.x, b.y, b.w, b.h, clamp(Math.min(b.w, b.h) * 0.28, 8, 26), { fill: hexToRgba(c.p.gold, 0.06), stroke: hexToRgba(c.p.gold, 0.3) }));
  const pad = b.w * 0.03;
  const midY = b.y + b.h * 0.5;
  const upper = (c.L.jumuah ?? "Jumu'ah").toUpperCase();
  const ar = c.lang !== 'ar' ? PRAYER_LABELS.ar.jumuah : '';
  // The label fits the left ~40%; the times share the right ~58%, each shrunk to its slot.
  const labelMax = b.w * 0.4;
  let lblSize = clamp(b.h * 0.34, 14, 40);
  // Include the label's letter-spacing (1.5/gap) so the Arabic gloss never overlaps it.
  const enW = () => boldWidth(upper, lblSize, 1.5);
  const labW = () => enW() + (ar ? b.w * 0.02 + approxWidth(ar, lblSize * 0.9) : 0);
  if (labW() > labelMax) lblSize *= labelMax / labW();
  out.push(text(b.x + pad, midY + lblSize * 0.34, upper, { size: lblSize, fill: c.p.gold, family: FONT_DISPLAY, weight: 700, anchor: 'start', letter: 1.5, editId: 'label.jumuah' }));
  if (ar) out.push(text(b.x + pad + enW() + b.w * 0.02, midY + lblSize * 0.34, ar, { size: lblSize * 0.9, fill: hexToRgba(c.p.gold, 0.8), family: FONT_ARABIC, weight: 600, anchor: 'start' }));
  const n = m.jumuah.length;
  const zoneX = b.x + b.w * 0.42;
  const zoneW = b.x + b.w - pad - zoneX;
  const slotW = zoneW / n;
  m.jumuah.forEach((t, i) => {
    const slotMid = zoneX + slotW * (i + 0.5); // centre each "1st 1:30 PM" group in its equal slot
    const ord = n === 1 ? '' : c.lang === 'en' ? (JUMUAH_ORD[i] ?? `${i + 1}th`) : `${i + 1}`;
    let timeSize = clamp(b.h * 0.4, 13, 46);
    const tstr = fmtShort(t, c.timeFormat);
    // The ordinal gets a FIXED-width slot + a FIXED gap before the time, so the label→time
    // spacing is identical for 1st / 2nd / 3rd (approxWidth of the ordinal would vary it).
    const os = () => clamp(timeSize * 0.48, 9, 22);
    const ordBox = () => (ord ? os() * 2.3 : 0);
    const ordGap = () => (ord ? os() * 0.55 : 0);
    const groupW = () => ordBox() + ordGap() + approxWidth(tstr, timeSize);
    if (groupW() > slotW * 0.94) timeSize *= (slotW * 0.94) / groupW();
    const x = slotMid - groupW() / 2;
    if (ord) out.push(text(x + ordBox(), midY + timeSize * 0.3, ord, { size: os(), fill: c.p.goldSoft, family: FONT_SANS, weight: 700, anchor: 'end' }));
    out.push(text(x + ordBox() + ordGap(), midY + timeSize * 0.34, tstr, { size: timeSize, fill: c.p.text, family: FONT_DISPLAY, weight: 700, anchor: 'start' }));
  });
  return out.join('');
}

/** A scrolling ticker strip along the bottom. The text is tiled and offset by the
 *  clock so it scrolls continuously; smoothness depends on the frame cadence (the
 *  renderer speeds up while a ticker is active). */
function tickerBand(msg: string, now: Date, p: Palette, W: number, H: number, bandOnly: boolean, prohibited = false, scrollAt: { x: number; w: number } | null = null, isSimple = false): string {
  const { y, bandH, fs } = tickerLayout(W, H);
  const out: string[] = [];
  // A prohibited-time message scrolls in red, with a red top edge, so it reads clearly
  // as a warning over any theme (the ffmpeg drawtext uses the matching colour).
  //
  // On the classic scene, a translucent wash of the (dark) background colour reads as a
  // frosted strip. The "simple" layout's page has no scene to darken — its background IS
  // the page colour — so that same wash is the page's own colour on top of itself: an
  // invisible no-op, leaving nothing but bare text with a thin top line. Give it an actual
  // tint (mixed toward the accent, like the prayer-table row bands) so the strip reads as
  // its own band there too.
  const backdrop = isSimple ? mixHex(p.bg, prohibited ? TICKER_RED : p.primary, prohibited ? 0.16 : (p.light ? 0.08 : 0.14)) : hexToRgba(p.bg, prohibited ? 0.72 : 0.6);
  out.push(rect(0, y, W, bandH, 0, backdrop));
  out.push(rect(0, y, W, Math.max(1.5, bandH * 0.025), 0, prohibited ? TICKER_RED : hexToRgba(p.primary, 0.55)));
  if (!bandOnly) {
    // The still preview draws the scrolling text itself (the live video leaves this to
    // ffmpeg). It has to honour the same strip, or the admin's preview would show the message
    // sitting on top of the reminder while the real screen does not.
    const scrollX = scrollAt ? scrollAt.x : 0;
    const scrollW = scrollAt ? scrollAt.w : W;
    const seg = `${msg}${TICKER_SEP}`;
    const segW = Math.max(60, approxWidth(seg, fs));
    const speed = clamp(Math.min(W, H) * 0.04, 30, 90);
    const offset = ((now.getTime() / 1000) * speed) % segW;
    const baseline = y + bandH * 0.66;
    // ABSOLUTE x positions, and no transform on the clipping group. An element's own
    // `transform` also applies to its `clip-path`, so translating the group would shift the
    // clip rect by the same amount and clip everything away — which is exactly what it did.
    const inner: string[] = [];
    for (let x = -offset; x < scrollW; x += segW) {
      inner.push(text(scrollX + x, baseline, seg, { size: fs, fill: prohibited ? TICKER_RED : p.text, family: FONT_SANS, weight: prohibited ? 700 : 600, anchor: 'start' }));
    }
    // Clip to the slice rather than trusting the loop bounds: a segment that starts inside
    // the region can still be wider than what is left of it.
    if (scrollAt) {
      const cid = `tkclip${Math.round(scrollX)}x${Math.round(y)}`;
      out.push(`<clipPath id="${cid}"><rect x="${scrollX}" y="${y}" width="${scrollW}" height="${bandH}"/></clipPath>`);
      out.push(`<g clip-path="url(#${cid})">${inner.join('')}</g>`);
    } else {
      out.push(inner.join(''));
    }
  }
  return out.join('');
}

/** The upcoming-Iqāmah-change reminder, drawn INSIDE the bottom band on the left (or
 *  filling it when there is no ticker to share with).
 *
 *  It used to be an emerald strip stacked ABOVE the band, which reserved its own height and
 *  so shrank the prayer table and the Jumu'ah box whenever a change was coming up. Sharing
 *  the band costs the layout nothing, and red reads as something to act on — this is the
 *  masjid telling the congregation their jamā'ah time is about to move. */
//  A FLAT zone filling the band's full height, matching the band it sits in — no rounding, no
//  inset, no border. Rounding it into a card made it read as a box inside a box.
//
//  Deliberately theme-independent: the red is the same TICKER_RED the prohibited-time message
//  uses on both light and dark themes, so a warning always looks like a warning.
function iqamahReminderPanel(sentence: string, fs: number, y: number, bandH: number, reserveW: number): string {
  const out: string[] = [];
  out.push(rect(0, y, reserveW, bandH, 0, hexToRgba(TICKER_RED, 0.2)));
  // Carry the band's own top edge across the zone in red, so the strip still reads as one
  // continuous band rather than two stuck together.
  out.push(rect(0, y, reserveW, Math.max(1.5, bandH * 0.025), 0, TICKER_RED));
  const pad = fs * 0.8;
  const maxW = reserveW - 2 * pad;
  let size = fs;
  while (approxWidth(sentence, size) > maxW && size > 10) size -= 1;
  // ALWAYS centred in its own zone. Left-aligning it left a lopsided gap whenever the zone
  // came out wider than the sentence needed.
  out.push(
    text(reserveW / 2, y + bandH / 2 + size * 0.35, sentence, {
      size,
      fill: TICKER_RED,
      family: FONT_SANS,
      weight: 700,
      anchor: 'middle',
    }),
  );
  return out.join('');
}

/** The divider between the reminder and the announcements.
 *
 *  This is the whole point of the separation: the scrolling text is clipped to stop just
 *  after this line, so it visibly runs out AT a divider instead of appearing to slide
 *  underneath the reminder and vanish. Full band height, so it reads as a wall. */
function bandDivider(sep: { x: number; w: number }, y: number, bandH: number, p: Palette): string {
  return (
    rect(sep.x, y, sep.w, bandH, 0, hexToRgba(p.bg, 0.85)) +
    rect(sep.x, y, sep.w, bandH, 0, hexToRgba(p.primary, 0.5))
  );
}

/** The portrait column: brand, clock + ring side by side, the prayer table, and the
 *  Jumu'ah bar — stacked top to bottom. Used for portrait screens AND as the left
 *  column of the landscape slideshow (it's exactly the right shape for that). */
function portraitStack(a: Box, m: Model, c: Ctx): string {
  const out: string[] = [];
  const gap = Math.min(a.w, a.h) * 0.022;
  const jbH = m.jumuah.length ? clamp(a.h * 0.09, 40, 96) : 0;
  const bodyBottom = a.y + a.h - (jbH ? jbH + gap : 0);
  let y = a.y;
  const hH = a.h * 0.08;
  out.push(panelHeader({ x: a.x, y, w: a.w, h: hH }, c));
  y += hH + gap;
  const rowH = a.h * 0.26;
  const half = (a.w - gap) / 2;
  out.push(panelClock({ x: a.x, y, w: half, h: rowH }, c, 'start'));
  out.push(panelRing({ x: a.x + half + gap, y, w: half, h: rowH }, c));
  y += rowH + gap;
  out.push(panelTable({ x: a.x, y, w: a.w, h: bodyBottom - y }, m, c));
  if (jbH) out.push(jumuahBar({ x: a.x, y: a.y + a.h - jbH, w: a.w, h: jbH }, m, c));
  return out.join('');
}

/** The one on-screen design: brand top-left, clock top-right, the NEXT-PRAYER ring
 *  on the left, the prayer table on the right, and a Jumu'ah bar across the bottom.
 *  Portrait stacks the same widgets top-to-bottom. */
function layoutReference(a: Box, m: Model, c: Ctx): string {
  const out: string[] = [];
  const gap = Math.min(a.w, a.h) * 0.022;
  const jbH = m.jumuah.length ? clamp(a.h * 0.11, 42, 110) : 0;
  const bodyBottom = a.y + a.h - (jbH ? jbH + gap : 0);
  // Portrait stacks the same widgets top-to-bottom (also reused as the left column of
  // the landscape slideshow).
  if (a.w < a.h) return portraitStack(a, m, c);
  // Landscape: two rows of two cards (top: brand + clock, middle: ring + table).
  // ONE split fraction for both rows so the header lines up exactly with the prayer
  // table beneath it, and the clock lines up exactly with the ring beneath it.
  const leftFrac = 0.56;
  const topH = (bodyBottom - a.y) * 0.26;
  const midY = a.y + topH + gap;
  const midH = bodyBottom - midY;
  const headW = (a.w - gap) * leftFrac;
  out.push(panelHeader({ x: a.x, y: a.y, w: headW, h: topH }, c));
  const clockX = a.x + headW + gap;
  out.push(panelClock({ x: clockX, y: a.y, w: a.x + a.w - clockX, h: topH }, c));
  // Prayer table on the LEFT, the countdown ring on the RIGHT.
  const tableW = (a.w - gap) * leftFrac;
  out.push(panelTable({ x: a.x, y: midY, w: tableW, h: midH }, m, c));
  const ringX = a.x + tableW + gap;
  out.push(panelRing({ x: ringX, y: midY, w: a.x + a.w - ringX, h: midH }, c));
  if (jbH) out.push(jumuahBar({ x: a.x, y: a.y + a.h - jbH, w: a.w, h: jbH }, m, c));
  return out.join('');
}

/**
 * The Simple design in a TALL, NARROW box — brand block on top, the banded table beneath.
 *
 * Simple used to have no such arrangement, and the consequence was not a rough portrait: it was
 * NO Simple layout at all. `layoutSimple` returned `portraitStack` — the Modern widget stack —
 * so a masjid that chose Simple and hung the screen portrait got Modern, element for element,
 * differing only in palette. The setting silently did nothing.
 *
 * It is the same shape the announcement composite needs for its timetable column, so it is one
 * function rather than two: a narrow box is a narrow box, whether it is a portrait screen or the
 * third of a landscape one left over beside a poster.
 */
function simpleStack(a: Box, m: Model, c: Ctx): string {
  const out: string[] = [];
  const gap = Math.min(a.w, a.h) * 0.03;
  // The brand block sizes its own contents off the box WIDTH and centres them vertically, so it
  // is given a slice proportional to the height rather than a fixed one — on a 1080x1920 screen
  // that is ~650px for logo, name, clock and date, which is the half of this design that is
  // meant to be read from the back of a hall.
  // Bounded below so the SHORT form of this box — the column beside a slideshow image — keeps
  // the share it had rather than eating its own table. (It was 0.42 while the block carried a
  // countdown WHEEL; the wheel is gone and the countdown is words now, which is smaller than the
  // wheel was and taller than nothing — 0.40 is what the words need without scaling the clock
  // down to make room for them.)
  const headH = clamp(a.h * 0.4, 240, 860);
  out.push(brandColumn({ x: a.x, y: a.y, w: a.w, h: headH }, m, c));
  const tableY = a.y + headH + gap;
  out.push(simpleTable({ x: a.x, y: tableY, w: a.w, h: a.y + a.h - tableY }, m, c));
  return out.join('');
}

/**
 * The "simple" layout, modelled directly on a real installed wall display: a plain
 * flat page (no themed scene, no glass, no sun/moon), a brand column on the left —
 * logo/name, the big clock, the dates and a small sunrise/sunset row, and no countdown
 * at all (the highlighted table row does that job) — and one wide banded prayer
 * table on the right, Jumu'ah as its own last row rather than a separate strip.
 * Nothing here is inherited from the classic look; it is its own, simpler thing.
 */
function layoutSimple(a: Box, m: Model, c: Ctx): string {
  if (a.w < a.h) return simpleStack(a, m, c);
  const out: string[] = [];
  const gap = Math.min(a.w, a.h) * 0.03;
  const leftFrac = 0.3;
  const leftW = (a.w - gap) * leftFrac;
  const rightX = a.x + leftW + gap;
  const table: Box = { x: rightX, y: a.y, w: a.x + a.w - rightX, h: a.h };
  const { rowH } = simpleGeom(table, simpleLines(m, c).length);
  out.push(brandColumn({ x: a.x, y: a.y, w: leftW, h: a.h }, m, c, table.y + table.h - rowH / 2));
  out.push(simpleTable(table, m, c));
  return out.join('');
}

/**
 * A slideshow image BESIDE the timetable, rather than instead of it.
 *
 * The history matters, because this is the second time round. v0.10.0 had a sidebar composite;
 * v0.70.0 (an outside contributor's PR, deliberately, not by accident) replaced it with a
 * full-bleed image and no timetable at all, on the reasoning that a poster "designed to be read
 * on its own" was being squeezed next to a shrunk prayer table and neither half did well. That
 * reasoning is sound about the OLD composite and wrong about the requirement: a prayer screen
 * whose prayer times vanish for twenty seconds in every forty-five is not showing prayer times,
 * and the times are the reason the screen is on the wall. So the composite comes back, built to
 * answer the objection rather than to ignore it:
 *
 *  - The image gets the LARGER share and a whole box of its own — about two thirds of a
 *    landscape screen — not the leftover margin.
 *  - CONTAIN-fit inside that box, never cover-fit. Cover-fit is right when the image owns the
 *    whole screen (it was measured: a contain-fitted poster on a 16:9 wall shrank to a fraction
 *    of it). It is wrong here for the opposite reason: the box is already close to square, so a
 *    portrait poster fits it nearly whole, and cropping half of somebody's flyer to fill a box
 *    that did not need filling is the worse trade. A 900x1400 poster keeps all 900x1400 of
 *    itself.
 *  - The timetable column is the layout's own narrow form — `portraitStack` for Modern,
 *    `simpleStack` for Simple — so it is a real timetable, not a squeezed landscape one.
 *
 * Portrait puts the image on top and the timetable under it, for the same reason landscape puts
 * it to the side: it is the axis with room to spare.
 */
function announcementView(a: Box, m: Model, c: Ctx, image: string, isSimple: boolean): string {
  const out: string[] = [];
  const gap = Math.min(a.w, a.h) * 0.025;
  const stack = (b: Box) => (isSimple ? simpleStack(b, m, c) : portraitStack(b, m, c));
  const radius = Math.min(a.w, a.h) * 0.02;

  /** The image, whole, centred in its box, on a backdrop so the letterboxing reads as a frame
   *  rather than as the page showing through a gap. */
  const picture = (b: Box) =>
    rect(b.x, b.y, b.w, b.h, radius, c.p.light ? 'rgba(20,32,28,0.06)' : 'rgba(0,0,0,0.28)') +
    `<image href="${image}" x="${b.x.toFixed(1)}" y="${b.y.toFixed(1)}" width="${b.w.toFixed(1)}" height="${b.h.toFixed(1)}" preserveAspectRatio="xMidYMid meet"/>`;

  if (a.w >= a.h) {
    // Landscape: timetable column left, image right. The column is a THIRD, clamped so it is
    // neither a sliver on an ultrawide nor most of the screen on a small one.
    const colW = clamp(a.w * 0.33, 280, 620);
    out.push(stack({ x: a.x, y: a.y, w: colW, h: a.h }));
    const imgX = a.x + colW + gap;
    out.push(picture({ x: imgX, y: a.y, w: a.x + a.w - imgX, h: a.h }));
  } else {
    // Portrait: image on top, timetable beneath it.
    const imgH = a.h * 0.44;
    out.push(picture({ x: a.x, y: a.y, w: a.w, h: imgH }));
    const stackY = a.y + imgH + gap;
    out.push(stack({ x: a.x, y: stackY, w: a.w, h: a.y + a.h - stackY }));
  }
  return out.join('');
}

/** Left column for the "simple" layout: brand, the big clock, the two dates, the countdown in
 *  words and a small sunrise/sunset row — sitting directly on the flat page, no card behind any
 *  of it. `sunMid` is the y of the table row the sun times should sit level with, when the table
 *  is beside the column; without it they go under the countdown. */
function brandColumn(b: Box, m: Model, c: Ctx, sunMid?: number): string {
  const out: string[] = [];
  const avail = b.w * 0.95;
  const cx = b.x + b.w / 2;

  // Sizes only depend on the box width, so they can all be worked out up front —
  // which is what lets the whole block be centred vertically: the total height has
  // to be known before the first thing is drawn, not discovered as we go.
  let ms = c.showLogo || c.showName ? clamp(b.w * 0.3, 46, 110) : 0;
  let ns = 0;
  if (c.showName) {
    ns = clamp(b.w * 0.1, 18, 38);
    const nw = approxWidth(c.masjidName, ns);
    if (nw > avail) ns = Math.max(12, ns * (avail / nw));
  }
  // The location under the name, as Modern has it — and, as there, not without the name.
  const loc = c.showName ? c.location.trim().toUpperCase() : '';
  const LOC_TRACK = 1.5;
  let ls = loc ? clamp(b.w * 0.045, 11, 22) : 0;
  const locTrack = Math.max(0, loc.length - 1) * LOC_TRACK;
  if (loc && approxWidth(loc, ls) + locTrack > avail) ls = Math.max(7, (avail - locTrack) / approxWidth(loc, 1));
  let headerH = (c.showLogo && c.showName ? ms + ns * 1.5 : c.showLogo ? ms + b.h * 0.03 : c.showName ? ns * 1.5 : 0) + ls * 1.5;

  const stackedSec = c.showSeconds && !c.secondsInline;
  const markStr = stackedSec ? c.secStr : c.clock.period || '';
  let ts = clamp(b.w * 0.4, 46, 160);
  const markSize = () => ts * 0.24; // smaller than before — AM/PM read as loud beside a thin clock face
  const clockW = () => approxWidth(c.clock.time, ts) + (markStr ? ts * 0.1 + approxWidth(markStr, markSize()) : 0);
  if (clockW() > avail) ts *= avail / clockW();
  let clockH = ts * 1.12;

  const showDateLine = c.showDates && (!!c.hij || !!c.greg);
  const twoDates = showDateLine && !!c.hij && !!c.greg;
  /**
   * The two dates are STACKED — Hijri above, Gregorian below — not set on one line with a bar
   * between them.
   *
   * On one line they shared the column's width, and the fit was against their SUM: "Rabi' I 29,
   * 1448 AH" and "Friday, September 11, 2026" together are about 770px of type at full size in a
   * column with 480 to give, so the line was shrunk by 38% and the date came out at 21px under a
   * 160px clock. It read as a caption for the clock rather than as the date. In Arabic and Urdu,
   * where both forms are longer, it was smaller still.
   *
   * A line each means each is fitted against the WIDER of the two instead of their sum, and
   * neither needs shrinking at all on a 1080p column. The cap goes up with it, because the reason
   * it was 34 was that two dates at 34 did not fit — one does.
   */
  let ds = clamp(b.w * 0.105, 20, 46);
  if (showDateLine) {
    // Its own, nearly-full-width budget — it is the only thing on its line, unlike `avail`
    // (95% of the box) which is sized to leave the clock and sunrise/sunset row a margin too.
    // Both lines take the SAME size, fitted to the wider: two dates at different sizes under one
    // clock read as a mistake rather than as a hierarchy.
    const dateAvail = b.w * 0.94;
    const dw = Math.max(approxWidth(c.hij, ds), approxWidth(c.greg, ds));
    if (dw > dateAvail) ds *= dateAvail / dw;
  }
  let dateH = showDateLine ? ds * (twoDates ? 3.5 : 2) : 0;

  /**
   * Sunrise and sunset, SIDE BY SIDE at the foot of the column — small, and out of the way.
   *
   * They have been above the clock twice now, stacked and large the second time, and both times
   * the head of this column read as cluttered: logo, name, two lines of sun times and then the
   * clock, all fighting for the top. They are reference information, not what the hall reads
   * from the back, so they go to the bottom of the block on one row, each centred in its own half
   * of the column. Each half is fitted against the WIDER of the two strings, so they share a size
   * — two sizes on one row would read as a mistake.
   */
  const sunriseStr = `${(c.L.sunrise ?? 'Sunrise').toUpperCase()} ${fmtShort(m.times.sunrise, c.timeFormat)}`;
  const sunsetStr = `${(c.L.sunset ?? 'Sunset').toUpperCase()} ${fmtShort(m.times.sunset, c.timeFormat)}`;
  const SUN_TRACK = 0.6;
  let ss = c.showSunrise ? clamp(b.w * 0.05, 11, 24) : 0;
  if (c.showSunrise) {
    // The tracking is a constant per gap and does not shrink with the type, so it comes out of
    // the room BEFORE the division — scaling by `half / widest` would leave it behind.
    const half = (avail / 2) * 0.92;
    const track = Math.max(sunriseStr.length, sunsetStr.length) * SUN_TRACK;
    const widest = Math.max(approxWidth(sunriseStr, ss), approxWidth(sunsetStr, ss));
    if (widest + track > half) ss *= Math.max(0.2, (half - track) / widest);
  }
  let sunriseH = c.showSunrise ? ss * 2.2 : 0;

  /**
   * The countdown, in words, under the dates — the SAME block Modern sets under its ring, minus
   * the ring. The wheel that was here briefly is what made this column read as cluttered; the
   * words are the half of it that was doing the work, and which prayer they are counting to is
   * already said by the highlighted row in the table beside them.
   *
   * Sized off the box width like everything else in this column, so it holds its proportion to
   * the clock above it on every screen size.
   */
  let cdSize = c.showCountdown ? clamp(b.w * 0.2, 16, 96) : 0;
  let cdH = c.showCountdown ? countdownH(cdSize) : 0;

  /**
   * Clear space around each GROUP, not the same tight spacing between every line.
   *
   * Packed edge to edge and centred as one block — name, clock, two dates, countdown, sun times —
   * a masjid read this column as cluttered: nothing looked like it belonged with anything else.
   * So the clock and both dates are one group (what time and what day it is), the countdown is
   * another, and `gap` is the room each keeps around it. It is the minimum; a landscape column
   * with room to spare spreads the groups further, up to twice it.
   */
  let gap = clamp(b.h * 0.045, 8, 56);
  const stackH = (hs: number[]) => hs.filter((h) => h > 0).reduce((s, h, i) => s + h + (i ? gap : 0), 0);

  /**
   * Everything above is sized from the box WIDTH, which is right while this column is the full
   * height of a landscape screen — the shape it was written for. It is not the only shape any
   * more: the same block now heads a portrait screen and the timetable column beside a slideshow
   * image, and in a box that is wide but short the block simply ran off the bottom of it —
   * straight through the "PRAYER TIMES" band under it, with the date and the next-prayer line
   * drawn over the table.
   *
   * `y` starting at `Math.max(0, ...)` was the tell: it clamps the CENTRING when the content is
   * too tall, which quietly accepts the overflow instead of preventing it. So the block is
   * scaled to fit first, and then centred — one factor across every size, so the proportions the
   * design depends on are unchanged and it simply gets smaller.
   */
  let totalH = stackH([headerH, clockH + dateH, cdH, sunriseH]);
  const room = b.h * 0.98;
  if (totalH > room && totalH > 0) {
    const k = room / totalH;
    ms *= k; ns *= k; ls *= k; ss *= k; ts *= k; ds *= k; cdSize *= k; gap *= k;
    headerH *= k; sunriseH *= k; clockH *= k; dateH *= k;
    // Re-measured, not scaled: `countdownH` is not proportional (the unit word's size is clamped),
    // so a scaled reserve would be short of what gets drawn at small sizes.
    cdH = c.showCountdown ? countdownH(cdSize) : 0;
    totalH = stackH([headerH, clockH + dateH, cdH, sunriseH]);
  }

  /**
   * Beside the table, sunrise and sunset sit level with its LAST row — the Jumu'ah row on most
   * screens — rather than under the countdown. That puts the reference line at the foot of the
   * column, where it lines up with something, and leaves the head for what the room reads.
   *
   * Only when the rest still fits above it with a gap to spare; otherwise (a short box, a huge
   * logo) the column falls back to one centred stack, which always fits because it was scaled to.
   */
  const above = [headerH, clockH + dateH, cdH].filter((h) => h > 0);
  const aboveH = above.reduce((s, h) => s + h, 0);
  const pinY = sunMid != null && c.showSunrise ? sunMid + ss * 0.35 : null;
  const pinRoom = pinY == null ? 0 : pinY - ss * 1.3 - b.y;
  const pinned = pinY != null && aboveH + gap * (above.length + 1) <= pinRoom;
  let between = gap;
  let y: number;
  if (pinned) {
    // Spread evenly, top margin and the space over the sun row included — then centred, so a
    // capped gap leaves the slack shared above and below rather than piled at one end.
    between = Math.min(gap * 2, (pinRoom - aboveH) / (above.length + 1));
    y = b.y + (pinRoom - aboveH - between * Math.max(0, above.length - 1)) / 2;
  } else {
    y = b.y + Math.max(0, (b.h - totalH) / 2);
  }
  let drawnAny = false;
  /** The space before a group — none before the first one drawn. */
  const beforeGroup = () => {
    if (drawnAny) y += between;
    drawnAny = true;
  };

  // Logo above the name, both centred as one unit directly over the clock — not
  // left-aligned the way the rest of the app's cards are.
  if (headerH > 0) beforeGroup();
  if (c.showLogo && c.showName) {
    out.push(mark(cx - ms / 2, y, ms, c.p.primary, c.logo));
    out.push(text(cx, y + ms + ns * 0.9, c.masjidName, { size: ns, fill: c.p.text, family: FONT_DISPLAY, weight: 500, anchor: 'middle', editId: 'masjidName' }));
    y += headerH;
  } else if (c.showLogo) {
    out.push(mark(cx - ms / 2, y, ms, c.p.primary, c.logo));
    y += headerH;
  } else if (c.showName) {
    out.push(text(cx, y + ns * 0.9, c.masjidName, { size: ns, fill: c.p.text, family: FONT_DISPLAY, weight: 500, anchor: 'middle', editId: 'masjidName' }));
    y += headerH;
  }

  if (loc) out.push(text(cx, y - ls * 0.6, loc, { size: ls, fill: c.p.textDim, family: FONT_SANS, weight: 400, anchor: 'middle', letter: LOC_TRACK, editId: 'location' }));

  // The big clock, centred as one unit — replacing the ring's job of "what time is
  // it right now". A lighter weight than a typical display clock reads calmer at
  // this size, not shoutier.
  beforeGroup();
  const tBase = y + ts * 0.82;
  const clockX = cx - clockW() / 2;
  out.push(text(clockX, tBase, c.clock.time, { size: ts, fill: c.p.text, family: FONT_DISPLAY, weight: 400, anchor: 'start', letter: -ts * 0.01, blink: true }));
  const markX = clockX + approxWidth(c.clock.time, ts) + ts * 0.1;
  const ss2 = markSize();
  if (stackedSec) out.push(text(markX, tBase - ts * 0.42, c.secStr, { size: ss2, fill: c.p.textDim, family: FONT_DISPLAY, weight: 400, anchor: 'start' }));
  if (c.clock.period) out.push(text(markX, tBase - (stackedSec ? 0 : ts * 0.02), c.clock.period, { size: ss2, fill: c.p.textDim, family: FONT_DISPLAY, weight: 400, anchor: 'start' }));
  y = tBase + ts * 0.3;

  // The two dates, stacked under the clock and part of its group — see `ds` above for why they
  // are on two lines rather than one.
  if (showDateLine) {
    // Both centred on the column, so there is nothing to anchor against and nothing to get
    // wrong: the divider bar this replaces had to be POSITIONED from a width estimate, and
    // putting it on the column's centre line centred the divider rather than the line — which
    // is how a date ran out past the edge of its column into the prayer table.
    y += ds * 1.2;
    if (c.hij) out.push(text(cx, y, c.hij, { size: ds, fill: c.p.textDim, family: FONT_DISPLAY, weight: 300, anchor: 'middle' }));
    if (twoDates) y += ds * 1.5;
    if (c.greg) out.push(text(cx, y, c.greg, { size: ds, fill: c.p.textDim, family: FONT_DISPLAY, weight: 300, anchor: 'middle' }));
    y += ds * 0.8;
  }

  if (cdH > 0) {
    beforeGroup();
    out.push(countdownText(cx, y, avail, cdSize, c, c.nextEvent));
    y += cdH;
  }

  // Sunrise and sunset on one row, each centred in its half — plain text, no icons.
  if (c.showSunrise) {
    if (!pinned) beforeGroup();
    const rowY = pinY != null && pinned ? pinY : y + ss * 1.3;
    // At the quarter points of a narrow column, but no further apart than a short gap between
    // them: on a wide one (a portrait screen) the quarter points left them reading as two
    // unrelated labels at opposite edges.
    const halfW = Math.max(approxWidth(sunriseStr, ss), approxWidth(sunsetStr, ss)) / 2 + Math.max(sunriseStr.length, sunsetStr.length) * SUN_TRACK / 2;
    const off = Math.min(avail / 4, halfW + ss * 1.5);
    out.push(text(cx - off, rowY, sunriseStr, { size: ss, fill: c.p.textDim, family: FONT_SANS, weight: 400, anchor: 'middle', letter: SUN_TRACK }));
    out.push(text(cx + off, rowY, sunsetStr, { size: ss, fill: c.p.textDim, family: FONT_SANS, weight: 400, anchor: 'middle', letter: SUN_TRACK }));
    y += sunriseH;
  }
  return out.join('');
}

/** Small flat glyphs for the "simple" table's rows — sunrise / sun / sun-behind-cloud /
 *  sunset / crescent-moon / a small mosque dome for Jumu'ah, styled after the wall
 *  display this layout was modelled on. Plain shapes, fixed colours — a decoration,
 *  not something that needs to track the timetable's theme. */
export function prayerIcon(key: string, cx: number, cy: number, r: number): string {
  const SUN = '#f4a93a';
  const CLOUD = '#9aa7ad';
  const MOON = '#6f8fae';
  const MOSQUE = '#5b8a7d';
  const f = (n: number) => n.toFixed(1);
  const rays = (n: number, from: number, to: number, color: string) =>
    Array.from({ length: n }, (_, i) => {
      const a = ((from + (to - from) * (n === 1 ? 0 : i / (n - 1))) * Math.PI) / 180;
      const x1 = cx + Math.cos(a) * r * 1.2, y1 = cy + Math.sin(a) * r * 1.2;
      const x2 = cx + Math.cos(a) * r * 1.6, y2 = cy + Math.sin(a) * r * 1.6;
      return `<line x1="${f(x1)}" y1="${f(y1)}" x2="${f(x2)}" y2="${f(y2)}" stroke="${color}" stroke-width="${f(Math.max(1.2, r * 0.16))}" stroke-linecap="round"/>`;
    }).join('');
  switch (key) {
    case 'ishraq': {
      // The sun just CLEAR of the horizon: a whole disc lifted off the line, short rays all round
      // its upper half. It used to borrow Fajr's half-sun, so the two rows read as the same thing
      // twice; a full disc over the line is "risen", where Fajr's half disc on it is "rising".
      const sr = r * 0.52;
      const sy = cy - r * 0.18;
      const ray = (deg: number) => {
        const a = (deg * Math.PI) / 180;
        return `<line x1="${f(cx + Math.cos(a) * sr * 1.45)}" y1="${f(sy + Math.sin(a) * sr * 1.45)}" x2="${f(cx + Math.cos(a) * sr * 2)}" y2="${f(sy + Math.sin(a) * sr * 2)}" stroke="${SUN}" stroke-width="${f(Math.max(1.2, r * 0.14))}" stroke-linecap="round"/>`;
      };
      return (
        `<line x1="${f(cx - r * 1.4)}" y1="${f(cy + r * 0.62)}" x2="${f(cx + r * 1.4)}" y2="${f(cy + r * 0.62)}" stroke="${SUN}" stroke-width="${f(Math.max(1.2, r * 0.14))}"/>` +
        `<circle cx="${f(cx)}" cy="${f(sy)}" r="${f(sr)}" fill="${SUN}"/>` +
        [-180, -135, -90, -45, 0].map(ray).join('')
      );
    }
    case 'fajr': // sunrise: half sun sitting on a horizon line, rays fanning up
      return (
        `<line x1="${f(cx - r * 1.4)}" y1="${f(cy)}" x2="${f(cx + r * 1.4)}" y2="${f(cy)}" stroke="${SUN}" stroke-width="${f(Math.max(1.2, r * 0.14))}"/>` +
        `<path d="M${f(cx - r)} ${f(cy)} A${f(r)} ${f(r)} 0 0 1 ${f(cx + r)} ${f(cy)}Z" fill="${SUN}"/>` +
        rays(3, -150, -30, SUN)
      );
    case 'dhuhr': // full sun, midday
      return `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r * 0.7)}" fill="${SUN}"/>` + rays(8, 0, 315, SUN);
    case 'asr': // sun tucked behind a cloud, afternoon haze
      return (
        `<circle cx="${f(cx - r * 0.15)}" cy="${f(cy - r * 0.3)}" r="${f(r * 0.55)}" fill="${SUN}"/>` +
        `<ellipse cx="${f(cx)}" cy="${f(cy + r * 0.3)}" rx="${f(r)}" ry="${f(r * 0.5)}" fill="${CLOUD}"/>` +
        `<circle cx="${f(cx - r * 0.55)}" cy="${f(cy + r * 0.18)}" r="${f(r * 0.38)}" fill="${CLOUD}"/>` +
        `<circle cx="${f(cx + r * 0.55)}" cy="${f(cy + r * 0.18)}" r="${f(r * 0.38)}" fill="${CLOUD}"/>`
      );
    case 'maghrib': // sunset: the mirror of Fajr's icon, rays fanning down
      return (
        `<line x1="${f(cx - r * 1.4)}" y1="${f(cy)}" x2="${f(cx + r * 1.4)}" y2="${f(cy)}" stroke="${SUN}" stroke-width="${f(Math.max(1.2, r * 0.14))}"/>` +
        `<path d="M${f(cx - r)} ${f(cy)} A${f(r)} ${f(r)} 0 0 0 ${f(cx + r)} ${f(cy)}Z" fill="${SUN}"/>` +
        rays(3, 30, 150, SUN)
      );
    case 'isha': {
      // A crescent moon: a TRUE boolean subtraction (outer disc minus the overlapping
      // "bite" circle), not two full circles combined with fill-rule="evenodd". That
      // distinction is the whole story of getting this icon right across three attempts:
      //
      // 1st attempt: one path shared a single chord between an outer arc and a smaller-
      //    radius bite arc. That chord was exactly the outer circle's diameter — too long
      //    for the smaller radius to span — so SVG silently rescaled the bite arc to match
      //    the outer one, erasing the crescent entirely ("Isha lost its moon icon").
      // 2nd attempt: switched to evenodd-subtracting two independent FULL circles, which
      //    is only valid when the bite circle is entirely CONTAINED in the outer one. That
      //    constrains the bite to modest sizes/offsets, and every proportion still read as
      //    "a circle with a dent" rather than an actual crescent ("still circular" /
      //    "still closes") — full containment just can't produce the deep, sharp-horned cut
      //    a real crescent has.
      // 3rd attempt (this one): the outer and bite circles genuinely INTERSECT — the bite
      //    is centered on the far side, only partially overlapping — and the crescent is
      //    the region bounded by the outer circle's MAJOR arc (the long way around, away
      //    from the bite) and the bite circle's MAJOR arc (the long way around too, which
      //    is the one that dips back through the overlap — the minor arc bulges the wrong
      //    way, outward, and doesn't cut anything). One closed path, no fill-rule trick,
      //    and no containment constraint to violate at any size. Proportions (offset 0.33,
      //    bite radius 0.84, both of the outer radius) are fitted from a real reference
      //    crescent-moon icon, not guessed.
      const moonR = r * 0.95;
      const off = moonR * 0.33;
      const biteR = moonR * 0.84;
      // Horn points: where the two circles actually cross. Standard circle-circle
      // intersection for two circles a distance `off` apart along one axis.
      const aa = (moonR * moonR - biteR * biteR + off * off) / (2 * off);
      const hh = Math.sqrt(Math.max(0, moonR * moonR - aa * aa));
      const h1x = cx + aa;
      const h1y = cy + hh;
      const h2x = cx + aa;
      const h2y = cy - hh;
      return (
        `<path d="M${f(h1x)} ${f(h1y)} ` +
        `A${f(moonR)} ${f(moonR)} 0 1 1 ${f(h2x)} ${f(h2y)} ` +
        `A${f(biteR)} ${f(biteR)} 0 1 0 ${f(h1x)} ${f(h1y)} Z" fill="${MOON}"/>`
      );
    }
    default: // jumu'ah: a small mosque dome + base + finial
      return (
        `<path d="M${f(cx - r * 0.85)} ${f(cy + r * 0.7)} a${f(r * 0.85)} ${f(r * 0.85)} 0 0 1 ${f(r * 1.7)} 0Z" fill="${MOSQUE}"/>` +
        `<rect x="${f(cx - r * 0.9)}" y="${f(cy + r * 0.62)}" width="${f(r * 1.8)}" height="${f(r * 0.16)}" fill="${MOSQUE}"/>` +
        `<circle cx="${f(cx)}" cy="${f(cy - r * 0.95)}" r="${f(r * 0.12)}" fill="${MOSQUE}"/>`
      );
  }
}

/** The prayer table for the "simple" layout: a title bar, then a flat, banded row per
 *  prayer — an icon, the name in letter-spaced caps, and two right-aligned time
 *  columns — with Jumu'ah folded in as the last row instead of a separate strip. No
 *  inline Arabic gloss, no glass, no per-row highlight beyond a slightly deeper band
 *  for the CURRENT prayer — just the alternating bands the reference photo used to
 *  separate rows for the eye. */
type SimpleLine = {
  key: string;
  name: string;
  t1: number | null;
  t2: number | null;
  /** Jumu'ah only: which jamā'ah each time is (1st, 2nd, …), or 0 for no ordinal. */
  o1?: number;
  o2?: number;
  highlight?: boolean;
};

/** The Simple table's rows, in order. Its own function because the column beside the table lines
 *  its sun times up with the LAST of these, so both have to count the same rows. */
function simpleLines(m: Model, c: Ctx): SimpleLine[] {
  const lines: SimpleLine[] = m.rows
    .filter((r) => r.key !== 'sunrise')
    // `r.active` means "the last prayer whose Adhan has passed" — a broad daytime window that
    // stays true for Dhuhr all the way until Asr's Adhan, long after Dhuhr's own Iqamah has
    // come and gone. Highlighting on that too was the bug: Dhuhr and Asr both lit up at once,
    // because Dhuhr was still "active" while Asr had already become "next". Only `next` — the
    // one row the countdown sentence above is actually counting down to — should highlight.
    .map((r) => ({ key: r.key, name: rowName(r, c.L).toUpperCase(), t1: r.adhan, t2: r.iqamah, highlight: !!r.next }));
  /**
   * Jumu'ah, two jamā'āt to a row, each time labelled with its ordinal.
   *
   * The name is just "JUMU'AH". It used to carry a "1/2" suffix to explain that the two times in
   * the row were the first and second jamā'ah rather than an Adhan and an Iqāmah — but "1/2"
   * reads as a fraction, and the other layout had already solved this properly: it labels each
   * TIME with its ordinal. So does this one (see `timeAt` in the row draw).
   *
   * Two to a row because the row has two time columns. It used to be ONE row, full stop, so a
   * masjid with a third Jumu'ah had it silently left off this design while Modern showed all
   * three. A third (and fourth) now takes a second row, its first time under Iqāmah, the way a
   * single Jumu'ah's time is the row's only one.
   */
  const jum = m.jumuah;
  const multi = jum.length > 1;
  for (let j = 0; j < jum.length; j += 2) {
    const pair = jum.slice(j, j + 2);
    const two = pair.length === 2;
    lines.push({
      key: 'jumuah',
      name: (c.L.jumuah ?? "Jumu'ah").toUpperCase(),
      t1: two ? pair[0] : null,
      t2: pair[pair.length - 1],
      o1: multi && two ? j + 1 : 0,
      o2: multi ? j + pair.length : 0,
      // On a Friday the countdown is counting to Jumu'ah, so `buildModel` leaves every DAILY row
      // un-`next` — which left this table with no highlighted row at all from Fajr until the last
      // jamā'ah, on the day the hall is fullest. The row the sentence above is counting down to is
      // the row that should be lit, and on a Friday that is the one holding that jamā'ah (the
      // Adhan phase counts as ordinal 1, so it lights the first row).
      highlight: !!m.nextJumuah && m.nextJumuah.ordinal > j && m.nextJumuah.ordinal <= j + 2,
    });
  }
  return lines;
}

/** Where the Simple table's rows go in box `b`: the header band's type size, the top of the first
 *  row, and the height of each of `n` rows. */
function simpleGeom(b: Box, n: number): { titleSize: number; listTop: number; rowH: number } {
  const titleSize = clamp(b.h * 0.038, 14, 24);
  const listTop = b.y + titleSize * 2.6;
  return { titleSize, listTop, rowH: (b.y + b.h - listTop) / Math.max(1, n) };
}

function simpleTable(b: Box, m: Model, c: Ctx): string {
  const out: string[] = [];
  const pad = b.w * 0.03;
  const lines = simpleLines(m, c);
  const { titleSize, listTop, rowH } = simpleGeom(b, lines.length);
  const colIq = b.x + b.w - pad;
  const colAd = b.x + b.w * 0.62;
  const iconR = rowH * 0.22 * 0.75; // 25% smaller than the first pass
  const nameX = b.x + pad + iconR * 2 + pad;
  // Every row gets the same faint green wash — barely a tint, just enough to read as
  // "this is the table" rather than bare background. The next (or currently active)
  // prayer gets a noticeably stronger one, plus its own text in the accent colour, so
  // it reads as "this one" at a glance from across the room.
  const bandBase = mixHex(c.p.bg, c.p.primary, c.p.light ? 0.06 : 0.1);
  // Alternating, so the table reads as bands of colour rather than one flat wash. The step is
  // small on a light page and larger on a dark one, matching how bandBase already scales.
  const bandAlt = mixHex(c.p.bg, c.p.primary, c.p.light ? 0.13 : 0.2);
  const bandHighlight = mixHex(c.p.bg, c.p.primary, c.p.light ? 0.26 : 0.36);
  // Jumu'ah is not one of the day's five, and colouring it as the gold accent says so without a
  // second strip. It is the theme's own gold, so it follows a custom accent like everything else.
  // A gold BAND only on a light page. Gold over dark navy comes out olive at every alpha and with
  // either gold in the palette — the blue channel wins — and it reads as a stain, not an accent.
  // On a dark page the gold Iqamah time below carries the distinction on its own, which it does
  // well: one amber number in a column of cyan ones is unmistakable.
  const bandJumuah = c.p.light ? mixHex(c.p.bg, c.p.gold, 0.16) : bandAlt;

  // A light gap between rows: the band is inset top/bottom rather than drawn edge-to-edge,
  // so a sliver of the page shows between rows instead of one solid block of colour.
  const rowGap = clamp(rowH * 0.08, 2, 10);

  /**
   * The filled band at the top is the table's HEADER, not just its title.
   *
   * It used to be a centred "PRAYER TIMES" and nothing else, which left the two time columns
   * unlabelled: a masjid's own screen showed two times per row with no way to tell which was the
   * Adhan and which the jamā'ah. The other design has named them from the start.
   *
   * They go INSIDE the band rather than on a dim line beneath it — the arrangement the other
   * design uses — because that line would cost the rows the height it took, and the rows are
   * where the times live. A filled header bar reading PRAYER TIMES · ADHAN · IQĀMAH is also
   * exactly what the wall displays this layout is modelled on actually do. The title moves from
   * the middle of the band to `nameX`, which is where the prayer names start, so it heads its own
   * column instead of floating above all three.
   *
   * Drawn here, after the column geometry, because it needs `colAd`/`colIq`/`nameX` — the labels
   * are anchored to the very same edges the times are, or a header that named the wrong column
   * would be worse than no header at all.
   */
  // Whichever of the two reads better ON the accent, not whichever the accent is nearer to.
  // A mid-tone accent is near neither: Emerald's #1fa37a took light text at 2.93:1, because the
  // old test was a perceived-brightness threshold and a threshold cannot tell you that BOTH
  // candidates are poor. Measured both ways and then held to AA, it takes dark text at 5.15:1.
  const onPrimary = readableOn(
    contrastRatio('#1c2620', c.p.primary) >= contrastRatio('#f2f6f3', c.p.primary) ? '#1c2620' : '#f2f6f3',
    c.p.primary,
  );
  const titleH = titleSize * 2.1;
  const headY = b.y + titleH * 0.66;
  const adhanLbl = (c.L.athan ?? 'Adhan').toUpperCase();
  const iqamahLbl = (c.L.iqamah ?? 'Iqamah').toUpperCase();
  /**
   * "PRAYER TIMES" in English, and the localised word alone in every other language.
   *
   * This used to append the English ' TIMES' to the localised word unconditionally, which put
   * “الصلاة TIMES” — half a heading — across the top of an Arabic screen. Seen on the
   * television through a capture card, which is the only way this kind of thing gets noticed:
   * every string here is individually plausible.
   *
   * The Modern header already does the right thing with the localised word on its own, so this
   * is the Simple table catching up rather than a new convention.
   */
  const titleStr = c.lang === 'en' ? `${(c.L.prayer ?? 'Prayer').toUpperCase()} TIMES` : (c.L.prayer ?? 'Prayer');
  /**
   * The column labels are fitted to the columns they name, and they are fitted FIRST.
   *
   * Sizing them from the box height alone was enough for "ADHAN" and "IQĀMAH" and for the Arabic
   * and Urdu forms this app ships — and not enough for anything else. Every one of these three
   * strings is an admin-editable label (`normLabels` takes up to 40 characters, and the row names
   * carry `editId`s so they can be retyped straight on the live preview), so "Congregation Time"
   * in the Iqamah slot simply ran left out of its column and across ADHAN.
   *
   * The tracking is a FIXED number of pixels per gap, not a fraction of the size, so it comes out
   * of the room before the division rather than scaling with the answer.
   */
  const headGap = titleSize * 0.5;
  const labelFit = (str: string, room: number, size: number) => {
    const track = Math.max(0, str.length - 1) * 1.2;
    const u = Math.max(0.01, approxWidth(str, 100) / 100);
    return Math.min(size, Math.max(7, (room - track) / u));
  };
  const colLabelSize = Math.min(
    labelFit(iqamahLbl, colIq - colAd - headGap, clamp(titleSize * 0.8, 9, 20)),
    labelFit(adhanLbl, colAd - nameX - headGap, clamp(titleSize * 0.8, 9, 20)),
  );
  const colLabel = (s: string) => approxWidth(s, colLabelSize) + Math.max(0, s.length - 1) * 1.2;
  // The title is the one thing here that can be shrunk without misnaming anything, so it is what
  // gives way when a narrow column cannot hold all three at full size — the column labels are the
  // point of the change and must stay legible.
  //
  // Its letter-spacing shrinks WITH the type rather than staying at 4px. That is not a nicety:
  // the tracking is nearly a third of this title's width at full size, so a fixed 4px both breaks
  // the solve — a shrunk title still carrying full tracking can overflow the room it was just
  // fitted into — and reads as separate letters rather than a word once the type is small.
  //
  // And if what is left will not hold it even at the 9px floor, it is DROPPED rather than drawn
  // through the labels. A shrinking floor plus a fixed minimum is how a "this one gives way"
  // rule turns into an overlap: something has to be allowed to disappear, and of the three
  // strings here the title is the one that names nothing.
  const titleRoom = colAd - colLabel(adhanLbl) - headGap - nameX;
  const titleFull = approxWidth(titleStr, titleSize) + Math.max(0, titleStr.length - 1) * 4;
  // Everything in `titleFull` is proportional to the size, so this is exact rather than iterated.
  const titleFit = titleFull > titleRoom ? Math.max(9, (titleSize * Math.max(0, titleRoom)) / titleFull) : titleSize;
  const titleFits = titleRoom > 0 && (titleFull * titleFit) / titleSize <= titleRoom + 0.5;
  out.push(rect(b.x, b.y, b.w, titleH, titleH * 0.22, c.p.primary));
  if (titleFits) {
    out.push(
      text(nameX, headY, titleStr, {
        size: titleFit,
        fill: onPrimary,
        weight: 700,
        anchor: 'start',
        letter: (4 * titleFit) / titleSize,
      }),
    );
  }
  for (const [x, label] of [
    [colAd, ellipsize(adhanLbl, colLabelSize, colAd - nameX - headGap, 1.2)],
    [colIq, ellipsize(iqamahLbl, colLabelSize, colIq - colAd - headGap, 1.2)],
  ] as const) {
    if (!label) continue;
    out.push(
      text(x, headY, label, {
        size: colLabelSize,
        // The same solid colour as the title rather than a translucent version of it: at 82%
        // over the accent these dropped below AA, and the smaller size and wider tracking
        // already say "secondary" without spending any contrast on saying it.
        fill: onPrimary,
        weight: 700,
        anchor: 'end',
        letter: 1.2,
      }),
    );
  }

  /**
   * Two sizes for the whole table: one for the names, a LARGER one for the times.
   *
   * They used to be one number with a fixed ratio (`timeSize = nameSize * TIME_SCALE`), which
   * meant the times inherited every limit the NAMES ran into — and the names hit their 44px cap
   * on any large screen while the rows around them were 150px tall. A masjid asked for bigger
   * times and they were right: the times are what the room is reading, the names are a label. On
   * a 1080p landscape screen they now come out half as large again (48px to 76px) with the names
   * untouched, because that space was there all along and the ratio was hiding it.
   *
   * So the names keep the budget they had and the times take what is actually left over. Two
   * things make that safe rather than a guess:
   *
   *  - The name's budget still RESERVES room for a time at `MIN_TIME_RATIO`. That reserve is what
   *    guarantees the times can never come out smaller than the names however tight the box gets
   *    — the one outcome that would read as a bug rather than as a fit.
   *  - The time's budget is worked out per ROW, not worst-name against worst-time. "MAGHRIB" is
   *    the longest name and "JUMU'AH" is the only row carrying an ordinal ("1st 1:30 PM"), so
   *    pairing the two shrinks the whole table to fit a row that does not exist.
   */
  /**
   * The smallest the times may be relative to the names — and so how much of the Adhan column the
   * name budget holds back for them.
   *
   * Deliberately this table's own number rather than `TIME_SCALE`: that one is the MODERN table's
   * fixed name-to-time ratio, and tuning the look of that design must not quietly resize the
   * NAMES on this one. They happen to be equal today; that is a coincidence, not a link.
   */
  const MIN_TIME_RATIO = 1.25;
  const unit = (str: string) => approxWidth(str, 100) / 100; // width per 1px of size
  /**
   * The width of one time slot at size `t`. It mirrors `timeAt` below — the only thing that
   * draws them — so the budget and the drawing cannot drift apart.
   *
   * Note it is NOT proportional to `t`: the ordinal's own size is clamped at both ends, so the
   * group carries a constant in a very small box and again in a very large one. That is why the
   * size is contracted onto this measurement below rather than solved from a ratio once.
   */
  const slotW = (str: string, t: number, ordinal: boolean) =>
    ordinal ? clamp(t * 0.46, 9, 22) * 2.6 + approxWidth(str, t) * 1.12 : approxWidth(str, t);

  const shape = lines.map((l) => {
    const ord = !!(l.o1 || l.o2);
    const adStr = l.t1 == null ? null : fmtShort(l.t1, c.timeFormat);
    const iqStr = fmtShort(l.t2, c.timeFormat);
    return {
      nameU: unit(l.name),
      // The name is drawn with `letter: 1` — a FIXED pixel per gap, which does not scale with the
      // size and so cannot live in `nameU`. Leaving it out of the budget is what let a renamed
      // prayer ("Maghrib / Sunset", typed straight onto the live preview) run into its own Adhan
      // time: the solve spends the row's room down to `pad`, and the tracking then eats `pad`.
      nameTrack: Math.max(0, l.name.length - 1) * 1,
      ord,
      adStr,
      iqStr,
      adU: adStr ? slotW(adStr, 100, ord) / 100 : 0, // per 1px of time size
      iqU: slotW(iqStr, 100, ord) / 100,
    };
  });
  // The name and the Adhan time share the room from `nameX` to `colAd`; the Iqamah slot has the
  // room from `colAd` to `colIq` to itself.
  const nameRoom = Math.max(1, colAd - nameX - pad);
  const iqRoom = Math.max(1, colIq - colAd - pad);
  const longestName = shape.reduce((w, r) => Math.max(w, r.nameU), 0.01);
  const longestTrack = shape.reduce((w, r) => Math.max(w, r.nameTrack), 0);
  const widestAd = shape.reduce((w, r) => Math.max(w, r.adU), 0.01);
  const widestIq = shape.reduce((w, r) => Math.max(w, r.iqU), 0.01);
  const nameSize = clamp(
    Math.min(
      rowH * 0.4,
      // The tracking comes out of the room, not out of the ratio — see `nameTrack`.
      Math.max(1, nameRoom - longestTrack) / (longestName + MIN_TIME_RATIO * widestAd),
      iqRoom / (MIN_TIME_RATIO * widestIq),
    ),
    11,
    44,
  );

  // Half the row height is the ceiling: the baseline sits at 0.64 of the row, so type taller than
  // this starts pushing ascenders into the band above. Measured on rendered frames, not derived.
  // 80 is only a backstop against an absurdly tall box — on every real shape it is one of the
  // three budgets below that binds, which is the point.
  let timeSize = clamp(
    Math.min(
      rowH * 0.5,
      iqRoom / widestIq,
      ...shape.filter((r) => r.adU > 0).map((r) => (nameRoom - r.nameU * nameSize - r.nameTrack) / (r.adU * 0.92)),
    ),
    11,
    80,
  );
  // `slotW` is affine rather than proportional (see above), so the estimate can be a little
  // optimistic in a small box. Contract onto the real measurement: slot widths only grow with
  // `t`, so dividing by the overshoot always moves toward fitting, and it settles in two passes.
  for (let i = 0; i < 3; i++) {
    let over = 1;
    for (const r of shape) {
      if (r.adStr) over = Math.max(over, slotW(r.adStr, timeSize * 0.92, r.ord) / Math.max(1, nameRoom - r.nameU * nameSize - r.nameTrack));
      over = Math.max(over, slotW(r.iqStr, timeSize, r.ord) / iqRoom);
    }
    if (over <= 1) break;
    // Contracted slightly PAST the overshoot rather than exactly onto it. Stopping at "within a
    // tenth of a percent" left the widest row a fifth of a pixel over its budget, which is
    // invisible in itself and was not invisible at all once `ellipsize` acted on it.
    timeSize /= over * 1.002;
  }
  // A floor, and the one line here that can fight the fit above: it is reachable only when the
  // name has been pushed UP by its own 11px clamp, i.e. in a box where the budget said the names
  // should be smaller than 11px and legibility was already lost. Every real shape clears the
  // floor by a wide margin — `tableFit.test.ts` walks 288 of them and asserts both that the
  // times are the larger of the two and that nothing overlaps.
  timeSize = Math.max(nameSize, timeSize);

  lines.forEach((line, i) => {
    const ry = listTop + i * rowH;
    const midY = ry + rowH * 0.64;
    const band = line.highlight ? bandHighlight : line.key === 'jumuah' ? bandJumuah : i % 2 === 0 ? bandBase : bandAlt;
    out.push(rect(b.x, ry + rowGap / 2, b.w, rowH - rowGap, rowGap * 0.6, band));
    out.push(prayerIcon(line.key, b.x + pad + iconR, ry + rowH / 2, iconR));
    const mainColor = readableOn(line.highlight ? c.p.primary : c.p.text, band);
    // The Iqāmah is the number people are actually reading — it is when the jamā'ah starts — so
    // it takes the accent on every row, not only the highlighted one. Jumu'ah takes the gold, to
    // match its band. Adhan stays quiet: two coloured columns would compete.
    //
    // Each is measured against its OWN row band rather than against the page: the bands are mixes
    // of the page toward the accent, so the Jumu'ah row's gold text sits on a gold-tinted band and
    // is the tightest pairing on the table.
    const iqColor = readableOn(
      line.highlight ? c.p.primary : line.key === 'jumuah' ? c.p.gold : mixHex(c.p.text, c.p.primary, 0.72),
      band,
    );
    // Cut to what this row actually leaves once its Adhan slot is taken out — the size solve
    // above fits every name a masjid is likely to type, and this is the backstop for one it is
    // not: a forty-character label cannot be made to fit a 399px column by shrinking without
    // becoming unreadable, so it is shortened instead of run over the time beside it.
    /**
     * A single Jumu'ah has no Adhan/Iqāmah pair — one time is the whole row — so it is centred
     * BETWEEN the two columns rather than sitting under Iqāmah with an empty Adhan slot beside
     * it. Between their visual centres, not their right edges: both columns are right-anchored, so
     * the midpoint of the edges would sit the time noticeably right of centre.
     */
    // A lone time WITHOUT an ordinal: a third Jumu'ah alone on its row keeps its "3rd" and stays
    // under Iqāmah, in line with the jamā'āt above it, rather than drifting to the middle.
    const single = shape[i].adU === 0 && !shape[i].ord;
    const iqW = approxWidth(shape[i].iqStr, timeSize);
    const singleX = ((colAd - iqW * 0.92 / 2) + (colIq - iqW / 2)) / 2;
    const nameRoomHere =
      (single
        ? // The name runs until the centred time's LEFT edge.
          singleX - iqW / 2
        : shape[i].adStr
          ? colAd - slotW(shape[i].adStr, timeSize * 0.92, shape[i].ord)
          : colIq - slotW(shape[i].iqStr, timeSize, shape[i].ord)) -
      nameX -
      pad;
    const nameStr = ellipsize(line.name, nameSize, nameRoomHere, 1);
    if (nameStr) out.push(text(nameX, midY, nameStr, { size: nameSize, fill: mainColor, family: FONT_SANS, weight: line.highlight ? 600 : 400, anchor: 'start', letter: 1, editId: line.key === 'jumuah' ? undefined : `label.${line.key}` }));
    // A one-Jumu'ah masjid has nothing to put in the Adhan slot (Jumu'ah has no separate
    // Adhan/Iqamah — `t1`/`t2` are just its 1st/2nd time, if there are two), so that slot
    // is skipped entirely rather than drawn as an empty "—" beside a single time.
    /**
     * A time, with an ordinal label in front of it for Jumu'ah.
     *
     * Laid out left-to-right from a computed start rather than by stepping back from the column:
     * `approxWidth` is calibrated for regular-weight Latin and these times are heavier, so
     * positioning the ordinal from the measured width of the time is how it ends up sitting on
     * top of it. Here only the GROUP's start comes from a measurement, so an error shifts the
     * pair a pixel or two instead of overlapping it. Same shape as jumuahBar in the other layout.
     */
    const timeAt = (right: number, hours: number | null, size: number, fill: string, weight: number, ordinal: string) => {
      const str = fmtShort(hours, c.timeFormat);
      if (!ordinal) {
        out.push(text(right, midY, str, { size, fill, family: FONT_DISPLAY, weight, anchor: 'end' }));
        return;
      }
      const os = clamp(size * 0.46, 9, 22);
      const ordBox = os * 2.1;
      const ordGap = os * 0.5;
      const groupW = ordBox + ordGap + approxWidth(str, size) * 1.12;
      const gx = right - groupW;
      out.push(text(gx + ordBox, midY, ordinal, { size: os, fill: hexToRgba(fill, 0.75), family: FONT_SANS, weight: 700, anchor: 'end' }));
      out.push(text(gx + ordBox + ordGap, midY, str, { size, fill, family: FONT_DISPLAY, weight, anchor: 'start' }));
    };
    // Against the BAND, for the same reason `iqColor` is: the quiet Adhan ink is the one colour
    // on this table that was still being chosen by a light-or-dark guess about the page.
    // The highlighted row is bold ACROSS — name, Adhan and Iqāmah. The Adhan keeps its quieter
    // colour so the two time columns do not compete, but a row lit up in two places of three
    // read as a mistake rather than as "this one".
    if (line.t1 != null) timeAt(colAd, line.t1, timeSize * 0.92, readableOn(c.p.textDim, band), line.highlight ? 600 : 300, line.o1 ? ordinalEn(line.o1) : '');
    if (single) {
      out.push(text(singleX, midY, fmtShort(line.t2, c.timeFormat), { size: timeSize, fill: iqColor, family: FONT_DISPLAY, weight: line.highlight ? 600 : 500, anchor: 'middle' }));
    } else {
      timeAt(colIq, line.t2, timeSize, iqColor, line.highlight ? 600 : 500, line.o2 ? ordinalEn(line.o2) : '');
    }
  });
  return out.join('');
}


/** "Setup needed" frame when no location is configured. */
/** Clean text copied from the web for on-screen rendering: drop invisible bidi /
 *  zero-width control marks (the source hadith was full of U+200F RLM), and fold
 *  "smart" punctuation to plain forms. The bundled Arabic face (Noto Naskh Arabic)
 *  has no glyph for curly quotes/dashes, so an embedded “ ” — etc. rendered as a
 *  single .notdef tofu box mid-text; plain " ' - render (or fall back) cleanly. */
function sanitizeText(s: string): string {
  return s
    .normalize('NFC')
    .replace(/[​-‏‪-‮⁦-⁩؜﻿]/g, '') // bidi / zero-width
    .replace(/[“”„‟«»]/g, '"') // smart / guillemet double quotes
    .replace(/[‘’‚‛]/g, "'") // smart single quotes
    .replace(/[–—―]/g, '-') // en / em / horizontal-bar dashes
    .replace(/…/g, '...') // ellipsis
    // Whitelist: keep tab/newline, ASCII, Latin-1/Extended-A, the Arabic blocks AND the
    // Arabic Presentation Forms (U+FB50-FDFF incl. the sallallahu-alayhi-wasallam ligature
    // U+FDFA, U+FE70-FEFF). Drop anything else the bundled fonts cannot draw (it tofus).
    .replace(/[^\t\n -~ -ɏ؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]/g, '')
    .replace(/[ \t]{2,}/g, ' ') // collapse runs of spaces left by stripped marks
    .trim();
}

/**
 * `str` at `size`, cut short with an ellipsis if it will not fit `maxW`, and '' if not even one
 * character will.
 *
 * Every string in the prayer table is an admin-editable label — `normLabels` takes up to forty
 * characters for any of them and the live preview lets them be retyped in place — so "MAGHRIB"
 * and "ADHAN" are the defaults, not the range. Fitting by SIZE alone cannot cover that: a size
 * has to have a floor or the text becomes unreadable, and a floor is exactly where the fit turns
 * back into an overflow. Something has to be allowed to not fit, and for a label the honest
 * answer is to show as much of it as there is room for.
 *
 * "..." rather than "…": the bundled Arabic face has no glyph for the single-character ellipsis
 * (the same reason `sanitizeText` folds it), and a label is exactly the kind of text that gets
 * truncated in Arabic and Urdu.
 */
function ellipsize(str: string, size: number, maxW: number, letter = 0, tol = 1): string {
  const w = (t: string) => approxWidth(t, size) + Math.max(0, t.length - 1) * letter;
  // `tol` is why this is not `> maxW`. Shortening is a CLIFF — the ellipsis itself costs about
  // three characters, so the first cut to "JUMU'AH" loses "AH" — and the budgets feeding `maxW`
  // are iterative solves that settle to a fraction of a pixel rather than to zero. Without a
  // tolerance, a 0.2px shortfall took two letters off the word Jumu'ah on a portrait screen.
  // One pixel is far inside the padding already held back from `maxW`, so nothing can collide
  // in that pixel.
  if (w(str) <= maxW + tol) return str;
  let cut = str;
  while (cut.length > 0 && w(`${cut}...`) > maxW) cut = cut.slice(0, -1);
  return cut.length ? `${cut.trimEnd()}...` : '';
}

/** Greedy word-wrap: break `s` into lines that each fit within `maxW` at `size`. */
function wrapLines(s: string, size: number, maxW: number, maxLines = 6): string[] {
  const words = s.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const trial = cur ? `${cur} ${w}` : w;
    if (approxWidth(trial, size) > maxW && cur) {
      lines.push(cur);
      cur = w;
    } else {
      cur = trial;
    }
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = `${kept[maxLines - 1]}…`;
    return kept;
  }
  return lines;
}

/** A full-screen takeover that suppresses the normal layout (and the ffmpeg ticker). */
type Overlay =
  | { kind: 'iqamah'; secs: number; key: string; ordinal?: number }
  | { kind: 'hadith'; item: HadithItem }
  | { kind: 'blackout' };

/** The zawāl (pre-Dhuhr) prohibited-to-pray window, if it is active now — its end (the
 *  Dhuhr Adhan) is when prayer is allowed again. Shared by the ring notice and the
 *  bottom red ticker so both cover the exact same window. */
/** The Dhuhr Adhan as shown on screen (astronomical zenith + any Adhan delay) — the
 *  moment prayer is allowed again, so it ends the zawāl window. */
function dhuhrAdhanHours(m: Model): number {
  return m.rows.find((r) => r.key === 'dhuhr')?.adhan ?? m.times.dhuhr;
}

function prohibitedWindow(tt: Timetable, m: Model, nowHours: number): { secsLeft: number } | null {
  const pn = tt.prohibitedNotice;
  if (!pn?.enabled) return null;
  const dhuhr = dhuhrAdhanHours(m);
  const win = Math.max(1, pn.minutes) / 60;
  if (nowHours >= dhuhr - win && nowHours < dhuhr) return { secsLeft: Math.max(0, (dhuhr - nowHours) * 3600) };
  return null;
}

/**
 * Whether the prohibited-time notice goes to the bottom ticker rather than the countdown ring.
 *
 * Simple has no ring — its countdown is words — so on Simple it is the ticker whatever the
 * setting says. The ring mode used to fall back to one small red line in the left column there,
 * which was easy to miss from the back of a hall and was the only place the window was named.
 */
function prohibitedOnTicker(tt: Timetable): boolean {
  return !!tt.prohibitedNotice?.ticker || tt.layout === 'simple';
}

/** The red scrolling message shown along the bottom during a ticker-mode prohibited window.
 *  On Friday the awaited adhan is the Jumu'ah adhan, not "Dhuhr". */
function prohibitedMessage(tt: Timetable, m: Model): string {
  const adhanName = m.isFriday && m.jumuah.length ? "Jumu'ah" : 'Dhuhr';
  return `Prohibited time for prayer — please wait until the ${adhanName} adhan (${fmtShort(dhuhrAdhanHours(m), tt.timeFormat)})`;
}

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** Grammatical list: "A" · "A and B" · "A, B, and C" (Oxford comma). */
function joinList(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

// Maghrib is excluded — it's never a per-day override (always calculated sunset + its offset).
const ICHANGE_KEYS = ['fajr', 'dhuhr', 'asr', 'isha'] as const;
export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** The soonest upcoming Iqāmah change that falls within `daysBefore` days, rendered as a
 *  ready-to-show sentence — or null if none. Considers BOTH a scheduled "from this date"
 *  change (tt.iqamahSchedule) and a per-day CSV override (tt.iqamahYear). A prayer only
 *  "changes" on a date when its effective override there differs BOTH from the rule for that
 *  same date (≥2 min) AND from the effective time the day before (≥2 min). The same-date-vs-
 *  rule test makes DST days and seasonal drift (and an unedited full-year template, whose
 *  rows equal the rule) never trigger it; the vs-day-before test means only the ONSET of a
 *  change fires, not every day it's in effect. Only the four daily prayers are considered
 *  (Maghrib is never overridden; Jumu'ah changes aren't announced here). English sentence;
 *  full localization is a later i18n pass. */
/** A scheduled Iqāmah change, as data rather than as a sentence. */
export interface NextIqamahChange {
  /** the calendar date the change takes effect, in the timetable's timezone */
  year: number;
  month: number;
  day: number;
  /** whole days from today to that date (≥ 1) */
  daysUntil: number;
  /** the prayers that actually change on it, with their NEW Iqāmah time (decimal hours) */
  changed: { key: (typeof ICHANGE_KEYS)[number]; hours: number }[];
}

/**
 * The soonest upcoming Iqāmah change within `withinDays`, as structured data — or null.
 *
 * This is the whole of the detection logic; `upcomingIqamahChange` below is only a sentence
 * formatter over it, and the downloadable announcement poster reads the same result. Keeping
 * one implementation is the point: the comparison rules here are subtle (see the doc comment
 * on the formatter), and a second copy written for the poster would drift from what the
 * screens announce — so the masjid would hand out a notice for a change the screens never
 * mentioned, or vice versa.
 */
export function findIqamahChange(
  tt: Timetable,
  now: Date,
  opts: { minDays: number; maxDays: number; preferLatest?: boolean },
): NextIqamahChange | null {
  const { minDays, maxDays, preferLatest = false } = opts;
  const year = tt.iqamahYear;
  const schedule = tt.iqamahSchedule;
  const hasYear = !!year && Object.keys(year).length > 0;
  const hasSched = !!schedule && schedule.length > 0;
  if ((!hasYear && !hasSched) || tt.latitude == null || tt.longitude == null) return null;
  const tz = tt.timezone || undefined;
  const today = localParts(now, tz);
  const method = resolveMethod(tt);
  const ao = tt.adhanOffsets ?? {};
  const todayUTC = Date.UTC(today.year, today.month - 1, today.day, 12);

  // Rule-derived prayer times per date, memoized (each date is looked at for both itself
  // and as the "day before" of the next date).
  const ptCache = new Map<string, PrayerTimes>();
  const timesFor = (y: number, mo: number, da: number): PrayerTimes => {
    const ck = `${y}-${mo}-${da}`;
    let t = ptCache.get(ck);
    if (!t) {
      const off = timezoneOffsetHours(new Date(Date.UTC(y, mo - 1, da, 12)), tz);
      t = prayerTimes({ year: y, month: mo, day: da }, tt.latitude!, tt.longitude!, off, method, tt.asrMadhab);
      ptCache.set(ck, t);
    }
    return t;
  };
  // The RULE Iqāmah (decimal hours) for a date, ignoring any override — the DST-safe baseline
  // a deliberate override is compared against (both use the same date's UTC offset).
  const ruleIq = (y: number, mo: number, da: number, key: (typeof ICHANGE_KEYS)[number]): number | null =>
    iqamahHours(timesFor(y, mo, da)[key] + (ao[key] ?? 0) / 60, tt.iqamah[key]);
  // The override "HH:MM" on a date: per-day CSV wins over a scheduled "from this date" change.
  const overrideStr = (y: number, mo: number, da: number, key: (typeof ICHANGE_KEYS)[number]): string | undefined =>
    year?.[`${pad2(mo)}-${pad2(da)}`]?.[key] ?? (resolveSchedule(schedule, y, mo, da) as Record<string, string | undefined>)[key];
  // Effective Iqāmah on a date: the override if set, else the rule.
  const effIq = (y: number, mo: number, da: number, key: (typeof ICHANGE_KEYS)[number]): number | null => {
    const ov = overrideStr(y, mo, da, key);
    const ovH = ov ? parseHHMM(ov) : null;
    return ovH != null ? ovH : ruleIq(y, mo, da, key);
  };

  // Candidate change-dates within [1, daysBefore]: each CSV MM-DD's next occurrence (year
  // wrap) plus each schedule from-date (absolute). De-duped by calendar date.
  const cands: { y: number; mo: number; da: number; daysUntil: number }[] = [];
  const seen = new Set<string>();
  const addCand = (y: number, mo: number, da: number): boolean => {
    const candUTC = Date.UTC(y, mo - 1, da, 12);
    if (new Date(candUTC).getUTCMonth() !== mo - 1) return false; // invalid (e.g. Feb-29 non-leap)
    const daysUntil = Math.round((candUTC - todayUTC) / 86400000);
    if (daysUntil < minDays || daysUntil > maxDays) return false;
    const key = `${y}-${mo}-${da}`;
    if (seen.has(key)) return true;
    seen.add(key);
    cands.push({ y, mo, da, daysUntil });
    return true;
  };
  if (hasYear)
    for (const k of Object.keys(year!)) {
      const mm = /^(\d{2})-(\d{2})$/.exec(k);
      if (!mm) continue;
      const mo = Number(mm[1]);
      const da = Number(mm[2]);
      if (mo < 1 || mo > 12 || da < 1 || da > 31) continue;
      // A CSV key is MM-DD, so it recurs annually. Try this year, then the neighbouring one
      // in whichever direction the window runs — looking forward for the NEXT change, back
      // for the most recent one.
      if (!addCand(today.year, mo, da)) addCand(today.year + (preferLatest ? -1 : 1), mo, da);
    }
  if (hasSched)
    for (const e of schedule!) {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(e.from);
      if (m) addCand(Number(m[1]), Number(m[2]), Number(m[3]));
    }
  // Nearest first, from whichever side of today we are looking at: ascending for the next
  // change, descending so the MOST RECENT past change wins when looking back.
  cands.sort((a, b) => (preferLatest ? b.daysUntil - a.daysUntil : a.daysUntil - b.daysUntil));

  for (const c of cands) {
    const prev = new Date(Date.UTC(c.y, c.mo - 1, c.da - 1, 12)); // the calendar day before
    const py = prev.getUTCFullYear();
    const pmo = prev.getUTCMonth() + 1;
    const pda = prev.getUTCDate();
    const changed: { key: (typeof ICHANGE_KEYS)[number]; hours: number }[] = [];
    for (const key of ICHANGE_KEYS) {
      const ov = overrideStr(c.y, c.mo, c.da, key);
      const ovH = ov ? parseHHMM(ov) : null;
      if (ovH == null) continue; // only a deliberate override can be a "change"
      const mins = (a: number, b: number) => Math.abs(Math.round(a * 60) - Math.round(b * 60));
      // vs the effective time the day before: only the ONSET of a change counts
      const beforeH = effIq(py, pmo, pda, key);
      if (beforeH != null && mins(ovH, beforeH) < 2) continue;
      /**
       * vs the rule for the SAME date — but only for a "minutes after Adhan" rule.
       *
       * That comparison exists because such a rule moves with the sun and jumps an hour at a clock
       * change, so an override that merely matches it (an unedited CSV template row) must not read
       * as a change. A FIXED time does neither, and applying the test to it hid real changes: a
       * masjid whose Fajr rule said 6:00 moved Fajr from a scheduled 5:45 back to 6:00, the screens
       * changed, and the reminder and the WhatsApp post named only the Asr change beside it. A
       * "Don't show" rule has no time to compare, which skipped any scheduled Iqamah for it outright.
       */
      if (tt.iqamah[key]?.mode === 'offset') {
        const ruleH = ruleIq(c.y, c.mo, c.da, key);
        if (ruleH == null || mins(ovH, ruleH) < 2) continue;
      }
      changed.push({ key, hours: ovH });
    }
    if (!changed.length) continue;
    return { year: c.y, month: c.mo, day: c.da, daysUntil: c.daysUntil, changed };
  }
  return null;
}

/** The soonest change in the next `withinDays` days, or null. What the on-screen reminder
 *  and the announcement poster both ask for first. */
export function nextIqamahChange(tt: Timetable, now: Date, withinDays: number): NextIqamahChange | null {
  return findIqamahChange(tt, now, { minDays: 1, maxDays: withinDays });
}

/**
 * The most recent change that has ALREADY taken effect, or null.
 *
 * Only the poster uses this, and only as a fallback. A masjid that has just made its seasonal
 * change still wants the notice — to send to people who missed it, or to print for the board —
 * and "there is nothing upcoming" is a poor answer to "give me the times". `daysUntil` comes
 * back ≤ 0 for these, which is how the poster knows to say "took effect on …" rather than
 * "from …".
 */
export function lastIqamahChange(tt: Timetable, now: Date, withinDays: number): NextIqamahChange | null {
  return findIqamahChange(tt, now, { minDays: -withinDays, maxDays: 0, preferLatest: true });
}

/** The upcoming change as a ready-to-show sentence, or null — the bottom-band reminder.
 *  Pure formatting over `nextIqamahChange`; the detection rules live there. */
export function upcomingIqamahChange(tt: Timetable, now: Date, daysBefore: number): string | null {
  const c = nextIqamahChange(tt, now, daysBefore);
  if (!c) return null;
  // "tomorrow" / a weekday within the coming week (unambiguous) / weekday + date further out.
  const dow = new Date(Date.UTC(c.year, c.month - 1, c.day, 12)).getUTCDay();
  const when = c.daysUntil === 1 ? 'tomorrow' : c.daysUntil <= 6 ? WEEKDAYS[dow] : `${WEEKDAYS[dow]}, ${MONTH_NAMES[c.month - 1]} ${c.day}`;
  // English prayer names (the whole sentence is English; a mixed English+Arabic run in one
  // text element would tofu, since FONT_SANS carries no Arabic).
  const clauses = c.changed.map((ch) => `${PRAYER_LABELS.en[ch.key] ?? ch.key} will be at ${fmtShort(ch.hours, tt.timeFormat)}`);
  return `From ${when}, ${joinList(clauses)}`;
}

/** If an Adhan has just arrived (within adhanPopup.seconds of the DISPLAYED Adhan),
 *  which prayer row — drives the brief "it's time for salah" pop-up. */
function adhanPopupRow(tt: Timetable, m: Model, nowHours: number): Row | null {
  const ap = tt.adhanPopup;
  if (!ap?.enabled) return null;
  const win = Math.max(1, ap.seconds) / 3600;
  for (const r of m.rows) {
    if (r.key === 'sunrise' || r.adhan == null) continue;
    if (nowHours >= r.adhan && nowHours < r.adhan + win) return r;
    // Last night's Isha, when its Adhan is after midnight (or the pop-up is still up across it).
    const late = r.key === 'isha' ? m.lateIsha?.adhan : undefined;
    if (late != null && nowHours >= late && nowHours < late + win) return r;
  }
  return null;
}

/** A brief, celebratory pop-up when an Adhan comes in: a centred card (Arabic over
 *  English, gold-accented) over a gentle full-screen dim, shown for the configured
 *  seconds. Not a permanent takeover — it fades and the normal layout returns. */
function adhanPopupView(row: Row, c: Ctx, W: number, H: number): string {
  const out: string[] = [];
  // Gentle dim so the pop-up reads clearly over any layout or background photo.
  out.push(rect(0, 0, W, H, 0, 'rgba(0,0,0,0.45)'));
  const cardW = clamp(Math.min(W, H) * 0.62, 300, 860);
  const cardH = clamp(Math.min(W, H) * 0.26, 150, 360);
  const x = (W - cardW) / 2;
  const y = (H - cardH) / 2;
  const r = clamp(cardH * 0.16, 16, 46);
  // Opaque base (nothing bleeds through) + a gold-tinted glass with a gold hairline.
  out.push(rect(x, y, cardW, cardH, r, hexToRgba(c.p.bg, 0.97)));
  out.push(glass(x, y, cardW, cardH, r, { raised: true, fill: hexToRgba(c.p.gold, 0.1), stroke: hexToRgba(c.p.gold, 0.55) }));
  const cx = x + cardW / 2;
  const eye = clamp(cardH * 0.1, 12, 28);
  out.push(text(cx, y + cardH * 0.26, (c.L.adhanNow ?? "It's time for").toUpperCase(), { size: eye, fill: c.p.goldSoft, weight: 700, anchor: 'middle', letter: 4 }));
  // Arabic (gold) over English (light), like the ring — centred.
  const en = rowName(row, c.L);
  const ar = c.lang !== 'ar' ? (PRAYER_LABELS.ar[row.label] ?? '') : '';
  if (ar) out.push(text(cx, y + cardH * 0.6, ar, { size: clamp(cardH * 0.3, 30, 100), fill: c.p.gold, family: FONT_ARABIC, weight: 700, anchor: 'middle' }));
  out.push(text(cx, y + cardH * (ar ? 0.85 : 0.66), en.toUpperCase(), { size: clamp(cardH * 0.16, 20, 58), fill: c.p.text, family: FONT_DISPLAY, weight: 700, anchor: 'middle', letter: 3 }));
  return out.join('');
}

/** The ahadith to rotate through during salah: the built-in library (minus any the admin
 *  turned off) followed by the admin's own additions. Each carries its salah targeting
 *  (`prayers`) — a built-in's shipped targeting, overridable per masjid. */
function hadithPool(sh: SalahHadith): HadithItem[] {
  const off = new Set(sh.disabledDefaults ?? []);
  const defaults: HadithItem[] = DEFAULT_SALAH_HADITH.filter((d) => !off.has(d.id)).map((d) => ({
    ar: d.ar,
    en: d.en,
    cite: d.cite,
    prayers: sh.defaultPrayers?.[d.id] ?? d.prayers,
  }));
  return [...defaults, ...sh.items];
}

/** A small deterministic string hash (FNV-1a) → uint32. Lets us pick a stable "random"
 *  hadith per salah occurrence with NO render state (the frame render is recomputed from
 *  `now` every second, so Math.random would flicker through ahadith). */
function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Pick the ONE hadith to show for this salah occurrence. If the current prayer has any
 *  ahadith specifically targeted to it, the pick is from THOSE (so a masjid's ‘Asr ahadith
 *  show at ‘Asr, its Fajr ones at Fajr); otherwise it's from the general (untargeted) ahadith.
 *  The choice is stable for the whole salah window — seeded by the date + prayer, so the
 *  stateless per-frame render keeps showing the same one — yet varies day to day. */
export function pickSalahHadith(sh: SalahHadith, prayerKey: string, parts: { year: number; month: number; day: number }): HadithItem | null {
  const pool = hadithPool(sh);
  /**
   * On a Friday the jamā'ah is Jumu'ah, so that is the key this is asked about — but the panel's
   * prayer picker only offers the five daily ones, so NOTHING a masjid has configured can carry
   * 'jumuah'. Without a second key to try, a masjid that had assigned every hadith to a prayer
   * would fall through to the "no prayers set" pool, find it empty, and show no hadith at all
   * through the jamā'ah with the largest attendance of the week.
   *
   * Jumu'ah stands in Dhuhr's place in the day, and Dhuhr is what these were targeted at before
   * the screen learned the difference, so Dhuhr is what it falls back to.
   */
  const keys = prayerKey === 'jumuah' ? ['jumuah', 'dhuhr'] : [prayerKey];
  const specific = pool.filter((h) => h.prayers?.length && keys.some((k) => h.prayers!.includes(k)));
  const eligible = specific.length ? specific : pool.filter((h) => !h.prayers?.length);
  if (!eligible.length) return null;
  return eligible[hashStr(`${parts.year}-${parts.month}-${parts.day}-${prayerKey}`) % eligible.length];
}

/** Which full-screen overlay (if any) is active right now. Precedence: the zawāl
 *  notice, then the pre-Iqāmah countdown, then the during-salah hadith. */
function activeOverlay(tt: Timetable, m: Model, nowHours: number): Overlay | null {
  // (The zawāl prohibited notice is no longer a full-screen takeover — it lives in the
  //  next-prayer ring as a "Prohibited time" countdown; see panelRing / prohibitedRing.)
  // 2) Full-screen countdown for the last minutes before any jamā'ah.
  //
  // The jamā'āt, never `m.rows`: on a Friday the jamā'ah is Jumu'ah, so the rows would announce
  // a Dhuhr Iqāmah nobody is praying and stay silent for the Jumu'ah that everybody is.
  const jamaah: Jamaah[] =
    m.lateIsha?.iqamah != null ? [{ key: 'isha', at: m.lateIsha.iqamah, adhan: m.lateIsha.adhan }, ...m.jamaah] : m.jamaah;
  const ic = tt.iqamahCountdown;
  if (ic?.enabled) {
    const win = Math.max(1, ic.minutes) / 60;
    const j = jamaah.find(
      (x) => x.adhan != null && x.adhan <= nowHours && nowHours >= x.at - win && nowHours < x.at,
    );
    if (j) return { kind: 'iqamah', secs: Math.max(0, (j.at - nowHours) * 3600), key: j.key, ordinal: j.ordinal };
  }
  // 3) During salah (the minutes after each Iqāmah): either black the screen out or show a
  //    rotating hadith. Which prayer's post-Iqāmah window we're in is `inSalah(win)`.
  // Same list as the countdown above, for the same reason: on Friday this window belongs to
  // Jumu'ah, and there is one per jamā'ah.
  const inSalah = (win: number): Jamaah | undefined =>
    jamaah.find((x) => x.at <= nowHours && nowHours < x.at + win);
  // Blackout wins over the hadith when both are enabled — a distraction-free black screen.
  const bo = tt.salahBlackout;
  if (bo?.enabled && inSalah(Math.max(1, bo.minutes) / 60)) return { kind: 'blackout' };
  const sh = tt.salahHadith;
  if (sh?.enabled) {
    // ONE hadith for the whole salah window, chosen per occurrence — prayer-specific ahadith
    // win at their salah, else the general ones (see pickSalahHadith).
    const inRow = inSalah(Math.max(1, sh.minutes) / 60);
    if (inRow) {
      const item = pickSalahHadith(sh, inRow.key, m.parts);
      if (item) return { kind: 'hadith', item };
    }
  }
  return null;
}

/** Calm hadith card over a dimmed scene, shown during salah — Arabic AND English together
 *  (Arabic on top, a little larger; English beneath it), with the citation under both. */
export function salahHadithView(item: HadithItem, clock: ClockText, p: Palette, W: number, H: number): string {
  const out: string[] = [];
  out.push(rect(0, 0, W, H, 0, 'rgba(0,0,0,0.66)'));
  const cardW = Math.min(W * 0.84, 1500);
  const cardH = Math.min(H * 0.72, cardW * 0.6);
  const cx = W / 2;
  const cy = H / 2;
  out.push(glass(cx - cardW / 2, cy - cardH / 2, cardW, cardH, Math.min(cardW, cardH) * 0.05, { glow: p.primary }));

  const ar = sanitizeText(item.ar);
  const en = sanitizeText(item.en);
  const cite = (item.cite ?? '').trim();
  // One typeface for the whole card: Amiri carries full Latin, so English doesn't mix fonts.
  const family = FONT_ARABIC;
  const maxW = cardW * 0.9;
  const maxH = cardH * 0.78;
  const AR_LF = 1.7; // Arabic line-height (it sits taller and connects)
  const EN_LF = 1.4;
  const EN_RATIO = 0.72; // English size relative to Arabic — the secondary line beneath it

  // Lay both blocks out at a given Arabic font size and measure the combined height, so we can
  // autofit the PAIR to the card: grow a short hadith to fill it, then shrink a long one.
  const layout = (fsAr: number) => {
    const fsEn = Math.max(13, fsAr * EN_RATIO);
    const arL = ar ? wrapLines(ar, fsAr, maxW, 14) : [];
    const enL = en ? wrapLines(en, fsEn, maxW, 16) : [];
    const arH = arL.length * fsAr * AR_LF;
    const enH = enL.length * fsEn * EN_LF;
    const gapH = arL.length && enL.length ? fsAr * 0.55 : 0;
    const citeH = cite ? fsEn * 1.5 : 0;
    return { fsAr, fsEn, arL, enL, arH, enH, gapH, citeH, total: arH + gapH + enH + citeH };
  };

  const fsCap = Math.min(120, cardH * 0.3);
  let fs = clamp(W * 0.032, 20, 64);
  let L = layout(fs);
  while (fs < fsCap) {
    const next = Math.min(fs + 2, fsCap);
    const nl = layout(next);
    if (nl.total > maxH) break;
    fs = next;
    L = nl;
  }
  while (L.total > maxH && fs > 13) {
    fs -= 2;
    L = layout(fs);
  }

  // Render the stack, vertically centred: Arabic block, gap, English block, citation.
  const lhAr = L.fsAr * AR_LF;
  const lhEn = L.fsEn * EN_LF;
  let y = cy - L.total / 2;
  for (let i = 0; i < L.arL.length; i++) {
    out.push(text(cx, y + L.fsAr * 0.85 + i * lhAr, L.arL[i], { size: L.fsAr, fill: p.text, family, weight: 500, anchor: 'middle' }));
  }
  y += L.arH + L.gapH;
  for (let i = 0; i < L.enL.length; i++) {
    out.push(text(cx, y + L.fsEn * 0.85 + i * lhEn, L.enL[i], { size: L.fsEn, fill: p.text, family, weight: 500, anchor: 'middle' }));
  }
  y += L.enH;
  if (cite) out.push(text(cx, y + L.fsEn * 1.0, `— ${cite}`, { size: clamp(L.fsEn * 0.82, 13, 28), fill: p.textDim, family: FONT_DISPLAY, weight: 600, anchor: 'middle', letter: 0.5 }));

  // Keep the current time on screen (small, top corner) so the display still tells
  // the time while the congregation prays.
  const timeStr = clock.period ? `${clock.time} ${clock.period}` : clock.time;
  out.push(text(W - clamp(W * 0.03, 22, 60), clamp(H * 0.075, 28, 72), timeStr, { size: clamp(W * 0.018, 16, 34), fill: p.textDim, family: FONT_DISPLAY, weight: 600, anchor: 'end' }));
  return out.join('');
}

/** Completely black the screen during salah — no times, no hadith, nothing to distract
 *  the congregation while they pray. An opaque black rect covers the whole frame. */
function blackoutView(W: number, H: number): string {
  return rect(0, 0, W, H, 0, '#000000');
}

/** Full-screen countdown to a prayer's Iqāmah ("line up for prayer"). */
function iqamahCountdownView(secsLeft: number, prayerKey: string, p: Palette, L: Record<string, string>, W: number, H: number, ordinal?: number): string {
  const out: string[] = [];
  out.push(rect(0, 0, W, H, 0, 'rgba(0,0,0,0.72)'));
  const cx = W / 2;
  const mm = Math.floor(secsLeft / 60);
  const ss = Math.floor(secsLeft % 60);
  const counter = `${pad2(mm)}:${pad2(ss)}`;
  // "JUMU'AH 2 IN 04:12", not "JUMU'AH 2 IQĀMAH IN": a Jumu'ah time IS the jamā'ah, and nobody
  // in a masjid says "the Jumu'ah Iqamah". Every daily prayer keeps its "<PRAYER> IQĀMAH IN",
  // because there the Iqāmah is a separate moment from the Adhan that already sounded.
  const pname = (L[prayerKey] ?? prayerKey).toUpperCase() + (ordinal ? ` ${ordinal}` : '');
  const heading = prayerKey === 'jumuah' ? `${pname} IN` : `${pname} ${(L.iqamah ?? 'Iqamah').toUpperCase()} IN`;
  out.push(text(cx, H * 0.34, heading, { size: clamp(W * 0.02, 18, 44), fill: p.primarySoft, weight: 700, anchor: 'middle', letter: 4 }));
  out.push(text(cx, H * 0.6, counter, { size: clamp(W * 0.16, 90, 360), fill: p.light ? p.text : 'url(#clockg)', family: FONT_DISPLAY, weight: 700, anchor: 'middle', blink: true }));
  out.push(text(cx, H * 0.74, 'Please line up for prayer', { size: clamp(W * 0.016, 14, 30), fill: p.textDim, anchor: 'middle' }));
  return out.join('');
}

function setupNeeded(p: Palette, W: number, H: number, masjidName: string, panelUrl = ''): string {
  const cel: Celestial = { isDay: true, x: W * 0.5, y: H * 0.18 };
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  ${defs(p, false, cel, W, H)}
  ${rect(0, 0, W, H, 0, 'url(#scene)')}
  ${rect(0, 0, W, H, 0, 'url(#cglow)')}
  ${rect(0, 0, W, H, 0, 'url(#khatam)')}
  ${text(W / 2, H * 0.42, masjidName, { size: clamp(W * 0.04, 28, 64), fill: p.primarySoft, family: FONT_DISPLAY, weight: 600, anchor: 'middle' })}
  ${text(W / 2, H * 0.52, 'This screen needs the masjid location', { size: clamp(W * 0.02, 16, 30), fill: p.text, anchor: 'middle' })}
  ${text(W / 2, H * 0.58, `Open the control panel${panelUrl ? ` at ${panelUrl}` : ''} and add the latitude and longitude.`, { size: clamp(W * 0.015, 13, 22), fill: p.textDim, anchor: 'middle' })}
</svg>`;
}

export interface RenderOpts {
  /** data: URI of a custom background image, or null for the themed scene */
  bg?: string | null;
  /**
   * `bg` has ALREADY been through the frost blur, so do not blur it again.
   *
   * The frost is an feGaussianBlur with a standard deviation of 14 across the whole canvas, and it
   * is the single most expensive thing in this file. Measured with resvg on a Raspberry Pi 4, on a
   * real masjid's 1080p timetable and its own wallpaper:
   *
   *   with the frost      4764 ms per frame
   *   frost removed        966 ms
   *   no wallpaper at all  758 ms
   *
   * So blurring costs about 3.8 seconds a frame, every frame — and the blur of a photograph that
   * has not changed is the same blur it was a second ago. A screen that draws once a second was
   * therefore drawing once every five, which is a clock that visibly lurches: setting a wallpaper
   * made the screen worse in a way nothing in the panel would explain.
   *
   * A caller that can hold the blurred result — the Pi does, per background, in its asset cache —
   * blurs once and sets this. The pixels are identical; only the timing changes.
   */
  bgPreblurred?: boolean;
  /** data: URI of a slideshow image. The timetable keeps a column and the picture takes the
   *  rest — landscape side by side, portrait stacked. See `announcementView`. */
  announcement?: string | null;
  /** data: URI of an uploaded masjid logo, or null for the built-in mark */
  logo?: string | null;
  /** auto text-contrast: the render worker sets this true when the custom background
   *  photo is light enough that the theme's light text would wash out (→ use dark text).
   *  Only consulted when the timetable's textColor is "auto" (empty). */
  bgLight?: boolean;
  /** auto accent: a vivid colour the worker pulled from the wallpaper. Used as the
   *  primary colour only when the user hasn't picked a manual accent. */
  autoAccent?: string;
  /** video pipeline: draw only the ticker strip (ffmpeg overlays the moving text) */
  tickerBandOnly?: boolean;
  /** This caller redraws less often than once a second, so draw the blinking parts lit. A colon that
   *  blinks on the second, drawn every second second, is the same half of the blink for ever. */
  steady?: boolean;
  /** Where the control panel is, for the "needs the masjid location" card — a screen running on its
   *  own is reached at its own address, and nobody has told the admin what that is. */
  panelUrl?: string;
  /** when present, click-to-edit text regions are collected here (no extra cost
   *  for the video pipeline, which never passes a sink) */
  sink?: { hotspots: Hotspot[] };
}

// NOTE: `layoutCarousel` is stored and validated but nothing reads it — the burn-in rotation it
// named was removed with the three arrangement presets in v0.37.0, and there is no switch for it in
// the editor either. Left as it is rather than quietly given new behaviour: alternating two designs
// this different every five minutes is a decision for a masjid to ask for, not one to inherit from
// a dead field.

/**
 * The background layer on its own: the photograph, cropped as the scene crops it, frosted.
 *
 * Exists so a caller can pay for the blur once instead of once a frame — see RenderOpts.bgPreblurred
 * for the measurement that makes this worth a function. It is deliberately the SAME element and the
 * SAME filter as `build` emits, written once here, so the two cannot drift into producing different
 * pixels: everything about the crop, the filter region and the deviation lives in this one place.
 */
export function frostedBackgroundSvg(bg: string, width: number, height: number): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<defs>${FROST_FILTER}</defs>` +
    `<image href="${bg}" x="0" y="0" width="${width}" height="${height}" preserveAspectRatio="xMidYMid slice" filter="url(#frost)"/>` +
    `</svg>`
  );
}

export function renderDisplaySvg(tt: Timetable, now: Date, opts: RenderOpts = {}): string {
  const prevHot = HOT;
  HOT = opts.sink ? [] : null;
  try {
    return build(tt, now, opts);
  } finally {
    if (opts.sink && HOT) {
      const { width: W, height: H } = dimsFor(tt.orientation, tt.quality);
      opts.sink.hotspots = HOT.map((h) => ({
        id: h.id,
        value: h.value,
        xPct: (h.x / W) * 100,
        yPct: (h.y / H) * 100,
        wPct: (h.w / W) * 100,
        hPct: (h.h / H) * 100,
      }));
    }
    HOT = prevHot;
  }
}

function build(tt: Timetable, now: Date, opts: RenderOpts): string {
  const { width: W, height: H } = dimsFor(tt.orientation, tt.quality);
  // Blink the time colons once a second (dim on odd seconds).
  COLON_DIM = !opts.steady && Math.floor(now.getTime() / 1000) % 2 === 1;
  const hasImage = !!opts.bg;
  let p = applyTextColor(getPalette(tt.themeId, tt.accent, tt.goldColor), tt.textColor, hasImage, !!opts.bgLight);
  // Auto accent from the wallpaper (only when no manual accent is set).
  if (!tt.accent && opts.autoAccent && /^#?[0-9a-f]{6}$/i.test(opts.autoAccent)) {
    const a = opts.autoAccent.startsWith('#') ? opts.autoAccent : `#${opts.autoAccent}`;
    p = { ...p, primary: a, primarySoft: lighten(a, 0.2), pattern: a };
  }
  // The "simple" layout has no themed scene, no glass, no photo — just a flat colour (the
  // admin's choice, default white) with text flipped light/dark to read on it. Keep the
  // theme's accent/gold for the small touches that still use one (icons, the active row);
  // everything else about `p` is replaced.
  const isSimple = tt.layout === 'simple';
  if (isSimple) {
    // Resolved HERE, after the accent has been settled — including a custom one and the
    // wallpaper-matched one above — so a themed page tracks the colour it is meant to match.
    const raw = (tt.simpleBg || '').trim();
    const simpleBgHex =
      raw === 'theme-light' || raw === 'theme-dark'
        ? simplePage(p.primary, raw === 'theme-dark' ? 'dark' : 'light')
        : /^#?[0-9a-f]{6}$/i.test(raw)
          ? (raw.startsWith('#') ? raw : `#${raw}`)
          : '#ffffff';
    const bgIsLight = relLuminance(simpleBgHex) > 0.6;
    const dtxt = derivedText(bgIsLight ? '#1c2620' : '#f2f6f3');
    /**
     * `derivedText` answers "is this background light or dark" and picks one ink accordingly.
     * That is the right question for white and for near-black — the two the Simple design shipped
     * with — and the wrong one for everything between them, which is now reachable: the page is a
     * colour picker, and an admin who lands on a mid grey gets a page where NEITHER answer works.
     * Measured on #808080: the clock and the masjid name came out at 3.62:1 and the footer note at
     * 2.46:1, while the accent-coloured text beside them was fine, because only that had been
     * routed through `readableOn`.
     *
     * So the three page inks go through it too. They are the LAST thing to be decided, after the
     * page colour is known, and every one of them is drawn straight onto that page — the row
     * bands are the exception and are corrected where they are drawn.
     */
    p = {
      ...p,
      bg: simpleBgHex,
      bg2: simpleBgHex,
      surface: simpleBgHex,
      surface2: simpleBgHex,
      text: readableOn(dtxt.text, simpleBgHex),
      textDim: readableOn(dtxt.textDim, simpleBgHex),
      textFaint: readableOn(dtxt.textFaint, simpleBgHex),
      light: bgIsLight,
    };
  }
  const L = labels(tt.language, tt.labels);
  LIGHTUI = !!p.light;
  const logo = opts.logo ?? null;

  if (tt.latitude == null || tt.longitude == null) {
    return setupNeeded(p, W, H, tt.masjidName || 'Our Masjid', opts.panelUrl);
  }

  const m = buildModel(tt, now);
  const nowHours = m.parts.hour + m.parts.minute / 60 + m.parts.second / 3600;
  const clock = fmtClock(nowHours, tt.timeFormat, tt.showSeconds);

  const remMin = (m.nextHours - nowHours) * 60;
  const remainingSec = Math.max(0, Math.round(remMin * 60));
  // On Friday the ring targets the upcoming Jumu'ah; otherwise the next daily prayer.
  const jm = m.nextJumuah;
  const nextRow = m.rows.find((r) => r.next) ?? m.rows[0];
  const jLabel = L.jumuah ?? "Jumu'ah";
  // With two or more Jumu'ahs the ordinal sits on its OWN line above "JUMU'AH" (the combined
  // "2ND JUMU'AH" was too wide for the ring); the label itself is just "JUMU'AH".
  // No ordinal during the Jumu'ah ADHAN phase (it reads plainly "JUMU'AH … UNTIL ADHAN",
  // mirroring a weekday "DHUHR … UNTIL ADHAN"); the ordinal appears for the jamā'ah phases.
  const nextOrdinal = jm && !jm.adhan && jm.count > 1 ? ordinalEn(jm.ordinal) : '';
  const nextLabel = jm ? jLabel : rowName(nextRow, L);
  const nextArabic = jm ? (PRAYER_LABELS.ar.jumuah ?? '') : (PRAYER_LABELS.ar[nextRow.label] ?? '');
  // "Iqamah in" while inside the current prayer's Adhan->Iqamah window; for Friday, "Adhan"
  // while counting to the Dhuhr adhan (relabeled Jumu'ah) then "Jumu'ah" for each jamā'ah;
  // else "Adhan in".
  const eventWord = jm
    ? (jm.adhan ? (L.athan ?? 'Adhan') : jLabel).toUpperCase()
    : (m.countdownToIqamah ? (L.iqamah ?? 'Iqamah') : (L.athan ?? 'Adhan')).toUpperCase();
  const cw = countdownWords(tt.language);
  const nextEvent = jm
    ? jm.adhan
      ? cw.of(jLabel, L.athan ?? 'Adhan')
      : jm.count > 1
        ? tt.language === 'en' ? `${ordinalEn(jm.ordinal)} ${jLabel}` : `${jLabel} ${jm.ordinal}`
        : jLabel
    : m.countdownToIqamah
      ? cw.of(nextLabel, L.iqamah ?? 'Iqamah')
      : nextLabel;
  // Ring progress: fraction of the current interval (previous Adhan -> next event) elapsed.
  // When a prayer is active the ring fills from its Adhan. In the gap after Fajr — no
  // prayer is active (activeKey is null from Sunrise until Dhuhr) — it fills from Sunrise,
  // so just after Sunrise the ring reads a few percent instead of a full circle (the old
  // `nextHours - 1` fallback, combined with the midnight wrap below, clamped it to 100%).
  const activeRow = m.rows.find((r) => r.key === m.activeKey);
  let prevH = activeRow?.adhan ?? m.times.sunrise;
  // Between two Jumu'ah times the ring should fill from the previous Jumu'ah, not Dhuhr.
  if (jm) {
    const prevJum = m.jumuah.filter((t) => t < jm.time && t <= nowHours).sort((a, b) => b - a)[0];
    if (prevJum != null) prevH = prevJum;
  }
  let now2 = nowHours;
  if (now2 < prevH) now2 += 24;
  let end2 = m.nextHours;
  if (end2 < prevH) end2 += 24;
  const ringProgress = clamp((now2 - prevH) / Math.max(0.001, end2 - prevH), 0, 1);
  // The clock carries its own seconds only in the inline style; in the stacked style they are a
  // separate little block drawn beside it, and formatting them into the string too would print
  // them twice.
  const secondsInline = tt.showSeconds && tt.secondsStyle === 'inline';
  const clockDisp = fmtClock(nowHours, tt.timeFormat, secondsInline);
  const secStr = pad2(m.parts.second);

  const greg = gregorian(m.parts, tt.language, tt.gregorianOffset ?? 0);
  const hij = hijri(m.parts, tt.language, tt.hijriOffset ?? 0);
  // Ticker-mode prohibited window shows a red message that overrides the normal ticker.
  const prohibitedTickerOn = prohibitedOnTicker(tt) && !!prohibitedWindow(tt, m, nowHours);
  const tickerText = prohibitedTickerOn ? prohibitedMessage(tt, m) : activeTickerText(tt, m.parts);
  // Non-ticker prohibited window → the next-prayer ring reframes as a "Prohibited time"
  // notice (no more full-screen takeover), counting down to the Dhuhr adhan.
  const prohibitedRing = !prohibitedOnTicker(tt) && !!prohibitedWindow(tt, m, nowHours);

  const P = Math.round(Math.min(W, H) * 0.05);
  const cel = celestialPos(m.times, nowHours, W, H, P);

  const out: string[] = [];
  // `hasImage` here is really "does the frost filter need defining" — a pre-blurred background
  // needs no filter, and defining one costs nothing but says something untrue about the frame.
  out.push(defs(p, hasImage && !opts.bgPreblurred, cel, W, H));

  // ── Background + sky ───────────────────────────────────────────────────────
  if (isSimple) {
    // No scene, no photo, no sun/moon — a flat page, on purpose. That IS the "simple" look.
    out.push(rect(0, 0, W, H, 0, p.bg));
  } else if (hasImage) {
    // The frost is skipped when the caller has already applied it — see RenderOpts.bgPreblurred.
    const frost = opts.bgPreblurred ? '' : ' filter="url(#frost)"';
    out.push(`<image href="${opts.bg}" x="0" y="0" width="${W}" height="${H}" preserveAspectRatio="xMidYMid slice"${frost}/>`);
    out.push(rect(0, 0, W, H, 0, 'url(#scrim)'));
  } else {
    out.push(rect(0, 0, W, H, 0, 'url(#scene)'));
  }
  // The sun/moon and the glow it casts can be turned off (showCelestial).
  if (!isSimple && tt.showCelestial !== false) {
    out.push(rect(0, 0, W, H, 0, 'url(#cglow)')); // light from the sun/moon
    // Draw the hard disc + light shafts only in landscape, where they sit in the open
    // sky between the cards; portrait has no such gap, so keep just the soft glow (no
    // bright disc blobbing on a card).
    if (W >= H) {
      out.push(celestialBody(cel, W, H)); // the sun or moon itself
      out.push(lightBeams(cel, W, H)); // soft shafts falling over the scene
    }
  }
  // The geometric khatam texture belongs to the themed scene only — never lay it over a
  // custom background photo (the scrim already handles the photo's readability) or the
  // simple layout's flat page.
  if (!isSimple && !hasImage) out.push(rect(0, 0, W, H, 0, 'url(#khatam)'));

  // ── Full-takeover overlays (drawn over the scene, suppress the normal layout
  //    AND the scrolling ticker — see activeTicker) ─────────────────────────────
  const overlay = activeOverlay(tt, m, nowHours);
  if (overlay) {
    // Full-screen overlays always dim to a dark scrim, so use light text even on a light
    // theme (dark-on-dark would be unreadable).
    const pS = p.light ? { ...p, text: '#f2f6f3', textDim: '#c8d3cc', textFaint: '#96a69d' } : p;
    if (overlay.kind === 'iqamah') out.push(iqamahCountdownView(overlay.secs, overlay.key, pS, L, W, H, overlay.ordinal));
    else if (overlay.kind === 'blackout') out.push(blackoutView(W, H));
    else out.push(salahHadithView(overlay.item, clock, pS, W, H));
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${out.join('')}</svg>`;
  }

  // Working area: inset by P, with a reserved bottom band for the ticker (or the small
  // footer line). The Jumu'ah box now lives INSIDE each layout, not a global bottom bar.
  //
  // The upcoming-Iqāmah-change reminder SHARES that band (left slice in red) rather than
  // stacking above it. It used to reserve its own height, which shrank the prayer table and
  // the Jumu'ah box for the days a change was pending — the reminder is a bottom-band
  // matter and should cost the rest of the screen nothing.
  //
  // A prohibited-time (zawāl) message takes the band on its own: it is happening NOW, so it
  // outranks a reminder about a change days away, and two different reds in one strip read
  // as noise.
  const split = bottomBandSplit(tt, now, W, H, !!tickerText);
  const iqNotice = prohibitedTickerOn ? '' : split.notice;
  const iqReserve = iqNotice ? split.reserveW : 0;
  const tkSep = iqNotice ? split.sep : null;
  const tkScroll = iqNotice ? split.scroll : null;
  const bandShown = !!tickerText || !!iqNotice;
  // An announcement puts the masjid's OWN artwork on the screen — which has its own footer, its
  // own type and its own idea of where the bottom edge is. Our calculation-method footnote drawn
  // across it is a watermark on somebody else's poster, so it is suppressed, and the strip it would
  // have reserved goes back to the picture instead of becoming an empty band under it.
  const announcing = !!opts.announcement;
  const bottomCore = bandShown ? split.bandH : tt.showFooter && !announcing ? clamp(H * 0.05, 24, 60) : P;
  const area: Box = { x: P, y: P, w: W - 2 * P, h: H - P - bottomCore };
  const ctx: Ctx = {
    p,
    L,
    logo,
    timeFormat: tt.timeFormat,
    lang: tt.language,
    masjidName: tt.masjidName,
    location: tt.location ?? '',
    clock: clockDisp,
    secStr,
    showSeconds: tt.showSeconds,
    secondsInline,
    greg,
    hij,
    nextLabel,
    nextOrdinal,
    nextArabic,
    eventWord,
    nextEvent,
    remainingSec,
    ringProgress,
    showLogo: tt.showLogo,
    showName: tt.showName !== false,
    showDates: tt.showDates,
    showCountdown: tt.showCountdown,
    showSunrise: tt.showSunrise,
    prohibited: prohibitedRing,
    flash: opts.steady || Math.floor(now.getTime() / 1000) % 2 === 0,
  };

  if (opts.announcement) {
    // The timetable STAYS, beside the picture — see announcementView for why this replaced the
    // full-bleed image, and why it is contain-fit where the full-bleed one was cover-fit.
    //
    // Drawn into `area`, which is the same box every other layout gets: that is what keeps the
    // picture out from under the bottom band. The band used to be painted straight over the
    // image — a scrolling ticker across somebody's poster — and the fix is not to silence the
    // ticker (on a decoder screen the moving text is an ffmpeg filter, so changing it every time
    // the slideshow phase flips would respawn ffmpeg and drop the RTSP stream twice a minute).
    // The fix is to stop putting the picture underneath it. The red Iqāmah-change reminder
    // still draws over everything, deliberately: that one is this app speaking about today.
    out.push(announcementView(area, m, ctx, opts.announcement, isSimple));
  } else {
    out.push(isSimple ? layoutSimple(area, m, ctx) : layoutReference(area, m, ctx));
  }

  // ── Footer (hidden whenever the bottom band is showing — they share that strip) ──
  //    The band is the footer's spot, so anything occupying it hides the footnote: the
  //    scrolling ticker always did, and now the Iqāmah-change reminder does too. Keying this
  //    on `tickerText` alone left the footnote drawn straight over the red reminder whenever
  //    a masjid had no ticker configured.
  // Not over an announcement — see `announcing`. The bottom BAND is different and deliberately
  // still draws over the image: a red "Iqāmah times are changing" reminder is this app speaking
  // about today, and it has to be visible whatever the slideshow is showing.
  if (tt.showFooter && !bandShown && !announcing) {
    const methodNote =
      tt.method === 'Custom'
        ? `Custom ${tt.fajrAngle ?? 18}° / ${tt.ishaAngle ?? 17}° · Asr: ${tt.asrMadhab}`
        : `${METHODS[tt.method]?.label ?? tt.method} · Asr: ${tt.asrMadhab}`;
    out.push(text(W / 2, H - P * 0.5, tt.footerNote || methodNote, { size: clamp(Math.min(W, H) * 0.014, 11, 20), fill: p.textFaint, anchor: 'middle', letter: 0.5, editId: 'footerNote' }));
  }

  // ── The bottom band: ticker and/or the red Iqāmah-change reminder ────────────
  //    Drawn last, over everything — including the slideshow image, so the reminder stays
  //    readable while announcement pictures are cycling.
  if (tickerText) {
    out.push(tickerBand(tickerText, now, p, W, H, !!opts.tickerBandOnly, prohibitedTickerOn, tkScroll, isSimple));
  } else if (iqNotice) {
    // No ticker to share with: paint the band ourselves so the reminder has the same strip
    // a ticker would have occupied. Same "simple has no scene to darken" fix as tickerBand.
    out.push(rect(0, split.y, W, split.bandH, 0, isSimple ? mixHex(p.bg, p.primary, p.light ? 0.08 : 0.14) : hexToRgba(p.bg, 0.6)));
  }
  if (iqReserve > 0) {
    out.push(iqamahReminderPanel(iqNotice, split.fs, split.y, split.bandH, iqReserve));
    if (tkSep) out.push(bandDivider(tkSep, split.y, split.bandH, p));
  }

  // ── Adhan-in pop-up (over everything, incl. the ticker) ──────────────────────
  const apRow = adhanPopupRow(tt, m, nowHours);
  if (apRow) out.push(adhanPopupView(apRow, ctx, W, H));

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${out.join('')}</svg>`;
}
