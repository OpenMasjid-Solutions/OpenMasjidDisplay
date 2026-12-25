// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/**
 * slideCommands.ts — the slideshow pictures of a timetable, managed by message.
 *
 * `slides-list`, `slides-add` and `slides-remove`, run by the platform through the commands route
 * (fabricCommands.ts owns who may call). The request and reply shapes are the contract OpenMasjidOS
 * is written against: docs/USING_THE_FABRIC.md §7.
 *
 *  - **A picture is redrawn, never stored as it came.** ffmpeg turns it into a plain PNG: the screens
 *    cannot draw WebP, a phone photo can carry the place it was taken, and the file is served publicly.
 *  - **A number is only a position**, and a donation slide can come or go by itself. `expect` lets the
 *    caller say which pictures it showed the admin, so a "YES" cannot remove a different one.
 */
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import type { DB, Timetable } from './types';
import type { Store } from './store';
import { MAX_IMAGES, emptySlideshow, forgetQrSlides } from './donationSlides';
import {
  announcementLabel,
  checkUploadedImage,
  removeAnnouncement,
  saveAnnouncement,
  sniffImageMime,
  uploadFilePath,
} from './render/background';

const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';

/** The picture itself, decoded. */
export const SLIDE_MAX_BYTES = 5 * 1024 * 1024;
/** The whole request: that picture as base64, plus room for the other fields. */
export const SLIDE_BODY_MAX = Math.ceil(SLIDE_MAX_BYTES / 3) * 4 + 8_000;
/** The platform cuts our text at 1000 characters. */
const TEXT_MAX = 1000;

export const TOO_LARGE = 'That picture is too large. Please send one under 5 MB.';

/** The reader to use for each type we take. Naming it stops ffmpeg guessing another format. */
const DEMUXER: Record<string, string> = { 'image/jpeg': 'jpeg_pipe', 'image/png': 'png_pipe', 'image/webp': 'webp_pipe' };

export type SlideReply = Record<string, unknown> & { ok: boolean };
type Convert = (data: Buffer, mime: string) => Promise<Buffer | null>;

export interface Slide {
  number: number;
  /** the stored filename: stays with the picture while its number changes */
  id: string;
  title: string;
  source: 'uploaded' | 'donation QR';
  /** ISO, or null when the file is missing */
  added: string | null;
}

/** A clean PNG of at most 1920 px a side, the right way up and with nothing hidden in it, or null. */
export const toCleanPng: Convert = (data, mime) =>
  new Promise((resolve) => {
    const child = execFile(
      FFMPEG,
      [
        '-hide_banner', '-loglevel', 'error', '-threads', '1',
        // stdin is all it may read, and a small file that unpacks to a huge picture is refused.
        '-protocol_whitelist', 'pipe', '-max_pixels', '24000000',
        '-f', DEMUXER[mime], '-i', 'pipe:0', '-frames:v', '1',
        // Newer ffmpeg copies EXIF into the PNG through the frame, which -map_metadata does not stop.
        '-vf', "sidedata=mode=delete,scale='min(1920,iw)':'min(1920,ih)':force_original_aspect_ratio=decrease",
        '-map_metadata', '-1', '-pix_fmt', 'rgba', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1',
      ],
      // The platform waits 10 s for the whole answer.
      { encoding: 'buffer', maxBuffer: 16 * 1024 * 1024, timeout: 8_000, killSignal: 'SIGKILL' },
      (err, out) => resolve(!err && sniffImageMime(out) === 'image/png' ? out : null),
    );
    child.stdin?.on('error', () => {}); // it stopped reading; the callback says why
    child.stdin?.end(data);
  });

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const nameOf = (t: Timetable): string => t.name.trim() || t.masjidName.trim() || 'your timetable';
const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const plural = (n: number): string => `${n} picture${n === 1 ? '' : 's'}`;
const fail = (error: string, extra: object = {}): SlideReply => ({ ok: false, error, ...extra });

export function listSlides(db: DB, tt: Timetable): Slide[] {
  return (tt.announcements?.images ?? []).map((file, i) => {
    const qr = db.qrSlides?.find((s) => s.timetableId === tt.id && s.file === file);
    let added: string | null = null;
    try {
      const f = uploadFilePath(file);
      if (f) added = fs.statSync(f.path).mtime.toISOString();
    } catch {
      /* removed between the two looks */
    }
    return {
      number: i + 1,
      id: file,
      title: qr ? qr.title : announcementLabel(file) || 'Unnamed picture',
      source: qr ? 'donation QR' : 'uploaded',
      added,
    };
  });
}

const slideLine = (s: Slide, tt: Timetable): string => {
  const on = s.added
    ? `, added ${new Date(s.added).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: tt.timezone || undefined })}`
    : '';
  return `${s.number}. ${clip(s.title, 60)} (source: ${s.source}${on})`;
};

/** Head, rows and tail within the platform's limit, saying so when rows had to be left out. */
function message(head: string, rows: string[], tail = ''): string {
  let room = TEXT_MAX - head.length - tail.length - 80;
  let n = 0;
  while (n < rows.length && (room -= rows[n].length + 1) >= 0) n++;
  const cut = rows.length - n;
  return [head, '', ...rows.slice(0, n), ...(cut ? [`…and ${cut} more. The Display panel shows them all.`] : []), ...(tail ? ['', tail] : [])].join('\n');
}

/** "1", "1,3", "1 and 3", "#5" or "all", as numbers in order; or why not. */
export function parseSelection(raw: string, count: number): number[] | string {
  const range = count === 1 ? 'There is only picture 1.' : `Choose from 1 to ${count}.`;
  const s = raw.trim().toLowerCase();
  if (s === 'all') return Array.from({ length: count }, (_, i) => i + 1);
  const parts = s.split(/[\s,;&]+|\band\b/).filter(Boolean);
  if (!parts.length) return `Say which pictures to remove, like 1, or 1,3, or all. ${range}`;
  if (!parts.every((p) => /^#?\d{1,4}$/.test(p))) return `Send picture numbers like 1, or 1,3, or the word all. ${range}`;
  const nums = [...new Set(parts.map((p) => Number(p.replace('#', ''))))].sort((a, b) => a - b);
  const bad = nums.filter((n) => n < 1 || n > count);
  return bad.length ? `There is no picture ${bad.join(' or ')}. ${range} Nothing was removed.` : nums;
}

export class SlideCommands {
  /** One conversion at a time: this process also draws every screen. */
  private converting: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly store: Store,
    private readonly convert: Convert = toCleanPng,
  ) {}

  async run(command: string, body: Record<string, unknown>): Promise<SlideReply> {
    const p = this.pick(body, command === 'slides-remove');
    if (!p.tt) {
      const all = this.store.db.timetables;
      const twice = (t: Timetable) => all.filter((x) => nameOf(x).toLowerCase() === nameOf(t).toLowerCase()).length > 1;
      const text = all.length
        ? message(p.why, all.map((t) => `• ${clip(nameOf(t), 80)}${twice(t) ? ` (${t.id})` : ''}`))
        : 'There is no timetable yet. Make one in the Display panel first.';
      const timetables = all.map((t) => ({ id: t.id, name: nameOf(t) }));
      // Only the list can be carried on by a plain answer: the others would lose the picture or the numbers.
      return command === 'slides-list' && all.length
        ? { ok: true, text, timetables, followUp: { token: 'slides-list' } }
        : fail(text, { timetables });
    }
    if (command === 'slides-add') return this.add(p.tt, body);
    if (command === 'slides-remove') return this.remove(p.tt, p.rest, body);
    return this.list(p.tt);
  }

  /** The timetable named by `timetable`, or at the start of the typed text, or the only one. */
  private pick(body: Record<string, unknown>, takesRest: boolean): { tt: Timetable; rest: string } | { tt: null; why: string } {
    const all = this.store.db.timetables;
    const text = str(body.text);
    const asked = str(body.timetable);
    if (asked) {
      const byId = all.filter((t) => t.id === asked);
      const hits = byId.length ? byId : all.filter((t) => nameOf(t).toLowerCase() === asked.toLowerCase());
      if (hits.length === 1) return { tt: hits[0], rest: text };
      return { tt: null, why: hits.length ? 'More than one timetable has that name. Which one?' : 'No timetable has that name. These are yours:' };
    }
    // The longest match wins, so "Hall 2" is never read as picture 2 on "Hall".
    let len = 0;
    let hits: Timetable[] = [];
    for (const t of all) {
      for (const label of [t.id, nameOf(t)]) {
        if (label.length < len || hits.includes(t) && label.length === len) continue;
        if (text.slice(0, label.length).toLowerCase() !== label.toLowerCase() || /^[^\s,:]/.test(text.slice(label.length))) continue;
        hits = label.length > len ? [t] : [...hits, t];
        len = label.length;
      }
    }
    if (!hits.length && all.length === 1) hits = all;
    const rest = text.slice(len).replace(/^[\s,:]+/, '');
    if (hits.length === 1 && (takesRest || !rest)) return { tt: hits[0], rest };
    if (hits.length > 1) return { tt: null, why: 'More than one timetable has that name. Which one?' };
    if (!text) return { tt: null, why: 'Which timetable? Send its name:' };
    return { tt: null, why: takesRest ? 'Say which timetable, then the picture numbers. These are yours:' : 'No timetable has that name. These are yours:' };
  }

  private list(tt: Timetable): SlideReply {
    const slides = listSlides(this.store.db, tt);
    const enabled = tt.announcements?.enabled ?? false;
    return {
      ok: true,
      text: slides.length
        ? message(`*Slideshow pictures on ${nameOf(tt)}*`, slides.map((s) => slideLine(s, tt)), enabled ? '' : 'The slideshow is switched off.')
        : `No slideshow images on ${nameOf(tt)} yet.`,
      timetable: { id: tt.id, name: nameOf(tt) },
      enabled,
      slides,
    };
  }

  private async add(tt: Timetable, body: Record<string, unknown>): Promise<SlideReply> {
    const a = (body.attachment ?? {}) as Record<string, unknown>;
    const b64 = str(a.base64).replace(/\s+/g, '');
    if (!b64) return fail('Send the picture together with this command, as a JPG, PNG or WebP.');
    if (b64.length > SLIDE_BODY_MAX) return fail(TOO_LARGE);
    const buf = /[^A-Za-z0-9+/=]/.test(b64) ? Buffer.alloc(0) : Buffer.from(b64, 'base64');
    if (buf.length > SLIDE_MAX_BYTES) return fail(TOO_LARGE);
    // The bytes decide. The type a phone or chat app gives is often only the file's ending.
    const mime = sniffImageMime(buf) ?? '';
    if (!(mime in DEMUXER)) return fail('That file isn’t a picture the slideshow can use. Please send a JPG, PNG or WebP.');
    if (mime !== 'image/webp') {
      const chk = checkUploadedImage(buf);
      if ('error' in chk) return fail(chk.error);
    }
    const full = `The slideshow on ${nameOf(tt)} already has ${MAX_IMAGES} pictures, which is the most it can hold. Remove one first.`;
    if ((tt.announcements?.images.length ?? 0) >= MAX_IMAGES) return fail(full);

    const job = this.converting.then(() => this.convert(buf, mime));
    this.converting = job.catch(() => {});
    const png = await job;
    if (!png) return fail('That picture could not be opened. It may be damaged, moving, or too large. Please try another one.');

    // Read again after the wait: the timetable may have changed, or gone, in the meantime.
    const now = this.store.db.timetables.find((t) => t.id === tt.id);
    if (!now) return fail('That timetable no longer exists.');
    if ((now.announcements?.images.length ?? 0) >= MAX_IMAGES) return fail(full);
    const wasOn = now.announcements?.enabled ?? false;
    const where = { timetable: { id: now.id, name: nameOf(now) } };
    // A preview must never change anything, whichever command it is sent to.
    if (isPreview(body)) return { ok: true, dryRun: true, text: `That picture can be added to ${nameOf(now)}. Nothing has been added yet.`, ...where };
    const file = saveAnnouncement(now.id, 'image/png', png, str(a.filename));
    this.store.update((db) => {
      const t = db.timetables.find((x) => x.id === now.id)!;
      const s = (t.announcements ??= emptySlideshow());
      s.images = [...s.images, file];
      s.enabled = true;
    });
    const after = this.store.db.timetables.find((t) => t.id === now.id)!;
    const slides = listSlides(this.store.db, after);
    const slide = slides[slides.length - 1];
    return {
      ok: true,
      text: `Added as picture ${slide.number} on ${nameOf(after)}.${wasOn ? '' : ` The slideshow was off, so it is now on, showing ${plural(slides.length)}.`}`,
      ...where,
      slide,
      count: slides.length,
    };
  }

  private remove(tt: Timetable, rest: string, body: Record<string, unknown>): SlideReply {
    const slides = listSlides(this.store.db, tt);
    const name = nameOf(tt);
    if (!slides.length) return fail(`No slideshow images on ${name} yet.`);
    // String() takes a number or a list as well: [1, 3] reads "1,3".
    const nums = parseSelection(body.selection == null ? rest : String(body.selection), slides.length);
    if (typeof nums === 'string') return fail(nums, { count: slides.length });
    const gone = nums.map((n) => slides[n - 1]);
    const rows = gone.map((s) => slideLine(s, tt));
    const where = { timetable: { id: tt.id, name } };
    if (isPreview(body)) {
      return {
        ok: true,
        dryRun: true,
        text: message(`This will remove ${gone.length} of ${plural(slides.length)} from ${name}:`, rows, 'Nothing has been removed yet.'),
        ...where,
        slides: gone,
        remaining: slides.length - gone.length,
      };
    }
    if (body.expect !== undefined && JSON.stringify(body.expect) !== JSON.stringify(gone.map((s) => s.id))) {
      return fail('The slideshow changed since you were shown that list, so nothing was removed. Ask for the list again.');
    }
    const files = new Set(gone.map((s) => s.id));
    this.store.update((db) => {
      const a = db.timetables.find((t) => t.id === tt.id)?.announcements;
      if (a) a.images = a.images.filter((f) => !files.has(f));
      // Without this the hourly check would put a removed donation slide back.
      forgetQrSlides(db, (s) => s.timetableId === tt.id && files.has(s.file));
    });
    for (const f of files) if (f.startsWith(`${tt.id}.ann.`)) removeAnnouncement(f);
    const left = slides.length - gone.length;
    return {
      ok: true,
      text: message(`Removed ${plural(gone.length)} from ${name}:`, rows, left ? `${plural(left)} left.` : 'No pictures left.'),
      ...where,
      removed: gone,
      remaining: left,
    };
  }
}

/** Anything but a clear no counts as a preview, so a caller's "true" can never delete. */
const isPreview = (body: Record<string, unknown>): boolean => body.dryRun != null && body.dryRun !== false;
