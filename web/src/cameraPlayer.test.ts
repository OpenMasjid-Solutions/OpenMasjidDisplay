// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/**
 * A camera on a browser screen comes back by itself. Nobody is there to reload the page, and a
 * television that failed to open a camera once used to stay on "Camera unavailable" for good.
 */
import test, { mock, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { CameraPlayer, CONNECT_GRACE_MS, RETRY_MS, STALL_MS } from './cameraPlayer';

type Media = { canPlayType: () => string; load: () => void };
const video = (): HTMLVideoElement => document.querySelector('video')!;
const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

/** A stand-in for hls.js that records every player made and lets a test raise its errors. */
function fakeHls() {
  const made: { destroyed: boolean; recovered: number; error(type: string, fatal?: boolean): void }[] = [];
  class Fake {
    static isSupported = () => true;
    static Events = { ERROR: 'error' };
    static ErrorTypes = { MEDIA_ERROR: 'media', NETWORK_ERROR: 'network' };
    destroyed = false;
    recovered = 0;
    private onError: (e: string, d: { type: string; fatal: boolean }) => void = () => {};
    constructor() {
      made.push(this);
    }
    on(_e: string, fn: typeof this.onError) {
      this.onError = fn;
    }
    error(type: string, fatal = true) {
      this.onError('error', { type, fatal });
    }
    loadSource() {}
    attachMedia() {}
    recoverMediaError() {
      this.recovered++;
    }
    destroy() {
      this.destroyed = true;
    }
  }
  return { made, load: () => Promise.resolve(Fake as never) };
}

function setup(t: TestContext, native: boolean) {
  const proto = (window as unknown as { HTMLMediaElement: { prototype: Media } }).HTMLMediaElement.prototype;
  proto.canPlayType = () => (native ? 'maybe' : '');
  proto.load = () => {};
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const wall = { text: '' };
  const hls = fakeHls();
  const player = new CameraPlayer({
    src: '/s/t/hls/index.m3u8',
    show: (title) => (wall.text = title),
    hide: () => (wall.text = ''),
    loadHls: hls.load,
  });
  t.after(() => {
    player.stop();
    mock.timers.reset();
  });
  return { player, wall, made: hls.made };
}

test('hls.js: a stream that never started is opened again from scratch', async (t) => {
  const { player, wall, made } = setup(t, false);
  player.play('cam1', 'Hall');
  await flush();
  assert.equal(made.length, 1);
  assert.match(wall.text, /Connecting/);

  mock.timers.tick(CONNECT_GRACE_MS);
  made[0].error('network');
  assert.equal(wall.text, 'Camera unavailable');
  assert.equal(made[0].destroyed, true, 'asking this one to carry on is what never worked');
  mock.timers.tick(RETRY_MS);
  await flush();
  assert.equal(made.length, 2, 'a new player asks for the playlist again');
  assert.equal(wall.text, 'Camera unavailable', 'the message does not flicker on each attempt');

  video().dispatchEvent(new window.Event('playing'));
  assert.equal(wall.text, '', 'and it goes when there is a picture');
});

test('hls.js: one go at a decoder error, and small errors are left to it', async (t) => {
  const { player, made } = setup(t, false);
  player.play('cam1', 'Hall');
  await flush();
  made[0].error('network', false);
  made[0].error('media');
  assert.equal(made[0].recovered, 1);
  assert.equal(made[0].destroyed, false);
  made[0].error('media');
  assert.equal(made[0].destroyed, true);
});

test('a browser that plays HLS itself is retried too', async (t) => {
  const { player, wall, made } = setup(t, true);
  player.play('cam1', 'Hall');
  const first = video();
  assert.match(first.src, /index\.m3u8$/);
  first.dispatchEvent(new window.Event('error'));
  assert.match(wall.text, /Connecting/, 'the first seconds are the camera waking up, not a fault');
  mock.timers.tick(RETRY_MS);
  assert.notEqual(video(), first);

  mock.timers.tick(CONNECT_GRACE_MS);
  video().dispatchEvent(new window.Event('error'));
  assert.equal(wall.text, 'Camera unavailable');
  mock.timers.tick(RETRY_MS);
  assert.match(video().src, /index\.m3u8$/, 'and still trying');
  assert.equal(document.querySelectorAll('video').length, 1, 'never two at once');
  assert.equal(made.length, 0, 'without downloading hls.js');
});

test('a picture that freezes without an error is rebuilt', async (t) => {
  const { player } = setup(t, true);
  player.play('cam1', 'Hall');
  const first = video();
  for (let s = 5; s <= 60; s += 5) {
    first.currentTime = s;
    mock.timers.tick(5000);
  }
  assert.equal(video(), first, 'a moving picture is left alone');
  mock.timers.tick(STALL_MS + 5000 + RETRY_MS);
  assert.notEqual(video(), first);
});

test('redraws change nothing; another camera, or a timetable, replaces it', async (t) => {
  const { player, made } = setup(t, false);
  player.play('cam1', 'Hall');
  await flush();
  player.play('cam1', 'Hall');
  await flush();
  assert.equal(made.length, 1, 'called every second, so the same camera must be left playing');
  player.play('cam2', 'Hall');
  await flush();
  assert.equal(made.length, 2);
  assert.equal(made[0].destroyed, true);

  made[1].error('network');
  player.stop();
  mock.timers.tick(RETRY_MS * 5);
  await flush();
  assert.equal(document.querySelector('video'), null, 'a retry must not bring a camera back over the timetable');
  assert.equal(made.length, 2);
});
