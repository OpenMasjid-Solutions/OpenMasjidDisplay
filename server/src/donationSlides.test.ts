// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/**
 * Donation QR slides, driven through the real API with a pretend OpenMasjidOS in front of a pretend
 * OpenMasjid Donations.
 *
 * What can go wrong here is on a wall in public: a code that opens nothing, one that opens somewhere
 * it should not, an appeal the masjid closed still being collected for, or every card vanishing
 * because a server restarted. Each of those is a test, and the drawn card is read back by a QR reader.
 */
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Resvg } from '@resvg/resvg-js';
import jsQR from 'jsqr';
import type { Orchestrator } from './orchestrator';
import type { Store } from './store';
import type { QrSlide, Timetable } from './types';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'omd-qr-'));
const SECRET = 'donation-slides-secret';
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const BASE = 'https://give.masjid.org/donations';

type Row = Record<string, unknown>;
const appeal = (over: Row = {}): Row => ({
  id: 'roof', slug: 'roof', title: 'New roof', type: 'donation', active: true, ready: true, readyReason: '',
  url: `${BASE}/roof`, testMode: false, ...over,
});
const answer = (appeals: Row[], over: Row = {}): Row => ({ v: 1, online: true, publicBaseUrl: BASE, truncated: false, appeals, ...over });

let reply: { status: number; body: unknown } = { status: 200, body: {} };
let asked: { url: string; secret: unknown; body: string }[] = [];
let look: { status: number; body: unknown } = { status: 200, body: { theme: 'light', accent: 'rose', wallpaper: 'dusk', extra: 'ignored' } };
let platform: http.Server;
let server: http.Server;
let port = 0;
let store: Store;
let cookie = '';
let slides: typeof import('./donationSlides');

const listen = (s: http.Server): Promise<number> =>
  new Promise((r) => s.listen(0, '127.0.0.1', () => r((s.address() as AddressInfo).port)));

before(async () => {
  platform = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const a = req.url === '/api/public/appearance' ? look : reply;
      if (a === reply) asked.push({ url: req.url ?? '', secret: req.headers['x-openmasjid-app-secret'], body });
      res.writeHead(a.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(a.body));
    });
  });
  process.env.OPENMASJID_BASE_URL = `http://127.0.0.1:${await listen(platform)}`;
  process.env.OPENMASJID_APP_SECRET = SECRET;
  process.env.DATA_DIR = DIR;
  // config reads the environment when it is first required.
  const { createApi } = require('./api') as typeof import('./api');
  const { makeToken, SESSION_COOKIE } = require('./auth') as typeof import('./auth') & { SESSION_COOKIE?: string };
  slides = require('./donationSlides') as typeof import('./donationSlides');
  store = new (require('./store') as typeof import('./store')).Store();
  cookie = `${SESSION_COOKIE ?? 'omd_session'}=${makeToken(store.secret)}`;
  const handler = createApi({
    store,
    orchestrator: { getStatuses: () => [] } as unknown as Orchestrator,
    volunteer: async (_req, res) => void res.writeHead(204).end(),
  });
  server = http.createServer((req, res) => void handler(req, res));
  port = await listen(server);
});

after(async () => {
  for (const s of [server, platform]) {
    s.closeAllConnections();
    await new Promise<void>((r) => s.close(() => r()));
  }
  fs.rmSync(DIR, { recursive: true, force: true });
});

beforeEach(() => {
  asked = [];
  reply = { status: 200, body: answer([appeal()]) };
  store.update((db) => {
    db.qrSlides = [];
    db.schedules = [];
    db.settings.scheduleTimezone = '';
    db.timetables = db.timetables.slice(0, 1);
    db.timetables[0].announcements = undefined;
    db.timetables[0].logoImage = '';
    db.timetables[0].timezone = 'America/Toronto';
  });
});

const call = async (method: string, p: string, body?: unknown, signedIn = true) => {
  const res = await fetch(`http://127.0.0.1:${port}${p}`, {
    method,
    headers: { ...(signedIn ? { cookie } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as any };
};
const first = (): Timetable => store.db.timetables[0];
const images = (id = first().id): string[] => store.db.timetables.find((t) => t.id === id)?.announcements?.images ?? [];
const slide = (): QrSlide => store.db.qrSlides![0];
const add = (appealId = 'roof', extra: Row = {}) => call('POST', `/api/timetables/${first().id}/qr-slides`, { appealId, ...extra });
const refresh = async (a: Row | { status: number; body: unknown }): Promise<void> => {
  reply = 'status' in a ? (a as typeof reply) : { status: 200, body: a };
  await new slides.DonationSlides(store).refresh();
};
const onDisk = (f: string): boolean => fs.existsSync(path.join(DIR, 'uploads', f));
/** What a phone's camera makes of a card. */
const scan = (png: Buffer): string | undefined => {
  const uri = `data:image/png;base64,${png.toString('base64')}`;
  const px = new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="1080"><image href="${uri}" width="1440" height="1080"/></svg>`).render();
  return jsQR(new Uint8ClampedArray(px.pixels), px.width, px.height)?.data;
};

test('a link is used only when it is https, on a public name, under the address Donations gave', () => {
  const ok = (url: unknown, base: unknown = BASE) => slides.appealLink(url, base);
  assert.equal(ok(`${BASE}/roof`), `${BASE}/roof`);
  assert.equal(ok('https://give.masjid.org/roof', 'https://give.masjid.org'), 'https://give.masjid.org/roof');
  for (const bad of [
    'http://give.masjid.org/donations/roof', 'https://evil.example/donations/roof', 'https://give.masjid.org.evil.example/donations/roof',
    'https://give.masjid.org/donationsx/roof', 'https://give.masjid.org/donations/../roof', 'https://give.masjid.org:8443/donations/roof',
    'https://give.masjid.org@evil.example/donations/roof', 'https://user:pw@give.masjid.org/donations/roof',
    `${BASE}/`, BASE, '', null, 42, 'javascript:alert(1)', `${BASE}/${'x'.repeat(600)}`,
  ]) assert.equal(ok(bad), '', String(bad));
  // Donations itself naming an address nobody outside can open.
  for (const base of [
    'https://192.168.1.20', 'https://3232235796', 'https://0x7f.1', 'https://8.8.8.8', 'https://[fd00::1]', 'https://omos', 'https://localhost',
    'https://omos.local', 'https://omos.lan', 'https://box.home.arpa', 'https://x.internal', 'https://give.masjid.org.', 'http://give.masjid.org', '',
  ]) assert.equal(ok(`${base}/roof`, base), '', base);
});

test('the card scans, long titles and markup and all', () => {
  const { renderQrCardPng, renderQrCardSvg } = require('./render/qrCard') as typeof import('./render/qrCard');
  for (const s of [
    { title: 'Roof', type: 'donation', url: `${BASE}/roof` },
    { title: '<b>"Zakat" & Ṣadaqah</b> for families in need across the whole city this winter, in shāʾ Allāh', type: 'zakat', url: `${BASE}/${'long-slug-'.repeat(9)}` },
    { title: 'W'.repeat(120), type: 'tuition', url: `https://${'a'.repeat(60)}.${'b'.repeat(60)}.org/x` },
  ]) assert.equal(scan(renderQrCardPng(s)), s.url);
  assert.match(renderQrCardSvg({ title: 'Roof', type: 'zakat', url: `${BASE}/roof` }), />give\.masjid\.org</);
  assert.doesNotMatch(renderQrCardSvg({ title: '<b>x</b>', type: '', url: `${BASE}/roof` }), /<b>/);
});

test('choosing an appeal: only ones that can take money, and a link from the browser is ignored', async () => {
  reply.body = answer([
    appeal(), appeal({ id: 'off', active: false }), appeal({ id: 'nopay', ready: false, readyReason: 'no-account' }),
    appeal({ id: 'lan', url: 'http://192.168.1.5/lan' }),
  ]);
  const list = await call('GET', '/api/donations/appeals');
  assert.deepEqual(list.body, { appeals: [{ id: 'roof', title: 'New roof', type: 'donation', url: `${BASE}/roof`, testMode: false }], why: '' });
  assert.deepEqual(asked[0], { url: '/api/fabric/app/donations/appeals/list', secret: SECRET, body: '{}' });
  assert.equal((await call('GET', '/api/donations/appeals', undefined, false)).status, 401);
  assert.equal((await call('POST', `/api/timetables/${first().id}/qr-slides`, { appealId: 'roof' }, false)).status, 401);

  const r = await add('roof', { url: 'https://evil.example/x', title: 'Evil' });
  assert.equal(r.status, 200);
  assert.equal(r.body.announcements.enabled, true, 'the first picture starts the slideshow');
  assert.equal(r.body.qrSlides, undefined);
  assert.equal(images().length, 1);
  assert.equal(scan(fs.readFileSync(path.join(DIR, 'uploads', images()[0]))), `${BASE}/roof`);
  assert.equal((await call('GET', '/api/state')).body.qrSlides[0].title, 'New roof');

  assert.match((await add()).body.error, /already has a slide/);
  for (const id of ['off', 'nopay', 'lan', 'missing']) assert.equal((await add(id)).status, 400, id);
  assert.equal(images().length, 1);
});

test('with nothing to choose, the admin is told why in words, never an error', async () => {
  const why = async (status: number, body: unknown) => {
    reply = { status, body };
    const r = await call('GET', '/api/donations/appeals');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.appeals, []);
    return r.body.why as string;
  };
  const err = (code: string) => ({ fabric_error: { code, message: 'x' } });
  assert.match(await why(403, err('not_granted')), /Install it from OpenMasjidOS, or update it/);
  assert.match(await why(404, err('target_not_installed')), /Install it/);
  assert.match(await why(200, answer([appeal({ url: '' })], { online: false, publicBaseUrl: '' })), /isn’t shared online yet/);
  for (const [s, b] of [[503, { error: 'not_ready' }], [504, err('timeout')], [429, { error: 'slow down' }], [200, { v: 2 }], [200, null]] as const) {
    assert.match(await why(s, b), /didn’t answer just now/);
  }
  assert.match(await why(200, answer([])), /No appeal is ready/);
});

test('an outage keeps the card; an answer that closes the appeal takes it down and brings it back', async () => {
  await add();
  const file = images()[0];
  for (const a of [
    { status: 503, body: { error: 'not_ready' } }, { status: 500, body: null }, { status: 429, body: {} },
    answer([appeal({ ready: false, readyReason: 'unreachable' })]),
    answer([], { truncated: true }),
    answer([appeal()]),
  ]) {
    await refresh(a);
    assert.deepEqual(images(), [file], JSON.stringify(a));
  }
  const gone = { status: 403, body: { fabric_error: { code: 'not_granted', message: '' } } };
  for (const [a, why] of [
    [answer([appeal({ active: false, url: undefined })]), 'closed'],
    [answer([appeal({ ready: false, readyReason: 'no-account' })]), 'not-ready'],
    [answer([appeal({ url: '' })], { online: false, publicBaseUrl: '' }), 'offline'],
    [answer([]), 'deleted'],
    [gone, 'unavailable'],
  ] as const) {
    await refresh(a);
    assert.deepEqual(images(), [], why);
    assert.equal(slide().hidden, why);
    assert.ok(onDisk(file), 'kept, so it can come back');
    await refresh({ status: 503, body: {} });
    assert.equal(slide().hidden, why, 'no answer brings nothing back either');
    await refresh(answer([appeal()]));
    assert.deepEqual(images(), [file], `back after ${why}`);
    assert.equal(slide().hidden, undefined);
  }
});

test('a renamed or moved appeal is redrawn in its place; an unchanged one writes nothing', async () => {
  await add();
  const old = images()[0];
  store.update((db) => void db.timetables[0].announcements!.images.push('other.png'));
  let writes = 0;
  store.onChange(() => writes++);
  await refresh(answer([appeal()]));
  assert.equal(writes, 0);
  await refresh(answer([appeal({ title: 'Roof, phase two', url: `${BASE}/roof-2` })]));
  assert.equal(images()[1], 'other.png');
  assert.notEqual(images()[0], old);
  assert.equal(onDisk(old), false);
  assert.equal(scan(fs.readFileSync(path.join(DIR, 'uploads', images()[0]))), `${BASE}/roof-2`);
});

test('with no QR slides, Donations is never asked', async () => {
  await refresh(answer([appeal()]));
  assert.equal(asked.length, 0);
});

test('deleting the picture or the timetable forgets the slide; a duplicate gets its own', async () => {
  await add();
  const up = await call('POST', `/api/timetables/${first().id}/announcements`, { data: `data:image/png;base64,${PNG}` });
  assert.equal(up.status, 200);
  const dup = (await call('POST', `/api/timetables/${first().id}/duplicate`)).body as Timetable;
  assert.equal(images(dup.id).length, 2, 'pictures were left behind before');
  assert.equal(new Set([...images(), ...images(dup.id)]).size, 4, 'its own files, not shared ones');
  const theirs = store.db.qrSlides!.find((s) => s.timetableId === dup.id)!;
  assert.equal(theirs.file, images(dup.id)[0]);

  await call('DELETE', `/api/timetables/${first().id}/announcements/${images()[0]}`);
  assert.deepEqual(store.db.qrSlides!.map((s) => s.timetableId), [dup.id]);
  await call('DELETE', `/api/timetables/${dup.id}`);
  assert.deepEqual(store.db.qrSlides, []);
});

test('a second timetable starts with its own copy of the first one’s logo', async () => {
  await call('POST', `/api/timetables/${first().id}/logo`, { data: `data:image/png;base64,${PNG}` });
  assert.ok(first().logoImage);
  const made = (await call('POST', '/api/timetables', { name: 'Hall' })).body as Timetable;
  assert.ok(made.logoImage && made.logoImage !== first().logoImage && onDisk(made.logoImage));
});

test('the first schedule takes the masjid’s time zone; a zone or a schedule already there is left alone', async () => {
  const zoneAfter = async (zone: string, had: boolean) => {
    store.update((db) => {
      db.settings.scheduleTimezone = zone;
      if (!had) db.schedules = [];
    });
    assert.equal((await call('POST', '/api/schedules', { name: 'Jumuah' })).status, 200);
    return store.db.settings.scheduleTimezone;
  };
  assert.equal(await zoneAfter('', false), 'America/Toronto');
  assert.equal(await zoneAfter('', true), '', 'an existing rule would have moved');
  assert.equal(await zoneAfter('Europe/London', false), 'Europe/London');
});

test('the dashboard’s look answers before sign-in, at the root and through the tunnel, and survives an outage', async () => {
  const want = { theme: 'light', accent: 'rose', wallpaper: 'dusk' };
  assert.deepEqual((await call('GET', '/api/appearance', undefined, false)).body, want);
  assert.deepEqual((await call('GET', '/display/api/appearance', undefined, false)).body, want);
  const { platformAppearance } = require('./fabric') as typeof import('./fabric');
  look = { status: 500, body: {} };
  const realNow = Date.now;
  const realPerf = performance.now.bind(performance);
  let later = 60_000;
  Date.now = () => realNow() + later;
  performance.now = () => realPerf() + later;
  try {
    assert.deepEqual(await platformAppearance(), want, 'the last look we had, not a blank one');
    later *= 2;
    look = { status: 200, body: { theme: 'dark', wallpaper: 'none', wallpaperImage: '' } };
    assert.deepEqual(await platformAppearance(), look.body, 'a plain background arrives whole, empty picture included');
  } finally {
    Date.now = realNow;
    performance.now = realPerf;
  }
});

test('the sign-in page is told where the dashboard is, and from outside never its LAN address', async () => {
  const at = async (p: string) => (await call('GET', p, undefined, false)).body.sso.dashboard;
  assert.equal(await at('/api/session'), process.env.OPENMASJID_BASE_URL);
  assert.equal(await at('/display/api/session'), '/');
});
