// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
import { useState, useEffect } from 'react';
import { api } from '../api';
import { BASE } from '../base';
import type { AppState, Tv, TvKind, ContentRef, TvStatus, PiDeviceInfo, PiDeviceNet } from '../types';
// The same helper the server tests, rather than a second copy of the rule living in the panel.
import { installCommand } from '../../../server/src/pi/lanHost';
import { contentOptions, ContentPicker, contentLabel, sameContent } from '../content';
import type { Jump } from '../jump';
import { useCaps } from '../capabilities';
import { PiSettings } from './PiSettings';
import {
  Modal,
  OmosLink,
  jumpTarget,
  Field,
  IconScreen,
  IconPlus,
  IconEdit,
  IconTrash,
  IconCopy,
  IconCheck,
  IconRefresh,
  IconCog,
  IconWifi,
  IconEthernet,
  IconNoLink,
  SignalBars,
  MasjidMark,
  Spinner,
  copyText,
  useToast,
} from '../ui';

interface Props {
  state: AppState;
  refetch: () => Promise<void>;
  jump?: Jump;
}

export function Screens({ state, refetch, jump }: Props) {
  const toast = useToast();
  /**
   * A fleet, or this one screen.
   *
   * A Raspberry Pi running on its own IS the screen — there is no second one to add, nothing to
   * pair, and nothing to remove, because removing it would leave the device showing a timetable
   * it no longer claims to have. So the page keeps its card and loses the machinery around it.
   * Same component, same card, same status dot; what differs is what the host says it is.
   */
  const fleet = useCaps().screens === 'fleet';
  const [edit, setEdit] = useState<Tv | 'new' | null>(null);
  const [confirm, setConfirm] = useState<Tv | null>(null);
  const [change, setChange] = useState(() => (jump?.open === 'change' && state.tvs.find((t) => t.id === jump.id)) || null);
  const [piById, setPiById] = useState<Map<string, PiDeviceInfo>>(new Map());
  const options = contentOptions(state);
  const statusById = new Map<string, TvStatus>(state.statuses.map((s) => [s.tvId, s]));

  const setContent = async (tv: Tv, content: ContentRef) => {
    try {
      await api.setTv(tv.id, content, null);
      setChange(null);
      await refetch();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not switch the screen.', 'error');
    }
  };
  const resume = async (tv: Tv) => {
    try {
      await api.resumeTv(tv.id);
      await refetch();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not update the screen.', 'error');
    }
  };
  const remove = async (tv: Tv) => {
    try {
      await api.deleteTv(tv.id);
      setConfirm(null);
      await refetch();
      toast('Screen removed.');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not remove the screen.', 'error');
    }
  };

  return (
    <div>
      {/* Pi screens are devices as well as screens, and the card is where somebody looks to see
          whether the thing on the shelf is alive. Fetched once here rather than per card.
          Only a server has other devices to ask about; a Pi asking itself would be asking an
          endpoint it does not serve. */}
      {fleet && <PiDeviceFacts tvs={state.tvs} onLoaded={setPiById} />}

      <div className="page-head row-between">
        <div>
          <h1 className="page-title">Screens</h1>
          <p className="page-sub">
            {fleet
              ? 'Choose what each screen shows. Changes happen within a few seconds.'
              : 'Choose what this screen shows. Changes happen within a few seconds.'}
          </p>
        </div>
        {fleet && (
          <button className="btn btn--primary" onClick={() => setEdit('new')}>
            <IconPlus size={16} /> Add screen
          </button>
        )}
      </div>

      {state.tvs.length === 0 ? (
        <div className="empty-state glass" style={{ borderRadius: 'var(--radius-card)' }}>
          <div className="empty-art"><MasjidMark size={64} /></div>
          <h3>{fleet ? 'No screens yet' : 'Starting up'}</h3>
          <p>
            {fleet
              ? 'Add a screen for each TV: a Raspberry Pi behind it, a web browser, or a TV player.'
              : 'This screen is getting itself ready. It will appear here in a moment.'}
          </p>
          {fleet && (
            <button className="btn btn--primary" style={{ marginTop: '1rem' }} onClick={() => setEdit('new')}>
              <IconPlus size={16} /> Add your first screen
            </button>
          )}
        </div>
      ) : (
        <div className="screens-grid">
          {state.tvs.map((tv) => (
            <ScreenCard
              key={tv.id}
              tv={tv}
              jumped={tv.id === jump?.id}
              device={piById.get(tv.piDeviceId ?? '')}
              status={statusById.get(tv.id)}
              state={state}
              options={options}
              onSet={(c) => setContent(tv, c)}
              onResume={() => resume(tv)}
              onEdit={() => setEdit(tv)}
              onDelete={fleet ? () => setConfirm(tv) : undefined}
              onCopy={(url) =>
                copyText(url).then(
                  () => (toast('Link copied.'), true),
                  () => (toast('Could not copy the link. Select it and copy it yourself.', 'error'), false),
                )
              }
            />
          ))}
        </div>
      )}

      {change && (
        <ChangeDialog
          tv={change}
          now={statusById.get(change.id)?.effective ?? change.defaultContent}
          state={state}
          options={options}
          onClose={() => setChange(null)}
          onConfirm={(c) => setContent(change, c)}
        />
      )}

      {edit && (
        <TvModal
          tv={edit === 'new' ? null : edit}
          options={options}
          timetables={state.timetables}
          beta={state.settings.webScreensBeta}
          refetch={refetch}
          onClose={() => setEdit(null)}
          onSaved={async () => {
            setEdit(null);
            await refetch();
          }}
        />
      )}

      <Modal
        open={!!confirm}
        onClose={() => setConfirm(null)}
        title={`Remove ${confirm?.name ?? 'screen'}?`}
        footer={
          <>
            <button className="btn" onClick={() => setConfirm(null)}>Cancel</button>
            <button className="btn btn--danger" onClick={() => confirm && remove(confirm)}>Remove screen</button>
          </>
        }
      >
        <p className="muted">The screen's link will stop working. Your timetables and cameras are not affected.</p>
      </Modal>
    </div>
  );
}

/** "Change what is showing", opened by a link from the dashboard. Unlike the buttons on the card,
 *  choosing here does nothing until it is confirmed. */
function ChangeDialog({ tv, now, state, options, onClose, onConfirm }: {
  tv: Tv;
  now: ContentRef;
  state: AppState;
  options: ReturnType<typeof contentOptions>;
  onClose: () => void;
  onConfirm: (c: ContentRef) => Promise<void>;
}) {
  const [chosen, setChosen] = useState(now);
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      open
      onClose={onClose}
      title={`Change what ${tv.name} shows`}
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button
            className="btn btn--primary"
            disabled={busy || sameContent(chosen, now)}
            onClick={() => { setBusy(true); void onConfirm(chosen).finally(() => setBusy(false)); }}
          >
            {busy ? <Spinner /> : 'Change this screen'}
          </button>
        </>
      }
    >
      <p className="muted" style={{ marginBlockEnd: '0.8rem' }}>
        It is showing <b>{contentLabel(now, state)}</b> now. Your choice stays until you press <b>Back to schedule</b> on this screen’s card.
      </p>
      <ContentPicker options={options} value={chosen} onChange={setChosen} />
    </Modal>
  );
}

function ScreenCard({
  tv,
  jumped,
  device,
  status,
  state,
  options,
  onSet,
  onResume,
  onEdit,
  onDelete,
  onCopy,
}: {
  tv: Tv;
  /** a link pointed at this screen */
  jumped: boolean;
  /** the Raspberry Pi driving this screen, when it is one. Absent for every other kind. */
  device?: PiDeviceInfo;
  status?: TvStatus;
  state: AppState;
  options: ReturnType<typeof contentOptions>;
  onSet: (c: ContentRef) => void;
  onResume: () => void;
  onEdit: () => void;
  /** absent where there is nothing to remove — a standalone Pi IS its one screen */
  onDelete?: () => void;
  /** Resolves true once the link is really on the clipboard — "Copied" is shown only then. */
  onCopy: (url: string) => Promise<boolean>;
}) {
  const [copied, setCopied] = useState(false);
  const [copiedPublic, setCopiedPublic] = useState(false);
  const [showSettings, setShowSettings] = useState(false);

  /**
   * Is this screen installing right now?
   *
   * True from when the panel asked until either the version it reports changes — which is the real
   * answer, and comes from the device — or enough time has passed that we should stop claiming it.
   * The window is deliberately a little longer than the device's own rate limit, so the button stays
   * disabled through the period in which a second press would be silently refused anyway.
   *
   * `upToDate` alone is not usable here: a reinstall of the SAME version is a legitimate thing to
   * ask for (it re-applies the setup), and that never changes the version at all.
   */
  const UPDATE_WINDOW_MS = 6 * 60_000;
  const updating = !!device?.updateAskedAt && Date.now() - device.updateAskedAt < UPDATE_WINDOW_MS && !device.upToDate;

  const effective = status?.effective ?? tv.defaultContent;
  const ready = status?.streamReady ?? false;
  // The screen is lit and pulling, but its timetable stopped updating — the times on it
  // are wrong. That is worse than a dark screen, so it gets the louder badge.
  const stale = !!status?.contentStale;
  // The link uses whatever address this panel was opened with — the same address
  // a decoder on the network reaches this server at. Nothing to configure.
  // A browser screen's link is a page, not a stream. Built from the address this panel was
  // opened with — so on the LAN it is the LAN address, and opened through the platform's
  // tunnel it is already the public HTTPS one, which is what a remote television needs.
  const isWeb = tv.kind === 'web';
  // A Pi screen has NO address anybody connects to, and that is the entire point of it. It draws
  // the timetable itself and opens cameras itself, so the server never publishes a stream for it —
  // orchestrator.ts skips creating a MediaMTX path for kind:'pi' at three separate sites.
  //
  // The card used to print one anyway, because it fell through to the RTSP branch: a
  // rtsp://…/tv_xxxx that nothing serves and no player can open. Worse than useless — it invites
  // somebody to test it, fail, and conclude the screen is broken when it is working perfectly.
  const isPi = tv.kind === 'pi';
  // A browser screen's link is a page, not a stream. The LAN form is built from the address
  // this panel was opened with; the PUBLIC one (for a television that is not on this network)
  // comes from the server, which asks the platform whether it is actually routing this app —
  // guessing it here would hand someone a URL that silently does not resolve.
  const [publicScreenUrl, setPublicScreenUrl] = useState('');
  useEffect(() => {
    if (!isWeb) return;
    let live = true;
    void api.screenInfo(tv.id).then((r) => { if (live) setPublicScreenUrl(r.publicUrl); }).catch(() => {});
    return () => { live = false; };
  }, [isWeb, tv.id]);
  // A web screen has TWO useful addresses and they are not interchangeable. A television in
  // the building should use the local one — it stays on the LAN, needs no internet, and keeps
  // working if the line drops. A screen elsewhere (or a display hosted in the cloud) needs the
  // public one. Showing only whichever exists made the local address vanish the moment remote
  // access was turned on, which is exactly backwards for the screens that are on this network.
  const localUrl = `${location.origin}${BASE}/s/${tv.webToken ?? ''}`;
  const url = isWeb ? localUrl : `rtsp://${location.hostname}:${state.rtsp.port}/${tv.id}`;
  const localHost = /^(localhost|127\.|0\.0\.0\.0|::1|\[)/.test(location.hostname);
  const sourceTag =
    status?.source === 'override' ? 'Manual' : status?.source === 'schedule' ? 'Scheduled' : 'Default';

  return (
    <div className="screen-card glass" {...jumpTarget(jumped)}>
      <div className="screen-card__head">
        <span className={`status-dot${ready && !stale ? '' : ' status-dot--idle'}`} title={stale ? 'This screen is showing out-of-date times' : ready ? 'A screen is connected' : 'No screen connected yet'} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="screen-name">
            {tv.name}
            {stale ? (
              <span
                className="tag tag--bad"
                style={{ marginInlineStart: '0.5rem', fontWeight: 700 }}
                title={
                  status?.staleReason === 'clock'
                    ? "This machine's clock is clearly wrong, so every prayer time on this screen is wrong. Set the clock (or fix its time sync) and the screen corrects itself. It is marked on the screen too."
                    : `This screen's timetable stopped updating${
                        // Only quote an age for a FROZEN screen. Under a wrong clock the renderer
                        // is fine and the age is ~0, which would read as "0 min ago".
                        status?.frameAgeMs && status.frameAgeMs >= 60000
                          ? ` about ${Math.round(status.frameAgeMs / 60000)} min ago`
                          : ''
                      }, so the prayer times on it are NOT current. It is marked on the screen itself too. Check the app log.`
                }
              >
                {status?.staleReason === 'clock' ? 'Clock is wrong' : 'Times out of date'}
              </span>
            ) : (
              effective.kind !== 'off' && !ready && (
                <span className="tag tag--bad" style={{ marginInlineStart: '0.5rem' }} title={tv.kind === 'web' ? "This screen’s browser hasn’t checked in — the screen may be off, or the page was closed." : "This screen isn’t playing its link. The TV or its player may be off or disconnected."}>Offline</span>
              )
            )}
          </div>
          {tv.room && <div className="screen-room">{tv.room}</div>}
        </div>
        {/* Only with a device to open: a standalone Pi's own screen, or one the server has not heard
            from yet, has none, and the gear did nothing at all when pressed. */}
        {isPi && device && (
          <button
            className="icon-btn"
            aria-label="Raspberry Pi settings"
            title="Update, reboot and Wi-Fi for this Raspberry Pi"
            onClick={() => setShowSettings(true)}
          >
            <IconCog size={16} />
          </button>
        )}
        <button className="icon-btn" aria-label="Edit screen" onClick={onEdit}><IconEdit size={16} /></button>
        {onDelete && <button className="icon-btn" aria-label="Remove screen" onClick={onDelete}><IconTrash size={16} /></button>}
      </div>

      <div className="screen-now glass-inset">
        <IconScreen size={16} />
        <span className="screen-now__label">{contentLabel(effective, state)}</span>
        <span className={`tag screen-now__src ${status?.source === 'schedule' ? 'tag--hdmi' : 'tag--cam'}`}>{sourceTag}</span>
      </div>

      <ContentPicker options={options} value={effective} onChange={onSet} />

      {status?.source === 'override' && (
        <button className="btn btn--ghost btn--sm" onClick={onResume}>
          <IconRefresh size={14} /> Back to schedule
        </button>
      )}

      {showSettings && device && (
        <PiSettings
          device={device}
          screenName={tv.name}
          badge={<NetBadge net={device.net} />}
          onClose={() => setShowSettings(false)}
        />
      )}

      {isPi ? (
        // A status LINE, not a control panel. What somebody scanning a wall of cards wants is:
        // alive, where, how attached, what version. Everything you can DO to the device moved
        // behind the gear in the header — see PiSettings — because those are rare questions, and on
        // a masjid with six screens four buttons per card crowded out the common one.
        //
        // No stream link, because there is nothing to connect to: a Pi draws the timetable itself
        // and opens cameras itself, so the server never publishes a stream for it. This block used
        // to fall through to the RTSP branch and print an rtsp:// URL that nothing served — worse
        // than useless, because it invites somebody to test it, fail, and conclude the screen is
        // broken when it is working perfectly.
        //
        // Facts about a device somebody has to go and find. On a STANDALONE screen the panel is
        // that device, so "address unknown · agent ?" is the screen failing to recognise itself,
        // which is worse than saying nothing. Shown only when the facts were actually fetched.
        device ? (
        <div className="rtsp-box" style={{ justifyContent: 'flex-start', gap: '0.6rem', flexWrap: 'wrap' }}>
          <span
            className={`status-dot${device?.online ? '' : ' status-dot--idle'}`}
            title={device?.online ? 'Checking in' : 'Not checking in'}
          />
          <span className="hint">Raspberry Pi</span>
          <span className="hint" style={{ fontFamily: 'monospace' }}>{device?.ip || 'address unknown'}</span>
          <NetBadge net={device?.net} />
          <span style={{ flex: 1 }} />
          <span className="hint muted">agent {device?.agentVersion || '?'}</span>
          {/* Whether it is current is a FACT about the screen, so it belongs beside the version
              rather than inside a button's label. "installing" is its own state: a reinstall takes
              over two minutes, and for all of that the version still reads as the old one — which
              is indistinguishable from a button that did nothing, so it gets pressed again and the
              device's own rate limit refuses the second press without a word. */}
          {device?.agentVersion ? (
            updating ? (
              <span className="hint" style={{ color: 'var(--color-warning-ink)' }}>· installing…</span>
            ) : (
              <span
                className="hint"
                style={{ color: device.upToDate ? 'var(--color-success-ink)' : 'var(--color-warning-ink)' }}
              >
                {device.upToDate ? '· up to date' : '· update available'}
              </span>
            )
          ) : null}
        </div>
        ) : null
      ) : (
        <div className="rtsp-box">
          <span className="rtsp-url" title={url}>{url}</span>
          <button
            className="btn btn--ghost btn--sm"
            onClick={() => {
              void onCopy(url).then((ok) => {
                if (!ok) return;
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              });
            }}
          >
            {copied ? <IconCheck size={14} /> : <IconCopy size={14} />} {copied ? 'Copied' : 'Copy link'}
          </button>
        </div>
      )}
      {isWeb && (
        <div className="rtsp-box">
          <span className="rtsp-url" title={publicScreenUrl || 'Remote access is off'}>
            {publicScreenUrl || 'No public address — remote access is off in OpenMasjidOS'}
          </span>
          {publicScreenUrl && (
            <button
              className="btn btn--ghost btn--sm"
              onClick={() => {
                void onCopy(publicScreenUrl).then((ok) => {
                  if (!ok) return;
                  setCopiedPublic(true);
                  setTimeout(() => setCopiedPublic(false), 1500);
                });
              }}
            >
              {copiedPublic ? <IconCheck size={14} /> : <IconCopy size={14} />} {copiedPublic ? 'Copied' : 'Copy remote link'}
            </button>
          )}
        </div>
      )}
      {isWeb && effective.kind === 'source' && state.sources.find((x) => x.id === effective.id)?.mode === 'normalize' && (
        <div className="hint" style={{ color: 'var(--color-warning-ink)' }}>
          This camera is set to <b>Most compatible</b>, which makes the server work much harder. A browser
          can play most cameras on <b>Direct</b>, so try that first: edit the camera on the <b>Media</b> page.
        </div>
      )}
      {isWeb ? (
        <div className="hint">
          Open one of these links in a web browser on the TV: a smart TV, or any computer plugged into it.
          <br />
          Use the <b>first link</b> for screens in the masjid. It works even when the internet is down.
          {publicScreenUrl
            ? ' Use the second for a screen in another building.'
            : <> Turn on <OmosLink page="/settings/remote" omosBase={state.omosBase}>remote access in OpenMasjidOS</OmosLink> to also get a link that works in another building.</>}
        </div>
      ) : (
        localHost && !isPi && (
          <div className="hint">
            You're viewing this on the server itself — open this panel from another device using this
            server's network address, and the link will use that address for your screens.
          </div>
        )
      )}
    </div>
  );
}


/**
 * Adding a Raspberry Pi screen: the command to run, and the code it puts on the television.
 *
 * This lives inside "Add a screen" rather than beside the grid, because that is what it is —
 * one of the three ways a screen can be added, not a separate feature. Adopting a Pi CREATES the
 * screen, which is why this panel owns the name field and the confirm button instead of the
 * modal's normal ones.
 *
 * The code — rather than the Pi's IP address — is what gets typed, because the Pi is behind the
 * masjid's network on an address that can change, and the display server may not even be in the
 * building. Typing what is on the screen also proves you can see that screen.
 */
/**
 * Keeps the Pi screens on this page supplied with what their devices are reporting.
 *
 * One request for the page rather than one per card, and it does not run at all unless a Pi
 * screen exists — a masjid with only decoder boxes should not be polling an endpoint about
 * hardware it does not have.
 */
/**
 * Whether this screen is on a cable or on Wi-Fi, in the smallest space that can say it honestly.
 *
 * Four states, not two. "Not reported" is its own case: a screen running an older agent has never
 * sent this, and drawing a broken cable for it would report a fault that is not there. The signal
 * percentage only appears on Wi-Fi, because on a cable it is a number about a radio that is not
 * carrying anything.
 */
function NetBadge({ net }: { net?: PiDeviceNet }) {
  if (!net) return null;
  if (net.link === 'ethernet') {
    return (
      <span className="hint" title="Connected by cable" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
        <IconEthernet size={14} /> Cable
      </span>
    );
  }
  if (net.link === 'wifi') {
    // Weak signal is worth colouring: it is the usual answer to "why does this screen keep
    // freezing", and nobody thinks to look for it.
    const weak = net.signal > 0 && net.signal < 35;
    return (
      <span
        className="hint"
        title={`On Wi-Fi${net.ssid ? ` — ${net.ssid}` : ''}${net.signal ? `, signal ${net.signal}%` : ''}${weak ? '. A weak signal is a common cause of a screen stuttering or dropping out.' : ''}`}
        style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', color: weak ? 'var(--color-warning-ink)' : undefined }}
      >
        <IconWifi size={14} /> {net.ssid || 'Wi-Fi'}
        {net.signal ? <SignalBars percent={net.signal} /> : null}
      </span>
    );
  }
  return (
    <span className="hint" title="This screen reports no network connection" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
      <IconNoLink size={14} /> No network
    </span>
  );
}

function PiDeviceFacts({ tvs, onLoaded }: { tvs: Tv[]; onLoaded: (m: Map<string, PiDeviceInfo>) => void }) {
  const anyPi = tvs.some((t) => t.kind === 'pi');
  useEffect(() => {
    if (!anyPi) return;
    let live = true;
    const load = () =>
      api
        .piDevices()
        .then((r) => {
          if (live) onLoaded(new Map(r.devices.map((d) => [d.id, d])));
        })
        .catch(() => {});
    void load();
    // Same cadence the device checks in at, so online on the card means what it says.
    const t = setInterval(() => void load(), 10_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [anyPi]);
  return null;
}

function PiSetup({ refetch, onAdopted }: { refetch: () => Promise<void>; onAdopted: () => void }) {
  const toast = useToast();
  const [devices, setDevices] = useState<PiDeviceInfo[]>([]);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);
  // Adopting a screen that is already running on its own. Its own state rather than reusing the
  // fields above: the two forms are visible at the same time, and a half-typed address appearing
  // in the code box would be nonsense.
  const [address, setAddress] = useState('');
  const [piPassword, setPiPassword] = useState('');
  const [linkName, setLinkName] = useState('');
  const [linkBusy, setLinkBusy] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);

  // Built from the address this panel is open on, which is the address that just worked from a
  // browser on this network — so it is the one most likely to work from the Pi too. It is also
  // what the server bakes into the script it serves, because the script is fetched from exactly
  // this URL: point the panel at the tunnel and the Pi is set up through the tunnel, point it at
  // the LAN and the Pi stays on the LAN. Nothing to choose, and nothing to type wrong.
  //
  // On a LAN address over HTTPS the certificate is necessarily self-signed — no public authority
  // will issue for 192.168.x.x — so `curl` refuses it and the command needs -k for that first
  // fetch. That is called out below rather than slipped in, because pasting an unverified script
  // into `sudo sh` is not something anybody should do without being told.
  const { command: installCmd, insecureFirstHop } = installCommand(window.location.origin + BASE);

  // A failed poll must NOT clear the list. It used to, and the consequence was maddening rather
  // than subtle: the code and name inputs below were rendered only while a device was pending, so
  // one transient failure emptied the list, unmounted the input mid-keystroke, and the next poll
  // put a fresh empty one back. It read as the cursor jumping out of the box while you typed.
  const load = () => api.piDevices().then((r) => setDevices(r.devices)).catch(() => {});
  useEffect(() => {
    void load();
    // A Pi that is plugged in while this page is open should appear without a refresh — that
    // is exactly when someone is watching for it.
    const t = setInterval(() => void load(), 5000);
    return () => clearInterval(t);
  }, []);

  const pending = devices.filter((d) => !d.adopted);
  const adopted = devices.filter((d) => d.adopted);

  const adopt = async () => {
    setBusy(true);
    try {
      await api.piAdopt(code.trim(), name.trim());
      setCode('');
      setName('');
      await load();
      await refetch();
      toast('Screen added. It will start showing in a few seconds.');
      onAdopted();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not set that screen up.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const link = async () => {
    setLinkBusy(true);
    try {
      await api.piLink(address.trim(), piPassword, linkName.trim());
      setAddress('');
      setPiPassword('');
      setLinkName('');
      await load();
      await refetch();
      toast('Screen adopted. It will join in a few seconds.');
      onAdopted();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not adopt that screen.', 'error');
    } finally {
      setLinkBusy(false);
    }
  };

  const forget = async (d: PiDeviceInfo) => {
    try {
      await api.piForget(d.id);
      await load();
      toast('Forgotten. That screen will show a new code.');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not forget it.', 'error');
    }
  };

  return (
    <div>
      <p className="muted" style={{ marginBlockEnd: '0.6rem' }}>
        A Raspberry Pi plugged into a television, showing the timetable and playing cameras by
        itself. Because the Pi opens the camera directly, the video never passes through this
        server — so cameras keep working at full frame rate even when the server is not in the
        building.
      </p>
      <p className="hint" style={{ marginBlockEnd: '0.5rem' }}>
        On a Raspberry Pi running Raspberry Pi OS Lite, run this once:
      </p>
      <div className="rtsp-box" style={{ marginBlockEnd: '0.5rem' }}>
        <span className="rtsp-url" title={installCmd} style={{ fontFamily: 'monospace' }}>{installCmd}</span>
        <button
          className="btn btn--ghost btn--sm"
          onClick={() => {
            void copyText(installCmd).then(
              () => {
                toast('Command copied.');
                setCopiedCmd(true);
                setTimeout(() => setCopiedCmd(false), 1500);
              },
              () => toast('Could not copy the command. Select it and copy it yourself.', 'error'),
            );
          }}
        >
          {copiedCmd ? <IconCheck size={14} /> : <IconCopy size={14} />} {copiedCmd ? 'Copied' : 'Copy command'}
        </button>
      </div>
      {insecureFirstHop && (
        <p className="hint" style={{ marginBlockEnd: '0.5rem' }}>
          <b>Why <code>-k</code>?</b> You are on a local address, so this server&rsquo;s certificate is
          its own — no public authority can vouch for a name like this one, and <code>curl</code>
          refuses it without <code>-k</code>. Only this first download is unverified: the installer
          then takes a copy of the certificate and checks every later request against it, including
          its own updates.
        </p>
      )}
      <p className="hint" style={{ marginBlockEnd: '1rem' }}>
        The Pi will then show a code on the television. Enter it below.
      </p>

      {pending.length > 0 ? (
        <>
          <p className="muted" style={{ marginBottom: '0.8rem' }}>
            {pending.length === 1 ? 'A screen is' : `${pending.length} screens are`} waiting to be set up.
            Type the code showing on it.
          </p>
          <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 0.9rem', display: 'grid', gap: '0.4rem' }}>
            {pending.map((d) => (
              <li key={d.id} className="hint" style={{ display: 'flex', gap: '0.6rem', alignItems: 'baseline', flexWrap: 'wrap' }}>
                <span className={`status-dot${d.online ? '' : ' status-dot--idle'}`} />
                <span>{d.hostname}</span>
                {d.ip && <span className="muted">· {d.ip}</span>}
                {d.model && <span className="muted">· {d.model}</span>}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="muted" style={{ marginBottom: '0.8rem' }}>
          {adopted.length
            ? 'No new screens are waiting. Run the command above on another Pi to add one.'
            : 'No screens are waiting yet. Once the command above finishes, the Pi appears here with a code.'}
        </p>
      )}

      {/* OUTSIDE the conditional above, deliberately.
          The list of waiting devices changes with every poll; what somebody is halfway through
          typing must not. Rendering these inside that branch meant a single empty poll unmounted
          the input mid-keystroke and remounted a fresh one — which reads as the cursor jumping out
          of the box while you type, and loses what you had typed.
          You can also now type a code that is on the television before the list has caught up. */}
      <div className="grid2">
        <Field label="Code from the screen">
          <input
            className="input"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="K7M2QX"
            style={{ fontFamily: 'monospace', letterSpacing: '0.12em' }}
          />
        </Field>
        <Field label="Name this screen" hint="What you'll call it in the panel — e.g. Main hall.">
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Main hall" />
        </Field>
      </div>
      <button className="btn btn--primary btn--sm" onClick={adopt} disabled={busy || code.trim().length < 4} style={{ marginBlockStart: '0.8rem' }}>
        {busy ? <><Spinner /> Setting up…</> : 'Set up this screen'}
      </button>

      {/* The other way in: a screen that is already running on its own.
          Folded rather than shown beside the code, because it is the second-most likely thing
          somebody wants and two forms side by side read as a choice you have to make before you
          understand either. The house fold (`pi-fold`), not a bare <details> — that would be the
          one control on this page with no design system behind it. */}
      <div className={`pi-fold${linkOpen ? ' is-open' : ''}`} style={{ marginBlockStart: '1.1rem' }}>
        <button type="button" className="pi-fold__head" aria-expanded={linkOpen} onClick={() => setLinkOpen((v) => !v)}>
          <span className="pi-fold__chev" aria-hidden="true" />
          <span className="pi-fold__title">The screen is already running on its own</span>
        </button>
        {linkOpen && (
        <div className="pi-fold__body">
        <p className="hint" style={{ margin: '0.6rem 0' }}>
          A Raspberry Pi set up on its own has a panel of its own and a password you chose. Give
          its address and that password and it joins this server — no keyboard, and nothing to read
          off the television. It has to be on this network: a screen somewhere else cannot be
          reached from here, and you point it at this server from its own panel instead.
        </p>
        <div className="grid2">
          <Field label="The screen's address" hint="As you'd open it in a browser — e.g. 192.168.1.30.">
            <input
              className="input"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="192.168.1.30"
              style={{ fontFamily: 'monospace' }}
            />
          </Field>
          <Field label="That screen's password" hint="The one set when it was first switched on.">
            <input
              className="input"
              type="password"
              value={piPassword}
              onChange={(e) => setPiPassword(e.target.value)}
              autoComplete="off"
            />
          </Field>
        </div>
        <Field label="Name this screen" hint="What you'll call it here — e.g. Main hall.">
          <input className="input" value={linkName} onChange={(e) => setLinkName(e.target.value)} placeholder="Main hall" />
        </Field>
        <button
          className="btn btn--primary btn--sm"
          onClick={link}
          disabled={linkBusy || !address.trim() || !piPassword}
          style={{ marginBlockStart: '0.8rem' }}
        >
          {linkBusy ? <><Spinner /> Adopting…</> : 'Adopt this screen'}
        </button>
        <p className="hint" style={{ marginBlockStart: '0.6rem' }}>
          Its own timetables and password stay on it, untouched, in case you ever set it free
          again. Update and Terminal for it will say they need the installer — adopting this way
          cannot give this server the kind of access those two need.
        </p>
        </div>
        )}
      </div>

      {adopted.length > 0 && (
        <div style={{ marginBlockStart: pending.length ? '1.2rem' : '0.8rem' }}>
          <div className="label" style={{ marginBlockEnd: '0.4rem' }}>Set up</div>
          <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: '0.35rem' }}>
            {adopted.map((d) => (
              <li key={d.id} className="hint" style={{ display: 'flex', gap: '0.6rem', alignItems: 'baseline', flexWrap: 'wrap' }}>
                <span className={`status-dot${d.online ? '' : ' status-dot--idle'}`} title={d.online ? 'Checking in' : 'Not checking in'} />
                <span>{d.hostname}</span>
                {d.ip && <span className="muted">· {d.ip}</span>}
                <span className="muted">· agent {d.agentVersion || '?'}</span>
                <button className="btn btn--ghost btn--sm" onClick={() => void forget(d)}>Forget</button>
              </li>
            ))}
          </ul>
          <p className="hint" style={{ marginBlockStart: '0.5rem' }}>
            Forgetting a Pi makes it show a new code so it can be set up again. The screen it was
            driving is kept.
          </p>
        </div>
      )}
    </div>
  );
}

function TvModal({
  tv,
  options,
  timetables,
  beta,
  onClose,
  onSaved,
  refetch,
}: {
  tv: Tv | null;
  options: ReturnType<typeof contentOptions>;
  timetables: AppState['timetables'];
  beta: boolean;
  onClose: () => void;
  onSaved: () => void;
  refetch: () => Promise<void>;
}) {
  const toast = useToast();
  const [name, setName] = useState(tv?.name ?? '');
  const [room, setRoom] = useState(tv?.room ?? '');
  const [content, setContent] = useState<ContentRef>(tv?.defaultContent ?? { kind: 'off' });
  const [kind, setKind] = useState<TvKind>(tv?.kind ?? 'rtsp');
  const [rotate, setRotate] = useState<Tv['rotate']>(tv?.rotate ?? 0);
  const [busy, setBusy] = useState(false);
  const portrait = content.kind === 'timetable' && timetables.find((t) => t.id === content.id)?.orientation === 'portrait';

  // Adding a Pi is a different act from adding the other two: the screen does not exist until a
  // device has been adopted, and adoption is what creates it. So this branch owns the whole modal
  // body and its own confirm button, and the normal name/content fields are not shown — they
  // would be filled in and then thrown away.
  const addingPi = !tv && kind === 'pi';

  const save = async () => {
    setBusy(true);
    try {
      const body = { name: name.trim() || 'Screen', room: room.trim(), defaultContent: content, kind, ...(tv?.kind === 'pi' ? { rotate } : {}) };
      if (tv) await api.updateTv(tv.id, body);
      else await api.createTv(body);
      onSaved();
      toast(tv ? 'Screen updated.' : 'Screen added.');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save.', 'error');
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      windowed
      onClose={onClose}
      title={tv ? 'Edit screen' : addingPi ? 'Add a Raspberry Pi screen' : 'Add a screen'}
      footer={
        <>
          <button className="btn" onClick={onClose}>{addingPi ? 'Close' : 'Cancel'}</button>
          {!addingPi && (
            <button className="btn btn--primary" onClick={save} disabled={busy}>{tv ? 'Save' : 'Add screen'}</button>
          )}
        </>
      }
    >
      {/* The kind comes first when adding, because it changes what the rest of this dialog even
          asks for. It is fixed when editing: a screen's kind is bound to how it was set up, and a
          Pi screen in particular is bound to a specific device. */}
      {beta && !tv && (
        <Field
          label="What is behind the TV?"
          hint="Pick this first: it changes what you are asked next."
        >
          {/* Ordered best-first, with the decoder box marked as the older route.
              The DEFAULT is deliberately left alone. A masjid adding a fourth decoder to a wall
              of three would otherwise get a Raspberry Pi screen for not reading a dropdown that
              used to have one answer — and relabelling a route is not a reason to change what
              somebody gets when they do not choose. */}
          <select className="select" value={kind} onChange={(e) => setKind(e.target.value as TvKind)}>
            <option value="pi">Raspberry Pi: shows timetables and cameras by itself (beta)</option>
            <option value="web">Web browser, on a smart TV or a computer (beta)</option>
            <option value="rtsp">TV player: a small box that plays a video link (older way)</option>
          </select>
        </Field>
      )}
      {beta && !tv && kind !== 'pi' && (
        <p className="hint" style={{ marginBlockStart: '-0.4rem', marginBlockEnd: '0.9rem' }}>
          {kind === 'rtsp'
            ? 'The picture is sent as video all day, about 1.5 Mbit/s of your network for each screen.'
            : 'A timetable uses almost none of your network. A camera is sent as video for as long as it is showing.'}
        </p>
      )}

      {addingPi ? (
        <PiSetup refetch={refetch} onAdopted={onSaved} />
      ) : (
      <>
      <div className="grid2">
        <Field label="Screen name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Main hall TV" /></Field>
        <Field label="Room (optional)"><input className="input" value={room} onChange={(e) => setRoom(e.target.value)} placeholder="Main hall" /></Field>
      </div>
      <Field label="Normally shows" hint="What this screen returns to when no schedule or manual choice applies.">
        <ContentPicker options={options} value={content} onChange={setContent} />
      </Field>
      {tv?.kind === 'pi' && (
        <Field
          label="How the TV is hung"
          inlineHint
          hint={
            rotate
              ? 'Turns timetables and cameras to match. If the picture is upside down, choose the other side.'
              : portrait
                ? 'This timetable is portrait. If the TV is hung upright, choose which way it was turned, and the picture will fill it.'
                : 'Change this only if the TV is hung upright, taller than it is wide.'
          }
        >
          {/* The words say how the SET was turned; the value is how far the PICTURE turns, which is
              the other way. Set clockwise, picture anticlockwise. */}
          <select className="select" value={rotate} onChange={(e) => setRotate(Number(e.target.value) as Tv['rotate'])}>
            <option value={0}>Normal, wider than it is tall</option>
            <option value={270}>Upright, turned clockwise (its top edge is on the right)</option>
            <option value={90}>Upright, turned anticlockwise (its top edge is on the left)</option>
          </select>
        </Field>
      )}
      </>
      )}
    </Modal>
  );
}
