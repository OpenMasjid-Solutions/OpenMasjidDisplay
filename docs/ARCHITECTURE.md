<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Copyright (C) 2026 OpenMasjid-Solutions -->

# Architecture

OpenMasjid Display is a **single container** (`ghcr.io/openmasjid-solutions/openmasjiddisplay`) — one image to
install and update. Inside it run two cooperating parts:

| Part | Role |
|---|---|
| Control plane (Node) | Web UI + JSON API + WebSocket, the timetable renderer, the scheduler, and the orchestrator. It also spawns the ffmpeg processes that encode every stream. |
| MediaMTX | The RTSP server every screen's decoder connects to. Launched and supervised by the control plane (`mediamtxServer.ts`); the binary is copied from the official multi-arch `bluenviron/mediamtx` image at build time, so it's the same build — just bundled. |

Three ports are published to the host: the control panel (`8080` in the container, `7860` by default on the
host), the volunteer page (`8081` → `7861`), and RTSP (`8554`). MediaMTX's control API (`9997`) binds to
loopback only and is never exposed.

## Data model

All state is a single JSON document in the data volume (`/data/db.json`, written `0600` via tmp+rename):

- **Timetable** — a full-screen prayer display: theme/colours, layout, orientation, quality, location,
  calculation method, Asr madhab, timezone, per-prayer Iqamah rules, Jumu'ah times, and the on-screen
  extras (ticker, announcement slideshow, salah hadith, prohibited-time notice, Iqamah countdown,
  Iqamah-change reminder, Adhan offsets and pop-up, Adhan/Iqamah sound, widget opt-in).
- **Source** — a camera or HDMI encoder: stream URL, and a mode (`direct` relay or `normalize` re-encode).
- **Screen (TV)** — a physical display with a stable id, a default content, and an optional manual override.
- **Schedule rule** — a weekly time window that points target screens at some content, with a priority.
- **Settings** — default picture quality, the schedule timezone, the volunteer-page switches, and the
  WhatsApp announcement settings (which group, which timetable, how many days ahead — all off by default). There is
  no server IP to set: the control panel builds each screen's RTSP link from the address it was opened
  with. Theme and wallpaper are per-browser preferences (localStorage), not stored here.
- **QR slides** — which slideshow pictures were drawn from an OpenMasjid Donations appeal, so the server can
  redraw or hide them. Admin-only: never part of the timetable that screens are sent.
- **Credentials** — the admin's scrypt hash and the volunteer PIN hash. The session-cookie HMAC key lives
  beside the document in `session.secret` (`0600`), generated on first run.

- **Parking reports** — what a volunteer submitted from the mobile page about an incorrectly parked car,
  with the photos they attached. Persisted state, and it renders **on screen** (the notice a driver sees),
  so it is part of the model rather than a log.

Uploaded images (backgrounds, logos, announcement slides, volunteer report photos) are files under
`/data/uploads`, referenced from the document by filename and inlined into the rendered SVG as `data:` URIs.
Uploaded Adhan/Iqamah sounds are decoded once on upload and kept as raw audio under `/data/sounds`.

## What each screen shows (content resolution)

Every reconcile, each screen's *effective content* is resolved with this precedence:

1. **Manual override** — a choice from the Screens page or the volunteer page (sticky until they pick again
   / resume).
2. **Schedule** — the highest-priority enabled rule whose weekly window is currently open (windows may wrap
   past midnight).
3. **Default** — the screen's normal content.

## MediaMTX path scheme

The orchestrator programs MediaMTX entirely through its control API (the file watcher is unreliable in
Docker), reconciling desired vs. actual paths:

- A timetable publishes to a runtime path named by its id (`tt_xxxx`) via ffmpeg.
- A **direct** source becomes a proxy path (`src_xxxx`, `sourceOnDemand: true`) — pulled only while watched.
- A **normalize** source is transcoded by us and published to `src_xxxx`.
- Each screen path (`tv_xxxx`) **self-relays** from `rtsp://127.0.0.1:8554/<contentPath>`. Switching a screen
  is one `PATCH` of that path's `source`; the decoder keeps the same URL (and sees a brief reconnect).

Paths the app no longer needs (`tv_*`, `src_*`) are deleted on reconcile. RTSP is forced to **TCP** — set by
`MTX_RTSPTRANSPORTS=tcp` in the Dockerfile's environment, which overrides the bundled `/app/mediamtx.yml`
(MediaMTX's own default config, copied from its image) — for the widest, NAT-friendly decoder compatibility,
so only `8554/tcp` is published.

## Timetable render pipeline

Per active timetable, one pipeline runs (`render/renderer.ts`):

1. Once per second, the current state is built into an **SVG** (`render/svg.ts`) — the liquid-glass `modern`
   design or the flat `simple` one, per the timetable's layout — honouring element toggles, theme/accent,
   and an optional custom background (frosted and inlined as a data: URI by `render/background.ts`).
2. resvg (`@resvg/resvg-js`, bundled native binary, fonts baked into the image) rasterises it to raw RGBA
   **on a worker thread** (`render/renderWorker.ts`, managed by `render/renderPool.ts`). resvg is synchronous
   and CPU-heavy; running it on the main thread once per second starved both ffmpeg's stdin and the
   MediaMTX/HTTP server, so streams took minutes to come online and the panel felt sluggish. The worker keeps
   the event loop free; at most one frame is in flight per pipeline, so a slow box just renders a little less
   often instead of stalling. Control-panel previews share a second worker (so editing never stalls a live
   stream). Only a small **curated set of base fonts** is loaded (`render/fonts.ts`) — loading every per-script
   Noto file made each render parse far more data and could even hang resvg on glyph fallback.
   Without a ticker the frame is rasterised at the screen's **full** resolution by default. The 1280
   cap (`RENDER_CAP`) is now a *fallback*, not the rule: the renderer measures its own cost and only
   drops to the cap on a box that cannot keep up (`RENDER_BUDGET_MS`, 650 ms at the median — a
   one-way, process-wide verdict). Capping unconditionally was what made a high-quality announcement
   poster look soft on a 1080p decoder screen, and measurement showed full resolution costs about
   1.25x, not the 2.25x the pixel count suggests, because parsing and tessellating the SVG dominates.
   When the cap does apply, ffmpeg upscales with a `scale` filter set once at spawn, so changing SVG
   content never respawns ffmpeg.
3. The RGBA frame is piped to **ffmpeg**, which encodes H.264: `libx264 -preset veryfast -tune zerolatency
   -profile baseline`, one keyframe per second, in-band SPS/PPS (`repeat-headers=1`), CBR at the
   timetable's configured bitrate cap, `yuv420p` — then publishes to MediaMTX over RTSP/TCP. There is no
   audio track unless the timetable's *Play at Adhan* / *Play at Iqamah* is on; then the stream carries a
   mono AAC track of silence with that moment's sound mixed in (`render/sound.ts` — the uploaded clip for
   that slot, or the built-in single long beep).
   Output is **8 fps** normally (`STATIC_FPS` — a still frame needs no more, and the 15 it used to be
   was a plausible ratio nobody had measured); **with a scrolling ticker it is 20 fps**
   (`TICKER_FPS`) and the pipeline repeats the last
   render in real time so ffmpeg receives genuinely evenly-paced CFR frames (a once-a-second burst made
   hardware decoders play "move, stop, move").

The scrolling ticker is **not** in the SVG: the SVG paints only the band, and ffmpeg animates the text with
`drawtext` at the output frame rate. When the red Iqāmah-change reminder shares that band, `drawtext` — which
has no clip region — would slide over it, so the band's right-hand slice is cropped out, the text is drawn on
that slice, and the result is overlaid back (`timetableVfReserved`, a `-filter_complex` graph). Anything that
is baked into the ffmpeg arguments (ticker text, colour, speed, the reserved lane, dimensions, bitrate)
respawns ffmpeg when it changes; everything else is just new SVG content.

Because the frame is mostly static, encoding is cheap (duplicated frames cost almost nothing), which is what
keeps it viable on a Raspberry Pi. Pipelines self-heal: if ffmpeg exits, it is respawned with backoff.

**Encoder choice** (`render/encoder.ts`) is decided once per process. libx264 is the default and the only
option an App Store install has. `VIDEO_ENCODER=qsv|auto` selects Intel Quick Sync (`h264_qsv`) *if* the
ffmpeg build carries the encoder **and** a DRM render node exists — otherwise it logs the reason and falls
back, so a wrong setting is never a dark screen. QSV needs `/dev/dri` in the container, and the platform's
compose risk-check treats any `devices:` entry as blocking, so it is reachable only from a standalone
`docker compose up`. The x264 argument list is asserted byte-for-byte in the tests: it was tuned against
real decoder behaviour (baseline profile, in-band SPS/PPS, no B-frames, CBR HRD) and drift shows up as a TV
that won't play the stream.

Per-timetable touches the renderer honours: an optional uploaded **masjid logo** (`render/background.ts`,
inlined like the background), an optional **seconds** clock, a live **sun/moon with rays** that lights the
glass panels, **custom label overrides** (rename a prayer/masjid/footer), and per-day Iqamah times from
either a whole-year **CSV** (`iqamahCsv.ts`, keyed by `MM-DD`) or a **from-this-date schedule**
(`iqamahSchedule.ts`), overriding the rules on matching dates.

## Freshness: a frozen screen must not look healthy

A screen showing yesterday's Iqamah times with a stopped clock is worse than a dark one, because nobody
notices. Two independent faults are treated the same way:

- **Frozen** — the published frame is older than `STALE_AFTER_MS` (30 s, i.e. ~30 missed renders).
- **Clock** — the host clock reads earlier than `CLOCK_FLOOR_MS`, a floor moved forward at each release. The
  renderer is producing a perfect frame every second; every prayer time on it is simply wrong.

Either way the published frame is dimmed and given a red bar along the bottom (plain pixel arithmetic on the
RGBA buffer — the renderer is the thing that has failed, so nothing here may depend on it), the status feed
reports `contentStale` with the reason, the panel and the volunteer page badge it, and the Fabric alert says
which fault it is and what to do about it.

## Click-to-edit live editor

The studio preview is a server-rendered PNG. To let the user rename text by clicking it, a render can also
collect **hotspots**: when `renderDisplaySvg` is given a `sink`, each editable `text()` records its label id
and bounding box as fractions of the canvas (`POST /api/preview-meta` → `renderPool.meta`, which builds the
SVG only — no rasterization). The editor overlays a transparent button per hotspot and an inline `<input>`
on click; committing writes `masjidName` / `footerNote` / `labels[<key>]` back to the form. Hotspot collection
costs the video pipeline nothing (it never passes a sink).

## Reconcile loop

`store.update()` (any data change) and a 15-second timer both trigger `orchestrator.reconcile()`, which:

1. resolves effective content for every screen,
2. starts/stops timetable + transcode pipelines to match what's referenced,
3. adds/patches/deletes MediaMTX paths to match,
4. samples each screen path's live state and pushes a status update over WebSocket.

Reconciles are coalesced so overlapping triggers collapse into one trailing run.

## The Iqāmah-change announcement poster

A masjid announces a change twice: on the screens, and in the WhatsApp group. The screens are the red
bottom band; `render/announce.ts` is the second one — a 4:5 PNG the admin downloads from the Salah-times
tab (`GET /api/timetables/:id/iqamah-change.png`) carrying the masjid name, logo, the whole timetable for
the change date, and the changed rows marked with the time each is replacing.

Two things keep it honest. The detection is `nextIqamahChange` in `svg.ts` — the *same* function the
on-screen band formats its sentence from, so the poster and the wall cannot announce different things. The
times come from `buildModel`, evaluated on the change date and the day before it, so "what will Asr be" has
exactly one implementation. It renders on the preview worker like every other raster, because a synchronous
resvg call on the main thread would stutter every live screen the moment someone pressed the button.

## Public web widget

Any timetable can opt in (`widget.enabled`) to an embeddable prayer-times card served **unauthenticated** at
`/w/<id>` (HTML) and `/w/<id>.json` (data). It is the only public surface in the app, so it is deliberately
narrow: off by default, 404 (not 403) when off so an id isn't probeable, rate-limited per client
(`RequestLimiter`, keyed on the forwarded client address so tunnel visitors don't share one bucket), and it
sets its own `frame-ancestors *` because being framed by a masjid's website is the entire point. The page is
self-contained (inline CSS/JS, logo embedded as a data URI) and re-fetches its own JSON so the countdown
stays live. `print.ts` builds the printable month calendar from the same model.

## Volunteer page

A bone-simple mobile page, gated by a hashed 4–8-digit PIN and a **separate** short-lived cookie with its own
token audience (`aud: 'vol'`), so a volunteer token can never be replayed as an admin one. It serves the
*same* SPA bundle but injects `window.__OMD_VOLUNTEER__=true` (and the base path it is served under) into the
HTML, so the app boots into `VolunteerApp` instead of the admin dashboard. It exposes only
`/api/volunteer/{session,login,logout,tvs,tvs/:id/set,tvs/:id/resume}` plus the incorrect-parking report
routes (`reports`, and `reports/:id/image[/:n]`, which serve a volunteer's uploaded photo back with
`nosniff` and a sandboxing CSP) — never an admin endpoint — and stays inert (403) until an admin enables it
and sets a PIN.

It is reachable two ways, from **one** handler instance (so both share a single PIN rate-limiter):

- on its own port (`VOLUNTEER_PORT`, container 8081 → host 7861), for a clean LAN URL that can be firewalled
  separately; and
- on the **main** port under `/volunteer`, so it rides the OpenMasjidOS tunnel with no platform change. That
  mount is gated by the `volunteerRemote` setting — turn it off and the path 404s, leaving the LAN port only.

## OpenMasjidOS Fabric (optional)

The **OpenMasjidOS Fabric** is the platform↔app appearance + SSO layer. When installed through
OpenMasjidOS the platform injects `OPENMASJID_BASE_URL`, `OPENMASJID_APP_ID`, and — for `sso: true` apps
(this one) — a per-app `OPENMASJID_APP_SECRET`. Everything here is additive: with those unset the app
behaves exactly as a standalone install. Full contract in [`FABRIC.md`](FABRIC.md).

- **Appearance inheritance** — on open, the dashboard appends a `#omos=<base64url json>` fragment
  (theme, wallpaper, custom wallpaper image). `prefs.ts` applies + persists it and clears the hash (no
  network needed). While "Match OpenMasjidOS" is on, it also polls our own `GET /api/appearance`
  (~45 s and on focus, and before sign-in), which the server reads from the platform, so live dashboard theme/wallpaper changes follow.
- **Single sign-on (identity-bound)** — the platform's `omos_session` cookie reaches us (same host,
  different port = same-site). The backend validates it **server-to-server** against
  `GET <base>/api/auth/session` (`fabric.ts`; positive results cached ~45 s, and outbound probes capped at
  10/s so an anonymous caller can't turn this app into a flood generator), **presenting our per-app secret
  in the `X-OpenMasjid-App-Secret` header** — the platform fails closed without it, so the shared cookie
  can't let another installed app validate as us. On success it mints a local session, so every other
  endpoint and the WebSocket stay a simple synchronous cookie check. It never trusts a browser-supplied
  identity, and falls back to the app's own password whenever the base URL/secret is unset, the cookie is
  absent, or the platform is unreachable.
- **Notifications** (`notifications: true`) — the app relays alerts to the masjid's configured webhook via
  `POST <base>/api/fabric/notify` (`fabric.ts` `notify()`), authenticated with the per-app secret. The app
  never sees the webhook URL (the platform owns the destination — no SSRF from the app). It **fails soft**:
  no platform / not enabled → `delivered:false` and the app carries on. Used by the screen monitor below.
- **Public URL** (`domain: true`) — `GET <base>/api/fabric/site` tells the app its public address behind the
  admin's Cloudflare tunnel, so the widget embed code and the volunteer link can point at it instead of a
  LAN address. Authoritative (the platform only answers when it is actually routing this app's path) and
  fails soft to the LAN link.
- **Admin commands** (`commands:`) — one of **two** kinds of inbound Fabric route, and the only one that
  can **write**. OpenMasjidOS calls
  `POST /fabric/commands/run` (`fabricCommands.ts`) when an admin picks one of this app's commands from a
  WhatsApp menu, presenting *our own* app secret plus `X-OpenMasjid-Caller-App: omos:platform`; both are
  required, and a request carrying any `x-forwarded-*` is refused, because a genuine platform call is
  direct and LAN-only. `iqamahWizard.ts` holds the conversation behind it — a follow-up token per sender,
  drafts that expire, and nothing written to the timetable until the admin sends `save`. `slideCommands.ts`
  lists, adds and removes the pictures of a timetable's announcement slideshow; an added picture is redrawn
  as a plain PNG by ffmpeg before it is stored.
- **WhatsApp** (`whatsapp: true`) — the app posts the Iqāmah-change notice to a group the admin approved,
  via `GET/POST <base>/api/fabric/whatsapp` and `GET .../groups` (`fabric.ts`). The **platform owns the
  sending**: one queue shared by every installed app. The app never learns the gateway address, its key,
  or which number is linked, and a post returns `202 {queued:true}` with an `id` — accepted for later
  delivery, never a delivery receipt. On OpenMasjidOS 0.51.1+ the app asks `GET .../status/<id>` what
  became of it (`queued`/`sent`/`failed`/`expired`; even `sent` only means handed to WhatsApp), for up
  to 7 days, because the platform holds messages while the WhatsApp link is down. **Pacing is this
  app's job**: 0.51.1 removed the platform's quiet hours, caps and cooldowns, and ban risk attaches to
  the masjid's number, so `whatsappAnnounce.ts` keeps it structural — one approved group, one message
  per change, one post in flight. It decides *whether* and *what*: it re-checks the lead-time window every
  minute (so a change added on the day still goes out), announces each change exactly once by reading
  the dedupe key back out of the persisted `whatsappLog`, and gives up after 5 failures, 30 minutes
  apart. It posts the
  **poster PNG** when the platform advertises `media` (checked *before* rendering, which is not free on
  a Pi) with a short caption naming what moved; every media failure falls back to the **full** text
  notice, never the caption alone. Both are built from the poster's own `PosterModel`, and the renderer
  is handed that model rather than re-detecting — its own rule skips a change taking effect today.

## Screen offline/online alerts

No probe or extra config — we reuse what the system already knows: whether a screen is **pulling its RTSP
stream**. Each screen's `tv_<id>` path is on-demand, so MediaMTX reports `readers ≥ 1` exactly when a decoder
is connected and showing the stream (`orchestrator.ts` sets `TvStatus.streamReady` from that). When a screen
stops pulling for more than ~90s (debounced so brief content switches / power-cycles don't flap), the
orchestrator relays an **offline** alert through the Fabric, and a **back-online** one when it resumes. A
screen that is *lit up but stale* raises the same alert, worded for that fault — wrong times on the wall are
worse than a blank screen. A screen that flaps gets at most one *down* alert per 30 minutes
(`ALERT_MIN_GAP_MS`) — delayed, never dropped — and every down alert still gets its matching back-online
one. Screens intentionally set to **Off** are not monitored. The panel shows the badge
from the same signal. Alerts never affect streaming.

## Browser screens (beta)

A screen may be `kind: 'web'` instead of `'rtsp'` — a browser opening `/s/<token>` rather than a
decoder pulling `rtsp://…/tv_xxxx`. The saving is the whole point: an RTSP screen costs a resvg raster
and an ffmpeg encode every second forever (~1.5 Mbit/s), while a browser screen is sent ~1 KB of JSON
and renders locally.

- **One renderer.** `render/svg.ts` is a pure string builder — no `fs`, no `Buffer`, and it never reads
  the clock (`now` is always a parameter) — so the *same file* bundles into `web/src/screen.tsx` and
  returns byte-identical SVG. `webScreen.test.ts` asserts that purity, because an `fs` import added
  there would blank every browser screen and no server test would notice.
- **The token is the access control.** A television cannot sign in, so `/s/<token>` is unauthenticated
  and `Tv.webToken` is 16 random bytes (`store.screenToken`, not `rid()`). An unknown token is a 404,
  never a 403. Assets are served under the same token.
- **Tunnel-aware.** The route accepts the platform's `/<basePath>/s/<token>` form and `serveScreenPage`
  rewrites the bundle's asset URLs under that prefix, exactly as the volunteer page does — which is
  what makes a remote TV work over HTTPS with nothing configured.
- **Not in the video path.** `orchestrator.ts` skips MediaMTX paths for web screens, and a timetable
  shown *only* on web screens is not counted as active — so no ffmpeg pipeline and no render loop start
  for it at all.
- **Liveness is a heartbeat**, since there is no RTSP reader count: the page POSTs `/s/<token>/seen` and
  `webScreenOnline()` fills the same `streamReady` field, so the panel badge and the offline alert are
  unchanged.
- **Four things live outside the SVG** and are handled in `screen.tsx`: the announcement slideshow phase
  (`activeAnnouncementImage`, reused), the ticker's *motion* (ffmpeg's `drawtext` in the video path, CSS
  here, with the lane geometry from the shared `bottomBandSplit`), the stale mark (pixel arithmetic in
  the video path, DOM here), and *deciding* it is stale — which for a browser means losing contact with
  the server or disagreeing with its clock.

## Raspberry Pi screens (beta)

A screen may be `kind: 'pi'`: a device rather than a page. The agent lives in `server/src/pi/` and
is bundled by `npm run build:agent` (esbuild → one file, `@resvg/resvg-js` external) into
`server/assets/pi/agent.js`, served at `/pi/agent.js`. It ships to the Pi over `curl | sh`.

The single field this whole feature exists for is `PiState.stream`: the camera's **own** address,
handed to the device so it opens the stream itself. A browser screen has to be fed video *through*
the server, which with the server in the cloud means the picture crosses the internet twice and
arrives as a slideshow (measured: about a frame every couple of minutes). The Pi is on the camera's
network, so the server carries none of it — which is what makes a cloud-hosted display server
possible at all.

- **The device polls outward, always.** It is behind the masjid's NAT on a DHCP address and the
  server may be off-site, so an inbound connection was never an option. Enrolment is therefore
  unauthenticated *and* bounded: rate-limited, capped in number, and it can only create a PENDING
  row.
- **The id is not a credential.** The agent mints a `deviceSecret` at install; the server keeps a
  SHA-256 of it and compares in constant time. An id that exists but cannot be proved is enrolled
  as a NEW pending row rather than refused — refusing would confirm the id is real, and leaves the
  genuine device's row untouched either way. The token is returned only to a device that proved
  itself.
- **Same renderer, again.** `drawFrame` calls `renderDisplaySvg` with the same options the still
  preview uses — notably **not** `tickerBandOnly`, which exists for pipelines where something else
  composites the moving text (ffmpeg for video, CSS for a browser screen). There is no compositor
  here, so the renderer draws the ticker itself.
- **Images must be `data:` URIs**, because resvg embeds those and deliberately fetches nothing. A
  browser screen lets the browser load the URLs; the agent fetches and caches to
  `/var/lib/openmasjid-screen/cache`. The state's asset and font paths are root-relative, so the
  agent resolves them against its configured server — and **only** if root-relative, since a state
  that could name an arbitrary host would be a way to make a credentialed device talk to one.
- **Fonts travel with the state** (`PiState.fonts`, served by basename from the same curated list
  `fontOptions()` chose). resvg picks one font per run and does not fall back per glyph, so a
  device drawing with the distro's fonts renders Arabic as tofu.
- **The frame rate is measured, not assumed** (`pi/cadence.ts`). A 1080p raster measured ~110 ms on
  a desktop; a Cortex-A53 is far slower. The agent holds the *duty cycle* constant instead of the
  frame rate, so there is headroom left for ffmpeg — and it follows the timetable's quality setting
  when that changes underneath it.
- **Cameras keep the server's posture**: array-form `spawn`, `-protocol_whitelist` of stream
  protocols only, output to `-f fbdev` (a decoded 1080p frame is 8 MB — 200 MB/s through a pipe is
  not happening on a Pi 3). `video.test.ts` reads `renderer.ts` and asserts the two protocol lists
  are literally equal.
- **Exactly one of the camera and the timetable may run**, because they are the same pixels; the
  draw loop yields while ffmpeg owns the framebuffer.
- **Not in the video path.** `orchestrator.ts` excludes `kind: 'pi'` at four sites — and unlike a
  web screen it also skips the *source* pull, since the device opens the camera itself.
- **Updates are a separate root unit**, never the agent: it cannot write `/opt`. A process that can
  rewrite its own code is a much larger thing to trust. The updater keeps the previous build and
  restores it if the new one does not stay up.
- **Anything the agent cannot do itself goes through a PRIVILEGED SPOOL, and that spool names verbs.**
  The unprivileged agent writes a file whose *name* is a verb into `/var/lib/openmasjid-screen/control`;
  a root systemd `.path` unit notices it and `control.sh` dispatches on a **closed set**, reading the
  verb through `head -c 32 | tr -dc 'a-z-'` so nothing arriving over the network can widen it. That is
  how the dashboard reboots a screen, sets its timezone, forces a video mode, joins Wi-Fi, blanks the
  television, installs system updates, and opens a terminal.
  - **No verb carries a command string.** The one payload-bearing verb (`shell-session`) carries a
    session id, a one-time secret and a terminal size; the one-shot console *does* carry a command
    string and is therefore deliberately **not** a root verb — its bound is the account it runs as.
  - **Root never adopts the agent's inode.** `$STATEDIR` belongs to the agent, so it can replace any
    name there with a symlink — and `rename(2)` dereferences neither end while `chown`/`chmod` do. Root
    therefore reads the fields out, deletes the file, and writes a fresh one under `$PREFIX`
    (`handover()` is the same rule in the outbound direction).
  - **The terminal is root, and dials OUT.** Nothing listens on a Pi. The panel mints the session, the
    device is offered it once on its own state poll, and the address it connects to comes from
    `trust.env` — root-owned, and the one file the agent cannot write — never from the agent's own
    `config.json`, which it can.

### Standalone: the same device with no server behind it

A Pi can run with nothing else: its own store, its own control panel, its own updates.
`runStandalone()` (`pi/index.ts`) replaces the poll loop; `createPiPanel()` (`pi/panel.ts`) serves
the panel on port 80. The design and its decision record are in
[PI_STANDALONE_DESIGN.md](PI_STANDALONE_DESIGN.md); what matters here is which things are **shared
rather than re-implemented**, because every one of them is a divergence that cannot happen:

- **One installer, one agent, one panel bundle.** `pi.sh` is a bootstrap that resolves a release,
  verifies it against the published `SHA256SUMS`, and hands over to the *same* `install.sh` a
  display server serves. The branch is the `@@SERVER@@` placeholder: a server substitutes it, and
  its **survival** is what tells the installer nobody did. (The bundle therefore ships with it
  intact, and `release-bundle.yml` greps for it before attaching the bundle to a release. Two other
  placeholders have no server to fill them either, so the bundle's `MANIFEST` carries the renderer
  and agent versions and the installer reads them back — found when a real install reached
  `npm ERR! Invalid tag name "@@RESVG@@"`.)
- **The state is built, not fetched.** `localState()` produces the same `PiStateWire` the server
  would have sent: the stream resolved from the source row, assets inlined as `data:` URIs, fonts
  from the same `fontOptions()` the server renders with. The draw loop below it is unchanged, so a
  standalone screen and a managed one cannot draw differently.
- **The panel is the server's panel.** Same bundle, same routes; `createVolunteerApi` is *mounted*
  rather than reimplemented, and `statePayload()` was lifted out of `api.ts` so both serve the
  same `/api/state`. What differs is served as data: `capabilitiesFor(host)` puts `PI_CAPABILITIES`
  on `/api/session` and the panel hides what a Pi has no business showing — WhatsApp, SSO,
  notifications, the widget, remote access, fleet screens — instead of forking a page.
- **First-run is a claim, and the claim is atomic.** The television shows a setup code
  (`pi/claim.ts`: 8 digits from `crypto.randomInt`, compared length-first then
  `timingSafeEqual`), and the decision to accept it happens **inside** `store.update` — a check
  before the write let two concurrent requests both become admin, which a test now pins.
- **Updates reuse the root timer.** `openmasjid-screen-update.timer` is unchanged; `update.sh`
  gains a second source. With no `SERVER` it resolves a release for the `CHANNEL` recorded in
  `trust.env` (root-owned, the one file the agent cannot write), verifies the bundle against
  `SHA256SUMS`, and installs the agent and the panel **together** — a panel whose JavaScript
  expects an API the agent does not serve is the failure that splitting them would produce. The
  existing restart-and-rollback block then covers both. Every other outcome is a refusal that
  changes nothing: a masjid's prayer times must not go dark because GitHub was unreachable.
  `assets/pi/update.test.sh` runs the whole chain against a fake release with a stub `systemctl`
  and no network, and is a CI step.
- **Nothing inbound is opened.** The panel listens on the LAN only. There is no tunnel, no
  platform ingress and no Fabric route on a standalone Pi — the capability flags that would expose
  them are false, and there is no OpenMasjidOS to proxy anything.
- **The clock is its own.** A managed Pi takes the time from the server. A standalone one has
  nothing to ask, so `clockSuspect()` (lifted to `clockFloor.ts` so a device that only draws need
  not import the encoder) is the whole guard: below the build's own date it refuses to show prayer
  times and says so on the television, rather than showing times that are confidently wrong.

See [PI_STANDALONE.md](PI_STANDALONE.md) for setting up a screen that runs on its own, and
[PI_SCREENS.md](PI_SCREENS.md) for one managed by a server.

## Release channels

`main` and `dev` publish different images, and the branch decides which: `dev` publishes
`:X.Y.Z-dev.N` + `:dev`, `main` publishes `:X.Y.Z` + `:latest`, and `docker-compose.yml` on `main` is
additionally pinned by `@sha256`. A **`v*` tag publishes nothing** — deliberately: these builds are not
reproducible (BuildKit stamps `created` into the image config), so a tag build would republish `:X.Y.Z`
under a *new* digest and invalidate the very pin the release just made. `verify-release-tag.yml` runs on
the tag instead, and only compares what is pinned against what the registry serves. The version string is load-bearing — OpenMasjidOS detects an update by
comparing the catalog's version with the installed one — so CI refuses to publish a dev build without a
`-dev.N` suffix or a stable build with one. See [`../CLAUDE.md`](../CLAUDE.md) § *Branching policy*.

## Security & least privilege

- No `privileged`, host namespaces (`network/pid/ipc/userns/cgroup/uts: host`), `cap_add`, `devices`,
  `device_cgroup_rules`, `security_opt: unconfined`, `group_add`, Docker socket, sensitive mounts, or
  `extends:`/`include:` — passes the OpenMasjidOS compose risk-check at both catalog build and install
  (tightened in platform v0.19.2).
- Single-admin auth via a signed, HTTP-only, **audience-bound** session cookie; scrypt hashing and
  constant-time comparison. The `Secure` variants carry their own cookie names, because the app is published
  on both a TLS-proxied and a plain-HTTP port of the same host and a shared name would let the HTTPS cookie
  permanently block the HTTP fallback.
- OpenMasjidOS SSO (when present) is verified server-to-server and only ever trusts the cookie actually on
  the request; it augments, never replaces, a local password saved before. On an
  OpenMasjidOS install `/api/setup` never accepts an anonymous first password (403 while the platform is up,
  503 while it is down) — otherwise it would stay permanently open, since under SSO none is ever set.
- Source URLs are **scheme-allowlisted** (`validate.ts`) and ffmpeg is always invoked with an argument
  array and a `-protocol_whitelist` of stream protocols only — never a string-interpolated command — so a
  crafted camera URL can neither inject arguments nor reach `file:`/`http:`.
- Uploaded images are validated by magic bytes, stored under a sanitised basename, and served with
  `nosniff` and a sandbox CSP (an uploaded SVG is active content).
- The platform injects no masjid profile; everything masjid-specific is collected by the app and stored in
  its own volume.

Known-open items, with the reasoning for each, are in [`audit/ACTION_REQUIRED.md`](audit/ACTION_REQUIRED.md).
