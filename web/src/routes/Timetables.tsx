// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '../api';
import { BASE, withBase } from '../base';
import type { AppState, Timetable, IqamahRule, IqamahConfig, IqamahYear, IqamahScheduleEntry, Hotspot, Announcements, Ticker, TickerMessage, SalahHadith, SalahBlackout, HadithItem, ProhibitedNotice, IqamahCountdown, IqamahChangeNotice, AdhanOffsets, AdhanPopup, TimetableWidget, MasjidProfile } from '../types';
import { Modal, OmosLink, useUnsaved, Field, Toggle, Spinner, IconPlus, IconEdit, IconTrash, IconCopy, IconClock, IconExpand, IconCalendar, IconCheck, IconDownload, copyText, useToast } from '../ui';
import { browserZone, zoneProblem } from '../timezones';
import { TimezonePicker } from '../TimezonePicker';
import { readImageForUpload } from '../image';
import { useCaps } from '../capabilities';
import { QrSlides } from './QrSlides';
import { forgetParam, type Jump } from '../jump';
import { DataTable, DetailPanel, KeyValue, Page, useOpenRow } from '../console';

interface Props {
  state: AppState;
  refetch: () => Promise<void>;
}

const METHODS = ['MWL', 'ISNA', 'Egypt', 'Makkah', 'Karachi', 'Custom'] as const;
export function Timetables({ state, refetch, jump }: Props & { jump?: Jump }) {
  const toast = useToast();
  const [confirm, setConfirm] = useState<Timetable | null>(null);
  const [tick, setTick] = useState(0);
  const [creating, setCreating] = useState(false);
  const os = useMasjidProfile(state.omosBase);

  const openRow = useOpenRow(jump?.id);
  const shown = state.timetables.find((t) => t.id === openRow.id);

  // The full-screen editor (?edit=<id>), in this tab.
  const openEditor = (id: string, isNew = false) => window.open(`${window.location.pathname}?edit=${id}${isNew ? '&new=1' : ''}`, '_self');
  const createNew = async () => {
    setCreating(true);
    try {
      const body = formBody(toForm(null, state));
      // Only this browser's guess at the time zone, and OpenMasjidOS knows better: left empty here, for
      // the editor to fill in where the admin sees it and saves it.
      if (os?.timezone && !state.timetables[0]?.timezone && !state.settings.scheduleTimezone) body.timezone = '';
      const created = await api.createTimetable(body);
      await refetch();
      setTick((n) => n + 1);
      openEditor(created.id, true);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not create the timetable.', 'error');
    } finally {
      setCreating(false);
    }
  };

  // Refresh the previews periodically.
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 20000);
    return () => clearInterval(t);
  }, []);

  const remove = async (tt: Timetable) => {
    try {
      await api.deleteTimetable(tt.id);
      setConfirm(null);
      await refetch();
      toast('Timetable removed.');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not remove the timetable.', 'error');
    }
  };

  const [dupId, setDupId] = useState<string | null>(null);
  const duplicate = async (tt: Timetable) => {
    setDupId(tt.id);
    try {
      const copy = await api.duplicateTimetable(tt.id);
      await refetch();
      setTick((n) => n + 1);
      toast('Duplicated — opening the copy to edit.');
      openEditor(copy.id); // jump straight into the copy so the small tweak is one step
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not duplicate the timetable.', 'error');
    } finally {
      setDupId(null);
    }
  };

  const preview = (tt: Timetable) => withBase(`/api/preview/${tt.id}?v=${tick}`);
  const needs = (tt: Timetable) => (tt.latitude == null || tt.longitude == null ? 'Location needed' : !tt.timezone ? 'Time zone needed' : '');
  const times = (tt: Timetable) => (needs(tt) ? <span className="c-warn">{needs(tt)}</span> : `${tt.method} · Asr ${tt.asrMadhab}`);

  return (
    <>
      <Page
        title="Timetables"
        sub="The prayer times your screens show. Make one for each look you need, then open it to change it."
        action={<button className="btn btn--primary" disabled={creating} onClick={createNew}>{creating ? <Spinner /> : <IconPlus size={16} />} New timetable</button>}
        panel={shown && (
          <DetailPanel
            key={shown.id}
            id={shown.id}
            title={shown.name}
            jumped={openRow.jumped}
            onClose={openRow.close}
            tabs={[{ label: 'Overview', body: (
              <>
                <PreviewImg src={preview(shown)} portrait={shown.orientation === 'portrait'} alt={`Preview of ${shown.name}`} />
                <div className="c-card">
                  <KeyValue label="Prayer times">{times(shown)}</KeyValue>
                  <KeyValue label="Time zone">{shown.timezone || 'Not set'}</KeyValue>
                  <KeyValue label="Shape">{shown.orientation === 'portrait' ? 'Portrait' : 'Landscape'}</KeyValue>
                </div>
                <div className="c-card__acts">
                  <button className="btn btn--primary" onClick={() => openEditor(shown.id)}><IconEdit size={16} /> Edit</button>
                  <button className="btn" disabled={dupId === shown.id} onClick={() => duplicate(shown)}>{dupId === shown.id ? <Spinner /> : <IconCopy size={16} />} Duplicate</button>
                  <button className="btn" onClick={() => setConfirm(shown)}><IconTrash size={16} /> Delete</button>
                </div>
              </>
            ) }]}
          />
        )}
      >
        {state.timetables.length === 0 ? (
          <div className="empty-state">
            <div className="empty-art"><IconClock size={56} /></div>
            <h3>No timetables yet</h3>
            <p>Make one with your masjid’s name, location and Iqamah times. Then choose it on the Screens page.</p>
            <button className="btn btn--primary" disabled={creating} onClick={createNew}><IconPlus size={16} /> Create your first timetable</button>
          </div>
        ) : (
          <DataTable
            label="Timetables"
            rows={state.timetables}
            open={shown?.id}
            onOpen={openRow.show}
            columns={[
              { head: 'Name', cell: (tt) => <><img className="c-thumb" src={preview(tt)} alt="" /><bdi>{tt.name}</bdi></> },
              { head: 'Prayer times', cell: (tt) => <span>{times(tt)}</span> },
              { head: 'Time zone', kind: 'wide', cell: (tt) => <span>{tt.timezone || 'Not set'}</span> },
              { head: 'Actions', kind: 'acts', cell: (tt) => <button className="btn btn--sm" aria-label={`Edit ${tt.name}`} onClick={() => openEditor(tt.id)}>Edit</button> },
            ]}
          />
        )}
      </Page>

      <Modal
        open={!!confirm}
        onClose={() => setConfirm(null)}
        title={`Delete ${confirm?.name ?? 'timetable'}?`}
        footer={
          <>
            <button className="btn" onClick={() => setConfirm(null)}>Cancel</button>
            <button className="btn btn--danger" onClick={() => confirm && remove(confirm)}>Delete</button>
          </>
        }
      >
        <p className="muted">Any screen set to this timetable will show nothing until you pick another.</p>
      </Modal>
    </>
  );
}

type Form = Omit<Timetable, 'latitude' | 'longitude'> & { latitude: string; longitude: string };

export function toForm(tt: Timetable | null, state: AppState): Form {
  if (tt) {
    // A FIXED Iqamah time is shown as it stands today: once a scheduled change has taken effect,
    // the "Iqamah times" table shows the changed time, not the one typed before it. The server
    // reads the form back the same way (`keepRuleUnderSchedule`), so saving this unchanged is
    // not an edit, and changing it changes the time from now on.
    const now = scheduledToday(tt);
    const iqamah = { ...tt.iqamah };
    for (const k of SCHEDULED_PRAYERS) {
      const t = now[k];
      if (t && iqamah[k].mode === 'fixed') iqamah[k] = { ...iqamah[k], fixed: t };
    }
    return { ...tt, iqamah, latitude: tt.latitude == null ? '' : String(tt.latitude), longitude: tt.longitude == null ? '' : String(tt.longitude) };
  }
  // A second timetable is the same masjid's, so it starts with what the first one already knows. Its
  // Iqamah times are not copied: "Duplicate" does that. The server brings the logo over.
  const first = state.timetables[0] as Timetable | undefined;
  return {
    id: '', name: 'New timetable', themeId: 'emerald', accent: undefined, textColor: '',
    orientation: 'landscape', quality: state.settings.defaultQuality, layout: 'modern', layoutCarousel: false, simpleBg: '',
    masjidName: first?.masjidName ?? 'Our Masjid',
    location: first?.location ?? '',
    latitude: String(first?.latitude ?? ''), longitude: String(first?.longitude ?? ''),
    method: first?.method ?? 'MWL', fajrAngle: first?.fajrAngle ?? 18, ishaAngle: first?.ishaAngle ?? 17,
    asrMadhab: first?.asrMadhab ?? 'Hanafi', adhanOffsets: first?.adhanOffsets,
    timezone: first?.timezone || state.settings.scheduleTimezone || browserZone(),
    timeFormat: first?.timeFormat ?? '12h', language: first?.language ?? 'en', hijriOffset: first?.hijriOffset ?? 0, gregorianOffset: 0,
    iqamah: { fajr: { mode: 'offset', offset: 20 }, dhuhr: { mode: 'offset', offset: 10 }, asr: { mode: 'offset', offset: 10 }, maghrib: { mode: 'offset', offset: 5 }, isha: { mode: 'offset', offset: 10 } },
    jumuah: ['13:30'], showSunrise: true, ishraqMinutes: 0, linkedTo: '', sound: { adhan: false, iqamah: false, adhanClip: '', iqamahClip: '' }, showCountdown: true, showDates: true, showLogo: true, showSeconds: false, secondsStyle: 'stacked', showFooter: true, showCelestial: true, showName: true,
    backgroundImage: '', logoImage: '', footerNote: '', tickerSpeed: 5, createdAt: '',
  };
}

const SCHEDULED_PRAYERS = ['fajr', 'dhuhr', 'asr', 'isha'] as const;

/** The time each daily prayer's latest scheduled change gives it today — `resolveSchedule` on the
 *  server, for the one date the panel needs. */
function scheduledToday(tt: Timetable): Partial<Record<(typeof SCHEDULED_PRAYERS)[number], string>> {
  const today = todayIn(tt.timezone);
  const out: Partial<Record<(typeof SCHEDULED_PRAYERS)[number], string>> = {};
  const byDate = [...(tt.iqamahSchedule ?? [])].sort((a, b) => a.from.localeCompare(b.from));
  for (const e of byDate) {
    if (e.from > today) break;
    for (const k of SCHEDULED_PRAYERS) if (e[k]) out[k] = e[k];
  }
  return out;
}

/**
 * The "Iqamah times" list after the schedule changes under it, from `before` to `after`.
 *
 * A fixed time still showing what the OLD schedule gave today (or the stored rule, where no change
 * applied) moves to what the NEW one gives; one the admin has typed over is theirs and stays. Left
 * alone, the next "Save changes" read the stale time as an edit and wrote it back over the change.
 */
export function followSchedule(form: IqamahConfig, tt: Timetable, before: IqamahScheduleEntry[], after: IqamahScheduleEntry[]): IqamahConfig {
  const was = scheduledToday({ ...tt, iqamahSchedule: before });
  const now = scheduledToday({ ...tt, iqamahSchedule: after });
  const out = { ...form };
  for (const k of SCHEDULED_PRAYERS) {
    const base = tt.iqamah[k];
    if (base.mode !== 'fixed' || out[k].mode !== 'fixed') continue;
    if (out[k].fixed === (was[k] ?? base.fixed)) out[k] = { ...out[k], fixed: now[k] ?? base.fixed };
  }
  return out;
}

/** Form → a timetable body for save/preview. The coordinates go as they were typed: the server
 *  reads the number, and can only refuse "40.7N" if it is told about it. */
export function formBody(f: Form): Partial<Timetable> {
  return { ...f, latitude: f.latitude.trim() || null, longitude: f.longitude.trim() || null } as unknown as Partial<Timetable>;
}

/** What OpenMasjidOS knows about this masjid, or null: standalone, too old to say, or not answering. */
function useMasjidProfile(omosBase: string): MasjidProfile | null {
  const [os, setOs] = useState<MasjidProfile | null>(null);
  useEffect(() => {
    if (omosBase) void api.masjidProfile().then((r) => setOs(r.masjid), () => {});
  }, [omosBase]);
  return os;
}

/** A NEW timetable's empty fields, filled from OpenMasjidOS. In the form only: the admin sees them
 *  marked, and saves them. "Our Masjid" is the name a timetable has before anybody gives it one. */
function fillFrom(f: Form, os: MasjidProfile): Form {
  const out = { ...f };
  if (os.name && (!f.masjidName.trim() || f.masjidName === 'Our Masjid')) out.masjidName = os.name;
  if (os.address && !f.location.trim()) out.location = os.address;
  if (os.timezone && !f.timezone) out.timezone = os.timezone;
  if (os.latitude != null && !f.latitude.trim() && !f.longitude.trim()) {
    out.latitude = String(os.latitude);
    out.longitude = String(os.longitude);
  }
  return out;
}

/** The two coordinates as one value to compare and show, '' unless both are there. */
const place = (lat: string | number | null | undefined, lng: string | number | null | undefined): string =>
  String(lat ?? '').trim() && String(lng ?? '').trim() ? `${Number(lat)}, ${Number(lng)}` : '';

/** Under a field OpenMasjidOS also knows: says the value came from there, or offers it. */
function FromOs({ what, os, now, saved, onUse }: { what: string; os: string; now: string; saved: string; onUse: () => void }) {
  if (!os || (os === now && os === saved)) return null;
  return (
    <p className="hint" style={{ marginBlockEnd: '0.6rem' }}>
      <b>{what}:</b>{' '}
      {os === now ? 'Filled in from OpenMasjidOS. It is kept when you save.' : (
        <>OpenMasjidOS has “{os}”. <button type="button" className="btn btn--ghost btn--sm" aria-label={`Use this ${what.toLowerCase()}`} onClick={onUse}>Use this</button></>
      )}
    </p>
  );
}

type EditorTab = 'general' | 'salah' | 'appearance' | 'during' | 'announce' | 'sharing';

// `fullPage` is accepted (App passes it) but the editor is now always a full-page layout.
export function TimetableEditor({ state, tt, onClose, onSaved }: { state: AppState; tt: Timetable | null; onClose: () => void; onSaved: () => void; fullPage?: boolean }) {
  const caps = useCaps();
  const toast = useToast();
  const [f, setF] = useState<Form>(() => toForm(tt, state));
  // The form as the server has it. A picture, a sound or a scheduled change is kept as it is made, so it goes in both.
  const [kept, setKept] = useState(f);
  const setBoth = (change: (p: Form) => Form) => { setF(change); setKept(change); };
  useUnsaved(JSON.stringify(f) !== JSON.stringify(kept));
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<EditorTab>(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    return (['general', 'salah', 'appearance', 'during', 'announce', 'sharing'] as const).includes(t as EditorTab) ? (t as EditorTab) : 'general';
  });
  const [previewOpen, setPreviewOpen] = useState(true);
  // Empty = live "today". Set to a YYYY-MM-DD to preview the screen as it will look that day,
  // so per-day Iqamah changes (set in the calendar below) are verifiable before the day arrives.
  const [previewDate, setPreviewDate] = useState('');
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((p) => ({ ...p, [k]: v }));

  // Only a timetable made a moment ago is filled in. One that is in use shows an offer beside each
  // field instead, because its times and time zone are already on the screens.
  const os = useMasjidProfile(state.omosBase);
  const [isNew] = useState(() => new URLSearchParams(window.location.search).get('new') === '1');
  useEffect(() => forgetParam('new'), []);
  useEffect(() => {
    if (os && isNew) setF((p) => fillFrom(p, os));
  }, [os, isNew]);

  // The preview shows the design that is SET, and nothing else.
  //
  // It used to swap every four seconds whenever `layoutCarousel` was on, to demonstrate a
  // five-minute burn-in rotation on the screens. That rotation was removed with the three
  // arrangement presets in v0.37.0 and nothing has read the flag since — so the swap was
  // advertising behaviour the screen does not have. It went unnoticed for as long as it did
  // because the three values it cycled all drew identical pixels; the moment two real designs
  // existed it became a preview flipping between them while the wall showed one.
  //
  // There is no switch for the flag in the editor either, so a timetable can only still carry it
  // from before. Left in the data and ignored here, which is what the renderer does.
  const previewBody = formBody(f);

  const themePrimary = state.themes.find((t) => t.id === f.themeId)?.palette.primary ?? '#22D3EE';
  // What the Simple page's two theme options are tinted with — the same accent the screen uses,
  // so the swatches here show the page the renderer will actually draw. The mixes match
  // `simplePage()` in server/src/render/theme.ts, which is what resolves 'theme-light' /
  // 'theme-dark' at render time; these are only the preview dots, and the stored value is the
  // token, never the colour, so changing the accent moves the real page with it.
  const simpleAccent = f.accent ?? themePrimary;
  const simpleBgIsHex = /^#[0-9a-f]{6}$/i.test(f.simpleBg || '');
  const themeGold = state.themes.find((t) => t.id === f.themeId)?.palette.gold ?? '#D4AF37';

  const save = async () => {
    // An emptied time box sends '' (so does one Backspace while typing). The server used to keep a
    // blank fixed Iqamah as midnight — 12:00 AM on every screen — and to drop a blank Jumu'ah
    // without a word. Say which one is empty instead of saving it.
    const blank = (['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'] as const).find((k) => f.iqamah[k].mode === 'fixed' && !f.iqamah[k].fixed);
    if (blank) return toast(`${PRAYER_TITLE[blank]}'s fixed Iqamah time is empty. Enter a time, or choose “Minutes after Adhan”.`, 'error');
    if (f.jumuah.some((t) => !t)) return toast("A Jumu'ah time is empty. Enter it, or remove it.", 'error');
    const badZone = zoneProblem(f.timezone, !!f.latitude.trim() || !!f.longitude.trim());
    if (badZone) return toast(badZone, 'error');
    setBusy(true);
    try {
      const body = formBody(f);
      if (tt) await api.updateTimetable(tt.id, body);
      else await api.createTimetable(body);
      setKept(f);
      onSaved();
      toast(tt ? 'Timetable saved.' : 'Timetable created.');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save.', 'error');
    } finally {
      // Always clear busy — in the full-page editor there's no unmount to rely on,
      // so the Save button would otherwise stay disabled after the first save.
      setBusy(false);
    }
  };

  const pickBackground = (file: File) => {
    if (!tt) return;
    readImageForUpload(file, 1920)
      .then(async (dataUrl) => {
        const updated = await api.uploadBackground(tt.id, dataUrl);
        setBoth((p) => ({ ...p, backgroundImage: updated.backgroundImage }));
        toast('Background updated.');
      })
      .catch((e) => toast(e instanceof Error ? e.message : 'Could not upload the image.', 'error'));
  };
  const clearBackground = async () => {
    if (!tt) return;
    try {
      await api.removeBackground(tt.id);
      setBoth((p) => ({ ...p, backgroundImage: '' }));
      toast('Background removed.');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not remove the background.', 'error');
    }
  };

  const pickLogo = (file: File) => {
    if (!tt) return;
    readImageForUpload(file, 1024)
      .then(async (dataUrl) => {
        const updated = await api.uploadLogo(tt.id, dataUrl);
        setBoth((p) => ({ ...p, logoImage: updated.logoImage }));
        toast('Logo updated.');
      })
      .catch((e) => toast(e instanceof Error ? e.message : 'Could not upload the logo.', 'error'));
  };
  /** Read the chosen file as a data URL and hand it straight to the server, which decodes it.
   *  No client-side conversion: the browser has no reliable audio decoder to resample with. */
  const SLOT_NAME = { adhan: 'Adhan', iqamah: 'Iqamah' } as const;
  // Only the two file names are taken from the reply. The switches on the form may be unsaved, and
  // the stored ones would quietly turn them back.
  const takeClips = (s: Timetable['sound']) =>
    setBoth((p) => ({ ...p, sound: { ...p.sound, adhanClip: s.adhanClip, iqamahClip: s.iqamahClip } }));
  const pickSound = (slot: 'adhan' | 'iqamah', file: File) => {
    if (!tt) return;
    if (file.size > 5_000_000) return toast('That file is too large — please keep it under about 5 MB.', 'error');
    const r = new FileReader();
    r.onerror = () => toast('That file could not be read.', 'error');
    r.onload = async () => {
      try {
        const updated = await api.uploadSound(tt.id, slot, String(r.result ?? ''));
        stopPreview();
        takeClips(updated.sound);
        toast(`${SLOT_NAME[slot]} sound uploaded.`);
      } catch (e) {
        toast(e instanceof Error ? e.message : 'Could not upload the sound.', 'error');
      }
    };
    r.readAsDataURL(file);
  };
  const clearSound = async (slot: 'adhan' | 'iqamah') => {
    if (!tt) return;
    try {
      const updated = await api.removeSound(tt.id, slot);
      stopPreview();
      takeClips(updated.sound);
      toast(`${SLOT_NAME[slot]} is back to the built-in beep.`);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not remove the sound.', 'error');
    }
  };

  // Listening to a sound here, in the browser. One at a time: Play on the other slot stops this one.
  const [playing, setPlaying] = useState<'adhan' | 'iqamah' | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const stopPreview = () => {
    audioRef.current?.pause();
    audioRef.current = null;
    setPlaying(null);
  };
  useEffect(() => () => audioRef.current?.pause(), []); // leaving the editor stops it
  const preview = (slot: 'adhan' | 'iqamah') => {
    if (!tt) return;
    const was = playing;
    stopPreview();
    if (was === slot) return;
    const a = new Audio(api.soundUrl(tt.id, slot, f.sound[slot === 'adhan' ? 'adhanClip' : 'iqamahClip']));
    const failed = () => {
      if (audioRef.current !== a) return;
      stopPreview();
      toast('That sound could not be played here.', 'error');
    };
    a.onended = () => audioRef.current === a && stopPreview();
    a.onerror = failed;
    audioRef.current = a;
    setPlaying(slot);
    a.play().catch(failed);
  };

  const clearLogo = async () => {
    if (!tt) return;
    try {
      await api.removeLogo(tt.id);
      setBoth((p) => ({ ...p, logoImage: '' }));
      toast('Logo removed.');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not remove the logo.', 'error');
    }
  };

  // Click-to-edit in the live preview: rename a prayer, the masjid name or footer.
  const editLabel = (id: string, value: string) => {
    if (id === 'masjidName') set('masjidName', value || 'Our Masjid');
    else if (id === 'location') set('location', value);
    else if (id === 'footerNote') set('footerNote', value);
    else if (id.startsWith('label.')) {
      const key = id.slice(6);
      setF((p) => {
        const labels = { ...(p.labels ?? {}) };
        const v = value.trim();
        if (v) labels[key] = v;
        else delete labels[key];
        return { ...p, labels: Object.keys(labels).length ? labels : undefined };
      });
    }
  };

  // The per-day Iqamah overrides — ONE map keyed "MM-DD", set by CSV import/export (the rare
  // masjid whose iqamah differs every single day). Managed only via the dedicated iqamah-csv
  // endpoints (the normal form save never touches iqamahYear). Scheduled "from this date"
  // changes live separately in iqSchedule below and cover the common case.
  const [iqYear, setIqYear] = useState<IqamahYear>(() => JSON.parse(JSON.stringify(tt?.iqamahYear ?? {})));
  const iqCount = Object.keys(iqYear).length;
  const csvActive = iqCount > 0; // any per-day overrides win over the per-prayer rules

  // The scheduled "from this date onward" Iqamah changes — the recommended way to change
  // times a few times a year (they hold until the next change). Persisted via its own
  // endpoint; the server returns the cleaned, date-sorted list we mirror locally.
  const [iqSchedule, setIqSchedule] = useState<IqamahScheduleEntry[]>(() => JSON.parse(JSON.stringify(tt?.iqamahSchedule ?? [])));
  const saveIqSchedule = async (next: IqamahScheduleEntry[]): Promise<IqamahScheduleEntry[]> => {
    if (!tt) return next;
    const r = await api.saveIqamahSchedule(tt.id, next);
    /**
     * The "Iqamah times" list shows a fixed time as the schedule has it today (`toForm`). One still
     * showing the OLD schedule's answer has to move with the schedule: left alone, the next "Save
     * changes" read it as an edit and wrote it back over the change just made — or, with the change
     * removed, stored it as the prayer's own time for good. A time the admin has typed over is
     * theirs, and is left as it is.
     */
    setBoth((p) => ({ ...p, iqamah: followSchedule(p.iqamah, tt, iqSchedule, r.schedule) }));
    setIqSchedule(r.schedule);
    return r.schedule; // the server-cleaned list — the editor re-syncs to it (drops empty rows)
  };
  // A schedule saved somewhere else while this editor is open — another tab, another admin, a
  // WhatsApp change — arrives as a new `tt`. Saving the whole list from the copy taken when the
  // editor opened would delete it, so the editor follows the stored list.
  const storedSchedule = JSON.stringify(tt?.iqamahSchedule ?? []);
  useEffect(() => setIqSchedule(JSON.parse(storedSchedule)), [storedSchedule]);
  // The downloadable poster for the next scheduled change.
  //
  // Fetched rather than linked with a plain <a download>: the endpoint answers 404 + JSON
  // when there is nothing scheduled ahead, and a bare link would hand the admin a browser
  // error page (or silently save a file containing JSON) instead of saying so.
  const [posterBusy, setPosterBusy] = useState(false);
  const downloadChangeImage = async () => {
    if (!tt) return;
    setPosterBusy(true);
    try {
      const res = await fetch(api.iqamahChangeImageUrl(tt.id));
      if (!res.ok) {
        const msg = await res.json().then((j) => (j as { error?: string }).error).catch(() => null);
        throw new Error(msg || 'Could not make the announcement image.');
      }
      const blob = await res.blob();
      // Take the filename the server chose (it carries the masjid name and today's date).
      const cd = res.headers.get('content-disposition') || '';
      const named = /filename="([^"]+)"/.exec(cd)?.[1];
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = named || 'iqamah-change.png';
      document.body.appendChild(a);
      a.click();
      a.remove();
      // Revoking immediately can cancel the download in some browsers; a tick is enough.
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not make the announcement image.', 'error');
    } finally {
      setPosterBusy(false);
    }
  };

  const importCsv = (file: File) => {
    if (!tt) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const r = await api.importIqamahCsv(tt.id, String(reader.result));
        setIqYear(r.data);
        toast(`Imported Iqamah times for ${r.rows} day${r.rows === 1 ? '' : 's'}.`);
        if (r.errors.length) toast(`${r.errors.length} line(s) were skipped.`, 'error');
      } catch (e) {
        toast(e instanceof Error ? e.message : 'Could not read that CSV.', 'error');
      }
    };
    reader.onerror = () => toast('Could not read that file.', 'error');
    reader.readAsText(file);
  };
  const clearCsv = async () => {
    if (!tt) return;
    try {
      await api.clearIqamahCsv(tt.id);
      setIqYear({});
      toast('Reverted to your Iqamah rules.');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not clear the CSV.', 'error');
    }
  };

  // ── Announcement slideshow + ticker (local form state; images via endpoints) ──
  const ann: Announcements = f.announcements ?? { enabled: false, images: [], start: '', end: '', everySeconds: 60, forSeconds: 20, imageSeconds: 8 };
  const setAnn = (patch: Partial<Announcements>) => set('announcements', { ...ann, ...patch });
  const addAnnImage = (file: File) => {
    if (!tt) return;
    readImageForUpload(file, 1920)
      .then(async (dataUrl) => {
        const u = await api.uploadAnnouncement(tt.id, dataUrl, file.name);
        setAnn({ images: u.announcements?.images ?? ann.images });
        toast('Image added.');
      })
      .catch((e) => toast(e instanceof Error ? e.message : 'Could not upload the image.', 'error'));
  };
  const removeAnnImage = async (fileName: string) => {
    if (!tt) return;
    try {
      const u = await api.removeAnnouncement(tt.id, fileName);
      setAnn({ images: u.announcements?.images ?? ann.images.filter((x) => x !== fileName) });
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not remove the image.', 'error');
    }
  };

  const tk: Ticker = f.ticker ?? { enabled: false, messages: [] };
  const setTk = (patch: Partial<Ticker>) => set('ticker', { ...tk, ...patch });
  const addMsg = () => setTk({ messages: [...tk.messages, { id: `m${Date.now()}`, text: '', start: '', end: '' }] });
  const setMsg = (i: number, patch: Partial<TickerMessage>) => setTk({ messages: tk.messages.map((mm, j) => (j === i ? { ...mm, ...patch } : mm)) });
  const delMsg = (i: number) => setTk({ messages: tk.messages.filter((_, j) => j !== i) });

  // ── During-salah hadith + prohibited-time notice + pre-Iqamah countdown ──
  const sh: SalahHadith = f.salahHadith ?? { enabled: false, minutes: 10, items: [] };
  const setSh = (patch: Partial<SalahHadith>) => set('salahHadith', { ...sh, ...patch });
  const addHadith = () => setSh({ items: [...sh.items, { ar: '', en: '' }] });
  const setHadith = (i: number, patch: Partial<HadithItem>) => setSh({ items: sh.items.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const delHadith = (i: number) => setSh({ items: sh.items.filter((_, j) => j !== i) });
  // Built-in ahadith: all on unless their id is in disabledDefaults.
  const disabledDefaults = sh.disabledDefaults ?? [];
  const defaultOn = (id: string) => !disabledDefaults.includes(id);
  const toggleDefault = (id: string, on: boolean) =>
    setSh({ disabledDefaults: on ? disabledDefaults.filter((x) => x !== id) : [...disabledDefaults, id] });
  const setAllDefaults = (on: boolean) =>
    setSh({ disabledDefaults: on ? [] : state.hadithDefaults.map((h) => h.id) });
  const defaultsOnCount = state.hadithDefaults.filter((h) => defaultOn(h.id)).length;
  // Per-built-in salah targeting: the admin's override (may be empty = "all") or, if none, the
  // shipped targeting from the built-in itself.
  const defaultPrayersMap = sh.defaultPrayers ?? {};
  const prayersForDefault = (id: string, shipped?: string[]) => defaultPrayersMap[id] ?? shipped ?? [];
  const setDefaultPrayers = (id: string, keys: string[]) => setSh({ defaultPrayers: { ...defaultPrayersMap, [id]: keys } });
  // During-salah screen mode: 'normal' (keep showing times), 'hadith' (the overlay below),
  // or 'blackout' (a completely black screen). Blackout and hadith are mutually exclusive,
  // so choosing one turns the other off.
  const bo: SalahBlackout = f.salahBlackout ?? { enabled: false, minutes: sh.minutes };
  const setBo = (patch: Partial<SalahBlackout>) => set('salahBlackout', { ...bo, ...patch });
  const salahMode: 'normal' | 'hadith' | 'blackout' = bo.enabled ? 'blackout' : sh.enabled ? 'hadith' : 'normal';
  const setSalahMode = (mode: 'normal' | 'hadith' | 'blackout') => {
    setSh({ enabled: mode === 'hadith' });
    setBo({ enabled: mode === 'blackout' });
  };
  const pn: ProhibitedNotice = f.prohibitedNotice ?? { enabled: false, minutes: 10 };
  const setPn = (patch: Partial<ProhibitedNotice>) => set('prohibitedNotice', { ...pn, ...patch });
  const ic: IqamahCountdown = f.iqamahCountdown ?? { enabled: false, minutes: 5 };
  const setIc = (patch: Partial<IqamahCountdown>) => set('iqamahCountdown', { ...ic, ...patch });
  const icn: IqamahChangeNotice = f.iqamahChangeNotice ?? { enabled: false, daysBefore: 7 };
  const setIcn = (patch: Partial<IqamahChangeNotice>) => set('iqamahChangeNotice', { ...icn, ...patch });
  const ao: AdhanOffsets = f.adhanOffsets ?? {};
  const setAo = (k: keyof AdhanOffsets, v: number) => set('adhanOffsets', { ...ao, [k]: v });
  const apop: AdhanPopup = f.adhanPopup ?? { enabled: false, seconds: 15 };
  const setApop = (patch: Partial<AdhanPopup>) => set('adhanPopup', { ...apop, ...patch });
  const snd = f.sound ?? { adhan: false, iqamah: false, adhanClip: '', iqamahClip: '' };
  const setSnd = (patch: Partial<typeof snd>) => set('sound', { ...snd, ...patch });
  const wg: TimetableWidget = f.widget ?? { enabled: false };
  const setWg = (patch: Partial<TimetableWidget>) => set('widget', { ...wg, ...patch });

  const general = (
    <>
      <div className="card section">
        <h3 className="section-title">Masjid & identity</h3>
        <div className="grid2">
          <Field label="Name (for you)" hint="A private label for this list — e.g. “Main hall” or “Women's section”. Never shown on screen."><input className="input" value={f.name} onChange={(e) => set('name', e.target.value)} /></Field>
          <Field label="Masjid name (on screen)" hint="Shown in the header. Tip: you can also click it in the preview above to edit it in place."><input className="input" value={f.masjidName} onChange={(e) => set('masjidName', e.target.value)} /></Field>
        </div>
        <FromOs what="Masjid name" os={os?.name ?? ''} now={f.masjidName} saved={tt?.masjidName ?? ''} onUse={() => set('masjidName', os!.name)} />
        <Field label="Location (under the name)" hint="A subtitle under the masjid name, e.g. Lansdale, Pennsylvania. Leave blank to hide it."><input className="input" value={f.location} onChange={(e) => set('location', e.target.value)} /></Field>
        <FromOs what="Location" os={os?.address ?? ''} now={f.location} saved={tt?.location ?? ''} onUse={() => set('location', os!.address)} />
      </div>

      <div className="card section">
        <h3 className="section-title">Location & time zone</h3>
        <p className="hint" style={{ marginBlockStart: 0 }}>Prayer times are calculated on the device from your coordinates — no internet needed.</p>
        <Field
          label="Prayer times"
          hint="Keep one timetable's times and have the others follow it, so you only edit them once. A followed timetable's own location, calculation, Iqamah, Jumu'ah and Adhan-delay settings are replaced by the one it follows — everything about how it LOOKS stays its own. A timetable that already follows another cannot itself be followed."
        >
          <select
            className="select"
            value={f.linkedTo}
            onChange={(e) => set('linkedTo', e.target.value)}
          >
            <option value="">Its own (this timetable sets its own times)</option>
            {state.timetables
              .filter((o) => o.id !== tt?.id && !o.linkedTo)
              .map((o) => (
                <option key={o.id} value={o.id}>{`Follow "${o.name}"`}</option>
              ))}
          </select>
          {f.linkedTo && <p className="hint" style={{ marginBlockStart: '0.4rem' }}>Saving will replace this timetable's times with that one's.</p>}
        </Field>
        <div className="grid2">
          <Field label="Latitude" hint="Your masjid's latitude, e.g. 40.748222. Use the lookup link below if you're not sure."><input className="input" inputMode="decimal" value={f.latitude} onChange={(e) => set('latitude', e.target.value)} /></Field>
          <Field label="Longitude" hint="Your masjid's longitude, e.g. -73.891075."><input className="input" inputMode="decimal" value={f.longitude} onChange={(e) => set('longitude', e.target.value)} /></Field>
        </div>
        {!f.linkedTo && (
          <FromOs
            what="Latitude and longitude"
            os={place(os?.latitude, os?.longitude)}
            now={place(f.latitude, f.longitude)}
            saved={place(tt?.latitude, tt?.longitude)}
            onUse={() => setF((p) => ({ ...p, latitude: String(os!.latitude), longitude: String(os!.longitude) }))}
          />
        )}
        <p className="hint" style={{ marginBlockStart: '-0.2rem', marginBlockEnd: '0.6rem' }}>
          Don't know yours?{' '}
          <a href="https://www.latlong.net/convert-address-to-lat-long.html" target="_blank" rel="noopener noreferrer">Look up your address →</a>
        </p>
        {/* Past about 48.5° the sun stays within 18° of the horizon on midsummer nights, and the
            engine falls back to the middle of the night for both prayers. */}
        {Math.abs(Number(f.latitude)) > 48.5 && (
          <p className="form-error" role="alert">
            This far from the equator, the sky does not get fully dark on some summer nights. On those nights this app shows
            both Fajr and Isha in the middle of the night. Check them against your masjid’s own timetable.
          </p>
        )}
        <div className="grid2">
          <Field label="Time zone" hint="Pick the closest city/zone so the clock and times match your local time.">
            <TimezonePicker value={f.timezone} blank="Choose your time zone" onChange={(z) => set('timezone', z)} />
          </Field>
          <Field label="Clock format" hint="How the big clock and times read: 12-hour (with AM/PM) or 24-hour.">
            <select className="select" value={f.timeFormat} onChange={(e) => set('timeFormat', e.target.value as Form['timeFormat'])}>
              <option value="12h">12-hour</option>
              <option value="24h">24-hour</option>
            </select>
          </Field>
        </div>
        {!f.linkedTo && (
          <FromOs what="Time zone" os={os?.timezone ?? ''} now={f.timezone} saved={tt?.timezone ?? ''} onUse={() => set('timezone', os!.timezone)} />
        )}
      </div>

      <div className="card section">
        <h3 className="section-title">Dates & language</h3>
        <Field label="Language (dates & labels)" hint="Sets the language of the dates and on-screen labels. Arabic & Urdu render right-to-left.">
          <select className="select" value={f.language} onChange={(e) => set('language', e.target.value as Form['language'])}>
            <option value="en">English</option>
            <option value="ar">العربية (Arabic)</option>
            <option value="ur">اردو (Urdu)</option>
          </select>
        </Field>
        <div className="grid2">
          <Field label="Hijri date adjustment" hint="Shift the Islamic (Hijri) date by ±days to match your local moon-sighting.">
            <select className="select" value={f.hijriOffset} onChange={(e) => set('hijriOffset', Number(e.target.value))}>
              {[-3, -2, -1, 0, 1, 2, 3].map((n) => (
                <option key={n} value={n}>{n === 0 ? 'No change' : `${n > 0 ? '+' : ''}${n} day${Math.abs(n) === 1 ? '' : 's'}`}</option>
              ))}
            </select>
          </Field>
          <Field label="Gregorian date adjustment" hint="Shift the Western (Gregorian) date by ±days. Rarely needed — usually leave at 'No change'.">
            <select className="select" value={f.gregorianOffset} onChange={(e) => set('gregorianOffset', Number(e.target.value))}>
              {[-3, -2, -1, 0, 1, 2, 3].map((n) => (
                <option key={n} value={n}>{n === 0 ? 'No change' : `${n > 0 ? '+' : ''}${n} day${Math.abs(n) === 1 ? '' : 's'}`}</option>
              ))}
            </select>
          </Field>
        </div>
      </div>

      <div className="card section">
        <h3 className="section-title">Screen & quality</h3>
        <div className="grid2">
          <Field label="Orientation" hint="Landscape for a normal TV; portrait for a screen turned on its side.">
            <select className="select" value={f.orientation} onChange={(e) => set('orientation', e.target.value as Form['orientation'])}>
              <option value="landscape">Landscape</option>
              <option value="portrait">Portrait</option>
            </select>
          </Field>
          <Field label="Picture quality" hint="720p is lighter and best for a Raspberry Pi; 1080p is sharper but needs more power/bandwidth.">
            <select className="select" value={f.quality} onChange={(e) => set('quality', e.target.value as Form['quality'])}>
              <option value="720p">720p</option>
              <option value="1080p">1080p (Full HD)</option>
            </select>
          </Field>
        </div>
        <div className="grid2">
          <Field label="Bitrate — 720p (kbps)" hint="Video quality at 720p. Higher = sharper but heavier on the network. Blank = default (4000).">
            <input className="input" type="number" min={500} max={20000} step={250} placeholder="4000" value={f.bitrate720 ?? ''} onChange={(e) => set('bitrate720', e.target.value === '' ? undefined : Number(e.target.value))} />
          </Field>
          <Field label="Bitrate — 1080p (kbps)" hint="Video quality at 1080p. Blank = default (8000).">
            <input className="input" type="number" min={500} max={30000} step={250} placeholder="8000" value={f.bitrate1080 ?? ''} onChange={(e) => set('bitrate1080', e.target.value === '' ? undefined : Number(e.target.value))} />
          </Field>
        </div>
      </div>
    </>
  );

  // A timetable that follows another takes ALL of this tab from it (store.ts `SYNCED_FIELDS`), and
  // the server overwrites anything typed here on save. So the tab says so instead of offering
  // controls that would silently do nothing — and the preview above already shows the times it
  // will actually use.
  const followed = f.linkedTo ? state.timetables.find((o) => o.id === f.linkedTo) : undefined;
  const salah = followed ? (
    <div className="card section">
      <h3 className="section-title">These times follow “{followed.name}”</h3>
      <p className="hint" style={{ marginBlockStart: 0 }}>
        This timetable takes its calculation, Iqamah times, Adhan delays, Jumu'ah times and scheduled
        Iqamah changes from “{followed.name}”. Change them there and this screen follows, including on
        the day a scheduled change takes effect. To set times for this timetable on its own, choose
        “Its own” under <b>Prayer times</b> on the General tab.
      </p>
    </div>
  ) : (
    <>
      <div className="card section">
        <h3 className="section-title">Calculation</h3>
        <div className="grid2">
          <Field label="Calculation method" hint="The convention for Fajr/Isha angles used in your region. Choose 'Custom' to set exact angles.">
            <select className="select" value={f.method} onChange={(e) => set('method', e.target.value as Form['method'])}>
              {METHODS.map((m) => <option key={m} value={m}>{m === 'Custom' ? 'Custom (set angles)' : m}</option>)}
            </select>
          </Field>
          <Field label="Asr time" hint="Hanafi Asr starts later (shadow = 2× object); Standard (Shafi'i/Maliki/Hanbali) is earlier (shadow = 1×).">
            <select className="select" value={f.asrMadhab} onChange={(e) => set('asrMadhab', e.target.value as Form['asrMadhab'])}>
              <option value="Hanafi">Hanafi (later)</option>
              <option value="Standard">Standard (Shafi'i/Maliki/Hanbali)</option>
            </select>
          </Field>
        </div>
        {f.method === 'Custom' && (
          <div className="grid2">
            <Field label="Fajr angle (°)" hint="Degrees the sun sits below the horizon at Fajr — your local convention, e.g. 18.">
              <input className="input" type="number" min={0} max={30} step={0.5} value={f.fajrAngle} onChange={(e) => set('fajrAngle', Number(e.target.value))} />
            </Field>
            <Field label="Isha angle (°)" hint="Degrees below the horizon at Isha, e.g. 17.">
              <input className="input" type="number" min={0} max={30} step={0.5} value={f.ishaAngle} onChange={(e) => set('ishaAngle', Number(e.target.value))} />
            </Field>
          </div>
        )}
      </div>

      <div className="card section">
        <h3 className="section-title">Iqamah times</h3>
        <p className="hint" style={{ marginBlockStart: 0 }}>How long after each Adhan the Iqamah is called — a fixed clock time, or “don't show”. <b>Maghrib</b> always follows the calculated sunset time; set its offset (minutes after the Adhan) here — it stays in effect even with a yearly CSV.</p>
        {csvActive && (
          <p className="hint">
            A yearly CSV is in use, so the other per-prayer rules are turned off (Maghrib's still applies). Adjust
            specific days in the calendar above, or <button type="button" onClick={clearCsv} style={{ background: 'none', border: 0, padding: 0, color: 'var(--accent)', textDecoration: 'underline', cursor: 'pointer', font: 'inherit' }}>clear the CSV</button> to use rules again.
          </p>
        )}
        <div className="list">
          {(['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'] as const).map((k) => (
            // Maghrib is never overridden by the CSV (its adhan drifts with sunset), so its
            // offset stays editable here even when a yearly CSV is active.
            <IqamahRow key={k} name={k} rule={f.iqamah[k]} disabled={csvActive && k !== 'maghrib'} onChange={(r) => setF((p) => ({ ...p, iqamah: { ...p.iqamah, [k]: r } as IqamahConfig }))} />
          ))}
        </div>
      </div>

      <div className="card section">
        <h3 className="section-title">Adhan delay</h3>
        <p className="hint" style={{ marginBlockStart: 0 }}>
          Minutes to add to each prayer's calculated Adhan time — for masjids that call the Adhan a few minutes
          after the astronomical time. The displayed Adhan (and any “minutes after Adhan” Iqamah) shifts with it.
        </p>
        <div className="list">
          {(['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'] as const).map((k) => (
            <div className="row-between" key={k} style={{ padding: '0.3rem 0' }}>
              <span className="label" style={{ margin: 0, textTransform: 'capitalize' }}>{k}</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                <input
                  className="input"
                  type="number"
                  min={0}
                  max={60}
                  style={{ width: '5rem' }}
                  value={ao[k] ?? 0}
                  onChange={(e) => setAo(k, Math.max(0, Math.min(60, Number(e.target.value) || 0)))}
                />
                <span className="hint">min</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="card section">
        <h3 className="section-title">Jumu'ah times (Fridays)</h3>
        <p className="hint" style={{ marginBlockStart: 0 }}>Shown as a separate strip every day. Add a second time for a second Jumu'ah.</p>
        <JumuahEditor times={f.jumuah} onChange={(j) => set('jumuah', j)} />
      </div>

      <div className="card section">
        <h3 className="section-title">Scheduled Iqamah changes</h3>
        {tt ? (
          <div>
            <p className="hint" style={{ marginBlockStart: 0 }}>
              Change Iqamah times from a date onward — set “from this date, times are …” and they stay that
              way until your next scheduled change. Add one entry each time the times change (e.g. a seasonal
              shift). Leave a prayer blank to keep it on your normal rule (or the previous change). Maghrib
              always follows the calculated sunset time plus its offset, so it isn't set here.
            </p>
            <IqamahScheduleEditor schedule={iqSchedule} onSave={saveIqSchedule} timezone={f.timezone} baseJumuah={f.jumuah} />
            <div className="row" style={{ gap: '0.6rem', alignItems: 'center', marginBlockStart: '0.9rem', flexWrap: 'wrap', paddingBlockStart: '0.9rem', borderBlockStart: '1px solid var(--line)' }}>
              <button type="button" className="btn btn--ghost btn--sm" onClick={downloadChangeImage} disabled={posterBusy}>
                <IconDownload size={14} /> {posterBusy ? 'Preparing…' : 'Download announcement image'}
              </button>
              <span className="hint" style={{ margin: 0 }}>
                A picture of the <b>next</b> change — your masjid name, logo and the full timetable with the
                new times marked, in this timetable's colours. Send it to the WhatsApp group or print it.
              </span>
            </div>
          </div>
        ) : (
          <span className="hint">Create the timetable first, then you can schedule Iqamah changes.</span>
        )}
      </div>

      <div className="card section">
        <h3 className="section-title">Announce upcoming changes</h3>
        <div className="toggle-row row-between" style={{ marginBlockEnd: '0.7rem' }}>
          <span className="label" style={{ margin: 0 }}>Show a heads-up on the screens before an Iqamah time changes</span>
          <Toggle checked={icn.enabled} onChange={(v) => setIcn({ enabled: v })} label="Announce upcoming Iqamah changes" />
        </div>
        {icn.enabled ? (
          <Field label="Start showing (days before)" hint="A plain line like “From Friday, Asr will be at 5:30 PM” appears at the bottom this many days before a change takes effect. It sits alongside any scrolling announcements, and shows even if those are off.">
            <input className="input" type="number" min={1} max={60} value={icn.daysBefore} onChange={(e) => setIcn({ daysBefore: Number(e.target.value) })} />
          </Field>
        ) : (
          <p className="hint" style={{ marginBlockStart: 0 }}>When on, the screens automatically announce a scheduled Iqamah change (from above) a few days ahead — no need to type anything.</p>
        )}
      </div>

      <div className="card section">
        <h3 className="section-title">Exact times for the whole year (CSV)</h3>
        {tt ? (
          <div>
            <p className="hint" style={{ marginBlockStart: 0 }}>
              Upload one file with a row per day to set exact Iqamah times for the whole year — they override
              the rules above on matching dates. Download the example to see the format (it comes pre-filled
              from your rules, ready to tweak). <b>Don't include a Maghrib time</b> — it's thrown out on import;
              Maghrib always follows the calculated sunset time plus its offset (set in “Iqamah times” below).
            </p>
            <div className="row" style={{ gap: '0.5rem', flexWrap: 'wrap', marginBlockStart: '0.6rem' }}>
              <label className="btn btn--primary btn--sm" style={{ cursor: 'pointer' }}>
                <input type="file" accept=".csv,text/csv" className="file-pick" onChange={(e) => { const file = e.target.files?.[0]; if (file) importCsv(file); e.target.value = ''; }} />
                Import CSV
              </label>
              <a className="btn btn--ghost btn--sm" href={api.iqamahCsvUrl(tt.id, 'template')} download>Download example</a>
              <a className="btn btn--ghost btn--sm" href={api.iqamahCsvUrl(tt.id)} download>Export current</a>
              {iqCount > 0 && <button type="button" className="btn btn--ghost btn--sm" onClick={clearCsv}>Clear ({iqCount} days)</button>}
            </div>
            {iqCount > 0 && (
              <p className="hint" style={{ marginBlockStart: '0.5rem' }}>
                {iqCount} day{iqCount === 1 ? '' : 's'} set. Each takes effect automatically on its own date
                (in this timetable's timezone). The preview shows <b>today</b> by default — to check a specific
                day now, set its date in the “Preview date” box on the preview.
              </p>
            )}
          </div>
        ) : (
          <span className="hint">Create the timetable first, then you can set yearly times.</span>
        )}
      </div>
    </>
  );

  const appearance = (
    <>
      <div className="card section">
        <h3 className="section-title">Layout</h3>
        <div className="grid2">
          <Field label="Layout" hint="Modern is the themed design (glass panels, the countdown ring, a scene behind everything) and is the default. Simple is a plain flat page — a logo/clock/date column beside one banded prayer table, modelled on a real wall display — with larger prayer names and times and no inline Arabic gloss.">
            <select className="select" value={f.layout === 'simple' ? 'simple' : 'modern'} onChange={(e) => set('layout', e.target.value as Form['layout'])}>
              <option value="modern">Modern (default)</option>
              <option value="simple">Simple (flat, larger text)</option>
            </select>
          </Field>
          {f.layout === 'simple' && (
            <Field
              label="Page colour"
              hint="Simple is a flat page and an accent colour, so this is most of how it looks. The two theme options tint the page with whatever accent colour is set below — pick a different theme and the page follows it. Text, the table's bands and the times all adjust themselves to stay readable on whatever you choose."
            >
              <div className="chips">
                <button type="button" className={`chip${!f.simpleBg ? ' is-active' : ''}`} onClick={() => set('simpleBg', '')} title="White (default)">
                  <span className="chip-dot" style={{ background: '#ffffff', opacity: 1, boxShadow: 'inset 0 0 0 1px rgba(0,0,0,0.3)' }} />
                  White
                </button>
                <button type="button" className={`chip${f.simpleBg === 'theme-light' ? ' is-active' : ''}`} onClick={() => set('simpleBg', 'theme-light')} title="A light page tinted with the theme colour">
                  <span className="chip-dot" style={{ background: `color-mix(in srgb, #ffffff 94%, ${simpleAccent})`, opacity: 1, boxShadow: 'inset 0 0 0 1px rgba(0,0,0,0.3)' }} />
                  Theme — light
                </button>
                <button type="button" className={`chip${f.simpleBg === 'theme-dark' ? ' is-active' : ''}`} onClick={() => set('simpleBg', 'theme-dark')} title="A dark page tinted with the theme colour">
                  <span className="chip-dot" style={{ background: `color-mix(in srgb, #0b0f10 84%, ${simpleAccent})`, opacity: 1, boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.25)' }} />
                  Theme — dark
                </button>
              </div>
              <div className="row" style={{ gap: '0.6rem', alignItems: 'center', marginBlockStart: '0.55rem' }}>
                <label className="row" style={{ gap: '0.45rem' }}>
                  <input type="color" className="color-input" value={simpleBgIsHex ? f.simpleBg : '#ffffff'} onChange={(e) => set('simpleBg', e.target.value)} />
                  <span className="hint">{simpleBgIsHex ? f.simpleBg : 'Custom colour'}</span>
                </label>
              </div>
            </Field>
          )}
        </div>
      </div>

      <div className="card section">
        <h3 className="section-title">Theme & colours</h3>
        <Field label="Theme colour" hint="Drives the accent colour throughout — the highlighted next-prayer row, the countdown ring (Modern), icons, the Jumu'ah times and, on Simple, the prayer-table header and the page itself when its colour is set to one of the theme options. A ready-made palette (dark is default), or pick a custom accent colour below.">
          <div className="chips">
            {state.themes.map((th) => (
              <button
                key={th.id}
                type="button"
                className={`chip${f.themeId === th.id && !f.accent ? ' is-active' : ''}`}
                onClick={() => setF((p) => ({ ...p, themeId: th.id, accent: undefined }))}
                title={th.label}
              >
                <span className="chip-dot" style={{ background: th.palette.primary, opacity: 1 }} />
                {th.label}
              </button>
            ))}
          </div>
          <div className="row" style={{ gap: '0.6rem', marginBlockStart: '0.55rem' }}>
            <label className="row" style={{ gap: '0.45rem' }}>
              <input type="color" className="color-input" value={f.accent ?? themePrimary} onChange={(e) => set('accent', e.target.value)} />
              <span className="hint">Custom colour</span>
            </label>
            {f.accent && <button type="button" className="btn btn--ghost btn--sm" onClick={() => set('accent', undefined)}>Use theme colour</button>}
          </div>
          {!f.accent && f.backgroundImage && (
            <p className="hint" style={{ marginBlockStart: '0.4rem' }}>Matched to your wallpaper automatically. Pick a colour above to set your own. (Text colour also adapts to keep it readable.)</p>
          )}
        </Field>

        <Field label="Gold accent" hint="The second accent colour — Arabic prayer names, Jumu'ah, and the next-prayer highlight. Leave as the theme's gold, or pick your own.">
          <div className="row" style={{ gap: '0.6rem' }}>
            <label className="row" style={{ gap: '0.45rem' }}>
              <input type="color" className="color-input" value={f.goldColor || themeGold} onChange={(e) => set('goldColor', e.target.value)} />
              <span className="hint">{f.goldColor ? 'Custom gold' : 'Theme gold'}</span>
            </label>
            {f.goldColor && <button type="button" className="btn btn--ghost btn--sm" onClick={() => set('goldColor', undefined)}>Use theme gold</button>}
          </div>
        </Field>

        {f.layout !== 'simple' && (
        <Field label="Text colour" hint="'Auto' keeps your theme's text and flips to dark on a light photo so it stays readable. Or force light/dark/custom. (The Simple layout always auto-contrasts against its own background colour — see Layout above.)">
          <div className="chips">
            <button type="button" className={`chip${!f.textColor ? ' is-active' : ''}`} onClick={() => set('textColor', '')} title="Pick the most readable colour automatically">
              <span className="chip-dot" style={{ background: 'linear-gradient(135deg,#f5f8ff 50%,#10161d 50%)' }} />
              Auto
            </button>
            <button type="button" className={`chip${f.textColor?.toLowerCase() === '#f5f8ff' ? ' is-active' : ''}`} onClick={() => set('textColor', '#f5f8ff')}>
              <span className="chip-dot" style={{ background: '#f5f8ff' }} />
              Light
            </button>
            <button type="button" className={`chip${f.textColor?.toLowerCase() === '#10161d' ? ' is-active' : ''}`} onClick={() => set('textColor', '#10161d')}>
              <span className="chip-dot" style={{ background: '#10161d' }} />
              Dark
            </button>
          </div>
          <div className="row" style={{ gap: '0.6rem', marginBlockStart: '0.55rem' }}>
            <label className="row" style={{ gap: '0.45rem' }}>
              <input type="color" className="color-input" value={f.textColor || '#f5f8ff'} onChange={(e) => set('textColor', e.target.value)} />
              <span className="hint">Custom colour</span>
            </label>
            {f.textColor && <button type="button" className="btn btn--ghost btn--sm" onClick={() => set('textColor', '')}>Auto contrast</button>}
          </div>
        </Field>
        )}
      </div>

      <div className="card section">
        <h3 className="section-title">Background & logo</h3>
        {f.layout !== 'simple' && (
        <Field label="Background" hint="Upload a photo/wallpaper, or leave it on the themed scene. The theme colour auto-matches your photo.">
          {tt ? (
            <div className="row" style={{ gap: '0.6rem', flexWrap: 'wrap' }}>
              <span className="muted" style={{ fontSize: '0.88rem' }}>{f.backgroundImage ? 'Custom image set.' : 'Using the themed scene.'}</span>
              <label className="btn btn--ghost btn--sm" style={{ cursor: 'pointer' }}>
                <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="file-pick" onChange={(e) => { const file = e.target.files?.[0]; if (file) pickBackground(file); e.target.value = ''; }} />
                {f.backgroundImage ? 'Replace image' : 'Upload image'}
              </label>
              {f.backgroundImage && <button type="button" className="btn btn--ghost btn--sm" onClick={clearBackground}>Remove</button>}
            </div>
          ) : (
            <span className="hint">Create the timetable first, then you can add a background image.</span>
          )}
        </Field>
        )}

        <Field label="Masjid logo" hint="Replaces the built-in dome mark in the header. A transparent PNG or SVG looks best.">
          {tt ? (
            <div className="row" style={{ gap: '0.6rem', flexWrap: 'wrap' }}>
              <span className="muted" style={{ fontSize: '0.88rem' }}>{f.logoImage ? 'Custom logo set.' : 'Using the built-in mark.'}</span>
              <label className="btn btn--ghost btn--sm" style={{ cursor: 'pointer' }}>
                <input type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml" className="file-pick" onChange={(e) => { const file = e.target.files?.[0]; if (file) pickLogo(file); e.target.value = ''; }} />
                {f.logoImage ? 'Replace logo' : 'Upload logo'}
              </label>
              {f.logoImage && <button type="button" className="btn btn--ghost btn--sm" onClick={clearLogo}>Remove</button>}
            </div>
          ) : (
            <span className="hint">Create the timetable first, then you can add a logo.</span>
          )}
        </Field>
      </div>

      <div className="card section">
        <h3 className="section-title">Show on screen</h3>
        <p className="hint" style={{ marginBlockStart: 0 }}>Turn individual elements on or off for this display.</p>
        <div className="toggle-list">
          <ToggleRow label="Logo" checked={f.showLogo} onChange={(v) => set('showLogo', v)} />
          <ToggleRow label="Masjid name" checked={f.showName} onChange={(v) => set('showName', v)} />
          <ToggleRow label="Hijri & Gregorian dates" checked={f.showDates} onChange={(v) => set('showDates', v)} />
          <ToggleRow label="Countdown to next prayer" checked={f.showCountdown} onChange={(v) => set('showCountdown', v)} />
          <ToggleRow label="Seconds on the clock" checked={f.showSeconds} onChange={(v) => set('showSeconds', v)} />
          <ToggleRow label="Sunrise" checked={f.showSunrise} onChange={(v) => set('showSunrise', v)} />
          <div className="toggle-row row-between">
            <span className="label" style={{ margin: 0 }}>Ishrāq (minutes after sunrise)</span>
            <input
              className="input"
              style={{ width: '5.5rem' }}
              inputMode="numeric"
              value={f.ishraqMinutes || ''}
              placeholder="off"
              onChange={(e) => set('ishraqMinutes', Math.max(0, Math.min(120, Number(e.target.value.replace(/\D/g, '')) || 0)))}
            />
          </div>
          {/* Simple is a flat page with no scene behind it, so the sun and moon have nowhere to be drawn. */}
          {f.layout !== 'simple' && <ToggleRow label="Sun & moon in the background" checked={f.showCelestial} onChange={(v) => set('showCelestial', v)} />}
          <ToggleRow label="Calculation-method footnote" checked={f.showFooter} onChange={(v) => set('showFooter', v)} />
        </div>
        {f.showSeconds && (
          <div style={{ marginBlockStart: '0.9rem' }}>
            <Field
              label="Where the seconds go"
              hint="Beside the clock keeps the seconds small, above the AM/PM — the way they have always been shown. In the clock puts them in the time itself (6:22:05), same size as the hours and minutes, which reads from further away. The clock shrinks a little to make room for the extra digits."
            >
              <div className="chips">
                <button type="button" className={`chip${f.secondsStyle !== 'inline' ? ' is-active' : ''}`} onClick={() => set('secondsStyle', 'stacked')}>
                  Beside the clock
                </button>
                <button type="button" className={`chip${f.secondsStyle === 'inline' ? ' is-active' : ''}`} onClick={() => set('secondsStyle', 'inline')}>
                  In the clock (6:22:05)
                </button>
              </div>
            </Field>
          </div>
        )}
        <div style={{ marginBlockStart: '0.9rem' }}>
          <Field label="Footer note (optional)" hint="A small custom line along the bottom. Leave blank to show the calculation-method note instead."><input className="input" value={f.footerNote} onChange={(e) => set('footerNote', e.target.value)} placeholder="e.g. Jumu'ah khutbah at 1:15pm" /></Field>
        </div>
      </div>
    </>
  );

  const during = (
    <>
      <div className="card section">
        <h3 className="section-title">Countdown to Iqamah</h3>
        <div className="toggle-row row-between" style={{ marginBlockEnd: '0.7rem' }}>
          <span className="label" style={{ margin: 0 }}>Show a full-screen countdown in the last minutes before each Iqamah</span>
          <Toggle checked={ic.enabled} onChange={(v) => setIc({ enabled: v })} label="Show a countdown to Iqamah" />
        </div>
        {ic.enabled && (
          <Field label="Start (minutes before the Iqamah)" hint="The full-screen countdown takes over this many minutes before each prayer's Iqamah time.">
            <input className="input" type="number" min={1} max={30} value={ic.minutes} onChange={(e) => setIc({ minutes: Number(e.target.value) })} />
          </Field>
        )}
      </div>

      <div className="card section">
        <h3 className="section-title">Adhan pop-up</h3>
        <div className="toggle-row row-between" style={{ marginBlockEnd: '0.7rem' }}>
          <span className="label" style={{ margin: 0 }}>Show a brief “it's time for salah” pop-up when the Adhan comes in</span>
          <Toggle checked={apop.enabled} onChange={(v) => setApop({ enabled: v })} label="Show an Adhan pop-up" />
        </div>
        {apop.enabled && (
          <Field label="Show for (seconds)" hint="The pop-up appears over the screen the moment each prayer's Adhan time arrives, then fades after this many seconds.">
            <input className="input" type="number" min={3} max={120} value={apop.seconds} onChange={(e) => setApop({ seconds: Number(e.target.value) })} />
          </Field>
        )}
      </div>

      <div className="card section">
        <h3 className="section-title">Sound</h3>
        <p className="hint" style={{ marginBlockStart: 0 }}>
          Plays through the screen itself, carried on this timetable's video stream — so the television has to
          be able to play the stream's sound and have its volume up. Raspberry&nbsp;Pi screens and screens shown
          in a browser stay silent: the Pi sends picture only, and a browser refuses to start a video that has
          sound. With both switches off the stream carries no sound at all, exactly as before.
        </p>
        <div className="toggle-list">
          <ToggleRow label="Play at Adhan" checked={snd.adhan} onChange={(v) => setSnd({ adhan: v })} />
          <ToggleRow label="Play at Iqamah" checked={snd.iqamah} onChange={(v) => setSnd({ iqamah: v })} />
        </div>
        {(snd.adhan || snd.iqamah) && (
          <Field label="What to play" hint="Adhan and Iqamah each have their own sound. The built-in one is a long beep; or upload your own — an MP3, M4A, WAV or OGG up to 5 MB and three minutes; longer files are cut to three minutes. Play lets you hear it here, on this computer.">
            {tt ? (
              <div className="list">
                {(['adhan', 'iqamah'] as const).filter((k) => snd[k]).map((k) => {
                  const clip = snd[k === 'adhan' ? 'adhanClip' : 'iqamahClip'];
                  return (
                    <div key={k} className="row" style={{ gap: '0.6rem', flexWrap: 'wrap', alignItems: 'center', padding: '0.3rem 0' }}>
                      <span className="label" style={{ margin: 0, minWidth: '4.5rem' }}>{SLOT_NAME[k]}</span>
                      <span className="muted" style={{ fontSize: '0.88rem' }}>{clip ? 'Your own sound' : 'Built-in beep'}</span>
                      <button type="button" className="btn btn--ghost btn--sm" aria-pressed={playing === k} aria-label={`${playing === k ? 'Stop' : 'Play'} the ${SLOT_NAME[k]} sound`} onClick={() => preview(k)}>
                        {playing === k ? 'Stop' : 'Play'}
                      </button>
                      <label className="btn btn--ghost btn--sm" style={{ cursor: 'pointer' }}>
                        <input type="file" accept="audio/*" className="file-pick" onChange={(e) => { const file = e.target.files?.[0]; if (file) pickSound(k, file); e.target.value = ''; }} />
                        {clip ? 'Replace sound' : 'Upload a sound'}
                      </label>
                      {clip && <button type="button" className="btn btn--ghost btn--sm" onClick={() => clearSound(k)}>Use the beep</button>}
                    </div>
                  );
                })}
              </div>
            ) : (
              <span className="hint">Create the timetable first, then you can upload a sound.</span>
            )}
          </Field>
        )}
      </div>

      <div className="card section">
        <h3 className="section-title">Prohibited time notice</h3>
        <div className="toggle-row row-between" style={{ marginBlockEnd: '0.7rem' }}>
          <span className="label" style={{ margin: 0 }}>Show a prohibited-time notice before Dhuhr (zawāl / sun at its zenith)</span>
          <Toggle checked={pn.enabled} onChange={(v) => setPn({ enabled: v })} label="Show the prohibited-time notice" />
        </div>
        {pn.enabled && (
          <>
            <Field
              label="Show for (minutes before the Dhuhr Adhan)"
              hint={
                f.layout === 'simple'
                  ? 'During this window a red message scrolls along the bottom of the screen until the Dhuhr Adhan, when prayer is allowed again. It replaces any scrolling announcements for the whole window.'
                  : 'During this window the next-prayer ring becomes a “Prohibited time” notice counting down to the Dhuhr Adhan, when prayer is allowed again.'
              }
            >
              <input className="input" type="number" min={1} max={45} value={pn.minutes} onChange={(e) => setPn({ minutes: Number(e.target.value) })} />
            </Field>
            {/* Simple has no ring, so on Simple the notice is always the bottom message — there is no choice to offer. */}
            {f.layout !== 'simple' && (
              <div className="toggle-row row-between" style={{ marginBlockStart: '0.7rem' }}>
                <span className="label" style={{ margin: 0 }}>
                  Show as a red scroll message at the bottom <span className="hint">— instead of the ring notice; overrides any ticker for the whole window</span>
                </span>
                <Toggle checked={!!pn.ticker} onChange={(v) => setPn({ ticker: v })} label="Show as a bottom scroll message" />
              </div>
            )}
          </>
        )}
      </div>

      <div className="card section">
        <h3 className="section-title">During prayer (salah)</h3>
        <p className="hint" style={{ marginBlockStart: 0 }}>What the screens do for a while after each Iqamah, while the congregation prays.</p>
        <div className="chips" style={{ marginBlockEnd: '0.8rem' }}>
          {([
            ['normal', 'Keep showing times'],
            ['hadith', 'Show a hadith'],
            ['blackout', 'Black screen'],
          ] as const).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              className={`chip${salahMode === mode ? ' is-active' : ''}`}
              aria-pressed={salahMode === mode}
              onClick={() => setSalahMode(mode)}
            >
              {label}
            </button>
          ))}
        </div>
        {salahMode === 'blackout' && (
          <Field label="Black out for (minutes after each Iqamah)" hint="The whole screen goes black once a prayer's Iqamah time arrives, so it isn't a distraction. It comes back on after this many minutes.">
            <input className="input" type="number" min={1} max={60} value={bo.minutes} onChange={(e) => setBo({ minutes: Number(e.target.value) })} />
          </Field>
        )}
        {salahMode === 'hadith' && (
          <>
            <Field label="Show for (minutes after each Iqamah)" hint="How long the hadith stays on screen once a prayer's Iqamah time arrives.">
              <input className="input" type="number" min={1} max={60} value={sh.minutes} onChange={(e) => setSh({ minutes: Number(e.target.value) })} />
            </Field>

            {state.hadithDefaults.length > 0 && (
              <>
                <div className="row-between" style={{ marginBlockEnd: '0.3rem' }}>
                  <span className="label" style={{ margin: 0 }}>Built-in ahadith on Salāh <span className="hint">({defaultsOnCount} of {state.hadithDefaults.length} on)</span></span>
                  <span style={{ display: 'flex', gap: '0.4rem' }}>
                    <button type="button" className="btn btn--ghost btn--sm" onClick={() => setAllDefaults(true)}>All on</button>
                    <button type="button" className="btn btn--ghost btn--sm" onClick={() => setAllDefaults(false)}>All off</button>
                  </span>
                </div>
                <p className="hint" style={{ marginBlockStart: 0, marginBlockEnd: '0.4rem' }}>Turn off any you don't want. (Sourced from the Madani Academy “Salah Workshop”.)</p>
                <div className="list" style={{ maxHeight: '16rem', overflowY: 'auto' }}>
                  {state.hadithDefaults.map((h) => (
                    <div key={h.id} className="toggle-row row-between" style={{ alignItems: 'flex-start', gap: '0.6rem', padding: '0.4rem 0' }}>
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <span style={{ display: 'block', opacity: defaultOn(h.id) ? 1 : 0.5 }}>{h.en}</span>
                        <span className="hint">— {h.cite}</span>
                        {defaultOn(h.id) && <PrayerPicker value={prayersForDefault(h.id, h.prayers)} onChange={(v) => setDefaultPrayers(h.id, v)} />}
                      </span>
                      <Toggle checked={defaultOn(h.id)} onChange={(v) => toggleDefault(h.id, v)} label={`Toggle: ${h.cite}`} />
                    </div>
                  ))}
                </div>
              </>
            )}

            <p className="hint" style={{ marginBlockStart: '0.8rem', marginBlockEnd: '0.4rem' }}>Your own ahadith — the screen rotates through these and the built-ins above. Fill in Arabic, English, or both.</p>
            <div className="list">
              {sh.items.map((it, i) => (
                <div key={i} className="hadith-row">
                  <div className="hadith-fields">
                    <textarea className="input" dir="rtl" lang="ar" rows={2} value={it.ar} onChange={(e) => setHadith(i, { ar: e.target.value })} placeholder="النص بالعربية (اختياري)" style={{ resize: 'vertical', fontSize: '1.1rem' }} />
                    <textarea className="input" rows={2} value={it.en} onChange={(e) => setHadith(i, { en: e.target.value })} placeholder="English translation (optional)" style={{ resize: 'vertical' }} />
                    <PrayerPicker value={it.prayers ?? []} onChange={(v) => setHadith(i, { prayers: v })} />
                  </div>
                  <button type="button" className="icon-btn" onClick={() => delHadith(i)} aria-label="Remove hadith"><IconTrash size={15} /></button>
                </div>
              ))}
            </div>
            <button type="button" className="btn btn--ghost btn--sm" style={{ marginBlockStart: '0.5rem' }} onClick={addHadith}><IconPlus size={14} /> Add hadith</button>
          </>
        )}
      </div>
    </>
  );

  const announce = (
    <>
      <div className="card section">
        <h3 className="section-title">Announcement slideshow (images)</h3>
        {tt ? (
          <>
            <div className="toggle-row row-between" style={{ marginBlockEnd: '0.7rem' }}>
              <span className="label" style={{ margin: 0 }}>
                Cycle images over the display <span className="hint">— prayer times stay visible</span>
              </span>
              <Toggle checked={ann.enabled} onChange={(v) => setAnn({ enabled: v })} label="Cycle announcement images" />
            </div>
            <div className="ann-thumbs">
              {ann.images.map((im) => (
                <div key={im} className="ann-thumb">
                  <img src={api.announcementImageUrl(tt.id, im)} alt="Announcement" />
                  <button type="button" className="ann-thumb__x" onClick={() => removeAnnImage(im)} aria-label="Remove image">×</button>
                </div>
              ))}
              <label className="ann-add" style={{ cursor: 'pointer' }}>
                <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="file-pick" onChange={(e) => { const file = e.target.files?.[0]; if (file) addAnnImage(file); e.target.value = ''; }} />
                <IconPlus size={18} />
              </label>
            </div>
            {state.omosBase && (
              <QrSlides
                tt={tt}
                state={state}
                onRemove={removeAnnImage}
                onAdded={(u) => {
                  // The server turns a slideshow on with its first picture; keep a switch set here.
                  setAnn({ images: u.announcements?.images ?? ann.images, enabled: ann.enabled || !!u.announcements?.enabled });
                  toast('Donation QR slide added.');
                }}
              />
            )}
            <div className="grid2" style={{ marginBlockStart: '0.7rem' }}>
              <Field label="Show timetable for (seconds)" hint="How long the normal prayer display shows before the images cycle in."><input className="input" type="number" min={5} max={3600} value={ann.everySeconds} onChange={(e) => setAnn({ everySeconds: Number(e.target.value) })} /></Field>
              <Field label="Then show images for (seconds)" hint="How long the image slideshow runs before the prayer display returns."><input className="input" type="number" min={3} max={1800} value={ann.forSeconds} onChange={(e) => setAnn({ forSeconds: Number(e.target.value) })} /></Field>
            </div>
            <div className="grid2">
              <Field label="Each image shows (seconds)" hint="How long each individual image stays up during the slideshow."><input className="input" type="number" min={2} max={600} value={ann.imageSeconds} onChange={(e) => setAnn({ imageSeconds: Number(e.target.value) })} /></Field>
              <Field label="Active window (optional)" hint="Only run the slideshow between these times. Leave blank for all day.">
                <div className="row" style={{ gap: '0.4rem', alignItems: 'center' }}>
                  <input className="input" type="time" value={ann.start} onChange={(e) => setAnn({ start: e.target.value })} />
                  <span className="muted">to</span>
                  <input className="input" type="time" value={ann.end} onChange={(e) => setAnn({ end: e.target.value })} />
                </div>
              </Field>
            </div>
          </>
        ) : (
          <span className="hint">Create the timetable first, then you can add announcement images.</span>
        )}
      </div>

      <div className="card section">
        <h3 className="section-title">Scrolling messages (ticker)</h3>
        <div className="toggle-row row-between" style={{ marginBlockEnd: '0.7rem' }}>
          <span className="label" style={{ margin: 0 }}>Scroll short messages along the bottom</span>
          <Toggle checked={tk.enabled} onChange={(v) => setTk({ enabled: v })} label="Scroll messages along the bottom" />
        </div>
        {tk.enabled && (
          <Field label={`Scroll speed — ${f.tickerSpeed ?? 5} / 10`} hint="How fast the messages move across the bottom.">
            <input
              type="range"
              min={1}
              max={10}
              step={1}
              value={f.tickerSpeed ?? 5}
              onChange={(e) => set('tickerSpeed', Number(e.target.value))}
              style={{ width: '100%' }}
              aria-label="Ticker scroll speed"
            />
          </Field>
        )}
        <div className="list">
          {tk.messages.map((mm, i) => (
            <div key={mm.id} className="msg-row">
              <input className="input" value={mm.text} onChange={(e) => setMsg(i, { text: e.target.value })} placeholder="e.g. Fundraising dinner this Saturday at 7pm" />
              <input className="input msg-time" type="time" value={mm.start} onChange={(e) => setMsg(i, { start: e.target.value })} title="Show from (optional)" />
              <input className="input msg-time" type="time" value={mm.end} onChange={(e) => setMsg(i, { end: e.target.value })} title="Show until (optional)" />
              <button type="button" className="icon-btn" onClick={() => delMsg(i)} aria-label="Remove message"><IconTrash size={15} /></button>
            </div>
          ))}
        </div>
        <button type="button" className="btn btn--ghost btn--sm" style={{ marginBlockStart: '0.5rem' }} onClick={addMsg}><IconPlus size={14} /> Add message</button>
      </div>
    </>
  );

  const sharing = (
    <>
      {caps.widget && (
      <div className="card section">
        <h3 className="section-title">Website widget</h3>
        <div className="toggle-row row-between" style={{ marginBlockEnd: '0.7rem' }}>
          <span className="label" style={{ margin: 0 }}>Let your website embed this timetable's times (just the times, vertical list)</span>
          <Toggle checked={wg.enabled} onChange={(v) => setWg({ enabled: v })} label="Allow embedding the prayer-times widget" />
        </div>
        {wg.enabled && (tt ? <WidgetEmbed id={tt.id} omosBase={state.omosBase} /> : (
          <p className="hint">Save this timetable, then reopen to get the embed code.</p>
        ))}
      </div>
      )}

      {caps.companion && state.omosBase && (
      <div className="card section">
        <h3 className="section-title">Phone app</h3>
        <p className="hint" style={{ margin: 0 }}>
          OpenMasjid Companion shows these prayer times on people’s phones. See it in <OmosLink page="/apps/companion" omosBase={state.omosBase}>OpenMasjidOS → Apps → Companion</OmosLink>.
        </p>
      </div>
      )}

      <div className="card section">
        <h3 className="section-title">Print</h3>
        {tt ? (
          <>
            <p className="hint" style={{ marginBlockStart: 0, marginBlockEnd: '0.6rem' }}>Open a printable month of prayer times — then use your browser's “Save as PDF”.</p>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => window.open(api.timetablePrintUrl(tt.id), '_blank', 'noopener')}
            >
              <IconCalendar size={14} /> Print this month
            </button>
          </>
        ) : (
          <span className="hint">Create the timetable first, then you can print a month.</span>
        )}
      </div>
    </>
  );

  const TABS: { id: EditorTab; label: string }[] = [
    { id: 'general', label: 'General' },
    { id: 'salah', label: 'Salah times' },
    { id: 'appearance', label: 'Appearance' },
    { id: 'during', label: 'During prayer' },
    { id: 'announce', label: 'Announcements' },
    { id: 'sharing', label: 'Sharing & print' },
  ];
  const panels: Record<EditorTab, ReactNode> = { general, salah, appearance, during, announce, sharing };

  return (
    <div className="editor-page">
      <div className="editor-bar">
        <b className="editor-title">{tt ? 'Edit timetable' : 'New timetable'}</b>
        <span className="spacer" />
        <button className="btn" onClick={() => setPreviewOpen((o) => !o)} aria-pressed={previewOpen}>{previewOpen ? 'Hide preview' : 'Show preview'}</button>
        <button className="btn" onClick={onClose}>Close</button>
        <button className="btn btn--primary" onClick={save} disabled={busy}>{tt ? 'Save changes' : 'Create'}</button>
      </div>

      <div className={`tt-editor${previewOpen ? '' : ' tt-editor--nopreview'}`}>
        <nav className="tt-editor__tabs" aria-label="Settings categories">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`tt-tab${tab === t.id ? ' is-active' : ''}`}
              aria-current={tab === t.id ? 'true' : undefined}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </nav>

        <div className="tt-editor__panel">{panels[tab]}</div>

        {previewOpen && (
          <aside className="tt-editor__preview">
            <LivePreview body={previewBody} portrait={f.orientation === 'portrait'} onEditCommit={editLabel} previewDate={previewDate} />
            <div className="row" style={{ gap: '0.4rem', justifyContent: 'center', alignItems: 'center', marginBlockStart: '0.5rem', flexWrap: 'wrap' }}>
              <label className="label" style={{ margin: 0 }} htmlFor="preview-date">Preview date</label>
              <input id="preview-date" type="date" className="input" style={{ width: 'auto' }} value={previewDate} onChange={(e) => setPreviewDate(e.target.value)} />
              {previewDate && <button type="button" className="btn btn--ghost btn--sm" onClick={() => setPreviewDate('')}>Back to today</button>}
            </div>
            <p className="hint" style={{ textAlign: 'center', marginBlock: '0.35rem 0' }}>
              <IconClock size={12} />{' '}
              {previewDate
                ? 'This is how the screen will look that day — including any Iqamah change you set for it in the calendar below.'
                : f.layoutCarousel
                  ? 'Rotating preview — layouts cycle every 5 min. Pick a date to check a specific day. Click a name, the masjid title or the footer to rename it.'
                  : 'Live preview — pick a date to see a specific day. Click a name, the masjid title or the footer to rename it.'}
            </p>
          </aside>
        )}
      </div>
    </div>
  );
}

/** The website-widget embed code + preview for a saved timetable. */
function WidgetEmbed({ id, omosBase }: { id: string; omosBase: string }) {
  const toast = useToast();
  const [info, setInfo] = useState<{ enabled: boolean; publicUrl: string; publicConfigured: boolean } | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let alive = true;
    api.widgetInfo(id).then((i) => alive && setInfo(i)).catch(() => alive && setErr(true));
    return () => { alive = false; };
  }, [id]);
  if (err) return <p className="hint">Couldn't load the embed code.</p>;
  if (!info) return <p className="hint"><Spinner /> Preparing embed code…</p>;
  // Build the LAN link from the page's OWN origin so it uses the exact scheme + port
  // the admin is using right now (e.g. the HTTPS proxy port) — never a guessed http://.
  const localUrl = `${window.location.origin}${BASE}/w/${id}`;
  const url = info.publicUrl || localUrl;
  const snippet = `<iframe src="${url}" title="Prayer times" loading="lazy" style="border:0;width:100%;max-width:420px;height:480px"></iframe>`;
  const copy = async (text: string, what: string) => {
    try { await copyText(text); toast(`${what} copied.`); }
    catch { toast('Could not copy. Select the text and copy manually.', 'error'); }
  };
  return (
    <div>
      <p className="hint" style={{ marginBlockEnd: '0.5rem' }}>
        Paste this into your website to show a live, auto-updating prayer-times box. Save the timetable after turning this on.
      </p>
      <Field label="Embed code">
        <textarea className="input" rows={3} readOnly value={snippet} onFocus={(e) => e.currentTarget.select()} style={{ fontFamily: 'monospace', fontSize: '0.78rem', resize: 'vertical' }} />
      </Field>
      <div className="row" style={{ gap: '0.5rem', marginBlockStart: '0.5rem', flexWrap: 'wrap' }}>
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => copy(snippet, 'Embed code')}><IconCopy size={14} /> Copy embed code</button>
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => copy(url, 'Link')}><IconCopy size={14} /> Copy link</button>
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => window.open(url, '_blank', 'noopener')}><IconExpand size={14} /> Preview</button>
      </div>
      <p className="hint" style={{ marginBlockStart: '0.5rem' }}>
        {info.publicUrl
          ? 'Public link — works anywhere (via your OpenMasjidOS remote access).'
          : info.publicConfigured
            ? 'This is a local-network link. Remote access is on, but OpenMasjidOS isn’t routing this app’s public path to it yet (it lands on another app), so a public link isn’t available — ask your OpenMasjidOS admin to enable per-app path routing.'
            : <>This is a local-network link. Turn on <OmosLink page="/settings/remote" omosBase={omosBase}>remote access in OpenMasjidOS</OmosLink> to get a public link that works on the open internet.</>}
      </p>
    </div>
  );
}

function LivePreview({ body, portrait, onEditCommit, onPopout, previewDate }: { body: Partial<Timetable>; portrait: boolean; onEditCommit: (id: string, value: string) => void; onPopout?: () => void; previewDate?: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState(false);
  const [spots, setSpots] = useState<Hotspot[]>([]);
  const [active, setActive] = useState<{ id: string; value: string } | null>(null);
  const urlRef = useRef<string | null>(null);
  // `previewDate` (YYYY-MM-DD) renders the screen as it will look on that day — so a per-day
  // Iqamah change set for a future date is visible here, not only on the day it lands.
  const reqBody = previewDate ? { ...body, previewDate } : body;
  const key = JSON.stringify(reqBody);

  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => {
      api
        .previewLive(reqBody)
        .then((u) => {
          if (!alive) {
            URL.revokeObjectURL(u);
            return;
          }
          if (urlRef.current) URL.revokeObjectURL(urlRef.current);
          urlRef.current = u;
          setUrl(u);
          setErr(false);
        })
        .catch(() => {
          if (alive) setErr(true);
        });
      api
        .previewMeta(body)
        .then((r) => { if (alive) setSpots(r.hotspots); })
        .catch(() => { if (alive) setSpots([]); });
    }, 350);
    return () => {
      alive = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); }, []);

  const commit = () => {
    if (active) onEditCommit(active.id, active.value);
    setActive(null);
  };
  const activeSpot = active ? spots.find((s) => s.id === active.id) : null;

  return (
    <div className={`studio-canvas${portrait ? ' studio-canvas--portrait' : ''}`}>
      {url && <img src={url} alt="Live preview of the timetable" className="studio-canvas__img" />}
      {!url && !err && <div className="studio-canvas__overlay"><Spinner /></div>}
      {err && <div className="studio-canvas__overlay"><span className="muted">Preview unavailable.</span></div>}
      {url &&
        spots.map((s) =>
          active && active.id === s.id ? null : (
            <button
              key={s.id}
              type="button"
              className="hot"
              title="Click to rename"
              style={{ left: `${s.xPct}%`, top: `${s.yPct}%`, width: `${s.wPct}%`, height: `${s.hPct}%` }}
              onClick={() => setActive({ id: s.id, value: s.value })}
            />
          ),
        )}
      {active && activeSpot && (
        <input
          autoFocus
          className="hot-input"
          style={{ left: `${activeSpot.xPct}%`, top: `${activeSpot.yPct}%`, width: `${Math.max(activeSpot.wPct, 14)}%`, height: `${activeSpot.hPct}%` }}
          value={active.value}
          onChange={(e) => setActive({ id: active.id, value: e.target.value })}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); commit(); }
            else if (e.key === 'Escape') { e.preventDefault(); setActive(null); }
          }}
        />
      )}
      {onPopout && (
        <button
          type="button"
          className="canvas-expand"
          onClick={onPopout}
          title="Open the editor in a new tab"
          aria-label="Open the editor in a new tab"
        >
          <IconExpand size={16} />
        </button>
      )}
    </div>
  );
}

function ToggleRow({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="toggle-row row-between">
      <span className="label" style={{ margin: 0 }}>{label}</span>
      <Toggle checked={checked} onChange={onChange} label={label} />
    </div>
  );
}

const PRAYER_TITLE: Record<string, string> = { fajr: 'Fajr', dhuhr: 'Dhuhr', asr: 'Asr', maghrib: 'Maghrib', isha: 'Isha' };

/** Pick which salawāt a hadith shows after. No chips selected = shown after every prayer. */
function PrayerPicker({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const keys = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];
  const toggle = (k: string) => {
    const set = new Set(value);
    if (set.has(k)) set.delete(k); else set.add(k);
    onChange(keys.filter((x) => set.has(x))); // keep canonical order
  };
  return (
    <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.3rem', marginBlockStart: '0.4rem' }}>
      <span className="hint" style={{ marginInlineEnd: '0.2rem' }}>Show after:</span>
      {keys.map((k) => {
        const on = value.includes(k);
        return (
          <button
            type="button"
            key={k}
            onClick={() => toggle(k)}
            aria-pressed={on}
            className="btn btn--sm"
            style={{
              padding: '0.15rem 0.55rem',
              borderRadius: '999px',
              background: on ? 'var(--accent-fill)' : 'transparent',
              color: on ? 'var(--on-accent)' : 'inherit',
              border: '1px solid var(--control-line)',
              opacity: on ? 1 : 0.7,
            }}
          >
            {PRAYER_TITLE[k]}
          </button>
        );
      })}
      {value.length === 0 && <span className="hint">every prayer</span>}
    </div>
  );
}

/**
 * A fixed Iqamah time in the wrong half of the day for its prayer — the AM/PM slip a phone's time
 * picker makes easy — as a sentence saying so, or null.
 *
 * A masjid's Fajr Iqamah went in as 6:25 PM. The screens now ignore an Iqamah outside its prayer's
 * time (render/svg.ts `iqamahLive`), but the wrong time still sits on the wall in the table until
 * somebody notices, so the panel points at it. A warning, never a refusal: these are the halves of
 * the day a prayer falls in everywhere this app is used, not a rule about any particular masjid.
 */
export function ampmSlip(prayer: string, hhmm: string | undefined): string | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm ?? '');
  if (!m) return null;
  const h = Number(m[1]);
  const flip = `${((h + 11) % 12) + 1}:${m[2]} ${h < 12 ? 'PM' : 'AM'}`;
  const name = PRAYER_TITLE[prayer] ?? prayer;
  if (prayer === 'fajr') return h >= 12 ? `That is in the afternoon — ${name} is before sunrise. Did you mean ${flip}?` : null;
  if (prayer === 'isha' && h < 3) return null; // after midnight, where the nights are short
  const earliest = prayer === 'dhuhr' ? 11 : 12; // Dhuhr can fall just before noon
  return h < earliest ? `That is in the morning — ${name} is after midday. Did you mean ${flip}?` : null;
}

function IqamahRow({ name, rule, onChange, disabled }: { name: string; rule: IqamahRule; onChange: (r: IqamahRule) => void; disabled?: boolean }) {
  const slip = rule.mode === 'fixed' ? ampmSlip(name, rule.fixed) : null;
  return (
    <>
    <div className="list-row" style={disabled ? { opacity: 0.45, pointerEvents: 'none' } : undefined} aria-disabled={disabled}>
      <div className="list-row__main"><div className="list-row__title">{PRAYER_TITLE[name]}</div></div>
      <select className="select" style={{ width: 'auto' }} disabled={disabled} value={rule.mode} onChange={(e) => onChange({ ...rule, mode: e.target.value as IqamahRule['mode'], offset: rule.offset ?? 10, fixed: rule.fixed ?? '13:30' })}>
        <option value="offset">Minutes after Adhan</option>
        <option value="fixed">Fixed time</option>
        <option value="none">Don't show</option>
      </select>
      {rule.mode === 'offset' && (
        <input className="input" style={{ width: '5rem' }} type="number" min={0} max={240} disabled={disabled} value={rule.offset ?? 10} onChange={(e) => onChange({ mode: 'offset', offset: Number(e.target.value) })} />
      )}
      {rule.mode === 'fixed' && (
        <input className="input" style={{ width: '8rem' }} type="time" disabled={disabled} value={rule.fixed ?? '13:30'} onChange={(e) => onChange({ mode: 'fixed', fixed: e.target.value })} />
      )}
    </div>
    {slip && <p className="form-error" role="alert">{slip}</p>}
    </>
  );
}

/** `ordinals` labels each time 1st, 2nd and so on — for a scheduled change, where the point is to
 *  say WHICH Jumu'ah is moving. */
function JumuahEditor({ times, onChange, ordinals }: { times: string[]; onChange: (t: string[]) => void; ordinals?: boolean }) {
  const nth = (n: number) => `${n}${['th', 'st', 'nd', 'rd'][n] ?? 'th'}`; // shortcut: wrong from 21st on; fine while Jumu'ah is capped at 8
  // A new one starts an hour after the last rather than on top of it: two equal times are one
  // Jumu'ah to the server, which drops the duplicate on save.
  const after = (t?: string) => {
    const m = t ? /^(\d{1,2}):(\d{2})$/.exec(t) : null;
    return m ? `${String((Number(m[1]) + 1) % 24).padStart(2, '0')}:${m[2]}` : '13:30';
  };
  return (
    <div className="row" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
      {times.map((t, i) => (
        <span key={i} className="row" style={{ gap: '0.3rem' }}>
          {ordinals && <span className="hint" style={{ margin: 0 }}>{nth(i + 1)}</span>}
          <input className="input" style={{ width: '8rem' }} type="time" value={t} aria-label={ordinals ? `${nth(i + 1)} Jumu'ah` : undefined} onChange={(e) => onChange(times.map((x, j) => (j === i ? e.target.value : x)))} />
          <button type="button" className="icon-btn" aria-label={ordinals ? `Remove the ${nth(i + 1)} Jumu'ah` : 'Remove time'} onClick={() => onChange(times.filter((_, j) => j !== i))}><IconTrash size={15} /></button>
        </span>
      ))}
      <button type="button" className="btn btn--ghost btn--sm" onClick={() => onChange([...times, after(times[times.length - 1])])}><IconPlus size={14} /> {ordinals ? "Add a Jumu'ah" : 'Add time'}</button>
    </div>
  );
}

/** Editor for scheduled "from this date onward" Iqamah changes: a list of dated entries,
 *  each setting the daily prayers (and, optionally, the Jumu'ah time(s)) that take effect
 *  from that date until the next entry. Maghrib is never scheduled. Edits are kept locally
 *  and saved together; the server returns the cleaned, date-sorted list we re-sync from. */
/** Today as "YYYY-MM-DD" in `tz` — the schedule's dates are calendar dates in the
 *  timetable's own timezone, so "has this one already happened?" has to be asked there.
 *  A masjid in Auckland editing from London would otherwise see an entry hide a day early. */
function todayIn(tz?: string): string {
  try {
    // en-CA formats as YYYY-MM-DD, which is exactly the schedule's own date format.
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz || undefined, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10); // unknown tz — the browser's date will do
  }
}

/** How long a change stays on the list after it takes effect. Long enough to notice a
 *  mistake in the one that just landed, short enough that the list is the *upcoming*
 *  schedule rather than a growing archive. */
const KEEP_PAST_DAYS = 3;

function IqamahScheduleEditor({ schedule, onSave, timezone, baseJumuah }: { schedule: IqamahScheduleEntry[]; onSave: (next: IqamahScheduleEntry[]) => Promise<IqamahScheduleEntry[]>; timezone?: string; baseJumuah: string[] }) {
  const toast = useToast();
  const PR = ['fajr', 'dhuhr', 'asr', 'isha'] as const;
  const [rows, setRows] = useState<IqamahScheduleEntry[]>(() => JSON.parse(JSON.stringify(schedule)));
  const [showPast, setShowPast] = useState(false);
  const [busy, setBusy] = useState(false);
  const saved = JSON.stringify(schedule);

  /** The cutoff date: entries effective before this are folded away. */
  const cutoff = (() => {
    const d = new Date(`${todayIn(timezone)}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - KEEP_PAST_DAYS);
    return d.toISOString().slice(0, 10);
  })();

  /**
   * Which rows are folded away — decided from the SAVED schedule when it syncs, and then
   * left alone. Deliberately NOT recomputed from the live rows on every render.
   *
   * `<input type="date">` reports partial values while you type: entering 2026 walks through
   * "0002-…", "0020-…", "0202-…", every one of which sorts before the cutoff as a string. A
   * live predicate therefore judged the row past mid-keystroke, unmounted it, and the date
   * you were typing into vanished — so a scheduled change could not be added at all.
   *
   * Freezing the decision also gets the behaviour right: whether a row is "old" is a fact
   * about the saved schedule, not about what someone is halfway through typing.
   */
  const isPastEntry = (r: IqamahScheduleEntry) => !!r.from && r.from < cutoff;
  const [hidden, setHidden] = useState<boolean[]>(() => schedule.map(isPastEntry));

  // Re-sync when the saved schedule changes under us (a save normalizes + date-sorts it).
  useEffect(() => {
    const next: IqamahScheduleEntry[] = JSON.parse(JSON.stringify(schedule));
    setRows(next);
    setHidden(next.map(isPastEntry));
  }, [saved]);
  const dirty = JSON.stringify(rows) !== saved;
  useUnsaved(dirty);

  const today = () => todayIn(timezone);

  // Hidden rows are HIDDEN, never dropped. Every entry carries forward independently — a
  // later entry that only sets Fajr leaves Dhuhr/Asr/Isha on whatever an earlier one gave —
  // so deleting a past entry silently CHANGES today's times. This is a view decision only;
  // `rows` (and therefore what `save` posts) still holds every one.
  const pastCount = hidden.filter(Boolean).length;

  const update = (i: number, patch: Partial<IqamahScheduleEntry>) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const setTime = (i: number, pr: (typeof PR)[number], v: string) =>
    update(i, { [pr]: v || undefined } as Partial<IqamahScheduleEntry>);
  // `hidden` is index-parallel to `rows`, so it has to move with them.
  const addRow = () => {
    setRows((rs) => [...rs, { from: today() }]);
    setHidden((h) => [...h, false]); // a row you just added is never "past"
  };
  const removeRow = (i: number) => {
    setRows((rs) => rs.filter((_, j) => j !== i));
    setHidden((h) => h.filter((_, j) => j !== i));
  };
  /**
   * The Jumu'ah times in force just BEFORE `from` — what a change on that date starts from.
   *
   * A change's Jumu'ah list replaces the whole list, so it used to start empty, with one "Add
   * time": a masjid with two Jumu'ahs that only wanted to move the second had to know to re-enter
   * the first as well, and it read as "a change can only set one Jumu'ah". Starting from the
   * current times turns it into editing them: change the 1st or the 2nd, add a 3rd, remove one.
   */
  const jumuahBefore = (from: string): string[] => {
    const earlier = rows.filter((o) => o.from && o.from < from && o.jumuah?.length).sort((a, b) => a.from.localeCompare(b.from));
    return earlier.length ? earlier[earlier.length - 1].jumuah! : baseJumuah;
  };

  const save = async () => {
    // The server keeps one change per date and drops one with no date — silently, so "saved" was
    // said over a change that never took effect. New rows start on today, which is how two came to
    // share a date.
    const dates = new Set<string>();
    for (const r of rows) {
      if (!PR.some((p) => r[p]) && !r.jumuah?.length) continue; // an empty row is just dropped
      if (!/^\d{4}-\d{2}-\d{2}$/.test(r.from)) return toast('A change has no date. Choose the day it starts.', 'error');
      if (dates.has(r.from)) return toast(`Two changes start on ${r.from}. Put them in one change, or move one to another day.`, 'error');
      if (r.jumuah?.some((t) => !t)) return toast("A Jumu'ah time in a change is empty. Enter it, or remove it.", 'error');
      dates.add(r.from);
    }
    setBusy(true);
    try {
      // Re-sync straight from the server's cleaned result: if it dropped an empty row, the
      // schedule prop's JSON can be unchanged (so the [saved] effect wouldn't re-run) — setting
      // rows here is what clears the "unsaved changes" state.
      const next = await onSave(rows);
      setRows(JSON.parse(JSON.stringify(next)));
      toast('Iqamah schedule saved.');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="iqsched">
      {rows.length === 0 && (
        <p className="hint" style={{ marginBlockStart: 0 }}>No scheduled changes yet — add one to set Iqamah times from a chosen date onward.</p>
      )}
      {pastCount > 0 && (
        <div className="row" style={{ gap: '0.5rem', alignItems: 'center', marginBlockEnd: '0.6rem', flexWrap: 'wrap' }}>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setShowPast((v) => !v)}>
            {showPast ? 'Hide' : 'Show'} {pastCount} past change{pastCount === 1 ? '' : 's'}
          </button>
          <span className="hint" style={{ margin: 0 }}>
            Changes older than {KEEP_PAST_DAYS} days are tucked away to keep this list to what's coming.
            They are still in effect — each one carries forward until a later change replaces it.
          </span>
        </div>
      )}
      {rows.map((r, i) => (hidden[i] && !showPast ? null : (
        <div key={i} className="iqsched-entry" style={{ background: 'var(--surface-1)', border: '1px solid var(--line)', borderRadius: 'var(--r-md)', padding: '0.85rem 0.9rem', marginBlockEnd: '0.6rem', ...(hidden[i] ? { opacity: 0.72 } : {}) }}>
          <div className="row-between" style={{ alignItems: 'flex-end', gap: '0.6rem', flexWrap: 'wrap', marginBlockEnd: '0.6rem' }}>
            <label className="field" style={{ margin: 0 }}>
              <span className="label">From this date</span>
              <input type="date" className="input" style={{ width: 'auto' }} value={r.from} onChange={(e) => update(i, { from: e.target.value })} />
            </label>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => removeRow(i)}><IconTrash size={14} /> Remove</button>
          </div>
          <div className="iqcal-fields">
            {PR.map((pr) => (
              <label key={pr} className="field" style={{ margin: 0 }}>
                <span className="label">{PRAYER_TITLE[pr]}</span>
                <input type="time" className="input" value={r[pr] ?? ''} onChange={(e) => setTime(i, pr, e.target.value)} />
                {ampmSlip(pr, r[pr]) && <span className="form-error" role="alert">{ampmSlip(pr, r[pr])}</span>}
              </label>
            ))}
          </div>
          <div style={{ marginBlockStart: '0.7rem' }}>
            <span className="label">Jumu'ah from this date</span>
            {r.jumuah?.length ? (
              <>
                <JumuahEditor ordinals times={r.jumuah} onChange={(j) => update(i, { jumuah: j.length ? j : undefined })} />
                <button type="button" className="btn btn--ghost btn--sm" style={{ marginBlockStart: '0.4rem' }} onClick={() => update(i, { jumuah: undefined })}>
                  Keep Jumu'ah as it is
                </button>
              </>
            ) : (
              <div className="row" style={{ gap: '0.6rem', alignItems: 'center', flexWrap: 'wrap' }}>
                <span className="hint" style={{ margin: 0 }}>Stays {jumuahBefore(r.from).join(' & ') || 'as it is'}.</span>
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => update(i, { jumuah: [...jumuahBefore(r.from)] })}>
                  Change Jumu'ah
                </button>
              </div>
            )}
          </div>
        </div>
      )))}
      <div className="row" style={{ gap: '0.6rem', alignItems: 'center', marginBlockStart: '0.4rem', flexWrap: 'wrap' }}>
        <button type="button" className="btn btn--ghost btn--sm" onClick={addRow} disabled={busy}><IconPlus size={14} /> Add a change</button>
        <button type="button" className="btn btn--primary btn--sm" onClick={save} disabled={busy || !dirty}><IconCheck size={14} /> Save schedule</button>
        {dirty && <span className="hint">You have unsaved changes.</span>}
      </div>
    </div>
  );
}

function PreviewImg({ src, portrait, alt }: { src: string; portrait: boolean; alt: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  const cls = `preview${portrait ? ' preview--portrait' : ''}`;
  if (failed) {
    return (
      <div className={cls} style={{ aspectRatio: portrait ? '9 / 16' : '16 / 9', display: 'grid', placeItems: 'center' }}>
        <span className="muted" style={{ fontSize: '0.85rem' }}>Preview will appear shortly…</span>
      </div>
    );
  }
  return <img className={cls} src={src} alt={alt} loading="lazy" onError={() => setFailed(true)} />;
}
