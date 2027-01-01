// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
import { useEffect, useState, type FormEvent } from 'react';
import { useAppState, type UseApp } from './state';
import { api } from './api';
import { dashboardUrl } from './base';
import { leaving, report, useFrame, visit } from './embed';
import { adoptLive, useOmosAppearanceSync } from './prefs';
import { Modal, ToastProvider, MasjidMark, Spinner } from './ui';
import { WhatsNewModal } from './whatsnew';
import { Rail, SourceCode, TopBar } from './shell';
import type { AppState } from './types';

declare const __APP_VERSION__: string;

import { CapabilitiesProvider } from './capabilities';
import { ManagedScreen } from './routes/ManagedScreen';
import { Screens } from './routes/Screens';
import { Timetables, TimetableEditor } from './routes/Timetables';
import { Sources } from './routes/Sources';
import { Schedules } from './routes/Schedules';
import { SettingsPage } from './routes/Settings';
import { addressOf, forgetParam, jumpNotice, readJump, type Jump } from './jump';

export function App() {
  return (
    <ToastProvider>
      <Root />
    </ToastProvider>
  );
}

/** Full-page timetable editor (`?edit=<id>`). Closing it goes back to that timetable in the list. */
function EditorPage({ id, state, refetch }: { id: string; state: AppState; refetch: () => Promise<void> }) {
  const tt = state.timetables.find((t) => t.id === id);
  const close = () => visit(tt ? `?timetable=${encodeURIComponent(id)}` : '?page=timetables');
  if (tt) return <TimetableEditor state={state} tt={tt} fullPage onClose={close} onSaved={refetch} />;
  return (
    <div className="editor-page">
      <div className="editor-bar">
        <b className="editor-title">Timetable not found</b>
        <span className="spacer" />
        <button className="btn btn--primary" onClick={close}>Close</button>
      </div>
    </div>
  );
}

/** The panel, and in the dashboard's own page the question a browser cannot ask from inside a frame. */
function Root() {
  const app = useAppState();
  const { framed, visits, asking } = useFrame(app.omosBase, adoptLive);
  return (
    <>
      <Panel key={visits} app={app} framed={framed} />
      {asking && (
        <Modal open onClose={asking.stay} title="Leave without saving?" footer={(
          <>
            <button className="btn" onClick={asking.stay}>Stay here</button>
            <button className="btn btn--danger" onClick={asking.leave}>Leave</button>
          </>
        )}>
          <p className="muted">What you changed here has not been saved.</p>
        </Modal>
      )}
    </>
  );
}

function Panel({ app, framed }: { app: UseApp; framed: boolean }) {
  const { state, authed, hasPassword, ssoEnabled, ssoReachable, omosBase, caps, setupCodeRequired, passwordSignIn, loading, refetch, onAuthed } = app;
  // Here, not in Shell, so the sign-in page already looks like the dashboard it was opened from.
  useOmosAppearanceSync(loading || ssoEnabled);
  // Read once, before sign-in, and used after it. Choosing a tab by hand replaces it.
  const [jump, setJump] = useState<Jump>(() => readJump(window.location.search, window.location.pathname));
  const editId = new URLSearchParams(window.location.search).get('edit');

  /**
   * A screen a Display server manages: one read-only status page, and no sign-in.
   *
   * Checked before `authed` because there is nothing here to sign in to — a Pi installed from a
   * server never had a local password. The host answers /api/session with authed: true for the
   * same reason: sending the app to a login screen with no password behind it would lock an admin
   * out of the one page that exists for the day the server stops answering.
   *
   * It renders inside the provider, so the top bar shows the Managed pill.
   */
  if (!caps.editable) {
    return (
      <CapabilitiesProvider value={caps}>
        <ManagedShell />
      </CapabilitiesProvider>
    );
  }

  // In the dashboard's page the rail is there from the first moment, whatever is still loading.
  const wait = framed && !editId ? (
    <div className="c-shell c-shell--framed">
      <Rail tab={jump.tab} setTab={(tab) => setJump({ tab })} />
      <div className="c-say" />
      <main className="c-main"><Splash /></main>
    </div>
  ) : <Splash />;

  if (authed) {
    if (!state) return wait;
    // Everything behind the sign-in reads the host's capabilities from here. The sign-in and
    // first-run screens do not need them yet; a Pi's first run will, in phase 2.
    const inner = editId ? (
      <EditorPage id={editId} state={state} refetch={refetch} />
    ) : (
      <Shell state={state} refetch={refetch} jump={jump} framed={framed} go={(to) => { setJump(to); report(addressOf(to)); }} />
    );
    return <CapabilitiesProvider value={caps}>{inner}</CapabilitiesProvider>;
  }
  if (loading) return wait;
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

function Splash() {
  return (
    <div className="auth-wrap">
      <div className="row" style={{ gap: '0.75rem', color: 'var(--accent)' }}>
        <Spinner /> <span className="muted">Loading…</span>
      </div>
    </div>
  );
}

/** A managed screen's status page: no rail, because there is nowhere to go, and no account menu,
 *  because there is nothing to sign out of and no settings on this machine to open. */
function ManagedShell() {
  return (
    <div className="c-shell c-shell--one">
      <TopBar state={null} />
      <main className="c-main"><ManagedScreen /></main>
    </div>
  );
}

function Shell({
  state,
  refetch,
  jump,
  framed,
  go,
}: {
  state: AppState;
  refetch: () => Promise<void>;
  jump: Jump;
  /** the dashboard's top bar is above this page, so ours is left out */
  framed: boolean;
  go: (to: Jump) => void;
}) {
  const [whatsNew, setWhatsNew] = useState(false);
  const { tab } = jump;
  // The search can point at another place on the page that is already open, so each time starts it afresh.
  const [visit, setVisit] = useState(0);
  const find = (to: Jump) => {
    setVisit(visit + 1);
    go(to);
  };
  // Only as the link is opened: a screen somebody removes afterwards is not news to them.
  const [notice] = useState(() => jumpNotice(jump, state));
  useEffect(() => {
    forgetParam('open');
    forgetParam('action');
    const card = document.querySelector<HTMLElement>('[data-jump]');
    (document.querySelector('.c-table [aria-current], .c-tile[aria-current]') ?? card)?.scrollIntoView?.({ block: 'center' });
    if (!jump.open) card?.focus({ preventScroll: true }); // a dialog keeps the focus it has taken
  }, [visit]);

  return (
    <div className={`c-shell${framed ? ' c-shell--framed' : ''}`}>
      {!framed && <TopBar state={state} onGo={find} onWhatsNew={() => setWhatsNew(true)} />}
      <Rail tab={tab} setTab={(to) => (to === tab ? go({ tab }) : leaving(() => go({ tab: to })))} />
      <div className="c-say">
        {state.saveFailed && (
          <p className="form-error" role="alert">
            Changes are not being saved — the disk may be full. What you change shows for now, but it will be lost if the app restarts.
          </p>
        )}
        {notice && jump.id && !visit && <p role="status">{notice}</p>}
      </div>
      <main className="c-main" key={visit}>
        {tab === 'screens' && <Screens state={state} refetch={refetch} jump={jump} />}
        {tab === 'timetables' && <Timetables state={state} refetch={refetch} jump={jump} />}
        {tab === 'sources' && <Sources state={state} refetch={refetch} jump={jump} />}
        {tab === 'schedules' && <Schedules state={state} refetch={refetch} />}
        {tab === 'settings' && <SettingsPage state={state} refetch={refetch} startAt={jump.section} about={framed && (
          // Both are in the account menu otherwise.
          <p className="hint">
            OpenMasjid Display v{__APP_VERSION__} · <button type="button" className="text-link" onClick={() => setWhatsNew(true)}>What’s new</button> · <SourceCode />
          </p>
        )} />}
      </main>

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
        <div className="auth-card">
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
      <form className="auth-card" onSubmit={submit}>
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
      <form className="auth-card" onSubmit={submit}>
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
