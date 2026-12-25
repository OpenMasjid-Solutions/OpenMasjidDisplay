// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/**
 * The header and tab bar on a phone, measured in a real browser.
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
async function shell(caps: Capabilities): Promise<string> {
  const state = { tvs: [], timetables: [], sources: [], schedules: [], statuses: [], settings: {}, omosBase: '' };
  globalThis.fetch = (async (url: string) =>
    new Response(JSON.stringify(String(url).endsWith('/session') ? { authed: true, capabilities: caps } : state))) as typeof fetch;
  const m = await mount(createElement(App));
  for (let i = 0; i < 50 && !document.querySelector('.topclock'); i++) await m.settle();
  document.querySelector('.topclock-time')!.textContent = '12:29 AM';
  document.querySelector('.topclock-date')!.textContent = 'Wed, Sep 30';
  const html = m.html();
  await m.unmount();
  return html;
}

// CI always has a browser, so there a missing one is a failure and not a skip.
test('on a phone the clock is one line and the header and tabs fit', { skip: !BROWSER && !process.env.CI && 'no Chrome or Edge here' }, async () => {
  assert.ok(BROWSER, 'no Chrome or Edge found');
  const css = ['tokens', 'glass', 'app'].map((f) => fs.readFileSync(new URL(`./styles/${f}.css`, import.meta.url), 'utf8')).join('\n');
  const hosts = { server: await shell(ALL_CAPABILITIES), pi: await shell({ ...ALL_CAPABILITIES, host: 'pi' }) };
  const frames = Object.entries(hosts).flatMap(([host, html]) =>
    [320, 390, 480, 820, 1440].map((w) => {
      const doc = `<!doctype html><html data-theme="dark"><style>${css} * { font-family: Verdana, "DejaVu Sans", sans-serif !important; }</style><body>${html}</body></html>`;
      return `<iframe id="${host} ${w}" style="width:${w}px;height:800px;border:0" srcdoc="${doc.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"></iframe>`;
    }));
  // Runs in the page, on load, once every frame has been laid out.
  const measure = `onload = () => {
    document.title = JSON.stringify([...document.querySelectorAll('iframe')].map((f) => {
      const d = f.contentDocument, box = (s) => d.querySelector(s).getBoundingClientRect();
      return {
        id: f.id, time: box('.topclock-time').height, date: box('.topclock-date').height, bar: box('.topbar').height,
        over: d.documentElement.scrollWidth - f.clientWidth, right: f.clientWidth - box('.profile-btn').right,
        gap: box('.topclock').left - box('.brand').right,
        tabs: [...d.querySelectorAll('.dock .nav-item')].every((b) => {
          const r = d.createRange(); r.selectNodeContents(b);
          const t = r.getBoundingClientRect(), o = b.getBoundingClientRect(), k = box('.dock');
          return t.width > 0 && t.left >= o.left && t.right <= o.right && o.left >= k.left && o.right <= k.right;
        }),
      };
    })); }`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omd-header-'));
  try {
    const page = path.join(dir, 'page.html');
    fs.writeFileSync(page, `<!doctype html><meta charset="utf-8"><title></title>${frames.join('')}<script>${measure}</script>`);
    const { stdout } = await promisify(execFile)(BROWSER, [
      '--headless', '--no-sandbox', '--disable-gpu', '--no-first-run', `--user-data-dir=${path.join(dir, 'profile')}`,
      '--dump-dom', `file:///${page.replace(/\\/g, '/').replace(/^\//, '')}`,
    ], { timeout: 25_000, maxBuffer: 64 * 1024 * 1024 });
    const got = JSON.parse(/<title>(\[.*?\])<\/title>/.exec(stdout)?.[1] ?? '[]') as
      { id: string; time: number; date: number; bar: number; over: number; right: number; gap: number; tabs: boolean }[];
    assert.equal(got.length, frames.length, 'every width was measured');
    for (const g of got) {
      const why = JSON.stringify(g);
      assert.ok(g.time > 0 && g.time <= 24, `the time wrapped: ${why}`);
      assert.ok(g.date > 0 && g.date <= 18, `the date wrapped or is missing: ${why}`);
      assert.ok(g.bar <= 70, `the header grew: ${why}`);
      assert.ok(g.over <= 0 && g.right >= 0 && g.gap >= 0, `the header does not fit: ${why}`);
      assert.ok(g.tabs, `a tab name spills out of its tab: ${why}`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
