// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/**
 * Shared domain types for OpenMasjid Display.
 *
 * The platform injects no masjid profile, so everything masjid-specific lives
 * here and is persisted to the app's own data volume (see store.ts). Install
 * settings only seed sensible defaults on first run.
 */

export type Quality = '720p' | '1080p';
export type Orientation = 'landscape' | 'portrait';
/**
 * Which on-screen design a timetable draws with (see render/svg.ts).
 *
 * `modern` is the themed design — glass panels, the countdown ring, a scene behind everything.
 * `simple` is the flat page modelled on a real installed wall display.
 *
 * It used to be `centered | clockTop | split | simple`, where the first three were arrangements of
 * one look that v0.37.0 collapsed into a single design. They drew identical pixels for thirty
 * releases and were kept only so stored timetables still rendered; `modern` is that same design
 * under the name it has always deserved, and normLayout migrates all three onto it.
 */
export type TimetableLayout = 'modern' | 'simple';
export type Lang = 'en' | 'ar' | 'ur';
export type CalcMethod = 'MWL' | 'ISNA' | 'Egypt' | 'Makkah' | 'Karachi' | 'Custom';
export type AsrMadhab = 'Standard' | 'Hanafi';
export type TimeFormat = '12h' | '24h';

/** How a prayer's Iqamah time is decided. */
export interface IqamahRule {
  mode: 'offset' | 'fixed' | 'none';
  /** minutes after the Adhan (mode: 'offset') */
  offset?: number;
  /** wall-clock "HH:MM" (mode: 'fixed') */
  fixed?: string;
}

export interface IqamahConfig {
  fajr: IqamahRule;
  dhuhr: IqamahRule;
  asr: IqamahRule;
  maghrib: IqamahRule;
  isha: IqamahRule;
}

/** Per-day Iqamah override times (CSV import or the calendar editor), keyed by "MM-DD"
 *  (repeats each year). Each value maps a prayer key to a "HH:MM" clock time; where a date
 *  has an entry it wins over the IqamahConfig rule, and missing dates fall back to the rule.
 *  Maghrib is NEVER stored here — it always follows the calculated sunset time plus its
 *  Iqamah offset (a fixed clock time can't track the drifting sunset). */
export type IqamahYear = Record<string, Partial<Record<'fajr' | 'dhuhr' | 'asr' | 'maghrib' | 'isha' | 'jumuah', string>>>;

/** A scheduled Iqamah change. From the absolute date `from` ("YYYY-MM-DD") onward, the
 *  given prayers use these fixed "HH:MM" times (and, if set, these Jumu'ah times) — and
 *  KEEP using them until a later entry's date takes over. Unlike IqamahYear (a per-DAY
 *  map), a schedule entry holds indefinitely forward: the common "we moved Fajr on March 1
 *  and it stayed that way" case. Each prayer carries forward independently (an entry that
 *  only sets Fajr leaves the others on whatever the previous entry/rule gave). Maghrib is
 *  never scheduled — it always follows the calculated sunset plus its Iqamah offset. */
export interface IqamahScheduleEntry {
  /** absolute effective date, "YYYY-MM-DD" */
  from: string;
  fajr?: string;
  dhuhr?: string;
  asr?: string;
  isha?: string;
  /** Jumu'ah time(s) "HH:MM" effective from this date (replaces the base Jumu'ah times) */
  jumuah?: string[];
}

/** Image announcement slideshow: between spells of the normal display, the uploaded
 *  images cycle as the backdrop (prayer times stay on top), within a daily window. */
export interface Announcements {
  enabled: boolean;
  /** uploaded image filenames under /data/uploads */
  images: string[];
  /** daily active window "HH:MM" ('' = all day) */
  start: string;
  end: string;
  /** seconds the normal timetable shows before the slideshow runs */
  everySeconds: number;
  /** seconds the slideshow runs before the main layout takes back over */
  forSeconds: number;
  /** seconds each image is shown */
  imageSeconds: number;
}

/** One scrolling ticker message, optionally scheduled to a daily window. */
export interface TickerMessage {
  id: string;
  text: string;
  /** daily window "HH:MM" ('' = always, while the ticker is enabled) */
  start: string;
  end: string;
}
/** A bottom scrolling ticker of short messages. */
export interface Ticker {
  enabled: boolean;
  messages: TickerMessage[];
}

/** One hadith, optionally in both Arabic and English (either may be empty). */
export interface HadithItem {
  ar: string;
  en: string;
  /** short source attribution shown under the text (e.g. "al-Tirmidhī:413") */
  cite?: string;
  /** salawāt to show this after (prayer keys); empty/omitted = shown after any prayer */
  prayers?: string[];
}

/** During salah (the minutes after Iqāmah), show a hadith over a dimmed background. The
 *  display rotates through a built-in library of ahadith on Salāh plus any the admin
 *  adds. Individual built-ins can be turned off (see defaultHadith.ts). */
export interface SalahHadith {
  enabled: boolean;
  /** how many minutes after each Iqāmah to show the hadith overlay */
  minutes: number;
  /** the admin's own hadith (each with Arabic and/or English) */
  items: HadithItem[];
  /** ids of built-in ahadith the admin has turned OFF (all built-ins are on by default) */
  disabledDefaults?: string[];
  /** per-built-in salah targeting override (id → prayer keys); absent = use the shipped default */
  defaultPrayers?: Record<string, string[]>;
}

/** During salah (the minutes after each Iqāmah), black the screen out completely — no
 *  times, no hadith, nothing — so it isn't a distraction while the congregation prays.
 *  Mutually exclusive with the salah hadith overlay; if both are somehow on, the
 *  blackout wins. */
export interface SalahBlackout {
  enabled: boolean;
  /** how many minutes after each Iqāmah to keep the screen black */
  minutes: number;
}

/** A full-screen notice during the makrūh "prohibited" window before Dhuhr (zawāl),
 *  counting down to the Dhuhr Adhan. */
export interface ProhibitedNotice {
  enabled: boolean;
  /** how many minutes before the Dhuhr Adhan to show it */
  minutes: number;
  /** show a red scrolling message along the bottom (overriding any ticker) instead of
   *  the full-screen notice */
  ticker?: boolean;
}

/** A full-screen countdown shown for the last minutes before each Iqāmah. */
export interface IqamahCountdown {
  enabled: boolean;
  /** how many minutes before the Iqāmah the full-screen countdown takes over */
  minutes: number;
}

/** A static, plain-language heads-up shown in the bottom band when an upcoming per-day
 *  Iqāmah change (from iqamahYear) is within `daysBefore` days — e.g. "From Friday, Asr
 *  will be at 5:30 PM". Sits above the scrolling ticker (both can show at once) and shows
 *  even when the ticker is off. */
export interface IqamahChangeNotice {
  enabled: boolean;
  /** how many days before the change takes effect to start showing the heads-up */
  daysBefore: number;
}

/** Per-prayer minutes to add to the calculated Adhan time, for masjids that call the
 *  Adhan a few minutes after the astronomical time. Applies to the DISPLAYED Adhan (and,
 *  for offset-mode Iqāmah, shifts the Iqāmah with it) and to the "when does the next
 *  prayer come in" countdown; Sunrise and the sun/moon position stay on the true
 *  astronomical times. */
export type AdhanOffsets = Partial<Record<'fajr' | 'dhuhr' | 'asr' | 'maghrib' | 'isha', number>>;

/** A small, brief pop-up shown when an Adhan time arrives ("It's time for Fajr"), drawn
 *  over the normal layout (not a full-screen takeover). */
export interface AdhanPopup {
  enabled: boolean;
  /** how many seconds the pop-up stays on screen after the Adhan */
  seconds: number;
}

/**
 * A sound played on this screen's RTSP stream when the Adhan or the Iqāmah arrives.
 *
 * Both switches off means the stream carries NO audio track at all, which is the default and
 * what every screen had before this existed — a television that cannot cope with an audio track
 * never sees one unless a masjid asked for it.
 */
export interface TimetableSound {
  /** play at each of the five calls (Dhuhr's call included on a Friday) */
  adhan: boolean;
  /** play when a congregation lines up — on a Friday that is each Jumu'ah, not Dhuhr */
  iqamah: boolean;
  /** each slot's uploaded clip, by stored filename, or '' for the built-in beep. The two may name
   *  the same file — a timetable from before they were separate plays its one clip at both. */
  adhanClip: string;
  iqamahClip: string;
}

/** Public embeddable web widget: a compact vertical list of just the prayer times +
 *  Jumu'ah (NOT the full TV display), served unauthenticated for this timetable so a
 *  masjid can embed it on their own website. Off by default. */
export interface TimetableWidget {
  enabled: boolean;
}

/** A full-screen prayer-times display, themeable per room. */
export interface Timetable {
  id: string;
  name: string;
  /** palette preset key (see render/theme.ts) */
  themeId: string;
  /** optional custom primary/accent colour (hex) overriding the preset (rings, Iqamah, active row) */
  accent?: string;
  /** optional custom gold accent colour (hex): Arabic names, Jumu'ah, the next-prayer highlight */
  goldColor?: string;
  /** on-screen text colour: '' = auto (theme, or auto-contrast against a light photo); or a hex */
  textColor?: string;
  orientation: Orientation;
  quality: Quality;
  /** stream bitrate caps (kbps) for the RTSP video, per output size; blank = default */
  bitrate720?: number;
  bitrate1080?: number;
  /** on-screen arrangement preset */
  layout: TimetableLayout;
  /** rotate through the layouts over the day to avoid screen burn-in */
  layoutCarousel: boolean;
  /** flat page background colour (hex) for the `simple` layout only — that layout has no
   *  themed scene/glass, just this colour with the text auto-flipped light/dark to read on
   *  it. '' = white, matching the plain wall-mounted displays it was modelled on. */
  simpleBg: string;
  masjidName: string;
  /** optional location line under the name (e.g. "Lansdale, Pennsylvania"); '' hides it */
  location: string;
  latitude: number | null;
  longitude: number | null;
  method: CalcMethod;
  /** Fajr sun-depression angle (degrees), used when method is 'Custom' */
  fajrAngle: number;
  /** Isha sun-depression angle (degrees), used when method is 'Custom' */
  ishaAngle: number;
  asrMadhab: AsrMadhab;
  /** IANA timezone; '' = use the server's zone */
  timezone: string;
  timeFormat: TimeFormat;
  language: Lang;
  /** nudge the displayed Hijri date by ±days (moon sighting); 0 = none */
  hijriOffset: number;
  /** nudge the displayed Gregorian date by ±days; 0 = none */
  gregorianOffset: number;
  iqamah: IqamahConfig;
  /** Per-day Iqamah overrides (CSV import); managed only by the iqamah-csv endpoints. */
  iqamahYear?: IqamahYear;
  /** Scheduled Iqamah changes ("from this date, times are …, until the next change");
   *  managed only by the iqamah-schedule endpoint. Sorted ascending by `from`. */
  iqamahSchedule?: IqamahScheduleEntry[];
  /** Friday khutbah/Jumu'ah times "HH:MM" (one or more) */
  jumuah: string[];
  showSunrise: boolean;
  /**
   * Minutes after sunrise to show Ishrāq, or 0 to not show it.
   *
   * One number rather than a toggle plus a number: the minutes ARE the setting. Masjids do not
   * agree on it (15 and 20 are both common, and it is a fiqh question, not a default we get to
   * pick), so a toggle would have to invent one.
   */
  ishraqMinutes: number;
  /**
   * The timetable this one takes its TIMES from, or '' for its own.
   *
   * One level only — a timetable that is itself linked may not be linked to. Linking copies the
   * time-defining fields (location, method, Iqāmah, Jumu'ah, offsets) and nothing else: the look
   * stays per-screen, because the whole point is one masjid's times on several different screens.
   */
  linkedTo: string;
  /** element toggles for the on-screen display */
  showCountdown: boolean;
  showDates: boolean;
  showLogo: boolean;
  /** show seconds on the big clock */
  showSeconds: boolean;
  /**
   * WHERE the seconds go when `showSeconds` is on.
   *
   * 'stacked' is the original and the default: two small digits above the AM/PM, beside the
   * clock. 'inline' sets them in the clock's own face — same font, same size, one more colon
   * ("6:22:05") — which reads from further away but is about a third wider, so the clock shrinks
   * to keep its column.
   */
  secondsStyle: 'stacked' | 'inline';
  /** show the small footer line (custom note, or the calculation-method note) */
  showFooter: boolean;
  /** show the sun/moon arcing across the sky (and the soft glow it casts on the glass) */
  showCelestial: boolean;
  /** show the masjid name text (turn off for a logo-only header) */
  showName: boolean;
  /** filename of an uploaded custom background under /data/uploads ('' = themed scene) */
  backgroundImage: string;
  /** filename of an uploaded masjid logo under /data/uploads ('' = the built-in mark) */
  logoImage: string;
  /** custom on-screen label overrides (e.g. rename a prayer), keyed by label key */
  labels?: Record<string, string>;
  /** image announcement slideshow (images managed by the announcements endpoints) */
  announcements?: Announcements;
  /** bottom scrolling text ticker */
  ticker?: Ticker;
  /** ticker scroll speed, 1 (slow) … 10 (fast); default 5 */
  tickerSpeed?: number;
  /** hadith overlay shown during salah (minutes after each Iqāmah) */
  salahHadith?: SalahHadith;
  /** blank the screen entirely during salah (minutes after each Iqāmah) */
  salahBlackout?: SalahBlackout;
  /** "prohibited time" notice before the Dhuhr Adhan (zawāl) */
  prohibitedNotice?: ProhibitedNotice;
  /** full-screen countdown for the last minutes before each Iqāmah */
  iqamahCountdown?: IqamahCountdown;
  /** static heads-up in the bottom band about an upcoming per-day Iqāmah change */
  iqamahChangeNotice?: IqamahChangeNotice;
  /** per-prayer minutes added to the calculated Adhan time (precautionary delay) */
  adhanOffsets?: AdhanOffsets;
  /** brief "it's time for salah" pop-up when an Adhan arrives */
  adhanPopup?: AdhanPopup;
  /** public embeddable web widget (prayer times only) for this timetable */
  widget?: TimetableWidget;
  /** a sound on the stream at Adhan / Iqāmah — see TimetableSound */
  sound: TimetableSound;
  footerNote: string;
  createdAt: string;
}

export type SourceType = 'camera' | 'hdmi';
/** direct = MediaMTX relays the source as-is (lightest); normalize = transcode
 *  to a fixed H.264 geometry for the widest TV-decoder compatibility. */
export type SourceMode = 'direct' | 'normalize';

export interface Source {
  id: string;
  name: string;
  type: SourceType;
  /** rtsp:// or rtsps:// URL (may embed credentials) */
  url: string;
  mode: SourceMode;
  /** output resolution when mode is 'normalize' (ignored for 'direct') */
  quality: Quality;
  enabled: boolean;
  createdAt: string;
}

/** What a screen shows: a timetable, a source, or nothing. */
export interface ContentRef {
  kind: 'timetable' | 'source' | 'off';
  id?: string;
}

/** A physical screen, addressed by a stable RTSP path its decoder connects to. */
/**
 * How a screen receives its picture.
 *
 * `rtsp` (the default, and everything before v0.70) is a decoder box pulling an H.264 stream
 * we encode continuously — about 1.5 Mbit/s per screen, forever, whether anything changed or
 * not. `web` is a browser opening an HTTPS page that renders the SAME SVG locally from a
 * ~0.5 KB payload, so the network carries data instead of video.
 */
export type TvKind = 'rtsp' | 'web' | 'pi';

/**
 * A paired display device — a Raspberry Pi running the agent.
 *
 * ## Why the device calls US, rather than the dashboard calling it
 *
 * The setup reads as "the screen shows its address, you type it into the dashboard", and that
 * is what an installer sees. But the server cannot be the side that connects: the Pi sits on
 * the masjid's LAN behind NAT, on an address DHCP is free to move, and the entire point of
 * this design is that the display server may live in the cloud. A cloud server can never reach
 * 192.168.1.x.
 *
 * So the agent learns the server's address from its own install command and polls OUTWARD, and
 * what the admin types is a short pairing CODE. The code is doing real work rather than
 * ceremony: it is proof that whoever is adopting this device can physically see the screen it
 * is plugged into. The IP is still shown, because it is how you tell two Pis apart — but
 * nothing ever connects to it.
 */
export interface PiDevice {
  id: string;
  /** Short and human-readable, shown on the screen until adopted (e.g. "K7M2QX"). Read off a
   *  television across a room, so the alphabet excludes anything that can be misread. */
  code: string;
  /** Issued at adoption; the capability the agent authenticates with from then on. Absent
   *  while the device is still pending, which is what makes "pending" a real state. */
  token?: string;
  /** SHA-256 of the secret the agent minted at install. Proof that a device claiming an id
   *  really is that device — which is what makes the id safe to accept from a client. */
  secretHash?: string;
  /** What the agent told us about itself, so an admin can tell two Pis apart. Treated as
   *  display text only — it is unauthenticated at enrolment time. */
  hostname: string;
  /** The LAN address it printed on screen. Informational: nothing ever connects to it. */
  ip: string;
  model: string;
  agentVersion: string;
  lastSeenAt: string;
  /**
   * Whether ROOT on that device has a display-server address it trusts.
   *
   * False on a screen adopted from a panel rather than by running this server's installer: the
   * installer is the only thing that writes `trust.env`, and `trust.env` is the only address root
   * will fetch a script from or dial a root terminal out to. So on such a screen the Update and
   * Terminal buttons cannot work, and the panel says so instead of asking and being ignored.
   *
   * Optional because a screen running an older agent has never reported it — which must read as
   * "not known", not as "no". See rootLinked() in pi/index.ts.
   */
  rootLinked?: boolean;
  /** The screen this device drives, once adopted. */
  tvId?: string;
  /** What this device should do next, left for it to collect on its own poll. Cleared as soon
   *  as it acknowledges — see ackCommand for why that must happen BEFORE it acts. */
  /** NOTE: the list of actions is PI_COMMANDS in piAgent.ts, which is the closed set the device
   *  checks against. It is spelled out again here because this file must not import from there, and
   *  `piAgentCommandsMatchTypes` in piAgent.test.ts fails if the two ever drift apart. */
  command?: {
    id: string;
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
      | 'shell-session'
      | 'display-off'
      | 'display-on'
      | 'set-timezone'
      | 'screenshot'
      | 'set-video-mode'
      | 'keep-video-mode';
    issuedAt: number;
    /** Only for 'wifi-join', and deleted as soon as the device acknowledges the command. */
    wifi?: { ssid: string; psk: string };
    /** Only for 'shell': one line for the device to run as its own unprivileged user. */
    shell?: string;
    /** Only for 'shell-session': where the device should dial in, and the one-time secret it must
     *  present. Same life as the Wi-Fi passphrase — gone the moment the device acknowledges. */
    shellSession?: { id: string; secret: string; rows: number; cols: number };
    /** Only for 'set-timezone' / 'set-video-mode'. Validated on the way in, and again by root on
     *  the device — which is the check that matters. */
    text?: string;
  };
  /** The last lines the agent logged, as IT saw them — sent on check-in so the panel can show
   *  what a screen is doing without anybody opening a shell on it. Display text only. */
  recentLog?: string[];
  /** when that log was collected, so the panel can say how stale it is */
  logAt?: string;
  /** When an install was last asked for from the panel. Used only to say "updating" while the
   *  device is busy doing it — the command is acknowledged within seconds, long before it finishes. */
  updateAskedAt?: number;
  /**
   * Whether the screen's OUTPUT is currently off — the DPMS state of its HDMI connector, as the
   * device reads it rather than as we last commanded it. A masjid that pulls the plug on a
   * television, or a schedule that fired while the panel was closed, both have to show correctly.
   */
  displayOff?: boolean;
  /**
   * Turn the output off overnight. Held here rather than on the timetable because it belongs to the
   * SCREEN — two screens on one timetable can keep different hours — and enforced by the agent from
   * its own clock, so a masjid whose internet drops at midnight still gets its screens back at Fajr.
   */
  displaySchedule?: { enabled: boolean; offAt: string; onAt: string };
  /**
   * Reboot this screen nightly.
   *
   * A blunt instrument, and it is here because it is the one that works: a board that has been up
   * for eleven months with a slow leak somewhere in a camera pipeline is fixed by a reboot at 3am
   * and by nothing anybody wants to debug from another city. Enforced by the agent from its own
   * clock, so it happens whether or not the internet does.
   */
  rebootSchedule?: { enabled: boolean; at: string };
  /**
   * The forced HDMI mode from the device's own kernel command line, or 'auto'.
   *
   * Reported BY the device rather than remembered from what was asked, because a mode nobody
   * confirmed reverts itself on the device — see the video-revert unit in the installer — and the
   * panel has to show what is true after that, not what somebody once pressed.
   */
  videoMode?: string;
  /** True while a forced mode is provisional: it goes back on its own in a few minutes unless
   *  somebody confirms the picture is fine. */
  videoModePending?: boolean;
  /** What root last said about a mode change, including that it was reverted. */
  videoModeResult?: string;
  /** The screen's own idea of its timezone and hostname, so the panel shows what IS, not what was
   *  asked for. Both are settings an admin can also change from the console or the card. */
  timezone?: string;
  /**
   * When the screen last sent a picture of itself.
   *
   * The timestamp only — the image is a file under /data/screenshots named after this device, for
   * the reasons in piScreenshot.ts. This field is what the panel renders ("taken 4 seconds ago")
   * and how it knows the picture it is about to fetch is the one it asked for.
   */
  screenshotAt?: string;
  /** Load, memory and temperature, as the screen last reported them. */
  stats?: {
    load1: number; cores: number; cpuPercent: number;
    memUsedMb: number; memTotalMb: number; memPercent: number;
    tempC: number; uptimeSec: number;
  };
  statsAt?: string;
  /** The answer to the last console command, overwritten each time.
   *
   *  One answer, not a transcript, for the same reason `journal` is one bundle: this file is
   *  persisted on the masjid's own volume, and somebody debugging a screen types a lot of commands.
   *  The scrollback belongs in the browser that is showing it, which is where it is kept. */
  shellResult?: { id: string; cmd: string; out: string; code: number | null; ms: number; at: string };
  /** The full journal for this screen's own units, collected by root on the device when asked.
   *  One bundle, overwritten each time — a history would become the largest thing in the store. */
  journal?: string;
  /** when that journal was collected, so the panel can say how stale it is */
  journalAt?: string;
  /** The Wi-Fi networks this screen can see. Self-reported, for the panel to offer a choice. */
  networks?: { ssid: string; signal: number; secured: boolean; active: boolean }[];
  /** What the device's root side reported about the last join. `ok: null` means it joined but
   *  nothing proved the display server was still reachable over it — not a success. */
  wifiResult?: { ok: boolean | null; detail: string; at: string; kind?: 'join' | 'forget' };
  /** How this screen is attached to the network, as IT sees it. Self-reported and sanitised on
   *  arrival like every other device fact — this is decoration for the panel, never a decision. */
  net?: DeviceNet;
}

/** How a screen is attached to the network. Mirrors pi/network.ts, which is what fills it in. */
export interface DeviceNet {
  /** Ethernet wins when both are up, because a cable is what carries the traffic. */
  link: 'ethernet' | 'wifi' | 'none';
  /** The Wi-Fi network it is associated with, if any. */
  ssid: string;
  /** 0-100. */
  signal: number;
  /** Whether the radio is switched on — distinct from whether there IS a radio. */
  radio: boolean;
  /** Whether the device has Wi-Fi hardware at all. */
  hasWifi: boolean;
}

export interface Tv {
  id: string;
  name: string;
  room?: string;
  defaultContent: ContentRef;
  /** Manual override set by a volunteer; until = epoch ms (null = until changed). */
  override?: { content: ContentRef; until: number | null } | null;
  /** absent = 'rtsp', so every screen that existed before web screens keeps working */
  kind?: TvKind;
  /** for kind 'pi': the paired device driving this screen */
  piDeviceId?: string;
  /** for kind 'pi', a television hung on its side: degrees CLOCKWISE the agent turns the picture.
   *  absent = upright. See pi/raster.ts `rotateFrame`. */
  rotate?: 90 | 270;
  /**
   * Unguessable id for a `web` screen's public URL (/s/<token>).
   *
   * A TV browser cannot sign in, so the page is unauthenticated and the token IS the
   * capability — the same trade the website widget makes. It is separate from `tv.id`
   * because `id` appears in the admin API and in logs, and a screen URL that leaks should be
   * revocable by reissuing the token without renumbering the screen.
   */
  webToken?: string;
  createdAt: string;
}

export interface ScheduleRule {
  id: string;
  name: string;
  enabled: boolean;
  /** TV ids, or ['*'] for every screen */
  targets: string[];
  content: ContentRef;
  /** days the window applies on: 0=Sunday … 6=Saturday */
  days: number[];
  /** window start/end as "HH:MM" (end <= start means it wraps past midnight) */
  start: string;
  end: string;
  /** higher wins when two rules overlap */
  priority: number;
  createdAt: string;
}

/**
 * Posting the Iqāmah-change notice to a WhatsApp group, through OpenMasjidOS.
 *
 * Off until an admin turns it on, deliberately: a masjid that has configured a gateway
 * for something else has not thereby asked us to start messaging its congregation. The
 * platform owns the sending (and the anti-ban pacing); all we own is which event goes
 * out, to which group, and how early.
 */
export interface WhatsAppSettings {
  /** post the notice when a scheduled Iqāmah change comes into range */
  iqamahChange: boolean;
  /** the approved group's JID, as given to us by the platform. '' = none chosen yet. */
  groupId: string;
  /** the group's label at the time it was chosen — so the UI can still name it if the
   *  admin later withdraws approval and it drops out of the platform's list */
  groupLabel: string;
  /** whose changes to announce. '' = the first timetable. One timetable only: posting the
   *  same change once per screen would be three messages saying the same thing. */
  timetableId: string;
  /** how many days ahead of the change to post. 0 = on the day it takes effect. A change
   *  added when it is ALREADY inside this window goes out on the next check, which is what
   *  makes a last-minute change work without a separate rule for it. */
  daysBefore: number;
}

/**
 * One line of "what we handed to the platform's queue".
 *
 * Deliberately event + recipient + timestamp and NOTHING ELSE — no message body. A notice
 * body is low-sensitivity here, but the rule that app logs never carry WhatsApp message
 * text is worth keeping unconditional rather than re-argued per message. `effectiveFrom`
 * is the change's own date, which is what makes this the dedupe record too.
 */
export interface WhatsAppLogEntry {
  /** when we queued it, ISO */
  at: string;
  event: 'iqamah-change';
  /** the group JID — an opaque id, never a name or a number */
  recipient: string;
  /** the date the announced change takes effect, "YYYY-MM-DD" */
  effectiveFrom: string;
  /**
   * Where this message got to.
   *
   * `queued` is the platform accepting it and nothing more. `sent` means the platform has
   * since told us it went to WhatsApp — still not a delivery receipt, because WhatsApp gives
   * none. `failed` and `expired` are the platform's verdicts, and both mean it did not go.
   *
   * A `queued` entry only ever moves on when the platform is asked (see whatsappMessageStatus);
   * on an older platform, or one that has forgotten the id, it stays `queued` for good, which
   * is the honest record of what we actually know.
   */
  outcome: 'queued' | 'sent' | 'failed' | 'expired';
  /** the platform's message id, so what became of it can be asked later. Absent on a platform
   *  older than 0.51.1, and on entries written before this app could store it. */
  id?: string;
  /** when the platform's verdict was recorded, ISO — so the panel can distinguish "waiting"
   *  from "asked, and this is the answer". */
  settledAt?: string;
  /**
   * The platform later said its own `sent` for this message cannot be trusted.
   *
   * A masjid's WhatsApp session expired the way WhatsApp Desktop signs itself out, and nothing
   * noticed: the gateway kept accepting messages and the platform kept recording them `sent` while
   * none arrived. It detects that within about ten minutes now, but the messages already inside
   * that window keep their `sent` record — and the platform cannot resend them, because it deletes
   * a message's contents the moment it hands it over. This app still has the source data, so it is
   * the only thing that can.
   *
   * `outcome` is deliberately left at `sent`: that IS what the platform reported, and rewriting it
   * to `failed` would be putting words in its mouth. This field records what we later learned about
   * the report, and the three states are what we then did about it:
   *
   *  - `pending`  — identified, and the change is still ahead, so it should go out again. The
   *                 dedupe stops treating it as handled, and the ordinary paced announce path picks
   *                 it up when that change is next in range.
   *  - `resent`   — a later entry for the same change exists. Set when that entry is written, so a
   *                 suspect message cannot re-open itself for ever.
   *  - `stale`    — the change it announced is already in effect. Re-sending "from Friday, Asr will
   *                 be at 5:30" after Friday is not a correction, it is confusing, so this is left
   *                 for an admin to look at rather than acted on.
   */
  suspect?: 'pending' | 'resent' | 'stale';
  /**
   * Why the link was down, in the platform's words: 'session-expired', 'needs-relink',
   * 'key-rejected' or 'unknown'. Stored as a plain string rather than a union, because the platform
   * said more may be added and a stored value from a newer platform must not fail to parse on an
   * older build of this app. The panel words its own sentence from it and falls back to saying
   * nothing specific.
   */
  suspectCause?: string;
  /** true when the poster image went with it, false/absent when only the text did */
  asImage?: boolean;
  /** why the platform refused, or why it later failed; never contains the message */
  error?: string;
  /** true when an admin pressed "Send now" rather than the schedule firing */
  manual?: boolean;
}

export interface Settings {
  defaultQuality: Quality;
  /** IANA timezone used to evaluate schedules ('' = server zone) */
  scheduleTimezone: string;
  /** allow the simple mobile volunteer page (PIN-gated) on its own port */
  volunteerEnabled: boolean;
  /** also serve the volunteer page on the main control-panel port (under /volunteer), so it's
   *  reachable over the OpenMasjidOS remote-access tunnel — not just the local network. When
   *  off, the volunteer page stays on its own LAN port only. Default on. */
  volunteerRemote: boolean;
  /** posting the Iqāmah-change notice to a WhatsApp group (all off by default) */
  whatsapp: WhatsAppSettings;
  /**
   * BETA: offer browser screens (`Tv.kind = 'web'`) as an alternative to an RTSP decoder.
   *
   * Off by default and gated deliberately. It is a genuinely different way to drive a wall —
   * an HTTPS page a Raspberry Pi or a smart TV opens in a browser — and a masjid whose
   * screens work should not be shown a second option until they choose to try it. Turning it
   * off again does not delete web screens; they simply stop being offered for new ones.
   */
  webScreensBeta: boolean;
}

/** A hashed credential (scrypt). Used for the admin password and the volunteer PIN. */
export interface Credential {
  hash: string;
  salt: string;
}

/** The single control-panel admin, created in-app on first run. */
export interface AdminAccount {
  hash: string;
  salt: string;
  name?: string;
  createdAt: string;
}

/** An incorrect-parking report, filed by a volunteer on the volunteer page. Each
 *  report becomes a full-screen red alert card that rotates in the announcement
 *  slideshow of the timetable(s) it targets (['*'] = every timetable). Its optional
 *  photo is stored under /data/uploads as `<id>.report.<ext>`. */
export interface ParkingReport {
  id: string;
  /** license plate (may be empty if only a description is given) */
  plate: string;
  /** the car — colour, make, model */
  description: string;
  /** where it is */
  location: string;
  /** why it's being reported */
  reason: string;
  /** uploaded photo filenames under /data/uploads (0..several); the card renders one
   *  frame per photo so the slideshow scrolls through them */
  images: string[];
  /** timetable ids to show this on; ['*'] = all timetables */
  targets: string[];
  createdAt: string;
}

export interface DB {
  version: number;
  /** null until first-run setup creates the admin. */
  admin: AdminAccount | null;
  /** the volunteer PIN (hashed), or null if none set */
  volunteerAuth?: Credential | null;
  settings: Settings;
  timetables: Timetable[];
  sources: Source[];
  tvs: Tv[];
  schedules: ScheduleRule[];
  /** Raspberry Pi agents that have announced themselves, adopted or not. */
  piDevices?: PiDevice[];
  /** what we handed to the platform's WhatsApp queue, newest last. Doubles as the
   *  "already announced" record, which is why it is persisted rather than in-memory:
   *  a restart must not re-post a change the group has already been told about. */
  whatsappLog?: WhatsAppLogEntry[];
  /** incorrect-parking reports filed on the volunteer page (rotated as alert cards) */
  reports?: ParkingReport[];
  /** which slideshow pictures are QR cards for a donation appeal — see donationSlides.ts */
  qrSlides?: QrSlide[];
}

/** A slideshow picture drawn from an OpenMasjid Donations appeal. */
export interface QrSlide {
  timetableId: string;
  /** the picture, a filename in that timetable's `announcements.images` unless `hidden` */
  file: string;
  /** Donations' id for it; its title and address may change */
  appealId: string;
  title: string;
  type: string;
  url: string;
  /** taken off the slideshow, and why. It goes back by itself when the reason passes. */
  hidden?: 'closed' | 'not-ready' | 'offline' | 'deleted' | 'unavailable';
}

/** Live status for one screen, pushed to the UI over WebSocket. */
export interface TvStatus {
  tvId: string;
  effective: ContentRef;
  source: 'override' | 'schedule' | 'default';
  /** the schedule rule currently driving it, if any */
  ruleId?: string;
  /** Is a screen currently receiving this content (online)?
   *
   *  For an `rtsp` screen this is "MediaMTX reports ≥1 reader on the path". A `web` screen has
   *  no RTSP path at all, so the equivalent is "a browser has checked in recently" — see
   *  `webSeenAt`. Same field, so every consumer (the panel badge, the offline alert) is
   *  unchanged. */
  streamReady: boolean;
  /** The timetable on this screen is publishing an OUT-OF-DATE picture — the renderer
   *  stopped producing frames, so the times shown are not current. `streamReady` can
   *  still be true at the same time: a decoder is happily reading a frozen picture,
   *  which is exactly why this needs its own signal. */
  contentStale?: boolean;
  /** WHY it is stale: 'frozen' = the renderer stopped producing frames (frameAgeMs is
   *  meaningful); 'clock' = frames are fine but this machine's clock is wrong, so the times
   *  are wrong for a different reason and the frame age says nothing useful. */
  staleReason?: 'frozen' | 'clock';
  /** age in ms of the frame being published, when known (diagnostics) */
  frameAgeMs?: number;
}
