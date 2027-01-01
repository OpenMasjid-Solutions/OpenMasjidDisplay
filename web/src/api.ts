// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
import type {
  AppState,
  Timetable,
  Source,
  Tv,
  ScheduleRule,
  Settings,
  ContentRef,
  Hotspot,
  IqamahYear,
  IqamahScheduleEntry,
  Release,
  WhatsAppStatus,
  PiDeviceInfo,
  Capabilities,
  DonationAppeal, MasjidProfile, PlatformShell,
} from './types';
import { withBase } from './base';

let onUnauth: () => void = () => {};
export function setUnauthHandler(fn: () => void): void {
  onUnauth = fn;
}

async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
  // Every call is an absolute in-app path; behind the tunnel it must stay under our prefix.
  const res = await fetch(withBase(path), {
    method,
    headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    /* empty body */
  }
  if (!res.ok) {
    // A refused password or PIN is also a 401, but it is an answer to what was just typed, not a
    // session that ended: say what the server said, and leave the form where it is.
    const signingIn = /\/(login|setup)$/.test(path);
    if (res.status === 401 && !signingIn) onUnauth();
    const fallback = res.status === 401 ? 'Please sign in.' : `Request failed (${res.status})`;
    throw new Error((data as { error?: string })?.error ?? fallback);
  }
  return data as T;
}

export const api = {
  session: () =>
    req<{
      needsSetup: boolean;
      authed: boolean;
      hasPassword: boolean;
      sso: { enabled: boolean; reachable?: boolean; username?: string; dashboard?: string };
      capabilities?: Capabilities;
      /** a Raspberry Pi running on its own wants the code from its television before it will
       *  create an account; an OpenMasjidOS server has no such code and never sends this */
      setupCodeRequired?: boolean;
      /** false when the panel was reached from outside the masjid (through the OpenMasjidOS
       *  tunnel): the server refuses a password there, so none is offered. Absent = allowed. */
      passwordSignIn?: boolean;
    }>('GET', '/api/session'),
  setup: (password: string, code?: string) => req<{ ok: boolean }>('POST', '/api/setup', { password, ...(code ? { code } : {}) }),
  login: (password: string) => req<{ ok: boolean }>('POST', '/api/login', { password }),
  logout: () => req<{ ok: boolean }>('POST', '/api/logout'),
  state: () => req<AppState>('GET', '/api/state'),

  saveSettings: (s: Partial<Settings>) => req<Settings>('PUT', '/api/settings', s),
  saveVolunteerConfig: (enabled: boolean, pin?: string) =>
    req<{ ok: boolean; enabled: boolean; pinSet: boolean }>('PUT', '/api/volunteer-config', { enabled, pin }),
  volunteerInfo: () => req<{ publicUrl: string; publicConfigured: boolean }>('GET', '/api/volunteer-info'),

  createTimetable: (b: Partial<Timetable>) => req<Timetable>('POST', '/api/timetables', b),
  updateTimetable: (id: string, b: Partial<Timetable>) => req<Timetable>('PUT', `/api/timetables/${id}`, b),
  duplicateTimetable: (id: string) => req<Timetable>('POST', `/api/timetables/${id}/duplicate`),
  deleteTimetable: (id: string) => req('DELETE', `/api/timetables/${id}`),
  uploadBackground: (id: string, dataUrl: string) =>
    req<Timetable>('POST', `/api/timetables/${id}/background`, { data: dataUrl }),
  removeBackground: (id: string) => req<Timetable>('DELETE', `/api/timetables/${id}/background`),
  uploadLogo: (id: string, dataUrl: string) =>
    req<Timetable>('POST', `/api/timetables/${id}/logo`, { data: dataUrl }),
  removeLogo: (id: string) => req<Timetable>('DELETE', `/api/timetables/${id}/logo`),

  uploadSound: (id: string, slot: 'adhan' | 'iqamah', dataUrl: string) =>
    req<Timetable>('POST', `/api/timetables/${id}/sound/${slot}`, { data: dataUrl }),
  removeSound: (id: string, slot: 'adhan' | 'iqamah') => req<Timetable>('DELETE', `/api/timetables/${id}/sound/${slot}`),
  /** What a slot plays, as a WAV — its uploaded sound or the built-in beep. `v` only defeats a
   *  cached copy of the previous upload. */
  soundUrl: (id: string, slot: 'adhan' | 'iqamah', v: string) =>
    withBase(`/api/timetables/${id}/sound/${slot}?v=${encodeURIComponent(v || 'beep')}`),

  importIqamahCsv: (id: string, csvText: string) =>
    req<{ ok: boolean; rows: number; errors: string[]; data: IqamahYear }>('POST', `/api/timetables/${id}/iqamah-csv`, { data: csvText }),
  clearIqamahCsv: (id: string) => req<Timetable>('DELETE', `/api/timetables/${id}/iqamah-csv`),
  saveIqamahSchedule: (id: string, schedule: IqamahScheduleEntry[]) =>
    req<{ ok: boolean; entries: number; schedule: IqamahScheduleEntry[] }>('PUT', `/api/timetables/${id}/iqamah-schedule`, { schedule }),
  iqamahCsvUrl: (id: string, mode?: 'template') =>
    withBase(`/api/timetables/${id}/iqamah-csv${mode ? `?mode=${mode}` : ''}`),

  /** The announcement poster for the NEXT scheduled Iqamah change (PNG attachment).
   *  404s with a JSON reason when nothing is scheduled ahead, so fetch it rather than
   *  linking straight to it. */
  iqamahChangeImageUrl: (id: string) => withBase(`/api/timetables/${id}/iqamah-change.png`),

  uploadAnnouncement: (id: string, dataUrl: string, name: string) =>
    req<Timetable>('POST', `/api/timetables/${id}/announcements`, { data: dataUrl, name }),
  removeAnnouncement: (id: string, file: string) =>
    req<Timetable>('DELETE', `/api/timetables/${id}/announcements/${encodeURIComponent(file)}`),
  /** What OpenMasjid Donations is collecting for, or why there is nothing to choose from. */
  /** the masjid's details from OpenMasjidOS, or null when it has none to give */
  shell: () => req<{ shell: PlatformShell | null; self: string }>('GET', '/api/shell'),
  masjidProfile: () => req<{ masjid: MasjidProfile | null }>('GET', '/api/masjid-profile'),
  donationAppeals: () => req<{ appeals: DonationAppeal[]; why: string; missing?: boolean }>('GET', '/api/donations/appeals'),
  addQrSlide: (id: string, appealId: string) => req<Timetable>('POST', `/api/timetables/${id}/qr-slides`, { appealId }),
  announcementImageUrl: (id: string, file: string) =>
    withBase(`/api/timetables/${id}/announcements/${encodeURIComponent(file)}`),

  /** Live PNG preview of an unsaved timetable form; returns an object URL. */
  previewLive: async (body: Partial<Timetable>): Promise<string> => {
    const res = await fetch(withBase('/api/preview'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      credentials: 'same-origin',
    });
    if (res.status === 401) {
      onUnauth();
      throw new Error('Please sign in.');
    }
    if (!res.ok) throw new Error('Could not render the preview.');
    return URL.createObjectURL(await res.blob());
  },

  /** Click-to-edit text regions for the live editor. */
  previewMeta: (body: Partial<Timetable>) => req<{ hotspots: Hotspot[] }>('POST', '/api/preview-meta', body),

  /** Printable month of computed prayer times (browser "Save as PDF"). */
  timetablePrintUrl: (id: string) => withBase(`/api/timetables/${id}/print`),

  /** Embed info for the public web widget: the VERIFIED public-tunnel URL (or '') and
   *  whether remote access is configured. The LAN URL + snippet are built client-side
   *  from window.location.origin (correct scheme/port). */
  widgetInfo: (id: string) =>
    req<{ enabled: boolean; publicUrl: string; publicConfigured: boolean }>('GET', `/api/timetables/${id}/widget-info`),

  createSource: (b: Partial<Source>) => req<Source>('POST', '/api/sources', b),
  updateSource: (id: string, b: Partial<Source>) => req<Source>('PUT', `/api/sources/${id}`, b),
  deleteSource: (id: string) => req('DELETE', `/api/sources/${id}`),
  testSource: (url: string) => req<{ ok: boolean; transport?: string; message: string }>('POST', '/api/sources/test', { url }),

  createTv: (b: Partial<Tv>) => req<Tv>('POST', '/api/tvs', b),
  updateTv: (id: string, b: Partial<Tv>) => req<Tv>('PUT', `/api/tvs/${id}`, b),
  deleteTv: (id: string) => req('DELETE', `/api/tvs/${id}`),
  setTv: (id: string, content: ContentRef, until: number | null) =>
    req<Tv>('POST', `/api/tvs/${id}/set`, { content, until }),
  resumeTv: (id: string) => req<Tv>('POST', `/api/tvs/${id}/resume`),

  /** A browser screen's address: the LAN path, plus the public HTTPS one when the admin's
   *  remote access is routing this app (the same authoritative source the widget uses). */
  screenInfo: (id: string) =>
    req<{ path: string; publicUrl: string; publicConfigured: boolean }>('GET', `/api/tvs/${id}/screen-info`),

  /** Raspberry Pi agents this masjid has seen — pending ones waiting to be adopted, and
   *  adopted ones with their liveness. */
  piDevices: () => req<{ devices: PiDeviceInfo[] }>('GET', '/api/pi/devices'),

  /** Adopt the screen showing this code, creating the screen it will drive. */
  piAdopt: (code: string, name: string) => req<{ tv: Tv }>('POST', '/api/pi/adopt', { code, name }),
  /** Adopt a Pi by its address, signing in to its own panel. See the link route in api.ts. */
  piLink: (address: string, password: string, name: string, server?: string) =>
    req<{ tv: Tv }>('POST', '/api/pi/link', { address, password, name, server }),
  /** The two below are served by a PI's own panel, not by a display server — see ServerLink.tsx. */
  piLinkStatus: () =>
    req<{ server: string; adopted: boolean; code: string; connected: boolean; status: string }>('GET', '/api/pi/link'),
  /** Point this screen at a display server, or at none when given ''. */
  piJoinServer: (server: string) => req<{ ok: boolean; server: string; adopted: boolean }>('POST', '/api/pi/link', { server }),

  /** Ask a Pi to do something. 202 means QUEUED, not done: the device is not reachable from here,
   *  it collects the instruction on its own poll within about five seconds. */
  /** Leave an instruction for a Pi to collect on its next poll. Never "done" — always "asked". */
  piCommand: (
    id: string,
    action:
      | 'restart'
      | 'update'
      | 'reboot'
      | 'reinstall'
      | 'logs'
      | 'wifi-on'
      | 'wifi-off'
      | 'wifi-join'
      | 'wifi-forget'
      | 'wifi-rescan'
      | 'shell'
      | 'display-off'
      | 'display-on'
      | 'screenshot'
      | 'set-timezone'
      | 'set-video-mode'
      | 'keep-video-mode',
    /** Only for 'wifi-join'. The passphrase is used once on the device and never logged. */
    wifi?: { ssid: string; psk: string },
    /** Only for 'shell'. One line, run on the screen as its own unprivileged user. */
    shell?: string,
    /** Only for 'set-timezone' / 'set-video-mode'. Checked here for a quick answer and again by
     *  root on the device, which is the check that actually protects it. */
    text?: string,
  ) =>
    req<{ queued: boolean }>(
      'POST',
      `/api/pi/${id}/command`,
      wifi ? { action, wifi } : shell ? { action, shell } : text ? { action, text } : { action },
    ),

  /** When this screen turns its own output off overnight. Stored and carried on the device's poll —
   *  the device acts on it from its own clock, so it works with the internet down. */
  piDisplaySchedule: (id: string, s: { enabled: boolean; offAt: string; onAt: string }) =>
    req<{ ok: boolean }>('PUT', `/api/pi/${id}/display-schedule`, s),

  /** And when it reboots itself, by the same mechanism. */
  piRebootSchedule: (id: string, s: { enabled: boolean; at: string }) =>
    req<{ ok: boolean }>('PUT', `/api/pi/${id}/reboot-schedule`, s),

  /**
   * "Somebody is watching this screen."
   *
   * Called repeatedly while a live-preview window is open. It pushes a deadline a few seconds out;
   * the screen sends a picture on each of its polls for as long as that holds, and stops on its own
   * when it lapses. A deadline rather than an on/off switch because there is no reliable "off" — a
   * closed tab sends nothing.
   */
  piPreview: (id: string) =>
    req<{ ok: boolean; forMs: number; screenshotAt?: string }>('POST', `/api/pi/${id}/preview`),

  /**
   * Ask for a terminal on a screen.
   *
   * Returns the session id and how long the screen has to pick it up. The SECRET the screen must
   * present never comes here — it goes to the device on its own poll, so a compromised panel
   * session cannot impersonate a screen.
   */
  piTerminalOpen: (id: string, rows: number, cols: number) =>
    req<{ id: string; claimMs: number }>('POST', `/api/pi/${id}/terminal`, { rows, cols }),
  /** Forget a device: it goes back to showing a fresh pairing code. Its screen is kept. */
  piForget: (id: string) => req<{ ok: boolean }>('POST', `/api/pi/${id}/forget`),

  createSchedule: (b: Partial<ScheduleRule>) => req<ScheduleRule>('POST', '/api/schedules', b),
  updateSchedule: (id: string, b: Partial<ScheduleRule>) => req<ScheduleRule>('PUT', `/api/schedules/${id}`, b),
  deleteSchedule: (id: string) => req('DELETE', `/api/schedules/${id}`),

  testNotification: () =>
    req<{ baseUrlSet: boolean; hasSecret: boolean; baseUrlLoopback: boolean; baseUrl: string; appId: string; delivered: boolean; reason?: string }>('POST', '/api/notify-test'),

  /** Can this masjid post to WhatsApp, which groups may we use, what would we send, and what
   *  have we queued so far — one call, because the settings section needs all four at once. */
  whatsappStatus: () => req<WhatsAppStatus>('GET', '/api/whatsapp'),

  /** Post the Iqāmah-change notice now. Resolves on 202 — QUEUED, not sent: the platform
   *  paces every message, so delivery is minutes away and hours inside quiet hours. */
  whatsappSendNow: () => req<{ queued: boolean; asImage: boolean }>('POST', '/api/whatsapp/send-now'),

  /** Release notes shipped inside this build (account menu → "What's new"). Already split
   *  into sections server-side; `items` keep their inline **bold** / `code` markers. */
  changelog: () => req<{ releases: Release[] }>('GET', '/api/changelog'),
};

/** The simple mobile volunteer page (served on its own port; PIN-gated). */
export interface VolunteerTv {
  id: string;
  name: string;
  room: string;
  now: { kind: 'timetable' | 'source' | 'off'; id?: string; label: string };
  overridden: boolean;
  ready: boolean;
  /** the timetable on this screen stopped updating — times shown are NOT current */
  stale?: boolean;
}
export interface VolunteerData {
  tvs: VolunteerTv[];
  options: { timetables: { id: string; name: string }[]; sources: { id: string; name: string; type: string }[] };
}
export interface VolunteerReport {
  id: string;
  plate: string;
  description: string;
  location: string;
  reason: string;
  imageCount: number;
  targets: string[];
  createdAt: string;
}
export interface VolunteerReportsData {
  reports: VolunteerReport[];
  timetables: { id: string; name: string }[];
}
export interface NewReport {
  plate: string;
  description: string;
  location: string;
  reason: string;
  images: string[];
  targets: string[];
}
// Under the OS tunnel (/<appId>/volunteer) these resolve under the prefix like every other call:
// `req` and `withBase` add it (base.ts). Empty on the LAN / volunteer port.
export const volApi = {
  session: () => req<{ enabled: boolean; authed: boolean }>('GET', `/api/volunteer/session`),
  login: (pin: string) => req<{ ok: boolean }>('POST', `/api/volunteer/login`, { pin }),
  logout: () => req<{ ok: boolean }>('POST', `/api/volunteer/logout`),
  tvs: () => req<VolunteerData>('GET', `/api/volunteer/tvs`),
  set: (id: string, content: ContentRef) => req<{ ok: boolean }>('POST', `/api/volunteer/tvs/${id}/set`, { content }),
  resume: (id: string) => req<{ ok: boolean }>('POST', `/api/volunteer/tvs/${id}/resume`),
  reports: () => req<VolunteerReportsData>('GET', `/api/volunteer/reports`),
  addReport: (body: NewReport) => req<{ report: VolunteerReport }>('POST', `/api/volunteer/reports`, body),
  removeReport: (id: string) => req<{ ok: boolean }>('DELETE', `/api/volunteer/reports/${id}`),
  reportImageUrl: (id: string) => withBase(`/api/volunteer/reports/${id}/image`),
};
