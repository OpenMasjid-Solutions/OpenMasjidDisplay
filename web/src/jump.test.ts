// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/**
 * Links from the dashboard, followed through the real app: they open the right place and change
 * nothing. Every request the panel makes is recorded, so "changes nothing" is checked and not assumed.
 */
import test, { after, afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { App } from './App';
import { ALL_CAPABILITIES } from './types';
import { mount, type Mounted } from '../testing/dom';

(globalThis as { __APP_VERSION__?: string }).__APP_VERSION__ = '0.0.0-test';
const state = {
  tvs: [
    { id: 'tv_1', name: 'Hall', kind: 'rtsp', defaultContent: { kind: 'timetable', id: 'tt_1' }, createdAt: '' },
    { id: 'tv_2', name: 'Lobby', kind: 'rtsp', defaultContent: { kind: 'off' }, createdAt: '' },
  ],
  timetables: [{ id: 'tt_1', name: 'Main', orientation: 'landscape', latitude: 1, longitude: 1, timezone: 'UTC', method: 'MWL', asrMadhab: 'Hanafi' }],
  sources: [{ id: 'src_1', name: 'Imam camera', type: 'camera', url: 'rtsp://viewer7:hunter2@10.0.20.11:554/live', mode: 'direct', quality: '1080p', enabled: true }],
  schedules: [], statuses: [], omosBase: 'http://192.168.1.10', rtsp: { port: 8554 },
  settings: { webScreensBeta: false, defaultQuality: '720p', scheduleTimezone: 'UTC', volunteerEnabled: false, volunteerRemote: false, whatsapp: { iqamahChange: { enabled: false, groupId: '', groupName: '', daysBefore: 1 } } },
  volunteer: { pinSet: false, port: 8081 },
};
let signedIn = true;
let changes: { url: string; body: unknown }[] = [];
const real = { fetch: globalThis.fetch, socket: globalThis.WebSocket };
globalThis.WebSocket = class { close() {} } as unknown as typeof WebSocket;
globalThis.fetch = (async (url: string, init?: RequestInit) => {
  if (init?.method && init.method !== 'GET') changes.push({ url: String(url), body: JSON.parse(String(init.body ?? 'null')) });
  if (String(url).endsWith('/api/login')) signedIn = true;
  if (String(url).endsWith('/api/session')) return new Response(JSON.stringify({ authed: signedIn, hasPassword: true, capabilities: ALL_CAPABILITIES }));
  return new Response(JSON.stringify(String(url).endsWith('/api/state') ? state : {}));
}) as typeof fetch;
after(() => { globalThis.fetch = real.fetch; globalThis.WebSocket = real.socket; });

let m: Mounted | null = null;
beforeEach(() => { signedIn = true; changes = []; });
afterEach(async () => { await m?.unmount(); m = null; });

const page = () => document.body.textContent ?? '';
const title = () => document.querySelector('h1')?.textContent;
const dialog = () => document.querySelector('[role="dialog"]');
const jumped = () => document.querySelector('[data-jump]')?.textContent ?? '';
const settle = async (until: () => boolean) => { for (let i = 0; i < 50 && !until(); i++) await m!.settle(); };
const open = async (address: string) => {
  await m?.unmount();
  history.replaceState(null, '', address);
  m = await mount(createElement(App));
  await settle(() => !!document.querySelector('.page-title'));
};
const press = async (label: string) => {
  const b = [...document.querySelectorAll('button')].filter((x) => x.textContent?.trim() === label).pop();
  assert.ok(b, `no button called ${label}`);
  assert.equal(b.disabled, false, `${label} is disabled`);
  await act(async () => void b.dispatchEvent(new window.MouseEvent('click', { bubbles: true })));
  for (let i = 0; i < 5; i++) await m!.settle();
};

test('each page and settings section opens, at the root and under a tunnel path', async () => {
  for (const base of ['/', '/display/']) {
    for (const [query, want] of [
      ['', 'Screens'], ['?page=screens', 'Screens'], ['?page=timetables', 'Timetables'], ['?page=media', 'Media & cameras'],
      ['?page=schedule', 'Schedule'], ['?page=settings', 'Settings'], ['?page=constructor', 'Screens'],
    ]) {
      await open(base + query);
      assert.match(title() ?? '', new RegExp(`^${want}`), base + query);
    }
    for (const [section, want] of [['appearance', 'Appearance'], ['volunteers', 'Volunteers'], ['notifications', 'Notifications'], ['advanced', 'Advanced'], ['nope', 'Appearance']]) {
      await open(`${base}?page=settings&section=${section}`);
      assert.equal(document.querySelector('.settings-nav [aria-current="page"]')?.textContent?.trim(), want);
    }
  }
  assert.deepEqual(changes, []);
});

test('a link to a screen, a camera or a timetable points at its card', async () => {
  for (const [query, want] of [['?screen=tv_2', /Lobby/], ['?source=src_1', /Imam camera/], ['?timetable=tt_1', /Main/]] as const) {
    await open(`/${query}`);
    assert.match(jumped(), want);
    assert.equal(document.querySelectorAll('[data-jump]').length, 1);
    assert.equal(document.activeElement, document.querySelector('[data-jump]'));
    assert.equal(dialog(), null, query);
  }
  assert.deepEqual(changes, []);
});

test('a link to a camera never opens its edit form or shows its password, whatever else it asks for', async () => {
  for (const extra of ['', '&open=edit', '&open=change', '&open=add', '&edit=', '&open=show']) {
    await open(`/?source=src_1${extra}`);
    const shown = document.body.innerHTML + [...document.querySelectorAll('input')].map((i) => i.value).join();
    assert.doesNotMatch(shown, /hunter2|viewer7/, extra);
    assert.equal(!!dialog(), extra === '&open=show', extra);
  }
  assert.deepEqual(changes, []);
});

test('changing a screen from a link: nothing happens until it is confirmed', async () => {
  await open('/?screen=tv_1&open=change');
  assert.match(dialog()?.textContent ?? '', /Change what Hall shows.*It is showing Main now/);
  assert.equal(location.search, '?screen=tv_1', 'a refresh does not open it again');
  const confirm = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Change this screen');
  assert.equal(confirm?.disabled, true, 'nothing chosen yet');
  await press('Imam camera');
  assert.deepEqual(changes, [], 'choosing is not confirming');
  await press('Change this screen');
  assert.deepEqual(changes, [{ url: '/api/tvs/tv_1/set', body: { content: { kind: 'source', id: 'src_1' }, until: null } }]);
  assert.equal(dialog(), null);
});

test('showing a camera from a link: the screen is chosen, then confirmed; Cancel changes nothing', async () => {
  await open('/?source=src_1&open=show');
  await press('Lobby');
  await press('Cancel');
  assert.deepEqual([changes, dialog()], [[], null]);
  await open('/?source=src_1&open=show');
  await press('Lobby');
  assert.deepEqual(changes, []);
  await press('Show it on this screen');
  assert.deepEqual(changes, [{ url: '/api/tvs/tv_2/set', body: { content: { kind: 'source', id: 'src_1' }, until: null } }]);
});

test('adding a camera from a link opens the empty form, once', async () => {
  await open('/?page=media&open=add');
  assert.ok(dialog());
  assert.equal(location.search, '?page=media');
  assert.deepEqual(changes, []);
  await press('Cancel');
  await press('Screens');
  await press('Media');
  assert.equal(dialog(), null, 'coming back to the page is not following the link again');
});

test('something that is gone opens its page and says so, and opens nothing in its place', async () => {
  for (const [query, tab, says] of [
    ['?screen=x&open=change', /^Screens/, 'That screen isn’t here any more.'],
    ['?source=x&open=show', /^Media/, 'That source isn’t here any more.'],
    ['?timetable=x', /^Timetables/, 'That timetable isn’t here any more.'],
  ] as const) {
    await open(`/${query}`);
    assert.match(title() ?? '', tab);
    assert.ok(page().includes(says), query);
    assert.equal(dialog(), null);
  }
  await press('Screens');
  assert.doesNotMatch(page(), /any more/, 'the notice goes when somebody moves on');
});

test('the link is still there after signing in', async () => {
  signedIn = false;
  await open('/?screen=tv_2&open=change');
  assert.ok(document.querySelector('input[type="password"]'));
  assert.equal(location.search, '?screen=tv_2&open=change');
  await act(async () => void document.querySelector('form')!.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })));
  await settle(() => !!dialog());
  assert.match(dialog()?.textContent ?? '', /Change what Lobby shows/);
  assert.deepEqual(changes.map((c) => c.url), ['/api/login']);
});
