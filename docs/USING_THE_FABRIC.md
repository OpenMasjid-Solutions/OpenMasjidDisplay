<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Copyright (C) 2026 OpenMasjid-Solutions -->

# How to use the OpenMasjidOS Fabric (Display)

The **Fabric** is the platform↔app integration layer. Everything is **optional + backwards-
compatible**: without the platform, Display runs fully standalone (own login + appearance). The
canonical spec is OpenMasjidAPPS `docs/BUILDING_AN_APP.md` §7.

**Wire identifiers (never rename):** env `OPENMASJID_BASE_URL`, `OPENMASJID_APP_ID`,
`OPENMASJID_APP_SECRET`; header `X-OpenMasjid-App-Secret`; cookie `omos_session`.
**Golden rule:** read those env vars **every process start**; never persist them (or anything fetched
from the Fabric) to the data volume — the platform changes them across restarts/migrations. One
exception, on purpose: a donation QR slide keeps the appeal it was drawn from (§10), so an outage does not
take it off a wall.

## What Display uses today

```yaml
# manifest.yaml
sso: true            # sign in with the dashboard login
notifications: true  # alert the masjid when a screen goes offline/online
domain: true         # learn our PUBLIC url behind the admin's tunnel (widget + volunteer links)
https: true          # serve the control panel through the platform's TLS proxy
whatsapp: true       # post the Iqamah-change notice to a group the admin approved
commands:            # things an admin can run by messaging the masjid's number (!display)
fabric:              # apps talking to each other, over the app-to-app broker
  provides:
    - capability: timetable
    - capability: topology
  consumes:
    - donations/appeals
```

### 1. Single sign-on (implemented — keep it)

Forward the request's `omos_session` cookie to `${OPENMASJID_BASE_URL}/api/auth/session` with the app
secret; a `true` mints a local admin session (`server/src/fabric.ts`).

Two things there are load-bearing and must not be simplified away:

- **Say when the platform is unreachable.** `probePlatform()` reports *reachable* separately from
  *signed in*, so during an outage the panel says OpenMasjidOS is down instead of looping. A local
  password saved earlier still signs in.
- **An outage never opens first-run setup.** On an OpenMasjidOS install `POST /api/setup` answers 403
  while the platform is up and 503 while it is down. Under SSO no local password is ever set, so
  accepting one from an anonymous caller at any moment is an unauthenticated admin takeover.

### 2. Appearance (implemented — keep it)

Match the dashboard's theme, style, accent, clock and text direction via the `#omos=` hash (`web/src/prefs.ts`) and our own
`GET /api/appearance`, which is `GET ${OPENMASJID_BASE_URL}/api/public/appearance` fetched by the SERVER
(`platformAppearance()` in `server/src/fabric.ts`, cached 20 s). The browser must not ask the platform
itself: the panel is https and that address is http, so it is blocked as mixed content. The route answers
without a session because the sign-in page uses it; it passes on presentation fields and nothing else.

`style` is `colorful` (the default, and Display's own blue whatever the accent) or `plain`; it is also read from the
hash as `style` or `s`. `clock` is `{ show, hour24, timezone }`, where an empty timezone is the browser's own. Both
come with `/api/fabric/shell` as well (§13), and once that has given them only that is believed, so two answers
cached for different times cannot flip a change back and forth. An admin who switches "Match OpenMasjidOS" off keeps
their own theme and style; the clock stays the dashboard's.

The panel has no background picture, so `wallpaper` and `wallpaperImage` are not used. `{}` means the platform
could not be reached, and changes nothing.
This is the control panel only: no screen reads it.

### 3. Notifications (implemented — keep it)

Relay screen offline/online alerts: `POST ${OPENMASJID_BASE_URL}/api/fabric/notify` with the app
secret + `{ text, title?, level? }`. Fails soft.

### 4. Public URL / remote access (implemented — keep it)

`GET ${OPENMASJID_BASE_URL}/api/fabric/site` with the app secret tells us our public address behind the
admin's Cloudflare tunnel, so the **website-widget embed code** and the **volunteer page link** can point
somewhere that works off-site:

```
GET ${OPENMASJID_BASE_URL}/api/fabric/site
  X-OpenMasjid-App-Secret: <OPENMASJID_APP_SECRET>
→ { "enabled": true, "domain": "omos.example.org",
    "publicUrl": "https://omos.example.org/display", "basePath": "/display" }
```

Two rules:

- **Read `basePath`; never hardcode `display`.** The admin can rename it.
- **Be base-path aware.** The platform serves apps path-based under one `omos` subdomain and does **not**
  strip the prefix, so routes and assets must match both the LAN form (`/w/:id`) and the tunnelled form
  (`/<basePath>/w/:id`). Display already does — see `api.ts`'s widget and volunteer route patterns.

Treat the answer as authoritative and fail soft: the platform only returns a `publicUrl` when it is
actually routing this app's path, and no Fabric / tunnel off / any error simply means "use the LAN link".

### 5. HTTPS for the panel (implemented — keep it)

`https: true` puts the platform's TLS proxy in front of the **first** published port, which is what gives
the panel a secure context (clipboard for the embed code, `Secure` cookies). The plain HTTP port stays
published as a legacy fallback, and the volunteer port is deliberately not proxied. That dual-scheme
setup is exactly why the session cookies use **separate names** for their `Secure` variants — see the
comment in `server/src/auth.ts` before changing anything there.

### 6. WhatsApp (implemented — keep it)

`whatsapp: true` lets the app post the **Iqāmah-change notice** to a group the OpenMasjidOS admin
approved. These calls, all server→server with the app secret, all failing soft
(`server/src/fabric.ts`):

```
GET  ${OPENMASJID_BASE_URL}/api/fabric/whatsapp         → { available, reason, media, maxMediaBytes, outcomes }
GET  ${OPENMASJID_BASE_URL}/api/fabric/whatsapp/groups  → { groups: [{ id, label }] }
POST ${OPENMASJID_BASE_URL}/api/fabric/whatsapp         → 202 { queued: true, id }
     { "group": "…@g.us", "text": "…",
       "media": { "data": "<base64>", "mimeType": "image/png", "filename": "…" } }
GET  ${OPENMASJID_BASE_URL}/api/fabric/whatsapp/status/<id>
                                                        → { id, state, reason?, at, target }
GET  ${OPENMASJID_BASE_URL}/api/fabric/whatsapp/suspect → { windows: [{ from, to, count, ids, truncated, cause }] }
```

`/suspect` is the platform owning up to `sent` reports it no longer stands behind. `ids` (0.51.1-dev.13+)
names exactly which of our messages a window covers; a `404` or an `ok: false` body means "could
not ask", never "nothing wrong".

**Minimum platform versions.** Sending needs OpenMasjidOS **0.51.0+**; the message id, the status
lookup and a send queue that survives a restart need **0.51.1+**; a per-app outcome history (rather
than one ring every app shared, where a single roster run evicted everybody else's records) needs
**0.51.1-dev.8+**. Below any of those the `outcomes` field is simply absent, which — like `media` —
must read as `false` rather than be assumed. A `404` from `/status/<id>` is **unknown**, never a
delivery failure: it covers an unknown id, another app's id, an evicted record and a platform too old
to have the endpoint.

The rules that are not ours to bend:

- **We never touch the gateway.** No URL, no API key, no session, no idea which number is linked.
  The platform holds all of it, and one queue shared by every installed app, because ban risk
  attaches to the masjid's *number* rather than to whichever app had something to say.
- **The pacing is gone, and that moves the responsibility here** (0.51.1). Quiet hours, the hourly
  and daily caps, the per-recipient and per-group cooldowns, the warm-up ramp and the random gap
  between messages have all been removed; a typing indicator sized to the message is the only pause
  left. The platform used to refuse to send too much. It does not any more, so **nothing but this app
  bounds what this app sends** — see the note below on what actually bounds it.
- **`queued` is not `sent`.** A 202 is acceptance. There is no delivery receipt from WhatsApp, so
  even a `sent` verdict means "handed over", never "read". Nothing here blocks on it.
- **Ask what became of it, once you can.** The 202 carries an `id`; `/status/<id>` answers
  `queued` / `sent` / `failed` / `expired`, scoped to this app's own messages and holding no
  message text and no recipient. The platform keeps **500 outcomes per app for 24 hours** (its own
  `MAX_OUTCOMES_PER_SOURCE` / `OUTCOME_MAX_AGE_MS`) — per app since 0.51.1-dev.8, so no other app's
  traffic can evict ours. We store the id on the log entry and reconcile it on the announcer's own
  minute tick, **for as long as the platform will answer**: see WA_OUTCOME_WINDOW_MS for why
  stopping early loses an announcement rather than merely losing a status.
- **Status lookups are not sends.** Reads have their own counter (600/minute per app) separate from
  the 120/minute that messaging a recipient costs, so polling cannot refuse a send or vice versa.
  Our worst case is about two reads a minute, and none at all when nothing is outstanding.
- **"Could not ask" is not "did not arrive".** A 404, a timeout, an older platform and an unreachable
  box all mean *no verdict*, and every one of them has to leave the entry alone. Collapsing them into
  a failure would re-announce a change the group already has, which is worse than not knowing.
- **Nothing auth-critical, ever.** No login codes, no password resets, no OTPs — WhatsApp is an
  unofficial client and the number can be restricted overnight. Those go by email.
- **Ask before offering the feature.** `reason` is one of `ready` / `not-configured` / `not-linked` /
  `unreachable`, each needing a different sentence; we add `not-allowed` (the platform's 403) and
  `no-fabric` (running standalone). Without this, the switch looks available on every install and
  fails only when a real announcement was due.
- **Only approved groups.** The list holds nothing but what the admin put in front of us, approval
  can be withdrawn at any time, and an empty list means hide the feature rather than error. An id we
  were not given is refused with a 403.
- **Never log a message body.** The log we keep is event + group id + timestamp + the change's date,
  plus the platform's message id and its verdict.

**The poster goes as an image, when the platform can carry one** (OpenMasjidOS 0.50.5+). Three rules
here, each of which was a bug waiting to happen:

- **Read `media` before rendering.** Rasterising a 1080×1350 poster is real work on a Pi, and on an
  older platform every byte of it is thrown away. An absent `media` field MUST read as `false`.
- **Read `maxMediaBytes`; never hardcode it.** It is the platform's number to change (2 MB today; a
  poster is 150–400 KB). Over it, we fall back to text rather than eat a refusal after the upload.
- **Never degrade to the caption alone.** The caption is written to sit *under* an image — it names
  what moved and nothing else — so posting it by itself would be an announcement with no timetable in
  it. Every media failure (no capability, render threw, over the cap) falls back to the **full**
  `announceText`, and a test pins that.

Both forms are built from the poster's own `PosterModel`, so image and text cannot disagree about
times or tense. `renderPool.announce()` takes that model rather than re-detecting: its own rule is the
download button's ("next change, else the most recent past one"), which **skips a change taking effect
today** — exactly the case the announcer exists to catch.

A 202 still is not delivery: the platform validates mime, size, caption length and its queue depth
while our request is open — those refusals reach us as a `400` with a sentence worth showing an admin
— but what happens after that used to be invisible. It is not any more: the `id` is stored and the
verdict is written back onto the log entry, so a poster that never made it says so instead of reading
as "queued" forever. Nothing anywhere reports a poster as *published*.

**A failed image is never downgraded to its caption.** That rule is the platform's too, now: a media
send that fails comes back `failed`, not as a half-success with the caption alone. Our fallbacks all
happen *before* sending — no capability, a render that threw, over `maxMediaBytes` — and each one
sends the **full** text notice.

Which event goes out, to whom, and how early is **our** setting, not the platform's: its alerts matrix
has no WhatsApp column for apps, because those rows route to the admin's one number and our messages
are for the congregation.

**What bounds this app's sending, now that the platform's caps are gone.** All of it is structural
rather than a limiter bolted on, which is the point — there is no code path here that can loop:

- **One approved group, never a person.** This app has no per-recipient send at all: it posts to the
  one group an admin approved. One message reaching a whole congregation is the safe shape, and it is
  the only shape available here.
- **One message per change.** The dedupe key is group + the change's effective date, read back out of
  the persisted log, and a `sent` verdict counts as handled just as `queued` does — so a confirmed
  message cannot become a duplicate. The one exception is a `sent` the platform has since disowned
  through `/suspect`: that is not handled, and it rejoins the ordinary paced path.
- **Five attempts, thirty minutes apart**, and the wait runs from *the verdict*, not from when the
  message was queued. A permanent refusal stops rather than retrying forever.
- **One post in flight**, shared by the timer and the admin's "Send now" button.
- **No retry around a 202.** A queued message is queued; asking again would duplicate it. The only
  thing that retries is a message the platform said did not go.

### 7. Admin commands (implemented — keep it)

`commands:` declares what an admin can run by messaging the masjid's WhatsApp number. The platform
owns everything except the doing — it decides who may run them, renders the numbered menu from our
manifest order, and formats the reply. We serve one route, `POST /fabric/commands/run`
(`server/src/fabricCommands.ts`), and it is the **only inbound route that can write** — §8 below
adds a second, read-only one under the same `/fabric/` prefix, which is not a permission.

The envelope, all of which is load-bearing:

- **Both headers or nothing.** `X-OpenMasjid-App-Secret` must equal our OWN
  `OPENMASJID_APP_SECRET` (constant-time compare) **and** `X-OpenMasjid-Caller-App` must be exactly
  `omos:platform`. That value can never be an app id — the colon is outside the app-id charset — so
  it identifies the platform by construction rather than by an allow-list. Checking only the secret
  would let anything that ever learned it drive the wizard.
- **Exact path, AND no forwarding headers — together, the LAN-only enforcement.** Behind the tunnel
  this app is served under `/<basePath>/…` and the platform does not strip the prefix, so a tunnelled
  request arrives as `/display/fabric/commands/run` and does not match. We never register the
  prefixed form. That alone is not quite enough: the router derives the path with `new URL()`, which
  normalises dot segments, so `/display/../fabric/commands/run` collapses onto the bare path. So the
  route also refuses any request carrying `x-forwarded-*` or `forwarded` — the platform builds its
  header set from scratch, so a genuine call never has them, while anything through the tunnel does.
- **10 s to answer, and we cap the request body at 8 KB** (the platform caps its own at 4 KB, and its
  reply cap is 16 KB). A caller whose headers are right may send up to 6,998,508 bytes, which is a 5 MB
  picture for `slides-add`; the headers are checked before the body is read. Someone is holding a phone. Reply text is plain, ≤1000 chars.
- `404 {code:'unknown_command'}` for an id we don't serve, `503 {code:'not_ready'}` before we have a
  secret, `200 {ok:false,error}` for a refusal we can explain — an HTTP error there would become a
  generic "that did not work" instead of our own words.
- **Never put `commands` in `fabric.provides`.** It is reserved and refused at install: it would
  expose this same handler to other apps through the app-to-app broker, a different trust boundary
  sharing a path prefix.

**Follow-up exchanges (OpenMasjidOS 0.51.0-dev.11+).** Return `followUp: { token }` beside the text
and the sender's next *plain* message comes straight back with `followUpToken` set — so an admin
answers questions instead of retyping `!display 1` on every line. Omitting `followUp` ends the
exchange. The token is ours; the platform stores it against that one sender and keeps no other state.

Four rules, all of which this app depends on:

- **An `ok: false` ENDS the exchange.** So a misread date or a time with no am/pm answers `ok: true`
  and asks again. Answering "that was wrong" with a failure would drop the admin out of the flow for
  a typo. `ok: false` is reserved for the terminal cases (no timetable, no location).
- **The exchange can end without us** — three minutes idle, fifteen total, twelve turns, an exit
  word, or the sender starting any other `!` command — with no notification. Nothing is applied
  until `save`, so an abandoned flow leaves a draft that expires, never a half-written change.
- **The token is the sender.** The body still carries no phone number, but the platform binds a token
  to one person, so keying sessions on it keys them per admin. A call with **no** token is always a
  fresh start — an older platform's `!display 1 <answer>` is indistinguishable from a second admin
  beginning their own change, and picking wrong puts one person's answers in another's draft.
- **`done` is one of the platform's own exit words** (with exit/quit/cancel/stop/nevermind). It ends
  the conversation above us and we are never called, so it must never be a "save" word here — the
  change would vanish while the admin believed they had saved it. We ask for `save`.

**`confirm: true` is deliberately OFF for the wizard.** The platform's confirmation fires per call, so it would
demand a code before *every* step. The wizard's own `save` is the confirmation, and nothing is
written before it. `argument.required` is **false**, which is what makes a bare `!display 1` legal.

#### Slideshow pictures: `slides-list`, `slides-add`, `slides-remove`

Same route, same headers (`server/src/slideCommands.ts`). Every field below is optional beside `command`
unless it says otherwise, and every answer we can explain is HTTP 200.

| Request field | Type | Used by | Meaning |
|---|---|---|---|
| `command` | string, required | all | `slides-list`, `slides-add` or `slides-remove` |
| `text` | string | all | what the admin typed: a timetable name, and for `slides-remove` the numbers after it (`Main hall 1,3`) |
| `timetable` | string | all | a timetable id, or its name in any case. Used instead of a name in `text` |
| `attachment` | object, required | `slides-add` | `{ "mimeType": "image/jpeg", "base64": "…", "filename": "eid.jpg" }`. `base64` is plain base64, no `data:` prefix. `filename` becomes the title. `mimeType` is not trusted: the bytes decide |
| `selection` | string, number or list | `slides-remove` | `"1"`, `"1,3"`, `"1 and 3"`, `"#5"`, `"all"`, `[1, 3]`. Used instead of numbers in `text` |
| `dryRun` | boolean | `slides-remove`, `slides-add` | say what would happen and change nothing |
| `expect` | list of strings | `slides-remove` | the slide `id`s the admin was shown, in the order the dry run gave them. If they no longer match, nothing is removed |

With one timetable, naming it is never needed. A slide is:

```json
{ "number": 1, "id": "tt_x.ann.0123456789.eid.png", "title": "eid", "source": "uploaded", "added": "2026-12-25T10:00:00.000Z" }
```

`source` is `uploaded` or `donation QR`; `added` is null if the file is missing; `id` stays with the picture
when its number changes. Title is `Unnamed picture` when we never knew the file's name.

```jsonc
// slides-list
{ "ok": true, "text": "*Slideshow pictures on Main hall*\n\n1. eid (source: uploaded, added Dec 25, 2026)",
  "timetable": { "id": "tt_x", "name": "Main hall" }, "enabled": true, "slides": [ /* every slide */ ] }
// slides-add
{ "ok": true, "text": "Added as picture 3 on Main hall.", "timetable": {…}, "slide": {…}, "count": 3 }
// slides-remove with dryRun: true
{ "ok": true, "dryRun": true, "text": "This will remove 2 of 3 pictures from Main hall:…",
  "timetable": {…}, "slides": [ /* the ones chosen */ ], "remaining": 1 }
// slides-remove
{ "ok": true, "text": "Removed 2 pictures from Main hall:…", "timetable": {…}, "removed": [ … ], "remaining": 1 }
// a refusal, in words for the admin. Nothing was changed.
{ "ok": false, "error": "There is no picture 9. Choose from 1 to 3. Nothing was removed." }
```

- **No timetable named, and there are several** (or the name matches none, or two): the answer carries
  `timetables: [{ id, name }]`. `slides-list` asks, with `ok: true` and a `followUp` token, so a plain reply
  with the name carries on. The other two answer `ok: false`, because the picture or the numbers would be lost.
- **`text` is cut to 1000 characters with "…and 4 more"; `slides` is always complete.**
- **To confirm a removal by name:** call with `dryRun: true`, show `slides[].title`, and after the admin says
  yes call again with the same `selection` and `expect` set to those ids. Numbers can move in between,
  because a donation QR slide leaves by itself when its appeal closes. `slides-remove` is `confirm: true` in
  the manifest, so a platform that only knows its own confirmation still asks.
- **Pictures:** JPEG, PNG or WebP, at most 5 MB decoded (5,242,880 bytes) and 24 megapixels; anything else,
  including SVG, GIF, PDF and a moving WebP, is refused. It is redrawn as a plain PNG no larger than
  1920 px a side, the right way up and without the photo's hidden details (such as where it was taken).
- **Adding turns the slideshow on if it was off,** and the reply says so. At most 30 pictures.
- **`slides-add` is not safe to repeat blindly.** If the call times out, ask for the list first: the picture
  may have been added after the platform stopped waiting.
- **What the platform must do for `slides-add`:** fetch the picture from the chat, send it as `attachment`,
  and allow a request of about 7 MB on this route. Until then the command answers "Send the picture together
  with this command".

### 8. Providing `timetable` to other apps (implemented — keep it)

This and `topology` (§9) are the only things Display **provides**. Everything else above is Display consuming the
platform; here another app on the same box consumes Display, through the platform's **app-to-app
broker**, and the platform is the only route between them.

```yaml
fabric:
  provides:
    - capability: timetable
```

**Why it exists.** Display owns prayer-time correctness in this family of apps. The calculation,
the Iqamah rules, the CSV per-day overrides, the scheduled "from this date" changes, the masjid's
timezone and its Hijri offset all live here and nowhere else. **OpenMasjidCompanion** — the
installable PWA musallis add to their phones — shows a prayer timetable as its home screen and
fires its push notifications from those times, and is forbidden by its own rules from calculating
any of it. So it reads ours. `server/src/fabricTimetable.ts`.

**Three methods, on the control-panel port, at the exact unprefixed paths:**

```
POST /fabric/timetable/list   → { v:1, timetables:[{ id, name }] }
POST /fabric/timetable/get    ← { id, from:"YYYY-MM-DD", days:1..45 }
POST /fabric/timetable/logo   ← { id }
```

`TIMETABLE_PATHS` and `TIMETABLE_METHOD_BY_PATH` in `fabricTimetable.ts` are the one source of
truth for that mapping in both directions, so the path the dispatcher matched and the path the
envelope re-checks cannot drift. **A new method is additive and does not change `v`.**

**Probing for a method an older Display does not serve gets `401 {"error":"Please sign in."}` —
not a 404.** Verified against a running server, and it surprises people, so: an unmatched path
falls past every branch above to this app's session gate, and a Fabric call carries no session
cookie. There is no route to 404 *from*. So a consumer must treat **any** non-200 as "not
available, fall through", and must not branch on 404 specifically — from these methods a 404
means `unknown_timetable`, i.e. *the id was wrong*, which is a completely different problem from
*this Display is too old*.

The broker proxies `POST ${OPENMASJID_BASE_URL}/api/fabric/app/display/timetable/<method>` onto
those, injecting **our own** `OPENMASJID_APP_SECRET` as `X-OpenMasjid-App-Secret` and the trusted
caller id as `X-OpenMasjid-Caller-App`.

`get` answers with the timetable's `masjidName`, its **`timezone`** (IANA), `language`,
`hourCycle`, **`calculation`**, **`location`**, and one object per day carrying `date`, `hijri.label`, `sunrise`,
the five prayers as `{adhan, iqamah}`, and `jumuah`. The exact shape is the `Fabric*` interfaces in
`server/src/fabricTimetable.ts` — those are the written contract, and `fabricTimetable.test.ts`
holds it to them.

Four things about that payload are load-bearing and easy to get wrong later:

- **The wire is 24-hour `"HH:mm"`, always** — `hourCycle` is what this timetable *displays*, not
  what it sends. The trap is reusing the renderer's `fmtShort(h, tt.timeFormat)`, which would hand
  a consumer `"9:25 PM"` to parse and an em dash where it expected nothing. `hhmm()` floors the
  minute exactly as the screens do, because a phone showing a time a minute later than the board
  on the wall is a discrepancy nobody can explain.
- **Every override is already applied**, per day — CSV, scheduled change, Adhan offsets, the
  Iqamah rule, in that precedence. What a musalli standing in the masjid on that date would read
  off the screen is what goes on the wire. That is the whole point of asking us rather than
  calculating.
- **`timezone` is the zone the times were actually computed in**, which is *not* always
  `tt.timezone`: that field is `''` for "this box's zone", and the engine also falls back to the
  host zone for a name Intl does not recognise. A consumer schedules notifications from this, so
  reporting the stored string would be silently an hour or more out for everyone.
- **`calculation` says how the Adhan times were computed**, so a consumer working out times for
  *another place* (Companion's "Near me", from the phone's own position) can follow the masjid:
  `method`, the **resolved** `fajrAngle`/`ishaAngle` (named methods too; `ishaAngle` is null when
  Isha is a fixed `ishaMinutes` after Maghrib), `maghribAngle` (null = sunset), `asr`
  (`standard`|`hanafi`), every `adhanOffsets` key (0 where unset), `highLatitude: "none"` and
  `rounding: "floor"`. It is read from `resolveMethod` in `prayer/engine.ts` — the very def the
  screens compute with — and a test rebuilds the served Adhan minutes from these numbers alone,
  for every method. The position is not in it — that is `location`.
- **`location` is `{latitude, longitude}`, the stored coordinates the engine computes with,
  unrounded** — a masjid's position is public (Companion hides "Near me" within a mile of it). It
  is `null` when either is unset, though `get` answers `409 no_location` for such a timetable, so a
  successful `get` always carries it.
- **`jumuah` is emitted only on days that are Friday in the masjid's zone**, with `adhan: null`.
  The screens carry the Jumu'ah strip on *every* day as a standing reference; repeating that here
  would assert a jamā'ah on a Tuesday. The null is a fact, not a gap — a timetable configures
  Jumu'ah as jamā'ah times only, and the Friday countdown on the wall runs to the calculated
  **Dhuhr** adhan relabelled "Jumu'ah", so that day's `prayers.dhuhr.adhan` is the time to use.

**`logo` — the masjid's own mark, so a musalli's home-screen icon is theirs.** Answers
`{v:1, id, logo:{mime, bytes, data}}` with `data` base64 and **no `data:` prefix**, or
`{v:1, id, logo:null}` when the timetable uses the built-in mark. `bytes` is the *decoded*
length, so a consumer can sanity-check before decoding. Companion resolves
*Display's timetable logo → the platform's `/api/public/logo` → its own mark*, and this is the
first link: it is the logo already on the wall in front of the musalli, and the one more likely
to be set at all, because a masjid configures its screens long before it visits
OpenMasjidOS → Settings → Customize.

Four things about it:

- **A separate method, not a field on `get`, deliberately.** `get` is polled on a cadence and
  its whole virtue is being small. A logo is 10–200 KB, byte-identical on every poll, and
  changes maybe once in the life of an install; inlining it would multiply the steady-state cost
  of the feed by an order of magnitude. Fetched separately it is cached until the masjid changes
  it.
- **Raster only, as an allowlist** (`image/png`, `image/jpeg`, `image/gif`) — never "anything but
  SVG". SVG is refused with `415 {error:'logo_not_raster'}` even though a masjid can upload one
  and the screens render it perfectly: an SVG is a script container, and this particular image
  becomes an app icon on a phone after a consumer has parsed and re-encoded it. WebP is absent
  for an unrelated reason — `checkUploadedImage` already refuses it at upload because resvg
  cannot decode it, so a WebP logo is not on the screens either.
- **The bytes decide the type, never the file extension.** `sniffImageMime` reads the magic
  bytes, so an SVG saved as `logo.png` is still refused — which is exactly the case a check on
  the extension would wave through.
- **Capped at 175 KB decoded** (`TIMETABLE_LOGO_MAX_BYTES`), *derived* from the broker's 256 KB
  ceiling rather than picked: base64 costs a third more, so the encoded answer is ~239 KB and a
  test recomputes that arithmetic. Over the cap is `413 {error:'logo_too_large'}`, because a
  response that overruns the ceiling arrives **truncated** — a corrupt image that nothing in the
  chain would report as corrupt.

A `logoImage` that names a missing file, or one that tries to escape `/data/uploads`, answers
`logo: null` — not an error. The screens fall back to the built-in mark in exactly that
situation, so it is the honest answer. `logo` needs no location, unlike `get`.

**The envelope**, and which part of it is doing what — because only one of these is the
authentication:

- **The secret is the authentication.** `X-OpenMasjid-App-Secret` must equal our own
  `OPENMASJID_APP_SECRET`, length-checked then constant-time compared. It proves the call came
  *through the platform*.
- **The path is the authorisation.** The broker maps `…/app/display/<capability>/<method>` onto
  `/fabric/<capability>/<method>`, so the capability the admin granted **is** the path segment,
  and a grant for one cannot reach another's handler. The grant list stays with the platform;
  a second copy here would only ever drift.
- **The exact *raw* path is the LAN-only rule** — and this is the one place this route is
  deliberately stricter than §7. `/fabric/commands/run` enforces LAN-only by refusing any request
  carrying `x-forwarded-*`, on the reasoning that the platform builds its headers from scratch.
  That reasoning does not transfer: the broker *is* a proxy, and if it appends
  `X-Forwarded-For` the route would be dead on arrival, silently, and only on a real box. So this
  route compares the **request line** against the path it matched instead. That is strictly
  stronger for the case that actually matters — `pathname` comes from `new URL()`, which collapses
  dot segments, so `/display/../fabric/timetable/get` reaches an "exact path" match while the raw
  target never equals the bare path. No tunnelled spelling of the request can pass.
- **The caller id is neither.** Anything holding the secret can spell it however it likes. It is
  *required* because a genuine broker call always carries one, it is checked for **shape only**,
  and it is kept because a refusal in the log is worth little without knowing who was asking.
  Never turn it into an allow-list of apps: a route that refused a caller the platform
  legitimately started using would fail closed and silently.

**Read-only, and asserted rather than intended** — nothing in the module touches `store.update`
or any fs writer (it reads the disk for the logo, so "read-only" has to mean the disk too), and a
test reads the file to prove both. A provider that can write turns a leaked secret into an
attacker repointing a masjid's prayer times.

`days` is capped at **45** server-side. That keeps the answer far inside the broker's 256 KB
response ceiling (a 45-day answer with eight Jumu'ah jamā'āt and Arabic labels is well under
128 KB), but the cap is really about CPU: every day is a fresh solar computation in the same
process that runs the 1 fps loop drawing the actual screens. There is also a 60/min socket-keyed
limiter for the same reason. Outside 1–45 is `400`, not a clamp.

The full error set, since a consumer has to branch on it: `400 {error:'bad_request'}`,
`403 {error:'forbidden'}` (the envelope — deliberately not saying which part of it failed),
`404 {error:'unknown_timetable'}`, `405 {error:'method_not_allowed'}` (all three methods are
POST), `409 {error:'no_location'}` (the timetable exists but the admin never set coordinates —
retrying will not fix it, and answering anyway would compute for latitude 0, longitude 0 and
return times that look entirely reasonable), `413 {error:'logo_too_large'}`,
`415 {error:'logo_not_raster'}`, `429 {error:'too_many_requests'}`, and
`503 {error:'not_ready'}` before we have a secret. An unexpected throw becomes the dispatcher's
generic 500, so treat any 5xx as "ask again later".

**This capability is not the public widget.** `/w/<id>.json` is gated on `widget.enabled`, shaped
for an iframe and open to the internet with CORS. That opt-in governs whether the masjid publishes
times on their own *website*, which has nothing to do with whether they granted another app on
their own box the capability to read them — so `list` deliberately does **not** apply it. Copying
that gate would hide timetables the admin clearly meant to share; ignoring it in the other
direction, on the public route, would expose ones they never published.

**Adding a field is additive and bumps nothing; changing or removing one is a new `v`.** A
consumer must ignore fields it does not know.

### 9. Providing `topology` to the dashboard (implemented — keep it)

OpenMasjidOS draws a map of the masjid's screens and what is on each one. It asks us:

```
POST /fabric/topology/snapshot   → { v:1, devices:[…], links:[…] }
```

The request has no parameters. The shape is the `Topology*` types in `server/src/fabricTopology.ts`.
It carries reason **codes**, never English, because the dashboard translates them. The envelope is
§8's, including the raw-path rule that keeps it off the tunnel, with two differences. The caller must
be exactly `omos:platform`, as in §7, so no other app can read this map whatever it was granted. And a
refusal is `401 {error:'forbidden'}`, because the contract says so. A Display too old to have this route also answers 401,
with `{error:'Please sign in.'}`, so a caller must read the body to tell the two apart. The rest is
`405`, `429` and `503 {error:'not_ready'}`, as in §8.

**Devices.** Every timetable, source and screen. A source of type `hdmi` has kind `encoder`. `quality`
is left out for a `direct` source, which is relayed at whatever size it arrives.

| Device | `state` (`reason`) |
|---|---|
| Screen | `idle` (`off`) · `unknown` (`cannot-tell`) · `offline` (`not-seen`) · `attention`, with no reason: lit up, but its prayer times are out of date · `ok` |
| Camera, encoder | `idle` (`disabled` or `not-mapped`) · `offline` (`no-picture`) · `ok` |
| Timetable | `idle` (`not-mapped`) · `ok` |

- **`unknown` is not `offline`.** While the video server is down, every screen that should be on is
  `unknown`. For 90 seconds after it returns, a screen not yet seen pulling stays `unknown`, because
  decoders need that long to reconnect and a restart must not turn the whole map red.
- **A camera nobody is watching is never `offline`.** Feeds run on demand, so an unwatched one is
  always "not ready". `no-picture` needs a screen that is on and has waited 90 seconds. A Raspberry
  Pi opens the camera itself, so a camera shown only on Pis is never `no-picture` here.

**What a screen shows next.** Each screen also carries `next: { at, contentId, why, ruleName? } | null`,
still `v: 1`. `at` is epoch ms. `contentId` is null when the screen goes off, or to something since
deleted. `next` is null when nothing different is coming within 7 days, or when somebody's own choice has no
end time. Two windows in a row with the same content are not a change. It is `nextChange()` in
`server/src/scheduler.ts`, on the same rules and `scheduleTimezone` that switch the screens.

**Links.** `shows` is what is on a screen now, with `why` (`default`, `schedule` plus `ruleName`, or
`override` plus `until`: epoch ms, or null for "until changed"). `scheduled` is one per enabled rule
and screen, with `days` (0 = Sunday), `start` and `end` in the masjid's schedule time zone; an `end`
earlier than `start` runs past midnight.

**A source's address holds its password.** `maskLink` keeps the scheme, host and port and hides the
rest, the whole path included: on a UniFi camera a path segment is the only credential. An address
without one of our stream schemes is hidden completely. Never send
`source.url`, and never log a device name.

### 10. Donation QR slides, from Donations' `appeals` (implemented — keep it)

"Add a donation QR slide" asks OpenMasjid Donations what it is collecting for:
`POST ${OPENMASJID_BASE_URL}/api/fabric/app/donations/appeals/list` with `{}` (`callApp()` in
`server/src/fabric.ts`; the rest is `server/src/donationSlides.ts`). The card is drawn here and saved as an
ordinary slideshow picture, so no screen needs an update to show it. What holds here:

- **The browser sends an appeal's id and nothing else.** The link is read from Donations' answer, and used
  only if it is `https://`, on a public domain name, and under that answer's `publicBaseUrl`. Never a LAN
  address: it opens nothing on a phone using mobile data.
- **Only an answer takes a card down.** A closed, deleted or not-ready appeal, `online: false`, or
  `not_granted` / `target_not_installed` hides it, and it comes back when that passes. A `503`, a timeout, a
  `429`, `readyReason: "unreachable"`, or an appeal missing from a `truncated` list changes nothing.
- **A hidden appeal's name stays in the admin panel.** The records are `qrSlides` in `db.json`, beside the
  timetables and not in them, because a timetable is sent whole to every screen.
- Asked hourly, and only while a slide exists; every five minutes while Donations is not answering or not
  online.

### 11. Links into and out of the panel (implemented — keep it)

The dashboard opens Display at one place through `/open/display?to=<encoded>`. The targets, all on the
panel's root address so they work on the LAN and under the tunnel's path (`web/src/jump.ts`):

| Target | Opens |
|---|---|
| `/?page=screens`, `timetables`, `media`, `schedule`, `settings` | that page |
| `/?page=settings&section=appearance`, `volunteers`, `notifications`, `advanced` | that part of Settings |
| `/?screen=<id>`, `/?source=<id>`, `/?timetable=<id>` | the page, with its details open or its card outlined |
| `/?screen=<id>&open=change` | the dialog that changes what the screen shows |
| `/?source=<id>&open=show` | the dialog that shows the camera or encoder on a screen |
| `/?page=media&open=add` | the empty "add" form |
| `/?edit=<timetableId>` | the timetable editor |

- **A link never changes anything.** The two dialogs send nothing until their button is pressed, and
  `jump.test.ts` records every request to prove it. Never let a link carry the choice itself.
- **`?source=` never opens the edit form**, which shows the camera's password.
- An id that is gone opens its page with a notice. `open=` leaves the address once used. `action=` means the same.
- Always the query, never a path or the `#`: an unknown first path segment is taken for the tunnel's path,
  and `#omos=` is the look.

Out: `dashboardPage()` in `web/src/base.ts` adds a page to the dashboard's address, for `/alerts`,
`/settings/whatsapp`, `/settings/remote`, `/apps/companion`, `/store` and
`/open/donations?to=/admin%3Fgo%3Dappeals`. Another app is only ever reached through `/open/<app>`.

### 12. The masjid's details (implemented — keep it)

`GET ${OPENMASJID_BASE_URL}/api/fabric/masjid` with our secret (`masjidProfile()` in `server/src/fabric.ts`)
gives the masjid's name, address, time zone and coordinates. The other fields in that answer are not used. A 404
is an older OpenMasjidOS; that, any other error, and a `v` other than 1 all mean "no details". The panel reads it
through our own `GET /api/masjid-profile`, behind the sign-in.

- **It is offered, never applied.** The server saves nothing from it. A new timetable's empty fields are filled
  in on the editor's form, marked, and kept when the admin presses Save. The order is the first timetable, then
  this, then the built-in placeholders.
- **A timetable already in use is never filled in**, not even an empty field: its coordinates and time zone
  decide the prayer times on the screens. It gets a "Use this" beside each field that differs.

### 13. The dashboard's top bar (implemented — keep it)

`GET ${OPENMASJID_BASE_URL}/api/fabric/shell` with our secret (`platformShell()` in `server/src/fabric.ts`) gives
`{ v: 1, masjidName, timezone, style, clock, apps: [{ id, name, running }] }`, which the panel's own top bar repeats
(`web/src/shell.tsx`). The panel reads it through our `GET /api/shell`, behind the sign-in, about every 30
seconds; the server keeps an answer for 15. It is separate from `/api/state`, which must never wait for the platform.

- **A 404 is an older OpenMasjidOS**, and the bar then has Home and our own tab. An outage keeps the last answer.
- **The masjid's name in the bar is `masjidName` or nothing**, never a timetable's, so every app says the same.
- **The search** (`web/src/find.tsx`) links to the dashboard's own pages and to `/?search=1&q=<words>`, which opens
  the dashboard's search. It never shows or matches a source's address, because a camera's password is in it.
- **An app is only ever reached through `/open/<id>`**, running or not: the dashboard decides where that goes, and
  offers to start one that is stopped. Ids that are not plain app ids are dropped, because they go into links.
- **Every link to the dashboard or another app stays in the same tab.** `panelSpec.test.ts` checks it. Anything a
  person can type without saving calls `useUnsaved`, so the browser asks before it is lost.
- Without OpenMasjidOS nothing is asked for and the bar has this app's own name.

### 14. Inside the dashboard's own page (the LAN only)

OpenMasjidOS can show the panel in a frame under its own top bar, from a separate HTTPS port. The frame is another
site to the dashboard: neither page can read the other, and they talk only through `web/src/embed.ts`.

The panel is "framed" only when all of these hold. Otherwise it is exactly the panel it always was:

1. It is in a frame, over HTTPS, and not under the tunnel's path.
2. The `#omos=` JSON has `"embed": 1` and `"parentOrigin": "https://…"`. Both are kept for the tab, because the
   address loses them and a reload must not bring the second bar back.
3. `parentOrigin` is exactly `https://` and the host of the address **our own server** gave for the dashboard
   (`OPENMASJID_BASE_URL`), or that address itself when it is HTTPS with a port, or `https://` and this page's own
   host name. Another port of the same box is another app, so it is refused.

Framed, the top bar is left out and the dashboard owns the history. Every message is
`{ ns: 'omos-embed', v: 1, type, … }`, sent only to that origin, and read only from that origin **and** that window.

| | |
|---|---|
| `ready` `{ path }` → | as soon as the page is drawn, on the sign-in page too. Our server writes the dashboard's address into the page (`window.__OMD_OS__`), so nothing is fetched first |
| `route` `{ path }` → | the panel moved by itself. Always one of §11's addresses, such as `/?screen=<id>` |
| `open-os` `{ path }` → | a link to the dashboard was pressed |
| `unsaved` `{ dirty }` → | something typed is not saved (`true`), or it has been saved, undone, closed or left (`false`). Said only when it changes |
| `search` → | `/` or Ctrl+K, outside a text box |
| → `navigate` `{ path }` | goes there without a reload, and sends no `route` back. `/screens?screen=<id>&action=change`, `/timetables/<id>`, `/media/<id>` and `/settings/<section>` work here as well |
| → `appearance` `{ theme, accent, style, lang }` | takes the look at once |
| → `visibility` `{ visible }` | another app is in front (`false`), or this one is again (`true`) |

- **The frame's own address must be one of §11's**, with nothing but `/` before the `?`. The server takes a first path
  segment for the tunnel's path, so a frame opened at `/timetables/<id>` is refused as framed and never says `ready`.
- **`navigate` is never loaded as an address.** It has to be a path of our own, and only picks a page.
- Leaving a page with something not saved asks first, in the page: a browser does not ask when a frame is moved. The
  dashboard taking the frame away cannot be caught from in here, so it has to ask, using `unsaved`. When the admin has
  already answered here, `unsaved` goes to `false` before the `open-os`, so they are not asked twice.
- **Hidden, the panel stops everything that repeats**: previews, camera and HDMI stills, polling, the live socket, and a
  sound being tried. That is `visible: false` or a browser tab not in front, whichever comes. Shown again, it catches up
  once. A new timer must use `whileVisible`, and anything else `useVisible` (`web/src/embed.ts`). Only an open Raspberry
  Pi terminal stays connected, because closing it would end the admin's session.
- **A new form with a Save button must call `useUnsaved` or `useUnsavedForm`** (`web/src/ui.tsx`).
- **The frame's port lets only the signed-in admin in, so no link for anybody else may use it.** `directAddress()` and
  `shareAddress()` (`web/src/embed.ts`) give the right one: `"directOrigin": "https://<same host>:<direct port>"` in
  the `#omos=` JSON. OpenMasjidOS does not send it yet. Until it does, links for a web screen and the website widget use
  `http://<host>:7860`, and the Raspberry Pi installer and adopting by address are not offered in the frame.
- `frame-ancestors 'self'` on our own responses stays. The dashboard's proxy sets its own on its port.

## What Display does NOT need — but exists

- **Stripe (`stripe: true`) — skip.** Display takes no payments. Do not set it.
