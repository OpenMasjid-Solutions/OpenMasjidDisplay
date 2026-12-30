// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
// Client-side mirror of the server domain types (see server/src/types.ts).

export type Quality = '720p' | '1080p';
export type Orientation = 'landscape' | 'portrait';
export type TimetableLayout = 'modern' | 'simple';
export type Lang = 'en' | 'ar' | 'ur';
export type CalcMethod = 'MWL' | 'ISNA' | 'Egypt' | 'Makkah' | 'Karachi' | 'Custom';
export type AsrMadhab = 'Standard' | 'Hanafi';
export type TimeFormat = '12h' | '24h';

/** What the host serving this panel supports — see server/src/capabilities.ts. A capability
 *  that is off is ABSENT from the UI, never shown disabled. */
export interface Capabilities {
  host: 'server' | 'pi';
  whatsapp: boolean;
  companion: boolean;
  sso: boolean;
  notifications: boolean;
  widget: boolean;
  terminal: boolean;
  remoteAccess: boolean;
  screens: 'fleet' | 'self';
  /** This panel can change things. False only on a Pi a Display server has adopted. */
  editable: boolean;
}

/** What to assume before the host has answered, and on a host too old to say. Everything on:
 *  this panel only ever ran on the server until the Pi learned to serve it, so assuming
 *  otherwise would hide features from the machine that actually has them. */
export const ALL_CAPABILITIES: Capabilities = {
  host: 'server',
  whatsapp: true,
  companion: true,
  sso: true,
  notifications: true,
  widget: true,
  terminal: true,
  remoteAccess: true,
  screens: 'fleet',
  // Editable, and this is the safe default rather than an arbitrary one: assuming a panel is
  // read-only before the host has answered would blank a server's whole app for a moment.
  editable: true,
};

export interface IqamahRule {
  mode: 'offset' | 'fixed' | 'none';
  offset?: number;
  fixed?: string;
}
export interface IqamahConfig {
  fajr: IqamahRule;
  dhuhr: IqamahRule;
  asr: IqamahRule;
  maghrib: IqamahRule;
  isha: IqamahRule;
}
export type IqamahYear = Record<string, Partial<Record<'fajr' | 'dhuhr' | 'asr' | 'maghrib' | 'isha' | 'jumuah', string>>>;
/** A scheduled "from this date onward" Iqamah change (see server types). */
export interface IqamahScheduleEntry {
  from: string;
  fajr?: string;
  dhuhr?: string;
  asr?: string;
  isha?: string;
  jumuah?: string[];
}
export interface Announcements {
  enabled: boolean;
  images: string[];
  start: string;
  end: string;
  everySeconds: number;
  forSeconds: number;
  imageSeconds: number;
}
export interface TickerMessage { id: string; text: string; start: string; end: string }
export interface Ticker { enabled: boolean; messages: TickerMessage[] }
export interface HadithItem { ar: string; en: string; cite?: string; prayers?: string[] }
export interface SalahHadith { enabled: boolean; minutes: number; items: HadithItem[]; disabledDefaults?: string[]; defaultPrayers?: Record<string, string[]> }
/** Blank the screen entirely during salah (minutes after each Iqāmah). */
export interface SalahBlackout { enabled: boolean; minutes: number }
/** A built-in hadith the display ships with (English + citation + shipped salah targeting). */
export interface HadithDefault { id: string; en: string; cite: string; prayers?: string[] }
export interface ProhibitedNotice { enabled: boolean; minutes: number; ticker?: boolean }
export interface IqamahCountdown { enabled: boolean; minutes: number }
/** Static heads-up about an upcoming per-day Iqāmah change, shown a few days before. */
export interface IqamahChangeNotice { enabled: boolean; daysBefore: number }
export type AdhanOffsets = Partial<Record<'fajr' | 'dhuhr' | 'asr' | 'maghrib' | 'isha', number>>;
export interface AdhanPopup { enabled: boolean; seconds: number }
export interface TimetableWidget { enabled: boolean }
export interface Timetable {
  id: string;
  name: string;
  themeId: string;
  accent?: string;
  /** custom gold accent colour (hex): Arabic names, Jumu'ah, next-prayer highlight */
  goldColor?: string;
  /** on-screen text colour: '' = auto contrast; or a hex */
  textColor?: string;
  orientation: Orientation;
  quality: Quality;
  layout: TimetableLayout;
  layoutCarousel: boolean;
  simpleBg: string;
  masjidName: string;
  location: string;
  latitude: number | null;
  longitude: number | null;
  method: CalcMethod;
  fajrAngle: number;
  ishaAngle: number;
  asrMadhab: AsrMadhab;
  timezone: string;
  timeFormat: TimeFormat;
  language: Lang;
  hijriOffset: number;
  gregorianOffset: number;
  iqamah: IqamahConfig;
  iqamahYear?: IqamahYear;
  iqamahSchedule?: IqamahScheduleEntry[];
  jumuah: string[];
  showSunrise: boolean;
  /** minutes after sunrise to show Ishrāq, or 0 to hide it */
  ishraqMinutes: number;
  /** id of the timetable this one copies its TIMES from, or '' for its own */
  linkedTo: string;
  /** a sound on this screen's stream at Adhan / Iqāmah; each `…Clip` is set by its upload endpoint,
   *  '' meaning the built-in beep */
  sound: { adhan: boolean; iqamah: boolean; adhanClip: string; iqamahClip: string };
  showCountdown: boolean;
  showDates: boolean;
  showLogo: boolean;
  showSeconds: boolean;
  /** where the seconds sit when they are shown: small beside the clock, or in its face */
  secondsStyle: 'stacked' | 'inline';
  showFooter: boolean;
  showCelestial: boolean;
  showName: boolean;
  bitrate720?: number;
  bitrate1080?: number;
  backgroundImage: string;
  logoImage: string;
  labels?: Record<string, string>;
  announcements?: Announcements;
  ticker?: Ticker;
  /** ticker scroll speed 1 (slow) … 10 (fast) */
  tickerSpeed?: number;
  salahHadith?: SalahHadith;
  salahBlackout?: SalahBlackout;
  prohibitedNotice?: ProhibitedNotice;
  iqamahCountdown?: IqamahCountdown;
  iqamahChangeNotice?: IqamahChangeNotice;
  adhanOffsets?: AdhanOffsets;
  adhanPopup?: AdhanPopup;
  widget?: TimetableWidget;
  footerNote: string;
  createdAt: string;
}

export type SourceType = 'camera' | 'hdmi';
export type SourceMode = 'direct' | 'normalize';
export interface Source {
  id: string;
  name: string;
  type: SourceType;
  url: string;
  mode: SourceMode;
  quality: Quality;
  enabled: boolean;
  createdAt: string;
}

export interface ContentRef {
  kind: 'timetable' | 'source' | 'off';
  id?: string;
}

export interface Tv {
  id: string;
  name: string;
  room?: string;
  defaultContent: ContentRef;
  override?: { content: ContentRef; until: number | null } | null;
  /** absent = 'rtsp' — every screen made before browser screens existed */
  kind?: TvKind;
  /** the unguessable token in a browser screen's public URL */
  webToken?: string;
  /** the Raspberry Pi driving this screen, for kind: 'pi'. Set when the device is adopted. */
  piDeviceId?: string;
  /** kind 'pi' only: degrees clockwise the picture is turned, for a TV hung on its side; 0 clears it */
  rotate?: 0 | 90 | 270;
  createdAt: string;
}

export interface ScheduleRule {
  id: string;
  name: string;
  enabled: boolean;
  targets: string[];
  content: ContentRef;
  days: number[];
  start: string;
  end: string;
  priority: number;
  createdAt: string;
}

/** Posting the Iqāmah-change notice to a WhatsApp group, via OpenMasjidOS. All off by default. */
export interface WhatsAppSettings {
  iqamahChange: boolean;
  /** the approved group's JID, or '' */
  groupId: string;
  /** its label when chosen, so it can still be named if approval is later withdrawn */
  groupLabel: string;
  /** whose changes to announce; '' = the first timetable */
  timetableId: string;
  /** days ahead of the change to post; 0 = on the day */
  daysBefore: number;
}

export type TvKind = 'rtsp' | 'web' | 'pi';

/** A Raspberry Pi running the display agent, as the dashboard sees it. */
export interface PiDeviceInfo {
  id: string;
  // No pairing code: the server never sends it. It is read off the television, which is the point.
  adopted: boolean;
  hostname: string;
  ip: string;
  model: string;
  agentVersion: string;
  tvId?: string;
  online: boolean;
  lastSeenAt: string;
  /** true when this device already runs what the server would give it, so Update is a no-op */
  upToDate?: boolean;
  /**
   * Whether ROOT on that screen has a server address it trusts.
   *
   * False on a screen adopted from this panel by address rather than by running the installer on
   * it: the installer is the only thing that writes the root-owned file naming the server, and
   * that file is what root fetches an installer from and dials a terminal out to. So on such a
   * screen Update and Terminal cannot work, and the panel says so instead of pretending.
   *
   * Undefined means an older agent that has never reported it, which is NOT the same as false.
   */
  rootLinked?: boolean;
  /** the last lines the agent logged, as it saw them. Display text only. */
  recentLog?: string[];
  logAt?: string;
  /** Load, memory and temperature, as the screen last reported them. */
  stats?: {
    load1: number; cores: number; cpuPercent: number;
    memUsedMb: number; memTotalMb: number; memPercent: number;
    tempC: number; uptimeSec: number;
  };
  statsAt?: string;
  /** The full journal from the screen, collected when asked for. Already ANSI-stripped. */
  journal?: string;
  /** when it was collected, so the viewer can say how stale it is */
  journalAt?: string;
  /** The Wi-Fi networks this screen can see, strongest first. */
  networks?: { ssid: string; signal: number; secured: boolean; active: boolean }[];
  /** The outcome of the last join OR forget. `ok: null` = joined, but the server was not proven
   *  reachable. `kind` says which action it answers — a forget reported as a join reads as 'the last
   *  attempt did not work', which is the opposite of what happened. */
  wifiResult?: { ok: boolean | null; detail: string; at: string; kind?: 'join' | 'forget' };
  /** When an install was last asked for, so the card can say it is busy for the couple of minutes
   *  it takes. Not proof of anything: the version changing is what says it worked. */
  updateAskedAt?: number;
  /** How the screen is attached to the network. Undefined — not 'none' — until the device has
   *  checked in with an agent new enough to report it, which is a different thing from being
   *  unplugged and has to be drawn differently. */
  net?: PiDeviceNet;
  /** The answer to the last console command. One answer, not a transcript — the scrollback is
   *  kept in the browser showing it, because the store is a file on the masjid's own volume. */
  shellResult?: { id: string; cmd: string; out: string; code: number | null; ms: number; at: string };
  /** Whether the screen's OUTPUT is off, as the DEVICE reads it — not as we last commanded it. A
   *  television somebody unplugged and a nightly schedule that fired both have to show correctly. */
  displayOff?: boolean;
  /** Turn the output off overnight. Enforced on the device from its own clock, so it still happens
   *  on a night the masjid's internet is down. */
  displaySchedule?: { enabled: boolean; offAt: string; onAt: string };
  /** And reboot nightly, by the same mechanism. */
  rebootSchedule?: { enabled: boolean; at: string };
  /** The screen's own timezone, as its system has it. A wrong one makes every prayer time on the
   *  wall wrong, confidently, which is why the panel shows it rather than assuming. */
  timezone?: string;
  /** The forced HDMI mode from the device's own boot config, or 'auto'. Reported BY the device,
   *  because an unconfirmed one puts itself back and the panel has to show what is true after that. */
  videoMode?: string;
  /** True while a forced mode is provisional: the screen reverts it in a few minutes unless
   *  somebody confirms the picture is fine. */
  videoModePending?: boolean;
  /** What the screen last said about a mode change, including that it was reverted. */
  videoModeResult?: string;
  /** When the screen last sent a picture of itself. The picture is fetched separately; this is what
   *  says whether the one we would fetch is the one we just asked for. */
  screenshotAt?: string;
}

export interface PiDeviceNet {
  /** Ethernet wins when both are up, because the cable is what carries the traffic. */
  link: 'ethernet' | 'wifi' | 'none';
  /** The Wi-Fi network it is on. Empty unless link is 'wifi'. */
  ssid: string;
  /** 0-100. Zero unless link is 'wifi'. */
  signal: number;
  /** Whether the radio is switched on — distinct from whether there is a radio at all. */
  radio: boolean;
  /** Whether this device has Wi-Fi hardware. Wi-Fi is not offered for a screen without it. */
  hasWifi: boolean;
}

export interface Settings {
  defaultQuality: Quality;
  scheduleTimezone: string;
  volunteerEnabled: boolean;
  /** also serve the volunteer page on the main address / over remote access (default on) */
  volunteerRemote: boolean;
  whatsapp: WhatsAppSettings;
  /** BETA: offer browser screens as an alternative to an RTSP decoder */
  webScreensBeta: boolean;
}

/** Why this masjid can or cannot send — the platform's vocabulary, each needing its own
 *  sentence. `no-fabric` and `not-allowed` are this app's own additions. */
export type WhatsAppReason = 'ready' | 'not-configured' | 'not-linked' | 'unreachable' | 'not-allowed' | 'no-fabric';

/**
 * The platform later said its own "sent" for a message cannot be trusted — see the server's own
 * WhatsAppLogEntry for the incident this exists for. "pending" will be announced again on the usual
 * schedule, "resent" already has been, and "stale" announced a change that has since taken effect,
 * so re-sending it would be confusing rather than helpful and it is left for a person to look at.
 */
export type WhatsAppSuspect = 'pending' | 'resent' | 'stale';

export interface WhatsAppLogEntry {
  at: string;
  event: 'iqamah-change';
  /** the group JID — an id, never a name or a body */
  recipient: string;
  effectiveFrom: string;
  /** `queued` is the platform accepting it; `sent` is the platform saying it went to WhatsApp
   *  (not a delivery receipt — WhatsApp gives none); `failed` and `expired` both mean it did
   *  not go. An entry stays `queued` when the platform is too old to be asked. */
  outcome: 'queued' | 'sent' | 'failed' | 'expired';
  /** when the platform's verdict was recorded */
  settledAt?: string;
  /** set when the platform withdrew its own "sent" for this message */
  suspect?: WhatsAppSuspect;
  /** why the link was down, in the platform's words. More values may appear, so this is a plain
   *  string and anything unrecognised is worded generically rather than shown raw. */
  suspectCause?: string;
  /** the poster image went too, rather than text alone */
  asImage?: boolean;
  error?: string;
  manual?: boolean;
}

export interface WhatsAppStatus {
  available: boolean;
  reason: WhatsAppReason;
  /** can OpenMasjidOS carry the poster image? False on an older platform, which means the
   *  notice goes as text instead. */
  media: boolean;
  /** the platform's own decoded-bytes cap for an image; 0 when unknown */
  maxMediaBytes: number;
  /** only the groups the OpenMasjidOS admin approved for this app */
  groups: { id: string; label: string }[];
  /** the exact message that would be posted — the caption when the poster goes with it,
   *  the whole notice when it cannot. Null when there is nothing to announce. */
  preview: string | null;
  /** why there is no preview */
  previewNote: string | null;
  /** newest first */
  log: WhatsAppLogEntry[];
}

export interface TvStatus {
  tvId: string;
  effective: ContentRef;
  source: 'override' | 'schedule' | 'default';
  ruleId?: string;
  /** a screen is currently pulling this RTSP stream (online); false = offline */
  streamReady: boolean;
  /** the timetable stopped updating, so the times on that screen are NOT current
   *  (can be true while a decoder is happily reading the frozen picture) */
  contentStale?: boolean;
  /** why: frozen renderer, or a wrong machine clock (frame age says nothing then) */
  staleReason?: 'frozen' | 'clock';
  /** age in ms of the frame being published, when known */
  frameAgeMs?: number;
}

export interface ThemePreset {
  id: string;
  label: string;
  palette: Record<string, string>;
}

/** A click-to-edit text region on the live preview (fractions of the canvas). */
export interface Hotspot {
  id: string;
  value: string;
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
}

export interface AppState {
  authRequired: boolean;
  settings: Settings;
  timetables: Timetable[];
  sources: Source[];
  tvs: Tv[];
  schedules: ScheduleRule[];
  themes: ThemePreset[];
  /** built-in ahadith on Salāh (for the enable/disable checklist) */
  hadithDefaults: HadithDefault[];
  statuses: TvStatus[];
  /** The screen-facing RTSP port. The link's host is filled in by the browser. */
  rtsp: { port: number; transport: string };
  /** OpenMasjidOS base URL when running under the platform, else '' (for A2 sync). */
  omosBase: string;
  /** volunteer mode: whether a PIN is set, and the host port the page is shown on */
  volunteer: { pinSet: boolean; port: number };
  /**
   * On a standalone Raspberry Pi: this screen's own device facts.
   *
   * A server sends a LIST of devices, fetched separately, because it manages many. A standalone
   * screen is the device, so the facts ride on the state the panel already polls — and the Wi-Fi
   * section renders against this instead of against a row picked out of a fleet.
   */
  pi?: Pick<PiDeviceInfo, 'id' | 'net' | 'networks' | 'wifiResult'>;
  /** changes are not reaching the disk, so a restart would lose them */
  saveFailed?: boolean;
  /** which slideshow pictures are QR cards for a donation appeal, and any taken off for now */
  qrSlides?: QrSlide[];
  serverNow: number;
}

/** The dashboard's clock. An empty timezone is the browser's own. */
export interface ClockLook {
  show: boolean;
  hour24: boolean;
  timezone: string;
}

/** What the dashboard's own top bar shows, so ours can match it. */
export interface PlatformShell {
  /** both left out by an OpenMasjidOS too old to say */
  style?: 'colorful' | 'plain';
  clock?: ClockLook;
  masjidName: string;
  apps: { id: string; name: string; running: boolean }[];
}

/** The masjid's details as OpenMasjidOS holds them; '' or null = not set there. */
export interface MasjidProfile {
  name: string;
  address: string;
  timezone: string;
  latitude: number | null;
  longitude: number | null;
}

/** An appeal OpenMasjid Donations says can take money now. */
export interface DonationAppeal {
  id: string;
  title: string;
  type: string;
  url: string;
  testMode: boolean;
}

/** A slideshow picture drawn from an appeal (server/src/donationSlides.ts). */
export interface QrSlide {
  timetableId: string;
  file: string;
  appealId: string;
  title: string;
  hidden?: 'closed' | 'not-ready' | 'offline' | 'deleted' | 'unavailable';
}

/** One release section of the shipped CHANGELOG.md, as parsed by the server
 *  (server/src/changelog.ts). `items` are bullets/paragraphs in file order, still
 *  carrying their inline **bold** and `code` markers for the panel to format. */
export interface Release {
  version: string;
  items: string[];
}
