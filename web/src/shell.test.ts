// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/** The top bar: OpenMasjidOS's own when it runs there, this app's own name when it does not, and never a new tab. */
import test, { after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { TopBar } from './shell';
import type { AppState } from './types';
import { mount, type Mounted } from '../testing/dom';

let answer: unknown = null;
let asked = 0;
const real = globalThis.fetch;
globalThis.fetch = (async () => (asked++, new Response(JSON.stringify(answer), { status: answer ? 200 : 502 }))) as typeof fetch;
after(() => { globalThis.fetch = real; });
let m: Mounted;
afterEach(() => m.unmount());

const show = async (omosBase: string, masjidName: string, shell: unknown) => {
  answer = shell;
  asked = 0;
  m = await mount(createElement(TopBar, { state: { omosBase, timetables: [{ masjidName }] } as unknown as AppState }));
  for (let i = 0; i < 5; i++) await m.settle();
};
const links = () => [...document.querySelectorAll('a')].map((a) => [a.getAttribute('aria-label') ?? a.textContent, a.getAttribute('href')]);
const name = () => document.querySelector('.c-masjid')?.textContent;

test('under OpenMasjidOS: its brand, Home and every app, all in this tab', async () => {
  await show('http://192.168.1.10', 'Our Masjid', { self: 'display', shell: { masjidName: 'Masjid Al-Noor', apps: [
    { id: 'donations', name: 'Donations', running: true }, { id: 'display', name: 'Display', running: true }, { id: 'a b/c', name: 'Kiosk', running: false },
  ] } });
  assert.deepEqual(links(), [
    ['OpenMasjidOS', 'http://192.168.1.10'], ['Home', 'http://192.168.1.10'],
    ['Donations', 'http://192.168.1.10/open/donations'], ['Display', '/'], ['Kiosk (off)', 'http://192.168.1.10/open/a%20b%2Fc'],
  ]);
  assert.equal(document.querySelectorAll('a[target]').length, 0);
  assert.equal(document.querySelector('[aria-current="page"]')?.textContent, 'Display');
  assert.equal(name(), 'Masjid Al-Noor');
});

test('an OpenMasjidOS too old to say: Home and this app, and the name from the first timetable', async () => {
  for (const nothing of [{ shell: null, self: 'display' }, null]) {
    await show('http://192.168.1.10', 'Masjid Bilal', nothing);
    assert.deepEqual(links().map(([l]) => l), ['OpenMasjidOS', 'Home', 'Display']);
    assert.equal(name(), 'Masjid Bilal');
    if (nothing) await m.unmount();
  }
});

test('on its own: this app’s name, no links to anywhere else, and nothing asked for', async () => {
  await show('', 'Our Masjid', null);
  assert.deepEqual(links(), [['OpenMasjid Display', '/']]);
  assert.equal(name(), undefined, '"Our Masjid" is nobody’s name');
  assert.equal(asked, 0);
});
