// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/** The search in the top bar: what it finds, where that goes, the keys, and what it must never show. */
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { Search } from './find';
import type { Jump } from './jump';
import type { AppState, PlatformShell } from './types';
import { mount, type Mounted } from '../testing/dom';

let m: Mounted;
let went: Jump[] = [];
afterEach(() => m.unmount());

const start = async (omosBase: string) => {
  went = [];
  const state = {
    omosBase, tvs: [{ id: 'tv_1', name: 'Main prayer hall', room: 'Ground floor' }],
    timetables: [{ id: 'tt_1', name: 'Ramadan', masjidName: 'Masjid Bilal' }],
    sources: [{ id: 's1', name: 'Imam camera', type: 'camera', url: 'rtsp://admin:hunter2@10.0.0.5/live' }],
  } as unknown as AppState;
  const shell: PlatformShell = { masjidName: '', apps: [{ id: 'display', name: 'Display', running: true }, { id: 'kiosk', name: 'Kiosk', running: false }] };
  m = await mount(createElement(Search, { state, shell: omosBase ? shell : null, self: 'display', onGo: (to) => went.push(to) }));
};
const box = () => document.querySelector<HTMLInputElement>('.c-find__bar input');
const press = (key: string, more: KeyboardEventInit = {}, on: Element = box() ?? document.body) =>
  act(async () => void on.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more })));
const type = (words: string) => act(async () => {
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(box(), words);
  box()!.dispatchEvent(new window.Event('input', { bubbles: true }));
});
const found = () => [...document.querySelectorAll('[role=option]')].map((o) => [o.querySelector('bdi')?.textContent ?? 'all', o.getAttribute('href')]);

test('a screen, a timetable and a camera are found and opened here', async () => {
  await start('');
  for (const [words, to] of [['ground main', { tab: 'screens', id: 'tv_1' }], ['ramad', { tab: 'timetables', id: 'tt_1' }], ['imam', { tab: 'sources', id: 's1' }], ['volunteers', { tab: 'settings', section: 'volunteers' }]] as const) {
    await press('/');
    await type(words);
    await press('Enter');
    assert.deepEqual(went.pop(), to, words);
    assert.equal(box(), null, 'and the search is put away');
  }
});

test('under OpenMasjidOS its apps, pages and settings are found too, as links in this tab', async () => {
  await start('http://192.168.1.10');
  await press('k', { ctrlKey: true });
  const at = 'http://192.168.1.10';
  await type('kiosk');
  assert.deepEqual(found(), [['Kiosk', `${at}/open/kiosk`], ['all', `${at}/?search=1&q=kiosk`]]);
  await type('remote');
  assert.deepEqual(found()[0], ['Remote access', `${at}/settings/remote`]);
  await type('a & b');
  assert.deepEqual(found(), [['all', `${at}/?search=1&q=a%20%26%20b`]]);
  assert.equal(document.querySelectorAll('[target]').length, 0);
});

test('on its own nothing of OpenMasjidOS is offered', async () => {
  await start('');
  await press('/');
  for (const words of ['kiosk', 'remote', 'topology', 'zzz']) {
    await type(words);
    assert.deepEqual(found(), [], words);
  }
  assert.match(document.querySelector('.c-find__note')?.textContent ?? '', /Nothing/);
});

test('a camera’s address is neither shown nor searched: its password is in it', async () => {
  await start('http://192.168.1.10');
  await press('/');
  await type('hunter2');
  assert.equal(found().length, 1);
  await type('imam');
  assert.doesNotMatch(document.body.innerHTML, /hunter2|10\.0\.0\.5/);
});

test('"/" is a letter while typing; the arrows go round; Escape and a press beside it close it', async () => {
  await start('http://192.168.1.10');
  const field = document.body.appendChild(document.createElement('input'));
  await press('/', {}, field);
  assert.equal(box(), null);
  field.remove();
  await press('/');
  await type('se');
  const n = found().length;
  const selected = () => [...document.querySelectorAll('[role=option]')].findIndex((o) => o.getAttribute('aria-selected') === 'true');
  await press('ArrowUp');
  assert.equal(selected(), n - 1);
  await press('ArrowDown');
  assert.equal(selected(), 0);
  await press('Escape');
  assert.equal(box(), null);
  await press('/');
  await act(async () => void document.querySelector('.modal-backdrop')!.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true })));
  assert.equal(box(), null);
});
