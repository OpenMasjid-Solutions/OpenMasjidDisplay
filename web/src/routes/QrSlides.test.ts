// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/** Choosing an appeal sends its id and nothing else; with nothing to choose, the reason is shown; and a
 *  slide that was taken off says why. */
import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { QrSlides } from './QrSlides';
import type { AppState, Timetable } from '../types';
import { mount } from '../../testing/dom';

const tt = { id: 't1' } as Timetable;
const roof = { id: 'roof', title: 'New roof', type: 'zakat', url: 'https://give.masjid.org/roof', testMode: true };
let list: unknown;
let sent: { url: string; body: string }[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: string, init?: RequestInit) => {
  if (init?.method !== 'POST') return new Response(JSON.stringify(list));
  sent.push({ url, body: String(init.body) });
  return new Response(JSON.stringify({ id: 't1' }));
}) as typeof fetch;
after(() => void (globalThis.fetch = realFetch));
beforeEach(() => {
  list = { appeals: [roof], why: '' };
  sent = [];
});

const open = (qrSlides: unknown[] = [], seen: Partial<Record<'added' | 'removed', unknown>> = {}) =>
  mount(createElement(QrSlides, {
    tt,
    state: { omosBase: 'http://192.168.1.10', qrSlides } as unknown as AppState,
    onAdded: (u: Timetable) => void (seen.added = u.id),
    onRemove: (f: string) => void (seen.removed = f),
  }));
/** The dialog is drawn on the page itself, outside the component's own box. */
const page = () => document.body.textContent ?? '';
const press = async (m: Awaited<ReturnType<typeof open>>, label: string) => {
  document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click();
  for (let i = 0; i < 5; i++) await m.settle();
};

test('an appeal is added by its id alone', async (t) => {
  const seen: { added?: unknown } = {};
  const m = await open([], seen);
  t.after(() => m.unmount());
  await m.click('Add a donation QR slide');
  for (let i = 0; i < 5; i++) await m.settle();
  assert.match(page(), /New roof.*Zakat.*Test mode/);
  await press(m, 'Add New roof');
  assert.deepEqual(sent, [{ url: '/api/timetables/t1/qr-slides', body: '{"appealId":"roof"}' }]);
  assert.equal(seen.added, 't1');
});

test('with nothing to choose it says why, and offers the place to put it right', async (t) => {
  list = { appeals: [], why: 'OpenMasjid Donations isn’t shared online yet.' };
  const m = await open();
  t.after(() => m.unmount());
  await m.click('Add a donation QR slide');
  for (let i = 0; i < 5; i++) await m.settle();
  assert.match(page(), /isn’t shared online yet/);
  assert.ok(document.querySelector('a[href="http://192.168.1.10/open/donations?to=/admin%3Fgo%3Dappeals"]'));
  list = { appeals: [], why: 'OpenMasjid Donations isn’t available here.', missing: true };
  await m.click('Add a donation QR slide');
  for (let i = 0; i < 5; i++) await m.settle();
  assert.ok(document.querySelector('a[href="http://192.168.1.10/store"]'), 'not installed: the app store');
});

test('a slide taken off says why and can be removed; one from another timetable is not mentioned', async (t) => {
  const seen: { removed?: unknown } = {};
  const m = await open([
    { timetableId: 't1', file: 'a.png', appealId: 'roof', title: 'New roof', hidden: 'closed' },
    { timetableId: 't2', file: 'b.png', appealId: 'x', title: 'Elsewhere', hidden: 'closed' },
  ], seen);
  t.after(() => m.unmount());
  assert.match(page(), /New roof.*Not showing.*switched off in OpenMasjid Donations/);
  assert.doesNotMatch(page(), /Elsewhere/);
  await press(m, 'Remove the slide for New roof');
  assert.equal(seen.removed, 'a.png');
});
