// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAppState } from './state';
import { api } from './api';
import { dashboardUrl, withBase } from './base';
import { usePrefs, prefsStore, resolveTheme, useOmosAppearanceSync, useReadableTheme } from './prefs';
import {
  ToastProvider,
  MasjidMark,
  IconScreen,
  IconClock,
  IconCamera,
  IconCalendar,
  IconCog,
  IconMoon,
  IconSun,
  IconPower,
  IconUser,
  IconSparkle,
  IconHome,
  Spinner,
} from './ui';
import { WhatsNewModal } from './whatsnew';

declare const __APP_VERSION__: string;
import type { AppState } from './types';
import { CapabilitiesProvider, useCaps } from './capabilities';
import { ManagedScreen } from './routes/ManagedScreen';
import { Screens } from './routes/Screens';
import { Timetables, TimetableEditor } from './routes/Timetables';
import { Sources } from './routes/Sources';
import { Schedules } from './routes/Schedules';
import { SettingsPage } from './routes/Settings';
import { forgetParam, jumpNotice, readJump, type Jump, type Tab } from './jump';

const TABS: { id: Tab; label: string; Icon: (p: { size?: number }) => JSX.Element }[] = [
  { id: 'screens', label: 'Screens', Icon: IconScreen },
  { id: 'timetables', label: 'Timetables', Icon: IconClock },
  { id: 'sources', label: 'Media', Icon: IconCamera },
  { id: 'schedules', label: 'Schedule', Icon: IconCalendar },
  { id: 'settings', label: 'Settings', Icon: IconCog },
];

/**
 * Which kind of screen is this panel being served by?
 *
 * Only ever shown on a Raspberry Pi serving its own panel. A Display server's panel has no pill,
 * because a server is not a screen and there is nothing to disambiguate — adding one there would
 * be a difference nobody asked for.
 *
 * In the HEADER and never on the television. The picture on the wall is congregation-facing and
 * has no business carrying a word about how the masjid runs its screens.
 */
function HostPill() {
  const caps = useCaps();
  if (caps.host !== 'pi') return null;
  return !caps.editable ? (
    <span className="pill" title="A Display server manages this screen: its timetable and settings live there, not here.">
      Managed
    </span>
  ) : (
    <span className="pill" title="This screen runs on its own: its timetable and settings live here, not on a Display server.">
      Standalone
    </span>
  );
}

export function App() {
  return (
    <ToastProvider>
      <Root />
    </ToastProvider>
  );
}

/** Full-page timetable editor, opened in its own browser tab via `?edit=<id>`. */
function EditorPage({ id, state, refetch }: { id: string; state: AppState; refetch: () => Promise<void> }) {
  const tt = state.timetables.find((t) => t.id === id) ?? null;
  const close = () => {
    window.close();
    window.location.href = window.location.pathname; // fallback if the tab can't self-close
  };
  return (
    <>
      <Scene />
      {tt ? (
        <TimetableEditor state={state} tt={tt} fullPage onClose={close} onSaved={refetch} />
      ) : (
        <div className="editor-page">
          <div className="editor-bar glass-raised">
            <b className="editor-title">Timetable not found</b>
            <span className="spacer" />
            <button className="btn btn--primary" onClick={close}>Close</button>
          </div>
        </div>
      )}
    </>
  );
}

function Root() {
  const { state, authed, hasPassword, ssoEnabled, ssoReachable, omosBase, caps, setupCodeRequired, passwordSignIn, loading, refetch, onAuthed } = useAppState();
  // Here, not in Shell, so the sign-in page already looks like the dashboard it was opened from.
  useOmosAppearanceSync(loading || ssoEnabled);
  // Read once, before sign-in, and used after it. Choosing a tab by hand replaces it.
  const [jump, setJump] = useState<Jump>(() => readJump(window.location.search));
  const editId = new URLSearchParams(window.location.search).get('edit');

  // On-scene text (brand, clock, page heading) follows whatever is actually behind it.
  //
  // With a preset wallpaper that is the theme's own gradient — dark in dark mode, light in
  // light mode — and tokens.css handles it off [data-theme]. A custom wallpaper PHOTO
  // replaces the gradient entirely, so its measured luminance decides instead, and it has to
  // override the theme in BOTH directions: a dark photo in light mode needs light text.
  //
  // Hence three states, not two. `data-scene` is set only when a photo is in use — absent
  // means "no photo", which is what lets the theme rules apply. Setting it to "dark"
  // unconditionally would freeze on-scene text light in light mode.
  const prefs = usePrefs();
  const wallpaperImage = prefs.wallpaperImage.trim();
  const sceneTone = useReadableTheme(wallpaperImage || undefined, 'dark');
  useEffect(() => {
    const html = document.documentElement;
    if (wallpaperImage) html.setAttribute('data-scene', sceneTone);
    else html.removeAttribute('data-scene');
  }, [sceneTone, wallpaperImage]);

  /**
   * A screen a Display server manages: one read-only status page, and no sign-in.
   *
   * Checked before `authed` because there is nothing here to sign in to — a Pi installed from a
   * server never had a local password. The host answers /api/session with authed: true for the
   * same reason: sending the app to a login screen with no password behind it would lock an admin
   * out of the one page that exists for the day the server stops answering.
   *
   * It renders inside the provider and inside Shell's header, so the Managed pill shows.
   */
  if (!caps.editable) {
    return (
      <CapabilitiesProvider value={caps}>
        <ManagedShell />
      </CapabilitiesProvider>
    );
  }

  if (authed) {
    if (!state) return <Splash />;
    // Everything behind the sign-in reads the host's capabilities from here. The sign-in and
    // first-run screens do not need them yet; a Pi's first run will, in phase 2.
    const inner = editId ? (
      <EditorPage id={editId} state={state} refetch={refetch} />
    ) : (
      <Shell state={state} refetch={refetch} jump={jump} setTab={(tab) => setJump({ tab })} />
    );
    return <CapabilitiesProvider value={caps}>{inner}</CapabilitiesProvider>;
  }
  if (loading) return <Splash />;
  // Not signed in. Standalone first run → create a password — never from outside the masjid or
  // under OpenMasjidOS, where the server refuses one and the dashboard is the way in.
  if (passwordSignIn && !hasPassword && !ssoEnabled) {
    return <Setup onDone={onAuthed} needsCode={setupCodeRequired} />;
  }
  return (
    <Login
      onDone={onAuthed}
      ssoEnabled={ssoEnabled}
      ssoReachable={ssoReachable}
      omosBase={omosBase}
      hasPassword={hasPassword}
      passwordSignIn={passwordSignIn}
    />
  );
}

function Scene() {
  const prefs = usePrefs();
  const v = prefs.wallpaperImage.trim();
  // Accept http(s) and data:image URLs; reject only characters that could break out
  // of url("…") (quotes, backslash, whitespace) — this is the whole backdrop.
  const safe = /^(https?:\/\/|data:image\/)/i.test(v) && !/["\\\s]/.test(v) ? v : '';
  if (safe) {
    // A standalone layer with NO preset gradient/aurora/pattern behind it, so a
    // custom wallpaper fully replaces the built-in one (never overlaid on top).
    return <div className="scene-img" aria-hidden="true" style={{ backgroundImage: `url("${safe}")` }} />;
  }
  return <div className="scene" aria-hidden="true" />;
}

function Splash() {
  return (
    <div className="auth-wrap">
      <Scene />
      <div className="row" style={{ gap: '0.75rem', color: 'var(--color-primary)' }}>
        <Spinner /> <span className="muted">Loading…</span>
      </div>
    </div>
  );
}

function Dock({ tab, setTab }: { tab: Tab; setTab: (t: Tab) => void }) {
  return (
    <div className="dock-wrap">
      <nav className="dock glass-raised" aria-label="Sections">
        {TABS.map(({ id, label, Icon }) => (
          <button
            key={id}
            className={`nav-item${tab === id ? ' is-active' : ''}`}
            onClick={() => setTab(id)}
            aria-current={tab === id ? 'page' : undefined}
          >
            <Icon size={20} />
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}

/** Live wall clock for the top-left of the dashboard (time + date), like the
 *  OpenMasjidOS / OpenMasjidDonations header clock. */
function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const iv = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(iv);
  }, []);
  const time = now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const date = now.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  return (
    <div className="topclock" aria-label={`${time}, ${date}`}>
      <span className="topclock-time">{time}</span>
      <span className="topclock-date">{date}</span>
    </div>
  );
}

/** Top-right account menu — theme, settings, version and sign-out (like the
 *  OpenMasjidOS dashboard's profile button). */
function ProfileMenu({
  dark,
  onToggleTheme,
  onSettings,
  onWhatsNew,
  onLogout,
  dashboard,
}: {
  dark: boolean;
  onToggleTheme: () => void;
  onSettings: () => void;
  onWhatsNew: () => void;
  onLogout?: () => void;
  /** the OpenMasjidOS dashboard, '' without one */
  dashboard: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="profile" ref={ref}>
      <button
        className="profile-btn"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Account menu"
      >
        <IconUser size={18} />
      </button>
      {open && (
        <div className="profile-menu glass-raised" role="menu">
          <button className="menu-item" role="menuitem" onClick={onToggleTheme}>
            {dark ? <IconSun size={17} /> : <IconMoon size={17} />}
            <span>{dark ? 'Light mode' : 'Dark mode'}</span>
          </button>
          <button className="menu-item" role="menuitem" onClick={() => { onWhatsNew(); setOpen(false); }}>
            <IconSparkle size={17} />
            <span>What’s new</span>
          </button>
          <button className="menu-item" role="menuitem" onClick={() => { onSettings(); setOpen(false); }}>
            <IconCog size={17} />
            <span>Settings</span>
          </button>
          {dashboard && (
            <a className="menu-item" role="menuitem" href={dashboard}>
              <IconHome size={17} />
              <span>OpenMasjidOS dashboard</span>
            </a>
          )}
          {onLogout && (
            <button className="menu-item" role="menuitem" onClick={onLogout}>
              <IconPower size={17} />
              <span>Sign out</span>
            </button>
          )}
          <div className="menu-sep" aria-hidden="true" />
          <div className="menu-version">
            OpenMasjid Display v{__APP_VERSION__}
            {' · '}
            {/* AGPL-3.0 §13: offer the running version's source to every operator. A
                dev build's version (X.Y.Z-dev.N) is NOT a git tag — only releases are
                tagged — so point those at the dev branch, which is where that build was
                made. Linking tree/v0.67.0-dev.1 would just 404. */}
            <a
              href={`https://github.com/OpenMasjid-Solutions/OpenMasjidDisplay/tree/${
                __APP_VERSION__.includes('-dev.') ? 'dev' : `v${__APP_VERSION__}`
              }`}
              target="_blank"
              rel="noreferrer"
              className="menu-source-link"
            >
              Source code (AGPL-3.0)
            </a>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * The frame around a managed screen's status page.
 *
 * Shell's chrome without Shell: the same brand, the same Managed pill, the same clock — and no
 * Dock, because there is nothing to navigate to, and no profile menu, because there is nothing
 * to sign out of and no settings on this machine to open. A disabled tab bar would be four
 * promises this host cannot keep.
 */
function ManagedShell() {
  return (
    <div className="shell">
      <Scene />
      <header className="topbar">
        <a className="brand" href={withBase('/')} aria-label="OpenMasjid Display — home">
          <MasjidMark size={22} />
          <b>OpenMasjid&nbsp;Display</b>
        </a>
        <HostPill />
        <div className="spacer" />
        <Clock />
      </header>
      <main className="main">
        <ManagedScreen />
      </main>
    </div>
  );
}

function Shell({
  state,
  refetch,
  jump,
  setTab,
}: {
  state: AppState;
  refetch: () => Promise<void>;
  jump: Jump;
  setTab: (t: Tab) => void;
}) {
  const prefs = usePrefs();
  // Held here, not inside ProfileMenu: the menu is a positioned, backdrop-filtered box, and
  // a `position: fixed` scrim rendered inside it would resolve against the menu instead of
  // the viewport — covering a corner of the page rather than the page.
  const [whatsNew, setWhatsNew] = useState(false);
  const { tab } = jump;
  // Only as the link is opened: a screen somebody removes afterwards is not news to them.
  const [notice] = useState(() => jumpNotice(jump, state));
  useEffect(() => {
    forgetParam('open');
    const card = document.querySelector<HTMLElement>('[data-jump]');
    card?.scrollIntoView?.({ block: 'center' });
    if (!jump.open) card?.focus({ preventScroll: true }); // a dialog keeps the focus it has taken
  }, []);
  const dark = resolveTheme(prefs.theme) === 'dark';
  // A manual toggle is an explicit choice → stop mirroring OpenMasjidOS.
  const toggleTheme = () => prefsStore.patch({ theme: dark ? 'light' : 'dark', followOmos: false });
  const logout = async () => {
    try {
      await api.logout();
    } finally {
      location.reload();
    }
  };

  return (
    <div className="shell">
      <Scene />
      <header className="topbar">
        <a className="brand" href={withBase('/')} aria-label="OpenMasjid Display — home">
          <MasjidMark size={22} />
          <b>OpenMasjid&nbsp;Display</b>
        </a>
        <HostPill />
        <div className="spacer" />
        <Clock />
        <ProfileMenu
          dark={dark}
          onToggleTheme={toggleTheme}
          onSettings={() => setTab('settings')}
          onWhatsNew={() => setWhatsNew(true)}
          onLogout={state.authRequired ? logout : undefined}
          dashboard={dashboardUrl(state.omosBase)}
        />
      </header>

      <main className="main">
        {state.saveFailed && (
          <p className="panel glass form-error" role="alert">
            Changes are not being saved — the disk may be full. What you change shows for now, but it will be lost if the app restarts.
          </p>
        )}
        {notice && jump.id && <p className="panel glass" role="status">{notice}</p>}
        {tab === 'screens' && <Screens state={state} refetch={refetch} jump={jump} />}
        {tab === 'timetables' && <Timetables state={state} refetch={refetch} jump={jump} />}
        {tab === 'sources' && <Sources state={state} refetch={refetch} jump={jump} />}
        {tab === 'schedules' && <Schedules state={state} refetch={refetch} />}
        {tab === 'settings' && <SettingsPage state={state} refetch={refetch} startAt={jump.section} />}
      </main>

      <Dock tab={tab} setTab={setTab} />

      {whatsNew && <WhatsNewModal onClose={() => setWhatsNew(false)} />}
    </div>
  );
}

/** Exported for its test (login.test.ts); the app reaches it only through Root. */
export function Login({
  onDone,
  ssoEnabled,
  ssoReachable,
  omosBase = '',
  hasPassword,
  passwordSignIn,
}: {
  onDone: () => void;
  ssoEnabled: boolean;
  ssoReachable: boolean;
  omosBase?: string;
  hasPassword: boolean;
  passwordSignIn: boolean;
}) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const dashboard = dashboardUrl(omosBase);

  // Under OpenMasjidOS with no local password there's nothing to type: open the app from the
  // dashboard (which carries the platform session). If the platform is unreachable, say so. A
  // first password is never offered here, because during an outage anybody on the network could
  // be the one choosing it — the server refuses it too.
  // From outside the masjid, whatever else is true: the server refuses a password there, so
  // OpenMasjidOS is the only way in and a password box would be a dead end.
  if (!passwordSignIn || (ssoEnabled && !hasPassword)) {
    const unreachable = !ssoReachable;
    return (
      <div className="auth-wrap">
        <Scene />
        <div className="auth-card glass-raised">
          <div className="auth-logo"><MasjidMark size={44} /></div>
          <h1 className="page-title" style={{ textAlign: 'center' }}>OpenMasjid Display</h1>
          {unreachable ? (
            <p className="page-sub" style={{ textAlign: 'center', marginBottom: '1.25rem' }}>
              Can’t reach OpenMasjidOS right now, so nobody can be signed in. It may be starting
              up — try again in a minute. Your screens keep running in the meantime.
            </p>
          ) : (
            <p className="page-sub" style={{ textAlign: 'center', marginBottom: '1.25rem' }}>
              This panel uses your OpenMasjidOS sign-in. Open it from your OpenMasjidOS
              dashboard to continue.
            </p>
          )}
          {dashboard && !unreachable && (
            <a className="btn btn--primary btn--block" href={dashboard} style={{ marginBlockEnd: '0.6rem' }}>Open OpenMasjidOS</a>
          )}
          <button className={`btn btn--block${dashboard && !unreachable ? '' : ' btn--primary'}`} onClick={onDone}>
            {unreachable ? 'Try again' : 'I’ve signed in — continue'}
          </button>
        </div>
      </div>
    );
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.login(password);
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign in.');
      setBusy(false);
    }
  };

  return (
    <div className="auth-wrap">
      <Scene />
      <form className="auth-card glass-raised" onSubmit={submit}>
        <div className="auth-logo"><MasjidMark size={44} /></div>
        <h1 className="page-title" style={{ textAlign: 'center' }}>OpenMasjid Display</h1>
        <p className="page-sub" style={{ textAlign: 'center', marginBottom: '1.25rem' }}>
          Enter the control-panel password to continue.
        </p>
        <input
          className="input"
          type="password"
          autoFocus
          placeholder="Password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {error && <div className="form-error">{error}</div>}
        <button className="btn btn--primary btn--block" style={{ marginTop: '0.8rem' }} disabled={busy}>
          {busy ? <Spinner /> : 'Sign in'}
        </button>
        {ssoEnabled && (
          <p className="hint" style={{ textAlign: 'center', marginBlockStart: '0.8rem' }}>
            Tip: open this app from your {dashboard ? <a className="text-link" href={dashboard}>OpenMasjidOS dashboard</a> : 'OpenMasjidOS dashboard'} to sign in automatically.
          </p>
        )}
      </form>
    </div>
  );
}

/**
 * First run.
 *
 * `needsCode` is the one thing that differs between the two hosts, and it is the brief's own
 * flow: a Raspberry Pi running on its own shows a code on its television, and whoever can read
 * it is standing in the masjid. A server has no such code and never asks for one, so the field
 * is absent there rather than shown empty.
 */
function Setup({ onDone, needsCode = false }: { onDone: () => void; needsCode?: boolean }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    // Eight, matching what the server will accept. It said four, so a seven-character password
    // passed here and came back as a server error instead of being caught in the form.
    if (password.length < 8) {
      setError('Please use at least 8 characters.');
      return;
    }
    if (password !== confirm) {
      setError('The two passwords don’t match.');
      return;
    }
    if (needsCode && code.replace(/\D+/g, '').length !== 8) {
      setError('Enter the 8-digit code shown on the screen.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api.setup(password, needsCode ? code : undefined);
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not finish setup.');
      setBusy(false);
    }
  };

  return (
    <div className="auth-wrap">
      <Scene />
      <form className="auth-card glass-raised" onSubmit={submit}>
        <div className="auth-logo"><MasjidMark size={44} /></div>
        <h1 className="page-title" style={{ textAlign: 'center' }}>Welcome</h1>
        <p className="page-sub" style={{ textAlign: 'center', marginBottom: '1.25rem' }}>
          {needsCode
            ? 'Enter the code shown on this screen\u2019s television, then choose a password.'
            : "Create a password for your control panel. You'll set everything else up inside."}
        </p>
        {needsCode && (
          <input
            className="input"
            inputMode="numeric"
            autoFocus
            autoComplete="one-time-code"
            placeholder="Code from the television"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            style={{ marginBlockEnd: '0.6rem' }}
          />
        )}
        <input
          className="input"
          type="password"
          autoFocus={!needsCode}
          placeholder="Choose a password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          style={{ marginBottom: '0.6rem' }}
        />
        <input
          className="input"
          type="password"
          placeholder="Confirm password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
        />
        {error && <div className="form-error">{error}</div>}
        <button className="btn btn--primary btn--block" style={{ marginTop: '0.8rem' }} disabled={busy}>
          {busy ? <Spinner /> : 'Create & continue'}
        </button>
      </form>
    </div>
  );
}
