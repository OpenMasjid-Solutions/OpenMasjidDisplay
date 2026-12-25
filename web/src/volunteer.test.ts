// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/** The volunteer page, when the phone cannot reach the server and when no display is chosen. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { VolunteerApp } from './VolunteerApp';
import { mount } from '../testing/dom';

function serve(t: { after: (fn: () => void) => void }, answer: (method: string, url: string, body: unknown) => unknown) {
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: RequestInit) =>
    new Response(JSON.stringify(answer(init?.method ?? 'GET', String(url), init?.body ? JSON.parse(String(init.body)) : null)), { status: 200 })) as typeof fetch;
  t.after(() => {
    globalThis.fetch = real;
  });
}

async function fill(placeholder: RegExp, value: string): Promise<void> {
  const input = [...document.querySelectorAll('input')].find((i) => placeholder.test(i.placeholder))!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
}

test('no connection is not "the page is off", and it comes back by itself', async (t) => {
  let up = false;
  serve(t, () => {
    if (!up) throw new TypeError('Failed to fetch');
    return { enabled: false, authed: false };
  });
  t.mock.timers.enable({ apis: ['setInterval'] });
  const m = await mount(createElement(VolunteerApp));
  await m.settle();
  assert.match(m.html(), /Can’t connect/);
  assert.doesNotMatch(m.html(), /page is off/);
  up = true;
  await act(async () => t.mock.timers.tick(5000));
  await m.settle();
  await m.settle();
  assert.match(m.html(), /page is off/, 'the server answered, and that is what it said');
  await m.unmount();
});

test('a report with no display chosen is not sent to every screen', async (t) => {
  const posted: { targets: string[] }[] = [];
  serve(t, (method, url, body) => {
    if (url.endsWith('/session')) return { enabled: true, authed: true };
    if (url.endsWith('/tvs')) return { tvs: [], options: { timetables: [], sources: [] } };
    if (method === 'POST') posted.push(body as { targets: string[] });
    return { reports: [], timetables: [{ id: 'hall', name: 'Main hall' }] };
  });
  const m = await mount(createElement(VolunteerApp));
  await m.settle();
  await m.click('Report');
  await m.settle();
  await fill(/plate/, 'ABC 123');
  await fill(/Where/, 'Gate');
  await fill(/Reason/, 'Blocking');
  const label = /class="btn btn--primary[^"]*"[^>]*>(?:<svg.*?<\/svg>)?\s*([^<]+)/.exec(m.html())![1].trim();

  await m.click('Main hall');
  await m.click('Main hall'); // chosen, then un-chosen
  await m.click(label);
  assert.equal(posted.length, 0);
  assert.match(document.body.innerHTML, /Choose which display/);

  await m.click('Main hall');
  await m.click(label);
  assert.deepEqual(posted.map((p) => p.targets), [['hall']]);
  await m.unmount();
});
