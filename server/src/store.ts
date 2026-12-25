// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/** Durable JSON store for all app state, kept in the data volume. */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from './config';
import { makeLog } from './logger';
import { normLayout } from './validate';
import type {
  DB,
  Timetable,
  CalcMethod,
  AsrMadhab,
  TimeFormat,
  Lang,
  Quality,
  IqamahConfig,
  TimetableSound,
} from './types';

const log = makeLog('store');
const DB_VERSION = 1;
/** Length of the session-cookie HMAC secret. A stored secret shorter than this is
 *  treated as damaged and replaced rather than used (see loadSecret). */
const SECRET_BYTES = 32;

const errMsg = (err: unknown): string => (err instanceof Error ? err.message : String(err));

const VALID_METHODS: CalcMethod[] = ['MWL', 'ISNA', 'Egypt', 'Makkah', 'Karachi', 'Custom'];

function pick<T extends string>(value: string, allowed: T[], fallback: T): T {
  return (allowed as string[]).includes(value) ? (value as T) : fallback;
}

/** Short, URL-safe id with a kind prefix, e.g. "tv_a1b2c3". */
export function rid(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(4).toString('hex')}`;
}

/**
 * A capability token for a web screen's public URL.
 *
 * Deliberately NOT `rid()`. An id only has to be unique among a few dozen screens, and four
 * random bytes is plenty for that; this value is the ONLY thing standing between the open
 * internet and a screen's page, so it is sized to be unguessable rather than merely unique.
 * 16 bytes base64url ≈ 128 bits — the same order as the session-cookie secret.
 */
export function screenToken(): string {
  return crypto.randomBytes(16).toString('base64url');
}

export function defaultIqamah(): IqamahConfig {
  return {
    fajr: { mode: 'offset', offset: 20 },
    dhuhr: { mode: 'offset', offset: 10 },
    asr: { mode: 'offset', offset: 10 },
    maghrib: { mode: 'offset', offset: 5 },
    isha: { mode: 'offset', offset: 10 },
  };
}

function seededTimetable(): Timetable {
  const s = config.seed;
  const lat = Number.parseFloat(s.latitude);
  const lng = Number.parseFloat(s.longitude);
  return {
    id: rid('tt'),
    name: 'Main timetable',
    themeId: 'emerald',
    orientation: 'landscape',
    quality: s.quality,
    layout: 'modern',
    layoutCarousel: false,
    simpleBg: '',
    masjidName: s.masjidName || 'Our Masjid',
    location: '',
    latitude: Number.isFinite(lat) && Math.abs(lat) <= 90 ? lat : null,
    longitude: Number.isFinite(lng) && Math.abs(lng) <= 180 ? lng : null,
    method: pick<CalcMethod>(s.method, VALID_METHODS, 'MWL'),
    fajrAngle: 18,
    ishaAngle: 17,
    asrMadhab: pick<AsrMadhab>(s.asrMadhab, ['Standard', 'Hanafi'], 'Hanafi'),
    timezone: s.timezone,
    timeFormat: pick<TimeFormat>(s.timeFormat, ['12h', '24h'], '12h'),
    language: pick<Lang>(s.language, ['en', 'ar', 'ur'], 'en'),
    hijriOffset: 0,
    gregorianOffset: 0,
    iqamah: defaultIqamah(),
    jumuah: ['13:30'],
    showSunrise: true,
    sound: { adhan: false, iqamah: false, adhanClip: '', iqamahClip: '' },
    ishraqMinutes: 0,
    linkedTo: '',
    showCountdown: true,
    showDates: true,
    showLogo: true,
    showSeconds: false,
    secondsStyle: 'stacked',
    showFooter: true,
    showCelestial: true,
    showName: true,
    backgroundImage: '',
    logoImage: '',
    // Show the built-in library of ahadith on Salāh during prayer out of the box (the
    // admin can turn individual ones off or add their own in Settings).
    salahHadith: { enabled: true, minutes: 15, items: [] },
    footerNote: '',
    createdAt: new Date().toISOString(),
  };
}

/** Backfill fields added in later versions onto a stored timetable, so an upgrade
 *  never silently hides elements that didn't exist as toggles before. */
/** One clip used to play at both Adhan and Iqamah. It becomes BOTH slots' clip — the same file,
 *  which `setSoundClip` knows not to delete while either still names it — so a masjid's own sound
 *  keeps playing exactly where it did. */
function migrateSound(s: unknown): TimetableSound {
  const o = (s ?? {}) as Partial<TimetableSound> & { clip?: string };
  return {
    adhan: !!o.adhan,
    iqamah: !!o.iqamah,
    adhanClip: o.adhanClip ?? o.clip ?? '',
    iqamahClip: o.iqamahClip ?? o.clip ?? '',
  };
}

function migrateTimetable(t: Timetable): Timetable {
  return {
    ...t,
    // Through normLayout, so a store written before v0.70 — where this held 'centered',
    // 'clockTop' or 'split' — comes back as a design that still exists.
    layout: normLayout(t.layout),
    layoutCarousel: t.layoutCarousel ?? false,
    textColor: t.textColor ?? '',
    showCountdown: t.showCountdown ?? true,
    showDates: t.showDates ?? true,
    showLogo: t.showLogo ?? true,
    showSeconds: t.showSeconds ?? false,
    sound: migrateSound(t.sound),
    ishraqMinutes: t.ishraqMinutes ?? 0,
    linkedTo: t.linkedTo ?? '',
    // Every timetable stored before this field existed reads back as the original look.
    secondsStyle: t.secondsStyle === 'inline' ? 'inline' : 'stacked',
    showFooter: t.showFooter ?? true,
    showCelestial: t.showCelestial ?? true,
    showName: t.showName ?? true,
    bitrate720: t.bitrate720,
    bitrate1080: t.bitrate1080,
    location: t.location ?? '',
    hijriOffset: t.hijriOffset ?? 0,
    gregorianOffset: t.gregorianOffset ?? 0,
    fajrAngle: t.fajrAngle ?? 18,
    ishaAngle: t.ishaAngle ?? 17,
    backgroundImage: t.backgroundImage ?? '',
    logoImage: t.logoImage ?? '',
    // Drop methods we no longer support (was Tehran/Jafari) → safe default.
    method: VALID_METHODS.includes(t.method) ? t.method : 'MWL',
  };
}

function freshDB(): DB {
  return {
    version: DB_VERSION,
    admin: null,
    volunteerAuth: null,
    settings: {
      defaultQuality: config.seed.quality as Quality,
      scheduleTimezone: config.seed.timezone,
      volunteerEnabled: false,
      volunteerRemote: true,
      // Off, with no group and no timetable chosen. Configuring a WhatsApp gateway for
      // something else is not a request to start messaging the congregation from here.
      whatsapp: { iqamahChange: false, groupId: '', groupLabel: '', timetableId: '', daysBefore: 1 },
      // Beta, so off until asked for.
      webScreensBeta: false,
    },
    timetables: [seededTimetable()],
    sources: [],
    tvs: [],
    schedules: [],
    reports: [],
    qrSlides: [],
  };
}

export type ChangeListener = () => void;

/**
 * The fields a LINKED timetable takes from the one it is linked to.
 *
 * Times only. The look — layout, theme, orientation, wallpaper, which elements are on — stays
 * each screen's own, because the whole point is one masjid's times shown on several different
 * screens, not several copies of one screen.
 */
const SYNCED_FIELDS = [
  'latitude', 'longitude', 'timezone', 'method', 'fajrAngle', 'ishaAngle', 'asrMadhab',
  'iqamah', 'iqamahSchedule', 'iqamahYear', 'jumuah', 'adhanOffsets',
  'hijriOffset', 'gregorianOffset', 'ishraqMinutes',
] as const;

/**
 * Make every linked timetable match its main.
 *
 * Called from `Store.update`, which is the single funnel every write goes through — so creating,
 * editing, duplicating and deleting a timetable, and the CSV and schedule endpoints that write
 * times straight onto a main, all keep the links true without each remembering to. Doing it per
 * endpoint is how one of them ends up forgotten.
 *
 * One level deep, deliberately: a main that is itself linked would chain, and a chain can cycle,
 * and a cycle here is an infinite copy. A link to a missing, deleted or linked timetable, or to
 * itself, is dropped rather than honoured — so deleting a main quietly frees its children.
 */
function applyLinks(db: DB): void {
  for (const t of db.timetables) followLink(t, db.timetables);
}

/**
 * Give one timetable its main's times, by the rules `applyLinks` describes above — or clear a link
 * that cannot be honoured.
 *
 * Exported for the live PREVIEW, which renders the editor's unsaved form rather than a stored row
 * and so never passes through `Store.update`. Without it a screen set to follow another was
 * previewed with its OWN old Iqamah times — the form still carried them — until it had been saved
 * and the editor closed and reopened, which reads as "following does not include the Iqamah".
 */
export function followLink(t: Timetable, all: Timetable[]): void {
  const main = t.linkedTo ? all.find((o) => o.id === t.linkedTo) : undefined;
  if (!main || main.id === t.id || main.linkedTo) {
    t.linkedTo = '';
    return;
  }
  for (const k of SYNCED_FIELDS) {
    const v = main[k];
    // Structured clone, not a reference: two timetables sharing one `iqamah` object would
    // mean editing the child silently rewrote the main.
    (t as unknown as Record<string, unknown>)[k] = v == null ? v : structuredClone(v);
  }
}

export class Store {
  db: DB;
  /** HMAC secret for signing session cookies (generated once, persisted). */
  readonly secret: Buffer;
  private readonly file: string;
  private readonly listeners = new Set<ChangeListener>();
  private saveTimer: NodeJS.Timeout | null = null;
  /** The last write to disk failed, so what is in memory is not what a restart would bring back. */
  saveFailed = false;
  /** goes up on every update — see saveCheck */
  private revision = 0;

  constructor() {
    fs.mkdirSync(config.dataDir, { recursive: true });
    this.file = path.join(config.dataDir, 'db.json');
    this.db = this.load();
    this.secret = this.loadSecret();
  }

  private load(): DB {
    try {
      if (fs.existsSync(this.file)) {
        const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8')) as DB;
        if (parsed && typeof parsed === 'object' && Array.isArray(parsed.timetables)) {
          parsed.timetables = parsed.timetables.map(migrateTimetable);
          // Normalize reports: older ones used a single `image`; the renderer now
          // expects `images: string[]`. Guarantee the array so nothing reads undefined.
          if (Array.isArray(parsed.reports)) {
            parsed.reports = parsed.reports.map((r) => {
              const legacy = (r as { image?: string }).image;
              const images = Array.isArray(r.images) ? r.images : legacy ? [legacy] : [];
              return { ...r, images };
            });
          }
          const fresh = freshDB();
          // Merge settings so fields added in later versions (e.g. volunteerEnabled) default in.
          // `whatsapp` needs its own merge: the spread above replaces a nested object wholesale,
          // so a db written before a field was added would come back with it undefined — and this
          // one gates sending, where an undefined is not a harmless blank.
          return {
            ...fresh,
            ...parsed,
            settings: {
              ...fresh.settings,
              ...parsed.settings,
              whatsapp: { ...fresh.settings.whatsapp, ...(parsed.settings?.whatsapp ?? {}) },
            },
            version: DB_VERSION,
          };
        }
        // Parsed, but not a database — the same data loss by a different route, so it is
        // kept aside too rather than quietly replaced.
        log.error('db.json is not a recognisable database');
        this.quarantine();
      }
    } catch (err) {
      log.error('could not read db.json', err);
      this.quarantine();
    }
    const db = freshDB();
    this.persist(db);
    log.info('initialised a fresh data store');
    return db;
  }

  /**
   * Move an unreadable db.json aside instead of letting a fresh one be written over it.
   *
   * Everything the masjid ever configured lives in that one file — every timetable, screen,
   * camera and schedule. A truncated write, a half-restored backup or a full disk used to be
   * answered by silently renaming a brand-new empty database over the only copy, so the first
   * boot after the problem destroyed the evidence AND the data. Keeping it costs one rename
   * and leaves something to recover from by hand.
   */
  private quarantine(): void {
    try {
      if (!fs.existsSync(this.file)) return;
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const kept = `${this.file}.unreadable-${stamp}`;
      fs.renameSync(this.file, kept);
      log.error(`kept the unreadable database as ${path.basename(kept)} — the app started with an empty one`);
    } catch (err) {
      // If even the rename fails there is nothing else to try; say so rather than pretend.
      log.error('could not preserve the unreadable db.json', err);
    }
  }

  private loadSecret(): Buffer {
    const f = path.join(config.dataDir, 'session.secret');
    try {
      if (fs.existsSync(f)) {
        const stored = Buffer.from(fs.readFileSync(f, 'utf8').trim(), 'hex');
        // Buffer.from(…, 'hex') NEVER throws: malformed or truncated hex silently decodes
        // to a SHORT or EMPTY buffer, and createHmac will happily sign with a zero-length
        // key — a key every attacker also knows, so anyone could then forge an admin
        // session cookie. Fail CLOSED: accept only a full-length secret.
        if (stored.length >= SECRET_BYTES) return stored;
        log.warn(
          'session.secret is truncated or not valid hex — generating a new one. ' +
            'Everyone signed in will need to sign in again.',
        );
      }
    } catch (err) {
      log.warn(`could not read the session secret, generating a new one: ${errMsg(err)}`);
    }
    const secret = crypto.randomBytes(SECRET_BYTES);
    try {
      // tmp+rename, like persist() below: a crash or a full disk mid-write must not be
      // able to leave a half-written secret on disk, since that was exactly the state
      // that used to degrade into an empty (publicly known) signing key.
      const tmp = `${f}.tmp`;
      fs.writeFileSync(tmp, secret.toString('hex'), { mode: 0o600 });
      fs.renameSync(tmp, f);
    } catch (err) {
      log.warn(`could not persist session secret; sessions reset on restart: ${errMsg(err)}`);
    }
    return secret;
  }

  private persist(db: DB): void {
    const tmp = `${this.file}.tmp`;
    // db.json holds the admin's scrypt hash + salt and the volunteer PIN hash, so it must
    // not be group/other readable. session.secret next door was already written 0o600;
    // the file that actually contains the credentials was left to umask. Because rename
    // replaces the target inode, an existing 0644 db.json is corrected on the next save.
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2), { mode: 0o600 });
    // writeFileSync applies `mode` only when it CREATES the file (it is open(O_CREAT, mode)),
    // so a db.json.tmp left behind by an earlier crash keeps whatever permissions it had —
    // and rename() then carries them onto db.json, silently defeating the 0600 above.
    // chmod unconditionally. Best-effort: some filesystems (and Windows) don't support it,
    // and failing to persist the store would be a far worse outcome than a loose mode.
    try {
      fs.chmodSync(tmp, 0o600);
    } catch {
      /* not supported here */
    }
    fs.renameSync(tmp, this.file);
  }

  /** Mutate the DB, persist (debounced), and notify listeners synchronously. */
  update(fn: (db: DB) => void): void {
    fn(this.db);
    this.revision++;
    applyLinks(this.db);
    this.scheduleSave();
    for (const l of this.listeners) {
      try {
        l();
      } catch (err) {
        log.error('change listener failed', err);
      }
    }
  }

  private scheduleSave(afterMs = 150): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => this.save(), afterMs);
    // A retry must not hold a stopping process open; the ordinary save still does.
    if (afterMs > 150) this.saveTimer.unref?.();
  }

  private save(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    try {
      this.persist(this.db);
      if (this.saveFailed) log.info('db.json could be written again; everything is saved');
      this.saveFailed = false;
    } catch (err) {
      this.saveFailed = true;
      log.error('failed to persist db.json', err);
      this.scheduleSave(30_000); // a full disk gets cleared; nothing else would try again
    }
  }

  /**
   * For a request that may change something: call at the start, and call the result before saying it
   * worked. It writes the change to disk there and then, and returns null, or what to tell the
   * person who made it. A request that changed nothing is not held to an earlier failure.
   */
  saveCheck(): () => string | null {
    const before = this.revision;
    return () => {
      if (this.revision === before) return null;
      if (this.saveTimer) this.save();
      return this.saveFailed
        ? 'This could not be saved — the disk may be full. The change shows for now, but it will be lost if the app restarts.'
        : null;
    };
  }

  onChange(fn: ChangeListener): void {
    this.listeners.add(fn);
  }
}
