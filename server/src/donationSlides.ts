// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/**
 * QR slides for OpenMasjid Donations' appeals.
 *
 * The admin picks an appeal; this asks Donations about it through the platform's app-to-app broker
 * (`donations/appeals`, contract v1), draws a QR card and adds it to the timetable's slideshow as an
 * ordinary picture — so a TV player, a browser screen and a Raspberry Pi all show it as they are.
 *
 * Three rules:
 *  - **A link only ever comes from Donations' own answer**, never from the browser, and only when it is
 *    https on the public address that answer names (`appealLink`). A LAN address opens nothing on a
 *    phone using mobile data.
 *  - **Only an ANSWER takes a card down.** An outage, a timeout or an app still starting leaves every
 *    card where it is. A card that was taken down keeps its record, and comes back by itself.
 *  - **The records live beside the timetables, not in them.** A timetable is sent whole to every
 *    screen, and the name of an appeal the masjid switched off must not reach the public.
 */
import type { Announcements, DB, QrSlide } from './types';
import type { Store } from './store';
import { callApp, isPrivateHost, type AppAnswer } from './fabric';
import { saveAnnouncement, removeAnnouncement, uploadFilePath } from './render/background';
import { renderQrCardPng } from './render/qrCard';
import { makeLog } from './logger';

const log = makeLog('qr-slides');

const REFRESH_MS = 60 * 60_000;
/** After no answer, or one that took cards down: soon, so a card is not missing for an hour. */
const RETRY_MS = 5 * 60_000;
/** The slideshow's own limit, as for uploaded pictures. */
export const MAX_IMAGES = 30;
/** A slideshow nobody has set up yet. */
export const emptySlideshow = (): Announcements => ({ enabled: false, images: [], start: '', end: '', everySeconds: 60, forSeconds: 20, imageSeconds: 8 });

export interface Appeal {
  id: string;
  title: string;
  type: string;
  active: boolean;
  ready: boolean;
  /** Donations could not check whether it can take money, which is not the same as "it cannot" */
  unsure: boolean;
  /** '' when there is no public link to put in a code */
  url: string;
  testMode: boolean;
}
export type AppealsAnswer =
  | { state: 'ok'; online: boolean; truncated: boolean; appeals: Appeal[] }
  | { state: 'unavailable' }
  | { state: 'unknown' };

/** An https URL on a real public domain name, or null: no LAN name, no bare address, no login in it. */
function publicHttps(raw: unknown): URL | null {
  if (typeof raw !== 'string' || raw.length > 500) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  const h = u.hostname;
  if (u.protocol !== 'https:' || u.username || u.password) return null;
  // `new URL` has already turned every spelling of an IPv4 address into dotted digits.
  if (!h.includes('.') || /^[\d.]+$/.test(h) || h.endsWith('.') || isPrivateHost(h)) return null;
  return /\.(internal|home|localdomain|arpa|localhost)$/.test(h) ? null : u;
}

/** The appeal's link if it sits under Donations' public address, else ''. */
export function appealLink(url: unknown, publicBaseUrl: unknown): string {
  const base = publicHttps(publicBaseUrl);
  const u = publicHttps(url);
  if (!base || !u || u.origin !== base.origin) return '';
  const under = `${base.pathname.replace(/\/+$/, '')}/`;
  return u.pathname.startsWith(under) && u.pathname.length > under.length ? u.href : '';
}

const line = (v: unknown): string =>
  (typeof v === 'string' ? v : '').replace(/[\s\p{Cc}]+/gu, ' ').trim().slice(0, 120);

/** Donations' reply, read as something that could say anything. */
export function readAppeals(answer: AppAnswer): AppealsAnswer {
  if (answer.state !== 'ok') return answer;
  const d = answer.data as { v?: unknown; online?: unknown; publicBaseUrl?: unknown; truncated?: unknown; appeals?: unknown };
  if (d.v !== 1 || !Array.isArray(d.appeals)) return { state: 'unknown' };
  const appeals: Appeal[] = [];
  for (const row of d.appeals.slice(0, 200) as unknown[]) {
    const a = (row ?? {}) as Record<string, unknown>;
    if (typeof a.id !== 'string' || !/^[\w-]{1,80}$/.test(a.id)) continue;
    appeals.push({
      id: a.id,
      title: line(a.title) || 'Donate',
      type: a.type === 'zakat' || a.type === 'tuition' ? a.type : 'donation',
      active: a.active === true,
      ready: a.ready === true,
      unsure: a.readyReason === 'unreachable',
      url: appealLink(a.url, d.publicBaseUrl),
      testMode: a.testMode === true,
    });
  }
  return { state: 'ok', online: d.online === true, truncated: d.truncated === true, appeals };
}

export const fetchAppeals = async (): Promise<AppealsAnswer> =>
  readAppeals(await callApp('donations', 'appeals/list', {}));

/** Can this appeal go on a wall now? */
export const offerable = (a: Appeal): boolean => a.active && a.ready && a.url !== '';

/** What the answer means for one slide: the appeal to show, why not, or null for "it did not say". */
function verdict(s: QrSlide, r: Exclude<AppealsAnswer, { state: 'unknown' }>): Appeal | NonNullable<QrSlide['hidden']> | null {
  if (r.state === 'unavailable') return 'unavailable';
  const a = r.appeals.find((x) => x.id === s.appealId);
  if (!a) return r.truncated ? null : 'deleted';
  if (!a.active) return 'closed';
  if (!r.online || !a.url) return 'offline';
  if (a.ready) return a;
  return a.unsure ? null : 'not-ready';
}

/**
 * Make the stored slides match what Donations said. Nothing in here awaits, so no other change can
 * land half way through, and nothing is written when nothing changed.
 */
export function applyAppeals(store: Store, r: AppealsAnswer): void {
  if (r.state === 'unknown') return;
  const changes: { file: string; next: QrSlide }[] = [];
  for (const s of store.db.qrSlides ?? []) {
    const v = verdict(s, r);
    if (v === null) continue;
    if (typeof v === 'string') {
      if (s.hidden !== v) changes.push({ file: s.file, next: { ...s, hidden: v } });
      continue;
    }
    const next: QrSlide = { ...s, title: v.title, type: v.type, url: v.url, hidden: undefined };
    if (s.title !== v.title || s.type !== v.type || s.url !== v.url || !uploadFilePath(s.file)) {
      try {
        next.file = saveAnnouncement(s.timetableId, 'image/png', renderQrCardPng(next));
      } catch (err) {
        log.warn(`could not redraw a QR slide: ${err instanceof Error ? err.message : err}`);
        continue; // the card that is up is better than none
      }
    }
    if (s.hidden || next.file !== s.file) changes.push({ file: s.file, next });
  }
  if (!changes.length) return;
  store.update((db) => {
    for (const { file, next } of changes) {
      db.qrSlides = (db.qrSlides ?? []).map((s) => (s.file === file ? next : s));
      const a = db.timetables.find((t) => t.id === next.timetableId)?.announcements;
      if (!a) continue;
      if (next.hidden) a.images = a.images.filter((f) => f !== file);
      else if (a.images.includes(file)) a.images = a.images.map((f) => (f === file ? next.file : f));
      else a.images = [...a.images, next.file];
    }
  });
  for (const { file, next } of changes) if (next.file !== file) removeAnnouncement(file);
}

/** Why there is nothing to choose, in words for the admin. */
const UNKNOWN = 'OpenMasjid Donations didn’t answer just now. Wait a minute, then try again.';
const OFFLINE =
  'OpenMasjid Donations isn’t shared online yet, so a phone couldn’t open the link. Turn it on in OpenMasjidOS → Settings → Remote access, then try again.';
const UNAVAILABLE =
  'OpenMasjid Donations isn’t available here. Install it from OpenMasjidOS, or update it if you already have it, then try again.';

export function whyNothing(r: AppealsAnswer): string {
  if (r.state === 'unknown') return UNKNOWN;
  if (r.state === 'unavailable') return UNAVAILABLE;
  if (!r.online) return OFFLINE;
  return r.appeals.some(offerable) ? '' : 'No appeal is ready to take donations yet. Switch one on in OpenMasjid Donations, then try again.';
}

/** Put one appeal on a timetable's slideshow. Resolves to a sentence when it cannot be done. */
export async function addQrSlide(store: Store, timetableId: string, appealId: string): Promise<string | null> {
  const r = await fetchAppeals();
  const why = whyNothing(r);
  if (why || r.state !== 'ok') return why;
  const a = r.appeals.find((x) => x.id === appealId);
  if (!a || !offerable(a)) return 'That appeal can’t take donations right now. Choose another one.';
  // Read after the wait: the timetable may have changed, or gone, in the meantime.
  const tt = store.db.timetables.find((t) => t.id === timetableId);
  if (!tt) return 'That timetable no longer exists.';
  if ((store.db.qrSlides ?? []).some((s) => s.timetableId === timetableId && s.appealId === appealId)) {
    return 'That appeal already has a slide on this timetable.';
  }
  if ((tt.announcements?.images.length ?? 0) >= MAX_IMAGES) return `A slideshow can have at most ${MAX_IMAGES} pictures. Remove one first.`;
  const slide = { timetableId, appealId, title: a.title, type: a.type, url: a.url };
  const file = saveAnnouncement(timetableId, 'image/png', renderQrCardPng(slide));
  store.update((db) => {
    const t = db.timetables.find((x) => x.id === timetableId)!;
    const s = (t.announcements ??= emptySlideshow());
    // The first picture is a clear request to see it. With others already there, a slideshow that is
    // off was switched off by somebody, and turning it on would bring those back too.
    if (s.images.length === 0) s.enabled = true;
    s.images = [...s.images, file];
    db.qrSlides = [...(db.qrSlides ?? []), { file, ...slide }];
  });
  return null;
}

/** Drop the records of a picture that was deleted, or of a whole timetable. */
export function forgetQrSlides(db: DB, gone: (s: QrSlide) => boolean): void {
  if (db.qrSlides?.some(gone)) db.qrSlides = db.qrSlides.filter((s) => !gone(s));
}

/** Asks Donations again every hour, and only while there is a slide to ask about. */
export class DonationSlides {
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;
  constructor(private readonly store: Store) {}

  start(): void {
    this.next(15_000); // the platform and Donations may be starting with us
  }
  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }
  private next(ms: number): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => void this.refresh().then((wait) => this.next(wait)), ms);
    this.timer.unref?.();
  }
  /** Resolves to how long to wait before asking again. */
  async refresh(): Promise<number> {
    try {
      if (!this.store.db.qrSlides?.length) return REFRESH_MS;
      const r = await fetchAppeals();
      applyAppeals(this.store, r);
      return r.state === 'ok' && r.online ? REFRESH_MS : RETRY_MS;
    } catch (err) {
      log.warn(`QR slide refresh failed: ${err instanceof Error ? err.message : err}`);
      return RETRY_MS;
    }
  }
}
