// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/** The masjid's details from OpenMasjidOS: asked for with our secret, checked before use, and never a
 *  reason for anything to break. They are only offered, so reading them must leave the store alone. */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Orchestrator } from './orchestrator';
import type { Store } from './store';

const SECRET = 'test-app-secret-not-a-real-one';
const FULL = {
  v: 1, name: 'Masjid Al-Noor', address: '12 High Street\nLansdale, PA', timezone: 'America/New_York', currency: 'usd',
  email: 'office@masjid.example', phone: '1', website: '', latitude: 40.24, longitude: -75.28, hasLogo: true,
};
const WANT = { name: 'Masjid Al-Noor', address: '12 High Street Lansdale, PA', timezone: 'America/New_York', latitude: 40.24, longitude: -75.28 };

let answer: { status: number; body: string; headers?: Record<string, string> };
let asked: { url?: string; secret?: unknown }[] = [];
const platform = http.createServer((req, res) => {
  asked.push({ url: req.url, secret: req.headers['x-openmasjid-app-secret'] });
  res.writeHead(answer.status, answer.headers).end(answer.body);
});
let server: http.Server;
let store: Store;
let cookie = '';
let masjidProfile: typeof import('./fabric').masjidProfile;

const listen = (s: http.Server) => new Promise<number>((r) => s.listen(0, '127.0.0.1', () => r((s.address() as AddressInfo).port)));

before(async () => {
  // config reads the environment when it is first required.
  process.env.OPENMASJID_BASE_URL = `http://127.0.0.1:${await listen(platform)}`;
  process.env.OPENMASJID_APP_SECRET = SECRET;
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'omd-masjid-'));
  ({ masjidProfile } = require('./fabric') as typeof import('./fabric'));
  const { createApi } = require('./api') as typeof import('./api');
  const { makeToken, SESSION_COOKIE } = require('./auth') as typeof import('./auth') & { SESSION_COOKIE?: string };
  store = new (require('./store') as typeof import('./store')).Store();
  cookie = `${SESSION_COOKIE ?? 'omd_session'}=${makeToken(store.secret)}`;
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

const ask = (body: unknown, status = 200) => {
  answer = { status, body: typeof body === 'string' ? body : JSON.stringify(body) };
  return masjidProfile();
};

test('an admin gets the details, asked for with our secret, and nothing is saved', async () => {
  answer = { status: 200, body: JSON.stringify(FULL) };
  const before = JSON.stringify(store.db);
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/masjid-profile`;
  asked = [];
  assert.equal((await fetch(url)).status, 401);
  assert.deepEqual(asked, [], 'nobody signed in, nothing asked');
  const r = await fetch(url, { headers: { cookie } });
  const text = await r.text();
  assert.deepEqual(JSON.parse(text), { masjid: WANT });
  assert.ok(!text.includes(SECRET));
  assert.deepEqual(asked, [{ url: '/api/fabric/masjid', secret: SECRET }]);
  assert.equal(JSON.stringify(store.db), before);
});

test('an older OpenMasjidOS, an error, or nonsense is no details at all', async () => {
  for (const [body, status] of [['', 404], ['', 500], ['<html>', 200], ['null', 200], [{ ...FULL, v: 2 }, 200], [{}, 200]] as const) {
    assert.equal(await ask(body, status), null, `${status} ${JSON.stringify(body)}`);
  }
  answer = { status: 302, body: '', headers: { location: 'http://127.0.0.1:1/' } };
  assert.equal(await masjidProfile(), null, 'our secret is not carried to another address');
});

test('a detail that could not be right counts as not set', async () => {
  const none = { latitude: null, longitude: null };
  assert.deepEqual(await ask({ ...FULL, latitude: 95 }), { ...WANT, ...none });
  assert.deepEqual(await ask({ ...FULL, longitude: null }), { ...WANT, ...none }, 'one coordinate is no use');
  assert.deepEqual(await ask({ ...FULL, latitude: '40.24' }), { ...WANT, ...none });
  assert.deepEqual(await ask({ ...FULL, timezone: 'Mars/Olympus', name: 7 }), { ...WANT, timezone: '', name: '' });
});
