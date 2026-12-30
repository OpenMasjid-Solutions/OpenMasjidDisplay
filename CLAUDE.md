<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Copyright (C) 2026 OpenMasjid-Solutions -->

# CLAUDE.md — OpenMasjidDisplay

> Single source of truth for the **OpenMasjidDisplay** app. Read it before writing any code.
> When in doubt, follow this document and the existing code over your own assumptions; if
> something is ambiguous, ask before guessing.

---

## 0. Branching policy — check this before your first edit

**This repo has two branches and they are not interchangeable. `main` is what every masjid
installs.**

**Session-start check — run it before changing anything:**

```sh
git branch --show-current      # must print: dev
```

If it prints anything else, `git checkout dev` first. Do not start work until it says `dev`.

### The rules

1. **All development happens on `dev`.** Every feature, every fix, every experiment, every
   docs change — this session and every future one.
2. **Never commit to `main`.** Not directly, not "just this once", not for a one-line docs
   typo, not for a hotfix.
3. **Never merge, rebase onto, or cherry-pick into `main` autonomously.** Not for a Critical
   security finding — that is what a fast `dev` → *"merge to main"* turnaround is for.
4. **`main` moves only when Hasan says the words "merge to main."** Nothing else authorises
   it: not a green CI run, not an urgent-looking bug, not an inference that he'd obviously
   want it.
5. **That merge is a release**, not a merge. It carries the full release chain in
   *On "merge to main"* below.

### The push protocol — every turn, without being asked

Work on `dev`, push to `dev`, and then **ask**:

> After finishing a piece of work and pushing it to `dev`, **end the reply by asking whether to push to
> `main`.** Keep working and keep pushing to `dev` for every following request. Do not push to `main` — and do
> not stop asking — until Hasan replies **"push to main"** (or "merge to main").

So the loop is: change → commit on `dev` → push `dev` → *"Do you want me to push this to `main`?"* → carry on
on `dev`. The question is a prompt for a decision, never permission you can assume you already have: an
unanswered ask, or silence, means the answer is still no. When the answer does come, treat it as the release
in *On "merge to main"* below — not a fast-forward of `main`.

Dependabot is wired the same way: every entry in [`.github/dependabot.yml`](.github/dependabot.yml) sets
`target-branch: dev`, so automated bumps arrive where work belongs instead of as PRs against a branch nobody
may merge into.

### Channels: `dev` and `main` are wired to different images

OpenMasjidOS has an Update Channel toggle, and the dev catalog resolves this app from the
`dev` branch. So the branch you are on decides which image real devices pull:

| branch | `manifest.yaml` version | compose references            | CI publishes                   | who installs it              |
| ------ | ----------------------- | ----------------------------- | ------------------------------ | ---------------------------- |
| `dev`  | `X.Y.Z-dev.N`           | `…:X.Y.Z-dev.N`               | `:X.Y.Z-dev.N` **and** `:dev`  | the OpenMasjidOS dev channel |
| `main` | `X.Y.Z`                 | `…:X.Y.Z@sha256:<digest>`     | `:X.Y.Z` **and** `:latest`     | every masjid (stable)        |

### Dev builds must carry a real version — this is not cosmetic

**Every dev build gets its own version: `X.Y.Z-dev.N`,** where `X.Y.Z` is the release being
worked toward and `N` increments on every dev build you publish. If stable is `0.66.1`, dev
is `0.67.0-dev.1`, then `-dev.2`, and so on. When that work ships, stable becomes `0.67.0`
and dev moves to `0.68.0-dev.1`. **A dev version must never equal a stable one.** Ordering
is `0.66.1 < 0.67.0-dev.1 < 0.67.0` — ahead of the last release, behind the next.

Why it matters: **OpenMasjidOS detects an update by comparing the catalog's `version` with
the installed one.** A moving `:dev` tag republishing new content under an unchanged version
string changes nothing observable, so the platform cannot notify anyone and has nothing to
update to. That is exactly why the dev channel silently did nothing before 0.67.0-dev.1.
So `N` must be bumped for a dev build to reach anybody — an unbumped dev push is a no-op as
far as the platform is concerned.

The version therefore drives everything:

- CI tags the image with the **exact** `manifest.yaml` version, so the catalog can pin an
  immutable tag. `:dev` is still published as a convenience alias, and is never what the
  catalog pins.
- `docker-compose.yml` must name that same version, **for every service** — not just the
  primary one. A single un-updated `image:` line means the dev channel installs something
  other than this commit.
- Bump the version and the compose reference **together**, in the same commit.

### Enforcement, and the merge hazard

**`docker-compose.yml`'s `image:` line is the only file that differs between the branches**,
which makes it the one thing a careless merge breaks. The `channel` job in
[`.github/workflows/checks.yml`](.github/workflows/checks.yml) fails the build in every
direction that matters:

- a dev image (`:dev` or any `-dev.` tag) on `main`, or a `main` image not digest-pinned;
- a prerelease version on `main`, or a non-prerelease version on `dev`;
- a compose tag on `dev` that doesn't match `manifest.yaml` — stale **or** the bare `:dev`;
- any of the above on a **secondary** service, not only the first.

[`build-image.yml`](.github/workflows/build-image.yml) re-checks the version format before
it pushes anything, because the failure it prevents is silent: a dev build whose version
lost its `-dev.N` would publish `:X.Y.Z` **over the stable release tag of that name**.

Don't "fix" a red `channel` job by relaxing the check.

Also: after pushing to `dev` the image takes a few minutes to build, and the dev catalog
pins an exact tag. If the catalog is rebuilt inside that window it pins a tag that does not
exist yet and a masjid on Development gets a pull failure. Let the build finish before the
catalog picks the commit up.

### On "merge to main" — the release chain

Only when Hasan has said it. In order:

1. Bump the version — **7 fields across 5 files**: `manifest.yaml`, `server/package.json`,
   `web/package.json`, and **both `package-lock.json`s, which each carry it twice** (the root object
   and the `packages[""]` entry). Miss a lockfile and `npm ci` reports a version the release isn't.
   Don't count them by hand; the list is exactly what this prints, and it must come back empty
   afterwards:

   ```sh
   grep -rn "<old version>" --include='*.json' --include='*.yaml' --include='*.yml' . \
     | grep -v node_modules | grep -v /dist/
   ```

   It also lists the compose `image:` reference — the eighth place, and the one that is *not* a
   "version field" (hence the miscount this line used to carry: it said six). Do **not** update
   that one here; it is replaced whole at step 3, once the digest exists.
   Going to stable means **dropping the `-dev.N` suffix**: `0.67.0-dev.4` → `0.67.0`. Turn the
   `## Unreleased` section into the `## X.Y.Z` section per §0b below — a test asserts the newest
   released section matches the running version, so a forgotten entry fails the build rather
   than shipping silently.

   Merge `dev` → `main` carrying that bump. `docker-compose.yml` is the one file that conflicts,
   by design; resolve it to `main`'s form and **leave the PREVIOUS release's reference completely
   intact — tag and digest together**, e.g. keep `:0.66.1@sha256:<0.66.1's digest>` untouched
   while `manifest.yaml` already says `0.67.0`.

   That looks inconsistent and is deliberately so: it is *accurate*. The pair names the image
   that is actually pinned. The `channel` job only requires main to be digest-pinned and
   non-prerelease, so it passes. **What you must never write is a new tag beside an old digest**
   (`:0.67.0@sha256:<0.66.1's digest>`) — that pairing is a lie, and it is the exact bug in the
   box below. Replace the whole reference in one go at step 3, once the real digest exists.
2. **Push `main` and let CI publish the image.** Then fetch the **manifest-list** digest of the
   published image (not a per-arch one — a per-arch digest pins amd64 only and breaks every Pi).

   `main` is the **only** publisher of a stable image: `build-image.yml` deliberately does not
   build on `v*` tags. It must not, because these builds are **not reproducible** — BuildKit
   stamps `created` into the image config, so rebuilding an identical tree yields a different
   digest (`:0.66.1` went out twice, with two digests). A tag build would therefore republish
   `:X.Y.Z` over the digest pinned at step 3 and invalidate it on every single release.
3. **Commit the real `@sha256` pin to `docker-compose.yml`.** That commit must touch compose and
   nothing else: `build-image.yml`'s `paths-ignore` excludes it, so it publishes nothing and
   cannot invalidate the digest it just pinned. Confirm no `Build image` run appears for it.
4. **Tag `v<version>` at the digest-pin commit from step 3 — not the commit before it.** The
   release commit and the digest-pin commit are adjacent, and tagging the release commit "because
   that's the release" is off by exactly one. That parent is the commit whose compose still names
   the *old* digest, so the tag ends up on the one tree in the whole repository that is wrong.

   Tag it explicitly rather than relying on where `HEAD` happens to sit:

   ```sh
   git tag -a v<version> <digest-pin SHA> -m "…"     # not `git tag v<version>` on a stale HEAD
   git rev-list -n1 v<version>                        # must print the digest-pin SHA
   ```
5. **Publish the GitHub release.** A tag is *not* a release.

   ```sh
   gh release create v<version> --verify-tag \
     --title "OpenMasjid Display <version> — <the headline>" \
     --notes-file <notes>.md
   gh release view v<version>            # must print your notes, draft:false
   ```

   **Why this is a step and not a nicety: OpenMasjidOS shows the admin these notes as "What's
   new" after it has updated the app in the background.** So a tag with no release means a
   masjid's screens get new software and the person responsible for them gets no explanation —
   which is worse than a silent update, because they can see *that* something changed. This was
   missed for `v0.70.0` and had to be published afterwards; at the same moment four of the five
   OpenMasjid apps had no release for their newest tag, and two had never published one at all.
   It keeps happening because the chain used to stop at the tag.

   **There are TWO "What's new" surfaces and they must agree.** The in-app one is
   `CHANGELOG.md`, which ships inside the image and is parsed by `/api/changelog` (§0b). The
   platform's is *this* release body, fetched from GitHub. Write the release as the fuller,
   friendlier telling of the same `## X.Y.Z` section — never a contradiction of it, and never
   a paste of `git log`.

   Write it **for a masjid volunteer**: what they can now do that they could not, what got
   fixed, and — say this explicitly — that updating is all they need to do. `##` sections, plain
   language, point at where a thing lives in the UI ("Screens → Add screen"). `gh release view
   v0.69.0` is the house style. `--verify-tag` is there so you cannot publish notes against a
   tag that does not exist, which silently creates one on the default branch instead.
6. Propose the catalog change in **OpenMasjidAPPS** — §0c below, which is a PR against its `dev`,
   never a push to its `main`.
7. **Verify it actually shipped.** All three checks, every time — they fail in different ways:

   ```sh
   gh release view v<version>                                   # notes are live, not a draft
   gh release view v<version> --json assets --jq '.assets[].name'
     # must list openmasjid-screen-v<version>.tar.gz and SHA256SUMS — `release-bundle.yml`
     # attaches them on `release: published`, and every standalone Pi installs and updates from them
   curl -fsSL https://raw.githubusercontent.com/OpenMasjid-Solutions/OpenMasjidAPPS/main/catalog.json \
     | grep '"display"' -A 30 | grep '"version"'                # what STABLE actually serves
   ```

   The bundle check exists because 0.71.0 first went out without one: the job stopped before
   building anything, and the standalone install ended with "This release may not carry one yet".
   If it is missing, re-run *Release bundle* by hand with the tag — it builds from the TAG's tree
   whichever branch it is started from.

   **A merged PR against the catalog's `dev` is not shipped.** `main` moves only when a catalog
   maintainer cuts a release (§0c), so if that second command still reports the old version, your
   half is complete and you are waiting on them — **report exactly that** rather than calling the
   release done or assuming it failed. When it does report the new version, check the `commit:` on
   the catalog's `main` is the digest-pin SHA from step 3; anything else means a masjid is being
   offered a different tree than the one you tagged.

> ### ⚠ Tag the digest-pin commit, not the commit before it
>
> **The tag must point at a commit whose `docker-compose.yml` already carries the digest of the
> image that version publishes.** Tag earlier and the tag advertises the new version number over
> the *previous* release's bytes, so anyone who pins the tag ships the wrong code under the right
> name. **This has now happened three times** — most recently `v0.67.0`, whose tagged commit
> carries `@sha256:3a789623…`, which is 0.66.1's image.
>
> Note the shape of the mistake: it is **off by one commit**, not off by a step. The release
> commit — the version bump, the merge, the changelog — *feels* like the thing to tag, and it is
> the immediate parent of the digest-pin commit. Tag it and everything looks right: the tag exists,
> the version matches, the image is fine. The only thing wrong is the digest one commit further
> down. So the check is not "did I tag after publishing" but **"does `git rev-list -n1 v<version>`
> print the digest-pin SHA?"**
>
> The third time was this file's fault: the chain used to say *"the digest doesn't exist yet — use
> the previous release's temporarily"*, tag at step 3, and repin at step 5. Following it exactly
> produced the bug. The order above is the fix — **publish, pin, then tag** — and there is no
> "temporarily" any more. If you find yourself typing a digest you did not just read out of the
> registry for *this* version, stop.
>
> Check the local tag **before** pushing it — after the push the image is already published under
> it, and a red CI run is all that is left to tell you:
>
> ```sh
> git rev-list -n1 v<version>                                              # the digest-pin commit?
> git show v<version>:docker-compose.yml | grep -oE 'sha256:[0-9a-f]{64}'  # must equal…
> # …the digest GHCR serves for :<version>
> ```
>
> `verify-release-tag.yml` asserts the same thing on every `v*` tag — it compares the digest
> pinned in the tagged tree against what GHCR actually serves for that version, and fails when
> they differ. It builds and publishes nothing, so pushing the tag cannot disturb the pin. It is a
> backstop, not the guard: getting the SHA right at `git tag` is the actual fix, and the local
> check above costs nothing.

Every push to `main` republishes `:<version>` and `:latest`, so a published version tag is
**not** immutable (DISPLAY-010, [`docs/audit/ACTION_REQUIRED.md`](docs/audit/ACTION_REQUIRED.md)
§4). The `@sha256` pin is the only thing protecting existing installs. Never remove it.

Then return to `dev`, merge `main` back, restore compose to the **dev** form (the merge carries
main's digest-pinned line across), set the next prerelease (`0.68.0-dev.1`) across the same 7
fields plus the compose reference, re-open an empty `## Unreleased` in `CHANGELOG.md`, and keep
working there.

That last step is not tidying. **OpenMasjidAPPS only accepts a dev entry that is at or *ahead of*
the stable release**, so a `dev` branch left behind the version it just released makes the dev
catalog silently fall back to stable — the dev channel stops testing anything while looking
perfectly healthy.

---

## 0c. The catalog is somebody else's `main` — you may only propose

Publishing the image is not the release. **OpenMasjidOS installs from `catalog.json` in
[OpenMasjidAPPS](https://github.com/OpenMasjid-Solutions/OpenMasjidAPPS), and stable moves only
through a catalog release run by a catalog maintainer.** That repo has its own branching policy,
and it is not ours to override — being told "merge to main" *here* authorises nothing there.

**What we may do — and the whole of it:**

Open a **pull request against `OpenMasjid-Solutions/OpenMasjidAPPS`, base branch `dev`**, changing
**only this app's own entry** in `registry.yaml`:

```yaml
  - id: display
    ref: v0.67.0                                       # the tag just published — the human label
    commit: <40-char SHA of the TAGGED commit>         # what is actually fetched
```

- `commit:` is what the catalog builder fetches; `ref:` is only a label for humans. Get it with
  `git rev-list -n1 v<version>` — and if §0 step 4 was done right, that **is** the digest-pin
  commit, which is the whole point of tagging that commit rather than its parent.
- **If `ref:` and `commit:` ever disagree, pin the commit that carries the correct digest**, and
  say so in the PR. A wrong `commit:` ships the wrong build to every masjid; a stale `ref:` is
  only a mislabel. (That is the state `v0.67.0` is in: `commit:` names the digest-pin commit,
  `ref:` names a tag one commit behind it.)
- Touch no other app's entry, and never hand-edit `catalog.json` — it is generated, and
  `build-catalog.yml` regenerates and commits it per channel.

**Then stop.** Do not push to the catalog's `main`. Do not merge the catalog's `dev` into its
`main`: the two branches legitimately hold **different builds of `catalog.json`** (dev channel vs
stable channel), so merging them is not a fast-forward of the same content — it publishes dev
builds to every masjid. A catalog maintainer runs the release that moves `main`.

Until that happens, **the stable catalog keeps serving the previous version**, and that is the
correct state to report — "released" means the tag and image exist, not that masjids are being
offered it.

### The dev channel needs none of this

`registry.yaml`'s `dev_ref: dev` tracks our `dev` branch on its own and rebuilds hourly (plus
whenever `build-image.yml` dispatches a rebuild). Nothing has to be proposed, reviewed or merged
in the catalog for a dev build to reach the people who opted into it. Two things are required of
us, and they are the ones in §0's dev rules:

1. keep the prerelease version (`X.Y.Z-dev.N`) and the version-tagged image current, and
2. **publish the image before pushing the version bump** — the catalog pins an exact tag, so an
   entry that lands before its image exists is a pull failure on a real masjid's screen.

---

## 0b. The changelog has two audiences — write for both

`CHANGELOG.md` ships **inside the image** (the Dockerfile copies it, `/api/changelog` parses it,
and the panel's account menu renders it as *"What's new"*). So it is not a developer artefact:
a masjid admin whose app was updated in the background by OpenMasjidOS reads this file to find
out what changed. That is the whole reason it exists offline.

**It is one of two places that admin is told, and the other is the GitHub release** — OpenMasjidOS
surfaces the release body as its own "What's new". Same audience, same release, two renderings:
the `## X.Y.Z` section here is the condensed record that travels with the image, and the release
body is the fuller telling for someone deciding what changed. Neither may contradict the other,
and publishing the release is step 5 of the chain in §0 — not an afterthought.

Two sections, two jobs, and **they are not written to the same standard**:

### `## Unreleased` — on `dev`, and it is the working log

The top section is always `## Unreleased`. **Every dev change gets an entry there, not just the
notable ones** — fixes, small behaviour changes, dead code removed, a CI gate added, a doc
correction. Write it when you make the change, in the same commit, in plain language. Be
specific: *what changed, and what someone would notice.* "Fixed a bug" is not an entry.

Why everything, when the release only tells the headline story: the section IS how the release
notes get written. A change that was never written down is a change nobody remembers at release
time, and the alternative — reconstructing three weeks of work from `git log` while cutting a
release — is exactly how a real fix goes unmentioned and an admin never learns their problem
was solved.

### `## X.Y.Z` — on a release to `main`, and it is **major changes only**

When Hasan says *"merge to main"*, the `## Unreleased` section is **condensed** into the new
`## X.Y.Z` heading. Keep only what a masjid would actually want to be told: new features,
behaviour they will see on a screen or in the panel, fixes to things that were visibly wrong,
security fixes worth naming. Drop the internal detail — refactors, test scaffolding, CI
plumbing, comment corrections, dead code.

This is a **rewrite, not a copy**. Several `Unreleased` lines usually collapse into one sentence
about the thing they add up to. The released section is read by someone standing in a masjid
office wondering whether to click Update, and a wall of internal churn buries the one line that
answers that.

**Rules that hold for both:**

- Newest section first; `## Unreleased` above every released section.
- No ticket numbers, commit hashes, branch names or internal jargon — an admin is reading it.
- Never rewrite a released section after it ships; a masjid running that build reads it as-is.
- After the release, open a fresh empty `## Unreleased` on `dev`.
- The parser (`server/src/changelog.ts`) is deliberately small and covers only the constructs
  this file already uses: `##` headings, `-`/`*` bullets, plain paragraphs, and `###` subheadings.
  Its tests parse the **real** file, so an exotic construct fails the build rather than silently
  vanishing from the panel.

---

## 1. What we are building (one paragraph)

**OpenMasjidDisplay** is an app for
[OpenMasjidOS](https://github.com/OpenMasjid-Solutions/OpenMasjidOS) that drives the screens in a
masjid: prayer timetables, camera feeds, and HDMI output — to decoder boxes over **RTSP**, to a
browser on any television, and to **Raspberry Pi** screens that draw the timetable and open cameras
themselves, either managed by a display server or running entirely on their own. The server runs
as **one Docker container** (a `server/` + `web/` split); the Pi agent runs on the Pi without
Docker. It is configured via the platform, looks and feels like the rest of the OpenMasjid family,
and is the **reference implementation** that other OpenMasjid apps (e.g. OpenMasjidDonations) copy
their structure from.

---

## 2. Licensing & headers — non-negotiable (read first)

This repository is **AGPL-3.0-only** and **every contribution is bound by the Contributor License
Agreement** ([`CLA.md`](CLA.md), enforced by [`.github/workflows/cla.yml`](.github/workflows/cla.yml)).
**This is a hard rule for all future work** — *every line written here is AGPL-3.0 and CLA-covered:*

- **Every new source file MUST begin with the SPDX header**, in the right comment syntax for its type,
  followed by `Copyright (C) 2026 OpenMasjid-Solutions`:
  - `.ts` / `.tsx` / `.js` / `.cjs` / `.mjs` / `.css`: `// SPDX-License-Identifier: AGPL-3.0-only`
  - `.yml` / `.yaml` / `.sh` / `Dockerfile`: `# SPDX-License-Identifier: AGPL-3.0-only`
  - `.md` / `.html`: `<!-- SPDX-License-Identifier: AGPL-3.0-only -->`
- **Never** remove or alter an existing SPDX header.
- **Never** add code, assets, or dependencies under a license incompatible with AGPL-3.0. In
  particular, **never copy from umbrelOS / `umbrel-apps`** (PolyForm-Noncommercial) — reimplement
  from behaviour.
- The CLA keeps the **public tree AGPL-3.0** while letting **OpenMasjid-Solutions** also offer
  commercial/dual licenses; contributors keep their copyright. Contributors sign once, automatically,
  on their first PR (the CLA bot → reply *"I have read the CLA Document and I hereby sign the CLA"*).
- The `manifest.yaml` `license:` field is **AGPL-3.0-only** for this app.
- Include a visible **"Source code"** link to this repo in the admin UI (AGPL §13 network clause).

See [`CONTRIBUTING.md`](CONTRIBUTING.md) for the full contribution + signing flow.

---

## 3. Structure & conventions

- **`server/`** — the backend (Node + TypeScript): platform single-sign-on + theme/accent
  matching done **server-to-server** (never trusting the browser, with a local-password fallback),
  RTSP/stream handling with a scheme allowlist, least-privilege posture.
- **`web/`** — React + Vite + TypeScript, styled with the OpenMasjidOS design tokens (dark default,
  WCAG AA, RTL-ready, honors `prefers-reduced-motion`). `shell.tsx` is the top bar and rail, `console.tsx`
  the list pages; both follow OpenMasjidOS's `packages/ui/src/console`, so change them there first.
- **`server/src/pi/`** — the Raspberry Pi agent. `npm run build:agent` bundles it into
  `server/assets/pi/agent.js` (git-ignored), which the server serves at `/pi/agent.js`. The Pi's
  installer is `server/assets/pi/install.sh`, with the root-owned helpers beside it; `pi.sh` at the
  repo root is the bootstrap for a standalone screen, fetching the release bundle from GitHub.
  `docs/PI_ADOPTION.md` and `docs/PI_STANDALONE_DESIGN.md` hold the boundaries.
- One-container `Dockerfile`; `docker-compose.yml`, `manifest.yaml`, `icon.png`, and `screenshots/`
  follow the OpenMasjidAPPS catalog contract (see
  [`OpenMasjidAPPS/docs/BUILDING_AN_APP.md`](https://github.com/OpenMasjid-Solutions/OpenMasjidAPPS)).
- Don't weaken the security invariants noted in the code (stream-scheme allowlist, ffmpeg's
  `-protocol_whitelist` + array-form `spawn`, audience-bound tokens, scrypt + constant-time
  compare, server-to-server SSO verification, the `/api/setup` guard under a reachable platform).
- **Before a PR, run what CI runs** — anything less is a weaker signal than it looks:

  ```sh
  cd server && npm run build && npm run typecheck:tests && npm test && npm audit --audit-level=high
  cd web    && npm run build && npm run typecheck:tests && npm test && npm audit --audit-level=high
  sh server/assets/pi/update.test.sh   # from the repo root: the Pi self-updater (fails on Windows' MSYS curl; CI is Linux)
  ```

  `server/tsconfig.json` **excludes `**/*.test.ts`** so tests never reach `dist/` or the image,
  which means `npm run build` typechecks none of them — and the runner (tsx) strips types without
  checking. `npm run typecheck:tests` (`tsconfig.check.json`) is the only thing that compiles
  them; it caught a live assertion reading a property that isn't on the type the day it was
  added. `web`'s build is `tsc --noEmit && vite build`, so it typechecks as it bundles — but not
  its tests, which `web/tsconfig.json` excludes; `web`'s own `typecheck:tests` covers them, and
  `npm test` runs them under node:test (+ jsdom where a test needs a DOM).

  A new **server** test file must be added to `server/package.json`'s `test` script —
  `testFileCoverage.test.ts` fails the build otherwise. Web tests are picked up by a glob.

When this file and the actual code disagree on a mechanism, **read the code and follow it**, then fix
this file.

---

## 4. Security invariants — DO NOT REGRESS (v0.39.0 sweep)

- **`/api/setup` never gives an OpenMasjidOS install its first password, reachable or not.** Under SSO
  the admin signs in through the dashboard and never sets a local password, so `store.db.admin` stays
  null for the life of the deployment — an unguarded `/api/setup` is therefore permanently open =
  unauthenticated admin takeover (attacker can then repoint RTSP sources / reconfigure every screen).
  It answers **403** while the platform is reachable and **503 while it is not**; only a caller the
  platform itself confirms may set one. The old "recovery during an outage" handed the panel to
  whoever on the network asked first. `omosInstall()` (platform address OR secret present) decides,
  not `ssoConfigured()`, so a half-configured install stays closed too. A password saved earlier still
  signs in on the LAN; a masjid that has left OpenMasjidOS removes those two variables. Standalone
  behaviour is unchanged. Pinned in `remoteAccess.test.ts`.
- **Media pipeline:** keep the stream-scheme **allowlist** (`validate.ts`), ffmpeg's
  **`-protocol_whitelist`** of stream protocols only, and **array-form `spawn`** (never build an
  ffmpeg/gstreamer command by string-interpolating a stream URL) — together those stop SSRF,
  local-file reads and argument injection via a crafted source. The two lists must agree: a
  protocol the app accepts but ffmpeg refuses is a source that saves fine and then silently
  won't play. The whitelist may grow to cover a **stream** protocol, never `file:`/`http:`/`concat:`.
- **SSO is an identity assertion, not a credential** — verify it server-to-server against the
  platform; never trust a browser-supplied identity. Keep the audience-bound tokens, and keep
  **`redirect: 'error'`** on every outbound Fabric fetch — that is the actual SSRF guard there,
  stopping a compromised or misconfigured platform from bouncing us (and our per-app secret) at
  some other internal host. (`isPrivateHost()` next to it is *not* that guard: it only decides
  whether to warn that the secret is crossing a public network in cleartext.)
- Behind the OS proxy you may trust `X-Forwarded-*` **only because the platform's ingress now
  sanitises them** — never trust them when the app is reached directly.
- **The control panel from outside: everything under `/<basePath>`, and OpenMasjidOS is the only
  way in.** Through the tunnel the app is `https://<apps' hostname>/<basePath>/…`, the prefix is
  not stripped, and the hostname's root is the dashboard. `api.ts` `panelPrefix` strips it once,
  AFTER the routes that take their own optional prefix (fabric, volunteer, pi, `/s/`, `/w/`) —
  moving it above them would route `/<basePath>/fabric/commands/run` to the command handler. The
  page gets the prefix from `httpio.ts` `pageUnderBase` (`window.__OMD_BASE__`), the bundle from
  `web/src/base.ts`, and asset URLs built inside the JS from `renderBuiltUrl` in
  `web/vite.config.ts`; an absolute URL that skips them reaches the dashboard. Three rules hold
  it safe, each pinned in `remoteAccess.test.ts`:
  - **`/api/login` and `/api/setup` answer only a RAW request target equal to the root path**
    (`rawPath`, as the Fabric routes do), so nothing the tunnel delivers — prefixed, `..`,
    `%2e%2e` — reaches a password. Before this, `/display/%2e%2e/api/login` reaching us unnormalised
    signed in with the local password. `/api/session` reports `passwordSignIn: false` there, and the
    page shows "open it from your OpenMasjidOS dashboard" instead of a password box.
  - **A session cookie set under the prefix has `Path=/<basePath>`**, never `/`: every app on the
    tunnel hostname shares it and the platform forwards our cookies to the others, so a `Path=/`
    cookie could be replayed at our API by any of them. Sign-out under the prefix clears both.
  - **The prefix is a plain `/[a-z0-9-]{1,80}` segment** wherever it reaches a page, a cookie or a
    URL — checked again at each, so no request text is ever written into HTML.

  Know the limit of this, too: through the tunnel every OpenMasjid app shares ONE origin, so
  `Path=/<basePath>` keeps our cookie out of the other apps' SERVERS but not out of script running on
  their pages — that script can make same-origin requests that carry it. Only an origin per app
  (a subdomain) closes that, and it is the platform's to do.
- **A change from another site is refused, and so is the live socket** (`httpio.ts`
  `fromAnotherSite`, pinned in `remoteAccess.test.ts`). On the LAN every other app on the same
  OpenMasjidOS box is the same *site* on another port, so `SameSite=Lax` still sends our cookie with
  its requests. Authenticated non-GET requests and the `/ws` and terminal-viewer upgrades are refused
  when the browser labels them `same-site` or `cross-site`; no header (the platform, a device) is left
  to its own authentication. Don't widen it to refuse a missing header — that is every non-browser.
- **Sign-in limiters read the body FIRST, then check, verify and record with no `await` between**
  (`/api/login`, `/api/volunteer/login`, the Pi's `/api/login` and `/api/setup`). With the read in the
  middle, a burst of guesses all passed the check before the first failure counted — measured, a
  hundred wrong volunteer PINs at once were all tried. The Pi's setup code and the volunteer PIN also
  have a cap across ALL addresses (`WrongGuessCap`: 20 wrong per 10 minutes, and 30 per hour),
  because one machine can mint IPv6 addresses without end.
- **A waiting screen's pairing code is never shown in the dashboard.** Typing it off the television
  is the proof that whoever adds a screen can see it; `/api/pi/devices` omits it.
- **MediaMTX takes PUBLISH from loopback only** (the `MTX_AUTHINTERNALUSERS_*` lines in the
  Dockerfile). Its stock config lets anyone publish and take over a path, and 8554 is open to the LAN
  — anyone who learnt a timetable's id could replace every screen's picture. Those overrides are
  positions in MediaMTX's default list, so `mediamtxConfig.test.ts` fails on any MediaMTX version
  bump until somebody re-verifies: publish from another host → 401, a read from one → plays.
- **There are exactly THREE inbound Fabric routes, and they are different trust boundaries** sharing
  the `/fabric/` prefix. That prefix is not a permission. All are authenticated the same single
  way — by the caller presenting **our own** `OPENMASJID_APP_SECRET` back to us, constant-time
  compared, length-checked first — and everything else about them differs. The shared primitives
  live in `fabricInbound.ts`; **what they must never share is a handler or a caller rule.**
- **`POST /fabric/commands/run`** (v0.69.0) is the PLATFORM calling *us* to run an admin's WhatsApp
  command, with no session cookie, and **it is the only inbound route that can write prayer times**.
  Three things hold it shut and all three are load-bearing:
  - **Both headers, never one.** `X-OpenMasjid-App-Secret` must equal our own `OPENMASJID_APP_SECRET`
    **and** `X-OpenMasjid-Caller-App` must be exactly `omos:platform` — a value no app id can be,
    since the colon is outside the app-id charset. The secret alone is not enough: anything that
    ever learned it could otherwise drive the wizard.
  - **The exact path, plus no forwarding headers.** Not registering the tunnel's `/<basePath>/…`
    form is *most* of the LAN-only enforcement, but **not all of it**, and the difference has bitten
    once: the router derives `pathname` with `new URL()`, which **normalises**, so
    `/display/../fabric/commands/run` collapses onto the bare path and matches. This route closes
    that by refusing any request carrying `x-forwarded-*`/`forwarded` — the platform builds its
    header set from scratch, so a genuine call never has them. Keep both tests.
  - **Only the platform may send a large body.** `slides-add` carries a picture, so `bodyLimit` checks
    the headers BEFORE the body is read; everybody else still gets 8 KB. The picture is judged by its
    bytes (JPEG, PNG, WebP), then redrawn by ffmpeg with `-protocol_whitelist pipe` and a named
    demuxer, never stored as it came: that is what strips a phone photo's location.
  - **The Iqamah wizard writes nothing before `save`.** The exchange can end without us (idle, turn cap, an exit
    word, a new `!` command) and we are never told, so a half-answered flow must leave a draft that
    expires, never a partial change.
- **`POST /fabric/timetable/{list,get,logo}`** (v0.70.0) is ANOTHER APP — OpenMasjidCompanion
  first — reading this masjid's prayer times through the platform's app-to-app broker, the
  `timetable` capability in `manifest.yaml`'s `fabric.provides`. `fabricTimetable.ts`, and see
  `docs/USING_THE_FABRIC.md` §8. What holds here:
  - **Read-only, and asserted rather than intended.** Nothing in the module calls `store.update`
    **or any fs writer** — it reads the disk for the logo, so "read-only" has to mean the disk
    too — and a test reads the file to prove both. A provider that can write turns a leaked
    secret into an attacker repointing every prayer time in the masjid.
  - **`logo` serves RASTER ONLY, by allowlist** (`image/png`, `image/jpeg`, `image/gif`), and the
    type comes from `sniffImageMime`'s magic bytes, never the file extension — so an SVG saved as
    `logo.png` is still refused. SVG is excluded on purpose even though the screens render it:
    it is a script container, and this image becomes an app icon on a phone after a consumer has
    parsed and re-encoded it. Never turn that allowlist into "anything but SVG".
  - **The path is the authorisation.** The broker maps `…/app/display/<capability>/<method>` onto
    `/fabric/<capability>/<method>`, so the capability the admin granted **is** the path segment and
    one grant cannot reach another's handler. The grant list stays with the platform; **never keep a
    second copy** — it would only drift, and it would fail closed and silently the first time the
    platform used a caller id we had not thought of. Hence the caller header is checked for **shape
    only**: it is required (a genuine broker call always has one) and logged, but it is not a
    security control, because anything holding the secret can spell it however it likes.
  - **LAN-only is enforced on the RAW request line**, not on `pathname` and *not* by refusing
    `x-forwarded-*`. The commands route's header test does not transfer: the broker **is** a proxy,
    so if it ever adds `X-Forwarded-For` that route would be dead on arrival, silently, and only on
    a real box. Comparing the raw target instead is strictly stronger — `%2e%2e`, `.%2e`, an
    absolute-form target, a protocol-relative `//host/…`, and a backslash **all** normalise onto the
    route, and none of them can be spelled with the raw target equal to the bare path. The table is
    in `fabricInbound.ts` and pinned in `fabricTimetable.test.ts`. **Never "simplify" that check to
    `new URL(...).pathname`** — that is the very normalisation it exists to undo, and it reopens
    every row at once.
  - **Bounded, because this process also draws the screens.** `days` is capped at 45 *server-side*
    (400, never a clamp) and the route has its own socket-keyed 60/min limiter. Every day is a fresh
    solar computation in the same process as the 1 fps render loop. `logo` is capped at 175 KB
    decoded, **derived** from the broker's 256 KB ceiling (base64 costs a third more) rather than
    picked — over the ceiling the answer arrives truncated, which is a corrupt image that nothing
    in the chain reports as corrupt. Re-derive the arithmetic if you ever raise it; a test does.
  - **`widget.enabled` is the wrong gate here and must not be copied.** It governs whether the
    masjid publishes times on their own *website*; this is a different, admin-granted, same-box
    channel. Applying it would hide timetables the admin meant to share — and dropping it from the
    *public* `/w/<id>` route would expose ones they never published.
- **`POST /fabric/topology/snapshot`** is the OpenMasjidOS dashboard reading what is on every screen,
  the `topology` capability. `fabricTopology.ts`, and `docs/USING_THE_FABRIC.md` §9. Read-only, same
  envelope as the timetable, except that a refusal is 401 (its contract says so). Three things hold:
  - **Only `omos:platform` may call it**, checked exactly as the commands route does. The names of
    cameras and rooms describe the building, so no other app gets them, whatever it was granted.
  - **A source's address leaves only through `maskLink`**, which keeps the scheme, host and port and
    hides everything else, whole path included. Never send `source.url`, and never log a device name.
  - **"Offline" needs evidence.** With the video server down every screen that should be on is
    `unknown`, and stays so for 90 seconds after it returns unless it is seen pulling. A camera is
    `no-picture` only once a screen that is on has waited 90 seconds for it.
- **WhatsApp is queued, never sent.** `202 {queued:true}` means accepted for later delivery. The 202
  now carries an `id` and `/api/fabric/whatsapp/status/<id>` answers `queued`/`sent`/`failed`/
  `expired` (OpenMasjidOS **0.51.1+**, advertised as `outcomes` — absent must read as false; per-app
  history from **0.51.1-dev.8**). Even `sent` means "handed to WhatsApp": there is no delivery receipt
  anywhere and nothing may claim one. **A verdict we could not obtain — a 404, a timeout, an older
  platform — is not a failure**; treating it as one re-announces a change the group already has.
  **Keep asking for as long as the platform will answer** (**7 days**, `WA_OUTCOME_WINDOW_MS` —
  deliberately longer than the platform's own 24h outcome retention, because the platform now HOLDS
  messages while the WhatsApp link is down and releases them when an admin re-links, so a verdict can
  arrive days later; a test floors it at 3 days): `expired` is
  the verdict that re-opens a retry, and an entry left `queued` reads as *handled*, so giving up early
  strands the announcement silently and for ever.
- **The platform no longer paces us, so this app has to** (0.51.1 removed quiet hours, the caps, the
  cooldowns, the warm-up and the random gap). Ban risk still attaches to the masjid's *number*, it is
  shared by every app on the box, and a blocked number cannot be recovered. What holds here is
  structural and must stay that way: **one approved group and never a per-person send**, one message
  per Iqamah change deduped through the persisted log (where `sent` counts as handled just as
  `queued` does, or a confirmed message becomes a duplicate — **with one exception**: a `sent` the
  platform has since DISOWNED, `suspect === 'pending'`, is *not* handled and rejoins the ordinary
  paced path, because there the report of success is the thing that turned out to be wrong), five
  attempts thirty minutes apart timed
  from the *verdict*, one post in flight, and **no retry around a 202**. Never add a loop over a
  roster. Nothing auth-critical may ever go this way. Message bodies, captions and image bytes are
  never logged; the app's own log keeps event + group id + timestamp + the change's date + the
  platform's id.
- **Read `media`/`maxMediaBytes` from the platform before rendering a poster**, and never fall back to
  the caption alone: the caption is written to sit under an image and, delivered by itself, is an
  announcement with no timetable in it. Every media failure falls back to the full text notice.
- **An alert that fires on an EXTERNAL failure needs its own floor.** The screen-offline alert is the
  one of these this app has, and the shape is a decoder that FLAPS rather than one that dies: the
  notified flag latches, so a screen that stays down is reported once, but every recovery re-arms it —
  around 950 email-and-webhook pairs a day at a 90-second debounce. The platform gates on whether the
  admin wants that alert type, not on how often it arrives, and the per-recipient cooldown that used
  to absorb this class of thing was removed in 0.51.1. `ALERT_MIN_GAP_MS` in orchestrator.ts floors the
  DOWN alert only — a recovery can only follow a down alert already sent, and suppressing one would
  leave an admin believing a screen is dead. Delay such an alert, never drop it.
- **The Pi terminal is a ROOT shell, and that was a deliberate change.** It used to run as the
  screen's own unprivileged account under `NoNewPrivileges`, which made `sudo` unusable and
  `reboot` impossible — a debugging window rather than a terminal. It is now the whole machine, to
  match what OpenMasjidOS's own dashboard offers. Understand what that means before touching it: a
  stolen dashboard session is root on every screen the masjid owns. Four things hold it shut and
  all four are load-bearing:
  - **The panel mints, the device dials OUT.** Nothing connects to a Pi and no port is opened on
    one. The session is offered on the device’s own state poll and it opens the socket.
  - **The secret never reaches a browser.** `openShellSession` returns it so the API can put it on
    the COMMAND for the device; the panel is given the id alone. Single-use, and a wrong secret
    ends the session rather than allowing another try.
  - **Three clocks, on the server:** 60s to claim, 10 idle minutes, one hour maximum. The agent
    keeps its own backstop (`SHELL_SESSION_MAX_MS`) for a socket that wedges rather than closes.
  - **The spool still names verbs, it does not run strings.** The `shell-session` verb carries a
    session id, a one-time secret and a terminal size — never command text. That distinction is
    what keeps the rest of the closed verb set worth anything, and `piConsole.test.ts` asserts it
    in both directions: `shell` (which DOES carry a string) must never become a root verb, and the
    root terminal's arm must never interpolate a field from its request into a command line.
  Nothing about a session is ever logged — not the keystrokes, not the output, not a sample. The
  one-shot console (`shell`) is deliberately still unprivileged; it is the fallback for a screen
  whose agent is too old to offer a terminal, and the panel says so rather than letting it look
  broken.
