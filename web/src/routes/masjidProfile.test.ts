// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/** The masjid's details from OpenMasjidOS in the timetable editor: a saved value is never replaced by
 *  itself, a new timetable's empty fields are filled in and say so, and nothing is kept until Save. */
import test, { after, afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { TimetableEditor, Timetables, toForm } from './Timetables';
import { ToastProvider } from '../ui';
import type { AppState, Timetable } from '../types';
import { mount, type Mounted } from '../../testing/dom';

const OS = { name: 'Masjid Al-Noor', address: '12 High Street', timezone: 'America/New_York', latitude: 40.24, longitude: -75.28 };
const base = {
  omosBase: 'http://192.168.1.10', timetables: [] as Timetable[], themes: [], hadithDefaults: [], sources: [], tvs: [],
  settings: { defaultQuality: '720p', scheduleTimezone: 'Europe/London' },
} as unknown as AppState;
const made = (over: Partial<Timetable>) =>
  ({ ...toForm(null, base), id: 'tt_1', masjidName: 'Our Masjid', location: '', latitude: null, longitude: null, timezone: '', ...over }) as unknown as Timetable;
const OWN = { masjidName: 'Masjid Bilal', location: 'Leeds', latitude: 53.8, longitude: -1.55, timezone: 'Europe/London' };

let profile: unknown;
let saved: { method: string; body: Record<string, unknown> }[] = [];
let opened: string[] = [];
const real = { fetch: globalThis.fetch, open: window.open };
globalThis.fetch = (async (url: string, init?: RequestInit) => {
  if (String(url).endsWith('/api/masjid-profile')) return profile ? new Response(JSON.stringify({ masjid: profile })) : new Response('{}', { status: 502 });
  if (/\/api\/timetables(\/tt_1)?$/.test(String(url)) && init?.method !== 'GET') saved.push({ method: String(init?.method), body: JSON.parse(String(init?.body)) });
  return new Response(JSON.stringify({ id: 'tt_9', hotspots: [] }));
}) as typeof fetch;
window.open = ((url: string) => (opened.push(url), null)) as typeof window.open;
after(() => { globalThis.fetch = real.fetch; window.open = real.open; });

let m: Mounted;
beforeEach(() => { profile = OS; saved = []; opened = []; });
afterEach(async () => { await m.unmount(); });
const show = async (el: ReturnType<typeof createElement>) => {
  m = await mount(createElement(ToastProvider, null, el));
  for (let i = 0; i < 10; i++) await m.settle();
};
const edit = async (tt: Timetable, query = '') => {
  history.replaceState(null, '', `/?edit=tt_1${query}`);
  await show(createElement(TimetableEditor, { state: { ...base, timetables: [tt] }, tt, onClose() {}, onSaved() {} }));
};
const use = async (what: string) => {
  const b = document.querySelector(`button[aria-label="Use this ${what}"]`);
  assert.ok(b, `no offer of the ${what}`);
  await act(async () => void b.dispatchEvent(new window.MouseEvent('click', { bubbles: true })));
};
const fields = (b: Record<string, unknown>) => [b.masjidName, b.location, String(b.latitude ?? ''), String(b.longitude ?? ''), b.timezone];
const MINE = ['Masjid Bilal', 'Leeds', '53.8', '-1.55', 'Europe/London'];
const THEIRS = ['Masjid Al-Noor', '12 High Street', '40.24', '-75.28', 'America/New_York'];

test('saved details are never replaced: saving something else keeps them, even on a link that says new', async () => {
  for (const query of ['', '&new=1']) {
    saved = [];
    if (query) await m.unmount();
    await edit(made(OWN), query);
    assert.doesNotMatch(m.html(), /Filled in from OpenMasjidOS/);
    assert.equal([...document.querySelectorAll('button')].filter((b) => b.textContent === 'Use this').length, 4);
    await m.click('Save changes');
    assert.deepEqual(fields(saved[0].body), MINE);
  }
});

test('"Use this" changes one field, and only once it is saved', async () => {
  await edit(made(OWN));
  await use('time zone');
  assert.match(m.html(), /Time zone:<\/b> Filled in from OpenMasjidOS/);
  assert.equal(saved.length, 0);
  await m.click('Save changes');
  assert.deepEqual(fields(saved[0].body), [...MINE.slice(0, 4), 'America/New_York']);
});

test('a timetable already in use with nothing set is offered the details, not given them', async () => {
  await edit(made({}));
  assert.doesNotMatch(m.html(), /Filled in from OpenMasjidOS/);
  await use('latitude and longitude');
  await use('time zone');
  await m.click('Save changes');
  assert.deepEqual(fields(saved[0].body), ['Our Masjid', '', '40.24', '-75.28', 'America/New_York']);
});

test('a new timetable’s empty fields are filled in, marked, and kept only on Save', async () => {
  await edit(made({}), '&new=1');
  assert.equal(m.html().match(/Filled in from OpenMasjidOS/g)?.length, 4);
  assert.equal(location.search, '?edit=tt_1');
  assert.equal(saved.length, 0);
  await m.click('Save changes');
  assert.deepEqual(fields(saved[0].body), THEIRS);
});

test('making a timetable saves nothing from OpenMasjidOS, and leaves the time zone to be filled in', async () => {
  const settings = { ...base.settings, scheduleTimezone: '' };
  await show(createElement(Timetables, { state: { ...base, settings }, refetch: async () => {} }));
  await m.click('New timetable');
  assert.deepEqual([saved[0].method, fields(saved[0].body)], ['POST', ['Our Masjid', '', '', '', '']]);
  assert.deepEqual(opened, ['/?edit=tt_9&new=1']);
});

test('without an answer the editor is as it always was', async () => {
  profile = null;
  await edit(made(OWN), '&new=1');
  assert.doesNotMatch(m.html(), /OpenMasjidOS (has|knows)|Filled in/);
  await m.click('Save changes');
  assert.deepEqual(fields(saved[0].body), MINE);
});
