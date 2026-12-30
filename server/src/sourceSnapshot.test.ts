// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/** The still of a camera on a screen's card: taken once for everybody asking, one at a time, and only from
 *  our own video server. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { snapshotArgs, sourceSnapshot } from './sourceSnapshot';

test('it reads our own MediaMTX path, and ffmpeg may open nothing but a stream', () => {
  const a = snapshotArgs('src_1');
  assert.equal(a[a.indexOf('-i') + 1], 'rtsp://127.0.0.1:8554/src_1');
  assert.doesNotMatch(a[a.indexOf('-protocol_whitelist') + 1], /file|http|concat/);
});

test('two people asking share one picture, two cameras wait their turn, and a failure is kept for longer', async () => {
  let at = 0;
  const now = () => at;
  const taken: string[] = [];
  let running = 0;
  const take = async (id: string) => {
    taken.push(id);
    assert.equal(++running, 1, 'one ffmpeg at a time');
    await new Promise((r) => setTimeout(r, 5));
    running--;
    return id === 'a' ? Buffer.from('jpg') : null;
  };
  const ask = (id: string) => sourceSnapshot(id, take, now);
  const [a1, a2, b] = await Promise.all([ask('a'), ask('a'), ask('b')]);
  assert.deepEqual([String(a1), String(a2), b, taken], ['jpg', 'jpg', null, ['a', 'b']]);
  at = 20_000;
  await Promise.all([ask('a'), ask('b')]);
  assert.deepEqual(taken, ['a', 'b', 'a'], 'the picture was old, the failure was not');
  at = 61_000;
  await ask('b');
  assert.equal(taken.length, 4);
});
