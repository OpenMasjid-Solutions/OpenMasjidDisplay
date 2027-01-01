// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/** HTTP/JSON API + static SPA host. Mutations go through the store, whose change
 *  listener triggers a reconcile and a WebSocket status push. */
import type { IncomingMessage, ServerResponse } from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config';
import { makeLog } from './logger';
import { openShellSession, closeShellSession, closeShellSessionsFor, SHELL_CLAIM_MS } from './piShell';
import type { Store } from './store';
import { followLink } from './store';
import type { Orchestrator } from './orchestrator';
import {
  hashPassword,
  verifyPassword,
  hasValidSession,
  makeToken,
  setCookieHeader,
  clearCookieHeader,
  isSecureRequest,
} from './auth';
import { probePlatform, omosInstall, notify, siteInfo, masjidProfile, platformAppearance, platformShell, whatsappAvailability, whatsappGroups } from './fabric';
import { addQrSlide, fetchAppeals, forgetQrSlides, offerable, whyNothing } from './donationSlides';
import { decideAnnounce, announceMessage, announceCaptionFor, type WhatsAppAnnouncer } from './whatsappAnnounce';
import type { FabricCommands } from './fabricCommands';
import { handleFabricTimetable, TIMETABLE_METHOD_BY_PATH, TIMETABLE_MAX_BODY_BYTES } from './fabricTimetable';
import { handleFabricTopology, TOPOLOGY_SNAPSHOT_PATH } from './fabricTopology';
import {
  originFor,
  sameHostOrigin,
  renderInstaller,
  installerTemplate,
  agentBundlePath,
  resvgVersion,
  appVersion,
} from './piInstaller';
import {
  enrolDevice,
  updateDeviceFacts,
  setDeviceJournal,
  stripAnsi,
  queueCommand,
  ackCommand,
  isPiCommand,
  normWifiJoin,
  normShellCommand,
  normTimezone,
  normTimeOfDay,
  normVideoMode,
  type PiCommandAction,
  findDeviceByToken,
  findPendingByCode,
  markDeviceSeen,
  markPreviewWanted,
  makeDeviceToken,
  createAdoptedDevice,
  removeAdoptedDevice,
  forgetPendingDevice,
  piState,
  prunePending,
  PI_POLL_MS,
  deviceOnline,
} from './piAgent';
import { saveScreenshot, readScreenshot, removeScreenshot, SCREENSHOT_MAX_BYTES } from './piScreenshot';
import { capabilitiesFor } from './capabilities';
import { parseLinkAddress, resolveLinkTarget, piPanelSignIn, piPanelHandOver, LINK_TIMEOUT_MS } from './piLink';
import { isLoopbackHost } from './pi/agentConfig';
import { statePayload } from './statePayload';
import { saveSoundClip, setSoundClip, soundWav, removeSoundClipsFor, copySoundClip, SOUND_MAX_UPLOAD_BYTES } from './render/sound';

/**
 * How long one "somebody is watching" beat keeps a screen sending pictures.
 *
 * Long enough that a beat lost to a slow tunnel does not make the preview stutter, short enough that
 * a browser tab closed without warning stops the frames while somebody is still in the room. The
 * panel beats at roughly a third of this.
 */
const PREVIEW_WINDOW_MS = 15_000;
import {
  findByToken,
  webScreenState,
  markWebScreenSeen,
  hlsTargetFor,
  WEB_POLL_MS,
} from './webScreen';
import { clockSuspect } from './render/renderer';
import { fontOptions } from './render/fonts';
import { SECURITY_HEADERS, UPLOAD_HEADERS, sendJson, readJsonBody, BODY_TOO_LARGE, pageUnderBase, fromAnotherSite, pathForLog, confirmSaved } from './httpio';
import { rawPath } from './fabricInbound';
import { widgetPayload, buildModel } from './render/svg';
import { renderWidgetHtml } from './widget';
import { LoginLimiter, RequestLimiter } from './rateLimit';
import { parseChangelog, readChangelog } from './changelog';
import {
  saveBackground,
  removeBackground,
  saveLogo,
  removeLogo,
  saveAnnouncement,
  removeAnnouncement,
  removeAllAnnouncements,
  uploadFilePath,
  isAllowedImageMime,
  checkUploadedImage,
  copyAsset,
  logoDataUri,
  parkingFrameRefs,
} from './render/background';
import { renderPreviewPng, renderPreviewMeta, renderAnnouncePng } from './render/renderPool';
import { probeSource } from './render/renderer';
import { sourceSnapshot } from './sourceSnapshot';
import { backgroundTone as renderBackgroundTone } from './render/renderPool';
import { parseIqamahCsv, toCsv, templateCsv, normalizeIqamahYear } from './iqamahCsv';
import { normalizeIqamahSchedule } from './iqamahSchedule';
import { renderMonthPrintHtml } from './print';
import { localParts, zonedNoon } from './prayer/engine';
import { resolveTv, adoptScheduleZone } from './scheduler';
import {
  normTimetable,
  normSource,
  normTv,
  normSchedule,
  normSettings,
  normContent,
  locationError,
} from './validate';
import type { DB, Timetable, Tv } from './types';

const log = makeLog('api');

// Marker embedded in the widget JSON so we can confirm a candidate PUBLIC (tunnel)
// URL actually reaches THIS app before we hand it to the admin as the embed link.
const WIDGET_APP_MARKER = 'openmasjid-display';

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

interface Deps {
  store: Store;
  orchestrator: Orchestrator;
  /** The volunteer-page handler, also mounted here (under /volunteer) so the volunteer UI
   *  rides the OS tunnel on the main port without the platform routing its own port. */
  volunteer: (req: IncomingMessage, res: ServerResponse) => Promise<void>;
  /** Posts the Iqāmah-change notice to the masjid's WhatsApp group. Optional so tests and the
   *  volunteer-only paths can build an API without a background job attached. */
  whatsapp?: WhatsAppAnnouncer;
  /** Serves POST /fabric/commands/run — the platform running an admin's WhatsApp command.
   *  Optional: without it the endpoint answers 503 "not ready" rather than 404, which is the
   *  contract's word for "this app cannot do that yet". */
  commands?: FabricCommands;
}

/** The instant to render a preview at: local noon on `dateStr` (YYYY-MM-DD) in the
 *  timetable's timezone when a valid date is given, else "now". Lets the admin preview
 *  the screen as it will look on a specific day (e.g. to confirm a per-day Iqamah change). */
function previewInstant(dateStr: unknown, timezone?: string): number {
  const m = typeof dateStr === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr) : null;
  if (!m) return Date.now();
  const y = +m[1];
  const mo = +m[2];
  const da = +m[3];
  if (mo < 1 || mo > 12 || da < 1 || da > 31) return Date.now();
  return zonedNoon(y, mo, da, timezone || undefined).getTime();
}

const readBody = (req: IncomingMessage, maxBytes = 1_000_000): Promise<Record<string, unknown>> =>
  readJsonBody(req, maxBytes);

/**
 * The entry with this id, resolved WHEN IT IS USED.
 *
 * Several routes settle a timetable's array index, then `await` the request body — an image
 * upload, so the wait is as long as the upload takes — and only then write. An index is not a
 * stable reference across that wait: a DELETE of any EARLIER timetable arriving in between
 * shifts the array, and the write then lands on a different masjid screen's configuration
 * entirely, or throws on `undefined`. Two browser tabs are enough to do it.
 *
 * So inside a `store.update` callback, never index with something captured before an await —
 * look the id up again. The early `findIndex` those routes still do is only there to answer 404
 * quickly; it is not what the write uses.
 */
const byId = <T extends { id: string }>(list: T[], id: string): T | undefined =>
  list.find((x) => x.id === id);

function serveStatic(res: ServerResponse, pathname: string): boolean {
  let rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  // Behind the OS tunnel the app is served under /<appId>/…, so its bundle assets arrive as
  // /<appId>/assets/… (the volunteer page's index.html repoints them there). Strip that one
  // leading segment so they resolve to the real file; plain /assets/… (LAN) is untouched.
  const pfx = /^[^/]+\/(assets\/.+)$/.exec(rel);
  if (pfx) rel = pfx[1];
  const full = path.resolve(config.publicDir, rel);
  // Prevent path traversal outside the public dir (anchor with a trailing separator
  // so a sibling dir sharing the prefix can't slip through).
  const root = path.resolve(config.publicDir);
  if (full !== root && !full.startsWith(root + path.sep)) return false;
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) return false;
  const ext = path.extname(full).toLowerCase();
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    'content-type': MIME[ext] ?? 'application/octet-stream',
    'cache-control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
  });
  fs.createReadStream(full).pipe(res);
  return true;
}

/**
 * The `/<appId>` prefix this request arrived under, or '' on the LAN.
 *
 * Behind the tunnel the platform serves us at /<appId>/… and does NOT strip the prefix, so a
 * page must build its own URLs with it or every fetch lands on the platform root. Derived from
 * the request rather than configured, so it is right whichever way the screen was opened.
 */
/**
 * The font files a Raspberry Pi screen should draw with: exactly the ones this server picked.
 *
 * resvg chooses a single font per run rather than falling back glyph by glyph, so a Pi loading
 * a different set does not degrade gracefully — Arabic comes out as tofu boxes. Sending the
 * basenames and serving the files by basename keeps the two in lockstep with no path ever
 * crossing the wire.
 */
function piFontNames(): string[] {
  return (fontOptions().fontFiles ?? []).map((f) => path.basename(f));
}

/** The generic-family mapping this server renders with. Sent to a Pi so it resolves an unnamed or
 *  `serif` font to the same real face — otherwise the text is drawn at widths the layout did not
 *  allow for, and overflows. */
function piFontFamilies(): { default: string; serif: string; sansSerif: string } {
  const o = fontOptions();
  return {
    default: o.defaultFontFamily,
    serif: o.serifFamily ?? o.defaultFontFamily,
    sansSerif: o.sansSerifFamily ?? o.defaultFontFamily,
  };
}

function piFontPath(name: string): string | null {
  const hit = (fontOptions().fontFiles ?? []).find((f) => path.basename(f) === name);
  return hit ?? null;
}

function basePathPrefix(pathname: string): string {
  const m = /^(\/[a-z0-9-]+)\/s\//.exec(pathname);
  return m ? m[1] : '';
}

/**
 * Serve the browser-screen page.
 *
 * A second Vite entry (`screen.html`), not the control panel: it must boot straight into the
 * display with no auth, no React router and none of the panel's bundle. Its asset URLs are
 * rewritten under the tunnel prefix exactly as the volunteer page does — an absolute
 * /assets/… from a page at /display/s/<token> would be fetched from the platform root.
 */
function serveScreenPage(res: ServerResponse, basePrefix: string): void {
  const file = path.join(config.publicDir, 'screen.html');
  if (!fs.existsSync(file)) {
    res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': 'text/plain; charset=utf-8' });
    res.end('OpenMasjid Display is running, but the screen page was not built.');
    return;
  }
  const html = pageUnderBase(fs.readFileSync(file, 'utf8'), basePrefix);
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    'content-type': MIME['.html'],
    // Never cache the shell: it carries the asset hashes, so a stale one pins a screen to an
    // old bundle until someone physically reboots the television.
    'cache-control': 'no-store',
  });
  res.end(html);
}

/**
 * Auto text contrast and auto accent for a wallpaper photo.
 *
 * Both need the DECODED image, which is why they live on the server for a browser screen too:
 * the render worker already samples the photo for the video pipeline, and having the browser
 * do its own sampling would be a second implementation of a value that must match exactly.
 */
async function backgroundTone(tt: Timetable): Promise<{ bgLight: boolean; autoAccent: string | null }> {
  try {
    return await renderBackgroundTone(tt);
  } catch {
    // A tone we cannot compute is not worth failing a screen over; the theme's own colours
    // are a perfectly good answer.
    return { bgLight: false, autoAccent: null };
  }
}

/** First segments that are this app's own routes at the root, and so never a tunnel prefix. */
const ROOT_SEGMENTS = new Set(['api', 'assets', 's', 'w', 'pi', 'volunteer', 'fabric', 'healthz', 'ws']);

/**
 * The `/<basePath>` the CONTROL PANEL was reached under, or '' at the root.
 *
 * Behind the OpenMasjidOS tunnel the panel is `https://<apps' hostname>/<basePath>/`, the
 * platform does not strip the prefix, and everything else on that hostname is the dashboard's.
 * So the page, its API and its assets all arrive under `/<basePath>`. A first segment that is
 * not one of this app's own root routes is that prefix — derived from the request, as the
 * screen and volunteer routes do, so it is right whatever the admin named the path. Every
 * root path the LAN uses starts with one of ROOT_SEGMENTS, or is `/` or a file name with a dot,
 * so on the LAN this answers ''.
 */
export function panelPrefix(pathname: string): string {
  const m = /^(\/[a-z0-9-]{1,80})(?:\/.*)?$/.exec(pathname);
  return m && !ROOT_SEGMENTS.has(m[1].slice(1)) ? m[1] : '';
}

/** The control panel's page, pointed at the prefix it was reached under (see pageUnderBase). */
function serveIndex(res: ServerResponse, basePrefix: string): void {
  const idx = path.join(config.publicDir, 'index.html');
  if (fs.existsSync(idx)) {
    res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': MIME['.html'], 'cache-control': 'no-cache' });
    let html = fs.readFileSync(idx, 'utf8');
    // Who the dashboard is, so the panel can answer it before asking us anything. The same address
    // /api/session gives, from our own settings and never the request; not for the tunnel.
    if (config.omosBaseUrl && !basePrefix) {
      const os = JSON.stringify(config.omosBaseUrl).replace(/</g, '\\u003c');
      html = html.replace('</head>', () => `<script>window.__OMD_OS__=${os};</script></head>`);
    }
    res.end(pageUnderBase(html, basePrefix));
  } else {
    res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': 'text/plain; charset=utf-8' });
    res.end('OpenMasjid Display is running. The control panel build was not found.');
  }
}


// SSO-minted admin sessions are short-lived (re-validated against the platform on
// expiry) so a platform logout/deprovision isn't shadowed by a 30-day local cookie.
const SSO_SESSION_MS = 60 * 60 * 1000;
// Each timetable/source = a worker thread + an ffmpeg process; cap the collections
// so a runaway (or a malicious SSO-minted admin) can't fan out unbounded pipelines.
const MAX_PER_COLLECTION = 40;
const atCap = (res: ServerResponse, arr: unknown[]): boolean => {
  if (arr.length >= MAX_PER_COLLECTION) {
    sendJson(res, 400, { error: `You can have at most ${MAX_PER_COLLECTION} of these.` });
    return true;
  }
  return false;
};

export function createApi(deps: Deps) {
  const { store, orchestrator, volunteer, whatsapp, commands } = deps;
  const loginLimiter = new LoginLimiter();
  /**
   * Screens currently being adopted by address, so two attempts at one screen cannot overlap.
   *
   * Adopting mints a FRESH identity, so two requests running together each create a device and a
   * screen. Left alone, the loser's row stays behind ADOPTED, for a device that will never come
   * online — and `forgetPendingDevice` deliberately will not touch an adopted row, so nothing
   * tidies it up but an admin noticing a permanently offline screen.
   *
   * **This is not the guard that makes that safe**, and the distinction matters because this one
   * lives in a single process: a restart mid-adoption, or a second replica, has its own empty
   * set. What holds regardless is on the PI — its link route refuses a second handover while it
   * already holds a token, with no await between reading its config and writing it, so the check
   * and the write cannot interleave. The second server is refused and rolls its own row back.
   * `panel.test.ts` fires two handovers at one screen and pins that exactly one wins.
   *
   * What this set adds is the better answer: refused here in milliseconds with a sentence about
   * waiting, rather than after a twelve-second round trip that creates a screen and deletes it
   * again. It is keyed by origin rather than globally, because adopting two different screens at
   * once is a perfectly reasonable thing to do.
   */
  const linking = new Set<string>();
  // Public widget: 120 requests per minute per CLIENT. The embedded page polls every 30s,
  // so a real viewer uses ~2 (a few more with several tabs); this only bites on abuse.
  // Keyed via clientKey(), which prefers X-Forwarded-For's first hop — keying on the socket
  // meant every visitor arriving through the remote-access tunnel shared ONE bucket, so a
  // masjid's own website visitors throttled each other. (DISPLAY-017)
  const widgetLimiter = new RequestLimiter(120, 60_000);
  // Admin commands: the platform already rate-limits each sender (5 per 15s), so this only
  // catches something reaching the port directly. Generous enough never to bite a real admin
  // working through the wizard one question at a time. Keyed on the SOCKET (the `true`), not
  // X-Forwarded-For: this one sits in front of a secret check, and a forged header would both
  // dodge the cap entirely and add a Map entry per request.
  const commandLimiter = new RequestLimiter(60, 60_000, true);
  // The `timetable` capability served to other apps through the broker. The only legitimate
  // caller is the platform relaying one app's refresh, which is a handful of calls an hour, so
  // 60/min is purely a bound on a runaway — and a needed one: a `get` at the 45-day cap is 45
  // solar computations sharing this process with the 1 fps loop that draws the screens, so a
  // tight loop here is a way to make a television stutter. Keyed on the SOCKET (the `true`) for
  // the same reason as the commands limiter above: it sits in front of a secret check, where a
  // forged X-Forwarded-For would dodge the cap and mint a Map entry per request.
  const fabricAppLimiter = new RequestLimiter(60, 60_000, true);
  // Browser screens, PAGE and STATE only: a real screen asks for its state every 5 s, so ~12
  // a minute plus the odd page load. Generous enough for a masjid rebooting every television
  // at once.
  /**
   * The budget for a screen asking what to show, and it is sized from the CADENCE, not picked.
   *
   * 120/min was sized for "a screen that asks twice a minute" — which is what a browser screen does.
   * A Pi does not: it polls every five seconds normally (12/min) and shortens that to about 1.2s
   * whenever anything is happening — a console open, a live preview running — which is 50/min from
   * one device. And behind the platform's tunnel every screen in the masjid arrives from the SAME
   * address, so the budget is shared: three screens with a console open between them was already
   * 150/min against a cap of 120.
   *
   * What that failure looks like matters, and it is why this is not left tight: the 429 lands on the
   * device's STATE POLL, so the screen decides it has lost contact with the display server and says
   * so on the wall. A rate limit that turns a busy dashboard into "lost contact" on a television in
   * a prayer hall is worse than no rate limit.
   *
   * This is the same mistake the media limiter below was created to fix, in the same file, for the
   * same reason — a cap sized for one traffic pattern applied to another. So: sized for a masjid's
   * worth of screens all fast-polling at once (see PI_FAST_POLL_MS), and it remains a bound on a
   * runaway rather than a shape imposed on normal traffic.
   */
  const screenLimiter = new RequestLimiter(600, 60_000);
  // Video segments need their OWN budget, and this is why: an HLS player fetches a playlist
  // and a segment roughly every second — and in low-latency mode a "part" every 0.27 s. Those
  // went through the limiter above, sized for a screen that asks twice a minute, so a camera
  // played for about ten seconds and then the whole page got "Too many requests." A wall is
  // not abuse; it is one client pulling a video stream, and the cap here exists only to bound
  // a runaway, not to shape normal playback.
  const screenMediaLimiter = new RequestLimiter(1200, 60_000);
  setInterval(() => {
    widgetLimiter.prune();
    commandLimiter.prune();
    fabricAppLimiter.prune();
    screenLimiter.prune();
    screenMediaLimiter.prune();
  }, 5 * 60_000).unref?.();
  // A request is authenticated if it carries a valid local session cookie. That
  // cookie is minted by first-run setup, by password login, or by confirmed
  // OpenMasjidOS SSO (see /api/session) — so every other endpoint stays a simple,
  // synchronous check.
  const authed = (req: IncomingMessage) => hasValidSession(req, store.secret);

  return async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost');
    // Reassigned once, below, where the control panel's own routes begin — see panelPrefix.
    let pathname = url.pathname;
    const method = req.method ?? 'GET';

    try {
      // ---- Unauthenticated endpoints --------------------------------------
      if (pathname === '/healthz') return sendJson(res, 200, { ok: true });

      /**
       * The platform asking us to run a command an admin picked from a WhatsApp menu.
       *
       * Unauthenticated by SESSION on purpose — OpenMasjidOS has no cookie of ours. It
       * authenticates by presenting our OWN app secret plus a caller header, both checked
       * inside the handler, which is why this sits above the session gate rather than below
       * it. See fabricCommands.ts for why the exact path (never the tunnel's `/<basePath>/…`
       * form) is what keeps this LAN-only.
       */
      if (pathname === '/fabric/commands/run' && method === 'POST') {
        if (!commands) return sendJson(res, 503, { ok: false, code: 'not_ready' });
        if (!commandLimiter.allow(req)) return sendJson(res, 429, { ok: false, error: 'Too many requests.' });
        // Only the platform may send more than a few KB (a slideshow picture), and its headers are
        // checked for that before the body is read.
        let large = false;
        const body = await readBody(req, commands.bodyLimit(req)).catch((e) => {
          large = (e as { code?: string })?.code === BODY_TOO_LARGE;
          return null;
        });
        if (large) return commands.tooLarge(req, res);
        if (!body) return sendJson(res, 400, { ok: false, error: 'Could not read that request.' });
        return commands.handle(req, res, body);
      }

      /**
       * ANOTHER APP reading this masjid's prayer times, through the platform's app-to-app
       * broker: the `timetable` capability we declare in `manifest.yaml`'s `fabric.provides`.
       *
       * Same reason as the route above for sitting up here — there is no session, only our own
       * app secret presented back to us — but a DIFFERENT caller and a different blast radius,
       * so it is a separate handler and not a second command. Read-only. The broker maps
       * `/api/fabric/app/display/timetable/<method>` onto these exact paths, and the handler
       * re-checks the raw request line against the one it matched, which is what keeps the
       * capability off the tunnel (`new URL()` above has already normalised dot segments away,
       * so `pathname` alone would accept `/display/../fabric/timetable/get`).
       */
      const timetableMethod = TIMETABLE_METHOD_BY_PATH.get(pathname);
      if (timetableMethod) {
        if (!fabricAppLimiter.allow(req)) return sendJson(res, 429, { error: 'too_many_requests' });
        // Matched on the path REGARDLESS of method, so that a GET says so instead of falling
        // through to the static branch below — which answers any non-/api/ GET with the panel's
        // index.html, and would hand a consumer debugging its integration a page of HTML with a
        // 200 on it. Nothing is disclosed by admitting the route exists: it is in the manifest,
        // and the manifest is in the public catalog.
        if (method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' });
        const body = await readBody(req, TIMETABLE_MAX_BODY_BYTES).catch(() => null);
        if (!body) return sendJson(res, 400, { error: 'bad_request' });
        return handleFabricTimetable(req, res, timetableMethod, body, store);
      }

      // The `topology` capability: OpenMasjidOS reading what is on every screen, for its map. Same
      // envelope and same rules as the timetable above; the request has no parameters.
      if (pathname === TOPOLOGY_SNAPSHOT_PATH) {
        if (!fabricAppLimiter.allow(req)) return sendJson(res, 429, { error: 'too_many_requests' });
        if (method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' });
        return handleFabricTopology(req, res, store, orchestrator);
      }

      // ---- Volunteer page (also served here, not just on its own port) ----
      // So it works behind the OS Cloudflare tunnel at /<appId>/volunteer with NO platform
      // routing of the second port. Any volunteer path (optionally behind the /<appId> tunnel
      // prefix) is handed to the volunteer handler, which does its OWN PIN auth and never
      // exposes an admin endpoint (so this can't become an admin bypass). Its bundle assets
      // ride the main /<appId>/assets/… path, handled by serveStatic below. Gated by the
      // `volunteerRemote` setting (default on) — turn it off to keep the volunteer page on its
      // own LAN port only (then it's 404 here, and unreachable through the tunnel).
      if (/^(?:\/[a-z0-9-]+)?\/(volunteer(?:\/.*)?|api\/volunteer\/.+)$/.test(pathname)) {
        if (!store.db.settings.volunteerRemote) return sendJson(res, 404, { error: 'Not found.' });
        return volunteer(req, res);
      }

      // ---- Raspberry Pi screens: the one-line install ------------------------------
      //
      // Two public files, and they are public deliberately. A Pi being set up holds no
      // credentials — it cannot, it has never spoken to this server before — so anything needed
      // to bootstrap one has to be fetchable without them. Neither file contains a secret: the
      // script's only variable content is this server's own address, and the agent is the same
      // AGPL source that is in the repository.
      const piShMatch = /^(?:\/[a-z0-9-]+)?\/pi\.sh$/.test(pathname);
      const piAgentMatch = /^(?:\/[a-z0-9-]+)?\/pi\/agent\.js$/.test(pathname);
      if ((piShMatch || piAgentMatch) && method === 'GET') {
        if (!screenLimiter.allow(req)) {
          res.writeHead(429, { 'content-type': 'text/plain; charset=utf-8', 'retry-after': '30', 'cache-control': 'no-store' });
          res.end('Too many requests.');
          return;
        }

        if (piAgentMatch) {
          // NOT gated on the beta setting, unlike the installer below. A Pi already driving a
          // screen in a hall fetches this to update itself, and an admin turning the beta off
          // must not turn that Pi into a brick.
          const bundle = agentBundlePath();
          if (!bundle) {
            res.writeHead(404, { ...SECURITY_HEADERS, 'content-type': 'text/plain; charset=utf-8' });
            res.end('The screen agent is not bundled in this build.');
            return;
          }
          res.writeHead(200, {
            ...SECURITY_HEADERS,
            'content-type': 'application/javascript; charset=utf-8',
            // Revalidated rather than cached: the agent changes with the app, and a stale copy
            // held by a proxy would pin a screen to an old build indefinitely.
            'cache-control': 'no-cache',
          });
          fs.createReadStream(bundle).pipe(res);
          return;
        }

        // The installer IS gated: handing somebody a setup command for a feature they have not
        // switched on leaves them with a Pi showing a code that no page will accept.
        if (!store.db.settings.webScreensBeta) {
          res.writeHead(404, { ...SECURITY_HEADERS, 'content-type': 'text/plain; charset=utf-8' });
          res.end('Raspberry Pi screens are not enabled. Turn on “Screens that are a web page” in Settings, Advanced, first.\n');
          return;
        }

        const template = installerTemplate();
        const origin = originFor(req, pathname);
        if (!template || !origin) {
          // A refusal, not a guess. A script carrying a mangled address installs cleanly and
          // then never connects, which is far harder to diagnose than this line.
          res.writeHead(template ? 400 : 404, { ...SECURITY_HEADERS, 'content-type': 'text/plain; charset=utf-8' });
          res.end(
            template
              ? 'Could not work out this server\'s address from your request. Fetch this over the address a Pi can reach.\n'
              : 'The installer is not bundled in this build.\n',
          );
          return;
        }
        res.writeHead(200, {
          ...SECURITY_HEADERS,
          'content-type': 'text/x-shellscript; charset=utf-8',
          'cache-control': 'no-store',
        });
        res.end(renderInstaller(template, origin, resvgVersion(), appVersion()));
        return;
      }

      // ---- Raspberry Pi agents (beta) ---------------------------------------------
      //
      // A device, not a page. The agent polls US — it is behind the masjid's NAT on an address
      // DHCP may move, and the display server may be in the cloud, so nothing here ever
      // connects outward to a Pi. Enrolment has to be unauthenticated (a fresh Pi holds no
      // credentials), so it is bounded: rate-limited here, capped in number in piAgent.ts, and
      // it can only ever create a PENDING row. Content requires a token, and a token only
      // exists once an admin has typed the code shown on that screen.
      const piMatch =
        /^(?:\/[a-z0-9-]+)?\/pi\/(enrol|([A-Za-z0-9_-]{16,64})\/(state|seen|logs|screenshot|command-ack|(?:asset|font)\/[\w.\-]{1,120}))$/.exec(
          pathname,
        );
      if (piMatch) {
        // A picture of the screen is a STREAM while a preview window is open — one frame roughly
        // every second — so it is budgeted with the video segments, not with the polls. Putting it
        // through the poll budget is what would have made a live preview lock a screen out of asking
        // what to show, which is the exact bug the media limiter below was created for.
        const limiter = piMatch[3] === 'screenshot' ? screenMediaLimiter : screenLimiter;
        if (!limiter.allow(req)) {
          res.writeHead(429, { 'content-type': 'text/plain; charset=utf-8', 'retry-after': '30', 'cache-control': 'no-store' });
          res.end('Too many requests.');
          return;
        }

        if (piMatch[1] === 'enrol' && method === 'POST') {
          const body = await readBody(req, 4_000).catch(() => null);
          if (!body) return sendJson(res, 400, { error: 'Could not read that request.' });
          let out!: ReturnType<typeof enrolDevice>['result'];
          store.update((db) => {
            out = enrolDevice(db, body, Date.now()).result;
          });
          markDeviceSeen(out.deviceId, Date.now());
          // A pending device is told only that it is pending. It learns nothing about this
          // masjid until an admin has adopted it.
          return sendJson(res, 200, out);
        }

        const device = findDeviceByToken(store.db, piMatch[2] ?? '');
        if (!device) {
          // 404, never 403 — a token that no longer works must not be distinguishable from one
          // that never did.
          res.writeHead(404, { ...SECURITY_HEADERS, 'content-type': 'text/plain; charset=utf-8' });
          res.end('Not found.');
          return;
        }
        markDeviceSeen(device.id, Date.now());
        const what = piMatch[3] ?? '';

        // The device acknowledging an instruction. It does this BEFORE carrying it out, because
        // both instructions end the process that would otherwise have done the acknowledging — see
        // ackCommand. Unauthenticated is impossible here: the token in the path is the credential.
        if (what === 'command-ack' && method === 'POST') {
          const body = (await readBody(req, 1_000).catch(() => null)) as { id?: unknown } | null;
          const id = typeof body?.id === 'string' ? body.id : '';
          if (id) store.update((db) => ackCommand(db, device.id, id));
          return sendJson(res, 200, { ok: true });
        }

        // The full journal, collected by root on the device and uploaded when asked for.
        //
        // Its OWN endpoint, not part of the check-in. A check-in is capped at 32KB and carries facts
        // the dashboard needs constantly; a journal is up to 180KB and is wanted occasionally. Sharing
        // the route would either crowd out the facts or push the cap up for every check-in — and the
        // last time a cap and its payload disagreed, every check-in was discarded in silence for
        // weeks. Keeping them apart means each cap can be sized for what it actually carries.
        if (what === 'logs' && method === 'POST') {
          // 256KB against the device's own 180KB bound. Deliberate slack: the device truncates to
          // 180_000 BYTES of text and JSON-encoding a log inflates it — every backslash, quote and
          // control character becomes two or six — so a cap equal to the device's bound would reject
          // exactly the biggest and most interesting logs.
          const LOGS_MAX_BYTES = 262_144;
          const body = await readBody(req, LOGS_MAX_BYTES).catch((e: unknown) => e);
          if (body instanceof Error) {
            const tooBig = (body as { code?: string }).code === BODY_TOO_LARGE;
            return sendJson(res, tooBig ? 413 : 400, { error: tooBig ? 'body too large' : 'bad request' });
          }
          const journal = typeof (body as { journal?: unknown })?.journal === 'string' ? (body as { journal: string }).journal : '';
          if (!journal) return sendJson(res, 400, { error: 'no log in that request' });
          store.update((db) => setDeviceJournal(db, device.id, journal, Date.now()));
          log.info(`stored ${journal.length} bytes of log for pi device ${device.id}`);
          return sendJson(res, 200, { ok: true });
        }

        // A picture of what this screen is showing. Its own endpoint for the same reason the journal
        // has one, and the cap is DERIVED from what the store will keep rather than picked: base64
        // inflates by a third, so the body cap is the file cap plus that plus room for the JSON
        // around it. The two limits disagreeing is exactly how every check-in was silently dropped.
        if (what === 'screenshot' && method === 'POST') {
          const body = await readBody(req, Math.round(SCREENSHOT_MAX_BYTES * 1.4) + 1_000).catch((e: unknown) => e);
          if (body instanceof Error) {
            const tooBig = (body as { code?: string }).code === BODY_TOO_LARGE;
            return sendJson(res, tooBig ? 413 : 400, { error: tooBig ? 'body too large' : 'bad request' });
          }
          const b64 = typeof (body as { png?: unknown })?.png === 'string' ? (body as { png: string }).png : '';
          if (!b64) return sendJson(res, 400, { error: 'no picture in that request' });
          // Node's 'base64' decoder IGNORES anything that is not a base64 character rather than
          // failing, so there is nothing to catch here — the bytes are checked for a PNG signature
          // in saveScreenshot instead, because this file is served back to a browser as image/png
          // and has to actually be one.
          if (!saveScreenshot(device.id, Buffer.from(b64, 'base64'))) {
            return sendJson(res, 400, { error: 'that was not a usable picture' });
          }
          store.update((db) => {
            const d = (db.piDevices ?? []).find((x) => x.id === device.id);
            if (d) d.screenshotAt = new Date().toISOString();
          });
          return sendJson(res, 200, { ok: true });
        }

        if (what === 'seen' && method === 'POST') {
          // A periodic check-in. Its real job is refreshing what the panel shows — most of all
          // the agent version, which changes underneath us when a Pi updates itself.
          // The cap is DERIVED from what updateDeviceFacts is willing to store, not chosen.
          //
          // It was 2,000 bytes while the store accepted 80 log lines of up to 300 characters plus
          // 30 networks — so a realistic check-in measured 9,250 bytes and was rejected every time,
          // silently, taking the agent version and the network facts down with it. The two limits
          // have to be reasoned about together or they drift apart again: 80 x 300 for the log is
          // 24KB on its own, and everything else is small beside it.
          //
          // The enrolment route next door already had twice this cap for a much thinner body, which
          // is the clearest sign 2,000 was never sized against anything.
          //
          // 48_000 since the console: a command’s answer rides this check-in too, and the store keeps
          // up to SHELL_MAX_OUT characters of output plus the command that produced it. The maximal
          // body the store will accept measures about 38KB, and JSON-encoding inflates output that is
          // full of tabs and quotes — so the cap is that, rounded up, and checkInSize.test.ts fails if
          // the two ever pass each other again.
          const SEEN_MAX_BYTES = 48_000;
          const body = await readBody(req, SEEN_MAX_BYTES).catch((e: unknown) => e);
          if (body instanceof Error) {
            // Say so, rather than answering 200 to something that was thrown away. An older agent
            // treats a 413 as a failed post and simply tries again later, which is correct.
            const tooBig = (body as { code?: string }).code === BODY_TOO_LARGE;
            return sendJson(res, tooBig ? 413 : 400, { error: tooBig ? 'body too large' : 'bad request' });
          }
          if (body && typeof body === 'object') {
            store.update((db) => updateDeviceFacts(db, device.id, body as Record<string, unknown>, Date.now()));
          }
          return sendJson(res, 200, { ok: true, pollMs: PI_POLL_MS, agentVersion: appVersion() });
        }

        if (what === 'state' && method === 'GET') {
          const tv = device.tvId ? store.db.tvs.find((t) => t.id === device.tvId) ?? null : null;
          const tt =
            tv && tv.kind === 'pi'
              ? store.db.timetables.find(
                  (t) => t.id === resolveTv(tv, store.db.schedules, new Date(), store.db.settings.scheduleTimezone).content.id,
                )
              : undefined;
          const tone = tt?.backgroundImage ? await backgroundTone(tt) : { bgLight: false, autoAccent: null };
          const state = piState(store.db, device, tv, Date.now(), {
            basePrefix: basePathPrefix(pathname),
            clockSuspect: clockSuspect(),
            bgLight: tone.bgLight,
            autoAccent: tone.autoAccent,
            parking: tt ? parkingFrameRefs(tt.id) : [],
            fontNames: piFontNames(),
            fontFamilies: piFontFamilies(),
          });
          res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
          res.end(JSON.stringify(state));
          return;
        }

        if (what.startsWith('font/') && method === 'GET') {
          // Served from the SAME curated list the renderer draws with, looked up by basename —
          // so this can only ever hand over a file this process had already chosen to load, and
          // never an arbitrary path. That is the whole access-control story here.
          const file = piFontPath(what.slice('font/'.length));
          if (!file) {
            res.writeHead(404, { ...SECURITY_HEADERS, 'content-type': 'text/plain' });
            res.end('Not found.');
            return;
          }
          res.writeHead(200, {
            ...SECURITY_HEADERS,
            'content-type': 'font/ttf',
            // Fonts change only when the image does, and a Pi caches them on disk anyway.
            'cache-control': 'public, max-age=604800, immutable',
          });
          fs.createReadStream(file).pipe(res);
          return;
        }

        if (what.startsWith('asset/') && method === 'GET') {
          const found = uploadFilePath(what.slice('asset/'.length));
          if (!found) {
            res.writeHead(404, { ...SECURITY_HEADERS, 'content-type': 'text/plain' });
            res.end('Not found.');
            return;
          }
          // UPLOAD_HEADERS, not SECURITY_HEADERS: this is a file somebody uploaded, and it may
          // be an SVG. See the constant.
          res.writeHead(200, { ...UPLOAD_HEADERS, 'content-type': found.mime, 'cache-control': 'public, max-age=86400' });
          fs.createReadStream(found.path).pipe(res);
          return;
        }

        res.writeHead(404, { ...SECURITY_HEADERS, 'content-type': 'text/plain' });
        res.end('Not found.');
        return;
      }

      // ---- Browser screens (beta): the page a TV/Raspberry Pi opens ---------------
      //
      // Unauthenticated, like the widget above and for the same reason: a television cannot
      // sign in. The 128-bit token in the URL IS the capability. An unknown token is a 404,
      // never a 403, so tokens cannot be probed.
      //
      // The optional `/<basePath>` prefix is what makes this work through the admin's
      // Cloudflare tunnel and therefore over HTTPS from anywhere — the platform serves this
      // app under /<appId>/ and does not strip the prefix. The page fetches relative to
      // itself, so the same markup works on the LAN and remotely with no configuration.
      const screenMatch = /^(?:\/[a-z0-9-]+)?\/s\/([A-Za-z0-9_-]{16,64})(\/state|\/seen|\/hls\/[\w.\-]{1,80}|\/asset\/([\w.\-]{1,120}))?$/.exec(pathname);
      if (screenMatch) {
        const isMedia = (screenMatch[2] ?? '').startsWith('/hls/');
        if (!(isMedia ? screenMediaLimiter : screenLimiter).allow(req)) {
          res.writeHead(429, { 'content-type': 'text/plain; charset=utf-8', 'retry-after': '30', 'cache-control': 'no-store' });
          res.end('Too many requests.');
          return;
        }
        const tv = findByToken(store.db, screenMatch[1]);
        // 404 for an unknown token AND for a screen whose kind was changed back to rtsp —
        // an old URL must stop working, not start leaking.
        if (!tv || tv.kind !== 'web') {
          res.writeHead(404, { ...SECURITY_HEADERS, 'content-type': 'text/plain; charset=utf-8' });
          res.end('Not found.');
          return;
        }
        const sub = screenMatch[2] ?? '';

        // The heartbeat. A browser screen has no RTSP path, so this is what "online" means
        // for it — see webScreen.ts.
        if (sub === '/seen' && method === 'POST') {
          markWebScreenSeen(tv.id, Date.now());
          return sendJson(res, 200, { ok: true, pollMs: WEB_POLL_MS });
        }

        if (sub === '/state' && method === 'GET') {
          markWebScreenSeen(tv.id, Date.now());
          const basePrefix = basePathPrefix(pathname);
          const tt = store.db.timetables.find(
            (t) => t.id === resolveTv(tv, store.db.schedules, new Date(), store.db.settings.scheduleTimezone).content.id,
          );
          // Computed here rather than in the browser: both need the DECODED wallpaper, and a
          // second implementation would be a second answer.
          const tone = tt?.backgroundImage ? await backgroundTone(tt) : { bgLight: false, autoAccent: null };
          const state = webScreenState(store.db, tv, Date.now(), {
            basePrefix,
            clockSuspect: clockSuspect(),
            bgLight: tone.bgLight,
            autoAccent: tone.autoAccent,
            parking: tt ? parkingFrameRefs(tt.id) : [],
          });
          res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
          res.end(JSON.stringify(state));
          return;
        }

        // An uploaded background / logo / announcement image, scoped to this screen's token.
        const assetFile = screenMatch[3];
        if (assetFile && method === 'GET') {
          const found = uploadFilePath(assetFile);
          if (!found) {
            res.writeHead(404, { ...SECURITY_HEADERS, 'content-type': 'text/plain' });
            res.end('Not found.');
            return;
          }
          res.writeHead(200, {
            // An uploaded file, so the sandboxing set rather than the ordinary one.
            ...UPLOAD_HEADERS,
            'content-type': found.mime,
            // Uploads are content-addressed by filename and replaced under a new name, so a
            // long cache is safe and keeps a Pi off the network.
            'cache-control': 'public, max-age=86400',
          });
          fs.createReadStream(found.path).pipe(res);
          return;
        }

        // A camera / HDMI source, as HLS. The browser cannot play RTSP, so MediaMTX serves the
        // same stream in a container a browser can play and we pass it through — see
        // webScreen.hlsTargetFor for why this is scoped to the screen's CURRENT content.
        if (sub.startsWith('/hls/') && method === 'GET') {
          // The QUERY STRING has to go through. MediaMTX hands the player sub-playlist and
          // segment URIs carrying ?session=<uuid>, and dropping it makes every request after
          // the first playlist fail — which looks exactly like "the camera does not work".
          // It is appended AFTER the filename is validated, so it can never widen the path.
          const target = hlsTargetFor(store.db, tv, Date.now(), sub.slice('/hls/'.length), url.search);
          if (!target) {
            res.writeHead(404, { ...SECURITY_HEADERS, 'content-type': 'text/plain' });
            res.end('Not found.');
            return;
          }
          markWebScreenSeen(tv.id, Date.now());
          // A viewer that goes away mid-segment — hls.js abandons fragments routinely — takes the
          // upstream request with it, and no transfer outlives a minute. Waiting on 'drain' alone
          // never returned once the socket had gone, and the fetch had no limit either, so every
          // abandoned fragment left a request and its connection to MediaMTX open for good.
          const ctl = new AbortController();
          const limit = setTimeout(() => ctl.abort(), 60_000);
          res.once('close', () => ctl.abort());
          try {
            // NOT redirect:'error' here, which is the rule for calls to the PLATFORM — an
            // untrusted remote host that could bounce us at some other internal address.
            // MediaMTX is our own sidecar on loopback, and it answers the first playlist
            // request with a 302 to ?cookieCheck=1 (its session probe). Refusing that was why
            // every camera reported "unavailable". So: follow exactly one hop, and only if it
            // stays on the same loopback origin — which keeps the SSRF property that mattered.
            let upstream = await fetch(target, { redirect: 'manual', signal: ctl.signal });
            if (upstream.status >= 300 && upstream.status < 400) {
              const loc = upstream.headers.get('location') ?? '';
              const next = new URL(loc, target);
              if (next.origin !== new URL(config.mediamtxHlsUrl).origin) {
                res.writeHead(502, { ...SECURITY_HEADERS, 'content-type': 'text/plain' });
                res.end('Stream unavailable.');
                return;
              }
              upstream = await fetch(next, { redirect: 'error', signal: ctl.signal });
            }
            if (!upstream.ok || !upstream.body) {
              res.writeHead(upstream.status === 404 ? 404 : 502, { ...SECURITY_HEADERS, 'content-type': 'text/plain' });
              res.end('Stream not ready.');
              return;
            }
            res.writeHead(200, {
              ...SECURITY_HEADERS,
              'content-type': upstream.headers.get('content-type') ?? 'application/octet-stream',
              // A playlist changes every segment; a segment never does. Getting this wrong
              // either stalls playback or re-downloads video that has not changed.
              'cache-control': /\.m3u8$/.test(sub) ? 'no-store' : 'public, max-age=60',
            });
            const reader = upstream.body.getReader();
            try {
              for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                if (!res.write(Buffer.from(value))) {
                  // Whichever comes first, and neither listener left behind for the next wait.
                  await new Promise<void>((r) => {
                    const on = () => {
                      res.off('drain', on);
                      res.off('close', on);
                      r();
                    };
                    res.on('drain', on);
                    res.on('close', on);
                  });
                  if (res.destroyed) break;
                }
              }
            } finally {
              void reader.cancel().catch(() => {});
            }
            if (!res.destroyed) res.end();
          } catch (err) {
            log.debug(`hls proxy failed: ${err instanceof Error ? err.message : err}`);
            if (!res.headersSent) {
              res.writeHead(502, { ...SECURITY_HEADERS, 'content-type': 'text/plain' });
              res.end('Stream unavailable.');
            } else if (!res.destroyed) res.end();
          } finally {
            clearTimeout(limit);
          }
          return;
        }

        // The page itself.
        if (!sub && method === 'GET') return serveScreenPage(res, basePathPrefix(pathname));
        res.writeHead(404, { ...SECURITY_HEADERS, 'content-type': 'text/plain' });
        res.end('Not found.');
        return;
      }

      // ---- Public embeddable widget (no auth; only for opted-in timetables) ------
      // Matches /w/<id> and /w/<id>.json, optionally behind the Cloudflare-tunnel base
      // path (e.g. /display/w/<id>) — the widget polls a path relative to itself, so
      // it works both on the LAN and behind the tunnel.
      const widgetMatch = /^(?:\/[a-z0-9-]+)?\/w\/([\w-]+)(\.json)?$/.exec(pathname);
      if (widgetMatch && method === 'GET') {
        // Unauthenticated compute: every hit works out a focus day plus seven days of
        // prayer times and renders a page. It shares a CPU with the 1 fps render loop that
        // feeds the actual screens, so widget load can degrade the signage itself. The cap
        // is deliberately generous — a real viewer polls twice a minute, and throttling a
        // masjid's own website visitors would be worse than the load.
        if (!widgetLimiter.allow(req)) {
          // Keep the widget's OWN headers on the error path. Using SECURITY_HEADERS here
          // was wrong: it swapped `frame-ancestors *` for `'self'` and dropped the CORS
          // header, so a throttled widget didn't just fail — it failed in a way the
          // embedding page could neither render nor read.
          res.writeHead(429, {
            'content-type': 'text/plain; charset=utf-8',
            'retry-after': '60',
            'cache-control': 'no-store',
            'access-control-allow-origin': '*',
            'content-security-policy': 'frame-ancestors *',
            'x-content-type-options': 'nosniff',
          });
          res.end('Too many requests.');
          return;
        }
        const tt = store.db.timetables.find((t) => t.id === widgetMatch[1]);
        // 404 (not 403) when the widget is off, so an off timetable's id isn't probeable.
        if (!tt || !tt.widget?.enabled) {
          res.writeHead(404, { 'content-type': 'text/plain' });
          res.end('Not found.');
          return;
        }
        const data = widgetPayload(tt, new Date(), {
          date: url.searchParams.get('date') ?? undefined,
          weekStart: url.searchParams.get('week') ?? undefined,
        });
        if (widgetMatch[2]) {
          // JSON feed — CORS-open so a masjid can also build their own UI from it.
          // The `app` marker lets the editor verify a public (tunnel) URL actually
          // reaches THIS app before advertising it (see /widget-info).
          res.writeHead(200, {
            'content-type': 'application/json; charset=utf-8',
            // A few seconds of shared caching so a burst (or the Cloudflare tunnel in
            // front of a remote-access install) absorbs load instead of recomputing seven
            // days of prayer times per hit. Kept short on purpose: the page ticks its
            // countdown locally from `inSeconds`, so a few seconds of staleness is
            // invisible, but a long TTL would visibly skew it.
            'cache-control': 'public, max-age=5',
            'access-control-allow-origin': '*',
          });
          res.end(JSON.stringify({ app: WIDGET_APP_MARKER, ...data }));
          return;
        }
        // Use the masjid's uploaded logo (embedded as a data URI so the public widget
        // needs no separate, auth-gated asset request); falls back to the built-in mark.
        const widgetLogo = tt.logoImage ? logoDataUri(tt.logoImage) : null;
        const html = renderWidgetHtml(data, `${pathname}.json`, widgetLogo);
        // Explicitly allow embedding in a masjid's own site (the widget is meant to be framed).
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          // The shell only seeds the first paint and then re-fetches its own JSON, so it
          // can be cached longer than the data.
          'cache-control': 'public, max-age=30',
          // Deliberately permissive: this page EXISTS to be embedded in a masjid's own
          // website. Do not replace with the panel's frame-ancestors 'self'.
          'content-security-policy': 'frame-ancestors *',
        });
        res.end(html);
        return;
      }

      // ---- The control panel, here or behind the OpenMasjidOS tunnel --------
      //
      // Behind the tunnel it is all under /<basePath>/ (see panelPrefix). Strip that once, here,
      // so every route below matches exactly as it does at the root on the LAN. Everything
      // above handles its own optional prefix and never sees this.
      const panelBase = panelPrefix(pathname);
      const requestPath = pathname;
      if (panelBase) pathname = pathname.slice(panelBase.length) || '/';
      /**
       * Was this request for a root path, spelled exactly that way on the wire?
       *
       * Password sign-in and first-run setup are for the masjid's own network: from outside the
       * admin signs in through OpenMasjidOS (the SSO in /api/session) and nothing else. Every
       * request the tunnel delivers carries the prefix, so it is never at the root — and the
       * RAW target is compared, not `pathname`, because `new URL()` has already folded
       * `/display/../api/login` and `%2e%2e` onto the bare path (fabricInbound.ts `rawPath`).
       */
      const atRoot = rawPath(req) === pathname;
      const passwordSignInHere = (): boolean => {
        if (atRoot) return true;
        sendJson(res, 403, {
          error: 'Password sign-in only works on the masjid’s own network. From outside, open Display from your OpenMasjidOS dashboard.',
        });
        return false;
      };

      if (pathname === '/api/session' && method === 'GET') {
        let isAuthed = authed(req);
        let username: string | undefined;
        // True unless we tried to reach the platform and couldn't — used by the UI to
        // tell "open from the dashboard" apart from "OpenMasjidOS is unreachable".
        let reachable = true;
        // OpenMasjidOS SSO: if not already signed in here but the visitor carries
        // a platform session the platform confirms, mint a local session so the
        // rest of the API (and the WebSocket) treats them as signed in. Falls back
        // silently to local login when SSO is absent or the platform is down.
        if (!isAuthed && omosInstall()) {
          const probe = await probePlatform(req);
          reachable = probe.reachable;
          if (probe.username) {
            res.setHeader(
              'set-cookie',
              setCookieHeader(makeToken(store.secret, SSO_SESSION_MS), SSO_SESSION_MS, isSecureRequest(req), panelBase),
            );
            isAuthed = true;
            username = probe.username;
          }
        }
        return sendJson(res, 200, {
          // Standalone: first run creates a password. Under OpenMasjidOS, signing
          // in happens through the dashboard, so we never block on local setup.
          needsSetup: !store.db.admin && !omosInstall(),
          authed: isAuthed,
          hasPassword: !!store.db.admin,
          // False from outside, so the panel offers no password form the server would refuse.
          passwordSignIn: atRoot,
          // `dashboard` is where OpenMasjidOS is, for a link. From outside it is the root of the same
          // hostname, and the platform's LAN address is nobody's business there.
          sso: { enabled: omosInstall(), reachable, username, dashboard: panelBase ? '/' : config.omosBaseUrl },
          // What this host supports. The Raspberry Pi serves the same panel from the same
          // bundle and answers 'pi' here, which is the only thing that makes the two differ.
          capabilities: capabilitiesFor('server'),
        });
      }
      // The dashboard's look, for the sign-in page too: presentation only, public at the platform.
      if (pathname === '/api/appearance' && method === 'GET') {
        return sendJson(res, 200, await platformAppearance());
      }
      if (pathname === '/api/setup' && method === 'POST') {
        if (!passwordSignInHere()) return;
        confirmSaved(res, store.saveCheck());
        const body = await readBody(req);
        if (store.db.admin) return sendJson(res, 409, { error: 'The control panel is already set up.' });
        // Under OpenMasjidOS the admin signs in through the dashboard and never needs a local
        // password, so store.db.admin stays null for the life of the deployment. Only somebody the
        // platform itself confirms may set one: an outage is not proof of who is asking, and this
        // used to make whoever asked first during one the admin for good. Standalone is unchanged.
        if (omosInstall()) {
          const probe = await probePlatform(req);
          if (!probe.reachable) {
            return sendJson(res, 503, {
              error: 'OpenMasjidOS can’t be reached right now, so nobody can be signed in here. Please try again once it is running. Your screens keep running in the meantime.',
            });
          }
          if (!probe.username) {
            return sendJson(res, 403, { error: 'Sign in through your OpenMasjidOS dashboard: press Open on the Display app.' });
          }
        }
        const pw = String(body.password ?? '');
        if (pw.length < 8) return sendJson(res, 400, { error: 'Please choose a password of at least 8 characters.' });
        const { hash, salt } = hashPassword(pw);
        const name = String(body.name ?? '').slice(0, 80).trim();
        store.update((db) => {
          db.admin = { hash, salt, name: name || undefined, createdAt: new Date().toISOString() };
        });
        res.setHeader('set-cookie', setCookieHeader(makeToken(store.secret), undefined, isSecureRequest(req)));
        return sendJson(res, 200, { ok: true });
      }
      if (pathname === '/api/login' && method === 'POST') {
        if (!passwordSignInHere()) return;
        // The body is read BEFORE the limiter is asked. With the read in between, every guess in a
        // burst passed the check before the first failure was counted — measured: 100 wrong PINs
        // sent at once were all tried and the right one then let in. Check, verify and record now
        // run with no await between them, so the limiter sees each failure before the next guess.
        const body = await readBody(req);
        const wait = loginLimiter.retryAfterMs(req);
        if (wait > 0) return sendJson(res, 429, { error: `Too many attempts. Try again in ${Math.ceil(wait / 1000)}s.` });
        if (!store.db.admin) return sendJson(res, 400, { error: 'This panel has not been set up yet.' });
        if (verifyPassword(String(body.password ?? ''), store.db.admin)) {
          loginLimiter.succeed(req);
          res.setHeader('set-cookie', setCookieHeader(makeToken(store.secret), undefined, isSecureRequest(req)));
          return sendJson(res, 200, { ok: true });
        }
        loginLimiter.fail(req);
        return sendJson(res, 401, { error: 'Incorrect password.' });
      }
      if (pathname === '/api/logout' && method === 'POST') {
        // Under the prefix, clear `/` as well: a cookie at the root of that hostname would be
        // sent here too, and signing out must not leave one behind. At the root, `/` is all.
        const secure = isSecureRequest(req);
        res.setHeader(
          'set-cookie',
          panelBase ? [...clearCookieHeader(secure, panelBase), ...clearCookieHeader(secure)] : clearCookieHeader(secure),
        );
        return sendJson(res, 200, { ok: true });
      }

      // ---- Static + SPA (GET) ---------------------------------------------
      if (!pathname.startsWith('/api/') && method === 'GET') {
        // The page itself always goes through serveIndex: served raw it names /assets/ at the root.
        const isPage = pathname === '/' || pathname === '/index.html';
        if (!isPage && serveStatic(res, pathname)) return;
        return serveIndex(res, panelBase);
      }

      // ---- Everything else requires auth ----------------------------------
      if (!authed(req)) return sendJson(res, 401, { error: 'Please sign in.' });
      // A change sent by a page of another app on this box, carrying the admin's cookie. See httpio.
      if (method !== 'GET' && method !== 'HEAD' && fromAnotherSite(req)) {
        return sendJson(res, 403, { error: 'That request came from another site, so it was refused.' });
      }
      if (method !== 'GET' && method !== 'HEAD') confirmSaved(res, store.saveCheck());

      if (pathname === '/api/state' && method === 'GET') {
        return sendJson(res, 200, statePayload(store, orchestrator));
      }

      // The release notes this build shipped with — the account menu's "What's new". Read
      // from disk per request (it changes only when the image does, and it is a few KB) and
      // parsed server-side so the parser is covered by the test suite; see changelog.ts.
      // Authenticated like everything else here: the notes aren't secret, but there is no
      // reason to answer an anonymous request, and it keeps this off the public surface.
      if (pathname === '/api/changelog' && method === 'GET') {
        return sendJson(res, 200, { releases: parseChangelog(readChangelog()) });
      }

      // Diagnose Fabric notifications: report what's configured + send a test alert,
      // so the admin can see exactly why screen-offline alerts aren't arriving.
      if (pathname === '/api/notify-test' && method === 'POST') {
        const base = config.omosBaseUrl;
        const hasSecret = !!config.omosAppSecret;
        const baseUrlLoopback = /^https?:\/\/(localhost|127\.|0\.0\.0\.0|\[?::1)/i.test(base);
        let result: { delivered: boolean; reason?: string } = { delivered: false, reason: 'no-fabric' };
        if (base && hasSecret) {
          result = await notify({
            title: 'OpenMasjid Display — test',
            text: '✅ Test alert from OpenMasjid Display. If you see this, screen-offline alerts will reach you here.',
            level: 'info',
          });
        }
        // baseUrl + appId are the platform's own (non-secret) injected env — surfaced so
        // the admin can see EXACTLY which of the three the platform did/didn't inject.
        return sendJson(res, 200, { baseUrlSet: !!base, hasSecret, baseUrlLoopback, baseUrl: base, appId: config.omosAppId, ...result });
      }

      if (pathname === '/api/settings' && method === 'PUT') {
        const body = await readBody(req);
        store.update((db) => {
          db.settings = normSettings(body, db.settings);
        });
        return sendJson(res, 200, store.db.settings);
      }

      // ---- Volunteer mode config (enable + 4-digit PIN) -------------------
      if (pathname === '/api/volunteer-config' && method === 'PUT') {
        const body = await readBody(req);
        const enabled = body.enabled === true;
        const pinRaw = body.pin == null ? undefined : String(body.pin).trim();
        // A change to the PIN: '' clears it, 4-8 digits sets it, anything else is rejected.
        if (pinRaw !== undefined && pinRaw !== '' && !/^\d{4,8}$/.test(pinRaw)) {
          return sendJson(res, 400, { error: 'The PIN must be 4 to 8 digits.' });
        }
        const willHavePin = pinRaw === '' ? false : pinRaw ? true : !!store.db.volunteerAuth;
        if (enabled && !willHavePin) {
          return sendJson(res, 400, { error: 'Choose a 4-digit PIN before turning on the volunteer page.' });
        }
        store.update((db) => {
          if (pinRaw === '') db.volunteerAuth = null;
          else if (pinRaw) db.volunteerAuth = hashPassword(pinRaw);
          db.settings.volunteerEnabled = enabled;
        });
        return sendJson(res, 200, { ok: true, enabled, pinSet: !!store.db.volunteerAuth });
      }

      // ---- Timetables ------------------------------------------------------
      if (pathname === '/api/timetables' && method === 'POST') {
        if (atCap(res, store.db.timetables)) return;
        const body = await readBody(req);
        const badLocation = locationError(body);
        if (badLocation) return sendJson(res, 400, { error: badLocation });
        const tt = normTimetable(body);
        // A second timetable is the same masjid's: it starts with a copy of the first one's logo.
        const logo = store.db.timetables[0]?.logoImage;
        if (logo) tt.logoImage = copyAsset(logo, tt.id, 'logo');
        store.update((db) => void db.timetables.push(tt));
        return sendJson(res, 200, tt);
      }
      // Duplicate a timetable (so a near-identical screen needs only a small tweak).
      const dupMatch = /^\/api\/timetables\/([\w-]+)\/duplicate$/.exec(pathname);
      if (dupMatch && method === 'POST') {
        if (atCap(res, store.db.timetables)) return;
        const src = store.db.timetables.find((t) => t.id === dupMatch[1]);
        if (!src) return sendJson(res, 404, { error: 'Timetable not found.' });
        // normTimetable (no base) gives a fresh id + copies every form field; we then
        // graft back the endpoint-managed bits, copying uploaded files to the new id so
        // the duplicate owns its own assets (deleting the original can't affect it).
        const copy = normTimetable({ ...src, name: `${src.name} (copy)`.slice(0, 80) });
        if (src.iqamahYear) copy.iqamahYear = JSON.parse(JSON.stringify(src.iqamahYear));
        if (src.iqamahSchedule) copy.iqamahSchedule = JSON.parse(JSON.stringify(src.iqamahSchedule));
        copy.backgroundImage = src.backgroundImage ? copyAsset(src.backgroundImage, copy.id, 'bg') : '';
        copy.logoImage = src.logoImage ? copyAsset(src.logoImage, copy.id, 'logo') : '';
        // One copy when both slots play the same file, so the duplicate shares it the same way.
        const { adhanClip = '', iqamahClip = '' } = src.sound ?? {};
        copy.sound.adhanClip = adhanClip ? copySoundClip(adhanClip, copy.id) : '';
        copy.sound.iqamahClip = !iqamahClip ? '' : iqamahClip === adhanClip ? copy.sound.adhanClip : copySoundClip(iqamahClip, copy.id);
        // `copy.announcements.images` is always empty here (normTimetable never takes pictures from
        // a body), so this must not be asked for its length: that left every picture behind.
        const slides = (store.db.qrSlides ?? []).filter((s) => s.timetableId === src.id);
        const copied = new Map<string, string>();
        for (const f of new Set([...(src.announcements?.images ?? []), ...slides.map((s) => s.file)])) {
          const file = copyAsset(f, copy.id, 'ann');
          if (file) copied.set(f, file);
        }
        if (copy.announcements) copy.announcements.images = (src.announcements?.images ?? []).flatMap((f) => copied.get(f) ?? []);
        store.update((db) => {
          db.timetables.push(copy);
          const mine = slides.flatMap((s) => (copied.has(s.file) ? [{ ...s, timetableId: copy.id, file: copied.get(s.file)! }] : []));
          if (mine.length) db.qrSlides = [...(db.qrSlides ?? []), ...mine];
        });
        return sendJson(res, 200, copy);
      }
      const ttMatch = /^\/api\/timetables\/([\w-]+)$/.exec(pathname);
      if (ttMatch) {
        const id = ttMatch[1];
        if (method === 'PUT') {
          const body = await readBody(req);
          const idx = store.db.timetables.findIndex((t) => t.id === id);
          if (idx < 0) return sendJson(res, 404, { error: 'Timetable not found.' });
          const badLocation = locationError(body);
          if (badLocation) return sendJson(res, 400, { error: badLocation });
          const updated = normTimetable(body, store.db.timetables[idx]);
          store.update((db) => void (db.timetables[idx] = updated));
          return sendJson(res, 200, updated);
        }
        if (method === 'DELETE') {
          removeBackground(id);
          removeLogo(id);
          removeAllAnnouncements(id);
          removeSoundClipsFor(id);
          store.update((db) => {
            db.timetables = db.timetables.filter((t) => t.id !== id);
            forgetQrSlides(db, (s) => s.timetableId === id);
          });
          return sendJson(res, 200, { ok: true });
        }
      }

      // ---- Timetable custom background ------------------------------------
      const bgMatch = /^\/api\/timetables\/([\w-]+)\/background$/.exec(pathname);
      if (bgMatch) {
        const id = bgMatch[1];
        const idx = store.db.timetables.findIndex((t) => t.id === id);
        if (idx < 0) return sendJson(res, 404, { error: 'Timetable not found.' });
        if (method === 'POST') {
          const body = await readBody(req, 8_000_000);
          const m = /^data:([^;,]+);base64,(.+)$/s.exec(String(body.data ?? ''));
          if (!m || !isAllowedImageMime(m[1])) {
            return sendJson(res, 400, { error: 'Please choose a PNG, JPG, WebP or GIF image.' });
          }
          let buf: Buffer;
          try {
            buf = Buffer.from(m[2], 'base64');
          } catch {
            return sendJson(res, 400, { error: 'That image could not be read.' });
          }
          if (buf.length > 6_000_000) {
            return sendJson(res, 400, { error: 'That image is too large — please keep it under about 6 MB.' });
          }
          const chk = checkUploadedImage(buf);
          if ('error' in chk) return sendJson(res, 400, { error: chk.error });
          const file = saveBackground(id, chk.mime, buf);
          store.update((db) => {
            const t = byId(db.timetables, id);
            if (t) t.backgroundImage = file;
          });
          return sendJson(res, 200, byId(store.db.timetables, id));
        }
        if (method === 'DELETE') {
          removeBackground(id);
          store.update((db) => {
            const t = byId(db.timetables, id);
            if (t) t.backgroundImage = '';
          });
          return sendJson(res, 200, byId(store.db.timetables, id));
        }
      }

      // ---- Timetable masjid logo ------------------------------------------
      const logoMatch = /^\/api\/timetables\/([\w-]+)\/logo$/.exec(pathname);
      if (logoMatch) {
        const id = logoMatch[1];
        const idx = store.db.timetables.findIndex((t) => t.id === id);
        if (idx < 0) return sendJson(res, 404, { error: 'Timetable not found.' });
        if (method === 'POST') {
          const body = await readBody(req, 4_000_000);
          const m = /^data:([^;,]+);base64,(.+)$/s.exec(String(body.data ?? ''));
          if (!m || !isAllowedImageMime(m[1])) {
            return sendJson(res, 400, { error: 'Please choose a PNG, JPG, WebP, GIF or SVG image.' });
          }
          let buf: Buffer;
          try {
            buf = Buffer.from(m[2], 'base64');
          } catch {
            return sendJson(res, 400, { error: 'That image could not be read.' });
          }
          if (buf.length > 2_500_000) {
            return sendJson(res, 400, { error: 'That logo is too large — please keep it under about 2 MB.' });
          }
          const chk = checkUploadedImage(buf);
          if ('error' in chk) return sendJson(res, 400, { error: chk.error });
          const file = saveLogo(id, chk.mime, buf);
          store.update((db) => {
            const t = byId(db.timetables, id);
            if (t) t.logoImage = file;
          });
          return sendJson(res, 200, byId(store.db.timetables, id));
        }
        if (method === 'DELETE') {
          removeLogo(id);
          store.update((db) => {
            const t = byId(db.timetables, id);
            if (t) t.logoImage = '';
          });
          return sendJson(res, 200, byId(store.db.timetables, id));
        }
      }

      // ---- Timetable Adhan/Iqamah sound --------------------------------------
      // One sound per slot. The uploaded file is DECODED here, once, to the raw audio the stream
      // is written in — so what is stored is already in the form the renderer needs and nothing
      // has to decode an mp3 at the moment the Adhan lands.
      const soundMatch = /^\/api\/timetables\/([\w-]+)\/sound\/(adhan|iqamah)$/.exec(pathname);
      if (soundMatch) {
        const id = soundMatch[1];
        const slot = soundMatch[2] as 'adhan' | 'iqamah';
        const idx = store.db.timetables.findIndex((t) => t.id === id);
        if (idx < 0) return sendJson(res, 404, { error: 'Timetable not found.' });
        if (method === 'GET') {
          // The panel's preview: exactly what the stream plays, the built-in beep included.
          // UPLOAD_HEADERS because the bytes came from somebody's upload.
          res.writeHead(200, { ...UPLOAD_HEADERS, 'content-type': 'audio/wav', 'cache-control': 'no-store' });
          return void res.end(soundWav(store.db.timetables[idx], slot));
        }
        if (method === 'POST') {
          const body = await readBody(req, Math.round(SOUND_MAX_UPLOAD_BYTES * 1.4) + 1_000);
          const m = /^data:[^;,]*;base64,(.+)$/s.exec(String(body.data ?? ''));
          if (!m) return sendJson(res, 400, { error: 'Please choose an audio file (MP3, M4A, WAV or OGG).' });
          let buf: Buffer;
          try {
            buf = Buffer.from(m[1], 'base64');
          } catch {
            return sendJson(res, 400, { error: 'That file could not be read.' });
          }
          if (buf.length > SOUND_MAX_UPLOAD_BYTES) {
            return sendJson(res, 400, { error: 'That file is too large — please keep it under about 5 MB.' });
          }
          const saved = await saveSoundClip(id, slot, buf);
          if ('error' in saved) return sendJson(res, 400, { error: saved.error });
          store.update((db) => {
            const t = byId(db.timetables, id);
            if (t) setSoundClip(t.sound, slot, saved.file);
          });
          return sendJson(res, 200, byId(store.db.timetables, id));
        }
        if (method === 'DELETE') {
          store.update((db) => {
            const t = byId(db.timetables, id);
            if (t) setSoundClip(t.sound, slot, '');
          });
          return sendJson(res, 200, byId(store.db.timetables, id));
        }
      }

      // ---- Timetable yearly Iqamah CSV (import / export / template / clear) ----
      const csvMatch = /^\/api\/timetables\/([\w-]+)\/iqamah-csv$/.exec(pathname);
      if (csvMatch) {
        const id = csvMatch[1];
        const idx = store.db.timetables.findIndex((t) => t.id === id);
        if (idx < 0) return sendJson(res, 404, { error: 'Timetable not found.' });
        if (method === 'POST') {
          const body = await readBody(req, 2_000_000);
          const parsed = parseIqamahCsv(String(body.data ?? ''));
          if (parsed.rows === 0) {
            return sendJson(res, 400, {
              error: parsed.errors[0] ?? 'No usable rows found. Each row needs a date and at least one time.',
            });
          }
          store.update((db) => {
            const t = byId(db.timetables, id);
            if (t) t.iqamahYear = parsed.data;
          });
          // Return the parsed map too, so the editor can update its shared copy in place
          // (the one-off editor + monthly table + CSV all edit the same iqamahYear).
          return sendJson(res, 200, { ok: true, rows: parsed.rows, errors: parsed.errors.slice(0, 5), data: parsed.data });
        }
        if (method === 'GET') {
          const mode = url.searchParams.get('mode');
          const tt = byId(store.db.timetables, id);
          if (!tt) return sendJson(res, 404, { error: 'Timetable not found.' });
          const csv = mode === 'template' ? templateCsv(tt, buildModel) : toCsv(tt.iqamahYear);
          const fname = mode === 'template' ? 'iqamah-template.csv' : 'iqamah-times.csv';
          res.writeHead(200, {
            ...SECURITY_HEADERS,
            'content-type': 'text/csv; charset=utf-8',
            'content-disposition': `attachment; filename="${fname}"`,
            'cache-control': 'no-store',
          });
          res.end(csv);
          return;
        }
        if (method === 'DELETE') {
          store.update((db) => {
            const t = byId(db.timetables, id);
            if (t) delete t.iqamahYear;
          });
          return sendJson(res, 200, byId(store.db.timetables, id));
        }
      }

      // ---- Yearly Iqamah times set from the in-app monthly editor ----------
      const iyMatch = /^\/api\/timetables\/([\w-]+)\/iqamah-year$/.exec(pathname);
      if (iyMatch && method === 'PUT') {
        const id = iyMatch[1];
        const idx = store.db.timetables.findIndex((t) => t.id === id);
        if (idx < 0) return sendJson(res, 404, { error: 'Timetable not found.' });
        const body = await readBody(req, 2_000_000);
        const year = normalizeIqamahYear(body.year);
        store.update((db) => {
          const t = byId(db.timetables, id);
          if (!t) return;
          if (Object.keys(year).length) t.iqamahYear = year;
          else delete t.iqamahYear;
        });
        return sendJson(res, 200, { ok: true, rows: Object.keys(year).length });
      }

      // Scheduled "from this date onward" Iqamah changes (the recommended way to change
      // iqamah times a few times a year). Managed only here — a normal timetable save never
      // touches it (see validate.ts) — so the schedule survives every other edit.
      const isMatch = /^\/api\/timetables\/([\w-]+)\/iqamah-schedule$/.exec(pathname);
      if (isMatch && method === 'PUT') {
        const id = isMatch[1];
        const idx = store.db.timetables.findIndex((t) => t.id === id);
        if (idx < 0) return sendJson(res, 404, { error: 'Timetable not found.' });
        const body = await readBody(req, 2_000_000);
        const schedule = normalizeIqamahSchedule(body.schedule);
        store.update((db) => {
          const t = byId(db.timetables, id);
          if (!t) return;
          if (schedule.length) t.iqamahSchedule = schedule;
          else delete t.iqamahSchedule;
        });
        return sendJson(res, 200, { ok: true, entries: schedule.length, schedule });
      }

      // ---- Announcement slideshow images ----------------------------------
      const annMatch = /^\/api\/timetables\/([\w-]+)\/announcements$/.exec(pathname);
      if (annMatch && method === 'POST') {
        const id = annMatch[1];
        const idx = store.db.timetables.findIndex((t) => t.id === id);
        if (idx < 0) return sendJson(res, 404, { error: 'Timetable not found.' });
        const body = await readBody(req, 8_000_000);
        const m = /^data:([^;,]+);base64,(.+)$/s.exec(String(body.data ?? ''));
        if (!m || !isAllowedImageMime(m[1])) {
          return sendJson(res, 400, { error: 'Please choose a PNG, JPG, WebP or GIF image.' });
        }
        let buf: Buffer;
        try {
          buf = Buffer.from(m[2], 'base64');
        } catch {
          return sendJson(res, 400, { error: 'That image could not be read.' });
        }
        if (buf.length > 6_000_000) {
          return sendJson(res, 400, { error: 'That image is too large — please keep it under about 6 MB.' });
        }
        const chk = checkUploadedImage(buf);
        if ('error' in chk) return sendJson(res, 400, { error: chk.error });
        const file = saveAnnouncement(id, chk.mime, buf, typeof body.name === 'string' ? body.name : '');
        store.update((db) => {
          const t = byId(db.timetables, id);
          if (!t) return;
          const a = t.announcements ?? {
            enabled: false, images: [], start: '', end: '', everySeconds: 60, forSeconds: 20, imageSeconds: 8,
          };
          a.images = [...a.images, file].slice(0, 30);
          t.announcements = a;
        });
        return sendJson(res, 200, byId(store.db.timetables, id));
      }
      const annFileMatch = /^\/api\/timetables\/([\w-]+)\/announcements\/(.+)$/.exec(pathname);
      if (annFileMatch && (method === 'DELETE' || method === 'GET')) {
        const id = annFileMatch[1];
        const file = decodeURIComponent(annFileMatch[2]);
        const idx = store.db.timetables.findIndex((t) => t.id === id);
        if (idx < 0) return sendJson(res, 404, { error: 'Timetable not found.' });
        if (method === 'GET') {
          // Serve the image so the editor can show a thumbnail (must belong to this id).
          const f = file.startsWith(`${id}.ann.`) ? uploadFilePath(file) : null;
          if (!f) return sendJson(res, 404, { error: 'Image not found.' });
          // This serves user-uploaded files raw with their real type, and an uploaded SVG is
          // active content. The headers were written out here first; they are now UPLOAD_HEADERS,
          // because the three other routes serving these same bytes did not have them.
          res.writeHead(200, {
            ...UPLOAD_HEADERS,
            'content-type': f.mime,
            'cache-control': 'private, max-age=300',
          });
          fs.createReadStream(f.path).pipe(res);
          return;
        }
        // Only delete a file that actually belongs to THIS timetable (same guard as GET).
        if (file.startsWith(`${id}.ann.`)) removeAnnouncement(file);
        store.update((db) => {
          const a = byId(db.timetables, id)?.announcements;
          if (a) a.images = a.images.filter((f) => f !== file);
          forgetQrSlides(db, (s) => s.timetableId === id && s.file === file);
        });
        return sendJson(res, 200, byId(store.db.timetables, id));
      }

      // The masjid's details from OpenMasjidOS, for the timetable editor to offer. Read-only.
      if (pathname === '/api/masjid-profile' && method === 'GET') {
        return sendJson(res, 200, { masjid: await masjidProfile() });
      }

      // The dashboard's top bar, for ours. Not part of /api/state, which never waits for the platform.
      if (pathname === '/api/shell' && method === 'GET') {
        return sendJson(res, 200, { shell: await platformShell(), self: config.omosAppId || 'display' });
      }

      // ---- Donation QR slides (OpenMasjid Donations, over the Fabric) ------
      if (pathname === '/api/donations/appeals' && method === 'GET') {
        const r = await fetchAppeals();
        const appeals = r.state === 'ok' ? r.appeals.filter(offerable) : [];
        return sendJson(res, 200, {
          appeals: appeals.map(({ id, title, type, url, testMode }) => ({ id, title, type, url, testMode })),
          why: whyNothing(r),
          ...(r.state === 'unavailable' ? { missing: true } : {}),
        });
      }
      // The body names an appeal and nothing else: the link is looked up, never taken from a browser.
      const qrMatch = /^\/api\/timetables\/([\w-]+)\/qr-slides$/.exec(pathname);
      if (qrMatch && method === 'POST') {
        const body = await readBody(req);
        const problem = await addQrSlide(store, qrMatch[1], String(body.appealId ?? ''));
        if (problem !== null) return sendJson(res, 400, { error: problem });
        return sendJson(res, 200, byId(store.db.timetables, qrMatch[1]));
      }

      // ---- Sources ---------------------------------------------------------
      // Diagnostic: actually try to connect to a camera/stream URL and report why it
      // won't load. Sanitised through normSource so only stream schemes are probed.
      if (pathname === '/api/sources/test' && method === 'POST') {
        const body = await readBody(req);
        const url = normSource({ url: (body as { url?: unknown }).url }).url;
        if (!url) return sendJson(res, 400, { error: 'Enter a camera link starting with rtsp:// or rtsps://.' });
        const result = await probeSource(url);
        return sendJson(res, 200, result);
      }
      if (pathname === '/api/sources' && method === 'POST') {
        if (atCap(res, store.db.sources)) return;
        const body = await readBody(req);
        const src = normSource(body);
        store.update((db) => void db.sources.push(src));
        return sendJson(res, 200, src);
      }
      const srcShot = /^\/api\/sources\/([\w-]+)\/snapshot$/.exec(pathname);
      if (srcShot && method === 'GET') {
        const source = store.db.sources.find((s) => s.id === srcShot[1]);
        const jpeg = source ? await sourceSnapshot(source.id) : null;
        if (!jpeg) return sendJson(res, 404, { error: 'No picture yet.' });
        res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': 'image/jpeg', 'cache-control': 'no-store' });
        res.end(jpeg);
        return;
      }
      const srcMatch = /^\/api\/sources\/([\w-]+)$/.exec(pathname);
      if (srcMatch) {
        const id = srcMatch[1];
        if (method === 'PUT') {
          const body = await readBody(req);
          const idx = store.db.sources.findIndex((s) => s.id === id);
          if (idx < 0) return sendJson(res, 404, { error: 'That camera or HDMI device was not found.' });
          const updated = normSource(body, store.db.sources[idx]);
          store.update((db) => void (db.sources[idx] = updated));
          return sendJson(res, 200, updated);
        }
        if (method === 'DELETE') {
          store.update((db) => void (db.sources = db.sources.filter((s) => s.id !== id)));
          return sendJson(res, 200, { ok: true });
        }
      }

      // ---- Screens (TVs) ---------------------------------------------------
      if (pathname === '/api/tvs' && method === 'POST') {
        if (atCap(res, store.db.tvs)) return;
        const body = await readBody(req);
        const tv = normTv(body);
        store.update((db) => void db.tvs.push(tv));
        return sendJson(res, 200, tv);
      }
      const tvMatch = /^\/api\/tvs\/([\w-]+)$/.exec(pathname);
      if (tvMatch) {
        const id = tvMatch[1];
        if (method === 'PUT') {
          const body = await readBody(req);
          const idx = store.db.tvs.findIndex((t) => t.id === id);
          if (idx < 0) return sendJson(res, 404, { error: 'Screen not found.' });
          const updated = normTv(body, store.db.tvs[idx]);
          store.update((db) => void (db.tvs[idx] = updated));
          return sendJson(res, 200, updated);
        }
        if (method === 'DELETE') {
          store.update((db) => void (db.tvs = db.tvs.filter((t) => t.id !== id)));
          return sendJson(res, 200, { ok: true });
        }
      }
      const setMatch = /^\/api\/tvs\/([\w-]+)\/set$/.exec(pathname);
      if (setMatch && method === 'POST') {
        const id = setMatch[1];
        const body = await readBody(req);
        const idx = store.db.tvs.findIndex((t) => t.id === id);
        if (idx < 0) return sendJson(res, 404, { error: 'Screen not found.' });
        const content = normContent(body.content);
        const untilRaw = body.until == null ? null : Number(body.until);
        // Clamp to a sane future window (now .. +30 days); past/garbage → no expiry.
        const until = untilRaw != null && Number.isFinite(untilRaw) && untilRaw > Date.now() ? Math.min(untilRaw, Date.now() + 30 * 86400000) : null;
        store.update((db) => {
          db.tvs[idx].override = { content, until };
        });
        return sendJson(res, 200, store.db.tvs[idx]);
      }
      const resumeMatch = /^\/api\/tvs\/([\w-]+)\/resume$/.exec(pathname);
      if (resumeMatch && method === 'POST') {
        const id = resumeMatch[1];
        const idx = store.db.tvs.findIndex((t) => t.id === id);
        if (idx < 0) return sendJson(res, 404, { error: 'Screen not found.' });
        store.update((db) => void (db.tvs[idx].override = null));
        return sendJson(res, 200, store.db.tvs[idx]);
      }

      // ---- Schedules -------------------------------------------------------
      if (pathname === '/api/schedules' && method === 'POST') {
        if (atCap(res, store.db.schedules)) return;
        const body = await readBody(req);
        const rule = normSchedule(body);
        store.update((db) => {
          adoptScheduleZone(db);
          db.schedules.push(rule);
        });
        return sendJson(res, 200, rule);
      }
      const ruleMatch = /^\/api\/schedules\/([\w-]+)$/.exec(pathname);
      if (ruleMatch) {
        const id = ruleMatch[1];
        if (method === 'PUT') {
          const body = await readBody(req);
          const idx = store.db.schedules.findIndex((r) => r.id === id);
          if (idx < 0) return sendJson(res, 404, { error: 'Schedule not found.' });
          const updated = normSchedule(body, store.db.schedules[idx]);
          store.update((db) => void (db.schedules[idx] = updated));
          return sendJson(res, 200, updated);
        }
        if (method === 'DELETE') {
          store.update((db) => void (db.schedules = db.schedules.filter((r) => r.id !== id)));
          return sendJson(res, 200, { ok: true });
        }
      }

      // ---- Timetable PNG preview ------------------------------------------
      // Live preview of unsaved edits (POST the form body) or the stored one (GET by id).
      if (pathname === '/api/preview' && method === 'POST') {
        const body = await readBody(req);
        // Base the preview on the STORED timetable so fields the validator strips
        // (managed by dedicated endpoints — notably the CSV-imported iqamahYear) still
        // appear in the live preview of unsaved edits.
        const pvBase = typeof body.id === 'string' && body.id ? store.db.timetables.find((t) => t.id === body.id) : undefined;
        const tt = normTimetable(body, pvBase);
        // A follower is previewed with the times it will actually show, not the form's own.
        followLink(tt, store.db.timetables);
        // Background + logo are stripped by the validator, so take them from the raw
        // body — an unsaved upload should still appear in the live preview.
        const bgFile = typeof body.backgroundImage === 'string' ? body.backgroundImage : '';
        const logoFile = typeof body.logoImage === 'string' ? body.logoImage : '';
        // Larger than a card's: the editor gives it most of the window.
        const width = tt.orientation === 'portrait' ? 720 : 1280;
        // Optional `previewDate` (YYYY-MM-DD) lets the admin see the screen AS IT WILL LOOK on
        // a chosen day — so a per-day Iqamah change set for a future date is verifiable now,
        // instead of only appearing on the masjid screen when that day arrives. Anchored at
        // local noon in the timetable's own timezone (a midday view of that calendar day).
        const nowMs = previewInstant(body.previewDate, tt.timezone);
        const png = await renderPreviewPng(tt, nowMs, width, bgFile, logoFile);
        res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': 'image/png', 'cache-control': 'no-store' });
        res.end(png);
        return;
      }
      // Click-to-edit regions for the live editor (fractional coordinates).
      if (pathname === '/api/preview-meta' && method === 'POST') {
        const body = await readBody(req);
        const pvBase = typeof body.id === 'string' && body.id ? store.db.timetables.find((t) => t.id === body.id) : undefined;
        const tt = normTimetable(body, pvBase);
        followLink(tt, store.db.timetables);
        const hotspots = await renderPreviewMeta(tt, Date.now());
        return sendJson(res, 200, { hotspots });
      }
      // The downloadable "Iqāmah times are changing" poster for the NEXT scheduled change —
      // the thing a masjid sends to its WhatsApp group and pins to the noticeboard. Served
      // as an attachment so the browser saves it rather than showing it.
      const annPosterMatch = /^\/api\/timetables\/([\w-]+)\/iqamah-change\.png$/.exec(pathname);
      if (annPosterMatch && method === 'GET') {
        const tt = store.db.timetables.find((t) => t.id === annPosterMatch[1]);
        if (!tt) return sendJson(res, 404, { error: 'Timetable not found.' });
        if (tt.latitude == null || tt.longitude == null) {
          return sendJson(res, 400, { error: 'Add the masjid location before making an announcement image.' });
        }
        let png: Buffer;
        try {
          png = await renderAnnouncePng(tt, Date.now());
        } catch (err) {
          // The only expected failure is "nothing scheduled ahead", which is a normal state
          // and not an error worth a 500 — the button is simply not applicable yet.
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.includes('no upcoming Iqamah change')) {
            // Reached only when there is no change in EITHER direction within a year — the
            // renderer falls back to the most recent past one before giving up.
            return sendJson(res, 404, {
              error: 'There are no Iqamah changes to announce — nothing scheduled ahead, and none in the past year. Add one under “Scheduled Iqamah changes” (or import a CSV) first.',
            });
          }
          throw err;
        }
        const stamp = new Date().toISOString().slice(0, 10);
        const safeName = (tt.masjidName || 'masjid').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'masjid';
        res.writeHead(200, {
          ...SECURITY_HEADERS,
          'content-type': 'image/png',
          'content-disposition': `attachment; filename="${safeName}-iqamah-change-${stamp}.png"`,
          'cache-control': 'no-store',
        });
        res.end(png);
        return;
      }

      /**
       * Everything the WhatsApp settings section needs, in one call.
       *
       * `reason` decides which sentence the panel shows, and it is the platform's word, not
       * ours — "not set up", "no phone linked" and "the gateway is down" have completely
       * different fixes and none of them are this app's to guess at. `groups` holds only the
       * groups the ADMIN approved for us; an empty list means the feature stays hidden rather
       * than offering a switch that cannot work.
       *
       * `preview` is the exact message that would be posted. An admin is about to send
       * something to a few hundred people through a channel with no undo, so showing the real
       * text — not a description of it — is the least this can do.
       */
      if (pathname === '/api/whatsapp' && method === 'GET') {
        const status = await whatsappAvailability();
        // Only ask for groups when the platform says it can actually send; a 403/unreachable
        // answer here would just be a second failed round trip saying the same thing.
        const groups = status.available ? await whatsappGroups() : [];
        let preview: string | null = null;
        let previewNote: string | null = null;
        try {
          const d = decideAnnounce(store.db, Date.now(), true);
          // With media the poster carries the timetable and the message is a short caption;
          // without it the full notice IS the message. Preview whichever will actually go,
          // or the preview is of something that never gets sent.
          if (d.act === 'post') preview = status.media ? announceCaptionFor(d.target) : announceMessage(d.target);
          else previewNote = d.why;
        } catch (err) {
          log.debug(`whatsapp preview failed: ${err instanceof Error ? err.message : err}`);
          previewNote = 'Could not build a preview.';
        }
        return sendJson(res, 200, {
          ...status,
          groups,
          preview,
          previewNote,
          log: [...(store.db.whatsappLog ?? [])].reverse().slice(0, 40),
        });
      }

      /**
       * Post the notice now, at an admin's explicit request.
       *
       * This is the only way to send a correction: an automatic post happens exactly once per
       * change, so an admin who edits a time after the group was told needs a deliberate act
       * to tell them again. It bypasses the window and the dedupe for that reason, and is
       * logged with `manual: true` so the log distinguishes the two.
       */
      if (pathname === '/api/whatsapp/send-now' && method === 'POST') {
        if (!whatsapp) return sendJson(res, 503, { error: 'WhatsApp posting is not running.' });
        const r = await whatsapp.sendNow();
        // 202, matching the platform: accepted for later delivery is all anyone knows. The
        // pacing puts real delivery minutes away, and hours inside the masjid's quiet hours.
        if (!r.queued) return sendJson(res, 400, { error: r.reason ?? 'Could not queue the message.' });
        return sendJson(res, 202, { queued: true, asImage: !!r.asImage });
      }

      // Printable month of prayer times (browser "Save as PDF").
      const printMatch = /^\/api\/timetables\/([\w-]+)\/print$/.exec(pathname);
      if (printMatch && method === 'GET') {
        const tt = store.db.timetables.find((t) => t.id === printMatch[1]);
        if (!tt) return sendJson(res, 404, { error: 'Timetable not found.' });
        if (tt.latitude == null || tt.longitude == null) {
          return sendJson(res, 400, { error: 'Add the masjid location before printing.' });
        }
        const now = localParts(new Date(), tt.timezone || undefined);
        const monthParam = url.searchParams.get('month');
        const ym = monthParam ? /^(\d{4})-(\d{2})$/.exec(monthParam) : null;
        const year = ym ? Number(ym[1]) : now.year;
        const mon = ym ? Number(ym[2]) : now.month;
        // The regex constrains the SHAPE but not the range: `2026-00` rendered December
        // 2025 and `2026-99` a month in 2034, each headed with whatever month it landed on.
        // Reject rather than silently substitute — a printed calendar that is confidently
        // the wrong month is a bad thing to hand a congregation.
        if (ym && (mon < 1 || mon > 12 || year < 1970 || year > 2200)) {
          return sendJson(res, 400, { error: 'That month isn’t valid. Choose a month from 1 to 12.' });
        }
        const html = renderMonthPrintHtml(tt, year, mon);
        res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        res.end(html);
        return;
      }
      // Embed info for the editor: the verified public (tunnel) URL if remote access
      // is on. The LAN URL + snippet are built CLIENT-side from window.location.origin
      // — the server can't know the scheme/port the admin is actually using (e.g. the
      // HTTPS proxy port), and guessing http:// produced a dead link against that TLS
      // port (NS_ERROR_NET_EMPTY_RESPONSE).
      const widgetInfoMatch = /^\/api\/timetables\/([\w-]+)\/widget-info$/.exec(pathname);
      if (widgetInfoMatch && method === 'GET') {
        const tt = store.db.timetables.find((t) => t.id === widgetInfoMatch[1]);
        if (!tt) return sendJson(res, 404, { error: 'Timetable not found.' });
        // Behind the admin's Cloudflare tunnel, the app's public base already includes
        // its path (e.g. https://masjid.org/display); the widget lives under /w/<id>.
        // The platform's /api/fabric/site is AUTHORITATIVE: it only returns a publicUrl
        // when the OS is actually routing this app's path to us (it checks its own
        // ingress table), so we can trust it directly. We no longer hairpin-probe the
        // URL from inside the container — that fetch is unreliable (container egress /
        // DNS / timing) even when real external visitors reach the path fine.
        const site = await siteInfo();
        const publicConfigured = !!site?.enabled && !!site.publicUrl;
        const publicUrl = publicConfigured && tt.widget?.enabled ? `${site!.publicUrl}/w/${tt.id}` : '';
        return sendJson(res, 200, { enabled: !!tt.widget?.enabled, publicUrl, publicConfigured });
      }

      // The Raspberry Pi agents this masjid has seen — pending ones waiting to be adopted,
      // and adopted ones with their liveness. Admin-gated, unlike the agent's own routes.
      if (pathname === '/api/pi/devices' && method === 'GET') {
        store.update((db) => prunePending(db, Date.now()));
        const now = Date.now();
        return sendJson(res, 200, {
          devices: (store.db.piDevices ?? []).map((d) => ({
            id: d.id,
            // No code, ever. Typing the code from the television is the proof that whoever adds a
            // screen can see it; the dashboard printing it beside the box it goes into made that
            // proof worth nothing — anything that reached /pi/enrol could put a code and a name of
            // its choosing in that list, and be adopted by somebody who never looked at a screen.
            adopted: !!d.token,
            hostname: d.hostname,
            ip: d.ip,
            model: d.model,
            agentVersion: d.agentVersion,
            tvId: d.tvId,
            online: deviceOnline(d.id, now),
            lastSeenAt: d.lastSeenAt,
            recentLog: d.recentLog ?? [],
            logAt: d.logAt,
            // Whether this device is already running what this server would give it. The
            // panel needs it to say 'Up to date' instead of offering an update that does
            // nothing — the agent ships from the same commit as the server, so one string
            // describes both.
            upToDate: !!d.agentVersion && d.agentVersion === appVersion(),
            // Whether Update and Terminal can work on this screen at all — see PiDevice.rootLinked.
            // Undefined means the device has never said, which the panel must not read as "no".
            rootLinked: d.rootLinked,
            // The collected journal, ANSI-stripped here rather than in the browser so every
            // consumer gets it readable. Absent until somebody asks for it.
            journal: d.journal ? stripAnsi(d.journal) : undefined,
            journalAt: d.journalAt,
            // The answer to the last console command. ANSI-stripped for the same reason the journal
            // is: plenty of commands colour their output, and a stray "[36m" in a <pre> reads as a
            // fault in the tool rather than in the terminal showing it.
            shellResult: d.shellResult ? { ...d.shellResult, out: stripAnsi(d.shellResult.out) } : undefined,
            networks: d.networks ?? [],
            stats: d.stats,
            statsAt: d.statsAt,
            wifiResult: d.wifiResult,
            // The screen's own account of itself, not what was last asked for — see PiDevice.
            displayOff: d.displayOff,
            displaySchedule: d.displaySchedule,
            rebootSchedule: d.rebootSchedule,
            // What the DEVICE's own boot config says, and whether a change to it is still
            // provisional — see PiDevice.videoMode.
            videoMode: d.videoMode,
            videoModePending: d.videoModePending,
            videoModeResult: d.videoModeResult,
            timezone: d.timezone,
            // The timestamp only. The picture is fetched separately, and this is what tells the
            // panel whether the one it would fetch is the one it just asked for.
            screenshotAt: d.screenshotAt,
            // Whether an install is in flight. The device is the authority on what it is running,
            // so this is only ever a hint that it is busy — the version changing is the real answer.
            updateAskedAt: d.updateAskedAt,
            // How it is attached. Absent until the device has checked in with an agent new enough
            // to report it, so the panel has to treat "unknown" as its own state rather than
            // drawing a broken cable at every screen that has not upgraded yet.
            net: d.net,
          })),
        });
      }

      // Adopt a device by the code showing on its screen, creating the screen it will drive.
      // The code is the proof: whoever types it can see that television.
      if (pathname === '/api/pi/adopt' && method === 'POST') {
        const body = await readBody(req);
        const code = typeof body.code === 'string' ? body.code : '';
        const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
        const pending = findPendingByCode(store.db, code);
        if (!pending) return sendJson(res, 404, { error: 'No screen is showing that code. Check the code on the screen and try again.' });
        if (atCap(res, store.db.tvs)) return;
        let created!: Tv;
        store.update((db) => {
          const d = db.piDevices!.find((x) => x.id === pending.id)!;
          const tv = normTv({ name: name || d.hostname || 'Screen', kind: 'pi', defaultContent: { kind: 'off' } });
          tv.piDeviceId = d.id;
          db.tvs.push(tv);
          d.token = makeDeviceToken();
          d.tvId = tv.id;
          created = tv;
        });
        return sendJson(res, 200, { tv: created });
      }

      /**
       * Adopt the Raspberry Pi at an address, by signing in to its own panel.
       *
       * The other way round — the Pi shows a code and somebody types it here — needs the Pi to
       * have been installed from this server in the first place, which is a command run with a
       * keyboard on the Pi. This is for the screens already on the network: give the address and
       * the screen's own password, and it joins.
       *
       * ## The order of the three steps is the security of the thing
       *
       *   1. **Check the address is on this network.** Not a courtesy — this route makes the
       *      server open a connection to wherever it is told and post a credential there, and
       *      `piLink.ts` explains why the check is on RESOLVED addresses rather than on the name.
       *   2. **Sign in to the Pi with the password the admin gave.** This proves two separate
       *      things at once, and both are needed: that whoever is asking administers that screen,
       *      and that the thing at that address is one of our panels at all. Nothing is created
       *      and nothing is sent until it has succeeded.
       *   3. **Create the screen, then hand it over.** If the handover fails, the row created a
       *      moment earlier is deleted again — otherwise a mistyped address would leave a screen
       *      in this masjid's dashboard that no device will ever claim, holding a live token.
       *
       * The Pi is told THIS server's address as the panel is currently being reached, exactly as
       * the installer bakes in whatever address it was fetched from. Open the panel on the LAN and
       * the screen talks to the LAN; open it through the platform's tunnel and it talks through
       * the tunnel.
       */
      if (pathname === '/api/pi/link' && method === 'POST') {
        const body = await readBody(req, 4_000).catch(() => null);
        if (!body) return sendJson(res, 400, { error: 'That request was too large.' });

        const target = parseLinkAddress(body.address);
        if ('error' in target) return sendJson(res, 400, { error: target.error });
        const password = typeof body.password === 'string' ? body.password : '';
        if (!password) return sendJson(res, 400, { error: 'Enter the password for that screen’s own panel.' });
        const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';

        /**
         * Resolved ONCE, and the address it resolved to is what gets connected to.
         *
         * Checking the name and then handing the name to `fetch` resolves it twice, and nothing
         * makes the two answers agree — which is a rebinding window, and the thing on the other
         * side of it is a device token. See resolveLinkTarget.
         */
        const resolved = await resolveLinkTarget(target);
        if ('error' in resolved) return sendJson(res, resolved.status, { error: resolved.error });

        // The address to give the Pi, worked out from how this panel is being reached. Refused
        // rather than guessed: a screen told a mangled address joins and then never connects.
        // The path as it ARRIVED, prefix and all: originFor keeps the prefix in the address.
        // Inside the dashboard's page that is a port only the admin can use, so the page names the right one.
        const reached = originFor(req, requestPath, '/api/pi/link');
        const origin = body.server === undefined ? reached : sameHostOrigin(body.server, reached);
        if (!origin) {
          return sendJson(res, 400, {
            error: 'Could not work out this server’s address from your request. Open the panel on an address the screen can reach.',
          });
        }

        /**
         * The address the screen will be told to call back on must mean something FROM the screen.
         *
         * `originFor` derives it from the Host header — the address this panel is being viewed on
         * — which is right for every case but one: an admin who runs the server on their own
         * machine and opens it at `http://localhost:7860`. The screen is then handed an address
         * that, from the screen, is the screen. It adopts, polls its own loopback for ever, and
         * the dashboard shows it offline with nothing saying why.
         *
         * Refused only when the SCREEN is somewhere else. A loopback origin adopting a loopback
         * target is a development setup where both halves genuinely are one machine, and that
         * works exactly as it reads.
         */
        if (isLoopbackHost(new URL(origin).hostname) && !isLoopbackHost(new URL(resolved.origin).hostname)) {
          return sendJson(res, 400, {
            error:
              `This panel is open at ${origin}, which from that screen means the screen itself — so it ` +
              `would never reach this server. Open the panel on the address the screen can reach you at, ` +
              `then adopt it again.`,
          });
        }

        if (atCap(res, store.db.tvs)) return;

        // Keyed on the RESOLVED address, not the typed one: `192.168.1.30` and
        // `raspberrypi.local` are two spellings of one screen, and keying on what was typed would
        // let them run side by side — which is the very overlap this exists to stop.
        if (linking.has(resolved.origin)) {
          return sendJson(res, 409, {
            error: 'That screen is already being set up. Give it a moment — it takes a few seconds.',
          });
        }
        linking.add(resolved.origin);

        // Both calls share one deadline. A screen that accepts the connection and then says
        // nothing would otherwise hold this request open for as long as it liked, and an admin is
        // watching a spinner while it does.
        const ctrl = new AbortController();
        const deadline = setTimeout(() => ctrl.abort(), LINK_TIMEOUT_MS);
        try {
          const session = await piPanelSignIn(resolved.origin, resolved.display, password, ctrl.signal);
          if ('error' in session) return sendJson(res, session.status, { error: session.error });

          // Everything is proved. Create the screen and its device, then hand the credentials
          // over — and undo it if that last step does not land.
          let created!: Tv;
          let credentials!: { deviceId: string; deviceSecret: string; token: string };
          store.update((db) => {
            const made = createAdoptedDevice(db, { hostname: name || target.hostname, ip: target.hostname }, Date.now());
            const tv = normTv({ name: name || made.device.hostname || 'Screen', kind: 'pi', defaultContent: { kind: 'off' } });
            tv.piDeviceId = made.device.id;
            made.device.tvId = tv.id;
            db.tvs.push(tv);
            created = tv;
            credentials = { deviceId: made.device.id, deviceSecret: made.deviceSecret, token: made.device.token! };
          });

          const handed = await piPanelHandOver(resolved.origin, session.cookie, { server: origin, ...credentials }, ctrl.signal);
          if ('error' in handed) {
            store.update((db) => removeAdoptedDevice(db, credentials.deviceId));
            return sendJson(res, handed.status, { error: handed.error });
          }

          // The row this screen used to be, if it had one here. Only ever a pending one.
          if (handed.previousDeviceId) store.update((db) => forgetPendingDevice(db, handed.previousDeviceId));
          log.info(`Pi screen "${created.name}" adopted at ${resolved.display}`);
          return sendJson(res, 200, { tv: created });
        } finally {
          clearTimeout(deadline);
          linking.delete(resolved.origin);
        }
      }

      // Forget a device: drop its token so it falls back to pending and shows a fresh code.
      // The screen it drove is left alone — deleting someone's screen is a separate decision.
      // Ask a Pi to do something. It is not sent anywhere — it is left for the device to collect
      // on its next poll, so this returns "asked", never "done".
      const piCmd = /^\/api\/pi\/([\w-]+)\/command$/.exec(pathname);
      if (piCmd && method === 'POST') {
        // Room for a Wi-Fi passphrase now, so the cap is no longer 1KB.
        const body = (await readBody(req, 4_000).catch(() => null)) as
          | { action?: unknown; wifi?: unknown; shell?: unknown; text?: unknown }
          | null;
        if (!isPiCommand(body?.action)) return sendJson(res, 400, { error: 'Unknown action.' });
        const action = body!.action as PiCommandAction;

        // Joining a network is the only command that carries data, so it is the only one that is
        // checked. Checked HERE so somebody typing a password is told immediately what is wrong;
        // the check that actually protects the device is the one root does on it, since this one sits
        // on the far side of a network from the thing running nmcli.
        let wifi: { ssid: string; psk: string } | undefined;
        if (action === 'wifi-join') {
          const parsed = normWifiJoin(body!.wifi);
          if ('error' in parsed) return sendJson(res, 400, { error: parsed.error });
          wifi = parsed;
        }

        // A console command. Shape-checked here so somebody typing gets told immediately; what
        // BOUNDS it is that the device runs it as its own unprivileged user and never through the
        // root spool — see PI_COMMANDS.
        let shell: string | undefined;
        if (action === 'shell') {
          const parsed = normShellCommand(body!.shell);
          if ('error' in parsed) return sendJson(res, 400, { error: parsed.error });
          shell = parsed.cmd;
        }

        // A timezone or a hostname. Checked here so somebody typing one is told at once — but the
        // check that PROTECTS the device is root's on the device, which also requires the zone to
        // exist in /usr/share/zoneinfo. This side of a network cannot know that.
        let text: string | undefined;
        if (action === 'set-timezone' || action === 'set-video-mode') {
          const parsed = action === 'set-timezone' ? normTimezone(body!.text) : normVideoMode(body!.text);
          if ('error' in parsed) return sendJson(res, 400, { error: parsed.error });
          text = parsed.text;
        }

        let queued: ReturnType<typeof queueCommand> = null;
        store.update((db) => {
          queued = queueCommand(db, piCmd[1], action, Date.now(), wifi, shell, undefined, text);
        });
        if (!queued) return sendJson(res, 404, { error: 'No such screen, or it is not set up yet.' });
        // The network NAME is fine in a log — it is broadcast on the air. The passphrase never is,
        // and there is no branch here that could put it in one.
        //
        // Neither is the console command, and that one is a judgement rather than an absolute: it is
        // text an admin typed, and the first thing anybody types into a console on a screen that
        // cannot reach its Wi-Fi is an nmcli line with a passphrase in it. Its LENGTH says as much
        // as the server's own log needs to; the command itself comes back in the answer, where the
        // person who typed it is the one reading.
        log.info(
          `queued "${action}"${wifi ? ` for network "${wifi.ssid}"` : ''}${text ? ` ("${text}")` : ''}${shell ? ` (${shell.length} characters)` : ''} for pi device ${piCmd[1]}`,
        );
        return sendJson(res, 202, { queued: true });
      }

      /**
        * Ask for a terminal on a screen.
        *
        * Mints a session and hands the DEVICE its secret on the next poll; the browser gets only
        * the id, and opens a WebSocket to /api/pi/shell/<id> to watch. See piShell.ts for why it is
        * built inside out and what bounds it.
        */
       const piShellOpen = /^\/api\/pi\/([\w-]+)\/terminal$/.exec(pathname);
       if (piShellOpen && method === 'POST') {
         const body = (await readBody(req, 1_000).catch(() => null)) as { rows?: unknown; cols?: unknown } | null;
         const device = (store.db.piDevices ?? []).find((d) => d.id === piShellOpen[1]);
         if (!device || !device.token) return sendJson(res, 404, { error: 'No such screen, or it is not set up yet.' });
         // rows/cols come back CLAMPED from openShellSession and are passed on as they are. They
         // used to be written here as a literal 24x80 while the browser's measured size was clamped
         // and then discarded, so every session ran 80 columns wide inside a window three times
         // that and wrapped in the middle of the terminal.
         const { id, secret, rows, cols } = openShellSession(device.id, body?.rows, body?.cols);
         let queued: ReturnType<typeof queueCommand> = null;
         store.update((db) => {
           queued = queueCommand(db, device.id, 'shell-session', Date.now(), undefined, undefined, {
             id,
             secret,
             rows,
             cols,
           });
         });
         if (!queued) {
           closeShellSession(id, 'the screen could not be given the session');
           return sendJson(res, 404, { error: 'No such screen, or it is not set up yet.' });
         }
         // The id is safe to hand back; the secret is not, and never leaves for the browser.
         return sendJson(res, 202, { id, claimMs: SHELL_CLAIM_MS });
       }

      /**
       * When this screen should turn its own output off overnight.
       *
       * Stored, not sent: it rides the device's ordinary state poll and the AGENT acts on it from
       * its own clock. So a masjid whose internet drops at 23:00 still gets a dark screen at
       * midnight and a lit one at Fajr — see PiState.displaySchedule.
       */
      const piSchedule = /^\/api\/pi\/([\w-]+)\/display-schedule$/.exec(pathname);
      if (piSchedule && method === 'PUT') {
        const body = (await readBody(req, 1_000).catch(() => null)) as
          | { enabled?: unknown; offAt?: unknown; onAt?: unknown }
          | null;
        if (!body) return sendJson(res, 400, { error: 'Could not read that request.' });
        const offAt = normTimeOfDay(body.offAt);
        const onAt = normTimeOfDay(body.onAt);
        // Refused rather than defaulted: a schedule that silently became 00:00-00:00 would look
        // saved in the panel and turn a masjid's screens off at a time nobody chose.
        if (body.enabled === true && (!offAt || !onAt)) {
          return sendJson(res, 400, { error: 'Give both times as HH:MM, in 24-hour form.' });
        }
        let found = false;
        store.update((db) => {
          const d = (db.piDevices ?? []).find((x) => x.id === piSchedule[1]);
          if (!d) return;
          found = true;
          d.displaySchedule = { enabled: body.enabled === true, offAt, onAt };
        });
        if (!found) return sendJson(res, 404, { error: 'No such screen.' });
        return sendJson(res, 200, { ok: true });
      }

      /**
       * Reboot this screen every night at a fixed time.
       *
       * Same mechanism as the display schedule and for the same reason: carried on the state poll
       * and acted on by the agent from its own clock, so it still happens on the night a masjid's
       * internet is down — which is exactly the night somebody wants a wedged board to recover.
       */
      const piReboot = /^\/api\/pi\/([\w-]+)\/reboot-schedule$/.exec(pathname);
      if (piReboot && method === 'PUT') {
        const body = (await readBody(req, 1_000).catch(() => null)) as { enabled?: unknown; at?: unknown } | null;
        if (!body) return sendJson(res, 400, { error: 'Could not read that request.' });
        const at = normTimeOfDay(body.at);
        if (body.enabled === true && !at) {
          return sendJson(res, 400, { error: 'Give the time as HH:MM, in 24-hour form.' });
        }
        let found = false;
        store.update((db) => {
          const d = (db.piDevices ?? []).find((x) => x.id === piReboot[1]);
          if (!d) return;
          found = true;
          d.rebootSchedule = { enabled: body.enabled === true, at };
        });
        if (!found) return sendJson(res, 404, { error: 'No such screen.' });
        return sendJson(res, 200, { ok: true });
      }

      /**
       * "Somebody is watching this screen."
       *
       * Called repeatedly while a live-preview window is open, and it does one thing: push a
       * deadline a few seconds into the future. The device reads that on its ordinary poll and sends
       * a frame for as long as it holds.
       *
       * A deadline rather than an on/off flag, because there is no reliable "off". A browser tab
       * closed mid-preview sends nothing, and neither does a laptop whose lid was shut or a tunnel
       * that dropped — so a flag would leave a Pi sending half-megabyte frames for ever, and the one
       * thing this must not become is a screen that quietly uploads a picture a second until
       * somebody notices the bandwidth.
       */
      const piPreview = /^\/api\/pi\/([\w-]+)\/preview$/.exec(pathname);
      if (piPreview && method === 'POST') {
        // Read, not written: the deadline is in-memory (see markPreviewWanted), because a store
        // update rewrites db.json whole and this is called once a second.
        const device = (store.db.piDevices ?? []).find((x) => x.id === piPreview[1]);
        if (!device) return sendJson(res, 404, { error: 'No such screen.' });
        markPreviewWanted(device.id, Date.now() + PREVIEW_WINDOW_MS);
        const shotAt = device.screenshotAt;
        // The newest frame's timestamp rides back on the beat. It is what makes the picture live: the
        // panel keys its <img> on this, so a frame is fetched exactly once and nothing is re-fetched
        // while it waits for the next one. Sending it here costs a few bytes on a request that was
        // already happening, and saves the panel re-reading a device row carrying up to 180KB of
        // collected journal once a second to find the same thing out.
        return sendJson(res, 200, { ok: true, forMs: PREVIEW_WINDOW_MS, screenshotAt: shotAt });
      }

      /**
       * The last picture a screen sent of itself.
       *
       * Behind the admin session like everything else under /api — a frame of a masjid's screen is
       * not sensitive the way a shell is, but it is the inside of somebody's building and there is
       * no reason for it to be public. Never cached: the whole point of it is that it is current.
       */
      const piShot = /^\/api\/pi\/([\w-]+)\/screenshot$/.exec(pathname);
      if (piShot && method === 'GET') {
        const png = readScreenshot(piShot[1]);
        if (!png) {
          res.writeHead(404, { ...SECURITY_HEADERS, 'content-type': 'text/plain; charset=utf-8' });
          res.end('No picture yet.');
          return;
        }
        res.writeHead(200, {
          ...SECURITY_HEADERS,
          'content-type': 'image/png',
          'content-length': String(png.length),
          'cache-control': 'no-store',
        });
        res.end(png);
        return;
      }

      const piForget = /^\/api\/pi\/([\w-]+)\/forget$/.exec(pathname);
      if (piForget && method === 'POST') {
        // A screen being handed to somebody else must not still have a live shell on it — nor leave
        // a picture of the inside of the building it used to be in.
        closeShellSessionsFor(piForget[1], 'the screen was forgotten');
        removeScreenshot(piForget[1]);
        store.update((db) => {
          const d = (db.piDevices ?? []).find((x) => x.id === piForget[1]);
          if (d) {
            delete d.token;
            delete d.tvId;
          }
        });
        return sendJson(res, 200, { ok: true });
      }

      // A browser screen's address, for the panel to hand to whoever is setting the TV up.
      // Same authoritative /api/fabric/site source as the widget and the volunteer page: the
      // platform only returns a publicUrl when it is actually routing this app's path, so a
      // remote television gets an HTTPS URL that works and a LAN-only install is told plainly
      // that there isn't one.
      const screenInfoMatch = /^\/api\/tvs\/([\w-]+)\/screen-info$/.exec(pathname);
      if (screenInfoMatch && method === 'GET') {
        const tv = store.db.tvs.find((t) => t.id === screenInfoMatch[1]);
        if (!tv) return sendJson(res, 404, { error: 'Screen not found.' });
        if (tv.kind !== 'web' || !tv.webToken) return sendJson(res, 200, { publicUrl: '', publicConfigured: false, path: '' });
        const site = await siteInfo();
        const publicConfigured = !!site?.enabled && !!site.publicUrl;
        return sendJson(res, 200, {
          path: `/s/${tv.webToken}`,
          publicUrl: publicConfigured ? `${site!.publicUrl}/s/${tv.webToken}` : '',
          publicConfigured,
        });
      }

      // The volunteer page's PUBLIC address behind the tunnel: the app's public base + /volunteer
      // (it now rides the main port). Same authoritative /api/fabric/site source as the widget.
      if (pathname === '/api/volunteer-info' && method === 'GET') {
        const remote = store.db.settings.volunteerRemote;
        const site = remote ? await siteInfo() : null;
        const publicConfigured = !!site?.enabled && !!site.publicUrl;
        const publicUrl = publicConfigured ? `${site!.publicUrl}/volunteer` : '';
        return sendJson(res, 200, { publicUrl, publicConfigured, remote });
      }
      const prevMatch = /^\/api\/preview\/([\w-]+)$/.exec(pathname);
      if (prevMatch && method === 'GET') {
        const tt = store.db.timetables.find((t) => t.id === prevMatch[1]);
        if (!tt) return sendJson(res, 404, { error: 'Timetable not found.' });
        const width = tt.orientation === 'portrait' ? 540 : 960;
        const nowMs = previewInstant(url.searchParams.get('date'), tt.timezone);
        const png = await renderPreviewPng(tt, nowMs, width, tt.backgroundImage || '', tt.logoImage || '');
        res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': 'image/png', 'cache-control': 'no-store' });
        res.end(png);
        return;
      }

      return sendJson(res, 404, { error: 'Not found.' });
    } catch (err) {
      log.error(`${method} ${pathForLog(pathname)}`, err);
      if (!res.headersSent) sendJson(res, 400, { error: 'Something went wrong with that request.' });
    }
  };
}

export type { DB };
