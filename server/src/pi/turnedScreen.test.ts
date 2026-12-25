// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/**
 * A television hung on its side, and one too big to draw at full size.
 *
 * Both were found on a real Pi 4. A portrait timetable came out as an upright strip down the middle
 * of a landscape picture, two thirds of it black, with nothing in the panel to turn it. And a 4K set
 * took twenty seconds a frame, so a saved change sat unseen and the clock's colon never came back on.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

// Before framebuffer.ts loads, which reads both once: a file in place of the television.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omd-turned-'));
process.env.OMD_SCREEN_FB = path.join(dir, 'fb');
process.env.OMD_SCREEN_FB_GEOMETRY = '16x10x32';
fs.writeFileSync(process.env.OMD_SCREEN_FB, '');
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const { fitMode, blitCentered, rotateFrame } = require('./raster') as typeof import('./raster');
const { Framebuffer, framebufferPng, packFrame, packScaled, pixelScale, readGeometry } = require('./framebuffer') as typeof import('./framebuffer');
const { waitAfterFrame, FrameWait, intervalForRenderMs, RenderCadence } = require('./cadence') as typeof import('./cadence');
const { normTv } = require('../validate') as typeof import('../validate');

/** A frame whose every pixel says where it came from: red = x, green = y. */
function marked(w: number, h: number): Buffer {
  const b = Buffer.alloc(w * h * 4, 255);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) b.set([x, y, 7], (y * w + x) * 4);
  return b;
}
const at = (b: Buffer, w: number, x: number, y: number) => [...b.subarray((y * w + x) * 4, (y * w + x) * 4 + 2)];

test('a quarter turn puts the top of the picture on the edge it was turned towards', () => {
  const [w, h] = [3, 5];
  const cw = rotateFrame(marked(w, h), w, h, 90); // now 5 wide, 3 tall
  assert.equal(cw.length, w * h * 4);
  assert.deepEqual(at(cw, h, h - 1, 0), [0, 0], 'clockwise: the top-left corner is at the top right');
  assert.deepEqual(at(cw, h, h - 1, w - 1), [w - 1, 0], 'and the top edge runs down the right side');
  const ccw = rotateFrame(marked(w, h), w, h, 270);
  assert.deepEqual(at(ccw, h, 0, w - 1), [0, 0], 'anticlockwise: the top-left corner is at the bottom left');
  assert.deepEqual(at(ccw, h, 0, 0), [w - 1, 0], 'and the top edge runs up the left side');
  assert.deepEqual([...rotateFrame(cw, h, w, 270)], [...marked(w, h)], 'and one undoes the other');
});

test('a portrait timetable on a turned 1080p television leaves no black', () => {
  // The canvas is the screen on its side, and a 1080x1920 design fits that exactly.
  const fit = fitMode(1080, 1920, 1080, 1920);
  assert.equal(fit.mode === 'width' ? (fit.value * 1920) / 1080 : fit.value, 1920);
  // Against the strip it used to be: 608 of 1920 columns.
  assert.deepEqual(fitMode(1080, 1920, 1920, 1080), { mode: 'height', value: 1080 });
  // End to end on a small one: a full canvas, turned, covers every pixel of the screen.
  const full = rotateFrame(blitCentered(Buffer.alloc(9 * 16 * 4, 200), 9, 16, 9, 16), 9, 16, 90);
  assert.ok(full.every((v) => v === 200));
});

test('a 4K screen is drawn at 1080p and every pixel repeated to fill it', () => {
  const uhd = { width: 3840, height: 2160, bpp: 16, stride: 7680 };
  assert.equal(pixelScale(uhd), 2);
  assert.equal(pixelScale({ ...uhd, width: 4096 }), 2, 'and the wider 4K');
  assert.equal(pixelScale({ ...uhd, width: 2160, height: 3840 }), 2);
  for (const width of [1024, 1920, 2560]) assert.equal(pixelScale({ ...uhd, width, height: 1080 }), 1, `${width} is drawn as it is`);

  for (const bpp of [16, 32]) {
    const bytes = bpp / 8;
    const geo = { width: 3840, height: 4, bpp, stride: 3840 * bytes + 64 };
    const src = Buffer.alloc(1920 * 2 * 4);
    for (let i = 0; i < src.length; i++) src[i] = (i * 31) & 255;
    const big = packScaled(src, geo);
    const small = packFrame(src, { width: 1920, height: 2, bpp, stride: 1920 * bytes });
    assert.equal(big.length, geo.stride * geo.height, 'the row padding the kernel asked for is kept');
    for (const [x, y] of [[0, 0], [1, 1], [2, 0], [3839, 3], [1001, 2]]) {
      assert.deepEqual(
        [...big.subarray(y * geo.stride + x * bytes, y * geo.stride + (x + 1) * bytes)],
        [...small.subarray(((y >> 1) * 1920 + (x >> 1)) * bytes, ((y >> 1) * 1920 + (x >> 1) + 1) * bytes)],
        `${bpp}bpp ${x},${y}`,
      );
    }
  }
});

test('the preview of a turned screen comes back the right way up', (t) => {
  const geo = readGeometry();
  // A Linux runner with a real /dev/fb0 answers with its own size; the kernel always wins.
  if (geo?.width !== 16 || geo.height !== 10) return t.skip('this machine has a framebuffer of its own');
  const shown = marked(10, 16); // what the room sees on an upright set
  for (const deg of [90, 270] as const) {
    const fb = Framebuffer.open();
    assert.ok(fb);
    assert.ok(fb.draw(rotateFrame(shown, 10, 16, deg)));
    fb.close();
    const png = framebufferPng(1, deg);
    assert.ok(png);
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [10, 16], 'upright, like the television');
    const raw = zlib.inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)));
    for (const [x, y] of [[0, 0], [9, 0], [3, 12]]) {
      const o = y * (10 * 3 + 1) + 1 + x * 3;
      assert.deepEqual([raw[o], raw[o + 1]], [x, y], `${deg}: ${x},${y}`);
    }
  }
});

test('the wait after a frame is what is left of the interval, not the interval again', () => {
  // The measured 1080p board: 950 ms a frame. Sleeping the whole interval on top made it 2.2 s.
  const interval = intervalForRenderMs(950);
  assert.equal(waitAfterFrame(interval, 950) + 950, interval);
  assert.ok(waitAfterFrame(10_000, 12_000) >= 50, 'and always lets the panel answer');
  assert.equal(waitAfterFrame(1000, null), 1000, 'a dropped frame cost nothing');
  assert.equal(new RenderCadence().intervalMs(), 1000);
});

test('a change ends the wait at once', async () => {
  const w = new FrameWait();
  w.wake(); // between waits: nothing to end, and nothing to break
  const t0 = Date.now();
  const waiting = w.wait(10_000);
  w.wake();
  await waiting;
  assert.ok(Date.now() - t0 < 1000);
});

test('only a Raspberry Pi screen can be turned, and only by a quarter', () => {
  const tv = normTv({ name: 'Hall', kind: 'pi', rotate: 270 });
  assert.equal(tv.rotate, 270);
  assert.equal(normTv({ name: 'Renamed' }, tv).rotate, 270, 'an edit that does not mention it keeps it');
  assert.equal(normTv({ rotate: 0 }, tv).rotate, undefined, 'and 0 puts it back');
  for (const bad of [180, 45, '90', null, {}]) assert.equal(normTv({ kind: 'pi', rotate: bad }).rotate, undefined, String(bad));
  assert.equal(normTv({ kind: 'rtsp', rotate: 90 }).rotate, undefined, 'a decoder is sent video; nothing there turns it');
});
