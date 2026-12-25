// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/**
 * Isha after midnight.
 *
 * In a northern summer Isha falls past 00:00, and at 00:00 the screen starts a new day whose own
 * Isha is the following night's. So the one people were standing there waiting for vanished: no
 * countdown to it, no pop-up at it, no sound. Everything here crosses that midnight.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { normTimetable } from '../validate';
import { zonedNoon } from '../prayer/engine';
import { buildModel, renderDisplaySvg, fmtShort } from './svg';
import { soundEvents } from './sound';

const TZ = 'America/Edmonton';
/** Calgary, 20 May 2027: Isha is at 00:17 on the 21st. */
const tt = normTimetable({
  masjidName: 'Test', latitude: 51.05, longitude: -114.07, timezone: TZ, method: 'MWL', timeFormat: '24h',
  iqamah: { isha: { mode: 'offset', offset: 10 } },
  adhanPopup: { enabled: true, seconds: 30 },
  iqamahCountdown: { enabled: true, minutes: 5 },
  sound: { adhan: true, iqamah: true },
});
/** minutes after midnight at the start of the 21st; negative is the evening of the 20th */
const at = (min: number, sec = 0) => new Date(zonedNoon(2027, 5, 21, TZ).getTime() + (min - 720) * 60_000 + sec * 1000);
const adhan = Math.floor(buildModel(tt, at(-60)).rows.find((r) => r.key === 'isha')!.adhan! * 60 - 1440);

test('the fixture is what it claims: that night Isha is just after midnight', () => {
  assert.ok(adhan > 5 && adhan < 40, `Isha is ${adhan} minutes after midnight`);
});

test('the countdown to Isha carries on across midnight, to the same moment', () => {
  const before = buildModel(tt, at(-1));
  const after = buildModel(tt, at(1));
  assert.equal(before.nextKey, 'isha');
  assert.equal(after.nextKey, 'isha', 'two minutes later it is still Isha that is next');
  assert.ok(Math.abs(before.nextHours - 24 - after.nextHours) < 0.03, `${before.nextHours - 24} and ${after.nextHours}`);
  assert.equal(after.countdownToIqamah, false);
});

test('after its Adhan the countdown is to its Iqamah, and then to Fajr', () => {
  const m = buildModel(tt, at(adhan + 3));
  assert.equal(m.nextKey, 'isha');
  assert.equal(m.countdownToIqamah, true);
  assert.equal(buildModel(tt, at(adhan + 15)).nextKey, 'fajr');
});

test('the Adhan pop-up and the Iqamah countdown both appear', () => {
  const plain = renderDisplaySvg({ ...tt, adhanPopup: undefined }, at(adhan + 1, 5), {});
  assert.notEqual(renderDisplaySvg(tt, at(adhan + 1, 5), {}), plain, 'the pop-up is drawn at the Adhan');
  const countdown = renderDisplaySvg(tt, at(adhan + 8), {});
  assert.notEqual(countdown, renderDisplaySvg({ ...tt, iqamahCountdown: undefined }, at(adhan + 8), {}), 'and the countdown before the Iqamah');
});

test('the sound is queued for the same moment before and after midnight', () => {
  const isha = (now: Date) => soundEvents(tt, now).filter((e) => e.at > at(0).getTime() && e.at < at(60).getTime());
  const before = isha(at(-1));
  assert.deepEqual(before.map((e) => e.kind).sort(), ['adhan', 'iqamah']);
  assert.deepEqual(isha(at(1)), before, 'a moment that changes is dropped from the queue');
});

test('a fixed Iqamah of 00:30 means the coming midnight', () => {
  const fixed = normTimetable({ ...tt, iqamah: { ...tt.iqamah, isha: { mode: 'fixed', fixed: '00:30' } } });
  const isha = buildModel(fixed, at(-30)).rows.find((r) => r.key === 'isha')!;
  assert.equal(isha.iqamah, 24.5);
  assert.equal(fmtShort(isha.iqamah!, '24h'), '00:30', 'and it is still written as it was typed');
  assert.equal(buildModel(fixed, at(adhan + 2)).countdownToIqamah, true);
});

test('a masjid whose Isha is before midnight sees no difference', () => {
  const ny = normTimetable({ latitude: 40.24, longitude: -75.28, timezone: 'America/New_York' });
  for (const h of [-12, -11, -9]) {
    const now = new Date(zonedNoon(2027, 5, 21, 'America/New_York').getTime() + h * 3_600_000);
    const m = buildModel(ny, now);
    assert.equal(m.lateIsha, null);
    assert.equal(m.nextKey, 'fajr');
  }
});
