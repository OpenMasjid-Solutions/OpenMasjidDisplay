// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/** The frame around every page: OpenMasjidOS's top bar and the rail of pages beside it. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from './api';
import { dashboardPage, dashboardUrl, withBase } from './base';
import { useCaps } from './capabilities';
import { whileVisible } from './embed';
import { Search } from './find';
import type { Jump, Tab } from './jump';
import { adoptShell, prefsStore, resolveTheme, usePrefs } from './prefs';
import type { AppState, PlatformShell } from './types';
import {
  IconCalendar, IconCamera, IconClock, IconCog, IconHome, IconMoon, IconPower, IconScreen, IconSparkle, IconSun, IconUser,
  MasjidMark, useTopOverlay,
} from './ui';

declare const __APP_VERSION__: string;

export const PAGES: { id: Tab; label: string; Icon: (p: { size?: number }) => JSX.Element }[] = [
  { id: 'screens', label: 'Screens', Icon: IconScreen },
  { id: 'timetables', label: 'Timetables', Icon: IconClock },
  { id: 'sources', label: 'Media', Icon: IconCamera },
  { id: 'schedules', label: 'Schedule', Icon: IconCalendar },
  { id: 'settings', label: 'Settings', Icon: IconCog },
];

export function Rail({ tab, setTab }: { tab: Tab; setTab: (t: Tab) => void }) {
  return (
    <nav className="c-rail" aria-label="Pages">
      {PAGES.flatMap(({ id, label, Icon }) => [
        id === 'settings' && <hr key="rule" />,
        <button key={id} type="button" className="c-rail__item" aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>
          <Icon size={20} />
          <span className="c-rail__label">{label}</span>
        </button>,
      ])}
    </nav>
  );
}

/* ── App symbols: OpenMasjidOS's own (packages/ui/src/components/AppIcon.tsx) ─── */
const chat = <path d="M10 2.25a7.75 7.75 0 1 1-3.6 14.6L2.25 17.75l.9-4.15A7.75 7.75 0 0 1 10 2.25z" />;
const SYMBOLS = new Map<string, ReactNode>([
  ['display', (
    <>
      <rect x="1.25" y="1.75" width="17.5" height="13.5" rx="1.75" />
      <path d="M6 18.25h8" />
      <path fill="currentColor" stroke="none" fillRule="evenodd" d="M5 8.5a5 5 0 1 0 10 0a5 5 0 1 0-10 0zM9 5v5h4V9h-3V5z" />
    </>
  )],
  ['donations', (
    <>
      <rect x="1.25" y="3.25" width="17.5" height="13.5" rx="1.75" />
      <path fill="currentColor" stroke="none" d="M1 6h18v3H1zM4 12h5v2H4z" />
    </>
  )],
  ['companion', (
    <>
      <path d="M12.25 5V3a1.75 1.75 0 0 0-1.75-1.75H4A1.75 1.75 0 0 0 2.25 3v14A1.75 1.75 0 0 0 4 18.75h3" />
      <path fill="currentColor" stroke="none" fillRule="evenodd" d="M5 3h4v1H5zM7 13a6 6 0 1 0 12 0a6 6 0 1 0-12 0zM12 9v5h4v-1h-3V9z" />
    </>
  )],
  ['kiosk', (
    <>
      <rect x="1.25" y="5.25" width="9.5" height="13.5" rx="1.5" />
      <path fill="currentColor" stroke="none" d="M3 7h6v4H3zM3 12h2v2H3zM7 12h2v2H7zM3 15h2v2H3zM7 15h2v2H7z" />
      <path strokeWidth="2" d="M13.5 5.5a5 5 0 0 1 0 4.5M16.5 2.5a10.5 10.5 0 0 1 0 10.5" />
    </>
  )],
  ['students', (
    <>
      <path d="M10 5.5C8.5 3.75 6.5 3.25 1.25 3.25v12.5c5.25 0 7.25.5 8.75 2c1.5-1.5 3.5-2 8.75-2V3.25C13.5 3.25 11.5 3.75 10 5.5z" />
      <path strokeWidth="2" d="M10 6v11" />
      <path strokeWidth="1" d="M4 7.5h3M4 10.5h3M13 7.5h3M13 10.5h3" />
    </>
  )],
  ['whatsapp', chat],
  ['openwa', chat],
]);
const box = <path d="M10 1.75l7.25 4.1v8.3L10 18.25l-7.25-4.1v-8.3zM2.75 5.85L10 10l7.25-4.15M10 10v8.25" />;

/** A copy the masjid added itself counts too: `custom-openmasjid-kiosk-2` is a kiosk. Anything else is a box. */
export function AppIcon({ id, size = 20 }: { id: string; size?: number }) {
  const known = id.replace(/^(?:(?:custom|community)-)?openmasjid-/, '').replace(/-\d+$/, '');
  return (
    <svg
      width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.5}
      strokeLinecap="round" strokeLinejoin="round" style={{ flex: 'none', color: `var(--app-${known}, currentColor)` }} aria-hidden="true"
    >
      {SYMBOLS.get(known) ?? box}
    </svg>
  );
}

/**
 * Which kind of screen is this panel being served by?
 *
 * Only ever shown on a Raspberry Pi serving its own panel: a server is not a screen, so there is
 * nothing to tell apart. In the header and never on the television, whose picture is the
 * congregation's and has no business carrying a word about how the masjid runs its screens.
 */
function HostPill() {
  const caps = useCaps();
  if (caps.host !== 'pi') return null;
  return caps.editable ? (
    <span className="pill" title="This screen runs on its own: its timetable and settings live here, not on a Display server.">Standalone</span>
  ) : (
    <span className="pill" title="A Display server manages this screen: its timetable and settings live there, not here.">Managed</span>
  );
}

/** As the dashboard's own clock writes it (components/Clock.tsx). */
export function clockText(now: Date, hour24: boolean, timezone: string): { time: string; date: string } {
  const write = (timeZone?: string) => ({
    time: now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', hour12: !hour24, timeZone }),
    date: now.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone }),
  });
  try {
    return write(timezone || undefined);
  } catch {
    return write(); // a zone this browser does not know
  }
}

function Clock() {
  const { show, hour24, timezone } = usePrefs().clock;
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!show) return;
    return whileVisible(() => setNow(new Date()), 1000);
  }, [show]);
  if (!show) return null;
  const { time, date } = clockText(now, hour24, timezone);
  return (
    <div className="c-clock">
      <span className="c-clock__time">{time}</span>
      <span className="c-clock__date">{date}</span>
    </div>
  );
}

/** The dashboard's own apps and masjid name, kept fresh. Null until it answers, and from an OpenMasjidOS too old to. */
function usePlatformShell(omosBase: string) {
  const [got, setGot] = useState<{ shell: PlatformShell | null; self: string }>({ shell: null, self: 'display' });
  useEffect(() => {
    if (!omosBase) return;
    // A failed ask keeps the tabs there are.
    const ask = () => void api.shell().then((r) => {
      if (r.shell) adoptShell(r.shell);
      setGot({ shell: r.shell ?? null, self: r.self || 'display' });
    }, () => {});
    const stop = whileVisible(ask, 30_000);
    window.addEventListener('focus', ask);
    return () => {
      stop();
      window.removeEventListener('focus', ask);
    };
  }, [omosBase]);
  return got;
}

/** Every link here stays in this tab, as the dashboard's own do. A stopped app's /open/<id> page offers to start it. */
export function TopBar({ state, onGo, onWhatsNew }: { state: AppState | null; onGo?: (to: Jump) => void; onWhatsNew?: () => void }) {
  const omosBase = state?.omosBase ?? '';
  const home = dashboardUrl(omosBase);
  const { shell, self } = usePlatformShell(omosBase);
  const apps = shell?.apps ?? [];
  const tabs = apps.some((a) => a.id === self) ? apps : [...apps, { id: self, name: 'Display', running: true }];
  // Under OpenMasjidOS it is the dashboard's name for the masjid or nothing, so every app says the same.
  // "Our Masjid" is the name a timetable has before anybody gives it one.
  const named = state?.timetables[0]?.masjidName?.trim();
  const masjid = home ? shell?.masjidName : named === 'Our Masjid' ? '' : named;
  const links = tabs.map((a) => {
    const mine = a.id === self;
    // This page came from it, so this app is running whatever the last answer said.
    const on = mine || a.running;
    const name = mine ? 'Display' : on ? a.name : `${a.name} (off)`;
    return (
      <a key={a.id} className={`c-apptab${mine ? ' c-apptab--on' : ''}`} aria-current={mine ? 'page' : undefined} aria-label={name} title={name}
        href={mine ? withBase('/') : dashboardPage(omosBase, `/open/${encodeURIComponent(a.id)}`)}>
        <AppIcon id={mine ? 'display' : a.id} />
        <i className={`c-dot c-dot--${on ? 'ok' : 'off'}`} aria-hidden="true" />
      </a>
    );
  });
  // More apps than fit: start with this one in view.
  const strip = useRef<HTMLElement>(null);
  useEffect(() => {
    strip.current?.querySelector('[aria-current]')?.scrollIntoView?.({ inline: 'center', block: 'nearest' });
  }, [links.length]);

  return (
    <>
    <header className="c-topbar">
      <div className="c-topbar__start">
        <a className="c-brand c-brand--phone" href={withBase('/')}><AppIcon id="display" size={22} />Display</a>
        {home ? (
          <>
            <a className="c-brand" href={home}><MasjidMark size={22} />OpenMasjidOS</a>
            <a className="c-apptab c-apptab--home" href={home}><IconHome size={20} />Home</a>
            <nav className="c-apptabs" aria-label="Apps">{links}</nav>
          </>
        ) : (
          <a className="c-brand" href={withBase('/')}><AppIcon id="display" size={22} />OpenMasjid Display</a>
        )}
        <HostPill />
      </div>
      {masjid && <div className="c-masjid"><bdi>{masjid}</bdi></div>}
      <div className="c-tray">
        {state && onGo && <Search state={state} shell={shell} self={self} onGo={onGo} />}
        <Clock />
        {state && onGo && onWhatsNew && (
          <AccountMenu dashboard={home} signOut={state.authRequired} onSettings={() => onGo({ tab: 'settings' })} onWhatsNew={onWhatsNew} />
        )}
      </div>
    </header>
    {home && (
      <nav className="c-phone-apps" aria-label="Apps" ref={strip}>
        <a className="c-apptab" href={home} aria-label="Home" title="Home"><IconHome size={20} /></a>
        {links}
      </nav>
    )}
    </>
  );
}

/** AGPL-3.0 §13: offer the running version's source to every operator. A dev build's version
 *  (X.Y.Z-dev.N) is not a git tag, so those point at the branch it was made on. */
export function SourceCode() {
  return (
    <a
      className="text-link"
      href={`https://github.com/OpenMasjid-Solutions/OpenMasjidDisplay/tree/${__APP_VERSION__.includes('-dev.') ? 'dev' : `v${__APP_VERSION__}`}`}
      target="_blank"
      rel="noreferrer"
    >
      Source code (AGPL-3.0)
    </a>
  );
}

function AccountMenu({ dashboard, signOut, onSettings, onWhatsNew }: { dashboard: string; signOut?: boolean; onSettings: () => void; onWhatsNew: () => void }) {
  const dark = resolveTheme(usePrefs().theme) === 'dark';
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const isTop = useTopOverlay(open);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !isTop()) return;
      setOpen(false);
      ref.current?.querySelector('button')?.focus();
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, isTop]);

  const logout = async () => {
    try {
      await api.logout();
    } finally {
      location.reload();
    }
  };

  return (
    <div className="c-account" ref={ref}>
      <button type="button" className="c-roundbtn" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label="Account menu">
        <IconUser size={16} />
      </button>
      {open && (
        <div className="c-menu">
          {/* Choosing here is an explicit choice, so it stops following OpenMasjidOS. */}
          <button type="button" className="c-menu__item" onClick={() => prefsStore.patch({ theme: dark ? 'light' : 'dark', followOmos: false })}>
            {dark ? <IconSun size={16} /> : <IconMoon size={16} />} {dark ? 'Light mode' : 'Dark mode'}
          </button>
          <button type="button" className="c-menu__item" onClick={() => { onWhatsNew(); setOpen(false); }}><IconSparkle size={16} /> What’s new</button>
          <button type="button" className="c-menu__item" onClick={() => { onSettings(); setOpen(false); }}><IconCog size={16} /> Settings</button>
          {dashboard && <a className="c-menu__item" href={dashboard}><IconHome size={16} /> OpenMasjidOS dashboard</a>}
          <hr />
          {signOut && <button type="button" className="c-menu__item" onClick={() => void logout()}><IconPower size={16} /> Sign out</button>}
          <div className="c-menu__foot">
            OpenMasjid Display v{__APP_VERSION__}
            <br />
            <SourceCode />
          </div>
        </div>
      )}
    </div>
  );
}
