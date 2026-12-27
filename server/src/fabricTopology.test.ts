// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/**
 * The `topology` capability: OpenMasjidOS drawing a map of this masjid's screens.
 *
 * What a wrong answer costs is what is pinned: a camera password leaving this app, a restart
 * painting every screen red, a camera nobody is watching reported as broken. The route is driven
 * through the real handler, because the tunnel rule depends on what the router does to a path.
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { ScreenHealth, TopologySnapshot } from './fabricTopology';
import type { DB, TvStatus } from './types';

const SECRET = 'test-app-secret-not-a-real-one';
const GOOD = { 'x-openmasjid-app-secret': SECRET, 'x-openmasjid-caller-app': 'omos:platform' };
const PATH = '/fabric/topology/snapshot';
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'omd-fabtopo-'));
const MIN = 60_000;

/** The video server, as far as the orchestrator can tell. */
const media = { up: true, readers: {} as Record<string, number>, ready: {} as Record<string, boolean> };
const mediamtx = http.createServer((req, res) => {
  if (!media.up) return void req.socket.destroy();
  const name = /^\/v3\/paths\/get\/(.+)$/.exec(req.url ?? '')?.[1];
  if (name) return void res.end(JSON.stringify({ ready: !!media.ready[name], readers: Array(media.readers[name] ?? 0).fill({}) }));
  res.end('{"items":[]}');
});

let server: http.Server;
let store: InstanceType<typeof import('./store').Store>;
let topo: typeof import('./fabricTopology');
let web: typeof import('./webScreen');
let Orchestrator: typeof import('./orchestrator').Orchestrator;
let health: ScreenHealth;

const listen = (s: http.Server) =>
  new Promise<number>((r) => s.listen(0, '127.0.0.1', () => r((s.address() as AddressInfo).port)));

before(async () => {
  // config reads the environment when it is first required, so everything is required after this.
  process.env.MEDIAMTX_API_URL = `http://127.0.0.1:${await listen(mediamtx)}`;
  process.env.OPENMASJID_APP_SECRET = SECRET;
  process.env.OPENMASJID_BASE_URL = 'http://platform.invalid';
  process.env.DATA_DIR = DIR;
  topo = require('./fabricTopology') as typeof import('./fabricTopology');
  web = require('./webScreen') as typeof import('./webScreen');
  ({ Orchestrator } = require('./orchestrator') as typeof import('./orchestrator'));
  store = new (require('./store') as typeof import('./store')).Store();
  health = healthy();
  const { createApi } = require('./api') as typeof import('./api');
  const orchestrator = {
    getStatuses: () => health.getStatuses(),
    mediaState: (n: number) => health.mediaState(n),
    feedMissing: (id: string, n: number) => health.feedMissing(id, n),
  } as unknown as InstanceType<typeof Orchestrator>;
  const handler = createApi({ store, orchestrator, volunteer: async (_req, res) => void res.writeHead(204).end() });
  server = http.createServer((req, res) => void handler(req, res));
  await listen(server);
});

after(async () => {
  for (const s of [server, mediamtx]) {
    s.closeAllConnections();
    await new Promise<void>((r) => s.close(() => r()));
  }
});

const TT = { id: 'tt_1', name: 'Main timetable', quality: '1080p' };
const CAM = { id: 'src_cam', name: 'Imam camera', type: 'camera', url: 'rtsp://cam/1', mode: 'direct', quality: '1080p', enabled: true };
const ENC = { ...CAM, id: 'src_enc', name: 'Laptop', type: 'hdmi', mode: 'normalize', quality: '720p' };
const TV = { id: 'tv_1', name: 'Hall', room: 'Main hall', kind: 'rtsp', defaultContent: { kind: 'timetable', id: 'tt_1' }, override: null };
const RULE = { id: 'rule_1', name: 'Jumuah', enabled: true, targets: ['*'], content: { kind: 'source', id: 'src_cam' }, days: [5], start: '13:00', end: '14:00', priority: 0 };

const makeDb = (over: object = {}) =>
  ({ settings: { scheduleTimezone: 'UTC' }, timetables: [TT], sources: [CAM, ENC], tvs: [TV], schedules: [], ...over }) as unknown as DB;
const status = (over: object = {}) =>
  ({ tvId: 'tv_1', effective: { kind: 'timetable', id: 'tt_1' }, source: 'default', streamReady: true, ...over }) as TvStatus;
const showing = (id: string, over: object = {}) => status({ effective: { kind: 'source', id }, ...over });
const healthy = (over: Partial<ScreenHealth> = {}, ...statuses: TvStatus[]): ScreenHealth => ({
  getStatuses: () => (statuses.length ? statuses : [status()]),
  mediaState: () => 'up',
  feedMissing: () => false,
  ...over,
});
const device = (s: TopologySnapshot, id: string) => {
  const d = s.devices.find((x) => x.id === id);
  assert.ok(d, `${id} is missing`);
  return d as unknown as Record<string, unknown>;
};
const stateOf = (s: TopologySnapshot, id: string) => [device(s, id).state, device(s, id).reason];
const snap = (db: DB, h: ScreenHealth = healthy()) => topo.buildSnapshot(db, h, 0);

/** One request with the path sent EXACTLY as given. */
function call(rawPath: string, headers: Record<string, string>, method = 'POST'): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const { port } = server.address() as AddressInfo;
    const req = http.request({ host: '127.0.0.1', port, method, path: rawPath, headers }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on('error', reject);
    req.end(method === 'POST' ? '{}' : undefined);
  });
}

// --- who gets in --------------------------------------------------------------------------------

test('a wrong or missing secret gets 401, whichever half is wrong', async () => {
  for (const h of [{}, { ...GOOD, 'x-openmasjid-app-secret': 'nope' }, { 'x-openmasjid-caller-app': 'omos:platform' }, { 'x-openmasjid-app-secret': SECRET }]) {
    const r = await call(PATH, h as Record<string, string>);
    assert.equal(r.status, 401, JSON.stringify(h));
    assert.deepEqual(JSON.parse(r.body), { error: 'forbidden' });
  }
});

test('only the platform may ask: an app with the right secret gets 401', async () => {
  for (const caller of ['companion', 'kiosk', 'display', 'openmasjidos', 'omos', 'omos:platform-x', 'OMOS:PLATFORM', '']) {
    const r = await call(PATH, { ...GOOD, 'x-openmasjid-caller-app': caller });
    assert.deepEqual([r.status, JSON.parse(r.body)], [401, { error: 'forbidden' }], caller);
  }
  assert.equal((await call(PATH, GOOD)).status, 200);
});

test('nothing the tunnel can deliver reaches it, even with the right secret', async () => {
  const shapes = ['/display/../fabric/topology/snapshot', '/display/%2e%2e/fabric/topology/snapshot', '//evil.example/fabric/topology/snapshot', '/fabric/./topology/snapshot'];
  for (const p of shapes) {
    assert.equal(new URL(p, 'http://localhost').pathname, PATH, `${p} no longer reaches the route`);
    assert.equal((await call(p, GOOD)).status, 401, p);
  }
  assert.equal((await call(`/display${PATH}`, GOOD)).status, 401, 'the prefixed form falls through to the sign-in gate');
});

test('a GET is refused rather than answered with the panel page', async () => {
  assert.equal((await call(PATH, GOOD, 'GET')).status, 405);
});

// --- what must never be in the reply ------------------------------------------------------------

test('a password in a source link never appears in the reply', async () => {
  const urls = [
    'rtsp://viewer7:hunter2@10.0.20.11:554/live',
    'rtsps://10.0.20.12:7441/hunter2?enableSrtp',
    'rtsp://10.0.20.13/live?user=viewer7&pwd=hunter2#hunter2',
    'rtsp://viewer7:hunt%40er2@10.0.20.14/live',
    // Typed with a bare slash, so the parser takes "viewer7" for the host and "12" for the port.
    'rtsp://viewer7:12/hunter2@10.0.20.15/live',
    'rtsp:viewer7:hunter2@10.0.20.16/live',
  ];
  store.update((db) => Object.assign(db, makeDb({ sources: urls.map((url, i) => ({ ...CAM, id: `src_${i}`, url })) })));
  const r = await call(PATH, GOOD);
  assert.equal(r.status, 200);
  assert.doesNotMatch(r.body, /hunt|er2|viewer7|enableSrtp|live|:12\b/);
  assert.deepEqual(
    (JSON.parse(r.body) as TopologySnapshot).devices.filter((d) => d.kind === 'camera').map((d) => d.link),
    ['rtsp://••••••@10.0.20.11:554/••••••', 'rtsps://10.0.20.12:7441/••••••', 'rtsp://10.0.20.13/••••••', 'rtsp://••••••@10.0.20.14/••••••', 'rtsp://••••••', 'rtsp://••••••'],
  );
});

test('an address with no scheme gives nothing away, not even the user name', () => {
  for (const raw of ['admin:secret@host/x', 'admin:secret@host:554/x', 'admin@host/x', '//admin:secret@host/x', 'admin://secret@host/x', 'admin', '']) {
    assert.equal(topo.maskLink(raw), '••••••', raw);
  }
});

test('only the agreed fields are sent: no url, no screen token, no device id', () => {
  const tv = { ...TV, kind: 'web', webToken: 'a-screen-token-1234', piDeviceId: 'pi_1' };
  const s = snap(makeDb({ tvs: [tv], schedules: [RULE] }));
  assert.deepEqual([...new Set(s.devices.flatMap(Object.keys))].sort(), ['id', 'kind', 'link', 'mode', 'name', 'next', 'quality', 'reason', 'room', 'state']);
  assert.deepEqual([...new Set(s.links.flatMap(Object.keys))].sort(), ['days', 'end', 'from', 'ruleName', 'start', 'to', 'type', 'why']);
});

test('the module cannot write anything', () => {
  const src = fs.readFileSync(path.join(__dirname, 'fabricTopology.ts'), 'utf8');
  assert.doesNotMatch(src, /store\.update|node:fs|writeFile/);
});

// --- devices ------------------------------------------------------------------------------------

test('timetables, sources and screens become devices, and an HDMI source is an encoder', () => {
  const s = snap(makeDb());
  assert.deepEqual(device(s, 'tt_1'), { id: 'tt_1', kind: 'timetable', name: 'Main timetable', quality: '1080p', state: 'ok' });
  assert.deepEqual(device(s, 'tv_1'), { id: 'tv_1', kind: 'screen', name: 'Hall', room: 'Main hall', state: 'ok', next: null });
  assert.equal(device(s, 'src_cam').kind, 'camera');
  assert.equal(device(s, 'src_cam').quality, undefined, 'a direct source keeps its own size, which we do not know');
  assert.deepEqual([device(s, 'src_enc').kind, device(s, 'src_enc').quality], ['encoder', '720p']);
});

test('the state of a screen', () => {
  const of = (st: TvStatus, h: Partial<ScreenHealth> = {}) => stateOf(snap(makeDb(), healthy(h, st)), 'tv_1');
  const off = status({ effective: { kind: 'off' }, streamReady: false });
  const dark = status({ streamReady: false });
  const cannotTell = ['unknown', 'cannot-tell'];
  assert.deepEqual(of(status()), ['ok', undefined]);
  assert.deepEqual(of(dark), ['offline', 'not-seen']);
  assert.deepEqual(of(off), ['idle', 'off']);
  assert.deepEqual(of(status({ contentStale: true })), ['attention', undefined], 'out-of-date prayer times are not "ok"');
  // The video server is down: nothing is known about any screen that should be on.
  for (const st of [status(), dark]) assert.deepEqual(of(st, { mediaState: () => 'down' }), cannotTell);
  assert.deepEqual(of(off, { mediaState: () => 'down' }), ['idle', 'off']);
  // It has only just come back: what is seen is true, what is missing may still be reconnecting.
  assert.deepEqual(of(dark, { mediaState: () => 'settling' }), cannotTell);
  assert.deepEqual(of(status(), { mediaState: () => 'settling' }), ['ok', undefined]);
  // Nothing has looked at this screen yet.
  assert.deepEqual(of(status({ tvId: 'tv_other' })), cannotTell);
});

test('the state of a source, and an unwatched camera is never offline', () => {
  const missing = { feedMissing: () => true };
  const of = (db: DB, st: TvStatus, h: Partial<ScreenHealth> = {}) => stateOf(snap(db, healthy(h, st)), 'src_cam');
  assert.deepEqual(of(makeDb(), showing('src_cam')), ['ok', undefined]);
  assert.deepEqual(of(makeDb(), showing('src_cam'), missing), ['offline', 'no-picture']);
  assert.deepEqual(of(makeDb(), status(), missing), ['idle', 'not-mapped']);
  assert.deepEqual(of(makeDb({ sources: [{ ...CAM, enabled: false }] }), showing('src_cam'), missing), ['idle', 'disabled']);
});

// --- links --------------------------------------------------------------------------------------

test('what a screen shows now is a link that says why', () => {
  const linksOf = (db: DB, st: TvStatus) => snap(db, healthy({}, st)).links.filter((l) => l.type === 'shows');
  const base = { to: 'tv_1', type: 'shows' };
  assert.deepEqual(linksOf(makeDb(), status()), [{ ...base, from: 'tt_1', why: 'default' }]);
  assert.deepEqual(
    linksOf(makeDb({ schedules: [RULE] }), showing('src_cam', { source: 'schedule', ruleId: 'rule_1' })),
    [{ ...base, from: 'src_cam', why: 'schedule', ruleName: 'Jumuah' }],
  );
  for (const until of [1_800_000_000_000, null]) {
    const tvs = [{ ...TV, override: { content: { kind: 'source', id: 'src_cam' }, until } }];
    assert.deepEqual(linksOf(makeDb({ tvs }), showing('src_cam', { source: 'override' })), [{ ...base, from: 'src_cam', why: 'override', until }]);
  }
  assert.deepEqual(linksOf(makeDb(), status({ effective: { kind: 'off' } })), []);
  assert.deepEqual(linksOf(makeDb(), showing('src_deleted')), [], 'a link must not point at a device that is not there');
});

test('an enabled schedule links its source to every screen it targets', () => {
  const tvs = [TV, { ...TV, id: 'tv_2' }];
  const scheduled = (rule: object) => snap(makeDb({ tvs, schedules: [{ ...RULE, ...rule }] })).links.filter((l) => l.type === 'scheduled');
  const one = { from: 'src_cam', type: 'scheduled', ruleName: 'Jumuah', days: [5], start: '13:00', end: '14:00' };
  assert.deepEqual(scheduled({}), [{ ...one, to: 'tv_1' }, { ...one, to: 'tv_2' }]);
  assert.deepEqual(scheduled({ targets: ['tv_2', 'tv_deleted'] }), [{ ...one, to: 'tv_2' }]);
  for (const never of [{ enabled: false }, { days: [] }, { end: '13:00' }, { content: { kind: 'off' } }, { content: { kind: 'source', id: 'src_deleted' } }]) {
    assert.deepEqual(scheduled(never), [], JSON.stringify(never));
  }
});

// --- what a screen shows next --------------------------------------------------------------------

// Friday 2026-06-05, 12:00 UTC.
const FRI = Date.UTC(2026, 5, 5, 12);
const HOUR = 60 * MIN;
const nextOf = (over: object, now = FRI) => device(topo.buildSnapshot(makeDb(over), healthy(), now), 'tv_1').next;

test('next: a schedule about to start, and then the usual content coming back', () => {
  assert.deepEqual(nextOf({ schedules: [RULE] }), { at: FRI + HOUR, contentId: 'src_cam', why: 'schedule', ruleName: 'Jumuah' });
  assert.deepEqual(nextOf({ schedules: [RULE] }, FRI + 1.5 * HOUR), { at: FRI + 2 * HOUR, contentId: 'tt_1', why: 'default' });
  assert.equal((nextOf({ schedules: [RULE] }, FRI + 3 * HOUR) as { at: number }).at, FRI + 7 * 24 * HOUR + HOUR, 'next Friday');
});

test('next: an off rule turns the screen off, and so does content that was deleted', () => {
  for (const content of [{ kind: 'off' }, { kind: 'source', id: 'gone' }]) {
    assert.deepEqual(nextOf({ schedules: [{ ...RULE, content }] }), { at: FRI + HOUR, contentId: null, why: 'schedule', ruleName: 'Jumuah' });
  }
});

test('next: the higher priority wins, and a rule for another screen or a disabled one is not a change', () => {
  const high = { ...RULE, id: 'rule_2', name: 'Lecture', content: { kind: 'source', id: 'src_enc' }, priority: 5 };
  assert.equal((nextOf({ schedules: [RULE, high] }) as { ruleName: string }).ruleName, 'Lecture');
  assert.equal(nextOf({ schedules: [{ ...RULE, enabled: false }, { ...RULE, targets: ['tv_9'] }] }), null);
  assert.equal(nextOf({}), null, 'nothing scheduled');
});

test('next: somebody’s own choice with no end time stays; with one, it says what comes after', () => {
  const held = (until: number | null) => nextOf({ schedules: [RULE], tvs: [{ ...TV, override: { content: { kind: 'source', id: 'src_enc' }, until } }] });
  assert.equal(held(null), null);
  assert.deepEqual(held(FRI + HOUR / 2), { at: FRI + HOUR / 2, contentId: 'tt_1', why: 'default' });
  assert.deepEqual(held(FRI + 1.25 * HOUR), { at: FRI + 1.25 * HOUR, contentId: 'src_cam', why: 'schedule', ruleName: 'Jumuah' });
  assert.equal(held(FRI + 8 * 24 * HOUR), null, 'further off than the 7 days');
});

test('next: times are in the masjid’s schedule time zone, not UTC', () => {
  const settings = { scheduleTimezone: 'America/New_York' }; // UTC-4 in June
  assert.equal((nextOf({ settings, schedules: [RULE] }) as { at: number }).at, FRI + 5 * HOUR);
});

test('a large masjid fits well inside the 256 KB the platform accepts', () => {
  const many = <T extends { id: string; name: string }>(n: number, x: T) =>
    Array.from({ length: n }, (_, i) => ({ ...x, id: `${x.id}_${i}`, name: 'م'.repeat(80) }));
  const schedules = many(20, RULE).map((r) => ({ ...r, content: { kind: 'source', id: 'src_cam_0' } }));
  const s = snap(makeDb({ tvs: many(30, TV), sources: many(15, CAM), schedules }));
  assert.equal(s.links.length, 600);
  assert.ok(Buffer.byteLength(JSON.stringify(s)) < 220 * 1024, `${Buffer.byteLength(JSON.stringify(s))} bytes`);
});

// --- what the orchestrator reports --------------------------------------------------------------

test('a video server restart never reads as every screen being off', async () => {
  media.up = true;
  media.readers = {};
  const o = new Orchestrator({ db: makeDb() } as never, { reconcile() {}, staleReason: () => null, frameAgeMs: () => 0 } as never, () => {});
  const tv = (later = 0) => topo.buildSnapshot(makeDb(), o, Date.now() + later).devices.find((d) => d.id === 'tv_1')?.state;
  assert.equal(tv(), 'unknown', 'before the first look');
  await o.reconcile();
  assert.equal(tv(), 'unknown', 'up, but the decoder has not reconnected yet');
  assert.equal(tv(2 * MIN), 'offline', 'it has had long enough');
  media.up = false;
  await o.reconcile();
  assert.equal(tv(2 * MIN), 'unknown', 'down');
  media.up = true;
  await o.reconcile();
  assert.equal(tv(), 'unknown', 'back, and the wait starts again');
  media.readers = { tv_1: 1 };
  await o.reconcile();
  assert.equal(tv(), 'ok');
});

test('a camera is "no picture" only when a screen has been waiting on it, and never for a Pi', async () => {
  media.up = true;
  media.ready = {};
  const db = (kind: string) => makeDb({ tvs: [{ ...TV, kind, defaultContent: { kind: 'source', id: 'src_cam' } }] });
  const render = { reconcile() {}, staleReason: () => null, frameAgeMs: () => 0 };
  const o = new Orchestrator({ db: db('web') } as never, render as never, () => {});
  web.__resetWebScreensForTests();
  await o.reconcile();
  assert.equal(o.feedMissing('src_cam', Date.now() + 2 * MIN), false, 'the screen is off, so nobody asked for the feed');
  web.markWebScreenSeen('tv_1', Date.now());
  await o.reconcile();
  assert.equal(o.feedMissing('src_cam', Date.now()), false, 'it has only just switched to it');
  assert.equal(o.feedMissing('src_cam', Date.now() + 2 * MIN), true);
  media.ready = { src_cam: true };
  await o.reconcile();
  assert.equal(o.feedMissing('src_cam', Date.now() + 2 * MIN), false);

  media.ready = {};
  const { markDeviceSeen } = require('./piAgent') as typeof import('./piAgent');
  markDeviceSeen('pi_1', Date.now());
  const piDb = makeDb({ tvs: [{ ...TV, kind: 'pi', piDeviceId: 'pi_1', defaultContent: { kind: 'source', id: 'src_cam' } }] });
  const pi = new Orchestrator({ db: piDb } as never, render as never, () => {});
  await pi.reconcile();
  assert.equal(pi.getStatuses()[0].streamReady, true);
  assert.equal(pi.feedMissing('src_cam', Date.now() + 2 * MIN), false, 'a Pi opens the camera itself');
});
