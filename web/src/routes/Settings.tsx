// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
import { useEffect, useState, type ReactNode } from 'react';
import { api } from '../api';
import { BASE, dashboardUrl } from '../base';
import type { AppState, Settings, WhatsAppStatus, WhatsAppReason, WhatsAppLogEntry } from '../types';
import { Field, Toggle, Spinner, IconAlert, IconBell, IconCheck, IconSliders, IconSun, IconUser, useToast } from '../ui';
import { usePrefs, prefsStore, WALLPAPERS, fetchOmosAppearance } from '../prefs';
import { zoneProblem } from '../timezones';
import { TimezonePicker } from '../TimezonePicker';
import { useCaps } from '../capabilities';
import { WifiSection } from './WifiPanel';
import { ServerLinkSection } from './ServerLink';

declare const __APP_VERSION__: string;

interface Props {
  state: AppState;
  refetch: () => Promise<void>;
}

type SectionId = 'appearance' | 'volunteers' | 'notifications' | 'advanced';

/** "OpenMasjidOS → Settings → Alerts", as a link to the dashboard: it has no address for one of its
 *  settings pages, so the words still say where to go once there. A new tab, to keep what is typed here. */
function OmosLink({ to, omosBase }: { to: string; omosBase: string }) {
  const href = dashboardUrl(omosBase);
  const words = `OpenMasjidOS → ${to}`;
  return href ? <a className="text-link" href={href} target="_blank" rel="noreferrer">{words}</a> : <b>{words}</b>;
}

/** One setting: what it is, one line about it, and its switch or button at the end. */
function SettingRow({ title, hint, children }: { title: string; hint: ReactNode; children?: ReactNode }) {
  return (
    <div className="setting-row">
      <div className="setting-row__text">
        <div className="setting-row__title">{title}</div>
        <div className="setting-row__hint">{hint}</div>
      </div>
      {children}
    </div>
  );
}

function Card({ title, sub, children }: { title: string; sub: ReactNode; children: ReactNode }) {
  return (
    <section className="panel glass">
      <h2 className="section-title-inline">{title}</h2>
      <p className="card-sub">{sub}</p>
      {children}
    </section>
  );
}

function Warning({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="warn-banner glass-inset">
      <IconAlert size={18} />
      <div>
        <div className="warn-banner__title">{title}</div>
        <div className="warn-banner__body">{children}</div>
      </div>
    </div>
  );
}

/**
 * The sections, beside the list that switches between them (OpenMasjidOS's `.settings-layout`).
 *
 * Every section stays mounted and the others are only hidden: a half-typed PIN or an unsaved
 * WhatsApp choice must still be there when somebody comes back from another section.
 */
export function SettingsPage({ state, refetch }: Props) {
  const caps = useCaps();
  const [section, setSection] = useState<SectionId>('appearance');
  // Made under Notifications, and its technical half read under Advanced.
  const [alertTest, setAlertTest] = useState<NotifyTest | null>(null);
  const sections = [
    { id: 'appearance' as const, label: 'Appearance', Icon: IconSun, pane: <AppearancePanel state={state} /> },
    { id: 'volunteers' as const, label: 'Volunteers', Icon: IconUser, pane: <VolunteerPanel state={state} refetch={refetch} /> },
    // A screen running on its own has neither, so the section is not there at all.
    ...(caps.notifications || caps.whatsapp
      ? [{
          id: 'notifications' as const, label: 'Notifications', Icon: IconBell,
          pane: (
            <>
              {caps.notifications && <NotificationsPanel omosBase={state.omosBase} result={alertTest} onResult={setAlertTest} />}
              {caps.whatsapp && <WhatsAppPanel state={state} refetch={refetch} />}
            </>
          ),
        }]
      : []),
    { id: 'advanced' as const, label: 'Advanced', Icon: IconSliders, pane: <AdvancedPane state={state} refetch={refetch} alertTest={alertTest} /> },
  ];

  return (
    <div>
      <div className="page-head">
        <h1 className="page-title">Settings</h1>
        <p className="page-sub">How this control panel looks, who can help run the screens, and how you hear about problems.</p>
      </div>
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Settings sections">
          {sections.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              className={`settings-nav__item${section === id ? ' is-active' : ''}`}
              aria-current={section === id ? 'page' : undefined}
              onClick={(e) => {
                setSection(id);
                // On a phone the list is a strip that slides sideways: bring the chosen one fully in.
                e.currentTarget.scrollIntoView?.({ inline: 'center', block: 'nearest' });
              }}
            >
              <Icon size={16} /> {label}
            </button>
          ))}
        </nav>
        <div className="settings-pane">
          {sections.map(({ id, pane }) => <div key={id} hidden={section !== id}>{pane}</div>)}
        </div>
      </div>
    </div>
  );
}

function AppearancePanel({ state }: { state: AppState }) {
  const prefs = usePrefs();
  // Only "follow" when we actually run under OpenMasjidOS (there's a base URL).
  const canFollow = !!state.omosBase;
  const following = canFollow && prefs.followOmos;
  return (
    <Card title="Appearance" sub="Changes this control panel on this device only. The screens in your masjid keep their own look.">
      {canFollow && (
        <SettingRow title="Match OpenMasjidOS" hint="Use the same colours and background as your OpenMasjidOS dashboard.">
          <Toggle
            checked={following}
            label="Match OpenMasjidOS"
            onChange={(on) => {
              prefsStore.patch({ followOmos: on });
              if (on) void fetchOmosAppearance();
            }}
          />
        </SettingRow>
      )}
      {!following && (
        <div className="setting-fields">
          <Field label="Light or dark" hint="“Match device” follows your phone’s or computer’s own setting." inlineHint>
            <div className="chips">
              {(['system', 'light', 'dark'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={prefs.theme === t}
                  className={`chip${prefs.theme === t ? ' is-active' : ''}`}
                  onClick={() => prefsStore.patch({ theme: t, followOmos: false })}
                >
                  {t === 'system' ? 'Match device' : t === 'light' ? 'Light' : 'Dark'}
                </button>
              ))}
            </div>
          </Field>
          <Field label="Background" hint="The colours behind this control panel." inlineHint>
            <div className="wallpaper-row">
              {Object.entries(WALLPAPERS).map(([id, w]) => {
                const on = prefs.wallpaper === id && !prefs.wallpaperImage;
                return (
                  <button
                    key={id}
                    type="button"
                    title={w.label}
                    aria-label={w.label}
                    aria-pressed={on}
                    className={`wallpaper${on ? ' is-active' : ''}`}
                    style={{ background: w.preview }}
                    onClick={() => prefsStore.patch({ wallpaper: id, wallpaperImage: '', followOmos: false })}
                  />
                );
              })}
            </div>
          </Field>
          <Field label="Your own picture (optional)" hint="Paste the web address of a picture to use it as the background. Leave it empty to use one of the colours above." inlineHint>
            <input
              className="input"
              value={prefs.wallpaperImage}
              onChange={(e) => prefsStore.patch({ wallpaperImage: e.target.value, followOmos: false })}
              placeholder="https://…/picture.jpg"
            />
          </Field>
        </div>
      )}
    </Card>
  );
}

/** Set once, or never: what a volunteer should not have to read past to find the everyday settings. */
function AdvancedPane({ state, refetch, alertTest }: Props & { alertTest: NotifyTest | null }) {
  const caps = useCaps();
  const fleet = caps.screens === 'fleet';
  return (
    <>
      <DefaultsPanel state={state} refetch={refetch} />

      {/* Moving THIS screen onto a Wi-Fi network.
          On a server this lives on the device's own card under Screens, because a server manages
          many devices and the question is always "which one". A standalone screen is the device,
          so it belongs in its own settings — and it is the same component, against the same
          routes, so what a volunteer sees does not depend on which kind of screen they have. */}
      {state.pi && (
        <Card title="Wi-Fi" sub="Move this screen to another Wi-Fi network. Keep its network cable plugged in while you change this, so you can still reach it.">
          <WifiSection device={state.pi} badge={null} />
        </Card>
      )}

      {/* Joining a display server — only on a screen that is still its own.
          A server has nothing to join, and an adopted screen serves a different page entirely
          (ManagedScreen), so `caps.host === 'pi'` is the whole condition this needs. */}
      {caps.host === 'pi' && (
        <Card title="Display server" sub="Let one control panel run this screen together with your others.">
          <ServerLinkSection />
        </Card>
      )}

      {fleet && <BrowserScreensPanel state={state} refetch={refetch} />}

      {/* A TV player (an RTSP decoder box) pointed at this server. A standalone screen IS the screen: there is
          nothing to connect and no link to copy. */}
      {fleet && (
        <Card title="Connecting a TV player" sub="A TV player is the small box that plugs into a television and plays a screen’s link. Shops call it an RTSP decoder.">
          <ol className="muted" style={{ paddingInlineStart: '1.2rem', lineHeight: 1.7, margin: 0 }}>
            <li>On the <b>Screens</b> page, add a screen and copy its link.</li>
            <li>In the TV player’s own settings, paste the link. If it asks for a “transport”, choose <b>TCP</b>.</li>
            <li>Back on the <b>Screens</b> page, pick what it shows: a timetable, a camera or an HDMI device.</li>
          </ol>
        </Card>
      )}

      <Card title="About this app" sub="For whoever is helping you with a problem.">
        <SettingRow title="App version" hint="What’s new and the source code are in the account menu at the top of the page.">
          <span className="pill">{__APP_VERSION__}</span>
        </SettingRow>
        {caps.notifications && (
          <SettingRow
            title="Alert connection"
            hint={alertTest ? (
              <>
                OpenMasjidOS address: {alertTest.baseUrl || 'not set'}<br />
                App name there: {alertTest.appId || 'not set'}<br />
                App key: {alertTest.hasSecret ? 'present' : 'missing'}
                {alertTest.reason && <><br />Reason given: {alertTest.reason}</>}
              </>
            ) : 'Send a test alert under Notifications, then come back here to see the technical details.'}
          >
            {alertTest && <span className={`pill${alertTest.delivered ? ' pill--ok' : ''}`}>{alertTest.delivered ? 'Working' : 'Not working'}</span>}
          </SettingRow>
        )}
      </Card>
    </>
  );
}

function DefaultsPanel({ state, refetch }: Props) {
  const toast = useToast();
  const [quality, setQuality] = useState<Settings['defaultQuality']>(state.settings.defaultQuality);
  // Never set: offer the first timetable's. Not once a schedule exists, because that one already runs
  // on the server's clock and saving this would move it — there the admin is told instead.
  const masjidZone = state.settings.scheduleTimezone ? '' : state.timetables[0]?.timezone ?? '';
  const [tz, setTz] = useState(state.settings.scheduleTimezone || (state.schedules?.length ? '' : masjidZone));
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const badZone = zoneProblem(tz, false);
    if (badZone) return toast(badZone, 'error');
    setBusy(true);
    try {
      await api.saveSettings({ defaultQuality: quality, scheduleTimezone: tz });
      await refetch();
      toast('Settings saved.');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Timetables and schedules" sub="Set once when you start. Most masjids never change these again.">
      <div className="grid2">
        <Field label="Picture quality for new timetables" hint="720p suits most televisions and is lighter on a small computer. 1080p is sharper." inlineHint>
          <select className="select" value={quality} onChange={(e) => setQuality(e.target.value as Settings['defaultQuality'])}>
            <option value="720p">720p</option>
            <option value="1080p">1080p (Full HD)</option>
          </select>
        </Field>
        <Field label="Time zone for the Schedule page" hint="Decides when a scheduled change happens. Choose your masjid’s own time zone." inlineHint>
          <TimezonePicker value={tz} blank="The display server’s own clock (usually UTC)" onChange={setTz} />
          {masjidZone && (tz === masjidZone
            ? <p className="hint">Filled in from your first timetable. Press Save changes to keep it.</p>
            : <p className="hint">Your first timetable uses {masjidZone}. If you change this, check the times on your Schedule page.</p>)}
        </Field>
      </div>
      <button className="btn btn--primary" onClick={save} disabled={busy}><IconCheck size={16} /> Save changes</button>
    </Card>
  );
}

type NotifyTest = Awaited<ReturnType<typeof api.testNotification>>;

/** Map a notify-test result to one clear, friendly sentence + ok/err. */
function notifyAdvice(r: NotifyTest, omosBase: string): { ok: boolean; msg: ReactNode } {
  if (r.delivered) return { ok: true, msg: 'Sent. Check the place your masjid gets its alerts for the test message.' };
  if (!r.baseUrlSet || !r.hasSecret)
    return { ok: false, msg: 'OpenMasjidOS has not given this app permission to send alerts yet. Update OpenMasjidOS first, then update OpenMasjid Display from its dashboard.' };
  if (r.baseUrlLoopback)
    return { ok: false, msg: 'OpenMasjidOS gave this app an address it cannot reach. Ask whoever looks after your server to check the address shown under Advanced → Alert connection.' };
  if (r.reason === 'disabled')
    return { ok: false, msg: <>OpenMasjidOS has nowhere to send alerts yet. Add a place in <OmosLink to="Settings → Alerts" omosBase={omosBase} />, then try again.</> };
  if (r.reason === 'http_403')
    return { ok: false, msg: 'OpenMasjidOS has not given this app permission to send alerts. Update OpenMasjid Display from the OpenMasjidOS dashboard, then try again.' };
  if (r.reason === 'rate_limited') return { ok: false, msg: 'Too many messages just now — wait a minute and try again.' };
  if (r.reason === 'unreachable')
    return { ok: false, msg: 'Couldn’t reach OpenMasjidOS. Check it is running, then try again.' };
  return { ok: false, msg: 'The test alert could not be sent. The reason is under Advanced → Alert connection.' };
}

/** Alerts (e.g. a screen going offline) relay through OpenMasjidOS to the masjid's configured
 *  destination; this sends a test and explains what came back. */
function NotificationsPanel({ omosBase, result, onResult }: { omosBase: string; result: NotifyTest | null; onResult: (r: NotifyTest | null) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const advice = result && notifyAdvice(result, omosBase);

  const test = async () => {
    setBusy(true);
    onResult(null);
    try {
      onResult(await api.testNotification());
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not run the test.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Screen alerts" sub="Hear about a screen that has stopped before the congregation does.">
      <SettingRow
        title="When a screen stops working"
        hint={<>You get a message when a screen goes off, and another when it is back. OpenMasjidOS sends it: choose where in <OmosLink to="Settings → Alerts" omosBase={omosBase} />.</>}
      >
        <span className="pill pill--ok">Always on</span>
      </SettingRow>
      <SettingRow title="Check that alerts reach you" hint="Sends one test message to the same place.">
        <button className="btn btn--sm" onClick={test} disabled={busy}>{busy ? <><Spinner /> Sending…</> : 'Send a test'}</button>
      </SettingRow>
      <div role="status">
        {advice && (advice.ok
          ? <p className="hint" style={{ color: 'var(--color-success-ink)' }}>✓ {advice.msg}</p>
          : <Warning title="The test did not go through">{advice.msg}</Warning>)}
      </div>
    </Card>
  );
}

/** The sentence to show when this masjid cannot send. Each `reason` has a different fix, and
 *  none of them are this app's to guess at — so each gets its own words and points at the
 *  place the admin actually has to go. */
const waReasonText = (link: ReactNode): Record<WhatsAppReason, ReactNode> => ({
  ready: '',
  'not-configured': <>WhatsApp isn’t set up on this server yet. An admin can add it in {link}.</>,
  'not-linked': <>WhatsApp is set up, but no phone is linked yet. Link one in {link}.</>,
  unreachable: <>The WhatsApp gateway isn’t responding. Check it in {link}.</>,
  'not-allowed': 'OpenMasjidOS hasn’t allowed this app to send WhatsApp messages. Update OpenMasjid Display there, then reopen this page.',
  'no-fabric': 'This works only when OpenMasjid Display is running under OpenMasjidOS.',
});

/**
 * Post the "Iqāmah times are changing" notice to the masjid's WhatsApp group.
 *
 * The platform does the sending — we never see the gateway, its key or the linked number —
 * and it paces every message through one queue shared by every installed app, which is the
 * whole defence for the masjid's number. So this panel is only ever choosing *what*, *where*
 * and *how early*, and it says "queued" rather than "sent" everywhere, because that is all
 * anyone here actually knows.
 */
function WhatsAppPanel({ state, refetch }: Props) {
  const toast = useToast();
  const wa = state.settings.whatsapp;
  const [status, setStatus] = useState<WhatsAppStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [enabled, setEnabled] = useState(wa.iqamahChange);
  const [groupId, setGroupId] = useState(wa.groupId);
  const [ttId, setTtId] = useState(wa.timetableId);
  const [daysBefore, setDaysBefore] = useState(wa.daysBefore);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [showPreview, setShowPreview] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      setStatus(await api.whatsappStatus());
    } catch {
      // A failed lookup is indistinguishable to an admin from a gateway that is down, so say
      // the same thing rather than surfacing a request error they cannot act on.
      setStatus({ available: false, reason: 'unreachable', media: false, maxMediaBytes: 0, groups: [], preview: null, previewNote: null, log: [] });
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { void load(); }, []);

  const save = async () => {
    // Switching it on with nowhere to send is the one combination that looks configured and
    // silently does nothing, so it is refused rather than saved.
    if (enabled && !groupId) {
      toast('Choose a WhatsApp group first.', 'error');
      return;
    }
    setBusy(true);
    try {
      const label = status?.groups.find((g) => g.id === groupId)?.label ?? wa.groupLabel;
      await api.saveSettings({ whatsapp: { iqamahChange: enabled, groupId, groupLabel: groupId ? label : '', timetableId: ttId, daysBefore } });
      await refetch();
      await load();
      toast('WhatsApp settings saved.');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const sendNow = async () => {
    setSending(true);
    try {
      const r = await api.whatsappSendNow();
      await load();
      toast(`${r.asImage ? 'Image' : 'Message'} queued. WhatsApp messages are paced, so it may take a few minutes to arrive.`);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not queue the message.', 'error');
    } finally {
      setSending(false);
    }
  };

  const groups = status?.groups ?? [];
  // Approval can be withdrawn in OpenMasjidOS at any time. If that happened to the group we
  // were using, keep naming it rather than showing a blank select — the admin needs to see
  // what is now missing, not an empty box.
  const chosenMissing = !!groupId && !groups.some((g) => g.id === groupId);

  return (
    <Card
      title="WhatsApp"
      sub={<>Tell a WhatsApp group when an Iqāmah time is about to change. It is sent from your masjid’s own number, which you link in <OmosLink to="Settings → WhatsApp" omosBase={state.omosBase} />.</>}
    >

      {loading ? (
        <div className="hint"><Spinner /> Checking WhatsApp…</div>
      ) : !status?.available ? (
        <Warning title="WhatsApp messages can’t be sent just now">{waReasonText(<OmosLink to="Settings → WhatsApp" omosBase={state.omosBase} />)[status?.reason ?? 'unreachable']}</Warning>
      ) : groups.length === 0 && !chosenMissing ? (
        <Warning title="Choose a group in OpenMasjidOS first">
          In <OmosLink to="Settings → WhatsApp → Groups" omosBase={state.omosBase} />, press <b>Find my groups</b> and approve the one you want
          announcements posted to.
        </Warning>
      ) : (
        <>
          <SettingRow title="Announce Iqāmah changes" hint="Posts each change to your group once, by itself. Press Save below after changing anything here.">
            <Toggle checked={enabled} onChange={setEnabled} label="Announce Iqāmah changes" />
          </SettingRow>

          <div className="grid2 setting-fields">
            <Field label="Group" hint="Only groups approved in OpenMasjidOS are listed." inlineHint>
              <select className="select" value={groupId} onChange={(e) => setGroupId(e.target.value)}>
                <option value="">Choose a group…</option>
                {groups.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}
                {chosenMissing && <option value={groupId}>{wa.groupLabel || groupId} (no longer approved)</option>}
              </select>
            </Field>

            <Field label="Timetable" hint="Whose changes to announce. Only one, so the group is not told the same thing twice." inlineHint>
              <select className="select" value={ttId} onChange={(e) => setTtId(e.target.value)}>
                <option value="">{state.timetables[0]?.name ?? 'First timetable'} (default)</option>
                {state.timetables.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </Field>

            <Field label="When to post" hint="A change you add later than this is posted within a minute." inlineHint>
              <select className="select" value={daysBefore} onChange={(e) => setDaysBefore(Number(e.target.value))}>
                <option value={0}>On the day it takes effect</option>
                {[1, 2, 3, 4, 5, 7, 10, 14].map((d) => (
                  <option key={d} value={d}>{d} day{d === 1 ? '' : 's'} before</option>
                ))}
              </select>
            </Field>
          </div>

          {chosenMissing && (
            <Warning title="Nothing can be posted to that group">
              It is no longer approved in OpenMasjidOS. Approve it again there, or choose another.
            </Warning>
          )}

          <div className="row" style={{ gap: '0.6rem', alignItems: 'center', flexWrap: 'wrap', marginBlockStart: '1rem' }}>
            <button className="btn btn--primary btn--sm" onClick={save} disabled={busy}>
              {busy ? <><Spinner /> Saving…</> : <><IconCheck size={16} /> Save changes</>}
            </button>
            <button className="btn btn--ghost btn--sm" onClick={sendNow} disabled={sending || !wa.groupId || !status.preview}>
              {sending ? <><Spinner /> Queueing…</> : 'Send now'}
            </button>
            {status.preview && (
              <button className="btn btn--ghost btn--sm" onClick={() => setShowPreview((v) => !v)}>
                {showPreview ? 'Hide message' : status.media ? 'Show the caption' : 'Show the message'}
              </button>
            )}
          </div>

          <p className="setting-row__hint" style={{ marginBlockStart: '0.8rem' }}>
            {status.media
              ? 'The group gets the announcement picture with a short caption, the same picture you can download on the Salah times tab.'
              : 'This version of OpenMasjidOS can’t send pictures over WhatsApp, so the group gets the times as text. Updating OpenMasjidOS will send the picture instead.'}{' '}
            Messages are <b>queued, not sent</b> at once, and can take a few minutes. If you correct a time after it was
            announced, press <b>Send now</b> to tell the group.
          </p>

          {status.previewNote && !status.preview && (
            <div className="hint" style={{ marginBlockStart: '0.6rem' }}>{status.previewNote}</div>
          )}

          {showPreview && status.preview && (
            <pre
              className="glass-inset"
              style={{ marginBlockStart: '0.8rem', padding: '0.9rem 1rem', borderRadius: 'var(--radius-card)', whiteSpace: 'pre-wrap', fontSize: '0.85rem', lineHeight: 1.7, maxWidth: 620, overflowX: 'auto' }}
            >
              {status.preview}
            </pre>
          )}

          {status.log.length > 0 && <WhatsAppLog entries={status.log} groups={groups} fallbackLabel={wa.groupLabel} />}
        </>
      )}
    </Card>
  );
}

/**
 * What became of each notice. Event, group and time only — never the message, which is a rule
 * worth keeping unconditional rather than re-argued per message.
 *
 * Four states, and the distinction that matters to whoever is reading this is between "waiting"
 * and "it did not go". A notice the platform later failed used to be indistinguishable from one
 * still on its way, which is precisely why an image that never arrived was so hard to chase.
 */
const WA_STATE: Record<WhatsAppLogEntry['outcome'], { mark: string; colour: string; word: string; title: string }> = {
  sent: { mark: '✓', colour: 'var(--color-success-ink)', word: 'sent', title: 'The platform handed this to WhatsApp. WhatsApp gives no delivery receipt, so this is not proof it was read.' },
  queued: { mark: '·', colour: 'var(--color-ink-muted)', word: 'waiting', title: 'Accepted by OpenMasjidOS and not sent yet — usually a few seconds. It stays "waiting" if your OpenMasjidOS is too old to be asked (0.51.1 and up can answer).' },
  failed: { mark: '✗', colour: 'var(--color-danger-ink)', word: 'did not send', title: 'OpenMasjidOS could not send this. It will be tried again automatically a few times.' },
  expired: { mark: '✗', colour: 'var(--color-danger-ink)', word: 'expired', title: 'OpenMasjidOS gave up on this one before it could be sent.' },
};

/**
 * How a withdrawn "sent" is drawn.
 *
 * OpenMasjidOS found that a masjid's WhatsApp link can expire without anything noticing, and that
 * messages handed over in that window were recorded as sent while none arrived. It tells us which of
 * ours were affected; these are the two answers worth showing an admin, because one needs nothing
 * from them and the other needs a decision.
 */
/**
 * What went wrong with the link, in words an admin can act on.
 *
 * The platform names the cause and said more values may be added, so anything unrecognised falls
 * back to the generic sentence rather than putting a raw enum on the page. Each of these is
 * something a person does something different about, which is the only reason to show it at all.
 */
const WA_CAUSE: Record<string, string> = {
  'session-expired': "The masjid's WhatsApp session had signed itself out, the way WhatsApp Desktop does after a while.",
  'needs-relink': 'The phone needed linking to WhatsApp again.',
  'key-rejected': "WhatsApp rejected the connection's credentials.",
};

const WA_SUSPECT: Record<'pending' | 'stale', { mark: string; colour: string; word: string; title: string }> = {
  pending: {
    mark: '!',
    colour: 'var(--color-warning-ink)',
    word: 'may not have arrived',
    title:
      'OpenMasjidOS reported this as sent and has since found its WhatsApp link was down at the time, so it probably never arrived. This change has not happened yet, so it will be announced to the group again automatically.',
  },
  stale: {
    mark: '!',
    colour: 'var(--color-warning-ink)',
    word: 'may not have arrived',
    title:
      'OpenMasjidOS reported this as sent and has since found its WhatsApp link was down at the time. This change has already taken effect, so it is NOT being announced again — the wording would be wrong now. Send a message by hand if the group still needs to know.',
  },
};

function WhatsAppLog({ entries, groups, fallbackLabel }: { entries: WhatsAppLogEntry[]; groups: { id: string; label: string }[]; fallbackLabel: string }) {
  const name = (id: string) => groups.find((g) => g.id === id)?.label || fallbackLabel || id;
  return (
    <div style={{ marginBlockStart: '1.2rem' }}>
      <div className="label" style={{ marginBlockEnd: '0.4rem' }}>Recent announcements</div>
      <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: '0.35rem' }}>
        {entries.map((e, i) => (
          <li key={`${e.at}-${i}`} className="hint" style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'baseline' }}>
            {/* An outcome this app has never written — a store restored from a newer build —
                falls back to "waiting" rather than rendering an empty box. */}
            {(() => {
              // A "sent" the platform has since withdrawn is drawn as the doubt it is, not as a
              // tick. The whole incident behind this was a row reading "sent" about a message
              // nobody received, for over a day.
              const base =
                e.suspect && e.suspect !== 'resent'
                  ? WA_SUSPECT[e.suspect]
                  : WA_STATE[e.outcome] ?? WA_STATE.queued;
              // The cause goes in front of the explanation, because it is the part that tells an
              // admin whether this is something they need to go and fix on the phone.
              const why = e.suspect && e.suspectCause ? WA_CAUSE[e.suspectCause] : '';
              const s = why ? { ...base, title: `${why} ${base.title}` } : base;
              return (
                <>
                  <span style={{ color: s.colour }} title={s.title}>
                    {s.mark}
                  </span>
                  <span>{new Date(e.at).toLocaleString()}</span>
                  <span className="muted">·</span>
                  <span>Iqāmah change from {e.effectiveFrom}</span>
                  <span className="muted">·</span>
                  <span>{name(e.recipient)}</span>
                  <span className="muted">· {e.asImage ? 'image' : 'text'}</span>
                  <span style={{ color: s.colour }} title={s.title}>
                    · {s.word}
                  </span>
                </>
              );
            })()}
            {e.manual && <span className="muted">· sent by hand</span>}
            {e.error && <span style={{ color: 'var(--color-danger-ink)' }}>· {e.error}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Browser screens — they work but have not been through a season in a real masjid yet.
 *
 * Kept behind a switch rather than shipped on: a masjid whose screens are working should not
 * be offered a second way of driving them until they choose to try it.
 */
function BrowserScreensPanel({ state, refetch }: Props) {
  const toast = useToast();
  const [webScreens, setWebScreens] = useState(state.settings.webScreensBeta);

  const save = async (v: boolean) => {
    setWebScreens(v); // optimistic
    try {
      await api.saveSettings({ webScreensBeta: v });
      await refetch();
      toast(v ? 'Browser screens are now offered when you add a screen.' : 'Browser screens are no longer offered.');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save.', 'error');
      setWebScreens(state.settings.webScreensBeta);
    }
  };

  return (
    <Card title="Raspberry Pi and browser screens" sub="A second kind of screen that needs no TV player. It is new, so leave it off unless you want to try it.">
      <SettingRow
        title="Screens that are a web page"
        hint="Lets you add a Raspberry Pi, a smart TV or a spare computer as a screen. It draws the timetable itself, so it uses far less of your network."
      >
        <Toggle checked={webScreens} onChange={save} label="Screens that are a web page" />
      </SettingRow>
      <p className="setting-row__hint">
        Turning this off later does not switch off screens you already added.
      </p>
    </Card>
  );
}

/** Turn the simple mobile volunteer page on/off and set its 4-digit PIN. */
function VolunteerPanel({ state, refetch }: Props) {
  const caps = useCaps();
  const toast = useToast();
  const [enabled, setEnabled] = useState(state.settings.volunteerEnabled);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const pinSet = state.volunteer.pinSet;
  // Port 0 means "this same listener" — a standalone screen serves the volunteer page from the
  // panel's own address rather than a second port. Without this the panel printed a literal
  // `http://192.168.1.30:0`, which is not an address anybody can open.
  // Opened from outside the masjid (under the tunnel prefix) there is no LAN address to read off
  // this page, and its own port is not reachable from here, so give the /volunteer path on the
  // address this panel IS on — the hint below promises exactly that.
  const volUrl = BASE
    ? `${window.location.origin}${BASE}/volunteer`
    : state.volunteer.port
      ? `http://${window.location.hostname}:${state.volunteer.port}`
      : `http://${window.location.host}/volunteer`;
  // Public address behind the OS remote-access tunnel (the volunteer page now rides the main
  // port under /volunteer). Empty unless remote access is on.
  const [publicUrl, setPublicUrl] = useState('');
  const [remote, setRemote] = useState(state.settings.volunteerRemote);
  const loadInfo = () => api.volunteerInfo().then((r) => setPublicUrl(r.publicUrl)).catch(() => setPublicUrl(''));
  useEffect(() => { void loadInfo(); }, []);

  const save = async (nextEnabled: boolean) => {
    setBusy(true);
    try {
      // Only send the PIN if the admin typed a new one.
      const pinArg = pin.trim() === '' ? undefined : pin.trim();
      await api.saveVolunteerConfig(nextEnabled, pinArg);
      setEnabled(nextEnabled);
      setPin('');
      await refetch();
      toast('Volunteer page updated.');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save.', 'error');
      setEnabled(state.settings.volunteerEnabled); // revert the toggle on failure
    } finally {
      setBusy(false);
    }
  };

  const saveRemote = async (v: boolean) => {
    setRemote(v); // optimistic
    try {
      await api.saveSettings({ volunteerRemote: v });
      await refetch();
      await loadInfo(); // the public URL is gated on this setting server-side
      toast(v ? 'Volunteers can now open the page from anywhere.' : 'The volunteer page now works only on the masjid’s network.');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save.', 'error');
      setRemote(state.settings.volunteerRemote); // revert on failure
    }
  };

  return (
    <Card title="Volunteer phone page" sub="A simple page where volunteers change what each screen shows, from their own phone. They never see these settings.">
      <SettingRow title="Let volunteers use it" hint={pinSet ? 'Turn it off to close the page for everyone.' : 'Type a PIN below first, then turn this on.'}>
        <Toggle checked={enabled} onChange={(v) => save(v)} label="Let volunteers use it" />
      </SettingRow>

      {/* There is no tunnel on a standalone screen and never will be — the panel is LAN-only
          by design, so a switch offering to publish it is offering something that does not
          exist. */}
      {caps.remoteAccess && (
      <SettingRow title="Open it from anywhere" hint="Works away from the masjid too, if remote access is set up in OpenMasjidOS. Turn it off to allow the page only on the masjid’s own network.">
        <Toggle checked={remote} onChange={(v) => saveRemote(v)} label="Open it from anywhere" />
      </SettingRow>
      )}

      <div className="grid2 setting-fields">
        <Field label={pinSet ? 'Change the PIN' : 'Choose a PIN'} hint={`4 to 8 numbers. Volunteers type it to open the page.${pinSet ? ' Changing it signs every volunteer out. Leave it empty to keep the current one.' : ''}`} inlineHint>
          <input
            className="input"
            inputMode="numeric"
            autoComplete="off"
            maxLength={8}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
            placeholder={pinSet ? '••••' : 'e.g. 1234'}
          />
        </Field>
        <Field label="Address to share" hint="Volunteers open this on a phone connected to the masjid’s network." inlineHint>
          <input className="input" readOnly value={volUrl} onFocus={(e) => e.currentTarget.select()} />
        </Field>
      </div>

      {publicUrl && (
        <Field label="Address from anywhere" hint="Works over the internet as well. It still asks for the PIN." inlineHint>
          <input className="input" readOnly value={publicUrl} onFocus={(e) => e.currentTarget.select()} />
        </Field>
      )}

      <button className="btn btn--primary" onClick={() => save(enabled)} disabled={busy || pin.trim() === ''}>
        <IconCheck size={16} /> Save PIN
      </button>
    </Card>
  );
}
