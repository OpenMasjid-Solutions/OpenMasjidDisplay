// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/** The OpenMasjidOS top bar, for ours. The one thing that must never happen: a slow, old or broken
 *  OpenMasjidOS taking the panel's own bar, or our secret, with it. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Orchestrator } from './orchestrator';

const SECRET = 'test-app-secret-not-a-real-one';
const APPS = [
  { id: 'display', name: 'Display', running: true },
  { id: 'openmasjid-kiosk-2', name: 'Kiosk', running: false },
];

let answer: { status: number; body: string; headers?: Record<string, string> };
let asked: { url?: string; secret?: unknown }[] = [];
const platform = http.createServer((req, res) => {
  asked.push({ url: req.url, secret: req.headers['x-openmasjid-app-secret'] });
  res.writeHead(answer.status, answer.headers).end(answer.body);
});
let server: http.Server;
let cookie = '';
let fabric: typeof import('./fabric');

const listen = (s: http.Server) => new Promise<number>((r) => s.listen(0, '127.0.0.1', () => r((s.address() as AddressInfo).port)));

before(async () => {
  // config reads the environment when it is first required.
  process.env.OPENMASJID_BASE_URL = `http://127.0.0.1:${await listen(platform)}`;
  process.env.OPENMASJID_APP_SECRET = SECRET;
  process.env.OPENMASJID_APP_ID = 'display';
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'omd-shell-'));
  fabric = require('./fabric') as typeof import('./fabric');
  const { createApi } = require('./api') as typeof import('./api');
  const { makeToken } = require('./auth') as typeof import('./auth');
  const store = new (require('./store') as typeof import('./store')).Store();
  cookie = `omd_session=${makeToken(store.secret)}`;
  const handler = createApi({
    store,
    orchestrator: { getStatuses: () => [] } as unknown as Orchestrator,
    volunteer: async (_req, res) => void res.writeHead(204).end(),
  });
  server = http.createServer((req, res) => void handler(req, res));
  await listen(server);
});
after(() => {
  for (const s of [server, platform]) {
    s.closeAllConnections();
    s.close();
  }
});

test('an admin gets the bar, asked for once with our secret, and a stranger gets nothing', async () => {
  answer = { status: 200, body: JSON.stringify({ v: 1, masjidName: ' Masjid\nAl-Noor ', timezone: 'UTC', apps: APPS }) };
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/shell`;
  assert.equal((await fetch(url)).status, 401);
  assert.deepEqual(asked, [], 'nobody signed in, nothing asked');
  const replies = await Promise.all([1, 2, 3].map(async () => (await fetch(url, { headers: { cookie } })).text()));
  for (const text of replies) {
    assert.deepEqual(JSON.parse(text), { shell: { masjidName: 'Masjid Al-Noor', apps: APPS }, self: 'display' });
    assert.ok(!text.includes(SECRET));
  }
  assert.deepEqual(asked, [{ url: '/api/fabric/shell', secret: SECRET }], 'every open panel shares one answer');
});

test('an outage keeps the last answer, and an older OpenMasjidOS has none', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 60_000 });
  const again = () => {
    t.mock.timers.tick(20_000);
    return fabric.platformShell();
  };
  for (const bad of [{ status: 500, body: '' }, { status: 200, body: '<html>' }, { status: 200, body: 'null' }, { status: 302, body: '', headers: { location: 'http://127.0.0.1:1/' } }]) {
    answer = bad;
    assert.equal((await again())?.masjidName, 'Masjid Al-Noor', JSON.stringify(bad));
  }
  answer = { status: 404, body: '' };
  assert.equal(await again(), null);
});

test('only what could be an app is one', () => {
  const read = (apps: unknown) => fabric.readShell({ v: 1, masjidName: 7, apps })?.apps;
  assert.deepEqual(read([null, 7, { name: 'No id' }, { id: '../x', name: 'X' }, { id: 'a/b' }, { id: 'ok', running: 'yes' }]), [
    { id: 'ok', name: 'ok', running: false },
  ]);
  assert.equal(read(Array.from({ length: 500 }, (_, i) => ({ id: `a${i}` })))?.length, 60);
  assert.equal(fabric.readShell({ v: 2, apps: [] }), null);
  assert.equal(fabric.readShell({ v: 1 }), null);
});

test('the dashboard’s style and clock come with the bar and with its look, and nothing odd does', async () => {
  const look = (style: unknown, clock: unknown) => {
    const { style: s, clock: c } = fabric.readShell({ v: 1, apps: [], style, clock }) ?? {};
    return [s, c];
  };
  assert.deepEqual(look('plain', { show: false, hour24: true, timezone: 'Asia/Karachi' }), ['plain', { show: false, hour24: true, timezone: 'Asia/Karachi' }]);
  assert.deepEqual(look('"><b>', { show: 1, hour24: 'yes', timezone: 'Not/AZone' }), [undefined, { show: true, hour24: false, timezone: '' }]);
  for (const none of [undefined, null, 7]) assert.deepEqual(look(none, none), [undefined, undefined], 'an older OpenMasjidOS says nothing');

  answer = { status: 200, body: JSON.stringify({ v: 1, theme: 'dark', style: 'plain', clock: { show: true, hour24: true, timezone: '' }, secret: 'x' }) };
  assert.deepEqual(await fabric.platformAppearance(), { theme: 'dark', style: 'plain', clock: { show: true, hour24: true, timezone: '' } });
});
