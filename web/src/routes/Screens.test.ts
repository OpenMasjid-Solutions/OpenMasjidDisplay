// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/** Turning the picture for a TV hung on its side: offered on a Raspberry Pi screen only, and the
 *  choice names how the SET was turned while what is saved is how far the PICTURE turns. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { Screens } from './Screens';
import { ToastProvider } from '../ui';
import { mount } from '../../testing/dom';
import type { AppState } from '../types';

const state = (kind: 'pi' | 'rtsp') =>
  ({
    tvs: [{ id: 'tv_1', name: 'Hall', kind, defaultContent: { kind: 'timetable', id: 'tt' }, createdAt: '' }],
    timetables: [{ id: 'tt', name: 'Main', orientation: 'portrait' }],
    sources: [], schedules: [], statuses: [], rtsp: { port: 8554 }, settings: { webScreensBeta: true },
  }) as unknown as AppState;

const press = async (label: string) => {
  const b = [...document.body.querySelectorAll('button')].filter((x) => (x.getAttribute('aria-label') ?? x.textContent?.trim()) === label).pop();
  assert.ok(b, `no button called ${label}`);
  await act(async () => void b.dispatchEvent(new window.MouseEvent('click', { bubbles: true })));
};

for (const kind of ['pi', 'rtsp'] as const) {
  test(`a panel opened on the server itself ${kind === 'pi' ? 'says nothing about links on a Pi card, which has none' : 'warns that an rtsp link is no use elsewhere'}`, async (t) => {
    const real = Object.getOwnPropertyDescriptor(globalThis, 'location')!;
    Object.defineProperty(globalThis, 'location', { value: new URL('http://localhost:7860/'), configurable: true });
    const m = await mount(createElement(ToastProvider, null, createElement(Screens, { state: state(kind), refetch: async () => {} })));
    t.after(async () => {
      await m.unmount();
      Object.defineProperty(globalThis, 'location', real);
    });
    await press('Hall');
    await press('Connection');
    assert.equal(/viewing this on the server itself/.test(document.body.textContent ?? ''), kind === 'rtsp');
  });
}

const hung = () =>
  [...document.body.querySelectorAll('select')].find((s) => [...s.options].some((o) => /turned clockwise/.test(o.text)));

for (const kind of ['pi', 'rtsp'] as const) {
  test(`a ${kind} screen ${kind === 'pi' ? 'can' : 'cannot'} be turned`, async (t) => {
    let saved: Record<string, unknown> | null = null;
    const real = globalThis.fetch;
    globalThis.fetch = (async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') saved = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ devices: [] }), { status: 200 });
    }) as typeof fetch;
    const m = await mount(createElement(ToastProvider, null, createElement(Screens, { state: state(kind), refetch: async () => {} })));
    t.after(async () => {
      await m.unmount();
      globalThis.fetch = real;
    });
    await press('Hall');
    await press('Settings');
    await press('Edit screen');
    const select = hung();
    if (kind === 'rtsp') return assert.equal(select, undefined);
    assert.ok(select);
    assert.match(document.body.textContent ?? '', /This timetable is portrait/, 'a portrait timetable says why this matters');
    // A set turned clockwise needs its picture turned the other way.
    const clockwise = [...select.options].find((o) => /turned clockwise/.test(o.text))!;
    await act(async () => {
      select.value = clockwise.value;
      select.dispatchEvent(new window.Event('change', { bubbles: true }));
    });
    await press('Save');
    await m.settle();
    assert.equal((saved as Record<string, unknown> | null)?.rotate, 270);
  });
}

/** The page over three screens, one of them playing. */
const three = () => {
  const s = state('rtsp') as unknown as { tvs: object[]; statuses: object[] };
  s.tvs = [
    { id: 'a', name: 'Hall', room: 'Ground floor', kind: 'rtsp', defaultContent: { kind: 'timetable', id: 'tt' }, createdAt: '' },
    { id: 'b', name: 'Lobby', kind: 'web', defaultContent: { kind: 'timetable', id: 'tt' }, createdAt: '' },
    { id: 'c', name: 'Office', kind: 'web', defaultContent: { kind: 'off' }, createdAt: '' },
  ];
  s.statuses = [{ tvId: 'a', effective: { kind: 'timetable', id: 'tt' }, source: 'default', streamReady: true }];
  return createElement(ToastProvider, null, createElement(Screens, { state: s as unknown as AppState, refetch: async () => {} }));
};
const names = () => [...document.querySelectorAll('.c-tile [data-opens] bdi')].map((b) => b.textContent);

test('Change on a card opens the picker that asks first, and leaves the details closed', async (t) => {
  const m = await mount(three());
  t.after(() => m.unmount());
  await press('Change what Lobby shows');
  assert.match(document.querySelector('[role="dialog"]')?.textContent ?? '', /Change what Lobby shows.*It is showing Main now/);
  assert.equal(document.querySelector('.c-panel'), null);
  await press('Cancel');
  assert.equal(document.querySelector('[role="dialog"]'), null);
});

test('a card opens its details, and Escape closes them and goes back to that card', async (t) => {
  const m = await mount(three());
  t.after(() => m.unmount());
  await press('Lobby');
  assert.match(document.querySelector('.c-panel')?.textContent ?? '', /Offline.*browser hasn’t checked in/);
  assert.equal(document.activeElement?.className, 'c-panel__title');
  await act(async () => void window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' })));
  assert.equal(document.querySelector('.c-panel'), null);
  assert.equal(document.activeElement?.getAttribute('data-opens'), 'b');
});

test('the filters narrow the list by how a screen is doing and what it is', async (t) => {
  const m = await mount(three());
  t.after(() => m.unmount());
  const tick = async (label: string) => {
    const box = [...document.querySelectorAll('.c-check')].find((l) => l.textContent === label)!.querySelector('input')!;
    await act(async () => box.click());
  };
  assert.deepEqual(names(), ['Hall', 'Lobby', 'Office']);
  await tick('Web browser');
  assert.deepEqual(names(), ['Lobby', 'Office']);
  await tick('Needs a look');
  assert.deepEqual(names(), ['Lobby']);
  await tick('Needs a look');
  await tick('Working');
  assert.deepEqual(names(), []);
  await press('Clear filters');
  assert.equal(names().length, 3);
});
