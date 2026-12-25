// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/**
 * volunteerApi.ts — the tiny, PIN-gated handler served on the *volunteer port*.
 *
 * It's intentionally separate from the admin API: it serves the same SPA bundle
 * (with a flag injected so the app boots into the mobile volunteer view) and
 * exposes ONLY a handful of read/switch endpoints. It never mounts the admin
 * endpoints, so a volunteer PIN can't reach anything destructive.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config';
import { makeLog } from './logger';
import type { Store } from './store';
/**
 * Only the screen statuses, not a whole orchestrator.
 *
 * This asked for an `Orchestrator` and used exactly one method of it. Narrowing the ask is what
 * lets a standalone Raspberry Pi — which has one screen and no orchestrator at all — mount this
 * same handler instead of growing a second volunteer page. `Orchestrator` still satisfies it
 * structurally, so the server's call site is unchanged.
 */
import type { ScreenStatuses } from './statePayload';
import {
  verifyPassword,
  makeVolunteerToken,
  hasValidVolunteerSession,
  setVolunteerCookieHeader,
  clearVolunteerCookieHeader,
  isSecureRequest,
} from './auth';
import { normContent } from './validate';
import { SECURITY_HEADERS, UPLOAD_HEADERS, sendJson, readJsonBody, pageUnderBase, fromAnotherSite, confirmSaved } from './httpio';
import { LoginLimiter, WrongGuessCap } from './rateLimit';
import { rid } from './store';
import { saveReportImages, reportPhotoError, removeReportImage, reportImageFile } from './render/background';
import { regenerateReportFrames } from './render/reportFrames';
import type { ContentRef, ParkingReport } from './types';

const log = makeLog('volunteer');

const str = (v: unknown, max: number): string => String(v ?? '').trim().slice(0, max);
function publicReport(r: ParkingReport) {
  return {
    id: r.id, plate: r.plate, description: r.description, location: r.location,
    reason: r.reason, imageCount: r.images.length, targets: r.targets, createdAt: r.createdAt,
  };
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

// Volunteer bodies are tiny (a PIN, or a content ref) — a far smaller cap than the admin
// API's, which has to carry uploaded images.
const readBody = (req: IncomingMessage, maxBytes = 100_000): Promise<Record<string, unknown>> =>
  readJsonBody(req, maxBytes);

/** Serve the SPA. index.html gets the boot script injected (and, under a tunnel base path, its
 *  asset URLs repointed under that prefix) so the same build boots the volunteer UI. */
function serveSpa(res: ServerResponse, pathname: string, basePrefix: string): void {
  const rel = pathname === '/' || pathname === '' ? 'index.html' : pathname.replace(/^\/+/, '');
  const full = path.resolve(config.publicDir, rel);
  const root = path.resolve(config.publicDir);
  const isIndex = rel === 'index.html';
  if (!isIndex && full.startsWith(root + path.sep) && fs.existsSync(full) && fs.statSync(full).isFile()) {
    // A real static asset (reached on the volunteer PORT; behind the tunnel the MAIN server
    // serves /<appId>/assets/… itself).
    const ext = path.extname(full).toLowerCase();
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'content-type': MIME[ext] ?? 'application/octet-stream',
      'cache-control': 'public, max-age=3600',
    });
    fs.createReadStream(full).pipe(res);
    return;
  }
  // index.html (or any unknown path → SPA fallback): repoint assets under the base path, then
  // inject the boot script.
  const idx = path.join(config.publicDir, 'index.html');
  if (fs.existsSync(idx)) {
    // The control panel's own page and helper, flipped into the volunteer view by a flag in the
    // same classic script that carries the base path — so it runs before the deferred bundle.
    const html = pageUnderBase(fs.readFileSync(idx, 'utf8'), basePrefix, 'window.__OMD_VOLUNTEER__=true;');
    res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': MIME['.html'], 'cache-control': 'no-cache' });
    res.end(html);
  } else {
    res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': 'text/plain; charset=utf-8' });
    res.end('OpenMasjid Display — volunteer page (the control panel build was not found).');
  }
}

function labelFor(store: Store, c: ContentRef): string {
  if (c.kind === 'timetable') return store.db.timetables.find((t) => t.id === c.id)?.name ?? 'Timetable';
  if (c.kind === 'source') return store.db.sources.find((s) => s.id === c.id)?.name ?? 'Source';
  return 'Nothing';
}

export function createVolunteerApi(deps: { store: Store; orchestrator: ScreenStatuses }) {
  const { store, orchestrator } = deps;
  const loginLimiter = new LoginLimiter();
  // Thirty an hour is far more than a masjid's volunteers mistype, and puts trying every 4-digit
  // PIN at two weeks of solid guessing rather than a few minutes.
  const wrongPins = new WrongGuessCap(30, 60 * 60_000);
  const enabled = () => store.db.settings.volunteerEnabled && !!store.db.volunteerAuth;
  const authed = (req: IncomingMessage) => hasValidVolunteerSession(req, store.secret, store.db.volunteerAuth);
  const MAX_REPORTS = 20;

  return async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost');
    // On its own port this handler is reached at the root; behind the OS tunnel (delegated by
    // the main server) it's reached at /<basePath>/volunteer(/…), where <basePath> is the
    // admin-chosen path — it DEFAULTS to the app id but can be renamed, so derive it from the
    // ACTUAL leading segment rather than hardcoding config.omosAppId. Keep it as the base the
    // served page prefixes its assets + API with. (The 'api' segment is the un-prefixed API,
    // not a base path.)
    const seg = /^\/([a-z0-9-]+)(\/.*)$/.exec(url.pathname);
    const basePrefix =
      seg && seg[1] !== 'api' && (seg[2] === '/volunteer' || seg[2].startsWith('/volunteer/') || seg[2].startsWith('/api/volunteer/'))
        ? `/${seg[1]}`
        : '';
    const pathname = basePrefix ? url.pathname.slice(basePrefix.length) : url.pathname;
    const method = req.method ?? 'GET';

    try {
      if (pathname === '/healthz') return sendJson(res, 200, { ok: true });

      if (pathname === '/api/volunteer/session' && method === 'GET') {
        return sendJson(res, 200, { enabled: enabled(), authed: authed(req) });
      }
      if (pathname === '/api/volunteer/login' && method === 'POST') {
        if (!enabled()) return sendJson(res, 403, { error: 'The volunteer page is turned off.' });
        // Rate limit keyed on the socket IP. Reached over the OS tunnel every request shares the
        // ingress IP, so this is ONE global bucket: still brute-force-resistant (the important
        // property — a 4–8-digit PIN can't be cracked through a global throttle), at the cost of
        // one bad actor briefly locking out other remote logins (self-healing, ≤5 min; the LAN
        // port sees real IPs). We deliberately do NOT key on X-Forwarded-For — trusting it is only
        // safe behind the sanitising ingress, and a direct hit could spoof it for fresh buckets.
        // The body is read BEFORE the limiter is asked. With the read in between, every guess in a
        // burst passed the check before the first failure was counted — measured: 100 wrong PINs
        // sent at once were all tried and the right one then let in. Check, verify and record now
        // run with no await between them, so the limiter sees each failure before the next guess.
        const body = await readBody(req);
        const wait = loginLimiter.retryAfterMs(req);
        if (wait > 0) return sendJson(res, 429, { error: `Too many attempts. Try again in ${Math.ceil(wait / 1000)}s.` });
        if (wrongPins.blocked()) {
          log.warn('volunteer sign-in paused: too many wrong PINs in the last hour');
          return sendJson(res, 429, { error: 'Too many wrong PINs have been tried. Wait a while, then try again.' });
        }
        const pin = String(body.pin ?? '');
        if (store.db.volunteerAuth && verifyPassword(pin, store.db.volunteerAuth)) {
          loginLimiter.succeed(req);
          res.setHeader('set-cookie', setVolunteerCookieHeader(makeVolunteerToken(store.secret, store.db.volunteerAuth), isSecureRequest(req), basePrefix));
          return sendJson(res, 200, { ok: true });
        }
        loginLimiter.fail(req);
        wrongPins.fail();
        return sendJson(res, 401, { error: 'Wrong PIN.' });
      }
      if (pathname === '/api/volunteer/logout' && method === 'POST') {
        res.setHeader('set-cookie', clearVolunteerCookieHeader(isSecureRequest(req), basePrefix));
        return sendJson(res, 200, { ok: true });
      }

      // ---- Static SPA (GET, non-API) --------------------------------------
      if (!pathname.startsWith('/api/') && method === 'GET') {
        return serveSpa(res, pathname, basePrefix);
      }

      // ---- Everything below needs the volunteer session + enabled ---------
      if (!enabled()) return sendJson(res, 403, { error: 'The volunteer page is turned off.' });
      if (!authed(req)) return sendJson(res, 401, { error: 'Please enter the PIN.' });
      // Same rule as the admin panel: a change sent from another site's page is refused (httpio).
      if (method !== 'GET' && method !== 'HEAD' && fromAnotherSite(req)) {
        return sendJson(res, 403, { error: 'That request came from another site, so it was refused.' });
      }
      if (method !== 'GET' && method !== 'HEAD') confirmSaved(res, store.saveCheck());

      if (pathname === '/api/volunteer/tvs' && method === 'GET') {
        const statuses = orchestrator.getStatuses();
        const byTv = new Map(statuses.map((s) => [s.tvId, s]));
        const tvs = store.db.tvs.map((tv) => {
          const st = byTv.get(tv.id);
          const effective = st?.effective ?? tv.defaultContent;
          return {
            id: tv.id,
            name: tv.name,
            room: tv.room ?? '',
            now: { kind: effective.kind, id: effective.id, label: labelFor(store, effective) },
            overridden: !!tv.override,
            // A screen publishing a FROZEN timetable is not ready in any sense a volunteer
            // cares about — they are standing in the hall deciding whether that screen is
            // fine. DISPLAY-002 added contentStale to TvStatus but missed this call site, so
            // the volunteer page still showed a green "ready" for a screen displaying
            // yesterday's Iqamah times.
            ready: !!st?.streamReady && !st?.contentStale,
            ...(st?.contentStale ? { stale: true as const } : {}),
          };
        });
        const options = {
          timetables: store.db.timetables.map((t) => ({ id: t.id, name: t.name })),
          sources: store.db.sources.filter((s) => s.enabled).map((s) => ({ id: s.id, name: s.name, type: s.type })),
        };
        return sendJson(res, 200, { tvs, options });
      }

      const setMatch = /^\/api\/volunteer\/tvs\/([\w-]+)\/set$/.exec(pathname);
      if (setMatch && method === 'POST') {
        const id = setMatch[1];
        const body = await readBody(req);
        const idx = store.db.tvs.findIndex((t) => t.id === id);
        if (idx < 0) return sendJson(res, 404, { error: 'Screen not found.' });
        const content = normContent(body.content);
        store.update((db) => {
          db.tvs[idx].override = { content, until: null };
        });
        return sendJson(res, 200, { ok: true });
      }
      const resumeMatch = /^\/api\/volunteer\/tvs\/([\w-]+)\/resume$/.exec(pathname);
      if (resumeMatch && method === 'POST') {
        const id = resumeMatch[1];
        const idx = store.db.tvs.findIndex((t) => t.id === id);
        if (idx < 0) return sendJson(res, 404, { error: 'Screen not found.' });
        store.update((db) => void (db.tvs[idx].override = null));
        return sendJson(res, 200, { ok: true });
      }

      // ---- Incorrect-parking reports (volunteer-filed alert cards) --------
      if (pathname === '/api/volunteer/reports' && method === 'GET') {
        const reports = (store.db.reports ?? [])
          .slice()
          .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
          .map(publicReport);
        const timetables = store.db.timetables.map((t) => ({ id: t.id, name: t.name }));
        return sendJson(res, 200, { reports, timetables });
      }
      if (pathname === '/api/volunteer/reports' && method === 'POST') {
        const body = await readBody(req, 8_000_000); // room for a client-resized photo
        // A ceiling. Each report carries up to four photos, and every report added or removed redraws
        // EVERY report's card on the thread that also serves the panel and feeds the screens — so an
        // unbounded list was a way to freeze the server and fill its disk from a PIN. Twenty cars at
        // once is far past any real car park. Checked AFTER the body is read: answering while a photo
        // is still uploading can reset the connection, and the volunteer sees a network error
        // instead of this sentence. The read is bounded already; drawing the cards was the cost.
        if ((store.db.reports ?? []).length >= MAX_REPORTS) {
          return sendJson(res, 400, { error: `There are already ${MAX_REPORTS} reports on the screens. Remove one that has been dealt with first.` });
        }
        const plate = str(body.plate, 15);
        const description = str(body.description, 200);
        const location = str(body.location, 120);
        const reason = str(body.reason, 200);
        if (!plate && !description) return sendJson(res, 400, { error: 'Add at least a license plate or a description of the car.' });
        if (!location) return sendJson(res, 400, { error: 'Say where the car is (the location).' });
        if (!reason) return sendJson(res, 400, { error: 'Give a reason for the report.' });
        // Every display is something the volunteer CHOOSES ('*'), never what an empty or stale choice
        // turns into: this puts somebody's plate and photos on the wall.
        const known = new Set(store.db.timetables.map((t) => t.id));
        const asked = Array.isArray(body.targets) ? body.targets.map(String) : [];
        const targets = asked.includes('*') ? ['*'] : asked.filter((id) => known.has(id));
        if (targets.length === 0) return sendJson(res, 400, { error: 'Choose which display to show this on.' });
        const badPhoto = reportPhotoError(body.images);
        if (badPhoto) return sendJson(res, 400, { error: badPhoto });
        const id = rid('rep');
        const images = saveReportImages(id, body.images);
        const report: ParkingReport = { id, plate, description, location, reason, images, targets, createdAt: new Date().toISOString() };
        store.update((db) => void (db.reports ??= []).push(report));
        regenerateReportFrames(store);
        return sendJson(res, 201, { report: publicReport(report) });
      }
      const repDel = /^\/api\/volunteer\/reports\/([\w-]+)$/.exec(pathname);
      if (repDel && method === 'DELETE') {
        const id = repDel[1];
        if (!(store.db.reports ?? []).some((r) => r.id === id)) return sendJson(res, 404, { error: 'Report not found.' });
        removeReportImage(id);
        store.update((db) => void (db.reports = (db.reports ?? []).filter((r) => r.id !== id)));
        regenerateReportFrames(store);
        return sendJson(res, 200, { ok: true });
      }
      const repImg = /^\/api\/volunteer\/reports\/([\w-]+)\/image(?:\/(\d+))?$/.exec(pathname);
      if (repImg && method === 'GET') {
        const rep = (store.db.reports ?? []).find((r) => r.id === repImg[1]);
        const idx = repImg[2] ? Number(repImg[2]) : 0;
        const f = rep && rep.images[idx] ? reportImageFile(rep.images[idx]) : null;
        if (!f) return sendJson(res, 404, { error: 'No image.' });
        // These are bytes a VOLUNTEER uploaded from a phone, served back with a content type
        // taken from the stored file's extension — and the extension came from the data URI the
        // uploader declared, not from the bytes. So the same defence the announcement-thumbnail
        // route already carries applies here and was missing: `nosniff` so a browser cannot
        // decide the "image/png" is really HTML, and a CSP that makes it inert if it ever does.
        // UPLOAD_HEADERS rather than a copy. This was the third hand-written copy of the same
        // policy and it had already drifted — it omitted `media-src`, which the other two had.
        res.writeHead(200, {
          ...UPLOAD_HEADERS,
          'content-type': f.mime,
          'cache-control': 'no-store',
        });
        return void fs.createReadStream(f.path).pipe(res);
      }

      return sendJson(res, 404, { error: 'Not found.' });
    } catch (err) {
      log.error(`${method} ${pathname}`, err);
      if (!res.headersSent) sendJson(res, 400, { error: 'Something went wrong.' });
    }
  };
}
