// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/**
 * What a standalone screen decides for itself. Each of these was saved by the panel, shown as
 * active, and never acted on by the television.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'omd-solo-'));
process.env.DATA_DIR = DIR;
const { standaloneContent, standaloneAssets, rebootDue } = require('./standalone') as typeof import('./standalone');
const { activeSlide } = require('../render/svg') as typeof import('../render/svg');
const { saveAnnouncement, syncParkingFrames, parkingFrameRefs } = require('../render/background') as typeof import('../render/background');
const { normTimetable, normTv, normSchedule } = require('../validate') as typeof import('../validate');
import type { DB } from '../types';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const tt = normTimetable({ name: 'Hall', timezone: 'UTC' });

test('a schedule rule changes what the screen shows, and only while it is on', () => {
  const tv = normTv({ name: 'Hall', defaultContent: { kind: 'timetable', id: 'main' } });
  const rule = normSchedule({ name: 'Khutbah', content: { kind: 'source', id: 'cam' }, targets: ['*'], days: [0, 1, 2, 3, 4, 5, 6], start: '13:00', end: '14:00' });
  const db = {
    timetables: [tt], tvs: [tv], sources: [], schedules: [rule],
    settings: { scheduleTimezone: 'UTC' },
  } as unknown as DB;
  const at = (h: number) => standaloneContent(db, Date.UTC(2026, 8, 11, h, 30));
  assert.deepEqual(at(13).content, { kind: 'source', id: 'cam' });
  assert.equal(at(13).source, 'schedule');
  assert.deepEqual(at(12).content, { kind: 'timetable', id: 'main' });
});

test('the slideshow and the parking alerts both reach the screen', () => {
  const file = saveAnnouncement(tt.id, 'image/png', PNG);
  // `images` is never taken from a form, so it is put there the way the upload route does.
  const show = normTimetable({ ...tt, announcements: { enabled: true, everySeconds: 5, forSeconds: 10, imageSeconds: 5 } }, tt);
  show.announcements!.images = ['gone.png', file];
  syncParkingFrames(tt.id, [PNG]);
  const assets = standaloneAssets(show);
  assert.equal(assets.announcements.length, 2, 'one entry per image, even one whose file has gone');
  assert.equal(assets.announcements[0], '');
  assert.equal(assets.parking.length, 1);

  const seen = new Set<string | null>();
  for (let s = 0; s < 60; s++) seen.add(activeSlide(show, new Date(s * 1000), { announcements: ['', 'poster'], parking: ['car'] }));
  assert.deepEqual(seen, new Set([null, 'poster', 'car']), 'the timetable, the poster and the car');
});

test("a parking alert's address changes when its picture does", () => {
  // The file name is reused, and both a browser and a Pi keep what they have already fetched.
  syncParkingFrames(tt.id, [PNG]);
  const [first] = parkingFrameRefs(tt.id);
  const file = path.join(DIR, 'uploads', first.split('?')[0]);
  fs.utimesSync(file, new Date(), new Date(Date.now() + 60_000));
  const [second] = parkingFrameRefs(tt.id);
  assert.equal(second.split('?')[0], first.split('?')[0]);
  assert.notEqual(second, first);
});

test('the nightly reboot waits while the display server cannot be reached', () => {
  const reb = { enabled: true, at: '03:00' };
  assert.equal(rebootDue('03:00', reb, false), true);
  assert.equal(rebootDue('03:00', reb, true), false, 'its timetable is only in memory');
  assert.equal(rebootDue('03:01', reb, false), false);
  assert.equal(rebootDue('03:00', { enabled: false, at: '03:00' }, false), false);
  assert.equal(rebootDue('03:00', undefined, false), false);
});
