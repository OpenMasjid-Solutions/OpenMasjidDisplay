// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/** The dashboard's look, handed over in the address or read through our server: "none" is a plain
 *  background, an answer with no wallpaper is too, and no answer changes nothing. */
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

window.matchMedia = (() => ({ matches: false, addEventListener() {} })) as unknown as typeof window.matchMedia;
const { prefsStore, fetchOmosAppearance } = await import('./prefs');

const PHOTO = 'http://192.168.1.10/photo.jpg';
const wallpaper = () => document.documentElement.getAttribute('data-wallpaper');
const open = (look: object, rest = '') => {
  history.replaceState(null, '', `/?screen=tv_1&open=change#omos=${Buffer.from(JSON.stringify(look)).toString('base64url')}${rest}`);
  prefsStore.hydrate();
};
const answer = async (look: object) => {
  const real = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify(look))) as typeof fetch;
  await fetchOmosAppearance();
  globalThis.fetch = real;
};

beforeEach(() => prefsStore.patch({ theme: 'dark', wallpaper: 'ocean', wallpaperImage: PHOTO, followOmos: true }));

test('a panel on its own starts plain, and keeps a background somebody chose', async () => {
  const startsWith = async (n: number) => ((await import(`./prefs?${n}`)) as typeof import('./prefs')).prefsStore.get().wallpaper;
  prefsStore.patch({ wallpaper: 'aurora', followOmos: false });
  assert.equal(await startsWith(1), 'aurora');
  localStorage.clear();
  assert.equal(await startsWith(2), 'none');
});

test('"none" is plain, in the address and through our server, and takes a saved picture off', async () => {
  const look = { theme: 'light', wallpaper: 'none', wallpaperImage: '' };
  for (const hand of [open, answer]) {
    prefsStore.patch({ wallpaper: 'ocean', wallpaperImage: PHOTO });
    await hand(look);
    assert.deepEqual([wallpaper(), prefsStore.get().wallpaperImage], ['none', ''], hand.name);
  }
});

test('an answer that leaves the wallpaper out is plain too', async () => {
  await answer({ theme: 'dark', accent: 'cyan' });
  assert.deepEqual([wallpaper(), prefsStore.get().wallpaperImage], ['none', '']);
});

test('OpenMasjidOS not answering keeps the look there is', async () => {
  await answer({});
  assert.deepEqual([wallpaper(), prefsStore.get().wallpaperImage], ['ocean', PHOTO]);
});

test('an older OpenMasjidOS still gets its wallpaper', async () => {
  await answer({ theme: 'dark', wallpaper: 'forest', wallpaperImage: '' });
  assert.equal(wallpaper(), 'forest');
});

test('a television’s page takes nothing from the control panel’s look', () => {
  for (const f of ['./screen.tsx', '../screen.html']) {
    assert.doesNotMatch(fs.readFileSync(new URL(f, import.meta.url), 'utf8'), /prefs|styles\/|data-wallpaper/, f);
  }
});

test('taking the look out of the address leaves the link it came with', () => {
  open({ theme: 'dark', wallpaper: 'none' }, '&kept=1');
  assert.equal(location.search + location.hash, '?screen=tv_1&open=change#kept=1');
  open({ theme: 'dark', wallpaper: 'none' });
  assert.equal(location.search + location.hash, '?screen=tv_1&open=change');
});
