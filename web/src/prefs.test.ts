// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/** The dashboard's look, handed over in the address or read through our server: its theme and accent are
 *  used, anything else in it is not, and no answer changes nothing. */
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

window.matchMedia = (() => ({ matches: false, addEventListener() {} })) as unknown as typeof window.matchMedia;
const { prefsStore, fetchOmosAppearance } = await import('./prefs');

const accent = () => document.documentElement.getAttribute('data-accent');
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

const style = () => document.documentElement.getAttribute('data-style');

beforeEach(() => prefsStore.patch({ theme: 'dark', style: 'colorful', accent: 'gold', followOmos: true }));

test('colorful unless the dashboard says plain, whichever way it says it', async () => {
  open({ theme: 'dark' });
  assert.equal(style(), 'colorful');
  const ways: [string, () => unknown][] = [
    ['its look', () => open({ style: 'plain' })], ['the short form', () => open({ s: 'plain' })],
    ['beside its look', () => open({ theme: 'dark' }, '&s=plain')], ['our server', () => answer({ style: 'plain' })],
  ];
  for (const [way, hand] of ways) {
    prefsStore.patch({ style: 'colorful' });
    await hand();
    assert.equal(style(), 'plain', way);
    assert.equal(location.hash, '', way);
  }
  await answer({ style: '"><b>' });
  assert.equal(style(), 'plain', 'a word that is no style changes nothing');
});

test('the clock is taken from the dashboard’s look', async () => {
  await answer({ clock: { show: false, hour24: true, timezone: 'Asia/Karachi' } });
  assert.deepEqual(prefsStore.get().clock, { show: false, hour24: true, timezone: 'Asia/Karachi' });
  await answer({ clock: null });
  assert.equal(prefsStore.get().clock.show, false);
});

test('an older answer about the look does not undo what the top bar said', async () => {
  const fresh = (await import(`./prefs?${'shell'}`)) as typeof import('./prefs');
  fresh.prefsStore.patch({ followOmos: true });
  fresh.adoptShell({ masjidName: '', apps: [], style: 'plain' });
  const real = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ theme: 'light', style: 'colorful' }))) as typeof fetch;
  await fresh.fetchOmosAppearance();
  globalThis.fetch = real;
  assert.deepEqual([fresh.prefsStore.get().theme, fresh.prefsStore.get().style], ['light', 'plain']);
});

test('the dashboard’s theme and accent arrive in the address and through our server', async () => {
  for (const hand of [open, answer]) {
    prefsStore.patch({ theme: 'dark', accent: 'gold' });
    await hand({ theme: 'light', accent: 'teal' });
    assert.deepEqual([document.documentElement.getAttribute('data-theme'), accent()], ['light', 'teal'], hand.name);
  }
});

test('an accent there are no colours for leaves the usual one, whatever the word is', async () => {
  for (const odd of ['toString', 'red', '"><b>']) {
    await answer({ theme: 'dark', accent: odd });
    assert.equal(accent(), null, odd);
  }
});

test('OpenMasjidOS not answering keeps the look there is', async () => {
  await answer({});
  assert.equal(accent(), 'gold');
});

test('a background saved by an older version is dropped, and the rest of the look kept', async () => {
  localStorage.setItem('omd-prefs', JSON.stringify({ theme: 'light', accent: 'sky', followOmos: false, lang: 'ur', wallpaper: 'ocean', wallpaperImage: 'data:image/png;base64,AAAA' }));
  const fresh = ((await import(`./prefs?${'old'}`)) as typeof import('./prefs')).prefsStore;
  assert.deepEqual(fresh.get(), { theme: 'light', style: 'colorful', clock: { show: true, hour24: false, timezone: '' }, accent: 'sky', followOmos: false, lang: 'ur' });
});

test('a television’s page takes nothing from the control panel’s look', () => {
  for (const f of ['./screen.tsx', '../screen.html']) {
    assert.doesNotMatch(fs.readFileSync(new URL(f, import.meta.url), 'utf8'), /prefs|styles\/|data-accent|data-style/, f);
  }
});

test('taking the look out of the address leaves the link it came with', () => {
  open({ theme: 'dark' }, '&kept=1');
  assert.equal(location.search + location.hash, '?screen=tv_1&open=change#kept=1');
  open({ theme: 'dark' });
  assert.equal(location.search + location.hash, '?screen=tv_1&open=change');
});
