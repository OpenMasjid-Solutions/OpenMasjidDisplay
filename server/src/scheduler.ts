// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/**
 * scheduler.ts — decides what each screen should be showing right now.
 *
 * Precedence (highest first):
 *   1. a volunteer's manual override (until it expires or is cleared)
 *   2. the highest-priority schedule rule whose weekly window is open
 *   3. the screen's default content
 *
 * Times are evaluated in the masjid's configured timezone. Windows may wrap past
 * midnight (end <= start); a wrapping window belongs to its start day.
 */
import { dayOfWeek, localParts, parseHHMM, timezoneOffsetHours } from './prayer/engine';
import type { DB, Tv, ScheduleRule, ContentRef } from './types';

export interface Resolution {
  content: ContentRef;
  source: 'override' | 'schedule' | 'default';
  ruleId?: string;
}

/**
 * Before the FIRST rule is stored: with no zone chosen, rules run on the server's own clock, which is
 * usually UTC, so take the first timetable's. Never with a rule already there — that one has been
 * running on the clock it has, and moving it would change when the masjid's screens switch.
 */
export function adoptScheduleZone(db: Pick<DB, 'settings' | 'schedules' | 'timetables'>): void {
  if (db.settings.scheduleTimezone || db.schedules.length) return;
  db.settings.scheduleTimezone = db.timetables[0]?.timezone ?? '';
}

function toMinutes(hhmm: string): number | null {
  const h = parseHHMM(hhmm);
  return h == null ? null : Math.round(h * 60);
}

export function ruleActive(rule: ScheduleRule, dow: number, mins: number): boolean {
  if (!rule.enabled) return false;
  const s = toMinutes(rule.start);
  const e = toMinutes(rule.end);
  if (s == null || e == null) return false;
  if (s === e) return false; // empty window
  if (s < e) {
    return rule.days.includes(dow) && mins >= s && mins < e;
  }
  // Wraps past midnight: active late on a listed day, or early on the next day.
  const prev = (dow + 6) % 7;
  return (rule.days.includes(dow) && mins >= s) || (rule.days.includes(prev) && mins < e);
}

export function resolveTv(
  tv: Tv,
  rules: ScheduleRule[],
  now: Date,
  timezone: string,
): Resolution {
  const tz = timezone || undefined;
  const parts = localParts(now, tz);
  return resolveAt(tv, rules, { at: now.getTime(), dow: dayOfWeek(now, tz), mins: parts.hour * 60 + parts.minute });
}

/** An instant, with the masjid's weekday and minute of the day at it. */
interface Moment {
  at: number;
  dow: number;
  mins: number;
}

function resolveAt(tv: Tv, rules: ScheduleRule[], { at, dow, mins }: Moment): Resolution {
  const ov = tv.override;
  if (ov && ov.content && (ov.until == null || ov.until > at)) {
    return { content: ov.content, source: 'override' };
  }

  let best: ScheduleRule | null = null;
  for (const r of rules) {
    if (!(r.targets.includes('*') || r.targets.includes(tv.id))) continue;
    if (!ruleActive(r, dow, mins)) continue;
    if (!best || r.priority > best.priority) best = r;
  }
  if (best) return { content: best.content, source: 'schedule', ruleId: best.id };

  return { content: tv.defaultContent, source: 'default' };
}

const DAY_MS = 86_400_000;

/**
 * Every moment in the next 7 days when a rule's window opens or closes, in order. Worked out once for
 * all the screens: asking for the local time is slow, and this process also draws the pictures.
 */
export function ruleMoments(rules: ScheduleRule[], now: number, timezone: string): Moment[] {
  const marks = new Set<number>();
  for (const r of rules) if (r.enabled) for (const t of [r.start, r.end]) marks.add(toMinutes(t) ?? -1);
  marks.delete(-1);
  if (!marks.size) return [];

  const offset = (at: number): number => Math.round(timezoneOffsetHours(new Date(at), timezone || undefined) * 3_600_000);
  // instant → the masjid's distance from UTC then
  const found = new Map<number, number>();
  const today = Math.floor((now + offset(now)) / DAY_MS) * DAY_MS; // local midnight, written as if it were UTC
  for (let day = today; day <= today + 7 * DAY_MS; day += DAY_MS) {
    const before = offset(day - DAY_MS);
    const after = offset(day + 2 * DAY_MS);
    for (const m of marks) found.set(day + m * 60_000 - before, before);
    if (before === after) continue;
    // The clocks change around this day. A time may be skipped (its window opens when the clocks jump)
    // or come round twice, so take it on both clocks and add the jump itself.
    for (const m of marks) found.set(day + m * 60_000 - after, after);
    let lo = day - DAY_MS;
    let hi = day + 2 * DAY_MS;
    while (hi - lo > 60_000) {
      const mid = lo + Math.floor((hi - lo) / 120_000) * 60_000;
      if (offset(mid) === before) lo = mid;
      else hi = mid;
    }
    found.set(hi, after);
    for (const at of found.keys()) found.set(at, at < hi ? before : after);
  }
  return [...found]
    .filter(([at]) => at > now && at <= now + 7 * DAY_MS)
    .sort((a, b) => a[0] - b[0])
    .map(([at, off]) => {
      const wall = new Date(at + off);
      return { at, dow: wall.getUTCDay(), mins: wall.getUTCHours() * 60 + wall.getUTCMinutes() };
    });
}

/**
 * The next time this screen shows something different, within 7 days, or null. `moments` is
 * `ruleMoments` for the same rules. Two windows in a row with the same content are not a change.
 */
export function nextChange(tv: Tv, rules: ScheduleRule[], moments: Moment[], now: number, timezone: string): { at: number; res: Resolution } | null {
  const same = (a: ContentRef, b: ContentRef): boolean => a.kind === b.kind && (a.id ?? '') === (b.id ?? '');
  const current = resolveTv(tv, rules, new Date(now), timezone).content;
  const until = tv.override?.until;
  if (until != null && until > now && until <= now + 7 * DAY_MS) {
    const res = resolveTv(tv, rules, new Date(until), timezone);
    if (!same(res.content, current)) return { at: until, res };
  }
  for (const m of moments) {
    const res = resolveAt(tv, rules, m);
    if (!same(res.content, current)) return { at: m.at, res };
  }
  return null;
}
