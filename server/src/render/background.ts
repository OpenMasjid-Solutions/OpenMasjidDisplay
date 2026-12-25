// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/**
 * Uploaded timetable images — custom backgrounds and masjid logos — stored under
 * /data/uploads and inlined into the rendered SVG as data: URIs (resvg only embeds
 * data URIs, not external files). Reads are cached by modification time so we don't
 * re-encode an image on every frame.
 *
 * Files are named `<id>.<ext>` for the background and `<id>.logo.<ext>` for the
 * logo, so the two never collide.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config';

const uploadsDir = () => path.join(config.dataDir, 'uploads');

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
};

/** Reject anything that isn't a plain filename (no traversal, no separators). */
function safeName(name: string): string | null {
  const base = path.basename(String(name || ''));
  return base && base !== '.' && base !== '..' && /^[A-Za-z0-9._-]+$/.test(base) ? base : null;
}

const cache = new Map<string, { uri: string; mtimeMs: number }>();

/** A data: URI for a stored upload `file`, or null if missing/invalid. */
function dataUri(file: string): string | null {
  const name = safeName(file);
  if (!name) return null;
  const full = path.join(uploadsDir(), name);
  let st: fs.Stats;
  try {
    st = fs.statSync(full);
  } catch {
    return null;
  }
  if (!st.isFile()) return null;
  const cached = cache.get(name);
  if (cached && cached.mtimeMs === st.mtimeMs) return cached.uri;
  const mime = MIME[path.extname(name).toLowerCase()] ?? 'image/png';
  let buf: Buffer;
  try {
    buf = fs.readFileSync(full);
  } catch {
    return null;
  }
  const uri = `data:${mime};base64,${buf.toString('base64')}`;
  cache.set(name, { uri, mtimeMs: st.mtimeMs });
  return uri;
}

const EXT_BY_MIME: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/svg+xml': '.svg',
};

/** The on-disk basename (without extension) for an asset of a given kind. */
function prefixFor(id: string, kind: 'bg' | 'logo'): string | null {
  const safeId = safeName(id);
  if (!safeId) return null;
  return kind === 'logo' ? `${safeId}.logo` : safeId;
}

function saveAsset(id: string, kind: 'bg' | 'logo', mime: string, data: Buffer): string {
  const prefix = prefixFor(id, kind);
  if (!prefix) throw new Error('invalid id');
  const ext = EXT_BY_MIME[mime] ?? '.png';
  fs.mkdirSync(uploadsDir(), { recursive: true });
  removeAsset(id, kind); // clear any prior file (the extension may change)
  // A fresh random suffix every upload so REPLACING an image yields a NEW filename.
  // Otherwise a replacement reuses `<id>.<ext>`, the stored value never changes, and
  // the editor preview (keyed on it) — plus any browser cache — shows the old image.
  const name = `${prefix}.${crypto.randomBytes(4).toString('hex')}${ext}`;
  fs.writeFileSync(path.join(uploadsDir(), name), data);
  cache.delete(name);
  return name;
}

function removeAsset(id: string, kind: 'bg' | 'logo'): void {
  const prefix = prefixFor(id, kind);
  if (!prefix) return;
  const dir = uploadsDir();
  try {
    if (!fs.existsSync(dir)) return;
    for (const f of fs.readdirSync(dir)) {
      const matches = f === prefix || f.startsWith(`${prefix}.`);
      // The background prefix (`<id>`) would also match the logo (`<id>.logo.png`)
      // and announcements (`<id>.ann.…`); exclude those when clearing the background.
      if (matches && !(kind === 'bg' && (f.includes('.logo.') || f.includes('.ann.')))) {
        try {
          fs.unlinkSync(path.join(dir, f));
        } catch {
          /* ignore */
        }
        cache.delete(f);
      }
    }
  } catch {
    /* ignore */
  }
}

/** Is this a content type we accept as an uploaded image? */
export function isAllowedImageMime(mime: string): boolean {
  return mime in EXT_BY_MIME;
}

/** The TRUE image type from magic bytes — never trust the caller's label. Browsers set a
 *  data-URI's MIME from the file *extension*, so a JPEG saved as "logo.png" arrives labeled
 *  image/png; the SVG renderer (resvg) then picks its decoder from that label and fails to
 *  decode the mismatched bytes → a blank image. Sniffing the bytes fixes that. Returns a
 *  canonical mime, or null if it isn't an image we can render (resvg has no WebP support, so
 *  WebP is reported and then refused upstream). */
export function sniffImageMime(buf: Buffer): string | null {
  if (buf.length >= 8 && buf.toString('hex', 0, 8) === '89504e470d0a1a0a') return 'image/png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 6 && (buf.toString('latin1', 0, 6) === 'GIF87a' || buf.toString('latin1', 0, 6) === 'GIF89a')) return 'image/gif';
  if (buf.length >= 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  const head = buf.toString('utf8', 0, Math.min(buf.length, 512)).replace(/^﻿/, '').trimStart();
  if (head.startsWith('<?xml') || head.startsWith('<svg') || /<svg[\s>]/i.test(head)) return 'image/svg+xml';
  return null;
}

/** resvg (the display renderer) can decode these; WebP/unknown cannot be shown. */
export function isRenderableImageMime(mime: string): boolean {
  return mime === 'image/png' || mime === 'image/jpeg' || mime === 'image/gif' || mime === 'image/svg+xml';
}

/** 24 megapixels — a full-size phone photo — is about 100 MB once decoded. The panel shrinks what
 *  it uploads to under 2000 px a side, so only a file sent some other way comes near this. */
const MAX_IMAGE_PIXELS = 24_000_000;

/** Width and height from the file's header, without decoding anything. Null if it has none. */
export function imageSize(buf: Buffer, mime: string): { width: number; height: number } | null {
  if (mime === 'image/png' && buf.length >= 24) return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  if (mime === 'image/gif' && buf.length >= 10) return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
  if (mime !== 'image/jpeg') return null;
  // JPEG: walk the segments to the frame header (SOF0-15, less the three codes that are not one).
  let i = 2;
  while (i + 9 <= buf.length) {
    if (buf[i] !== 0xff) return null;
    const marker = buf[i + 1];
    if (marker === 0xff) { i += 1; continue; } // fill byte
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    }
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return null;
}

/**
 * Validate an uploaded image by its BYTES (not the browser's extension-derived label) and return
 * the true mime to store — or a friendly error. Browsers label an upload's data-URI by file
 * extension, so a JPEG named "logo.png" arrives as image/png and the display's SVG renderer then
 * can't decode it (blank). Trusting the bytes fixes that; WebP has no renderer.
 *
 * And by its SIZE IN PIXELS, before anything decodes it: a 61 KB PNG can be 8000×8000, which took
 * the process to about 450 MB — on a small box that is every screen in the masjid going down.
 */
export function checkUploadedImage(buf: Buffer): { mime: string } | { error: string } {
  const mime = sniffImageMime(buf);
  if (!mime) return { error: 'That file isn’t a supported image. Please upload a PNG, JPG, GIF or SVG.' };
  if (!isRenderableImageMime(mime)) return { error: 'WebP images aren’t supported on the display yet — please upload a PNG, JPG, GIF or SVG.' };
  if (mime !== 'image/svg+xml') {
    const size = imageSize(buf, mime);
    if (!size || !size.width || !size.height) return { error: 'That image looks damaged. Please try another one.' };
    if (size.width * size.height > MAX_IMAGE_PIXELS) {
      return { error: `That image is too large (${size.width}×${size.height}). Please use one under about 6000×4000.` };
    }
  }
  return { mime };
}

/** Copy an existing upload to a NEW timetable's id (for duplicating a timetable),
 *  returning the new filename — so the copy owns its own files and deleting the
 *  original never affects it. Returns '' if the source is missing. */
export function copyAsset(srcFile: string, newId: string, kind: 'bg' | 'logo' | 'ann'): string {
  const info = uploadFilePath(srcFile);
  if (!info) return '';
  let data: Buffer;
  try {
    data = fs.readFileSync(info.path);
  } catch {
    return '';
  }
  return kind === 'ann' ? saveAnnouncement(newId, info.mime, data, announcementLabel(srcFile)) : saveAsset(newId, kind, info.mime, data);
}

/** The full path of an uploaded file if its name is safe and it exists, else null
 *  (used to stream announcement thumbnails to the editor). */
export function uploadFilePath(file: string): { path: string; mime: string } | null {
  const name = safeName(file);
  if (!name) return null;
  const full = path.join(uploadsDir(), name);
  try {
    if (!fs.statSync(full).isFile()) return null;
  } catch {
    return null;
  }
  return { path: full, mime: MIME[path.extname(name).toLowerCase()] ?? 'application/octet-stream' };
}

// ── Backgrounds ──────────────────────────────────────────────────────────────
export const backgroundDataUri = (file: string): string | null => dataUri(file);
export const saveBackground = (id: string, mime: string, data: Buffer): string => saveAsset(id, 'bg', mime, data);
export const removeBackground = (id: string): void => removeAsset(id, 'bg');

// ── Logos ────────────────────────────────────────────────────────────────────
export const logoDataUri = (file: string): string | null => dataUri(file);
export const saveLogo = (id: string, mime: string, data: Buffer): string => saveAsset(id, 'logo', mime, data);
export const removeLogo = (id: string): void => removeAsset(id, 'logo');

// ── Announcement images (many per timetable, each its own file) ──────────────
export const announcementDataUri = (file: string): string | null => dataUri(file);
/** Store one announcement image; returns its unique filename `<id>.ann.<rand>[.<label>].<ext>`.
 *  The label is what the file was called, kept so a list of pictures can name them. */
export function saveAnnouncement(id: string, mime: string, data: Buffer, called = ''): string {
  const safeId = safeName(id);
  if (!safeId) throw new Error('invalid id');
  const ext = EXT_BY_MIME[mime] ?? '.png';
  fs.mkdirSync(uploadsDir(), { recursive: true });
  const label = called.replace(/^.*[\\/]/, '').replace(/\.\w{1,5}$/, '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+/, '').slice(0, 40).replace(/-+$/, '');
  const name = `${safeId}.ann.${crypto.randomBytes(5).toString('hex')}${label ? `.${label}` : ''}${ext}`;
  fs.writeFileSync(path.join(uploadsDir(), name), data);
  cache.delete(name);
  return name;
}
/** What an announcement image was called when it was added, or ''. */
export const announcementLabel = (file: string): string => /\.ann\.[0-9a-f]{10}\.([\w-]+)\.\w+$/.exec(file)?.[1] ?? '';
/** Delete a single announcement image by its (validated) filename. */
export function removeAnnouncement(file: string): void {
  const name = safeName(file);
  if (!name || !name.includes('.ann.')) return;
  try {
    fs.unlinkSync(path.join(uploadsDir(), name));
  } catch {
    /* already gone */
  }
  cache.delete(name);
}
// ── Volunteer incorrect-parking report photos ───────────────────────────────
// A report's optional photo, stored as `<reportId>.report.<ext>` and embedded into
// the rendered alert card. Not an `.ann.` file, so it survives timetable edits and
// is cleaned only when its report is deleted.
const REPORT_MIME: Record<string, string> = { 'image/png': '.png', 'image/jpeg': '.jpg' };
const MAX_REPORT_IMAGE = 5 * 1024 * 1024;

const MAX_REPORT_IMAGES = 4;

/** One report photo out of its data URL. The type is the BYTES' own, never the label it came with:
 *  the renderer picks its decoder from the stored extension, so a mislabelled one drew nothing. */
function reportPhoto(dataUrl: unknown): { buf: Buffer; ext: string } | { error: string } {
  const m = /^data:([^;]+);base64,(.+)$/s.exec(String(dataUrl || ''));
  if (!m) return { error: 'That photo could not be read.' };
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > MAX_REPORT_IMAGE) return { error: 'That photo is too large — please keep it under about 5 MB.' };
  const chk = checkUploadedImage(buf);
  if ('error' in chk) return chk;
  const ext = REPORT_MIME[chk.mime];
  return ext ? { buf, ext } : { error: 'Please use a PNG or JPG photo.' };
}

/** Why a report's photos cannot be used, or null. Asked BEFORE the report is filed, so a volunteer
 *  hears about it instead of finding the car on the wall without its picture. */
export function reportPhotoError(dataUrls: unknown): string | null {
  if (!Array.isArray(dataUrls)) return null;
  for (const d of dataUrls.slice(0, MAX_REPORT_IMAGES)) {
    const p = reportPhoto(d);
    if ('error' in p) return p.error;
  }
  return null;
}

/** Save a report's photos from data URLs; returns the stored filenames (skips any
 *  invalid/oversized ones), capped at MAX_REPORT_IMAGES. Named `<id>.report.<n>.<ext>`. */
export function saveReportImages(reportId: string, dataUrls: unknown): string[] {
  const safeId = safeName(reportId);
  if (!safeId || !Array.isArray(dataUrls)) return [];
  fs.mkdirSync(uploadsDir(), { recursive: true });
  removeReportImage(reportId);
  const names: string[] = [];
  for (const dataUrl of dataUrls.slice(0, MAX_REPORT_IMAGES)) {
    const photo = reportPhoto(dataUrl);
    if ('error' in photo) continue;
    const name = `${safeId}.report.${names.length}.${crypto.randomBytes(4).toString('hex')}${photo.ext}`;
    fs.writeFileSync(path.join(uploadsDir(), name), photo.buf);
    cache.delete(name);
    names.push(name);
  }
  return names;
}

/** A data: URI for a report photo, for embedding in the rendered card SVG. */
export const reportImageDataUri = (file: string): string | null => dataUri(file);

/** The on-disk path + mime of a report photo (to stream it to the volunteer page), or null. */
export const reportImageFile = (file: string): { path: string; mime: string } | null => uploadFilePath(file);

/** Delete a report's photo file(s). */
export function removeReportImage(reportId: string): void {
  const safeId = safeName(reportId);
  if (!safeId) return;
  const dir = uploadsDir();
  try {
    if (!fs.existsSync(dir)) return;
    for (const f of fs.readdirSync(dir)) {
      if (f === `${safeId}.report` || f.startsWith(`${safeId}.report.`)) {
        try { fs.unlinkSync(path.join(dir, f)); } catch {}
        cache.delete(f);
      }
    }
  } catch {
    /* ignore */
  }
}

// ── Incorrect-parking alert frames (rendered from volunteer reports) ─────────
// Zero or more frames per timetable, one per active report targeting it, named
// `<id>.ann.parking-<n>.png` and (re)generated by reportFrames.ts. The `.ann.` infix
// means removeAllAnnouncements() cleans them up on delete; listParkingFrames()
// enumerates them for the slideshow rotation (dynamic — nothing when no reports).
const PARKING_RE = (safeId: string) => new RegExp(`^${safeId}\\.ann\\.parking-(\\d+)\\.png$`);

/** The parking alert frame filenames for a timetable, sorted by index. */
export function listParkingFrames(id: string): string[] {
  const safeId = safeName(id);
  if (!safeId) return [];
  const dir = uploadsDir();
  try {
    if (!fs.existsSync(dir)) return [];
    const re = PARKING_RE(safeId);
    return fs.readdirSync(dir)
      .filter((f) => re.test(f))
      .sort((a, b) => Number(re.exec(a)![1]) - Number(re.exec(b)![1]));
  } catch {
    return [];
  }
}

/**
 * The same frames as references a self-drawing screen can fetch: `<file>?v=<when it was drawn>`.
 * The filenames are reused as reports come and go, and both a browser and the Pi's card cache by
 * URL — without the version, a new car's report would show the last car's plate for a day.
 */
export function parkingFrameRefs(id: string): string[] {
  return listParkingFrames(id).flatMap((f) => {
    try {
      return [`${f}?v=${Math.round(fs.statSync(path.join(uploadsDir(), f)).mtimeMs)}`];
    } catch {
      return []; // removed between the listing and here
    }
  });
}

/** Write the given alert frames as `<id>.ann.parking-<n>.png` and delete any extras
 *  (so removing a report drops its frame). `frames` empty → all parking frames removed. */
export function syncParkingFrames(id: string, frames: Buffer[]): void {
  const safeId = safeName(id);
  if (!safeId) return;
  fs.mkdirSync(uploadsDir(), { recursive: true });
  frames.forEach((data, i) => {
    const name = `${safeId}.ann.parking-${i}.png`;
    const tmp = path.join(uploadsDir(), `${name}.tmp`);
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, path.join(uploadsDir(), name)); // atomic swap
    cache.delete(name);
  });
  // Remove any frames beyond the new count (and the legacy single `<id>.ann.parking.png`).
  const dir = uploadsDir();
  const re = PARKING_RE(safeId);
  try {
    for (const f of fs.readdirSync(dir)) {
      const m = re.exec(f);
      const stale = (m && Number(m[1]) >= frames.length) || f === `${safeId}.ann.parking.png`;
      if (stale) { try { fs.unlinkSync(path.join(dir, f)); } catch {} cache.delete(f); }
    }
  } catch {
    /* ignore */
  }
}

/** Delete every announcement image belonging to timetable `id` (on timetable delete). */
export function removeAllAnnouncements(id: string): void {
  const safeId = safeName(id);
  if (!safeId) return;
  const dir = uploadsDir();
  try {
    if (!fs.existsSync(dir)) return;
    for (const f of fs.readdirSync(dir)) {
      if (f.startsWith(`${safeId}.ann.`)) {
        try {
          fs.unlinkSync(path.join(dir, f));
        } catch {
          /* ignore */
        }
        cache.delete(f);
      }
    }
  } catch {
    /* ignore */
  }
}
