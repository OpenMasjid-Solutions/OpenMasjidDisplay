// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/**
 * Links from the OpenMasjidOS dashboard to one place in this panel: `/?screen=<id>`,
 * `/?source=<id>&open=show`, `/?page=settings&section=advanced` and so on. The list other apps rely
 * on is docs/USING_THE_FABRIC.md §11.
 *
 * The same places are also `/screens?screen=<id>&action=change`, `/timetables/<id>` and `/settings/advanced`,
 * which is how the dashboard writes them when this panel is inside its own page.
 *
 * A link only opens a page, points at a card or opens a dialog. It never changes anything: whoever
 * wrote the link is not the person looking at the panel. `?source=` never opens the edit form either,
 * because that form shows the camera's password.
 */
import { BASE } from './base';
import type { AppState } from './types';

export type Tab = 'screens' | 'timetables' | 'sources' | 'schedules' | 'settings';

export interface Jump {
  tab: Tab;
  /** the screen, source or timetable to point at */
  id?: string;
  open?: 'change' | 'show' | 'add';
  /** which part of Settings */
  section?: string;
}

const PAGES = new Map<string | null, Tab>([
  ['screens', 'screens'], ['timetables', 'timetables'], ['media', 'sources'], ['schedule', 'schedules'], ['settings', 'settings'],
]);

export function readJump(search: string, pathname = '/'): Jump {
  const q = new URLSearchParams(search);
  const asks = <T extends NonNullable<Jump['open']>>(what: T): T | undefined => ((q.get('open') ?? q.get('action')) === what ? what : undefined);
  const [page, part] = pathname.slice(BASE.length).split('/').filter(Boolean);
  const named = page && PAGES.get(page);
  if (named && !['screen', 'source', 'timetable', 'page'].some((k) => q.has(k))) {
    q.set('page', page);
    const key = named === 'screens' ? 'screen' : named === 'sources' ? 'source' : named === 'timetables' ? 'timetable' : named === 'settings' ? 'section' : '';
    if (part && key) q.set(key, part);
  }
  const screen = q.get('screen');
  if (screen) return { tab: 'screens', id: screen, open: asks('change') };
  const source = q.get('source');
  if (source) return { tab: 'sources', id: source, open: asks('show') };
  const timetable = q.get('timetable');
  if (timetable) return { tab: 'timetables', id: timetable };
  const tab = PAGES.get(q.get('page')) ?? 'screens';
  if (tab === 'sources') return { tab, open: asks('add') };
  return tab === 'settings' ? { tab, section: q.get('section') ?? undefined } : { tab };
}

/** The address of a place, without the word that opens a dialog there. */
export function addressOf({ tab, id, section }: Jump): string {
  const one = { screens: 'screen', timetables: 'timetable', sources: 'source' } as Partial<Record<Tab, string>>;
  if (id && one[tab]) return `/?${one[tab]}=${encodeURIComponent(id)}`;
  const page = [...PAGES].find(([, t]) => t === tab)![0];
  return `/?page=${page}${section ? `&section=${encodeURIComponent(section)}` : ''}`;
}

/** Any address of this panel, written that one way, so two for the same place are the same. */
export function plainAddress(path: string): string {
  const url = new URL(path, location.origin);
  const edit = url.searchParams.get('edit');
  return edit ? `/?edit=${encodeURIComponent(edit)}` : addressOf(readJump(url.search, url.pathname));
}

/** What to say when a link names something that has been removed, or '' when it is there. */
export function jumpNotice({ tab, id }: Jump, state: AppState): string {
  if (!id) return '';
  const [list, word] =
    tab === 'sources' ? [state.sources, 'source'] : tab === 'timetables' ? [state.timetables, 'timetable'] : [state.tvs, 'screen'];
  return list.some((x) => x.id === id) ? '' : `That ${word} isn’t here any more.`;
}

/** Take a one-time word out of the address once it has been acted on, so a refresh does not repeat it. */
export function forgetParam(key: 'open' | 'action' | 'new'): void {
  const url = new URL(location.href);
  if (!url.searchParams.has(key)) return;
  url.searchParams.delete(key);
  history.replaceState(null, '', url.pathname + url.search + url.hash);
}
