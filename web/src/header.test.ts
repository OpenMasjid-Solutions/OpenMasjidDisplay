// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/**
 * The top bar and the rail, from a phone to a desk, measured in a real browser.
 *
 * jsdom does no layout, so this draws the panel's own markup and styles in an installed Chrome or Edge.
 * It asks for a WIDE font on purpose: "5:29 AM" wrapped on a machine whose system font is DejaVu Sans
 * and looked fine on Windows, whose font is narrower.
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createElement } from 'react';
import { App } from './App';
import { ALL_CAPABILITIES, type Capabilities } from './types';
import { mount } from '../testing/dom';

const BROWSER = [
  process.env.CHROME_BIN ?? '',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find((p) => p && fs.existsSync(p));

const realFetch = globalThis.fetch;
const realSocket = globalThis.WebSocket;
after(() => { globalThis.fetch = realFetch; globalThis.WebSocket = realSocket; });
before(() => { globalThis.WebSocket = class { close() {} } as unknown as typeof WebSocket; });

/** The signed-in panel's markup, with the widest time and date the clock can show. */
async function shell(caps: Capabilities, omosBase = '', at = '/'): Promise<string> {
  const state: Record<string, unknown> = {
    tvs: [{ id: 't', name: 'The main prayer hall, by the mihrab', room: 'Ground floor', kind: 'rtsp', defaultContent: { kind: 'off' }, createdAt: '' }],
    timetables: [], sources: [], schedules: [], statuses: [], settings: {}, rtsp: { port: 8554 }, omosBase,
  };
  const apps = ['display', 'donations', 'students', 'kiosk', 'companion', 'whatsapp'].map((id) => ({ id, name: id, running: id !== 'kiosk' }));
  if (at !== '/') state.timetables = [{ id: 'tt', name: 'Main', masjidName: 'M', location: '', orientation: 'landscape', latitude: 1, longitude: 1, timezone: 'UTC', method: 'MWL', asrMadhab: 'Hanafi', jumuah: [], sound: {}, themeId: 'emerald',
    iqamah: Object.fromEntries(['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'].map((k) => [k, { mode: 'offset', offset: 5 }])) }];
  if (at !== '/') Object.assign(state, { themes: [], hadithDefaults: [] });
  history.replaceState(null, '', at);
  globalThis.fetch = (async (url: string) => {
    const path = String(url);
    return new Response(JSON.stringify(
      path.endsWith('/session') ? { authed: true, capabilities: caps }
        : path.endsWith('/api/shell') ? { shell: { masjidName: 'Masjid Al-Noor and Islamic Community Centre', apps }, self: 'display' }
          : state));
  }) as typeof fetch;
  const m = await mount(createElement(App));
  if (at !== '/') {
    for (let i = 0; i < 50 && !document.querySelector('.tt-editor'); i++) await m.settle();
    const html = m.html();
    await m.unmount();
    history.replaceState(null, '', '/');
    return html;
  }
  for (let i = 0; i < 50 && !document.querySelector(omosBase ? '.c-apptab[href*="kiosk"]' : '.c-clock'); i++) await m.settle();
  document.querySelector('.c-clock__time')!.textContent = '12:29 AM';
  document.querySelector('.c-clock__date')!.textContent = 'Wed, Sep 30';
  const html = m.html();
  await m.unmount();
  return html;
}

const styles = () => ['tokens', 'app', 'shell'].map((f) => fs.readFileSync(new URL(`./styles/${f}.css`, import.meta.url), 'utf8')).join('\n');
const frame = (id: string, w: number, h: number, dir: string, theme: string, style: string, html: string) => {
  const doc = `<!doctype html><html dir="${dir}" data-theme="${theme}" data-style="${style}"><style>${styles()} * { font-family: Verdana, "DejaVu Sans", sans-serif !important; }</style><body><div id="root">${html}</div></body></html>`;
  return `<iframe id="${id}" style="width:${w}px;height:${h}px;border:0" srcdoc="${doc.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"></iframe>`;
};
/** What `script` leaves in the page's title, once the frames are laid out in the browser. */
async function measured(frames: string[], script: string): Promise<unknown> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omd-header-'));
  try {
    const page = path.join(dir, 'page.html');
    fs.writeFileSync(page, `<!doctype html><meta charset="utf-8"><title></title>${frames.join('')}<script>${script}</script>`);
    const { stdout } = await promisify(execFile)(BROWSER!, [
      '--headless', '--no-sandbox', '--disable-gpu', '--no-first-run', `--user-data-dir=${path.join(dir, 'profile')}`,
      '--dump-dom', `file:///${page.replace(/\\/g, '/').replace(/^\//, '')}`,
    ], { timeout: 25_000, maxBuffer: 64 * 1024 * 1024 });
    return JSON.parse(/<title>(\[.*?\])<\/title>/.exec(stdout)?.[1] ?? '[]');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

test('on a phone the timetable editor scrolls as one page under its buttons, and every button and section name is whole', { skip: !BROWSER && !process.env.CI && 'no Chrome or Edge here' }, async () => {
  assert.ok(BROWSER, 'no Chrome or Edge found');
  const html = await shell(ALL_CAPABILITIES, '', '/?edit=tt');
  const frames = [320, 360, 390, 600].flatMap((w) => ['ltr', 'rtl'].map((dir) => frame(`${w} ${dir}`, w, 780, dir, 'dark', dir === 'ltr' ? 'colorful' : 'plain', html)));
  const got = await measured(frames, `onload = () => {
    document.title = JSON.stringify([...document.querySelectorAll('iframe')].map((f) => {
      const d = f.contentDocument, panel = d.querySelector('.tt-editor__panel');
      const bad = [...d.querySelectorAll('.editor-bar .btn, .tt-tab')].filter((b) => {
        const r = b.getBoundingClientRect(), t = d.createRange(); t.selectNodeContents(b); const words = t.getBoundingClientRect();
        return r.left < 0 || r.right > f.clientWidth || r.height < 44 || words.height > 24 || words.left < r.left || words.right > r.right;
      }).map((b) => b.textContent);
      const view = f.contentWindow, bar = d.querySelector('.editor-bar');
      // Anything that still scrolls by itself is a box inside the page.
      const boxes = [...d.querySelectorAll('.editor-page, .tt-editor, .tt-editor *')].filter((e) => !e.matches('textarea') && /auto|scroll/.test(view.getComputedStyle(e).overflowY)).map((e) => e.className);
      view.scrollTo(0, 1e6);
      const scrolled = { boxes, moved: view.scrollY, top: bar.getBoundingClientRect().top, solid: !/^rgba|transparent/.test(view.getComputedStyle(bar).backgroundColor), line: parseFloat(view.getComputedStyle(bar).borderBottomWidth) };
      return { id: f.id, n: d.querySelectorAll('.editor-bar .btn, .tt-tab').length, bad, over: Math.max(d.documentElement.scrollWidth - f.clientWidth, panel.scrollWidth - panel.clientWidth), ...scrolled };
    })); }`) as { id: string; n: number; bad: string[]; over: number; boxes: string[]; moved: number; top: number; solid: boolean; line: number }[];
  assert.equal(got.length, frames.length);
  for (const g of got) {
    assert.equal(g.n, 9);
    assert.deepEqual(g.bad, [], g.id);
    assert.deepEqual(g.boxes, [], g.id);
    assert.ok(g.over <= 0 && g.moved > 100 && g.top === 0 && g.solid && g.line >= 1, JSON.stringify(g));
  }
});

// CI always has a browser, so there a missing one is a failure and not a skip.
test('at every width the clock is one line, the top bar and the rail fit, and nothing scrolls sideways', { skip: !BROWSER && !process.env.CI && 'no Chrome or Edge here' }, async () => {
  assert.ok(BROWSER, 'no Chrome or Edge found');
  const hosts = {
    omos: await shell(ALL_CAPABILITIES, 'http://192.168.1.10'), server: await shell(ALL_CAPABILITIES),
    pi: await shell({ ...ALL_CAPABILITIES, host: 'pi', screens: 'self' }), managed: await shell({ ...ALL_CAPABILITIES, host: 'pi', editable: false }),
  };
  const frames = Object.entries(hosts).flatMap(([host, html]) =>
    [320, 390, 480, 820, 1024, 1440].flatMap((w) => (['ltr', 'rtl'] as const).map((dir) => {
      const theme = dir === 'rtl' ? 'light' : 'dark';
      const style = w % 20 ? 'plain' : 'colorful';
      return frame(`${host} ${w} ${dir}`, w, 800, dir, theme, style, html);
    })));
  // Runs in the page, on load, once every frame has been laid out.
  const measure = `onload = () => {
    document.title = JSON.stringify([...document.querySelectorAll('iframe')].map((f) => {
      const d = f.contentDocument, box = (s) => d.querySelector(s).getBoundingClientRect(), bar = box('.c-topbar');
      const inside = (b, o) => b.left >= o.left - 1 && b.right <= o.right + 1 && b.top >= o.top - 1 && b.bottom <= o.bottom + 1;
      const seen = (e) => e.getClientRects().length > 0;
      // The markup comes from a page with no width, so the filters are open in it. A phone starts with them closed.
      const filters = d.querySelector('.c-filters');
      if (filters && f.clientWidth < 900) filters.dataset.open = 'false';
      const opener = d.querySelector('.c-filters__open');
      const page = d.querySelector('.c-page__content') || d.querySelector('.c-main');
      const start = box('.c-topbar__start'), tray = box('.c-tray');
      return {
        id: f.id, wide: f.clientWidth >= 900,
        filter: !filters ? 'none' : !seen(opener) ? 'column' : !seen(filters) && inside(opener.getBoundingClientRect(), box('.c-page__head')) && opener.offsetWidth >= 44 && opener.offsetHeight >= 44 ? 'heading' : 'wrong',
        mark: d.querySelector('.c-rail') ? f.contentWindow.getComputedStyle(d.querySelector('.c-rail__item[aria-current]'), '::after').content !== 'none' : null, name: d.querySelector('.c-masjid') ? box('.c-masjid').width : null, tab: d.querySelector('.c-apptabs') ? box('.c-apptabs .c-apptab--on').width : null,
        called: [...d.querySelectorAll('.c-brand')].filter(seen).map((e) => e.textContent).join(),
        strip: [...d.querySelectorAll('.c-phone-apps > a')].filter(seen).map((e) => Math.min(e.offsetWidth, e.offsetHeight)),
        off: d.querySelector('.c-masjid') ? Math.abs(box('.c-masjid').left + box('.c-masjid').width / 2 - f.clientWidth / 2) : 0,
        beside: d.querySelector('.c-masjid') ? Math.min(Math.abs(box('.c-masjid').left - start.right), Math.abs(box('.c-masjid').right - start.left)) : 0,
        time: box('.c-clock__time').height, date: box('.c-clock__date').height, bar: bar.height,
        over: Math.max(d.documentElement.scrollWidth - f.clientWidth, page.scrollWidth - page.clientWidth),
        fits: [...d.querySelectorAll('.c-brand, .c-tray > *, .c-topbar .pill')].filter(seen).every((e) => inside(e.getBoundingClientRect(), bar)),
        apart: d.dir === 'rtl' ? start.left >= tray.right - 1 : start.right <= tray.left + 1,
        rail: [...d.querySelectorAll('.c-rail__item')].every((b) => {
          const o = b.getBoundingClientRect(), t = b.querySelector('.c-rail__label');
          return inside(o, box('.c-rail')) && o.height >= 40 && (f.clientWidth >= 900 || (t.scrollWidth <= t.clientWidth && inside(t.getBoundingClientRect(), o)));
        }),
      };
    })); }`;
  const got = await measured(frames, measure) as
      { id: string; wide: boolean; filter: string; mark: boolean | null; called: string; strip: number[]; name: number | null; tab: number | null; off: number; beside: number; time: number; date: number; bar: number; over: number; fits: boolean; apart: boolean; rail: boolean }[];
    assert.equal(got.length, frames.length, 'every width was measured');
    for (const g of got) {
      const why = JSON.stringify(g);
      // A phone has its own clock, and the dashboard's bar leaves both of these out there too.
      assert.ok(g.wide ? g.time > 0 && g.time <= 24 : !g.time, `the time wrapped, or is on a phone: ${why}`);
      assert.ok(g.wide ? g.date > 0 && g.date <= 18 : !g.date, `the date wrapped, or is on a phone: ${why}`);
      if (g.name !== null) assert.ok(g.wide ? g.name >= 80 : !g.name, `the masjid's name: ${why}`);
      // In the middle of a wide bar, or as near to it as the tabs let a long name be.
      if (g.id.startsWith('omos 1440')) assert.ok(g.off <= 1 || g.beside <= 1, `the name is not in the middle: ${why}`);
      if (g.tab !== null) assert.equal(g.tab, g.wide ? 44 : 0, `this app's tab: ${why}`);
      assert.equal(g.called, !g.wide ? 'Display' : g.id.startsWith('omos') ? 'OpenMasjidOS' : 'OpenMasjid Display', why);
      // Home and the six apps, under the bar of a phone whose panel belongs to an OpenMasjidOS.
      assert.equal(g.strip.length, !g.wide && g.id.startsWith('omos') ? 7 : 0, `the row of apps: ${why}`);
      assert.ok(g.strip.every((x) => x >= 43), `an app is too small to press: ${why}`);
      assert.equal(g.filter, /^(pi|managed)/.test(g.id) ? 'none' : g.wide ? 'column' : 'heading', `the filter button: ${why}`);
      // Colorful's line at the page that is open: beside the rail of a desk, never in the bar of a phone.
      if (g.mark !== null) assert.equal(g.mark, g.wide && !(+g.id.split(' ')[1] % 20), `the open page's mark: ${why}`);
      assert.ok(g.bar <= 51, `the header grew: ${why}`);
      assert.ok(g.over <= 0, `something is wider than the page: ${why}`);
      assert.ok(g.fits && g.apart, `the top bar does not fit: ${why}`);
      assert.ok(g.rail, `a page's name or button spills out of the rail: ${why}`);
    }
});
