// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/**
 * Links from the OpenMasjidOS dashboard to one place in this panel: `/?screen=<id>`,
 * `/?source=<id>&open=show`, `/?page=settings&section=advanced` and so on. The list other apps rely
 * on is docs/USING_THE_FABRIC.md §11.
 *
 * A link only opens a page, points at a card or opens a dialog. It never changes anything: whoever
 * wrote the link is not the person looking at the panel. `?source=` never opens the edit form either,
 * because that form shows the camera's password.
 */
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

export function readJump(search: string): Jump {
  const q = new URLSearchParams(search);
  const asks = <T extends NonNullable<Jump['open']>>(what: T): T | undefined => (q.get('open') === what ? what : undefined);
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

/** What to say when a link names something that has been removed, or '' when it is there. */
export function jumpNotice({ tab, id }: Jump, state: AppState): string {
  if (!id) return '';
  const [list, word] =
    tab === 'sources' ? [state.sources, 'source'] : tab === 'timetables' ? [state.timetables, 'timetable'] : [state.tvs, 'screen'];
  return list.some((x) => x.id === id) ? '' : `That ${word} isn’t here any more.`;
}

/** Take a one-time word out of the address once it has been acted on, so a refresh does not repeat it. */
export function forgetParam(key: 'open' | 'new'): void {
  const url = new URL(location.href);
  if (!url.searchParams.has(key)) return;
  url.searchParams.delete(key);
  history.replaceState(null, '', url.pathname + url.search + url.hash);
}
