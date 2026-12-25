// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/**
 * A camera that goes silent without hanging up.
 *
 * ffmpeg waits on one for ever, so "restart it when it exits" never came and the television held one
 * frozen picture until somebody restarted the app.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { FrameWatch, killWhenSilent } from './frameWatch';
import { transcodeArgs } from './render/renderer';

test('frames are counted across chunks, and only an increase counts as a picture', () => {
  const w = new FrameWatch(0);
  assert.equal(w.push('fps=0\nframe=0\nprogress=continue\n', 10), false, 'no frames yet');
  assert.equal(w.push('fra', 20), false);
  assert.equal(w.push('me=  12\nfps=8\n', 30), true, 'a line split between two reads');
  assert.equal(w.frames, 12);
  assert.equal(w.push('frame=12\n', 40), false, 'the same count again is a stalled camera');
  assert.equal(w.since, 30);
});

/** A stand-in for ffmpeg: reports frames for a while, then keeps running and says nothing. */
const child = (script: string) => spawn(process.execPath, ['-e', script], { stdio: ['ignore', 'pipe', 'ignore'] });

test('a process that stops writing frames is killed', async () => {
  const p = child("let n=0;const t=setInterval(()=>{console.log('frame='+ ++n);if(n===5)clearInterval(t)},40);setInterval(()=>{},1000)");
  let silent = 0;
  const w = killWhenSilent(p, { onSilent: () => silent++, limitMs: 1500, everyMs: 50 });
  await new Promise((r) => p.once('exit', r));
  assert.equal(w.frames, 5, 'it drew before it went quiet');
  assert.equal(silent, 1);
  assert.equal(p.killed, true);
});

test('one that keeps writing frames is left alone', async () => {
  const p = child("let n=0;const t=setInterval(()=>{console.log('frame='+ ++n);if(n===60){clearInterval(t)}},50)");
  let silent = 0;
  killWhenSilent(p, { onSilent: () => silent++, limitMs: 1500, everyMs: 50 });
  const code = await new Promise((r) => p.once('exit', r));
  assert.equal(code, 0, 'it finished by itself');
  assert.equal(silent, 0);
});

test("the server's camera conversion reports its frames", () => {
  const a = transcodeArgs('rtsp://cam/live', { width: 1280, height: 720 }, 'rtsp://x/y');
  assert.equal(a[a.indexOf('-progress') + 1], 'pipe:1', 'without this nothing can tell it has stalled');
});
