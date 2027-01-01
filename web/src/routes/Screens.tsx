// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
import { Fragment, useState, useEffect } from 'react';
import { api } from '../api';
import { directAddress, shareAddress } from '../embed';
import type { AppState, Tv, TvKind, ContentRef, TvStatus, PiDeviceInfo, PiDeviceNet } from '../types';
// The same helper the server tests, rather than a second copy of the rule living in the panel.
import { installCommand } from '../../../server/src/pi/lanHost';
import { contentOptions, ContentPicker, contentLabel, sameContent } from '../content';
import type { Jump } from '../jump';
import { useCaps } from '../capabilities';
import { PiSettings } from './PiSettings';
import { Cards, DetailPanel, FilterChecks, FilterPanel, KeyValue, Page, useOpenRow } from '../console';
import { LivePicture, useRefresh } from '../preview';
import {
  Modal,
  OmosLink,
  jumpTarget,
  Field,
  IconAlert,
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
  useUnsavedForm,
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
   * it no longer claims to have. So the page shows what a server's panel would, with no list around it.
   */
  const fleet = useCaps().screens === 'fleet';
  const [edit, setEdit] = useState<Tv | 'new' | null>(null);
  const [confirm, setConfirm] = useState<Tv | null>(null);
  const [change, setChange] = useState(() => (jump?.open === 'change' && state.tvs.find((t) => t.id === jump.id)) || null);
  const openRow = useOpenRow('screens', jump?.id);
  /** the screen whose Raspberry Pi settings window is open */
  const [piFor, setPiFor] = useState<Tv | null>(null);
  const [search, setSearch] = useState('');
  const [health, setHealth] = useState<Health[]>([]);
  const [kinds, setKinds] = useState<TvKind[]>([]);
  const [piById, setPiById] = useState<Map<string, PiDeviceInfo>>(new Map());
  const tick = useRefresh();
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
      openRow.close();
      await refetch();
      toast('Screen removed.');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not remove the screen.', 'error');
    }
  };

  const copy = (url: string) =>
    copyText(url).then(
      () => (toast('Link copied.'), true),
      () => (toast('Could not copy the link. Select it and copy it yourself.', 'error'), false),
    );
  const sections = (tv: Tv) => {
    const status = statusById.get(tv.id);
    const device = piById.get(tv.piDeviceId ?? '');
    return [
      { label: 'Overview', body: <ScreenOverview tv={tv} status={status} state={state} options={options} onSet={(c) => void setContent(tv, c)} onResume={() => void resume(tv)} /> },
      { label: 'Connection', body: <ScreenConnection tv={tv} device={device} showing={status?.effective ?? tv.defaultContent} state={state} onCopy={copy} /> },
      { label: 'Settings', body: (
        <div className="c-card__acts">
          <button className="btn" onClick={() => setEdit(tv)}><IconEdit size={16} /> Edit screen</button>
          {/* Only with a device to open: a standalone Pi's own screen, or one the server has not heard
              from yet, has none. */}
          {tv.kind === 'pi' && device && (
            <button className="btn" title="Update, reboot and Wi-Fi for this Raspberry Pi" onClick={() => setPiFor(tv)}><IconCog size={16} /> Raspberry Pi settings</button>
          )}
          {fleet && <button className="btn" onClick={() => setConfirm(tv)}><IconTrash size={16} /> Remove screen</button>}
        </div>
      ) },
    ];
  };

  const picture = (tv: Tv) => {
    const status = statusById.get(tv.id);
    const h = healthOf(tv, status);
    return (
      <LivePicture content={status?.effective ?? tv.defaultContent} state={state} tick={tick}>
        {h.is === 'look' && <div className="c-live__alert"><IconAlert size={20} /><span><b>{h.word}</b>{h.short}</span></div>}
      </LivePicture>
    );
  };

  const usedKinds = [...new Set(state.tvs.map(kindOf))];
  const words = search.trim().toLowerCase();
  const rows = state.tvs.filter((t) =>
    (!words || `${t.name} ${t.room ?? ''}`.toLowerCase().includes(words)) &&
    (!health.length || health.includes(healthOf(t, statusById.get(t.id)).is)) &&
    (!kinds.length || kinds.includes(kindOf(t))));
  const shown = fleet ? state.tvs.find((t) => t.id === openRow.id) : undefined;
  const piDevice = piFor && piById.get(piFor.piDeviceId ?? '');

  return (
    <>
      {/* Pi screens are devices as well as screens, and their details are where somebody looks to see
          whether the thing on the shelf is alive. Fetched once here rather than per screen.
          Only a server has other devices to ask about; a Pi asking itself would be asking an
          endpoint it does not serve. */}
      {fleet && <PiDeviceFacts tvs={state.tvs} onLoaded={setPiById} />}

      <Page
        title="Screens"
        sub={fleet ? 'Choose what each screen shows. Changes happen within a few seconds.' : 'Choose what this screen shows. Changes happen within a few seconds.'}
        action={fleet && <button className="btn btn--primary" onClick={() => setEdit('new')}><IconPlus size={16} /> Add screen</button>}
        filters={fleet && state.tvs.length > 0 && (
          <FilterPanel>
            <input className="input" type="search" aria-label="Search screens" placeholder="Search" value={search} onChange={(e) => setSearch(e.target.value)} />
            <FilterChecks title="Status" options={HEALTH} value={health} onChange={setHealth} />
            {usedKinds.length > 1 && <FilterChecks title="Type" options={usedKinds.map((id) => ({ id, label: KIND[id] }))} value={kinds} onChange={setKinds} />}
          </FilterPanel>
        )}
        panel={shown && <DetailPanel key={shown.id} id={shown.id} title={shown.name} jumped={openRow.jumped} tabs={sections(shown)} onClose={openRow.close} />}
      >
        {state.tvs.length === 0 ? (
          <div className="empty-state">
            <div className="empty-art"><MasjidMark size={64} /></div>
            <h3>{fleet ? 'No screens yet' : 'Starting up'}</h3>
            <p>
              {fleet
                ? 'Add a screen for each TV: a Raspberry Pi behind it, a web browser, or a TV player.'
                : 'This screen is getting itself ready. It will appear here in a moment.'}
            </p>
            {fleet && <button className="btn btn--primary" onClick={() => setEdit('new')}><IconPlus size={16} /> Add your first screen</button>}
          </div>
        ) : !fleet ? (
          state.tvs.map((tv) => (
            <section key={tv.id} className="c-page__narrow c-card__acts" aria-label={tv.name} {...jumpTarget(tv.id === jump?.id)}>
              <h2 className="section-title-inline">{tv.name}</h2>
              {picture(tv)}
              {/* It is the Raspberry Pi: there is nothing to connect it to. */}
              {sections(tv).filter((x) => x.label !== 'Connection').map((x) => <Fragment key={x.label}>{x.body}</Fragment>)}
            </section>
          ))
        ) : rows.length === 0 ? (
          <div className="empty-state">
            <p>No screen matches your filters.</p>
            <button className="btn" onClick={() => { setSearch(''); setHealth([]); setKinds([]); }}>Clear filters</button>
          </div>
        ) : (
          <Cards label="Screens" rows={rows} open={shown?.id} onOpen={openRow.show}>
            {(tv) => {
              const status = statusById.get(tv.id);
              const h = healthOf(tv, status);
              return (
                <>
                  {picture(tv)}
                  <div className="c-tile__body">
                    <div className="c-tile__top">
                      <h2 className="c-tile__name"><button type="button" data-opens={tv.id} onClick={() => openRow.show(tv)}><bdi>{tv.name}</bdi></button></h2>
                      <span className={`c-tile__state c-tile__state--${h.is}`}><Dot health={h.is} />{h.word}</span>
                    </div>
                    <p>{tv.room && <><bdi>{tv.room}</bdi> · </>}{KIND[kindOf(tv)]}</p>
                    <p>Showing <b><bdi>{contentLabel(status?.effective ?? tv.defaultContent, state)}</bdi></b> <span className="tag">{chosenBy(status)}</span></p>
                  </div>
                  <div className="c-tile__acts">
                    <button className="btn btn--primary" aria-label={`Change what ${tv.name} shows`} onClick={() => setChange(tv)}>Change</button>
                    <button className="btn" aria-label={`Details of ${tv.name}`} onClick={() => openRow.show(tv)}>Details</button>
                  </div>
                </>
              );
            }}
          </Cards>
        )}
      </Page>

      {piFor && piDevice && (
        <PiSettings device={piDevice} screenName={piFor.name} badge={<NetBadge net={piDevice.net} />} onClose={() => setPiFor(null)} />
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
    </>
  );
}

/** "Change what is showing", from a screen's card or a link from the dashboard. Unlike the buttons in the
 *  screen's details, choosing here does nothing until it is confirmed. */
function ChangeDialog({ tv, now, state, options, onClose, onConfirm }: {
  tv: Tv;
  now: ContentRef;
  state: AppState;
  options: ReturnType<typeof contentOptions>;
  onClose: () => void;
  onConfirm: (c: ContentRef) => Promise<void>;
}) {
  const [chosen, setChosen] = useState(now);
  useUnsavedForm(chosen);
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
        It is showing <b>{contentLabel(now, state)}</b> now. Your choice stays until you press <b>Back to schedule</b> in this screen’s details.
      </p>
      <ContentPicker options={options} value={chosen} onChange={setChosen} />
    </Modal>
  );
}

type Health = 'working' | 'look' | 'off';
const HEALTH: { id: Health; label: string }[] = [
  { id: 'working', label: 'Working' },
  { id: 'look', label: 'Needs a look' },
  { id: 'off', label: 'Off' },
];
const KIND: Record<TvKind, string> = { rtsp: 'TV player', web: 'Web browser', pi: 'Raspberry Pi' };
/** A screen saved before there was a choice has no kind: it was a TV player. */
const kindOf = (tv: Tv): TvKind => tv.kind ?? 'rtsp';
const chosenBy = (status?: TvStatus) => (status?.source === 'override' ? 'Manual' : status?.source === 'schedule' ? 'Scheduled' : 'Default');

/** How a screen is doing, in one word, and why when it needs somebody to look: a few words for its card, and
 *  all of it for its details. */
function healthOf(tv: Tv, status?: TvStatus): { is: Health; word: string; short?: string; why?: string } {
  // Lit and pulling, but its timetable stopped updating: the times on it are wrong. That is worse
  // than a dark screen, so it comes first.
  if (status?.contentStale) {
    if (status.staleReason === 'clock') {
      return { is: 'look', word: 'Clock is wrong', short: 'Every prayer time on it is wrong.', why: 'This machine’s clock is clearly wrong, so every prayer time on this screen is wrong. Set the clock (or fix its time sync) and the screen corrects itself. It is marked on the screen too.' };
    }
    // Only a FROZEN screen has an age worth saying. Under a wrong clock the renderer is fine and it would read "0 min ago".
    const since = status.frameAgeMs && status.frameAgeMs >= 60000 ? ` about ${Math.round(status.frameAgeMs / 60000)} min ago` : '';
    return { is: 'look', word: 'Times out of date', short: 'The prayer times on it are not current.', why: `This screen’s timetable stopped updating${since}, so the prayer times on it are NOT current. It is marked on the screen itself too. Check the app log.` };
  }
  if ((status?.effective ?? tv.defaultContent).kind === 'off') return { is: 'off', word: 'Off' };
  if (status?.streamReady) return { is: 'working', word: 'Working' };
  return {
    is: 'look', word: 'Offline', short: 'It may be off or disconnected. This is what it is set to show.',
    why: kindOf(tv) === 'rtsp'
      ? 'This screen isn’t playing its link. The TV or its player may be off or disconnected.'
      : `This screen’s ${tv.kind === 'web' ? 'browser' : 'Raspberry Pi'} hasn’t checked in. The screen may be off${tv.kind === 'web' ? ', or the page was closed' : ' or disconnected'}.`,
  };
}

const Dot = ({ health }: { health: Health }) => (
  <span className={`status-dot${health === 'look' ? ' status-dot--bad' : health === 'off' ? ' status-dot--idle' : ''}`} aria-hidden="true" />
);
const HealthWord = ({ health }: { health: { is: Health; word: string } }) => (
  <span className={health.is === 'look' ? 'c-bad' : health.is === 'off' ? 'c-dim' : 'c-ok'}>{health.word}</span>
);

function ScreenOverview({ tv, status, state, options, onSet, onResume }: {
  tv: Tv;
  status?: TvStatus;
  state: AppState;
  options: ReturnType<typeof contentOptions>;
  onSet: (c: ContentRef) => void;
  onResume: () => void;
}) {
  const effective = status?.effective ?? tv.defaultContent;
  const health = healthOf(tv, status);
  return (
    <>
      <div className="c-card">
        <KeyValue label="Showing">{contentLabel(effective, state)}</KeyValue>
        <KeyValue label="Chosen by">{chosenBy(status)}</KeyValue>
        <KeyValue label="Status"><HealthWord health={health} /></KeyValue>
        {tv.room && <KeyValue label="Room">{tv.room}</KeyValue>}
        {health.why && <div className="warn-banner"><IconAlert size={18} /><div className="warn-banner__body">{health.why}</div></div>}
      </div>
      <div className="c-card">
        <h3>Choose what it shows</h3>
        <ContentPicker options={options} value={effective} onChange={onSet} />
        {status?.source === 'override' && (
          <button className="btn btn--sm" style={{ marginBlockStart: 'var(--pad)' }} onClick={onResume}><IconRefresh size={14} /> Back to schedule</button>
        )}
      </div>
    </>
  );
}

function ScreenConnection({ tv, device, showing, state, onCopy }: {
  tv: Tv;
  /** the Raspberry Pi driving this screen, when it is one. Absent for every other kind. */
  device?: PiDeviceInfo;
  showing: ContentRef;
  state: AppState;
  /** Resolves true once the link is really on the clipboard — "Copied" is shown only then. */
  onCopy: (url: string) => Promise<boolean>;
}) {
  const [copied, setCopied] = useState(false);
  const [copiedPublic, setCopiedPublic] = useState(false);

  /**
   * Is this screen installing right now?
   *
   * True from when the panel asked until either the version it reports changes — which is the real
   * answer, and comes from the device — or enough time has passed that we should stop claiming it.
   */
  const UPDATE_WINDOW_MS = 6 * 60_000;
  const updating = !!device?.updateAskedAt && Date.now() - device.updateAskedAt < UPDATE_WINDOW_MS && !device.upToDate;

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
  // This used to print one anyway, because it fell through to the RTSP branch: a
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
  const localUrl = `${shareAddress()}/s/${tv.webToken ?? ''}`;
  const url = isWeb ? localUrl : `rtsp://${location.hostname}:${state.rtsp.port}/${tv.id}`;
  const localHost = /^(localhost|127\.|0\.0\.0\.0|::1|\[)/.test(location.hostname);

  return (
    <div className="c-card c-card__acts">
      <KeyValue label="Type">{KIND[kindOf(tv)]}</KeyValue>
      {isPi ? (
        // No stream link, because there is nothing to connect to: a Pi draws the timetable itself and
        // opens cameras itself, so the server never publishes a stream for it.
        //
        // Facts about a device somebody has to go and find. On a STANDALONE screen the panel is
        // that device, so "address unknown · agent ?" is the screen failing to recognise itself,
        // which is worse than saying nothing. Shown only when the facts were actually fetched.
        device ? (
          <>
            <KeyValue label="Checking in"><span className={device.online ? 'c-ok' : 'c-bad'}>{device.online ? 'Yes' : 'No'}</span></KeyValue>
            <KeyValue label="Address">{device.ip || 'Not known'}</KeyValue>
            {device.net && <KeyValue label="Network"><NetBadge net={device.net} /></KeyValue>}
            {/* "Installing" is its own state: a reinstall takes over two minutes, and for all of that the
                version still reads as the old one, which looks like a button that did nothing. */}
            <KeyValue label="Screen software">
              {device.agentVersion || 'Not known'}
              {device.agentVersion && (updating
                ? <span className="c-warn"> · installing…</span>
                : <span className={device.upToDate ? 'c-ok' : 'c-warn'}>{device.upToDate ? ' · up to date' : ' · update available'}</span>)}
            </KeyValue>
          </>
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
      {isWeb && showing.kind === 'source' && state.sources.find((x) => x.id === showing.id)?.mode === 'normalize' && (
        <div className="hint c-warn">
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
 * This lives inside "Add a screen" rather than beside the list, because that is what it is —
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
 * One request for the page rather than one per screen, and it does not run at all unless a Pi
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
        style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', color: weak ? 'var(--warn)' : undefined }}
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
    // Same cadence the device checks in at, so online here means what it says.
    const t = setInterval(() => void load(), 10_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [anyPi]);
  return null;
}

function NoDirectAddress({ what }: { what: string }) {
  return <>To use {what}, open Display on its own instead of inside the OpenMasjidOS page. A Raspberry Pi cannot use the address of this page.</>;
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
  useUnsavedForm(code, name, address, piPassword, linkName);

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
  // In the dashboard's page this page's own address is no use to a Pi, and a wrong one gives a screen that never
  // connects, so without the right one nothing is offered.
  const server = directAddress();
  const { command: installCmd, insecureFirstHop } = installCommand(server);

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
      // Only when it is not this page's own: that one the server works out itself, tunnel path and all.
      await api.piLink(address.trim(), piPassword, linkName.trim(), new URL(server).origin === location.origin ? undefined : server);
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
        {server ? 'On a Raspberry Pi running Raspberry Pi OS Lite, run this once:' : <NoDirectAddress what="the command for a new Raspberry Pi" />}
      </p>
      {server && <div className="rtsp-box" style={{ marginBlockEnd: '0.5rem' }}>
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
      </div>}
      {server && insecureFirstHop && (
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
        {!server && <p className="hint" style={{ margin: '0.6rem 0' }}><NoDirectAddress what="this" /></p>}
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
          disabled={linkBusy || !server || !address.trim() || !piPassword}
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
  useUnsavedForm(name, room, content, kind, rotate);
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
