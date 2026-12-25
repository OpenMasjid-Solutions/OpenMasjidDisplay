// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/**
 * httpio.ts — the request/response plumbing shared by the admin API (api.ts) and the
 * volunteer API (volunteerApi.ts).
 *
 * Both had their own byte-identical copy of the body reader and their own idea of which
 * response headers to set, which is how the volunteer half ended up serving HTML and JSON
 * with no baseline headers at all while the admin half had them. One copy means one
 * behaviour, and a fix lands on both entry points at once.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';

/**
 * Baseline security headers for the control panel, the volunteer page, and their APIs.
 *
 * The app already does this properly where it thought about it — uploaded files get
 * `nosniff` + a sandbox CSP, and the public widget deliberately sets `frame-ancestors *`
 * because it is MEANT to be embedded. Impact is modest (SameSite=Lax means a cross-site
 * frame carries no session cookie, so clickjacking can't reach an authenticated panel) but
 * there is no reason to leave it off.
 *
 * `frame-ancestors 'self'` only — deliberately NOT applied to the public widget, which
 * exists to be framed by a masjid's own website and sets its own headers.
 */
export const SECURITY_HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'content-security-policy': "frame-ancestors 'self'",
};

/**
 * Headers for serving a file somebody UPLOADED, as opposed to one we shipped.
 *
 * An uploaded image may be an SVG, and an SVG is a script container: served with its real
 * type and opened directly, it runs in this app's origin. The uploader is an admin, so this
 * is admin-to-admin rather than a way in — but the project already treats stored SVG as
 * active content (the Fabric logo route refuses it outright for the same reason), and the
 * cost of being consistent is one header.
 *
 * It is a CONSTANT because the alternative was four copies and three of them were missing.
 * The announcement-thumbnail route had the sandbox and the comment explaining why; the Pi
 * agent's asset route, the browser screen's asset route and a standalone Pi's own preview all
 * served the same bytes without it. A fifth caller should not have to notice.
 *
 * `default-src 'none'` costs a raster nothing — these responses ARE the image, they load no
 * subresources. `sandbox` is what stops script in an SVG; `img-src`/`media-src`/`style-src`
 * keep an SVG that legitimately references `data:` pixels or inline CSS rendering.
 * Deliberately no `frame-ancestors`: the panel shows these in an <img>, not a frame.
 */
export const UPLOAD_HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'content-security-policy':
    "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; sandbox",
};

const beforeSuccess = new WeakMap<ServerResponse, () => string | null>();

/**
 * Make this response's "it worked" conditional on the change having reached the disk.
 *
 * The store changes memory at once and writes a moment later, so with a full or read-only disk
 * every save was answered 200 and then lost at the next restart, with only a log line to say so.
 * `flush` writes now and returns what went wrong, or null. Set once per request, where the routes
 * that change things begin, so no single route can forget it.
 */
export function confirmSaved(res: ServerResponse, flush: () => string | null): void {
  beforeSuccess.set(res, flush);
}

/** The answer to actually send: the one given, or 507 if it says "it worked" and nothing was saved. */
export function checkSaved(res: ServerResponse, status: number, obj: unknown): { status: number; obj: unknown } {
  const unsaved = status < 300 ? beforeSuccess.get(res)?.() : null;
  return unsaved ? { status: 507, obj: { error: unsaved } } : { status, obj };
}

export function sendJson(res: ServerResponse, code: number, answer: unknown): void {
  const { status, obj } = checkSaved(res, code, answer);
  const body = JSON.stringify(obj);
  res.writeHead(status, { ...SECURITY_HEADERS, 'content-type': 'application/json; charset=utf-8' });
  res.end(body);
}

/**
 * A built page (`index.html`, `screen.html`), pointed at the path it is being served under.
 *
 * Behind the OpenMasjidOS tunnel this app lives at `/<basePath>/…` on a hostname whose root
 * belongs to the dashboard, so an absolute `/assets/…` fetched from there reaches the dashboard,
 * not us. The page's own asset URLs are repointed under the prefix, and `window.__OMD_BASE__`
 * hands the bundle the same prefix for its API calls, its sockets and the asset URLs Vite builds
 * at runtime (`renderBuiltUrl` in web/vite.config.ts). The script runs before the bundle, which
 * is a deferred module. At the root `base` is '' and nothing moves.
 *
 * `base` is checked again here so nothing but a plain path segment can ever reach the page.
 * `boot` is extra script the caller owns (the volunteer page's flag), never request data.
 */
export function pageUnderBase(html: string, base: string, boot = ''): string {
  const b = /^\/[a-z0-9-]{1,80}$/.test(base) ? base : '';
  const page = b ? html.replace(/="\/assets\//g, `="${b}/assets/`) : html;
  const script = `<script>${boot}window.__OMD_BASE__=${JSON.stringify(b)};</script>`;
  return page.includes('</head>') ? page.replace('</head>', `${script}</head>`) : script + page;
}

/**
 * Read a JSON request body, capped at `maxBytes`.
 *
 * The chunks are buffered and decoded ONCE at the end rather than appended as strings as
 * they arrive. `chunk.toString()` decodes each chunk independently, so a multi-byte UTF-8
 * sequence straddling a chunk boundary is decoded as two invalid halves and becomes U+FFFD
 * in both — silent, permanent corruption of exactly one character. Node's default read
 * buffer is 64 KB, and a timetable body carrying Arabic hadith text, Urdu labels or an
 * Arabic masjid name goes well past that, so this was reachable with ordinary content and
 * would have been blamed on the font. Buffering keeps the sequence intact across the seam.
 *
 * The size cap is applied to BYTES as they arrive (not to the decoded string), so it still
 * bounds memory before anything is decoded.
 */
/** Thrown when a body exceeds its cap. Carries a CODE, so a caller can answer 413 without
 *  string-matching a message — the same brittleness the camera-error handling already refuses. */
export const BODY_TOO_LARGE = 'BODY_TOO_LARGE';

export function readJsonBody(req: IncomingMessage, maxBytes: number): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let over = false;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > maxBytes) {
        // Reject once, then keep DISCARDING rather than destroying the request.
        //
        // It used to call req.destroy() here, and that made the failure invisible to both ends: the
        // socket went away, so no 413 could be written, and the caller's `.catch(() => null)` then
        // answered 200 as though the body had been accepted. A device sending a slightly-too-large
        // check-in was told everything was fine, forever. Memory is still bounded because nothing
        // more is retained — which is what the cap was actually for.
        if (!over) {
          over = true;
          chunks.length = 0;
          reject(Object.assign(new Error('body too large'), { code: BODY_TOO_LARGE }));
        }
        return;
      }
      if (!over) chunks.push(c);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? (JSON.parse(text) as Record<string, unknown>) : {});
      } catch {
        reject(new Error('invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

/**
 * Did the browser itself say this request came from another SITE?
 *
 * `SameSite=Lax` cookies do not stop it: every other app on the same OpenMasjidOS box is the same
 * "site" on a different port, so a page there could post to this panel with the admin's cookie —
 * repoint cameras, send the WhatsApp announcement again and again — or open the live-state socket
 * and read it. Browsers label every request with `Sec-Fetch-Site`; only `same-origin` (this app's own
 * pages) and `none` (typed or bookmarked) are ours. A request without the header is not from a
 * browser — the platform, a device, a script — and is left to its own authentication.
 */
export function fromAnotherSite(req: IncomingMessage): boolean {
  const site = req.headers['sec-fetch-site'];
  return site === 'same-site' || site === 'cross-site';
}

/**
 * A request path fit for the log: a screen's or a device's token cut out of it.
 *
 * `/s/<token>/…` and `/pi/<token>/…` carry the credential IN the path, so the catch-all error line
 * — `POST /pi/<token>/seen` — wrote it to the log, and the journal is uploaded and shown in a page.
 * One fault on a polling route would have logged every screen's token on every poll.
 */
export function pathForLog(pathname: string): string {
  return pathname.replace(/\/(s|pi)\/[A-Za-z0-9_-]{16,64}(?=\/|$)/, '/$1/<token>');
}
