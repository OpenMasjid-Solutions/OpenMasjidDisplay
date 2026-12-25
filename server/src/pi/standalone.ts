// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/**
 * What a standalone screen decides for itself: what to show, with which pictures, and whether the
 * nightly reboot is safe. Apart from index.ts because that file IS the agent — importing it starts
 * one — and these are the parts that were wrong without anything saying so.
 */
import type { DB, Timetable } from '../types';
import { resolveTv, type Resolution } from '../scheduler';
import { backgroundDataUri, logoDataUri, announcementDataUri, listParkingFrames } from '../render/background';

/**
 * What the one screen should be showing now: a manual choice, then the Schedule, then its default.
 *
 * The server's own `resolveTv`. This used to stop at the manual choice, so the Schedule page here
 * saved rules, showed them as active, and nothing ever acted on them.
 */
export function standaloneContent(db: DB, nowMs: number): Resolution {
  const tv = db.tvs[0];
  if (!tv) return { content: { kind: 'timetable', id: db.timetables[0]?.id ?? '' }, source: 'default' };
  return resolveTv(tv, db.schedules, new Date(nowMs), db.settings.scheduleTimezone);
}

/** The pictures a timetable needs, as `data:` URIs off this device's own disk. `announcements`
 *  stays 1:1 with the timetable's list — '' for a file that has gone — because `activeSlide`
 *  matches the two by position. */
export function standaloneAssets(tt: Timetable | null): {
  background: string | null;
  logo: string | null;
  announcements: string[];
  parking: string[];
} {
  return {
    background: tt?.backgroundImage ? backgroundDataUri(tt.backgroundImage) : null,
    logo: tt?.logoImage ? logoDataUri(tt.logoImage) : null,
    announcements: (tt?.announcements?.images ?? []).map((f) => announcementDataUri(f) ?? ''),
    parking: tt ? listParkingFrames(tt.id).map((f) => announcementDataUri(f)).filter((u): u is string => !!u) : [],
  };
}

/**
 * Whether the nightly reboot should go ahead.
 *
 * Not while the display server is out of reach. An adopted screen's timetable is only in memory,
 * so rebooting during an outage swapped correct prayer times for a "Connecting…" card until the
 * server came back — on every screen in the masjid, at 03:00, just before Fajr.
 */
export function rebootDue(
  hhmm: string,
  reb: { enabled: boolean; at: string } | undefined,
  serverLost: boolean,
): boolean {
  return !!reb?.enabled && !!reb.at && hhmm === reb.at && !serverLost;
}
