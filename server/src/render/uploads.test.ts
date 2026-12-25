// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/**
 * What an uploaded picture has to be before anything decodes it. A 61 KB PNG can be 8000 by 8000
 * pixels, which took the process that draws every screen to about 450 MB.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkUploadedImage, imageSize, reportPhotoError } from './background';

const png = (w: number, h: number): Buffer => {
  const b = Buffer.alloc(33);
  Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(b);
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
};
/** An APP0 segment first, as every real JPEG has, then the frame header. */
const jpeg = (w: number, h: number): Buffer => {
  const b = Buffer.concat([Buffer.from('ffd8ffe00010', 'hex'), Buffer.alloc(14), Buffer.from('ffc00011080000000003', 'hex'), Buffer.alloc(9)]);
  b.writeUInt16BE(h, 25);
  b.writeUInt16BE(w, 27);
  return b;
};
const gif = (w: number, h: number): Buffer => {
  const b = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(10)]);
  b.writeUInt16LE(w, 6);
  b.writeUInt16LE(h, 8);
  return b;
};
const url = (b: Buffer, label = 'image/png') => `data:${label};base64,${b.toString('base64')}`;

test('the size is read out of each kind of header', () => {
  assert.deepEqual(imageSize(png(640, 480), 'image/png'), { width: 640, height: 480 });
  assert.deepEqual(imageSize(jpeg(640, 480), 'image/jpeg'), { width: 640, height: 480 });
  assert.deepEqual(imageSize(gif(640, 480), 'image/gif'), { width: 640, height: 480 });
});

test('a small file holding a huge picture is refused; a phone photo is not', () => {
  for (const make of [png, jpeg, gif]) {
    assert.match((checkUploadedImage(make(8000, 8000)) as { error: string }).error, /too large \(8000×8000\)/);
    assert.ok('mime' in checkUploadedImage(make(5712, 4284 - 100)), 'about 24 megapixels');
  }
  assert.ok('error' in checkUploadedImage(png(0, 0)), 'a header with no size is damaged');
  assert.ok('error' in checkUploadedImage(jpeg(10, 10).subarray(0, 12)), 'and so is one cut short');
});

test('a parking photo is judged by its bytes, not its label', () => {
  assert.equal(reportPhotoError([url(jpeg(1600, 1200), 'image/png')]), null, 'a JPEG called a PNG is still a photo');
  assert.ok(reportPhotoError([url(Buffer.from('<html>hello</html>'))]), 'a web page called a PNG is not');
  assert.ok(reportPhotoError([url(png(20_000, 20_000))]), 'nor is a decompression bomb');
  assert.ok(reportPhotoError([url(gif(10, 10), 'image/jpeg')]), 'nor a type the alert card cannot draw');
  assert.equal(reportPhotoError(undefined), null, 'no photo is fine');
});
