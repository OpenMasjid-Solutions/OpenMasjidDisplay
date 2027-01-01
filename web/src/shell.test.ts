// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/** The top bar: OpenMasjidOS's own when it runs there, this app's own name when it does not, and never a new tab. */
import test, { after, afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { TopBar, clockText } from './shell';
import { prefsStore } from './prefs';
import type { AppState } from './types';
import { mount, type Mounted } from '../testing/dom';

let answer: unknown = null;
let asked = 0;
const real = globalThis.fetch;
globalThis.fetch = (async () => (asked++, new Response(JSON.stringify(answer), { status: answer ? 200 : 502 }))) as typeof fetch;
after(() => { globalThis.fetch = real; });
let m: Mounted;
afterEach(() => m.unmount());

beforeEach(() => prefsStore.patch({ style: 'colorful', followOmos: true, clock: { show: true, hour24: false, timezone: '' } }));

const show = async (omosBase: string, masjidName: string, shell: unknown) => {
  answer = shell;
  asked = 0;
  m = await mount(createElement(TopBar, { state: { omosBase, timetables: [{ masjidName }] } as unknown as AppState }));
  for (let i = 0; i < 5; i++) await m.settle();
};
/** The wide bar's links, and then a phone's: its own name and its row of apps. */
const links = (phone = false) => [...document.querySelectorAll('a')].filter((a) => !!a.closest('.c-brand--phone, .c-phone-apps') === phone).map((a) => [a.getAttribute('aria-label') ?? a.textContent, a.getAttribute('href')]);
const name = () => document.querySelector('.c-masjid')?.textContent;

test('under OpenMasjidOS: its brand, Home and every app, all in this tab', async () => {
  await show('http://192.168.1.10', 'Our Masjid', { self: 'display', shell: { masjidName: 'Masjid Al-Noor', apps: [
    { id: 'donations', name: 'Donations', running: true }, { id: 'display', name: 'Display', running: true }, { id: 'a b/c', name: 'Kiosk', running: false },
  ] } });
  assert.deepEqual(links(), [
    ['OpenMasjidOS', 'http://192.168.1.10'], ['Home', 'http://192.168.1.10'],
    ['Donations', 'http://192.168.1.10/open/donations'], ['Display', '/'], ['Kiosk (off)', 'http://192.168.1.10/open/a%20b%2Fc'],
  ]);
  assert.deepEqual(links(true), [['Display', '/'], ...links().slice(1)], 'a phone has the same ones, under its own name');
  assert.equal(document.querySelectorAll('a[target]').length, 0);
  // Its own tab is as wide as the others, or they would all move along on the way in from the dashboard.
  assert.equal(document.querySelector('[aria-current="page"]')?.textContent, '');
  assert.deepEqual([...document.querySelectorAll('.c-apptabs .c-dot')].map((d) => d.className), ['c-dot c-dot--ok', 'c-dot c-dot--ok', 'c-dot c-dot--off']);
  assert.equal(name(), 'Masjid Al-Noor');
});

test('under OpenMasjidOS the name is the dashboard’s, or none: never a timetable’s', async () => {
  for (const nothing of [{ shell: null, self: 'display' }, { shell: { masjidName: '', apps: [] }, self: 'display' }, null]) {
    await show('http://192.168.1.10', 'Masjid Bilal', nothing);
    assert.deepEqual(links().map(([l]) => l), ['OpenMasjidOS', 'Home', 'Display']);
    assert.equal(name(), undefined);
    if (nothing) await m.unmount();
  }
});

test('on its own: this app’s name, no links to anywhere else, and nothing asked for', async () => {
  await show('', 'Our Masjid', null);
  assert.deepEqual(links(), [['OpenMasjid Display', '/']]);
  assert.deepEqual(links(true), [['Display', '/']]);
  assert.equal(name(), undefined, '"Our Masjid" is nobody’s name');
  assert.equal(asked, 0);
  await m.unmount();
  await show('', 'Masjid Bilal', null);
  assert.equal(name(), 'Masjid Bilal');
});

test('the clock is the dashboard’s: hidden, 24-hour or in its time zone when that is', async () => {
  const look = (clock: object) => show('http://192.168.1.10', '', { self: 'display', shell: { masjidName: '', apps: [], clock } });
  await look({ show: false, hour24: false, timezone: '' });
  assert.equal(document.querySelector('.c-clock'), null);
  await m.unmount();
  await look({ show: true, hour24: true, timezone: 'Asia/Karachi' });
  assert.ok(document.querySelector('.c-clock'));
  const at = new Date('2026-12-30T20:05:00Z');
  assert.match(clockText(at, true, 'Asia/Karachi').time, /^0?1:05$/);
  assert.match(clockText(at, false, 'Asia/Karachi').time, /^1:05\s?AM$/);
  assert.match(clockText(at, false, 'Asia/Karachi').date, /31/);
  assert.deepEqual(clockText(at, true, ''), clockText(at, true, Intl.DateTimeFormat().resolvedOptions().timeZone), 'no zone is this browser’s own');
  assert.deepEqual(clockText(at, true, 'Not/AZone'), clockText(at, true, ''));
});

test('the dashboard’s style arrives with its bar, unless this panel has its own look', async () => {
  const plain = { self: 'display', shell: { masjidName: '', apps: [], style: 'plain' } };
  await show('http://192.168.1.10', '', plain);
  assert.equal(document.documentElement.getAttribute('data-style'), 'plain');
  await m.unmount();
  prefsStore.patch({ style: 'colorful', followOmos: false });
  await show('http://192.168.1.10', '', plain);
  assert.equal(document.documentElement.getAttribute('data-style'), 'colorful');
});
