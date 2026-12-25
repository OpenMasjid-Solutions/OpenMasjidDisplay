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

for (const kind of ['pi', 'rtsp'] as const) {
  test(`a panel opened on the server itself ${kind === 'pi' ? 'says nothing about links on a Pi card, which has none' : 'warns that an rtsp link is no use elsewhere'}`, async (t) => {
    const real = Object.getOwnPropertyDescriptor(globalThis, 'location')!;
    Object.defineProperty(globalThis, 'location', { value: new URL('http://localhost:7860/'), configurable: true });
    const m = await mount(createElement(ToastProvider, null, createElement(Screens, { state: state(kind), refetch: async () => {} })));
    t.after(async () => {
      await m.unmount();
      Object.defineProperty(globalThis, 'location', real);
    });
    assert.match(document.body.textContent ?? '', /Hall/);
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
    const press = async (label: string) => {
      const b = [...document.body.querySelectorAll('button')].filter((x) => (x.getAttribute('aria-label') ?? x.textContent?.trim()) === label).pop();
      assert.ok(b, `no button called ${label}`);
      await act(async () => void b.dispatchEvent(new window.MouseEvent('click', { bubbles: true })));
    };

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
