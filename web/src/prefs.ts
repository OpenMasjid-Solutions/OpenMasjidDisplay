// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/**
 * How this panel looks, per browser (theme, style, accent, clock and text direction), kept in localStorage and
 * applied live. This is NOT masjid config: under OpenMasjidOS it follows the dashboard's own look,
 * handed over by the OpenMasjidOS Fabric. See docs/FABRIC.md.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { withBase } from './base';
import { keepClaim } from './embed';
import type { ClockLook, PlatformShell } from './types';

export interface Prefs {
  theme: 'system' | 'dark' | 'light';
  /** 'colorful' is this app's own blue and raised cards; 'plain' is neutral, in the dashboard's accent. */
  style: 'colorful' | 'plain';
  /** The top bar's clock, as the dashboard shows its own. */
  clock: ClockLook;
  /** The dashboard's accent colour: one of tokens.css's five, or '' for its default. */
  accent: string;
  /** BCP-47 language the dashboard is in — we use it only to decide text direction. */
  lang: string;
  /** Mirror OpenMasjidOS's appearance (on by default under the platform). */
  followOmos: boolean;
}

const KEY = 'omd-prefs';
const DEFAULTS: Prefs = {
  theme: 'system',
  style: 'colorful',
  clock: { show: true, hour24: false, timezone: '' },
  accent: '',
  lang: 'en',
  followOmos: true,
};

export function resolveTheme(theme: Prefs['theme']): 'dark' | 'light' {
  if (theme === 'system') {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  return theme;
}

export function applyTheme(theme: Prefs['theme']): void {
  document.documentElement.setAttribute('data-theme', resolveTheme(theme));
}

export function applyStyle(style: Prefs['style']): void {
  document.documentElement.setAttribute('data-style', style);
}

/** The accents tokens.css has rules for. A Set: the word comes from a link, and an object would answer to "toString". */
const ACCENTS = new Set(['cyan', 'teal', 'sky', 'violet', 'gold']);

export function applyAccent(id: string): void {
  if (ACCENTS.has(id)) document.documentElement.setAttribute('data-accent', id);
  else document.documentElement.removeAttribute('data-accent');
}

/**
 * The languages this panel may be opened in that are written right-to-left.
 *
 * Deliberately a list of language subtags rather than a guess from the region: `ar-EG` and `ar`
 * are both Arabic, and `Intl.Locale.textInfo` is not available everywhere this runs.
 */
const RTL = new Set(['ar', 'fa', 'he', 'ps', 'sd', 'ug', 'ur', 'yi']);

/**
 * Text direction from the dashboard's language.
 *
 * `dir` mirrors the LAYOUT — which side a label sits on, which way a toggle travels — and the
 * panel's own copy is English either way. A volunteer whose dashboard is in Urdu should not have
 * to cross a mirrored dashboard into an app laid out the other way round.
 */
export function applyLang(lang: string): void {
  const base = String(lang || 'en').toLowerCase().split(/[-_]/)[0];
  // `dir` only. `lang` is a claim about what language the CONTENT is in, and this panel's copy is
  // English whatever the dashboard is set to — telling a screen reader it is Arabic would have it
  // pronounce English words with Arabic rules. The spec asks for the direction, and direction is
  // what a mirrored dashboard needs its apps to match.
  document.documentElement.dir = RTL.has(base) ? 'rtl' : 'ltr';
}

const THEME_VALUES = ['system', 'dark', 'light'] as const;
function normTheme(v: unknown): Prefs['theme'] {
  return (THEME_VALUES as readonly string[]).includes(String(v)) ? (v as Prefs['theme']) : 'system';
}

/** What OpenMasjidOS hands over that this panel uses. It has no background picture, so `wallpaper` is
 *  left alone, and `logo` too: the panel shows the masjid's own from its own settings. */
interface OmosAppearance {
  theme?: string;
  style?: string;
  /** `style`, as the short form in the address */
  s?: string;
  clock?: Partial<ClockLook> | null;
  accent?: string;
  lang?: string;
}

const isStyle = (v: unknown): v is Prefs['style'] => v === 'colorful' || v === 'plain';
const normClock = (c: Partial<ClockLook>): ClockLook => ({ show: c.show !== false, hour24: c.hour24 === true, timezone: String(c.timezone ?? '') });

function appearancePatch(p: OmosAppearance): Partial<Prefs> {
  const out: Partial<Prefs> = {};
  if (p.theme != null) out.theme = normTheme(p.theme);
  const style = p.style ?? p.s;
  if (isStyle(style)) out.style = style;
  if (p.clock && typeof p.clock === 'object') out.clock = normClock(p.clock);
  if (typeof p.accent === 'string' && p.accent) out.accent = p.accent;
  if (typeof p.lang === 'string' && p.lang) out.lang = p.lang;
  return out;
}

/** Read the `#omos=…` appearance fragment OpenMasjidOS adds when it opens us
 *  (base64url JSON). Applied once, then taken out of the address; anything else there stays. */
function readOmosFragment(): (OmosAppearance & { embed?: unknown; parentOrigin?: unknown }) | null {
  const m = location.hash.match(/omos=([^&]+)/);
  if (!m) return null;
  // The style may also stand beside it, as `&s=plain`.
  const beside = /[#&]s=(colorful|plain)(?=&|$)/.exec(location.hash)?.[1];
  const rest = location.hash.slice(1).split('&').filter((part) => !part.startsWith('omos=') && part !== `s=${beside}`).join('&');
  history.replaceState(null, '', location.pathname + location.search + (rest && `#${rest}`));
  try {
    let b64 = m[1].replace(/-/g, '+').replace(/_/g, '/');
    b64 += '='.repeat((4 - (b64.length % 4)) % 4);
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    return { s: beside, ...(JSON.parse(new TextDecoder().decode(bytes)) as OmosAppearance) };
  } catch {
    return beside ? { s: beside } : null;
  }
}

function load(): Prefs {
  try {
    const raw = localStorage.getItem(KEY);
    const saved = (raw ? JSON.parse(raw) : {}) as Partial<Prefs>;
    // Only what is still used: an older version kept a background picture here, which can be megabytes.
    return {
      theme: normTheme(saved.theme),
      style: isStyle(saved.style) ? saved.style : DEFAULTS.style,
      clock: normClock(saved.clock ?? DEFAULTS.clock),
      accent: String(saved.accent ?? DEFAULTS.accent),
      lang: String(saved.lang ?? DEFAULTS.lang),
      followOmos: saved.followOmos !== false,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

let state: Prefs = load();
const listeners = new Set<() => void>();

function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* private mode — just won't persist */
  }
}

export const prefsStore = {
  get: () => state,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  patch(part: Partial<Prefs>) {
    state = { ...state, ...part };
    persist();
    if (part.theme !== undefined) applyTheme(state.theme);
    if (part.style !== undefined) applyStyle(state.style);
    if (part.accent !== undefined) applyAccent(state.accent);
    if (part.lang !== undefined) applyLang(state.lang);
    for (const l of listeners) l();
  },
  /** Apply persisted prefs on first load, inherit any OpenMasjidOS hand-off, and
   *  follow OS theme changes live. */
  hydrate() {
    const omos = readOmosFragment();
    if (omos) {
      keepClaim(omos);
      // Opened from OpenMasjidOS → adopt its look and (re)enable following.
      state = { ...state, ...appearancePatch(omos), followOmos: true };
      persist();
    }
    applyTheme(state.theme);
    applyStyle(state.style);
    applyAccent(state.accent);
    applyLang(state.lang);
    window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
      if (state.theme === 'system') applyTheme('system');
    });
  },
};

export function usePrefs(): Prefs {
  return useSyncExternalStore(prefsStore.subscribe, prefsStore.get, prefsStore.get);
}

/** Once the dashboard's top bar has said its style and clock, only it is believed: the two answers are
 *  kept for different times on the way here, and an older one would flip a change back. */
let shellLook: Partial<Prefs> = {};

/** The style and clock that came with the dashboard's top bar. The clock is always the dashboard's; the
 *  style is only while this panel matches it. */
export function adoptShell({ style, clock }: PlatformShell): void {
  shellLook = { ...(clock && { clock: normClock(clock) }), ...(isStyle(style) && { style }) };
  prefsStore.patch(state.followOmos ? shellLook : clock ? { clock: normClock(clock) } : {});
}

/** The dashboard changed its look with this panel inside its page. From then on that is believed over an
 *  older answer still kept on the way here, as with its top bar. */
export function adoptLive(p: OmosAppearance): void {
  shellLook = { ...shellLook, ...appearancePatch(p) };
  prefsStore.patch({ ...shellLook, followOmos: true });
}

/** One-shot pull of OpenMasjidOS's current appearance (the A2 endpoint), through our own server:
 *  this page is https and the platform's own address is not, so a browser blocks asking it. */
export async function fetchOmosAppearance(): Promise<void> {
  try {
    const res = await fetch(withBase('/api/appearance'), { credentials: 'omit' });
    if (!res.ok) return;
    if (!prefsStore.get().followOmos) return;
    prefsStore.patch({ ...appearancePatch((await res.json()) as OmosAppearance), ...shellLook });
  } catch {
    /* server unreachable — keep the current look */
  }
}

/** While "follow OpenMasjidOS" is on, keep theme + accent in sync with the
 *  dashboard (poll periodically and whenever the panel regains focus). */
export function useOmosAppearanceSync(active: boolean): void {
  const { followOmos } = usePrefs();
  useEffect(() => {
    if (!active || !followOmos) return;
    void fetchOmosAppearance();
    const iv = window.setInterval(() => void fetchOmosAppearance(), 45_000);
    const onFocus = () => void fetchOmosAppearance();
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(iv);
      window.removeEventListener('focus', onFocus);
    };
  }, [active, followOmos]);
}
