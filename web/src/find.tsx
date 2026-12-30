// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/** The search in the top bar: this panel's pages, screens, timetables and media, and under OpenMasjidOS its
 *  apps, pages and settings too. The look is the dashboard's own (its shell/Search.tsx and search.css). */
import { useEffect, useId, useRef, useState, type KeyboardEvent as KeyPress, type ReactNode } from 'react';
import { dashboardPage } from './base';
import { useCaps } from './capabilities';
import type { Jump } from './jump';
import { opensSearch, search, type Findable } from './search';
import { AppIcon, PAGES } from './shell';
import type { AppState, PlatformShell } from './types';
import { IconCamera, IconClock, IconCog, IconHome, IconScreen, IconSearch, IconX, Modal } from './ui';

/** The dashboard's pages and parts of its Settings, by the addresses it promises to keep. */
const OS_PAGES: [name: string, path: string][] = [
  ['Home', '/'], ['Topology', '/topology'], ['Devices', '/devices'], ['Apps', '/apps'], ['App Store', '/store'],
  ['Alerts', '/alerts'], ['Files', '/files'], ['Settings', '/settings'],
];
const OS_SETTINGS: [name: string, path: string][] = [
  ['Masjid profile', '/settings/profile'], ['Appearance', '/settings/appearance'], ['Payments', '/settings/payments'],
  ['Messaging', '/settings/messaging'], ['Remote access', '/settings/remote'],
];
const KIND = { rtsp: 'TV player', web: 'Web browser', pi: 'Raspberry Pi' };

interface Found extends Findable {
  icon: ReactNode;
  about?: string;
  /** A place in this panel, or an address in OpenMasjidOS. */
  to: Jump | string;
}

/** The button in the bar, and the keys. */
export function Search({ state, shell, self, onGo }: { state: AppState; shell: PlatformShell | null; self: string; onGo: (to: Jump) => void }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof Element && !!e.target.closest('textarea, select, [contenteditable], input:not([type=checkbox], [type=radio])');
      if (e.defaultPrevented || !opensSearch(e, typing)) return;
      // The same keys again put it away. Over any other dialog they do nothing.
      if (!open && document.querySelector('[role=dialog]')) return;
      e.preventDefault();
      setOpen(!open);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  return (
    <>
      <button type="button" className="c-roundbtn c-find__open" aria-label="Search" title="Search (/ or Ctrl+K)" aria-haspopup="dialog" aria-keyshortcuts="/ Control+K Meta+K" onClick={() => setOpen(true)}>
        <IconSearch size={16} />
        <span>Search</span>
        <kbd>/</kbd>
      </button>
      {open && <Finder state={state} shell={shell} self={self} onClose={() => setOpen(false)} onGo={(to) => { setOpen(false); onGo(to); }} />}
    </>
  );
}

function Finder({ state, shell, self, onClose, onGo }: { state: AppState; shell: PlatformShell | null; self: string; onClose: () => void; onGo: (to: Jump) => void }) {
  const caps = useCaps();
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const listId = useId();
  const list = useRef<HTMLDivElement>(null);
  const os = (path: string) => dashboardPage(state.omosBase, path);

  const parts: [name: string, section: string, inside: string][] = [
    ['Appearance', 'appearance', 'theme dark light style colorful plain'], ['Volunteers', 'volunteers', 'PIN phone'],
    ...(caps.notifications || caps.whatsapp ? [['Notifications', 'notifications', 'alerts WhatsApp Iqamah'] as [string, string, string]] : []),
    ['Advanced', 'advanced', 'picture quality time zone'],
  ];
  // Never a source's address: a camera's has its password in it.
  const sections = search<Found>(query, [
    { title: 'Screens', items: state.tvs.map((t) => ({ icon: <IconScreen size={20} />, names: [t.name], also: [t.room, 'screens', KIND[t.kind ?? 'rtsp']], about: [KIND[t.kind ?? 'rtsp'], t.room].filter(Boolean).join(' · '), to: { tab: 'screens', id: t.id } })) },
    { title: 'Timetables', items: state.timetables.map((t) => ({ icon: <IconClock size={20} />, names: [t.name], also: [t.masjidName, 'timetables'], about: t.masjidName, to: { tab: 'timetables', id: t.id } })) },
    { title: 'Media', items: state.sources.map((s) => ({ icon: <IconCamera size={20} />, names: [s.name], also: ['media', s.type], about: s.type === 'hdmi' ? 'HDMI' : 'Camera', to: { tab: 'sources', id: s.id } })) },
    { title: 'Pages', items: [
      ...PAGES.map(({ id, label, Icon }): Found => ({ icon: <Icon size={20} />, names: [label], also: ['Display'], to: { tab: id } })),
      ...parts.map(([name, section, inside]): Found => ({ icon: <IconCog size={20} />, names: [name], also: ['Settings', inside], about: 'Settings', to: { tab: 'settings', section } })),
    ] },
    ...(os('/') ? [
      { title: 'Apps', items: (shell?.apps ?? []).filter((a) => a.id !== self).map((a) => ({ icon: <AppIcon id={a.id} />, names: [a.name], also: ['apps'], about: a.running ? '' : 'Off', to: os(`/open/${encodeURIComponent(a.id)}`) })) },
      { title: 'OpenMasjidOS', items: [
        ...OS_PAGES.map(([name, path]) => ({ icon: <IconHome size={20} />, names: [name], also: ['OpenMasjidOS'], to: os(path) })),
        ...OS_SETTINGS.map(([name, path]) => ({ icon: <IconCog size={20} />, names: [name], also: ['OpenMasjidOS settings'], about: 'Settings', to: os(path) })),
      ] },
    ] : []),
  ]);
  const all = os(`/?search=1&q=${encodeURIComponent(query.trim())}`);
  const count = sections.reduce((n, s) => n + s.items.length, 0);
  const total = count + (all ? 1 : 0);

  useEffect(() => {
    list.current?.querySelector('[aria-selected=true]')?.scrollIntoView?.({ block: 'nearest' });
  }, [at, query]);

  const onKeyDown = (e: KeyPress) => {
    if (!total || e.nativeEvent.isComposing || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
    const to = new Map([['ArrowDown', (at + 1) % total], ['ArrowUp', (at + total - 1) % total], ['Home', 0], ['End', total - 1], ['Enter', at]]).get(e.key);
    if (to === undefined) return;
    e.preventDefault();
    if (e.key === 'Enter') list.current?.querySelector<HTMLElement>('[aria-selected=true]')?.click();
    else setAt(to);
  };

  let drawn = 0;
  const option = (key: string, to: Jump | string, inside: ReactNode) => {
    const i = drawn++;
    const same = { id: `${listId}-${i}`, role: 'option', 'aria-selected': i === at, className: 'c-find__option' };
    // A link leaves in this tab, as every link between OpenMasjid apps does.
    return typeof to === 'string' ? <a key={key} {...same} href={to} tabIndex={-1}>{inside}</a> : <div key={key} {...same} onClick={() => onGo(to)}>{inside}</div>;
  };

  const bar = (
    <div className="c-find__bar">
      <IconSearch size={16} />
      <input
        type="text" role="combobox" autoFocus aria-label="Search" aria-autocomplete="list" aria-expanded={total > 0}
        aria-controls={total > 0 ? listId : undefined} aria-activedescendant={total > 0 ? `${listId}-${at}` : undefined}
        placeholder={all ? 'Search screens, timetables, apps and settings' : 'Search screens, timetables and settings'}
        autoComplete="off" autoCapitalize="none" spellCheck={false} enterKeyHint="go"
        value={query} onChange={(e) => { setQuery(e.target.value); setAt(0); }} onKeyDown={onKeyDown}
      />
      <button type="button" className="icon-btn" aria-label="Close" title="Close" onClick={onClose}><IconX size={16} /></button>
    </div>
  );
  return (
    <Modal open onClose={onClose} title="Search" bar={bar}>
      {total > 0 && (
        // A press must not take the focus from the box: a phone's keyboard would fold away under the finger.
        <div ref={list} id={listId} role="listbox" aria-label="Results" className="c-find__list" onMouseDown={(e) => e.preventDefault()}>
          {sections.map(({ title, items }) => (
            <div key={title} role="group" aria-label={title}>
              <div className="c-find__title" aria-hidden="true">{title}</div>
              {items.map(({ icon, names, about, to }) => option(typeof to === 'string' ? to : `${to.tab} ${to.id ?? to.section}`, to, (
                <>{icon}<span><bdi>{names[0]}</bdi>{about && <small><bdi>{about}</bdi></small>}</span></>
              )))}
            </div>
          ))}
          {all && option('all', all, <><IconSearch size={20} /><span>Search all devices &amp; settings in OpenMasjidOS</span></>)}
        </div>
      )}
      <p role="status" className={query.trim() && !count ? 'c-find__note' : 'visually-hidden'}>
        {query.trim() && (count ? `${count} found` : 'Nothing here is called that.')}
      </p>
    </Modal>
  );
}
