// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/** A blank time zone was drawn in UTC, so every prayer time on the wall was hours out. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement, useState } from 'react';
import { act } from 'react';
import { TIMEZONES, otherZones, validZone, zoneProblem, browserZone } from './timezones';
import { TimezonePicker } from './TimezonePicker';
import { toForm, formBody } from './routes/Timetables';
import { mount } from '../testing/dom';
import type { AppState } from './types';

test('every listed zone is real, and the ones that were missing are listed', () => {
  for (const z of TIMEZONES) assert.ok(validZone(z.id), z.id);
  const ids = TIMEZONES.map((z) => z.id);
  assert.equal(new Set(ids).size, ids.length, 'no zone twice');
  for (const id of ['Pacific/Auckland', 'Australia/Perth', 'Africa/Nairobi', 'America/Halifax']) assert.ok(ids.includes(id), id);
  assert.ok(otherZones('').length > 200, 'and every other one the browser knows');
  assert.ok(otherZones('US/Eastern').some((z) => z.id === 'US/Eastern'), 'a zone set by hand is not lost');
});

test('a timetable with a location cannot be saved without a usable zone', () => {
  assert.match(zoneProblem('', true)!, /time zone/);
  assert.equal(zoneProblem('', false), null, 'one with no location draws no times to be wrong');
  assert.match(zoneProblem('Auckland', true)!, /not a time zone/);
  assert.equal(zoneProblem('Pacific/Auckland', true), null);
});

test('a new timetable starts in the masjid’s zone, not a blank one', () => {
  const state = (scheduleTimezone: string) => ({ settings: { scheduleTimezone, defaultQuality: '720p' }, timetables: [] }) as unknown as AppState;
  assert.equal(toForm(null, state('Asia/Karachi')).timezone, 'Asia/Karachi');
  assert.equal(toForm(null, state('')).timezone, browserZone());
  assert.ok(validZone(browserZone()));
});

test('a second timetable starts with what the first one knows about the masjid', () => {
  const first = {
    masjidName: 'Masjid An-Noor', location: 'Toronto', latitude: 43.7, longitude: 0, method: 'ISNA', fajrAngle: 15, ishaAngle: 15,
    asrMadhab: 'Standard', adhanOffsets: { fajr: 2 }, timezone: 'America/Toronto', timeFormat: '24h', language: 'ar', hijriOffset: -1,
  };
  const f = toForm(null, { settings: { scheduleTimezone: 'Asia/Karachi' }, timetables: [first] } as unknown as AppState);
  assert.deepEqual(Object.fromEntries(Object.keys(first).map((k) => [k, f[k as keyof typeof f]])), { ...first, latitude: '43.7', longitude: '0' });
  const bare = toForm(null, { settings: {}, timetables: [{ latitude: null, longitude: null }] } as unknown as AppState);
  assert.deepEqual([bare.latitude, bare.longitude, bare.method], ['', '', 'MWL'], 'not "null"');
});

test('coordinates are sent as typed, so the server can refuse a bad one', () => {
  // Number("40.7N") is NaN, which JSON turns into null: the location vanished and it said "saved".
  const f = { ...toForm(null, { settings: {}, timetables: [] } as unknown as AppState), latitude: ' 40.7N ', longitude: '' };
  const sent = JSON.parse(JSON.stringify(formBody(f)));
  assert.equal(sent.latitude, '40.7N');
  assert.equal(sent.longitude, null);
});

test('any zone name can be typed', async () => {
  let picked = '';
  const Harness = () => {
    const [z, setZ] = useState('Europe/London');
    return createElement(TimezonePicker, { value: z, blank: 'Choose', onChange: (v: string) => { picked = v; setZ(v); } });
  };
  const m = await mount(createElement(Harness));
  assert.doesNotMatch(m.html(), /<input/);
  const select = document.querySelector('select')!;
  await act(async () => {
    select.value = ':type';
    select.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
  assert.equal(picked, '', 'opening the box is not a choice');
  await m.type('Pacific/Chatham');
  assert.equal(picked, 'Pacific/Chatham');
  await m.unmount();
});
