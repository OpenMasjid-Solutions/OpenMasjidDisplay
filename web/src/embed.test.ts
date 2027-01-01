// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/**
 * This panel inside the OpenMasjidOS dashboard's own page: who is believed, what may be said, and that
 * a page nobody vouches for changes nothing.
 */
import test, { after, afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { App } from './App';
import { directAddress, keepClaim, ownPath, readMessage, shareAddress, trustedParent } from './embed';
import { addressOf, plainAddress, readJump } from './jump';
import { ALL_CAPABILITIES } from './types';
import { mount, type Mounted } from '../testing/dom';

(globalThis as { __APP_VERSION__?: string }).__APP_VERSION__ = '0.0.0-test';
const OS = 'https://192.168.1.10';
const here = { protocol: 'https:', hostname: '192.168.1.10' };

test('only the dashboard our own server names is trusted, spelled exactly', () => {
  for (const base of ['http://192.168.1.10', 'https://192.168.1.10/', 'http://openmasjid.local']) {
    assert.equal(trustedParent(OS, base, here), OS, base);
  }
  assert.equal(trustedParent('https://openmasjid.local', 'http://openmasjid.local', here), 'https://openmasjid.local');
  assert.equal(trustedParent('https://openmasjid.local:4443', 'https://openmasjid.local:4443', here), 'https://openmasjid.local:4443');
  for (const claim of [null, '', '*', 'null', 'https://evil.test', `${OS}/`, `${OS}:8444`, 'http://192.168.1.10', 'https://192.168.1.10.evil.test', 'https://192.168.1.10@evil.test', 'javascript:alert(1)']) {
    assert.equal(trustedParent(claim, 'http://192.168.1.10', here), '', String(claim));
  }
  assert.equal(trustedParent(OS, '', here), '', 'standalone');
  assert.equal(trustedParent(OS, '/', here), '', 'through the tunnel');
  assert.equal(trustedParent(OS, OS, here, '/display'), '', 'under the tunnel’s prefix');
  assert.equal(trustedParent(OS, OS, { ...here, protocol: 'http:' }), '', 'not over https');
});

test('a message counts only from that window and origin, in this protocol, and never names another site', () => {
  const parent = {};
  const read = (data: unknown, from: object = {}) => readMessage({ origin: OS, source: parent, data, ...from }, OS, parent);
  const go = { ns: 'omos-embed', v: 1, type: 'navigate', path: '/?page=media' };
  assert.deepEqual(read(go), { type: 'navigate', path: '/?page=media' });
  assert.equal(read(go, { origin: 'https://evil.test' }), null);
  assert.equal(read(go, { origin: `${OS}:8444` }), null);
  assert.equal(read(go, { source: {} }), null);
  assert.equal(readMessage({ origin: '', source: parent, data: go }, '', parent), null, 'nobody is trusted');
  for (const bad of [null, 'navigate', { ...go, ns: 'x' }, { ...go, v: 2 }, { ...go, v: '1' }, { ...go, type: 'open-os' }]) assert.equal(read(bad), null);
  const hide = { ns: 'omos-embed', v: 1, type: 'visibility', visible: false };
  assert.deepEqual(read(hide), { type: 'visibility', visible: false });
  assert.equal(read(hide, { origin: 'https://evil.test' }), null);
  assert.equal(read(hide, { source: {} }), null);
  for (const visible of ['false', 0, null, undefined]) assert.equal(read({ ...hide, visible }), null);
  for (const path of ['https://evil.test', '//evil.test', '/\\evil.test', '/\t/evil.test', '\\\\evil.test', 'javascript:alert(1)', ' /x', '', 5, null, `/${'a'.repeat(3000)}`]) {
    assert.equal(ownPath(path), '', String(path));
    assert.equal(read({ ...go, path }), null);
  }
  assert.deepEqual(read({ ns: 'omos-embed', v: 1, type: 'appearance', theme: 'light', accent: 'gold', style: {}, lang: 'x'.repeat(99) }),
    { type: 'appearance', theme: 'light', accent: 'gold', style: undefined, lang: undefined });
});

test('the dashboard’s way of writing an address opens the same place as ours', () => {
  const at = (path: string) => { const u = new URL(path, 'https://x.test'); return readJump(u.search, u.pathname); };
  assert.deepEqual(at('/screens?screen=1&action=change'), { tab: 'screens', id: '1', open: 'change' });
  for (const [theirs, ours] of [
    ['/timetables/abc', '/?timetable=abc'], ['/timetables', '/?page=timetables'], ['/media/s1', '/?source=s1'], ['/settings/advanced', '/?page=settings&section=advanced'],
    ['/screens?screen=1&action=change', '/?screen=1'], ['/', '/?page=screens'], ['/constructor', '/?page=screens'], ['/?edit=a%20b&new=1', '/?edit=a%20b'],
  ] as const) assert.equal(plainAddress(theirs), ours);
  assert.equal(addressOf({ tab: 'schedules' }), '/?page=schedule');
});

/* ── The whole panel, with this window standing in for a frame. ── */

const state = {
  tvs: [{ id: 'tv_1', name: 'Hall', kind: 'rtsp', defaultContent: { kind: 'timetable', id: 'tt_1' }, createdAt: '' }],
  timetables: [{ id: 'tt_1', name: 'Main', masjidName: 'M', location: '', orientation: 'landscape', latitude: 1, longitude: 1, timezone: 'UTC', method: 'MWL', asrMadhab: 'Hanafi', jumuah: [], sound: { adhan: true }, themeId: 'emerald',
    iqamah: Object.fromEntries(['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'].map((k) => [k, { mode: 'offset', offset: 5 }])) }],
  sources: [], schedules: [], statuses: [], omosBase: 'http://192.168.1.10', rtsp: { port: 8554 }, themes: [], hadithDefaults: [],
  settings: { webScreensBeta: false, defaultQuality: '720p', scheduleTimezone: 'UTC', volunteerEnabled: false, volunteerRemote: false, whatsapp: { iqamahChange: { enabled: false, groupId: '', groupName: '', daysBefore: 1 } } },
  volunteer: { pinSet: false, port: 8081 },
};
const real = { fetch: globalThis.fetch, socket: globalThis.WebSocket, window: globalThis.window, location: Object.getOwnPropertyDescriptor(globalThis, 'location')! };
let sockets = 0;
globalThis.WebSocket = class { constructor() { sockets++; } close() { sockets--; } } as unknown as typeof WebSocket;
const asked: string[] = [];
globalThis.fetch = (async (url: string) => (asked.push(String(url)), new Response(JSON.stringify(
  String(url).endsWith('/api/session') ? { authed: true, hasPassword: true, sso: { enabled: true, dashboard: 'http://192.168.1.10' }, capabilities: ALL_CAPABILITIES }
    : String(url).endsWith('/api/state') ? state : { hotspots: [] })))) as typeof fetch;

type Said = { ns: string; v: number; type: string; path?: string; dirty?: boolean };
let said: { m: Said; to: string }[] = [];
const parent = { postMessage: (m: Said, to: string) => void said.push({ m, to }) };
/** The window as a page inside a frame at https://192.168.1.10:8446 sees it: jsdom's own is always the top. */
const frameWindow = () => new Proxy(real.window, {
  get(target, key) {
    if (key === 'top' || key === 'parent') return parent;
    if (key === 'location') return { ...here, pathname: target.location.pathname, search: target.location.search };
    const v = Reflect.get(target, key, target) as unknown;
    return typeof v === 'function' && !/^[A-Z]/.test(String(key)) ? v.bind(target) : v;
  },
});
const put = (w: typeof globalThis.window) => Object.defineProperty(globalThis, 'window', { value: w, writable: true, configurable: true });

let m: Mounted | null = null;
beforeEach(() => { said = []; sessionStorage.clear(); });
afterEach(async () => { await m?.unmount(); m = null; put(real.window); history.replaceState(null, '', '/'); });
after(() => { globalThis.fetch = real.fetch; globalThis.WebSocket = real.socket; });

const open = async (address: string, claim = OS, framed = true) => {
  history.replaceState(null, '', address);
  if (framed) put(frameWindow());
  keepClaim({ embed: 1, parentOrigin: claim });
  m = await mount(createElement(App));
  for (let i = 0; i < 50 && !document.querySelector('.page-title, .tt-editor'); i++) await m.settle();
};
const tell = async (data: object, origin = OS) => act(async () => {
  const e = new real.window.MessageEvent('message', { origin, data: { ns: 'omos-embed', v: 1, ...data } });
  Object.defineProperty(e, 'source', { value: parent });
  real.window.dispatchEvent(e);
});
const press = async (label: string) => {
  const b = [...document.querySelectorAll<HTMLElement>('button, a')].filter((x) => (x.getAttribute('aria-label') ?? x.textContent?.trim()) === label).pop();
  assert.ok(b, `nothing called ${label}`);
  await act(async () => void b.dispatchEvent(new real.window.MouseEvent('click', { bubbles: true, cancelable: true })));
};
const sent = () => said.map(({ m: { type, path, dirty } }) => [type, path, dirty].filter((x) => x !== undefined).join(' '));
const type = async (input: HTMLInputElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(real.window.HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new real.window.Event('input', { bubbles: true }));
});
const title = () => document.querySelector('h1')?.textContent;

test('inside the dashboard: no second top bar, and every move is told to that one origin', async () => {
  await open('/?page=timetables');
  assert.equal(document.querySelector('.c-topbar'), null);
  assert.ok(document.querySelector('.c-rail'));
  await press('Media');
  await press('Settings');
  await press('Advanced');
  assert.match(document.body.textContent ?? '', /Source code/, 'the account menu that had it is gone');
  await press('Screens');
  await press('Hall');
  await press('Close');
  assert.deepEqual(sent(), ['ready /?page=timetables', 'route /?page=media', 'route /?page=settings', 'route /?page=settings&section=advanced', 'route /?page=screens', 'route /?screen=tv_1', 'route /?page=screens']);
  assert.ok(said.every(({ m: x, to }) => to === OS && x.ns === 'omos-embed' && x.v === 1));
});

test('the dashboard can move the panel and change its look; anybody else cannot', async () => {
  await open('/');
  await tell({ type: 'navigate', path: '/screens?screen=tv_1&action=change' });
  assert.match(document.querySelector('[role=dialog]')?.textContent ?? '', /Change what Hall shows/);
  await tell({ type: 'navigate', path: '/?page=media' });
  assert.match(title() ?? '', /^Media/);
  await tell({ type: 'appearance', theme: 'light', style: 'plain', accent: 'gold', lang: 'ur' });
  const look = () => ['data-theme', 'data-style', 'data-accent', 'dir'].map((a) => document.documentElement.getAttribute(a));
  assert.deepEqual(look(), ['light', 'plain', 'gold', 'rtl']);
  await tell({ type: 'navigate', path: '/?page=schedule' }, 'https://evil.test');
  await tell({ type: 'navigate', path: '//evil.test' });
  await tell({ type: 'appearance', theme: 'dark', lang: 'en' }, 'https://evil.test');
  assert.match(title() ?? '', /^Media/);
  assert.deepEqual(look(), ['light', 'plain', 'gold', 'rtl']);
  assert.deepEqual(sent(), ['ready /'], 'being moved is not a move of its own');
});

test('a dashboard link and the search keys are handed to the dashboard', async () => {
  await open('/?page=settings&section=notifications');
  await press('OpenMasjidOS → Settings → Alerts');
  await act(async () => void document.body.dispatchEvent(new real.window.KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true })));
  await act(async () => void document.body.dispatchEvent(new real.window.KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true })));
  await act(async () => void document.querySelector('input')!.dispatchEvent(new real.window.KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true })));
  assert.deepEqual(sent().slice(1), ['open-os /alerts', 'search', 'search']);
});

test('the editor opens and closes without a reload, and asks before something typed is lost', async () => {
  await open('/?page=timetables');
  await press('Edit Main');
  assert.ok(document.querySelector('.tt-editor'));
  const name = document.querySelector<HTMLInputElement>('.tt-editor__panel input')!;
  await type(name, 'Changed');
  await tell({ type: 'navigate', path: '/?page=media' });
  assert.match(document.querySelector('[role=dialog]')?.textContent ?? '', /Leave without saving/);
  await press('Stay here');
  assert.ok(document.querySelector('.tt-editor'));
  await press('Close');
  await press('Leave');
  assert.match(title() ?? '', /^Timetables/);
  assert.deepEqual(sent(), ['ready /?page=timetables', 'route /?edit=tt_1', 'unsaved true', 'route /?edit=tt_1', 'unsaved false', 'route /?timetable=tt_1']);
});

test('the dashboard is told when something typed is not saved, and when that is over', async () => {
  await open('/?page=screens');
  await press('Add screen');
  const name = document.querySelector<HTMLInputElement>('[role=dialog] input')!;
  await type(name, 'Lobby');
  await type(name, 'Lobby 2');
  await type(name, '');
  await type(name, 'Lobby');
  await press('Cancel');
  assert.deepEqual(sent(), ['ready /?page=screens', 'unsaved true', 'unsaved false', 'unsaved true', 'unsaved false']);
  assert.ok(said.every(({ to }) => to === OS));

  // Answered here, so the dashboard has nothing left to ask when it moves on.
  said = [];
  await press('Settings');
  await press('Notifications');
  await type(document.querySelector<HTMLInputElement>('.settings-pane input[type=password], .settings-pane input[inputmode=numeric]')!, '1234');
  await press('OpenMasjidOS → Settings → Alerts');
  assert.deepEqual(sent().slice(2), ['unsaved true']);
  await press('Leave');
  assert.deepEqual(sent().slice(2), ['unsaved true', 'unsaved false', 'open-os /alerts']);

  // The same question before the rail throws it away; the panel is then where it was told to go.
  await type(document.querySelector<HTMLInputElement>('.settings-pane input[type=password], .settings-pane input[inputmode=numeric]')!, '1234');
  await press('Media');
  assert.match(title() ?? '', /^Settings/);
  await press('Leave');
  assert.match(title() ?? '', /^Media/);
  assert.deepEqual(sent().slice(-2), ['unsaved false', 'route /?page=media']);
});

test('ready is said before anything has been fetched, and once', async () => {
  (globalThis as { __OMD_OS__?: string }).__OMD_OS__ = 'http://192.168.1.10';
  (real.window as { __OMD_OS__?: string }).__OMD_OS__ = 'http://192.168.1.10';
  const answer = globalThis.fetch;
  let let_go = () => {};
  const held = new Promise<void>((done) => { let_go = done; });
  globalThis.fetch = (async (url: string) => { await held; return answer(url); }) as typeof fetch;
  try {
    history.replaceState(null, '', '/?page=media');
    put(frameWindow());
    keepClaim({ embed: 1, parentOrigin: OS });
    m = await mount(createElement(App));
    assert.deepEqual(sent(), ['ready /?page=media']);
    assert.ok(document.querySelector('.c-rail'), 'the rail does not wait either');
    assert.equal(document.querySelector('.c-topbar'), null);
    let_go();
    for (let i = 0; i < 50 && !title(); i++) await m.settle();
    assert.match(title() ?? '', /^Media/);
    assert.deepEqual(sent(), ['ready /?page=media']);
  } finally {
    globalThis.fetch = answer;
    delete (globalThis as { __OMD_OS__?: string }).__OMD_OS__;
    delete (real.window as { __OMD_OS__?: string }).__OMD_OS__;
  }
});

test('an address for a television or a Pi is never the frame’s own', async () => {
  await open('/?page=screens');
  assert.equal(directAddress(), '');
  assert.equal(shareAddress(), 'http://192.168.1.10:7860');
  for (const [directOrigin, told] of [['https://192.168.1.10:8443', true], ['https://evil.test:8443', false], ['https://192.168.1.10:8443/x', false], ['javascript:alert(1)', false], [5, false]] as const) {
    keepClaim({ embed: 1, parentOrigin: OS, directOrigin });
    assert.equal(directAddress(), told ? directOrigin : '', String(directOrigin));
  }
});

test('out of sight it asks for nothing and draws nothing, and comes back where it was', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  await open('/?page=screens');
  const wait = (ms: number) => act(async () => t.mock.timers.tick(ms));
  const picture = () => document.querySelector('.c-live img')?.getAttribute('src');
  const first = picture();
  await wait(20_000);
  const second = picture();
  assert.notEqual(second, first, 'it is live while it is shown');
  assert.equal(sockets, 1);

  await tell({ type: 'visibility', visible: false }, 'https://evil.test');
  assert.equal(sockets, 1, 'nobody else may pause it');
  await press('Add screen');
  await type(document.querySelector<HTMLInputElement>('[role=dialog] input')!, 'Lobby');
  await tell({ type: 'visibility', visible: false });
  assert.equal(sockets, 0);
  asked.length = 0;
  await wait(600_000);
  assert.deepEqual([...asked], []);
  assert.equal(picture(), second);
  await tell({ type: 'visibility', visible: true }, 'https://evil.test');
  assert.equal(sockets, 0, 'nor wake it');

  await tell({ type: 'visibility', visible: true });
  await m!.settle();
  assert.equal(sockets, 1);
  assert.equal(asked.filter((x) => x.endsWith('/api/state')).length, 1, 'it catches up once');
  const third = picture();
  assert.notEqual(third, second);
  assert.equal(document.querySelector<HTMLInputElement>('[role=dialog] input')!.value, 'Lobby');
  await wait(20_000);
  assert.notEqual(picture(), third, 'and goes on');

  // The browser's own word counts as well: another tab in front.
  const real_ = Object.getOwnPropertyDescriptor(document, 'visibilityState');
  const tab = async (v: string) => {
    Object.defineProperty(document, 'visibilityState', { value: v, configurable: true });
    await act(async () => void document.dispatchEvent(new real.window.Event('visibilitychange')));
  };
  try {
    await tab('hidden');
    assert.equal(sockets, 0);
    await tell({ type: 'visibility', visible: true });
    assert.equal(sockets, 0, 'both must say so');
    await tab('visible');
    assert.equal(sockets, 1);
  } finally {
    if (real_) Object.defineProperty(document, 'visibilityState', real_);
    else delete (document as { visibilityState?: string }).visibilityState;
  }
});

test('the editor’s preview and a sound being tried stop out of sight, and go on after', async () => {
  const drawn = () => asked.filter((x) => x.endsWith('/api/preview')).length;
  const later = () => act(async () => new Promise<void>((done) => void setTimeout(done, 450)));
  const did: string[] = [];
  const realAudio = globalThis.Audio;
  const url = { make: URL.createObjectURL, drop: URL.revokeObjectURL };
  URL.createObjectURL = () => 'blob:x';
  URL.revokeObjectURL = () => {};
  globalThis.Audio = class { play() { did.push('play'); return Promise.resolve(); } pause() { did.push('pause'); } } as unknown as typeof Audio;
  try {
    await open('/?edit=tt_1');
    await later();
    await tell({ type: 'visibility', visible: false });
    asked.length = 0;
    await later();
    assert.equal(drawn(), 0);
    await tell({ type: 'visibility', visible: true });
    await later();
    assert.equal(drawn(), 1);
    await press('During prayer');
    await press('Play the Adhan sound');
    await tell({ type: 'visibility', visible: false });
    await tell({ type: 'visibility', visible: true });
    assert.deepEqual(did, ['play', 'pause', 'play']);
  } finally {
    globalThis.Audio = realAudio;
    URL.createObjectURL = url.make;
    URL.revokeObjectURL = url.drop;
  }
});

test('a page nobody vouches for, or no frame at all, is the panel as it always was', async () => {
  for (const [claim, framed] of [['https://evil.test', true], ['*', true], [OS, false]] as const) {
    await open('/', claim, framed);
    assert.ok(document.querySelector('.c-topbar'), claim);
    await press('Media');
    await tell({ type: 'navigate', path: '/?page=schedule' }, claim);
    assert.match(title() ?? '', /^Media/);
    assert.equal(real.window.location.search, '');
    assert.deepEqual(said, []);
    await m!.unmount(); m = null; put(real.window); sessionStorage.clear();
  }
});
