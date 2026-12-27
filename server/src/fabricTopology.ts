// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/**
 * fabricTopology.ts — the `topology` capability: OpenMasjidOS asking what is on every screen, so
 * its dashboard can draw the map of screens, cameras, encoders and timetables.
 *
 * Read-only, and a test reads this file to prove it. The reply is `v: 1` and carries reason CODES,
 * never English: the dashboard translates them. `docs/USING_THE_FABRIC.md` §9 is the written copy.
 *
 * **A camera's address holds its password**, so nothing here ever copies `source.url`: it goes
 * through `maskLink`, and the test puts a password in a source and looks for it in the reply.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { config } from './config';
import { makeLog } from './logger';
import { sendJson } from './httpio';
import { checkBrokerEnvelope } from './fabricInbound';
import { PLATFORM_CALLER } from './fabricCommands';
import { ALLOWED_SOURCE_SCHEMES } from './validate';
import type { Store } from './store';
import { nextChange, ruleMoments } from './scheduler';
import type { ContentRef, DB, Quality, SourceMode, TvStatus } from './types';

const log = makeLog('fabric-topology');

/** The exact, UNPREFIXED path. Never register the tunnel's `/<basePath>/…` form. */
export const TOPOLOGY_SNAPSHOT_PATH = '/fabric/topology/snapshot';

/** What the snapshot needs to know about the video server; the orchestrator answers it. */
export interface ScreenHealth {
  getStatuses(): TvStatus[];
  /** 'settling' = the video server is up, but too recently for every screen to have come back. */
  mediaState(now: number): 'down' | 'settling' | 'up';
  /** A screen has been asking for this source for a while and no picture is arriving. */
  feedMissing(sourceId: string, now: number): boolean;
}

type Health =
  | { state: 'ok' | 'attention' }
  | { state: 'idle'; reason: 'off' | 'disabled' | 'not-mapped' }
  | { state: 'offline'; reason: 'no-picture' | 'not-seen' }
  | { state: 'unknown'; reason: 'cannot-tell' };

export type TopologyDevice = Health & {
  id: string;
  kind: 'timetable' | 'camera' | 'encoder' | 'screen';
  name: string;
  room?: string;
  quality?: Quality;
  mode?: SourceMode;
  /** masked — see maskLink */
  link?: string;
  /** screens only: when it next shows something different; null = not in the next 7 days */
  next?: { at: number; contentId: string | null; why: TvStatus['source']; ruleName?: string } | null;
};

export interface TopologyLink {
  /** timetable or source id */
  from: string;
  /** screen id */
  to: string;
  type: 'shows' | 'scheduled';
  why?: 'default' | 'schedule' | 'override';
  ruleName?: string;
  until?: number | null;
  days?: number[];
  start?: string;
  end?: string;
}

export interface TopologySnapshot {
  v: 1;
  devices: TopologyDevice[];
  links: TopologyLink[];
}

const DOTS = '••••••';

/**
 * A source address with everything but scheme, host and port hidden. The WHOLE path and query go,
 * not only what looks like a token: on a UniFi camera a path segment is the only credential.
 */
export function maskLink(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return DOTS;
  }
  // Without `rtsp://`, `admin:secret@host/x` parses with the USERNAME as the scheme. So a scheme is
  // only ever repeated when it is one of ours.
  if (!ALLOWED_SOURCE_SCHEMES.includes(u.protocol)) return DOTS;
  const rest = u.pathname + u.search + u.hash;
  // `rtsp://admin:12/34@cam/1` — a password typed with a bare `/`, `?` or `#` in it — parses with
  // the username as the host and half the password as the port. An `@` after the host is the sign.
  if (!u.host || rest.includes('@')) return `${u.protocol}//${DOTS}`;
  const login = u.username || u.password ? `${DOTS}@` : '';
  return `${u.protocol}//${login}${u.host}${rest.length > 1 ? `/${DOTS}` : ''}`;
}

/** Pure: the masjid's setup and what the orchestrator last saw, in; the reply, out. */
export function buildSnapshot(db: DB, health: ScreenHealth, now: number): TopologySnapshot {
  const statuses = new Map(health.getStatuses().map((s) => [s.tvId, s]));
  const media = health.mediaState(now);
  const contentIds = new Set([...db.timetables, ...db.sources].map((x) => x.id));
  const onScreen = new Set(db.tvs.map((tv) => statuses.get(tv.id)?.effective.id));

  const moments = ruleMoments(db.schedules, now, db.settings.scheduleTimezone);
  // Off, or set to something since deleted: either way the screen goes blank.
  const shownId = (c: ContentRef): string | null => (c.id && contentIds.has(c.id) ? c.id : null);
  const next = (tv: DB['tvs'][number]): TopologyDevice['next'] => {
    const change = nextChange(tv, db.schedules, moments, now, db.settings.scheduleTimezone);
    if (!change) return null;
    const rule = db.schedules.find((r) => r.id === change.res.ruleId);
    return { at: change.at, contentId: shownId(change.res.content), why: change.res.source, ...(rule ? { ruleName: rule.name } : {}) };
  };

  const screenHealth = (s: TvStatus | undefined): Health => {
    if (s?.effective.kind === 'off') return { state: 'idle', reason: 'off' };
    // Before streamReady: with the video server down that is false for every screen at once, and
    // for a moment after a restart too, until the decoders have reconnected.
    if (!s || media === 'down' || (media === 'settling' && !s.streamReady)) return { state: 'unknown', reason: 'cannot-tell' };
    if (!s.streamReady) return { state: 'offline', reason: 'not-seen' };
    // Lit up with prayer times that are not current. The contract has no reason code for it.
    return { state: s.contentStale ? 'attention' : 'ok' };
  };

  const devices: TopologyDevice[] = [
    ...db.timetables.map((t): TopologyDevice => ({
      id: t.id,
      kind: 'timetable',
      name: t.name,
      quality: t.quality,
      ...(onScreen.has(t.id) ? { state: 'ok' } : { state: 'idle', reason: 'not-mapped' }),
    })),
    ...db.sources.map((s): TopologyDevice => {
      let h: Health = { state: 'ok' };
      if (!s.enabled) h = { state: 'idle', reason: 'disabled' };
      else if (!onScreen.has(s.id)) h = { state: 'idle', reason: 'not-mapped' };
      else if (health.feedMissing(s.id, now)) h = { state: 'offline', reason: 'no-picture' };
      return {
        id: s.id,
        kind: s.type === 'hdmi' ? 'encoder' : 'camera',
        name: s.name,
        mode: s.mode,
        // A direct source is relayed as it comes, so its stored quality describes nothing.
        ...(s.mode === 'normalize' ? { quality: s.quality } : {}),
        ...(s.url ? { link: maskLink(s.url) } : {}),
        ...h,
      };
    }),
    ...db.tvs.map((tv): TopologyDevice => ({
      id: tv.id,
      kind: 'screen',
      name: tv.name,
      ...(tv.room ? { room: tv.room } : {}),
      ...screenHealth(statuses.get(tv.id)),
      next: next(tv),
    })),
  ];

  const links: TopologyLink[] = [];
  for (const tv of db.tvs) {
    const s = statuses.get(tv.id);
    const from = s?.effective.id;
    if (!s || !from || !contentIds.has(from)) continue;
    const rule = s.source === 'schedule' ? db.schedules.find((r) => r.id === s.ruleId) : undefined;
    links.push({
      from,
      to: tv.id,
      type: 'shows',
      why: s.source,
      ...(rule ? { ruleName: rule.name } : {}),
      ...(s.source === 'override' ? { until: tv.override?.until ?? null } : {}),
    });
  }
  for (const r of db.schedules) {
    const from = r.content.id;
    // A window with no days or no length never opens (scheduler.ts ruleActive).
    if (!r.enabled || !from || !contentIds.has(from) || !r.days.length || r.start === r.end) continue;
    for (const tv of db.tvs) {
      if (!r.targets.includes('*') && !r.targets.includes(tv.id)) continue;
      links.push({ from, to: tv.id, type: 'scheduled', ruleName: r.name, days: r.days, start: r.start, end: r.end });
    }
  }
  return { v: 1, devices, links };
}

export function handleFabricTopology(req: IncomingMessage, res: ServerResponse, store: Store, health: ScreenHealth): void {
  const env = checkBrokerEnvelope(req, TOPOLOGY_SNAPSHOT_PATH, config.omosAppSecret);
  // Only the platform itself. An app reaching us through the broker arrives under its own id, which
  // can never hold a colon, so no app gets the map of the building even if it was granted one.
  if (!env.ok || env.caller !== PLATFORM_CALLER) {
    const error = env.ok ? 'forbidden' : env.error;
    // Metadata only. Never a device name: they describe the building.
    log.warn(`refused a topology/snapshot call from ${env.caller} (${error})`);
    // This contract says 401 where the timetable one says 403.
    return sendJson(res, error === 'forbidden' ? 401 : 503, { error });
  }
  return sendJson(res, 200, buildSnapshot(store.db, health, Date.now()));
}
