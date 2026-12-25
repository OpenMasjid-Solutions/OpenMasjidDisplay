// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/**
 * The panel a standalone screen serves for itself.
 *
 * This is the only inbound path to the device, and `/api/setup` is the one route on it that can
 * create an account — so the tests here are about the boundary rather than the feature: what is
 * reachable without a session, what it takes to claim an unclaimed screen, and what happens to
 * the code afterwards.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AgentConfig } from './agentConfig';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'omd-panel-'));
process.env.DATA_DIR = DIR;
// config reads DATA_DIR at import time, so store must load after it is set.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { Store } = require('../store') as typeof import('../store');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { createPiPanel } = require('./panel') as typeof import('./panel');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { PI_CAPABILITIES } = require('../capabilities') as typeof import('../capabilities');

const CODE = '04172580';
const WEB = path.join(DIR, 'web');
fs.mkdirSync(WEB, { recursive: true });
fs.writeFileSync(path.join(WEB, 'index.html'), '<!doctype html><title>panel</title>');
fs.mkdirSync(path.join(WEB, 'assets'), { recursive: true });
fs.writeFileSync(path.join(WEB, 'assets', 'app.js'), 'console.log(1)');
// A file OUTSIDE the bundle, for the traversal check.
fs.writeFileSync(path.join(DIR, 'secret.txt'), 'device token lives here');

interface Reply {
  status: number;
  body: string;
  headers: Record<string, unknown>;
  json: () => Record<string, unknown>;
}

/** One request through the handler, with no socket involved. */
function call(
  handler: ReturnType<typeof createPiPanel>,
  method: string,
  url: string,
  body?: unknown,
  cookie = '',
  ip = '10.0.0.5',
): Promise<Reply> {
  const chunks: Buffer[] = [];
  const headers: Record<string, unknown> = {};
  let status = 0;
  const res = {
    writeHead(code: number, h: Record<string, unknown>) {
      status = code;
      Object.assign(headers, h);
      return res;
    },
    setHeader(k: string, v: unknown) {
      headers[k.toLowerCase()] = v;
    },
    end(b?: Buffer | string) {
      if (b) chunks.push(Buffer.from(b));
      done();
    },
  } as unknown as ServerResponse;

  let done = (): void => {};
  const finished = new Promise<void>((r) => {
    done = r;
  });

  const listeners: Record<string, ((x?: unknown) => void)[]> = {};
  const req = {
    method,
    url,
    headers: { ...(cookie ? { cookie } : {}) },
    socket: { remoteAddress: ip, encrypted: false },
    on(ev: string, fn: (x?: unknown) => void) {
      (listeners[ev] ??= []).push(fn);
      return req;
    },
    destroy() {},
  } as unknown as IncomingMessage;

  const ran = handler(req, res);
  // Feed the body after the handler has attached its listeners.
  queueMicrotask(() => {
    if (body !== undefined) for (const fn of listeners.data ?? []) fn(Buffer.from(JSON.stringify(body)));
    for (const fn of listeners.end ?? []) fn();
  });

  return Promise.all([ran, finished]).then(() => {
    const text = Buffer.concat(chunks).toString('utf8');
    return { status, body: text, headers, json: () => JSON.parse(text || '{}') };
  });
}

/** A panel with its own store, reset per test. */
function panel(opts: { claimed?: boolean; code?: string | undefined; noDevice?: boolean } = {}) {
  const store = new Store();
  store.update((db) => {
    db.admin = null;
  });
  let cfg: AgentConfig = {
    server: '',
    deviceId: 'pi_a',
    deviceSecret: 's',
    setupCode: opts.code === undefined && !('code' in opts) ? CODE : opts.code,
  };
  // A stand-in for the Raspberry Pi: it records what it was asked for instead of writing a spool
  // file, so the tests are about what the ROUTE lets through rather than about nmcli.
  const asked: { action: string; wifi?: { ssid: string; psk: string } }[] = [];
  // What the agent's enrolment loop would be reporting. Mutable so a test can leave it stale,
  // which is the state this fixture exists to cover: the loop clears it a pass LATER.
  const link = { code: '', connected: false, status: '' };
  const handler = createPiPanel({
    store,
    linkState: () => link,
    readConfig: () => cfg,
    writeConfig: (next) => {
      // The real saveConfig MERGES, and drops `token`/`setupCode` when they are absent. The route
      // relies on that to clear a token, so the fixture has to behave the same way or the test
      // would pass against a writer the device does not have.
      cfg = { ...cfg, ...next };
      if (next.token === undefined) delete cfg.token;
      if (next.setupCode === undefined) delete cfg.setupCode;
    },
    webDir: WEB,
    screens: { getStatuses: () => [] },
    ...(opts.noDevice
      ? {}
      : {
          device: {
            id: 'tv_self',
            read: () => ({ net: { link: 'ethernet', ssid: '', hasWifi: true }, networks: [], wifiResult: undefined }),
            wifi: (action, wifi) => {
              asked.push({ action, ...(wifi ? { wifi } : {}) });
              return null;
            },
          },
        }),
  });
  if (opts.claimed) {
    store.update((db) => {
      db.admin = { hash: 'x', salt: 'y', createdAt: new Date().toISOString() };
    });
  }
  return { handler, store, config: () => cfg, asked, link };
}

// ── what is reachable without signing in ─────────────────────────────────────

test('an unclaimed screen says it needs setting up, and that a code is wanted', async () => {
  const { handler } = panel();
  const r = await call(handler, 'GET', '/api/session');
  assert.equal(r.status, 200);
  const j = r.json();
  assert.equal(j.needsSetup, true);
  assert.equal(j.authed, false);
  assert.equal(j.setupCodeRequired, true);
  assert.deepEqual(j.capabilities, PI_CAPABILITIES, 'the panel is told it is on a Pi');
});

test('the session never contains the code itself', async () => {
  // Knowing WHAT the code is, is the whole point of walking to the television.
  const { handler } = panel();
  const r = await call(handler, 'GET', '/api/session');
  assert.ok(!r.body.includes(CODE), r.body);
});

test('nothing else is reachable without a session', async () => {
  const { handler } = panel({ claimed: true });
  for (const [m, u] of [
    ['GET', '/api/state'],
    ['GET', '/api/timetables'],
    ['POST', '/api/timetables'],
    ['GET', '/api/anything'],
  ] as const) {
    const r = await call(handler, m, u);
    assert.equal(r.status, 401, `${m} ${u}`);
  }
});

// ── claiming the screen ──────────────────────────────────────────────────────

test('the right code and a password claim the screen', async () => {
  const { handler, store, config } = panel();
  const r = await call(handler, 'POST', '/api/setup', { code: '0417 2580', password: 'a-good-password' });
  assert.equal(r.status, 200, r.body);
  assert.ok(store.db.admin, 'the account exists');
  assert.ok(String(r.headers['set-cookie']).includes('='), 'and the session is handed over');
  assert.equal(config().setupCode, undefined, 'the code is spent');
});

test('a wrong code claims nothing', async () => {
  const { handler, store } = panel();
  const r = await call(handler, 'POST', '/api/setup', { code: '04172581', password: 'a-good-password' });
  assert.equal(r.status, 401);
  assert.equal(store.db.admin, null, 'no account was created');
});

test('a short password is refused, and the code is not spent by it', async () => {
  // Otherwise a typo in the password costs somebody a walk to the television.
  const { handler, config } = panel();
  const r = await call(handler, 'POST', '/api/setup', { code: CODE, password: 'short' });
  assert.equal(r.status, 400);
  assert.equal(config().setupCode, CODE, 'the code survives a rejected password');
});

test('two people claiming at once cannot both win', async () => {
  // The check for "is there an admin already" happens BEFORE the request body is awaited, and
  // an await yields. So two POSTs arriving together can both pass that check and both go on to
  // write an account — the second silently replacing the first, who keeps a session cookie for
  // a password that no longer works.
  //
  // Both callers need the right code, so this is not a takeover by a stranger. It is still the
  // kind of thing that is impossible to diagnose afterwards: one of two people setting up a
  // screen finds their password simply does not work.
  const { handler, store } = panel();
  const results = await Promise.all([
    call(handler, 'POST', '/api/setup', { code: CODE, password: 'first-password-x' }, '', '10.0.0.1'),
    call(handler, 'POST', '/api/setup', { code: CODE, password: 'second-password-x' }, '', '10.0.0.2'),
  ]);
  const ok = results.filter((r) => r.status === 200);
  assert.equal(ok.length, 1, `both requests were accepted: ${results.map((r) => r.status).join(', ')}`);
  assert.ok(store.db.admin, 'and one of them did create the account');
});

test('a screen already set up cannot be claimed again', async () => {
  const { handler } = panel({ claimed: true });
  const r = await call(handler, 'POST', '/api/setup', { code: CODE, password: 'a-good-password' });
  assert.equal(r.status, 409);
});

test('a screen with no code on disk cannot be claimed at all', async () => {
  // The dangerous state: an unclaimed panel with no secret in front of it is one anyone on the
  // network can take. Refusing is the only safe reading.
  const { handler, store } = panel({ code: undefined });
  const r = await call(handler, 'POST', '/api/setup', { code: '', password: 'a-good-password' });
  assert.equal(r.status, 403);
  assert.equal(store.db.admin, null);
});

test('guessing is rate-limited', async () => {
  const { handler } = panel();
  let sawLimit = false;
  for (let i = 0; i < 40; i++) {
    const r = await call(handler, 'POST', '/api/setup', { code: '00000000', password: 'a-good-password' }, '', '10.0.0.9');
    if (r.status === 429) {
      sawLimit = true;
      break;
    }
  }
  assert.ok(sawLimit, 'eight digits is only out of reach while guessing is slow');
});

test('guessing from many addresses is limited too, not only from one', async () => {
  // A machine on the network can give itself as many IPv6 addresses as it likes; with only a
  // per-address limit, each new one brought five more free guesses at a code that never changes.
  const { handler } = panel();
  const replies = [];
  for (let i = 0; i < 30; i++) {
    replies.push(await call(handler, 'POST', '/api/setup', { code: '00000000', password: 'a-good-password' }, '', `fd00::${i + 1}`));
  }
  assert.ok(replies.some((r) => r.status === 429), 'thirty addresses each guessed freely');
  const right = await call(handler, 'POST', '/api/setup', { code: CODE, password: 'a-good-password' }, '', 'fd00::999');
  assert.equal(right.status, 429, 'and a fresh address is held back too, while the window lasts');
});

test('guesses sent all at once are limited too, not only one after another', async () => {
  // The limiter was asked before the body was read, so every request in a burst passed the check
  // before the first failure was recorded: a hundred guesses at once were all tried, and the right
  // one after them let in. The real password goes last, after a burst no limit would allow.
  const { handler } = panel();
  await claim(handler);
  const ip = '10.0.0.77';
  const wrong = Array.from({ length: 40 }, () => call(handler, 'POST', '/api/login', { password: 'not-the-password' }, '', ip));
  const right = call(handler, 'POST', '/api/login', { password: 'a-good-password' }, '', ip);
  const replies = await Promise.all([...wrong, right]);
  const tried = replies.filter((r) => r.status === 401).length;
  assert.ok(tried <= 10, `${tried} wrong passwords were checked in one burst`);
  assert.equal(replies[replies.length - 1].status, 429, 'and the right one, sent after them, is not let in');
});

// ── what the panel boots from ────────────────────────────────────────────────

/** Claim the screen and return the session cookie, so the authenticated routes can be reached. */
async function claim(handler: ReturnType<typeof createPiPanel>): Promise<string> {
  const r = await call(handler, 'POST', '/api/setup', { code: CODE, password: 'a-good-password' });
  assert.equal(r.status, 200, r.body);
  const set = String(r.headers['set-cookie'] ?? '');
  return set.split(';')[0];
}

test('a signed-in panel gets the same payload shape the server sends', async () => {
  // The panel is one app on both hosts, so it is written against one shape. These are the keys
  // it boots from; a missing one is a page that renders empty with nothing in the console.
  const { handler } = panel();
  const cookie = await claim(handler);
  const r = await call(handler, 'GET', '/api/state', undefined, cookie);
  assert.equal(r.status, 200, r.body);
  const j = r.json();
  for (const k of ['settings', 'timetables', 'sources', 'tvs', 'schedules', 'themes', 'hadithDefaults', 'statuses', 'rtsp', 'volunteer', 'serverNow']) {
    assert.ok(k in j, `missing ${k}`);
  }
});

test('the state says plainly that this device serves no RTSP and has no platform', async () => {
  // Not cosmetic: a screen that advertised an RTSP port would be inviting somebody to point a
  // television at a stream this device does not publish and never will.
  const { handler } = panel();
  const cookie = await claim(handler);
  const j = (await call(handler, 'GET', '/api/state', undefined, cookie)).json();
  assert.deepEqual(j.rtsp, { port: 0, transport: 'tcp' });
  assert.equal(j.omosBase, '');
  assert.deepEqual(j.volunteer, { pinSet: false, port: 0 });
});

// ── pictures ─────────────────────────────────────────────────────────────────

/** A real 1x1 PNG, because the type is decided by the BYTES and a fake would be refused. */
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('a logo can be uploaded, and the timetable then names it', async () => {
  const { handler, store } = panel();
  const cookie = await claim(handler);
  const id = store.db.timetables[0].id;
  const r = await call(handler, 'POST', `/api/timetables/${id}/logo`, { data: PNG }, cookie);
  assert.equal(r.status, 200, r.body);
  assert.ok(store.db.timetables[0].logoImage, 'the timetable points at the stored file');
  const gone = await call(handler, 'DELETE', `/api/timetables/${id}/logo`, undefined, cookie);
  assert.equal(gone.status, 200);
  assert.equal(store.db.timetables[0].logoImage, '', 'and removing it clears the reference');
});

test('the picture type comes from the bytes, not the name the browser gave it', async () => {
  // A browser types a data URI from the file EXTENSION, so a text file called logo.png arrives
  // claiming to be a PNG. resvg would then pick its decoder from that lie and draw nothing.
  const { handler, store } = panel();
  const cookie = await claim(handler);
  const id = store.db.timetables[0].id;
  const lying = `data:image/png;base64,${Buffer.from('this is not a picture').toString('base64')}`;
  const r = await call(handler, 'POST', `/api/timetables/${id}/logo`, { data: lying }, cookie);
  assert.equal(r.status, 400, r.body);
  assert.equal(store.db.timetables[0].logoImage, '', 'nothing was stored');
});

test('an upload needs a session like everything else', async () => {
  const { handler, store } = panel();
  await claim(handler);
  const id = store.db.timetables[0].id;
  const r = await call(handler, 'POST', `/api/timetables/${id}/logo`, { data: PNG });
  assert.equal(r.status, 401);
});

test('announcement pictures add, list and remove one at a time', async () => {
  const { handler, store } = panel();
  const cookie = await claim(handler);
  const id = store.db.timetables[0].id;
  await call(handler, 'POST', `/api/timetables/${id}/announcements`, { data: PNG }, cookie);
  await call(handler, 'POST', `/api/timetables/${id}/announcements`, { data: PNG }, cookie);
  const images = store.db.timetables[0].announcements?.images ?? [];
  assert.equal(images.length, 2, 'both were kept — each announcement is its own file');
  assert.notEqual(images[0], images[1], 'and they are different files');
  const r = await call(handler, 'DELETE', `/api/timetables/${id}/announcements/${encodeURIComponent(images[0])}`, undefined, cookie);
  assert.equal(r.status, 200);
  assert.deepEqual(store.db.timetables[0].announcements?.images, [images[1]], 'only the named one went');
});

// ── sound ────────────────────────────────────────────────────────────────────

test('each slot can be played back as a WAV, the built-in beep included, and only signed in', async () => {
  const { handler, store } = panel();
  const id = store.db.timetables[0].id;
  assert.equal((await call(handler, 'GET', `/api/timetables/${id}/sound/adhan`)).status, 401);
  const cookie = await claim(handler);
  for (const slot of ['adhan', 'iqamah']) {
    const r = await call(handler, 'GET', `/api/timetables/${id}/sound/${slot}`, undefined, cookie);
    assert.equal(r.status, 200, r.body);
    assert.equal(r.headers['content-type'], 'audio/wav');
    assert.match(String(r.headers['content-security-policy']), /sandbox/, 'served as an upload is');
    assert.equal(r.body.slice(0, 4), 'RIFF');
  }
  assert.equal((await call(handler, 'GET', `/api/timetables/${id}/sound/fajr`, undefined, cookie)).status, 404);
});

test("removing one slot's sound leaves the other, and never touches the pictures", async () => {
  // What follows /sound is a slot, and the announcement route below it takes a FILE in that place.
  // Falling through, DELETE /sound/adhan would delete a picture called "adhan".
  const { handler, store } = panel();
  const cookie = await claim(handler);
  const id = store.db.timetables[0].id;
  store.update((db) => {
    const t = db.timetables[0];
    t.sound = { adhan: true, iqamah: true, adhanClip: 'a.pcm', iqamahClip: 'b.pcm' };
    t.announcements = { enabled: true, images: ['adhan'], start: '', end: '', everySeconds: 60, forSeconds: 20, imageSeconds: 8 };
  });
  const r = await call(handler, 'DELETE', `/api/timetables/${id}/sound/adhan`, undefined, cookie);
  assert.equal(r.status, 200, r.body);
  assert.equal(store.db.timetables[0].sound.adhanClip, '');
  assert.equal(store.db.timetables[0].sound.iqamahClip, 'b.pcm', 'Iqamah keeps its own');
  assert.deepEqual(store.db.timetables[0].announcements?.images, ['adhan']);
});

test('an upload for a timetable that does not exist is refused', async () => {
  const { handler } = panel();
  const cookie = await claim(handler);
  const r = await call(handler, 'POST', '/api/timetables/tt_nope/logo', { data: PNG }, cookie);
  assert.equal(r.status, 404);
});

// ── the rest of a timetable ──────────────────────────────────────────────────

test('a timetable can be duplicated, and the copy is its own', async () => {
  const { handler, store } = panel();
  const cookie = await claim(handler);
  const id = store.db.timetables[0].id;
  const r = await call(handler, 'POST', `/api/timetables/${id}/duplicate`, {}, cookie);
  assert.equal(r.status, 200, r.body);
  assert.equal(store.db.timetables.length, 2);
  const copy = store.db.timetables[1];
  assert.notEqual(copy.id, id, 'a new id, or deleting one deletes both');
  assert.match(copy.name, /\(copy\)$/);
});

test('an Iqamah spreadsheet imports, exports and clears', async () => {
  const { handler, store } = panel();
  const cookie = await claim(handler);
  const id = store.db.timetables[0].id;
  const csv = 'date,fajr,dhuhr,asr,maghrib,isha\n01-15,06:00,13:15,16:30,18:05,19:45\n';
  const put = await call(handler, 'POST', `/api/timetables/${id}/iqamah-csv`, { data: csv }, cookie);
  assert.equal(put.status, 200, put.body);
  assert.equal(put.json().rows, 1);
  assert.ok(store.db.timetables[0].iqamahYear, 'the times were kept');

  const out = await call(handler, 'GET', `/api/timetables/${id}/iqamah-csv`, undefined, cookie);
  assert.equal(out.status, 200);
  assert.match(String(out.headers['content-type']), /text\/csv/);
  assert.ok(out.body.includes('06:00'), 'what went in comes back out');

  const cleared = await call(handler, 'DELETE', `/api/timetables/${id}/iqamah-csv`, undefined, cookie);
  assert.equal(cleared.status, 200);
  assert.equal(store.db.timetables[0].iqamahYear, undefined);
});

test('a spreadsheet with nothing usable in it is refused, and changes nothing', async () => {
  const { handler, store } = panel();
  const cookie = await claim(handler);
  const id = store.db.timetables[0].id;
  const r = await call(handler, 'POST', `/api/timetables/${id}/iqamah-csv`, { data: 'nonsense\nmore nonsense\n' }, cookie);
  assert.equal(r.status, 400);
  assert.equal(store.db.timetables[0].iqamahYear, undefined);
});

test('scheduled Iqamah changes save, and an empty list removes them', async () => {
  const { handler, store } = panel();
  const cookie = await claim(handler);
  const id = store.db.timetables[0].id;
  const entry = [{ from: '2026-03-01', fajr: '05:45', dhuhr: '13:30' }];
  const r = await call(handler, 'PUT', `/api/timetables/${id}/iqamah-schedule`, { schedule: entry }, cookie);
  assert.equal(r.status, 200, r.body);
  assert.equal(r.json().entries, 1);
  assert.ok(store.db.timetables[0].iqamahSchedule?.length);
  await call(handler, 'PUT', `/api/timetables/${id}/iqamah-schedule`, { schedule: [] }, cookie);
  assert.equal(store.db.timetables[0].iqamahSchedule, undefined, 'an empty list means "none", not "an empty one"');
});

test('printing needs a location, and says so rather than printing nothing', async () => {
  const { handler, store } = panel();
  const cookie = await claim(handler);
  const id = store.db.timetables[0].id;
  const no = await call(handler, 'GET', `/api/timetables/${id}/print`, undefined, cookie);
  assert.equal(no.status, 400, 'a calendar with no times on it is worse than a message');

  store.update((db) => {
    db.timetables[0].latitude = 40.2415;
    db.timetables[0].longitude = -75.2838;
    db.timetables[0].timezone = 'America/New_York';
  });
  const yes = await call(handler, 'GET', `/api/timetables/${id}/print?month=2026-03`, undefined, cookie);
  assert.equal(yes.status, 200);
  assert.match(String(yes.headers['content-type']), /text\/html/);
  assert.ok(yes.body.includes('March'), 'the month asked for');
});

test('an impossible month is refused, not quietly turned into another one', async () => {
  // A printed calendar that is confidently the wrong month is a bad thing to hand a congregation.
  const { handler, store } = panel();
  const cookie = await claim(handler);
  store.update((db) => {
    db.timetables[0].latitude = 40.2415;
    db.timetables[0].longitude = -75.2838;
  });
  const id = store.db.timetables[0].id;
  const r = await call(handler, 'GET', `/api/timetables/${id}/print?month=2026-99`, undefined, cookie);
  assert.equal(r.status, 400);
});

// ── the volunteer page ───────────────────────────────────────────────────────

test('the volunteer page is reachable without the admin sign-in', async () => {
  // It has its own PIN and its own cookie. Putting it behind the admin login would defeat the
  // point of it: a volunteer is exactly the person who does not have the admin password.
  const { handler } = panel({ claimed: true });
  const r = await call(handler, 'GET', '/api/volunteer/session');
  assert.notEqual(r.status, 401, 'must not be behind the admin session');
  assert.equal(r.status, 200, r.body);
});

test('the page cannot be turned on without a PIN', async () => {
  // A volunteer page with no PIN is an open control for every screen in the building,
  // reachable by anyone on the network.
  const { handler, store } = panel();
  const cookie = await claim(handler);
  const r = await call(handler, 'PUT', '/api/volunteer-config', { enabled: true }, cookie);
  assert.equal(r.status, 400);
  assert.equal(store.db.settings.volunteerEnabled, false);
});

test('a PIN must be 4 to 8 digits', async () => {
  const { handler } = panel();
  const cookie = await claim(handler);
  for (const pin of ['12', '123456789', 'abcd', '12a4']) {
    const r = await call(handler, 'PUT', '/api/volunteer-config', { pin, enabled: true }, cookie);
    assert.equal(r.status, 400, pin);
  }
});

test('setting a PIN turns the page on, and clearing it turns it off', async () => {
  const { handler, store } = panel();
  const cookie = await claim(handler);
  const on = await call(handler, 'PUT', '/api/volunteer-config', { pin: '4821', enabled: true }, cookie);
  assert.equal(on.status, 200, on.body);
  assert.equal(on.json().pinSet, true);
  assert.ok(store.db.volunteerAuth, 'the PIN is stored hashed');
  assert.notEqual(JSON.stringify(store.db.volunteerAuth), JSON.stringify('4821'), 'never in the clear');

  const off = await call(handler, 'PUT', '/api/volunteer-config', { pin: '', enabled: false }, cookie);
  assert.equal(off.status, 200);
  assert.equal(store.db.volunteerAuth, null);
});

test('setting the PIN needs the admin session', async () => {
  const { handler } = panel({ claimed: true });
  const r = await call(handler, 'PUT', '/api/volunteer-config', { pin: '4821', enabled: true });
  assert.equal(r.status, 401);
});

// ── the bundle ───────────────────────────────────────────────────────────────

test('the web app and its assets are served', async () => {
  const { handler } = panel();
  const index = await call(handler, 'GET', '/');
  assert.equal(index.status, 200);
  assert.ok(index.body.includes('<!doctype html>'));
  const asset = await call(handler, 'GET', '/assets/app.js');
  assert.equal(asset.status, 200);
  assert.equal(asset.headers['content-type'], 'application/javascript; charset=utf-8');
});

test('an unknown path falls back to the app, so its routes work on a refresh', async () => {
  const { handler } = panel();
  const r = await call(handler, 'GET', '/settings');
  assert.equal(r.status, 200);
  assert.ok(r.body.includes('<!doctype html>'));
});

test('a path cannot climb out of the bundle', async () => {
  // TWO guards stand here and they are redundant: `new URL().pathname` removes `..` segments
  // before the handler sees them, and `serveStatic` then resolves the path and checks it is
  // inside the bundle. Measured: removing EITHER one leaves this test green, and removing
  // both turns it red.
  //
  // So this pins the OUTCOME — no request reads a file outside the bundle — not which guard
  // earns it. A test cannot attribute a win between two defences that each suffice, and
  // writing it as though it could is how one of them gets deleted later on a green suite.
  // The device's own config lives one directory up, which is what makes the outcome matter.
  const { handler } = panel();
  for (const u of ['/../secret.txt', '/..%2Fsecret.txt', '/assets/../../secret.txt', '/%2e%2e/secret.txt']) {
    const r = await call(handler, 'GET', u);
    assert.ok(!r.body.includes('device token lives here'), `${u} escaped the bundle`);
  }
});

// ── Wi-Fi: the one device control this panel has ─────────────────────────────
//
// It exists because a standalone screen that loses its network has no other way back: there is no
// display server holding a dashboard somewhere else, so the only thing that can move this screen
// onto a new network is the screen itself.

test('a Wi-Fi change reaches the device', async () => {
  const { handler, asked } = panel();
  const cookie = await claim(handler);
  const r = await call(handler, 'POST', '/api/pi/tv_self/command', { action: 'wifi-rescan' }, cookie);
  assert.equal(r.status, 200);
  assert.deepEqual(asked, [{ action: 'wifi-rescan' }]);
});

test('a join carries the network and the passphrase, and nothing else', async () => {
  const { handler, asked } = panel();
  const cookie = await claim(handler);
  const r = await call(
    handler,
    'POST',
    '/api/pi/tv_self/command',
    { action: 'wifi-join', wifi: { ssid: 'Masjid 5G', psk: 'correct horse' }, shell: 'rm -rf /', text: 'x' },
    cookie,
  );
  assert.equal(r.status, 200);
  assert.deepEqual(asked, [{ action: 'wifi-join', wifi: { ssid: 'Masjid 5G', psk: 'correct horse' } }]);
});

test('this route is Wi-Fi ONLY — every other verb the spool knows is refused', async () => {
  // The spool WILL act on all of these. The panel has no page that asks for them, so a request
  // for one cannot have come from this product — and forwarding whatever arrived is how a route
  // that looks like "the device command route" becomes a remote reboot, a reinstall, or a root
  // terminal on the masjid's screen.
  const { handler, asked } = panel();
  const cookie = await claim(handler);
  for (const action of ['reboot', 'update', 'reinstall', 'shell', 'shell-session', 'logs', 'display-off', 'set-video-mode', 'restart', 'screenshot']) {
    const r = await call(handler, 'POST', '/api/pi/tv_self/command', { action, shell: 'id' }, cookie);
    assert.equal(r.status, 400, `"${action}" must be refused`);
  }
  assert.deepEqual(asked, [], 'and none of them reached the device');
});

test('a Wi-Fi change needs a session', async () => {
  const { handler, asked } = panel({ claimed: true });
  const r = await call(handler, 'POST', '/api/pi/tv_self/command', { action: 'wifi-rescan' });
  assert.equal(r.status, 401);
  assert.deepEqual(asked, []);
});

test('a command addressed to some other screen is refused', async () => {
  // There is exactly one device here. An id that is not it is either a mistake or a panel built
  // against a fleet, and acting on it anyway would mean the id in the path means nothing.
  const { handler, asked } = panel();
  const cookie = await claim(handler);
  const r = await call(handler, 'POST', '/api/pi/tv_other/command', { action: 'wifi-rescan' }, cookie);
  assert.equal(r.status, 404);
  assert.deepEqual(asked, []);
});

test('a network name or passphrase that cannot be real is refused here, not only by root', async () => {
  const { handler, asked } = panel();
  const cookie = await claim(handler);
  const bad = [
    {},
    { ssid: '' },
    { ssid: 'x'.repeat(33), psk: 'abcdefgh' },
    { ssid: 'ok', psk: 'p'.repeat(64) },
  ];
  for (const wifi of bad) {
    const r = await call(handler, 'POST', '/api/pi/tv_self/command', { action: 'wifi-join', wifi }, cookie);
    assert.equal(r.status, 400, `${JSON.stringify(wifi)} must be refused`);
  }
  assert.deepEqual(asked, []);
});

test('a screen with no device underneath it says so rather than pretending', async () => {
  const { handler } = panel({ noDevice: true });
  const cookie = await claim(handler);
  const r = await call(handler, 'POST', '/api/pi/tv_self/command', { action: 'wifi-rescan' }, cookie);
  assert.equal(r.status, 404);
  // And the panel is told there is nothing to render, rather than being given an empty shape it
  // would draw as a Wi-Fi section with no networks in it.
  const j = (await call(handler, 'GET', '/api/state', undefined, cookie)).json();
  assert.equal(j.pi, undefined);
});

test('the state carries this screen own network facts, so the panel polls once', async () => {
  const { handler } = panel();
  const cookie = await claim(handler);
  const j = (await call(handler, 'GET', '/api/state', undefined, cookie)).json();
  const pi = j.pi as Record<string, unknown>;
  assert.equal(pi.id, 'tv_self');
  assert.deepEqual(pi.net, { link: 'ethernet', ssid: '', hasWifi: true });
});

// ── joining a display server ─────────────────────────────────────────────────
//
// One route, two callers: an admin on this screen's own panel typing an address, and a display
// SERVER that has signed in here with this screen's password and is handing over credentials for a
// screen it has already created. The tests below are about the things that must hold whichever of
// the two is calling — it needs a session, a token never arrives alone, and a change of server
// never leaves the previous server's token behind.

test('pointing a screen at a server needs a session, like everything else that writes', async () => {
  const { handler, config } = panel({ claimed: true });
  for (const m of ['GET', 'POST'] as const) {
    const r = await call(handler, m, '/api/pi/link', m === 'POST' ? { server: 'http://192.168.1.18:7860' } : undefined);
    assert.equal(r.status, 401, `${m} must be refused without a session`);
  }
  assert.equal(config().server, '', 'and nothing was written');
});

test('an admin gives an address, and that is all it takes to start enrolling', async () => {
  const { handler, config } = panel();
  const cookie = await claim(handler);
  const r = await call(handler, 'POST', '/api/pi/link', { server: 'http://192.168.1.18:7860/' }, cookie);
  assert.equal(r.status, 200, r.body);
  assert.equal(r.json().adopted, false, 'an address alone does not adopt anything');
  // The trailing slash is dropped, because every URL the agent builds appends its own.
  assert.equal(config().server, 'http://192.168.1.18:7860');
  assert.equal(config().token, undefined);
});

test('a server hands over an address AND credentials, and the screen is adopted outright', async () => {
  const { handler, config } = panel();
  const cookie = await claim(handler);
  const r = await call(
    handler,
    'POST',
    '/api/pi/link',
    { server: 'https://masjid.example', deviceId: 'pi_99', deviceSecret: 'sec-99', token: 'tok-99' },
    cookie,
  );
  assert.equal(r.status, 200, r.body);
  assert.equal(r.json().adopted, true);
  assert.deepEqual(
    { server: config().server, deviceId: config().deviceId, deviceSecret: config().deviceSecret, token: config().token },
    { server: 'https://masjid.example', deviceId: 'pi_99', deviceSecret: 'sec-99', token: 'tok-99' },
  );
});

test('the screen says which id it is giving up, so its old row can go with it', async () => {
  // A server adopting by address mints a FRESH identity, so this screen's previous id is left
  // behind there as a pending row with a code that still looks live. Saying which one it was lets
  // the server drop it; the server decides whether to, and only for a row that was never adopted.
  const { handler } = panel();
  const cookie = await claim(handler);
  const r = await call(
    handler,
    'POST',
    '/api/pi/link',
    { server: 'http://s', deviceId: 'pi_new', deviceSecret: 'sec', token: 'tok' },
    cookie,
  );
  assert.equal(r.json().previousDeviceId, 'pi_a', 'the fixture started life as pi_a');

  // An address with no new identity changes nothing about who this screen is, so there is nothing
  // to give up and nothing to report.
  const same = await call(handler, 'POST', '/api/pi/link', { server: 'http://s2' }, cookie);
  assert.equal(same.json().previousDeviceId, undefined);
});

test('a token never arrives on its own', async () => {
  // Required as a trio because a token without the identity that earned it is a config the agent
  // can neither enrol with nor prove — and parseConfig refuses the whole file, which reads on the
  // television as a screen that has never been set up.
  const { handler, config } = panel();
  const cookie = await claim(handler);
  for (const body of [
    { server: 'http://s', token: 'tok' },
    { server: 'http://s', deviceId: 'pi_1', token: 'tok' },
    { server: 'http://s', deviceId: 'pi_1', deviceSecret: 's' },
    { server: '', deviceId: 'pi_1', deviceSecret: 's', token: 'tok' },
  ]) {
    const r = await call(handler, 'POST', '/api/pi/link', body, cookie);
    assert.equal(r.status, 400, `${JSON.stringify(body)} must be refused`);
  }
  assert.equal(config().server, '', 'and none of them wrote anything');
});

test('credentials have to be shaped like ours', async () => {
  const { handler } = panel();
  const cookie = await claim(handler);
  for (const bad of ['tok en', 'tok;en', '../../etc', 'a'.repeat(201), 'tok"en']) {
    const r = await call(handler, 'POST', '/api/pi/link', { server: 'http://s', deviceId: 'pi_1', deviceSecret: 'sec', token: bad }, cookie);
    assert.equal(r.status, 400, `${JSON.stringify(bad)} must be refused as a token`);
  }
});

test('a nonsense address is refused rather than written and puzzled over later', async () => {
  const { handler, config } = panel();
  const cookie = await claim(handler);
  for (const bad of ['192.168.1.18', 'ftp://host', 'http://', 'javascript:alert(1)', 'http://a b']) {
    const r = await call(handler, 'POST', '/api/pi/link', { server: bad }, cookie);
    assert.equal(r.status, 400, `${JSON.stringify(bad)} must be refused`);
  }
  assert.equal(config().server, '');
});

test('a screen that is mid-handover refuses to be re-pointed or recalled', async () => {
  // A token visible to THIS panel means one thing: the credentials have landed and the agent has
  // not restarted yet. Five or six seconds, and both things reachable in it are wrong — adopting
  // again leaves the first server holding a row for a device that will never call, and clearing
  // the address drops the token the screen has just been given, which leaves the same orphan from
  // the other side.
  //
  // This test used to assert the opposite, because the window was not thought about. It is kept
  // pointing the other way rather than deleted: the behaviour it described is reachable, it is a
  // real bug, and a test is the only thing that stops it being reintroduced as a convenience.
  const { handler, config } = panel();
  const cookie = await claim(handler);
  await call(handler, 'POST', '/api/pi/link', { server: 'http://one', deviceId: 'pi_1', deviceSecret: 's', token: 'tok-one' }, cookie);
  assert.equal(config().token, 'tok-one');

  for (const body of [{ server: 'http://two' }, { server: '' }, { server: 'http://two', deviceId: 'pi_2', deviceSecret: 's2', token: 'tok-two' }]) {
    const r = await call(handler, 'POST', '/api/pi/link', body, cookie);
    assert.equal(r.status, 409, `${JSON.stringify(body)} must be refused mid-handover`);
  }
  assert.equal(config().server, 'http://one', 'and nothing moved');
  assert.equal(config().token, 'tok-one');
});

test('two servers handing over at the same moment: exactly one wins', async () => {
  // This is what actually makes adopting one screen twice safe, and it is worth being precise
  // about which guard does it. The server has an in-flight set keyed by origin, but that lives in
  // ONE process — two replicas, or a server restarted mid-adoption, would each have their own.
  //
  // The guard that holds regardless is HERE: between reading the config and writing it there is
  // no await, so on a single-threaded runtime the check and the write cannot interleave. The
  // second handover sees a token and is refused, whoever sent it, and the server that lost rolls
  // its own row back.
  //
  // Fired without awaiting in between, so both requests are genuinely in flight: `call` feeds the
  // body on a microtask, so both handlers do reach their `await readBody` before either writes.
  const { handler, config } = panel();
  const cookie = await claim(handler);
  const [a, b] = await Promise.all([
    call(handler, 'POST', '/api/pi/link', { server: 'http://one', deviceId: 'pi_1', deviceSecret: 's1', token: 'tok-one' }, cookie),
    call(handler, 'POST', '/api/pi/link', { server: 'http://two', deviceId: 'pi_2', deviceSecret: 's2', token: 'tok-two' }, cookie),
  ]);

  const codes = [a.status, b.status].sort();
  assert.deepEqual(codes, [200, 409], `one must win and one must be refused, got ${codes.join(' and ')}`);

  // And the screen belongs to exactly one of them — never a blend of the two.
  const won = a.status === 200 ? 'one' : 'two';
  assert.equal(config().server, `http://${won}`);
  assert.equal(config().token, won === 'one' ? 'tok-one' : 'tok-two');
  assert.equal(config().deviceId, won === 'one' ? 'pi_1' : 'pi_2');
});

test('cancelling before the code is approved sets a screen free, and keeps everything it owns', async () => {
  // The real shape of the cancel path: an address has been set and the screen is enrolling, so
  // there is no token yet. This is the way back from a mistyped address, and it must not cost
  // somebody their password.
  const { handler, store, config } = panel();
  const cookie = await claim(handler);
  await call(handler, 'POST', '/api/pi/link', { server: 'http://typo' }, cookie);
  assert.equal(config().server, 'http://typo');

  const r = await call(handler, 'POST', '/api/pi/link', { server: '' }, cookie);
  assert.equal(r.status, 200, r.body);
  assert.equal(config().server, '');
  assert.equal(config().token, undefined);
  assert.equal(config().deviceId, 'pi_a', 'the screen keeps the identity it has always had');
  assert.ok(store.db.admin, 'the local account survives being set free');
});

test('the link status reports what the enrolment loop is doing, and never a credential', async () => {
  const { handler } = panel();
  const cookie = await claim(handler);
  await call(handler, 'POST', '/api/pi/link', { server: 'http://one', deviceId: 'pi_1', deviceSecret: 'sec-secret', token: 'tok-secret' }, cookie);
  const r = await call(handler, 'GET', '/api/pi/link', undefined, cookie);
  assert.equal(r.status, 200);
  assert.equal(r.json().server, 'http://one');
  assert.equal(r.json().adopted, true);
  assert.ok(!r.body.includes('tok-secret'), r.body);
  assert.ok(!r.body.includes('sec-secret'), r.body);
});

test('a screen with no server reports no enrolment status either', async () => {
  // The agent's loop clears it on the pass AFTER an address is withdrawn, and that pass can be
  // fifteen seconds away — it sleeps longer between attempts when it cannot reach anything, which
  // is exactly the case somebody cancels out of. The payload must not answer "this screen has no
  // server" with a sentence about failing to reach one.
  const { handler, link } = panel();
  const cookie = await claim(handler);
  await call(handler, 'POST', '/api/pi/link', { server: 'http://typo' }, cookie);
  Object.assign(link, { code: 'ZZZZZZ', connected: false, status: 'Cannot reach the display server at http://typo' });

  const during = (await call(handler, 'GET', '/api/pi/link', undefined, cookie)).json();
  assert.equal(during.status, 'Cannot reach the display server at http://typo', 'reported while there IS a server');

  // Cancel. The loop has not run again, so `link` still holds the failure.
  await call(handler, 'POST', '/api/pi/link', { server: '' }, cookie);
  const after = (await call(handler, 'GET', '/api/pi/link', undefined, cookie)).json();
  assert.equal(after.server, '');
  assert.equal(after.code, '', 'a stale code must not outlive the address it belonged to');
  assert.equal(after.status, '');
});

test('the panel cannot restart or reconfigure anything — it only writes the file', async () => {
  // The agent's own loop re-reads the config every pass and acts on what it finds. That is what
  // keeps this panel up and writable while a screen is enrolling, which is the only way back from
  // a mistyped address without a keyboard plugged into the Pi. It is also why nothing here goes
  // near trust.env: that file is root's, and an address arriving over HTTP must never reach it.
  const src = fs.readFileSync(path.join(__dirname, 'panel.ts'), 'utf8');
  const code = src
    .split('\n')
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
    .join('\n');
  for (const forbidden of ['process.exit', 'requestPrivileged', 'trust.env', 'child_process']) {
    assert.ok(!code.includes(forbidden), `the panel must not reference ${forbidden}`);
  }
});

test('a request line that is not a URL is answered, not thrown', async () => {
  // `GET //` was a rejection nobody caught: one request, no sign-in, and the television went off.
  const { handler } = panel({ claimed: true });
  assert.equal((await call(handler, 'GET', '//')).status, 400);
  const index = fs.readFileSync(path.join(__dirname, 'index.ts'), 'utf8');
  assert.match(index, /panel\(req, res\)\.catch\(/, 'and anything else it throws is caught by the listener');
});

test('a timetable with an unusable location is refused, not saved without one', async () => {
  const { handler, store } = panel();
  const cookie = await claim(handler);
  const before = store.db.timetables.length;
  for (const body of [{ latitude: '40.7N', longitude: '-74' }, { latitude: '40.7', longitude: null }, { timezone: 'Mars/Olympus' }]) {
    const r = await call(handler, 'POST', '/api/timetables', { name: 'X', ...body }, cookie);
    assert.equal(r.status, 400, JSON.stringify(body));
  }
  assert.equal(store.db.timetables.length, before);
  const ok = await call(handler, 'POST', '/api/timetables', { name: 'X', latitude: '-36.85', longitude: '174.76', timezone: 'Pacific/Auckland' }, cookie);
  assert.ok(ok.status < 300, ok.body);
  assert.equal(store.db.timetables.at(-1)!.latitude, -36.85);
});

test('a change that does not reach the disk is not reported as saved', async () => {
  const { handler, store } = panel();
  const cookie = await claim(handler);
  const disk = store as unknown as { persist: (db: unknown) => void };
  const write = disk.persist;
  disk.persist = () => {
    throw new Error('ENOSPC: no space left on device');
  };
  const r = await call(handler, 'POST', '/api/timetables', { name: 'Lost' }, cookie);
  assert.equal(r.status, 507);
  assert.match(String(r.json().error), /could not be saved/);
  assert.equal((await call(handler, 'GET', '/api/state', undefined, cookie)).json().saveFailed, true, 'and the panel keeps saying so');

  disk.persist = write;
  const again = await call(handler, 'POST', '/api/timetables', { name: 'Kept' }, cookie);
  assert.ok(again.status < 300, again.body);
  assert.equal(store.saveFailed, false);
});
