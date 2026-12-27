// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/** The Settings page: which sections a host gets, what is kept out of the way under Advanced, and
 *  that looking at another section never throws away what somebody was half-way through typing. */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { SettingsPage } from './Settings';
import { CapabilitiesProvider } from '../capabilities';
import { ToastProvider } from '../ui';
import { ALL_CAPABILITIES, type AppState, type Capabilities } from '../types';
import { mount, type Mounted } from '../../testing/dom';

const PI: Capabilities = {
  host: 'pi', whatsapp: false, companion: false, sso: false, notifications: false, widget: false,
  terminal: false, remoteAccess: false, screens: 'self', editable: true,
};
const state = {
  settings: {
    defaultQuality: '720p', scheduleTimezone: 'America/New_York', webScreensBeta: false, volunteerEnabled: false, volunteerRemote: false,
    whatsapp: { iqamahChange: false, groupId: '', groupLabel: '', timetableId: '', daysBefore: 3 },
  },
  timetables: [], omosBase: '', volunteer: { pinSet: false, port: 8081 },
} as unknown as AppState;

const realFetch = globalThis.fetch;
before(() => {
  (globalThis as { __APP_VERSION__?: string }).__APP_VERSION__ = '9.9.9'; // the build defines it
  globalThis.fetch = (async () => new Response('{}', { status: 200 })) as typeof fetch;
});
after(() => void (globalThis.fetch = realFetch));

const open = (caps: Capabilities, over: Partial<AppState> = {}): Promise<Mounted> =>
  mount(
    createElement(CapabilitiesProvider, { value: caps },
      createElement(ToastProvider, null, createElement(SettingsPage, { state: { ...state, ...over }, refetch: async () => {} }))),
  );
const nav = () => [...document.querySelectorAll('.settings-nav__item')].map((b) => b.textContent?.trim());
/** Card headings in the section on screen: the others stay mounted, but hidden. */
const cards = () => [...document.querySelectorAll('.settings-pane > :not([hidden]) h2')].map((h) => h.textContent);

test('on a server: everyday sections first, technical things under Advanced', async (t) => {
  const m = await open(ALL_CAPABILITIES);
  t.after(() => m.unmount());
  assert.deepEqual(nav(), ['Appearance', 'Volunteers', 'Notifications', 'Advanced']);
  assert.deepEqual(cards(), ['Appearance']);
  await m.click('Notifications');
  assert.deepEqual(cards(), ['Screen alerts', 'WhatsApp']);
  assert.equal(document.querySelector('.settings-nav__item[aria-current="page"]')?.textContent?.trim(), 'Notifications');
  await m.click('Advanced');
  assert.deepEqual(cards(), ['Timetables and schedules', 'Raspberry Pi and browser screens', 'Connecting a TV player', 'About this app']);
});

test('on a screen running on its own: no empty Notifications section, and Wi-Fi is under Advanced', async (t) => {
  const m = await open(PI, { pi: { id: 'pi_1', net: { link: 'ethernet', ssid: '', hasWifi: true }, networks: [], wifiResult: null } as unknown as AppState['pi'] });
  t.after(() => m.unmount());
  assert.deepEqual(nav(), ['Appearance', 'Volunteers', 'Advanced']);
  await m.click('Advanced');
  assert.deepEqual(cards(), ['Timetables and schedules', 'Wi-Fi', 'Display server', 'About this app']);
  assert.doesNotMatch(m.html(), /WhatsApp|TV player|Alert connection/);
});

test('where Settings says to go to OpenMasjidOS, it is a link to it', async (t) => {
  const m = await open(ALL_CAPABILITIES, { omosBase: 'https://omos.example' });
  t.after(() => m.unmount());
  await m.click('Notifications');
  const links = [...document.querySelectorAll<HTMLAnchorElement>('a.text-link')];
  assert.deepEqual([...new Set(links.map((a) => a.getAttribute('href')))].sort(), ['/alerts', '/settings/remote', '/settings/whatsapp'].map((p) => `https://omos.example${p}`));
  assert.ok(links.some((a) => a.textContent === 'OpenMasjidOS → Settings → Alerts'));
  assert.ok(links.filter((a) => a.textContent === 'OpenMasjidOS → Settings → WhatsApp').length >= 2, 'and in the reason it cannot send');
});

test('the schedule time zone is offered from the first timetable, unless a schedule already runs without one', async () => {
  const shown = async (zone: string, schedules: unknown[]) => {
    const m = await open(ALL_CAPABILITIES, {
      settings: { ...state.settings, scheduleTimezone: zone }, timetables: [{ id: 't', name: 'T', timezone: 'Asia/Karachi' }], schedules,
    } as unknown as Partial<AppState>);
    await m.click('Advanced');
    const out = [/Filled in from your first timetable/.test(m.html()), /Your first timetable uses Asia\/Karachi/.test(m.html())];
    await m.unmount();
    return out;
  };
  assert.deepEqual(await shown('', []), [true, false]);
  assert.deepEqual(await shown('', [{ id: 'r' }]), [false, true]);
  assert.deepEqual(await shown('Europe/London', []), [false, false]);
});

test('a half-typed PIN survives a look at another section', async (t) => {
  const m = await open(ALL_CAPABILITIES);
  t.after(() => m.unmount());
  const pin = () => document.querySelector<HTMLInputElement>('input[inputmode="numeric"]')!;
  await m.click('Volunteers');
  const before = pin();
  before.value = '12';
  await m.click('Advanced');
  await m.click('Volunteers');
  assert.equal(pin(), before, 'the section was thrown away and built again, taking the typing with it');
});
