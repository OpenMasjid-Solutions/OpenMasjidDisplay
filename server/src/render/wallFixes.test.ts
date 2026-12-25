// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/**
 * Things seen on a real television and not by any test: the Arabic gloss printed on the end of
 * "Maghrib", a Simple screen that never said where the masjid is or which prayer it was counting
 * to, a colon that stayed off, and a setup card that did not say where to go.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderDisplaySvg, approxWidth } from './svg';
import { pairingSvg } from '../pi/pairing';
import { normTimetable } from '../validate';
import type { Timetable } from '../types';

/** Maghrib is next, 43 minutes away. */
const NOW = new Date('2026-12-24T21:41:00Z');
const BASE = { masjidName: 'Masjid An-Noor', location: 'Chicago, Illinois', latitude: 41.8, longitude: -87.6, timezone: 'America/Chicago', jumuah: ['13:15', '14:00'] };
const tt = (over: Record<string, unknown> = {}): Timetable => normTimetable({ ...BASE, ...over }) as Timetable;

type Run = { x: number; y: number; size: number; letter: number; family: string; anchor: string; body: string };
function runs(svg: string): Run[] {
  return [...svg.matchAll(/<text ([^>]*)>([\s\S]*?)<\/text>/g)].map((m) => {
    const g = (k: string) => new RegExp(`(?:^|\\s)${k}="([^"]*)"`).exec(m[1])?.[1] ?? '';
    return { x: +g('x'), y: +g('y'), size: +g('font-size'), letter: +(g('letter-spacing') || 0), family: g('font-family'), anchor: g('text-anchor'), body: m[2].replace(/<[^>]*>/g, '').replace(/&apos;|&#39;/g, "'") };
  });
}

/** Drawn widths in em, measured from Noto Sans Bold — the face the screens use — not estimated. */
const REAL: Record<string, number> = {
  Fajr: 1.89, Sunrise: 3.7, Dhuhr: 3.13, Asr: 1.64, Maghrib: 4.2, Isha: 2.14, "JUMU'AH": 4.44, 'Zuhr Jamaat': 6.12, 'Sunset prayer': 6.92, MMMM: 3.77,
};

test('the Arabic gloss stands clear of the English name, whatever the name', () => {
  let seen = 0;
  for (const orientation of ['landscape', 'portrait'])
    for (const quality of ['1080p', '720p'])
      for (const labels of [{}, { dhuhr: 'Zuhr Jamaat', maghrib: 'Sunset prayer', asr: 'MMMM' }])
        for (const announcement of [null, 'data:image/png;base64,iVBORw0KGgo=']) {
          const rs = runs(renderDisplaySvg(tt({ orientation, quality, labels }), NOW, { announcement }));
          for (const en of rs) {
            const real = REAL[en.body];
            if (!real || en.anchor !== 'start') continue;
            const gloss = rs.find((r) => r.y === en.y && r.x > en.x && /[\u0600-\u06ff]/.test(r.body));
            assert.ok(gloss, `${en.body} has its gloss`);
            const gap = gloss.x - (en.x + real * en.size + (en.body.length - 1) * en.letter);
            assert.ok(gap >= en.size * 0.4, `${orientation}/${quality} "${en.body}": ${gap.toFixed(1)}px at ${en.size}px type`);
            seen++;
          }
        }
  assert.ok(seen >= 16 * 6, `only ${seen} names were checked`);
});

test('a very long prayer name shrinks the names, never into the times', () => {
  for (const orientation of ['landscape', 'portrait']) {
    const rs = runs(renderDisplaySvg(tt({ orientation, labels: { maghrib: 'Maghrib prayer in the main hall upstairs' } }), NOW, {}));
    const en = rs.find((r) => r.body.startsWith('Maghrib prayer'))!;
    const row = rs.filter((r) => r.y === en.y);
    const gloss = row.find((r) => /[\u0600-\u06ff]/.test(r.body))!;
    const adhan = row.filter((r) => r.anchor === 'end').sort((a, b) => a.x - b.x)[0];
    assert.ok(gloss.x + approxWidth(gloss.body, gloss.size) < adhan.x - approxWidth(adhan.body, adhan.size), orientation);
    // And in the ring, where it is the next prayer, it stays inside the circle.
    const svg = renderDisplaySvg(tt({ orientation, labels: { maghrib: 'Maghrib prayer, main hall' } }), NOW, {});
    const r = Number(/<circle [^>]*r="([\d.]+)" fill="none"/.exec(svg)![1]);
    const inRing = runs(svg).find((x) => x.body === 'MAGHRIB PRAYER, MAIN HALL')!;
    assert.ok(approxWidth(inRing.body, inRing.size) + (inRing.body.length - 1) * inRing.letter < r * 1.7, `${orientation}: through the ring`);
  }
});

test('the Simple design shows the location and names the prayer it counts down to', () => {
  for (const orientation of ['landscape', 'portrait']) {
    const at = (iso: string, over = {}) => runs(renderDisplaySvg(tt({ layout: 'simple', orientation, ...over }), new Date(iso), {}));
    const rs = at('2026-12-24T21:41:00Z');
    const name = rs.find((r) => r.body === 'Masjid An-Noor')!;
    const loc = rs.find((r) => r.body === 'CHICAGO, ILLINOIS');
    assert.ok(loc && loc.y > name.y && loc.y - name.y < name.size * 2, `${orientation}: under the name`);
    assert.ok(rs.some((r) => r.body === 'UNTIL MAGHRIB'), orientation);
    // Between Adhan and Iqamah it says which of the two.
    assert.ok(at('2026-12-24T22:26:00Z').some((r) => r.body === 'UNTIL MAGHRIB IQĀMAH'), `${orientation}: ${at('2026-12-24T22:26:00Z').find((r) => r.body.startsWith('UNTIL'))?.body}`);
    // The two congregations on a Friday are told apart.
    assert.ok(at('2026-12-25T19:30:00Z').some((r) => /^UNTIL 2ND JUMU'AH$/.test(r.body)), `${orientation}: ${at('2026-12-25T19:30:00Z').find((r) => r.body.startsWith('UNTIL'))?.body}`);
    // Not set, or the name hidden: no empty line for it.
    assert.ok(!at('2026-12-24T21:41:00Z', { showName: false }).some((r) => r.body === 'CHICAGO, ILLINOIS'));
    // Arabic puts the event first, without its article.
    assert.ok(at('2026-12-24T22:26:00Z', { language: 'ar' }).some((r) => r.body === 'حتى إقامة المغرب'));
  }
});

test('a screen that cannot redraw every second keeps its colon lit', () => {
  const odd = new Date('2026-12-24T21:41:07Z');
  assert.match(renderDisplaySvg(tt(), odd, {}), /fill-opacity="0\.12">:/, 'dim on the odd second');
  assert.doesNotMatch(renderDisplaySvg(tt(), odd, { steady: true }), /fill-opacity="0\.12">:/);
});

test('the location card says where the control panel is, when it knows', () => {
  const none = tt({ latitude: null, longitude: null });
  assert.match(renderDisplaySvg(none, NOW, { panelUrl: 'http://192.168.1.181' }), /control panel at http:\/\/192\.168\.1\.181 and add/);
  assert.match(renderDisplaySvg(none, NOW, {}), /Open the control panel and add/);
});

test('the setup status line is centred, dot and all', () => {
  const svg = pairingSvg({ code: '2640 4654', ip: '192.168.1.181', hostname: 'pi', server: '', status: 'Waiting to be set up', connected: true, agentVersion: 'x', standalone: true });
  const line = runs(svg).find((r) => r.body.includes('Waiting to be set up'))!;
  assert.equal(line.anchor, 'middle');
  assert.equal(line.x, 960);
  assert.ok(line.body.startsWith('●'), 'the dot is part of the line it is centred with');
});
